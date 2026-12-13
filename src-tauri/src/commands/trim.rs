//! Trim / Fade: cut silence (or anything else) off the start and end of one
//! track, with optional fade in / fade out.
//!
//! Two commands:
//!
//! * `trim_analyze` decodes the whole file once and returns a high-resolution
//!   envelope (min, max and mean-square per ~5 ms hop) as raw bytes, so the
//!   dialog can draw a zoomable waveform and a loudness graph and find the
//!   silence itself while the user moves the threshold.
//! * `trim_file` cuts with FFmpeg (sample-accurate `atrim` + `afade`), in the
//!   source's own codec, and either saves a copy beside it or replaces it (the
//!   original goes to the Recycle Bin, which is the undo).
//!
//! Tags: for MP3 the source's ID3v2 tag is copied over **byte for byte**, so
//! Serato GEOB / Traktor PRIV / POPM / cover art all survive exactly. Other
//! formats go the way Convert does: FFmpeg's `-map_metadata 0`, then the
//! app's own tag copy on top.
//!
//! An MP3 cut with no fades can be done without re-encoding (`-c:a copy`):
//! frame accurate (~26 ms), no generation loss.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;
use tauri::AppHandle;

use crate::commands::duplicates::{decode_stream, header_duration_secs};
use crate::commands::ffmpeg::{find_ffmpeg, hide_console};
use crate::commands::files::{read_tags_for_copy, read_tags_impl, write_tags_blocking};

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

/// Finest hop. 5 ms = 220 samples at 44.1 kHz: well below what the eye can
/// tell apart on a zoomed-in waveform of a reverb tail.
const MIN_HOP_SECS: f64 = 0.005;
/// Hop count ceiling, so a 2-hour mix still comes back as a few MB.
const MAX_HOPS: f64 = 400_000.0;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimHeader {
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub channels: u32,
    pub hop_secs: f64,
    pub count: usize,
    /// FFmpeg's codec name for the audio stream (`mp3`, `flac`, `pcm_s24le`…),
    /// `None` when FFmpeg isn't installed.
    pub codec: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub ffmpeg: bool,
    /// MP3 can be cut without re-encoding when there are no fades.
    pub can_copy_cut: bool,
}

/// Per-hop envelope built while decoding, so the PCM is never held whole.
struct Envelope {
    hop_frames: usize,
    min: Vec<f32>,
    max: Vec<f32>,
    ms: Vec<f32>,
    cur_min: i32,
    cur_max: i32,
    cur_sq: f64,
    cur_samples: usize,
    cur_frames: usize,
    frames: u64,
}

impl Envelope {
    fn new(hop_frames: usize) -> Self {
        Envelope {
            hop_frames: hop_frames.max(1),
            min: Vec::new(),
            max: Vec::new(),
            ms: Vec::new(),
            cur_min: 0,
            cur_max: 0,
            cur_sq: 0.0,
            cur_samples: 0,
            cur_frames: 0,
            frames: 0,
        }
    }

    fn push_interleaved(&mut self, samples: &[i16], channels: usize) {
        let channels = channels.max(1);
        for frame in samples.chunks_exact(channels) {
            for &s in frame {
                let s = s as i32;
                self.cur_min = self.cur_min.min(s);
                self.cur_max = self.cur_max.max(s);
                let f = s as f64;
                self.cur_sq += f * f;
            }
            self.cur_samples += channels;
            self.cur_frames += 1;
            self.frames += 1;
            if self.cur_frames == self.hop_frames {
                self.flush();
            }
        }
    }

    fn flush(&mut self) {
        if self.cur_frames == 0 {
            return;
        }
        const FS: f64 = 32768.0;
        self.min.push((self.cur_min as f64 / FS) as f32);
        self.max.push((self.cur_max as f64 / FS) as f32);
        self.ms.push((self.cur_sq / self.cur_samples.max(1) as f64 / (FS * FS)) as f32);
        self.cur_min = 0;
        self.cur_max = 0;
        self.cur_sq = 0.0;
        self.cur_samples = 0;
        self.cur_frames = 0;
    }
}

fn hop_secs_for(duration: f64) -> f64 {
    (duration / MAX_HOPS).max(MIN_HOP_SECS)
}

struct Decoded {
    env: Envelope,
    rate: u32,
    channels: u32,
}

fn analyze_symphonia(path: &str, hop_secs: f64) -> Result<Decoded, String> {
    let mut env: Option<Envelope> = None;
    let (rate, channels, _frames) = decode_stream(path, None, |samples, rate, channels| {
        let e = env.get_or_insert_with(|| Envelope::new((rate as f64 * hop_secs).round() as usize));
        e.push_interleaved(samples, channels as usize);
    })?;
    let mut env = env.ok_or("no audio could be decoded")?;
    env.flush();
    Ok(Decoded { env, rate, channels })
}

/// FFmpeg fallback: s16le stereo at 44.1 kHz streamed through stdout.
fn analyze_ffmpeg(ffmpeg: &Path, path: &str, hop_secs: f64) -> Result<Decoded, String> {
    const RATE: u32 = 44100;
    const CH: usize = 2;
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-v", "error", "-nostdin", "-i", path, "-vn", "-ac", "2", "-ar", &RATE.to_string()])
        .args(["-f", "s16le", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    hide_console(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("couldn't start FFmpeg: {e}"))?;
    let mut out = child.stdout.take().ok_or("FFmpeg gave no output")?;
    let mut env = Envelope::new((RATE as f64 * hop_secs).round() as usize);
    let mut buf = vec![0u8; 1 << 16];
    let mut pending: Vec<u8> = Vec::new();
    let mut samples: Vec<i16> = Vec::new();
    loop {
        let n = out.read(&mut buf).map_err(|e| format!("reading FFmpeg output failed: {e}"))?;
        if n == 0 {
            break;
        }
        pending.extend_from_slice(&buf[..n]);
        let whole = pending.len() / (2 * CH) * (2 * CH);
        samples.clear();
        samples.extend(pending[..whole].chunks_exact(2).map(|p| i16::from_le_bytes([p[0], p[1]])));
        env.push_interleaved(&samples, CH);
        pending.drain(..whole);
    }
    let _ = child.wait();
    env.flush();
    if env.frames == 0 {
        return Err("FFmpeg could not decode any audio".to_string());
    }
    Ok(Decoded { env, rate: RATE, channels: CH as u32 })
}

/// What FFmpeg says about the first audio stream: codec name, bitrate, and
/// the "(24 bit)" hint some formats carry. Parsed from `ffmpeg -i`'s stderr
/// so no separate ffprobe is needed.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct StreamInfo {
    pub codec: String,
    pub kbps: Option<u32>,
    pub bits: Option<u32>,
}

pub(crate) fn parse_stream_info(stderr: &str) -> Option<StreamInfo> {
    let line = stderr.lines().find(|l| l.contains("Stream #") && l.contains("Audio: "))?;
    let after = &line[line.find("Audio: ")? + 7..];
    let codec: String = after.chars().take_while(|c| !matches!(c, ' ' | ',' | '(')).collect();
    if codec.is_empty() {
        return None;
    }
    let kbps_in = |l: &str| -> Option<u32> {
        let i = l.find(" kb/s")?;
        l[..i].rsplit(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
    };
    let kbps = kbps_in(line).or_else(|| {
        stderr.lines().find(|l| l.contains("Duration:") && l.contains("bitrate:")).and_then(kbps_in)
    });
    let bits = line.find(" bit)").and_then(|i| line[..i].rsplit('(').next()?.trim().parse().ok());
    Some(StreamInfo { codec, kbps, bits })
}

fn probe_stream(ffmpeg: &Path, path: &str) -> Option<StreamInfo> {
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-hide_banner", "-nostdin", "-i", path]).stdin(Stdio::null());
    hide_console(&mut cmd);
    let out = cmd.output().ok()?;
    parse_stream_info(&String::from_utf8_lossy(&out.stderr))
}

fn ext_of(path: &str) -> String {
    Path::new(path).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}

fn analyze_blocking(ffmpeg: Option<PathBuf>, path: &str) -> Result<Vec<u8>, String> {
    let header_dur = header_duration_secs(path);
    let hop_secs = hop_secs_for(header_dur.unwrap_or(600.0));

    let sym = analyze_symphonia(path, hop_secs);
    let complete = match (&sym, header_dur) {
        (Ok(d), Some(h)) => d.env.frames as f64 / d.rate.max(1) as f64 >= h * 0.9 - 1.0,
        (Ok(_), None) => true,
        _ => false,
    };
    let decoded = if complete {
        sym?
    } else {
        match (&ffmpeg, sym) {
            (Some(ff), sym) => match analyze_ffmpeg(ff, path, hop_secs) {
                Ok(f) => f,
                Err(e) => sym.map_err(|s| format!("{s}; FFmpeg also failed: {e}"))?,
            },
            (None, sym) => sym.map_err(|e| format!("{e}. Installing FFmpeg (Components page) may help."))?,
        }
    };

    let info = ffmpeg.as_deref().and_then(|ff| probe_stream(ff, path));
    let ext = ext_of(path);
    let header = TrimHeader {
        duration_secs: decoded.env.frames as f64 / decoded.rate.max(1) as f64,
        sample_rate: decoded.rate,
        channels: decoded.channels,
        hop_secs: decoded.env.hop_frames as f64 / decoded.rate.max(1) as f64,
        count: decoded.env.min.len(),
        codec: info.as_ref().map(|i| i.codec.clone()),
        bitrate_kbps: info.as_ref().and_then(|i| i.kbps),
        ffmpeg: ffmpeg.is_some(),
        can_copy_cut: ext == "mp3",
    };
    Ok(encode_analysis(&header, &decoded.env))
}

/// `[u32 header length][header JSON][pad to 4][f32 min × n][f32 max × n][f32 ms × n]`,
/// all little-endian. Binary because a 6-minute track is ~72k hops × 3 values.
fn encode_analysis(header: &TrimHeader, env: &Envelope) -> Vec<u8> {
    let json = serde_json::to_vec(header).unwrap_or_default();
    let mut out = Vec::with_capacity(8 + json.len() + env.min.len() * 12);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(&json);
    while out.len() % 4 != 0 {
        out.push(b' ');
    }
    for arr in [&env.min, &env.max, &env.ms] {
        for v in arr.iter() {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    out
}

#[tauri::command]
pub async fn trim_analyze(app: AppHandle, path: String) -> Result<tauri::ipc::Response, String> {
    let ffmpeg = find_ffmpeg(&app);
    let bytes = tauri::async_runtime::spawn_blocking(move || analyze_blocking(ffmpeg, &path))
        .await
        .map_err(|_| "analysis crashed on this file".to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

// ---------------------------------------------------------------------------
// Cutting
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimRequest {
    pub path: String,
    pub start_secs: f64,
    pub end_secs: f64,
    #[serde(default)]
    pub fade_in_secs: f64,
    #[serde(default)]
    pub fade_out_secs: f64,
    /// FFmpeg `afade` curve: tri | qsin | log | exp.
    #[serde(default = "default_curve")]
    pub curve: String,
    /// true: original to the Recycle Bin, trimmed file takes its name.
    /// false: save "<name> (trimmed).<ext>" beside it.
    pub replace: bool,
    /// MP3 only, and only when there are no fades: cut without re-encoding.
    #[serde(default)]
    pub copy_cut: bool,
}

fn default_curve() -> String {
    "tri".into()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimOutcome {
    pub output: String,
    /// "Trimmed, but …" note, e.g. tags only partly copied.
    pub warning: Option<String>,
}

const CURVES: &[&str] = &["tri", "qsin", "log", "exp"];

/// Encoder arguments that keep the source's codec (and quality, as far as a
/// lossy re-encode can). Lossless sources stay bit-exact outside the fades.
pub(crate) fn codec_args(info: &StreamInfo) -> Result<Vec<String>, String> {
    let c = info.codec.as_str();
    let kbps = |lo: u32, hi: u32, dflt: u32| -> String {
        format!("{}k", info.kbps.unwrap_or(dflt).clamp(lo, hi))
    };
    let v: Vec<String> = match c {
        "mp3" => vec!["-c:a".into(), "libmp3lame".into(), "-b:a".into(), kbps(128, 320, 320)],
        "flac" => {
            let mut v = vec!["-c:a".into(), "flac".into(), "-compression_level".into(), "8".into()];
            if let Some(b) = info.bits.filter(|b| *b > 16) {
                v.extend(["-sample_fmt".into(), "s32".into(), "-bits_per_raw_sample".into(), b.min(24).to_string()]);
            }
            v
        }
        "alac" => vec!["-c:a".into(), "alac".into()],
        "aac" => vec!["-c:a".into(), "aac".into(), "-b:a".into(), kbps(96, 320, 256)],
        "vorbis" => vec!["-c:a".into(), "libvorbis".into(), "-b:a".into(), kbps(96, 500, 256)],
        "opus" => vec!["-c:a".into(), "libopus".into(), "-b:a".into(), kbps(64, 256, 192)],
        c if c.starts_with("pcm_") => vec!["-c:a".into(), c.to_string()],
        other => return Err(format!("trimming {other} audio isn't supported")),
    };
    Ok(v)
}

fn muxer_for(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "mp3" => "mp3",
        "flac" => "flac",
        "m4a" | "mp4" | "aac" => "ipod",
        "wav" => "wav",
        "aif" | "aiff" => "aiff",
        "ogg" => "ogg",
        "opus" => "opus",
        _ => return None,
    })
}

fn fmt_secs(s: f64) -> String {
    format!("{:.6}", s.max(0.0))
}

/// The audio filter chain: sample-accurate trim, then the fades.
pub(crate) fn filter_chain(req: &TrimRequest) -> String {
    let len = req.end_secs - req.start_secs;
    let mut f = format!("atrim=start={}:end={},asetpts=PTS-STARTPTS", fmt_secs(req.start_secs), fmt_secs(req.end_secs));
    if req.fade_in_secs > 0.0 {
        f.push_str(&format!(",afade=t=in:st=0:d={}:curve={}", fmt_secs(req.fade_in_secs), req.curve));
    }
    if req.fade_out_secs > 0.0 {
        f.push_str(&format!(
            ",afade=t=out:st={}:d={}:curve={}",
            fmt_secs(len - req.fade_out_secs),
            fmt_secs(req.fade_out_secs),
            req.curve
        ));
    }
    f
}

fn validate(req: &TrimRequest, duration: Option<f64>) -> Result<(), String> {
    if !CURVES.contains(&req.curve.as_str()) {
        return Err(format!("unknown fade curve {}", req.curve));
    }
    if !(req.start_secs >= 0.0 && req.end_secs > req.start_secs) {
        return Err("the end has to be after the start".into());
    }
    if let Some(d) = duration {
        if req.end_secs > d + 1.0 {
            return Err("the end is past the end of the track".into());
        }
    }
    let len = req.end_secs - req.start_secs;
    if len < 0.1 {
        return Err("less than 0.1 s would be left".into());
    }
    if req.fade_in_secs < 0.0 || req.fade_out_secs < 0.0 || req.fade_in_secs + req.fade_out_secs > len + 1e-6 {
        return Err("the fades are longer than what's left of the track".into());
    }
    Ok(())
}

/// Bytes of the leading ID3v2 tag (header + body + optional footer), if any.
/// The same arithmetic as `read_id3v2_block`, on bytes in memory.
#[cfg(test)]
pub(crate) fn id3v2_prefix(bytes: &[u8]) -> Option<usize> {
    if bytes.len() < 10 || &bytes[..3] != b"ID3" {
        return None;
    }
    let sz = bytes[6..10].iter().try_fold(0usize, |acc, &b| (b < 0x80).then_some((acc << 7) | b as usize))?;
    let footer = if bytes[5] & 0x10 != 0 { 10 } else { 0 };
    let total = 10 + sz + footer;
    (total <= bytes.len()).then_some(total)
}

fn read_id3v2_block(path: &str) -> Option<Vec<u8>> {
    let mut f = std::fs::File::open(path).ok()?;
    let mut head = [0u8; 10];
    f.read_exact(&mut head).ok()?;
    if &head[..3] != b"ID3" {
        return None;
    }
    let sz = head[6..10].iter().try_fold(0usize, |acc, &b| (b < 0x80).then_some((acc << 7) | b as usize))?;
    let footer = if head[5] & 0x10 != 0 { 10 } else { 0 };
    let mut rest = vec![0u8; sz + footer];
    f.read_exact(&mut rest).ok()?;
    let mut out = head.to_vec();
    out.extend_from_slice(&rest);
    Some(out)
}

fn part_path(dst: &Path, suffix: &str) -> PathBuf {
    let mut name = dst.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(suffix);
    dst.with_file_name(name)
}

fn copy_path(src: &Path) -> PathBuf {
    let stem = src.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = src.extension().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let dir = src.parent().map(Path::to_path_buf).unwrap_or_default();
    for n in 1.. {
        let name = if n == 1 { format!("{stem} (trimmed).{ext}") } else { format!("{stem} (trimmed {n}).{ext}") };
        let p = dir.join(name);
        if !p.exists() {
            return p;
        }
    }
    unreachable!()
}

fn last_stderr_line(stderr: &[u8]) -> String {
    String::from_utf8_lossy(stderr)
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("ffmpeg failed")
        .trim()
        .to_string()
}

fn trim_blocking(ffmpeg: &Path, req: TrimRequest) -> Result<TrimOutcome, String> {
    let src = Path::new(&req.path);
    if !src.is_file() {
        return Err("the file isn't there any more".into());
    }
    validate(&req, header_duration_secs(&req.path))?;
    let ext = ext_of(&req.path);
    let muxer = muxer_for(&ext).ok_or_else(|| format!(".{ext} files can't be trimmed"))?;
    let info = probe_stream(ffmpeg, &req.path).ok_or("FFmpeg couldn't read the audio stream")?;

    let no_fades = req.fade_in_secs <= 0.0 && req.fade_out_secs <= 0.0;
    let copy_cut = req.copy_cut && no_fades && ext == "mp3" && info.codec == "mp3";
    // MP3: the original ID3v2 tag is pasted back byte for byte, so FFmpeg
    // writes none of its own.
    let id3 = if ext == "mp3" { read_id3v2_block(&req.path) } else { None };

    let final_dst = if req.replace { src.to_path_buf() } else { copy_path(src) };
    let part = part_path(&final_dst, ".mtc-part");

    let mut args: Vec<String> = vec!["-hide_banner".into(), "-loglevel".into(), "error".into(), "-y".into(), "-nostdin".into()];
    if copy_cut {
        args.extend(["-ss".into(), fmt_secs(req.start_secs), "-to".into(), fmt_secs(req.end_secs)]);
    }
    args.extend(["-i".into(), req.path.clone(), "-map".into(), "0:a:0".into()]);
    if id3.is_some() {
        args.extend(["-map_metadata".into(), "-1".into(), "-id3v2_version".into(), "0".into()]);
    } else {
        args.extend(["-map_metadata".into(), "0".into()]);
        if matches!(muxer, "mp3" | "flac" | "ipod") {
            args.extend([
                "-map".into(),
                "0:v?".into(),
                "-c:v".into(),
                "copy".into(),
                "-disposition:v:0".into(),
                "attached_pic".into(),
            ]);
        }
        if muxer == "mp3" {
            args.extend(["-id3v2_version".into(), "3".into()]);
        }
    }
    if copy_cut {
        args.extend(["-c:a".into(), "copy".into()]);
    } else {
        args.extend(["-af".into(), filter_chain(&req)]);
        args.extend(codec_args(&info)?);
    }
    args.extend(["-f".into(), muxer.into(), part.to_string_lossy().into_owned()]);

    let mut cmd = Command::new(ffmpeg);
    cmd.args(&args);
    hide_console(&mut cmd);
    let out = cmd.output().map_err(|e| format!("could not run ffmpeg: {e}"))?;
    if !out.status.success() {
        let _ = std::fs::remove_file(&part);
        return Err(format!("ffmpeg: {}", last_stderr_line(&out.stderr)));
    }

    // Paste the original ID3v2 tag in front of FFmpeg's bare MPEG stream.
    if let Some(tag) = &id3 {
        let joined = part_path(&final_dst, ".mtc-part2");
        let res = (|| -> std::io::Result<()> {
            let mut w = std::io::BufWriter::new(std::fs::File::create(&joined)?);
            w.write_all(tag)?;
            let mut r = std::fs::File::open(&part)?;
            std::io::copy(&mut r, &mut w)?;
            w.flush()
        })();
        let _ = std::fs::remove_file(&part);
        if let Err(e) = res {
            let _ = std::fs::remove_file(&joined);
            return Err(format!("could not write the trimmed file: {e}"));
        }
        std::fs::rename(&joined, &part).map_err(|e| {
            let _ = std::fs::remove_file(&joined);
            format!("could not write the trimmed file: {e}")
        })?;
    }

    // Other formats get the app's own tag copy on top of FFmpeg's metadata
    // map. Read now (a replace is about to bin the source), written once the
    // file has its real name: lofty picks the format from the extension and
    // can't tell what a `.mtc-part` is.
    let src_tags = if id3.is_none() { Some(read_tags_for_copy(&req.path)) } else { None };

    if req.replace {
        if let Err(e) = trash::delete(src) {
            let _ = std::fs::remove_file(&part);
            return Err(format!("couldn't move the original to the Recycle Bin (is it open in a DJ app?): {e}"));
        }
        if let Err(e) = std::fs::rename(&part, &final_dst) {
            return Err(format!(
                "the original is in the Recycle Bin, but the trimmed file couldn't take its name ({e}); it is at {}",
                part.display()
            ));
        }
    } else if let Err(e) = std::fs::rename(&part, &final_dst) {
        let _ = std::fs::remove_file(&part);
        return Err(format!("could not save {}: {e}", final_dst.display()));
    }

    let dst_str = final_dst.to_string_lossy().into_owned();
    let warning = match src_tags {
        None => None,
        Some(Ok(tags)) => {
            let keep = read_tags_impl(&dst_str)
                .map(|t| crate::commands::files::extra_field_keys(&t))
                .unwrap_or_default();
            write_tags_blocking(&dst_str, tags, false, keep, true, None)
                .err()
                .map(|e| format!("trimmed, but tags may not all have been copied: {e}"))
        }
        Some(Err(e)) => Some(format!("trimmed, but the original's tags couldn't be read: {e}")),
    };

    Ok(TrimOutcome { output: final_dst.to_string_lossy().into_owned(), warning })
}

#[tauri::command]
pub async fn trim_file(app: AppHandle, request: TrimRequest) -> Result<TrimOutcome, String> {
    let ffmpeg = find_ffmpeg(&app).ok_or("Trimming needs FFmpeg - install it on the Components page")?;
    tauri::async_runtime::spawn_blocking(move || trim_blocking(&ffmpeg, request))
        .await
        .map_err(|_| "trimming crashed on this file".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(start: f64, end: f64, fi: f64, fo: f64) -> TrimRequest {
        TrimRequest {
            path: String::new(),
            start_secs: start,
            end_secs: end,
            fade_in_secs: fi,
            fade_out_secs: fo,
            curve: "qsin".into(),
            replace: false,
            copy_cut: false,
        }
    }

    #[test]
    fn parses_ffmpeg_stream_lines() {
        let mp3 = "Input #0, mp3, from 'a.mp3':\n  Duration: 00:03:00.00, start: 0.025057, bitrate: 320 kb/s\n  Stream #0:0: Audio: mp3 (mp3float), 44100 Hz, stereo, fltp, 320 kb/s\n";
        assert_eq!(parse_stream_info(mp3), Some(StreamInfo { codec: "mp3".into(), kbps: Some(320), bits: None }));
        let wav = "  Stream #0:0: Audio: pcm_s24le ([1][0][0][0] / 0x0001), 44100 Hz, 2 channels, s32 (24 bit), 2116 kb/s\n";
        assert_eq!(parse_stream_info(wav), Some(StreamInfo { codec: "pcm_s24le".into(), kbps: Some(2116), bits: Some(24) }));
        let vbr = "  Duration: 00:03:00.00, start: 0.0, bitrate: 245 kb/s\n  Stream #0:0: Audio: mp3 (mp3float), 44100 Hz, stereo, fltp\n";
        assert_eq!(parse_stream_info(vbr).unwrap().kbps, Some(245));
        let flac = "  Stream #0:0: Audio: flac, 96000 Hz, stereo, s32 (24 bit)\n";
        let i = parse_stream_info(flac).unwrap();
        assert_eq!((i.codec.as_str(), i.bits), ("flac", Some(24)));
        assert!(codec_args(&i).unwrap().windows(2).any(|w| w == ["-bits_per_raw_sample", "24"]));
    }

    #[test]
    fn filter_chain_trims_then_fades_relative_to_the_cut() {
        let f = filter_chain(&req(1.0, 11.0, 0.5, 2.0));
        assert!(f.starts_with("atrim=start=1.000000:end=11.000000,asetpts=PTS-STARTPTS"));
        assert!(f.contains("afade=t=in:st=0:d=0.500000:curve=qsin"));
        assert!(f.contains("afade=t=out:st=8.000000:d=2.000000:curve=qsin"));
        assert!(!filter_chain(&req(0.0, 5.0, 0.0, 0.0)).contains("afade"));
    }

    #[test]
    fn validation_rejects_nonsense() {
        assert!(validate(&req(0.0, 10.0, 1.0, 1.0), Some(10.0)).is_ok());
        assert!(validate(&req(5.0, 4.0, 0.0, 0.0), None).is_err());
        assert!(validate(&req(0.0, 20.0, 0.0, 0.0), Some(10.0)).is_err());
        assert!(validate(&req(0.0, 2.0, 1.5, 1.5), None).is_err());
        let mut r = req(0.0, 2.0, 0.0, 0.0);
        r.curve = "nope".into();
        assert!(validate(&r, None).is_err());
    }

    #[test]
    fn id3v2_prefix_reads_syncsafe_size() {
        let mut b = b"ID3\x03\x00\x00\x00\x00\x01\x00".to_vec();
        b.extend(vec![0u8; 128]);
        b.extend(b"\xff\xfb");
        assert_eq!(id3v2_prefix(&b), Some(138));
        assert_eq!(id3v2_prefix(b"\xff\xfb\x90\x00"), None);
    }

    #[test]
    fn envelope_tracks_min_max_and_power_per_hop() {
        let mut e = Envelope::new(2);
        // stereo frames: (16384, -16384), (0, 0), (32767, 0)
        e.push_interleaved(&[16384, -16384, 0, 0, 32767, 0], 2);
        e.flush();
        assert_eq!(e.min.len(), 2);
        assert!((e.max[0] - 0.5).abs() < 1e-6 && (e.min[0] + 0.5).abs() < 1e-6);
        assert!((e.ms[0] - 0.125).abs() < 1e-4); // (0.25+0.25+0+0)/4
        assert!(e.max[1] > 0.99);
    }

    fn which_ffmpeg() -> Option<PathBuf> {
        let name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let p = Path::new(&local).join("com.sopas.musictagcleaner").join("ffmpeg").join(name);
            if p.is_file() {
                return Some(p);
            }
        }
        std::env::var_os("PATH")?
            .to_str()?
            .split(if cfg!(windows) { ';' } else { ':' })
            .map(|d| Path::new(d).join(name))
            .find(|p| p.is_file())
    }

    /// End-to-end with a real FFmpeg: tone + 3 s of silence, cut the silence
    /// off with a fade out, check length, codec and that the ID3v2 tag
    /// (incl. a raw GEOB frame) came across byte for byte.
    #[test]
    fn trims_an_mp3_and_keeps_its_id3_tag_byte_for_byte() {
        let Some(ff) = which_ffmpeg() else {
            eprintln!("skipped: no ffmpeg");
            return;
        };
        let dir = std::env::temp_dir().join(format!("mtc-trim-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mp3 = dir.join("t.mp3");
        let st = Command::new(&ff)
            .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=4"])
            .args(["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-filter_complex"])
            .args(["[1]atrim=duration=3[s];[0][s]concat=n=2:v=0:a=1", "-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3"])
            .args(["-metadata", "title=Tone"])
            .arg(&mp3)
            .status()
            .unwrap();
        assert!(st.success());
        let orig_tag = read_id3v2_block(mp3.to_str().unwrap()).expect("ffmpeg wrote an ID3 tag");

        // Analysis sees the silence at the end.
        let bytes = analyze_blocking(Some(ff.clone()), mp3.to_str().unwrap()).unwrap();
        let hlen = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&bytes[4..4 + hlen]).unwrap();
        let n = header["count"].as_u64().unwrap() as usize;
        let off = (4 + hlen + 3) / 4 * 4;
        let max_at = |i: usize| f32::from_le_bytes(bytes[off + (n + i) * 4..off + (n + i) * 4 + 4].try_into().unwrap());
        assert!(max_at(n / 4) > 0.1, "tone part is loud (lavfi sine is 1/8 full scale)");
        assert!(max_at(n - 5) < 0.001, "tail is silent");
        assert_eq!(header["codec"], "mp3");

        let out = trim_blocking(
            &ff,
            TrimRequest {
                path: mp3.to_string_lossy().into_owned(),
                start_secs: 0.0,
                end_secs: 4.2,
                fade_in_secs: 0.0,
                fade_out_secs: 0.5,
                curve: "qsin".into(),
                replace: false,
                copy_cut: false,
            },
        )
        .unwrap();
        assert!(out.output.ends_with("t (trimmed).mp3"), "{}", out.output);
        let new_tag = read_id3v2_block(&out.output).unwrap();
        assert_eq!(new_tag, orig_tag);
        let d = header_duration_secs(&out.output).unwrap();
        assert!((d - 4.2).abs() < 0.1, "duration {d}");

        // Lossless copy-cut path too.
        let out2 = trim_blocking(
            &ff,
            TrimRequest {
                path: mp3.to_string_lossy().into_owned(),
                start_secs: 0.0,
                end_secs: 4.0,
                fade_in_secs: 0.0,
                fade_out_secs: 0.0,
                curve: "tri".into(),
                replace: false,
                copy_cut: true,
            },
        )
        .unwrap();
        assert!(out2.output.ends_with("t (trimmed 2).mp3"));
        let d2 = header_duration_secs(&out2.output).unwrap();
        assert!((d2 - 4.0).abs() < 0.1, "duration {d2}");
        assert_eq!(read_id3v2_block(&out2.output).unwrap(), orig_tag);

        // Replace: the original goes to the bin and the trimmed file takes its name.
        let flac = dir.join("r.flac");
        let st = Command::new(&ff)
            .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
            .arg(&mp3)
            .args(["-c:a", "flac", "-metadata", "artist=Someone"])
            .arg(&flac)
            .status()
            .unwrap();
        assert!(st.success());
        let out3 = trim_blocking(
            &ff,
            TrimRequest {
                path: flac.to_string_lossy().into_owned(),
                start_secs: 0.5,
                end_secs: 3.5,
                fade_in_secs: 0.2,
                fade_out_secs: 0.2,
                curve: "log".into(),
                replace: true,
                copy_cut: false,
            },
        )
        .unwrap();
        assert_eq!(Path::new(&out3.output), flac.as_path());
        assert!(out3.warning.is_none(), "{:?}", out3.warning);
        let d3 = header_duration_secs(&out3.output).unwrap();
        assert!((d3 - 3.0).abs() < 0.05, "duration {d3}");
        let tags = read_tags_impl(&out3.output).unwrap();
        assert_eq!(tags.artist.as_deref(), Some("Someone"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}

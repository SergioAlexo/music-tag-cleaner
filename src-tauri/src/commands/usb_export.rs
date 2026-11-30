//! Playlists → a Rekordbox USB stick for CDJs/XDJs: `export.pdb` (and the
//! newer OneLibrary `exportLibrary.db`), the `PIONEER/USBANLZ` analysis tree
//! with beat grids, waveforms and cues, artwork, and the audio in `Contents/`.
//!
//! The device format is written by `baken-export` (MIT, github.com/M-Igashi/
//! baken), which reproduces rekordbox's own export byte for byte where it can.
//! Its input is a rekordbox `collection.xml`, so this module builds that XML
//! for just the chosen playlists:
//!
//! - **Tracks and hot cues come from Rekordbox's `master.db`** when the file is
//!   in Rekordbox (read through a decrypted temp copy, never written). Hot cue
//!   numbering in `djmdCue.Kind` is 1-3 = A-C and 5-9 = D-H (checked on the
//!   owner's library: 4 is used once and is not a hot cue), 0 = memory cue; an
//!   `OutMsec` > 0 makes it a loop.
//! - **The beat grid comes from Rekordbox's own analysis file** for the track
//!   (`djmdContent.AnalysisDataPath`, its `PQTZ`). baken copies that analysis to
//!   the stick only when the XML's first `TEMPO` matches it, so the TEMPO list
//!   is read from the very same file.
//! - Tracks Rekordbox never analysed get a grid and waveforms generated from
//!   the audio (`generate_analysis`), without cues.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use baken_core::{CancelToken, Progress};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use super::rekordbox_db::{default_db_path, with_plain_db, COLOR_RGB};

/// The export that is running, so Cancel can reach it.
static CANCEL: Mutex<Option<CancelToken>> = Mutex::new(None);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportTrack {
    pub path: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub genre: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub bpm: f64,
    #[serde(default)]
    pub year: String,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub rating: u8,
    #[serde(default)]
    pub comment: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPlaylist {
    pub name: String,
    /// Folder names above it, outermost first (empty = at the top).
    #[serde(default)]
    pub folders: Vec<String>,
    pub tracks: Vec<ExportTrack>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    /// Drive root ("E:\\") or a folder.
    pub device: String,
    pub playlists: Vec<ExportPlaylist>,
    #[serde(default = "yes")]
    pub artwork: bool,
    #[serde(default = "yes")]
    pub one_library: bool,
    #[serde(default = "yes")]
    pub generate_analysis: bool,
    /// Delete audio/analysis on the stick this export doesn't reference.
    #[serde(default)]
    pub prune: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkippedTrack {
    pub name: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExportSummary {
    pub playlists: usize,
    pub tracks: usize,
    /// Tracks whose Rekordbox analysis (grid, cues, waveforms) goes to the stick.
    pub with_rekordbox_analysis: usize,
    /// Tracks that get a generated grid/waveform (not in Rekordbox, or never analysed).
    pub generated: usize,
    /// Tracks found in Rekordbox's library.
    pub in_rekordbox: usize,
    pub hot_cues: usize,
    pub skipped: Vec<SkippedTrack>,
    /// After a real export.
    pub copied: usize,
    pub kept: usize,
    pub artwork: usize,
    pub pruned: usize,
    pub cancelled: bool,
    pub failures: Vec<SkippedTrack>,
    pub warnings: Vec<String>,
}

/// What `master.db` knows about one file.
#[derive(Debug, Clone, Default)]
struct RbTrack {
    title: String,
    artist: String,
    album: String,
    genre: String,
    key: String,
    composer: String,
    label: String,
    remixer: String,
    bpm_x100: i64,
    length: i64,
    bitrate: i64,
    sample_rate: i64,
    year: i64,
    rating: i64,
    comment: String,
    color_id: String,
    analysis: String,
    cues: Vec<RbCue>,
}

#[derive(Debug, Clone)]
struct RbCue {
    kind: i64,
    in_ms: i64,
    out_ms: i64,
    color_index: i64,
    comment: String,
}

fn norm_path(p: &str) -> String {
    p.replace('\\', "/").to_lowercase()
}

fn read_rekordbox(conn: &Connection) -> Result<HashMap<String, RbTrack>, String> {
    let e = |e: rusqlite::Error| format!("Rekordbox library: {e}");
    let mut by_id: HashMap<String, RbTrack> = HashMap::new();
    let mut path_of: HashMap<String, String> = HashMap::new();
    {
        let mut st = conn
            .prepare(
                "SELECT c.ID, c.FolderPath, c.Title, a.Name, al.Name, g.Name, k.ScaleName,
                        co.Name, l.Name, rm.Name, c.BPM, c.Length, c.BitRate, c.SampleRate,
                        c.ReleaseYear, c.Rating, c.Commnt, c.ColorID, c.AnalysisDataPath
                 FROM djmdContent c
                 LEFT JOIN djmdArtist a ON a.ID = c.ArtistID
                 LEFT JOIN djmdAlbum al ON al.ID = c.AlbumID
                 LEFT JOIN djmdGenre g ON g.ID = c.GenreID
                 LEFT JOIN djmdKey k ON k.ID = c.KeyID
                 LEFT JOIN djmdArtist co ON co.ID = c.ComposerID
                 LEFT JOIN djmdLabel l ON l.ID = c.LabelID
                 LEFT JOIN djmdArtist rm ON rm.ID = c.RemixerID
                 WHERE COALESCE(c.rb_local_deleted, 0) = 0",
            )
            .map_err(e)?;
        let rows = st
            .query_map([], |r| {
                let s = |i: usize| -> rusqlite::Result<String> {
                    // Some columns are TEXT in one Rekordbox version and INTEGER in another.
                    Ok(match r.get_ref(i)? {
                        rusqlite::types::ValueRef::Null => String::new(),
                        rusqlite::types::ValueRef::Integer(n) => n.to_string(),
                        rusqlite::types::ValueRef::Real(f) => f.to_string(),
                        rusqlite::types::ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
                        rusqlite::types::ValueRef::Blob(_) => String::new(),
                    })
                };
                let n = |i: usize| -> rusqlite::Result<i64> { Ok(s(i)?.trim().parse::<f64>().map(|f| f as i64).unwrap_or(0)) };
                Ok((
                    s(0)?,
                    s(1)?,
                    RbTrack {
                        title: s(2)?,
                        artist: s(3)?,
                        album: s(4)?,
                        genre: s(5)?,
                        key: s(6)?,
                        composer: s(7)?,
                        label: s(8)?,
                        remixer: s(9)?,
                        bpm_x100: n(10)?,
                        length: n(11)?,
                        bitrate: n(12)?,
                        sample_rate: n(13)?,
                        year: n(14)?,
                        rating: n(15)?,
                        comment: s(16)?,
                        color_id: s(17)?,
                        analysis: s(18)?,
                        cues: Vec::new(),
                    },
                ))
            })
            .map_err(e)?;
        for row in rows {
            let (id, path, t) = row.map_err(e)?;
            path_of.insert(id.clone(), norm_path(&path));
            by_id.insert(id, t);
        }
    }
    {
        let mut st = conn
            .prepare(
                "SELECT ContentID, Kind, InMsec, OutMsec, ColorTableIndex, Comment FROM djmdCue
                 WHERE COALESCE(rb_local_deleted, 0) = 0 ORDER BY ContentID, InMsec",
            )
            .map_err(e)?;
        let rows = st
            .query_map([], |r| {
                Ok((
                    r.get::<_, Option<String>>(0).or_else(|_| r.get::<_, i64>(0).map(|n| Some(n.to_string())))?,
                    r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                    r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                    r.get::<_, Option<i64>>(3)?.unwrap_or(-1),
                    r.get::<_, Option<i64>>(4)?.unwrap_or(0),
                    r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                ))
            })
            .map_err(e)?;
        for row in rows {
            let (cid, kind, in_ms, out_ms, color_index, comment) = row.map_err(e)?;
            if let Some(t) = cid.and_then(|c| by_id.get_mut(&c)) {
                t.cues.push(RbCue { kind, in_ms, out_ms, color_index, comment });
            }
        }
    }
    Ok(by_id
        .into_iter()
        .filter_map(|(id, t)| path_of.get(&id).map(|p| (p.clone(), t)))
        .collect())
}

/// Rekordbox's local analysis cache, where `AnalysisDataPath` is relative to.
fn rekordbox_share_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let p = std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("Pioneer").join("rekordbox").join("share"));
    #[cfg(target_os = "macos")]
    let p = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Pioneer/rekordbox/share"));
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let p: Option<PathBuf> = None;
    p
}

#[derive(Debug, Clone, PartialEq)]
struct TempoPoint {
    start_secs: f64,
    bpm: f64,
    beat_in_bar: u16,
}

/// Grid changes from a `PQTZ` section (whole section incl. its 12-byte
/// header): a point at the first beat and wherever the tempo changes.
fn tempos_from_pqtz(bytes: &[u8]) -> Vec<TempoPoint> {
    if bytes.len() < 0x18 {
        return Vec::new();
    }
    let beats = u32::from_be_bytes(bytes[0x14..0x18].try_into().unwrap()) as usize;
    let mut out: Vec<TempoPoint> = Vec::new();
    for i in 0..beats {
        let at = 0x18 + i * 8;
        let Some(b) = bytes.get(at..at + 8) else { break };
        let beat = u16::from_be_bytes([b[0], b[1]]);
        let tempo = u16::from_be_bytes([b[2], b[3]]);
        let time = u32::from_be_bytes([b[4], b[5], b[6], b[7]]);
        if out.last().is_some_and(|p| (p.bpm * 100.0).round() as u16 == tempo) {
            continue;
        }
        out.push(TempoPoint { start_secs: time as f64 / 1000.0, bpm: tempo as f64 / 100.0, beat_in_bar: beat });
    }
    out
}

fn tempos_for(share: Option<&Path>, analysis: &str) -> Vec<TempoPoint> {
    let (Some(share), false) = (share, analysis.trim().is_empty()) else {
        return Vec::new();
    };
    let dat = share.join(analysis.trim_start_matches(['/', '\\']));
    let Ok(data) = std::fs::read(&dat) else { return Vec::new() };
    let Ok(file) = baken_export::anlz::section::AnlzFile::parse(&data) else { return Vec::new() };
    file.find(b"PQTZ").map(|s| tempos_from_pqtz(&s.bytes)).unwrap_or_default()
}

/// The XML colour of Rekordbox's hot cue menu entry nearest to `index`
/// (`djmdCue.ColorTableIndex`, 0 = none). The codes and colours are
/// baken-export's table of rekordbox's 16 hot cue colours (MIT); the owner's
/// library also holds in-between indexes, which take the nearest.
fn hot_cue_rgb(index: i64) -> Option<(u8, u8, u8)> {
    const MENU: [(i64, (u8, u8, u8)); 16] = [
        (0x01, (48, 90, 255)),
        (0x05, (80, 180, 255)),
        (0x09, (0, 224, 255)),
        (0x0e, (31, 163, 146)),
        (0x12, (16, 177, 118)),
        (0x16, (40, 226, 20)),
        (0x1a, (165, 225, 22)),
        (0x1e, (180, 190, 4)),
        (0x20, (195, 175, 4)),
        (0x26, (224, 100, 27)),
        (0x2a, (230, 40, 40)),
        (0x2d, (255, 18, 123)),
        (0x31, (222, 68, 207)),
        (0x38, (180, 50, 255)),
        (0x3c, (170, 114, 255)),
        (0x3e, (100, 115, 255)),
    ];
    if index <= 0 {
        return None;
    }
    MENU.iter().min_by_key(|(code, _)| (code - index).abs()).map(|(_, rgb)| *rgb)
}

/// `djmdCue.Kind` → XML `Num`: hot cue A-H = 0-7, memory cue = -1, else None.
fn hot_cue_num(kind: i64) -> Option<i32> {
    match kind {
        0 => Some(-1),
        1..=3 => Some(kind as i32 - 1),
        5..=9 => Some(kind as i32 - 2),
        _ => None,
    }
}

fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            c if (c as u32) < 0x20 && c != '\t' => o.push(' '),
            c => o.push(c),
        }
    }
    o
}

fn kind_for(path: &str) -> &'static str {
    match Path::new(path).extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("mp3") => "MP3 File",
        Some("m4a" | "aac" | "mp4") => "M4A File",
        Some("flac") => "FLAC File",
        Some("wav") => "WAV File",
        Some("aif" | "aiff") => "AIFF File",
        _ => "MP3 File",
    }
}

fn or<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.trim().is_empty() { b } else { a }
}

/// Builds the collection XML for the request. Returns it with counts for the summary.
fn build_xml(req: &ExportRequest, rb: &HashMap<String, RbTrack>, share: Option<&Path>) -> (String, usize, usize) {
    let mut ids: HashMap<String, usize> = HashMap::new();
    let mut tracks: Vec<String> = Vec::new();
    let mut in_rb = 0;
    let mut hot = 0;
    for pl in &req.playlists {
        for t in &pl.tracks {
            let key = norm_path(&t.path);
            if ids.contains_key(&key) {
                continue;
            }
            let id = ids.len() + 1;
            ids.insert(key.clone(), id);
            let r = rb.get(&key);
            if r.is_some() {
                in_rb += 1;
            }
            let d = RbTrack::default();
            let r_ = r.unwrap_or(&d);
            let size = std::fs::metadata(&t.path).map(|m| m.len()).unwrap_or(0);
            let bpm = if r_.bpm_x100 > 0 { r_.bpm_x100 as f64 / 100.0 } else { t.bpm };
            let length = if r_.length > 0 { r_.length } else { t.duration.round() as i64 };
            let year = if r_.year > 0 { r_.year.to_string() } else { t.year.chars().take(4).collect() };
            let stars = if r.is_some() { r_.rating.clamp(0, 5) } else { i64::from(t.rating.min(5)) };
            let colour = r_
                .color_id
                .trim()
                .parse::<usize>()
                .ok()
                .filter(|n| (1..=8).contains(n))
                .map(|n| format!(" Colour=\"0x{}\"", COLOR_RGB[n - 1].trim_start_matches('#').to_uppercase()))
                .unwrap_or_default();
            let mut x = format!(
                "    <TRACK TrackID=\"{id}\" Name=\"{}\" Artist=\"{}\" Composer=\"{}\" Album=\"{}\" Genre=\"{}\" Kind=\"{}\" Size=\"{size}\" TotalTime=\"{length}\" Year=\"{}\" AverageBpm=\"{bpm:.2}\" BitRate=\"{}\" SampleRate=\"{}\" Comments=\"{}\" Rating=\"{}\" Location=\"{}\" Remixer=\"{}\" Tonality=\"{}\" Label=\"{}\"{colour}>\n",
                esc(or(&r_.title, &t.title)),
                esc(or(&r_.artist, &t.artist)),
                esc(&r_.composer),
                esc(or(&r_.album, &t.album)),
                esc(or(&r_.genre, &t.genre)),
                kind_for(&t.path),
                esc(&year),
                r_.bitrate.max(0),
                if r_.sample_rate > 0 { r_.sample_rate } else { 44100 },
                esc(or(&r_.comment, &t.comment)),
                stars * 51,
                esc(&baken_core::cdjsafe::encode_location(Path::new(&t.path))),
                esc(&r_.remixer),
                esc(or(&r_.key, &t.key)),
                esc(&r_.label),
            );
            for tp in tempos_for(share, &r_.analysis) {
                x.push_str(&format!(
                    "      <TEMPO Inizio=\"{:.3}\" Bpm=\"{:.2}\" Metro=\"4/4\" Battito=\"{}\"/>\n",
                    tp.start_secs, tp.bpm, tp.beat_in_bar.max(1)
                ));
            }
            for c in &r_.cues {
                let Some(num) = hot_cue_num(c.kind) else { continue };
                if num >= 0 {
                    hot += 1;
                }
                let is_loop = c.out_ms > c.in_ms && c.out_ms > 0;
                let mut m = format!(
                    "      <POSITION_MARK Name=\"{}\" Type=\"{}\" Start=\"{:.3}\"",
                    esc(&c.comment),
                    if is_loop { 4 } else { 0 },
                    c.in_ms as f64 / 1000.0
                );
                if is_loop {
                    m.push_str(&format!(" End=\"{:.3}\"", c.out_ms as f64 / 1000.0));
                }
                m.push_str(&format!(" Num=\"{num}\""));
                if num >= 0 {
                    let (r, g, b) = hot_cue_rgb(c.color_index).unwrap_or((40, 226, 20));
                    m.push_str(&format!(" Red=\"{r}\" Green=\"{g}\" Blue=\"{b}\""));
                }
                m.push_str("/>\n");
                x.push_str(&m);
            }
            x.push_str("    </TRACK>\n");
            tracks.push(x);
        }
    }

    // Playlist tree: folders in first-seen order, playlists inside.
    #[derive(Default)]
    struct Folder {
        children: Vec<(String, Node)>,
    }
    enum Node {
        Folder(Folder),
        List(Vec<usize>),
    }
    let mut root = Folder::default();
    for pl in &req.playlists {
        let mut at = &mut root;
        for f in &pl.folders {
            let pos = at.children.iter().position(|(n, c)| n == f && matches!(c, Node::Folder(_)));
            let i = match pos {
                Some(i) => i,
                None => {
                    at.children.push((f.clone(), Node::Folder(Folder::default())));
                    at.children.len() - 1
                }
            };
            at = match &mut at.children[i].1 {
                Node::Folder(f) => f,
                Node::List(_) => unreachable!(),
            };
        }
        let mut seen = std::collections::HashSet::new();
        let members: Vec<usize> =
            pl.tracks.iter().filter_map(|t| ids.get(&norm_path(&t.path)).copied()).filter(|id| seen.insert(*id)).collect();
        at.children.push((pl.name.clone(), Node::List(members)));
    }
    fn write_folder(out: &mut String, name: &str, f: &Folder, depth: usize) {
        let pad = "  ".repeat(depth);
        out.push_str(&format!("{pad}<NODE Type=\"0\" Name=\"{}\" Count=\"{}\">\n", esc(name), f.children.len()));
        for (n, c) in &f.children {
            match c {
                Node::Folder(sub) => write_folder(out, n, sub, depth + 1),
                Node::List(ids) => {
                    let p2 = "  ".repeat(depth + 1);
                    out.push_str(&format!("{p2}<NODE Name=\"{}\" Type=\"1\" KeyType=\"0\" Entries=\"{}\">\n", esc(n), ids.len()));
                    for id in ids {
                        out.push_str(&format!("{p2}  <TRACK Key=\"{id}\"/>\n"));
                    }
                    out.push_str(&format!("{p2}</NODE>\n"));
                }
            }
        }
        out.push_str(&format!("{pad}</NODE>\n"));
    }
    let mut xml = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<DJ_PLAYLISTS Version=\"1.0.0\">\n");
    xml.push_str("  <PRODUCT Name=\"rekordbox\" Version=\"7.0.0\" Company=\"AlphaTheta\"/>\n");
    xml.push_str(&format!("  <COLLECTION Entries=\"{}\">\n", tracks.len()));
    for t in &tracks {
        xml.push_str(t);
    }
    xml.push_str("  </COLLECTION>\n  <PLAYLISTS>\n");
    write_folder(&mut xml, "ROOT", &root, 2);
    xml.push_str("  </PLAYLISTS>\n</DJ_PLAYLISTS>\n");
    (xml, in_rb, hot)
}

struct Prepared {
    _xml_file: TempFile,
    options: baken_export::Options,
    in_rekordbox: usize,
    hot_cues: usize,
    warnings: Vec<String>,
}

struct TempFile(PathBuf);
impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn check_device(req: &ExportRequest) -> Result<PathBuf, String> {
    let dev = PathBuf::from(req.device.trim());
    if !dev.is_dir() {
        return Err(format!("{} is not a drive or folder that exists", dev.display()));
    }
    // Pruning deletes files: only ever on a removable stick, never a disk.
    if req.prune {
        let letter = req.device.trim().chars().next().map(|c| c.to_ascii_uppercase().to_string()).unwrap_or_default();
        let removable = super::usb::enumerate_removable().unwrap_or_default();
        if !removable.iter().any(|d| d.letter.eq_ignore_ascii_case(&letter)) {
            return Err("\"Remove old tracks from the stick\" only works on a removable USB drive".into());
        }
    }
    Ok(dev)
}

fn prepare(req: &ExportRequest) -> Result<Prepared, String> {
    if req.playlists.iter().all(|p| p.tracks.is_empty()) {
        return Err("The chosen playlists have no tracks".into());
    }
    let device = check_device(req)?;
    let mut warnings = Vec::new();
    let rb = match default_db_path() {
        Some(db) => match with_plain_db(&db, read_rekordbox) {
            Ok(m) => m,
            Err(e) => {
                warnings.push(format!("{e} Exporting without Rekordbox's cues and grids."));
                HashMap::new()
            }
        },
        None => {
            warnings.push("Rekordbox's library wasn't found on this computer, so hot cues can't be included.".into());
            HashMap::new()
        }
    };
    let share = rekordbox_share_dir();
    let (xml, in_rekordbox, hot_cues) = build_xml(req, &rb, share.as_deref());
    let path = std::env::temp_dir().join(format!("mtc-usb-export-{}.xml", std::process::id()));
    std::fs::write(&path, xml).map_err(|e| format!("Could not write the export list: {e}"))?;
    let options = baken_export::Options {
        xml: path.clone(),
        device,
        playlists: Vec::new(),
        anlz_roots: Vec::new(),
        settings_dir: None,
        // Leave the player's own My Settings alone.
        no_settings: true,
        device_name: None,
        cdjsafe: false,
        generate_analysis: req.generate_analysis,
        prune: req.prune,
        onelibrary: req.one_library,
        artwork: req.artwork,
        my_tags: None,
        browse: None,
    };
    Ok(Prepared { _xml_file: TempFile(path), options, in_rekordbox, hot_cues, warnings })
}

fn summarize(plan: &baken_export::Plan, p: &Prepared) -> ExportSummary {
    ExportSummary {
        playlists: plan.selected.len(),
        tracks: plan.tracks.len(),
        with_rekordbox_analysis: plan.tracks.iter().filter(|t| t.anlz.is_some()).count(),
        generated: plan.tracks.iter().filter(|t| t.anlz.is_none()).count(),
        in_rekordbox: p.in_rekordbox,
        hot_cues: p.hot_cues,
        skipped: plan
            .skipped
            .iter()
            .map(|s| SkippedTrack { name: s.name.clone(), reason: s.reason.to_string().replace("pass --generate-analysis", "tick \"Analyse tracks Rekordbox hasn't\"") })
            .collect(),
        warnings: p.warnings.clone(),
        ..Default::default()
    }
}

/// Checks everything and reports what the export would do; writes nothing.
#[tauri::command]
pub async fn usb_export_preview(request: ExportRequest) -> Result<ExportSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = prepare(&request)?;
        let plan = baken_export::plan(&p.options).map_err(|e| e.to_string())?;
        Ok(summarize(&plan, &p))
    })
    .await
    .map_err(|_| "The USB export check panicked".to_string())?
}

struct Emit(AppHandle);
impl Progress for Emit {
    fn on_file_done(&self, done: usize, total: usize, file: &Path) {
        let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let _ = self.0.emit("usb-export-progress", serde_json::json!({ "done": done, "total": total, "file": name }));
    }
}

/// Writes the stick. Emits `usb-export-progress` per file; `usb_export_cancel` stops it.
#[tauri::command]
pub async fn usb_export_run(app: AppHandle, request: ExportRequest) -> Result<ExportSummary, String> {
    let token = CancelToken::new();
    *CANCEL.lock().unwrap() = Some(token.clone());
    let res = tauri::async_runtime::spawn_blocking(move || {
        let p = prepare(&request)?;
        let plan = baken_export::plan(&p.options).map_err(|e| e.to_string())?;
        let mut summary = summarize(&plan, &p);
        let report = baken_export::export(&plan, &Emit(app), &token).map_err(|e| e.to_string())?;
        summary.copied = report.copied;
        summary.kept = report.kept;
        summary.artwork = report.artwork;
        summary.pruned = report.pruned;
        summary.cancelled = report.cancelled;
        summary.failures =
            report.failures.iter().map(|f| SkippedTrack { name: f.name.clone(), reason: f.message.clone() }).collect();
        if let Some(e) = &report.onelibrary_error {
            summary.warnings.push(format!("OneLibrary (CDJ-3000X / XDJ-AZ / OPUS-QUAD) wasn't written: {e}"));
        }
        Ok(summary)
    })
    .await
    .map_err(|_| "The USB export panicked".to_string())?;
    *CANCEL.lock().unwrap() = None;
    res
}

#[tauri::command]
pub fn usb_export_cancel() {
    if let Some(t) = CANCEL.lock().unwrap().as_ref() {
        t.cancel();
    }
}

#[cfg(test)]
mod tests {

    /// Real export of one of the owner's Rekordbox playlists into a folder
    /// (never a drive): `MTC_USB_TEST_DIR=<empty dir> cargo test
    /// export_owner_playlist -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn export_owner_playlist() {
        let Ok(dir) = std::env::var("MTC_USB_TEST_DIR") else { return };
        let db = default_db_path().expect("master.db");
        let snap = crate::commands::rekordbox_db::read_snapshot(&db).unwrap();
        let by_id: HashMap<&str, &crate::commands::dj_playlists::DjTrack> =
            snap.tracks.iter().map(|t| (t.id.as_str(), t)).collect();
        let (node, members) = snap
            .nodes
            .iter()
            .filter(|n| n.kind == "playlist")
            .filter_map(|n| snap.members.get(&n.id).map(|m| (n, m)))
            .find(|(_, m)| (4..=12).contains(&m.len()))
            .expect("a small playlist");
        let tracks = members
            .iter()
            .filter_map(|id| by_id.get(id.as_str()))
            .map(|t| ExportTrack {
                path: t.path.clone(),
                title: t.title.clone(),
                artist: t.artist.clone(),
                album: t.album.clone(),
                genre: t.genre.clone(),
                key: t.key.clone(),
                bpm: t.bpm,
                year: t.year.clone(),
                duration: t.duration,
                rating: t.rating,
                comment: t.comment.clone(),
            })
            .collect();
        let req = ExportRequest {
            device: dir,
            playlists: vec![ExportPlaylist { name: node.name.clone(), folders: vec!["MTC test".into()], tracks }],
            artwork: true,
            one_library: true,
            generate_analysis: true,
            prune: false,
        };
        let p = prepare(&req).unwrap();
        let plan = baken_export::plan(&p.options).unwrap();
        let mut summary = summarize(&plan, &p);
        let report = baken_export::export(&plan, &(), &CancelToken::new()).unwrap();
        summary.copied = report.copied;
        summary.artwork = report.artwork;
        println!("playlist {:?}: {summary:#?}", node.name);
        println!("onelibrary written={} err={:?} failures={:?}", report.onelibrary_written, report.onelibrary_error, report.failures.len());
    }
    use super::*;

    #[test]
    fn hot_cue_numbers_follow_rekordbox_kinds() {
        assert_eq!(hot_cue_num(0), Some(-1));
        assert_eq!(hot_cue_num(1), Some(0));
        assert_eq!(hot_cue_num(3), Some(2));
        assert_eq!(hot_cue_num(4), None);
        assert_eq!(hot_cue_num(5), Some(3));
        assert_eq!(hot_cue_num(9), Some(7));
    }

    #[test]
    fn hot_cue_colours_take_the_nearest_menu_entry() {
        assert_eq!(hot_cue_rgb(0), None);
        assert_eq!(hot_cue_rgb(0x2a), Some((230, 40, 40)));
        assert_eq!(hot_cue_rgb(43), Some((230, 40, 40)));
        assert_eq!(hot_cue_rgb(8), Some((0, 224, 255)));
    }

    #[test]
    fn pqtz_gives_first_beat_and_tempo_changes() {
        let mut b = vec![0u8; 0x18];
        b[0..4].copy_from_slice(b"PQTZ");
        let beats: [(u16, u16, u32); 4] = [(1, 12800, 70), (2, 12800, 539), (3, 12900, 1008), (4, 12900, 1473)];
        b[0x14..0x18].copy_from_slice(&(beats.len() as u32).to_be_bytes());
        for (n, t, ms) in beats {
            b.extend_from_slice(&n.to_be_bytes());
            b.extend_from_slice(&t.to_be_bytes());
            b.extend_from_slice(&ms.to_be_bytes());
        }
        assert_eq!(
            tempos_from_pqtz(&b),
            vec![
                TempoPoint { start_secs: 0.07, bpm: 128.0, beat_in_bar: 1 },
                TempoPoint { start_secs: 1.008, bpm: 129.0, beat_in_bar: 3 },
            ]
        );
    }

    #[test]
    fn xml_parses_back_with_tree_cues_and_grid() {
        let req = ExportRequest {
            device: ".".into(),
            playlists: vec![
                ExportPlaylist {
                    name: "Warm-up".into(),
                    folders: vec!["Sets".into()],
                    tracks: vec![ExportTrack {
                        path: "C:/Music/A & B.mp3".into(),
                        title: "Song".into(),
                        artist: "Max Korzh".into(),
                        album: String::new(),
                        genre: "RU".into(),
                        key: "Am".into(),
                        bpm: 128.0,
                        year: "2016".into(),
                        duration: 200.0,
                        rating: 4,
                        comment: String::new(),
                    }],
                },
                ExportPlaylist { name: "Peak".into(), folders: vec!["Sets".into()], tracks: vec![] },
            ],
            artwork: true,
            one_library: true,
            generate_analysis: true,
            prune: false,
        };
        let mut rb = HashMap::new();
        rb.insert(
            norm_path("C:/Music/A & B.mp3"),
            RbTrack {
                title: "Song".into(),
                rating: 4,
                cues: vec![
                    RbCue { kind: 1, in_ms: 61022, out_ms: -1, color_index: 0x2a, comment: "Drop".into() },
                    RbCue { kind: 0, in_ms: 70, out_ms: 8581, color_index: 0, comment: String::new() },
                ],
                ..Default::default()
            },
        );
        let (xml, in_rb, hot) = build_xml(&req, &rb, None);
        assert_eq!((in_rb, hot), (1, 1));
        let lib = baken_export::collection::Library::parse(xml.as_bytes()).expect("baken reads our XML");
        assert_eq!(lib.tracks.len(), 1);
        let t = &lib.tracks[0];
        assert_eq!(t.location.replace('\\', "/"), "C:/Music/A & B.mp3");
        assert_eq!(t.rating, 204);
        assert_eq!(t.cues.len(), 2);
        let hot = t.cues.iter().find(|c| c.num == 0).unwrap();
        assert!((hot.start - 61.022).abs() < 1e-6);
        assert_eq!(hot.rgb, Some((230, 40, 40)));
        let lp = t.cues.iter().find(|c| c.num == -1).unwrap();
        assert_eq!(lp.kind, 4);
        let names: Vec<&str> = lib.playlists.iter().map(|p| p.path.as_str()).collect();
        assert!(names.iter().any(|p| p.ends_with("Warm-up")), "{names:?}");
        let warm = lib.playlists.iter().find(|p| p.name == "Warm-up").unwrap();
        assert_eq!(warm.track_ids, vec![1]);
    }
}

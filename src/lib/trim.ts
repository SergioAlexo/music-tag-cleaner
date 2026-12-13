/**
 * Pure helpers for the Trim / Fade dialog: decoding `trim_analyze`'s binary
 * envelope, finding the silence, loudness curves and fade gains that match
 * FFmpeg's `afade` so the preview sounds like the file that gets written.
 */

export interface TrimHeader {
  durationSecs: number;
  sampleRate: number;
  channels: number;
  hopSecs: number;
  count: number;
  codec: string | null;
  bitrateKbps: number | null;
  ffmpeg: boolean;
  canCopyCut: boolean;
}

export interface TrimAnalysis {
  header: TrimHeader;
  /** Per hop, -1..1. */
  min: Float32Array;
  max: Float32Array;
  /** Mean square per hop (linear power, 0..1). */
  ms: Float32Array;
  /** max(|min|, |max|) per hop, as dBFS. */
  peakDb: Float32Array;
  /** Short-term RMS (~300 ms window centred on the hop), dBFS. */
  loudDb: Float32Array;
}

export type FadeCurve = "tri" | "qsin" | "log" | "exp";

export const FADE_CURVES: { value: FadeCurve; label: string }[] = [
  { value: "qsin", label: "Smooth (sine)" },
  { value: "tri", label: "Linear" },
  { value: "log", label: "Logarithmic (fast)" },
  { value: "exp", label: "Exponential (slow)" },
];

/** Floor for every dB value: below this is "nothing" for display purposes. */
export const DB_FLOOR = -96;

export function toDb(linear: number): number {
  return linear > 0 ? Math.max(DB_FLOOR, 20 * Math.log10(linear)) : DB_FLOOR;
}

/** Layout written by `encode_analysis` in trim.rs. */
export function parseAnalysis(buf: ArrayBuffer, loudWindowSecs = 0.3): TrimAnalysis {
  const view = new DataView(buf);
  const hlen = view.getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hlen))) as TrimHeader;
  const off = Math.ceil((4 + hlen) / 4) * 4;
  const n = header.count;
  // Copy out: the slice may not be 4-byte aligned relative to a shared buffer.
  const arr = (k: number) => new Float32Array(buf.slice(off + k * n * 4, off + (k + 1) * n * 4));
  const min = arr(0);
  const max = arr(1);
  const ms = arr(2);
  const peakDb = new Float32Array(n);
  for (let i = 0; i < n; i++) peakDb[i] = toDb(Math.max(-min[i], max[i]));
  const loudDb = shortTermDb(ms, Math.max(1, Math.round(loudWindowSecs / header.hopSecs)));
  return { header, min, max, ms, peakDb, loudDb };
}

/** Centred moving average of mean-square power over `win` hops, in dB. */
export function shortTermDb(ms: Float32Array, win: number): Float32Array {
  const n = ms.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + ms[i];
  const out = new Float32Array(n);
  const half = Math.floor(win / 2);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n, i + half + 1);
    out[i] = toDb(Math.sqrt((prefix[b] - prefix[a]) / (b - a)));
  }
  return out;
}

/**
 * Where the sound starts and ends: the first and last hop whose peak rises
 * above `thresholdDb`. `keepSecs` of the quiet after the last sound is kept,
 * so the very end of a reverb tail that dips under the threshold isn't
 * chopped. Returns null when nothing in the file is that loud.
 */
export function detectSilence(
  a: Pick<TrimAnalysis, "peakDb" | "header">,
  thresholdDb: number,
  keepSecs = 0,
): { start: number; end: number } | null {
  const { peakDb, header } = a;
  let first = -1;
  let last = -1;
  for (let i = 0; i < peakDb.length; i++) {
    if (peakDb[i] > thresholdDb) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return null;
  const hop = header.hopSecs;
  const dur = header.durationSecs;
  return {
    start: Math.max(0, first * hop),
    end: Math.min(dur, (last + 1) * hop + keepSecs),
  };
}

/** FFmpeg `afade` gain curves (libavfilter/af_afade.c), x = 0..1 through the fade. */
export function fadeGain(curve: FadeCurve, x: number): number {
  const g = Math.min(1, Math.max(0, x));
  switch (curve) {
    case "tri":
      return g;
    case "qsin":
      return Math.sin((g * Math.PI) / 2);
    case "log":
      return g <= 0 ? 0 : Math.min(1, Math.max(0, 1 + 0.2 * Math.log10(g)));
    case "exp":
      return Math.exp(-11.512925464970227 * (1 - g));
  }
}

export interface TrimSelection {
  start: number;
  end: number;
  fadeIn: number;
  fadeOut: number;
  curve: FadeCurve;
}

/** Gain the written file will have at source time `t` (0 outside the cut). */
export function gainAt(sel: TrimSelection, t: number): number {
  if (t < sel.start || t > sel.end) return 0;
  let g = 1;
  if (sel.fadeIn > 0 && t < sel.start + sel.fadeIn) g *= fadeGain(sel.curve, (t - sel.start) / sel.fadeIn);
  if (sel.fadeOut > 0 && t > sel.end - sel.fadeOut) g *= fadeGain(sel.curve, (sel.end - t) / sel.fadeOut);
  return g;
}

/** "m:ss.mmm" (or "h:mm:ss.mmm"). */
export function formatTime(secs: number): string {
  if (!Number.isFinite(secs)) return "--:--";
  const s = Math.max(0, secs);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = s - h * 3600 - m * 60;
  const ss = rest.toFixed(3).padStart(6, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Accepts "83.5", "1:23.5", "0:01:23.500"; null when it isn't a time. */
export function parseTime(text: string): number | null {
  const parts = text.trim().split(":");
  if (!parts.length || parts.length > 3 || parts.some((p) => !/^\d+(\.\d*)?$/.test(p.trim()))) return null;
  return parts.reduce((acc, p) => acc * 60 + parseFloat(p), 0);
}

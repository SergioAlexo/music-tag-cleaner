import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  Loader2,
  Maximize2,
  Package,
  Pause,
  Play,
  Scissors,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import type { Notify } from "../hooks/useFiles";
import { basename } from "../types";
import {
  DB_FLOOR,
  FADE_CURVES,
  detectSilence,
  formatTime,
  gainAt,
  parseAnalysis,
  parseTime,
  type FadeCurve,
  type TrimAnalysis,
  type TrimSelection,
} from "../lib/trim";
import { releasePlayback, takeOverPlayback } from "./AudioPreview";
import { Button, Card, cn, inputClass, selectClass } from "./ui";

export interface TrimOutcome {
  output: string;
  warning: string | null;
}

/** Last choices, kept between opens (not worth a settings migration). */
const PREFS_KEY = "mtc.trimPrefs";
interface TrimPrefs {
  replace: boolean;
  thresholdDb: number;
  keepSecs: number;
  curve: FadeCurve;
  dbScale: boolean;
}
const DEFAULT_PREFS: TrimPrefs = { replace: true, thresholdDb: -60, keepSecs: 0.3, curve: "qsin", dbScale: false };
function loadPrefs(): TrimPrefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** Shortest selectable length, matches the 0.1 s floor in trim.rs. */
const MIN_LEN = 0.1;
/** Narrowest zoom: a quarter second across the whole width. */
const MIN_SPAN = 0.25;
/** The loudness graph's bottom; anything quieter sits on the floor. */
const LOUD_RANGE_DB = 84;
/** dB-scale waveform shows this many dB above the centre line. */
const WAVE_DB_RANGE = 72;

type View = { a: number; b: number };
type Drag = "in" | "out" | "fi" | "fo" | "pan" | "seek";

interface Colors {
  primary: string;
  muted: string;
  fg: string;
  border: string;
  bg: string;
}

function readColors(): Colors {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  return {
    primary: v("--primary", "#10b981"),
    muted: v("--muted-foreground", "#a1a1aa"),
    fg: v("--foreground", "#fafafa"),
    border: v("--border", "#26262b"),
    bg: v("--card", "#111113"),
  };
}

const IN_COLOR = "#22c55e";
const OUT_COLOR = "#ef4444";
const FADE_COLOR = "#f59e0b";

const TICK_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];

function tickLabel(t: number, step: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const dec = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return `${m}:${s.toFixed(dec).padStart(dec ? 3 + dec : 2, "0")}`;
}

/** Sizes a canvas to its CSS box × devicePixelRatio and returns a context in CSS pixels. */
function prepCanvas(c: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  const dpr = window.devicePixelRatio || 1;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

/** Hop index range that one pixel column [t0, t1) covers. */
function hopRange(a: TrimAnalysis, t0: number, t1: number): [number, number] {
  const hop = a.header.hopSecs;
  const n = a.header.count;
  const i0 = Math.max(0, Math.floor(t0 / hop));
  const i1 = Math.min(n, Math.max(i0 + 1, Math.ceil(t1 / hop)));
  return [i0, i1];
}

function drawSelectionChrome(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  view: View,
  sel: TrimSelection,
  handles: boolean,
) {
  const x = (t: number) => ((t - view.a) / (view.b - view.a)) * w;
  // Dim what will be cut.
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  const xs = x(sel.start);
  const xe = x(sel.end);
  if (xs > 0) ctx.fillRect(0, 0, Math.min(w, xs), h);
  if (xe < w) ctx.fillRect(Math.max(0, xe), 0, w - Math.max(0, xe), h);
  ctx.lineWidth = 2;
  for (const [t, color, label] of [
    [sel.start, IN_COLOR, "IN"],
    [sel.end, OUT_COLOR, "OUT"],
  ] as const) {
    const px = x(t);
    if (px < -2 || px > w + 2) continue;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
    if (handles) {
      ctx.fillStyle = color;
      const tw = label === "IN" ? 20 : 28;
      const tx = label === "IN" ? px : px - tw;
      ctx.fillRect(tx, 0, tw, 13);
      ctx.fillStyle = "#000";
      ctx.font = "bold 9px ui-sans-serif, system-ui";
      ctx.fillText(label, tx + 4, 10);
    }
  }
}

function drawWave(
  c: HTMLCanvasElement,
  w: number,
  h: number,
  a: TrimAnalysis,
  view: View,
  sel: TrimSelection,
  dbScale: boolean,
  col: Colors,
) {
  const ctx = prepCanvas(c, w, h);
  if (!ctx) return;
  const span = view.b - view.a;
  const rulerH = 14;
  const wh = h - rulerH;
  const mid = wh / 2;
  const amp = (v: number) => {
    if (!dbScale) return v;
    const m = Math.abs(v);
    const d = m > 0 ? 20 * Math.log10(m) : DB_FLOOR;
    return Math.sign(v) * Math.max(0, (d + WAVE_DB_RANGE) / WAVE_DB_RANGE);
  };
  const y = (v: number) => mid - amp(v) * mid * 0.96;

  // Centre line + dB-scale guides.
  ctx.strokeStyle = col.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, mid + 0.5);
  ctx.lineTo(w, mid + 0.5);
  ctx.stroke();
  if (dbScale) {
    ctx.fillStyle = col.muted;
    ctx.font = "9px ui-sans-serif, system-ui";
    for (const d of [-12, -24, -48]) {
      const v = Math.pow(10, d / 20);
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.moveTo(0, y(v) + 0.5);
      ctx.lineTo(w, y(v) + 0.5);
      ctx.moveTo(0, y(-v) + 0.5);
      ctx.lineTo(w, y(-v) + 0.5);
      ctx.stroke();
      ctx.globalAlpha = 0.8;
      ctx.fillText(`${d} dB`, 3, y(v) - 2);
    }
    ctx.globalAlpha = 1;
  }

  for (let px = 0; px < w; px++) {
    const t0 = view.a + (px / w) * span;
    const t1 = t0 + span / w;
    const [i0, i1] = hopRange(a, t0, t1);
    if (i0 >= a.header.count) break;
    let mn = 0;
    let mx = 0;
    let msum = 0;
    for (let i = i0; i < i1; i++) {
      if (a.min[i] < mn) mn = a.min[i];
      if (a.max[i] > mx) mx = a.max[i];
      msum += a.ms[i];
    }
    const rms = Math.sqrt(msum / (i1 - i0));
    const inside = t1 > sel.start && t0 < sel.end;
    ctx.fillStyle = inside ? col.primary : col.muted;
    ctx.globalAlpha = inside ? 0.9 : 0.5;
    const top = y(mx);
    ctx.fillRect(px, top, 1, Math.max(1, y(mn) - top));
    ctx.globalAlpha = inside ? 1 : 0.6;
    ctx.fillStyle = inside ? col.fg : col.muted;
    ctx.globalAlpha *= 0.35;
    const rt = y(rms);
    ctx.fillRect(px, rt, 1, Math.max(1, y(-rms) - rt));
  }
  ctx.globalAlpha = 1;

  drawSelectionChrome(ctx, w, wh, view, sel, true);

  // The gain the written file will have: fades drawn as a curve over the cut.
  const x = (t: number) => ((t - view.a) / span) * w;
  ctx.strokeStyle = FADE_COLOR;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  const px0 = Math.max(0, Math.floor(x(sel.start)));
  const px1 = Math.min(w, Math.ceil(x(sel.end)));
  for (let px = px0; px <= px1; px++) {
    const t = Math.min(sel.end, Math.max(sel.start, view.a + (px / w) * span));
    const gy = 16 + (1 - gainAt(sel, t)) * (wh - 20);
    if (px === px0) ctx.moveTo(px, gy);
    else ctx.lineTo(px, gy);
  }
  ctx.stroke();
  // Fade handles: drag these to set the fade lengths.
  for (const t of [sel.start + sel.fadeIn, sel.end - sel.fadeOut]) {
    const px = x(t);
    if (px < -6 || px > w + 6) continue;
    ctx.fillStyle = FADE_COLOR;
    ctx.fillRect(px - 5, 15, 10, 10);
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 1;
    ctx.strokeRect(px - 5 + 0.5, 15.5, 9, 9);
  }

  // Time ruler.
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, wh, w, rulerH);
  ctx.strokeStyle = col.border;
  ctx.beginPath();
  ctx.moveTo(0, wh + 0.5);
  ctx.lineTo(w, wh + 0.5);
  ctx.stroke();
  const step = TICK_STEPS.find((s) => (s / span) * w >= 80) ?? 1200;
  ctx.fillStyle = col.muted;
  ctx.font = "9px ui-monospace, monospace";
  for (let t = Math.ceil(view.a / step) * step; t <= view.b; t += step) {
    const px = Math.round(x(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, wh);
    ctx.lineTo(px, wh + 4);
    ctx.stroke();
    ctx.fillText(tickLabel(t, step), px + 2, wh + 11);
  }
}

function drawLoudness(
  c: HTMLCanvasElement,
  w: number,
  h: number,
  a: TrimAnalysis,
  view: View,
  sel: TrimSelection,
  thresholdDb: number,
  col: Colors,
) {
  const ctx = prepCanvas(c, w, h);
  if (!ctx) return;
  const span = view.b - view.a;
  const yy = (db: number) => Math.min(h, Math.max(0, (-db / LOUD_RANGE_DB) * h));

  ctx.font = "9px ui-sans-serif, system-ui";
  ctx.lineWidth = 1;
  for (let d = -12; d > -LOUD_RANGE_DB; d -= 12) {
    ctx.strokeStyle = col.border;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(yy(d)) + 0.5);
    ctx.lineTo(w, Math.round(yy(d)) + 0.5);
    ctx.stroke();
  }

  // Short-term loudness as a filled area, peak level as a thin line.
  ctx.fillStyle = col.primary;
  ctx.globalAlpha = 0.45;
  ctx.beginPath();
  ctx.moveTo(0, h);
  const peaks: number[] = [];
  for (let px = 0; px < w; px++) {
    const t0 = view.a + (px / w) * span;
    const [i0, i1] = hopRange(a, t0, t0 + span / w);
    let loud = DB_FLOOR;
    let peak = DB_FLOOR;
    if (i0 < a.header.count) {
      for (let i = i0; i < i1; i++) {
        if (a.loudDb[i] > loud) loud = a.loudDb[i];
        if (a.peakDb[i] > peak) peak = a.peakDb[i];
      }
    }
    ctx.lineTo(px, yy(loud));
    peaks.push(peak);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 0.7;
  ctx.strokeStyle = col.fg;
  ctx.beginPath();
  peaks.forEach((p, px) => (px ? ctx.lineTo(px, yy(p)) : ctx.moveTo(px, yy(p))));
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Silence threshold.
  ctx.strokeStyle = FADE_COLOR;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(0, Math.round(yy(thresholdDb)) + 0.5);
  ctx.lineTo(w, Math.round(yy(thresholdDb)) + 0.5);
  ctx.stroke();
  ctx.setLineDash([]);

  drawSelectionChrome(ctx, w, h, view, sel, false);

  // Labels last so the dimming doesn't swallow them.
  ctx.fillStyle = col.muted;
  for (let d = -12; d > -LOUD_RANGE_DB; d -= 12) ctx.fillText(`${d}`, 3, yy(d) - 2);
  ctx.fillStyle = FADE_COLOR;
  ctx.fillText(`silence < ${thresholdDb} dB`, w - 92, yy(thresholdDb) - 3);
}

function drawOverview(
  c: HTMLCanvasElement,
  w: number,
  h: number,
  a: TrimAnalysis,
  view: View,
  sel: TrimSelection,
  col: Colors,
) {
  const ctx = prepCanvas(c, w, h);
  if (!ctx) return;
  const full = { a: 0, b: a.header.durationSecs };
  const mid = h / 2;
  ctx.fillStyle = col.muted;
  for (let px = 0; px < w; px++) {
    const t0 = (px / w) * full.b;
    const [i0, i1] = hopRange(a, t0, t0 + full.b / w);
    let m = 0;
    for (let i = i0; i < i1; i++) m = Math.max(m, a.max[i], -a.min[i]);
    ctx.fillRect(px, mid - m * mid, 1, Math.max(1, m * h));
  }
  drawSelectionChrome(ctx, w, h, full, sel, false);
  const x0 = (view.a / full.b) * w;
  const x1 = (view.b / full.b) * w;
  ctx.strokeStyle = col.fg;
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.max(0.5, x0 + 0.5), 0.5, Math.max(3, x1 - x0 - 1), h - 1);
}

function TimeField({
  label,
  value,
  onCommit,
  color,
  suffix,
}: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  color?: string;
  suffix?: string;
}) {
  const fmt = suffix ? value.toFixed(2) : formatTime(value);
  const [text, setText] = useState(fmt);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(fmt);
  }, [fmt, editing]);
  const commit = () => {
    setEditing(false);
    const v = suffix ? parseFloat(text) : parseTime(text);
    if (v != null && Number.isFinite(v)) onCommit(v);
    else setText(fmt);
  };
  return (
    <label className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
        {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
        {label}
      </span>
      <span className="relative">
        <input
          className={cn(inputClass, "h-8 w-[104px] font-mono text-xs", suffix && "w-[76px] pr-5")}
          value={text}
          onFocus={() => setEditing(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") {
              setText(fmt);
              setEditing(false);
              (e.target as HTMLInputElement).blur();
              e.stopPropagation();
            }
          }}
        />
        {suffix && (
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">
            {suffix}
          </span>
        )}
      </span>
    </label>
  );
}

/**
 * Trim / Fade one track: a zoomable high-resolution waveform, a loudness
 * graph under it (so a reverb tail that's still audible is obvious before it
 * gets cut), draggable In/Out and fade handles, and a preview that plays the
 * result with the fades applied.
 */
export function TrimDialog({
  path,
  ffmpegInstalled,
  onClose,
  onDone,
  onGoComponents,
  notify,
}: {
  path: string;
  ffmpegInstalled: boolean;
  onClose: () => void;
  onDone: (outcome: TrimOutcome, replaced: boolean) => void;
  onGoComponents: () => void;
  notify: Notify;
}) {
  const [analysis, setAnalysis] = useState<TrimAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<TrimPrefs>(loadPrefs);
  const [sel, setSel] = useState<TrimSelection>({ start: 0, end: 0, fadeIn: 0, fadeOut: 0, curve: prefs.curve });
  const [view, setView] = useState<View>({ a: 0, b: 1 });
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [previewResult, setPreviewResult] = useState(true);
  const [copyCut, setCopyCut] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(900);
  const colors = useMemo(readColors, []);

  const wrapRef = useRef<HTMLDivElement>(null);
  const waveRef = useRef<HTMLCanvasElement>(null);
  const loudRef = useRef<HTMLCanvasElement>(null);
  const overRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef(0);
  const selRef = useRef(sel);
  selRef.current = sel;
  const previewRef = useRef(previewResult);
  previewRef.current = previewResult;
  const viewRef = useRef(view);
  viewRef.current = view;

  const dur = analysis?.header.durationSecs ?? 0;

  const savePrefs = (patch: Partial<TrimPrefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      return next;
    });

  // ---- load ---------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    invoke<ArrayBuffer>("trim_analyze", { path })
      .then((buf) => {
        if (cancelled) return;
        const a = parseAnalysis(buf);
        setAnalysis(a);
        const d = a.header.durationSecs;
        // Suggest cutting only the end: trimming the start shifts every cue
        // and beatgrid the DJ apps have stored for this file.
        const found = detectSilence(a, prefs.thresholdDb, prefs.keepSecs);
        const end = found && d - found.end > 0.05 ? found.end : d;
        setSel((s) => ({ ...s, start: 0, end }));
        setView({ a: 0, b: d });
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // ---- layout -------------------------------------------------------------
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(200, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, [analysis]);

  useEffect(() => {
    if (!analysis) return;
    if (waveRef.current) drawWave(waveRef.current, width, 220, analysis, view, sel, prefs.dbScale, colors);
    if (loudRef.current) drawLoudness(loudRef.current, width, 120, analysis, view, sel, prefs.thresholdDb, colors);
    if (overRef.current) drawOverview(overRef.current, width, 36, analysis, view, sel, colors);
  }, [analysis, width, view, sel, prefs.dbScale, prefs.thresholdDb, colors]);

  // ---- selection edits ------------------------------------------------------
  const clampSel = useCallback(
    (s: TrimSelection): TrimSelection => {
      const d = dur || s.end;
      let start = Math.min(Math.max(0, s.start), d - MIN_LEN);
      let end = Math.max(Math.min(d, s.end), start + MIN_LEN);
      start = Math.max(0, Math.min(start, end - MIN_LEN));
      end = Math.min(d, end);
      const len = end - start;
      const fadeIn = Math.min(Math.max(0, s.fadeIn), len);
      const fadeOut = Math.min(Math.max(0, s.fadeOut), len - fadeIn);
      return { ...s, start, end, fadeIn, fadeOut };
    },
    [dur],
  );
  const edit = (patch: Partial<TrimSelection>) => setSel((s) => clampSel({ ...s, ...patch }));

  // ---- playback -------------------------------------------------------------
  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    const el = audioRef.current;
    if (el) el.pause();
    setPlaying(false);
  }, []);

  const unloadAudio = useCallback(() => {
    stop();
    const el = audioRef.current;
    if (el) {
      // Drop the file handle: WebView2 keeps the file open while an <audio>
      // has it loaded, and replacing the original needs to move it.
      el.removeAttribute("src");
      el.load();
    }
    audioRef.current = null;
    releasePlayback(stop);
  }, [stop]);

  useEffect(() => () => unloadAudio(), [unloadAudio]);

  const tick = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    const t = el.currentTime;
    const s = selRef.current;
    if (previewRef.current) {
      el.volume = Math.min(1, Math.max(0, gainAt(s, t)));
      if (t >= s.end) {
        stop();
        setPlayhead(s.end);
        return;
      }
    } else {
      el.volume = 1;
    }
    setPlayhead(t);
    // Keep the playhead in view.
    const v = viewRef.current;
    if (t > v.b || t < v.a) {
      const span = v.b - v.a;
      setView({ a: Math.max(0, t - span * 0.1), b: Math.max(0, t - span * 0.1) + span });
    }
    if (el.ended) {
      stop();
      return;
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [stop]);

  const playFrom = useCallback(
    (from: number) => {
      let el = audioRef.current;
      if (!el) {
        el = new Audio(convertFileSrc(path));
        el.preload = "auto";
        audioRef.current = el;
      }
      const s = selRef.current;
      let t = from;
      if (previewRef.current && (t < s.start || t >= s.end - 0.01)) t = s.start;
      el.currentTime = t;
      el.volume = previewRef.current ? Math.min(1, gainAt(s, t)) : 1;
      takeOverPlayback(stop);
      setPlayhead(t);
      el.play()
        .then(() => {
          setPlaying(true);
          cancelAnimationFrame(rafRef.current);
          rafRef.current = requestAnimationFrame(tick);
        })
        .catch((e) => notify(`Couldn't play: ${e}`, "error"));
    },
    [path, stop, tick, notify],
  );

  const togglePlay = () => (playing ? stop() : playFrom(playhead));

  // ---- zoom / pan -------------------------------------------------------------
  const setViewClamped = useCallback(
    (a: number, b: number) => {
      if (!dur) return;
      const span = Math.min(dur, Math.max(MIN_SPAN, b - a));
      const na = Math.max(0, Math.min(a, dur - span));
      setView({ a: na, b: na + span });
    },
    [dur],
  );
  const zoomAround = (t: number, factor: number) => {
    const v = viewRef.current;
    const span = (v.b - v.a) * factor;
    const frac = (t - v.a) / (v.b - v.a);
    setViewClamped(t - frac * span, t - frac * span + span);
  };
  const focusOn = (t: number, span = 6) => setViewClamped(t - span / 2, t + span / 2);

  // Wheel needs a non-passive listener to stop the dialog from scrolling.
  useEffect(() => {
    const els = [waveRef.current, loudRef.current].filter(Boolean) as HTMLCanvasElement[];
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
      const t = v.a + ((e.clientX - rect.left) / rect.width) * (v.b - v.a);
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const d = (e.deltaX || e.deltaY) / rect.width;
        setViewClamped(v.a + d * (v.b - v.a), v.b + d * (v.b - v.a));
      } else {
        const factor = Math.pow(1.0015, e.deltaY);
        const span = (v.b - v.a) * factor;
        const frac = (t - v.a) / (v.b - v.a);
        setViewClamped(t - frac * span, t - frac * span + span);
      }
    };
    els.forEach((el) => el.addEventListener("wheel", onWheel, { passive: false }));
    return () => els.forEach((el) => el.removeEventListener("wheel", onWheel));
  }, [analysis, setViewClamped]);

  // ---- pointer on waveform / loudness -------------------------------------------
  const dragRef = useRef<{ kind: Drag; x0: number; view0: View; moved: boolean } | null>(null);

  const timeAt = (e: React.PointerEvent | PointerEvent, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const v = viewRef.current;
    return v.a + ((e.clientX - rect.left) / rect.width) * (v.b - v.a);
  };

  const hitTest = (e: React.PointerEvent, el: HTMLElement, isWave: boolean): Drag => {
    const rect = el.getBoundingClientRect();
    const v = viewRef.current;
    const s = selRef.current;
    const x = (t: number) => ((t - v.a) / (v.b - v.a)) * rect.width;
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (isWave && py >= 10 && py <= 30) {
      if (Math.abs(px - x(s.start + s.fadeIn)) <= 7) return "fi";
      if (Math.abs(px - x(s.end - s.fadeOut)) <= 7) return "fo";
    }
    const dIn = Math.abs(px - x(s.start));
    const dOut = Math.abs(px - x(s.end));
    if (Math.min(dIn, dOut) <= 6) return dIn <= dOut ? "in" : "out";
    return "seek";
  };

  const onPointerDown = (isWave: boolean) => (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    dragRef.current = { kind: hitTest(e, el, isWave), x0: e.clientX, view0: viewRef.current, moved: false };
  };

  const onPointerMove = (isWave: boolean) => (e: React.PointerEvent<HTMLCanvasElement>) => {
    const el = e.currentTarget;
    const t = timeAt(e, el);
    setHover(Math.max(0, Math.min(dur, t)));
    const d = dragRef.current;
    if (!d) {
      const k = hitTest(e, el, isWave);
      el.style.cursor = k === "seek" ? "text" : "ew-resize";
      return;
    }
    if (Math.abs(e.clientX - d.x0) > 3) d.moved = true;
    if (!d.moved) return;
    const s = selRef.current;
    switch (d.kind) {
      case "in":
        edit({ start: t });
        break;
      case "out":
        edit({ end: t });
        break;
      case "fi":
        edit({ fadeIn: t - s.start });
        break;
      case "fo":
        edit({ fadeOut: s.end - t });
        break;
      case "seek":
        d.kind = "pan";
        break;
      case "pan": {
        const rect = el.getBoundingClientRect();
        const span = d.view0.b - d.view0.a;
        const dt = ((e.clientX - d.x0) / rect.width) * span;
        setViewClamped(d.view0.a - dt, d.view0.b - dt);
        break;
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || d.moved) return;
    if (d.kind === "seek" || d.kind === "in" || d.kind === "out") {
      const t = Math.max(0, Math.min(dur, timeAt(e, e.currentTarget)));
      setPlayhead(t);
      if (playing) {
        const el = audioRef.current;
        if (el) el.currentTime = t;
      }
    }
  };

  const onOverviewPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.type === "pointerdown") e.currentTarget.setPointerCapture(e.pointerId);
    else if (!(e.buttons & 1)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const t = ((e.clientX - rect.left) / rect.width) * dur;
    const v = viewRef.current;
    const span = v.b - v.a;
    setViewClamped(t - span / 2, t + span / 2);
  };

  // ---- keyboard ---------------------------------------------------------------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (e.key === "Escape") {
      if (!saving) onClose();
    } else if (e.key === " ") {
      e.preventDefault();
      togglePlay();
    } else if (e.key === "i" || e.key === "I") {
      edit({ start: playhead });
    } else if (e.key === "o" || e.key === "O") {
      edit({ end: playhead });
    } else if (e.key === "+" || e.key === "=") {
      zoomAround(playhead, 0.5);
    } else if (e.key === "-") {
      zoomAround(playhead, 2);
    } else if (e.key === "f" || e.key === "F") {
      setViewClamped(0, dur);
    } else return;
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // ---- silence detection --------------------------------------------------------
  const findSilence = (which: "start" | "end" | "both") => {
    if (!analysis) return;
    const found = detectSilence(analysis, prefs.thresholdDb, prefs.keepSecs);
    if (!found) return notify(`Nothing in this track is louder than ${prefs.thresholdDb} dB`, "info");
    edit({
      ...(which !== "end" ? { start: found.start } : {}),
      ...(which !== "start" ? { end: found.end } : {}),
    });
    if (which === "end") focusOn(found.end, 12);
    if (which === "start") focusOn(found.start, 6);
  };

  // ---- apply ----------------------------------------------------------------------
  const noFades = sel.fadeIn <= 0 && sel.fadeOut <= 0;
  const copyCutAvailable = !!analysis?.header.canCopyCut && analysis.header.codec === "mp3" && noFades;
  const unchanged = analysis && sel.start <= 0.0005 && dur - sel.end <= 0.0005 && noFades;

  const apply = async () => {
    if (!analysis || unchanged) return;
    unloadAudio();
    setSaving(true);
    try {
      const outcome = await invoke<TrimOutcome>("trim_file", {
        request: {
          path,
          startSecs: sel.start,
          endSecs: sel.end,
          fadeInSecs: sel.fadeIn,
          fadeOutSecs: sel.fadeOut,
          curve: sel.curve,
          replace: prefs.replace,
          copyCut: copyCutAvailable && copyCut,
        },
      });
      onDone(outcome, prefs.replace);
    } catch (e) {
      notify(String(e), "error");
      setSaving(false);
    }
  };

  const level = (t: number | null) => {
    if (t == null || !analysis) return null;
    const i = Math.min(analysis.header.count - 1, Math.max(0, Math.floor(t / analysis.header.hopSecs)));
    return { peak: analysis.peakDb[i], loud: analysis.loudDb[i] };
  };
  const hoverLevel = level(hover);
  const viewSpan = view.b - view.a;
  const pct = (t: number) => `${((t - view.a) / viewSpan) * 100}%`;

  // ---- render -------------------------------------------------------------------------
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <Card className="flex max-h-full w-[min(1200px,100%)] flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-4 border-b px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Scissors className="h-4 w-4" /> Trim / Fade
            </h2>
            <p className="truncate text-xs text-muted-foreground" title={path}>
              {basename(path)}
              {analysis &&
                ` · ${formatTime(dur)} · ${analysis.header.codec ?? "?"}${
                  analysis.header.bitrateKbps ? ` ${analysis.header.bitrateKbps} kb/s` : ""
                } · ${(analysis.header.sampleRate / 1000).toFixed(1)} kHz`}
            </p>
          </div>
          <button
            className="text-muted-foreground hover:text-foreground"
            onClick={onClose}
            disabled={saving}
            title="Escape"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!ffmpegInstalled ? (
          <div className="space-y-3 px-5 py-6 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-secondary">
              <Package className="h-5 w-5 text-muted-foreground" />
            </div>
            <p className="text-sm font-medium">FFmpeg is required for trimming</p>
            <p className="mx-auto max-w-sm text-xs text-muted-foreground">
              Add it from the Components page — a one-click download on Windows.
            </p>
            <div className="flex justify-center gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button size="sm" onClick={onGoComponents}>
                <Package />
                Go to Components
              </Button>
            </div>
          </div>
        ) : error ? (
          <div className="px-5 py-8 text-center text-sm text-destructive">{error}</div>
        ) : !analysis ? (
          <div className="flex items-center justify-center gap-2 px-5 py-16 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Reading the whole track…
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {/* Overview: whole track, click/drag to move the zoomed view. */}
              <div ref={wrapRef} className="w-full">
                <canvas
                  ref={overRef}
                  className="block h-9 w-full cursor-pointer rounded bg-secondary/40"
                  onPointerDown={onOverviewPointer}
                  onPointerMove={onOverviewPointer}
                />
              </div>

              <div className="relative select-none overflow-hidden rounded border bg-secondary/20">
                <canvas
                  ref={waveRef}
                  className="block w-full"
                  style={{ height: 220 }}
                  onPointerDown={onPointerDown(true)}
                  onPointerMove={onPointerMove(true)}
                  onPointerUp={onPointerUp}
                  onPointerLeave={() => setHover(null)}
                />
                <div className="h-px bg-border" />
                <canvas
                  ref={loudRef}
                  className="block w-full"
                  style={{ height: 120 }}
                  onPointerDown={onPointerDown(false)}
                  onPointerMove={onPointerMove(false)}
                  onPointerUp={onPointerUp}
                  onPointerLeave={() => setHover(null)}
                />
                {playhead >= view.a && playhead <= view.b && (
                  <div
                    className="pointer-events-none absolute inset-y-0 w-px bg-white"
                    style={{ left: pct(playhead), boxShadow: "0 0 0 0.5px #000" }}
                  />
                )}
                {hover != null && (
                  <div
                    className="pointer-events-none absolute inset-y-0 w-px bg-white/40"
                    style={{ left: pct(hover) }}
                  />
                )}
              </div>

              {/* Readouts */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-[11px] text-muted-foreground">
                <span>
                  playhead <span className="text-foreground">{formatTime(playhead)}</span>
                </span>
                <span>
                  new length <span className="text-foreground">{formatTime(sel.end - sel.start)}</span>
                </span>
                <span>
                  cut start <span className="text-foreground">{sel.start.toFixed(3)} s</span>
                </span>
                <span>
                  cut end <span className="text-foreground">{(dur - sel.end).toFixed(3)} s</span>
                </span>
                {hover != null && hoverLevel && (
                  <span className="ml-auto">
                    {formatTime(hover)} · peak{" "}
                    <span className="text-foreground">
                      {hoverLevel.peak <= DB_FLOOR ? "-∞" : hoverLevel.peak.toFixed(1)} dB
                    </span>{" "}
                    · loudness{" "}
                    <span className="text-foreground">
                      {hoverLevel.loud <= DB_FLOOR ? "-∞" : hoverLevel.loud.toFixed(1)} dB
                    </span>
                  </span>
                )}
              </div>

              {/* Transport + view */}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={togglePlay} title="Space">
                  {playing ? <Pause /> : <Play />}
                  {playing ? "Pause" : "Play"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => playFrom(sel.start)} title="Play from In">
                  <SkipBack /> From In
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    focusOn(sel.end, 12);
                    playFrom(Math.max(sel.start, sel.end - 6));
                  }}
                  title="Play the last 6 seconds before Out, with the fade"
                >
                  <SkipForward /> Hear the ending
                </Button>
                <label className="ml-1 flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={previewResult}
                    onChange={(e) => setPreviewResult(e.target.checked)}
                  />
                  Play as it will be saved
                </label>
                <span className="mx-2 h-5 w-px bg-border" />
                <Button size="sm" variant="ghost" onClick={() => setViewClamped(0, dur)} title="F">
                  <Maximize2 /> Fit
                </Button>
                <Button size="sm" variant="ghost" onClick={() => focusOn(sel.start)}>
                  Zoom In point
                </Button>
                <Button size="sm" variant="ghost" onClick={() => focusOn(sel.end, 12)}>
                  Zoom Out point
                </Button>
                <label className="ml-auto flex items-center gap-1.5 text-xs" title="Log scale makes quiet tails visible">
                  <input
                    type="checkbox"
                    checked={prefs.dbScale}
                    onChange={(e) => savePrefs({ dbScale: e.target.checked })}
                  />
                  dB scale waveform
                </label>
              </div>

              {/* Cut + fades */}
              <div className="flex flex-wrap items-end gap-3 rounded-md border p-3">
                <TimeField label="In" color={IN_COLOR} value={sel.start} onCommit={(v) => edit({ start: v })} />
                <Button size="sm" variant="outline" onClick={() => edit({ start: playhead })} title="I">
                  In = playhead
                </Button>
                <TimeField
                  label="Fade in"
                  color={FADE_COLOR}
                  suffix="s"
                  value={sel.fadeIn}
                  onCommit={(v) => edit({ fadeIn: v })}
                />
                <span className="mx-1 h-8 w-px bg-border" />
                <TimeField
                  label="Fade out"
                  color={FADE_COLOR}
                  suffix="s"
                  value={sel.fadeOut}
                  onCommit={(v) => edit({ fadeOut: v })}
                />
                <TimeField label="Out" color={OUT_COLOR} value={sel.end} onCommit={(v) => edit({ end: v })} />
                <Button size="sm" variant="outline" onClick={() => edit({ end: playhead })} title="O">
                  Out = playhead
                </Button>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-semibold text-muted-foreground">Fade shape</span>
                  <select
                    className={cn(selectClass, "h-8 text-xs")}
                    value={sel.curve}
                    onChange={(e) => {
                      const curve = e.target.value as FadeCurve;
                      edit({ curve });
                      savePrefs({ curve });
                    }}
                  >
                    {FADE_CURVES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex gap-1">
                  {[0.5, 2, 5].map((s) => (
                    <Button
                      key={s}
                      size="sm"
                      variant="ghost"
                      className="px-2"
                      onClick={() => edit({ fadeOut: s })}
                      title={`${s} s fade out`}
                    >
                      ↘{s}s
                    </Button>
                  ))}
                </div>
              </div>

              {/* Silence */}
              <div className="flex flex-wrap items-center gap-3 rounded-md border p-3">
                <label className="flex items-center gap-2 text-xs">
                  <span className="font-semibold">Silence below</span>
                  <input
                    type="range"
                    min={-90}
                    max={-24}
                    step={1}
                    value={prefs.thresholdDb}
                    onChange={(e) => savePrefs({ thresholdDb: Number(e.target.value) })}
                  />
                  <span className="w-12 font-mono">{prefs.thresholdDb} dB</span>
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <span className="font-semibold">keep after last sound</span>
                  <input
                    className={cn(inputClass, "h-8 w-16 font-mono text-xs")}
                    type="number"
                    min={0}
                    step={0.1}
                    value={prefs.keepSecs}
                    onChange={(e) => savePrefs({ keepSecs: Math.max(0, Number(e.target.value) || 0) })}
                  />
                  s
                </label>
                <Button size="sm" variant="secondary" onClick={() => findSilence("end")}>
                  Trim end silence
                </Button>
                <Button size="sm" variant="ghost" onClick={() => findSilence("start")}>
                  Trim start silence
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  The dashed line in the loudness graph is this threshold; the thin line is the peak level.
                  Anything above it is kept.
                </span>
              </div>

              {sel.start > 0.0005 && (
                <p className="flex items-start gap-2 text-xs text-amber-500">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Cutting the start moves the audio {sel.start.toFixed(3)} s earlier: hot cues, memory cues
                  and beatgrids saved in Rekordbox / Serato / Traktor for this file will be off by that much.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-4 border-t px-5 py-3">
              <label className="flex items-center gap-1.5 text-xs">
                <input type="radio" checked={prefs.replace} onChange={() => savePrefs({ replace: true })} />
                Replace original <span className="text-muted-foreground">(old file → Recycle Bin)</span>
              </label>
              <label className="flex items-center gap-1.5 text-xs">
                <input type="radio" checked={!prefs.replace} onChange={() => savePrefs({ replace: false })} />
                Save a copy <span className="text-muted-foreground">“… (trimmed)”</span>
              </label>
              {analysis.header.canCopyCut && (
                <label
                  className={cn("flex items-center gap-1.5 text-xs", !copyCutAvailable && "opacity-50")}
                  title="MP3 without fades can be cut frame by frame (~26 ms) with no re-encode, so no quality loss"
                >
                  <input
                    type="checkbox"
                    disabled={!copyCutAvailable}
                    checked={copyCutAvailable && copyCut}
                    onChange={(e) => setCopyCut(e.target.checked)}
                  />
                  No re-encode{!noFades && " (not with fades)"}
                </label>
              )}
              <div className="ml-auto flex gap-2">
                <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>
                  Cancel
                </Button>
                <Button size="sm" onClick={apply} disabled={saving || !!unchanged}>
                  {saving ? <Loader2 className="animate-spin" /> : <Scissors />}
                  {saving ? "Saving…" : prefs.replace ? "Trim & replace" : "Trim to copy"}
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

import { describe, expect, it } from "vitest";
import { detectSilence, fadeGain, formatTime, gainAt, parseAnalysis, parseTime, shortTermDb } from "./trim";

function encode(header: object, min: number[], max: number[], ms: number[]): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const off = Math.ceil((4 + json.length) / 4) * 4;
  const buf = new ArrayBuffer(off + min.length * 12);
  new DataView(buf).setUint32(0, json.length, true);
  new Uint8Array(buf).set(json, 4);
  const f = new Float32Array(buf, off);
  f.set(min, 0);
  f.set(max, min.length);
  f.set(ms, min.length * 2);
  return buf;
}

const header = (count: number) => ({
  durationSecs: count * 0.01,
  sampleRate: 44100,
  channels: 2,
  hopSecs: 0.01,
  count,
  codec: "mp3",
  bitrateKbps: 320,
  ffmpeg: true,
  canCopyCut: true,
});

describe("trim analysis", () => {
  it("decodes the binary layout written by trim.rs", () => {
    const a = parseAnalysis(encode(header(3), [-0.5, 0, -1], [0.5, 0, 0.25], [0.125, 0, 0.1]), 0.01);
    expect(a.header.count).toBe(3);
    expect(Array.from(a.max)).toEqual([0.5, 0, 0.25]);
    expect(a.peakDb[0]).toBeCloseTo(-6.02, 1);
    expect(a.peakDb[1]).toBe(-96);
    expect(a.peakDb[2]).toBeCloseTo(0, 3);
  });

  it("finds silence at both ends and keeps a bit of tail", () => {
    // 10 silent hops, 20 loud, a quiet tail of 10 at -50 dB, 10 of digital silence.
    const peaks = [...Array(10).fill(0), ...Array(20).fill(0.8), ...Array(10).fill(0.003), ...Array(10).fill(0)];
    const a = parseAnalysis(encode(header(50), peaks.map((p) => -p), peaks, peaks.map((p) => p * p)));
    expect(detectSilence(a, -70)).toEqual({ start: 0.1, end: expect.closeTo(0.4, 5) });
    // A higher threshold treats the reverb tail as silence: careful.
    expect(detectSilence(a, -40)!.end).toBeCloseTo(0.3, 5);
    expect(detectSilence(a, -70, 0.05)!.end).toBeCloseTo(0.45, 5);
    expect(detectSilence(a, 0)).toBeNull();
  });

  it("short-term loudness averages power, not dB", () => {
    const db = shortTermDb(new Float32Array([1, 0, 0]), 3);
    expect(db[1]).toBeCloseTo(10 * Math.log10(1 / 3), 3);
  });
});

describe("fades", () => {
  it("matches afade's curves at the ends and midpoints", () => {
    for (const c of ["tri", "qsin", "log", "exp"] as const) {
      expect(fadeGain(c, 1)).toBeCloseTo(1, 6);
      expect(fadeGain(c, 0)).toBeLessThan(0.001);
    }
    expect(fadeGain("tri", 0.5)).toBe(0.5);
    expect(fadeGain("qsin", 0.5)).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it("gainAt applies both fades relative to the cut", () => {
    const sel = { start: 10, end: 20, fadeIn: 2, fadeOut: 4, curve: "tri" as const };
    expect(gainAt(sel, 9)).toBe(0);
    expect(gainAt(sel, 11)).toBeCloseTo(0.5);
    expect(gainAt(sel, 15)).toBe(1);
    expect(gainAt(sel, 18)).toBeCloseTo(0.5);
    expect(gainAt(sel, 21)).toBe(0);
  });
});

describe("time text", () => {
  it("round-trips", () => {
    expect(formatTime(83.5)).toBe("1:23.500");
    expect(formatTime(3725.25)).toBe("1:02:05.250");
    expect(parseTime("1:23.5")).toBe(83.5);
    expect(parseTime("83.5")).toBe(83.5);
    expect(parseTime("0:01:23.500")).toBe(83.5);
    expect(parseTime("abc")).toBeNull();
    expect(parseTime("1:-2")).toBeNull();
  });
});

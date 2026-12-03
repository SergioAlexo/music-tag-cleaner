import { describe, expect, it } from "vitest";
import type { PlaylistEntry } from "../types";
import { applyLearnedChanges, indexLearned, learnedFor, learnedKeysFor } from "./ytLearned";

const e = (over: Partial<PlaylistEntry>): PlaylistEntry => ({ index: 0, videoId: "abc", url: "", title: "Low (feat. T-Pain)", ...over });

describe("learnedKeysFor", () => {
  it("keys by video, and by song only with real artist metadata", () => {
    expect(learnedKeysFor(e({}))).toEqual(["v:abc"]);
    expect(learnedKeysFor(e({ artists: ["Flo Rida", "T-Pain"] }))).toEqual(["v:abc", "s:flo rida|lov"]);
  });

  it("a different upload of the same song shares the song key", () => {
    const a = learnedKeysFor(e({ videoId: "1", title: "S&M", artists: ["Rihanna"] }));
    const b = learnedKeysFor(e({ videoId: "2", title: "S & M", artists: ["Rihanna"] }));
    expect(a[1]).toBe(b[1]);
  });
});

describe("learnedFor", () => {
  it("prefers the video's own answer and never picks a denied file", () => {
    const idx = indexLearned([
      { key: "v:abc", path: "A", kind: "pick" },
      { key: "s:flo rida|lov", path: "B", kind: "pick" },
      { key: "s:flo rida|lov", path: "C", kind: "deny" },
    ]);
    const got = learnedFor(idx, e({ artists: ["Flo Rida"] }));
    expect(got.pick).toBe("A");
    expect([...got.deny]).toEqual(["C"]);
    expect(learnedFor(idx, e({ videoId: "zzz", artists: ["Flo Rida"] })).pick).toBe("B");
    expect(learnedFor(null, e({})).pick).toBeNull();
  });

  it("local changes mirror the database rules", () => {
    let idx = indexLearned([{ key: "v:abc", path: "A", kind: "pick" }]);
    idx = applyLearnedChanges(idx, [{ keys: ["v:abc"], kind: "deny", paths: ["A"] }]);
    expect(learnedFor(idx, e({})).pick).toBeNull();
    idx = applyLearnedChanges(idx, [{ keys: ["v:abc"], kind: "pick", paths: ["A"] }]);
    expect(learnedFor(idx, e({})).pick).toBe("A");
    idx = applyLearnedChanges(idx, [{ keys: ["v:abc"], kind: "forget" }]);
    expect(learnedFor(idx, e({})).pick).toBeNull();
  });
});

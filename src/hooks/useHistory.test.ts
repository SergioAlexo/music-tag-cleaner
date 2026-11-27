import { describe, expect, it } from "vitest";
import { replayTimeline, splitTimeline, type HistoryEntry } from "./useHistory";

const entry = (label: string): HistoryEntry => ({
  label,
  changes: [{ path: `${label}.mp3`, field: "title", before: "old", after: "new" }],
});
const timeline = ["a", "b", "c", "d"].map(entry);

describe("splitTimeline", () => {
  it("keeps the redo stack newest-undone last", () => {
    const at = splitTimeline(timeline, 1);
    expect(at.history.map((e) => e.label)).toEqual(["a", "b"]);
    expect(at.redoStack.map((e) => e.label)).toEqual(["d", "c"]);
    expect(splitTimeline(timeline, -1).history).toEqual([]);
  });
});

describe("replayTimeline", () => {
  it("undoes newest first and reports the target when everything lands", async () => {
    const applied: string[] = [];
    const r = await replayTimeline(timeline, 3, 0, async (changes, useAfter) => {
      applied.push(`${useAfter ? "redo" : "undo"} ${changes[0].path}`);
    });
    expect(applied).toEqual(["undo d.mp3", "undo c.mp3", "undo b.mp3"]);
    expect(r).toEqual({ reached: 0, error: null });
  });

  it("stops at the first failure and reports the last entry that really landed", async () => {
    // Jumping back from d to a: d and c undo, b's file is locked. The stacks
    // must end at b (b still applied), not at d (as if nothing happened) or
    // at a (as if b had been undone too).
    const r = await replayTimeline(timeline, 3, 0, async (changes) => {
      if (changes[0].path === "b.mp3") throw new Error("b.mp3: file is locked");
    });
    expect(r.reached).toBe(1);
    expect(String(r.error)).toContain("locked");
  });

  it("redoes forward and stops at a failure the same way", async () => {
    const r = await replayTimeline(timeline, -1, 3, async (changes) => {
      if (changes[0].path === "c.mp3") throw new Error("nope");
    });
    expect(r.reached).toBe(1);
  });
});

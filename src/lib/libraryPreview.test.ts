import { describe, expect, it } from "vitest";
import {
  lossCount,
  lossLabel,
  sourceFormats,
  targetFormats,
  whatFits,
  type Capabilities,
  type PreviewOverview,
} from "./libraryPreview";

const caps = (p: Partial<Capabilities> = {}): Capabilities => ({
  read: true, write: true, hot_cues: 8, memory_cues: "Unlimited", loops: {}, grid: "Variable",
  cue_colors: "Rgb", track_colors: "Rgb", cue_names: true, rating: true, play_count: true,
  folders: true, smart_playlists: true, writes_audio_files: false, ...p,
});
const overview = (found: PreviewOverview["found"]): PreviewOverview => ({
  installed: true,
  found,
  formats: [
    { id: "rekordbox-db", name: "rekordbox", capabilities: caps() },
    { id: "mixxx", name: "Mixxx", capabilities: caps() },
    { id: "djay", name: "djay", capabilities: caps({ read: false }) },
    { id: "m3u", name: "M3U", capabilities: caps() },
  ],
});

describe("libraryPreview", () => {
  it("offers DJ apps only, readable as source and writable as target", () => {
    const o = overview([{ format: "rekordbox-db", path: "master.db" }]);
    expect(sourceFormats(o).map((f) => f.id)).toEqual(["rekordbox-db", "mixxx"]);
    expect(targetFormats(o, "mixxx").map((f) => f.id)).toEqual(["rekordbox-db", "djay"]);
  });
  it("does not offer Rekordbox's database as a target when there is none", () => {
    expect(targetFormats(overview([]), "mixxx").map((f) => f.id)).toEqual(["djay"]);
  });
  it("describes full, partial and missing support", () => {
    const rows = whatFits(caps({ memory_cues: { Max: 2 }, grid: "Constant", cue_colors: { Palette: [] }, rating: false, smart_playlists: false, loops: "None" }));
    const get = (l: string) => rows.find((r) => r.label === l)!;
    expect(get("Hot cues").note).toBe("Up to 8 per track");
    expect(get("Memory cues")).toMatchObject({ support: "partly", note: "Up to 2 per track" });
    expect(get("Beat grids").support).toBe("partly");
    expect(get("Cue colours").support).toBe("partly");
    expect(get("Ratings").support).toBe("no");
    expect(get("Loops").support).toBe("no");
    expect(get("Smart playlists").support).toBe("partly");
    expect(get("Track colours").support).toBe("yes");
  });
  it("words losses plainly, including ones it does not know", () => {
    const l = (kind: string, what: string | null = null) => ({ kind, what, count: 1500, examples: [] });
    expect(lossLabel(l("LoopDropped"))).toBe("Loops lost");
    expect(lossLabel(l("FieldUnsupported", "rating"))).toBe("Not stored at all: rating");
    expect(lossLabel(l("SomethingNewHappened"))).toBe("Something new happened");
    expect(lossCount(l("FieldUnsupported", "rating"))).toBe("all");
  });
});

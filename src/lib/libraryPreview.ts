/**
 * Shapes and wording for the "what would carry over" window
 * (`commands/library_preview.rs`, which runs the truelib engine in dry-run
 * mode only). Nothing here or there writes to a DJ library.
 */
export interface Capabilities {
  read: boolean;
  write: boolean;
  hot_cues: number;
  memory_cues: "None" | "Unlimited" | { Max: number };
  loops: unknown;
  grid: "None" | "Constant" | "Variable";
  cue_colors: "None" | "Rgb" | { Palette: string[] };
  track_colors: "None" | "Rgb" | { Palette: string[] };
  cue_names: boolean;
  rating: boolean;
  play_count: boolean;
  folders: boolean;
  smart_playlists: boolean;
  writes_audio_files: boolean;
}

export interface LibraryFormat {
  id: string;
  name: string;
  capabilities: Capabilities;
}

export interface FoundLibrary {
  format: string;
  path: string;
}

export interface PreviewOverview {
  installed: boolean;
  formats: LibraryFormat[];
  found: FoundLibrary[];
}

export interface PreviewLoss {
  kind: string;
  what: string | null;
  count: number;
  examples: string[];
}

export interface LibraryPreview {
  sourceTracks: number;
  tracksAdded: number;
  tracksUpdated: number;
  cuesChanged: number;
  playlistsAdded: number;
  playlistsReplaced: number;
  losses: PreviewLoss[];
  warnings: string[];
}

/** Plain playlist files hold no cues or grids, so they are not "a DJ app". */
const NOT_APPS = new Set(["m3u", "pls", "xspf"]);
/** Libraries that are a folder rather than one file. */
export const FOLDER_FORMATS = new Set(["serato", "engine", "rekordbox-usb"]);

export const sourceFormats = (o: PreviewOverview) =>
  o.formats.filter((f) => f.capabilities.read && !NOT_APPS.has(f.id));

/** Rekordbox's own database can only be compared with, never made from scratch. */
export const targetFormats = (o: PreviewOverview, from: string) =>
  o.formats.filter(
    (f) =>
      f.capabilities.write &&
      !NOT_APPS.has(f.id) &&
      f.id !== from &&
      (f.id !== "rekordbox-db" || o.found.some((l) => l.format === f.id)),
  );

export type Support = "yes" | "partly" | "no";

/** What an app's library can hold, one row per kind of data. */
export function whatFits(c: Capabilities): { label: string; support: Support; note: string }[] {
  const flag = (label: string, ok: boolean, no = "Not stored") => ({
    label,
    support: (ok ? "yes" : "no") as Support,
    note: ok ? "" : no,
  });
  const colors = (label: string, v: Capabilities["cue_colors"]) =>
    v === "None"
      ? flag(label, false)
      : v === "Rgb"
        ? flag(label, true)
        : { label, support: "partly" as Support, note: "Nearest of a fixed set" };
  const mem = c.memory_cues;
  return [
    { label: "Hot cues", support: c.hot_cues > 0 ? "yes" : "no", note: c.hot_cues > 0 ? `Up to ${c.hot_cues} per track` : "Not stored" },
    mem === "None"
      ? flag("Memory cues", false)
      : mem === "Unlimited"
        ? flag("Memory cues", true)
        : { label: "Memory cues", support: "partly", note: `Up to ${mem.Max} per track` },
    flag("Loops", c.loops !== "None"),
    c.grid === "Constant"
      ? { label: "Beat grids", support: "partly", note: "One tempo per track" }
      : flag("Beat grids", c.grid !== "None", "Not carried over"),
    flag("Cue names", c.cue_names),
    colors("Cue colours", c.cue_colors),
    colors("Track colours", c.track_colors),
    flag("Ratings", c.rating),
    flag("Play counts", c.play_count),
    flag("Playlist folders", c.folders, "Folders are flattened"),
    c.smart_playlists
      ? flag("Smart playlists", true)
      : { label: "Smart playlists", support: "partly", note: "Saved as plain playlists" },
  ];
}

const LOSS_LABEL: Record<string, string> = {
  HotCueDropped: "Hot cues lost",
  HotCueDemotedToMemory: "Hot cues turned into memory cues",
  MemoryCueDropped: "Memory cues lost",
  LoopDropped: "Loops lost",
  GridSimplified: "Beat grids reduced to one tempo",
  ColorApproximated: "Colours changed to the nearest available",
  NameTruncated: "Names shortened",
  SmartPlaylistMaterialized: "Smart playlists saved as plain playlists",
  PositionClamped: "Cue positions adjusted to fit the track",
};

export function lossLabel(l: PreviewLoss): string {
  const what = l.what ?? "";
  if (l.kind === "FieldUnsupported") return `Not stored at all: ${what}`;
  if (l.kind === "CueKindConverted") return `Cues of type “${what}” converted or lost`;
  if (l.kind === "TrackSkipped") return `Tracks skipped: ${what}`;
  // A newer truelib may report kinds this version doesn't know: "NewThing" -> "New thing".
  return LOSS_LABEL[l.kind] ?? l.kind.replace(/(?!^)([A-Z])/g, (c) => ` ${c.toLowerCase()}`);
}

/** Losses of a whole field count once however many tracks have it, so "1" would mislead. */
export const lossCount = (l: PreviewLoss): string =>
  l.kind === "FieldUnsupported" ? "all" : l.count.toLocaleString();

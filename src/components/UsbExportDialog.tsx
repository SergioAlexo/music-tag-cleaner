import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, ChevronDown, ChevronRight, Folder, HardDrive, ListMusic, Loader2, RefreshCw, Usb, X } from "lucide-react";
import { Button, Card, cn } from "./ui";
import { tracksOfNode, type DjNode, type DjSnapshot } from "../lib/djPlaylists";
import type { Notify } from "../hooks/useFiles";

/**
 * "Export to USB": the chosen playlists onto a stick a CDJ/XDJ reads, with
 * Rekordbox's hot cues, beat grids and waveforms, and artwork. The writing is
 * `commands/usb_export.rs` (baken-export underneath). Check first: it shows
 * what would go on the stick and why anything is left out; nothing is written
 * until Export.
 */

interface RemovableDrive {
  letter: string;
  label: string;
  fileSystem: string;
  sizeBytes: number;
}

interface SkippedTrack {
  name: string;
  reason: string;
}

interface ExportSummary {
  playlists: number;
  tracks: number;
  withRekordboxAnalysis: number;
  generated: number;
  inRekordbox: number;
  hotCues: number;
  skipped: SkippedTrack[];
  copied: number;
  kept: number;
  artwork: number;
  pruned: number;
  cancelled: boolean;
  failures: SkippedTrack[];
  warnings: string[];
}

interface Props {
  snap: DjSnapshot;
  /** Playlist ticked when the dialog opens (the one selected on the page). */
  initialId?: string;
  notify: Notify;
  onClose: () => void;
}

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1)} GB`;

export function UsbExportDialog({ snap, initialId, notify, onClose }: Props) {
  const nodes = snap.nodes;
  const kids = useMemo(() => {
    const m = new Map<string, DjNode[]>();
    for (const n of nodes) {
      const k = n.parentId ?? "";
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(n);
    }
    for (const list of m.values()) list.sort((a, b) => a.seq - b.seq);
    return m;
  }, [nodes]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const [picked, setPicked] = useState<Set<string>>(() => {
    const n = initialId ? byId.get(initialId) : undefined;
    return new Set(n && n.kind !== "folder" ? [n.id] : []);
  });
  const [open_, setOpen] = useState<Set<string>>(new Set());
  const [drives, setDrives] = useState<RemovableDrive[] | null>(null);
  const [device, setDevice] = useState("");
  const [artwork, setArtwork] = useState(true);
  const [oneLibrary, setOneLibrary] = useState(true);
  const [generate, setGenerate] = useState(true);
  const [prune, setPrune] = useState(false);
  const [phase, setPhase] = useState<"pick" | "checking" | "checked" | "exporting" | "done">("pick");
  const [summary, setSummary] = useState<ExportSummary | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; file: string } | null>(null);

  const loadDrives = async () => {
    try {
      const d = await invoke<RemovableDrive[]>("list_removable_drives");
      setDrives(d);
      if (!device && d.length === 1) setDevice(`${d[0].letter}:\\`);
    } catch (e) {
      setDrives([]);
      notify(String(e), "error");
    }
  };
  useEffect(() => {
    void loadDrives();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leaves = (id: string): string[] => {
    const n = byId.get(id);
    if (!n) return [];
    if (n.kind !== "folder") return [id];
    return (kids.get(id) ?? []).flatMap((c) => leaves(c.id));
  };
  const toggle = (id: string) => {
    const ids = leaves(id);
    setPicked((prev) => {
      const next = new Set(prev);
      const all = ids.every((i) => next.has(i));
      for (const i of ids) (all ? next.delete(i) : next.add(i));
      return next;
    });
    setPhase("pick");
  };

  /** The request: each ticked playlist with its folder chain and tracks. */
  const request = () => {
    const folderChain = (n: DjNode) => {
      const chain: string[] = [];
      let p = n.parentId ? byId.get(n.parentId) : undefined;
      while (p) {
        chain.unshift(p.name);
        p = p.parentId ? byId.get(p.parentId) : undefined;
      }
      return chain;
    };
    const playlists = nodes
      .filter((n) => picked.has(n.id) && n.kind !== "folder")
      .map((n) => ({
        name: n.name,
        folders: folderChain(n),
        tracks: tracksOfNode(snap, n).tracks.map((t) => ({
          path: t.path,
          title: t.title,
          artist: t.artist,
          album: t.album,
          genre: t.genre,
          key: t.key,
          bpm: t.bpm,
          year: t.year,
          duration: t.duration,
          rating: t.rating,
          comment: t.comment,
        })),
      }));
    return { device, playlists, artwork, oneLibrary, generateAnalysis: generate, prune };
  };

  const check = async () => {
    setPhase("checking");
    try {
      setSummary(await invoke<ExportSummary>("usb_export_preview", { request: request() }));
      setPhase("checked");
    } catch (e) {
      notify(String(e), "error");
      setPhase("pick");
    }
  };

  const run = async () => {
    setPhase("exporting");
    setProgress(null);
    const un = await listen<{ done: number; total: number; file: string }>("usb-export-progress", (e) => setProgress(e.payload));
    try {
      const s = await invoke<ExportSummary>("usb_export_run", { request: request() });
      setSummary(s);
      setPhase("done");
      if (s.cancelled) notify("USB export stopped — the stick holds what was written so far", "info");
      else
        notify(
          `Exported ${s.tracks} track${s.tracks === 1 ? "" : "s"} in ${s.playlists} playlist${s.playlists === 1 ? "" : "s"} to ${device}`,
          s.failures.length ? "error" : "success",
          { details: s },
        );
    } catch (e) {
      notify(String(e), "error");
      setPhase("checked");
    } finally {
      un();
    }
  };

  const busy = phase === "checking" || phase === "exporting";
  const pickedCount = [...picked].filter((id) => byId.get(id)?.kind !== "folder").length;

  const Tree = ({ parent, depth }: { parent: string; depth: number }) => (
    <>
      {(kids.get(parent) ?? []).map((n) => {
        const ids = leaves(n.id);
        const all = ids.length > 0 && ids.every((i) => picked.has(i));
        const some = !all && ids.some((i) => picked.has(i));
        const isFolder = n.kind === "folder";
        const expanded = open_.has(n.id);
        return (
          <div key={n.id}>
            <div className="flex items-center gap-1.5 py-0.5 text-sm" style={{ paddingLeft: depth * 16 }}>
              {isFolder ? (
                <button
                  className="text-muted-foreground"
                  onClick={() =>
                    setOpen((prev) => {
                      const next = new Set(prev);
                      next.has(n.id) ? next.delete(n.id) : next.add(n.id);
                      return next;
                    })
                  }
                >
                  {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
              ) : (
                <span className="w-3.5" />
              )}
              <input
                type="checkbox"
                className="accent-[var(--primary)]"
                checked={all}
                ref={(el) => {
                  if (el) el.indeterminate = some;
                }}
                disabled={busy || ids.length === 0}
                onChange={() => toggle(n.id)}
              />
              {isFolder ? <Folder className="h-3.5 w-3.5 text-muted-foreground" /> : <ListMusic className="h-3.5 w-3.5 text-muted-foreground" />}
              <span className="min-w-0 truncate">{n.name}</span>
              {!isFolder && <span className="text-xs text-muted-foreground">{n.count}</span>}
            </div>
            {isFolder && expanded && <Tree parent={n.id} depth={depth + 1} />}
          </div>
        );
      })}
    </>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <Card className="flex max-h-[90vh] w-full max-w-3xl flex-col">
        <div className="flex items-center justify-between border-b px-5 py-3">
          <div className="flex items-center gap-2 font-semibold">
            <Usb className="h-4 w-4" /> Export to USB
          </div>
          <button onClick={onClose} disabled={phase === "exporting"} className="text-muted-foreground hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 md:grid-cols-2">
          <div className="min-h-0">
            <div className="mb-1 text-sm font-medium">Playlists ({pickedCount})</div>
            <div className="max-h-[50vh] overflow-y-auto rounded-md border p-2">
              <Tree parent="" depth={0} />
            </div>
          </div>

          <div className="space-y-4 text-sm">
            <div>
              <div className="mb-1 flex items-center justify-between font-medium">
                USB drive
                <button className="text-muted-foreground hover:text-foreground" onClick={() => void loadDrives()} title="Look for drives again">
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-1">
                {drives === null ? (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" /> Looking for drives…
                  </span>
                ) : drives.length === 0 ? (
                  <span className="text-muted-foreground">No USB drive found. Plug one in, then refresh.</span>
                ) : (
                  drives.map((d) => (
                    <label key={d.letter} className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name="usbdrive"
                        className="accent-[var(--primary)]"
                        checked={device === `${d.letter}:\\`}
                        disabled={busy}
                        onChange={() => {
                          setDevice(`${d.letter}:\\`);
                          setPhase("pick");
                        }}
                      />
                      <HardDrive className="h-3.5 w-3.5 text-muted-foreground" />
                      {d.letter}: {d.label || "USB drive"}
                      <span className="text-xs text-muted-foreground">
                        {d.fileSystem} · {gb(d.sizeBytes)}
                      </span>
                    </label>
                  ))
                )}
                <button
                  className="text-xs text-muted-foreground underline"
                  disabled={busy}
                  onClick={async () => {
                    const f = await open({ directory: true, title: "Export into this folder" });
                    if (typeof f === "string") {
                      setDevice(f);
                      setPrune(false);
                      setPhase("pick");
                    }
                  }}
                >
                  {device && !drives?.some((d) => device === `${d.letter}:\\`) ? `Folder: ${device}` : "Or export into a folder…"}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-medium">Include</div>
              {(
                [
                  [true, true, "Playlists, hot cues, memory cues, loops, beat grids and waveforms (from Rekordbox)", undefined],
                  [artwork, setArtwork, "Artwork (the picture in each file)", undefined],
                  [generate, setGenerate, "Analyse tracks Rekordbox hasn't (grid and waveform from the audio, no cues)", undefined],
                  [oneLibrary, setOneLibrary, "OneLibrary too, for CDJ-3000X / XDJ-AZ / OPUS-QUAD", undefined],
                  [prune, setPrune, "Remove tracks from earlier exports that aren't in these playlists", "Deletes those files from the stick"],
                ] as [boolean, ((v: boolean) => void) | true, string, string | undefined][]
              ).map(([value, setter, label, warn], i) => (
                <label key={i} className={cn("flex items-start gap-2", setter === true && "opacity-70")}>
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-[var(--primary)]"
                    checked={value}
                    disabled={busy || setter === true || (i === 4 && !drives?.some((d) => device === `${d.letter}:\\`))}
                    onChange={(e) => {
                      if (setter !== true) setter(e.target.checked);
                      setPhase("pick");
                    }}
                  />
                  <span>
                    {label}
                    {warn && value && <span className="block text-xs text-destructive">{warn}</span>}
                  </span>
                </label>
              ))}
            </div>

            {summary && (phase === "checked" || phase === "done") && (
              <div className="space-y-1 rounded-md border bg-secondary/20 p-3 text-xs">
                <div className="font-medium">{phase === "done" ? "Done" : "Ready to export"}</div>
                <div>
                  {summary.tracks} tracks in {summary.playlists} playlist{summary.playlists === 1 ? "" : "s"} · {summary.withRekordboxAnalysis} with
                  Rekordbox's grid and cues · {summary.hotCues} hot cues
                </div>
                {summary.generated > 0 && <div>{summary.generated} get a grid and waveform made from the audio (no cues)</div>}
                {phase === "done" && (
                  <div>
                    {summary.copied} copied · {summary.kept} already on the stick · {summary.artwork} artwork
                    {summary.pruned ? ` · ${summary.pruned} removed` : ""}
                  </div>
                )}
                {[...summary.warnings, ...summary.skipped.map((s) => `Left out: ${s.name} — ${s.reason}`), ...summary.failures.map((f) => `Failed: ${f.name} — ${f.reason}`)].map(
                  (w, i) => (
                    <div key={i} className="flex gap-1 text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {w}
                    </div>
                  ),
                )}
              </div>
            )}

            {phase === "exporting" && (
              <div className="space-y-1 text-xs">
                <div className="h-2 overflow-hidden rounded bg-secondary">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: progress?.total ? `${(100 * progress.done) / progress.total}%` : "5%" }}
                  />
                </div>
                <div className="truncate text-muted-foreground">
                  {progress ? `${progress.done} of ${progress.total} · ${progress.file}` : "Preparing…"}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t px-5 py-3">
          <span className="text-xs text-muted-foreground">Close Rekordbox first if it is open (its library is read for cues).</span>
          <div className="flex gap-2">
            {phase === "exporting" ? (
              <Button variant="outline" size="sm" onClick={() => void invoke("usb_export_cancel")}>
                Stop
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={onClose}>
                {phase === "done" ? "Close" : "Cancel"}
              </Button>
            )}
            {phase !== "done" && phase !== "exporting" && (
              <Button variant="outline" size="sm" disabled={busy || !pickedCount || !device} onClick={() => void check()}>
                {phase === "checking" && <Loader2 className="animate-spin" />}
                Check
              </Button>
            )}
            {(phase === "checked" || phase === "exporting") && (
              <Button size="sm" disabled={busy || !summary?.tracks} onClick={() => void run()}>
                {phase === "exporting" && <Loader2 className="animate-spin" />}
                Export {summary?.tracks ?? 0} tracks
              </Button>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

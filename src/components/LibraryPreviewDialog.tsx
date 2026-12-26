import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, ArrowRight, Check, Eye, Loader2, Minus, X } from "lucide-react";
import { Button, Card, cn, selectClass } from "./ui";
import {
  FOLDER_FORMATS,
  lossCount,
  lossLabel,
  sourceFormats,
  targetFormats,
  whatFits,
  type LibraryPreview,
  type PreviewOverview,
  type Support,
} from "../lib/libraryPreview";

const SUPPORT_ICON: Record<Support, React.ReactNode> = {
  yes: <Check className="h-3.5 w-3.5 text-emerald-500" aria-label="Carries over" />,
  partly: <Minus className="h-3.5 w-3.5 text-amber-500" aria-label="Partly" />,
  no: <X className="h-3.5 w-3.5 text-destructive" aria-label="Lost" />,
};

/**
 * What would carry over from one DJ app's library to another. A preview only:
 * there is no Apply, and the host runs truelib in dry-run mode only.
 */
export function LibraryPreviewDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<PreviewOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [fromPath, setFromPath] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LibraryPreview | null>(null);
  // Changing a choice while a preview runs must not show the old pair's result.
  const runId = useRef(0);
  const resultRef = useRef<HTMLDivElement>(null);
  // Results land below the fold; without this, Preview looks like it did nothing.
  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [result]);

  const pathOf = (o: PreviewOverview, id: string) => o.found.find((f) => f.format === id)?.path ?? "";

  useEffect(() => {
    let alive = true;
    invoke<PreviewOverview>("library_preview_overview")
      .then((o) => {
        if (!alive) return;
        setInfo(o);
        const src = sourceFormats(o).find((f) => pathOf(o, f.id)) ?? sourceFormats(o)[0];
        if (!src) return;
        setFrom(src.id);
        setFromPath(pathOf(o, src.id));
        const targets = targetFormats(o, src.id);
        setTo((targets.find((f) => pathOf(o, f.id)) ?? targets[0])?.id ?? "");
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, []);

  const reset = () => {
    runId.current++;
    setResult(null);
    setError(null);
    setBusy(false);
  };
  const pickFrom = (id: string) => {
    if (!info) return;
    reset();
    setFrom(id);
    setFromPath(pathOf(info, id));
    const targets = targetFormats(info, id);
    if (!targets.some((f) => f.id === to)) setTo(targets[0]?.id ?? "");
  };
  const browse = async () => {
    const p = await openDialog({ directory: FOLDER_FORMATS.has(from), multiple: false, title: "Choose the library to read" });
    if (typeof p !== "string") return;
    reset();
    setFromPath(p);
  };

  const target = info?.formats.find((f) => f.id === to);
  const sourceName = info?.formats.find((f) => f.id === from)?.name ?? from;
  const toPath = info ? pathOf(info, to) : "";
  const fits = useMemo(() => (target ? whatFits(target.capabilities) : []), [target]);

  const preview = async () => {
    reset();
    const id = runId.current;
    setBusy(true);
    try {
      const r = await invoke<LibraryPreview>("library_preview_run", { from, fromPath, to, toPath: toPath || null });
      if (id === runId.current) setResult(r);
    } catch (e) {
      if (id === runId.current) setError(String(e));
    } finally {
      if (id === runId.current) setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <Card className="flex max-h-[90vh] w-[760px] max-w-full flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-4 border-b px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Eye className="h-4 w-4" /> What carries over between DJ apps
          </h2>
          <button className="text-muted-foreground hover:text-foreground" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          <p className="text-xs text-muted-foreground">
            A preview only: your libraries and music files are read, never changed. The rules come from public descriptions of each
            app’s format and have not been checked against the real apps yet, so treat the numbers as an estimate.
          </p>

          {!info && !error && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Looking for DJ libraries…
            </div>
          )}
          {info && !info.installed && (
            <div className="rounded-md border border-amber-500/40 p-3 text-xs">
              This needs the <b>truelib</b> engine, which is not installed. It has no download yet: PLUGINS.md, “Developing the
              library preview”, says how to build it and where to put it.
            </div>
          )}

          {info?.installed && (
            <>
              <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-3">
                <div className="min-w-0 space-y-1.5">
                  <label className="block text-xs font-medium" htmlFor="lp-from">From</label>
                  <select id="lp-from" className={cn(selectClass, "w-full")} value={from} onChange={(e) => pickFrom(e.target.value)}>
                    {sourceFormats(info).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}{pathOf(info, f.id) ? " (found)" : ""}
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={fromPath}>
                      {fromPath || "Not found here. Choose where it is."}
                    </span>
                    <Button size="sm" variant="outline" onClick={() => void browse()}>Browse…</Button>
                  </div>
                </div>
                <ArrowRight className="mt-7 h-4 w-4 text-muted-foreground" />
                <div className="min-w-0 space-y-1.5">
                  <label className="block text-xs font-medium" htmlFor="lp-to">To</label>
                  <select id="lp-to" className={cn(selectClass, "w-full")} value={to} onChange={(e) => { reset(); setTo(e.target.value); }}>
                    {targetFormats(info, from).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}{pathOf(info, f.id) ? " (found)" : ""}
                      </option>
                    ))}
                  </select>
                  <div className="truncate text-xs text-muted-foreground" title={toPath}>
                    {toPath ? `Compared with ${toPath}` : "Not found here, so shown as a new, empty library"}
                  </div>
                </div>
              </div>

              {target && (
                <div className="rounded-md border">
                  <div className="border-b bg-muted/30 px-3 py-2 text-xs font-medium">What {target.name} can hold</div>
                  <div className="grid grid-cols-2 gap-x-6 gap-y-1 px-3 py-2 text-xs">
                    {fits.map((r) => (
                      <div key={r.label} className="flex items-center gap-2">
                        {SUPPORT_ICON[r.support]}
                        <span>{r.label}</span>
                        {r.note && <span className="ml-auto text-muted-foreground">{r.note}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {busy && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading {sourceName}… The first time can take a couple of minutes for a big library.
            </div>
          )}
          {error && <div className="select-text whitespace-pre-line rounded-md border border-destructive/40 p-3 text-xs text-destructive">{error}</div>}

          {result && target && (
            <>
              <div ref={resultRef} className="grid grid-cols-4 gap-2 text-center">
                {[
                  ["Tracks read", result.sourceTracks],
                  [`New in ${toPath ? "that library" : "a new library"}`, result.tracksAdded],
                  ["Already there", result.tracksUpdated],
                  ["Playlists", result.playlistsAdded + result.playlistsReplaced],
                ].map(([label, n]) => (
                  <div key={label} className="rounded-md border p-2">
                    <div className="text-lg font-semibold tabular-nums">{n.toLocaleString()}</div>
                    <div className="text-xs text-muted-foreground">{label}</div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Cues would be new or different on {result.cuesChanged.toLocaleString()} tracks.
                {target.capabilities.writes_audio_files && ` ${target.name} keeps its data inside your audio files, so a real conversion would edit them.`}
              </p>
              <div className="rounded-md border">
                <div className="border-b bg-muted/30 px-3 py-2 text-xs font-medium">
                  {result.losses.length ? "What would be lost or changed" : "Nothing would be lost"}
                </div>
                {result.losses.map((l) => (
                  <details key={`${l.kind}:${l.what ?? ""}`} className="border-b px-3 py-1.5 text-xs last:border-0">
                    <summary className="cursor-pointer">
                      {lossLabel(l)}
                      <span className="float-right tabular-nums">{lossCount(l)}</span>
                    </summary>
                    <ul className="mt-1 select-text space-y-0.5 pl-4 text-muted-foreground">
                      {l.examples.length ? l.examples.map((x, i) => <li key={i}>{x}</li>) : <li>No examples in this preview.</li>}
                    </ul>
                  </details>
                ))}
              </div>
              {toPath && result.losses.length > 0 && (
                <p className="text-xs text-muted-foreground">These counts cover the combined library, so they can include cues already in {target.name}.</p>
              )}
              {result.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2 rounded-md border border-amber-500/40 p-3 text-xs">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                  <span className="min-w-0 select-text whitespace-pre-line break-words">{w}</span>
                </div>
              ))}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t px-5 py-3">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button onClick={() => void preview()} disabled={busy || !info?.installed || !fromPath || !to}>
            {busy ? <Loader2 className="animate-spin" /> : <Eye />} Preview
          </Button>
        </div>
      </Card>
    </div>
  );
}

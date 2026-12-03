import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { CheckCircle2, Download, Languages, Loader2, Trash2, XCircle } from "lucide-react";
import type { Notify } from "../hooks/useFiles";
import { formatBytes } from "../types";
import { Badge, Button, Card, cn } from "./ui";
import { installKanjiDict, kanjiDictInfo, removeKanjiDict, type LangPackInfo } from "../lib/kanjiDict";

/**
 * Optional Japanese kanji dictionary for "More scripts ⇄ Latin". Without it,
 * kanji are kept as written (each has several readings; only a dictionary of
 * words can pick the right one).
 */
export function KanjiDictCard({ notify }: { notify: Notify }) {
  const [info, setInfo] = useState<LangPackInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ downloaded: number; total: number } | null>(null);

  const refresh = useCallback(async () => {
    try {
      setInfo(await kanjiDictInfo());
    } catch (e) {
      notify(String(e), "error");
    }
  }, [notify]);

  useEffect(() => {
    void refresh();
    const un = listen<{ pack: string; downloaded: number; total: number }>("langpack-progress", (e) => {
      if (e.payload.pack === "kanjiDict") setProgress(e.payload);
    });
    return () => void un.then((f) => f());
  }, [refresh]);

  const install = async () => {
    setBusy(true);
    setProgress(null);
    try {
      await installKanjiDict();
      notify("Kanji dictionary installed — More scripts ⇄ Latin now reads kanji", "success");
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setBusy(false);
      setProgress(null);
      await refresh();
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await removeKanjiDict();
      notify("Kanji dictionary removed", "success");
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const pct = progress && progress.total > 0 ? progress.downloaded / progress.total : null;

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-secondary">
            <Languages className="h-5 w-5 text-muted-foreground" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-semibold">Japanese kanji dictionary</span>
              {info === null ? (
                <Badge>…</Badge>
              ) : info.installed ? (
                <Badge className="gap-1 bg-primary/15 text-primary">
                  <CheckCircle2 className="h-3 w-3" /> Installed
                </Badge>
              ) : (
                <Badge className="gap-1 bg-destructive/15 text-destructive">
                  <XCircle className="h-3 w-3" /> Not installed
                </Badge>
              )}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">IPADIC, from kuromoji.js 0.1.2 (Apache-2.0)</div>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          {info && !info.installed && (
            <Button size="sm" onClick={install} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Download />}
              Install ({formatBytes(info.downloadSize)})
            </Button>
          )}
          {info?.installed && (
            <Button size="sm" variant="secondary" onClick={remove} disabled={busy}>
              <Trash2 />
              Remove
            </Button>
          )}
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Lets <span className="font-medium">More scripts ⇄ Latin</span> read Japanese kanji ("東京" → "Tokyo",
        "君の名は" → "Kimi no Na wa"). Without it, kanji are kept as written and those rows start unticked.
        Artist names are still a guess (names have unusual readings): add them to the name list in Settings.
        Every file is checked against a fixed checksum before it is used.
      </p>
      {busy && progress && (
        <div className="mt-3">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className={cn("h-full rounded-full bg-primary transition-all", pct === null && "w-1/3 animate-pulse")}
              style={pct === null ? undefined : { width: `${Math.round(pct * 100)}%` }}
            />
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            Downloading {formatBytes(progress.downloaded)} / {formatBytes(progress.total)}
          </div>
        </div>
      )}
    </Card>
  );
}

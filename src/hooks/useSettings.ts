import { DEFAULT_TOOLBAR_ORDER, normalizeCustomFeatures, normalizeToolbarOrder } from "../lib/toolbarLayout";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { load, type Store } from "@tauri-apps/plugin-store";
import type { Settings } from "../types";
import { DEFAULT_AI_CLEAN_FIELDS, DEFAULT_STEM_OPTIONS, normalizeAiCleanFields } from "../types";
import { DEFAULT_SYNC_SETTINGS } from "../lib/djSync";
import { DEFAULT_LYRICS_OUTPUT, normalizeOutputSettings } from "../lib/lyricsOutput";
import { DEFAULT_FLAG_EXTRA_CHARS, DEFAULT_REPLACEMENTS } from "../lib/standardize";
import { ALIAS_FIELDS, normalizeNamePairs } from "../lib/cyrillicLatin";

// 22 is reserved for C1 (playlists), 25 for F2; gaps are fine.
export const CURRENT_SETTINGS_VERSION = 32;

export const DEFAULT_SETTINGS: Settings = {
  aiBackend: "ollama",
  codexModel: "",
  claudeTasks: {
    clean: { model: "sonnet", effort: "low" },
    playlist: { model: "sonnet", effort: "medium" },
  },
  ollamaUrl: "http://localhost:11434",
  ollamaModel: "",
  batchSize: 50,
  backupBeforeChanges: true,
  preserveCoverArt: true,
  autoUpdate: true,
  artworkMaxDim: 600,
  artworkJpegQuality: 85,
  recursive: true,
  searchableBackup: true,
  backupField: "Composer",
  djApp: { primary: "other", secondary: "other" },
  lastFolder: "",
  libraryFolder: "",
  autoMoveOnSave: false,
  snapshotFolder: "",
  snapshotOnExit: false,
  snapshotKeep: 10,
  rekordboxXmlPath: "",
  rekordboxXmlMtime: 0,
  keyNotation: "stored",
  libraryAutoRefresh: false,
  aiControl: false,
  djSync: DEFAULT_SYNC_SETTINGS,
  themeId: "",
  plugins: {},
  pluginStoreUrl: "",
  lyricsStorage: "sidecar",
  lyricsOutput: DEFAULT_LYRICS_OUTPUT,
  languageAppendComment: false,
  theme: "system",
  visibleColumns: [
    "preview",
    "filename",
    "title",
    "artist",
    "album",
    "year",
    "genre",
    "rating",
    "bpm",
    "key",
    "trackNumber",
    "trackId",
  ],
  columnWidths: {},
  rowHeight: "normal",
  sidebarWidth: 220,
  sidebarCollapsed: false,
  replacements: DEFAULT_REPLACEMENTS,
  foldAccents: false,
  capitalization: "asis",
  casingExceptions: [],
  highlightSymbols: false,
  flagExtraChars: DEFAULT_FLAG_EXTRA_CHARS,
  fieldNaming: "friendly",
  removeChars: ",.",
  nextTrackId: 0,
  trackIdDigits: 6,
  strictFilenames: true,
  clearFields: ["album"],
  cyrLatinNames: [],
  cyrLatinAliasField: "originalArtist",
  cyrLatinConvertArtist: true,
  cyrLatinConvertTitle: true,
  settingsVersion: CURRENT_SETTINGS_VERSION,
  shortcuts: {},
  usage: { totalPromptTokens: 0, totalCompletionTokens: 0, totalCalls: 0, songsProcessed: 0 },
  plan: { tier: "free", creditsTotal: 5000 },
  standardizeFields: ["title", "artist", "album", "albumArtist"],
  standardizeFilename: false,
  manualChunkSize: 50,
  convertPreset: "mp3-320",
  convertOutput: "alongside",
  stemOptions: DEFAULT_STEM_OPTIONS,
  genreClickInManualSession: "ask",
  aiCleanFields: DEFAULT_AI_CLEAN_FIELDS,
  aiCleanFillEmptyOnly: false,
  duplicateSkipped: [],
  duplicateAlternatePolicy: "none",
  toolbarOrder: DEFAULT_TOOLBAR_ORDER,
  toolbarHidden: [],
  customFeatures: [],
};

const STORE_FILE = "settings.json";

/** Replaces any non-finite numeric field of `obj` with the default's value. */
function sanitizeNumbers<T extends object>(obj: T | undefined, defaults: T): T {
  const out = { ...defaults, ...obj } as Record<string, unknown>;
  for (const [k, def] of Object.entries(defaults)) {
    if (typeof def === "number" && !Number.isFinite(out[k])) out[k] = def;
  }
  return out as T;
}

/**
 * Merges saved settings over the defaults. Nested option objects are merged a
 * level deeper too: a plain spread replaced them wholesale, so an object saved
 * by an older version (before a stem option or Claude task existed) came back
 * missing the newer keys, as `undefined`.
 */
export function mergeWithDefaults(saved: Partial<Settings>): Settings {
  const merged: Settings = { ...DEFAULT_SETTINGS, ...saved };
  merged.lyricsOutput = normalizeOutputSettings(saved.lyricsOutput);
  merged.djApp = { ...DEFAULT_SETTINGS.djApp, ...saved.djApp };
  merged.stemOptions = { ...DEFAULT_SETTINGS.stemOptions, ...saved.stemOptions };
  merged.claudeTasks = {
    clean: { ...DEFAULT_SETTINGS.claudeTasks.clean, ...saved.claudeTasks?.clean },
    playlist: { ...DEFAULT_SETTINGS.claudeTasks.playlist, ...saved.claudeTasks?.playlist },
  };
  // A counter that was once NaN is persisted as JSON `null`, which later
  // crashes `.toLocaleString()` on the Settings page.
  merged.usage = sanitizeNumbers(saved.usage, DEFAULT_SETTINGS.usage);
  merged.plan = { ...saved.plan, ...sanitizeNumbers(saved.plan, DEFAULT_SETTINGS.plan) };
  // A hand-edited or half-written settings file must not leave AI Clean with
  // unknown fields, or the Duplicates page iterating a non-array.
  merged.aiCleanFields = Array.isArray(saved.aiCleanFields)
    ? normalizeAiCleanFields(saved.aiCleanFields)
    : DEFAULT_SETTINGS.aiCleanFields;
  merged.duplicateSkipped = Array.isArray(saved.duplicateSkipped)
    ? saved.duplicateSkipped.filter((k): k is string => typeof k === "string")
    : [];
  if (merged.duplicateAlternatePolicy !== "keepExtended") merged.duplicateAlternatePolicy = "none";
  // Toolbar layout: a hand-edited file or an order saved before a new button
  // existed must still show every button (missing ones are appended).
  merged.customFeatures = normalizeCustomFeatures(saved.customFeatures);
  merged.toolbarOrder = normalizeToolbarOrder(saved.toolbarOrder, merged.customFeatures);
  merged.toolbarHidden = Array.isArray(saved.toolbarHidden)
    ? saved.toolbarHidden.filter((k): k is string => typeof k === "string")
    : [];
  merged.cyrLatinNames = normalizeNamePairs(saved.cyrLatinNames);
  if (merged.cyrLatinAliasField !== "none" && !(ALIAS_FIELDS as readonly string[]).includes(merged.cyrLatinAliasField)) {
    merged.cyrLatinAliasField = "originalArtist";
  }
  return merged;
}

/**
 * Brings older saved settings up to date. v2 ensures the Preview and Rating
 * columns (added after some users' settings were first saved) are visible.
 * v3 retires the never-shipped "claude" backend in favour of "manual".
 * v4 adds the dedicated "Track ID" column (Generate IDs no longer writes to
 * Track Number). v5 adds Convert defaults (`convertPreset`, `convertOutput`) —
 * both already filled in by the `{ ...DEFAULT_SETTINGS, ...saved }` merge, so
 * this bump only records that the shape grew. v6 retires "Strip to common
 * tags only" along with the Clean Tags action, and lowers the artwork target.
 * v7 retires the manual theme toggle: the app follows the OS theme.
 * v8 retires the stored genre presets: the genre vocabulary is now derived
 * from the indexed library, so a remembered list can no longer drift from
 * the files. v9 adds Demucs stem-separation defaults (`stemOptions`), filled
 * in by the `{ ...DEFAULT_SETTINGS, ...saved }` merge. v10 adds
 * `casingExceptions` (user-defined tokens Capitalize/Title Case always
 * renders as-typed), same merge-fills-it-in bump. v11 adds `libraryFolder`
 * (the one permanent Library folder, replacing the old multi-root model) —
 * seeded from the first existing `library_root` row by the loader below,
 * since that needs an `invoke` call `migrate` itself can't make. v12 splits
 * the single `claudeModel` into a model+effort pair per AI task
 * (`claudeTasks.clean` / `.playlist`) — a non-empty old `claudeModel`
 * becomes the Clean task's model, keeping the Clean task's default effort.
 * v13 adds `rekordboxXmlPath`/`rekordboxXmlMtime` (D0), both filled in by the
 * `{ ...DEFAULT_SETTINGS, ...saved }` merge — no migration logic needed.
 * v14 adds `genreClickInManualSession` (the remembered answer to the genre
 * session dialog, default "ask"), filled in by the same merge. v15 forgets the
 * remembered rekordbox.xml mtime so the next launch re-imports BPM/key once:
 * rows for paths with a non-ASCII capital (Cyrillic, É, Ü…) were stored under
 * a key the library join could never match, and only a re-import rewrites them.
 * v16 adds `keyNotation` (filled in by the merge), puts the BPM and Key columns
 * on by default, and forgets the rekordbox.xml mtime once more: imports made
 * before v16 stored no Rating, and only a re-import reads it.
 * v17 adds `libraryAutoRefresh` (default off), filled in by the merge; no
 * migration logic. (The index also re-reads every file once for the BPM/key
 * tags it now stores; that is its own INDEX_VERSION, not a setting.)
 */
export function migrate(s: Settings, savedVersion: number): Settings {
  const next = { ...s };
  if (savedVersion < 2) {
    const cols = [...next.visibleColumns];
    if (!cols.includes("preview")) cols.unshift("preview");
    if (!cols.includes("rating")) {
      const gi = cols.indexOf("genre");
      if (gi >= 0) cols.splice(gi + 1, 0, "rating");
      else cols.push("rating");
    }
    next.visibleColumns = cols;
  }
  if (
    savedVersion < 3 &&
    next.aiBackend !== "ollama" &&
    next.aiBackend !== "manual" &&
    next.aiBackend !== "claude" &&
    next.aiBackend !== "codex"
  ) {
    next.aiBackend = "ollama";
  }
  if (savedVersion < 4 && !next.visibleColumns.includes("trackId")) {
    const cols = [...next.visibleColumns];
    const ti = cols.indexOf("trackNumber");
    if (ti >= 0) cols.splice(ti + 1, 0, "trackId");
    else cols.push("trackId");
    next.visibleColumns = cols;
  }
  if (savedVersion < 6) {
    // "Strip to common tags only" is gone: nothing removes tag fields
    // silently any more, only an explicit Clear Fields run. Drop the stored
    // flag so it can't linger in the settings file.
    delete (next as unknown as Record<string, unknown>).stripToCommon;
    // Lower the artwork target to the new 600px default, but only for users
    // still on the old default — a deliberately chosen size is left alone.
    if (next.artworkMaxDim === 1000) next.artworkMaxDim = DEFAULT_SETTINGS.artworkMaxDim;
  }
  if (savedVersion < 7) {
    // The in-app theme toggle is gone; the app follows the OS instead.
    // Everyone moves to "system" — the old stored value was the default
    // "dark" for all but a deliberate toggle, and there is no longer any
    // UI that would let someone restore a pinned choice.
    next.theme = "system";
  }
  if (savedVersion < 8) {
    const legacy = next as unknown as Record<string, unknown>;
    delete legacy.genrePresets;
    delete legacy.activeGenrePreset;
  }
  if (savedVersion < 12) {
    const legacy = next as unknown as Record<string, unknown>;
    const oldModel = legacy.claudeModel;
    if (typeof oldModel === "string" && oldModel.trim()) {
      next.claudeTasks = {
        ...next.claudeTasks,
        clean: { ...next.claudeTasks.clean, model: oldModel },
      };
    }
    delete legacy.claudeModel;
  }
  if (savedVersion < 15) {
    next.rekordboxXmlMtime = 0;
  }
  if (savedVersion < 16) {
    next.rekordboxXmlMtime = 0;
    const cols = [...next.visibleColumns];
    // After Rating (or Genre), where a DJ reads them; never reorders a
    // column the user already placed.
    let at = cols.indexOf("rating");
    if (at < 0) at = cols.indexOf("genre");
    for (const id of ["bpm", "key"]) {
      if (cols.includes(id)) continue;
      cols.splice(at >= 0 ? ++at : cols.length, 0, id);
    }
    next.visibleColumns = cols;
  }
  // v18: collectionRoot, organizePattern, autoMoveOnSave, snapshotFolder,
  // snapshotOnExit, snapshotKeep. All filled in by the DEFAULT_SETTINGS merge,
  // so no data step is needed.
  // v19 is reserved for the artwork work (B2) and carries no step here, so the
  // chain stays valid whichever lands first.
  // v20: lyricsStorage ("sidecar") and languageAppendComment (false), also
  // filled in by the merge. The Language column is not added to
  // visibleColumns: it is opt-in from the column picker.
  if (savedVersion < 20) {
    // (no data change)
  }
  if (savedVersion < 21) {
    // D1: aiControl (default off, filled in by the merge).
    next.aiControl = false;
  }
  if (savedVersion < 23) {
    // D2: plugins + themes. Follow-the-OS stays the default (themeId "").
    next.themeId = typeof next.themeId === "string" ? next.themeId : "";
    next.plugins = next.plugins && typeof next.plugins === "object" ? next.plugins : {};
    next.pluginStoreUrl = typeof next.pluginStoreUrl === "string" ? next.pluginStoreUrl : "";
  }
  if (savedVersion < 24) {
    // C2: djSync (filled in by the merge; the sync dialog completes the nested `dirs`).
    next.djSync = { ...DEFAULT_SYNC_SETTINGS, ...(next.djSync ?? {}) };
  }
  if (savedVersion < 26) {
    // F3: lyrics output window (style, size, sync offset, background, mode, monitor).
    next.lyricsOutput = normalizeOutputSettings(next.lyricsOutput);
  }
  // v27: aiCleanFields / aiCleanFillEmptyOnly (AI Clean field picker),
  // duplicateSkipped / duplicateAlternatePolicy (Duplicates page). All filled
  // in and validated by mergeWithDefaults, so no data step is needed; the
  // default field set is exactly what AI Clean did before the picker existed.
  // v28: toolbarOrder / toolbarHidden / customFeatures (customizable toolbar).
  // Filled in by mergeWithDefaults; the default order is the old fixed toolbar.
  // v29: cyrLatinNames / cyrLatinAliasField / cyrLatinConvertArtist /
  // cyrLatinConvertTitle (Cyrillic ⇄ Latin). Filled in by mergeWithDefaults;
  // the toolbar button is appended by normalizeToolbarOrder.
  if (savedVersion < 30) {
    // v30: one collection folder. "Move to collection" used its own
    // `collectionRoot` (and a folder pattern); it now moves flat into the
    // Library folder. Keep an owner's old destination if no Library is set.
    const old = next as Settings & { collectionRoot?: string; organizePattern?: string };
    if (!old.libraryFolder && old.collectionRoot) old.libraryFolder = old.collectionRoot;
    delete old.collectionRoot;
    delete old.organizePattern;
  }
  if (savedVersion < 31) {
    // v31: the owner wants Cyrillic ⇄ Latin to convert titles too, not only
    // artists (it shipped with titles off by default in v29).
    next.cyrLatinConvertTitle = true;
  }
  // v32: foldAccents (off). Filled in by the DEFAULT_SETTINGS merge.
  next.settingsVersion = CURRENT_SETTINGS_VERSION;
  return next;
}

/**
 * The settings document of a `settings.backup.json` (see
 * `commands/settings_backup.rs`), or null when there is none worth using.
 */
export function settingsFromBackup(text: string | null | undefined): Partial<Settings> | null {
  if (!text) return null;
  try {
    const doc = JSON.parse(text) as { settings?: unknown };
    const s = doc?.settings;
    return s && typeof s === "object" && !Array.isArray(s) ? (s as Partial<Settings>) : null;
  } catch {
    return null;
  }
}

let backupSeq = 0;

/**
 * Saves `next` to the store, then to the durable backup copy. The store
 * writes settings.json in place and ignores a file it can't parse, so a save
 * cut short used to cost every setting on the next launch; the backup is
 * what that launch recovers from. The sequence number rides on the clock so
 * it keeps rising across a page reload, which the backup's stale-write check
 * relies on.
 */
async function persist(store: Store, next: Settings) {
  await store.set("settings", next);
  await store.save();
  writeBackup(next);
}

function writeBackup(next: Settings) {
  const seq = Date.now() * 1000 + (backupSeq++ % 1000);
  void invoke("settings_backup_write", { seq, json: JSON.stringify({ settings: next }) }).catch(() => {});
}

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const storeRef = useRef<Store | null>(null);
  // Mirrors the newest settings *synchronously*, before React re-renders, so
  // back-to-back writers (e.g. a burst of ai-usage events) each build on the
  // previous value instead of all reading the same stale render snapshot.
  const latestRef = useRef(settings);

  useEffect(() => {
    (async () => {
      try {
        const store = await load(STORE_FILE);
        storeRef.current = store;
        let saved = await store.get<Partial<Settings>>("settings");
        // An empty store is a first launch - or a settings.json that a cut-short
        // save left unreadable. The backup tells them apart, and in the second
        // case puts the owner's settings back (and repairs settings.json below).
        let restored = false;
        if (!saved) {
          const backup = settingsFromBackup(
            await invoke<string | null>("settings_backup_read").catch(() => null),
          );
          if (backup) {
            saved = backup;
            restored = true;
            console.warn("settings.json was empty or unreadable; restored from settings.backup.json");
          }
        }
        if (saved) {
          const merged = mergeWithDefaults(saved);
          const savedVersion = saved.settingsVersion ?? 1;
          let next =
            savedVersion < CURRENT_SETTINGS_VERSION ? migrate(merged, savedVersion) : merged;
          let dirty = savedVersion < CURRENT_SETTINGS_VERSION || restored;
          if (!next.libraryFolder) {
            // Seed from the first root the old multi-root index already had,
            // so upgrading never shows an empty Library when one was already
            // indexed under the previous model.
            try {
              const roots = await invoke<string[]>("library_roots");
              if (roots.length) {
                next = { ...next, libraryFolder: roots[0] };
                dirty = true;
              }
            } catch {
              // No index yet (fresh install) — App's first-launch prompt handles it.
            }
          }
          latestRef.current = next;
          setSettings(next);
          if (dirty) await persist(store, next);
          // Also on a plain launch, so an install upgraded from before the
          // backup existed has one without waiting for a settings change.
          else writeBackup(next);
        }
      } catch (e) {
        console.error("Failed to load settings:", e);
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  const save = useCallback(async (next: Settings) => {
    latestRef.current = next;
    setSettings(next);
    try {
      const store = storeRef.current ?? (storeRef.current = await load(STORE_FILE));
      await persist(store, next);
    } catch (e) {
      console.error("Failed to save settings:", e);
    }
  }, []);

  /**
   * Read-modify-write against the newest settings rather than a render
   * snapshot. Use this for anything that accumulates (usage counters), where
   * two events firing between renders would otherwise clobber each other.
   */
  const update = useCallback(
    (fn: (prev: Settings) => Settings) => save(fn(latestRef.current)),
    [save],
  );

  return { settings, save, update, loaded };
}

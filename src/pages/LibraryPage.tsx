import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Archive,
  Braces,
  Eraser,
  Languages,
  CalendarSearch,
  FileArchive,
  FilePlus2,
  FolderOpen,
  GitCompare,
  Hash,
  History,
  Import,
  ImageDown,
  Crop,
  Image as ImageIcon,
  ScanSearch,
  RotateCcw,
  RotateCw,
  SquarePen,
  StopCircle,
  Repeat,
  Trash2,
  Type,
  Undo2,
  Layers,
  SlidersHorizontal,
  Workflow,
} from "lucide-react";
import type {
  AiCleanField,
  AudioFile,
  Capitalization,
  PendingChange,
  PreviewMode,
  RowHeight,
  Settings,
  TagData,
} from "../types";
import type { Notify } from "../hooks/useFiles";
import { KEPT_FIELD_KEYS } from "../types";
import type { ImageInfo as ImgInfo } from "../hooks/useImageInfo";
import type { ArtGroup } from "../hooks/useArtGroups";
import type { RekordboxInfo } from "../hooks/useRekordbox";
import { buildTrackGroups, trackIdFormats } from "../lib/trackGroups";
import { shortcutFor } from "../lib/shortcuts";
import { TrackTable } from "../components/TrackTable";
import PreviewTable from "../components/PreviewTable";
import { ClearFieldsMenu } from "../components/ClearFieldsMenu";
import { AiCleanMenu } from "../components/AiCleanMenu";
import { CapitalizationMenu } from "../components/CapitalizationMenu";
import { LibrarySidebar, matchesSidebarFilter, type SidebarFilter } from "../components/LibrarySidebar";
import { Button } from "../components/ui";
import { decideGenreClick, tabTitle, type SessionSource } from "../lib/sessionTabs";
import { facetLabel, type Facet, type FacetPick } from "../lib/facets";
import { describeRefresh } from "../lib/libraryRefresh";
import type { LibraryIndexApi } from "../hooks/useLibraryIndex";
import { SessionTabs } from "../components/SessionTabs";
import { GenreSessionDialog, type GenreSessionChoice } from "../components/GenreSessionDialog";
import type { SessionTabView } from "../hooks/useSessionTabs";
import { ToolbarCustomizeDialog } from "../components/ToolbarCustomizeDialog";
import { actionRegistry } from "../lib/actions";
import {
  CUSTOM_PREFIX,
  describeStep,
  isDivider,
  normalizeToolbarOrder,
  runCustomFeature,
  visibleToolbarItems,
  type CustomFeature,
} from "../lib/toolbarLayout";

/** Whether the open working batch is somewhere other than inside the
 * permanent Library folder — the status line in A6 only needs to show up
 * when that's actually true, never when there's no Library set at all. */
function isBatchOutsideLibrary(batchFolder: string, libraryFolder: string): boolean {
  if (!libraryFolder) return false;
  const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  const batch = norm(batchFolder);
  const lib = norm(libraryFolder);
  return batch !== lib && !batch.startsWith(lib + "\\") && !batch.startsWith(lib + "/");
}

interface FilesApi {
  files: AudioFile[];
  selected: Set<string>;
  selectedPaths: string[];
  scanning: boolean;
  source: SessionSource;
  selectFolder: () => void;
  addFiles: () => void;
  toggle: (path: string) => void;
  setAll: (checked: boolean) => void;
  setManySelected: (paths: string[], checked: boolean) => void;
  clearList: () => void;
}

interface Props {
  filesApi: FilesApi;
  libraryTags: Record<string, TagData>;
  /** The library index: facet lists, the indexed tracks to search, and Refresh. */
  libraryIndex: LibraryIndexApi;
  /** Swaps the batch for a library genre / album; the caller guards unapplied previews. */
  onLoadFacet: (pick: FacetPick) => void;
  /** Opens a library genre / album in a fresh session tab, leaving this one alone. */
  onOpenFacetInNewTab: (pick: FacetPick) => void;
  /** Forgets this session's list and undo history, then loads the genre / album. */
  onReplaceWithFacet: (pick: FacetPick) => void;
  /** Adds searched library tracks to the current session. */
  onAddTracks: (paths: string[]) => void;
  /** Retags every track of a genre / album bucket. */
  onRenameFacet: (facet: Facet, oldName: string, newName: string, artist?: string) => void;
  tabs: SessionTabView[];
  activeTabId: string;
  /** Tab switching is off while a long action is running in the live tab. */
  tabsLocked: boolean;
  onSelectTab: (id: string) => void;
  onNewTab: () => void;
  onCloseTab: (id: string) => void;
  /** Applied undo steps in the live session, for the genre dialog's warning. */
  undoSteps: number;
  covers: Record<string, string | null>;
  unresolved: Set<string>;
  settings: Settings;
  busy: boolean;
  aiRunning: boolean;
  backupRunning: boolean;
  onStopBackup: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  historyTimeline: { label: string; changeCount: number }[];
  historyIndex: number;
  onJumpToHistory: (index: number) => void;
  onCompare: () => void;
  pending: PendingChange[] | null;
  previewMode: PreviewMode;
  lastFolder: string;
  onPendingChange: (rows: PendingChange[]) => void;
  onApplyPending: () => void;
  onCancelPending: () => void;
  /** Without an argument: the field set saved in Settings. */
  onAIClean: (fields?: AiCleanField[]) => void;
  onSaveAiCleanFields: (fields: AiCleanField[]) => void;
  onStopAI: () => void;
  onCapitalization: (mode: Capitalization) => void;
  onCharacterRules: () => void;
  onRemoveChars: () => void;
  onCyrLatin: () => void;
  onHebLatin: () => void;
  onWorldLatin: () => void;
  /** AI year check over the whole library index (no loading needed). */
  onLibraryYears: () => void;
  libraryTrackCount: number;
  onGenerateIds: () => void;
  /** Previews writing Rekordbox BPM / key / rating into the selected files' tags. */
  onRekordboxToTags: () => void;
  /** Rekordbox BPM/key/rating by path, for the table's BPM, Key and Rating columns. */
  rekordbox: Record<string, RekordboxInfo>;
  onConvert: () => void;
  /** Opens the Demucs stem-separation dialog for the selection. */
  onSeparateStems: () => void;
  onConvertFile: (file: AudioFile) => void;
  onTrimFile: (file: AudioFile) => void;
  onMoveToCollection?: (paths: string[]) => void;
  onOpenInNewTab?: (paths: string[], move: boolean) => void;
  onFetchLyrics?: (paths: string[]) => void;
  onDetectLanguage?: (paths: string[]) => void;
  onStandardizeArt: () => void;
  onSquareArt: () => void;
  onFindArtwork: (paths: string[]) => void;
  onCopyArtwork: (path: string) => void;
  onPasteArtwork: (paths: string[]) => void;
  artClipboardFrom: string | null;
  onJunkArt: () => void;
  /** Moves every selected track's tags into its format's canonical container. */
  onStandardizeContainers: () => void;
  onRename: () => void;
  onClearFields: (fields: string[]) => void;
  onAddGenre: (genre: string) => void;
  /** Genre vocabulary derived from the indexed library (see lib/genres.ts). */
  genreOptions: string[];
  onRenameGenre: (oldName: string, newName: string) => void;
  /** Album vocabulary (set-position labels), A-Z numeric — see `libraryAlbumNames`. */
  albumOptions: string[];
  onRenameAlbum: (oldName: string, newName: string) => void;
  onBackup: () => void;
  onRestore: () => void;
  onBackupArchive: () => void;
  onEditField: (paths: string[], field: keyof TagData & string, value: string) => void;
  onEditRawField: (paths: string[], rawKey: string, value: string) => void;
  onEditRating: (paths: string[], stars: number) => void;
  onInspect: (file: AudioFile) => void;
  /** Confirms with the user, then moves the file to the Recycle Bin.
   * `onConfirmed` fires after the user says yes and before the file moves —
   * Genre Mode uses it to advance playback off the track being deleted. */
  onDeleteFile: (file: AudioFile, opts?: { onConfirmed?: () => void }) => void | Promise<void>;
  onRenameFile: (path: string, newStem: string) => void;
  /** Merges `patch` into the newest settings. A patch, not a whole object:
   * spreading this render's `settings` reverted whatever else changed between
   * the render and the call. */
  onSaveSettings: (patch: Partial<Settings>) => void;
  backupFieldId: string | null;
  shortcuts: Record<string, string>;
  onTrack: (name: string) => void;
  imageInfo: Record<string, ImgInfo | null>;
  artGroups: Record<string, ArtGroup>;
  onFetchImageInfo: (path: string) => void;
  onSetCoverArt: (file: AudioFile) => void;
  onRemoveCoverArt: (file: AudioFile) => void;
  notify: Notify;
  /** D2 diagnostic switch (ROADMAP item 42) — see TrackTable's wheel handler. */
  logWheelEvents: boolean;
}

export function LibraryPage({
  filesApi,
  libraryTags,
  libraryIndex,
  onLoadFacet,
  onOpenFacetInNewTab,
  onReplaceWithFacet,
  onAddTracks,
  onRenameFacet,
  tabs,
  activeTabId,
  tabsLocked,
  onSelectTab,
  onNewTab,
  onCloseTab,
  undoSteps,
  covers,
  unresolved,
  settings,
  busy,
  aiRunning,
  backupRunning,
  onStopBackup,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  historyTimeline,
  historyIndex,
  onJumpToHistory,
  onCompare,
  pending,
  previewMode,
  lastFolder,
  onPendingChange,
  onApplyPending,
  onCancelPending,
  onAIClean,
  onSaveAiCleanFields,
  onStopAI,
  onCapitalization,
  onCharacterRules,
  onRemoveChars,
  onCyrLatin,
  onHebLatin,
  onWorldLatin,
  onLibraryYears,
  libraryTrackCount,
  onGenerateIds,
  onRekordboxToTags,
  rekordbox,
  onConvert,
  onSeparateStems,
  onConvertFile,
  onTrimFile,
  onMoveToCollection,
  onOpenInNewTab,
  onFetchLyrics,
  onDetectLanguage,
  onStandardizeArt,
  onSquareArt,
  onFindArtwork,
  onCopyArtwork,
  onPasteArtwork,
  artClipboardFrom,
  onJunkArt,
  onStandardizeContainers,
  onRename,
  onClearFields,
  onAddGenre,
  genreOptions,
  onRenameGenre,
  albumOptions,
  onRenameAlbum,
  onBackup,
  onRestore,
  onBackupArchive,
  onEditField,
  onEditRawField,
  onEditRating,
  onInspect,
  onDeleteFile,
  onRenameFile,
  onSaveSettings,
  backupFieldId,
  shortcuts,
  onTrack,
  imageInfo,
  artGroups,
  onFetchImageInfo,
  onSetCoverArt,
  onRemoveCoverArt,
  notify,
  logWheelEvents,
}: Props) {
  const selectedCount = filesApi.selectedPaths.length;
  const noSel = busy || selectedCount === 0;

  // Customizable toolbar (order / hidden / custom sequence features).
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const toolbarOrder = useMemo(
    () => normalizeToolbarOrder(settings.toolbarOrder, settings.customFeatures),
    [settings.toolbarOrder, settings.customFeatures],
  );
  const [sequenceRunning, setSequenceRunning] = useState<string | null>(null);
  const sequenceCancel = useRef(false);
  // The run reads the selection again before every step (Rename changes the
  // paths), so it needs the newest one, not the one from when it started.
  const selectionRef = useRef(filesApi.selectedPaths);
  selectionRef.current = filesApi.selectedPaths;
  const tagsRef = useRef(libraryTags);
  tagsRef.current = libraryTags;
  const runCustom = async (feature: CustomFeature) => {
    if (sequenceRunning) return;
    sequenceCancel.current = false;
    setSequenceRunning(feature.id);
    onTrack?.("customFeature");
    try {
      await runCustomFeature({
        reg: actionRegistry,
        feature,
        settings,
        getSelection: () => selectionRef.current,
        getTags: () => tagsRef.current,
        notify,
        cancelled: () => sequenceCancel.current,
      });
    } finally {
      setSequenceRunning(null);
    }
  };

  // Library browser sidebar (Folders/Genres/Artists) — a plain in-memory
  // filter over the loaded files, layered underneath the table's own search.
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter | null>(null);
  const sidebarFilteredFiles = useMemo(
    () => filesApi.files.filter((f) => matchesSidebarFilter(f, libraryTags, sidebarFilter)),
    [filesApi.files, libraryTags, sidebarFilter],
  );
  // A genre click normally loads that genre. A hand-built batch is never
  // thrown away by one: it asks (or follows the remembered answer) first.
  const [genreDialog, setGenreDialog] = useState<FacetPick | null>(null);
  const filterToFacet = (pick: FacetPick) =>
    setSidebarFilter((f) =>
      f?.mode === "facet" && f.pick.facet === pick.facet && f.pick.name === pick.name && f.pick.artist === pick.artist
        ? null
        : { mode: "facet", pick },
    );
  const onFacetClick = (pick: FacetPick) => {
    const action = decideGenreClick({
      source: filesApi.source,
      hasUnappliedPreview: !!pending && previewMode !== "history",
      manualChoice: settings.genreClickInManualSession,
    });
    if (action === "ask") return setGenreDialog(pick);
    if (action === "filter") return filterToFacet(pick);
    setSidebarFilter(null);
    if (action === "new-tab") onOpenFacetInNewTab(pick);
    else if (action === "replace") onReplaceWithFacet(pick);
    else onLoadFacet(pick);
  };
  const chooseForFacet = (pick: FacetPick, choice: GenreSessionChoice, remember: boolean) => {
    setGenreDialog(null);
    if (remember) onSaveSettings({ genreClickInManualSession: choice });
    if (choice === "filter") return filterToFacet(pick);
    setSidebarFilter(null);
    if (choice === "newTab") onOpenFacetInNewTab(pick);
    else onReplaceWithFacet(pick);
  };

  // Refresh: the incremental index scan. The sidebar shows the line it returns;
  // the toast makes it visible if the sidebar is scrolled/hidden elsewhere.
  const sessionPaths = useMemo(() => new Set(filesApi.files.map((f) => f.path)), [filesApi.files]);
  const refreshLibrary = async (): Promise<string | null> => {
    if (!libraryIndex.stats?.roots.length) {
      notify("Choose a Library folder in Settings first", "info");
      return null;
    }
    try {
      const summary = await libraryIndex.refreshFromDisk();
      if (!summary) return null;
      const line = describeRefresh(summary);
      notify(`Library refreshed: ${line}`, summary.errors.length ? "info" : "success", { silent: true });
      return line;
    } catch (e) {
      notify(String(e), "error");
      return null;
    }
  };

  // A filter narrows one tab's batch; it doesn't follow you to another tab.
  useEffect(() => {
    setSidebarFilter(null);
  }, [activeTabId]);
  const trackGroups = useMemo(
    () => buildTrackGroups(filesApi.files, libraryTags, settings.trackIdDigits),
    [filesApi.files, libraryTags, settings.trackIdDigits],
  );
  const tidFormats = useMemo(
    () => trackIdFormats(filesApi.files, libraryTags),
    [filesApi.files, libraryTags],
  );
  const backupCount = filesApi.files.filter(
    (f) => filesApi.selected.has(f.path) && f.hasBackup,
  ).length;

  // Extra tag-frame keys present on the currently selected files, offered as
  // additional Clear Fields targets (curated fields already have their own).
  const clearableRawKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const path of filesApi.selectedPaths) {
      const extra = libraryTags[path]?.allFields;
      if (!extra) continue;
      for (const [k, v] of Object.entries(extra)) if (v && !KEPT_FIELD_KEYS.has(k)) keys.add(k);
    }
    return [...keys].sort();
  }, [filesApi.selectedPaths, libraryTags]);

  const [historyOpen, setHistoryOpen] = useState(false);
  const historyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!historyOpen) return;
    const close = (e: MouseEvent) => {
      if (!historyRef.current?.contains(e.target as Node)) setHistoryOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [historyOpen]);

  // Every preview is shown inline in the table itself, except "history" —
  // a read-only session diff that gets the dedicated table below instead of
  // the inline editable preview (and its Apply bar).
  const inlinePreview = !!pending && previewMode !== "history";
  const changedCount = pending?.filter((r) => r.changed).length ?? 0;
  const includedCount = pending?.filter((r) => r.changed && r.include).length ?? 0;
  const fileCount = pending
    ? new Set(pending.filter((r) => r.changed && r.include).map((r) => r.path)).size
    : 0;
  const modeLabel =
    previewMode === "ai"
      ? "AI Cleanup"
      : previewMode === "clear"
        ? "Clear Fields"
        : "Standardize";

  // Feature buttons by toolbar id; the owner picks the order and which show
  // (Customize). Dividers are rendered by the loop below.
  const toolbarButtons: Record<string, ReactNode> = {
    backup: (
      backupRunning ? (
        <Button variant="destructive" onClick={onStopBackup}>
          <StopCircle />
          Stop
        </Button>
      ) : (
        <Button
          onClick={onBackup}
          disabled={noSel}
          title="Write the full + searchable backup for the selected files"
        >
          <Archive />
          Backup
        </Button>
      )
    ),
    restore: (
      <Button
        variant="outline"
        size="sm"
        onClick={onRestore}
        disabled={busy || backupCount === 0}
        title={
          backupCount === 0
            ? "None of the selected files contain a tag backup"
            : `${backupCount} selected file(s) contain a backup`
        }
      >
        <Undo2 />
        Restore{backupCount > 0 ? ` (${backupCount})` : ""}
      </Button>
    ),
    backupArchive: (
      <Button
        variant="outline"
        size="sm"
        onClick={onBackupArchive}
        disabled={busy || filesApi.files.length === 0}
        title={
          selectedCount > 0
            ? `Save ${selectedCount} selected file(s) as a single uncompressed .zip you move somewhere safe`
            : "Save the whole loaded collection as a single uncompressed .zip you move somewhere safe"
        }
      >
        <FileArchive />
        Backup Archive
      </Button>
    ),
    aiClean: (
      aiRunning ? (
        <Button variant="destructive" onClick={onStopAI}>
          <StopCircle />
          Stop AI
        </Button>
      ) : (
        <AiCleanMenu
          fields={settings.aiCleanFields}
          fillEmptyOnly={settings.aiCleanFillEmptyOnly}
          backendSuffix={
            settings.aiBackend === "manual" ? " (manual)" : settings.aiBackend === "claude" ? " (Claude)" : settings.aiBackend === "codex" ? " (Codex)" : ""
          }
          disabled={noSel}
          onRun={onAIClean}
          onSaveDefault={onSaveAiCleanFields}
        />
      )
    ),
    libraryYears: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onLibraryYears}
        disabled={busy || aiRunning || libraryTrackCount === 0}
        title="Ask the AI for the original release year of every track in the library, without loading the collection. Only tracks whose year would change open in a new tab for review."
      >
        <CalendarSearch />
        Check Years (Library)
      </Button>
    ),
    capitalization: (
      <CapitalizationMenu
        mode={settings.capitalization}
        disabled={noSel}
        onRun={onCapitalization}
      />
    ),
    characters: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onCharacterRules}
        disabled={noSel}
        title="Apply the character/separator rules from Settings (feat. style, brackets, dashes, junk suffixes, whitespace) — not recasing"
      >
        <Braces />
        Characters
      </Button>
    ),
    removeChars: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onRemoveChars}
        disabled={noSel}
        title={`Remove these characters: ${settings.removeChars || "(none set)"}`}
      >
        <Eraser />
        Remove {settings.removeChars || "chars"}
      </Button>
    ),
    cyrLatin: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onCyrLatin}
        disabled={noSel}
        title="Cyrillic artists → Latin (official spellings first) and a both-scripts search alias, so typing either script finds the track. Options in Settings → Cyrillic / Hebrew ⇄ Latin"
      >
        <Languages />
        Cyrillic ⇄ Latin
      </Button>
    ),
    hebLatin: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onHebLatin}
        disabled={noSel}
        title="Hebrew artists and titles → Latin (official spellings from the name list first; a spelling guessed without vowels starts unticked to check) and a both-scripts search alias, so typing either script finds the track. Options in Settings → Cyrillic / Hebrew ⇄ Latin"
      >
        <Languages />
        Hebrew ⇄ Latin
      </Button>
    ),
    worldLatin: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onWorldLatin}
        disabled={noSel}
        title="Japanese, Chinese, Korean, Georgian, Armenian, Greek, Hindi (Devanagari), Arabic, Persian and Thai artists and titles → Latin (official spellings from the name list first; guesses — unvowelled Arabic, Thai, kanji — start unticked to check) and a both-scripts search alias. Kanji need the dictionary from Components. Options in Settings → Cyrillic / Hebrew ⇄ Latin"
      >
        <Languages />
        More scripts ⇄ Latin
      </Button>
    ),
    clearFields: (
      <ClearFieldsMenu
        selected={settings.clearFields}
        rawKeys={clearableRawKeys}
        disabled={noSel}
        backupFieldKey={backupFieldId ?? undefined}
        onRun={onClearFields}
      />
    ),
    generateIds: (
      <Button variant="secondary" size="sm" onClick={onGenerateIds} disabled={noSel}>
        <Hash />
        Generate IDs
      </Button>
    ),
    rekordboxToTags: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onRekordboxToTags}
        disabled={noSel || !settings.rekordboxXmlPath}
        title={
          settings.rekordboxXmlPath
            ? "Preview writing Rekordbox's BPM, key and rating into the selected files' tags (undoable)"
            : "Choose a rekordbox.xml in Settings first"
        }
      >
        <Import />
        Rekordbox → tags
      </Button>
    ),
    convert: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onConvert}
        disabled={noSel}
        title="Convert the selected tracks to another format (MP3, FLAC, ALAC, AAC…) — tags and Track ID are carried over"
      >
        <Repeat />
        Convert
      </Button>
    ),
    stems: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onSeparateStems}
        disabled={noSel}
        title="Split the selected tracks into stems (drums, bass, vocals, other) with Demucs"
      >
        <Layers />
        Stems
      </Button>
    ),
    standardizeArt: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onStandardizeArt}
        disabled={noSel}
        title={`Re-encode embedded cover art to JPEG q${settings.artworkJpegQuality}, longest side ≤ ${settings.artworkMaxDim}px`}
      >
        <ImageDown />
        Standardize Art
      </Button>
    ),
    squareArt: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onSquareArt}
        disabled={noSel}
        title="Center-crop embedded cover art to a square (no stretching, no scaling). Undoable."
      >
        <Crop />
        Square Art
      </Button>
    ),
    findArt: (
      <Button
        variant="secondary"
        size="sm"
        onClick={() => onFindArtwork(filesApi.selectedPaths)}
        disabled={noSel}
        title="Look up proper cover art (MusicBrainz, iTunes, Deezer). With several tracks selected it fills only the ones without artwork (or with a junk logo) unless you untick that."
      >
        <ImageIcon />
        Find Art
      </Button>
    ),
    junkArt: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onJunkArt}
        title="Find the same cover repeated across unrelated artists (DJ-pool logos) and placeholder art"
      >
        <ScanSearch />
        Junk Art
      </Button>
    ),
    standardizeContainers: (
      <Button
        variant="secondary"
        size="sm"
        onClick={onStandardizeContainers}
        disabled={noSel}
        title="Move each track's tags into the one container its format calls standard — ID3v2 for mp3/wav/aiff, Vorbis Comments for flac/ogg, MP4 atoms for m4a/aac — and drop the leftovers (ID3v1, APE). Values are moved, not changed."
      >
        <Layers />
        Standardize Tag Format
      </Button>
    ),
    rename: (
      <Button variant="secondary" size="sm" onClick={onRename} disabled={noSel}>
        <Type />
        Rename to Standard
      </Button>
    ),
  };

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-bold">Library</h1>
          <p className="truncate text-sm text-muted-foreground" title={lastFolder}>
            {lastFolder || "Tidy messy tags, then let AI clean the rest"}
          </p>
          {lastFolder && isBatchOutsideLibrary(lastFolder, settings.libraryFolder) && (
            <p className="truncate text-xs text-amber-500">
              Batch is not in your Library. Library genres are still available.
            </p>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="secondary"
            onClick={filesApi.selectFolder}
            disabled={busy}
            title={`Choose a folder of music files to load (${shortcutFor("selectFolder", settings.shortcuts)})`}
          >
            <FolderOpen />
            Select Folder
          </Button>
          <Button variant="secondary" onClick={filesApi.addFiles} disabled={busy}>
            <FilePlus2 />
            Add Files
          </Button>
          {filesApi.files.length > 0 && (
            <Button
              variant="ghost"
              size="icon"
              onClick={filesApi.clearList}
              disabled={busy}
              title="Clear the list (files are not touched)"
            >
              <Trash2 />
            </Button>
          )}
        </div>
      </div>

      {inlinePreview && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2.5">
          <div className="min-w-0">
            <span className="text-sm font-semibold">{modeLabel} preview</span>
            <p className="text-xs text-muted-foreground">
              {includedCount} of {changedCount} change{changedCount === 1 ? "" : "s"} selected across{" "}
              {fileCount} file{fileCount === 1 ? "" : "s"} — nothing is written until you apply.
              Click a highlighted cell to include/exclude it, or the box in a column header to do
              the whole column. Select rows first (Shift/Ctrl+click) and one click covers that
              column across the selection. Double-click a cell to edit the new value.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                onPendingChange(pending!.map((r) => (r.changed ? { ...r, include: true } : r)))
              }
            >
              Select All
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                onPendingChange(pending!.map((r) => (r.changed ? { ...r, include: false } : r)))
              }
            >
              Deselect All
            </Button>
            <Button variant="outline" size="sm" onClick={onCancelPending} disabled={busy}>
              Cancel
            </Button>
            <Button size="sm" onClick={onApplyPending} disabled={busy || includedCount === 0}>
              Apply Selected ({includedCount})
            </Button>
          </div>
        </div>
      )}

      {!pending && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={onUndo}
            disabled={busy || !canUndo}
            title={`Undo the last change (${shortcutFor("undo", settings.shortcuts)})`}
          >
            <RotateCcw />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onRedo}
            disabled={busy || !canRedo}
            title={`Redo the last undone change (${shortcutFor("redo", settings.shortcuts)})`}
          >
            <RotateCw />
          </Button>
          <div className="relative" ref={historyRef}>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setHistoryOpen((o) => !o)}
              disabled={historyTimeline.length === 0}
              title="Version history — jump to any point in this session"
            >
              <History />
            </Button>
            {historyOpen && (
              <div className="absolute left-0 top-9 z-30 max-h-80 w-72 overflow-y-auto rounded-lg border bg-popover p-1.5 shadow-lg">
                <button
                  onClick={() => {
                    onJumpToHistory(-1);
                    setHistoryOpen(false);
                  }}
                  className={`w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent ${
                    historyIndex === -1 ? "bg-accent/60 font-medium" : "text-muted-foreground"
                  }`}
                >
                  Session start
                </button>
                {historyTimeline.map((entry, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      onJumpToHistory(i);
                      setHistoryOpen(false);
                    }}
                    className={`w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent ${
                      historyIndex === i ? "bg-accent/60 font-medium" : ""
                    }`}
                  >
                    {entry.label}
                    <span className="ml-1 text-muted-foreground">
                      ({entry.changeCount} change{entry.changeCount === 1 ? "" : "s"})
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onCompare}
            disabled={historyTimeline.length === 0}
            title="Compare — see everything changed this session"
          >
            <GitCompare />
          </Button>
          <span className="mx-1 h-6 w-px bg-border" />

          {visibleToolbarItems(toolbarOrder, settings.toolbarHidden).map((id) => {
            if (isDivider(id)) return <span key={id} className="mx-1 h-6 w-px bg-border" />;
            if (id.startsWith(CUSTOM_PREFIX)) {
              const feature = settings.customFeatures.find((c) => CUSTOM_PREFIX + c.id === id);
              if (!feature) return null;
              return (
                <Button
                  key={id}
                  variant="secondary"
                  size="sm"
                  onClick={() => void runCustom(feature)}
                  disabled={noSel || sequenceRunning !== null || feature.steps.length === 0}
                  title={`Runs in order: ${feature.steps.map(describeStep).join(" → ")}`}
                >
                  <Workflow />
                  {sequenceRunning === feature.id ? `${feature.name}…` : feature.name}
                </Button>
              );
            }
            return <Fragment key={id}>{toolbarButtons[id]}</Fragment>;
          })}
          {sequenceRunning !== null && (
            <Button variant="destructive" size="sm" onClick={() => (sequenceCancel.current = true)} title="Stop the custom feature after the current step">
              <StopCircle />
              Stop sequence
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setCustomizeOpen(true)}
            title="Customize toolbar — reorder, hide, and make custom features that run several in sequence"
          >
            <SlidersHorizontal />
          </Button>

          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <SquarePen className="h-3.5 w-3.5" />
            Click to select, Shift/Ctrl to extend, Esc to clear · tick the box to choose targets
          </span>
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-3">
        <LibrarySidebar
          files={filesApi.files}
          tags={libraryTags}
          trackGroups={trackGroups}
          width={settings.sidebarWidth}
          collapsed={settings.sidebarCollapsed}
          filter={sidebarFilter}
          libraryFacets={libraryIndex.facets}
          activePick={filesApi.source.kind === "facet" ? filesApi.source : null}
          onFacetClick={onFacetClick}
          onRenameFacet={(pick, next) => onRenameFacet(pick.facet, pick.name, next, pick.artist)}
          searchFiles={libraryIndex.files}
          searchTags={libraryIndex.tags}
          sessionPaths={sessionPaths}
          onAddTracks={onAddTracks}
          indexing={libraryIndex.indexing}
          progress={libraryIndex.progress}
          onRefresh={refreshLibrary}
          onFilterChange={setSidebarFilter}
          onWidthChange={(w) => onSaveSettings({ sidebarWidth: w })}
          onCollapsedChange={(c) => onSaveSettings({ sidebarCollapsed: c })}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          <SessionTabs
            tabs={tabs}
            activeId={activeTabId}
            disabled={tabsLocked}
            onSelect={onSelectTab}
            onNew={onNewTab}
            onClose={onCloseTab}
          />
          {pending && previewMode === "history" ? (
            <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-card">
              <PreviewTable
                rows={pending}
                mode={previewMode}
                busy={busy}
                onRowsChange={onPendingChange}
                onApply={onApplyPending}
                onCancel={onCancelPending}
              />
            </div>
          ) : (
            <TrackTable
              files={sidebarFilteredFiles}
              rekordbox={rekordbox}
              keyNotation={settings.keyNotation}
              tags={libraryTags}
              covers={covers}
              imageInfo={imageInfo}
              artGroups={artGroups}
              onFetchImageInfo={onFetchImageInfo}
              onSetCoverArt={onSetCoverArt}
              onRemoveCoverArt={onRemoveCoverArt}
              unresolved={unresolved}
              selected={filesApi.selected}
              visibleColumns={settings.visibleColumns}
              columnWidths={settings.columnWidths}
              highlightSymbols={settings.highlightSymbols}
              flagExtraChars={settings.flagExtraChars}
              fieldNaming={settings.fieldNaming}
              rowHeight={settings.rowHeight}
              genreOptions={genreOptions}
              albumOptions={albumOptions}
              onToggle={filesApi.toggle}
              onSetAll={filesApi.setAll}
              onSetMany={filesApi.setManySelected}
              onVisibleColumnsChange={(cols) => onSaveSettings({ visibleColumns: cols })}
              onColumnWidthsChange={(widths) => onSaveSettings({ columnWidths: widths })}
              onRowHeightChange={(h: RowHeight) => onSaveSettings({ rowHeight: h })}
              onEditField={onEditField}
              onEditRawField={onEditRawField}
              onEditRating={onEditRating}
              onInspect={onInspect}
              onAddGenre={onAddGenre}
              onRenameGenre={onRenameGenre}
              onRenameAlbum={onRenameAlbum}
              onConvertFile={onConvertFile}
              onTrimFile={onTrimFile}
              onFindArtwork={onFindArtwork}
              onCopyArtwork={onCopyArtwork}
              onPasteArtwork={onPasteArtwork}
              artClipboardFrom={artClipboardFrom}
              onMoveToCollection={onMoveToCollection}
              onOpenInNewTab={onOpenInNewTab}
              onFetchLyrics={onFetchLyrics}
              onDetectLanguage={onDetectLanguage}
              trackIdFormats={tidFormats}
              onDeleteFile={onDeleteFile}
              onRenameFile={onRenameFile}
              backupFieldId={backupFieldId}
              shortcuts={shortcuts}
              onTrack={onTrack}
              pending={inlinePreview ? pending : null}
              onPendingChange={onPendingChange}
              previewMode={previewMode}
              notify={notify}
              logWheelEvents={logWheelEvents}
            />
          )}
        </div>
      </div>
      {customizeOpen && (
        <ToolbarCustomizeDialog
          order={toolbarOrder}
          hidden={settings.toolbarHidden}
          customs={settings.customFeatures}
          rawKeys={clearableRawKeys}
          onSave={onSaveSettings}
          onClose={() => setCustomizeOpen(false)}
        />
      )}
      {genreDialog && (
        <GenreSessionDialog
          label={facetLabel(genreDialog)}
          sessionLabel={tabTitle(filesApi.source, filesApi.files.map((f) => f.path))}
          fileCount={filesApi.files.length}
          undoSteps={undoSteps}
          hasPreview={inlinePreview}
          onChoose={(choice, remember) => chooseForFacet(genreDialog, choice, remember)}
          onCancel={() => setGenreDialog(null)}
        />
      )}
    </div>
  );
}

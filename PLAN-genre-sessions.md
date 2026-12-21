# Library sidebar: browse genres from the whole library, load them as a batch

Status: **plan only, nothing implemented yet.** Read `CLAUDE.md` first. The app
can't run in a plain browser (every Tauri `invoke` throws), so real UI checks
need `npm run tauri dev`.

## What the user wants

1. Open the Library page, switch the sidebar to **Genres**, and see **every
   genre in the indexed library**, not only the genres of whatever happens to be
   loaded.
2. Clicking a genre **loads that genre's tracks into the batch** (the track
   table). Clicking another genre swaps the batch to that genre, so you can flick
   through genres quickly.
3. If the batch was built by hand (folder picked, files added, drag-and-drop,
   "Open with", or "Add to batch" from the YouTube importer), clicking a genre
   must **not silently throw that away**. It asks first: end the current session,
   or open the genre in a **new tab**.

## Current state (verified)

- `src/components/LibrarySidebar.tsx` has four modes (`folders | genres |
  artists | tracks`). `genreCounts` is tallied from the `files` prop only
  (≈ line 163), so Genres shows just the genres of loaded files. Clicking one
  sets a `SidebarFilter` that **filters** the loaded table. It never loads
  anything.
- `src/pages/LibraryPage.tsx` holds `sidebarFilter` in local state (≈ line 205)
  and filters `filesApi.files` with `matchesSidebarFilter`.
- `src/hooks/useLibraryIndex.ts` already has what's needed:
  - `genres: GenreCount[]`, the whole-collection genre list
  - `pathsWithGenre(genre)`, which wraps the `library_paths_with_genre` command
  - `files` / `tags`, every indexed track as `AudioFile` + curated `TagData`, so
    a genre's rows can be shown **instantly** from the index before the real
    tag read finishes
- `src/hooks/useFiles.ts` has one flat `files` list and `merge`, `importPaths`
  (with a 2-second de-dupe of repeat calls), and `clearList`. It does not record
  **where the files came from**.
- Every way files get into the batch ends up in `useFiles`:
  `selectFolder`, `addFiles`, `importPaths` (drag-drop and "Open with" in
  `App.tsx` ≈ 507–545, and YouTube "Add to batch" ≈ line 2033).
- Undo history (`useHistory`), `libraryTags`, `pending`, selection and covers
  all live in `App.tsx`, and there is exactly one of each. **There are no tabs
  today.**

## Design

### 1. Session source

Add a `source` to the batch that records how it was built:

```ts
type SessionSource =
  | { kind: "empty" }
  | { kind: "genre"; genre: string }     // loaded from the library sidebar
  | { kind: "manual" };                  // folder / files / drop / Open with / YT add
```

- `selectFolder`, `addFiles` and `importPaths` set `manual`. Adding manual files
  to a genre batch also makes it `manual`, because the user has now built it
  by hand.
- `clearList` resets it to `empty`.
- The new `loadGenre` sets `genre`.

### 2. Genres list comes from the library index

- In Genres mode, `LibrarySidebar` takes `libraryIndex.genres` (with counts)
  instead of tallying `files`. If the index has no roots or is empty, it falls
  back to today's behaviour and shows a hint: "Add a library folder in Settings
  to browse every genre".
- The active genre is highlighted from `source.genre`, not from `SidebarFilter`.
- Folders, Artists and Tracks modes stay exactly as they are (filters over the
  loaded batch). This feature is genres only. Artists could get the same
  treatment later.

### 3. Clicking a genre

```
click genre G
├─ source is empty or genre      → loadGenre(G) right away (no prompt)
│     └─ but if there's an unapplied preview (`pending`) → confirm first
└─ source is manual              → "Current session" dialog:
      [Open in new tab]  (default)
      [Replace session]   → clears batch + undo history, then loadGenre(G)
      [Filter this batch] → old behaviour: filter loaded files to G
      [Cancel]
      ☐ Remember my choice   → settings.genreClickInManualSession
```

The dialog states what will be lost, e.g. "38 files loaded from
D:\Music\Incoming · 12 undo steps", so "Replace" is an informed choice. Edits
are already written to disk, so the only thing lost is the undo history and the
list itself. The dialog should say that plainly so it doesn't sound scarier
than it is.

### 4. `loadGenre(genre)`, the "preload"

1. `const paths = await libraryIndex.pathsWithGenre(genre)`.
2. **Instant paint:** replace `files` with the index's `AudioFile` rows for those
   paths, and seed `libraryTags` from `libraryIndex.tags`. The table fills
   immediately, even for a large genre.
3. **Background refresh:** the existing chunked tag reader (`TAG_READ_CHUNK`,
   App.tsx ≈ 433) re-reads real tags so `allFields`, cover thumbnails and the
   rest arrive as usual. Rows already virtualize above 60.
4. **Fast toggling:** a generation counter in `loadGenre`. Each click bumps it,
   and any in-flight load or tag-read chunk whose generation is stale is dropped.
   Clicking House → Techno → House quickly never ends with mixed rows.
5. Paths the index lists but that are gone from disk are dropped quietly, with
   one toast ("3 files no longer exist; re-index to tidy up").
6. Selection after load is **all rows highlighted, none ticked**, the same as
   Ctrl+A today (ROADMAP item 8), so a batch action can't hit a whole genre by
   accident.

### 5. Tabs (decision needed, see below)

**Recommended: in-app session tabs.** A thin tab strip above the track table,
e.g. `Incoming (38) | House (412) ✕ | +`.

- Implemented as **snapshot-and-swap**, not N live copies of the app. Only the
  active tab is live in the existing hooks. Inactive tabs are stored as a
  `SessionSnapshot { id, title, source, files, selected, libraryTags, history,
  sidebarFilter, scrollTop }`.
- Switching tabs means: snapshot the active tab, then restore the target into
  `useFiles` / `libraryTags` / `useHistory`. That needs a `restore(snapshot)` on
  `useFiles` and `useHistory` (both are small). Nothing else in `App.tsx`'s
  2,000+ lines has to become tab-aware.
- Tab titles: `genre` → the genre name; `manual` → the folder name, or "Files"
  / "Dropped files".
- Drag-drop, "Open with" and YT "Add to batch" go to the **active** tab, as
  they do now.
- Closing a tab with undo history asks first. Closing the last tab leaves one
  empty tab.
- Tabs are **not** persisted across app restarts (v1). Easy to add later.
- Guard: while a long action runs on a tab (AI Clean, convert, backup), its
  results write back by **path**, so switching tabs mid-run is safe for tags on
  disk. The UI only updates the live tab, and the run's toast still fires. If
  that proves fragile, disable tab switching while `busy`.

**Alternative: a second app window.** Each window is its own React instance, so
there's no snapshot code. Downsides: two windows can edit the same file with
separate undo stacks; drag-drop, "Open with" and the single-instance queue need
a "which window" rule; and the taskbar AUMID work from v0.15.3 must be applied
per window. It's more moving parts for less convenience, so it's not
recommended.

## Files touched

| File | Change |
|---|---|
| `src/hooks/useFiles.ts` | `source` state; set it in `selectFolder` / `addFiles` / `importPaths` / `clearList`; `replaceWith(files, source)`; `snapshot()` / `restore()` |
| `src/hooks/useHistory.ts` | `snapshot()` / `restore()` / `clear()` |
| `src/hooks/useLibraryIndex.ts` | nothing new; `genres`, `pathsWithGenre`, `files`, `tags` already exist |
| `src/components/LibrarySidebar.tsx` | Genres mode reads library genres; new `onGenreClick` prop; highlight from source; empty-index hint |
| `src/components/SessionTabs.tsx` | **new**, the tab strip |
| `src/components/GenreSessionDialog.tsx` | **new**, the Replace / New tab / Filter / Cancel prompt |
| `src/pages/LibraryPage.tsx` | wire the tab strip and dialog; pass `onGenreClick` |
| `src/App.tsx` | `loadGenre` with generation guard; tab snapshots; generation check in the background tag reader |
| `src/hooks/useSettings.ts` | `genreClickInManualSession?: "ask" \| "newTab" \| "replace" \| "filter"` (settings v11 migration, default `"ask"`) |
| `src/lib/sessionTabs.ts` + `.test.ts` | pure helpers: decide-on-click logic, tab titles, snapshot shape (Vitest) |

No Rust changes.

## Commits

1. **Session source + library genres in sidebar.** Track `source`. Genres mode
   lists the whole library. Clicking a genre in an empty or genre session loads
   it (instant paint from the index, background tag read, generation guard).
   Manual sessions keep today's filter behaviour for now.
2. **Session dialog + tabs.** `SessionTabs`, snapshot/restore, and
   `GenreSessionDialog` with Remember-choice. Manual-session clicks go through
   the dialog.
3. **Settings + polish.** A setting to change the remembered choice back
   (Settings → Library), the missing-files toast, and a ROADMAP.md entry.

## Tests

- Vitest on `sessionTabs.ts`: every row of the decision tree above; title
  derivation; that adding manual files to a genre session flips it to `manual`.
- `npm test`, `cargo test`, `tsc`, `npm run build`.
- **Manual in `npm run tauri dev`** (can't be automated here): flick through 5
  genres fast and check there are no mixed rows; load a folder, click a genre,
  check the dialog and that each option behaves; check that switching tabs keeps
  undo history per tab; drop files onto a genre tab.

## Decisions (user, 2026-10-04)

1. **Tabs inside the window.** In-app session tabs, snapshot-and-swap. No second
   window.
2. **Genres only.** Artists, Folders and Tracks modes stay unchanged.
3. Switching genre in an empty or genre session does **not** ask, unless there's
   an unapplied preview (`pending`).

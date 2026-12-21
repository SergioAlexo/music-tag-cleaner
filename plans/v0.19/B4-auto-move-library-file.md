# B4 — Auto-move to collection folder + library file at a backed-up location

Wave 2. Branch `feat/B4`. Size S. Read `CLAUDE.md` first. Settings version reserved: **20**.

Files you own: a new `src-tauri/src/commands/organize.rs`, the **db path resolution**
in `library_index.rs` (only that function, since B1 owns the queries), and a Settings card.

## 1. Auto-move to the collection destination
- Setting `collectionRoot` (folder) + `organizePattern` (default
  `{genre}/{artist} - {title}.{ext}`, tokens: genre, album, albumartist, artist,
  title, year, bpm, key, trackid) + `autoMoveOnSave` (default off).
- Action "Move to collection" for the selection: preview table (from → to,
  conflicts), then move. Same-volume = rename, cross-volume = copy + verify size +
  delete source. Never overwrite; on conflict add ` (2)` **only if** the target is a
  different file (reuse the canonicalize check from `rename_file_blocking`).
- Update the library index row + session paths after the move. Undo via history.
- Warn in the preview: moving files breaks Rekordbox/Mixxx paths. Point to C2 sync
  (later) and Rekordbox's "Relocate". Write the old→new path map to a CSV in the app
  data dir so C2 can apply it later.
- With `autoMoveOnSave` on, files saved (tag write) outside `collectionRoot` get moved after save.

## 2. Library file the owner can back up
Owner: "create yourself a file of the library so it could be saved at a certain
location so it can be backed up."
- Setting `libraryDbPath`, defaulting to the current app-data location. Changing it:
  checkpoint WAL, copy the sqlite to the new path, verify (open + `PRAGMA
  integrity_check`), switch, keep the old one as `.bak`.
- "Export library snapshot" button: writes `library-YYYYMMDD-HHMM.sqlite` (via
  `VACUUM INTO`) plus a human-readable `library.json` (tracks + tags + Track IDs +
  playlists if present) into a chosen folder. Optional `snapshotOnExit`, keeping the last N.
- "Restore from snapshot" with a confirmation.
- Mention in the notes that OneDrive/Dropbox folders are fine for snapshots but the
  *live* db should not sit in a syncing folder (sqlite + sync clients corrupt each other),
  which is why snapshots exist.

## Done when
- Tests: pattern rendering (illegal Windows chars, long paths), cross-volume move,
  db relocation round-trip.
- `plans/v0.19/notes/B4.md`.

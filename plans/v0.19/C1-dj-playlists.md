# C1 — Rekordbox & Mixxx playlists as tabs, manage them, smart playlists, genre → smart playlist

Wave 3, after C0. Branch `feat/C1`. Size L. If it runs long, split at the "Part B" line
into two sessions (commit Part A first).

Read `CLAUDE.md`, then **`plans/v0.19/notes/C0-findings.md`** (the spike). Follow its
read/write recommendation. Don't re-research.

New files you own: `src-tauri/src/commands/dj_playlists.rs` (+ `rekordbox_db.rs`,
`mixxx_db.rs` if it splits cleanly), `src/pages/PlaylistsPage.tsx`, `src/lib/smartRules.ts`.
Sidebar nav entry in `Sidebar.tsx` + route in `App.tsx` (one-line additions).

## Safety (non-negotiable)
- Before any write: detect if Rekordbox / Mixxx is running (process check) and refuse
  with a clear message; make a timestamped backup copy of the db; write in one transaction.
- First version can ship **read-only + write-to-MTC-only** if C0 said writing is risky.
  Then "Push to Rekordbox" generates rekordbox.xml for import instead.

## Part A — browse & copy
- Playlists page with tabs: **Rekordbox** | **Mixxx** | **Music Tag Cleaner** (own
  playlists stored in the library index sqlite).
- Tree (folders → playlists → smart playlists, with distinct icons), track list with
  the usual columns, virtualized.
- "Load as session" (reuses session tabs), "Copy to…" (MTC / Rekordbox / Mixxx),
  "Duplicate", "Rename", "New playlist", "New folder", "Delete" (with confirm),
  add/remove/reorder tracks (buttons or keyboard, no HTML5 drag).
- Track mapping by path, then Track ID (see C0). Show unmatched tracks as a count with a list.

## Part B — smart playlists
- `smartRules.ts`: one rule model `{field, op, value}` + all/any, fields: genre,
  album, artist, bpm range, key (Camelot-aware "compatible keys"), rating, year,
  language, date added, comment contains. Evaluate locally over the library index (tests!).
- Editor UI for rules, with live preview count.
- Read Rekordbox smart lists → convert to the rule model (show "unsupported rule"
  where it can't). Write back as a Rekordbox smart list if C0 allows. Otherwise export
  as a static playlist and say so.
- Mixxx: no native smart crates (per C0?) → materialize as static crates, refreshed on sync (C2).
- **Genre → smart playlists**: one action "Create smart playlists from genres" with
  checkboxes per genre (and albums / languages), target Rekordbox / Mixxx / both,
  inside a chosen folder (default `MTC Genres`). Idempotent: re-running updates instead of duplicating.

## Done when
- Tests: rule evaluation, Rekordbox smart-list XML ↔ rule round-trip on C0's real
  examples, path normalization, idempotent genre export.
- Writes tested only against **copies** of the real dbs, and the notes say so.
- `plans/v0.19/notes/C1.md`.

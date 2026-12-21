# C2 — Rekordbox ⇄ Mixxx sync

Wave 3, **after C1 is merged**. Branch `feat/C2`. Size M. Settings version reserved: **21**.
Read `CLAUDE.md`, `plans/v0.19/notes/C0-findings.md`, `plans/v0.19/notes/C1.md`.
Build on C1's `dj_playlists.rs` readers/writers. Don't add a second db layer.
Note: `C:\Users\sopas\Documents\claude\ddj1000-mixxx` is the owner's Mixxx controller
mapping project. It has context on their Mixxx setup, but don't change it.

New file you own: `src-tauri/src/commands/dj_sync.rs`, a "DJ Sync" card in Settings
(or a tab on the Playlists page; pick one and say why).

## What syncs
Per item toggle, per direction (Rekordbox → Mixxx, Mixxx → Rekordbox, or both):
- playlists + folders (as Mixxx playlists, or crates, per a setting), smart playlists
  materialized (C1),
- track metadata Mixxx keeps in its db: BPM, key, rating, played count, comment, color.
  **Not** beatgrids/cues in v1 (formats differ). List that as future work, mentioning
  the existing `rekordbox_import.rs` cue import.
- path remaps from B4's old→new CSV (moved files).

## How
- Snapshot-based diff: store the last synced state per side in MTC's sqlite. Then
  compute adds/removes/changes per side → a **preview** (counts + expandable list)
  → apply. Conflict (both sides changed the same playlist since last sync): show both, user picks.
- Same safety as C1 (apps closed, backup, single transaction).
- Trigger: manual "Sync now", plus optional "sync on app start" (settings v21).
  No background daemon.

## Done when
- Tests: diff engine (add/remove/reorder/rename/conflict), idempotency (sync twice = no-op).
- Dry-run against copies of the real dbs, with counts in `plans/v0.19/notes/C2.md`.

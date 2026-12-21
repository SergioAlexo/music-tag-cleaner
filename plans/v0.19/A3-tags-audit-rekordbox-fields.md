# A3 — Tag/column audit + BPM, Key, Rating from Rekordbox

Wave 1. Branch `feat/A3`. Size M. Read `CLAUDE.md` first (especially the tag-write rules).
Settings version reserved for you: **16** (only if you change settings shape).

Files you own: `src-tauri/src/commands/files.rs` (read path + tests),
`src-tauri/src/commands/rekordbox_import.rs`, `src-tauri/src/models.rs`,
`src/types.ts`, column definitions in `src/components/TrackTable.tsx`.

## 1. Audit: every tag reads, writes and shows exactly once
Owner: "really check that all tags really work, show all the columns and don't
duplicate anything."
- Build a fixture matrix test: MP3 (ID3v2.3 + v2.4), FLAC, M4A/AAC, AIFF, WAV (ID3
  chunk), OGG. For each curated `TagData` field: write → re-read → equal, and
  companion frames (GEOB/PRIV/POPM) survive. Generate fixtures in the test (tiny
  silent files) or reuse existing ones in the repo.
- Check that every curated field has a column, and that the "All Tags"/raw view
  never repeats a curated field under its raw name (ROADMAP item 3 fixed this once,
  so look for regressions, and for new fields added since, like Track ID, rating, BPM, key).
- Check the same frame isn't mapped to two curated fields (e.g. TBPM vs a raw BPM,
  TKEY vs `INITIALKEY`, comment language variants `COMM:eng` vs `COMM:XXX`).
- Fix what's broken and list every finding in the notes, including "checked, OK".

## 2. BPM and Key
`rekordbox_import.rs` already reads `AverageBpm` and `Tonality` from rekordbox.xml.
- Show **BPM** and **Key** columns in the table. Source priority: file tag
  (TBPM/TKEY) → Rekordbox value. Show a small marker when the value came from
  Rekordbox and differs from the tag (or the tag is empty).
- Key display option: as stored, Camelot (8A), or Open Key (3m). Add one setting
  (`keyNotation`) → settings v16. Put the conversion table in `src/lib/keys.ts` with tests.
- Action "Write Rekordbox BPM/Key into tags" for the selection, previewed and
  undoable like other bulk writes. BPM is written as an integer for TBPM unless the
  format allows decimals; note the choice.

## 3. Rating from Rekordbox (still broken)
- rekordbox.xml `TRACK` has `Rating="0|51|102|153|204|255"` → 0–5 stars. Parse it
  (it currently isn't, per a grep of `rekordbox_import.rs`).
- POPM ratings: different apps write POPM under different emails (e.g.
  `Windows Media Player 9 Series`, Traktor's). Check which ones the owner's files
  actually contain, and whether Rekordbox writes POPM at all (it usually keeps
  ratings only in its own db). Rating source priority: Rekordbox XML → POPM → none.
  Display in the existing Stars column.
- Add the same "write into tags" path (POPM) as BPM/Key.
- If the owner's library uses Rekordbox 6/7 with no fresh XML export, say so in the
  notes; reading `master.db` directly is the C0 spike's job, not yours.

## Done when
- `cargo test`, `npm test`, `npm run build` green.
- `plans/v0.19/notes/A3.md` with the audit table (field × format × read/write/column/dup).

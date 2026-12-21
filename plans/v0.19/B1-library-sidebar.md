# B1 — Library sidebar: Albums, "No genre", search & add, Refresh

Wave 2 (after wave 1 merged). Branch `feat/B1`. Size M. Read `CLAUDE.md` first.
Settings version reserved: **17**.

Files you own: `src/components/LibrarySidebar.tsx`, `src/hooks/useLibraryIndex.ts`,
`src/hooks/useGenreLoad.ts`, `src-tauri/src/commands/library_index.rs` (queries +
schema). **Coordinate with B4:** B4 only changes *where* the sqlite file lives
(path resolution function). Don't touch that function, and B4 won't touch your queries.

Read ROADMAP item 62 first (`grep -n "^### 62" ROADMAP.md`). Genres in the sidebar
come from the index, clicking loads a batch, New tab / Replace / Filter dialog,
count/A–Z sort. Everything below reuses that exact pattern; don't build a second one.

## Tasks
1. **Albums** work exactly like Genres: list from the index (album + album artist,
   so two "Greatest Hits" don't merge), counts, sort toggle, click to load, rename
   album → retags every indexed track via `retag_field` (same flow as genre rename).
   Generalize the genre code into a "facet" (`genre | album | language`) instead of
   copying it. `language` is for B3 later. Just make the facet list extensible.
2. **"No genre" node** at the top of Genres (and "No album" for Albums): tracks
   whose field is empty. Clicking loads them like any genre.
3. **Search the library and add to the session.** A search box in the sidebar using
   `src/lib/trackSearch.ts` (the one search implementation) over the indexed
   tracks. Virtualized results (4000+ tracks). Each result has an "Add" button,
   with multi-select + "Add N". Adds to the current session/tab without replacing
   it. Buttons, **no drag** (see CLAUDE.md).
4. **Refresh button** that re-runs the incremental index scan for the configured
   roots (mtime+size, so it's cheap), then updates sidebar counts. It also picks up
   files added during the session. Show progress + "N new, M changed, K removed".
   Optionally a file watcher (`notify` crate) behind a setting `libraryAutoRefresh`
   (default off) → settings v17.

5. **Follow-ups left by A3** (read `plans/v0.19/notes/A3.md` → "Deviations"):
   - the library index doesn't store the file's own BPM/Key tags, so index-only
     rows show Rekordbox values only. Add them to the index (bump the index's own
     schema/algo version so rows re-read), and
   - `trackSearch.ts` doesn't search BPM or Key. Add both (e.g. `128`, `8A`, and
     in the active `keyNotation`), with tests.

## Done when
- Tests for the facet query/grouping (Rust) and any TS grouping logic.
- `cargo test`, `npm test`, `npm run build` green.
- `plans/v0.19/notes/B1.md` with click-through steps for the owner.

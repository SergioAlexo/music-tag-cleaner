# v0.19+ feature batch — multi-agent plan (Sonnet)

This batch is split into **12 small Sonnet briefs** in 4 waves so that no single
agent session gets huge, and two agents running at the same time never edit the
same files. Each brief in this folder stands alone: an agent reads `CLAUDE.md` and
**its own brief only**, not this overview and not the other briefs.

## How to run it (cheap on usage limits)

1. Run **at most 2–3 agents at a time**, and only from the same wave. Waves are
   ordered by dependency and by file overlap.
2. Give every agent its **own git worktree/branch** (`feat/<brief-id>`), cut from
   `master` *after* the previous wave was merged.
3. Paste this prompt (replace the file name):
   > Read `CLAUDE.md`, then `plans/v0.19/<BRIEF>.md`, and implement it. Don't read
   > ROADMAP.md whole or explore outside the files the brief lists unless it's
   > blocked. Commit on your branch when done, and finish with the report the
   > brief asks for.
4. Spike briefs (`*-SPIKE`) are **read-only research** and write a findings file.
   They are cheap and run before the expensive build brief they unblock.
5. After each wave: merge branches in the listed order, run `npm test`,
   `npm run build`, `cargo test`, then one `npm run tauri dev` click-through by
   hand. (The app can't run in a plain browser, so agents can't click-test.)

## Shared rules every brief repeats (here for the merger)

- **Settings version numbers are pre-assigned** to avoid merge conflicts. Current
  is `15`. Only the brief that owns a number bumps `CURRENT_SETTINGS_VERSION` and
  adds a migration step: A3=16, B1=17, B2=18, B3=19, B4=20, C2=21, D2=22. If a
  brief turns out not to need settings, it leaves the number unused (gaps are OK,
  but check that the migration chain tolerates a skipped number; if not, the
  merger renumbers).
- **ROADMAP:** agents don't edit `ROADMAP.md`. Each writes
  `plans/v0.19/notes/<BRIEF>.md` (what / why / how verified). The merger folds
  those into ROADMAP sections later, so there are no conflicts.
- **No version bump / tag / release** by agents.
- Tests: add vitest/cargo tests for any pure logic (matchers, parsers, classifiers).

## Waves

| Wave | Brief | Size | Main files (owned exclusively during the wave) |
|---|---|---|---|
| **1** | `A1-duplicates-ui.md` — fixed-width waveform, art, copy Track ID, right-click Show in Library, Keep/Remove only | S | `DuplicatesPage.tsx`, `Waveform.tsx` |
| 1 | `A2-waveforms-and-dup-recall.md` — every waveform gets generated; catch radio/extended/missed dupes | M | `duplicates.rs`, `src/lib/duplicates.ts` |
| 1 | `A3-tags-audit-rekordbox-fields.md` — tag/column audit, BPM + Key + Rating from Rekordbox | M | `files.rs` (read path), `rekordbox_import.rs`, `TrackTable.tsx` columns, `types.ts` |
| **2** | `B1-library-sidebar.md` — Albums like Genres, "No genre" node, search + add to session, Refresh | M | `LibrarySidebar.tsx`, `library_index.rs`, `useLibraryIndex.ts`, `useGenreLoad.ts` |
| 2 | `B2-artwork.md` — MusicBrainz/Cover Art Archive fetch + promo-logo (DJcity etc.) detector | M | new `commands/artwork.rs`, new `ArtworkDialog.tsx` |
| 2 | `B3-lyrics-language.md` — LRCLIB lyrics (synced) + Language field & detection | M | new `commands/lyrics.rs`, new `lib/language.ts` |
| 2 | `B4-auto-move-library-file.md` — auto-move to collection folder; library file at a chosen, backed-up location | S | `files.rs` (move fn only), `library_index.rs` (db path only — coordinate with B1, see brief) |
| **3** | `C0-SPIKE-rekordbox-mixxx-db.md` — read-only research: Rekordbox master.db / XML playlists + smart lists, Mixxx db | S | none (writes findings) |
| 3 | `C1-dj-playlists.md` — Rekordbox & Mixxx playlist tabs, copy/create/manage, smart playlists, genre→smart playlist | L | new `commands/dj_playlists.rs`, new `PlaylistsPage.tsx` |
| 3 | `C2-rekordbox-mixxx-sync.md` — one-way/two-way sync setup | M | new `commands/dj_sync.rs`, Settings card (runs **after** C1 merges) |
| **4** | `D1-mcp-bridge.md` — action registry + local control API + MCP server | L | new `src-tauri/src/bridge/`, new `mcp/` crate, `src/lib/actions.ts` |
| 4 | `D2-plugins-themes-store.md` — plugin SDK, runtime buttons, themes, store view (runs **after** D1 merges) | L | new `src/plugins/`, `PluginsPage.tsx`, `styles.css` tokens |

Merge order: A3 → A2 → A1 · B1 → B4 → B2 → B3 · C1 → C2 · D1 → D2.

## Answer to "suggest better ways of specifying languages"

Built in **B3**. Recommendation:
- Store it in the real **Language tag** (ID3 `TLAN`, Vorbis/MP4 `LANGUAGE`), as an
  ISO 639‑2 code (`spa`, `fra`, `por`…) and show it as a friendly name column with a
  flag-less chip ("Spanish"). Rekordbox doesn't show TLAN, so offer an optional
  "also append to Comment as `#lang-es`", which is searchable in Rekordbox/Serato/Traktor
  (same reasoning as the Comment-for-Serato rule in CLAUDE.md).
- **Auto-detect** from lyrics (B3 fetches them) with `whatlang` (Rust, offline),
  falling back to title + artist, and fall back to AI-Clean only when confidence is
  low. Always a *suggestion* in the preview table, never a silent write.
- **Languages node in the library sidebar** (same pattern as Genres/Albums), so
  "load all French tracks" is one click, and C1 can turn it into a smart playlist.
- Instrumentals get `zxx` ("no linguistic content"), so they don't pollute language lists.

## Out of scope / needs the owner

- Paid store, signing/verifying third-party plugins, and accounts (that's v1.0).
- Writing into Rekordbox's `master.db` is decided by the C0 spike; if it's too
  risky, C1 writes via rekordbox.xml import + Mixxx db only.

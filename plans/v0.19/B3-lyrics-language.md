# B3 — Lyrics (synced, for karaoke visuals) + Language field

Wave 2. Branch `feat/B3`. Size M. Read `CLAUDE.md` first. Settings version reserved: **19**.

New files you own: `src-tauri/src/commands/lyrics.rs`, `src/lib/language.ts`,
`src/components/LyricsPanel.tsx`. You may add a Language column definition to
`TrackTable.tsx` (small, isolated change) and the `language` facet to B1's facet list
(B1 is merged before you, so check the facet list is extensible).

## 1. Lyrics
- Source: **LRCLIB** (`https://lrclib.net/api/get?artist_name=&track_name=&album_name=&duration=`,
  then `/api/search` as fallback). Free, no key, returns `syncedLyrics` (LRC) and
  `plainLyrics`. Send a `User-Agent`. Cache results, including "not found", in sqlite
  so bulk runs don't re-hit.
- Storage (setting `lyricsStorage`, settings v19):
  - **sidecar `.lrc`** next to the audio file (default, since it's what visual/karaoke
    tools like Resolume plugins, VirtualDJ and Mixxx skins can read), and/or
  - embedded: `USLT` (plain) for ID3, `LYRICS` for Vorbis/MP4. Synced `SYLT` is
    optional and only if lofty 0.22 can write it without `Tag::new` (CLAUDE.md rule).
- Bulk "Fetch lyrics" for the selection with progress, and an "Instrumental" result
  when LRCLIB says `instrumental: true`.
- `LyricsPanel`: shows synced lyrics with the current line highlighted during prelisten
  (hook into `AudioPreview`'s current time). This is the seed of the owner's
  "DJ + karaoke live visuals" idea.
- **Out of scope but plan it**: in the notes, sketch a "Lyrics output" window (second
  Tauri window, fullscreen on a projector, big text with themes) and how it would
  follow the deck playing in Rekordbox/Mixxx (Mixxx: its now-playing/ OSC or controller
  script; Rekordbox: no API, needs audio fingerprint or manual cue). Don't build it.

## 2. Language
Read the "Answer to languages" section in `plans/v0.19/00-OVERVIEW.md` (that one
section only). Implement:
- `language` curated field ↔ `TLAN` / `LANGUAGE`, ISO 639-2 codes, a friendly-name
  column, and an editor (Combobox of common languages, type-ahead).
- Detection with `whatlang` (Rust, offline) on lyrics → else title+artist (low
  confidence) → optional AI-Clean prompt for low-confidence. Shown as suggestions in
  the preview table, never written silently. `zxx` for instrumentals.
- Optional "append `#lang-xx` to Comment" toggle (Rekordbox can't see TLAN).
- `language` facet in the sidebar.

## Done when
- Tests: LRC parser, language code mapping, detection thresholds.
- `#[ignore]` live LRCLIB test.
- `plans/v0.19/notes/B3.md`, incl. hit rate of lyrics on ~100 real library tracks.

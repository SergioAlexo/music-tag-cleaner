# B2 — Proper artwork from MusicBrainz + detect DJ-pool promo art

Wave 2. Branch `feat/B2`. Size M. Read `CLAUDE.md` first. Settings version reserved: **18**.

New files you own: `src-tauri/src/commands/artwork.rs`, `src/components/ArtworkDialog.tsx`,
`src/lib/artworkMatch.ts`. Register commands in `commands/mod.rs`/`main.rs`
(one-line additions; other wave-2 agents add lines there too, so expect a trivial merge).
Reuse the existing cover write + `recompress_cover()` in `files.rs`. Don't reimplement them.

## 1. Fetch real artwork
- Lookup chain (each step only if the previous found nothing good):
  1. **MusicBrainz** search `recording` by artist + title (+ duration ±5s), pick
     releases, then **Cover Art Archive** `https://coverartarchive.org/release/<mbid>/front-1200`.
     MusicBrainz rules: a real `User-Agent` (`MusicTagCleaner/<ver> ( <repo url> )`),
     **max 1 request/second** (global rate limiter), cache responses in sqlite.
  2. **iTunes Search API** (`itunes.apple.com/search?entity=song`), swap `100x100` → `1200x1200`.
  3. **Deezer** search API (`cover_xl`).
- Prefer the *single/EP* release for a single, the album otherwise. Avoid
  compilations ("Now That's What I Call…", DJ-pool "Vol. 23") unless nothing else.
- UI: "Find artwork" in the track context menu and as a bulk action. The dialog
  shows current art next to up to ~6 candidates (source, size, release name). User
  picks one, or "auto-pick best" for bulk with a confidence threshold. Write via the
  existing undoable cover path, honoring `artworkMaxDim`/`artworkJpegQuality`.

## 2. Detect junk / promo artwork (DJcity etc.)
Goal: flag embedded art that's just a DJ-pool logo or a generic placeholder, so the owner
can remove or replace it.
- **Perceptual hash** (dHash or pHash, 64-bit; `image_hasher` crate or a small own
  impl) of every embedded cover, stored in the library index or a side table.
- **Cluster**: the same hash (Hamming ≤ 6) on many tracks from *different*
  artists/albums = almost certainly a promo/logo image. Show clusters sorted by size,
  with thumbnail, count and sample tracks.
- Owner marks a cluster "Junk art" → saved to a **blocklist** (hashes in settings or
  sqlite, settings v18 if in settings). Future scans auto-flag matches.
- Ship a starter heuristic, not a hardcoded list: tiny images (<300px), near-solid
  color, or text-only logos (very low color count) get a "suspicious" score.
- Bulk actions on flagged tracks: **Remove art** or **Find real artwork** (part 1).

## Done when
- Unit tests: hash stability (re-encoded JPEG of the same image stays within threshold),
  clustering, rate limiter, candidate ranking (`artworkMatch.ts`).
- One `#[ignore]` live test hitting MusicBrainz for a known track.
- `plans/v0.19/notes/B2.md` including the largest junk clusters found in the owner's library.

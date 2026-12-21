# C0 — SPIKE: how to read/write Rekordbox & Mixxx playlists (read-only research)

Wave 3, first. Branch `spike/C0`. Size S. **Write no app code.** Output is one file:
`plans/v0.19/notes/C0-findings.md`. Keep it short and factual; C1 and C2 build from it.

Read `CLAUDE.md`, then `src-tauri/src/commands/rekordbox_import.rs` and
`src/lib/rekordboxExport.ts` (what exists already: XML read, and .m3u8 export for Mixxx).

**Never open the owner's live databases for writing.** Copy them to the scratch dir first.

## Questions to answer (with evidence: file, table, row counts, sample rows)

### Rekordbox (6/7)
1. Where is `master.db` on this machine (`%APPDATA%\Pioneer\rekordbox\master.db`)? Version?
2. It's SQLCipher-encrypted. Confirm it opens with the publicly known key (as used by
   the open-source `pyrekordbox` project) via `rusqlite` + `bundled-sqlcipher`, on a **copy**.
3. Tables for playlists: `djmdPlaylist` (tree via `ParentID`, `Attribute` = folder /
   playlist / smart), `djmdSongPlaylist`, and the **smart list** definition column
   (`SmartList` XML). Document the smart-list XML format with 2–3 real examples
   (genre is X, BPM between, rating ≥, key in).
4. Where BPM (`BPM` ×100?), key (`djmdKey`), rating, genre, album live in `djmdContent`.
5. Write safety: what does pyrekordbox do to write (USN counters, `djmdProperty`,
   `rb_local_usn`, `agentRegistry`)? Does Rekordbox overwrite/corrupt if it's running?
   Verdict: **is writing master.db acceptable** (with Rekordbox closed + auto backup),
   or must writes go through **rekordbox.xml import** only? Note: XML import can't
   create smart playlists. Confirm that.
6. Does the XML export include smart playlists (as static lists)?

### Mixxx
7. `mixxxdb.sqlite` location (`%LOCALAPPDATA%\Mixxx\mixxxdb.sqlite`), schema for
   `library`, `track_locations`, `Playlists`, `PlaylistTracks`, `crates`, `crate_tracks`.
8. Does the installed Mixxx version (see `C:\Users\sopas\Documents\claude\mixxx`
   checkout / installed exe) have smart crates/smart playlists? If not, propose how to
   emulate them (regenerate static crates on sync).
9. Is writing while Mixxx is closed safe? Any caches to invalidate?

### Mapping
10. Track identity across both: path match, normalized path (drive letters, `file://localhost/`
    URL-encoding in Rekordbox XML), and **Track ID** (`TXXX:TRACKID`) as the stable key.

## Recommendation section
End with: the read approach, the write approach per app, the risks, and a list of
Rust crates to add. C1/C2 will follow it.

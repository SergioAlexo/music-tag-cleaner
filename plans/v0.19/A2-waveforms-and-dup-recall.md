# A2 — Waveforms always generate + duplicate recall (radio vs extended etc.)

Wave 1. Branch `feat/A2`. Size M. Read `CLAUDE.md` first.

Files you own: `src-tauri/src/commands/duplicates.rs`, `src/lib/duplicates.ts`
(+ their tests). Don't edit `DuplicatesPage.tsx` or `Waveform.tsx` (A1 owns them).
If you must change a command signature they call, keep the old one working.
No settings change.

**Warning from history:** ROADMAP's backlog says two earlier fixes to duplicate
*classification* each broke a different real case. So step 0 is mandatory.

## 0. Build a regression fixture first
Grep `ROADMAP.md` for "duplicate" sections (`grep -n "^### " ROADMAP.md`, then read
only those). Write down every case they mention as a test in `duplicates.rs` /
`duplicates.test.ts` *before* changing logic. All existing tests must stay green.

## 1. Every waveform gets generated
Symptom: some tracks never get a waveform, so they can't be scrubbed.
- Find `get_or_compute_waveform` and its caller. Reproduce on real files: run it
  over the owner's library folder from a small `#[test] #[ignore]` or a debug CLI
  path, and log which files return empty/err and *why* (decoder error per
  format? zero-length decode? VBR MP3 without Xing header? m4a/ALAC? files with
  huge ID3 art? timeouts? a cached `waveform_peaks` row that is empty or stale and
  never recomputed?).
- Fix the root causes. Required regardless of cause:
  - an empty/NULL cached peaks value is treated as a cache miss, not "done";
  - decode errors mid-stream keep the peaks decoded so far (partial waveform beats none);
  - if symphonia can't decode a format and FFmpeg is installed (`commands/ffmpeg.rs`),
    fall back to `ffmpeg -i f -ac 1 -ar 8000 -f s16le -` for peaks;
  - the command returns a typed error the UI can show, never silently empty.
- If the algorithm output changes, bump the `algo_version` stamp so stale cache rows recompute.

## 2. Catch the duplicates it misses
Owner says: "quite a few" duplicates weren't found, including **radio vs extended
versions** of the same song.
- Radio edit / extended mix / original mix / clean / dirty / intro / acapella /
  instrumental of the same song should be grouped as **`alternate`** (already the
  intended kind, see `duplicates.rs:36`). They should not be ignored.
- Likely gaps to check (verify each with a test before fixing):
  - title normalization: strip/normalize version tags in `()`/`[]`/` - ` suffixes,
    `feat.`/`ft.`/`x`/`&` artist joins, accents, "The ", punctuation, DJ-pool
    prefixes/suffixes (`(DJcity Intro)`, `[Clean]`, `- Dirty`, `(Extended Mix)`);
  - duration gating: extended vs radio differ by 1–3 min. A duration tolerance
    that's right for true duplicates must not be applied to alternates;
  - fingerprint-only matching fails across edits, so alternates must be found by
    normalized artist+title, then *confirmed* with partial fingerprint overlap where possible;
  - files with missing tags: fall back to parsing the filename.
- Run the scan on the owner's real library (ask for/locate the path in settings) and
  count before/after groups. Put a few anonymized examples of newly found groups in the notes.
- Never auto-suggest removal for `alternate` groups (existing rule).

## Done when
- `cargo test` + `npm test` green, new tests for every case you fixed.
- `plans/v0.19/notes/A2.md`: root causes found for missing waveforms (with counts),
  recall before/after, any case you deliberately left alone and why.

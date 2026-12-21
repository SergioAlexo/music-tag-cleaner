# A1 — Duplicates page UI polish

Wave 1. Branch `feat/A1`. Size S. Read `CLAUDE.md` first. **UI only.** Do not touch
detection (`duplicates.rs`, `src/lib/duplicates.ts`). Another agent (A2) owns those
files during this wave. If waveforms come back empty, that's A2's job. Just make sure
the UI handles "no peaks" well (see 4).

Files you own: `src/pages/DuplicatesPage.tsx`, `src/components/Waveform.tsx`.
You may *read* `TrackContextMenu.tsx`, `AudioPreview.tsx`, `App.tsx`, `useCovers.ts`.
No settings change (no version bump).

## Tasks

1. **Waveform never resizes when playback starts.** Today the elapsed-time label
   appears to the left of the waveform when a row starts playing, which shrinks
   the waveform. Reserve a fixed-width time slot (e.g. `w-[4.5ch]` + `tabular-nums`)
   that is always rendered (empty or `0:00` when idle). Do the same for any
   right-side duration label. Check the play/stop button also has a fixed slot.
2. **Artwork on the left** of each row: a small square (≈36px) cover thumbnail
   using the existing thumbnail path (`read_cover_thumbnail` via `useCovers`, NOT
   full-res). Show a neutral placeholder when there's no art. Lazy, so hundreds of
   rows don't fire at once (reuse the hover/visibility pattern already used in the
   table if it's simple, otherwise IntersectionObserver).
3. **Remove Skip.** Rows get only **Keep** and **Remove**. Keep the existing safety
   property: after a scan, *nothing* is marked Remove until the user chooses. So the
   row state becomes `"keep" | "remove" | undefined` (undecided). Undecided rows are
   untouched by "Remove N to Recycle Bin". The suggestion hint stays as it is.
   Clicking the active button again un-sets it (back to undecided).
4. **Waveform with no data stays seekable.** If peaks are missing or empty, render a
   flat placeholder bar that still accepts `onSeek` (seek by fraction of duration),
   so rewinding works even when peak generation failed. Show a tiny "regenerate"
   icon button that re-requests the waveform (call the same command the component
   already uses, but bypass any in-memory "failed" cache).
5. **Copy Track ID in one click.** Show the Track ID (`TagData.trackId`) as a small
   monospace chip; clicking copies it to the clipboard (`navigator.clipboard.writeText`)
   and calls `notify("Copied Track ID", ...)` silently or as a toast, matching how
   other copy actions do it. Hide the chip when there's no ID.
6. **Right-click → "Show in Library".** Add a context menu on the row (reuse
   `TrackContextMenu` if it can take extra items, otherwise a minimal menu with:
   Show in Library, Reveal in Explorer, Copy path, Copy Track ID). "Show in Library"
   navigates to the Library page and selects/scrolls to that file. Find how
   App.tsx routes pages. If there's no "focus this path" mechanism, add a small
   one (an app-level `focusPath` state or event) and keep it minimal.

## Done when
- `npm run build` and `npm test` pass.
- Write `plans/v0.19/notes/A1.md`: what changed, and what still needs a
  `tauri dev` click-through (list the exact clicks to check).
- One commit (or two if 6 grew), message ending with the repo's co-author line if present.

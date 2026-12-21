# Duplicates page: waveform player + "Skip by default, show the suggestion"

Written for an implementer (Sonnet). The investigation is already done, and the file and line
references below are verified. Read `CLAUDE.md` first. **The duplicate detection
itself works well: do not touch `scan_duplicates`, `duplicates.rs`, or
`suggestKeeper()`'s ranking.** This is UI-only, all in
`src/pages/DuplicatesPage.tsx`, plus one small optional prop on `Waveform`.

The app can't run in a plain browser (every Tauri `invoke` throws), so real UI
checks need `npm run tauri dev`. Say so in the report instead of claiming the UI
was verified.

Two commits, in order.

---

## Current state (verified)

- `src/pages/DuplicatesPage.tsx` renders each group as a `Card` and each file as
  a row with a filename button, then Keep / Remove / Skip buttons, then
  `<Waveform path={p} height={22} />`. The waveform is passive: no `onSeek`, no
  playback.
- `scan()` (≈ lines 100–110) **pre-selects** states. For `kind === "duplicate"`
  groups, the `suggestKeeper()` winner gets `keep` and every other row gets
  `remove`. For `"alternate"` groups, every row gets `skip`. So today a user can hit
  "Remove N to Recycle Bin" right after a scan and delete files they never
  reviewed.
- `src/components/Waveform.tsx` already supports a needle drop: an `onSeek(fraction)`
  prop (pointer-capture press and drag) and a `progress` prop (0–1 playhead).
  Genre Mode in `TrackTable.tsx` (≈ line 2213) uses exactly this, so reuse it
  and don't write a new waveform.
- `src/components/AudioPreview.tsx` exports `takeOverPlayback(stop)`,
  `releasePlayback(stop)`, `stopAllPlayback()` and `formatDuration()`. That's the
  app-wide "only one thing plays at a time" contract, and the new player must
  join it.

---

## 1. Click-to-play waveform + Play/Stop per row

### Behaviour
- **Clicking anywhere on a row's waveform** starts playback of that file from
  that position. Dragging scrubs (Waveform already handles the drag).
- Each row gets a **Play/Stop button** (lucide `Play` / `Square`) at the left of
  the waveform line. Play starts from the last position, or 0. Stop pauses and
  resets the playhead to 0 (it's "stop", not "pause").
- A **playhead** (`progress` prop) is drawn only on the row that's playing, with
  elapsed / total time (`formatDuration`) to the right of the waveform in
  `font-mono text-[11px] text-muted-foreground`.
- Only one file plays at a time. Clicking another row's waveform or Play
  switches to that file at the clicked position, which makes A/B comparing
  two duplicates fast. That's the whole point of this feature.
- Starting playback here stops anything else playing in the app, and vice versa
  (`takeOverPlayback`).

### Implementation
- **One shared `<audio>` element for the whole page**, not one per row (groups
  can hold hundreds of rows). Put it in `DuplicatesPage` with:
  - `const audioRef = useRef<HTMLAudioElement>(null)`
  - `const [playingPath, setPlayingPath] = useState<string | null>(null)`
  - `const [time, setTime] = useState(0)` and `const [dur, setDur] = useState(0)`
- `playAt(path, fraction?)`:
  1. If `audioRef.current.src` isn't `convertFileSrc(path)`, set it and reset
     `time`/`dur`.
  2. Duration for the seek target: prefer `fileByPath[path]?.durationSecs`
     (already known, so there's no wait for metadata), falling back to `el.duration`.
     If a fraction is given, set `el.currentTime = fraction * duration`. Setting it
     before metadata loads is fine, because the webview queues it (same note as in
     `AudioPreview.seek`).
  3. `takeOverPlayback(stopPlayback)`, then `el.play()`, then `setPlayingPath(path)`.
- `stopPlayback()`: `el.pause()`, `el.currentTime = 0`, `setPlayingPath(null)`,
  `setTime(0)`. Make it a **stable reference** (`useCallback` with `[]`, or keep it in
  a ref) because `takeOverPlayback` compares function identity.
- Audio events: `onTimeUpdate` → `setTime`, `onLoadedMetadata` → `setDur`,
  `onEnded` → `stopPlayback()`.
- Waveform per row:
  `onSeek={(f) => playAt(p, f)}` and
  `progress={playingPath === p && duration ? time / duration : undefined}`.
- **Cleanup** (`useEffect` return on unmount): pause, `removeAttribute("src")`,
  `releasePlayback(stopPlayback)`.
- **Before delete**: in `runDelete`, if `playingPath` is in `toRemove`, call
  `stopPlayback()` and `el.removeAttribute("src"); el.load()` *before*
  `onDelete`, so the webview isn't holding a handle to a file being recycled.
  App.tsx ≈ line 1240 does the same for Genre Mode, for the same reason. Also do this
  on re-scan.
- Keyboard (nice to have): Space toggles play/stop for the row that last
  played, but only when focus isn't in an input or button.
- Bump the waveform height from 22 to ~32 so it's a comfortable click target.
- The filename button still calls `onInspect`, so don't make the whole row play.

### Don'ts
- Don't use `<AudioPreview>` per row. It has its own `<audio>` and a range
  slider, which duplicates the waveform and costs one element per row.
- Don't add a drag gesture beyond what `Waveform` already does (see the
  ROADMAP item 51 note about webview native drags).

---

## 2. Default every row to Skip, and show the app's suggestion as a faint hint

### Behaviour
- After a scan, **every row's state is `skip`**, in both duplicate and alternate
  groups. Nothing is marked for removal until the user clicks something, so the
  footer reads "0 files marked for removal".
- The app's suggestion is still computed (`suggestKeeper` plus the "everything else
  is removable" rule for `duplicate` groups) and shown as a **ghost highlight**
  on the button the app *would* pick:
  - suggested **Keep** → the Keep button gets a faint green tint:
    `border-emerald-500/40 bg-emerald-500/10 text-emerald-600/70`
    (`dark:text-emerald-400/70`)
  - suggested **Remove** → the Remove button gets a faint red tint:
    `border-destructive/40 bg-destructive/10 text-destructive/70`
  - Skip stays the solid, selected button (current `bg-primary` style).
- Once the user picks a state, the solid style wins as it does today. If the pick
  matches the suggestion, the button turns solid. If it doesn't, the ghost tint
  stays visible on the suggested button, so they can always see what the app
  thought.
- Selected **Keep** should become solid green (`bg-emerald-600 text-white
  border-emerald-600`) instead of `bg-primary`, so the green/red language is
  consistent. Remove stays solid `destructive`.
- Add a small "Suggested" tooltip (`title`) on the ghost button, with the reason
  from the ranking, e.g. "Suggested: lossless FLAC" / "Suggested: higher bitrate
  (320 vs 192 kbps)" / "Suggested: more complete tags". To get a reason string,
  add a tiny `suggestReason(keeper, other, files, tags)` that walks the same
  comparison order as `suggestKeeper` and returns the first criterion that differs.
  **Don't change `suggestKeeper`'s ordering.**
- `alternate` groups get **no** suggestion (no ghost tint). This keeps the
  existing "never auto-suggested for removal" rule.
- **Per-group "Apply suggestion" button** in the card header (small,
  `variant="ghost"`, e.g. lucide `Wand2` + "Apply suggestion"). It copies the
  suggestion into `rowStates` for that group's rows. It's hidden for alternate
  groups. Optional: a page-level "Apply all suggestions" next to the footer
  count, also hidden when no duplicate groups exist.

### Implementation
- New state: `const [suggestions, setSuggestions] = useState<Record<string,
  "keep" | "remove">>({})`, filled in `scan()` for duplicate groups only.
  `rowStates` initialises every path to `"skip"`.
- Update the comment above the pre-select block. The old comment describes the
  removed auto-select behaviour.
- `runDelete`: also drop deleted paths from `suggestions`. If a group
  shrinks but still has more than one file, recompute that group's suggestion
  from the remaining paths (the old keeper might be the one that got deleted).
- Button class logic per state button `s`, in priority order:
  1. `state === s` → solid (green for keep, destructive for remove, primary for skip)
  2. `suggestions[p] === s` → ghost tint
  3. otherwise → current neutral `border-input bg-background text-muted-foreground`

---

## Testing

- Vitest: if `suggestKeeper`/`suggestReason` are still unexported, export them
  (or move them into `src/lib/duplicates.ts`) and add cases. These should cover
  FLAC beating MP3, higher bitrate winning, tag completeness as the tie-break, and
  the reason strings.
- `npx tsc --noEmit`, `npm test`, `npm run build`.
- Manual (`npm run tauri dev`), and write down what was actually checked:
  1. Scan. All rows show Skip selected, the keeper has a faint green Keep, the others
     have a faint red Remove, and the footer says 0 marked.
  2. Click mid-waveform. Playback starts there and the playhead moves.
  3. Click a second file's waveform. The first stops and the second plays.
  4. Stop resets to 0. Play from another page/table stops this one.
  5. "Apply suggestion" fills the group. Deleting a playing file doesn't error.

## ROADMAP / release
Add a ROADMAP.md entry. Per the memory notes, master is ahead of the published
release with backlog commits, so fold this into the next version bump
(`package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`). Don't
tag or release unless asked.

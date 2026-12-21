# v0.15.3 fix plan — Explorer launch, Claude CLI offline, status bar

Three bugs the user reported after v0.15.2. Written for an implementer
(Sonnet) — investigation already done, root causes below are verified unless
marked **verify**. Do them in order; each is its own commit.

Repo: `C:\Users\sopas\Documents\claude\music-tag-cleaner` (Tauri 2 + React/TS +
Rust). Read `CLAUDE.md` first. The app can't run in a plain browser, so real UI
checks need `npm run tauri dev` (or the installed build) — say so in the report
instead of claiming UI was verified.

---

## 1. Right-click "Open with MusicTagCleaner" opens a separate, icon-less taskbar app

### Symptom
User has MusicTagCleaner pinned to the taskbar. Opening a song via Explorer's
right-click entry shows a **second taskbar button** (not grouped with the
pinned one) and that button's **icon is empty**.

### Root cause (verified)
- The Windows 11 main-menu entry is the shell-ext DLL
  (`src-tauri/shell-ext/src/lib.rs`), registered through the **sparse MSIX
  package** `SergioAlexo.MusicTagCleaner.ShellExtension`
  (`src-tauri/windows/sparse/AppxManifest.xml`). It runs inside a COM surrogate
  that has that package's identity.
- `Invoke()` (`lib.rs` ~line 118) launches the app with plain
  `Command::new(&exe).args(batch).spawn()`. The child **inherits the package
  identity**, so Windows gives its window the package's AppUserModelID
  (`SergioAlexo.MusicTagCleaner.ShellExtension_<hash>!MusicTagCleaner`).
- The pinned/Start-menu shortcut uses AUMID **`com.sopas.musictagcleaner`**
  (confirmed with `Get-StartApps`) — same as `identifier` in
  `src-tauri/tauri.conf.json`. Different AUMID ⇒ separate taskbar group.
- The blank icon comes from the sparse package's visual assets: `build.ps1`
  copies a single 128×128 PNG into `Assets\` with no scale/targetsize variants,
  and `out/stage/Assets` is currently empty. The taskbar uses the package's
  `Square44x44Logo` for packaged windows.

### Fix
Primary — make the app always present as `com.sopas.musictagcleaner`, no matter
who launched it:
1. In `src-tauri/src/main.rs`, as the **first thing in `main()` on Windows**
   (before the Tauri builder / any window), call
   `SetCurrentProcessExplicitAppUserModelID("com.sopas.musictagcleaner")`.
   Read the id from `tauri.conf.json`'s identifier constant if one is handy,
   otherwise a single `const` with a comment pointing at tauri.conf.json.
   Use the `windows` crate already in the dependency tree (check
   `Cargo.toml`; add the `Win32_UI_Shell` feature if missing) — don't add a new
   crate for this.
2. Belt-and-braces: after the main window is created (in `setup`), also set the
   **window-level** AUMID: `SHGetPropertyStoreForWindow(hwnd)` →
   `SetValue(PKEY_AppUserModel_ID, "com.sopas.musictagcleaner")` → `Commit()`.
   A window property wins over process/package identity for taskbar grouping,
   which matters because the packaged child may ignore the process-level call.
   Get the HWND from `WebviewWindow::hwnd()`.

Secondary — stop the shell-ext child inheriting package identity at all:
3. In `shell-ext/src/lib.rs` `Invoke()`, replace `Command::new(...).spawn()`
   with `CreateProcessW` + `STARTUPINFOEXW` carrying
   `PROC_THREAD_ATTRIBUTE_DESKTOP_APP_POLICY` =
   `PROCESS_CREATION_DESKTOP_APP_BREAKAWAY_OVERRIDE` so the app starts outside
   the package. **verify** this actually drops identity (check with the test in
   "Verify" below); if it doesn't, keep `Command::new` — steps 1–2 alone fix the
   user-visible problem. Keep the existing argument batching
   (`MAX_ARGS_CHARS`) and quote each path properly for `CreateProcessW`.

Icon:
4. In `src-tauri/windows/sparse/build.ps1`, generate proper assets instead of
   copying one 128px PNG: `Square44x44Logo.png` (44px) plus
   `Square44x44Logo.targetsize-{16,24,32,48,256}.png` and
   `..._altform-unplated` variants, `Square150x150Logo.png` (150px),
   `StoreLogo.png` (50px). Source from `src-tauri/icons/` (pick the nearest
   existing size, resize with `System.Drawing` in the script). Rebuild +
   re-register with `build.ps1 -Install`. Even if steps 1–3 make this mostly
   invisible, the package icon shows in other places (Settings → Apps,
   context-menu icon fallback).

Also **verify** single-instance still forwards: with the app already open,
right-click → open a file. Expected: no second process, files land in the
open window (`tauri_plugin_single_instance` in `main.rs` ~line 62). If a second
process appears, check whether the packaged launch is hitting a different
named-object namespace — that would be another reason to do step 3.

### Verify
- `Get-Process music-tag-cleaner` count before/after right-click launch.
- Identity check: add a temporary debug log (or a one-off PowerShell using
  `GetCurrentPackageFullName` via P/Invoke inside the app) — or simpler, in
  Task Manager → Details add the "Package name" column; it should be blank
  after step 3.
- Manual (user): app closed → right-click song → opens under the **pinned**
  taskbar icon, icon visible. App open → right-click song → same window,
  files added.

---

## 2. Claude CLI: no-internet just spins forever; Settings "Checking the Claude CLI…" never finishes

### Symptom
Offline, AI Clean with the Claude CLI backend spins forever with no message.
After reconnecting, Settings → AI shows "Checking the Claude CLI…" forever.

### Root cause (verified in code)
`src-tauri/src/commands/claude_cli.rs`:
- `run_prompt()` (~line 193) uses `cmd.output()` with **no timeout**. Offline,
  the `claude` CLI keeps retrying the API with backoff (and may never exit), so
  the blocking thread never returns.
- `claude_cli_info()` (~line 394) — the Settings check — **also calls
  `run_prompt`** ("Reply with exactly: OK") with no timeout, plus
  `version_of()` with `output()` and no timeout.
- `src/pages/SettingsPage.tsx` ~722–735: `checkingClaude` only resets in
  `finally` after the invoke resolves, so a hung invoke = a permanent spinner.
  The "check again" button (~858) is disabled while checking, so the user can't
  retry.
- Callers: `src/hooks/useAI.ts` ~168 (`claude_clean_batch`) and
  `src/components/AiPlaylistBuilder.tsx` ~243 (`claude_playlist_batch`).

### Fix
Backend (`claude_cli.rs`):
1. Add a `run_with_timeout(cmd, Duration)` helper: `spawn()` with piped
   stdout/stderr, read both on helper threads (avoid pipe-full deadlock), poll
   `try_wait()` until the deadline, then `kill()` + `wait()` and return a
   distinct `Timeout` error. **Kill the whole tree** on Windows — `claude` may be
   a `.cmd`/node shim, so use `taskkill /T /F /PID <pid>` (hidden console) or a
   Job Object; plain `child.kill()` can orphan `node.exe`.
2. Timeouts: `version_of` 10s; the Settings ping 30s; real clean/playlist
   batches — scale with batch size, e.g. `60s + 5s × tracks`, capped at ~5 min.
   Put them as named consts at the top of the file.
3. Connectivity pre-check before any `run_prompt`: a fast TCP connect to
   `api.anthropic.com:443` with a ~3s timeout (`std::net::TcpStream::connect_timeout`
   after resolving with `to_socket_addrs`). DNS failure or connect failure ⇒
   return immediately: **"No internet connection — the Claude CLI needs to reach
   Anthropic. Check your connection and try again."** Don't call it for
   `version_of` (that's offline-safe).
4. Map errors to clear messages: offline (pre-check), timeout ("The Claude CLI
   didn't respond within N s — check your internet connection, or try a smaller
   batch"), and also scan the CLI's stderr/`result` text for network phrases
   (`ENOTFOUND`, `ECONNREFUSED`, `ETIMEDOUT`, `getaddrinfo`, `Connection error`,
   `fetch failed`) and turn those into the same "no internet" message.
5. Make `ClaudeCliInfo` distinguish the states the UI should show: add
   `offline: bool` (or an `error_kind: "offline" | "timeout" | "not_logged_in"
   | "other"`) so Settings can say "Installed, v…, but offline" instead of
   "not signed in". Update the TS type in `src/types.ts`.
6. Unit-test the pure parts (message mapping from stderr/envelope text, timeout
   scaling) next to the existing tests at the bottom of the file — don't spawn
   the real CLI in tests.

Frontend:
7. `SettingsPage.tsx`: show the offline/timeout state with a clear message and
   keep the re-check button usable. As a UI guard, race the invoke against a
   client-side timeout slightly longer than the backend's (e.g. 40s) so the
   spinner can never be permanent even if the backend misbehaves.
8. `useAI.ts` / `AiPlaylistBuilder.tsx`: surface the error via the existing
   `notify(..., "error")` path and clear progress/busy state. Before starting a
   Claude batch run, check `navigator.onLine`; if false, fail immediately with
   the same "No internet connection" text (cheap first line of defence — the
   Rust pre-check is the authoritative one).
9. Optional but cheap: listen to `window` `online`/`offline` events in
   SettingsPage and auto re-run the Claude check on `online` if the last result
   was offline — that's exactly the "I got connected and it didn't update"
   case.

### Verify
- `cargo test` (claude_cli tests) + `npm test` + `npx tsc --noEmit`.
- Manual: disable network adapter → AI Clean with Claude backend → error within
  ~3s. Settings → AI → "offline" message, not a spinner. Re-enable network →
  check again (or auto on `online`) → "Signed in". Confirm no leftover
  `claude`/`node` processes afterwards (`Get-Process node, claude`).

---

## 3. Remove the Ollama indicator from the bottom-right of the status bar

### Fix
- `src/components/StatusBar.tsx`: delete the `ml-auto` span (dot + "Ollama · N
  models" / "Ollama offline") and the `ollama` prop + `OllamaStatus` import.
- `src/App.tsx` ~2069–2073: stop passing `ollama={ai.status}`.
- Leave `ai.check(...)` / `ai.status` alone — they're still used by the Ollama
  backend path and Settings. Only the status-bar display goes.
- Check nothing else relied on the right side of the footer for layout (the
  progress bar uses `flex-1`, so it's fine).

### Verify
`npx tsc --noEmit` + `npm run build`; visually the footer shows only the file
count and progress/busy.

---

## Wrap-up
- Bump version to **0.15.3** in `package.json`, `src-tauri/tauri.conf.json`,
  `src-tauri/Cargo.toml` (and the sparse manifest version via `build.ps1` if it
  derives it).
- Add a ROADMAP.md entry covering the three fixes.
- Three commits (one per section), on master unless told otherwise. Don't push
  or tag a release without asking.
- Report honestly which checks were automated vs. need the user to click
  through (sections 1 and 2's manual steps).

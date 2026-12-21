# D1 — Action registry + local control API + MCP server (AI controls the app)

Wave 4. Branch `feat/D1`. Size L. Read `CLAUDE.md` first. Split into two sessions
at the "Part B" line if needed.

Goal: any AI agent (Claude Code, Claude desktop, others) can fully drive Music Tag
Cleaner: read the session/library, select tracks, edit tags, run any action, and
(with D2) add new buttons on the fly.

## Part A — one action registry (the foundation D2 also uses)
- `src/lib/actions.ts`: a registry of named actions `{id, title, params (JSON Schema),
  run(params, ctx), dangerous?: boolean}`. Register the existing toolbar/context-menu
  actions (Standardize Art, Clear Fields, Generate IDs, Convert, Unify IDs, rename,
  find artwork, fetch lyrics, move to collection, playlist ops…) by **wrapping** their
  current handlers. Don't rewrite them. Toolbar buttons may keep calling handlers
  directly. The registry is additive.
- Read-only "queries" too: `session.list`, `session.selection`, `library.search`,
  `track.get`, `playlists.list`, `settings.get`, `columns.list`.
- UI-state actions: `table.select`, `table.setColumns` (show/hide/reorder, e.g.
  "hide the Genre column"), `nav.goto`, `notify`.

## Part B — bridge + MCP server
- **Bridge inside the app**: a localhost-only HTTP + WebSocket server in Rust
  (`src-tauri/src/bridge/`, `axum` or `tiny_http`), bound to `127.0.0.1` on a random
  or configured port, with a **random bearer token** written to the app data dir
  (`bridge.json` {port, token}). Off by default; toggle in Settings → "AI control".
  Requests go Rust → frontend via a Tauri event, run through the registry, and the
  result comes back. Every call is logged on the Logs page. `dangerous` actions (delete,
  move, db writes) show an in-app confirm unless the user ticked "allow without asking"
  for this session.
- **MCP server**: a small separate binary `mcp/` (Rust with the official `rmcp` crate,
  stdio transport) that reads `bridge.json` and proxies. Tools are **generated from
  the registry** at startup (`GET /actions` returns ids + JSON Schemas), so new
  actions and D2 plugin actions show up automatically. Also expose a few resources
  (`mtc://session`, `mtc://selection`).
- Ship install snippets in Settings with copy buttons:
  `claude mcp add music-tag-cleaner -- <path>\mtc-mcp.exe` and the
  `claude_desktop_config.json` block. Bundle the binary as a Tauri sidecar.
- A `scripts` action: run a sequence of actions from JSON (batch), so an AI can
  script multi-step jobs in one call, with a dry-run mode that returns the plan.

## Done when
- Tests: registry schema validation, token auth rejects missing/wrong token, non-loopback
  bind impossible, batch dry-run.
- Manual proof in the notes: Claude Code connected through MCP listed tools and ran
  `session.list` + a harmless action (needs `tauri dev`, so if you can't run it, say so).
- `plans/v0.19/notes/D1.md` with the full tool list.

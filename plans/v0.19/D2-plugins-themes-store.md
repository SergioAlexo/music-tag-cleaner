# D2 — Plugin SDK, AI-generated buttons, themes, store view

Wave 4, **after D1 is merged**. Branch `feat/D2`. Size L. Settings version reserved: **22**.
Read `CLAUDE.md`, then `plans/v0.19/notes/D1.md`. Plugins are built **on D1's action
registry** (`src/lib/actions.ts`). Don't invent a parallel API.

## 1. Plugin format & SDK
- A plugin is a folder in `<appData>/plugins/<id>/`: `manifest.json`
  `{id, name, version, author, description, apiVersion, kind: "plugin"|"theme",
  permissions: ["tags.write","files.move","network:<host>",…], entry: "index.js",
  contributes: {buttons, contextMenu, columns, actions, settings, theme}}` + `index.js`.
- `src/plugins/sdk.ts` (published as types in `plugins/sdk.d.ts` for authors):
  `registerAction`, `addToolbarButton`, `addContextMenuItem`, `addColumn(compute)`,
  `onSelectionChange`, `storage` (per-plugin), `ui.notify`/`ui.confirm`. Every call
  goes through the registry and checks the plugin's declared permissions.
- Loading: run plugin code in a **sandboxed iframe / Web Worker** with a postMessage
  RPC to the SDK. No direct `invoke`, no DOM access to the app. Disabled plugins and
  errors are isolated (one broken plugin must not crash the app; use the existing ErrorBoundary pattern).
- Example plugins in `plugins-examples/`: "Hide Genre column button", "Copy as
  `Artist - Title`", "Tag BPM range", one theme.

## 2. Buttons on the fly from AI
- MCP tools (exposed automatically via D1): `plugins.create({manifest, code})`,
  `plugins.update`, `plugins.enable/disable`, `plugins.remove`.
- So "make a button that deletes the genre column" = AI writes a tiny plugin with one
  toolbar button calling `table.setColumns` or the Clear Fields action. The user sees
  an **install prompt showing the permissions and the code** before it activates.
- Also a "New button" dialog in-app: describe it in words → uses the configured AI
  backend (`useAI`) to generate the plugin → same review prompt.

## 3. Themes
- Themes are plugins with `kind: "theme"`: a map of the existing shadcn HSL tokens
  (`--background`, `--card`, `--primary`, …, see `styles.css`) for light + dark, plus
  an optional accent/radius/font. Applied by setting CSS variables on `:root`.
- Settings → Appearance: "Follow OS" (current behavior, still default) or pick a
  theme. Note: settings v7 removed the in-app toggle on purpose, so keep OS-follow as
  the default and themes as an opt-in. Settings v22 (`themeId`).
- Bundle 4–6 themes (e.g. Midnight, Rekordbox-ish dark gray/blue, Serato-ish, high
  contrast, warm vinyl).

## 4. Store view
- `PluginsPage.tsx` with tabs **Installed** | **Store** | **Themes**.
- Store index = a static `index.json` in a GitHub repo (URL in settings, default to a
  repo the owner creates later): entries with manifest + download URL + sha256.
  Install = download zip → verify sha256 → unzip into plugins dir → permission prompt.
  Free only; no payments (that's v1.0).
- Update check against the index, uninstall, enable/disable, per-plugin settings.

## Done when
- Tests: manifest validation, permission enforcement (a plugin without `tags.write`
  can't call a tag-writing action), sha256 check, theme token application.
- `plans/v0.19/notes/D2.md`, plus a short `PLUGINS.md` authoring guide at repo root.

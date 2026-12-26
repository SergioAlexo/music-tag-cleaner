# Changelog

What changed for people who use the app. The release workflow copies a version's
section to its GitHub release page and to the in-app update screen, so write it
in plain words. Add a `## <version>` section when you raise the version number.

## 0.30.0

### Tags

- **Strip accents from letters.** A new switch in Settings → Standardize turns é into e, ø into o, ß into ss and so on. Cyrillic letters such as й and ё are left alone. It is off by default, and your own character replacements run first, so a rule like ö → oe still wins.

### Rekordbox

- **Newer data while Rekordbox is open.** Playlists, sync and USB export now also see saved changes that Rekordbox has not yet moved into its main database file. They could show a slightly older library before. This comes from [rb-exp](https://github.com/sergioalexo/rb-exp) 0.4.1.

### Player

- **Dragging through a track no longer stops playback.** The preview player could stop itself while you scrubbed.

### Experimental, needs a separate tool

These two parts rely on command-line tools that have no public download yet. Without them, nothing changes in the app.

- **What carries over between DJ apps.** Shows what would move and what would be lost between two DJ libraries, such as Rekordbox and Mixxx. It is a preview only and never changes a library. The button on the Playlists page stays hidden until the tool is installed.
- **Synth preset converter.** Now runs on a new converter, synthport, and recognises more formats, including Surge XT, DX7, Rapid and Syntorial.

This release also includes everything from v0.29.3, which was never published.

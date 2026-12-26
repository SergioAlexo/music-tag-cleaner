// Release notes for a tag, used by the `notes` job in .github/workflows/release.yml.
//
//   node scripts/release-notes.mjs <tag> <dir> [previous-tag]
//
// Writes <dir>/notes.md for the GitHub release page, from the version's section
// in CHANGELOG.md. If there is none, it lists the commits since previous-tag, so
// a release never goes out with empty notes. When <dir>/latest.json exists and
// has empty notes, it gets the same text without Markdown, because the in-app
// update screen shows plain text. Nothing else in that file is touched: it is
// what installed apps update from.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The text under "## <version>" (or "## v<version>"), up to the next version. "" when missing. */
export function changelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const names = [version, `v${version}`];
  const start = lines.findIndex((l) => l.startsWith("## ") && names.includes(l.slice(3).trim().split(/\s/)[0]));
  if (start < 0) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

/** Commit subjects as a bullet list, without a leading "v1.2.3: ". */
export function commitNotes(subjects) {
  const items = subjects.map((s) => s.trim().replace(/^v\d+\.\d+\.\d+:\s*/, "")).filter(Boolean);
  return items.length ? `### Changes\n\n${items.map((s) => `- ${s}`).join("\n")}` : "Small fixes and improvements.";
}

export function toPlainText(markdown) {
  return markdown
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)[-*]\s+/gm, "$1• ")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

/** The updater manifest with notes filled in; unchanged when it already has some. */
export function withNotes(manifestJson, version, notes) {
  const manifest = JSON.parse(manifestJson);
  if (manifest.version !== version) {
    throw new Error(`latest.json is for ${manifest.version}, not ${version}`);
  }
  if (manifest.notes?.trim()) return manifestJson;
  return JSON.stringify({ ...manifest, notes }, null, 2);
}

function main([tag, dir, previous]) {
  if (!/^v\d+\.\d+\.\d+/.test(tag ?? "") || !dir) {
    throw new Error("Usage: node scripts/release-notes.mjs <tag> <dir> [previous-tag]");
  }
  const version = tag.slice(1);
  let notes = changelogSection(readFileSync("CHANGELOG.md", "utf8"), version);
  if (!notes) {
    console.warn(`::warning::CHANGELOG.md has no section for ${version}; listing commits instead`);
    const range = previous ? [`${previous}..${tag}`] : ["-20", tag];
    const log = execFileSync("git", ["log", "--no-merges", "--format=%s", ...range], { encoding: "utf8" });
    notes = commitNotes(log.split("\n"));
  }
  writeFileSync(join(dir, "notes.md"), `${notes}\n`);
  const manifest = join(dir, "latest.json");
  if (existsSync(manifest)) {
    writeFileSync(manifest, withNotes(readFileSync(manifest, "utf8"), version, toPlainText(notes)));
  }
  console.log(notes);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));

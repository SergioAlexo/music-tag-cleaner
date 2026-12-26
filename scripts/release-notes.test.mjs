import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changelogSection, commitNotes, toPlainText, withNotes } from "./release-notes.mjs";

const LOG = "# Changelog\r\n\r\n## 1.2.0\r\n\r\n### Tags\r\n\r\n- New\r\n\r\n## v1.1.0 (old)\r\n\r\n- Old\r\n";

describe("release notes", () => {
  it("takes only the version's own section", () => {
    expect(changelogSection(LOG, "1.2.0")).toBe("### Tags\n\n- New");
    expect(changelogSection(LOG, "1.1.0")).toBe("- Old");
    expect(changelogSection(LOG, "1.2")).toBe("");
  });
  it("falls back to commit subjects", () => {
    expect(commitNotes(["v1.2.0: Add X", "", "Fix Y"])).toBe("### Changes\n\n- Add X\n- Fix Y");
    expect(commitNotes([""])).toBe("Small fixes and improvements.");
  });
  it("drops Markdown for the in-app update screen", () => {
    expect(toPlainText("### Tags\n\n- **Bold.** See [site](https://x.y) and `code`")).toBe("Tags\n\n• Bold. See site and code");
  });
  it("changes only empty notes in the updater manifest", () => {
    const m = { version: "1.2.0", notes: "", platforms: { a: { signature: "s", url: "u" } } };
    expect(JSON.parse(withNotes(JSON.stringify(m), "1.2.0", "Hi"))).toEqual({ ...m, notes: "Hi" });
    const written = JSON.stringify({ ...m, notes: "By hand" });
    expect(withNotes(written, "1.2.0", "Hi")).toBe(written);
    expect(() => withNotes(JSON.stringify(m), "1.3.0", "Hi")).toThrow();
  });
  it("has a changelog section for the current version", () => {
    const { version } = JSON.parse(readFileSync("package.json", "utf8"));
    expect(changelogSection(readFileSync("CHANGELOG.md", "utf8"), version)).not.toBe("");
  });
});

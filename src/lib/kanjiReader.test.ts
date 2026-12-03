// @ts-nocheck -- node-only (reads the dictionary from node_modules with fs)
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { buildKanjiReader, kanjiReaderReady } from "./kanjiReader";
import { japaneseToLatin } from "./worldScripts";
import { buildScriptPreview, mergedNameMaps, WORLD_SCRIPTS } from "./cyrillicLatin";

// The same files the app downloads (kuromoji 0.1.2's dict/), so this also
// proves the loader fills kuromoji's dictionary correctly.
beforeAll(async () => {
  await buildKanjiReader(async (name) => {
    const b = readFileSync(`node_modules/kuromoji/dict/${name}`);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  });
}, 60_000);

describe("kanji dictionary", () => {
  it("loads", () => expect(kanjiReaderReady()).toBe(true));

  it("reads kanji as spoken, one word each, particles lowercase", () => {
    expect(japaneseToLatin("東京")).toBe("Tokyo");
    expect(japaneseToLatin("君の名は")).toBe("Kimi no Na wa");
    expect(japaneseToLatin("夜に駆ける")).toBe("Yoru ni Kakeru");
    expect(japaneseToLatin("千本桜")).toBe("Senbon Sakura");
    expect(japaneseToLatin("真夜中のドア")).toBe("Mayonaka no Doa");
  });

  it("ticks dictionary-read titles but not artist names, whose readings vary", () => {
    const tags = {
      "/a.mp3": { artist: "米津玄師", title: "夜に駆ける", hasCoverArt: false, allFields: {} },
      "/b.mp3": { artist: "中田ヤスタカ", title: "花に亡霊", hasCoverArt: false, allFields: {} },
    };
    const rows = buildScriptPreview(Object.keys(tags), tags, {}, {
      scripts: WORLD_SCRIPTS,
      convertArtist: true,
      convertTitle: true,
      aliasField: null,
      maps: mergedNameMaps([]),
    });
    const row = (p: string, f: string) => rows.find((r) => r.path === p && r.field === f);
    expect(row("/a.mp3", "artist")).toMatchObject({ after: "Kenshi Yonezu", include: true }); // name list
    expect(row("/a.mp3", "title")).toMatchObject({ after: "Yoru ni Kakeru", include: true });
    expect(row("/b.mp3", "artist")?.include).toBe(false);
    expect(row("/b.mp3", "artist")?.note).toMatch(/^guessed: name readings/);
  });
});

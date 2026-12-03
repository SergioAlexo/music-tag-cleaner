import { describe, expect, it } from "vitest";
import {
  armenianToLatin,
  chineseNameToLatin,
  chineseToLatin,
  georgianToLatin,
  isJapaneseContext,
  japaneseToLatin,
  koreanToLatin,
} from "./worldScripts";
import { buildScriptPreview, mergedNameMaps, WORLD_SCRIPTS } from "./cyrillicLatin";
import type { TagData } from "../types";

describe("Korean (Revised Romanization)", () => {
  it("romanizes syllables and links a final consonant into a following vowel", () => {
    expect(koreanToLatin("서울")).toBe("Seoul");
    expect(koreanToLatin("음악")).toBe("Eumak");
    expect(koreanToLatin("한국어")).toBe("Hangugeo");
    expect(koreanToLatin("사랑해요")).toBe("Saranghaeyo");
  });
  it("reads ㄴ/ㄹ next to ㄹ as ll", () => {
    expect(koreanToLatin("신라")).toBe("Silla");
    expect(koreanToLatin("설날")).toBe("Seollal");
  });
});

describe("Georgian and Armenian", () => {
  it("Georgian, including all-caps Mtavruli", () => {
    expect(georgianToLatin("თბილისი")).toBe("Tbilisi");
    expect(georgianToLatin("ᲗᲑᲘᲚᲘᲡᲘ")).toBe("Tbilisi");
    expect(georgianToLatin("ქართული")).toBe("Kartuli");
  });
  it("Armenian, with word-initial ye/vo and ու → u", () => {
    expect(armenianToLatin("Երևան")).toBe("Yerevan");
    expect(armenianToLatin("Արամ Ասատրյան")).toBe("Aram Asatryan");
    expect(armenianToLatin("ուրախ")).toBe("urakh");
  });
});

describe("Japanese (kana, simplified Hepburn)", () => {
  it("hiragana and katakana, small tsu, ya/yu/yo and loanword spellings", () => {
    expect(japaneseToLatin("ありがとう")).toBe("Arigatou");
    expect(japaneseToLatin("ちょっと")).toBe("Chotto");
    expect(japaneseToLatin("マッチ")).toBe("Matchi");
    expect(japaneseToLatin("ファンタジー")).toBe("Fantaji");
    expect(japaneseToLatin("ウィンター")).toBe("Winta");
    expect(japaneseToLatin("プラスティック・ラブ")).toBe("Purasutikku Rabu");
    expect(japaneseToLatin("ｶﾀｶﾅ")).toBe("Katakana");
  });
  it("keeps kanji, with the kana after it as its own word", () => {
    expect(japaneseToLatin("恋するフォーチュンクッキー")).toBe("恋 Surufochunkukki");
  });
  it("tells kanji from Chinese by the track", () => {
    expect(isJapaneseContext(["米津玄師", "パプリカ"])).toBe(true);
    expect(isJapaneseContext(["千本桜"], "J-Pop")).toBe(true);
    expect(isJapaneseContext(["千本桜"], undefined, "jpn")).toBe(true);
    expect(isJapaneseContext(["青花瓷"])).toBe(false);
  });
});

describe("Chinese (pinyin)", () => {
  it("picks the right reading of characters with several", () => {
    expect(chineseToLatin("重庆森林")).toBe("Chong Qing Sen Lin");
    expect(chineseToLatin("我爱你，中国！")).toBe("Wo Ai Ni, Zhong Guo!");
  });
  it("simplified and traditional read the same", () => {
    expect(chineseToLatin("邓丽君")).toBe(chineseToLatin("鄧麗君"));
  });
  it("writes a person's name as family name + given name", () => {
    expect(chineseNameToLatin("毛不易")).toBe("Mao Buyi");
    expect(chineseNameToLatin("青花瓷 Remix")).toBeNull();
  });
});

describe("More scripts ⇄ Latin preview", () => {
  const maps = mergedNameMaps([]);
  const tag = (artist: string, title: string, extra: Partial<TagData> = {}) =>
    ({ artist, title, hasCoverArt: false, allFields: {}, ...extra }) as unknown as TagData;
  const run = (tags: Record<string, TagData>) =>
    buildScriptPreview(Object.keys(tags), tags, {}, {
      scripts: WORLD_SCRIPTS,
      convertArtist: true,
      convertTitle: true,
      aliasField: "originalArtist",
      maps,
    });

  it("uses the official name, and pinyin for the title", () => {
    const rows = run({ "/a.mp3": tag("周杰伦", "青花瓷") });
    expect(rows.find((r) => r.field === "artist")).toMatchObject({ after: "Jay Chou", include: true, note: "official spelling" });
    expect(rows.find((r) => r.field === "title")).toMatchObject({ after: "Qing Hua Ci", include: true });
    expect(rows.find((r) => r.field === "originalArtist")?.after).toBe("Jay Chou / 周杰伦 - Qing Hua Ci / 青花瓷");
  });

  it("never reads Japanese kanji as Chinese: kept, and the row starts unticked", () => {
    const rows = run({ "/b.mp3": tag("ヨルシカ", "花に亡霊") });
    expect(rows.find((r) => r.field === "artist")).toMatchObject({ after: "Yorushika", include: true });
    const title = rows.find((r) => r.field === "title")!;
    expect(title.include).toBe(false);
    expect(title.note).toMatch(/^kanji kept/);
    expect(title.after).toContain("花");
  });

  it("leaves Cyrillic and Hebrew to their own buttons", () => {
    expect(run({ "/c.mp3": tag("Макс Корж", "Мотылёк") })).toEqual([]);
  });
});

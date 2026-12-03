import { describe, expect, it } from "vitest";
import {
  arabicIsGuess,
  arabicToLatin,
  armenianToLatin,
  chineseNameToLatin,
  chineseToLatin,
  devanagariToLatin,
  georgianToLatin,
  greekToLatin,
  isJapaneseContext,
  japaneseToLatin,
  koreanToLatin,
  thaiToLatin,
} from "./worldScripts";
import { buildScriptPreview, detectCyrLang, mergedNameMaps, transliterate, WORLD_SCRIPTS } from "./cyrillicLatin";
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
  it("keeps kanji (no dictionary loaded), with the kana after it as its own word", () => {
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

describe("Greek", () => {
  it("passport spelling, accents off, digraphs and av/af", () => {
    expect(greekToLatin("Αθήνα")).toBe("Athina");
    expect(greekToLatin("Ευχαριστώ")).toBe("Efcharisto");
    expect(greekToLatin("Αύριο")).toBe("Avrio");
    expect(greekToLatin("Μπουζούκι")).toBe("Bouzouki");
    expect(greekToLatin("Άγγελος")).toBe("Angelos");
    expect(greekToLatin("Χαΐνηδες")).toBe("Chainides");
    expect(greekToLatin("ΣΑΓΑΠΩ")).toBe("SAGAPO");
  });
});

describe("Devanagari (Hindi)", () => {
  it("drops the silent a the way Bollywood titles are spelled", () => {
    expect(devanagariToLatin("तुम ही हो")).toBe("Tum Hi Ho");
    expect(devanagariToLatin("चन्ना मेरेया")).toBe("Channa Mereya");
    expect(devanagariToLatin("कमला")).toBe("Kamla");
    expect(devanagariToLatin("समझना")).toBe("Samajhna");
    expect(devanagariToLatin("ज़िंदगी")).toBe("Zindagi");
    expect(devanagariToLatin("संभव")).toBe("Sambhav");
    expect(devanagariToLatin("नमस्ते")).toBe("Namaste");
  });
});

describe("Arabic and Persian", () => {
  it("guesses short vowels when none are written, and says so", () => {
    expect(arabicToLatin("حبيبي")).toBe("Habibi");
    expect(arabicToLatin("يا حبيبي")).toBe("Ya Habibi");
    expect(arabicToLatin("نانسي")).toBe("Nansi");
    expect(arabicToLatin("سلام")).toBe("Salam");
    expect(arabicIsGuess("حبيبي")).toBe(true);
  });
  it("reads written vowel marks as written", () => {
    expect(arabicToLatin("حَبِيبِي")).toBe("Habibi");
    expect(arabicIsGuess("حَبِيبِي")).toBe(false);
  });
  it("Persian letters and readings", () => {
    expect(arabicToLatin("گوگوش")).toBe("Gugush");
  });
});

describe("Thai", () => {
  it("splits words and reads common syllable patterns", () => {
    expect(thaiToLatin("สวัสดี")).toBe("Sawatdi");
    expect(thaiToLatin("เพลง")).toBe("Phleng");
    expect(thaiToLatin("ครับ")).toBe("Khrap");
    expect(thaiToLatin("ไทย")).toBe("Thai");
    expect(thaiToLatin("หนึ่ง")).toBe("Nueng");
    expect(thaiToLatin("ถนน")).toBe("Thanon");
    expect(thaiToLatin("รักเธอ")).toBe("Rak Thoe");
    expect(thaiToLatin("ดีๆ")).toBe("Di Di");
  });
});

describe("More Cyrillic languages", () => {
  const cyr = (s: string, genre?: string) => transliterate(s, detectCyrLang(s, genre));
  it("tells them apart by their own letters, or the genre", () => {
    expect(detectCyrLang("Љубав")).toBe("sr");
    expect(detectCyrLang("Ѓорѓи")).toBe("mk");
    expect(detectCyrLang("Ўладзімір")).toBe("be");
    expect(detectCyrLang("Българи")).toBe("bg");
    expect(detectCyrLang("София", "BG Pop")).toBe("bg");
  });
  it("spells each the way that language does", () => {
    expect(cyr("Цеца Ражнатовић")).toBe("Ceca Ražnatović");
    expect(cyr("Љубав")).toBe("Ljubav");
    expect(cyr("Ѓорѓи")).toBe("Gjorgji");
    expect(cyr("Щастие", "BG")).toBe("Shtastie");
    expect(cyr("София", "BG")).toBe("Sofia");
    expect(cyr("Ўладзімір")).toBe("Wladzimir");
  });
});

describe("guessed scripts start unticked", () => {
  it("Arabic without vowels and Thai", () => {
    const tags = {
      "/a.mp3": { artist: "Artist", title: "حبيبي", hasCoverArt: false, allFields: {} },
      "/t.mp3": { artist: "Artist", title: "รักเธอ", hasCoverArt: false, allFields: {} },
      "/g.mp3": { artist: "Artist", title: "Αθήνα", hasCoverArt: false, allFields: {} },
    } as unknown as Record<string, TagData>;
    const rows = buildScriptPreview(Object.keys(tags), tags, {}, {
      scripts: WORLD_SCRIPTS,
      convertArtist: true,
      convertTitle: true,
      aliasField: null,
      maps: mergedNameMaps([]),
    });
    expect(rows.find((r) => r.path === "/a.mp3")?.include).toBe(false);
    expect(rows.find((r) => r.path === "/t.mp3")?.include).toBe(false);
    expect(rows.find((r) => r.path === "/g.mp3")).toMatchObject({ after: "Athina", include: true });
  });
});

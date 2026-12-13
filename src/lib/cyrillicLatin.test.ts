import { describe, expect, it } from "vitest";
import {
  artistToLatin,
  buildScriptPreview,
  buildSearchAlias,
  detectCyrLang,
  hebrewIsGuess,
  hebrewToLatin,
  textToLatin,
  mergedNameMaps,
  parseNamePairs,
  transliterate,
} from "./cyrillicLatin";
import { buildRenameStem } from "./standardize";
import type { TagData } from "../types";

const maps = mergedNameMaps([]);
const tag = (t: Partial<TagData>): TagData => ({ hasCoverArt: false, allFields: {}, ...t });

describe("transliterate", () => {
  it("uses Russian rules", () => {
    expect(transliterate("Чёрный Бумер", "ru")).toBe("Chyornyy Bumer");
    expect(transliterate("Щука", "ru")).toBe("Shchuka");
  });
  it("uses the Ukrainian 2010 system", () => {
    expect(transliterate("Згадай Мене", "uk")).toBe("Zgadai Mene");
    expect(transliterate("Їжак Юля Яна Єва", "uk")).toBe("Yizhak Yulia Yana Yeva");
    expect(transliterate("Пʼю", "uk")).toBe("Piu");
    expect(transliterate("Гурт", "uk")).toBe("Gurt");
  });
  it("keeps all-caps words all-caps and leaves Latin alone", () => {
    expect(transliterate("НЛО", "ru")).toBe("NLO");
    expect(transliterate("Дети Rave", "ru")).toBe("Deti Rave");
  });
  it("handles decomposed й / ё (as stored in some tags)", () => {
    expect(transliterate("Синий".normalize("NFD"), "ru")).toBe("Siniy");
  });
});

describe("detectCyrLang", () => {
  it("reads unique letters, then genre, then language", () => {
    expect(detectCyrLang("Ніч")).toBe("uk");
    expect(detectCyrLang("Ты")).toBe("ru");
    expect(detectCyrLang("Мандри", "UA Pop")).toBe("uk");
    expect(detectCyrLang("Мандри", "House", "ukr")).toBe("uk");
    expect(detectCyrLang("Мандри")).toBe("ru");
  });
});

describe("artistToLatin", () => {
  it("prefers the official spelling, case-insensitively", () => {
    expect(artistToLatin("Скриптонит", maps)).toBe("Scriptonite");
    expect(artistToLatin("лсп", maps)).toBe("LSP");
    expect(artistToLatin("Гурт Будьмо", maps)).toBe("Budmo");
  });
  it("falls back to transliteration and keeps Latin as is", () => {
    expect(artistToLatin("Олена Тополя", maps, "UA")).toBe("Olena Topolia");
    expect(artistToLatin("Monatik", maps)).toBe("Monatik");
  });
  it("lets the owner's own entries win", () => {
    const own = mergedNameMaps([{ cyrillic: "Бумбокс", latin: "Boombox" }]);
    expect(artistToLatin("Бумбокс", own)).toBe("Boombox");
  });
});

describe("buildSearchAlias", () => {
  it("puts both scripts of artist and title", () => {
    expect(buildSearchAlias("Max Barskih", "Тумани", maps, "UA")).toBe("Max Barskih / Макс Барских - Tumany / Тумани");
    expect(buildSearchAlias("Макс Корж", "Оптимист", maps, "RU")).toBe("Max Korzh / Макс Корж - Optimist / Оптимист");
  });
  it("is null when there is no Cyrillic to add", () => {
    expect(buildSearchAlias("Clonnex", "Gravity", maps)).toBeNull();
  });
  it("adds the Cyrillic name of a Latin-tagged artist", () => {
    expect(buildSearchAlias("Lida", "Evrobit", maps)).toBe("Lida / Лида - Evrobit");
  });
});

describe("buildScriptPreview", () => {
  const opts = { convertArtist: true, convertTitle: false, aliasField: "originalArtist" as const, maps };
  it("converts the artist and writes the alias from the original tags", () => {
    const rows = buildScriptPreview(["a"], { a: tag({ artist: "Элджей", title: "Дисконнект", genre: "RU" }) }, {}, opts);
    expect(rows.map((r) => [r.field, r.after, r.include])).toEqual([
      ["originalArtist", "Eldzhey / Элджей - Diskonnekt / Дисконнект", true],
      ["artist", "Eldzhey", true],
    ]);
  });
  it("leaves an unrelated existing value unticked but refreshes its own alias", () => {
    const other = buildScriptPreview(["a"], { a: tag({ artist: "Max Barskih", title: "Тумани", originalArtist: "Tina Turner" }) }, {}, opts);
    expect(other[0].include).toBe(false);
    const own = buildScriptPreview(["a"], { a: tag({ artist: "Max Barskih", title: "Тумани", originalArtist: "Max Barskih / Макс Барских - X / Тумани" }) }, {}, opts);
    expect(own[0].include).toBe(true);
  });
  it("adds nothing for a track that is already done", () => {
    const done = buildScriptPreview(
      ["a"],
      { a: tag({ artist: "Max Barskih", title: "Тумани", genre: "UA", originalArtist: "Max Barskih / Макс Барских - Tumany / Тумани" }) },
      {},
      opts,
    );
    expect(done).toEqual([]);
  });
});

describe("parseNamePairs", () => {
  it("accepts either order and skips junk", () => {
    expect(parseNamePairs("Бумбокс = Boombox\nMONATIK = Монатик\nnonsense\n = x")).toEqual([
      { cyrillic: "Бумбокс", latin: "Boombox" },
      { cyrillic: "Монатик", latin: "MONATIK" },
    ]);
  });
});

describe("buildRenameStem writes Latin file names", () => {
  it("transliterates Cyrillic in every mode", () => {
    expect(buildRenameStem("Скриптонит", "Это Любовь", "000123", true, { genre: "RU" })).toBe("Scriptonite - Eto Lyubov - 000123");
    expect(buildRenameStem("Макс Корж", "Оптимист", undefined, false)).toBe("Max Korzh - Optimist");
    expect(buildRenameStem("Kazka", "Плакала", undefined, true, { genre: "UA" })).toBe("Kazka - Plakala");
  });
});

describe("Hebrew", () => {
  it("romanizes pointed Hebrew exactly", () => {
    expect(hebrewToLatin("שָׁלוֹם")).toBe("Shalom");
    expect(hebrewToLatin("תִּזָּהֲרִי מִמֶּנּוּ")).toBe("Tizahari Mimenu");
  });

  it("guesses unpointed Hebrew readably and says it is a guess", () => {
    expect(hebrewToLatin("מזל")).toBe("Mazal");
    expect(hebrewToLatin("נועה")).toBe("Noa");
    expect(hebrewToLatin("ג'ונגל")).toMatch(/^J/);
    expect(hebrewIsGuess("מזל")).toBe(true);
    expect(hebrewIsGuess("מַזָּל")).toBe(false);
    expect(hebrewIsGuess("Mazal")).toBe(false);
  });

  it("keeps Latin parts of a mixed value", () => {
    expect(hebrewToLatin("Omer Adam- אודיה N Shrekdimc")).toMatch(/^Omer Adam- \S+ N Shrekdimc$/);
  });

  it("uses the name list first — the owner's library spellings", () => {
    expect(artistToLatin("עומר אדם", maps)).toBe("Omer Adam");
    expect(artistToLatin("נס וסטילה", maps)).toBe("Ness N Stilla");
    expect(textToLatin("מזל", undefined, undefined, maps)).toBe("Mazal");
  });

  it("aliases a Latin-tagged Israeli artist with its Hebrew name", () => {
    expect(buildSearchAlias("Omer Adam", "Tehom", maps, "ISR", undefined, ["hebrew"])).toBe("Omer Adam / עומר אדם - Tehom");
    // The Cyrillic button leaves Hebrew alone, and the other way round.
    expect(buildSearchAlias("Omer Adam", "Tehom", maps, "ISR")).toBeNull();
    expect(buildSearchAlias("Max Barskih", "Tumany", maps, "UA", undefined, ["hebrew"])).toBeNull();
  });

  it("previews a guessed Hebrew title ticked (flagged), a listed artist ticked", () => {
    const rows = buildScriptPreview(
      ["a"],
      { a: tag({ artist: "שרית חדד", title: "תזהרי ממנו", genre: "ISR" }) },
      {},
      { scripts: ["hebrew"], convertArtist: true, convertTitle: true, aliasField: "originalArtist", maps },
    );
    const by = Object.fromEntries(rows.map((r) => [r.field, r]));
    expect(by.artist).toMatchObject({ after: "Sarit Hadad", include: true, note: "official spelling" });
    expect(by.title.include).toBe(true);
    expect(by.title.note).toMatch(/^guessed/);
    expect(by.originalArtist.after).toMatch(/^Sarit Hadad \/ שרית חדד - \S.* \/ תזהרי ממנו$/);
  });

  it("the Cyrillic button doesn't touch Hebrew tags", () => {
    expect(buildScriptPreview(["a"], { a: tag({ artist: "שרית חדד", title: "תזהרי ממנו" }) }, {}, { convertArtist: true, convertTitle: true, aliasField: "originalArtist", maps })).toEqual([]);
  });

  it("accepts Hebrew pairs in the name box", () => {
    expect(parseNamePairs("תזהרי ממנו = Tizahari Mimenu")).toEqual([{ cyrillic: "תזהרי ממנו", latin: "Tizahari Mimenu" }]);
  });

  it("writes Latin file names for Hebrew", () => {
    expect(buildRenameStem("Eyal Golan", "מזל", "68", true)).toBe("Eyal Golan - Mazal - 68");
    expect(buildRenameStem("שרית חדד", "Tizahari", undefined, false)).toBe("Sarit Hadad - Tizahari");
  });
});

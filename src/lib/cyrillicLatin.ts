/**
 * Cyrillic ⇄ Latin for a DJ library (Russian and Ukrainian music).
 *
 * The owner's library had the same artist tagged both ways ("Макс Барских" and
 * "Max Barskih"), which split search results and the artist list. The fix
 * that worked on their real library (see ROADMAP 82) is:
 *
 *  1. Artist tags become Latin, preferring the artist's OWN official Latin
 *     spelling ("Скриптонит" → "Scriptonite", not the textbook "Skriptonit").
 *     A standard transliteration only covers names that aren't in the list.
 *  2. A search alias with both scripts — "Max Barskih / Макс Барских - Tumany
 *     / Туманы" — goes into a field DJ software searches (Original Artist by
 *     default: Rekordbox searches it, confirmed on the owner's setup; Comment
 *     is left alone because Rekordbox's My Tag writes there). Typing either
 *     script then finds the track with no keyboard-layout switch mid-set.
 *
 * Russian and Ukrainian transliterate differently (И is I vs Y, Є/Ї/Ю/Я), so
 * each value is transliterated with its own
 * language's rules: letters only one language has decide it, then the genre
 * ("UA …"/"RU …", how the owner tags), then the Language tag; Russian otherwise.
 * Ukrainian follows the official 2010 national system (word-initial Є/Ї/Й/Ю/Я
 * become Ye/Yi/Y/Yu/Ya) with one owner's choice: Г is G, like Ґ and like in
 * Russian, not the official H ("Гурт" → "Gurt"), so the same name doesn't get
 * two spellings depending on which language it was detected as. Russian is a
 * plain BGN-style scheme.
 *
 * Hebrew works the same way (ROADMAP 91): its own "Hebrew ⇄ Latin" button, the
 * same settings, alias and name list. Hebrew is written without vowels, so a
 * name list matters far more than for Cyrillic: a listed spelling is exact, a
 * text with vowel points (niqqud) romanizes exactly, and anything else gets a
 * readable *guess* that the preview offers unticked, to check and edit first.
 *
 * Japanese, Chinese, Korean, Georgian and Armenian (ROADMAP 94) share the
 * same flow through a third button, "More scripts ⇄ Latin"; their romanizers
 * live in `worldScripts.ts`.
 *
 * No React or Tauri imports, so it is unit-testable.
 */
import type { PendingChange, TagData } from "../types";
import {
  armenianToLatin,
  chineseNameToLatin,
  chineseToLatin,
  georgianToLatin,
  hasArmenian,
  hasGeorgian,
  hasHan,
  hasHangul,
  hasKana,
  isJapaneseContext,
  japaneseToLatin,
  koreanToLatin,
} from "./worldScripts";

/** One official spelling. `cyrillic` holds the non-Latin name — Cyrillic or
 * Hebrew; the field keeps its first name so saved settings still load. */
export interface NamePair {
  cyrillic: string;
  latin: string;
}

/** The scripts this module converts. Each toolbar button handles some of them. */
export type ScriptKind = "cyrillic" | "hebrew" | "japanese" | "chinese" | "korean" | "georgian" | "armenian";

/** What the "More scripts ⇄ Latin" button converts. */
export const WORLD_SCRIPTS: readonly ScriptKind[] = ["japanese", "chinese", "korean", "georgian", "armenian"];

export type CyrLang = "ru" | "uk";

const CYRILLIC = /\p{Script=Cyrillic}/u;
const UK_ONLY = /[іїєґІЇЄҐ]/u;
const RU_ONLY = /[ыэёъЫЭЁЪ]/u;

export function hasCyrillic(value: string | undefined | null): boolean {
  return !!value && CYRILLIC.test(value);
}

const HEBREW = /\p{Script=Hebrew}/u;

export function hasHebrew(value: string | undefined | null): boolean {
  return !!value && HEBREW.test(value);
}

/** Holds letters of any script this module converts. */
export function hasNonLatin(value: string | undefined | null): boolean {
  return hasScript(value, ["cyrillic", "hebrew", ...WORLD_SCRIPTS]);
}

const SCRIPT_TEST: Record<ScriptKind, (v: string | undefined | null) => boolean> = {
  cyrillic: hasCyrillic,
  hebrew: hasHebrew,
  // Han characters are Chinese or Japanese depending on the track, so both
  // kinds claim them; the button converts both together.
  japanese: (v) => hasKana(v) || hasHan(v),
  chinese: hasHan,
  korean: hasHangul,
  georgian: hasGeorgian,
  armenian: hasArmenian,
};

/** True when `value` holds letters of any of `kinds`. */
export function hasScript(value: string | undefined | null, kinds: readonly ScriptKind[]): boolean {
  return kinds.some((k) => SCRIPT_TEST[k](value));
}

/**
 * Which language's rules to use for `text`. `genre` and `language` are hints
 * for text that only uses letters both alphabets share ("Мандри").
 */
export function detectCyrLang(text: string, genre?: string, language?: string): CyrLang {
  if (UK_ONLY.test(text)) return "uk";
  if (RU_ONLY.test(text)) return "ru";
  const g = (genre ?? "").trim().toUpperCase();
  if (/^(UA|UKR)\b/.test(g)) return "uk";
  if (/^(RU|RUS)\b/.test(g)) return "ru";
  const l = (language ?? "").trim().toLowerCase();
  if (l === "ukr" || l === "uk") return "uk";
  return "ru";
}

const RU: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z", и: "i", й: "y", к: "k",
  л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts",
  ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  // Ukrainian letters inside a "Russian" value (mixed tags) still need a spelling.
  і: "i", ї: "yi", є: "ye", ґ: "g",
};
const UK: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", є: "ie", ж: "zh", з: "z", и: "y", і: "i",
  ї: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
  ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ь: "", ю: "iu", я: "ia",
  ы: "y", э: "e", ё: "io", ъ: "",
};
/** Ukrainian 2010 system: these letters are spelled differently at the start of a word. */
const UK_INITIAL: Record<string, string> = { є: "ye", ї: "yi", й: "y", ю: "yu", я: "ya" };
/** Ukrainian apostrophe (between letters) is not written in Latin: "пʼю" → "piu". */
const APOSTROPHES = /[ʼ’'`]/;

/**
 * Transliterates the Cyrillic letters of `text`; everything else is kept.
 * A capital stays a capital ("Щ" → "Shch", or "SHCH" inside an all-caps word).
 */
export function transliterate(text: string, lang: CyrLang): string {
  const s = text.normalize("NFC");
  const chars = [...s];
  const table = lang === "uk" ? UK : RU;
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const lo = ch.toLowerCase();
    const prev = chars[i - 1] ?? "";
    const next = chars[i + 1] ?? "";
    if (APOSTROPHES.test(ch) && CYRILLIC.test(prev) && CYRILLIC.test(next)) continue;
    let t: string | undefined;
    if (lang === "uk" && lo in UK_INITIAL && !/\p{L}/u.test(prev)) t = UK_INITIAL[lo];
    else t = table[lo];
    if (t === undefined) {
      out += ch;
      continue;
    }
    if (t && ch !== lo) {
      // All-caps word ("НЛО", "ЩИТ") → all-caps Latin; otherwise first letter only.
      const wordCaps = next !== "" && next !== next.toLowerCase();
      t = wordCaps && t.length > 1 ? t.toUpperCase() : t[0].toUpperCase() + t.slice(1);
    }
    out += t;
  }
  return out.replace(/\s+/g, " ").trim();
}

/*
 * ── Hebrew ────────────────────────────────────────────────────────────────
 *
 * Israeli romanization as the owner's library writes it ("Tzamud Tzamud",
 * "Pachad Elohim", "Machshavot Tovot"): ח and soft כ are "ch", צ is "tz", ש is
 * "sh" (s with a sin dot), soft ב/פ are v/f, and the geresh letters ג׳ ז׳ צ׳ ת׳
 * are j, zh, ch, th.
 *
 * With vowel points every syllable is known. Without them — nearly every tag —
 * ו and י are read as vowels inside a word, א/ע/final ה carry an "a", and an
 * "a" is put between two consonants with nothing between them, which is
 * Hebrew's commonest vowel: "מזל" → "Mazal", "גולן" → "Golan", "נועה" → "Noa".
 * Right often enough to read and to search, not to trust: such rows start
 * unticked in the preview (see `hebrewIsGuess`).
 */

const HEB_POINT = /[\u05B0-\u05BC\u05C1\u05C2\u05C7]/;
const HEB_VOWEL: Record<string, string> = {
  "\u05B1": "e", "\u05B2": "a", "\u05B3": "o", "\u05B4": "i", "\u05B5": "e", "\u05B6": "e",
  "\u05B7": "a", "\u05B8": "a", "\u05C7": "o", "\u05B9": "o", "\u05BA": "o", "\u05BB": "u",
};
const SHVA = "\u05B0";
const DAGESH = "\u05BC";
const SIN_DOT = "\u05C2";
const GERESH = /[\u05F3'’`]/;

/** Consonant spelling; `hard` = dagesh, or a word's first letter without points. */
function hebConsonant(ch: string, hard: boolean, sin: boolean, geresh: boolean): string {
  if (geresh) {
    const g: Record<string, string> = { ג: "j", ז: "zh", צ: "ch", ץ: "ch", ת: "th", ח: "kh" };
    if (g[ch]) return g[ch];
  }
  switch (ch) {
    case "ב": return hard ? "b" : "v";
    case "כ": return hard ? "k" : "ch";
    case "פ": return hard ? "p" : "f";
    case "ש": return sin ? "s" : "sh";
  }
  const m: Record<string, string> = {
    ג: "g", ד: "d", ה: "h", ו: "v", ז: "z", ח: "ch", ט: "t", י: "y", ך: "ch", ל: "l", מ: "m", ם: "m",
    נ: "n", ן: "n", ס: "s", ק: "k", ר: "r", ת: "t", ף: "f", צ: "tz", ץ: "tz",
  };
  return m[ch] ?? "";
}

interface HebLetter {
  ch: string;
  marks: string;
  geresh: boolean;
}

function splitHebWord(word: string): HebLetter[] {
  const out: HebLetter[] = [];
  for (const c of word) {
    if (HEB_POINT.test(c) || /[\u0591-\u05AF\u05BD\u05BF\u05C4\u05C5]/.test(c)) {
      if (out.length) out[out.length - 1].marks += c;
    } else if (GERESH.test(c) || c === "\u05F4") {
      if (out.length) out[out.length - 1].geresh = true;
    } else out.push({ ch: c, marks: "", geresh: false });
  }
  return out;
}

function pointedWord(letters: HebLetter[]): string {
  let out = "";
  letters.forEach((l, i) => {
    const vowel = [...l.marks].map((m) => HEB_VOWEL[m]).find(Boolean);
    const dagesh = l.marks.includes(DAGESH);
    // ו with a holam or a lone dagesh (shuruk) is the vowel itself.
    if (l.ch === "ו" && !vowel && dagesh && i > 0) return void (out += "u");
    if (l.ch === "ו" && l.marks.includes("\u05B9") && i > 0) return void (out += "o");
    // י after an i/e vowel, and an unpointed final ה, are silent vowel letters.
    if (l.ch === "י" && !l.marks && i > 0) return;
    if (l.ch === "ה" && !l.marks && i === letters.length - 1) return;
    const c = l.ch === "א" || l.ch === "ע" ? "" : hebConsonant(l.ch, dagesh, l.marks.includes(SIN_DOT), l.geresh);
    const v = vowel ?? (l.marks.includes(SHVA) && i === 0 ? "e" : "");
    out += c + v;
  });
  return out;
}

function unpointedWord(letters: HebLetter[]): string {
  // Each piece is a consonant ("c") or a vowel ("v"); vowels are filled in after.
  const parts: { s: string; kind: "c" | "v" }[] = [];
  const n = letters.length;
  for (let i = 0; i < n; i++) {
    const { ch, geresh } = letters[i];
    const first = i === 0;
    const last = i === n - 1;
    const next = letters[i + 1]?.ch;
    if (ch === "ו") {
      if (next === "ו") {
        parts.push({ s: "v", kind: "c" });
        i++;
      } else if (first) parts.push({ s: "ve", kind: "c" }); // the "and" prefix
      else parts.push({ s: last && letters[i - 1]?.ch === "נ" ? "u" : "o", kind: "v" });
      continue;
    }
    if (ch === "י") {
      if (next === "י") {
        parts.push({ s: first ? "y" : "ey", kind: "c" });
        i++;
      } else if (first) parts.push({ s: "y", kind: "c" });
      else parts.push({ s: "i", kind: "v" });
      continue;
    }
    if (ch === "א" || ch === "ע") {
      // A silent carrier: "a" where no other vowel letter follows.
      const nextIsVowel = next === "ו" || next === "י";
      if (!nextIsVowel && (first || last)) parts.push({ s: "a", kind: "v" });
      continue;
    }
    if (ch === "ה" && last && !first) {
      parts.push({ s: "a", kind: "v" });
      continue;
    }
    parts.push({ s: hebConsonant(ch, first, false, geresh), kind: "c" });
  }
  let out = "";
  parts.forEach((p, i) => {
    out += p.s;
    const nx = parts[i + 1];
    if (p.kind === "c" && nx?.kind === "c" && !p.s.endsWith("e") && !/^[aeiou]/.test(nx.s)) out += "a";
  });
  return out;
}

/** True when `text` holds Hebrew without vowel points — its Latin is a guess. */
export function hebrewIsGuess(text: string): boolean {
  if (!hasHebrew(text)) return false;
  return text
    .split(/[^\p{Script=Hebrew}\u05F3\u05F4'’]+/u)
    .some((w) => w && HEBREW.test(w) && !HEB_POINT.test(w));
}

/**
 * Romanizes the Hebrew words of `text`; everything else is kept. Each word
 * starts with a capital, as the owner's tags do ("Tel Aviv BaLayla").
 */
export function hebrewToLatin(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\p{Script=Hebrew}\u05F3\u05F4]+(?:['’`][\p{Script=Hebrew}]*)?/gu, (word) => {
      const letters = splitHebWord(word);
      const pointed = letters.some((l) => HEB_POINT.test(l.marks));
      const latin = pointed ? pointedWord(letters) : unpointedWord(letters);
      return latin ? latin[0].toUpperCase() + latin.slice(1) : "";
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** Lookup key: same name regardless of case, Unicode form or spacing. */
function key(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export interface NameMaps {
  toLatin: Map<string, string>;
  toCyrillic: Map<string, string>;
}

/**
 * Builds the lookup maps. `pairs` later in the list win, so the owner's own
 * entries (appended after the defaults) override a default spelling.
 */
export function buildNameMaps(pairs: NamePair[]): NameMaps {
  const toLatin = new Map<string, string>();
  const toCyrillic = new Map<string, string>();
  for (const p of pairs) {
    const c = p.cyrillic?.trim();
    const l = p.latin?.trim();
    if (!c || !l) continue;
    toLatin.set(key(c), l);
    toCyrillic.set(key(l), c);
  }
  return { toLatin, toCyrillic };
}

/** Default list + the owner's additions/overrides. */
export function mergedNameMaps(own: NamePair[] | undefined): NameMaps {
  return buildNameMaps([...DEFAULT_NAME_PAIRS, ...(own ?? [])]);
}

/**
 * Latin spelling of an artist: the official name if known, else
 * transliterated. A Chinese name is written family name + given name as one
 * word ("Zhou Jielun"), the way Chinese artists' own Latin names are.
 */
export function artistToLatin(
  artist: string,
  maps: NameMaps,
  genre?: string,
  language?: string,
  japanese?: boolean,
): string {
  const a = artist.normalize("NFC").trim();
  if (!hasNonLatin(a)) return a;
  const listed = maps.toLatin.get(key(a));
  if (listed) return listed;
  if (!(japanese ?? isJapaneseContext([a], genre, language))) {
    const name = chineseNameToLatin(a);
    if (name) return name;
  }
  return textToLatin(a, genre, language, undefined, japanese);
}

/**
 * Any text (title, album…) in Latin letters. With `maps`, a value that is in
 * the name list as a whole is spelled the listed way — the only reliable
 * source for Hebrew, and it lets the owner fix a title once for good.
 */
export function textToLatin(
  text: string,
  genre?: string,
  language?: string,
  maps?: NameMaps,
  japanese?: boolean,
): string {
  let t = text.normalize("NFC").trim();
  const listed = maps?.toLatin.get(key(t));
  if (listed) return listed;
  if (hasCyrillic(t)) t = transliterate(t, detectCyrLang(t, genre, language));
  if (hasHebrew(t)) t = hebrewToLatin(t);
  if (hasHangul(t)) t = koreanToLatin(t);
  if (hasGeorgian(t)) t = georgianToLatin(t);
  if (hasArmenian(t)) t = armenianToLatin(t);
  if (hasKana(t) || hasHan(t)) {
    t = (japanese ?? isJapaneseContext([t], genre, language)) ? japaneseToLatin(t) : chineseToLatin(t);
  }
  return t;
}

/**
 * Why a converted value can't be trusted, or null when it can: Hebrew
 * without vowel points, or Japanese kanji (kept as written — code can't tell
 * which reading a kanji has). Names in the list are always trusted.
 */
function guessNote(value: string, maps: NameMaps, japanese: boolean): string | null {
  if (maps.toLatin.has(key(value))) return null;
  if (hebrewIsGuess(value)) return "guessed: Hebrew has no vowels — check, edit, then tick";
  if (japanese && hasHan(value)) return "kanji kept: code can't read Japanese kanji — type the reading, then tick";
  return null;
}

const both = (latin: string, cyrillic: string | undefined) =>
  !cyrillic || key(latin) === key(cyrillic) ? latin : `${latin} / ${cyrillic}`;

/**
 * "Latin artist / Cyrillic artist - Latin title / Cyrillic title", built from
 * the tags as they are *before* any conversion (so the Cyrillic original is
 * still known). Null when there is no Cyrillic either way to add — a Latin
 * track by an artist with no known Cyrillic name gains nothing from it.
 */
export function buildSearchAlias(
  artist: string | undefined,
  title: string | undefined,
  maps: NameMaps,
  genre?: string,
  language?: string,
  scripts: readonly ScriptKind[] = ["cyrillic"],
): string | null {
  const a = (artist ?? "").normalize("NFC").trim();
  const t = (title ?? "").normalize("NFC").trim();
  const jp = isJapaneseContext([a, t], genre, language);
  let aPart: string;
  let added = false;
  if (hasScript(a, scripts)) {
    aPart = both(artistToLatin(a, maps, genre, language, jp), a);
    added = true;
  } else {
    // A Latin-tagged artist whose original name is known, in this button's script.
    const known = maps.toCyrillic.get(key(a));
    const orig = known && hasScript(known, scripts) ? known : undefined;
    aPart = both(a, orig);
    added = !!orig && aPart !== a;
  }
  let tPart = t;
  if (hasScript(t, scripts)) {
    tPart = both(textToLatin(t, genre, language, maps, jp), t);
    added = true;
  } else {
    const known = maps.toCyrillic.get(key(t));
    if (known && hasScript(known, scripts) && key(known) !== key(t)) {
      tPart = both(t, known);
      added = true;
    }
  }
  if (!added) return null;
  return [aPart, tPart].filter(Boolean).join(" - ");
}

/** Fields the alias may go into (all searched by Rekordbox; Comment also by Serato/Traktor). */
export const ALIAS_FIELDS = ["originalArtist", "album", "comment", "composer"] as const;
export type AliasField = (typeof ALIAS_FIELDS)[number];

export interface ScriptOptions {
  /** Which script this run converts; Cyrillic when left out. */
  scripts?: readonly ScriptKind[];
  /** Rewrite Cyrillic artist tags in Latin. */
  convertArtist: boolean;
  /** Rewrite Cyrillic titles in Latin too (on by default since settings v31, the owner's choice). */
  convertTitle: boolean;
  /** Field for the both-scripts search alias, or null for none. */
  aliasField: AliasField | null;
  maps: NameMaps;
}

/**
 * Preview rows for the selected tracks. An alias that would replace a
 * different, non-empty value starts unticked — that field may hold something
 * the owner wants (a real original artist, a comment).
 */
export function buildScriptPreview(
  paths: string[],
  tags: Record<string, TagData>,
  filenames: Record<string, string>,
  o: ScriptOptions,
): PendingChange[] {
  const rows: PendingChange[] = [];
  for (const path of paths) {
    const t = tags[path];
    if (!t) continue;
    const filename = filenames[path] ?? path.split(/[\\/]/).pop() ?? path;
    const row = (field: string, before: string, after: string, include: boolean, note?: string) =>
      rows.push({
        id: `${path}::script::${field}`,
        path,
        filename,
        field,
        before,
        after,
        include,
        changed: true,
        kind: "update",
        ...(note ? { note } : {}),
      });
    const artist = t.artist ?? "";
    const title = t.title ?? "";
    const scripts = o.scripts ?? ["cyrillic"];
    if (o.aliasField) {
      const alias = buildSearchAlias(artist, title, o.maps, t.genre, t.language, scripts);
      const before = (t[o.aliasField] ?? "").trim();
      if (alias && before !== alias) {
        const replaces = before !== "" && !looksLikeAlias(before);
        row(o.aliasField, t[o.aliasField] ?? "", alias, !replaces, replaces ? `search alias; replaces "${before}"` : "search alias");
      }
    }
    // A Hebrew spelling guessed without vowels, or Japanese with kanji left
    // in, is offered, never applied unasked: edit it in the preview (or add
    // it to the name list) and tick it.
    const jp = isJapaneseContext([artist, title], t.genre, t.language);
    const add = (field: string, value: string, after: string) => {
      const guess = guessNote(value, o.maps, jp);
      const note = o.maps.toLatin.has(key(value)) ? "official spelling" : (guess ?? "transliterated");
      row(field, value, after, !guess, note);
    };
    if (o.convertArtist && hasScript(artist, scripts)) {
      add("artist", artist, artistToLatin(artist, o.maps, t.genre, t.language, jp));
    }
    if (o.convertTitle && hasScript(title, scripts)) {
      add("title", title, textToLatin(title, t.genre, t.language, o.maps, jp));
    }
  }
  return rows;
}

/** A value this feature wrote before ("X / Х - Y / У"), safe to refresh. */
function looksLikeAlias(value: string): boolean {
  return / \/ /.test(value) && hasNonLatin(value) && /[A-Za-z]/.test(value);
}

/** "Кириллица = Latin" per line (the Settings text box). Blank and malformed lines are skipped. */
export function parseNamePairs(text: string): NamePair[] {
  const out: NamePair[] = [];
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i < 0) continue;
    const a = line.slice(0, i).trim();
    const b = line.slice(i + 1).trim();
    if (!a || !b) continue;
    // Either order works: whichever side has Cyrillic or Hebrew is the original.
    if (hasNonLatin(a) && !hasNonLatin(b)) out.push({ cyrillic: a, latin: b });
    else if (hasNonLatin(b) && !hasNonLatin(a)) out.push({ cyrillic: b, latin: a });
  }
  return out;
}

export function formatNamePairs(pairs: NamePair[]): string {
  return pairs.map((p) => `${p.cyrillic} = ${p.latin}`).join("\n");
}

export function normalizeNamePairs(raw: unknown): NamePair[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (p): p is NamePair =>
      !!p && typeof p === "object" && typeof (p as NamePair).cyrillic === "string" && typeof (p as NamePair).latin === "string",
  );
}

/**
 * Official Latin spellings, collected from the owner's library (2026-11-29).
 * "Cyrillic|Latin". Where an artist has several Latin tags in the wild, the
 * one listed LAST for a Cyrillic name is what conversion writes, and every
 * Latin spelling listed maps back to the Cyrillic one for the alias.
 */
const DEFAULT_PAIRS_TEXT = `
Макс Корж|Max Korzh
Элджей|Eldzhey
Пошлая Молли|Poshlaya Molly
Время И Стекло|Vremya I Steklo
Скрябін|Skryabin
Иван Дорн|Ivan Dorn
Егор Крид|Egor Kreed
Потап И Настя|Potap & Nastya
Тік|TIK
Кажанна|Kazhanna
Степан Гіга|Stepan Giga
Дети Rave|Deti Rave
Клава Кока|Klava Koka
Скриптонит|Scriptonite
Дискотека Авария|Diskoteka Avariya
Андрей Губин|Andrey Gubin
Грибы|Griby
Тима Белорусских|Tima Belorusskih
Нурминский|Nurminsky
Руки Вверх|Ruki Vverh
Оля Полякова|Olya Polyakova
Океан Ельзи|Okean Elzy
Воплі Відоплясова|Vopli Vidopliassova
Бумбокс|Bumbox
Мандри|Mandry
Тіна Кароль|Tina Karol
Злата Огневич|Zlata Ognevich
Звери|Zveri
Леша Свик|Lesha Svik
Филипп Киркоров|Filipp Kirkorov
Артур Пирожков|Arthur Pirozhkov
Артем Пивоваров|Artem Pivovarov
Макс Барских|Max Barskih
Лсп|LSP
ЛСП|lsp
ЛСП|LSP
Алла Пугачёва|Alla Pugacheva
Виа Гра|VIA Gra
Ган Вест|Ganvest
Ганвест|Ganvest
Иванушки International|Ivanushki International
Ленинград|Leningrad
Ласковый Май|Laskovy May
Король И Шут|Korol I Shut
Монеточка|Monetochka
Мукка|Mukka
Мэйби Бэйби|Maybe Baby
Мальбэк|Malbec
Хаски|Husky
Тайпан|Taipan
Скай|Skai
Руслана|Ruslana
София Ротару|Sofia Rotaru
Потап|Potap
Фабрика|Fabrika
Чаян Фамали|Chayan Famali
Дима Билан|Dima Bilan
Жанна Фриске|Zhanna Friske
Кристина Орбакайте|Kristina Orbakaite
Юрий Шатунов|Yuri Shatunov
Сати Казанова|Sati Kazanova
Мари Краймбрери|Mari Kraimbrery
Даня Милохин|Danya Milokhin
Мс Хованский|MC Khovansky
Михей И Джуманджи|Mikhey & Dzhumandzhi
Мэвл|Mavl
Эндшпиль|Endshpil
Винтаж|Vintage
Аигел|AIGEL
Джаро N Ханза|Dzharo & Khanza
Джаро|Dzharo
Группа "Градусы"|Gradusy
Серёга|Seryoga
Стас Михайлов|Stas Mikhaylov
Бьянка|Bianka
Олександр Пономарьов|Oleksandr Ponomariov
Віктор Павлік|Viktor Pavlik
Нікіта Кісельов|Nikita Kiselov
Тоня Матвієнко|Tonya Matvienko
Христина Соловій|Khrystyna Soloviy
Оля Цибульська|Olya Tsibulska
Наталія Могилевська|Natalia Mogilevska
Наталія Валевська|Natalia Valevska
Ліл Чіпсік|Lil Chipsik
Міша Правильний|Misha Pravylnyi
Анна Трінчер|Anna Trincher
Андрій Хливнюк|Andriy Khlyvnyuk
Гурт Vip|VIP
Гурт Будьмо|Budmo
Гурт Зоряна Ніч|Zoriana Nich
Гурт Козятинські Козаки|Koziatynski Kozaky
Гурт Селиські Гудаки|Selyski Hudaky
Размер Проджект|Razmer Project
Шугар|Shugar
Мы|MY
Miyagi N Эндшпиль|Miyagi & Endshpil
Fiїnka|Fiinka
100Лиця|100lytsia
100лиця|100lytsia
Анжелика Варум|Angelika Varum
Ани Лорак|Ani Lorak
Банд’эрос|Banderos
Банд'эрос|Banderos
Евгений Холмский|Evgeniy Kholmskiy
Игорёк|Igorek
Лариса Черникова|Larisa Chernikova
Николай С|Nikolay S
Света|Sveta
Татьяна Буланова|Tatiana Bulanova
Алексеев|Alekseev
Алёна Омаргалиева|Alena Omargalieva
Альона Альона|Alyona Alyona
Анка|Anka
Анна Асти|Anna Asti
Артик & Асти|Artik N Asti
Артик & Асти|Artik & Asti
Биттуев|Bittuev
Дан Балан|Dan Balan
Деркач Володимир|Derkach Volodymyr
Дорофєєва|Dorofeeva
Древо|Drevo
Дубки|Dubky
Дзідзьо|Dzidzio
Эстрадарада|Estradarada
Фейс|Face
Федук|Feduk
Гайтана|Gaitana
Галибри|Galibri
Галибри & Мавик|Galibri N Mavik
Голубенко|Golubenko
Хаммали|Hammali
Хаммали & Наваи|Hammali N Navai
Іван Люлєнов|Ivan Liulenov
Іван Наві|Ivan Navi
Джах Халиб|Jah Khalib
Калуш|Kalush
Калуш Оркестра|Kalush Orchestra
Казка|Kazka
Клавдія Петрівна|Klavdia Petrivna
Лама|Lama
Лида|Lida
Лобода|Loboda
Лотоцький|Lototskiy
Мамаріка|Mamarika
Маркул|Markul
Миа Бойка|Mia Boyka
Монатик|Monatik
Моргенштерн|Morgenshtern
Мистер Кредо|Mr Credo
Натан|Natan
Нилетто|Niletto
Настя Каменских|Nk
НЛО|Nlo
Нюша|Nyusha
Парфенюк|Parfeniuk
Пацики з Франика|Patsyki Z Franeka
Фараон|Pharaoh
Рауф & Фаик|Rauf N Faik
Рефлекс|Reflex
Серебро|Serebro
Скидан|Skydan
Танир & Тёмча|Tanir N Tyomcha
Тарабарова|Tarabarova
Тату|Tatu
Таянна|Tayanna
Вєрка Сердючка|Verka Serduchka
Володимир Сохта|Volodymyr Sokhta
Захарченко|Zakharchenko
Матранг|Matrang
Кизару|Kizaru
Яникс|Yanix
Т-Фест|T-Fest
Меловін|Melovin
Велбой|Wellboy
Джеррі Хейл|Jerry Heil
Многознаал|Mnogoznaal
Мияги & Эндшпиль|Miyagi & Endshpil
Диджей Смэш|Dj Smash
ГСПД|Gspd
אגם בוחבוט|Agam Buhbut
דודו אהרון|Dudu Aharon
עדן אלנה|Eden Alene
עדן חסון|Eden Hason
עדן בן זקן|Eden Ben Zaken
אליעד|Eliad
גל מלכה|Gal Malka
חיים משה|Haim Moshe
הראל חצב|Harel Hazav
כפיר צפריר|Kfir Tzafrir
נס וסטילה|Ness Ve Stilla
נס וסטילה|Ness N Stilla
אופק אדנק|Ofek Adanek
עומר אדם|Omer Adam
ששון איפרם שאולוב|Sasson Iram Shaulov
שחר סאול|Shahar Saul
סטטיק|Static
אייל גולן|Eyal Golan
שרית חדד|Sarit Hadad
נועה קירל|Noa Kirel
עידן רייכל|Idan Raichel
עידן עמדי|Idan Amedi
קובי פרץ|Kobi Peretz
משה פרץ|Moshe Peretz
נדב גדג'|Nadav Guedj
אנה זק|Anna Zak
בני פרידמן|Benny Friedman
רן דנקר|Ran Danker
רוני דואני|Roni Duani
נורוז|Noroz
מזל|Mazal
방탄소년단|BTS
블랙핑크|BLACKPINK
아이유|IU
싸이|PSY
빅뱅|BIGBANG
지드래곤|G-Dragon
트와이스|TWICE
뉴진스|NewJeans
소녀시대|Girls' Generation
에스파|aespa
세븐틴|SEVENTEEN
스트레이 키즈|Stray Kids
엑소|EXO
르세라핌|LE SSERAFIM
아이브|IVE
태연|Taeyeon
페기 구|Peggy Gou
宇多田ヒカル|Hikaru Utada
米津玄師|Kenshi Yonezu
あいみょん|Aimyon
椎名林檎|Sheena Ringo
坂本龍一|Ryuichi Sakamoto
中島みゆき|Miyuki Nakajima
安室奈美恵|Namie Amuro
浜崎あゆみ|Ayumi Hamasaki
竹内まりや|Mariya Takeuchi
山下達郎|Tatsuro Yamashita
松原みき|Miki Matsubara
菊池桃子|Momoko Kikuchi
大貫妙子|Taeko Onuki
杏里|Anri
久石譲|Joe Hisaishi
藤井風|Fujii Kaze
真夜中のドア〜stay with me|Mayonaka no Door ~ Stay With Me
周杰倫|Jay Chou
周杰伦|Jay Chou
鄧紫棋|G.E.M.
邓紫棋|G.E.M.
王菲|Faye Wong
林俊傑|JJ Lin
林俊杰|JJ Lin
蔡依林|Jolin Tsai
陳奕迅|Eason Chan
陈奕迅|Eason Chan
張學友|Jacky Cheung
张学友|Jacky Cheung
鄧麗君|Teresa Teng
邓丽君|Teresa Teng
五月天|Mayday
`;

export const DEFAULT_NAME_PAIRS: NamePair[] = DEFAULT_PAIRS_TEXT.trim()
  .split("\n")
  .map((l) => l.split("|"))
  .filter((p) => p.length === 2)
  .map(([cyrillic, latin]) => ({ cyrillic: cyrillic.trim(), latin: latin.trim() }));

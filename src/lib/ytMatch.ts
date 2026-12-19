import type { AudioFile, PlaylistEntry, TagData } from "../types";

/**
 * Matches a fetched YouTube Music playlist (see `fetch_ytmusic_playlist`)
 * against the collection. yt-dlp's flat-playlist fetch only reliably gives a
 * title, a duration and a video id — not separate artist/track/album fields,
 * even for videos on an artist's own channel (confirmed empirically against
 * real playlists before writing this) — so matching works from the title
 * text and duration alone, the same way a person would eyeball it.
 *
 * Three things make this better than a plain "best fuzzy score wins":
 *
 * 1. **Every identity a file has is compared, not just its tags.** A track
 *    whose tags were never cleaned still has a filename, and one that *was*
 *    cleaned still carries its pre-clean "stem | | artist | | title | | year"
 *    searchable backup (see `build_searchable_backup` in files.rs) — often
 *    the only place the original YouTube-ish spelling survives.
 * 2. **Mix/version awareness.** "Song (Artist Remix)" and "Song" are
 *    different recordings; edit distance barely notices, so the distinctive
 *    part of a version qualifier is scored separately and can veto a match.
 * 3. **Global one-to-one assignment.** Each library file can back at most one
 *    playlist entry, so two near-identical entries can't both claim it — the
 *    stronger pairing wins and the weaker one falls through to its own next
 *    best candidate.
 */

/** Common video-title clutter that has nothing to do with the track's real
 * name — stripped before splitting/comparing so it doesn't drag the score
 * down. Deliberately conservative: only well-known suffixes, not a general
 * "guess what's noise" heuristic. */
const NOISE_PATTERNS: RegExp[] = [
  /\(\s*official\s*(music\s*)?video\s*\)/gi,
  /\(\s*official\s*(lyric[s]?\s*)?(video|audio)\s*\)/gi,
  /\(\s*lyric[s]?\s*(video)?\s*\)/gi,
  /\(\s*audio\s*\)/gi,
  /\(\s*visualizer\s*\)/gi,
  /\(\s*4k\s*remaster(ed)?\s*\)/gi,
  /\[\s*official\s*(music\s*)?video\s*\]/gi,
  /\[\s*lyric[s]?\s*(video)?\s*\]/gi,
  /\[\s*hd\s*\]/gi,
  /\[\s*4k\s*\]/gi,
];

/**
 * Drops featured-artist credits from a title — "(feat. Ciscaux & Wassup
 * Rocker)", "[ft. X]", a trailing "feat. X" — for the *title* comparison
 * only. YouTube puts every guest in the title while a library file is
 * usually tagged just "Dance", so the guests' names alone dragged a correct
 * match (1nonly "DANCE! (feat. Ciscaux & Wassup Rocker)" vs "Dance") down to
 * 81%, under the auto-accept bar. Guests are an artist-side fact anyway.
 */
export function stripFeaturing(title: string): string {
  return title
    .replace(/[([]\s*(?:feat|ft|featuring|with)\b\.?[^)\]]*[)\]]/gi, " ")
    .replace(/\s(?:feat|ft|featuring)\b\.?\s.*$/i, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTitleNoise(title: string): string {
  let cleaned = title;
  for (const re of NOISE_PATTERNS) cleaned = cleaned.replace(re, " ");
  return cleaned.replace(/\s+/g, " ").trim();
}

/**
 * Folds a string down for comparison: diacritics stripped (the same NFKD
 * approach the filename sanitizers use), lowercased, punctuation collapsed
 * to spaces, whitespace normalized.
 *
 * Letters of *every* script are kept. This used to keep only a-z and 0-9,
 * which deleted Cyrillic outright: "Anna Asti — Царица" became "anna asti"
 * and matched any Anna Asti track at 100%, while an all-Cyrillic name became
 * the empty string and was never found at all.
 *
 * Two stylings are folded because token comparison can't see through them:
 * dotted initials ("D.J. Smash" = "DJ Smash", "R.E.M." = "REM") and a dollar
 * sign used as an S ("GAYAZOV$ BROTHER$", "A$AP").
 *
 * A third: an ampersand between two single letters is the word "n", and the
 * letters run together — "S&M", "S & M", "SNM" and "S N M" (all four are in
 * the owner's library for the same Rihanna song) fold to "snm", "R&B" to
 * "rnb". Without it YouTube's "S&M" read as the tokens "s m" and lost to
 * Rihanna "SOS" on edit distance.
 */
export function normalizeForMatch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/(?<![\p{L}\p{N}])\p{L}(?:\.\p{L})+(?![\p{L}\p{N}])/gu, (m) => m.replace(/\./g, ""))
    .replace(/(?<=\p{L})\$/gu, "s")
    .replace(/(?<![\p{L}\p{N}])(\p{L})\s*&\s*(\p{L})(?![\p{L}\p{N}])/gu, "$1n$2")
    .replace(/\bfeat\.?\b|\bft\.?\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    // "S N M": a run of three or more lone letters is one spelled-out word.
    .replace(/(?<![\p{L}\p{N}])\p{L}(?: \p{L}){2,}(?![\p{L}\p{N}])/gu, (m) => m.replace(/ /g, ""))
    .trim();
}

function tokens(value: string): string[] {
  const n = normalizeForMatch(value);
  return n ? n.split(" ") : [];
}

/*
 * ── Transliteration folding ────────────────────────────────────────────────
 *
 * The owner's library spells Russian/Ukrainian (and Hebrew) songs both ways:
 * some files are tagged "Максим - Трудный возраст", others "Maksim - Trudnyy
 * Vozrast", and a YouTube Music playlist can use either. Without folding,
 * the two spellings share no characters and the right file never even gets
 * offered.
 *
 * Cyrillic: both scripts are folded to one loose Latin spelling, so
 * "Трудный", "Trudnyy", "Trudniy" and "Trudnij" all read "trudni", and
 * "Царица" / "Tsaritsa" / "Tzaritsa" / "Carica" all read "carica". The Latin
 * rules run on every string (both sides of every comparison), so two Latin
 * spellings that were already equal stay equal — the fold can only bring
 * near-misses closer, never push an exact match apart.
 *
 * Hebrew is written without vowels, so "אני אוהב אותך" and "Ani Ohev Otach"
 * can't be compared letter for letter. Every string also gets a consonant
 * *skeleton* ("n hb th" for both), and a Hebrew-script string is compared to a
 * non-Hebrew one by skeleton only — never Latin to Latin, where dropping the
 * vowels would blur "Bad" into "Bed".
 */

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "io", ж: "zh", з: "z",
  и: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sh",
  ъ: "", ы: "i", ь: "", э: "e", ю: "iu", я: "ia",
  // Ukrainian / Belarusian extras.
  і: "i", ї: "i", є: "e", ґ: "g", ў: "u",
};

/** Ukrainian-only letters — a string carrying one is Ukrainian, where "г" is
 * an H ("Гарна" → "Harna"), not the Russian G. */
const UKRAINIAN_MARKERS = /[іїєґ]/i;

const HEBREW = /[א-ת]/;

const HEBREW_TO_LATIN: Record<string, string> = {
  א: "", ב: "b", ג: "g", ד: "d", ה: "h", ז: "z", ח: "h", ט: "t", י: "",
  כ: "k", ך: "k", ל: "l", מ: "m", ם: "m", נ: "n", ן: "n", ס: "s", ע: "",
  פ: "p", ף: "p", צ: "c", ץ: "c", ק: "k", ר: "r", ש: "sh", ת: "t",
};

/** One Hebrew word to consonants. Vav is a consonant only word-initially
 * (the "and" prefix) or doubled; otherwise it is the vowel o/u. A word-final
 * he is the vowel a/e ("אהבה" = ahava). Alef, ayin and yod carry vowels. */
function hebrewWord(word: string): string {
  let out = "";
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    if (ch === "ו") {
      if (word[i + 1] === "ו") {
        out += "v";
        i++;
      } else if (i === 0) out += "v";
      continue;
    }
    if (ch === "ה" && i === word.length - 1 && i > 0) continue;
    out += HEBREW_TO_LATIN[ch] ?? ch;
  }
  return out;
}

/*
 * Persian (and Arabic) script works like Hebrew for matching: short vowels
 * aren't written, so "مبارکه" and "Mobarakeh" only agree on their consonants
 * ("mbrh" both). Clients send Persian lists typed in Latin letters, while
 * files from Persian sources are often tagged in Persian script — without
 * this the two never even reached the shortlist.
 */
const PERSIAN = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

const PERSIAN_TO_LATIN: Record<string, string> = {
  ا: "a", آ: "a", أ: "a", إ: "i", ٱ: "a", ب: "b", پ: "p", ت: "t", ث: "s", ج: "j",
  چ: "ch", ح: "h", خ: "kh", د: "d", ذ: "z", ر: "r", ز: "z", ژ: "zh", س: "s",
  ش: "sh", ص: "s", ض: "z", ط: "t", ظ: "z", ع: "", غ: "gh", ف: "f", ق: "gh",
  ک: "k", ك: "k", گ: "g", ل: "l", م: "m", ن: "n", ی: "i", ي: "i", ى: "i",
  ئ: "i", ؤ: "u", ء: "", ة: "",
};

/** One Persian word to Latin letters. Vav is the consonant v at the start of
 * a word and otherwise the vowel o/u; on its own it is the word "o" ("and",
 * as in "Hezar o Yek Shab"). A word-final he after a letter is the silent
 * e/eh ending ("مبارکه" = Mobarakeh). */
function persianWord(word: string): string {
  if (word === "و") return "o";
  let out = "";
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    if (ch === "و") {
      out += i === 0 ? "v" : "u";
      continue;
    }
    if ((ch === "ه" || ch === "ھ") && i === word.length - 1 && i > 0) continue;
    if (ch === "ه" || ch === "ھ") {
      out += "h";
      continue;
    }
    out += PERSIAN_TO_LATIN[ch] ?? ch;
  }
  return out;
}

/** Script-level transliteration, run on the raw string before
 * `normalizeForMatch` (which would otherwise fold й→и and ё→е first). */
function transliterate(value: string): string {
  // Apostrophes mark a soft sign or the Ukrainian apostrophe inside a word
  // ("Lyubov'", "м'ята"); left in, they split one word into two tokens.
  let s = value.toLowerCase().replace(/['’ʼ`]/g, "");
  if (/\p{Script=Cyrillic}/u.test(s)) {
    const ukrainian = UKRAINIAN_MARKERS.test(s);
    s = s.replace(/\p{Script=Cyrillic}/gu, (ch) =>
      ch === "г" && ukrainian ? "h" : (CYRILLIC_TO_LATIN[ch] ?? ch),
    );
  }
  if (HEBREW.test(s)) {
    s = s
      .replace(/[֑-ׇ׳״]/g, "") // niqqud, cantillation, geresh, gershayim
      .replace(/[א-ת]+/g, hebrewWord);
  }
  if (PERSIAN.test(s)) {
    s = s
      .normalize("NFKC") // presentation forms (ﻣﺒﺎﺭﮐﻪ) back to base letters
      .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // harakat, superscript alef, tatweel
      .replace(/\u200C/g, "") // ZWNJ joins one word ("می‌خوام" is typed "mikham")
      .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u0621-\u064A\u0671-\u06D3\u06FA-\u06FF]+/g, persianWord);
  }
  return s;
}

/** Folds the common alternative Latin spellings of one Cyrillic letter to a
 * single form. Input is already `normalizeForMatch`ed (lowercase, tokens). */
function latinFold(s: string): string {
  return s
    .replace(/shch|sch/g, "sh") // щ
    .replace(/tch/g, "ch") // ч, German/French style
    .replace(/dzh/g, "j") // дж
    .replace(/kh/g, "h") // х
    .replace(/t[sz]/g, "c") // ц
    .replace(/x/g, "ks")
    .replace(/w/g, "v")
    .replace(/y/g, "i") // ы, й, и (Ukrainian), я/ю/ё's leading Y
    .replace(/(?<=[aeiou])j|j(?=[aeiou])/g, "i") // й / я / ю / є written with J
    .replace(/ie/g, "e") // е / є written "ye"
    .replace(/i{2,}/g, "i"); // "Trudnyy" → "trudnii" → "trudni"
}

/** The folded comparison key for a string: what every matcher comparison
 * actually works on. */
export function foldForMatch(value: string): string {
  return latinFold(normalizeForMatch(transliterate(value)));
}

/** Consonant skeleton of a folded string, for Hebrew/Persian ↔ Latin comparison only. */
function skeletonize(norm: string): string {
  const out: string[] = [];
  for (const word of norm.split(" ")) {
    const w = word
      .replace(/(?<=[aeiou])h$/, "") // "Torah" — the same silent final he
      .replace(/sh/g, "s")
      .replace(/ch/g, "h")
      .replace(/ph/g, "p")
      .replace(/[kq]/g, "h") // ח / כ / ק are written k, ch, kh or h
      .replace(/[vb]/g, "b") // ב is b or v
      .replace(/f/g, "p") // פ is p or f
      .replace(/j/g, "g") // ג׳
      .replace(/[aeiou]/g, "")
      .replace(/(.)\1+/g, "$1");
    if (w) out.push(w);
  }
  return out.join(" ");
}

/** Splits a video title on an "Artist - Title"-style separator, for the
 * *matcher's* internal scoring only — never for display or artist
 * resolution (see `buildWanted`). Requires whitespace around the dash so
 * hyphenated names survive: "Jay-Z", "A-ha - Take On Me", "T-Pain",
 * "Ne-Yo" are never split on the hyphen inside the name. Colon is no longer
 * treated as a separator — it produced too many false splits ("Low (feat.
 * T-Pain)" style titles have no colon, but plenty of real titles do, e.g.
 * "Chapter 1: Intro"). */
export function splitArtistTitle(rawTitle: string): { artist: string | null; title: string } {
  const cleaned = stripTitleNoise(rawTitle);
  const m = cleaned.match(/^(.{1,80}?)\s+[-–—]\s+(.{1,120})$/);
  if (m && m[1].trim() && m[2].trim()) {
    return { artist: m[1].trim(), title: m[2].trim() };
  }
  return { artist: null, title: cleaned };
}

/**
 * Levenshtein distance, but giving up as soon as it provably exceeds `max`.
 *
 * Only cells within `max` of the diagonal can still lead to a distance of
 * `max` or less, so the inner loop walks that band instead of the whole row,
 * and the whole thing bails the moment an entire row is over budget. For the
 * overwhelmingly common case — a playlist entry against a track that has
 * nothing to do with it — this returns after a couple of rows rather than
 * filling a 30x30 table.
 *
 * Returns the exact distance when it is <= `max`, otherwise any value > `max`.
 */
function levenshteinWithin(a: string, b: string, max: number): number {
  const la = a.length;
  const lb = b.length;
  const over = max + 1;
  if (la - lb > max || lb - la > max) return over;
  if (max <= 0) return a === b ? 0 : over;

  let prev = new Array<number>(lb + 1);
  let curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j > max ? over : j;

  for (let i = 1; i <= la; i++) {
    const from = i - max > 1 ? i - max : 1;
    const to = i + max < lb ? i + max : lb;
    curr[0] = i > max ? over : i;
    // Everything left of the band is unreachable within budget; the insert
    // term reads curr[j-1], so the cell just before the band must say so.
    if (from > 1) curr[from - 1] = over;
    let rowMin = over;
    const ca = a.charCodeAt(i - 1);
    for (let j = from; j <= to; j++) {
      const sub = prev[j - 1] + (ca === b.charCodeAt(j - 1) ? 0 : 1);
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      let v = sub < del ? sub : del;
      if (ins < v) v = ins;
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    // Same for everything right of the band, which the next row reads as
    // prev[j] and prev[j-1].
    for (let j = to + 1; j <= lb; j++) curr[j] = over;
    if (rowMin > max) return over;
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[lb];
}

/** Levenshtein edit distance, iterative two-row DP — fine for track-title-length strings. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  let curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

/**
 * A string reduced, once, to everything the comparators need.
 *
 * Matching a playlist is inherently quadratic — every entry against every
 * track — so the per-pair cost is what decides whether the screen stalls.
 * A 70-entry playlist against a 4,149-track library is ~290k pairs and
 * several comparisons each; re-normalizing and re-tokenizing both strings
 * inside every one of those took ~16 seconds. Each string is now prepared
 * once and the pair comparison works on the result.
 */
export interface Prepared {
  norm: string;
  len: number;
  tokens: string[];
  /** token -> occurrences, for the order-insensitive overlap. */
  counts: Map<string, number>;
  /** Sum of token weights, the denominator of that overlap. */
  weight: number;
  /** Character histogram over `ALPHABET`, for the edit-distance lower bound. */
  chars: Int32Array;
  /** The source was written in a script without short vowels — Hebrew or
   * Persian/Arabic — so only its consonant skeleton compares with Latin. */
  abjad: boolean;
  /** Consonant skeleton (see `skeletonize`); null on a skeleton itself. */
  skel: Prepared | null;
}

/** a-z, 0-9, space, then 32 shared buckets for every other script. Characters
 * sharing a bucket only make the histogram bound looser, never wrong; 32 gives
 * each letter of the basic Cyrillic alphabet its own. */
const ALPHABET = 69;

function charBucket(code: number): number {
  if (code >= 97 && code <= 122) return code - 97; // a-z
  if (code >= 48 && code <= 57) return 26 + code - 48; // 0-9
  if (code === 32) return 36;
  return 37 + (code & 31);
}

export function prepare(value: string): Prepared {
  const norm = foldForMatch(value);
  const p = prepareNorm(norm, false, null);
  p.abjad = HEBREW.test(value) || PERSIAN.test(value);
  p.skel = prepareNorm(skeletonize(norm), false, null);
  return p;
}

function prepareNorm(norm: string, abjad: boolean, skel: Prepared | null): Prepared {
  const toks = norm ? norm.split(" ") : [];
  const counts = new Map<string, number>();
  let weight = 0;
  for (const t of toks) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
    weight += t.length > 1 ? t.length : 1;
  }
  const chars = new Int32Array(ALPHABET);
  for (let i = 0; i < norm.length; i++) chars[charBucket(norm.charCodeAt(i))]++;
  return { norm, len: norm.length, tokens: toks, counts, weight, chars, abjad, skel };
}

/** A skeleton match is weaker evidence than a full spelling match (no vowels
 * to disagree on), so it never quite reaches 1.0 on its own. */
const SKELETON_FACTOR = 0.97;

/** Hebrew or Persian script on exactly one side: only the skeletons are comparable. */
function crossScript(a: Prepared, b: Prepared): boolean {
  return a.abjad !== b.abjad && a.skel !== null && b.skel !== null;
}

/** 0-1 similarity ratio from edit distance, normalized by the longer string's length. */
export function stringSimilarity(a: string, b: string): number {
  const na = foldForMatch(a);
  const nb = foldForMatch(b);
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  const maxLen = Math.max(na.length, nb.length);
  return 1 - levenshtein(na, nb) / maxLen;
}

function preparedTokenSimilarity(a: Prepared, b: Prepared): number {
  if (!a.tokens.length && !b.tokens.length) return 1;
  if (!a.tokens.length || !b.tokens.length) return 0;
  // Walk the smaller token set; the intersection is symmetric either way.
  const small = a.counts.size <= b.counts.size ? a : b;
  const large = small === a ? b : a;
  let inter = 0;
  for (const [t, c] of small.counts) {
    const other = large.counts.get(t);
    if (other !== undefined) inter += (c < other ? c : other) * (t.length > 1 ? t.length : 1);
  }
  if (!inter) return 0;
  const coverA = inter / a.weight;
  const coverB = inter / b.weight;
  return (2 * coverA * coverB) / (coverA + coverB);
}

/**
 * A lower bound on the edit distance, from the character histograms: every
 * character present in one string and not the other costs at least one edit,
 * and a single edit fixes at most one of them.
 */
function levLowerBound(a: Prepared, b: Prepared): number {
  let da = 0;
  let db = 0;
  for (let i = 0; i < ALPHABET; i++) {
    const d = a.chars[i] - b.chars[i];
    if (d > 0) da += d;
    else db -= d;
  }
  return da > db ? da : db;
}

/**
 * Order-insensitive, length-weighted token overlap (an F1 of how much of
 * each side the other covers). Longer tokens count for more, so "Rihanna"
 * agreeing matters far more than "the" agreeing — which is exactly what
 * edit distance gets wrong on "Artist - Title" vs "Title - Artist" and on
 * titles carrying an extra featured artist.
 */
export function tokenSimilarity(a: string, b: string): number {
  return preparedTokenSimilarity(prepare(a), prepare(b));
}

/**
 * Best of edit-distance and token-overlap similarity — they fail on
 * opposite kinds of difference, so taking the better of the two is more
 * stable than either alone or than averaging them.
 *
 * The edit-distance half is the expensive one (an O(n·m) DP), so it is
 * skipped whenever the histogram bound proves it cannot beat the token
 * score that is already in hand. That is a pruning bound, not an
 * approximation: the returned value is identical either way, which
 * `equivalent_to_the_unpruned_definition` checks against a naive
 * implementation.
 */
export function preparedTextSimilarity(a: Prepared, b: Prepared, minUseful = 0): number {
  if (crossScript(a, b)) {
    return SKELETON_FACTOR * preparedTextSimilarity(a.skel!, b.skel!, minUseful / SKELETON_FACTOR);
  }
  if (!a.len && !b.len) return 1;
  if (!a.len || !b.len) return 0;
  const tok = preparedTokenSimilarity(a, b);
  const maxLen = a.len > b.len ? a.len : b.len;

  // The histogram bound alone often settles it without touching the DP.
  if (1 - levLowerBound(a, b) / maxLen <= tok) return tok;

  // Two independent reasons the exact distance can stop being interesting:
  // it can no longer beat the token score, or it can no longer reach a score
  // the caller would do anything with. Either one caps how far the DP needs
  // to go, so take the tighter.
  const byToken = Math.ceil((1 - tok) * maxLen);
  const byFloor = Math.floor((1 - minUseful) * maxLen);
  const cutoff = byToken < byFloor ? byToken : byFloor;

  const d = levenshteinWithin(a.norm, b.norm, cutoff);
  if (d > cutoff) return tok; // provably <= tok, or provably below minUseful
  const lev = 1 - d / maxLen;
  return lev > tok ? lev : tok;
}

export function textSimilarity(a: string, b: string): number {
  return preparedTextSimilarity(prepare(a), prepare(b));
}

/** Words that mark a parenthetical as a *version* qualifier rather than part
 * of the track name ("(Tale Of Us Remix)", "(Extended Mix)"). */
const VERSION_WORDS = new Set([
  "remix", "mix", "edit", "extended", "radio", "club", "dub", "instrumental",
  "vip", "bootleg", "live", "acoustic", "remaster", "remastered", "version",
  "original", "rework", "flip", "mashup", "reprise", "cover", "demo", "rmx",
  "cut", "bonus", "unplugged", "intro", "outro",
  "ремикс", "кавер", "версия",
]);

/** Version words so common they say nothing about *which* version this is —
 * "(Original Mix)" and a bare title are the same recording, so these never
 * make two titles look like different mixes on their own. */
const GENERIC_VERSION_WORDS = new Set([
  "original", "mix", "version", "audio", "edit", "radio", "single", "album",
  "master", "remaster", "remastered", "hd", "hq", "full", "official", "версия",
  // DJ-pool edit labels. "God's Plan (Intro - Dirty)", "Push Up (Short
  // Version)", "(Quick Hit Clean)" are the same song cut for a DJ, and the
  // owner's library is full of them: as distinctive words they cost a right
  // match the 0.82 one-sided-version factor and sent it to "confirm".
  "intro", "outro", "dirty", "clean", "explicit", "censored", "short", "quick", "hit",
]);

/**
 * The title with its bracketed subtitles removed, for the title-to-title
 * comparison: "Tokyo Drift (Fast & Furious)" → "Tokyo Drift", "Hey Baby (Drop
 * It to the Floor)" → "Hey Baby". YouTube Music titles carry these and a
 * tagged file usually doesn't (or the other way round), and the extra words
 * alone pushed right matches to 44–54%. Version qualifiers go too: whether
 * two versions agree is `versionFactor`'s job, which still runs.
 *
 * A group with a digit or a part/volume word stays — "(Part 2)", "(Pt. II)",
 * "(2019)" name a different track, not a subtitle.
 */
export function coreTitle(title: string): string {
  const core = title
    .replace(/[([]([^)\]]{1,80})[)\]]/g, (whole, inner: string) =>
      /\d|\b(?:part|pt|vol|volume|chapter|ch|ii|iii|iv)\b/i.test(inner) ? whole : " ",
    )
    .replace(/\s+/g, " ")
    .trim();
  return core || title;
}

/**
 * The distinctive part of a title's version qualifier — the remixer's name
 * out of "(Tale Of Us Remix)", "extended" out of "(Extended Mix)" — with
 * generic filler dropped. An empty set means "no particular version stated",
 * which is compatible with anything.
 */
export function versionSignature(text: string): Set<string> {
  const out = new Set<string>();
  const groups: string[] = [];
  for (const m of text.matchAll(/[([]([^)\]]{1,60})[)\]]/g)) groups.push(m[1]);
  // "Artist - Title - Someone Remix" states the version after a second dash.
  const tail = text.match(/\s[-–—]\s([^-–—]{1,60})$/);
  if (tail) groups.push(tail[1]);
  for (const g of groups) {
    const words = tokens(g);
    if (!words.some((w) => VERSION_WORDS.has(w))) continue;
    for (const w of words) if (!GENERIC_VERSION_WORDS.has(w)) out.add(w);
  }
  return out;
}

/**
 * Multiplier applied to a text score once both sides' version qualifiers are
 * taken into account. Two different remixes of the same song score ~1.0 on
 * text alone, so this is what actually keeps them apart.
 */
function versionFactor(want: Set<string>, have: Set<string>): number {
  if (!want.size && !have.size) return 1;
  if (!want.size || !have.size) return 0.82; // one names a remix, the other doesn't
  let shared = 0;
  for (const w of want) if (have.has(w)) shared++;
  if (shared === want.size && shared === have.size) return 1;
  if (!shared) return 0.6; // two *different* named versions — almost certainly not the same file
  return 0.6 + 0.4 * (shared / Math.max(want.size, have.size));
}

/** How a candidate's text was obtained — surfaced in the match log so a bad
 * auto-match can be traced back to the field that caused it. */
export type MatchVia = "tags" | "filename" | "backup";

/**
 * Parses the searchable backup string the app writes before its first
 * change — "stem | | artist | | title | | year" (see
 * `build_searchable_backup` in files.rs). Returns null for anything that
 * isn't in that shape, so a real Composer/Comment value is never mistaken
 * for a backup.
 */
export function parseSearchableBackup(
  value: string | undefined | null,
): { stem: string; artist: string; title: string; year: string } | null {
  if (!value || !value.includes(" | | ")) return null;
  const parts = value.split(" | | ").map((s) => s.trim());
  if (parts.length < 2) return null;
  const [stem = "", artist = "", title = "", year = ""] = parts;
  if (!stem && !artist && !title) return null;
  return { stem, artist, title, year };
}

/** Every field the searchable backup could have been written into (the
 * `BackupField` union) — scanned regardless of the current setting, because
 * a file may have been backed up under an earlier choice. */
const BACKUP_FIELDS: (keyof TagData)[] = [
  "originalArtist",
  "comment",
  "composer",
  "album",
  "albumArtist",
  "genre",
];

function fileStem(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.[^.]+$/, "").replace(/_+/g, " ").trim();
}

/** One library file reduced to everything worth comparing a playlist entry against. */
export interface TrackIdentity {
  path: string;
  artist: string;
  title: string;
  durationSecs?: number;
  /** Whole "artist title" strings to compare against, best signal first. */
  texts: { text: Prepared; via: MatchVia }[];
  /** The tag title and artist on their own, for the structured comparison. */
  titleP: Prepared;
  /** `titleP` without bracketed subtitles (see `coreTitle`); the same object
   * when there were none. */
  coreTitleP: Prepared;
  artistP: Prepared;
  version: Set<string>;
}

export function buildIdentity(file: AudioFile, tag: TagData | undefined): TrackIdentity {
  const artist = tag?.artist?.trim() ?? "";
  const title = tag?.title?.trim() ?? "";
  const stem = fileStem(file.path);
  const texts: { text: Prepared; via: MatchVia }[] = [];
  const seen = new Set<string>();
  const push = (text: string, via: MatchVia) => {
    const p = prepare(text);
    if (!p.norm || seen.has(p.norm)) return;
    seen.add(p.norm);
    texts.push({ text: p, via });
  };

  if (artist || title) push(`${artist} ${title}`.trim(), "tags");
  push(stem, "filename");

  const versionSources = [title, stem];
  for (const field of BACKUP_FIELDS) {
    const parsed = parseSearchableBackup(tag?.[field] as string | undefined);
    if (!parsed) continue;
    if (parsed.artist || parsed.title) push(`${parsed.artist} ${parsed.title}`.trim(), "backup");
    if (parsed.stem) push(parsed.stem.replace(/_+/g, " "), "backup");
    versionSources.push(parsed.title, parsed.stem);
  }

  const version = new Set<string>();
  for (const src of versionSources) {
    if (!src) continue;
    for (const v of versionSignature(src)) version.add(foldForMatch(v));
  }

  const plainTitle = stripFeaturing(title) || title;
  const titleP = prepare(plainTitle);
  const core = coreTitle(plainTitle);
  return {
    path: file.path,
    artist,
    title,
    durationSecs: file.durationSecs,
    texts,
    titleP,
    coreTitleP: core === plainTitle ? titleP : prepare(core),
    artistP: prepare(artist),
    version,
  };
}

/** A playlist entry reduced to the same shape, so both sides are comparable.
 *
 * `artist` only ever comes from real YouTube Music metadata — never derived
 * by splitting the title or guessed from the uploading channel (the owner's
 * "no guessing" rule for this whole feature). `title` is the untouched
 * YouTube title, for display; the split/noise-stripped forms below exist
 * only to help the *matcher* recognize a library track, never to relabel
 * anything on screen. */
export interface WantedEntry {
  /** `entry.artists[0]`, else the legacy structured `entry.artist` field,
   * else null. Never the channel name, never split out of the title. */
  artist: string | null;
  /** The YouTube title exactly as given — what the UI shows. */
  title: string;
  /** The title with common video-title clutter stripped, for matching only. */
  raw: string;
  durationSecs?: number | null;
  version: Set<string>;
  /** Prepared forms, built once per entry rather than per candidate. */
  combinedP: Prepared;
  rawP: Prepared;
  titleP: Prepared;
  /** `titleP` without bracketed subtitles; the same object when there were none. */
  coreP: Prepared;
  artistP: Prepared;
  /** Every credited artist (real metadata only), for the disagreement
   * checks — see `bestCreditAgreement`. */
  creditsP: Prepared[];
  /** The two sides of an "Artist - Title" line that has no metadata artist,
   * or null. Which side is the artist is never assumed: it is only acted on
   * where a library file's own tags say so (see `judgeSplit`). */
  split: { left: Prepared; right: Prepared } | null;
}

export function buildWanted(entry: PlaylistEntry): WantedEntry {
  // Real metadata only — a title with several artists already names the
  // features in its own text, so only the credited (first) artist is used
  // here; comparing against every feature would just as often mismatch a
  // library file's own guest artist.
  const metaArtist = entry.artists?.[0]?.trim() || entry.artist?.trim() || null;
  const artist = metaArtist || null;

  const title = entry.title;
  const raw = stripTitleNoise(entry.title);
  const rawP = prepare(raw);
  // The title/artist split still helps the matcher recognize a library track
  // tagged the plain "Artist / Title" way, even though the split result is
  // never shown or treated as a confirmed artist — see the module doc.
  const split = splitArtistTitle(entry.title);
  const matchTitle = stripFeaturing(split.title) || split.title;
  // "Levels - Radio Edit" is a title and a version, not an artist and a title.
  const rightIsVersion = tokens(matchTitle).every((w) => VERSION_WORDS.has(w) || GENERIC_VERSION_WORDS.has(w));
  const titleP = prepare(matchTitle);
  const core = coreTitle(matchTitle);
  return {
    artist,
    title,
    raw,
    durationSecs: entry.durationSecs,
    // Folded like the identity side, so "(Цой Remix)" = "(Tsoy Remix)".
    version: new Set([...versionSignature(entry.title)].map(foldForMatch)),
    // With no artist the combined string *is* the raw title; sharing the
    // object lets the scorer skip a whole duplicate comparison per candidate.
    combinedP: artist ? prepare(`${artist} ${matchTitle}`) : rawP,
    rawP,
    titleP,
    coreP: core === matchTitle ? titleP : prepare(core),
    artistP: prepare(artist ?? ""),
    creditsP: (entry.artists?.length ? entry.artists : artist ? [artist] : [])
      .map((a) => a.trim())
      .filter(Boolean)
      .map(prepare),
    split:
      !artist && split.artist && !rightIsVersion
        ? { left: prepare(split.artist), right: prepare(matchTitle) }
        : null,
  };
}

export interface MatchCandidate {
  path: string;
  score: number;
  titleScore: number;
  artistScore: number;
  /** Seconds between the video and the file, or null when either is unknown. */
  durationDelta: number | null;
  /** Which of the file's identities produced the winning score. */
  via: MatchVia;
  /** The owner chose this file for this song in an earlier import (see
   * `ytLearned.ts`) — accepted whatever its score. */
  learned?: boolean;
}

export type MatchStatus = "matched" | "ambiguous" | "missing";

export interface EntryMatch {
  entry: PlaylistEntry;
  status: MatchStatus;
  /** Best candidates, best first — [0] is what "matched"/"ambiguous" point at. */
  candidates: MatchCandidate[];
}

/** A confident match auto-accepts; an ambiguous one is surfaced for the user
 * to confirm or override — the roadmap's "an 80% match asks, it never
 * silently accepts" (see ROADMAP.md's F4 section). */
export const CONFIDENT_THRESHOLD = 0.87;
export const AMBIGUOUS_THRESHOLD = 0.52;
/** Below this a candidate isn't worth offering even as a manual choice. */
const FLOOR_THRESHOLD = 0.3;
/** Enough alternates to step through when several mixes of a track exist. */
const MAX_CANDIDATES = 8;

/**
 * Duration agreement. A YouTube upload commonly carries a second or two of
 * extra silence, so small gaps are free; a gap bigger than a verse means
 * it's a different edit no matter how well the titles read.
 */
/** The most a perfect duration agreement can add to a text score. */
const DURATION_BONUS = 0.05;

function applyDuration(score: number, delta: number | null): number {
  if (delta === null) return score; // unknown — stay neutral rather than punish
  if (delta <= 3) return Math.min(1, score + DURATION_BONUS);
  if (delta <= 10) return score;
  if (delta <= 25) return score * 0.93;
  // A big gap used to cap every candidate at 0.45 — below the "worth asking"
  // bar — however exactly the title and artist agreed. In a DJ library the
  // copy you own is routinely a different length from the video: a radio
  // edit (I Gotta Feeling, 4:07 vs the 4:50 video), a 2-minute quick-hitter
  // remix. Those must still be offered to confirm; they just can never
  // auto-accept (1.0 x 0.8 stays under CONFIDENT_THRESHOLD).
  if (delta <= 60) return score * 0.8;
  return score * 0.7;
}

/** Applied to a candidate whose artist tag contradicts the credited artist. */
const ARTIST_MISMATCH_FACTOR = 0.7;

/**
 * How well two artist strings agree. Takes the better of plain similarity
 * and *containment* (how much of the shorter side's words the longer side
 * has), so a collaboration credit — "Lady Gaga" vs "Lady Gaga feat. Colby
 * O'Donis", "Skrillex" vs "Fred again.. & Skrillex" — counts as agreement
 * rather than a mismatch. Never pruned: artist strings are short, and an
 * underestimate here would wrongly trigger the mismatch penalty.
 */
function artistAgreement(a: Prepared, b: Prepared): number {
  if (crossScript(a, b)) {
    a = a.skel!;
    b = b.skel!;
  }
  const sim = preparedTextSimilarity(a, b);
  if (!a.weight || !b.weight) return sim;
  const small = a.counts.size <= b.counts.size ? a : b;
  const large = small === a ? b : a;
  let inter = 0;
  for (const [t, c] of small.counts) {
    const other = large.counts.get(t);
    if (other !== undefined) inter += (c < other ? c : other) * (t.length > 1 ? t.length : 1);
  }
  const contained = inter / Math.min(a.weight, b.weight);
  return contained > sim ? contained : sim;
}

/**
 * How well the file's artist tag agrees with *any* credited artist. The
 * structured score still uses the first one, but "this is someone else's
 * song" must not fire on a guest: YouTube Music credits "I Love It" to Icona
 * Pop and Charli XCX, and the owner's copy is tagged Charli XCX — which used
 * to cost it the 0.7 mismatch penalty and leave a right match at 75%.
 */
function bestCreditAgreement(want: WantedEntry, id: TrackIdentity): number {
  let best = artistAgreement(want.artistP, id.artistP);
  for (const c of want.creditsP) {
    if (best >= 1) break;
    const a = artistAgreement(c, id.artistP);
    if (a > best) best = a;
  }
  return best;
}

/** Below this two names count as plainly different. */
const DISAGREE = 0.5;
/** From this up, a side of a split line is taken to be the file's artist. */
const SAME_ARTIST = 0.8;

/**
 * What an "Artist - Title" line without metadata says about one library file.
 * The file's tags decide which side is the artist ("Title - Artist" lists are
 * common), so nothing is guessed:
 *
 * - a side that is the file's artist makes the other side the title, and
 *   `ceiling` caps the score when that title is plainly another song;
 * - when neither side is the artist at all, `artistDisagrees`.
 */
function judgeSplit(
  split: { left: Prepared; right: Prepared },
  id: TrackIdentity,
): { ceiling: number; artistDisagrees: boolean } {
  let ceiling: number | null = null;
  let bestArtist = 0;
  for (const [artist, title] of [
    [split.left, split.right],
    [split.right, split.left],
  ]) {
    const a = artistAgreement(artist, id.artistP);
    if (a > bestArtist) bestArtist = a;
    if (a < SAME_ARTIST) continue;
    const t = artistAgreement(title, id.titleP);
    const c = t < DISAGREE ? t * 0.62 + a * 0.38 : 1;
    // A self-titled song fits both ways round: the kinder reading stands.
    if (ceiling === null || c > ceiling) ceiling = c;
  }
  return { ceiling: ceiling ?? 1, artistDisagrees: bestArtist < DISAGREE };
}

/**
 * A folded title with the vowel spellings that Latin-letter Persian leaves to
 * the writer collapsed, and spaces dropped: "Zendegi Ba Tou" / "Zendegi Ba
 * To", "Shah Doomad" / "Shah Dumad", "Gheyre Mamooli" / "Gheyre Mamoli",
 * "Jooneh Khodet" / "Joone Khodet", "Pare Parvaz" / "Parparvaz". A client's
 * list and a downloaded file routinely disagree this way, and each cost a
 * right match 25-50 points. Only ever compared between two titles by the same
 * artist (see `looseTitleScore`): merging o with u globally would blur
 * English pairs like "Lost" / "Lust".
 */
function looseForm(norm: string): string {
  return norm
    .replace(/(?<=[^aeiou ])eh(?= |$)/g, "e") // the silent final he: -eh / -e
    .replace(/ee/g, "i")
    .replace(/o/g, "u") // vav: o, u, oo, ou
    .replace(/(.)\1+/g, "$1") // doubled letters: "Yaar" / "Yar"
    .replace(/ /g, ""); // joined or split words
}

/** Below this the loose spelling isn't evidence of anything: it takes about
 * ten letters for one stray edit to stay above it. */
const LOOSE_MIN = 0.9;
/** Short titles are where o/u and doubled letters carry the meaning in
 * English ("Lost" / "Lust", "Pool" / "Pol"), so they get no leeway. */
const LOOSE_MIN_LEN = 8;

function looseSimilarity(a: Prepared, b: Prepared): number {
  if (!a.len || !b.len) return 0;
  // "Part 1" and "Part 2" differ by one letter and are different tracks.
  if (a.norm.replace(/\D/g, "") !== b.norm.replace(/\D/g, "")) return 0;
  const la = looseForm(a.norm);
  const lb = looseForm(b.norm);
  if (la.length < LOOSE_MIN_LEN || lb.length < LOOSE_MIN_LEN) return 0;
  const maxLen = la.length > lb.length ? la.length : lb.length;
  // The epsilon: (1 - 0.9) * 10 is 0.9999999999999998 in floating point.
  const budget = Math.floor((1 - LOOSE_MIN) * maxLen + 1e-9);
  const d = levenshteinWithin(la, lb, budget);
  return d > budget ? 0 : 1 - d / maxLen;
}

/**
 * The structured score for a file whose artist plainly is the requested
 * artist and whose title agrees once vowel spellings and spacing are let go
 * (see `looseForm`); 0 when that isn't the case. Slightly discounted like a
 * skeleton match, since spelling differences were forgiven to get there.
 * Scripts without vowels are left to the skeleton comparison instead.
 */
function looseTitleScore(want: WantedEntry, id: TrackIdentity): number {
  if (!id.artistP.len || !id.titleP.len || id.artistP.abjad || id.titleP.abjad) return 0;
  const pairs: [Prepared, Prepared][] = [];
  if (want.artist) pairs.push([want.artistP, want.titleP], [want.artistP, want.coreP]);
  else if (want.split) pairs.push([want.split.left, want.split.right], [want.split.right, want.split.left]);
  let best = 0;
  for (const [artist, title] of pairs) {
    if (artist.abjad || title.abjad) continue;
    const a = artistAgreement(artist, id.artistP);
    if (a < SAME_ARTIST) continue;
    let t = looseSimilarity(title, id.titleP);
    if (id.coreTitleP !== id.titleP) t = Math.max(t, looseSimilarity(title, id.coreTitleP));
    if (t < LOOSE_MIN) continue;
    const s = t * SKELETON_FACTOR * 0.62 + Math.min(1, a) * 0.38;
    if (s > best) best = s;
  }
  return best;
}

/**
 * `minScore` is the lowest final score the caller would still keep. Every
 * text comparison can be capped by it, because the only things that lift a
 * text score on its way to the final score are the duration bonus (at most
 * +0.05) and the version factor (at most x1) — so a text score below
 * `minScore - 0.05` cannot produce a candidate worth keeping. Pruned
 * comparisons return a lower bound rather than the exact value, which is
 * why `matchPlaylist` re-scores the handful of survivors exactly.
 */
function scoreIdentity(want: WantedEntry, id: TrackIdentity, minScore = 0): MatchCandidate {
  const sameCombined = want.combinedP === want.rawP;
  const floor = minScore > DURATION_BONUS ? minScore - DURATION_BONUS : 0;

  let best = 0;
  let bestVia: MatchVia = "tags";
  for (const { text, via } of id.texts) {
    // Compare both the reassembled "artist title" and the untouched video
    // title: whichever fits better decides, so a title that had no
    // separator to split on isn't penalised for the split having failed.
    // When the entry had no artist the two are the same string, so one
    // comparison answers both.
    let s = preparedTextSimilarity(want.combinedP, text, floor);
    if (!sameCombined) {
      const raw = preparedTextSimilarity(want.rawP, text, floor);
      if (raw > s) s = raw;
    }
    if (s > best) {
      best = s;
      bestVia = via;
    }
  }

  // When both sides actually have structured artist/title, score those
  // fields against each other too — far more precise than one flat string.
  let titleScore = id.titleP.len ? preparedTextSimilarity(want.titleP, id.titleP, floor) : 0;
  // Subtitles stripped from both (see `coreTitle`). Only when either side had
  // one, so the common case costs nothing extra.
  const hasCore = id.titleP.len > 0 && (want.coreP !== want.titleP || id.coreTitleP !== id.titleP);
  if (hasCore && titleScore < 1) {
    const core = preparedTextSimilarity(want.coreP, id.coreTitleP, floor);
    // A one-word core is only evidence when it is the same word: "RITMO (Bad
    // Boys For Life)" read 73% like Max Barskih "Ритми" on one letter.
    const oneWord = want.coreP.tokens.length < 2 || id.coreTitleP.tokens.length < 2;
    if (core > titleScore && (!oneWord || core >= 1)) titleScore = core;
  }
  const artistScore =
    want.artist && id.artist ? preparedTextSimilarity(want.artistP, id.artistP, floor) : 0;
  if (want.artist && id.artist && id.title) {
    const structured = titleScore * 0.62 + artistScore * 0.38;
    if (structured > best) {
      best = structured;
      bestVia = "tags";
    }
  }

  // Same artist, title spelled another way (Persian in Latin letters).
  // Only worth working out while the plain comparison is short of confident.
  if (best < CONFIDENT_THRESHOLD) {
    const loose = looseTitleScore(want, id);
    if (loose > best) {
      best = loose;
      bestVia = "tags";
    }
  }

  // A playlist entry with *no* artist at all — a bare track title, which is
  // what a YouTube Music playlist usually gives ("Disturbia", not "Rihanna -
  // Disturbia") — must also be compared against the library track's title on
  // its own. Otherwise it is scored against "artist title" and the artist
  // tokens it could never have supplied drag it down: "Disturbia" against
  // "Rihanna Disturbia" scored 0.59, far below the confident threshold,
  // despite being exactly right. Observed on a real 70-track playlist where
  // every correct match landed in the 59-86% band and nothing auto-accepted.
  //
  // Slightly discounted, because a title alone is genuinely weaker evidence
  // than a title plus a confirmed artist: where both fit, the one that also
  // agrees on the artist should still win the greedy assignment.
  if (!want.artist && id.titleP.len) {
    let titleOnly = preparedTextSimilarity(want.rawP, id.titleP, floor);
    if (want.titleP !== want.rawP) {
      // The featuring-stripped form, so guests in the video title don't count against it.
      const t = preparedTextSimilarity(want.titleP, id.titleP, floor);
      if (t > titleOnly) titleOnly = t;
    }
    if (hasCore && titleScore > titleOnly) titleOnly = titleScore;
    titleOnly *= 0.98;
    if (titleOnly > best) {
      best = titleOnly;
      bestVia = "tags";
    }
  }

  // A credited artist that plainly disagrees with the file's artist tag is
  // strong evidence against the match, however well the strings read
  // otherwise. Without this, edit distance happily scored "Just Dance"
  // (Lady Gaga) against "Justice Dance" at 0.77 — "Just" + "ice" is only
  // three inserts — and that beat the real Lady Gaga file, which had lost
  // points for being a remix and 21 s longer. `want.artist` is real YouTube
  // Music metadata only (never a channel guess), so it is safe to trust.
  // A penalty rather than a veto: mis-tagged artist fields exist, and those
  // should still show up as a candidate to confirm.
  const creditAgree = want.artist && id.artist ? bestCreditAgreement(want, id) : 0;
  if (want.artist && id.artist && creditAgree < 0.5) {
    best *= ARTIST_MISMATCH_FACTOR;
  }

  // The mirror image: same artist, different song. In the flat "artist
  // title" comparison a long shared artist name carries most of the weight,
  // so "The Black Eyed Peas The Time" read 61% like "The Black Eyed Peas I
  // Gotta Feeling" and took that row. When both titles are known and plainly
  // disagree, the structured artist/title score — where the title counts
  // for most — is the ceiling. Exact (unpruned) title score, for the same
  // reason as `artistAgreement`.
  if (want.artist && id.artist && id.title) {
    let titleAgree = artistAgreement(want.titleP, id.titleP);
    if (hasCore && titleAgree < 0.5) titleAgree = Math.max(titleAgree, artistAgreement(want.coreP, id.coreTitleP));
    if (titleAgree < 0.5) {
      // The main artist, not the best credit: a guest's name excuses an
      // artist tag, never a different title (T-Pain "Up Down" is not Flo
      // Rida "Low (feat. T-Pain)").
      const ceiling = titleAgree * 0.62 + artistAgreement(want.artistP, id.artistP) * 0.38;
      if (best > ceiling) best = ceiling;
    }
  }

  // The same two checks for a line with no metadata artist (a typed "Artist -
  // Title", or a video title): without them a same-titled song by someone
  // else auto-accepted at 98%, and a same-artist song could pass on the
  // artist's name alone.
  if (want.split && id.artistP.len && id.titleP.len) {
    const { ceiling, artistDisagrees } = judgeSplit(want.split, id);
    if (artistDisagrees) best *= ARTIST_MISMATCH_FACTOR;
    if (best > ceiling) best = ceiling;
  }

  const delta =
    want.durationSecs && id.durationSecs && want.durationSecs > 0 && id.durationSecs > 0
      ? Math.abs(want.durationSecs - id.durationSecs)
      : null;

  const score = applyDuration(best * versionFactor(want.version, id.version), delta);

  return {
    path: id.path,
    score: Math.max(0, Math.min(1, score)),
    titleScore,
    artistScore,
    durationDelta: delta,
    via: bestVia,
  };
}

/**
 * An inverted index over the collection, built once per run.
 *
 * Scoring is exact but not free, and scanning every track for every entry is
 * what actually costs the seconds: a 70-entry playlist against 4,149 tracks
 * is 290k full comparisons. Almost all of those are between a playlist entry
 * and a track with no word in common, which can never score anywhere near a
 * match. This narrows each entry to the tracks that share something with it.
 *
 * Two kinds of key, because exact-token overlap alone would miss misspellings:
 *
 * - the **whole token** ("brejcha"), which catches everything that agrees on
 *   any word;
 * - the token's **first three characters** ("bre"), which catches a
 *   misspelling of that word, since typos very rarely land in the opening
 *   letters ("disturbia" / "disturbya" both bucket under "dis").
 *
 * **What this guarantees.** Measured against the exhaustive scan over a
 * 4,149-track corpus, the shortlist never changes a status, an assignment,
 * or any candidate at or above `AMBIGUOUS_THRESHOLD` — i.e. nothing that
 * decides a match. What it can drop are alternates scraping the
 * `FLOOR_THRESHOLD` bottom (the worst observed loss scored 0.31), which
 * exist only to pad the carousel and are noise by construction: a track
 * sharing neither a whole word nor a word-opening with the entry is not a
 * plausible match. `ytMatchIndex.test.ts` asserts that contract, typos
 * included, rather than the stronger equality it does not hold.
 */
interface CollectionIndex {
  identities: TrackIdentity[];
  postings: Map<string, number[]>;
}

const PREFIX_LEN = 3;

/**
 * Index keys for one string. Skeleton tokens (for Hebrew/Persian ↔ Latin) live in
 * their own namespaces so they never widen a same-script shortlist: a
 * library track posts its skeleton under "~", and additionally under "^" when
 * it is itself Hebrew or Persian. Such an entry looks up "~" (every track's skeleton);
 * any other entry looks up "^" (only those tracks' skeletons).
 */
function keysOf(p: Prepared, into: Set<string>, side: "track" | "entry" = "track"): void {
  for (const t of p.tokens) {
    into.add(t);
    if (t.length > PREFIX_LEN) into.add(t.slice(0, PREFIX_LEN));
  }
  if (!p.skel) return;
  for (const t of p.skel.tokens) {
    if (t.length < 2) continue;
    if (side === "track") {
      into.add(`~${t}`);
      if (p.abjad) into.add(`^${t}`);
    } else {
      into.add(p.abjad ? `~${t}` : `^${t}`);
    }
  }
}

function buildCollectionIndex(identities: TrackIdentity[]): CollectionIndex {
  const postings = new Map<string, number[]>();
  const keys = new Set<string>();
  identities.forEach((id, i) => {
    keys.clear();
    for (const { text } of id.texts) keysOf(text, keys);
    keysOf(id.titleP, keys);
    keysOf(id.artistP, keys);
    for (const k of keys) {
      const list = postings.get(k);
      if (list) list.push(i);
      else postings.set(k, [i]);
    }
  });
  return { identities, postings };
}

/** Indices of the tracks worth scoring against this entry. */
function shortlistFor(index: CollectionIndex, want: WantedEntry): number[] {
  const keys = new Set<string>();
  keysOf(want.combinedP, keys, "entry");
  keysOf(want.rawP, keys, "entry");
  keysOf(want.titleP, keys, "entry");
  keysOf(want.artistP, keys, "entry");

  const hit = new Set<number>();
  for (const k of keys) {
    const list = index.postings.get(k);
    if (!list) continue;
    for (const i of list) hit.add(i);
  }
  // Collection order, not posting-list order. Equal-scoring candidates are
  // common (a library holds many tracks with the same title), and the
  // top-N cut then depends on which one was seen first — so the shortlist
  // has to visit tracks in the same order the exhaustive scan would, or the
  // two disagree on ties for no meaningful reason.
  return [...hit].sort((a, b) => a - b);
}

/**
 * Matches every entry in a fetched playlist against the collection.
 *
 * Scoring is per-pair, but *acceptance* is global: every (entry, file) pair
 * above the ambiguous floor is considered in descending score order and the
 * strongest ones claim their file first, so no file backs two entries. An
 * entry whose best candidate was already claimed falls through to its own
 * next best rather than silently duplicating a match.
 */
export function matchPlaylist(
  entries: PlaylistEntry[],
  files: AudioFile[],
  tags: Record<string, TagData>,
  options?: {
    /** Escape hatch for the tests that check the shortlist changes nothing. */
    exhaustive?: boolean;
    /** The owner's earlier decisions about an entry (see `ytLearned.ts`). */
    learned?: (entry: PlaylistEntry) => { pick: string | null; deny: Set<string> };
  },
): EntryMatch[] {
  const identities = files.map((f) => buildIdentity(f, tags[f.path]));

  const byPath = new Map(identities.map((id) => [id.path, id]));
  const index = buildCollectionIndex(identities);

  const perEntry = entries.map((entry) => {
    const want = buildWanted(entry);
    const shortlist = options?.exhaustive
      ? identities.map((_, i) => i)
      : shortlistFor(index, want);

    // Keep only the best MAX_CANDIDATES, and let the worst of them raise the
    // bar for everything still to come. On a big library the bar climbs
    // within the first handful of tracks, after which almost every remaining
    // comparison is settled by a bound instead of an edit-distance table.
    // This is pruning, not sampling: a candidate is only ever skipped once
    // it provably cannot displace the current worst survivor.
    const top: MatchCandidate[] = [];
    let bar = FLOOR_THRESHOLD;
    for (const idx of shortlist) {
      const c = scoreIdentity(want, index.identities[idx], bar);
      if (c.score < bar) continue;
      // Insert after equals, so ties keep collection order as the old
      // score-everything-then-sort did.
      let i = 0;
      while (i < top.length && top[i].score >= c.score) i++;
      top.splice(i, 0, c);
      if (top.length > MAX_CANDIDATES) top.pop();
      if (top.length === MAX_CANDIDATES) {
        const worst = top[MAX_CANDIDATES - 1].score;
        if (worst > bar) bar = worst;
      }
    }

    // Survivors may carry lower-bound sub-scores from pruned comparisons,
    // so re-score them exactly. There are at most MAX_CANDIDATES of them.
    let candidates = top
      .map((c) => scoreIdentity(want, byPath.get(c.path)!, 0))
      .sort((a, b) => b.score - a.score);

    // What the owner decided about this song before. A file they rejected
    // is never offered again; the file they chose goes first even when the
    // scorer would never have found it (a hand pick from the search dock).
    // A remembered file no longer in the collection is simply ignored.
    const learned = options?.learned?.(entry);
    if (learned) {
      if (learned.deny.size) candidates = candidates.filter((c) => !learned.deny.has(c.path));
      const id = learned.pick ? byPath.get(learned.pick) : undefined;
      if (id) {
        const chosen = { ...scoreIdentity(want, id, 0), learned: true };
        candidates = [chosen, ...candidates.filter((c) => c.path !== id.path)];
      }
    }

    return { entry, candidates };
  });

  // Greedy global assignment — one file backs at most one entry.
  const pairs: { e: number; c: MatchCandidate }[] = [];
  perEntry.forEach((p, e) => {
    for (const c of p.candidates) if (c.learned || c.score >= AMBIGUOUS_THRESHOLD) pairs.push({ e, c });
  });
  // The owner's own earlier answers claim their files first.
  pairs.sort((a, b) => Number(!!b.c.learned) - Number(!!a.c.learned) || b.c.score - a.c.score);

  const assigned = new Map<number, MatchCandidate>();
  const claimed = new Set<string>();
  for (const { e, c } of pairs) {
    if (assigned.has(e) || claimed.has(c.path)) continue;
    assigned.set(e, c);
    claimed.add(c.path);
  }

  return perEntry.map(({ entry, candidates }, e) => {
    const winner = assigned.get(e);
    // Show the assigned candidate first, then the rest as alternates to
    // step through — the user's "different mixes" case.
    const ordered = winner
      ? [winner, ...candidates.filter((c) => c.path !== winner.path)]
      : candidates;
    const status: MatchStatus = !winner
      ? "missing"
      : winner.learned || winner.score >= CONFIDENT_THRESHOLD
        ? "matched"
        : "ambiguous";
    return { entry, status, candidates: ordered };
  });
}

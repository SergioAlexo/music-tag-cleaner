import { basename, type Capitalization, type CharReplacement, type PendingChange, type TagData } from "../types";

import { artistToLatin, mergedNameMaps, textToLatin, type NameMaps } from "./cyrillicLatin";

export const DEFAULT_REPLACEMENTS: CharReplacement[] = [
  { from: "&", to: "N", enabled: true },
  { from: "$", to: "S", enabled: true },
  { from: "@", to: "a", enabled: false },
  { from: "!", to: "I", enabled: false },
  { from: "0", to: "O", enabled: false },
];

/**
 * Characters considered "normal" in a title/artist — anything else is flagged.
 * Letters and numbers of any script, whitespace, hyphen, apostrophe and
 * brackets. Shown to the user (as `ALLOWED_DESCRIPTION`) in Settings, next to
 * the box for flagging extra characters on top of this.
 */
const ALLOWED = /[\p{L}\p{N}\s\-'()]/u;

/** Plain-English version of `ALLOWED`, for the Settings screen. */
export const ALLOWED_DESCRIPTION = "letters, numbers, spaces, - ' ( )";

/**
 * Characters flagged on top of the rule above, out of the box. Brackets are
 * allowed characters but usually mark something worth looking at — "(Radio
 * Edit)", "(Official Video)" — so they are flagged by default and can be
 * removed in Settings like any other.
 */
export const DEFAULT_FLAG_EXTRA_CHARS = "()";

/** Cyrillic letters (А-Я, а-я, ё, and the Ukrainian/Belarusian extras). */
const CYRILLIC = /\p{Script=Cyrillic}/u;

/** Escapes regex metacharacters so a literal string can be used in a RegExp. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Latin letters whose stroke or ligature is part of the glyph, so NFD can't split it off. */
const UNSPLITTABLE: Record<string, string> = {
  ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D", ð: "d", Ð: "D", ħ: "h", Ħ: "H",
  ı: "i", æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", ß: "ss", ẞ: "SS", þ: "th", Þ: "Th",
};

/**
 * Plain Latin letters for accented ones (é → e, ñ → n, ø → o). One rule per
 * letter never ends: there are hundreds, and each can also be stored as a
 * letter plus a separate combining mark that looks identical but doesn't match.
 *
 * Latin only: the marks in й, ё or が make them different letters.
 */
export function foldLatinAccents(value: string): string {
  return value
    .replace(/\P{M}\p{M}*/gu, (cluster) => {
      const split = cluster.normalize("NFD");
      return /^\p{Script=Latin}/u.test(split) ? split.replace(/\p{M}/gu, "") : cluster;
    })
    .replace(/[øØłŁđĐðÐħĦıæÆœŒßẞþÞ]/g, (ch) => UNSPLITTABLE[ch]);
}

/**
 * Applies enabled character replacements (literal, all occurrences), then
 * optionally folds accents. Rules run first so a specific one (ö → oe) wins.
 */
export function applyReplacements(
  value: string,
  rules: CharReplacement[],
  foldAccents = false,
): string {
  let out = value;
  for (const r of rules) {
    if (!r.enabled || !r.from) continue;
    if (r.caseSensitive === false) {
      out = out.replace(new RegExp(escapeRegExp(r.from), "gi"), r.to);
    } else {
      out = out.split(r.from).join(r.to);
    }
  }
  return collapseSpaces(foldAccents ? foldLatinAccents(out) : out);
}

/** Removes every character listed in `chars` from the value. */
export function removeCharsFrom(value: string, chars: string): string {
  if (!chars) return value;
  const set = new Set(chars.split(""));
  let out = "";
  for (const ch of value) if (!set.has(ch)) out += ch;
  return collapseSpaces(out);
}

/**
 * Re-stamps any user-defined "casing exception" token — a name or acronym
 * that should always render exactly as the user typed it in Settings,
 * regardless of what capitalization mode did to it ("AC/DC", "feat.",
 * "McFly", …) — over whatever `applyCapitalization` produced.
 *
 * Applied as a final corrective pass rather than protecting these tokens
 * during recasing: it doesn't matter what intermediate casing a mode
 * produced for the token's letters, since this stomps it with the exact
 * stored text regardless. That sidesteps the mismatch between
 * `toTitleCase`'s per-letter-run word matching (which would split
 * "AC/DC" into separate "AC" and "DC" tokens around the slash) and an
 * exception that itself contains punctuation — matching the whole phrase
 * case-insensitively, word-boundary to word-boundary, works for both a
 * bare word like "McFly" and a punctuated one like "AC/DC" or "feat."
 * the same way.
 */
export function applyCasingExceptions(value: string, exceptions: string[]): string {
  let out = value;
  for (const exception of exceptions) {
    const trimmed = exception.trim();
    if (!trimmed) continue;
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}])`,
      "giu",
    );
    out = out.replace(pattern, trimmed);
  }
  return out;
}

export function applyCapitalization(
  value: string,
  mode: Capitalization,
  exceptions: string[] = [],
): string {
  const base = (() => {
    switch (mode) {
      case "upper":
        return value.toUpperCase();
      case "lower":
        return value.toLowerCase();
      case "title":
        return toTitleCase(value);
      case "sentence": {
        const lower = value.toLowerCase();
        const idx = lower.search(/\p{L}/u);
        if (idx === -1) return lower;
        return lower.slice(0, idx) + lower[idx].toUpperCase() + lower.slice(idx + 1);
      }
      default:
        return value;
    }
  })();
  return exceptions.length ? applyCasingExceptions(base, exceptions) : base;
}

/**
 * Roman numerals I–XX, capped low on purpose: past XX the forms start
 * colliding with real words ("MIX", "DIV", "CIV"), and track titles never
 * need "Part XLII".
 */
const ROMAN_NUMERAL = /^(i{1,3}|iv|vi{0,3}|ix|xi{0,3}|xiv|xvi{0,3}|xix|xx)$/i;

function isRomanNumeral(token: string): boolean {
  const letters = token.replace(/[^\p{L}]/gu, "");
  return (
    letters === letters.toUpperCase() &&
    letters !== letters.toLowerCase() &&
    ROMAN_NUMERAL.test(letters)
  );
}

/**
 * True for a caps token we should leave exactly as written rather than
 * re-case: an existing all-caps run that reads as an initialism (DJ, MC, UK,
 * EDM, MGMT, SBTRKT). Deliberately conservative — a shouted ordinary word
 * like "LOVE" is *not* kept, so it normalizes to "Love".
 */
function keepAsWritten(token: string): boolean {
  const letters = token.replace(/[^\p{L}]/gu, "");
  if (letters.length < 2) return false;
  const allCaps = letters === letters.toUpperCase() && letters !== letters.toLowerCase();
  if (!allCaps) return false;
  if (letters.length <= 3) return true; // DJ, MC, UK, EP, RMX, VIP, EDM …
  return !/[AEIOU]/.test(letters); // longer runs only when vowel-less (MGMT, SBTRKT)
}

/** Uppercases the first letter of a run and lowercases the rest ("rIVERS" -> "Rivers"). */
function recaseWord(word: string): string {
  let seenLetter = false;
  let out = "";
  for (const ch of word) {
    if (/\p{L}/u.test(ch)) {
      out += seenLetter ? ch.toLowerCase() : ch.toUpperCase();
      seenLetter = true;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Capitalizes the first letter of every word. Letter runs separated by spaces,
 * hyphens or slashes each count as a word, so "rock-n-roll" -> "Rock-N-Roll"
 * and "ac/dc" -> "Ac/Dc". An already-uppercase roman numeral is kept
 * ("Part III" stays) and mixed-case initialisms are kept ("DJ Snake"). There
 * is intentionally no "small words stay lowercase" rule: "Rivers Flow In You"
 * stays fully capitalized.
 *
 * When the whole value is already shouting ("RIVERS FLOW IN YOU") the
 * keep-initialism rule is skipped — every word is recased — since otherwise
 * short real words like "IN"/"YOU" would be mistaken for initialisms.
 */
function toTitleCase(value: string): string {
  const cased = value.replace(/[^\p{L}]/gu, "");
  const shouting = cased.length > 1 && cased === cased.toUpperCase() && cased !== cased.toLowerCase();
  return value.replace(/\p{L}[\p{L}\p{M}\p{N}'’]*/gu, (word) => {
    if (isRomanNumeral(word)) return word.toUpperCase();
    if (!shouting && keepAsWritten(word)) return word;
    return recaseWord(word);
  });
}

function collapseSpaces(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * True when `ch` should be flagged: outside the allowed set, or one of the
 * user's own extra characters. Whitespace is never flagged.
 */
function isWeird(ch: string, extra: string): boolean {
  if (/\s/.test(ch)) return false;
  return extra.includes(ch) || !ALLOWED.test(ch);
}

/** True if the string contains any flagged character. */
export function hasWeirdChars(value: string, extra = ""): boolean {
  for (const ch of value) if (isWeird(ch, extra)) return true;
  return false;
}

/** Splits a string into segments marking which characters are flagged. */
export function markWeird(value: string, extra = ""): { text: string; weird: boolean }[] {
  const out: { text: string; weird: boolean }[] = [];
  for (const ch of value) {
    const weird = isWeird(ch, extra);
    const last = out[out.length - 1];
    if (last && last.weird === weird) last.text += ch;
    else out.push({ text: ch, weird });
  }
  return out;
}

/**
 * Sanitizes a value for use in a filename: keeps only letters, numbers and
 * spaces (Unicode-aware, so accented and Cyrillic letters survive), and
 * collapses whitespace. Everything else is dropped.
 */
export function sanitizeForFilename(value: string): string {
  return collapseSpaces(value.replace(/[^\p{L}\p{N}\s]/gu, " "));
}

/**
 * Strict filename mode: keeps letters, numbers and spaces, folding accented
 * Latin letters down to plain ASCII (é → e, ñ → n, ü → u, …). Punctuation and
 * symbols become spaces, and runs of spaces collapse.
 *
 * Spaces and capitals are deliberately kept: the point of strict mode is that
 * every character is safe on any filesystem and DJ tool, not that the name is
 * hard to read. The tag's own casing carries through — it is usually already
 * correct ("The Weeknd") and respects whatever the user chose under
 * Standardize — with the first letter upper-cased so an all-lowercase tag
 * still reads as a name.
 *
 * Cyrillic is passed through unchanged rather than dropped, so Russian and
 * Ukrainian titles keep their names. That has to happen *before* the accent
 * folding: NFKD decomposition splits "й" into "и" + a combining breve and "ё"
 * into "е" + a diaeresis, so folding the whole string would quietly rewrite
 * those letters. Each character is classified first, and only non-Cyrillic
 * ones are folded.
 */
export function sanitizeForFilenameStrict(value: string): string {
  const out = [...value.normalize("NFC")]
    .map((ch) => {
      if (CYRILLIC.test(ch)) return ch;
      // Fold this character to ASCII: NFKD splits an accented letter into its
      // base plus combining marks (U+0300-U+036F), which are then dropped.
      const folded = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "");
      // Anything with no ASCII letter/digit left (punctuation, symbols, other
      // scripts) becomes a space, so words don't run together.
      return folded.replace(/[^A-Za-z0-9]/g, "") || " ";
    })
    .join("");
  const cleaned = collapseSpaces(out);
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/** What the rename needs to spell Cyrillic in Latin (see `lib/cyrillicLatin.ts`). */
export interface RenameScriptHints {
  /** Official-name maps; the built-in list when omitted. */
  maps?: NameMaps;
  genre?: string;
  language?: string;
}

let defaultMaps: NameMaps | null = null;

/**
 * Builds the standard rename stem from tag values: "Artist - Title - uid".
 * `strict` folds each part down to plain ASCII (see
 * `sanitizeForFilenameStrict`); the layout is the same either way. Empty
 * parts are dropped, so a missing artist or uid doesn't leave a stray
 * separator.
 *
 * Cyrillic and Hebrew are always written in Latin letters first (the owner's
 * rule since v0.25: file names are strictly Latin), using the official
 * spelling from the name list when it is known ("Скриптонит" → "Scriptonite",
 * "מזל" → "Mazal"). Hebrew not in the list gets the same vowel guess as the
 * Hebrew ⇄ Latin button — better than the dashes it used to become. The tags
 * themselves keep whatever script they are in; only the file name changes.
 */
export function buildRenameStem(
  artist: string | undefined,
  title: string | undefined,
  uid: string | undefined,
  strict = false,
  hints: RenameScriptHints = {},
): string {
  const sanitize = strict ? sanitizeForFilenameStrict : sanitizeForFilename;
  const maps = hints.maps ?? (defaultMaps ??= mergedNameMaps(undefined));
  const latinArtist = artist ? artistToLatin(artist, maps, hints.genre, hints.language) : artist;
  const latinTitle = title ? textToLatin(title, hints.genre, hints.language, maps) : title;
  const parts = [latinArtist, latinTitle, uid]
    .map((p) => sanitize((p ?? "").trim()))
    .filter((p) => p.length > 0);
  // Both modes read the same way now that strict keeps spaces; they differ
  // only in strict folding everything down to plain ASCII.
  return parts.join(" - ");
}

/**
 * Clamps a user-supplied track-id width to a usable range. `digits` reaches
 * these helpers straight from settings, and an out-of-range or non-numeric
 * value would otherwise build an invalid RegExp (throwing) or a nonsensical
 * padding width.
 */
export function safeTrackIdDigits(digits: number): number {
  if (!Number.isFinite(digits)) return 6;
  return Math.min(12, Math.max(1, Math.floor(digits)));
}

/** A track number counts as a generated UID if it is exactly `digits` digits long. */
export function isUid(value: string | undefined, digits = 6): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  const n = safeTrackIdDigits(digits);
  return trimmed.length === n && /^\d+$/.test(trimmed);
}

/** Formats a sequential id as a zero-padded `digits`-digit string (0 -> "000...0"). */
export function formatTrackId(n: number, digits = 6): string {
  const width = safeTrackIdDigits(digits);
  const max = 10 ** width;
  const value = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  return String(value % max).padStart(width, "0");
}

/**
 * Rows for the "move Track Number IDs into Track ID" migration preview.
 *
 * Before v4 (see ROADMAP.md item 9), "Generate IDs" wrote its sequential id
 * into Track Number rather than the private Track ID field, because Track
 * ID didn't exist yet. Those libraries are left with playlist-order data
 * (TRCK) doubling as an id — this offers to move it. A file only qualifies
 * when Track Number itself looks like a generated id (exactly `digits`
 * digits, via `isUid`) *and* it doesn't already have a real Track ID: a
 * file that's already been migrated, or never had this problem, is left
 * untouched either way.
 */
export function buildTrackIdMigrationPreview(
  paths: string[],
  map: Record<string, TagData>,
  digits: number,
): PendingChange[] {
  const rows: PendingChange[] = [];
  for (const path of paths) {
    const tags = map[path];
    if (!tags) continue;
    const trackNumber = (tags.trackNumber ?? "").trim();
    if (!isUid(trackNumber, digits) || isUid(tags.trackId, digits)) continue;
    const filename = basename(path);
    rows.push({
      id: `${path}::trackid-migrate::trackId`,
      path,
      filename,
      field: "trackId",
      before: tags.trackId ?? "",
      after: trackNumber,
      include: true,
      changed: true,
      kind: "update",
    });
    rows.push({
      id: `${path}::trackid-migrate::trackNumber`,
      path,
      filename,
      field: "trackNumber",
      before: trackNumber,
      after: "",
      include: true,
      changed: true,
      kind: "remove",
    });
  }
  return rows;
}

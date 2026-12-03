/**
 * Latin spellings for Japanese, Chinese, Korean, Georgian and Armenian, done
 * in code (the owner's rule since ROADMAP 93: AI never transliterates). Used
 * by `cyrillicLatin.ts`, which adds the official-name list, the search alias
 * and the preview on top.
 *
 *  - Korean: Revised Romanization, the South Korean standard, syllable by
 *    syllable with the commonest linking rules ("음악" → "eumak").
 *  - Georgian: the 2002 national system without the apostrophes that mark
 *    ejectives (კ k', ტ t'…) — nobody types those into a DJ search box.
 *  - Armenian: the common Eastern Armenian spelling ("Երևան" → "Yerevan").
 *  - Japanese: kana in simplified Hepburn. Kanji have several readings each
 *    and need a dictionary of words to pick one, so they are kept as written
 *    and the value is offered unticked: the name list (or an edit in the
 *    preview) is the way to spell them.
 *  - Chinese: Hanyu Pinyin without tones from the `pinyin-pro` dictionary,
 *    which also picks the right reading of characters with several ("重庆" →
 *    "Chong Qing"). Simplified and traditional both work.
 *
 * Chinese characters and Japanese kanji are the same Unicode block, so a
 * value with only those is Chinese unless the track says it is Japanese
 * (kana in its artist or title, a Japanese Language tag, or a J-genre).
 */
import { pinyin } from "pinyin-pro";
import { kanjiTokens, type KanjiToken } from "./kanjiReader";

const HANGUL = /[가-힣]/;
const KANA = /[ぁ-ゖァ-ヺーｦ-ﾝ]/;
const HAN = /\p{Script=Han}/u;
const GEORGIAN = /[ა-ჺᲐ-Ჺ]/;
const ARMENIAN = /[Ա-Ֆա-և]/;

export const hasHangul = (v: string | undefined | null) => !!v && HANGUL.test(v);
export const hasKana = (v: string | undefined | null) => !!v && KANA.test(v);
export const hasHan = (v: string | undefined | null) => !!v && HAN.test(v);
export const hasGeorgian = (v: string | undefined | null) => !!v && GEORGIAN.test(v);
export const hasArmenian = (v: string | undefined | null) => !!v && ARMENIAN.test(v);

const cap = (w: string) => (w ? w[0].toUpperCase() + w.slice(1) : w);

/** A track whose Han characters are Japanese kanji rather than Chinese. */
export function isJapaneseContext(texts: (string | undefined)[], genre?: string, language?: string): boolean {
  if (texts.some((t) => hasKana(t))) return true;
  const l = (language ?? "").trim().toLowerCase();
  if (l === "jpn" || l === "ja" || l === "japanese") return true;
  return /^(jp|jpn|j-?pop|j-?rock|j-?rap|j-?hip ?hop|city ?pop|anime|enka)\b/i.test((genre ?? "").trim());
}

// ── Korean ──────────────────────────────────────────────────────────────
const KO_INITIAL = ["g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h"];
const KO_VOWEL = ["a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i"];
/** Final consonant before another consonant or at the end of a word. */
const KO_FINAL = ["", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "l", "l", "l", "p", "l", "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "t"];
/** Final consonant carried over to a following syllable that starts with a vowel (silent ㅇ). */
const KO_LINKED = ["", "g", "kk", "ks", "n", "nj", "n", "d", "r", "lg", "lm", "lb", "ls", "lt", "lp", "r", "m", "b", "ps", "s", "ss", "ng", "j", "ch", "k", "t", "p", ""];
const KO_SILENT = 11; // ㅇ as an initial
const KO_RIEUL = 5; // ㄹ as an initial
const T_NIEUN = 4;
const T_RIEUL = 8;

function koreanWord(word: string): string {
  const syl = [...word].map((ch) => {
    const s = ch.codePointAt(0)! - 0xac00;
    return { l: Math.floor(s / 588), v: Math.floor((s % 588) / 28), t: s % 28 };
  });
  let out = "";
  syl.forEach((x, i) => {
    const prev = syl[i - 1];
    const next = syl[i + 1];
    let onset = KO_INITIAL[x.l];
    // ㄴ/ㄹ meeting ㄹ is read "ll" (신라 Silla, 설날 Seollal).
    if (prev && x.l === KO_RIEUL && (prev.t === T_NIEUN || prev.t === T_RIEUL)) onset = "l";
    if (prev && prev.t === T_RIEUL && x.l === 2 /* ㄴ */) onset = "l";
    if (prev && x.l === KO_SILENT && prev.t !== 0) onset = ""; // already carried over
    let coda = "";
    if (x.t) {
      if (next && next.l === KO_SILENT) coda = KO_LINKED[x.t];
      else if (next && x.t === T_NIEUN && next.l === KO_RIEUL) coda = "l";
      else coda = KO_FINAL[x.t];
    }
    out += onset + KO_VOWEL[x.v] + coda;
  });
  return out;
}

export function koreanToLatin(text: string): string {
  return text.normalize("NFC").replace(/[가-힣]+/g, (w) => cap(koreanWord(w)));
}

// ── Georgian ────────────────────────────────────────────────────────────
const KA = ["a", "b", "g", "d", "e", "v", "z", "t", "i", "k", "l", "m", "n", "o", "p", "zh", "r", "s", "t", "u", "p", "k", "gh", "q", "sh", "ch", "ts", "dz", "ts", "ch", "kh", "j", "h", "e", "y", "w", "q", "o", "f", "", "", "", "", "", "y"];

export function georgianToLatin(text: string): string {
  return text.normalize("NFC").replace(/[ა-ჺᲐ-Ჺ]+/g, (w) =>
    cap(
      [...w]
        .map((ch) => {
          let cp = ch.codePointAt(0)!;
          if (cp >= 0x1c90) cp -= 0x1c90 - 0x10d0; // Mtavruli (all-caps) → Mkhedruli
          return KA[cp - 0x10d0] ?? "";
        })
        .join(""),
    ),
  );
}

// ── Armenian ────────────────────────────────────────────────────────────
const HY: Record<string, string> = {
  ա: "a", բ: "b", գ: "g", դ: "d", ե: "e", զ: "z", է: "e", ը: "y", թ: "t", ժ: "zh", ի: "i", լ: "l",
  խ: "kh", ծ: "ts", կ: "k", հ: "h", ձ: "dz", ղ: "gh", ճ: "ch", մ: "m", յ: "y", ն: "n", շ: "sh",
  ո: "o", չ: "ch", պ: "p", ջ: "j", ռ: "r", ս: "s", վ: "v", տ: "t", ր: "r", ց: "ts", ւ: "v",
  փ: "p", ք: "k", և: "ev", օ: "o", ֆ: "f",
};

export function armenianToLatin(text: string): string {
  return text.normalize("NFC").replace(/[Ա-Ֆա-և]+/g, (w) => {
    const chars = [...w];
    let out = "";
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const lo = ch.toLowerCase();
      const next = (chars[i + 1] ?? "").toLowerCase();
      let t: string;
      if (lo === "ո" && next === "ւ") {
        t = "u";
        i++;
      } else if (i === 0 && lo === "ե") t = "ye";
      else if (i === 0 && lo === "ո") t = "vo";
      else t = HY[lo] ?? "";
      out += ch !== lo ? cap(t) : t;
    }
    return out;
  });
}

// ── Japanese (kana) ─────────────────────────────────────────────────────
const KANA_ROMAJI: Record<string, string> = {
  あ: "a", い: "i", う: "u", え: "e", お: "o", か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko",
  さ: "sa", し: "shi", す: "su", せ: "se", そ: "so", た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to",
  な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no", は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo", や: "ya", ゆ: "yu", よ: "yo",
  ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro", わ: "wa", ゐ: "i", ゑ: "e", を: "o", ん: "n",
  が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go", ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
  だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do", ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo",
  ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po", ゔ: "vu", ゕ: "ka", ゖ: "ke",
  // A small ya/yu/yo after something that isn't an "i" syllable.
  ゃ: "ya", ゅ: "yu", ょ: "yo",
};
const SMALL_Y: Record<string, string> = { ゃ: "a", ゅ: "u", ょ: "o" };
const SMALL_VOWEL: Record<string, string> = { ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o", ゎ: "a" };
const JA_PUNCT: Record<string, string> = {
  "、": ", ", "。": ". ", "「": '"', "」": '"', "『": '"', "』": '"', "・": " ", "〜": " ~ ", "～": " ~ ",
  "！": "!", "？": "?", "（": "(", "）": ")", "　": " ", "…": "...",
};

/** Katakana → hiragana, so one table spells both. */
const toHiragana = (ch: string) => {
  const cp = ch.codePointAt(0)!;
  return cp >= 0x30a1 && cp <= 0x30f6 ? String.fromCodePoint(cp - 0x60) : ch;
};

function kanaRun(run: string): string {
  const chars = [...run].map(toHiragana);
  let out = "";
  let double = false;
  for (const ch of chars) {
    if (ch === "っ") {
      double = true;
      continue;
    }
    if (ch === "ー") continue; // long vowel: simplified Hepburn doesn't write it
    if (ch in SMALL_Y && /i$/.test(out)) {
      // き+ゃ → kya, し+ゃ → sha, ち+ゅ → chu, じ+ょ → jo
      out = /(sh|ch|j)i$/.test(out) ? out.slice(0, -1) + SMALL_Y[ch] : out.slice(0, -1) + "y" + SMALL_Y[ch];
      continue;
    }
    if (ch in SMALL_VOWEL) {
      // Loanword spellings: ファ fa, ティ ti, ウィ wi, チェ che.
      if (/(^|[^a-z])u$/.test(out) || out === "u") out = out.slice(0, -1) + "w" + SMALL_VOWEL[ch];
      else if (/[aeiou]$/.test(out)) out = out.slice(0, -1) + SMALL_VOWEL[ch];
      else out += SMALL_VOWEL[ch];
      continue;
    }
    let r = KANA_ROMAJI[ch];
    if (r === undefined) {
      out += ch;
      continue;
    }
    if (double) r = r.startsWith("ch") ? "t" + r : r[0] + r;
    double = false;
    out += r;
  }
  return cap(out);
}

/** Romanizes the kana of `text`; kanji and everything else are kept. */
export function japaneseToLatin(text: string): string {
  const s = text.normalize("NFKC"); // half-width katakana and full-width letters → standard forms
  const tokens = hasHan(s) ? kanjiTokens(s) : null;
  if (tokens) return tidyJapanese(readWithDictionary(tokens));
  return tidyJapanese(
    s
      // Kana after a kept kanji starts its own word ("恋 Suru…"), so the reading
      // can be typed in front of it.
      .replace(/[ぁ-ゖァ-ヺー]+/g, (run, at: number, str: string) =>
        (at > 0 && HAN.test(str[at - 1]) ? " " : "") + kanaRun(run),
      ),
  );
}

const tidyJapanese = (s: string) =>
  s
    .replace(/[、。「」『』・〜～！？（）　…]/g, (p) => JA_PUNCT[p] ?? p)
    .replace(/\s+/g, " ")
    .trim();

/**
 * With the kanji dictionary: one romaji word per dictionary word, read as
 * spoken (its pronunciation: "東京" → "Tokyo", particle "は" → "wa"). Verb
 * endings and suffixes join the word before them; particles stay lowercase
 * ("Koi suru" would be wrong, "Kimi no Na wa" is right).
 */
function readWithDictionary(tokens: KanjiToken[]): string {
  let out = "";
  for (const tok of tokens) {
    const surf = tok.surface_form;
    if (!/[ぁ-ゖァ-ヺー\p{Script=Han}]/u.test(surf)) {
      out += surf;
      continue;
    }
    const spoken = tok.pronunciation && tok.pronunciation !== "*" ? tok.pronunciation : tok.reading;
    const kana = spoken && spoken !== "*" ? spoken : surf;
    let romaji = kanaRun(kana).toLowerCase();
    if (/\p{Script=Han}/u.test(romaji)) romaji = surf; // unknown word: keep it
    const attach = tok.pos === "助動詞" || tok.pos_detail_1 === "接尾" || tok.pos_detail_1 === "非自立";
    const particle = tok.pos === "助詞";
    if (attach && out && /[a-z]$/i.test(out)) {
      out += romaji;
      continue;
    }
    const sep = out && !/\s$/.test(out) ? " " : "";
    out += sep + (particle && out ? romaji : cap(romaji));
  }
  return out;
}

// ── Chinese ─────────────────────────────────────────────────────────────
function pinyinRun(run: string): string[] {
  return pinyin(run, { toneType: "none", type: "array" }).map(cap);
}

/** Pinyin, one capitalized syllable per character ("青花瓷" → "Qing Hua Ci"). */
export function chineseToLatin(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\p{Script=Han}+/gu, (run) => ` ${pinyinRun(run).join(" ")} `)
    .replace(/[，。、！？（）「」《》　]/g, (p) => ({ "，": ", ", "。": ". ", "、": ", ", "！": "!", "？": "?", "（": "(", "）": ")", "　": " " })[p] ?? " ")
    .replace(/\s+([,.!?)])/g, "$1")
    .replace(/\(\s+/g, "(")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A Chinese personal name the way passports and Wikipedia write it: family
 * name, then the given name as one word ("周杰伦" → "Zhou Jielun"). Only for a
 * 2–4 character artist made of Han characters alone.
 */
export function chineseNameToLatin(name: string): string | null {
  const n = name.normalize("NFC").trim();
  if (!/^\p{Script=Han}{2,4}$/u.test(n)) return null;
  const syl = pinyin(n, { toneType: "none", type: "array", surname: "head" });
  return `${cap(syl[0])} ${cap(syl.slice(1).join(""))}`;
}

// ── Greek ───────────────────────────────────────────────────────────────
// ELOT 743 / the Greek passport spelling, without accents.
const GREEK = /[\u0370-\u03FF\u1F00-\u1FFF]/;
export const hasGreek = (v: string | undefined | null) => !!v && GREEK.test(v);

const EL: Record<string, string> = {
  α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "th", ι: "i", κ: "k", λ: "l", μ: "m",
  ν: "n", ξ: "x", ο: "o", π: "p", ρ: "r", σ: "s", ς: "s", τ: "t", υ: "y", φ: "f", χ: "ch", ψ: "ps", ω: "o",
};
/** Two letters read as one sound. Checked before single letters. */
const EL_PAIRS: Record<string, string> = {
  αι: "ai", ει: "ei", οι: "oi", ου: "ou", υι: "yi", γγ: "ng", γκ: "gk", γξ: "nx", γχ: "nch",
};
/** After α/ε, υ is v before a voiced sound and f before a voiceless one or at the end. */
const EL_VOICELESS = /[θκξπσςτφχψ]/;

export function greekToLatin(text: string): string {
  // Accents off, but the diaeresis (ϊ, ϋ) stays: it stops two vowels being read as one.
  const s = text.normalize("NFD").replace(/[\u0300-\u0307\u0309-\u036F]/g, "").normalize("NFC");
  const chars = [...s];
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const lo = ch.toLowerCase();
    if (!(lo in EL) && !/[ϊϋΐΰ]/.test(lo)) {
      out += ch;
      continue;
    }
    const next = (chars[i + 1] ?? "").toLowerCase();
    const prevLetter = /\p{L}/u.test(chars[i - 1] ?? "");
    let t: string;
    let used = 1;
    if (/[ϊΐ]/.test(lo)) t = "i";
    else if (/[ϋΰ]/.test(lo)) t = "y";
    else if ((lo === "α" || lo === "ε") && next === "υ") {
      const after = (chars[i + 2] ?? "").toLowerCase();
      t = (lo === "α" ? "a" : "e") + (!after || EL_VOICELESS.test(after) || !/\p{L}/u.test(after) ? "f" : "v");
      used = 2;
    } else if (lo === "μ" && next === "π") {
      t = prevLetter ? "mp" : "b";
      used = 2;
    } else if (lo === "ν" && next === "τ") {
      t = prevLetter ? "nt" : "d";
      used = 2;
    } else if (EL_PAIRS[lo + next]) {
      t = EL_PAIRS[lo + next];
      used = 2;
    } else t = EL[lo];
    if (ch !== lo) {
      const after = chars[i + used] ?? "";
      const wordCaps = after !== "" && after !== after.toLowerCase();
      t = wordCaps ? t.toUpperCase() : cap(t);
    }
    out += t;
    i += used - 1;
  }
  return out;
}

// ── Devanagari (Hindi, Marathi, Nepali) ─────────────────────────────────
// The spelling Bollywood titles use ("Tum Hi Ho", "Channa Mereya"): long and
// short vowels look the same, and the silent inherent "a" is dropped at the
// end of a word and between a vowel-consonant and a consonant-vowel
// ("कमला" → "Kamla"). That last rule is right for most Hindi, not all of it.
const DEVA = /[\u0900-\u097F]/;
export const hasDevanagari = (v: string | undefined | null) => !!v && DEVA.test(v);

const DV_CONS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n", ट: "t",
  ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d", ध: "dh", न: "n", प: "p", फ: "ph",
  ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", ळ: "l", व: "v", श: "sh", ष: "sh", स: "s", ह: "h",
  "\u0958": "q", "\u0959": "kh", "\u095A": "gh", "\u095B": "z", "\u095C": "r", "\u095D": "rh", "\u095E": "f", "\u095F": "y",
};
/** A consonant with a nukta dot reads differently: क़ q, ज़ z, फ़ f. */
const DV_NUKTA: Record<string, string> = { क: "q", ख: "kh", ग: "gh", ज: "z", ड: "r", ढ: "rh", फ: "f", य: "y" };
const DV_VOWEL: Record<string, string> = {
  अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ऋ: "ri", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऑ: "o", ऍ: "e",
};
const DV_SIGN: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e",
};
const DV_VIRAMA = "\u094D";
const DV_NUKTA_SIGN = "\u093C";

interface DvUnit {
  c: string; // consonant romanized ("" for an independent vowel)
  v: string; // vowel ("" after a virama)
  inherent: boolean; // v is the implicit "a" that may be silent
  tail: string; // anusvara/visarga after the vowel
}

function devanagariWord(word: string): string {
  const chars = [...word];
  const units: DvUnit[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch in DV_CONS) {
      let c = DV_CONS[ch];
      if (chars[i + 1] === DV_NUKTA_SIGN) {
        c = DV_NUKTA[ch] ?? c;
        i++;
      }
      const u: DvUnit = { c, v: "a", inherent: true, tail: "" };
      const n = chars[i + 1];
      if (n === DV_VIRAMA) {
        u.v = "";
        u.inherent = false;
        i++;
      } else if (n && n in DV_SIGN) {
        u.v = DV_SIGN[n];
        u.inherent = false;
        i++;
      }
      units.push(u);
    } else if (ch in DV_VOWEL) {
      units.push({ c: "", v: DV_VOWEL[ch], inherent: false, tail: "" });
    } else if ((ch === "ं" || ch === "ँ" || ch === "ः") && units.length) {
      const last = units[units.length - 1];
      last.tail += ch === "ः" ? "h" : "n";
      last.inherent = false; // "अंग" ang, not "ng"
    } else if (ch === "ॐ") units.push({ c: "", v: "om", inherent: false, tail: "" });
  }
  // An anusvara before p/b/m is an "m" ("अंबर" → "Ambar" stays, "संभव" → "Sambhav").
  units.forEach((u, i) => {
    if (u.tail.endsWith("n") && /^(p|b|m)/.test(units[i + 1]?.c ?? "")) u.tail = u.tail.slice(0, -1) + "m";
  });
  // Silent "a": the last one in a word of more than one syllable, then any
  // between a vowel-consonant and a consonant-vowel, right to left.
  if (units.length > 1 && units[units.length - 1].inherent) units[units.length - 1].v = "";
  for (let i = units.length - 2; i >= 1; i--) {
    const u = units[i];
    if (!u.inherent || !u.v) continue;
    const prev = units[i - 1];
    const next = units[i + 1];
    // Not after a nasal or a cluster: "ज़िंदगी" is "zindagi", not "zindgi".
    if (prev.v && !prev.tail && next.c && next.v) u.v = "";
  }
  return units.map((u) => u.c + u.v + u.tail).join("");
}

export function devanagariToLatin(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\u0900-\u0963\u0970-\u097F]+/g, (w) => cap(devanagariWord(w)))
    .replace(/[।॥]/g, ".")
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
}

// ── Arabic, Persian, Urdu ───────────────────────────────────────────────
// Like Hebrew, short vowels are rarely written, so text without them gets a
// readable guess ("حبيبي" → "Habibi") that the preview offers unticked; with
// the vowel marks (harakat) it is read as written.
const ARABIC = /[\u0600-\u06FF\u0750-\u077F]/;
export const hasArabic = (v: string | undefined | null) => !!v && ARABIC.test(v);

const AR_CONS: Record<string, string> = {
  ب: "b", ت: "t", ث: "th", ج: "j", ح: "h", خ: "kh", د: "d", ذ: "dh", ر: "r", ز: "z", س: "s", ش: "sh",
  ص: "s", ض: "d", ط: "t", ظ: "z", غ: "gh", ف: "f", ق: "q", ك: "k", ل: "l", م: "m", ن: "n", ه: "h",
  // Persian and Urdu letters.
  پ: "p", چ: "ch", ژ: "zh", گ: "g", ک: "k", ٹ: "t", ڈ: "d", ڑ: "r", ں: "n", ھ: "h", ہ: "h",
};
/** Persian reads these differently from Arabic. */
const FA_CONS: Record<string, string> = { ث: "s", ذ: "z", ض: "z", ظ: "z", ق: "gh", و: "v" };
const AR_HARAKA: Record<string, string> = {
  "\u064E": "a", "\u0650": "i", "\u064F": "u", "\u064B": "an", "\u064D": "in", "\u064C": "un", "\u0652": "", "\u0670": "a",
};
const AR_SHADDA = "\u0651";
const AR_VOWEL_LETTER = /[اآأإوىيیےۃة]/;
const PERSIAN = /[پچژگکی]/;

export function arabicIsGuess(text: string): boolean {
  if (!hasArabic(text)) return false;
  return text
    .split(/[^\u0600-\u06FF\u0750-\u077F]+/)
    .some((w) => ARABIC.test(w) && !/[\u064B-\u0650]/.test(w));
}

function arabicWord(word: string, persian: boolean): string {
  let w = word.replace(/\u0640/g, ""); // tatweel (stretching line)
  let prefix = "";
  if (!persian && w.length > 3 && w.startsWith("ال")) {
    prefix = "Al-";
    w = w.slice(2);
  }
  const chars = [...w];
  const pointed = /[\u064B-\u0650]/.test(w);
  let out = "";
  const lastIsVowel = () => /[aeiou]$/.test(out);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1] ?? "";
    const first = out === "";
    if (ch in AR_HARAKA) {
      out += AR_HARAKA[ch];
      continue;
    }
    if (ch === AR_SHADDA) {
      const m = out.match(/([bcdfghjklmnpqrstvwxyz]+)$/);
      if (m) out += m[1].slice(-1);
      continue;
    }
    let t: string;
    if (ch === "ا" || ch === "أ" || ch === "آ" || ch === "ى") t = /a$/.test(out) ? "" : "a";
    else if (ch === "إ") t = "i";
    else if (ch === "ة" || ch === "ۃ") t = "a";
    else if (ch === "ع" || ch === "ء" || ch === "ئ" || ch === "ؤ") t = first && !pointed && !(next in AR_HARAKA) ? "a" : "";
    else if (ch === "و") {
      if (persian && first) t = "v";
      else if (/u$/.test(out) && !(next in AR_HARAKA)) t = ""; // long u after a damma
      else t = first || lastIsVowel() || next in AR_HARAKA ? (persian ? "v" : "w") : "u";
    } else if (ch === "ي" || ch === "ی" || ch === "ے") {
      if (ch === "ے") t = "e";
      else if (/i$/.test(out) && !(next in AR_HARAKA)) t = ""; // long i after a kasra
      else t = first || lastIsVowel() || next in AR_HARAKA ? "y" : "i";
    } else {
      t = (persian ? FA_CONS[ch] : undefined) ?? AR_CONS[ch] ?? "";
    }
    out += t;
    // Unpointed: put an "a" between two consonants with nothing between
    // them — the commonest short vowel, as for Hebrew — except right after a
    // long vowel, where the consonant closes the syllable ("نانسي" → "Nansi").
    const afterLong = /[اوي]/.test(chars[i - 1] ?? "") && i > 1;
    if (!pointed && !afterLong && t && !/[aeiou]$/.test(t) && next && !(next in AR_HARAKA) && next !== AR_SHADDA) {
      const nextIsVowel = AR_VOWEL_LETTER.test(next) || next === "ع";
      if (!nextIsVowel && i + 1 < chars.length) out += "a";
    }
  }
  return prefix + cap(out);
}

export function arabicToLatin(text: string, persian?: boolean): string {
  const s = text.normalize("NFKC"); // presentation forms → letters
  const fa = persian ?? PERSIAN.test(s);
  return s
    .replace(/[\u0621-\u064A\u064B-\u0652\u0670\u0671-\u06D3\u0640\u0750-\u077F]+/g, (w) => arabicWord(w, fa))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/،/g, ",")
    .replace(/؟/g, "?");
}

// ── Thai ────────────────────────────────────────────────────────────────
// The Royal Thai General System, simplified. Words are found with the
// browser's own Thai dictionary (Intl.Segmenter); syllables are then read
// with the main spelling rules. Thai spelling has many exceptions, so these
// rows start unticked.
const THAI = /[\u0E01-\u0E5B]/;
export const hasThai = (v: string | undefined | null) => !!v && THAI.test(v);

const TH_INIT: Record<string, string> = {
  ก: "k", ข: "kh", ฃ: "kh", ค: "kh", ฅ: "kh", ฆ: "kh", ง: "ng", จ: "ch", ฉ: "ch", ช: "ch", ซ: "s", ฌ: "ch",
  ญ: "y", ฎ: "d", ฏ: "t", ฐ: "th", ฑ: "th", ฒ: "th", ณ: "n", ด: "d", ต: "t", ถ: "th", ท: "th", ธ: "th",
  น: "n", บ: "b", ป: "p", ผ: "ph", ฝ: "f", พ: "ph", ฟ: "f", ภ: "ph", ม: "m", ย: "y", ร: "r", ล: "l",
  ว: "w", ศ: "s", ษ: "s", ส: "s", ห: "h", ฬ: "l", อ: "", ฮ: "h", ฤ: "rue",
};
const TH_FINAL: Record<string, string> = {
  ก: "k", ข: "k", ค: "k", ฆ: "k", ง: "ng", จ: "t", ช: "t", ซ: "t", ฌ: "t", ญ: "n", ฎ: "t", ฏ: "t", ฐ: "t",
  ฑ: "t", ฒ: "t", ณ: "n", ด: "t", ต: "t", ถ: "t", ท: "t", ธ: "t", น: "n", บ: "p", ป: "p", พ: "p", ฟ: "p",
  ภ: "p", ม: "m", ย: "i", ร: "n", ล: "n", ว: "o", ศ: "t", ษ: "t", ส: "t", ฬ: "n", อ: "", ห: "", ฮ: "",
};
const TH_LEAD = "เแโใไ";
const TH_MARK = /[\u0E30-\u0E3A\u0E45\u0E47-\u0E4E]/; // vowels written above/below/after, tone marks
const TH_TONE = /[\u0E48-\u0E4B]/;
const isThCons = (c: string | undefined) => !!c && c in TH_INIT && c !== "ฤ";

function thaiWord(word: string): string {
  // A consonant under ์ (thanthakhat) is silent, with any vowel on it.
  const w = [...word.replace(/[\u0E01-\u0E2E][\u0E34\u0E38]?\u0E4C/g, "").replace(/[\u0E48-\u0E4B\u0E2F]/g, "")];
  let out = "";
  let p = 0;
  while (p < w.length) {
    let lead = "";
    if (TH_LEAD.includes(w[p])) lead = w[p++];
    if (!isThCons(w[p])) {
      if (w[p] === "ฤ") out += "rue";
      else if (lead) out += lead === "แ" ? "ae" : lead === "โ" ? "o" : lead === "เ" ? "e" : "ai";
      else if (w[p] && !TH_MARK.test(w[p])) out += w[p];
      p++;
      continue;
    }
    let c1 = w[p++];
    // Leading ห (and อ before ย) only changes the tone: "หนึ่ง" → "nueng".
    if ((c1 === "ห" && "งญนมยรลว".includes(w[p] ?? "_")) || (c1 === "อ" && w[p] === "ย")) c1 = w[p++];
    let initial = TH_INIT[c1];
    // Clusters: kr, kl, kw, khr, khl, khw, tr, pr, pl, phr, phl.
    const c2 = w[p];
    const after = w[p + 1];
    const clusterOk =
      (("กขคตปพผ".includes(c1) && (c2 === "ร" || c2 === "ล")) || ("กขค".includes(c1) && c2 === "ว")) &&
      (lead !== "" || (after !== undefined && TH_MARK.test(after)));
    if (clusterOk) {
      initial = c1 === "ท" && c2 === "ร" ? "s" : initial + TH_INIT[c2];
      p++;
    }
    let vowel = "";
    let marks = "";
    while (p < w.length && TH_MARK.test(w[p])) marks += w[p++];
    const nx = w[p];
    if (lead === "เ") {
      if (marks.includes("ี") && nx === "ย") (vowel = "ia"), p++;
      else if (marks.includes("ื") && nx === "อ") (vowel = "uea"), p++;
      else if (marks.includes("า")) vowel = marks.includes("ะ") ? "o" : "ao";
      else if (!marks && nx === "อ") (vowel = "oe"), p++;
      else if (marks.includes("ิ")) vowel = "oe";
      else vowel = "e";
    } else if (lead === "แ") vowel = "ae";
    else if (lead === "โ") vowel = "o";
    else if (lead) vowel = "ai";
    else if (marks.includes("ั")) {
      if (nx === "ว") (vowel = "ua"), p++;
      else vowel = "a";
    } else if (marks.includes("ำ")) vowel = "am";
    else if (marks.includes("ิ") || marks.includes("ี")) vowel = "i";
    else if (marks.includes("ึ")) vowel = "ue";
    else if (marks.includes("ื")) {
      vowel = "ue";
      if (nx === "อ") p++;
    } else if (marks.includes("ุ") || marks.includes("ู")) vowel = "u";
    else if (marks.includes("า") || marks.includes("ะ")) vowel = "a";
    else if (marks.includes("็")) vowel = "o";
    else if (nx === "อ" && (w[p + 1] === undefined || isThCons(w[p + 1]))) (vowel = "o"), p++;
    else if (nx === "ว" && isThCons(w[p + 1]) && !TH_MARK.test(w[p + 2] ?? "")) (vowel = "ua"), p++;
    else if (nx === "ร" && (w[p + 1] === undefined || isThCons(w[p + 1]) || TH_LEAD.includes(w[p + 1]))) {
      vowel = "on"; // "พร" → "phon"
      p++;
    } else {
      // No vowel written: "o" when a final consonant closes the syllable,
      // "a" when the next consonant starts a syllable of its own.
      const closes =
        isThCons(nx) &&
        (w[p + 1] === undefined || TH_LEAD.includes(w[p + 1]) || (isThCons(w[p + 1]) && TH_MARK.test(w[p + 2] ?? "")));
      vowel = closes ? "o" : "a";
    }
    let final = "";
    const f = w[p];
    if (isThCons(f) && (w[p + 1] === undefined || isThCons(w[p + 1]) || TH_LEAD.includes(w[p + 1]))) {
      const opensNext = isThCons(w[p + 1]) && w[p + 2] === undefined && vowel === "a" && !marks;
      if (!opensNext) {
        final = TH_FINAL[f] ?? "";
        p++;
        if (final === "i" && /i$/.test(vowel)) final = ""; // ไทย → "thai"
      }
    }
    while (p < w.length && TH_TONE.test(w[p])) p++;
    out += initial + vowel + final;
  }
  return out;
}

export function thaiToLatin(text: string): string {
  const seg = new Intl.Segmenter("th", { granularity: "word" });
  const words: string[] = [];
  let prev = "";
  for (const { segment } of seg.segment(text.normalize("NFC"))) {
    if (segment === "ๆ") {
      if (prev) words.push(" " + prev); // ๆ repeats the word before it
      continue;
    }
    if (THAI.test(segment)) {
      const repeat = segment.endsWith("ๆ");
      prev = cap(thaiWord(segment.replace(/ๆ/g, "")));
      if (repeat) prev += " " + prev;
      words.push((words.length && !/\s$/.test(words[words.length - 1]) ? " " : "") + prev);
    } else {
      prev = "";
      words.push(segment);
    }
  }
  return words.join("").replace(/\s+/g, " ").trim();
}

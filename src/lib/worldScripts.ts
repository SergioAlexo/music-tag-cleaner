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
  return text
    .normalize("NFKC") // half-width katakana and full-width letters → standard forms
    // Kana after a kept kanji starts its own word ("恋 Suru…"), so the reading
    // can be typed in front of it.
    .replace(/[ぁ-ゖァ-ヺー]+/g, (run, at: number, s: string) =>
      (at > 0 && HAN.test(s[at - 1]) ? " " : "") + kanaRun(run),
    )
    .replace(/[、。「」『』・〜～！？（）　…]/g, (p) => JA_PUNCT[p] ?? p)
    .replace(/\s+/g, " ")
    .trim();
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

/**
 * Japanese kanji readings from the IPADIC dictionary (kuromoji.js), an
 * optional download on the Components page (~17 MB). A kanji has several
 * readings and only a dictionary of words can pick one ("東京" → トーキョー),
 * so without it the More scripts ⇄ Latin button keeps kanji as written.
 *
 * kuromoji's own loaders fetch the files by path (Node `fs`, or XHR in a
 * browser), which a Tauri webview can't do with app-data files. So this
 * module takes the gzipped files from a caller (`loadFile`) and fills
 * kuromoji's dictionary itself — the same steps as its DictionaryLoader.
 *
 * No Tauri imports, so tests can feed it the files from node_modules.
 */
import Tokenizer from "kuromoji/src/Tokenizer";
import DynamicDictionaries from "kuromoji/src/dict/DynamicDictionaries";

export interface KanjiToken {
  surface_form: string;
  /** 名詞, 動詞, 助詞 (particle), 助動詞 (auxiliary), 記号 (symbol)… */
  pos: string;
  /** 接尾 (suffix), 非自立 (dependent)… */
  pos_detail_1: string;
  /** Katakana reading; missing for unknown words. */
  reading?: string;
  /** Katakana as spoken: long vowels as ー, particle は as ワ. */
  pronunciation?: string;
}

/** The dictionary's files, in the order `buildKanjiReader` loads them. */
export const KANJI_DICT_FILES = [
  "base.dat.gz",
  "check.dat.gz",
  "tid.dat.gz",
  "tid_pos.dat.gz",
  "tid_map.dat.gz",
  "cc.dat.gz",
  "unk.dat.gz",
  "unk_pos.dat.gz",
  "unk_map.dat.gz",
  "unk_char.dat.gz",
  "unk_compat.dat.gz",
  "unk_invoke.dat.gz",
] as const;

let tokenizer: { tokenize(text: string): KanjiToken[] } | null = null;

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

/** Loads the dictionary; `loadFile` returns one gzipped file's bytes. */
export async function buildKanjiReader(loadFile: (name: string) => Promise<ArrayBuffer>): Promise<void> {
  const [base, check, tid, tidPos, tidMap, cc, unk, unkPos, unkMap, unkChar, unkCompat, unkInvoke] = await Promise.all(
    KANJI_DICT_FILES.map(async (name) => gunzip(await loadFile(name))),
  );
  const dic = new DynamicDictionaries();
  dic.loadTrie(new Int32Array(base), new Int32Array(check));
  dic.loadTokenInfoDictionaries(new Uint8Array(tid), new Uint8Array(tidPos), new Uint8Array(tidMap));
  dic.loadConnectionCosts(new Int16Array(cc));
  dic.loadUnknownDictionaries(
    new Uint8Array(unk),
    new Uint8Array(unkPos),
    new Uint8Array(unkMap),
    new Uint8Array(unkChar),
    new Uint32Array(unkCompat),
    new Uint8Array(unkInvoke),
  );
  tokenizer = new Tokenizer(dic);
}

export const kanjiReaderReady = () => tokenizer !== null;

/** Words of `text` with their readings, or null when the dictionary isn't loaded. */
export function kanjiTokens(text: string): KanjiToken[] | null {
  return tokenizer ? tokenizer.tokenize(text) : null;
}

/** Forgets the loaded dictionary (after it is removed on the Components page). */
export function resetKanjiReader(): void {
  tokenizer = null;
}

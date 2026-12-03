// kuromoji ships no types; these are the two internals lib/kanjiReader.ts uses.
declare module "kuromoji/src/dict/DynamicDictionaries" {
  export default class DynamicDictionaries {
    loadTrie(base: Int32Array, check: Int32Array): this;
    loadTokenInfoDictionaries(tokenInfo: Uint8Array, pos: Uint8Array, targetMap: Uint8Array): this;
    loadConnectionCosts(cc: Int16Array): this;
    loadUnknownDictionaries(
      unk: Uint8Array,
      unkPos: Uint8Array,
      unkMap: Uint8Array,
      catMap: Uint8Array,
      compatCatMap: Uint32Array,
      invokeDef: Uint8Array,
    ): this;
  }
}

declare module "kuromoji/src/Tokenizer" {
  import type DynamicDictionaries from "kuromoji/src/dict/DynamicDictionaries";
  export default class Tokenizer {
    constructor(dic: DynamicDictionaries);
    tokenize(text: string): { surface_form: string; pos: string; pos_detail_1: string; reading?: string; pronunciation?: string }[];
  }
}

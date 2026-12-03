/**
 * Tauri side of the kanji dictionary (see `kanjiReader.ts` for what it does
 * and `src-tauri/src/commands/langpacks.rs` for the download).
 */
import { invoke } from "@tauri-apps/api/core";
import { buildKanjiReader, kanjiReaderReady, resetKanjiReader } from "./kanjiReader";

export interface LangPackInfo {
  installed: boolean;
  size: number;
  downloadSize: number;
}

export const kanjiDictInfo = () => invoke<LangPackInfo>("kanji_dict_info");

let loading: Promise<boolean> | null = null;

/**
 * Loads the dictionary if it is installed and not loaded yet (once; ~0.5 s).
 * False when it isn't installed — kanji are then kept as written.
 */
export function ensureKanjiReader(): Promise<boolean> {
  if (kanjiReaderReady()) return Promise.resolve(true);
  loading ??= (async () => {
    try {
      if (!(await kanjiDictInfo()).installed) return false;
      await buildKanjiReader((name) => invoke<ArrayBuffer>("kanji_dict_file", { name }));
      return true;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

export async function installKanjiDict(): Promise<void> {
  await invoke("install_kanji_dict");
  await ensureKanjiReader();
}

export async function removeKanjiDict(): Promise<void> {
  resetKanjiReader();
  await invoke("remove_kanji_dict");
}

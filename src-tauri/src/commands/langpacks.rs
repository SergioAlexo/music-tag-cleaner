//! Optional language data, downloaded on request from the Components page.
//!
//! The only pack so far is the Japanese kanji dictionary (IPADIC as built by
//! kuromoji.js 0.1.2, ~17 MB gzipped). It is too big to ship with every copy
//! of the app for the few libraries that need it, and it never changes, so it
//! is fetched from the npm registry's CDN at a pinned version and every file
//! is checked against the SHA-256 it had when this code was written — a
//! changed or tampered file is refused, not loaded. The frontend reads the
//! files through `kanji_dict_file` and builds the reader itself
//! (`src/lib/kanjiReader.ts`).

use std::path::PathBuf;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

const KANJI_BASE_URL: &str = "https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/dict/";

/// (file, size in bytes, SHA-256) — from the kuromoji 0.1.2 npm package.
const KANJI_FILES: &[(&str, u64, &str)] = &[
    ("base.dat.gz", 3_956_825, "0803327762e1c93ca731e4319ab8343340f2806bb84941207782cde9d2d5a8eb"),
    ("check.dat.gz", 3_111_633, "193ae0035fff6fe812b58d9ee730e7a7d7ee601d918481ce51075c58114f6cc9"),
    ("tid.dat.gz", 1_605_820, "d43d831cb6fb0f0a411739cd287a6d5e998e121a8daca614df14a81a0dcac586"),
    ("tid_pos.dat.gz", 5_916_009, "60dbfc99a6ab993f30c5dab648bec6ad7f9aaefa5c14e1843837d95e509f8895"),
    ("tid_map.dat.gz", 1_485_576, "33efd5ffd87a70f669add093fa39dee44341d58f940844ef107c8fd98bb795b2"),
    ("cc.dat.gz", 1_692_067, "02b7631be0d4de3a1a75cd9f9cc51536e4f94c9e6b389b813e06ba0f6e7de765"),
    ("unk.dat.gz", 10_512, "f7f991cdeb9bfd3e9c0e4577cc50ee0815a11c508cccd444a9d3ab3c81521100"),
    ("unk_pos.dat.gz", 10_540, "5b183a29f281acc7e0542beca47b83f7985047c0a2d27e78a66f32276be5ad11"),
    ("unk_map.dat.gz", 1_190, "6df12460e5477230bb6fd9641def918b699fc0a8868016b6c9f794488630509b"),
    ("unk_char.dat.gz", 306, "9a8e86fd9aff32d323fbb59f5a7006f05927a11f8173c90712cc56293aeb3225"),
    ("unk_compat.dat.gz", 338, "50f60aa29bc2e86c2903ab8c825bb6fa604d2b294d96941c1d3924259791899d"),
    ("unk_invoke.dat.gz", 1_140, "6b210889548457c3006913afd12c8b525562255f2709e404604be9614a25e94c"),
];

/// Written last, so a half-finished download never counts as installed.
const DONE_MARKER: &str = "complete";

fn kanji_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("langpacks")
        .join("kanji-ipadic"))
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LangPackInfo {
    pub installed: bool,
    /// Bytes on disk (0 when not installed).
    pub size: u64,
    /// Download size, for the button label.
    pub download_size: u64,
}

#[tauri::command]
pub fn kanji_dict_info(app: AppHandle) -> Result<LangPackInfo, String> {
    let dir = kanji_dir(&app)?;
    let installed = dir.join(DONE_MARKER).is_file();
    let size = if installed {
        KANJI_FILES
            .iter()
            .filter_map(|(name, _, _)| std::fs::metadata(dir.join(name)).ok())
            .map(|m| m.len())
            .sum()
    } else {
        0
    };
    Ok(LangPackInfo { installed, size, download_size: KANJI_FILES.iter().map(|(_, s, _)| s).sum() })
}

#[tauri::command]
pub async fn install_kanji_dict(app: AppHandle) -> Result<(), String> {
    let dir = kanji_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(dir.join(DONE_MARKER));
    let client = crate::commands::download::client()?;
    let total: u64 = KANJI_FILES.iter().map(|(_, s, _)| s).sum();
    let mut before: u64 = 0;
    for (name, size, sha) in KANJI_FILES {
        let dest = dir.join(name);
        // A file from an earlier, interrupted run that already checks out is kept.
        let have = std::fs::read(&dest).ok().filter(|b| sha256_hex(b) == *sha).is_some();
        if !have {
            let url = format!("{KANJI_BASE_URL}{name}");
            crate::commands::download::download_to_file(&client, &url, &dest, |done, _| {
                emit_progress(&app, before + done, total)
            })
            .await?;
            let bytes = std::fs::read(&dest).map_err(|e| e.to_string())?;
            if sha256_hex(&bytes) != *sha {
                let _ = std::fs::remove_file(&dest);
                return Err(format!(
                    "{name} did not match its expected checksum, so it was not installed. Try again later."
                ));
            }
        }
        before += size;
        emit_progress(&app, before, total);
    }
    std::fs::write(dir.join(DONE_MARKER), "kuromoji@0.1.2").map_err(|e| e.to_string())?;
    Ok(())
}

fn emit_progress(app: &AppHandle, downloaded: u64, total: u64) {
    let _ = app.emit(
        "langpack-progress",
        serde_json::json!({ "pack": "kanjiDict", "downloaded": downloaded, "total": total }),
    );
}

#[tauri::command]
pub fn remove_kanji_dict(app: AppHandle) -> Result<(), String> {
    let dir = kanji_dir(&app)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("Could not remove the kanji dictionary: {e}"))?;
    }
    Ok(())
}

/// One gzipped dictionary file as raw bytes (an ArrayBuffer on the JS side —
/// a JSON array of 6 million numbers would take seconds to pass over).
#[tauri::command]
pub fn kanji_dict_file(app: AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    // Only the known file names: `name` comes from the webview.
    if !KANJI_FILES.iter().any(|(n, _, _)| *n == name) {
        return Err(format!("Unknown dictionary file {name}"));
    }
    let dir = kanji_dir(&app)?;
    if !dir.join(DONE_MARKER).is_file() {
        return Err("The kanji dictionary is not installed".to_string());
    }
    let bytes = std::fs::read(dir.join(&name)).map_err(|e| format!("Could not read {name}: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_list_matches_the_frontend_and_has_valid_hashes() {
        let ts = include_str!("../../../src/lib/kanjiReader.ts");
        for (name, size, sha) in KANJI_FILES {
            assert!(ts.contains(&format!("\"{name}\"")), "{name} missing from kanjiReader.ts");
            assert!(*size > 0);
            assert_eq!(sha.len(), 64);
            assert!(sha.chars().all(|c| c.is_ascii_hexdigit()));
        }
        assert_eq!(KANJI_FILES.len(), 12);
    }
}

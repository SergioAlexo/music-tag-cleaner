//! Playlists → a Rekordbox USB stick for CDJs/XDJs.
//!
//! The work lives in the MIT `rb-exp` crate (github.com/sergioalexo/rb-exp),
//! split out of this file so other people can use and build on it, also as a
//! standalone CLI. It builds a rekordbox `collection.xml` for the chosen
//! playlists from Rekordbox's `master.db` (hot cues, loops, colours, and the
//! beat grid read from Rekordbox's own `PQTZ` so baken copies that analysis
//! instead of regenerating it), then `baken-export` writes `export.pdb`,
//! OneLibrary, `PIONEER/USBANLZ`, artwork and `Contents/`.
//!
//! This module only adapts it to Tauri: blocking work off the main thread,
//! progress as events, one cancellable export at a time.

use std::path::Path;
use std::sync::Mutex;

use rb_exp::{export, CancelToken, ExportRequest, ExportSummary, Progress};
use tauri::{AppHandle, Emitter};

/// The export that is running, so Cancel can reach it.
static CANCEL: Mutex<Option<CancelToken>> = Mutex::new(None);

/// Points baken's "pass --generate-analysis" hint at the dialog's checkbox.
fn for_the_dialog(mut s: ExportSummary) -> ExportSummary {
    for k in &mut s.skipped {
        k.reason = k.reason.replace("pass --generate-analysis", "tick \"Analyse tracks Rekordbox hasn't\"");
    }
    s
}

/// Checks everything and reports what the export would do; writes nothing.
#[tauri::command]
pub async fn usb_export_preview(request: ExportRequest) -> Result<ExportSummary, String> {
    tauri::async_runtime::spawn_blocking(move || export::preview(&request).map(for_the_dialog))
        .await
        .map_err(|_| "The USB export check panicked".to_string())?
}

struct Emit(AppHandle);
impl Progress for Emit {
    fn on_file_done(&self, done: usize, total: usize, file: &Path) {
        let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let _ = self.0.emit("usb-export-progress", serde_json::json!({ "done": done, "total": total, "file": name }));
    }
}

/// Writes the stick. Emits `usb-export-progress` per file; `usb_export_cancel` stops it.
#[tauri::command]
pub async fn usb_export_run(app: AppHandle, request: ExportRequest) -> Result<ExportSummary, String> {
    let token = CancelToken::new();
    *CANCEL.lock().unwrap() = Some(token.clone());
    let res = tauri::async_runtime::spawn_blocking(move || export::run(&request, &Emit(app), &token).map(for_the_dialog))
        .await
        .map_err(|_| "The USB export panicked".to_string())?;
    *CANCEL.lock().unwrap() = None;
    res
}

#[tauri::command]
pub fn usb_export_cancel() {
    if let Some(t) = CANCEL.lock().unwrap().as_ref() {
        t.cancel();
    }
}

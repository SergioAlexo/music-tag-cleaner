//! "What would carry over" between two DJ apps, using the `truelib` engine
//! (github.com/SergioAlexo/truelibrary) as a separate program.
//!
//! Read-only by construction: the only commands ever built here are `formats`,
//! `detect` and `convert ... --dry-run` (see `preview_args`), callers cannot
//! add arguments, and a result that does not say `dry_run: true` is refused.
//! truelib's writers are not verified against the real apps yet, so applying a
//! conversion is deliberately not offered.
//!
//! truelib is an engine and not a Cargo dependency because its repo is private
//! while this one is public: a git dependency would break every public build.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

use super::engines::{engine_command, find_engine};

const ENGINE: &str = "truelib";
/// Examples kept per kind of loss.
const EXAMPLES: usize = 5;

/// One preview at a time: each reads whole libraries.
static RUNNING: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Format {
    pub id: String,
    #[serde(alias = "display_name")]
    pub name: String,
    pub capabilities: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FoundLibrary {
    pub format: String,
    pub path: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Overview {
    pub installed: bool,
    pub formats: Vec<Format>,
    pub found: Vec<FoundLibrary>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Loss {
    pub kind: String,
    /// The field or reason some kinds carry ("rating", "Fade In").
    pub what: Option<String>,
    pub count: u64,
    pub examples: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub source_tracks: u64,
    pub tracks_added: usize,
    pub tracks_updated: usize,
    pub cues_changed: usize,
    pub playlists_added: usize,
    pub playlists_replaced: usize,
    pub losses: Vec<Loss>,
    pub warnings: Vec<String>,
}

fn valid_format(id: &str) -> bool {
    id.starts_with(|c: char| c.is_ascii_lowercase())
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// A path inside a folder that does not exist, for a target app that has no
/// library here. A dry run only names it; nothing is created.
fn placeholder(format: &str) -> Result<PathBuf, String> {
    let mut b = [0u8; 8];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    let tag: String = b.iter().map(|x| format!("{x:02x}")).collect();
    let leaf = match format {
        "traktor" => "collection.nml",
        "serato" => "_Serato_",
        "engine" => "Engine Library",
        "rekordbox-usb" => "USB",
        "mixxx" => "mixxxdb.sqlite",
        "virtualdj" => "database.xml",
        "rekordbox-db" => {
            return Err("Rekordbox's database was not found on this computer".to_string())
        }
        _ => "library.xml",
    };
    Ok(std::env::temp_dir().join(format!("mtc-preview-{tag}")).join(leaf))
}

/// The one conversion command this module can build. `--experimental` only gets
/// past truelib's "this writer is experimental" refusal, which it also applies
/// to dry runs.
fn preview_args(
    from: &str,
    from_path: &str,
    to: &str,
    to_path: Option<&str>,
) -> Result<Vec<String>, String> {
    if !valid_format(from) || !valid_format(to) {
        return Err("Unknown library type".to_string());
    }
    if from == to {
        return Err("Pick two different apps".to_string());
    }
    if from_path.trim().is_empty() {
        return Err("Choose the library to read".to_string());
    }
    let (target, mode) = match to_path {
        // truelib splits its target list at commas.
        Some(p) if p.contains(',') => {
            return Err("The target library's path contains a comma, which truelib can't handle".to_string())
        }
        Some(p) => (p.to_string(), "upsert"),
        None => (placeholder(to)?.to_string_lossy().into_owned(), "create"),
    };
    Ok(vec![
        "--json".into(),
        "convert".into(),
        "--from".into(),
        format!("{from}={from_path}"),
        "--to".into(),
        format!("{to}={target}"),
        "--mode".into(),
        mode.into(),
        "--dry-run".into(),
        "--experimental".into(),
    ])
}

/// Runs truelib and returns the one JSON document it prints.
fn run(exe: &Path, args: &[String]) -> Result<Value, String> {
    let out = engine_command(exe)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Could not start truelib: {e}"))?;
    let parsed: Option<Value> = serde_json::from_slice(&out.stdout).ok();
    if let Some(e) = parsed.as_ref().and_then(|v| v.get("error")).and_then(Value::as_str) {
        return Err(e.to_string());
    }
    match parsed {
        Some(v) if out.status.success() => Ok(v),
        _ => {
            let err = String::from_utf8_lossy(&out.stderr);
            let last = err.lines().rev().find(|l| !l.trim().is_empty());
            Err(format!(
                "truelib failed: {}",
                last.map(str::to_string).unwrap_or_else(|| out.status.to_string())
            ))
        }
    }
}

/// `"LoopDropped"` or `{"FieldUnsupported": "rating"}`.
fn kind_of(v: &Value) -> Option<(String, Option<String>)> {
    if let Some(s) = v.as_str() {
        return Some((s.to_string(), None));
    }
    let (k, w) = v.as_object()?.iter().next()?;
    Some((k.clone(), w.as_str().map(str::to_string)))
}

/// The full outcome lists every track path (megabytes for a real library), so
/// only counts and a few examples go to the window.
fn shape(v: &Value) -> Result<Preview, String> {
    if v.get("dry_run").and_then(Value::as_bool) != Some(true) {
        return Err("truelib did not confirm a dry run; the result was discarded".to_string());
    }
    let target = v
        .pointer("/targets/0")
        .ok_or("truelib returned no result for the target")?;
    let len = |field: &str| {
        target
            .pointer(&format!("/plan/{field}"))
            .and_then(Value::as_array)
            .map_or(0, Vec::len)
    };
    let list = |v: &Value, p: &str| v.pointer(p).and_then(Value::as_array).cloned().unwrap_or_default();

    let examples: Vec<_> = list(target, "/losses/examples")
        .iter()
        .filter_map(|e| Some((kind_of(e.get("kind")?)?, e.get("detail")?.as_str()?.to_string())))
        .collect();
    let mut losses: Vec<Loss> = list(target, "/losses/by_kind")
        .iter()
        .filter_map(|pair| {
            let (kind, what) = kind_of(pair.get(0)?)?;
            let found = examples
                .iter()
                .filter(|((k, w), _)| *k == kind && *w == what)
                .map(|(_, d)| d.clone())
                .take(EXAMPLES)
                .collect();
            Some(Loss { count: pair.get(1)?.as_u64()?, examples: found, kind, what })
        })
        .collect();
    losses.sort_by_key(|l| std::cmp::Reverse(l.count));

    let warnings = list(v, "/warnings")
        .iter()
        .chain(&list(target, "/warnings"))
        .filter_map(Value::as_str)
        // About command-line flags for a real run, which this app never does.
        .filter(|w| !w.starts_with("a real run would refuse"))
        .filter(|w| !w.ends_with("does not exist yet; it will be created"))
        .map(str::to_string)
        .collect();

    Ok(Preview {
        source_tracks: v.get("source_tracks").and_then(Value::as_u64).unwrap_or(0),
        tracks_added: len("tracks_added"),
        tracks_updated: len("tracks_updated"),
        cues_changed: len("cues_changed"),
        playlists_added: len("playlists_added"),
        playlists_replaced: len("playlists_replaced"),
        losses,
        warnings,
    })
}

fn overview(exe: &Path) -> Result<Overview, String> {
    let parse = |v| serde_json::from_value(v).map_err(|e| format!("Unexpected truelib output: {e}"));
    let formats: Vec<Format> = parse(run(exe, &["--json".into(), "formats".into()])?)?;
    let found: Vec<FoundLibrary> = serde_json::from_value(run(exe, &["--json".into(), "detect".into()])?)
        .map_err(|e| format!("Unexpected truelib output: {e}"))?;
    Ok(Overview { installed: true, formats, found })
}

#[tauri::command]
pub async fn library_preview_overview(app: AppHandle) -> Result<Overview, String> {
    tauri::async_runtime::spawn_blocking(move || match find_engine(&app, ENGINE)? {
        Some(exe) => overview(&exe),
        None => Ok(Overview { installed: false, formats: vec![], found: vec![] }),
    })
    .await
    .map_err(|_| "Looking for DJ libraries failed unexpectedly".to_string())?
}

/// `to_path`: the target app's existing library to compare with, or `None` to
/// preview a new, empty one.
#[tauri::command]
pub async fn library_preview_run(
    app: AppHandle,
    from: String,
    from_path: String,
    to: String,
    to_path: Option<String>,
) -> Result<Preview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _one = RUNNING
            .try_lock()
            .map_err(|_| "A preview is still running. Try again when it has finished.".to_string())?;
        let exe = find_engine(&app, ENGINE)?.ok_or("The truelib engine is not installed")?;
        shape(&run(&exe, &preview_args(&from, &from_path, &to, to_path.as_deref())?)?)
    })
    .await
    .map_err(|_| "The preview failed unexpectedly".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn every_conversion_is_a_dry_run() {
        for to_path in [None, Some("C:\\Mixxx\\mixxxdb.sqlite")] {
            let a = preview_args("rekordbox-db", "C:\\rb\\master.db", "mixxx", to_path).unwrap();
            assert!(a.contains(&"--dry-run".to_string()));
            for never in ["--yes", "--force", "--report", "sync", "restore"] {
                assert!(!a.contains(&never.to_string()), "{never}");
            }
            let mode = &a[a.iter().position(|x| x == "--mode").unwrap() + 1];
            assert_eq!(mode, if to_path.is_some() { "upsert" } else { "create" });
        }
    }

    #[test]
    fn bad_requests_are_refused() {
        let ok = Some("x.nml");
        assert!(preview_args("--yes", "a", "traktor", ok).is_err());
        assert!(preview_args("mixxx", "a", "traktor=evil", ok).is_err());
        assert!(preview_args("mixxx", "a", "mixxx", ok).is_err());
        assert!(preview_args("mixxx", " ", "traktor", ok).is_err());
        assert!(preview_args("mixxx", "a", "traktor", Some("a,serato=b")).is_err());
        assert!(preview_args("mixxx", "a", "rekordbox-db", None).is_err());
    }

    #[test]
    fn a_placeholder_is_never_created() {
        let p = placeholder("serato").unwrap();
        assert!(!p.exists() && !p.parent().unwrap().exists());
    }

    #[test]
    fn a_result_that_is_not_a_dry_run_is_refused() {
        assert!(shape(&json!({"dry_run": false, "targets": [{}]})).is_err());
        assert!(shape(&json!({"targets": [{}]})).is_err());
    }

    #[test]
    fn shapes_counts_losses_and_warnings() {
        let p = shape(&json!({
            "dry_run": true, "source_tracks": 3,
            "warnings": ["a real run would refuse: serato modifies audio files; confirm with --yes", "1 audio file(s) not found:\n  a.mp3"],
            "targets": [{
                "plan": {"tracks_added": ["a", "b"], "tracks_updated": ["c"], "cues_changed": ["a"], "playlists_added": ["P"]},
                "losses": {"total": 5, "by_kind": [[{"FieldUnsupported": "rating"}, 1], ["LoopDropped", 4]],
                    "examples": [{"track": 0, "kind": "LoopDropped", "detail": "loop at 1 s dropped"},
                                 {"track": null, "kind": {"FieldUnsupported": "rating"}, "detail": "12 ratings"}]},
                "warnings": []
            }]
        }))
        .unwrap();
        assert_eq!((p.source_tracks, p.tracks_added, p.tracks_updated, p.playlists_replaced), (3, 2, 1, 0));
        assert_eq!(p.losses[0], Loss { kind: "LoopDropped".into(), what: None, count: 4, examples: vec!["loop at 1 s dropped".into()] });
        assert_eq!(p.losses[1].what.as_deref(), Some("rating"));
        assert_eq!(p.warnings.len(), 1);
    }

    /// The real engine on this computer's real libraries:
    /// `MTC_TRUELIB=<truelib.exe> cargo test real_preview -- --ignored --nocapture`.
    /// The library folders must be identical afterwards.
    #[test]
    #[ignore]
    fn real_preview_changes_nothing() {
        let exe = PathBuf::from(std::env::var("MTC_TRUELIB").unwrap());
        let o = overview(&exe).unwrap();
        let print = |dir: &Path| {
            let mut v: Vec<_> = std::fs::read_dir(dir)
                .unwrap()
                .flatten()
                .filter(|e| e.path().is_file())
                .map(|e| (e.path(), blake3::hash(&std::fs::read(e.path()).unwrap()), e.metadata().unwrap().modified().unwrap()))
                .collect();
            v.sort_by(|a, b| a.0.cmp(&b.0));
            v
        };
        let dirs: Vec<PathBuf> = o.found.iter().map(|f| Path::new(&f.path).parent().unwrap().to_path_buf()).collect();
        let before: Vec<_> = dirs.iter().map(|d| print(d)).collect();
        for f in &o.found {
            for to in ["mixxx", "rekordbox-db", "traktor", "serato", "virtualdj", "engine"] {
                if to == f.format {
                    continue;
                }
                let target = o.found.iter().find(|x| x.format == to).map(|x| x.path.as_str());
                let args = preview_args(&f.format, &f.path, to, target).unwrap();
                let p = shape(&run(&exe, &args).unwrap()).unwrap();
                println!("{} -> {to}: {} tracks, +{} ~{}, {} kinds of loss", f.format, p.source_tracks, p.tracks_added, p.tracks_updated, p.losses.len());
                assert!(p.source_tracks > 0);
            }
        }
        assert!(before == dirs.iter().map(|d| print(d)).collect::<Vec<_>>());
    }
}

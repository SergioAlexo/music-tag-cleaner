//! The OpenAI Codex CLI (ChatGPT sign-in) as an AI backend, next to the
//! Claude CLI (`claude_cli.rs`). Same idea: drive a CLI that is already
//! installed and signed in, so AI Clean / playlists / "New button" run on the
//! owner's existing ChatGPT plan with no API key.
//!
//! The integration is `codex exec`, Codex's documented non-interactive mode:
//!
//!   codex exec --skip-git-repo-check --sandbox read-only --color never
//!              --output-last-message <file> [-m <model>] -
//!
//! - The prompt always goes through stdin (`-`): tag prompts easily pass the
//!   Windows command-line limit, and an npm-installed `codex.cmd` shim makes
//!   argument quoting fragile anyway.
//! - `--sandbox read-only` and a throwaway working directory: the prompt is
//!   built from tag data, which must never be able to make the agent edit
//!   files or run commands that change anything.
//! - The answer is read from `--output-last-message` (stdout carries progress
//!   output too), falling back to stdout when the file is empty.
//!
//! Prompt building and response parsing are the shared `ai::*` /
//! `ai_playlist::*` helpers, so every backend follows the same rules.

use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::Serialize;

use crate::commands::ai;
use crate::commands::ai_playlist;
use crate::commands::claude_cli::run_cli_with_timeout;
use crate::commands::ffmpeg::hide_console;
use crate::models::{CleanedTrack, PlaylistAiResult, PlaylistSetSpec, PlaylistTrackInput, TrackInput};

const PING_TIMEOUT: Duration = Duration::from_secs(60);
const VERSION_TIMEOUT: Duration = Duration::from_secs(15);
const CONNECT_HOSTS: &[&str] = &["chatgpt.com", "api.openai.com"];
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

const OFFLINE_MESSAGE: &str = "No internet connection — the Codex CLI needs to reach OpenAI. \
    Check your connection and try again.";
const NOT_SIGNED_IN_MESSAGE: &str = "The Codex CLI is installed but not signed in. Use \
    \"Sign in\" in Settings (runs `codex login`), then try again.";
const NOT_FOUND_MESSAGE: &str = "No Codex CLI found — install it (npm i -g @openai/codex), or \
    switch the AI backend in Settings.";

/// Real batches: Codex is slower to start than a plain completion.
fn batch_timeout(tracks: usize) -> Duration {
    Duration::from_secs((90 + 6 * tracks as u64).min(420))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexCliInfo {
    pub found: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    /// It answered a trivial prompt: signed in and usable.
    pub logged_in: bool,
    pub error: Option<String>,
    /// `"offline" | "timeout" | "not_logged_in" | "other"` when `error` is set.
    pub error_kind: Option<String>,
}

#[derive(Debug)]
struct CodexError {
    kind: &'static str,
    message: String,
}

impl CodexError {
    fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self { kind, message: message.into() }
    }
}

/// Executable names to look for, most direct first. npm installs a `.cmd`
/// shim on Windows; the standalone release is a real `codex.exe`.
fn exe_names() -> &'static [&'static str] {
    if cfg!(target_os = "windows") {
        &["codex.exe", "codex.cmd"]
    } else {
        &["codex"]
    }
}

pub fn find_codex() -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    // Not on the app's PATH when it was launched before the install, or from
    // Explorer: the usual install locations.
    if let Some(appdata) = std::env::var_os("APPDATA") {
        dirs.push(PathBuf::from(appdata).join("npm"));
    }
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let home = PathBuf::from(home);
        dirs.push(home.join(".local").join("bin"));
        dirs.push(home.join(".npm-global").join("bin"));
        dirs.push(home.join(".codex").join("bin"));
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    for dir in dirs {
        for name in exe_names() {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// A `Command` for `exe`. A `.cmd` shim has to go through `cmd /C`.
fn command_for(exe: &Path) -> Command {
    let is_cmd = exe
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
    let mut cmd = if is_cmd {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(exe);
        c
    } else {
        Command::new(exe)
    };
    hide_console(&mut cmd);
    cmd
}

fn openai_reachable() -> bool {
    CONNECT_HOSTS.iter().any(|host| {
        (*host, 443u16)
            .to_socket_addrs()
            .ok()
            .and_then(|mut a| a.next())
            .is_some_and(|addr| TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT).is_ok())
    })
}

fn version_of(exe: &Path) -> Option<String> {
    let mut cmd = command_for(exe);
    cmd.arg("--version");
    let out = run_cli_with_timeout(cmd, VERSION_TIMEOUT, None).ok()?;
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!v.is_empty()).then_some(v)
}

/// Classifies a failed run from its output. Pure, so it can be tested.
fn classify_failure(stderr: &str, stdout: &str) -> CodexError {
    let all = format!("{stderr}\n{stdout}");
    let t = all.to_ascii_lowercase();
    if ["not logged in", "codex login", "please log in", "unauthorized", "401", "no credentials", "sign in"]
        .iter()
        .any(|p| t.contains(p))
    {
        return CodexError::new("not_logged_in", NOT_SIGNED_IN_MESSAGE);
    }
    if ["error sending request", "dns error", "connection refused", "timed out", "network is unreachable", "failed to connect"]
        .iter()
        .any(|p| t.contains(p))
    {
        return CodexError::new("offline", OFFLINE_MESSAGE);
    }
    let detail = all
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("no output");
    CodexError::new("other", format!("Codex CLI: {detail}"))
}

/// Runs one prompt through `codex exec` and returns the final answer text.
fn run_prompt(exe: &Path, prompt: &str, model: Option<&str>, limit: Duration) -> Result<String, CodexError> {
    if !openai_reachable() {
        return Err(CodexError::new("offline", OFFLINE_MESSAGE));
    }
    let work = std::env::temp_dir().join(format!("mtc-codex-{}", std::process::id()));
    std::fs::create_dir_all(&work).map_err(|e| CodexError::new("other", format!("Codex scratch folder: {e}")))?;
    let answer_file = work.join(format!("answer-{}.txt", std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)));

    let mut cmd = command_for(exe);
    cmd.current_dir(&work)
        .arg("exec")
        .arg("--skip-git-repo-check")
        .arg("--sandbox")
        .arg("read-only")
        .arg("--color")
        .arg("never")
        .arg("--output-last-message")
        .arg(&answer_file);
    if let Some(m) = model.filter(|m| !m.trim().is_empty()) {
        cmd.arg("--model").arg(m);
    }
    cmd.arg("-");

    let full_prompt = format!(
        "{prompt}\n\nAnswer with only the requested output. Do not run commands, read files or edit anything."
    );
    let out = run_cli_with_timeout(cmd, limit, Some(full_prompt)).map_err(|(timed_out, msg)| {
        if timed_out {
            CodexError::new(
                "timeout",
                format!("The Codex CLI didn't answer within {} s — try a smaller batch.", limit.as_secs()),
            )
        } else {
            CodexError::new("other", msg.replace("Claude", "Codex"))
        }
    })?;
    let answer = std::fs::read_to_string(&answer_file).unwrap_or_default();
    let _ = std::fs::remove_file(&answer_file);
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if !out.status.success() {
        return Err(classify_failure(&stderr, &stdout));
    }
    let text = if answer.trim().is_empty() { stdout } else { answer };
    if text.trim().is_empty() {
        return Err(CodexError::new("other", "The Codex CLI returned an empty response"));
    }
    Ok(text)
}

#[tauri::command]
pub async fn codex_cli_info() -> CodexCliInfo {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(exe) = find_codex() else {
            return CodexCliInfo {
                found: false,
                path: None,
                version: None,
                logged_in: false,
                error: Some("No Codex CLI found. Install it with `npm i -g @openai/codex`.".into()),
                error_kind: Some("other".into()),
            };
        };
        let version = version_of(&exe);
        let (logged_in, error) = match run_prompt(&exe, "Reply with exactly: OK", None, PING_TIMEOUT) {
            Ok(_) => (true, None),
            Err(e) => (false, Some(e)),
        };
        CodexCliInfo {
            found: true,
            path: Some(exe.to_string_lossy().to_string()),
            version,
            logged_in,
            error_kind: error.as_ref().map(|e| e.kind.to_string()),
            error: error.map(|e| e.message),
        }
    })
    .await
    .unwrap_or(CodexCliInfo {
        found: false,
        path: None,
        version: None,
        logged_in: false,
        error: Some("The Codex CLI probe failed unexpectedly".into()),
        error_kind: Some("other".into()),
    })
}

/// Installs the CLI with npm (the documented install). Needs Node.js.
#[tauri::command]
pub async fn install_codex_cli() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut cmd = if cfg!(target_os = "windows") {
            let mut c = Command::new("cmd");
            c.args(["/C", "npm", "install", "-g", "@openai/codex"]);
            c
        } else {
            let mut c = Command::new("npm");
            c.args(["install", "-g", "@openai/codex"]);
            c
        };
        hide_console(&mut cmd);
        let out = cmd
            .output()
            .map_err(|e| format!("Could not run npm (is Node.js installed?): {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            let detail = err.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("unknown error");
            return Err(format!("Install failed: {detail}"));
        }
        Ok(())
    })
    .await
    .map_err(|_| "The installer task panicked".to_string())?
}

/// Opens a visible terminal running `codex login` (it opens a browser for the
/// ChatGPT sign-in, which can't be driven headlessly).
#[tauri::command]
pub async fn open_codex_login() -> Result<(), String> {
    let exe = find_codex().ok_or_else(|| NOT_FOUND_MESSAGE.to_string())?;
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .arg("/K")
            .arg(&exe)
            .arg("login")
            .spawn()
            .map_err(|e| format!("Could not open a terminal: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        let escaped = exe.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"");
        Command::new("osascript")
            .arg("-e")
            .arg(format!("tell application \"Terminal\" to do script \"\\\"{escaped}\\\" login\""))
            .spawn()
            .map_err(|e| format!("Could not open a terminal: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("x-terminal-emulator")
            .arg("-e")
            .arg(&exe)
            .arg("login")
            .spawn()
            .map_err(|e| format!("Could not open a terminal: {e}"))?;
    }
    Ok(())
}

async fn run_blocking(prompt: String, model: Option<String>, limit: Duration) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let exe = find_codex().ok_or_else(|| NOT_FOUND_MESSAGE.to_string())?;
        run_prompt(&exe, &prompt, model.as_deref(), limit).map_err(|e| e.message)
    })
    .await
    .map_err(|_| "The Codex CLI task panicked".to_string())?
}

#[tauri::command]
pub async fn codex_clean_batch(
    tracks: Vec<TrackInput>,
    transliterate_scripts: Vec<String>,
    fields: Option<Vec<String>>,
    model: Option<String>,
) -> Result<Vec<CleanedTrack>, String> {
    let prompt = ai::build_clean_prompt(&tracks, &transliterate_scripts, fields.as_deref())?;
    let text = run_blocking(prompt, model, batch_timeout(tracks.len())).await?;
    ai::parse_cleaned(&text)
}

#[tauri::command]
pub async fn codex_generate_text(prompt: String, model: Option<String>) -> Result<String, String> {
    run_blocking(prompt, model, Duration::from_secs(240)).await
}

#[tauri::command]
pub async fn codex_playlist_batch(
    pool: Vec<PlaylistTrackInput>,
    instructions: String,
    sets: Vec<PlaylistSetSpec>,
    model: Option<String>,
) -> Result<PlaylistAiResult, String> {
    let pool_ids: Vec<u32> = pool.iter().map(|t| t.id).collect();
    let prompt = ai_playlist::build_playlist_prompt(&pool, &instructions, &sets)?;
    let text = run_blocking(prompt, model, batch_timeout(pool_ids.len())).await?;
    Ok(ai_playlist::parse_playlist_response(&text, &pool_ids))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_login_offline_and_other() {
        assert_eq!(classify_failure("Error: Not logged in. Run `codex login`", "").kind, "not_logged_in");
        assert_eq!(classify_failure("error sending request for url (https://chatgpt.com/...)", "").kind, "offline");
        let other = classify_failure("", "boom\nmodel not found\n");
        assert_eq!(other.kind, "other");
        assert!(other.message.contains("model not found"));
    }

    #[test]
    fn batch_timeout_is_capped() {
        assert_eq!(batch_timeout(0), Duration::from_secs(90));
        assert_eq!(batch_timeout(1000), Duration::from_secs(420));
    }
}

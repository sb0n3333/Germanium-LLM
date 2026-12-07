use std::process::Stdio;

use rusqlite::Connection;
use serde::Serialize;
use tauri::State;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

use crate::db;
use crate::state::AppState;

pub const SANDBOX_ENABLED: &str = "sandbox.enabled";
pub const SANDBOX_DISTRO: &str = "sandbox.distro";
pub const SANDBOX_WORKSPACE: &str = "sandbox.workspace";

const MAX_OUTPUT: usize = 20_000;
const RUN_TIMEOUT_SECS: u64 = 120;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone)]
pub struct SandboxSettings {
    pub enabled: bool,
    pub distro: String,
    pub workspace: String,
}

impl SandboxSettings {
    /// A sandbox is usable when it is enabled and a workspace directory is set.
    pub fn ready(&self) -> bool {
        self.enabled && !self.distro.trim().is_empty() && !self.workspace.trim().is_empty()
    }
}

pub fn load(conn: &Connection) -> SandboxSettings {
    SandboxSettings {
        enabled: db::get_setting(conn, SANDBOX_ENABLED).as_deref() == Some("1"),
        distro: db::get_setting(conn, SANDBOX_DISTRO)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Ubuntu".to_string()),
        workspace: db::get_setting(conn, SANDBOX_WORKSPACE).unwrap_or_default(),
    }
}

/// Translate a Windows path (`C:\Users\me\project`) to its WSL mount
/// (`/mnt/c/Users/me/project`). Linux paths are returned untouched.
pub fn to_wsl_path(path: &str) -> String {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.starts_with('/') {
        return trimmed.to_string();
    }

    let normalized = trimmed.replace('\\', "/");
    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        let rest = normalized[2..].trim_start_matches('/');
        if rest.is_empty() {
            format!("/mnt/{drive}")
        } else {
            format!("/mnt/{drive}/{rest}")
        }
    } else {
        // Relative Windows path: treat it as being on the system drive.
        format!("/mnt/c/{}", normalized.trim_start_matches('/'))
    }
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

fn decode_wsl_output(bytes: &[u8]) -> String {
    // `wsl.exe -l -q` writes UTF-16LE on Windows when the output is not a
    // console. Detect it by counting NUL bytes and decode accordingly.
    let nul = bytes.iter().filter(|b| **b == 0).count();
    if bytes.len() >= 4 && nul > bytes.len() / 4 {
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    }
}

fn truncate(text: String) -> String {
    if text.chars().count() <= MAX_OUTPUT {
        text
    } else {
        let mut out: String = text.chars().take(MAX_OUTPUT).collect();
        out.push_str("\n… [output truncated]");
        out
    }
}

pub async fn list_distros() -> Vec<String> {
    let mut cmd = Command::new("wsl.exe");
    cmd.args(["-l", "-q"]);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let Ok(child) = cmd.spawn() else {
        return Vec::new();
    };
    let Ok(Ok(output)) = timeout(Duration::from_secs(15), child.wait_with_output()).await else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }

    decode_wsl_output(&output.stdout)
        .lines()
        .map(|line| line.trim().trim_start_matches('\u{feff}').to_string())
        .filter(|line| !line.is_empty())
        .collect()
}

pub async fn run_shell(
    settings: &SandboxSettings,
    command: &str,
    workdir: Option<&str>,
) -> Result<String, String> {
    if settings.distro.trim().is_empty() {
        return Err("sandbox: no WSL distribution selected".to_string());
    }
    if command.trim().is_empty() {
        return Err("run_shell: empty command".to_string());
    }

    let dir = workdir
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(settings.workspace.trim());
    if dir.is_empty() {
        return Err("sandbox: workspace directory is not configured".to_string());
    }

    let wsl_dir = to_wsl_path(dir);
    let script = format!("cd -- {} && {}", shell_quote(&wsl_dir), command);

    let mut cmd = Command::new("wsl.exe");
    cmd.arg("-d")
        .arg(settings.distro.trim())
        .arg("--")
        .arg("bash")
        .arg("-lc")
        .arg(&script);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let child = cmd
        .spawn()
        .map_err(|e| format!("sandbox: could not start WSL ({e})"))?;

    let output = match timeout(Duration::from_secs(RUN_TIMEOUT_SECS), child.wait_with_output()).await
    {
        Ok(Ok(output)) => output,
        Ok(Err(e)) => return Err(format!("sandbox: command failed ({e})")),
        Err(_) => {
            return Err(format!(
                "sandbox: command timed out after {RUN_TIMEOUT_SECS}s"
            ))
        }
    };

    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !stderr.trim().is_empty() {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(&stderr);
    }
    if text.trim().is_empty() {
        text = "(no output)".to_string();
    }
    if !output.status.success() {
        text.push_str(&format!(
            "\n[exit code {}]",
            output
                .status
                .code()
                .map(|c| c.to_string())
                .unwrap_or_else(|| "unknown".to_string())
        ));
    }

    Ok(truncate(text))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SandboxConfig {
    pub enabled: bool,
    pub distro: String,
    pub workspace: String,
    pub available: bool,
    pub distros: Vec<String>,
    pub ready: bool,
}

fn read_config(state: &State<'_, AppState>) -> Result<SandboxSettings, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(load(&conn))
}

#[tauri::command]
pub async fn get_sandbox_config(state: State<'_, AppState>) -> Result<SandboxConfig, String> {
    let settings = read_config(&state)?;
    let distros = list_distros().await;
    let available = !distros.is_empty();
    let ready = settings.ready() && available;
    Ok(SandboxConfig {
        enabled: settings.enabled,
        distro: settings.distro,
        workspace: settings.workspace,
        available,
        distros,
        ready,
    })
}

#[tauri::command]
pub fn set_sandbox_config(
    state: State<'_, AppState>,
    enabled: bool,
    distro: String,
    workspace: String,
) -> Result<SandboxConfig, String> {
    let distro = distro.trim().to_string();
    let workspace = workspace.trim().to_string();
    {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        db::set_setting(&conn, SANDBOX_ENABLED, if enabled { "1" } else { "0" })
            .map_err(|e| e.to_string())?;
        db::set_setting(&conn, SANDBOX_DISTRO, &distro).map_err(|e| e.to_string())?;
        db::set_setting(&conn, SANDBOX_WORKSPACE, &workspace).map_err(|e| e.to_string())?;
    }
    let settings = read_config(&state)?;
    let ready = settings.ready();
    Ok(SandboxConfig {
        enabled: settings.enabled,
        distro: settings.distro,
        workspace: settings.workspace,
        available: true,
        distros: Vec::new(),
        ready,
    })
}

#[tauri::command]
pub async fn test_sandbox(state: State<'_, AppState>) -> Result<String, String> {
    let settings = read_config(&state)?;
    if !settings.ready() {
        return Err(
            "sandbox is not configured: enable it and set a workspace directory".to_string(),
        );
    }
    run_shell(&settings, "uname -a && pwd && ls -la", None).await
}

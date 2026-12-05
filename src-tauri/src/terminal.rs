//! Simple command runner behind the 0.2.0 dock Terminal tab.
//!
//! This is intentionally not a PTY: each command is a fresh PowerShell process
//! and the working directory is carried by the UI. Real ConPTY sessions land
//! with the 0.2.2 Agent Workspace.

use std::path::PathBuf;
use std::process::Stdio;
use std::time::Instant;

use serde::Serialize;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

const RUN_TIMEOUT_SECS: u64 = 120;
const MAX_OUTPUT: usize = 200_000;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalResult {
    pub stdout: String,
    pub stderr: String,
    pub code: i32,
    pub duration_ms: u64,
    pub cwd: String,
}

fn resolve_cwd(cwd: Option<String>) -> Result<PathBuf, String> {
    let raw = cwd.unwrap_or_default();
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() {
        return std::env::current_dir().map_err(|e| format!("cannot resolve working directory: {e}"));
    }
    let path = PathBuf::from(trimmed);
    let resolved = std::fs::canonicalize(&path)
        .map_err(|e| format!("cannot open '{}': {e}", path.display()))?;
    if !resolved.is_dir() {
        return Err(format!("'{}' is not a directory", resolved.display()));
    }
    Ok(resolved)
}

fn truncate_output(text: String) -> String {
    if text.len() <= MAX_OUTPUT {
        return text;
    }
    let mut end = MAX_OUTPUT;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let mut out = text[..end].to_string();
    out.push_str("\n… output truncated …");
    out
}

/// Run one command and return its streams. `cd` is handled in-process so the
/// dock can change directories without spawning PowerShell.
#[tauri::command]
pub async fn terminal_run(command: String, cwd: Option<String>) -> Result<TerminalResult, String> {
    let started = Instant::now();
    let dir = resolve_cwd(cwd)?;

    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("terminal: empty command".to_string());
    }

    if let Some(rest) = trimmed.strip_prefix("cd ") {
        let target = rest.trim().trim_matches('"');
        if target.is_empty() {
            return Err("cd: missing directory".to_string());
        }
        let mut next = PathBuf::from(target);
        if next.is_relative() {
            next = dir.join(next);
        }
        let resolved = std::fs::canonicalize(&next)
            .map_err(|e| format!("cd: cannot open '{}': {e}", next.display()))?;
        if !resolved.is_dir() {
            return Err(format!("cd: '{}' is not a directory", resolved.display()));
        }
        return Ok(TerminalResult {
            stdout: String::new(),
            stderr: String::new(),
            code: 0,
            duration_ms: started.elapsed().as_millis() as u64,
            cwd: resolved.to_string_lossy().into_owned(),
        });
    }

    let script = format!(
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; {command}"
    );

    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &script,
    ])
    .current_dir(&dir)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .env("NO_COLOR", "1");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let child = cmd
        .spawn()
        .map_err(|e| format!("terminal: could not start PowerShell ({e})"))?;

    let output = match timeout(Duration::from_secs(RUN_TIMEOUT_SECS), child.wait_with_output()).await
    {
        Ok(Ok(output)) => output,
        Ok(Err(e)) => return Err(format!("terminal: command failed ({e})")),
        Err(_) => {
            return Err(format!(
                "terminal: command timed out after {RUN_TIMEOUT_SECS}s"
            ))
        }
    };

    let stdout = truncate_output(String::from_utf8_lossy(&output.stdout).into_owned());
    let stderr = truncate_output(String::from_utf8_lossy(&output.stderr).into_owned());
    let code = output.status.code().unwrap_or(-1);

    Ok(TerminalResult {
        stdout,
        stderr,
        code,
        duration_ms: started.elapsed().as_millis() as u64,
        cwd: dir.to_string_lossy().into_owned(),
    })
}

// ---------------------------------------------------------------------------
// Interactive PTY sessions (ConPTY on Windows)
// ---------------------------------------------------------------------------

use std::io::{Read, Write};

use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use tauri::{AppHandle, Emitter, State};

use crate::state::AppState;

pub struct PtySession {
    pub master: Box<dyn MasterPty + Send>,
    pub writer: Box<dyn Write + Send>,
    pub child: Box<dyn portable_pty::Child + Send + Sync>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PtyOutput {
    id: String,
    data: String,
}

#[tauri::command]
pub fn pty_open(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    cwd: Option<String>,
) -> Result<(), String> {
    let mut sessions = state.pty.lock().map_err(|e| e.to_string())?;
    if sessions.contains_key(&id) {
        return Ok(());
    }
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: 30,
            cols: 120,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;
    let mut cmd = CommandBuilder::new("powershell.exe");
    cmd.args(["-NoLogo", "-NoProfile"]);
    if let Some(dir) = cwd.filter(|value| !value.trim().is_empty()) {
        cmd.cwd(dir);
    }
    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let emit_id = id.clone();
    let app_handle = app.clone();
    std::thread::spawn(move || {
        let mut buffer = [0u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    let _ = app_handle.emit(
                        "pty://output",
                        PtyOutput {
                            id: emit_id.clone(),
                            data: String::from_utf8_lossy(&buffer[..n]).into_owned(),
                        },
                    );
                }
                Err(_) => break,
            }
        }
    });

    sessions.insert(
        id,
        PtySession {
            master: pair.master,
            writer,
            child,
        },
    );
    Ok(())
}

#[tauri::command]
pub fn pty_write(state: State<'_, AppState>, id: String, data: String) -> Result<(), String> {
    let mut sessions = state.pty.lock().map_err(|e| e.to_string())?;
    let session = sessions.get_mut(&id).ok_or("terminal is not open")?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    session.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(
    state: State<'_, AppState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = state.pty.lock().map_err(|e| e.to_string())?;
    let session = sessions.get(&id).ok_or("terminal is not open")?;
    session
        .master
        .resize(PtySize {
            rows: rows.max(2),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_close(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut sessions = state.pty.lock().map_err(|e| e.to_string())?;
    if let Some(mut session) = sessions.remove(&id) {
        let _ = session.child.kill();
    }
    Ok(())
}

#[cfg(all(test, windows))]
mod pty_tests {
    use super::*;

    #[test]
    fn pty_runs_powershell() {
        let system = native_pty_system();
        let pair = system
            .openpty(PtySize {
                rows: 20,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        let mut cmd = CommandBuilder::new("powershell.exe");
        cmd.args(["-NoLogo", "-NoProfile", "-Command", "Write-Output PTYOK"]);
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut buffer = [0u8; 4096];
        let mut text = String::new();
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    text.push_str(&String::from_utf8_lossy(&buffer[..n]));
                    if text.contains("PTYOK") {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = child.kill();
        assert!(text.contains("PTYOK"), "pty output: {text}");
    }
}

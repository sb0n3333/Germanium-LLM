//! Project verification command run after edits (tests/lint).

use std::path::PathBuf;
use std::process::Stdio;
use std::time::Instant;

use serde::Serialize;
use tauri::State;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

use crate::db;
use crate::state::AppState;
use crate::workspace;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyResult {
    pub stdout: String,
    pub stderr: String,
    pub code: i32,
    pub duration_ms: u64,
}

fn per_chat(conversation_id: &str) -> String {
    format!("verify.command.{conversation_id}")
}

fn command(conn: &rusqlite::Connection, conversation_id: &str) -> String {
    db::get_setting(conn, &per_chat(conversation_id))
        .or_else(|| db::get_setting(conn, "verify.command"))
        .unwrap_or_default()
}

fn root(state: &State<'_, AppState>, conversation_id: &str) -> Result<PathBuf, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    workspace::engine_root(&conn, conversation_id)
}

#[tauri::command]
pub fn verify_get(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<String, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(command(&conn, &conversation_id))
}

#[tauri::command]
pub fn verify_set(
    state: State<'_, AppState>,
    conversation_id: String,
    command_text: String,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    if command_text.trim().is_empty() {
        conn.execute(
            "DELETE FROM settings WHERE key = ?1",
            [per_chat(&conversation_id)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    } else {
        db::set_setting(&conn, &per_chat(&conversation_id), command_text.trim())
            .map_err(|e| e.to_string())
    }
}

pub async fn run_command(root: &PathBuf, command_text: &str) -> Result<VerifyResult, String> {
    if command_text.trim().is_empty() {
        return Err("no verification command configured".to_string());
    }
    let started = Instant::now();
    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        command_text,
    ])
    .current_dir(root)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .env("NO_COLOR", "1")
    .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    let child = cmd.spawn().map_err(|e| format!("cannot start verification: {e}"))?;
    let output = match timeout(Duration::from_secs(300), child.wait_with_output()).await {
        Ok(Ok(output)) => output,
        Ok(Err(e)) => return Err(format!("verification failed: {e}")),
        Err(_) => return Err("verification timed out after 300s".to_string()),
    };
    Ok(VerifyResult {
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        code: output.status.code().unwrap_or(-1),
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub async fn verify_run(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<VerifyResult, String> {
    let cmd_text = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        command(&conn, &conversation_id)
    };
    let root = root(&state, &conversation_id)?;
    run_command(&root, &cmd_text).await
}

//! Git integration for the Agent Workspace, driven by the system `git.exe`.

use std::path::PathBuf;

use serde::Serialize;
use tauri::State;
use tokio::process::Command;

use crate::state::AppState;
use crate::workspace;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    pub path: String,
    pub index: String,
    pub worktree: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranches {
    pub current: String,
    pub branches: Vec<String>,
}

fn root(state: &State<'_, AppState>, conversation_id: &str) -> Result<PathBuf, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    workspace::engine_root(&conn, conversation_id)
}

async fn git(root: &PathBuf, args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .output()
        .await
        .map_err(|e| format!("cannot start git: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    if !output.status.success() {
        return Err(if stderr.trim().is_empty() {
            format!("git exited with {}", output.status)
        } else {
            stderr
        });
    }
    Ok(if stderr.trim().is_empty() {
        stdout
    } else {
        format!("{stdout}{stderr}")
    })
}

#[tauri::command]
pub async fn git_status(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Vec<GitFile>, String> {
    let root = root(&state, &conversation_id)?;
    let text = git(&root, &["status", "--porcelain=v1"]).await?;
    let mut files = Vec::new();
    for line in text.lines() {
        if line.len() < 4 {
            continue;
        }
        let index = line[0..1].to_string();
        let worktree = line[1..2].to_string();
        let path = line[3..].trim();
        let path = path.rsplit(" -> ").next().unwrap_or(path).to_string();
        files.push(GitFile {
            path,
            index,
            worktree,
        });
    }
    Ok(files)
}

#[tauri::command]
pub async fn git_diff(
    state: State<'_, AppState>,
    conversation_id: String,
    path: String,
    staged: bool,
) -> Result<String, String> {
    let root = root(&state, &conversation_id)?;
    if staged {
        git(&root, &["diff", "--cached", "--", &path]).await
    } else {
        git(&root, &["diff", "--", &path]).await
    }
}

#[tauri::command]
pub async fn git_stage(
    state: State<'_, AppState>,
    conversation_id: String,
    paths: Vec<String>,
) -> Result<(), String> {
    let root = root(&state, &conversation_id)?;
    let mut args = vec!["add", "--"];
    args.extend(paths.iter().map(String::as_str));
    git(&root, &args).await.map(|_| ())
}

#[tauri::command]
pub async fn git_unstage(
    state: State<'_, AppState>,
    conversation_id: String,
    paths: Vec<String>,
) -> Result<(), String> {
    let root = root(&state, &conversation_id)?;
    let mut args = vec!["reset", "HEAD", "--"];
    args.extend(paths.iter().map(String::as_str));
    git(&root, &args).await.map(|_| ())
}

#[tauri::command]
pub async fn git_commit(
    state: State<'_, AppState>,
    conversation_id: String,
    message: String,
) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err("commit message is empty".to_string());
    }
    let root = root(&state, &conversation_id)?;
    git(&root, &["commit", "-m", message.trim()]).await
}

#[tauri::command]
pub async fn git_branches(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<GitBranches, String> {
    let root = root(&state, &conversation_id)?;
    let current = git(&root, &["rev-parse", "--abbrev-ref", "HEAD"]).await?;
    let list = git(&root, &["branch", "--format=%(refname:short)"]).await?;
    Ok(GitBranches {
        current: current.trim().to_string(),
        branches: list
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(str::to_string)
            .collect(),
    })
}

#[tauri::command]
pub async fn git_checkout(
    state: State<'_, AppState>,
    conversation_id: String,
    branch: String,
) -> Result<(), String> {
    let root = root(&state, &conversation_id)?;
    git(&root, &["checkout", &branch]).await.map(|_| ())
}

#[tauri::command]
pub async fn git_restore(
    state: State<'_, AppState>,
    conversation_id: String,
    path: String,
) -> Result<(), String> {
    let root = root(&state, &conversation_id)?;
    git(&root, &["checkout", "--", &path]).await.map(|_| ())
}

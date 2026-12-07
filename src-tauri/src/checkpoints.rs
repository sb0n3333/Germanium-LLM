//! Checkpoints for the Agent Workspace: snapshot file contents before an agent
//! edit, then restore a whole checkpoint or one file.
//!
//! Stored under `%APPDATA%\com.sb0n3.germanium\checkpoints\<conversation>\<id>`.
//! Each checkpoint keeps `manifest.json` plus numbered `.bak` files. Storage is
//! bounded to the newest 50 checkpoints.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Manager;

const MAX_CHECKPOINTS: usize = 50;
const MAX_TOTAL_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointFile {
    pub relative: String,
    /// Absolute original path.
    pub path: String,
    pub backup: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    pub id: String,
    pub created_at: i64,
    pub label: String,
    pub files: Vec<CheckpointFile>,
}

/// Ids arrive from the renderer, so they must never contain path separators or
/// `..`: `Path::join` with an absolute value would replace the base entirely.
fn safe_segment(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn conversation_dir(base: &Path, conversation_id: &str) -> PathBuf {
    if safe_segment(conversation_id) {
        base.join("checkpoints").join(conversation_id)
    } else {
        base.join("checkpoints").join("invalid")
    }
}

fn checkpoint_dir(base: &Path, conversation_id: &str, id: &str) -> Result<PathBuf, String> {
    if !safe_segment(conversation_id) || !safe_segment(id) {
        return Err("invalid checkpoint id".to_string());
    }
    Ok(conversation_dir(base, conversation_id).join(id))
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis() as i64)
        .unwrap_or(0)
}

fn read_manifest(dir: &Path) -> Option<Checkpoint> {
    let raw = std::fs::read_to_string(dir.join("manifest.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

fn usage(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter_map(|entry| entry.metadata().ok())
        .filter(|meta| meta.is_file())
        .map(|meta| meta.len())
        .sum()
}

fn prune(conv_dir: &Path) {
    let Ok(entries) = std::fs::read_dir(conv_dir) else {
        return;
    };
    let mut items: Vec<(PathBuf, i64, u64)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if !path.is_dir() {
                return None;
            }
            let manifest = read_manifest(&path)?;
            Some((path.clone(), manifest.created_at, usage(&path)))
        })
        .collect();
    items.sort_by_key(|(_, created, _)| *created);

    while items.len() > MAX_CHECKPOINTS {
        if let Some((path, _, _)) = items.first().cloned() {
            let _ = std::fs::remove_dir_all(path);
            items.remove(0);
        }
    }
    let mut total: u64 = items.iter().map(|(_, _, size)| *size).sum();
    while total > MAX_TOTAL_BYTES && items.len() > 1 {
        if let Some((path, _, size)) = items.first().cloned() {
            let _ = std::fs::remove_dir_all(path);
            total = total.saturating_sub(size);
            items.remove(0);
        }
    }
}

/// Snapshot `(absolute path, relative path, previous contents)` tuples.
pub fn create(
    base: &Path,
    conversation_id: &str,
    label: &str,
    files: &[(String, String, String)],
) -> Result<Option<Checkpoint>, String> {
    if files.is_empty() {
        return Ok(None);
    }
    let conv_dir = conversation_dir(base, conversation_id);
    std::fs::create_dir_all(&conv_dir).map_err(|e| e.to_string())?;

    let mut id = now_millis().to_string();
    let mut suffix = 1;
    while conv_dir.join(&id).exists() {
        id = format!("{}-{suffix}", now_millis());
        suffix += 1;
    }
    let dir = conv_dir.join(&id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let mut entries = Vec::new();
    for (index, (absolute, relative, contents)) in files.iter().enumerate() {
        let backup = format!("{index}.bak");
        std::fs::write(dir.join(&backup), contents).map_err(|e| e.to_string())?;
        entries.push(CheckpointFile {
            relative: relative.clone(),
            path: absolute.clone(),
            backup,
        });
    }

    let checkpoint = Checkpoint {
        id: id.clone(),
        created_at: now_millis(),
        label: label.to_string(),
        files: entries,
    };
    let raw = serde_json::to_string_pretty(&checkpoint).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("manifest.json"), raw).map_err(|e| e.to_string())?;
    prune(&conv_dir);
    Ok(Some(checkpoint))
}

pub fn list(base: &Path, conversation_id: &str) -> Vec<Checkpoint> {
    let conv_dir = conversation_dir(base, conversation_id);
    let Ok(entries) = std::fs::read_dir(&conv_dir) else {
        return Vec::new();
    };
    let mut items: Vec<Checkpoint> = entries
        .flatten()
        .filter_map(|entry| read_manifest(&entry.path()))
        .collect();
    items.sort_by_key(|checkpoint| -checkpoint.created_at);
    items.truncate(MAX_CHECKPOINTS);
    items
}

/// Restore every file, or only one `relative` path, from a checkpoint.
pub fn restore(
    base: &Path,
    conversation_id: &str,
    id: &str,
    relative: Option<&str>,
) -> Result<usize, String> {
    let dir = checkpoint_dir(base, conversation_id, id)?;
    if !dir.is_dir() {
        return Err("checkpoint not found".to_string());
    }
    let checkpoint = read_manifest(&dir).ok_or_else(|| "checkpoint manifest is missing".to_string())?;
    let mut restored = 0usize;
    for file in &checkpoint.files {
        if let Some(filter) = relative {
            if file.relative != filter {
                continue;
            }
        }
        // The manifest lives on disk; never let a crafted `backup` escape the
        // checkpoint directory.
        if file.backup.is_empty() || file.backup.contains(['/', '\\']) || file.backup.contains("..") {
            return Err("invalid checkpoint entry".to_string());
        }
        let backup = std::fs::read(dir.join(&file.backup))
            .map_err(|e| format!("cannot read checkpoint file: {e}"))?;
        std::fs::write(&file.path, backup)
            .map_err(|e| format!("cannot restore '{}': {e}", file.relative))?;
        restored += 1;
    }
    if restored == 0 {
        return Err("no matching files in this checkpoint".to_string());
    }
    Ok(restored)
}

pub fn delete(base: &Path, conversation_id: &str, id: &str) -> Result<(), String> {
    let dir = checkpoint_dir(base, conversation_id, id)?;
    if dir.is_dir() {
        std::fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn app_base(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn checkpoints_list(
    app: tauri::AppHandle,
    conversation_id: String,
) -> Result<Vec<Checkpoint>, String> {
    Ok(list(&app_base(&app)?, &conversation_id))
}

#[tauri::command]
pub fn checkpoints_restore(
    app: tauri::AppHandle,
    conversation_id: String,
    id: String,
    relative: Option<String>,
) -> Result<usize, String> {
    restore(
        &app_base(&app)?,
        &conversation_id,
        &id,
        relative.as_deref(),
    )
}

#[tauri::command]
pub fn checkpoints_delete(
    app: tauri::AppHandle,
    conversation_id: String,
    id: String,
) -> Result<(), String> {
    delete(&app_base(&app)?, &conversation_id, &id)
}

/// Create a checkpoint from the UI (used before manual restores/edits).
#[tauri::command]
pub fn checkpoints_create_manual(
    app: tauri::AppHandle,
    conversation_id: String,
    label: String,
    files: Vec<(String, String, String)>,
) -> Result<Option<Checkpoint>, String> {
    create(&app_base(&app)?, &conversation_id, &label, &files)
}

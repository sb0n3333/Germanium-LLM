//! Windows-host access: allow-listed folders for file tools and a PowerShell
//! command runner. Both are exposed to the model only when host tools are
//! enabled and at least one folder is configured.

use std::path::{Path, PathBuf};
use std::process::Stdio;

use rusqlite::Connection;
use serde::Serialize;
use tauri::State;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

use crate::db;
use crate::state::AppState;

pub const HOST_ENABLED: &str = "host.enabled";
pub const HOST_FOLDERS: &str = "host.folders";

const MAX_OUTPUT: usize = 20_000;
const MAX_READ: usize = 120_000;
const MAX_READ_BYTES: u64 = 3 * 1024 * 1024;
const LIST_LIMIT: usize = 500;
const RUN_TIMEOUT_SECS: u64 = 120;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone)]
pub struct HostSettings {
    pub enabled: bool,
    pub folders: Vec<String>,
}

impl HostSettings {
    pub fn ready(&self) -> bool {
        self.enabled && !self.folders.is_empty()
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HostConfig {
    pub enabled: bool,
    pub folders: Vec<String>,
    pub ready: bool,
}

pub fn load(conn: &Connection) -> HostSettings {
    let folders = db::get_setting(conn, HOST_FOLDERS)
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|folder| !folder.trim().is_empty())
        .map(|folder| display_path(&folder))
        .collect();
    HostSettings {
        enabled: db::get_setting(conn, HOST_ENABLED).as_deref() == Some("1"),
        folders,
    }
}

/// `std::fs::canonicalize` returns Windows verbatim paths (`\\?\C:\...`).
/// Strip that prefix for storage and display; it is an implementation detail.
pub fn display_path(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = path.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        path.to_string()
    }
}

pub fn config(settings: &HostSettings) -> HostConfig {
    HostConfig {
        enabled: settings.enabled,
        folders: settings.folders.clone(),
        ready: settings.ready(),
    }
}

fn canonicalize_folders(folders: &[String]) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for raw in folders {
        let value = raw.trim().trim_matches('"');
        if value.is_empty() {
            continue;
        }
        let path = std::fs::canonicalize(value)
            .map_err(|e| format!("folder '{value}' is not accessible: {e}"))?;
        if !path.is_dir() {
            return Err(format!("'{value}' is not a directory"));
        }
        let text = display_path(&path.to_string_lossy());
        if !out.iter().any(|existing: &String| existing.eq_ignore_ascii_case(&text)) {
            out.push(text);
        }
    }
    if out.is_empty() {
        return Err("add at least one allowed folder".to_string());
    }
    Ok(out)
}

pub fn save(
    conn: &Connection,
    enabled: bool,
    folders: &[String],
) -> Result<HostConfig, String> {
    let folders = if folders.iter().all(|f| f.trim().is_empty()) {
        Vec::new()
    } else {
        canonicalize_folders(folders)?
    };
    let raw = serde_json::to_string(&folders).map_err(|e| e.to_string())?;
    db::set_setting(conn, HOST_ENABLED, if enabled { "1" } else { "0" })
        .map_err(|e| e.to_string())?;
    db::set_setting(conn, HOST_FOLDERS, &raw).map_err(|e| e.to_string())?;
    Ok(HostConfig {
        enabled,
        ready: enabled && !folders.is_empty(),
        folders,
    })
}

fn within(path: &Path, root: &Path) -> bool {
    // Both sides are canonicalised in the normal path, but a folder that
    // cannot be canonicalised (offline drive) falls back to its raw form.
    // Compare without the Windows verbatim prefix so those still match.
    let path = display_path(&path.to_string_lossy()).to_lowercase();
    let root = display_path(&root.to_string_lossy()).to_lowercase();
    let root = root.trim_end_matches(['\\', '/']);
    path == root
        || path.starts_with(&format!("{root}\\"))
        || path.starts_with(&format!("{root}/"))
}

fn ensure_allowed(path: &Path, settings: &HostSettings) -> Result<(), String> {
    for folder in &settings.folders {
        let root = std::fs::canonicalize(folder).unwrap_or_else(|_| PathBuf::from(folder));
        if within(path, &root) {
            return Ok(());
        }
    }
    Err(format!(
        "path '{}' is outside the allowed folders",
        path.display()
    ))
}

fn absolute(raw: &str, settings: &HostSettings) -> Result<PathBuf, String> {
    let raw = raw.trim().trim_matches('"');
    if raw.is_empty() {
        let first = settings
            .folders
            .first()
            .ok_or_else(|| "no allowed folders are configured".to_string())?;
        return Ok(PathBuf::from(first));
    }
    let path = PathBuf::from(raw);
    if path.is_absolute() {
        Ok(path)
    } else {
        let first = settings
            .folders
            .first()
            .ok_or_else(|| "no allowed folders are configured".to_string())?;
        Ok(Path::new(first).join(path))
    }
}

fn resolve_existing(raw: &str, settings: &HostSettings) -> Result<PathBuf, String> {
    let path = absolute(raw, settings)?;
    let canonical = std::fs::canonicalize(&path)
        .map_err(|e| format!("cannot access '{}': {e}", path.display()))?;
    ensure_allowed(&canonical, settings)?;
    Ok(canonical)
}

fn resolve_for_write(raw: &str, settings: &HostSettings) -> Result<PathBuf, String> {
    let path = absolute(raw, settings)?;
    let parent = path
        .parent()
        .ok_or_else(|| "the target path has no parent directory".to_string())?;
    let name = path
        .file_name()
        .ok_or_else(|| "the target path has no file name".to_string())?;
    let canonical_parent = std::fs::canonicalize(parent)
        .map_err(|e| format!("directory '{}' does not exist: {e}", parent.display()))?;
    ensure_allowed(&canonical_parent, settings)?;
    let target = canonical_parent.join(name);
    // If the target already exists it may be a symlink/hardlink pointing
    // outside the allow-list: writes would follow it. Validate the resolved
    // target as well.
    if target.exists() {
        let resolved = std::fs::canonicalize(&target)
            .map_err(|e| format!("cannot access '{}': {e}", target.display()))?;
        ensure_allowed(&resolved, settings)?;
        return Ok(resolved);
    }
    Ok(target)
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

pub fn list_files(settings: &HostSettings, raw: &str) -> Result<String, String> {
    let path = resolve_existing(raw, settings)?;
    if !path.is_dir() {
        return Err(format!("'{}' is not a directory", path.display()));
    }
    let mut entries: Vec<(bool, u64, String)> = Vec::new();
    for entry in std::fs::read_dir(&path)
        .map_err(|e| format!("cannot list '{}': {e}", path.display()))?
        .flatten()
    {
        let meta = entry.metadata().ok();
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        entries.push((is_dir, size, entry.file_name().to_string_lossy().to_string()));
    }
    entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.2.to_lowercase().cmp(&b.2.to_lowercase())));
    let total = entries.len();
    let mut out = format!("{}\n", display_path(&path.to_string_lossy()));
    for (is_dir, size, name) in entries.into_iter().take(LIST_LIMIT) {
        if is_dir {
            out.push_str(&format!("[dir]  {name}\n"));
        } else {
            out.push_str(&format!("[file] {name}  ({size} bytes)\n"));
        }
    }
    if total > LIST_LIMIT {
        out.push_str(&format!("… and {} more entries", total - LIST_LIMIT));
    }
    Ok(truncate(out))
}

#[allow(dead_code)]
pub fn read_file(settings: &HostSettings, raw: &str) -> Result<String, String> {
    let path = resolve_existing(raw, settings)?;
    if !path.is_file() {
        return Err(format!("'{}' is not a file", path.display()));
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_READ_BYTES {
        return Err(format!(
            "the file is larger than {} MB",
            MAX_READ_BYTES / 1024 / 1024
        ));
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("cannot read the file: {e}"))?;
    let nul = bytes.iter().filter(|byte| **byte == 0).count();
    if bytes.len() >= 64 && nul > bytes.len() / 20 {
        return Err("the file looks binary and cannot be read as text".to_string());
    }
    let text = String::from_utf8_lossy(&bytes);
    let truncated = text.chars().count() > MAX_READ;
    let mut out: String = text.chars().take(MAX_READ).collect();
    if truncated {
        out.push_str("\n… [file truncated]");
    }
    Ok(out)
}

/// Read a host file with 1-based numbered lines and paging. Large files are no
/// longer rejected; they are read page by page (default 2000 lines per page).
pub fn read_file_page(
    settings: &HostSettings,
    raw: &str,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<String, String> {
    let path = resolve_existing(raw, settings)?;
    if !path.is_file() {
        return Err(format!("'{}' is not a file", path.display()));
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 64 * 1024 * 1024 {
        return Err("the file is larger than 64 MB".to_string());
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("cannot read the file: {e}"))?;
    let nul = bytes.iter().filter(|byte| **byte == 0).count();
    if bytes.len() >= 64 && nul > bytes.len() / 20 {
        return Err("the file looks binary and cannot be read as text".to_string());
    }
    let text = String::from_utf8_lossy(&bytes);
    let all: Vec<&str> = text
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
        .collect();
    let all = if text.ends_with('\n') && !all.is_empty() {
        &all[..all.len() - 1]
    } else {
        &all[..]
    };
    if all.is_empty() {
        return Ok(String::new());
    }
    let start = offset.unwrap_or(1).max(1);
    let want = limit.unwrap_or(2_000).clamp(1, 2_000);
    let total = all.len();
    let slice: Vec<String> = all
        .iter()
        .enumerate()
        .skip(start - 1)
        .take(want)
        .map(|(index, line)| {
            let line = if line.chars().count() > 2_000 {
                line.chars().take(2_000).collect::<String>() + "…"
            } else {
                (*line).to_string()
            };
            format!("{}: {}", index + 1, line)
        })
        .collect();
    let end = start - 1 + slice.len();
    let mut out = slice.join("\n");
    if end < total {
        out.push_str(&format!(
            "\n\n[{} more lines; next offset = {}]",
            total - end,
            end + 1
        ));
    }
    let _ = MAX_READ;
    Ok(out)
}

/// Write a text file and return the previous contents (when the file existed)
/// so the caller can build a diff. `None` means the file was new.
pub fn write_file(
    settings: &HostSettings,
    raw: &str,
    content: &str,
    append: bool,
) -> Result<(String, Option<String>), String> {
    let path = resolve_for_write(raw, settings)?;
    let previous = if path.is_file() {
        std::fs::read_to_string(&path).ok()
    } else {
        None
    };
    if append {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .map_err(|e| format!("cannot open '{}': {e}", path.display()))?;
        file.write_all(content.as_bytes())
            .map_err(|e| format!("cannot write '{}': {e}", path.display()))?;
    } else {
        std::fs::write(&path, content)
            .map_err(|e| format!("cannot write '{}': {e}", path.display()))?;
    }
    Ok((
        format!(
            "{} {} bytes to {}",
            if append { "appended" } else { "wrote" },
            content.len(),
            display_path(&path.to_string_lossy())
        ),
        previous,
    ))
}

/// Replace a fragment inside an existing text file. Returns the tool message,
/// the old contents and the new contents for diff rendering.
pub fn edit_file(
    settings: &HostSettings,
    raw: &str,
    old_string: &str,
    new_string: &str,
    replace_all: bool,
) -> Result<(String, String, String), String> {
    if old_string.is_empty() {
        return Err("host_edit_file: old_string must not be empty".to_string());
    }
    let path = resolve_existing(raw, settings)?;
    if !path.is_file() {
        return Err(format!("'{}' is not a file", path.display()));
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_READ_BYTES {
        return Err(format!(
            "the file is larger than {} MB",
            MAX_READ_BYTES / 1024 / 1024
        ));
    }
    let current =
        std::fs::read_to_string(&path).map_err(|e| format!("cannot read the file: {e}"))?;
    let matches = current.matches(old_string).count();
    if matches == 0 {
        return Err("host_edit_file: old_string was not found in the file".to_string());
    }
    if matches > 1 && !replace_all {
        return Err(format!(
            "host_edit_file: old_string occurs {matches} times; add more context or set replace_all"
        ));
    }
    let updated = if replace_all {
        current.replace(old_string, new_string)
    } else {
        current.replacen(old_string, new_string, 1)
    };
    std::fs::write(&path, &updated)
        .map_err(|e| format!("cannot write '{}': {e}", path.display()))?;
    Ok((
        format!(
            "edited {} ({} replacement{})",
            display_path(&path.to_string_lossy()),
            if replace_all { matches } else { 1 },
            if replace_all && matches != 1 { "s" } else { "" }
        ),
        current,
        updated,
    ))
}

pub async fn run(
    settings: &HostSettings,
    command: &str,
    workdir: Option<&str>,
) -> Result<String, String> {
    if command.trim().is_empty() {
        return Err("host_run: empty command".to_string());
    }
    let dir = match workdir.map(str::trim).filter(|value| !value.is_empty()) {
        Some(raw) => resolve_existing(raw, settings)?,
        None => resolve_existing("", settings)?,
    };
    if !dir.is_dir() {
        return Err(format!("'{}' is not a directory", dir.display()));
    }

    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        command,
    ])
    .current_dir(&dir)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let child = cmd
        .spawn()
        .map_err(|e| format!("host_run: could not start PowerShell ({e})"))?;
    let output = match timeout(Duration::from_secs(RUN_TIMEOUT_SECS), child.wait_with_output()).await
    {
        Ok(Ok(output)) => output,
        Ok(Err(e)) => return Err(format!("host_run: command failed ({e})")),
        Err(_) => {
            return Err(format!(
                "host_run: command timed out after {RUN_TIMEOUT_SECS}s"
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
                .map(|code| code.to_string())
                .unwrap_or_else(|| "unknown".to_string())
        ));
    }
    Ok(truncate(text))
}

#[tauri::command]
pub fn get_host_config(state: State<'_, AppState>) -> Result<HostConfig, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(config(&load(&conn)))
}

#[tauri::command]
pub fn set_host_config(
    state: State<'_, AppState>,
    enabled: bool,
    folders: Vec<String>,
) -> Result<HostConfig, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    save(&conn, enabled, &folders)
}

#[tauri::command]
pub async fn test_host_config(state: State<'_, AppState>) -> Result<String, String> {
    let settings = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        load(&conn)
    };
    if !settings.ready() {
        return Err(
            "host access is not configured: enable it and add an allowed folder".to_string(),
        );
    }
    run(
        &settings,
        "Write-Output ('OK: ' + $env:COMPUTERNAME); Get-Location; Get-ChildItem -Force | Select-Object -First 10 | ForEach-Object { $_.Name }",
        None,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "germanium-host-test-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn settings(folder: &Path) -> HostSettings {
        HostSettings {
            enabled: true,
            folders: vec![folder.to_string_lossy().to_string()],
        }
    }

    #[test]
    fn writes_and_reads_inside_allowed_folder() {
        let dir = temp_dir("rw");
        let cfg = settings(&dir);
        write_file(&cfg, "notes.txt", "hello", false).unwrap();
        assert_eq!(read_file(&cfg, "notes.txt").unwrap(), "hello");
        write_file(&cfg, "notes.txt", " world", true).unwrap();
        assert_eq!(read_file(&cfg, "notes.txt").unwrap(), "hello world");
        let listing = list_files(&cfg, "").unwrap();
        assert!(listing.contains("notes.txt"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn edits_an_existing_file_in_place() {
        let dir = temp_dir("edit");
        let cfg = settings(&dir);
        write_file(&cfg, "app.txt", "alpha\nbeta\ngamma\n", false).unwrap();
        let (output, old, new) = edit_file(&cfg, "app.txt", "beta", "BETA", false).unwrap();
        assert!(output.contains("app.txt"));
        assert_eq!(old, "alpha\nbeta\ngamma\n");
        assert_eq!(new, "alpha\nBETA\ngamma\n");
        assert_eq!(read_file(&cfg, "app.txt").unwrap(), new);
        let error = edit_file(&cfg, "app.txt", "missing", "x", false).unwrap_err();
        assert!(error.contains("not found"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn edit_file_requires_unique_match_unless_replace_all() {
        let dir = temp_dir("edit-all");
        let cfg = settings(&dir);
        write_file(&cfg, "repeat.txt", "one one one", false).unwrap();
        let error = edit_file(&cfg, "repeat.txt", "one", "two", false).unwrap_err();
        assert!(error.contains("3 times"));
        let (_, _, new) = edit_file(&cfg, "repeat.txt", "one", "two", true).unwrap();
        assert_eq!(new, "two two two");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_write_outside_allowed_folder() {
        let allowed = temp_dir("inside");
        let outside = temp_dir("outside");
        let cfg = settings(&allowed);
        let target = outside.join("evil.txt");
        let result = write_file(&cfg, &target.to_string_lossy(), "nope", false);
        assert!(result.is_err());
        assert!(!target.exists());
        let _ = std::fs::remove_dir_all(&allowed);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn rejects_parent_directory_escape() {
        let allowed = temp_dir("escape");
        let cfg = settings(&allowed);
        let result = write_file(&cfg, "..\\escape.txt", "nope", false);
        assert!(result.is_err());
        let _ = std::fs::remove_dir_all(&allowed);
    }

    #[test]
    fn strips_windows_verbatim_prefix() {
        assert_eq!(display_path(r"\\?\C:\Users\me"), r"C:\Users\me");
        assert_eq!(
            display_path(r"\\?\UNC\server\share"),
            r"\\server\share"
        );
        assert_eq!(display_path(r"C:\Users\me"), r"C:\Users\me");
    }

    #[tokio::test]
    async fn runs_powershell_inside_allowed_folder() {
        if !cfg!(windows) {
            return;
        }
        let dir = temp_dir("run");
        let cfg = settings(&dir);
        let output = run(&cfg, "Write-Output 'hello-host'", None).await.unwrap();
        assert!(output.contains("hello-host"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}


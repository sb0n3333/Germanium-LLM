//! Project workspace for the 0.2.1 Agent Workspace milestone.
//!
//! A conversation can point at a project root (stored per chat, with a global
//! fallback). The Files dock tab and the workspace tools use this module to
//! browse, search and read files inside that root. All paths are canonicalized
//! and must stay inside the root.

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::Serialize;
use tauri::State;

use crate::db;
use crate::state::AppState;

const GLOBAL_ROOT: &str = "workspace.root";
const LIST_LIMIT: usize = 4000;
/// Hard cap on directory recursion so a pathological tree cannot exhaust the stack.
const MAX_WALK_DEPTH: u32 = 32;
const READ_LIMIT: usize = 4 * 1024 * 1024;
const CONTENT_SCAN_LIMIT: u64 = 1024 * 1024;

const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".venv",
    "venv",
    "__pycache__",
    ".idea",
    ".vscode",
    ".cache",
    "coverage",
];

/// Minimal `.gitignore` support: root-level patterns, `!` negation, directory
/// patterns and `*` / `?` / `**` wildcards. Nested ignore files are not loaded.
struct IgnoreRules {
    patterns: Vec<IgnorePattern>,
}

struct IgnorePattern {
    text: String,
    negated: bool,
    dir_only: bool,
}

fn glob_match(pattern: &str, text: &str) -> bool {
    fn walk(pattern: &[char], text: &[char]) -> bool {
        if pattern.is_empty() {
            return text.is_empty();
        }
        if pattern[0] == '*' {
            let double = pattern.get(1) == Some(&'*');
            let rest = if double { &pattern[2..] } else { &pattern[1..] };
            for index in 0..=text.len() {
                if walk(rest, &text[index..]) {
                    return true;
                }
            }
            return false;
        }
        if text.is_empty() {
            return false;
        }
        if pattern[0] == '?' || pattern[0] == text[0] {
            return walk(&pattern[1..], &text[1..]);
        }
        false
    }
    walk(
        &pattern.chars().collect::<Vec<_>>(),
        &text.chars().collect::<Vec<_>>(),
    )
}

impl IgnoreRules {
    fn load(root: &Path) -> Self {
        let mut patterns = Vec::new();
        if let Ok(raw) = std::fs::read_to_string(root.join(".gitignore")) {
            for line in raw.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                let (negated, rest) = match line.strip_prefix('!') {
                    Some(value) => (true, value),
                    None => (false, line),
                };
                let (dir_only, rest) = match rest.strip_suffix('/') {
                    Some(value) => (true, value),
                    None => (false, rest),
                };
                let text = rest.trim_start_matches('/').to_string();
                if text.is_empty() {
                    continue;
                }
                patterns.push(IgnorePattern {
                    text,
                    negated,
                    dir_only,
                });
            }
        }
        Self { patterns }
    }

    fn ignored(&self, relative: &str, is_dir: bool) -> bool {
        let relative = relative.trim_start_matches('/');
        let mut ignored = false;
        for pattern in &self.patterns {
            if pattern.dir_only && !is_dir {
                continue;
            }
            let matched = if pattern.text.contains('/') {
                glob_match(&pattern.text, relative)
            } else {
                relative
                    .split('/')
                    .any(|segment| glob_match(&pattern.text, segment))
            };
            if matched {
                ignored = !pattern.negated;
            }
        }
        ignored
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub root: Option<String>,
    pub exists: bool,
    pub source: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntry {
    pub name: String,
    /// Absolute path, safe to hand to the file viewer.
    pub path: String,
    /// Path relative to the project root, using `/`.
    pub relative: String,
    pub is_dir: bool,
    pub size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceHit {
    pub path: String,
    pub relative: String,
    pub line: Option<usize>,
    pub preview: String,
}

fn per_chat_key(conversation_id: &str) -> String {
    format!("workspace.{conversation_id}")
}

pub fn load_root(conn: &Connection, conversation_id: Option<&str>) -> Option<String> {
    if let Some(id) = conversation_id {
        if let Some(value) = db::get_setting(conn, &per_chat_key(id))
            .filter(|value| !value.trim().is_empty())
        {
            return Some(value);
        }
    }
    db::get_setting(conn, GLOBAL_ROOT).filter(|value| !value.trim().is_empty())
}

pub fn root_source(conn: &Connection, conversation_id: Option<&str>) -> &'static str {
    if conversation_id
        .and_then(|id| db::get_setting(conn, &per_chat_key(id)))
        .is_some_and(|value| !value.trim().is_empty())
    {
        "chat"
    } else {
        "global"
    }
}

pub fn resolve_root(conn: &Connection, conversation_id: Option<&str>) -> Result<PathBuf, String> {
    let raw =
        load_root(conn, conversation_id).ok_or_else(|| "no project root selected".to_string())?;
    let path = PathBuf::from(raw.trim());
    let canonical = std::fs::canonicalize(&path)
        .map_err(|e| format!("cannot open project root '{}': {e}", path.display()))?;
    if !canonical.is_dir() {
        return Err(format!("'{}' is not a directory", canonical.display()));
    }
    Ok(canonical)
}

pub fn resolve_inside(root: &Path, raw: &str) -> Result<PathBuf, String> {
    let candidate = {
        let given = PathBuf::from(raw.trim());
        if given.is_absolute() {
            given
        } else {
            root.join(given)
        }
    };
    let canonical = std::fs::canonicalize(&candidate)
        .map_err(|e| format!("cannot open '{}': {e}", candidate.display()))?;
    if !canonical.starts_with(root) {
        return Err("path escapes the project root".to_string());
    }
    Ok(canonical)
}

pub fn relative_path(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

fn is_skipped(name: &str) -> bool {
    SKIP_DIRS.iter().any(|skip| name.eq_ignore_ascii_case(skip))
}

fn walk(
    root: &Path,
    dir: &Path,
    depth: u32,
    rules: &IgnoreRules,
    out: &mut Vec<WorkspaceEntry>,
) {
    if out.len() >= LIST_LIMIT {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<_> = entries.flatten().collect();
    items.sort_by_key(|entry| {
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        (!is_dir, entry.file_name().to_string_lossy().to_lowercase())
    });
    for entry in items {
        if out.len() >= LIST_LIMIT {
            return;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let file_type = match entry.file_type() {
            Ok(value) => value,
            Err(_) => continue,
        };
        if file_type.is_symlink() {
            continue;
        }
        let is_dir = file_type.is_dir();
        // A Windows directory junction is not a symlink, so it is walked by
        // default and points anywhere on disk. Skip every reparse point.
        if is_dir {
            match entry.metadata() {
                Ok(meta) if is_reparse_point(&meta) => continue,
                _ => {}
            }
        }
        if is_dir && (is_skipped(&name) || name.starts_with('.')) {
            continue;
        }
        let path = entry.path();
        let relative = relative_path(root, &path);
        if rules.ignored(&relative, is_dir) {
            continue;
        }
        let size = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        out.push(WorkspaceEntry {
            name,
            path: path.to_string_lossy().into_owned(),
            relative,
            is_dir,
            size,
        });
        if is_dir && depth > 1 {
            walk(root, &path, depth - 1, rules, out);
        }
    }
}

fn walk_files(root: &Path) -> Vec<PathBuf> {
    let rules = IgnoreRules::load(root);
    let mut out = Vec::new();
    fn visit(root: &Path, dir: &Path, depth: u32, rules: &IgnoreRules, out: &mut Vec<PathBuf>) {
        if out.len() >= LIST_LIMIT || depth == 0 {
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let path = entry.path();
            let relative = relative_path(root, &path);
            if file_type.is_dir() {
                match entry.metadata() {
                    Ok(meta) if is_reparse_point(&meta) => continue,
                    _ => {}
                }
                if is_skipped(&name)
                    || name.starts_with('.')
                    || rules.ignored(&relative, true)
                {
                    continue;
                }
                visit(root, &path, depth - 1, rules, out);
            } else if file_type.is_file() && !rules.ignored(&relative, false) {
                out.push(path);
            }
        }
    }
    visit(root, root, MAX_WALK_DEPTH, &rules, &mut out);
    out
}

/// Windows directory junctions and mount points are reparse points but not
/// symlinks, so `file_type().is_symlink()` misses them.
#[cfg(windows)]
fn is_reparse_point(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
fn is_reparse_point(_meta: &std::fs::Metadata) -> bool {
    false
}

fn file_preview(line: &str) -> String {
    let trimmed = line.trim();
    if trimmed.chars().count() <= 240 {
        trimmed.to_string()
    } else {
        trimmed.chars().take(240).collect::<String>() + "…"
    }
}

pub fn list(
    conn: &Connection,
    conversation_id: Option<&str>,
    relative: Option<&str>,
    depth: u32,
) -> Result<Vec<WorkspaceEntry>, String> {
    let root = resolve_root(conn, conversation_id)?;
    let dir = match relative.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => resolve_inside(&root, value)?,
        None => root.clone(),
    };
    let mut out = Vec::new();
    let rules = IgnoreRules::load(&root);
    walk(&root, &dir, depth.clamp(1, 12), &rules, &mut out);
    Ok(out)
}

pub fn search(
    conn: &Connection,
    conversation_id: Option<&str>,
    query: &str,
    content: bool,
    limit: usize,
) -> Result<Vec<WorkspaceHit>, String> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let root = resolve_root(conn, conversation_id)?;
    let cap = limit.clamp(1, 400);

    let mut entries = Vec::new();
    let rules = IgnoreRules::load(&root);
    walk(&root, &root, 12, &rules, &mut entries);

    let mut hits = Vec::new();
    for entry in entries {
        if hits.len() >= cap {
            break;
        }
        if !entry.is_dir && entry.name.to_lowercase().contains(&query) {
            hits.push(WorkspaceHit {
                path: entry.path,
                relative: entry.relative,
                line: None,
                preview: entry.name,
            });
        }
    }

    if content && hits.len() < cap {
        for entry in walk_files(&root) {
            if hits.len() >= cap {
                break;
            }
            let Ok(meta) = std::fs::metadata(&entry) else {
                continue;
            };
            if meta.len() > CONTENT_SCAN_LIMIT {
                continue;
            }
            let Ok(text) = std::fs::read_to_string(&entry) else {
                continue;
            };
            for (index, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&query) {
                    hits.push(WorkspaceHit {
                        path: entry.to_string_lossy().into_owned(),
                        relative: relative_path(&root, &entry),
                        line: Some(index + 1),
                        preview: file_preview(line),
                    });
                    break;
                }
            }
        }
    }

    Ok(hits)
}

pub fn read(
    conn: &Connection,
    conversation_id: Option<&str>,
    path: &str,
) -> Result<String, String> {
    let root = resolve_root(conn, conversation_id)?;
    let file = resolve_inside(&root, path)?;
    let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("not a file".to_string());
    }
    if meta.len() > READ_LIMIT as u64 {
        return Err("file is too large".to_string());
    }
    std::fs::read_to_string(&file).map_err(|e| format!("cannot read file: {e}"))
}

#[allow(dead_code)]
pub fn write(
    conn: &Connection,
    conversation_id: Option<&str>,
    path: &str,
    contents: &str,
) -> Result<PathBuf, String> {
    let root = resolve_root(conn, conversation_id)?;
    let target = {
        let given = PathBuf::from(path.trim());
        let joined = if given.is_absolute() {
            given
        } else {
            root.join(given)
        };
        // The file may not exist yet; canonicalize its parent instead.
        let parent = joined
            .parent()
            .ok_or_else(|| "invalid path".to_string())?;
        let canonical_parent =
            std::fs::canonicalize(parent).map_err(|e| format!("cannot open '{}': {e}", parent.display()))?;
        if !canonical_parent.starts_with(&root) {
            return Err("path escapes the project root".to_string());
        }
        canonical_parent.join(
            joined
                .file_name()
                .ok_or_else(|| "invalid path".to_string())?,
        )
    };
    std::fs::write(&target, contents).map_err(|e| format!("cannot write file: {e}"))?;
    Ok(target)
}

/// Used by the agent tools. Returns the project root or an explanatory error.
pub fn engine_root(conn: &Connection, conversation_id: &str) -> Result<PathBuf, String> {
    resolve_root(conn, Some(conversation_id))
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn workspace_get(
    state: State<'_, AppState>,
    conversation_id: Option<String>,
) -> Result<WorkspaceInfo, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let root = load_root(&conn, conversation_id.as_deref());
    let exists = root
        .as_ref()
        .map(|value| Path::new(value).is_dir())
        .unwrap_or(false);
    Ok(WorkspaceInfo {
        root,
        exists,
        source: root_source(&conn, conversation_id.as_deref()).to_string(),
    })
}

#[tauri::command]
pub fn workspace_set_root(
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    path: Option<String>,
    global: bool,
) -> Result<WorkspaceInfo, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let key = if global || conversation_id.is_none() {
        GLOBAL_ROOT.to_string()
    } else {
        per_chat_key(conversation_id.as_deref().unwrap_or_default())
    };
    match path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(value) => {
            // A POSIX path such as /home/user/project is mapped to the
            // configured WSL distro so Windows/WSL workspaces can be switched
            // from the same field.
            let mapped = if value.starts_with('/') {
                let distro = db::get_setting(&conn, crate::sandbox::SANDBOX_DISTRO)
                    .filter(|value| !value.trim().is_empty())
                    .unwrap_or_else(|| "Ubuntu".to_string());
                format!(
                    "\\\\wsl$\\{}\\{}",
                    distro.trim(),
                    value.trim_start_matches('/').replace('/', "\\")
                )
            } else {
                value.to_string()
            };
            let canonical = std::fs::canonicalize(&mapped)
                .map_err(|e| format!("cannot open '{}': {e}", mapped))?;
            if !canonical.is_dir() {
                return Err(format!("'{}' is not a directory", canonical.display()));
            }
            db::set_setting(
                &conn,
                &key,
                &crate::host::display_path(&canonical.to_string_lossy()),
            )
            .map_err(|e| e.to_string())?;
        }
        None => {
            conn.execute("DELETE FROM settings WHERE key = ?1", [&key])
                .map_err(|e| e.to_string())?;
        }
    }
    let root = load_root(&conn, conversation_id.as_deref());
    Ok(WorkspaceInfo {
        exists: root
            .as_ref()
            .map(|value| Path::new(value).is_dir())
            .unwrap_or(false),
        root,
        source: root_source(&conn, conversation_id.as_deref()).to_string(),
    })
}

/// List installed WSL distributions as Windows-visible roots.
#[tauri::command]
pub fn workspace_wsl_roots() -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(r"\\wsl$") {
        for entry in entries.flatten() {
            if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                out.push(entry.path().to_string_lossy().into_owned());
            }
        }
    }
    out.sort();
    out
}

#[tauri::command]
pub fn workspace_list(
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    relative: Option<String>,
    depth: Option<u32>,
) -> Result<Vec<WorkspaceEntry>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    list(
        &conn,
        conversation_id.as_deref(),
        relative.as_deref(),
        depth.unwrap_or(6),
    )
}

#[tauri::command]
pub fn workspace_search(
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    query: String,
    content: bool,
    limit: Option<usize>,
) -> Result<Vec<WorkspaceHit>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    search(
        &conn,
        conversation_id.as_deref(),
        &query,
        content,
        limit.unwrap_or(80),
    )
}

#[tauri::command]
pub fn workspace_read(
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    path: String,
) -> Result<String, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    read(&conn, conversation_id.as_deref(), &path)
}

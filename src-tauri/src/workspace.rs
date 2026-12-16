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

pub(crate) fn glob_match(pattern: &str, text: &str) -> bool {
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

// ---------------------------------------------------------------------------
// Agent-oriented paged reading, extended search, glob and edits
// ---------------------------------------------------------------------------

const PAGE_LIMIT: usize = 2_000;
const GLOB_LIMIT: usize = 100;
const GLOB_MAX: usize = 1_000;

fn looks_binary(bytes: &[u8]) -> bool {
    if bytes.len() < 64 {
        return false;
    }
    let nul = bytes.iter().filter(|byte| **byte == 0).count();
    nul > bytes.len() / 20
}

/// Read a text file page by page with 1-based line numbers, or list a
/// directory page. Large files are no longer rejected: they are paged.
pub fn read_page(
    conn: &Connection,
    conversation_id: Option<&str>,
    path: &str,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<String, String> {
    let root = resolve_root(conn, conversation_id)?;
    let target = resolve_inside(&root, path)?;
    let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
    let start = offset.unwrap_or(1).max(1);
    let want = limit.unwrap_or(PAGE_LIMIT).clamp(1, PAGE_LIMIT);
    if meta.is_dir() {
        let mut items: Vec<(bool, String, u64)> = std::fs::read_dir(&target)
            .map_err(|e| format!("cannot list directory: {e}"))?
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name().to_string_lossy().to_string();
                let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                Some((is_dir, name, size))
            })
            .collect();
        items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase())));
        if items.is_empty() {
            return Ok("Directory is empty.".to_string());
        }
        let total = items.len();
        let slice: Vec<String> = items
            .into_iter()
            .skip(start - 1)
            .take(want)
            .map(|(is_dir, name, size)| {
                if is_dir {
                    format!("{name}/")
                } else {
                    format!("{name} ({size} bytes)")
                }
            })
            .collect();
        let mut out = slice.join("\n");
        let shown_end = start - 1 + out.lines().count();
        if shown_end < total {
            out.push_str(&format!(
                "\n\n[{} more entries; next offset = {}]",
                total - shown_end,
                shown_end + 1
            ));
        }
        return Ok(out);
    }
    if !meta.is_file() {
        return Err("not a file".to_string());
    }
    let bytes = std::fs::read(&target).map_err(|e| format!("cannot read '{path}': {e}"))?;
    if looks_binary(&bytes) {
        return Err(format!("'{path}' looks like a binary file"));
    }
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.split('\n').map(|line| line.strip_suffix('\r').unwrap_or(line)).collect();
    let lines = if text.ends_with('\n') { &lines[..lines.len().saturating_sub(1)] } else { &lines[..] };
    if lines.is_empty() {
        return Ok(String::new());
    }
    let total = lines.len();
    let slice = lines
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
        .collect::<Vec<_>>();
    let shown = slice.len();
    let mut out = slice.join("\n");
    let end = start - 1 + shown;
    if end < total {
        out.push_str(&format!(
            "\n\n[{} more lines; next offset = {}]",
            total - end,
            end + 1
        ));
    }
    Ok(out)
}

pub struct SearchOptions {
    pub query: String,
    pub content: bool,
    pub path: Option<String>,
    pub include: Option<String>,
    pub literal: bool,
    pub case_sensitive: bool,
    pub limit: usize,
}

fn line_matches(
    regex: Option<&regex::Regex>,
    query: &str,
    line: &str,
    literal: bool,
    case_sensitive: bool,
) -> bool {
    if let Some(regex) = regex {
        return regex.is_match(line);
    }
    if literal {
        if case_sensitive {
            line.contains(query)
        } else {
            line.to_lowercase().contains(&query.to_lowercase())
        }
    } else {
        // Non-literal with a valid regex is handled above; this is the fallback.
        line.contains(query)
    }
}

fn include_matches(include: &str, relative: &str) -> bool {
    if include.contains('/') {
        glob_match(include, relative)
    } else {
        relative
            .rsplit('/')
            .next()
            .is_some_and(|name| glob_match(include, name))
    }
}

pub fn search_ext(
    conn: &Connection,
    conversation_id: Option<&str>,
    options: SearchOptions,
) -> Result<(Vec<WorkspaceHit>, bool), String> {
    let query = options.query.trim().to_string();
    if query.is_empty() {
        return Err("pattern must not be empty".to_string());
    }
    let root = resolve_root(conn, conversation_id)?;
    let cap = options.limit.clamp(1, 1_000);
    let regex = if options.literal {
        None
    } else {
        let pattern = if options.case_sensitive {
            query.clone()
        } else {
            format!("(?i){query}")
        };
        Some(regex::Regex::new(&pattern).map_err(|e| format!("invalid regular expression: {e}"))?)
    };
    let rules = IgnoreRules::load(&root);
    let mut entries = Vec::new();
    walk(&root, &root, 12, &rules, &mut entries);

    let scope = match options.path.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        Some(value) => {
            let base = resolve_inside(&root, value)?;
            Some(relative_path(&root, &base))
        }
        None => None,
    };
    let mut hits = Vec::new();
    let mut truncated = false;
    for entry in &entries {
        if entry.is_dir {
            continue;
        }
        if let Some(scope) = &scope {
            let inside = if scope.is_empty() {
                true
            } else if scope.ends_with('/') || scope.ends_with('\\') {
                entry.relative.starts_with(scope.as_str())
            } else {
                entry.relative == *scope || entry.relative.starts_with(&format!("{scope}/"))
            };
            if !inside {
                continue;
            }
        }
        if let Some(include) = options.include.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
            if !include_matches(include, &entry.relative) {
                continue;
            }
        }
        if !options.content {
            if entry.name.to_lowercase().contains(&query.to_lowercase()) {
                if hits.len() >= cap {
                    truncated = true;
                    break;
                }
                hits.push(WorkspaceHit {
                    path: entry.path.clone(),
                    relative: entry.relative.clone(),
                    line: None,
                    preview: entry.name.clone(),
                });
            }
            continue;
        }
        let Ok(meta) = std::fs::metadata(&entry.path) else {
            continue;
        };
        if meta.len() > CONTENT_SCAN_LIMIT {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&entry.path) else {
            continue;
        };
        for (index, line) in text.lines().enumerate() {
            if line_matches(regex.as_ref(), &query, line, options.literal, options.case_sensitive) {
                if hits.len() >= cap {
                    truncated = true;
                    break;
                }
                hits.push(WorkspaceHit {
                    path: entry.path.clone(),
                    relative: entry.relative.clone(),
                    line: Some(index + 1),
                    preview: file_preview(line),
                });
            }
        }
        if truncated {
            break;
        }
    }
    Ok((hits, truncated))
}

pub fn glob_files(
    conn: &Connection,
    conversation_id: Option<&str>,
    pattern: &str,
    path: Option<&str>,
    hidden: bool,
    limit: Option<usize>,
) -> Result<String, String> {
    let pattern = pattern.trim();
    if pattern.is_empty() {
        return Err("pattern must not be empty".to_string());
    }
    let root = resolve_root(conn, conversation_id)?;
    let base = match path.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => resolve_inside(&root, value)?,
        None => root.clone(),
    };
    if !base.is_dir() {
        return Err(format!("'{pattern}' path is not a directory"));
    }
    let cap = limit.unwrap_or(GLOB_LIMIT).clamp(1, GLOB_MAX);
    let rules = IgnoreRules::load(&root);
    let mut out: Vec<String> = Vec::new();
    let mut truncated = false;

    fn visit(
        root: &Path,
        base: &Path,
        dir: &Path,
        depth: u32,
        rules: &IgnoreRules,
        pattern: &str,
        hidden: bool,
        cap: usize,
        out: &mut Vec<String>,
        truncated: &mut bool,
    ) {
        if *truncated || out.len() >= cap || depth == 0 {
            if out.len() >= cap {
                *truncated = true;
            }
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        let mut items: Vec<_> = entries.flatten().collect();
        items.sort_by_key(|entry| entry.file_name().to_string_lossy().to_lowercase());
        for entry in items {
            if *truncated || out.len() >= cap {
                *truncated = true;
                return;
            }
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') && !hidden {
                continue;
            }
            if file_type.is_dir() && is_skipped(&name) {
                continue;
            }
            let path = entry.path();
            let relative = relative_path(root, &path);
            if file_type.is_dir() {
                match entry.metadata() {
                    Ok(meta) if is_reparse_point(&meta) => continue,
                    _ => {}
                }
                if rules.ignored(&relative, true) {
                    continue;
                }
                visit(root, base, &path, depth - 1, rules, pattern, hidden, cap, out, truncated);
            } else if file_type.is_file() && !rules.ignored(&relative, false) {
                let relative_to_base = path
                    .strip_prefix(base)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .replace('\\', "/");
                let matched = if pattern.contains('/') {
                    glob_match(pattern, &relative_to_base)
                        || glob_match(pattern.trim_start_matches("**/"), &relative_to_base)
                } else {
                    glob_match(pattern, &name)
                };
                if matched {
                    if out.len() >= cap {
                        *truncated = true;
                        return;
                    }
                    out.push(relative);
                }
            }
        }
    }
    let depth = if hidden { MAX_WALK_DEPTH } else { 16 };
    visit(&root, &base, &base, depth, &rules, pattern, hidden, cap, &mut out, &mut truncated);
    if out.is_empty() {
        return Ok("No files found".to_string());
    }
    let mut text = out.join("\n");
    if truncated {
        text.push_str(&format!(
            "\n\n(Results are truncated: showing first {cap} results. Consider using a more specific path or pattern.)"
        ));
    }
    Ok(text)
}

fn normalize_for_match(value: &str) -> String {
    value
        .chars()
        .map(|c| match c {
            '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}' => '\'',
            '\u{201C}' | '\u{201D}' | '\u{201E}' | '\u{201F}' => '"',
            '\u{2010}'..='\u{2015}' | '\u{2212}' => '-',
            '\u{00A0}' | '\u{2002}'..='\u{200A}' | '\u{202F}' | '\u{205F}' | '\u{3000}' => ' ',
            other => other,
        })
        .collect()
}

fn dominant_newline(text: &str) -> &'static str {
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count().saturating_sub(crlf);
    if crlf > lf { "\r\n" } else { "\n" }
}

/// Replace an exact (or line-normalized) fragment in a workspace file.
/// Returns `(previous, updated, relative_path)`.
pub fn edit_text(
    conn: &Connection,
    conversation_id: Option<&str>,
    path: &str,
    old_string: &str,
    new_string: &str,
    replace_all: bool,
) -> Result<(String, String, String), String> {
    if old_string.is_empty() {
        return Err("old_string must not be empty".to_string());
    }
    if old_string == new_string {
        return Err("new_string must differ from old_string".to_string());
    }
    let root = resolve_root(conn, conversation_id)?;
    let target = resolve_inside(&root, path)?;
    if !target.is_file() {
        return Err(format!("'{path}' is not a file"));
    }
    let current = std::fs::read_to_string(&target).map_err(|e| format!("cannot read '{path}': {e}"))?;

    let exact = current.matches(old_string).count();
    let updated = if exact > 0 {
        if exact > 1 && !replace_all {
            return Err(format!(
                "old_string occurs {exact} times in '{path}'; add more context or set replace_all"
            ));
        }
        if replace_all {
            current.replace(old_string, new_string)
        } else {
            current.replacen(old_string, new_string, 1)
        }
    } else {
        // Whitespace/typography-tolerant line match, preserving untouched lines.
        let trailing = old_string.ends_with('\n');
        let expected: Vec<String> = old_string
            .replace("\r\n", "\n")
            .split('\n')
            .map(|line| normalize_for_match(line.trim_end()))
            .collect();
        let mut expected = expected;
        if trailing {
            expected.pop();
        }
        if expected.is_empty() {
            return Err(format!("old_string was not found in '{path}'"));
        }
        let line_starts: Vec<usize> = std::iter::once(0)
            .chain(current.match_indices('\n').map(|(i, _)| i + 1))
            .collect();
        let lines: Vec<&str> = current.split('\n').collect();
        let mut matches: Vec<(usize, usize)> = Vec::new();
        for index in 0..lines.len() {
            if index + expected.len() > lines.len() {
                break;
            }
            let ok = (0..expected.len()).all(|offset| {
                normalize_for_match(lines[index + offset].trim_end()) == expected[offset]
            });
            if !ok {
                continue;
            }
            let start = line_starts.get(index).copied().unwrap_or(0);
            let last_line = index + expected.len() - 1;
            let end_with_nl = line_starts
                .get(last_line + 1)
                .copied()
                .unwrap_or(current.len());
            let end = if trailing {
                end_with_nl
            } else {
                start + current[start..end_with_nl].trim_end_matches(['\r', '\n']).len()
            };
            if matches.last().is_some_and(|(_, prev_end)| *prev_end > start && *prev_end >= end) {
                continue;
            }
            matches.push((start, end));
        }
        if matches.is_empty() {
            return Err(format!(
                "old_string was not found in '{path}' (also tried whitespace-tolerant matching)"
            ));
        }
        if matches.len() > 1 && !replace_all {
            return Err(format!(
                "old_string occurs {} times in '{path}'; add more context or set replace_all",
                matches.len()
            ));
        }
        let chosen: Vec<(usize, usize)> = if replace_all {
            matches
        } else {
            vec![matches[0]]
        };
        let mut result = String::with_capacity(current.len());
        let mut cursor = 0usize;
        let file_nl = dominant_newline(&current);
        for (start, end) in chosen {
            result.push_str(&current[cursor..start]);
            let source = &current[start..end];
            let source_nl = if source.contains("\r\n") { "\r\n" } else if source.contains('\n') { "\n" } else { file_nl };
            let replacement = new_string.replace("\r\n", "\n").replace('\n', source_nl);
            result.push_str(&replacement);
            cursor = end;
        }
        result.push_str(&current[cursor..]);
        result
    };

    std::fs::write(&target, &updated).map_err(|e| format!("cannot write '{path}': {e}"))?;
    Ok((current, updated, relative_path(&root, &target)))
}

/// Write a file inside the workspace, creating missing parent directories.
/// Returns `(previous_contents_if_any, relative_path)`.
pub fn write_text(
    conn: &Connection,
    conversation_id: Option<&str>,
    path: &str,
    content: &str,
) -> Result<(Option<String>, String), String> {
    let root = resolve_root(conn, conversation_id)?;
    let given = PathBuf::from(path.trim());
    if path.trim().is_empty() {
        return Err("path must not be empty".to_string());
    }
    let joined = if given.is_absolute() { given } else { root.join(&given) };
    let file_name = joined
        .file_name()
        .ok_or_else(|| "invalid path".to_string())?
        .to_os_string();
    let parent = joined
        .parent()
        .ok_or_else(|| "invalid path".to_string())?;
    if !parent.exists() {
        let mut ancestor = parent.to_path_buf();
        while !ancestor.exists() {
            let Some(next) = ancestor.parent() else {
                break;
            };
            ancestor = next.to_path_buf();
        }
        let canonical_ancestor = std::fs::canonicalize(&ancestor).map_err(|e| e.to_string())?;
        if !canonical_ancestor.starts_with(&root) {
            return Err("path escapes the project root".to_string());
        }
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create directory: {e}"))?;
    }
    let canonical_parent = std::fs::canonicalize(parent).map_err(|e| e.to_string())?;
    if !canonical_parent.starts_with(&root) {
        return Err("path escapes the project root".to_string());
    }
    let target = canonical_parent.join(file_name);
    let previous = if target.is_file() {
        std::fs::read_to_string(&target).ok()
    } else {
        None
    };
    std::fs::write(&target, content).map_err(|e| format!("cannot write '{path}': {e}"))?;
    Ok((previous, relative_path(&root, &target)))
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

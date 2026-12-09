//! Local skills: reusable instruction files the model can load on demand.
//!
//! A skill is a folder with `SKILL.md` (or a plain `<name>.md` file) inside
//! either `%APPDATA%\com.sb0n3.germanium\skills` (global) or
//! `<project>/.germanium/skills` (per project). The project folder wins when
//! both define the same id. Nothing is downloaded: the user creates the files.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::State;

use crate::state::AppState;

const MAX_SKILL_BYTES: u64 = 256 * 1024;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    /// `global` or `project`.
    pub source: String,
    pub path: String,
}

struct SkillDoc {
    info: SkillInfo,
    content: String,
}

fn global_dir(base: &Path) -> PathBuf {
    base.join("skills")
}

fn project_dir(project: &Path) -> PathBuf {
    project.join(".germanium").join("skills")
}

fn trim_quotes(value: &str) -> String {
    value
        .trim()
        .trim_matches(|c| c == '"' || c == '\'' || c == '`')
        .trim()
        .to_string()
}

fn parse_doc(text: &str, id: &str, path: &Path, source: &str) -> SkillDoc {
    let mut name = String::new();
    let mut description = String::new();
    let mut body = text;

    if let Some(rest) = text.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            let front = &rest[..end];
            body = rest[end + 4..].trim_start_matches(['\r', '\n']);
            for line in front.lines() {
                let Some((key, value)) = line.split_once(':') else {
                    continue;
                };
                match key.trim().to_lowercase().as_str() {
                    "name" => name = trim_quotes(value),
                    "description" | "when" | "when_to_use" => {
                        description = trim_quotes(value);
                    }
                    _ => {}
                }
            }
        }
    }

    let body = body.trim();
    if name.is_empty() {
        name = body
            .lines()
            .find_map(|line| line.trim().strip_prefix("# "))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or(id)
            .to_string();
    }
    if description.is_empty() {
        let mut collected = String::new();
        for line in body.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') || line.starts_with("---") {
                continue;
            }
            if !collected.is_empty() {
                collected.push(' ');
            }
            collected.push_str(line);
            if collected.chars().count() > 240 {
                break;
            }
        }
        description = collected.chars().take(300).collect();
    }

    SkillDoc {
        info: SkillInfo {
            id: id.to_string(),
            name,
            description,
            source: source.to_string(),
            path: path.to_string_lossy().to_string(),
        },
        content: body.to_string(),
    }
}

fn skill_file(dir: &Path) -> Option<PathBuf> {
    ["SKILL.md", "skill.md", "README.md"]
        .iter()
        .map(|name| dir.join(name))
        .find(|path| path.is_file())
        .or_else(|| {
            std::fs::read_dir(dir).ok()?.find_map(|entry| {
                let path = entry.ok()?.path();
                let is_md = path
                    .extension()
                    .and_then(|value| value.to_str())
                    .is_some_and(|value| value.eq_ignore_ascii_case("md"));
                (path.is_file() && is_md).then_some(path)
            })
        })
}

fn read_skill(path: &Path, id: &str, source: &str) -> Option<SkillDoc> {
    let meta = std::fs::metadata(path).ok()?;
    if meta.len() > MAX_SKILL_BYTES {
        return None;
    }
    let text = std::fs::read_to_string(path).ok()?;
    Some(parse_doc(&text, id, path, source))
}

fn scan(dir: &Path, source: &str, out: &mut BTreeMap<String, SkillDoc>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let Some(id) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            if let Some(file) = skill_file(&path) {
                if let Some(doc) = read_skill(&file, id, source) {
                    out.insert(id.to_string(), doc);
                }
            }
            continue;
        }
        let is_md = path
            .extension()
            .and_then(|value| value.to_str())
            .is_some_and(|value| value.eq_ignore_ascii_case("md"));
        if !is_md {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|value| value.to_str()) else {
            continue;
        };
        if let Some(doc) = read_skill(&path, id, source) {
            out.insert(id.to_string(), doc);
        }
    }
}

fn collect(base: &Path, project: Option<&Path>) -> Vec<SkillDoc> {
    let mut by_id: BTreeMap<String, SkillDoc> = BTreeMap::new();
    scan(&global_dir(base), "global", &mut by_id);
    if let Some(project) = project {
        scan(&project_dir(project), "project", &mut by_id);
    }
    let mut docs: Vec<SkillDoc> = by_id.into_values().collect();
    docs.sort_by(|a, b| a.info.name.to_lowercase().cmp(&b.info.name.to_lowercase()));
    docs
}

pub fn list(base: &Path, project: Option<&Path>) -> Vec<SkillInfo> {
    collect(base, project)
        .into_iter()
        .map(|doc| doc.info)
        .collect()
}

pub fn read(base: &Path, project: Option<&Path>, id: &str) -> Option<String> {
    collect(base, project)
        .into_iter()
        .find(|doc| doc.info.id == id)
        .map(|doc| doc.content)
}

/// System-prompt index: names and short descriptions only, so the model knows
/// what it can load without paying for every skill body on every request.
pub fn prompt_section(base: &Path, project: Option<&Path>) -> Option<String> {
    let docs = collect(base, project);
    if docs.is_empty() {
        return None;
    }
    let mut text = String::from(
        "\n\n## Skills\n\
         The user installed local skills. Each line is `id` — name: when to use it. \
         When a task matches a skill, call `skill_load` with its id before doing the work \
         and follow the returned instructions. Do not load unrelated skills.\n",
    );
    for doc in docs.iter().take(80) {
        text.push_str(&format!(
            "- `{}` — {}: {}\n",
            doc.info.id,
            doc.info.name,
            doc.info.description
        ));
    }
    Some(text)
}

fn app_base(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn project_root(state: &AppState, conversation_id: Option<&str>) -> Option<PathBuf> {
    let conn = state.db.lock().ok()?;
    crate::workspace::load_root(&conn, conversation_id).map(PathBuf::from)
}

fn target_dir(
    app: &tauri::AppHandle,
    state: &AppState,
    source: &str,
    conversation_id: Option<&str>,
) -> Result<PathBuf, String> {
    match source {
        "project" => {
            let root = project_root(state, conversation_id)
                .ok_or_else(|| "no project folder is selected for this chat".to_string())?;
            Ok(project_dir(&root))
        }
        _ => Ok(global_dir(&app_base(app)?)),
    }
}

#[tauri::command]
pub fn skills_list(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: Option<String>,
) -> Result<Vec<SkillInfo>, String> {
    let base = app_base(&app)?;
    let project = project_root(&state, conversation_id.as_deref());
    Ok(list(&base, project.as_deref()))
}

#[tauri::command]
pub fn skills_read(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    id: String,
) -> Result<String, String> {
    let base = app_base(&app)?;
    let project = project_root(&state, conversation_id.as_deref());
    read(&base, project.as_deref(), &id).ok_or_else(|| format!("skill `{id}` was not found"))
}

#[tauri::command]
pub fn skills_open_folder(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    source: String,
) -> Result<String, String> {
    let dir = target_dir(&app, &state, &source, conversation_id.as_deref())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn skills_delete(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    id: String,
    source: String,
) -> Result<(), String> {
    if id.is_empty()
        || id == "."
        || id == ".."
        || id.contains('/')
        || id.contains('\\')
    {
        return Err("invalid skill id".to_string());
    }
    let dir = target_dir(&app, &state, &source, conversation_id.as_deref())?;
    let folder = dir.join(&id);
    if folder.is_dir() {
        return std::fs::remove_dir_all(&folder).map_err(|e| e.to_string());
    }
    for ext in ["md", "MD"] {
        let file = dir.join(format!("{id}.{ext}"));
        if file.is_file() {
            return std::fs::remove_file(&file).map_err(|e| e.to_string());
        }
    }
    Err(format!("skill `{id}` was not found"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frontmatter_and_heading() {
        let doc = parse_doc(
            "---\nname: PDF filing\ndescription: Use for PDF forms\n---\n\n# Ignored\nBody",
            "pdf",
            Path::new("x"),
            "global",
        );
        assert_eq!(doc.info.name, "PDF filing");
        assert_eq!(doc.info.description, "Use for PDF forms");
        assert!(doc.content.contains("Body"));
    }

    #[test]
    fn falls_back_to_heading_and_first_paragraph() {
        let doc = parse_doc("# Release notes\nWrite changelogs.", "rel", Path::new("x"), "global");
        assert_eq!(doc.info.name, "Release notes");
        assert_eq!(doc.info.description, "Write changelogs.");
    }
}

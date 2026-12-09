//! Local plugins: a folder with `plugin.json` that describes one or more MCP
//! servers. Nothing is downloaded, there is no registry and no marketplace.
//!
//! Folders live in `%APPDATA%\com.sb0n3.germanium\plugins\<id>` (global) or
//! `<project>\.germanium\plugins\<id>` (project, overrides global). Enabled
//! plugins are materialised into `settings["plugins.servers"]`, which the MCP
//! client appends to the user's own servers.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db;
use crate::mcp::McpServerConfig;
use crate::state::AppState;

pub const SERVERS_SETTING: &str = "plugins.servers";
pub const DISABLED_SETTING: &str = "plugins.disabled";

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub id: String,
    /// `global` or `project`.
    pub source: String,
    pub name: String,
    pub description: String,
    pub version: String,
    pub enabled: bool,
    pub path: String,
    pub servers: usize,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Manifest {
    name: String,
    description: String,
    version: String,
    transport: String,
    url: String,
    headers: BTreeMap<String, String>,
    command: String,
    args: Vec<String>,
    env: BTreeMap<String, String>,
    /// A manifest may bundle several servers; a single one can be written at
    /// the top level for short files.
    servers: Vec<McpServerConfig>,
}

fn global_dir(base: &Path) -> PathBuf {
    base.join("plugins")
}

fn project_dir(project: &Path) -> PathBuf {
    project.join(".germanium").join("plugins")
}

fn read_manifest(dir: &Path) -> Option<Manifest> {
    let path = dir.join("plugin.json");
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<Manifest>(&text).ok()
}

fn servers_for(plugin: &str, dir: &Path, manifest: &Manifest) -> Vec<McpServerConfig> {
    let mut servers = manifest.servers.clone();
    if servers.is_empty() && (!manifest.command.trim().is_empty() || !manifest.url.trim().is_empty())
    {
        servers.push(McpServerConfig {
            id: String::new(),
            name: manifest.name.clone(),
            transport: if manifest.transport.trim().is_empty() {
                "stdio".to_string()
            } else {
                manifest.transport.clone()
            },
            url: manifest.url.clone(),
            headers: manifest.headers.clone(),
            command: manifest.command.clone(),
            args: manifest.args.clone(),
            env: manifest.env.clone(),
            cwd: String::new(),
            enabled: true,
            disabled_tools: Vec::new(),
        });
    }
    for (index, server) in servers.iter_mut().enumerate() {
        server.id = if servers_len(&manifest.servers) && index > 0 {
            format!("plugin:{plugin}:{index}")
        } else {
            format!("plugin:{plugin}")
        };
        server.enabled = true;
        if server.cwd.trim().is_empty() {
            server.cwd = dir.to_string_lossy().to_string();
        }
        if server.name.trim().is_empty() {
            server.name = if manifest.name.trim().is_empty() {
                plugin.to_string()
            } else {
                manifest.name.clone()
            };
        }
        if server.transport.trim().is_empty() {
            server.transport = "stdio".to_string();
        }
    }
    servers
}

fn servers_len(manifest_servers: &[McpServerConfig]) -> bool {
    manifest_servers.len() > 1
}

fn scan(
    base: &Path,
    project: Option<&Path>,
    disabled: &[String],
) -> Vec<(PluginInfo, Vec<McpServerConfig>)> {
    let mut by_id: BTreeMap<String, (PluginInfo, Vec<McpServerConfig>)> = BTreeMap::new();
    let mut scan_dir = |dir: PathBuf, source: &str| {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Some(id) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            let Some(manifest) = read_manifest(&path) else {
                continue;
            };
            let servers = servers_for(id, &path, &manifest);
            if servers.is_empty() {
                continue;
            }
            let info = PluginInfo {
                id: id.to_string(),
                source: source.to_string(),
                name: if manifest.name.trim().is_empty() {
                    id.to_string()
                } else {
                    manifest.name.clone()
                },
                description: manifest.description.clone(),
                version: manifest.version.clone(),
                enabled: !disabled.iter().any(|value| value == id),
                path: path.to_string_lossy().to_string(),
                servers: servers.len(),
            };
            by_id.insert(id.to_string(), (info, servers));
        }
    };
    scan_dir(global_dir(base), "global");
    if let Some(project) = project {
        scan_dir(project_dir(project), "project");
    }
    by_id.into_values().collect()
}

fn load_disabled(conn: &rusqlite::Connection) -> Vec<String> {
    db::get_setting(conn, DISABLED_SETTING)
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default()
}

fn save_disabled(conn: &rusqlite::Connection, disabled: &[String]) -> Result<(), String> {
    let raw = serde_json::to_string(disabled).map_err(|e| e.to_string())?;
    db::set_setting(conn, DISABLED_SETTING, &raw).map_err(|e| e.to_string())
}

fn write_servers(
    conn: &rusqlite::Connection,
    plugins: &[(PluginInfo, Vec<McpServerConfig>)],
) -> Result<(), String> {
    let servers: Vec<McpServerConfig> = plugins
        .iter()
        .filter(|(info, _)| info.enabled)
        .flat_map(|(_, servers)| servers.clone())
        .collect();
    let raw = serde_json::to_string(&servers).map_err(|e| e.to_string())?;
    db::set_setting(conn, SERVERS_SETTING, &raw).map_err(|e| e.to_string())
}

/// Rescan both folders and refresh the materialised MCP server list.
pub fn sync(
    base: &Path,
    project: Option<&Path>,
    conn: &rusqlite::Connection,
) -> Result<Vec<PluginInfo>, String> {
    let disabled = load_disabled(conn);
    let plugins = scan(base, project, &disabled);
    write_servers(conn, &plugins)?;
    Ok(plugins.into_iter().map(|(info, _)| info).collect())
}

fn app_base(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn project_root(state: &AppState, conversation_id: Option<&str>) -> Option<PathBuf> {
    let conn = state.db.lock().ok()?;
    crate::workspace::load_root(&conn, conversation_id).map(PathBuf::from)
}

#[tauri::command]
pub fn plugins_list(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: Option<String>,
) -> Result<Vec<PluginInfo>, String> {
    let base = app_base(&app)?;
    let project = project_root(&state, conversation_id.as_deref());
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    sync(&base, project.as_deref(), &conn)
}

#[tauri::command]
pub fn plugins_set_enabled(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    id: String,
    enabled: bool,
) -> Result<Vec<PluginInfo>, String> {
    let base = app_base(&app)?;
    let project = project_root(&state, conversation_id.as_deref());
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut disabled = load_disabled(&conn);
    disabled.retain(|value| value != &id);
    if !enabled {
        disabled.push(id);
    }
    save_disabled(&conn, &disabled)?;
    sync(&base, project.as_deref(), &conn)
}

#[tauri::command]
pub fn plugins_open_folder(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    source: String,
) -> Result<String, String> {
    let dir = match source.as_str() {
        "project" => {
            let root = project_root(&state, conversation_id.as_deref())
                .ok_or_else(|| "no project folder is selected for this chat".to_string())?;
            project_dir(&root)
        }
        _ => global_dir(&app_base(&app)?),
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn single_server_manifest_gets_plugin_id_and_cwd() {
        let manifest: Manifest = serde_json::from_value(json!({
            "name": "Files",
            "command": "npx",
            "args": ["-y", "some-server"]
        }))
        .unwrap();
        let servers = servers_for("files", Path::new("C:/plugins/files"), &manifest);
        assert_eq!(servers.len(), 1);
        assert_eq!(servers[0].id, "plugin:files");
        assert_eq!(servers[0].name, "Files");
        assert_eq!(servers[0].cwd, "C:/plugins/files");
    }

    #[test]
    fn multi_server_manifest_numbers_ids() {
        let manifest: Manifest = serde_json::from_value(json!({
            "servers": [
                { "name": "a", "command": "one" },
                { "name": "b", "command": "two" }
            ]
        }))
        .unwrap();
        let servers = servers_for("pack", Path::new("C:/plugins/pack"), &manifest);
        assert_eq!(servers[0].id, "plugin:pack");
        assert_eq!(servers[1].id, "plugin:pack:1");
    }
}

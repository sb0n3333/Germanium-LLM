//! Granular tool permissions: once, per chat session, or per project.
//!
//! Session grants live in memory (`AppState.permissions`) and disappear when
//! the app closes. Project grants are stored in `settings["permissions.project"]`
//! and survive restarts. `confirm_tool` turns an approval into a durable grant.

use std::collections::HashSet;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db;
use crate::state::AppState;

pub const PROJECT_RULES_SETTING: &str = "permissions.project";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Decision {
    Allow,
    Deny,
    Session,
    Project,
}

impl Decision {
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "allow" | "allowed" | "true" => Some(Self::Allow),
            "deny" | "denied" | "false" => Some(Self::Deny),
            "session" | "chat" => Some(Self::Session),
            "project" | "always" => Some(Self::Project),
            _ => None,
        }
    }
}

pub fn key(tool: &str) -> String {
    tool.trim().to_ascii_lowercase()
}

fn load_project(conn: &Connection) -> HashSet<String> {
    db::get_setting(conn, PROJECT_RULES_SETTING)
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|value| value.to_ascii_lowercase())
        .collect()
}

fn save_project(conn: &Connection, rules: &HashSet<String>) -> Result<(), String> {
    let mut values: Vec<String> = rules.iter().cloned().collect();
    values.sort();
    let raw = serde_json::to_string(&values).map_err(|e| e.to_string())?;
    db::set_setting(conn, PROJECT_RULES_SETTING, &raw).map_err(|e| e.to_string())
}

pub fn is_allowed_in(
    sessions: &std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, HashSet<String>>>>,
    conn: &Connection,
    conversation_id: &str,
    tool: &str,
) -> bool {
    let name = key(tool);
    if let Ok(sessions) = sessions.lock() {
        if sessions
            .get(conversation_id)
            .is_some_and(|rules| rules.contains(&name))
        {
            return true;
        }
    }
    load_project(conn).contains(&name)
}

pub fn grant(
    state: &AppState,
    conn: &Connection,
    conversation_id: &str,
    tool: &str,
    scope: Decision,
) -> Result<(), String> {
    let name = key(tool);
    match scope {
        Decision::Session => {
            let mut sessions = state.permissions.lock().map_err(|e| e.to_string())?;
            sessions
                .entry(conversation_id.to_string())
                .or_default()
                .insert(name);
            Ok(())
        }
        Decision::Project => {
            let mut rules = load_project(conn);
            rules.insert(name);
            save_project(conn, &rules)
        }
        _ => Ok(()),
    }
}

pub fn revoke_project(conn: &Connection, tool: &str) -> Result<(), String> {
    let mut rules = load_project(conn);
    rules.remove(&key(tool));
    save_project(conn, &rules)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionEntry {
    pub tool: String,
    pub scope: String,
}

#[tauri::command]
pub fn list_permissions(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Vec<PermissionEntry>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    if let Ok(sessions) = state.permissions.lock() {
        if let Some(rules) = sessions.get(&conversation_id) {
            for tool in rules {
                out.push(PermissionEntry {
                    tool: tool.clone(),
                    scope: "session".to_string(),
                });
            }
        }
    }
    for tool in load_project(&conn) {
        out.push(PermissionEntry {
            tool,
            scope: "project".to_string(),
        });
    }
    out.sort_by(|a, b| a.tool.cmp(&b.tool).then(a.scope.cmp(&b.scope)));
    Ok(out)
}

#[tauri::command]
pub fn revoke_permission(
    state: State<'_, AppState>,
    conversation_id: String,
    tool: String,
    scope: String,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    match scope.as_str() {
        "session" => {
            if let Ok(mut sessions) = state.permissions.lock() {
                if let Some(rules) = sessions.get_mut(&conversation_id) {
                    rules.remove(&key(&tool));
                }
            }
            Ok(())
        }
        "project" => revoke_project(&conn, &tool),
        _ => Err("unknown permission scope".to_string()),
    }
}

#[tauri::command]
pub fn clear_session_permissions(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<(), String> {
    if let Ok(mut sessions) = state.permissions.lock() {
        sessions.remove(&conversation_id);
    }
    Ok(())
}

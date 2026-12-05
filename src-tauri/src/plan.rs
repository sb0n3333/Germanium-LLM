//! Per-chat task plan used by the agent and the Plan dock tab.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db;
use crate::state::AppState;

#[derive(Serialize, Deserialize, Clone)]
pub struct PlanItem {
    pub text: String,
    #[serde(default)]
    pub done: bool,
}

fn key(conversation_id: &str) -> String {
    format!("plan.{conversation_id}")
}

pub fn load(conn: &Connection, conversation_id: &str) -> Vec<PlanItem> {
    db::get_setting(conn, &key(conversation_id))
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save(
    conn: &Connection,
    conversation_id: &str,
    items: &[PlanItem],
) -> Result<(), String> {
    let raw = serde_json::to_string(items).map_err(|e| e.to_string())?;
    db::set_setting(conn, &key(conversation_id), &raw).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn plan_get(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Vec<PlanItem>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(load(&conn, &conversation_id))
}

#[tauri::command]
pub fn plan_set(
    state: State<'_, AppState>,
    conversation_id: String,
    items: Vec<PlanItem>,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    save(&conn, &conversation_id, &items)
}

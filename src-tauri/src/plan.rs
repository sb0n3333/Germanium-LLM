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
    /// Optional task state: pending, in_progress, completed or cancelled.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}

fn key(conversation_id: &str) -> String {
    format!("plan.{conversation_id}")
}

/// A plan is a short checklist, not a document: keep the stored value small.
const MAX_ITEMS: usize = 200;
const MAX_ITEM_CHARS: usize = 500;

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
    let cleaned: Vec<PlanItem> = items
        .iter()
        .filter_map(|item| {
            let text: String = item.text.trim().chars().take(MAX_ITEM_CHARS).collect();
            if text.is_empty() {
                return None;
            }
            let status = item
                .status
                .as_deref()
                .map(|value| value.trim().to_lowercase())
                .filter(|value| {
                    matches!(
                        value.as_str(),
                        "pending" | "in_progress" | "completed" | "cancelled"
                    )
                });
            let done = item.done || status.as_deref() == Some("completed");
            Some(PlanItem { text, done, status })
        })
        .take(MAX_ITEMS)
        .collect();
    let raw = serde_json::to_string(&cleaned).map_err(|e| e.to_string())?;
    db::set_setting(conn, &key(conversation_id), &raw).map_err(|e| e.to_string())
}

/// Plans live in the settings table, so they have to be removed with the chat.
pub fn delete_for_conversation(conn: &Connection, conversation_id: &str) {
    let _ = conn.execute(
        "DELETE FROM settings WHERE key = ?1",
        rusqlite::params![key(conversation_id)],
    );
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

#[cfg(test)]
mod tests {
    use super::*;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init(&conn).unwrap();
        conn
    }

    fn item(text: &str) -> PlanItem {
        PlanItem {
            text: text.to_string(),
            done: false,
            status: None,
        }
    }

    #[test]
    fn save_caps_items_and_item_length() {
        let conn = test_conn();
        let long = "я".repeat(MAX_ITEM_CHARS * 2);
        let mut items = vec![item(&long), item("   "), item("ok")];
        for index in 0..MAX_ITEMS + 20 {
            items.push(item(&format!("item {index}")));
        }

        save(&conn, "conv", &items).unwrap();

        let stored = load(&conn, "conv");
        assert_eq!(stored.len(), MAX_ITEMS);
        assert_eq!(stored[0].text.chars().count(), MAX_ITEM_CHARS);
        // The blank entry is dropped, so "ok" moves to the second slot.
        assert_eq!(stored[1].text, "ok");
    }

    #[test]
    fn deleting_a_conversation_removes_its_plan() {
        let conn = test_conn();
        save(&conn, "conv", &[item("first")]).unwrap();
        save(&conn, "other", &[item("second")]).unwrap();

        delete_for_conversation(&conn, "conv");

        assert!(load(&conn, "conv").is_empty());
        assert_eq!(load(&conn, "other").len(), 1);
    }
}

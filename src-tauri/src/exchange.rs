//! Conversation exchange and database backup/restore.
//!
//! Backups are consistent SQLite snapshots created with `VACUUM INTO`. API keys
//! never live in the database (they are in Windows Credential Manager), so they
//! are not part of any export or backup.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::db::{self, Attachment, Conversation};
use crate::state::AppState;

const EXPORT_FORMAT: &str = "germanium.conversation";
const EXPORT_VERSION: u32 = 1;

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ExportedMessage {
    pub id: String,
    pub parent_id: Option<String>,
    pub role: String,
    pub content: String,
    pub thinking: Option<String>,
    pub attachments: Vec<Attachment>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub duration_ms: Option<i64>,
    pub ttft_ms: Option<i64>,
    pub model: Option<String>,
    pub provider_id: Option<String>,
    pub created_at: i64,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ExportedConversation {
    pub title: String,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub mode: String,
    pub custom_prompt: Option<String>,
    pub reasoning_effort: Option<String>,
    pub temperature: Option<f64>,
    pub tool_state: Option<String>,
    pub knowledge_base_id: Option<String>,
    pub knowledge_base_ids: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationExport {
    pub format: String,
    pub version: u32,
    pub conversation: ExportedConversation,
    pub messages: Vec<ExportedMessage>,
}

fn export_payload(conn: &Connection, conversation_id: &str) -> Result<ConversationExport, String> {
    let conversation =
        db::get_conversation(conn, conversation_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "conversation not found".to_string())?;
    let messages = db::list_messages(conn, conversation_id).map_err(|e| e.to_string())?;
    Ok(ConversationExport {
        format: EXPORT_FORMAT.to_string(),
        version: EXPORT_VERSION,
        conversation: ExportedConversation {
            title: conversation.title,
            provider_id: conversation.provider_id,
            model: conversation.model,
            mode: conversation.mode,
            custom_prompt: conversation.custom_prompt,
            reasoning_effort: conversation.reasoning_effort,
            temperature: conversation.temperature,
            tool_state: conversation.tool_state,
            knowledge_base_id: conversation.knowledge_base_id,
            knowledge_base_ids: conversation.knowledge_base_ids,
            created_at: conversation.created_at,
            updated_at: conversation.updated_at,
        },
        messages: messages
            .into_iter()
            .map(|m| ExportedMessage {
                id: m.id,
                parent_id: m.parent_id,
                role: m.role,
                content: m.content,
                thinking: m.thinking,
                attachments: m.attachments,
                input_tokens: m.input_tokens,
                output_tokens: m.output_tokens,
                duration_ms: m.duration_ms,
                ttft_ms: m.ttft_ms,
                model: m.model,
                provider_id: m.provider_id,
                created_at: m.created_at,
            })
            .collect(),
    })
}

fn markdown_escape(text: &str) -> String {
    text.replace('\u{0000}', "")
}

/// Markdown export of the active branch of a conversation.
pub fn conversation_markdown(
    conn: &Connection,
    conversation_id: &str,
) -> Result<String, String> {
    let conversation =
        db::get_conversation(conn, conversation_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "conversation not found".to_string())?;
    let messages = db::list_message_path(conn, conversation_id).map_err(|e| e.to_string())?;

    let mut out = String::new();
    out.push_str(&format!("# {}\n\n", markdown_escape(&conversation.title)));
    out.push_str(&format!(
        "_Germanium export · {} messages · {}_\n\n",
        messages.len(),
        conversation.model.as_deref().unwrap_or("model not set")
    ));
    for message in &messages {
        let who = match message.role.as_str() {
            "user" => "You".to_string(),
            "assistant" => match message.model.as_deref() {
                Some(model) if !model.trim().is_empty() => format!("Assistant · {model}"),
                _ => "Assistant".to_string(),
            },
            other => other.to_string(),
        };
        out.push_str(&format!("## {who}\n\n"));
        out.push_str(markdown_escape(&message.content).trim());
        out.push_str("\n\n");
        if !message.attachments.is_empty() {
            out.push_str("Attachments:\n");
            for attachment in &message.attachments {
                out.push_str(&format!("- {}", attachment.name));
                if let Some(error) = attachment.error.as_ref() {
                    out.push_str(&format!(" (error: {error})"));
                }
                out.push('\n');
            }
            out.push('\n');
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn export_conversation(
    state: State<'_, AppState>,
    conversation_id: String,
    format: String,
) -> Result<String, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    match format.as_str() {
        "markdown" | "md" => conversation_markdown(&conn, &conversation_id),
        "json" => {
            let payload = export_payload(&conn, &conversation_id)?;
            serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())
        }
        other => Err(format!("unknown export format: {other}")),
    }
}

/// Import a conversation exported as JSON. All ids are regenerated so an import
/// never collides with existing data; the parent links are preserved.
/// Parse the Markdown produced by `conversation_markdown`. Only our own export
/// layout is supported, which keeps the format unambiguous.
fn parse_markdown_export(text: &str) -> ConversationExport {
    let mut title = String::new();
    let mut messages: Vec<ExportedMessage> = Vec::new();
    let mut current: Option<(String, Vec<String>)> = None;

    let flush = |current: &mut Option<(String, Vec<String>)>, messages: &mut Vec<ExportedMessage>| {
        if let Some((header, body)) = current.take() {
            let header = header.trim();
            let (role, model) = if header.eq_ignore_ascii_case("You") {
                ("user".to_string(), None)
            } else if let Some(rest) = header.strip_prefix("Assistant · ") {
                ("assistant".to_string(), Some(rest.trim().to_string()))
            } else if header.starts_with("Assistant") {
                ("assistant".to_string(), None)
            } else {
                ("system".to_string(), None)
            };
            let content = body.join("\n").trim().to_string();
            if !content.is_empty() {
                let index = messages.len() as i64 + 1;
                messages.push(ExportedMessage {
                    id: format!("md-{index}"),
                    parent_id: if index > 1 {
                        Some(format!("md-{}", index - 1))
                    } else {
                        None
                    },
                    role,
                    content,
                    created_at: index,
                    model,
                    ..ExportedMessage::default()
                });
            }
        }
    };

    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("## ") {
            flush(&mut current, &mut messages);
            current = Some((rest.trim().to_string(), Vec::new()));
        } else if let Some(rest) = line.strip_prefix("# ") {
            if title.is_empty() && messages.is_empty() && current.is_none() {
                title = rest.trim().to_string();
            }
        } else if let Some((_, body)) = current.as_mut() {
            body.push(line.to_string());
        }
    }
    flush(&mut current, &mut messages);

    ConversationExport {
        format: EXPORT_FORMAT.to_string(),
        version: EXPORT_VERSION,
        conversation: ExportedConversation {
            title: if title.is_empty() {
                "Imported chat".to_string()
            } else {
                title
            },
            mode: "dialog".to_string(),
            ..ExportedConversation::default()
        },
        messages,
    }
}

#[tauri::command]
pub fn import_conversation(
    state: State<'_, AppState>,
    data: String,
) -> Result<Conversation, String> {
    let parsed: ConversationExport = if data.trim_start().starts_with('{') {
        serde_json::from_str(&data)
            .map_err(|e| format!("not a valid Germanium conversation JSON: {e}"))?
    } else {
        parse_markdown_export(&data)
    };
    if parsed.format != EXPORT_FORMAT {
        return Err("unsupported file: expected a Germanium conversation export".to_string());
    }
    if parsed.version > EXPORT_VERSION {
        return Err(format!(
            "this export was created by a newer Germanium (version {})",
            parsed.version
        ));
    }
    if parsed.messages.is_empty() {
        return Err("the file contains no messages to import".to_string());
    }
    if parsed.messages.len() > 20_000 {
        return Err("conversation is too large to import".to_string());
    }

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let id = import_payload(&conn, parsed)?;
    db::get_conversation(&conn, &id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "imported conversation disappeared".to_string())
}

fn import_payload(conn: &Connection, parsed: ConversationExport) -> Result<String, String> {
    // A transaction guard rolls back on drop, so a failed COMMIT can never
    // leave the single shared connection stuck inside an open transaction.
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let result = (|| -> Result<String, String> {
        let conversation_id = uuid::Uuid::new_v4().to_string();
        let created = parsed.conversation.created_at.max(1);
        let updated = parsed.conversation.updated_at.max(created);
        let mut knowledge_ids = parsed.conversation.knowledge_base_ids.clone();
        if knowledge_ids.is_empty() {
            if let Some(base_id) = parsed.conversation.knowledge_base_id.clone() {
                knowledge_ids.push(base_id);
            }
        }
        let primary_knowledge = knowledge_ids.first().cloned();
        tx.execute(
            "INSERT INTO conversations
                (id, title, provider_id, model, mode, custom_prompt, reasoning_effort,
                 temperature, tool_state_json, knowledge_base_id, pinned, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12)",
            params![
                conversation_id,
                if parsed.conversation.title.trim().is_empty() {
                    "Imported chat".to_string()
                } else {
                    parsed.conversation.title.clone()
                },
                parsed.conversation.provider_id,
                parsed.conversation.model,
                if parsed.conversation.mode == "agent" {
                    "agent"
                } else {
                    "dialog"
                },
                parsed.conversation.custom_prompt,
                parsed.conversation.reasoning_effort,
                parsed.conversation.temperature.map(|value| value.clamp(0.0, 2.0)),
                parsed.conversation.tool_state,
                primary_knowledge,
                created,
                updated
            ],
        )
        .map_err(|e| e.to_string())?;
        for base_id in &knowledge_ids {
            tx.execute(
                "INSERT OR IGNORE INTO conversation_knowledge_bases (conversation_id, base_id)
                 SELECT ?1, id FROM knowledge_bases WHERE id = ?2",
                params![conversation_id, base_id],
            )
            .map_err(|e| e.to_string())?;
        }

        let mut id_map: HashMap<String, String> = HashMap::new();
        let mut leaf: Option<String> = None;
        for message in &parsed.messages {
            let new_id = uuid::Uuid::new_v4().to_string();
            if !message.id.is_empty() {
                id_map.insert(message.id.clone(), new_id.clone());
            }
            let parent = message
                .parent_id
                .as_ref()
                // A node that points at itself must not become a cycle: every
                // tree walk would spin forever while holding the DB mutex.
                .filter(|old| old.as_str() != message.id)
                .and_then(|old| id_map.get(old))
                .cloned();
            let attachments =
                serde_json::to_string(&message.attachments).unwrap_or_else(|_| "[]".to_string());
            tx.execute(
                "INSERT INTO messages
                    (id, conversation_id, parent_id, role, content, thinking, attachments_json,
                     input_tokens, output_tokens, duration_ms, ttft_ms, model, provider_id, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                params![
                    new_id,
                    conversation_id,
                    parent,
                    message.role,
                    message.content,
                    message.thinking,
                    attachments,
                    message.input_tokens,
                    message.output_tokens,
                    message.duration_ms,
                    message.ttft_ms,
                    message.model,
                    message.provider_id,
                    message.created_at.max(1)
                ],
            )
            .map_err(|e| e.to_string())?;
            leaf = Some(new_id);
        }

        tx.execute(
            "UPDATE conversations SET active_leaf_id = ?1 WHERE id = ?2",
            params![leaf, conversation_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(conversation_id)
    })();

    let imported_id = result?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(imported_id)
}

fn quote_path(path: &Path) -> Result<String, String> {
    let text = path.to_string_lossy();
    if text.contains('\u{0000}') {
        return Err("invalid path".to_string());
    }
    Ok(text.replace('\'', "''"))
}

/// Create a consistent snapshot of the live database.
#[tauri::command]
pub fn backup_database(
    state: State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    let target = PathBuf::from(path.trim());
    if target.as_os_str().is_empty() {
        return Err("choose a backup file".to_string());
    }
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    // Build the snapshot next to the target and only replace the old backup
    // once the new file is complete; deleting first loses the only good copy
    // if VACUUM INTO fails.
    let temp = target.with_extension("partial");
    if temp.exists() {
        std::fs::remove_file(&temp).map_err(|e| e.to_string())?;
    }
    let quoted = quote_path(&temp)?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    if let Err(error) = conn.execute_batch(&format!("VACUUM INTO '{quoted}'")) {
        let _ = std::fs::remove_file(&temp);
        return Err(format!("backup failed: {error}"));
    }
    drop(conn);
    if target.exists() {
        std::fs::remove_file(&target).map_err(|e| e.to_string())?;
    }
    std::fs::rename(&temp, &target).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

fn validate_database(path: &Path) -> Result<(), String> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("cannot open the selected file: {e}"))?;
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|e| format!("integrity check failed: {e}"))?;
    if integrity != "ok" {
        return Err(format!("integrity check failed: {integrity}"));
    }
    let tables: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master
             WHERE type = 'table' AND name IN ('conversations', 'messages')",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if tables < 2 {
        return Err("the file is not a Germanium database".to_string());
    }
    Ok(())
}

/// Validate a backup and stage it next to the live database. The swap happens on
/// the next launch, right before the database is opened, so the running app
/// never sees a half-replaced file.
#[tauri::command]
pub fn stage_database_restore(
    app: AppHandle,
    path: String,
) -> Result<(), String> {
    let source = PathBuf::from(path.trim());
    if !source.is_file() {
        return Err("backup file not found".to_string());
    }
    validate_database(&source)?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let pending = dir.join("germanium.db.pending");
    std::fs::copy(&source, &pending).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
}

/// Shared validation for the dialog-driven text file helpers. These commands
/// take a path straight from the webview, so they reject anything that is not
/// a plain absolute local file path, and never write outside text formats.
fn safe_text_path(path: &str, writing: bool) -> Result<PathBuf, String> {
    let raw = path.trim();
    if raw.is_empty() {
        return Err("no file selected".to_string());
    }
    if raw.starts_with(r"\\") || raw.starts_with("//") {
        return Err("network and device paths are not supported".to_string());
    }
    let candidate = PathBuf::from(raw);
    if !candidate.is_absolute() {
        return Err("expected an absolute path".to_string());
    }
    if candidate
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("path escapes are not allowed".to_string());
    }
    let name = candidate
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if name.is_empty() || name == "." || name == ".." {
        return Err("no file selected".to_string());
    }
    // NTFS alternate data streams would let a write hide inside another file.
    if name.contains(':') {
        return Err("alternate data streams are not supported".to_string());
    }
    if writing {
        let extension = candidate
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if !matches!(extension.as_str(), "json" | "md" | "markdown" | "txt") {
            return Err("only JSON, Markdown or plain text files can be written".to_string());
        }
    }
    Ok(candidate)
}

/// Read a text file picked in a native dialog (used for JSON import).
#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    let path = safe_text_path(&path, false)?;
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("not a file".to_string());
    }
    if meta.len() > 64 * 1024 * 1024 {
        return Err("file is too large (limit 64 MB)".to_string());
    }
    std::fs::read_to_string(&path).map_err(|e| format!("cannot read file: {e}"))
}

/// Write text to a path picked in a native save dialog.
#[tauri::command]
pub fn write_text_file(path: String, contents: String) -> Result<(), String> {
    let path = safe_text_path(&path, true)?;
    std::fs::write(&path, contents).map_err(|e| format!("cannot write file: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        db::init(&conn).unwrap();
        conn
    }

    #[test]
    fn text_file_paths_are_validated() {
        assert!(safe_text_path("", false).is_err());
        assert!(safe_text_path("relative.json", false).is_err());
        assert!(safe_text_path(r"\\server\share\a.json", false).is_err());
        assert!(safe_text_path(r"C:\tmp\..\a.json", false).is_err());
        assert!(safe_text_path(r"C:\tmp\a.json:stream", false).is_err());
        assert!(safe_text_path(r"C:\tmp\a.exe", true).is_err());
        assert!(safe_text_path(r"C:\tmp\a.json", true).is_ok());
        assert!(safe_text_path(r"C:\tmp\notes.md", true).is_ok());
        // Reads keep any extension: the dock file viewer opens project files.
        assert!(safe_text_path(r"C:\tmp\main.rs", false).is_ok());
    }

    fn seed_conversation(conn: &Connection) {
        conn.execute(
            "INSERT INTO conversations (id, title, created_at, updated_at)
             VALUES ('c1', 'Roundtrip', 1, 1)",
            [],
        )
        .unwrap();
        let first = db::insert_message(
            conn,
            "c1",
            None,
            "user",
            "Проверка экспорта и импорта",
            None,
            &[],
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        db::insert_message(
            conn,
            "c1",
            Some(&first.id),
            "assistant",
            "The quick brown fox jumps over the lazy dog",
            None,
            &[],
            None,
            None,
            None,
            None,
            Some("test-model"),
            Some("provider"),
        )
        .unwrap();
        conn.execute(
            "UPDATE conversations SET active_leaf_id = (
                SELECT id FROM messages WHERE conversation_id = 'c1'
                ORDER BY created_at DESC, rowid DESC LIMIT 1
             ) WHERE id = 'c1'",
            [],
        )
        .unwrap();
    }

    #[test]
    fn markdown_export_contains_messages() {
        let conn = memory_db();
        seed_conversation(&conn);
        let markdown = conversation_markdown(&conn, "c1").unwrap();
        assert!(markdown.contains("# Roundtrip"));
        assert!(markdown.contains("Проверка экспорта"));
        assert!(markdown.contains("test-model"));
    }

    #[test]
    fn json_export_import_roundtrip() {
        let conn = memory_db();
        seed_conversation(&conn);
        let payload = export_payload(&conn, "c1").unwrap();
        let json = serde_json::to_string(&payload).unwrap();
        let parsed: ConversationExport = serde_json::from_str(&json).unwrap();
        let new_id = import_payload(&conn, parsed).unwrap();
        assert_ne!(new_id, "c1");
        let messages = db::list_messages(&conn, &new_id).unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].role, "user");
        assert_eq!(messages[1].model.as_deref(), Some("test-model"));
        let imported = db::get_conversation(&conn, &new_id).unwrap().unwrap();
        assert_eq!(imported.title, "Roundtrip");
    }

    #[test]
    fn markdown_export_import_roundtrip() {
        let conn = memory_db();
        seed_conversation(&conn);
        let markdown = conversation_markdown(&conn, "c1").unwrap();
        let parsed = parse_markdown_export(&markdown);
        assert_eq!(parsed.conversation.title, "Roundtrip");
        assert_eq!(parsed.messages.len(), 2);
        let new_id = import_payload(&conn, parsed).unwrap();
        let messages = db::list_messages(&conn, &new_id).unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].role, "user");
        assert_eq!(messages[1].role, "assistant");
    }

    #[test]
    fn fts_search_finds_cyrillic_and_latin() {
        let conn = memory_db();
        seed_conversation(&conn);

        let hits = db::search_messages(&conn, "импорта", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].conversation_id, "c1");

        let hits = db::search_messages(&conn, "qui", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].role, "assistant");
    }

    #[test]
    fn clearing_a_preset_keeps_other_conversation_fields() {
        let conn = memory_db();
        conn.execute(
            "INSERT INTO conversations
                (id, title, assistant_id, model, temperature, created_at, updated_at)
             VALUES ('c1', 'Test', 'preset-1', 'test-model', 0.7, 1, 1)",
            [],
        )
        .unwrap();
        db::clear_conversation_assistant(&conn, "c1").unwrap();
        let conv = db::get_conversation(&conn, "c1").unwrap().unwrap();
        assert!(conv.assistant_id.is_none());
        assert_eq!(conv.model.as_deref(), Some("test-model"));
        assert_eq!(conv.temperature, Some(0.7));

        db::set_conversation_temperature(&conn, "c1", Some(1.42)).unwrap();
        assert_eq!(
            db::get_conversation(&conn, "c1").unwrap().unwrap().temperature,
            Some(1.4)
        );
        db::set_conversation_temperature(&conn, "c1", None).unwrap();
        assert_eq!(
            db::get_conversation(&conn, "c1").unwrap().unwrap().temperature,
            None
        );
    }

    #[test]
    fn tags_and_pin_roundtrip() {
        let conn = memory_db();
        conn.execute(
            "INSERT INTO conversations (id, title, created_at, updated_at)
             VALUES ('c1', 'Test', 1, 1)",
            [],
        )
        .unwrap();
        db::set_conversation_pinned(&conn, "c1", true).unwrap();
        db::set_conversation_tags(&conn, "c1", &["work".to_string(), " ".to_string()])
            .unwrap();
        let conv = db::get_conversation(&conn, "c1").unwrap().unwrap();
        assert!(conv.pinned);
        assert_eq!(conv.tags, vec!["work".to_string()]);
    }
}

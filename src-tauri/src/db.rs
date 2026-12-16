use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

pub fn init(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS providers (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            kind        TEXT NOT NULL DEFAULT 'openai',
            base_url    TEXT NOT NULL,
            api_key_ref TEXT,
            enabled     INTEGER NOT NULL DEFAULT 1,
            created_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS models (
            id          TEXT PRIMARY KEY,
            provider_id TEXT NOT NULL,
            model_id    TEXT NOT NULL,
            kind        TEXT NOT NULL DEFAULT 'chat',
            enabled     INTEGER NOT NULL DEFAULT 1,
            vision      INTEGER NOT NULL DEFAULT 0,
            tools       INTEGER NOT NULL DEFAULT 0,
            reasoning   INTEGER NOT NULL DEFAULT 0,
            context_tokens     INTEGER,
            max_output_tokens  INTEGER,
            price_input        REAL,
            price_output       REAL,
            price_cache_read   REAL,
            category           TEXT,
            created_at  INTEGER NOT NULL,
            UNIQUE(provider_id, model_id)
        );

        CREATE TABLE IF NOT EXISTS assistants (
            id            TEXT PRIMARY KEY,
            name          TEXT NOT NULL,
            avatar        TEXT,
            system_prompt TEXT NOT NULL DEFAULT '',
            params_json   TEXT NOT NULL DEFAULT '{}',
            description   TEXT,
            provider_id   TEXT,
            model         TEXT,
            temperature   REAL,
            reasoning_effort TEXT,
            tools_json    TEXT,
            knowledge_base_id TEXT,
            is_default    INTEGER NOT NULL DEFAULT 0,
            updated_at    INTEGER,
            created_at    INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS conversations (
            id               TEXT PRIMARY KEY,
            title            TEXT NOT NULL DEFAULT 'New chat',
            assistant_id     TEXT,
            provider_id      TEXT,
            model            TEXT,
            reasoning_effort TEXT,
            tools_enabled    INTEGER NOT NULL DEFAULT 0,
            mode             TEXT NOT NULL DEFAULT 'dialog',
            summary          TEXT,
            summary_upto     INTEGER,
            summary_upto_id  TEXT,
            summary_file     TEXT,
            custom_prompt    TEXT,
            active_leaf_id   TEXT,
            pinned           INTEGER NOT NULL DEFAULT 0,
            folder_id        TEXT,
            tags_json        TEXT NOT NULL DEFAULT '[]',
            temperature      REAL,
            created_at       INTEGER NOT NULL,
            updated_at       INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS folders (
            id         TEXT PRIMARY KEY,
            name       TEXT NOT NULL,
            color      TEXT,
            position   INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS prompt_templates (
            id         TEXT PRIMARY KEY,
            title      TEXT NOT NULL,
            body       TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS messages (
            id               TEXT PRIMARY KEY,
            conversation_id  TEXT NOT NULL,
            parent_id        TEXT,
            role             TEXT NOT NULL,
            content          TEXT NOT NULL DEFAULT '',
            thinking         TEXT,
            attachments_json TEXT NOT NULL DEFAULT '[]',
            input_tokens     INTEGER,
            output_tokens    INTEGER,
            duration_ms      INTEGER,
            ttft_ms          INTEGER,
            model            TEXT,
            provider_id      TEXT,
            steps_json       TEXT NOT NULL DEFAULT '[]',
            reasoning_ms     INTEGER,
            created_at       INTEGER NOT NULL,
            FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_messages_conversation
            ON messages(conversation_id, created_at);

        -- External-content FTS index. Triggers keep it in sync with messages.
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
            content,
            content='messages',
            content_rowid='rowid',
            tokenize='unicode61 remove_diacritics 2'
        );

        CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
            INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
        END;

        CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, content)
                VALUES ('delete', old.rowid, old.content);
        END;

        CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE OF content ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, content)
                VALUES ('delete', old.rowid, old.content);
            INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
        END;

        CREATE TABLE IF NOT EXISTS memories (
            id                     TEXT PRIMARY KEY,
            content                TEXT NOT NULL,
            tags                   TEXT NOT NULL DEFAULT '[]',
            source_conversation_id TEXT,
            pinned                 INTEGER NOT NULL DEFAULT 0,
            created_at             INTEGER NOT NULL,
            updated_at             INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_memories_updated
            ON memories(updated_at DESC);

        CREATE TABLE IF NOT EXISTS settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id               TEXT PRIMARY KEY,
            title            TEXT NOT NULL,
            prompt           TEXT NOT NULL,
            provider_id      TEXT,
            model            TEXT,
            schedule_kind    TEXT NOT NULL DEFAULT 'manual',
            interval_minutes INTEGER,
            daily_time       TEXT,
            enabled          INTEGER NOT NULL DEFAULT 1,
            next_run_at      INTEGER,
            created_at       INTEGER NOT NULL,
            updated_at       INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS task_runs (
            id          TEXT PRIMARY KEY,
            task_id     TEXT NOT NULL,
            status      TEXT NOT NULL,
            output      TEXT,
            error       TEXT,
            started_at  INTEGER NOT NULL,
            finished_at INTEGER,
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_task_runs_task
            ON task_runs(task_id, started_at DESC);

        CREATE TABLE IF NOT EXISTS knowledge_bases (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            provider_id TEXT NOT NULL,
            model       TEXT NOT NULL,
            created_at  INTEGER NOT NULL,
            updated_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS knowledge_chunks (
            id          TEXT PRIMARY KEY,
            base_id     TEXT NOT NULL,
            source      TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,
            content     TEXT NOT NULL,
            embedding   BLOB NOT NULL,
            dims        INTEGER NOT NULL,
            created_at  INTEGER NOT NULL,
            FOREIGN KEY (base_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_base
            ON knowledge_chunks(base_id, source);

        CREATE TABLE IF NOT EXISTS conversation_knowledge_bases (
            conversation_id TEXT NOT NULL,
            base_id         TEXT NOT NULL,
            PRIMARY KEY (conversation_id, base_id)
        );

        CREATE INDEX IF NOT EXISTS idx_conversation_knowledge_base
            ON conversation_knowledge_bases(base_id);
        "#,
    )?;

    // Migrations for databases created by earlier alpha builds.
    add_column(conn, "messages", "thinking", "TEXT");
    add_column(
        conn,
        "messages",
        "attachments_json",
        "TEXT NOT NULL DEFAULT '[]'",
    );
    add_column(conn, "conversations", "reasoning_effort", "TEXT");
    add_column(
        conn,
        "conversations",
        "tools_enabled",
        "INTEGER NOT NULL DEFAULT 0",
    );
    add_column(
        conn,
        "conversations",
        "mode",
        "TEXT NOT NULL DEFAULT 'dialog'",
    );
    add_column(conn, "conversations", "summary", "TEXT");
    add_column(conn, "conversations", "summary_upto", "INTEGER");
    add_column(conn, "conversations", "summary_upto_id", "TEXT");
    add_column(conn, "conversations", "summary_file", "TEXT");
    add_column(conn, "conversations", "custom_prompt", "TEXT");
    add_column(conn, "conversations", "active_leaf_id", "TEXT");
    add_column(conn, "conversations", "tool_state_json", "TEXT");
    add_column(conn, "conversations", "knowledge_base_id", "TEXT");
    add_column(conn, "messages", "input_tokens", "INTEGER");
    add_column(conn, "messages", "output_tokens", "INTEGER");
    add_column(conn, "messages", "duration_ms", "INTEGER");
    add_column(conn, "messages", "ttft_ms", "INTEGER");
    add_column(conn, "messages", "model", "TEXT");
    add_column(conn, "messages", "provider_id", "TEXT");
    add_column(conn, "messages", "steps_json", "TEXT NOT NULL DEFAULT '[]'");
    add_column(conn, "messages", "reasoning_ms", "INTEGER");
    add_column(conn, "conversations", "folder_id", "TEXT");
    add_column(conn, "conversations", "tags_json", "TEXT NOT NULL DEFAULT '[]'");
    add_column(conn, "conversations", "temperature", "REAL");
    add_column(conn, "assistants", "description", "TEXT");
    add_column(conn, "assistants", "provider_id", "TEXT");
    add_column(conn, "assistants", "model", "TEXT");
    add_column(conn, "assistants", "temperature", "REAL");
    add_column(conn, "assistants", "reasoning_effort", "TEXT");
    add_column(conn, "assistants", "tools_json", "TEXT");
    add_column(conn, "assistants", "knowledge_base_id", "TEXT");
    add_column(conn, "assistants", "is_default", "INTEGER NOT NULL DEFAULT 0");
    add_column(conn, "assistants", "updated_at", "INTEGER");

    let needs_capability_backfill = !has_column(conn, "models", "vision");
    migrate_models_unique(conn);
    add_column(conn, "models", "vision", "INTEGER NOT NULL DEFAULT 0");
    add_column(conn, "models", "tools", "INTEGER NOT NULL DEFAULT 0");
    add_column(conn, "models", "reasoning", "INTEGER NOT NULL DEFAULT 0");
    add_column(conn, "models", "context_tokens", "INTEGER");
    add_column(conn, "models", "max_output_tokens", "INTEGER");
    add_column(conn, "models", "price_input", "REAL");
    add_column(conn, "models", "price_output", "REAL");
    add_column(conn, "models", "price_cache_read", "REAL");
    add_column(conn, "models", "category", "TEXT");
    if needs_capability_backfill {
        let _ = conn.execute(
            "UPDATE models SET vision = 1, tools = 1, reasoning = 1 WHERE kind = 'chat'",
            [],
        );
    }
    // Per-model settings that used to live as a bare `vision` flag. The
    // modalities are the source of truth now; `vision` stays as the derived
    // image-input flag so older code paths keep working.
    let needs_modality_backfill = !has_column(conn, "models", "input_modalities");
    add_column(conn, "models", "display_name", "TEXT");
    add_column(conn, "models", "input_modalities", "TEXT");
    add_column(conn, "models", "output_modalities", "TEXT");
    add_column(conn, "models", "tools_json", "TEXT");
    add_column(conn, "models", "user_edited", "INTEGER NOT NULL DEFAULT 0");
    if needs_modality_backfill {
        let _ = conn.execute(
            "UPDATE models SET input_modalities =
                CASE WHEN vision = 1 THEN 'text,image' ELSE 'text' END",
            [],
        );
        let _ = conn.execute(
            "UPDATE models SET output_modalities =
                CASE WHEN category = 'image' THEN 'image,text' ELSE 'text' END",
            [],
        );
    }
    let _ = reclassify_models(conn);
    migrate_message_tree(conn);
    migrate_messages_fts(conn);
    migrate_user_message_steps(conn);
    // Older builds stored a single knowledge base id on the conversation row.
    // Seed the join table once; after that the legacy column mirrors the first
    // selected base so exports and presets keep working.
    let _ = conn.execute(
        "INSERT OR IGNORE INTO conversation_knowledge_bases (conversation_id, base_id)
         SELECT c.id, c.knowledge_base_id
         FROM conversations c
         JOIN knowledge_bases b ON b.id = c.knowledge_base_id
         WHERE c.knowledge_base_id IS NOT NULL AND c.knowledge_base_id != ''",
        [],
    );

    seed(conn)?;
    migrate_default_assistant(conn);
    Ok(())
}

/// The OpenCode-Variant path used to write its in-flight tool steps onto the
/// user message row. User messages never render steps, so clear the leftovers.
fn migrate_user_message_steps(conn: &Connection) {
    const KEY: &str = "migration.user_message_steps_v1";
    if get_setting(conn, KEY).is_some() {
        return;
    }
    let _ = conn.execute(
        "UPDATE messages SET steps_json = '[]' WHERE role = 'user' AND steps_json != '[]'",
        [],
    );
    let _ = set_setting(conn, KEY, "1");
}

/// Fill the external-content FTS index from messages that existed before FTS
/// support was added. Runs once per database.
fn migrate_messages_fts(conn: &Connection) {
    const KEY: &str = "migration.messages_fts_v1";
    if get_setting(conn, KEY).is_some() {
        return;
    }
    let _ = conn.execute("INSERT INTO messages_fts(messages_fts) VALUES('rebuild')", []);
    let _ = set_setting(conn, KEY, "1");
}

/// Mark the oldest assistant row as the default preset. The seed inserts a row
/// on a fresh database, so this runs after `seed`.
fn migrate_default_assistant(conn: &Connection) {
    const KEY: &str = "migration.assistant_default_v1";
    if get_setting(conn, KEY).is_some() {
        return;
    }
    let _ = conn.execute(
        "UPDATE assistants SET is_default = 1
         WHERE id = (SELECT id FROM assistants ORDER BY created_at ASC LIMIT 1)",
        [],
    );
    let _ = conn.execute(
        "UPDATE assistants SET updated_at = created_at WHERE updated_at IS NULL",
        [],
    );
    let _ = set_setting(conn, KEY, "1");
}

/// Convert the flat message history of earlier builds into a parent-linked tree
/// and remember the active leaf of every conversation. Runs once per database.
fn migrate_message_tree(conn: &Connection) {
    const KEY: &str = "migration.message_tree_v1";
    if get_setting(conn, KEY).is_some() {
        return;
    }

    let conversations: Vec<(String, Option<i64>)> = {
        let Ok(mut stmt) = conn.prepare("SELECT id, summary_upto FROM conversations") else {
            return;
        };
        let Ok(rows) = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))) else {
            return;
        };
        rows.filter_map(|r| r.ok()).collect()
    };

    for (conversation_id, summary_upto) in conversations {
        let messages: Vec<(String, Option<String>, i64)> = {
            let Ok(mut stmt) = conn.prepare(
                "SELECT id, parent_id, created_at FROM messages
                 WHERE conversation_id = ?1 ORDER BY created_at ASC, rowid ASC",
            ) else {
                continue;
            };
            let Ok(rows) = stmt.query_map(params![conversation_id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            }) else {
                continue;
            };
            rows.filter_map(|r| r.ok()).collect()
        };

        let mut previous: Option<String> = None;
        let mut last_id: Option<String> = None;
        let mut upto_id: Option<String> = None;
        for (id, parent_id, created_at) in messages {
            if parent_id.is_none() {
                if let Some(parent) = previous.as_ref() {
                    let _ = conn.execute(
                        "UPDATE messages SET parent_id = ?1 WHERE id = ?2",
                        params![parent, id],
                    );
                }
            }
            if summary_upto.is_some_and(|cutoff| created_at <= cutoff) {
                upto_id = Some(id.clone());
            }
            previous = Some(id.clone());
            last_id = Some(id);
        }

        let _ = conn.execute(
            "UPDATE conversations
             SET active_leaf_id = COALESCE(active_leaf_id, ?1),
                 summary_upto_id = COALESCE(summary_upto_id, ?2)
             WHERE id = ?3",
            params![last_id, upto_id, conversation_id],
        );
    }

    let _ = set_setting(conn, KEY, "1");
}

pub fn classify_model(id: &str) -> &'static str {    let l = id.to_lowercase();

    const IMAGE_HINTS: &[&str] = &[
        "gpt-image",
        "dall-e",
        "flux",
        "seedream",
        "imagen",
        "recraft",
        "qwen-image",
        "mai-image",
        "riverflow",
        "ideogram",
        "stable-diffusion",
        "sdxl",
        "midjourney",
        "nano-banana",
        "hy-image",
        "krea",
        "-image",
        "image-",
    ];
    const OTHER_HINTS: &[&str] = &[
        "tts",
        "transcribe",
        "whisper",
        "stt",
        "embed",
        "rerank",
        "veo",
        "kling",
        "seedance",
        "sora",
        "music",
        "decider",
        "decision",
        "decide",
        "classify",
        "extract",
        "summarize",
        "moderation",
        "hy-world",
    ];

    // Non-image modalities win first: an embedding or video model may contain
    // words like "image" or "flux" in its id.
    if OTHER_HINTS.iter().any(|k| l.contains(k)) {
        "other"
    } else if IMAGE_HINTS.iter().any(|k| l.contains(k)) || l.ends_with("-edit") {
        "image"
    } else {
        "chat"
    }
}

pub fn classify_category(id: &str) -> &'static str {
    let lower = id.to_lowercase();
    const TTS_HINTS: &[&str] = &["tts", "text-to-speech", "audio-speech", "suno"];
    const STT_HINTS: &[&str] = &["whisper", "transcribe", "speech-to-text", "stt"];
    const VIDEO_HINTS: &[&str] = &[
        "veo", "sora", "kling", "seedance", "runway", "video", "pika",
    ];
    const DECISION_HINTS: &[&str] = &[
        "decide", "decider", "decision", "classify", "moderation", "rerank",
    ];

    if TTS_HINTS.iter().any(|hint| lower.contains(hint)) {
        "tts"
    } else if STT_HINTS.iter().any(|hint| lower.contains(hint)) {
        "stt"
    } else if lower.contains("embed") {
        "embedding"
    } else if VIDEO_HINTS.iter().any(|hint| lower.contains(hint)) {
        "video"
    } else if DECISION_HINTS.iter().any(|hint| lower.contains(hint)) {
        "decision"
    } else {
        match classify_model(id) {
            "image" => "image",
            "chat" => "chat",
            _ => "other",
        }
    }
}

fn reclassify_models(conn: &Connection) -> rusqlite::Result<()> {
    let rows: Vec<(String, String, String, Option<String>)> = {
        let mut stmt = conn.prepare("SELECT id, model_id, kind, category FROM models")?;
        let mapped = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<String>>(3)?,
            ))
        })?;
        mapped.collect::<rusqlite::Result<Vec<_>>>()?
    };

    for (id, model_id, kind, category) in rows {
        // Catalog-derived categories are authoritative; only classify models
        // that never passed through the catalog.
        if category.as_deref().is_some_and(|value| !value.trim().is_empty()) {
            continue;
        }
        let next = classify_model(&model_id);
        if next != kind {
            conn.execute(
                "UPDATE models SET kind = ?1 WHERE id = ?2",
                params![next, id],
            )?;
        }
    }
    Ok(())
}

/// Earlier alpha builds used UNIQUE(provider_id, model_id, kind), which allowed
/// the same model to be stored twice with different kinds. Recreate the table
/// with a single unique row per model so re-fetching can update its kind.
fn migrate_models_unique(conn: &Connection) {
    let sql: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='models'",
            [],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();

    let Some(sql) = sql else { return };
    if !sql.contains("model_id, kind") {
        return;
    }

    let _ = conn.execute_batch(
        r#"
        ALTER TABLE models RENAME TO models_old;
        CREATE TABLE models (
            id          TEXT PRIMARY KEY,
            provider_id TEXT NOT NULL,
            model_id    TEXT NOT NULL,
            kind        TEXT NOT NULL DEFAULT 'chat',
            enabled     INTEGER NOT NULL DEFAULT 1,
            vision      INTEGER NOT NULL DEFAULT 0,
            tools       INTEGER NOT NULL DEFAULT 0,
            reasoning   INTEGER NOT NULL DEFAULT 0,
            context_tokens     INTEGER,
            max_output_tokens  INTEGER,
            price_input        REAL,
            price_output       REAL,
            price_cache_read   REAL,
            category           TEXT,
            created_at  INTEGER NOT NULL,
            UNIQUE(provider_id, model_id)
        );
        INSERT OR IGNORE INTO models (id, provider_id, model_id, kind, enabled, created_at)
            SELECT id, provider_id, model_id, kind, enabled, created_at FROM models_old
            ORDER BY CASE kind WHEN 'image' THEN 0 WHEN 'chat' THEN 1 ELSE 2 END;
        DROP TABLE models_old;
        "#,
    );
}

fn add_column(conn: &Connection, table: &str, column: &str, decl: &str) {
    let sql = format!("ALTER TABLE {table} ADD COLUMN {column} {decl}");
    let _ = conn.execute(&sql, []);
}

fn has_column(conn: &Connection, table: &str, column: &str) -> bool {
    let Ok(mut stmt) = conn.prepare(&format!("PRAGMA table_info({table})")) else {
        return false;
    };
    let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(1)) else {
        return false;
    };
    rows.filter_map(|r| r.ok()).any(|name| name == column)
}

fn seed(conn: &Connection) -> rusqlite::Result<()> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM assistants", [], |r| r.get(0))?;
    if count == 0 {
        conn.execute(
            "INSERT INTO assistants (id, name, avatar, system_prompt, params_json, created_at)
             VALUES (?1, ?2, ?3, ?4, '{}', ?5)",
            params![
                uuid::Uuid::new_v4().to_string(),
                "Assistant",
                "✦",
                "You are a helpful, concise assistant.",
                now()
            ],
        )?;
    }
    Ok(())
}

pub fn now() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub base_url: String,
    pub enabled: bool,
    pub has_key: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub provider_id: String,
    pub model_id: String,
    pub kind: String,
    pub enabled: bool,
    pub vision: bool,
    pub tools: bool,
    pub reasoning: bool,
    pub context_tokens: Option<i64>,
    pub max_output_tokens: Option<i64>,
    pub price_input: Option<f64>,
    pub price_output: Option<f64>,
    pub price_cache_read: Option<f64>,
    pub category: Option<String>,
    pub created_at: i64,
    pub display_name: Option<String>,
    pub input_modalities: String,
    pub output_modalities: String,
    pub tools_json: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub name: String,
    pub mime: String,
    pub kind: String,
    pub data: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pages: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chars: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub assistant_id: Option<String>,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
    pub tools_enabled: bool,
    pub mode: String,
    pub summary: Option<String>,
    pub summary_upto: Option<i64>,
    pub summary_upto_id: Option<String>,
    pub summary_file: Option<String>,
    pub custom_prompt: Option<String>,
    pub active_leaf_id: Option<String>,
    pub tool_state: Option<String>,
    /// Legacy single-base column, kept in sync with the first selected base.
    pub knowledge_base_id: Option<String>,
    /// All knowledge bases attached to this conversation.
    pub knowledge_base_ids: Vec<String>,
    pub pinned: bool,
    pub folder_id: Option<String>,
    pub tags: Vec<String>,
    pub temperature: Option<f64>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Compact line diff attached to a file-editing tool step. `lines` stores at
/// most 200 unified lines; the counters are always the real totals.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiffStat {
    pub added: usize,
    pub removed: usize,
    pub lines: Vec<String>,
}

/// One tool call inside an assistant turn, persisted with the message so the
/// chat can render the step summary and diff cards after a reload.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct MessageStep {
    /// Always "tool" for now; reserved for future step kinds.
    #[serde(default)]
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub args: String,
    #[serde(default)]
    pub output: String,
    #[serde(default)]
    pub denied: bool,
    #[serde(default)]
    pub duration_ms: Option<i64>,
    #[serde(default)]
    pub diff: Option<DiffStat>,
    #[serde(default = "default_step_status")]
    pub status: String,
}

fn default_step_status() -> String {
    "completed".to_string()
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub conversation_id: String,
    pub parent_id: Option<String>,
    pub role: String,
    pub content: String,
    pub thinking: Option<String>,
    pub attachments: Vec<Attachment>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    /// Total wall-clock time of the request in milliseconds.
    pub duration_ms: Option<i64>,
    /// Time to the first generated token in milliseconds.
    pub ttft_ms: Option<i64>,
    /// Model that produced this assistant message (None for user messages).
    pub model: Option<String>,
    /// Provider that produced this assistant message.
    pub provider_id: Option<String>,
    /// Tool calls made during this assistant turn, in order.
    #[serde(default)]
    pub steps: Vec<MessageStep>,
    /// Time spent generating reasoning before the first visible token.
    pub reasoning_ms: Option<i64>,
    pub created_at: i64,
    /// Number of alternatives sharing this message's parent (computed, not stored).
    pub branch_count: usize,
    /// Zero-based position of this message among its alternatives (computed).
    pub branch_index: usize,
}

pub fn list_providers(conn: &Connection) -> rusqlite::Result<Vec<Provider>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, kind, base_url, enabled FROM providers ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Provider {
            id: r.get(0)?,
            name: r.get(1)?,
            kind: r.get(2)?,
            base_url: r.get(3)?,
            enabled: r.get::<_, i64>(4)? != 0,
            has_key: false,
        })
    })?;
    rows.collect()
}

pub fn get_provider(conn: &Connection, id: &str) -> rusqlite::Result<Option<Provider>> {
    conn.query_row(
        "SELECT id, name, kind, base_url, enabled FROM providers WHERE id = ?1",
        params![id],
        |r| {
            Ok(Provider {
                id: r.get(0)?,
                name: r.get(1)?,
                kind: r.get(2)?,
                base_url: r.get(3)?,
                enabled: r.get::<_, i64>(4)? != 0,
                has_key: false,
            })
        },
    )
    .optional()
}

pub fn get_model(conn: &Connection, id: &str) -> rusqlite::Result<Option<Model>> {
    let mut stmt = conn.prepare(
        "SELECT id, provider_id, model_id, kind, enabled, vision, tools, reasoning,
                context_tokens, max_output_tokens, price_input, price_output,
                price_cache_read, category, created_at,
                display_name, COALESCE(input_modalities, 'text'),
                COALESCE(output_modalities, 'text'), tools_json
         FROM models WHERE id = ?1",
    )?;
    let mut rows = stmt.query(params![id])?;
    let Some(r) = rows.next()? else {
        return Ok(None);
    };
    Ok(Some(Model {
        id: r.get(0)?,
        provider_id: r.get(1)?,
        model_id: r.get(2)?,
        kind: r.get(3)?,
        enabled: r.get::<_, i64>(4)? != 0,
        vision: r.get::<_, i64>(5)? != 0,
        tools: r.get::<_, i64>(6)? != 0,
        reasoning: r.get::<_, i64>(7)? != 0,
        context_tokens: r.get(8)?,
        max_output_tokens: r.get(9)?,
        price_input: r.get(10)?,
        price_output: r.get(11)?,
        price_cache_read: r.get(12)?,
        category: r.get(13)?,
        created_at: r.get(14)?,
        display_name: r.get(15)?,
        input_modalities: r.get(16)?,
        output_modalities: r.get(17)?,
        tools_json: r.get(18)?,
    }))
}

pub fn list_models(
    conn: &Connection,
    provider_id: Option<&str>,
    kind: Option<&str>,
) -> rusqlite::Result<Vec<Model>> {
    let mut stmt = conn.prepare(
        "SELECT id, provider_id, model_id, kind, enabled, vision, tools, reasoning,
                context_tokens, max_output_tokens, price_input, price_output,
                price_cache_read, category, created_at,
                display_name, COALESCE(input_modalities, 'text'),
                COALESCE(output_modalities, 'text'), tools_json
         FROM models
         WHERE (:provider IS NULL OR provider_id = :provider)
           AND (:kind IS NULL OR kind = :kind)
         ORDER BY kind ASC, model_id ASC",
    )?;
    let rows = stmt.query_map(
        rusqlite::named_params! {
            ":provider": provider_id,
            ":kind": kind,
        },
        |r| {
            Ok(Model {
                id: r.get(0)?,
                provider_id: r.get(1)?,
                model_id: r.get(2)?,
                kind: r.get(3)?,
                enabled: r.get::<_, i64>(4)? != 0,
                vision: r.get::<_, i64>(5)? != 0,
                tools: r.get::<_, i64>(6)? != 0,
                reasoning: r.get::<_, i64>(7)? != 0,
                context_tokens: r.get(8)?,
                max_output_tokens: r.get(9)?,
                price_input: r.get(10)?,
                price_output: r.get(11)?,
                price_cache_read: r.get(12)?,
                category: r.get(13)?,
                created_at: r.get(14)?,
                display_name: r.get(15)?,
                input_modalities: r.get(16)?,
                output_modalities: r.get(17)?,
                tools_json: r.get(18)?,
            })
        },
    )?;
    rows.collect()
}

pub fn upsert_model(
    conn: &Connection,
    provider_id: &str,
    model_id: &str,
    kind: &str,
) -> rusqlite::Result<()> {
    let caps = if kind == "chat" { 1 } else { 0 };
    let category = classify_category(model_id);
    conn.execute(
        "INSERT INTO models
            (id, provider_id, model_id, kind, enabled, vision, tools, reasoning, category, created_at)
         VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5, ?5, ?6, ?7)
         ON CONFLICT(provider_id, model_id) DO UPDATE SET
            -- Keep the kind the user may have set by hand; only fill the
            -- category when the catalog provides one and it is still empty.
            category = COALESCE(category, excluded.category)",
        params![
            uuid::Uuid::new_v4().to_string(),
            provider_id,
            model_id,
            kind,
            caps,
            category,
            now()
        ],
    )?;
    Ok(())
}

const CONVERSATION_COLUMNS: &str = "id, title, assistant_id, provider_id, model, reasoning_effort,
    tools_enabled, mode, summary, summary_upto, summary_upto_id, summary_file, custom_prompt,
    active_leaf_id, tool_state_json, knowledge_base_id, pinned, folder_id, tags_json, temperature,
    created_at, updated_at";

fn conversation_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Conversation> {
    let tags_json: String = r.get(18)?;
    let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
    Ok(Conversation {
        id: r.get(0)?,
        title: r.get(1)?,
        assistant_id: r.get(2)?,
        provider_id: r.get(3)?,
        model: r.get(4)?,
        reasoning_effort: r.get(5)?,
        tools_enabled: r.get::<_, i64>(6)? != 0,
        mode: r.get(7)?,
        summary: r.get(8)?,
        summary_upto: r.get(9)?,
        summary_upto_id: r.get(10)?,
        summary_file: r.get(11)?,
        custom_prompt: r.get(12)?,
        active_leaf_id: r.get(13)?,
        tool_state: r.get(14)?,
        knowledge_base_id: r.get(15)?,
        knowledge_base_ids: Vec::new(),
        pinned: r.get::<_, i64>(16)? != 0,
        folder_id: r.get(17)?,
        tags,
        temperature: r.get(19)?,
        created_at: r.get(20)?,
        updated_at: r.get(21)?,
    })
}

pub fn conversation_knowledge_ids(
    conn: &Connection,
    conversation_id: &str,
) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT base_id FROM conversation_knowledge_bases
         WHERE conversation_id = ?1 ORDER BY rowid ASC",
    )?;
    let rows = stmt.query_map(params![conversation_id], |row| row.get(0))?;
    rows.collect()
}

fn fill_conversation_knowledge(
    conn: &Connection,
    mut conversation: Conversation,
) -> rusqlite::Result<Conversation> {
    conversation.knowledge_base_ids =
        conversation_knowledge_ids(conn, &conversation.id)?;
    if conversation.knowledge_base_id.is_none() {
        conversation.knowledge_base_id = conversation.knowledge_base_ids.first().cloned();
    }
    Ok(conversation)
}

/// Replace the selected knowledge bases for a conversation. Missing or empty
/// ids are ignored; returns the ids that were actually attached.
pub fn set_conversation_knowledge_bases(
    conn: &Connection,
    conversation_id: &str,
    base_ids: &[String],
) -> rusqlite::Result<Vec<String>> {
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM conversation_knowledge_bases WHERE conversation_id = ?1",
        params![conversation_id],
    )?;
    for base_id in base_ids {
        let trimmed = base_id.trim();
        if trimmed.is_empty() {
            continue;
        }
        tx.execute(
            "INSERT OR IGNORE INTO conversation_knowledge_bases (conversation_id, base_id)
             SELECT ?1, id FROM knowledge_bases WHERE id = ?2",
            params![conversation_id, trimmed],
        )?;
    }
    let saved: Vec<String> = {
        let mut stmt = tx.prepare(
            "SELECT base_id FROM conversation_knowledge_bases
             WHERE conversation_id = ?1 ORDER BY rowid ASC",
        )?;
        let rows = stmt.query_map(params![conversation_id], |row| row.get(0))?;
        rows.collect::<rusqlite::Result<Vec<String>>>()?
    };
    tx.execute(
        "UPDATE conversations SET knowledge_base_id = ?1, updated_at = ?2 WHERE id = ?3",
        params![saved.first(), now(), conversation_id],
    )?;
    tx.commit()?;
    Ok(saved)
}

pub fn list_conversations(conn: &Connection) -> rusqlite::Result<Vec<Conversation>> {
    let sql = format!(
        "SELECT {CONVERSATION_COLUMNS} FROM conversations
         ORDER BY pinned DESC, updated_at DESC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], conversation_from_row)?;
    let mut conversations = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);
    for conversation in &mut conversations {
        conversation.knowledge_base_ids =
            conversation_knowledge_ids(conn, &conversation.id)?;
        if conversation.knowledge_base_id.is_none() {
            conversation.knowledge_base_id = conversation.knowledge_base_ids.first().cloned();
        }
    }
    Ok(conversations)
}

pub fn get_conversation(conn: &Connection, id: &str) -> rusqlite::Result<Option<Conversation>> {
    let sql = format!("SELECT {CONVERSATION_COLUMNS} FROM conversations WHERE id = ?1");
    let conversation = conn
        .query_row(&sql, params![id], conversation_from_row)
        .optional()?;
    match conversation {
        Some(conversation) => fill_conversation_knowledge(conn, conversation).map(Some),
        None => Ok(None),
    }
}

pub fn list_messages(conn: &Connection, conversation_id: &str) -> rusqlite::Result<Vec<Message>> {
    let mut stmt = conn.prepare(
        "SELECT id, conversation_id, parent_id, role, content, thinking, attachments_json,
                input_tokens, output_tokens, duration_ms, ttft_ms, model, provider_id,
                steps_json, reasoning_ms, created_at
         FROM messages WHERE conversation_id = ?1 ORDER BY created_at ASC, rowid ASC",
    )?;
    let rows = stmt.query_map(params![conversation_id], |r| {
        let raw: String = r.get(6)?;
        let attachments: Vec<Attachment> = serde_json::from_str(&raw).unwrap_or_default();
        let raw_steps: Option<String> = r.get(13)?;
        let steps: Vec<MessageStep> = raw_steps
            .as_deref()
            .and_then(|value| serde_json::from_str(value).ok())
            .unwrap_or_default();
        Ok(Message {
            id: r.get(0)?,
            conversation_id: r.get(1)?,
            parent_id: r.get(2)?,
            role: r.get(3)?,
            content: r.get(4)?,
            thinking: r.get(5)?,
            attachments,
            input_tokens: r.get(7)?,
            output_tokens: r.get(8)?,
            duration_ms: r.get(9)?,
            ttft_ms: r.get(10)?,
            model: r.get(11)?,
            provider_id: r.get(12)?,
            steps,
            reasoning_ms: r.get(14)?,
            created_at: r.get(15)?,
            branch_count: 1,
            branch_index: 0,
        })
    })?;
    rows.collect()
}

/// Return the messages on the active branch, from the root to the active leaf.
pub fn list_message_path(
    conn: &Connection,
    conversation_id: &str,
) -> rusqlite::Result<Vec<Message>> {
    let messages = list_messages(conn, conversation_id)?;
    if messages.is_empty() {
        return Ok(Vec::new());
    }

    let conversation = get_conversation(conn, conversation_id)?;
    let leaf = conversation
        .and_then(|c| c.active_leaf_id)
        .or_else(|| messages.last().map(|m| m.id.clone()));

    let active_leaf = match leaf {
        Some(id) if messages.iter().any(|m| m.id == id) => Some(id),
        _ => messages.last().map(|m| m.id.clone()),
    };

    let mut chain: Vec<Message> = Vec::new();
    let mut current = active_leaf;
    // Guard against a corrupt tree: a parent cycle must not spin forever while
    // the global connection mutex is held.
    let mut visited: std::collections::HashSet<String> = std::collections::HashSet::new();
    while let Some(id) = current {
        if !visited.insert(id.clone()) {
            break;
        }
        let Some(message) = messages.iter().find(|m| m.id == id) else {
            break;
        };
        current = message.parent_id.clone();
        chain.push(message.clone());
    }
    chain.reverse();

    for message in chain.iter_mut() {
        let siblings: Vec<&Message> = messages
            .iter()
            .filter(|m| m.parent_id == message.parent_id && m.role == message.role)
            .collect();
        message.branch_count = siblings.len();
        message.branch_index = siblings
            .iter()
            .position(|m| m.id == message.id)
            .unwrap_or(0);
    }

    Ok(chain)
}

/// Follow the newest child chain down to the deepest leaf of a branch.
fn deepest_leaf(conn: &Connection, message_id: &str) -> rusqlite::Result<Option<String>> {
    let mut current = message_id.to_string();
    let mut visited: std::collections::HashSet<String> = std::collections::HashSet::new();
    loop {
        if !visited.insert(current.clone()) {
            // Corrupt tree with a parent cycle: stop at the last known node.
            return Ok(Some(current));
        }
        let next: Option<String> = conn
            .query_row(
                "SELECT id FROM messages WHERE parent_id = ?1
                 ORDER BY created_at DESC, rowid DESC LIMIT 1",
                params![current],
                |r| r.get(0),
            )
            .optional()?;
        match next {
            Some(id) => current = id,
            None => return Ok(Some(current)),
        }
    }
}

pub fn switch_branch(
    conn: &Connection,
    conversation_id: &str,
    message_id: &str,
    direction: i32,
) -> rusqlite::Result<Vec<Message>> {
    let messages = list_messages(conn, conversation_id)?;
    let Some(current) = messages.iter().find(|m| m.id == message_id) else {
        return list_message_path(conn, conversation_id);
    };

    let mut siblings: Vec<&Message> = messages
        .iter()
        .filter(|m| m.parent_id == current.parent_id && m.role == current.role)
        .collect();
    // Sort exactly like `list_messages` (created_at, rowid) so "next branch"
    // matches the branch index that the UI computed for the same siblings.
    let order: std::collections::HashMap<&str, usize> = messages
        .iter()
        .enumerate()
        .map(|(index, message)| (message.id.as_str(), index))
        .collect();
    siblings.sort_by_key(|m| {
        (
            m.created_at,
            order.get(m.id.as_str()).copied().unwrap_or(usize::MAX),
        )
    });
    if siblings.len() < 2 {
        return list_message_path(conn, conversation_id);
    }

    let index = siblings
        .iter()
        .position(|m| m.id == message_id)
        .unwrap_or(0);
    let len = siblings.len() as i32;
    let target = ((index as i32 + direction) % len + len) % len;
    let chosen = siblings[target as usize];

    let leaf = deepest_leaf(conn, &chosen.id)?.unwrap_or_else(|| chosen.id.clone());
    conn.execute(
        "UPDATE conversations SET active_leaf_id = ?1, updated_at = ?2 WHERE id = ?3",
        params![leaf, now(), conversation_id],
    )?;

    list_message_path(conn, conversation_id)
}

pub fn set_active_leaf(
    conn: &Connection,
    conversation_id: &str,
    message_id: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE conversations SET active_leaf_id = ?1 WHERE id = ?2",
        params![message_id, conversation_id],
    )?;
    Ok(())
}

/// Copy the ancestor path of `message_id` into a new conversation and return it.
/// The edited message itself is not copied: the client sends it afterwards.
pub fn fork_conversation(
    conn: &Connection,
    conversation_id: &str,
    message_id: &str,
) -> rusqlite::Result<Conversation> {
    let source = get_conversation(conn, conversation_id)?
        .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    let messages = list_messages(conn, conversation_id)?;
    let target = messages
        .iter()
        .find(|m| m.id == message_id)
        .ok_or(rusqlite::Error::QueryReturnedNoRows)?;

    let mut chain: Vec<&Message> = Vec::new();
    let mut current = target.parent_id.clone();
    while let Some(id) = current {
        let Some(message) = messages.iter().find(|m| m.id == id) else {
            break;
        };
        current = message.parent_id.clone();
        chain.push(message);
    }
    chain.reverse();

    let new_id = uuid::Uuid::new_v4().to_string();
    let created = now();
    conn.execute(
        "INSERT INTO conversations
            (id, title, provider_id, model, reasoning_effort, tools_enabled, mode,
             custom_prompt, pinned, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?9)",
        params![
            new_id,
            format!("{} (fork)", source.title),
            source.provider_id,
            source.model,
            source.reasoning_effort,
            source.tools_enabled as i64,
            source.mode,
            source.custom_prompt,
            created
        ],
    )?;

    let mut parent: Option<String> = None;
    for (index, message) in chain.iter().enumerate() {
        let id = uuid::Uuid::new_v4().to_string();
        let attachments_json =
            serde_json::to_string(&message.attachments).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "INSERT INTO messages
                (id, conversation_id, parent_id, role, content, thinking, attachments_json,
                 input_tokens, output_tokens, duration_ms, ttft_ms, model, provider_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                id,
                new_id,
                parent,
                message.role,
                message.content,
                message.thinking,
                attachments_json,
                message.input_tokens,
                message.output_tokens,
                message.duration_ms,
                message.ttft_ms,
                message.model,
                message.provider_id,
                created + index as i64
            ],
        )?;
        parent = Some(id);
    }

    conn.execute(
        "UPDATE conversations SET active_leaf_id = ?1 WHERE id = ?2",
        params![parent, new_id],
    )?;

    get_conversation(conn, &new_id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

pub fn insert_message(
    conn: &Connection,
    conversation_id: &str,
    parent_id: Option<&str>,
    role: &str,
    content: &str,
    thinking: Option<&str>,
    attachments: &[Attachment],
    input_tokens: Option<i64>,
    output_tokens: Option<i64>,
    duration_ms: Option<i64>,
    ttft_ms: Option<i64>,
    model: Option<&str>,
    provider_id: Option<&str>,
) -> rusqlite::Result<Message> {
    insert_message_full(
        conn,
        conversation_id,
        parent_id,
        role,
        content,
        thinking,
        attachments,
        input_tokens,
        output_tokens,
        duration_ms,
        ttft_ms,
        model,
        provider_id,
        &[],
        None,
    )
}

/// Insert a message together with the agent steps and reasoning duration that
/// belong to an assistant turn. Older call sites use `insert_message`.
#[allow(clippy::too_many_arguments)]
pub fn insert_message_full(
    conn: &Connection,
    conversation_id: &str,
    parent_id: Option<&str>,
    role: &str,
    content: &str,
    thinking: Option<&str>,
    attachments: &[Attachment],
    input_tokens: Option<i64>,
    output_tokens: Option<i64>,
    duration_ms: Option<i64>,
    ttft_ms: Option<i64>,
    model: Option<&str>,
    provider_id: Option<&str>,
    steps: &[MessageStep],
    reasoning_ms: Option<i64>,
) -> rusqlite::Result<Message> {
    let attachments_json = serde_json::to_string(attachments).unwrap_or_else(|_| "[]".to_string());
    let steps_json =
        serde_json::to_string(steps).unwrap_or_else(|_| "[]".to_string());
    let msg = Message {
        id: uuid::Uuid::new_v4().to_string(),
        conversation_id: conversation_id.to_string(),
        parent_id: parent_id.map(|s| s.to_string()),
        role: role.to_string(),
        content: content.to_string(),
        thinking: thinking.map(|s| s.to_string()),
        attachments: attachments.to_vec(),
        input_tokens,
        output_tokens,
        duration_ms,
        ttft_ms,
        model: model.map(|s| s.to_string()),
        provider_id: provider_id.map(|s| s.to_string()),
        steps: steps.to_vec(),
        reasoning_ms,
        created_at: now(),
        branch_count: 1,
        branch_index: 0,
    };
    conn.execute(
        "INSERT INTO messages
            (id, conversation_id, parent_id, role, content, thinking, attachments_json,
             input_tokens, output_tokens, duration_ms, ttft_ms, model, provider_id,
             steps_json, reasoning_ms, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        params![
            msg.id,
            msg.conversation_id,
            msg.parent_id,
            msg.role,
            msg.content,
            msg.thinking,
            attachments_json,
            msg.input_tokens,
            msg.output_tokens,
            msg.duration_ms,
            msg.ttft_ms,
            msg.model,
            msg.provider_id,
            steps_json,
            msg.reasoning_ms,
            msg.created_at
        ],
    )?;
    Ok(msg)
}

pub fn touch_conversation(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
        params![now(), id],
    )?;
    Ok(())
}

pub fn get_conversation_tool_state(conn: &Connection, id: &str) -> Option<String> {
    conn.query_row(
        "SELECT tool_state_json FROM conversations WHERE id = ?1",
        params![id],
        |r| r.get::<_, Option<String>>(0),
    )
    .optional()
    .ok()
    .flatten()
    .flatten()
}

pub fn set_conversation_tool_state(
    conn: &Connection,
    id: &str,
    value: Option<&str>,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE conversations SET tool_state_json = ?1, updated_at = ?2 WHERE id = ?3",
        params![value, now(), id],
    )?;
    Ok(())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub position: i64,
    pub created_at: i64,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FolderInput {
    pub id: Option<String>,
    pub name: String,
    pub color: Option<String>,
    pub position: Option<i64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AssistantPreset {
    pub id: String,
    pub name: String,
    pub description: String,
    pub avatar: Option<String>,
    pub system_prompt: String,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub temperature: Option<f64>,
    pub reasoning_effort: Option<String>,
    pub tools_json: Option<String>,
    pub knowledge_base_id: Option<String>,
    pub is_default: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AssistantInput {
    pub id: Option<String>,
    pub name: String,
    pub description: String,
    pub avatar: Option<String>,
    pub system_prompt: String,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub temperature: Option<f64>,
    pub reasoning_effort: Option<String>,
    pub tools_json: Option<String>,
    pub knowledge_base_id: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PromptTemplate {
    pub id: String,
    pub title: String,
    pub body: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PromptTemplateInput {
    pub id: Option<String>,
    pub title: String,
    pub body: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MessageSearchHit {
    pub message_id: String,
    pub conversation_id: String,
    pub conversation_title: String,
    pub role: String,
    pub model: Option<String>,
    pub snippet: String,
    pub created_at: i64,
}

pub fn list_folders(conn: &Connection) -> rusqlite::Result<Vec<Folder>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, color, position, created_at FROM folders
         ORDER BY position ASC, created_at ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Folder {
            id: r.get(0)?,
            name: r.get(1)?,
            color: r.get(2)?,
            position: r.get(3)?,
            created_at: r.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn save_folder(conn: &Connection, input: &FolderInput) -> rusqlite::Result<Folder> {
    let id = input
        .id
        .clone()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let existing = conn
        .query_row(
            "SELECT created_at FROM folders WHERE id = ?1",
            params![id],
            |r| r.get::<_, i64>(0),
        )
        .optional()?;
    let created_at = existing.unwrap_or_else(now);
    let position = input.position.unwrap_or(created_at);
    conn.execute(
        "INSERT INTO folders (id, name, color, position, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             color = excluded.color,
             position = CASE WHEN ?6 THEN excluded.position ELSE folders.position END",
        params![
            id,
            input.name.trim(),
            input.color,
            position,
            created_at,
            input.position.is_some()
        ],
    )?;
    conn.query_row(
        "SELECT id, name, color, position, created_at FROM folders WHERE id = ?1",
        params![id],
        |r| {
            Ok(Folder {
                id: r.get(0)?,
                name: r.get(1)?,
                color: r.get(2)?,
                position: r.get(3)?,
                created_at: r.get(4)?,
            })
        },
    )
}

pub fn delete_folder(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE conversations SET folder_id = NULL WHERE folder_id = ?1", params![id])?;
    conn.execute("DELETE FROM folders WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn set_conversation_folder(
    conn: &Connection,
    id: &str,
    folder_id: Option<&str>,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE conversations SET folder_id = ?1, updated_at = ?2 WHERE id = ?3",
        params![folder_id, now(), id],
    )?;
    Ok(())
}

pub fn set_conversation_pinned(conn: &Connection, id: &str, pinned: bool) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE conversations SET pinned = ?1, updated_at = ?2 WHERE id = ?3",
        params![if pinned { 1 } else { 0 }, now(), id],
    )?;
    Ok(())
}

/// Detach the assistant preset without touching model, temperature, tools,
/// knowledge base or instructions. An empty selection in the UI calls this.
pub fn clear_conversation_assistant(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE conversations SET assistant_id = NULL, updated_at = ?1 WHERE id = ?2",
        params![now(), id],
    )?;
    Ok(())
}

/// Store the generation temperature. `None` means "use the provider default".
pub fn set_conversation_temperature(
    conn: &Connection,
    id: &str,
    temperature: Option<f64>,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE conversations SET temperature = ?1, updated_at = ?2 WHERE id = ?3",
        params![
            temperature.map(|value| (value.clamp(0.0, 2.0) * 10.0).round() / 10.0),
            now(),
            id
        ],
    )?;
    Ok(())
}

pub fn set_conversation_tags(
    conn: &Connection,
    id: &str,
    tags: &[String],
) -> rusqlite::Result<Vec<String>> {
    let cleaned: Vec<String> = tags
        .iter()
        .map(|tag| tag.trim().to_string())
        .filter(|tag| !tag.is_empty())
        .collect();
    let json = serde_json::to_string(&cleaned).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "UPDATE conversations SET tags_json = ?1, updated_at = ?2 WHERE id = ?3",
        params![json, now(), id],
    )?;
    Ok(cleaned)
}

pub fn list_assistants(conn: &Connection) -> rusqlite::Result<Vec<AssistantPreset>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, COALESCE(description, ''), avatar, system_prompt, provider_id,
                model, temperature, reasoning_effort, tools_json, knowledge_base_id,
                is_default, created_at, COALESCE(updated_at, created_at)
         FROM assistants
         ORDER BY is_default DESC, created_at ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(AssistantPreset {
            id: r.get(0)?,
            name: r.get(1)?,
            description: r.get(2)?,
            avatar: r.get(3)?,
            system_prompt: r.get(4)?,
            provider_id: r.get(5)?,
            model: r.get(6)?,
            temperature: r.get(7)?,
            reasoning_effort: r.get(8)?,
            tools_json: r.get(9)?,
            knowledge_base_id: r.get(10)?,
            is_default: r.get::<_, i64>(11)? != 0,
            created_at: r.get(12)?,
            updated_at: r.get(13)?,
        })
    })?;
    rows.collect()
}

pub fn get_assistant(
    conn: &Connection,
    id: &str,
) -> rusqlite::Result<Option<AssistantPreset>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, COALESCE(description, ''), avatar, system_prompt, provider_id,
                model, temperature, reasoning_effort, tools_json, knowledge_base_id,
                is_default, created_at, COALESCE(updated_at, created_at)
         FROM assistants WHERE id = ?1",
    )?;
    stmt.query_row(params![id], |r| {
        Ok(AssistantPreset {
            id: r.get(0)?,
            name: r.get(1)?,
            description: r.get(2)?,
            avatar: r.get(3)?,
            system_prompt: r.get(4)?,
            provider_id: r.get(5)?,
            model: r.get(6)?,
            temperature: r.get(7)?,
            reasoning_effort: r.get(8)?,
            tools_json: r.get(9)?,
            knowledge_base_id: r.get(10)?,
            is_default: r.get::<_, i64>(11)? != 0,
            created_at: r.get(12)?,
            updated_at: r.get(13)?,
        })
    })
    .optional()
}

pub fn save_assistant(
    conn: &Connection,
    input: &AssistantInput,
) -> rusqlite::Result<AssistantPreset> {
    let id = input
        .id
        .clone()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let created = conn
        .query_row(
            "SELECT created_at FROM assistants WHERE id = ?1",
            params![id],
            |r| r.get::<_, i64>(0),
        )
        .optional()?
        .unwrap_or_else(now);
    let temperature = input.temperature.map(|value| value.clamp(0.0, 2.0));
    conn.execute(
        "INSERT INTO assistants
            (id, name, description, avatar, system_prompt, provider_id, model, temperature,
             reasoning_effort, tools_json, knowledge_base_id, is_default, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, ?12, ?12)
         ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             description = excluded.description,
             avatar = excluded.avatar,
             system_prompt = excluded.system_prompt,
             provider_id = excluded.provider_id,
             model = excluded.model,
             temperature = excluded.temperature,
             reasoning_effort = excluded.reasoning_effort,
             tools_json = excluded.tools_json,
             knowledge_base_id = excluded.knowledge_base_id,
             updated_at = excluded.updated_at",
        params![
            id,
            input.name.trim(),
            input.description.trim(),
            input.avatar,
            input.system_prompt,
            input.provider_id,
            input.model,
            temperature,
            input.reasoning_effort,
            input.tools_json,
            input.knowledge_base_id,
            created
        ],
    )?;
    get_assistant(conn, &id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

pub fn delete_assistant(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    let is_default: Option<i64> = conn
        .query_row(
            "SELECT is_default FROM assistants WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    conn.execute("DELETE FROM assistants WHERE id = ?1", params![id])?;
    if is_default.unwrap_or(0) != 0 {
        let _ = conn.execute(
            "UPDATE assistants SET is_default = 1
             WHERE id = (SELECT id FROM assistants ORDER BY created_at ASC LIMIT 1)",
            [],
        );
    }
    conn.execute(
        "UPDATE conversations SET assistant_id = NULL WHERE assistant_id = ?1",
        params![id],
    )?;
    Ok(())
}

pub fn set_default_assistant(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE assistants SET is_default = 0", [])?;
    conn.execute(
        "UPDATE assistants SET is_default = 1, updated_at = ?1 WHERE id = ?2",
        params![now(), id],
    )?;
    Ok(())
}

/// System prompt attached to a specific preset, if any.
pub fn assistant_prompt(conn: &Connection, assistant_id: Option<&str>) -> Option<String> {
    let id = assistant_id?;
    conn.query_row(
        "SELECT system_prompt FROM assistants WHERE id = ?1",
        params![id],
        |r| r.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .filter(|prompt| !prompt.trim().is_empty())
}

/// System prompt of the default preset, falling back to the oldest assistant.
pub fn default_assistant_prompt(conn: &Connection) -> Option<String> {
    let query = |sql: &str| -> Option<String> {
        let mut stmt = conn.prepare(sql).ok()?;
        stmt.query_row([], |r| r.get::<_, String>(0))
            .optional()
            .ok()
            .flatten()
            .filter(|prompt| !prompt.trim().is_empty())
    };
    query(
        "SELECT system_prompt FROM assistants WHERE is_default = 1
         ORDER BY created_at ASC LIMIT 1",
    )
    .or_else(|| {
        query(
            "SELECT system_prompt FROM assistants ORDER BY created_at ASC LIMIT 1",
        )
    })
}

pub fn list_prompt_templates(conn: &Connection) -> rusqlite::Result<Vec<PromptTemplate>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, body, created_at, updated_at FROM prompt_templates
         ORDER BY updated_at DESC, created_at DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(PromptTemplate {
            id: r.get(0)?,
            title: r.get(1)?,
            body: r.get(2)?,
            created_at: r.get(3)?,
            updated_at: r.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn save_prompt_template(
    conn: &Connection,
    input: &PromptTemplateInput,
) -> rusqlite::Result<PromptTemplate> {
    let id = input
        .id
        .clone()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let created = conn
        .query_row(
            "SELECT created_at FROM prompt_templates WHERE id = ?1",
            params![id],
            |r| r.get::<_, i64>(0),
        )
        .optional()?
        .unwrap_or_else(now);
    conn.execute(
        "INSERT INTO prompt_templates (id, title, body, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET
             title = excluded.title, body = excluded.body, updated_at = excluded.updated_at",
        params![id, input.title.trim(), input.body, created, now()],
    )?;
    conn.query_row(
        "SELECT id, title, body, created_at, updated_at FROM prompt_templates WHERE id = ?1",
        params![id],
        |r| {
            Ok(PromptTemplate {
                id: r.get(0)?,
                title: r.get(1)?,
                body: r.get(2)?,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
            })
        },
    )
}

pub fn delete_prompt_template(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM prompt_templates WHERE id = ?1", params![id])?;
    Ok(())
}

/// Split a raw query into safe FTS5 tokens. Quoting prevents syntax errors, and
/// the trailing star makes the last word a prefix match.
fn fts_query(raw: &str) -> String {
    raw.split_whitespace()
        .filter_map(|word| {
            let cleaned: String = word
                .chars()
                .filter(|ch| ch.is_alphanumeric() || *ch == '_' || *ch == '-')
                .collect();
            if cleaned.is_empty() {
                None
            } else {
                Some(format!("\"{cleaned}\"*"))
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn search_messages(
    conn: &Connection,
    query: &str,
    limit: i64,
) -> rusqlite::Result<Vec<MessageSearchHit>> {
    let fts = fts_query(query);
    if fts.is_empty() {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(
        "SELECT m.id, m.conversation_id, c.title, m.role, m.model,
                snippet(messages_fts, 0, '', '', '…', 16), m.created_at
         FROM messages_fts
         JOIN messages m ON m.rowid = messages_fts.rowid
         JOIN conversations c ON c.id = m.conversation_id
         WHERE messages_fts MATCH ?1
         ORDER BY bm25(messages_fts)
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![fts, limit], |r| {
        Ok(MessageSearchHit {
            message_id: r.get(0)?,
            conversation_id: r.get(1)?,
            conversation_title: r.get(2)?,
            role: r.get(3)?,
            model: r.get(4)?,
            snippet: r.get(5)?,
            created_at: r.get(6)?,
        })
    })?;
    rows.collect()
}

pub fn get_setting(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row(
        "SELECT value FROM settings WHERE key = ?1",
        params![key],
        |r| r.get(0),
    )
    .optional()
    .ok()
    .flatten()
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn model_capabilities(
    conn: &Connection,
    provider_id: &str,
    model_id: &str,
) -> Option<(bool, bool, bool)> {
    conn.query_row(
        "SELECT vision, tools, reasoning FROM models
         WHERE provider_id = ?1 AND model_id = ?2 LIMIT 1",
        params![provider_id, model_id],
        |r| {
            Ok((
                r.get::<_, i64>(0)? != 0,
                r.get::<_, i64>(1)? != 0,
                r.get::<_, i64>(2)? != 0,
            ))
        },
    )
    .optional()
    .ok()
    .flatten()
}

pub fn model_profile(
    conn: &Connection,
    provider_id: &str,
    model_id: &str,
) -> Option<(String, String, Option<String>)> {
    conn.query_row(
        "SELECT COALESCE(input_modalities, 'text'),
                COALESCE(output_modalities, 'text'),
                tools_json
         FROM models WHERE provider_id = ?1 AND model_id = ?2 LIMIT 1",
        params![provider_id, model_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .optional()
    .ok()
    .flatten()
}

pub fn model_limits(
    conn: &Connection,
    provider_id: &str,
    model_id: &str,
) -> Option<(Option<i64>, Option<i64>)> {
    conn.query_row(
        "SELECT context_tokens, max_output_tokens FROM models
         WHERE provider_id = ?1 AND model_id = ?2 LIMIT 1",
        params![provider_id, model_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init(&conn).unwrap();
        conn
    }

    fn seed_conversation(conn: &Connection) -> String {
        let id = "conv-test".to_string();
        conn.execute(
            "INSERT INTO conversations
                (id, title, tools_enabled, mode, pinned, created_at, updated_at)
             VALUES (?1, 'test', 0, 'dialog', 0, 1, 1)",
            params![id],
        )
        .unwrap();
        id
    }

    fn insert(conn: &Connection, conversation_id: &str, parent: Option<&str>, role: &str, content: &str) -> Message {
        insert_message(
            conn,
            conversation_id,
            parent,
            role,
            content,
            None,
            &[],
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap()
    }

    #[test]
    fn message_path_survives_a_parent_cycle() {
        let conn = test_conn();
        let conversation = seed_conversation(&conn);
        let first = insert(&conn, &conversation, None, "user", "hello");
        let second = insert(&conn, &conversation, Some(&first.id), "assistant", "hi");
        // Corrupt the tree on purpose: first becomes a child of second.
        conn.execute(
            "UPDATE messages SET parent_id = ?1 WHERE id = ?2",
            params![second.id, first.id],
        )
        .unwrap();
        set_active_leaf(&conn, &conversation, &second.id).unwrap();

        // Must terminate instead of spinning forever under the DB mutex.
        let path = list_message_path(&conn, &conversation).unwrap();
        assert!(path.len() <= 2, "unexpected path: {}", path.len());
    }

    #[test]
    fn saving_a_folder_without_position_keeps_the_order() {
        let conn = test_conn();
        let created = save_folder(
            &conn,
            &FolderInput {
                id: None,
                name: "Работа".to_string(),
                color: None,
                position: Some(42),
            },
        )
        .unwrap();

        let renamed = save_folder(
            &conn,
            &FolderInput {
                id: Some(created.id.clone()),
                name: "Работа 2".to_string(),
                color: Some("#ff0000".to_string()),
                position: None,
            },
        )
        .unwrap();

        assert_eq!(renamed.name, "Работа 2");
        assert_eq!(renamed.position, 42);
    }

    #[test]
    fn catalog_refresh_keeps_a_manual_kind() {
        let conn = test_conn();
        upsert_model(&conn, "provider", "some-model", "chat").unwrap();
        conn.execute(
            "UPDATE models SET kind = 'image' WHERE provider_id = 'provider' AND model_id = 'some-model'",
            [],
        )
        .unwrap();

        upsert_model(&conn, "provider", "some-model", "chat").unwrap();

        let models = list_models(&conn, Some("provider"), None).unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].kind, "image");
    }
}

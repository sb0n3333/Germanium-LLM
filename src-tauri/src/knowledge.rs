use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::State;

use crate::db;
use crate::documents;
use crate::state::{self, AppState};

const CHUNK_CHARS: usize = 1400;
const CHUNK_OVERLAP: usize = 160;
const MAX_CHUNKS: usize = 600;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeBase {
    pub id: String,
    pub name: String,
    pub provider_id: String,
    pub model: String,
    pub chunk_count: i64,
    pub source_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeBaseInput {
    pub id: Option<String>,
    pub name: String,
    pub provider_id: String,
    pub model: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeSource {
    pub source: String,
    pub chunks: i64,
    pub chars: i64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeHit {
    pub source: String,
    pub content: String,
    pub score: f32,
    pub base_id: String,
    pub base_name: String,
}

fn map_base(row: &rusqlite::Row<'_>) -> rusqlite::Result<KnowledgeBase> {
    Ok(KnowledgeBase {
        id: row.get(0)?,
        name: row.get(1)?,
        provider_id: row.get(2)?,
        model: row.get(3)?,
        chunk_count: row.get(4)?,
        source_count: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

pub fn list_bases(conn: &Connection) -> rusqlite::Result<Vec<KnowledgeBase>> {
    let mut stmt = conn.prepare(
        "SELECT b.id, b.name, b.provider_id, b.model,
                (SELECT COUNT(*) FROM knowledge_chunks c WHERE c.base_id = b.id),
                (SELECT COUNT(DISTINCT source) FROM knowledge_chunks c WHERE c.base_id = b.id),
                b.created_at, b.updated_at
         FROM knowledge_bases b ORDER BY b.updated_at DESC",
    )?;
    let rows = stmt.query_map([], map_base)?;
    rows.collect()
}

#[tauri::command]
pub fn list_knowledge_bases(state: State<'_, AppState>) -> Result<Vec<KnowledgeBase>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    list_bases(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_knowledge_base(
    state: State<'_, AppState>,
    input: KnowledgeBaseInput,
) -> Result<KnowledgeBase, String> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err("knowledge base name is empty".to_string());
    }
    if input.provider_id.trim().is_empty() || input.model.trim().is_empty() {
        return Err("choose an embedding provider and model".to_string());
    }
    let now = db::now();
    let id = input
        .id
        .clone()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let exists: Option<String> = conn
        .query_row(
            "SELECT id FROM knowledge_bases WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if exists.is_some() {
        conn.execute(
            "UPDATE knowledge_bases SET name = ?1, provider_id = ?2, model = ?3, updated_at = ?4
             WHERE id = ?5",
            params![name, input.provider_id, input.model, now, id],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "INSERT INTO knowledge_bases (id, name, provider_id, model, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![id, name, input.provider_id, input.model, now],
        )
        .map_err(|e| e.to_string())?;
    }
    let base = conn
        .query_row(
            "SELECT b.id, b.name, b.provider_id, b.model,
                    (SELECT COUNT(*) FROM knowledge_chunks c WHERE c.base_id = b.id),
                    (SELECT COUNT(DISTINCT source) FROM knowledge_chunks c WHERE c.base_id = b.id),
                    b.created_at, b.updated_at
             FROM knowledge_bases b WHERE b.id = ?1",
            params![id],
            map_base,
        )
        .map_err(|e| e.to_string())?;
    Ok(base)
}

#[tauri::command]
pub fn delete_knowledge_base(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM knowledge_chunks WHERE base_id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM conversation_knowledge_bases WHERE base_id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM knowledge_bases WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE conversations SET knowledge_base_id = (
             SELECT base_id FROM conversation_knowledge_bases
             WHERE conversation_id = conversations.id
             ORDER BY rowid ASC LIMIT 1
         )
         WHERE knowledge_base_id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn list_knowledge_sources(
    state: State<'_, AppState>,
    base_id: String,
) -> Result<Vec<KnowledgeSource>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT source, COUNT(*), COALESCE(SUM(LENGTH(content)), 0)
             FROM knowledge_chunks WHERE base_id = ?1
             GROUP BY source ORDER BY source ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![base_id], |row| {
            Ok(KnowledgeSource {
                source: row.get(0)?,
                chunks: row.get(1)?,
                chars: row.get(2)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_knowledge_source(
    state: State<'_, AppState>,
    base_id: String,
    source: String,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM knowledge_chunks WHERE base_id = ?1 AND source = ?2",
        params![base_id, source],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn add_knowledge_text(
    state: State<'_, AppState>,
    base_id: String,
    source: String,
    text: String,
) -> Result<usize, String> {
    index_text(&state, &base_id, &source, &text).await
}

#[tauri::command]
pub async fn add_knowledge_file(
    state: State<'_, AppState>,
    base_id: String,
    name: String,
    mime: String,
    data: String,
) -> Result<usize, String> {
    let extracted = documents::extract(&name, &mime, &data)?;
    index_text(&state, &base_id, &name, &extracted.text).await
}

#[tauri::command]
pub async fn search_knowledge(
    state: State<'_, AppState>,
    base_id: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<KnowledgeHit>, String> {
    search(&state, &base_id, &query, limit.unwrap_or(6)).await
}

#[tauri::command]
pub fn set_conversation_knowledge(
    state: State<'_, AppState>,
    id: String,
    base_ids: Vec<String>,
) -> Result<Vec<String>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::set_conversation_knowledge_bases(&conn, &id, &base_ids).map_err(|e| e.to_string())
}

fn chunk_text(text: &str) -> Vec<String> {
    let text = text.trim();
    if text.is_empty() {
        return Vec::new();
    }
    let chars: Vec<char> = text.chars().collect();
    let mut chunks = Vec::new();
    let mut start = 0;
    while start < chars.len() && chunks.len() < MAX_CHUNKS {
        let end = (start + CHUNK_CHARS).min(chars.len());
        let slice: String = chars[start..end].iter().collect();
        chunks.push(slice.trim().to_string());
        if end >= chars.len() {
            break;
        }
        start = end.saturating_sub(CHUNK_OVERLAP);
    }
    chunks.into_iter().filter(|c| !c.is_empty()).collect()
}

async fn index_text(
    state: &AppState,
    base_id: &str,
    source: &str,
    text: &str,
) -> Result<usize, String> {
    let (provider_id, model) = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT provider_id, model FROM knowledge_bases WHERE id = ?1",
            params![base_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "knowledge base not found".to_string())?
    };
    let chunks = chunk_text(text);
    if chunks.is_empty() {
        return Err("the document has no readable text".to_string());
    }
    let vectors = embed(state, &provider_id, &model, &chunks).await?;
    if vectors.len() != chunks.len() {
        return Err("embedding response mismatch".to_string());
    }
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    // Delete + reinsert must be atomic: a failure halfway would leave the
    // source wiped or half-indexed after its embeddings were already paid for.
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM knowledge_chunks WHERE base_id = ?1 AND source = ?2",
        params![base_id, source],
    )
    .map_err(|e| e.to_string())?;
    let now = db::now();
    for (index, (content, vector)) in chunks.iter().zip(vectors.iter()).enumerate() {
        tx.execute(
            "INSERT INTO knowledge_chunks
                (id, base_id, source, chunk_index, content, embedding, dims, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                uuid::Uuid::new_v4().to_string(),
                base_id,
                source,
                index as i64,
                content,
                vector_to_blob(vector),
                vector.len() as i64,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "UPDATE knowledge_bases SET updated_at = ?1 WHERE id = ?2",
        params![now, base_id],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(chunks.len())
}

async fn search(
    state: &AppState,
    base_id: &str,
    query: &str,
    limit: usize,
) -> Result<Vec<KnowledgeHit>, String> {
    let ids = [base_id.to_string()];
    let (hits, errors) = search_many(state, &ids, query, limit).await;
    if hits.is_empty() && !errors.is_empty() {
        return Err(errors.join("; "));
    }
    Ok(hits)
}

async fn search_many(
    state: &AppState,
    base_ids: &[String],
    query: &str,
    limit: usize,
) -> (Vec<KnowledgeHit>, Vec<String>) {
    let query = query.trim();
    if query.is_empty() || base_ids.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let mut hits: Vec<KnowledgeHit> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut vectors: std::collections::HashMap<(String, String), Vec<f32>> =
        std::collections::HashMap::new();

    for base_id in base_ids {
        let base = {
            let conn = match state.db.lock() {
                Ok(conn) => conn,
                Err(error) => {
                    errors.push(error.to_string());
                    continue;
                }
            };
            conn.query_row(
                "SELECT name, provider_id, model FROM knowledge_bases WHERE id = ?1",
                params![base_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )
            .optional()
        };
        let (base_name, provider_id, model) = match base {
            Ok(Some(value)) => value,
            Ok(None) => {
                errors.push(format!("knowledge base '{base_id}' not found"));
                continue;
            }
            Err(error) => {
                errors.push(error.to_string());
                continue;
            }
        };

        let key = (provider_id.clone(), model.clone());
        let query_vector = if let Some(cached) = vectors.get(&key) {
            cached.clone()
        } else {
            match embed(state, &provider_id, &model, &[query.to_string()]).await {
                Ok(mut list) => match list.pop() {
                    Some(vector) => {
                        vectors.insert(key, vector.clone());
                        vector
                    }
                    None => {
                        errors.push(format!("{base_name}: empty query embedding"));
                        continue;
                    }
                },
                Err(error) => {
                    errors.push(format!("{base_name}: {error}"));
                    continue;
                }
            }
        };

        let conn = match state.db.lock() {
            Ok(conn) => conn,
            Err(error) => {
                errors.push(error.to_string());
                continue;
            }
        };
        let mut stmt = match conn
            .prepare("SELECT source, content, embedding, dims FROM knowledge_chunks WHERE base_id = ?1")
        {
            Ok(stmt) => stmt,
            Err(error) => {
                errors.push(error.to_string());
                continue;
            }
        };
        let rows = match stmt.query_map(params![base_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Vec<u8>>(2)?,
                row.get::<_, i64>(3)?,
            ))
        }) {
            Ok(rows) => rows,
            Err(error) => {
                errors.push(error.to_string());
                continue;
            }
        };
        for row in rows {
            let (source, content, blob, dims) = match row {
                Ok(row) => row,
                Err(error) => {
                    errors.push(error.to_string());
                    continue;
                }
            };
            if dims as usize != query_vector.len() {
                continue;
            }
            let vector = blob_to_vector(&blob);
            let score = cosine(&query_vector, &vector);
            if score > 0.05 {
                hits.push(KnowledgeHit {
                    source,
                    content,
                    score,
                    base_id: base_id.clone(),
                    base_name: base_name.clone(),
                });
            }
        }
    }

    hits.sort_by(|a, b| b.score.total_cmp(&a.score));
    hits.truncate(limit);
    (hits, errors)
}

/// Prompt section injected into the chat system prompt when one or more
/// knowledge bases are attached to the conversation.
pub async fn prompt_section(
    state: &AppState,
    base_ids: &[String],
    query: &str,
) -> Result<Option<String>, String> {
    let (hits, errors) = search_many(state, base_ids, query, 8).await;
    if hits.is_empty() {
        if !errors.is_empty() {
            return Err(errors.join("; "));
        }
        return Ok(None);
    }
    let mut text = String::from(
        "\n\n## Knowledge base context\n\
         The following excerpts were retrieved from the user's knowledge bases. Use them when relevant \
         and cite the source name (and knowledge base name when several are attached) in brackets.\n",
    );
    if !errors.is_empty() {
        text.push_str(&format!(
            "\nSome knowledge bases could not be searched: {}. Mention this to the user if the answer seems incomplete.\n",
            errors.join("; ")
        ));
    }
    for hit in hits {
        let label = if hit.base_name.trim().is_empty() {
            hit.source
        } else {
            format!("{} — {}", hit.source, hit.base_name)
        };
        text.push_str(&format!(
            "\n### {}\n{}\n",
            label,
            hit.content.chars().take(4000).collect::<String>()
        ));
    }
    Ok(Some(text))
}

async fn embed(
    state: &AppState,
    provider_id: &str,
    model: &str,
    inputs: &[String],
) -> Result<Vec<Vec<f32>>, String> {
    let provider = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        db::get_provider(&conn, provider_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "embedding provider not found".to_string())?
    };
    let base = provider.base_url.trim().trim_end_matches('/');
    let mut all: Vec<Vec<f32>> = Vec::new();
    // Keep requests reasonably small.
    for batch in inputs.chunks(32) {
        match provider.kind.as_str() {
            "openai" => {
                let url = format!("{base}/embeddings");
                let body = json!({ "model": model, "input": batch });
                let mut request = state.client.post(&url).json(&body);
                if let Some(key) = state::get_api_key(provider_id) {
                    request = request.bearer_auth(key);
                }
                let value = send_json(request).await?;
                let data = value["data"]
                    .as_array()
                    .ok_or_else(|| "embedding response has no data".to_string())?;
                for item in data {
                    all.push(parse_vector(&item["embedding"])?);
                }
            }
            "gemini" | "vertex" => {
                // Gemini batchEmbedContents accepts one model per batch.
                let (url, token) = if provider.kind == "vertex" {
                    let config = {
                        let conn = state.db.lock().map_err(|e| e.to_string())?;
                        crate::vertex::load_config(&conn, provider_id)
                            .ok_or_else(|| "Vertex AI is not configured".to_string())?
                    };
                    let url = format!(
                        "{}/publishers/google/models/{}:batchEmbedContents",
                        crate::vertex::endpoint_base(&config),
                        model
                    );
                    let token = crate::vertex::access_token(
                        &state.client,
                        &state.vertex_tokens,
                        provider_id,
                        &config,
                        false,
                    )
                    .await?;
                    (url, Some(token))
                } else {
                    (
                        format!("{base}/models/{model}:batchEmbedContents"),
                        None,
                    )
                };
                let requests: Vec<serde_json::Value> = batch
                    .iter()
                    .map(|text| json!({ "model": format!("models/{model}"), "content": { "parts": [{ "text": text }] } }))
                    .collect();
                let body = json!({ "requests": requests });
                let mut request = state.client.post(&url).json(&body);
                if let Some(token) = token {
                    request = request.bearer_auth(token);
                } else if let Some(key) = state::get_api_key(provider_id) {
                    request = request.header("x-goog-api-key", key);
                }
                let value = send_json(request).await?;
                let embeddings = value["embeddings"]
                    .as_array()
                    .ok_or_else(|| "embedding response has no embeddings".to_string())?;
                for item in embeddings {
                    all.push(parse_vector(&item["values"])?);
                }
            }
            other => {
                return Err(format!(
                    "provider kind '{other}' does not support embeddings"
                ));
            }
        }
    }
    Ok(all)
}

fn parse_vector(value: &serde_json::Value) -> Result<Vec<f32>, String> {
    value
        .as_array()
        .ok_or_else(|| "embedding is not an array".to_string())?
        .iter()
        .map(|item| {
            item.as_f64()
                .map(|v| v as f32)
                .ok_or_else(|| "embedding contains a non-number".to_string())
        })
        .collect()
}

async fn send_json(request: reqwest::RequestBuilder) -> Result<serde_json::Value, String> {
    let response = request
        .timeout(Duration::from_secs(180))
        .send()
        .await
        .map_err(|e| format!("embedding request failed: {e}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "embedding HTTP {}: {}",
            status.as_u16(),
            text.chars().take(500).collect::<String>()
        ));
    }
    serde_json::from_str(&text).map_err(|_| "unexpected embedding response".to_string())
}

fn vector_to_blob(vector: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(vector.len() * 4);
    for value in vector {
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    bytes
}

fn blob_to_vector(blob: &[u8]) -> Vec<f32> {
    blob.chunks_exact(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
        .collect()
}

fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let mut dot = 0.0f32;
    let mut na = 0.0f32;
    let mut nb = 0.0f32;
    for (x, y) in a.iter().zip(b.iter()) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    if na == 0.0 || nb == 0.0 {
        return 0.0;
    }
    dot / (na.sqrt() * nb.sqrt())
}

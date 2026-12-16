use base64::Engine;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::db::{self, Conversation, Message, Model, Provider};
use crate::complete;
use crate::documents;
use crate::search;
use crate::state::{self, AppState};
use crate::tools::{self, ToolSettings};
use crate::vertex;

fn with_db<T>(
    state: &State<'_, AppState>,
    f: impl FnOnce(&rusqlite::Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    f(&conn).map_err(|e| e.to_string())
}



#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    pub base_url: String,
    pub api_key: Option<String>,
    #[serde(default)]
    pub vertex: Option<vertex::VertexInput>,
}

fn app_data_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_providers(state: State<'_, AppState>) -> Result<Vec<Provider>, String> {
    let mut providers = with_db(&state, |c| db::list_providers(c))?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    for p in &mut providers {
        p.has_key = if p.kind == "vertex" {
            vertex::load_config(&conn, &p.id).is_some()
        } else {
            state::get_api_key(&p.id).is_some()
        };
    }
    Ok(providers)
}

#[tauri::command]
pub fn get_vertex_config(
    state: State<'_, AppState>,
    provider_id: String,
) -> Result<Option<vertex::VertexConfigView>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(vertex::load_config(&conn, &provider_id)
        .as_ref()
        .map(vertex::view))
}

#[tauri::command]
pub fn save_provider(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ProviderInput,
) -> Result<Provider, String> {
    let id = input
        .id
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());

    let existing = with_db(&state, |c| db::get_provider(c, &id))?;

    let mut base_url = input.base_url.trim().to_string();
    if input.kind == "vertex" {
        // Vertex endpoints are derived from project/location, so the base URL
        // stored for display is rebuilt after the service account is saved.
        let dir = app_data_dir(&app)?;
        let location = input
            .vertex
            .as_ref()
            .and_then(|v| v.location.clone())
            .unwrap_or_else(|| vertex::DEFAULT_LOCATION.to_string());
        let account_json = input
            .vertex
            .as_ref()
            .and_then(|v| v.service_account_json.clone())
            .filter(|value| !value.trim().is_empty());
        let config = {
            let conn = state.db.lock().map_err(|e| e.to_string())?;
            if let Some(raw) = account_json {
                vertex::save_service_account(&conn, &dir, &id, &raw, &location)?
            } else if let Some(config) = vertex::update_config(&conn, &id, None, &location)? {
                config
            } else {
                return Err(
                    "choose a service account JSON file for the Vertex AI provider".to_string(),
                );
            }
        };
        base_url = vertex::endpoint_base(&config);
    } else if base_url.is_empty() {
        return Err("base URL is empty".to_string());
    }

    if existing.is_some() {
        with_db(&state, |c| {
            c.execute(
                "UPDATE providers SET name = ?1, kind = ?2, base_url = ?3 WHERE id = ?4",
                params![input.name, input.kind, base_url, id],
            )?;
            Ok(())
        })?;
    } else {
        with_db(&state, |c| {
            c.execute(
                "INSERT INTO providers (id, name, kind, base_url, api_key_ref, enabled, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?1, 1, ?5)",
                params![id, input.name, input.kind, base_url, db::now()],
            )?;
            Ok(())
        })?;
    }

    if let Some(key) = input.api_key.as_ref().filter(|k| !k.trim().is_empty()) {
        let entry = state::key_entry(&id)?;
        entry
            .set_password(key.trim())
            .map_err(|e| format!("could not save API key: {e}"))?;
    }

    let provider = with_db(&state, |c| db::get_provider(c, &id))?
        .ok_or_else(|| "provider not found".to_string())?;
    let has_key = if provider.kind == "vertex" {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        vertex::load_config(&conn, &id).is_some()
    } else {
        state::get_api_key(&id).is_some()
    };
    Ok(Provider {
        has_key,
        ..provider
    })
}

struct RemoteModel {
    id: String,
    input_limit: Option<i64>,
    output_limit: Option<i64>,
}

async fn fetch_remote_models(
    client: &reqwest::Client,
    kind: &str,
    base: &str,
    key: Option<&str>,
) -> Result<Vec<RemoteModel>, String> {
    let base = base.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("base URL is empty".to_string());
    }

    match kind {
        "anthropic" => {
            let key = key
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| "Anthropic API key is not configured".to_string())?;
            let response = client
                .get(format!("{base}/models?limit=100"))
                .timeout(std::time::Duration::from_secs(30))
                .header("anthropic-version", "2023-06-01")
                .header("x-api-key", key)
                .send()
                .await
                .map_err(|e| format!("connection failed: {e}"))?;
            let status = response.status();
            let text = response.text().await.unwrap_or_default();
            if !status.is_success() {
                return Err(format!(
                    "HTTP {}: {}",
                    status.as_u16(),
                    text.chars().take(400).collect::<String>()
                ));
            }
            let value: serde_json::Value = serde_json::from_str(&text)
                .map_err(|_| "unexpected response from Anthropic".to_string())?;
            let models: Vec<RemoteModel> = value["data"]
                .as_array()
                .map(|array| {
                    array
                        .iter()
                        .filter_map(|model| {
                            let id = model["id"].as_str()?.to_string();
                            Some(RemoteModel {
                                id,
                                input_limit: model["max_input_tokens"]
                                    .as_i64()
                                    .or_else(|| model["context_window"].as_i64()),
                                output_limit: model["max_tokens"].as_i64(),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            if models.is_empty() {
                return Err("Anthropic returned no models".to_string());
            }
            Ok(models)
        }
        "gemini" => {
            let key = key
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| "Gemini API key is not configured".to_string())?;
            let response = client
                .get(format!("{base}/models?pageSize=1000"))
                .timeout(std::time::Duration::from_secs(30))
                .header("x-goog-api-key", key)
                .send()
                .await
                .map_err(|e| format!("connection failed: {e}"))?;
            let status = response.status();
            let text = response.text().await.unwrap_or_default();
            if !status.is_success() {
                return Err(format!(
                    "HTTP {}: {}",
                    status.as_u16(),
                    text.chars().take(400).collect::<String>()
                ));
            }
            let value: serde_json::Value = serde_json::from_str(&text)
                .map_err(|_| "unexpected response from Gemini".to_string())?;
            let models: Vec<RemoteModel> = value["models"]
                .as_array()
                .map(|array| {
                    array
                        .iter()
                        .filter_map(|model| {
                            let name = model["name"].as_str()?;
                            let methods = model["supportedGenerationMethods"].as_array();
                            if let Some(methods) = methods {
                                let supported = methods
                                    .iter()
                                    .any(|method| method.as_str() == Some("generateContent"));
                                if !supported {
                                    return None;
                                }
                            }
                            Some(RemoteModel {
                                id: name.trim_start_matches("models/").to_string(),
                                input_limit: model["inputTokenLimit"].as_i64(),
                                output_limit: model["outputTokenLimit"].as_i64(),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            if models.is_empty() {
                return Err("Gemini returned no chat models".to_string());
            }
            Ok(models)
        }
        _ => {
            let response = client
                .get(format!("{base}/models"))
                .timeout(std::time::Duration::from_secs(30))
                .bearer_auth(key.unwrap_or(""))
                .send()
                .await
                .map_err(|e| format!("connection failed: {e}"))?;
            let status = response.status();
            let text = response.text().await.unwrap_or_default();
            if !status.is_success() {
                return Err(format!(
                    "HTTP {}: {}",
                    status.as_u16(),
                    text.chars().take(400).collect::<String>()
                ));
            }
            let value: serde_json::Value = serde_json::from_str(&text)
                .map_err(|_| "unexpected response from provider".to_string())?;
            let models: Vec<RemoteModel> = value["data"]
                .as_array()
                .map(|array| {
                    array
                        .iter()
                        .filter_map(|model| {
                            model["id"].as_str().map(|id| RemoteModel {
                                id: id.to_string(),
                                input_limit: None,
                                output_limit: None,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            if models.is_empty() {
                return Err("provider returned no models".to_string());
            }
            Ok(models)
        }
    }
}

#[tauri::command]
pub async fn test_provider(
    state: State<'_, AppState>,
    input: ProviderInput,
) -> Result<Vec<String>, String> {
    if input.kind == "vertex" {
        let raw = input
            .vertex
            .as_ref()
            .and_then(|v| v.service_account_json.clone())
            .filter(|value| !value.trim().is_empty());
        let account = if let Some(raw) = raw {
            vertex::parse_service_account(&raw)?
        } else if let Some(id) = input.id.as_deref() {
            let config = {
                let conn = state.db.lock().map_err(|e| e.to_string())?;
                vertex::load_config(&conn, id)
            };
            match config {
                Some(config) => vertex::load_service_account(&config)?,
                None => return Err("choose a service account JSON file".to_string()),
            }
        } else {
            return Err("choose a service account JSON file".to_string());
        };
        // Verifies the key signs a JWT and that Google issues an access token.
        vertex::token_from_account(&state.client, &account).await?;
        return Ok(vertex::CURATED_MODELS
            .iter()
            .map(|(id, _, _)| (*id).to_string())
            .collect());
    }

    let base = input.base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("base URL is empty".to_string());
    }

    let key = input
        .api_key
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| input.id.as_deref().and_then(state::get_api_key));

    let models = fetch_remote_models(&state.client, &input.kind, base, key.as_deref()).await?;
    Ok(models.into_iter().map(|model| model.id).collect())
}

#[tauri::command]
pub fn delete_provider(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let dir = app_data_dir(&app)?;
    with_db(&state, |c| {
        vertex::remove(c, &dir, &id);
        c.execute(
            "UPDATE conversations SET provider_id = NULL WHERE provider_id = ?1",
            params![id],
        )?;
        c.execute("DELETE FROM models WHERE provider_id = ?1", params![id])?;
        c.execute("DELETE FROM providers WHERE id = ?1", params![id])?;
        Ok(())
    })?;
    if let Ok(entry) = state::key_entry(&id) {
        let _ = entry.delete_credential();
    }
    Ok(())
}

#[tauri::command]
pub fn set_api_key(
    state: State<'_, AppState>,
    provider_id: String,
    api_key: String,
) -> Result<bool, String> {
    let _ = state;
    let entry = state::key_entry(&provider_id)?;
    if api_key.trim().is_empty() {
        let _ = entry.delete_credential();
    } else {
        entry
            .set_password(api_key.trim())
            .map_err(|e| format!("could not save API key: {e}"))?;
    }
    Ok(state::get_api_key(&provider_id).is_some())
}

#[tauri::command]
pub fn has_api_key(provider_id: String) -> bool {
    state::get_api_key(&provider_id).is_some()
}

#[tauri::command]
pub fn list_models(
    state: State<'_, AppState>,
    provider_id: Option<String>,
    kind: Option<String>,
) -> Result<Vec<Model>, String> {
    with_db(&state, |c| {
        db::list_models(c, provider_id.as_deref(), kind.as_deref())
    })
}

#[tauri::command]
pub async fn refresh_models(
    state: State<'_, AppState>,
    provider_id: String,
) -> Result<Vec<Model>, String> {
    let (base_url, api_key, provider_kind, vertex_config) = {
        let provider = with_db(&state, |c| db::get_provider(c, &provider_id))?
            .ok_or_else(|| "provider not found".to_string())?;
        let config = with_db(&state, |c| Ok(vertex::load_config(c, &provider_id)))?;
        (
            provider.base_url,
            state::get_api_key(&provider_id),
            provider.kind,
            config,
        )
    };

    if provider_kind == "vertex" {
        let config =
            vertex_config.ok_or_else(|| "the Vertex AI provider is not configured".to_string())?;
        // A token refresh doubles as an account check before importing models.
        vertex::access_token(
            &state.client,
            &state.vertex_tokens,
            &provider_id,
            &config,
            true,
        )
        .await?;
        with_db(&state, |c| {
            for (id, context, output) in vertex::CURATED_MODELS {
                db::upsert_model(c, &provider_id, id, db::classify_model(id))?;
                c.execute(
                    "UPDATE models
                     SET context_tokens = ?1, max_output_tokens = ?2
                     WHERE provider_id = ?3 AND model_id = ?4",
                    params![context, output, provider_id, id],
                )?;
            }
            Ok(())
        })?;
        return with_db(&state, |c| db::list_models(c, Some(&provider_id), None));
    }

    let remote = fetch_remote_models(
        &state.client,
        &provider_kind,
        &base_url,
        api_key.as_deref(),
    )
    .await?;

    let ids: Vec<String> = remote.iter().map(|model| model.id.clone()).collect();

    with_db(&state, |c| {
        for model in &remote {
            db::upsert_model(
                c,
                &provider_id,
                &model.id,
                db::classify_model(&model.id),
            )?;
            if model.input_limit.is_some() || model.output_limit.is_some() {
                c.execute(
                    "UPDATE models
                     SET context_tokens = COALESCE(?1, context_tokens),
                         max_output_tokens = COALESCE(?2, max_output_tokens)
                     WHERE provider_id = ?3 AND model_id = ?4",
                    params![
                        model.input_limit,
                        model.output_limit,
                        provider_id,
                        model.id
                    ],
                )?;
            }
        }
        Ok(())
    })?;

    // ProxyAPI exposes modalities and context limits in its public catalog.
    // Apply them right after fetching so a single "Fetch models" click also
    // fills vision / tools / reasoning and the context window fields.
    if base_url.to_lowercase().contains("proxyapi.ru") {
        if let Ok(catalog) = fetch_proxyapi_catalog(&state.client).await {
            with_db(&state, |c| {
                for id in &ids {
                    let Some(info) = catalog_info(&catalog, id) else {
                        continue;
                    };
                    let kind = info.kind.unwrap_or_else(|| db::classify_model(id));
                    let category = info
                        .category
                        .clone()
                        .unwrap_or_else(|| kind_and_category(kind).1.to_string());
                    let input_modalities = if info.vision {
                        "text,image"
                    } else {
                        "text"
                    };
                    let output_modalities = if category == "image" {
                        "image,text"
                    } else {
                        "text"
                    };
                    // Manual edits win: rows saved from the model dialog keep
                    // their values, the catalog only fills untouched models.
                    c.execute(
                        "UPDATE models
                         SET kind = ?1, vision = ?2, tools = ?3, reasoning = ?4,
                             input_modalities = ?5, output_modalities = ?6,
                             context_tokens = COALESCE(?7, context_tokens),
                             max_output_tokens = COALESCE(?8, max_output_tokens),
                             price_input = COALESCE(?9, price_input),
                             price_output = COALESCE(?10, price_output),
                             price_cache_read = COALESCE(?11, price_cache_read),
                             category = COALESCE(?12, category)
                         WHERE provider_id = ?13 AND model_id = ?14 AND user_edited = 0",
                        params![
                            kind,
                            if info.vision { 1 } else { 0 },
                            if info.tools { 1 } else { 0 },
                            if info.reasoning { 1 } else { 0 },
                            input_modalities,
                            output_modalities,
                            info.context,
                            info.output,
                            info.price_input,
                            info.price_output,
                            info.price_cache_read,
                            info.category,
                            provider_id,
                            id
                        ],
                    )?;
                }
                Ok(())
            })?;
        }
    }

    with_db(&state, |c| db::list_models(c, Some(&provider_id), None))
}

fn kind_and_category(value: &str) -> (&'static str, &'static str) {
    match value {
        "image" => ("image", "image"),
        "video" => ("other", "video"),
        "tts" => ("other", "tts"),
        "stt" => ("other", "stt"),
        "embedding" => ("other", "embedding"),
        "decision" => ("other", "decision"),
        "other" => ("other", "other"),
        _ => ("chat", "chat"),
    }
}

#[tauri::command]
pub fn add_model(
    state: State<'_, AppState>,
    provider_id: String,
    model_id: String,
    kind: String,
) -> Result<(), String> {
    let model_id = model_id.trim();
    if model_id.is_empty() {
        return Err("model id is empty".to_string());
    }
    let (kind, category) = kind_and_category(&kind);
    with_db(&state, |c| {
        db::upsert_model(c, &provider_id, model_id, kind)?;
        let output_modalities = if category == "image" {
            "image,text"
        } else {
            "text"
        };
        c.execute(
            "UPDATE models SET category = ?1, input_modalities = 'text', output_modalities = ?2
             WHERE provider_id = ?3 AND model_id = ?4",
            params![category, output_modalities, provider_id, model_id],
        )?;
        Ok(())
    })
}

/// Extract a document sent as a raw IPC body. The file name and MIME type ride
/// along as base64 headers, because HTTP header values are ASCII only and users
/// attach files with Cyrillic names. Raw bytes avoid a multi-megabyte JSON
/// string and the base64 round trip that used to break large PDFs.
#[tauri::command]
pub fn extract_document(request: tauri::ipc::Request) -> Result<documents::ExtractedDocument, String> {
    let header = |key: &str| -> Option<String> {
        let raw = request.headers().get(key)?.to_str().ok()?;
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(raw.trim())
            .ok()
            .and_then(|bytes| String::from_utf8(bytes).ok());
        decoded.or_else(|| Some(raw.to_string()))
    };
    let name = header("x-file-name").unwrap_or_else(|| "document".to_string());
    let mime = header("x-file-mime").unwrap_or_default();
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => documents::extract_bytes(&name, &mime, bytes),
        _ => {
            // Older frontends still send the base64 JSON payload.
            let tauri::ipc::InvokeBody::Json(value) = request.body() else {
                return Err("expected file bytes".to_string());
            };
            let data = value
                .get("data")
                .and_then(|value| value.as_str())
                .ok_or_else(|| "expected file bytes".to_string())?;
            documents::extract(&name, &mime, data)
        }
    }
}

#[tauri::command]
pub fn set_model_kind(
    state: State<'_, AppState>,
    id: String,
    kind: String,
) -> Result<(), String> {
    let (kind, category) = kind_and_category(&kind);
    with_db(&state, |c| {
        c.execute(
            "UPDATE models SET kind = ?1, category = ?2, user_edited = 1 WHERE id = ?3",
            params![kind, category, id],
        )?;
        Ok(())
    })
}

#[tauri::command]
pub fn delete_model(state: State<'_, AppState>, id: String) -> Result<(), String> {
    with_db(&state, |c| {
        c.execute("DELETE FROM models WHERE id = ?1", params![id])?;
        Ok(())
    })
}

#[tauri::command]
pub fn set_model_enabled(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<(), String> {
    with_db(&state, |c| {
        c.execute(
            "UPDATE models SET enabled = ?1 WHERE id = ?2",
            params![if enabled { 1 } else { 0 }, id],
        )?;
        Ok(())
    })
}

#[tauri::command]
pub fn list_conversations(state: State<'_, AppState>) -> Result<Vec<Conversation>, String> {
    with_db(&state, |c| db::list_conversations(c))
}

#[tauri::command]
pub fn create_conversation(
    state: State<'_, AppState>,
    provider_id: Option<String>,
    model: Option<String>,
    assistant_id: Option<String>,
) -> Result<Conversation, String> {
    with_db(&state, |c| {
        let preset = match assistant_id.as_deref() {
            Some(id) => db::get_assistant(c, id)?,
            None => None,
        };
        let mut conv = Conversation {
            id: uuid::Uuid::new_v4().to_string(),
            title: "New chat".to_string(),
            assistant_id: preset.as_ref().map(|p| p.id.clone()),
            provider_id: preset
                .as_ref()
                .and_then(|p| p.provider_id.clone())
                .or(provider_id),
            model: preset.as_ref().and_then(|p| p.model.clone()).or(model),
            reasoning_effort: preset.as_ref().and_then(|p| p.reasoning_effort.clone()),
            tools_enabled: false,
            mode: "dialog".to_string(),
            summary: None,
            summary_upto: None,
            summary_upto_id: None,
            summary_file: None,
            custom_prompt: None,
            active_leaf_id: None,
            tool_state: preset.as_ref().and_then(|p| p.tools_json.clone()),
            knowledge_base_id: preset.as_ref().and_then(|p| p.knowledge_base_id.clone()),
            knowledge_base_ids: preset
                .as_ref()
                .and_then(|p| p.knowledge_base_id.clone())
                .into_iter()
                .collect(),
            pinned: false,
            folder_id: None,
            tags: Vec::new(),
            temperature: preset.as_ref().and_then(|p| p.temperature),
            created_at: db::now(),
            updated_at: db::now(),
        };
        c.execute(
            "INSERT INTO conversations
                (id, title, assistant_id, provider_id, model, reasoning_effort, tools_enabled,
                 mode, tool_state_json, knowledge_base_id, temperature, pinned, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, 'dialog', ?7, ?8, ?9, 0, ?10, ?11)",
            params![
                conv.id,
                conv.title,
                conv.assistant_id,
                conv.provider_id,
                conv.model,
                conv.reasoning_effort,
                conv.tool_state,
                conv.knowledge_base_id,
                conv.temperature,
                conv.created_at,
                conv.updated_at
            ],
        )?;
        if !conv.knowledge_base_ids.is_empty() {
            conv.knowledge_base_ids =
                db::set_conversation_knowledge_bases(c, &conv.id, &conv.knowledge_base_ids)?;
            conv.knowledge_base_id = conv.knowledge_base_ids.first().cloned();
        }
        Ok(conv)
    })
}

#[tauri::command]
pub fn delete_conversation(state: State<'_, AppState>, id: String) -> Result<(), String> {
    with_db(&state, |c| {
        c.execute(
            "DELETE FROM conversation_knowledge_bases WHERE conversation_id = ?1",
            params![id],
        )?;
        c.execute("DELETE FROM messages WHERE conversation_id = ?1", params![id])?;
        c.execute("DELETE FROM conversations WHERE id = ?1", params![id])?;
        // Per-chat settings rows would otherwise stay behind forever.
        crate::plan::delete_for_conversation(c, &id);
        for prefix in ["verify.command.", "workspace.", "opencode.resume."] {
            c.execute(
                "DELETE FROM settings WHERE key = ?1",
                params![format!("{prefix}{id}")],
            )?;
        }
        Ok(())
    })
}

#[tauri::command]
pub fn rename_conversation(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> Result<(), String> {
    with_db(&state, |c| {
        c.execute(
            "UPDATE conversations SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![title, db::now(), id],
        )?;
        Ok(())
    })
}

#[tauri::command]
pub fn update_conversation_model(
    state: State<'_, AppState>,
    id: String,
    provider_id: Option<String>,
    model: Option<String>,
) -> Result<(), String> {
    with_db(&state, |c| {
        c.execute(
            "UPDATE conversations SET provider_id = ?1, model = ?2, updated_at = ?3 WHERE id = ?4",
            params![provider_id, model, db::now(), id],
        )?;
        Ok(())
    })
}

#[tauri::command]
pub fn update_conversation_reasoning(
    state: State<'_, AppState>,
    id: String,
    effort: Option<String>,
) -> Result<(), String> {
    let effort = effort.filter(|e| !e.is_empty() && e != "off");
    with_db(&state, |c| {
        c.execute(
            "UPDATE conversations SET reasoning_effort = ?1, updated_at = ?2 WHERE id = ?3",
            params![effort, db::now(), id],
        )?;
        Ok(())
    })
}

#[tauri::command]
pub fn list_messages(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Vec<Message>, String> {
    with_db(&state, |c| db::list_message_path(c, &conversation_id))
}

#[tauri::command]
pub fn update_model_capabilities(
    state: State<'_, AppState>,
    id: String,
    vision: bool,
    tools: bool,
    reasoning: bool,
) -> Result<(), String> {
    with_db(&state, |c| {
        c.execute(
            "UPDATE models SET vision = ?1, tools = ?2, reasoning = ?3 WHERE id = ?4",
            params![
                if vision { 1 } else { 0 },
                if tools { 1 } else { 0 },
                if reasoning { 1 } else { 0 },
                id
            ],
        )?;
        Ok(())
    })
}

fn modalities_include(csv: &str, name: &str) -> bool {
    csv.split(',')
        .any(|item| item.trim().eq_ignore_ascii_case(name))
}

fn normalise_modalities(csv: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    for item in csv.split(',') {
        let item = item.trim().to_lowercase();
        if !matches!(item.as_str(), "text" | "image" | "audio" | "video") {
            continue;
        }
        if !out.contains(&item) {
            out.push(item);
        }
    }
    if out.is_empty() {
        out.push("text".to_string());
    }
    out.join(",")
}

/// Save the per-model settings edited in the model dialog. Keys that are
/// absent keep their current value; an explicit `null` clears an optional one.
#[tauri::command]
pub fn update_model(
    state: State<'_, AppState>,
    id: String,
    patch: serde_json::Value,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    {
        let c = &conn;
        let Some(mut model) = db::get_model(c, &id).map_err(|e| e.to_string())? else {
            return Err("model not found".to_string());
        };
        if let Some(value) = patch.get("modelId").and_then(|v| v.as_str()) {
            let value = value.trim();
            if !value.is_empty() && value != model.model_id {
                let clash: i64 = c
                    .query_row(
                        "SELECT COUNT(*) FROM models WHERE provider_id = ?1 AND model_id = ?2",
                        params![model.provider_id, value],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if clash > 0 {
                    return Err(format!(
                        "model \"{value}\" is already added for this provider"
                    ));
                }
                model.model_id = value.to_string();
            }
        }
        if let Some(value) = patch.get("displayName") {
            model.display_name = value
                .as_str()
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(str::to_string);
        }
        if let Some(value) = patch.get("category").and_then(|v| v.as_str()) {
            let (kind, category) = kind_and_category(value);
            model.kind = kind.to_string();
            model.category = Some(category.to_string());
        }
        if let Some(value) = patch.get("inputModalities").and_then(|v| v.as_str()) {
            if !value.trim().is_empty() {
                model.input_modalities = value.trim().to_string();
            }
        }
        if let Some(value) = patch.get("outputModalities").and_then(|v| v.as_str()) {
            if !value.trim().is_empty() {
                model.output_modalities = value.trim().to_string();
            }
        }
        if let Some(value) = patch.get("tools").and_then(|v| v.as_bool()) {
            model.tools = value;
        }
        if let Some(value) = patch.get("reasoning").and_then(|v| v.as_bool()) {
            model.reasoning = value;
        }
        if patch.get("contextTokens").is_some() {
            model.context_tokens = patch["contextTokens"].as_i64();
        }
        if patch.get("maxOutputTokens").is_some() {
            model.max_output_tokens = patch["maxOutputTokens"].as_i64();
        }
        if patch.get("priceInput").is_some() {
            model.price_input = patch["priceInput"].as_f64();
        }
        if patch.get("priceOutput").is_some() {
            model.price_output = patch["priceOutput"].as_f64();
        }
        if patch.get("priceCacheRead").is_some() {
            model.price_cache_read = patch["priceCacheRead"].as_f64();
        }
        if let Some(value) = patch.get("toolsJson") {
            model.tools_json = value.as_str().map(str::to_string);
        }
        model.input_modalities = normalise_modalities(&model.input_modalities);
        model.output_modalities = normalise_modalities(&model.output_modalities);
        model.vision = modalities_include(&model.input_modalities, "image");
        c.execute(
            "UPDATE models SET model_id = ?1, display_name = ?2, kind = ?3, category = ?4,
                 input_modalities = ?5, output_modalities = ?6, vision = ?7, tools = ?8,
                 reasoning = ?9, context_tokens = ?10, max_output_tokens = ?11,
                 price_input = ?12, price_output = ?13, price_cache_read = ?14,
                 tools_json = ?15, user_edited = 1
             WHERE id = ?16",
            params![
                model.model_id,
                model.display_name,
                model.kind,
                model.category,
                model.input_modalities,
                model.output_modalities,
                if model.vision { 1 } else { 0 },
                if model.tools { 1 } else { 0 },
                if model.reasoning { 1 } else { 0 },
                model.context_tokens,
                model.max_output_tokens,
                model.price_input,
                model.price_output,
                model.price_cache_read,
                model.tools_json,
                model.id
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[tauri::command]
pub fn update_conversation_tools(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<(), String> {
    with_db(&state, |c| {
        c.execute(
            "UPDATE conversations SET tools_enabled = ?1, updated_at = ?2 WHERE id = ?3",
            params![if enabled { 1 } else { 0 }, db::now(), id],
        )?;
        Ok(())
    })
}

#[tauri::command]
pub fn update_conversation_mode(
    state: State<'_, AppState>,
    id: String,
    mode: String,
) -> Result<(), String> {
    let mode = match mode.as_str() {
        "agent" => "agent",
        _ => "dialog",
    };
    with_db(&state, |c| {
        c.execute(
            "UPDATE conversations SET mode = ?1, updated_at = ?2 WHERE id = ?3",
            params![mode, db::now(), id],
        )?;
        Ok(())
    })
}

#[tauri::command]
pub fn clear_conversation(state: State<'_, AppState>, id: String) -> Result<(), String> {
    with_db(&state, |c| {
        c.execute("DELETE FROM messages WHERE conversation_id = ?1", params![id])?;
        c.execute(
            "UPDATE conversations
             SET summary = NULL, summary_upto = NULL, summary_upto_id = NULL,
                 summary_file = NULL, active_leaf_id = NULL, updated_at = ?1
             WHERE id = ?2",
            params![db::now(), id],
        )?;
        Ok(())
    })
}

const PROMPT_SETTING: &str = "system.custom_prompt";

#[tauri::command]
pub fn get_custom_prompt(state: State<'_, AppState>) -> Result<String, String> {
    with_db(&state, |c| {
        Ok(db::get_setting(c, PROMPT_SETTING).unwrap_or_default())
    })
}

#[tauri::command]
pub fn set_custom_prompt(
    state: State<'_, AppState>,
    prompt: String,
) -> Result<(), String> {
    with_db(&state, |c| db::set_setting(c, PROMPT_SETTING, prompt.trim()))
}

const MODEL_ROLES_SETTING: &str = "models.roles";
const CHAT_DEFAULT_SETTING: &str = "chat.default";
const DEFAULT_PROVIDER_SETTING: &str = "chat.defaultProvider";
const LAST_CONVERSATION_SETTING: &str = "chat.lastConversation";

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelTarget {
    pub provider_id: String,
    pub model: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    pub model_roles: std::collections::BTreeMap<String, ModelTarget>,
    pub chat_default: Option<ModelTarget>,
    pub default_provider: Option<String>,
    pub last_conversation: Option<String>,
}

#[tauri::command]
pub fn get_preferences(state: State<'_, AppState>) -> Result<Preferences, String> {
    with_db(&state, |c| {
        let model_roles = db::get_setting(c, MODEL_ROLES_SETTING)
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        let chat_default = db::get_setting(c, CHAT_DEFAULT_SETTING)
            .and_then(|raw| serde_json::from_str(&raw).ok());
        let default_provider = db::get_setting(c, DEFAULT_PROVIDER_SETTING)
            .filter(|value| !value.trim().is_empty());
        let last_conversation = db::get_setting(c, LAST_CONVERSATION_SETTING);
        Ok(Preferences {
            model_roles,
            chat_default,
            default_provider,
            last_conversation,
        })
    })
}

#[tauri::command]
pub fn set_model_roles(
    state: State<'_, AppState>,
    roles: std::collections::BTreeMap<String, ModelTarget>,
) -> Result<(), String> {
    let raw = serde_json::to_string(&roles).map_err(|e| e.to_string())?;
    with_db(&state, |c| db::set_setting(c, MODEL_ROLES_SETTING, &raw))
}

#[tauri::command]
pub fn set_chat_default(
    state: State<'_, AppState>,
    target: Option<ModelTarget>,
) -> Result<(), String> {
    let raw = target
        .map(|t| serde_json::to_string(&t))
        .transpose()
        .map_err(|e| e.to_string())?;
    with_db(&state, |c| match &raw {
        Some(value) => db::set_setting(c, CHAT_DEFAULT_SETTING, value),
        None => {
            c.execute(
                "DELETE FROM settings WHERE key = ?1",
                params![CHAT_DEFAULT_SETTING],
            )?;
            Ok(())
        }
    })
}

#[tauri::command]
pub fn set_default_provider(
    state: State<'_, AppState>,
    provider_id: Option<String>,
) -> Result<(), String> {
    with_db(&state, |c| match provider_id.as_deref() {
        Some(value) if !value.trim().is_empty() => {
            db::set_setting(c, DEFAULT_PROVIDER_SETTING, value.trim())
        }
        _ => {
            c.execute(
                "DELETE FROM settings WHERE key = ?1",
                params![DEFAULT_PROVIDER_SETTING],
            )?;
            Ok(())
        }
    })
}

#[tauri::command]
pub fn set_last_conversation(
    state: State<'_, AppState>,
    id: Option<String>,
) -> Result<(), String> {
    with_db(&state, |c| match id.as_deref() {
        Some(value) if !value.trim().is_empty() => {
            db::set_setting(c, LAST_CONVERSATION_SETTING, value)
        }
        _ => {
            c.execute(
                "DELETE FROM settings WHERE key = ?1",
                params![LAST_CONVERSATION_SETTING],
            )?;
            Ok(())
        }
    })
}

#[tauri::command]
pub async fn analyze_decision(
    state: State<'_, AppState>,
    provider_id: String,
    model: String,
    question: String,
    options: Vec<String>,
    criteria: Vec<String>,
) -> Result<String, String> {
    let provider = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        db::get_provider(&conn, &provider_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "provider not found".to_string())?
    };
    if model.trim().is_empty() {
        return Err("model is empty".to_string());
    }
    let options = options
        .into_iter()
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
        .collect::<Vec<_>>();
    if options.len() < 2 {
        return Err("decision needs at least two options".to_string());
    }
    let criteria = criteria
        .into_iter()
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
        .collect::<Vec<_>>();
    let criteria_text = if criteria.is_empty() {
        "choose sensible criteria yourself (cost, risk, effort, impact, time)".to_string()
    } else {
        criteria.join(", ")
    };
    let prompt = format!(
        "Decision question:\n{}\n\nOptions:\n{}\n\nCriteria: {}\n\n\
         Build a concise Markdown decision brief with:\n\
         1. A comparison table of options against the criteria.\n\
         2. Key pros and cons for each option.\n\
         3. Trade-offs and risks.\n\
         4. A clear recommendation with reasoning and next steps.",
        question.trim(),
        options
            .iter()
            .map(|o| format!("- {o}"))
            .collect::<Vec<_>>()
            .join("\n"),
        criteria_text
    );
    let system = "You are a rigorous decision analyst. Be concrete and avoid generic filler. \
        Use only the options and criteria provided; do not invent new options.";
    complete::complete(&state, &provider, &model, Some(system), &prompt, Some(4000), 0.3, false).await
}

#[tauri::command]
pub fn set_conversation_prompt(
    state: State<'_, AppState>,
    id: String,
    prompt: String,
) -> Result<(), String> {
    with_db(&state, |c| {
        let trimmed = prompt.trim();
        let value = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        };
        c.execute(
            "UPDATE conversations SET custom_prompt = ?1, updated_at = ?2 WHERE id = ?3",
            params![value, db::now(), id],
        )?;
        Ok(())
    })
}

const PROMPT_MODE_SETTING: &str = "system.prompt_mode";
const PROMPT_CONTEXT_SETTING: &str = "system.prompt_context";

fn chat_prompt_key(id: &str, suffix: &str) -> String {
    format!("system.prompt.chat.{id}.{suffix}")
}

#[tauri::command]
pub fn get_prompt_policy(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    with_db(&state, |c| {
        let mode =
            db::get_setting(c, PROMPT_MODE_SETTING).unwrap_or_else(|| "full".to_string());
        let context = db::get_setting(c, PROMPT_CONTEXT_SETTING)
            .map(|value| value.trim() != "0")
            .unwrap_or(true);
        Ok(serde_json::json!({ "mode": mode, "context": context }))
    })
}

#[tauri::command]
pub fn set_prompt_policy(
    state: State<'_, AppState>,
    mode: String,
    context: bool,
) -> Result<(), String> {
    with_db(&state, |c| {
        db::set_setting(c, PROMPT_MODE_SETTING, mode.trim())?;
        db::set_setting(
            c,
            PROMPT_CONTEXT_SETTING,
            if context { "1" } else { "0" },
        )
    })
}

#[tauri::command]
pub fn get_conversation_prompt_policy(
    state: State<'_, AppState>,
    id: String,
) -> Result<serde_json::Value, String> {
    with_db(&state, |c| {
        let mode = db::get_setting(c, &chat_prompt_key(&id, "mode"))
            .filter(|value| !value.trim().is_empty());
        let context = db::get_setting(c, &chat_prompt_key(&id, "context"))
            .filter(|value| !value.trim().is_empty())
            .map(|value| value.trim() != "0");
        Ok(serde_json::json!({ "mode": mode, "context": context }))
    })
}

#[tauri::command]
pub fn set_conversation_prompt_policy(
    state: State<'_, AppState>,
    id: String,
    mode: Option<String>,
    context: Option<bool>,
) -> Result<(), String> {
    with_db(&state, |c| {
        let mode_key = chat_prompt_key(&id, "mode");
        match mode {
            Some(value) if !value.trim().is_empty() => {
                db::set_setting(c, &mode_key, value.trim())?;
            }
            _ => {
                c.execute("DELETE FROM settings WHERE key = ?1", params![mode_key])?;
            }
        }
        let context_key = chat_prompt_key(&id, "context");
        match context {
            Some(value) => {
                db::set_setting(c, &context_key, if value { "1" } else { "0" })?;
            }
            None => {
                c.execute("DELETE FROM settings WHERE key = ?1", params![context_key])?;
            }
        }
        Ok(())
    })
}

#[tauri::command]
pub fn get_tool_mode(state: State<'_, AppState>) -> Result<tools::ToolExecutionMode, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(tools::load_mode(&conn))
}

#[tauri::command]
pub fn set_tool_mode(
    state: State<'_, AppState>,
    mode: tools::ToolExecutionMode,
) -> Result<tools::ToolExecutionMode, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    tools::save_mode(&conn, mode)?;
    Ok(tools::load_mode(&conn))
}

#[tauri::command]
pub fn get_tool_settings(state: State<'_, AppState>) -> Result<ToolSettings, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(tools::load(&conn))
}

#[tauri::command]
pub fn set_tool_settings(
    state: State<'_, AppState>,
    settings: ToolSettings,
) -> Result<ToolSettings, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    tools::save(&conn, &settings)?;
    Ok(tools::load(&conn))
}

#[tauri::command]
pub fn set_conversation_tool_state(
    state: State<'_, AppState>,
    id: String,
    tool_state: Option<String>,
) -> Result<Option<String>, String> {
    with_db(&state, |c| {
        let value = tool_state.as_deref().filter(|raw| !raw.trim().is_empty());
        db::set_conversation_tool_state(c, &id, value)?;
        Ok(db::get_conversation_tool_state(c, &id))
    })
}

#[tauri::command]
pub fn switch_branch(
    state: State<'_, AppState>,
    conversation_id: String,
    message_id: String,
    direction: i32,
) -> Result<Vec<Message>, String> {
    with_db(&state, |c| {
        db::switch_branch(c, &conversation_id, &message_id, direction)
    })
}

#[tauri::command]
pub fn fork_conversation(
    state: State<'_, AppState>,
    conversation_id: String,
    message_id: String,
) -> Result<Conversation, String> {
    with_db(&state, |c| {
        db::fork_conversation(c, &conversation_id, &message_id)
    })
}

#[tauri::command]
pub fn set_conversation_pinned(
    state: State<'_, AppState>,
    id: String,
    pinned: bool,
) -> Result<(), String> {
    with_db(&state, |c| db::set_conversation_pinned(c, &id, pinned))
}

#[tauri::command]
pub fn set_conversation_folder(
    state: State<'_, AppState>,
    id: String,
    folder_id: Option<String>,
) -> Result<(), String> {
    let folder = folder_id.as_deref().filter(|value| !value.trim().is_empty());
    with_db(&state, |c| db::set_conversation_folder(c, &id, folder))
}

#[tauri::command]
pub fn set_conversation_tags(
    state: State<'_, AppState>,
    id: String,
    tags: Vec<String>,
) -> Result<Vec<String>, String> {
    with_db(&state, |c| db::set_conversation_tags(c, &id, &tags))
}

#[tauri::command]
pub fn list_folders(state: State<'_, AppState>) -> Result<Vec<db::Folder>, String> {
    with_db(&state, |c| db::list_folders(c))
}

#[tauri::command]
pub fn save_folder(
    state: State<'_, AppState>,
    input: db::FolderInput,
) -> Result<db::Folder, String> {
    with_db(&state, |c| db::save_folder(c, &input))
}

#[tauri::command]
pub fn delete_folder(state: State<'_, AppState>, id: String) -> Result<(), String> {
    with_db(&state, |c| db::delete_folder(c, &id))
}

#[tauri::command]
pub fn list_assistants(state: State<'_, AppState>) -> Result<Vec<db::AssistantPreset>, String> {
    with_db(&state, |c| db::list_assistants(c))
}

#[tauri::command]
pub fn save_assistant(
    state: State<'_, AppState>,
    input: db::AssistantInput,
) -> Result<db::AssistantPreset, String> {
    with_db(&state, |c| db::save_assistant(c, &input))
}

#[tauri::command]
pub fn delete_assistant(state: State<'_, AppState>, id: String) -> Result<(), String> {
    with_db(&state, |c| db::delete_assistant(c, &id))
}

#[tauri::command]
pub fn set_default_assistant(state: State<'_, AppState>, id: String) -> Result<(), String> {
    with_db(&state, |c| db::set_default_assistant(c, &id))
}

/// Apply a preset to an existing conversation: model, temperature, reasoning,
/// tool overrides and the knowledge base. The per-chat prompt stays untouched.
#[tauri::command]
pub fn apply_assistant(
    state: State<'_, AppState>,
    conversation_id: String,
    assistant_id: String,
) -> Result<Conversation, String> {
    with_db(&state, |c| {
        let preset = db::get_assistant(c, &assistant_id)?
            .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
        c.execute(
            "UPDATE conversations SET
                assistant_id = ?1,
                provider_id = COALESCE(?2, provider_id),
                model = COALESCE(?3, model),
                reasoning_effort = COALESCE(?4, reasoning_effort),
                tool_state_json = COALESCE(?5, tool_state_json),
                knowledge_base_id = ?6,
                temperature = ?7,
                updated_at = ?8
             WHERE id = ?9",
            params![
                preset.id,
                preset.provider_id,
                preset.model,
                preset.reasoning_effort,
                preset.tools_json,
                preset.knowledge_base_id.clone(),
                preset.temperature,
                db::now(),
                conversation_id
            ],
        )?;
        let bases: Vec<String> = preset.knowledge_base_id.into_iter().collect();
        db::set_conversation_knowledge_bases(c, &conversation_id, &bases)?;
        db::get_conversation(c, &conversation_id)?
            .ok_or(rusqlite::Error::QueryReturnedNoRows)
    })
}

#[tauri::command]
pub fn clear_conversation_assistant(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Conversation, String> {
    with_db(&state, |c| {
        db::clear_conversation_assistant(c, &conversation_id)?;
        db::get_conversation(c, &conversation_id)?
            .ok_or(rusqlite::Error::QueryReturnedNoRows)
    })
}

#[tauri::command]
pub fn update_conversation_temperature(
    state: State<'_, AppState>,
    conversation_id: String,
    temperature: Option<f64>,
) -> Result<Conversation, String> {
    with_db(&state, |c| {
        db::set_conversation_temperature(c, &conversation_id, temperature)?;
        db::get_conversation(c, &conversation_id)?
            .ok_or(rusqlite::Error::QueryReturnedNoRows)
    })
}

#[tauri::command]
pub fn list_prompt_templates(
    state: State<'_, AppState>,
) -> Result<Vec<db::PromptTemplate>, String> {
    with_db(&state, |c| db::list_prompt_templates(c))
}

#[tauri::command]
pub fn save_prompt_template(
    state: State<'_, AppState>,
    input: db::PromptTemplateInput,
) -> Result<db::PromptTemplate, String> {
    with_db(&state, |c| db::save_prompt_template(c, &input))
}

#[tauri::command]
pub fn delete_prompt_template(state: State<'_, AppState>, id: String) -> Result<(), String> {
    with_db(&state, |c| db::delete_prompt_template(c, &id))
}

#[tauri::command]
pub fn search_messages(
    state: State<'_, AppState>,
    query: String,
    limit: Option<i64>,
) -> Result<Vec<db::MessageSearchHit>, String> {
    let limit = limit.unwrap_or(60).clamp(1, 200);
    with_db(&state, |c| db::search_messages(c, &query, limit))
}

#[tauri::command]
pub fn update_model_context(
    state: State<'_, AppState>,
    id: String,
    context_tokens: Option<i64>,
    max_output_tokens: Option<i64>,
) -> Result<(), String> {
    with_db(&state, |c| {
        c.execute(
            "UPDATE models SET context_tokens = ?1, max_output_tokens = ?2 WHERE id = ?3",
            params![context_tokens, max_output_tokens, id],
        )?;
        Ok(())
    })
}

fn parse_token_label(label: &str) -> Option<i64> {
    let cleaned: String = label
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '.' || *c == ',' || *c == 'K' || *c == 'k' || *c == 'M' || *c == 'm')
        .collect();
    if cleaned.is_empty() {
        return None;
    }
    let (number, multiplier) = match cleaned.chars().last() {
        Some('K') | Some('k') => (&cleaned[..cleaned.len() - 1], 1_000.0),
        Some('M') | Some('m') => (&cleaned[..cleaned.len() - 1], 1_000_000.0),
        _ => (cleaned.as_str(), 1.0),
    };
    let number = number.replace(',', ".");
    number
        .parse::<f64>()
        .ok()
        .map(|n| (n * multiplier).round() as i64)
}

fn parse_string_array(window: &str, key: &str) -> Vec<String> {
    let Some(index) = window.find(key) else {
        return Vec::new();
    };
    let rest = &window[index + key.len()..];
    let Some(start) = rest.find('[') else {
        return Vec::new();
    };
    let rest = &rest[start + 1..];
    let Some(end) = rest.find(']') else {
        return Vec::new();
    };
    rest[..end]
        .split(',')
        .filter_map(|part| {
            let part = part.trim();
            part.strip_prefix('"')
                .and_then(|value| value.strip_suffix('"'))
                .map(|value| value.to_string())
        })
        .collect()
}

/// Find the start of the next catalog model entry. Model keys contain a `/`
/// (vendor/model), while price keys such as `input_tokens` do not, so this
/// keeps the whole current entry (including `breakdown`) inside the window.
fn next_model_key(tail: &str) -> usize {
    let mut search = 0;
    while let Some(index) = tail[search..].find("\"key\":\"") {
        let position = search + index;
        let rest = &tail[position + "\"key\":\"".len()..];
        let value: String = rest.chars().take_while(|c| *c != '"').collect();
        if value.contains('/') {
            return position;
        }
        search = position + "\"key\":\"".len();
    }
    tail.len()
}

fn parse_breakdown_price(window: &str, key: &str) -> Option<f64> {
    let breakdown = window.find("\"breakdown\":")?;
    let section = &window[breakdown..];
    let needle = format!("\"key\":\"{key}\"");
    let mut offset = 0;

    while let Some(index) = section[offset..].find(&needle) {
        let position = offset + index;
        let after = &section[position + needle.len()..];
        let end = after.find("\"key\":\"").unwrap_or(after.len());
        let segment = &after[..end];
        if let Some(price_at) = segment.find("\"price\":") {
            let rest = &segment[price_at + "\"price\":".len()..];
            let number: String = rest
                .chars()
                .take_while(|c| {
                    c.is_ascii_digit() || *c == '.' || *c == '-' || *c == 'e' || *c == 'E' || *c == '+'
                })
                .collect();
            if let Ok(value) = number.parse::<f64>() {
                return Some(value);
            }
        }
        offset = position + needle.len();
    }

    None
}

struct CatalogInfo {
    context: Option<i64>,
    output: Option<i64>,
    price_input: Option<f64>,
    price_output: Option<f64>,
    price_cache_read: Option<f64>,
    vision: bool,
    tools: bool,
    reasoning: bool,
    kind: Option<&'static str>,
    category: Option<String>,
}

fn catalog_info(body: &str, model_id: &str) -> Option<CatalogInfo> {
    let unescaped = body.replace("\\\"", "\"");
    let needle = format!("\"key\":\"{model_id}\"");
    let start = unescaped.find(&needle)?;
    let tail = &unescaped[start..];

    // Limit the window to this catalog entry so neighbouring models do not
    // leak modalities or prices into the result.
    let search_from = needle.len();
    let relative_end = next_model_key(&tail[search_from..]);
    let entry_end = (search_from + relative_end).min(tail.len());
    let window = &tail[..entry_end];

    let context = window
        .find("\"contextTokens\":")
        .and_then(|index| {
            let rest = &window[index + "\"contextTokens\":".len()..];
            if rest.starts_with("null") {
                return None;
            }
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            digits.parse::<i64>().ok()
        });

    let output = window
        .find("\"maxOutputLabel\":\"")
        .and_then(|index| {
            let rest = &window[index + "\"maxOutputLabel\":\"".len()..];
            let label: String = rest.chars().take_while(|c| *c != '"').collect();
            parse_token_label(&label)
        });

    let modalities = parse_string_array(window, "\"inputModalities\":");
    let capabilities = parse_string_array(window, "\"capabilities\":");

    let category = window.find("\"category\":\"").and_then(|index| {
        let rest = &window[index + "\"category\":\"".len()..];
        let value: String = rest.chars().take_while(|c| *c != '"').collect();
        if value.is_empty() {
            None
        } else {
            Some(value)
        }
    });

    let kind = category.as_deref().map(|category| match category {
        "text" => "chat",
        "image" => "image",
        _ => "other",
    });

    Some(CatalogInfo {
        context,
        output,
        price_input: parse_breakdown_price(window, "input_tokens"),
        price_output: parse_breakdown_price(window, "output_tokens"),
        price_cache_read: parse_breakdown_price(window, "cache_read_input_tokens"),
        vision: capabilities.iter().any(|c| c == "vision")
            || modalities.iter().any(|m| m == "image"),
        tools: capabilities.iter().any(|c| c == "functions"),
        reasoning: capabilities.iter().any(|c| c == "reasoning"),
        kind,
        category: category.map(|value| {
            if value == "text" {
                "chat".to_string()
            } else {
                value
            }
        }),
    })
}

async fn fetch_proxyapi_catalog(client: &reqwest::Client) -> Result<String, String> {
    client
        .get("https://proxyapi.ru/models/browse")
        .timeout(std::time::Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| format!("catalog request failed: {e}"))?
        .text()
        .await
        .map_err(|e| format!("catalog read failed: {e}"))
}

#[tauri::command]
pub async fn sync_model_context(
    state: State<'_, AppState>,
    provider_id: String,
) -> Result<usize, String> {
    let (base_url, models) = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        let provider = db::get_provider(&conn, &provider_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "provider not found".to_string())?;
        let models = db::list_models(&conn, Some(&provider_id), None)
            .map_err(|e| e.to_string())?;
        (provider.base_url, models)
    };

    if !base_url.to_lowercase().contains("proxyapi.ru") {
        return Err("context catalog is only available for ProxyAPI providers".to_string());
    }

    let body = fetch_proxyapi_catalog(&state.client).await?;

    let mut updated = 0usize;
    {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        for model in models {
            let Some(info) = catalog_info(&body, &model.model_id) else {
                continue;
            };
            let kind = info.kind.unwrap_or(model.kind.as_str());
            conn.execute(
                "UPDATE models
                 SET kind = ?1, vision = ?2, tools = ?3, reasoning = ?4,
                     context_tokens = COALESCE(?5, context_tokens),
                     max_output_tokens = COALESCE(?6, max_output_tokens),
                     price_input = COALESCE(?7, price_input),
                     price_output = COALESCE(?8, price_output),
                     price_cache_read = COALESCE(?9, price_cache_read),
                     category = COALESCE(?10, category)
                 WHERE id = ?11",
                params![
                    kind,
                    if info.vision { 1 } else { 0 },
                    if info.tools { 1 } else { 0 },
                    if info.reasoning { 1 } else { 0 },
                    info.context,
                    info.output,
                    info.price_input,
                    info.price_output,
                    info.price_cache_read,
                    info.category,
                    model.id
                ],
            )
            .map_err(|e| e.to_string())?;
            updated += 1;
        }
    }

    Ok(updated)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CompactResult {
    pub summary: String,
    pub file: String,
    pub messages: usize,
}

const COMPACT_PROMPT: &str = "You are a context compactor for an AI chat client. \
You receive the full transcript of a conversation. Produce a structured Markdown summary in English that \
preserves everything needed to continue the conversation without the original messages. \
Use these sections: Goal, Key facts, Decisions, Technical details, Open questions, Next steps. \
Keep code, identifiers, file names, commands, numbers and URLs exactly as written. \
Do not invent information and do not add commentary outside the summary. \
Output only the Markdown summary.";

#[tauri::command]
pub async fn compact_conversation(
    app: AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<CompactResult, String> {
    let (conv, provider, messages) = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        let conv = db::get_conversation(&conn, &conversation_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "conversation not found".to_string())?;
        let provider_id = conv
            .provider_id
            .clone()
            .ok_or_else(|| "no_provider".to_string())?;
        let provider = db::get_provider(&conn, &provider_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "provider not found".to_string())?;
        let messages =
            db::list_message_path(&conn, &conversation_id).map_err(|e| e.to_string())?;
        (conv, provider, messages)
    };

    if messages.is_empty() {
        return Err("there are no messages to compact".to_string());
    }
    let model = conv
        .model
        .clone()
        .filter(|m| !m.trim().is_empty())
        .ok_or_else(|| "no_model".to_string())?;

    let mut transcript = String::new();
    for m in &messages {
        let role = if m.role == "user" {
            "User"
        } else if m.role == "assistant" {
            "Assistant"
        } else {
            "System"
        };
        transcript.push_str(&format!("\n\n### {role}\n"));
        let mut text = m.content.clone();
        for a in m.attachments.iter().filter(|a| a.kind == "text") {
            text.push_str(&format!("\n\n[file: {}]\n{}", a.name, a.data));
        }
        transcript.push_str(text.trim());
    }
    // Keep the *recent* half: the summary's "open questions / next steps" come
    // from the latest turns, so trimming from the front would drop exactly what
    // matters and describe a stale prefix instead. The budget follows the
    // model's context window instead of a fixed character count.
    let context_tokens = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        db::model_limits(&conn, &provider.id, &model).and_then(|(context, _)| context)
    };
    let budget_chars = context_tokens
        .map(|tokens| (tokens.max(4_000) as f64 * 0.35 * 4.0) as usize)
        .unwrap_or(800_000)
        .clamp(20_000, 800_000);
    let transcript: String = if transcript.chars().count() > budget_chars {
        transcript
            .chars()
            .rev()
            .take(budget_chars)
            .collect::<String>()
            .chars()
            .rev()
            .collect()
    } else {
        transcript
    };

    let summary = complete::complete(
        &state,
        &provider,
        &model,
        Some(COMPACT_PROMPT),
        &format!("Conversation mode: {}\n\nTranscript:\n{}", conv.mode, transcript),
        // No output cap: the provider default is used, so a thinking model
        // cannot spend the whole budget before writing the summary.
        None,
        0.2,
        true,
    )
    .await
    .map_err(|e| format!("compaction {e}"))?;
    if summary.is_empty() {
        return Err("the model returned an empty summary".to_string());
    }

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("contexts");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let prefix = format!("{conversation_id}-");
    let mut next = 1u32;
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(rest) = name.strip_prefix(&prefix) {
                if let Some(number) = rest.strip_suffix(".md") {
                    if let Ok(n) = number.parse::<u32>() {
                        next = next.max(n + 1);
                    }
                }
            }
        }
    }

    let path = dir.join(format!("{prefix}{next}.md"));
    let file_content = format!(
        "# Context compaction {next}\n\n\
         - Conversation: {}\n\
         - Mode: {}\n\
         - Model: {}\n\
         - Messages compacted: {}\n\
         - Created at (unix): {}\n\n\
         ## Summary\n\n{}\n",
        conv.title,
        conv.mode,
        model,
        messages.len(),
        db::now(),
        summary
    );
    std::fs::write(&path, file_content).map_err(|e| e.to_string())?;

    let upto = messages.iter().map(|m| m.created_at).max().unwrap_or(0);
    let upto_id = messages.last().map(|m| m.id.clone()).unwrap_or_default();
    {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE conversations
             SET summary = ?1, summary_upto = ?2, summary_upto_id = ?3,
                 summary_file = ?4, updated_at = ?5
             WHERE id = ?6",
            params![
                summary,
                upto,
                upto_id,
                path.to_string_lossy().to_string(),
                db::now(),
                conversation_id
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(CompactResult {
        summary,
        file: path.to_string_lossy().to_string(),
        messages: messages.len(),
    })
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchConfig {
    pub provider: String,
    pub has_key: bool,
    pub searxng_url: String,
    pub folder_id: String,
    pub keyless: bool,
    pub ready: bool,
}

const SEARCH_SETTING: &str = "search.provider";
const SEARXNG_SETTING: &str = "search.searxng_url";
const YANDEX_FOLDER_SETTING: &str = "search.yandex_folder";

fn read_search_config(state: &State<'_, AppState>) -> Result<SearchConfig, String> {
    let (provider, searxng_url, folder_id) = with_db(state, |c| {
        let provider = db::get_setting(c, SEARCH_SETTING)
            .unwrap_or_else(|| "duckduckgo".to_string());
        let provider = if provider.trim().is_empty() {
            "duckduckgo".to_string()
        } else {
            provider
        };
        Ok((
            provider,
            db::get_setting(c, SEARXNG_SETTING)
                .unwrap_or_else(|| search::DEFAULT_SEARXNG_URL.to_string()),
            db::get_setting(c, YANDEX_FOLDER_SETTING).unwrap_or_default(),
        ))
    })?;
    let keyless = search::is_keyless(&provider);
    let has_key = state::get_search_key().is_some();
    let mut ready = search::is_ready(&provider, has_key, &searxng_url);
    if provider == "yandex" && folder_id.trim().is_empty() {
        ready = false;
    }
    Ok(SearchConfig {
        keyless,
        provider,
        has_key,
        searxng_url,
        folder_id,
        ready,
    })
}

#[tauri::command]
pub fn get_search_config(state: State<'_, AppState>) -> Result<SearchConfig, String> {
    read_search_config(&state)
}

#[tauri::command]
pub fn set_search_config(
    state: State<'_, AppState>,
    provider: String,
    api_key: Option<String>,
    searxng_url: Option<String>,
    folder_id: Option<String>,
) -> Result<SearchConfig, String> {
    let provider = match provider.as_str() {
        "duckduckgo" | "bing" | "searxng" | "yandex" | "tavily" | "brave" | "serper" => {
            provider
        }
        _ => "none".to_string(),
    };

    with_db(&state, |c| db::set_setting(c, SEARCH_SETTING, &provider))?;

    if let Some(url) = searxng_url {
        let url = url.trim();
        let url = if url.is_empty() {
            search::DEFAULT_SEARXNG_URL
        } else {
            url
        };
        with_db(&state, |c| db::set_setting(c, SEARXNG_SETTING, url))?;
    }

    if let Some(folder) = folder_id {
        with_db(&state, |c| {
            db::set_setting(c, YANDEX_FOLDER_SETTING, folder.trim())
        })?;
    }

    if let Some(key) = api_key {
        if let Ok(entry) = keyring::Entry::new(state::KEYRING_SERVICE, state::SEARCH_KEY_USER) {
            if key.trim().is_empty() {
                let _ = entry.delete_credential();
            } else {
                entry
                    .set_password(key.trim())
                    .map_err(|e| format!("could not save search key: {e}"))?;
            }
        }
    }

    read_search_config(&state)
}

#[tauri::command]
pub async fn test_search(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<search::SearchResult>, String> {
    let (provider, key, searxng_url, folder_id) = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        (
            db::get_setting(&conn, SEARCH_SETTING)
                .filter(|value| !value.trim().is_empty())
                .unwrap_or_else(|| "duckduckgo".to_string()),
            state::get_search_key(),
            db::get_setting(&conn, SEARXNG_SETTING)
                .unwrap_or_else(|| search::DEFAULT_SEARXNG_URL.to_string()),
            db::get_setting(&conn, YANDEX_FOLDER_SETTING).unwrap_or_default(),
        )
    };

    if provider == "none" {
        return Err("search provider is not configured".to_string());
    }

    let key = if search::is_keyless(&provider) {
        String::new()
    } else {
        key.ok_or_else(|| "search API key is not configured".to_string())?
    };

    let client = state.client.clone();
    search::web_search(&client, &provider, &key, &searxng_url, &folder_id, &query).await
}

const USD_RATE_SETTING: &str = "pricing.usd_rub";
const USD_RATE_AT_SETTING: &str = "pricing.usd_rub_at";
const RATE_TTL_MS: i64 = 12 * 60 * 60 * 1000;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CurrencyRate {
    pub rate: Option<f64>,
    pub fetched_at: i64,
}

/// RUB per 1 USD. The catalog prices ProxyAPI models in roubles, so English
/// locales need a conversion rate.
async fn fetch_usd_rub(client: &reqwest::Client) -> Option<f64> {
    if let Ok(response) = client
        .get("https://www.cbr-xml-daily.ru/daily_json.js")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
    {
        if response.status().is_success() {
            if let Ok(value) = response.json::<serde_json::Value>().await {
                if let Some(rate) = value["Valute"]["USD"]["Value"].as_f64() {
                    if rate > 1.0 {
                        return Some(rate);
                    }
                }
            }
        }
    }

    if let Ok(response) = client
        .get("https://open.er-api.com/v6/latest/USD")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
    {
        if response.status().is_success() {
            if let Ok(value) = response.json::<serde_json::Value>().await {
                if let Some(rate) = value["rates"]["RUB"].as_f64() {
                    if rate > 1.0 {
                        return Some(rate);
                    }
                }
            }
        }
    }

    None
}

#[tauri::command]
pub async fn get_usd_rub_rate(state: State<'_, AppState>) -> Result<CurrencyRate, String> {
    let (cached, fetched_at) = with_db(&state, |c| {
        Ok((
            db::get_setting(c, USD_RATE_SETTING).and_then(|value| value.parse::<f64>().ok()),
            db::get_setting(c, USD_RATE_AT_SETTING)
                .and_then(|value| value.parse::<i64>().ok())
                .unwrap_or(0),
        ))
    })?;

    let now = db::now();
    if let Some(rate) = cached {
        if now - fetched_at < RATE_TTL_MS {
            return Ok(CurrencyRate {
                rate: Some(rate),
                fetched_at,
            });
        }
    }

    if let Some(rate) = fetch_usd_rub(&state.client).await {
        with_db(&state, |c| {
            db::set_setting(c, USD_RATE_SETTING, &rate.to_string())?;
            db::set_setting(c, USD_RATE_AT_SETTING, &now.to_string())?;
            Ok(())
        })?;
        return Ok(CurrencyRate {
            rate: Some(rate),
            fetched_at: now,
        });
    }

    Ok(CurrencyRate {
        rate: cached,
        fetched_at,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechAudio {
    pub audio: String,
    pub mime: String,
}

fn parse_data_uri(data: &str) -> Result<(String, Vec<u8>), String> {
    let rest = data
        .strip_prefix("data:")
        .ok_or_else(|| "expected a data URI".to_string())?;
    let (meta, payload) = rest
        .split_once(',')
        .ok_or_else(|| "malformed data URI".to_string())?;
    let mime = meta
        .split(';')
        .next()
        .unwrap_or("application/octet-stream")
        .to_string();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| format!("could not decode audio: {e}"))?;
    Ok((mime, bytes))
}

fn speech_provider(state: &State<'_, AppState>, provider_id: &str) -> Result<(String, String, String), String> {
    let provider = with_db(state, |c| db::get_provider(c, provider_id))?
        .ok_or_else(|| "provider not found".to_string())?;
    if provider.kind != "openai" {
        return Err("speech endpoints are only available for OpenAI-compatible providers".to_string());
    }
    let key = state::get_api_key(provider_id)
        .ok_or_else(|| "API key is not configured".to_string())?;
    Ok((provider.base_url, provider.kind, key))
}

#[tauri::command]
pub async fn synthesize_speech(
    state: State<'_, AppState>,
    provider_id: String,
    model: String,
    text: String,
    voice: String,
) -> Result<SpeechAudio, String> {
    if text.trim().is_empty() {
        return Err("text is empty".to_string());
    }
    let (base_url, _, key) = speech_provider(&state, &provider_id)?;
    let url = format!(
        "{}/audio/speech",
        base_url.trim().trim_end_matches('/')
    );
    let body = serde_json::json!({
        "model": model,
        "input": text,
        "voice": if voice.trim().is_empty() { "alloy" } else { voice.trim() },
        "response_format": "mp3"
    });
    let response = state
        .client
        .post(url)
        .bearer_auth(key)
        .json(&body)
        .timeout(std::time::Duration::from_secs(120))
        .send()
        .await
        .map_err(|e| format!("speech request failed: {e}"))?;
    let status = response.status();
    let bytes = response.bytes().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "speech HTTP {}: {}",
            status.as_u16(),
            String::from_utf8_lossy(&bytes).chars().take(400).collect::<String>()
        ));
    }
    if bytes.is_empty() {
        return Err("speech provider returned no audio".to_string());
    }
    let audio = format!(
        "data:audio/mpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    );
    Ok(SpeechAudio {
        audio,
        mime: "audio/mpeg".to_string(),
    })
}

#[tauri::command]
pub async fn transcribe_audio(
    state: State<'_, AppState>,
    provider_id: String,
    model: String,
    audio: String,
    filename: String,
) -> Result<String, String> {
    let (mime, bytes) = parse_data_uri(&audio)?;
    if bytes.is_empty() {
        return Err("audio file is empty".to_string());
    }
    let (base_url, _, key) = speech_provider(&state, &provider_id)?;
    let url = format!(
        "{}/audio/transcriptions",
        base_url.trim().trim_end_matches('/')
    );
    let name = if filename.trim().is_empty() {
        "audio.mp3".to_string()
    } else {
        filename
    };
    let part = reqwest::multipart::Part::bytes(bytes)
        .file_name(name)
        .mime_str(&mime)
        .map_err(|e| e.to_string())?;
    let form = reqwest::multipart::Form::new()
        .text("model", model)
        .part("file", part);
    let response = state
        .client
        .post(url)
        .bearer_auth(key)
        .multipart(form)
        .timeout(std::time::Duration::from_secs(180))
        .send()
        .await
        .map_err(|e| format!("transcription request failed: {e}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "transcription HTTP {}: {}",
            status.as_u16(),
            text.chars().take(400).collect::<String>()
        ));
    }
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "unexpected transcription response".to_string())?;
    Ok(value["text"].as_str().unwrap_or("").trim().to_string())
}

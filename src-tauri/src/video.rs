use std::time::Duration;

use base64::Engine;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

use crate::db;
use crate::state::{self, AppState};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VideoResult {
    pub file: String,
    pub mime: String,
}

fn media_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("media");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn find_string(value: &Value, keys: &[&str]) -> Option<String> {
    for key in keys {
        if let Some(text) = value.get(*key).and_then(|v| v.as_str()) {
            if !text.trim().is_empty() {
                return Some(text.to_string());
            }
        }
    }
    for container in ["data", "output", "result", "video"] {
        if let Some(nested) = value.get(container) {
            if nested.is_array() {
                if let Some(first) = nested.get(0) {
                    if let Some(found) = find_string(first, keys) {
                        return Some(found);
                    }
                }
            } else if nested.is_object() {
                if let Some(found) = find_string(nested, keys) {
                    return Some(found);
                }
            }
        }
    }
    None
}

fn job_id(value: &Value) -> Option<String> {
    for key in ["id", "job_id", "jobId", "task_id", "taskId", "request_id"] {
        if let Some(id) = value.get(key).and_then(|v| v.as_str()) {
            if !id.trim().is_empty() {
                return Some(id.to_string());
            }
        }
    }
    if let Some(data) = value.get("data").and_then(|v| v.as_object()) {
        if let Some(id) = data.get("id").and_then(|v| v.as_str()) {
            return Some(id.to_string());
        }
    }
    None
}

fn status_of(value: &Value) -> String {
    find_string(value, &["status", "state"])
        .unwrap_or_default()
        .to_ascii_lowercase()
}

fn is_done(status: &str) -> bool {
    matches!(
        status,
        "completed" | "succeeded" | "success" | "done" | "finished" | "ready"
    )
}

fn is_failed(status: &str) -> bool {
    matches!(status, "failed" | "error" | "cancelled" | "canceled" | "rejected")
}

async fn poll_job(
    state: &AppState,
    base: &str,
    provider_id: &str,
    id: &str,
    kind: &str,
) -> Result<Value, String> {
    let urls = [
        format!("{base}/videos/generations/{id}"),
        format!("{base}/videos/{id}"),
        format!("{base}/videos/generations/{id}/status"),
    ];
    for _ in 0..120 {
        for url in &urls {
            let mut request = state.client.get(url);
            if let Some(key) = state::get_api_key(provider_id) {
                if kind == "anthropic" {
                    request = request.header("x-api-key", key);
                } else {
                    request = request.bearer_auth(key);
                }
            }
            let response = match request.timeout(Duration::from_secs(60)).send().await {
                Ok(response) => response,
                Err(_) => continue,
            };
            if !response.status().is_success() {
                continue;
            }
            let value: Value = match response.json().await {
                Ok(value) => value,
                Err(_) => continue,
            };
            let status = status_of(&value);
            if is_failed(&status) {
                return Err(format!("video generation failed: {status}"));
            }
            if is_done(&status) || find_string(&value, &["url", "video_url", "output_url"]).is_some()
            {
                return Ok(value);
            }
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
    Err("video generation timed out".to_string())
}

#[tauri::command]
pub async fn generate_video(
    app: AppHandle,
    state: State<'_, AppState>,
    provider_id: String,
    model: String,
    prompt: String,
    duration: Option<u32>,
    size: Option<String>,
    image: Option<String>,
) -> Result<VideoResult, String> {
    if prompt.trim().is_empty() {
        return Err("prompt is empty".to_string());
    }
    if model.trim().is_empty() {
        return Err("video model is empty".to_string());
    }
    let provider = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        db::get_provider(&conn, &provider_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "provider not found".to_string())?
    };
    let base = provider.base_url.trim().trim_end_matches('/').to_string();

    let mut body = json!({
        "model": model,
        "prompt": prompt,
        "duration": duration.unwrap_or(5),
    });
    if let Some(size) = size.filter(|s| !s.trim().is_empty()) {
        body["size"] = json!(size);
    }
    if let Some(image) = image.filter(|s| !s.trim().is_empty()) {
        body["image"] = json!(image);
    }

    let url = format!("{base}/videos/generations");
    let mut request = state.client.post(&url).json(&body);
    if let Some(key) = state::get_api_key(&provider_id) {
        request = request.bearer_auth(key);
    }
    let response = request
        .timeout(Duration::from_secs(180))
        .send()
        .await
        .map_err(|e| format!("video request failed: {e}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "video HTTP {}: {}",
            status.as_u16(),
            text.chars().take(600).collect::<String>()
        ));
    }
    let mut value: Value =
        serde_json::from_str(&text).map_err(|_| "unexpected video response".to_string())?;

    // Direct URL?
    let mut download_url = find_string(&value, &["url", "video_url", "output_url"]);
    let mut b64 = find_string(&value, &["b64_json", "b64", "video_base64"]);

    if download_url.is_none() && b64.is_none() {
        let id = job_id(&value).ok_or_else(|| "video job id is missing".to_string())?;
        value = poll_job(&state, &base, &provider_id, &id, &provider.kind).await?;
        download_url = find_string(&value, &["url", "video_url", "output_url"]);
        b64 = find_string(&value, &["b64_json", "b64", "video_base64"]);
    }

    let bytes = if let Some(b64) = b64 {
        base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("invalid video data: {e}"))?
    } else if let Some(link) = download_url {
        let mut request = state.client.get(&link);
        if let Some(key) = state::get_api_key(&provider_id) {
            request = request.bearer_auth(key);
        }
        let response = request
            .timeout(Duration::from_secs(300))
            .send()
            .await
            .map_err(|e| format!("video download failed: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("video download HTTP {}", response.status().as_u16()));
        }
        response
            .bytes()
            .await
            .map_err(|e| format!("video download failed: {e}"))?
            .to_vec()
    } else {
        return Err("the provider did not return a video".to_string());
    };

    let file = media_dir(&app)?.join(format!("video-{}.mp4", uuid::Uuid::new_v4()));
    std::fs::write(&file, &bytes).map_err(|e| e.to_string())?;
    Ok(VideoResult {
        file: file.to_string_lossy().to_string(),
        mime: "video/mp4".to_string(),
    })
}

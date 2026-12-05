use serde::Serialize;
use serde_json::json;
use tauri::State;

use crate::db;
use crate::state::{self, AppState};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedImage {
    pub b64_json: String,
    pub revised_prompt: Option<String>,
}

#[tauri::command]
pub async fn generate_image(
    state: State<'_, AppState>,
    provider_id: String,
    model: String,
    prompt: String,
    size: String,
) -> Result<GeneratedImage, String> {
    if prompt.trim().is_empty() {
        return Err("prompt is empty".to_string());
    }
    if model.trim().is_empty() {
        return Err("image model is empty".to_string());
    }

    let base_url = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        db::get_provider(&conn, &provider_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "provider not found".to_string())?
            .base_url
    };

    let api_key = state::get_api_key(&provider_id);
    let client = state.client.clone();
    let url = format!(
        "{}/images/generations",
        base_url.trim().trim_end_matches('/')
    );

    let body = json!({
        "model": model.trim(),
        "prompt": prompt,
        "size": size,
        "n": 1,
    });

    let mut request = client
        .post(&url)
        .timeout(std::time::Duration::from_secs(300))
        .json(&body);
    if let Some(key) = api_key {
        request = request.bearer_auth(key);
    }

    let response = request
        .send()
        .await
        .map_err(|e| format!("connection failed: {e}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();

    if !status.is_success() {
        let short: String = text.chars().take(600).collect();
        return Err(format!("HTTP {}: {}", status.as_u16(), short));
    }

    let value: serde_json::Value = serde_json::from_str(&text).map_err(|_| {
        let short: String = text.chars().take(300).collect();
        format!("unexpected response: {short}")
    })?;

    let item = &value["data"][0];
    let b64_json = item["b64_json"]
        .as_str()
        .or_else(|| item["b64"].as_str())
        .ok_or_else(|| "provider returned no image data".to_string())?;

    Ok(GeneratedImage {
        b64_json: b64_json.to_string(),
        revised_prompt: item["revised_prompt"].as_str().map(|s| s.to_string()),
    })
}

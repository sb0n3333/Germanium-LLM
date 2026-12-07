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
        // DALL·E 3 and most compatible gateways default to a URL; ask for
        // base64 explicitly and fall back to downloading the URL below.
        "response_format": "b64_json",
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
    if let Some(b64_json) = item["b64_json"]
        .as_str()
        .or_else(|| item["b64"].as_str())
    {
        return Ok(GeneratedImage {
            b64_json: b64_json.to_string(),
            revised_prompt: item["revised_prompt"].as_str().map(|s| s.to_string()),
        });
    }

    // Some gateways ignore `response_format` and return a URL instead.
    if let Some(url) = item["url"].as_str().filter(|url| url.starts_with("http")) {
        let response = client
            .get(url)
            .timeout(std::time::Duration::from_secs(120))
            .send()
            .await
            .map_err(|e| format!("could not download the generated image: {e}"))?;
        if !response.status().is_success() {
            return Err(format!(
                "could not download the generated image: HTTP {}",
                response.status().as_u16()
            ));
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|e| format!("could not read the generated image: {e}"))?;
        use base64::Engine as _;
        return Ok(GeneratedImage {
            b64_json: base64::engine::general_purpose::STANDARD.encode(bytes),
            revised_prompt: item["revised_prompt"].as_str().map(|s| s.to_string()),
        });
    }

    Err("provider returned no image data".to_string())
}

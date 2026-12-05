use serde_json::{json, Value};

use crate::db::Provider;
use crate::state::{self, AppState};
use crate::vertex;

/// One-shot, non-streaming completion shared by background tasks, decision
/// workflows and compaction. Returns the assistant text.
pub async fn complete(
    state: &AppState,
    provider: &Provider,
    model: &str,
    system: Option<&str>,
    prompt: &str,
    max_tokens: u32,
    temperature: f32,
) -> Result<String, String> {
    let base = provider.base_url.trim().trim_end_matches('/');
    match provider.kind.as_str() {
        "openai" => {
            let url = format!("{base}/chat/completions");
            let mut messages: Vec<Value> = Vec::new();
            if let Some(system) = system.filter(|s| !s.trim().is_empty()) {
                messages.push(json!({ "role": "system", "content": system }));
            }
            messages.push(json!({ "role": "user", "content": prompt }));
            let body = json!({
                "model": model,
                "stream": false,
                "temperature": temperature,
                "max_tokens": max_tokens,
                "messages": messages,
            });
            let mut request = state.client.post(&url).json(&body);
            if let Some(key) = state::get_api_key(&provider.id) {
                request = request.bearer_auth(key);
            }
            let value = send_json(request).await?;
            Ok(value["choices"][0]["message"]["content"]
                .as_str()
                .unwrap_or("")
                .trim()
                .to_string())
        }
        "anthropic" => {
            let url = format!("{base}/v1/messages");
            let mut body = json!({
                "model": model,
                "max_tokens": max_tokens,
                "temperature": temperature,
                "messages": [{ "role": "user", "content": prompt }],
            });
            if let Some(system) = system.filter(|s| !s.trim().is_empty()) {
                body["system"] = json!(system);
            }
            let mut request = state
                .client
                .post(&url)
                .header("anthropic-version", "2023-06-01")
                .json(&body);
            if let Some(key) = state::get_api_key(&provider.id) {
                request = request.header("x-api-key", key);
            }
            let value = send_json(request).await?;
            Ok(value["content"]
                .as_array()
                .map(|parts| {
                    parts
                        .iter()
                        .filter_map(|part| part["text"].as_str())
                        .collect::<Vec<_>>()
                        .join("")
                })
                .unwrap_or_default()
                .trim()
                .to_string())
        }
        "gemini" => {
            let url = format!("{base}/models/{model}:generateContent");
            let mut body = json!({
                "contents": [{ "role": "user", "parts": [{ "text": prompt }] }],
                "generationConfig": {
                    "maxOutputTokens": max_tokens,
                    "temperature": temperature,
                },
            });
            if let Some(system) = system.filter(|s| !s.trim().is_empty()) {
                body["systemInstruction"] = json!({ "parts": [{ "text": system }] });
            }
            let mut request = state.client.post(&url).json(&body);
            if let Some(key) = state::get_api_key(&provider.id) {
                request = request.header("x-goog-api-key", key);
            }
            let value = send_json(request).await?;
            Ok(gemini_text(&value))
        }
        "vertex" => {
            let config = {
                let conn = state.db.lock().map_err(|e| e.to_string())?;
                vertex::load_config(&conn, &provider.id)
                    .ok_or_else(|| "the Vertex AI provider is not configured".to_string())?
            };
            let model_name = model
                .trim()
                .trim_start_matches("models/")
                .strip_prefix("publishers/google/models/")
                .unwrap_or(model)
                .to_string();
            let url = format!(
                "{}/publishers/google/models/{}:generateContent",
                vertex::endpoint_base(&config),
                model_name
            );
            let mut body = json!({
                "contents": [{ "role": "user", "parts": [{ "text": prompt }] }],
                "generationConfig": {
                    "maxOutputTokens": max_tokens,
                    "temperature": temperature,
                },
            });
            if let Some(system) = system.filter(|s| !s.trim().is_empty()) {
                body["systemInstruction"] = json!({ "parts": [{ "text": system }] });
            }
            let token = vertex::access_token(
                &state.client,
                &state.vertex_tokens,
                &provider.id,
                &config,
                false,
            )
            .await?;
            let request = state.client.post(&url).bearer_auth(token).json(&body);
            let value = send_json(request).await?;
            Ok(gemini_text(&value))
        }
        other => Err(format!("provider kind '{other}' is not supported")),
    }
}

fn gemini_text(value: &Value) -> String {
    value["candidates"][0]["content"]["parts"]
        .as_array()
        .map(|parts| {
            parts
                .iter()
                .filter_map(|part| part["text"].as_str())
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default()
        .trim()
        .to_string()
}

async fn send_json(request: reqwest::RequestBuilder) -> Result<Value, String> {
    let response = request
        .timeout(std::time::Duration::from_secs(300))
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "HTTP {}: {}",
            status.as_u16(),
            text.chars().take(600).collect::<String>()
        ));
    }
    serde_json::from_str(&text).map_err(|_| "unexpected response from the provider".to_string())
}

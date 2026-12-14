use serde_json::{json, Value};

use crate::db::Provider;
use crate::state::{self, AppState};
use crate::vertex;

/// One-shot, non-streaming completion shared by background tasks, decision
/// workflows and compaction. Returns the assistant text.
///
/// `max_tokens` is optional: proxied/OpenAI-compatible endpoints use their own
/// default when it is absent, and a hard cap is exactly what made reasoning
/// models return an empty answer. Anthropic still requires it.
pub async fn complete(
    state: &AppState,
    provider: &Provider,
    model: &str,
    system: Option<&str>,
    prompt: &str,
    max_tokens: Option<u32>,
    temperature: f32,
    reasoning_off: bool,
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
            let mut body = json!({
                "model": model,
                "stream": false,
                "temperature": temperature,
                "messages": messages,
            });
            if let Some(max) = max_tokens {
                body["max_tokens"] = json!(max);
            }
            let choice = if reasoning_off {
                Some(crate::chat::apply_reasoning_off(state, &mut body, base, model))
            } else {
                None
            };
            let send = |body: Value| {
                let mut request = state.client.post(&url).json(&body);
                if let Some(key) = state::get_api_key(&provider.id) {
                    request = request.bearer_auth(key);
                }
                async move { send_json(request).await }
            };
            let mut outcome = send(body.clone()).await;
            if let Some(choice) = choice {
                // Walk the endpoint's other known switches before giving up: a
                // gateway that does not understand this one answers HTTP 400.
                for next in crate::chat::reasoning_off_fallbacks(
                    &crate::chat::reasoning_off_candidates(base),
                    choice,
                ) {
                    if !matches!(&outcome, Err(error) if error.starts_with("HTTP 400")) {
                        break;
                    }
                    let mut retry = body.clone();
                    crate::chat::strip_reasoning_fields(&mut retry);
                    next.apply(&mut retry);
                    outcome = send(retry).await;
                    if outcome.is_ok() {
                        if let Ok(conn) = state.db.lock() {
                            crate::chat::set_reasoning_off_choice(&conn, base, next);
                        }
                        break;
                    }
                }
            }
            let value = outcome?;
            let choice = &value["choices"][0];
            let message = &choice["message"];
            let text = message["content"].as_str().unwrap_or("").trim().to_string();
            if text.is_empty() {
                return Err(empty_reply_diagnostic(
                    choice["finish_reason"].as_str().unwrap_or("unknown"),
                    value["usage"]["completion_tokens"].as_i64().unwrap_or(0),
                    message["reasoning_content"]
                        .as_str()
                        .or_else(|| message["reasoning"].as_str())
                        .map(|reasoning| reasoning.chars().count())
                        .unwrap_or(0),
                ));
            }
            Ok(text)
        }
        "anthropic" => {
            let url = format!("{base}/v1/messages");
            // Anthropic requires max_tokens; there is no provider default.
            let max = max_tokens.unwrap_or(8192).max(1024);
            let mut body = json!({
                "model": model,
                "max_tokens": max,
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
            let text = value["content"]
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
                .to_string();
            if text.is_empty() {
                return Err(empty_reply_diagnostic(
                    value["stop_reason"].as_str().unwrap_or("unknown"),
                    value["usage"]["output_tokens"].as_i64().unwrap_or(0),
                    0,
                ));
            }
            Ok(text)
        }
        "gemini" => {
            let url = format!("{base}/models/{model}:generateContent");
            let value = send_gemini(state, provider, &url, None, system, prompt, max_tokens, temperature, reasoning_off).await?;
            finish_gemini(&value)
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
            let value = send_gemini(
                state,
                provider,
                &url,
                Some(&config),
                system,
                prompt,
                max_tokens,
                temperature,
                reasoning_off,
            )
            .await?;
            finish_gemini(&value)
        }
        other => Err(format!("provider kind '{other}' is not supported")),
    }
}

fn empty_reply_diagnostic(finish: &str, completion_tokens: i64, reasoning_chars: usize) -> String {
    if reasoning_chars > 0 {
        format!(
            "the model returned no text (finish_reason={finish}, completion_tokens={completion_tokens}, \
             {reasoning_chars} reasoning chars). Its thinking budget consumed the whole reply; retry with \
             reasoning off or without a token cap."
        )
    } else {
        format!(
            "the model returned no text (finish_reason={finish}, completion_tokens={completion_tokens})"
        )
    }
}

#[allow(clippy::too_many_arguments)]
async fn send_gemini(
    state: &AppState,
    provider: &Provider,
    url: &str,
    config: Option<&vertex::VertexConfig>,
    system: Option<&str>,
    prompt: &str,
    max_tokens: Option<u32>,
    temperature: f32,
    reasoning_off: bool,
) -> Result<Value, String> {
    let mut body = json!({
        "contents": [{ "role": "user", "parts": [{ "text": prompt }] }],
    });
    if let Some(system) = system.filter(|s| !s.trim().is_empty()) {
        body["systemInstruction"] = json!({ "parts": [{ "text": system }] });
    }
    let mut generation = json!({ "temperature": temperature });
    if let Some(max) = max_tokens {
        generation["maxOutputTokens"] = json!(max);
    }
    if reasoning_off {
        generation["thinkingConfig"] = json!({ "thinkingBudget": 0 });
    }
    body["generationConfig"] = generation;

    let mut attempt = 0;
    loop {
        let mut request = state.client.post(url).json(&body);
        if let Some(config) = config {
            let token = vertex::access_token(
                &state.client,
                &state.vertex_tokens,
                &provider.id,
                config,
                attempt > 0,
            )
            .await?;
            request = request.bearer_auth(token);
        } else if let Some(key) = state::get_api_key(&provider.id) {
            request = request.header("x-goog-api-key", key);
        }
        match send_json(request).await {
            Ok(value) => return Ok(value),
            // Older Gemini models reject thinkingConfig outright; drop it once.
            Err(error)
                if attempt == 0
                    && error.starts_with("HTTP 400")
                    && body["generationConfig"].get("thinkingConfig").is_some() =>
            {
                attempt = 1;
                if let Some(config) = body["generationConfig"].as_object_mut() {
                    config.remove("thinkingConfig");
                }
            }
            Err(error) => return Err(error),
        }
    }
}

fn finish_gemini(value: &Value) -> Result<String, String> {
    let candidate = &value["candidates"][0];
    let text = candidate["content"]["parts"]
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
        .to_string();
    if text.is_empty() {
        return Err(empty_reply_diagnostic(
            candidate["finishReason"].as_str().unwrap_or("unknown"),
            value["usageMetadata"]["candidatesTokenCount"]
                .as_i64()
                .unwrap_or(0),
            0,
        ));
    }
    Ok(text)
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

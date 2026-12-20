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
    reference: Option<String>,
    reference_name: Option<String>,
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
    let base = base_url.trim().trim_end_matches('/');
    let reference = reference.filter(|value| !value.trim().is_empty());
    let has_reference = reference.is_some();

    let mut request = if let Some(data) = reference {
        let (mime, bytes) = parse_image_data_uri(&data)?;
        let filename = reference_file_name(reference_name.as_deref(), &mime);
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(filename)
            .mime_str(&mime)
            .map_err(|e| format!("invalid reference image: {e}"))?;
        let form = reqwest::multipart::Form::new()
            .text("model", model.trim().to_string())
            .text("prompt", prompt)
            .text("size", size)
            .text("n", "1")
            // DALL·E 3 and most compatible gateways default to a URL; ask for
            // base64 explicitly and fall back to downloading the URL below.
            .text("response_format", "b64_json")
            .part("image", part);
        client
            .post(format!("{base}/images/edits"))
            .timeout(std::time::Duration::from_secs(300))
            .multipart(form)
    } else {
        let body = json!({
            "model": model.trim(),
            "prompt": prompt,
            "size": size,
            "n": 1,
            // DALL·E 3 and most compatible gateways default to a URL; ask for
            // base64 explicitly and fall back to downloading the URL below.
            "response_format": "b64_json",
        });
        client
            .post(format!("{base}/images/generations"))
            .timeout(std::time::Duration::from_secs(300))
            .json(&body)
    };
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
        if has_reference {
            if status.as_u16() == 404 || status.as_u16() == 405 {
                return Err(format!(
                    "provider does not support reference images (HTTP {}): {}",
                    status.as_u16(),
                    short
                ));
            }
        }
        return Err(format!("HTTP {}: {}", status.as_u16(), short));
    }

    let value: serde_json::Value = serde_json::from_str(&text).map_err(|_| {
        let short: String = text.chars().take(300).collect();
        format!("unexpected response: {short}")
    })?;

    decode_image_response(&client, &value).await
}

fn parse_image_data_uri(data: &str) -> Result<(String, Vec<u8>), String> {
    let rest = data
        .strip_prefix("data:")
        .ok_or_else(|| "expected a data URI".to_string())?;
    let (meta, payload) = rest
        .split_once(',')
        .ok_or_else(|| "malformed data URI".to_string())?;
    let mime = meta
        .split(';')
        .next()
        .filter(|value| value.starts_with("image/"))
        .unwrap_or("image/png")
        .to_string();
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| format!("could not decode reference image: {e}"))?;
    if bytes.is_empty() {
        return Err("reference image is empty".to_string());
    }
    Ok((mime, bytes))
}

fn reference_file_name(name: Option<&str>, mime: &str) -> String {
    if let Some(clean) = name
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        // Keep only the base name so a path from the UI can never leak in.
        return clean
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or("reference.png")
            .to_string();
    }
    let extension = match mime {
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "png",
    };
    format!("reference.{extension}")
}

async fn decode_image_response(
    client: &reqwest::Client,
    value: &serde_json::Value,
) -> Result<GeneratedImage, String> {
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

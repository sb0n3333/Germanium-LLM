//! Google Vertex AI support: service account storage, RS256 JWT signing and
//! OAuth2 access-token caching. Model requests reuse the Gemini adapter.
//!
//! Per-provider configuration lives in `settings["vertex.<providerId>"]` as
//! JSON, so no database schema change is required. The service account key
//! itself is copied to `%APPDATA%\\com.sb0n3.germanium\\vertex\\<id>.json` and
//! is never written to the database.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::db;

pub const SETTING_PREFIX: &str = "vertex.";
pub const DEFAULT_LOCATION: &str = "us-central1";
const CLOUD_PLATFORM_SCOPE: &str = "https://www.googleapis.com/auth/cloud-platform";
const DEFAULT_TOKEN_URI: &str = "https://oauth2.googleapis.com/token";

/// Curated Vertex AI Gemini models. Vertex does not expose the AI Studio
/// `/models` list, so the provider ships a small stable catalog and also lets
/// the user add any model id manually.
pub const CURATED_MODELS: &[(&str, i64, i64)] = &[
    ("gemini-2.5-pro", 1_048_576, 65_536),
    ("gemini-2.5-flash", 1_048_576, 65_536),
    ("gemini-2.5-flash-lite", 1_048_576, 65_536),
    ("gemini-2.0-flash", 1_048_576, 8_192),
    ("gemini-2.0-flash-lite", 1_048_576, 8_192),
    ("gemini-1.5-pro", 2_097_152, 8_192),
    ("gemini-1.5-flash", 1_048_576, 8_192),
    ("gemini-1.5-flash-8b", 1_048_576, 8_192),
];

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VertexConfig {
    pub project: String,
    pub location: String,
    pub service_account_file: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VertexConfigView {
    pub project: String,
    pub location: String,
    pub filename: String,
    pub has_service_account: bool,
}

#[derive(Deserialize)]
struct ServiceAccountFile {
    #[serde(default)]
    project_id: String,
    #[serde(default)]
    client_email: String,
    #[serde(default)]
    private_key: String,
    #[serde(default)]
    token_uri: String,
    #[serde(default)]
    r#type: String,
}

pub struct ServiceAccount {
    pub project_id: String,
    pub client_email: String,
    pub private_key: String,
    pub token_uri: String,
}

#[derive(Clone)]
pub struct CachedToken {
    pub token: String,
    pub expires_at: i64,
}

pub type TokenCache = Arc<Mutex<HashMap<String, CachedToken>>>;

#[derive(Serialize)]
struct JwtClaims {
    iss: String,
    scope: String,
    aud: String,
    iat: i64,
    exp: i64,
}

fn unix_now() -> Result<i64, String> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_secs() as i64)
        .map_err(|_| "the system clock is set before 1970".to_string())
}

fn setting_key(provider_id: &str) -> String {
    format!("{SETTING_PREFIX}{provider_id}")
}

pub fn config_path(app_data_dir: &Path, provider_id: &str) -> PathBuf {
    // Provider ids are app-generated UUIDs, but never trust them in a file name:
    // separators, `..` and absolute paths would escape the vertex directory.
    let safe: String = provider_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let safe = if safe.is_empty() {
        "vertex".to_string()
    } else {
        safe
    };
    app_data_dir.join("vertex").join(format!("{safe}.json"))
}

pub fn load_config(conn: &rusqlite::Connection, provider_id: &str) -> Option<VertexConfig> {
    let raw = db::get_setting(conn, &setting_key(provider_id))?;
    serde_json::from_str::<VertexConfig>(&raw).ok()
}

fn save_config(
    conn: &rusqlite::Connection,
    provider_id: &str,
    config: &VertexConfig,
) -> Result<(), String> {
    let raw = serde_json::to_string(config).map_err(|e| e.to_string())?;
    db::set_setting(conn, &setting_key(provider_id), &raw).map_err(|e| e.to_string())
}

pub fn parse_service_account(raw: &str) -> Result<ServiceAccount, String> {
    let file: ServiceAccountFile = serde_json::from_str(raw)
        .map_err(|e| format!("invalid service account JSON: {e}"))?;
    if !file.r#type.is_empty() && file.r#type != "service_account" {
        return Err("the selected JSON is not a service account key".to_string());
    }
    if file.project_id.trim().is_empty() {
        return Err("the service account JSON has no project_id".to_string());
    }
    if file.client_email.trim().is_empty() || file.private_key.trim().is_empty() {
        return Err("the service account JSON is missing client_email or private_key".to_string());
    }
    Ok(ServiceAccount {
        project_id: file.project_id.trim().to_string(),
        client_email: file.client_email.trim().to_string(),
        private_key: file.private_key,
        token_uri: if file.token_uri.trim().is_empty() {
            DEFAULT_TOKEN_URI.to_string()
        } else {
            file.token_uri.trim().to_string()
        },
    })
}

pub fn load_service_account(config: &VertexConfig) -> Result<ServiceAccount, String> {
    let raw = std::fs::read_to_string(&config.service_account_file)
        .map_err(|e| format!("could not read the service account file: {e}"))?;
    parse_service_account(&raw)
}

/// Validate the service account JSON, persist it next to the database with
/// restrictive permissions and remember the project/location in settings.
pub fn save_service_account(
    conn: &rusqlite::Connection,
    app_data_dir: &Path,
    provider_id: &str,
    raw: &str,
    location: &str,
) -> Result<VertexConfig, String> {
    let account = parse_service_account(raw)?;
    let dir = app_data_dir.join("vertex");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = config_path(app_data_dir, provider_id);
    std::fs::write(&path, raw).map_err(|e| format!("could not save the service account: {e}"))?;

    // Tighten access where the platform supports it. On Windows the file lives
    // under the per-user roaming profile, which is already user-scoped.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }

    let config = VertexConfig {
        project: account.project_id,
        location: normalise_location(location),
        service_account_file: path.to_string_lossy().to_string(),
    };
    save_config(conn, provider_id, &config)?;
    Ok(config)
}

/// Keep the existing service account file but update the project/location.
pub fn update_config(
    conn: &rusqlite::Connection,
    provider_id: &str,
    project: Option<&str>,
    location: &str,
) -> Result<Option<VertexConfig>, String> {
    let Some(mut config) = load_config(conn, provider_id) else {
        return Ok(None);
    };
    if let Some(project) = project.map(str::trim).filter(|value| !value.is_empty()) {
        config.project = project.to_string();
    }
    config.location = normalise_location(location);
    save_config(conn, provider_id, &config)?;
    Ok(Some(config))
}

pub fn normalise_location(location: &str) -> String {
    let value = location.trim();
    if value.is_empty() {
        DEFAULT_LOCATION.to_string()
    } else {
        value.to_string()
    }
}

pub fn view(config: &VertexConfig) -> VertexConfigView {
    let filename = Path::new(&config.service_account_file)
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    let has_service_account = std::path::Path::new(&config.service_account_file).is_file();
    VertexConfigView {
        project: config.project.clone(),
        location: config.location.clone(),
        filename,
        has_service_account,
    }
}

pub fn remove(conn: &rusqlite::Connection, app_data_dir: &Path, provider_id: &str) {
    if let Some(config) = load_config(conn, provider_id) {
        // Only delete the key file we recorded for this provider, never an
        // arbitrary path that ended up in the settings JSON.
        let recorded = PathBuf::from(&config.service_account_file);
        if recorded == config_path(app_data_dir, provider_id)
            || recorded.starts_with(app_data_dir.join("vertex"))
        {
            let _ = std::fs::remove_file(recorded);
        }
    }
    let _ = std::fs::remove_file(config_path(app_data_dir, provider_id));
    let _ = conn.execute(
        "DELETE FROM settings WHERE key = ?1",
        rusqlite::params![setting_key(provider_id)],
    );
}

fn build_jwt(account: &ServiceAccount) -> Result<String, String> {
    let now = unix_now()?;
    let claims = JwtClaims {
        iss: account.client_email.clone(),
        scope: CLOUD_PLATFORM_SCOPE.to_string(),
        aud: account.token_uri.clone(),
        iat: now - 60,
        // Leave a margin: a local clock slightly ahead of Google's makes an
        // exact 3600s assertion invalid.
        exp: now + 3300,
    };
    let key = jsonwebtoken::EncodingKey::from_rsa_pem(account.private_key.as_bytes())
        .map_err(|e| format!("invalid private key in the service account JSON: {e}"))?;
    let header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::RS256);
    jsonwebtoken::encode(&header, &claims, &key)
        .map_err(|e| format!("could not sign the OAuth assertion: {e}"))
}

/// Exchange a service account JWT for an OAuth2 access token.
pub async fn token_from_account(
    client: &reqwest::Client,
    account: &ServiceAccount,
) -> Result<(String, i64), String> {
    let assertion = build_jwt(account)?;
    let response = client
        .post(&account.token_uri)
        .form(&[
            (
                "grant_type",
                "urn:ietf:params:oauth:grant-type:jwt-bearer",
            ),
            ("assertion", assertion.as_str()),
        ])
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("token request failed: {e}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "token endpoint returned HTTP {}: {}",
            status.as_u16(),
            text.chars().take(400).collect::<String>()
        ));
    }
    let value: serde_json::Value = serde_json::from_str(&text)
        .map_err(|_| "unexpected token endpoint response".to_string())?;
    let token = value["access_token"]
        .as_str()
        .ok_or_else(|| "the token endpoint returned no access_token".to_string())?
        .to_string();
    let expires_in = value["expires_in"].as_i64().unwrap_or(3600);
    Ok((token, expires_in))
}

/// Return a cached access token, refreshing it when it is about to expire or
/// when `force` is set (used after a 401 response).
pub async fn access_token(
    client: &reqwest::Client,
    cache: &TokenCache,
    provider_id: &str,
    config: &VertexConfig,
    force: bool,
) -> Result<String, String> {
    let now = unix_now()?;
    if !force {
        if let Ok(map) = cache.lock() {
            if let Some(cached) = map.get(provider_id) {
                if cached.expires_at > now + 60 {
                    return Ok(cached.token.clone());
                }
            }
        }
    }

    let account = load_service_account(config)?;
    let (token, expires_in) = token_from_account(client, &account).await?;
    if let Ok(mut map) = cache.lock() {
        map.insert(
            provider_id.to_string(),
            CachedToken {
                token: token.clone(),
                expires_at: now + expires_in,
            },
        );
    }
    Ok(token)
}

/// Vertex publisher endpoint for a Gemini model.
pub fn stream_url(config: &VertexConfig, model: &str) -> String {
    let model = model.trim().trim_start_matches("models/");
    let model = model
        .strip_prefix("publishers/google/models/")
        .unwrap_or(model);
    format!(
        "https://{}-aiplatform.googleapis.com/v1/projects/{}/locations/{}/publishers/google/models/{}:streamGenerateContent?alt=sse",
        config.location, config.project, config.location, model
    )
}

/// Vertex publisher endpoint for a non-streaming Gemini call.
pub fn generate_url(config: &VertexConfig, model: &str) -> String {
    let model = model.trim().trim_start_matches("models/");
    let model = model
        .strip_prefix("publishers/google/models/")
        .unwrap_or(model);
    format!(
        "https://{}-aiplatform.googleapis.com/v1/projects/{}/locations/{}/publishers/google/models/{}:generateContent",
        config.location, config.project, config.location, model
    )
}

pub fn endpoint_base(config: &VertexConfig) -> String {
    format!(
        "https://{}-aiplatform.googleapis.com/v1/projects/{}/locations/{}",
        config.location, config.project, config.location
    )
}

/// JSON body used by the frontend to describe a new service account.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VertexInput {
    #[serde(default)]
    pub service_account_json: Option<String>,
    #[serde(default)]
    pub location: Option<String>,
}

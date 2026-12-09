use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use std::time::Duration;

use rusqlite::Connection;

use crate::vertex;

pub const KEYRING_SERVICE: &str = "com.sb0n3.germanium";

/// Application version reported to providers and MCP servers.
/// Keep in sync with Cargo.toml / tauri.conf.json on every release bump.
pub const APP_VERSION: &str = "0.2.1.9";

/// One in-flight tool approval. The metadata lets `confirm_tool` grant a
/// durable session/project permission when the user picks "always".
#[derive(Clone, Copy)]
pub struct ApprovalReply {
    pub allowed: bool,
    /// The user pressed "to background": a shell tool runs detached.
    pub background: bool,
}

pub struct PendingApproval {
    pub tx: tokio::sync::oneshot::Sender<ApprovalReply>,
    /// Request that asked for approval; used so cancelling one chat does not
    /// deny approvals belonging to another.
    pub request_id: String,
    pub conversation_id: String,
    pub tool: String,
}

pub struct AppState {
    pub db: Arc<Mutex<Connection>>,
    pub client: reqwest::Client,
    /// Client for streaming requests: no total timeout, because a long agent
    /// run would otherwise be aborted mid-answer. Idle timeouts live in the
    /// adapters instead.
    pub stream_client: reqwest::Client,
    pub cancellations: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    pub pending_tools: Arc<Mutex<HashMap<String, PendingApproval>>>,
    pub permissions: Arc<Mutex<HashMap<String, HashSet<String>>>>,
    pub vertex_tokens: vertex::TokenCache,
    pub pty: Arc<Mutex<HashMap<String, crate::terminal::PtySession>>>,
    pub lsp: Arc<Mutex<HashMap<String, crate::lsp::LspSession>>>,
    /// Open dock browser tabs, newest activity first after sorting.
    pub browsers: Arc<Mutex<Vec<crate::browser::BrowserTabInfo>>>,
}

impl AppState {
    pub fn new(db: Connection) -> Self {
        Self {
            db: Arc::new(Mutex::new(db)),
            client: reqwest::Client::builder()
                .user_agent(format!("Germanium/{}", APP_VERSION))
                .connect_timeout(Duration::from_secs(30))
                .timeout(Duration::from_secs(600))
                .build()
                .expect("failed to build http client"),
            stream_client: reqwest::Client::builder()
                .user_agent(format!("Germanium/{}", APP_VERSION))
                .connect_timeout(Duration::from_secs(30))
                .build()
                .expect("failed to build streaming http client"),
            cancellations: Arc::new(Mutex::new(HashMap::new())),
            pending_tools: Arc::new(Mutex::new(HashMap::new())),
            permissions: Arc::new(Mutex::new(HashMap::new())),
            vertex_tokens: Arc::new(Mutex::new(HashMap::new())),
            pty: Arc::new(Mutex::new(HashMap::new())),
            lsp: Arc::new(Mutex::new(HashMap::new())),
            browsers: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Clone the shared handles so background jobs can own an `AppState`
    /// without borrowing the Tauri-managed value.
    pub fn snapshot(&self) -> AppState {
        AppState {
            db: self.db.clone(),
            client: self.client.clone(),
            stream_client: self.stream_client.clone(),
            cancellations: self.cancellations.clone(),
            pending_tools: self.pending_tools.clone(),
            permissions: self.permissions.clone(),
            vertex_tokens: self.vertex_tokens.clone(),
            pty: self.pty.clone(),
            lsp: self.lsp.clone(),
            browsers: self.browsers.clone(),
        }
    }
}

pub const SEARCH_KEY_USER: &str = "web-search";

pub fn get_search_key() -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, SEARCH_KEY_USER)
        .ok()
        .and_then(|e| e.get_password().ok())
        .filter(|k| !k.is_empty())
}

pub fn key_entry(provider_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, provider_id).map_err(|e| e.to_string())
}

pub fn get_api_key(provider_id: &str) -> Option<String> {
    key_entry(provider_id)
        .ok()
        .and_then(|e| e.get_password().ok())
        .filter(|k| !k.is_empty())
}

fn mcp_headers_entry(server_key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("mcp-headers:{server_key}"))
        .map_err(|e| e.to_string())
}

pub fn get_mcp_headers(server_key: &str) -> BTreeMap<String, String> {
    mcp_headers_entry(server_key)
        .ok()
        .and_then(|entry| entry.get_password().ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn set_mcp_headers(
    server_key: &str,
    headers: &BTreeMap<String, String>,
) -> Result<(), String> {
    if headers.is_empty() {
        delete_mcp_headers(server_key);
        return Ok(());
    }
    let entry = mcp_headers_entry(server_key)?;
    let raw = serde_json::to_string(headers).map_err(|e| e.to_string())?;
    entry
        .set_password(&raw)
        .map_err(|e| format!("Could not store MCP headers: {e}"))
}

pub fn delete_mcp_headers(server_key: &str) {
    if let Ok(entry) = mcp_headers_entry(server_key) {
        let _ = entry.delete_credential();
    }
}

use std::collections::{BTreeMap, HashMap};
use std::process::Stdio;
use std::sync::{Arc, Mutex};

use futures_util::StreamExt;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::State;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::oneshot;
use tokio::time::{timeout, Duration};

use crate::db;
use crate::state::{self, AppState};

pub const MCP_SETTING: &str = "mcp.servers";
const REQUEST_TIMEOUT_SECS: u64 = 30;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const PROTOCOL_VERSION: &str = "2024-11-05";

fn default_true() -> bool {
    true
}

fn default_transport() -> String {
    "stdio".to_string()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_transport")]
    pub transport: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// Working directory for the spawned process; empty means inherit.
    #[serde(default)]
    pub cwd: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub disabled_tools: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub server: String,
    pub exposed_name: String,
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

/// Turn a free-form server/tool name into a stable tool-name fragment.
pub fn sanitize_name(value: &str) -> String {
    let mut out = String::new();
    let mut lossy = false;
    for ch in value.chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' {
            out.push(ch);
        } else if ch.is_ascii_uppercase() {
            out.push(ch.to_ascii_lowercase());
            lossy = true;
        } else {
            out.push('_');
            lossy = true;
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    let mut name = if trimmed.is_empty() {
        "item".to_string()
    } else {
        trimmed
    };
    // Sanitising is lossy ("a-b" and "a.b" both become "a_b"), so add a short
    // stable suffix when characters were folded. Without it two different
    // tools can end up with the same exposed name and call each other's code.
    if lossy {
        name.push('_');
        name.push_str(&short_hash(value));
    }
    name
}

fn short_hash(value: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    value.hash(&mut hasher);
    format!("{:04x}", hasher.finish() & 0xffff)
}

pub fn exposed_tool_name(server: &str, tool: &str) -> String {
    format!(
        "mcp__{}__{}",
        sanitize_name(server),
        sanitize_name(tool)
    )
}

pub fn load(conn: &Connection) -> Vec<McpServerConfig> {
    db::get_setting(conn, MCP_SETTING)
        .and_then(|raw| serde_json::from_str::<Vec<McpServerConfig>>(&raw).ok())
        .unwrap_or_default()
}

/// Load server configs and merge secret headers from the credential store.
pub fn load_with_secrets(conn: &Connection) -> Vec<McpServerConfig> {
    let mut servers = load(conn);
    for server in &mut servers {
        // Inline headers win, but stored secrets must still be merged in:
        // previously one inline header silently dropped the keyring ones.
        let stored = state::get_mcp_headers(&server_key(server));
        for (name, value) in stored {
            server.headers.entry(name).or_insert(value);
        }
    }
    // Locally installed plugins are materialised by `plugins::sync`.
    if let Some(raw) = db::get_setting(conn, crate::plugins::SERVERS_SETTING) {
        if let Ok(extra) = serde_json::from_str::<Vec<McpServerConfig>>(&raw) {
            servers.extend(extra);
        }
    }
    servers
}

pub fn save(conn: &Connection, servers: &[McpServerConfig]) -> Result<(), String> {
    let previous = load(conn);
    for server in servers {
        let key = server_key(server);
        if server.headers.is_empty() {
            state::delete_mcp_headers(&key);
        } else {
            state::set_mcp_headers(&key, &server.headers)?;
        }
    }
    for server in previous {
        let key = server_key(&server);
        if !servers.iter().any(|candidate| server_key(candidate) == key) {
            state::delete_mcp_headers(&key);
        }
    }

    let sanitized: Vec<McpServerConfig> = servers
        .iter()
        .cloned()
        .map(|mut server| {
            server.headers.clear();
            server
        })
        .collect();
    let raw = serde_json::to_string(&sanitized).map_err(|e| e.to_string())?;
    db::set_setting(conn, MCP_SETTING, &raw).map_err(|e| e.to_string())
}

fn server_key(config: &McpServerConfig) -> String {
    if config.id.trim().is_empty() {
        config.name.clone()
    } else {
        config.id.clone()
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct McpServerTestResult {
    pub tools: Vec<McpToolInfo>,
}

enum Transport {
    Stdio {
        child: Child,
        stdin: ChildStdin,
    },
    Http {
        url: String,
        headers: BTreeMap<String, String>,
        session_id: Option<String>,
    },
    Sse {
        post_url: String,
        headers: BTreeMap<String, String>,
    },
}

pub struct McpClient {
    transport: Transport,
    client: reqwest::Client,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
    next_id: u64,
    pub label: String,
}

fn build_command(config: &McpServerConfig) -> Command {
    #[cfg(windows)]
    {
        let command = config.command.trim();
        let path = std::path::Path::new(command);
        let has_separator = command.contains('\\') || command.contains('/');
        let extension = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase());

        let direct = has_separator
            && matches!(extension.as_deref(), Some("exe") | None);
        if direct {
            let mut cmd = Command::new(command);
            cmd.args(&config.args);
            return cmd;
        }

        // Route through cmd.exe so PATH lookups and .cmd/.bat shims (npx, uvx,
        // uv, etc.) work the same way they do in a terminal.
        let mut cmd = Command::new("cmd.exe");
        cmd.arg("/C").arg(command);
        cmd.args(&config.args);
        cmd
    }

    #[cfg(not(windows))]
    {
        let mut cmd = Command::new(config.command.trim());
        cmd.args(&config.args);
        cmd
    }
}

fn server_label(config: &McpServerConfig) -> String {
    if config.name.trim().is_empty() {
        if config.command.trim().is_empty() {
            config.url.clone()
        } else {
            config.command.clone()
        }
    } else {
        config.name.clone()
    }
}

impl McpClient {
    pub async fn spawn(config: &McpServerConfig) -> Result<Self, String> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS * 2))
            .build()
            .map_err(|e| format!("MCP HTTP client failed: {e}"))?;
        let transport = config.transport.trim().to_ascii_lowercase();
        let mut client = match transport.as_str() {
            "http" | "streamable-http" | "streamable_http" => {
                Self::spawn_http(config, client).await?
            }
            "sse" | "legacy-sse" | "legacy_sse" => Self::spawn_sse(config, client).await?,
            _ => Self::spawn_stdio(config, client).await?,
        };
        client.initialize().await?;
        Ok(client)
    }

    async fn spawn_stdio(config: &McpServerConfig, client: reqwest::Client) -> Result<Self, String> {
        if config.command.trim().is_empty() {
            return Err("MCP server has an empty command".to_string());
        }
        let label = server_label(config);

        let mut command = build_command(config);
        if !config.cwd.trim().is_empty() {
            command.current_dir(config.cwd.trim());
        }
        for (key, value) in &config.env {
            command.env(key, value);
        }
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        command.creation_flags(CREATE_NO_WINDOW);

        let mut child = command
            .spawn()
            .map_err(|e| format!("MCP server '{label}' failed to start: {e}"))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| format!("MCP server '{label}': stdin unavailable"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| format!("MCP server '{label}': stdout unavailable"))?;
        let stderr = child.stderr.take();

        let pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>> =
            Arc::new(Mutex::new(HashMap::new()));

        let reader_pending = pending.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                let Ok(value) = serde_json::from_str::<Value>(line) else {
                    continue;
                };
                dispatch_response(&reader_pending, value);
            }
            close_pending(&reader_pending);
        });

        if let Some(stderr) = stderr {
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(_)) = lines.next_line().await {}
            });
        }

        Ok(Self {
            transport: Transport::Stdio { child, stdin },
            client,
            pending,
            next_id: 1,
            label,
        })
    }

    async fn spawn_http(config: &McpServerConfig, client: reqwest::Client) -> Result<Self, String> {
        if config.url.trim().is_empty() {
            return Err("MCP HTTP server has an empty URL".to_string());
        }
        Ok(Self {
            transport: Transport::Http {
                url: config.url.trim().to_string(),
                headers: config.headers.clone(),
                session_id: None,
            },
            client,
            pending: Arc::new(Mutex::new(HashMap::new())),
            next_id: 1,
            label: server_label(config),
        })
    }

    async fn spawn_sse(config: &McpServerConfig, client: reqwest::Client) -> Result<Self, String> {
        if config.url.trim().is_empty() {
            return Err("MCP SSE server has an empty URL".to_string());
        }
        let label = server_label(config);
        // The SSE GET is a long-lived stream: a total request timeout would
        // kill the session after two minutes. Only bound the connect phase.
        let sse_client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| format!("{label}: MCP SSE client failed: {e}"))?;
        let mut request = sse_client
            .get(config.url.trim())
            .header("accept", "text/event-stream")
            .header("cache-control", "no-cache");
        for (key, value) in &config.headers {
            request = request.header(key, value);
        }
        let response = request
            .send()
            .await
            .map_err(|e| format!("{label}: SSE connection failed: {e}"))?;
        if !response.status().is_success() {
            return Err(format!(
                "{label}: SSE connection failed with HTTP {}",
                response.status()
            ));
        }

        let mut stream = response.bytes_stream();
        let mut buffer = String::new();
        let mut carry = crate::sse::Utf8Carry::new();
        let mut endpoint: Option<String> = None;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("{label}: SSE read failed: {e}"))?;
            buffer.push_str(&carry.push(&chunk));
            while let Some(event) = take_event(&mut buffer) {
                let (name, data) = parse_sse_event(&event);
                if name == "endpoint" {
                    endpoint = Some(resolve_endpoint(config.url.trim(), data.trim(), &label)?);
                    break;
                }
            }
            if endpoint.is_some() {
                break;
            }
        }
        let Some(post_url) = endpoint else {
            return Err(format!("{label}: SSE stream closed before the endpoint event"));
        };

        let pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let reader_pending = pending.clone();
        tokio::spawn(async move {
            let mut buffer = buffer;
            let mut carry = carry;
            loop {
                while let Some(event) = take_event(&mut buffer) {
                    let (name, data) = parse_sse_event(&event);
                    if name != "message" {
                        continue;
                    }
                    if let Ok(value) = serde_json::from_str::<Value>(&data) {
                        dispatch_response(&reader_pending, value);
                    }
                }
                match stream.next().await {
                    Some(Ok(chunk)) => {
                        buffer.push_str(&carry.push(&chunk));
                    }
                    _ => break,
                }
            }
            close_pending(&reader_pending);
        });

        Ok(Self {
            transport: Transport::Sse {
                post_url,
                headers: config.headers.clone(),
            },
            client,
            pending,
            next_id: 1,
            label,
        })
    }

    async fn initialize(&mut self) -> Result<(), String> {
        self.request(
            "initialize",
            json!({
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": { "name": "Germanium", "version": crate::state::APP_VERSION }
            }),
        )
        .await?;
        self.notify("notifications/initialized", json!({})).await
    }

    async fn notify(&mut self, method: &str, params: Value) -> Result<(), String> {
        let message = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        });
        match &mut self.transport {
            Transport::Stdio { stdin, .. } => write_line(stdin, &message).await,
            Transport::Http {
                url,
                headers,
                session_id,
            } => {
                let response =
                    post_json(&self.client, url, headers, session_id.as_deref(), &message).await?;
                if let Some(value) = response.headers().get("mcp-session-id") {
                    if let Ok(value) = value.to_str() {
                        *session_id = Some(value.to_string());
                    }
                }
                let status = response.status();
                let _ = response.text().await;
                if status.is_success() {
                    Ok(())
                } else {
                    Err(format!("{}: HTTP {status}", self.label))
                }
            }
            Transport::Sse { post_url, headers } => {
                let response = post_json(&self.client, post_url, headers, None, &message).await?;
                let status = response.status();
                let _ = response.text().await;
                if status.is_success() {
                    Ok(())
                } else {
                    Err(format!("{}: HTTP {status}", self.label))
                }
            }
        }
    }

    async fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;

        let message = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        let label = self.label.clone();

        let rx = match self.transport {
            Transport::Http { .. } => None,
            _ => Some(register_pending(&self.pending, id)?),
        };

        match &mut self.transport {
            Transport::Stdio { stdin, .. } => {
                let rx = rx.expect("pending receiver");
                if let Err(error) = write_line(stdin, &message).await {
                    forget_pending(&self.pending, id);
                    return Err(error);
                }
                await_response(&self.pending, id, rx, &label, method).await
            }
            Transport::Http {
                url,
                headers,
                session_id,
            } => {
                let response =
                    post_json(&self.client, url, headers, session_id.as_deref(), &message).await?;
                if let Some(value) = response.headers().get("mcp-session-id") {
                    if let Ok(value) = value.to_str() {
                        *session_id = Some(value.to_string());
                    }
                }
                let status = response.status();
                if !status.is_success() {
                    let body = response.text().await.unwrap_or_default();
                    let trimmed: String = body.chars().take(400).collect();
                    return Err(format!(
                        "{label}: HTTP {status}{}",
                        if trimmed.is_empty() {
                            String::new()
                        } else {
                            format!(": {trimmed}")
                        }
                    ));
                }
                read_http_response(response, id, &label).await
            }
            Transport::Sse { post_url, headers } => {
                let rx = rx.expect("pending receiver");
                let response = match post_json(&self.client, post_url, headers, None, &message).await
                {
                    Ok(response) => response,
                    Err(error) => {
                        forget_pending(&self.pending, id);
                        return Err(error);
                    }
                };
                let status = response.status();
                if !status.is_success() {
                    forget_pending(&self.pending, id);
                    let body = response.text().await.unwrap_or_default();
                    let trimmed: String = body.chars().take(400).collect();
                    return Err(format!("{label}: HTTP {status}: {trimmed}"));
                }
                await_response(&self.pending, id, rx, &label, method).await
            }
        }
    }

    pub async fn list_tools(&mut self) -> Result<Vec<Value>, String> {
        let mut tools: Vec<Value> = Vec::new();
        let mut cursor: Option<String> = None;
        // Servers paginate the tool list; without following nextCursor the
        // agent silently loses every tool after the first page.
        for _ in 0..50 {
            let params = match &cursor {
                Some(value) => json!({ "cursor": value }),
                None => json!({}),
            };
            let result = self.request("tools/list", params).await?;
            if let Some(items) = result.get("tools").and_then(|tools| tools.as_array()) {
                tools.extend(items.iter().cloned());
            }
            match result.get("nextCursor").and_then(|value| value.as_str()) {
                Some(next) if !next.is_empty() => cursor = Some(next.to_string()),
                _ => break,
            }
        }
        Ok(tools)
    }

    pub async fn call_tool(&mut self, name: &str, arguments: &Value) -> Result<String, String> {
        let result = self
            .request(
                "tools/call",
                json!({ "name": name, "arguments": arguments }),
            )
            .await?;

        let mut text = String::new();
        if let Some(items) = result.get("content").and_then(|c| c.as_array()) {
            for item in items {
                match item.get("type").and_then(|t| t.as_str()) {
                    Some("text") => {
                        if let Some(part) = item.get("text").and_then(|t| t.as_str()) {
                            if !text.is_empty() {
                                text.push('\n');
                            }
                            text.push_str(part);
                        }
                    }
                    Some("image") | Some("audio") => {
                        // Never inline base64: it would flood the context.
                        let mime = item
                            .get("mimeType")
                            .and_then(|value| value.as_str())
                            .unwrap_or("binary");
                        let bytes = item
                            .get("data")
                            .and_then(|value| value.as_str())
                            .map(|value| value.len().saturating_mul(3) / 4)
                            .unwrap_or(0);
                        if !text.is_empty() {
                            text.push('\n');
                        }
                        text.push_str(&format!(
                            "[{} content omitted: {} ({bytes} bytes)]",
                            item.get("type").and_then(|t| t.as_str()).unwrap_or("binary"),
                            mime
                        ));
                    }
                    _ => {
                        if !text.is_empty() {
                            text.push('\n');
                        }
                        text.push_str(&item.to_string().chars().take(2000).collect::<String>());
                    }
                }
            }
        }
        if text.is_empty() {
            text = result.to_string();
        }
        if result
            .get("isError")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        {
            text = format!("MCP tool returned an error: {text}");
        }
        Ok(text)
    }

    pub async fn shutdown(&mut self) {
        if let Transport::Stdio { child, stdin } = &mut self.transport {
            let _ = stdin.shutdown().await;
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
        close_pending(&self.pending);
    }
}

async fn write_line(stdin: &mut ChildStdin, message: &Value) -> Result<(), String> {
    let mut line = serde_json::to_string(message).map_err(|e| e.to_string())?;
    line.push('\n');
    stdin
        .write_all(line.as_bytes())
        .await
        .map_err(|e| format!("MCP write failed: {e}"))?;
    stdin
        .flush()
        .await
        .map_err(|e| format!("MCP write failed: {e}"))
}

async fn await_response(
    pending: &Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
    id: u64,
    rx: oneshot::Receiver<Value>,
    label: &str,
    method: &str,
) -> Result<Value, String> {
    match timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS), rx).await {
        Ok(Ok(value)) => response_result(value, label),
        Ok(Err(_)) => Err(format!("{label}: MCP connection closed")),
        Err(_) => {
            if let Ok(mut map) = pending.lock() {
                map.remove(&id);
            }
            Err(format!(
                "{label}: {method} timed out after {REQUEST_TIMEOUT_SECS}s"
            ))
        }
    }
}

fn response_result(value: Value, label: &str) -> Result<Value, String> {
    if value.get("method").is_some() {
        return Err(format!(
            "{label}: the server sent a notification instead of a response"
        ));
    }
    if let Some(error) = value.get("error") {
        let message = error
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or("unknown MCP error");
        return Err(format!("{label}: {message}"));
    }
    Ok(value.get("result").cloned().unwrap_or(Value::Null))
}

fn register_pending(
    pending: &Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
    id: u64,
) -> Result<oneshot::Receiver<Value>, String> {
    let (tx, rx) = oneshot::channel();
    let mut map = pending.lock().map_err(|e| e.to_string())?;
    map.insert(id, tx);
    Ok(rx)
}

fn forget_pending(pending: &Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>, id: u64) {
    if let Ok(mut map) = pending.lock() {
        map.remove(&id);
    }
}

/// JSON-RPC ids can be numbers or numeric strings; match both.
fn json_id(value: &Value) -> Option<u64> {
    match value.get("id") {
        Some(Value::Number(number)) => number.as_u64(),
        Some(Value::String(text)) => text.trim().parse().ok(),
        _ => None,
    }
}

fn dispatch_response(pending: &Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>, value: Value) {
    // A server-to-client request (ping, sampling) also carries an id. Matching
    // it would hijack a pending call's oneshot and desync the session.
    if value.get("method").is_some() {
        return;
    }
    if let Some(items) = value.as_array() {
        for item in items {
            dispatch_response(pending, item.clone());
        }
        return;
    }
    if let Some(id) = json_id(&value) {
        let sender = pending
            .lock()
            .ok()
            .and_then(|mut map| map.remove(&id));
        if let Some(tx) = sender {
            let _ = tx.send(value);
        }
    }
}

fn close_pending(pending: &Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>) {
    if let Ok(mut map) = pending.lock() {
        for (_, tx) in map.drain() {
            let _ = tx.send(json!({ "error": { "message": "MCP connection closed" } }));
        }
    }
}

async fn post_json(
    client: &reqwest::Client,
    url: &str,
    headers: &BTreeMap<String, String>,
    session_id: Option<&str>,
    message: &Value,
) -> Result<reqwest::Response, String> {
    let mut request = client
        .post(url)
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .header("mcp-protocol-version", PROTOCOL_VERSION)
        .json(message);
    for (key, value) in headers {
        request = request.header(key, value);
    }
    if let Some(session_id) = session_id {
        request = request.header("mcp-session-id", session_id);
    }
    request
        .send()
        .await
        .map_err(|e| format!("MCP HTTP request failed: {e}"))
}

async fn read_http_response(
    response: reqwest::Response,
    id: u64,
    label: &str,
) -> Result<Value, String> {
    let is_stream = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .map(|value| value.to_ascii_lowercase().contains("text/event-stream"))
        .unwrap_or(false);

    if !is_stream {
        let text = response
            .text()
            .await
            .map_err(|e| format!("{label}: MCP response failed: {e}"))?;
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        let value: Value = serde_json::from_str(&text)
            .map_err(|e| format!("{label}: invalid MCP response: {e}"))?;
        if let Some(items) = value.as_array() {
            for item in items {
                if item.get("method").is_some() {
                    continue;
                }
                if json_id(item) == Some(id) {
                    return response_result(item.clone(), label);
                }
            }
            return Err(format!("{label}: MCP response did not contain id {id}"));
        }
        return response_result(value, label);
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let mut carry = crate::sse::Utf8Carry::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("{label}: MCP stream failed: {e}"))?;
        buffer.push_str(&carry.push(&chunk));
        while let Some(event) = take_event(&mut buffer) {
            let (name, data) = parse_sse_event(&event);
            if name != "message" && name != "response" {
                continue;
            }
            let Ok(value) = serde_json::from_str::<Value>(&data) else {
                continue;
            };
            if value.get("method").is_none() && json_id(&value) == Some(id) {
                return response_result(value, label);
            }
        }
    }
    Err(format!(
        "{label}: MCP stream closed before a response arrived"
    ))
}

fn take_event(buffer: &mut String) -> Option<String> {
    let newline = buffer.find("\n\n");
    let carriage = buffer.find("\r\n\r\n");
    let (position, length) = match (newline, carriage) {
        (Some(a), Some(b)) if b < a => (b, 4),
        (Some(a), _) => (a, 2),
        (None, Some(b)) => (b, 4),
        (None, None) => return None,
    };
    let event = buffer[..position].to_string();
    *buffer = buffer[position + length..].to_string();
    Some(event)
}

fn parse_sse_event(event: &str) -> (String, String) {
    let mut name = String::new();
    let mut data = String::new();
    for line in event.lines() {
        if let Some(rest) = line.strip_prefix("event:") {
            name = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("data:") {
            if !data.is_empty() {
                data.push('\n');
            }
            data.push_str(rest.strip_prefix(' ').unwrap_or(rest));
        }
    }
    if name.is_empty() {
        name = "message".to_string();
    }
    (name, data)
}

fn resolve_endpoint(base: &str, endpoint: &str, label: &str) -> Result<String, String> {
    let base = reqwest::Url::parse(base)
        .map_err(|e| format!("{label}: invalid SSE URL: {e}"))?;
    base.join(endpoint)
        .map(|url| url.to_string())
        .map_err(|e| format!("{label}: invalid SSE endpoint: {e}"))
}

pub fn build_tool_info(server_key: &str, server_label: &str, tool: &Value) -> Option<McpToolInfo> {
    let name = tool.get("name").and_then(|n| n.as_str())?.to_string();
    Some(McpToolInfo {
        server: server_label.to_string(),
        exposed_name: exposed_tool_name(server_key, &name),
        name,
        description: tool
            .get("description")
            .and_then(|d| d.as_str())
            .unwrap_or("")
            .to_string(),
        input_schema: tool
            .get("inputSchema")
            .cloned()
            .unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
    })
}

#[tauri::command]
pub fn get_mcp_servers(state: State<'_, AppState>) -> Result<Vec<McpServerConfig>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(load(&conn))
}

#[tauri::command]
pub fn set_mcp_servers(
    state: State<'_, AppState>,
    servers: Vec<McpServerConfig>,
) -> Result<Vec<McpServerConfig>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    save(&conn, &servers)?;
    Ok(load(&conn))
}

#[tauri::command]
pub async fn test_mcp_server(server: McpServerConfig) -> Result<McpServerTestResult, String> {
    let mut client = McpClient::spawn(&server).await?;
    let raw = match client.list_tools().await {
        Ok(raw) => raw,
        Err(e) => {
            client.shutdown().await;
            return Err(e);
        }
    };
    client.shutdown().await;

    let key = server_key(&server);
    let label = server_label(&server);
    let tools = raw
        .iter()
        .filter_map(|tool| build_tool_info(&key, &label, tool))
        .collect();
    Ok(McpServerTestResult { tools })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitized_names_do_not_collide() {
        let names = [
            "a-b",
            "a.b",
            "a b",
            "fooBar",
            "foobar",
            "textDocument/hover",
            "text_document_hover",
        ];
        let mut sanitized: Vec<String> = names.iter().map(|n| sanitize_name(n)).collect();
        sanitized.sort();
        let before = sanitized.len();
        sanitized.dedup();
        assert_eq!(before, sanitized.len(), "collision in {sanitized:?}");
    }

    #[test]
    fn already_clean_names_are_unchanged() {
        assert_eq!(sanitize_name("read_file"), "read_file");
        assert_eq!(sanitize_name("__weird__"), "weird");
        assert!(sanitize_name("").starts_with("item"));
        assert!(sanitize_name("!!!").starts_with("item"));
    }

    #[test]
    fn exposed_name_has_two_separators() {
        let name = exposed_tool_name("my-server", "read_file");
        let parts: Vec<&str> = name.split("__").collect();
        assert_eq!(parts.len(), 3, "{name}");
    }
}

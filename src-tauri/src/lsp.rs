//! Minimal stdio LSP client for the 0.2.1.1 Problems panel.
//!
//! Starts one language server per conversation, performs the initialize
//! handshake, sends `didOpen` for opened files and caches
//! `publishDiagnostics` notifications. Servers are never bundled.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::State;

use crate::db;
use crate::state::AppState;

/// Upper bound for a single JSON-RPC message from a language server.
const MAX_MESSAGE_BYTES: usize = 64 * 1024 * 1024;
use crate::workspace;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LspDiagnostic {
    pub path: String,
    pub line: usize,
    pub character: usize,
    pub message: String,
    pub severity: u8,
}

pub struct LspSession {
    pub stdin: Arc<Mutex<ChildStdin>>,
    pub diagnostics: Arc<Mutex<HashMap<String, Vec<LspDiagnostic>>>>,
    pub versions: Arc<Mutex<HashMap<String, u32>>>,
    pub opened: Arc<Mutex<HashSet<String>>>,
    pub root: PathBuf,
    pub child: Child,
}

fn write_msg(writer: &mut dyn Write, message: &Value) -> Result<(), String> {
    let text = serde_json::to_string(message).map_err(|e| e.to_string())?;
    write!(
        writer,
        "Content-Length: {}\r\n\r\n{}",
        text.as_bytes().len(),
        text
    )
    .map_err(|e| e.to_string())?;
    writer.flush().map_err(|e| e.to_string())
}

fn read_msg<R: BufRead>(reader: &mut R) -> Result<Value, String> {
    let mut length = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
            return Err("language server closed the stream".to_string());
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some(value) = trimmed.strip_prefix("Content-Length:") {
            length = value.trim().parse().unwrap_or(0);
        }
    }
    // A bogus header must not make us allocate an arbitrary buffer.
    if length == 0 || length > MAX_MESSAGE_BYTES {
        return Err(format!("invalid LSP message length: {length}"));
    }
    let mut buffer = vec![0u8; length];
    reader.read_exact(&mut buffer).map_err(|e| e.to_string())?;
    serde_json::from_slice(&buffer).map_err(|e| e.to_string())
}

fn uri_to_path(uri: &str) -> String {
    uri.strip_prefix("file:///").unwrap_or(uri).to_string()
}

fn path_to_uri(path: &PathBuf) -> String {
    format!("file:///{}", path.to_string_lossy().replace('\\', "/"))
}

fn language_id(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_lowercase().as_str() {
        "rs" => "rust",
        "ts" => "typescript",
        "tsx" => "typescriptreact",
        "js" => "javascript",
        "jsx" => "javascriptreact",
        "py" => "python",
        "json" => "json",
        "md" => "markdown",
        _ => "plaintext",
    }
}

fn command_for(language: &str, conn: &rusqlite::Connection) -> Result<(String, Vec<String>), String> {
    let custom = db::get_setting(conn, "lsp.command").unwrap_or_default();
    if !custom.trim().is_empty() && language == "custom" {
        let parts: Vec<String> = custom.split_whitespace().map(str::to_string).collect();
        if parts.is_empty() {
            return Err("lsp.command is empty".to_string());
        }
        return Ok((parts[0].clone(), parts[1..].to_vec()));
    }
    match language {
        "rust" => Ok(("rust-analyzer".to_string(), Vec::new())),
        "typescript" => Ok(("typescript-language-server".to_string(), vec!["--stdio".to_string()])),
        "python" => Ok(("pylsp".to_string(), Vec::new())),
        other => Err(format!("no LSP preset for '{other}'; choose custom and set lsp.command")),
    }
}

fn root(state: &State<'_, AppState>, conversation_id: &str) -> Result<PathBuf, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    workspace::engine_root(&conn, conversation_id)
}

#[tauri::command]
pub fn lsp_start(
    state: State<'_, AppState>,
    conversation_id: String,
    language: String,
) -> Result<String, String> {
    let root = root(&state, &conversation_id)?;
    let command = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        command_for(&language, &conn)?
    };

    if let Some(mut old) = state.lsp.lock().map_err(|e| e.to_string())?.remove(&conversation_id) {
        let _ = old.child.kill();
    }

    let mut process = std::process::Command::new(&command.0);
    process
        .args(&command.1)
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        process.creation_flags(0x0800_0000);
    }
    let mut child = process.spawn().map_err(|e| {
        format!("cannot start '{}': {e}. Install the language server first.", command.0)
    })?;
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    let stdout = child.stdout.take().ok_or("no stdout")?;

    let root_uri = path_to_uri(&root);
    write_msg(
        &mut stdin,
        &json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "processId": std::process::id(),
                "rootUri": root_uri,
                "capabilities": {}
            }
        }),
    )?;

    let mut reader = BufReader::new(stdout);
    let mut init_ok = false;
    for _ in 0..100 {
        let message = read_msg(&mut reader)?;
        if message["id"].as_i64() == Some(1) && message["error"].is_null() {
            init_ok = true;
            break;
        }
    }
    if !init_ok {
        let _ = child.kill();
        return Err("language server did not answer initialize".to_string());
    }
    write_msg(
        &mut stdin,
        &json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }),
    )?;

    let diagnostics: Arc<Mutex<HashMap<String, Vec<LspDiagnostic>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let thread_diagnostics = diagnostics.clone();
    std::thread::spawn(move || {
        loop {
            let Ok(message) = read_msg(&mut reader) else {
                break;
            };
            if message["method"].as_str() != Some("textDocument/publishDiagnostics") {
                continue;
            }
            let uri = message["params"]["uri"].as_str().unwrap_or("").to_string();
            let path = uri_to_path(&uri);
            let mut list = Vec::new();
            if let Some(items) = message["params"]["diagnostics"].as_array() {
                for item in items {
                    let start = &item["range"]["start"];
                    list.push(LspDiagnostic {
                        path: path.clone(),
                        line: start["line"].as_u64().unwrap_or(0) as usize + 1,
                        character: start["character"].as_u64().unwrap_or(0) as usize,
                        message: item["message"].as_str().unwrap_or("").to_string(),
                        severity: item["severity"].as_u64().unwrap_or(1) as u8,
                    });
                }
            }
            if let Ok(mut map) = thread_diagnostics.lock() {
                map.insert(path, list);
            }
        }
    });

    state
        .lsp
        .lock()
        .map_err(|e| e.to_string())?
        .insert(
            conversation_id.clone(),
            LspSession {
                stdin: Arc::new(Mutex::new(stdin)),
                diagnostics,
                versions: Arc::new(Mutex::new(HashMap::new())),
                opened: Arc::new(Mutex::new(HashSet::new())),
                root,
                child,
            },
        );
    Ok(format!("LSP started: {} ({})", command.0, language))
}

#[tauri::command]
pub fn lsp_stop(state: State<'_, AppState>, conversation_id: String) -> Result<(), String> {
    if let Some(mut session) = state
        .lsp
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&conversation_id)
    {
        let _ = session.child.kill();
    }
    Ok(())
}

#[tauri::command]
pub fn lsp_status(state: State<'_, AppState>, conversation_id: String) -> Result<bool, String> {
    Ok(state
        .lsp
        .lock()
        .map_err(|e| e.to_string())?
        .contains_key(&conversation_id))
}

#[tauri::command]
pub fn lsp_open(
    state: State<'_, AppState>,
    conversation_id: String,
    path: String,
) -> Result<(), String> {
    let root = root(&state, &conversation_id)?;
    let file = workspace::resolve_inside(&root, &path)?;
    let text = std::fs::read_to_string(&file).map_err(|e| e.to_string())?;
    let sessions = state.lsp.lock().map_err(|e| e.to_string())?;
    let session = sessions
        .get(&conversation_id)
        .ok_or("LSP is not running for this chat")?;
    let uri = path_to_uri(&file);
    if let Ok(mut opened) = session.opened.lock() {
        opened.insert(uri.clone());
    }
    if let Ok(mut versions) = session.versions.lock() {
        versions.insert(uri.clone(), 1);
    }
    let mut stdin = session.stdin.lock().map_err(|e| e.to_string())?;
    write_msg(
        &mut *stdin,
        &json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": uri,
                    "languageId": language_id(&path),
                    "version": 1,
                    "text": text
                }
            }
        }),
    )
}

#[tauri::command]
pub fn lsp_diagnostics(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Vec<LspDiagnostic>, String> {
    let sessions = state.lsp.lock().map_err(|e| e.to_string())?;
    let session = sessions
        .get(&conversation_id)
        .ok_or("LSP is not running for this chat")?;
    let map = session.diagnostics.lock().map_err(|e| e.to_string())?;
    let mut out: Vec<LspDiagnostic> = map.values().flatten().cloned().collect();
    out.sort_by_key(|item| (item.path.clone(), item.line));
    Ok(out)
}

/// Push the current contents of changed files to a running language server.
/// Only documents that were previously opened are sent, so servers never see
/// a `didChange` for a URI they do not know.
pub fn did_change(
    sessions: &Arc<Mutex<HashMap<String, LspSession>>>,
    conversation_id: &str,
    relative_paths: &[String],
) {
    let Ok(sessions) = sessions.lock() else {
        return;
    };
    let Some(session) = sessions.get(conversation_id) else {
        return;
    };
    for relative in relative_paths {
        let Ok(file) = workspace::resolve_inside(&session.root, relative) else {
            continue;
        };
        let uri = path_to_uri(&file);
        let known = session
            .opened
            .lock()
            .map(|opened| opened.contains(&uri))
            .unwrap_or(false);
        if !known {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&file) else {
            continue;
        };
        let version = {
            let Ok(mut versions) = session.versions.lock() else {
                continue;
            };
            let next = versions.get(&uri).copied().unwrap_or(1) + 1;
            versions.insert(uri.clone(), next);
            next
        };
        if let Ok(mut stdin) = session.stdin.lock() {
            let _ = write_msg(
                &mut *stdin,
                &json!({
                    "jsonrpc": "2.0",
                    "method": "textDocument/didChange",
                    "params": {
                        "textDocument": { "uri": uri, "version": version },
                        "contentChanges": [{ "text": text }]
                    }
                }),
            );
        }
    }
}

use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};

use rusqlite::Connection;
use serde::Serialize;
use tauri::State;

use crate::db;
use crate::state::AppState;

const DISCORD_ENABLED: &str = "integrations.discord.enabled";
const DISCORD_PRIVACY: &str = "integrations.discord.privacy";
const DISCORD_CLIENT_ID: &str = "integrations.discord.client_id";
const AIMP_ENABLED: &str = "integrations.aimp.enabled";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationsConfig {
    pub discord_enabled: bool,
    pub discord_privacy: String,
    pub discord_client_id: String,
    pub aimp_enabled: bool,
}

fn flag(conn: &Connection, key: &str) -> bool {
    db::get_setting(conn, key).as_deref() == Some("1")
}

pub fn load(conn: &Connection) -> IntegrationsConfig {
    IntegrationsConfig {
        discord_enabled: flag(conn, DISCORD_ENABLED),
        discord_privacy: db::get_setting(conn, DISCORD_PRIVACY)
            .unwrap_or_else(|| "status".to_string()),
        discord_client_id: db::get_setting(conn, DISCORD_CLIENT_ID).unwrap_or_default(),
        aimp_enabled: flag(conn, AIMP_ENABLED),
    }
}

#[tauri::command]
pub fn get_integrations(state: State<'_, AppState>) -> Result<IntegrationsConfig, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(load(&conn))
}

#[tauri::command]
pub fn set_integrations(
    state: State<'_, AppState>,
    discord_enabled: bool,
    discord_privacy: String,
    discord_client_id: String,
    aimp_enabled: bool,
) -> Result<IntegrationsConfig, String> {
    let privacy = match discord_privacy.as_str() {
        "mode" | "model" => discord_privacy.as_str(),
        _ => "status",
    };
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::set_setting(&conn, DISCORD_ENABLED, if discord_enabled { "1" } else { "0" })
        .map_err(|e| e.to_string())?;
    db::set_setting(&conn, DISCORD_PRIVACY, privacy).map_err(|e| e.to_string())?;
    db::set_setting(&conn, DISCORD_CLIENT_ID, discord_client_id.trim())
        .map_err(|e| e.to_string())?;
    db::set_setting(&conn, AIMP_ENABLED, if aimp_enabled { "1" } else { "0" })
        .map_err(|e| e.to_string())?;
    let config = load(&conn);
    drop(conn);
    if !config.discord_enabled {
        send(DiscordCommand::Clear);
    }
    Ok(config)
}

/// Push the current Germanium context to Discord. The worker thread owns the
/// IPC client, so a missing or closed Discord client can never block the app.
#[tauri::command]
pub fn update_discord_presence(
    state: State<'_, AppState>,
    mode: String,
    model: String,
    view: String,
) -> Result<(), String> {
    let config = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        load(&conn)
    };
    if !config.discord_enabled || config.discord_client_id.trim().is_empty() {
        send(DiscordCommand::Clear);
        return Ok(());
    }
    let state_text = match config.discord_privacy.as_str() {
        "mode" => mode_label(&mode, &view),
        "model" => model.trim().to_string(),
        _ => String::new(),
    };
    send(DiscordCommand::Update {
        client_id: config.discord_client_id,
        state: state_text,
    });
    Ok(())
}

fn mode_label(mode: &str, view: &str) -> String {
    match view {
        "image" => "Image Studio".to_string(),
        "video" => "Video Studio".to_string(),
        "speech" => "Speech Studio".to_string(),
        "tasks" => "Tasks".to_string(),
        "decision" => "Decision Studio".to_string(),
        _ if mode == "agent" => "Agent".to_string(),
        _ => "Dialog".to_string(),
    }
}

enum DiscordCommand {
    Update { client_id: String, state: String },
    Clear,
}

fn sender() -> &'static Mutex<Option<Sender<DiscordCommand>>> {
    static SENDER: OnceLock<Mutex<Option<Sender<DiscordCommand>>>> = OnceLock::new();
    SENDER.get_or_init(|| Mutex::new(None))
}

fn send(command: DiscordCommand) {
    let mut guard = match sender().lock() {
        Ok(guard) => guard,
        Err(_) => return,
    };
    if guard.is_none() {
        let (tx, rx) = channel::<DiscordCommand>();
        std::thread::Builder::new()
            .name("germanium-discord".to_string())
            .spawn(move || discord_worker(rx))
            .ok();
        *guard = Some(tx);
    }
    if let Some(tx) = guard.as_ref() {
        let _ = tx.send(command);
    }
}

#[cfg(not(target_os = "windows"))]
fn discord_worker(_rx: std::sync::mpsc::Receiver<DiscordCommand>) {}

#[cfg(target_os = "windows")]
fn discord_worker(rx: std::sync::mpsc::Receiver<DiscordCommand>) {
    use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};

    let mut client: Option<DiscordIpcClient> = None;
    let mut current_id = String::new();

    while let Ok(command) = rx.recv() {
        match command {
            DiscordCommand::Clear => {
                if let Some(mut active) = client.take() {
                    let _ = active.clear_activity();
                    let _ = active.close();
                }
                current_id.clear();
            }
            DiscordCommand::Update { client_id, state } => {
                if client_id.trim().is_empty() {
                    if let Some(mut active) = client.take() {
                        let _ = active.close();
                    }
                    current_id.clear();
                    continue;
                }
                if client.is_none() || current_id != client_id {
                    if let Some(mut active) = client.take() {
                        let _ = active.close();
                    }
                    if let Ok(mut created) = DiscordIpcClient::new(&client_id) {
                        if created.connect().is_ok() {
                            client = Some(created);
                            current_id = client_id.clone();
                        }
                    }
                }
                if let Some(active) = client.as_mut() {
                    let mut presence = activity::Activity::new().details("In Germanium");
                    if !state.trim().is_empty() {
                        presence = presence.state(state.trim());
                    }
                    if active.set_activity(presence).is_err() {
                        let _ = active.close();
                        client = None;
                        current_id.clear();
                    }
                }
            }
        }
    }
}

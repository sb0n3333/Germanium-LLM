//! Global and per-conversation tool switches.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

pub const TOOLS_SETTING: &str = "tools.global";
pub const TOOL_MODE_SETTING: &str = "tools.executionMode";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum ToolExecutionMode {
    /// Single streaming request with an in-memory tool loop (original Germanium).
    Classic,
    /// Shorter idle windows, per-tool timeouts and stop checks between steps.
    Stepwise,
    /// Experimental OpenCode-style loop: one request per step, history reloaded
    /// from a checkpoint and tool states persisted before/after execution.
    Opencode,
}

impl Default for ToolExecutionMode {
    fn default() -> Self {
        Self::Classic
    }
}

pub fn load_mode(conn: &Connection) -> ToolExecutionMode {
    crate::db::get_setting(conn, TOOL_MODE_SETTING)
        .and_then(|raw| serde_json::from_str::<ToolExecutionMode>(&raw).ok())
        .unwrap_or_default()
}

pub fn save_mode(conn: &Connection, mode: ToolExecutionMode) -> Result<(), String> {
    let raw = serde_json::to_string(&mode).map_err(|e| e.to_string())?;
    crate::db::set_setting(conn, TOOL_MODE_SETTING, &raw).map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct ToolSettings {
    pub web_search: bool,
    pub sandbox: bool,
    pub mcp: bool,
    pub read_url: bool,
    pub host: bool,
    pub memory: bool,
    pub gui: bool,
    pub skills: bool,
}

impl Default for ToolSettings {
    fn default() -> Self {
        Self {
            web_search: true,
            sandbox: true,
            mcp: true,
            read_url: true,
            host: true,
            memory: false,
            gui: false,
            skills: true,
        }
    }
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ToolOverride {
    pub web_search: Option<bool>,
    pub sandbox: Option<bool>,
    pub mcp: Option<bool>,
    pub read_url: Option<bool>,
    pub host: Option<bool>,
    pub memory: Option<bool>,
    pub gui: Option<bool>,
    pub skills: Option<bool>,
}

pub fn load(conn: &Connection) -> ToolSettings {
    crate::db::get_setting(conn, TOOLS_SETTING)
        .and_then(|raw| serde_json::from_str::<ToolSettings>(&raw).ok())
        .unwrap_or_default()
}

pub fn save(conn: &Connection, settings: &ToolSettings) -> Result<(), String> {
    let raw = serde_json::to_string(settings).map_err(|e| e.to_string())?;
    crate::db::set_setting(conn, TOOLS_SETTING, &raw).map_err(|e| e.to_string())
}

/// Global switches with per-conversation overrides applied.
pub fn effective(conn: &Connection, conversation_state: Option<&str>) -> ToolSettings {
    let mut settings = load(conn);
    let Some(raw) = conversation_state else {
        return settings;
    };
    let Ok(overrides) = serde_json::from_str::<ToolOverride>(raw) else {
        return settings;
    };
    if let Some(value) = overrides.web_search {
        settings.web_search = value;
    }
    if let Some(value) = overrides.sandbox {
        settings.sandbox = value;
    }
    if let Some(value) = overrides.mcp {
        settings.mcp = value;
    }
    if let Some(value) = overrides.read_url {
        settings.read_url = value;
    }
    if let Some(value) = overrides.host {
        settings.host = value;
    }
    if let Some(value) = overrides.memory {
        settings.memory = value;
    }
    if let Some(value) = overrides.gui {
        settings.gui = value;
    }
    if let Some(value) = overrides.skills {
        settings.skills = value;
    }
    settings
}

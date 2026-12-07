//! Embedded browser for the 0.2.0 right dock.
//!
//! Each dock browser tab is a child WebView2 (Edge) attached to the main
//! window. Browsers use a dedicated data directory, are not listed in any
//! capability, and only load http(s)/about pages, so third-party content has
//! no path to Tauri IPC or app state.

use serde::{Deserialize, Serialize};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl, Wry};

#[derive(Deserialize, Clone, Copy)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserState {
    pub url: String,
}

fn browser(app: &AppHandle, label: &str) -> Result<Webview<Wry>, String> {
    app.get_webview(label)
        .ok_or_else(|| "browser tab is not open".to_string())
}

fn parse_url(url: &str) -> Result<Url, String> {
    let trimmed = url.trim();
    let candidate = if trimmed.is_empty() {
        "about:blank".to_string()
    } else if trimmed.contains("://") || trimmed.starts_with("about:") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    let parsed = candidate
        .parse::<Url>()
        .map_err(|e| format!("invalid URL: {e}"))?;
    // Only the same schemes the navigation handler allows: the initial load
    // must not be able to open file:// or a privileged page.
    match parsed.scheme() {
        "http" | "https" | "about" => Ok(parsed),
        other => Err(format!("unsupported URL scheme: {other}")),
    }
}

fn profile_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("browser-profile");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn create_impl(
    app: AppHandle,
    label: String,
    url: String,
    bounds: Bounds,
) -> Result<BrowserState, String> {
    if let Some(existing) = app.get_webview(&label) {
        let state = existing
            .url()
            .map(|value| value.to_string())
            .unwrap_or_default();
        return Ok(BrowserState { url: state });
    }
    let parsed = parse_url(&url)?;
    let window = app
        .get_window("main")
        .ok_or_else(|| "main window is not available".to_string())?;
    let profile = profile_dir(&app)?;

    let webview = window
        .add_child(
            tauri::webview::WebviewBuilder::new(&label, WebviewUrl::External(parsed))
                .data_directory(profile)
                .devtools(false)
                .zoom_hotkeys_enabled(false)
                .on_navigation(|url| {
                    matches!(url.scheme(), "http" | "https" | "about")
                })
                .on_new_window(|_url, _features| NewWindowResponse::Deny)
                .on_download(|_webview, _event| true)
                .on_page_load(|webview, _payload| {
                    let _ = webview.eval(
                        "document.addEventListener('auxclick',e=>{if(e.button===1)e.preventDefault()})",
                    );
                }),
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)),
        )
        .map_err(|e| format!("cannot create browser webview: {e}"))?;

    let _ = webview.hide();
    let state = webview
        .url()
        .map(|value| value.to_string())
        .unwrap_or_default();
    Ok(BrowserState { url: state })
}

#[tauri::command]
pub async fn browser_create(
    app: AppHandle,
    label: String,
    url: String,
    bounds: Bounds,
) -> Result<BrowserState, String> {
    tauri::async_runtime::spawn_blocking(move || create_impl(app, label, url, bounds))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn browser_set_bounds(
    app: AppHandle,
    label: String,
    bounds: Bounds,
) -> Result<(), String> {
    let webview = browser(&app, &label)?;
    webview
        .set_position(LogicalPosition::new(bounds.x, bounds.y))
        .map_err(|e| e.to_string())?;
    webview
        .set_size(LogicalSize::new(
            bounds.width.max(1.0),
            bounds.height.max(1.0),
        ))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn browser_set_visible(
    app: AppHandle,
    label: String,
    visible: bool,
) -> Result<(), String> {
    let webview = browser(&app, &label)?;
    if visible {
        webview.show().map_err(|e| e.to_string())?;
    } else {
        webview.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_navigate(
    app: AppHandle,
    label: String,
    url: String,
) -> Result<BrowserState, String> {
    let webview = browser(&app, &label)?;
    webview
        .navigate(parse_url(&url)?)
        .map_err(|e| e.to_string())?;
    Ok(BrowserState { url })
}

#[tauri::command]
pub async fn browser_reload(app: AppHandle, label: String) -> Result<(), String> {
    browser(&app, &label)?
        .reload()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_back(app: AppHandle, label: String) -> Result<(), String> {
    browser(&app, &label)?
        .eval("history.back()")
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_forward(app: AppHandle, label: String) -> Result<(), String> {
    browser(&app, &label)?
        .eval("history.forward()")
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_state(app: AppHandle, label: String) -> Result<BrowserState, String> {
    let webview = browser(&app, &label)?;
    let url = webview
        .url()
        .map(|value| value.to_string())
        .unwrap_or_default();
    Ok(BrowserState { url })
}

/// Evaluate a small script in the isolated browser page. Used for minimal
/// chrome theming (scrollbars and selection); third-party styles are untouched.
#[tauri::command]
pub async fn browser_eval(
    app: AppHandle,
    label: String,
    script: String,
) -> Result<(), String> {
    browser(&app, &label)?
        .eval(script)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_close(app: AppHandle, label: String) -> Result<(), String> {
    if let Some(webview) = app.get_webview(&label) {
        webview.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Remove the isolated browser profile from disk. The UI restarts the app after
/// this so no live WebView2 instance keeps the folder locked.
#[tauri::command]
pub async fn browser_clear_profile(app: AppHandle) -> Result<(), String> {
    let dir = profile_dir(&app)?;
    std::fs::remove_dir_all(&dir).map_err(|e| format!("cannot clear browser data: {e}"))
}

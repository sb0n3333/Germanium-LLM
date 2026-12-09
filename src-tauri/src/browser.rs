//! Embedded browser for the 0.2.0 right dock.
//!
//! Each dock browser tab is a child WebView2 (Edge) attached to the main
//! window. Browsers use a dedicated data directory, are not listed in any
//! capability, and only load http(s)/about pages, so third-party content has
//! no path to Tauri IPC or app state.

use serde::{Deserialize, Serialize};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl, Wry};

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
    pub title: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTabInfo {
    pub label: String,
    pub title: String,
    pub url: String,
    pub updated_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserPage {
    pub label: String,
    pub url: String,
    pub title: String,
    pub text: String,
}

const PAGE_SCRIPT: &str = "(() => JSON.stringify({ url: location.href, title: document.title, \
    text: (document.body ? document.body.innerText : '') }))()";

fn register(app: &AppHandle, label: &str, url: String, title: String) {
    let state = app.state::<crate::state::AppState>();
    let tab = BrowserTabInfo {
        label: label.to_string(),
        title,
        url,
        updated_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|value| value.as_millis() as i64)
            .unwrap_or(0),
    };
    if let Ok(mut tabs) = state.browsers.lock() {
        tabs.retain(|item| item.label != label);
        tabs.push(tab);
    }
}

fn unregister(app: &AppHandle, label: &str) {
    let state = app.state::<crate::state::AppState>();
    if let Ok(mut tabs) = state.browsers.lock() {
        tabs.retain(|item| item.label != label);
    }
}

/// Open browser tabs, newest first. Used by the agent browser tools.
pub fn tabs(app: &AppHandle) -> Vec<BrowserTabInfo> {
    let state = app.state::<crate::state::AppState>();
    let mut tabs: Vec<BrowserTabInfo> = state
        .browsers
        .lock()
        .map(|value| value.clone())
        .unwrap_or_default();
    tabs.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    tabs
}

fn newest_label(app: &AppHandle) -> Option<String> {
    tabs(app).into_iter().next().map(|tab| tab.label)
}

/// Read the rendered text of a browser tab through `eval_with_callback`.
/// Third-party pages stay isolated: only this small script is evaluated.
pub async fn page_content(app: &AppHandle, label: &str) -> Result<BrowserPage, String> {
    let webview = browser(app, label)?;
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let tx = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
    webview
        .eval_with_callback(PAGE_SCRIPT, move |result| {
            if let Ok(mut slot) = tx.lock() {
                if let Some(sender) = slot.take() {
                    let _ = sender.send(result);
                }
            }
        })
        .map_err(|e| format!("cannot read the page: {e}"))?;
    let raw = tokio::time::timeout(std::time::Duration::from_secs(10), rx)
        .await
        .map_err(|_| "the page did not respond".to_string())?
        .map_err(|_| "the page eval channel closed".to_string())?;
    let parse = |value: &str| -> Option<BrowserPage> {
        let value: serde_json::Value = serde_json::from_str(value).ok()?;
        let value = match value {
            serde_json::Value::String(inner) => serde_json::from_str(&inner).ok()?,
            other => other,
        };
        Some(BrowserPage {
            label: label.to_string(),
            url: value["url"].as_str().unwrap_or("").to_string(),
            title: value["title"].as_str().unwrap_or("").to_string(),
            text: value["text"].as_str().unwrap_or("").to_string(),
        })
    };
    let page = parse(&raw).ok_or_else(|| "cannot parse the page content".to_string())?;
    register(app, label, page.url.clone(), page.title.clone());
    Ok(page)
}

/// Navigate a tab (or ask the UI to open one) and return its label.
pub async fn open_or_navigate(app: &AppHandle, url: &str) -> Result<String, String> {
    if let Some(label) = newest_label(app) {
        if let Some(webview) = app.get_webview(&label) {
            webview
                .navigate(parse_url(url)?)
                .map_err(|e| e.to_string())?;
            register(app, &label, url.to_string(), String::new());
            return Ok(label);
        }
    }
    // No dock tab yet: the frontend creates one and we wait for registration.
    let _ = app.emit("browser://open", serde_json::json!({ "url": url }));
    for _ in 0..40 {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        if let Some(label) = newest_label(app) {
            if app.get_webview(&label).is_some() {
                let _ = app.emit("browser://navigate", serde_json::json!({ "url": url }));
                return Ok(label);
            }
        }
    }
    Err("no browser tab is open; open the Browser tab in the dock first".to_string())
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
        register(&app, &label, state.clone(), String::new());
        return Ok(BrowserState {
            url: state,
            title: String::new(),
        });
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
    register(&app, &label, state.clone(), String::new());
    Ok(BrowserState {
        url: state,
        title: String::new(),
    })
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
    register(&app, &label, url.clone(), String::new());
    Ok(BrowserState {
        url,
        title: String::new(),
    })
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
    let title = String::new();
    register(&app, &label, url.clone(), title.clone());
    Ok(BrowserState { url, title })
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
    unregister(&app, &label);
    Ok(())
}

/// Remove the isolated browser profile from disk. The UI restarts the app after
/// this so no live WebView2 instance keeps the folder locked.
#[tauri::command]
pub async fn browser_clear_profile(app: AppHandle) -> Result<(), String> {
    let dir = profile_dir(&app)?;
    std::fs::remove_dir_all(&dir).map_err(|e| format!("cannot clear browser data: {e}"))
}

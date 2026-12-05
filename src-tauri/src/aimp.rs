use serde::Serialize;

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AimpStatus {
    pub available: bool,
    pub playing: bool,
    pub title: String,
    pub artist: String,
    pub position_ms: i64,
    pub duration_ms: i64,
}

#[cfg(not(target_os = "windows"))]
pub fn status() -> AimpStatus {
    AimpStatus::default()
}

#[cfg(not(target_os = "windows"))]
pub fn control(_action: &str) -> Result<AimpStatus, String> {
    Err("AIMP integration is only available on Windows".to_string())
}

#[cfg(target_os = "windows")]
mod win {
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, TRUE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowTextW, SendMessageW,
    };

    const WM_APPCOMMAND: u32 = 0x0319;
    const APPCOMMAND_MEDIA_NEXTTRACK: usize = 11;
    const APPCOMMAND_MEDIA_PREVIOUSTRACK: usize = 12;
    const APPCOMMAND_MEDIA_PLAY_PAUSE: usize = 14;

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let out = unsafe { &mut *(lparam as *mut HWND) };
        let mut class = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32) };
        if len <= 0 {
            return TRUE;
        }
        let name = String::from_utf16_lossy(&class[..len as usize]);
        if name.eq_ignore_ascii_case("TAIMPMainForm") {
            *out = hwnd;
            return 0; // stop enumeration
        }
        TRUE
    }

    pub fn find_window() -> Option<HWND> {
        let mut found: HWND = std::ptr::null_mut();
        unsafe {
            EnumWindows(Some(enum_proc), &mut found as *mut HWND as LPARAM);
        }
        if found.is_null() {
            None
        } else {
            Some(found)
        }
    }

    pub fn window_title(hwnd: HWND) -> String {
        let mut buffer = [0u16; 512];
        let len = unsafe { GetWindowTextW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32) };
        if len <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buffer[..len as usize])
    }

    pub fn send_command(hwnd: HWND, command: usize) {
        let param = ((command & 0xFFFF) << 16) as isize;
        unsafe {
            SendMessageW(hwnd, WM_APPCOMMAND, hwnd as usize, param);
        }
    }

    pub fn play_pause(hwnd: HWND) {
        send_command(hwnd, APPCOMMAND_MEDIA_PLAY_PAUSE);
    }
    pub fn next(hwnd: HWND) {
        send_command(hwnd, APPCOMMAND_MEDIA_NEXTTRACK);
    }
    pub fn prev(hwnd: HWND) {
        send_command(hwnd, APPCOMMAND_MEDIA_PREVIOUSTRACK);
    }
}

#[cfg(target_os = "windows")]
pub fn status() -> AimpStatus {
    let Some(hwnd) = win::find_window() else {
        return AimpStatus::default();
    };
    let title = win::window_title(hwnd);
    if title.trim().is_empty() {
        return AimpStatus {
            available: true,
            playing: false,
            ..AimpStatus::default()
        };
    }
    let (artist, track) = split_title(&title);
    AimpStatus {
        available: true,
        // The AIMP remote interface does not expose a reliable play/pause flag.
        // The UI treats the button as a toggle, so assume playback is active.
        playing: true,
        title: track,
        artist,
        position_ms: 0,
        duration_ms: 0,
    }
}

#[cfg(target_os = "windows")]
pub fn control(action: &str) -> Result<AimpStatus, String> {
    let Some(hwnd) = win::find_window() else {
        return Err("AIMP is not running".to_string());
    };
    match action {
        "play_pause" | "play" | "pause" => win::play_pause(hwnd),
        "next" => win::next(hwnd),
        "prev" => win::prev(hwnd),
        other => return Err(format!("unknown AIMP action: {other}")),
    }
    std::thread::sleep(std::time::Duration::from_millis(120));
    Ok(status())
}

/// AIMP puts "Artist - Title" in the main window title.
#[cfg(target_os = "windows")]
fn split_title(raw: &str) -> (String, String) {
    let text = raw.trim();
    if let Some((artist, track)) = text.split_once(" - ") {
        (artist.trim().to_string(), track.trim().to_string())
    } else {
        (String::new(), text.to_string())
    }
}

#[tauri::command]
pub fn aimp_status() -> AimpStatus {
    status()
}

#[tauri::command]
pub fn aimp_control(action: String) -> Result<AimpStatus, String> {
    control(&action)
}

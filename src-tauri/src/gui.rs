//! Windows GUI control for the 0.2.0 agent checklist.
//!
//! Exposes window enumeration/manipulation, mouse and keyboard injection and
//! screenshots. Everything here is gated behind the `gui` tool switch and is
//! treated as dangerous by the approval layer. Coordinates are physical screen
//! pixels; the virtual-screen origin can be negative on multi-monitor setups.

use serde::Serialize;

#[cfg(windows)]
use windows_sys::Win32::Foundation::{HWND, LPARAM, RECT, TRUE};
#[cfg(windows)]
use windows_sys::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, SRCCOPY,
};
#[cfg(windows)]
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY,
    KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
    MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
    MOUSEEVENTF_WHEEL, MOUSEINPUT, VK_BACK, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END, VK_ESCAPE,
    VK_F1, VK_HOME, VK_LEFT, VK_LWIN, VK_MENU, VK_RETURN, VK_RIGHT, VK_SHIFT, VK_SPACE, VK_TAB,
    VK_UP,
};
#[cfg(windows)]
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetSystemMetrics, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, IsZoomed, PostMessageW, SetCursorPos,
    SetForegroundWindow, SetWindowPos, ShowWindow, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
    SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_MAXIMIZE, SW_MINIMIZE, SW_RESTORE, SWP_NOACTIVATE,
    SWP_NOZORDER, WM_CLOSE,
};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    pub id: i64,
    pub title: String,
    pub pid: u32,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub minimized: bool,
    pub maximized: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotInfo {
    pub path: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[cfg(windows)]
unsafe extern "system" fn enum_window(hwnd: HWND, lparam: LPARAM) -> windows_sys::core::BOOL {
    let out = unsafe { &mut *(lparam as *mut Vec<WindowInfo>) };
    if out.len() >= 300 {
        return TRUE;
    }
    if unsafe { IsWindowVisible(hwnd) } == 0 {
        return TRUE;
    }
    let len = unsafe { GetWindowTextLengthW(hwnd) };
    if len <= 0 {
        return TRUE;
    }
    let mut buffer = vec![0u16; (len + 1) as usize];
    let read = unsafe { GetWindowTextW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32) };
    if read <= 0 {
        return TRUE;
    }
    let title = String::from_utf16_lossy(&buffer[..read as usize])
        .trim()
        .to_string();
    if title.is_empty() {
        return TRUE;
    }
    let mut rect = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    unsafe { GetWindowRect(hwnd, &mut rect) };
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    out.push(WindowInfo {
        id: hwnd as isize as i64,
        title,
        pid,
        x: rect.left,
        y: rect.top,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
        minimized: unsafe { IsIconic(hwnd) } != 0,
        maximized: unsafe { IsZoomed(hwnd) } != 0,
    });
    TRUE
}

/// Enumerate visible top-level windows with a non-empty title.
#[cfg(windows)]
pub fn list_windows() -> Result<Vec<WindowInfo>, String> {
    let mut windows: Vec<WindowInfo> = Vec::new();
    let ok = unsafe {
        EnumWindows(
            Some(enum_window),
            &mut windows as *mut Vec<WindowInfo> as LPARAM,
        )
    };
    if ok == 0 {
        return Err("EnumWindows failed".to_string());
    }
    Ok(windows)
}

#[cfg(not(windows))]
pub fn list_windows() -> Result<Vec<WindowInfo>, String> {
    Err("GUI control is only available on Windows".to_string())
}

#[cfg(windows)]
fn hwnd_of(id: i64) -> HWND {
    id as isize as HWND
}

#[cfg(windows)]
pub fn focus_window(id: i64) -> Result<(), String> {
    let hwnd = hwnd_of(id);
    if unsafe { IsIconic(hwnd) } != 0 {
        unsafe { ShowWindow(hwnd, SW_RESTORE) };
    } else {
        unsafe { ShowWindow(hwnd, SW_RESTORE) };
    }
    if unsafe { SetForegroundWindow(hwnd) } == 0 {
        return Err("Windows refused to focus that window".to_string());
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn focus_window(_id: i64) -> Result<(), String> {
    Err("GUI control is only available on Windows".to_string())
}

#[cfg(windows)]
pub fn window_action(id: i64, action: &str) -> Result<(), String> {
    let hwnd = hwnd_of(id);
    match action {
        "minimize" => {
            unsafe { ShowWindow(hwnd, SW_MINIMIZE) };
        }
        "maximize" => {
            unsafe { ShowWindow(hwnd, SW_MAXIMIZE) };
        }
        "restore" => {
            unsafe { ShowWindow(hwnd, SW_RESTORE) };
        }
        "close" => {
            unsafe { PostMessageW(hwnd, WM_CLOSE, 0, 0) };
        }
        other => return Err(format!("unknown window action '{other}'")),
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn window_action(_id: i64, _action: &str) -> Result<(), String> {
    Err("GUI control is only available on Windows".to_string())
}

#[cfg(windows)]
pub fn move_window(id: i64, x: i32, y: i32, width: i32, height: i32) -> Result<(), String> {
    let hwnd = hwnd_of(id);
    let ok = unsafe {
        SetWindowPos(
            hwnd,
            std::ptr::null_mut(),
            x,
            y,
            width.max(1),
            height.max(1),
            SWP_NOZORDER | SWP_NOACTIVATE,
        )
    };
    if ok == 0 {
        return Err("SetWindowPos failed".to_string());
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn move_window(_id: i64, _x: i32, _y: i32, _w: i32, _h: i32) -> Result<(), String> {
    Err("GUI control is only available on Windows".to_string())
}

#[cfg(windows)]
fn send_inputs(inputs: &[INPUT]) {
    if inputs.is_empty() {
        return;
    }
    unsafe {
        SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        );
    }
}

#[cfg(windows)]
fn mouse_input(flags: u32, dx: i32, dy: i32, data: u32) -> INPUT {
    let mut input = INPUT::default();
    input.r#type = INPUT_MOUSE;
    input.Anonymous.mi = MOUSEINPUT {
        dx,
        dy,
        mouseData: data,
        dwFlags: flags,
        time: 0,
        dwExtraInfo: 0,
    };
    input
}

/// Move the hardware cursor to physical screen coordinates.
#[cfg(windows)]
pub fn mouse_move(x: i32, y: i32) -> Result<(), String> {
    if unsafe { SetCursorPos(x, y) } == 0 {
        return Err("SetCursorPos failed".to_string());
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn mouse_move(_x: i32, _y: i32) -> Result<(), String> {
    Err("GUI control is only available on Windows".to_string())
}

#[cfg(windows)]
pub fn mouse_click(x: Option<i32>, y: Option<i32>, button: &str, count: u32) -> Result<(), String> {
    if let (Some(x), Some(y)) = (x, y) {
        mouse_move(x, y)?;
    }
    let (down, up) = match button {
        "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
    };
    let clicks = count.clamp(1, 3);
    for _ in 0..clicks {
        send_inputs(&[mouse_input(down, 0, 0, 0), mouse_input(up, 0, 0, 0)]);
        std::thread::sleep(std::time::Duration::from_millis(40));
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn mouse_click(
    _x: Option<i32>,
    _y: Option<i32>,
    _button: &str,
    _count: u32,
) -> Result<(), String> {
    Err("GUI control is only available on Windows".to_string())
}

#[cfg(windows)]
pub fn mouse_scroll(amount: i32) -> Result<(), String> {
    let delta = (amount as u32).wrapping_mul(120);
    send_inputs(&[mouse_input(MOUSEEVENTF_WHEEL, 0, 0, delta)]);
    Ok(())
}

#[cfg(not(windows))]
pub fn mouse_scroll(_amount: i32) -> Result<(), String> {
    Err("GUI control is only available on Windows".to_string())
}

#[cfg(windows)]
fn vk_for(name: &str) -> Option<u16> {
    let lower = name.trim().to_ascii_lowercase();
    let mapped = match lower.as_str() {
        "ctrl" | "control" => VK_CONTROL,
        "shift" => VK_SHIFT,
        "alt" => VK_MENU,
        "win" | "meta" | "super" => VK_LWIN,
        "enter" | "return" => VK_RETURN,
        "tab" => VK_TAB,
        "esc" | "escape" => VK_ESCAPE,
        "space" => VK_SPACE,
        "backspace" => VK_BACK,
        "delete" | "del" => VK_DELETE,
        "home" => VK_HOME,
        "end" => VK_END,
        "left" => VK_LEFT,
        "right" => VK_RIGHT,
        "up" => VK_UP,
        "down" => VK_DOWN,
        _ => {
            if lower.len() == 1 {
                let ch = lower.chars().next().unwrap();
                if ch.is_ascii_alphabetic() {
                    return Some(ch.to_ascii_uppercase() as u16);
                }
                if ch.is_ascii_digit() {
                    return Some(ch as u16);
                }
            }
            if let Some(number) = lower.strip_prefix('f') {
                if let Ok(index) = number.parse::<u16>() {
                    if (1..=24).contains(&index) {
                        return Some(VK_F1 + index - 1);
                    }
                }
            }
            return None;
        }
    };
    Some(mapped)
}

#[cfg(windows)]
fn key_input(vk: u16, flags: u32) -> INPUT {
    let mut input = INPUT::default();
    input.r#type = INPUT_KEYBOARD;
    input.Anonymous.ki = KEYBDINPUT {
        wVk: vk,
        wScan: 0,
        dwFlags: flags,
        time: 0,
        dwExtraInfo: 0,
    };
    input
}

#[cfg(windows)]
fn is_extended(vk: u16) -> bool {
    matches!(
        vk,
        VK_LEFT | VK_RIGHT | VK_UP | VK_DOWN | VK_HOME | VK_END | VK_DELETE | VK_LWIN
    )
}

/// Press a key combination such as `ctrl+shift+s` or a single key like `enter`.
#[cfg(windows)]
pub fn key_press(combo: &str) -> Result<(), String> {
    let parts: Vec<&str> = combo
        .split('+')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect();
    if parts.is_empty() {
        return Err("gui_key: empty key".to_string());
    }
    let mut modifiers: Vec<u16> = Vec::new();
    let mut main: Option<u16> = None;
    for (index, part) in parts.iter().enumerate() {
        let vk = vk_for(part)
            .ok_or_else(|| format!("gui_key: unknown key '{part}'"))?;
        if index + 1 == parts.len() {
            main = Some(vk);
        } else {
            modifiers.push(vk);
        }
    }
    let main = main.ok_or_else(|| "gui_key: no key".to_string())?;

    let mut inputs: Vec<INPUT> = Vec::new();
    for vk in &modifiers {
        let flags = if is_extended(*vk) {
            KEYEVENTF_EXTENDEDKEY
        } else {
            0
        };
        inputs.push(key_input(*vk, flags));
    }
    let main_flags = if is_extended(main) {
        KEYEVENTF_EXTENDEDKEY
    } else {
        0
    };
    inputs.push(key_input(main, main_flags));
    inputs.push(key_input(main, main_flags | KEYEVENTF_KEYUP));
    for vk in modifiers.iter().rev() {
        let flags = if is_extended(*vk) {
            KEYEVENTF_EXTENDEDKEY
        } else {
            0
        };
        inputs.push(key_input(*vk, flags | KEYEVENTF_KEYUP));
    }
    send_inputs(&inputs);
    Ok(())
}

#[cfg(not(windows))]
pub fn key_press(_combo: &str) -> Result<(), String> {
    Err("GUI control is only available on Windows".to_string())
}

/// Type arbitrary Unicode text into the focused control.
#[cfg(windows)]
pub fn type_text(text: &str) -> Result<(), String> {
    let mut inputs: Vec<INPUT> = Vec::new();
    for unit in text.encode_utf16() {
        let mut down = INPUT::default();
        down.r#type = INPUT_KEYBOARD;
        down.Anonymous.ki = KEYBDINPUT {
            wVk: 0,
            wScan: unit,
            dwFlags: KEYEVENTF_UNICODE,
            time: 0,
            dwExtraInfo: 0,
        };
        let mut up = down;
        up.Anonymous.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
        inputs.push(down);
        inputs.push(up);
    }
    send_inputs(&inputs);
    Ok(())
}

#[cfg(not(windows))]
pub fn type_text(_text: &str) -> Result<(), String> {
    Err("GUI control is only available on Windows".to_string())
}

/// Capture the whole virtual desktop into a PNG file.
#[cfg(windows)]
pub fn screenshot(path: &std::path::Path) -> Result<ScreenshotInfo, String> {
    let x = unsafe { GetSystemMetrics(SM_XVIRTUALSCREEN) };
    let y = unsafe { GetSystemMetrics(SM_YVIRTUALSCREEN) };
    let width = unsafe { GetSystemMetrics(SM_CXVIRTUALSCREEN) };
    let height = unsafe { GetSystemMetrics(SM_CYVIRTUALSCREEN) };
    if width <= 0 || height <= 0 {
        return Err("cannot determine the screen size".to_string());
    }

    let screen_dc = unsafe { GetDC(std::ptr::null_mut()) };
    if screen_dc.is_null() {
        return Err("GetDC failed".to_string());
    }
    let memory_dc = unsafe { CreateCompatibleDC(screen_dc) };
    if memory_dc.is_null() {
        unsafe { ReleaseDC(std::ptr::null_mut(), screen_dc) };
        return Err("CreateCompatibleDC failed".to_string());
    }
    let bitmap = unsafe { CreateCompatibleBitmap(screen_dc, width, height) };
    if bitmap.is_null() {
        unsafe {
            DeleteDC(memory_dc);
            ReleaseDC(std::ptr::null_mut(), screen_dc);
        }
        return Err("CreateCompatibleBitmap failed".to_string());
    }
    let previous = unsafe { SelectObject(memory_dc, bitmap) };
    let copied = unsafe { BitBlt(memory_dc, 0, 0, width, height, screen_dc, x, y, SRCCOPY) };

    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: 0,
            biSizeImage: (width * height * 4) as u32,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
        },
        bmiColors: [Default::default()],
    };
    let mut buffer = vec![0u8; (width * height * 4) as usize];
    let lines = unsafe {
        GetDIBits(
            memory_dc,
            bitmap,
            0,
            height as u32,
            buffer.as_mut_ptr() as *mut core::ffi::c_void,
            &mut info,
            DIB_RGB_COLORS,
        )
    };

    unsafe {
        SelectObject(memory_dc, previous);
        DeleteObject(bitmap);
        DeleteDC(memory_dc);
        ReleaseDC(std::ptr::null_mut(), screen_dc);
    }

    if copied == 0 || lines == 0 {
        return Err("screen capture failed".to_string());
    }

    for pixel in buffer.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        pixel[3] = 255;
    }
    let image = image::RgbaImage::from_raw(width as u32, height as u32, buffer)
        .ok_or_else(|| "cannot build the screenshot image".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    image
        .save(path)
        .map_err(|e| format!("cannot save the screenshot: {e}"))?;

    Ok(ScreenshotInfo {
        path: path.to_string_lossy().into_owned(),
        x,
        y,
        width,
        height,
    })
}

#[cfg(not(windows))]
pub fn screenshot(_path: &std::path::Path) -> Result<ScreenshotInfo, String> {
    Err("GUI control is only available on Windows".to_string())
}

// ---------------------------------------------------------------------------
// Tauri commands (used by the dock / settings preview, not by the model)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn gui_list_windows() -> Result<Vec<WindowInfo>, String> {
    list_windows()
}

#[tauri::command]
pub fn gui_focus_window(id: i64) -> Result<(), String> {
    focus_window(id)
}

#[tauri::command]
pub fn gui_window_action(id: i64, action: String) -> Result<(), String> {
    window_action(id, &action)
}

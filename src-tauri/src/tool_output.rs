//! Bounded tool output: keep a short preview for the model and save the full
//! text to a retained file so large results can be paged with `workspace_read_file`.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

pub const MAX_LINES: usize = 2_000;
pub const MAX_BYTES: usize = 50 * 1024;
const RETENTION: Duration = Duration::from_secs(7 * 24 * 60 * 60);

fn count_lines(text: &str) -> usize {
    if text.is_empty() {
        return 0;
    }
    let breaks = text.bytes().filter(|byte| *byte == b'\n').count();
    if text.ends_with('\n') { breaks } else { breaks + 1 }
}

fn line_bound(text: &str, max_lines: usize) -> usize {
    let mut lines = 0usize;
    for (index, byte) in text.bytes().enumerate() {
        if byte == b'\n' {
            lines += 1;
            if lines >= max_lines {
                return index + 1;
            }
        }
    }
    text.len()
}

fn byte_bound(text: &str, max_bytes: usize) -> usize {
    if text.len() <= max_bytes {
        return text.len();
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    end
}

fn cleanup(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with("tool_") {
            continue;
        }
        let stale = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age > RETENTION);
        if stale {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

pub fn save_full(base: Option<&Path>, text: &str) -> Option<PathBuf> {
    let base = base?;
    let dir = base.join("tool-output");
    std::fs::create_dir_all(&dir).ok()?;
    cleanup(&dir);
    let path = dir.join(format!("tool_{}.txt", uuid::Uuid::new_v4().simple()));
    std::fs::write(&path, text).ok()?;
    Some(path)
}

/// Limit a tool result to 2000 lines / 50 KiB. When cut, the complete text is
/// written to `tool-output/` and the preview points to that file.
pub fn bound(base: Option<&Path>, text: String) -> String {
    let total_lines = count_lines(&text);
    if total_lines <= MAX_LINES && text.len() <= MAX_BYTES {
        return text;
    }
    let end = line_bound(&text, MAX_LINES).min(byte_bound(&text, MAX_BYTES));
    let mut shown_end = end;
    if text[..shown_end].ends_with("\r\n") {
        shown_end -= 2;
    } else if text[..shown_end].ends_with('\n') {
        shown_end -= 1;
    }
    let shown = &text[..shown_end];
    let shown_lines = count_lines(shown);
    let saved = save_full(base, &text);
    let mut out = String::from(shown);
    out.push_str(&format!(
        "\n\n[output truncated: showing {shown_lines} of {total_lines} lines ({shown_end} of {} bytes).",
        text.len()
    ));
    match saved {
        Some(path) => out.push_str(&format!(
            " Full output saved to: {}. Use workspace_read_file with offset/limit to read more.]",
            path.display()
        )),
        None => out.push_str("]"),
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_output_is_untouched() {
        assert_eq!(bound(None, "ok".to_string()), "ok");
    }

    #[test]
    fn long_output_is_truncated_and_saved() {
        let dir = std::env::temp_dir().join(format!("germanium-tool-output-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let text = (0..MAX_LINES + 10).map(|i| format!("line {i}\n")).collect::<String>();
        let out = bound(Some(&dir), text);
        assert!(out.contains("output truncated"), "{out}");
        assert!(out.contains("Full output saved to:"), "{out}");
        let saved = std::fs::read_dir(dir.join("tool-output")).unwrap().count();
        assert_eq!(saved, 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

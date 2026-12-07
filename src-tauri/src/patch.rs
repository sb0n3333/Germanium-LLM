//! Multi-file unified-diff patch engine for `host_apply_patch`.
//!
//! Parses a standard unified diff, applies every hunk in memory with exact and
//! whitespace-tolerant fuzzy matching, and writes all files only after every
//! hunk succeeded. A failed hunk leaves the working tree untouched.

use std::path::PathBuf;

use serde::Serialize;

use crate::checkpoints;
use crate::workspace;

#[derive(Clone, Debug)]
enum HunkLine {
    Context(String),
    Remove(String),
    Add(String),
}

#[derive(Clone, Debug)]
struct Hunk {
    old_start: usize,
    lines: Vec<HunkLine>,
}

#[derive(Clone, Debug)]
struct FilePatch {
    path: String,
    hunks: Vec<Hunk>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchResult {
    pub files: usize,
    pub hunks: usize,
    pub dry_run: bool,
    pub diff: String,
    /// Paths relative to the project root that were written (empty for dry runs).
    pub changed: Vec<String>,
}

fn clean_path(raw: &str) -> String {
    let first = raw.split('\t').next().unwrap_or(raw).trim();
    let stripped = first
        .strip_prefix("b/")
        .or_else(|| first.strip_prefix("a/"))
        .unwrap_or(first);
    stripped.trim_matches('"').to_string()
}

fn parse_hunk_header(line: &str) -> Option<usize> {
    // @@ -old_start,old_count +new_start,new_count @@
    let rest = line.strip_prefix("@@ -")?;
    let start = rest.split(|c: char| c == ',' || c == ' ').next()?;
    start.trim().parse::<usize>().ok().map(|n| n.saturating_sub(1))
}

fn parse(patch: &str) -> Result<Vec<FilePatch>, String> {
    let mut files: Vec<FilePatch> = Vec::new();
    let mut current: Option<FilePatch> = None;
    let mut in_hunk = false;

    for raw in patch.replace("\r\n", "\n").lines() {
        if raw.starts_with("+++ ") {
            if let Some(file) = current.take() {
                if !file.hunks.is_empty() {
                    files.push(file);
                }
            }
            let path = clean_path(&raw[4..]);
            if path == "/dev/null" {
                current = None;
                in_hunk = false;
                continue;
            }
            current = Some(FilePatch {
                path,
                hunks: Vec::new(),
            });
            in_hunk = false;
            continue;
        }
        if raw.starts_with("@@ ") || raw.starts_with("@@-") {
            if let Some(file) = current.as_mut() {
                let Some(old_start) = parse_hunk_header(raw) else {
                    return Err(format!("cannot parse hunk header: {raw}"));
                };
                file.hunks.push(Hunk {
                    old_start,
                    lines: Vec::new(),
                });
                in_hunk = true;
            }
            continue;
        }
        if raw.starts_with("--- ") || raw.starts_with("diff --git ") || raw.starts_with("index ") {
            continue;
        }
        if raw.starts_with("\\ No newline") {
            continue;
        }
        if !in_hunk {
            continue;
        }
        let Some(file) = current.as_mut() else {
            continue;
        };
        let Some(hunk) = file.hunks.last_mut() else {
            continue;
        };
        if let Some(text) = raw.strip_prefix(' ') {
            hunk.lines.push(HunkLine::Context(text.to_string()));
        } else if let Some(text) = raw.strip_prefix('-') {
            hunk.lines.push(HunkLine::Remove(text.to_string()));
        } else if let Some(text) = raw.strip_prefix('+') {
            hunk.lines.push(HunkLine::Add(text.to_string()));
        } else if raw.is_empty() {
            hunk.lines.push(HunkLine::Context(String::new()));
        }
    }
    if let Some(file) = current.take() {
        if !file.hunks.is_empty() {
            files.push(file);
        }
    }
    if files.is_empty() {
        return Err("patch contains no file hunks".to_string());
    }
    Ok(files)
}

fn split_lines(text: &str) -> (Vec<String>, bool, bool) {
    let crlf = text.contains("\r\n");
    let trailing = text.ends_with('\n');
    let mut lines: Vec<String> = text
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line).to_string())
        .collect();
    if trailing {
        lines.pop();
    }
    (lines, crlf, trailing)
}

fn join_lines(lines: &[String], crlf: bool, trailing: bool) -> String {
    let newline = if crlf { "\r\n" } else { "\n" };
    let mut out = lines.join(newline);
    if trailing {
        out.push_str(newline);
    }
    out
}

fn matches_exact(lines: &[String], at: usize, sequence: &[String]) -> bool {
    at + sequence.len() <= lines.len()
        && lines[at..at + sequence.len()]
            .iter()
            .zip(sequence)
            .all(|(left, right)| left == right)
}

fn matches_fuzzy(lines: &[String], at: usize, sequence: &[String]) -> bool {
    at + sequence.len() <= lines.len()
        && lines[at..at + sequence.len()]
            .iter()
            .zip(sequence)
            .all(|(left, right)| left.trim_end() == right.trim_end())
}

fn find_hunk(
    lines: &[String],
    expected: usize,
    sequence: &[String],
) -> Option<(usize, bool)> {
    if sequence.is_empty() {
        return Some((expected.min(lines.len()), false));
    }
    if matches_exact(lines, expected, sequence) {
        return Some((expected, false));
    }
    // Nearby exact match.
    let window = 48usize;
    let start = expected.saturating_sub(window);
    let end = (expected + window).min(lines.len());
    for at in start..=end {
        if matches_exact(lines, at, sequence) {
            return Some((at, true));
        }
    }
    // Global exact match.
    for at in 0..=lines.len().saturating_sub(sequence.len()) {
        if matches_exact(lines, at, sequence) {
            return Some((at, true));
        }
    }
    // Whitespace-tolerant fallback.
    for at in start..=end {
        if matches_fuzzy(lines, at, sequence) {
            return Some((at, true));
        }
    }
    for at in 0..=lines.len().saturating_sub(sequence.len()) {
        if matches_fuzzy(lines, at, sequence) {
            return Some((at, true));
        }
    }
    None
}

fn apply_hunks(original: &str, patch: &FilePatch) -> Result<String, String> {
    let (mut lines, crlf, trailing) = split_lines(original);
    let mut delta: isize = 0;

    for (index, hunk) in patch.hunks.iter().enumerate() {
        let old_sequence: Vec<String> = hunk
            .lines
            .iter()
            .filter_map(|line| match line {
                HunkLine::Context(text) | HunkLine::Remove(text) => Some(text.clone()),
                HunkLine::Add(_) => None,
            })
            .collect();
        let expected = (hunk.old_start as isize + delta).max(0) as usize;
        let Some((at, fuzzy)) = find_hunk(&lines, expected, &old_sequence) else {
            return Err(format!(
                "hunk {} for '{}' did not match (expected line {})",
                index + 1,
                patch.path,
                hunk.old_start + 1
            ));
        };
        let mut replacement: Vec<String> = Vec::new();
        let mut consumed = 0usize;
        for line in &hunk.lines {
            match line {
                HunkLine::Context(_) => {
                    // Keep the file's existing line so fuzzy matches do not
                    // rewrite untouched whitespace.
                    if let Some(existing) = lines.get(at + consumed) {
                        replacement.push(existing.clone());
                    }
                    consumed += 1;
                }
                HunkLine::Remove(_) => {
                    consumed += 1;
                }
                HunkLine::Add(text) => replacement.push(text.clone()),
            }
        }
        if consumed != old_sequence.len() {
            return Err(format!(
                "hunk {} for '{}' has an inconsistent line count",
                index + 1,
                patch.path
            ));
        }
        lines.splice(at..at + consumed, replacement);
        delta += hunk.lines.iter().filter(|l| matches!(l, HunkLine::Add(_))).count() as isize
            - hunk.lines.iter().filter(|l| matches!(l, HunkLine::Remove(_))).count() as isize;
        if fuzzy {
            // Keep going; the summary reports the applied patch.
        }
    }

    Ok(join_lines(&lines, crlf, trailing))
}

fn diff_preview(path: &str, old: &str, new: &str) -> String {
    use similar::{ChangeTag, TextDiff};
    let diff = TextDiff::from_lines(old, new);
    let mut out = String::new();
    out.push_str(&format!("--- a/{path}\n+++ b/{path}\n"));
    for group in diff.grouped_ops(3) {
        let old_start = group.first().map(|op| op.old_range().start).unwrap_or(0);
        let old_end = group.last().map(|op| op.old_range().end).unwrap_or(old_start);
        let new_start = group.first().map(|op| op.new_range().start).unwrap_or(0);
        let new_end = group.last().map(|op| op.new_range().end).unwrap_or(new_start);
        // Hunk header so the preview carries line numbers like a real diff.
        out.push_str(&format!(
            "@@ -{},{} +{},{} @@\n",
            old_start + 1,
            old_end - old_start,
            new_start + 1,
            new_end - new_start
        ));
        for op in group {
            for change in diff.iter_changes(&op) {
                let sign = match change.tag() {
                    ChangeTag::Delete => '-',
                    ChangeTag::Insert => '+',
                    ChangeTag::Equal => ' ',
                };
                out.push(sign);
                out.push_str(change.value());
                if !change.value().ends_with('\n') {
                    out.push('\n');
                }
            }
        }
    }
    out
}

pub fn apply(
    conn: &rusqlite::Connection,
    conversation_id: &str,
    patch_text: &str,
    dry_run: bool,
    checkpoint_base: Option<&std::path::Path>,
) -> Result<PatchResult, String> {
    let root = workspace::engine_root(conn, conversation_id)?;
    let files = parse(patch_text)?;

    let mut planned: Vec<(PathBuf, String, String)> = Vec::new();
    let mut diff = String::new();
    let mut hunk_count = 0usize;
    let mut changed: Vec<String> = Vec::new();

    for file in &files {
        let path = workspace::resolve_inside(&root, &file.path)?;
        let original = std::fs::read_to_string(&path)
            .map_err(|e| format!("cannot read '{}': {e}", file.path))?;
        let next = apply_hunks(&original, file)?;
        hunk_count += file.hunks.len();
        diff.push_str(&diff_preview(&file.path, &original, &next));
        planned.push((path, original, next));
    }

    let mut diff = diff;
    let lines: Vec<&str> = diff.lines().collect();
    if lines.len() > 400 {
        diff = lines[..400].join("\n");
        diff.push_str("\n… diff truncated …\n");
    }

    if !dry_run {
        if let Some(base) = checkpoint_base {
            let snapshots: Vec<(String, String, String)> = planned
                .iter()
                .map(|(path, original, _)| {
                    (
                        path.to_string_lossy().into_owned(),
                        workspace::relative_path(&root, path),
                        original.clone(),
                    )
                })
                .collect();
            let _ = checkpoints::create(base, conversation_id, "host_apply_patch", &snapshots);
        }
        let mut written: Vec<(PathBuf, String)> = Vec::new();
        for (path, original, next) in &planned {
            match std::fs::write(path, next) {
                Ok(()) => {
                    written.push((path.clone(), original.clone()));
                    changed.push(workspace::relative_path(&root, path));
                }
                Err(error) => {
                    // Roll back everything written in this call.
                    for (rollback_path, rollback_text) in written.iter().rev() {
                        let _ = std::fs::write(rollback_path, rollback_text);
                    }
                    return Err(format!(
                        "cannot write '{}': {error}; all changes were rolled back",
                        path.display()
                    ));
                }
            }
        }
    }

    Ok(PatchResult {
        files: files.len(),
        hunks: hunk_count,
        dry_run,
        diff,
        changed,
    })
}

/// Convenience for the dock/tests: apply a patch against an explicit root.
#[allow(dead_code)]
pub fn apply_at_root(
    root: &std::path::Path,
    patch_text: &str,
    dry_run: bool,
) -> Result<PatchResult, String> {
    let files = parse(patch_text)?;
    let mut planned: Vec<(PathBuf, String, String)> = Vec::new();
    let mut diff = String::new();
    let mut hunk_count = 0usize;
    for file in &files {
        let canonical_root = std::fs::canonicalize(root).map_err(|e| e.to_string())?;
        let path = workspace::resolve_inside(&canonical_root, &file.path)?;
        let original =
            std::fs::read_to_string(&path).map_err(|e| format!("cannot read '{}': {e}", file.path))?;
        let next = apply_hunks(&original, file)?;
        hunk_count += file.hunks.len();
        diff.push_str(&diff_preview(&file.path, &original, &next));
        planned.push((path, original, next));
    }
    if !dry_run {
        let mut written: Vec<(&std::path::PathBuf, &String)> = Vec::new();
        for (path, original, next) in &planned {
            if let Err(error) = std::fs::write(path, next) {
                // Mirror `apply`: never leave earlier files half-patched.
                for (written_path, written_original) in written.iter().rev() {
                    let _ = std::fs::write(written_path, written_original);
                }
                return Err(error.to_string());
            }
            written.push((path, original));
        }
    }
    Ok(PatchResult {
        files: files.len(),
        hunks: hunk_count,
        dry_run,
        diff,
        changed: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn applies_a_simple_hunk() {
        let original = "one\ntwo\nthree\n";
        let patch = "--- a/file.txt\n+++ b/file.txt\n@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n";
        let files = parse(patch).unwrap();
        assert_eq!(files.len(), 1);
        let next = apply_hunks(original, &files[0]).unwrap();
        assert_eq!(next, "one\nTWO\nthree\n");
    }

    #[test]
    fn fuzzy_matches_shifted_lines() {
        let original = "a\nb\nc\nd\n";
        let patch = "--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n b\n-c\n+C\n";
        let files = parse(patch).unwrap();
        let next = apply_hunks(original, &files[0]).unwrap();
        assert_eq!(next, "a\nb\nC\nd\n");
    }

    #[test]
    fn rejects_a_missing_hunk() {
        let original = "one\ntwo\n";
        let patch = "--- a/f\n+++ b/f\n@@ -1,1 +1,1 @@\n-nope\n+x\n";
        let files = parse(patch).unwrap();
        assert!(apply_hunks(original, &files[0]).is_err());
    }

    #[test]
    fn diff_preview_carries_hunk_headers() {
        let preview = diff_preview("file.txt", "one\ntwo\n", "one\nTWO\n");
        assert!(preview.contains("--- a/file.txt"), "{preview}");
        assert!(preview.contains("@@ -1,2 +1,2 @@"), "{preview}");
        assert!(preview.contains("-two"), "{preview}");
        assert!(preview.contains("+TWO"), "{preview}");
    }
}

use serde::Serialize;
use std::fs;
use std::path::Path;

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    "bin",
    "obj",
    ".next",
    ".nuxt",
    ".vs",
    ".idea",
    "__pycache__",
    ".venv",
    "venv",
    "DerivedData",
];

const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024; // 2 MB per file
const MAX_MATCHES: usize = 200;
const MAX_FILES_SCANNED: usize = 5000;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    pub rel_path: String,
    pub file_name: String,
    pub line: usize,
    pub col: usize,
    pub preview: String,
}

fn should_skip_dir(name: &str) -> bool {
    SKIP_DIRS.iter().any(|d| d.eq_ignore_ascii_case(name))
}

fn trim_preview(line: &str, match_byte_idx: usize) -> String {
    let trimmed = line.trim();
    if trimmed.len() <= 130 {
        return trimmed.to_string();
    }
    // Slice safely along UTF-8 char boundaries near the match
    let lead_trim = line.len().saturating_sub(line.trim_start().len());
    let rel_idx = match_byte_idx.saturating_sub(lead_trim);
    let start_approx = rel_idx.saturating_sub(40);
    let mut start = start_approx.min(trimmed.len());
    while start > 0 && !trimmed.is_char_boundary(start) {
        start -= 1;
    }
    let mut end = (start + 120).min(trimmed.len());
    while end < trimmed.len() && !trimmed.is_char_boundary(end) {
        end += 1;
    }
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    out.push_str(&trimmed[start..end]);
    if end < trimmed.len() {
        out.push('…');
    }
    out
}

fn walk_and_search(
    root: &Path,
    dir: &Path,
    query: &str,
    query_lower: &str,
    case_sensitive: bool,
    matches: &mut Vec<SearchMatch>,
    files_scanned: &mut usize,
) {
    if matches.len() >= MAX_MATCHES || *files_scanned >= MAX_FILES_SCANNED {
        return;
    }

    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        if matches.len() >= MAX_MATCHES || *files_scanned >= MAX_FILES_SCANNED {
            break;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(ft) = entry.file_type() else {
            continue;
        };

        if ft.is_dir() {
            if !should_skip_dir(&name) {
                walk_and_search(
                    root,
                    &path,
                    query,
                    query_lower,
                    case_sensitive,
                    matches,
                    files_scanned,
                );
            }
            continue;
        }

        if !ft.is_file() {
            continue;
        }

        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.len() == 0 || meta.len() > MAX_FILE_BYTES {
            continue;
        }

        *files_scanned += 1;
        let Ok(bytes) = fs::read(&path) else {
            continue;
        };

        // Fast binary file check (null byte in first 512 bytes)
        let probe_len = bytes.len().min(512);
        if bytes[..probe_len].contains(&0) {
            continue;
        }

        let Ok(text) = std::str::from_utf8(&bytes) else {
            continue;
        };

        let rel_path = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .into_owned();
        let path_str = path.to_string_lossy().into_owned();

        for (idx, line) in text.lines().enumerate() {
            if matches.len() >= MAX_MATCHES {
                break;
            }
            let found = if case_sensitive {
                line.find(query)
            } else {
                line.to_lowercase().find(query_lower)
            };

            if let Some(byte_col) = found {
                let char_col = if case_sensitive {
                    line[..byte_col].chars().count() + 1
                } else {
                    line.to_lowercase()[..byte_col].chars().count() + 1
                };
                matches.push(SearchMatch {
                    path: path_str.clone(),
                    rel_path: rel_path.clone(),
                    file_name: name.clone(),
                    line: idx + 1,
                    col: char_col,
                    preview: trim_preview(line, byte_col),
                });
            }
        }
    }
}

#[tauri::command]
pub fn search_in_folder(
    root: String,
    query: String,
    case_sensitive: bool,
) -> Result<Vec<SearchMatch>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let root_path = Path::new(&root);
    if !root_path.exists() || !root_path.is_dir() {
        return Err("Folder does not exist.".to_string());
    }

    let query_lower = trimmed.to_lowercase();
    let mut matches = Vec::new();
    let mut scanned = 0usize;

    walk_and_search(
        root_path,
        root_path,
        trimmed,
        &query_lower,
        case_sensitive,
        &mut matches,
        &mut scanned,
    );

    Ok(matches)
}

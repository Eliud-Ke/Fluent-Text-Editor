mod pty;
mod search;
mod watcher;

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{Manager, WebviewWindow, WindowEvent};

const DIMMED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "bin",
    "obj",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".vs",
    ".idea",
    "__pycache__",
    ".venv",
    "venv",
    "DerivedData",
];

const SKIP_RECURSE_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "bin",
    "obj",
    "dist",
    ".next",
    "__pycache__",
    ".venv",
    "venv",
];

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileReadResult {
    pub path: String,
    pub name: String,
    pub content: String,
    pub eol: String,
    pub encoding: String,
    pub size_bytes: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileWriteResult {
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub dimmed: bool,
    pub children: Vec<TreeNode>,
    pub has_unloaded_children: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchTarget {
    pub path: String,
    pub is_dir: bool,
}

#[cfg(target_os = "windows")]
fn apply_windows_rounded_corners_and_dark_mode(window: &WebviewWindow, is_dark: bool) {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE,
        DWMWCP_ROUND,
    };

    if let Ok(hwnd) = window.hwnd() {
        let hwnd_ptr = hwnd.0 as windows_sys::Win32::Foundation::HWND;
        unsafe {
            let preference = DWMWCP_ROUND as u32;
            let _ = DwmSetWindowAttribute(
                hwnd_ptr,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                &preference as *const u32 as *const _,
                std::mem::size_of::<u32>() as u32,
            );
            let dark_val: i32 = if is_dark { 1 } else { 0 };
            let _ = DwmSetWindowAttribute(
                hwnd_ptr,
                DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                &dark_val as *const i32 as *const _,
                std::mem::size_of::<i32>() as u32,
            );
        }
    }
}

#[cfg(target_os = "windows")]
fn apply_backdrop_internal(window: &WebviewWindow, material: &str, is_dark: bool) {
    use window_vibrancy::{
        apply_acrylic, apply_mica, apply_tabbed, clear_acrylic, clear_mica, clear_tabbed,
    };

    // Clear prior backdrops cleanly before applying the requested one
    let _ = clear_mica(window);
    let _ = clear_tabbed(window);
    let _ = clear_acrylic(window);

    apply_windows_rounded_corners_and_dark_mode(window, is_dark);

    match material {
        "mica" => {
            // Fall back gracefully to acrylic on older Windows builds if Mica is unsupported
            if apply_mica(window, Some(is_dark)).is_err() {
                let tint = if is_dark {
                    (28, 30, 36, 170)
                } else {
                    (243, 243, 246, 165)
                };
                let _ = apply_acrylic(window, Some(tint));
            }
        }
        "mica-alt" => {
            if apply_tabbed(window, Some(is_dark)).is_err() {
                let _ = apply_mica(window, Some(is_dark));
            }
        }
        "acrylic" => {
            let tint = if is_dark {
                (26, 28, 34, 155)
            } else {
                (244, 244, 247, 145)
            };
            let _ = apply_acrylic(window, Some(tint));
        }
        _ => {
            // Solid mode: backdrop already cleared above
        }
    }
}

#[tauri::command]
fn set_window_backdrop(window: WebviewWindow, material: String, is_dark: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        apply_backdrop_internal(&window, &material, is_dark);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, material, is_dark);
    }
    Ok(())
}

#[tauri::command]
fn show_main_window(window: WebviewWindow) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
fn get_launch_args() -> Vec<LaunchTarget> {
    std::env::args()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .filter_map(|arg| {
            let p = PathBuf::from(&arg);
            if p.exists() {
                let canon = fs::canonicalize(&p).unwrap_or(p);
                let is_dir = canon.is_dir();
                // Strip Windows verbatim prefix (\\?\) for clean display paths
                let clean = canon
                    .to_string_lossy()
                    .trim_start_matches(r"\\?\")
                    .to_string();
                Some(LaunchTarget {
                    path: clean,
                    is_dir,
                })
            } else {
                None
            }
        })
        .collect()
}

#[tauri::command]
fn read_text_file(path: String) -> Result<FileReadResult, String> {
    let p = Path::new(&path);
    let meta = fs::metadata(p).map_err(|e| format!("Failed to inspect file: {e}"))?;
    let size_bytes = meta.len();

    // Guard against accidentally opening giant multi-hundred-MB binaries in-memory
    if size_bytes > 25 * 1024 * 1024 {
        return Err(format!(
            "File is too large ({:.1} MB). Limit is 25 MB.",
            size_bytes as f64 / (1024.0 * 1024.0)
        ));
    }

    let bytes = fs::read(p).map_err(|e| format!("Failed to read file: {e}"))?;

    // Strip UTF-8 BOM if present
    let (encoding, slice) = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        ("UTF-8 BOM".to_string(), &bytes[3..])
    } else {
        ("UTF-8".to_string(), bytes.as_slice())
    };

    let raw_text = match std::str::from_utf8(slice) {
        Ok(valid) => valid.to_string(),
        Err(_) => String::from_utf8_lossy(slice).into_owned(),
    };

    let eol = if raw_text.contains("\r\n") {
        "CRLF".to_string()
    } else if raw_text.contains('\n') {
        "LF".to_string()
    } else {
        "CRLF".to_string()
    };

    let normalized = raw_text.replace("\r\n", "\n");
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.clone());

    Ok(FileReadResult {
        path,
        name,
        content: normalized,
        eol,
        encoding,
        size_bytes,
    })
}

#[tauri::command]
fn write_text_file(path: String, content: String, eol: String) -> Result<FileWriteResult, String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed to create parent folder: {e}"))?;
        }
    }

    let output = if eol.eq_ignore_ascii_case("CRLF") {
        content.replace("\r\n", "\n").replace('\n', "\r\n")
    } else {
        content.replace("\r\n", "\n")
    };

    fs::write(p, output.as_bytes()).map_err(|e| format!("Failed to save file: {e}"))?;
    let size_bytes = output.len() as u64;

    Ok(FileWriteResult { path, size_bytes })
}

#[tauri::command]
fn create_file(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.exists() {
        return Err("A file with that name already exists.".to_string());
    }
    if let Some(parent) = p.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    fs::write(p, b"").map_err(|e| format!("Failed to create file: {e}"))
}

#[tauri::command]
fn create_directory(path: String) -> Result<(), String> {
    fs::create_dir_all(&path).map_err(|e| format!("Failed to create folder: {e}"))
}

#[tauri::command]
fn rename_entry(old_path: String, new_path: String) -> Result<(), String> {
    fs::rename(&old_path, &new_path).map_err(|e| format!("Failed to rename: {e}"))
}

#[tauri::command]
fn delete_entry(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.is_dir() {
        fs::remove_dir_all(p).map_err(|e| format!("Failed to delete folder: {e}"))
    } else {
        fs::remove_file(p).map_err(|e| format!("Failed to delete file: {e}"))
    }
}

fn is_dimmed_name(name: &str) -> bool {
    DIMMED_DIRS.iter().any(|d| d.eq_ignore_ascii_case(name))
}

fn should_skip_recurse(name: &str) -> bool {
    SKIP_RECURSE_DIRS.iter().any(|d| d.eq_ignore_ascii_case(name))
}

fn scan_dir(dir: &Path, depth: usize, max_depth: usize, counter: &mut usize, max_entries: usize) -> Vec<TreeNode> {
    if *counter >= max_entries {
        return Vec::new();
    }

    let Ok(read_dir) = fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut nodes: Vec<TreeNode> = Vec::new();

    for entry in read_dir.flatten() {
        if *counter >= max_entries {
            break;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        let dimmed = is_dimmed_name(&name) || name.starts_with('.');

        *counter += 1;

        let (children, has_unloaded_children) = if is_dir {
            if depth < max_depth && !should_skip_recurse(&name) {
                (scan_dir(&path, depth + 1, max_depth, counter, max_entries), false)
            } else {
                (Vec::new(), true)
            }
        } else {
            (Vec::new(), false)
        };

        nodes.push(TreeNode {
            name,
            path: path.to_string_lossy().into_owned(),
            is_dir,
            dimmed,
            children,
            has_unloaded_children,
        });
    }

    // Folders first, then files; case-insensitive alphabetical
    nodes.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    nodes
}

#[tauri::command]
fn list_workspace_tree(root: String) -> Result<Vec<TreeNode>, String> {
    let p = Path::new(&root);
    if !p.exists() || !p.is_dir() {
        return Err("Folder does not exist.".to_string());
    }
    let mut counter = 0usize;
    Ok(scan_dir(p, 0, 4, &mut counter, 4000))
}

#[tauri::command]
fn list_directory_children(dir: String) -> Result<Vec<TreeNode>, String> {
    let p = Path::new(&dir);
    if !p.exists() || !p.is_dir() {
        return Err("Folder does not exist.".to_string());
    }
    let mut counter = 0usize;
    Ok(scan_dir(p, 0, 1, &mut counter, 1500))
}

#[tauri::command]
fn get_git_branch(folder: String) -> Option<String> {
    let mut current = Some(Path::new(&folder));
    while let Some(dir) = current {
        let dot_git = dir.join(".git");
        let head_path = if dot_git.is_dir() {
            dot_git.join("HEAD")
        } else if dot_git.is_file() {
            // Handle git worktrees / submodules (.git file pointing to gitdir)
            let content = fs::read_to_string(&dot_git).ok()?;
            let gitdir = content.trim().strip_prefix("gitdir:")?.trim();
            let resolved = if Path::new(gitdir).is_absolute() {
                PathBuf::from(gitdir)
            } else {
                dir.join(gitdir)
            };
            resolved.join("HEAD")
        } else {
            current = dir.parent();
            continue;
        };

        if let Ok(head) = fs::read_to_string(head_path) {
            let trimmed = head.trim();
            if let Some(branch) = trimmed.strip_prefix("ref: refs/heads/") {
                return Some(branch.to_string());
            }
            if trimmed.len() >= 7 {
                return Some(trimmed[..7].to_string());
            }
        }
        return None;
    }
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(pty::PtyManager::new())
        .manage(watcher::WatcherManager::new())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                {
                    // Apply Windows 11 Mica immediately before showing window
                    apply_backdrop_internal(&window, "mica", false);
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                window.state::<pty::PtyManager>().kill_current();
                window.state::<watcher::WatcherManager>().stop();
            }
        })
        .invoke_handler(tauri::generate_handler![
            set_window_backdrop,
            show_main_window,
            get_launch_args,
            read_text_file,
            write_text_file,
            create_file,
            create_directory,
            rename_entry,
            delete_entry,
            list_workspace_tree,
            list_directory_children,
            get_git_branch,
            pty::spawn_terminal,
            pty::write_terminal,
            pty::resize_terminal,
            pty::kill_terminal,
            watcher::watch_workspace,
            watcher::unwatch_workspace,
            search::search_in_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Fluent Text Editor");
}

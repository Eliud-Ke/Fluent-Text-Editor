use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use tauri::{AppHandle, Emitter, State};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSpawnInfo {
    pub session_id: u64,
    pub cwd: String,
    pub shell: String,
}

struct ActivePty {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

pub struct PtyManager {
    active: Mutex<Option<ActivePty>>,
    next_id: AtomicU64,
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(None),
            next_id: AtomicU64::new(1),
        }
    }

    pub fn kill_current(&self) {
        if let Ok(mut guard) = self.active.lock() {
            if let Some(mut session) = guard.take() {
                let _ = session.child.kill();
            }
        }
    }
}

fn resolve_cwd(requested: Option<String>) -> PathBuf {
    if let Some(dir) = requested {
        let p = PathBuf::from(&dir);
        if p.is_dir() {
            return p;
        }
        if let Some(parent) = p.parent() {
            if parent.is_dir() {
                return parent.to_path_buf();
            }
        }
    }
    if let Ok(cur) = std::env::current_dir() {
        return cur;
    }
    if let Ok(home) = std::env::var("USERPROFILE") {
        let p = PathBuf::from(home);
        if p.is_dir() {
            return p;
        }
    }
    PathBuf::from(".")
}

fn find_pwsh_executable() -> (&'static str, String) {
    // Prefer PowerShell 7 (pwsh.exe) on PATH or standard install locations
    let candidates: Vec<PathBuf> = vec![
        PathBuf::from("pwsh.exe"),
        PathBuf::from(r"C:\Program Files\PowerShell\7\pwsh.exe"),
        std::env::var("LOCALAPPDATA")
            .map(|d| Path::new(&d).join(r"Microsoft\WindowsApps\pwsh.exe"))
            .unwrap_or_default(),
    ];

    for cand in &candidates {
        if cand.as_os_str().is_empty() {
            continue;
        }
        if cand.is_absolute() {
            if cand.exists() {
                return ("PowerShell 7", cand.to_string_lossy().into_owned());
            }
        } else {
            // Check PATH lookup via std::process-free PATH scan
            if let Ok(path_var) = std::env::var("PATH") {
                for dir in std::env::split_paths(&path_var) {
                    let full = dir.join(cand);
                    if full.exists() {
                        return ("PowerShell 7", full.to_string_lossy().into_owned());
                    }
                }
            }
        }
    }

    ("Windows PowerShell", "powershell.exe".to_string())
}

#[tauri::command]
pub fn spawn_terminal(
    app: AppHandle,
    state: State<'_, PtyManager>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<TerminalSpawnInfo, String> {
    // Cleanly stop any prior session before creating a new one
    state.kill_current();

    let resolved_dir = resolve_cwd(cwd);
    let cwd_str = resolved_dir
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string();

    let (shell_label, shell_exe) = find_pwsh_executable();

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(4),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to open ConPTY: {e}"))?;

    let mut cmd = CommandBuilder::new(&shell_exe);
    cmd.arg("-NoLogo");
    cmd.cwd(&resolved_dir);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to start {shell_label}: {e}"))?;

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed to attach PTY reader: {e}"))?;

    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed to attach PTY writer: {e}"))?;

    let session_id = state.next_id.fetch_add(1, Ordering::SeqCst);

    {
        let mut guard = state
            .active
            .lock()
            .map_err(|_| "PTY mutex poisoned".to_string())?;
        *guard = Some(ActivePty {
            master: pair.master,
            writer,
            child,
        });
    }

    // Stream ConPTY output asynchronously on a dedicated reader thread
    let app_handle = app.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut pending: Vec<u8> = Vec::new();

        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    match std::str::from_utf8(&pending) {
                        Ok(valid) => {
                            let _ = app_handle.emit("pty-output", (session_id, valid.to_string()));
                            pending.clear();
                        }
                        Err(err) => {
                            let valid_up_to = err.valid_up_to();
                            if valid_up_to > 0 {
                                if let Ok(valid) = std::str::from_utf8(&pending[..valid_up_to]) {
                                    let _ = app_handle
                                        .emit("pty-output", (session_id, valid.to_string()));
                                }
                                pending.drain(..valid_up_to);
                            }
                            // If truly invalid byte (not just incomplete tail), emit lossily
                            if let Some(invalid_len) = err.error_len() {
                                let bad = pending.drain(..invalid_len).collect::<Vec<u8>>();
                                let lossy = String::from_utf8_lossy(&bad).into_owned();
                                let _ = app_handle.emit("pty-output", (session_id, lossy));
                            }
                        }
                    }
                }
                Err(_) => break,
            }
        }

        let _ = app_handle.emit("pty-exit", session_id);
    });

    Ok(TerminalSpawnInfo {
        session_id,
        cwd: cwd_str,
        shell: shell_label.to_string(),
    })
}

#[tauri::command]
pub fn write_terminal(state: State<'_, PtyManager>, data: String) -> Result<(), String> {
    let mut guard = state
        .active
        .lock()
        .map_err(|_| "PTY mutex poisoned".to_string())?;
    if let Some(session) = guard.as_mut() {
        session
            .writer
            .write_all(data.as_bytes())
            .map_err(|e| format!("Failed writing to terminal: {e}"))?;
        let _ = session.writer.flush();
    }
    Ok(())
}

#[tauri::command]
pub fn resize_terminal(state: State<'_, PtyManager>, cols: u16, rows: u16) -> Result<(), String> {
    let guard = state
        .active
        .lock()
        .map_err(|_| "PTY mutex poisoned".to_string())?;
    if let Some(session) = guard.as_ref() {
        let _ = session.master.resize(PtySize {
            rows: rows.max(2),
            cols: cols.max(10),
            pixel_width: 0,
            pixel_height: 0,
        });
    }
    Ok(())
}

#[tauri::command]
pub fn kill_terminal(state: State<'_, PtyManager>) -> Result<(), String> {
    state.kill_current();
    Ok(())
}

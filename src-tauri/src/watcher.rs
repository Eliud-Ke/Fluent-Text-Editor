use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Component, Path};
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

const IGNORED_WATCH_SEGMENTS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "bin",
    "obj",
    ".next",
    ".nuxt",
    "__pycache__",
    ".venv",
    "venv",
];

struct ActiveWatcher {
    _watcher: RecommendedWatcher,
    _stop_tx: mpsc::Sender<()>,
}

pub struct WatcherManager {
    active: Mutex<Option<ActiveWatcher>>,
}

impl WatcherManager {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(None),
        }
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.active.lock() {
            *guard = None;
        }
    }
}

fn is_ignored_path(path: &Path) -> bool {
    let mut in_git = false;
    for comp in path.components() {
        if let Component::Normal(os) = comp {
            let s = os.to_string_lossy();
            if in_git {
                // Allow .git/HEAD so git branch changes in PowerShell 7 refresh the pill!
                if s.eq_ignore_ascii_case("HEAD") {
                    return false;
                }
                return true;
            }
            if s.eq_ignore_ascii_case(".git") {
                in_git = true;
                continue;
            }
            if IGNORED_WATCH_SEGMENTS
                .iter()
                .any(|ig| ig.eq_ignore_ascii_case(&s))
            {
                return true;
            }
        }
    }
    false
}

#[tauri::command]
pub fn watch_workspace(
    app: AppHandle,
    state: State<'_, WatcherManager>,
    root: String,
) -> Result<(), String> {
    state.stop();

    let root_path = Path::new(&root);
    if !root_path.exists() || !root_path.is_dir() {
        return Err("Folder does not exist.".to_string());
    }

    let (tx, rx) = mpsc::channel::<()>();
    let (stop_tx, stop_rx) = mpsc::channel::<()>();

    let tx_events = tx.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        if let Ok(event) = res {
            // Only react to create / remove / rename / git HEAD updates
            let dominated_by_ignored = !event.paths.is_empty()
                && event.paths.iter().all(|p| is_ignored_path(p));
            if dominated_by_ignored {
                return;
            }
            let _ = tx_events.send(());
        }
    })
    .map_err(|e| format!("Failed to start file watcher: {e}"))?;

    watcher
        .watch(root_path, RecursiveMode::Recursive)
        .map_err(|e| format!("Failed to watch folder: {e}"))?;

    // Debounce burst events (240ms) into a single clean workspace-changed event
    let app_handle = app.clone();
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            if stop_rx.try_recv().is_ok() {
                break;
            }
            loop {
                match rx.recv_timeout(Duration::from_millis(240)) {
                    Ok(_) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            if stop_rx.try_recv().is_ok() {
                break;
            }
            let _ = app_handle.emit("workspace-changed", ());
        }
    });

    if let Ok(mut guard) = state.active.lock() {
        *guard = Some(ActiveWatcher {
            _watcher: watcher,
            _stop_tx: stop_tx,
        });
    }

    Ok(())
}

#[tauri::command]
pub fn unwatch_workspace(state: State<'_, WatcherManager>) -> Result<(), String> {
    state.stop();
    Ok(())
}

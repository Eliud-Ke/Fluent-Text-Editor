# Fluent Text Editor

A fast, lightweight Windows 11 text & code editor that sits between **Notepad** and **VS Code** — real Mica translucency, a built-in PowerShell 7 terminal, a clean file tree, and **no AI, no extensions, no bloat**. Just raw text editing, perfect for coding practice.

- ~10 MB single executable, starts in under a second, ~30 MB RAM
- Native Windows 11 **Mica / Mica Alt / Acrylic** backdrop and rounded corners
- Built with **Tauri v2 + Rust + CodeMirror 6**

## Features

| | |
|---|---|
| **Editing** | CodeMirror 6 editor, 20+ languages, tabs with per-tab undo history, Find & Replace, Split View with a draggable divider (double-click to reset 50/50) |
| **Navigation** | Collapsed-by-default folder tree with live filter, Quick Open (`Ctrl+P`), Go to Line (`Ctrl+G`), folder-wide search (`Ctrl+Shift+F`) |
| **Terminal** | Built-in **PowerShell 7** (real ConPTY) that opens in your workspace folder, frameless with floating hover controls |
| **Run code** | `F5` saves and runs the current file (Python, Node, PowerShell, Rust, C#, C/C++, Go, Java, shell, HTML) |
| **Look & feel** | 18 themes (9 light + 9 dark), selectable code font and sizes, Mica / Mica Alt / Acrylic / Solid |
| **Notepad mode** | `Ctrl+B` hides the sidebar for distraction-free writing; unsaved scratchpads and open tabs are restored on next launch |
| **Live workspace** | Native file watcher refreshes the tree and Git branch automatically |
| **Windows integration** | `fluent .` from any terminal, plus an *Open with Fluent Text Editor* entry in the Windows 11 top-level right-click menu |

## Install

Download the latest installer from the [Releases page](../../releases/latest):

- `Fluent.Text.Editor_x.y.z_x64-setup.exe` — NSIS installer (per-user, no admin needed)
- `Fluent.Text.Editor_x.y.z_x64_en-US.msi` — MSI installer
- `FluentTextEditor-portable-x64.zip` — single portable `.exe`, no install required

**Requirements:** Windows 10/11 x64 with WebView2 (preinstalled on Windows 11). The terminal uses **PowerShell 7** (`pwsh`) if installed and falls back to Windows PowerShell.

## Command line & right-click menu

After installing, run the integration script once to add `fluent` to your `PATH` and the Windows 11 context-menu entry:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-windows-integration.ps1
```

Then:

```powershell
fluent .            # open the current folder
fluent notes.txt    # open a file
```

The top-level context-menu entry is a native `IExplorerCommand` COM extension (Rust) registered through a sparse MSIX package signed with a local self-signed certificate, so it needs a one-time UAC prompt to trust that certificate. Remove everything with `scripts\uninstall-windows-integration.ps1`.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+N` / `Ctrl+O` / `Ctrl+Shift+O` | New tab / Open file / Open folder |
| `Ctrl+S` / `Ctrl+Shift+S` / `Ctrl+W` | Save / Save As / Close tab |
| `Ctrl+P` / `Ctrl+Shift+P` / `Ctrl+G` | Quick Open / Commands / Go to Line |
| `Ctrl+F` / `Ctrl+H` / `Ctrl+Shift+F` | Find / Replace / Search across folder |
| `` Ctrl+` `` | Toggle PowerShell 7 terminal |
| `F5` | Run current file |
| `Ctrl+\` | Toggle Split View |
| `Ctrl+B` | Toggle sidebar (Notepad mode) |
| `Alt+Z` | Toggle word wrap |
| `Ctrl+=` / `Ctrl+-` | Zoom editor font |

## Build from source

Prerequisites: [Rust](https://rustup.rs) (MSVC toolchain), [Node.js](https://nodejs.org) 20+, Visual Studio Build Tools (C++), WebView2.

```powershell
npm install
npm run tauri dev                  # hot-reload development
npx tauri build                    # NSIS + MSI installers in src-tauri\target\release\bundle
npx tauri build --no-bundle        # just the standalone .exe

# optional: Windows 11 context-menu extension
cargo build --release --manifest-path shell-ext\Cargo.toml
```

### Customising the look

- `src/styles/tokens.css` — base colours, fonts, Mica surface opacity
- `src/styles/themes.ts` — the 18 theme palettes (UI, syntax and terminal colours)
- `src/styles/app.css` — layout and components

## Project layout

```
src/            TypeScript UI (editor, sidebar, terminal, search, settings)
src-tauri/      Rust backend (Mica, file I/O, ConPTY terminal, watcher, search)
shell-ext/      Rust IExplorerCommand shell extension + sparse MSIX manifest
scripts/        Install / uninstall Windows integration
mockup/         Original HTML design mockups
```

## License

[MIT](LICENSE)

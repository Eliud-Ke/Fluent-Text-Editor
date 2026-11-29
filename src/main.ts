import './styles/tokens.css';
import './styles/app.css';

import { FluentCodeEditor } from './editor/codemirror';
import { detectLanguage, fileIconSvg } from './editor/languages';
import {
  closeWindow,
  confirmDialog,
  getGitBranch,
  getLaunchArgs,
  isWindowMaximized,
  listWorkspaceTree,
  minimizeWindow,
  onNativeDragDrop,
  onWorkspaceChanged,
  pickOpenFiles,
  pickOpenFolder,
  pickSavePath,
  readTextFile,
  setNativeTitle,
  setWindowBackdrop,
  showMainWindow,
  toggleMaximizeWindow,
  watchWorkspace,
  writeTextFile,
} from './services/native';
import {
  appState,
  basename,
  dirname,
  flattenFiles,
  getActiveTab,
  loadLastWorkspace,
  loadSession,
  resolveFontStack,
  resolveTheme,
  saveLastWorkspace,
  saveSession,
  saveSettings,
  type TabDoc,
} from './state/store';
import { FindBarController } from './ui/findBar';
import { FolderSearchController } from './ui/folderSearch';
import { QuickOpenController, type QuickAction } from './ui/quickOpen';
import { SettingsController } from './ui/settings';
import { SidebarController } from './ui/sidebar';
import { TerminalController } from './ui/terminal';
import { getActivePalette, getThemesForMode } from './styles/themes';

const appEl = document.getElementById('app')!;
const tabBarEl = document.getElementById('tabBar')!;
const workspaceLabelEl = document.getElementById('workspaceLabel')!;
const statusPillEl = document.getElementById('statusPill')!;
const pillGitEl = document.getElementById('pillGit')!;
const pillGitNameEl = document.getElementById('pillGitName')!;
const pillPosEl = document.getElementById('pillPos')!;
const pillIndentEl = document.getElementById('pillIndent')!;
const pillEncodingEl = document.getElementById('pillEncoding')!;
const pillEolEl = document.getElementById('pillEol')!;
const pillLangEl = document.getElementById('pillLang')!;
const pillWrapBtn = document.getElementById('pillWrapBtn')!;
const pillZenBtn = document.getElementById('pillZenBtn')!;
const toastEl = document.getElementById('toastMsg')!;
const panesRowEl = document.getElementById('panesRow')!;
const primaryCanvasEl = document.getElementById('primaryCanvas')!;
const splitDividerEl = document.getElementById('splitDivider')!;
const ratioBadgeEl = document.getElementById('ratioBadge')!;
const splitCanvasEl = document.getElementById('splitCanvas')!;
const splitSelectEl = document.getElementById('splitFileSelect') as HTMLSelectElement;
const iconMaximizeEl = document.getElementById('iconMaximize')!;

let toastTimer: number | undefined;
function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('visible'), 2200);
}

let sessionSaveTimer: number | undefined;
function scheduleSessionSave(): void {
  window.clearTimeout(sessionSaveTimer);
  sessionSaveTimer = window.setTimeout(() => {
    saveSession(appState.tabs, appState.activeTabId, appState.splitOpen);
  }, 350);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function makeId(): string {
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// ── Instantiate Primary & Split CodeMirror 6 Editors ──
const primaryEditor = new FluentCodeEditor(
  document.getElementById('editorHost')!,
  {
    lineNumbers: appState.settings.lineNumbers,
    wordWrap: appState.settings.wordWrap,
    tabSize: appState.settings.tabSize,
  },
  {
    onDocChanged: (text) => {
      const tab = getActiveTab();
      if (!tab) return;
      tab.content = text;
      tab.editorState = primaryEditor.view.state;
      const nowDirty = tab.content !== tab.savedContent;
      if (tab.dirty !== nowDirty) {
        tab.dirty = nowDirty;
        renderTabs();
        syncWindowTitle();
      }
      // Keep split view live-synced if displaying the same tab
      if (appState.splitOpen && appState.splitTabId === tab.id) {
        syncSplitDocumentFromTab(tab);
      }
      scheduleSessionSave();
    },
    onCursorChanged: (line, col, selChars) => {
      appState.cursor = { line, col, selChars };
      renderStatusPill();
    },
    onBlur: () => {
      if (appState.settings.autoSaveOnBlur) {
        const tab = getActiveTab();
        if (tab && tab.dirty && tab.path) {
          void saveTab(tab, false);
        }
      }
    },
  }
);

const splitEditor = new FluentCodeEditor(
  document.getElementById('splitEditorHost')!,
  {
    lineNumbers: appState.settings.lineNumbers,
    wordWrap: appState.settings.wordWrap,
    tabSize: appState.settings.tabSize,
  },
  {
    onDocChanged: (text) => {
      const tab = appState.tabs.find((t) => t.id === appState.splitTabId);
      if (!tab) return;
      tab.content = text;
      const nowDirty = tab.content !== tab.savedContent;
      if (tab.dirty !== nowDirty) {
        tab.dirty = nowDirty;
        renderTabs();
      }
      // If editing the same tab that's open in primary, keep primary synced
      if (appState.activeTabId === tab.id && primaryEditor.getDoc() !== text) {
        primaryEditor.view.dispatch({
          changes: { from: 0, to: primaryEditor.view.state.doc.length, insert: text },
        });
      }
    },
    onCursorChanged: () => {},
  }
);

const findBar = new FindBarController(primaryEditor);

const sidebar = new SidebarController({
  onOpenFile: (path) => void openFileFromPath(path),
  onOpenFolder: () => void handleOpenFolder(),
  onRefreshWorkspace: () => refreshWorkspaceTree(),
  onToast: showToast,
});

const settingsCtrl = new SettingsController(() => {
  applyVisualSettings();
});

const terminalCtrl = new TerminalController({
  onToggleRequest: () => void terminalCtrl.toggle(),
  onToast: showToast,
});

const folderSearch = new FolderSearchController({
  onJump: (path, line, col) => {
    void openFileFromPath(path).then(() => {
      primaryEditor.goToLine(line, col);
    });
  },
  onNeedFolder: () => {
    showToast('Open a folder first to search across files (Ctrl+Shift+O)');
  },
});

const quickOpen = new QuickOpenController({
  onOpenFile: (path) => void openFileFromPath(path),
  onFocusTab: (tabId) => focusTab(tabId),
  onGoToLine: (line, col) => primaryEditor.goToLine(line, col),
  getLineMeta: () => ({
    total: primaryEditor.getLineCount(),
    preview: (line) => primaryEditor.getLinePreview(line),
  }),
  getActions: (): QuickAction[] => [
    { id: 'run-file', label: 'Run Current File in PowerShell 7', hint: 'F5', run: () => runActiveFile() },
    { id: 'folder-search', label: 'Search Across Folder…', hint: 'Ctrl+Shift+F', run: () => folderSearch.open() },
    { id: 'goto-line', label: 'Go to Line…', hint: 'Ctrl+G', run: () => quickOpen.open(':') },
    { id: 'new-tab', label: 'New Untitled Note', hint: 'Ctrl+N', run: () => createUntitledTab() },
    { id: 'open-file', label: 'Open File…', hint: 'Ctrl+O', run: () => handleOpenFile() },
    { id: 'open-folder', label: 'Open Folder…', hint: 'Ctrl+Shift+O', run: () => handleOpenFolder() },
    { id: 'save', label: 'Save Active File', hint: 'Ctrl+S', run: () => saveActiveTab(false) },
    { id: 'save-as', label: 'Save As…', hint: 'Ctrl+Shift+S', run: () => saveActiveTab(true) },
    {
      id: 'toggle-sidebar',
      label: appState.settings.sidebarOpen
        ? 'Switch to Notepad Focus Mode (Hide Sidebar)'
        : 'Show File Sidebar (Code Lite Mode)',
      hint: 'Ctrl+B',
      run: () => toggleSidebar(),
    },
    { id: 'toggle-terminal', label: 'Toggle PowerShell 7 Terminal', hint: 'Ctrl+`', run: () => terminalCtrl.toggle() },
    { id: 'toggle-split', label: 'Toggle Split View', hint: 'Ctrl+\\', run: () => toggleSplitView() },
    {
      id: 'toggle-wrap',
      label: appState.settings.wordWrap ? 'Disable Word Wrap' : 'Enable Word Wrap',
      hint: 'Alt+Z',
      run: () => toggleWordWrap(),
    },
    {
      id: 'cycle-theme',
      label: `Switch to ${resolveTheme(appState.settings.theme) === 'dark' ? 'Light' : 'Dark'} Theme`,
      hint: 'Appearance',
      run: () => {
        appState.settings.theme = resolveTheme(appState.settings.theme) === 'dark' ? 'light' : 'dark';
        saveSettings(appState.settings);
        settingsCtrl.syncUI();
        applyVisualSettings();
      },
    },
    {
      id: 'cycle-material',
      label: 'Cycle Windows Material (Mica / Mica Alt / Acrylic / Solid)',
      hint: appState.settings.material,
      run: () => {
        const order = ['mica', 'mica-alt', 'acrylic', 'solid'] as const;
        const next = order[(order.indexOf(appState.settings.material) + 1) % order.length];
        appState.settings.material = next;
        saveSettings(appState.settings);
        settingsCtrl.syncUI();
        applyVisualSettings();
        showToast(`Window material: ${next}`);
      },
    },
    ...getThemesForMode(resolveTheme(appState.settings.theme)).map((t) => ({
      id: `theme-${t.id}`,
      label: `Theme: ${t.name}`,
      hint: t.mode === 'dark' ? 'Dark palette' : 'Light palette',
      run: () => {
        if (t.mode === 'dark') appState.settings.darkTheme = t.id;
        else appState.settings.lightTheme = t.id;
        saveSettings(appState.settings);
        settingsCtrl.syncUI();
        applyVisualSettings();
        showToast(`Theme: ${t.name}`);
      },
    })),
  ],
});

function adjustMaterialAlpha(color: string, material: string): string {
  const m = color.match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/);
  if (!m) return color;
  if (material === 'solid') return `rgb(${m[1]}, ${m[2]}, ${m[3]})`;
  if (material === 'acrylic') {
    const a = Math.max(0.62, parseFloat(m[4]) - 0.1);
    return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${a.toFixed(2)})`;
  }
  return color;
}

// ── Theme, Backdrop & Layout Sync ──
function applyVisualSettings(): Promise<void> {
  const s = appState.settings;
  const resolvedTheme = resolveTheme(s.theme);
  const isDark = resolvedTheme === 'dark';

  appEl.dataset.theme = resolvedTheme;
  appEl.dataset.material = s.material;
  appEl.classList.toggle('sidebar-collapsed', !s.sidebarOpen);

  // Apply the active 9-Light / 9-Dark palette variables cohesively
  const activePaletteId = isDark ? s.darkTheme : s.lightTheme;
  const palette = getActivePalette(resolvedTheme, activePaletteId);
  for (const [prop, value] of Object.entries(palette.vars)) {
    const adjusted =
      prop === '--canvas-bg' || prop === '--term-bg'
        ? adjustMaterialAlpha(value, s.material)
        : value;
    appEl.style.setProperty(prop, adjusted);
  }
  // Keep Solid mode shell background harmonized with palette surface
  if (s.material === 'solid') {
    appEl.style.setProperty('--shell-bg', palette.swatches[0]);
    appEl.style.setProperty('--sidebar-bg', palette.swatches[0]);
  } else {
    appEl.style.removeProperty('--shell-bg');
    appEl.style.removeProperty('--sidebar-bg');
  }

  document.documentElement.style.setProperty('--font-mono', resolveFontStack(s.fontFamily));
  document.documentElement.style.setProperty('--editor-font-size', `${s.fontSize}px`);
  document.documentElement.style.setProperty('--sidebar-width', `${s.sidebarWidth}px`);

  document.getElementById('btnToggleSidebar')!.classList.toggle('active', s.sidebarOpen);
  pillWrapBtn.classList.toggle('active', s.wordWrap);
  pillZenBtn.classList.toggle('active', !s.sidebarOpen);
  statusPillEl.style.display = s.showStatusPill ? 'inline-flex' : 'none';

  workspaceLabelEl.textContent = appState.workspaceRoot
    ? basename(appState.workspaceRoot)
    : 'Fluent Notepad';

  const editorOpts = {
    lineNumbers: s.lineNumbers,
    wordWrap: s.wordWrap,
    tabSize: s.tabSize,
  };

  primaryEditor.reconfigure(editorOpts);
  splitEditor.reconfigure(editorOpts);
  // Keep cached EditorStates fresh when swapped back
  for (const tab of appState.tabs) {
    if (tab.id !== appState.activeTabId) {
      tab.editorState = null;
    }
  }

  renderStatusPill();
  terminalCtrl.syncTheme();
  return setWindowBackdrop(s.material, isDark);
}

function renderStatusPill(): void {
  const tab = getActiveTab();
  const { line, col, selChars } = appState.cursor;
  pillPosEl.textContent =
    selChars > 0 ? `Ln ${line}, Col ${col} (${selChars} sel)` : `Ln ${line}, Col ${col}`;

  pillIndentEl.textContent = `Spaces: ${appState.settings.tabSize}`;
  pillEncodingEl.textContent = tab?.encoding ?? 'UTF-8';
  pillEolEl.textContent = tab?.eol ?? 'CRLF';
  pillLangEl.textContent = tab ? detectLanguage(tab.name).label : 'Plain Text';

  if (appState.gitBranch && appState.settings.sidebarOpen) {
    pillGitEl.classList.remove('hidden');
    pillGitNameEl.textContent = appState.gitBranch;
  } else {
    pillGitEl.classList.add('hidden');
  }
}

function syncWindowTitle(): void {
  const tab = getActiveTab();
  const prefix = tab ? `${tab.dirty ? '● ' : ''}${tab.name} — ` : '';
  void setNativeTitle(`${prefix}Fluent Text Editor`);
}

// ── Tabs & Document Management ──
function renderTabs(): void {
  tabBarEl.innerHTML = appState.tabs
    .map((tab) => {
      const active = tab.id === appState.activeTabId ? 'active' : '';
      return `
        <div class="tab-item ${active}" data-tab-id="${tab.id}" title="${escapeHtml(tab.path ?? tab.name)}">
          ${fileIconSvg(tab.name)}
          <span class="tab-label">${escapeHtml(tab.name)}</span>
          ${tab.dirty ? '<span class="tab-dirty" title="Unsaved changes"></span>' : ''}
          <button class="tab-close" data-close-id="${tab.id}" title="Close (Ctrl+W)">
            <svg width="9" height="9" viewBox="0 0 10 10" stroke="currentColor" stroke-width="1.35" stroke-linecap="round">
              <line x1="1.5" y1="1.5" x2="8.5" y2="8.5"/>
              <line x1="8.5" y1="1.5" x2="1.5" y2="8.5"/>
            </svg>
          </button>
        </div>`;
    })
    .join('');

  tabBarEl.querySelectorAll<HTMLElement>('[data-tab-id]').forEach((el) => {
    const id = el.dataset.tabId!;
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-close-id]')) return;
      focusTab(id);
    });
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        void closeTab(id);
      }
    });
  });

  tabBarEl.querySelectorAll<HTMLElement>('[data-close-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      void closeTab(btn.dataset.closeId!);
    });
  });

  renderSplitSelector();
}

function focusTab(tabId: string): void {
  const nextTab = appState.tabs.find((t) => t.id === tabId);
  if (!nextTab) return;

  // Save current tab's EditorState & scroll position
  const prevTab = getActiveTab();
  if (prevTab) {
    prevTab.editorState = primaryEditor.view.state;
    prevTab.scrollTop = primaryEditor.view.scrollDOM.scrollTop;
  }

  appState.activeTabId = nextTab.id;

  if (!nextTab.editorState) {
    nextTab.editorState = primaryEditor.createState(nextTab.content, nextTab.name, {
      lineNumbers: appState.settings.lineNumbers,
      wordWrap: appState.settings.wordWrap,
      tabSize: appState.settings.tabSize,
    });
  }

  primaryEditor.swapState(nextTab.editorState);
  primaryEditor.view.scrollDOM.scrollTop = nextTab.scrollTop;

  renderTabs();
  sidebar.render();
  renderStatusPill();
  syncWindowTitle();
  findBar.refresh();
  scheduleSessionSave();
  primaryEditor.focus();
}

function createUntitledTab(initialContent = '', name?: string): TabDoc {
  const tabName = name ?? `Untitled-${appState.untitledCounter++}.txt`;
  const tab: TabDoc = {
    id: makeId(),
    name: tabName,
    path: null,
    content: initialContent,
    savedContent: initialContent,
    eol: 'CRLF',
    encoding: 'UTF-8',
    dirty: false,
    editorState: null,
    scrollTop: 0,
  };
  appState.tabs.push(tab);
  focusTab(tab.id);
  return tab;
}

async function openFileFromPath(filePath: string): Promise<void> {
  // Focus if already open
  const existing = appState.tabs.find(
    (t) => t.path && t.path.toLowerCase() === filePath.toLowerCase()
  );
  if (existing) {
    focusTab(existing.id);
    return;
  }

  try {
    const res = await readTextFile(filePath);
    // Replace a single pristine empty Untitled tab cleanly (just like Notepad / VS Code!)
    if (
      appState.tabs.length === 1 &&
      appState.tabs[0].path === null &&
      !appState.tabs[0].dirty &&
      appState.tabs[0].content.trim() === ''
    ) {
      appState.tabs.pop();
    }

    const tab: TabDoc = {
      id: makeId(),
      name: res.name,
      path: res.path,
      content: res.content,
      savedContent: res.content,
      eol: res.eol,
      encoding: res.encoding,
      dirty: false,
      editorState: null,
      scrollTop: 0,
    };
    appState.tabs.push(tab);
    focusTab(tab.id);
  } catch (err) {
    showToast(`Cannot open file: ${String(err)}`);
  }
}

async function saveTab(tab: TabDoc, forceSaveAs: boolean): Promise<boolean> {
  let targetPath = tab.path;
  if (!targetPath || forceSaveAs) {
    const chosen = await pickSavePath(tab.name);
    if (!chosen) return false;
    targetPath = chosen;
  }

  try {
    await writeTextFile(targetPath, tab.content, tab.eol);
    const oldName = tab.name;
    tab.path = targetPath;
    tab.name = basename(targetPath);
    tab.savedContent = tab.content;
    tab.dirty = false;

    // Re-detect syntax language if filename/extension changed
    if (oldName !== tab.name && appState.activeTabId === tab.id) {
      primaryEditor.reconfigure(
        {
          lineNumbers: appState.settings.lineNumbers,
          wordWrap: appState.settings.wordWrap,
          tabSize: appState.settings.tabSize,
        },
        tab.name
      );
    }

    renderTabs();
    renderStatusPill();
    syncWindowTitle();
    if (appState.workspaceRoot && targetPath.toLowerCase().startsWith(appState.workspaceRoot.toLowerCase())) {
      void refreshWorkspaceTree();
    }
    scheduleSessionSave();
    showToast(`Saved ${tab.name}`);
    return true;
  } catch (err) {
    showToast(`Save failed: ${String(err)}`);
    return false;
  }
}

async function saveActiveTab(forceSaveAs: boolean): Promise<void> {
  const tab = getActiveTab();
  if (!tab) return;
  await saveTab(tab, forceSaveAs);
}

async function closeTab(tabId: string): Promise<void> {
  const idx = appState.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return;
  const tab = appState.tabs[idx];

  if (tab.dirty) {
    const discard = await confirmDialog(
      `"${tab.name}" has unsaved changes. Close without saving?`,
      'Unsaved Changes'
    );
    if (!discard) return;
  }

  if (tab.path) {
    appState.closedPaths.push(tab.path);
  }

  appState.tabs.splice(idx, 1);

  if (appState.splitTabId === tabId) {
    appState.splitTabId = appState.tabs[0]?.id ?? null;
    if (appState.splitOpen) renderSplitPane();
  }

  if (appState.tabs.length === 0) {
    createUntitledTab();
    return;
  }

  if (appState.activeTabId === tabId) {
    const nextIdx = Math.max(0, idx - 1);
    focusTab(appState.tabs[nextIdx].id);
  } else {
    renderTabs();
    scheduleSessionSave();
  }
}

async function reopenClosedTab(): Promise<void> {
  const last = appState.closedPaths.pop();
  if (!last) {
    showToast('No recently closed files');
    return;
  }
  await openFileFromPath(last);
}

// ── Split View + Draggable Center Divider ──
let ratioFadeTimer: number | undefined;

function applySplitRatio(ratio: number, showBadge = false): void {
  const clamped = Math.max(0.2, Math.min(0.8, ratio));
  appState.settings.splitRatio = clamped;
  const leftPct = Math.round(clamped * 100);
  const rightPct = 100 - leftPct;
  primaryCanvasEl.style.flex = `0 0 calc(${leftPct}% - 5px)`;
  ratioBadgeEl.textContent = `${leftPct}%  |  ${rightPct}%`;
  if (showBadge) {
    ratioBadgeEl.classList.add('visible');
    window.clearTimeout(ratioFadeTimer);
  }
}

function initSplitDivider(): void {
  let dragging = false;

  splitDividerEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dragging = true;
    splitDividerEl.classList.add('dragging');
    splitDividerEl.setPointerCapture(e.pointerId);
    document.body.style.cursor = 'col-resize';
    ratioBadgeEl.classList.add('visible');
  });

  splitDividerEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rect = panesRowEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    applySplitRatio((e.clientX - rect.left) / rect.width, true);
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    splitDividerEl.classList.remove('dragging');
    document.body.style.cursor = '';
    saveSettings(appState.settings);
    ratioFadeTimer = window.setTimeout(() => ratioBadgeEl.classList.remove('visible'), 350);
  };

  splitDividerEl.addEventListener('pointerup', endDrag);
  splitDividerEl.addEventListener('pointercancel', endDrag);

  splitDividerEl.addEventListener('dblclick', () => {
    applySplitRatio(0.5, true);
    saveSettings(appState.settings);
    showToast('Split reset to 50% / 50%');
    ratioFadeTimer = window.setTimeout(() => ratioBadgeEl.classList.remove('visible'), 650);
  });
}

function toggleSplitView(): void {
  appState.splitOpen = !appState.splitOpen;
  if (appState.splitOpen) {
    // Pick a second open tab if available, otherwise show the active tab side-by-side
    const other = appState.tabs.find((t) => t.id !== appState.activeTabId);
    appState.splitTabId = other?.id ?? appState.activeTabId;
  }
  renderSplitPane();
  scheduleSessionSave();
}

function renderSplitSelector(): void {
  splitSelectEl.innerHTML = appState.tabs
    .map(
      (t) =>
        `<option value="${t.id}" ${t.id === appState.splitTabId ? 'selected' : ''}>${escapeHtml(t.name)}</option>`
    )
    .join('');
}

function syncSplitDocumentFromTab(tab: TabDoc): void {
  if (splitEditor.getDoc() === tab.content) return;
  splitEditor.view.dispatch({
    changes: { from: 0, to: splitEditor.view.state.doc.length, insert: tab.content },
  });
}

function renderSplitPane(): void {
  splitCanvasEl.classList.toggle('hidden', !appState.splitOpen);
  splitDividerEl.classList.toggle('hidden', !appState.splitOpen);
  document.getElementById('btnSplit')!.classList.toggle('active', appState.splitOpen);

  if (!appState.splitOpen) {
    primaryCanvasEl.style.flex = '1 1 auto';
    return;
  }

  applySplitRatio(appState.settings.splitRatio, false);
  renderSplitSelector();
  const tab = appState.tabs.find((t) => t.id === appState.splitTabId) ?? getActiveTab();
  if (!tab) return;
  appState.splitTabId = tab.id;
  const st = splitEditor.createState(tab.content, tab.name, {
    lineNumbers: appState.settings.lineNumbers,
    wordWrap: appState.settings.wordWrap,
    tabSize: appState.settings.tabSize,
  });
  splitEditor.swapState(st);
}

// ── Workspace & Folder Loading ──
async function openWorkspaceFolder(folderPath: string): Promise<void> {
  appState.workspaceRoot = folderPath;
  appState.expandedDirs.clear();
  saveLastWorkspace(folderPath);
  if (!appState.settings.sidebarOpen) {
    appState.settings.sidebarOpen = true;
    saveSettings(appState.settings);
  }
  await refreshWorkspaceTree();
  await applyVisualSettings();
  void watchWorkspace(folderPath);
  void terminalCtrl.syncWorkingFolder(folderPath);
  showToast(`Opened ${basename(folderPath)}`);
}

// ── One-Key Run Current File (F5) ──
function buildRunCommand(filePath: string): { cmd: string; cwd: string } | null {
  const dir = dirname(filePath);
  const name = basename(filePath);
  const dot = name.lastIndexOf('.');
  const ext = dot !== -1 ? name.slice(dot + 1).toLowerCase() : '';
  const stem = dot !== -1 ? name.slice(0, dot) : name;
  const qFile = `"${filePath}"`;
  const qOut = `"${dir}\\${stem}.exe"`;

  // Check if workspace looks like a Cargo / .NET project
  const wsFiles = flattenFiles(appState.workspaceTree);
  const hasCargo = wsFiles.some((f) => f.name.toLowerCase() === 'cargo.toml');
  const hasCsproj = wsFiles.some((f) => f.name.toLowerCase().endsWith('.csproj'));

  switch (ext) {
    case 'py':
      return { cmd: `python ${qFile}`, cwd: dir };
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'ts':
      return { cmd: `node ${qFile}`, cwd: dir };
    case 'ps1':
      return { cmd: `& ${qFile}`, cwd: dir };
    case 'rs':
      if (hasCargo && appState.workspaceRoot) {
        return { cmd: 'cargo run', cwd: appState.workspaceRoot };
      }
      return { cmd: `rustc ${qFile} -o ${qOut}; if ($?) { & ${qOut} }`, cwd: dir };
    case 'cs':
      if (hasCsproj && appState.workspaceRoot) {
        return { cmd: 'dotnet run', cwd: appState.workspaceRoot };
      }
      return { cmd: 'dotnet run', cwd: dir };
    case 'c':
      return { cmd: `gcc ${qFile} -o ${qOut}; if ($?) { & ${qOut} }`, cwd: dir };
    case 'cpp':
    case 'cc':
    case 'cxx':
      return { cmd: `g++ -std=c++20 ${qFile} -o ${qOut}; if ($?) { & ${qOut} }`, cwd: dir };
    case 'go':
      return { cmd: `go run ${qFile}`, cwd: dir };
    case 'java':
      return { cmd: `java ${qFile}`, cwd: dir };
    case 'sh':
      return { cmd: `bash ${qFile}`, cwd: dir };
    case 'html':
    case 'htm':
      return { cmd: `Start-Process ${qFile}`, cwd: dir };
    default:
      return null;
  }
}

async function runActiveFile(): Promise<void> {
  const tab = getActiveTab();
  if (!tab) return;

  if (!tab.path || tab.dirty) {
    const saved = await saveTab(tab, !tab.path);
    if (!saved || !tab.path) return;
  }

  const plan = buildRunCommand(tab.path);
  if (!plan) {
    showToast(`No run command configured for ${tab.name}`);
    return;
  }

  showToast(`Running ${tab.name}…`);
  await terminalCtrl.runCommand(plan.cmd, plan.cwd);
}

async function refreshWorkspaceTree(): Promise<void> {
  if (!appState.workspaceRoot) {
    appState.workspaceTree = [];
    appState.gitBranch = null;
    sidebar.render();
    renderStatusPill();
    return;
  }

  try {
    const [tree, branch] = await Promise.all([
      listWorkspaceTree(appState.workspaceRoot),
      getGitBranch(appState.workspaceRoot),
    ]);
    appState.workspaceTree = tree;
    appState.gitBranch = branch;
    sidebar.render();
    renderStatusPill();
  } catch (err) {
    showToast(`Could not load folder: ${String(err)}`);
  }
}

async function handleOpenFile(): Promise<void> {
  const paths = await pickOpenFiles();
  for (const p of paths) {
    await openFileFromPath(p);
  }
}

async function handleOpenFolder(): Promise<void> {
  const folder = await pickOpenFolder();
  if (folder) {
    await openWorkspaceFolder(folder);
  }
}

function toggleSidebar(): void {
  appState.settings.sidebarOpen = !appState.settings.sidebarOpen;
  saveSettings(appState.settings);
  applyVisualSettings();
  showToast(appState.settings.sidebarOpen ? 'Code Lite Mode' : 'Notepad Focus Mode');
}

function toggleWordWrap(): void {
  appState.settings.wordWrap = !appState.settings.wordWrap;
  saveSettings(appState.settings);
  settingsCtrl.syncUI();
  applyVisualSettings();
  showToast(`Word Wrap: ${appState.settings.wordWrap ? 'On' : 'Off'}`);
}

// ── Window Controls & Events ──
async function syncMaximizeIcon(): Promise<void> {
  const maximized = await isWindowMaximized();
  iconMaximizeEl.innerHTML = maximized
    ? `<path d="M2.2 3.2h5.6v5.6H2.2z" stroke="currentColor" stroke-width="1.05"/><path d="M3.5 3.2V1.8h5.2v5.2H7.8" stroke="currentColor" stroke-width="1.05"/>`
    : `<rect x="0.7" y="0.7" width="8.6" height="8.6" rx="1.2" stroke="currentColor" stroke-width="1.05"/>`;
}

function bindGlobalEvents(): void {
  document.getElementById('btnToggleSidebar')!.addEventListener('click', toggleSidebar);
  pillZenBtn.addEventListener('click', toggleSidebar);
  document.getElementById('btnWorkspace')!.addEventListener('click', () => void handleOpenFolder());
  document.getElementById('btnNewInFolder')!.addEventListener('click', () => void sidebar.promptCreateFile());
  document.getElementById('btnOpenFile')!.addEventListener('click', () => void handleOpenFile());
  document.getElementById('btnQuickOpen')!.addEventListener('click', () => quickOpen.open());
  document.getElementById('btnNewTab')!.addEventListener('click', () => createUntitledTab());
  document.getElementById('btnRunFile')!.addEventListener('click', () => void runActiveFile());
  document.getElementById('btnFind')!.addEventListener('click', () => findBar.open(false));
  document.getElementById('btnTerminal')!.addEventListener('click', () => void terminalCtrl.toggle());
  document.getElementById('pillTermBtn')!.addEventListener('click', () => void terminalCtrl.toggle());
  document.getElementById('btnSplit')!.addEventListener('click', toggleSplitView);
  document.getElementById('btnCloseSplit')!.addEventListener('click', toggleSplitView);
  document.getElementById('btnSettings')!.addEventListener('click', () => settingsCtrl.toggle());
  initSplitDivider();

  splitSelectEl.addEventListener('change', () => {
    appState.splitTabId = splitSelectEl.value;
    renderSplitPane();
  });

  // Status pill quick clicks
  pillIndentEl.addEventListener('click', () => {
    appState.settings.tabSize = appState.settings.tabSize === 2 ? 4 : 2;
    saveSettings(appState.settings);
    applyVisualSettings();
    showToast(`Indentation: Spaces (${appState.settings.tabSize})`);
  });

  pillEolEl.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab) return;
    tab.eol = tab.eol === 'CRLF' ? 'LF' : 'CRLF';
    renderStatusPill();
    showToast(`Line endings set to ${tab.eol}`);
  });

  pillWrapBtn.addEventListener('click', toggleWordWrap);

  // Native Windows 11 Caption Controls
  document.getElementById('btnMinimize')!.addEventListener('click', () => void minimizeWindow());
  document.getElementById('btnMaximize')!.addEventListener('click', async () => {
    await toggleMaximizeWindow();
    await syncMaximizeIcon();
  });
  document.getElementById('btnClose')!.addEventListener('click', async () => {
    saveSession(appState.tabs, appState.activeTabId, appState.splitOpen);
    const unsavedFiles = appState.tabs.filter((t) => t.dirty && t.path !== null);
    if (unsavedFiles.length > 0) {
      const ok = await confirmDialog(
        `You have ${unsavedFiles.length} unsaved file${unsavedFiles.length > 1 ? 's' : ''}. Your drafts will be restored next launch, or save now. Exit?`,
        'Unsaved Changes'
      );
      if (!ok) return;
    }
    await closeWindow();
  });

  window.addEventListener('beforeunload', () => {
    saveSession(appState.tabs, appState.activeTabId, appState.splitOpen);
  });

  // System dark/light live watcher when theme === 'system'
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (appState.settings.theme === 'system') {
      applyVisualSettings();
    }
  });

  // Global Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (ctrl && !e.shiftKey && key === 'n') {
      e.preventDefault();
      createUntitledTab();
    } else if (ctrl && !e.shiftKey && key === 'o') {
      e.preventDefault();
      void handleOpenFile();
    } else if (ctrl && e.shiftKey && key === 'o') {
      e.preventDefault();
      void handleOpenFolder();
    } else if (ctrl && !e.shiftKey && key === 's') {
      e.preventDefault();
      void saveActiveTab(false);
    } else if (ctrl && e.shiftKey && key === 's') {
      e.preventDefault();
      void saveActiveTab(true);
    } else if (ctrl && !e.shiftKey && key === 'w') {
      e.preventDefault();
      if (appState.activeTabId) void closeTab(appState.activeTabId);
    } else if (ctrl && e.shiftKey && key === 't') {
      e.preventDefault();
      void reopenClosedTab();
    } else if (ctrl && !e.shiftKey && key === 'f') {
      e.preventDefault();
      findBar.open(false);
    } else if (ctrl && e.shiftKey && key === 'f') {
      e.preventDefault();
      folderSearch.open();
    } else if (ctrl && !e.shiftKey && key === 'g') {
      e.preventDefault();
      quickOpen.open(':');
    } else if (e.key === 'F5') {
      e.preventDefault();
      void runActiveFile();
    } else if (ctrl && !e.shiftKey && key === 'h') {
      e.preventDefault();
      findBar.open(true);
    } else if (ctrl && !e.shiftKey && key === 'p') {
      e.preventDefault();
      quickOpen.open('');
    } else if (ctrl && e.shiftKey && key === 'p') {
      e.preventDefault();
      quickOpen.open('>');
    } else if (ctrl && !e.shiftKey && key === 'b') {
      e.preventDefault();
      toggleSidebar();
    } else if (ctrl && (e.key === '`' || e.code === 'Backquote')) {
      e.preventDefault();
      void terminalCtrl.toggle();
    } else if (ctrl && e.key === '\\') {
      e.preventDefault();
      toggleSplitView();
    } else if (e.altKey && key === 'z') {
      e.preventDefault();
      toggleWordWrap();
    } else if (ctrl && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      appState.settings.fontSize = Math.min(22, appState.settings.fontSize + 1);
      saveSettings(appState.settings);
      settingsCtrl.syncUI();
      applyVisualSettings();
    } else if (ctrl && e.key === '-') {
      e.preventDefault();
      appState.settings.fontSize = Math.max(10, appState.settings.fontSize - 1);
      saveSettings(appState.settings);
      settingsCtrl.syncUI();
      applyVisualSettings();
    } else if (ctrl && e.key === 'Tab' && appState.tabs.length > 1) {
      e.preventDefault();
      const idx = appState.tabs.findIndex((t) => t.id === appState.activeTabId);
      const next = (idx + (e.shiftKey ? -1 : 1) + appState.tabs.length) % appState.tabs.length;
      focusTab(appState.tabs[next].id);
    } else if (e.key === 'Escape') {
      if (folderSearch.isOpen()) folderSearch.close();
      else if (quickOpen.isOpen()) quickOpen.close();
      else if (settingsCtrl.isOpen()) settingsCtrl.close();
      else if (findBar.isOpen()) findBar.close();
    }
  });

  // Native drag & drop files onto window
  void onNativeDragDrop(async (paths) => {
    for (const p of paths) {
      await openFileFromPath(p);
    }
  });
}

// ── Startup Bootstrap ──
async function bootstrap(): Promise<void> {
  bindGlobalEvents();
  await applyVisualSettings();

  const launchTargets = await getLaunchArgs();
  let openedSomething = false;

  for (const target of launchTargets) {
    if (target.isDir) {
      await openWorkspaceFolder(target.path);
    } else {
      await openFileFromPath(target.path);
      openedSomething = true;
    }
  }

  // Restore last opened workspace folder if none was passed via CLI
  if (!appState.workspaceRoot) {
    const lastFolder = loadLastWorkspace();
    if (lastFolder) {
      try {
        await openWorkspaceFolder(lastFolder);
      } catch {
        saveLastWorkspace(null);
      }
    }
  }

  // Listen for native Rust file watcher changes (auto-refresh sidebar & Git branch)
  void onWorkspaceChanged(() => {
    void refreshWorkspaceTree();
  });

  // Restore previous session (open tabs + unsaved Notepad scratchpads) if no CLI files were passed
  if (!openedSomething) {
    const saved = loadSession();
    if (saved) {
      for (const entry of saved.tabs) {
        if (entry.path) {
          try {
            const res = await readTextFile(entry.path);
            const content = entry.draftContent ?? res.content;
            const tab: TabDoc = {
              id: makeId(),
              name: res.name,
              path: res.path,
              content,
              savedContent: res.content,
              eol: res.eol,
              encoding: res.encoding,
              dirty: content !== res.content,
              editorState: null,
              scrollTop: 0,
            };
            appState.tabs.push(tab);
          } catch {
            // File was moved/deleted since last session; skip silently
          }
        } else {
          const content = entry.draftContent ?? '';
          const tab: TabDoc = {
            id: makeId(),
            name: entry.name,
            path: null,
            content,
            savedContent: '',
            eol: entry.eol ?? 'CRLF',
            encoding: 'UTF-8',
            dirty: content.length > 0,
            editorState: null,
            scrollTop: 0,
          };
          appState.tabs.push(tab);
        }
      }

      if (appState.tabs.length > 0) {
        const idx = Math.max(0, Math.min(appState.tabs.length - 1, saved.activeIndex));
        focusTab(appState.tabs[idx].id);
        if (saved.splitOpen) {
          toggleSplitView();
        }
        openedSomething = true;
      }
    }
  }

  // First-ever launch: start cleanly with a quick welcome scratchpad
  if (!openedSomething) {
    createUntitledTab(
      `Welcome to Fluent Text Editor\n\n` +
        `• Ctrl+O / Ctrl+Shift+O   Open a file or folder\n` +
        `• Ctrl+B                  Toggle Notepad Focus Mode\n` +
        `• Ctrl+P / Ctrl+G         Quick Open, Commands, or Go to Line\n` +
        `• Ctrl+F / Ctrl+Shift+F   Find in File or Search Across Folder\n` +
        `• Ctrl+\` / F5             Open PowerShell 7 or Run Current File\n` +
        `• Ctrl+\\                  Resizable Split View (double-click divider for 50/50)\n`,
      'Welcome.md'
    );
  }

  sidebar.render();
  await syncMaximizeIcon();

  // Reveal native Windows 11 Mica window cleanly after first paint (zero white flash!)
  requestAnimationFrame(() => {
    void showMainWindow();
    primaryEditor.focus();
  });
}

void bootstrap();

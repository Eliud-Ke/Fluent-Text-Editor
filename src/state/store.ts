import type { EditorState } from '@codemirror/state';
import type { TreeNode } from '../services/native';

export type ThemeChoice = 'system' | 'light' | 'dark';
export type MaterialChoice = 'mica' | 'mica-alt' | 'acrylic' | 'solid';
export type FontChoice = 'cascadia' | 'jetbrains' | 'fira' | 'consolas';

export interface AppSettings {
  theme: ThemeChoice;
  lightTheme: string;
  darkTheme: string;
  material: MaterialChoice;
  fontFamily: FontChoice;
  fontSize: number;
  terminalFontSize: number;
  lineNumbers: boolean;
  wordWrap: boolean;
  tabSize: number;
  showStatusPill: boolean;
  autoSaveOnBlur: boolean;
  sidebarOpen: boolean;
  sidebarWidth: number;
  splitRatio: number;
  terminalHeight: number;
}

export function resolveFontStack(choice: FontChoice): string {
  switch (choice) {
    case 'jetbrains':
      return "'JetBrains Mono', 'Cascadia Code', 'Consolas', monospace";
    case 'fira':
      return "'Fira Code', 'Cascadia Code', 'Consolas', monospace";
    case 'consolas':
      return "'Consolas', 'Cascadia Mono', monospace";
    default:
      return "'Cascadia Code', 'Cascadia Mono', 'Consolas', ui-monospace, monospace";
  }
}

export interface TabDoc {
  id: string;
  name: string;
  path: string | null; // null = unsaved Untitled scratchpad
  content: string;
  savedContent: string;
  eol: 'CRLF' | 'LF';
  encoding: string;
  dirty: boolean;
  editorState: EditorState | null;
  scrollTop: number;
}

const SETTINGS_KEY = 'fluent-editor:settings:v1';
const LAST_WORKSPACE_KEY = 'fluent-editor:last-workspace:v1';
const SESSION_KEY = 'fluent-editor:session:v1';

export interface PersistedTab {
  name: string;
  path: string | null;
  eol: 'CRLF' | 'LF';
  draftContent?: string;
}

export interface PersistedSession {
  tabs: PersistedTab[];
  activeIndex: number;
  splitOpen: boolean;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  lightTheme: 'fluent-light',
  darkTheme: 'fluent-dark',
  material: 'mica',
  fontFamily: 'cascadia',
  fontSize: 13,
  terminalFontSize: 12,
  lineNumbers: true,
  wordWrap: false,
  tabSize: 2,
  showStatusPill: true,
  autoSaveOnBlur: false,
  sidebarOpen: true,
  sidebarWidth: 236,
  splitRatio: 0.5,
  terminalHeight: 220,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function loadLastWorkspace(): string | null {
  try {
    return localStorage.getItem(LAST_WORKSPACE_KEY);
  } catch {
    return null;
  }
}

export function saveLastWorkspace(path: string | null): void {
  try {
    if (path) localStorage.setItem(LAST_WORKSPACE_KEY, path);
    else localStorage.removeItem(LAST_WORKSPACE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function saveSession(tabs: TabDoc[], activeTabId: string | null, splitOpen: boolean): void {
  try {
    const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === activeTabId));
    const persistedTabs: PersistedTab[] = tabs.slice(0, 30).map((t) => {
      const entry: PersistedTab = {
        name: t.name,
        path: t.path,
        eol: t.eol,
      };
      // Persist unsaved scratchpads and dirty drafts (up to 400KB each) so nothing is ever lost
      if ((!t.path || t.dirty) && t.content.length <= 400_000) {
        entry.draftContent = t.content;
      }
      return entry;
    });
    const payload: PersistedSession = {
      tabs: persistedTabs,
      activeIndex,
      splitOpen,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota errors
  }
}

export function loadSession(): PersistedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedSession;
    if (!Array.isArray(parsed.tabs) || parsed.tabs.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface AppState {
  settings: AppSettings;
  workspaceRoot: string | null;
  workspaceTree: TreeNode[];
  expandedDirs: Set<string>;
  gitBranch: string | null;
  tabs: TabDoc[];
  activeTabId: string | null;
  closedPaths: string[];
  splitOpen: boolean;
  splitTabId: string | null;
  filterQuery: string;
  untitledCounter: number;
  cursor: { line: number; col: number; selChars: number };
}

export const appState: AppState = {
  settings: loadSettings(),
  workspaceRoot: null,
  workspaceTree: [],
  expandedDirs: new Set<string>(),
  gitBranch: null,
  tabs: [],
  activeTabId: null,
  closedPaths: [],
  splitOpen: false,
  splitTabId: null,
  filterQuery: '',
  untitledCounter: 1,
  cursor: { line: 1, col: 1, selChars: 0 },
};

export function getActiveTab(): TabDoc | null {
  if (!appState.activeTabId) return null;
  return appState.tabs.find((t) => t.id === appState.activeTabId) ?? null;
}

export function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  if (choice === 'light' || choice === 'dark') return choice;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function flattenFiles(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (list: TreeNode[]) => {
    for (const n of list) {
      if (n.isDir) {
        if (n.children.length > 0) walk(n.children);
      } else {
        out.push(n);
      }
    }
  };
  walk(nodes);
  return out;
}

export function basename(fullPath: string): string {
  const cleaned = fullPath.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  return idx === -1 ? cleaned : cleaned.slice(idx + 1);
}

export function dirname(fullPath: string): string {
  const cleaned = fullPath.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  return idx <= 0 ? cleaned : cleaned.slice(0, idx);
}

export function joinPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/';
  return base.replace(/[\\/]+$/, '') + sep + child.replace(/^[\\/]+/, '');
}

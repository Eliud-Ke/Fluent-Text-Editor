import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ask, open, save } from '@tauri-apps/plugin-dialog';

export interface TerminalSpawnInfo {
  sessionId: number;
  cwd: string;
  shell: string;
}

export interface SearchMatch {
  path: string;
  relPath: string;
  fileName: string;
  line: number;
  col: number;
  preview: string;
}

export interface FileReadResult {
  path: string;
  name: string;
  content: string;
  eol: 'CRLF' | 'LF';
  encoding: string;
  sizeBytes: number;
}

export interface FileWriteResult {
  path: string;
  sizeBytes: number;
}

export interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  dimmed: boolean;
  children: TreeNode[];
  hasUnloadedChildren: boolean;
}

export interface LaunchTarget {
  path: string;
  isDir: boolean;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function setWindowBackdrop(material: string, isDark: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('set_window_backdrop', { material, isDark });
}

export async function showMainWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('show_main_window');
}

export async function getLaunchArgs(): Promise<LaunchTarget[]> {
  if (!isTauriRuntime()) return [];
  return invoke<LaunchTarget[]>('get_launch_args');
}

export async function readTextFile(path: string): Promise<FileReadResult> {
  return invoke<FileReadResult>('read_text_file', { path });
}

export async function writeTextFile(
  path: string,
  content: string,
  eol: 'CRLF' | 'LF'
): Promise<FileWriteResult> {
  return invoke<FileWriteResult>('write_text_file', { path, content, eol });
}

export async function createFileOnDisk(path: string): Promise<void> {
  await invoke('create_file', { path });
}

export async function createFolderOnDisk(path: string): Promise<void> {
  await invoke('create_directory', { path });
}

export async function renameEntryOnDisk(oldPath: string, newPath: string): Promise<void> {
  await invoke('rename_entry', { oldPath, newPath });
}

export async function deleteEntryOnDisk(path: string): Promise<void> {
  await invoke('delete_entry', { path });
}

export async function listWorkspaceTree(root: string): Promise<TreeNode[]> {
  return invoke<TreeNode[]>('list_workspace_tree', { root });
}

export async function listDirectoryChildren(dir: string): Promise<TreeNode[]> {
  return invoke<TreeNode[]>('list_directory_children', { dir });
}

export async function getGitBranch(folder: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>('get_git_branch', { folder });
}

export async function pickOpenFiles(): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  const selected = await open({
    multiple: true,
    directory: false,
    title: 'Open File',
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickOpenFolder(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    multiple: false,
    directory: true,
    title: 'Open Folder',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSavePath(defaultName: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await save({
    defaultPath: defaultName,
    title: 'Save File As',
  });
  return selected ?? null;
}

export async function confirmDialog(message: string, title = 'Fluent Text Editor'): Promise<boolean> {
  if (!isTauriRuntime()) return window.confirm(message);
  return ask(message, { title, kind: 'warning' });
}

export async function minimizeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const win = getCurrentWindow();
  await win.toggleMaximize();
  return win.isMaximized();
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return getCurrentWindow().isMaximized();
}

export async function closeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().close();
}

export async function setNativeTitle(title: string): Promise<void> {
  if (!isTauriRuntime()) {
    document.title = title;
    return;
  }
  await getCurrentWindow().setTitle(title);
}

export function onNativeDragDrop(handler: (paths: string[]) => void): Promise<() => void> {
  if (!isTauriRuntime()) return Promise.resolve(() => {});
  return getCurrentWindow().onDragDropEvent((event) => {
    if (event.payload.type === 'drop' && event.payload.paths.length > 0) {
      handler(event.payload.paths);
    }
  });
}

export async function spawnTerminal(
  cwd: string | null,
  cols: number,
  rows: number
): Promise<TerminalSpawnInfo> {
  return invoke<TerminalSpawnInfo>('spawn_terminal', { cwd, cols, rows });
}

export async function writeTerminal(data: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('write_terminal', { data });
}

export async function resizeTerminal(cols: number, rows: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('resize_terminal', { cols, rows });
}

export async function killTerminal(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('kill_terminal');
}

export function onTerminalOutput(
  handler: (sessionId: number, chunk: string) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return Promise.resolve(() => {});
  return listen<[number, string]>('pty-output', (event) => {
    handler(event.payload[0], event.payload[1]);
  });
}

export function onTerminalExit(handler: (sessionId: number) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return Promise.resolve(() => {});
  return listen<number>('pty-exit', (event) => {
    handler(event.payload);
  });
}

export async function watchWorkspace(root: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('watch_workspace', { root });
}

export async function unwatchWorkspace(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('unwatch_workspace');
}

export function onWorkspaceChanged(handler: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return Promise.resolve(() => {});
  return listen('workspace-changed', () => handler());
}

export async function searchInFolder(
  root: string,
  query: string,
  caseSensitive: boolean
): Promise<SearchMatch[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SearchMatch[]>('search_in_folder', { root, query, caseSensitive });
}

import { fileIconSvg, folderIconSvg } from '../editor/languages';
import {
  confirmDialog,
  createFileOnDisk,
  createFolderOnDisk,
  deleteEntryOnDisk,
  listDirectoryChildren,
  renameEntryOnDisk,
  type TreeNode,
} from '../services/native';
import { appState, dirname, flattenFiles, getActiveTab, joinPath, saveSettings } from '../state/store';
import { openInlinePrompt } from './prompt';

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface SidebarCallbacks {
  onOpenFile: (path: string) => void;
  onOpenFolder: () => void;
  onRefreshWorkspace: () => Promise<void>;
  onToast: (msg: string) => void;
}

export class SidebarController {
  private treeEl = document.getElementById('fileTree')!;
  private filterInput = document.getElementById('filterInput') as HTMLInputElement;
  private clearBtn = document.getElementById('btnClearFilter')!;
  private ctxMenu = document.getElementById('treeContextMenu')!;
  private resizer = document.getElementById('sidebarResizer')!;
  private callbacks: SidebarCallbacks;

  constructor(callbacks: SidebarCallbacks) {
    this.callbacks = callbacks;
    this.bindEvents();
    this.initResizer();
  }

  public render(): void {
    const q = appState.filterQuery.trim().toLowerCase();
    this.clearBtn.classList.toggle('hidden', !q);

    if (!appState.workspaceRoot) {
      this.treeEl.innerHTML = `
        <div class="tree-empty">
          <div style="color: var(--text-muted); line-height: 1.5;">
            No folder open.<br/>Using quick Notepad mode.
          </div>
          <button id="btnEmptyOpenFolder" class="fluent-btn primary">Open Folder</button>
        </div>`;
      document.getElementById('btnEmptyOpenFolder')?.addEventListener('click', () => {
        this.callbacks.onOpenFolder();
      });
      return;
    }

    const activePath = getActiveTab()?.path ?? null;

    if (q) {
      const files = flattenFiles(appState.workspaceTree).filter((f) =>
        f.name.toLowerCase().includes(q)
      );
      if (files.length === 0) {
        this.treeEl.innerHTML = `<div class="tree-empty">No files matching "${escapeHtml(appState.filterQuery)}"</div>`;
        return;
      }
      this.treeEl.innerHTML = files
        .slice(0, 200)
        .map((f) => {
          const sel = f.path === activePath ? 'selected' : '';
          return `
            <div class="tree-row ${sel}" style="padding-left: 12px;" data-path="${escapeHtml(f.path)}" data-dir="false" title="${escapeHtml(f.path)}">
              ${fileIconSvg(f.name)}
              <span class="tree-name">${escapeHtml(f.name)}</span>
            </div>`;
        })
        .join('');
      this.attachRowEvents();
      return;
    }

    const rows: string[] = [];
    const walk = (nodes: TreeNode[], depth: number) => {
      for (const node of nodes) {
        const pad = 8 + depth * 14;
        if (node.isDir) {
          const expanded = appState.expandedDirs.has(node.path) && !node.hasUnloadedChildren;
          const collapsed = !expanded;
          rows.push(`
            <div class="tree-row ${node.dimmed ? 'dimmed' : ''}" style="padding-left:${pad}px;" data-path="${escapeHtml(node.path)}" data-dir="true" title="${escapeHtml(node.path)}">
              <span class="tree-chevron ${collapsed ? 'collapsed' : ''}">
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round">
                  <path d="M2.5 3.5L5 6.2L7.5 3.5"/>
                </svg>
              </span>
              ${folderIconSvg(node.dimmed)}
              <span class="tree-name">${escapeHtml(node.name)}</span>
            </div>`);
          if (expanded && node.children.length > 0) {
            walk(node.children, depth + 1);
          }
        } else {
          const sel = node.path === activePath ? 'selected' : '';
          rows.push(`
            <div class="tree-row ${sel} ${node.dimmed ? 'dimmed' : ''}" style="padding-left:${pad + 15}px;" data-path="${escapeHtml(node.path)}" data-dir="false" title="${escapeHtml(node.path)}">
              ${fileIconSvg(node.name)}
              <span class="tree-name">${escapeHtml(node.name)}</span>
            </div>`);
        }
      }
    };

    walk(appState.workspaceTree, 0);

    if (rows.length === 0) {
      this.treeEl.innerHTML = `<div class="tree-empty">Empty folder</div>`;
      return;
    }

    this.treeEl.innerHTML = rows.join('');
    this.attachRowEvents();
  }

  public async promptCreateFile(parentDir?: string): Promise<void> {
    const baseDir = parentDir ?? appState.workspaceRoot;
    if (!baseDir) {
      this.callbacks.onOpenFolder();
      return;
    }
    const name = await openInlinePrompt({
      title: 'New File',
      placeholder: 'e.g. notes.md or App.ts',
      confirmLabel: 'Create',
    });
    if (!name) return;
    const fullPath = joinPath(baseDir, name);
    try {
      await createFileOnDisk(fullPath);
      appState.expandedDirs.add(baseDir);
      await this.callbacks.onRefreshWorkspace();
      this.callbacks.onOpenFile(fullPath);
      this.callbacks.onToast(`Created ${name}`);
    } catch (err) {
      this.callbacks.onToast(String(err));
    }
  }

  private async promptCreateFolder(parentDir: string): Promise<void> {
    const name = await openInlinePrompt({
      title: 'New Folder',
      placeholder: 'Folder name',
      confirmLabel: 'Create',
    });
    if (!name) return;
    try {
      await createFolderOnDisk(joinPath(parentDir, name));
      await this.callbacks.onRefreshWorkspace();
      this.callbacks.onToast(`Created folder ${name}`);
    } catch (err) {
      this.callbacks.onToast(String(err));
    }
  }

  private findNodeByPath(nodes: TreeNode[], targetPath: string): TreeNode | null {
    for (const n of nodes) {
      if (n.path === targetPath) return n;
      if (n.children.length > 0) {
        const hit = this.findNodeByPath(n.children, targetPath);
        if (hit) return hit;
      }
    }
    return null;
  }

  private attachRowEvents(): void {
    this.treeEl.querySelectorAll<HTMLElement>('.tree-row').forEach((row) => {
      row.addEventListener('click', async () => {
        const path = row.dataset.path!;
        const isDir = row.dataset.dir === 'true';
        if (!isDir) {
          this.callbacks.onOpenFile(path);
          return;
        }
        const node = this.findNodeByPath(appState.workspaceTree, path);
        if (node?.hasUnloadedChildren) {
          try {
            node.children = await listDirectoryChildren(path);
            node.hasUnloadedChildren = false;
            appState.expandedDirs.add(path);
          } catch (err) {
            this.callbacks.onToast(String(err));
          }
        } else if (appState.expandedDirs.has(path)) {
          appState.expandedDirs.delete(path);
        } else {
          appState.expandedDirs.add(path);
        }
        this.render();
      });

      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const path = row.dataset.path!;
        const isDir = row.dataset.dir === 'true';
        this.showContextMenu(e.clientX, e.clientY, path, isDir);
      });
    });
  }

  private showContextMenu(x: number, y: number, targetPath: string, isDir: boolean): void {
    const baseDir = isDir ? targetPath : dirname(targetPath);
    const name = targetPath.split(/[\\/]/).pop() ?? targetPath;

    this.ctxMenu.innerHTML = `
      <button class="ctx-item" data-act="new-file">New File…</button>
      <button class="ctx-item" data-act="new-folder">New Folder…</button>
      <div class="ctx-sep"></div>
      <button class="ctx-item" data-act="rename">Rename…</button>
      <button class="ctx-item danger" data-act="delete">Delete</button>
    `;

    this.ctxMenu.classList.remove('hidden');
    const maxX = window.innerWidth - 180;
    const maxY = window.innerHeight - 160;
    this.ctxMenu.style.left = `${Math.min(x, maxX)}px`;
    this.ctxMenu.style.top = `${Math.min(y, maxY)}px`;

    this.ctxMenu.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        this.hideContextMenu();
        const act = btn.dataset.act;
        if (act === 'new-file') {
          await this.promptCreateFile(baseDir);
        } else if (act === 'new-folder') {
          await this.promptCreateFolder(baseDir);
        } else if (act === 'rename') {
          const nextName = await openInlinePrompt({
            title: `Rename "${name}"`,
            initialValue: name,
            confirmLabel: 'Rename',
          });
          if (!nextName || nextName === name) return;
          try {
            await renameEntryOnDisk(targetPath, joinPath(dirname(targetPath), nextName));
            await this.callbacks.onRefreshWorkspace();
            this.callbacks.onToast(`Renamed to ${nextName}`);
          } catch (err) {
            this.callbacks.onToast(String(err));
          }
        } else if (act === 'delete') {
          const ok = await confirmDialog(`Delete "${name}" permanently?`);
          if (!ok) return;
          try {
            await deleteEntryOnDisk(targetPath);
            await this.callbacks.onRefreshWorkspace();
            this.callbacks.onToast(`Deleted ${name}`);
          } catch (err) {
            this.callbacks.onToast(String(err));
          }
        }
      });
    });
  }

  private hideContextMenu(): void {
    this.ctxMenu.classList.add('hidden');
  }

  private bindEvents(): void {
    this.filterInput.addEventListener('input', () => {
      appState.filterQuery = this.filterInput.value;
      this.render();
    });

    this.clearBtn.addEventListener('click', () => {
      appState.filterQuery = '';
      this.filterInput.value = '';
      this.render();
      this.filterInput.focus();
    });

    document.addEventListener('mousedown', (e) => {
      if (!this.ctxMenu.classList.contains('hidden') && !this.ctxMenu.contains(e.target as Node)) {
        this.hideContextMenu();
      }
    });
  }

  private initResizer(): void {
    let dragging = false;

    this.resizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      this.resizer.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const clamped = Math.max(165, Math.min(420, e.clientX - 8));
      appState.settings.sidebarWidth = clamped;
      document.documentElement.style.setProperty('--sidebar-width', `${clamped}px`);
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      this.resizer.classList.remove('dragging');
      document.body.style.cursor = '';
      saveSettings(appState.settings);
    });
  }
}

import { fileIconSvg } from '../editor/languages';
import { appState, flattenFiles } from '../state/store';

export interface QuickAction {
  id: string;
  label: string;
  hint: string;
  run: () => void | Promise<void>;
}

interface PaletteItem {
  kind: 'file' | 'tab' | 'action';
  label: string;
  hint: string;
  iconHtml: string;
  run: () => void | Promise<void>;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export class QuickOpenController {
  private overlay = document.getElementById('quickOpenOverlay')!;
  private input = document.getElementById('quickOpenInput') as HTMLInputElement;
  private listEl = document.getElementById('quickOpenList')!;
  private items: PaletteItem[] = [];
  private selectedIndex = 0;
  private onOpenFile: (path: string) => void;
  private onFocusTab: (tabId: string) => void;
  private onGoToLine: (line: number, col: number) => void;
  private getLineMeta: () => { total: number; preview: (line: number) => string };
  private getActions: () => QuickAction[];

  constructor(options: {
    onOpenFile: (path: string) => void;
    onFocusTab: (tabId: string) => void;
    onGoToLine: (line: number, col: number) => void;
    getLineMeta: () => { total: number; preview: (line: number) => string };
    getActions: () => QuickAction[];
  }) {
    this.onOpenFile = options.onOpenFile;
    this.onFocusTab = options.onFocusTab;
    this.onGoToLine = options.onGoToLine;
    this.getLineMeta = options.getLineMeta;
    this.getActions = options.getActions;
    this.bindEvents();
  }

  public isOpen(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  public open(initialPrefix = ''): void {
    this.overlay.classList.remove('hidden');
    this.input.value = initialPrefix;
    this.selectedIndex = 0;
    this.render();
    this.input.focus();
    // Place caret at end when pre-filled with ':' or '>'
    this.input.setSelectionRange(initialPrefix.length, initialPrefix.length);
  }

  public close(): void {
    this.overlay.classList.add('hidden');
  }

  private buildItems(rawQuery: string): PaletteItem[] {
    // Go to Line mode (Ctrl+G or typing ":line" / ":line:col")
    if (rawQuery.startsWith(':')) {
      const meta = this.getLineMeta();
      const parts = rawQuery.slice(1).trim().split(':');
      const parsedLine = parseInt(parts[0] || '', 10);
      const parsedCol = parseInt(parts[1] || '1', 10);
      const targetLine = Number.isFinite(parsedLine)
        ? Math.max(1, Math.min(meta.total, parsedLine))
        : 1;
      const targetCol = Number.isFinite(parsedCol) && parsedCol > 0 ? parsedCol : 1;
      const preview = meta.preview(targetLine);
      return [
        {
          kind: 'action',
          label: Number.isFinite(parsedLine)
            ? `Go to Line ${targetLine}${targetCol > 1 ? `, Col ${targetCol}` : ''}`
            : `Type a line number (1 – ${meta.total})`,
          hint: preview ? preview.slice(0, 48) : `Total: ${meta.total} lines`,
          iconHtml: `<span style="width:16px;height:16px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;background:var(--accent-soft);color:var(--accent);font-size:11px;font-weight:700;flex-shrink:0;">:</span>`,
          run: () => this.onGoToLine(targetLine, targetCol),
        },
      ];
    }

    const commandOnly = rawQuery.startsWith('>');
    const q = (commandOnly ? rawQuery.slice(1) : rawQuery).trim().toLowerCase();

    const results: PaletteItem[] = [];

    if (!commandOnly) {
      // Open tabs first (quick switching)
      for (const tab of appState.tabs) {
        if (!q || tab.name.toLowerCase().includes(q)) {
          results.push({
            kind: 'tab',
            label: tab.name,
            hint: tab.dirty ? 'Open · Unsaved' : 'Open tab',
            iconHtml: fileIconSvg(tab.name),
            run: () => this.onFocusTab(tab.id),
          });
        }
      }

      // Workspace files
      const openPaths = new Set(appState.tabs.map((t) => t.path).filter(Boolean));
      const rootPrefix = appState.workspaceRoot ? appState.workspaceRoot + '\\' : '';
      for (const f of flattenFiles(appState.workspaceTree)) {
        if (openPaths.has(f.path)) continue;
        const rel = rootPrefix && f.path.startsWith(rootPrefix) ? f.path.slice(rootPrefix.length) : f.path;
        if (!q || f.name.toLowerCase().includes(q) || rel.toLowerCase().includes(q)) {
          results.push({
            kind: 'file',
            label: f.name,
            hint: rel,
            iconHtml: fileIconSvg(f.name),
            run: () => this.onOpenFile(f.path),
          });
        }
        if (results.length >= 45) break;
      }
    }

    // Actions
    for (const act of this.getActions()) {
      if (!q || act.label.toLowerCase().includes(q) || act.hint.toLowerCase().includes(q)) {
        results.push({
          kind: 'action',
          label: act.label,
          hint: act.hint,
          iconHtml: `<span style="width:14px;height:14px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;background:var(--accent-soft);color:var(--accent);font-size:11px;font-weight:700;flex-shrink:0;">›</span>`,
          run: act.run,
        });
      }
    }

    return results;
  }

  private render(): void {
    this.items = this.buildItems(this.input.value);
    if (this.selectedIndex >= this.items.length) {
      this.selectedIndex = Math.max(0, this.items.length - 1);
    }

    if (this.items.length === 0) {
      this.listEl.innerHTML = `<div class="tree-empty">No matching files or actions</div>`;
      return;
    }

    this.listEl.innerHTML = this.items
      .map(
        (item, idx) => `
      <div class="qo-row ${idx === this.selectedIndex ? 'active' : ''}" data-qo-idx="${idx}">
        <div class="qo-left">
          ${item.iconHtml}
          <span class="qo-label">${escapeHtml(item.label)}</span>
        </div>
        <span class="qo-hint">${escapeHtml(item.hint)}</span>
      </div>`
      )
      .join('');

    this.listEl.querySelectorAll<HTMLElement>('[data-qo-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.qoIdx);
        this.execute(idx);
      });
    });

    const activeRow = this.listEl.querySelector<HTMLElement>('.qo-row.active');
    activeRow?.scrollIntoView({ block: 'nearest' });
  }

  private execute(idx: number): void {
    const item = this.items[idx];
    if (!item) return;
    this.close();
    void item.run();
  }

  private bindEvents(): void {
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });

    this.input.addEventListener('input', () => {
      this.selectedIndex = 0;
      this.render();
    });

    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.items.length > 0) {
          this.selectedIndex = (this.selectedIndex + 1) % this.items.length;
          this.render();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.items.length > 0) {
          this.selectedIndex = (this.selectedIndex - 1 + this.items.length) % this.items.length;
          this.render();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.execute(this.selectedIndex);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });
  }
}

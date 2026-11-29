import { fileIconSvg } from '../editor/languages';
import { searchInFolder, type SearchMatch } from '../services/native';
import { appState } from '../state/store';

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlightMatch(preview: string, query: string, caseSensitive: boolean): string {
  if (!query) return escapeHtml(preview);
  const hay = caseSensitive ? preview : preview.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const idx = hay.indexOf(needle);
  if (idx === -1) return escapeHtml(preview);
  const before = escapeHtml(preview.slice(0, idx));
  const hit = escapeHtml(preview.slice(idx, idx + query.length));
  const after = escapeHtml(preview.slice(idx + query.length));
  return `${before}<mark class="fs-hit">${hit}</mark>${after}`;
}

export class FolderSearchController {
  private overlay = document.getElementById('folderSearchOverlay')!;
  private input = document.getElementById('folderSearchInput') as HTMLInputElement;
  private countEl = document.getElementById('folderSearchCount')!;
  private btnCase = document.getElementById('btnFolderSearchCase')!;
  private listEl = document.getElementById('folderSearchList')!;
  private caseSensitive = false;
  private matches: SearchMatch[] = [];
  private selectedIndex = 0;
  private debounceTimer: number | undefined;
  private requestSeq = 0;
  private onJump: (path: string, line: number, col: number) => void;
  private onNeedFolder: () => void;

  constructor(options: {
    onJump: (path: string, line: number, col: number) => void;
    onNeedFolder: () => void;
  }) {
    this.onJump = options.onJump;
    this.onNeedFolder = options.onNeedFolder;
    this.bindEvents();
  }

  public isOpen(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  public open(initialQuery?: string): void {
    if (!appState.workspaceRoot) {
      this.onNeedFolder();
      return;
    }
    this.overlay.classList.remove('hidden');
    if (initialQuery !== undefined) {
      this.input.value = initialQuery;
    }
    this.input.focus();
    this.input.select();
    if (this.input.value.trim()) {
      void this.runSearch();
    } else {
      this.matches = [];
      this.countEl.textContent = '';
      this.listEl.innerHTML = `<div class="tree-empty">Type to search across all files in this folder</div>`;
    }
  }

  public close(): void {
    this.overlay.classList.add('hidden');
  }

  private scheduleSearch(): void {
    window.clearTimeout(this.debounceTimer);
    this.debounceTimer = window.setTimeout(() => void this.runSearch(), 140);
  }

  private async runSearch(): Promise<void> {
    const root = appState.workspaceRoot;
    const query = this.input.value.trim();
    const seq = ++this.requestSeq;

    if (!root || !query) {
      this.matches = [];
      this.countEl.textContent = '';
      this.listEl.innerHTML = `<div class="tree-empty">Type to search across all files in this folder</div>`;
      return;
    }

    try {
      const results = await searchInFolder(root, query, this.caseSensitive);
      if (seq !== this.requestSeq) return;
      this.matches = results;
      this.selectedIndex = 0;
      this.countEl.textContent = results.length >= 200 ? '200+' : `${results.length}`;
      this.render(query);
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.listEl.innerHTML = `<div class="tree-empty">${escapeHtml(String(err))}</div>`;
    }
  }

  private render(query: string): void {
    if (this.matches.length === 0) {
      this.listEl.innerHTML = `<div class="tree-empty">No matches for "${escapeHtml(query)}"</div>`;
      return;
    }

    this.listEl.innerHTML = this.matches
      .map(
        (m, idx) => `
      <div class="fs-row ${idx === this.selectedIndex ? 'active' : ''}" data-fs-idx="${idx}">
        <div class="fs-row-top">
          <div class="fs-file">
            ${fileIconSvg(m.fileName)}
            <span class="fs-name">${escapeHtml(m.fileName)}</span>
            <span class="fs-line">:${m.line}</span>
          </div>
          <span class="fs-rel">${escapeHtml(m.relPath)}</span>
        </div>
        <div class="fs-preview">${highlightMatch(m.preview, query, this.caseSensitive)}</div>
      </div>`
      )
      .join('');

    this.listEl.querySelectorAll<HTMLElement>('[data-fs-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.fsIdx);
        this.jumpTo(idx);
      });
    });

    this.listEl.querySelector<HTMLElement>('.fs-row.active')?.scrollIntoView({ block: 'nearest' });
  }

  private jumpTo(idx: number): void {
    const hit = this.matches[idx];
    if (!hit) return;
    this.close();
    this.onJump(hit.path, hit.line, hit.col);
  }

  private bindEvents(): void {
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });

    this.input.addEventListener('input', () => this.scheduleSearch());

    this.btnCase.addEventListener('click', () => {
      this.caseSensitive = !this.caseSensitive;
      this.btnCase.classList.toggle('active', this.caseSensitive);
      void this.runSearch();
    });

    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.matches.length > 0) {
          this.selectedIndex = (this.selectedIndex + 1) % this.matches.length;
          this.render(this.input.value.trim());
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.matches.length > 0) {
          this.selectedIndex = (this.selectedIndex - 1 + this.matches.length) % this.matches.length;
          this.render(this.input.value.trim());
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.jumpTo(this.selectedIndex);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });
  }
}

import {
  findNext,
  findPrevious,
  replaceAll,
  replaceNext,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search';
import type { FluentCodeEditor } from '../editor/codemirror';

export class FindBarController {
  private flyout = document.getElementById('findFlyout')!;
  private findInput = document.getElementById('findInput') as HTMLInputElement;
  private replaceInput = document.getElementById('replaceInput') as HTMLInputElement;
  private replaceRow = document.getElementById('replaceRow')!;
  private replaceChevron = document.getElementById('replaceChevron')!;
  private findCount = document.getElementById('findCount')!;
  private btnCase = document.getElementById('btnFindCase')!;
  private caseSensitive = false;
  private replaceOpen = false;
  private editor: FluentCodeEditor;

  constructor(editor: FluentCodeEditor) {
    this.editor = editor;
    this.bindEvents();
  }

  public isOpen(): boolean {
    return !this.flyout.classList.contains('hidden');
  }

  public open(withReplace = false): void {
    this.flyout.classList.remove('hidden');
    this.setReplaceOpen(withReplace);

    // Pre-fill find box with currently selected single-line text if any
    const sel = this.editor.view.state.selection.main;
    if (sel.to > sel.from && sel.to - sel.from < 120) {
      const selected = this.editor.view.state.sliceDoc(sel.from, sel.to);
      if (!selected.includes('\n')) {
        this.findInput.value = selected;
      }
    }

    this.applyQuery();
    this.findInput.focus();
    this.findInput.select();
  }

  public close(): void {
    this.flyout.classList.add('hidden');
    this.editor.view.dispatch({
      effects: setSearchQuery.of(new SearchQuery({ search: '' })),
    });
    this.editor.focus();
  }

  public refresh(): void {
    if (this.isOpen()) {
      this.applyQuery();
    }
  }

  private setReplaceOpen(open: boolean): void {
    this.replaceOpen = open;
    this.replaceRow.classList.toggle('hidden', !open);
    this.replaceChevron.classList.toggle('open', open);
  }

  private applyQuery(): void {
    const search = this.findInput.value;
    const replace = this.replaceInput.value;
    const query = new SearchQuery({
      search,
      replace,
      caseSensitive: this.caseSensitive,
    });
    this.editor.view.dispatch({ effects: setSearchQuery.of(query) });
    this.updateCount(query);
  }

  private updateCount(query: SearchQuery): void {
    if (!query.search) {
      this.findCount.textContent = '0/0';
      return;
    }
    const state = this.editor.view.state;
    const cursor = query.getCursor(state.doc);
    let total = 0;
    let active = 0;
    const selFrom = state.selection.main.from;
    const selTo = state.selection.main.to;
    let next = cursor.next();
    while (!next.done && total < 9999) {
      total++;
      if (next.value.from === selFrom && next.value.to === selTo) {
        active = total;
      }
      next = cursor.next();
    }
    this.findCount.textContent = total === 0 ? '0/0' : `${active || 1}/${total}`;
  }

  private bindEvents(): void {
    document.getElementById('btnToggleReplace')!.addEventListener('click', () => {
      this.setReplaceOpen(!this.replaceOpen);
      if (this.replaceOpen) this.replaceInput.focus();
    });

    this.findInput.addEventListener('input', () => this.applyQuery());
    this.replaceInput.addEventListener('input', () => this.applyQuery());

    this.findInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) findPrevious(this.editor.view);
        else findNext(this.editor.view);
        this.applyQuery();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });

    this.replaceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        replaceNext(this.editor.view);
        this.applyQuery();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });

    this.btnCase.addEventListener('click', () => {
      this.caseSensitive = !this.caseSensitive;
      this.btnCase.classList.toggle('active', this.caseSensitive);
      this.applyQuery();
    });

    document.getElementById('btnFindNext')!.addEventListener('click', () => {
      findNext(this.editor.view);
      this.applyQuery();
    });

    document.getElementById('btnFindPrev')!.addEventListener('click', () => {
      findPrevious(this.editor.view);
      this.applyQuery();
    });

    document.getElementById('btnReplaceOne')!.addEventListener('click', () => {
      replaceNext(this.editor.view);
      this.applyQuery();
    });

    document.getElementById('btnReplaceAll')!.addEventListener('click', () => {
      replaceAll(this.editor.view);
      this.applyQuery();
    });

    document.getElementById('btnCloseFind')!.addEventListener('click', () => this.close());
  }
}

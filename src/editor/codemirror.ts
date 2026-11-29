import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { detectLanguage } from './languages';

export interface EditorSettings {
  lineNumbers: boolean;
  wordWrap: boolean;
  tabSize: number;
}

export interface EditorCallbacks {
  onDocChanged: (docText: string) => void;
  onCursorChanged: (line: number, col: number, selChars: number) => void;
  onBlur?: () => void;
}

const fluentHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword, tags.definitionKeyword], color: 'var(--syn-keyword)', fontWeight: '500' },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.tagName], color: 'var(--syn-type)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--syn-function)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--syn-property)' },
  { tag: [tags.string, tags.special(tags.string), tags.character], color: 'var(--syn-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--syn-number)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: 'var(--syn-operator)' },
  { tag: [tags.meta, tags.annotation, tags.processingInstruction], color: 'var(--syn-meta)' },
  { tag: tags.heading, color: 'var(--syn-keyword)', fontWeight: '600' },
  { tag: tags.strong, color: 'var(--syn-type)', fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.link, color: 'var(--accent)', textDecoration: 'underline' },
]);

export class FluentCodeEditor {
  public view: EditorView;
  private langComp = new Compartment();
  private lineNumComp = new Compartment();
  private wrapComp = new Compartment();
  private tabComp = new Compartment();
  private callbacks: EditorCallbacks;
  private suppressChange = false;

  constructor(parent: HTMLElement, settings: EditorSettings, callbacks: EditorCallbacks) {
    this.callbacks = callbacks;
    const state = this.createState('', 'Untitled.txt', settings);
    this.view = new EditorView({ state, parent });
  }

  public createState(doc: string, filename: string, settings: EditorSettings): EditorState {
    const lang = detectLanguage(filename);

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged && !this.suppressChange) {
        this.callbacks.onDocChanged(update.state.doc.toString());
      }
      if (update.selectionSet || update.docChanged) {
        this.emitCursor(update.state);
      }
    });

    const blurHandler = EditorView.domEventHandlers({
      blur: () => {
        this.callbacks.onBlur?.();
      },
    });

    const extensions: Extension[] = [
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(fluentHighlightStyle, { fallback: true }),
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      highlightSelectionMatches(),
      search({ createPanel: () => ({ dom: document.createElement('div') }) }),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...searchKeymap.filter((b) => b.key !== 'Mod-f' && b.key !== 'Mod-h'),
        indentWithTab,
      ]),
      this.langComp.of(lang.extension()),
      this.lineNumComp.of(settings.lineNumbers ? [lineNumbers(), foldGutter()] : []),
      this.wrapComp.of(settings.wordWrap ? EditorView.lineWrapping : []),
      this.tabComp.of([
        EditorState.tabSize.of(settings.tabSize),
        indentUnit.of(' '.repeat(settings.tabSize)),
      ]),
      updateListener,
      blurHandler,
    ];

    return EditorState.create({ doc, extensions });
  }

  public swapState(state: EditorState): void {
    this.suppressChange = true;
    this.view.setState(state);
    this.suppressChange = false;
    this.emitCursor(state);
  }

  public reconfigure(settings: EditorSettings, filename?: string): void {
    const effects = [
      this.lineNumComp.reconfigure(settings.lineNumbers ? [lineNumbers(), foldGutter()] : []),
      this.wrapComp.reconfigure(settings.wordWrap ? EditorView.lineWrapping : []),
      this.tabComp.reconfigure([
        EditorState.tabSize.of(settings.tabSize),
        indentUnit.of(' '.repeat(settings.tabSize)),
      ]),
    ];
    if (filename !== undefined) {
      effects.push(this.langComp.reconfigure(detectLanguage(filename).extension()));
    }
    this.view.dispatch({ effects });
  }

  public getDoc(): string {
    return this.view.state.doc.toString();
  }

  public getLineCount(): number {
    return this.view.state.doc.lines;
  }

  public getLinePreview(lineNum: number): string {
    const clamped = Math.max(1, Math.min(this.view.state.doc.lines, lineNum));
    return this.view.state.doc.line(clamped).text.trim();
  }

  public goToLine(lineNum: number, col = 1): void {
    const clampedLine = Math.max(1, Math.min(this.view.state.doc.lines, lineNum));
    const lineInfo = this.view.state.doc.line(clampedLine);
    const offset = Math.max(0, Math.min(lineInfo.length, col - 1));
    const pos = lineInfo.from + offset;
    this.view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: 'center' }),
    });
    this.view.focus();
  }

  public focus(): void {
    this.view.focus();
  }

  private emitCursor(state: EditorState): void {
    const sel = state.selection.main;
    const lineInfo = state.doc.lineAt(sel.head);
    const line = lineInfo.number;
    const col = sel.head - lineInfo.from + 1;
    const selChars = Math.abs(sel.to - sel.from);
    this.callbacks.onCursorChanged(line, col, selChars);
  }
}

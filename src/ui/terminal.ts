import '@xterm/xterm/css/xterm.css';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import {
  isTauriRuntime,
  killTerminal,
  onTerminalExit,
  onTerminalOutput,
  resizeTerminal,
  spawnTerminal,
  writeTerminal,
} from '../services/native';
import {
  appState,
  dirname,
  getActiveTab,
  resolveFontStack,
  resolveTheme,
  saveSettings,
} from '../state/store';
import { getActivePalette } from '../styles/themes';

export class TerminalController {
  private drawerEl = document.getElementById('pwshDrawer')!;
  private resizerEl = document.getElementById('termResizer')!;
  private hostEl = document.getElementById('terminalHost')!;
  private btnTitleToggle = document.getElementById('btnTerminal')!;
  private btnPillToggle = document.getElementById('pillTermBtn')!;

  private term: Terminal | null = null;
  private fitAddon: FitAddon | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private openState = false;
  private activeSessionId = 0;
  private sessionRunning = false;
  private activeCwd = '';
  private listenersBound = false;
  private onToggleRequest: () => void;
  private onToast: (msg: string) => void;

  constructor(options: { onToggleRequest: () => void; onToast: (msg: string) => void }) {
    this.onToggleRequest = options.onToggleRequest;
    this.onToast = options.onToast;
    this.drawerEl.style.height = `${appState.settings.terminalHeight}px`;
    this.bindFloatingControls();
    this.initHeightResizer();
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public async toggle(): Promise<void> {
    if (this.openState) {
      this.minimize();
    } else {
      await this.open();
    }
  }

  public async open(): Promise<void> {
    this.openState = true;
    this.drawerEl.classList.remove('hidden');
    this.resizerEl.classList.remove('hidden');
    this.drawerEl.style.height = `${appState.settings.terminalHeight}px`;
    this.btnTitleToggle.classList.add('active');
    this.btnPillToggle.classList.add('active');

    this.ensureXterm();
    await this.bindBackendListeners();

    const targetDir = this.resolveCurrentFolder();

    // Wait one frame for layout so FitAddon computes exact rows/cols
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    this.fit();

    if (!this.sessionRunning || (targetDir && targetDir.toLowerCase() !== this.activeCwd.toLowerCase())) {
      await this.startSession(targetDir);
    }

    this.term?.focus();
  }

  /** Hide drawer while keeping PowerShell 7 session & history alive in the background */
  public minimize(): void {
    this.openState = false;
    this.drawerEl.classList.add('hidden');
    this.resizerEl.classList.add('hidden');
    this.btnTitleToggle.classList.remove('active');
    this.btnPillToggle.classList.remove('active');
  }

  /** End the PowerShell 7 session cleanly and close drawer */
  public terminateAndClose(): void {
    this.minimize();
    if (this.sessionRunning) {
      this.sessionRunning = false;
      this.activeCwd = '';
      void killTerminal();
    }
    this.term?.reset();
  }

  public syncTheme(): void {
    if (!this.term) return;
    const mode = resolveTheme(appState.settings.theme);
    const id = mode === 'dark' ? appState.settings.darkTheme : appState.settings.lightTheme;
    const palette = getActivePalette(mode, id);
    this.term.options.theme = palette.xterm;
    this.term.options.fontFamily = resolveFontStack(appState.settings.fontFamily);
    this.term.options.fontSize = appState.settings.terminalFontSize;
    this.fit();
  }

  public async runCommand(command: string, targetDir: string | null): Promise<void> {
    const wasRunning = this.sessionRunning;
    const needsSwitch =
      targetDir && this.activeCwd && targetDir.toLowerCase() !== this.activeCwd.toLowerCase();

    if (!this.openState) {
      await this.open();
    }

    if (targetDir && (!this.sessionRunning || needsSwitch)) {
      await this.startSession(targetDir);
    }

    // Give a freshly spawned pwsh process a brief moment to initialize its ConPTY input loop
    if (!wasRunning || needsSwitch) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 350));
    }

    await writeTerminal(`${command}\r`);
    this.term?.focus();
  }

  public async syncWorkingFolder(folderPath: string | null): Promise<void> {
    if (!folderPath) return;
    if (folderPath.toLowerCase() === this.activeCwd.toLowerCase()) return;

    if (!this.openState) {
      if (this.sessionRunning) {
        this.sessionRunning = false;
        void killTerminal();
      }
      this.activeCwd = '';
      return;
    }

    await this.startSession(folderPath);
  }

  private resolveCurrentFolder(): string | null {
    if (appState.workspaceRoot) return appState.workspaceRoot;
    const tab = getActiveTab();
    if (tab?.path) return dirname(tab.path);
    return null;
  }

  private getCurrentXtermTheme() {
    const mode = resolveTheme(appState.settings.theme);
    const id = mode === 'dark' ? appState.settings.darkTheme : appState.settings.lightTheme;
    return getActivePalette(mode, id).xterm;
  }

  private ensureXterm(): void {
    if (this.term) return;

    this.term = new Terminal({
      allowTransparency: true,
      cursorBlink: true,
      cursorStyle: 'bar',
      cursorWidth: 2,
      fontFamily: resolveFontStack(appState.settings.fontFamily),
      fontSize: appState.settings.terminalFontSize,
      lineHeight: 1.38,
      scrollback: 3000,
      theme: this.getCurrentXtermTheme(),
    });

    this.fitAddon = new FitAddon();
    this.term.loadAddon(this.fitAddon);
    this.term.open(this.hostEl);

    this.term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true;
      const ctrl = ev.ctrlKey || ev.metaKey;

      if (ctrl && (ev.key === '`' || ev.code === 'Backquote')) {
        ev.preventDefault();
        this.onToggleRequest();
        return false;
      }

      if (ctrl && ev.key.toLowerCase() === 'c' && this.term?.hasSelection()) {
        ev.preventDefault();
        const selected = this.term.getSelection();
        void navigator.clipboard.writeText(selected);
        this.term.clearSelection();
        return false;
      }

      if (ctrl && ev.key.toLowerCase() === 'v') {
        ev.preventDefault();
        void navigator.clipboard.readText().then((clip) => {
          if (clip) void writeTerminal(clip);
        });
        return false;
      }

      return true;
    });

    this.term.onData((data) => {
      if (this.sessionRunning) {
        void writeTerminal(data);
      }
    });

    this.hostEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.term?.hasSelection()) {
        void navigator.clipboard.writeText(this.term.getSelection());
        this.term.clearSelection();
      } else {
        void navigator.clipboard.readText().then((clip) => {
          if (clip) void writeTerminal(clip);
        });
      }
    });

    this.resizeObserver = new ResizeObserver(() => {
      if (this.openState) {
        this.fit();
      }
    });
    this.resizeObserver.observe(this.hostEl);
  }

  private async bindBackendListeners(): Promise<void> {
    if (this.listenersBound) return;
    this.listenersBound = true;

    await onTerminalOutput((sessionId, chunk) => {
      if (sessionId !== this.activeSessionId) return;
      this.term?.write(chunk);
    });

    await onTerminalExit((sessionId) => {
      if (sessionId !== this.activeSessionId) return;
      this.sessionRunning = false;
      if (this.openState) {
        this.minimize();
      }
    });
  }

  private fit(): void {
    if (!this.term || !this.fitAddon || !this.openState) return;
    try {
      this.fitAddon.fit();
      if (this.sessionRunning) {
        void resizeTerminal(this.term.cols, this.term.rows);
      }
    } catch {
      // Ignore transient zero-height measurement
    }
  }

  private async startSession(cwd: string | null): Promise<void> {
    if (!this.term) return;

    this.term.reset();
    if (!isTauriRuntime()) {
      this.activeCwd = cwd ?? 'C:\\';
      this.term.write(`PS ${this.activeCwd}> `);
      return;
    }

    const cols = Math.max(20, this.term.cols || 80);
    const rows = Math.max(4, this.term.rows || 12);

    try {
      const info = await spawnTerminal(cwd, cols, rows);
      this.activeSessionId = info.sessionId;
      this.activeCwd = info.cwd;
      this.sessionRunning = true;
      this.fit();
    } catch (err) {
      this.sessionRunning = false;
      this.onToast(String(err));
    }
  }

  private bindFloatingControls(): void {
    document.getElementById('btnTermMinimize')!.addEventListener('click', () => this.minimize());
    document.getElementById('btnTermClose')!.addEventListener('click', () => this.terminateAndClose());

    document.getElementById('btnTermClear')!.addEventListener('click', () => {
      if (!this.term) return;
      this.term.clear();
      if (this.sessionRunning) {
        void writeTerminal('Clear-Host\r');
      }
      this.term.focus();
    });

    document.getElementById('btnTermRestart')!.addEventListener('click', () => {
      void this.startSession(this.resolveCurrentFolder());
      this.term?.focus();
    });
  }

  private initHeightResizer(): void {
    let dragging = false;
    let startY = 0;
    let startH = 0;

    this.resizerEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      startY = e.clientY;
      startH = appState.settings.terminalHeight;
      this.resizerEl.classList.add('dragging');
      this.resizerEl.setPointerCapture(e.pointerId);
      document.body.style.cursor = 'row-resize';
    });

    this.resizerEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const maxH = Math.max(180, window.innerHeight - 210);
      const nextH = Math.max(115, Math.min(maxH, startH + (startY - e.clientY)));
      appState.settings.terminalHeight = Math.round(nextH);
      this.drawerEl.style.height = `${appState.settings.terminalHeight}px`;
      this.fit();
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      this.resizerEl.classList.remove('dragging');
      document.body.style.cursor = '';
      saveSettings(appState.settings);
      this.fit();
    };

    this.resizerEl.addEventListener('pointerup', endDrag);
    this.resizerEl.addEventListener('pointercancel', endDrag);
  }
}

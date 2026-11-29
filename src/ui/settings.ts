import {
  appState,
  resolveTheme,
  saveSettings,
  type FontChoice,
  type MaterialChoice,
  type ThemeChoice,
} from '../state/store';
import { getActivePalette, getThemesForMode } from '../styles/themes';

export class SettingsController {
  private flyout = document.getElementById('settingsFlyout')!;
  private themeGrid = document.getElementById('themeGrid')!;
  private themeGridLabel = document.getElementById('themeGridLabel')!;
  private activeThemeName = document.getElementById('activeThemeName')!;
  private fontLabel = document.getElementById('fontSizeLabel')!;
  private termFontLabel = document.getElementById('termFontSizeLabel')!;
  private swLineNumbers = document.getElementById('swLineNumbers')!;
  private swWrap = document.getElementById('swWrap')!;
  private swStatusPill = document.getElementById('swStatusPill')!;
  private swAutoSave = document.getElementById('swAutoSave')!;
  private onChanged: () => void;

  constructor(onChanged: () => void) {
    this.onChanged = onChanged;
    this.bindEvents();
    this.syncUI();
  }

  public isOpen(): boolean {
    return !this.flyout.classList.contains('hidden');
  }

  public toggle(): void {
    this.flyout.classList.toggle('hidden');
    if (this.isOpen()) this.syncUI();
  }

  public close(): void {
    this.flyout.classList.add('hidden');
  }

  public syncUI(): void {
    const s = appState.settings;
    const mode = resolveTheme(s.theme);
    this.fontLabel.textContent = `${s.fontSize}px`;
    this.termFontLabel.textContent = `${s.terminalFontSize}px`;

    this.flyout.querySelectorAll<HTMLButtonElement>('[data-setting="theme"] button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === s.theme);
    });
    this.flyout.querySelectorAll<HTMLButtonElement>('[data-setting="material"] button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === s.material);
    });
    this.flyout.querySelectorAll<HTMLButtonElement>('[data-setting="fontFamily"] button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === s.fontFamily);
    });

    this.renderThemeGrid(mode);

    this.swLineNumbers.classList.toggle('on', s.lineNumbers);
    this.swLineNumbers.setAttribute('aria-checked', String(s.lineNumbers));
    this.swWrap.classList.toggle('on', s.wordWrap);
    this.swWrap.setAttribute('aria-checked', String(s.wordWrap));
    this.swStatusPill.classList.toggle('on', s.showStatusPill);
    this.swStatusPill.setAttribute('aria-checked', String(s.showStatusPill));
    this.swAutoSave.classList.toggle('on', s.autoSaveOnBlur);
    this.swAutoSave.setAttribute('aria-checked', String(s.autoSaveOnBlur));
  }

  private renderThemeGrid(mode: 'light' | 'dark'): void {
    const themes = getThemesForMode(mode);
    const activeId = mode === 'dark' ? appState.settings.darkTheme : appState.settings.lightTheme;
    const current = getActivePalette(mode, activeId);

    this.themeGridLabel.textContent = mode === 'dark' ? 'Dark Themes (9)' : 'Light Themes (9)';
    this.activeThemeName.textContent = current.name;

    this.themeGrid.innerHTML = themes
      .map(
        (t) => `
      <button class="theme-swatch-btn ${t.id === current.id ? 'active' : ''}" data-palette-id="${t.id}" title="${t.name}">
        <span class="swatch-dots">
          <span class="swatch-dot" style="background:${t.swatches[0]}"></span>
          <span class="swatch-dot" style="background:${t.swatches[1]}"></span>
          <span class="swatch-dot" style="background:${t.swatches[2]}"></span>
        </span>
        <span>${t.name}</span>
      </button>`
      )
      .join('');

    this.themeGrid.querySelectorAll<HTMLButtonElement>('[data-palette-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.paletteId!;
        if (mode === 'dark') {
          appState.settings.darkTheme = id;
        } else {
          appState.settings.lightTheme = id;
        }
        this.commit();
      });
    });
  }

  private commit(): void {
    saveSettings(appState.settings);
    this.syncUI();
    this.onChanged();
  }

  private bindEvents(): void {
    document.getElementById('btnCloseSettings')!.addEventListener('click', () => this.close());

    this.flyout.querySelectorAll<HTMLButtonElement>('[data-setting="theme"] button').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.settings.theme = btn.dataset.val as ThemeChoice;
        this.commit();
      });
    });

    this.flyout.querySelectorAll<HTMLButtonElement>('[data-setting="material"] button').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.settings.material = btn.dataset.val as MaterialChoice;
        this.commit();
      });
    });

    this.flyout.querySelectorAll<HTMLButtonElement>('[data-setting="fontFamily"] button').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.settings.fontFamily = btn.dataset.val as FontChoice;
        this.commit();
      });
    });

    document.getElementById('btnFontDec')!.addEventListener('click', () => {
      appState.settings.fontSize = Math.max(10, appState.settings.fontSize - 1);
      this.commit();
    });

    document.getElementById('btnFontInc')!.addEventListener('click', () => {
      appState.settings.fontSize = Math.min(22, appState.settings.fontSize + 1);
      this.commit();
    });

    document.getElementById('btnTermFontDec')!.addEventListener('click', () => {
      appState.settings.terminalFontSize = Math.max(10, appState.settings.terminalFontSize - 1);
      this.commit();
    });

    document.getElementById('btnTermFontInc')!.addEventListener('click', () => {
      appState.settings.terminalFontSize = Math.min(20, appState.settings.terminalFontSize + 1);
      this.commit();
    });

    this.swLineNumbers.addEventListener('click', () => {
      appState.settings.lineNumbers = !appState.settings.lineNumbers;
      this.commit();
    });

    this.swWrap.addEventListener('click', () => {
      appState.settings.wordWrap = !appState.settings.wordWrap;
      this.commit();
    });

    this.swStatusPill.addEventListener('click', () => {
      appState.settings.showStatusPill = !appState.settings.showStatusPill;
      this.commit();
    });

    this.swAutoSave.addEventListener('click', () => {
      appState.settings.autoSaveOnBlur = !appState.settings.autoSaveOnBlur;
      this.commit();
    });

    // Close settings when clicking outside
    document.addEventListener('mousedown', (e) => {
      if (!this.isOpen()) return;
      const target = e.target as Node;
      const btn = document.getElementById('btnSettings')!;
      if (!this.flyout.contains(target) && !btn.contains(target)) {
        this.close();
      }
    });
  }
}

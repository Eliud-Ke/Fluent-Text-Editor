import type { Extension } from '@codemirror/state';
import { StreamLanguage } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { cpp } from '@codemirror/lang-cpp';
import { sql } from '@codemirror/lang-sql';
import { xml } from '@codemirror/lang-xml';
import { csharp, java, kotlin, scala } from '@codemirror/legacy-modes/mode/clike';
import { yaml } from '@codemirror/legacy-modes/mode/yaml';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { go } from '@codemirror/legacy-modes/mode/go';
import { swift } from '@codemirror/legacy-modes/mode/swift';

export interface LanguageInfo {
  id: string;
  label: string;
  badgeColor: string;
  extension: () => Extension;
}

const LANGUAGES: Record<string, LanguageInfo> = {
  ts: { id: 'ts', label: 'TypeScript', badgeColor: '#3178c6', extension: () => javascript({ typescript: true, jsx: false }) },
  tsx: { id: 'tsx', label: 'TSX', badgeColor: '#3178c6', extension: () => javascript({ typescript: true, jsx: true }) },
  js: { id: 'js', label: 'JavaScript', badgeColor: '#d4a017', extension: () => javascript({ typescript: false, jsx: false }) },
  jsx: { id: 'jsx', label: 'JSX', badgeColor: '#d4a017', extension: () => javascript({ typescript: false, jsx: true }) },
  json: { id: 'json', label: 'JSON', badgeColor: '#d97706', extension: () => json() },
  md: { id: 'md', label: 'Markdown', badgeColor: '#0078d4', extension: () => markdown() },
  html: { id: 'html', label: 'HTML', badgeColor: '#e34c26', extension: () => html() },
  css: { id: 'css', label: 'CSS', badgeColor: '#2965f1', extension: () => css() },
  py: { id: 'py', label: 'Python', badgeColor: '#3776ab', extension: () => python() },
  rs: { id: 'rs', label: 'Rust', badgeColor: '#ce4a2b', extension: () => rust() },
  cs: { id: 'cs', label: 'C#', badgeColor: '#7c4dff', extension: () => StreamLanguage.define(csharp) },
  cpp: { id: 'cpp', label: 'C/C++', badgeColor: '#00599c', extension: () => cpp() },
  java: { id: 'java', label: 'Java', badgeColor: '#e76f00', extension: () => StreamLanguage.define(java) },
  kt: { id: 'kt', label: 'Kotlin', badgeColor: '#7f52ff', extension: () => StreamLanguage.define(kotlin) },
  scala: { id: 'scala', label: 'Scala', badgeColor: '#dc322f', extension: () => StreamLanguage.define(scala) },
  go: { id: 'go', label: 'Go', badgeColor: '#00add8', extension: () => StreamLanguage.define(go) },
  swift: { id: 'swift', label: 'Swift', badgeColor: '#f05138', extension: () => StreamLanguage.define(swift) },
  sql: { id: 'sql', label: 'SQL', badgeColor: '#2563eb', extension: () => sql() },
  xml: { id: 'xml', label: 'XML', badgeColor: '#c25d1d', extension: () => xml() },
  yaml: { id: 'yaml', label: 'YAML', badgeColor: '#cb171e', extension: () => StreamLanguage.define(yaml) },
  toml: { id: 'toml', label: 'TOML', badgeColor: '#9c4221', extension: () => StreamLanguage.define(toml) },
  ps1: { id: 'ps1', label: 'PowerShell', badgeColor: '#2563eb', extension: () => StreamLanguage.define(powerShell) },
  sh: { id: 'sh', label: 'Shell', badgeColor: '#2f855a', extension: () => StreamLanguage.define(shell) },
  txt: { id: 'txt', label: 'Plain Text', badgeColor: '#7a7e8a', extension: () => [] },
};

const EXT_MAP: Record<string, string> = {
  ts: 'ts', mts: 'ts', cts: 'ts',
  tsx: 'tsx',
  js: 'js', mjs: 'js', cjs: 'js',
  jsx: 'jsx',
  json: 'json', jsonc: 'json',
  md: 'md', markdown: 'md', mdx: 'md',
  html: 'html', htm: 'html',
  css: 'css', scss: 'css', less: 'css',
  py: 'py', pyw: 'py',
  rs: 'rs',
  cs: 'cs', csx: 'cs',
  c: 'cpp', h: 'cpp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp',
  java: 'java',
  kt: 'kt', kts: 'kt',
  scala: 'scala',
  go: 'go',
  swift: 'swift',
  sql: 'sql',
  xml: 'xml', xaml: 'xml', csproj: 'xml', svg: 'xml', props: 'xml',
  yml: 'yaml', yaml: 'yaml',
  toml: 'toml',
  ps1: 'ps1', psm1: 'ps1', psd1: 'ps1',
  sh: 'sh', bash: 'sh', zsh: 'sh',
  txt: 'txt', log: 'txt', env: 'sh', gitignore: 'sh', ini: 'toml', cfg: 'toml',
};

export function detectLanguage(filename: string): LanguageInfo {
  const lower = filename.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot !== -1 && dot < lower.length - 1) {
    const ext = lower.slice(dot + 1);
    const id = EXT_MAP[ext];
    if (id && LANGUAGES[id]) return LANGUAGES[id];
  }
  return LANGUAGES.txt;
}

export function fileIconSvg(filename: string): string {
  const lang = detectLanguage(filename);
  const c = lang.badgeColor;
  if (lang.id === 'txt') {
    return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" class="shrink-0">
      <rect x="2.5" y="1.5" width="11" height="13" rx="2" fill="currentColor" fill-opacity="0.08" stroke="currentColor" stroke-opacity="0.42" stroke-width="1.1"/>
      <path d="M5.2 5.8h5.6M5.2 8.2h5.6M5.2 10.6h3.5" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.1" stroke-linecap="round"/>
    </svg>`;
  }
  return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" class="shrink-0">
    <rect x="2" y="1.5" width="12" height="13" rx="2.2" fill="${c}" fill-opacity="0.16" stroke="${c}" stroke-width="1.15"/>
    <path d="M5.2 6h5.6M5.2 8.5h4.2M5.2 11h2.8" stroke="${c}" stroke-width="1.2" stroke-linecap="round"/>
  </svg>`;
}

export function folderIconSvg(dimmed: boolean): string {
  const fillTop = dimmed ? 'currentColor' : '#E5A93B';
  const fillBody = dimmed ? 'currentColor' : '#F4C152';
  const opacity = dimmed ? '0.35' : '1';
  return `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" class="shrink-0" style="opacity:${opacity}">
    <path d="M1.8 4.2A1.3 1.3 0 0 1 3.1 2.9h3l1.3 1.3h5.5a1.3 1.3 0 0 1 1.3 1.3v6.8a1.3 1.3 0 0 1-1.3 1.3H3.1a1.3 1.3 0 0 1-1.3-1.3V4.2z" fill="${fillTop}"/>
    <path d="M1.8 5.6h12.4v6.7a1.3 1.3 0 0 1-1.3 1.3H3.1a1.3 1.3 0 0 1-1.3-1.3V5.6z" fill="${fillBody}"/>
  </svg>`;
}

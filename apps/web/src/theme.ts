/**
 * View > Appearance: light, dark, or whatever the system is set to. Only the
 * window changes. The sheet stays white paper, because what is drawn on it is
 * going into a document, and a colour chosen on black would be wrong there.
 */
export type Appearance = 'system' | 'light' | 'dark';

export const APPEARANCES: readonly { id: Appearance; label: string }[] = [
  { id: 'system', label: 'Match System' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' },
];

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)');

/** Dress the window. style.css reads the attribute; "system" is settled here so there is one set of dark colours, not two. */
export function applyAppearance(a: Appearance): void {
  document.documentElement.dataset.theme = a === 'system' ? (systemDark().matches ? 'dark' : 'light') : a;
}

/** Call `changed` when the system goes from light to dark or back. */
export function onSystemAppearance(changed: () => void): void {
  systemDark().addEventListener('change', changed);
}

/** What was chosen last time, for a page that shows before the editor and its settings (docsettings.ts) are loaded. */
export function savedAppearance(): Appearance {
  try {
    const a = (JSON.parse(localStorage.getItem('hexsketch.prefs') ?? 'null') as { appearance?: unknown } | null)?.appearance;
    return a === 'light' || a === 'dark' ? a : 'system';
  } catch { return 'system'; }
}

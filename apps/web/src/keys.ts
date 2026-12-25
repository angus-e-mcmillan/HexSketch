/** A Mac's key signs as another keyboard has them: ⇧⌘K is Ctrl+Shift+K. */
export function keysFor(keys: string, mac: boolean): string {
  if (mac) return keys;
  if (keys === '⌫') return 'Del';
  if (!/[⌘⌥⇧]/.test(keys)) return keys;
  const rest = keys.replace(/[⌘⌥⇧]/g, '');
  return [keys.includes('⌘') ? 'Ctrl' : '', keys.includes('⌥') ? 'Alt' : '', keys.includes('⇧') ? 'Shift' : '', rest].filter(Boolean).join('+');
}

export const onMac = (): boolean => /Mac|iPhone|iPad/.test(navigator.userAgent);

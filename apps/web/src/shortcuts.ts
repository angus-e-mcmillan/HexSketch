import { keysFor, onMac } from './keys.ts';

/**
 * Help > Keyboard Shortcuts ("?"): the keys worth knowing on one card. The
 * full tables are ChemDraw's (packages/editor/src/hotkeys.ts); this is the
 * part of them people use, and test/shortcuts.test.ts holds it to them.
 */
export interface KeyRow { keys: readonly string[]; does: string }
export interface KeyGroup { title: string; note?: string; rows: readonly KeyRow[] }

export const SHORTCUTS: readonly KeyGroup[] = [
  {
    title: 'Pointer on an atom', note: 'Point at an atom and type', rows: [
      { keys: ['o', 'n', 's', 'f'], does: 'O, N, S, F' },
      { keys: ['l', 'b', 'i'], does: 'Cl, Br, I' },
      { keys: ['m', 'e', 'P'], does: 'Me, Et, Ph' },
      { keys: ['O', 'E', 'N'], does: 'OMe, CO₂Me, NO₂' },
      { keys: ['y', 'H', 'Q'], does: 'Boc, Cbz, Fmoc' },
      { keys: ['+', '-'], does: 'Charge' },
      { keys: ['1', '2', '3'], does: 'Add a bond, C=O, phenyl' },
      { keys: ['4', '5'], does: 'Add a wedge, a hash' },
      { keys: ['6', '7'], does: 'Add cyclohexyl, cyclopentyl' },
      { keys: ['9', 'z', 'K'], does: 'Dimethyl, alkyne, t-Bu' },
      { keys: ['Enter'], does: 'Type any label' },
    ],
  },
  {
    title: 'Pointer on a bond', note: 'Point at a bond and type', rows: [
      { keys: ['1', '2', '3'], does: 'Single, double, triple' },
      { keys: ['w', 'h', 'y'], does: 'Wedge, hash, wavy' },
      { keys: ['b', 'd'], does: 'Bold, dashed' },
      { keys: ['l', 'c', 'r'], does: 'Side of the second line' },
      { keys: ['5', '6', 'a'], does: 'Fuse a five-ring, six-ring, benzene' },
    ],
  },
  {
    title: 'Pointer off the drawing', rows: [
      { keys: ['x', 'X'], does: 'Bond, chain' },
      { keys: ['j', 'J'], does: 'Benzene, cyclopentadiene' },
      { keys: ['e', 't'], does: 'Arrow, text' },
      { keys: ['Space'], does: 'Select' },
      { keys: ['?'], does: 'This card' },
    ],
  },
  {
    title: 'Anywhere', rows: [
      { keys: ['⌘K'], does: 'Quick add: names, SMILES, commands' },
      { keys: ['⌘Z', '⇧⌘Z'], does: 'Undo, redo' },
      { keys: ['⇧⌘K'], does: 'Clean up structure' },
      { keys: ['⌥⌘N'], does: 'Structure to name' },
      { keys: ['⌥⌘C'], does: 'Copy as SMILES' },
      { keys: ['⌘G', '⇧⌘G'], does: 'Group, ungroup' },
      { keys: ['⇧⌘H', '⇧⌘V'], does: 'Flip' },
      { keys: ['⌥↑', '⌥↓'], does: 'Turn 15°' },
      { keys: ['⌘+', '⌘−', '⌘/'], does: 'Zoom in, out, to fit' },
      { keys: ['⌥drag'], does: 'Copy the selection' },
      { keys: ['⇧drag'], does: 'Move straight across or down' },
    ],
  },
];

export function openShortcuts(): Promise<void> {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'doc-settings shortcuts';
    dlg.setAttribute('aria-label', 'Keyboard shortcuts');
    const mac = onMac();
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    dlg.innerHTML = `<form method="dialog"><h2>Keyboard shortcuts</h2><div class="sc-groups">${SHORTCUTS.map((g) => `
      <section><h3>${g.title}</h3>${g.note ? `<p>${g.note}.</p>` : ''}<dl>${g.rows.map((r) => `
        <div><dt>${r.keys.map((k) => `<kbd>${esc(keysFor(k, mac))}</kbd>`).join('')}</dt><dd>${esc(r.does)}</dd></div>`).join('')}</dl></section>`).join('')}</div>
      <div class="ds-buttons"><button class="ds-ok" type="submit" autofocus>Done</button></div></form>`;
    dlg.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === '?') dlg.close(); });
    dlg.addEventListener('pointerdown', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(); }, { once: true });
    document.body.append(dlg);
    dlg.showModal();
  });
}

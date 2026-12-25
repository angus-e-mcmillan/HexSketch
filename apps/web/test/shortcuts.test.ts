import test from 'node:test';
import assert from 'node:assert/strict';
import { ATOM_HOTKEYS, BOND_HOTKEYS, GENERIC_HOTKEYS, SPROUTS } from '../../../packages/editor/src/hotkeys.ts';
import { SHORTCUTS } from '../src/shortcuts.ts';
import { keysFor } from '../src/keys.ts';

const rows = (title: string) => SHORTCUTS.find((g) => g.title === title)!.rows;

test('the card says what each key on an atom does', () => {
  const said: Record<string, string> = { 'CO₂Me': 'CO2Me', 'NO₂': 'NO2' };
  const sprouts: Record<string, string> = { 1: 'methylLinear', 2: 'carbonyl', 3: 'phenyl', 4: 'wedge', 5: 'hashedWedge', 6: 'cyclohexyl', 7: 'cyclopentyl', 9: 'dimethyl', z: 'alkyne', K: 'tBu' };
  for (const r of rows('Pointer on an atom')) for (const [i, k] of r.keys.entries()) {
    if (k === 'Enter') continue;
    const a = ATOM_HOTKEYS[k];
    assert.ok(a, `${k} does nothing on an atom`);
    if (a.kind === 'label') { const word = r.does.split(', ')[i]!; assert.equal(a.text, said[word] ?? word, k); }
    if (a.kind === 'sprout') assert.equal(SPROUTS[a.value], sprouts[k], k);
  }
});

test('the card says what each key on a bond, and off the drawing, does', () => {
  const bond: Record<string, unknown> = { 1: 1, 2: 2, 3: 3, w: 'wedge', h: 'hashedWedge', y: 'wavy', b: 'bold', d: 'dashed', l: 'left', c: 'center', r: 'right', 5: 5, 6: 6, a: 2 };
  for (const k of rows('Pointer on a bond').flatMap((r) => r.keys)) {
    const a = BOND_HOTKEYS[k];
    assert.ok(a, `${k} does nothing on a bond`);
    assert.equal('order' in a ? a.order : 'display' in a ? a.display : 'position' in a ? a.position : 'size' in a ? a.size : null, bond[k], k);
  }
  const tool: Record<string, string> = { x: 'solidBond', X: 'acyclicChain', j: 'benzene', J: 'cyclopentadiene', e: 'arrow', t: 'text', Space: 'marquee' };
  for (const k of rows('Pointer off the drawing').flatMap((r) => r.keys)) {
    if (k === '?') continue;
    const a = GENERIC_HOTKEYS[k === 'Space' ? ' ' : k];
    assert.equal(a?.kind === 'tool' && a.tool, tool[k], k);
  }
});

test('Windows sees its own names for the keys', () => {
  assert.equal(keysFor('⇧⌘Z', true), '⇧⌘Z');
  assert.equal(keysFor('⇧⌘Z', false), 'Ctrl+Shift+Z');
  assert.equal(keysFor('⌘K', false), 'Ctrl+K');
  assert.equal(keysFor('⌫', false), 'Del');
  assert.equal(keysFor('x', false), 'x');
});

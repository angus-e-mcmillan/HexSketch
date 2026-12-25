import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMass, parseSmiles, writeSmiles, layout2D } from '@hexsketch/core';
import { COMPOUNDS } from '../src/compounds.ts';
import { commandsOf, findCommands, findCompounds, plain, score, typedStructure } from '../src/quickadd.ts';
import type { MenuBarMenu } from '../src/menus.ts';

const first = (q: string) => findCompounds(q)[0]?.names[0];

test('every compound can be read and drawn, and no name means two of them', () => {
  const seen = new Map<string, string>();
  for (const c of COMPOUNDS) {
    const m = parseSmiles(c.smiles);
    assert.ok(m.atomCount > 0, c.names[0]);
    const written = writeSmiles(m);
    layout2D(m, 14.4);
    // Laid out, the drawing must still say the same compound: a wedge the wrong way would change it.
    // (A double bond given no geometry has one on paper all the same: AIBN is drawn trans.)
    const same = /[\\/]/.test(written) ? (x: string) => x : (x: string) => x.replace(/[\\/]/g, '');
    assert.equal(same(writeSmiles(m)), written, `${c.names[0]} changes when it is drawn`);
    for (const n of c.names) {
      assert.ok(!seen.has(plain(n)), `"${n}" is both ${seen.get(plain(n))} and ${c.names[0]}`);
      seen.set(plain(n), c.names[0]!);
    }
  }
});

// Formulas from outside: written down from the literature, not computed here.
test('well-known compounds have their known formulas', () => {
  const known: Record<string, string> = {
    Caffeine: 'C8H10N4O2', Aspirin: 'C9H8O4', Indole: 'C8H7N', Triphenylphosphine: 'C18H15P', Cholesterol: 'C27H46O',
    Tryptophan: 'C11H12N2O2', Paracetamol: 'C8H9NO2', Ibuprofen: 'C13H18O2', Morphine: 'C17H19NO3', Penicillin: 'C16H18N2O4S', Testosterone: 'C19H28O2',
  };
  for (const [name, formula] of Object.entries(known)) {
    const c = findCompounds(name)[0];
    assert.ok(c, name);
    assert.equal(computeMass(parseSmiles(c.smiles)).formula, formula, name);
  }
});

test('the name typed comes first, whatever its case, accents or Greek', () => {
  assert.equal(first('caffeine'), 'Caffeine');
  assert.equal(first('CAFF'), 'Caffeine');
  assert.equal(plain('β-D-Glucose'), plain('beta-d-glucose'));
  assert.equal(first('beta-d-glucose'), 'β-D-Glucose');
  assert.ok(score('Clean Up Structure', 'clean')! < 3);
  assert.equal(score('Caffeine', 'xyz'), null);
  assert.deepEqual(findCompounds(''), []);
});

test('a SMILES or a peptide is drawn as it is; a name is neither', () => {
  assert.equal(typedStructure('c1ccccc1')?.kind, 'SMILES');
  assert.equal(typedStructure('H-Ala-Gly-OH')?.kind, 'Sequence');
  for (const t of ['', 'caffeine', 'two words', 'C1CC', 'c1ccccc']) assert.equal(typedStructure(t), null, t);
});

test('commands are found by name, with greyed-out ones left out', () => {
  const run = () => {};
  const menus: MenuBarMenu[] = [
    { title: 'File', items: () => [{ label: 'Print…', shortcut: '⌘P', run }, 'sep', { label: 'Close', run, enabled: false }] },
    { title: 'Object', items: () => [{ label: 'Align', submenu: () => [{ label: 'Left Edges', run }] }] },
  ];
  const all = commandsOf(menus);
  assert.deepEqual(all.map((c) => `${c.path} › ${c.label}`), ['File › Print…', 'Object › Align › Left Edges']);
  assert.equal(findCommands(all, 'print')[0]?.label, 'Print…');
  assert.equal(findCommands(all, 'align')[0]?.label, 'Left Edges');
});

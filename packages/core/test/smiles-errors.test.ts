/** SMILES as a person or a model gets it wrong: each is refused, in words that say where, and at once. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Molecule, kekulize, parseSmiles, readCdxml, readMolfile, writeSmiles } from '../src/index.ts';

test('a malformed SMILES is refused with a reason, not a crash', () => {
  const cases: [string, RegExp][] = [
    ['%', /two-digit ring number/], ['C%1', /two-digit ring number/], ['C1CC.1', /follows no atom/], ['1CC1', /follows no atom/],
    ['C11', /closes on the atom/], ['CC=', /bond to nothing/], ['C(=)C', /bond to nothing/], ['C=.C', /bond to nothing/], ['C/', /bond to nothing/],
  ];
  for (const [s, why] of cases) assert.throws(() => parseSmiles(s), why, s);
  assert.equal(parseSmiles('C%10CCCC%10').atomCount, 5);
  assert.equal(parseSmiles('C(=O)C=1CCCCC=1').atomCount, 8);
});

test('one ring that cannot be drawn does not double the work for every good one', () => {
  const started = Date.now();
  assert.throws(() => parseSmiles('c1ccc(cc1)'.repeat(40) + 'c1cccc1'), /cannot kekulize/);
  // The same from a file, where the rings come as bonds of order 1.5.
  const m = new Molecule();
  const ring = (n: number) => { const at = Array.from({ length: n }, () => m.addAtom({ element: 'C', x: 0, y: 0 }).id); at.forEach((a, i) => m.addBond({ begin: a, end: at[(i + 1) % n]!, order: 1.5 })); };
  for (let i = 0; i < 40; i++) ring(6);
  ring(5);
  assert.equal(kekulize(m), 0);
  assert.ok(Date.now() - started < 10_000, `took ${Date.now() - started} ms`);
});

test('a hydrogen count that valence gives anyway is not pinned', () => {
  const m = parseSmiles('C[C@H](N)C(=O)O');
  m.removeAtom([...m.atoms()].find((a) => a.element === 'N')!.id);
  assert.equal(writeSmiles(m), 'CCC(=O)O');
  // One that says something else is: a methyl radical, a bare carbon.
  assert.equal(writeSmiles(parseSmiles('[CH3]')), '[CH3]');
  assert.equal(writeSmiles(parseSmiles('[C]')), '[C]');
  const amine = readCdxml('<CDXML><page><fragment><n id="1" p="0 0"/><n id="2" p="18 0" Element="7" NumHydrogens="2"/><b B="1" E="2"/></fragment></page></CDXML>');
  const n = [...amine.atoms()].find((a) => a.element === 'N')!;
  amine.addBond({ begin: n.id, end: amine.addAtom({ element: 'C', x: 36, y: 0 }).id });
  assert.equal(writeSmiles(amine), 'CNC');
});

test('a number a damaged file garbles is left out, not drawn as NaN', () => {
  const m = readCdxml('<CDXML><page><fragment><n id="1" p="0 0" Element="11" Charge="1e4OO" Isotope="x"/></fragment></page></CDXML>');
  assert.deepEqual([...m.atoms()].map((a) => [a.element, a.charge, a.isotope]), [['Na', 0, null]]);
  const mol = '\n\n\n  1  0  0  0  0  0  0  0  0  0999 V2000\n    0.0000    0.0000    0.0000 C   0  0  0  0  0  0\nM  CHG  1   1   x\nM  ISO  1   1  1-3\nM  END\n';
  assert.deepEqual([...readMolfile(mol).atoms()].map((a) => [a.charge, a.isotope]), [[0, null]]);
});

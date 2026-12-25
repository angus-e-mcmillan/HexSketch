import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSmiles } from '../src/smiles.ts';
import { layout2D } from '../src/layout.ts';
import { perceiveRings } from '../src/rings.ts';

const L = 30;

/**
 * Laying out a structure used to cost time squared in its size, because ring
 * perception looked for a way round every bond in turn and a chain has no way
 * round any of them. Twenty thousand atoms took two and a half minutes; fifty
 * thousand, a quarter of an hour, which is why every HexSketch tool hung when
 * a model sent a long chain. Finding the bridges in one walk makes it linear.
 */
test('a long chain is laid out in a moment, not in minutes', () => {
  const started = Date.now();
  const mol = parseSmiles('C'.repeat(20_000));
  layout2D(mol, L);
  const took = Date.now() - started;
  assert.ok(took < 20_000, `20,000 atoms took ${took} ms; before this was 145,000 ms`);
});

test('a chain has no rings and every bond of it is a bridge', () => {
  assert.deepEqual(perceiveRings(parseSmiles('CCCCCCCCCC')), []);
  assert.deepEqual(perceiveRings(parseSmiles('CC(C)CC(C)(C)CCO')), []);
});

test('rings are still found, and only the right ones', () => {
  const ringsOf = (smiles: string) =>
    perceiveRings(parseSmiles(smiles)).map((r) => r.atoms.length).sort((a, b) => a - b);
  assert.deepEqual(ringsOf('c1ccccc1'), [6]);
  assert.deepEqual(ringsOf('C1CC1'), [3]);
  // Naphthalene: two six-rings sharing a bond, and no ten-ring.
  assert.deepEqual(ringsOf('c1ccc2ccccc2c1'), [6, 6]);
  // A ring with a tail: the tail is a bridge, the ring is not.
  assert.deepEqual(ringsOf('CCCc1ccccc1'), [6]);
  // Two rings joined by a chain: the chain between them is a bridge.
  assert.deepEqual(ringsOf('c1ccccc1CCCc1ccccc1'), [6, 6]);
  // Spiro and bridged systems still come out.
  assert.deepEqual(ringsOf('C1CCC2(CC1)CCCCC2'), [6, 6]);
  // Bicyclo[2.2.2]octane: three six-rings through the two bridgeheads.
  assert.deepEqual(ringsOf('C1CC2CCC1CC2'), [6, 6, 6]);
});

test('a molecule in separate pieces is handled piece by piece', () => {
  // Bridges are found per piece: a walk that starts in one must not call the
  // first bond of the next a ring bond.
  assert.deepEqual(perceiveRings(parseSmiles('CCO.CCO')), []);
  assert.deepEqual(perceiveRings(parseSmiles('c1ccccc1.CCO')).map((r) => r.atoms.length), [6]);
  assert.deepEqual(perceiveRings(parseSmiles('c1ccccc1.C1CC1')).map((r) => r.atoms.length).sort((a, b) => a - b), [3, 6]);
});

/**
 * A chain has nothing to untangle. These do: each move tried on a branch was measured against every
 * atom there is, so 800 atoms of peptide took 18 s and 1,600 of polystyrene 15 s.
 */
test('a long molecule with clashes to resolve is laid out in reasonable time', () => {
  for (const smiles of ['N[C@@H](CC(C)C)C(=O)'.repeat(50) + 'O', 'CC(c1ccccc1)'.repeat(100)]) {
    const started = Date.now();
    layout2D(parseSmiles(smiles), L);
    assert.ok(Date.now() - started < 15_000, `${smiles.slice(0, 20)}... took ${Date.now() - started} ms`);
  }
});

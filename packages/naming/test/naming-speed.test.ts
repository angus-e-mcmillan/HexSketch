/**
 * Names that used to take from seconds to hours. The limit on size stops naming at 300 atoms, but
 * well inside it a chain of 290 carbons took 39 s, and polyethylene glycol doubled with every unit:
 * 24 units took 2.5 s, so 36, which is a reagent sold for linkers, would have taken hours. The name
 * is worked out on the thread that draws, so the window froze for as long as it took.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSmiles } from '@hexsketch/core';
import { nameMolecule } from '../src/index.ts';

/** Generous, for a slow machine: each of these is well under a second on an ordinary one. */
const LIMIT = 15_000;

const named = (smiles: string): string => {
  const started = performance.now();
  const { name, reason } = nameMolecule(parseSmiles(smiles));
  const took = performance.now() - started;
  assert.ok(took < LIMIT, `${smiles.slice(0, 20)}... took ${Math.round(took)} ms`);
  assert.ok(name, reason);
  return name;
};

test('a PEG linker is named, however long', () => {
  assert.equal(named('CCO'.repeat(4)), '2-(2-(2-ethoxyethoxy)ethoxy)ethan-1-ol');
  // One "ethoxy" for each unit but the last, which is the ethanol.
  const long = named('CCO'.repeat(90));
  assert.equal(long.match(/ethoxy/g)!.length, 89);
  assert.ok(long.endsWith('ethan-1-ol'));
});

test('a long chain and a much branched one are named', () => {
  assert.equal(named('C'.repeat(290)), 'nonacontadictane');
  assert.match(named('CC(C)(C)'.repeat(40)), /^2,2,4,4,6,6,/);
  assert.match(named('CC(C)=C'.repeat(30)), /^2,5,8,11,/);
});

test('a vinyl group with something on it keeps its name', () => {
  // The rule whose pattern did the doubling: it still has to say yes and no to the same names.
  assert.equal(named('OC(=O)c1ccc(cc1)C(Cl)=C'), '4-(1-chlorovinyl)benzoic acid');
  assert.equal(named('OC(=O)c1ccc(cc1)C(Cl)=C(Cl)Cl'), '4-(1,2,2-trichlorovinyl)benzoic acid');
});

test('the longest chain is given up only when it cannot be named', () => {
  // Chains are tried longest first, and a shorter one with more of the principal group still wins.
  assert.equal(named('CCCCCCC(CC(=O)O)C(=O)O'), '2-hexylsuccinic acid');
  assert.equal(named('CCCC(CC)CCCC'), '4-ethyloctane');
});

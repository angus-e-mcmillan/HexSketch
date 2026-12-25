/**
 * CIP descriptors checked against OPSIN as an independent oracle: OPSIN turns
 * a stereo name into SMILES using its own CIP implementation, and our engine
 * must read back the same descriptors from that SMILES.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ezLabel, parseSmiles, rsLabel, type Molecule } from '@hexsketch/core';
import { opsinAvailable, opsinToSmiles } from '../src/opsin.ts';

const CASES: [string, string[]][] = [
  ['(S)-2-aminopropanoic acid', ['S']],
  ['(R)-2-aminopropanoic acid', ['R']],
  ['(R)-butan-2-ol', ['R']],
  ['(S)-2-chlorobutane', ['S']],
  ['(R)-2,3-dihydroxypropanal', ['R']],
  ['(2S,3R)-2-amino-3-hydroxybutanoic acid', ['R', 'S']],
  ['(R)-1-phenylethan-1-amine', ['R']],
  ['(S)-bromo(chloro)fluoromethane', ['S']],
  ['(R)-3-methylhexane', ['R']],
  ['(S)-2-methylbutan-1-ol', ['S']],
  ['(R)-1-methyl-4-(prop-1-en-2-yl)cyclohex-1-ene', ['R']],
  ['(S)-2-hydroxypropanoic acid', ['S']],
  ['(E)-but-2-ene', ['E']],
  ['(Z)-but-2-ene', ['Z']],
  ['(E)-but-2-enoic acid', ['E']],
  ['(Z)-2-chlorobut-2-ene', ['Z']],
  ['(E)-3-methylpent-2-ene', ['E']],
  ['(2E,4Z)-hexa-2,4-diene', ['E', 'Z']],
];

function labels(mol: Molecule): string[] {
  const out: string[] = [];
  for (const a of mol.atoms()) { const l = rsLabel(mol, a.id); if (l) out.push(l); }
  for (const b of mol.bonds()) { const l = ezLabel(mol, b.id); if (l) out.push(l); }
  return out.sort();
}

test('CIP descriptors agree with OPSIN', { skip: !opsinAvailable() && 'OPSIN/Java not available' }, () => {
  const smiles = opsinToSmiles(CASES.map(([n]) => n));
  const failures: string[] = [];
  CASES.forEach(([name, want], i) => {
    const smi = smiles[i];
    if (!smi) { failures.push(`${name}: OPSIN could not parse`); return; }
    const got = labels(parseSmiles(smi));
    if (got.join() !== [...want].sort().join()) failures.push(`${name} -> ${smi}: got [${got}]`);
  });
  assert.deepEqual(failures, []);
});

test('configurations are named from the structure itself, or the name is refused', async () => {
  const { nameMolecule } = await import('../src/index.ts');
  const { parseSmiles: read } = await import('@hexsketch/core');
  const named = (s: string) => nameMolecule(read(s)).name;
  assert.equal(named('C[C@@H]1CC[C@H](CC1)O'), '(1r,4r)-4-methylcyclohexan-1-ol');
  assert.equal(named('C[C@H]1CC[C@H](CC1)O'), '(1s,4s)-4-methylcyclohexan-1-ol');
  // An oxime is not the aldehyde it is named on: CH2OH outranks CH=NOH, but not CH=O.
  assert.equal(named('[C@@H](CC)(C=NO)CO'), '(R)-2-(hydroxymethyl)butanal oxime');
  // A lone descriptor in front of an oxime or a guanidine would be read as of its C=N.
  assert.match(named('CC(/F)=C(\\CCC)C=NO')!, /^\(2Z\)-2-/);
  assert.match(named('C(C)/C=C/NC(N)=N')!, /^1-\(\(E\)-but-1-en-1-yl\)guanidine$/);
  assert.equal(named('CC(C=NO)B(O)O'), '(1-(hydroxyimino)propan-2-yl)boronic acid');
  // Half ionised is not ionised.
  assert.equal(named('N[C@@H](CC(=O)[O-])C(=O)[O-]'), '(S)-2-aminosuccinate');
  assert.equal(named('N[C@@H](CC(=O)O)C(=O)[O-]'), '(S)-2-amino-4-hydroxy-4-oxobutanoate');
  // A mark on an atom that is no centre is nothing to refuse.
  assert.ok(named('C[C@@H](C)[C@H](S)C(C)C'));
});

test('a charge on a ring of an assembly is in its name as a substituent too', async () => {
  const { nameMolecule } = await import('../src/index.ts');
  const named = (s: string) => nameMolecule(parseSmiles(s)).name;
  assert.equal(named('OB(O)c1cccc(n1)-[n+]1ccccc1'), "([1,2'-bipyridin]-1-ium-6'-yl)boronic acid");
  assert.equal(named('OB(O)c1cccc(n1)-c1cccc[n+]1C'), "(1'-methyl-[2,2'-bipyridin]-1'-ium-6-yl)boronic acid");
});

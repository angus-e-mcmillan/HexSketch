/**
 * Two groups on one molecule. Each group alone was named rightly; it was the second that went wrong,
 * because a name was built from the first group's kind and given to both: an amide beside an amidine
 * became a diamide. So every group is paired with every other, and each name read back by OPSIN.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSmiles, sameStructure } from '@hexsketch/core';
import { nameMolecule } from '../src/index.ts';
import { opsinAvailable, opsinToSmiles } from '../src/opsin.ts';

const name = (smiles: string) => nameMolecule(parseSmiles(smiles)).name;

test('names that were another molecule', () => {
  const cases: [string, string][] = [
    // A triple bond to carbon is not a cyanate.
    ['C#COc1ccccc1', '(ethynyloxy)benzene'],
    ['CC#CSC', '1-(methylthio)prop-1-yne'],
    ['N#COc1ccccc1', 'cyanatobenzene'],
    ['CSC#N', 'thiocyanatomethane'],
    // A hydrazide is not an amide.
    ['C=CC(=O)NN', 'prop-2-enehydrazide'],
    ['NNC(=O)CCC(=O)NN', 'butanedihydrazide'],
    ["NNC(=O)CC(C)C(=O)NNC", "N'1,2-dimethylbutanedihydrazide"],
    // Hydrogen on phosphorus is not an ester's oxygen.
    ['COP(=O)OC', 'dimethyl phosphonate'],
    ['CP(=O)OC', 'methyl methylphosphinate'],
    ['COPOC', 'dimethyl phosphonite'],
    ['CCOP(OCC)OCC', 'triethyl phosphite'],
    // Groups of one kind but not one suffix.
    ['NC(=O)CC(N)=S', '3-amino-3-thioxopropanamide'],
    // A disulfide's groups, the second first in the alphabet.
    ['CCCSSCC', '1-ethyl-2-propyldisulfane'],
    // Sulfur esters.
    ['NCC(=O)OC', 'methyl glycinate'],
    ['NCC(=O)SC', 'S-methyl 2-aminoethanethioate'],
    ['CSC(=O)CC(=O)SC', 'S,S-dimethyl propanebis(thioate)'],
    ['CC(=O)SCCCSC(C)=O', 'S-(3-(acetylthio)propyl) ethanethioate'],
    ['COS(=O)(=O)c1ccc(cc1)S(=O)(=O)OC', 'dimethyl benzene-1,4-disulfonate'],
    ['COC(=O)c1ccc(cc1)C(=O)OC', 'dimethyl terephthalate'],
    // Which nitrogen.
    ['NC(CC)(NC)CC(N)N', 'N3-methylpentane-1,1,3,3-tetraamine'],
    ['CNC(=O)CC(C(N)=O)CC(N)=O', 'N1-methylpropane-1,2,3-tricarboxamide'],
    // Rows of rings.
    ['c1ccc(cc1)'.repeat(3), "1,1':4',1''-terphenyl"],
    ['c1ccc(cc1)'.repeat(4), "4-phenyl-1,1':4',1''-terphenyl"],
  ];
  assert.deepEqual(cases.map(([s]) => name(s)), cases.map(([, n]) => n));
});

test('a long row of rings is named in a moment', () => {
  const started = Date.now();
  assert.ok(name('c1ccc(cc1)'.repeat(20)));
  assert.ok(Date.now() - started < 15_000, `took ${Date.now() - started} ms`);
});

test('every pair of groups reads back as the molecule it was', { skip: !opsinAvailable() && 'needs Java and tools/opsin' }, () => {
  const groups = ['C(=O)O', 'C(=O)OC', 'C(=O)SC', 'C(=S)OC', 'C(=S)SC', 'C(=O)N', 'C(=O)NC', 'C(=S)N', 'C(=N)N', 'C(=O)NN', 'C(=O)NNC', 'C(=O)NO', 'C(=O)Cl', 'C#N', 'C=O', 'C(C)=O', 'C=NO',
    'O', 'OC', 'OC(C)=O', 'OC#C', 'S', 'SC', 'SC(C)=O', 'SC#N', 'SC#C', 'SSC', 'S(C)(=O)=O', 'S(=O)(=O)O', 'S(=O)(=O)OC', 'S(=O)(=O)N', 'S(=O)O', 'N', 'NC', 'NC(C)=O', 'NC(N)=O', 'NC(=O)OC',
    'NC(N)=S', 'N=[N+]=[N-]', 'N=C=O', '[N+](=O)[O-]', 'P(=O)(OC)OC', 'P(=O)OC', 'OP(=O)OC', 'B(O)O', 'F', 'C=C', 'C#C', 'c1ccccc1'];
  const built = groups.flatMap((a) => groups.flatMap((b) => [`C(${a})C(C)${b}`, `c1cc(${a})ccc1${b}`]))
    .map((smiles) => ({ smiles, name: name(smiles) })).filter((x) => x.name);
  assert.ok(built.length > groups.length ** 2 * 1.9, `only ${built.length} were named`);
  const back = opsinToSmiles(built.map((x) => x.name!));
  const wrong = built.filter((x, i) => !back[i] || !sameStructure(parseSmiles(x.smiles), parseSmiles(back[i]!)));
  assert.deepEqual(wrong, []);
});

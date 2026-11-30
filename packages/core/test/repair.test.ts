/**
 * The repair pass exists because of what models actually write, so the cases here are taken from
 * the benchmark: every one of them is a string a model sent to the editor and had refused.
 *
 * The second test is the one that matters most. A repair that touched a valid SMILES would change
 * a structure the writer got right, so a string that parses must come back untouched, always.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseSmiles, repairSmiles } from '../src/index.ts';

test('the notation slips models make are repaired', () => {
  const cases: [string, string][] = [
    ['CC(C)(C)OC(=O)N1CCc2ccccc21.H+', 'a proton written as a formula'],
    ['C[S+](Cl)C.CO.CO2.Cl-', 'carbon dioxide and chloride written as formulas'],
    ['CN(C)C=O.P(=O)Cl3', 'a count after an element'],
    ['CC(C)(C)OC(=O:12)N1CCc2ccccc12.[H+:1]', 'a map number outside its brackets'],
    ['[O:7]=[C:8]Hc3ccc4OCOc4c3', 'a hydrogen count after the brackets'],
    ['[H2N:1]CC', 'the pieces of a bracket atom out of order'],
    ['CCCCCCCC[C@H]1C[C@H]1COS+(C)C', 'a charge with no brackets'],
    ['CCOC(=O)CC1=CC(OC)=C(C=O)C(OC)=C1.HN(C)C', 'an explicit hydrogen outside brackets'],
    ['COC(=O)[C@H](N=Cc3ccc4OCOc4c3)CC1=CNC2=CC=CC=C12.H2O', 'water written as a formula'],
  ];
  for (const [text, what] of cases) {
    const fixed = repairSmiles(text);
    assert.ok(fixed, `${what}: "${text}" was not repaired`);
    assert.doesNotThrow(() => parseSmiles(fixed.smiles), `${what}: the repair of "${text}" still does not parse`);
    assert.ok(fixed.why.length, `${what}: the repair said nothing about what it assumed`);
  }
});

test('a SMILES that parses is never touched', () => {
  const valid = [
    'c1ccccc1', 'CCO', '[NH4+].[Cl-]', 'C[S+](C)C', '[C@@H]1(O)CC1', 'N[C@@H](C)C(=O)O',
    'c1cc[nH]c1', '[CH3:1][Br:2]', 'O=C(O)c1ccccc1', 'CC(=O)Oc1ccccc1C(=O)O',
    'ClC(Cl)(Cl)Cl', 'C1CC2CCC1CC2', 'O=[N+]([O-])c1ccccc1', 'F/C=C/F',
  ];
  for (const s of valid) assert.equal(repairSmiles(s), null, `"${s}" is valid and should have been left alone`);
});

test('a string nothing here can fix is left for the ordinary error', () => {
  for (const s of ['not a structure at all', 'C1CC', '[[[']) {
    const fixed = repairSmiles(s);
    if (fixed) assert.doesNotThrow(() => parseSmiles(fixed.smiles), `"${s}" was "repaired" into something that does not parse`);
  }
});

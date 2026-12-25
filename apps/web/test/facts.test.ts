import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSmiles } from '@hexsketch/core';
import { brief, factsOf, subscripted } from '../src/facts.ts';

const of = (smiles: string) => Object.fromEntries(factsOf(parseSmiles(smiles), null).map((f) => [f.label, f.text]));

test('the status bar says formula and weight', () => {
  assert.equal(brief(parseSmiles('CC(=O)Oc1ccccc1C(=O)O')), 'C₉H₈O₄ · 180.16');
  assert.equal(subscripted('C2[13C]H12'), 'C₂[13C]H₁₂');
});

test('masses agree with published ones', () => {
  // Caffeine: exact mass 194.0804, [M+H]+ 195.0877, [M+Na]+ 217.0696 (MassBank).
  const f = of('CN1C=NC2=C1C(=O)N(C)C(=O)N2C');
  assert.deepEqual([f['Exact mass'], f['[M+H]⁺'], f['[M+Na]⁺']], ['194.0804', '195.0877', '217.0696']);
});

test('an ion is given its m/z, a salt no adducts', () => {
  assert.equal(of('C[N+](C)(C)C')['m/z'], '74.0964');
  const salt = of('[Na+].CC(=O)[O-]');
  assert.ok(!('[M+H]⁺' in salt) && !('m/z' in salt));
});

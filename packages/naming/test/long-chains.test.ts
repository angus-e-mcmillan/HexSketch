/**
 * Chains of a hundred carbons and more. The tens table stopped at ninety-nine,
 * so from a hundred up the name came out as "undefinedane" -- a wrong answer
 * given to a chemist as though it were right, for every chain between 100 and
 * the 300 atoms at which naming politely stops. IUPAC P-14.2 continues with
 * hecta, dicta ... nonacta, then kilia ... nonalia.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSmiles } from '@hexsketch/core';
import { nameMolecule } from '../src/index.ts';
import { alkaneStem } from '../src/vocab.ts';

const alkane = (n: number) => `${alkaneStem(n)}ane`;

test('the alkane names below a hundred are unchanged', () => {
  for (const [n, name] of [[1, 'methane'], [6, 'hexane'], [10, 'decane'], [11, 'undecane'],
    [12, 'dodecane'], [20, 'icosane'], [21, 'henicosane'], [22, 'docosane'], [23, 'tricosane'],
    [30, 'triacontane'], [31, 'hentriacontane'], [99, 'nonanonacontane']] as [number, string][]) {
    assert.equal(alkane(n), name, `${n} carbons`);
  }
});

test('a hundred and up are named, not "undefinedane"', () => {
  for (const [n, name] of [[100, 'hectane'], [101, 'henhectane'], [102, 'dohectane'],
    [110, 'decahectane'], [111, 'undecahectane'], [120, 'icosahectane'], [121, 'henicosahectane'],
    [132, 'dotriacontahectane'], [160, 'hexacontahectane'], [199, 'nonanonacontahectane'],
    [200, 'dictane'], [201, 'hendictane'], [250, 'pentacontadictane'], [300, 'trictane'],
    [999, 'nonanonacontanonactane'], [1000, 'kiliane']] as [number, string][]) {
    assert.equal(alkane(n), name, `${n} carbons`);
  }
});

test('no name ever contains the word "undefined"', () => {
  for (let n = 1; n <= 9999; n++) assert.ok(!alkane(n).includes('undefined'), `${n} carbons: ${alkane(n)}`);
});

test('past what IUPAC defines it says so instead of inventing a name', () => {
  assert.throws(() => alkaneStem(10_000), /9999/);
});

test('a real chain of a hundred carbons is named', () => {
  assert.equal(nameMolecule(parseSmiles('C'.repeat(100))).name, 'hectane');
  assert.equal(nameMolecule(parseSmiles('C'.repeat(160))).name, 'hexacontahectane');
});

test('over three hundred atoms it still declines, rather than guessing', () => {
  const big = nameMolecule(parseSmiles('C'.repeat(320)));
  assert.equal(big.name, null);
  assert.match(String(big.reason), /too large to name/);
});

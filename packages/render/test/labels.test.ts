/** Nicknames attached from the right read outward, and an abbreviation is never spelt backwards (issue #38). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_STYLE, Molecule } from '@hexsketch/core';
import { layoutLabel } from '../src/labels.ts';

/** The label text drawn for `label` on an atom whose one bond leaves to the right (so it reads from the right). */
function fromRight(label: string): string {
  const m = new Molecule();
  const a = m.addAtom({ element: 'C', x: 0, y: 0 });
  const b = m.addAtom({ element: 'C', x: 20, y: 0 });
  m.addBond({ begin: a.id, end: b.id, order: 1 });
  m.atom(a.id).label = label;
  return layoutLabel(m, a.id, DEFAULT_STYLE).runs.map((r) => r.text).join('');
}

test('nicknames reverse by symbol and abbreviation, keeping each whole', () => {
  for (const [label, drawn] of [
    ['OSEM', 'SEMO'], ['SEM', 'SEM'], ['OMEM', 'MEMO'], ['OBOM', 'BOMO'], ['NHBoc', 'BocHN'], ['OtBu', 'tBuO'],
    ['CO2Me', 'MeO2C'], ['CO2tBu', 'tBuO2C'], ['OTBS', 'TBSO'], ['OPMB', 'PMBO'], ['NHTs', 'TsHN'], ['COOH', 'HOOC'],
    ['OTf', 'TfO'], ['CF3', 'F3C'],
  ] as const) assert.equal(fromRight(label), drawn, label);
});

test('an abbreviation HexSketch does not know is kept as written', () => {
  assert.equal(fromRight('XYZ'), 'XYZ');
  assert.equal(fromRight('OXYZ'), 'XYZO');
});

test('a caption keeps its Greek, arrows and quotes in the PDF', async () => {
  const { toPdf } = await import('../src/pdf.ts');
  const { DEFAULT_STYLE, Molecule, newObjectId, setCaptionRuns } = await import('@hexsketch/core');
  const { depict } = await import('../src/layout.ts');
  const caption = { kind: 'text' as const, id: newObjectId(), x: 0, y: 0, text: '', align: 'left' as const, color: null };
  setCaptionRuns(caption, [{ text: '\u0394, \u03b1\u2192\u03b2, \u201cok\u201d, 25 \u00b0C \u2014 1 \u2264 2' }]);
  const pdf = new TextDecoder('latin1').decode(toPdf(depict(new Molecule(), DEFAULT_STYLE, [caption])));
  const said = [...pdf.matchAll(/BT \/(F\d+)[^(]*\((.*?)\) Tj ET/g)].map((m) => `${m[1]}:${m[2]}`);
  // Greek and arrows in Symbol (D is its delta, a its alpha, \256 its right arrow); the rest in the caption font.
  assert.deepEqual(said, ['F13:D', 'F1:, ', 'F13:a\\256b', 'F1:, \\223ok\\224, 25 \\260C \\227 1 ', 'F13:\\243', 'F1: 2']);
  assert.ok(pdf.includes('/BaseFont /Symbol'), 'the Symbol font is declared');
  assert.ok(!/\/BaseFont \/Symbol \/Encoding/.test(pdf), 'Symbol keeps its own encoding');
  assert.ok(!said.some((x) => x.includes('?')), said.join(' '));
});

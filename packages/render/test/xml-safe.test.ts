/**
 * An exported picture opens in other programs.
 *
 * SVG is XML, so a caption carrying a control character made a file no viewer
 * would open. Those characters arrive pasted, or read out of a damaged file,
 * and cannot be seen on screen.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { readMolfile, DEFAULT_STYLE, layout2D } from '@hexsketch/core';
import { depict, toSvg } from '@hexsketch/render';

const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

const benzene = () => {
  const mol = readMolfile(`benzene
  HexSketch

  2  1  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0
    1.5000    0.0000    0.0000 O   0  0
  1  2  1  0
M  END
`, 30);
  layout2D(mol, DEFAULT_STYLE.bondLength);
  return mol;
};

const captioned = (text: string) =>
  String(toSvg(depict(benzene(), DEFAULT_STYLE, [{ kind: 'caption', id: 'c1', x: 0, y: -40, text, size: 12, color: '#000' }] as never), { padding: 6 }));

test('an exported SVG never carries a character XML forbids', () => {
  let ctl = '';
  for (let c = 0; c < 0x20; c++) ctl += String.fromCharCode(c);
  const svg = captioned(`step 1${ctl}done`);
  assert.ok(!FORBIDDEN.test(svg), 'the picture would not open anywhere');
  assert.ok(svg.includes('step 1') && svg.includes('done'));
});

test('half a surrogate pair does not reach the file either', () => {
  const svg = captioned('a\uD800b\uDC00c');
  assert.ok(!/[\uD800-\uDFFF]/.test(svg), 'a lone surrogate is not valid UTF-8, let alone XML');
});

test('the characters that mark up XML are still escaped', () => {
  const svg = captioned('Tris & HCl <hot> "aq"');
  assert.ok(svg.includes('&amp;') && svg.includes('&lt;'), svg.slice(0, 200));
  assert.ok(!/<hot>/.test(svg), 'a caption must not become an element');
});

test('accents, symbols and whole astral characters are kept', () => {
  const svg = captioned('80 °C → β-lactam \u{1F9EA}');
  for (const bit of ['80 °C', 'β-lactam', '\u{1F9EA}']) assert.ok(svg.includes(bit), bit);
});

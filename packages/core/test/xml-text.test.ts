/**
 * What goes into an XML file, and what cannot.
 *
 * XML 1.0 carries only tab, newline and carriage return out of the control
 * characters. The other twenty-eight made a file no XML parser would read:
 * an exported SVG that would not open, and worse, a saved CDXML that
 * HexSketch's own lenient reader took back quite happily while ChemDraw and
 * everything else refused it. The drawing opened here and nowhere else.
 *
 * These characters cannot be seen on screen, so removing them loses nothing
 * the chemist put there. They arrive pasted, or read out of a damaged file.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { xmlText, writeCdxml, readMolfile, DEFAULT_STYLE, layout2D } from '@hexsketch/core';

/** Everything XML 1.0 forbids below a space. */
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

test('every control character XML forbids is taken out', () => {
  for (let c = 0; c < 0x20; c++) {
    const ch = String.fromCharCode(c);
    const out = xmlText(`a${ch}b`);
    if (c === 9 || c === 10 || c === 13) assert.equal(out, `a${ch}b`, `0x${c.toString(16)} is allowed and must stay`);
    else assert.equal(out, 'ab', `0x${c.toString(16)} should have gone`);
  }
});

test('ordinary text, accents and symbols are untouched', () => {
  const text = 'Heat to 80 °C → β-lactam, 95% yield; "Tris & HCl" <done>';
  assert.equal(xmlText(text), text);
});

test('a character outside the basic plane survives whole', () => {
  // A surrogate pair is one character in two halves: keeping only one half
  // would be as broken as the control characters.
  assert.equal(xmlText('a\u{1F9EA}b'), 'a\u{1F9EA}b');
});

test('half a surrogate pair on its own is taken out', () => {
  assert.equal(xmlText('a\uD800b'), 'ab', 'a high surrogate with no low one');
  assert.equal(xmlText('a\uDC00b'), 'ab', 'a low surrogate with no high one');
  assert.equal(xmlText('\uD800'), '');
});

test('a caption full of control characters still saves as readable CDXML', () => {
  let ctl = '';
  for (let c = 0; c < 0x20; c++) ctl += String.fromCharCode(c);
  const mol = readMolfile(`benzene
  HexSketch

  2  1  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0
    1.5000    0.0000    0.0000 O   0  0
  1  2  1  0
M  END
`, 30);
  layout2D(mol, DEFAULT_STYLE.bondLength);
  const xml = writeCdxml(mol, DEFAULT_STYLE, [{ kind: 'caption', id: 'c1', x: 0, y: -40, text: `step 1${ctl}done`, size: 12, color: '#000' }] as never, {});
  assert.ok(!FORBIDDEN.test(xml), 'the saved file still holds a character XML cannot carry');
  assert.ok(xml.includes('step 1') && xml.includes('done'), 'the words the chemist typed are still there');
});

/**
 * A molfile that is damaged is refused, not half-read.
 *
 * The counts line says how many atoms and how many bonds follow. The atom
 * lines were always held to that: a missing one is an error. The bond lines
 * were not -- they were taken as written, and a missing line read as a bond
 * from atom 0 to atom 0, which is dropped later for naming no atom.
 *
 * So a file cut short after its atoms came back as benzene's six carbons with
 * nothing joining them, and one cut among its bonds came back as half a ring.
 * Both are a different molecule, and nothing said so: the file would be opened,
 * taken as the document, and saved back over the original.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { readMolfile } from '@hexsketch/core';

const benzene = `benzene
  HexSketch

  6  6  0  0  0  0  0  0  0  0999 V2000
    0.0000    1.4000    0.0000 C   0  0
    1.2124    0.7000    0.0000 C   0  0
    1.2124   -0.7000    0.0000 C   0  0
    0.0000   -1.4000    0.0000 C   0  0
   -1.2124   -0.7000    0.0000 C   0  0
   -1.2124    0.7000    0.0000 C   0  0
  1  2  2  0
  2  3  1  0
  3  4  2  0
  4  5  1  0
  5  6  2  0
  6  1  1  0
M  END
`;
const lines = benzene.split('\n');

test('a whole molfile still reads', () => {
  const mol = readMolfile(benzene, 30);
  assert.equal(mol.atomCount, 6);
  assert.equal(mol.bondCount, 6);
});

test('a file cut short after its atoms is refused, not read as loose atoms', () => {
  // Six carbons with nothing joining them is not benzene.
  assert.throws(() => readMolfile(lines.slice(0, 10).join('\n'), 30), /bond line 1 is damaged or missing/);
});

test('a file cut short among its bonds is refused, not read as half a ring', () => {
  assert.throws(() => readMolfile(lines.slice(0, 13).join('\n'), 30), /bond line 4 is damaged or missing/);
});

test('a bond naming an atom the file does not have is refused', () => {
  const wrong = benzene.replace('  6  1  1  0', '  6  9  1  0');
  assert.throws(() => readMolfile(wrong, 30), /bond line 6 is damaged or missing/);
});

test('a file whose data is all there but has no M  END still reads', () => {
  // Nothing is missing from this one, so refusing it would be wrong.
  const mol = readMolfile(lines.slice(0, 16).join('\n'), 30);
  assert.equal(mol.atomCount, 6);
  assert.equal(mol.bondCount, 6);
});

test('a loosely written molfile, fields separated by spaces, still reads', () => {
  // Some programs do not keep to the fixed columns. Those files are whole,
  // and the bond lines must fall back the same way the atom lines do.
  const loose = `ethanol
  written loosely

  3  2  0  0  0  0  0  0  0  0999 V2000
0.0 0.0 0.0 C 0 0
1.5 0.0 0.0 C 0 0
2.2 1.2 0.0 O 0 0
1 2 1 0
2 3 1 0
M  END
`;
  const mol = readMolfile(loose, 30);
  assert.equal(mol.atomCount, 3);
  assert.equal(mol.bondCount, 2);
});

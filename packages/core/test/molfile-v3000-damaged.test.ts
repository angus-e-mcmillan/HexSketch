/**
 * A V3000 molfile that is damaged is refused, not half-read.
 *
 * V3000 has no fixed columns and no count of lines to read: it is blocks of
 * "M  V30" lines, and a file cut short simply stops, with no END BOND and
 * nothing to mark that anything is missing. So it came back as whatever had
 * been read by the time the file ran out -- benzene's six carbons with
 * nothing joining them, or two thirds of a ring, read without a word said.
 *
 * The COUNTS line is what the file promises, and is now what it is held to.
 * Separately, a bond naming an atom the ATOM block never listed used to be
 * kept as a bond from atom 0 and dropped later, quietly losing a bond.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { readMolfile } from '@hexsketch/core';

const benzene = `benzene
  HexSketch

  0  0  0  0  0  0  0  0  0  0999 V3000
M  V30 BEGIN CTAB
M  V30 COUNTS 6 6 0 0 0
M  V30 BEGIN ATOM
M  V30 1 C 0.0 1.4 0.0 0
M  V30 2 C 1.2 0.7 0.0 0
M  V30 3 C 1.2 -0.7 0.0 0
M  V30 4 C 0.0 -1.4 0.0 0
M  V30 5 C -1.2 -0.7 0.0 0
M  V30 6 C -1.2 0.7 0.0 0
M  V30 END ATOM
M  V30 BEGIN BOND
M  V30 1 2 1 2
M  V30 2 1 2 3
M  V30 3 2 3 4
M  V30 4 1 4 5
M  V30 5 2 5 6
M  V30 6 1 6 1
M  V30 END BOND
M  V30 END CTAB
M  END
`;
const lines = benzene.split('\n');

test('a whole V3000 file still reads', () => {
  const mol = readMolfile(benzene, 30);
  assert.equal(mol.atomCount, 6);
  assert.equal(mol.bondCount, 6);
});

test('a V3000 file cut short after its atoms is refused', () => {
  // Six carbons with nothing joining them is not benzene.
  assert.throws(() => readMolfile(lines.slice(0, 13).join('\n') + '\n', 30), /promises 6 bonds and holds 0/);
});

test('a V3000 file cut short among its bonds is refused', () => {
  assert.throws(() => readMolfile(lines.slice(0, 17).join('\n') + '\n', 30), /promises 6 bonds and holds 2/);
});

test('a V3000 file cut short among its atoms is refused', () => {
  assert.throws(() => readMolfile(lines.slice(0, 10).join('\n') + '\n', 30), /promises 6 atoms and holds 3/);
});

test('a V3000 bond naming an atom the file does not list is refused', () => {
  const wrong = benzene.replace('M  V30 6 1 6 1\n', 'M  V30 6 1 6 99\n');
  assert.throws(() => readMolfile(wrong, 30), /joins an atom that is not in the file/);
});

test('a V3000 file with no COUNTS line is still read', () => {
  // Not every writer puts one. Without it there is nothing to check against,
  // and refusing the file outright would lose drawings that are whole.
  const mol = readMolfile(benzene.replace('M  V30 COUNTS 6 6 0 0 0\n', ''), 30);
  assert.equal(mol.atomCount, 6);
  assert.equal(mol.bondCount, 6);
});

test('atoms numbered out of order still join the right atoms', () => {
  // V3000 atom numbers are names, not positions, and need not start at 1.
  const odd = `two carbons
  HexSketch

  0  0  0  0  0  0  0  0  0  0999 V3000
M  V30 BEGIN CTAB
M  V30 COUNTS 2 1 0 0 0
M  V30 BEGIN ATOM
M  V30 7 C 0.0 0.0 0.0 0
M  V30 3 O 1.5 0.0 0.0 0
M  V30 END ATOM
M  V30 BEGIN BOND
M  V30 1 1 7 3
M  V30 END BOND
M  V30 END CTAB
M  END
`;
  const mol = readMolfile(odd, 30);
  assert.equal(mol.atomCount, 2);
  assert.equal(mol.bondCount, 1);
});

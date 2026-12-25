/**
 * How far back the drawing can be taken, and what that costs to keep.
 *
 * Every undo step is a copy of the whole drawing, so an untrimmed stack holds
 * the drawing once per step. The limit was applied when an edit was recorded
 * and nowhere else -- which left out dragging, the commonest action in a
 * structure editor, and opening a file. Two thousand drags of a 120-atom
 * structure cost 115 MB of heap and would have gone on climbing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { EditorDocument } from '../src/document.ts';
import { readMolfile, DEFAULT_STYLE, layout2D } from '@hexsketch/core';

const LIMIT = 500;

function chain(n: number) {
  const L = ['chain', '  HexSketch', '', `${String(n).padStart(3)}${String(n - 1).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`];
  for (let i = 0; i < n; i++) L.push(`${(i * 0.75).toFixed(4).padStart(10)}${(i % 2 ? 0.5 : 0).toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)} C   0  0`);
  for (let i = 0; i < n - 1; i++) L.push(`${String(i + 1).padStart(3)}${String(i + 2).padStart(3)}  1  0`);
  L.push('M  END');
  const mol = readMolfile(L.join('\n'), 30);
  layout2D(mol, DEFAULT_STYLE.bondLength);
  return mol;
}

/** Undo as far as it will go, and say how many steps that was. */
function stepsBack(doc: EditorDocument): number {
  let n = 0;
  while (doc.canUndo && n <= LIMIT * 3) { doc.undo(); n++; }
  return n;
}

const drag = (doc: EditorDocument) => { doc.beginLive(); [...doc.mol.atoms()][0]!.x += 0.01; doc.endLive(); };

test('dragging keeps no more steps than the limit', () => {
  const doc = new EditorDocument(chain(12), DEFAULT_STYLE);
  for (let i = 0; i < LIMIT * 3; i++) drag(doc);
  assert.equal(stepsBack(doc), LIMIT);
});

test('opening a file keeps no more steps than the limit', () => {
  const doc = new EditorDocument(chain(12), DEFAULT_STYLE);
  for (let i = 0; i < LIMIT * 3; i++) doc.replace(chain(12), [], []);
  assert.equal(stepsBack(doc), LIMIT);
});

test('editing keeps no more steps than the limit, as it always did', () => {
  const doc = new EditorDocument(chain(12), DEFAULT_STYLE);
  for (let i = 0; i < LIMIT * 3; i++) doc.edit((mol) => { [...mol.atoms()][0]!.x += 0.01; });
  assert.equal(stepsBack(doc), LIMIT);
});

test('redoing over and over keeps no more steps than the limit', () => {
  const doc = new EditorDocument(chain(12), DEFAULT_STYLE);
  for (let i = 0; i < LIMIT + 50; i++) drag(doc);
  for (let i = 0; i < 200; i++) doc.undo();
  for (let i = 0; i < 200; i++) doc.redo();
  assert.ok(stepsBack(doc) <= LIMIT, 'the stack grew past the limit through redo');
});

test('a drag still reads as a change once the stack is full', () => {
  // The unsaved-changes mark and the copy fingerprint both watch this. If
  // trimming the oldest step held the number still, a drawing with work in it
  // would have looked saved, and closing it would not have asked.
  const doc = new EditorDocument(chain(12), DEFAULT_STYLE);
  for (let i = 0; i < LIMIT + 100; i++) drag(doc);
  const before = doc.revision;
  drag(doc);
  assert.notEqual(doc.revision, before);
});

test('the steps kept are the most recent ones', () => {
  const doc = new EditorDocument(chain(12), DEFAULT_STYLE);
  const first = [...doc.mol.atoms()][0]!.x;
  for (let i = 0; i < LIMIT * 2; i++) drag(doc);
  stepsBack(doc);
  // Undone as far as it goes, the drawing is where it was LIMIT drags ago,
  // not where it started: the oldest steps are the ones that went.
  assert.ok([...doc.mol.atoms()][0]!.x > first, 'it went back further than the limit allows');
});

test('a state of the drawing keeps its number, and no two share one', () => {
  const doc = new EditorDocument();
  const add = () => doc.edit((mol) => { mol.addAtom({ element: 'C', x: mol.atomCount * 10, y: 0 }); });
  add(); add(); add();
  const saved = doc.revision;
  doc.undo();
  doc.redo();
  assert.equal(doc.revision, saved, 'back where it was saved');
  // Save, undo twice, draw one thing: a different drawing, which closing the window must ask about.
  doc.undo(); doc.undo();
  const seen = new Set([saved]);
  for (let i = 0; i < 6; i++) { add(); assert.ok(!seen.has(doc.revision)); seen.add(doc.revision); }
});

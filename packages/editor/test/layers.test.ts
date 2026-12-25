import test from 'node:test';
import assert from 'node:assert/strict';
import { layout2D, parseSmiles } from '@hexsketch/core';
import { Editor } from '../src/index.ts';

function drawn(smiles: string): Editor {
  const mol = parseSmiles(smiles);
  layout2D(mol, 14.4);
  const e = new Editor();
  e.insertLaidOut(mol, { x: 200, y: 200 });
  e.setTool({ kind: 'select', mode: 'marquee' });
  return e;
}

test('pointing and selecting leave the drawing itself alone', () => {
  const e = drawn('CCO');
  const before = e.layers();
  const { x, y } = [...e.doc.mol.atoms()][0]!;
  e.pointerMove({ x, y });
  e.selectAll();
  const after = e.layers();
  assert.equal(after.depiction, before.depiction, 'the same drawing, so the app need not draw it again');
  assert.notEqual(after.overlay, before.overlay);
});

test('a selection moves as it is dragged, and is one step to undo', () => {
  const e = drawn('CCO');
  e.selectAll();
  const first = () => [...e.doc.mol.atoms()][0]!;
  const from = { x: first().x, y: first().y }, before = e.doc.revision;
  const still = e.layers().depiction.bounds.x0;
  e.pointerDown(from);
  e.pointerMove({ x: from.x + 20, y: from.y });
  e.pointerMove({ x: from.x + 40, y: from.y });
  assert.ok(Math.abs(e.layers().depiction.bounds.x0 - still - 40) < 0.5, 'the drawing follows the pointer');
  assert.equal(e.doc.revision, before, 'nothing is done until it is let go');
  e.pointerUp({ x: from.x + 40, y: from.y });
  assert.notEqual(e.doc.revision, before);
  assert.ok(Math.abs(first().x - from.x - 40) < 1e-6);
  e.doc.undo();
  assert.ok(Math.abs(first().x - from.x) < 1e-6, 'one undo takes it all back');
  assert.equal(e.doc.revision, before);
});

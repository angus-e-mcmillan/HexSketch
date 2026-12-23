import test from 'node:test';
import assert from 'node:assert/strict';

import { Unsaved } from '../src/unsaved.ts';

/**
 * Whether the drawing in the window is what is on disk. Getting this wrong in
 * one direction is a nuisance -- a question nobody needed -- and in the other
 * it loses a chemist's work, so it errs towards asking.
 */

test('a drawing that has not been touched is not asked about', () => {
  let depth = 0;
  const unsaved = new Unsaved(() => depth);
  assert.equal(unsaved.changed, false);
});

test('an edit makes it changed, and saving makes it not', () => {
  let depth = 0;
  const unsaved = new Unsaved(() => depth);
  depth = 1;
  assert.equal(unsaved.changed, true);
  unsaved.saved();
  assert.equal(unsaved.changed, false);
  depth = 2;
  assert.equal(unsaved.changed, true);
});

test('a file opened into the window counts as what is on disk', () => {
  // Opening pushes an undo step of its own, so the count moves even though
  // nothing has been edited.
  let depth = 7;
  const unsaved = new Unsaved(() => depth);
  depth = 8;
  unsaved.saved();
  assert.equal(unsaved.changed, false);
});

test('undoing back to where it was saved still asks, which is the safe way round', () => {
  // The editor counts steps taken, not where in the history it stands, so an
  // undo does not put the count back. Asking once too often costs a click;
  // not asking costs the drawing.
  let depth = 4;
  const unsaved = new Unsaved(() => depth);
  unsaved.saved();
  depth = 5;
  depth = 6; // the undo is itself a step
  assert.equal(unsaved.changed, true);
});

test('it reads the editor each time rather than keeping a copy', () => {
  let depth = 0;
  let asked = 0;
  const unsaved = new Unsaved(() => { asked++; return depth; });
  const before = asked;
  depth = 3;
  assert.equal(unsaved.changed, true);
  assert.ok(asked > before, 'the editor is asked, not a stale number');
});

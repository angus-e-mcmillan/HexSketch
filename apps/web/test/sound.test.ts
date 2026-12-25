import test from 'node:test';
import assert from 'node:assert/strict';
import { SOUNDS, soundFor, type Tally } from '../src/sound.ts';

const t = (edits: number, atoms = 0, bonds = 0, labels = ''): Tally => ({ edits, atoms, bonds, objects: 0, labels });

test('each kind of change has its sound, and pointing at things has none', () => {
  assert.equal(soundFor(t(1, 2, 1), t(1, 2, 1)), null);
  assert.equal(soundFor(t(0), t(1, 2, 1)), 'bond');
  assert.equal(soundFor(t(1), t(2, 6, 6)), 'ring');
  assert.equal(soundFor(t(1, 2, 1, 'C,C'), t(2, 2, 1, 'C,O')), 'label');
  assert.equal(soundFor(t(1, 6, 6), t(2, 5, 4)), 'remove');
  assert.equal(soundFor(t(2, 6, 6), t(1)), 'undo');
  // Moving something is an edit, but not one to make a noise about.
  assert.equal(soundFor(t(2, 6, 6), t(3, 6, 6)), null);
});

test('the sounds stay quiet and short', () => {
  for (const [name, notes] of Object.entries(SOUNDS)) for (const n of notes) {
    assert.ok(n.gain <= 0.06, `${name} is loud`);
    assert.ok(n.at + n.ms <= (name === 'done' ? 450 : 160), `${name} is long`);
    assert.ok(n.from > 0 && n.to > 0, `${name}: an exponential ramp needs pitches above zero`);
  }
});

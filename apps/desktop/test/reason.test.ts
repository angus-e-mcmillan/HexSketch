/**
 * What a failure is called when it reaches the person.
 *
 * The chat showed "[object Object]" when a request to OpenRouter failed: the
 * code read `err.message` on something that was not an Error, and the page
 * printed the object's type instead of what went wrong. Behind it was a plain
 * sentence -- "Your OpenRouter credit has run out" -- that nobody ever saw.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { reasonOf } from '@hexsketch/web/reason';

test('an Error says what it says', () => {
  assert.equal(reasonOf(new Error('the disk is full')), 'the disk is full');
});

test('a string thrown on its own is the message', () => {
  assert.equal(reasonOf('not signed in'), 'not signed in');
});

test('an object with a message gives the message, not its type', () => {
  assert.equal(reasonOf({ message: 'Your OpenRouter credit has run out' }), 'Your OpenRouter credit has run out');
});

test('a message wrapped in error, as JSON APIs report one', () => {
  assert.equal(reasonOf({ error: { message: 'Insufficient credits', code: 402 } }), 'Insufficient credits');
  assert.equal(reasonOf({ error: 'rate limited' }), 'rate limited');
});

test('an object that names nothing is shown whole, not as "object"', () => {
  const said = reasonOf({ status: 500, body: 'upstream' });
  assert.ok(!said.includes('[object'), `still printed its type: ${said}`);
  assert.ok(said.includes('500') && said.includes('upstream'), said);
});

test('nothing readable at all still says something a person can act on', () => {
  for (const thrown of [{}, Object.create(null) as object, { self: undefined }]) {
    const said = reasonOf(thrown);
    assert.ok(!said.includes('[object'), `still printed its type: ${said}`);
    assert.ok(said.length > 0);
  }
});

test('something that will not serialise does not take the page with it', () => {
  const circular: Record<string, unknown> = { name: 'loop' };
  circular.self = circular;
  const said = reasonOf(circular);
  assert.ok(!said.includes('[object'), said);
});

test('an Error with an empty message is not shown as blank', () => {
  assert.ok(reasonOf(new Error('')).length > 0);
});

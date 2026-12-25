import test from 'node:test';
import assert from 'node:assert/strict';
import { ago, draftsIn, prune } from '../src/drafts.ts';

/** Local storage, as far as drafts use it. */
function store(items: Record<string, string> = {}) {
  const m = new Map(Object.entries(items));
  return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}
const draft = (at: number) => JSON.stringify({ cdxml: '<CDXML/>', about: '3 atoms', at });
const DAY = 24 * 3600 * 1000;

test('drafts come newest first, and what is not one is dropped', () => {
  const s = store({ 'hexsketch.draft.a': draft(1), 'hexsketch.draft.b': draft(5), 'hexsketch.draft.bad': '{', 'hexsketch.draft.empty': '{"cdxml":"","at":3}', 'hexsketch.prefs': 'mine' });
  assert.deepEqual(draftsIn(s).map((d) => d.id), ['b', 'a']);
  assert.equal(s.getItem('hexsketch.draft.bad'), null);
  assert.equal(s.getItem('hexsketch.prefs'), 'mine');
});

test('old and surplus drafts go, but never one in use', () => {
  const now = 100 * DAY;
  const s = store({ 'hexsketch.draft.old': draft(now - 31 * DAY), 'hexsketch.draft.open': draft(now - 90 * DAY), ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [`hexsketch.draft.n${i}`, draft(now - i)])) });
  prune(s, new Set(['open']), now);
  assert.deepEqual(draftsIn(s).map((d) => d.id), ['n1', 'n2', 'n3', 'n4', 'n5', 'open']);
});

test('how long ago, in words', () => {
  assert.deepEqual([0, 60e3, 45 * 60e3, 2 * 3600e3, 3 * DAY].map(ago), ['just now', '1 minute ago', '45 minutes ago', '2 hours ago', '3 days ago']);
});

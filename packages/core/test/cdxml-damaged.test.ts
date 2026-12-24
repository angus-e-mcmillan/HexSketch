/**
 * What the CDXML reader does with a file that is damaged rather than wrong.
 *
 * CDXML is read leniently, which is what lets HexSketch open the many dialects
 * other programs write. The cost is that a file cut short, or whose middle a
 * bad disk turned to rubbish, does not fail: it still carries the <CDXML> that
 * says what it is, and what comes back is an empty drawing rather than an
 * error.
 *
 * That is the fact `openFile` has to work around. It cannot wait for a throw
 * to tell it a file is unreadable, so it looks at what came out instead, and
 * refuses a file that yielded nothing -- because taking one as the document
 * points Save at it, and the next Save writes over the bytes a chemist might
 * still have got their route back out of. If this ever starts throwing, that
 * guard can be revisited; until then it is load-bearing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { readCdxmlDocument } from '@hexsketch/core';

const damaged: Record<string, string> = {
  'cut short mid-element': '<?xml version="1.0"?><CDXML><page><fragment><n id="1" p="0 0"/><n id="2" p="30 0"/><b B="1" E="2"',
  'contents turned to rubbish': '<?xml version="1.0"?><CDXML>\u0000\u0001\u0002 not xml any more \u0000</CDXML>',
  'opening tag and nothing else': '<CDXML>',
  'a page with nothing in it': '<CDXML><page></page></CDXML>',
};

test('a damaged CDXML comes back empty instead of failing', () => {
  for (const [how, text] of Object.entries(damaged)) {
    let doc;
    assert.doesNotThrow(() => { doc = readCdxmlDocument(text); }, `${how}: the reader does not throw`);
    assert.ok(doc, how);
  }
});

/** Cut short: a root element opened and never closed. */
const cutShort = (text: string) => /<CDXML\b/.test(text) && !/<\/CDXML\s*>/.test(text);
/** Read, but nothing came out of it. */
const yieldedNothing = (text: string) => {
  const doc = readCdxmlDocument(text);
  return !doc.mol.atomCount && !doc.objects.length;
};

test('every damaged file is caught by one test or the other', () => {
  // Two different damages need two different tests. A file whose contents
  // went to rubbish still closes its tags, and comes back empty. A file that
  // was cut short does not close them -- and comes back holding whichever
  // atoms happened to survive, which is the dangerous kind of wrong: it looks
  // like a drawing, so it would be taken as the document and saved over the
  // whole route.
  for (const [how, text] of Object.entries(damaged)) {
    assert.ok(cutShort(text) || yieldedNothing(text), `${how}: nothing would catch this`);
  }
});

test('a file cut short is caught even though atoms survived in it', () => {
  const text = damaged['cut short mid-element']!;
  assert.ok(readCdxmlDocument(text).mol.atomCount > 0, 'atoms did survive, so emptiness cannot catch it');
  assert.ok(cutShort(text), 'the unclosed root catches it');
});

test('a file holding only a fragment is not called cut short', () => {
  // Other programs write these, and there is no <CDXML> in them to close.
  assert.ok(!cutShort('<fragment><n id="1" p="0 0"/></fragment>'));
});

test('a whole file is not mistaken for a damaged one', () => {
  // The same test must let a real drawing through, or every file is refused.
  const real = `<?xml version="1.0"?><CDXML><page><fragment>
    <n id="1" p="0 0"/><n id="2" p="30 0"/><b B="1" E="2"/>
  </fragment></page></CDXML>`;
  const doc = readCdxmlDocument(real);
  assert.ok(doc.mol.atomCount > 0, 'a drawing with atoms in it is a drawing');
  assert.ok(!yieldedNothing(real), 'and must not be refused for being empty');
  assert.ok(!cutShort(real), 'nor for being cut short');
});

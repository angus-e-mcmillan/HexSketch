import test from 'node:test';
import assert from 'node:assert/strict';
import { cell, quoted } from '../../../tools/accounts.ts';

test('what people typed about themselves runs nothing, in a spreadsheet or in the database', () => {
  assert.equal(cell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  assert.equal(cell('Curie, Marie'), '"Curie, Marie"');
  assert.equal(cell('a\r\nb\x1b[2J'), 'a  b [2J');
  assert.equal(cell(null), '');
  assert.equal(quoted("o'brien@x.org' OR 1=1 --"), "'o''brien@x.org'' OR 1=1 --'");
});

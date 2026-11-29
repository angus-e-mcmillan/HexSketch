/**
 * The control condition exists so that a win for HexSketch can be read as the drawing rather than
 * the toolkit around it. That reading only holds while the two conditions are told the same things,
 * so these tests hold the prompts to it: the control's is the page's own, less the lines that need
 * an editor, and neither may say anything the other does not.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { pageInstructions, pageTools } from '../../../packages/hexsketch/src/toolkit.ts';
import { opening } from '../conditions.ts';
import type { Question } from '../questions.ts';

const lines = (s: string) => s.split('\n').filter((l) => l.trim());

test('the control is told nothing the page is not', () => {
  const page = new Set(lines(pageInstructions({ editor: true })));
  const extra = lines(pageInstructions({ editor: false })).filter((l) => !page.has(l));
  assert.deepEqual(extra, [], 'the no-editor prompt has wording of its own; both must come from LINES');
});

test('every line the control drops mentions the editor', () => {
  const control = new Set(lines(pageInstructions({ editor: false })));
  const dropped = lines(pageInstructions({ editor: true })).filter((l) => !control.has(l));
  assert.ok(dropped.length > 0, 'the editor should add something');
  // A dropped line must be about the editor, or it is a difference the comparison cannot explain.
  const EDITOR = /sketcher|editor|drawn|draw|drawing|highlight|label|scheme|colour|page/i;
  assert.deepEqual(dropped.filter((l) => !EDITOR.test(l)), []);
});

test('neither prompt tells the model to skip the checking tools', () => {
  // Forbidding validate_structure, name_structure and analyze_structure cost HexSketch 17 marks
  // against its own toolkit on gemini-3.1-flash-lite and 16 on deepseek-v4.1-flash.
  for (const editor of [true, false]) {
    const text = pageInstructions({ editor });
    assert.ok(!/do not call validate_structure/i.test(text), `editor:${editor} still forbids checking`);
  }
});

test('the control has every tool but the two that are the editor', async () => {
  const q = { id: 't', type: 'reaction', ask: 'What is the product?', marks: 4, given: ['CCO'], scheme: [], drawing: '', key: { kind: 'structure', smiles: 'CCO' } } as unknown as Question;
  const control = await opening(q, 'smiles-tools');
  const hexsketch = await opening(q, 'hexsketch');
  const names = (ts: { name: string }[]) => ts.map((t) => t.name).sort();
  assert.deepEqual(names(control.tools), names(hexsketch.tools).filter((n) => n !== 'show_in_sketcher' && n !== 'read_sketcher'));
  // Same words in the question, so the only difference is the drawing and what it needs.
  assert.equal(control.user, (await opening(q, 'smiles')).user);
});

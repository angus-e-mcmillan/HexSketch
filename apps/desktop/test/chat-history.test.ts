/**
 * How much of a chat conversation goes back to the model.
 *
 * The whole conversation is sent with every message, so without a limit it
 * only ever grows: each message costs more than the last, on the chemist's
 * own OpenRouter account, and in the end the conversation goes past what the
 * model can take, after which nothing works at all until it is started again.
 *
 * Trimming has to be done in whole exchanges. A tool result whose request is
 * no longer in the conversation is refused outright by the API, so dropping a
 * message at a time would break the conversation rather than shorten it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { fitHistory } from '@hexsketch/web/history';

type Msg = { role: string; content?: unknown; tool_call_id?: string };

/** An exchange: what was asked, the reply that called a tool, and the result. */
function exchange(n: number, size = 1000): Msg[] {
  return [
    { role: 'user', content: `question ${n} ${'x'.repeat(size)}` },
    { role: 'assistant', content: `answer ${n}`, tool_calls: [{ id: `c${n}` }] } as Msg,
    { role: 'tool', tool_call_id: `c${n}`, content: `result ${n} ${'y'.repeat(size)}` },
  ];
}

const conversation = (n: number, size = 1000): Msg[] =>
  [{ role: 'system', content: 'instructions' } as Msg].concat(...Array.from({ length: n }, (_, i) => exchange(i + 1, size)));

test('a short conversation is left alone', () => {
  const messages = conversation(3);
  assert.equal(fitHistory(messages, 200_000), false);
  assert.equal(messages.length, 10);
});

test('a long one is cut back, and says so', () => {
  const messages = conversation(60, 2000);
  assert.equal(fitHistory(messages, 50_000), true);
  assert.ok(messages.length < 181, 'nothing was dropped');
});

test('the instructions at the front always stay', () => {
  const messages = conversation(60, 2000);
  fitHistory(messages, 10_000);
  assert.equal(messages[0]!.role, 'system');
  assert.equal(messages[0]!.content, 'instructions');
});

test('no tool result is left without the reply that asked for it', () => {
  const messages = conversation(60, 2000);
  fitHistory(messages, 20_000);
  const asked = new Set<string>();
  for (const m of messages) {
    const calls = (m as { tool_calls?: { id: string }[] }).tool_calls;
    if (calls) for (const c of calls) asked.add(c.id);
    if (m.role === 'tool') assert.ok(asked.has(m.tool_call_id!), `${m.tool_call_id} has no request before it`);
  }
});

test('what is kept is the end of the conversation, not the start', () => {
  const messages = conversation(60, 2000);
  fitHistory(messages, 20_000);
  const last = messages[messages.length - 1];
  assert.ok(String(last!.content).startsWith('result 60'), String(last!.content).slice(0, 20));
  assert.ok(!messages.some((m) => String(m.content).startsWith('question 1 ')), 'the oldest exchange is still there');
});

test('the newest exchange stays even when it alone is over the limit', () => {
  // Cutting it would leave nothing to send; the model is told what it can be.
  const messages = conversation(1, 100_000);
  assert.equal(fitHistory(messages, 1000), false);
  assert.equal(messages.length, 4);
});

test('a conversation with nothing in it is not disturbed', () => {
  const messages: Msg[] = [{ role: 'system', content: 'instructions' }];
  assert.equal(fitHistory(messages, 10), false);
  assert.equal(messages.length, 1);
});

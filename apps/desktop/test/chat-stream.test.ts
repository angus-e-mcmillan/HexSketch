/**
 * The website's reading of a streamed reply, held to the same cases as the
 * Rust reader (src-tauri/crates/openrouter/tests/stream.rs), and what is made
 * of a reply before it is sent back with the next message.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { fitHistory, fitToSend } from '@hexsketch/web/history';
import { complete } from '@hexsketch/web/openrouter';

async function reading(body: string) {
  const was = { fetch: globalThis.fetch, storage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage') };
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => 'not-a-key' }, configurable: true });
  globalThis.fetch = async () => new Response(body);
  try { return await complete('a/b', [], []); } finally {
    globalThis.fetch = was.fetch;
    if (was.storage) Object.defineProperty(globalThis, 'localStorage', was.storage);
  }
}
const chunk = (delta: unknown) => `data:${JSON.stringify({ choices: [{ delta }] })}\n`;

test('a last line without its newline is read', async () => {
  const reply = await reading((chunk({ content: 'Hello' }) + chunk({ content: ' there', tool_calls: null })).trimEnd());
  assert.equal(reply.content, 'Hello there');
});

test('calls that are not numbered are told apart by their ids', async () => {
  const reply = await reading(chunk({ tool_calls: [{ id: 'a', function: { name: 'one', arguments: '{' } }] })
    + chunk({ tool_calls: [{ function: { arguments: '}' } }] }) + chunk({ tool_calls: [{ id: 'b', function: { name: 'two', arguments: '{}' } }] }));
  assert.deepEqual(reply.tool_calls?.map((c) => [c.id, c.function.name, c.function.arguments]), [['a', 'one', '{}'], ['b', 'two', '{}']]);
});

test('a call cut off in the middle, or without an id, is made fit to send back', () => {
  const call = (id: string, args: string) => ({ id, function: { name: 'x', arguments: args } });
  const { tool_calls: calls } = fitToSend({ tool_calls: [call('a', '{"smiles":"CC'), call('', '{"a":1}'), call('a', 'null'), call('', '')] });
  assert.deepEqual(calls.map((c) => c.function.arguments), ['{}', '{"a":1}', '{}', '{}']);
  assert.equal(new Set(calls.map((c) => c.id)).size, 4);
  assert.ok(calls.every((c) => c.id));
});

test('what the model drew counts towards the length of the conversation', () => {
  const big = { role: 'assistant', content: null, tool_calls: [{ function: { arguments: 'x'.repeat(900) } }] };
  const messages = [{ role: 'system', content: '' }, { role: 'user', content: 'a' }, big, { role: 'user', content: 'b' }];
  assert.equal(fitHistory(messages, 1000), true);
  assert.deepEqual(messages.map((m) => m.role), ['system', 'user']);
});

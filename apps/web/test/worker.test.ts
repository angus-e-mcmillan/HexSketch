import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker.ts';

const kept: string[] = [];
const env = { ASSETS: { fetch: async () => new Response('page') }, FEEDBACK: { put: async (_: string, v: string) => { kept.push(v); } } };
const post = (origin: string, method = 'POST') => worker.fetch(new Request('https://hexsketch.com/api/feedback', { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: JSON.stringify({ message: 'hello' }) } : {}) }), env);

test('the desktop app may send feedback, on every system it runs on', async () => {
  for (const origin of ['tauri://localhost', 'http://tauri.localhost']) {
    const asked = await post(origin, 'OPTIONS');
    assert.equal(asked.status, 204);
    assert.equal(asked.headers.get('Access-Control-Allow-Origin'), origin);
    const before = kept.length, sent = await post(origin);
    assert.equal(sent.status, 200);
    assert.equal(sent.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(kept.length, before + 1);
  }
});

test('the site itself may, and nobody else', async () => {
  assert.equal((await post('https://hexsketch.com')).status, 200);
  const before = kept.length;
  for (const origin of ['https://example.com', 'null', 'http://tauri.localhost.example.com']) {
    const r = await post(origin);
    assert.equal(r.status, 403, origin);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
  }
  assert.equal(kept.length, before);
});

test('the desktop window is allowed to reach what it asks for', () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const csp = JSON.stringify((JSON.parse(read('../../desktop/src-tauri/tauri.conf.json')) as { app: { security: { csp: unknown } } }).app.security.csp);
  const feedback = /feedbackUrl: '([^']+)'/.exec(read('../../desktop/src/editor.ts'))![1]!;
  assert.ok(csp.includes(new URL(feedback).origin), 'feedback');
  assert.ok(csp.includes('https://pubchem.ncbi.nlm.nih.gov'), 'compound look-up');
});

/**
 * The wrap-up round must not be able to lose a candidate's answer.
 *
 * The last round of a tool conversation is sent with tool_choice "none", which asks for an answer
 * and no further tool calls. Some providers do not support that parameter, and because the runner
 * sets require_parameters they refuse the whole call with 404 rather than ignoring it. One small
 * model lost 90 of its 414 tool-condition answers that way -- a refusal of the harness, charged to
 * the candidate. The runner now asks again with the tools left off, which says the same thing in a
 * way every provider understands, and this is the test that it does.
 */
import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, rmSync } from 'node:fs';
import { after, test } from 'node:test';
import { promisify } from 'node:util';

const here = new URL('.', import.meta.url);
const ANSWER = 'CC(=O)OC';

/** A provider that answers, but refuses tool_choice exactly as OpenRouter's 404 does. */
const seen: string[] = [];
const server = createServer(async (req, res) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  const body = JSON.parse(text) as { tool_choice?: string; tools?: unknown[] };
  seen.push(body.tool_choice ?? (body.tools ? 'tools, no choice' : 'no tools'));
  const usage = { prompt_tokens: 10, completion_tokens: 5, cost: 0 };
  const reply = (x: unknown) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(x)); };

  if (body.tool_choice === 'none') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { code: 404, message: "No endpoints found that support the provided 'tool_choice' value." } }));
  }
  if (body.tool_choice === 'auto') {
    return reply({ model: 'mock/model', provider: 'Mock', usage, choices: [{ finish_reason: 'tool_calls',
      message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_sketcher', arguments: '{}' } }] } }] });
  }
  reply({ model: 'mock/model', provider: 'Mock', usage, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: `Working.\n\nANSWER: ${ANSWER}` } }] });
});

/** A run carries on where it left off, so the record of any earlier attempt has to go first. */
const clean = () => {
  rmSync(new URL('../out/test-retry', here), { recursive: true, force: true });
  rmSync(new URL('../results/test-retry.partial.json', here), { force: true });
  rmSync(new URL('../results/test-retry.partial.md', here), { force: true });
};
after(() => { server.close(); clean(); });

test('a provider that refuses tool_choice still gets to answer', async () => {
  clean();
  await new Promise<void>((done) => server.listen(0, () => done()));
  const port = (server.address() as { port: number }).port;

  // Asynchronously: the provider above is served by this same process, so a synchronous child
  // would block the event loop and the run would wait for ever on its first call.
  await promisify(execFile)(process.execPath, ['--experimental-strip-types', '--no-warnings', 'tools/llm-bench/run.ts',
    '--model', 'mock/model', '--set', 'final', '--conditions', 'hexsketch', '--repeats', '1',
    '--only', 'reaction-1', '--max-rounds', '1', '--run', 'test-retry'],
    { cwd: new URL('../../..', here).pathname, maxBuffer: 1 << 24,
      env: { ...process.env, LLM_BENCH_API: `http://127.0.0.1:${port}`, OPENROUTER_API_KEY: 'sk-or-v1-test' } });

  assert.deepEqual(seen, ['auto', 'none', 'no tools'], 'the refused round should have been asked again with no tools');
  const records = readFileSync(new URL('../out/test-retry/records.jsonl', here), 'utf8').trim().split('\n')
    .map((l) => JSON.parse(l) as { error?: string; final: string });
  assert.equal(records.length, 1);
  assert.equal(records[0]!.error, undefined, 'the refusal should not have been recorded against the candidate');
  assert.match(records[0]!.final, /COC\(C\)=O|CC\(=O\)OC/, 'the answer given after the refusal should have been read');
});

// A pretend OpenRouter on this machine, for trying the chat in the real
// application without an account or a bill. What it does depends on the words
// of the last message:
//   draw    writes a reply bit by bit and draws ethanol with a tool call
//   slow    writes for a minute, for Stop to end
//   broken  drops the connection part way, the first time it is asked
//   broke   says there is no credit
//   refuse  turns the key down
//   down    is unwell, the first time it is asked
// node openrouter.mjs [port]     GET /seen lists what was asked
import { createServer } from 'node:http';

const seen = [];
const times = new Map();
const first = (what) => { times.set(what, (times.get(what) ?? 0) + 1); return times.get(what) === 1; };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const server = createServer(async (req, res) => {
  const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/seen') return json(200, seen);
  if (req.url.endsWith('/models')) { seen.push({ asked: 'the models' }); return json(200, { data: [{ id: 'try/pretend', name: 'Pretend', created: 1, supported_parameters: ['tools'], pricing: { prompt: '0.000001', completion: '0.000001' } }] }); }
  if (!req.url.endsWith('/chat/completions')) return json(404, { error: { message: 'no such page' } });
  let raw = '';
  for await (const part of req) raw += part;
  const { messages } = JSON.parse(raw);
  const last = messages.at(-1);
  const words = (typeof last.content === 'string' ? last.content : JSON.stringify(last.content)).split('\n')[0];
  const ask = { asked: last.role === 'tool' ? 'tool result' : words, messages: messages.length, ended: 'whole' };
  seen.push(ask);
  if (/refuse/.test(words)) return json(401, { error: { message: 'No auth credentials found' } });
  if (/broke\b/.test(words)) return json(402, { error: { message: 'Insufficient credits' } });
  if (/down/.test(words) && first('down')) return json(503, { error: { message: 'Provider is unwell' } });
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  let gone = false;
  res.on('close', () => { if (!res.writableFinished) { gone = true; ask.ended = 'cut short'; } });
  const say = (delta, more = {}) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, ...more }] })}\n\n`);
  const end = () => { res.write(`data: ${JSON.stringify({ choices: [], usage: { cost: 0.0012 } })}\n\ndata: [DONE]\n\n`); res.end(); };
  if (/broken/.test(words) && first('broken')) { say({ content: 'This will stop in the ' }); await wait(500); res.destroy(); return; }
  if (/slow/.test(words)) {
    for (let i = 1; i <= 120 && !gone; i++) { say({ content: `word${i} ` }); await wait(500); }
    return end();
  }
  // Split in the middle of characters, as a network may.
  const line = Buffer.from(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'At 78 °C, ΔH‡ → **ethanol**. ' } }] })}\n\n`);
  for (let i = 0; i < line.length; i += 7) { res.write(line.subarray(i, i + 7)); await wait(10); }
  if (/draw/.test(words) && last.role === 'user') {
    const args = JSON.stringify({ structure: 'CCO' });
    say({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'show_in_sketcher', arguments: args.slice(0, 9) } }] });
    say({ tool_calls: [{ index: 0, function: { arguments: args.slice(9) } }] }, { finish_reason: 'tool_calls' });
  } else say({}, { finish_reason: 'stop' });
  end();
});
server.listen(Number(process.argv[2] ?? 8123), '127.0.0.1', () => console.log('pretending on', server.address().port));

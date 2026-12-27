/**
 * What somebody does in their browser when HexSketch sends them there to sign
 * in (hexsketch.com/connect), for trying the application without one.
 *
 *   node tools/app-try/browser.mjs <the address HexSketch opened> <email>
 */
const [address, email] = process.argv.slice(2), url = new URL(address), q = new URLSearchParams(url.hash.slice(1));
let cookie = '';
const ask = async (what, body) => {
  const r = await fetch(`${url.origin}/api/account/${what}`, { method: 'POST', headers: { Origin: url.origin, Cookie: cookie }, body: JSON.stringify(body) });
  cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  const said = await r.json();
  if (!r.ok) throw new Error(`${what}: ${said.error}`);
  return said;
};
await ask('code', { email });
const code = (await (await fetch(`${url.origin}/try/outbox`)).json()).at(-1).code, { ticket } = await ask('verify', { email, code });
if (ticket) await ask('create', { ticket, name: 'Marie Curie' });
const grant = await ask('grant', { challenge: q.get('challenge') });
const back = await fetch(`http://127.0.0.1:${q.get('port')}/callback?${new URLSearchParams({ code: grant.code, state: q.get('state') })}`);
console.log(/<h1>(.*?)<\/h1>/.exec(await back.text())?.[1]);

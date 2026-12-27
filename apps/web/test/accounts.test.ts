import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker.ts';
import { PASS_DAYS } from '../accounts.ts';
import { guessName, mailOf } from '../src/who.ts';
// @ts-expect-error plain JavaScript, shared with the scripts that try the application
import { database, keyPair } from '../../../tools/app-try/accounts.mjs';

const SITE = 'https://hexsketch.com';
type Said = Record<string, any>;

/** The site with an empty database: a browser and an application to use it with. */
async function site() {
  const keys = await keyPair() as { secret: string; open: string }, db = database(), post: { to: string; subject: string; from: { email: string } }[] = [];
  const env = {
    ASSETS: { fetch: async () => new Response('page') }, FEEDBACK: { put: async () => {} },
    ACCOUNTS: db, ACCOUNT_SIGNING_KEY: keys.secret,
    EMAIL: { send: async (m: any) => { if (m.to.startsWith('nobody')) throw new Error('refused'); post.push(m); } },
  };
  const ask = async (what: string, body: unknown, headers: Record<string, string> = {}, method = 'POST') => {
    const r = await worker.fetch(new Request(`${SITE}/api/account/${what}`, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }), env);
    return { status: r.status, cookie: r.headers.get('Set-Cookie'), said: await r.json() as Said };
  };
  const web = (what: string, body: unknown = {}, cookie = '', method = 'POST') => ask(what, body, { ...(method === 'POST' ? { Origin: SITE } : { 'Sec-Fetch-Site': 'same-origin' }), ...(cookie ? { Cookie: cookie.split(';')[0]! } : {}) }, method);
  const app = (what: string, body: unknown = {}, token = '') => ask(what, body, token ? { Authorization: `Bearer ${token}` } : {});
  const code = () => post.at(-1)!.subject.slice(0, 6);
  /** A new account, made in the application. */
  const join = async (email: string, more = {}) => {
    await app('code', { email });
    const { said } = await app('verify', { email, code: code() });
    return (await app('create', { ticket: said.ticket, name: 'Marie Curie', device: 'mac', ...more })).said;
  };
  return { env, db, keys, post, web, app, code, join, ask };
}

test('signing up: a code by email, then a name, then a pass the application can check', async () => {
  const s = await site();
  assert.deepEqual((await s.app('code', { email: ' Marie@Example.org ' })).said, { ok: true });
  assert.equal(s.post[0]!.to, 'marie@example.org');
  assert.equal(s.post[0]!.from.email, 'accounts@hexsketch.com');
  const proved = await s.app('verify', { email: 'marie@example.org', code: `${s.code().slice(0, 3)} ${s.code().slice(3)}` });
  assert.ok(proved.said.ticket && !proved.said.token, 'nobody is signed in before there is an account');
  assert.equal((await s.app('create', { ticket: proved.said.ticket, name: '  ' })).status, 400);
  const made = (await s.app('create', { ticket: proved.said.ticket, name: 'Marie  Curie', institution: 'Sorbonne', role: 'academic', news: true, device: 'mac' })).said;
  assert.deepEqual([made.account.email, made.account.name, made.account.institution, made.account.role, made.account.news], ['marie@example.org', 'Marie Curie', 'Sorbonne', 'academic', true]);

  const [body, signature] = made.pass.split('.');
  const open = await crypto.subtle.importKey('raw', Buffer.from(s.keys.open, 'base64'), { name: 'Ed25519' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify('Ed25519', open, Buffer.from(signature, 'base64url'), new TextEncoder().encode(`hexsketch-pass.${body}`)));
  const pass = JSON.parse(Buffer.from(body, 'base64url').toString());
  assert.equal(pass.email, 'marie@example.org'); assert.equal(pass.until - pass.from, PASS_DAYS * 86400);

  // The same code, or the same ticket, does nothing a second time.
  assert.equal((await s.app('verify', { email: 'marie@example.org', code: s.code() })).status, 400);
  assert.equal((await s.app('create', { ticket: proved.said.ticket, name: 'Somebody Else' })).status, 409);
  // Next time there is no name to give.
  await s.app('code', { email: 'marie@example.org' });
  assert.ok((await s.app('verify', { email: 'marie@example.org', code: s.code() })).said.token);
});

test('a code cannot be guessed at', async () => {
  const s = await site();
  await s.app('code', { email: 'a@example.org' });
  const right = s.code(), wrong = right === '000000' ? '000001' : '000000';
  const tries = await Promise.all(Array.from({ length: 20 }, () => s.app('verify', { email: 'a@example.org', code: wrong })));
  assert.equal(tries.filter((t) => /not the code/.test(t.said.error)).length, 5, 'five are looked at, however many come');
  assert.equal((await s.app('verify', { email: 'a@example.org', code: right })).status, 400, 'and then not even the right one');
  const sent = [];
  for (let i = 0; i < 8; i++) sent.push((await s.app('code', { email: 'a@example.org' })).status);
  assert.deepEqual(sent, [200, 200, 200, 200, 200, 429, 429, 429]);
});

test('a code runs out', async () => {
  const s = await site();
  await s.app('code', { email: 'a@example.org' });
  s.db.raw.exec('UPDATE codes SET until = until - 601');
  assert.match((await s.app('verify', { email: 'a@example.org', code: s.code() })).said.error, /run out/);
  const { tidyAccounts } = await import('../accounts.ts');
  await tidyAccounts(s.env);
  assert.equal(s.db.raw.prepare('SELECT count(*) n FROM codes').get()!.n, 0);
});

test('nobody can ask who has an account', async () => {
  const s = await site(); await s.join('here@example.org');
  const [a, b] = [await s.app('code', { email: 'here@example.org' }), await s.app('code', { email: 'gone@example.org' })];
  assert.deepEqual([a.status, a.said], [b.status, b.said]);
});

test('the database signs nobody in, and holds no code, token or internet address', async () => {
  const s = await site();
  const { token } = await s.join('a@example.org');
  await s.ask('code', { email: 'b@example.org' }, { 'CF-Connecting-IP': '203.0.113.7' });
  const all = JSON.stringify(['accounts', 'codes', 'sessions', 'limits'].map((t) => s.db.raw.prepare(`SELECT * FROM ${t}`).all()));
  for (const secret of [token, s.code(), '203.0.113.7']) assert.ok(!all.includes(`"${secret}"`) && !all.includes(secret), 'kept as it is');
});

test('a browser is signed in with a cookie no script can read, and never handed a token', async () => {
  const s = await site();
  await s.web('code', { email: 'a@example.org' });
  const { said } = await s.web('verify', { email: 'a@example.org', code: s.code() });
  const made = await s.web('create', { ticket: said.ticket, name: 'A' });
  assert.match(made.cookie!, /^__Host-hexsketch=.+; HttpOnly; Secure; SameSite=Strict$/);
  assert.ok(!made.said.token && !made.said.pass);
  const me = await s.web('me', null, made.cookie!, 'GET');
  assert.equal(me.said.account.email, 'a@example.org'); assert.equal(me.said.devices[0].here, 1);
  assert.equal((await s.web('update', { name: 'B', news: true }, made.cookie!)).said.account.name, 'B');
  assert.equal((await s.web('update', { name: 'B' }, made.cookie!)).said.account.news, false, 'news is only ever asked for');
  await s.web('signout', {}, made.cookie!);
  assert.equal((await s.web('me', null, made.cookie!, 'GET')).status, 401);
});

test('another site can ask nothing', async () => {
  const s = await site();
  for (const Origin of ['https://example.com', 'null', 'tauri://localhost']) assert.equal((await s.ask('code', { email: 'a@example.org' }, { Origin })).status, 403, Origin);
  assert.equal(s.post.length, 0);
});

test('a closed or deleted account, and one signed out everywhere, gets no more passes', async () => {
  const s = await site();
  const one = await s.join('one@example.org'), two = await s.join('two@example.org'), three = await s.join('three@example.org');
  assert.ok((await s.app('pass', {}, one.token)).said.pass);
  s.db.raw.exec("UPDATE accounts SET blocked = 1 WHERE email = 'one@example.org'");
  await s.app('delete', {}, two.token); await s.app('signout', { everywhere: true }, three.token);
  for (const { token } of [one, two, three, { token: 'made up' }, { token: '' }]) {
    const r = await s.app('pass', {}, token);
    assert.equal(r.status, 401); assert.equal(r.said.signedOut, true, 'the application is told to forget it');
  }
  await s.app('code', { email: 'one@example.org' });
  assert.equal((await s.app('verify', { email: 'one@example.org', code: s.code() })).status, 403, 'nor by signing in again');
  assert.equal(s.db.raw.prepare("SELECT count(*) n FROM sessions s LEFT JOIN accounts a ON a.id = s.account WHERE a.id IS NULL").get()!.n, 0, 'nothing is left of a deleted account');
});

test('what is typed is checked, and a letter that cannot be sent is said', async () => {
  const s = await site();
  for (const email of ['', 'marie', 'a@b', 'a b@example.org', 'a@example.org, b@example.org', 'a@example.org\nBcc: b@example.org', `${'a'.repeat(300)}@example.org`, 7]) assert.equal((await s.app('code', { email })).status, 400, String(email));
  assert.match((await s.app('code', { email: 'nobody@example.org' })).said.error, /could not be sent/);
  assert.equal((await s.app('create', { ticket: 'eyJ9.x', name: 'A' })).status, 400);
  const a = await s.join('a@example.org', { name: 'Zoë\u0000\u202e <b>', role: 'pirate' });
  assert.equal(a.account.name, 'Zoë <b>'); assert.equal(a.account.role, null);
});

test('before it is set up, accounts say so and the rest of the site carries on', async () => {
  const s = await site();
  const r = await worker.fetch(new Request(`${SITE}/api/account/code`, { method: 'POST', body: '{}' }), { ASSETS: s.env.ASSETS, FEEDBACK: s.env.FEEDBACK });
  assert.equal(r.status, 503);
});

test('the privacy page tells people about everything the database keeps', () => {
  const page = readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8');
  for (const said of ['name', 'email address', 'institution', 'news by email', 'signed in', 'delete']) assert.ok(page.includes(said), said);
});

test('signed in in a browser, the application is signed in from there, and only the one that asked', async () => {
  const s = await site();
  await s.web('code', { email: 'marie@example.org' });
  const { said: { ticket } } = await s.web('verify', { email: 'marie@example.org', code: s.code() });
  const { cookie } = await s.web('create', { ticket, name: 'Marie Curie' });
  const verifier = 'a-secret-only-the-application-knows-0123456789', challenge = Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(verifier))).toString('base64url');

  assert.equal((await s.web('grant', { challenge })).status, 401, 'nobody signed in: nothing to hand on');
  assert.equal((await s.web('grant', { challenge: 'short' }, cookie!)).status, 400);
  assert.equal((await s.ask('grant', { challenge }, { Origin: 'https://example.com', Cookie: cookie!.split(';')[0]! })).status, 403, 'another website cannot ask');
  const { said: { code } } = await s.web('grant', { challenge }, cookie!);

  assert.equal((await s.app('exchange', { code, verifier: 'somebody else' })).status, 400);
  assert.equal((await s.app('exchange', { code: `${code}x`, verifier })).status, 400);
  assert.equal((await s.app('exchange', { code: ticket, verifier })).status, 400, 'a ticket is not a grant');
  assert.equal((await s.web('exchange', { code, verifier })).status, 403, 'not for a page');
  const got = (await s.app('exchange', { code, verifier, device: 'macos' })).said;
  assert.equal(got.account.email, 'marie@example.org');
  assert.equal((await s.app('pass', {}, got.token)).status, 200);
  assert.equal((await s.app('create', { ticket: code, name: 'x' })).status, 400, 'nor a grant a ticket');

  s.db.raw.exec('UPDATE accounts SET blocked = 1');
  assert.equal((await s.app('exchange', { code, verifier })).status, 403, 'a closed account stays closed');
});

test('a name is filled in only where there is one to go by', () => {
  assert.equal(guessName('x@y.org', 'Marie Curie'), 'Marie Curie');
  assert.equal(guessName('marie.curie@y.org', 'admin'), 'Marie Curie');
  assert.equal(guessName('jean_luc.martin+news@y.org'), 'Jean Luc Martin');
  assert.equal(guessName('x@y.org', 'Zoë van der Berg-O’Neill'), 'Zoë van der Berg-O’Neill');
  for (const none of ['mcurie@y.org', 'm.curie@y.org', 'marie.curie2@y.org', 'info.lab@y.org', '']) assert.equal(guessName(none, 'Lab PC 4'), '', none);
  assert.equal(mailOf('A@Gmail.com')?.[1], 'Gmail'); assert.equal(mailOf('a@outlook.fr')?.[1], 'Outlook');
  assert.equal(mailOf('a@sorbonne.fr'), undefined); assert.equal(mailOf('a@notgmail.com'), undefined);
});

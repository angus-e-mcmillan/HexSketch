/**
 * hexsketch.com on this computer, for trying the pages and the application: the
 * site's own Worker (apps/web/worker.ts) with a database in memory, keys made
 * on the spot, and an outbox in place of the post.
 *
 *   node tools/app-try/accounts.mjs [port] [file to put the public key in]
 *
 *   GET  /try/outbox          the codes sent, newest last
 *   POST /try/block?email=    close an account, as `npm run accounts -- block` does
 *   GET  /try/seen            what has been asked of /api/account
 */
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../../apps/web/', import.meta.url));

/** Cloudflare's D1, as much of it as accounts.ts uses, over SQLite: which is what D1 is. */
export function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(join(web, 'migrations/0001_accounts.sql'), 'utf8'));
  const statement = (sql, values = []) => {
    const args = () => (/\?\d/.test(sql) ? [Object.fromEntries(values.map((v, i) => [`?${i + 1}`, v]))] : values);
    return {
      bind: (...v) => statement(sql, v),
      first: async () => db.prepare(sql).get(...args()) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...args()) }),
      run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args()).changes) } }),
    };
  };
  return { prepare: (sql) => statement(sql), raw: db };
}

/** A pair of keys as `npm run accounts:setup` makes them: the secret for the Worker, the public one for the application. */
export async function keyPair() {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const b64 = async (format, key) => Buffer.from(await crypto.subtle.exportKey(format, key)).toString('base64');
  return { secret: await b64('pkcs8', pair.privateKey), open: await b64('raw', pair.publicKey) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { default: worker } = await import('../../apps/web/worker.ts');
  const port = Number(process.argv[2] ?? 8124), keys = await keyPair(), db = database(), outbox = [], seen = [];
  if (process.argv[3]) writeFileSync(process.argv[3], keys.open);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain' };
  const csp = /Content-Security-Policy: (.*)/.exec(readFileSync(join(web, 'public/_headers'), 'utf8'))[1];
  const env = {
    ACCOUNTS: db, ACCOUNT_SIGNING_KEY: keys.secret,
    EMAIL: { send: async (m) => { if (m.to.startsWith('unsendable')) throw new Error('no such address'); outbox.push({ to: m.to, code: m.subject.slice(0, 6), subject: m.subject, html: m.html }); } },
    FEEDBACK: { put: async () => {} },
    ASSETS: { fetch: async (req) => {
      const path = new URL(req.url).pathname, base = join(web, 'dist');
      const file = [path, `${path}.html`, '/index.html'].map((p) => join(base, p === '/' ? 'index.html' : p)).find((f) => extname(f) && existsSync(f));
      if (!file) return new Response('The website is not built here', { status: 404 });
      return new Response(readFileSync(file), { headers: { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': csp } });
    } },
  };
  createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`), chunks = [];
      for await (const c of req) chunks.push(c);
      let r;
      if (url.pathname === '/try/outbox') r = Response.json(outbox);
      else if (url.pathname === '/try/seen') r = Response.json(seen);
      else if (url.pathname === '/try/block') { db.raw.prepare('UPDATE accounts SET blocked = 1 WHERE email = ?').run(url.searchParams.get('email')); r = Response.json({ ok: true }); } else {
        if (url.pathname.startsWith('/api/account/')) seen.push(url.pathname.slice(13));
        r = await worker.fetch(new Request(url, { method: req.method, headers: { ...req.headers, ...(req.headers.cookie ? { cookie: req.headers.cookie.replace(/\btry-hexsketch=/, '__Host-hexsketch=') } : {}) }, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
      }
      // Safari keeps no Secure cookie from a page without https, not even from this computer.
      const back = Object.fromEntries(r.headers); if (back['set-cookie']) back['set-cookie'] = back['set-cookie'].replace('__Host-', 'try-').replace(' Secure;', '');
      res.writeHead(r.status, back); res.end(Buffer.from(await r.arrayBuffer()));
    } catch (err) { console.error(err); res.writeHead(500); res.end(); }
  }).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}  key ${keys.open}`));
}

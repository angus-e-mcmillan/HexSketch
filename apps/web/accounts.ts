/**
 * HexSketch accounts: free, and needed to run the desktop application.
 *
 * There are no passwords. Somebody gives their email address, is sent a
 * six-digit code, and types it in; the first time, they give their name too.
 * A browser is then signed in with a cookie. The application is given a token,
 * to come back with, and a *pass*: who they are and until when, signed with a
 * key only this Worker has. The application checks the signature itself
 * (apps/desktop/src-tauri/crates/account), so it opens without a connection
 * until the pass runs out, and nothing but this Worker can write one. Somebody
 * signed in already in their browser can have the application signed in from
 * there (/connect), with no second code.
 *
 * What is kept is in migrations/0001_accounts.sql: codes and tokens only as
 * fingerprints, so a copy of the database signs nobody in. /privacy tells
 * people what is kept; change them together. docs/accounts.md is for the owner.
 */

export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database { prepare(sql: string): Statement }
interface Mail { send(m: { from: { name: string; email: string }; to: string; subject: string; text: string; html: string }): Promise<unknown> }

export interface AccountsEnv {
  ACCOUNTS?: Database;
  EMAIL?: Mail;
  ACCOUNT_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** The key passes are signed with: Ed25519, PKCS #8, base64. `npm run accounts:setup` makes it. */
  ACCOUNT_SIGNING_KEY?: string;
}

const MINUTE = 60, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** How long the application opens without hearing from here. */
export const PASS_DAYS = 30;
const CODE_LASTS = 10 * MINUTE, TICKET_LASTS = 30 * MINUTE, GRANT_LASTS = 2 * MINUTE, TRIES = 5;
/** Codes for one address in an hour, and from one connection in a day (a whole university can share one). */
const CODES_AN_HOUR = 6, CODES_A_DAY = 200;
/** A browser or computer that has not been back for this long is signed out. */
const SESSION_LASTS = 365 * DAY;
const COOKIE = '__Host-hexsketch';
const FROM = { name: 'HexSketch', email: 'accounts@hexsketch.com' };
export const ROLES = ['student', 'academic', 'teacher', 'industry', 'other'];

interface Account { id: string; email: string; name: string; institution: string | null; role: string | null; news: number; blocked: number; created: number; seen: number }

/** What the person is told, and with what status. */
class Refusal extends Error {
  status: number;
  /** The token is no good any more: the application forgets it. */
  signedOut: boolean;
  constructor(status: number, message: string, signedOut = false) { super(message); this.status = status; this.signedOut = signedOut; }
}

const now = () => Math.floor(Date.now() / 1000);
const utf8 = (s: string) => new TextEncoder().encode(s);
const b64url = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Keys made from the one secret there is: one signs passes, the other makes fingerprints. */
async function keysOf(secret: string) {
  const der = unb64(secret.trim());
  const mac = await crypto.subtle.digest('SHA-256', new Uint8Array([...utf8('hexsketch fingerprints\n'), ...der]));
  return {
    sign: await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']),
    mac: await crypto.subtle.importKey('raw', mac, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']),
  };
}
type Keys = Awaited<ReturnType<typeof keysOf>>;
const fingerprint = async (k: Keys, what: string, value: string) => b64url(await crypto.subtle.sign('HMAC', k.mac, utf8(`${what}\n${value}`)));

/** The pass: base64url(JSON).base64url(signature). `crates/account/src/pass.rs` reads it. */
async function passFor(k: Keys, a: Account): Promise<string> {
  const t = now();
  const body = b64url(utf8(JSON.stringify({ v: 1, id: a.id, email: a.email, from: t, until: t + PASS_DAYS * DAY })));
  return `${body}.${b64url(await crypto.subtle.sign('Ed25519', k.sign, utf8(`hexsketch-pass.${body}`)))}`;
}

/**
 * A note from this Worker to itself, carried by somebody else for a while. A
 * `ticket` shows that an address has just been proved, while its owner fills
 * in their name; a `grant` hands the sign-in in a browser on to the application.
 */
async function sealed(k: Keys, what: 'ticket' | 'grant', says: Record<string, string>, lasts: number): Promise<string> {
  const body = b64url(utf8(JSON.stringify({ ...says, until: now() + lasts })));
  return `${body}.${await fingerprint(k, what, body)}`;
}
async function unsealed(k: Keys, what: 'ticket' | 'grant', note: unknown): Promise<Record<string, string>> {
  const [body = '', mark = ''] = typeof note === 'string' ? note.split('.') : [];
  let good = false;
  try { good = await crypto.subtle.verify('HMAC', k.mac, unb64(mark), utf8(`${what}\n${body}`)); } catch { /* not base64 */ }
  if (good) {
    const { until, ...says } = JSON.parse(new TextDecoder().decode(unb64(body))) as Record<string, string> & { until: number };
    if (until > now()) return says;
  }
  throw new Refusal(400, what === 'ticket' ? 'That took too long: start again with your email address' : 'That took too long: try again');
}

function emailIn(v: unknown): string {
  const email = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@<>"',;:\\()[\]]{1,64}@[^\s@<>"',;:\\()[\]]{1,190}\.[^\s@<>"',;:\\()[\]]{2,}$/.test(email)) throw new Refusal(400, 'That does not look like an email address');
  return email;
}
/** One line of somebody's own words. */
const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max) : '');
function detailsIn(b: Record<string, unknown>) {
  const name = line(b.name, 100);
  if (!name) throw new Refusal(400, 'Please give your name');
  return { name, institution: line(b.institution, 150) || null, role: ROLES.includes(b.role as string) ? b.role as string : null, news: b.news === true ? 1 : 0 };
}

const shown = (a: Account) => ({ email: a.email, name: a.name, institution: a.institution, role: a.role, news: !!a.news, created: a.created });
const cookie = (token: string, age: number) => `${COOKIE}=${token}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;

/** One more of something; whether that is still within what is allowed. */
async function within(db: Database, key: string, most: number, span: number): Promise<boolean> {
  const t = now();
  const r = await db.prepare(`INSERT INTO limits (key, count, until) VALUES (?1, 1, ?2)
    ON CONFLICT (key) DO UPDATE SET count = CASE WHEN until <= ?3 THEN 1 ELSE count + 1 END, until = CASE WHEN until <= ?3 THEN ?2 ELSE until END
    RETURNING count`).bind(key, t + span, t).first<{ count: number }>();
  return !!r && r.count <= most;
}

function letter(code: string) {
  return {
    subject: `${code} is your HexSketch code`,
    text: `Your HexSketch code is ${code}\n\nType it into HexSketch to sign in. It works for 10 minutes.\n\nIf you did not ask for it, somebody may have typed your address by mistake: you can ignore this email. HexSketch will never ask you to send the code to anyone.\n\nhttps://hexsketch.com`,
    html: `<div style="font:16px/1.5 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#1d1d1f;max-width:440px;margin:0 auto;padding:32px 24px"><p style="margin:0 0 24px"><img src="https://hexsketch.com/icon.png" width="40" height="40" alt="" style="vertical-align:middle;border-radius:9px"> <strong style="margin-left:6px;font-size:17px">HexSketch</strong></p><p style="margin:0 0 10px">Your sign-in code:</p><p style="font-size:34px;font-weight:600;letter-spacing:6px;margin:0 0 20px;padding:16px;background:#f1f4fb;border-radius:10px;text-align:center">${code}</p><p style="margin:0 0 20px">Type or paste it into HexSketch. It works for 10 minutes.</p><p style="font-size:13px;color:#5f6368;margin:0">If you did not ask for it, somebody may have typed your address by mistake: you can ignore this email. HexSketch will never ask you to send the code to anyone.</p></div>`,
  };
}

export async function accounts(req: Request, env: AccountsEnv): Promise<Response> {
  const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
  try {
    const url = new URL(req.url), what = url.pathname.slice('/api/account/'.length);
    if (!env.ACCOUNTS || !env.EMAIL || !env.ACCOUNT_SIGNING_KEY) throw new Refusal(503, 'HexSketch accounts are not open yet');
    const db = env.ACCOUNTS;

    // A browser says where a request comes from, and only our own pages may ask. The application is not a browser and says nothing.
    const origin = req.headers.get('Origin'), browser = !!origin || !!req.headers.get('Sec-Fetch-Site');
    if (origin && origin !== url.origin) throw new Refusal(403, 'forbidden');
    const reading = what === 'me' || what === 'export';
    if (req.method !== (reading ? 'GET' : 'POST')) throw new Refusal(405, 'method not allowed');

    const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
    if (env.ACCOUNT_LIMIT && !(await env.ACCOUNT_LIMIT.limit({ key: ip })).success) throw new Refusal(429, 'Too many tries: wait a minute and try again');
    const keys = await keysOf(env.ACCOUNT_SIGNING_KEY);

    let b: Record<string, unknown> = {};
    if (!reading) {
      const raw = await req.text();
      if (raw.length > 5000) throw new Refusal(413, 'too long');
      try { b = (JSON.parse(raw || '{}') ?? {}) as Record<string, unknown>; } catch { throw new Refusal(400, 'bad request'); }
    }

    /** Sign `a` in here: a cookie for a browser, a token and a pass for the application. */
    const signIn = async (a: Account): Promise<Response> => {
      if (a.blocked) throw new Refusal(403, 'This account has been closed. Write to us with Send Feedback on hexsketch.com if that is a mistake', true);
      const token = b64url(crypto.getRandomValues(new Uint8Array(32))), t = now();
      const device = browser ? 'Web browser' : /mac/i.test(String(b.device)) ? 'HexSketch for Mac' : /win/i.test(String(b.device)) ? 'HexSketch for Windows' : 'HexSketch on a computer';
      await db.prepare('INSERT INTO sessions (hash, account, device, created, seen) VALUES (?, ?, ?, ?, ?)').bind(await fingerprint(keys, 'session', token), a.id, device, t, t).run();
      await db.prepare('UPDATE accounts SET seen = ? WHERE id = ?').bind(t, a.id).run();
      return browser ? answer({ account: shown(a) }, 200, { 'Set-Cookie': cookie(token, SESSION_LASTS) }) : answer({ token, pass: await passFor(keys, a), account: shown(a) });
    };

    if (what === 'code') {
      const email = emailIn(b.email), t = now();
      if (!(await within(db, `ip ${await fingerprint(keys, 'ip', ip)}`, CODES_A_DAY, DAY))) throw new Refusal(429, 'Too many codes have been sent from here today: try again tomorrow');
      if (!(await within(db, `email ${await fingerprint(keys, 'email', email)}`, CODES_AN_HOUR, HOUR))) throw new Refusal(429, 'Too many codes have been sent to that address: try again in an hour');
      // Six digits, every one of them as likely as the next.
      let n: number; do { n = crypto.getRandomValues(new Uint32Array(1))[0]!; } while (n >= 4_294_000_000);
      const code = String(n % 1_000_000).padStart(6, '0');
      await db.prepare('INSERT INTO codes (email, hash, tries, until) VALUES (?1, ?2, 0, ?3) ON CONFLICT (email) DO UPDATE SET hash = ?2, tries = 0, until = ?3')
        .bind(email, await fingerprint(keys, 'code', `${email} ${code}`), t + CODE_LASTS).run();
      try { await env.EMAIL.send({ from: FROM, to: email, ...letter(code) }); } catch (err) {
        console.error('a code could not be sent:', (err as Error).message.replaceAll(email, '(address)'));
        throw new Refusal(502, 'The email could not be sent. Check the address, or try again in a few minutes');
      }
      // The same answer whether or not there is an account, so nobody can ask who has one.
      return answer({ ok: true });
    }

    if (what === 'verify') {
      const email = emailIn(b.email), code = typeof b.code === 'string' ? b.code.replace(/\D/g, '') : '';
      // Counted before it is looked at, in one step, so that many guesses at once are still counted.
      const sent = await db.prepare('UPDATE codes SET tries = tries + 1 WHERE email = ? AND until > ? AND tries < ? RETURNING hash').bind(email, now(), TRIES).first<{ hash: string }>();
      if (!sent) throw new Refusal(400, 'That code has run out: ask for a new one');
      if (sent.hash !== await fingerprint(keys, 'code', `${email} ${code}`)) throw new Refusal(400, 'That is not the code we sent: check the newest email');
      // Used up, and only by one of two that arrive together.
      if (!(await db.prepare('DELETE FROM codes WHERE email = ? AND hash = ?').bind(email, sent.hash).run()).meta.changes) throw new Refusal(400, 'That code has run out: ask for a new one');
      const a = await db.prepare('SELECT * FROM accounts WHERE email = ?').bind(email).first<Account>();
      return a ? await signIn(a) : answer({ ticket: await sealed(keys, 'ticket', { email }, TICKET_LASTS) });
    }

    if (what === 'create') {
      const { email } = await unsealed(keys, 'ticket', b.ticket), d = detailsIn(b), t = now();
      const a = await db.prepare('INSERT INTO accounts (id, email, name, institution, role, news, created, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (email) DO NOTHING RETURNING *')
        .bind(crypto.randomUUID(), email, d.name, d.institution, d.role, d.news, t, t).first<Account>();
      if (!a) throw new Refusal(409, 'There is an account for that address already: start again and sign in');
      return await signIn(a);
    }

    // The application, sent back from /connect. The grant alone is worth nothing: it is for
    // whoever knows the secret this challenge was made from (PKCE, RFC 7636), and only the application that asked does.
    if (what === 'exchange') {
      if (browser) throw new Refusal(403, 'forbidden');
      const { id, challenge } = await unsealed(keys, 'grant', b.code);
      if (typeof b.verifier !== 'string' || b64url(await crypto.subtle.digest('SHA-256', utf8(b.verifier))) !== challenge) throw new Refusal(400, 'That sign-in was for another HexSketch: try again');
      const a = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first<Account>();
      if (!a) throw new Refusal(400, 'There is no such account any more');
      return await signIn(a);
    }

    // Everything from here on is for somebody signed in.
    const token = browser
      ? (req.headers.get('Cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
      : /^Bearer (.+)$/.exec(req.headers.get('Authorization') ?? '')?.[1];
    const hash = token ? await fingerprint(keys, 'session', token) : '';
    const a = await db.prepare('SELECT a.* FROM accounts a JOIN sessions s ON s.account = a.id WHERE s.hash = ? AND s.seen > ?').bind(hash, now() - SESSION_LASTS).first<Account>();
    if (!a || a.blocked) throw new Refusal(401, a ? 'This account has been closed' : 'Sign in first', true);
    const devices = async () => (await db.prepare('SELECT device, created, seen, hash = ? AS here FROM sessions WHERE account = ? ORDER BY seen DESC').bind(hash, a.id).all<{ device: string; created: number; seen: number; here: number }>()).results;

    switch (what) {
      case 'me':
        return answer({ account: shown(a), devices: await devices() });
      case 'grant':
        if (!browser || typeof b.challenge !== 'string' || !/^[\w-]{43}$/.test(b.challenge)) throw new Refusal(400, 'bad request');
        return answer({ code: await sealed(keys, 'grant', { id: a.id, challenge: b.challenge }, GRANT_LASTS) });
      case 'pass': {
        const t = now();
        await db.prepare('UPDATE sessions SET seen = ? WHERE hash = ?').bind(t, hash).run();
        await db.prepare('UPDATE accounts SET seen = ? WHERE id = ?').bind(t, a.id).run();
        return answer({ pass: await passFor(keys, a), account: shown(a) });
      }
      case 'update': {
        const d = detailsIn(b);
        await db.prepare('UPDATE accounts SET name = ?, institution = ?, role = ?, news = ? WHERE id = ?').bind(d.name, d.institution, d.role, d.news, a.id).run();
        return answer({ account: shown({ ...a, ...d }) });
      }
      case 'signout':
        await (b.everywhere === true ? db.prepare('DELETE FROM sessions WHERE account = ?').bind(a.id) : db.prepare('DELETE FROM sessions WHERE hash = ?').bind(hash)).run();
        return answer({ ok: true }, 200, browser ? { 'Set-Cookie': cookie('', 0) } : {});
      case 'export':
        return answer({ account: { ...shown(a), lastSeen: a.seen }, devices: (await devices()).map(({ here: _, ...d }) => d) }, 200, { 'Content-Disposition': 'attachment; filename="hexsketch-account.json"' });
      case 'delete':
        // Its sessions go with it.
        await db.prepare('DELETE FROM accounts WHERE id = ?').bind(a.id).run();
        return answer({ ok: true }, 200, browser ? { 'Set-Cookie': cookie('', 0) } : {});
      default:
        throw new Refusal(404, 'not found');
    }
  } catch (err) {
    if (err instanceof Refusal) return answer({ error: err.message, ...(err.signedOut ? { signedOut: true } : {}) }, err.status);
    console.error('accounts:', (err as Error).message);
    return answer({ error: 'Something went wrong at hexsketch.com: try again in a few minutes' }, 500);
  }
}

/** Once a day: what has run out is deleted, not only ignored. */
export async function tidyAccounts(env: AccountsEnv): Promise<void> {
  const t = now();
  for (const [sql, before] of [['DELETE FROM codes WHERE until <= ?', t], ['DELETE FROM limits WHERE until <= ?', t], ['DELETE FROM sessions WHERE seen <= ?', t - SESSION_LASTS]] as const)
    await env.ACCOUNTS?.prepare(sql).bind(before).run();
}

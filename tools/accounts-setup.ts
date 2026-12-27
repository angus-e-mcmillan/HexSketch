/**
 * Put HexSketch accounts in place on Cloudflare, once. Log in first with
 * `npx wrangler login`. What is there already is left alone, so it can be run
 * again if something stopped it. docs/accounts.md says what comes after.
 *
 *   npm run accounts:setup
 *   npm run accounts:setup -- --new-key    also change the key passes are signed with:
 *                                          every copy of the application must then be updated
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const config = fileURLToPath(new URL('../apps/web/wrangler.jsonc', import.meta.url)), publicKey = fileURLToPath(new URL('../apps/desktop/src-tauri/account-key.pub', import.meta.url));
const NAME = 'hexsketch-accounts', SECRET = 'ACCOUNT_SIGNING_KEY', DOMAIN = 'hexsketch.com';

/** Run wrangler; `input` goes to it unseen, never onto the command line, where other programs could read it. */
function wrangler(args: string[], input?: string): { ok: boolean; out: string } {
  const r = spawnSync('npx', ['--yes', 'wrangler@4', ...args, '--config', config], { encoding: 'utf8', input: input ?? '', env: { ...process.env, CI: '1' }, shell: process.platform === 'win32' });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.status ? r.stderr ?? '' : ''}` };
}
const stop = (what: string, out: string): never => { console.error(`\n${what}\n\n${out.trim()}`); process.exit(1); };
const json = <T>(what: string, r: { ok: boolean; out: string }): T => {
  if (!r.ok) stop(what, r.out);
  try { return JSON.parse(r.out.slice(r.out.indexOf('['))) as T; } catch { return stop(what, r.out); }
};

// 1. The database.
const databases = () => json<{ name: string; uuid: string }[]>('The databases could not be listed. Are you logged in? (npx wrangler login)', wrangler(['d1', 'list', '--json']));
let id = databases().find((d) => d.name === NAME)?.uuid;
if (!id) {
  const made = wrangler(['d1', 'create', NAME]);
  if (!made.ok) stop('The database could not be made.', made.out);
  id = databases().find((d) => d.name === NAME)?.uuid ?? stop('The database was made but is not in the list: run this again in a minute.', made.out);
}
const before = readFileSync(config, 'utf8'), after = before.replace(/("database_name": "hexsketch-accounts", "database_id": ")[^"]*"/, `$1${id}"`);
if (!after.includes(id)) stop('apps/web/wrangler.jsonc has changed shape: put this database_id in it by hand.', id);
if (after !== before) writeFileSync(config, after);
console.log(`✓ database ${NAME}`);
const tables = wrangler(['d1', 'migrations', 'apply', NAME, '--remote']);
if (!tables.ok) stop('The tables could not be made.', tables.out);
console.log('✓ its tables');

// 2. The key. The secret half goes straight to Cloudflare and is kept nowhere else; the other goes into the application.
const has = json<{ name: string }[]>('The secrets could not be listed.', wrangler(['secret', 'list', '--format', 'json'])).some((s) => s.name === SECRET);
if (has && !process.argv.includes('--new-key')) console.log('✓ signing key (there already)');
else {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const b64 = async (format: 'pkcs8' | 'raw', key: CryptoKey) => Buffer.from(await crypto.subtle.exportKey(format, key)).toString('base64');
  const put = wrangler(['secret', 'put', SECRET], await b64('pkcs8', pair.privateKey));
  if (!put.ok) stop('The key could not be put in Cloudflare.', put.out);
  writeFileSync(publicKey, await b64('raw', pair.publicKey));
  console.log('✓ signing key, and its public half in apps/desktop/src-tauri/account-key.pub');
}

// 3. The post.
const mail = wrangler(['email', 'sending', 'enable', DOMAIN]);
if (mail.ok || /already/i.test(mail.out)) console.log(`✓ email from ${DOMAIN}`);
else console.log(`\n✗ Email from ${DOMAIN} is not on yet, and without it nobody gets a code. It needs the Workers Paid plan.\n  Turn it on in the Cloudflare dashboard (Compute > Email Service > Email Sending), then run this again.\n\n${mail.out.trim()}\n`);

console.log(`
Now:
  1. Commit apps/web/wrangler.jsonc and apps/desktop/src-tauri/account-key.pub. Neither is secret.
  2. npm run deploy:web
  3. Make an account at https://${DOMAIN}/signup
  4. Build the application again: one built before this does not know the key.`);
process.exit(mail.ok || /already/i.test(mail.out) ? 0 : 1);

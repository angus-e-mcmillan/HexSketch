/**
 * HexSketch accounts, for the owner. Reads and changes the live database with
 * wrangler (log in with `npx wrangler login`).
 *
 *   npm run accounts                         how many, and who they are
 *   npm run accounts -- list 20              the newest
 *   npm run accounts -- export people.csv    all of them, for a spreadsheet
 *   npm run accounts -- export news.csv --news   only those who asked for news by email
 *   npm run accounts -- block a@b.org        close an account (unblock opens it again)
 *   npm run accounts -- delete a@b.org       delete it and everything about it
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

type Row = Record<string, string | number | null>;
/** Text inside SQL. */
export const quoted = (s: string) => `'${s.replaceAll("'", "''")}'`;
/** People type what they like into these: nothing that would move the cursor or colour the terminal. */
const clean = (v: unknown) => String(v ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
/** One cell. A spreadsheet runs what starts with "=", "+", "-" or "@", so such a name is marked as text. */
export const cell = (v: unknown) => { const s = clean(v), safe = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[",]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };

function sql(command: string): Row[] {
  const out = execFileSync('npx', ['--yes', 'wrangler@4', 'd1', 'execute', 'hexsketch-accounts', '--remote', '--json', '--yes', '--config', 'apps/web/wrangler.jsonc', '--command', command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  return (JSON.parse(out.slice(out.indexOf('['))) as { results: Row[] }[])[0]!.results;
}
const day = (t: unknown) => new Date(Number(t) * 1000).toISOString().slice(0, 10);

function main([what = 'summary', arg = '', ...rest]: string[]): void {
  const now = Math.floor(Date.now() / 1000), week = now - 7 * 86400, month = now - 30 * 86400;
  if (what === 'summary') {
    const n = sql(`SELECT count(*) AS total, sum(created > ${week}) AS week, sum(seen > ${month}) AS active, sum(news) AS news, sum(blocked) AS blocked FROM accounts`)[0]!;
    console.log(`${n.total} accounts · ${n.week ?? 0} new this week · ${n.active ?? 0} active in the last 30 days · ${n.news ?? 0} want news · ${n.blocked ?? 0} closed\n`);
    for (const r of sql("SELECT coalesce(role, 'not said') AS role, count(*) AS n FROM accounts GROUP BY 1 ORDER BY 2 DESC")) console.log(`${String(r.n).padStart(6)}  ${r.role}`);
  } else if (what === 'list') {
    for (const a of sql(`SELECT * FROM accounts ORDER BY created DESC LIMIT ${Math.max(1, Math.floor(Number(arg)) || 20)}`)) console.log([day(a.created), clean(a.email), clean(a.name), clean(a.institution), clean(a.role), a.blocked ? 'CLOSED' : ''].filter(Boolean).join('  '));
  } else if (what === 'export' && arg) {
    const all = sql(`SELECT * FROM accounts ${rest.includes('--news') ? 'WHERE news = 1 AND blocked = 0' : ''} ORDER BY created`);
    writeFileSync(arg, ['email,name,institution,role,news,created,last seen,closed', ...all.map((a) => [a.email, a.name, a.institution, a.role, a.news ? 'yes' : '', day(a.created), day(a.seen), a.blocked ? 'yes' : ''].map(cell).join(','))].join('\r\n') + '\r\n', { mode: 0o600 });
    console.log(`${all.length} accounts in ${arg}. These are people's details: keep the file private, and delete it when you are done.`);
  } else if (['block', 'unblock', 'delete'].includes(what) && arg.includes('@')) {
    const where = `WHERE email = ${quoted(arg.trim().toLowerCase())} RETURNING email`;
    const hit = sql(what === 'delete' ? `DELETE FROM accounts ${where}` : `UPDATE accounts SET blocked = ${what === 'block' ? 1 : 0} ${where}`);
    console.log(hit.length ? `${clean(hit[0]!.email)}: ${{ block: 'closed. HexSketch stops for them the next time it reaches hexsketch.com', unblock: 'open again', delete: 'deleted' }[what as 'block']}` : `There is no account for ${arg}`);
    if (!hit.length) process.exitCode = 1;
  } else { console.error('npm run accounts -- [list N | export FILE [--news] | block EMAIL | unblock EMAIL | delete EMAIL]'); process.exitCode = 1; }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));

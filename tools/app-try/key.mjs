/**
 * Make a built application believe the stand-in hexsketch.com (accounts.mjs)
 * and nobody else, by putting its key in place of the real one, in a copy for
 * trying. The application itself has no setting for it: that would be a way in.
 *
 *   node tools/app-try/key.mjs <the program> <file with the stand-in's key>
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [program, keyFile] = process.argv.slice(2), was = readFileSync(new URL('../../apps/desktop/src-tauri/account-key.pub', import.meta.url), 'utf8').trim();
const bytes = readFileSync(program), key = Buffer.from(readFileSync(keyFile, 'utf8').trim());
let n = 0;
for (let at = bytes.indexOf(was); at >= 0; at = bytes.indexOf(was, at + 1)) { key.copy(bytes, at); n++; }
if (!n || key.length !== was.length) { console.error('the key is not in the program'); process.exit(1); }
writeFileSync(program, bytes);
console.log(`key changed in ${n} place${n > 1 ? 's' : ''}`);

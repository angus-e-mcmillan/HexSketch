// Install HexSketch on Windows from its installer and use it, as somebody would on the first day.
//   node try.mjs installer.exe out-dir path-to-playwright-core
// Keys are real ones, sent to the window in front; the page is only read, through the debugging port of WebView2.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [installer, outDir, playwright] = process.argv.slice(2).map((p) => resolve(p));
const { chromium } = createRequire(import.meta.url)(playwright);
const here = dirname(fileURLToPath(import.meta.url));
mkdirSync(outDir, { recursive: true });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const say = (what) => console.log(`\n=== ${what}`);
let bad = 0, pictures = 0;
const ok = (what, good, more = '') => { if (!good) bad++; console.log(`${good ? 'ok   ' : 'WRONG'} ${what}${!good && more ? `: ${more}` : ''}`); };
const run = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 180000 }); } catch (err) { return `failed: ${err.message}`; } };

const hands = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'hands.ps1')], { stdio: ['pipe', 'pipe', 'inherit'] });
const answers = createInterface({ input: hands.stdout })[Symbol.asyncIterator]();
const hand = async (what, more = {}) => { hands.stdin.write(`${JSON.stringify({ do: what, ...more })}\n`); return JSON.parse((await answers.next()).value); };
const shot = async (name) => {
  const to = join(outDir, `${String(++pictures).padStart(2, '0')}-${name}.jpg`);
  const r = await hand('shot', { to });
  if (!r.ok) return console.log(`no picture: ${name}: ${r.why}`);
  // Into the log as well as the artifact: the log can be read from anywhere.
  for (const part of readFileSync(to).toString('base64').match(/.{1,4000}/g)) console.log(`IMG ${String(pictures).padStart(2, '0')}-${name} ${part}`);
};
const keys = async (k, ms = 700) => { const r = await hand('keys', { keys: k }); if (!r.ok) console.log(`keys ${k}: ${r.why}`); await wait(ms); };
const title = async () => (await hand('title')).title;

let browser, page;
const exe = () => [process.env.ProgramFiles, join(process.env.LOCALAPPDATA, 'Programs'), process.env.LOCALAPPDATA].map((d) => join(d, 'HexSketch', 'hexsketch-desktop.exe')).find(existsSync);
const env = { ...process.env, HEXSKETCH_ACCOUNTS: 'http://127.0.0.1:8124', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9222' };
// Said in the registry too, for the whole machine: run by an administrator, as here, WebView2 heeds nothing else.
run('reg', ['add', 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', 'hexsketch-desktop.exe', '/t', 'REG_SZ', '/d', '--remote-debugging-port=9222', '/f']);
const start = async (more = {}, again = true, front = '.ask-ai') => {
  let why = 'no page'; page = undefined;
  spawn(exe(), [], { env: { ...env, ...more }, detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 60; i++) {
    await wait(500);
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:9222'); page = browser.contexts()[0].pages()[0]; if (page && await page.locator(front).count()) break; } catch (err) { why = err.message; }
  }
  // The debugging port is not always given on a machine's very first start of WebView2, though the application is up.
  if (!page && again) { console.log('starting it again: its page cannot be read'); await shot('unread'); run('taskkill', ['/F', '/IM', 'hexsketch-desktop.exe']); await wait(4000); return start(more, false, front); }
  if (!page) { console.log(run('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"name='msedgewebview2.exe'\" | Select-Object -First 1 -ExpandProperty CommandLine"])); await shot('no-page'); throw new Error(`the page could not be read: ${why}`); }
  // Playwright shows every page in light colours unless told not to: the point is to see what the application does.
  await page.emulateMedia({ colorScheme: null });
  await wait(1500);
  await hand('front');
};
const text = () => page.evaluate(() => document.body.innerText).catch((err) => `(${err.message})`);
const sees = async (s, ms = 4000) => { for (let t = 0; ; t += 250) { if ((await text()).includes(s)) return true; if (t >= ms) return false; await wait(250); } };
const gone = async (s, ms = 4000) => { for (let t = 0; ; t += 250) { if (!(await text()).includes(s)) return true; if (t >= ms) return false; await wait(250); } };
const alive = () => run('tasklist', ['/FI', 'IMAGENAME eq hexsketch-desktop.exe', '/NH']).split('\n').filter((l) => l.includes('hexsketch')).length;
const add = async (name) => { await keys('^k'); await keys(name); await keys('{ENTER}', 1200); };
// Answer "save your changes?" with no, wherever it is asked.
const dontSave = async () => {
  const b = page.getByRole('button', { name: /^Don.t Save$/ });
  if (await b.count().catch(() => 0)) { await b.first().click().catch(() => {}); return 'the page'; }
  for (const name of ['Don\u2019t Save', "Don't Save", 'No']) if ((await hand('press', { name })).ok) return 'a Windows box';
  return 'nobody asked';
};
const quit = async () => { await hand('front'); await keys('%{F4}', 1500); if (alive()) console.log(`asked by ${await dontSave()}`); await wait(2000); };

try {
  say('install');
  // Opened, and not touched again.
  const running = () => /hexsketch-desktop/.test(run('tasklist', ['/FI', 'IMAGENAME eq hexsketch-desktop.exe']));
  await shot('desktop'); // the first picture takes seconds
  const began = Date.now(), wizard = spawn(installer, [], { stdio: 'ignore' }); let closed = false; wizard.on('exit', () => { closed = true; });
  await wait(400); await shot('installer'); for (let i = 0; i < 60 && !(running() && closed); i++) await wait(500);
  ok('installed by opening it and nothing else', exe() && closed); console.log(exe()); ok('and HexSketch opens by itself', running(), `after ${Date.now() - began} ms`); console.log(`after ${Date.now() - began} ms`);
  await wait(4000); await shot('installed');
  ok('and a place in the Start menu', existsSync(join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'HexSketch.lnk')));
  const icon = join(process.env.USERPROFILE, 'Desktop', 'HexSketch.lnk'); ok('with an icon on the desktop', existsSync(icon)); if (existsSync(icon)) unlinkSync(icon);
  // Again, with HexSketch open: there may be a drawing in it.
  const second = spawn(installer, [], { stdio: 'ignore' }); await wait(5000); await shot('installer-again'); ok('one that is open is not closed without asking', running()); await keys('{ESC}', 1500); ok('nor if the answer is no', running()); second.kill(); await wait(1000);
  run('taskkill', ['/F', '/IM', 'hexsketch-desktop.exe']); await wait(1500);
  const third = spawn(installer, [], { stdio: 'ignore' }); let over = false; third.on('exit', () => { over = true; }); for (let i = 0; i < 60 && !(running() && over); i++) await wait(500);
  ok('and once it is closed, the new one takes its place', over && running()); ok('without the icon somebody threw away', !existsSync(icon)); run('taskkill', ['/F', '/IM', 'hexsketch-desktop.exe']); await wait(1500);
  say('an account');
  const site = spawn(process.execPath, ['--no-warnings', join(here, '..', 'app-try', 'accounts.mjs'), '8124', join(outDir, 'key.txt')], { stdio: 'inherit' }); await wait(2500);
  const code = async () => (await (await fetch('http://127.0.0.1:8124/try/outbox')).json()).at(-1).code;
  const signIn = async (email) => { await page.locator('.gate input').first().click(); await keys(`${email}{ENTER}`, 1800); await keys(await code(), 2000); };
  const off = async () => { run('taskkill', ['/F', '/IM', 'hexsketch-desktop.exe']); await wait(3000); };
  // As it is shipped: somebody else's server signs nobody in.
  await start({}, true, '.gate'); await hand('place', { x: 10, y: 10, w: 1000, h: 700 }); await shot('gate'); ok('it asks who you are before anything else', await sees('Sign in to HexSketch'));
  await keys('{ESC}{ESC}^k'); ok('with no way round it, and no editor behind it', await sees('Sign in to HexSketch') && !(await page.locator('.ask-ai').count()));
  const refused = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('open_dialog').then(() => 'opened', String)); ok('nor by asking the program underneath', /Sign in/.test(refused), refused);
  await signIn('pierre@example.org'); await keys('Pierre{ENTER}', 2500); await shot('stranger'); ok("a stranger's server signs nobody in", await sees('does not understand')); await off();
  // With the stand-in's key in place of the real one, the stand-in is hexsketch.com.
  console.log(run(process.execPath, [join(here, '..', 'app-try', 'key.mjs'), exe(), join(outDir, 'key.txt')]));
  await start({}, true, '.gate'); await signIn('marie@example.org'); await shot('gate-name'); ok('somebody new is asked their name', await sees('One last thing')); await keys('Marie Curie{ENTER}', 4000); ok('and then it opens', await page.locator('.ask-ai').count()); await off();

  say('open');
  await start(); await hand('place', { x: 10, y: 10, w: 1000, h: 700 }); await wait(800);
  console.log(await title()); await shot('first'); console.log((await text()).slice(-400));
  const skip = page.getByRole('button', { name: 'No, thanks' }); if (await skip.count()) await skip.first().click();
  ok('it is in front', (await title()).includes('HexSketch'), await title());

  say('draw, cut, paste, undo');
  await keys('^k'); await keys('caffeine'); await shot('quickadd'); await keys('{ENTER}', 1200); await shot('caffeine');
  ok('caffeine drawn, with its weight', await sees('194.19'));
  await keys('^x', 1200); ok('cut empties the sheet', await gone('194.19'));
  console.log('on the clipboard:', (await hand('clipboard')).formats?.join(', '));
  await keys('^v', 1200); ok('paste brings it back', await sees('194.19'));
  await keys('^z'); ok('undo', await gone('194.19'));
  await keys('^y'); ok('redo', await sees('194.19'));
  await keys('^k'); await keys('caffeine'); await keys('^a', 300); await keys('pyridine'); ok('Ctrl+A in quick add selects the words', await sees('Pyridine')); await shot('select-text'); await keys('{ESC}');
  await keys('%f'); await shot('menu'); ok('Alt+F opens the File menu', (await hand('menu')).open); await keys('{ESC}{ESC}'); await keys('%'); await keys('{RIGHT}{DOWN}'); await shot('menu-alt'); ok('Alt alone steps onto the bar', (await hand('menu')).open); await keys('{ESC}{ESC}{ESC}');
  await keys('^k'); ok('and the keyboard is back with the drawing after', await sees('close')); await keys('{ESC}');

  say('save');
  const file = join(homedir(), 'Documents', 'wintry.cdxml'); mkdirSync(dirname(file), { recursive: true }); rmSync(file, { force: true });
  await keys('^s', 3000); await shot('save'); console.log(await title()); await keys('^a', 300); await keys(file.replace(/[+^%~(){}[\]]/g, '{$&}'), 500); await keys('{ENTER}', 2500); await shot('saved');
  ok('a file was saved', existsSync(file)); const before = existsSync(file) ? statSync(file).size : 0;
  console.log(await title()); await add('indole'); const changed = await title(); await keys('^s', 2500); const after = await title();
  ok('Save writes the same file, without asking', existsSync(file) && statSync(file).size > before && after.includes('wintry'), `${changed} -> ${after}`);

  say('open from Explorer');
  const other = join(homedir(), 'Documents', 'landscape.cdxml'); run('cmd', ['/c', 'copy', '/y', join(here, '..', 'mac-try', 'a4-landscape.cdxml'), other]);
  // Windows has a use of its own for .cdxml (PowerShell's), so after an installation it asks, once, which program to use:
  // a window of its own that cannot be answered from here. What can be checked is that HexSketch is down for it.
  ok('Windows has HexSketch down for .cdxml', /hexsketch-desktop\.exe/.test(run('reg', ['query', 'HKCR\\ChemDraw XML\\shell\\open\\command', '/ve'])) && /ChemDraw XML/.test(run('reg', ['query', 'HKCR\\.cdxml', '/ve'])));
  run(exe(), [other]); await wait(3000); await shot('opened'); ok('a file opens in the window there is', alive() === 1 && (await title()).includes('landscape'), `${alive()} running, ${await title()}`);
  const mol = join(homedir(), 'Documents', 'water.mol'); writeFileSync(mol, '\n  try\n\n  1  0  0  0  0  0  0  0  0  0999 V2000\n    0.0000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\nM  END\n');
  await hand('minimise'); await wait(800); run('powershell', ['-NoProfile', '-Command', `Start-Process '${mol}'`]); await wait(4000); await shot('opened-mol'); console.log((await hand('windows')).windows?.join('\n'));
  ok('a double click on a .mol does too, and brings the window back from the taskbar', alive() === 1 && (await title()).includes('water'), await title());

  say('print and dark');
  await keys('^p', 5000); await shot('print'); await keys('{ESC}', 1500); await shot('after-print');
  // A sheet on its side: Edge would put the date and an address round it. For the eye, in the picture.
  run(exe(), [other]); await wait(3000); await keys('^p', 5000); await shot('print-landscape'); await keys('{ESC}', 1500);
  const theme = (v) => run('reg', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'AppsUseLightTheme', '/t', 'REG_DWORD', '/d', v, '/f']);
  theme('0'); await quit(); await start(); await hand('place', { x: 10, y: 10, w: 1000, h: 700 }); await wait(1500); await shot('dark'); theme('1');

  say('a crash');
  await add('aspirin'); await wait(4000); run('taskkill', ['/F', '/IM', 'hexsketch-desktop.exe']); await wait(2500); await start(); await shot('reopened');
  ok('the drawing is offered back', await sees('You left a drawing here')); await page.getByRole('button', { name: 'Restore' }).first().click().catch(() => {}); ok('and comes back', await sees('180.16')); await shot('restored');
  await hand('front'); await keys('%{F4}', 1800); await shot('closing'); ok('closing asks', alive() === 1); console.log(`asked by ${await dontSave()}`); await wait(2500); ok('and then closes', alive() === 0);

  say('a chat, with a pretend OpenRouter on this computer');
  const pretend = spawn(process.execPath, [join(here, '..', 'app-try', 'openrouter.mjs'), '8123'], { stdio: 'ignore' }); await wait(1000);
  const seen = async () => (await fetch('http://127.0.0.1:8123/seen')).json();
  const stand = { HEXSKETCH_OPENROUTER: 'http://127.0.0.1:8123/api/v1' };
  await start(stand); await hand('place', { x: 10, y: 10, w: 1000, h: 700 }); await page.locator('.ask-ai').click(); await wait(2000);
  if (!(await seen()).some((s) => s.asked === 'the models')) ok('the pretend OpenRouter is used', false);
  else {
    await page.locator('.chat summary').click(); await page.locator('.chat .key input').click(); await shot('sign-in'); await keys('not-a-real-key{ENTER}', 1500);
    ok('a key is taken', await sees('Sign out'));
    await quit(); await start(stand); await page.locator('.ask-ai').click(); await wait(2000); ok('and kept in Credential Manager', await sees('Sign out'));
    const ask = async (words, ms) => { await page.locator('.compose textarea').click(); await keys(`${words}{ENTER}`, ms); };
    await ask('draw ethanol', 3500); await shot('chat-drew'); ok('the chat draws', await sees('46.07')); ok('and its symbols arrive whole', await sees('ΔH‡ →'));
    await ask('slow please', 3000); await page.locator('.compose button').click(); ok('Stop ends it quietly', await sees('Stopped')); await wait(800);
    ok('and OpenRouter is let go', (await seen()).some((s) => s.asked === 'slow please' && s.ended === 'cut short')); await shot('chat-stopped');
    await ask('broken', 2500); await shot('chat-broken'); ok('a lost connection is said in words', await sees('was lost part way'));
    await page.locator('.again').click().catch(() => {}); ok('Try again answers', await gone('was lost part way')); ok('without the half reply', await gone('This will stop in the')); await wait(2000);
    await ask('slow again', 1500); await keys('next question{ENTER}', 800); ok('Enter does not cut an answer short', await sees('Still answering') && !(await seen()).some((s) => s.asked === 'slow again' && s.ended === 'cut short')); await page.locator('.compose button').click(); await wait(800); await page.locator('.compose textarea').fill('');
    await ask('refuse', 2500); await shot('chat-refused'); ok('a refused key brings the sign-in back, and says why', await sees('Sign in with OpenRouter') && await sees('no longer accepts'));
    console.log(JSON.stringify(await seen()));
  }
  await quit(); pretend.kill(); ok('quit', alive() === 0);

  say('signing out, and a closed account');
  await start(); await hand('front'); await keys('%h', 600); await shot('help-menu'); await keys('{UP}', 200); await keys('{ENTER}', 2000); await dontSave(); await shot('signed-out'); ok('signing out shuts it', await sees('Sign in to HexSketch'));
  await page.getByRole('button', { name: 'Sign in with your browser' }).click(); await wait(5000); await shot('browser');
  const sent = /http:\/\/127\.0\.0\.1:8124\/connect#[\w=&-]+/.exec(run('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*connect#port*" -and $_.Name -notlike "powershell*" } | ForEach-Object { $_.CommandLine }']))?.[0]; console.log(`the browser was sent to ${sent?.split('&')[0]}`);
  if (sent) { console.log(run(process.execPath, [join(here, '..', 'app-try', 'browser.mjs'), sent, 'pierre@example.org'])); await wait(2500); await shot('from-browser'); ok('signing in with the browser opens it', !(await page.locator('.gate').count()));
    // The browser would take the keys meant for HexSketch.
    run('taskkill', ['/F', '/IM', 'msedge.exe']); await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('account_sign_out')); await off(); await start({}, true, '.gate'); await hand('front'); }
  await signIn('marie@example.org'); await shot('signed-in-again'); ok('and signing in opens it again, with no name asked', !(await page.locator('.gate').count())); await quit();
  await fetch('http://127.0.0.1:8124/try/block?email=marie@example.org', { method: 'POST' }); await start(); await wait(1500); await shot('closed-account'); ok('a closed account shuts it at the next start', await sees('You were signed out')); await off(); site.kill();

  say('uninstall');
  const un = join(dirname(exe()), 'uninstall.exe'); run(un, ['/S']); for (let i = 0; i < 20 && exe(); i++) await wait(1000);
  ok('uninstalls', !exe()); ok('and leaves the drawings alone', existsSync(file));
} catch (err) { bad++; console.log(`WRONG it stopped: ${err.stack}`); await shot('stopped'); }
console.log(`\n${bad} wrong`);
hands.kill(); process.exit(0);

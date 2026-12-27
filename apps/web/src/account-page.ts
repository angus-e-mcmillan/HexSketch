import { accountForm, detailFields, el, type AccountBackend } from './account-form.ts';
import { download, steps } from './download.ts';
import { reasonOf } from './reason.ts';
import { INSTALLER, system } from './system.ts';

/** hexsketch.com/signup, /account and /connect. The sign-in itself is a cookie this script cannot read (../accounts.ts). */
interface Account { email: string; name: string; institution: string | null; role: string | null; news: boolean; created: number }
interface Device { device: string; created: number; seen: number; here: number }

const main = document.getElementById('account')!, page = main.dataset.page as 'signup' | 'account' | 'connect';
const signingUp = page === 'signup', connecting = page === 'connect';

async function ask<T>(what: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/account/${what}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Error('Could not reach hexsketch.com: check your connection and try again'); }
  const said = await r.json().catch(() => null) as { error?: string } | null;
  if (!r.ok || !said) throw Object.assign(new Error(said?.error ?? `hexsketch.com did not answer properly (${r.status}): try again in a few minutes`), { status: r.status });
  return said as T;
}
const backend: AccountBackend = {
  code: async (email) => { await ask('code', { email }); },
  verify: (email, code) => ask('verify', { email, code }),
  create: async (ticket, details) => { await ask('create', { ticket, ...details }); },
};

const day = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

function signIn(): void {
  const privacy = el('p', { class: 'small' }, 'We use your address to sign you in. ', el('a', { href: '/privacy' }, 'What we keep, and why'));
  accountForm(main, backend, {
    title: signingUp ? 'Create your free account' : connecting ? 'Sign in to HexSketch' : 'Sign in',
    intro: signingUp ? 'No password: we email you a code. Been here before? The same steps sign you in.' : 'New here? This creates your free account. There is no password: we email you a code.',
    privacy, done: () => { if (signingUp) ready(); else if (connecting) goBack().catch((err) => { main.replaceChildren(el('p', {}, reasonOf(err))); }); else void show(); },
  });
}

/** Signed up: what they came for, already on its way. */
function ready(): void {
  main.classList.remove('centre');
  const title = el('h1', { tabIndex: -1 }, 'Your account is ready');
  main.replaceChildren(title, ...(system
    ? [el('p', { class: 'lead' }, 'HexSketch is downloading. If nothing happened, ', el('a', { href: INSTALLER[system] }, 'download it here'), '.'), steps(system)]
    : [el('p', { class: 'lead' }, 'HexSketch runs on Mac and Windows: open hexsketch.com/download there. On this device you can draw in your browser.'), el('div', { class: 'row' }, el('a', { class: 'button', href: '/' }, 'Draw online'))]));
  title.focus();
  if (system) download(system);
}

/** What HexSketch on this computer sent with the browser: where it is listening, and what to seal the answer with. Nothing, if it was not HexSketch. */
const asked = (() => {
  const q = new URLSearchParams(location.hash.slice(1)), port = Number(q.get('port')), challenge = q.get('challenge') ?? '', state = q.get('state') ?? '';
  return Number.isInteger(port) && port > 1023 && port < 65536 && /^[\w-]{43}$/.test(challenge) && /^[\w-]{16,64}$/.test(state) ? { port, challenge, state } : null;
})();

/** Signed in here, and so there: the application is on this very computer, and only it can use what is sent. */
async function goBack(): Promise<void> {
  const { port, challenge, state } = asked!;
  const { code } = await ask<{ code: string }>('grant', { challenge });
  location.replace(`http://127.0.0.1:${port}/callback?${new URLSearchParams({ code, state })}`);
}

async function connect(): Promise<void> {
  if (!asked) {
    main.replaceChildren(el('div', { class: 'account-form' }, el('h1', {}, 'Start in HexSketch'), el('p', { class: 'intro' }, 'Open HexSketch on your computer and choose “Sign in with your browser”.'), el('a', { class: 'go plain', href: '/download' }, 'Get HexSketch')));
    return;
  }
  let account: Account;
  try { ({ account } = await ask<{ account: Account }>('me')); } catch (err) {
    if ((err as { status?: number }).status === 401) return signIn();
    main.replaceChildren(el('p', {}, reasonOf(err)));
    return;
  }
  // Asked, and not just done: a page that opens by itself should not sign anybody in anywhere.
  const told = el('p', { class: 'told' }), go = el('button', { type: 'button', class: 'go' }, `Continue as ${account.name}`), other = el('button', { type: 'button', class: 'link' }, 'Use another account');
  told.setAttribute('role', 'status');
  go.addEventListener('click', async () => { go.disabled = true; try { await goBack(); } catch (err) { told.textContent = reasonOf(err); told.classList.add('bad'); go.disabled = false; } });
  other.addEventListener('click', async () => { await ask('signout', {}).catch(() => {}); signIn(); });
  main.replaceChildren(el('div', { class: 'account-form' }, el('h1', {}, 'Open HexSketch'), el('p', { class: 'intro' }, 'HexSketch on this computer will be signed in as ', el('strong', {}, account.email), '.'), go, told, el('p', { class: 'foot' }, other)));
  go.focus();
}

async function show(): Promise<void> {
  let it: { account: Account; devices: Device[] };
  try { it = await ask('me'); } catch (err) {
    if ((err as { status?: number }).status === 401) return signIn();
    main.replaceChildren(el('p', {}, reasonOf(err)));
    return;
  }
  const { account, devices } = it;
  main.classList.remove('centre');

  const d = detailFields({ name: account.name, institution: account.institution ?? '', role: account.role ?? '', news: account.news });
  const told = el('p', { class: 'told' }); told.setAttribute('role', 'status');
  const say = (t: string, bad = false) => { told.textContent = t; told.classList.toggle('bad', bad); };
  const form = el('form', { class: 'account-form', noValidate: true }, ...d.parts, el('button', { type: 'submit', class: 'go' }, 'Save changes'), told);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); say('');
    try { await ask('update', d.read()); say('Saved'); } catch (err) { say(reasonOf(err), true); }
  });

  const button = (label: string, kind: string, run: () => Promise<void>) => {
    const b = el('button', { type: 'button', class: `button ${kind}` }, label);
    b.addEventListener('click', async () => { b.disabled = true; try { await run(); } catch (err) { say(reasonOf(err), true); told.scrollIntoView({ block: 'center' }); } finally { b.disabled = false; } });
    return b;
  };
  const remove = button('Delete my account…', 'danger', async () => {
    if (!confirm(`Delete the HexSketch account for ${account.email}?\n\nIt is deleted at once and cannot be brought back. HexSketch on your computers will ask you to sign in again. Your drawings are on your own computer and are not touched.`)) return;
    await ask('delete', {});
    main.replaceChildren(el('h1', {}, 'Your account is deleted'), el('p', { class: 'lead' }, 'Nothing about you is left in it. You can still draw in your browser, with no account.'), el('div', { class: 'row' }, el('a', { class: 'button plain', href: '/' }, 'Draw online')));
  });

  main.replaceChildren(
    el('h1', {}, 'Your account'), el('p', { class: 'lead' }, `${account.email} · since ${day(account.created)}`),
    el('div', { class: 'row' }, el('a', { class: 'button', href: '/download' }, 'Download HexSketch'), button('Sign out', 'plain', async () => { await ask('signout', {}); signOut(); })),
    el('h2', {}, 'About you'), form,
    el('h2', {}, 'Where you are signed in'),
    el('ul', { class: 'devices' }, ...devices.map((x) => el('li', {}, el('span', {}, x.device, ...(x.here ? [' (this one)'] : [])), el('span', { class: 'muted' }, `last used ${day(x.seen)}`)))),
    el('div', { class: 'row' }, button('Sign out everywhere', 'plain', async () => { await ask('signout', { everywhere: true }); signOut(); })),
    el('h2', {}, 'Your data'),
    el('p', { class: 'muted' }, 'What you see on this page is everything we keep about you. ', el('a', { href: '/privacy' }, 'Privacy')),
    el('div', { class: 'row' }, el('a', { class: 'button plain', href: '/api/account/export', download: 'hexsketch-account.json' }, 'Download my data'), remove));
}
function signOut(): void { main.classList.add('centre'); signIn(); }

if (connecting) void connect(); else if (signingUp) ask('me').then(() => { location.replace('/account'); }, signIn); else void show();

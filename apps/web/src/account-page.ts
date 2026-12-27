import { accountForm, detailFields, el, type AccountBackend } from './account-form.ts';
import { reasonOf } from './reason.ts';

/** hexsketch.com/signup and /account. The sign-in itself is a cookie this script cannot read (../accounts.ts). */
interface Account { email: string; name: string; institution: string | null; role: string | null; news: boolean; created: number }
interface Device { device: string; created: number; seen: number; here: number }

const main = document.getElementById('account')!, signingUp = main.dataset.page === 'signup';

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
    title: signingUp ? 'Create your free account' : 'Sign in',
    intro: signingUp ? 'HexSketch is free. No password: we email you a code. Already have an account? This signs you in.' : 'We email you a code: there is no password. New here? This creates your free account.',
    privacy, done: () => { if (signingUp) ready(); else void show(); },
  });
}

/** Signed up: what they came for. */
function ready(): void {
  main.classList.remove('centre');
  main.replaceChildren(el('h1', {}, 'Your account is ready'),
    el('p', { class: 'lead' }, 'Now get HexSketch for your computer, and sign in there with the same email address.'),
    el('div', { class: 'row' }, el('a', { class: 'button', href: '/download' }, 'Download HexSketch'), el('a', { class: 'button plain', href: '/account' }, 'See your account')));
  main.querySelector('a')!.focus();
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

if (signingUp) ask('me').then(() => { location.replace('/account'); }, signIn); else void show();

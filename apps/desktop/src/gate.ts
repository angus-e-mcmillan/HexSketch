import { openUrl } from '@tauri-apps/plugin-opener';
import { accountForm, el } from '@hexsketch/web/account-form';
import { applyAppearance, onSystemAppearance, savedAppearance } from '@hexsketch/web/theme';
import * as native from './native.ts';

/**
 * The HexSketch account the application needs.
 *
 * What keeps the application shut is on the Rust side, which answers the
 * window's commands only while there is a good pass (src-tauri/src/account.rs).
 * This is the part people see: signing in, before the editor is loaded and
 * again over the top of it if the sign-in comes to an end, so that whatever
 * was being drawn is still there afterwards.
 */

/** Whether the sign-in is showing, and so nothing behind it is to be used. */
export const shut = (): boolean => !!document.querySelector('dialog.gate');

/** Resolves once somebody is signed in: at once, if they already are. `now` is how things stand, where that has just been asked. */
export async function enter(now?: native.AccountStatus): Promise<void> {
  if (now) return show(now);
  now = await native.accountStatus();
  if (now.signedIn) return;
  // Somebody is, but not for much longer than thirty days without a word from hexsketch.com. It may only need asking.
  if (now.email) now = await native.accountRenew().catch(() => now!);
  if (!now.signedIn) await show(now);
}

function show(now: native.AccountStatus): Promise<void> {
  const before = document.activeElement;
  const told = el('p', { class: 'why', hidden: !now.why }, now.why ?? ''), steps = el('div');
  const gate = el('dialog', { class: 'gate' }, el('div', { class: 'gate-card' },
    el('img', { src: './favicon.svg', alt: '', width: 52, height: 52 }), told, steps));
  // Before the editor is up there is nobody else to dress the window.
  if (!document.documentElement.dataset.theme) {
    applyAppearance(savedAppearance());
    onSystemAppearance(() => { if (gate.isConnected) applyAppearance(savedAppearance()); });
  }
  gate.setAttribute('aria-label', 'Sign in to HexSketch');
  document.body.append(gate);
  gate.showModal();
  void native.showMenu(false);
  return new Promise((resolve) => {
    let done = false;
    // There is nothing behind it to go back to.
    gate.addEventListener('cancel', (e) => e.preventDefault());
    gate.addEventListener('close', () => { if (!done) gate.showModal(); });
    const open = () => {
      done = true; gate.close(); gate.remove(); void native.showMenu(true);
      if (before instanceof HTMLElement) before.focus();
      resolve();
    };

    const form = () => {
      const privacy = el('p', { class: 'small' }, 'HexSketch is free, and needs an account. Your drawings stay on this computer. '), link = el('a', { href: 'https://hexsketch.com/privacy' }, 'What we keep, and why');
      link.addEventListener('click', (e) => { e.preventDefault(); void openUrl(link.href).catch(() => {}); });
      privacy.append(link);
      accountForm(steps, {
        code: native.accountCode,
        verify: async (email, code) => ({ ticket: await native.accountVerify(email, code) }),
        create: native.accountCreate,
      }, { title: 'Sign in to HexSketch', intro: 'New here? This creates your free account. No password: we email you a code.', privacy, done: open,
        open: (url) => { void openUrl(url).catch(() => {}); },
        nameHere: native.accountUser,
        other: { label: 'Sign in with your browser', waiting: 'Finish signing in on the page that has just opened. HexSketch opens as soon as you do.', run: native.accountBrowser },
      });
    };

    if (!now.email || !now.why || !/again/.test(now.why)) { form(); return; }
    // Still signed in, only out of touch: no need for a code, only for a connection.
    const again = el('button', { type: 'button', class: 'go' }, 'Try again'), other = el('button', { type: 'button', class: 'link' }, 'Sign in another way');
    again.addEventListener('click', async () => {
      again.disabled = true;
      const next = await native.accountRenew().catch(() => now);
      again.disabled = false;
      if (next.signedIn) { open(); return; }
      told.textContent = next.why ?? ''; told.hidden = !next.why;
      if (!next.why || !/again/.test(next.why)) form();
    });
    other.addEventListener('click', () => { told.hidden = true; form(); });
    steps.append(el('div', { class: 'account-form' }, el('h1', {}, 'HexSketch is out of touch'), el('p', { class: 'intro' }, 'Signed in as ', el('strong', {}, now.email)), again, el('p', { class: 'foot' }, other)));
    again.focus();
  });
}

/** Ask hexsketch.com now and once a day whether the sign-in still stands; `ended` runs when it does not. */
export function keepUp(ended: (now: native.AccountStatus) => void): void {
  const ask = async () => {
    if (shut()) return;
    const now = await native.accountRenew().catch(() => null);
    if (now && !now.signedIn) ended(now);
  };
  void ask();
  setInterval(() => { void ask(); }, 24 * 60 * 60 * 1000);
}

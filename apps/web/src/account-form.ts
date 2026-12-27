import './account.css';
import { reasonOf } from './reason.ts';
import { guessName, mailOf } from './who.ts';

/**
 * Signing in to HexSketch, or signing up: the same few steps, because the only
 * difference is whether we have met the address before. hexsketch.com shows it
 * on /signup and /account, and the desktop application over its window.
 */
export interface Details { name: string; institution: string; role: string; news: boolean }
export interface AccountBackend {
  /** Send a code to this address. */
  code(email: string): Promise<void>;
  /** Signs in, unless the address is new: then a ticket comes back, to make an account with. */
  verify(email: string, code: string): Promise<{ ticket?: string | null }>;
  create(ticket: string, details: Details): Promise<void>;
}

/** apps/web/accounts.ts takes these and no others. */
export const ROLES: [string, string][] = [['student', 'Student'], ['academic', 'Academic research'], ['teacher', 'Teaching'], ['industry', 'Industry'], ['other', 'Something else']];

/** Text goes in as text: nothing here is ever read as markup. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const { class: name, ...rest } = props, e = Object.assign(document.createElement(tag), rest);
  if (name) e.className = name;
  e.append(...children);
  return e;
}

let ids = 0;
/** A label, a box and room for a word of help. */
export function field(label: string, box: HTMLElement, note = ''): HTMLElement {
  box.id = `account-${++ids}`;
  return el('div', { class: 'field' }, el('label', { htmlFor: box.id }, label, ...(note ? [el('span', { class: 'note' }, note)] : [])), box);
}
export function detailFields(d: Partial<Details> = {}) {
  const name = el('input', { type: 'text', autocomplete: 'name', maxLength: 100, required: true, value: d.name ?? '' });
  const institution = el('input', { type: 'text', autocomplete: 'organization', maxLength: 150, value: d.institution ?? '' });
  const role = el('select', {}, el('option', { value: '' }, 'Choose…'), ...ROLES.map(([value, label]) => el('option', { value }, label)));
  role.value = d.role ?? '';
  const news = el('input', { type: 'checkbox', checked: d.news ?? false });
  return {
    parts: [field('Your name', name), field('Institution or company', institution, 'optional'), field('What you do', role, 'optional'),
      el('label', { class: 'tick' }, news, 'Email me now and then about new versions of HexSketch')],
    name, read: (): Details => ({ name: name.value, institution: institution.value, role: role.value, news: news.checked }),
  };
}

export interface FormOptions {
  title: string; intro: string; privacy: HTMLElement;
  /** Opens a page in a browser, where a link would not. */
  open?(url: string): void;
  /** What this computer calls its user, to save them typing it. */
  nameHere?(): Promise<string | null>;
  /** Another way in, offered under the first: resolves to whether it worked. */
  other?: { label: string; waiting: string; run(): Promise<boolean> };
  done(): void;
}

/** Show the steps in `root`, from the email address on. */
export function accountForm(root: HTMLElement, backend: AccountBackend, opts: FormOptions): void {
  let email = '';

  /** One step: a form that says what went wrong, and cannot be sent twice at once. */
  function step(title: string, intro: (Node | string)[], parts: Node[], button: string, focus: HTMLElement, send: () => Promise<void>, foot: Node[] = []): { form: HTMLFormElement; say(t: string, bad?: boolean): void } {
    const go = el('button', { type: 'submit', class: 'go' }, button), told = el('p', { class: 'told' });
    told.setAttribute('role', 'status');
    const say = (t: string, bad = false) => { told.textContent = t; told.classList.toggle('bad', bad); };
    const form = el('form', { class: 'account-form', noValidate: true }, el('h1', {}, title), el('p', { class: 'intro' }, ...intro), ...parts, go, told, ...foot);
    let busy = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true; form.classList.add('busy'); form.setAttribute('aria-busy', 'true'); say('');
      try { await send(); } catch (err) {
        say(reasonOf(err), true);
        if (form.isConnected) focus.focus();
        if (focus instanceof HTMLInputElement) focus.select();
      } finally { busy = false; form.classList.remove('busy'); form.removeAttribute('aria-busy'); }
    });
    root.replaceChildren(form);
    focus.focus();
    return { form, say };
  }

  const link = (text: string, run: () => void) => { const b = el('button', { type: 'button', class: 'link' }, text); b.addEventListener('click', run); return b; };

  const askEmail = () => {
    const box = el('input', { type: 'email', autocomplete: 'email', maxLength: 254, spellcheck: false, value: email, placeholder: 'you@university.edu' });
    box.autocapitalize = 'off';
    const other = opts.other && el('button', { type: 'button', class: 'go plain' }, opts.other.label);
    other?.addEventListener('click', askOther);
    step(opts.title, [opts.intro], [field('Email address', box)], 'Continue', box, async () => {
      email = box.value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('That does not look like an email address');
      await backend.code(email);
      askCode();
    }, [...(other ? [el('div', { class: 'or' }, 'or'), other] : []), opts.privacy]);
  };

  /** Waiting on a browser, which may never come back: the way out is always there. */
  const askOther = () => {
    const { label, waiting, run } = opts.other!;
    const told = el('p', { class: 'told' }), back = link('Use an email address instead', askEmail), again = link('Open it again', askOther);
    told.setAttribute('role', 'status');
    const here = el('div', { class: 'account-form' }, el('h1', {}, 'Continue in your browser'), el('p', { class: 'intro' }, waiting), told, el('p', { class: 'foot' }, back, again));
    root.replaceChildren(here);
    again.focus();
    run().then((good) => {
      if (!here.isConnected) return;
      if (good) opts.done(); else told.textContent = `Nothing came back. ${label} again, or use an email address`;
    }, (err) => { told.textContent = reasonOf(err); told.classList.add('bad'); });
  };

  const askCode = () => {
    const box = el('input', { type: 'text', inputMode: 'numeric', autocomplete: 'one-time-code', class: 'code', maxLength: 9, spellcheck: false });
    const mail = mailOf(email), inbox = mail && el('a', { class: 'go plain', href: mail[2], target: '_blank', rel: 'noopener' }, `Open ${mail[1]}`);
    if (opts.open) inbox?.addEventListener('click', (e) => { e.preventDefault(); opts.open!(mail![2]); });
    const again = link('Send another code', async () => {
      again.disabled = true;
      try { await backend.code(email); say('Another code is on its way. Only the newest one works'); box.value = ''; } catch (err) { say(reasonOf(err), true); }
      box.focus();
      // The first may only be slow.
      setTimeout(() => { again.disabled = false; }, 20_000);
    });
    const { form, say } = step('Check your email', ['We sent a six-digit code to ', el('strong', {}, email), '. It is in the subject line.'], [field('Code', box)], 'Continue', box, async () => {
      const code = box.value.replace(/\D/g, '');
      if (code.length !== 6) throw new Error('The code is six digits long');
      const { ticket } = await backend.verify(email, code);
      if (ticket) askDetails(ticket); else opts.done();
    }, [...(inbox ? [inbox] : []), el('p', { class: 'foot' }, again, link('Use another address', askEmail)), el('p', { class: 'small' }, 'Nothing after a minute? Look in junk mail.')]);
    // Pasted with the words round it, as somebody in a hurry copies it.
    box.addEventListener('paste', (e) => {
      const code = /(?<!\d)\d{3}\s?\d{3}(?!\d)/.exec(e.clipboardData?.getData('text') ?? '')?.[0];
      if (code) { e.preventDefault(); box.value = code; form.requestSubmit(); }
    });
    // The sixth digit is as good as pressing the button.
    box.addEventListener('input', () => { if (box.value.replace(/\D/g, '').length === 6) form.requestSubmit(); });
  };

  const askDetails = (ticket: string) => {
    const d = detailFields({ name: guessName(email) });
    // Filled in, and picked out so that typing puts another in its place. The computer's answer can come late: never over anything typed.
    const guessed = d.name.value;
    void opts.nameHere?.().then((here) => { if (d.name.value === guessed && d.name.isConnected) { d.name.value = guessName(email, here); d.name.select(); } }, () => {});
    step('One last thing', ['Your name, and your free account is ready.'], d.parts, 'Create my account', d.name, async () => {
      const details = d.read();
      if (!details.name.trim()) throw new Error('Please give your name');
      await backend.create(ticket, details);
      opts.done();
    });
    d.name.select();
  };

  askEmail();
}

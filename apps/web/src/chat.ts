import { play } from './sound.ts';
import './chat.css';
import { writeCdxml } from '@hexsketch/core';
import { analyze, compare, convert, drawingSummary, link, name, validate } from '@hexsketch/agent';
import { findStructure, needsAnotherTurn, pageTools, prepare, prepareSteps, safetyOf, textOf, HIGHLIGHTS, PAGE_INSTRUCTIONS, SHOWN_NEXT, type Show } from '../../../packages/hexsketch/src/toolkit.ts';
import { createAiLayer, formatted, type AiLayer } from './ai.ts';
import type { AppApi } from './app.ts';
import * as browser from './openrouter.ts';
import { reasonOf } from './reason.ts';
import { fitHistory, fitToSend } from './history.ts';

/**
 * Where the chat gets its model from. The website talks to OpenRouter from the
 * page itself; the desktop app hands the same calls to Rust, so the key never
 * enters the webview and sign-in comes back to the machine rather than to a
 * website. Everything else about the chat -- the tools, the instructions, the
 * rounds, what is shown -- is the same either way.
 */
export interface ChatBackend extends Pick<typeof browser, 'apiKey' | 'setApiKey' | 'onKeyChange' | 'signIn' | 'toolModels' | 'suggested' | 'complete'> {
  /** Whether a failure means the key itself is no longer good. */
  readonly isSignedOut: (err: unknown) => boolean;
  /** What to say when sign-in could not even be started. */
  readonly signInProblem: string;
  /** Where the key is kept, for the small print under the sign-in. */
  readonly keyNote: string;
}

const inThePage: ChatBackend = {
  ...browser,
  isSignedOut: (err) => err instanceof browser.OpenRouterError && err.signOut,
  signInProblem: 'Your browser blocked the sign-in window: allow pop-ups for hexsketch.com, or paste a key',
  keyNote: 'Your messages and your drawing go from this browser to OpenRouter and the model you pick, not to HexSketch. The key stays in this browser.',
};

/**
 * Ask AI: a chat beside the editor on hexsketch.com. The model (any on
 * OpenRouter, on the user's own account) works the editor with the same
 * tools, instructions and display as in Claude (packages/hexsketch/src/
 * toolkit.ts, ai.ts); they run here, in the page. Loaded only when the user
 * first opens it.
 */

const MODEL = 'hexsketch.aiModel';
/** Tool rounds per message before the model has to answer. */
const MAX_ROUNDS = 10;


const tools = pageTools();
/** A reply's "**yellow**" in that highlight's colour, as in Notes. */
const COLOURS = new Map<string, string>(HIGHLIGHTS.map((h) => [h.name, h.color]));
/** What each tool is doing, for the line the chat shows while it works. */
const DOING: Record<string, string> = {
  show_in_sketcher: 'Drawing in the editor', read_sketcher: 'Reading your drawing', find_structure: 'Looking it up in PubChem', name_structure: 'Naming',
  analyze_structure: 'Analysing', validate_structure: 'Checking a structure', compare_structures: 'Comparing', convert_structure: 'Converting',
};

let chat: Chat | null = null;

/** Open the chat, or close it if it is open. */
export function toggleChat(ui: AppApi, backend: ChatBackend = inThePage): void {
  chat ??= new Chat(ui, backend);
  chat.toggle();
}

class Chat {
  private readonly el = document.createElement('aside');
  private readonly list: HTMLOListElement;
  private readonly input: HTMLTextAreaElement;
  private readonly sendButton: HTMLButtonElement;
  private readonly model: HTMLSelectElement;
  private readonly ai: AiLayer;
  private messages: browser.Message[] = [{ role: 'system', content: PAGE_INSTRUCTIONS }];
  /** The drawing as the model last saw it, so a message only carries it when it has changed. */
  private lastSeen: string | null = null;
  private busy: AbortController | null = null;
  /** Takes away the status line of the turn under way. */
  private stopStatus = () => {};
  private readonly ui: AppApi;
  private readonly or: ChatBackend;

  constructor(ui: AppApi, backend: ChatBackend) {
    this.ui = ui;
    this.or = backend;
    this.ai = createAiLayer(ui);
    this.el.className = 'chat';
    this.el.setAttribute('aria-label', 'Ask AI');
    this.el.innerHTML = `
      <header><span class="title">Ask AI</span><select class="model" aria-label="Model"></select>
        <button type="button" class="new" title="New chat">New</button><button type="button" class="close" title="Close" aria-label="Close">×</button></header>
      <section class="signin">
        <p><strong>Talk to an AI about your structures.</strong> It sees what you draw, and answers by drawing: highlights, labels, reactions and mechanisms, right here in the editor.</p>
        <p>The chat runs on <a href="https://openrouter.ai" target="_blank" rel="noopener">OpenRouter</a>: one account for Claude, GPT, Gemini and open models. You pay OpenRouter for what you use, usually a few cents a question.</p>
        <p class="signin-why" role="status" hidden></p>
        <button type="button" class="primary signin-button">Sign in with OpenRouter</button>
        <details><summary>Or paste an OpenRouter API key</summary><form class="key"><input type="password" placeholder="sk-or-…" autocomplete="off" aria-label="OpenRouter API key"><button type="submit">Use key</button></form></details>
        <p class="fineprint key-note"></p>
      </section>
      <ol class="messages" aria-live="polite"></ol>
      <form class="compose"><textarea rows="2" placeholder="Ask about your structure, or what to draw…" aria-label="Message"></textarea><button type="submit" class="primary">Send</button></form>
      <p class="fineprint account">Through OpenRouter, on your account · <button type="button" class="signout">Sign out</button></p>`;
    document.querySelector('.workspace')!.append(this.el);
    this.list = this.el.querySelector('.messages')!;
    this.input = this.el.querySelector('textarea')!;
    this.sendButton = this.el.querySelector('.compose button')!;
    this.model = this.el.querySelector('.model')!;
    this.el.querySelector('.key-note')!.textContent = backend.keyNote;

    this.el.querySelector('.close')!.addEventListener('click', () => this.toggle(false));
    this.el.querySelector('.new')!.addEventListener('click', () => this.reset());
    this.el.querySelector('.signin-button')!.addEventListener('click', async () => {
      this.why('');
      try { if (!(await this.or.signIn())) this.why(this.or.signInProblem); } catch (err) { this.why(reasonOf(err)); }
    });
    this.el.querySelector<HTMLFormElement>('.key')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const field = this.el.querySelector<HTMLInputElement>('.key input')!;
      this.or.setApiKey(field.value);
      field.value = '';
    });
    this.el.querySelector('.signout')!.addEventListener('click', () => this.or.setApiKey(null));
    this.or.onKeyChange(() => this.showSignedIn());
    this.el.querySelector<HTMLFormElement>('.compose')!.addEventListener('submit', (e) => { e.preventDefault(); void this.send(); });
    this.input.addEventListener('keydown', (e) => {
      // Enter sends, Shift+Enter starts a new line; keys typed here are not the editor's shortcuts.
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        // Stop is the button's: the next question, sent too early, must not cut the answer short.
        if (this.busy) this.ui.flash('Still answering: wait for it, or press Stop');
        else void this.send();
      }
      e.stopPropagation();
    });
    this.model.addEventListener('change', () => { try { localStorage.setItem(MODEL, this.model.value); } catch { /* not kept */ } });
    void this.loadModels();
    this.showSignedIn();
  }

  toggle(open = !document.body.classList.contains('chat-open')): void {
    document.body.classList.toggle('chat-open', open);
    // A list that did not load the first time (offline, say) is asked for again.
    if (open && !this.model.value) void this.loadModels();
    if (open) (this.or.apiKey() ? this.input : this.el.querySelector<HTMLElement>('.signin-button')!).focus();
    this.ui.reveal();
  }

  private showSignedIn(): void {
    const signedIn = !!this.or.apiKey();
    this.el.classList.toggle('signed-in', signedIn);
    if (signedIn) this.why('');
    if (signedIn && document.body.classList.contains('chat-open')) this.input.focus();
  }

  /** Beside the sign-in button, why it is needed again or did not work; nothing takes it away. */
  private why(text: string): void {
    const p = this.el.querySelector<HTMLElement>('.signin-why')!;
    p.textContent = text;
    p.hidden = !text;
  }

  private loading: Promise<void> | null = null;
  private loadModels(): Promise<void> {
    return this.loading ??= this.fetchModels().finally(() => { this.loading = null; });
  }

  private async fetchModels(): Promise<void> {
    let models: browser.Model[];
    this.list.querySelector('.no-models')?.remove();
    try { models = await this.or.toolModels(); } catch (err) {
      const li = this.say('error', reasonOf(err));
      li.classList.add('no-models');
      this.offerAgain(li, () => { void this.loadModels(); });
      return;
    }
    const top = this.or.suggested(models);
    const option = (m: browser.Model) => Object.assign(document.createElement('option'), { value: m.id, textContent: m.free ? `${m.name} (free)` : m.name });
    const group = (label: string, list: browser.Model[]) => {
      const g = Object.assign(document.createElement('optgroup'), { label });
      g.append(...list.map(option));
      return g;
    };
    this.model.replaceChildren(group('Suggested', top), group('All models that use tools', models));
    let kept: string | null = null;
    try { kept = localStorage.getItem(MODEL); } catch { /* none */ }
    this.model.value = kept && models.some((m) => m.id === kept) ? kept : top[0]?.id ?? models[0]?.id ?? '';
  }

  private reset(): void {
    this.busy?.abort();
    this.messages = [{ role: 'system', content: PAGE_INSTRUCTIONS }];
    this.lastSeen = null;
    this.list.replaceChildren();
    this.input.focus();
  }

  /** A line in the chat: the user's message, the AI's reply, what a tool is doing, or an error. */
  private say(kind: 'user' | 'ai' | 'doing' | 'error' | 'cost', text: string): HTMLLIElement {
    const li = Object.assign(document.createElement('li'), { className: kind });
    if (kind === 'ai') li.append(formatted(text, COLOURS));
    else li.textContent = text;
    this.list.append(li);
    li.scrollIntoView({ block: 'end' });
    return li;
  }

  /** A button on an error to have another go, which takes the error away with it. */
  private offerAgain(li: HTMLLIElement, again: () => void): void {
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'again', textContent: 'Try again' });
    button.addEventListener('click', () => {
      if (this.busy) return;
      li.remove();
      // The button had the keyboard and is gone: without this the next words typed would go to the drawing.
      this.input.focus();
      again();
    });
    li.append(' ', button);
    li.scrollIntoView({ block: 'end' });
  }

  /**
   * The drawing as text for the model, or null when nothing is drawn: its
   * structures, and the arrows and text drawn with them (the reagents on an
   * arrow). No link: the editor is beside the chat, and a link is long.
   */
  private async describe(): Promise<string | null> {
    return drawingSummary(this.ui.editor.doc);
  }

  /** The drawing as a document (CDXML), as the MCP server keeps it, for show_in_sketcher to work on. */
  private drawing(): string {
    const doc = this.ui.editor.doc;
    return doc.mol.atomCount || doc.objects.length ? writeCdxml(doc.mol, doc.style, doc.objects, { page: doc.page, groups: doc.groups }) : '';
  }

  private async send(): Promise<void> {
    // While it works, the button stops it.
    if (this.busy) { this.busy.abort(); this.input.focus(); return; }
    const text = this.input.value.trim();
    if (!text) return;
    if (!this.or.apiKey()) { this.showSignedIn(); return; }
    // Said nothing yet, so nothing is lost: the words stay in the box.
    if (!this.model.value) await this.loadModels();
    if (!this.model.value || this.busy || this.input.value.trim() !== text) return;
    this.input.value = '';
    // A new question leaves a failed one behind; only the last thing asked can be tried again.
    this.list.querySelectorAll('.again').forEach((b) => b.remove());
    this.say('user', text);
    // The drawing goes along when it has changed since the model last saw it.
    const now = await this.describe();
    const seen = now ?? '';
    const context = seen !== (this.lastSeen ?? '') ? `\n\n${now ? `What the editor shows now:\n${now}` : 'The editor is now empty.'}` : '';
    this.lastSeen = seen;
    this.messages.push({ role: 'user', content: text + context });
    // Said plainly, because the model is about to answer without knowing what
    // it has been told to forget, and the chemist should know that too.
    if (fitHistory(this.messages)) this.say('cost', 'The start of this conversation was dropped to stay inside the model\u2019s limit \u00b7 New starts a fresh one');

    await this.answer();
  }

  /** Have the model answer the conversation as it stands: after a new message, or again after a failure. */
  private async answer(): Promise<void> {
    // Held here: New starts another conversation, and what this one is still doing must not end up in it.
    const messages = this.messages;
    const { signal } = this.busy = new AbortController();
    this.el.classList.add('busy');
    this.sendButton.textContent = 'Stop';
    // One status line at the bottom, with the time so far, so a slow model never looks stuck.
    const status = this.say('doing', 'Thinking…');
    const started = Date.now();
    let doing = 'Thinking';
    const tick = () => { status.textContent = `${doing}… ${Math.round((Date.now() - started) / 1000)} s`; };
    const timer = setInterval(tick, 1000);
    const toBottom = () => { this.list.append(status); status.scrollIntoView({ block: 'end' }); };
    // What the whole answer cost, every round of it, on the user's OpenRouter account.
    let cost = 0;
    this.stopStatus = () => { clearInterval(timer); status.remove(); };
    // The reply being written, until it is whole and part of the conversation.
    let half: HTMLLIElement | undefined;
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        // Stopped while a tool ran: the model is not asked again.
        signal.throwIfAborted();
        doing = 'Thinking';
        tick();
        // The reply appears as the model writes it, then is set out properly (bold, lists, colours) when it ends.
        const view: { bubble?: HTMLLIElement } = {};
        const reply = await this.or.complete(this.model.value, messages, tools, {
          signal,
          onCost: (usd) => { cost += usd; },
          onText: (soFar) => {
            half = view.bubble ??= Object.assign(document.createElement('li'), { className: 'ai' });
            view.bubble.textContent = soFar;
            this.list.append(view.bubble);
            toBottom();
          },
        });
        const asked = (reply.tool_calls ?? []).map((c) => c.function.arguments);
        messages.push(fitToSend(reply));
        half = undefined;
        const final = reply.content?.trim();
        if (final) {
          view.bubble ??= Object.assign(document.createElement('li'), { className: 'ai' });
          view.bubble.replaceChildren(formatted(final, COLOURS));
          this.list.append(view.bubble);
        } else view.bubble?.remove();
        if (!reply.tool_calls?.length) break;
        let again = false;
        for (const [i, call] of reply.tool_calls.entries()) {
          // Every call needs an answer, or the API refuses the conversation from then on.
          if (signal.aborted) { messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: 'Not done: the user pressed Stop' }) }); continue; }
          doing = DOING[call.function.name] ?? call.function.name;
          this.say('doing', `${doing}…`);
          toBottom();
          tick();
          const result = await this.run(call.function.name, asked[i]!);
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
          if (needsAnotherTurn(result)) again = true;
        }
        signal.throwIfAborted();
        toBottom();
        // The model has already said its piece beside the drawing, so ask it again only when a
        // result needs it to act. The results stay in the conversation for the next message; what
        // is saved is a round trip that re-sends every tool schema, and the wait the user sits
        // through for a second reply that would only repeat the first.
        if (!again && final) break;
      }
      const took = Math.round((Date.now() - started) / 1000);
      this.say('cost', `${this.model.selectedOptions[0]?.textContent ?? this.model.value} · ${took} s${cost ? ` · $${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(3)}` : ''}`);
      // What the AI drew it knows already: only the user's own changes go with the next message.
      const drawn = (await this.describe()) ?? '';
      if (this.messages === messages) this.lastSeen = drawn;
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const li = this.say('error', reasonOf(err));
        // Nothing half said was kept, so the conversation can go on from where it stopped.
        if (this.messages === messages) this.offerAgain(li, () => { half?.remove(); void this.answer(); });
        // The conversation makes way for the sign-in, and the reason with it: say it where it can be seen.
        if (this.or.isSignedOut(err)) { this.or.setApiKey(null); this.why(reasonOf(err)); }
      } else if (this.messages === messages) {
        // What it had said by then stays on the screen, so the model is told of it too: "go on" means something.
        const said = half?.textContent?.trim();
        if (said) messages.push({ role: 'assistant', content: said });
        this.say('cost', 'Stopped');
      }
    } finally {
      if (!signal.aborted) play('done');
      this.stopStatus();
      this.busy = null;
      this.el.classList.remove('busy');
      this.sendButton.textContent = 'Send';
    }
  }

  /** Run one of the model's tool calls here, in the page; a mistake goes back to the model to fix, as an MCP tool error does. */
  private async run(tool: string, json: string): Promise<unknown> {
    let args: Record<string, unknown>;
    try { args = JSON.parse(json || '{}') as Record<string, unknown>; } catch { return { error: 'The arguments were not valid JSON' }; }
    try {
      const s = args.structure as string;
      switch (tool) {
        case 'show_in_sketcher': return await this.show(args as Show & { steps?: Show[]; cycle?: boolean });
        case 'read_sketcher': {
          const now = this.drawing();
          this.lastSeen = (await this.describe()) ?? '';
          return now ? { ...(await analyze(now)), ...(await textOf(now)), ...(await safetyOf(now)) } : { empty: true, note: 'The canvas is empty.' };
        }
        case 'find_structure': return await findStructure(String(args.name ?? ''));
        case 'name_structure': return { ...(await name(s)), link: await link(s) };
        case 'analyze_structure': return { ...(await analyze(s)), link: await link(s) };
        case 'validate_structure': { const v = await validate(s); return v.smiles !== undefined ? { ...v, link: await link(s) } : v; }
        case 'compare_structures': return await compare(args.a as string, args.b as string);
        case 'convert_structure': return { result: await convert(s, args.to as 'smiles' | 'mol' | 'cdxml' | 'link') };
        default: return { error: `There is no tool called ${tool}` };
      }
    } catch (err) {
      return { error: (err as Error).message };
    }
  }

  /** show_in_sketcher, as the MCP server does it, shown straight in this editor. */
  private async show(args: Show & { steps?: Show[]; cycle?: boolean }): Promise<unknown> {
    const { steps, cycle, ...one } = args;
    if (cycle && !steps) throw new Error('cycle draws the steps of a mechanism round a circle: give steps as well');
    const current = this.drawing();
    const before = this.ui.editor.doc.mol.atomCount ? this.ui.editor.doc.mol.clone() : undefined;
    if (steps) {
      if (Object.values(one).some((v) => v !== undefined)) throw new Error('Give steps, or the fields of one step, not both');
      const { updates, report } = await prepareSteps(steps, before, current, { cycle: !!cycle });
      // Steps open at the first, for the user to step through.
      let first = -1;
      for (const u of updates) { await this.ai.apply(u); if (u.step?.index === 0) first = this.ai.at; }
      if (first >= 0) this.ai.goTo(first);
      return { shown: true, ...report };
    }
    const { update, report } = await prepare(one, before, current);
    await this.ai.apply(update);
    return { shown: true, ...report, next: SHOWN_NEXT };
  }
}

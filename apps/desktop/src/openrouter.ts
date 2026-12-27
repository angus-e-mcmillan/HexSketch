/**
 * The chat's backend in the desktop app: the same calls the website makes in
 * the page, made instead by the Rust side.
 *
 * Three things are better here than they can be on a website. The key is in
 * the operating system's password store rather than a browser's local storage.
 * Signing in comes back to a port on this machine rather than through a
 * website, so the code OpenRouter hands out reaches nobody else. And the
 * requests carry no browser origin, so nothing in the window can read the key
 * even if a structure were ever to smuggle a script in.
 */
import type { ChatBackend } from '@hexsketch/web/chat';
import * as native from './native.ts';

/**
 * Whether the user is signed in, as the chat asks it: synchronously, many
 * times, to decide what to show. The key itself is never brought over, so this
 * stands in for it -- the chat only ever asks whether there is one.
 */
let present = false;
const watchers = new Set<() => void>();
const tell = () => { for (const fn of watchers) fn(); };

/**
 * Whether the key will outlive this run. False only where the password store
 * could not be reached, and worth saying: otherwise being asked to sign in
 * again at every start looks like a fault in HexSketch.
 */
let remembered = true;

/** Read the state the window starts in, before the chat is first opened. */
export async function load(): Promise<void> {
  [present, remembered] = await Promise.all([native.signedIn(), native.keysRemembered()]);
  tell();
}

async function set(key: string | null): Promise<void> {
  try {
    present = await native.setKey(key);
  } catch {
    present = false;
  }
  tell();
}

export const desktopBackend: ChatBackend = {
  // A word, not the key: enough for the chat to know it may send, and nothing
  // worth stealing if a page in this window ever read it.
  apiKey: () => (present ? 'in the keychain' : null),
  setApiKey: (key) => { void set(key?.trim() || null); },
  onKeyChange: (fn) => { watchers.add(fn); },

  async signIn() {
    const done = await native.signIn();
    if (done) await load();
    return done;
  },

  toolModels: () => native.toolModels(),

  /** A few to start from, chosen by the same rules as on the website. */
  suggested: (models) => {
    // Variants listed after a colon (`:batch`, answered whenever the provider
    // gets round to it) and image models are no use for drawing chemistry.
    const usable = (id: string) => !id.includes(':') && !id.includes('-image');
    const families = [/^anthropic\/claude-sonnet/, /^anthropic\/claude-opus/, /^openai\/gpt-(?!.*(mini|nano|oss))/, /^google\/gemini-.*pro/, /^qwen\/qwen/, /^deepseek\//, /^openai\/gpt-oss/];
    const out: typeof models = [];
    for (const f of families) {
      const newest = models.filter((m) => f.test(m.id) && !m.free && usable(m.id)).sort((a, b) => b.created - a.created)[0];
      if (newest && !out.includes(newest)) out.push(newest);
    }
    return out;
  },

  async complete(model, messages, tools, opts = {}) {
    // Stop is the window's to press and Rust's to act on: the turn ends where
    // it has got to, mid-reply if need be.
    opts.signal?.throwIfAborted();
    const stop = () => { void native.stopTurn(); };
    opts.signal?.addEventListener('abort', stop, { once: true });
    try {
      const reply = await native.complete(model, messages as native.Message[], tools, (p) => {
        if (p.kind === 'text') opts.onText?.(p.text);
        else opts.onCost?.(p.usd);
      });
      return reply as Extract<typeof messages[number], { role: 'assistant' }>;
    } catch (err) {
      // The key has just been thrown away by the Rust side as no good. Say so,
      // or the chat goes on showing a signed-in state nothing stands behind.
      // Passed on as it is, for the chat to tell from any other failure.
      if (native.isFailed(err) && err.signsOut) { present = false; tell(); throw err; }
      // The user pressing Stop is not a fault: thrown as the chat already knows it.
      if (native.isFailed(err) && err.cancelled) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
      throw new Error(native.reason(err));
    } finally {
      opts.signal?.removeEventListener('abort', stop);
    }
  },

  isSignedOut: (err) => native.isFailed(err) && err.signsOut,
  signInProblem: 'The sign-in was not finished in the browser: try again, or paste a key instead',
  // Read when the chat panel is first drawn, which is after load(), so this
  // tells the truth about where the key is going.
  get keyNote() {
    const agent = navigator.userAgent;
    const store = agent.includes('Mac') ? 'Keychain' : agent.includes('Windows') ? 'Windows Credential Manager' : 'password store';
    const where = remembered
      ? `The key is kept in your ${store}, not in a file.`
      : `HexSketch could not reach your ${store}, so the key is kept for this run only and you will have to sign in again next time.`;
    return `Your messages and your drawing go from this computer to OpenRouter and the model you pick, not to HexSketch. ${where}`;
  },
};

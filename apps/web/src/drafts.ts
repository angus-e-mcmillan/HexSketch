/**
 * The drawing, kept as it is made, so that a closed tab, a crash or a flat
 * battery doesn't lose it.
 *
 * Each window keeps its own draft in local storage, on this computer only.
 * Reloading a page brings its drawing straight back; a drawing left behind by
 * a window that has gone is offered the next time HexSketch opens. A window
 * holds a lock for as long as it lives, which is how the others know its
 * draft is still in use (a lock goes when its window does, however it goes).
 */
export interface Draft { id: string; cdxml: string; /** What is in it, for the offer: "14 atoms". */ about: string; at: number }

const PREFIX = 'hexsketch.draft.';
const MINE = 'hexsketch.draftId';
/** Drafts nobody came back for go after this long, and there are never more than a few. */
const KEEP_MS = 30 * 24 * 3600 * 1000;
const KEEP = 5;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** Every draft in the store, newest first; what cannot be read is dropped. */
export function draftsIn(store: Store): Draft[] {
  const out: Draft[] = [];
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => !!k?.startsWith(PREFIX));
  for (const k of keys) {
    try {
      const d = JSON.parse(store.getItem(k)!) as Omit<Draft, 'id'>;
      if (typeof d.cdxml !== 'string' || !d.cdxml || !Number.isFinite(d.at)) throw new Error('not a draft');
      out.push({ id: k.slice(PREFIX.length), cdxml: d.cdxml, about: String(d.about ?? ''), at: d.at });
    } catch { store.removeItem(k); }
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Drop drafts that are old or too many, but never one a window is using. */
export function prune(store: Store, live: ReadonlySet<string>, now: number): void {
  const idle = draftsIn(store).filter((d) => !live.has(d.id));
  for (const [i, d] of idle.entries()) if (i >= KEEP || now - d.at > KEEP_MS) store.removeItem(PREFIX + d.id);
}

/** "2 minutes ago", for an offer to bring a drawing back. */
export function ago(ms: number): string {
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  const min = Math.round(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return say(min, 'minute');
  if (min < 60 * 24) return say(Math.round(min / 60), 'hour');
  return say(Math.round(min / 60 / 24), 'day');
}

export interface Drafts {
  /** Keep the drawing as it is now; an empty one keeps nothing. */
  keep: (cdxml: string, about: string) => void;
  /** The drawing is safe elsewhere, or not wanted: keep nothing. */
  clear: () => void;
  /** This window's own drawing, when the page was reloaded. */
  own: () => Draft | null;
  /** The newest drawing whose window has gone. */
  left: () => Promise<Draft | null>;
  /** Forget a drawing that was offered: it is back on the sheet, or not wanted. */
  forget: (id: string) => void;
}

/** Drafts for this window, or null where there is nowhere to keep them (a private window, storage turned off). */
export function openDrafts(): Drafts | null {
  let store: Storage, session: Storage;
  try {
    store = localStorage; session = sessionStorage;
    store.setItem(`${PREFIX}test`, '1');
    store.removeItem(`${PREFIX}test`);
  } catch { return null; }
  let id = session.getItem(MINE) ?? '';
  const fresh = () => { id = crypto.randomUUID(); session.setItem(MINE, id); };
  const reloaded = !!id;
  if (!id) fresh();
  const name = (x: string) => PREFIX + x;
  const live = async (): Promise<Set<string> | null> => {
    if (!navigator.locks) return null;
    const held = (await navigator.locks.query()).held ?? [];
    return new Set(held.map((l) => l.name ?? '').filter((n) => n.startsWith(PREFIX)).map((n) => n.slice(PREFIX.length)));
  };
  let holding = false, waiting = new AbortController();
  /** Hold the lock on this window's draft until the window goes. */
  const hold = () => {
    waiting = new AbortController();
    void navigator.locks?.request(name(id), { signal: waiting.signal }, () => { holding = true; return new Promise(() => { /* never */ }); }).catch(() => { /* the window is going, or took another id */ });
  };
  hold();
  // A duplicated tab comes with its original's id. If after a moment the lock is still not this window's,
  // the original is alive: go on under an id of its own, so the two don't write over each other.
  if (reloaded && navigator.locks) setTimeout(() => {
    if (holding) return;
    waiting.abort();
    const copy = store.getItem(name(id));
    fresh();
    try { if (copy) store.setItem(name(id), copy); } catch { /* full */ }
    hold();
  }, 1500);
  return {
    keep(cdxml, about) {
      try {
        if (!cdxml) store.removeItem(name(id));
        else store.setItem(name(id), JSON.stringify({ cdxml, about, at: Date.now() }));
      } catch { /* full: the last draft that fitted stays */ }
    },
    clear() { store.removeItem(name(id)); },
    own: () => (reloaded ? draftsIn(store).find((d) => d.id === id) ?? null : null),
    async left() {
      const using = await live();
      // Without locks there is no telling whose a draft is, so nothing is offered or thrown away.
      if (!using) return null;
      using.add(id);
      prune(store, using, Date.now());
      return draftsIn(store).find((d) => !using.has(d.id)) ?? null;
    },
    forget(which) { store.removeItem(name(which)); },
  };
}

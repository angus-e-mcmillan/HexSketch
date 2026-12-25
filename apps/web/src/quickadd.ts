import { DEFAULT_STYLE, isSequence, layout2D, parseSmiles, sequenceMolecule, type Molecule } from '@hexsketch/core';
import { depict, toSvg } from '@hexsketch/render';
import { keysFor, onMac } from './keys.ts';
import { COMPOUNDS, type Compound } from './compounds.ts';
import { runMenuItem, type MenuBarMenu, type MenuItem } from './menus.ts';

/**
 * Quick add (Cmd+K): type a name, a SMILES or a peptide and it is drawn; type
 * the name of a command and it runs. One box for the two things that take
 * longest by hand: drawing something everyone knows, and finding an item in
 * a menu.
 */

/** A name as it is matched: no case, accents, Greek or punctuation, so "b-carotene" finds β-Carotene. */
export function plain(text: string): string {
  const greek: Record<string, string> = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ω: 'omega' };
  return text.replace(/[αβγδω]/g, (c) => greek[c]!).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** How well a name answers what was typed: 0 is the name itself, more is worse, null not at all. */
export function score(name: string, query: string): number | null {
  const n = plain(name), q = plain(query);
  if (!q) return null;
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  // The start of any word: "clean" finds "Clean Up Structure", "acid" finds "Benzoic acid".
  if (name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => plain(w).startsWith(q))) return 2;
  return q.length >= 3 && n.includes(q) ? 3 : null;
}

const best = (names: readonly string[], query: string): number | null => {
  let out: number | null = null;
  for (const n of names) { const s = score(n, query); if (s !== null && (out === null || s < out)) out = s; }
  return out;
};

/** Compounds that answer to `query`, best first. */
export function findCompounds(query: string, limit = 7): Compound[] {
  return COMPOUNDS.map((c) => ({ c, s: best(c.names, query) })).filter((x): x is { c: Compound; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || a.c.names[0]!.length - b.c.names[0]!.length).slice(0, limit).map((x) => x.c);
}

export interface Command { label: string; path: string; item: Extract<MenuItem, { label: string }> }

/** Every menu item that can be run now, with where it is found. */
export function commandsOf(menus: readonly MenuBarMenu[]): Command[] {
  const out: Command[] = [];
  const walk = (items: MenuItem[], path: string, depth: number) => {
    for (const item of items) {
      if (item === 'sep' || 'heading' in item || item.enabled === false) continue;
      if (item.submenu && depth < 4) walk(item.submenu(), `${path} › ${item.label}`, depth + 1);
      else if (item.run) out.push({ label: item.label, path, item });
    }
  };
  for (const m of menus) walk(m.items(), m.title, 0);
  return out;
}

export function findCommands(commands: readonly Command[], query: string, limit = 5): Command[] {
  return commands.map((c) => ({ c, s: best([c.label, `${c.path.split(' › ').at(-1)} ${c.label}`], query) })).filter((x): x is { c: Command; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s).slice(0, limit).map((x) => x.c);
}

/** What was typed as a structure in itself: a peptide or strand, or a SMILES. Null when it reads as neither. */
export function typedStructure(text: string): { label: string; kind: string; mol: () => Molecule } | null {
  const t = text.trim();
  if (!t) return null;
  if (isSequence(t)) return { label: t, kind: 'Sequence', mol: () => sequenceMolecule(t)! };
  if (/\s/.test(t) || t.length > 2000) return null;
  try { const m = parseSmiles(t); return m.atomCount ? { label: t, kind: 'SMILES', mol: () => m } : null; } catch { return null; }
}

export interface QuickAddHost {
  menus: readonly MenuBarMenu[];
  /** Draw this on the sheet, in view. */
  insert: (mol: Molecule, name: string) => void;
  /** Look a name up elsewhere, where the host may: only ever when the user picks it. */
  lookUp?: (name: string) => Promise<{ name: string; smiles: string }>;
}

interface Row { title: string; note: string; key?: string; art?: () => string; run: () => void | Promise<void>; stays?: boolean }

const RECENT = 'hexsketch.quickAdd';
/** What the empty box offers until there is something of the user's own to offer. */
const STARTERS = ['Caffeine', 'Indole', 'Triphenylphosphine', 'β-D-Glucose', 'Tryptophan'];
const recent = (): string[] => { try { const r = JSON.parse(localStorage.getItem(RECENT) ?? '[]') as unknown; return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };
const remember = (name: string) => { try { localStorage.setItem(RECENT, JSON.stringify([name, ...recent().filter((x) => x !== name)].slice(0, 6))); } catch { /* not kept */ } };

const pictures = new Map<string, string>();
/** A small picture of a structure, drawn once. */
function picture(key: string, make: () => Molecule): string {
  let svg = pictures.get(key);
  if (svg === undefined) {
    try {
      const m = make().clone();
      if ([...m.atoms()].every((a) => a.x === 0 && a.y === 0)) layout2D(m, DEFAULT_STYLE.bondLength);
      svg = toSvg(depict(m, DEFAULT_STYLE), { padding: 3 }).replace(/^[\s\S]*?<svg/, '<svg');
    } catch { svg = ''; }
    if (pictures.size > 200) pictures.clear();
    pictures.set(key, svg);
  }
  return svg;
}

let open: (() => void) | null = null;

/** Open the box, or close it if it is open. Resolves when it has closed. */
export function openQuickAdd(host: QuickAddHost): Promise<void> {
  if (open) { open(); return Promise.resolve(); }
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'quick-add';
    dlg.setAttribute('aria-label', 'Quick add');
    dlg.innerHTML = `<input type="text" role="combobox" aria-expanded="true" aria-controls="qa-list" aria-autocomplete="list" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="Caffeine, a SMILES, H-Ala-Gly-OH, or a command">
      <ul id="qa-list" role="listbox"></ul><p class="qa-foot"><span><kbd>↑</kbd><kbd>↓</kbd> choose</span><span><kbd>↵</kbd> add</span><span><kbd>esc</kbd> close</span></p>`;
    const input = dlg.querySelector('input')!, list = dlg.querySelector('ul')!;
    const commands = commandsOf(host.menus);
    let rows: Row[] = [], at = 0;

    let closed = false;
    const done = () => {
      if (closed) return;
      closed = true;
      open = null;
      dlg.close();
      dlg.remove();
      resolve();
    };
    open = done;

    const structure = (title: string, note: string, make: () => Molecule, key: string): Row => ({
      title, note, art: () => picture(key, make),
      run: () => { remember(key); host.insert(make(), title); },
    });
    const compound = (c: Compound, query = ''): Row => {
      // Show the name that was typed when it isn't the first one: "TEA" finds Triethylamine.
      const said = query && c.names.slice(1).find((n) => (score(n, query) ?? 9) < (score(c.names[0]!, query) ?? 9));
      return structure(c.names[0]!, said ? `${said} · ${c.kind}` : c.kind, () => parseSmiles(c.smiles), c.names[0]!);
    };
    const known = (name: string): Row | null => {
      const c = COMPOUNDS.find((x) => x.names[0] === name);
      if (c) return compound(c);
      const t = typedStructure(name);
      return t && structure(t.label, t.kind, t.mol, t.label);
    };

    const search = (): Row[] => {
      const q = input.value.trim();
      if (!q) return [...new Set([...recent(), ...STARTERS])].slice(0, 6).map(known).filter((r): r is Row => !!r);
      const found = findCompounds(q).map((c) => compound(c, q));
      const cmds = findCommands(commands, q).map((c): Row => ({ title: c.label, note: c.path, ...(c.item.shortcut ? { key: c.item.shortcut } : {}), run: () => runMenuItem(c.item) }));
      const typed = typedStructure(q);
      const own = typed ? [structure(typed.label, typed.kind, typed.mol, typed.label)] : [];
      // Letters alone may be a SMILES by accident ("CO" on the way to "codeine"); brackets, bonds and ring numbers are not.
      const meant = typed && (typed.kind === 'Sequence' || /[()[\]=#@\d]/.test(q));
      const exactCommand = cmds.length > 0 && plain(cmds[0]!.title) === plain(q);
      const out = [...(meant ? own : []), ...(exactCommand ? [...cmds, ...found] : [...found, ...cmds]), ...(meant ? [] : own)];
      if (host.lookUp && q.length >= 3 && !meant && !findCompounds(q, 1).some((c) => c.names.some((n) => plain(n) === plain(q)))) {
        out.push({
          title: `Look up “${q}”`, note: 'PubChem, online', stays: true,
          async run() {
            const row = list.children[at] as HTMLElement | undefined;
            const note = row?.querySelector<HTMLElement>('.qa-note');
            if (note) note.textContent = 'Asking PubChem…';
            try {
              const f = await host.lookUp!(q);
              if (closed) return;
              const mol = parseSmiles(f.smiles);
              done();
              host.insert(mol, f.name);
            } catch (err) { if (note?.isConnected) { note.textContent = (err as Error).message; note.classList.add('qa-problem'); } }
          },
        });
      }
      return out;
    };

    const mark = (i: number) => {
      at = Math.max(0, Math.min(rows.length - 1, i));
      for (const [j, li] of Array.from(list.children).entries()) li.setAttribute('aria-selected', String(j === at));
      const cur = list.children[at];
      cur?.scrollIntoView({ block: 'nearest' });
      if (cur) input.setAttribute('aria-activedescendant', cur.id); else input.removeAttribute('aria-activedescendant');
    };
    const choose = (i: number) => {
      const r = rows[i];
      if (!r) return;
      at = i;
      if (!r.stays) done();
      void r.run();
    };
    const show = () => {
      rows = search();
      list.replaceChildren(...rows.map((r, i) => {
        const li = document.createElement('li');
        li.id = `qa-${i}`;
        li.setAttribute('role', 'option');
        li.innerHTML = `<span class="qa-art">${r.art ? r.art() : ''}</span><span class="qa-title"></span><span class="qa-note"></span>${r.key ? '<kbd class="qa-key"></kbd>' : ''}`;
        if (!r.art) li.classList.add('qa-command');
        li.querySelector('.qa-title')!.textContent = r.title;
        li.querySelector('.qa-note')!.textContent = r.note;
        if (r.key) li.querySelector('.qa-key')!.textContent = keysFor(r.key, onMac());
        li.addEventListener('pointermove', () => { if (at !== i) mark(i); });
        li.addEventListener('click', () => choose(i));
        return li;
      }));
      if (!rows.length) list.append(Object.assign(document.createElement('li'), { className: 'qa-none', textContent: 'Nothing by that name. A SMILES works too.' }));
      mark(0);
    };

    input.addEventListener('input', show);
    dlg.addEventListener('keydown', (e) => {
      e.stopPropagation(); // keys here are not drawing hotkeys
      if (e.isComposing) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(at + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(at - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(at); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); done(); }
    });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(); });
    dlg.addEventListener('close', done);
    // A click beside the box puts it away.
    dlg.addEventListener('pointerdown', (e) => { if (e.target === dlg) done(); });
    document.body.append(dlg);
    show();
    dlg.showModal();
    input.focus();
  });
}

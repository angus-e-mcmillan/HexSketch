/**
 * The native menu bar, built from the editor's own menus.
 *
 * The editor already describes its menus as data -- the items, their
 * shortcuts, which are ticked, which are greyed out -- and draws them itself
 * in the window. On the desktop the operating system draws them instead, from
 * exactly that description, so there is one set of menus and not two that
 * drift apart. An item added to the editor appears in the native bar with no
 * change here.
 *
 * Each item is named by where it sits ("File/New", "Object/Align/Left Edges").
 * A click comes back with that name, and is run by finding the item again and
 * calling it -- the same function the window's own menu would have called.
 */
import { invoke } from '@tauri-apps/api/core';
import type { AppApi } from '@hexsketch/web';
import { runMenuItem, type MenuItem } from '@hexsketch/web/menus';

/** All this needs of the editor is its menus. */
type Menus = Pick<AppApi, 'menus'>;

export interface Node {
  id: string;
  label: string;
  separator?: boolean;
  accelerator?: string;
  /** Set only on an item that shows a check mark. */
  checked?: boolean;
  enabled: boolean;
  children?: Node[];
  /** One of the operating system's own items. */
  predefined?: string;
}

export interface State { id: string; enabled: boolean; checked: boolean }

/**
 * The editor writes shortcuts the way a Mac menu does ("⇧⌘K"); the operating
 * system wants them written out. `CmdOrCtrl` is Command on macOS and Control
 * everywhere else, which is what each platform's users expect.
 */
export function accelerator(shortcut: string | undefined): string | undefined {
  if (!shortcut) return undefined;
  const parts: string[] = [];
  let key = shortcut;
  for (const [sign, name] of [['⇧', 'Shift'], ['⌥', 'Alt'], ['⌘', 'CmdOrCtrl'], ['⌃', 'Ctrl']] as const) {
    if (key.includes(sign)) { parts.push(name); key = key.replaceAll(sign, ''); }
  }
  // The editor writes these as symbols; the operating system wants the key.
  // Zooming in is Ctrl and the "=" key, which is where "+" is printed and what
  // every browser and editor binds -- nobody reaches for the shift.
  const named: Record<string, string> = { '+': 'Equal', '−': 'Minus', '⌫': 'Backspace' };
  key = named[key] ?? key;
  if (!key) return undefined;
  // Modifiers come first, as the operating system wants them.
  return [...parts, key.length === 1 ? key.toUpperCase() : key].join('+');
}

/** Walk the editor's menus, deepest first, and build the tree the Rust side takes. */
function nodesOf(items: MenuItem[], path: string, depth = 0): Node[] {
  const out: Node[] = [];
  for (const [i, item] of items.entries()) {
    if (item === 'sep') { out.push({ id: `${path}/sep${i}`, label: '', separator: true, enabled: true }); continue; }
    if ('heading' in item) continue;
    // A panel of colour swatches is not a list, so it cannot be a menu item.
    // It stays on the right-click menu in the window, where it is on the website too.
    if (item.panel) continue;
    const id = `${path}/${item.label}`;
    const node: Node = { id, label: item.label, enabled: item.enabled !== false };
    const key = accelerator(item.shortcut);
    if (key) node.accelerator = key;
    if (item.checked !== undefined) node.checked = item.checked;
    // Four deep is deeper than any menu here; the guard is against a submenu
    // that somehow returns itself, which would otherwise never end.
    if (item.submenu && depth < 4) {
      const children = nodesOf(item.submenu(), id, depth + 1);
      if (children.length) node.children = children;
    }
    out.push(node);
  }
  return out;
}

const sep = (id: string): Node => ({ id, label: '', separator: true, enabled: true });
const os = (id: string, label: string, predefined: string, accelerator?: string): Node =>
  ({ id, label, predefined, enabled: true, ...(accelerator ? { accelerator } : {}) });

/** A menu's dividers, as they should be once items have been moved elsewhere: none first or last, and never two together. */
function tidy(items: Node[]): Node[] {
  return items.filter((n, i) => {
    if (!n.separator) return true;
    const next = items.slice(i + 1).find((m) => !m.separator);
    return i > 0 && next !== undefined && !items[i - 1]!.separator;
  });
}

/** Which menus the platform expects: macOS puts an application menu first. */
export const thisPlatform = (): 'mac' | 'other' => (navigator.userAgent.includes('Mac') ? 'mac' : 'other');

/**
 * The whole bar: the editor's menus, with the items only an application has.
 *
 * Save writes over the file being edited, which a website cannot do; cut, copy
 * and paste are the operating system's, because the webview turns them into
 * the events the editor already listens for, so a copy still carries the
 * structure and not just its text.
 */
export function tree(api: Menus, recent: { path: string; name: string }[], platform = thisPlatform(), account: string | null = null): Node[] {
  const isMac = platform === 'mac';
  const of = (title: string) => {
    const menu = api.menus.find((m) => m.title === title);
    return menu ? nodesOf(menu.items(), title) : [];
  };
  const file = of('File');
  // Everything after Drawing Settings belongs in Help on a desktop, where help
  // is its own menu rather than the foot of a long File menu.
  const helpLabels = ['Getting Started Guide', 'Keyboard Shortcuts', 'Send Feedback…', 'Use with Claude…', 'Star on GitHub'];
  const inFile = file.filter((n) => !helpLabels.includes(n.label));
  const help = file.filter((n) => helpLabels.includes(n.label));

  const fileItems: Node[] = [];
  for (const node of inFile) {
    // On the website every save is a download, so "Save as CDXML" is the whole
    // story. Here Save writes over the file being edited and this one asks
    // where to put it, which is what Save As means and what ⇧⌘S reaches.
    if (node.label === 'Save as CDXML') {
      // Save and Save As belong together, with nothing between them.
      if (fileItems.at(-1)?.separator && fileItems.at(-2)?.id === 'save') fileItems.pop();
      fileItems.push({ ...node, label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S' });
      continue;
    }
    // A browser keeps ⌘N for its own windows, so the website cannot offer it.
    fileItems.push(node.label === 'New' ? { ...node, accelerator: 'CmdOrCtrl+N' } : node);
    if (node.label === 'Open…') {
      if (recent.length) {
        fileItems.push({
          id: 'recent', label: 'Open Recent', enabled: true,
          children: [
            ...recent.map((r) => ({ id: `recent/${r.path}`, label: r.name, enabled: true })),
            sep('recent/sep'),
            // Where every document application puts it, and the only way to
            // get a file out of this list without deleting it from the disk.
            { id: 'clear-recent', label: 'Clear Menu', enabled: true },
          ],
        });
      }
      fileItems.push(sep('File/sep-save'), { id: 'save', label: 'Save', accelerator: 'CmdOrCtrl+S', enabled: true });
    }
  }
  if (!isMac) fileItems.push(sep('File/sep-quit'), { id: 'quit', label: 'Exit', accelerator: 'CmdOrCtrl+Q', enabled: true });

  const edit = of('Edit');
  // Undo and Redo are the editor's own: it, and not the webview, knows what
  // the last change to the drawing was.
  const editItems: Node[] = [
    ...edit.filter((n) => n.label === 'Undo' || n.label === 'Redo'),
    sep('Edit/sep-clip'),
    os('Edit/Cut', 'Cut', 'cut', 'CmdOrCtrl+X'),
    os('Edit/Copy', 'Copy', 'copy', 'CmdOrCtrl+C'),
    os('Edit/Paste', 'Paste', 'paste', 'CmdOrCtrl+V'),
    // The editor has its own three for a browser's menu; here the system's are the ones that work everywhere.
    ...edit.filter((n) => !['Undo', 'Redo', 'Cut', 'Copy', 'Paste'].includes(n.label) && !n.separator),
  ];

  // On a Mac this is the system's own item: AppKit looks for it in the View
  // menu and adds one if it is not there, so an item of ours made two. Anywhere
  // else it is ours: on Linux the system's is drawn but does nothing, and a
  // dead menu item is worse than none.
  const view = [...of('View'), sep('View/sep-full'),
    isMac ? os('View/FullScreen', 'Enter Full Screen', 'fullscreen')
      : { id: 'fullscreen', label: 'Full Screen', accelerator: 'F11', enabled: true }];

  // Whose copy this is. A Mac looks for it under the application's own name; anywhere else it goes with Help.
  const yours: Node[] = [
    { id: 'signed-in', label: account ? `Signed in as ${account}` : 'Not signed in', enabled: false },
    { id: 'account', label: 'HexSketch Account…', enabled: true },
    { id: 'sign-out', label: 'Sign Out of HexSketch…', enabled: true },
  ];

  const menus: Node[] = [];
  if (isMac) {
    menus.push({
      id: 'app', label: 'HexSketch', enabled: true,
      children: [
        os('app/About', 'About HexSketch', 'about'),
        sep('app/sep-account'),
        ...yours,
        sep('app/sep1'),
        os('app/Hide', 'Hide HexSketch', 'hide'),
        os('app/HideOthers', 'Hide Others', 'hideOthers'),
        os('app/ShowAll', 'Show All', 'showAll'),
        sep('app/sep2'),
        // Not the operating system's own Quit. That one is terminate:, which
        // on macOS ends the process there and then: tao does not implement
        // applicationShouldTerminate:, so nothing is asked and nothing can
        // answer, and an unsaved drawing goes with it. This is an ordinary
        // item, so Cmd+Q arrives at the handler and closes the window, which
        // is what asks about the drawing first.
        { id: 'quit', label: 'Quit HexSketch', accelerator: 'CmdOrCtrl+Q', enabled: true },
      ],
    });
  }
  menus.push(
    { id: 'File', label: 'File', enabled: true, children: tidy(fileItems) },
    { id: 'Edit', label: 'Edit', enabled: true, children: tidy(editItems) },
    { id: 'View', label: 'View', enabled: true, children: tidy(view) },
    { id: 'Object', label: 'Object', enabled: true, children: of('Object') },
    { id: 'Structure', label: 'Structure', enabled: true, children: of('Structure') },
    { id: 'Colors', label: 'Colors', enabled: true, children: of('Colors') },
    { id: 'Chat', label: 'Chat', enabled: true, children: [{ id: 'chat', label: 'Ask AI', accelerator: 'CmdOrCtrl+Shift+A', enabled: true }] },
  );
  if (isMac) {
    menus.push({
      id: 'Window', label: 'Window', enabled: true,
      children: [
        os('Window/Minimize', 'Minimise', 'minimize', 'CmdOrCtrl+M'),
        os('Window/Maximize', 'Zoom', 'maximize'),
        sep('Window/sep'),
        os('Window/Close', 'Close', 'closeWindow', 'CmdOrCtrl+W'),
      ],
    });
  }
  menus.push({ id: 'Help', label: 'Help', enabled: true, children: tidy(isMac ? help : [...help, sep('Help/sep-account'), ...yours]) });
  return menus;
}

/**
 * The labels as the operating system reads them, where "&" marks the letter
 * that opens a menu with Alt. So one that is really there -- in the name of a
 * recent file -- is doubled, or it would vanish; and on Windows and Linux each
 * menu along the bar is given its letter: Alt+F for File, and so on.
 */
export function lettered(bar: Node[], platform = thisPlatform()): Node[] {
  const plain = (n: Node): Node => ({ ...n, label: n.label.replaceAll('&', '&&'), ...(n.children ? { children: n.children.map(plain) } : {}) });
  const taken = new Set<string>();
  // Help keeps its H, as it does everywhere, so Chat comes by another.
  const own = new Set(bar.map((n) => n.id === 'Chat' ? '' : n.label[0]!.toLowerCase()));
  return bar.map(plain).map((n) => {
    if (platform === 'mac') return n;
    const free = (c: string, i: number) => /[a-z]/i.test(c) && !taken.has(c.toLowerCase()) && (i === 0 || !own.has(c.toLowerCase()));
    const at = [...n.label].findIndex(free);
    if (at < 0) return n;
    taken.add(n.label[at]!.toLowerCase());
    return { ...n, label: `${n.label.slice(0, at)}&${n.label.slice(at)}` };
  });
}

/** Hand the bar to the operating system. */
export async function install(api: Menus, recent: { path: string; name: string }[], account: string | null = null): Promise<void> {
  told = '';
  const bar = lettered(tree(api, recent, thisPlatform(), account));
  given = new Set(bar.map((n) => /(?<!&)&(\w)/.exec(n.label)?.[1]?.toLowerCase()).filter((c) => c !== undefined));
  await invoke('set_menu', { tree: bar });
}

/** Which items are ticked and which are greyed out, as the drawing is now. */
export function states(api: Menus): State[] {
  const out: State[] = [];
  const walk = (nodes: Node[]) => {
    for (const n of nodes) {
      if (n.children) walk(n.children);
      else if (!n.separator && !n.predefined) out.push({ id: n.id, enabled: n.enabled, checked: n.checked ?? false });
    }
  };
  for (const menu of api.menus) walk(nodesOf(menu.items(), menu.title));
  return out;
}

/** What the bar was last told, so that it is told again only when something has turned over. */
let told = '';

/** Bring the bar up to date with the drawing. */
export async function refresh(api: Menus, evenIfSame = false): Promise<void> {
  const now = states(api), key = JSON.stringify(now);
  if (key === told && !evenIfSame) return;
  told = key;
  await invoke('update_menu', { states: now });
}

/**
 * Run the item a click named. Walking the menus again rather than keeping the
 * functions means the item does whatever it would do now, with the drawing as
 * it is now, which is what the editor's own menus do.
 */
export function run(api: Menus, id: string): boolean {
  const [title, ...rest] = id.split('/');
  const menu = api.menus.find((m) => m.title === title);
  if (!menu || !rest.length) return false;
  let items = menu.items();
  for (const [i, label] of rest.entries()) {
    const found = items.find((it) => it !== 'sep' && 'label' in it && it.label === label);
    if (!found || found === 'sep' || !('label' in found)) return false;
    // The native bar runs the editor's own items, so a failure here would be
    // swallowed exactly as it was in the window's menus. Same reporting.
    if (i === rest.length - 1) { void runMenuItem(found); return !!found.run; }
    if (!found.submenu) return false;
    items = found.submenu();
  }
  return false;
}

/** What a key says about the menu bar: a letter to open a menu with, '' for the bar itself, null for nothing. */
export interface AltKey { type: string; key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; repeat: boolean }

/**
 * Alt on Windows. The page is given the key and the window never hears of it,
 * so Alt+F would do nothing. A letter counts only if a menu has it; Alt on its
 * own counts when it is let go with nothing pressed in between, and not when
 * it was held for a drag. AltGr is Ctrl and Alt together, and types letters.
 */
export function altWatcher(letters: () => ReadonlySet<string>): (e: AltKey) => string | null {
  let alone = false;
  return (e) => {
    if (e.type === 'keydown') {
      if (e.key === 'Alt') { alone = !e.ctrlKey && !e.metaKey && !e.shiftKey && (alone || !e.repeat); return null; }
      alone = false;
      const c = e.key.toLowerCase();
      return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && letters().has(c) ? c : null;
    }
    if (e.type === 'keyup' && e.key === 'Alt') { const was = alone; alone = false; return was ? '' : null; }
    // A press of the mouse, or leaving the window (Alt+Tab): Alt was for that.
    if (e.type !== 'keyup') alone = false;
    return null;
  };
}

/** The letters given out by `lettered`. */
let given: ReadonlySet<string> = new Set();

/** Let Alt reach the menu bar, on the one system that has it there and does not see to it itself. */
export function passAltOn(): void {
  if (!navigator.userAgent.includes('Windows')) return;
  const asked = altWatcher(() => given);
  for (const type of ['keydown', 'keyup', 'pointerdown', 'blur', 'wheel']) window.addEventListener(type, (e) => {
    const letter = asked(e as unknown as AltKey);
    if (letter === null) return;
    e.preventDefault();
    e.stopPropagation();
    void invoke('open_with_alt', { letter: letter || null });
  }, { capture: true, passive: !type.startsWith('key') });
}

import { mountApp, type AppApi } from '@hexsketch/web';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { LogicalPosition, LogicalSize } from '@tauri-apps/api/dpi';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { message } from '@tauri-apps/plugin-dialog';
import { writeCdxml, writeMolfile } from '@hexsketch/core';
import * as menu from './menu.ts';
import * as gate from './gate.ts';
import * as native from './native.ts';
import { askAboutMolfile, askAboutUnsaved, Unsaved } from './unsaved.ts';
import { formatOf, listed, lostInMolfile, type Writable } from './format.ts';

/**
 * HexSketch as a desktop application.
 *
 * The editor is the website's, mounted into this window: the same drawing, the
 * same shortcuts, the same chemistry, so a structure drawn here and one drawn
 * at hexsketch.com are the same structure. What a window has and a page cannot
 * is done by the Rust side -- opening and saving through the operating
 * system's own dialogs, a real menu bar, the files it was opened with, and an
 * OpenRouter key in the Keychain rather than in a browser.
 */

const win = getCurrentWindow();

/** The file's own name, without the folders above it. */
const nameOf = (path: string | null | undefined): string | null => path?.split(/[\\/]/).pop() || null;

/** Hand bytes the editor has written to the Rust side to put somewhere. */
async function save(name: string, kind: string, blob: Blob): Promise<string | null> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = kind === 'cdxml' || kind === 'mol' || kind === 'svg';
  const contents = text ? { text: new TextDecoder().decode(bytes) } : { bytes: native.base64(bytes) };
  return native.saveDialog(name, kind, contents);
}

const api: AppApi = mountApp({
  firstRunGuide: 'offer',
  openLinks: false,
  aboutLinks: true,
  topTools: true,
  // A window asks before it closes; this is for when it had no chance to.
  drafts: true,
  // The title bar and the menus belong to the system, which has to be told; null is whatever it is wearing itself.
  onAppearance: (a) => { void getCurrentWindow().setTheme(a === 'system' ? null : a).catch(() => {}); },
  // The application has no server of its own: the website's takes feedback from it too.
  feedbackUrl: 'https://hexsketch.com/api/feedback',
  lookUp: async (name) => (await import('../../../packages/hexsketch/src/pubchem.ts')).findStructure(name),
  // A page belongs in the user's own browser, where their sign-ins are, not in
  // a second window of a structure editor.
  openExternal: (url) => openUrl(url).catch((err: unknown) => api.flash(`Could not open ${url}: ${native.reason(err)}`)),
  // WebKit on a Mac pays no attention to a page's own idea of its paper.
  setPaper: (width, height) => native.setPaper(width, height),
  files: {
    saveNow: () => saveNow(),
    // What this drawing is called on disk, so Save As and every Export offer
    // its own name rather than "structure" or "drawing". With no file yet
    // there is nothing to offer and HexSketch's stand-in stands.
    baseName: async () => {
      const path = await native.openFilePath().catch(() => null);
      return nameOf(path)?.replace(/\.[^.]*$/, '') ?? null;
    },
    // Every Save and Export comes through here, so one dialog serves them all.
    async save(name, kind, blob) {
      try {
        const path = await save(name, kind, blob);
        // A drawing saved as a drawing is the document now, so the window is
        // named after it and it joins Open Recent; a picture exported from it
        // is neither.
        if (path && (kind === 'cdxml' || kind === 'mol')) {
          safe();
          await Promise.all([title(), installMenu()]);
        }
        if (path) api.flash(`Saved to ${path}`);
      } catch (err) {
        api.flash(native.reason(err));
      }
    },
    async open() {
      try {
        if (!(await mayDiscard())) return;
        const doc = await native.openDialog();
        if (doc) await put(doc);
      } catch (err) {
        api.flash(native.reason(err));
      }
    },
  },
});

const unsaved = new Unsaved(() => api.editor.doc.revision);

/** The drawing is on disk, or thrown away on purpose: nothing to ask about, and nothing to offer back next time. */
function safe(): void {
  unsaved.saved();
  api.settled();
}

/**
 * Ask about work that has not been saved, and do what the answer says.
 * `false` means the user went back, so whatever was about to happen must not.
 */
async function mayDiscard(): Promise<boolean> {
  api.commit();
  if (!unsaved.changed) return true;
  const name = nameOf(await native.openFilePath().catch(() => null));
  const answer = await askAboutUnsaved(name);
  if (answer === 'cancel') return false;
  if (answer === 'discard') return true;
  await saveNow();
  // Saving may have been called off at the dialog, and then the drawing is
  // still only in the window.
  return !unsaved.changed;
}

/**
 * Put a file the Rust side read into the editor, and name the window after it.
 *
 * Only if it actually opened. A file HexSketch cannot read leaves the drawing
 * as it was, and must not become the document: the window would be named
 * after a file it is not showing, and the next Save would write the drawing
 * still on screen straight over it.
 */
async function put(doc: native.NativeDocument): Promise<string | null> {
  // Whatever was open before stays open; the editor has shown the reason.
  const why = await api.openFile(doc.name, native.contentsOf(doc));
  if (why) return why;
  // Only now is this the document: the file the window is showing, the one
  // Save writes over, and the one Open Recent offers again.
  await native.adoptFile(doc.path);
  api.reveal();
  safe();
  await title();
  await installMenu();
  return null;
}

/** Whether the title was last given its dot. */
let wasChanged = false;

/** The window's title: the file being edited, as every document application does. */
async function title(): Promise<void> {
  const name = nameOf(await native.openFilePath().catch(() => null));
  // A dot before the name, as editors mark a document with work in it that is
  // not yet on disk.
  wasChanged = unsaved.changed;
  const mark = wasChanged ? '• ' : '';
  await win.setTitle(name ? `${mark}${name} — HexSketch` : `${mark}HexSketch`).catch(() => {});
}

/** The drawing written out as a given format's text. */
function serialise(format: Writable): string {
  const doc = api.editor.doc;
  return format === 'mol'
    ? writeMolfile(doc.mol, doc.style.bondLength)
    : writeCdxml(doc.mol, doc.style, doc.objects, { page: doc.page, groups: doc.groups });
}

/** A save is under way, its dialog perhaps still open. */
let writing = false;

/**
 * Save over the file being edited; with none yet, ask where to put it.
 *
 * What is written is whatever the file already is, not always CDXML: a file
 * called `.mol` with ChemDraw XML inside it is one that nothing can open,
 * HexSketch included, because every reader trusts the name before it looks.
 */
async function saveNow(): Promise<void> {
  // The page and the menu bar both know ⌘S, and one press is one save.
  if (writing) return;
  writing = true;
  try {
    api.commit();
    const path = await native.openFilePath().catch(() => null);
    let format = formatOf(path);
    // A molfile is a structure and nothing else. If the drawing has more than
    // that in it, say so now rather than let it go quietly.
    if (format === 'mol') {
      const lost = lostInMolfile(api.editor.doc.objects);
      if (lost.length) {
        const answer = await askAboutMolfile(nameOf(path) ?? 'this file', listed(lost));
        if (answer === 'cancel') return;
        // Keeping everything means it cannot go in this file: ask where instead.
        if (answer === 'cdxml') format = null;
      }
    }
    if (format) {
      const written = await native.saveOpenFile({ text: serialise(format) });
      if (written) {
        safe();
        api.flash(`Saved to ${written}`);
        await title();
        return;
      }
    }
    // Nothing to write over, or nothing this drawing fits in whole. The name
    // offered keeps the file's own, so Save As on benzene.mol suggests
    // benzene.cdxml rather than starting again at "structure".
    const suggested = nameOf(path)?.replace(/\.[^.]*$/, '') ?? 'structure';
    const saved = await native.saveDialog(`${suggested}.cdxml`, 'cdxml', { text: serialise('cdxml') });
    if (saved) {
      safe();
      api.flash(`Saved to ${saved}`);
      await Promise.all([title(), installMenu()]);
    }
  } catch (err) {
    api.flash(native.reason(err));
  } finally {
    writing = false;
  }
}

// A file dropped on the window opens, as it does in any editor. Tauri gives the
// paths; the Rust side reads them, so a file anywhere on the disk works.
void win.onDragDropEvent(async (event) => {
  if (event.payload.type !== 'drop' || gate.shut()) return;
  const [path, ...rest] = event.payload.paths;
  if (!path) return;
  try {
    // A drop replaces the drawing exactly as Open does, so it asks the same
    // question first. Without this it is the one way into the window that
    // throws away work nobody has saved without a word about it.
    if (!(await mayDiscard())) return;
    if (await put(await native.openPath(path))) return;
    // One window, one drawing: the rest of a multiple selection has nowhere to
    // go. Saying so beats appearing to lose them.
    if (rest.length) {
      const others = rest.length === 1 ? 'the other file' : `the other ${rest.length} files`;
      api.flash(`Opened ${nameOf(path)}. HexSketch shows one drawing at a time, so ${others} stayed shut`);
    }
  } catch (err) {
    api.flash(native.reason(err));
  }
});

/** What the Edit menu does to words being typed, by the name the browser has for it. */
const FOR_TEXT: Record<string, string> = { 'Edit/Select All': 'selectAll', 'Edit/Undo': 'undo', 'Edit/Redo': 'redo' };

/**
 * ⌘A, ⌘Z and ⇧⌘Z in a box being typed in are about the words in it, not the
 * drawing behind. The menu bar has the keys, so it is asked here. Cut, Copy
 * and Paste are the system's own items and find the box by themselves.
 */
function belongsToText(id: string): boolean {
  const command = FOR_TEXT[id], at = document.activeElement;
  if (!command || !(at instanceof HTMLElement)) return false;
  if (!at.isContentEditable && !at.matches('textarea, input:not([type=checkbox], [type=radio], [type=button])')) return false;
  document.execCommand(command);
  return true;
}

/** With a question or a settings card open, the drawing behind it is not to be changed or replaced. */
function heldBack(id: string): boolean {
  // Signed out: only leaving, and keeping what is there.
  if (gate.shut()) return !['save', 'quit', 'fullscreen'].includes(id);
  return /^(Edit|Object|Structure|Colors|recent)\/|^File\/(New|Open)/.test(id) && !!document.querySelector('dialog:modal');
}

/**
 * A click on the native menu bar. Most items are the editor's own and are run
 * by name; the rest are what only an application has.
 */
void listen<string>('menu', (event) => {
  const id = event.payload;
  if (belongsToText(id) || heldBack(id)) return;
  if (id === 'save') { void saveNow(); return; }
  // Said out loud rather than swallowed: a window call the application is not
  // allowed to make is rejected quietly, and a menu item that does nothing at
  // all is the hardest kind of fault to notice.
  if (id === 'quit') { void win.close().catch(complain('close the window')); return; }
  if (id === 'fullscreen') {
    void win.isFullscreen().then((on) => win.setFullscreen(!on)).catch(complain('switch full screen'));
    return;
  }
  if (id === 'chat') { void chat(); return; }
  if (id === 'account') { void openUrl('https://hexsketch.com/account').catch(complain('open hexsketch.com')); return; }
  if (id === 'sign-out') { void signOut(); return; }
  if (id === 'clear-recent') { void native.clearRecent().then(installMenu).catch(complain('empty the list')); return; }
  if (id.startsWith('recent/')) { void openRecent(id.slice('recent/'.length)); return; }
  // New throws the drawing away and there is then no file to save over.
  if (id === 'File/New') { void startNew(); return; }
  // Everything else is the editor's own item, found again by name. If it is
  // not found, the bar and the editor have drifted apart -- a menu that is
  // built from one list and run against another. Say so: a click that lands
  // on nothing is the hardest kind of fault to notice, and the user is left
  // pressing an item that will never work without knowing why.
  if (!menu.run(api, id)) api.flash(`That menu item did nothing: HexSketch could not find "${id}"`);
  // The system ticks an item itself when it is clicked, right or wrong: "Dark" chosen twice would lose its
  // tick, and "Light" keep the one it had. Say again how things stand.
  void menu.refresh(api, true).catch(() => {});
});

/** Report a window call that was refused, rather than leaving a dead menu item. */
const complain = (what: string) => (err: unknown) => api.flash(`Could not ${what}: ${native.reason(err)}`);

/** File > New: a blank sheet, once whatever is in the window is safe. */
async function startNew(): Promise<void> {
  if (!(await mayDiscard())) return;
  menu.run(api, 'File/New');
  safe();
  await native.closeFile();
  await title();
}

/** A file chosen from Open Recent. */
async function openRecent(path: string): Promise<void> {
  try {
    if (!(await mayDiscard())) return;
    await put(await native.openPath(path));
  } catch (err) {
    api.flash(native.reason(err));
    // A file that has gone leaves the menu, so it is not offered again.
    await installMenu();
  }
}

/** Put the editor's menus on the window as the operating system's own. */
async function installMenu(): Promise<void> {
  try {
    const [recent, account] = await Promise.all([native.recentFiles(), native.accountStatus()]);
    await menu.install(api, recent, account.email);
  } catch (err) {
    api.flash(`The menu bar could not be built: ${native.reason(err)}`);
  }
}

// Greying out and ticking follow the drawing, a few times a second at most: the
// editor changes many times during a drag, and the menu need only be right by
// the time it is opened or its shortcut is pressed.
let pending = 0;
api.editor.onChange(() => {
  if (pending) return;
  pending = window.setTimeout(() => {
    pending = 0;
    void menu.refresh(api).catch(() => {});
    // The title's dot, only when it has actually turned over.
    if (unsaved.changed !== wasChanged) void title();
  }, 60);
});

/** The sign-in has come to an end: ask for another, over the drawing, which stays as it is. */
async function lockedOut(now?: native.AccountStatus): Promise<void> {
  if (gate.shut()) return;
  await gate.enter(now);
  await installMenu();
  // A file double-clicked meanwhile has been waiting.
  void takeWaitingFile();
}
async function signOut(): Promise<void> {
  if (!(await mayDiscard())) return;
  await native.accountSignOut().catch(complain('sign out'));
  await lockedOut();
}

/** Ask AI: the chat, and the chemistry it brings, loaded the first time it is opened. */
async function chat(): Promise<void> {
  try {
    const [{ toggleChat }, { desktopBackend, load }] = await Promise.all([
      import('@hexsketch/web/chat'),
      import('./openrouter.ts'),
    ]);
    await load();
    toggleChat(api, desktopBackend);
  } catch (err) {
    api.flash(`The chat did not load: ${native.reason(err)}`);
  }
}

const ask = Object.assign(document.createElement('button'), {
  type: 'button', className: 'ask-ai', textContent: 'Ask AI', title: 'Chat with an AI about your structures',
});
ask.addEventListener('click', () => { void chat(); });
// The operating system draws the menu bar here, so the editor's own one would
// be the same menus twice. Its items are not lost: the native bar is built
// from them. The colour swatches, which are a panel and not a list and so
// cannot be a menu item, stay on the right-click menu, as on the website.
document.getElementById('menu')!.replaceChildren(ask);

/**
 * A file the operating system handed over: double-clicked in Finder or
 * Explorer, chosen with "Open with", or opened while HexSketch was already
 * running.
 *
 * The Rust side holds it and only says that it is there; this comes and takes
 * it. Nothing is pushed at the window and nothing is timed, so a file that
 * arrives before this listener exists still waits, and being told twice is
 * harmless because the second ask finds nothing.
 */
async function takeWaitingFile(): Promise<void> {
  if (gate.shut()) return;
  try {
    const doc = await native.takePendingFile();
    if (!doc) return;
    // A file arriving while something unsaved is on the sheet must not
    // overwrite it without asking, exactly as Open does not.
    if (!(await mayDiscard())) return;
    const why = await put(doc);
    // Said in a dialog, not in the status bar. Nobody is watching the window
    // when the operating system starts HexSketch to open a file: the line
    // would fade in three seconds, behind the welcome guide on a first run,
    // and all the user would see is an empty sheet and no reason for it.
    if (why) await message(why, { title: 'HexSketch', kind: 'error' });
  } catch (err) {
    api.flash(native.reason(err));
  }
}
void listen('file-waiting', () => { void takeWaitingFile(); });

// Closing the window is the last chance to keep the drawing.
void win.onCloseRequested(async (event) => {
  if (unsaved.changed) {
    event.preventDefault();
    if (await mayDiscard()) {
      safe();
      await win.close();
    }
    return;
  }
  // Closing with everything saved: there is no work here to bring back.
  api.settled();
});

// Where the window was and how big, so it opens where it was left.
let saving = 0;
let kept: Parameters<typeof native.rememberWindow>[0] | null = null;
/** In full screen, or only just out of it. */
let full = false;
const remember = () => {
  clearTimeout(saving);
  saving = window.setTimeout(async () => {
    try {
      // Full screen is not a size to come back to.
      if (await win.isFullscreen()) return;
      if (full) {
        full = false;
        // A Mac can bring the window back at the size it was made, not the size it had.
        if (kept && !kept.maximised) {
          await win.setSize(new LogicalSize(kept.width, kept.height));
          if (kept.x !== null && kept.y !== null) await win.setPosition(new LogicalPosition(kept.x, kept.y));
        }
      }
      const size = await win.innerSize();
      const at = await win.outerPosition();
      const scale = await win.scaleFactor();
      kept = {
        width: size.width / scale, height: size.height / scale,
        x: at.x / scale, y: at.y / scale, maximised: await win.isMaximized(),
      };
      await native.rememberWindow(kept);
    } catch { /* a window that is closing cannot be measured */ }
  }, 400);
};
void win.onResized(async () => {
  const now = await win.isFullscreen().catch(() => false);
  if (now) full = true;
  // Leaving full screen, a Mac gives the keys to the window rather than the
  // page in it, and nothing typed arrives until the drawing is clicked.
  else if (full) void getCurrentWebview().setFocus().catch(() => {});
  remember();
});
void win.onMoved(remember);
// How it stands before anything has moved it.
remember();

gate.keepUp((now) => { void lockedOut(now); });
void title();
menu.passAltOn();
void installMenu();
// A file HexSketch was started to open is already waiting by now.
void takeWaitingFile();

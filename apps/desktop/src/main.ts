import './style.css';
import { mountApp, type AppApi } from '@hexsketch/web';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { writeCdxml } from '@hexsketch/core';
import * as menu from './menu.ts';
import * as native from './native.ts';
import { askAboutUnsaved, Unsaved } from './unsaved.ts';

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

/** Hand bytes the editor has written to the Rust side to put somewhere. */
async function save(name: string, kind: string, blob: Blob): Promise<string | null> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = kind === 'cdxml' || kind === 'mol' || kind === 'svg';
  const contents = text ? { text: new TextDecoder().decode(bytes) } : { bytes: native.base64(bytes) };
  return native.saveDialog(name, kind, contents);
}

const api: AppApi = mountApp({
  firstRunGuide: true,
  openLinks: false,
  aboutLinks: true,
  // A page belongs in the user's own browser, where their sign-ins are, not in
  // a second window of a structure editor.
  openExternal: (url) => openUrl(url).catch((err: unknown) => api.flash(`Could not open ${url}: ${native.reason(err)}`)),
  files: {
    // Every Save and Export comes through here, so one dialog serves them all.
    async save(name, kind, blob) {
      try {
        const path = await save(name, kind, blob);
        // A drawing saved as a drawing is the document now, so the window is
        // named after it and it joins Open Recent; a picture exported from it
        // is neither.
        if (path && (kind === 'cdxml' || kind === 'mol')) {
          unsaved.saved();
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

const unsaved = new Unsaved(() => api.editor.doc.undoDepth);

/**
 * Ask about work that has not been saved, and do what the answer says.
 * `false` means the user went back, so whatever was about to happen must not.
 */
async function mayDiscard(): Promise<boolean> {
  if (!unsaved.changed) return true;
  const name = (await native.openFilePath().catch(() => null))?.split(/[\\/]/).pop() ?? null;
  const answer = await askAboutUnsaved(name);
  if (answer === 'cancel') return false;
  if (answer === 'discard') return true;
  await saveNow();
  // Saving may have been called off at the dialog, and then the drawing is
  // still only in the window.
  return !unsaved.changed;
}

/** Put a file the Rust side read into the editor, and name the window after it. */
async function put(doc: native.NativeDocument): Promise<void> {
  await api.openFile(doc.name, native.contentsOf(doc));
  api.reveal();
  unsaved.saved();
  await title();
  await installMenu();
}

/** The window's title: the file being edited, as every document application does. */
async function title(): Promise<void> {
  const path = await native.openFilePath().catch(() => null);
  const name = path?.split(/[\\/]/).pop();
  // A dot before the name, as editors mark a document with work in it that is
  // not yet on disk.
  const mark = unsaved.changed ? '• ' : '';
  await win.setTitle(name ? `${mark}${name} — HexSketch` : `${mark}HexSketch`).catch(() => {});
}

/** Save over the file being edited; with none yet, ask where to put it. */
async function saveNow(): Promise<void> {
  const doc = api.editor.doc;
  const cdxml = writeCdxml(doc.mol, doc.style, doc.objects, { page: doc.page, groups: doc.groups });
  try {
    const written = await native.saveOpenFile({ text: cdxml });
    if (written) {
      unsaved.saved();
      api.flash(`Saved to ${written}`);
      await title();
      return;
    }
    const path = await native.saveDialog('structure.cdxml', 'cdxml', { text: cdxml });
    if (path) {
      unsaved.saved();
      api.flash(`Saved to ${path}`);
      await Promise.all([title(), installMenu()]);
    }
  } catch (err) {
    api.flash(native.reason(err));
  }
}

// A file dropped on the window opens, as it does in any editor. Tauri gives the
// paths; the Rust side reads them, so a file anywhere on the disk works.
void win.onDragDropEvent(async (event) => {
  if (event.payload.type !== 'drop') return;
  const [path] = event.payload.paths;
  if (!path) return;
  try {
    await put(await native.openPath(path));
  } catch (err) {
    api.flash(native.reason(err));
  }
});

/**
 * A click on the native menu bar. Most items are the editor's own and are run
 * by name; the rest are what only an application has.
 */
void listen<string>('menu', (event) => {
  const id = event.payload;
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
  if (id.startsWith('recent/')) { void openRecent(id.slice('recent/'.length)); return; }
  // New throws the drawing away and there is then no file to save over.
  if (id === 'File/New') { void startNew(); return; }
  menu.run(api, id);
});

/** Report a window call that was refused, rather than leaving a dead menu item. */
const complain = (what: string) => (err: unknown) => api.flash(`Could not ${what}: ${native.reason(err)}`);

/** File > New: a blank sheet, once whatever is in the window is safe. */
async function startNew(): Promise<void> {
  if (!(await mayDiscard())) return;
  menu.run(api, 'File/New');
  unsaved.saved();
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
    await menu.install(api, await native.recentFiles());
  } catch (err) {
    api.flash(`The menu bar could not be built: ${native.reason(err)}`);
  }
}

// Greying out and ticking follow the drawing, at most once a frame: the editor
// changes many times during a drag, and the menu need only be right by the
// time it is opened.
let pending = 0;
let wasChanged = false;
api.editor.onChange(() => {
  if (pending) return;
  pending = requestAnimationFrame(() => {
    pending = 0;
    void menu.refresh(api).catch(() => {});
    // The title's dot, only when it has actually turned over.
    if (unsaved.changed !== wasChanged) { wasChanged = unsaved.changed; void title(); }
  });
});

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

// A file the application was opened with: double-clicked in Finder or Explorer,
// or chosen with "Open with". The Rust side has read it already.
void listen<native.NativeDocument>('opened-with', (event) => { void put(event.payload); });

// Closing the window is the last chance to keep the drawing.
void win.onCloseRequested(async (event) => {
  if (unsaved.changed) {
    event.preventDefault();
    if (await mayDiscard()) {
      unsaved.saved();
      await win.close();
    }
  }
});

// Where the window was and how big, so it opens where it was left.
let saving = 0;
const remember = () => {
  clearTimeout(saving);
  saving = window.setTimeout(async () => {
    try {
      const size = await win.innerSize();
      const at = await win.outerPosition();
      const scale = await win.scaleFactor();
      await native.rememberWindow({
        width: size.width / scale, height: size.height / scale,
        x: at.x / scale, y: at.y / scale, maximised: await win.isMaximized(),
      });
    } catch { /* a window that is closing cannot be measured */ }
  }, 400);
};
void win.onResized(remember);
void win.onMoved(remember);

void title();
void installMenu();

import test from 'node:test';
import assert from 'node:assert/strict';

import type { MenuBarMenu, MenuItem } from '@hexsketch/web/menus';
import { reportMenuFailures, runMenuItem } from '@hexsketch/web/menus';
import { accelerator, altWatcher, lettered, run, states, tree, type Node } from '../src/menu.ts';

/**
 * The native menu bar is built from the editor's own menus, so what is tested
 * here is the crossing: that every item arrives with its shortcut in the form
 * the operating system wants, that what the editor greys out or ticks arrives
 * greyed out or ticked, and that a click finds its way back to the function
 * the editor would have run itself.
 */

/** A stand-in editor whose menus are whatever a test needs. */
const editor = (menus: MenuBarMenu[]) => ({ menus });

/** The item at a path, for checking what crossed. */
function at(nodes: Node[], path: string): Node | undefined {
  let found: Node | undefined;
  let list = nodes;
  for (const label of path.split('/')) {
    found = list.find((n) => n.label === label);
    if (!found) return undefined;
    list = found.children ?? [];
  }
  return found;
}

const file = (items: MenuItem[]): MenuBarMenu[] => [{ title: 'File', items: () => items }];

test('a shortcut written as a Mac menu writes it becomes one the system understands', () => {
  assert.equal(accelerator('⌘S'), 'CmdOrCtrl+S');
  assert.equal(accelerator('⇧⌘Z'), 'Shift+CmdOrCtrl+Z');
  assert.equal(accelerator('⌥⌘N'), 'Alt+CmdOrCtrl+N');
  assert.equal(accelerator('⌥⇧⌘O'), 'Shift+Alt+CmdOrCtrl+O');
  // CmdOrCtrl, so the same menu is Command on a Mac and Control on Windows.
  assert.ok(accelerator('⌘D')!.includes('CmdOrCtrl'));
  assert.equal(accelerator(undefined), undefined);
});

test('the keys the editor draws as symbols become the keys that are pressed', () => {
  // Zooming in is Control and the "=" key, where "+" is printed: nobody
  // reaches for the shift, and every browser and editor binds it that way.
  assert.equal(accelerator('⌘+'), 'CmdOrCtrl+Equal');
  assert.equal(accelerator('⌘−'), 'CmdOrCtrl+Minus');
  assert.equal(accelerator('⌫'), 'Backspace');
  assert.equal(accelerator('⌘/'), 'CmdOrCtrl+/');
});

test('greyed out in the editor is greyed out in the menu bar', () => {
  const menus = file([
    { label: 'Save as MOL', run: () => {}, enabled: false },
    { label: 'New', run: () => {} },
  ]);
  const built = tree(editor(menus), []);
  assert.equal(at(built, 'File/Save as MOL')?.enabled, false);
  // An item that says nothing about it is available, as it is in the editor.
  assert.equal(at(built, 'File/New')?.enabled, true);
});

test('a tick in the editor is a tick in the menu bar, and only there', () => {
  const menus: MenuBarMenu[] = [{ title: 'View', items: () => [
    { label: 'Show Rulers', checked: true, run: () => {} },
    { label: 'Show Grid', checked: false, run: () => {} },
    { label: 'Zoom In', run: () => {} },
  ] }];
  const built = tree(editor(menus), []);
  assert.equal(at(built, 'View/Show Rulers')?.checked, true);
  assert.equal(at(built, 'View/Show Grid')?.checked, false);
  // Not a check item at all: it must not come out with an empty box beside it.
  assert.equal(at(built, 'View/Zoom In')?.checked, undefined);
});

test('submenus cross whole, however deep', () => {
  const menus: MenuBarMenu[] = [{ title: 'Object', items: () => [
    { label: 'Align', submenu: () => [
      { label: 'Left Edges', run: () => {} },
      { label: 'More', submenu: () => [{ label: 'Deeper', run: () => {} }] },
    ] },
  ] }];
  const built = tree(editor(menus), []);
  assert.equal(at(built, 'Object/Align/Left Edges')?.id, 'Object/Align/Left Edges');
  assert.equal(at(built, 'Object/Align/More/Deeper')?.id, 'Object/Align/More/Deeper');
});

test('a panel of colour swatches is left out, because a menu cannot hold one', () => {
  const menus: MenuBarMenu[] = [{ title: 'Colors', items: () => [
    { label: 'Color', panel: () => {} },
    { label: 'Color by Element', run: () => {} },
  ] }];
  const built = tree(editor(menus), []);
  assert.equal(at(built, 'Colors/Color'), undefined, 'the swatches stay on the right-click menu');
  assert.ok(at(built, 'Colors/Color by Element'));
});

test('a click runs the editor\'s own function, with the drawing as it is now', () => {
  let ran = 0;
  const menus: MenuBarMenu[] = [{ title: 'Object', items: () => [
    { label: 'Align', submenu: () => [{ label: 'Left Edges', run: () => { ran++; } }] },
  ] }];
  assert.equal(run(editor(menus), 'Object/Align/Left Edges'), true);
  assert.equal(ran, 1);
  // A name that is not there does nothing, and says so rather than throwing:
  // a menu built a moment ago may name an item the editor no longer offers.
  assert.equal(run(editor(menus), 'Object/Align/Nowhere'), false);
  assert.equal(run(editor(menus), 'Nothing/At All'), false);
  assert.equal(ran, 1);
});

test('the items are asked for afresh each time, so a click is never stale', () => {
  let enabled = false;
  let ran = 0;
  const menus: MenuBarMenu[] = [{ title: 'File', items: () => [
    { label: 'Save as MOL', enabled, run: () => { ran++; } },
  ] }];
  assert.equal(at(tree(editor(menus), []), 'File/Save as MOL')?.enabled, false);
  // The user draws something.
  enabled = true;
  assert.equal(at(tree(editor(menus), []), 'File/Save as MOL')?.enabled, true);
  assert.equal(states(editor(menus)).find((s) => s.id === 'File/Save as MOL')?.enabled, true);
  run(editor(menus), 'File/Save as MOL');
  assert.equal(ran, 1);
});

test('separators and panels are not reported as items that can be greyed out', () => {
  const menus: MenuBarMenu[] = [{ title: 'Colors', items: () => [
    { label: 'Color', panel: () => {} },
    'sep',
    { label: 'Color by Element', run: () => {} },
  ] }];
  assert.deepEqual(states(editor(menus)), [{ id: 'Colors/Color by Element', enabled: true, checked: false }]);
});

test('Save writes over the file being edited, which the website has no item for', () => {
  const built = tree(editor(file([{ label: 'New', run: () => {} }, { label: 'Open…', run: () => {} }])), []);
  const items = at(built, 'File')?.children ?? [];
  const save = items.find((n) => n.id === 'save');
  assert.ok(save, 'the application has a Save');
  assert.equal(save.accelerator, 'CmdOrCtrl+S');
  // It sits under Open, where every document application puts it.
  assert.ok(items.indexOf(save) > items.findIndex((n) => n.label === 'Open…'));
});

test('Save As is named as an application names it', () => {
  // On the website every save is a download, so "Save as CDXML" says it all.
  // Here Save writes over the file and this one asks where to put it.
  const built = tree(editor(file([{ label: 'Open…', run: () => {} }, { label: 'Save as CDXML', run: () => {} }])), []);
  assert.equal(at(built, 'File/Save As…')?.accelerator, 'CmdOrCtrl+Shift+S');
  assert.equal(at(built, 'File/Save as CDXML'), undefined);
  // Its name is still the editor's, so the click finds the editor's function.
  assert.equal(at(built, 'File/Save As…')?.id, 'File/Save as CDXML');
});

test('files opened before are offered again, and only when there are some', () => {
  const menus = file([{ label: 'Open…', run: () => {} }]);
  assert.equal(at(tree(editor(menus), []), 'File/Open Recent'), undefined, 'nothing to offer yet');
  const recent = [{ path: '/a/aspirin.cdxml', name: 'aspirin.cdxml' }, { path: '/b/boc.mol', name: 'boc.mol' }];
  const built = tree(editor(menus), recent);
  const list = at(built, 'File/Open Recent')?.children ?? [];
  const files = list.filter((n) => !n.separator && n.id !== 'clear-recent');
  assert.deepEqual(files.map((n) => n.label), ['aspirin.cdxml', 'boc.mol']);
  // Named by the whole path, because two folders may hold the same name.
  assert.deepEqual(files.map((n) => n.id), ['recent//a/aspirin.cdxml', 'recent//b/boc.mol']);
  // The way out of the list, under a line, as every document application has.
  assert.equal(list[list.length - 1]?.id, 'clear-recent');
  assert.equal(list[list.length - 1]?.label, 'Clear Menu');
  assert.ok(list[list.length - 2]?.separator, 'a line above it');
  // Its id must not start with "recent/", or clicking it would be read as a
  // path and HexSketch would try to open a file called "clear".
  assert.ok(!list[list.length - 1]!.id.startsWith('recent/'));
});

test('each platform gets the menus it expects', () => {
  const menus = file([{ label: 'New', run: () => {} }]);
  const mac = tree(editor(menus), [], 'mac').map((m) => m.label);
  const other = tree(editor(menus), [], 'other').map((m) => m.label);
  // macOS: the application's own menu first, and a Window menu.
  assert.equal(mac[0], 'HexSketch');
  assert.ok(mac.includes('Window'));
  assert.ok(!at(tree(editor(menus), [], 'mac'), 'File/Exit'), 'Quit lives in the application menu on a Mac');
  // Windows and Linux: no application menu, and Exit at the foot of File.
  assert.equal(other[0], 'File');
  assert.ok(!other.includes('Window'));
  assert.equal(at(tree(editor(menus), [], 'other'), 'File/Exit')?.accelerator, 'CmdOrCtrl+Q');
  // Help is last on both.
  assert.equal(mac.at(-1), 'Help');
  assert.equal(other.at(-1), 'Help');
});

test('the help items leave the File menu for a Help menu, as on a desktop', () => {
  const menus = file([
    { label: 'New', run: () => {} },
    { label: 'Getting Started Guide', run: () => {} },
    { label: 'Star on GitHub', run: () => {} },
  ]);
  const built = tree(editor(menus), []);
  assert.equal(at(built, 'File/Getting Started Guide'), undefined);
  assert.ok(at(built, 'Help/Getting Started Guide'));
  assert.ok(at(built, 'Help/Star on GitHub'));
  // And they still name the editor's own items, so they still work.
  assert.equal(at(built, 'Help/Star on GitHub')?.id, 'File/Star on GitHub');
});

test('cut, copy and paste are the system\'s, so a copy still carries the structure', () => {
  // The webview turns the system's copy into the event the editor listens for,
  // which puts a picture, CDXML and SMILES on the clipboard at once. An item
  // of our own would copy the selected text of the page, which is nothing.
  const menus: MenuBarMenu[] = [{ title: 'Edit', items: () => [
    { label: 'Undo', run: () => {} },
    { label: 'Copy for AI', run: () => {} },
  ] }];
  const built = tree(editor(menus), []);
  assert.equal(at(built, 'Edit/Copy')?.predefined, 'copy');
  assert.equal(at(built, 'Edit/Paste')?.predefined, 'paste');
  // Undo is the editor's: only it knows what the last change to the drawing was.
  assert.equal(at(built, 'Edit/Undo')?.predefined, undefined);
  assert.equal(at(built, 'Edit/Undo')?.id, 'Edit/Undo');
  // And the editor's other Edit items are still there.
  assert.ok(at(built, 'Edit/Copy for AI'));
});

/** Every node in the built menu, however deep. */
function* walk(nodes: Node[]): Generator<Node> {
  for (const n of nodes) {
    yield n;
    if (n.children) yield* walk(n.children);
  }
}

test('quitting goes through the window, so the drawing is asked about first', () => {
  // The operating system's own Quit is terminate:, which ends the process
  // where it stands -- tao implements no applicationShouldTerminate:, so
  // nothing is asked and an unsaved drawing is gone with it. Quit has to be
  // an ordinary item, reaching the handler that closes the window, because
  // closing the window is what runs the unsaved guard.
  for (const platform of ['mac', 'other'] as const) {
    const built = tree(editor(file([{ label: 'Save', run: () => {} }])), [], platform);
    const quits = [...walk(built)].filter((n) => n.id === 'quit');
    assert.equal(quits.length, 1, `${platform}: exactly one way out`);
    const quit = quits[0]!;
    assert.equal(quit.predefined, undefined, "must not be the operating system's own");
    assert.equal(quit.accelerator, 'CmdOrCtrl+Q');
    assert.ok(quit.enabled);
  }
});

test("nothing in the menu quits behind the drawing's back", () => {
  for (const platform of ['mac', 'other'] as const) {
    const built = tree(editor(file([{ label: 'Save', run: () => {} }])), [], platform);
    for (const n of walk(built)) {
      assert.notEqual(n.predefined, 'quit', `${n.label} would end the process unasked`);
    }
  }
});

/**
 * Items the bar invents, which the editor knows nothing about, and which
 * therefore have to be handled by name in main.ts. One added without its
 * handler is a menu item that does nothing at all when clicked: it falls past
 * every branch to run(), which cannot find it among the editor's own menus.
 */
test('every item the bar invents is one the application answers', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'editor.ts'), 'utf8');
  const handled = new Set([...main.matchAll(/id === '([^']+)'/g)].map((m) => m[1]!));
  const prefixes = [...main.matchAll(/id\.startsWith\('([^']+)'\)/g)].map((m) => m[1]!);
  assert.ok(handled.size > 0 && prefixes.length > 0, 'the handlers were not found: has editor.ts changed shape?');

  const items: MenuItem[] = [{ label: 'Save as MOL', run: () => {} }];
  const mine = new Set(['File/Save as MOL']);
  for (const platform of ['mac', 'other'] as const) {
    const built = tree(editor(file(items)), [{ path: '/a/b.mol', name: 'b.mol' }], platform);
    for (const n of walk(built)) {
      if (n.separator || n.predefined || n.children || !n.enabled) continue;
      if (mine.has(n.id)) continue; // the editor's own: run() finds these
      assert.ok(
        handled.has(n.id) || prefixes.some((p) => n.id.startsWith(p)),
        `${platform}: "${n.label}" (${n.id}) is invented by the bar but editor.ts answers no such id`,
      );
    }
  }
});

// A menu item that fails used to do nothing at all: the click was swallowed
// and the application sat there, so Save as MOL on a drawing of more than 999
// atoms -- more than the format can hold -- looked exactly like a menu that
// had stopped working.

test('a failing menu item is reported, with the item named', async () => {
  const said: string[] = [];
  reportMenuFailures((m) => said.push(m));
  await runMenuItem({ label: 'Save as MOL', run: () => { throw new Error('too large for a V2000 molfile (999 atoms)'); } });
  assert.deepEqual(said, ['Save as MOL failed: too large for a V2000 molfile (999 atoms)']);
});

test('nothing is said when the item works', async () => {
  const said: string[] = [];
  reportMenuFailures((m) => said.push(m));
  let ran = false;
  await runMenuItem({ label: 'Save', run: () => { ran = true; } });
  assert.ok(ran, 'the item still runs');
  assert.deepEqual(said, []);
});

test('an item that fails after it returns is caught too', async () => {
  // Items that do their work in the background would otherwise become a
  // rejected promise nobody is holding, which is the same silence again.
  const said: string[] = [];
  reportMenuFailures((m) => said.push(m));
  await runMenuItem({ label: 'Export', run: (() => Promise.reject(new Error('the disk is full'))) as () => void });
  assert.deepEqual(said, ['Export failed: the disk is full']);
});

test('an item with nothing to run is not a failure', async () => {
  const said: string[] = [];
  reportMenuFailures((m) => said.push(m));
  await runMenuItem({ label: 'Heading' });
  assert.deepEqual(said, []);
});

test('a Mac gets the system\'s own full screen item, so that it does not add a second', () => {
  const view = (platform: 'mac' | 'other') => tree(editor(file([{ label: 'New', run: () => {} }])), [], platform).find((m) => m.label === 'View')!.children!;
  assert.equal(view('mac').at(-1)!.predefined, 'fullscreen');
  assert.equal(view('other').at(-1)!.id, 'fullscreen');
});

test('New has the shortcut every application gives it', () => {
  const built = tree(editor(file([{ label: 'New', run: () => {} }])), []);
  assert.equal(built.find((m) => m.label === 'File')!.children![0]!.accelerator, 'CmdOrCtrl+N');
});

test('on Windows every menu along the bar opens with Alt and a letter of its own', () => {
  const bar = lettered(tree(editor([]), [], 'other'), 'other');
  assert.deepEqual(bar.map((n) => n.label), ['&File', '&Edit', '&View', '&Object', '&Structure', '&Colors', 'Ch&at', '&Help']);
  // A Mac has no such letters.
  assert.ok(lettered(tree(editor([]), [], 'mac'), 'mac').every((n) => !n.label.includes('&')));
});

test('an "&" in the name of a recent file is still there in the menu', () => {
  const menus: MenuBarMenu[] = [{ title: 'File', items: () => [{ label: 'Open…', run: () => {} }] }];
  const built = lettered(tree(editor(menus), [{ path: '/a/A&B.cdxml', name: 'A&B.cdxml' }], 'mac'), 'mac');
  assert.ok(at(built, 'File/Open Recent/A&&B.cdxml'), 'doubled, which is how the operating system is told of one');
});

test('Alt reaches the menu bar with a letter or alone, and not when it was for something else', () => {
  const watch = () => {
    const asked = altWatcher(() => new Set(['f']));
    return (type: string, key = '', more = {}) => asked({ type, key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, ...more });
  };
  let k = watch();
  k('keydown', 'Alt', { altKey: true });
  assert.equal(k('keydown', 'f', { altKey: true }), 'f');
  assert.equal(k('keyup', 'Alt'), null, 'the menu is open: letting go of Alt is not a second ask');
  assert.equal(k('keydown', 'q', { altKey: true }), null, 'no menu has this letter');
  assert.equal(k('keydown', 'f', { altKey: true, ctrlKey: true }), null, 'AltGr types a letter');
  k = watch();
  k('keydown', 'Alt', { altKey: true }); k('keydown', 'Alt', { altKey: true, repeat: true });
  assert.equal(k('keyup', 'Alt'), '', 'Alt alone steps onto the bar');
  for (const other of ['pointerdown', 'blur', 'wheel']) {
    k('keydown', 'Alt', { altKey: true }); k(other);
    assert.equal(k('keyup', 'Alt'), null, `Alt was for the ${other}`);
  }
});

test('what is moved to Help leaves no stack of dividers behind', () => {
  const act = (label: string) => ({ label, run: () => {} });
  const menus: MenuBarMenu[] = [{ title: 'File', items: () => [act('New'), act('Open…'), 'sep', act('Save as CDXML'), act('Print…'), 'sep', act('Drawing Settings…'), 'sep', act('Getting Started Guide'), 'sep', act('Send Feedback…')] }];
  for (const platform of ['mac', 'other'] as const) {
    const file = tree(editor(menus), [], platform).find((n) => n.id === 'File')!.children!;
    const drawn = file.map((n) => (n.separator ? '-' : n.label));
    assert.deepEqual(drawn, ['New', 'Open…', '-', 'Save', 'Save As…', 'Print…', '-', 'Drawing Settings…', ...(platform === 'mac' ? [] : ['-', 'Exit'])]);
  }
});

test('the bar says whose copy it is, and where to sign out', () => {
  const ids = (platform: 'mac' | 'other') => tree(editor([]), [], platform, 'marie@example.org').find((m) => m.children?.some((n) => n.id === 'sign-out'))!;
  assert.equal(ids('mac').id, 'app'); assert.equal(ids('other').id, 'Help');
  assert.ok(ids('mac').children!.some((n) => n.label === 'Signed in as marie@example.org' && !n.enabled));
});

import { alarming, screenHazards, HAZARD_DISCLAIMER, type Hazard, altTextFor, decodePayload, payloadFromPng, pngWithPayload, documentSize, layout2D, objectPoints, isSequence, readMolfile, writeMolfile, writeSmiles, readCdxmlDocument, readCdxmlPage, readCdxmlStyle, writeCdxml, aiSummary, readStructureLink, structureLink, ANALYSIS_ITEMS, DEFAULT_STYLE, Molecule, paletteId, PALETTES, type DocObject, type DrawingStyle, type PageSettings } from '@hexsketch/core';
import { depict, toPdf, toSvg, type Depiction } from '@hexsketch/render';
import { Editor, EditorDocument, type Tool } from '@hexsketch/editor';
import { nameMolecule } from '@hexsketch/naming';
import { ICONS } from './icons.ts';
import { createCaptionEditor } from './textedit.ts';
import { arrowFlyout, HIGHLIGHT_COLORS, popover, RING_FILL_COLORS, shapeFlyout, swatchGrid, type FlyoutEntry } from './flyouts.ts';
import { clipboardContent, copyStructure, smilesFromClipboard, structureFromClipboard, structureFromImages, structureImage, svgToPng, EXPORT_MAX_PIXELS } from './clipboard.ts';
import { menuBar, openMenu, reportMenuFailures, type MenuBarMenu, type MenuItem } from './menus.ts';
import { recallCopy, rememberCopy } from './recent.ts';
import { documentSettingsDialog, drawRuler, loadPrefs, PT_PER, savePrefs } from './docsettings.ts';
import { drawingSettingsDialog, loadStyleLibrary, saveStyleLibrary } from './drawsettings.ts';
import { guideIsSeen, guideSeen, openGuide } from './guide.ts';
import { openFeedback } from './feedback.ts';
import { APPEARANCES, applyAppearance, onSystemAppearance, type Appearance } from './theme.ts';
import { play, setSounds, soundFor, type Tally } from './sound.ts';
import { ago, openDrafts, type Draft } from './drafts.ts';
import { openQuickAdd } from './quickadd.ts';
import { openShortcuts } from './shortcuts.ts';
import { keysFor, onMac } from './keys.ts';
import { printSheets } from './print.ts';
import { brief, factsOf } from './facts.ts';

/** Small icons for the Arrange menu: boxes lined up against a guide. */
const box = (x: number, y: number, w: number, h: number) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.8"/>`;
const ico = (body: string, guide: string) => `<svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.3">${body}<path d="${guide}" stroke-dasharray="1.5 1.3" stroke-width="1.1"/></svg>`;
const ALIGN_ICONS = {
  left: ico(box(3, 3, 9, 4) + box(3, 10, 13, 4), 'M2 1v16'),
  hcenter: ico(box(4.5, 3, 9, 4) + box(2.5, 10, 13, 4), 'M9 1v16'),
  right: ico(box(6, 3, 9, 4) + box(2, 10, 13, 4), 'M16 1v16'),
  top: ico(box(3, 3, 4, 9) + box(10, 3, 4, 13), 'M1 2h16'),
  vcenter: ico(box(3, 4.5, 4, 9) + box(10, 2.5, 4, 13), 'M1 9h16'),
  bottom: ico(box(3, 6, 4, 9) + box(10, 2, 4, 13), 'M1 16h16'),
  dh: ico(box(1.5, 5, 3, 8) + box(7.5, 5, 3, 8) + box(13.5, 5, 3, 8), ''),
  dv: ico(box(5, 1.5, 8, 3) + box(5, 7.5, 8, 3) + box(5, 13.5, 8, 3), ''),
};

export interface AppAction { label: string; run: (api: AppApi) => void | Promise<void> }
export interface AppOptions {
  actions?: AppAction[];
  zoom?: number;
  /** Show the getting-started guide the first time HexSketch opens in this browser (the standalone app). */
  firstRunGuide?: boolean | 'offer';
  /** Open the structure in the page address (hexsketch.com/#smiles=… or #cdxml=…), on load and when it changes (the standalone app). */
  openLinks?: boolean;
  /** File menu items for the HexSketch for AI page and the GitHub repo, each opened in a new tab (the standalone app). */
  aboutLinks?: boolean;
  /** The page new drawings are laid out on, in place of the user's saved default (the in-chat editor's is two A4 pages wide). */
  page?: PageSettings;
  /**
   * A host that owns files, in place of the browser's download and file input:
   * the desktop app, which saves and opens through the operating system's own
   * dialogs. `save` is given the name HexSketch suggests, the kind of file and
   * its bytes; `open` is asked to put a file to the editor through
   * {@link AppApi.openFile}.
   */
  files?: {
    save?: (name: string, kind: 'cdxml' | 'mol' | 'png' | 'svg' | 'pdf', blob: Blob) => void | Promise<void>;
    open?: () => void | Promise<void>;
    /**
     * Cmd+S, for a host whose Save writes over a file. On a Mac the page is
     * given the key before the menu bar is, so without this the page's own
     * Save, which always asks where, would answer in place of the menu's.
     */
    saveNow?: () => void | Promise<void>;
    /**
     * What the drawing is called where the host keeps it, without its
     * extension, or null when it is not in a file yet.
     *
     * A host that has a file for the drawing says so, and every dialog then
     * offers that name rather than HexSketch's stand-in: Save As on
     * `tosylate-route.cdxml` offers `tosylate-route.cdxml`, and exporting it
     * offers `tosylate-route.png`. On the website there is no file, so the
     * stand-in is all there is and nothing changes.
     */
    baseName?: () => string | null | Promise<string | null>;
  };
  /**
   * How to open a link to somewhere else. The desktop application sends them
   * to the user's own browser, where their sign-ins are and where a page
   * belongs; in a browser they open in a new tab, as they always have.
   */
  openExternal?: (url: string) => void | Promise<void>;
  /** Told the size of the printed page, in points, before printing, where the page's own word for it is not heeded. */
  setPaper?: (width: number, height: number) => Promise<void>;
  /** Undo, redo and the quick-add box in the top bar (the standalone apps; in a chat the bar is full). */
  topTools?: boolean;
  /** Keep the drawing on this computer as it is made, and offer it again after a crash or a closed tab. */
  drafts?: boolean;
  /** Always the light window, whatever the user has set (a host that has its own idea of light and dark). */
  lightOnly?: boolean;
  /** Told the appearance at the start and when the user changes it, for a host with a window of its own to match. */
  onAppearance?: (a: Appearance) => void;
  /** Where Send Feedback goes, for a host that is not the website. */
  feedbackUrl?: string;
  /** Find a compound by name somewhere else, for quick add; only used when the user asks for it. */
  lookUp?: (name: string) => Promise<{ name: string; smiles: string }>;
}
export interface AppApi {
  editor: Editor;
  flash: (msg: string) => void;
  /**
   * Replace the drawing. `centre` moves it (atoms, arrows and captions) to the
   * middle of the sheet as far as it is in view, and zooms out if it doesn't fit.
   */
  load: (mol: Molecule, style?: DrawingStyle, objects?: DocObject[], opts?: { centre?: boolean }) => void;
  /** If any of the drawing is out of view, zoom out until it all shows and scroll it to the middle. */
  reveal: () => void;
  image: () => ReturnType<typeof structureImage>;
  /**
   * Open a file's contents, whatever HexSketch can read: CDXML, a molfile or
   * an SD file's first record, or a PNG with a structure in it. For a host
   * that finds files itself (the desktop app) and for files dropped on the
   * window.
   *
   * Null means it opened. Anything else is why it did not, already shown in
   * the window and returned so a host can say it more loudly: the desktop
   * application puts it in a dialog when the file came from a double-click in
   * Finder, where a line in the status bar would go unread. A host that keeps
   * track of which file is open must not adopt one it gets a reason for.
   */
  openFile: (name: string, data: ArrayBuffer) => Promise<string | null>;
  /**
   * The menu bar, as the app itself draws it: the same items, the same state,
   * the same actions. The desktop app builds its native menus from this, so
   * there is one set of menus and not two that drift apart.
   */
  menus: MenuBarMenu[];
  /** The drawing is saved, or thrown away on purpose: there is nothing to offer back until it changes again. */
  settled: () => void;
  /** Put a caption or label still being typed into the drawing, as before it is saved. */
  commit: () => void;
  /** Open the quick-add box. */
  quickAdd: () => void;
}

/**
 * Mount the HexSketch editor into a page that provides the standard skeleton
 * (#menu, #palette, #canvasWrap, #page, #drawing, #status, #zoom,
 * #labelEditor, #fileInput). Used by the standalone app, the Office task pane
 * and the Google Workspace sidebar.
 */
export function mountApp(opts: AppOptions = {}): AppApi {
  let prefs = loadPrefs();
  const dress = () => applyAppearance(opts.lightOnly ? 'light' : prefs.appearance);
  dress();
  opts.onAppearance?.(prefs.appearance);
  setSounds(prefs.sounds);
  const styles = loadStyleLibrary();
  /** The style new documents start with: the user's default, else HexSketch's. */
  const newDocStyle = (): DrawingStyle => ({ ...(styles.defaultStyle ?? DEFAULT_STYLE) });
  const editor = new Editor(new EditorDocument(new Molecule(), newDocStyle()));
  // The app opens with the lasso, as ChemDraw does: a click selects, and
  // nothing is drawn until a bond, ring or other drawing tool is picked. On a
  // touch screen this is also what leaves a finger free to scroll the sheet.
  editor.setTool({ kind: 'select', mode: 'lasso' });
  const newPage = () => ({ ...(opts.page ?? prefs.page) });
  editor.doc.page = newPage();
  editor.analysisDecimals = prefs.decimals;
  editor.nameOf = (m) => { try { return nameMolecule(m).name; } catch { return null; } };
  // Ring parents for naming (fused and hydro ring systems): a separate chunk, loaded once the editor is up.
  // Names shown before then (a structure opened from a link) are brought up to date once it is in.
  setTimeout(() => { void import('@hexsketch/naming/rings').then(() => editor.namesChanged()); }, 0);
  let zoom = opts.zoom ?? 1.5;
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const pageEl = $('page');
  // Which build this is, bottom right, so a tester knows what they are testing (issue #47).
  const version = typeof __HEXSKETCH_VERSION__ === 'string' ? __HEXSKETCH_VERSION__ : '';
  const footer = $('status')?.parentElement;
  if (version && footer && !footer.querySelector('.version')) {
    const v = document.createElement('span');
    v.className = 'version';
    v.textContent = version;
    v.title = `HexSketch ${version}`;
    footer.append(v);
  }
  const drawingEl = $('drawing');
  const wrapEl = $('canvasWrap');
  const labelEditor = $<HTMLInputElement>('labelEditor');

  // ------------------------------------------------------------------ palette

  interface PaletteEntry { id: string; icon: string; title: string; tool: Tool }
  interface FlyoutButton { id: string; title: string; entries: FlyoutEntry[]; current: FlyoutEntry }
  const ARROWS = arrowFlyout(), SHAPES = shapeFlyout();
  const FLYOUTS: FlyoutButton[] = [
    { id: 'arrows', title: 'Arrows', entries: ARROWS, current: ARROWS[0]! },
    { id: 'shapes', title: 'Drawing Elements', entries: SHAPES, current: SHAPES[0]! },
  ];
  const PALETTE: (PaletteEntry | FlyoutButton | 'gap')[] = [
    { id: 'marquee', icon: 'marquee', title: 'Marquee (Space)', tool: { kind: 'select', mode: 'marquee' } },
    { id: 'lasso', icon: 'lasso', title: 'Lasso', tool: { kind: 'select', mode: 'lasso' } },
    'gap',
    { id: 'single', icon: 'single', title: 'Solid Bond (x)', tool: { kind: 'bond', bond: 'single' } },
    { id: 'chain', icon: 'chain', title: 'Acyclic Chain (Shift+x)', tool: { kind: 'chain' } },
    { id: 'double', icon: 'double', title: 'Double Bond', tool: { kind: 'bond', bond: 'double' } },
    { id: 'triple', icon: 'triple', title: 'Triple Bond', tool: { kind: 'bond', bond: 'triple' } },
    { id: 'wedge', icon: 'wedge', title: 'Wedged Bond', tool: { kind: 'bond', bond: 'wedge' } },
    { id: 'hash', icon: 'hash', title: 'Hashed Wedged Bond', tool: { kind: 'bond', bond: 'hash' } },
    { id: 'bold', icon: 'bold', title: 'Bold Bond', tool: { kind: 'bond', bond: 'bold' } },
    { id: 'wavy', icon: 'wavy', title: 'Wavy Bond', tool: { kind: 'bond', bond: 'wavy' } },
    { id: 'dashed', icon: 'dashed', title: 'Dashed Bond', tool: { kind: 'bond', bond: 'dashed' } },
    { id: 'eraser', icon: 'eraser', title: 'Eraser', tool: { kind: 'eraser' } },
    { id: 'text', icon: 'text', title: 'Text (t)', tool: { kind: 'text' } },
    { id: 'chargePlus', icon: 'chargePlus', title: 'Positive Charge (click an atom; or hover it and press +)', tool: { kind: 'charge', delta: 1 } },
    { id: 'chargeMinus', icon: 'chargeMinus', title: 'Negative Charge (click an atom; or hover it and press −)', tool: { kind: 'charge', delta: -1 } },
    FLYOUTS[0]!, FLYOUTS[1]!,
    'gap',
    { id: 'benzene', icon: 'benzene', title: 'Benzene (j)', tool: { kind: 'ring', size: 6, aromatic: true } },
    { id: 'cp', icon: 'cp', title: 'Cyclopentadiene (Shift+j)', tool: { kind: 'ring', size: 5, aromatic: true } },
    { id: 'ring3', icon: 'ring3', title: 'Cyclopropane', tool: { kind: 'ring', size: 3, aromatic: false } },
    { id: 'ring4', icon: 'ring4', title: 'Cyclobutane', tool: { kind: 'ring', size: 4, aromatic: false } },
    { id: 'ring5', icon: 'ring5', title: 'Cyclopentane', tool: { kind: 'ring', size: 5, aromatic: false } },
    { id: 'ring6', icon: 'ring6', title: 'Cyclohexane', tool: { kind: 'ring', size: 6, aromatic: false } },
    { id: 'ring7', icon: 'ring7', title: 'Cycloheptane', tool: { kind: 'ring', size: 7, aromatic: false } },
    { id: 'ring8', icon: 'ring8', title: 'Cyclooctane', tool: { kind: 'ring', size: 8, aromatic: false } },
  ];

  const palette = $('palette');
  for (const entry of PALETTE) {
    if (entry === 'gap') { palette.insertAdjacentHTML('beforeend', '<div class="group-gap"></div>'); continue; }
    if ('entries' in entry) {
      // Flyout: the button shows the last tool picked; clicking it opens the whole palette.
      const fly = entry;
      const b = document.createElement('button');
      b.className = 'tool flyout';
      b.dataset.tool = fly.id;
      const show = () => { b.innerHTML = fly.current.icon; b.title = `${fly.title}: ${fly.current.title}`; b.setAttribute('aria-label', b.title); };
      show();
      b.addEventListener('click', () => {
        popover(b, (panel, close) => {
          const h = document.createElement('div');
          h.className = 'popover-title';
          h.textContent = fly.title;
          const grid = document.createElement('div');
          grid.className = 'flyout-grid';
          for (const item of fly.entries) {
            const t = document.createElement('button');
            t.className = 'tool';
            t.title = item.title;
            t.setAttribute('aria-label', item.title);
            t.innerHTML = item.icon;
            t.addEventListener('click', () => { fly.current = item; show(); editor.setTool(item.tool); close(); wrapEl.focus(); });
            grid.append(t);
          }
          panel.append(h, grid);
        }, 'right');
      });
      palette.append(b);
      continue;
    }
    const b = document.createElement('button');
    b.className = 'tool';
    b.dataset.tool = entry.id;
    b.title = entry.title;
    b.setAttribute('aria-label', entry.title);
    b.innerHTML = ICONS[entry.icon]!;
    b.addEventListener('click', () => { editor.setTool(entry.tool); wrapEl.focus(); });
    palette.append(b);
  }

  let shownTool = '';
  function syncPalette() {
    const t = JSON.stringify(editor.tool);
    if (t === shownTool) return;
    shownTool = t;
    for (const entry of PALETTE) {
      if (entry === 'gap') continue;
      const pressed = 'entries' in entry ? entry.entries.some((x) => JSON.stringify(x.tool) === t) : JSON.stringify(entry.tool) === t;
      palette.querySelector(`[data-tool="${entry.id}"]`)?.setAttribute('aria-pressed', String(pressed));
    }
    pageEl.classList.toggle('select', editor.tool.kind === 'select');
  }

  // -------------------------------------------------------------------- menus

  const needSelection = () => flash('Select atoms, bonds or objects first');
  const hasDrawing = () => editor.doc.mol.atomCount > 0 || editor.doc.objects.length > 0;
  const hasSelection = () => editor.selection.atoms.size > 0 || editor.selection.objects.size > 0;

  const colorPanel = (panel: HTMLElement, close: () => void) => {
    swatchGrid(panel, 'Color', ['#000000', ...(editor.doc.style.palette ?? [])], (c) => {
      if (!editor.applyColor(c === '#000000' ? null : c)) needSelection();
      close();
    }, { custom: true, remove: 'Foreground', cols: 7 });
  };
  const highlightPanel = (panel: HTMLElement, close: () => void) => {
    // The document palette (HexSketch's colours unless changed), plus Custom… for anything else.
    const colors = editor.doc.style.palette?.length ? editor.doc.style.palette : HIGHLIGHT_COLORS;
    swatchGrid(panel, 'Highlight Colors', colors, (c) => { if (!editor.applyHighlight(c)) needSelection(); close(); }, { custom: true, remove: 'Remove', cols: 5 });
  };
  const ringFillPanel = (panel: HTMLElement, close: () => void) => {
    swatchGrid(panel, 'Ring Fill Colors', RING_FILL_COLORS, (c) => { if (!editor.applyRingFill(c)) flash('Select a whole ring first'); close(); }, { custom: true, remove: 'Remove', cols: 4 });
  };

  /** Object > Align and Distribute, as in ChemDraw. */
  const need2 = 'Select two or more structures or objects to align';
  const need3 = 'Select three or more structures or objects to distribute';
  const alignItems = (): MenuItem[] => ([
    ['Left Edges', ALIGN_ICONS.left, 'left'], ['L/R Centers', ALIGN_ICONS.hcenter, 'hcenter'], ['Right Edges', ALIGN_ICONS.right, 'right'],
    ['Top Edges', ALIGN_ICONS.top, 'top'], ['T/B Centers', ALIGN_ICONS.vcenter, 'vcenter'], ['Bottom Edges', ALIGN_ICONS.bottom, 'bottom'],
  ] as const).map(([label, icon, mode]) => ({ label, icon, run: () => { if (!editor.alignSelection(mode)) flash(need2); } }));
  const distributeItems = (): MenuItem[] => [
    { label: 'Horizontally', icon: ALIGN_ICONS.dh, run: () => { if (!editor.distributeSelection('horizontal')) flash(need3); } },
    { label: 'Vertically', icon: ALIGN_ICONS.dv, run: () => { if (!editor.distributeSelection('vertical')) flash(need3); } },
  ];

  /** Object > Group / Ungroup, as in ChemDraw. */
  const groupItems = (): MenuItem[] => [
    { label: 'Group', shortcut: '⌘G', run: () => { if (!editor.groupSelection()) flash('Select two or more structures or objects to group'); }, enabled: hasSelection() },
    { label: 'Ungroup', shortcut: '⇧⌘G', run: () => { editor.ungroupSelection(); }, enabled: editor.selectionHasGroup },
  ];

  /** Right-click > Analysis: lines written under the structure, ticked when shown. */
  const analysisItems = (): MenuItem[] => {
    const shown = editor.analysisShown();
    const toggle = (item: Parameters<Editor['toggleAnalysis']>[0]) => () => {
      if (!editor.toggleAnalysis(item)) flash("Select a structure (or a sequence such as H-Ala-Gly-OH or 5'-ACGT-3') first");
    };
    return [
      ...ANALYSIS_ITEMS.map((x) => ({ label: x.label, checked: shown.has(x.item), run: toggle(x.item) })),
      'sep',
      { label: 'All', run: toggle('all') },
    ];
  };

  const exportItems = (): MenuItem[] => {
    const what = hasSelection() ? 'selection' : 'drawing';
    return [
      { heading: `Export ${what}` },
      { label: 'PNG Image', run: () => exportAs('png') },
      { label: 'SVG Vector', run: () => exportAs('svg') },
      { label: 'PDF', run: () => exportAs('pdf') },
      'sep',
      { label: 'CDXML (ChemDraw)', run: () => exportAs('cdxml') },
      { label: 'MOL File', run: () => exportAs('mol'), enabled: copySource().mol.atomCount > 0 },
    ];
  };

  const copyAsItems = (): MenuItem[] => [
    { label: 'CDXML Text', shortcut: '⌘D', run: () => copyAsText('cdxml') },
    { label: 'SMILES', shortcut: '⌥⌘C', run: () => copyAsText('smiles') },
    { label: 'MOL Text', shortcut: '⌥⇧⌘O', run: () => copyAsText('mol') },
  ];

  /** A link to somewhere else: the host's way where it has one, else a new tab. */
  const openLink = (url: string) => { void (opts.openExternal ? opts.openExternal(url) : window.open(url, '_blank', 'noopener')); };

  /** File > Open: the host's own dialog where it has one, else the browser's file input. */
  const openPicker = () => (opts.files?.open ? opts.files.open() : $<HTMLInputElement>('fileInput').click());

  const setPrefs = (change: Partial<typeof prefs>) => { prefs = { ...prefs, ...change }; savePrefs(prefs); };
  const viewToggles = (): MenuItem[] => [
    { label: 'Show Rulers', checked: prefs.rulers, run: () => { setPrefs({ rulers: !prefs.rulers }); render(); } },
    { label: 'Show Grid', checked: prefs.grid, run: () => { setPrefs({ grid: !prefs.grid }); render(); } },
  ];
  const appearanceItems = (): MenuItem[] => APPEARANCES.map((a) => ({
    label: a.label, checked: prefs.appearance === a.id, run: () => { setPrefs({ appearance: a.id }); dress(); opts.onAppearance?.(a.id); drawRulers(); },
  }));
  onSystemAppearance(() => { dress(); drawRulers(); });
  const print = () => {
    if (!hasDrawing()) { flash('Nothing to print'); return; }
    void printSheets(editor.depiction, editor.doc.page, opts.setPaper);
  };

  const menus: MenuBarMenu[] = [
    { title: 'File', items: () => [
      { label: 'New', run: () => { editor.doc.page = newPage(); editor.doc.replace(new Molecule(), [], [], newDocStyle()); setZoom(zoom); } },
      { label: 'Open…', shortcut: '⌘O', run: openPicker },
      'sep',
      { label: 'Save as CDXML', shortcut: '⌘S', run: saveCdxml },
      { label: 'Save as MOL', run: () => download('structure.mol', writeMolfile(editor.doc.mol, editor.doc.style.bondLength, 'HexSketch structure'), 'chemical/x-mdl-molfile'), enabled: editor.doc.mol.atomCount > 0 },
      { label: 'Export', submenu: exportItems, enabled: hasDrawing() },
      { label: 'Print…', shortcut: '⌘P', run: print, enabled: hasDrawing() },
      'sep',
      { label: 'Document Settings…', run: openDocumentSettings },
      { label: 'Drawing Settings…', run: openDrawingSettings },
      'sep',
      { label: 'Getting Started Guide', run: () => { void openGuide().then(() => wrapEl.focus()); } },
      { label: 'Keyboard Shortcuts', run: shortcuts },
      { label: 'Send Feedback…', run: () => { void openFeedback(opts.feedbackUrl).then(() => wrapEl.focus()); } },
      ...(opts.aboutLinks ? ['sep' as const,
        // Written out in full: a host that is not hexsketch.com has nothing
        // for "/ai" to be relative to.
        // Only the website has these: the application is what they lead to.
        ...(opts.openLinks ? [{ label: 'HexSketch for Mac and Windows…', run: () => openLink('https://hexsketch.com/download') }] : []),
        { label: 'Use with Claude…', run: () => openLink('https://hexsketch.com/ai') },
        { label: 'Star on GitHub', run: () => openLink('https://github.com/angus-e-mcmillan/HexSketch') },
      ] : []),
    ] },
    { title: 'Edit', items: () => [
      { label: 'Undo', shortcut: '⌘Z', run: () => editor.doc.undo(), enabled: editor.doc.canUndo },
      { label: 'Redo', shortcut: '⇧⌘Z', run: () => editor.doc.redo(), enabled: editor.doc.canRedo },
      'sep',
      { label: 'Cut', shortcut: '⌘X', run: () => void cut(), enabled: hasSelection() },
      { label: 'Copy', shortcut: '⌘C', run: () => void copy(), enabled: hasDrawing() },
      { label: 'Paste', shortcut: '⌘V', run: () => void pasteFromMenu() },
      { label: 'Copy As', submenu: copyAsItems, enabled: hasDrawing() },
      { label: 'Copy for AI', run: copyForAI, enabled: editor.doc.mol.atomCount > 0 },
      { label: 'Copy Link', run: copyLink, enabled: hasDrawing() },
      { label: 'Select All', shortcut: '⌘A', run: () => editor.selectAll() },
      { label: 'Delete', shortcut: '⌫', run: () => editor.key('Delete', {}), enabled: hasSelection() },
      'sep',
      { label: 'Quick Add…', shortcut: '⌘K', run: quickAdd },
    ] },
    { title: 'View', items: () => [
      ...viewToggles(),
      'sep',
      { label: 'Zoom In', shortcut: '⌘+', run: () => zoomAbout(zoom * 1.25) },
      { label: 'Zoom Out', shortcut: '⌘−', run: () => zoomAbout(zoom / 1.25) },
      { label: 'Actual Size', run: () => zoomAbout(1) },
      { label: 'Fit to Window', shortcut: '⌘/', run: fitToWindow, enabled: hasDrawing() },
      'sep',
      ...(opts.lightOnly ? [] : [{ label: 'Appearance', submenu: appearanceItems }]),
      { label: 'Sound Effects', checked: prefs.sounds, run: () => { setPrefs({ sounds: !prefs.sounds }); setSounds(prefs.sounds); play('ring'); } },
    ] },
    { title: 'Object', items: () => [
      ...groupItems(),
      'sep',
      { label: 'Align', submenu: alignItems },
      { label: 'Distribute', submenu: distributeItems },
      'sep',
      { label: 'Rotate', submenu: rotateItems },
      { label: 'Flip Horizontal', shortcut: '⇧⌘H', run: () => editor.rotate180('horizontal'), enabled: hasSelection() },
      { label: 'Flip Vertical', shortcut: '⇧⌘V', run: () => editor.rotate180('vertical'), enabled: hasSelection() },
    ] },
    { title: 'Structure', items: () => [
      { label: 'Clean Up Structure', shortcut: '⇧⌘K', run: () => editor.cleanUp(), enabled: editor.doc.mol.atomCount > 0 },
      { label: 'Expand Label', run: expandLabel },
      'sep',
      { label: 'Analysis', submenu: analysisItems },
      { label: 'Convert Structure to Name', shortcut: '⌥⌘N', run: convertToName, enabled: editor.doc.mol.atomCount > 0 },
    ] },
    { title: 'Colors', items: () => [
      { label: 'Color', panel: colorPanel },
      { label: 'Highlight Colors', panel: highlightPanel },
      { label: 'Ring Fill Colors', panel: ringFillPanel },
      'sep',
      { label: 'Color by Element', run: () => editor.colorByElement() },
      'sep',
      { label: 'Palette', submenu: paletteItems },
    ] },
  ];
  menuBar($('menu'), menus);

  function shortcuts() { void openShortcuts().then(() => wrapEl.focus()); }

  /** Cmd+K: draw a structure by name or SMILES, or run a command (quickadd.ts). */
  function quickAdd() {
    commitEditor();
    void openQuickAdd({
      menus, ...(opts.lookUp ? { lookUp: opts.lookUp } : {}),
      insert(mol, name) {
        const had = new Set([...editor.doc.mol.atoms()].map((a) => a.id));
        editor.insertLaidOut(mol, viewCentre());
        // In hand at once, so it can be dragged to where it is wanted.
        if (editor.tool.kind === 'select') editor.selectAtoms([...editor.doc.mol.atoms()].map((a) => a.id).filter((id) => !had.has(id)));
        if (!drawingInView()) revealDrawing();
        flash(`Added ${name.length > 60 ? 'the structure' : name}`);
      },
    }).then(() => wrapEl.focus());
  }

  // Undo, redo, quick add and the zoom, where the hand can find them without a menu.
  const zoomEl = $('zoom');
  const TOP_ICONS = {
    undo: '<path d="M8.5 5 4.5 9l4 4"/><path d="M4.5 9H14a5 5 0 0 1 0 10h-3"/>',
    redo: '<path d="m15.5 5 4 4-4 4"/><path d="M19.5 9H10a5 5 0 0 0 0 10h3"/>',
    find: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4.5 4.5"/>',
  };
  const topIcon = (body: string) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const topButton = (className: string, title: string, html: string, run: () => void) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className, title, innerHTML: html });
    b.setAttribute('aria-label', title);
    b.addEventListener('click', () => { run(); });
    return b;
  };
  const undoButton = topButton('top-tool', `Undo (${keysFor('⌘Z', onMac())})`, topIcon(TOP_ICONS.undo), () => { commitEditor(); editor.doc.undo(); wrapEl.focus(); });
  const redoButton = topButton('top-tool', `Redo (${keysFor('⇧⌘Z', onMac())})`, topIcon(TOP_ICONS.redo), () => { commitEditor(); editor.doc.redo(); wrapEl.focus(); });
  if (opts.topTools) {
    zoomEl.before(
      topButton('find', 'Quick add: draw a structure by name or SMILES, or run a command', `${topIcon(TOP_ICONS.find)}<span>Add by name or SMILES</span><kbd>${keysFor('⌘K', onMac())}</kbd>`, quickAdd),
      undoButton, redoButton,
    );
    editor.onChange(() => { undoButton.disabled = !editor.doc.canUndo; redoButton.disabled = !editor.doc.canRedo; });
    undoButton.disabled = redoButton.disabled = true;
  }
  // The zoom opens the sizes people ask for.
  zoomEl.setAttribute('role', 'button');
  zoomEl.tabIndex = 0;
  zoomEl.title = 'Zoom';
  const zoomMenu = () => openMenu([
    ...[0.5, 0.75, 1, 1.5, 2, 4].map((z) => ({ label: `${z * 100}%`, checked: Math.abs(zoom - z) < 0.005, run: () => zoomAbout(z) })),
    'sep', { label: 'Fit to Window', shortcut: '⌘/', run: fitToWindow, enabled: hasDrawing() },
  ], zoomEl);
  zoomEl.addEventListener('click', zoomMenu);
  zoomEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); zoomMenu(); } });

  function expandLabel() {
    if (!editor.expandLabels()) flash("Nothing to expand: select a peptide (H-Ala-Gly-OH), an oligonucleotide (5'-ACGT-3') or an abbreviated label (Ph, OMe, Boc…)");
  }

  function convertToName() {
    if (!editor.nameToCaption()) flash('Draw a structure first');
  }

  function saveCdxml() {
    download('structure.cdxml', writeCdxml(editor.doc.mol, editor.doc.style, editor.doc.objects, { page: editor.doc.page, groups: editor.doc.groups }), 'chemical/x-cdxml');
  }

  function copyAsText(kind: 'cdxml' | 'smiles' | 'mol') {
    const src = copySource();
    const text = kind === 'cdxml' ? writeCdxml(src.mol, editor.doc.style, src.objects, { groups: src.groups }) : kind === 'smiles' ? writeSmiles(src.mol) : writeMolfile(src.mol, editor.doc.style.bondLength);
    navigator.clipboard.writeText(text).then(() => flash(`Copied as ${kind === 'cdxml' ? 'CDXML' : kind === 'smiles' ? 'SMILES' : 'MOL text'}`))
      .catch(() => flash('Copy failed: the browser blocked clipboard access'));
  }

  /**
   * Copy text that takes a moment to make (a link compresses the drawing). The
   * ClipboardItem goes in at once with a promise for the text, as Safari
   * requires; browsers without ClipboardItem get the text when it is ready.
   */
  function copyWhenReady(text: Promise<string>, done: string) {
    const write = typeof ClipboardItem === 'undefined'
      ? text.then((t) => navigator.clipboard.writeText(t))
      : navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })]);
    write.then(() => flash(done)).catch(() => flash('Copy failed: the browser blocked clipboard access'));
  }

  /** Links open in this same app: hexsketch.com, or the dev server. */
  const linkBase = () => `${location.origin}${location.pathname}`;

  /** Edit > Copy Link: a link that opens the selection (or the whole drawing) in HexSketch. */
  function copyLink() {
    const src = copySource();
    if (!src.mol.atomCount && !src.objects.length) { flash('Draw a structure first'); return; }
    copyWhenReady(structureLink(src.mol, editor.doc.style, src.objects, src.groups, linkBase()), 'Copied a link that opens this drawing in HexSketch');
  }

  /** Edit > Copy for AI: name, SMILES, formula and masses as text, with a link back to the drawing. */
  function copyForAI() {
    const src = copySource();
    if (!src.mol.atomCount) { flash('Draw a structure first'); return; }
    const text = structureLink(src.mol, editor.doc.style, src.objects, src.groups, linkBase())
      .then((link) => aiSummary(src.mol, { nameOf: (m) => nameMolecule(m).name, link, objects: src.objects, style: editor.doc.style }));
    copyWhenReady(text, 'Copied for AI: paste it into your chat with Claude, ChatGPT or another assistant');
  }

  /** Open the structure a link carries (#smiles=… or #cdxml=…, see core/link.ts) as one undoable step. */
  async function openFromLink() {
    let got;
    try { got = await readStructureLink(location.hash, editor.doc.style.bondLength); }
    catch (err) { flash((err as Error).message); return; }
    if (!got) return;
    const replacing = hasDrawing();
    // Once edited, the drawing no longer matches the address, so drop it there (Copy Link makes a fresh one).
    history.replaceState(null, '', location.pathname + location.search);
    if (got.kind === 'drawing') {
      if (got.page) editor.doc.page = got.page;
      // A drawing made elsewhere (an AI's scheme or mechanism) may lie partly off the sheet: then it goes in the middle.
      if (!onSheet(got.mol, got.objects, got.style)) placeOnPage(got.mol, got.objects, got.style);
      editor.forgetPlace();
      editor.doc.replace(got.mol, got.objects, got.groups, got.style);
      revealDrawing();
    } else {
      placeOnPage(got.mol, []);
      editor.forgetPlace();
      editor.doc.replace(got.mol);
      revealDrawing();
    }
    flash(replacing ? 'Opened the structure from the link (Undo brings back the drawing it replaced)' : 'Opened the structure from the link');
  }

  /** The part of the sheet in view, in page points; the whole sheet when hardly any of it shows. */
  function visibleSheet() {
    const doc = documentSize(editor.doc.page);
    const w = wrapEl.getBoundingClientRect();
    const a = toPage({ clientX: w.left, clientY: w.top }), b = toPage({ clientX: w.right, clientY: w.bottom });
    const r = { x0: Math.max(0, a.x), y0: Math.max(0, a.y), x1: Math.min(doc.w, b.x), y1: Math.min(doc.h, b.y) };
    return r.x1 - r.x0 < 4 * editor.L || r.y1 - r.y0 < 4 * editor.L ? { x0: 0, y0: 0, x1: doc.w, y1: doc.h } : r;
  }

  /**
   * Move a drawing (atoms, arrows, captions) to the middle of the sheet as far
   * as it is in view: a wide window shows more desk than sheet, so the middle
   * of the window can be off the sheet. Wedges keep the stereo, so recorded
   * chirality is dropped.
   */
  function placeOnPage(mol: Molecule, objects: readonly DocObject[], style: DrawingStyle = editor.doc.style) {
    if (!mol.atomCount && !objects.length) return;
    // By what is drawn (atom labels, text, curly arrows), not just the atoms' centres.
    const { x0, x1, y0, y1 } = depict(mol, style, objects).bounds;
    if (!Number.isFinite(x0)) return;
    // A drawing bigger than the sheet gets more pages, so none of it hangs off an edge.
    const page = editor.doc.page, one = documentSize({ ...page, across: 1, down: 1 }), margin = 4 * editor.L;
    const across = Math.max(page.across, Math.min(20, Math.ceil((x1 - x0 + margin) / one.w)));
    const down = Math.max(page.down, Math.min(20, Math.ceil((y1 - y0 + margin) / one.h)));
    if (across !== page.across || down !== page.down) editor.doc.page = { ...page, across, down };
    const v = visibleSheet(), doc = documentSize(editor.doc.page);
    // The middle of what shows, but never so near an edge that part of the drawing falls off the sheet.
    const centre = (lo: number, hi: number, half: number, size: number) =>
      2 * (half + editor.L) > size ? size / 2 : Math.min(size - half - editor.L, Math.max(half + editor.L, (lo + hi) / 2));
    const dx = centre(v.x0, v.x1, (x1 - x0) / 2, doc.w) - (x0 + x1) / 2;
    const dy = centre(v.y0, v.y1, (y1 - y0) / 2, doc.h) - (y0 + y1) / 2;
    for (const a of mol.atoms()) { a.x += dx; a.y += dy; a.chirality = null; }
    for (const o of objects) for (const q of objectPoints(o)) { q.x += dx; q.y += dy; }
  }

  /** Whether all of a drawing (as drawn: labels and text included) lies on the sheet, clear of its edges. */
  function onSheet(mol: Molecule, objects: readonly DocObject[], style: DrawingStyle): boolean {
    if (!mol.atomCount && !objects.length) return true;
    const b = depict(mol, style, objects).bounds, { w, h } = documentSize(editor.doc.page);
    return !Number.isFinite(b.x0) || (b.x0 >= 0 && b.y0 >= 0 && b.x1 <= w && b.y1 <= h);
  }

  /** Whether the whole drawing shows in the window. */
  function drawingInView() {
    const b = editor.depiction.bounds;
    if (!Number.isFinite(b.x0)) return true;
    const left = pageEl.offsetLeft - wrapEl.scrollLeft, top = pageEl.offsetTop - wrapEl.scrollTop;
    return b.x0 * zoom + left >= 0 && b.x1 * zoom + left <= wrapEl.clientWidth && b.y0 * zoom + top >= 0 && b.y1 * zoom + top <= viewHeight();
  }

  /** Zoom out (never in) until the whole drawing is in view, and scroll it to the middle. */
  function revealDrawing() {
    const b = editor.depiction.bounds;
    if (!Number.isFinite(b.x0)) return;
    const pad = 40, w = wrapEl.clientWidth - 2 * pad, h = viewHeight() - 2 * pad;
    const fit = Math.min(w / Math.max(1, b.x1 - b.x0), h / Math.max(1, b.y1 - b.y0));
    if (fit < zoom) setZoom(fit);
    centreOn(b);
  }

  /** Export the selection (or the whole drawing) as an image or a file. */
  async function exportAs(kind: 'png' | 'svg' | 'pdf' | 'cdxml' | 'mol') {
    const src = copySource();
    if (!src.mol.atomCount && !src.objects.length) { flash('Nothing to export'); return; }
    const dep = depict(src.mol, editor.doc.style, src.objects);
    const base = hasSelection() ? 'selection' : 'drawing';
    if (kind === 'svg') download(`${base}.svg`, toSvg(dep, { padding: 6 }), 'image/svg+xml');
    else if (kind === 'png') {
      // The structure rides inside the PNG, so File > Open (or a paste) can edit it again.
      const png = new Uint8Array(await (await svgToPng(toSvg(dep, { padding: 6, background: '#fff' }), 5, EXPORT_MAX_PIXELS)).blob.arrayBuffer());
      let name: string | null = null;
      try { name = nameMolecule(src.mol).name; } catch { name = null; }
      const alt = await altTextFor(src.mol, name, editor.doc.style, src.objects, src.groups);
      downloadBlob(`${base}.png`, new Blob([pngWithPayload(png, alt) as BlobPart], { type: 'image/png' }));
    }
    else if (kind === 'pdf') downloadBlob(`${base}.pdf`, new Blob([toPdf(dep, { padding: 6 }) as BlobPart], { type: 'application/pdf' }));
    else if (kind === 'cdxml') download(`${base}.cdxml`, writeCdxml(src.mol, editor.doc.style, src.objects, { groups: src.groups }), 'chemical/x-cdxml');
    else download(`${base}.mol`, writeMolfile(src.mol, editor.doc.style.bondLength, 'HexSketch structure'), 'chemical/x-mdl-molfile');
  }

  /** Colors > Palette: the colour table the Color menu offers (colours already used stay as they are). */
  /** Object > Rotate: the selection, or the whole drawing with nothing selected. */
  function rotateItems(): MenuItem[] {
    const on = hasDrawing();
    const other = () => {
      const text = window.prompt('Rotate clockwise by how many degrees? (A negative number turns anticlockwise.)', '30');
      const degrees = Number(text);
      if (text !== null && text.trim() !== '' && Number.isFinite(degrees) && degrees % 360 !== 0) editor.rotateSelection(degrees);
    };
    return [
      { label: '15° Clockwise', shortcut: '⌥↓', run: () => editor.rotateSelection(15), enabled: on },
      { label: '15° Anticlockwise', shortcut: '⌥↑', run: () => editor.rotateSelection(-15), enabled: on },
      { label: '90° Clockwise', run: () => editor.rotateSelection(90), enabled: on },
      { label: '90° Anticlockwise', run: () => editor.rotateSelection(-90), enabled: on },
      { label: '180°', run: () => editor.rotateSelection(180), enabled: on },
      'sep',
      { label: 'Other Angle…', run: other, enabled: on },
    ];
  }

  function paletteItems(): MenuItem[] {
    const current = paletteId(editor.doc.style);
    return PALETTES.map((p) => ({ label: p.label, checked: current === p.id, run: () => editor.setStyle({ ...editor.doc.style, palette: p.colors }, { rescale: false }) }));
  }

  async function openDrawingSettings() {
    const r = await drawingSettingsDialog({ style: editor.doc.style, units: prefs.units, library: styles });
    if (r) {
      editor.setStyle(r.style, { rescale: r.rescale });
      if (r.makeDefault) { styles.defaultStyle = { ...r.style }; saveStyleLibrary(styles); }
      flash(r.makeDefault ? 'Drawing settings applied, and saved for new documents' : 'Drawing settings applied');
    }
    wrapEl.focus();
  }

  async function openDocumentSettings() {
    const r = await documentSettingsDialog({ page: editor.doc.page, prefs });
    if (r) {
      editor.doc.page = r.page;
      prefs = r.prefs;
      savePrefs(prefs);
      if (editor.analysisDecimals !== prefs.decimals) {
        editor.analysisDecimals = prefs.decimals;
        editor.doc.touch();
      }
      setZoom(zoom);
    }
    wrapEl.focus();
  }

  function download(name: string, text: string, type: string) {
    downloadBlob(name, new Blob([text], { type }));
  }

  /** The kind of file, from its name, for a host that must offer it in a dialog. */
  const kindOf = (name: string) => (/\.(cdxml|mol|png|svg|pdf)$/i.exec(name)?.[1]?.toLowerCase() ?? 'cdxml') as 'cdxml' | 'mol' | 'png' | 'svg' | 'pdf';

  /** The name to offer: the host's own for this drawing, keeping the extension. */
  async function offered(name: string): Promise<string> {
    const base = await opts.files?.baseName?.();
    const dot = name.lastIndexOf('.');
    return base && dot > 0 ? base + name.slice(dot) : name;
  }

  function downloadBlob(name: string, blob: Blob) {
    // The desktop app asks where to put it instead, and writes it itself.
    if (opts.files?.save) {
      // The host reports what it can; this catches what it cannot, so a save
      // that fails is never silent.
      void offered(name)
        .then((as) => opts.files!.save!(as, kindOf(name), blob))
        .catch((err: unknown) => flash(`Could not save ${name}: ${(err as Error).message}`));
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /**
   * Put a file to the editor, however it was found: chosen in the browser,
   * chosen in the desktop app's own dialog, or dropped on the window.
   *
   * Returns null if the drawing was replaced, else why it was not. A file
   * that cannot be read says so and leaves the drawing alone, and the caller
   * has to know that:
   * the desktop application would otherwise take the window's title, its
   * Save, and its idea of which file is open from a file it never opened,
   * and the next Save would write the drawing still on screen over it.
   */
  async function openFile(name: string, data: ArrayBuffer): Promise<string | null> {
    if (/\.png$/i.test(name)) {
      // A PNG exported or copied from HexSketch carries its structure.
      const payload = payloadFromPng(new Uint8Array(data));
      const p = payload ? await decodePayload(payload) : null;
      if (!p) { const why = `${name} has no HexSketch structure in it`; flash(why); return why; }
      editor.forgetPlace();
      editor.doc.replace(p.mol, p.objects, p.groups, p.style);
      return null;
    }
    const text = new TextDecoder().decode(data);
    if (/\.(mol|sdf)$/i.test(name) || /V2000/.test(text.split('\n')[3] ?? '')) {
      // First record of an SD file, or a molfile.
      try {
        const mol = readMolfile(text.split('$$$$')[0]!, editor.doc.style.bondLength);
        // A molfile knows nothing of paper: most are drawn round the origin, which is the corner of the sheet.
        if ([...mol.atoms()].every((a) => a.x === 0 && a.y === 0)) layout2D(mol, editor.doc.style.bondLength);
        placeOnPage(mol, []);
        editor.forgetPlace();
        editor.doc.replace(mol);
        return null;
      }
      catch (err) { const why = `Could not open ${name}: ${(err as Error).message}`; flash(why); return why; }
    }
    // A file that is not CDXML, or is damaged, says so and leaves the drawing as it was.
    if (!/<(CDXML|page|fragment)\b/.test(text)) {
      const why = `Could not open ${name}: not a CDXML or MOL file`;
      flash(why);
      return why;
    }
    // A whole CDXML document closes its root. If this one opened a <CDXML>
    // and never closed it, the file is cut short -- a copy that stopped, a
    // disk that gave out -- and the reader, being lenient, would hand back
    // whichever atoms happened to survive. A partial structure is the
    // dangerous kind of wrong: it looks like a drawing, so it is taken as the
    // document, and the next Save writes those few atoms over the whole
    // route. (A file holding only a <fragment>, as other programs write, has
    // no <CDXML> to close and is not touched by this.)
    if (/<CDXML\b/.test(text) && !/<\/CDXML\s*>/.test(text)) {
      const why = `Could not open ${name}: the file stops in the middle, so part of the drawing is missing`;
      flash(why);
      return why;
    }
    try {
      const style = readCdxmlStyle(text, editor.doc.style);
      const opened = readCdxmlDocument(text);
      // Nothing came out of it. CDXML is read leniently -- a file that is cut
      // short, or whose middle a bad disk turned to rubbish, still carries the
      // <CDXML> that got us this far, and the reader does not throw: it
      // returns an empty drawing. Which is exactly what a file saved with
      // nothing in it returns, and nothing here can tell those two apart.
      //
      // One of them is safe to take as the document and the other is not.
      // Taking it names the window after that file, puts it in Open Recent,
      // and points Save at it -- so the next Save writes this drawing over
      // the bytes a chemist might still have got their route back out of.
      // Neither has anything to show, so neither is taken.
      if (!opened.mol.atomCount && !opened.objects.length) {
        const why = `Could not open ${name}: there is nothing in it HexSketch can read`;
        flash(why);
        return why;
      }
      // Files without coordinates (from other programs) get laid out.
      if ([...opened.mol.atoms()].every((a) => a.x === 0 && a.y === 0)) layout2D(opened.mol, style.bondLength);
      const page = readCdxmlPage(text);
      if (page) editor.doc.page = page;
      // Without a page of its own, as other programs write a lone structure, it may lie anywhere.
      else if (!onSheet(opened.mol, opened.objects, style)) placeOnPage(opened.mol, opened.objects, style);
      editor.forgetPlace();
      editor.doc.replace(opened.mol, opened.objects, opened.groups, style);
      return null;
    } catch (err) { const why = `Could not open ${name}: ${(err as Error).message}`; flash(why); return why; }
  }

  $<HTMLInputElement>('fileInput').addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const data = await file.arrayBuffer();
    input.value = '';
    if (!(await openFile(file.name, data)) && !drawingInView()) revealDrawing();
  });

  // ----------------------------------------------------------------- viewport

  // Rulers sit along the top and left of the canvas; the grid and page breaks lie on the page under the drawing.
  const area = document.createElement('div');
  area.className = 'canvas-area';
  wrapEl.replaceWith(area);
  // Each canvas sits absolutely inside its grid cell, so its pixel size can never feed back into the layout
  // (in Safari it did: a Retina-sized canvas widened its track, the next draw doubled it again, and the page froze).
  area.innerHTML = '<div class="ruler-corner"></div><div class="ruler ruler-x" aria-hidden="true"><canvas></canvas></div><div class="ruler ruler-y" aria-hidden="true"><canvas></canvas></div>';
  area.append(wrapEl);
  const rulerX = area.querySelector<HTMLCanvasElement>('.ruler-x canvas')!, rulerY = area.querySelector<HTMLCanvasElement>('.ruler-y canvas')!;
  const gridEl = Object.assign(document.createElement('div'), { className: 'page-grid' });
  const breaksEl = Object.assign(document.createElement('div'), { className: 'page-breaks' });
  pageEl.prepend(gridEl, breaksEl);
  let pointer: { x: number; y: number } | null = null;

  /** Redraw the rulers once per frame at most. */
  let rulerFrame = 0;
  function drawRulers() {
    area.classList.toggle('no-rulers', !prefs.rulers);
    if (!prefs.rulers || rulerFrame) return;
    rulerFrame = requestAnimationFrame(() => { rulerFrame = 0; paintRulers(); });
  }
  function paintRulers() {
    const p = pageEl.getBoundingClientRect(), rx = rulerX.getBoundingClientRect(), ry = rulerY.getBoundingClientRect();
    drawRuler(rulerX, 'x', { origin: p.left - rx.left, zoom, units: prefs.units, pointer: pointer ? pointer.x - rx.left : null });
    drawRuler(rulerY, 'y', { origin: p.top - ry.top, zoom, units: prefs.units, pointer: pointer ? pointer.y - ry.top : null });
  }
  wrapEl.addEventListener('scroll', drawRulers, { passive: true });
  // Whatever changes the size of the canvas: the window, the chat or the notes opening beside it.
  new ResizeObserver(drawRulers).observe(area);
  wrapEl.addEventListener('pointermove', (e) => { pointer = { x: e.clientX, y: e.clientY }; drawRulers(); });
  wrapEl.addEventListener('pointerleave', () => { pointer = null; drawRulers(); });

  /** Page size, grid and page breaks for the current settings and zoom. */
  let laidOut = '';
  function layoutPage() {
    const key = JSON.stringify([editor.doc.page, zoom, prefs.grid, prefs.gridSpacing, prefs.units]);
    if (key === laidOut) return;
    laidOut = key;
    const doc = documentSize(editor.doc.page);
    pageEl.style.setProperty('--sheet', `${doc.w * zoom}px`);
    pageEl.style.width = `${doc.w * zoom}px`;
    pageEl.style.height = `${doc.h * zoom}px`;
    gridEl.hidden = !prefs.grid;
    if (prefs.grid) {
      const step = prefs.gridSpacing * PT_PER[prefs.units] * zoom;
      gridEl.style.backgroundSize = `${step}px ${step}px`;
    }
    const { across, down } = editor.doc.page;
    const pw = (doc.w / across) * zoom, ph = (doc.h / down) * zoom;
    breaksEl.innerHTML = [
      ...Array.from({ length: across - 1 }, (_, i) => `<div class="break-v" style="left:${(i + 1) * pw}px"></div>`),
      ...Array.from({ length: down - 1 }, (_, i) => `<div class="break-h" style="top:${(i + 1) * ph}px"></div>`),
    ].join('');
  }

  function setZoom(z: number) {
    zoom = Math.min(8, Math.max(0.25, z));
    zoomEl.textContent = `${Math.round(zoom * 100)}%`;
    render();
  }

  /** Zoom with one point staying where it is on screen: the pointer, or the middle of the view. */
  function zoomAbout(z: number, at?: { clientX: number; clientY: number }) {
    const w = wrapEl.getBoundingClientRect();
    const fixed = at ?? { clientX: w.left + wrapEl.clientWidth / 2, clientY: w.top + viewHeight() / 2 };
    const p = toPage(fixed);
    commitCaption();
    setZoom(z);
    const r = pageEl.getBoundingClientRect();
    wrapEl.scrollLeft += r.left + p.x * zoom - fixed.clientX;
    wrapEl.scrollTop += r.top + p.y * zoom - fixed.clientY;
  }

  function onPhone() { return window.matchMedia('(max-width: 520px)').matches; }
  /**
   * The height the drawing is fitted into and centred on. On a phone that is
   * not the whole canvas: in a chat the message box sits over the bottom of
   * the frame and grows as the user types, so the lower band is left empty
   * and the structure stays in sight.
   */
  function viewHeight() { return wrapEl.clientHeight * (onPhone() ? 0.74 : 1); }

  /** Put the middle of `b` in the middle of what can be seen. */
  function centreOn(b: { x0: number; y0: number; x1: number; y1: number }) {
    wrapEl.scrollLeft = (b.x0 + b.x1) / 2 * zoom + pageEl.offsetLeft - wrapEl.clientWidth / 2;
    wrapEl.scrollTop = (b.y0 + b.y1) / 2 * zoom + pageEl.offsetTop - viewHeight() / 2;
  }

  /** Cmd+/: zoom so the whole drawing fills the window. */
  function fitToWindow() {
    const b = editor.depiction.bounds;
    if (!Number.isFinite(b.x0) || b.x1 - b.x0 < 1) return;
    const w = wrapEl.clientWidth - 80, h = viewHeight() - 80;
    // A small molecule is brought close, not blown up until its letters fill the screen.
    setZoom(Math.min(3, w / (b.x1 - b.x0), h / (b.y1 - b.y0)));
    centreOn(b);
  }

  /** Middle of the visible canvas, in page points (above the chat box on a phone). */
  function viewCentre() {
    const w = wrapEl.getBoundingClientRect();
    return toPage({ clientX: w.left + w.width / 2, clientY: w.top + viewHeight() / 2 });
  }

  /** Client coordinates to page points. */
  function toPage(e: { clientX: number; clientY: number }) {
    const r = pageEl.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  }

  // ------------------------------------------------------------------ drawing

  // The drawing is redrawn only when it has changed. Hovering, selecting and dragging a box
  // touch nothing but the overlay above it, so they stay quick however much is on the sheet.
  let drawn: Depiction | null = null;
  let drawnBox = '', drawnOver = '';
  let picture: SVGSVGElement | null = null, over: SVGGElement | null = null;
  function render() {
    layoutPage();
    const doc = documentSize(editor.doc.page);
    const { depiction, overlay } = editor.layers();
    const b = depiction.bounds;
    // Position the SVG so its viewBox maps 1 pt to `zoom` px at the right page offset.
    const pad = 40;
    const x0 = Math.min(b.x0, 0) - pad, y0 = Math.min(b.y0, 0) - pad;
    const x1 = Math.max(b.x1, doc.w) + pad, y1 = Math.max(b.y1, doc.h) + pad;
    if (depiction !== drawn || !picture) {
      drawn = depiction;
      drawingEl.innerHTML = toSvg(depiction, { padding: 0 }).replace('</svg>', '<g class="overlay"></g></svg>');
      picture = drawingEl.querySelector('svg')!;
      over = picture.querySelector<SVGGElement>('g.overlay')!;
      drawnBox = drawnOver = '';
    }
    const box = `${x0} ${y0} ${x1 - x0} ${y1 - y0}`;
    if (drawnBox !== `${box}@${zoom}`) {
      drawnBox = `${box}@${zoom}`;
      picture.setAttribute('viewBox', box);
      picture.setAttribute('width', String((x1 - x0) * zoom));
      picture.setAttribute('height', String((y1 - y0) * zoom));
      picture.style.left = `${x0 * zoom}px`;
      picture.style.top = `${y0 * zoom}px`;
    }
    if (overlay !== drawnOver) { drawnOver = overlay; over!.innerHTML = overlay; }
    syncPalette();
    renderStatus();
    drawRulers();
  }

  /** The status bar says what the tool in hand does, or what can be done with what is under the pointer. */
  function renderStatus() {
    if (flashTimer) return;
    const t = editor.tool, h = editor.hover;
    const curly = t.kind === 'arrow' && t.curly;
    const hint = editor.placingCopy ? `Placing a copy: click to put it down, ${onMac() ? 'Option' : 'Alt'}+click to put down several, Esc to stop`
      : h.kind === 'atom' ? 'On an atom: a letter sets its label, a number adds a group, + and − its charge'
      : h.kind === 'bond' ? 'On a bond: 1 2 3 set its order, w h b y its style, 5 to 8 fuse a ring'
      : t.kind === 'select' ? `Select: click, double-click a whole structure, or drag ${t.mode === 'lasso' ? 'round' : 'a box over'} what you want`
      : t.kind === 'bond' ? `${t.bond[0]!.toUpperCase()}${t.bond.slice(1)} bond: click to draw one, drag to aim it`
      : t.kind === 'chain' ? 'Chain: drag to draw it as long as you like'
      : t.kind === 'ring' ? `${t.aromatic ? (t.size === 6 ? 'Benzene' : 'Cyclopentadiene') : `Ring of ${t.size}`}: click the sheet, or an atom or bond to build it there`
      : t.kind === 'arrow' ? (t.arc !== undefined ? `${Math.abs(t.arc)}° arc, ${t.arc >= 0 ? 'anticlockwise' : 'clockwise'}: drag to draw it` : curly ? 'Curly arrow: drag from the electrons to where they go' : 'Arrow: drag to draw it')
      : t.kind === 'shape' ? `${t.shape[0]!.toUpperCase()}${t.shape.slice(1)}: drag to draw it`
      : t.kind === 'charge' ? `${t.delta > 0 ? 'Positive' : 'Negative'} charge: click an atom`
      : t.kind === 'eraser' ? 'Eraser: click an atom, a bond or an object'
      : 'Text: click the sheet for a caption, or an atom for its label';
    const el = $('status');
    if (el.textContent !== hint) el.textContent = hint;
  }

  editor.onChange(render);

  // ----------------------------------------------------------- hazard warnings

  /**
   * A warning in the status bar when the drawing (by hand or from the AI) has
   * an energetic group, a highly toxic or pyrophoric compound, or a hazardous
   * reagent written as text. Click it for the reasons; click a reason to
   * select the atoms concerned.
   */
  const hazardChip = document.createElement('button');
  hazardChip.type = 'button';
  hazardChip.className = 'hazard';
  hazardChip.hidden = true;
  $('status').before(hazardChip);
  let hazards: Hazard[] = [];
  let hazardTimer = 0;
  const LEVEL_WORD = { danger: 'Danger', warning: 'Warning', note: 'Note' } as const;
  /** The drawing as last screened: pointing at things and selecting them changes nothing here. */
  let screened: Depiction | null = null;
  function checkHazards() {
    if (screened === editor.depiction) return;
    screened = editor.depiction;
    // Abbreviations drawn out first: an N3 or NO2 label is an azide or a nitro group.
    const copy = new Editor(new EditorDocument(editor.doc.mol.clone(), editor.doc.style));
    copy.expandLabels();
    const text = editor.doc.objects.flatMap((o) => (o.kind === 'text' && !o.analysis ? [o.text] : [])).join('\n');
    hazards = screenHazards(copy.doc.mol, text);
    // Only what is worth interrupting for shows; notes wait in the list behind it.
    const shown = hazards.filter(alarming);
    const top = shown[0];
    hazardChip.hidden = !top;
    if (!top) return;
    hazardChip.dataset.level = top.level;
    hazardChip.textContent = `⚠ ${top.title}${shown.length > 1 ? ` +${shown.length - 1}` : ''}`;
    hazardChip.title = 'Safety screening: click for details';
  }
  editor.onChange(() => { if (screened === editor.depiction) return; clearTimeout(hazardTimer); hazardTimer = window.setTimeout(checkHazards, 250); });
  checkHazards();
  hazardChip.addEventListener('click', () => {
    popover(hazardChip, (panel, close) => {
      panel.classList.add('hazard-list');
      for (const h of hazards) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'hazard-item';
        item.dataset.level = h.level;
        item.innerHTML = '<b></b><span></span>';
        item.querySelector('b')!.textContent = `${LEVEL_WORD[h.level]} · ${h.title}`;
        item.querySelector('span')!.textContent = h.detail;
        if (h.atoms.length) item.addEventListener('click', () => { editor.selectAtoms(h.atoms); close(); });
        else item.disabled = true;
        panel.append(item);
      }
      const foot = document.createElement('p');
      foot.className = 'hazard-foot';
      foot.textContent = HAZARD_DISCLAIMER;
      panel.append(foot);
    }, 'above');
  });

  // ------------------------------------------------- what the structure weighs

  /** Formula and weight of the structure in hand, bottom right; a click gives the rest, ready to copy (facts.ts). */
  const factChip = Object.assign(document.createElement('button'), { type: 'button', className: 'facts-chip', hidden: true, title: 'Name, formula and masses' });
  $('status').after(factChip);
  /** The selected structures, whole; with nothing selected, everything drawn. */
  function inHand(): Molecule {
    const sel = editor.selection.atoms;
    if (!sel.size) return editor.analysisMolecule();
    const mol = editor.doc.mol.clone();
    for (const f of editor.doc.mol.fragments()) if (!f.some((a) => sel.has(a))) for (const a of f) mol.removeAtom(a);
    return mol;
  }
  let factKey: [Depiction, string] | null = null;
  let factTimer = 0;
  function showFacts() {
    const key: [Depiction, string] = [editor.depiction, [...editor.selection.atoms].join()];
    if (factKey?.[0] === key[0] && factKey[1] === key[1]) return;
    factKey = key;
    let text: string | null = null;
    try {
      const mol = inHand(), n = mol.fragments().length;
      text = n > 1 && !editor.selection.atoms.size ? `${n} structures` : brief(mol);
    } catch { /* a label with no formula: say nothing */ }
    factChip.hidden = !text;
    factChip.textContent = text ?? '';
  }
  editor.onChange(() => { clearTimeout(factTimer); factTimer = window.setTimeout(showFacts, 90); });
  factChip.addEventListener('click', () => {
    popover(factChip, (panel, close) => {
      panel.classList.add('facts');
      const mol = inHand();
      let name: string | null = null;
      try { name = nameMolecule(mol).name; } catch { /* it has none HexSketch is sure of */ }
      for (const f of factsOf(mol, name, prefs.decimals)) {
        const row = Object.assign(document.createElement('button'), { type: 'button', className: 'fact', title: `Copy ${f.text}`, innerHTML: '<span></span><b></b>' });
        row.querySelector('span')!.textContent = f.label;
        row.querySelector('b')!.textContent = f.text;
        row.addEventListener('click', () => {
          navigator.clipboard.writeText(f.text).then(() => { flash(`Copied: ${f.text.length > 60 ? f.label : f.text}`); play('copy'); }).catch(() => flash('Copy failed: the browser blocked clipboard access'));
          close();
          wrapEl.focus();
        });
        panel.append(row);
      }
      panel.append(Object.assign(document.createElement('p'), { className: 'hazard-foot', textContent: 'Click a line to copy it.' }));
    }, 'above');
  });

  // -------------------------------------------------------------------- sound

  const tally = (): Tally => ({
    edits: editor.doc.revision, atoms: editor.doc.mol.atomCount, bonds: [...editor.doc.mol.bonds()].length, objects: editor.doc.objects.length,
    labels: [...editor.doc.mol.atoms()].map((a) => `${a.label ?? a.element}${a.charge}`).join(),
  });
  let heard = tally();
  editor.onChange(() => {
    if (editor.doc.revision === heard.edits) return;
    const now = tally(), sound = soundFor(heard, now);
    heard = now;
    if (sound) play(sound);
  });

  // ------------------------------------------------------------------- events

  /**
   * A finger with a selection tool scrolls the sheet, as it does everywhere
   * else on a phone, and a tap still selects what it lands on; with a bond,
   * ring or other drawing tool a finger draws. So scrolling never leaves a
   * stray bond behind, and the lasso the app opens with keeps the sheet free
   * to move. A mouse is unaffected: it scrolls with the wheel.
   */
  let pan: { id: number; x: number; y: number; left: number; top: number; page: { x: number; y: number }; moved: boolean } | null = null;
  const fingerScrolls = (e: PointerEvent) => e.pointerType === 'touch' && editor.tool.kind === 'select';

  /**
   * Two fingers pinch to zoom, about the point between them, with any tool:
   * the second finger cancels what the first had begun (a scroll, a bond),
   * and nothing is drawn until every finger has lifted.
   */
  const fingers = new Map<number, { clientX: number; clientY: number }>();
  let pinch: { dist: number; zoom: number; at: { x: number; y: number } } | null = null;
  let pinched = false;
  const spread = () => {
    const [a, b] = [...fingers.values()] as [{ clientX: number; clientY: number }, { clientX: number; clientY: number }];
    return { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, mid: { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 } };
  };
  /** Keep track of fingers; true while a pinch owns the gesture, so nothing else sees it. */
  function pinchEvent(e: PointerEvent): boolean {
    if (e.pointerType !== 'touch') return false;
    if (e.type === 'pointerdown') fingers.set(e.pointerId, e);
    else if (e.type === 'pointermove' && fingers.has(e.pointerId)) fingers.set(e.pointerId, e);
    else if (e.type === 'pointerup' || e.type === 'pointercancel') fingers.delete(e.pointerId);
    if (e.type === 'pointerdown' && fingers.size === 2) {
      pan = null;
      editor.cancelGesture();
      const { dist, mid } = spread();
      pinch = { dist, zoom, at: toPage(mid) };
      pinched = true;
      return true;
    }
    if (pinch && fingers.size >= 2 && e.type === 'pointermove') {
      const { dist, mid } = spread();
      setZoom(pinch.zoom * (dist / pinch.dist));
      // The point that was between the fingers stays between them.
      const r = pageEl.getBoundingClientRect();
      wrapEl.scrollLeft += r.left + pinch.at.x * zoom - mid.clientX;
      wrapEl.scrollTop += r.top + pinch.at.y * zoom - mid.clientY;
      return true;
    }
    if (fingers.size < 2) pinch = null;
    if (pinched) {
      if (!fingers.size) pinched = false;
      return true;
    }
    return false;
  }

  wrapEl.addEventListener('pointerdown', (e) => {
    if (pinchEvent(e)) return;
    // The middle button takes hold of the sheet, whatever the tool.
    if (e.button === 1) {
      e.preventDefault();
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY, left: wrapEl.scrollLeft, top: wrapEl.scrollTop, page: toPage(e), moved: true };
      wrapEl.setPointerCapture(e.pointerId);
      wrapEl.classList.add('panning');
      return;
    }
    if (e.button !== 0 || e.target === labelEditor) return;
    commitLabel();
    commitCaption();
    wrapEl.focus();
    if (fingerScrolls(e)) {
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY, left: wrapEl.scrollLeft, top: wrapEl.scrollTop, page: toPage(e), moved: false };
      return;
    }
    wrapEl.setPointerCapture(e.pointerId);
    editor.pointerDown({ ...toPage(e), shift: e.shiftKey, alt: e.altKey, meta: e.metaKey || e.ctrlKey, time: e.timeStamp, touch: e.pointerType === 'touch' });
  });
  // Right-click: what you can do with the thing under the pointer, or with the selection.
  wrapEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    commitLabel();
    commitCaption();
    const p = toPage(e);
    const hit = editor.hit(p.x, p.y);
    const sel = editor.selection;
    // Right-clicking outside the selection selects what was clicked (a whole structure for an atom or bond).
    if ((hit.kind === 'atom' && !sel.atoms.has(hit.id)) || (hit.kind === 'bond' && !sel.bonds.has(hit.id))) editor.selectStructureAt(hit);
    else if (hit.kind === 'object' && !sel.objects.has(hit.id)) editor.selectObjects([hit.id]);
    openMenu(contextItems(hit.kind === 'object' ? hit.id : null), { x: e.clientX, y: e.clientY });
  });

  function contextItems(objectId: number | null): MenuItem[] {
    const sel = editor.selection;
    if (!hasSelection()) {
      return [
        { label: 'Select All', shortcut: '⌘A', run: () => editor.selectAll(), enabled: hasDrawing() },
        { label: 'Export Drawing', submenu: exportItems, enabled: hasDrawing() },
        'sep',
        ...viewToggles(),
        'sep',
        { label: 'Document Settings…', run: openDocumentSettings },
        { label: 'Drawing Settings…', run: openDrawingSettings },
      ];
    }
    const items: MenuItem[] = [];
    const o = objectId !== null && sel.objects.size === 1 && !sel.atoms.size ? editor.doc.objects.find((x) => x.id === objectId) : undefined;
    if (o && o.kind !== 'text') items.push(...objectItems(o), 'sep');
    if (o && o.kind === 'text') items.push({ label: 'Edit Text', run: () => editor.onEditCaption?.(o.id) }, 'sep');
    const structures = sel.atoms.size > 0;
    const peptide = [...sel.objects].some((id) => { const c = editor.doc.objects.find((x) => x.id === id); return c?.kind === 'text' && !c.analysis && isSequence(c.text.trim()); });
    items.push(
      { label: 'Cut', shortcut: '⌘X', run: () => void cut() },
      { label: 'Copy', shortcut: '⌘C', run: () => void copy() },
      { label: 'Copy As', submenu: copyAsItems },
      'sep',
    );
    if (structures || peptide) {
      items.push(
        { label: 'Analysis', submenu: analysisItems },
        { label: 'Expand Label', run: expandLabel },
      );
      if (structures) items.push({ label: 'Clean Up Structure', shortcut: '⇧⌘K', run: () => editor.cleanUp() });
      items.push('sep');
    }
    items.push({ label: 'Color', panel: colorPanel });
    if (structures) items.push({ label: 'Highlight', panel: highlightPanel }, { label: 'Ring Fill', panel: ringFillPanel });
    items.push('sep');
    items.push(...groupItems());
    if (structures || sel.objects.size > 1) {
      items.push({ label: 'Align', submenu: alignItems }, { label: 'Distribute', submenu: distributeItems });
      if (structures) items.push({ label: 'Rotate', submenu: rotateItems }, { label: 'Flip Horizontal', shortcut: '⇧⌘H', run: () => editor.rotate180('horizontal') }, { label: 'Flip Vertical', shortcut: '⇧⌘V', run: () => editor.rotate180('vertical') });
      items.push('sep');
    }
    items.push({ label: 'Export', submenu: exportItems }, 'sep', { label: 'Delete', shortcut: '⌫', run: () => editor.key('Delete', {}) });
    return items;
  }

  /** ChemDraw's context menu for an arrow or drawing element. */
  function objectItems(o: DocObject): MenuItem[] {
    const set = (fn: (x: DocObject) => void) => () => editor.updateObject(o.id, fn);
    const items: MenuItem[] = [];
    if (o.kind === 'arrow') {
      for (const [label, v] of [['Plain', 'plain'], ['Dashed', 'dashed'], ['Bold', 'bold']] as const) items.push({ label, checked: o.line === v, run: set((x) => { if (x.kind === 'arrow') x.line = v; }) });
      items.push('sep',
        { label: 'Full Arrow at Start', checked: o.tailEnd === 'full', run: set((x) => { if (x.kind === 'arrow') x.tailEnd = x.tailEnd === 'full' ? 'none' : 'full'; }) },
        { label: 'Full Arrow at End', checked: o.headEnd === 'full', run: set((x) => { if (x.kind === 'arrow') x.headEnd = x.headEnd === 'full' ? 'none' : 'full'; }) },
        { label: 'Half Arrow at End Left', checked: o.headEnd === 'halfLeft', run: set((x) => { if (x.kind === 'arrow') x.headEnd = x.headEnd === 'halfLeft' ? 'none' : 'halfLeft'; }) },
        { label: 'Half Arrow at End Right', checked: o.headEnd === 'halfRight', run: set((x) => { if (x.kind === 'arrow') x.headEnd = x.headEnd === 'halfRight' ? 'none' : 'halfRight'; }) },
        'sep');
      for (const [label, v] of [['Solid Arrowhead', 'solid'], ['Hollow Arrowhead', 'hollow'], ['Angled Arrowhead', 'angled']] as const) items.push({ label, checked: o.headStyle === v, run: set((x) => { if (x.kind === 'arrow') x.headStyle = v; }) });
      items.push('sep',
        { label: 'No-Go (Cross)', checked: o.nogo === 'cross', run: set((x) => { if (x.kind === 'arrow') x.nogo = x.nogo === 'cross' ? 'none' : 'cross'; }) },
        { label: 'No-Go (Hash)', checked: o.nogo === 'hash', run: set((x) => { if (x.kind === 'arrow') x.nogo = x.nogo === 'hash' ? 'none' : 'hash'; }) },
        { label: 'Dipole', checked: o.dipole, run: set((x) => { if (x.kind === 'arrow') x.dipole = !x.dipole; }) });
      if (o.arc || o.curve) items.push('sep', { label: 'Straighten', run: set((x) => { if (x.kind === 'arrow') { x.arc = null; x.curve = null; } }) });
    } else if (o.kind === 'shape') {
      if (o.shape !== 'line') {
        for (const [label, v] of [['No Fill', 'none'], ['Filled', 'filled'], ['Shaded', 'shaded']] as const) items.push({ label, checked: o.fill === v, run: set((x) => { if (x.kind === 'shape') x.fill = v; }) });
        items.push({ label: 'Shadowed', checked: o.shadow, run: set((x) => { if (x.kind === 'shape') x.shadow = !x.shadow; }) }, 'sep');
      }
      for (const [label, v] of [['Plain', 'plain'], ['Dashed', 'dashed'], ['Bold', 'bold']] as const) items.push({ label, checked: o.line === v, run: set((x) => { if (x.kind === 'shape') x.line = v; }) });
    }
    return items;
  }
  /** How far a finger may travel and still count as a tap rather than a scroll. */
  const TAP_SLOP = 8;
  wrapEl.addEventListener('pointermove', (e) => {
    if (pinchEvent(e)) return;
    if (pan) {
      if (e.pointerId !== pan.id) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (!pan.moved && Math.hypot(dx, dy) < TAP_SLOP) return;
      pan.moved = true;
      wrapEl.scrollLeft = pan.left - dx;
      wrapEl.scrollTop = pan.top - dy;
      return;
    }
    editor.pointerMove({ ...toPage(e), shift: e.shiftKey, alt: e.altKey, meta: e.metaKey || e.ctrlKey, time: e.timeStamp, touch: e.pointerType === 'touch' });
  });
  wrapEl.addEventListener('pointerup', (e) => {
    if (pinchEvent(e)) return;
    if (pan) {
      if (e.pointerId !== pan.id) return;
      const { page, moved } = pan;
      pan = null;
      wrapEl.classList.remove('panning');
      // A tap, not a scroll: select what is under the finger (or clear the selection).
      if (!moved) {
        editor.pointerDown({ ...page, time: e.timeStamp, touch: true });
        editor.pointerUp({ ...page, time: e.timeStamp, touch: true });
      }
      return;
    }
    if (e.button !== 0) return;
    editor.pointerUp({ ...toPage(e), shift: e.shiftKey, alt: e.altKey, meta: e.metaKey || e.ctrlKey, time: e.timeStamp, touch: e.pointerType === 'touch' });
  });
  // The browser took the gesture over (a scroll or a page zoom): draw nothing.
  wrapEl.addEventListener('pointercancel', (e) => {
    if (pinchEvent(e)) return;
    if (pan?.id === e.pointerId) { pan = null; wrapEl.classList.remove('panning'); return; }
    editor.cancelGesture();
  });
  wrapEl.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    // A trackpad pinch comes as many small steps, a wheel as a few big ones: each moves by its own size.
    const step = e.deltaMode ? e.deltaY * 16 : e.deltaY;
    zoomAbout(zoom * Math.exp(-Math.max(-14, Math.min(14, step)) * 0.01), e);
  }, { passive: false });
  // Safari, and with it the Mac app, says a trackpad pinch in events of its own.
  interface PinchEvent extends UIEvent { scale: number; clientX: number; clientY: number }
  let gestureZoom = 1;
  wrapEl.addEventListener('gesturestart', (e) => { e.preventDefault(); gestureZoom = zoom; });
  wrapEl.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    // On a touch screen the fingers themselves are followed, above.
    if (!fingers.size) zoomAbout(gestureZoom * (e as PinchEvent).scale, e as PinchEvent);
  });

  /**
   * What to copy or export: the selection if there is one, else everything.
   * A structure brings its analysis caption along.
   */
  /** What Copy and Export take: the selection (with its captions and groups), or the whole drawing. */
  function copySource() { return editor.selectedDrawing(); }

  // The clipboard picture is prepared ahead of time, so Copy can write it at once:
  // Safari only allows clipboard writes made immediately in response to the key press.
  const copyFingerprint = () => `${editor.doc.revision}|${[...editor.selection.atoms].join(',')}|${[...editor.selection.objects].join(',')}|${editor.doc.mol.atomCount}|${editor.doc.objects.length}`;
  // It is redone only once editing pauses, and never two at a time (overlapping
  // renders of a large drawing exhausted Safari's memory and froze the page).
  let prepared: { key: string; html: string; plain: string; png: Blob; alt: string } | null = null;
  let preparing = false;
  let prepTimer = 0;
  function prepareCopy() {
    if (prepared?.key === copyFingerprint()) return;
    clearTimeout(prepTimer);
    // A drawing that takes a while to picture waits for a longer pause, so it never gets in the way of the next stroke.
    prepTimer = window.setTimeout(runPrepare, prepareTook > 120 ? 1500 : 400);
  }
  let prepareTook = 0;
  async function runPrepare() {
    if (preparing) { prepareCopy(); return; }
    const key = copyFingerprint();
    if (prepared?.key === key) return;
    if (!editor.doc.mol.atomCount && !editor.doc.objects.length) { prepared = null; return; }
    preparing = true;
    const began = performance.now();
    try {
      const src = copySource();
      const c = await clipboardContent(src.mol, editor.doc.style, src.objects, src.groups);
      if (copyFingerprint() === key) prepared = { key, html: c.html, plain: c.plain, png: c.png, alt: c.alt };
    } catch (err) { console.error(err); }
    preparing = false;
    prepareTook = performance.now() - began;
    if (prepared?.key !== copyFingerprint()) prepareCopy();
  }
  editor.onChange(prepareCopy);

  const COPIED = 'Copied: paste into Word, PowerPoint or Google Docs; copy it back to edit';
  /** Copy what is selected (or everything) through the async clipboard: from a menu, or when the picture is not ready yet. */
  async function copy(): Promise<boolean> {
    const src = copySource();
    try {
      const c = await copyStructure(src.mol, editor.doc.style, src.objects, src.groups);
      void rememberCopy(c.png, c.alt);
      flash(COPIED);
      play('copy');
      return true;
    } catch (err) {
      console.error(err);
      flash('Copy failed: the browser blocked clipboard access; try again');
      return false;
    }
  }
  /** Cut only what was copied: if the copy fails, the drawing stays. */
  async function cut(): Promise<void> {
    const key = copyFingerprint();
    if (!hasSelection()) { flash('Select what to cut first'); return; }
    if (await copy() && copyFingerprint() === key) { editor.deleteSelection(); flash('Cut: paste to put it back'); }
  }

  /** The browser's own copy and cut. True when the clipboard has been filled at once. */
  function copyEvent(e: ClipboardEvent): boolean {
    if (prepared?.key !== copyFingerprint() || !e.clipboardData) return false;
    // Synchronous: a PNG in HTML whose alt text carries the structure, which Word keeps.
    e.clipboardData.setData('text/html', prepared.html);
    e.clipboardData.setData('text/plain', prepared.plain);
    void rememberCopy(prepared.png, prepared.alt);
    flash(COPIED);
    play('copy');
    return true;
  }
  /** Copying text from a dialog, the chat or a caption is the browser's business. */
  const notOurs = (e: ClipboardEvent) => e.target === labelEditor || captionEditor.isOpen()
    || (e.target instanceof Element && !!e.target.closest('input, textarea, dialog, .chat, .notes'));
  document.addEventListener('copy', (e) => {
    if (notOurs(e) || !hasDrawing()) return;
    e.preventDefault();
    // Just edited: written when ready (the browser holds the clipboard open for the promises).
    if (!copyEvent(e)) void copy();
  });
  document.addEventListener('cut', (e) => {
    if (notOurs(e) || !hasDrawing()) return;
    e.preventDefault();
    if (!hasSelection()) { flash('Select what to cut first'); return; }
    if (copyEvent(e)) { editor.deleteSelection(); flash('Cut: paste to put it back'); } else void cut();
  });

  /** Edit > Paste: ask the browser for the clipboard, which it may refuse; the keys always work. */
  async function pasteFromMenu(): Promise<void> {
    try {
      const got = { html: '', plain: '', files: [] as File[], types: [] as string[] };
      for (const item of await navigator.clipboard.read()) for (const type of item.types) {
        got.types.push(type);
        const blob = await item.getType(type);
        if (type === 'text/html') got.html = await blob.text();
        else if (type === 'text/plain') got.plain = await blob.text();
        else if (type.startsWith('image/')) got.files.push(new File([blob], 'clipboard', { type }));
      }
      await pasteIn(got);
    } catch { flash(`The browser keeps the clipboard to itself here: press ${keysFor('⌘V', onMac())} to paste`); }
  }

  document.addEventListener('paste', (e) => {
    if (e.target === labelEditor || !e.clipboardData) return;
    if (captionEditor.isOpen() || (e.target instanceof Element && e.target.closest('input, textarea, dialog, .chat'))) return;
    e.preventDefault();
    // Read everything now: the clipboard is only readable during the event, before any await.
    void pasteIn({ html: e.clipboardData.getData('text/html'), plain: e.clipboardData.getData('text/plain'), types: [...e.clipboardData.types], files: Array.from(e.clipboardData.files) });
  });

  async function pasteIn({ html, plain, types, files }: { html: string; plain: string; types: string[]; files: File[] }) {
    const snapshot = { getData: (t: string) => (t === 'text/html' ? html : t === 'text/plain' ? plain : '') };
    let found = await structureFromClipboard(snapshot);
    // The structure stored inside the picture itself (Word's HTML keeps the original PNG).
    if (!found) found = await structureFromImages(html, files);
    // Safari adds HTML of its own to image pastes, so look at the image whatever else came with it.
    const image = files.find((f) => f.type.startsWith('image/'));
    const loneOfficePicture = !!image || (!html && types.some((t) => t === 'Files' || t.startsWith('image/')));
    // A lone picture copied in Word keeps its alt text in Office's private clipboard format,
    // which browsers can't read: recognise it as a picture this browser copied out earlier.
    if (!found && image) {
      const text = await recallCopy(image);
      const p = text ? await decodePayload(text) : null;
      if (p) found = p;
    }
    if (!found) {
      if (/V2000/.test(plain)) {
        try { editor.insertLaidOut(readMolfile(plain, editor.doc.style.bondLength), viewCentre()); flash('Pasted MOL text as a structure'); return; } catch { /* fall through */ }
      }
      const smi = smilesFromClipboard(snapshot);
      if (smi) { editor.insertLaidOut(smi, viewCentre()); flash('Pasted SMILES as a structure'); return; }
      flash(loneOfficePicture
        ? 'This picture was not copied from HexSketch in this browser. In Word, triple-click beside the picture to select its line, copy, and paste here again'
        : 'Nothing editable on the clipboard: paste a HexSketch picture, CDXML, MOL or SMILES');
      return;
    }
    // Drop the pasted drawing next to whatever is already there.
    const existing = [...editor.doc.mol.atoms()];
    const xs = [...found.mol.atoms()].map((a) => a.x).concat(found.objects.flatMap((o) => objectPoints(o).map((p) => p.x)));
    const dx = existing.length && xs.length ? Math.max(...existing.map((a) => a.x)) + 40 - Math.min(...xs) : 0;
    editor.insertDrawing(found, dx, 0);
    if (!drawingInView()) revealDrawing();
    flash('Pasted an editable structure');
  }

  let flashTimer = 0;
  function flash(msg: string) {
    const el = $('status');
    el.textContent = msg;
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => { flashTimer = 0; renderStatus(); }, 3500);
  }
  // A menu item that throws is said out loud rather than doing nothing. Save
  // as MOL on a drawing of more than 999 atoms is the one that gets there:
  // the format cannot hold it, and before this the click was simply swallowed.
  reportMenuFailures(flash);

  window.addEventListener('keydown', (e) => {
    // Typing in a caption, a label or any dialog is not a drawing hotkey.
    if (e.target === labelEditor || captionEditor.isOpen() || (e.target instanceof Element && e.target.closest('dialog, input, textarea, select'))) return;
    const cmd = e.metaKey || e.ctrlKey;
    // ChemDraw: Shift+Cmd+> magnify, Shift+Cmd+< reduce, Cmd+/ fit to window.
    if (cmd && (e.key === '=' || e.key === '+' || e.key === '>' || (e.shiftKey && e.key === '.'))) { e.preventDefault(); zoomAbout(zoom * 1.25); return; }
    if (cmd && (e.key === '-' || e.key === '<' || (e.shiftKey && e.key === ','))) { e.preventDefault(); zoomAbout(zoom / 1.25); return; }
    if (cmd && e.key === '/') { e.preventDefault(); fitToWindow(); return; }
    if (cmd && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); quickAdd(); return; }
    if (cmd && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') { e.preventDefault(); print(); return; }
    // "?" away from the drawing: the card of shortcuts.
    if (!cmd && e.key === '?' && editor.hover.kind === 'none') { e.preventDefault(); shortcuts(); return; }
    // Cmd+D copy as CDXML, Option+Cmd+C copy as SMILES (ChemDraw's shortcuts).
    if (cmd && e.key === 'd' && !e.shiftKey) {
      e.preventDefault();
      copyAsText('cdxml');
      return;
    }
    if (cmd && e.altKey && (e.code === 'KeyC')) {
      e.preventDefault();
      copyAsText('smiles');
      return;
    }
    if (cmd && e.altKey && e.code === 'KeyN') { e.preventDefault(); convertToName(); return; }
    // Option+Shift+Cmd+O: copy as MOL text (ChemDraw).
    if (cmd && e.altKey && e.shiftKey && e.code === 'KeyO') {
      e.preventDefault();
      copyAsText('mol');
      return;
    }
    if (cmd && (e.code === 'KeyL' || e.code === 'KeyE') && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      editor.key(e.code === 'KeyL' ? 'l' : 'e', { meta: true });
      flash(`Fixed lengths ${editor.fixedLengths ? 'on' : 'off'}, fixed angles ${editor.fixedAngles ? 'on' : 'off'}`);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); if (opts.files?.saveNow) void opts.files.saveNow(); else saveCdxml(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key === 'o') { e.preventDefault(); void openPicker(); return; }
    if (editor.key(e.key, { meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey })) e.preventDefault();
  });

  // ---------------------------------------------------------- label editing

  let editingAtom: number | null = null;
  editor.onEditLabel = (atom) => {
    const a = editor.doc.mol.atom(atom);
    editingAtom = atom;
    const r = pageEl.getBoundingClientRect(), w = wrapEl.getBoundingClientRect();
    labelEditor.style.left = `${r.left - w.left + wrapEl.scrollLeft + a.x * zoom - 10}px`;
    labelEditor.style.top = `${r.top - w.top + wrapEl.scrollTop + a.y * zoom - 11}px`;
    labelEditor.value = a.label ?? (a.element === 'C' ? '' : a.element);
    labelEditor.hidden = false;
    labelEditor.focus();
    labelEditor.select();
  };

  function commitLabel() {
    if (editingAtom === null) return;
    const atom = editingAtom;
    editingAtom = null;
    labelEditor.hidden = true;
    editor.setLabel(atom, labelEditor.value);
    wrapEl.focus();
  }
  // Captions: the rich text editor (several lines, styles, alignment).
  const captionEditor = createCaptionEditor({
    editor, pageEl, wrapEl, zoom: () => zoom,
    palette: () => editor.doc.style.palette ?? [],
  });
  editor.onEditCaption = (id) => captionEditor.open(id);
  function commitCaption() { captionEditor.commit(); }
  editor.onChange(() => captionEditor.refresh());

  const commitEditor = () => { commitLabel(); commitCaption(); };
  labelEditor.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commitEditor(); }
    if (e.key === 'Escape') { editingAtom = null; labelEditor.hidden = true; wrapEl.focus(); }
  });
  labelEditor.addEventListener('blur', () => commitEditor());

  // Host-specific actions (Insert into Word, Edit selected...).
  for (const action of opts.actions ?? []) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.className = 'host-action';
    b.addEventListener('click', async () => {
      try { await action.run(api); } catch (err) { console.error(err); flash(`${action.label} failed: ${(err as Error).message}`); }
      wrapEl.focus();
    });
    $('menu').append(b);
  }

  // ------------------------------------------------------------------ drafts

  const drafts = opts.drafts ? openDrafts() : null;
  /** The edit at which the drawing was last safe elsewhere; until it changes there is nothing to keep. */
  let settledAt: number | null = null;
  let draftTimer = 0, keptAt = editor.doc.revision;
  function keepDraft() {
    clearTimeout(draftTimer);
    if (!drafts || keptAt === editor.doc.revision || settledAt === editor.doc.revision) return;
    keptAt = editor.doc.revision;
    const { mol, objects, style, page, groups } = editor.doc, n = mol.atomCount, m = objects.length;
    const count = (k: number, what: string) => `${k} ${what}${k === 1 ? '' : 's'}`;
    drafts.keep(n || m ? writeCdxml(mol, style, objects, { page, groups }) : '', n ? count(n, 'atom') : count(m, 'object'));
  }
  if (drafts) {
    editor.onChange(() => { if (keptAt !== editor.doc.revision) { clearTimeout(draftTimer); draftTimer = window.setTimeout(keepDraft, 700); } });
    // The last moment there is.
    window.addEventListener('pagehide', keepDraft);
    document.addEventListener('visibilitychange', () => { if (document.hidden) keepDraft(); });
  }
  const readDraft = (d: Draft) => ({ ...readCdxmlDocument(d.cdxml), style: readCdxmlStyle(d.cdxml, editor.doc.style), page: readCdxmlPage(d.cdxml) });

  /** A reloaded page has its drawing back as it was. */
  function takeUpOwnDraft(): boolean {
    const d = drafts?.own();
    if (!d) return false;
    try {
      const was = readDraft(d);
      editor.doc.page = was.page ?? editor.doc.page;
      Object.assign(editor.doc, { mol: was.mol, objects: was.objects, groups: was.groups, style: was.style });
      editor.doc.touch();
      return true;
    } catch (err) { console.error(err); return false; }
  }

  /** A drawing left by a window that has gone: offered, not forced, since a new visit is usually for something new. */
  async function offerLeftDraft() {
    const d = await drafts?.left();
    if (!d) return;
    const bar = Object.assign(document.createElement('div'), { className: 'offer', innerHTML: '<span></span><button type="button" class="yes">Restore</button><button type="button" class="no" title="Discard it" aria-label="Discard it">×</button>' });
    bar.setAttribute('role', 'status');
    bar.querySelector('span')!.textContent = `You left a drawing here ${ago(Date.now() - d.at)} (${d.about}).`;
    const away = () => { bar.remove(); wrapEl.focus(); };
    bar.querySelector('.yes')!.addEventListener('click', () => {
      try {
        const was = readDraft(d);
        // Beside what is already on the sheet there is no room to judge, so it replaces it, and Undo takes that back.
        editor.doc.page = was.page ?? editor.doc.page;
        editor.forgetPlace();
        editor.doc.replace(was.mol, was.objects, was.groups, was.style);
        keepDraft();
        drafts!.forget(d.id);
        if (!drawingInView()) revealDrawing();
        flash('Your drawing is back');
      } catch (err) { flash(`Could not bring it back: ${(err as Error).message}`); }
      away();
    });
    bar.querySelector('.no')!.addEventListener('click', () => { drafts!.forget(d.id); away(); });
    area.append(bar);
  }

  /** For somebody who has just been through signing in: a word at the foot of the sheet, and not one more thing to click away. */
  function offerGuide() {
    const bar = Object.assign(document.createElement('div'), { className: 'offer', innerHTML: '<span>New to HexSketch?</span><button type="button" class="yes">Take the tour</button><button type="button" class="no" title="No, thanks" aria-label="No, thanks">×</button>' });
    bar.setAttribute('role', 'status');
    const away = () => { bar.remove(); stop(); guideIsSeen(); wrapEl.focus(); };
    bar.querySelector('.yes')!.addEventListener('click', () => { away(); void openGuide().then(() => wrapEl.focus()); });
    bar.querySelector('.no')!.addEventListener('click', away);
    // They are drawing: they have found their way.
    const from = editor.doc.revision, stop = editor.onChange(() => { if (editor.doc.revision !== from) { bar.remove(); stop(); guideIsSeen(); } });
    area.append(bar);
  }

  const api: AppApi = {
    editor,
    flash,
    /** Replace the drawing (when editing an existing structure from a document). */
    load(mol: Molecule, style?: DrawingStyle, objects: DocObject[] = [], opts: { centre?: boolean } = {}) {
      if (opts.centre) placeOnPage(mol, objects, style);
      editor.doc.replace(mol, objects, [], style);
      if (opts.centre) revealDrawing();
    },
    reveal() { if (!drawingInView()) revealDrawing(); },
    image: () => structureImage(editor.doc.mol, editor.doc.style, editor.doc.objects),
    openFile,
    menus,
    settled() { settledAt = editor.doc.revision; clearTimeout(draftTimer); drafts?.clear(); },
    quickAdd,
    commit: () => commitEditor(),
  };

  setZoom(zoom);
  wrapEl.focus();
  // Someone arriving with a structure (a link from an AI, say) came to see it: the guide waits for a plain visit.
  const fromLink = opts.openLinks && /^#(smiles|cdxml)=/.test(location.hash);
  if (opts.openLinks) {
    void openFromLink();
    window.addEventListener('hashchange', () => void openFromLink());
  }
  if (!fromLink && takeUpOwnDraft()) { keptAt = editor.doc.revision; if (!drawingInView()) revealDrawing(); }
  void offerLeftDraft();
  if (opts.firstRunGuide && !guideSeen() && !fromLink) {
    if (opts.firstRunGuide === 'offer') offerGuide(); else void openGuide().then(() => wrapEl.focus());
  }
  return api;

}

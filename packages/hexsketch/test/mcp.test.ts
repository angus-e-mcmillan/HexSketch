import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { payloadFromPng } from '@hexsketch/core';
import { link, scheme } from '@hexsketch/agent';
import { createServer, SKETCHER_URI, type ServerOptions } from '../src/mcp.ts';
import { findStructure, pageTools, PAGE_INSTRUCTIONS, PAGE_ONLY_TOOLS } from '../src/toolkit.ts';
import { rasterize } from '../src/png.ts';

const dir = mkdtempSync(join(tmpdir(), 'hexsketch-mcp-'));

/** What a chat that shows MCP Apps (Claude, ChatGPT) says it supports. */
const MCP_APPS = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } };

/** A server and a client: one that shows MCP Apps unless `as` names one that doesn't (Codex, Claude Code...). */
async function connect(opts: Partial<ServerOptions> = {}, as?: string) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer({ version: '0.0.0-test', rasterize, ...opts }).connect(a);
  const client = new Client({ name: as ?? 'test', version: '1' }, as ? {} : { capabilities: MCP_APPS as never });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as CallToolResult;
  return { client, call };
}
const textOf = (r: CallToolResult, i = 0) => (r.content[i] as { text: string }).text;

test('lists the tools, with instructions for the model', async () => {
  const { client } = await connect();
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['analyze_structure', 'compare_structures', 'convert_structure', 'name_structure', 'render_structure', 'structure_link', 'validate_structure']);
  assert.match(client.getInstructions() ?? '', /validate_structure/);
  assert.match(client.getInstructions() ?? '', /Always give the user the link/);
  // No editor here, so nothing about one.
  assert.doesNotMatch(client.getInstructions() ?? '', /open_sketcher/);
  const tools = (await client.listTools()).tools;
  assert.ok(tools.filter((t) => t.name !== 'render_structure').every((t) => t.annotations?.readOnlyHint === true));
});

test('a chat that cannot show the editor (Codex, Claude Code) gets pictures, links and files instead', async () => {
  const html = async () => '<!doctype html>';
  for (const as of ['codex-mcp-client', 'claude-code']) {
    const { client } = await connect({ sketcherHtml: html, saveFile: async (p) => p }, as);
    const names = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(names.includes('render_structure') && !names.includes('open_sketcher') && !names.includes('show_in_sketcher') && !names.includes('read_sketcher'), `${as}: ${names}`);
    assert.doesNotMatch(client.getInstructions() ?? '', /open_sketcher|show_in_sketcher/);
    assert.match(client.getInstructions() ?? '', /save_to/);
  }
  // Claude in the browser or the app shows it, whether or not it says so, under any of its names.
  for (const as of ['claude-ai', 'Claude Desktop', 'Anthropic', 'Anthropic/ClaudeAI']) {
    const { client } = await connect({ sketcherHtml: html }, as);
    assert.ok((await client.listTools()).tools.some((t) => t.name === 'open_sketcher'), as);
  }
  // Where the editor shows, render_structure points to it and doesn't read as the drawing tool: when it did,
  // models drew a picture first and Claude's desktop app never showed the editor (docs/connector.md).
  const { client: claude } = await connect({ sketcherHtml: html });
  const forEditor = (await claude.listTools()).tools.find((t) => t.name === 'render_structure')!.description ?? '';
  assert.match(forEditor, /use open_sketcher and show_in_sketcher instead/);
  assert.doesNotMatch(forEditor, /always give the user the link|reagents above the arrow/);
  // A chat app may load the editor on a connection that is not the model's and says nothing of MCP Apps:
  // the page and the editor's own tools are there on every connection.
  const { client: loader, call } = await connect({ sketcherHtml: html }, 'some-host-loader');
  assert.equal(((await loader.readResource({ uri: SKETCHER_URI })).contents[0] as { text: string }).text, '<!doctype html>');
  assert.ok((await loader.listTools()).tools.some((t) => t.name === 'sketch_updates'));
  assert.notEqual((await call('sketch_updates', { sketch: 'not-open', since: 0 })).isError, true);
  // The guidance that matters is in render_structure's own description (some agents never show the instructions) ...
  const { client } = await connect({ sketcherHtml: html }, 'codex-mcp-client');
  const tools = (await client.listTools()).tools;
  const render = tools.find((t) => t.name === 'render_structure')!;
  assert.match(render.description ?? '', /give the user the link/);
  assert.match(render.description ?? '', /reagents above the arrow/);
  // ... and every tool fits Codex's 5,000 bytes, past which it drops all of a schema's descriptions.
  for (const t of tools) assert.ok(JSON.stringify(t.inputSchema).length < 5000, `${t.name}: ${JSON.stringify(t.inputSchema).length} bytes`);
});

test('render_structure returns a PNG that stays editable, with name and link', async () => {
  const { call } = await connect();
  const r = await call('render_structure', { structure: 'N[C@@H](Cc1ccccc1)C(=O)O' });
  assert.equal(r.isError, undefined);
  const img = r.content[0] as { type: string; data: string; mimeType: string };
  assert.equal(img.type, 'image');
  assert.equal(img.mimeType, 'image/png');
  assert.match(payloadFromPng(new Uint8Array(Buffer.from(img.data, 'base64'))) ?? '', /HexSketch:1:/);
  const info = JSON.parse(textOf(r, 1));
  assert.equal(info.name, 'L-phenylalanine');
  assert.equal(info.smiles, 'N[C@@H](CC1=CC=CC=C1)C(=O)O');
  assert.match(info.link, /^https:\/\/hexsketch\.com\/#smiles=/);
});

test('drawings and reagents with hazards come back with a warning for the model to pass on', async () => {
  const { call } = await connect();
  const azide = JSON.parse(textOf(await call('render_structure', { structure: 'CN=[N+]=[N-]' }), 1));
  assert.match(azide.hazards[0], /^Likely explosive: azide\. \(C \+ O\)\/N 0\.33/);
  assert.match(azide.hazard_note, /Flag dangers and warnings/);
  const step = JSON.parse(textOf(await call('render_structure', { reaction: { stages: ['CC(=O)O', 'CC(=O)OC'], arrows: [{ reagents: 'CH2N2', conditions: 'Et2O, 0 °C' }] } }), 1));
  assert.deepEqual(step.hazards.map((h: string) => h.split('.')[0]), ['Diazomethane']);
  const plain = JSON.parse(textOf(await call('render_structure', { structure: 'CC(=O)Nc1ccc(O)cc1' }), 1));
  assert.equal(plain.hazards, undefined);
  const v = JSON.parse(textOf(await call('validate_structure', { structure: 'O=C(Cl)Cl' })));
  assert.deepEqual(v.hazards.map((h: string) => h.split('.')[0]), ['Highly toxic: phosgene']);
});

test('render_structure offers SVG only without a rasterizer, and saves only when allowed', async () => {
  const bare = await connect({ rasterize: undefined });
  const svg = await bare.call('render_structure', { structure: 'CCO' });
  assert.match(textOf(svg), /^<svg/);
  const schema = (await bare.client.listTools()).tools.find((t) => t.name === 'render_structure')!.inputSchema as { properties: Record<string, { enum?: string[] }> };
  assert.equal(schema.properties.save_to, undefined);
  assert.ok(!schema.properties.format!.enum!.includes('png'));
  assert.equal((await bare.call('render_structure', { structure: 'CCO', format: 'pdf' })).isError, true);
});

test('save_to writes the file by its extension and never replaces one unasked', async () => {
  const saved: string[] = [];
  const { call } = await connect({
    saveFile: async (path, data, overwrite) => {
      if (existsSync(path) && !overwrite) throw new Error(`${path} already exists`);
      const { writeFileSync } = await import('node:fs');
      writeFileSync(path, data);
      saved.push(path);
      return path;
    },
  });
  const pdf = join(dir, 'aspirin.pdf');
  const r = await call('render_structure', { structure: 'CC(=O)Oc1ccccc1C(=O)O', save_to: pdf });
  assert.equal(JSON.parse(textOf(r)).saved, pdf);
  assert.equal(readFileSync(pdf).subarray(0, 5).toString(), '%PDF-');
  assert.equal((await call('render_structure', { structure: 'CCO', save_to: pdf })).isError, true);
  assert.equal((await call('render_structure', { structure: 'CCO', save_to: pdf, overwrite: true })).isError, undefined);
  assert.equal((await call('render_structure', { structure: 'CCO', save_to: join(dir, 'x.gif') })).isError, true);
  assert.deepEqual(saved, [pdf, pdf]);
});

test('name, analyze, convert, compare and link', async () => {
  const { call } = await connect();
  assert.equal(JSON.parse(textOf(await call('name_structure', { structure: 'C[C@H](N)C(=O)O' }))).name, 'L-alanine');
  const a = JSON.parse(textOf(await call('analyze_structure', { structure: 'CC(=O)[O-].[Na+]' })));
  assert.equal(a.name, 'sodium acetate');
  assert.equal(a.structures.length, 2);
  assert.match(a.link, /^https:\/\/hexsketch\.com\/#smiles=/);
  assert.match(textOf(await call('convert_structure', { structure: 'CCO', to: 'mol' })), /V2000/);
  assert.equal(JSON.parse(textOf(await call('compare_structures', { a: 'C[C@H](N)C(=O)O', b: 'C[C@@H](N)C(=O)O' }))).same, false);
  assert.equal(textOf(await call('structure_link', { structure: 'CC#N' })), 'https://hexsketch.com/#smiles=CC%23N');
});

test('a drawn reaction pasted as a link keeps its reagents, for a chat with no editor to read', async () => {
  // As a chemist hands a drawing to Claude Code or Codex: a link to what they drew, reagents on the arrow.
  const drawn = await link(await scheme({ stages: ['O=C1CCCCC1Cl', 'COC(=O)C1CCCC1'], arrows: [{ reagents: 'NaOMe, MeOH', conditions: '0 °C' }] }));
  const { call } = await connect({}, 'claude-code');
  for (const tool of ['analyze_structure', 'name_structure']) {
    const r = JSON.parse(textOf(await call(tool, { structure: drawn })));
    assert.ok(r.text?.some((l: string) => /above the arrow: NaOMe, MeOH/.test(l) && /below it: 0 °C/.test(l)), `${tool} should carry the arrow's reagents and conditions, got ${JSON.stringify(r.text)}`);
  }
  // A structure with nothing drawn around it is answered exactly as before.
  assert.equal(JSON.parse(textOf(await call('analyze_structure', { structure: 'O=C1CCCCC1Cl' }))).text, undefined);
});

test('bad structures come back as tool errors the model can read', async () => {
  const { call } = await connect();
  const named = await call('name_structure', { structure: 'aspirin' });
  assert.equal(named.isError, true);
  assert.match(textOf(named), /looks like a name/);
  const v = JSON.parse(textOf(await call('validate_structure', { structure: 'C(C)(C)(C)(C)C' })));
  assert.equal(v.ok, false);
  assert.match(v.issues[0].message, /valence 5/);
  const unreadable = JSON.parse(textOf(await call('validate_structure', { structure: 'C1CC' })));
  assert.deepEqual([unreadable.ok, unreadable.link], [false, undefined]);
});

test('hexsketch mcp serves over stdio', async () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--experimental-strip-types', '--no-warnings', cli, 'mcp'] }));
  try {
    assert.equal(client.getServerVersion()?.name, 'hexsketch');
    const r = (await client.callTool({ name: 'name_structure', arguments: { structure: 'c1ccccc1O' } })) as CallToolResult;
    assert.equal(JSON.parse(textOf(r)).name, 'phenol');
  } finally {
    await client.close();
  }
});

test('open_sketcher appears with the editor, linked to its ui:// resource', async () => {
  const { client } = await connect();
  assert.equal((await client.listTools()).tools.some((t) => t.name === 'open_sketcher'), false);

  const html = '<!doctype html><title>editor</title>';
  const app = await connect({ sketcherHtml: async () => html });
  const tool = (await app.client.listTools()).tools.find((t) => t.name === 'open_sketcher')!;
  assert.equal((tool._meta as { ui: { resourceUri: string } }).ui.resourceUri, SKETCHER_URI);
  assert.equal((tool._meta as Record<string, string>)['ui/resourceUri'], SKETCHER_URI);
  const resource = (await app.client.readResource({ uri: SKETCHER_URI })).contents[0] as { mimeType: string; text: string };
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app');
  assert.equal(resource.text, html);
  assert.match(app.client.getInstructions() ?? '', /open_sketcher/);
});

test('open_sketcher answers with the structure and a link, for chats that cannot show the editor', async () => {
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const result = await call('open_sketcher', { structure: 'CC(=O)Nc1ccc(O)cc1' });
  // The editor can also load the structure from the result, for chats that send only that.
  assert.equal((result.structuredContent as { structure: string }).structure, 'CC(=O)Nc1ccc(O)cc1');
  const r = JSON.parse(textOf(result));
  assert.equal(r.opened, 'N-(4-hydroxyphenyl)acetamide');
  assert.match(r.link, /^https:\/\/hexsketch\.com\/#smiles=/);
  assert.match(textOf(await call('open_sketcher', {})), /empty canvas/);
  assert.equal((await call('open_sketcher', { structure: 'aspirin' })).isError, true);
});

test('the built package serves the real editor', { skip: !existsSync(fileURLToPath(new URL('../dist/sketcher.html', import.meta.url))) && 'run npm run build:pkg first' }, () => {
  const html = readFileSync(fileURLToPath(new URL('../dist/sketcher.html', import.meta.url)), 'utf8');
  assert.match(html, /^<!doctype html>/i);
  // Self-contained: chats load nothing from elsewhere.
  assert.doesNotMatch(html, /<script[^>]*\ssrc=|<link[^>]*stylesheet/);
  // An unfilled Vite placeholder throws as the editor starts (it showed only "HexSketch could not start here").
  assert.doesNotMatch(html, /__VITE_PRELOAD__/);
  assert.match(html, /Business Source License 1\.1/);
  assert.match(html, /@modelcontextprotocol\/ext-apps \d/);
});

test('the AI works in the open editor: show, read, and the editor fetches and reports', async () => {
  const { client, call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(['read_sketcher', 'show_in_sketcher', 'sketch_updates', 'sketch_sync'].every((n) => names.includes(n)));
  const appOnly = (await client.listTools()).tools.filter((t) => (t._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility?.join() === 'app').map((t) => t.name).sort();
  assert.deepEqual(appOnly, ['sketch_sync', 'sketch_updates']);

  assert.equal((await call('show_in_sketcher', { note: 'hi' })).isError, true); // nothing open yet
  const opened = await call('open_sketcher', { structure: 'CC(C)Cc1ccc(cc1)C(C)C(=O)O' });
  const id = (opened.structuredContent as { sketch: string }).sketch;
  // Chats pass the model either the text or the structuredContent: both say to keep working in the editor.
  assert.match((opened.structuredContent as { next: string }).next, /show_in_sketcher.*read_sketcher/s);
  assert.match(textOf(opened), /show_in_sketcher/);
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(JSON.parse(textOf(await call('read_sketcher', {}))).name, '2-(4-isobutylphenyl)propanoic acid');

  const shown = JSON.parse(textOf(await call('show_in_sketcher', { highlight: ['C(=O)O', 'CC(C)C', 'N'], note: 'Yellow: the acid.' })));
  assert.deepEqual(shown.highlights.map((h: { colour: string; places: number }) => [h.colour, h.places]), [['yellow', 1], ['blue', 1], ['orange', 0]]);
  assert.match(shown.warning, /Not found in the drawing: N/);

  const fetch = async (since: number) => (await call('sketch_updates', { sketch: id, since })).structuredContent as { live: boolean; updates: { version: number; note?: string; highlights?: { smiles: string; color: string }[] }[] };
  const first = await fetch(0);
  assert.equal(first.live, true);
  assert.equal(first.updates.length, 1);
  assert.equal(first.updates[0]!.note, 'Yellow: the acid.');
  assert.equal(first.updates[0]!.highlights![0]!.color, '#ffe066');
  assert.deepEqual((await fetch(1)).updates, []);

  // Labels take the colour of the highlight with the same fragment, or the one named; a missing fragment is reported.
  const labelled = JSON.parse(textOf(await call('show_in_sketcher', {
    highlight: ['C(=O)O'],
    labels: [{ at: 'C(=O)O', text: 'pKa ≈ 4.4' }, { at: 'CC(C)C', text: 'lipophilic', colour: 'green' }, { at: 'N', text: 'amine' }],
  })));
  assert.deepEqual(labelled.labels.map((l: { places: number }) => l.places), [1, 1, 0]);
  assert.match(labelled.warning, /Not found in the drawing: N/);
  const pinned = (await fetch(1)).updates[0] as { labels?: { at: string; color?: string }[] };
  assert.deepEqual(pinned.labels!.map((l) => [l.at, l.color]), [['C(=O)O', '#8a6d00'], ['CC(C)C', '#2f7a34'], ['N', undefined]]);

  // The user's drawing, reported by the editor, is what read_sketcher sees.
  const { convert } = await import('@hexsketch/agent');
  await call('sketch_sync', { sketch: id, cdxml: await convert('CC(C)Cc1ccc(cc1)C(C)C(=O)OC', 'cdxml') });
  assert.equal(JSON.parse(textOf(await call('read_sketcher', {}))).name, 'methyl 2-(4-isobutylphenyl)propanoate');

  // A new structure from the AI replaces the drawing; a newer editor makes this one stale.
  await call('show_in_sketcher', { structure: 'c1ccccc1O' });
  assert.equal((await fetch(2)).updates[0]!.version, 3);
  assert.equal(JSON.parse(textOf(await call('read_sketcher', {}))).name, 'phenol');
  // Another editor: the model's calls without an id now mean it, and the first stays reachable by its id.
  await call('open_sketcher', {});
  assert.equal((await fetch(0)).live, true);
  assert.equal(JSON.parse(textOf(await call('read_sketcher', {}))).empty, true);
  assert.equal(JSON.parse(textOf(await call('read_sketcher', { sketch: id }))).name, 'phenol');
});

test('the AI and the editor may reach HexSketch through different connections', async () => {
  // Claude Desktop can route the editor's calls through another connection (or process) than the model's.
  const { createSketchStore } = await import('../src/sketches.ts');
  const { mkdtempSync } = await import('node:fs');
  const shared = createSketchStore(mkdtempSync(join(tmpdir(), 'hexsketch-sketches-')));
  const html = async () => '<!doctype html>';
  const model = await connect({ sketcherHtml: html, sketches: shared });
  const editor = await connect({ sketcherHtml: html, sketches: createSketchStore(shared.dir) }); // another process, same folder
  const id = ((await model.call('open_sketcher', { structure: 'CC(C)Cc1ccc(cc1)C(C)C(=O)O' })).structuredContent as { sketch: string }).sketch;
  await model.call('show_in_sketcher', { sketch: id, highlight: ['C(=O)O'], note: 'Yellow: the acid.' });
  const got = (await editor.call('sketch_updates', { sketch: id, since: 0 })).structuredContent as { live: boolean; updates: { note?: string }[] };
  assert.equal(got.live, true);
  assert.equal(got.updates[0]?.note, 'Yellow: the acid.');
  // And the editor's report of the drawing reaches the model's read_sketcher.
  const { convert } = await import('@hexsketch/agent');
  await editor.call('sketch_sync', { sketch: id, cdxml: await convert('c1ccccc1O', 'cdxml') });
  assert.equal(JSON.parse(textOf(await model.call('read_sketcher', { sketch: id }))).name, 'phenol');
  // Without an id, the model works on the editor opened last.
  assert.equal(JSON.parse(textOf(await model.call('read_sketcher', {}))).name, 'phenol');
  assert.equal(((await editor.call('sketch_updates', { sketch: 'no-such-sketch', since: 0 })).structuredContent as { live: boolean }).live, false);
});

test('while an editor is on screen, every tool result points the model to it', async () => {
  const { createSketchStore } = await import('../src/sketches.ts');
  const { mkdtempSync } = await import('node:fs');
  const shared = createSketchStore(mkdtempSync(join(tmpdir(), 'hexsketch-sketches-')));
  const html = async () => '<!doctype html>';
  const model = await connect({ sketcherHtml: html, sketches: shared });
  const editor = await connect({ sketcherHtml: html, sketches: createSketchStore(shared.dir) });
  const reminds = (r: CallToolResult) => r.content.some((c) => c.type === 'text' && /HexSketch editor is open in this chat/.test(c.text));
  const id = ((await model.call('open_sketcher', { structure: 'CCO' })).structuredContent as { sketch: string }).sketch;
  assert.equal(reminds(await model.call('analyze_structure', { structure: 'CCO' })), false); // opened, but not (yet) on screen
  await editor.call('sketch_updates', { sketch: id, since: 0 }); // the editor polls: it is on screen
  for (const [name, args] of [['analyze_structure', { structure: 'CCO' }], ['render_structure', { structure: 'CCO' }], ['structure_link', { structure: 'CCO' }]] as const) {
    const r = await model.call(name, args);
    assert.ok(reminds(r), name);
    assert.match(r.content.map((c) => (c.type === 'text' ? c.text : '')).join(' '), new RegExp(id));
  }
  assert.equal(reminds(await model.call('name_structure', { structure: 'C1CC' })), false); // errors stay plain
  assert.match(JSON.parse(textOf(await model.call('show_in_sketcher', { note: 'hi' }))).next, /chat reply/);
  assert.match(JSON.parse(textOf(await model.call('read_sketcher', {}))).next, /show_in_sketcher/);
  // An editor another server opened (another chat or app) is not this model's.
  const other = await connect({ sketcherHtml: html, sketches: createSketchStore(shared.dir) });
  assert.equal(reminds(await other.call('analyze_structure', { structure: 'CCO' })), false);
  // Without an editor, results are as before.
  const plain = await connect();
  assert.equal(reminds(await plain.call('analyze_structure', { structure: 'CCO' })), false);
});

test('reactions are drawn as schemes: arrows with reagents above and conditions below', async () => {
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const reaction = { stages: ['CC(C)Cc1ccc(cc1)C(C)C(=O)O.CO', 'CC(C)Cc1ccc(cc1)C(C)C(=O)OC.O'], arrows: [{ reagents: 'H2SO4 (cat.)', conditions: 'reflux, 4 h' }] };
  const drawn = await call('render_structure', { reaction, format: 'svg' });
  assert.match(textOf(drawn), />SO<\/text>.*>reflux, 4 h</);
  assert.equal((await call('render_structure', { structure: 'CCO', reaction })).isError, true);
  const id = ((await call('open_sketcher', { structure: 'CC(C)Cc1ccc(cc1)C(C)C(=O)O' })).structuredContent as { sketch: string }).sketch;
  await call('show_in_sketcher', { reaction, note: 'Fischer esterification' });
  const { updates } = (await call('sketch_updates', { sketch: id, since: 0 })).structuredContent as { updates: { structure?: string }[] };
  const { readStructure } = await import('@hexsketch/agent');
  const got = await readStructure(updates[0]!.structure!);
  assert.equal(got.objects.filter((o) => o.kind === 'arrow').length, 1);
  assert.deepEqual(got.objects.filter((o) => o.kind === 'text').map((o) => o.text), ['+', 'H2SO4 (cat.)', 'reflux, 4 h', '+']);
  assert.ok(JSON.parse(textOf(await call('read_sketcher', {}))).structures.some((x: { name: string }) => x.name === 'methyl 2-(4-isobutylphenyl)propanoate'));
});

test('a mechanism step: curly arrows reach the editor with the structure, and images', async () => {
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const step = { structure: '[OH-:1].[CH3:2][Br:3]', arrows: [{ from: [1], to: [1, 2] }, { from: [2, 3], to: [3], colour: 'blue' }] };
  const id = ((await call('open_sketcher', {})).structuredContent as { sketch: string }).sketch;
  assert.equal((await call('show_in_sketcher', step)).isError, undefined);
  const { updates } = (await call('sketch_updates', { sketch: id, since: 0 })).structuredContent as { updates: { structure?: string }[] };
  const { readStructure } = await import('@hexsketch/agent');
  const got = await readStructure(updates[0]!.structure!);
  const curly = got.objects.filter((o) => o.kind === 'arrow' && o.curve?.length);
  assert.equal(curly.length, 2);
  assert.equal((curly[1] as { color: string | null }).color, '#1b6aa5');
  // Arrows need the mapped structure in the same call; a wrong atom is named.
  assert.match(textOf(await call('show_in_sketcher', { arrows: step.arrows })), /same call/);
  assert.match(textOf(await call('show_in_sketcher', { structure: 'CBr', arrows: [{ from: [1], to: [2] }] })), /atom-map numbers/);
  assert.match(textOf(await call('render_structure', { structure: step.structure, arrows: [{ from: [1], to: [7] }], format: 'svg' })), /no atom has map number 7/);
  assert.match(textOf(await call('render_structure', { ...step, format: 'svg' })), /<svg/);
});

test('a mechanism in one call: every step on one page, checked before any is shown', async () => {
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const id = ((await call('open_sketcher', {})).structuredContent as { sketch: string }).sketch;
  const steps = [
    { structure: '[OH-:1].C[C:2](=[O:3])[O:4]C', arrows: [{ from: [1], to: [1, 2] }, { from: [2, 3], to: [3] }], note: 'Addition' },
    { structure: 'C[C:2]([OH:1])([O-:3])[O:4]C', arrows: [{ from: [3], to: [3, 2] }, { from: [2, 4], to: [4] }], note: 'Elimination' },
    { structure: 'C[C:2](=[O:3])[O-:1].[H][O:4]C', note: 'Products' },
  ];
  // A mistake in any step shows nothing, and says which step.
  const bad = await call('show_in_sketcher', { steps: [steps[0], { ...steps[1], arrows: [{ from: [9], to: [2] }] }] });
  assert.match(textOf(bad), /Step 2: .*no atom has map number 9/);
  assert.equal(((await call('sketch_updates', { sketch: id, since: 0 })).structuredContent as { updates: unknown[] }).updates.length, 0);
  assert.match(textOf(await call('show_in_sketcher', { steps, note: 'x' })), /not both/);

  const shown = JSON.parse(textOf(await call('show_in_sketcher', { steps })));
  assert.equal(shown.steps.length, 3);
  assert.match(shown.next, /one page/);
  // One drawing, one note: no Back and Next.
  const { updates } = (await call('sketch_updates', { sketch: id, since: 0 })).structuredContent as { updates: { step?: unknown; note?: string; structure?: string }[] };
  assert.equal(updates.length, 1);
  assert.equal(updates[0]!.step, undefined);
  assert.equal(updates[0]!.note, '1. Addition\n2. Elimination\n3. Products');
  const { readStructure } = await import('@hexsketch/agent');
  const page = await readStructure(updates[0]!.structure!);
  // Every species of every step, a reaction arrow between steps, the curly arrows, and each step's name.
  assert.equal(page.mol.fragments().length, 2 + 1 + 2);
  const arrows = page.objects.filter((o) => o.kind === 'arrow') as { curve?: unknown }[];
  assert.equal(arrows.filter((a) => !a.curve).length, 2);
  assert.equal(arrows.filter((a) => a.curve).length, 4);
  const texts = page.objects.filter((o) => o.kind === 'text').map((o) => (o as { text: string }).text);
  assert.deepEqual(texts, ['Addition', 'Elimination', 'Products']);
  // Left to right: each step starts right of the one before.
  const xs = page.mol.fragments().map((f) => Math.min(...f.map((a) => page.mol.atom(a).x)));
  assert.ok(xs[2]! > Math.max(xs[0]!, xs[1]!) && xs[3]! > xs[2]!);

  // Steps that highlight (a before-and-after) are still shown one at a time.
  const id2 = ((await call('open_sketcher', {})).structuredContent as { sketch: string }).sketch;
  await call('show_in_sketcher', { sketch: id2, steps: [{ structure: 'CCO', highlight: ['O'] }, { structure: 'CC=O', highlight: ['C=O'] }] });
  const two = ((await call('sketch_updates', { sketch: id2, since: 0 })).structuredContent as { updates: { step?: { index: number } }[] }).updates;
  assert.deepEqual(two.map((u) => u.step?.index), [0, 1]);
});

test('render_structure draws a mechanism on one page, and moves it onto the page for its link', async () => {
  const { call } = await connect({});
  const steps = [
    { structure: '[OH-:1].[CH3:2][Br:3]', arrows: [{ from: [1], to: [1, 2] }, { from: [2, 3], to: [3] }], note: 'SN2' },
    { structure: '[OH:1][CH3:2].[Br-:3]', note: 'Products' },
  ];
  const r = await call('render_structure', { steps, format: 'cdxml' });
  assert.equal(r.isError, undefined, textOf(r));
  const info = JSON.parse(textOf(r, 1));
  assert.equal(info.steps.length, 2);
  const { readStructure } = await import('@hexsketch/agent');
  const { depict } = await import('@hexsketch/render');
  for (const drawing of [textOf(r, 0), info.link as string]) {
    const s = await readStructure(drawing);
    const b = depict(s.mol, s.style, s.objects).bounds;
    assert.ok(b.x0 >= 0 && b.y0 >= 0, `on the page: ${JSON.stringify(b)}`);
  }
  assert.match(textOf(await call('render_structure', { steps: [{ ...steps[0], arrows: [{ from: 1, to: [1, 2] }] }, steps[1]] })), /Step 1: each arrow is/);
  assert.match(textOf(await call('render_structure', { steps, structure: 'C' })), /not both/);
});

test('a catalytic cycle (issue #46): the steps round a circle, the last arrow back to the first', async () => {
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const steps = [
    { structure: '[Pd].Brc1ccccc1', note: 'Oxidative addition' },
    { structure: 'Br[Pd]c1ccccc1.OB(O)c1ccc(C)cc1', note: 'Transmetalation' },
    { structure: 'Cc1ccc(cc1)[Pd]c1ccccc1', note: 'Reductive elimination' },
  ];
  const r = await call('render_structure', { steps, cycle: true, format: 'cdxml' });
  assert.equal(r.isError, undefined, textOf(r));
  const info = JSON.parse(textOf(r, 1));
  // Substrates join and products leave round a cycle: no complaint about atoms not balancing.
  assert.equal(info.balance, undefined);
  const { readStructure } = await import('@hexsketch/agent');
  const s = await readStructure(textOf(r, 0));
  // One curved arrow per step, the last back to the first, and each step's name beside its arrow.
  assert.equal(s.objects.filter((o) => o.kind === 'arrow' && o.arc).length, 3);
  assert.equal(s.objects.filter((o) => o.kind === 'arrow' && !o.arc && !o.curve).length, 0);
  assert.deepEqual(s.objects.filter((o) => o.kind === 'text').map((o) => (o as { text: string }).text.replace(/\n/g, ' ')).sort(), ['Oxidative addition', 'Reductive elimination', 'Transmetalation']);
  // The species go round: the first at the top, the next to the right of it, below.
  const centres = s.mol.fragments().map((ids) => ({ x: ids.reduce((t, i) => t + s.mol.atom(i).x, 0) / ids.length, y: ids.reduce((t, i) => t + s.mol.atom(i).y, 0) / ids.length }));
  assert.ok(centres.length >= 3);
  // In the editor too, and only with steps.
  const opened = await call('open_sketcher', { steps, cycle: true });
  assert.equal(opened.isError, undefined, textOf(opened));
  assert.match(textOf(opened), /catalytic cycle/);
  assert.match(textOf(await call('render_structure', { structure: 'C', cycle: true })), /give steps as well/);
});

test('retrosynthesis and balance: disconnections drawn, a step from nowhere reported', async () => {
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const svg = await call('render_structure', { structure: 'c1ccccc1[C:1](=O)[NH:2]C', disconnect: [[1, 2]], format: 'svg' });
  assert.equal(svg.isError, undefined);
  const forgot = JSON.parse(textOf(await call('render_structure', { reaction: { stages: ['CC(=O)O.OC', 'CC(=O)OC'] }, format: 'svg' }), 1));
  assert.match(forgot.balance[0].unbalanced, /H2O on the left/);
  const id = ((await call('open_sketcher', {})).structuredContent as { sketch: string }).sketch;
  // A label starting at a mapped atom goes on that atom, not on a look-alike (here, the other amide).
  const T = 'CC(=O)Nc1ccc(cc1)[C:1](=O)[NH:2]C1CCCCC1';
  await call('show_in_sketcher', { structure: T, disconnect: [[1, 2]], labels: [{ at: '[C:1](=O)N', text: 'amide C–N' }] });
  const label = ((await call('sketch_updates', { sketch: id, since: 0 })).structuredContent as { updates: { labels?: { occurrence?: number }[] }[] }).updates[0]!.labels![0]!;
  const { labelPlaces, readStructure } = await import('@hexsketch/agent');
  const { smilesAtomMaps } = await import('@hexsketch/core');
  const t = await readStructure(T);
  assert.equal(labelPlaces(t.mol, '[C:1](=O)N')[label.occurrence! - 1]!.id, smilesAtomMaps(t.mol).get(1));
  // A mechanism whose last step drops the bromide: reported, still shown.
  const shown = JSON.parse(textOf(await call('show_in_sketcher', { steps: [
    { structure: '[OH-:1].[CH3:2][Br:3]', arrows: [{ from: [1], to: [1, 2] }, { from: [2, 3], to: [3] }] },
    { structure: '[OH:1][CH3:2]' },
  ] })));
  assert.equal(shown.shown, true);
  assert.match(shown.balance[0], /Step 1 → 2: Br on the left is not on the right; the charge changes by \+1/);
});

test('the editor waits for the next update: it arrives as soon as the AI shows it', async () => {
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const id = ((await call('open_sketcher', { structure: 'CCO' })).structuredContent as { sketch: string }).sketch;
  const t0 = Date.now();
  const waiting = call('sketch_updates', { sketch: id, since: 0, wait: 5000 });
  setTimeout(() => void call('show_in_sketcher', { note: 'now' }), 300);
  const got = (await waiting).structuredContent as { updates: { note?: string }[]; waits?: boolean };
  const took = Date.now() - t0;
  assert.equal(got.waits, true);
  assert.equal(got.updates[0]?.note, 'now');
  assert.ok(took < 1500, `took ${took} ms`);
  // Nothing new: it waits out its time, then answers with nothing.
  const t1 = Date.now();
  const idle = (await call('sketch_updates', { sketch: id, since: 1, wait: 600 })).structuredContent as { updates: unknown[] };
  assert.equal(idle.updates.length, 0);
  assert.ok(Date.now() - t1 >= 550);
});

test('one round: open_sketcher takes what show_in_sketcher would, and results say what was drawn', async () => {
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const opened = await call('open_sketcher', { structure: 'CC(C)Cc1ccc(cc1)C(C)C(=O)O', highlight: ['C(=O)O'], labels: [{ at: 'OC(=O)', text: 'pKa ≈ 4.4' }], note: '**Yellow**: the acid' });
  const info = JSON.parse(textOf(opened));
  assert.match(info.drawn.name, /propanoic acid$/);
  assert.equal(info.drawn.formula, 'C13H18O2');
  assert.equal(info.highlights[0].places, 1);
  const id = (opened.structuredContent as { sketch: string }).sketch;
  const { updates } = (await call('sketch_updates', { sketch: id, since: 0 })).structuredContent as { updates: { highlights?: unknown[]; labels?: unknown[]; note?: string }[] };
  assert.equal(updates.length, 1);
  assert.equal(updates[0]!.note, '**Yellow**: the acid');
  // Steps open straight away too, and a drawn structure with a problem says so.
  const steps = JSON.parse(textOf(await call('open_sketcher', { steps: [{ structure: 'CCO', note: 'a' }, { structure: 'CC=O', note: 'b' }] })));
  assert.equal(steps.steps.length, 2);
  assert.equal(steps.steps[1].drawn.formula, 'C2H4O');
  const shown = JSON.parse(textOf(await call('show_in_sketcher', { structure: 'C(C)(C)(C)(C)C' })));
  assert.ok(shown.drawn.issues?.length);
});

test('every tool input is spelt out in full: no $ref, which directory clients cannot read', async () => {
  const { client } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const tools = (await client.listTools()).tools;
  assert.ok(tools.length >= 12);
  for (const t of tools) {
    assert.doesNotMatch(JSON.stringify(t.inputSchema), /"\$ref"/, `${t.name} has a $ref in its input schema`);
    // Every parameter has a type (or a choice of values).
    for (const [k, v] of Object.entries((t.inputSchema as { properties?: Record<string, { type?: unknown; enum?: unknown; anyOf?: unknown }> }).properties ?? {})) {
      assert.ok(v.type || v.enum || v.anyOf, `${t.name}.${k} has no type`);
    }
  }
});

test('a chat beside the editor (hexsketch.com) offers the same tools as the MCP server', async () => {
  const { client } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const mcp = new Map((await client.listTools()).tools.map((t) => [t.name, t]));
  for (const tool of pageTools().filter((t) => !PAGE_ONLY_TOOLS.includes(t.name))) {
    const there = mcp.get(tool.name);
    assert.ok(there, tool.name);
    // The same inputs, as JSON Schema, but for the sketch id: the page has one editor.
    const { $schema: _, ...schema } = there.inputSchema as Record<string, unknown> & { properties?: Record<string, unknown>; required?: string[] };
    const props = { ...(schema.properties as Record<string, unknown> | undefined) };
    delete props.sketch;
    assert.deepEqual(tool.parameters, { ...schema, properties: props }, tool.name);
    // The same description, but show_in_sketcher's editor is beside the chat rather than opened by open_sketcher.
    if (tool.name === 'show_in_sketcher') assert.equal(tool.description, there.description!.replace('that is already open (after open_sketcher)', 'beside the chat'));
    else assert.equal(tool.description, there.description, tool.name);
  }
  // Nothing about opening an editor or rendering pictures: the editor is on the page.
  assert.doesNotMatch(PAGE_INSTRUCTIONS, /open_sketcher|render_structure/);
  assert.ok(!pageTools().some((t) => /open_sketcher|render_structure/.test(t.description)));
});

test('find_structure reads PubChem\'s answer, old and new, and says when a name is unknown', async () => {
  const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  const seen: string[] = [];
  const pubchem = (async (url: string) => { seen.push(url); return new Response(JSON.stringify({ PropertyTable: { Properties: [{ CID: 2244, SMILES: 'CC(=O)OC1=CC=CC=C1C(=O)O', MolecularFormula: 'C9H8O4', IUPACName: '2-acetyloxybenzoic acid', Title: 'Aspirin' }] } })); }) as unknown as typeof fetch;
  const found = await findStructure(' aspirin ', pubchem);
  assert.deepEqual(found, { query: 'aspirin', name: 'Aspirin', smiles: 'CC(=O)OC1=CC=CC=C1C(=O)O', formula: 'C9H8O4', iupac: '2-acetyloxybenzoic acid', pubchem: 'https://pubchem.ncbi.nlm.nih.gov/compound/2244' });
  assert.match(seen[0]!, /\/compound\/name\/aspirin\/property\/IsomericSMILES,MolecularFormula,IUPACName,Title\/JSON$/);
  // Before PubChem renamed it, the SMILES came back under the name asked for.
  assert.equal((await findStructure('x', answer(200, { PropertyTable: { Properties: [{ CID: 1, IsomericSMILES: 'CCO', MolecularFormula: 'C2H6O' }] } }))).smiles, 'CCO');
  await assert.rejects(findStructure('nonsense', answer(404, { Fault: { Code: 'PUGREST.NotFound' } })), /PubChem has no compound called "nonsense"/);
  await assert.rejects(findStructure('x', answer(503, {})), /PubChem did not answer \(503\)/);
});

test('a mapped reaction reaches the editor: each stage keeps its own map numbers', async () => {
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const id = ((await call('open_sketcher', {})).structuredContent as { sketch: string }).sketch;
  // A mapped reaction repeats its numbers from stage to stage. Read as one SMILES they looked like
  // duplicates and the call was refused; the stages are read one by one, so it draws.
  const shown = JSON.parse(textOf(await call('show_in_sketcher', {
    sketch: id,
    reaction: { stages: ['CC(C)(C)OC(=[O:2])N1CCc2ccccc12.[H+:1]', 'CC(C)(C)OC(=[OH+:2])N1CCc2ccccc12'], arrows: [{ reagents: 'TFA' }] },
  })));
  // All three species are drawn, the protonated one with the charge its map number carried.
  assert.deepEqual(shown.drawn.structures.map((x: { formula: string }) => x.formula), ['C13H17NO2', 'H+', 'C13H18NO2+']);
  assert.equal(shown.drawn.structures[0].name, 'tert-butyl indoline-1-carboxylate');
  const { updates } = (await call('sketch_updates', { sketch: id, since: 0 })).structuredContent as { updates: { structure?: string }[] };
  const { readStructure } = await import('@hexsketch/agent');
  const page = await readStructure(updates.at(-1)!.structure!);
  assert.equal(page.mol.fragments().length, 3);

  // A step written as the species and what they become -- the commonest way the editor was got
  // wrong -- is read as the reaction it describes, and now draws rather than failing.
  const id2 = ((await call('open_sketcher', {})).structuredContent as { sketch: string }).sketch;
  const both = await call('show_in_sketcher', { sketch: id2, steps: [
    { structure: '[OH-:1].[CH3:2][Br:3].[CH3:2][OH:1].[Br-:3]', note: 'Substitution' },
    { structure: '[CH3:2][OH:1].[Br-:3]', note: 'Products' },
  ] });
  assert.equal(both.isError, undefined);
  assert.match(textOf(both), /"steps"/);

  // A number repeated inside one species is still a mistake, and still says which step.
  const bad = await call('show_in_sketcher', { steps: [{ structure: '[CH3:1][CH2:1]O' }, { structure: 'CCO' }] });
  assert.match(textOf(bad), /Step 1: .*map number 1/);
});

test('a protecting group holding a mapped atom is drawn out, in whichever stage it is', async () => {
  const { abbreviateGroups, scheme } = await import('@hexsketch/agent');
  const { smilesAtomMaps, smilesMappedAtoms } = await import('@hexsketch/core');
  // The same number in both stages, each on an atom inside a Boc. Flattened, only the first
  // stage's atom was known and the second stage's Boc was abbreviated over a mapped atom.
  const s = await scheme({ stages: ['[CH3:1]C(C)(C)OC(=O)N1CCCC1', 'C[C:1](C)(C)OC(=O)N1CCCCC1'] });
  assert.equal(smilesAtomMaps(s.mol).size, 1);
  assert.equal(smilesMappedAtoms(s.mol).size, 2);
  assert.equal(abbreviateGroups(s.mol), 0);
  assert.deepEqual([...s.mol.atoms()].filter((a) => a.label).map((a) => a.label), []);
  // With nothing mapped the same Boc is abbreviated, so it is the map numbers holding it open.
  const plain = await scheme({ stages: ['CC(C)(C)OC(=O)N1CCCC1', 'CC(C)(C)OC(=O)N1CCCCC1'] });
  assert.equal(abbreviateGroups(plain.mol), 2);
});

test('a mechanism step holding both halves is read as the two moments it describes', async () => {
  const { splitMechanismSteps } = await import('../src/toolkit.ts');
  const before = '[OH-:1].[CH3:2][Br:3]', after = '[CH3:2][OH:1].[Br-:3]';
  const arrows = [{ from: [1], to: [1, 2] }];

  // Both halves in one step: the arrows stay with the species they act on, and the outcome
  // becomes a step of its own -- except that here the writer's next step already draws it.
  const together = splitMechanismSteps([{ structure: `${before}.${after}`, arrows, note: 'Attack' }, { structure: after, note: 'Products' }]);
  assert.deepEqual(together.map((x) => x.structure), [before, after]);
  assert.deepEqual(together.map((x) => x.note), ['Attack', 'Products']);

  // With nothing after it, the outcome is added, with no arrows and no note of its own.
  const alone = splitMechanismSteps([{ structure: `${before}.${after}`, arrows, note: 'Attack' }, { structure: 'CCO', arrows, note: 'Else' }]);
  assert.deepEqual(alone.map((x) => x.structure), [before, after, 'CCO']);
  assert.deepEqual(alone.map((x) => x.note), ['Attack', undefined, 'Else']);
  assert.equal(alone[1]!.arrows, undefined);

  // Steps already written one moment each are left exactly as they are, and so are steps
  // without curly arrows, which become the reaction they describe further down instead.
  const fine = [{ structure: before, arrows, note: 'a' }, { structure: after, note: 'b' }];
  assert.deepEqual(splitMechanismSteps(fine), fine);
  const noArrows = [{ structure: `${before}.${after}`, note: 'a' }, { structure: after, note: 'b' }];
  assert.deepEqual(splitMechanismSteps(noArrows), noArrows);

  // End to end: the call used to come back telling the model to write what it had just written.
  const { call } = await connect({ sketcherHtml: async () => '<!doctype html>' });
  const id = ((await call('open_sketcher', {})).structuredContent as { sketch: string }).sketch;
  const shown = await call('show_in_sketcher', { sketch: id, steps: [
    { structure: `${before}.${after}`, arrows, note: 'Attack' },
    { structure: after, arrows: [{ from: [1], to: [1] }], note: 'Products' },
  ] });
  assert.equal(shown.isError, undefined);
  assert.match(textOf(shown), /"steps"/);
  const { readStructure } = await import('@hexsketch/agent');
  const { updates } = (await call('sketch_updates', { sketch: id, since: 0 })).structuredContent as { updates: { structure?: string; note?: string }[] };
  const page = await readStructure(updates.at(-1)!.structure!);
  // Two moments, two species each, with one reaction arrow between them -- the outcome once only.
  assert.equal(page.mol.fragments().length, 4);
  assert.equal(page.objects.filter((o) => o.kind === 'arrow' && !(o as { curve?: unknown }).curve).length, 1);
  assert.equal(updates.at(-1)!.note, '1. Attack\n2. Products');

  // A number repeated inside one species is a different mistake, and is still refused.
  assert.match(textOf(await call('show_in_sketcher', { steps: [
    { structure: '[CH3:1][CH2:1]O', arrows, note: 'a' }, { structure: 'CCO', note: 'b' },
  ] })), /Step 1: atom map number 1 appears twice/);
});

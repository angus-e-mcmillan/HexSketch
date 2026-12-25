import {
  aiSummary, perceiveStereoFromGeometry, foldHydrogens, altTextFor, assignWedges, parseFormula, cloneObjects, objectPoints, layoutPeptides, recognisePeptide, recogniseOligo, computeMass, decodePayload, elementalAnalysis, isotopePattern, layout2D, makeArcArrow, makeArrow, makeCaption, parseSmiles, pngWithPayload,
  readCdxmlDocument, readCdxmlStyle, readMolfile, readStructureLink, sameStereoisomer, sameStructure, smilesLink,
  perceiveRings, repairSmiles, setSmilesAtomMapScopes, smilesAtomMaps, structureLink, substructureMappings, writeCdxml, writeMolfile, writeSmiles, type AtomId, ACS_1996_STYLE, DEFAULT_STYLE, HEXSKETCH_URL, Molecule,
  PAYLOAD_MARKERS, type DocObject, type DrawingStyle, type ObjectGroup,
  hazardLine, screenHazards, type Hazard,
} from '@hexsketch/core';
import { depict, toPdf, toSvg } from '@hexsketch/render';
import { Editor, EditorDocument } from '@hexsketch/editor';
import { nameMolecule } from '@hexsketch/naming';
import '@hexsketch/naming/rings';

export { HAZARD_DISCLAIMER, alarming, hazardLine, hazardsOf, reagentHazards, screenHazards, type Hazard, type HazardKind, type HazardLevel } from '@hexsketch/core';

import { abbreviateGroups } from './abbreviate.ts';
export { abbreviateGroups, PROTECTING_GROUPS } from './abbreviate.ts';
export { highlighted, highlightPlaces, labelPlaces, placeLabels, type AtomLabel, type Highlight, type PlacedLabels } from './labels.ts';
export { alignByMaps, arrangeForArrows, electronArrows, type ElectronArrow } from './arrows.ts';
import { alignByMaps, arrangeForArrows, electronArrows, type ElectronArrow } from './arrows.ts';
export { describeImbalance, disconnectionMarks, imbalance, type Imbalance } from './retro.ts';
import { describeImbalance, imbalance } from './retro.ts';

/**
 * HexSketch for AI agents and scripts: read a structure from SMILES, a
 * molfile, CDXML, a HexSketch link or picture payload; render it; name it;
 * analyse it; convert it; check it. No DOM and no network, so it runs in
 * Node, Workers and browsers alike. Every function takes the input as text
 * (or a Structure already read) and works out its format.
 */

export type InputFormat = 'smiles' | 'mol' | 'cdxml' | 'link' | 'payload';
export type StyleName = 'hexsketch' | 'acs';

export interface Structure {
  mol: Molecule;
  objects: DocObject[];
  groups: ObjectGroup[];
  style: DrawingStyle;
  format: InputFormat;
  /** The SMILES as given, for SMILES input. */
  smiles?: string;
  /**
   * What had to be assumed to read a SMILES that did not parse as written: "read a formula as a
   * structure", and so on (repair.ts). Present only where a repair was made, and reported to the
   * caller, so that nothing is quietly changed underneath them.
   */
  assumed?: string[];
}

export interface ReadOptions {
  /** Skip detection. */
  format?: InputFormat;
  /** Drawing style; defaults to the one the input carries (CDXML, links), else HexSketch's. */
  style?: StyleName | DrawingStyle;
  /** Draw a SMILES's protecting groups as their abbreviations (Boc, Fmoc, TBS...), as a chemist would: for drawings, not for files. */
  abbreviate?: boolean;
}

const STYLES: Record<StyleName, Readonly<DrawingStyle>> = { hexsketch: DEFAULT_STYLE, acs: ACS_1996_STYLE };
const styleOf = (s: StyleName | DrawingStyle | undefined): DrawingStyle | null =>
  s === undefined ? null : typeof s === 'string' ? { ...(STYLES[s] ?? DEFAULT_STYLE) } : s;

/** Which format a piece of text is in. */
export function detectFormat(input: string): InputFormat {
  const t = input.trim();
  if (PAYLOAD_MARKERS.some((m) => t.includes(m))) return 'payload';
  if (/^(https?:\/\/[^#\s]*)?#.*\b(smiles|cdxml)=/i.test(t)) return 'link';
  if (t.startsWith('<')) return 'cdxml';
  if (/\n/.test(t) && /V[23]000|M {2}END/.test(t)) return 'mol';
  return 'smiles';
}

const noCoordinates = (mol: Molecule) => [...mol.atoms()].every((a) => a.x === 0 && a.y === 0);

/** Read a structure. Throws an Error whose message says what is wrong with the input. */
export async function readStructure(input: string | Structure, opts: ReadOptions = {}): Promise<Structure> {
  if (typeof input !== 'string') return input;
  const format = opts.format ?? detectFormat(input);
  const chosen = styleOf(opts.style);
  const style = chosen ?? { ...DEFAULT_STYLE };
  const text = input.trim();
  if (!text) throw new Error('No structure given');
  switch (format) {
    case 'smiles': {
      if (/^InChI=/i.test(text)) throw new Error('InChI is not supported: give SMILES, a molfile or CDXML');
      let mol: Molecule;
      let assumed: string[] | undefined;
      let smiles = text;
      try { mol = parseSmiles(text); } catch (err) {
        const why = (err as Error).message;
        // Before giving up: the notation slips models make over and over -- a formula where a
        // structure belongs, a map number or a charge left outside its brackets -- are unambiguous
        // to a chemist, and refusing them teaches the writer nothing. Repair, and say what was
        // assumed. Only a string that has already failed to parse is ever rewritten.
        const fixed = repairSmiles(text);
        if (fixed) {
          mol = parseSmiles(fixed.smiles);
          assumed = fixed.why;
          smiles = fixed.smiles;
        } else {
          // The mistakes agents make most: a name instead of SMILES, and aromatic rings written wrongly.
          if (/\s/.test(text) || /[ad-kmq-z]/.test(text.replace(/\[[^\]]*\]|Cl|Br/g, ''))) throw new Error(`"${text}" looks like a name, not SMILES: HexSketch reads SMILES, molfiles and CDXML, not names`);
          if (/kekulize/.test(why)) throw new Error(`Not a valid SMILES: ${why}. Check the aromatic rings: pyrrole-type N needs [nH], and a ring written in lowercase must be able to take alternating double bonds`);
          throw new Error(`Not a valid SMILES: ${why}`);
        }
      }
      if (!mol.atomCount) throw new Error('The SMILES has no atoms');
      layout2D(mol, style.bondLength);
      layoutPeptides(mol, style.bondLength);
      if (opts.abbreviate) abbreviateGroups(mol);
      return { mol, objects: [], groups: [], style, format, smiles, ...(assumed ? { assumed } : {}) };
    }
    case 'mol': {
      let mol: Molecule;
      // The header is three lines, the first often blank, so trimming would shift it: align on the counts line.
      const lines = input.replace(/\r/g, '').split('\n');
      const counts = lines.findIndex((l) => /V[23]000/.test(l));
      const block = lines.slice(Math.max(0, counts - 3)).join('\n').split('$$$$')[0]!;
      try { mol = readMolfile(block, style.bondLength); } catch (err) { throw new Error(`Not a readable molfile: ${(err as Error).message}`); }
      if (!mol.atomCount) throw new Error('The molfile has no atoms');
      if (noCoordinates(mol)) layout2D(mol, style.bondLength);
      return { mol, objects: [], groups: [], style, format };
    }
    case 'cdxml': {
      let doc;
      try { doc = readCdxmlDocument(text); } catch (err) { throw new Error(`Not readable CDXML: ${(err as Error).message}`); }
      const s = chosen ?? readCdxmlStyle(text);
      if (noCoordinates(doc.mol)) layout2D(doc.mol, s.bondLength);
      return { ...doc, style: s, format };
    }
    case 'payload': {
      const p = await decodePayload(text);
      if (!p) throw new Error('The HexSketch payload is damaged or cut short');
      return { mol: p.mol, objects: p.objects, groups: p.groups, style: chosen ?? p.style, format };
    }
    case 'link': {
      const got = await readStructureLink(text.slice(text.indexOf('#')), style.bondLength);
      if (!got) throw new Error('The link has no structure in it (expected #smiles= or #cdxml=)');
      if (got.kind === 'smiles') return { mol: got.mol, objects: [], groups: [], style, format, smiles: got.smiles };
      return { mol: got.mol, objects: got.objects, groups: got.groups, style: chosen ?? got.style, format };
    }
  }
}

// --------------------------------------------------------------- orientation

/** The atoms `ids` of `mol` as a molecule of their own (ids kept). */
function subMolecule(mol: Molecule, ids: readonly AtomId[]): Molecule {
  const keep = new Set(ids);
  const part = mol.clone();
  for (const a of mol.atoms()) if (!keep.has(a.id)) part.removeAtom(a.id);
  return part;
}

/**
 * Atom mappings a → b of the largest part the two share: `a` trimmed a chain
 * end at a time until it fits in `b`, or `b` trimmed until it fits in `a`,
 * whichever keeps more (a Suzuki product has a ring its bromide lacks, which
 * no trimming of the product's chain ends removes); none under 4 atoms.
 */
export function commonCore(a: Molecule, b: Molecule): Map<AtomId, AtomId>[] {
  if (a.atomCount > 80 || b.atomCount > 80) return [];
  const forward = trimToFit(a, b);
  const back = trimToFit(b, a).map((m) => new Map([...m].map(([y, x]) => [x, y])));
  return (back[0]?.size ?? 0) > (forward[0]?.size ?? 0) ? back : forward;
}

/**
 * Mappings a → b of `a`, trimmed a chain end at a time until it fits in `b`.
 * Several trimmings are followed at once (a beam), so the end that has to go
 * is found even when taking off any single one does not yet make it fit: the
 * nitro group of a nitroarene that became a carbamate, say, not its fluorine.
 * Charges are not compared.
 */
function trimToFit(a: Molecule, b: Molecule, beam = 6): Map<AtomId, AtomId>[] {
  // Charges aside: a nitro group's N+ is where the amine made from it has its N.
  const neutral = a.clone();
  for (const x of neutral.atoms()) x.charge = 0;
  let level: Molecule[] = [neutral];
  while (level.length && level[0]!.atomCount >= 4) {
    for (const pattern of level) {
      const maps = substructureMappings(pattern, b, 24, true);
      if (maps.length) return maps.map((m) => m.map);
    }
    const next = new Map<string, Molecule>();
    for (const pattern of level) {
      for (const x of pattern.atoms()) {
        if (pattern.neighbours(x.id).length > 1) continue;
        const t = pattern.clone(); t.removeAtom(x.id);
        const key = [...t.atoms()].map((y) => y.id).sort((p, q) => p - q).join(',');
        if (!next.has(key)) next.set(key, t);
      }
    }
    // Those whose loss leaves most of the elements `b` has: carbon for carbon, nitrogen for nitrogen.
    const counts = (m: Molecule) => { const c = new Map<string, number>(); for (const y of m.atoms()) c.set(y.element, (c.get(y.element) ?? 0) + 1); return c; };
    const want = counts(b);
    const excess = (m: Molecule) => [...counts(m)].reduce((t, [el, n]) => t + Math.max(0, n - (want.get(el) ?? 0)), 0);
    level = [...next.values()].sort((p, q) => excess(p) - excess(q)).slice(0, beam);
  }
  return [];
}

type Pt2 = { x: number; y: number };
const WEDGE_FLIP: Record<string, string> = { wedgeBegin: 'hashBegin', hashBegin: 'wedgeBegin', wedgeEnd: 'hashEnd', hashEnd: 'wedgeEnd' };

/**
 * Turn, and flip if that fits better, the structure `ids` of `mol` so that
 * the atoms paired with `ref` lie as they do there. Flipping swaps wedges and
 * hashes, so the stereochemistry stays the same.
 */
function alignOnto(mol: Molecule, ids: readonly AtomId[], ref: Molecule, maps: Map<AtomId, AtomId>[], refSize: number): void {
  if (maps[0] && maps[0].size === ids.length && ids.length === refSize) { copyDrawing(mol, ids, ref, maps[0]); return; }
  type Pair = readonly [Pt2, Pt2];
  /** Best rotation of the centred points (2D Procrustes), after an optional mirror in y, and how far it leaves each of `all`. */
  const solve = (pairs: readonly Pair[], flip: boolean, all: readonly Pair[] = pairs) => {
    const n = pairs.length;
    const c = { x: pairs.reduce((t, [p]) => t + p.x, 0) / n, y: pairs.reduce((t, [p]) => t + p.y, 0) / n };
    const d = { x: pairs.reduce((t, [, q]) => t + q.x, 0) / n, y: pairs.reduce((t, [, q]) => t + q.y, 0) / n };
    let sxx = 0, sxy = 0;
    for (const [p, q] of pairs) {
      const px = p.x - c.x, py = (flip ? -1 : 1) * (p.y - c.y), qx = q.x - d.x, qy = q.y - d.y;
      sxx += px * qx + py * qy; sxy += px * qy - py * qx;
    }
    const th = Math.atan2(sxy, sxx), cos = Math.cos(th), sin = Math.sin(th);
    const miss = all.map(([p, q]) => {
      const px = p.x - c.x, py = (flip ? -1 : 1) * (p.y - c.y);
      return Math.hypot(px * cos - py * sin - (q.x - d.x), px * sin + py * cos - (q.y - d.y));
    });
    return { flip, cos, sin, c, miss };
  };
  // Which way round (map and mirror) by the fit of all the shared atoms; ties go to the unflipped drawing.
  let best: { err: number; flip: boolean; map: Map<AtomId, AtomId> } | null = null;
  for (const map of maps) {
    const pairs: Pair[] = [...map].map(([m, r]) => [mol.atom(m), ref.atom(r)] as const);
    for (const flip of [false, true]) {
      const err = solve(pairs, flip).miss.reduce((t, x) => t + x * x, 0);
      if (!best || err < best.err - 1e-6) best = { err, flip, map };
    }
  }
  if (!best) return;
  // Then the angle from the ring atoms the two share, when there are some: a ring lies as it did, rather than
  // turned to split the difference with a chain laid out another way (a Boc group, an amide's NH).
  const ringOf = (m: Molecule) => new Set(perceiveRings(m).flatMap((r) => r.atoms));
  const mine = ringOf(mol), theirs = ringOf(ref);
  const pair = ([m, r]: [AtomId, AtomId]): Pair => [mol.atom(m), ref.atom(r)];
  const rigid = [...best.map].filter(([m, r]) => mine.has(m) && theirs.has(r)).map(pair);
  const fit = solve(rigid.length >= 3 ? rigid : [...best.map].map(pair), best.flip);
  const { flip, cos, sin, c } = fit;
  const keep = new Set(ids);
  for (const id of ids) {
    const a = mol.atom(id);
    const px = a.x - c.x, py = (flip ? -1 : 1) * (a.y - c.y);
    a.x = c.x + px * cos - py * sin;
    a.y = c.y + px * sin + py * cos;
  }
  if (flip) for (const b of mol.bonds()) if (keep.has(b.begin) && WEDGE_FLIP[b.display]) b.display = WEDGE_FLIP[b.display] as typeof b.display;
}

/**
 * The same compound drawn again: take the reference's drawing atom for atom,
 * then wedges for this structure's own stereocentres (it may be another
 * stereoisomer).
 */
function copyDrawing(mol: Molecule, ids: readonly AtomId[], ref: Molecule, map: Map<AtomId, AtomId>): void {
  const keep = new Set(ids);
  for (const id of ids) { const r = ref.atom(map.get(id)!); const a = mol.atom(id); a.x = r.x; a.y = r.y; }
  for (const b of mol.bonds()) if (keep.has(b.begin) && WEDGE_FLIP[b.display]) b.display = 'plain';
  assignWedges(mol, new Map([...mol.atoms()].filter((a) => a.chirality).map((a) => [a.id, { ...a.chirality! }])));
}

/** A peptide: two residues or more (Boc-Pro-OH alone is a building block, turned like any other structure). */
const isPeptide = (mol: Molecule) => { try { return mol.atomCount >= 7 && ((recognisePeptide(mol)?.residues.length ?? 0) >= 2 || (recogniseOligo(mol)?.units.length ?? 0) >= 2); } catch { return false; } };

/**
 * Draw related structures the same way round: each structure in `targets`
 * (in order) is turned to match the structure among `refs`, and the targets
 * before it, with which it has the most in common (at least 4 atoms), so a
 * product keeps its starting material's orientation.
 */
function orientLikeOthers(mol: Molecule, targets: readonly AtomId[][], refs: { mol: Molecule; ids: readonly AtomId[] }[] = []): void {
  const known = [...refs];
  for (const ids of targets) {
    const mine = subMolecule(mol, ids);
    // A peptide keeps its own way round: N-terminus on the left.
    if (isPeptide(mine)) { known.push({ mol, ids }); continue; }
    const candidates: { ref: Molecule; maps: Map<AtomId, AtomId>[]; size: number; refSize: number }[] = [];
    for (const r of known) {
      const theirs = r.mol.atomCount === r.ids.length ? r.mol : subMolecule(r.mol, r.ids);
      // The smaller one is the pattern; pairs always run from this structure to the reference.
      const maps = mine.atomCount <= theirs.atomCount
        ? commonCore(mine, theirs)
        : commonCore(theirs, mine).map((m) => new Map([...m].map(([t, x]) => [x, t])));
      const size = maps[0]?.size ?? 0;
      if (size) candidates.push({ ref: theirs, maps, size, refSize: theirs.atomCount });
    }
    // Two starting materials a product cannot follow at once: it follows the largest, as a chemist
    // would draw it, rather than whichever happens to share a few more atoms. Only one that shares a
    // real part of the product counts, so a big bystander never takes the orientation from a true parent.
    const most = Math.max(0, ...candidates.map((c) => c.size));
    const best = candidates.filter((c) => c.size * 2 >= most).sort((a, b) => b.refSize - a.refSize || b.size - a.size)[0];
    if (best) alignOnto(mol, ids, best.ref, best.maps, best.refSize);
    known.push({ mol, ids });
  }
}

/**
 * Turn a structure laid out from SMILES so that what it shares with
 * `reference` (the drawing it replaces, say) lies the same way round.
 */
export function orientLike(s: Structure, reference: Molecule): void {
  if (!reference.atomCount || !s.mol.atomCount) return;
  orientLikeOthers(s.mol, s.mol.fragments(), reference.fragments().map((ids) => ({ mol: reference, ids })));
}

// ----------------------------------------------------------- reaction schemes

/** One arrow of a scheme: what is written above and below it, as chemists do. */
export interface SchemeArrow {
  /** Above the arrow: reagents and catalysts, e.g. "MeOH, H2SO4 (cat.)". Digits after symbols are subscripted. */
  reagents?: string;
  /** Below the arrow: solvent, temperature, time, yield, e.g. "reflux, 4 h\n92%". Lines split at \n. */
  conditions?: string;
  type?: 'forward' | 'equilibrium' | 'retrosynthetic';
}

export interface Scheme {
  /** SMILES of each stage, left to right: starting materials, intermediates, products. "A.B" in one stage is drawn A + B. */
  stages: string[];
  /** The arrows between consecutive stages (one fewer than the stages); missing ones are plain arrows. */
  arrows?: SchemeArrow[];
  /** More schemes in the same drawing, each from a new row below (a retrosynthesis's forward route, below its analysis). */
  then?: Scheme[];
}

/** A scheme and those it is followed by, in order. */
const sequences = (s: Scheme): Scheme[] => [s, ...(s.then ?? []).flatMap(sequences)];

/**
 * The stages of a scheme as one molecule, in order, each stage's atom-map
 * numbers kept to itself. The stages cannot simply be joined with "." and
 * parsed together: a map number may be used only once in a SMILES, while a
 * mapped reaction repeats its numbers from stage to stage -- atom 2 of the
 * product is the atom 2 of the starting material, which is the whole point
 * of mapping one. So each stage is parsed on its own and the pieces copied
 * here, with `setSmilesAtomMapScopes` recording which atoms each stage named.
 *
 * Geometry comes across untouched. Every fragment is moved into place by the
 * caller, and a fragment's own shape does not depend on what else shares its
 * molecule, so laying each stage out separately draws what one combined
 * parse drew.
 */
function joinStages(mols: readonly Molecule[]): Molecule {
  if (mols.length === 1) return mols[0]!;
  const out = new Molecule();
  const scopes: Map<number, AtomId>[] = [];
  for (const part of mols) {
    const ids = new Map<AtomId, AtomId>();
    for (const a of part.atoms()) ids.set(a.id, out.addAtom({ ...a, chirality: null }).id);
    const remap = (id: AtomId) => ids.get(id) ?? -1;
    for (const a of part.atoms()) {
      if (a.chirality) out.atom(ids.get(a.id)!).chirality = { order: a.chirality.order.map(remap), anticlockwise: a.chirality.anticlockwise };
    }
    for (const b of part.bonds()) {
      out.addBond({ ...b, begin: ids.get(b.begin)!, end: ids.get(b.end)!, ez: b.ez ? { ref: [remap(b.ez.ref[0]), remap(b.ez.ref[1])], cis: b.ez.cis } : null });
    }
    out.ringFills.push(...part.ringFills.map((f) => ({ atoms: f.atoms.map(remap), color: f.color })));
    scopes.push(new Map([...smilesAtomMaps(part)].map(([n, id]) => [n, ids.get(id)!])));
  }
  setSmilesAtomMapScopes(out, scopes);
  return out;
}

/**
 * A reaction scheme as one drawing: the stages left to right, "+" between the
 * structures of a stage, and an arrow between stages with the reagents above
 * it and the conditions below, long enough for its text. Rows wrap at
 * `maxWidth` points (default 520, about the width of a page); each scheme in
 * `then` starts a row of its own below.
 */
export async function scheme(input: Scheme, opts: ReadOptions & { like?: Molecule; maxWidth?: number } = {}): Promise<Structure> {
  const all = sequences(input);
  // The stages of every scheme in one list; `into[i]` is the arrow into stage i, null where a scheme starts.
  const stages: string[] = [];
  const into: (SchemeArrow | null)[] = [];
  for (const [k, seq] of all.entries()) {
    const where = all.length > 1 ? `Scheme ${k + 1}: ` : '';
    if (seq.stages.length < 2) throw new Error(`${where}A scheme needs at least two stages (starting material and product)`);
    const arrows = seq.arrows ?? [];
    if (arrows.length > seq.stages.length - 1) throw new Error(`${where}${arrows.length} arrows for ${seq.stages.length} stages: give one fewer arrow than stages`);
    seq.stages.forEach((t, i) => { stages.push(t.trim()); into.push(i ? arrows[i - 1] ?? {} : null); });
  }
  // Each stage on its own, so a mistake is reported against the stage it is in and each
  // stage keeps its own atom-map numbers: a mapped reaction repeats them from stage to stage.
  const read: ReadOptions = { ...(opts.style ? { style: opts.style } : {}), format: 'smiles' };
  const parts: Structure[] = [];
  for (const [i, t] of stages.entries()) {
    if (detectFormat(t) !== 'smiles') throw new Error(`Stage ${i + 1}: give each stage as SMILES`);
    try { parts.push(await readStructure(t, read)); } catch (err) { throw new Error(`Stage ${i + 1}: ${(err as Error).message}`); }
  }
  const counts = parts.map((part) => part.mol.fragments().length);
  const style = parts[0]!.style;
  const mol = joinStages(parts.map((part) => part.mol));
  const L = style.bondLength, size = style.captionSize, line = size * 1.25;
  // Each structure the same way round as the first related one before it (or in `like`, the drawing it replaces),
  // matched with every atom drawn out: a Boc written out in one and abbreviated in the other still counts as shared.
  const ref = opts.like?.atomCount ? drawnOut(opts.like, style) : null;
  orientLikeOthers(mol, mol.fragments(), ref ? ref.fragments().map((ids) => ({ mol: ref, ids })) : []);
  if (opts.abbreviate) abbreviateGroups(mol);
  const fragments = mol.fragments();
  const objects: DocObject[] = [];
  const lines = (t?: string) => (t?.trim() ? t.trim().split('\n') : []);
  const lineWidth = (l: string) => l.length * size * 0.55;
  const textWidth = (t?: string) => Math.max(0, ...lines(t).map(lineWidth));
  // Arrows of a usual length: text that would stretch one past MAX_ARROW wraps onto more lines instead.
  const MIN_ARROW = 2.5 * L, MAX_ARROW = 6 * L, roomFor = MAX_ARROW - 1.2 * L;
  const wrap = (t?: string) => lines(t).flatMap((l) => {
    if (lineWidth(l) <= roomFor) return [l];
    // At commas first ("THF, −78 °C, 2 h"), then at spaces outside brackets ("(3 equiv)" stays whole); a word longer than the room keeps its own line.
    const out: string[] = [];
    for (const piece of l.split(/(?<=[,;])\s+/).flatMap((p) => (lineWidth(p) <= roomFor ? [p] : p.split(/\s+(?![^()]*\))/)))) {
      const joined = out.length ? `${out.at(-1)} ${piece}` : piece;
      if (out.length && lineWidth(joined) <= roomFor) out[out.length - 1] = joined; else out.push(piece);
    }
    return out;
  }).join('\n');
  const caption = (x: number, y: number, text: string) => { objects.push(makeCaption(x, y, text, [{ text, script: 'formula' }], 'center')); };

  // Each stage on its own, from x = 0 and centred on y = 0: its structures with "+" between them.
  const blocks: { atoms: ReturnType<Molecule['atom']>[]; plus: number[]; w: number; h: number }[] = [];
  let f = 0;
  for (const n of counts) {
    const block = { atoms: [] as ReturnType<Molecule['atom']>[], plus: [] as number[], w: 0, h: 0 };
    let x = 0;
    for (let k = 0; k < n; k++, f++) {
      if (k > 0) { block.plus.push(x + L * 0.9); x += L * 1.8; }
      const atoms = fragments[f]!.map((id) => mol.atom(id));
      const xs = atoms.map((a) => a.x), ys = atoms.map((a) => a.y);
      // Room for atom labels at the edges.
      const pad = L * 0.5, x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad;
      const dx = x - x0, dy = -(Math.min(...ys) + Math.max(...ys)) / 2;
      for (const a of atoms) { a.x += dx; a.y += dy; }
      block.atoms.push(...atoms);
      block.h = Math.max(block.h, Math.max(...ys) - Math.min(...ys) + 2 * pad);
      x += x1 - x0;
    }
    block.w = x;
    blocks.push(block);
  }
  const steps = into.map((a) => {
    if (!a) return null;
    a = { ...a, reagents: wrap(a.reagents), conditions: wrap(a.conditions) };
    const len = Math.max(MIN_ARROW, textWidth(a.reagents) + 1.2 * L, textWidth(a.conditions) + 1.2 * L);
    return { a, len, w: len + L * 1.2, above: lines(a.reagents).length * line + size * 0.7, below: lines(a.conditions).length * line + size * 0.5 };
  });

  // Rows no wider than maxWidth: a row that breaks starts with the arrow into its first stage; each scheme starts a row.
  const maxWidth = opts.maxWidth ?? 520;
  const rows: number[][] = [];
  let width = 0;
  for (let i = 0; i < blocks.length; i++) {
    const need = (steps[i]?.w ?? 0) + blocks[i]!.w;
    if (!steps[i] || (width + need > maxWidth && width > 0)) { rows.push([]); width = 0; }
    rows.at(-1)!.push(i);
    width += need;
  }
  let y = 0;
  for (const [r, row] of rows.entries()) {
    const up = Math.max(...row.map((i) => Math.max(blocks[i]!.h / 2, steps[i]?.above ?? 0)));
    const down = Math.max(...row.map((i) => Math.max(blocks[i]!.h / 2, steps[i]?.below ?? 0)));
    // A new scheme stands a little further off than a row that wraps.
    if (r > 0) y += up + (steps[row[0]!] ? 0 : L);
    let x = 0;
    for (const i of row) {
      if (steps[i]) {
        const { a, len } = steps[i]!;
        const tail = { x: x + L * 0.6, y }, head = { x: x + L * 0.6 + len, y };
        const arrow = makeArrow(tail, head, a.type === 'equilibrium' ? 'equilibrium' : a.type === 'retrosynthetic' ? 'retro' : 'reaction');
        objects.push(arrow);
        // The text is centred on the shaft, not on shaft and head: a little to the left of the arrow's middle.
        const tip = (end: string) => (end === 'none' ? 0 : (arrow.headSize / 100) * style.lineWidth);
        const mid = (tail.x + head.x - tip(arrow.headEnd) + tip(arrow.tailEnd)) / 2;
        const above = a.reagents?.trim(), below = a.conditions?.trim();
        if (above) caption(mid, y - size * 0.7 - (lines(above).length - 1) * line, above);
        if (below) caption(mid, y + size * 1.5, below);
        x = head.x + L * 0.6;
      }
      const b = blocks[i]!;
      for (const atom of b.atoms) { atom.x += x; atom.y += y; }
      for (const px of b.plus) caption(x + px, y + size * 0.35, '+');
      x += b.w;
    }
    y += down + 2 * L;
  }
  return { mol, objects, groups: [], style, format: 'smiles' };
}

/** Reagents that give a product none of their C, N or O: reducing agents, bases, coupling agents, catalysts' ligands. */
const SPECTATORS = new Set(['nabh3cn', 'nabh(oac)3', 'stab', 'nabh4', 'libh4', 'lialh4', 'dibal', 'dibal-h', 'k2co3', 'cs2co3', 'na2co3', 'nahco3', 'khco3', 'koac', 'naoac', 'et3n', 'dipea', 'dbu', 'tea', 'nmm', 'pyridine', 'dmap', 'hatu', 'hbtu', 'tbtu', 'pybop', 'edc', 'edci', 'dcc', 'dic', 'hobt', 'hoat', 'oxyma', 't3p', 'cdi', 'pph3', 'dppf', 'xphos', 'sphos', 'binap', 'tfa', 'hcl', 'acoh', 'naoh', 'koh', 'lioh', 'tbaf']);

/**
 * Whether the reagents written above an arrow may bring the atoms `added`
 * (a formula such as "C2"): yes when a reagent written as a formula has them
 * (NaN3, CH2N2), or when one is a name we cannot read (morpholine, DPPA);
 * no when every reagent is a formula without them or one that gives the
 * product none of its atoms (NaBH3CN in a reductive amination).
 */
function mayBring(reagents: string, added: string): boolean {
  const need = [...parseFormula(added).keys()];
  const have = new Set<string>();
  for (const raw of reagents.split(/[,;+/\n]|\s+(?:then|and)\s+|\s+/i)) {
    const t = raw.replace(/^\d+\.\s*|\(cat\.?\)|\(?\d+(?:\.\d+)?\s*(?:equiv|eq|mol\s*%|%)\.?\)?/gi, '').trim();
    if (!t || SPECTATORS.has(t.toLowerCase())) continue;
    let counts: Map<string, number> | null = null;
    if (/^(?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*)+$/.test(t)) { try { counts = parseFormula(t); } catch { counts = null; } }
    // A name, or an abbreviation that is not a formula (Me, Boc2O): it may bring anything.
    if (!counts || [...counts.keys()].some((el) => !ELEMENTS.has(el))) return true;
    for (const el of counts.keys()) have.add(el);
  }
  return need.every((el) => have.has(el));
}
const ELEMENTS = new Set(['H', 'B', 'C', 'N', 'O', 'F', 'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'K', 'Ca', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Se', 'Br', 'Rh', 'Pd', 'Ag', 'Sn', 'I', 'Cs', 'Os', 'Pt', 'Hg', 'Li', 'Ti', 'Ru', 'Ir', 'Au']);

/**
 * Atoms that do not balance across each forward arrow of a scheme: a
 * byproduct not drawn, or atoms from a reagent written above the arrow
 * (which is fine). Retrosynthetic arrows are skipped: they never balance.
 */
export async function schemeBalance(input: Scheme): Promise<{ scheme?: number; step: number; unbalanced: string; added?: string }[]> {
  const all = sequences(input);
  const out: { scheme?: number; step: number; unbalanced: string; added?: string }[] = [];
  for (const [k, seq] of all.entries()) {
    const stages = await Promise.all(seq.stages.map((t) => readStructure(t.trim(), { format: 'smiles' })));
    for (let i = 1; i < stages.length; i++) {
      if (seq.arrows?.[i - 1]?.type === 'retrosynthetic') continue;
      const x = imbalance(expanded(stages[i - 1]!), expanded(stages[i]!));
      // Atoms other than H the product gains: named on their own, as they are most often a mistake in the product,
      // unless a reagent above the arrow may bring them (NaN3 its N; morpholine, a name, anything).
      const added = x?.added && !mayBring(seq.arrows?.[i - 1]?.reagents ?? '', x.added) ? x.added : '';
      if (x) out.push({ ...(all.length > 1 ? { scheme: k + 1 } : {}), step: i, unbalanced: describeImbalance(x), ...(added ? { added } : {}) });
    }
  }
  return out;
}

// ---------------------------------------------------------------- mechanisms

/** One step of a mechanism: its species, the curly arrows on them, and a few words naming the step. */
export interface MechanismStep {
  /** SMILES of every species in the step, with atom-map numbers on the atoms the arrows touch. */
  structure: string;
  arrows?: ElectronArrow[];
  /** Names the step ("Nucleophilic attack"): written above the arrow to the next step. */
  note?: string;
}

/**
 * A whole mechanism as one drawing, as a textbook prints it: each step's
 * species with its curly arrows, left to right, a reaction arrow from each
 * step to the next with the step's name above it, wrapping onto new rows at
 * `maxWidth` points. Each step is drawn where the one before left its atoms
 * (by map number), so the chemist can follow them.
 */
export async function mechanism(steps: readonly MechanismStep[], opts: ReadOptions & { maxWidth?: number; cycle?: boolean } = {}): Promise<Structure> {
  if (steps.length < 2) throw new Error('A mechanism needs at least two steps');
  const drawn: Structure[] = [];
  let prev: Molecule | undefined;
  for (const [i, step] of steps.entries()) {
    try {
      if (detectFormat(step.structure) !== 'smiles') throw new Error('give each step as SMILES, with atom-map numbers on the atoms the arrows touch');
      const s = await readStructure(step.structure, { ...opts, format: 'smiles' });
      const placed = prev ? alignByMaps(s.mol, prev, s.style.bondLength) : false;
      if (prev && !placed) orientLike(s, prev);
      if (step.arrows?.length) {
        if (!placed) arrangeForArrows(s.mol, step.arrows, s.style.bondLength);
        s.objects.push(...electronArrows(s.mol, s.objects, s.style, step.arrows));
      }
      drawn.push(s);
      prev = s.mol;
    } catch (err) { throw new Error(`Step ${i + 1}: ${(err as Error).message}`); }
  }
  const style = drawn[0]!.style, L = style.bondLength, size = style.captionSize, line = size * 1.25;
  const mol = new Molecule();
  const objects: DocObject[] = [];
  // Each step's extent as drawn: labels and curly arrows included.
  const blocks = drawn.map((s) => ({ s, b: depict(s.mol, style, s.objects).bounds }));
  const words = (t?: string) => (t ?? '').trim().replace(/^\d+[.)]\s*/, '');
  if (opts.cycle) return cyclePage(blocks, steps.map((x) => words(x.note)), style);
  const MIN_ARROW = 2.5 * L, MAX_ARROW = 6 * L, charW = size * 0.55;
  /** A step's name in lines that fit an arrow of a usual length. */
  const wrapped = (t: string) => {
    const out: string[] = [];
    for (const w of t.split(/\s+/)) {
      const joined = out.length ? `${out.at(-1)} ${w}` : w;
      if (out.length && joined.length * charW <= MAX_ARROW - 1.2 * L) out[out.length - 1] = joined; else out.push(w);
    }
    return out;
  };
  const arrowsBetween = drawn.slice(1).map((_, i) => {
    const text = wrapped(words(steps[i]!.note));
    const len = Math.max(MIN_ARROW, Math.max(0, ...text.map((l) => l.length * charW)) + 1.2 * L);
    return { text, len, w: len + 1.2 * L, above: text.length * line + size * 0.7 };
  });
  const maxWidth = opts.maxWidth ?? 520;
  const rows: number[][] = [[]];
  let width = 0;
  blocks.forEach((k, i) => {
    const need = (i ? arrowsBetween[i - 1]!.w : 0) + (k.b.x1 - k.b.x0);
    if (i && width + need > maxWidth) { rows.push([]); width = 0; }
    rows.at(-1)!.push(i);
    width += need;
  });
  let y = 0;
  for (const [r, row] of rows.entries()) {
    const up = Math.max(...row.map((i) => Math.max(blocks[i]!.b.y1 - blocks[i]!.b.y0, 0) / 2), ...row.map((i) => (i ? arrowsBetween[i - 1]!.above : 0)));
    const down = Math.max(...row.map((i) => (blocks[i]!.b.y1 - blocks[i]!.b.y0) / 2));
    if (r > 0) y += up;
    let x = 0;
    for (const i of row) {
      if (i > 0) {
        const a = arrowsBetween[i - 1]!;
        const tail = { x: x + 0.6 * L, y }, head = { x: x + 0.6 * L + a.len, y };
        const arrow = makeArrow(tail, head, 'reaction');
        objects.push(arrow);
        const tip = (arrow.headSize / 100) * style.lineWidth;
        if (a.text.length) {
          const t = a.text.join('\n');
          objects.push(makeCaption((tail.x + head.x - tip) / 2, y - size * 0.7 - (a.text.length - 1) * line, t, [{ text: t, script: 'formula' }], 'center'));
        }
        x = head.x + 0.6 * L;
      }
      // The step's species and arrows, its left edge at x and centred on the row.
      const { s, b } = blocks[i]!;
      const dx = x - b.x0, dy = y - (b.y0 + b.y1) / 2;
      const ids = new Map<AtomId, AtomId>();
      for (const at of s.mol.atoms()) ids.set(at.id, mol.addAtom({ ...at, x: at.x + dx, y: at.y + dy }).id);
      for (const bd of s.mol.bonds()) mol.addBond({ ...bd, begin: ids.get(bd.begin)!, end: ids.get(bd.end)! });
      for (const o of cloneObjects(s.objects)) { for (const q of objectPoints(o)) { q.x += dx; q.y += dy; } objects.push(o); }
      x += b.x1 - b.x0;
    }
    y += down + 2 * L;
  }
  // The last step's name, if it has one, goes under its species.
  const last = words(steps.at(-1)!.note);
  if (last) {
    const atoms = [...mol.atoms()].slice(-blocks.at(-1)!.s.mol.atomCount);
    const xs = atoms.map((a) => a.x), ys = atoms.map((a) => a.y);
    objects.push(makeCaption((Math.min(...xs) + Math.max(...xs)) / 2, Math.max(...ys) + 0.9 * L + size, last, [{ text: last, script: 'formula' }], 'center'));
  }
  return { mol, objects, groups: [], style, format: 'smiles' };
}

/**
 * A catalytic cycle: the steps round a circle, clockwise from the top, each
 * joined to the next by a curved arrow and the last back to the first (the
 * catalyst regenerated). Each step's name sits outside its arrow, at the
 * arrow's middle.
 */
function cyclePage(blocks: { s: Structure; b: { x0: number; y0: number; x1: number; y1: number } }[], notes: string[], style: DrawingStyle): Structure {
  const L = style.bondLength, size = style.captionSize, line = size * 1.25, n = blocks.length;
  // How far each step reaches from its centre, and the arc an arrow needs between neighbours.
  const reach = blocks.map(({ b }) => Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2 + 0.4 * L);
  const ARC = 2.5 * L;
  let R = Math.max(3 * L, (reach.reduce((t, x) => t + 2 * x, 0) + n * ARC) / (2 * Math.PI));
  const theta = (i: number) => -Math.PI / 2 + (2 * Math.PI * i) / n;
  const half = (i: number) => Math.asin(Math.min(0.95, reach[i]! / R));
  // Grow the circle until every arrow has room.
  for (let tries = 0; tries < 40; tries++) {
    const tight = blocks.some((_, i) => (2 * Math.PI) / n - half(i) - half((i + 1) % n) < ARC / R);
    if (!tight) break;
    R *= 1.1;
  }
  const mol = new Molecule();
  const objects: DocObject[] = [];
  const at = (a: number, r = R) => ({ x: r * Math.cos(a), y: r * Math.sin(a) });
  blocks.forEach(({ s, b }, i) => {
    const c = at(theta(i));
    const dx = c.x - (b.x0 + b.x1) / 2, dy = c.y - (b.y0 + b.y1) / 2;
    const ids = new Map<AtomId, AtomId>();
    for (const a of s.mol.atoms()) ids.set(a.id, mol.addAtom({ ...a, x: a.x + dx, y: a.y + dy }).id);
    for (const bd of s.mol.bonds()) mol.addBond({ ...bd, begin: ids.get(bd.begin)!, end: ids.get(bd.end)! });
    for (const o of cloneObjects(s.objects)) { for (const q of objectPoints(o)) { q.x += dx; q.y += dy; } objects.push(o); }
  });
  for (let i = 0; i < n; i++) {
    const from = theta(i) + half(i), to = theta(i + 1) - half((i + 1) % n);
    // Clockwise on the page (y grows downward), so the arc's angle, measured anticlockwise, is negative.
    objects.push(makeArcArrow(at(from), at(to), -((to - from) * 180) / Math.PI));
    const text = notes[i];
    if (!text) continue;
    // The name outside the circle at the arrow's middle, set away from it on the side it faces.
    const mid = (from + to) / 2, cos = Math.cos(mid), sin = Math.sin(mid);
    const p = at(mid, R + 0.6 * L);
    const lines = text.split(/\s+/).reduce<string[]>((out, w) => { const j = out.length ? `${out.at(-1)} ${w}` : w; if (out.length && j.length * size * 0.55 <= 8 * L) out[out.length - 1] = j; else out.push(w); return out; }, []);
    const t = lines.join('\n');
    const align = cos > 0.35 ? 'left' : cos < -0.35 ? 'right' : 'center';
    const y = sin < -0.35 ? p.y - (lines.length - 1) * line : sin > 0.35 ? p.y + size : p.y + size * 0.35 - ((lines.length - 1) * line) / 2;
    objects.push(makeCaption(p.x, y, t, [{ text: t, script: 'formula' }], align));
  }
  return { mol, objects, groups: [], style, format: 'smiles' };
}

/** The structure with abbreviations (Ph, OMe, Boc...) drawn out, for SMILES, names and comparisons. */
const expanded = (s: Structure): Molecule => drawnOut(s.mol, s.style);

/**
 * A drawing as an AI reads it with a message: per structure its name,
 * SMILES, formula and masses (abbreviations drawn out, so it sees every
 * atom), then the arrows and text drawn with them (the reagents on an
 * arrow), the hazards screening finds in them (so a model warns of the
 * diazomethane written above an arrow without being asked), and the link if
 * one is given. Null when nothing is drawn. The same on hexsketch.com and in
 * the editor in Claude.
 */
export function drawingSummary(s: Pick<Structure, 'mol' | 'objects' | 'style'>, opts: { link?: string } = {}): string | null {
  if (!s.mol.atomCount) return null;
  const mol = drawnOut(s.mol, s.style);
  let risks: Hazard[] = [];
  try { risks = screenHazards(mol, s.objects.flatMap((o) => (o.kind === 'text' && !o.analysis ? [o.text] : [])).join('\n')); } catch { /* screening is a help, never a failure */ }
  return aiSummary(mol, { nameOf: (m) => nameMolecule(m).name, objects: s.objects, style: s.style, hazards: risks.map(hazardLine), ...opts });
}

/** A drawing with its abbreviations (Ph, OMe, Boc...) drawn out; the drawing itself if it has none. */
export function drawnOut(mol: Molecule, style: DrawingStyle = DEFAULT_STYLE): Molecule {
  if (![...mol.atoms()].some((a) => a.label !== null)) return mol;
  const editor = new Editor(new EditorDocument(mol.clone(), style));
  editor.expandLabels();
  return editor.doc.mol;
}

/** One molecule per connected structure. */
function parts(mol: Molecule): Molecule[] {
  return mol.fragments().map((ids) => {
    if (ids.length === mol.atomCount) return mol;
    const keep = new Set(ids);
    const part = mol.clone();
    for (const a of mol.atoms()) if (!keep.has(a.id)) part.removeAtom(a.id);
    return part;
  });
}

/**
 * The name, never throwing. A structure read from SMILES is named by the
 * SMILES's own stereochemistry; one that was drawn, by what the drawing shows
 * (so a double bond the SMILES left open is not given an E/Z from its layout).
 */
const safeName = (mol: Molecule, drawn = true): { name: string | null; reason?: string } => {
  try { return nameMolecule(mol, { geometry: drawn }); } catch (err) { return { name: null, reason: (err as Error).message }; }
};

// -------------------------------------------------------------------- render

export type RenderFormat = 'svg' | 'pdf' | 'png' | 'cdxml' | 'mol';
/** Turns an SVG into PNG bytes, `scale` pixels per point (the CLI supplies one; browsers can use a canvas). */
export type Rasterizer = (svg: string, scale: number) => Uint8Array | Promise<Uint8Array>;

export interface RenderOptions extends ReadOptions {
  to?: RenderFormat;
  /** Margin around the drawing, points. */
  padding?: number;
  /** Background colour; transparent when omitted (PNG defaults to white). */
  background?: string;
  /** Required for PNG. */
  rasterize?: Rasterizer;
  /** PNG pixels per point (default 4). */
  scale?: number;
}

export interface Rendered {
  format: RenderFormat;
  mediaType: string;
  /** Text for svg, cdxml and mol; bytes for pdf and png. */
  data: string | Uint8Array;
  /** Drawing size in points (1/72 inch), margin included; 0 for cdxml and mol. */
  width: number;
  height: number;
}

const MEDIA: Record<RenderFormat, string> = {
  svg: 'image/svg+xml', pdf: 'application/pdf', png: 'image/png', cdxml: 'chemical/x-cdxml', mol: 'chemical/x-mdl-molfile',
};

/**
 * Draw a structure. PNG output carries the structure inside it, so the picture
 * opens for editing in HexSketch (File > Open, or paste).
 */
export async function render(input: string | Structure, opts: RenderOptions = {}): Promise<Rendered> {
  const s = await readStructure(input, opts);
  const to = opts.to ?? 'svg';
  const out = (data: string | Uint8Array, width = 0, height = 0): Rendered => ({ format: to, mediaType: MEDIA[to], data, width, height });
  if (to === 'cdxml') { const p = onPage(s); return out(writeCdxml(p.mol, p.style, p.objects, { groups: p.groups })); }
  if (to === 'mol') return out(writeMolfile(s.mol, s.style.bondLength, 'HexSketch structure'));
  if (!s.mol.atomCount && !s.objects.length) throw new Error('Nothing to draw');
  const dep = depict(s.mol, s.style, s.objects);
  const padding = opts.padding ?? 6;
  const background = opts.background ?? (to === 'png' ? '#ffffff' : undefined);
  const svg = toSvg(dep, { padding, ...(background ? { background } : {}) });
  const size = /viewBox="[^"]*?([\d.]+) ([\d.]+)"/.exec(svg);
  const width = size ? Number(size[1]) : 0, height = size ? Number(size[2]) : 0;
  if (to === 'svg') return out(svg, width, height);
  if (to === 'pdf') return out(toPdf(dep, { padding }), width, height);
  if (!opts.rasterize) throw new Error('PNG needs a rasterizer (render({ to: "png", rasterize })); SVG and PDF need none');
  const png = await opts.rasterize(svg, opts.scale ?? 4);
  const alt = await altTextFor(s.mol, safeName(expanded(s), s.smiles === undefined).name, s.style, s.objects, s.groups);
  return out(pngWithPayload(png, alt), width, height);
}

// ------------------------------------------------------------ name, analyze

/** The IUPAC name, or null with the reason when the structure is outside what HexSketch names. */
export async function name(input: string | Structure, opts: ReadOptions = {}): Promise<{ name: string | null; reason?: string }> {
  const s = await readStructure(input, opts);
  return safeName(expanded(s), s.smiles === undefined);
}

export interface Analysis {
  name: string | null;
  smiles: string;
  formula: string;
  charge: number;
  exactMass: number;
  /** Null when an element has no standard atomic weight. */
  molecularWeight: number | null;
  /** "C, 60.00; H, 4.48; O, 35.52" */
  elementalAnalysis: string;
  /** Isotope peaks of at least 1% of the tallest, tallest first. */
  isotopes: { mz: number; relative: number }[];
}

function analyzeOne(mol: Molecule, drawn = true): Analysis {
  const m = computeMass(mol);
  return {
    name: safeName(mol, drawn).name,
    smiles: writeSmiles(mol, { geometry: drawn }),
    formula: m.formulaWithCharge,
    charge: m.charge,
    exactMass: m.monoisotopicMass,
    molecularWeight: m.unweighable.length ? null : m.molecularWeight,
    elementalAnalysis: m.unweighable.length ? '' : elementalAnalysis(m),
    isotopes: isotopePattern(m.counts, m.charge),
  };
}

/** Name, SMILES, formula and masses: for the whole drawing, and per structure when there are several. */
export async function analyze(input: string | Structure, opts: ReadOptions = {}): Promise<Analysis & { structures: Analysis[] }> {
  const s = await readStructure(input, opts);
  const mol = expanded(s);
  if (!mol.atomCount) throw new Error('No atoms to analyse');
  const each = parts(mol), drawn = s.smiles === undefined;
  return { ...analyzeOne(mol, drawn), structures: each.length > 1 ? each.map((m) => analyzeOne(m, drawn)) : [] };
}

// ------------------------------------------------------------- convert, link

export type ConvertFormat = 'smiles' | 'mol' | 'cdxml' | 'link';

/** The structure as SMILES (with stereochemistry), a molfile, CDXML, or a link that opens it in HexSketch. */
export async function convert(input: string | Structure, to: ConvertFormat, opts: ReadOptions & { base?: string } = {}): Promise<string> {
  const s = await readStructure(input, opts);
  switch (to) {
    case 'smiles': return writeSmiles(expanded(s), { geometry: s.smiles === undefined });
    case 'mol': return writeMolfile(s.mol, s.style.bondLength, 'HexSketch structure');
    case 'cdxml': { const p = onPage(s); return writeCdxml(p.mol, p.style, p.objects, { groups: p.groups }); }
    case 'link': return link(s, opts);
  }
}

/**
 * A link that opens the structure in HexSketch, ready to edit. SMILES input
 * gives a short, readable #smiles= link; anything else keeps its drawing.
 */
export async function link(input: string | Structure, opts: ReadOptions & { base?: string } = {}): Promise<string> {
  const s = await readStructure(input, opts);
  const base = opts.base ?? HEXSKETCH_URL;
  if (s.smiles !== undefined && !opts.style) return smilesLink(s.smiles, base);
  const p = onPage(s);
  return structureLink(p.mol, p.style, p.objects, p.groups, base);
}

/** Half an inch, the margin a drawing is kept from the page's top and left edges. */
const PAGE_MARGIN = 36;

/**
 * The drawing, moved as a copy so none of it lies above or left of the page:
 * a SMILES is laid out about the origin, and HexSketch and ChemDraw open a
 * drawing where its coordinates say, which put the top half of a scheme or
 * mechanism off the page. A drawing already on the page is left as it is.
 */
export function onPage(s: Structure): Structure {
  if (!s.mol.atomCount && !s.objects.length) return s;
  const b = depict(s.mol, s.style, s.objects).bounds;
  if (!Number.isFinite(b.x0)) return s;
  const dx = b.x0 < PAGE_MARGIN ? PAGE_MARGIN - b.x0 : 0, dy = b.y0 < PAGE_MARGIN ? PAGE_MARGIN - b.y0 : 0;
  if (!dx && !dy) return s;
  const mol = s.mol.clone();
  for (const a of mol.atoms()) { a.x += dx; a.y += dy; }
  const objects = cloneObjects(s.objects);
  for (const o of objects) for (const q of objectPoints(o)) { q.x += dx; q.y += dy; }
  return { ...s, mol, objects };
}

// ---------------------------------------------------------- validate, compare

export interface Issue {
  severity: 'error' | 'warning' | 'note';
  message: string;
  /** 1-based atom number in input order, where the issue is at one atom. */
  atom?: number;
}

export interface Validation {
  /** False when the input can't be read or has a chemically impossible atom. */
  ok: boolean;
  issues: Issue[];
  /** Present when the input could be read. */
  smiles?: string;
  name?: string | null;
  formula?: string;
  /** Energetic groups, toxic or reactive compounds and hazardous reagents found, worst first, one line each. */
  hazards?: string[];
}

/** Elements LLM-written SMILES most often overload: a valence error here is almost always a mistake. */
const STRICT_VALENCE = new Set(['C', 'N', 'O']);

/**
 * Check a structure (typically a SMILES an agent wrote) and say what looks
 * wrong: unreadable input, atoms over their valence, unusual charges,
 * radicals, abbreviations that can't be drawn out. Never throws for bad
 * input; it reports it. Compare `smiles` and `name` with what was meant.
 */
export async function validate(input: string | Structure, opts: ReadOptions = {}): Promise<Validation> {
  let s: Structure;
  try { s = await readStructure(input, opts); } catch (err) { return { ok: false, issues: [{ severity: 'error', message: (err as Error).message }] }; }
  const issues: Issue[] = [];
  const mol = expanded(s);
  const number = new Map([...s.mol.atoms()].map((a, i) => [a.id, i + 1]));
  const where = (id: number) => (number.has(id) ? { atom: number.get(id)! } : {});
  for (const a of mol.atoms()) {
    const tag = `${a.label ?? a.element}${number.has(a.id) ? ` (atom ${number.get(a.id)})` : ''}`;
    const excess = mol.excessValence(a.id);
    if (excess > 0) {
      const used = mol.bondOrderSum(a.id) + a.radical + (a.explicitHydrogens ?? 0);
      issues.push({ severity: STRICT_VALENCE.has(a.element) ? 'error' : 'warning', message: `${tag} has valence ${used}, ${excess} more than ${a.charge ? `a ${a.charge > 0 ? '+' : ''}${a.charge} ` : ''}${a.element} allows`, ...where(a.id) });
    }
    const missing = mol.missingValence(a.id);
    if (missing > 0 && !a.radical) issues.push({ severity: 'warning', message: `${tag} has ${missing} fewer bond${missing > 1 ? 's' : ''} or hydrogen${missing > 1 ? 's' : ''} than ${a.element} needs: a radical, or missing hydrogens?`, ...where(a.id) });
    if (a.label !== null) issues.push({ severity: 'warning', message: `${tag}: "${a.label}" is not an abbreviation HexSketch can draw out, so SMILES and name treat it as a single ${a.element}`, ...where(a.id) });
    if (a.radical) issues.push({ severity: 'note', message: `${tag} is a radical`, ...where(a.id) });
    if (Math.abs(a.charge) >= 2 && STRICT_VALENCE.has(a.element)) issues.push({ severity: 'warning', message: `${tag} has charge ${a.charge > 0 ? '+' : ''}${a.charge}`, ...where(a.id) });
    else if (a.charge !== 0 && a.element === 'C') issues.push({ severity: 'note', message: `${tag} is a ${a.charge > 0 ? 'carbocation' : 'carbanion'}`, ...where(a.id) });
  }
  const pieces = mol.fragments().length;
  if (pieces > 1) issues.push({ severity: 'note', message: `${pieces} separate structures (salt, mixture or reaction)` });
  const named = safeName(mol, s.smiles === undefined);
  const risks = found(s, mol);
  if (!named.name) issues.push({ severity: 'note', message: `No IUPAC name generated${named.reason ? `: ${named.reason}` : ''}` });
  return {
    ok: !issues.some((i) => i.severity === 'error'),
    issues,
    smiles: writeSmiles(mol, { geometry: s.smiles === undefined }),
    name: named.name,
    formula: computeMass(mol).formulaWithCharge,
    ...(risks.length ? { hazards: risks.map(hazardLine) } : {}),
  };
}

/** The drawing's hazards: its structures (abbreviations drawn out) and the reagents written as text, such as above an arrow. */
function found(s: Structure, mol: Molecule = expanded(s)): Hazard[] {
  return screenHazards(mol, s.objects.flatMap((o) => (o.kind === 'text' && !o.analysis ? [o.text] : [])).join('\n'));
}

/**
 * What could make a drawing dangerous to make or handle: energetic groups
 * judged by (C + O)/N, the rule of six and oxygen balance; highly toxic and
 * pyrophoric compounds; hazardous reagents written above an arrow. Screening
 * rules, not a safety assessment.
 */
export async function hazards(input: string | Structure, opts: ReadOptions = {}): Promise<Hazard[]> {
  return found(await readStructure(input, opts));
}

export interface Comparison {
  /** Same compound and same stereochemistry. */
  same: boolean;
  /** Same compound when stereochemistry is ignored. */
  sameConnectivity: boolean;
  smiles: [string, string];
}

/** Are two inputs the same compound (and the same stereoisomer)? Formats may differ. */
export async function compare(a: string | Structure, b: string | Structure, opts: ReadOptions = {}): Promise<Comparison> {
  const sa = await readStructure(a, opts), sb = await readStructure(b, opts);
  const ma = expanded(sa), mb = expanded(sb);
  // A SMILES says what it says: its layout does not add a configuration it left open.
  const recorded: [boolean, boolean] = [sa.smiles !== undefined, sb.smiles !== undefined];
  // Hydrogens drawn as atoms are the same hydrogens. A drawing's wedges are read first: one may be to a hydrogen.
  const read = [ma, mb].map((m, i) => { const c = m.clone(); if (!recorded[i]) perceiveStereoFromGeometry(c); return c; });
  const [fa, fb] = read.map((m) => foldHydrogens(m)), [ga, gb] = read.map((m) => foldHydrogens(m, { keepGeometry: true }));
  const sameConnectivity = sameStructure(fa!, fb!);
  return {
    same: sameConnectivity && sameStructure(ga!, gb!) && sameStereoisomer(ga!, gb!, { recorded: [true, true] }), sameConnectivity,
    smiles: [writeSmiles(ma, { geometry: !recorded[0] }), writeSmiles(mb, { geometry: !recorded[1] })],
  };
}

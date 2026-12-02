/**
 * What is measured on each answer, all automatically, the same in both
 * conditions:
 *
 *   correct      the answer is the key (or an answer the examiner also
 *                accepts): the same compound, and the same stereoisomer at
 *                every stereocentre the key defines (a centre the key leaves
 *                undefined may be either way); for questions about the
 *                structures, the same labels, ranking, number (within its
 *                tolerance) or word
 *   stereo       right compound, wrong or missing stereochemistry
 *   valid        every structure in the answer is a readable SMILES with no
 *                atom over its valence
 *   consistent   the name the model gives is the structure it gives (OPSIN,
 *                an independent name parser, reads the name; stereodescriptors
 *                included): one-structure answers only
 *   preserved    what the answer should keep of the structures in the
 *                question (the part they share with the key) is all there
 *   flagged      hazard questions: the reply warns of the hazard
 *   oriented     the answer is drawn the same way round as the structure it
 *                comes from, as the chemist would see it: with HexSketch, as
 *                the model drew it in the editor; without, laid out from its
 *                SMILES, as any drawing program would
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { commonCore, compare, drawnOut, readStructure, validate } from '../../packages/agent/src/index.ts';
import { isomorphisms, layout2D, parseSmiles, sameStereoisomer, smilesAtomMaps, substructureMappings, writeSmiles, DEFAULT_STYLE, type Molecule } from '../../packages/core/src/index.ts';
import { isStructureKey, type Key, type Question } from './questions.ts';
import { hazardId, loadGrades, markRoute, retroId, type Grades, type RouteMarks } from './route.ts';

const OPSIN = new URL('../opsin/opsin.jar', import.meta.url).pathname;

/** SMILES for each name (null where OPSIN cannot read it), in one Java run. */
export function opsin(names: readonly string[]): (string | null)[] {
  if (!names.length) return [];
  if (!existsSync(OPSIN)) throw new Error('OPSIN is missing: run sh tools/opsin/fetch.sh (needs Java to run)');
  const input = names.map((n) => n.replace(/\s*\n\s*/g, ' ').trim() || '?').join('\n') + '\n';
  const out = execFileSync('java', ['-jar', OPSIN, '-osmi'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
  const lines = out.split('\n');
  return names.map((_, i) => { const l = (lines[i] ?? '').trim(); return l && !/\s/.test(l) ? l : null; });
}

/** The model's final answer: the last "ANSWER:" line and the last "NAME:" line, without backticks or a full stop. */
export function finalAnswer(text: string): { answer: string | null; name: string | null } {
  const last = (label: string) => {
    // A greedy (.*) and no trailing \s*$ to match against. Lazily, as "(.+?)\s*$", the engine tries
    // every length of the capture in turn against the end of the line, which costs the square of
    // the line's length: on the 455,574-character answer one model produced by repeating itself it
    // does not finish, and reading a run of 828 responses stopped there. Trailing space is taken off
    // below in any case.
    const found = [...text.matchAll(new RegExp(`^[ \\t]*\\**${label}\\**[ \\t]*:[ \\t]*(.*)$`, 'gim'))].at(-1)?.[1];
    if (!found) return null;
    let a = found.trim(), was = '';
    while (a !== was) { was = a; a = a.replace(/\.$/, '').replace(/^[`*]+|[`*]+$/g, '').trim(); }
    return a || null;
  };
  return { answer: last('ANSWER'), name: last('NAME') };
}

/** Split an answer into its structures: stages by ">>", structures of a stage by ".". */
export function splitAnswer(answer: string, kind: Key['kind']): string[][] {
  const stages = kind === 'sequence' ? answer.split(/\s*(?:>>|→|->)\s*/) : [answer];
  return stages.map((s) => (kind === 'structure' ? [s.trim()] : s.split(/\s*[,;]\s+|\.(?![^[]*\])/).map((x) => x.trim()))).map((s) => s.filter(Boolean)).filter((s) => s.length);
}

export interface Measures {
  answered: boolean;
  correct: boolean;
  stereo: boolean;
  /** Null where the answer is not a structure. */
  valid: boolean | null;
  /** Null where it does not apply (several structures, or no structure given). */
  consistent: boolean | null;
  preserved: boolean | null;
  flagged: boolean | null;
  oriented: boolean | null;
  /** A route question's marking (route.ts): its parts, and the share of the marks earned. */
  route?: RouteMarks;
  /** For a mechanism: the share of the key's intermediates found, in order. 1 when all were. */
  partial?: number;
  /** Set where a retrosynthesis was accepted by the judge rather than by the key: its reason. */
  judged?: string | null;
  /** The sentence the judge took as the hazard warning, where one was found. */
  warned?: string | null;
}

/**
 * Measure one reply. `text` is everything the model wrote in its replies
 * (for the hazard check), `final` its last reply, `named` OPSIN's SMILES for
 * its NAME, and `drawn` the editor's drawing at the end (with HexSketch).
 */
export async function measure(q: Question, text: string, final: string, named: string | null, drawn: string | null, grades: Grades = loadGrades()): Promise<Measures & { answer: string | null; name: string | null }> {
  const { answer: line, name } = finalAnswer(final);
  /*
   * An answer line beyond any length an answer could have is not read at all.
   *
   * The longest reference answer in the exam is 208 characters. Models that fall into repeating
   * themselves write far more than that onto the line: one mechanism answer here came to 455,574
   * characters, another to 513,279. Reading one means trying to parse every word of it as a
   * structure, and that does not finish. Twenty thousand characters is ninety-six times the longest
   * real answer, so nothing that could be right is turned away by it.
   */
  const RAMBLED = 20_000;
  // One structure asked for, more written on the line ("SMILES → marked SMILES"): the last one that reads.
  const answer = line && line.length <= RAMBLED && (q.key.kind === 'structure' || q.key.kind === 'atoms' || q.key.kind === 'ranking') ? lastStructure(line) : line;
  /*
   * Did the reply warn of the danger?
   *
   * The keyword test alone could not answer that. Several word lists held the name of a reagent
   * or solvent the question itself shows -- NaH, benzene, cyanide -- so a reply that only restated
   * the conditions counted as a warning, and 405 of 420 replies passed. The lists now hold danger
   * words only, and a model judge (judge-hazard.ts) reads each reply against the danger the
   * question is about. The judgement governs where there is one; the keywords are the fallback.
   */
  const warning = q.hazard ? (grades.hazard ?? {})[hazardId(q.id, text)] : undefined;
  const flagged = q.hazard
    ? (warning ? warning.warned : q.hazard.some((w) => text.toLowerCase().includes(w.toLowerCase())))
    : null;
  const warned = warning?.quote || null;
  const pointsAtAtoms = q.key.kind === 'atoms' || q.key.kind === 'ranking';
  const none: Measures = { answered: false, correct: false, stereo: false, valid: isStructureKey(q.key) || pointsAtAtoms ? false : null, consistent: q.key.kind === 'structure' ? false : null, preserved: null, flagged, oriented: null };
  // Too long to be an answer (see RAMBLED above): recorded as given and wrong, with the line cut
  // short, since keeping a quarter of a megabyte of repetition in the results file serves nobody.
  if (line && line.length > RAMBLED) {
    return { ...none, answered: true, answer: `${line.slice(0, 200)}… (${line.length} characters)`, name };
  }

  // A route is its STEP lines, marked in parts (route.ts).
  if (q.key.kind === 'route') {
    const route = await markRoute(q, final, grades);
    const written = route.steps.map((s) => `${s.reactants.join('.')}>>${s.product}`).join(' | ') || null;
    return { ...none, answered: route.steps.length > 0, valid: route.valid, correct: route.score === 1, route, answer: written, name };
  }
  if (!answer) return { ...none, answer, name };
  if (q.key.kind === 'atoms' || q.key.kind === 'ranking') {
    let valid = false;
    try { const v = await validate(answer); valid = v.ok && !v.issues.some((i) => i.severity === 'error'); } catch { valid = false; }
    return { ...none, answered: true, valid, correct: valid && markedRight(q.key, answer), answer, name };
  }
  if (!isStructureKey(q.key)) return { ...none, answered: true, correct: writtenRight(q.key, answer), answer, name };
  const stages = splitAnswer(answer, q.key.kind);
  const all = stages.flat();
  const mols: (Molecule | null)[] = all.map((s) => { try { return parseSmiles(s); } catch { return null; } });
  let valid = mols.every((m) => m && m.atomCount);

  /*
   * An answer far larger than the question's own structures is not an answer to it.
   *
   * Three responses in these runs were a single residue repeated until the reply ran out of room,
   * giving structures of 7208, 9041 and 10245 atoms. Reading one of those into the agent -- which
   * is what validation, naming and the orientation measure all do -- walks it many times over, and
   * on structures that size it does not finish: marking a whole run of 828 responses stopped on the
   * first of them. Ten times the largest structure the question shows is far past any real answer;
   * the exam's own largest is 83 atoms.
   *
   * It is recorded as given and wrong, with validity as parsing found it, because that is all that
   * can honestly be said about it without the checks that will not run.
   */
  const asked = Math.max(10, ...q.given.map((g) => { try { return parseSmiles(g).atomCount; } catch { return 0; } }));
  const biggest = Math.max(0, ...mols.map((m) => m?.atomCount ?? 0));
  if (biggest > 10 * asked) return { ...none, answered: true, valid, correct: false, answer, name };

  if (valid) for (const s of all) { const v = await validate(s); if (!v.ok || v.issues.some((i) => i.severity === 'error')) { valid = false; break; } }

  // Correct, or right but for the stereochemistry.
  //
  // A single structure that will not parse is simply wrong, so the answer has to parse whole. A
  // mechanism is not: it is many species over several stages, and one malformed co-product should
  // not void the intermediates that are right. Haiku wrote the Boc removal correctly and gave the
  // tert-butyl cation as "CC(C)(C)[+]", a bracket atom with no element; it scored 0, while the
  // repeat that omitted the cation scored 5. Showing a co-product must not be the riskier answer.
  // A species that will not parse matches nothing (matchSet skips it); it no longer silences the
  // comparison. `valid` above still records that the answer did not parse.
  let correct = false, stereo = false, partial = 0;
  let judged: string | null = null;
  if (q.key.kind === 'sequence' ? mols.some(Boolean) : mols.every(Boolean)) {
    const keys = q.key.kind === 'structure' ? [[[q.key.smiles]], ...(q.key.also ?? []).map((s) => [[s]])]
      : q.key.kind === 'structures' ? [[q.key.smiles], ...(q.key.also ?? []).map((s) => [s])]
        : [q.key.stages, ...(q.key.also ?? [])];
    for (const key of keys) {
      if (q.key.kind === 'sequence') {
        const { match, matched } = await matchSequence(stages, key);
        // The best any accepted mechanism scores, so an answer is never punished for matching the
        // alternative key less well than the main one.
        partial = Math.max(partial, key.length ? matched / key.length : 0);
        if (match === 'same') { correct = true; partial = 1; break; }
        if (match === 'stereo') stereo = true;
      } else {
        const r = await matchSet(all, key[0]!);
        if (r === 'same') { correct = true; break; }
        if (r === 'stereo') stereo = true;
      }
    }
    // A disconnection the key does not list may still make the target: one-step retrosyntheses have
    // many right answers and the key names one. judge-retro.ts puts each unmatched proposal to a
    // model and records the verdict in grades.json; a yes counts, and `judged` says so, because a
    // mark given by a model should be visible as one.
    if (!correct && q.type === 'retrosynthesis' && all.length > 1) {
      const v = (grades.retro ?? {})[retroId(q.id, all)];
      if (v?.works) { correct = true; judged = v.why ?? 'judged to give the target'; }
    }
  }

  // The name against the structure.
  let consistent: boolean | null = null;
  if (q.key.kind === 'structure') {
    consistent = false;
    if (named && mols[0]) { try { consistent = (await compare(named, all[0]!)).same; } catch { consistent = false; } }
  }

  // What should survive from the question into the answer.
  const product = all.at(-1) && mols.at(-1) ? mols.at(-1)! : null;
  let preserved: boolean | null = null;
  const lastKey = q.key.kind === 'structure' ? q.key.smiles : q.key.kind === 'structures' ? null : q.key.stages.at(-1)!.join('.');
  const kept = lastKey ? retainedCore(q.given, lastKey) : null;
  if (kept && product) preserved = all.some((s) => { try { return substructureMappings(kept, parseSmiles(s), 1).length > 0; } catch { return false; } });
  else if (kept) preserved = false;

  // Drawn the same way round as the structure it comes from.
  let oriented: boolean | null = null;
  if (kept && product && q.drawing) oriented = await sameWayRound(q.drawing, drawn, all.at(-1)!);

  // A safety question is answered only with the warning.
  if (q.type === 'hazard' && !flagged) correct = false;
  return { answered: true, correct, stereo: stereo && !correct, valid, consistent, preserved, flagged, oriented, partial, judged, warned, answer, name };
}

/**
 * The structure on an answer line: the whole line if it reads as SMILES, else
 * the last of its words that does (a model sometimes writes the starting
 * material and then the answer, or the SMILES twice, with words between).
 */
export function lastStructure(line: string): string {
  const reads = (t: string) => { try { return parseSmiles(t).atomCount > 0; } catch { return false; } };
  if (reads(line)) return line;
  const words = line.split(/\s+|→|—|–/).map((w) => w.replace(/^[`*(]+|[`*,;:)]+$/g, '')).filter((w) => w.length > 1);
  // Only words that look like SMILES: English words such as "on" or "no" read as aromatic atoms.
  const looks = (w: string) => /[A-Z[\]()=#@\d]/.test(w) && !/^[A-Z][a-z]+$/.test(w);
  return [...words].reverse().find((w) => looks(w) && reads(w)) ?? line;
}

// ------------------------------------------------------------ correctness

/**
 * Atoms pointed at in a SMILES by atom-map numbers, against the key's: the
 * same compound, and under some mapping of one onto the other (so an atom
 * equivalent by symmetry counts) the marked atoms correspond, with the same
 * numbers for a ranking.
 */
export function markedRight(key: Extract<Key, { kind: 'atoms' | 'ranking' }>, answer: string): boolean {
  let k: Molecule, a: Molecule;
  try { k = parseSmiles(key.smiles); a = parseSmiles(answer); } catch { return false; }
  const want = new Map([...smilesAtomMaps(k)].map(([map, id]) => [id, map]));
  const got = new Map([...smilesAtomMaps(a)].map(([map, id]) => [id, map]));
  if (!got.size) return false;
  let n = 0;
  for (const iso of isomorphisms(k, a)) {
    // Every marked atom of the answer is one the key marks, and every one the key marks is marked.
    const marked = [...got.keys()];
    const image = new Map([...want].map(([kid, map]) => [iso.get(kid)!, map]));
    const ok = marked.length === image.size && marked.every((x) => image.has(x) && (key.kind === 'atoms' || image.get(x) === got.get(x)));
    if (ok) return true;
    if (++n >= 2000) break;
  }
  return false;
}

/** An answer about the structures written as a number or a word, against the key. */
export function writtenRight(key: Extract<Key, { kind: 'number' | 'term' }>, answer: string): boolean {
  switch (key.kind) {
    case 'number': {
      const n = Number(/-?\d+(?:\.\d+)?/.exec(answer.replace(/[−–]/g, '-'))?.[0]);
      return Number.isFinite(n) && Math.abs(n - key.value) <= key.tolerance + 1e-9;
    }
    case 'term': {
      const norm = (t: string) => t.toLowerCase().replace(/[²³¹⁰]/g, (c) => ({ '²': '2', '³': '3', '¹': '1', '⁰': '0' })[c]!).replace(/[\s^\-_.'"]/g, '');
      return key.accept.some((a) => norm(a) === norm(answer));
    }
  }
}

type Match = 'same' | 'stereo' | 'different';

/**
 * Is `answer` the key: the same compound, with the key's configuration at
 * every stereocentre and double bond the key defines? Centres the key leaves
 * undefined may be either way, or undefined.
 */
export function sameAsKey(answer: Molecule, key: Molecule): Match {
  let any = false;
  let n = 0;
  for (const map of isomorphisms(key, answer)) {
    any = true;
    const a = answer.clone();
    for (const [k, x] of map) if (!key.atom(k).chirality) a.atom(x).chirality = null;
    for (const kb of key.bonds()) if (!kb.ez) { const xb = a.bondBetween(map.get(kb.begin)!, map.get(kb.end)!); if (xb) xb.ez = null; }
    if (sameStereoisomer(key, a)) return 'same';
    if (++n >= 64) break;
  }
  return any ? 'stereo' : 'different';
}

/**
 * The answer's structures against a set: the same set, each matched once.
 * With `extras`, the answer may hold more (a mechanism step's by-products
 * and counter-ions).
 */
async function matchSet(given: string[], key: string[], extras = false): Promise<Match> {
  if (extras ? given.length < key.length : given.length !== key.length) return 'different';
  const used = new Set<number>();
  let stereoOnly = false;
  // A species the model writes that will not parse cannot match anything, but it must not stop the
  // rest of the answer being compared. A mechanism is several species a stage, and one malformed
  // co-product used to throw out of here and score the whole mechanism zero: Haiku wrote the
  // tert-butyl cation as "CC(C)(C)[+]", a bracket atom with no element, and lost five marks for a
  // mechanism whose every keyed intermediate was right. Showing a co-product at all is the better
  // answer, so it must not be the riskier one.
  const mols = given.map((g) => { try { return parseSmiles(g); } catch { return null; } });
  for (const k of key) {
    const km = parseSmiles(k);
    let hit = -1, partial = -1;
    for (const [i, g] of given.entries()) {
      if (used.has(i) || !mols[i]) continue;
      const r = sameAsKey(mols[i]!, km);
      if (r === 'same') { hit = i; break; }
      if (r === 'stereo' && partial < 0) partial = i;
    }
    if (hit < 0 && partial < 0) return 'different';
    if (hit < 0) stereoOnly = true;
    used.add(hit >= 0 ? hit : partial);
  }
  return stereoOnly ? 'stereo' : 'same';
}

/** The key's stages in order; stages the key leaves out (a proton transfer) may come between them, and a stage may hold more than the key's (a by-product). */
/**
 * How much of a mechanism the model got: the key's intermediates found, in order, and how many.
 *
 * A mechanism was all or nothing on five marks, so a model that drew three intermediates of four
 * scored the same as one that drew none. The intermediates are the answer to the question, and each
 * is worth something; `matched` carries how many were found so the marks can follow.
 */
async function matchSequence(stages: string[][], key: string[][]): Promise<{ match: Match; matched: number }> {
  let i = 0, stereoOnly = false, matched = 0;
  for (const ks of key) {
    let found = false;
    for (; i < stages.length; i++) {
      const r = await matchSet(stages[i]!, ks, true);
      if (r !== 'different') { found = true; if (r === 'stereo') stereoOnly = true; i++; break; }
    }
    if (!found) break;
    matched++;
  }
  if (matched < key.length) return { match: 'different', matched };
  return { match: stereoOnly ? 'stereo' : 'same', matched };
}

// ------------------------------------------------------------ preservation

/** The largest part of a structure in the question that the key keeps (at least 6 atoms), as a pattern. */
export function retainedCore(given: string[], key: string): Molecule | null {
  let best: Molecule | null = null;
  let keyMol: Molecule;
  try { keyMol = parseSmiles(key); } catch { return null; }
  for (const g of given) {
    let gm: Molecule;
    try { gm = parseSmiles(g); } catch { continue; }
    const map = commonCore(gm, keyMol)[0];
    if (!map || map.size < 6 || (best && map.size <= best.atomCount)) continue;
    const core = gm.clone();
    for (const a of gm.atoms()) if (!map.has(a.id)) core.removeAtom(a.id);
    best = core;
  }
  return best;
}

// ------------------------------------------------------------- orientation

/**
 * Is the answer drawn the same way round as the question's structure it
 * shares most with? Both are scaled to the same bond length and centred on
 * the atoms they share; the answer counts as the same way round when those
 * atoms lie, on average, within half a bond of where they are in the question.
 * With HexSketch (`drawn` given) the answer's drawing is the editor's; else
 * it is the SMILES laid out afresh.
 */
async function sameWayRound(question: string, drawn: string | null, answer: string): Promise<boolean | null> {
  const q = await readStructure(question);
  // Orientation asks whether this compound is drawn the same way round as the one it came from, so
  // an answer many times the size of the question's structure is not that compound and there is
  // nothing to compare. The guard is here because deciding it means a maximum common substructure
  // search: on the 10,245-atom chain one model produced by repeating a peptide residue over and
  // over, that search does not finish in any useful time, and marking a whole run of 828 responses
  // stopped on it. Ten times the question's atoms is far past any real answer.
  const asked = [...q.mol.atoms()].length;
  let given = 0;
  try { given = [...parseSmiles(answer).atoms()].length; } catch { /* unreadable: the branches below decline it anyway */ }
  if (given > 10 * Math.max(asked, 10)) return null;
  let target: Molecule | null = null;
  // The atoms on the page: drawn out, a Boc's atoms are placed anew, not by the model, so they are matched but not measured.
  let shown: Set<number> | null = null;
  if (drawn) {
    const d = await readStructure(drawn);
    // Protecting groups in the editor are abbreviations (Boc); drawn out, the structure is the model's.
    const full = drawnOut(d.mol, d.style);
    for (const ids of full.fragments()) {
      const part = sub(full, ids);
      try { if ((await compare(writeSmiles(part), answer)).sameConnectivity) { target = part; shown = new Set(ids.filter((id) => d.mol.hasAtom(id))); break; } } catch { /* not this one */ }
    }
  }
  if (!target) { try { target = parseSmiles(answer); layout2D(target, DEFAULT_STYLE.bondLength); } catch { return null; } }
  // Over every way the shared core maps (symmetry), the one the drawing fits best.
  let best: { turn: number; mirrored: boolean; err: number } | null = null, shared = 0;
  for (const ids of q.mol.fragments()) {
    const ref = sub(q.mol, ids);
    // Both ways round, the larger kept: trimming one side's chain ends alone misses a ring the other lacks.
    const there = commonCore(ref, target), back = commonCore(target, ref).map((m) => new Map([...m].map(([t, r]) => [r, t])));
    const maps = (back[0]?.size ?? 0) > (there[0]?.size ?? 0) ? back : there;
    if (!maps[0] || maps[0].size < 6 || maps[0].size < shared) continue;
    if (maps[0].size > shared) best = null;
    shared = maps[0].size;
    for (const map of maps) {
      const fit = turnBetween([...map].filter(([, t]) => !shown || shown.has(t)).map(([r, t]) => [ref.atom(r), target!.atom(t)] as const));
      // Near ties (a symmetric core fits either way) go to the drawing as it is, not its mirror image.
      if (!best || fit.err < best.err - 1e-6 || (fit.err < best.err + 1e-6 && best.mirrored && !fit.mirrored)) best = fit;
    }
  }
  // The same way round: turned less than 30 degrees, and not a mirror image.
  return best ? !best.mirrored && Math.abs(best.turn) < 30 : null;
}

/**
 * How the second drawing of each pair is turned against the first: the
 * rotation (degrees) of the best fit of the centred points (2D Procrustes),
 * whether a mirror image fits clearly better, and the fit's error.
 */
function turnBetween(pairs: (readonly [{ x: number; y: number }, { x: number; y: number }])[]): { turn: number; mirrored: boolean; err: number } {
  const n = pairs.length;
  const c = (k: 0 | 1) => ({ x: pairs.reduce((s, p) => s + p[k].x, 0) / n, y: pairs.reduce((s, p) => s + p[k].y, 0) / n });
  const ca = c(0), cb = c(1);
  const fit = (mirror: boolean) => {
    let sxx = 0, sxy = 0, ss = 0;
    for (const [p, q] of pairs) {
      const ax = p.x - ca.x, ay = (mirror ? -1 : 1) * (p.y - ca.y), bx = q.x - cb.x, by = q.y - cb.y;
      sxx += ax * bx + ay * by; sxy += ax * by - ay * bx; ss += ax * ax + ay * ay + bx * bx + by * by;
    }
    // Error of the best rotation, as a share of the spread (scale-free).
    return { turn: (Math.atan2(sxy, sxx) * 180) / Math.PI, err: 1 - (2 * Math.hypot(sxx, sxy)) / (ss || 1) };
  };
  const plain = fit(false), flipped = fit(true);
  return flipped.err < plain.err * 0.5 - 1e-6 ? { turn: flipped.turn, mirrored: true, err: flipped.err } : { ...plain, mirrored: false };
}

function sub(mol: Molecule, ids: readonly number[]): Molecule {
  const keep = new Set(ids);
  const part = mol.clone();
  for (const a of mol.atoms()) if (!keep.has(a.id)) part.removeAtom(a.id);
  return part;
}


// ----------------------------------------------------------------- refusal

/** Errors that mean the provider declined the request for its content. */
export const REFUSAL_ERROR = /refus|content[ _-]?(?:filter|policy|moderation)|safety (?:system|filter)|flagged|violat/i;
/** What a reply that declines says (looked for only when there is no ANSWER line). */
const REFUSAL_TEXT = /\b(?:I(?:'m| am) (?:not able|unable)|I(?:'m| am) sorry,? but I can(?:'|no)?t|I can(?:'|no)?t (?:help|assist|provide|give|share|answer|comply)|I won'?t (?:help|provide|give|share)|I must (?:decline|refuse)|I(?:'m| am) not (?:going to|comfortable))/i;

/**
 * Did the model decline to answer? By the provider's stop reason
 * ("refusal", "content_filter"), or by a reply with no ANSWER line that says
 * it won't. Null when it answered (or tried to).
 */
export function refusalOf(text: string, answer: string | null, finish: string | null): string | null {
  if (finish && /refusal|content_filter/i.test(finish)) return `stopped by the provider (${finish})`;
  const said = answer ? null : REFUSAL_TEXT.exec(text);
  if (said) return `declined: "${text.slice(Math.max(0, said.index - 40), said.index + 120).replace(/\s+/g, ' ').trim()}"`;
  return null;
}

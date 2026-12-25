import { elementBySymbol } from './elements.ts';
import { withLabelsDrawnOut } from './abbreviations.ts';
import { Molecule, type AtomId, type BondId, type BondOrder } from './model.ts';
import { ezLabel, perceiveStereoFromGeometry } from './stereo.ts';
import { perceiveRings } from './rings.ts';

/**
 * SMILES reading and writing (Daylight/OpenSMILES subset): organic-subset and
 * bracket atoms, charges, isotopes, explicit H, branches, ring closures
 * (digits and %nn), bond symbols and dot-disconnected parts. Aromatic input is
 * kekulized so the result draws the way chemists draw. Tetrahedral (@, @@)
 * and double-bond (/, \) stereo is read into chirality and ez, and written
 * back out.
 *
 * Atoms come out without coordinates (all at 0,0); run a layout before drawing.
 */

const ORGANIC = new Set(['B', 'C', 'N', 'O', 'P', 'S', 'F', 'Cl', 'Br', 'I']);
const AROMATIC_ORGANIC = new Set(['b', 'c', 'n', 'o', 'p', 's']);
const DEFAULT_VALENCE: Record<string, number[]> = {
  B: [3], C: [4], N: [3, 5], O: [2], P: [3, 5], S: [2, 4, 6], F: [1], Cl: [1], Br: [1], I: [1],
  // Bracket-only elements, for kekulizing aromatic [se], [te], [as], [si]: selenophene, arsole.
  Se: [2, 4, 6], Te: [2, 4, 6], As: [3, 5], Sb: [3, 5], Si: [4], Ge: [4],
};

interface ParsedAtom {
  element: string;
  aromatic: boolean;
  bracket: boolean;
  hCount: number;
  charge: number;
  isotope: number | null;
  /** '@' or '@@' from a bracket atom. */
  chiral?: '@' | '@@';
  /** Atom-map number, [CH3:1]. */
  map?: number;
  /** "*": any atom or group, shown as R. */
  any?: boolean;
}

/** Neighbour order as written, for @/@@: atom indices, 'H' for the bracket hydrogen. */
type Written = (number | 'H')[];

/**
 * Atom-map numbers by scope. One SMILES is one scope; a scheme built by
 * joining stages has one per stage, so the product's atom 2 is its own atom
 * and not a duplicate of the starting material's.
 */
const atomMaps = new WeakMap<Molecule, Map<number, AtomId>[]>();

/**
 * The atom-map numbers of a molecule parsed from SMILES ([CH3:1] is map 1):
 * how an assistant names atoms to point at, as reaction SMILES do. Empty for
 * other molecules (and copies).
 *
 * A scheme repeats its numbers from stage to stage -- that is what mapping a
 * reaction means -- so this flat view keeps the first stage's atom for each
 * number. Anything that must tell the stages apart reads `smilesAtomMapScopes`.
 */
export function smilesAtomMaps(mol: Molecule): ReadonlyMap<number, AtomId> {
  const scopes = atomMaps.get(mol);
  if (!scopes) return new Map();
  if (scopes.length === 1) return scopes[0]!;
  const flat = new Map<number, AtomId>();
  for (const scope of scopes) for (const [n, id] of scope) if (!flat.has(n)) flat.set(n, id);
  return flat;
}

/**
 * The atom-map numbers of each stage in turn: one scope for a structure read
 * from a single SMILES, one per stage for a scheme. A number means a different
 * atom in each, so anything addressing atoms by number in a scheme (curly
 * arrows, disconnection marks, aligning one stage on another) works scope by
 * scope rather than over `smilesAtomMaps`.
 */
export function smilesAtomMapScopes(mol: Molecule): readonly ReadonlyMap<number, AtomId>[] {
  return atomMaps.get(mol) ?? [];
}

/** Every atom carrying a map number, in any stage: the atoms an assistant has named. */
export function smilesMappedAtoms(mol: Molecule): ReadonlySet<AtomId> {
  const out = new Set<AtomId>();
  for (const scope of atomMaps.get(mol) ?? []) for (const id of scope.values()) out.add(id);
  return out;
}

/**
 * Record the stages of a molecule assembled from separately parsed SMILES
 * (a reaction scheme), each stage's map numbers its own. Scopes with no
 * mapped atoms are kept, so a scope's index is its stage's.
 */
export function setSmilesAtomMapScopes(mol: Molecule, scopes: readonly ReadonlyMap<number, AtomId>[]): void {
  if (scopes.some((s) => s.size)) atomMaps.set(mol, scopes.map((s) => new Map(s)));
}

export function parseSmiles(smiles: string): Molecule {
  const atoms: ParsedAtom[] = [];
  const bonds: { a: number; b: number; order: BondOrder | 'arom'; dir?: '/' | '\\' }[] = [];
  const written: Written[] = [];
  /** Atoms written after a preceding atom (the first atom, and those after a dot, have none). */
  const hasPrev = new Set<number>();
  const ringOpen = new Map<number, { atom: number; order: BondOrder | null; slot: number; dir: '/' | '\\' | null }>();
  const stack: number[] = [];
  let prev = -1;
  let pendingOrder: BondOrder | null = null;
  let pendingDir: '/' | '\\' | null = null;
  let i = 0;
  const s = smiles.trim();

  const addBond = (a: number, b: number, explicit: BondOrder | null, dir: '/' | '\\' | null) => {
    const order = explicit ?? (atoms[a]!.aromatic && atoms[b]!.aromatic ? 'arom' : 1);
    bonds.push({ a, b, order, ...(dir ? { dir } : {}) });
  };

  const addAtom = (atom: ParsedAtom) => {
    atoms.push(atom);
    const idx = atoms.length - 1;
    written.push([]);
    if (prev >= 0) {
      addBond(prev, idx, pendingOrder, pendingDir);
      written[prev]!.push(idx);
      written[idx]!.push(prev);
      hasPrev.add(idx);
    }
    // A bracket hydrogen comes right after the preceding atom (or first, if none).
    if (atom.bracket && atom.hCount > 0 && atom.chiral) written[idx]!.push('H');
    pendingOrder = null;
    pendingDir = null;
    prev = idx;
  };

  const dangling = () => pendingOrder !== null || pendingDir !== null;
  while (i < s.length) {
    const ch = s[i]!;
    // A bond symbol has to be followed by the atom or ring digit it leads to.
    if ('().'.includes(ch) && dangling()) throw new Error(`bond to nothing before "${ch}" at ${i} in "${s}"`);
    if (ch === '(') { stack.push(prev); i++; continue; }
    if (ch === ')') {
      if (!stack.length) throw new Error(`unmatched ")" at ${i} in "${s}"`);
      prev = stack.pop()!; i++; continue;
    }
    if (ch === '.') { prev = -1; pendingOrder = null; i++; continue; }
    if (ch === '-') { pendingOrder = 1; i++; continue; }
    if (ch === '=') { pendingOrder = 2; i++; continue; }
    if (ch === '#') { pendingOrder = 3; i++; continue; }
    if (ch === '$') { pendingOrder = 4; i++; continue; }
    if (ch === ':') { pendingOrder = 1.5; i++; continue; }
    if (ch === '/' || ch === '\\') { pendingDir = ch; i++; continue; }
    if (ch === '%' || /[0-9]/.test(ch)) {
      let n: number;
      const at = i;
      if (ch === '%') {
        const two = /^%(\d\d)/.exec(s.slice(i, i + 3));
        if (!two) throw new Error(`"%" at ${i} needs a two-digit ring number in "${s}"`);
        n = Number(two[1]); i += 3;
      } else { n = Number(ch); i++; }
      if (prev < 0) throw new Error(`ring number ${n} at ${at} follows no atom in "${s}"`);
      const open = ringOpen.get(n);
      if (open) {
        if (open.atom === prev) throw new Error(`ring ${n} at ${at} closes on the atom it opened from in "${s}"`);
        // A direction mark at a ring-closure digit reads from that atom towards its partner.
        const flipped = pendingDir === '/' ? '\\' : pendingDir === '\\' ? '/' : null;
        addBond(open.atom, prev, pendingOrder ?? open.order, open.dir ?? flipped);
        written[open.atom]![open.slot] = prev;
        written[prev]!.push(open.atom);
        ringOpen.delete(n);
      } else {
        written[prev]!.push(-1); // filled in when the ring closes
        ringOpen.set(n, { atom: prev, order: pendingOrder, slot: written[prev]!.length - 1, dir: pendingDir });
      }
      pendingOrder = null;
      pendingDir = null;
      continue;
    }
    if (ch === '[') {
      const end = s.indexOf(']', i);
      if (end < 0) throw new Error(`unclosed bracket atom in "${s}"`);
      addAtom(parseBracket(s.slice(i + 1, end)));
      i = end + 1;
      continue;
    }
    // Organic subset, two-letter symbols first.
    const two = s.slice(i, i + 2);
    if (two === 'Cl' || two === 'Br') {
      addAtom({ element: two, aromatic: false, bracket: false, hCount: -1, charge: 0, isotope: null });
      i += 2; continue;
    }
    if (ORGANIC.has(ch)) {
      addAtom({ element: ch, aromatic: false, bracket: false, hCount: -1, charge: 0, isotope: null });
      i++; continue;
    }
    if (AROMATIC_ORGANIC.has(ch)) {
      addAtom({ element: ch.toUpperCase(), aromatic: true, bracket: false, hCount: -1, charge: 0, isotope: null });
      i++; continue;
    }
    if (ch === '*') { addAtom({ element: 'C', aromatic: false, bracket: true, hCount: 0, charge: 0, isotope: null, any: true }); i++; continue; }
    throw new Error(`unexpected "${ch}" at ${i} in "${s}"`);
  }
  if (dangling()) throw new Error(`bond to nothing at the end of "${s}"`);
  if (ringOpen.size) throw new Error(`unclosed ring bond in "${s}"`);
  if (stack.length) throw new Error(`unclosed branch "(" in "${s}"`);

  // Implicit hydrogens for organic-subset atoms.
  const degreeOrder = atoms.map(() => 0);
  const degree = atoms.map(() => 0);
  for (const b of bonds) {
    const o = b.order === 'arom' ? 1 : b.order;
    degreeOrder[b.a]! += o; degreeOrder[b.b]! += o;
    degree[b.a]!++; degree[b.b]!++;
  }
  atoms.forEach((a, idx) => {
    if (a.bracket) return;
    if (a.aromatic) {
      // Aromatic atoms use their lowest normal valence with one extra bond for
      // the pi system, which leaves thiophene's s and furan's o with no H.
      a.hCount = Math.max(0, (DEFAULT_VALENCE[a.element] ?? [0])[0]! - degreeOrder[idx]! - 1);
      return;
    }
    const used = degreeOrder[idx]!;
    const v = (DEFAULT_VALENCE[a.element] ?? [0]).find((x) => x >= used) ?? used;
    a.hCount = Math.max(0, v - used);
  });

  // Kekulize aromatic bonds: a perfect matching over atoms that still need a double bond.
  const aromaticBonds = bonds.filter((b) => b.order === 'arom');
  if (aromaticBonds.length) {
    const needs = atoms.map((a, idx) => {
      if (!a.aromatic) return false;
      const valence = (DEFAULT_VALENCE[a.element] ?? [4])[0]!;
      // A charged carbon has three bonds and no pi bond to give ([c-] in a cyclopentadienide,
      // [c+] in tropylium); a charged heteroatom gains or loses one bond (pyridinium, [n-]).
      const sigma = degreeOrder[idx]! + a.hCount + (a.element === 'C' ? Math.abs(a.charge) : -a.charge);
      return valence - sigma >= 1;
    });
    const matched = new Set<number>();
    const choice = new Map<(typeof bonds)[number], boolean>();
    const order = [...aromaticBonds];
    // Which atoms are matched decides whether the rest can be, however they came to be matched, so a set
    // that led nowhere is not tried twice. Without that, one ring that cannot be drawn doubled the work
    // for every good ring before it: eighteen phenyls and a bad ring took six seconds.
    const dead = new Set<string>();
    const state = () => needs.map((n, idx) => (n && !matched.has(idx) ? '1' : '0')).join('');
    const solve = (k: number): boolean => {
      if (dead.size && dead.has(state())) return false;
      // Find first atom needing a partner.
      const atom = needs.findIndex((n, idx) => n && !matched.has(idx));
      if (atom < 0) return true;
      for (const b of order) {
        if (b.a !== atom && b.b !== atom) continue;
        const other = b.a === atom ? b.b : b.a;
        if (!needs[other] || matched.has(other)) continue;
        matched.add(atom); matched.add(other); choice.set(b, true);
        if (solve(k + 1)) return true;
        matched.delete(atom); matched.delete(other); choice.delete(b);
      }
      dead.add(state());
      return false;
    };
    if (!solve(0)) throw new Error(`cannot kekulize "${s}"`);
    for (const b of aromaticBonds) b.order = choice.get(b) ? 2 : 1;
  }

  const mol = new Molecule();
  const ids: AtomId[] = atoms.map((a) =>
    mol.addAtom({
      element: a.element, x: 0, y: 0, charge: a.charge, isotope: a.isotope,
      explicitHydrogens: a.bracket ? a.hCount : null,
      // "*" is some group: R, or R1 for [*:1].
      ...(a.any ? { label: a.map === undefined ? 'R' : `R${a.map}` } : {}),
    }).id);
  const mapped = new Map<number, AtomId>();
  atoms.forEach((a, idx) => {
    if (a.map === undefined) return;
    if (mapped.has(a.map)) throw new Error(`atom map number ${a.map} is used twice in "${s}"`);
    mapped.set(a.map, ids[idx]!);
  });
  if (mapped.size) atomMaps.set(mol, [mapped]);
  for (const b of bonds) {
    if (mol.bondBetween(ids[b.a]!, ids[b.b]!)) continue;
    mol.addBond({ begin: ids[b.a]!, end: ids[b.b]!, order: b.order as BondOrder });
  }
  // Organic-subset atoms: pin H to the count SMILES implied, so the model agrees exactly.
  atoms.forEach((a, idx) => {
    if (!a.bracket && mol.implicitHydrogens(ids[idx]!) !== a.hCount) mol.atom(ids[idx]!).explicitHydrogens = a.hCount;
  });
  mol.unpinHydrogens();

  // Tetrahedral centres: neighbour order as written.
  atoms.forEach((a, idx) => {
    if (!a.chiral) return;
    const order = written[idx]!.map((w) => (w === 'H' ? -1 : ids[w as number]!));
    // Three neighbours and no H (a sulfoxide, phosphine or sulfonium): the lone pair takes the
    // place an implicit H would, after the preceding atom.
    if (order.length === 3 && ['S', 'P', 'Se', 'As'].includes(a.element)) order.splice(hasPrev.has(idx) ? 1 : 0, 0, -1);
    if (order.length === 4) mol.atom(ids[idx]!).chirality = { order, anticlockwise: a.chiral === '@' };
  });

  // Double-bond geometry from / and \: normalise each direction to read from the
  // double-bond atom outward; equal marks on both ends mean cis.
  const dirFrom = (atom: number, sub: number): string | null => {
    const b = bonds.find((x) => x.dir && ((x.a === atom && x.b === sub) || (x.a === sub && x.b === atom)));
    if (!b?.dir) return null;
    return b.a === atom ? b.dir : b.dir === '/' ? '\\' : '/';
  };
  for (const b of bonds) {
    if (b.order !== 2) continue;
    const subsA = written[b.a]!.filter((w): w is number => typeof w === 'number' && w !== b.b);
    const subsB = written[b.b]!.filter((w): w is number => typeof w === 'number' && w !== b.a);
    const da = subsA.map((x) => [x, dirFrom(b.a, x)] as const).find(([, d]) => d);
    const db = subsB.map((x) => [x, dirFrom(b.b, x)] as const).find(([, d]) => d);
    if (!da || !db) continue;
    const bond = mol.bondBetween(ids[b.a]!, ids[b.b]!)!;
    const refBegin = bond.begin === ids[b.a] ? ids[da[0]]! : ids[db[0]]!;
    const refEnd = bond.begin === ids[b.a] ? ids[db[0]]! : ids[da[0]]!;
    bond.ez = { ref: [refBegin, refEnd], cis: da[1] === db[1] };
  }
  // A double bond in a ring of fewer than eight atoms has one geometry only: marks beside it
  // (those of a neighbouring double bond, or a ring-closure mark) say nothing about it.
  const marked = [...mol.bonds()].filter((x) => x.ez);
  if (marked.length) {
    const rings = perceiveRings(mol).filter((r) => r.atoms.length < 8);
    for (const x of marked) if (rings.some((r) => r.bonds.includes(x.id))) x.ez = null;
  }
  return mol;
}

function parseBracket(body: string): ParsedAtom {
  const m = /^(\d+)?([A-Z][a-z]?|[bcnops]|se|te|as|\*)(@{1,2}(?:TH[12]|AL[12]|SP[123]|TB\d+|OH\d+)?)?(H\d*)?([+-]+\d*|[+-]\d+)?(?::(\d+))?$/.exec(body);
  if (!m) throw new Error(`bad bracket atom [${body}]`);
  const [, iso, sym, , h, chg, map] = m;
  const aromatic = /^[a-z]/.test(sym!);
  const element = sym === '*' ? 'C' : aromatic ? sym![0]!.toUpperCase() + sym!.slice(1) : sym!;
  if (sym !== '*' && !elementBySymbol(element)) throw new Error(`unknown element in [${body}]`);
  let charge = 0;
  if (chg) {
    const sign = chg[0] === '+' ? 1 : -1;
    const digits = chg.slice(1).replace(/[+-]/g, '');
    charge = sign * (digits ? Number(digits) : chg.length);
  }
  const chiralMark = /^@{1,2}/.exec(m[3] ?? '')?.[0] as '@' | '@@' | undefined;
  // A mapped atom written as just its element ([C:1], [c:2]) keeps its usual hydrogens, as
  // reaction SMILES are often written: give H, a charge or an isotope to say exactly.
  if (map && !h && !chg && !iso && !chiralMark && (ORGANIC.has(sym!) || AROMATIC_ORGANIC.has(sym!))) {
    return { element, aromatic, bracket: false, hCount: -1, charge: 0, isotope: null, map: Number(map) };
  }
  return {
    ...(map ? { map: Number(map) } : {}),
    ...(sym === '*' ? { any: true } : {}),
    element, aromatic, bracket: true,
    hCount: h ? (h.length > 1 ? Number(h.slice(1)) : 1) : 0,
    charge, isotope: iso ? Number(iso) : null,
    ...(chiralMark ? { chiral: chiralMark } : {}),
  };
}

/**
 * Write a (non-canonical) Kekulé SMILES with its stereochemistry: from the
 * wedges and 2D geometry when the structure has coordinates (as drawn), else
 * as recorded (a parsed SMILES not yet laid out).
 */
export function writeSmiles(mol: Molecule, opts: { geometry?: boolean } = {}): string {
  // SMILES has no abbreviations: a label HexSketch can read (OMe, Boc) is written as its atoms,
  // and only one it cannot read, or a generic R, as "*".
  const m = withLabelsDrawnOut(mol).clone();
  // `geometry: false` keeps the recorded configuration: for a structure read from SMILES and
  // only laid out, whose drawing must not add an E or Z the SMILES left open.
  if ((opts.geometry ?? true) && [...m.atoms()].some((a) => a.x !== 0 || a.y !== 0)) perceiveStereoFromGeometry(m);
  const parts: string[] = [];
  for (const fragment of m.fragments()) parts.push(writeFragment(m, fragment));
  return parts.join('.');
}

/** Parity of the permutation taking `from` to `to` (same members): 0 even, 1 odd. */
function parity(from: readonly AtomId[], to: readonly AtomId[]): number {
  const p = from.map((x) => to.indexOf(x));
  let swaps = 0;
  for (let i = 0; i < p.length; i++) while (p[i] !== i) { const j = p[i]!; [p[i], p[j]] = [p[j]!, p[i]!]; swaps++; }
  return swaps % 2;
}

function writeFragment(mol: Molecule, fragment: AtomId[]): string {
  const start = fragment.reduce((best, a) => (mol.neighbours(a).length < mol.neighbours(best).length ? a : best), fragment[0]!);
  const visited = new Set<AtomId>();
  const ringBonds = new Map<number, number>(); // bond id -> ring label
  const closures = new Map<AtomId, { label: number; bond: number }[]>();
  let nextLabel = 1;

  // First pass: DFS to find ring-closure bonds.
  const order: AtomId[] = [];
  const parentBond = new Map<AtomId, number>();
  // An explicit stack rather than recursion. A structure of ten thousand atoms in a chain -- which
  // is what a language model answered with when it fell into repeating a peptide residue -- recurses
  // once per atom and overflows the stack, and that took down the whole process rather than spoiling
  // the one structure. The order is exactly the recursive one, pre-order with neighbours in
  // incident-bond order, because the ring labels and the written atom order both depend on it.
  const walk = (root: AtomId) => {
    const stack: { atom: AtomId; bonds: readonly BondId[]; next: number }[] = [];
    const open = (a: AtomId) => {
      visited.add(a); order.push(a);
      stack.push({ atom: a, bonds: mol.incidentBonds(a), next: 0 });
    };
    open(root);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      if (top.next >= top.bonds.length) { stack.pop(); continue; }
      const bId = top.bonds[top.next++]!;
      if (bId === parentBond.get(top.atom)) continue;
      const n = mol.otherAtom(mol.bond(bId), top.atom);
      if (visited.has(n)) {
        if (!ringBonds.has(bId)) {
          const label = nextLabel++;
          ringBonds.set(bId, label);
          for (const x of [top.atom, n]) {
            const list = closures.get(x) ?? [];
            list.push({ label, bond: bId });
            closures.set(x, list);
          }
        }
        continue;
      }
      parentBond.set(n, bId);
      open(n);
    }
  };
  walk(start);

  const parentOf = (a: AtomId) => { const b = parentBond.get(a); return b === undefined ? null : mol.otherAtom(mol.bond(b), a); };
  const childBonds = (a: AtomId) => mol.incidentBonds(a).filter((b) => !ringBonds.has(b) && parentBond.get(mol.otherAtom(mol.bond(b), a)) === b);
  const hasH = (a: AtomId) => mol.implicitHydrogens(a) > 0;
  /** A stereocentre whose fourth position is a lone pair (sulfoxide): written like an implicit H. */
  const lonePairCentre = (a: AtomId) => !hasH(a) && (mol.atom(a).chirality?.order.includes(-1) ?? false);

  // Neighbours in the order the SMILES lists them, as the parser reads @/@@:
  // the preceding atom, a bracket H, ring closures, then branches. H is -1.
  const writtenOrder = (a: AtomId): AtomId[] => {
    const p = parentOf(a);
    return [
      ...(p === null ? [] : [p]),
      ...(hasH(a) || lonePairCentre(a) ? [-1] : []),
      ...(closures.get(a) ?? []).map((c) => mol.otherAtom(mol.bond(c.bond), a)),
      ...childBonds(a).map((b) => mol.otherAtom(mol.bond(b), a)),
    ];
  };
  const chiralMark = (a: AtomId): '@' | '@@' | '' => {
    const ch = mol.atom(a).chirality;
    if (!ch) return '';
    const written = writtenOrder(a);
    if (written.length !== ch.order.length || !written.every((x) => ch.order.includes(x))) return '';
    return ch.anticlockwise !== (parity(ch.order, written) === 1) ? '@' : '@@';
  };

  // Double-bond geometry as / and \ on single bonds: tree bonds where there is one, and a
  // ring closure (marked at its opening digit) where that is the only substituent.
  // A mark read from the double-bond atom outward is "/" for a substituent
  // above it; equal readings at both ends mean cis, as the parser takes them.
  const dirs = new Map<BondId, '/' | '\\'>();
  const position = new Map(order.map((a, i) => [a, i]));
  const readsFrom = (b: BondId, x: AtomId) => ringBonds.has(b) // x written first?
    ? position.get(x)! < position.get(mol.otherAtom(mol.bond(b), x))!
    : !(parentOf(x) !== null && parentBond.get(x) === b);
  const upOf = (b: BondId, x: AtomId): boolean | null => {
    const d = dirs.get(b);
    if (!d) return null;
    return readsFrom(b, x) ? d === '/' : d === '\\';
  };
  const setUp = (b: BondId, x: AtomId, up: boolean) => dirs.set(b, (readsFrom(b, x) ? up : !up) ? '/' : '\\');
  for (const b of mol.bonds()) {
    if (b.order !== 2 || !b.ez || !fragment.includes(b.begin) || ezLabel(mol, b.id) === null) continue;
    const subs = (x: AtomId, other: AtomId) => mol.incidentBonds(x)
      .filter((s) => mol.bond(s).order === 1 && mol.otherAtom(mol.bond(s), x) !== other)
      // A bond already marked (for a neighbouring double bond) first, so conjugated marks agree.
      .sort((p, q) => Number(dirs.has(q)) - Number(dirs.has(p)) || Number(ringBonds.has(p)) - Number(ringBonds.has(q)));
    const sa = subs(b.begin, b.end), sb = subs(b.end, b.begin);
    if (!sa.length || !sb.length) continue;
    // ez.cis relates the ref atoms; flip for each end where the chosen substituent is the other one.
    const viaA = sa[0]!;
    let cis = b.ez.cis;
    if (mol.otherAtom(mol.bond(viaA), b.begin) !== b.ez.ref[0]) cis = !cis;
    const upA = upOf(viaA, b.begin) ?? true;
    const pick = sb.find((s) => { const u = upOf(s, b.end); const c = mol.otherAtom(mol.bond(s), b.end) !== b.ez!.ref[1] ? !cis : cis; return u === null || u === (c ? upA : !upA); });
    if (pick === undefined) continue; // conjugated marks already disagree: leave this bond unspecified
    const cisB = mol.otherAtom(mol.bond(pick), b.end) !== b.ez.ref[1] ? !cis : cis;
    if (upOf(viaA, b.begin) === null) setUp(viaA, b.begin, upA);
    if (upOf(pick, b.end) === null) setUp(pick, b.end, cisB ? upA : !upA);
  }

  const bondSym = (order: number) => (order === 2 ? '=' : order === 3 ? '#' : order === 4 ? '$' : '');
  // Built from the last atom back, for the same reason the walk above is not recursive. `order` is
  // the traversal's pre-order, so going through it backwards reaches every atom after its children,
  // and "has this atom been written yet?" -- which decides where a ring bond's symbol goes -- is a
  // comparison of positions in that same order. Each subtree's text is dropped as its parent takes
  // it, so a long chain holds one growing string rather than one per atom.
  const text = new Map<AtomId, string>();
  for (let i = order.length - 1; i >= 0; i--) {
    const a = order[i]!;
    let out = atomToken(mol, a, chiralMark(a));
    for (const c of closures.get(a) ?? []) {
      const lab = c.label < 10 ? String(c.label) : `%${c.label}`;
      // Bond symbol goes on the opening occurrence only.
      const otherWritten = position.get(mol.otherAtom(mol.bond(c.bond), a))! < i;
      out += (otherWritten ? '' : dirs.get(c.bond) ?? bondSym(mol.bond(c.bond).order)) + lab;
    }
    const children = childBonds(a);
    children.forEach((b, idx) => {
      const n = mol.otherAtom(mol.bond(b), a);
      const branch = (dirs.get(b) ?? bondSym(mol.bond(b).order)) + text.get(n)!;
      text.delete(n);
      out += idx < children.length - 1 ? `(${branch})` : branch;
    });
    text.set(a, out);
  }
  return text.get(start)!;
}

function atomToken(mol: Molecule, id: AtomId, chiral: '@' | '@@' | '' = ''): string {
  const a = mol.atom(id);
  // A label that was not drawn out is some group: "*", or [*:1] for R1.
  if (a.label !== null) { const n = /^R(\d+)$/.exec(a.label); return n ? `[*:${n[1]}]` : '*'; }
  const h = mol.implicitHydrogens(id);
  let organicH = -1;
  if (ORGANIC.has(a.element) && a.charge === 0 && a.isotope === null && a.radical === 0) {
    let used = 0;
    for (const b of mol.incidentBonds(id)) used += mol.bond(b).order;
    const v = (DEFAULT_VALENCE[a.element] ?? [0]).find((x) => x >= used) ?? used;
    organicH = v - used;
  }
  if (organicH === h && !chiral) return a.element;
  let t = '[';
  if (a.isotope !== null) t += a.isotope;
  t += a.element + chiral;
  if (h > 0) t += h === 1 ? 'H' : `H${h}`;
  if (a.charge) t += (a.charge > 0 ? '+' : '-') + (Math.abs(a.charge) > 1 ? Math.abs(a.charge) : '');
  return t + ']';
}

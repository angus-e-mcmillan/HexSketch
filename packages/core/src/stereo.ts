import { elementBySymbol } from './elements.ts';
import type { AtomId, BondId, Molecule } from './model.ts';
import { perceiveRings } from './rings.ts';

/**
 * CIP priorities and stereodescriptors.
 *
 * Ranking follows the hierarchical digraph of the CIP rules (rule 1a, atomic
 * number), exploring sphere by sphere with duplicate atoms for multiple bonds
 * and ring closures. That covers the descriptors chemists meet day to day;
 * rule 3 is not implemented, and rules 4 (like/unlike) and 5 (pseudoasymmetry)
 * only as `pseudoLabel` says, so a centre that needs more is left without a
 * descriptor rather than mislabelled.
 */

const H = -1;
const z = (mol: Molecule, id: AtomId) => (id === H ? 1 : elementBySymbol(mol.atom(id).element)?.z ?? 0);

interface Node { atom: AtomId; z: number; dup: boolean; from: AtomId; path: Set<AtomId> }

/** Sulfur or phosphorus beyond its usual valence (sulfoxide, sulfone, phosphoryl). */
function expanded(mol: Molecule, id: AtomId): boolean {
  if (id === H) return false;
  const e = mol.atom(id).element;
  const sum = mol.bondOrderSum(id) + mol.implicitHydrogens(id);
  return ((e === 'S' || e === 'Se') && sum > 2) || ((e === 'P' || e === 'As') && sum > 3);
}

/**
 * How far one ranking may go. In a large fused aromatic system the branches to compare multiply
 * with every sphere (each path round the rings is its own branch), and a ranking that would take
 * seconds is given up: the centre is then left without a descriptor, as a tie is.
 */
const BUDGET = 1_000_000;
let spent = 0;
class TooLarge extends Error {}
/** Counts the rankings given up, so a caller that must not drop a descriptor silently can tell. */
export const cipLimits = { gaveUp: 0, most: 0 };

/** Atomic numbers of duplicates in mancude rings, for the ranking under way (forgotten with `spent`). */
let shared = new Map<AtomId, number | null>();
/** Start counting a ranking. */
function start() { spent = 0; shared = new Map(); }

/**
 * The atomic number of the duplicate a ring atom carries for its ring double bond, where the ring can be
 * drawn both ways (C2 of a pyridine: C=N or C=C): the mean over the atoms the double bond can go to
 * (IUPAC 2013, P-92.1.4.4), so that the ranking does not depend on which way it was drawn. Null for one
 * that stays where it is.
 */
function sharedDuplicate(mol: Molecule, x: AtomId): number | null {
  const known = shared.get(x);
  if (known !== undefined) return known;
  shared.set(x, null);
  const doubleOf = (a: AtomId): AtomId | null => {
    for (const b of mol.incidentBonds(a)) { const bd = mol.bond(b); if (Math.round(bd.order) === 2) return mol.otherAtom(bd, a); }
    return null;
  };
  const own = doubleOf(x);
  if (own === null) return null;
  const zs = new Set([z(mol, own)]), others = mol.neighbours(x).filter((y) => y !== own && doubleOf(y) !== null);
  if (others.every((y) => zs.has(z(mol, y)))) return null;
  const to = [own];
  for (const y of others) {
    // A cycle of double and single bonds in turn, x=own-...=y-x: move them all along, and the bond is x=y.
    const partner = doubleOf(y)!, seen = new Set<AtomId>([x, own, y, partner]);
    let tries = 0;
    const walk = (at: AtomId): boolean => {
      if (++tries > 2000) return false;
      for (const n of mol.neighbours(at)) {
        if (n === partner) return true;
        if (seen.has(n)) continue;
        const d = doubleOf(n);
        if (d === null || seen.has(d)) continue;
        seen.add(n); seen.add(d);
        if (walk(d)) return true;
        seen.delete(n); seen.delete(d);
      }
      return false;
    };
    if (own !== partner && walk(own)) to.push(y);
  }
  const mean = to.length > 1 ? to.reduce((t, y) => t + z(mol, y), 0) / to.length : null;
  shared.set(x, mean);
  return mean;
}

function children(mol: Molecule, n: Node): Node[] {
  if (++spent > BUDGET) throw new TooLarge();
  // A duplicate atom carries phantom substituents (atomic number 0), which carry nothing:
  // expanding phantoms too grew the front threefold per sphere on symmetric rings.
  if (n.dup) return n.z === 0 ? [] : [0, 0, 0].map(() => ({ atom: H, z: 0, dup: true, from: n.atom, path: n.path }));
  if (n.atom === H) return [];
  const out: Node[] = [];
  for (const b of mol.incidentBonds(n.atom)) {
    const bd = mol.bond(b);
    const y = mol.otherAtom(bd, n.atom);
    // No duplicates across a bond to an expanded-octet S or P (S=O, P=O, P=S): IUPAC 2013, P-92.1.4.4.
    const extra = expanded(mol, n.atom) || expanded(mol, y) ? 0 : Math.max(0, Math.round(bd.order) - 1);
    if (y === n.from) {
      // Multiple bond back to the parent: its duplicates hang here.
      for (let i = 0; i < extra; i++) out.push({ atom: y, z: sharedDuplicate(mol, n.atom) ?? z(mol, y), dup: true, from: n.atom, path: n.path });
      continue;
    }
    if (n.path.has(y)) { out.push({ atom: y, z: z(mol, y), dup: true, from: n.atom, path: n.path }); continue; }
    const path = new Set(n.path); path.add(y);
    out.push({ atom: y, z: z(mol, y), dup: false, from: n.atom, path });
    for (let i = 0; i < extra; i++) out.push({ atom: y, z: sharedDuplicate(mol, n.atom) ?? z(mol, y), dup: true, from: n.atom, path: n.path });
  }
  const hs = mol.implicitHydrogens(n.atom);
  for (let i = 0; i < hs; i++) out.push({ atom: H, z: 1, dup: false, from: n.atom, path: n.path });
  return out;
}

/**
 * A node's children in CIP order, highest first. Children of equal atomic
 * number are ordered by their own branches (explored `depth` spheres further),
 * since the hierarchical digraph is compared branch by branch in rank order.
 */
function ranked(mol: Molecule, n: Node, depth: number): Node[] {
  const kids = children(mol, n);
  return kids.sort((p, q) => (q.z !== p.z ? q.z - p.z : depth > 0 ? -compareNodes(mol, p, q, depth) : 0));
}

/** Compare the branches rooted at two nodes, sphere by sphere: positive if a outranks b. */
function compareNodes(mol: Molecule, a: Node, b: Node, depth: number): number {
  if (a.z !== b.z) return a.z - b.z;
  let fa: Node[] = [a], fb: Node[] = [b];
  for (let d = 0; d < depth; d++) {
    // Siblings are ordered with a shallower look-ahead, which keeps the cost bounded.
    const look = Math.min(depth - d - 1, SIBLING_DEPTH);
    const ea = fa.map((n) => ranked(mol, n, look)), eb = fb.map((n) => ranked(mol, n, look));
    for (let i = 0; i < Math.max(ea.length, eb.length); i++) {
      const sa = (ea[i] ?? []).map((n) => n.z), sb = (eb[i] ?? []).map((n) => n.z);
      for (let k = 0; k < Math.max(sa.length, sb.length); k++) {
        // An atom short of four ligands (an alkoxide's oxygen) is made up with phantoms, of atomic number 0.
        const diff = (sa[k] ?? 0) - (sb[k] ?? 0);
        if (diff !== 0) return diff;
      }
    }
    fa = ea.flat(); fb = eb.flat();
    if (!fa.length && !fb.length) return 0;
  }
  return 0;
}

const SIBLING_DEPTH = 12;

/** Compare two branches from `centre`: positive if a outranks b, 0 if indistinguishable. */
function compareBranches(mol: Molecule, centre: AtomId, a: AtomId, b: AtomId): number {
  const root = (x: AtomId): Node => ({ atom: x, z: z(mol, x), dup: false, from: centre, path: new Set([centre, x]) });
  return compareNodes(mol, root(a), root(b), 40);
}

/** Neighbours of `centre` (implicit H as -1), highest priority first; null if any two tie. */
export function cipOrder(mol: Molecule, centre: AtomId, exclude: AtomId[] = []): AtomId[] | null {
  const nbrs: AtomId[] = mol.neighbours(centre).filter((n) => !exclude.includes(n));
  for (let i = 0; i < mol.implicitHydrogens(centre); i++) nbrs.push(H);
  start();
  try {
    const sorted = [...nbrs].sort((p, q) => -compareBranches(mol, centre, p, q));
    for (let i = 0; i + 1 < sorted.length; i++) if (compareBranches(mol, centre, sorted[i]!, sorted[i + 1]!) === 0) return null;
    return sorted;
  } catch (e) {
    if (!(e instanceof TooLarge)) throw e;
    cipLimits.gaveUp++;
    return null;
  } finally {
    if (spent > cipLimits.most) cipLimits.most = spent;
  }
}

function permutationParity(from: AtomId[], to: AtomId[]): number {
  const idx = from.map((x) => to.indexOf(x));
  let swaps = 0;
  const p = [...idx];
  for (let i = 0; i < p.length; i++) while (p[i] !== i) { const j = p[i]!; [p[i], p[j]] = [p[j]!, p[i]!]; swaps++; }
  return swaps % 2;
}

/** R or S for a tetrahedral centre with a recorded configuration, or null. */
export function rsLabel(mol: Molecule, centre: AtomId): 'R' | 'S' | null {
  const ch = mol.atom(centre).chirality;
  if (!ch || ch.order.length !== 4) return null;
  const pri = cipOrder(mol, centre);
  // A sulfoxide or phosphine's lone pair stands where SMILES puts an implicit H, and ranks lowest.
  if (pri && pri.length === 3 && ch.order.includes(H) && mol.implicitHydrogens(centre) === 0) pri.push(H);
  if (!pri || pri.length !== 4) return null;
  // Reference arrangement [d, a, b, c] with "anticlockwise" seen from d is R.
  const ref = [pri[3]!, pri[0]!, pri[1]!, pri[2]!];
  if (new Set(ch.order).size !== 4 || !ch.order.every((x) => ref.includes(x))) return null;
  const odd = permutationParity(ch.order, ref) === 1;
  return ch.anticlockwise !== odd ? 'R' : 'S';
}

/**
 * r or s for a pseudoasymmetric centre (CIP rule 5): two of its branches are the same but for the
 * configurations in them, the nearest centre on one R and on the other S, and the R branch ranks
 * higher. Null for anything else. The 3r of a tropan-3-ol, the 2r and 5s of myo-inositol.
 * Also the two centres across a ring that is alike both ways round: trans-4-methylcyclohexan-1-ol is
 * (1r,4r), the cis one (1s,4s). R or S where like and unlike pairs decide it (rule 4): the 4S of an
 * N-((1r,4S)-4-methylcyclohexyl) amide of a chiral acid.
 */
export function pseudoLabel(mol: Molecule, centre: AtomId): 'r' | 's' | 'R' | 'S' | null {
  const ch = mol.atom(centre).chirality;
  if (!ch || ch.order.length !== 4 || new Set(ch.order).size !== 4) return null;
  const nbrs: AtomId[] = [...mol.neighbours(centre)];
  for (let i = 0; i < mol.implicitHydrogens(centre); i++) nbrs.push(H);
  if (nbrs.length !== 4) return null;
  start();
  let ties: [AtomId, AtomId][] = [];
  let sorted: AtomId[];
  try {
    sorted = [...nbrs].sort((p, q) => -compareBranches(mol, centre, p, q));
    for (let i = 0; i + 1 < sorted.length; i++) if (compareBranches(mol, centre, sorted[i]!, sorted[i + 1]!) === 0) ties.push([sorted[i]!, sorted[i + 1]!]);
  } catch (e) { if (e instanceof TooLarge) { cipLimits.gaveUp++; return null; } throw e; }
  if (ties.length !== 1 || ties[0]!.includes(H)) return null;
  const [a, b] = ties[0]!;
  const found = rankedByConfiguration(mol, centre, a, b);
  if (!found) return null;
  const [hi, lo] = found.high === a ? [a, b] : [b, a];
  const i = sorted.indexOf(a), j = sorted.indexOf(b);
  sorted[Math.min(i, j)] = hi; sorted[Math.max(i, j)] = lo;
  const ref = [sorted[3]!, sorted[0]!, sorted[1]!, sorted[2]!];
  if (!ch.order.every((x) => ref.includes(x))) return null;
  const odd = permutationParity(ch.order, ref) === 1;
  const label = ch.anticlockwise !== odd ? 'R' : 'S';
  return found.rule === 4 ? label : label === 'R' ? 'r' : 's';
}

/**
 * Which of two branches alike but for configuration ranks higher, and by which rule: the fourth (like
 * before unlike: more centres configured as the branch's nearest one) or the fifth (R before S). Null
 * where nothing tells them apart, or it would take ranking several centres at one distance.
 */
function rankedByConfiguration(mol: Molecule, centre: AtomId, a: AtomId, b: AtomId): { high: AtomId; rule: 4 | 5 } | null {
  const rings = perceiveRings(mol).filter((r) => [centre, a, b].every((x) => r.atoms.includes(x)));
  let round: AtomId[] = [];
  if (rings.length === 1) {
    round = rings[0]!.atoms;
    const at = round.indexOf(centre);
    round = [...round.slice(at), ...round.slice(0, at)];
    if (round[1] === b) round = [centre, ...round.slice(1).reverse()];
    if (round[1] !== a || round[round.length - 1] !== b) return null;
  }
  // The configurations along each branch, by distance: round the ring, and in what hangs from it.
  const along = (first: AtomId): ('R' | 'S')[][] | null => {
    const way = round.length ? (first === a ? round : [centre, ...round.slice(1).reverse()]) : [centre];
    const out: ('R' | 'S')[][] = [];
    const seen = new Set<AtomId>(way);
    let front: AtomId[] = round.length ? [] : [first];
    for (let d = 1; d < way.length || front.length; d++) {
      const here: ('R' | 'S')[] = [];
      const next: AtomId[] = [];
      const reach = (x: AtomId) => { for (const y of mol.neighbours(x)) if (!seen.has(y)) { seen.add(y); next.push(y); } };
      if (d < way.length) {
        if (mol.atom(way[d]!).chirality) {
          const l = labelOnTheWay(mol, way.slice(0, d + 1));
          if (!l) return null;
          here.push(l);
        }
        reach(way[d]!);
      }
      for (const x of front) { const l = rsLabel(mol, x); if (l) here.push(l); seen.add(x); reach(x); }
      out.push(here);
      front = next;
    }
    return out;
  };
  const la = along(a), lb = along(b);
  if (!la || !lb) return null;
  let refs: ['R' | 'S', 'R' | 'S'] | null = null;
  for (let d = 0; d < Math.max(la.length, lb.length); d++) {
    const pa = la[d] ?? [], pb = lb[d] ?? [];
    if (!pa.length && !pb.length) continue;
    if (new Set(pa).size !== 1 || new Set(pb).size !== 1 || pa.length !== pb.length) return null;
    if (!refs) { refs = [pa[0]!, pb[0]!]; continue; }
    const like = [pa[0] === refs[0], pb[0] === refs[1]];
    if (like[0] !== like[1]) return { high: like[0] ? a : b, rule: 4 };
  }
  return refs && refs[0] !== refs[1] ? { high: refs[0] === 'R' ? a : b, rule: 5 } : null;
}

/**
 * R or S of the last atom of `way`, a path through a ring, in the digraph of its first: the ways on from
 * it differ, since back the way one came is that first atom itself, and onward a duplicate of it, which
 * carries nothing.
 */
function labelOnTheWay(mol: Molecule, way: AtomId[]): 'R' | 'S' | null {
  const far = way[way.length - 1]!, back = way[way.length - 2]!, ch = mol.atom(far).chirality;
  if (!ch || ch.order.length !== 4) return null;
  const node = (x: AtomId): Node => ({ atom: x, z: z(mol, x), dup: false, from: far, path: new Set(x === back ? [x] : [...way, x]) });
  const nbrs = mol.neighbours(far).map(node);
  for (let i = 0; i < mol.implicitHydrogens(far); i++) nbrs.push(node(H));
  if (nbrs.length !== 4) return null;
  start();
  try {
    nbrs.sort((p, q) => -compareNodes(mol, p, q, 40));
    for (let i = 0; i < 3; i++) if (compareNodes(mol, nbrs[i]!, nbrs[i + 1]!, 40) === 0) return null;
  } catch (e) { if (e instanceof TooLarge) { cipLimits.gaveUp++; return null; } throw e; }
  const ref = [nbrs[3]!, nbrs[0]!, nbrs[1]!, nbrs[2]!].map((n) => n.atom);
  if (!ch.order.every((x) => ref.includes(x))) return null;
  return ch.anticlockwise !== (permutationParity(ch.order, ref) === 1) ? 'R' : 'S';
}

/** E or Z for a double bond with a recorded configuration, or null if not stereogenic. */
export function ezLabel(mol: Molecule, bond: BondId): 'E' | 'Z' | null {
  const b = mol.bond(bond);
  if (b.order !== 2 || !b.ez) return null;
  const pa = cipOrder(mol, b.begin, [b.end]);
  const pb = cipOrder(mol, b.end, [b.begin]);
  if (!pa || !pb || !pa.length || !pb.length || pa[0] === H && pa.length > 1 && false) return null;
  const topA = pa[0]!, topB = pb[0]!;
  // H outranks only a lone pair: =N-H is stereogenic, =CH2 is not.
  if ((topA === H && pa.length > 1) || (topB === H && pb.length > 1)) return null;
  // ez.cis refers to ref atoms; flip once for each end where the top-priority atom is not the ref.
  let cis = b.ez.cis;
  if (topA !== b.ez.ref[0]) cis = !cis;
  if (topB !== b.ez.ref[1]) cis = !cis;
  return cis ? 'Z' : 'E';
}

/**
 * Derive chirality and double-bond configurations from 2D coordinates and
 * wedge/hash bonds, as drawn in the editor. Replaces anything recorded.
 */
export function perceiveStereoFromGeometry(mol: Molecule): void {
  for (const a of mol.atoms()) a.chirality = null;
  for (const a of mol.atoms()) {
    const nbrs = mol.neighbours(a.id);
    if (nbrs.length < 3 || (nbrs.length + mol.implicitHydrogens(a.id) !== 4 && !lonePairCentre(mol, a.id))) continue;
    const zOf = new Map<AtomId, number>();
    let any = false;
    // A wavy bond says the configuration is not known, whatever else is drawn.
    if (mol.incidentBonds(a.id).some((b) => mol.bond(b).display === 'wavy')) continue;
    for (const b of mol.incidentBonds(a.id)) {
      const bd = mol.bond(b);
      const other = mol.otherAtom(bd, a.id);
      const narrowHere = (bd.display === 'wedgeBegin' || bd.display === 'hashBegin') ? bd.begin === a.id
        : (bd.display === 'wedgeEnd' || bd.display === 'hashEnd') ? bd.end === a.id : false;
      if (!narrowHere) continue;
      zOf.set(other, (bd.display.startsWith('wedge') ? 1 : -1) * 0.8);
      any = true;
    }
    if (!any) {
      // A perspective drawing (a sugar's chair, a cage): with no wedge at the atom, a bold bond is
      // towards the viewer and a hashed one away, at both of its ends. ChemDraw reads them so.
      for (const b of mol.incidentBonds(a.id)) {
        const bd = mol.bond(b);
        if (bd.display !== 'bold' && bd.display !== 'hash') continue;
        zOf.set(mol.otherAtom(bd, a.id), (bd.display === 'bold' ? 1 : -1) * 0.8);
        any = true;
      }
    }
    if (!any) continue;
    // Right-handed coordinates: x right, y up (screen y flipped), z toward the viewer.
    // Each bond as a direction of unit length on the page, lifted or dropped by its wedge: a long
    // bond (a bridge drawn across a cage) counts no more than a short one.
    const vec = (id: AtomId) => { const b = mol.atom(id); const dx = b.x - a.x, dy = -(b.y - a.y), len = Math.hypot(dx, dy) || 1; return [dx / len, dy / len, zOf.get(id) ?? 0] as [number, number, number]; };
    const order: AtomId[] = [...nbrs];
    const vs = order.map(vec);
    if (order.length === 3) {
      const unit = vs.map((v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); });
      const h: [number, number, number] = [0, 1, 2].map((k) => -(unit[0]![k]! + unit[1]![k]! + unit[2]![k]!)) as [number, number, number];
      if (Math.hypot(h[0], h[1]) < 1e-6 && Math.abs(h[2]) < 1e-6) continue;
      order.unshift(H);
      vs.unshift(h);
    }
    const [v0, v1, v2, v3] = vs as [number, number, number][];
    const sub = (p: number[], q: number[]) => [p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!];
    const crs = (p: number[], q: number[]) => [p[1]! * q[2]! - p[2]! * q[1]!, p[2]! * q[0]! - p[0]! * q[2]!, p[0]! * q[1]! - p[1]! * q[0]!];
    const dt = (p: number[], q: number[]) => p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!;
    const normal = crs(sub(v2!, v1!), sub(v3!, v1!));
    const centroid = [0, 1, 2].map((k) => (v1![k]! + v2![k]! + v3![k]!) / 3);
    const s = dt(normal, sub(v0!, centroid));
    if (Math.abs(s) < 1e-9) continue;
    a.chirality = { order, anticlockwise: s > 0 };
  }

  for (const b of mol.bonds()) {
    b.ez = null;
    // Crossed or wavy: drawn to say the geometry is not known.
    if (b.order !== 2 || b.display === 'either' || b.display === 'wavy') continue;
    if (inSmallRing(mol, b.begin, b.end)) continue;
    // What is on each end: not the next double bond of an allene (which has no E/Z), and not a
    // dashed bond to a metal, which is no substituent. A wavy bond to one leaves the geometry open.
    const subs = (x: AtomId, other: AtomId) => mol.incidentBonds(x).map((i) => mol.bond(i)).filter((s) => mol.otherAtom(s, x) !== other && s.display !== 'dashed');
    const sa = subs(b.begin, b.end), sb2 = subs(b.end, b.begin);
    if ([...sa, ...sb2].some((s) => s.order !== 1 || s.display === 'wavy')) continue;
    const ra = sa.length ? mol.otherAtom(sa[0]!, b.begin) : undefined;
    const rb = sb2.length ? mol.otherAtom(sb2[0]!, b.end) : undefined;
    if (ra === undefined || rb === undefined) continue;
    const A = mol.atom(b.begin), B = mol.atom(b.end);
    const len2 = (B.x - A.x) ** 2 + (B.y - A.y) ** 2;
    // Normalised cross product; near-collinear substituents carry no geometry.
    const side = (p: AtomId) => {
      const P = mol.atom(p);
      const c = ((B.x - A.x) * (P.y - A.y) - (B.y - A.y) * (P.x - A.x)) / len2;
      return Math.abs(c) < 0.02 ? 0 : Math.sign(c);
    };
    const sideA = side(ra), sideB = side(rb);
    if (!sideA || !sideB) continue;
    b.ez = { ref: [ra, rb], cis: sideA === sideB };
  }
}

/**
 * A centre whose fourth place is a lone pair that does not invert: the sulfur of a sulfoxide,
 * sulfinate or sulfonium, the phosphorus of a phosphine. (An amine's nitrogen inverts.)
 */
function lonePairCentre(mol: Molecule, id: AtomId): boolean {
  const a = mol.atom(id);
  if (mol.neighbours(id).length !== 3 || mol.implicitHydrogens(id) !== 0) return false;
  const sum = mol.bondOrderSum(id);
  if (a.element === 'S' || a.element === 'Se') return (a.charge === 0 && sum === 4) || (a.charge === 1 && sum === 3);
  if (a.element === 'P' || a.element === 'As') return a.charge === 0 && sum === 3;
  return false;
}

/** Is a-b in a ring of fewer than 8 atoms (where E/Z is not cited)? */
function inSmallRing(mol: Molecule, a: AtomId, b: AtomId): boolean {
  const dist = new Map<AtomId, number>([[a, 0]]);
  const q = [a];
  while (q.length) {
    const x = q.shift()!;
    const d = dist.get(x)!;
    if (d >= 7) continue;
    for (const y of mol.neighbours(x)) {
      if (x === a && y === b) continue;
      if (!dist.has(y)) { dist.set(y, d + 1); q.push(y); }
    }
  }
  return (dist.get(b) ?? Infinity) < 7;
}

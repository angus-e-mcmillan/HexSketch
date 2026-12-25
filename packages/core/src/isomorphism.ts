import type { AtomId, BondId, Molecule } from './model.ts';
import { perceiveRings } from './rings.ts';
import { ezLabel, perceiveStereoFromGeometry } from './stereo.ts';
import { parseSmiles } from './smiles.ts';

/**
 * Are two structures the same compound? Compares heavy-atom graphs labelled
 * by element, charge, isotope, radical and total hydrogen count. Bond orders
 * are not compared: with fixed valences they follow from those labels up to
 * resonance, so different Kekulé forms of one aromatic compare equal while
 * genuinely different compounds (which must differ in some H count) do not.
 */
export function sameStructure(a: Molecule, b: Molecule): boolean {
  for (const _ of isomorphisms(a, b)) return true;
  return false;
}

/**
 * A copy with every plain hydrogen that is drawn as an atom counted on its neighbour instead, so that a
 * molecule compares the same however its hydrogens are drawn: at a stereocentre they often are. A
 * hydrogen that says something more stays: an isotope, a charge, H2, a bridging hydride.
 * `keepGeometry` also keeps one that alone gives a double bond its E or Z, on a C=N-H.
 */
export function foldHydrogens(mol: Molecule, opts: { keepGeometry?: boolean } = {}): Molecule {
  const m = mol.clone();
  for (const h of [...m.atoms()]) {
    const nb = m.neighbours(h.id);
    if (h.element !== 'H' || h.label !== null || h.isotope !== null || h.charge !== 0 || h.radical || nb.length !== 1) continue;
    const x = nb[0]!, on = m.atom(x);
    if (on.element === 'H' || on.label !== null || m.bondBetween(h.id, x)!.order !== 1) continue;
    // Geometry given by where this hydrogen is can be given by the other group on the atom, the other way round.
    const ezs = m.incidentBonds(x).map((b) => m.bond(b)).filter((b) => b.ez?.ref.includes(h.id));
    const other = (b: (typeof ezs)[number]) => m.neighbours(x).find((n) => n !== h.id && n !== m.otherAtom(b, x));
    if (opts.keepGeometry && ezs.some((b) => other(b) === undefined)) continue;
    for (const b of ezs) {
      const o = other(b);
      b.ez = o === undefined ? null : { ref: b.ez!.ref.map((r) => (r === h.id ? o : r)) as [AtomId, AtomId], cis: !b.ez!.cis };
    }
    // Two hydrogens on an atom, and it was no stereocentre.
    if (on.chirality) on.chirality = on.chirality.order.includes(-1) ? null : { ...on.chirality, order: on.chirality.order.map((n) => (n === h.id ? -1 : n)) };
    const count = m.implicitHydrogens(x) + 1;
    m.removeAtom(h.id);
    if (m.implicitHydrogens(x) !== count) on.explicitHydrogens = count;
  }
  return m;
}

/**
 * Every atom mapping a -> b under the same labelling as sameStructure. Lazy,
 * so callers can stop at the first mapping that satisfies extra conditions
 * (matching stereodescriptors, for instance).
 *
 * `effort` caps the assignments the search will try. Proving two structures the SAME is quick --
 * the first mapping found ends it -- but proving them DIFFERENT means exhausting the search, and on
 * two seventy-atom molecules that agree nearly everywhere that took three minutes: longer than the
 * answer being marked took to write, and the benchmark marks thousands of answers. The cap is on
 * assignments rather than on a clock so that the same pair always compares the same way, whatever
 * the machine is doing; over it, the search stops and the pair reads as different. Generous enough
 * that no structure this project draws comes near it: the ninety-atom diazonamide answers settle in
 * a few thousand.
 */
export function* isomorphisms(a: Molecule, b: Molecule, effort = 200_000): Generator<Map<AtomId, AtomId>> {
  if (a.atomCount !== b.atomCount || a.bondCount !== b.bondCount) return;
  const label = (m: Molecule, id: AtomId) => {
    const x = m.atom(id);
    return `${x.label ?? x.element}|${x.charge}|${x.isotope ?? ''}|${x.radical}|${m.implicitHydrogens(id)}|${m.neighbours(id).length}`;
  };
  const la = new Map([...a.atoms()].map((x) => [x.id, label(a, x.id)]));
  const lb = new Map([...b.atoms()].map((x) => [x.id, label(b, x.id)]));
  const hist = (m: Map<AtomId, string>) => [...m.values()].sort().join(';');
  if (hist(la) !== hist(lb)) return;

  const aIds = [...a.atoms()].map((x) => x.id);
  // Order atoms so each one (after the first of a component) is adjacent to an earlier one.
  const ordered: AtomId[] = [];
  const seen = new Set<AtomId>();
  for (const s of aIds) {
    if (seen.has(s)) continue;
    const queue = [s]; seen.add(s);
    while (queue.length) {
      const x = queue.shift()!; ordered.push(x);
      for (const n of a.neighbours(x)) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
  }
  const map = new Map<AtomId, AtomId>();
  const used = new Set<AtomId>();
  const bIds = [...b.atoms()].map((x) => x.id);

  const consistent = (x: AtomId, y: AtomId) => {
    for (const nx of a.neighbours(x)) {
      const ny = map.get(nx);
      if (ny !== undefined && !b.bondBetween(y, ny)) return false;
    }
    // Count of already-mapped neighbours must agree both ways.
    let ca = 0, cb = 0;
    for (const nx of a.neighbours(x)) if (map.has(nx)) ca++;
    for (const ny of b.neighbours(y)) if (used.has(ny)) cb++;
    return ca === cb;
  };

  let tried = 0;
  function* solve(k: number): Generator<Map<AtomId, AtomId>> {
    if (k === ordered.length) { yield new Map(map); return; }
    const x = ordered[k]!;
    const mappedNeighbour = a.neighbours(x).find((n) => map.has(n));
    const candidates = mappedNeighbour !== undefined ? b.neighbours(map.get(mappedNeighbour)!) : bIds;
    for (const y of candidates) {
      if (used.has(y) || la.get(x) !== lb.get(y) || !consistent(x, y)) continue;
      if (++tried > effort) return;
      map.set(x, y); used.add(y);
      yield* solve(k + 1);
      map.delete(x); used.delete(y);
    }
  }
  yield* solve(0);
}

/**
 * Are two structures the same stereoisomer: the same compound, with the same
 * configuration at every specified centre and stereogenic double bond (and
 * the same ones specified)? Drawings are read from their wedges and geometry,
 * parsed SMILES from their @/@@ and / \ marks. Compares configurations
 * through the atom mapping, so ring cis/trans counts even where CIP gives no
 * R/S.
 */
export function sameStereoisomer(a: Molecule, b: Molecule, opts: { recorded?: [boolean, boolean] } = {}): boolean {
  // `recorded`: for each, keep the configuration it carries (a SMILES that was only laid out, whose
  // drawing must not count as saying E where the SMILES said nothing).
  const prepare = (m: Molecule, recorded = false) => {
    const c = m.clone();
    if (!recorded && [...c.atoms()].some((x) => x.x !== 0 || x.y !== 0)) perceiveStereoFromGeometry(c);
    // Geometry gives every drawn double bond a configuration; keep the ones that matter.
    for (const bd of c.bonds()) if (bd.ez && ezLabel(c, bd.id) === null) bd.ez = null;
    return c;
  };
  const pa = prepare(a, opts.recorded?.[0]), pb = prepare(b, opts.recorded?.[1]);
  if (sameConfiguration(pa, pb)) return true;
  // An @ or a wedge on an atom that is no stereocentre (C[C@H](C)O) says nothing: without those, again.
  const dropped = [pa, pb].map(dropFalseCentres);
  return dropped.some((n) => n > 0) && sameConfiguration(pa, pb);
}

/** Forget the configuration of atoms where the other one would be the same molecule. Returns how many there were. */
function dropFalseCentres(mol: Molecule): number {
  let dropped = 0, before = -1;
  // One false mark can hide another (two isopropyls, one of them marked): until no more are found.
  while (dropped !== before) {
    before = dropped;
    for (const a of mol.atoms()) if (a.chirality && !isStereocentre(mol, a.id)) { a.chirality = null; dropped++; }
  }
  return dropped;
}

/** The atoms whose recorded configuration means something. */
export function trueStereocentres(mol: Molecule): Set<AtomId> {
  const c = mol.clone();
  dropFalseCentres(c);
  return new Set([...c.atoms()].filter((a) => a.chirality).map((a) => a.id));
}

/** Would the other configuration at this atom make another molecule? */
function isStereocentre(mol: Molecule, id: AtomId): boolean {
  const c = mol.atom(id).chirality;
  if (!c) return false;
  const other = mol.clone();
  other.atom(id).chirality = { ...c, anticlockwise: !c.anticlockwise };
  return !sameConfiguration(mol, other);
}

/** Do these agree at every centre and double bond that has a configuration recorded, under some mapping of one onto the other? */
function sameConfiguration(pa: Molecule, pb: Molecule): boolean {
  const count = (m: Molecule) => `${[...m.atoms()].filter((x) => x.chirality).length}|${[...m.bonds()].filter((x) => x.ez).length}`;
  if (count(pa) !== count(pb)) return false;
  const parity = (from: AtomId[], to: AtomId[]) => {
    const p = from.map((x) => to.indexOf(x));
    let swaps = 0;
    for (let i = 0; i < p.length; i++) while (p[i] !== i) { const j = p[i]!; [p[i], p[j]] = [p[j]!, p[i]!]; swaps++; }
    return swaps % 2;
  };
  for (const map of isomorphisms(pa, pb)) {
    const m = (id: AtomId) => (id === -1 ? -1 : map.get(id)!);
    const chiralOk = [...pa.atoms()].every((x) => {
      if (!x.chirality) return true;
      const y = pb.atom(m(x.id)).chirality;
      const mapped = x.chirality.order.map(m);
      if (!y || !mapped.every((n) => y.order.includes(n))) return false;
      return (x.chirality.anticlockwise !== (parity(mapped, y.order) === 1)) === y.anticlockwise;
    });
    if (!chiralOk) continue;
    const ezOk = [...pa.bonds()].every((x) => {
      if (!x.ez) return true;
      const y = pb.bondBetween(m(x.begin), m(x.end));
      if (!y?.ez) return false;
      const [r0, r1] = y.begin === m(x.begin) ? [m(x.ez.ref[0]), m(x.ez.ref[1])] : [m(x.ez.ref[1]), m(x.ez.ref[0])];
      // Each end where the mapped reference is the other substituent flips cis/trans.
      return (x.ez.cis !== (r0 !== y.ez.ref[0]) !== (r1 !== y.ez.ref[1])) === y.ez.cis;
    });
    if (ezOk) return true;
  }
  return false;
}

/**
 * Atoms of aromatic rings, as drawn in Kekulé form: rings whose every atom has
 * a double bond to a ring atom (fused rings included), or five-membered rings
 * where one N, O or S without one completes the pi system (pyrrole, furan).
 */
function aromaticAtoms(mol: Molecule): Set<AtomId> {
  const rings = perceiveRings(mol);
  const inRing = new Set(rings.flatMap((r) => r.atoms));
  const ringDouble = (a: AtomId) => mol.incidentBonds(a).some((b) => {
    const bd = mol.bond(b);
    return bd.order === 2 && inRing.has(mol.otherAtom(bd, a));
  });
  const out = new Set<AtomId>();
  for (const r of rings) {
    const missing = r.atoms.filter((a) => !ringDouble(a));
    const ok = missing.length === 0 || (r.atoms.length === 5 && missing.length === 1 && ['N', 'O', 'S'].includes(mol.atom(missing[0]!).element));
    if (ok) for (const a of r.atoms) out.add(a);
  }
  return out;
}

/**
 * Every place `pattern` occurs in `target`, as the target atoms and bonds it
 * covers: how "highlight the ester" finds the ester in a drawing. Atoms match
 * by element (abbreviation labels by label), by charge where the pattern has
 * one, and by being aromatic or not; bond orders must agree except between
 * aromatic atoms, so a ring fragment matches whichever Kekulé form the drawing
 * has while "CC(C)C" stays out of the benzene ring. Hydrogen counts are not
 * compared. Distinct atom sets only, at most `limit`.
 */
/**
 * Parse a SMILES fragment to match with substructureMatches, keeping which
 * atoms were written aromatic: in "C(=O)Oc" (an aryl ester) the lone "c" is
 * no ring of its own, so only the spelling says it must be an aromatic atom.
 */
export function parsePattern(smiles: string): Molecule {
  const mol = readPattern(smiles);
  const tokens = smiles.match(/\[[^\]]*\]|Cl|Br|[BCNOSPFI*]|[bcnops]/g) ?? [];
  const atoms = [...mol.atoms()];
  if (tokens.length === atoms.length) {
    const written = new Set<AtomId>();
    tokens.forEach((t, i) => { if (/^\[\d*[a-z]/.test(t) || /^[a-z]/.test(t)) written.add(atoms[i]!.id); });
    if (written.size) writtenAromatic.set(mol, written);
  }
  return mol;
}
const writtenAromatic = new WeakMap<Molecule, Set<AtomId>>();

/**
 * A fragment as written, else forgiven the two slips models make most, each
 * of which would cost a round trip: a ring label left open ("O=C1CC2OCC", a
 * piece cut from a ring), dropped so the rest matches as a chain; and an
 * aromatic piece that cannot take alternating double bonds on its own
 * ("n1ccnc1", "c1ccncc1-c"), read with its atoms aromatic, which matches
 * ring atoms whatever their bond orders.
 */
function readPattern(smiles: string): Molecule {
  try { return parseSmiles(smiles); } catch (first) {
    let text = smiles;
    if (/unclosed ring/i.test((first as Error).message)) {
      text = closeOpenRings(text);
      try { return parseSmiles(text); } catch { /* and perhaps aromatic as well */ }
    }
    // Lowercase atoms (outside brackets, and the first letter inside) as uppercase; parsePattern marks them aromatic.
    const upper = text.replace(/\[([a-z])|(^|[^A-Z[])([bcnops])/g, (m, inBracket?: string, before?: string, atom?: string) => (inBracket ? `[${inBracket.toUpperCase()}` : `${before}${atom!.toUpperCase()}`));
    try { return parseSmiles(upper); } catch { throw first; }
  }
}

/** The SMILES without ring labels that are opened and never closed. */
function closeOpenRings(text: string): string {
  const open = new Map<string, number>();
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '[') depth++;
    else if (ch === ']') depth--;
    else if (depth === 0 && (/\d/.test(ch) || ch === '%')) {
      const label = ch === '%' ? text.slice(i, i + 3) : ch;
      if (open.has(label)) open.delete(label); else open.set(label, i);
      if (ch === '%') i += 2;
    }
  }
  const drop = new Set([...open.values()]);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (drop.has(i)) { if (text[i] === '%') i += 2; continue; }
    out += text[i];
  }
  return out;
}

export function substructureMatches(pattern: Molecule, target: Molecule, limit = 50): { atoms: AtomId[]; bonds: BondId[] }[] {
  return substructureMappings(pattern, target, limit).map(({ atoms, bonds }) => ({ atoms, bonds }));
}

/**
 * As substructureMatches, with each place's atom mapping (pattern atom to
 * target atom); `everyMapping` also keeps the other mappings onto the same
 * atoms (a ring matched turned or flipped), at most `limit` in all.
 */
export function substructureMappings(pattern: Molecule, target: Molecule, limit = 50, everyMapping = false): { atoms: AtomId[]; bonds: BondId[]; map: Map<AtomId, AtomId> }[] {
  if (!pattern.atomCount || pattern.atomCount > target.atomCount) return [];
  const sym = (m: Molecule, id: AtomId) => { const a = m.atom(id); return a.label ?? a.element; };
  // Each pattern atom after the first of its fragment is adjacent to an earlier one.
  const ordered: AtomId[] = [];
  const seen = new Set<AtomId>();
  for (const s of pattern.atoms()) {
    if (seen.has(s.id)) continue;
    const queue = [s.id]; seen.add(s.id);
    while (queue.length) {
      const x = queue.shift()!; ordered.push(x);
      for (const n of pattern.neighbours(x)) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
  }
  const map = new Map<AtomId, AtomId>();
  const used = new Set<AtomId>();
  const found = new Map<string, { atoms: AtomId[]; bonds: BondId[]; map: Map<AtomId, AtomId> }>();
  const aroP = new Set([...aromaticAtoms(pattern), ...(writtenAromatic.get(pattern) ?? [])]), aroT = aromaticAtoms(target);
  const targetIds = [...target.atoms()].map((a) => a.id);

  const fits = (x: AtomId, y: AtomId) => {
    if (sym(pattern, x) !== sym(target, y)) return false;
    const charge = pattern.atom(x).charge;
    if (charge !== 0 && target.atom(y).charge !== charge) return false;
    if (aroP.has(x) !== aroT.has(y)) return false;
    if (target.neighbours(y).length < pattern.neighbours(x).length) return false;
    for (const nx of pattern.neighbours(x)) {
      const ny = map.get(nx);
      if (ny === undefined) continue;
      const tb = target.bondBetween(y, ny);
      if (!tb) return false;
      const aromatic = aroP.has(x) && aroP.has(nx);
      if (!aromatic && tb.order !== pattern.bondBetween(x, nx)!.order) return false;
    }
    return true;
  };
  const solve = (k: number): void => {
    if (found.size >= limit) return;
    if (k === ordered.length) {
      const atoms = [...map.values()].sort((p, q) => p - q);
      const key = everyMapping ? ordered.map((x) => map.get(x)).join(',') : atoms.join(',');
      if (!found.has(key)) {
        const bonds = [...pattern.bonds()].map((b) => target.bondBetween(map.get(b.begin)!, map.get(b.end)!)!.id);
        found.set(key, { atoms, bonds, map: new Map(map) });
      }
      return;
    }
    const x = ordered[k]!;
    const anchor = pattern.neighbours(x).find((n) => map.has(n));
    const candidates = anchor !== undefined ? target.neighbours(map.get(anchor)!) : targetIds;
    for (const y of candidates) {
      if (used.has(y) || !fits(x, y)) continue;
      map.set(x, y); used.add(y);
      solve(k + 1);
      map.delete(x); used.delete(y);
    }
  };
  solve(0);
  return [...found.values()];
}

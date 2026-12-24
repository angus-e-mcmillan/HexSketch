import type { AtomId, BondId, Molecule } from './model.ts';

export interface Ring {
  /** Atoms in cyclic order. */
  atoms: AtomId[];
  /** Bonds in the same cyclic order: bonds[i] joins atoms[i] and atoms[i+1]. */
  bonds: BondId[];
}

/**
 * Smallest ring through every ring bond.
 *
 * For each bond we look for the shortest path between its two atoms that does
 * not use the bond itself; that path plus the bond is the smallest ring the
 * bond belongs to. Duplicates are merged. This is not a full SSSR (it can miss
 * an envelope ring in cage systems) but it is exactly what depiction needs:
 * every ring bond gets the ring it should draw its double bond inside.
 */
export function perceiveRings(mol: Molecule): Ring[] {
  const rings: Ring[] = [];
  const seen = new Set<string>();
  const noWayRound = bridges(mol);

  for (const bond of mol.bonds()) {
    // A bridge has no way round it by definition, so the search below would
    // walk the whole molecule only to come back empty. Skipping it drops
    // nothing: those are exactly the bonds that returned null.
    if (noWayRound.has(bond.id)) continue;
    const path = shortestPathAvoiding(mol, bond.begin, bond.end, bond.id);
    if (!path) continue;
    const key = [...path].sort((a, b) => a - b).join(',');
    if (seen.has(key)) continue;
    seen.add(key);

    const bonds: BondId[] = [];
    for (let i = 0; i < path.length; i++) {
      const a = path[i]!;
      const b = path[(i + 1) % path.length]!;
      bonds.push(mol.bondBetween(a, b)!.id);
    }
    rings.push({ atoms: path, bonds });
  }
  return rings;
}

/**
 * The bonds no ring can pass through. Removing a bridge splits the molecule in
 * two, so no ring contains one. Finding them all costs a single walk, where
 * searching for a way round each in turn costs a walk apiece: on a chain,
 * where every bond is a bridge, that is the difference between a moment and a
 * quarter of an hour.
 */
function bridges(mol: Molecule): Set<BondId> {
  const found = new Set<BondId>();
  const seen = new Map<AtomId, number>(), low = new Map<AtomId, number>();
  let when = 0;
  for (const root of mol.atoms()) {
    if (seen.has(root.id)) continue;
    // Held on a stack rather than in recursion: a chain of fifty thousand
    // atoms would be fifty thousand calls deep and overflow.
    const stack: { at: AtomId; came: BondId | null; bonds: BondId[]; next: number }[] = [];
    seen.set(root.id, when); low.set(root.id, when); when++;
    stack.push({ at: root.id, came: null, bonds: [...mol.incidentBonds(root.id)], next: 0 });
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      if (top.next < top.bonds.length) {
        const bondId = top.bonds[top.next++]!;
        if (bondId === top.came) continue;
        const other = mol.otherAtom(mol.bond(bondId), top.at);
        const already = seen.get(other);
        if (already !== undefined) { low.set(top.at, Math.min(low.get(top.at)!, already)); continue; }
        seen.set(other, when); low.set(other, when); when++;
        stack.push({ at: other, came: bondId, bonds: [...mol.incidentBonds(other)], next: 0 });
      } else {
        stack.pop();
        const under = stack[stack.length - 1];
        if (under && top.came !== null) {
          low.set(under.at, Math.min(low.get(under.at)!, low.get(top.at)!));
          if (low.get(top.at)! > seen.get(under.at)!) found.add(top.came);
        }
      }
    }
  }
  return found;
}

function shortestPathAvoiding(mol: Molecule, from: AtomId, to: AtomId, skip: BondId): AtomId[] | null {
  const prev = new Map<AtomId, AtomId>();
  prev.set(from, from);
  const queue: AtomId[] = [from];
  // Walked with a moving head rather than shift(), which copies the whole
  // queue down by one every time it is called.
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]!;
    if (current === to) break;
    for (const bondId of mol.incidentBonds(current)) {
      if (bondId === skip) continue;
      const next = mol.otherAtom(mol.bond(bondId), current);
      if (prev.has(next)) continue;
      prev.set(next, current);
      queue.push(next);
    }
  }
  if (!prev.has(to)) return null;
  const path: AtomId[] = [];
  for (let a = to; a !== from; a = prev.get(a)!) path.push(a);
  path.push(from);
  return path.reverse();
}

/** Index rings by bond, smallest first, so the depiction can pick the right side. */
export function ringsByBond(rings: readonly Ring[]): Map<BondId, Ring[]> {
  const out = new Map<BondId, Ring[]>();
  for (const ring of rings) {
    for (const b of ring.bonds) {
      const list = out.get(b) ?? [];
      list.push(ring);
      out.set(b, list);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.atoms.length - b.atoms.length);
  return out;
}

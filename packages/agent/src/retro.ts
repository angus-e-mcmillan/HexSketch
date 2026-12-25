import { computeMass, withoutLabels, formatHill, makeShape, smilesAtomMapScopes, type DocObject, type DrawingStyle, type Molecule } from '@hexsketch/core';

/**
 * Retrosynthesis and bookkeeping: the wavy marks that show where a target
 * is disconnected, and the atom count either side of a step, so a missing
 * byproduct or a hydrogen from nowhere is caught before the chemist sees it.
 */

/**
 * A wavy line across each bond named by its atoms' map numbers ([[2, 3]]), as
 * a disconnection is marked.
 *
 * In a scheme every stage has its own map numbers, so a bond is marked in each
 * stage that still has it: the target, and any intermediate drawn further back
 * that the writer mapped as well. A number the writer need only give once is
 * therefore marked wherever it means something, and nowhere it does not.
 */
export function disconnectionMarks(mol: Molecule, style: DrawingStyle, bonds: readonly number[][], color: string | null = null): DocObject[] {
  const scopes = smilesAtomMapScopes(mol);
  if (bonds.length && !scopes.some((s) => s.size)) throw new Error('Disconnections name bonds by their atoms\' map numbers: give the target as SMILES with them, e.g. "c1ccccc1[C:1](=O)[NH:2]C"');
  const L = style.bondLength;
  return bonds.flatMap((pair, i) => {
    const where = `Disconnection ${i + 1}`;
    if (pair.length !== 2) throw new Error(`${where}: name a bond by its two atoms' map numbers, e.g. [1, 2]`);
    const [m1, m2] = pair as [number, number];
    // Where the stage has both atoms but they are not bonded, the writer has named the wrong pair
    // in that stage; it is only an error when no stage has the bond at all.
    let anyAtoms = false;
    const found = scopes.flatMap((scope) => {
      const a = scope.get(m1), b = scope.get(m2);
      if (a === undefined || b === undefined) return [];
      anyAtoms = true;
      return mol.bondBetween(a, b) ? [[a, b] as const] : [];
    });
    if (!found.length) {
      const seen = new Set(scopes.flatMap((scope) => [...scope.keys()]));
      const missing = [m1, m2].filter((n) => !seen.has(n));
      if (missing.length) throw new Error(`${where}: no atom has map number ${missing.join(' or ')}`);
      if (anyAtoms) throw new Error(`${where}: atoms ${m1} and ${m2} are not bonded`);
      throw new Error(`${where}: atoms ${m1} and ${m2} are in different stages, so there is no bond between them to mark`);
    }
    return found.map(([a, b]) => {
      const p = mol.atom(a), q = mol.atom(b);
      const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const n = { x: -(q.y - p.y) / d, y: (q.x - p.x) / d };
      const h = L * 0.6;
      return makeShape('line', [{ x: m.x - n.x * h, y: m.y - n.y * h }, { x: m.x + n.x * h, y: m.y + n.y * h }], { line: 'wavy', color });
    });
  });
}

/**
 * What does not balance across a step: atoms only on the left (lost), only on
 * the right (gained), the gained atoms other than hydrogen (added: a carbon or
 * a nitrogen from nowhere is an error unless a reagent brings it), and the
 * change in charge.
 */
export interface Imbalance { lost: string; gained: string; added: string; charge: number }

export function imbalance(before: Molecule, after: Molecule): Imbalance | null {
  const l = computeMass(before), r = computeMass(after), lc = withoutLabels(l.counts), rc = withoutLabels(r.counts);
  const lost = new Map<string, number>(), gained = new Map<string, number>();
  for (const el of new Set([...lc.keys(), ...rc.keys()])) {
    const d = (lc.get(el) ?? 0) - (rc.get(el) ?? 0);
    if (d > 0) lost.set(el, d);
    else if (d < 0) gained.set(el, -d);
  }
  const charge = r.charge - l.charge;
  if (!lost.size && !gained.size && !charge) return null;
  return { lost: formatHill(lost), gained: formatHill(gained), added: formatHill(new Map([...gained].filter(([el]) => el !== 'H'))), charge };
}

/** The imbalance in words, for a tool result: "H2O on the left is not on the right". */
export function describeImbalance(x: Imbalance): string {
  const parts: string[] = [];
  if (x.lost) parts.push(`${x.lost} on the left is not on the right`);
  if (x.gained) parts.push(`${x.gained} on the right is not on the left`);
  if (x.charge) parts.push(`the charge changes by ${x.charge > 0 ? '+' : ''}${x.charge}`);
  return parts.join('; ');
}

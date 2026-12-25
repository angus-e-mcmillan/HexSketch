import { computeMass, writeSmiles, type Molecule } from '@hexsketch/core';

/**
 * What the status bar says of the structure in hand, and the card behind it:
 * name, formula, masses and SMILES, each a click from the clipboard.
 */
export interface Fact { label: string; text: string }

/** Mass of a proton and of a sodium ion, u: what electrospray usually adds. */
const PROTON = 1.00727646688, SODIUM = 22.98922070;

/** "C9H8O4 · 180.16", or null when there is nothing to weigh. */
export function brief(mol: Molecule): string | null {
  if (!mol.atomCount) return null;
  const m = computeMass(mol);
  const formula = subscripted(m.formula) + m.formulaWithCharge.slice(m.formula.length);
  return m.unweighable.length || !m.formula ? formula || null : `${formula} · ${m.molecularWeight.toFixed(2)}`;
}

/** A formula as it is written: C₉H₈O₄. A mass number, as in [13C], is no count. */
export function subscripted(formula: string): string {
  return formula.replace(/(\[[^\]]*\])|(?<=[A-Za-z\])])(\d+)/g, (_, isotope?: string, n?: string) => isotope ?? [...n!].map((d) => '₀₁₂₃₄₅₆₇₈₉'[Number(d)]).join(''));
}

export function factsOf(mol: Molecule, name: string | null, decimals = 4): Fact[] {
  const m = computeMass(mol);
  const out: Fact[] = [];
  if (name) out.push({ label: 'Name', text: name });
  out.push({ label: 'Formula', text: m.formulaWithCharge });
  if (!m.unweighable.length) {
    const exact = m.monoisotopicMass;
    out.push({ label: 'Mol. weight', text: m.molecularWeight.toFixed(2) }, { label: 'Exact mass', text: exact.toFixed(decimals) });
    // Adducts of one neutral compound; a mixture or a salt has no single one.
    if (!m.charge && mol.fragments().length === 1) out.push({ label: '[M+H]⁺', text: (exact + PROTON).toFixed(decimals) }, { label: '[M+Na]⁺', text: (exact + SODIUM).toFixed(decimals) });
    else if (m.charge) out.push({ label: 'm/z', text: (exact / Math.abs(m.charge)).toFixed(decimals) });
  }
  try { out.push({ label: 'SMILES', text: writeSmiles(mol) }); } catch { /* a label SMILES has no way to write */ }
  return out;
}

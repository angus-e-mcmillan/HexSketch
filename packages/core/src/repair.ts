/**
 * Repairing the SMILES a language model meant to write.
 *
 * Models drawing a mechanism get the chemistry right and the notation wrong, in a small number of
 * ways that recur. Measured over 86 editor calls on mechanism questions, 23 were rejected for the
 * string alone: water written "H2O", a proton "H+", a chloride "Cl-", phosphoryl chloride
 * "P(=O)Cl3"; a map number left outside its brackets, "C:1" for "[C:1]"; a bracket in the wrong
 * order, "[Cl:9-]" for "[Cl-:9]" or "[H2N:1]" for "[NH2:1]"; a charge with no brackets at all.
 *
 * None of these is ambiguous to a chemist, and refusing them teaches the model nothing: it writes
 * the same thing again. So when a SMILES will not parse, each repair below is tried, and if the
 * result parses it is used and what was assumed is reported back, so the chemist can see it.
 *
 * Repairs are only ever applied to a string that has already failed to parse. A valid SMILES is
 * never touched, which matters because some of these rewrites would change the meaning of one:
 * ":" is the aromatic bond in SMILES, and a digit after an element is a ring bond.
 */
import { parseSmiles } from './smiles.ts';

/** Formulas chemists write in a mechanism, with the SMILES each one means. */
const FORMULAS: Record<string, string> = {
  'H2O': 'O', 'H3O+': '[OH3+]', 'OH-': '[OH-]', 'H+': '[H+]', 'H-': '[H-]', 'H2': '[H][H]',
  'HCl': 'Cl', 'HBr': 'Br', 'HI': 'I', 'HF': 'F', 'Cl-': '[Cl-]', 'Br-': '[Br-]', 'I-': '[I-]', 'F-': '[F-]',
  'NH3': 'N', 'NH4+': '[NH4+]', 'NH2-': '[NH2-]', 'CO2': 'O=C=O', 'CO': '[C-]#[O+]', 'SO2': 'O=S=O',
  'N2': 'N#N', 'O2': 'O=O', 'H2O2': 'OO', 'HCN': 'C#N', 'CN-': '[C-]#N', 'H2S': 'S',
  'HNO3': 'O[N+](=O)[O-]', 'H2SO4': 'OS(=O)(=O)O', 'NaH': '[Na+].[H-]', 'NaCl': '[Na+].[Cl-]',
  'KOH': '[K+].[OH-]', 'NaOH': '[Na+].[OH-]', 'H3PO4': 'OP(=O)(O)O', 'CH4': 'C', 'NH2OH': 'NO',
  // Solvents and small reagents models write as formulas in a mechanism.
  'CH3Cl': 'CCl', 'ClCH3': 'CCl', 'CH3I': 'CI', 'ICH3': 'CI', 'CH3Br': 'CBr', 'BrCH3': 'CBr',
  'CH2Cl2': 'ClCCl', 'CHCl3': 'ClC(Cl)Cl', 'CCl4': 'ClC(Cl)(Cl)Cl', 'CH3OH': 'CO', 'MeOH': 'CO',
  'CH3CN': 'CC#N', 'MeCN': 'CC#N', 'EtOH': 'CCO', 'C2H5OH': 'CCO', 'AcOH': 'CC(=O)O', 'CH3COOH': 'CC(=O)O',
  'POCl3': 'O=P(Cl)(Cl)Cl', 'SOCl2': 'O=S(Cl)Cl', 'CS2': 'S=C=S', 'CH2O': 'C=O', 'HCHO': 'C=O',
};

const ELEMENT = '(?:Cl|Br|Si|Se|Sn|Li|Na|Mg|Al|Zn|Cu|Fe|Pd|Pt|Ni|[BCNOPSFIKH])';

/**
 * Apply a rewrite only to the parts of a SMILES outside bracket atoms.
 *
 * Inside brackets the same characters mean other things -- "[NH2+]" is a correct bracket atom and
 * must not be rewritten as though the charge were loose -- so the bracketed runs are held aside.
 */
function outsideBrackets(text: string, fix: (part: string) => string): string {
  return text.split(/(\[[^\]]*\])/).map((part, i) => (i % 2 ? part : fix(part))).join('');
}

/** Each repair: what it is called, and how it rewrites one dot-separated fragment. */
const REPAIRS: { why: string; fix: (s: string) => string }[] = [
  {
    why: 'read a formula as a structure',
    fix: (s) => FORMULAS[s] ?? FORMULAS[s.replace(/\s+/g, '')] ?? s,
  },
  {
    // "[Cl:9-]" and "[H2N:1]": the pieces are right and the order is not.
    why: 'put the pieces of a bracket atom in order',
    fix: (s) => s
      .replace(/\[([A-Za-z][a-z]?)(@{1,2})?(H\d*)?:(\d+)([+-]\d*)\]/g, '[$1$2$3$5:$4]')
      .replace(/\[H(\d*)([A-Z][a-z]?)([^\]]*)\]/g, (m, n, el, rest) => `[${el}H${n}${rest}]`),
  },
  {
    // "[C:8]Hc1ccccc1": the hydrogen count written after the bracket instead of inside it.
    why: 'move a hydrogen count inside its brackets',
    fix: (s) => s.replace(/\[([A-Za-z][a-z]?)((?:@{1,2})?)([^\]]*)\]H(\d*)/g, (m, el, ch, rest, n) => `[${el}${ch}H${n || ''}${rest}]`),
  },
  {
    // "C:1=C:2(Br:3)": a map number needs its atom bracketed.
    why: 'bracket an atom that carries a map number',
    fix: (s) => outsideBrackets(s, (part) => part.replace(new RegExp(`(${ELEMENT})(?::(\\d+))`, 'g'), '[$1:$2]')),
  },
  {
    // "S+(C)C" and "CC(C)(C)+": a charge needs brackets too. Uppercase element symbols cannot run
    // together into another element, so no guard is needed beyond staying out of the brackets.
    why: 'bracket a charged atom',
    fix: (s) => outsideBrackets(s, (part) => part.replace(new RegExp(`(${ELEMENT})([+-]\\d*)`, 'g'), '[$1$2]')),
  },
  {
    // "HN(C)C": an explicit hydrogen, which SMILES writes inside the brackets of its neighbour or
    // as [H]. Dropping it leaves the structure the model meant, since the hydrogen is implicit.
    why: 'drop an explicit hydrogen written outside brackets',
    fix: (s) => outsideBrackets(s, (part) => part.replace(/(^|\.)H(?=[A-Z])/g, '$1')),
  },
  {
    // "P(=O)Cl3": a count after an element, which SMILES would read as a ring bond.
    why: 'expand a formula count into repeated atoms',
    fix: (s) => s.replace(new RegExp(`(${ELEMENT})([2-9])(?![0-9])`, 'g'),
      (m, el, n) => `${'('.repeat(0)}${Array.from({ length: Number(n) - 1 }, () => `(${el})`).join('')}${el}`),
  },
];

export interface Repaired { smiles: string; why: string[] }

/**
 * A SMILES that parses, repaired from one that does not, or null when nothing here helps.
 *
 * Fragments are repaired one at a time, so a string whose only fault is "H2O" in the middle comes
 * back with the rest of it untouched. Every repair is checked by parsing the result: if it still
 * will not parse, the repair is discarded rather than guessed at.
 */
export function repairSmiles(text: string): Repaired | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try { parseSmiles(trimmed); return null; } catch { /* only a broken string is repaired */ }

  const why = new Set<string>();
  const parts = trimmed.split('.').map((part) => {
    const one = part.trim();
    try { parseSmiles(one); return one; } catch { /* this fragment is the broken one */ }
    for (const { why: reason, fix } of REPAIRS) {
      let candidate: string;
      try { candidate = fix(one); } catch { continue; }
      if (candidate === one) continue;
      try { parseSmiles(candidate); } catch { continue; }
      why.add(reason);
      return candidate;
    }
    // Several faults in one fragment: apply every repair and see whether the result reads.
    let all = one;
    for (const { why: reason, fix } of REPAIRS) {
      let next: string;
      try { next = fix(all); } catch { continue; }
      if (next !== all) { all = next; why.add(reason); }
    }
    return all;
  });

  const smiles = parts.join('.');
  if (smiles === trimmed || !why.size) return null;
  try { parseSmiles(smiles); } catch { return null; }
  return { smiles, why: [...why] };
}

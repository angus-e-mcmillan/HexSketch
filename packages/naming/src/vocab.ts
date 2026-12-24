/** Numerical terms and stems used in substitutive nomenclature (IUPAC 2013, P-14.2). */

const UNITS = ['', 'hen', 'do', 'tri', 'tetra', 'penta', 'hexa', 'hepta', 'octa', 'nona'];
const TENS = ['', 'deca', 'icosa', 'triaconta', 'tetraconta', 'pentaconta', 'hexaconta', 'heptaconta', 'octaconta', 'nonaconta'];
const HUNDREDS = ['', 'hecta', 'dicta', 'tricta', 'tetracta', 'pentacta', 'hexacta', 'heptacta', 'octacta', 'nonacta'];
const THOUSANDS = ['', 'kilia', 'dilia', 'trilia', 'tetralia', 'pentalia', 'hexalia', 'heptalia', 'octalia', 'nonalia'];

/** The multiplying prefix for 1-99, as it is written inside a longer term: hen, do ... henicosa ... nonanonaconta. */
function under100(n: number): string {
  if (n === 0) return '';
  if (n < 10) return UNITS[n]!;
  if (n === 10) return 'deca';
  // Eleven is irregular: undeca, not hendeca.
  if (n === 11) return 'undeca';
  if (n < 20) return `${UNITS[n - 10]!}deca`;
  const u = n % 10, t = Math.floor(n / 10);
  if (u === 0) return TENS[t]!;
  const unit = u === 1 ? 'hen' : UNITS[u]!;
  // After a unit, icosa loses its "i" -- tricosa, nonacosa -- but keeps it after hen: henicosa.
  return unit + (t === 2 ? (u === 1 ? 'icosa' : 'cosa') : TENS[t]!);
}

/** Alkane stem for a chain of n carbons: meth, eth, prop, but, pent ... icos, henicos ... */
export function alkaneStem(n: number): string {
  const fixed: Record<number, string> = {
    1: 'meth', 2: 'eth', 3: 'prop', 4: 'but', 5: 'pent', 6: 'hex', 7: 'hept', 8: 'oct', 9: 'non',
    10: 'dec', 11: 'undec', 20: 'icos', 21: 'henicos', 22: 'docos', 30: 'triacont',
  };
  if (fixed[n]) return fixed[n]!;
  // The unit keeps its "a": tetradec, octadec (not tetrdec, octdec).
  if (n < 20) return `${UNITS[n - 10]!}dec`;
  if (n < 100) {
    const u = n % 10, t = Math.floor(n / 10);
    const unit = u === 1 ? 'hen' : UNITS[u]!;
    // After a unit, icosa loses its "i": tricos, tetracos, nonacos.
    return (unit + (t === 2 && u ? 'cosa' : TENS[t]!)).replace(/a$/, '');
  }
  // A hundred and up, the terms are built smallest first and the hundreds and
  // thousands words come last: hectane, henhectane, decahectane, dictane,
  // dotriacontahectane, kiliane. Without these the tens table ran off its end
  // and the name came out as "undefinedane".
  if (n > 9999) throw new Error(`no name for a chain of ${n}: IUPAC numbers stop at 9999`);
  return (under100(n % 100) + HUNDREDS[Math.floor(n / 100) % 10]! + THOUSANDS[Math.floor(n / 1000)]!).replace(/a$/, '');
}

/** di, tri, tetra ... for simple prefixes and suffixes. */
export function multiplier(n: number): string {
  const m: Record<number, string> = {
    1: '', 2: 'di', 3: 'tri', 4: 'tetra', 5: 'penta', 6: 'hexa', 7: 'hepta', 8: 'octa', 9: 'nona', 10: 'deca',
    11: 'undeca', 12: 'dodeca', 13: 'trideca', 14: 'tetradeca', 15: 'pentadeca', 16: 'hexadeca', 17: 'heptadeca', 18: 'octadeca', 19: 'nonadeca', 20: 'icosa',
  };
  return m[n] ?? `${alkaneStem(n)}a`;
}

/** bis, tris, tetrakis ... for complex (parenthesised) prefixes. */
export function complexMultiplier(n: number): string {
  const m: Record<number, string> = { 1: '', 2: 'bis', 3: 'tris', 4: 'tetrakis', 5: 'pentakis', 6: 'hexakis' };
  return m[n] ?? `${multiplier(n)}kis`;
}

export const HALO: Record<string, string> = { F: 'fluoro', Cl: 'chloro', Br: 'bromo', I: 'iodo' };
export const HALIDE: Record<string, string> = { F: 'fluoride', Cl: 'chloride', Br: 'bromide', I: 'iodide' };

const VOWELS = /^[aeiouy]/;

/**
 * Join a parent hydride name and a suffix with IUPAC elision: the final "e"
 * of "-ane/-ene/-yne" is dropped before a suffix beginning with a vowel
 * (propan-2-ol, but keep it before a consonant: ethane-1,2-diol).
 */
export function attachSuffix(parent: string, locants: string, suffix: string): string {
  // The final e goes before a vowel, also inside a closing bracket: spiro[indole-3,4'-piperidin]-2-one.
  const base = !VOWELS.test(suffix) ? parent : parent.endsWith('e') ? parent.slice(0, -1) : parent.endsWith('e]') ? `${parent.slice(0, -2)}]` : parent;
  return locants ? `${base}-${locants}-${suffix}` : `${base}${suffix}`;
}

export function joinLocants(locants: (number | string)[]): string {
  return [...locants].sort(compareLocant).join(',');
}

/** Order locants numerically, with lettered and primed locants after their number (4 < 4a < 5, N after digits). */
export function compareLocant(a: number | string, b: number | string): number {
  const key = (x: number | string) => {
    const s = String(x);
    const m = /^(\d+)([a-z]?)('*)(?:\(\d+\))?$/.exec(s);
    // Primed locants (second ring of an assembly) sort after all unprimed ones.
    if (!m) return [1e6, s.charCodeAt(0), 0, 0] as const;
    // By number first, primed after unprimed of the same number: 2,3',4,4'.
    return [Number(m[1]), m[2] ? m[2].charCodeAt(0) : 0, m[3]!.length, 0] as const;
  };
  const ka = key(a), kb = key(b);
  for (let i = 0; i < 4; i++) if (ka[i] !== kb[i]) return (ka[i] as number) - (kb[i] as number);
  return 0;
}

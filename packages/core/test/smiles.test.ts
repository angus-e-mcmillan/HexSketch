import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSmiles, setSmilesAtomMapScopes, smilesAtomMaps, smilesAtomMapScopes, smilesMappedAtoms, writeSmiles } from '../src/smiles.ts';
import { parsePattern, sameStereoisomer, sameStructure, substructureMatches } from '../src/isomorphism.ts';
import { ezLabel } from '../src/stereo.ts';
import { computeMass } from '../src/formula.ts';
import { layout2D } from '../src/layout.ts';

const CASES: [string, string, string][] = [
  ['aspirin', 'CC(=O)Oc1ccccc1C(=O)O', 'C9H8O4'],
  ['caffeine', 'Cn1cnc2c1c(=O)n(C)c(=O)n2C', 'C8H10N4O2'],
  ['pyrrole', 'c1cc[nH]c1', 'C4H5N'],
  ['pyridine', 'c1ccncc1', 'C5H5N'],
  ['furan', 'c1ccoc1', 'C4H4O'],
  ['thiophene', 'c1ccsc1', 'C4H4S'],
  ['naphthalene', 'c1ccc2ccccc2c1', 'C10H8'],
  ['indole', 'c1ccc2[nH]ccc2c1', 'C8H7N'],
  ['ammonium', '[NH4+]', 'H4N+'],
  ['acetate', 'CC(=O)[O-]', 'C2H3O2-'],
  ['dimethyl sulfone', 'CS(=O)(=O)C', 'C2H6O2S'],
  ['13C methanol', '[13CH3]O', '[13C]H4O'],
  ['chloroform', 'ClC(Cl)Cl', 'CHCl3'],
  ['benzonitrile', 'N#Cc1ccccc1', 'C7H5N'],
  ['L-alanine (stereo ignored)', 'C[C@@H](C(=O)O)N', 'C3H7NO2'],
  ['ring closure %10', 'C%10CCCCC%10', 'C6H12'],
  ['two parts', 'O.O', 'H4O2'],
];

for (const [name, smi, formula] of CASES) {
  test(`parse ${name}`, () => {
    const mol = parseSmiles(smi);
    assert.equal(computeMass(mol).formulaWithCharge, formula);
  });
  test(`round-trip ${name}`, () => {
    const mol = parseSmiles(smi);
    const again = parseSmiles(writeSmiles(mol));
    assert.ok(sameStructure(mol, again), `${smi} -> ${writeSmiles(mol)}`);
  });
}

test('different Kekule forms are the same structure', () => {
  assert.ok(sameStructure(parseSmiles('C1=CC=CC=C1'), parseSmiles('C1C=CC=CC=1')));
  assert.ok(sameStructure(parseSmiles('c1ccc2ccccc2c1'), parseSmiles('C1=CC=C2C=CC=CC2=C1')));
});

test('isomers are not the same structure', () => {
  assert.ok(!sameStructure(parseSmiles('C1=CCC=CC1'), parseSmiles('C1=CC=CCC1')), '1,4- vs 1,3-cyclohexadiene');
  assert.ok(!sameStructure(parseSmiles('CCCO'), parseSmiles('CC(C)O')), 'propanol isomers');
  assert.ok(!sameStructure(parseSmiles('Oc1ccccc1C'), parseSmiles('Oc1ccc(C)cc1')), 'cresol isomers');
  assert.ok(!sameStructure(parseSmiles('CC#C'), parseSmiles('C=C=C')), 'propyne vs allene');
});

test('bad SMILES are rejected with a message', () => {
  assert.throws(() => parseSmiles('C1CC'), /unclosed ring/);
  assert.throws(() => parseSmiles('C[Xx]'), /unknown element/);
  assert.throws(() => parseSmiles('c1cccc1'), /kekulize/);
  assert.throws(() => parseSmiles('CCCC('), /unclosed branch/);
  assert.throws(() => parseSmiles('CC)C'), /unmatched "\)"/);
});

/**
 * The same compound with the same configuration at every recorded centre and
 * double bond, under some atom mapping. Compares the chirality and ez records
 * directly, so it also checks centres CIP leaves unlabelled (ring cis/trans).
 */
async function sameStereo(a: import('../src/model.ts').Molecule, b: import('../src/model.ts').Molecule): Promise<boolean> {
  const { isomorphisms } = await import('../src/isomorphism.ts');
  const parity = (from: number[], to: number[]) => {
    const p = from.map((x) => to.indexOf(x)); let s = 0;
    for (let i = 0; i < p.length; i++) while (p[i] !== i) { const j = p[i]!; [p[i], p[j]] = [p[j]!, p[i]!]; s++; }
    return s % 2;
  };
  const centres = [...a.atoms()].filter((x) => x.chirality).length, bonds = [...a.bonds()].filter((x) => x.ez).length;
  if (centres !== [...b.atoms()].filter((x) => x.chirality).length || bonds !== [...b.bonds()].filter((x) => x.ez).length) return false;
  for (const map of isomorphisms(a, b)) {
    const m = (id: number) => (id === -1 ? -1 : map.get(id)!);
    const chiralOk = [...a.atoms()].every((x) => {
      if (!x.chirality) return true;
      const y = b.atom(m(x.id)).chirality;
      if (!y) return false;
      const mapped = x.chirality.order.map(m);
      if (!mapped.every((n) => y.order.includes(n))) return false;
      return (x.chirality.anticlockwise !== (parity(mapped, y.order) === 1)) === y.anticlockwise;
    });
    const ezOk = [...a.bonds()].every((x) => {
      if (!x.ez) return true;
      const y = b.bondBetween(m(x.begin), m(x.end))!;
      if (!y.ez) return false;
      const [r0, r1] = y.begin === m(x.begin) ? [m(x.ez.ref[0]), m(x.ez.ref[1])] : [m(x.ez.ref[1]), m(x.ez.ref[0])];
      return (x.ez.cis !== (r0 !== y.ez.ref[0]) !== (r1 !== y.ez.ref[1])) === y.ez.cis;
    });
    if (chiralOk && ezOk) return true;
  }
  return false;
}

const STEREO = [
  'C[C@@H](C(=O)O)N', 'C[C@H](C(=O)O)N', 'N[C@@H](C)C(=O)O', '[C@@H](F)(Cl)Br', 'F[C@](Cl)(Br)I',
  'F/C=C/F', 'F/C=C\\F', 'C(/F)=C/F', 'C/C=C/C=C/C', 'C/C=C\\C=C/C', 'OC(=O)/C=C\\C(=O)O',
  'C[C@H]1CC[C@@H](C)CC1', 'C[C@H]1CC[C@H](C)CC1', 'O[C@@H]1[C@H](O)[C@@H](O)[C@H](O)[C@@H](O)[C@H]1O',
  'C[C@@]12CC[C@H]3[C@@H](CC=C4C[C@@H](O)CC[C@]34C)[C@@H]1CC[C@@H]2O',
];

for (const smi of STEREO) {
  test(`stereo survives writing ${smi}`, async () => {
    const { rsLabel, ezLabel } = await import('../src/stereo.ts');
    const mol = parseSmiles(smi);
    const out = writeSmiles(mol);
    assert.ok(await sameStereo(mol, parseSmiles(out)), `${smi} -> ${out}`);
    const labelled = [...mol.atoms()].some((a) => rsLabel(mol, a.id)) || [...mol.bonds()].some((b) => ezLabel(mol, b.id));
    if (labelled) assert.match(out, /@|\/|\\/, `${smi} -> ${out} has no stereo marks`);
  });
  test(`stereo survives drawing and writing ${smi}`, async () => {
    const { layout2D } = await import('../src/layout.ts');
    const mol = parseSmiles(smi);
    layout2D(mol);
    // As the editor holds a drawing: wedges and coordinates, nothing recorded.
    for (const a of mol.atoms()) a.chirality = null;
    for (const b of mol.bonds()) b.ez = null;
    const out = writeSmiles(mol);
    assert.ok(await sameStereo(parseSmiles(smi), parseSmiles(out)), `${smi} -> ${out}`);
  });
}

test('ring cis and trans stay apart through drawing and writing', async () => {
  const { layout2D } = await import('../src/layout.ts');
  const drawn = (smi: string) => { const m = parseSmiles(smi); layout2D(m); for (const a of m.atoms()) a.chirality = null; return writeSmiles(m); };
  const cis = drawn('C[C@H]1CC[C@@H](C)CC1'), trans = drawn('C[C@H]1CC[C@H](C)CC1');
  assert.ok(await sameStereo(parseSmiles('C[C@H]1CC[C@@H](C)CC1'), parseSmiles(cis)), cis);
  assert.ok(await sameStereo(parseSmiles('C[C@H]1CC[C@H](C)CC1'), parseSmiles(trans)), trans);
  assert.ok(!(await sameStereo(parseSmiles(cis), parseSmiles(trans))), `${cis} vs ${trans}`);
});

test('a drawing without wedges writes no tetrahedral stereo', async () => {
  const { layout2D } = await import('../src/layout.ts');
  const mol = parseSmiles('CC(N)C(=O)O');
  layout2D(mol);
  assert.doesNotMatch(writeSmiles(mol), /@/);
});

test('non-stereogenic double bonds get no marks', async () => {
  const { layout2D } = await import('../src/layout.ts');
  for (const smi of ['CC(C)=CC', 'C=CC', 'CC(=O)C']) {
    const mol = parseSmiles(smi);
    layout2D(mol);
    assert.doesNotMatch(writeSmiles(mol), /\/|\\/, smi);
  }
});

test('substructures are found whichever way the double bonds are drawn', async () => {
  const { substructureMatches } = await import('../src/isomorphism.ts');
  const aspirin = parseSmiles('CC(=O)Oc1ccccc1C(=O)O');
  // The acid and the ester both have C(=O)O.
  assert.equal(substructureMatches(parseSmiles('C(=O)O'), aspirin).length, 2);
  // Only the acid's carbon sits on the ring (the ester joins it through O).
  assert.equal(substructureMatches(parseSmiles('OC(=O)c1ccccc1'), aspirin).length, 1);
  assert.equal(substructureMatches(parseSmiles('C1=CC=CC=C1'), aspirin).length, 1);
  assert.equal(substructureMatches(parseSmiles('N'), aspirin).length, 0);
  const m = substructureMatches(parseSmiles('CC(=O)O'), aspirin);
  assert.ok(m.every((x) => x.atoms.length === 4 && x.bonds.length === 3));
  // Chains stay out of aromatic rings; the isobutyl group is found once in ibuprofen.
  const ibuprofen = parseSmiles('CC(C)Cc1ccc(cc1)C(C)C(=O)O');
  assert.equal(substructureMatches(parseSmiles('CC(C)C'), ibuprofen).length, 1);
  assert.equal(substructureMatches(parseSmiles('CC(C)C'), ibuprofen)[0]!.atoms.length, 4);
  // Bond orders count outside rings: the ester's C(=O)OC is not in the acid.
  assert.equal(substructureMatches(parseSmiles('C(=O)OC'), ibuprofen).length, 0);
  // Aspirin's ester oxygen sits on the ring: an aryl ester, not C(=O)OC (aliphatic C).
  assert.equal(substructureMatches(parseSmiles('C(=O)OC'), aspirin).length, 0);
  assert.equal(substructureMatches(parseSmiles('CC(=O)Oc1ccccc1'), aspirin).length, 1);
  // Five-membered heteroaromatics, and fused rings whichever bond the drawing makes double.
  assert.equal(substructureMatches(parseSmiles('c1cc[nH]c1'), parseSmiles('c1ccc2[nH]ccc2c1')).length, 1);
  assert.equal(substructureMatches(parseSmiles('c1ccccc1'), parseSmiles('C1=CC2=CC=CC=C2C=C1')).length, 2);
  // Charges count where the fragment has one.
  assert.equal(substructureMatches(parseSmiles('[O-]'), parseSmiles('CC(=O)[O-]')).length, 1);
  assert.equal(substructureMatches(parseSmiles('[O-]'), parseSmiles('CC(=O)O')).length, 0);
});

test('aromatic carbanions and carbocations kekulize without a pi bond of their own', () => {
  for (const smi of ['[cH-]1cccc1', 'Cc1nn2[c-](C(=O)NC)c(C)n[n+]2c1', '[cH+]1cccccc1']) assert.doesNotThrow(() => parseSmiles(smi), smi);
});

test('a sulfoxide stereocentre survives a round trip: the lone pair stands where an H would', () => {
  for (const smi of ['C[S@](=O)c1ccccc1', 'C[S@@](=O)c1ccccc1', 'O=[S@]1OCCS1']) {
    const mol = parseSmiles(smi);
    const s = [...mol.atoms()].find((a) => a.element === 'S' && a.chirality)!;
    assert.ok(s, `${smi}: chirality recorded`);
    assert.equal(writeSmiles(parseSmiles(writeSmiles(mol))), writeSmiles(mol), smi);
  }
});

test('atom-map numbers name atoms; a mapped bare element keeps its hydrogens', () => {
  const m = parseSmiles('[OH-:1].[CH3:2][Br:3]');
  assert.deepEqual([...smilesAtomMaps(m).keys()], [1, 2, 3]);
  assert.equal(m.atom(smilesAtomMaps(m).get(3)!).element, 'Br');
  // [C:1] as reaction SMILES write it: a methyl, not a bare carbon; H, charge or isotope given are kept exactly.
  assert.equal(computeMass(parseSmiles('[C:1][C:2](=[O:3])O')).formula, computeMass(parseSmiles('CC(=O)O')).formula);
  assert.equal(computeMass(parseSmiles('[CH2:1]=[CH2:2]')).formula, 'C2H4');
  assert.equal(writeSmiles(parseSmiles('[O-:1][C:2]')), '[O-]C');
  assert.deepEqual([...smilesAtomMaps(parseSmiles('CCO')).keys()], []);
  assert.throws(() => parseSmiles('[C:1][C:1]'), /used twice/);
});

test('a highlight fragment forgives a ring label left open and an aromatic piece that cannot kekulize alone', () => {
  // Each slip cost a model on the benchmark a round trip (the tool call failed and was made again).
  assert.equal(substructureMatches(parsePattern('n1ccnc1'), parseSmiles('Cc1ncc[nH]1')).length, 1);
  assert.equal(substructureMatches(parsePattern('[NH1]1CCN'), parseSmiles('C1CNCCN1C')).length, 2);
  assert.equal(substructureMatches(parsePattern('O=C1CC2OCC'), parseSmiles('O=C1C[C@@H]2OCC(c3ccccc3)N[C@H]2C1')).length, 1);
  assert.equal(substructureMatches(parsePattern('c1ccncc1-c'), parseSmiles('c1ccc(-c2ccncc2)cc1')).length, 0, 'read, though it is not there');
  assert.throws(() => parsePattern('C(=O'), /./, 'still an error when nothing can be made of it');
});

test('"*" is some group: read as R, written back as *', () => {
  const mol = parseSmiles('*c1ccccc1');
  assert.deepEqual([...mol.atoms()].map((a) => a.label).filter(Boolean), ['R']);
  assert.equal(writeSmiles(mol), '*C1=CC=CC=C1');
  const mapped = parseSmiles('[*:1]CC[*:2]');
  assert.deepEqual([...mapped.atoms()].map((a) => a.label).filter(Boolean), ['R1', 'R2']);
  assert.equal(writeSmiles(mapped), '[*:1]CC[*:2]');
});

test('a laid-out SMILES can be written with what it said, not what its layout shows', () => {
  for (const smiles of ['CC=CCC', 'CC(=O)N=NC(C)=O', 'C/C=C\\C', 'C/C=C/C', 'C[S@](=O)CC']) {
    const mol = parseSmiles(smiles);
    layout2D(mol);
    const out = writeSmiles(mol, { geometry: false });
    assert.equal(/[\\/]/.test(out), /[\\/]/.test(smiles), `${smiles} -> ${out}: E/Z only where it was given`);
    assert.equal(/@/.test(out), /@/.test(smiles), `${smiles} -> ${out}`);
  }
  // Read as a drawing, the same layout does say trans.
  const drawn = parseSmiles('CC=CCC');
  layout2D(drawn);
  assert.match(writeSmiles(drawn), /[\\/]/);
});

test('a direction mark on a ring-closure bond is read, and written when it is the only substituent', () => {
  const ez = (s: string) => { const mol = parseSmiles(s); return [...mol.bonds()].filter((b) => b.order === 2).map((b) => ezLabel(mol, b.id)); };
  assert.deepEqual(ez('F/C=C/1.F1'), ['E']);
  assert.deepEqual(ez('F/1.C1=C/F'), ['E']);
  assert.deepEqual(ez('C1=C/CCCCCCCC/1'), ['E']);
  assert.deepEqual(ez('C1=C\\CCCCCCCC/1'), ['Z']);
  for (const s of ['C1=C/CCCCCCCC/1', 'C1=C\\CCCCCCCC/1', 'C\\1CCCCCCCC/C=C/1', 'CC1=C/CCCCCCCC\\C=C(C)\\CCC/1']) {
    const mol = parseSmiles(s);
    const out = writeSmiles(mol);
    assert.ok(sameStereoisomer(mol, parseSmiles(out)), `${s} -> ${out}`);
  }
});

test('every element to oganesson is read', () => {
  for (const s of ['[240Np]', '[239Am]', '[Pu+4]', '[Og]', 'F[Pu](F)(F)F']) assert.ok(parseSmiles(s).atomCount >= 1, s);
  assert.equal(computeMass(parseSmiles('O=[Pu]=O')).formula, 'O2Pu');
});

test('a structure far too large to recurse over is still written', () => {
  // A model answering the peptide question fell into repeating one residue and sent a chain of
  // 10,245 atoms. Writing it recursed once per atom, overflowed the stack, and killed the whole
  // process -- so a single spoiled answer stopped a run of 828 from being marked at all. The
  // writer walks the structure with its own stack now, and the size a chemist's machine runs out
  // of memory at is the only limit left.
  const chain = 'C'.repeat(20000);
  const mol = parseSmiles(chain);
  assert.equal([...mol.atoms()].length, 20000);
  const out = writeSmiles(mol);
  assert.equal(out, chain, 'a plain chain should be written back exactly as it came');
  // Branches and rings use the same walk, so a long chain carrying both is the case that would
  // catch an order or ring-label difference between the two traversals.
  const mixed = `${'C'.repeat(5000)}C1CC(CC1)${'C(C)'.repeat(2000)}O`;
  const back = writeSmiles(parseSmiles(mixed));
  assert.equal([...parseSmiles(back).atoms()].length, [...parseSmiles(mixed).atoms()].length);
});

test('a map number belongs to its own stage: scopes keep the stages apart', () => {
  const one = parseSmiles('[OH-:1].[CH3:2][Br:3]');
  // A structure read from one SMILES is one scope, and the flat view is that scope.
  assert.equal(smilesAtomMapScopes(one).length, 1);
  assert.deepEqual([...smilesAtomMaps(one).keys()], [1, 2, 3]);
  assert.deepEqual([...smilesMappedAtoms(one)].sort(), [...smilesAtomMaps(one).values()].sort());

  // A scheme's stages repeat their numbers -- that is what mapping a reaction means -- so they
  // are recorded stage by stage. The flat view keeps the first stage's atom for each number.
  const scheme = parseSmiles('CO.CBr');
  const [a, b, c, d] = [...scheme.atoms()].map((x) => x.id);
  setSmilesAtomMapScopes(scheme, [new Map([[1, a!], [2, b!]]), new Map([[1, c!], [2, d!]])]);
  assert.equal(smilesAtomMapScopes(scheme).length, 2);
  assert.equal(smilesAtomMaps(scheme).get(1), a);
  assert.equal(smilesAtomMapScopes(scheme)[1]!.get(1), c);
  // Every stage's mapped atoms, not just the first: what must not be abbreviated away.
  assert.deepEqual([...smilesMappedAtoms(scheme)].sort(), [a, b, c, d].sort());

  // Within one SMILES a repeat is still a mistake: there is no way to tell which atom is meant.
  assert.throws(() => parseSmiles('[CH3:1][CH2:1]O'), /atom map number 1 is used twice/);
});

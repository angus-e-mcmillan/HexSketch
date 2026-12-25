/** A compound found by name in PubChem. */
export interface FoundStructure { query: string; name: string; smiles: string; formula: string; iupac?: string; pubchem: string }

/**
 * Look a compound up by name, code or CAS number in PubChem (the US National
 * Library of Medicine's open chemistry database), which answers browsers and
 * servers alike. Throws, with words for the model, when it isn't there.
 */
export async function findStructure(query: string, fetchImpl: typeof fetch = fetch): Promise<FoundStructure> {
  const q = query.trim();
  if (!q) throw new Error('Give a name to look up');
  const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(q)}/property/IsomericSMILES,MolecularFormula,IUPACName,Title/JSON`;
  const r = await fetchImpl(url);
  if (r.status === 404) throw new Error(`PubChem has no compound called "${q}". Try another name, a code or the CAS number, or write the SMILES if you are sure of it.`);
  if (!r.ok) throw new Error(`PubChem did not answer (${r.status}): try again in a moment`);
  const body = await r.json() as { PropertyTable?: { Properties?: { CID: number; SMILES?: string; IsomericSMILES?: string; MolecularFormula?: string; IUPACName?: string; Title?: string }[] } };
  // PubChem now answers IsomericSMILES as "SMILES"; older answers used the name asked for.
  const p = body.PropertyTable?.Properties?.[0];
  const smiles = p?.SMILES ?? p?.IsomericSMILES;
  if (!p || !smiles) throw new Error(`PubChem has no structure for "${q}"`);
  return { query: q, name: p.Title ?? q, smiles, formula: p.MolecularFormula ?? '', ...(p.IUPACName ? { iupac: p.IUPACName } : {}), pubchem: `https://pubchem.ncbi.nlm.nih.gov/compound/${p.CID}` };
}

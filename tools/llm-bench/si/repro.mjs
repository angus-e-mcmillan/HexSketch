/**
 * Reproducibility: asked the same question three times, does the model give the same answer?
 *
 * Score variance over repeats is one view of it, but a coarse one -- two different wrong answers
 * can both score zero and look perfectly stable. So agreement is measured on the answers
 * themselves, atom by atom: three answers agree when each reads as the same compound as the first,
 * by graph isomorphism rather than by string, since the same molecule has many SMILES.
 *
 * Reported per model and condition: the share of questions whose three answers are one compound,
 * the share whose three answers earn the same marks, and the spread of the paper's total.
 */
import { readFileSync } from 'node:fs';
import { readStructure } from '/home/user/HexSketch/packages/agent/src/index.ts';
import { sameStructure } from '/home/user/HexSketch/packages/core/src/isomorphism.ts';

const dir = '/home/user/HexSketch/tools/llm-bench/';
const CONDS = ['name', 'smiles', 'smiles-tools', 'hexsketch'];
const runs = process.argv.slice(2);
const cache = new Map();
async function mol(s) {
  if (!s) return null;
  if (!cache.has(s)) cache.set(s, readStructure(s).then((r) => r.mol).catch(() => null));
  return cache.get(s);
}
const out = [];
for (const run of runs) {
  const recs = readFileSync(`${dir}out/${run}/records.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => !r.error);
  const model = JSON.parse(readFileSync(`${dir}results/${run}.json`, 'utf8')).model;
  const by = new Map();
  for (const r of recs) {
    const k = `${r.id}|${r.condition}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  const row = { run, model, conds: {} };
  for (const c of CONDS) {
    let same = 0, sameMarks = 0, n = 0, answered = 0;
    for (const [k, rs] of by) {
      if (!k.endsWith(`|${c}`) || rs.length < 3) continue;
      n++;
      if (new Set(rs.map((r) => r.marks ?? 0)).size === 1) sameMarks++;
      const answers = rs.map((r) => r.answer).filter(Boolean);
      if (answers.length < rs.length) continue;      // an unanswered repeat is not agreement
      answered++;
      const ms = await Promise.all(answers.map(mol));
      if (ms.some((m) => !m)) continue;
      if (ms.every((m) => sameStructure(m, ms[0]))) same++;
    }
    row.conds[c] = { n, answered, sameCompound: same, sameMarks,
      pctSame: n ? Math.round(100 * same / n) : 0, pctMarks: n ? Math.round(100 * sameMarks / n) : 0 };
  }
  out.push(row);
}
console.log(JSON.stringify(out, null, 1));

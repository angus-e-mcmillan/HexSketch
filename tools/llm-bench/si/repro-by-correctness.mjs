/* Agreement between repeats, split by whether the model got the question right.
   A model that answers correctly repeats itself trivially, so the question is whether the drawing
   makes a model consistent when it is WRONG -- consistency that is not just correctness. */
import { readFileSync } from 'node:fs';
import { readStructure } from '/home/user/HexSketch/packages/agent/src/index.ts';
import { sameStructure } from '/home/user/HexSketch/packages/core/src/isomorphism.ts';
const dir = '/home/user/HexSketch/tools/llm-bench/';
const C = ['name', 'smiles', 'smiles-tools', 'hexsketch'];
const cache = new Map();
const mol = async (s) => { if (!s) return null; if (!cache.has(s)) cache.set(s, readStructure(s).then((r) => r.mol).catch(() => null)); return cache.get(s); };
for (const run of process.argv.slice(2)) {
  const by = new Map();
  for (const l of readFileSync(`${dir}out/${run}/records.jsonl`, 'utf8').trim().split('\n')) {
    const r = JSON.parse(l); if (r.error) continue;
    const k = `${r.id}|${r.condition}`; if (!by.has(k)) by.set(k, []); by.get(k).push(r);
  }
  const out = {};
  for (const c of C) {
    const tally = { wrong: [0, 0], right: [0, 0] };
    for (const [k, rs] of by) {
      if (!k.endsWith(`|${c}`) || rs.length < 3) continue;
      const answers = rs.map((r) => r.answer).filter(Boolean);
      const everRight = rs.some((r) => (r.marks ?? 0) > 0);
      const bucket = everRight ? 'right' : 'wrong';
      tally[bucket][1]++;
      if (answers.length < rs.length) continue;
      const ms = await Promise.all(answers.map(mol));
      if (ms.some((m) => !m)) continue;
      if (ms.every((m) => sameStructure(m, ms[0]))) tally[bucket][0]++;
    }
    out[c] = tally;
  }
  const pct = (t) => (t[1] ? Math.round(100 * t[0] / t[1]) : 0);
  console.log(run.replace('v3-', '').padEnd(24)
    + C.map((c) => `${pct(out[c].wrong)}% (${out[c].wrong[1]})`).join('  ').padEnd(46)
    + ' | right: ' + C.map((c) => `${pct(out[c].right)}%`).join(' '));
}

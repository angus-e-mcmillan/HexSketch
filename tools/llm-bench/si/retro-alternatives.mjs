/* Zero-scored retrosynthesis answers that could still be right.
   A one-step coupling loses at most a small molecule, so the proposed precursors must carry every
   heavy atom of the target between them. Answers that do are possible alternative disconnections
   and want a chemist; answers that do not cannot make the target at all. */
import { readFileSync } from 'node:fs';
import { analyze } from '/home/user/HexSketch/packages/agent/src/index.ts';
const dir = '/home/user/HexSketch/tools/llm-bench/';
const qs = new Map(readFileSync(dir + 'questions-final.jsonl', 'utf8').trim().split('\n')
  .map((l) => JSON.parse(l)).map((q) => [q.id, q]));
const counts = async (s) => {
  const f = (await analyze(s)).formula;
  const out = {};
  for (const [, el, n] of f.matchAll(/([A-Z][a-z]?)(\d*)/g)) if (el) out[el] = (out[el] ?? 0) + (n ? +n : 1);
  return out;
};
const seen = new Set(); const rows = [];
for (const run of ['v3-gemini-sameprompt', 'v3-glm-5-3-flash', 'v3-deepseek-v4-1-flash', 'v3-gpt-6-luna', 'v3-claude-haiku-5-5']) {
  for (const l of readFileSync(`${dir}out/${run}/records.jsonl`, 'utf8').trim().split('\n')) {
    const r = JSON.parse(l);
    const q = qs.get(r.id);
    if (r.error || q.type !== 'retrosynthesis' || (r.marks ?? 0) > 0 || !r.answer) continue;
    const key = `${r.id}|${r.answer}`; if (seen.has(key)) continue; seen.add(key);
    try {
      const t = await counts(q.given[0]);
      const a = await counts(r.answer);
      // Heavy atoms only: hydrogens move freely in a condensation.
      const missing = Object.entries(t).filter(([el, n]) => el !== 'H' && (a[el] ?? 0) < n);
      rows.push({ id: r.id, model: run.replace('v3-', ''), ok: missing.length === 0, missing, answer: r.answer });
    } catch { /* unparseable answers are already counted elsewhere */ }
  }
}
const plausible = rows.filter((r) => r.ok);
console.log(`zero-scored retrosynthesis answers that parse: ${rows.length}`);
console.log(`of those, carrying every heavy atom of the target (possible alternatives): ${plausible.length}`);
for (const r of plausible) console.log(`   ${r.id}  ${r.model}\n      ${r.answer}`);

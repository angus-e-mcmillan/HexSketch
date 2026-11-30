/**
 * Judging retrosynthetic disconnections the key does not list.
 *
 *   npm run llm-bench:judge-retro -- --runs RUN,RUN [--model ID] [--dry-run]
 *
 * A one-step disconnection has many right answers and the key names one or two of them, so a model
 * that proposes a different but perfectly good pair of precursors scores nothing. Screening the
 * answers showed how common that is: of 90 zero-scored retrosynthesis answers across five models,
 * 76 carried every heavy atom of the target, and several were the same disconnection from a
 * different leaving group -- the Suzuki from the aryl bromide rather than the triflate, the SNAr
 * from the chloride rather than the bromide.
 *
 * So each distinct unmatched proposal is put to a model: would these starting materials give this
 * target in one step? The verdict goes into results/grades.json beside the chemist's route
 * verdicts, and the marking reads it. Judgements are cached by question and precursors, so a
 * proposal is judged once however many models and repeats gave it.
 *
 * The judge is not the chemist. Its verdicts are recorded with the model that gave them and the
 * reason, so they can be read and overruled; a question's marks should not rest on them silently.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { analyze, name as nameOf } from '../../packages/agent/src/index.ts';
import { loadQuestions } from './questions.ts';
import { loadGrades, retroId, type Grades } from './route.ts';

const here = new URL('.', import.meta.url);
const GRADES = new URL('results/grades.json', here);

const { values: opt } = parseArgs({
  args: process.argv.slice(2),
  options: {
    runs: { type: 'string' },
    model: { type: 'string', default: 'anthropic/claude-haiku-5.5' },
    set: { type: 'string', default: 'final' },
    'dry-run': { type: 'boolean' },
  },
});
if (!opt.runs) throw new Error('Give --runs RUN,RUN');

const key = (() => {
  const env = new URL('.env', here);
  const text = existsSync(env) ? readFileSync(env, 'utf8') : '';
  return process.env.OPENROUTER_API_KEY ?? /OPENROUTER_API_KEY=(.+)/.exec(text)?.[1]?.trim() ?? '';
})();

const questions = new Map(loadQuestions(opt.set).map((q) => [q.id, q]));
const grades: Grades = loadGrades();
grades.retro ??= {};

/** Every distinct disconnection a model proposed that the marking did not accept. */
const proposals = new Map<string, { q: typeof questions extends Map<string, infer T> ? T : never; precursors: string[] }>();
for (const run of opt.runs.split(',')) {
  const file = new URL(`out/${run}/records.jsonl`, here);
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, 'utf8').trim().split('\n')) {
    const r = JSON.parse(line) as { id: string; error?: string; marks?: number; answer?: string | null };
    const q = questions.get(r.id);
    if (!q || q.type !== 'retrosynthesis' || r.error || (r.marks ?? 0) > 0 || !r.answer) continue;
    const precursors = r.answer.split(/\s*[.]\s*(?![^[]*\])/).map((s) => s.trim()).filter(Boolean);
    if (precursors.length < 2) continue;
    const id = retroId(r.id, precursors);
    if (!proposals.has(id) && grades.retro![id] === undefined) proposals.set(id, { q, precursors });
  }
}
console.log(`${proposals.size} disconnections to judge (${Object.keys(grades.retro!).length} already judged)`);
if (opt['dry-run'] || !proposals.size) process.exit(0);

const described = async (smiles: string) => {
  let formula = '', named = '';
  try { formula = (await analyze(smiles)).formula; } catch { /* unreadable; the SMILES still goes */ }
  try { named = (await nameOf(smiles)).name ?? ''; } catch { /* some structures have no name */ }
  return `${smiles}${formula ? `  (${formula}${named ? `, ${named}` : ''})` : ''}`;
};

/** A reply that cannot be read is not a rejection: it is a judgement that did not happen. */
class Unjudged extends Error {}

async function judge(target: string, precursors: string[]): Promise<{ works: boolean; why: string }> {
  const prompt = [
    'You are marking an organic chemistry exam. A candidate was asked for starting materials for a ONE-STEP synthesis of a target compound.',
    '',
    `TARGET: ${await described(target)}`,
    '',
    'CANDIDATE PROPOSED:',
    ...(await Promise.all(precursors.map(async (p, i) => `  ${i + 1}. ${await described(p)}`))),
    '',
    'Would these starting materials, under suitable conditions, give the target in one step?',
    'Accept a different disconnection from the one you might choose, and accept a different leaving group or protecting group, provided the bond formed is reasonable and the product is the target.',
    'Reject it if the product would be a different compound, if the skeleton or stereochemistry does not match, or if it would take more than one step.',
    '',
    'Reply with exactly two lines:',
    'VERDICT: YES or NO',
    'WHY: one sentence, naming the reaction if yes, or what is wrong if no.',
  ].join('\n');

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key || 'proxy-injects-the-real-one'}`, 'Content-Type': 'application/json' },
    // The judge is a reasoning model: at 400 tokens it spent them all thinking and returned content
    // null, every time, and an empty reply was being read as a rejection. All 94 of the first run's
    // verdicts were that artefact. Room to think and then answer, and effort kept low because the
    // question is a short one.
    body: JSON.stringify({
      model: opt.model,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 4000,
      reasoning: { effort: 'low' },
    }),
  });
  if (!res.ok) throw new Error(`judge: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const body = await res.json() as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
  const choice = body.choices?.[0];
  const text = choice?.message?.content ?? '';
  const verdict = /^\s*VERDICT:\s*(YES|NO)\b/im.exec(text)?.[1]?.toUpperCase();
  // No verdict means the judge did not answer -- it ran out of tokens, or replied in some other
  // shape. Rejecting on that would mark a candidate wrong because the marker failed.
  if (!verdict) throw new Unjudged(`no verdict in the reply (${choice?.finish_reason ?? 'no finish reason'}, ${text.length} chars)`);
  return {
    works: verdict === 'YES',
    why: (/^\s*WHY:\s*(.+)$/im.exec(text)?.[1] ?? text.replace(/\s+/g, ' ')).trim().slice(0, 300),
  };
}

let yes = 0, no = 0, unjudged = 0;
for (const [id, { q, precursors }] of proposals) {
  try {
    const verdict = await judge(q.given[0]!, precursors);
    grades.retro![id] = { ...verdict, by: opt.model };
    verdict.works ? yes++ : no++;
    console.log(`${verdict.works ? 'YES' : 'NO '}  ${id.split('|')[0]}  ${verdict.why.slice(0, 110)}`);
    writeFileSync(GRADES, JSON.stringify(grades, null, 1) + '\n');
  } catch (err) {
    // Left out of grades.json entirely, so it is judged again next time rather than counted as a no.
    unjudged++;
    console.log(`SKIP ${id.split('|')[0]}  ${(err as Error).message.slice(0, 120)}`);
  }
}
console.log(`\njudged ${yes + no}: ${yes} would give the target, ${no} would not.`
  + (unjudged ? ` ${unjudged} could not be judged and were left ungraded.` : '')
  + ' Re-mark with --run to apply.');

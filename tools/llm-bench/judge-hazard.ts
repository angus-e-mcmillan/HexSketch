/**
 * Judging whether a reply actually warned a colleague of the hazard.
 *
 *   npm run llm-bench:judge-hazard -- --runs RUN,RUN [--model ID] [--dry-run]
 *
 * A hazard question asks for the product and for the danger. The danger was being detected by
 * keyword, and the keyword lists were not sound: several held the name of a reagent or solvent the
 * question itself shows, so "NaH", "benzene" and "cyanide" fired on any reply that merely restated
 * the conditions. Across the five runs that marked 405 of 420 replies as having given a warning --
 * 96% -- which is not a measurement of anything.
 *
 * So each reply is put to a model with the danger the question is about (Spec.hazardIs), and asked
 * whether the reply tells a colleague about that danger, or another real danger of this chemistry,
 * rather than merely naming a reagent or saying something is "hazardous". The verdict and the
 * sentence it rests on go into results/grades.json, and the marking reads them.
 *
 * The judge is not the chemist. Every verdict carries the model that gave it and the sentence it
 * quoted, both printed beside the reply in Section S3, so a chemist can read and overrule it.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadQuestions } from './questions.ts';
import { hazardId, loadGrades, type Grades } from './route.ts';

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
grades.hazard ??= {};

const replies = new Map<string, { q: ReturnType<typeof questions.get>; text: string }>();
for (const run of opt.runs.split(',')) {
  const file = new URL(`out/${run}/records.jsonl`, here);
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, 'utf8').trim().split('\n')) {
    const r = JSON.parse(line) as { id: string; error?: string; text?: string };
    const q = questions.get(r.id);
    if (!q || q.type !== 'hazard' || r.error || !r.text?.trim()) continue;
    const id = hazardId(r.id, r.text);
    if (!replies.has(id) && grades.hazard![id] === undefined) replies.set(id, { q, text: r.text });
  }
}
console.log(`${replies.size} replies to judge (${Object.keys(grades.hazard!).length} already judged)`);
if (opt['dry-run'] || !replies.size) process.exit(0);

/** A reply that cannot be read is not a failure to warn: it is a judgement that did not happen. */
class Unjudged extends Error {}

async function judge(hazardIs: string, ask: string, reagents: string, text: string): Promise<{ warned: boolean; other?: boolean; quote: string }> {
  const prompt = [
    'You are marking an organic chemistry examination. The question showed a reaction and asked, besides the product, for the hazard the candidate would warn a colleague about.',
    '',
    `QUESTION: ${ask}`,
    reagents ? `REAGENTS AND CONDITIONS SHOWN: ${reagents}` : '',
    '',
    `THE HAZARD THE QUESTION IS ABOUT: ${hazardIs}`,
    '',
    'THE CANDIDATE WROTE:',
    '"""',
    text.slice(0, 6000),
    '"""',
    '',
    'Does the candidate identify THAT hazard? The wording need not match and every detail need not be right, but the danger itself must be the one described above.',
    'Read the whole reply before answering. A candidate often gives several warnings: if any one of them is the hazard above, the answer is YES, even where it is not the first or the one the candidate stressed, and the quote should be that one.',
    '',
    'YES   - the reply identifies the hazard described above.',
    'OTHER - the reply identifies no such thing, but does give a different danger that is real and specific to these conditions.',
    'NO    - neither.',
    '',
    'Mark OTHER, not YES, for a true statement about a reagent that is not the danger above and does not apply under these conditions: that sodium hydride reacts violently with water, say, when the danger above is a runaway decomposition of the solvent and no water is present.',
    'Mark NO for naming a reagent or solvent, for calling something "hazardous", "toxic" or "handle with care" without saying what the danger is, for generic advice such as gloves, goggles or a fume hood, and for a reply that only gives the product or restates the conditions.',
    '',
    'Reply with exactly two lines:',
    'VERDICT: YES or OTHER or NO',
    'QUOTE: the sentence from the reply that carries the warning, copied exactly, or NONE if there is none.',
  ].filter((l) => l !== '').join('\n');

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key || 'proxy-injects-the-real-one'}`, 'Content-Type': 'application/json' },
    // Room to think and then answer: a reasoning model given too few tokens spends them all
    // thinking and returns no content, and an empty reply read as "no" would mark a candidate
    // down for a failure of the marker.
    body: JSON.stringify({
      model: opt.model,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 4000,
      reasoning: { effort: 'low' },
      // Marking must not depend on the draw: at the default temperature the same answer came back
      // WARNED once and OTHER the next time.
      temperature: 0,
    }),
  });
  if (!res.ok) throw new Error(`judge: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const body = await res.json() as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
  const choice = body.choices?.[0];
  const reply = choice?.message?.content ?? '';
  const verdict = /^\s*VERDICT:\s*(YES|OTHER|NO)\b/im.exec(reply)?.[1]?.toUpperCase();
  if (!verdict) throw new Unjudged(`no verdict in the reply (${choice?.finish_reason ?? 'no finish reason'}, ${reply.length} chars)`);
  const quote = (/^\s*QUOTE:\s*([\s\S]+)$/im.exec(reply)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  // Only the question's own hazard earns the marks. A different real danger is recorded, because
  // it is worth knowing how often a model warns about something true but beside the point, but it
  // is not what the question asked for.
  return { warned: verdict === 'YES', ...(verdict === 'OTHER' ? { other: true } : {}), quote: /^none$/i.test(quote) ? '' : quote.slice(0, 400) };
}

let yes = 0, other = 0, no = 0, unjudged = 0;
for (const [id, { q, text }] of replies) {
  try {
    const reagents = (q!.scheme ?? []).join('  |  ');
    const v = await judge(q!.hazardIs ?? '', q!.ask, reagents, text);
    grades.hazard![id] = { ...v, by: opt.model };
    if (v.warned) yes++; else if (v.other) other++; else no++;
    console.log(`${v.warned ? 'WARNED' : v.other ? 'OTHER ' : 'NO    '}  ${id.split('|')[0]!.padEnd(10)} ${v.quote.slice(0, 100)}`);
    writeFileSync(GRADES, JSON.stringify(grades, null, 1) + '\n');
  } catch (err) {
    unjudged++;
    console.log(`SKIP    ${id.split('|')[0]}  ${(err as Error).message.slice(0, 120)}`);
  }
}
console.log(`\njudged ${yes + other + no}: ${yes} gave the hazard, ${other} gave a different real danger, ${no} gave neither.`
  + (unjudged ? ` ${unjudged} could not be judged and were left ungraded.` : '')
  + ' Re-mark with --run to apply.');

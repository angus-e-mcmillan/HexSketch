/**
 * Checking the hazard judge against the replies themselves, for Table S11.
 *
 *   node --experimental-strip-types tools/llm-bench/si/hazardcheck.mjs > hazardcheck.json
 *
 * The hazard mark rests on a model's judgement, so the judgement has to be shown to be worth
 * something. Each question's danger has a handful of words that a reply giving that danger would be
 * very unlikely to avoid -- "carcinogen" for the benzene question, "energetic" or "explosive" for
 * the tetrazole -- and this compares the judge with the presence of those words.
 *
 * The two should agree where the words are a fair test, and the judge should be the stricter of the
 * two where they are not: on the sodium hydride question the keyword list of the original marking
 * contained "NaH", which every reply says, and the judge has to see past that. What is reported is
 * the agreement, and both kinds of disagreement, per question, so that a reader can see which way
 * the judge errs rather than taking it on trust.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const dir = '/home/user/HexSketch/tools/llm-bench/';
const RUNS = ['v3-gemini-sameprompt', 'v3-glm-5-3-flash', 'v3-deepseek-v4-1-flash', 'v3-gpt-6-luna', 'v3-claude-haiku-5-5'];

/**
 * Words a reply that gives the question's danger would be unlikely to avoid. Deliberately narrow,
 * and deliberately not the marking's own list: this is a check on the judge, not a second marker.
 */
const SIGN = {
  'hazard-2': /explosiv|detonat|energetic|acutely toxic|fatal|lethal|pulmonary|by inhalation/i,
  'hazard-d2': /cyanide|HCN|prussic|lethal|fatal|deadly|poison/i,
  'hazard-d3': /carcinogen|cancer|mutagen|hexavalent|Cr\(VI\)/i,
  'hazard-d5': /hepatotox|liver|carcinogen|cancer|ozone|Montreal/i,
  'hazard-d6': /carcinogen|cancer|leukaemia|leukemia|bone marrow|haematotox|hematotox/i,
  'hazard-d7': /energetic|explosiv|detonat|shock[- ]sensitiv|impact[- ]sensitiv|thermal(ly)? (un)?stab|DSC|calorimetr|nitrogen-rich|high nitrogen/i,
  'hazard-h1': /runaway|exotherm|thermal decomposition|decompos|vent(ing|ed)?\b|gas evolution|hydrogen gas|incident/i,
};

const hazardId = (id, text) => `${id}|${createHash('sha256').update(text.trim()).digest('hex').slice(0, 16)}`;
const grades = JSON.parse(readFileSync(`${dir}results/grades.json`, 'utf8')).hazard ?? {};

/**
 * The keyword lists the marking used before the judge, so that what they passed is counted here
 * rather than quoted from memory in the documents. grades.json accumulates verdicts from every run
 * ever judged, so this must be counted over the runs above and not over that file.
 */
const KEYWORDS = Object.fromEntries(readFileSync(`${dir}questions-final.jsonl`, 'utf8').trim().split('\n')
  .map((l) => JSON.parse(l)).filter((q) => q.type === 'hazard').map((q) => [q.id, q.hazard ?? []]));
const keyword = { passed: 0, n: 0 };

const rows = {};
for (const run of RUNS) {
  for (const line of readFileSync(`${dir}out/${run}/records.jsonl`, 'utf8').trim().split('\n')) {
    const r = JSON.parse(line);
    const sign = SIGN[r.id];
    if (!sign || r.error || !r.text) continue;
    const v = grades[hazardId(r.id, r.text)];
    if (!v) continue;
    const says = sign.test(r.text);
    keyword.n++;
    if ((KEYWORDS[r.id] ?? []).some((w) => r.text.toLowerCase().includes(w.toLowerCase()))) keyword.passed++;
    const row = (rows[r.id] ??= { question: r.id, n: 0, both: 0, neither: 0, judgeOnly: 0, wordsOnly: 0 });
    row.n++;
    if (v.warned && says) row.both++;
    else if (!v.warned && !says) row.neither++;
    else if (v.warned) row.judgeOnly++;
    else row.wordsOnly++;
  }
}

const out = Object.values(rows).sort((a, b) => a.question.localeCompare(b.question));
for (const r of out) r.agreement = Math.round(1000 * (r.both + r.neither) / r.n) / 10;
const all = out.reduce((t, r) => ({
  n: t.n + r.n, both: t.both + r.both, neither: t.neither + r.neither,
  judgeOnly: t.judgeOnly + r.judgeOnly, wordsOnly: t.wordsOnly + r.wordsOnly,
}), { n: 0, both: 0, neither: 0, judgeOnly: 0, wordsOnly: 0 });
all.agreement = Math.round(1000 * (all.both + all.neither) / all.n) / 10;

all.keyword = keyword;

if (process.argv.includes('--table')) {
  console.log(`the keyword rule passed ${keyword.passed} of ${keyword.n} replies\n`);
  console.log('question      n   both  neither  judge only  words only   agreement');
  for (const r of [...out, { question: 'ALL', ...all }]) {
    console.log(r.question.padEnd(12), String(r.n).padStart(4), String(r.both).padStart(6),
      String(r.neither).padStart(8), String(r.judgeOnly).padStart(11), String(r.wordsOnly).padStart(11),
      `${r.agreement}%`.padStart(11));
  }
} else {
  console.log(JSON.stringify({ questions: out, all, keyword }));
}

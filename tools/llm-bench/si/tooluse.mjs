/**
 * Use of the HexSketch tools, for Tables S8 and S9.
 *
 *   node --experimental-strip-types tools/llm-bench/si/tooluse.mjs > tooluse.json
 *
 * The toolkit is the same in both tool-bearing channels but for two tools: the channel without an
 * editor cannot be shown anything and has nothing to read back, so `show_in_sketcher` and
 * `read_sketcher` are withheld from it and the other six are identical. Comparing how the remaining
 * six are called is therefore a fair question: what does a model do differently when it can draw?
 *
 * Rates are calls per response, not per question, since a response may call a tool many times. A
 * call is counted as failed when the toolkit returned an error to the model; the reason is not
 * recorded in these runs, only the fact.
 */
import { readFileSync } from 'node:fs';
import { pageTools } from '../../../packages/hexsketch/src/toolkit.ts';

const dir = '/home/user/HexSketch/tools/llm-bench/';
const RUNS = [
  ['v3-gemini-sameprompt', 'gemini-3.1-flash-lite'],
  ['v3-glm-5-3-flash', 'glm-5.3-flash'],
  ['v3-deepseek-v4-1-flash', 'deepseek-v4.1-flash'],
  ['v3-gpt-6-luna', 'gpt-6-luna'],
  ['v3-claude-haiku-5-5', 'claude-haiku-5.5'],
];
const CONDS = ['smiles-tools', 'hexsketch'];
const TYPES = ['reaction', 'multistep', 'mechanism', 'retrosynthesis', 'route', 'structure', 'analysis', 'hazard'];
/** Held back from the channel without an editor; see conditions.ts. */
const EDITOR_ONLY = new Set(['show_in_sketcher', 'read_sketcher']);

/** One line each, written here rather than taken from the schema prose, which runs to paragraphs. */
const WHAT = {
  show_in_sketcher: 'Draw in the editor: replace the structure, highlight atoms or groups, label them, or lay out a scheme or mechanism',
  read_sketcher: 'Read back what is in the editor, as name, SMILES, formula and mass',
  find_structure: 'Look a compound up by name in PubChem',
  name_structure: 'Generate the IUPAC name of a structure',
  analyze_structure: 'Name, SMILES, formula, masses and elemental analysis of a structure',
  validate_structure: 'Check a SMILES before presenting it: unreadable strings, bad valences, names given as structures',
  compare_structures: 'Are two structures the same compound, and the same stereoisomer?',
  convert_structure: 'Convert between SMILES, molfile, CDXML and a HexSketch link',
};

const tools = pageTools().map((t) => t.name);
const type = {};
for (const line of readFileSync(`${dir}questions-final.jsonl`, 'utf8').trim().split('\n')) {
  const q = JSON.parse(line);
  type[q.id] = q.type;
}

const zero = () => Object.fromEntries(tools.map((t) => [t, { calls: 0, failed: 0 }]));
const byCond = Object.fromEntries(CONDS.map((c) => [c, { responses: 0, tools: zero() }]));
const byModel = {}, byType = {};

for (const [run, label] of RUNS) {
  for (const line of readFileSync(`${dir}out/${run}/records.jsonl`, 'utf8').trim().split('\n')) {
    const r = JSON.parse(line);
    if (r.error || !CONDS.includes(r.condition)) continue;
    const slots = [byCond[r.condition],
      (byModel[`${label}|${r.condition}`] ??= { responses: 0, tools: zero() }),
      (byType[`${type[r.id]}|${r.condition}`] ??= { responses: 0, tools: zero() })];
    for (const s of slots) {
      s.responses++;
      for (const t of r.tools) {
        if (!s.tools[t.name]) continue;
        s.tools[t.name].calls++;
        if (t.error) s.tools[t.name].failed++;
      }
    }
  }
}

const rate = (s, t) => (s.responses ? Math.round(100 * s.tools[t].calls / s.responses) / 100 : 0);
const fail = (s, t) => (s.tools[t].calls ? Math.round(1000 * s.tools[t].failed / s.tools[t].calls) / 10 : null);

console.log(JSON.stringify({
  tools: tools.map((t) => ({
    name: t, what: WHAT[t] ?? '', editorOnly: EDITOR_ONLY.has(t),
    ...Object.fromEntries(CONDS.map((c) => [c, { rate: rate(byCond[c], t), calls: byCond[c].tools[t].calls, failed: fail(byCond[c], t) }])),
  })),
  conditions: CONDS,
  responses: Object.fromEntries(CONDS.map((c) => [c, byCond[c].responses])),
  models: RUNS.map(([, label]) => ({
    model: label,
    ...Object.fromEntries(CONDS.map((c) => [c, Object.fromEntries(tools.map((t) => [t, rate(byModel[`${label}|${c}`], t)]))])),
  })),
  types: TYPES.map((ty) => ({
    type: ty,
    ...Object.fromEntries(CONDS.map((c) => [c, Object.fromEntries(tools.map((t) => [t, rate(byType[`${ty}|${c}`], t)]))])),
  })),
  /** The one failure worth naming on its own: drawing a mechanism in the editor. */
  showByType: Object.fromEntries(TYPES.map((ty) => {
    const s = byType[`${ty}|hexsketch`];
    return [ty, { calls: s.tools.show_in_sketcher.calls, failed: fail(s, 'show_in_sketcher') }];
  })),
  showByModel: Object.fromEntries(RUNS.map(([, label]) => {
    const s = byModel[`${label}|hexsketch`];
    return [label, { calls: s.tools.show_in_sketcher.calls, failed: fail(s, 'show_in_sketcher') }];
  })),
}));

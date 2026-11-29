/**
 * How a question is put to a model, with HexSketch and without, in two places.
 *
 * Through OpenRouter, for any model:
 *
 * smiles     Without HexSketch: the chemist types the question and pastes the
 *            structures as SMILES, with the reagents written out. No tools.
 *            The model answers in text.
 * hexsketch  With HexSketch, as on hexsketch.com: the question is typed in
 *            the chat beside the editor, which holds the chemist's drawing.
 *            The model gets HexSketch's own system prompt, its tools, and the
 *            drawing as HexSketch describes it with each message; it answers
 *            in the chat and draws in the editor with show_in_sketcher. The
 *            tools run here exactly as the website runs them (apps/web/src/chat.ts),
 *            against a stand-in editor that keeps the current drawing.
 *
 * Inside Claude Code, for Claude's own models on the subscription Claude Code
 * runs on: cc-plain, cc-hexsketch and cc-drawn, described at CLAUDE_CODE below.
 * The comparison that matters there is cc-plain against cc-drawn: the question
 * typed, and the question drawn in HexSketch the way a chemist hands it over.
 */
import { readFileSync } from 'node:fs';
import { analyze, compare, convert, drawingSummary, link, name, readStructure, validate } from '../../packages/agent/src/index.ts';
import { findStructure, pageTools, prepare, prepareSteps, safetyOf, textOf, PAGE_INSTRUCTIONS, SHOWN_NEXT, type FunctionTool, type Show } from '../../packages/hexsketch/src/toolkit.ts';
import { ANSWER_FORMAT, type Question } from './questions.ts';

export type Condition = 'smiles' | 'smiles-tools' | 'name' | 'molfile' | 'selfies' | 'hexsketch' | 'cc-plain' | 'cc-name' | 'cc-hexsketch' | 'cc-drawn';
/**
 * The four conditions an OpenRouter run compares: the question with the structures as SMILES, with
 * them named, and drawn on hexsketch.com. Two typed channels rather than one, because SMILES alone
 * is not how most chemists would hand a structure over, and which typed channel you pick changes
 * the answer -- see README.md, "The channel the structure arrives on". `molfile` and `selfies` are
 * still available with --conditions; both were measured and both are worse than either default.
 *
 * `smiles-tools` is the control that tells the other three apart. The HexSketch condition hands the
 * model three things at once -- the drawing, HexSketch's instructions and its eight tools -- while
 * the typed conditions get no tools at all, so a win could be any of the three and the run could
 * not say which. `smiles-tools` is the typed question, word for word as `smiles` sends it, with
 * HexSketch's checking tools (name, analyze, validate, compare, convert, find) and neither editor
 * nor drawing. HexSketch above it is the drawing; HexSketch level with it is the toolkit, and the
 * drawing is worth less than the headline says.
 */
export const CONDITIONS: Condition[] = ['smiles', 'smiles-tools', 'name', 'hexsketch'];
export const ALL_CONDITIONS: Condition[] = ['smiles', 'smiles-tools', 'name', 'molfile', 'selfies', 'hexsketch', 'cc-plain', 'cc-name', 'cc-hexsketch', 'cc-drawn'];
/**
 * The Claude Code conditions: the model runs inside Claude Code itself
 * (claude -p), on the subscription Claude Code runs on rather than through
 * OpenRouter, with every built-in tool, skill, setting and MCP server taken
 * away. Both get the same words -- the question as a chemist types it, with
 * the SMILES and the reagents -- so the only difference between them is
 * whether HexSketch's connector is attached.
 *
 *   cc-plain       Claude Code with no tools at all.
 *   cc-name        The same, with each structure as its name rather than its SMILES, and still no
 *                  tools: the named channel, so the subscription can run the same three-way the
 *                  OpenRouter conditions do.
 *   cc-hexsketch   Claude Code with HexSketch's connector and nothing else,
 *                  run from this checkout, so a change to HexSketch is in the
 *                  next run without deploying anything.
 *   cc-drawn       The same connector, with the question as a chemist using
 *                  HexSketch hands it over: what they type, and a link to what
 *                  they drew. The model has to read the drawing through
 *                  HexSketch to see it at all. Against cc-plain it measures
 *                  HexSketch as a chemist uses it; against cc-hexsketch, what
 *                  drawing the question rather than typing it changes.
 */
export const CLAUDE_CODE: Condition[] = ['cc-plain', 'cc-name', 'cc-hexsketch', 'cc-drawn'];
/** The two conditions a Claude Code run compares unless told otherwise: the question typed, and drawn. */
/** The three a Claude Code run compares unless told otherwise: typed, named, and drawn. The same
 * three channels an OpenRouter run compares, so the two surfaces answer the same question. */
export const CLAUDE_CODE_PAIR: Condition[] = ['cc-plain', 'cc-name', 'cc-drawn'];

/** What each condition is called in a report, so four columns can be told apart. */
export const CONDITION_NAME: Record<Condition, string> = {
  smiles: 'Without HexSketch',
  'smiles-tools': "Without HexSketch, with HexSketch's tools",
  name: 'Without HexSketch, structures named',
  molfile: 'Without HexSketch, structures as molfiles',
  selfies: 'Without HexSketch, structures as SELFIES',
  hexsketch: 'With HexSketch',
  'cc-plain': 'Claude Code, no tools',
  'cc-name': 'Claude Code, structures named',
  'cc-hexsketch': 'Claude Code with HexSketch',
  'cc-drawn': 'Claude Code with HexSketch, question drawn',
};

/** The system prompt without HexSketch: neutral, so only HexSketch's own instructions differ. */
const PLAIN_SYSTEM = 'You are an expert chemist helping a colleague. Answer their question about the structures they give you.';
/**
 * The control's system prompt. It must teach the same checking discipline PAGE_INSTRUCTIONS does --
 * a model given tools it is not told to use would lose to HexSketch for the wrong reason -- while
 * saying nothing about drawing, an editor or a picture. What is left out is exactly the drawing.
 */
const TOOLS_SYSTEM = [
  PLAIN_SYSTEM,
  '',
  '- You have HexSketch\'s chemistry tools, but no editor and no drawing: they answer in text.',
  '- Check every SMILES you write against the name and formula a tool returns for it, rather than trusting what you wrote: validate_structure reads it and reports unreadable SMILES, rings that cannot be kekulized and atoms over their valence; name_structure and analyze_structure give the name, formula and what the structure contains; compare_structures says whether two are the same compound and what differs.',
  '- For a named compound (a drug, a development code, a natural product, a CAS number), call find_structure, which looks it up in PubChem, rather than writing its SMILES from memory.',
  '- When a result lists hazards, flag each danger to the user in a few words. They are screening rules: do not lecture, and do not refuse ordinary chemistry because of them.',
].join('\n');

export interface Opening { system: string; user: string; tools: FunctionTool[] }

/** What the model is given first, in each condition. */
/**
 * A structure as SELFIES, from the table built beside this file. SELFIES exists so that every
 * string decodes to a valid molecule, which is a property for a model writing a structure rather
 * than one reading it: it runs 3.7 times longer than the same SMILES here, and no chemist sends it.
 * It is offered to find out whether a notation a model cannot misread is easier or harder to read.
 * Rebuild the table when the questions change; a structure missing from it falls back to its SMILES.
 */
const SELFIES: Record<string, string> = JSON.parse(readFileSync(new URL('selfies.json', import.meta.url), 'utf8'));
const asSelfies = (smiles: string): string => SELFIES[smiles] ?? smiles;

/** A structure as HexSketch's namer says it; its SMILES where no name can be given. */
async function named(smiles: string): Promise<Given> {
  try {
    const n = await name(smiles);
    return n.name ? { text: n.name, label: 'Name' } : { text: smiles, label: 'SMILES' };
  } catch { return { text: smiles, label: 'SMILES' }; }
}

/** A structure as it is handed over, and the word for what it is: a name where one can be given. */
type Given = { text: string; label: string };

/** A structure as a molfile: every atom and bond spelled out, nothing to parse, far more to read. */
async function asMolfile(smiles: string): Promise<string> {
  try { return await convert(smiles, 'mol'); } catch { return smiles; }
}

export async function opening(q: Question, c: Condition): Promise<Opening> {
  const end = ANSWER_FORMAT[q.key.kind];
  // As a chemist using HexSketch from Claude Code asks: their words, and a link to what they drew.
  if (c === 'cc-drawn' && q.drawing) return { system: PLAIN_SYSTEM, user: `${q.ask}\n\nMy drawing in HexSketch: ${await link(q.drawing, { format: 'cdxml' })}\n\n${end}`, tools: [] };
  if (c === 'smiles' || c === 'smiles-tools' || c === 'name' || c === 'cc-name' || c === 'molfile' || c === 'selfies' || c === 'cc-plain' || c === 'cc-hexsketch' || c === 'cc-drawn') {
    const parts = [q.ask];
    // The same question in a different notation, to find out how much of what HexSketch saves is
    // simply not having to read a SMILES. A name is what HexSketch's namer would say (a peptide's
    // name is its sequence); a molfile spells out every atom and bond, so nothing has to be parsed
    // but there is far more to read.
    // Each structure carries the word for what it is, so the one structure in the paper that cannot
    // be named (reaction-r5) is handed over as a SMILES and says so, rather than being announced as
    // a name it does not have.
    const given: Given[] = c === 'smiles' || c === 'smiles-tools' || c === 'cc-plain' || c === 'cc-hexsketch' || c === 'cc-drawn'
      ? q.given.map((text) => ({ text, label: 'SMILES' }))
      : await Promise.all(q.given.map(async (s) => (c === 'name' || c === 'cc-name'
        ? named(s)
        : c === 'selfies' ? { text: asSelfies(s), label: 'SELFIES' } : { text: await asMolfile(s), label: 'Molfile' })));
    // A molfile is many lines, so it starts on its own; everything else keeps the one-line form the
    // other conditions have always used, so a run can still be compared with the runs before it.
    const sep = c === 'molfile' ? ':\n' : ': ';
    const between = c === 'molfile' ? '\n\n' : '\n';
    const only = given.length === 1 && !q.scheme.length ? given[0] : undefined;
    if (given.length) parts.push(only
      ? `${only.label}: ${only.text}`
      : given.map((g, i) => `Structure ${i + 1}${sep}${g.text}`).join(between));
    if (q.scheme.length) parts.push(q.scheme.join('\n'));
    parts.push(end);
    // The control gets the identical question and HexSketch's tools, minus the two that are the
    // editor (show_in_sketcher, read_sketcher). Same words as `smiles`, so the pair differ only in
    // whether the model can check itself.
    if (c === 'smiles-tools') return { system: TOOLS_SYSTEM, user: parts.join('\n\n'), tools: checkingTools() };
    return { system: PLAIN_SYSTEM, user: parts.join('\n\n'), tools: [] };
  }
  const shown = q.drawing ? await describe(q.drawing) : null;
  return {
    system: PAGE_INSTRUCTIONS,
    // As the website sends it: the message, then what the editor shows (when anything is drawn).
    user: `${q.ask}\n\n${end}${shown ? `\n\nWhat the editor shows now:\n${shown}` : ''}`,
    tools: pageTools(),
  };
}

/** HexSketch's tools that answer in text: everything but the two that are the editor itself. */
const checkingTools = (): FunctionTool[] => pageTools().filter((t) => t.name !== 'show_in_sketcher' && t.name !== 'read_sketcher');

/** The drawing as the website describes it to the model with a message (chat.ts describe()). */
async function describe(cdxml: string): Promise<string | null> {
  return drawingSummary(await readStructure(cdxml));
}

/** The stand-in editor: the drawing it holds, as CDXML, which show_in_sketcher replaces. */
export interface Editor { drawing: string }

/** PubChem lookups, once per name per run (PubChem allows a few requests a second). */
const found = new Map<string, Promise<unknown>>();

/** Run one tool call as the website does; a mistake goes back to the model as an error to fix. */
export async function runTool(editor: Editor, tool: string, json: string): Promise<{ result: unknown; error: boolean }> {
  let args: Record<string, unknown>;
  try { args = JSON.parse(json || '{}') as Record<string, unknown>; } catch { return { result: { error: 'The arguments were not valid JSON' }, error: true }; }
  try {
    const s = args.structure as string;
    switch (tool) {
      case 'show_in_sketcher': return { result: await show(editor, args as Show & { steps?: Show[]; cycle?: boolean }), error: false };
      case 'read_sketcher': {
        const now = editor.drawing;
        return { result: now ? { ...(await analyze(now)), ...(await textOf(now)), ...(await safetyOf(now)) } : { empty: true, note: 'The canvas is empty.' }, error: false };
      }
      case 'find_structure': {
        const q = String(args.name ?? '').trim().toLowerCase();
        if (!found.has(q)) found.set(q, findStructure(q).catch((e: Error) => ({ error: e.message })));
        const r = await found.get(q)!;
        return { result: r, error: !!(r as { error?: string }).error };
      }
      case 'name_structure': return { result: { ...(await name(s)), link: await link(s) }, error: false };
      case 'analyze_structure': return { result: { ...(await analyze(s)), link: await link(s) }, error: false };
      case 'validate_structure': { const v = await validate(s); return { result: v.smiles !== undefined ? { ...v, link: await link(s) } : v, error: false }; }
      case 'compare_structures': return { result: await compare(args.a as string, args.b as string), error: false };
      case 'convert_structure': return { result: { result: await convert(s, args.to as 'smiles' | 'mol' | 'cdxml' | 'link') }, error: false };
      default: return { result: { error: `There is no tool called ${tool}` }, error: true };
    }
  } catch (err) {
    return { result: { error: (err as Error).message }, error: true };
  }
}

/** show_in_sketcher, as the website runs it (chat.ts show()), on the stand-in editor. */
async function show(editor: Editor, args: Show & { steps?: Show[]; cycle?: boolean }): Promise<unknown> {
  const { steps, cycle, ...one } = args;
  if (cycle && !steps) throw new Error('cycle draws the steps of a mechanism round a circle: give steps as well');
  const current = editor.drawing;
  const before = current ? (await readStructure(current)).mol : undefined;
  if (steps) {
    if (Object.values(one).some((v) => v !== undefined)) throw new Error('Give steps, or the fields of one step, not both');
    const { updates, report } = await prepareSteps(steps, before?.atomCount ? before : undefined, current, { cycle: !!cycle });
    const last = [...updates].reverse().find((u) => u.structure);
    if (last?.structure) editor.drawing = last.structure;
    return { shown: true, ...report };
  }
  const { update, report } = await prepare(one, before?.atomCount ? before : undefined, current);
  if (update.structure) editor.drawing = update.structure;
  return { shown: true, ...report, next: SHOWN_NEXT };
}

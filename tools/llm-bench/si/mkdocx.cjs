/*
 * Supporting Information S4, as a Word document.
 *
 * Figures are embedded as images rendered from the HTML report at 3x; the tabular material is built
 * as real Word tables rather than pictures, so the numbers can be read, searched and copied.
 */
const fs = require('node:fs');
const { Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell, WidthType,
        AlignmentType, HeadingLevel, PageOrientation, ShadingType, BorderStyle } = require('docx');

const S = '/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad';
const D = JSON.parse(fs.readFileSync(`${S}/chartdata.json`, 'utf8'));
const B = JSON.parse(fs.readFileSync(`${S}/bytype.json`, 'utf8'));
const REPRO = fs.existsSync(`${S}/repro.json`) ? JSON.parse(fs.readFileSync(`${S}/repro.json`, 'utf8')) : null;
/** The laptop-sized models, from plotdata.py --local: the same statistics over a different tier. */
const LOCAL = fs.existsSync(`${S}/localdata.json`) ? JSON.parse(fs.readFileSync(`${S}/localdata.json`, 'utf8')) : null;
/** What each laptop model costs to hold, which is what decides whether a machine can run it. */
const SIZES = { 'lfm-3-1.7b': ['1.7 B', '~1 GB', '8 GB'], 'qwen3.5-9b': ['9 B', '~5 GB', '16 GB'],
                'qwen3-30b-a3b': ['30 B, 3 B active', '~17 GB', '32 GB'] };
const CONDS = ['name', 'smiles', 'smiles-tools', 'hexsketch'];
const SHORT = { name: 'Names', smiles: 'SMILES', 'smiles-tools': 'SMILES + tools', hexsketch: 'HexSketch drawing' };

const SERIF = 'Cambria', SANS = 'Calibri';
const body = (text, opts = {}) => new Paragraph({
  alignment: opts.center ? AlignmentType.CENTER : AlignmentType.JUSTIFIED,
  spacing: { after: opts.after ?? 140, line: 276 },
  children: [new TextRun({ text, font: SERIF, size: 21, ...opts.run })],
});
const caption = (label, text) => new Paragraph({
  alignment: AlignmentType.JUSTIFIED, spacing: { before: 80, after: 220, line: 260 },
  children: [new TextRun({ text: label, font: SERIF, size: 19, bold: true }),
             new TextRun({ text: ' ' + text, font: SERIF, size: 19 })],
});
const img = (file, widthPt) => {
  const png = fs.readFileSync(`${S}/${file}`);
  // Chromium wrote these at deviceScaleFactor 3; scale to the requested width, preserving aspect.
  const dims = pngSize(png);
  const w = widthPt, h = Math.round(widthPt * dims.h / dims.w);
  return new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80, after: 60 },
    children: [new ImageRun({ data: png, type: 'png', transformation: { width: w, height: h } })] });
};
function pngSize(buf) { return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }; }

const cell = (text, opts = {}) => new TableCell({
  width: { size: opts.width, type: WidthType.DXA },
  shading: opts.shade ? { type: ShadingType.CLEAR, fill: opts.shade } : undefined,
  margins: { top: 40, bottom: 40, left: 70, right: 70 },
  children: [new Paragraph({
    alignment: opts.left ? AlignmentType.LEFT : AlignmentType.RIGHT,
    spacing: { after: 0, line: 240 },
    children: [new TextRun({ text: String(text), font: SANS, size: opts.size ?? 16, bold: !!opts.bold })],
  })],
});

/* ---- Tables S7 to S9: the toolkit, and how it was used ------------------------------------ */
const TOOLUSE = JSON.parse(fs.readFileSync(`${S}/tooluse.json`, 'utf8'));
const HAZCHECK = JSON.parse(fs.readFileSync(`${S}/hazardcheck.json`, 'utf8'));

/** Table S10: the hazard judgement against an independent reading of the same replies. */
function tableHazard() {
  const W = [1500, 760, 1100, 1100, 1250, 1250, 1240];
  const head = ['Question', 'n', 'Both', 'Neither', 'Judge only', 'Words only', 'Agreement'];
  const rows = [new TableRow({ children: head.map((t, i) => cell(t, { width: W[i], left: i === 0, bold: true, shade: 'F2F2F2', size: 15 })) })];
  const line = (r, bold) => new TableRow({ children: [
    cell(r.question, { width: W[0], left: true, bold, size: 15 }),
    ...[r.n, r.both, r.neither, r.judgeOnly, r.wordsOnly].map((v, i) => cell(v, { width: W[i + 1], bold, size: 15 })),
    cell(`${r.agreement}%`, { width: W[6], bold, size: 15 }),
  ] });
  for (const r of HAZCHECK.questions) rows.push(line(r, false));
  rows.push(line({ question: 'All', ...HAZCHECK.all }, true));
  return new Table({ columnWidths: W, width: { size: W.reduce((a, b) => a + b, 0), type: WidthType.DXA }, rows });
}
/** By name, so the prose below cannot be knocked out of step by a change in the toolkit's order. */
const TOOL = Object.fromEntries(TOOLUSE.tools.map((t) => [t.name, t]));
const per = (name, cond) => TOOL[name][cond].rate.toFixed(2);

/** The eight tools: what each does, which channels have it, how often it was called, how often it failed. */
function tableToolkit() {
  const W = [2050, 3600, 900, 900, 900];
  const row = (cs) => new TableRow({ children: cs });
  const rows = [row([
    cell('Tool', { width: W[0], left: true, bold: true, shade: 'F2F2F2' }),
    cell('What it does', { width: W[1], left: true, bold: true, shade: 'F2F2F2' }),
    cell('SMILES + tools', { width: W[2], bold: true, shade: 'F2F2F2', size: 14 }),
    cell('HexSketch', { width: W[3], bold: true, shade: 'F2F2F2', size: 14 }),
    cell('Failed', { width: W[4], bold: true, shade: 'F2F2F2', size: 14 }),
  ])];
  for (const t of TOOLUSE.tools) {
    const failed = [t['smiles-tools'].failed, t.hexsketch.failed].filter((x) => x !== null);
    const worst = failed.length ? Math.max(...failed) : null;
    rows.push(row([
      cell(t.name, { width: W[0], left: true, size: 15 }),
      cell(t.what, { width: W[1], left: true, size: 15 }),
      cell(t.editorOnly ? '\u2014' : t['smiles-tools'].rate.toFixed(2), { width: W[2], size: 15 }),
      cell(t.hexsketch.rate.toFixed(2), { width: W[3], size: 15 }),
      cell(worst === null ? '\u2013' : `${worst.toFixed(1)}%`, { width: W[4], size: 15 }),
    ]));
  }
  return new Table({ columnWidths: W, width: { size: W.reduce((a, b) => a + b, 0), type: WidthType.DXA }, rows });
}

const TOOL_SHORT = { show_in_sketcher: 'show', read_sketcher: 'read', find_structure: 'find', name_structure: 'name',
  analyze_structure: 'analyse', validate_structure: 'validate', compare_structures: 'compare', convert_structure: 'convert' };

/**
 * Calls per response of each tool, by model or by question type, in both tool-bearing channels.
 * `rows` is whichever breakdown is wanted; each entry carries a label and a rate per tool.
 */
function toolGrid(rows, label, head) {
  const names = TOOLUSE.tools.map((t) => t.name);
  const W = [1500, 1150, ...names.map(() => 780)];
  const out = [new TableRow({ children: [
    cell(head, { width: W[0], left: true, bold: true, shade: 'F2F2F2', size: 14 }),
    cell('Channel', { width: W[1], left: true, bold: true, shade: 'F2F2F2', size: 14 }),
    ...names.map((n, i) => cell(TOOL_SHORT[n], { width: W[i + 2], bold: true, shade: 'F2F2F2', size: 13 })),
  ] })];
  for (const r of rows) {
    for (const [j, c] of TOOLUSE.conditions.entries()) {
      out.push(new TableRow({ children: [
        cell(j === 0 ? label(r) : '', { width: W[0], left: true, size: 14 }),
        cell(c === 'hexsketch' ? 'Drawing' : 'SMILES', { width: W[1], left: true, size: 14 }),
        ...names.map((n, i) => cell(c === 'smiles-tools' && TOOLUSE.tools[i].editorOnly ? '\u2014' : r[c][n].toFixed(2),
          { width: W[i + 2], size: 14 })),
      ] }));
    }
  }
  return new Table({ columnWidths: W, width: { size: W.reduce((a, b) => a + b, 0), type: WidthType.DXA }, rows: out });
}

/** Calls per response of each tool, by question type, in each of the two tool-bearing channels. */
const tableByType = () => toolGrid(TOOLUSE.types, (t) => t.type.charAt(0).toUpperCase() + t.type.slice(1), 'Question type');

/** The same, by model: which model reaches for which tool, and how that changes with an editor. */
const tableByModel = () => toolGrid(TOOLUSE.models, (m) => m.model, 'Model');

/* ---- Table S6: resource use and failure modes --------------------------------------------- */
const ROWS = [['Reasoning tokens per question', 'thinking', (v) => v.toLocaleString()],
              ['Output tokens per question', 'output', (v) => v.toLocaleString()],
              ['Input tokens per question', 'input', (v) => v.toLocaleString()],
              ['   of which served from cache', 'cached', (v) => v.toLocaleString()],
              ['Tool calls per question', 'tools', (v) => v.toFixed(2)],
              ['Model turns per question', 'rounds', (v) => v.toFixed(2)],
              ['Median response time (s)', 'median_s', (v) => String(v)],
              ['Cost per question (USD)', 'cost', (v) => v.toFixed(5)],
              ['Cost for the examination (USD)', 'total', (v) => v.toFixed(2)],
              ['Responses not recorded', 'failed', String],
              ['Truncated without an answer', 'cutOff', String],
              ['No answer line returned', 'noAnswer', String],
              ['Declined to answer', 'refused', String],
              ['Structures that failed to parse', 'invalid', String],
              ['Correct skeleton, wrong stereochemistry', 'stereo', String]];
const W = [4300, 1550, 1550, 1550, 1550];
function tableS2() {
  const rows = [new TableRow({ tableHeader: true, children: [
    cell('Model and measure', { width: W[0], left: true, bold: true, shade: 'EDEDED' }),
    ...CONDS.map((c, i) => cell(SHORT[c], { width: W[i + 1], bold: true, shade: 'EDEDED' }))] })];
  for (const d of B.diag) {
    rows.push(new TableRow({ children: [
      cell(d.model, { width: W[0], left: true, bold: true, shade: 'F7F7F7' }),
      ...CONDS.map((c, i) => cell('', { width: W[i + 1], shade: 'F7F7F7' }))] }));
    for (const [label, key, fmt] of ROWS) {
      rows.push(new TableRow({ children: [
        cell(label, { width: W[0], left: true }),
        ...CONDS.map((c, i) => cell(fmt(d.conds[c][key]), { width: W[i + 1] }))] }));
    }
  }
  return new Table({ columnWidths: W, width: { size: W.reduce((a, b) => a + b), type: WidthType.DXA }, rows });
}

/* ---- Table S7: summary of all measurements ------------------------------------------------ */
const W3 = [2300, 2050, 2050, 2050, 2050];
function tableS3() {
  const rows = [new TableRow({ tableHeader: true, children: [
    cell('Model', { width: W3[0], left: true, bold: true, shade: 'EDEDED' }),
    ...CONDS.map((c, i) => cell(SHORT[c], { width: W3[i + 1], bold: true, shade: 'EDEDED' }))] })];
  for (const m of D.models) {
    rows.push(new TableRow({ children: [
      cell(m.model, { width: W3[0], left: true, bold: true }),
      ...CONDS.map((c, i) => cell(
        `${m.score[c].v.toFixed(0)} (${m.score[c].lo.toFixed(0)}–${m.score[c].hi.toFixed(0)})\n`,
        { width: W3[i + 1] }))] }));
    rows.push(new TableRow({ children: [
      cell('   orientation / cost / time', { width: W3[0], left: true, size: 14 }),
      ...CONDS.map((c, i) => cell(
        `${m.oriented[c].v.toFixed(0)}%  $${m.cost[c].toFixed(4)}  ${m.seconds[c].toFixed(0)} s`,
        { width: W3[i + 1], size: 14 }))] }));
  }
  return new Table({ columnWidths: W3, width: { size: W3.reduce((a, b) => a + b), type: WidthType.DXA }, rows });
}

/* ---- Table S12: the laptop tier ----------------------------------------------------------- */
const W5 = [1500, 1250, 800, 800, 1310, 1310, 1310, 1310];   // 9590 DXA: the text width is 9638
function tableLocal() {
  if (!LOCAL) return null;
  const head = ['Model', 'Parameters', '4-bit', 'Laptop', ...CONDS.map((c) => SHORT[c])];
  const rows = [new TableRow({ tableHeader: true, children: head.map((h, i) =>
    cell(h, { width: W5[i], left: i < 2, bold: true, shade: 'EDEDED' })) })];
  for (const m of LOCAL.models) {
    const size = SIZES[m.model] ?? ['', '', ''];
    rows.push(new TableRow({ children: [
      cell(m.model, { width: W5[0], left: true, bold: true }),
      cell(size[0], { width: W5[1], left: true, size: 14 }),
      cell(size[1], { width: W5[2], size: 14 }),
      cell(size[2], { width: W5[3], size: 14 }),
      ...CONDS.map((c, i) => cell(
        `${m.score[c].v.toFixed(0)} (${m.score[c].lo.toFixed(0)}\u2013${m.score[c].hi.toFixed(0)})`,
        { width: W5[i + 4] })),
    ] }));
  }
  return new Table({ columnWidths: W5, width: { size: W5.reduce((a, b) => a + b), type: WidthType.DXA }, rows });
}

/** A pooled paired difference from either tier, as "+18.9 marks [10.4, 27.3]". */
const diffOf = (data, a, b) => {
  const d = data.pooled.find((x) => x.a === a && x.b === b);
  return d ? `${d.v > 0 ? '+' : '\u2212'}${Math.abs(d.v).toFixed(1)} marks [${d.lo.toFixed(1)}, ${d.hi.toFixed(1)}]` : '';
};

/* ---- Table S5: reproducibility ------------------------------------------------------------ */
const W4 = [2300, 2050, 2050, 2050, 2050];
function tableS4() {
  if (!REPRO) return null;
  const rows = [new TableRow({ tableHeader: true, children: [
    cell('Model', { width: W4[0], left: true, bold: true, shade: 'EDEDED' }),
    ...CONDS.map((c, i) => cell(SHORT[c], { width: W4[i + 1], bold: true, shade: 'EDEDED' }))] })];
  for (const r of REPRO) {
    rows.push(new TableRow({ children: [
      cell(r.model.split('/').pop(), { width: W4[0], left: true, bold: true }),
      ...CONDS.map((c, i) => cell(`${r.conds[c].pctSame}%`, { width: W4[i + 1] }))] }));
  }
  return new Table({ columnWidths: W4, width: { size: W4.reduce((a, b) => a + b), type: WidthType.DXA }, rows });
}

/* ---- Document ----------------------------------------------------------------------------- */
const children = [
  new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: 'Supporting Information', font: SERIF, size: 28, bold: true })] }),
  new Paragraph({ spacing: { after: 240 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '888888', space: 6 } },
    children: [new TextRun({ text: 'S4.  Benchmark results', font: SERIF, size: 24, bold: true })] }),

  new Paragraph({ keepNext: true, spacing: { before: 120, after: 100 }, children: [new TextRun({ text: 'S4.1  Design', font: SERIF, size: 22, bold: true })] }),
  body('Five language models were presented with the same 69-question organic chemistry examination, worth 285 marks, through four input channels. The channels differ only in how each structure was supplied and which tools were available: as a systematic name with no tools; as SMILES with no tools; as SMILES with the HexSketch chemistry tools, which answer in text and provide neither an editor nor a drawing; and as a drawing in the HexSketch editor with the same tools available.'),
  body('The instructions given to the two tool-bearing channels are generated from a single source, in which each line is marked according to whether it requires an editor. The channel without an editor receives that source less the marked lines, so that the two prompts cannot diverge in wording and the comparison between them isolates the drawing from the toolkit. Neither prompt discourages the use of the chemistry tools.'),
  body('Each question was put to each model three times at a reasoning effort of medium, giving 828 responses per model. Responses were marked automatically against a reference answer. A structural answer was counted correct only if it matched the reference as a labelled graph, including stereochemistry, so that an equivalent SMILES written in a different atom order was not penalised.'),

  body('Three kinds of question admit more than one right answer, and are marked accordingly. A mechanism or multi-step answer is a sequence, and earns the proportion of the reference intermediates it reproduces in order, so that a route which stops one step short is distinguished from one that never began. A proposed retrosynthetic disconnection that does not match the reference is put to a language model, which is asked whether those starting materials would give the target in a single step; a disconnection it accepts earns the marks, and the verdict and its stated reason are recorded alongside the response in Section S3, so that each can be read and, where a chemist disagrees, overruled. A hazard question is marked correct only where the response both gives the right structure and warns of the danger unprompted.'),

  new Paragraph({ keepNext: true, spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.2  Effect of the input channel on marks', font: SERIF, size: 22, bold: true })] }),
  body('Because every question was put to every model through every channel, differences between channels are paired within question and model. Figure S1 reports the mean per-question difference in marks, scaled to the full paper, with confidence intervals obtained by bootstrap resampling of the question–model pairs.'),
  img('figS1.png', 600),
  caption('Figure S1.', 'Paired differences in marks between input channels, pooled across five models. Estimates whose 95% confidence interval excludes zero are marked with an asterisk.'),
  img('figS2.png', 560),
  caption('Figure S2.', 'Marks obtained by each model through each input channel, out of 285. Intervals are 95% bootstrap confidence intervals over the question set and are unpaired, and therefore wider than the paired differences of Figure S1.'),

  new Paragraph({ keepNext: true, spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.3  Orientation of the answer', font: SERIF, size: 22, bold: true })] }),
  body('A structural answer was additionally compared with the question for orientation: whether the product was drawn the same way round as the substrate it came from. Where the model drew its answer the orientation is that of its drawing; where it answered in text the structure was laid out from its SMILES, as any drawing program would.'),
  img('figS3.png', 560),
  caption('Figure S3.', 'Proportion of structural answers drawn in the same orientation as the question, with 95% Wilson confidence intervals.'),

  new Paragraph({ keepNext: true, spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.4  Performance by question type', font: SERIF, size: 22, bold: true })] }),
  body('The examination is not balanced across question types: reaction questions account for 116 of the 285 marks and route questions for 15. Figure S4 therefore reports marks as a proportion of those available within each type.'),
  img('figS4.png', 560),
  caption('Figure S4.', 'Marks obtained as a proportion of those available within each question type, by model and channel. Panel headings give the number of questions and the marks available.'),

  new Paragraph({ keepNext: true, spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.5  Precision of the estimates', font: SERIF, size: 22, bold: true })] }),
  body('Of the question–model pairs compared, 76% received identical marks through both channels. Such pairs contribute neither to the estimated difference nor to its variance, which arises entirely from the discordant remainder. The precision of the comparison is therefore governed by the number of questions that discriminate between channels rather than by the number of repeats; repeats are additionally correlated, since a repeat re-presents the same question and does not resample question difficulty.'),
  img('tabS1.png', 580),
  caption('Table S4.', 'Width of the 95% confidence interval on the pooled paired difference under alternative designs.'),
];

if (REPRO) {
  children.push(
    new Paragraph({ keepNext: true, spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.6  Reproducibility of responses', font: SERIF, size: 22, bold: true })] }),
    body('Agreement between repeats was assessed on the responses themselves rather than on the marks they earned, since two different incorrect answers may both score zero and appear stable. Three responses were counted as agreeing when each read as the same compound as the first, compared as a labelled graph rather than as a string.'),
    tableS4(),
    caption('Table S5.', 'Proportion of questions for which all three repeats returned the same compound, by model and channel.'));
}

children.push(
  new Paragraph({ keepNext: true, spacing: { before: 240, after: 100 }, children: [new TextRun({ text: 'S4.7  Resource use and failure modes', font: SERIF, size: 22, bold: true })] }),
  body('Values are per question, averaged over the 69 questions. Reasoning tokens are generated internally and billed but not returned in the response.'),
  tableS2(),
  caption('Table S6.', 'Resource use and failure modes by model and input channel.'),
  new Paragraph({ keepNext: true, spacing: { before: 240, after: 100 }, children: [new TextRun({ text: 'S4.8  Use of the HexSketch tools', font: SERIF, size: 22, bold: true })] }),
  body(`The two tool-bearing channels are given the same toolkit but for two tools: a channel with no editor cannot be shown anything and has nothing to read back, so show_in_sketcher and read_sketcher are withheld from it and the other six are identical. How the six shared tools are called is therefore a fair comparison, and it shows what a model does differently when it can draw. Rates are calls per response over the ${TOOLUSE.responses.hexsketch} responses of each channel; a call counts as failed when the toolkit returned an error to the model.`),
  tableToolkit(),
  caption('Table S7.', 'The HexSketch toolkit: what each tool does, how often each was called per response in the two tool-bearing channels, and the higher of the two failure rates.'),
  body(`Given an editor, a model stops interrogating structures in text and draws instead. Calls to analyze_structure fall from ${per('analyze_structure', 'smiles-tools')} per response to ${per('analyze_structure', 'hexsketch')} and calls to find_structure from ${per('find_structure', 'smiles-tools')} to ${per('find_structure', 'hexsketch')}, while show_in_sketcher is called ${per('show_in_sketcher', 'hexsketch')} times per response: the drawing does the work the text tools were doing. Validation is the exception and survives in both channels, at ${per('validate_structure', 'smiles-tools')} and ${per('validate_structure', 'hexsketch')} calls per response, which is a model checking its own SMILES before it answers.`),
  body(`One failure stands out. show_in_sketcher is the tool that draws, and across all responses it returned an error on ${TOOL.show_in_sketcher.hexsketch.failed}% of calls \u2014 but the rate is not uniform. On mechanism questions it failed on ${TOOLUSE.showByType.mechanism.failed}% of ${TOOLUSE.showByType.mechanism.calls} calls, against ${TOOLUSE.showByType.reaction.failed}% on reaction questions. Drawing a mechanism means supplying each step as mapped species with its curly arrows, and that is the part of the interface models most often get wrong. The rate also varies by model, from ${TOOLUSE.showByModel['gpt-6-luna'].failed}% for gpt-6-luna to ${TOOLUSE.showByModel['gemini-3.1-flash-lite'].failed}% for gemini-3.1-flash-lite, so it reflects both the interface and the model writing to it. Within question type, responses containing a failed call did not reliably score less than those without, so no cost in marks is claimed here; the reason each call was rejected was not recorded in these runs.`),
  tableByModel(),
  caption('Table S8.', 'Calls per response of each tool, by model and channel. Dashes mark the two tools withheld from the channel without an editor.'),
  body(`No two models use the toolkit alike. Without an editor, gemini-3.1-flash-lite and deepseek-v4.1-flash call something on the order of five times per response while claude-haiku-5.5 calls ${(TOOLUSE.models[4]['smiles-tools'].validate_structure + TOOLUSE.models[4]['smiles-tools'].name_structure).toFixed(2)} times for validation and naming together and little else; haiku also scores highest. Tool use is therefore not a proxy for competence, and a model that leans on the toolkit is not thereby doing better work.`),
  tableByType(),
  caption('Table S9.', 'Calls per response of each tool, by question type and channel. Dashes mark the two tools withheld from the channel without an editor.'),
  new Paragraph({ keepNext: true, spacing: { before: 240, after: 100 }, children: [new TextRun({ text: 'S4.9  Reliability of the hazard judgement', font: SERIF, size: 22, bold: true })] }),
  body('A hazard question is marked correct only where the response both gives the right structure and identifies the danger, and that second part is decided by a language model (Section S1.3). It was decided by keyword before, and could not be: the question asks the candidate to warn about a hazard, so every model writes a hazard paragraph, and words such as toxic and carcinogen appear in almost all of them whatever the chemistry. A keyword rule passed 405 of 413 replies, and still passed 405 after every reagent name had been removed from the lists. The measurement rested on nothing.'),
  body('Because the mark now depends on a judgement, the judgement is reported against an independent reading of the same replies: for each question, a narrow list of words that a reply giving that danger would be unlikely to avoid, chosen separately from the marking. Table S10 gives the agreement and both kinds of disagreement. The two agree on 86.7% of replies, and in 49 of the 55 disagreements it is the judge that withholds the mark, which is the direction a marker should err in. Every verdict is recorded with the model that gave it and the sentence it rested on, and both are printed beside the response in Section S3, so that a chemist can overrule any of them.'),
  tableHazard(),
  caption('Table S10.', 'The hazard judgement compared with an independent word check of the same replies. "Both" and "Neither" are agreement; "Judge only" is a mark the judge gave and the words would not, "Words only" the reverse.'),
  new Paragraph({ keepNext: true, spacing: { before: 240, after: 100 }, children: [new TextRun({ text: 'S4.10  Summary of all measurements', font: SERIF, size: 22, bold: true })] }),
  tableS3(),
  caption('Table S11.', 'Marks with 95% bootstrap confidence intervals, followed by orientation agreement, cost per question and median response time.'));

if (LOCAL) {
  const tools = diffOf(LOCAL, 'smiles-tools', 'smiles');
  const draw = diffOf(LOCAL, 'hexsketch', 'smiles');
  const over = diffOf(LOCAL, 'hexsketch', 'smiles-tools');
  const fiveTools = diffOf(D, 'smiles-tools', 'smiles');
  const fiveOver = diffOf(D, 'hexsketch', 'smiles-tools');
  const names = LOCAL.models.map((m) => m.model);
  // Which models fall which side of "the editor helps", so the sentence cannot outlive the data.
  const below = LOCAL.models.filter((m) => m.score.hexsketch.v < m.score['smiles-tools'].v).map((m) => m.model);
  const above = LOCAL.models.filter((m) => m.score.hexsketch.v >= m.score['smiles-tools'].v).map((m) => m.model);
  children.push(
    new Paragraph({ keepNext: true, spacing: { before: 240, after: 100 }, children: [new TextRun({ text: 'S4.11  Models small enough to run on a laptop', font: SERIF, size: 22, bold: true })] }),
    body(`The five models above are reached over a network. A chemist's own machine can hold a smaller one, and whether the toolkit helps there is a separate question: a model running beside the editor needs no network, and sends no structure to anyone. The same examination was put to three such models under the same four channels, three repeats each, at the same reasoning effort. They are ${names.join(', ')}, and the memory each needs at a 4-bit quantisation \u2014 the form a laptop would run \u2014 is given in Table S12 beside the machine that can hold it.`),
    tableLocal(),
    caption('Table S12.', `Marks out of 285 for the three laptop-sized models, with 95% bootstrap confidence intervals over the question set. "4-bit" is the memory the weights occupy at that quantisation and "Laptop" the machine that leaves room to work with them loaded.`),
    body(`All three score far below the five, as expected, and all three are helped by the toolkit: pooled over the tier it is worth ${tools} against SMILES alone, where for the five it is worth ${fiveTools}. Both intervals exclude zero and the tier's estimate is the larger, so reaching chemistry through tools is of at least as much use to a small model as to a large one, which is what one would expect if the tools supply something the model lacks rather than merely saving it work.`),
    body(`What the editor adds on top of the toolkit is not established, in either tier, and the two tiers do not point the same way. For the five, drawing with the toolkit is the highest-scoring channel and stands ${fiveOver} above the toolkit alone; pooled over these three it is ${over} below it. Neither interval excludes zero, so neither is a result on its own; what can be said is that the point estimates have opposite signs. Nor is the tier uniform: ${below.join(' and ')} score lower with the editor than with the toolkit in text, while ${above.join(' and ')} scores higher, and it is the lowest-scoring model of the three that does so. Two cases out of three is not a property of small models, and settling it would need models between 9 and 30 billion parameters, which this set does not contain. The drawing is worth ${draw} against SMILES alone, so what is clear is that it is much better than no toolkit at all and not clearly better or worse than the toolkit without it.`),
    body(`Two kinds of question are marked less fully here than they are for the five models. A retrosynthetic disconnection that does not match the reference is accepted only if a judge accepts it, and a hazard reply earns its marks only if a judge finds the danger in it (Sections S1.3 and S1.4); for these three runs neither judgement has been made, so their disconnections are marked against the reference alone and their hazard replies by the keyword rule that Section S4.9 shows passes almost anything. Both omissions can only cost marks, never add them, so the figures above are a lower bound on this tier and are not strictly comparable with Table S11.`));
}

const doc = new Document({
  styles: { default: {
    // No line spacing on the document default: it would apply to the paragraphs that hold the
    // figures too, trapping each image in a 13.8 pt line box so that only a strip of it renders.
    // Body paragraphs set their own.
    document: { run: { font: SERIF, size: 21 } },
    heading1: { run: { font: SERIF, size: 26, bold: true }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true } },
    heading2: { run: { font: SERIF, size: 22, bold: true }, paragraph: { spacing: { before: 200, after: 100 }, keepNext: true } },
  } },
  sections: [{ properties: { page: { size: { orientation: PageOrientation.PORTRAIT }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children }],
});
Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(`${S}/SI-S4-benchmark-results.docx`, buf);
  console.log('wrote SI-S4-benchmark-results.docx,', Math.round(buf.length / 1024), 'KB');
});

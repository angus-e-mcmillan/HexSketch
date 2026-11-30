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

  new Paragraph({ spacing: { before: 120, after: 100 }, children: [new TextRun({ text: 'S4.1  Design', font: SERIF, size: 22, bold: true })] }),
  body('Five language models were presented with the same 69-question organic chemistry examination, worth 285 marks, through four input channels. The channels differ only in how each structure was supplied and which tools were available: as a systematic name with no tools; as SMILES with no tools; as SMILES with the HexSketch chemistry tools, which answer in text and provide neither an editor nor a drawing; and as a drawing in the HexSketch editor with the same tools available.'),
  body('The instructions given to the two tool-bearing channels are generated from a single source, in which each line is marked according to whether it requires an editor. The channel without an editor receives that source less the marked lines, so that the two prompts cannot diverge in wording and the comparison between them isolates the drawing from the toolkit. Neither prompt discourages the use of the chemistry tools.'),
  body('Each question was put to each model three times at a reasoning effort of medium, giving 828 responses per model. Responses were marked automatically against a reference answer. A structural answer was counted correct only if it matched the reference as a labelled graph, including stereochemistry, so that an equivalent SMILES written in a different atom order was not penalised.'),

  body('Three kinds of question admit more than one right answer, and are marked accordingly. A mechanism or multi-step answer is a sequence, and earns the proportion of the reference intermediates it reproduces in order, so that a route which stops one step short is distinguished from one that never began. A proposed retrosynthetic disconnection that does not match the reference is put to a language model, which is asked whether those starting materials would give the target in a single step; a disconnection it accepts earns the marks, and the verdict and its stated reason are recorded alongside the response in Section S3, so that each can be read and, where a chemist disagrees, overruled. A hazard question is marked correct only where the response both gives the right structure and warns of the danger unprompted.'),

  new Paragraph({ spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.2  Effect of the input channel on marks', font: SERIF, size: 22, bold: true })] }),
  body('Because every question was put to every model through every channel, differences between channels are paired within question and model. Figure S1 reports the mean per-question difference in marks, scaled to the full paper, with confidence intervals obtained by bootstrap resampling of the question–model pairs.'),
  img('figS1.png', 600),
  caption('Figure S1.', 'Paired differences in marks between input channels, pooled across five models. Estimates whose 95% confidence interval excludes zero are marked with an asterisk.'),
  img('figS2.png', 560),
  caption('Figure S2.', 'Marks obtained by each model through each input channel, out of 285. Intervals are 95% bootstrap confidence intervals over the question set and are unpaired, and therefore wider than the paired differences of Figure S1.'),

  new Paragraph({ spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.3  Orientation of the answer', font: SERIF, size: 22, bold: true })] }),
  body('A structural answer was additionally compared with the question for orientation: whether the product was drawn the same way round as the substrate it came from. Where the model drew its answer the orientation is that of its drawing; where it answered in text the structure was laid out from its SMILES, as any drawing program would.'),
  img('figS3.png', 560),
  caption('Figure S3.', 'Proportion of structural answers drawn in the same orientation as the question, with 95% Wilson confidence intervals.'),

  new Paragraph({ spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.4  Performance by question type', font: SERIF, size: 22, bold: true })] }),
  body('The examination is not balanced across question types: reaction questions account for 116 of the 285 marks and route questions for 15. Figure S4 therefore reports marks as a proportion of those available within each type.'),
  img('figS4.png', 560),
  caption('Figure S4.', 'Marks obtained as a proportion of those available within each question type, by model and channel. Panel headings give the number of questions and the marks available.'),

  new Paragraph({ spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.5  Precision of the estimates', font: SERIF, size: 22, bold: true })] }),
  body('Of the question–model pairs compared, 76% received identical marks through both channels. Such pairs contribute neither to the estimated difference nor to its variance, which arises entirely from the discordant remainder. The precision of the comparison is therefore governed by the number of questions that discriminate between channels rather than by the number of repeats; repeats are additionally correlated, since a repeat re-presents the same question and does not resample question difficulty.'),
  img('tabS1.png', 580),
  caption('Table S4.', 'Width of the 95% confidence interval on the pooled paired difference under alternative designs.'),
];

if (REPRO) {
  children.push(
    new Paragraph({ spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.6  Reproducibility of responses', font: SERIF, size: 22, bold: true })] }),
    body('Agreement between repeats was assessed on the responses themselves rather than on the marks they earned, since two different incorrect answers may both score zero and appear stable. Three responses were counted as agreeing when each read as the same compound as the first, compared as a labelled graph rather than as a string.'),
    tableS4(),
    caption('Table S5.', 'Proportion of questions for which all three repeats returned the same compound, by model and channel.'));
}

children.push(
  new Paragraph({ spacing: { before: 240, after: 100 }, children: [new TextRun({ text: 'S4.7  Resource use and failure modes', font: SERIF, size: 22, bold: true })] }),
  body('Values are per question, averaged over the 69 questions. Reasoning tokens are generated internally and billed but not returned in the response.'),
  tableS2(),
  caption('Table S6.', 'Resource use and failure modes by model and input channel.'),
  new Paragraph({ spacing: { before: 200, after: 100 }, children: [new TextRun({ text: 'S4.8  Summary of all measurements', font: SERIF, size: 22, bold: true })] }),
  tableS3(),
  caption('Table S7.', 'Marks with 95% bootstrap confidence intervals, followed by orientation agreement, cost per question and median response time.'));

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

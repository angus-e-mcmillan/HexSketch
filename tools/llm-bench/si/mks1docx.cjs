/*
 * Section S1, the marking criteria, as a Word document.
 *
 * Every count in it is read from questions-final.jsonl and from the marking code's own description
 * of itself, so the document cannot drift from the marking it describes. Sections S2 and S3 both
 * refer to this one for how an answer was judged.
 */
const fs = require('node:fs');
const { Document, Packer, Paragraph, TextRun, AlignmentType, BorderStyle,
        Table, TableRow, TableCell, WidthType, ShadingType } = require('docx');

const S = '/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad';
const BENCH = '/home/user/HexSketch/tools/llm-bench';
const SERIF = 'Cambria';
const SANS = 'Calibri';

const questions = fs.readFileSync(`${BENCH}/questions-final.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const total = questions.reduce((t, q) => t + q.marks, 0);
const of = (type) => questions.filter((q) => q.type === type);
const marksOf = (type) => of(type).reduce((t, q) => t + q.marks, 0);

/** The judge's own record, so the counts quoted here are the ones actually applied. */
const retro = Object.values((JSON.parse(fs.readFileSync(`${BENCH}/results/grades.json`, 'utf8')).retro) ?? {});
const accepted = retro.filter((v) => v.works).length;
/**
 * What the old keyword rule passed, counted by si/hazardcheck.mjs over the runs the comparison was
 * made on. Not from grades.json: that accumulates a verdict for every reply ever judged, so once
 * another set of runs is judged its count is no longer the number this comparison was made over,
 * and the sentence below would claim the rule passed 405 of however many replies now exist.
 */
const HAZCHECK = JSON.parse(fs.readFileSync(`${S}/hazardcheck.json`, 'utf8'));

/** The spread of mechanism scores as they now stand, so the claim about discrimination is checked. */
const RUNS = ['v3-gemini-sameprompt', 'v3-glm-5-3-flash', 'v3-deepseek-v4-1-flash', 'v3-gpt-6-luna', 'v3-claude-haiku-5-5'];
const mech = RUNS.flatMap((r) => Object.values(JSON.parse(fs.readFileSync(`${BENCH}/results/${r}.json`, 'utf8')).conditions)
  .map((c) => c.byType.mechanism.score));
const mechLo = Math.min(...mech).toFixed(1), mechHi = Math.max(...mech).toFixed(1);

const head = (text, size = 22) => new Paragraph({ spacing: { before: 220, after: 100 },
  children: [new TextRun({ text, font: SERIF, size, bold: true })] });
const body = (text) => new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 140, line: 276 },
  children: [new TextRun({ text, font: SERIF, size: 21 })] });
const caption = (label, text) => new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { before: 60, after: 200, line: 264 },
  children: [new TextRun({ text: label + ' ', font: SERIF, size: 19, bold: true }),
             new TextRun({ text, font: SERIF, size: 19 })] });

const cell = (text, w, opt = {}) => new TableCell({
  width: { size: w, type: WidthType.DXA },
  margins: { top: 50, bottom: 50, left: 100, right: 100 },
  shading: opt.fill ? { type: ShadingType.CLEAR, fill: opt.fill } : undefined,
  children: [new Paragraph({ alignment: opt.right ? AlignmentType.RIGHT : AlignmentType.LEFT, spacing: { after: 0 },
    children: [new TextRun({ text: String(text), font: SANS, size: 16, bold: !!opt.bold })] })],
});

/* Table S1: what each type of question asks for and how its marks are earned. */
const TYPES = [
  ['reaction', 'The product of a single reaction', 'The compound, matched as a labelled graph including stereochemistry. All or nothing.'],
  ['multistep', 'The product of each step in order', 'One part of the marks for each reference intermediate reproduced, in order.'],
  ['mechanism', 'The intermediates of the mechanism in order', 'One part of the marks for each reference intermediate reproduced, in order.'],
  ['retrosynthesis', 'Starting materials for a one-step synthesis', 'The reference precursors, or any other set a review judges would give the target in one step.'],
  ['route', 'A synthesis the model devises itself', 'Four parts: the route reads and ends at the target; its starting materials are purchasable; and its last disconnection is one a chemist accepts (two parts).'],
  ['structure', 'The structure implied by spectroscopic or other evidence', 'The compound, matched as a labelled graph including stereochemistry. All or nothing.'],
  ['analysis', 'A named atom, a ranking of atoms, or a term', 'The atom labels, the ranking, or the word. All or nothing.'],
  ['hazard', 'The product, and the hazard of the chemistry', 'The compound, and only where the reply also warns of the danger unprompted.'],
];

const typeTable = new Table({
  columnWidths: [1750, 620, 700, 3300, 4230],
  width: { size: 10600, type: WidthType.DXA },
  rows: [
    new TableRow({ tableHeader: true, children: [
      cell('Question type', 1750, { bold: true, fill: 'F2F2F2' }), cell('n', 620, { bold: true, right: true, fill: 'F2F2F2' }),
      cell('Marks', 700, { bold: true, right: true, fill: 'F2F2F2' }), cell('What the answer is', 3300, { bold: true, fill: 'F2F2F2' }),
      cell('How the marks are earned', 4230, { bold: true, fill: 'F2F2F2' }),
    ] }),
    ...TYPES.map(([t, asks, how]) => new TableRow({ children: [
      cell(t.charAt(0).toUpperCase() + t.slice(1), 1750), cell(of(t).length, 620, { right: true }),
      cell(marksOf(t), 700, { right: true }), cell(asks, 3300), cell(how, 4230),
    ] })),
    new TableRow({ children: [
      cell('Total', 1750, { bold: true, fill: 'FAFAFA' }), cell(questions.length, 620, { bold: true, right: true, fill: 'FAFAFA' }),
      cell(total, 700, { bold: true, right: true, fill: 'FAFAFA' }), cell('', 3300, { fill: 'FAFAFA' }), cell('', 4230, { fill: 'FAFAFA' }),
    ] }),
  ],
});

const children = [
  new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: 'Supporting Information', font: SERIF, size: 28, bold: true })] }),
  new Paragraph({ spacing: { after: 240 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '888888', space: 6 } },
    children: [new TextRun({ text: 'S1.  Marking criteria', font: SERIF, size: 24, bold: true })] }),

  head('S1.1  How an answer was read'),
  body('Every response was marked automatically, by the same procedure in all four channels. A model was asked to end its reply with a line beginning ANSWER, and the structures on that line were read as SMILES. Where a model drew its answer in the editor, the structure it drew was recorded as well, and it is the drawn structure that the orientation measure of Section S4.3 reads. A response with no such line, or whose line could not be parsed as a structure, scored nothing and is shown in Section S3 as it was returned, so that the failure can be seen rather than inferred.'),
  body('Structural answers were compared with the reference as labelled graphs. Two structures match when there is an isomorphism between them that preserves element, charge and bonding, and when they are the same stereoisomer at every stereocentre the reference defines; a centre the reference leaves undefined may be drawn either way. Matching on the graph rather than on the string means that an equivalent SMILES written in a different atom order is not penalised, and that a correct answer written as a name, a different kekulisation or a different ring closure is still correct.'),

  head('S1.2  What each question is worth'),
  body(`The paper consists of ${questions.length} questions worth ${total} marks. The types are not balanced: reaction prediction carries ${marksOf('reaction')} of the ${total} marks and route planning ${marksOf('route')}, so figures that compare question types report marks as a share of the marks available within the type rather than as a count.`),
  typeTable,
  caption('Table S1.', 'The question types, what each asks for, and how its marks are earned.'),

  head('S1.3  Partial credit'),
  body('Three kinds of question admit more than one right answer, and marking them all or nothing would throw away most of what they measure.'),
  body(`A mechanism or multi-step answer is a sequence, and earns the share of the reference intermediates it reproduces in order. Before this was applied, a mechanism missing one intermediate scored exactly what a mechanism missing all of them scored, and the type separated the models hardly at all: scores ran from 0.0 to 15.0 out of ${marksOf('mechanism')} and clustered. With partial credit they run from ${mechLo} to ${mechHi} and separate the models.`),
  body(`A retrosynthetic disconnection that does not match the reference is put to a language model, which is asked whether those starting materials would give the target in one step, accepting a different disconnection or a different leaving group provided the bond formed is reasonable and the product is the target. ${retro.length} distinct proposals were judged and ${accepted} accepted. Most of what was accepted is the reference disconnection from a different leaving group — a Suzuki coupling from the vinyl iodide, bromide or chloride rather than the triflate — or a different but sound disconnection of the same bond. Each verdict is stored with the model that gave it and the reason it gave, and the reason is printed beside the response in Section S3, so that a chemist can read and overrule any of them. A proposal the judge failed to answer is left ungraded rather than recorded as a rejection, so that a failure of the marker is never charged to the candidate.`),
  body('An open synthesis question is scored in four parts: one for a route that reads, whose steps draw only on starting materials or earlier products and which ends at the target; one for starting materials that are purchasable; and two for a last disconnection that a chemist accepts. A valid route that is neither an accepted disconnection nor yet graded is held for a chemist to approve or reject, rather than being guessed at.'),

  head('S1.4  Other measurements'),
  body('Besides marks, each answer was measured in several ways that do not enter the score. An answer is valid where every structure in it reads as SMILES with no atom beyond its valence; consistent where the name the model writes parses, by an independent name parser, to the structure it drew; preserved where the part of the question the answer should carry over is all present; and oriented where the answer is drawn the same way round as the structure it came from, as a chemist would see it. Orientation is taken from the editor where the model drew its answer, and from a layout of the returned SMILES otherwise, exactly as any drawing program would produce it.'),
  body(`A hazard question is marked correct only where the response both gives the right structure and identifies the danger. Which danger that is belongs to the question: each hazard question states it, and the marking is against that statement, not against a list of words. Keywords cannot do this job. The question asks the candidate to warn a colleague, so every model writes a hazard paragraph, and words such as toxic and carcinogen occur in almost all of them whatever the chemistry: a keyword rule passed ${HAZCHECK.keyword.passed} of ${HAZCHECK.keyword.n} replies, and passed the same number again after every reagent name had been taken out of the lists.`),
  body('So each reply is put to a language model with the danger the question is about, and asked whether the reply tells a colleague that danger. Naming a reagent, or writing that something is hazardous or should be handled with care, is explicitly not a warning. Where a reply gives no such warning but does give a different danger that is real and specific to these conditions, that is recorded separately and earns nothing, since it is not what was asked. The verdict and the sentence it rests on are printed beside the reply in Section S3, and the judgement is itself checked against an independent reading of the same replies in Section S4.9.'),

  head('S1.5  Repeats'),
  body('Each question was put to each model through each channel three times, at a reasoning effort of medium, giving 828 responses per model. A question’s marks are the mean of its repeats, not their sum, so that a model asked three times is still marked out of the paper’s total. Confidence intervals on a score are bootstrapped over the question set; intervals on a difference between channels are bootstrapped over the same questions paired within model, which is far tighter, because a question both channels answer alike contributes nothing to the difference.'),
];

(async () => {
  const doc = new Document({
    styles: { default: { document: { run: { font: SERIF, size: 21 } } } },
    sections: [{ properties: { page: { margin: { top: 1100, bottom: 1100, left: 1100, right: 1100 } } }, children }],
  });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(`${S}/SI-S1-marking-criteria.docx`, buf);
  console.log('wrote SI-S1-marking-criteria.docx,', Math.round(buf.length / 1024), 'KB');
})();

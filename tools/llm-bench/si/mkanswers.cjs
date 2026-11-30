/*
 * Table S3, the answer book, as a Word document.
 *
 * Each question's block is rendered once by Chromium and embedded as a picture: the cells hold
 * chemical structures drawn by HexSketch, which have no faithful representation in Word's own
 * table model, and a picture keeps the drawn answer beside the marks it earned.
 */
const fs = require('node:fs');
const { chromium } = require('playwright');
const { Document, Packer, Paragraph, TextRun, ImageRun, AlignmentType, PageOrientation, BorderStyle,
        Table, TableRow, TableCell, WidthType, ShadingType } = require('docx');

const S = '/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad';
const SERIF = 'Cambria';
const pngSize = (b) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });

/**
 * The notes belonging to one question, as Word text rather than part of the picture.
 *
 * Hazard warnings and accepted-on-review verdicts are sentences, and a sentence set inside a grid
 * cell 60 mm wide made the block too tall to fit the page at a readable size. Printed here they are
 * full length, selectable and searchable, and the cell above carries only the marker.
 */
function noteBlock(notes) {
  if (!notes.length) return [];
  const cell = (t, w, opt = {}) => new TableCell({
    width: { size: w, type: WidthType.DXA }, margins: { top: 40, bottom: 40, left: 90, right: 90 },
    children: [new Paragraph({ spacing: { after: 0, line: 240 },
      children: [new TextRun({ text: t, font: SERIF, size: 17, ...opt })] })],
  });
  const head = (kind) => kind === 'hazard'
    ? 'Hazard warnings given, in the words of the reply'
    : 'Disconnections accepted on review, with the reason';
  const rows = [];
  for (const kind of ['hazard', 'judged']) {
    const set = notes.filter((x) => x.kind === kind);
    if (!set.length) continue;
    rows.push(new TableRow({ children: [new TableCell({
      columnSpan: 3, shading: { type: ShadingType.CLEAR, fill: 'F2F2F2' },
      margins: { top: 40, bottom: 40, left: 90, right: 90 },
      children: [new Paragraph({ spacing: { after: 0 }, keepNext: true, children: [new TextRun({ text: head(kind), font: SERIF, size: 17, bold: true })] })],
    })] }));
    for (const x of set) rows.push(new TableRow({ children: [cell(x.model, 1900, { bold: true }), cell(x.cond, 1800), cell(x.text, 9320)] }));
  }
  return [new Table({ columnWidths: [1900, 1800, 9320], width: { size: 13020, type: WidthType.DXA }, rows }),
    new Paragraph({ spacing: { after: 160 }, children: [] })];
}

/** The shading key, as a table of swatches in exactly the fills the cells use. */
function key() {
  const swatch = (fill) => new TableCell({
    width: { size: 340, type: WidthType.DXA }, shading: { type: ShadingType.CLEAR, fill },
    margins: { top: 30, bottom: 30, left: 30, right: 30 },
    children: [new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: ' ', size: 14 })] })],
  });
  const text = (t) => new TableCell({
    width: { size: 4000, type: WidthType.DXA }, margins: { top: 30, bottom: 30, left: 110, right: 220 },
    children: [new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: t, font: SERIF, size: 18 })] })],
  });
  return new Table({
    columnWidths: [340, 4000, 340, 4000, 340, 4000],
    width: { size: 13020, type: WidthType.DXA },
    rows: [new TableRow({ children: [
      swatch('EEF6F0'), text('Full marks on all three repeats.'),
      swatch('F9EFEE'), text('Zero on all three repeats.'),
      swatch('FFFFFF'), text('Partial marks, or marks that differed between repeats.'),
    ] })],
  });
}

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1150, height: 900 }, colorScheme: 'light', deviceScaleFactor: 2 });
  await p.goto(`file://${S}/answers.html`, { waitUntil: 'load' });
  await p.waitForTimeout(2500);
  const secs = await p.$$('section.q');
  const shots = [];
  for (let i = 0; i < secs.length; i++) {
    const f = `${S}/q/q${String(i + 1).padStart(2, '0')}.png`;
    await secs[i].screenshot({ path: f });
    shots.push(f);
  }
  console.log('captured', shots.length, 'question blocks');
  await b.close();

  // Page text width in landscape A4 with 14 mm side margins: 297 - 28 = 269 mm = 10.6 in = 1017 px.
  const MAX_W = 1000, MAX_H = 620;
  const children = [
    new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: 'Supporting Information', font: SERIF, size: 28, bold: true })] }),
    new Paragraph({ spacing: { after: 200 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '888888', space: 6 } },
      children: [new TextRun({ text: 'S3.  Model responses to each examination question', font: SERIF, size: 24, bold: true })] }),
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 140, line: 276 }, children: [new TextRun({
      text: 'Five language models were presented with the same 69-question organic chemistry examination through four input channels: each structure as a systematic name with no tools; as SMILES with no tools; as SMILES with the HexSketch chemistry tools and no editor; and as a drawing in the HexSketch editor with the same tools. Each question was put to each model three times.', font: SERIF, size: 21 })] }),
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 140, line: 276 }, children: [new TextRun({
      text: 'In the tables below, each cell shows the structure the model gave as its answer on the first of the three repeats. Beneath it are the marks awarded on all three repeats, in order, so that a cell reports both what the model answered and whether it answered the same way again. A dash marks a repeat for which no response was recorded; italic text marks a response that returned no answer line, or one that could not be parsed as a structure. The shading of a cell is explained in the key below. On the hazard questions a cell records whether the reply warned of the danger unprompted, and the warning itself is printed in full beneath the table; where a retrosynthetic disconnection other than the reference was accepted on review, the reason is printed there too. The marking criteria are set out in Section S1 and the questions themselves in Section S2.', font: SERIF, size: 21 })] }),
    key(),
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 240, line: 276 }, children: [
      new TextRun({ text: 'Table S3. ', font: SERIF, size: 21, bold: true }),
      new TextRun({ text: 'Responses of five language models to each of the 69 examination questions, by input channel, with marks from three independent repeats.', font: SERIF, size: 21 })] }),
  ];
  const notes = JSON.parse(fs.readFileSync(`${S}/answers-notes.json`, 'utf8'));
  for (const [i, f] of shots.entries()) {
    const png = fs.readFileSync(f);
    const d = pngSize(png);
    let w = MAX_W, h = Math.round(MAX_W * d.h / d.w);
    if (h > MAX_H) { h = MAX_H; w = Math.round(MAX_H * d.w / d.h); }
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 120 },
      children: [new ImageRun({ data: png, type: 'png', transformation: { width: w, height: h } })] }));
    children.push(...noteBlock(notes.filter((x) => x.q === i + 1)));
  }
  const doc = new Document({
    styles: { default: { document: { run: { font: SERIF, size: 21 } } } },
    sections: [{ properties: { page: { size: { orientation: PageOrientation.LANDSCAPE }, margin: { top: 1000, bottom: 1000, left: 800, right: 800 } } }, children }],
  });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(`${S}/SI-S3-model-responses.docx`, buf);
  console.log('wrote SI-S3-model-responses.docx,', Math.round(buf.length / 1024), 'KB');
})();

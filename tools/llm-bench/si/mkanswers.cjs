/*
 * Table S3, the answer book, as a Word document.
 *
 * Each question's block is rendered once by Chromium and embedded as a picture: the cells hold
 * chemical structures drawn by HexSketch, which have no faithful representation in Word's own
 * table model, and a picture keeps the drawn answer beside the marks it earned.
 */
const fs = require('node:fs');
const { chromium } = require('playwright');
const { Document, Packer, Paragraph, TextRun, ImageRun, AlignmentType, PageOrientation, BorderStyle } = require('docx');

const S = '/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad';
const SERIF = 'Cambria';
const pngSize = (b) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });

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
      text: 'In the tables below, each cell shows the response given on the first of the three repeats, rendered as a structure; for the HexSketch channel this is the structure the model drew in the editor where it drew one. Beneath each response are the marks awarded on all three repeats, in order, so that a cell reports both what the model answered and whether it answered the same way again. Light green shading indicates full marks on all three repeats and light red zero on all three; a dash indicates a repeat for which no response was recorded.', font: SERIF, size: 21 })] }),
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 240, line: 276 }, children: [
      new TextRun({ text: 'Table S3. ', font: SERIF, size: 21, bold: true }),
      new TextRun({ text: 'Responses of five language models to each of the 69 examination questions, by input channel, with marks from three independent repeats.', font: SERIF, size: 21 })] }),
  ];
  for (const f of shots) {
    const png = fs.readFileSync(f);
    const d = pngSize(png);
    let w = MAX_W, h = Math.round(MAX_W * d.h / d.w);
    if (h > MAX_H) { h = MAX_H; w = Math.round(MAX_H * d.w / d.h); }
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 120 },
      children: [new ImageRun({ data: png, type: 'png', transformation: { width: w, height: h } })] }));
  }
  const doc = new Document({
    styles: { default: { document: { run: { font: SERIF, size: 21 } } } },
    sections: [{ properties: { page: { size: { orientation: PageOrientation.LANDSCAPE }, margin: { top: 1000, bottom: 1000, left: 800, right: 800 } } }, children }],
  });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(`${S}/SI-S3-model-responses.docx`, buf);
  console.log('wrote SI-S3-model-responses.docx,', Math.round(buf.length / 1024), 'KB');
})();

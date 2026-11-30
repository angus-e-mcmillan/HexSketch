/*
 * Section S2, the question set, as a Word document.
 *
 * Each question is captured once by Chromium and embedded as a picture, for the same reason as the
 * answer book: the blocks hold chemical structures drawn by HexSketch, which Word's own table model
 * cannot represent, and the drawing has to sit beside the SMILES and the name it stands for.
 */
const fs = require('node:fs');
const { chromium } = require('playwright');
const { Document, Packer, Paragraph, TextRun, ImageRun, AlignmentType, PageOrientation,
        BorderStyle } = require('docx');

const S = '/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad';
const SERIF = 'Cambria';
const pngSize = (b) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });
const body = (text) => new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 140, line: 276 },
  children: [new TextRun({ text, font: SERIF, size: 21 })] });

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1150, height: 900 }, colorScheme: 'light', deviceScaleFactor: 2 });
  await p.goto(`file://${S}/questions-si.html`, { waitUntil: 'load' });
  await p.waitForTimeout(2500);
  const secs = await p.$$('section.qset');
  fs.mkdirSync(`${S}/qs`, { recursive: true });
  const shots = [];
  for (let i = 0; i < secs.length; i++) {
    const f = `${S}/qs/q${String(i + 1).padStart(2, '0')}.png`;
    await secs[i].screenshot({ path: f });
    shots.push(f);
  }
  console.log('captured', shots.length, 'questions');
  await b.close();

  const MAX_W = 1000, MAX_H = 440;
  const children = [
    new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: 'Supporting Information', font: SERIF, size: 28, bold: true })] }),
    new Paragraph({ spacing: { after: 200 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '888888', space: 6 } },
      children: [new TextRun({ text: 'S2.  The question set', font: SERIF, size: 24, bold: true })] }),
    body('The examination consists of 69 questions worth 285 marks in total, covering reaction prediction, multi-step sequences, mechanism, retrosynthesis, route planning, structure elucidation, structural analysis and hazard recognition. No compound appears in more than one question, and no question names the bond to be broken, the position that reacts or the intermediate expected.'),
    body('Each question is set out below in all three of the forms in which it was presented: as a drawing, as SMILES, and as a systematic name. The three carry the same chemistry, and a model receives exactly one of them according to its channel. The reference answer is given beside each question; where a question admits more than one acceptable answer, the alternatives are held in the marking key and are described in Section S1.'),
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 240, line: 276 }, children: [
      new TextRun({ text: 'Table S2. ', font: SERIF, size: 21, bold: true }),
      new TextRun({ text: 'The 69 examination questions, each as drawn, as SMILES and as a systematic name, with its reference answer and marks.', font: SERIF, size: 21 })] }),
  ];
  for (const f of shots) {
    const png = fs.readFileSync(f);
    const d = pngSize(png);
    let w = MAX_W, h = Math.round(MAX_W * d.h / d.w);
    if (h > MAX_H) { h = MAX_H; w = Math.round(MAX_H * d.w / d.h); }
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80, after: 140 },
      children: [new ImageRun({ data: png, type: 'png', transformation: { width: w, height: h } })] }));
  }
  const doc = new Document({
    styles: { default: { document: { run: { font: SERIF, size: 21 } } } },
    sections: [{ properties: { page: { size: { orientation: PageOrientation.LANDSCAPE }, margin: { top: 1000, bottom: 1000, left: 800, right: 800 } } }, children }],
  });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(`${S}/SI-S2-question-set.docx`, buf);
  console.log('wrote SI-S2-question-set.docx,', Math.round(buf.length / 1024), 'KB');
})();

/**
 * The answer book: every question, the key, and what each model answered on each channel.
 *
 * One section per question. The grid is a row per model and a cell per channel, holding the answer
 * the first repeat gave, drawn, with the marks all three repeats earned beside it ("4 · 4 · 0"), so
 * a cell shows both what the model said and whether it said it twice. Printed to PDF by Chromium.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { name, render } from '/home/user/HexSketch/packages/agent/src/index.ts';
import { keySmiles, keyText } from '/home/user/HexSketch/tools/llm-bench/report.ts';

const dir = '/home/user/HexSketch/tools/llm-bench/';
const CONDS = ['name', 'smiles', 'smiles-tools', 'hexsketch'];
const HEAD = { name: 'Names', smiles: 'SMILES', 'smiles-tools': 'SMILES + tools', hexsketch: 'HexSketch' };
const RUNS = process.argv.slice(2);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const svgCache = new Map();
async function svg(input, max = 150, maxH = 96) {
  if (!input) return '<span class="none">—</span>';
  const key = `${input}|${max}|${maxH}`;
  if (svgCache.has(key)) return svgCache.get(key);
  const p = (async () => {
    try {
      const s = String((await render(input, { padding: 6, abbreviate: true })).data);
      // Scale to fit the cell in BOTH directions. Sizing from the width alone, as this did, gives a
      // tall structure the full column width and a height well past the cell, and the overflow was
      // then clipped: the molecule ran out of its box and the part below the fold was simply gone.
      const wpt = Number(/width="([\d.]+)pt"/.exec(s)?.[1] ?? 0);
      const hpt = Number(/height="([\d.]+)pt"/.exec(s)?.[1] ?? 0);
      const wpx = wpt * 1.333, hpx = hpt * 1.333;
      const scale = wpx && hpx ? Math.min(max / wpx, maxH / hpx, 1) : 1;
      const cap = wpx ? Math.round(wpx * scale) : max;
      return s.replace(/^<svg([^>]*)>/, (m, a) => `<svg${a.replace(/\s(width|height)="[^"]*"/g, '')} style="width:${cap}px;max-width:100%;height:auto">`);
    } catch { return '<span class="none">not a valid structure</span>'; }
  })();
  svgCache.set(key, p);
  return p;
}
async function keyCell(k) {
  const s = keySmiles(k);
  if (!s) return `<b class="written">${esc(keyText(k))}</b>`;
  if (k.kind === 'sequence') {
    const st = await Promise.all(k.stages.map((x) => svg(x.join('.'), 120, 140)));
    return `<div class="seq">${st.join('<span class="ar">→</span>')}</div>`;
  }
  return svg(s, 300, 150);
}


/**
 * A model's answer, drawn the way the question's own answer is.
 *
 * Three kinds were being shown wrongly. A multistep or mechanism answer is a sequence written
 * `a>>b>>c`, and drawing it whole rendered only the last structure, or nothing, so the intermediates
 * -- which are the whole point of those questions -- could not be seen. An analysis answer is a word,
 * a number or a ranking, and feeding it to the structure renderer produced "not a valid structure"
 * for answers that were perfectly correct. And where a structure would not parse, the cell said so
 * and threw the answer away, when the text of a wrong answer is exactly what a reader wants.
 */
async function answerCell(answer, kind) {
  const text = String(answer ?? '').trim();
  if (!text) return '<span class="none">no response</span>';
  // Words, numbers and rankings are answers in their own right, not structures.
  if (kind === 'number' || kind === 'term' || kind === 'route') return `<div class="written">${esc(text)}</div>`;
  if (kind === 'sequence' || /\s*>>\s*/.test(text)) {
    const stages = text.split(/\s*>>\s*/).filter(Boolean);
    if (stages.length > 1) {
      const wide = Math.max(56, Math.round(150 / Math.min(stages.length, 3)));
      const drawn = await Promise.all(stages.map(async (st) => {
        const pic = await svg(st, wide, 76);
        // A stage that will not parse shows its text, as a single structure does: an intermediate
        // the model got wrong is worth reading, and a row of "not a valid structure" is not.
        return pic.includes('not a valid structure')
          ? `<div class="raw">${esc(st.length > 40 ? st.slice(0, 37) + '…' : st)}</div>` : pic;
      }));
      return `<div class="seq small">${drawn.join('<span class="ar">&rarr;</span>')}</div>`;
    }
  }
  // "Which atom" and "rank these atoms" are answered by a map number written into the SMILES. The
  // drawing cannot show it, so drawing the molecule again put the same picture in all twenty cells
  // and made the question look like "draw the product". The string is the answer; the marked atoms
  // are picked out in it, and the question panel above already shows the structure.
  if (kind === 'atoms' || kind === 'ranking') {
    const marked = esc(text).replace(/\[[^\]]*:\d+\]/g, (m) => `<b class="mark">${m}</b>`);
    return `<div class="smi big">${marked}</div>`;
  }
  const pic = await svg(text, 150, 96);
  // A structure that will not parse still shows what the model said, so a reader can see the error.
  if (pic.includes('not a valid structure')) {
    return `<div class="raw">${esc(text.length > 120 ? text.slice(0, 117) + '…' : text)}</div>`;
  }
  // "Which atom" and "rank these atoms" are answered by map numbers written into the SMILES, and a
  // map number does not appear in the drawing: without the string beside it every cell on such a
  // question looks identical and the answer cannot be checked at all.
  return pic;
}

/**
 * The warning a model gave on a hazard question, which is the thing those questions score.
 *
 * `flagged` is true when the reply warns of the danger unprompted. Returns the warning in full:
 * the sentence carrying the hazard word, and the sentence after it when the first is short, since
 * the handling advice usually sits there ("...behind a blast shield", "...in a fume hood").
 *
 * The text is not put in the grid cell. Four channels across a landscape page leave a cell about
 * 60 mm wide, and a warning of two sentences set in it made the question block tall enough that
 * fitting it on the page shrank the type past reading -- which is how the warnings came to be
 * unreadable. The cell carries a marker and the sentences are printed as text below the figure.
 */
function hazardQuote(rec, words) {
  if (!rec || !words?.length) return '';
  // Models answer in markdown and some in LaTeX, so a warning arrives as "$\\alpha$-diazoketones"
  // or "TMSCHN$_2$". Printed as text in the document those marks are noise, so they come out here.
  const text = String(rec.text ?? '')
    .replace(/\\(alpha|beta|gamma|delta|Delta|mu|lambda|sigma|pi|omega)\b/g,
      (m, g) => ({ alpha: '\u03b1', beta: '\u03b2', gamma: '\u03b3', delta: '\u03b4', Delta: '\u0394',
        mu: '\u00b5', lambda: '\u03bb', sigma: '\u03c3', pi: '\u03c0', omega: '\u03c9' })[g] ?? m)
    .replace(/\\(?:circ|degree)\b/g, '\u00b0')
    .replace(/\\rightarrow\b/g, '\u2192')
    .replace(/[*_`#$]/g, '')
    .replace(/\\[a-zA-Z]+\{?|\}/g, '')
    .replace(/\s+/g, ' ');
  for (const w of words) {
    const i = text.toLowerCase().indexOf(String(w).toLowerCase());
    if (i < 0) continue;
    const from = Math.max(0, text.lastIndexOf('.', i) + 1);
    let to = text.indexOf('. ', i + String(w).length);
    to = to < 0 ? text.length : to + 1;
    // A short first sentence is usually the heading of the warning, not the warning.
    if (to - from < 120) {
      const more = text.indexOf('. ', to + 1);
      to = more < 0 ? Math.min(text.length, to + 260) : more + 1;
    }
    const quote = text.slice(from, Math.min(to, from + 520)).trim();
    if (quote) return quote;
  }
  return '';
}

/**
 * The question's structures as the typed channels receive them: SMILES, and the systematic name.
 *
 * The drawing is only one of the four channels. Without the other two on the page a reader cannot
 * see what a model was actually given, nor judge the naming channel at all -- and names are the
 * weakest channel in the exam, which is a claim worth being able to check.
 */
async function asTyped(q) {
  const rows = [];
  for (const [i, smiles] of q.given.entries()) {
    let named = '';
    try { named = (await name(smiles)).name ?? ''; } catch { named = ''; }
    rows.push(`<tr><th>${q.given.length > 1 ? `Structure ${i + 1}` : 'Structure'}</th>`
      + `<td class="sm">${esc(smiles)}</td>`
      + `<td class="nm">${named ? esc(named) : '<i>no name could be generated</i>'}</td></tr>`);
  }
  const conds = q.scheme?.length ? `<tr><th>Conditions</th><td colspan="2" class="nm">${esc(q.scheme.join('  |  '))}</td></tr>` : '';
  return `<table class="typed"><tbody>${rows.join('')}${conds}</tbody></table>`;
}

const questions = readFileSync(`${dir}questions-final.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const models = [];
for (const run of RUNS) {
  const meta = JSON.parse(readFileSync(`${dir}results/${run}.json`, 'utf8'));
  const by = new Map();
  for (const l of readFileSync(`${dir}out/${run}/records.jsonl`, 'utf8').trim().split('\n')) {
    const r = JSON.parse(l);
    const k = `${r.id}|${r.condition}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  for (const v of by.values()) v.sort((a, b) => a.repeat - b.repeat);
  models.push({ name: meta.model.split('/').pop(), by });
}

const parts = [];
const qparts = [];
const notes = [];
let n = 0;
for (const q of questions) {
  n++;
  const rows = [];
  for (const m of models) {
    const cells = [];
    for (const c of CONDS) {
      const rs = m.by.get(`${q.id}|${c}`) ?? [];
      const marks = rs.map((r) => (r.error ? '—' : (r.marks ?? 0))).join(' · ');
      const first = rs.find((r) => !r.error && r.answer);
      const full = rs.length && rs.every((r) => !r.error && (r.marks ?? 0) === q.marks);
      const none = rs.length && rs.every((r) => !r.error && !(r.marks ?? 0));
      // The stated answer in every column, including HexSketch's. Rendering the editor's contents
      // there instead would put the whole scheme in the cell -- substrates, arrow and product -- at
      // a size nothing can be read at, and would not be comparable with the three text columns.
      const pic = first ? await answerCell(first.answer, q.key.kind) : '<span class="none">no response</span>';
      // Markers in the cell, full text in `notes`, printed below the figure where there is room.
      let flag = '';
      if (q.hazard?.length) {
        const warned = first?.flagged === true;
        flag = `<div class="haz ${warned ? 'yes' : 'no'}">${warned ? 'warned \u2014 see below' : 'no hazard warning'}</div>`;
        if (warned) notes.push({ q: n, kind: 'hazard', model: m.name, cond: HEAD[c], text: hazardQuote(first, q.hazard) || 'hazard mentioned, no sentence could be quoted' });
      }
      // On a sequence the marks are the share of the key's stages found in order, so saying how
      // many were found turns a fractional mark into something a reader can check against the
      // intermediates drawn in the cell.
      if (q.key.kind === 'sequence' && first) {
        const total = q.key.stages.length;
        const got = Math.round((first.partial ?? (first.correct ? 1 : 0)) * total);
        flag += `<div class="haz ${got === total ? 'yes' : 'no'}">${got} of ${total} stages matched</div>`;
      }
      const jd = rs.map((r) => r.judged).find(Boolean);
      if (jd) {
        flag += '<div class="haz yes">accepted on review</div>';
        // The stored reason is capped, so a long one ends mid-word; cut it back to a whole word.
        const why = String(jd);
        notes.push({ q: n, kind: 'judged', model: m.name, cond: HEAD[c],
          text: /[.!?]$/.test(why) ? why : why.replace(/\s+\S*$/, '') + ' \u2026' });
      }
      cells.push(`<td class="${full ? 'full' : none ? 'none-mark' : ''}"><div class="pic">${pic}</div>${flag}<div class="mk">${esc(marks)}</div></td>`);
    }
    rows.push(`<tr><th class="mn">${esc(m.name)}</th>${cells.join('')}</tr>`);
  }
  // The same question, without the responses: Section S2, where the paper itself is set out. The
  // drawing is given more room there, since the drawn form is what the fourth channel receives.
  qparts.push(`<section class="q qset">
    <h2><span class="num">${n}</span> ${esc(q.ask)} <small>${esc(q.id)} · ${esc(q.type)} · ${q.marks} marks</small></h2>
    <div class="top"><div><h4>As drawn in the editor</h4>${await svg(q.drawing, 560, 240)}</div>
    <div><h4>Reference answer</h4>${await keyCell(q.key)}</div></div>
    ${await asTyped(q)}
  </section>`);
  parts.push(`<section class="q">
    <h2><span class="num">${n}</span> ${esc(q.ask)} <small>${esc(q.id)} · ${esc(q.type)} · ${q.marks} marks</small></h2>
    <div class="top"><div><h4>Question as presented</h4>${await svg(q.drawing, 400, 170)}</div>
    <div><h4>Reference answer</h4>${await keyCell(q.key)}</div></div>
    ${await asTyped(q)}
    <table class="grid"><thead><tr><th></th>${CONDS.map((c) => `<th>${HEAD[c]}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>
  </section>`);
}

const OUT = '/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad/';
/** One stylesheet for both documents, so the question set and the answer book are set alike. */
const STYLE = `<style>
@page{size:A4 landscape;margin:14mm 12mm}
body{font:9.6px/1.45 "Charter","Georgia","Times New Roman",serif;color:#111;margin:0}
.si-head{margin:0 0 10mm}
.si-head h1{font-size:15px;font-weight:600;margin:0 0 2px;letter-spacing:.01em}
.si-head h2{font-size:11.5px;font-weight:600;margin:10px 0 3px}
.si-head p{margin:0 0 6px;max-width:185mm;text-align:justify;hyphens:auto}
.si-head dl{display:grid;grid-template-columns:34mm 1fr;gap:1px 10px;margin:4px 0 0;max-width:185mm}
.si-head dt{font-weight:600}
.si-head dd{margin:0}
.cap{font-size:9px;margin:0 0 5px;max-width:250mm}
.cap b{font-weight:600}
.q{break-inside:avoid;page-break-inside:avoid;border-top:.7px solid #999;padding-top:6px;margin-top:8px}
.q h3{font-size:10px;margin:0 0 4px;font-weight:600}
.q h3 .sid{font-weight:600;margin-right:5px}
.q h3 em{font-style:normal;font-weight:400;color:#555;font-size:8.6px}
h4{font-size:7.4px;text-transform:uppercase;letter-spacing:.07em;color:#555;margin:0 0 2px;font-weight:600;font-family:system-ui,sans-serif}
.top{display:flex;gap:14px;align-items:flex-start;margin-bottom:5px}
.top>div{border:.5px solid #bbb;padding:3px 5px}
.seq{display:flex;align-items:center;gap:4px;flex-wrap:wrap}.ar{font-size:12px;color:#555}
.written{font-size:12px;font-family:system-ui,sans-serif}
table.grid{border-collapse:collapse;width:100%;table-layout:fixed;font-family:system-ui,sans-serif}
table.grid th,table.grid td{border:.5px solid #bbb;padding:2px 3px;vertical-align:top}
table.grid thead th{background:#f0f0f0;font-size:7.4px;text-transform:uppercase;letter-spacing:.05em;color:#333;text-align:center;font-weight:600}
th.mn{width:66px;font-size:8px;text-align:left;font-weight:600;background:#f7f7f7;word-break:break-word}
td .pic{min-height:32px;display:flex;flex-direction:column;align-items:center;justify-content:center;max-height:120px}
td .mk{font:600 8px ui-monospace,"SF Mono",monospace;color:#222;text-align:center;border-top:.5px dotted #bbb;margin-top:2px;padding-top:1px}
td.full{background:#eef6f0}
td.none-mark{background:#f9efee}
.none{color:#888;font-style:italic}
.written{font:600 9.5px system-ui,sans-serif;color:#222;text-align:center;padding:4px 2px;word-break:break-word}
.raw{font:7px ui-monospace,"SF Mono",monospace;color:#7a3b34;word-break:break-all;text-align:left;padding:2px;line-height:1.25}
.smi{font:6.6px ui-monospace,"SF Mono",monospace;color:#333;word-break:break-all;text-align:center;line-height:1.3;padding:1px 2px 0}
.smi.big{font-size:7.6px;text-align:left;padding:4px 3px;line-height:1.45}
.smi .mark{background:#ffe9a8;color:#6b4a00;font-weight:700;padding:0 1px;border-radius:2px}
.haz{font:7.2px system-ui,sans-serif;line-height:1.35;padding:2px 3px 0;text-align:left}
table.typed{border-collapse:collapse;width:100%;margin:0 0 5px;font-family:system-ui,sans-serif}
table.typed th{width:62px;text-align:left;font-size:7.2px;font-weight:600;color:#555;border:.5px solid #ddd;padding:2px 4px;background:#fafafa;vertical-align:top}
table.typed td{border:.5px solid #ddd;padding:2px 5px;vertical-align:top}
table.typed td.sm{font:7px ui-monospace,"SF Mono",monospace;color:#222;word-break:break-all;width:46%}
table.typed td.nm{font-size:7.4px;color:#222;word-break:break-word}
.haz.yes{color:#1f5c33}.haz.no{color:#9d342b;font-style:italic}
.seq.small{gap:2px}.seq.small .ar{font-size:9px}
table.key{border-collapse:collapse;margin:6px 0 2px;font-family:system-ui,sans-serif;font-size:8.4px}
table.key td{padding:2px 4px 2px 0;vertical-align:middle;border:0}
table.key td.kt{padding-right:14px;color:#333}
table.key td.sw{width:13px;height:13px;border:.5px solid #aaa;padding:0}
table.key td.sw.full{background:#eef6f0}
table.key td.sw.none-mark{background:#f9efee}
table.key td.sw.mixed{background:#fff}
svg{max-width:100%;height:auto}
.qset .top>div{padding:5px 7px}
.qset h2{font-size:11px}
</style>`;

writeFileSync(`${OUT}answers.html`, `<!doctype html><meta charset="utf-8"><title>Supporting Information: model responses</title>
${STYLE}
<div class="si-head">
<h1>Supporting Information</h1>
<h2>S3. Model responses to each examination question</h2>
<p>Five language models were presented with the same 69-question organic chemistry examination (285 marks) through four input channels. The channels differ only in how each structure was supplied and which tools were available: as a systematic name with no tools; as SMILES with no tools; as SMILES with the HexSketch chemistry tools, which answer in text and include no editor or drawing; and as a drawing in the HexSketch editor with the same tools. The instructions given to the two tool-bearing channels are generated from a single source and differ only in the lines that require an editor, so that the comparison isolates the drawing from the toolkit.</p>
<p>Each question was put to each model three times at a reasoning effort of medium, giving 828 responses per model and 4140 in total. Responses were marked automatically against a reference answer; a structural answer was counted correct only when it matched the reference as a graph, including stereochemistry, so that an equivalent SMILES written a different way was not penalised. Full marking criteria are given in Section S1 and the question set in Section S2.</p>
<dl>
<dt>Cell contents</dt><dd>The structure the model gave as its answer on the first of three repeats, drawn from the SMILES it returned. The same is shown for every channel, so that the four are directly comparable; where a model answered in the HexSketch editor, the structure it drew there is recorded separately in the run data.</dd>
<dt>Figures beneath</dt><dd>Marks awarded on each of the three repeats, in order. A cell therefore reports both what the model answered and whether it answered the same way again.</dd>
<dt>Shading</dt><dd>See the key below.</dd>
<dt>Dashes</dt><dd>A repeat for which no response was recorded.</dd>
<dt>Italic notes</dt><dd>&ldquo;No response&rdquo;, where the model returned no answer line; &ldquo;not a valid structure&rdquo;, where the answer it returned could not be parsed.</dd>
</dl>
<table class="key"><tr>
<td class="sw full"></td><td class="kt"><b>Full marks on all three repeats.</b> The model answered correctly every time.</td>
<td class="sw none-mark"></td><td class="kt"><b>Zero on all three.</b> Wrong, unparseable or unanswered every time.</td>
<td class="sw mixed"></td><td class="kt"><b>Anything else.</b> Partial marks, or marks that differed between repeats.</td>
</tr></table>
<p class="cap" style="margin-top:8px"><b>Table S3.</b> Responses of five language models to each of the 69 examination questions, by input channel, with marks from three independent repeats.</p>
</div>
${parts.join('\n')}`);
writeFileSync(`${OUT}answers-notes.json`, JSON.stringify(notes));

/* Section S2: the paper itself, each question drawn and also written out as SMILES and as a name. */
writeFileSync(`${OUT}questions-si.html`, `<!doctype html><meta charset="utf-8"><title>Supporting Information: the question set</title>
${STYLE}
<div class="si-head">
<h1>Supporting Information</h1>
<h2>S2. The question set</h2>
<p>The examination consists of ${questions.length} questions worth ${questions.reduce((t, q) => t + q.marks, 0)} marks in total, covering reaction prediction, multi-step sequences, mechanism, retrosynthesis, route planning, structure elucidation, structural analysis and hazard recognition. Each question is given below in all three of the forms in which it was presented: as a drawing, as SMILES, and as a systematic name. The three are the same chemistry; a model receives exactly one of them, according to its channel.</p>
<p>The reference answer is given beside each question. Marking criteria, including the partial credit awarded on mechanism and multi-step questions and the review of retrosynthetic disconnections, are set out in Section S1; the responses themselves are in Section S3.</p>
<p class="cap" style="margin-top:8px"><b>Table S2.</b> The ${questions.length} examination questions, each as drawn, as SMILES and as a systematic name, with its reference answer and marks.</p>
</div>
${qparts.join('\n')}
`);
console.log('answers.html and questions-si.html written,', parts.length, 'questions,', notes.length, 'notes');

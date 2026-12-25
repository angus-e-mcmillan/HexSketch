import type { Depiction, Primitive } from './layout.ts';
import { fontFamily, textWidth } from './fonts.ts';

/**
 * Vector PDF of a depiction, for Word (ChemDraw puts PDF on the Mac
 * pasteboard for the same reason: it stays sharp at any zoom and in print).
 * Labels use the PDF base-14 fonts Helvetica and Helvetica-Bold, so nothing
 * is embedded and files are a few kilobytes.
 */
export function toPdf(dep: Depiction, opts: { padding?: number } = {}): Uint8Array {
  const pad = opts.padding ?? 3;
  const { x0, y0, x1, y1 } = dep.bounds;
  const W = x1 - x0 + 2 * pad, H = y1 - y0 + 2 * pad;
  const X = (x: number) => (x - x0 + pad).toFixed(3);
  const Y = (y: number) => (H - (y - y0 + pad)).toFixed(3);
  const ops: string[] = ['0 g 0 G', '1 J 1 j'.replace('1 J', '0 J')];

  const pathOps = (d: string): string[] => {
    const out: string[] = [];
    for (const m of d.matchAll(/([MLCZ])([^MLCZ]*)/g)) {
      const nums = [...m[2]!.matchAll(/-?[\d.]+(?:e-?\d+)?/g)].map((n) => Number(n[0]));
      const pts: string[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push(`${X(nums[i]!)} ${Y(nums[i + 1]!)}`);
      if (m[1] === 'M') out.push(`${pts[0]} m`);
      else if (m[1] === 'L') pts.forEach((p) => out.push(`${p} l`));
      else if (m[1] === 'C') for (let i = 0; i + 2 < pts.length; i += 3) out.push(`${pts[i]} ${pts[i + 1]} ${pts[i + 2]} c`);
      else if (m[1] === 'Z') out.push('h');
    }
    return out;
  };

  const rgb = (h: string) => [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');
  // Backgrounds (highlights, ring fills) first, then everything else in order.
  for (const p of dep.primitives) if (p.background) emit(p);
  for (const p of dep.primitives) if (!p.background) emit(p);

  function emit(p: Primitive) {
    const c = p.color ? rgb(p.color) : '0 0 0';
    // Shaded fills have no gradient here: a lighter tint of the colour stands in.
    const fc = p.kind === 'fillPath' && p.shade ? rgb(tint(p.color ?? '#000000')) : c;
    ops.push(`${fc} rg ${c} RG`);
    const dash = 'dash' in p && p.dash ? `[${p.dash.map((d) => d.toFixed(2)).join(' ')}] 0 d` : '[] 0 d';
    const cap = 'cap' in p && p.cap === 'round' ? '1 J' : '0 J';
    switch (p.kind) {
      case 'polygon':
        ops.push(`${X(p.points[0]!.x)} ${Y(p.points[0]!.y)} m`, ...p.points.slice(1).map((q) => `${X(q.x)} ${Y(q.y)} l`), 'h f');
        break;
      case 'fillPath':
        ops.push(...pathOps(p.d), 'f');
        break;
      case 'line':
        ops.push(`${p.width.toFixed(3)} w`, cap, dash, `${X(p.a.x)} ${Y(p.a.y)} m ${X(p.b.x)} ${Y(p.b.y)} l S`, '[] 0 d 0 J');
        break;
      case 'path':
        ops.push(`${p.width.toFixed(3)} w`, cap, dash, ...pathOps(p.d), 'S', '[] 0 d 0 J');
        break;
      case 'circle': {
        const k = 0.5523 * p.r, cx = p.c.x, cy = p.c.y, r = p.r;
        ops.push(`${p.width.toFixed(3)} w`, `${X(cx + r)} ${Y(cy)} m`,
          `${X(cx + r)} ${Y(cy + k)} ${X(cx + k)} ${Y(cy + r)} ${X(cx)} ${Y(cy + r)} c`,
          `${X(cx - k)} ${Y(cy + r)} ${X(cx - r)} ${Y(cy + k)} ${X(cx - r)} ${Y(cy)} c`,
          `${X(cx - r)} ${Y(cy - k)} ${X(cx - k)} ${Y(cy - r)} ${X(cx)} ${Y(cy - r)} c`,
          `${X(cx + k)} ${Y(cy - r)} ${X(cx + r)} ${Y(cy - k)} ${X(cx + r)} ${Y(cy)} c`, 'S');
        break;
      }
      case 'text': {
        const bold = p.caption ? !!p.bold || dep.style.captionFont.toLowerCase().includes('bold') : dep.style.labelBold;
        // Standard 14 fonts: F1-F4 Helvetica, F5-F8 Times, F9-F12 Courier (regular, bold, oblique, bold oblique).
        const fam = fontFamily(p.caption ? p.font ?? dep.style.captionFont : dep.style.labelFont);
        const font = `F${(fam === 'times' ? 5 : fam === 'courier' ? 9 : 1) + (bold ? 1 : 0) + (p.italic ? 2 : 0)}`;
        // Greek and arrows are not in WinAnsi: they are set in Symbol, the
        // base-14 font that has them, so a caption prints what it says.
        const fontName = p.caption ? p.font ?? dep.style.captionFont : dep.style.labelFont;
        let x = p.run.x;
        for (const seg of segments(p.run.text)) {
          ops.push(`BT /${seg.symbol ? 'F13' : font} ${p.run.size.toFixed(3)} Tf ${X(x)} ${Y(p.run.y)} Td (${seg.text}) Tj ET`);
          x += seg.symbol ? (seg.width * p.run.size) / 1000 : textWidth(seg.plain, p.run.size, bold, fontName);
        }
        break;
      }
    }
  }

  const content = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(3)} ${H.toFixed(3)}] /Resources << /Font << ${PDF_FONTS.map((_, i) => `/F${i + 1} ${i + 5} 0 R`).join(' ')} >> >> /Contents 4 0 R >>`,
    `<< /Length ${byteLength(content)} >>\nstream\n${content}\nendstream`,
    // Symbol brings its own encoding; naming WinAnsi for it would lose the Greek.
    ...PDF_FONTS.map((name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name}${name === 'Symbol' ? '' : ' /Encoding /WinAnsiEncoding'} >>`),
  ];
  let out = '%PDF-1.4\n%âãÏÓ\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => { offsets.push(byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return latin1(out);
}

/** Halfway from a colour to white. */
function tint(h: string): string {
  return '#' + [1, 3, 5].map((i) => Math.round((parseInt(h.slice(i, i + 2), 16) + 255) / 2).toString(16).padStart(2, '0')).join('');
}

/**
 * Text split into pieces that one PDF font can set: the document's own font
 * for WinAnsi characters, Symbol for the Greek letters and arrows a chemist
 * writes. Each piece comes escaped as a PDF string; `plain` is what it says,
 * for measuring, and `width` is a Symbol piece's own width (1/1000 em).
 */
function segments(text: string): { text: string; plain: string; symbol: boolean; width: number }[] {
  const out: { text: string; plain: string; symbol: boolean; width: number }[] = [];
  // U+2212 minus is an en dash in WinAnsi, which reads as a minus.
  for (const ch of text.replace(/\u2212/g, '\u2013')) {
    const sym = SYMBOL[ch];
    const code = sym ? sym[0] : WINANSI[ch] ?? ((ch.codePointAt(0) ?? 0) <= 0xff && ch >= ' ' ? ch.codePointAt(0)! : 0x3f);
    const last = out[out.length - 1];
    let piece = last && last.symbol === !!sym ? last : undefined;
    if (!piece) { piece = { text: '', plain: '', symbol: !!sym, width: 0 }; out.push(piece); }
    piece.text += escapeByte(code);
    piece.plain += sym ? ch : String.fromCharCode(code);
    piece.width += sym ? sym[1] : 0;
  }
  return out;
}

const escapeByte = (code: number) => (code === 0x28 || code === 0x29 || code === 0x5c ? `\\${String.fromCharCode(code)}`
  : code >= 0x20 && code <= 0x7e ? String.fromCharCode(code) : `\\${code.toString(8).padStart(3, '0')}`);

/** The WinAnsi characters that are not Latin-1: curly quotes, dashes, daggers. */
const WINANSI: Record<string, number> = {
  '\u20ac': 0x80, '\u201a': 0x82, '\u0192': 0x83, '\u201e': 0x84, '\u2026': 0x85, '\u2020': 0x86, '\u2021': 0x87, '\u02c6': 0x88,
  '\u2030': 0x89, '\u0160': 0x8a, '\u2039': 0x8b, '\u0152': 0x8c, '\u017d': 0x8e, '\u2018': 0x91, '\u2019': 0x92, '\u201c': 0x93,
  '\u201d': 0x94, '\u2022': 0x95, '\u2013': 0x96, '\u2014': 0x97, '\u02dc': 0x98, '\u2122': 0x99, '\u0161': 0x9a, '\u203a': 0x9b,
  '\u0153': 0x9c, '\u017e': 0x9e, '\u0178': 0x9f,
};

/** Each character's code in the Symbol font and its width there, 1/1000 em (Adobe's metrics). */
const SYMBOL: Record<string, [number, number]> = {
  '\u03b1': [0x61, 631], '\u03b2': [0x62, 549], '\u03b3': [0x67, 411], '\u03b4': [0x64, 494], '\u03b5': [0x65, 439], '\u03b6': [0x7a, 497],
  '\u03b7': [0x68, 603], '\u03b8': [0x71, 521], '\u03b9': [0x69, 329], '\u03ba': [0x6b, 549], '\u03bb': [0x6c, 549], '\u03bc': [0x6d, 576],
  '\u03bd': [0x6e, 521], '\u03be': [0x78, 493], '\u03c0': [0x70, 549], '\u03c1': [0x72, 549], '\u03c2': [0x56, 439], '\u03c3': [0x73, 603],
  '\u03c4': [0x74, 439], '\u03c5': [0x75, 576], '\u03c6': [0x66, 521], '\u03c7': [0x63, 549], '\u03c8': [0x79, 686], '\u03c9': [0x77, 686],
  '\u0393': [0x47, 603], '\u0394': [0x44, 612], '\u0398': [0x51, 741], '\u039b': [0x4c, 686], '\u039e': [0x58, 645], '\u03a0': [0x50, 768],
  '\u03a3': [0x53, 592], '\u03a6': [0x46, 763], '\u03a8': [0x59, 795], '\u03a9': [0x57, 768],
  '\u2190': [0xac, 987], '\u2191': [0xad, 603], '\u2192': [0xae, 987], '\u2193': [0xaf, 603], '\u2194': [0xab, 987],
  '\u21d0': [0xdc, 987], '\u21d1': [0xdd, 603], '\u21d2': [0xde, 987], '\u21d3': [0xdf, 603], '\u21d4': [0xdb, 1042],
  '\u2264': [0xa3, 549], '\u2265': [0xb3, 549], '\u2248': [0xbb, 549], '\u2260': [0xb9, 549], '\u2261': [0xba, 549],
  '\u221e': [0xa5, 713], '\u2202': [0xb6, 494], '\u2211': [0xe5, 713], '\u221a': [0xd6, 549], '\u222b': [0xf2, 274],
  '\u2032': [0xa2, 247], '\u2033': [0xb2, 411], '\u2205': [0xc6, 823], '\u2208': [0xce, 713], '\u221d': [0xb5, 713],
  '\u22a5': [0x5e, 658], '\u2220': [0xd0, 768],
  // The increment sign and the ohm sign, which a keyboard gives for delta and omega.
  '\u2206': [0x44, 612], '\u2126': [0x57, 768],
};

const byteLength = (s: string) => latin1(s).length;
function latin1(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

const PDF_FONTS = [
  'Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique',
  'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic',
  'Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique',
  'Symbol',
];

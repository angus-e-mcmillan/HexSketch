/**
 * The pictures the installers show: behind the icons of the Mac's disk image,
 * and beside the text of the Windows installer. Drawn here, so that a change of
 * words or colour is a change of text. Needs Playwright and ImageMagick.
 *
 *   node tools/build/installer-art.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = fileURLToPath(new URL('../../apps/desktop/src-tauri/installer/', import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'art-'));
const mark = (size, back = '#11102a') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}"><rect width="32" height="32" rx="7" fill="${back}"/><g fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"><path d="M16 5.5l9.1 5.25v10.5L16 26.5l-9.1-5.25v-10.5z"/><path d="M16 9.6l5.5 3.2M21.5 19.2L16 22.4M10.5 12.8v6.4" stroke-width="1.7"/></g></svg>`;
/** A honeycomb, faint. */
const comb = (w, h, r, stroke) => {
  let d = '';
  for (let row = -1; row * 1.5 * r < h + r; row++) for (let col = -1; col * Math.sqrt(3) * r < w + 2 * r; col++) {
    const x = (col + (row & 1) / 2) * Math.sqrt(3) * r, y = row * 1.5 * r;
    d += `M${[0, 1, 2, 3, 4, 5].map((i) => `${(x + r * Math.sin(i * Math.PI / 3)).toFixed(1)} ${(y - r * Math.cos(i * Math.PI / 3)).toFixed(1)}`).join('L')}Z`;
  }
  return `<svg style="position:absolute;inset:0" width="${w}" height="${h}"><path d="${d}" fill="none" stroke="${stroke}"/></svg>`;
};
const font = "font-family:-apple-system,'Segoe UI',Inter,Helvetica,Arial,sans-serif";
const art = {
  // Finder writes the names under the icons in black, or in white when the Mac is dark: this blue lets both be read.
  dmg: [660, 420, `<body style="margin:0;background:linear-gradient(#93a3cd,#7b8dbd);${font};color:#0d1230;text-align:center">${comb(660, 420, 46, 'rgba(255,255,255,.13)')}
    <div style="position:absolute;top:34px;width:660px;font-size:22px;font-weight:600;letter-spacing:-.01em">Drag HexSketch onto Applications</div>
    <svg style="position:absolute;left:276px;top:178px" width="108" height="54"><path d="M6 27H92M72 8l22 19-22 19" fill="none" stroke="#0d1230" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <div style="position:absolute;left:60px;top:322px;width:540px;font-size:13.5px;line-height:1.5">Then open it from Applications. The first time, if your Mac could not check it,<br>go to <b>System Settings › Privacy &amp; Security</b> and click <b>Open Anyway</b>.</div>`],
  header: [150, 57, `<body style="margin:0;background:#fff"><div style="position:absolute;right:8px;top:8px">${mark(41)}</div>`],
  sidebar: [164, 314, `<body style="margin:0;background:linear-gradient(#1b1a44,#11102a);${font};color:#fff">${comb(164, 314, 27, 'rgba(255,255,255,.09)')}
    <div style="position:absolute;left:52px;top:84px">${mark(60, '#2f6fde')}</div><div style="position:absolute;top:158px;width:164px;text-align:center;font-size:19px;font-weight:600">HexSketch</div>
    <div style="position:absolute;top:184px;width:164px;text-align:center;font-size:11.5px;opacity:.75">Draw chemical structures</div>`],
};
const browser = await chromium.launch();
for (const [name, [width, height, html]] of Object.entries(art)) for (const scale of name === 'dmg' ? [1, 2] : [1]) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.setContent(html); await page.screenshot({ path: join(tmp, `${name}${scale}.png`) }); await page.close();
}
await browser.close();
// Both sizes in one file, which is how a Mac takes a picture for an ordinary screen and a sharp one. Each has to say
// its own dots per inch: Finder goes by that, and shows the picture at half its size if both say 144.
for (const [n, dpi] of [[1, 72], [2, 144]]) execFileSync('convert', [join(tmp, `dmg${n}.png`), '-alpha', 'off', '-units', 'PixelsPerInch', '-density', String(dpi), '-compress', 'lzw', join(tmp, `dmg${n}.tiff`)]);
execFileSync('convert', [join(tmp, 'dmg1.tiff'), join(tmp, 'dmg2.tiff'), join(out, 'dmg.tiff')]);
const dpi = execFileSync('identify', ['-units', 'PixelsPerInch', '-format', '%w at %x, ', join(out, 'dmg.tiff')], { encoding: 'utf8' });
if (dpi !== '660 at 72, 1320 at 144, ') throw new Error(`the disk image's picture came out wrong: ${dpi}`);
for (const n of ['header', 'sidebar']) execFileSync('convert', [join(tmp, `${n}1.png`), '-alpha', 'off', '-type', 'truecolor', `BMP3:${join(out, `${n}.bmp`)}`]);

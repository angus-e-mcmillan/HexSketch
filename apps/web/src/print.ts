import { documentSize, type PageSettings } from '@hexsketch/core';
import { toSvg, type Depiction } from '@hexsketch/render';

/**
 * File > Print: the sheets and nothing of the window, at true size, one
 * printed page for each page of the document. style.css hides everything but
 * this while printing.
 */
export async function printSheets(dep: Depiction, page: PageSettings, setPaper?: (width: number, height: number) => Promise<void>): Promise<void> {
  document.querySelector('.print-sheets')?.remove();
  const all = documentSize(page), w = all.w / page.across, h = all.h / page.down;
  const svg = toSvg(dep, { padding: 0 });
  const host = document.createElement('div');
  host.className = 'print-sheets';
  // The page size has to be said in a style sheet: it is what the print dialog opens with.
  host.innerHTML = `<style>@page { size: ${w}pt ${h}pt; margin: 0; }</style>`;
  const b = dep.bounds;
  for (let row = 0; row < page.down; row++) for (let col = 0; col < page.across; col++) {
    const x0 = col * w, y0 = row * h;
    // A page with nothing on it is not worth the paper, unless it is the only one.
    const blank = !(b.x1 > x0 && b.x0 < x0 + w && b.y1 > y0 && b.y0 < y0 + h);
    if (blank && page.across * page.down > 1) continue;
    const sheet = document.createElement('div');
    sheet.className = 'print-sheet';
    sheet.style.cssText = `width:${w}pt;height:${h}pt`;
    sheet.innerHTML = svg.replace(/^[\s\S]*?<svg/, '<svg').replace(/width="[^"]*" height="[^"]*" viewBox="[^"]*"/, `width="${w}pt" height="${h}pt" viewBox="${x0} ${y0} ${w} ${h}"`);
    host.append(sheet);
  }
  document.body.append(host);
  // Left in place: some systems print after this returns. The next print, or this event, takes it away.
  window.addEventListener('afterprint', () => host.remove(), { once: true });
  // Told or not, print: at worst on the paper the printer has.
  await setPaper?.(w, h).catch(() => {});
  window.print();
}

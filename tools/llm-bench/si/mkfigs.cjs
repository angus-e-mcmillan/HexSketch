/* Render each figure of the HTML report to a PNG at 3x, for embedding in Word. */
const { chromium } = require('playwright');
const S = '/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1100, height: 1000 }, colorScheme: 'light', deviceScaleFactor: 3 });
  await p.goto(`file://${S}/charts/index.html`, { waitUntil: 'load' });
  await p.waitForTimeout(1200);
  // The figures are the .card blocks in document order; the per-type panels form a block of their own.
  const cards = await p.$$('.card');
  const names = ['figS1', 'figS2', 'figS3', 'tabS1'];
  for (let i = 0; i < Math.min(cards.length, names.length); i++) {
    await cards[i].screenshot({ path: `${S}/${names[i]}.png` });
    console.log('wrote', names[i]);
  }
  const panels = await p.$('.panels');
  if (panels) { await panels.screenshot({ path: `${S}/figS4.png` }); console.log('wrote figS4'); }
  await b.close();
})();

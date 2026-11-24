const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, httpCredentials: { username: 'wt', password: 'wt' } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
  const r = await page.evaluate(async () => {
    const pip = document.querySelector('webtmux-pip');
    const id = '@0';
    pip.addWindow(id, { index: 0, name: 'x', session: 'dev' });
    await new Promise((r) => setTimeout(r, 1500));
    const rec = pip._terms.get(id);
    const txt = () => { const b = rec.term.buffer.active; let s=''; for (let i=0;i<b.length;i++) s+=b.getLine(i)?.translateToString(true)||''; return s; };
    rec.term.write('\x1b[H\x1b[2JBEFORE');
    await new Promise((r) => setTimeout(r, 200));
    const a = txt().includes('BEFORE');
    rec.term.write('X', () => { throw new Error('boom'); });
    await new Promise((r) => setTimeout(r, 200));
    rec.term.write('\x1b[H\x1b[2JAFTER');
    await new Promise((r) => setTimeout(r, 500));
    return { before: a, after: txt().includes('AFTER') };
  });
  console.log('PROBE', JSON.stringify(r));
  await browser.close();
})();

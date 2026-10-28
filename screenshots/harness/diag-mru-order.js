// Diagnostic: does a held ⌃⌥L walk re-rank recency for the window it lands on?
//
// Visits four windows to seed a known order, then holds Ctrl+Alt, taps L twice (to
// the window two back), releases, and taps L once. Alt-tab semantics say that tap
// goes back to where the walk started. Prints what actually happened, round by round.
//
// Run exactly like run.sh does, with DRIVER=diag-mru-order.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mgr = (page, fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await mgr(page, (m) => { m.sidebar.collapsed = true; });

  const active = () => mgr(page, (m) => {
    const u = m.focusedUnit;
    const w = (u.layout?.windows || []).find((x) => x.id === u.layout?.activeWindowId);
    return w ? `${w.index}:${w.name}` : '?';
  });
  const windows = await mgr(page, (m) => (m.focusedUnit.layout?.windows || []).map((w) => w.id));
  for (const id of windows) {
    await mgr(page, (m, i) => m.goToWindow(i, ''), id);
    await sleep(1200);
  }
  console.log('seeded; on', await active());

  for (let round = 1; round <= 3; round++) {
    const start = await active();
    await page.keyboard.down('Control');
    await page.keyboard.down('Alt');
    await page.keyboard.press('KeyL');
    await sleep(350);
    await page.keyboard.press('KeyL');
    await sleep(350);
    await page.keyboard.up('Alt');
    await page.keyboard.up('Control');
    await sleep(1500);
    const landed = await active();
    await page.keyboard.down('Control');
    await page.keyboard.down('Alt');
    await page.keyboard.press('KeyL');
    await page.keyboard.up('Alt');
    await page.keyboard.up('Control');
    await sleep(1500);
    const tapped = await active();
    console.log(`round ${round}: start ${start} → held walk landed ${landed} → one tap went to ${tapped}`
      + (tapped === start ? '  (OK: back to start)' : '  (WRONG: expected ' + start + ')'));
    // Back to the landed window for the next round's start.
    await page.keyboard.down('Control');
    await page.keyboard.down('Alt');
    await page.keyboard.press('KeyL');
    await page.keyboard.up('Alt');
    await page.keyboard.up('Control');
    await sleep(1500);
  }
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });

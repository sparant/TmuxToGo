// Verification driver: a pinned tile keeps repainting after its window changes
// session — moved to another session, or its session renamed — including while the
// sidebar is collapsed (no 'all' capture reply prunes the old placement then).
// Before the fix the tile read the left-behind placement and froze.
// Run like run.sh does, with DRIVER=verify-pip-moved-live.js.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (a) => execSync(`tmux -S /tmp/wt.sock ${a}`).toString();
let fails = 0;
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, httpCredentials: { username: 'wt', password: 'wt' } });
  const page = await ctx.newPage();
  await page.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
  await sleep(2000);
  await page.evaluate(() => {
    const pip = document.querySelector('tmuxtogo-pip');
    for (const w of [...pip._wins]) pip.removeWindow(w.windowId);
    pip.addWindow('@1', { index: 1, name: 'build', session: 'dev' });
    pip.addWindow('@2', { index: 2, name: 'server', session: 'dev' });
  });
  const tail = () => page.evaluate(() => {
    const pip = document.querySelector('tmuxtogo-pip');
    return ['@1', '@2'].map((id) => {
      const b = pip._terms.get(id)?.term?.buffer?.active; let s = '';
      if (b) for (let i = 0; i < b.length; i++) s += b.getLine(i)?.translateToString(true) || '';
      const w = pip._wins.find((x) => x.windowId === id);
      return `${id}[${w?.session}] len=${s.length} keys=${[...pip.cache.byPlacement.keys()].filter((k) => k.endsWith(id)).map((k) => k.replace('\0', ':')).join('|')}`;
    }).join('  ');
  });
  async function watch(label) {
    const seen = [];
    for (let i = 0; i < 3; i++) { seen.push(await tail()); await sleep(2000); }
    const l1 = seen.map((s) => s.match(/@1\[.*?len=(\d+)/)[1]);
    const l2 = seen.map((s) => s.match(/@2\[.*?len=(\d+)/)[1]);
    const ok = new Set(l1).size > 1 && new Set(l2).size > 1;
    if (!ok) fails++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: @1 ${new Set(l1).size > 1 ? 'live' : 'FROZEN'}, @2 ${new Set(l2).size > 1 ? 'live' : 'FROZEN'}`);
    if (!ok) console.log('  ' + seen.join('\n  '));
  }
  await sleep(2000);
  await watch('baseline');
  T('move-window -s dev:1 -t ops:5');
  await sleep(1000);
  await watch('after move-window to ops');
  T('rename-session -t ops opsX');
  await sleep(1000);
  await watch('after session rename');
  // collapse the sidebar (no 'all' poll), then repeat a move
  await page.evaluate(() => { const s = document.querySelector('tmuxtogo-sidebar'); if (s) s.collapsed = true; });
  T('move-window -s dev:2 -t scratch:7');
  await sleep(1000);
  await watch('sidebar collapsed, @2 moved to scratch');
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();

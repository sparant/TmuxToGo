// Verification driver: a reflow (cols or rows really change) dismisses xterm's selection,
// its handles and the touch bubble; a resize that keeps cols x rows leaves it alone.
// Desktop mouse and hosted touch (the iPhone app's profile), Chromium and WebKit.
const pw = require('playwright');
const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
let bad = 0, total = 0, page;
const check = (n, ok, d = '') => { total++; if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ' — ' + d : ''}`); };
const unit = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager?.focusedUnit || window.tmuxtogo, a), [fn.toString(), arg]);
const state = () => page.evaluate(() => {
  const u = window.splitManager?.focusedUnit || window.tmuxtogo;
  const vis = (s) => [...document.querySelectorAll(s)].filter((e) => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0).length;
  return { sel: u.terminal.hasSelection(), cols: u.terminal.cols, rows: u.terminal.rows, handles: vis('.ttg-sel-handle'), bubble: vis('.ttg-touch-bubble') };
});
const fakeHost = () => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 2, profile: { hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], hostInput: true } };
};
async function session(engine, touch, hosted) {
  const browser = await pw[engine].launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, hasTouch: touch, httpCredentials: { username: 'wt', password: 'wt' } });
  if (hosted) await ctx.addInitScript(fakeHost);
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  await sleep(600);
  await unit((u) => u.terminal.focus());
  await page.keyboard.type('clear; echo; echo; echo alpha-one bravo-two charlie-three delta-four echo-five');
  await page.keyboard.press('Enter');
  await sleep(1200);
  return browser;
}
async function find() {
  const r = await page.evaluate(() => {
    const u = window.splitManager?.focusedUnit || window.tmuxtogo, b = u.terminal.buffer.active;
    for (let i = 0; i < u.terminal.rows; i++) { const s = b.getLine(b.viewportY + i)?.translateToString(true) || ''; if (s.startsWith('alpha-one')) return { row: i, col: s.indexOf('charlie-three') + 3 }; }
    return null;
  });
  const box = await page.locator('.xterm-screen').first().boundingBox();
  const st = await state();
  return { ...r, box, cw: box.width / st.cols, ch: box.height / st.rows };
}
async function select(g, how) {
  const x = g.box.x + (g.col + 0.5) * g.cw, y = g.box.y + (g.row + 0.5) * g.ch;
  if (how === 'mouse') await page.mouse.dblclick(x, y);
  else await unit((u, p) => { u._touchSelectStart(p.x, p.y); u._touchSelectEnd(p.x, p.y); }, { x, y });
  await sleep(700);
}
async function run(engine, how) {
  const tag = `${engine}/${how}`;
  const browser = await session(engine, how === 'touch', how === 'touch');
  let g = await find();
  check(`${tag}: marker on screen`, g.row !== undefined && g.row !== null);
  await select(g, how);
  let s = await state();
  check(`${tag}: selection made, handles shown${how === 'touch' ? ', bubble shown' : ''}`, s.sel && s.handles === 2 && (how !== 'touch' || s.bubble > 0), JSON.stringify(s));
  // same cols x rows: stays
  await page.setViewportSize({ width: 998, height: 700 });
  await sleep(1200);
  const s2 = await state();
  if (s2.cols === s.cols && s2.rows === s.rows) check(`${tag}: resize keeping cols x rows keeps the selection`, s2.sel && s2.handles === 2, JSON.stringify(s2));
  else check(`${tag}: (2px resize kept cols x rows)`, false, JSON.stringify([s, s2]));
  // cols change: dismissed
  await page.setViewportSize({ width: 760, height: 700 });
  await sleep(1500);
  const s3 = await state();
  check(`${tag}: cols changed -> selection gone, handles and bubble hidden`, s3.cols !== s.cols && !s3.sel && s3.handles === 0 && s3.bubble === 0, JSON.stringify(s3));
  // rows change: dismissed
  await page.setViewportSize({ width: 1000, height: 700 });
  await sleep(1500);
  g = await find();
  await select(g, how);
  s = await state();
  check(`${tag}: re-selected`, s.sel, JSON.stringify(s));
  await page.setViewportSize({ width: 1000, height: 480 });
  await sleep(1500);
  const s4 = await state();
  check(`${tag}: rows changed -> selection gone, handles and bubble hidden`, s4.rows !== s.rows && !s4.sel && s4.handles === 0 && s4.bubble === 0, JSON.stringify(s4));
  await browser.close();
}
(async () => {
  for (const e of ['chromium', 'webkit']) for (const h of ['mouse', 'touch']) await run(e, h);
  console.log(`\n${total - bad}/${total} checks passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('driver error', e); process.exit(2); });

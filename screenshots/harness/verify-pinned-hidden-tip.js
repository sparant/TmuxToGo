// Verification driver: the pinned bar leaves no hint behind once it is hidden.
//
// The user (2026-11-18, desktop): "I'm always seeing 'Float in the top-left corner' —
// something from the pinned bar — even though the pinned bar isn't visible."
// That is the hint of a pinned tile's corner button (components/pip-overlay.js
// _paintControls). A control that goes away under a resting pointer never gets a
// mouseleave, so its hint stayed up for good.
//
// PARTS (1400x860 mouse, no host, pins present)
//   a  hover a corner button until its hint shows, hide the bar with the pointer still:
//      no hint is visible afterwards.
//   b  same with the bar floating.
//   c  hover a corner button, unpin the window (keyboard path, pointer still): no hint.
//   d  hover a corner button, then move onto the terminal: no hint.
//   e  bar hidden: sweep the pointer over the edges and corners and across the old
//      bar's place for a few seconds: no hint at any time, and no pinned control is
//      hit-testable at those points.
//
// Run exactly like run.sh does, with DRIVER=verify-pinned-hidden-tip.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

// Every visible hint in the pip's shadow root (the bar's own Tip lives there).
const tips = (page) => page.evaluate(() => {
  const sr = document.querySelector('tmuxtogo-pip')?.shadowRoot;
  return [...(sr?.querySelectorAll('.ttg-tip.show') || [])].map((e) => e.textContent);
});
const clearPins = (page) => page.evaluate(() => {
  const m = window.splitManager;
  m.sidebar.collapsed = true;
  for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
  for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
  m.pip.setHidden(false);
});
const pinOne = (page) => page.evaluate(() => { const m = window.splitManager; m.sidebar.collapsed = true; m.toggleFocusedInPreview(); });
const setHidden = (page, h) => page.evaluate((x) => window.splitManager.pip.setHidden(x), h);
const setPlace = (page, v) => page.evaluate((x) => window.splitManager.pip.setBarOverlay(x), v);
const setEdge = (page, e) => page.evaluate((x) => window.splitManager.pip.setEdge(x), e);

// Centre of the first tile's top-left corner button, in page coordinates.
const cornerBtn = (page) => page.evaluate(() => {
  const t = document.querySelector('tmuxtogo-pip').shadowRoot.querySelector('.bar.on .ptile');
  const b = t?.querySelector('.tbtn.corner.tl');
  if (!t || !b) return null;
  const tr = t.getBoundingClientRect();
  return { tx: tr.left + tr.width / 2, ty: tr.top + tr.height / 2, bb: b.getBoundingClientRect() };
});

async function hoverButton(page) {
  const c = await cornerBtn(page);
  if (!c) return false;
  await page.mouse.move(c.tx, c.ty);
  await sleep(300);
  await page.mouse.move(c.bb.left + c.bb.width / 2, c.bb.top + c.bb.height / 2, { steps: 4 });
  await sleep(1000);
  return (await tips(page)).some((t) => /^Float in the .* corner$/.test(t));
}

async function scenario(browser, errors, label, { float }) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1400, height: 860 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await clearPins(page);
  await setEdge(page, 'bottom');
  await setPlace(page, float);
  await pinOne(page);
  await sleep(1500);

  // a: hide under a resting pointer
  let up = await hoverButton(page);
  check(`${label}/a: the corner hint shows while hovering the button (precondition)`, up, JSON.stringify(await tips(page)));
  await setHidden(page, true);
  await sleep(1000);
  check(`${label}/a: bar hidden under the pointer: no hint left`, (await tips(page)).length === 0, JSON.stringify(await tips(page)));
  await setHidden(page, false);
  await sleep(800);

  // d: leave onto the terminal
  await page.mouse.move(700, 200, { steps: 2 });
  await sleep(1000);
  check(`${label}/d: pointer on the terminal: no hint`, (await tips(page)).length === 0, JSON.stringify(await tips(page)));
  await page.mouse.move(700, 200);
  up = await hoverButton(page);
  await page.mouse.move(700, 200, { steps: 6 });
  await sleep(1000);
  check(`${label}/d: hovered a button then moved to the terminal: no hint`, up && (await tips(page)).length === 0, JSON.stringify({ up, tips: await tips(page) }));

  // e: hidden, sweep
  await setHidden(page, true);
  await sleep(800);
  const pts = [[2, 2], [1397, 2], [2, 857], [1397, 857], [700, 857], [700, 800], [1397, 430], [700, 430], [10, 430], [700, 3]];
  let seen = []; let hit = [];
  for (let round = 0; round < 2; round++) {
    for (const [x, y] of pts) {
      await page.mouse.move(x, y, { steps: 3 });
      await sleep(700);
      seen.push(...(await tips(page)));
      hit.push(...await page.evaluate(([px, py]) => {
        const out = []; let el = document.elementFromPoint(px, py);
        const pip = document.querySelector('tmuxtogo-pip');
        if (el === pip) { const s = pip.shadowRoot.elementsFromPoint(px, py); out.push(...s.filter((e) => e.matches?.('.tbtn, .ptile, .bar.on')).map((e) => e.className)); }
        return out;
      }, [x, y]));
    }
  }
  check(`${label}/e: bar hidden, sweeping edges and corners: no hint ever`, seen.length === 0, JSON.stringify([...new Set(seen)]));
  check(`${label}/e: bar hidden: no pinned control is hit-testable`, hit.length === 0, JSON.stringify([...new Set(hit)]));
  await setHidden(page, false);
  await sleep(600);

  // c: unpin under the pointer
  up = await hoverButton(page);
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await sleep(1000);
  check(`${label}/c: pin removed under the pointer: no hint left`, up && (await tips(page)).length === 0, JSON.stringify({ up, tips: await tips(page) }));
  await clearPins(page);
  await ctx.close();
}

(async () => {
  const errors = [];
  const browser = await chromium.launch();
  await scenario(browser, errors, 'mount', { float: false });
  await scenario(browser, errors, 'float', { float: true });
  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})();

// Verification driver: a single tap on a split view focuses it — every time,
// including the usual finger jitter of a couple of pixels during the tap. Real
// touch via CDP at phone size. The bug this pins: every touchmove was cancelled
// (preventDefault), which makes the browser drop the click it emulates from a
// tap, so a tap with any movement at all left the focus where it was — and iOS
// also skips those mouse events when the tap's mouseover changes the screen.
// Focus now comes from the tap itself.
//
// Run exactly like run.sh does, with DRIVER=verify-touch-tap-focus.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page, cdp;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const focused = () => page.evaluate(() => window.splitManager.units.indexOf(window.splitManager.focusedUnit));
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });

async function tap(x, y, jitter) {
  await touch('touchStart', [{ x, y }]);
  await sleep(30);
  for (const [dx, dy] of jitter) { await touch('touchMove', [{ x: x + dx, y: y + dy }]); await sleep(15); }
  await sleep(40);
  await touch('touchEnd', []);
  await sleep(400);
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  // Two views, one above the other (wide enough to hit on a phone).
  await page.evaluate(() => window.splitManager.splitAdd('col'));
  await sleep(2500);
  const boxes = await page.evaluate(() => window.splitManager.units.map((u) => {
    const r = u.terminalEl.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
  }));
  check('two views on screen', boxes.length === 2 && boxes.every((b) => b.w > 50 && b.h > 50), JSON.stringify(boxes));

  const jitters = {
    'a still tap': [],
    'a tap with 2px of jitter': [[1, 0], [2, 1]],
    'a tap with 6px of jitter': [[2, 1], [4, 3], [6, 2]],
  };
  for (const [name, jitter] of Object.entries(jitters)) {
    let ok = 0, n = 0;
    for (let i = 0; i < 3; i++) {
      for (const target of [0, 1]) {
        n++;
        await tap(boxes[target].x, boxes[target].y, jitter);
        if ((await focused()) === target) ok++;
      }
    }
    check(`${name} focuses the tapped view (${ok}/${n})`, ok === n);
  }

  // iOS does not always turn a tap into mouse events at all: not when a touchmove
  // was cancelled, and not when the emulated mouseover changes what is on screen
  // (it then treats the tap as a hover — and tmuxtogo paints a frame on the view
  // under the pointer). Chromium always sends them, so block them here: the tap
  // must still move the focus, on its own.
  await page.evaluate(() => {
    for (const t of ['mouseover', 'mousemove', 'mousedown', 'mouseup', 'click']) {
      window.addEventListener(t, (e) => { e.stopImmediatePropagation(); e.preventDefault(); }, true);
    }
  });
  {
    let ok = 0, n = 0;
    for (let i = 0; i < 3; i++) {
      for (const target of [0, 1]) {
        n++;
        await tap(boxes[target].x, boxes[target].y, [[1, 0]]);
        if ((await focused()) === target) ok++;
      }
    }
    check(`with no emulated mouse events at all, a tap still focuses the tapped view (${ok}/${n})`, ok === n);
  }

  // A real swipe is a scroll, and moves no focus.
  const before = await focused();
  const other = before === 0 ? 1 : 0;
  await touch('touchStart', [{ x: boxes[other].x, y: boxes[other].y }]);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: boxes[other].x, y: boxes[other].y + i * 12 }]); await sleep(20); }
  await touch('touchEnd', []);
  await sleep(500);
  check('a swipe over the other view does not move the focus', (await focused()) === before);

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

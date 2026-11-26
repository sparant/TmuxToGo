// Verification driver for touch scrolling on a phone. Real touch input via CDP
// (Input.dispatchTouchEvent), so the browser's own default actions — page pan,
// rubber-band — happen exactly as they would for a finger, unlike a synthetic
// TouchEvent. Run under both tmux mouse settings:
//   DRIVER=verify-touch-scroll.js                    (mouse off: webtmux scrolls tmux)
//   DRIVER=verify-touch-scroll.js WT_TMUX_MOUSE=on   (mouse on: xterm forwards the
//                                                     wheel and tmux scrolls itself)
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page, cdp;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const unit = (fn, arg) => page.evaluate(([f, a]) => {
  const u = window.splitManager?.focusedUnit || window.webtmux;
  return eval(f)(u, a);
}, [fn.toString(), arg]);
const lineAt = (row) => unit((u, r) => {
  const b = u.terminal.buffer.active;
  const ln = b.getLine(b.viewportY + r);
  return ln ? ln.translateToString(true).trim() : '';
}, row);
const pageScroll = () => page.evaluate(() => ({
  x: window.scrollX, y: window.scrollY,
  doc: document.scrollingElement.scrollTop, body: document.body.scrollTop,
  app: document.getElementById('app')?.scrollTop || 0,
}));

async function normalModeIfAny() {
  await unit((u) => { if (u.inCopyMode) u.exitCopyMode(); });
  await sleep(600);
}

async function swipe(x, y0, y1, steps = 12) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove',
      touchPoints: [{ x, y: y0 + (y1 - y0) * i / steps }] });
    await sleep(25);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(700);
}

async function main() {
  const mouse = process.env.WT_TMUX_MOUSE || 'off';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  // A fresh client opens with the sidebar expanded as an overlay, over the
  // terminal; on a phone that is the whole screen. Put it away first.
  await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = true; sb.requestUpdate?.(); });
  await sleep(800);
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className || '',
    [195, 300]);
  console.log('element under the finger:', hit);

  await unit((u) => u.terminal.focus());
  await page.keyboard.type("clear; seq 1 300; printf 'BOTTOMMARK\\n'");
  await page.keyboard.press('Enter');
  await sleep(1500);
  await unit((u) => u.terminal.blur?.());

  const box = await page.locator('.xterm-screen').first().boundingBox();
  // mouse off: pin 'buf'. Under the default auto+, a scroll over a shell prompt
  // on tmux's alternate screen is judged to be the shell's (history recall) — a
  // real wheel does the same — so it would not test the touch path at all.
  if (mouse === 'off') await unit((u) => { u.scrollMode = 'buffer'; });
  const x = box.x + box.width / 2;
  const before = await lineAt(0);
  const sc0 = await pageScroll();

  // Finger DOWN the screen = older history.
  await swipe(x, box.y + box.height * 0.25, box.y + box.height * 0.75);
  const after = await lineAt(0);
  const sc1 = await pageScroll();
  const n0 = parseInt(before, 10), n1 = parseInt(after, 10);
  check(`[mouse ${mouse}] swipe down scrolls the terminal back into history`,
    before !== after && (!Number.isFinite(n0) || n1 < n0),
    `row 0 ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  check(`[mouse ${mouse}] the page itself did not move`,
    JSON.stringify(sc0) === JSON.stringify(sc1), `${JSON.stringify(sc0)} -> ${JSON.stringify(sc1)}`);

  // Finger UP = newer again.
  await swipe(x, box.y + box.height * 0.75, box.y + box.height * 0.35);
  const back = await lineAt(0);
  check(`[mouse ${mouse}] swipe up scrolls toward newer`,
    parseInt(back, 10) > n1, `row 0 ${JSON.stringify(after)} -> ${JSON.stringify(back)}`);

  // A tap is still a tap: it focuses the terminal (keyboard on a phone). The swipes left the
  // pane in copy mode, so the Capture pill is up at the terminal's top right, and since item
  // 183 its label ("Capture current window now") reaches past the middle: tap mid-screen,
  // clear of it (a tap on the pill is a capture, not this test).
  await unit((u) => u.terminal.blur?.());
  const tapY = box.y + box.height * 0.5;
  const under = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.className || '', [x, tapY]);
  check(`[mouse ${mouse}] the tap lands on the terminal, not on an overlay`, /xterm/.test(String(under)), String(under));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: tapY }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(500);
  const focused = await page.evaluate(() => document.activeElement?.className || '');
  check(`[mouse ${mouse}] a tap still focuses the terminal`, /xterm-helper-textarea/.test(focused), focused);

  // Two fingers pan the page. Chromium has no on-screen keyboard, so stand in for
  // it: make the page taller than the screen, as the keyboard effectively does on
  // iOS (the page keeps its size, the visible part shrinks).
  await page.evaluate(() => { document.documentElement.style.height = '160%'; window.scrollTo(0, 0); });
  await sleep(300);
  const rowBefore = await lineAt(0);
  await swipe(x, box.y + box.height * 0.6, box.y + box.height * 0.3);   // ONE finger, up
  check(`[mouse ${mouse}] one finger never moves the page`, (await pageScroll()).y === 0,
    JSON.stringify(await pageScroll()));
  const two = async (y0, y1, steps = 10) => {
    const at = (y) => [{ x: x - 40, y, id: 1 }, { x: x + 40, y, id: 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(y0) });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(y0 + (y1 - y0) * i / steps) });
      await sleep(25);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(500);
  };
  await normalModeIfAny();
  const rowMid = await lineAt(0);
  await two(box.y + box.height * 0.7, box.y + box.height * 0.3);        // TWO fingers, up 40%
  const sc = await pageScroll();
  check(`[mouse ${mouse}] two fingers moving up scroll the page down`, sc.y > 100, JSON.stringify(sc));
  check(`[mouse ${mouse}] …and leave the terminal where it was`, (await lineAt(0)) === rowMid,
    `${JSON.stringify(rowMid)} -> ${JSON.stringify(await lineAt(0))}`);
  await two(box.y + box.height * 0.2, box.y + box.height * 0.8);        // and back down
  check(`[mouse ${mouse}] two fingers moving down bring it back`, (await pageScroll()).y === 0,
    JSON.stringify(await pageScroll()));
  void rowBefore;

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

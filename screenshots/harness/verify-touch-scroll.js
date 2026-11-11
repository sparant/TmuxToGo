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

  // A tap is still a tap: it focuses the terminal (keyboard on a phone).
  await unit((u) => u.terminal.blur?.());
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: box.y + 40 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(500);
  const focused = await page.evaluate(() => document.activeElement?.className || '');
  check(`[mouse ${mouse}] a tap still focuses the terminal`, /xterm-helper-textarea/.test(focused), focused);

  const h = await page.evaluate(() => [document.documentElement.getBoundingClientRect().height, window.visualViewport.height]);
  check(`[mouse ${mouse}] the page is the visible height`, Math.abs(h[0] - h[1]) <= 1, JSON.stringify(h));

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

// Verification driver: the page can never be revealed sideways, in WebKit (Playwright's
// build; the engine of the iPhone app's web view).
//
// Cause under test: xterm keeps a hidden textarea (.xterm-helper-textarea) at the cursor
// (left = cursor x). When the cursor is at the far right of a wide terminal and the
// viewport then narrows (the Duo folded from 951 pt to 457 pt), or focus lands there,
// WebKit scrolls the scroll view to bring the caret into view, bypassing overflow:hidden.
// The hosted page (html[data-ttg-hosted]) pins that textarea inside the viewport.
//
// Steps, hosted and with touch: wide viewport (1400x860), cursor to the last column,
// focus the terminal, shrink to 402x874; also a textarea forced far right (left: 1300px)
// then focused. Asserted every time: scrollingElement.scrollLeft, scrollX and
// visualViewport.offsetLeft are 0 and the textarea's rect lies within [0, innerWidth].
// BREAK=1 serves the page without the pin CSS: the checks must then fail.
// Run exactly like run.sh does, with DRIVER=verify-no-hshift.js.
const pw = require('playwright');
const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
function check(name, ok, detail = '') {
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const fakeHost = () => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 2, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'],
    insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null } };
};
const probe = (page) => page.evaluate(() => {
  const ta = window.splitManager.focusedView.terminal.textarea;
  const r = ta.getBoundingClientRect();
  return { sl: document.scrollingElement.scrollLeft, sx: window.scrollX, vv: window.visualViewport.offsetLeft,
    left: Math.round(r.left), right: Math.round(r.right), iw: window.innerWidth,
    hosted: document.documentElement.hasAttribute('data-ttg-hosted') };
});
async function assertClean(page, label) {
  const p = await probe(page);
  check(`${label}: no horizontal shift`, p.sl === 0 && p.sx === 0 && p.vv === 0, JSON.stringify(p));
  check(`${label}: textarea inside [0, innerWidth]`, p.left >= 0 && p.right <= p.iw, JSON.stringify(p));
}

(async () => {
  let browser;
  try { browser = await pw.webkit.launch(); } catch (e) { console.log('FAIL  no webkit: ' + e.message); process.exit(2); }
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 1400, height: 860 }, hasTouch: true });
  if (process.env.BREAK === '1') {
    await ctx.route('**/', async (route) => {
      const res = await route.fetch(); let body = await res.text();
      body = body.replace('/*ttg-no-hshift*/', '/*off*/');
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  check('page is hosted', (await probe(page)).hosted);

  await page.evaluate(() => { const t = window.splitManager.focusedView.terminal; t.write('\x1b[1;999H'); t.textarea.focus(); });
  await sleep(500);
  const wide = await probe(page);
  console.log('wide', JSON.stringify(wide));
  await assertClean(page, 'wide, cursor far right');

  await page.setViewportSize({ width: 402, height: 874 });
  for (const ms of [0, 150, 1200]) { await sleep(ms); await assertClean(page, `narrowed +${ms}ms`); }

  await page.evaluate(() => { const t = window.splitManager.focusedView.terminal.textarea;
    t.blur(); t.style.left = '1300px'; t.style.width = '40px'; t.focus(); });
  await sleep(500);
  await assertClean(page, 'textarea forced to left:1300px, focused');

  await page.evaluate(() => { const t = window.splitManager.focusedView.terminal; t.write('\x1b[1;999H'); t.textarea.focus(); });
  await page.setViewportSize({ width: 1400, height: 860 });
  await sleep(400);
  await page.setViewportSize({ width: 402, height: 874 });
  await sleep(800);
  await assertClean(page, 'wide again then narrow');

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  process.exit(bad ? 1 : 0);
})();

// Verification driver for keeping the typing line above the phone keyboard
// (keyboard-follow.js). Chromium has no on-screen keyboard, so a fake
// window.visualViewport stands in for it (installed before the app loads): the
// keyboard "opens" by shrinking its height and firing resize, as iOS does. The
// page is made taller than the screen the way the keyboard effectively makes it
// on iOS, so it has room to scroll.
//
// Run exactly like run.sh does, with DRIVER=verify-keyboard-follow.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const H = 664, KB = 300;

const state = () => page.evaluate(() => {
  const u = window.splitManager.focusedUnit;
  const pane = u.terminalEl.getBoundingClientRect();
  const t = u.terminal;
  const screen = u._xtermScreen().getBoundingClientRect();
  const cur = screen.top + ((t.buffer.active.cursorY + 1) / t.rows) * screen.height;
  const vv = window.visualViewport;
  return { scrollY: Math.round(window.scrollY), paneBottom: Math.round(pane.bottom),
           cursorBottom: Math.round(cur), visibleBottom: Math.round(vv.offsetTop + vv.height) };
});
const keyboard = (open) => page.evaluate(([o, h, kb]) => {
  const vv = window.visualViewport;
  vv.height = o ? h - kb : h;
  vv.dispatchEvent(new Event('resize'));
}, [open, H, KB]);

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  await ctx.addInitScript(([h]) => {
    const fake = new EventTarget();
    Object.assign(fake, { height: h, width: 390, offsetTop: 0, offsetLeft: 0, scale: 1, pageTop: 0 });
    Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
  }, [H]);
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  check('the fake visual viewport is the one the app sees', await page.evaluate(() => !(window.visualViewport instanceof VisualViewport)));
  await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = true; });
  await page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());
  await page.keyboard.type('seq 1 200');
  await page.keyboard.press('Enter');
  await sleep(1200);
  // Room to scroll, as the keyboard gives the page on iOS — without changing the
  // layout (a taller <html> grows the terminal, padding shrinks it under
  // border-box, and a margin is not scrollable area): an absolutely positioned
  // spacer just below the page.
  await page.evaluate((kb) => {
    const sp = document.createElement('div');
    sp.id = 'kb-spacer';
    sp.style.cssText = `position:absolute; left:0; top:100%; width:1px; height:${kb}px;`;
    document.body.appendChild(sp);
    window.scrollTo(0, 0);
  }, KB);
  await sleep(200);

  const s0 = await state();
  check('before: the pane reaches below where the keyboard will be', s0.paneBottom > H - KB, JSON.stringify(s0));

  await keyboard(true);
  await sleep(600);
  const s1 = await state();
  check('keyboard opens: the pane bottom is moved just above it',
    s1.paneBottom <= s1.visibleBottom && s1.paneBottom >= s1.visibleBottom - 20, JSON.stringify(s1));

  // Pan back to the top (as a two-finger drag would), then type: the cursor's
  // line — at the bottom, under the keyboard again — is brought back.
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(100);
  const s2 = await state();
  check('(panned away: the cursor line is hidden)', s2.cursorBottom > s2.visibleBottom, JSON.stringify(s2));
  await page.keyboard.type('x');
  await sleep(700);
  const s3 = await state();
  check('typing brings the cursor line back above the keyboard',
    s3.cursorBottom <= s3.visibleBottom, JSON.stringify(s3));

  // Cursor visible: typing must not move the page.
  const before = (await state()).scrollY;
  await page.keyboard.type('y');
  await sleep(700);
  check('typing with the cursor visible leaves the page where it is', (await state()).scrollY === before,
    `${before} -> ${(await state()).scrollY}`);
  await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');

  await keyboard(false);
  await page.evaluate(() => document.getElementById('kb-spacer')?.remove());
  await sleep(300);
  check('keyboard closes: the page goes back to the top', (await state()).scrollY === 0, JSON.stringify(await state()));

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

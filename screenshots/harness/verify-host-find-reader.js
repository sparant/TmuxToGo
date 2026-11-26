// Verification driver: worklist item 164, find in the scrollback with a native host (host
// bridge feature hostFind) over a reader, and the Capture pill as the way from a find on
// screen to a find in the whole scrollback. A fake host (window.webkit handler, recording
// every message) with the phone's profile (recents only, every control hosted, the tools
// listed by the host, hostInput, hostFind), at 402×874 with touch:
//
//   • on a live window state.find.scope is 'screen', and a line only in the history is not
//     found; the Capture pill shows over the focused terminal while that find is open;
//   • a tap on the pill opens a focused reader of the window's whole buffer and posts
//     { type: 'find' } (the host's field opens with the keyboard); the open find follows into
//     the reader: scope 'scrollback', and the history-only line is found (count 1);
//   • with no find open, the pill in copy mode does the same: reader + { type: 'find' }, and
//     the host's findOpen/findSet then find the history-only line;
//   • a tap in the reader focuses its input; findOpen blurs it (nothing of the page keeps
//     the focus while the host's field has the keyboard), and over the next seconds with the
//     find open, stepping, nothing in the page takes the focus and inputTarget never leaves
//     'terminal' (the keyboard came and went over a reader).
//
// BREAK=1 serves the page with the Capture pill's find request removed (the reader opens,
// no find): the driver must then fail.
// Run exactly like run.sh does, with DRIVER=verify-host-find-reader.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const PROFILE = { toolbar: 'recents', hostControls: ALL, hostInput: true, hostFind: true, hostSettings: ['tools'] };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.__focus = [];
  window.webkit = { messageHandlers: { webtmuxHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__webtmuxHostInit = { v: 1, profile };
  document.addEventListener('focusin', (e) => {
    const el = e.composedPath ? e.composedPath()[0] : e.target;
    window.__focus.push(`${el?.tagName}.${String(el?.className || '').slice(0, 40)}`);
  }, true);
};

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.webtmuxHost?.command(n, a), [name, args]);
const findState = (page) => page.evaluate(() => window.webtmuxHost?.getState()?.find || null);
const target = (page) => page.evaluate(() => window.webtmuxHost?.getState()?.inputTarget || null);
async function until(fn, ms = 8000) {
  const end = Date.now() + ms; let v = null;
  while (Date.now() < end) { try { v = await fn(); } catch { v = null; } if (v) return v; await sleep(150); }
  return v;
}
async function findUntil(page, pred, ms = 8000) {
  let f = null;
  const ok = await until(async () => { f = await findState(page); return f && pred(f); }, ms);
  return ok ? f : f;
}
const pill = (page) => page.evaluate(() => {
  const b = [...document.querySelectorAll('.wt-capture-button')].find((x) => x.style.display !== 'none' && x.offsetParent);
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: b.textContent };
});
const readerFocused = (page) => page.evaluate(() => !!window.splitManager?.findReader);
const findMsgs = async (page) => (await msgs(page)).filter((m) => m.type === 'find').length;
const backToLive = (page) => page.evaluate(() => {
  const m = window.splitManager;
  for (const r of [...m.readers]) if (r.host) m.showLiveView(r.host);
  if (m.focusedUnit) m.focus(m.focusedUnit);
});

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (process.env.BREAK === '1') {
    // The pill opens the reader only (the old behaviour): no find request.
    await ctx.addInitScript(() => {
      const t = setInterval(() => {
        const m = window.splitManager;
        if (!m) return;
        clearInterval(t);
        m.captureAndFind = function (u) { if (u) this.focus(u); return this.openReader(); };
      }, 20);
    });
  }
  await ctx.addInitScript(fakeHost, PROFILE);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  try { tmux('select-window', '-t', 'dev:editor'); } catch { /* ignore */ }
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await until(() => page.evaluate(() => !!window.splitManager?.focusedUnit?.layout?.activeWindowId), 15000);
  await sleep(2500);

  // A line only in the history: printed first, then 120 lines push it off the 50-row screen.
  tmux('send-keys', '-t', 'dev:editor', 'clear; echo ZZ""HISTONLY; seq 1 120', 'Enter');
  await sleep(1500);

  // ---- 1. a find on screen, then the pill: capture and find in the scrollback ----
  check('findOpen answers true', await cmd(page, 'findOpen') === true);
  let f = await findState(page);
  check('live window: state.find.scope is screen', f?.scope === 'screen', JSON.stringify(f));
  await cmd(page, 'findSet', { query: 'zzhistonly' });
  f = await findUntil(page, (s) => s.query === 'zzhistonly' && !s.reading);
  check('on screen: the history-only line is not found', f?.count === 0, JSON.stringify(f));
  let p = await until(() => pill(page));
  check('the Capture pill shows over the terminal while the find searches its screen', !!p, JSON.stringify(p));
  const n0 = await findMsgs(page);
  if (p) await page.touchscreen.tap(p.x, p.y);
  check('the pill opens a focused reader', !!(await until(() => readerFocused(page))));
  check('the pill asks the host for its find ({ type: find })', !!(await until(async () => (await findMsgs(page)) > n0, 4000)));
  f = await findUntil(page, (s) => s.scope === 'scrollback' && !s.reading && s.count > 0);
  check('the open find follows into the reader: scope scrollback, the history-only line found',
    f?.scope === 'scrollback' && f.count === 1 && f.query === 'zzhistonly', JSON.stringify(f));

  // ---- 2. focus: nothing of the page keeps or takes it while the host's field has it ----
  const box = await page.evaluate(() => {
    const r = window.splitManager.findReader?.region?.querySelector('.reader-body')?.getBoundingClientRect();
    return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await cmd(page, 'findClose');
  if (box) await page.touchscreen.tap(box.x, box.y);
  await sleep(400);
  const tapped = await page.evaluate(() => document.activeElement?.className || '');
  check('a tap in the reader focuses its input (the start of item 164)', /xterm-helper-textarea/.test(tapped), tapped);
  await page.evaluate(() => { window.__focus = []; });
  const targets = [];
  await cmd(page, 'findOpen');
  await cmd(page, 'findSet', { query: 'zz' });
  for (let i = 0; i < 12; i++) {
    if (i % 3 === 0) await cmd(page, 'findNext');
    targets.push(await target(page));
    await sleep(250);
  }
  const ae = await page.evaluate(() => document.activeElement?.tagName || '');
  const took = await page.evaluate(() => window.__focus);
  check('findOpen let go of the page focus (the reader input blurred)', ae === 'BODY', ae);
  check('nothing in the page takes the focus while the find is open', took.length === 0, JSON.stringify(took));
  check('inputTarget stays terminal throughout (no flip to ask the keyboard up and down)',
    targets.every((t) => t === 'terminal'), JSON.stringify(targets));
  const stateFlips = (await msgs(page)).filter((m) => m.type === 'state' && m.state?.inputTarget !== 'terminal').length;
  check('no state message reports another input target', stateFlips === 0, String(stateFlips));
  await cmd(page, 'findClose');

  // ---- 3. no find open: the pill in copy mode captures and asks for the find ----
  await backToLive(page);
  await sleep(600);
  check('back on the live window', !(await readerFocused(page)));
  await page.evaluate(() => window.splitManager.focusedUnit.enterCopyMode());
  p = await until(() => pill(page));
  check('copy mode: the Capture pill shows', !!p);
  const n1 = await findMsgs(page);
  if (p) await page.touchscreen.tap(p.x, p.y);
  check('copy mode pill: a focused reader', !!(await until(() => readerFocused(page))));
  const asked = await until(async () => (await findMsgs(page)) > n1, 4000);
  check('copy mode pill: the host is asked for its find', !!asked);
  if (asked) {
    // The host answers as the app does: its find opens and the typed query is set.
    await cmd(page, 'findOpen');
    await cmd(page, 'findSet', { query: 'zzhistonly' });
  }
  f = await findUntil(page, (s) => s.open && s.query === 'zzhistonly' && !s.reading && s.count > 0);
  check('the find in the capture finds the history-only line', f?.scope === 'scrollback' && f.count === 1, JSON.stringify(f));
  await cmd(page, 'findClose');

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.screenshot({ path: '/src/screenshots/verify/host-find-reader.png' }).catch(() => {});
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

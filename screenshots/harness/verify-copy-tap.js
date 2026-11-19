// Verification driver: touch taps in tmux copy mode (user decisions 2026-11-19, items 75/76).
// Hosted touch profile (hasTouch, isMobile); Chromium takes real touches (CDP), WebKit gets
// the page's own touch handlers driven with built touch events (hold-touch.js).
// Run exactly like run.sh does, with DRIVER=verify-copy-tap.js (the harness's real tmux).
//   1. copy mode, no selection: a tap selects exactly the word under the finger (tmux's own
//      selection, read back with show-buffer after copy-selection), copy mode stays on;
//   2. a copy-mode selection up: a tap clears it, copy mode stays on;
//   3. a page (xterm) selection up: a tap clears it only, copy mode stays on, tmux got none;
//   4. normal mode: a tap enters no mode and selects nothing.
const pw = require('playwright');
const { execFileSync } = require('child_process');
const { holdAt } = require('./hold-touch');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const T = (...a) => execFileSync('tmux', ['-u', '-S', SOCK, ...a], { encoding: 'utf8' });
const tryT = (...a) => { try { return T(...a); } catch (e) { return ''; } };
const WIN = 'dev:tap';
const state = () => T('display-message', '-p', '-t', WIN, '#{pane_in_mode}|#{selection_present}').trim().split('|');

async function tapC(cdp, p) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function part(engine) {
  const L = engine;
  let browser;
  try { browser = await pw[engine].launch(); } catch (e) {
    check(`${L}: engine available`, false, String(e.message).split('\n')[0]);
    return;
  }
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 1000, height: 760 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = engine === 'chromium' ? await ctx.newCDPSession(page) : null;
  const tap = (p) => (cdp ? tapC(cdp, p) : holdAt(page, p.x, p.y, 60));

  tryT('kill-window', '-t', WIN);
  T('new-window', '-d', '-t', 'dev', '-n', 'tap',
    "printf '\\n\\nalpha bravo charlie\\ndelta echo\\n'; exec cat");
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.evaluate(() => { const m = window.splitManager; const w = m.focusedUnit.layout.windows.find((x) => x.name === 'tap'); m.goToWindow(w.id, 'dev'); });
  await sleep(2000);

  // Pixel centre of "bravo" (cols 6..10) on the row that holds it.
  const where = T('capture-pane', '-p', '-t', WIN).split('\n').findIndex((l) => l.includes('alpha bravo'));
  const pt = await page.evaluate((row) => {
    const u = window.splitManager.focusedUnit, t = u.terminal;
    const b = u._xtermScreen().getBoundingClientRect();
    return { x: b.left + ((8 + 0.5) / t.cols) * b.width, y: b.top + ((row + 0.5) / t.rows) * b.height };
  }, where);
  console.log('FAIL DEBUG', L, 'where', where, JSON.stringify(await page.evaluate(() => { const u = window.splitManager.focusedUnit, l = u.layout; const w = l.windows.find((x) => x.id === l.activeWindowId); return { rows: u.terminal.rows, cols: u.terminal.cols, vy: u.terminal.buffer.active.viewportY, panes: w.panes.map((q) => [q.left, q.top, q.width, q.height, q.active]) }; })), JSON.stringify(T('capture-pane', '-p', '-t', WIN).split('\n').slice(0, 5)));
  const inCopyPage = () => page.evaluate(() => window.splitManager.focusedUnit.inCopyMode);

  // ---- 4 first: normal mode, nothing changes -------------------------------------------
  await tap(pt); await sleep(900);
  let s = state();
  check(`${L}: normal mode tap enters no mode, selects nothing`, s[0] === '0' && s[1] === '', s.join('|'));

  // ---- 1. copy mode, tap selects the word ------------------------------------------------
  T('copy-mode', '-t', WIN);
  await sleep(1500);
  check(`${L}: page knows copy mode`, await inCopyPage());
  await page.evaluate(() => { const u = window.splitManager.focusedUnit; window.__sent = []; const o = u.sendMessage.bind(u); u.sendMessage = (t, p) => { window.__sent.push(t + p); return o(t, p); }; });
  await tap(pt); await sleep(1200);
  console.log('FAIL DEBUG3', JSON.stringify(await page.evaluate(() => window.__sent)), JSON.stringify(pt));
  s = state();
  check(`${L}: copy-mode tap keeps copy mode and makes a tmux selection`, s[0] === '1' && s[1] === '1', s.join('|'));
  console.log('FAIL DEBUG2', T('display-message', '-p', '-t', WIN, '#{copy_cursor_x},#{copy_cursor_y},#{selection_start_x},#{selection_start_y},#{selection_end_x},#{selection_end_y},#{scroll_position}'));
  T('send-keys', '-X', '-t', WIN, 'copy-selection');
  const buf = T('show-buffer').replace(/\n$/, '');
  check(`${L}: the selection is exactly the word`, buf === 'bravo', JSON.stringify(buf));

  // ---- 2. selection up: tap only dismisses ---------------------------------------------
  await tap(pt); await sleep(1200);
  s = state();
  check(`${L}: tap selected again`, s[0] === '1' && s[1] === '1', s.join('|'));
  await tap(pt); await sleep(1200);
  s = state();
  check(`${L}: tap with a selection clears it, copy mode stays`, s[0] === '1' && s[1] === '0', s.join('|'));
  check(`${L}: page still in copy mode`, await inCopyPage());

  // ---- 3. page selection up ------------------------------------------------------------------
  await page.evaluate((row) => window.splitManager.focusedUnit.terminal.select(0, row, 5), where);
  await sleep(300);
  check(`${L}: page selection made`, await page.evaluate(() => window.splitManager.focusedUnit.terminal.hasSelection()));
  await tap(pt); await sleep(1200);
  s = state();
  check(`${L}: tap with a page selection only clears it`,
    !(await page.evaluate(() => window.splitManager.focusedUnit.terminal.hasSelection())) && s[0] === '1' && s[1] === '0', s.join('|'));
  check(`${L}: still in copy mode`, await inCopyPage());

  check(`${L}: no page errors`, errors.length === 0, errors.join(' ; '));
  tryT('send-keys', '-X', '-t', WIN, 'cancel');
  tryT('kill-window', '-t', WIN);
  await browser.close();
}

(async () => {
  await part('chromium');
  await part('webkit');
  const bad = results.filter((r) => !r.ok).length;
  console.log(bad ? `FAIL  ${bad} check(s) failed` : `ALL ${results.length} CHECKS PASSED`);
  process.exit(bad ? 1 : 0);
})();

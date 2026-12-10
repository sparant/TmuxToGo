// Verification driver: the cursor's tap target (resources/js/cursor-tap.js, worklist item 167;
// hello feature cursorTap, profile cursorTap, message { type: 'cursorTap', x, y },
// tmuxToGoHost.getCursorTarget()).
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost recording every message) at
// phone size, with real touches on the terminal:
//   - hello lists cursorTap; the applied profile carries it; getCursorTarget() names the
//     cursor's cell with ONE rect (the cell enlarged to 44) while the window reports no status;
//   - a tap on the cursor posts one cursorTap (at the tap, page coordinates) and no raiseKeyboard;
//   - a wobble of ~12 px on the cursor still posts cursorTap and scrolls nothing (no copy mode);
//   - a tap on the cursor's line far to its right: raiseKeyboard while the window reports no
//     status or Busy (@ttg_working 1); cursorTap once it reports Stopped (0) or Needs you (2):
//     the line joins the target only while the window accepts input;
//   - a drag that starts on the cursor posts neither; a long press on the cursor selects
//     (xterm has a selection) and posts no cursorTap;
//   - without the profile flag a tap on the cursor is what it was: raiseKeyboard, no cursorTap;
//   - item 174, a program with mouse tracking on (like Claude Code: it prints its input, parks
//     the cursor after it and turns on ?1003/?1006): the target is still there; a tap on it
//     posts cursorTap and sends the program no click; a tap off it posts nothing and is the
//     program's click (its SGR report echoes on the pane); with the cursor hidden (?25l)
//     there is no target and a tap where it was is the program's click.
// Run exactly like run.sh does, with DRIVER=verify-cursor-tap.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const WIN = 'dev:ctap';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });

const fakeHost = ({ cursorTap }) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 2, profile: { toolbar: 'recents', tapKeyboard: true, cursorTap } };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const count = async (page, type) => (await msgs(page)).filter((m) => m.type === type).length;
// The target in CLIENT coordinates (the bridge gives page coordinates).
const target = (page) => page.evaluate(() => {
  const t = window.tmuxToGoHost.getCursorTarget();
  if (!t) return null;
  const mv = (r) => ({ x: r.x - scrollX, y: r.y - scrollY, width: r.width, height: r.height });
  return { cell: mv(t.cell), rects: t.rects.map(mv), accepting: t.accepting, page: t.cell };
});
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
async function until(fn, ms = 6000) {
  for (let i = 0; i < ms / 100; i++) { const v = await fn(); if (v) return v; await sleep(100); }
  return null;
}
// Taps (or a touch sequence) and returns the change in each message count.
async function delta(page, act) {
  const a = { tap: await count(page, 'cursorTap'), raise: await count(page, 'raiseKeyboard') };
  await act();
  await sleep(500);
  return { tap: (await count(page, 'cursorTap')) - a.tap, raise: (await count(page, 'raiseKeyboard')) - a.raise };
}
async function newPage(browser, arg, errors) {
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  });
  await ctx.addInitScript(fakeHost, arg);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  tmux('select-window', '-t', WIN);
  await until(async () => (await page.evaluate(() => window.splitManager.focusedView.layout?.activeWindowId)) === tmux('display', '-p', '-t', WIN, '#{window_id}').trim());
  await sleep(500);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  return { ctx, page, touch };
}
const onWin = (page) => page.evaluate((id) => window.splitManager.focusedView.layout?.activeWindowId === id, tmux('display', '-p', '-t', WIN, '#{window_id}').trim());
const working = (v) => (v === null ? tmux('set-option', '-wu', '-t', WIN, '@ttg_working') : tmux('set-option', '-w', '-t', WIN, '@ttg_working', v));

async function flagged(browser, errors) {
  const { ctx, page, touch } = await newPage(browser, { cursorTap: true }, errors);
  const h = (await msgs(page)).find((m) => m.type === 'hello');
  check('hello lists the feature cursorTap', !!h?.features?.includes('cursorTap'), JSON.stringify(h?.features));
  check('the applied profile carries cursorTap: true', h?.profile?.cursorTap === true);

  working(null);
  // The prompt a few rows down, away from the screen's edges (the target is clipped there).
  tmux('send-keys', '-t', WIN, 'clear; printf "\\n\\n\\n\\n\\n\\n\\n\\n"', 'Enter');
  // Settled: the prompt drawn after the blank lines (the cursor past the "$ ", so its target is
  // not clipped at the left edge), the same twice.
  let prev = '';
  let t = await until(async () => {
    const x = await target(page);
    const k = JSON.stringify(x?.cell);
    const ok = x && !x.accepting && x.cell.y > 120 && x.rects[0].width >= 43 && k === prev;
    prev = k;
    return ok ? x : null;
  });
  check('no status: the target is the cursor cell alone, enlarged to 44', !!t && t.rects.length === 1 && Math.round(t.rects[0].height) >= 43 && Math.round(t.rects[0].width) >= 43, JSON.stringify(t));
  const c = centre(t.cell);
  let d = await delta(page, () => page.touchscreen.tap(c.x, c.y));
  check('a tap on the cursor posts one cursorTap and no raiseKeyboard', d.tap === 1 && d.raise === 0, JSON.stringify(d));
  const last = (await msgs(page)).filter((m) => m.type === 'cursorTap').pop();
  const sc = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
  check('the cursorTap is at the tap, page coordinates', Math.abs(last.x - (c.x + sc.x)) < 1.5 && Math.abs(last.y - (c.y + sc.y)) < 1.5, JSON.stringify(last));
  // The enlarged edge (a finger that misses the small cell).
  d = await delta(page, () => page.touchscreen.tap(c.x + 15, c.y - 15));
  check('a tap 15 pt off the cell, inside the 44 pt target, posts cursorTap', d.tap === 1 && d.raise === 0, JSON.stringify(d));

  d = await delta(page, async () => {
    await touch('touchStart', [{ x: c.x, y: c.y }]);
    for (const [dx, dy] of [[4, 3], [8, -5], [-6, 9], [10, 6], [3, -2]]) { await touch('touchMove', [{ x: c.x + dx, y: c.y + dy }]); await sleep(16); }
    await touch('touchEnd', []);
  });
  const copy = await page.evaluate(() => window.splitManager.focusedView.inCopyMode === true);
  check('a wobble of ~12 pt on the cursor stays a tap (cursorTap)', d.tap === 1 && d.raise === 0, JSON.stringify(d));
  check('the wobble scrolled nothing (no copy mode)', !copy);

  check('still on the test window, the cursor where it was', (await onWin(page)) && JSON.stringify((await target(page))?.cell) === JSON.stringify(t.cell), JSON.stringify(await target(page)));
  // The line to the right of the cursor.
  const far = { x: Math.min(t.cell.x + 150, 370), y: c.y };
  check('a point far along the line is outside the cell target', far.x > t.rects[0].x + t.rects[0].width + 20);
  d = await delta(page, () => page.touchscreen.tap(far.x, far.y));
  check('no status: a tap along the line is not on the target (raiseKeyboard)', d.tap === 0 && d.raise === 1, JSON.stringify(d));
  working('1');
  await sleep(1500);
  t = await target(page);
  d = await delta(page, () => page.touchscreen.tap(far.x, far.y));
  check('Busy (1): the line is not on the target', !!t && !t.accepting && d.tap === 0 && d.raise === 1, JSON.stringify(d));
  working('0');
  t = await until(async () => { const x = await target(page); return x && x.accepting ? x : null; });
  check('Stopped (0): the target takes the rest of the line', !!t && t.rects.length === 2, JSON.stringify(t));
  d = await delta(page, () => page.touchscreen.tap(far.x, far.y));
  check('Stopped (0): a tap along the line posts cursorTap', d.tap === 1 && d.raise === 0, JSON.stringify(d));
  working('2');
  await sleep(1000);
  d = await delta(page, () => page.touchscreen.tap(far.x, far.y));
  check('Needs you (2): a tap along the line posts cursorTap', d.tap === 1 && d.raise === 0, JSON.stringify(d));
  d = await delta(page, () => page.touchscreen.tap(far.x, c.y + 60));
  check('accepting: a row below the line is not on the target', d.tap === 0, JSON.stringify(d));
  working(null);

  d = await delta(page, async () => {
    await touch('touchStart', [{ x: c.x, y: c.y }]);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: c.x, y: c.y + i * 12 }]); await sleep(20); }
    await touch('touchEnd', []);
  });
  check('a drag that starts on the cursor posts neither', d.tap === 0 && d.raise === 0, JSON.stringify(d));
  try { tmux('send-keys', '-t', WIN, '-X', 'cancel'); } catch (e) { /* not in copy mode */ }
  await sleep(500);

  t = await until(() => target(page));
  const c2 = centre(t.cell);
  d = await delta(page, async () => {
    await touch('touchStart', [{ x: c2.x, y: c2.y }]);
    await sleep(800);
    await touch('touchEnd', []);
  });
  const sel = await page.evaluate(() => window.splitManager.focusedView.terminal.hasSelection());
  check('a long press on the cursor posts no cursorTap', d.tap === 0, JSON.stringify(d));
  check('a long press on the cursor still selects', sel === true);
  check('with a selection up there is no target (a tap only dismisses it)', (await target(page)) === null);
  await ctx.close();
}

// A program that tracks the mouse and reads a line, its cursor parked after "hello world";
// the tty echoes any mouse report it gets as ^[[<b;x;yM.
async function mouseTracking(browser, errors) {
  const { ctx, page } = await newPage(browser, { cursorTap: true }, errors);
  working(null);
  const run = (cmd) => { tmux('send-keys', '-t', WIN, 'C-c'); tmux('send-keys', '-t', WIN, cmd, 'Enter'); };
  const reports = () => (tmux('capture-pane', '-p', '-t', WIN).match(/\[<\d+;\d+;\d+[Mm]/g) || []).length;
  const mouseFlag = () => page.evaluate(() => window.splitManager.focusedView.layout?.activePaneMouse);
  run(`clear; printf '\\n\\n\\n\\n\\n\\n\\n\\nhello world\\033[?1000h\\033[?1002h\\033[?1003h\\033[?1006h'; read x`);
  let prev = '';
  let t = await until(async () => {
    if ((await mouseFlag()) !== true) return null;
    const x = await target(page);
    const k = JSON.stringify(x?.cell);
    const ok = x && x.cell.y > 120 && x.cell.x > 30 && k === prev;
    prev = k;
    return ok ? x : null;
  });
  const tracking = await page.evaluate(() => window.splitManager.focusedView.terminal.modes.mouseTrackingMode);
  check('mouse tracking on (the pane asked, xterm tracks): the cursor still has its target', !!t && (await mouseFlag()) === true && tracking !== 'none', `${tracking} ${JSON.stringify(t)}`);
  const c = centre(t.cell);
  let r0 = reports();
  let d = await delta(page, () => page.touchscreen.tap(c.x, c.y));
  check('mouse tracking on: a tap on the cursor posts one cursorTap and no raiseKeyboard', d.tap === 1 && d.raise === 0, JSON.stringify(d));
  check('mouse tracking on: the cursor tap sends the program no click', reports() === r0, `${r0} -> ${reports()}`);
  d = await delta(page, () => page.touchscreen.tap(c.x + 15, c.y - 15));
  check('mouse tracking on: the enlarged edge is a cursor tap too', d.tap === 1 && d.raise === 0 && reports() === r0, JSON.stringify(d));
  r0 = reports();
  d = await delta(page, () => page.touchscreen.tap(c.x + 150, c.y + 100));
  const got = await until(async () => reports() > r0, 3000);
  check('mouse tracking on: a tap off the cursor posts nothing', d.tap === 0 && d.raise === 0, JSON.stringify(d));
  check('mouse tracking on: a tap off the cursor is the program\'s click (its report echoes)', !!got, `${r0} -> ${reports()}`);

  run(`clear; printf '\\n\\n\\n\\n\\n\\n\\n\\nhello world\\033[?1003h\\033[?1006h\\033[?25l'; read x`);
  const gone = await until(async () => (await mouseFlag()) === true && (await page.evaluate(() => window.splitManager.focusedView.terminal._core?.coreService?.isCursorHidden === true)) && (await target(page)) === null);
  check('mouse tracking on, cursor hidden (?25l): no target', !!gone);
  r0 = reports();
  d = await delta(page, () => page.touchscreen.tap(c.x, c.y));
  const got2 = await until(async () => reports() > r0, 3000);
  check('cursor hidden: a tap where it was is the program\'s click, not a cursor tap', d.tap === 0 && d.raise === 0 && !!got2, `${JSON.stringify(d)} ${r0} -> ${reports()}`);
  run(`printf '\\033[?1003l\\033[?1006l\\033[?1002l\\033[?1000l\\033[?25h'; clear`);
  await until(async () => (await mouseFlag()) === false);
  await ctx.close();
}

async function unflagged(browser, errors) {
  const { ctx, page } = await newPage(browser, { cursorTap: false }, errors);
  const h = (await msgs(page)).find((m) => m.type === 'hello');
  check('without the flag the profile says cursorTap: false', h?.profile?.cursorTap === false);
  const t = await until(() => target(page));
  const c = centre(t.cell);
  const d = await delta(page, () => page.touchscreen.tap(c.x, c.y));
  check('without the flag a tap on the cursor is as before (raiseKeyboard, no cursorTap)', d.tap === 0 && d.raise === 1, JSON.stringify(d));
  await ctx.close();
}

(async () => {
  tmux('new-window', '-d', '-t', 'dev', '-n', 'ctap', 'env', 'PS1=$ ', 'bash', '--norc', '--noprofile');
  await sleep(800);
  const browser = await chromium.launch();
  const errors = [];
  try {
    await flagged(browser, errors);
    await mouseTracking(browser, errors);
    await unflagged(browser, errors);
  } finally {
    try { tmux('kill-window', '-t', WIN); } catch (e) { /* gone */ }
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

// Verification driver: no touch ending leaves the terminal off live output with no
// way back (the 2026-11-16 report from the iPhone app: "the app was not updating
// the window" while another browser on the same session was).
//
// Phone size, real touch input via CDP (Input.dispatchTouchEvent), a fake native
// host (window.webkit.messageHandlers.webtmuxHost) with the app's profile:
// hostInput on and the page's status/tools/mode/sidebar controls hidden. A program
// prints "LIVE <n>" every 200 ms (and writes n to a file); "live" below means the
// newest n is on the phone's screen within ~1 s.
//
// Endings covered, each followed by the check that matters:
//   - one-finger drag back (older): the view stays put (copy mode) and a touchable
//     "Live ↓" shows — not in the hidden toolbar;
//   - dragged back down past the bottom: copy mode is left, live again, no button;
//   - released slightly above the bottom: still back, the button shows, its tap is live;
//   - touchcancel mid-drag: the button shows, its tap is live;
//   - host text / host paste while scrolled back: live;
//   - the host's profile changes mid-drag, the viewport resizes mid-drag, the
//     window blurs mid-drag, a long-press select blurs: the gesture ends there
//     (later moves of that touch do nothing, no hold or edge timer left) and the
//     view comes back live;
//   - a window bigger than the phone (a second, 180×50 tmux client): a second
//     finger landing on a one-finger scroll does NOT pan (the crop keeps following
//     the cursor); a deliberate two-finger pan holds the crop and shows "Live ↓",
//     whose tap follows the cursor again; host text after a pan follows too.
//
// BREAK=1 serves the old behaviour in the page (the wheel enters copy mode with a
// plain `copy-mode` before scrolling, a second finger always becomes a pan, no
// "Live ↓", no follow from the page, no gesture cancel): the driver must FAIL.
// Run exactly like run.sh does, with DRIVER=verify-touch-scroll-live.js.
const { chromium } = require('playwright');
const { execSync, spawn } = require('child_process');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (a) => execSync(`tmux -u -S ${SOCK} ${a}`, { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
let page, cdp;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const fakeHost = ({ profile }) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { webtmuxHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__webtmuxHostInit = { v: 2, profile };
};
const PROFILE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true };

const screenMax = () => page.evaluate(() => {
  const t = window.splitManager.focusedUnit.terminal;
  const b = t.buffer.active;
  let m = -1;
  for (let i = 0; i < t.rows; i++) {
    const s = b.getLine(b.viewportY + i)?.translateToString(true) || '';
    for (const x of s.matchAll(/LIVE (\d+)/g)) m = Math.max(m, +x[1]);
  }
  return m;
});
const fileN = () => parseInt(fs.readFileSync('/tmp/live.n', 'utf8'), 10);
// Live: the newest line is on screen within `ms`.
async function isLive(ms = 1200) {
  const end = Date.now() + ms;
  let n, m;
  while (Date.now() < end) {
    n = fileN(); m = await screenMax();
    if (m >= n - 2) return { ok: true, d: `file ${n}, screen ${m}` };
    await sleep(100);
  }
  return { ok: false, d: `file ${n}, screen ${m}` };
}
// Held: the screen has stopped (nothing newer arrives for 1 s) — what scrolled back means.
async function isHeld() {
  const a = await screenMax();
  await sleep(1000);
  const b = await screenMax();
  return { ok: a === b && b < fileN() - 2, d: `screen ${a} -> ${b}, file ${fileN()}` };
}
// The big client becomes tmux's latest again (a same-size SIGWINCH does it), as
// verify-pan.js does: the phone's own resizes make it the latest now and then.
function bigLatest() {
  for (const line of tmux(`list-clients -F '#{client_pid} #{client_width}x#{client_height}'`).trim().split('\n')) {
    const [pid, size] = line.split(' ');
    if (size === '180x50') execSync(`kill -WINCH ${pid}`);
  }
}
const inMode = () => tmux(`display -p -t dev:live '#{pane_in_mode}'`).trim() === '1';
const unitState = () => page.evaluate(() => {
  const u = window.splitManager.focusedUnit;
  return { cm: u.inCopyMode, pan: !!u._pan?.view?.pan, oy: u._pan?.view?.oy, holding: !!u._touchHolding, v: u._pan?.view && [u._pan.view.cw, u._pan.view.ch, u._pan.view.ww, u._pan.view.wh].join(",") };
});
const liveButton = () => page.evaluate(() => {
  const el = document.querySelector('.wt-live-button');
  if (!el || el.style.display === 'none') return null;
  const r = el.getBoundingClientRect();
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  const top = document.elementFromPoint(x, y);
  return { x, y, text: el.textContent, onTop: top === el || el.contains(top), w: r.width, h: r.height };
});

const T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
async function tap(x, y) {
  await T('touchStart', [{ x, y, id: 1 }]);
  await sleep(40);
  await T('touchEnd', []);
  await sleep(300);
}
// One finger from y0 to y1; `end`: 'touchEnd', 'touchCancel' or null (left down).
async function drag(x, y0, y1, { steps = 12, end = 'touchEnd' } = {}) {
  await T('touchStart', [{ x, y: y0, id: 1 }]);
  for (let i = 1; i <= steps; i++) { await T('touchMove', [{ x, y: y0 + (y1 - y0) * i / steps, id: 1 }]); await sleep(25); }
  if (end) await T(end, []);
  await sleep(400);
}
async function toLive() {
  await page.evaluate(() => { const u = window.splitManager.focusedUnit; if (u.inCopyMode) u.exitCopyMode(); u.sendMessage('b', JSON.stringify({ follow: true })); });
  try { tmux('copy-mode -q -t dev:live'); } catch (e) { /* not in a mode */ }
  await sleep(900);
}
async function tapButton(label) {
  const b = await liveButton();
  check(`${label}: "Live ↓" shows over the terminal, on top and finger-sized`, !!b && b.onTop && b.h >= 32, JSON.stringify(b));
  if (b) await tap(b.x, b.y);
  const l = await isLive();
  check(`${label}: tapping it is live within 1 s`, l.ok, l.d);
  check(`${label}: …and the button goes away`, !(await liveButton()));
}

async function main() {
  fs.writeFileSync('/tmp/live.sh', 'i=0; while :; do i=$((i+1)); echo "LIVE $i"; echo $i > /tmp/live.n; sleep 0.2; done\n');
  tmux(`new-window -d -t dev -n live 'bash /tmp/live.sh'`);
  tmux('select-window -t dev:live');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    httpCredentials: { username: 'wt', password: 'wt' } });
  if (BREAK) {
    console.log('BREAK MODE: old copy-mode entry, a second finger pans, no Live button, no page follow, no gesture cancel');
    const patch = async (glob, pairs) => ctx.route(glob, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of pairs) { if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a.slice(0, 60)}`); body = body.replace(a, b); }
      await route.fulfill({ response: res, body });
    });
    await patch('**/js/terminal-unit.js', [
      ['if (event.deltaY < 0 && !this.inCopyMode) this.inCopyMode = true;',
        'if (event.deltaY < 0 && !this.inCopyMode) { this.sendMessage(MSG.TmuxCopyMode, \'1\'); this.inCopyMode = true; }'],
      ['_followIfPanned(force = false) {', '_followIfPanned(force = false) { return;'],
      ['this.cancelTouchGesture = cancelGesture;', 'this.cancelTouchGesture = () => {};'],
      ["window.addEventListener('blur', cancelGesture);", ''],
      ["const resized = this.terminal.onResize(() => { if (route.mode !== 'idle') cancelGesture(); });", 'const resized = null;'],
    ]);
    await patch('**/js/touch-scroll.js', [
      ["if (this.mode === 'one' && fingers === 2 && (!moved || t - this.t0 < this.graceMs)) this.mode = 'two';",
        "if (fingers === 2) this.mode = 'two';"],
    ]);
    await patch('**/js/back-to-live.js', [['  render() {', '  render() { return;']]);
  }
  await ctx.addInitScript(fakeHost, { profile: PROFILE });
  page = await ctx.newPage(); cdp = await ctx.newCDPSession(page);
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  // Hosted, an unset scroll mode now means the program (3684583); this driver is about the
  // history scroll a plain shell gets, so ask for it as the desktop default does.
  await page.evaluate(() => { for (const u of window.splitManager.units || []) u.scrollMode = 'adaptive-probe'; window.splitManager.focusedUnit.scrollMode = 'adaptive-probe'; });
  await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = true; sb.requestUpdate?.(); });
  await sleep(800);
  const box = await page.locator('.xterm-screen').first().boundingBox();
  const x = box.x + box.width / 2, top = box.y + box.height * 0.2, bot = box.y + box.height * 0.8;
  let l = await isLive();
  check('baseline: the phone shows the program live', l.ok, l.d);
  check('baseline: no "Live ↓" while live', !(await liveButton()));

  // 1. Drag back, release.
  await drag(x, top, bot);
  let h = await isHeld();
  check('drag back: the view stays where the finger put it', h.ok, h.d);
  check('drag back: the pane is in copy mode', inMode());
  const b1 = await liveButton();
  check('drag back: "Live ↓" shows, on top, though the host hides the page controls', !!b1 && b1.onTop, JSON.stringify(b1));
  // 2. Back down past the bottom.
  for (let i = 0; i < 3; i++) await drag(x, bot, top);
  await sleep(700);
  l = await isLive();
  check('dragged back down past the bottom: live within 1 s', l.ok, l.d);
  check('dragged back down past the bottom: copy mode left', !inMode());
  await sleep(600);
  check('dragged back down past the bottom: no "Live ↓"', !(await liveButton()));
  await toLive();

  // 3. Released slightly above the bottom: 4 rows back, 3 forward.
  // (A finger scrolls one line per 20 px: touch-scroll.js TOUCH_STEP_PX.)
  await drag(x, top, top + 4 * 20 + 2, { steps: 8 });
  await drag(x, top + 200, top + 200 - 3 * 20 - 2, { steps: 6 });
  await sleep(300);
  h = await isHeld();
  check('released a little above the bottom: still back (held)', h.ok, h.d);
  await tapButton('released a little above the bottom');
  await toLive();

  // 4. touchcancel mid-drag.
  await drag(x, top, bot, { end: 'touchCancel' });
  h = await isHeld();
  check('touchcancel: the view stays back', h.ok, h.d);
  await tapButton('touchcancel');
  await toLive();

  // 5. Host text / paste while back.
  await drag(x, top, bot);
  await page.evaluate(() => window.webtmuxHost.command('text', 'x'));
  l = await isLive();
  check('host text while scrolled back: live within 1 s', l.ok, l.d);
  await page.evaluate(() => window.webtmuxHost.command('key', { key: 'Backspace' }));
  await toLive();
  await drag(x, top, bot);
  await page.evaluate(() => window.webtmuxHost.command('paste', 'y'));
  l = await isLive();
  check('host paste while scrolled back: live within 1 s', l.ok, l.d);
  await page.evaluate(() => window.webtmuxHost.command('key', { key: 'Backspace' }));
  await toLive();

  // 6. Endings that never arrive as a touchend: the gesture ends at once.
  const midDrag = async (label, interrupt) => {
    await drag(x, top, top + 120, { steps: 6, end: null });
    await interrupt();
    await sleep(500);
    const s0 = await screenMax();
    // The same finger keeps moving: nothing may scroll any more.
    for (let i = 1; i <= 6; i++) { await T('touchMove', [{ x, y: top + 120 + i * 30, id: 1 }]); await sleep(25); }
    await T('touchEnd', []);
    await sleep(600);
    const s1 = await screenMax();
    check(`${label} mid-drag: the rest of that touch scrolls nothing`, s1 === s0 || s1 >= fileN() - 2, `screen ${s0} -> ${s1}`);
    const st = await unitState();
    check(`${label} mid-drag: no hold or select left`, !st.holding, JSON.stringify(st));
    if (st.cm) await tapButton(`${label} mid-drag`);
    else { const lv = await isLive(); check(`${label} mid-drag: live within 1 s`, lv.ok, lv.d); }
    await toLive();
  };
  await midDrag('host profile change', () => page.evaluate((p) => window.webtmuxHost.setProfile({ ...p, insets: { top: 0, left: 0, bottom: 20, right: 0 } }), PROFILE));
  await midDrag('viewport resize', () => page.setViewportSize({ width: 390, height: 600 }));
  await page.setViewportSize({ width: 390, height: 664 });
  await sleep(800);
  await midDrag('window blur', () => page.evaluate(() => window.dispatchEvent(new Event('blur'))));
  // Long-press select, then the window blurs before the lift.
  await T('touchStart', [{ x, y: top, id: 1 }]);
  await sleep(700);
  await T('touchMove', [{ x: x + 20, y: top + 30, id: 1 }]);
  await sleep(200);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await sleep(300);
  check('long-press select, blur before the lift: the hold ends', !(await unitState()).holding, JSON.stringify(await unitState()));
  await T('touchEnd', []);
  await sleep(400);
  await page.evaluate(() => { window.splitManager.focusedUnit._touchDismissSelection?.(); document.querySelectorAll('.wt-touch-bubble').forEach((e) => e.remove()); });
  await toLive();
  l = await isLive();
  check('after the select blur: live', l.ok, l.d);

  // 7. A window bigger than the phone.
  const big = spawn('script', ['-q', '-c', `stty cols 180 rows 50; exec tmux -u -S ${SOCK} attach -t dev`, '/dev/null'],
    { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, TERM: 'xterm-256color' } });
  await sleep(2000);
  tmux('select-window -t dev:live');
  await sleep(1200);
  bigLatest();
  await sleep(1200);
  const v0 = await unitState();
  l = await isLive();
  check('bigger window: the phone shows a crop that follows the output', l.ok && v0.oy > 0, `${l.d} oy=${v0.oy}`);
  // A second finger lands on a one-finger scroll and both move together.
  bigLatest();
  await sleep(800);
  await T('touchStart', [{ x, y: top, id: 1 }]);
  for (let i = 1; i <= 6; i++) { await T('touchMove', [{ x, y: top + i * 15, id: 1 }]); await sleep(40); }
  await T('touchStart', [{ x, y: top + 90, id: 1 }, { x: x + 60, y: top + 90, id: 2 }]);
  for (let i = 1; i <= 10; i++) { await T('touchMove', [{ x, y: top + 90 + i * 20, id: 1 }, { x: x + 60, y: top + 90 + i * 20, id: 2 }]); await sleep(30); }
  await T('touchMove', [{ x, y: top + 290, id: 1 }]);
  await T('touchEnd', []);
  await sleep(900);
  const v1 = await unitState();
  check('bigger window: a second finger on a scroll does not pan the crop', !v1.pan && v1.oy === v0.oy, `${JSON.stringify(v0)} -> ${JSON.stringify(v1)}`);
  for (let i = 0; i < 3; i++) await drag(x, bot, top);
  await sleep(700);
  l = await isLive();
  check('bigger window: dragged back to the bottom, live within 1 s', l.ok, l.d);
  await toLive();
  bigLatest();
  await sleep(1200);
  const v0b = await unitState();
  // A deliberate two-finger pan, down (older rows of the window).
  const two = async (dy) => {
    const at = (t) => [{ x: x - 40, y: top + dy * t, id: 1 }, { x: x + 40, y: top + dy * t, id: 2 }];
    await T('touchStart', at(0));
    for (let i = 1; i <= 12; i++) { await T('touchMove', at(i / 12)); await sleep(30); }
    await T('touchEnd', []);
    await sleep(1000);
  };
  await two(250);
  const v2 = await unitState();
  // Output still arrives under the crop, but the newest lines are below it.
  l = await isLive(1000);
  check('two-finger pan: the crop is held off the cursor (the view says so)', v2.pan && v2.oy < v0b.oy && !l.ok, `${JSON.stringify(v0b)} -> ${JSON.stringify(v2)} ${l.d}`);
  await tapButton('two-finger pan');
  const v3 = await unitState();
  check('two-finger pan, "Live ↓": the crop follows the cursor again', !v3.pan && v3.oy === v0b.oy, JSON.stringify(v3));
  bigLatest();
  await sleep(1000);
  await two(250);
  check('second pan: held', (await unitState()).pan, JSON.stringify(await unitState()));
  await page.evaluate(() => window.webtmuxHost.command('text', 'x'));
  l = await isLive();
  check('two-finger pan, then host text: live within 1 s', l.ok, l.d);
  await sleep(400);
  check('two-finger pan, then host text: not panned, no button', !(await unitState()).pan && !(await liveButton()));
  await page.evaluate(() => window.webtmuxHost.command('key', { key: 'Backspace' }));
  big.kill();

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

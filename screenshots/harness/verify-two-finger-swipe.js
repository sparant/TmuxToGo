// Verification driver: two-finger swipes on the phone (two-finger-swipe.js, the feed in
// terminal-unit.js, requestSwipe / hostWindowStep in split-manager.js, the bridge's
// twoFingerSwipe feature). Phone size, a fake native host that asked for swipes, and
// real two-point touch input through CDP (Input.dispatchTouchEvent) — the browser's own
// default actions happen exactly as for fingers. (Playwright's WebKit build on Linux
// cannot inject a moving finger at all, so the engine here is Chromium; the recognizer
// reads only touch events, which both engines send alike.)
//
// The session `dev` has four windows (harness boot-tmux.sh): editor, build, server, tests.
//   1. the hello announces the feature, and the profile echoes the field;
//   2. the vertical feed steps in the session's order: up is the next window, down the
//      previous one, and a longer swipe passes more than one window;
//   3. while the fingers move, the terminal shows the passed window's PREVIEW (its
//      capture) with tmux still on the window it started on; the real window is selected
//      when the fingers rest, and on the lift;
//   4. at the last and the first window it bounces (the terminal is pulled and springs
//      back) and selects nothing;
//   5. horizontal swipes go to the host as { type: 'swipe', dir, where }, move no window;
//      the host's answer windowStep steps the window;
//   6. a swipe in the panel region is reported with where 'panel';
//   7. one finger is untouched (a drag scrolls, no swipe is sent), a diagonal does
//      nothing, a pinch is still a pinch, and with the profile's switch off two fingers
//      do nothing at all.
//
//   DRIVER=verify-two-finger-swipe.js           the checks
//   DRIVER=verify-two-finger-swipe.js BREAK=1   the recognizer never recognizes: must FAIL.
// Run exactly like run.sh does.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function waitFor(fn, ms = 5000, step = 100) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(step); }
  return v;
}

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const PROFILE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z, sidebar: 'floating', twoFingerSwipe: true };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { webtmuxHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__webtmuxHostInit = { v: 1, profile };
};

let page, cdp;
const msgs = () => page.evaluate(() => window.__hostMsgs.slice());
const swipeMsgs = async () => (await msgs()).filter((m) => m.type === 'swipe');
const names = () => tmux('list-windows', '-t', 'dev', '-F', '#{window_name}').trim().split('\n');
const activeId = () => page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId || '');
const activeName = () => page.evaluate(() => {
  const l = window.splitManager.focusedUnit?.layout;
  return (l?.windows || []).find((w) => w.id === l.activeWindowId)?.name || '';
});
const tmuxActive = () => tmux('display-message', '-p', '-t', 'dev', '#{window_name}').trim();
const screenText = () => page.evaluate(() => {
  const t = window.splitManager.focusedUnit.terminal;
  const b = t.buffer.active;
  let s = '';
  for (let i = b.viewportY; i < b.viewportY + t.rows; i++) s += (b.getLine(i)?.translateToString(true) || '') + '\n';
  return s;
});
const pull = () => page.evaluate(() => {
  const m = /translateY\((-?[\d.]+)px\)/.exec(window.splitManager.focusedUnit.terminalEl.style.transform || '');
  return m ? parseFloat(m[1]) : 0;
});
const selectWindow = async (name) => {
  tmux('select-window', '-t', `dev:${name}`);
  await waitFor(async () => (await activeName()) === name, 4000);
  await sleep(200);
};
const captures = async () => {
  await page.evaluate(() => window.splitManager.captureCache.request('all', true));
  await waitFor(() => page.evaluate(() => {
    const m = window.splitManager; const c = m.captureCache;
    return (m.focusedUnit.layout.windows || []).every((w) => c.fresh(w.id));
  }), 4000);
};

const at = (cx, y, d = 30, n = 2) => (n === 1 ? [{ x: cx, y, id: 1 }] : [{ x: cx - d, y, id: 1 }, { x: cx + d, y, id: 2 }]);
const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
// Two fingers down at (cx, y0); caller moves them with move() and lifts with up().
const down = (cx, y0) => send('touchStart', at(cx, y0));
const moveV = (cx, y, d = 30) => send('touchMove', at(cx, y, d));
const moveH = (cx, y, d = 30) => send('touchMove', at(cx, y, d));
const up = () => send('touchEnd', []);
// A whole vertical swipe from y0 to y1 in `steps` moves, then lift.
async function swipeV(cx, y0, y1, steps = 10, gap = 25) {
  await down(cx, y0);
  for (let i = 1; i <= steps; i++) { await moveV(cx, y0 + ((y1 - y0) * i) / steps); await sleep(gap); }
  await up();
  await sleep(500);
}
async function swipeH(cx0, cx1, y, steps = 10, gap = 25) {
  await down(cx0, y);
  for (let i = 1; i <= steps; i++) { await moveH(cx0 + ((cx1 - cx0) * i) / steps, y); await sleep(gap); }
  await up();
  await sleep(500);
}

async function newPage(browser, profile) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  await ctx.addInitScript(fakeHost, profile);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await waitFor(() => p.evaluate(() => window.splitManager?.focusedUnit?.layout?.windows?.length > 0), 15000);
  await sleep(1500);
  await p.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = true; sb.requestUpdate?.(); });
  await sleep(500);
  if (BREAK) {
    await p.evaluate(async () => {
      const m = await import('/js/two-finger-swipe.js');
      m.TwoFingerSwipe.prototype.start = function () { this.state = 'dead'; };
    });
  }
  return { ctx, p };
}

async function main() {
  const browser = await chromium.launch();
  let { ctx, p } = await newPage(browser, PROFILE);
  page = p;
  cdp = await ctx.newCDPSession(page);
  console.log('windows:', names().join(', '));
  const order = names();   // editor, build, server, tests
  const box = await page.locator('.xterm-screen').first().boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;

  // 1. the feature is announced, the field echoed
  const hello = (await msgs()).find((m) => m.type === 'hello');
  check('hello announces twoFingerSwipe and lists windowStep',
    !!hello && hello.features.includes('twoFingerSwipe') && hello.commands.includes('windowStep'));
  check('the profile echo carries twoFingerSwipe: true', hello?.profile?.twoFingerSwipe === true);

  // 2. the feed in session order
  await selectWindow('build');
  await captures();
  await swipeV(cx, cy + 90, cy - 90);          // 180 px up: one step (a step is H/3)
  check('two fingers up: the next window in the session (build -> server)', (await activeName()) === order[2] && (await tmuxActive()) === order[2],
    `${await activeName()} / tmux ${await tmuxActive()}`);
  await captures();
  await swipeV(cx, cy - 90, cy + 90);
  check('two fingers down: the previous window (server -> build)', (await activeName()) === order[1], await activeName());
  await captures();
  await swipeV(cx, cy - 100, cy + 100 + 250, 14);   // far enough for two steps down
  check('a longer swipe passes more than one window (build -> editor is the first; clamps there)', (await activeName()) === order[0], await activeName());
  await selectWindow('editor');
  await captures();
  await swipeV(cx, 655, 25, 16);   // the terminal's height up: three steps
  check('a swipe of the terminal\'s height steps three windows (editor -> tests)', (await activeName()) === order[3], await activeName());
  check('no horizontal message came of vertical swipes', (await swipeMsgs()).length === 0);

  // 3. previews while moving, the real window on rest and on lift
  await selectWindow('build');
  await captures();
  const startId = await activeId();
  await down(cx, cy + 80);
  for (let i = 1; i <= 8; i++) { await moveV(cx, cy + 80 - i * 20); await sleep(10); }   // 160 px up
  await sleep(60);   // under the rest time (300 ms)
  const during = await screenText();
  check('while moving: the terminal shows the passed window (server\'s log lines)', /INFO|WARN|DEBUG|ERROR/.test(during) && !/compile/.test(during.split('\n').slice(0, 3).join('')), JSON.stringify(during.slice(0, 80)));
  check('…with tmux still on the window it started on', (await tmuxActive()) === 'build' && (await activeId()) === startId, await tmuxActive());
  await waitFor(async () => (await tmuxActive()) === 'server', 2500, 50);
  check('resting on it: the real window is selected with the fingers still down', (await tmuxActive()) === 'server', await tmuxActive());
  await up();
  await sleep(400);
  check('the lift leaves it there', (await activeName()) === 'server', await activeName());
  // a quick swipe: preview, then the lift selects at once
  await selectWindow('build');
  await captures();
  await down(cx, cy + 80);
  for (let i = 1; i <= 8; i++) { await moveV(cx, cy + 80 - i * 20); await sleep(10); }
  await up();
  await sleep(100);
  check('lifting before it rests selects the window', await waitFor(async () => (await tmuxActive()) === 'server', 2000, 50) === true, await tmuxActive());
  await sleep(600);

  // 4. the bounce at the ends
  await selectWindow('tests');
  await captures();
  await down(cx, cy + 80);
  let maxPull = 0;
  for (let i = 1; i <= 10; i++) { await moveV(cx, cy + 80 - i * 22); await sleep(25); maxPull = Math.min(maxPull, await pull()); }
  check('at the last window, up pulls the terminal up (a damped overshoot)', maxPull < -3 && maxPull > -40, `${maxPull}px`);
  await up();
  await sleep(500);
  check('…it springs back and selects nothing', (await pull()) === 0 && (await tmuxActive()) === 'tests', `pull ${await pull()}, ${await tmuxActive()}`);
  await selectWindow('editor');
  await captures();
  await down(cx, cy - 80);
  maxPull = 0;
  for (let i = 1; i <= 10; i++) { await moveV(cx, cy - 80 + i * 22); await sleep(25); maxPull = Math.max(maxPull, await pull()); }
  check('at the first window, down pulls the terminal down', maxPull > 3 && maxPull < 40, `${maxPull}px`);
  await up();
  await sleep(500);
  check('…it springs back and selects nothing', (await pull()) === 0 && (await tmuxActive()) === 'editor', `pull ${await pull()}, ${await tmuxActive()}`);

  // 5. horizontal: to the host, nothing moves
  const before = await tmuxActive();
  await swipeH(cx + 70, cx - 70, cy);
  await swipeH(cx - 70, cx + 70, cy);
  const sm = await swipeMsgs();
  check('a swipe left and a swipe right reach the host with direction and where',
    sm.length === 2 && sm[0].dir === 'left' && sm[0].where === 'terminal' && sm[1].dir === 'right' && sm[1].where === 'terminal', JSON.stringify(sm));
  check('…and the page moves no window for them', (await tmuxActive()) === before, await tmuxActive());
  const stepped = await page.evaluate(() => window.webtmuxHost.command('windowStep', { dir: 'next' }));
  await waitFor(async () => (await tmuxActive()) === order[1] && (await activeName()) === order[1], 3000);
  check('the host\'s windowStep next steps the window (editor -> build)', stepped === true && (await tmuxActive()) === order[1], `${stepped} ${await tmuxActive()}`);
  await page.evaluate(() => window.webtmuxHost.command('windowStep', { dir: 'prev' }));
  await waitFor(async () => (await tmuxActive()) === order[0] && (await activeName()) === order[0], 3000);
  const atEnd = await page.evaluate(() => window.webtmuxHost.command('windowStep', { dir: 'prev' }));
  check('windowStep prev (back to editor), and at the first window it answers false', (await tmuxActive()) === order[0] && atEnd === false, `${await tmuxActive()} ${atEnd}`);

  // 6. a swipe in the panel region
  await page.evaluate((region) => window.webtmuxHost.setProfile(region), { ...PROFILE, panelRegion: { x: 0, y: 430, width: 390, height: 234 }, hinge: { x: 0, y: 410, width: 390, height: 20 } });
  await sleep(800);
  const n0 = (await swipeMsgs()).length;
  await swipeH(cx + 70, cx - 70, 560);
  const sp = (await swipeMsgs()).slice(n0);
  check('a horizontal swipe over the panel region is reported with where: panel',
    sp.length === 1 && sp[0].dir === 'left' && sp[0].where === 'panel', JSON.stringify(sp));
  await page.evaluate((p) => window.webtmuxHost.setProfile(p), PROFILE);
  await sleep(600);

  // 7. what stays as it was
  await selectWindow('build');
  const n1 = (await msgs()).filter((m) => m.type === 'swipe').length;
  await page.evaluate(() => { window.splitManager.focusedUnit.scrollMode = 'buffer'; });
  await send('touchStart', at(cx, cy - 100, 0, 1));
  for (let i = 1; i <= 10; i++) { await send('touchMove', at(cx, cy - 100 + i * 20, 0, 1)); await sleep(25); }
  await send('touchEnd', []);
  await sleep(600);
  check('one finger: a drag scrolls (copy mode) and neither moves a window nor sends a swipe',
    (await tmuxActive()) === 'build' && (await swipeMsgs()).length === n1, await tmuxActive());
  await page.evaluate(() => { const u = window.splitManager.focusedUnit; if (u.inCopyMode) u.exitCopyMode(); });
  await sleep(500);
  // a diagonal
  await down(cx, cy);
  for (let i = 1; i <= 10; i++) { await send('touchMove', at(cx + i * 12, cy - i * 12)); await sleep(20); }
  await up();
  await sleep(400);
  check('a diagonal two-finger drag does nothing', (await tmuxActive()) === 'build' && (await swipeMsgs()).length === n1, await tmuxActive());
  // a pinch stays a pinch
  const f0 = await page.evaluate(() => window.splitManager.focusedUnit.fontSize);
  await send('touchStart', [{ x: cx - 50, y: cy, id: 1 }, { x: cx + 50, y: cy, id: 2 }]);
  for (let i = 1; i <= 12; i++) {
    const d = 50 + i * 7;
    await send('touchMove', [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }]);
    await sleep(30);
  }
  await up();
  await sleep(600);
  const f1 = await page.evaluate(() => window.splitManager.focusedUnit.fontSize);
  check('a large pinch still changes the text size, and moves no window', f1 !== f0 && (await tmuxActive()) === 'build', `${f0} -> ${f1}`);
  await page.evaluate((s) => window.splitManager.stepFontSize?.(s), f0 - f1);
  await sleep(500);

  // the switch off
  await page.evaluate((p) => window.webtmuxHost.setProfile(p), { ...PROFILE, twoFingerSwipe: false });
  await sleep(500);
  const n2 = (await swipeMsgs()).length;
  await captures();
  await swipeV(cx, cy + 90, cy - 90);
  await swipeH(cx + 70, cx - 70, cy);
  check('with the switch off, two fingers move no window and send nothing', (await tmuxActive()) === 'build' && (await swipeMsgs()).length === n2, await tmuxActive());
  check('…and the profile echo says so', (await page.evaluate(() => window.webtmuxHost.getProfile().twoFingerSwipe)) === false);

  // a plain browser (no host) never gets swipes
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, httpCredentials: { username: 'wt', password: 'wt' } });
  const p2 = await ctx2.newPage();
  await p2.goto(URL, { waitUntil: 'domcontentloaded' });
  await waitFor(() => p2.evaluate(() => window.splitManager?.focusedUnit?.layout?.windows?.length > 0), 15000);
  check('a plain browser has no swipes (swipeEnabled stays off)', (await p2.evaluate(() => window.splitManager.swipeEnabled === true)) === false);

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

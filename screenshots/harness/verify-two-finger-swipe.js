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
//  5b. the host's arrow buttons (windowSwipe, item 144) run the same strip, settle and commit
//      as a swipe: tmux waits until the strip settles; two quick presses go two windows; at
//      the last window it answers false; with the swipe switch off the arrows still work;
//   6. a swipe in the panel region is reported with where 'panel';
//   7. one finger is untouched (a drag scrolls, no swipe is sent), a diagonal does
//      nothing, a pinch is still a pinch, and with the profile's switch off two fingers
//      do nothing at all.
//
//   DRIVER=verify-two-finger-swipe.js           the checks
//   DRIVER=verify-two-finger-swipe.js BREAK=1   the recognizer never recognizes: must FAIL.
//   DRIVER=verify-two-finger-swipe.js BREAK=fresh   the strip reads only fresh captures (old behaviour): check 8 must FAIL.
//   8. (item 194) a strip's neighbour pages show the window's latest capture whatever its age
//      (older than 10 s here), not only its name.
// Run exactly like run.sh does.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const BREAK_FRESH = process.env.BREAK === 'fresh';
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
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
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
const stripUp = () => page.evaluate(() => !!document.querySelector('.ttg-feed'));
// The strip's offset now: y (px), base (where its window sits at rest: -index*pageH of the live
// window), last (the last window's rest position), null with no strip.
const stripY = () => page.evaluate(() => {
  const el = document.querySelector('.ttg-feed-strip');
  if (!el) return null;
  const u = window.splitManager.focusedUnit;
  const H = u.terminalEl.getBoundingClientRect().height;
  const l = u.layout, i = l.windows.findIndex((w) => w.id === l.activeWindowId);
  return { y: new DOMMatrix(getComputedStyle(el).transform).m42, base: -i * H, last: -(l.windows.length - 1) * H };
});
const selectWindow = async (name) => {
  tmux('select-window', '-t', `dev:${name}`);
  await waitFor(async () => (await activeName()) === name, 4000);
  await sleep(200);
  mruSnap = await mruNow();
};
const captures = async () => {
  await page.evaluate(() => window.splitManager.captureCache.request('all', true));
  await waitFor(() => page.evaluate(() => {
    const m = window.splitManager; const c = m.captureCache;
    return (m.focusedUnit.layout.windows || []).every((w) => c.fresh(w.id));
  }), 4000);
};

// The recents bar after a feed (worklist 135). While the feed is on a window, and once it has
// settled there, that window's tab is drawn previewed (outlined) and scrolled into view; it is
// not current and the last-used order is as it was. Tapping into the terminal commits: the tab
// is current (solid) and the order starts with the window.
const mruNow = () => page.evaluate(() => [...window.splitManager.captureCache.accessed.entries()].sort((x, y) => y[1] - x[1]).map((e) => e[0]).join(' '));
let mruSnap = '';
const recentsNow = (unitIdx = 0) => page.evaluate((ui) => {
  const m = window.splitManager, tb = document.querySelector('tmuxtogo-toolbar');
  const sr = tb.shadowRoot, tabs = sr.querySelector('.tabs');
  const mru = [...m.captureCache.accessed.entries()].sort((x, y) => y[1] - x[1]).map((e) => e[0]);
  const rtabs = [...sr.querySelectorAll('.rtab:not(.spare)')];
  const pv = rtabs.findIndex((r) => r.querySelector('.tab.previewing'));
  const solid = rtabs.filter((r) => r.querySelector('.tab.active')).length;
  const cur = m.units[ui].layout.activeWindowId;
  let inView = false;
  if (pv >= 0) { const a = rtabs[pv].getBoundingClientRect(), b = tabs.getBoundingClientRect(); inView = a.left >= b.left - 1 && a.right <= b.right + 1; }
  return { previewing: pv >= 0 && tb.recent[pv].id === cur, solid, inView, mru: mru.join(' '), mruTop: mru[0], cur, active: (tb.recent || []).filter((t) => t.active).map((t) => t.id) };
}, unitIdx);
const tapTerminal = async (unitIdx = 0) => {
  const b = await page.evaluate((ui) => { const r = window.splitManager.units[ui].terminalEl.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, unitIdx);
  await page.touchscreen.tap(b.x, b.y);
  await sleep(300);
};
const recentsFollow = async (label) => {
  await sleep(150);
  const rc = await recentsNow();
  check(`${label}: the settled window's tab is previewed and in view, nothing is current, the last-used order is unchanged`,
    rc.previewing && rc.inView && rc.solid === 0 && rc.mru === mruSnap, JSON.stringify(rc));
  await tapTerminal();
  const rt = await recentsNow();
  check(`${label}: tapping into the terminal makes the tab current and the last-used order starts with it`,
    !rt.previewing && rt.solid === 1 && rt.active[0] === rt.cur && rt.mruTop === rt.cur, JSON.stringify(rt));
  mruSnap = rt.mru;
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
// A fast swipe: `steps` moves `gap` ms apart, then the lift.
async function flickV(cx, y0, y1, steps = 8, gap = 3) {
  await down(cx, y0);
  for (let i = 1; i <= steps; i++) { await moveV(cx, y0 + ((y1 - y0) * i) / steps); await sleep(gap); }
  await up();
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
      const m = await import(TTG_ASSETS + 'js/two-finger-swipe.js');
      m.TwoFingerSwipe.prototype.start = function () { this.state = 'dead'; };
    });
  }
  if (BREAK_FRESH) {
    await p.evaluate(() => { const c = window.splitManager.captureCache; c.get = (id) => c.fresh(id); });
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

  // 2. the feed in session order: the strip settles, then the real window is selected
  const settled = async (name, ms = 4000) => waitFor(async () => (await activeName()) === name && (await tmuxActive()) === name && !(await stripUp()), ms, 100);
  await selectWindow('build');
  await captures();
  await swipeV(cx, cy + 90, cy - 90);          // 180 px up
  check('two fingers up: the next window in the session (build -> server)', !!(await settled(order[2])),
    `${await activeName()} / tmux ${await tmuxActive()}`);
  await recentsFollow('a swipe up');
  await captures();
  await swipeV(cx, cy - 90, cy + 90);
  check('two fingers down: the previous window (server -> build)', !!(await settled(order[1])), await activeName());
  await recentsFollow('a swipe down');
  await captures();
  await swipeV(cx, cy - 100, cy + 100 + 250, 14);   // 450 px down
  check('a longer swipe down lands on the first window (build -> editor; clamps there)', !!(await settled(order[0])), await activeName());
  await recentsFollow('a long swipe');
  await selectWindow('editor');
  await captures();
  // A flick: fast events, short travel, speed carries it on through several windows.
  const visited = new Set();
  const watch = setInterval(() => { try { visited.add(tmuxActive()); } catch (e) {} }, 25);
  await flickV(cx, cy + 280, cy - 280, 8, 3);   // under one page of travel: without the carry it would stop on build
  const flicked = await waitFor(async () => (await stripUp()) ? false : await tmuxActive(), 5000, 100);
  clearInterval(watch);
  check('a flick passes through several windows (editor -> server or tests)', flicked === order[2] || flicked === order[3], String(flicked));
  await recentsFollow('a flick');
  check('…and only the window it stopped on was selected in tmux', [...visited].every((n) => n === 'editor' || n === flicked), JSON.stringify([...visited]));
  check('no horizontal message came of vertical swipes', (await swipeMsgs()).length === 0);

  // 3. the strip follows the fingers 1:1, the real terminal waits
  await selectWindow('build');
  await captures();
  const startId = await activeId();
  await down(cx, cy + 80);
  for (let i = 1; i <= 8; i++) { await moveV(cx, cy + 80 - i * 20); await sleep(10); }   // 160 px up
  await sleep(60);
  const y1 = await stripY();
  check('while moving: a strip of the windows is on screen and follows the fingers 1:1 (160 px)', y1 !== null && Math.abs(y1.y - y1.base - -160) <= 12, JSON.stringify(y1));
  const pageTxt = await page.evaluate(() => [...document.querySelectorAll('.ttg-feed-page')].map((p) => p.innerText.slice(0, 200)).join('|'));
  check('…its pages show the windows\' captures (the server\'s log lines)', /INFO|WARN|DEBUG|ERROR/.test(pageTxt), JSON.stringify(pageTxt.slice(0, 80)));
  check('…and the live terminal and tmux stay on the window it started on', (await tmuxActive()) === 'build' && (await activeId()) === startId, await tmuxActive());
  await sleep(700);
  check('…even with the fingers resting a while: nothing is selected until they lift and the strip settles', (await tmuxActive()) === 'build', await tmuxActive());
  await up();
  check('after the lift and the settle the real window is selected and the strip is gone', !!(await settled('server', 5000)), await tmuxActive());

  // 4. the bounce at the ends
  await selectWindow('tests');
  await captures();
  await down(cx, cy + 80);
  let maxPull = 0;
  for (let i = 1; i <= 10; i++) { await moveV(cx, cy + 80 - i * 22); await sleep(25); const sy = await stripY(); if (sy) maxPull = Math.min(maxPull, sy.y - sy.last); }
  check('at the last window, up stretches the strip past its end (a damped overshoot)', maxPull < -3 && maxPull > -40, `${maxPull}px`);
  await up();
  check('…it springs back and selects nothing', !!(await waitFor(async () => !(await stripUp()), 4000, 100)) && (await tmuxActive()) === 'tests', `${await tmuxActive()}`);
  await selectWindow('editor');
  await captures();
  await down(cx, cy - 80);
  maxPull = 0;
  for (let i = 1; i <= 10; i++) { await moveV(cx, cy - 80 + i * 22); await sleep(25); const sy = await stripY(); if (sy) maxPull = Math.max(maxPull, sy.y); }
  check('at the first window, down stretches the strip past its start', maxPull > 3 && maxPull < 40, `${maxPull}px`);
  await up();
  check('…it springs back and selects nothing', !!(await waitFor(async () => !(await stripUp()), 4000, 100)) && (await tmuxActive()) === 'editor', `${await tmuxActive()}`);

  // 5. horizontal: to the host, nothing moves
  const before = await tmuxActive();
  await swipeH(cx + 70, cx - 70, cy);
  await swipeH(cx - 70, cx + 70, cy);
  const sm = await swipeMsgs();
  check('a swipe left and a swipe right reach the host with direction and where',
    sm.length === 2 && sm[0].dir === 'left' && sm[0].where === 'terminal' && sm[1].dir === 'right' && sm[1].where === 'terminal', JSON.stringify(sm));
  check('…and the page moves no window for them', (await tmuxActive()) === before, await tmuxActive());
  const stepped = await page.evaluate(() => window.tmuxToGoHost.command('windowStep', { dir: 'next' }));
  await waitFor(async () => (await tmuxActive()) === order[1] && (await activeName()) === order[1], 3000);
  check('the host\'s windowStep next steps the window (editor -> build)', stepped === true && (await tmuxActive()) === order[1], `${stepped} ${await tmuxActive()}`);
  await page.evaluate(() => window.tmuxToGoHost.command('windowStep', { dir: 'prev' }));
  await waitFor(async () => (await tmuxActive()) === order[0] && (await activeName()) === order[0], 3000);
  const atEnd = await page.evaluate(() => window.tmuxToGoHost.command('windowStep', { dir: 'prev' }));
  check('windowStep prev (back to editor), and at the first window it answers false', (await tmuxActive()) === order[0] && atEnd === false, `${await tmuxActive()} ${atEnd}`);

  // 5b. the host's arrow buttons (windowSwipe, item 144): the swipe's own strip, not a jump
  await captures();
  const arrow = await page.evaluate(() => ({ ok: window.tmuxToGoHost.command('windowSwipe', { dir: 'next' }), strip: !!document.querySelector('.ttg-feed') }));
  check('the host\'s windowSwipe next runs the swipe\'s strip (the same animation as a swipe)', arrow.ok === true && arrow.strip, JSON.stringify(arrow));
  check('…tmux still on the window it started on while the strip moves', (await tmuxActive()) === order[0], await tmuxActive());
  check('…then the strip settles and the next window is selected (editor -> build)', !!(await settled(order[1])), `${await activeName()} / tmux ${await tmuxActive()}`);
  await captures();
  const twice = await page.evaluate(() => [window.tmuxToGoHost.command('windowSwipe', { dir: 'next' }), window.tmuxToGoHost.command('windowSwipe', { dir: 'next' })]);
  check('two quick presses go two windows, the second from where the strip was heading (build -> tests)',
    twice.every((x) => x === true) && !!(await settled(order[3])), `${JSON.stringify(twice)} ${await activeName()} / tmux ${await tmuxActive()}`);
  const arrowEnd = await page.evaluate(() => window.tmuxToGoHost.command('windowSwipe', { dir: 'next' }));
  check('at the last window windowSwipe next answers false and selects nothing',
    arrowEnd === false && !!(await waitFor(async () => !(await stripUp()), 3000, 100)) && (await tmuxActive()) === order[3], `${arrowEnd} ${await tmuxActive()}`);
  await captures();
  await page.evaluate(() => window.tmuxToGoHost.command('windowSwipe', { dir: 'prev' }));
  check('windowSwipe prev: the previous window (tests -> server)', !!(await settled(order[2])), await activeName());
  await selectWindow('editor');

  // 6. a swipe in the panel region
  await page.evaluate((region) => window.tmuxToGoHost.setProfile(region), { ...PROFILE, panelRegion: { x: 0, y: 430, width: 390, height: 234 }, hinge: { x: 0, y: 410, width: 390, height: 20 } });
  await sleep(800);
  const n0 = (await swipeMsgs()).length;
  await swipeH(cx + 70, cx - 70, 560);
  const sp = (await swipeMsgs()).slice(n0);
  check('a horizontal swipe over the panel region is reported with where: panel',
    sp.length === 1 && sp[0].dir === 'left' && sp[0].where === 'panel', JSON.stringify(sp));
  await page.evaluate((p) => window.tmuxToGoHost.setProfile(p), PROFILE);
  await sleep(600);

  // 6b. Exposé (and the other panels over the terminal): swipes work there too
  await selectWindow('build');
  const nx = (await swipeMsgs()).length;
  await page.evaluate(() => window.tmuxToGoHost.command('setExpose', true));
  await waitFor(() => page.evaluate(() => !!window.splitManager.expose?.open), 4000);
  await sleep(600);
  await swipeH(cx + 70, cx - 70, cy);
  await swipeH(cx - 70, cx + 70, cy);
  const sx = (await swipeMsgs()).slice(nx);
  check('over Exposé: a horizontal two-finger swipe is reported, left and right, where: panel',
    sx.length === 2 && sx[0].dir === 'left' && sx[1].dir === 'right' && sx.every((m) => m.where === 'panel'), JSON.stringify(sx));
  // one finger in the grid: a drag sends nothing
  const ny = (await swipeMsgs()).length;
  await send('touchStart', at(cx, cy + 100, 0, 1));
  for (let i = 1; i <= 8; i++) { await send('touchMove', at(cx - i * 15, cy + 100, 0, 1)); await sleep(20); }
  await send('touchEnd', []);
  await sleep(300);
  check('over Exposé: one finger sends no swipe', (await swipeMsgs()).length === ny);
  await page.evaluate(() => window.tmuxToGoHost.command('setExpose', false));
  await sleep(500);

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

  // 4b. in a split the feed moves the pane it was swiped on, and the recents bar follows that pane
  await selectWindow('build');
  await page.evaluate(() => window.splitManager.splitAdd());
  await waitFor(() => page.evaluate(() => { const m = window.splitManager; return m.units.length === 2 && m.units.every((u) => u.layout?.windows?.length); }), 8000);
  await sleep(600);
  await page.evaluate(() => window.splitManager.focus(window.splitManager.units[0]));
  await sleep(300);
  mruSnap = await mruNow();
  await captures();
  const box2 = await page.evaluate(() => { const r = window.splitManager.units[1].terminalEl.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  const before2 = await page.evaluate(() => window.splitManager.units[1].layout.activeWindowId);
  await swipeV(box2.x + box2.w / 2, box2.y + box2.h / 2 + 50, box2.y + box2.h / 2 - 50);
  await waitFor(() => page.evaluate((b) => window.splitManager.units[1].layout.activeWindowId !== b && !document.querySelector('.ttg-feed'), before2), 5000, 100);
  await sleep(300);
  const rs = await recentsNow(1);
  const focusedStill = await page.evaluate(() => window.splitManager.focusedUnit === window.splitManager.units[0]);
  check('a swipe in a split pane: that pane\'s window is previewed in the bar, the focus and the order stay put',
    focusedStill && rs.previewing && rs.inView && rs.mru === mruSnap, JSON.stringify(rs));
  await tapTerminal(1);
  const rs2 = await recentsNow(1);
  check('…and tapping into that pane makes its window current and first in the order',
    rs2.solid === 1 && !rs2.previewing && rs2.mruTop === rs2.cur, JSON.stringify(rs2));
  await page.evaluate(() => { const m = window.splitManager; if (m.units.length > 1) m.closeView(m.units[1], { quiet: true }); });
  await sleep(600);
  await selectWindow('build');

  // 8. (item 194) neighbour pages show the latest capture whatever its age
  await selectWindow('build');
  await captures();
  await page.evaluate(() => {
    const c = window.splitManager.captureCache;
    c.__req = c.request; c.__ing = c.ingest; c.request = () => {}; c.ingest = () => {};   // nothing refreshes them meanwhile
    for (const e of c.byWindow.values()) e.capturedAt = Math.floor(Date.now() / 1000) - 120;
  });
  await down(cx, cy + 60);
  for (let i = 1; i <= 4; i++) { await moveV(cx, cy + 60 - i * 10); await sleep(25); }
  const pages = await waitFor(() => page.evaluate(() => {
    const ps = [...document.querySelectorAll('.ttg-feed-page')];
    return ps.length ? ps.map((p) => ({ w: p.dataset.window, xterm: !!p.querySelector('.xterm'), label: !![...p.children].find((d) => d.style.top === '45%') })) : null;
  }), 3000);
  await up();
  const act = await activeId();
  const nb = (pages || []).filter((q) => q.w !== act);
  check('a neighbour page shows its capture (not only its name) when the capture is over 10 s old',
    !!pages && nb.length >= 2 && nb.every((q) => q.xterm && !q.label), JSON.stringify(pages));
  await waitFor(async () => !(await stripUp()), 4000);
  await page.evaluate(() => { const c = window.splitManager.captureCache; c.request = c.__req; c.ingest = c.__ing; });
  await selectWindow('build');

  // the switch off
  await page.evaluate((p) => window.tmuxToGoHost.setProfile(p), { ...PROFILE, twoFingerSwipe: false });
  await sleep(500);
  const n2 = (await swipeMsgs()).length;
  await captures();
  await swipeV(cx, cy + 90, cy - 90);
  await swipeH(cx + 70, cx - 70, cy);
  check('with the switch off, two fingers move no window and send nothing', (await tmuxActive()) === 'build' && (await swipeMsgs()).length === n2, await tmuxActive());
  check('…and the profile echo says so', (await page.evaluate(() => window.tmuxToGoHost.getProfile().twoFingerSwipe)) === false);
  const offArrow = await page.evaluate(() => window.tmuxToGoHost.command('windowSwipe', { dir: 'next' }));
  check('…but the host\'s arrows (windowSwipe) still step the window: they are its own buttons (build -> server)',
    offArrow === true && !!(await settled(order[2])), `${offArrow} ${await tmuxActive()}`);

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

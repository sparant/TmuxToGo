// Verification driver: the swipe order (worklist item 191). The iPhone app's description names
// the order its terminal arrows and the vertical two-finger swipe step in (view.swipeOrder: the
// selector panel used last); the page builds the list (swipe-order.js, SplitManager.swipeFeed),
// keeps it for a run of steps, returns to the run's first window on windowSwipeBack and starts a
// new run on swipeRunEnd. Phone size, a fake native host, real two-point touch through CDP (as
// verify-two-finger-swipe.js; Chromium, the recognizer reads only touch events).
//
// The session `dev` has four windows (harness boot-tmux.sh): editor, build, server, tests.
//   1. hello lists the feature and its commands;
//   2. windows: tmux's order (editor -> build);
//   3. lastUsed: recency, and the list kept for the run (visits tests, editor, server; from
//      server the steps go editor, tests, build: tmux's order would go to tests first);
//   4. windowSwipeBack returns to the run's first window (server) and ends the run;
//   5. pinned: the pinned order, from a window that is not pinned to the first pinned one;
//   6. expose: Exposé's sort as it is (by last access here), its stepEntries' order;
//   7. workQueue: the Work Queue's groups (a window that needs you first);
//   8. a vertical two-finger swipe posts { type: 'swipeStep' } and steps in the named order.
//
//   DRIVER=verify-swipe-order.js           the checks
//   DRIVER=verify-swipe-order.js BREAK=1   the page ignores the view's order: must FAIL.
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
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

let page, cdp, rev = 0;
const msgs = () => page.evaluate(() => window.__hostMsgs.slice());
const names = () => tmux('list-windows', '-t', 'dev', '-F', '#{window_name}').trim().split('\n');
const idOf = (name) => tmux('display-message', '-p', '-t', `dev:${name}`, '#{window_id}').trim();
const tmuxActive = () => tmux('display-message', '-p', '-t', 'dev', '#{window_name}').trim();
const activeName = () => page.evaluate(() => {
  const l = window.splitManager.focusedUnit?.layout;
  return (l?.windows || []).find((w) => w.id === l.activeWindowId)?.name || '';
});
const stripUp = () => page.evaluate(() => !!document.querySelector('.ttg-feed'));
// The page settled on `name`: tmux and the page agree, and the strip is gone.
const settled = (name, ms = 5000) => waitFor(async () => !(await stripUp()) && (await tmuxActive()) === name && (await activeName()) === name, ms);
const captures = async () => {
  await page.evaluate(() => window.splitManager.captureCache.request('all', true));
  await waitFor(() => page.evaluate(() => {
    const m = window.splitManager; const c = m.captureCache;
    return (m.focusedUnit.layout.windows || []).every((w) => c.fresh(w.id));
  }), 4000);
};
// A pick of the window (a visit, as a tap in a panel is).
const visit = async (name) => {
  const id = idOf(name);
  await page.evaluate((i) => window.splitManager.goToWindow(i), id);
  await settled(name, 4000);
  await sleep(300);
};
const view = (swipeOrder) => page.evaluate((v) => window.tmuxToGoHost.view(v), { rev: ++rev, swipeOrder });
const arrow = (dir = 'next') => page.evaluate((d) => window.tmuxToGoHost.command('windowSwipe', { dir: d }), dir);
// Steps with the arrows from where the page is, `want` the windows expected one by one.
async function stepsGo(label, want) {
  const got = [];
  for (const name of want) {
    await captures();
    const ok = await arrow('next');
    await settled(name, 5000);
    got.push(`${ok ? '' : '!'}${await tmuxActive()}`);
  }
  check(`${label}: the arrows step ${want.join(' -> ')}`, got.join(' ') === want.join(' '), got.join(' '));
}
const nameById = async () => page.evaluate(() => Object.fromEntries((window.splitManager.focusedUnit.layout.windows || []).map((w) => [w.id, w.name])));

const at = (cx, y, d = 30) => [{ x: cx - d, y, id: 1 }, { x: cx + d, y, id: 2 }];
const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
async function swipeV(cx, y0, y1, steps = 10, gap = 25) {
  await send('touchStart', at(cx, y0));
  for (let i = 1; i <= steps; i++) { await send('touchMove', at(cx, y0 + ((y1 - y0) * i) / steps)); await sleep(gap); }
  await send('touchEnd', []);
  await sleep(500);
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  await ctx.addInitScript(fakeHost, PROFILE);
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await waitFor(() => page.evaluate(() => window.splitManager?.focusedUnit?.layout?.windows?.length > 0), 15000);
  await sleep(1500);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = true; sb.requestUpdate?.(); });
  if (BREAK) await page.evaluate(() => { window.splitManager.setSwipeOrder = () => {}; });
  cdp = await ctx.newCDPSession(page);
  console.log('windows:', names().join(', '));

  // 1. hello
  const hello = (await msgs()).find((m) => m.type === 'hello');
  check('hello lists swipeOrder, windowSwipeBack and swipeRunEnd',
    !!hello && hello.features.includes('swipeOrder') && hello.commands.includes('windowSwipeBack') && hello.commands.includes('swipeRunEnd'));

  // 2. windows: tmux's order
  await visit('editor');
  await view('windows');
  await stepsGo('windows (tmux order)', ['build', 'server']);
  await page.evaluate(() => window.tmuxToGoHost.command('swipeRunEnd'));

  // 3. lastUsed: recency, kept for the run
  await visit('tests'); await visit('editor'); await visit('server');
  await view('lastUsed');
  await stepsGo('lastUsed (recency, the list kept for the run)', ['editor', 'tests', 'build']);

  // 4. Go back
  const back = await page.evaluate(() => window.tmuxToGoHost.command('windowSwipeBack'));
  check('windowSwipeBack returns to the run\'s first window (server)', back === true && !!(await settled('server', 5000)), `${back} ${await tmuxActive()}`);
  const again = await page.evaluate(() => window.tmuxToGoHost.command('windowSwipeBack'));
  check('…and ends the run: a second one has nowhere to go', again === false, String(again));

  // 5. pinned: pin tests, then editor; from build (not pinned) the first step goes to the first pin
  await page.evaluate(() => { const pip = window.splitManager.pip; for (const p of pip.pinnedOrder()) pip.removeWindow(p.id); });
  await visit('tests');
  await page.evaluate(() => window.splitManager.toggleFocusedInPreview());
  await visit('editor');
  await page.evaluate(() => window.splitManager.toggleFocusedInPreview());
  await waitFor(() => page.evaluate(() => (window.splitManager.pip?.pinnedOrder?.() || []).length >= 2), 4000);
  const ids = await nameById();
  const pinned = (await page.evaluate(() => window.splitManager.pip.pinnedOrder().map((p) => p.id))).map((i) => ids[i]);
  await visit('build');
  await view('pinned');
  check('pinned: the pinned windows, in their order', pinned.length === 2 && pinned.includes('tests') && pinned.includes('editor'), pinned.join(' '));
  await stepsGo('pinned (the pinned order, from a window not pinned)', pinned);
  await page.evaluate(() => window.tmuxToGoHost.command('swipeRunEnd'));
  await page.evaluate(() => { const pip = window.splitManager.pip; for (const p of pip.pinnedOrder()) pip.removeWindow(p.id); });

  // 6. expose: Exposé sorted by last access
  await visit('server'); await visit('build'); await visit('editor');
  await page.evaluate(() => { const ex = window.splitManager.expose; ex._setSort?.('recent'); });
  await sleep(300);
  const ex = (await page.evaluate(() => window.splitManager.expose.stepEntries(false).filter((e) => !e.item).map((e) => e.windowId)));
  const exNames = ex.map((i) => ids[i]);
  await view('expose');
  const from = exNames.indexOf('editor');
  check('expose: by last access, editor first', from === 0 && exNames.slice(0, 3).join(' ') === 'editor build server', exNames.join(' '));
  await stepsGo('expose (Exposé\'s sort now)', exNames.slice(from + 1, from + 3));
  await page.evaluate(() => { window.tmuxToGoHost.command('swipeRunEnd'); window.splitManager.expose._setSort?.('session'); });

  // 7. workQueue: server needs you, tests is busy, the others have no status
  tmux('set-option', '-w', '-t', 'dev:server', '@ttg_working', '2');
  tmux('set-option', '-w', '-t', 'dev:tests', '@ttg_working', '1');
  const queued = await waitFor(async () => {
    const q = await page.evaluate(() => window.splitManager.expose.stepEntries(true).filter((e) => !e.item).map((e) => e.windowId));
    return q.length && ids[q[0]] === 'server' ? q : null;
  }, 15000, 300);
  const qNames = (queued || []).map((i) => ids[i]);
  check('workQueue: the window that needs you first, then the busy one', qNames[0] === 'server' && qNames[1] === 'tests', qNames.join(' '));
  await visit('server');
  await view('workQueue');
  await stepsGo('workQueue (its groups)', qNames.slice(1, 3));
  await page.evaluate(() => window.tmuxToGoHost.command('swipeRunEnd'));
  tmux('set-option', '-wu', '-t', 'dev:server', '@ttg_working');
  tmux('set-option', '-wu', '-t', 'dev:tests', '@ttg_working');

  // 8. a two-finger swipe: posted, and in the named order
  await visit('tests'); await visit('editor'); await visit('server');
  await view('lastUsed');
  await captures();
  const box = await page.locator('.xterm-screen').first().boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const n0 = (await msgs()).filter((m) => m.type === 'swipeStep').length;
  await swipeV(cx, cy + 90, cy - 90);   // up: the next window
  await settled('editor', 5000);
  const n1 = (await msgs()).filter((m) => m.type === 'swipeStep').length;
  check('a vertical two-finger swipe posts swipeStep', n1 === n0 + 1, `${n0} -> ${n1}`);
  check('…and steps in the order named (last used: server -> editor)', (await tmuxActive()) === 'editor', await tmuxActive());

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

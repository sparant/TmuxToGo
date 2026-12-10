// Verification driver (item 263): a page-dot tap lands and sticks AT ANY MOMENT — the moment a
// tile-grid surface opens, right after a re-layout, right after a fast drag along the dots —
// and a page the person turned to survives a pose change that arrives in two steps.
//
// The two causes this driver pins (HANDOFF-263.md, retired; in git at 15fac0dd):
//   1. The dots turned the page on the browser's `click`. A touch that lands while the browser
//      still carries the fling of a fast swipe just before it (a drag along the dots, ~300 ms)
//      gets pointerdown/pointerup/touchend but NO click: Chromium spends that tap on stopping
//      the fling. The dots now act on the press's own lift (tile-grid-view.js _dotsUp).
//   2. A re-grid kept "the tile first on the shown page" of whatever grid was there, so a pose
//      change that comes as two re-grids (the window's size, then the app's new region) drifted:
//      the in-between grid's page started earlier, and the second re-grid kept that earlier
//      tile. The view now keeps the tile the page was CHOSEN by (tile-grid-view.js _keep).
//
// No timers decide anything here: every tap is made at once after the state that names the
// moment (dots drawn, tiles counted, the drag's last move sent), and each result is waited for
// as state (the page and its scroll), bounded.
//
// POSES (verify-compact-dots.js): propped 669×951 with the 585×421 panel region (compact dots),
// roomy 1280×900 with a 1280×700 region (36 px band).
// SURFACES: Exposé, the Work Queue, Last used, Pinned (14 pins).
// CHECKS, per pose and surface:
//   • a tap on the last dot the moment the dots are drawn turns to the last page;
//   • a tap on a dot right after a fast drag along the dots (the fling still on) turns to it;
//   • Pinned: a tap right after a re-pin (a re-layout with new items) turns to its page.
// And (item 269) the Work Queue opened THROUGH THE VIEW, as the app does it (a view writer and a
// region): propped, the panel half showing Windows, the view then shows the Work Queue. The
// sidebar must close (state sidebarOpen false, the region's panel Exposé), a dot must be the
// topmost element under its own centre, and a tap on it turns the page; then the view's Windows
// again closes the queue and brings the list back. Before the fix the Windows list stayed drawn
// over the queue and the tap landed on the sidebar.
// And once: the book half (Pinned, 9 pins, pages down): dot 2 → page 2 (pins 7–9); then the
// window goes to the propped size, the grid re-lays for it (state), then the app's propped
// region arrives: pin 7 is still in view.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', '/tmp/wt.sock', ...args], { encoding: 'utf8' });

const CONTROLS = ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'];
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const POSES = {
  propped: {
    vp: { width: 669, height: 951 },
    profile: {
      toolbar: 'recents', hostControls: CONTROLS, hostInput: true, toolbarPlace: 'panel', toolbarHidden: true,
      insets: { top: 82, right: 0, bottom: 34, left: 0 },
      panelRegion: { x: 0, y: 496, width: 585, height: 421 }, hinge: { x: 0, y: 455, width: 669, height: 40 },
    },
  },
  roomy: {
    vp: { width: 1280, height: 900 },
    profile: {
      toolbar: 'recents', hostControls: CONTROLS, hostInput: true, insets: Z,
      panelRegion: { x: 0, y: 200, width: 1280, height: 700 }, hinge: { x: 0, y: 190, width: 1280, height: 10 },
    },
  },
};
const SURFACES = [
  { id: 'expose', open: (c) => c('showPanel', 'expose'), close: (c) => c('showPanel', 'none') },
  { id: 'queue', open: (c) => c('setWorkQueue', true), close: (c) => c('setWorkQueue', false) },
  { id: 'lastUsed', open: (c) => c('showPanel', 'lastUsed'), close: (c) => c('showPanel', 'none') },
  { id: 'pinned', pins: 14, open: (c) => c('setPreviewShown', true), close: (c) => c('showPanel', 'none') },
];
// verify-pinned-grid.js's book and propped halves.
const BASE = { toolbar: 'recents', hostControls: CONTROLS, insets: Z, hostInput: true, sidebar: 'floating' };
const BOOK = { vp: { width: 951, height: 669 }, profile: { ...BASE, toolbarPlace: 'panel', panelRegion: { x: 487, y: 0, width: 464, height: 669 }, hinge: { x: 467, y: 0, width: 20, height: 669 } } };
const PROPPED = { vp: { width: 669, height: 1100 }, profile: { ...BASE, panelRegion: { x: 0, y: 560, width: 669, height: 540 }, hinge: { x: 0, y: 550, width: 669, height: 10 } } };

const WANT_WINDOWS = 22;
let WINS = [];

async function newPage(browser, vp, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await ctx.addInitScript((profile) => {
    window.__hostMsgs = [];
    window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
    window.__tmuxToGoHostInit = { v: 1, profile };
  }, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.expose && window.splitManager?.units?.[0]?.layout?.activeWindowId, null, { timeout: 30000 });
  await page.waitForFunction((n) => (window.splitManager.focusedUnit?.layout?.windows?.length || 0) >= n, WANT_WINDOWS, { timeout: 15000 });
  return { ctx, page, cdp: await ctx.newCDPSession(page) };
}

async function until(fn, ms = 3000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(40); }
  return v;
}

// The surface's grid: open with pages and dots drawn, the shown page, its scroll, the dots.
const read = (page, id) => page.evaluate((id) => {
  const m = window.splitManager;
  const owner = id === 'expose' || id === 'queue' ? m.expose : id === 'lastUsed' ? m.lastUsedPanel : m.pip;
  const v = owner?._view;
  if (!v || !v.host?.isConnected) return { ok: false };
  const open = id === 'queue' ? m.expose.open && m.expose.mode === 'queue' : id === 'expose' ? m.expose.open && m.expose.mode !== 'queue' : true;
  const dots = [...v.host.querySelectorAll('.tg-dot')].map((b) => { const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const tiles = v.host.querySelectorAll('.tg-cell').length;
  return { ok: open && v.pages.length > 1 && dots.length === v.pages.length, page: v.page, pages: v.pages.length, dots, tiles, axis: v.axis,
    scroll: v.axis === 'x' ? v.scroller.scrollLeft : v.scroller.scrollTop, extent: v.pageExtent };
}, id);
const at = (r, k) => r.page === k && Math.abs(r.scroll - k * r.extent) <= 2;

const T = (cdp, type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: Math.round(p.x), y: Math.round(p.y) }] : [] });
const tap = async (cdp, p) => { await T(cdp, 'touchStart', p); await T(cdp, 'touchEnd'); };
// A fast drag along the dots (x flow): 12 moves of 20 px with nothing between them, so the
// lift carries a fling.
async function flingDots(cdp, from) {
  await T(cdp, 'touchStart', from);
  for (let i = 1; i <= 12; i++) await T(cdp, 'touchMove', { x: from.x - i * 20, y: from.y });
  await T(cdp, 'touchEnd');
}
const pinIds = (page, ids) => page.evaluate(([ids]) => {
  const m = window.splitManager, l = m.focusedUnit.layout;
  for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
  for (const id of ids) { const w = l.windows.find((x) => x.id === id); m.pip.addWindow(id, { index: w?.index, name: w?.name, session: l.sessionName }); }
}, [ids]);

async function surface(page, cdp, poseName, S) {
  const c = (n, a) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [n, a]);
  const L = `${poseName} ${S.id}`;
  await pinIds(page, S.pins ? WINS.slice(1, 1 + S.pins) : []);
  await S.open(c);
  // 1. The moment the dots are drawn: a tap on the last dot.
  let r = await until(async () => { const x = await read(page, S.id); return x.ok ? x : null; }, 8000) || await read(page, S.id);
  if (!r.ok) { check(`${L}: opens with pages and dots`, false, JSON.stringify(r)); await S.close(c); return; }
  let last = r.dots.length - 1;
  const want0 = r.page === last ? 0 : last;
  await tap(cdp, r.dots[want0]);
  let r2 = await until(async () => { const x = await read(page, S.id); return at(x, want0) ? x : null; }) || await read(page, S.id);
  check(`${L}: a tap on dot ${want0 + 1} the moment the dots are drawn turns to it`, at(r2, want0), `page ${r2.page}/${want0}, scroll ${Math.round(r2.scroll)} of ${Math.round(want0 * r2.extent)}`);
  // 2. Right after a fast drag along the dots: a tap on another dot.
  await flingDots(cdp, r2.dots[r2.dots.length - 1]);
  r = await read(page, S.id);
  const want1 = r.page === 0 ? r.dots.length - 1 : 0;
  await tap(cdp, r.dots[want1]);
  r2 = await until(async () => { const x = await read(page, S.id); return at(x, want1) ? x : null; }) || await read(page, S.id);
  check(`${L}: a tap on dot ${want1 + 1} right after a fast drag along the dots turns to it`, at(r2, want1), `page ${r2.page}/${want1}, scroll ${Math.round(r2.scroll)} of ${Math.round(want1 * r2.extent)}`);
  // 3. Pinned: right after a re-pin (new items, a re-layout), a tap on the last dot.
  if (S.pins) {
    await pinIds(page, WINS.slice(2, 2 + S.pins - 1));
    r = await until(async () => { const x = await read(page, S.id); return x.ok && x.tiles === S.pins - 1 ? x : null; }) || await read(page, S.id);
    last = r.dots.length - 1;
    const want2 = r.page === last ? 0 : last;
    await tap(cdp, r.dots[want2]);
    r2 = await until(async () => { const x = await read(page, S.id); return at(x, want2) ? x : null; }) || await read(page, S.id);
    check(`${L}: a tap on dot ${want2 + 1} right after a re-pin turns to it`, at(r2, want2), `page ${r2.page}/${want2}, tiles ${r.tiles}, scroll ${Math.round(r2.scroll)}`);
  }
  await S.close(c);
}

// Item 269: the queue opened by the app's view in the propped panel half showing Windows.
const VIEW_PANELS = ['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'];
const viewPanels = (on) => Object.fromEntries(VIEW_PANELS.map((id) => [id, { shown: id === on }]));
async function viewQueueCase(browser, errors) {
  const pose = POSES.propped;
  const { ctx, page, cdp } = await newPage(browser, pose.vp, pose.profile, errors);
  try {
    const L = 'item 269 propped, by the view';
    let rev = 0;
    const view = (on) => page.evaluate((v) => window.tmuxToGoHost.view(v), { rev: ++rev, panels: viewPanels(on) });
    const st = () => page.evaluate(() => {
      const m = window.splitManager, ex = m.expose;
      // What the app is told (the last state message), and the page's own sidebar.
      const last = [...window.__hostMsgs].reverse().find((x) => x.type === 'state' || x.type === 'hello');
      const hs = last?.state || {};
      return { sidebarOpen: !m.sidebar.collapsed && hs.sidebarOpen === true, panel: hs.panel, wq: ex.open && ex.mode === 'queue' && hs.workQueueOpen === true };
    });
    await pinIds(page, []);
    check(`${L}: the view's Windows is applied`, await view('windows') === true);
    let s = await until(async () => { const x = await st(); return x.sidebarOpen && x.panel === 'windows' ? x : null; }) || await st();
    check(`${L}: the panel half shows Windows`, s.sidebarOpen && s.panel === 'windows', JSON.stringify(s));
    await view('workQueue');
    s = await until(async () => { const x = await st(); return x.wq && !x.sidebarOpen && x.panel === 'expose' ? x : null; }) || await st();
    check(`${L}: Windows → Work Queue: the queue open, the sidebar closed, Exposé the region's panel`, s.wq && !s.sidebarOpen && s.panel === 'expose', JSON.stringify(s));
    let r = await until(async () => { const x = await read(page, 'queue'); return x.ok ? x : null; }, 8000) || await read(page, 'queue');
    if (!r.ok) { check(`${L}: the queue has pages and dots`, false, JSON.stringify(r)); return; }
    const want = r.page === r.dots.length - 1 ? 0 : r.dots.length - 1;
    const top = await page.evaluate((p) => {
      const host = window.splitManager.expose._view.host;
      let el = document.elementFromPoint(p.x, p.y);
      while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(p.x, p.y); if (!inner || inner === el) break; el = inner; }
      return { dot: !!el?.closest?.('.tg-dot') && host.contains(el), at: el ? `${el.tagName.toLowerCase()}.${String(el.className || '').split(' ')[0]}` : null };
    }, r.dots[want]);
    check(`${L}: the queue's dot ${want + 1} is on top under its own centre`, top.dot, `topmost ${top.at}`);
    await tap(cdp, r.dots[want]);
    const r2 = await until(async () => { const x = await read(page, 'queue'); return at(x, want) ? x : null; }) || await read(page, 'queue');
    check(`${L}: a tap on dot ${want + 1} turns the queue to it`, at(r2, want), `page ${r2.page}/${want}, scroll ${Math.round(r2.scroll)}`);
    await view('windows');
    s = await until(async () => { const x = await st(); return !x.wq && x.sidebarOpen && x.panel === 'windows' ? x : null; }) || await st();
    check(`${L}: Work Queue → Windows: the queue closed, the list back`, !s.wq && s.sidebarOpen && s.panel === 'windows', JSON.stringify(s));
  } finally { await ctx.close(); }
}

// The book half → propped, in two steps as the app makes it: the window's size first (the grid
// re-lays for it), then the app's region.
async function poseCase(browser, errors) {
  const { ctx, page, cdp } = await newPage(browser, BOOK.vp, BOOK.profile, errors);
  try {
    const cmd = (n, a) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [n, a]);
    await pinIds(page, WINS.slice(1, 10));
    await cmd('showPanel', 'preview');
    let r = await until(async () => { const x = await read(page, 'pinned'); return x.ok && x.tiles === 9 && x.axis === 'y' ? x : null; }, 8000) || await read(page, 'pinned');
    if (!r.ok) { check('book half: 9 pins with pages and dots', false, JSON.stringify(r)); return; }
    await tap(cdp, r.dots[1]);
    r = await until(async () => { const x = await read(page, 'pinned'); return at(x, 1) ? x : null; }) || await read(page, 'pinned');
    check('book half: a tap on dot 2 turns to page 2', at(r, 1), `page ${r.page}, scroll ${Math.round(r.scroll)}`);
    const shape = () => page.evaluate(() => { const g = window.splitManager.pip._view?.grid; const h = window.splitManager.pip._view?.host.getBoundingClientRect(); return g && h ? `${g.axis} ${g.cols}x${g.rows} ${Math.round(h.width)}x${Math.round(h.height)}` : ''; });
    const before = await shape();
    await page.setViewportSize(PROPPED.vp);
    // The in-between grid: the window's new size with the old region (state, not time).
    const mid = await until(async () => { const s = await shape(); return s && s !== before ? s : null; }, 3000);
    await page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), PROPPED.profile);
    await cmd('showPanel', 'preview');
    r = await until(async () => { const x = await read(page, 'pinned'); return x.ok && x.axis === 'x' && x.extent > 600 && at(x, x.page) ? x : null; }) || await read(page, 'pinned');
    const seven = await page.evaluate(() => {
      const sr = window.splitManager.pip.shadowRoot;
      const sc = sr.querySelector('.bar.paged .tg-scroller')?.getBoundingClientRect();
      const t = sr.querySelector('.bar .tg-cell .ptile[data-at="6"]')?.getBoundingClientRect();
      return !!sc && !!t && t.left >= sc.left - 1 && t.right <= sc.right + 1 && t.top >= sc.top - 1 && t.bottom <= sc.bottom + 1;
    });
    check('book → propped in two steps (window, then region): pin 7 stays in view', seven, `page ${r.page}, grids ${before} → ${mid || '(no in-between re-layout)'} → ${await shape()}`);
  } finally { await ctx.close(); }
}

(async () => {
  const have = tmux('list-windows', '-t', 'dev').trim().split('\n').length;
  for (let i = have; i < WANT_WINDOWS; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `dt-${i}`); } catch (e) { /* ignore */ } }
  const browser = await chromium.launch();
  const errors = [];
  for (const [poseName, pose] of Object.entries(POSES)) {
    let ctx;
    try {
      const np = await newPage(browser, pose.vp, pose.profile, errors);
      ctx = np.ctx;
      WINS = await np.page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => w.id));
      for (const S of SURFACES) {
        try { await surface(np.page, np.cdp, poseName, S); } catch (e) { check(`${poseName} ${S.id}: driver`, false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
      }
    } catch (e) { check(`${poseName}: driver`, false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
    await ctx?.close();
  }
  try { await viewQueueCase(browser, errors); } catch (e) { check('item 269 view case: driver', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
  try { await poseCase(browser, errors); } catch (e) { check('pose case: driver', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
  await browser.close();
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();

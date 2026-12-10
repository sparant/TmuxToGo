// Verification driver (item 276): the Pinned page a person turned to survives the app's REAL pose
// change, in Chromium and in WebKit.
//
// What the app sends when the Duo goes from book to propped (wave 16's
// PinnedRegionUITests/testPoseChangeKeepsTheChosenPinnedPage, control log u270d): the control
// helper never rotates while partly folded (item 207), so the pose goes book → closed → turned
// while closed → propped. The page sees, as web view sizes and one-message views (view + profile):
//   1. book half      951×669, Pinned in the region (495,0,371,669): a 2×2 grid, 3 pages;
//   2. closed         466×678, no region: Pinned is the docked pinned bar (ViewSceneCompute
//                     panelFrames: outside a split pose Pinned is the bar);
//   3. closed, turned 678×466, no region, the bar;
//   4. propped, full  669×951, no region (the in-between full/bottomStrip layout), the bar;
//   5. propped half   669×951, Pinned in the region (0,495,585,455).
// The pinned grid is a different TileGridView in the bar than in the region (pip-overlay.js
// _ensureGrid remakes it when its kind changes), so before item 276 the region's grid came back
// on page 1 whatever the person had chosen: item 263's "keep the chosen tile" only held across
// re-grids of ONE view.
//
// Each step is applied in both orders (the web view's size first, or the view first) and waited
// for as state (the grid's kind and box), never by time. CHECKS per browser, per order, per chosen
// page (dot 2: pins 5–8, chosen by pin 5; dot 3: pin 9): after the propped region arrives the
// tile the page was chosen by is on the shown page, inside the grid's box. And a control: the
// direct two-step book → propped (no closed step), both orders.
const pw = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', '/tmp/wt.sock', ...args], { encoding: 'utf8' });

const CONTROLS = ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'];
const BASE = { toolbar: 'recents', hostControls: CONTROLS, hostInput: true, sidebar: 'floating' };
const ins = (top, right, bottom, left) => ({ top, right, bottom, left });
// The app's poses (ConfigurationMatrixUITests bridge fields: win, insetsAll, region, hinge).
const STEPS = {
  book: { vp: { width: 951, height: 669 }, region: true,
    profile: { ...BASE, toolbarPlace: 'panel', insets: ins(0, 84, 44, 0), panelRegion: { x: 495, y: 0, width: 371, height: 669 }, hinge: { x: 455, y: 0, width: 40, height: 669 } } },
  closed: { vp: { width: 466, height: 678 }, region: false, profile: { ...BASE, insets: ins(0, 84, 0, 0) } },
  closedTurned: { vp: { width: 678, height: 466 }, region: false, profile: { ...BASE, insets: ins(0, 0, 0, 84) } },
  proppedFull: { vp: { width: 669, height: 951 }, region: false, profile: { ...BASE, insets: ins(82, 0, 34, 0) } },
  propped: { vp: { width: 669, height: 951 }, region: true,
    profile: { ...BASE, toolbarPlace: 'panel', insets: ins(0, 0, 44, 0), panelRegion: { x: 0, y: 495, width: 585, height: 455 }, hinge: { x: 0, y: 455, width: 669, height: 40 } } },
};
const VIEW_PANELS = ['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'];
// The app's page part: in a split pose Pinned is the region's panel; outside one, the docked bar.
const viewFor = (rev, step) => ({
  rev,
  panels: Object.fromEntries(VIEW_PANELS.map((id) => [id, { shown: id === 'pinned', presentation: step.region ? 'region' : 'docked', collapsed: false, section: null }])),
  recents: step.region ? 'panelTop' : 'pageTop',
  pinnedBar: { shown: true, docked: true },
  feeds: ['pinnedTiles', 'recentsPreviews'],
  profile: step.profile,
});

const WANT_WINDOWS = 12;
let WINS = [];

async function newPage(browser, step, errors) {
  const opts = { httpCredentials: { username: 'wt', password: 'wt' }, viewport: step.vp, deviceScaleFactor: 1, hasTouch: true };
  if (browser.browserType().name() === 'chromium') opts.isMobile = true;
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript((profile) => {
    window.__hostMsgs = [];
    window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
    window.__tmuxToGoHostInit = { v: 1, profile };
  }, step.profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.pip && window.splitManager?.units?.[0]?.layout?.activeWindowId, null, { timeout: 30000 });
  await page.waitForFunction((n) => (window.splitManager.focusedUnit?.layout?.windows?.length || 0) >= n, WANT_WINDOWS, { timeout: 15000 });
  return { ctx, page };
}

async function until(fn, ms = 5000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(40); }
  return v;
}

// The pinned grid as it is now: its kind, box, page, pages, dots, and where each tile is.
const read = (page) => page.evaluate(() => {
  const pip = window.splitManager.pip, v = pip._view;
  if (!v || !v.host?.isConnected) return { ok: false, kind: pip._viewKind || '' };
  const h = v.host.getBoundingClientRect();
  const dots = [...v.host.querySelectorAll('.tg-dot')].map((b) => { const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const pages = v.pages.map((p) => p.items.map((it) => it.id));
  return { ok: true, kind: pip._viewKind, page: v.page, pages, dots, axis: v.axis, w: Math.round(h.width), h: Math.round(h.height),
    scroll: v.axis === 'x' ? v.scroller.scrollLeft : v.scroller.scrollTop, extent: v.pageExtent, grid: v.grid ? `${v.axis} ${v.grid.cols}x${v.grid.rows}` : '' };
});
const settled = (r, k) => r.ok && r.page === k && Math.abs(r.scroll - k * r.extent) <= 2;
// The tile `id` inside the grid's scroller box (on screen in the shown page).
const inView = (page, id) => page.evaluate((id) => {
  const v = window.splitManager.pip._view;
  const sc = v?.scroller.getBoundingClientRect();
  const cell = v?._cells.get(id)?.getBoundingClientRect();
  if (!sc || !cell || !cell.width) return { ok: false, why: 'no cell' };
  const ok = cell.left >= sc.left - 1 && cell.right <= sc.right + 1 && cell.top >= sc.top - 1 && cell.bottom <= sc.bottom + 1;
  return { ok, why: `cell ${Math.round(cell.left)},${Math.round(cell.top)} ${Math.round(cell.width)}x${Math.round(cell.height)} in ${Math.round(sc.left)},${Math.round(sc.top)} ${Math.round(sc.width)}x${Math.round(sc.height)}` };
}, id);

const pinIds = (page, ids) => page.evaluate(([ids]) => {
  const m = window.splitManager, l = m.focusedUnit.layout;
  for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
  for (const id of ids) { const w = l.windows.find((x) => x.id === id); m.pip.addWindow(id, { index: w?.index, name: w?.name, session: l.sessionName }); }
}, [ids]);

// One step of the pose: the web view's size and the app's view (both orders), then the grid
// re-laid for it (state: its kind, and in a region its box the region's size).
async function apply(page, rev, name, sizeFirst) {
  const step = STEPS[name];
  const send = () => page.evaluate((v) => window.tmuxToGoHost.view(v), viewFor(rev, step));
  if (sizeFirst) { await page.setViewportSize(step.vp); await send(); } else { await send(); await page.setViewportSize(step.vp); }
  const want = step.region ? 'grid' : 'bar';
  const r = await until(async () => {
    const x = await read(page);
    if (!x.ok || x.kind !== want) return null;
    // The region's grid at the region's size (not a clipped in-between box: the view applied
    // before the web view's new size).
    const R = step.profile.panelRegion;
    if (step.region && (Math.abs(x.w - R.width) > 40 || x.h > R.height + 2 || x.h < R.height * 0.6)) return null;
    if (!settled(x, x.page)) return null;
    return x;
  });
  return r || await read(page);
}

async function poseCase(browser, bname, errors, { dot, sizeFirst, through }) {
  const order = sizeFirst ? 'size first' : 'view first';
  const L = `${bname} ${through ? 'book → closed → turned → propped' : 'book → propped'} (${order}), dot ${dot + 1}`;
  const { ctx, page } = await newPage(browser, STEPS.book, errors);
  try {
    let rev = 0;
    await page.evaluate((v) => window.tmuxToGoHost.view(v), viewFor(++rev, STEPS.book));
    await pinIds(page, WINS.slice(1, 10));
    let r = await until(async () => { const x = await read(page); return x.ok && x.kind === 'grid' && x.pages.flat().length === 9 && x.dots.length === x.pages.length && x.pages.length > dot ? x : null; }, 8000) || await read(page);
    if (!r.ok || r.pages.length <= dot) { check(`${L}: book half, 9 pins with pages and dots`, false, JSON.stringify(r)); return; }
    await page.touchscreen.tap(Math.round(r.dots[dot].x), Math.round(r.dots[dot].y));
    r = await until(async () => { const x = await read(page); return settled(x, dot) ? x : null; }) || await read(page);
    if (!settled(r, dot)) { check(`${L}: book half, a tap on dot ${dot + 1} turns to it`, false, `page ${r.page}`); return; }
    const chosen = r.pages[dot][0];
    const trail = [`book ${r.grid} p${r.page}`];
    for (const name of through ? ['closed', 'closedTurned', 'proppedFull', 'propped'] : ['propped']) {
      const x = await apply(page, ++rev, name, sizeFirst);
      trail.push(`${name} ${x.kind || '-'} ${x.grid || '-'} p${x.page}`);
    }
    r = await until(async () => { const x = await read(page); return x.ok && x.kind === 'grid' && settled(x, x.page) ? x : null; }) || await read(page);
    const want = r.ok ? r.pages.findIndex((p) => p.includes(chosen)) : -1;
    const seen = await inView(page, chosen);
    check(`${L}: the tile the page was chosen by (pin ${WINS.indexOf(chosen)}) is on the shown page`, r.ok && r.page === want && seen.ok,
      `page ${r.page}, its page ${want}; ${seen.why}; ${trail.join(' → ')}`);
  } finally { await ctx.close(); }
}

(async () => {
  const have = tmux('list-windows', '-t', 'dev').trim().split('\n').length;
  for (let i = have; i < WANT_WINDOWS; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `pk-${i}`); } catch (e) { /* ignore */ } }
  for (const bname of ['chromium', 'webkit']) {
    let browser;
    try { browser = await pw[bname].launch(); } catch (e) { check(`${bname} is available`, false, String(e.message).split('\n')[0]); continue; }
    const errors = [];
    try {
      if (!WINS.length) {
        const np = await newPage(browser, STEPS.book, errors);
        WINS = await np.page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => w.id));
        await np.ctx.close();
      }
      for (const through of [true, false]) {
        for (const sizeFirst of [true, false]) {
          for (const dot of [1, 2]) {
            try { await poseCase(browser, bname, errors, { dot, sizeFirst, through }); } catch (e) { check(`${bname} pose case: driver`, false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
          }
        }
      }
      check(`${bname}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    } finally { await browser.close(); }
  }
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

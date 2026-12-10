// Verification driver: the Pinned panel's paged grid (the shared tile grid,
// resources/js/tile-grid-view.js, with surfaceSettings('pinnedGrid'), on
// components/pip-overlay.js) — wherever the Pinned view owns an area: the full-screen
// grid on the closed phone (host profile panelFull) and a native host's panel region
// (the fold's half). The pages follow the area's long side (item 233 Q1): down on the
// portrait phone and the book half (the dots beside), sideways in landscape and the
// propped half (the dots under); every swipe and dots drag below is along them.
//
// With a fake native host and touch:
//   • closed portrait 382×678 (full screen): 1, 4, 5 and 9 pins — 2×2 per page, the
//     same tile size for every count (empty cells, no stretching), one page per 4 pins
//     with that many dots (none for one page), page 0 shown, every tile of the shown
//     page inside the visible pages box;
//   • closed landscape 678×382: 5 pins, 2×2, two pages;
//   • the book pose's half (a region 464×669 beside the fold, window 951×669): 7 pins,
//     2×3, two pages; the propped half (669×540 under the fold, window 669×1100): 3×2;
//   • a swipe along the pages on a tile moves them freely, no snap (item 252), and selects
//     nothing; the lit dot is the nearest page; a tap on a dot squares its page; a drag
//     along the dots pans and stays where it is let go;
//   • a tap on a tile selects its window (and closes the full-screen grid, sending no
//     stray press or click to what was under it); a hold on a
//     tile previews its window; the tile's "⋯" opens its menu;
//   • rotation (full screen 382×678 → 678×382, and the region book → propped) keeps the
//     pin first on the shown page in view;
//   • the docked bar is unchanged: without panelFull and no region, a shown preview is
//     still the bar along its edge, not paged.
// BREAK=shape serves tile-grid.js with a 1×1 page whatever the area: the shape,
// page and dot checks must then fail.
//
// Run exactly like run.sh does, with DRIVER=verify-pinned-grid.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const BASE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating' };
const FULL = { ...BASE, panelFull: true };
const BOOK = { vp: { width: 951, height: 669 }, profile: { ...BASE, toolbarPlace: 'panel', panelRegion: { x: 487, y: 0, width: 464, height: 669 }, hinge: { x: 467, y: 0, width: 20, height: 669 } } };
const PROPPED = { vp: { width: 669, height: 1100 }, profile: { ...BASE, panelRegion: { x: 0, y: 560, width: 669, height: 540 }, hinge: { x: 0, y: 550, width: 669, height: 10 } } };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p);

async function newPage(browser, vp, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  if (process.env.BREAK === 'shape') {
    await ctx.route('**/js/tile-grid.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('    cols = s.cols;\n', '    cols = 1; s.rows = 1;\n');
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, cdp: await ctx.newCDPSession(page) };
}

async function touch(cdp, pts, stepMs) {
  const [first, ...rest] = pts;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
  for (const p of rest) { await sleep(stepMs); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] }); }
  await sleep(stepMs);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const line = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => ({ x: Math.round(a.x + (b.x - a.x) * i / n), y: Math.round(a.y + (b.y - a.y) * i / n) }));

// The grid as drawn: the pages box, the tiles (index, box, on the shown page or not),
// the dots, the page.
const look = (page) => page.evaluate(() => {
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const pip = window.splitManager.pip;
  const sr = pip.shadowRoot;
  const bar = sr.querySelector('.bar');
  const sc = sr.querySelector('.bar.paged .tg-scroller');
  const box = sc ? R(sc.getBoundingClientRect()) : null;
  const axis = pip._grid?.axis || 'x';
  const tiles = [...sr.querySelectorAll('.bar .tg-cell .ptile')].map((t) => {
    const b = R(t.getBoundingClientRect());
    return { id: t.dataset.window, at: Number(t.dataset.at), ...b, visible: !!box && b.x >= box.x - 1 && b.x + b.width <= box.x + box.width + 1 && b.y >= box.y - 1 && b.y + b.height <= box.y + box.height + 1 };
  }).sort((a, b) => a.at - b.at);
  const dots = [...sr.querySelectorAll('.bar.paged .tg-dot')].map((d) => { const r = d.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), on: d.classList.contains('tg-on') }; });
  const strip = sr.querySelector('.bar.paged .tg-dots')?.getBoundingClientRect();
  return {
    paged: bar.classList.contains('paged'), edge: bar.getAttribute('edge'), on: bar.classList.contains('on'),
    box, tiles, dots, strip: strip ? R(strip) : null, page: pip.page, pages: pip.pages,
    grid: pip._grid ? { cols: pip._grid.cols, rows: pip._grid.rows, tileW: pip._grid.tileW, tileH: pip._grid.tileH } : null,
    // The scroll along the pages' axis, and a page's extent along it.
    axis, scrollLeft: sc ? Math.round(axis === 'x' ? sc.scrollLeft : sc.scrollTop) : null,
    pageW: pip._grid ? (axis === 'x' ? pip._grid.pageW : pip._grid.pageH) : 0,
    win: window.splitManager.focusedUnit.layout?.activeWindowId || '', fullOpen: pip.fullOpen,
  };
});
async function lookUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let l = null;
  while (Date.now() - t0 < ms) { l = await look(page); if (pred(l)) return l; await sleep(120); }
  return l;
}
// Columns and rows used on the shown page, from the tiles' distinct x and y.
const shapeOf = (tiles) => ({ cols: new Set(tiles.map((t) => t.x)).size, rows: new Set(tiles.map((t) => t.y)).size });

let WINS = [];
async function ensureWindows(page) {
  const have = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.length);
  for (let i = have; i < 10; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `pin-${i}`); } catch (e) { /* ignore */ } }
  await sleep(2500);
  WINS = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => w.id));
}
const pinN = (page, n) => page.evaluate(([ids]) => {
  const m = window.splitManager, l = m.focusedUnit.layout;
  for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
  for (const id of ids) { const w = l.windows.find((x) => x.id === id); m.pip.addWindow(id, { index: w?.index, name: w?.name, session: l.sessionName }); }
}, [WINS.slice(1, 1 + n)]);

async function closedCase(browser, errors) {
  const { ctx, page, cdp } = await newPage(browser, { width: 382, height: 678 }, FULL, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await ensureWindows(page);
  check('the session has at least ten windows', WINS.length >= 10, JSON.stringify(WINS));
  const sizes = [];
  for (const n of [1, 4, 5, 9]) {
    await pinN(page, n);
    await sleep(400);
    await cmd(page, 'setPreviewShown', true);
    const l = await lookUntil(page, (x) => x.paged && x.tiles.length === n, 3000);
    const vis = l.tiles.filter((t) => t.visible);
    const pages = Math.ceil(n / 4);
    const t0 = l.tiles[0];
    sizes.push(t0 ? [t0.width, t0.height] : null);
    check(`closed portrait, ${n} pin${n > 1 ? 's' : ''}: 2×2 pages (${pages}), ${pages > 1 ? pages + ' dots' : 'no dots'}, page 1 shown, its tiles inside the pages box`,
      l.paged && l.edge === 'full' && l.grid?.cols === 2 && l.grid?.rows === 2 && l.pages === pages && l.dots.length === (pages > 1 ? pages : 0)
      && l.page === 0 && vis.length === Math.min(4, n) && (pages === 1 || l.dots[0].on) && shapeOf(vis).cols <= 2 && shapeOf(vis).rows <= 2,
      JSON.stringify({ grid: l.grid, pages: l.pages, dots: l.dots.length, page: l.page, vis: vis.map((t) => [t.at, t.x, t.y, t.width, t.height]) }));
    if (n === 5) await page.screenshot({ path: '/src/screenshots/verify/pinned-grid-closed-5.png' });
    await cmd(page, 'setPreviewShown', false);
    await sleep(200);
  }
  const same = sizes.every((s) => s && s[0] === sizes[0][0] && s[1] === sizes[0][1]);
  check('closed portrait: the tile size is the same for 1, 4, 5 and 9 pins (fixed; empty cells, no stretching)', same && sizes[0][0] < 200, JSON.stringify(sizes));

  // 9 pins: swipe, dots, select, preview, menu.
  await pinN(page, 9);
  await sleep(300);
  await cmd(page, 'setPreviewShown', true);
  let l = await lookUntil(page, (x) => x.tiles.length === 9, 3000);
  const t3 = l.tiles.find((t) => t.at === 3);
  const from = l.win;
  const c3 = { x: t3.x + t3.width / 2, y: t3.y + t3.height / 2 };
  check('closed portrait: the pages go down (the long side), the dots beside them', l.axis === 'y' && !!l.strip && l.strip.height > l.strip.width, JSON.stringify({ axis: l.axis, strip: l.strip }));
  await touch(cdp, line(c3, l.axis === 'x' ? { x: c3.x - 220, y: c3.y } : { x: c3.x, y: c3.y - 220 }, 8), 20);
  await sleep(1200);
  l = await look(page);
  const near = Math.min(l.dots.length - 1, Math.round(l.scrollLeft / l.pageW));
  check('a swipe along the pages on a tile moves them (free, item 252), the nearest page\'s dot lit, nothing selected, the grid still open',
    l.scrollLeft > 20 && l.page === near && l.dots[near]?.on && l.win === from && l.fullOpen,
    JSON.stringify({ page: l.page, sl: l.scrollLeft, w: l.pageW, dots: l.dots.map((d) => d.on), win: l.win, from }));
  await touch(cdp, [{ x: l.dots[1].x, y: l.dots[1].y }], 40);
  l = await lookUntil(page, (x) => x.page === 1 && Math.abs(x.scrollLeft - x.pageW) <= 2, 3000);
  check('a tap on the second dot squares page 2', l.page === 1 && Math.abs(l.scrollLeft - l.pageW) <= 2 && l.dots[1]?.on,
    JSON.stringify({ page: l.page, sl: l.scrollLeft, w: l.pageW }));
  const p2 = l.tiles.filter((t) => t.visible).map((t) => t.at);
  check('…page 2 shows pins 5–8', JSON.stringify(p2) === JSON.stringify([4, 5, 6, 7]), JSON.stringify(p2));
  await touch(cdp, [{ x: l.dots[2].x, y: l.dots[2].y }], 40);
  l = await lookUntil(page, (x) => x.page === 2 && Math.abs(x.scrollLeft - 2 * x.pageW) <= 2, 3000);
  check('a tap on the third dot jumps to page 3 (pin 9 alone, at the first cell)', l.page === 2 && l.tiles.filter((t) => t.visible).map((t) => t.at).join() === '8', JSON.stringify({ page: l.page, vis: l.tiles.filter((t) => t.visible).map((t) => t.at) }));
  {
    const s = l.strip;
    // The finger going toward the last dot brings earlier pages in (along the strip).
    const tall = s.height > s.width;
    await touch(cdp, tall
      ? line({ x: s.x + s.width / 2, y: s.y + s.height * 0.1 }, { x: s.x + s.width / 2, y: s.y + s.height * 0.8 }, 16)
      : line({ x: s.x + s.width * 0.1, y: s.y + s.height / 2 }, { x: s.x + s.width * 0.8, y: s.y + s.height / 2 }, 16), 25);
    await sleep(800);
    l = await look(page);
    const nd = Math.round(l.scrollLeft / l.pageW);
    check('a drag along the dots pans back and stays where it is let go (free, item 252), the nearest page\'s dot lit', l.scrollLeft < 2 * l.pageW - 2 && l.page === nd && l.dots[nd]?.on,
      JSON.stringify({ page: l.page, sl: l.scrollLeft, dots: l.dots.map((d) => d.on) }));
  }
  await sleep(500);
  await touch(cdp, [{ x: l.dots[0].x, y: l.dots[0].y }], 40);
  l = await lookUntil(page, (x) => x.page === 0 && x.scrollLeft <= 1, 3000);
  check('a tap on the first dot jumps back to page 1', l.page === 0 && l.scrollLeft <= 1, JSON.stringify({ page: l.page, sl: l.scrollLeft }));
  // Hold on a tile: its window is previewed.
  const t1 = l.tiles.find((t) => t.at === 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: t1.x + 30, y: t1.y + 30 }] });
  const pv = await (async () => { for (let i = 0; i < 20; i++) { await sleep(100); const w = await page.evaluate(() => window.splitManager.hover?.windowId || ''); if (w) return w; } return ''; })();
  await sleep(700);   // held past the scrub's hold time: a look, not a tap
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(1500);   // past the lift's click swallow (700 ms)
  check('a hold on a tile previews its window; lifting ends the look', pv === t1.id && (await page.evaluate(() => window.splitManager.hover?.windowId || '')) === '' && (await look(page)).fullOpen, JSON.stringify({ pv, want: t1.id }));
  // The tile's "⋯".
  const more = await page.evaluate((id) => {
    const b = window.splitManager.pip.shadowRoot.querySelector(`.ptile[data-window="${id}"] .plabel .ttg-more`);
    const r = b?.getBoundingClientRect();
    return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  }, t1.id);
  if (more) await touch(cdp, [more], 40);
  await sleep(400);
  // The item menu is drawn in its own layer on the page (item-menu.js).
  const menu = await page.evaluate(() => [...(document.querySelector('[data-ttg-imenu].show')?.shadowRoot?.querySelectorAll('.item .label') || [])].map((b) => b.textContent));
  check('the tile\'s "⋯" opens its menu (Unpin), the grid stays open', !!more && menu.some((t) => /Unpin/.test(t)) && (await look(page)).fullOpen, JSON.stringify({ more, menu }));
  await page.keyboard.press('Escape');
  await sleep(300);
  if (!(await look(page)).fullOpen) { await cmd(page, 'setPreviewShown', true); await sleep(500); }
  // Rotation keeps the shown page's first pin in view: page 3 (pin 9) → landscape.
  l = await look(page);
  await touch(cdp, [{ x: l.dots[2].x, y: l.dots[2].y }], 40);
  await lookUntil(page, (x) => x.page === 2, 3000);
  await page.setViewportSize({ width: 678, height: 382 });
  await setProfile(page, FULL);
  l = await lookUntil(page, (x) => x.box?.width === 678 && Math.abs(x.scrollLeft - x.page * x.pageW) <= 2, 3000);
  const nine = l.tiles.find((t) => t.at === 8);
  check('closed landscape: still 2×2, rotated on page 3 with pin 9 in view', l.grid?.cols === 2 && l.grid?.rows === 2 && l.page === 2 && !!nine?.visible,
    JSON.stringify({ grid: l.grid, page: l.page, nine }));
  await page.screenshot({ path: '/src/screenshots/verify/pinned-grid-closed-landscape.png' });
  // 5 pins in landscape: two pages.
  await cmd(page, 'setPreviewShown', false);
  await pinN(page, 5);
  await sleep(300);
  await cmd(page, 'setPreviewShown', true);
  l = await lookUntil(page, (x) => x.tiles.length === 5, 3000);
  check('closed landscape, 5 pins: 2×2, two pages, two dots', l.grid?.cols === 2 && l.grid?.rows === 2 && l.pages === 2 && l.dots.length === 2, JSON.stringify({ grid: l.grid, pages: l.pages }));
  // A tap selects and closes — and sends no stray press or click to what was under the
  // grid (the tile is gone by the touchend; preview-dismiss.js cancelTapTail).
  await page.evaluate(() => {
    window.__stray = [];
    const pip = window.splitManager.pip;
    const rec = (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      if (!path.includes(pip)) window.__stray.push(`${e.type}:${e.target?.tagName || ''}.${String(e.target?.className || '').split(' ')[0]}`);
    };
    for (const t of ['mousedown', 'mouseup', 'click']) document.addEventListener(t, rec, true);
  });
  const tt = l.tiles.find((t) => t.visible && t.id !== l.win);
  await touch(cdp, [{ x: tt.x + tt.width / 2, y: tt.y + tt.height / 3 }], 40);
  l = await lookUntil(page, (x) => !x.fullOpen, 3000);
  await sleep(700);
  check('a tap on a tile selects its window and closes the full-screen grid', !l.fullOpen && (await look(page)).win === tt.id, JSON.stringify({ open: l.fullOpen, win: (await look(page)).win, want: tt.id }));
  const stray = await page.evaluate(() => window.__stray);
  check('…and no press or click reached what was under the grid', stray.length === 0, JSON.stringify(stray));
  await page.evaluate(() => { for (const id of [...window.splitManager.pip.allWindowIds()]) window.splitManager.pip.removeWindow(id); });
  await page.evaluate((id) => window.splitManager.goToWindow(id), WINS[0]);
  await sleep(400);
  await ctx.close();
}

async function regionCase(browser, errors) {
  const { ctx, page, cdp } = await newPage(browser, BOOK.vp, BOOK.profile, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await ensureWindows(page);
  await pinN(page, 7);
  await sleep(300);
  check('book half: showPanel(preview) answers true', (await cmd(page, 'showPanel', 'preview')) === true);
  let l = await lookUntil(page, (x) => x.paged && x.tiles.length === 7, 3000);
  const vis = l.tiles.filter((t) => t.visible);
  check('book half, 7 pins: 2×3 pages (2), two dots, page 1 with six tiles in two columns and three rows',
    l.edge === 'region' && l.grid?.cols === 2 && l.grid?.rows === 3 && l.pages === 2 && l.dots.length === 2 && vis.length === 6
    && shapeOf(vis).cols === 2 && shapeOf(vis).rows === 3,
    JSON.stringify({ grid: l.grid, pages: l.pages, dots: l.dots.length, vis: vis.map((t) => [t.at, t.x, t.y, t.width, t.height]) }));
  await page.screenshot({ path: '/src/screenshots/verify/pinned-grid-book-7.png' });
  const bookTile = [l.tiles[0].width, l.tiles[0].height];
  await pinN(page, 2);
  l = await lookUntil(page, (x) => x.tiles.length === 2, 3000);
  check('book half, 2 pins: the same tile size as with 7, one page, no dots', l.tiles[0].width === bookTile[0] && l.tiles[0].height === bookTile[1] && l.pages === 1 && l.dots.length === 0,
    JSON.stringify({ two: [l.tiles[0].width, l.tiles[0].height], seven: bookTile }));
  // 9 pins, page 2 (pins 7–9), then the propped pose: 3×2, still on the page with pin 7.
  await pinN(page, 9);
  l = await lookUntil(page, (x) => x.tiles.length === 9, 3000);
  // The tap at once after the re-pin, and its result checked before the pose change (item 263:
  // a lost or undone tap showed up only one step later, as "kept pin 7 in view").
  await touch(cdp, [{ x: l.dots[1].x, y: l.dots[1].y }], 40);
  l = await lookUntil(page, (x) => x.page === 1 && Math.abs(x.scrollLeft - x.pageW) <= 2, 3000);
  check('book half, 9 pins: a tap on dot 2 right after pinning turns to page 2 (pins 7–9)', l.page === 1 && Math.abs(l.scrollLeft - l.pageW) <= 2,
    JSON.stringify({ page: l.page, scroll: l.scrollLeft, pageW: l.pageW }));
  await page.setViewportSize(PROPPED.vp);
  await setProfile(page, PROPPED.profile);
  await cmd(page, 'showPanel', 'preview');
  l = await lookUntil(page, (x) => x.box?.width >= 660 && Math.abs(x.scrollLeft - x.page * x.pageW) <= 2, 3000);
  const seven = l.tiles.find((t) => t.at === 6);
  check('propped half: 3×2, and the pose change kept pin 7 in view', l.grid?.cols === 3 && l.grid?.rows === 2 && !!seven?.visible,
    JSON.stringify({ grid: l.grid, page: l.page, seven }));
  await page.screenshot({ path: '/src/screenshots/verify/pinned-grid-propped-9.png' });
  // A tap on a tile selects its window and the region stays.
  const tt = l.tiles.find((t) => t.visible && t.id !== l.win);
  await touch(cdp, [{ x: tt.x + tt.width / 2, y: tt.y + tt.height / 3 }], 40);
  await sleep(800);
  l = await look(page);
  check('in the region a tap on a tile selects its window; the panel stays', l.win === tt.id && l.paged && l.on, JSON.stringify({ win: l.win, want: tt.id }));
  // The docked bar is unchanged: no region, no panelFull.
  await setProfile(page, BASE);
  await page.setViewportSize({ width: 1200, height: 800 });
  await cmd(page, 'setPreviewShown', true);
  l = await lookUntil(page, (x) => x.on && !x.paged, 3000);
  check('the docked bar is unchanged (no region, no panelFull): not paged, along its edge', l.on && !l.paged && ['top', 'bottom', 'left', 'right'].includes(l.edge), JSON.stringify({ edge: l.edge, paged: l.paged }));
  await page.evaluate(() => { for (const id of [...window.splitManager.pip.allWindowIds()]) window.splitManager.pip.removeWindow(id); });
  await page.evaluate((id) => window.splitManager.goToWindow(id), WINS[0]);
  await sleep(400);
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  await closedCase(browser, errors);
  await regionCase(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  for (let i = 0; i < 10; i++) { try { tmux("kill-window", "-t", `dev:pin-${i}`); } catch (e) { /* gone */ } }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });

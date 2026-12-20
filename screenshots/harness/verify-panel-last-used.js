// Verification driver: the "Last used" panel (showPanel('lastUsed');
// components/last-used-panel.js, last-used.js, panel-host.js), driven through the host
// bridge the way the iPhone app drives it, at touch, in both region shapes:
//
//   • book    720×1100, region in the bottom half (wide: the pages go sideways);
//   • laptop 1100×720, region in the right half (tall: the pages go down, the dots beside).
// The paging is the shared tile grid's (tile-grid-view.js): every scroll, flick and dots
// drag below is along the region's long side.
//
// The tmux server gets 12 more windows (session `more`, never visited) so there are 21
// windows and four pages; then nine windows are visited in a known order. Checks:
//   • hello lists panelLastUsed; before it is shown nothing of it is on the page;
//   • showPanel('lastUsed') answers true, state.panel says 'lastUsed', inputTarget stays
//     'terminal' and the keyboard stays in the terminal; the panel fills the region;
//   • the tiles are the ⌃⌥L walk's order (the visits newest first, the current window
//     first and marked current, the never-visited after in session/index order), equal
//     to SplitManager.mruWalkOrder()'s windows; six on the first page in the grid
//     tileGrid() picked (wide: more columns than rows; tall: more rows than columns),
//     inside the region, none of page 2 on screen; each tile paints a live capture and
//     its label and dot; nothing scrolls vertically;
//   • only the page and its neighbours have tiles (12 on page 1, 18 on page 2);
//   • a held slow slide on a tile is the preview's scrub (the window under the finger is
//     previewed; lifting ends it, selects nothing, turns no page); a fast swipe on a
//     tile moves the pages freely (item 252) and a dot squares its page; a drag along the dots strip pans the pages (below); a
//     page dot goes to its page;
//   • with toolbarPlace 'panel' the panel sits under the toolbar row in the region;
//   • a tap on a tile selects that window in the terminal; the panel stays, the tapped
//     window is first in the order at once (no hold);
//   • showing the panel writes nothing to @ttg_state (the blob before and after);
//   • showPanel('expose') replaces it (its element leaves the page); without a region
//     showPanel('lastUsed') answers false.
//   • CAPTURES (item 181): opening a capture view (the scrollback reader) puts it first
//     in the order, as the current tile, at its place in the ⌃⌥L walk; its tile is marked
//     as a capture (.capture, the ≣ index, a "capture" tag), painted from the reader's
//     copy and named "Capture of <session>:<index> <name> · <time>"; a window tapped
//     after it ranks above it (the capture second); a tap on the capture's tile reopens
//     that capture view in the focused view (first again); deleted, it leaves the list,
//     and selecting its stale id does nothing.
//
// The dots strip (since the drag-pan): a tap on a dot jumps to its page; a press-and-
// drag along the strip, started in its hit area above the visible dots (36 px; in a short
// region the compact strip, item 260: 14 px, each dot's target reaching 16 px into the
// pages, so a dot still takes touches over 30 px), pans
// through every page in turn (the lit dot following, the pages between page boundaries
// while dragging), rests on the last page on release and selects nothing.
// BREAK=dotsdrag serves the panel with the drag's moves ignored: those checks must fail.
//
// BREAK=show serves panel-host.js with the panel never shown; BREAK=order serves
// last-used.js with the walk reversed; BREAK=tap serves the panel with taps ignored;
// BREAK=captures serves last-used.js with capture stops dropped (the capture checks fail).
// Each must fail checks. Run exactly like run.sh does, with
// DRIVER=verify-panel-last-used.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const { stateOption } = require('./state-option.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const OUT = '/src/screenshots/verify';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Past the panel's reorder hold after a touch (last-used.js HOLD_MS, 2500).
const HOLD_GUARD = 2700;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const POSES = {
  book: {
    vp: { width: 720, height: 1100 },
    panelRegion: { x: 0, y: 560, width: 720, height: 540 },
    hinge: { x: 0, y: 550, width: 720, height: 10 },
    wide: true,
  },
  laptop: {
    vp: { width: 1100, height: 720 },
    panelRegion: { x: 560, y: 0, width: 540, height: 720 },
    hinge: { x: 550, y: 0, width: 10, height: 720 },
    wide: false,
  },
};
const profileOf = (pose, extra = {}) => ({
  toolbar: 'full', hostControls: [], insets: Z, panelRegion: pose.panelRegion, hinge: pose.hinge, ...extra,
});

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state' || all[i].m.type === 'hello') return all[i].m.state;
  return null;
};
async function stateUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await lastState(page);
    if (s && pred(s)) return s;
    await sleep(100);
  }
  return s;
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p);
const blob = () => { try { return tmux('show-options', '-gqv', stateOption({ hosted: true })).trim(); } catch (e) { return ''; } };

// What the panel shows.
const look = (page) => page.evaluate(() => {
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const m = window.splitManager;
  const el = m.lastUsedPanel;
  const ae = document.activeElement;
  const base = {
    win: m.focusedUnit.layout?.activeWindowId || '',
    item: m.focusedItem()?.id || '',
    caps: m.captures.map((r) => `cap:${r.id}`),
    termHasKeys: !!ae && ae.classList.contains('xterm-helper-textarea'),
    walk: m.mruWalkOrder().order.filter((e) => !String(e.id).includes(':')).map((e) => e.id),
  };
  if (!el || !el.isConnected) return { ...base, on: false, tiles: [], order: [], grid: null, bar: null };
  const sr = el.shadowRoot;
  const bar = sr.querySelector('.bar');
  // The shared tile grid (tile-grid-view.js): pages along the region's long side.
  const sc = sr.querySelector('.tg-scroller');
  const scr = sc.getBoundingClientRect();
  const axis = el._grid?.axis || 'x';
  const tiles = [...sr.querySelectorAll('.ptile')].map((t) => {
    const r = t.getBoundingClientRect();
    return {
      id: t.dataset.window, at: Number(t.dataset.at), ...R(r),
      visible: r.left >= scr.left - 1 && r.right <= scr.right + 1 && r.top >= scr.top - 1 && r.bottom <= scr.bottom + 1,
      current: t.classList.contains('current'),
      name: t.querySelector('.plabel .name')?.textContent || '',
      dot: !!t.querySelector('.plabel .pwork'),
      ink: (t.querySelector('.xterm-rows')?.textContent || '').trim().length,
      capture: t.classList.contains('capture'),
      idx: t.querySelector('.plabel .idx')?.textContent || '',
      tag: t.querySelector('.cap-tag')?.textContent || '',
    };
  }).sort((a, b) => a.at - b.at);
  return {
    ...base, on: true,
    bar: R(bar.getBoundingClientRect()),
    order: el.order, page: el.page, pages: el.pages,
    grid: el._grid ? { cols: el._grid.cols, rows: el._grid.rows } : null,
    tiles, axis,
    // Scrolling across the flow (none), and the scroll and page extent along it.
    vScroll: axis === 'x' ? sc.scrollHeight > sc.clientHeight + 1 : sc.scrollWidth > sc.clientWidth + 1,
    scrollLeft: Math.round(axis === 'x' ? sc.scrollLeft : sc.scrollTop), pageW: axis === 'x' ? el._grid?.pageW : el._grid?.pageH,
    dots: sr.querySelectorAll('.tg-dot').length,
  };
});
async function lookUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let l = null;
  while (Date.now() - t0 < ms) {
    l = await look(page);
    if (pred(l)) return l;
    await sleep(150);
  }
  return l;
}
const inside = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;

async function touch(cdp, pts, stepMs) {
  const [first, ...rest] = pts;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
  for (const p of rest) { await sleep(stepMs); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] }); }
  await sleep(stepMs);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const line = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => ({ x: Math.round(a.x + (b.x - a.x) * i / n), y: Math.round(a.y + (b.y - a.y) * i / n) }));
const centre = (t) => ({ x: t.x + Math.round(t.width / 2), y: t.y + Math.round(t.height / 3) });

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  const swap = async (glob, from, to) => ctx.route(glob, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(from, to);
    await route.fulfill({ response: res, body });
  });
  if (process.env.BREAK === 'show') await swap('**/js/panel-host.js', "manager?.ensureLastUsedPanel?.()?.show();", 'void 0;');
  if (process.env.BREAK === 'order') await swap('**/js/last-used.js', '      out.push({ id: e.id, session: typeof', '      out.unshift({ id: e.id, session: typeof');
  if (process.env.BREAK === 'captures') await swap('**/js/last-used.js', "      out.push({ id: e.id, session: '', kind: 'capture' });", '');
  if (process.env.BREAK === 'dotsdrag') await swap('**/js/tile-grid-view.js', '  _dotsMove(e) {', '  _dotsMove(e) { return;');
  if (process.env.BREAK === 'tap') await swap('**/js/components/last-used-panel.js', '  _activate(id) {\n    if (!id) return;', '  _activate(id) {\n    return;');
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

async function run(browser, label, pose, visit, errors) {
  const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  const { ctx, page } = await newPage(browser, opts, profileOf(pose), errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const cdp = await ctx.newCDPSession(page);
  const region = pose.panelRegion;

  // Visit nine windows in a known order (each a real switch, so each is an access).
  const placements = await page.evaluate(() => window.splitManager._placements.map((p) => ({ id: p.id, session: p.session, index: p.index, name: p.name })));
  const byName = (n) => placements.find((p) => p.name === n);
  for (const n of visit) {
    const p = byName(n);
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [p.id, p.session]);
    await sleep(1300);
  }
  const visited = new Set(visit.map((n) => byName(n).id));
  const tail = placements.filter((p) => !visited.has(p.id))
    .sort((a, b) => a.session.localeCompare(b.session) || a.index - b.index).map((p) => p.id);
  const expected = [...visit].reverse().map((n) => byName(n).id).concat(tail);
  const nameOf = (id) => placements.find((p) => p.id === id)?.name;
  await page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());

  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello lists panelLastUsed`, !!hello?.features?.includes('panelLastUsed'), JSON.stringify(hello?.features));
  let l = await look(page);
  check(`${label}: before it is shown nothing of it is on the page`, !l.on);

  // Show it; the blob must not move.
  await sleep(1500);
  const before = blob();
  check(`${label}: showPanel('lastUsed') answers true`, (await cmd(page, 'showPanel', 'lastUsed')) === true);
  let st = await stateUntil(page, (s) => s.panel === 'lastUsed');
  check(`${label}: state.panel is 'lastUsed', inputTarget 'terminal'`, st?.panel === 'lastUsed' && st?.inputTarget === 'terminal', JSON.stringify(st));
  l = await lookUntil(page, (x) => x.on && x.tiles.length >= 6 && x.tiles.slice(0, 6).every((t) => t.ink > 0), 6000);
  check(`${label}: the panel fills the region`, l.on && inside(l.bar, region) && Math.abs(l.bar.width - region.width) <= 1 && Math.abs(l.bar.height - region.height) <= 1, JSON.stringify(l.bar));
  check(`${label}: the keyboard stays in the terminal`, l.termHasKeys);
  check(`${label}: order = the visits newest first, then the never-visited`, JSON.stringify(l.order) === JSON.stringify(expected),
    `got ${l.order?.map(nameOf).join(',')} want ${expected.map(nameOf).join(',')}`);
  check(`${label}: order = the ⌃⌥L walk's windows`, JSON.stringify(l.order) === JSON.stringify(l.walk), `walk ${l.walk.map(nameOf).join(',')}`);
  check(`${label}: the current window is the first tile, marked current`, l.tiles[0]?.id === l.win && l.tiles[0]?.current, JSON.stringify(l.tiles[0]));
  const first = l.tiles.filter((t) => t.visible);
  check(`${label}: six tiles on the first page, in walk order`, first.length === 6 && first.every((t, i) => t.at === i && t.id === expected[i]),
    first.map((t) => `${t.at}:${nameOf(t.id)}`).join(','));
  // The page grid is tileGrid()'s pick for one page of six in the region (less the
  // dots band — under x pages, beside y pages — and the padding), computed here from the
  // page's own module.
  check(`${label}: the pages follow the region's long side`, l.axis === (region.width > region.height ? 'x' : 'y'), `${l.axis} for ${region.width}×${region.height}`);
  const want = await page.evaluate(async ([w, h, ax]) => {
    const { tileGrid } = await import(TTG_ASSETS + 'js/panel-region.js');
    // The band: 36, or the compact strip where the region is short (item 260).
    const { shortBox } = await import(TTG_ASSETS + 'js/short-box.js');
    const { DOTS_BAND, DOTS_COMPACT_BAND } = await import(TTG_ASSETS + 'js/tile-grid.js');
    const band = shortBox({ width: w, height: h }) ? DOTS_COMPACT_BAND : DOTS_BAND;
    const g = ax === 'x' ? tileGrid(6, w - 16, h - band - 16, { gap: 8 }) : tileGrid(6, w - band - 16, h - 16, { gap: 8 });
    return { cols: g.cols, rows: g.rows, band };
  }, [region.width, region.height, l.axis]);
  check(`${label}: the page is tileGrid's grid for the region`, !!l.grid && l.grid.cols === want.cols && l.grid.rows === want.rows
    && l.grid.cols * l.grid.rows >= 6, `${JSON.stringify(l.grid)} want ${JSON.stringify(want)}`);
  check(`${label}: tiles inside the region, row-major`, first.length === 6 && first.every((t) => inside(t, region))
    && first[1].x > first[0].x && first[l.grid?.cols]?.y > first[0].y, JSON.stringify(first.slice(0, 3)));
  check(`${label}: each tile paints a live capture, its name and its dot`, first.every((t) => t.ink > 0 && t.name && t.name !== '…' && t.dot),
    JSON.stringify(first.map((t) => [t.name, t.ink, t.dot])));
  check(`${label}: no scrolling across the flow; four pages, four dots`, !l.vScroll && l.pages === 4 && l.dots === 4, JSON.stringify({ v: l.vScroll, pages: l.pages, dots: l.dots }));
  check(`${label}: only the page and its neighbour have tiles (12)`, l.tiles.length === 12, `${l.tiles.length}`);
  await page.screenshot({ path: `${OUT}/panel-last-used-${label}.png` });
  await sleep(1200);
  const after = blob();
  check(`${label}: showing the panel wrote nothing to the state option`, before === after, `${before.length} → ${after.length} bytes`);

  // A held, slow slide on a tile is the preview's scrub (tile-scrub.js): the window
  // under the finger is previewed in the terminal; lifting ends the look, selects
  // nothing, and turns no page.
  const t3 = first[3] || { x: region.x + 40, y: region.y + 40, width: 100, height: 60 };
  const t2 = first[2] || t3;
  const previewing = () => page.evaluate(() => window.splitManager.hover._active?.windowId || '');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [centre(t3)] });
  let pv3 = '';
  for (let i = 0; i < 20 && pv3 !== t3.id; i++) { await sleep(100); pv3 = await previewing(); }
  for (const p of line(centre(t3), centre(t2), 16).slice(1)) {
    await sleep(70);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] });
  }
  let pv2 = '';
  for (let i = 0; i < 20 && pv2 !== t2.id; i++) { await sleep(100); pv2 = await previewing(); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(900);
  check(`${label}: holding a tile previews its window in the terminal (scrub)`, pv3 === t3.id, `previewing ${nameOf(pv3)} want ${nameOf(t3.id)}`);
  check(`${label}: …sliding on previews the window under the finger`, pv2 === t2.id, `previewing ${nameOf(pv2)} want ${nameOf(t2.id)}`);
  l = await look(page);
  const pvAfter = await previewing();
  check(`${label}: …lifting ends the look: nothing selected, no page turned`, l.page === 0 && l.scrollLeft === 0 && l.win === expected[0] && !pvAfter,
    JSON.stringify({ page: l.page, sl: l.scrollLeft, win: nameOf(l.win), pv: pvAfter }));

  // A fast swipe on a tile (along the flow) moves the pages freely (item 252: no flick, no snap);
  // the second dot then squares page 2.
  await touch(cdp, line(centre(t3), l.axis === 'x' ? { x: centre(t3).x - 160, y: centre(t3).y } : { x: centre(t3).x, y: centre(t3).y - 160 }, 4), 25);
  await sleep(1200);
  l = await look(page);
  check(`${label}: a swipe on a tile moves the pages (free)`, l.scrollLeft > 20, JSON.stringify({ page: l.page, sl: l.scrollLeft, w: l.pageW }));
  const d1 = await page.evaluate(() => { const r = window.splitManager.lastUsedPanel.shadowRoot.querySelectorAll('.tg-dot')[1]?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; });
  if (d1) await touch(cdp, [d1], 40);
  l = await lookUntil(page, (x) => x.page === 1 && Math.abs(x.scrollLeft - x.pageW) <= 2, 3000);
  const second = l.tiles.filter((t) => t.visible);
  check(`${label}: the second dot shows the next page`, l.page === 1 && Math.abs(l.scrollLeft - l.pageW) <= 2
    && second.length === 6 && second.every((t, i) => t.at === 6 + i && t.id === expected[6 + i]),
  JSON.stringify({ page: l.page, sl: l.scrollLeft, w: l.pageW, ats: second.map((t) => t.at) }));
  check(`${label}: …and did not select anything`, l.win === expected[0], `${nameOf(l.win)}`);
  l = await lookUntil(page, (x) => x.tiles.length === 18, 2000);
  check(`${label}: page 2 has its neighbours on both sides (18 tiles)`, l.tiles.length === 18, `${l.tiles.length}`);

  // The dots strip: a tap on a dot jumps to its page; a press-and-drag pans the pages
  // continuously, the lit dot following, and snaps on release.
  const dotAt = (i) => page.evaluate((i) => {
    const d = window.splitManager.lastUsedPanel?.shadowRoot?.querySelectorAll('.tg-dot')[i];
    if (!d) return { x: 5, y: 5 };
    const r = d.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, i);
  const litDot = () => page.evaluate(() => [...(window.splitManager.lastUsedPanel?.shadowRoot?.querySelectorAll('.tg-dot') || [])].findIndex((d) => d.classList.contains('tg-on')));
  await touch(cdp, [await dotAt(0)], 40);
  l = await lookUntil(page, (x) => x.page === 0 && x.scrollLeft <= 1, 3000);
  check(`${label}: a tap on the first dot jumps to the first page`, l.page === 0 && l.scrollLeft <= 1, JSON.stringify({ page: l.page, sl: l.scrollLeft }));
  const strip = await page.evaluate((ax) => {
    const dots = window.splitManager.lastUsedPanel?.shadowRoot?.querySelector('.tg-dots');
    const r = dots.getBoundingClientRect();
    // 3 px in from the strip's edge by the pages: off the visible dots, inside its hit band;
    // near its far end along the strip.
    const x = ax === 'x' ? Math.round(r.left + r.width * 0.9) : Math.round(r.left + 3);
    const y = ax === 'x' ? Math.round(r.top + 3) : Math.round(r.top + r.height * 0.9);
    const hit = window.splitManager.lastUsedPanel.shadowRoot.elementFromPoint(x, y);
    // The first dot's target: from its far edge in the strip to where touches stop going to it.
    const sr = window.splitManager.lastUsedPanel.shadowRoot;
    const d0 = sr.querySelector('.tg-dot').getBoundingClientRect();
    let reach = 0;
    for (let k = 0; k < 60; k++) {
      const px = ax === 'x' ? Math.round(d0.left + d0.width / 2) : Math.round(d0.right - 1 - k);
      const py = ax === 'x' ? Math.round(d0.bottom - 1 - k) : Math.round(d0.top + d0.height / 2);
      if (!sr.elementFromPoint(px, py)?.closest?.('.tg-dot')) break;
      reach = k + 1;
    }
    return { x, y, h: Math.round(r.height), w: Math.round(r.width), reach, hit: hit ? `${hit.tagName}.${hit.className}` : null };
  }, l.axis);
  const thick = l.axis === 'x' ? strip.h : strip.w;
  check(`${label}: the dots strip is ${want.band} px (${want.band < 36 ? 'compact: a short region' : 'roomy'}) and takes touches`, Math.abs(thick - want.band) <= 1 && /dots/.test(strip.hit || ''), JSON.stringify(strip));
  if (want.band < 36) check(`${label}: a compact dot takes touches over at least 30 px (its reach into the pages)`, strip.reach >= 30, JSON.stringify(strip));
  {
    const steps = 24;
    const pts = line(strip, l.axis === 'x' ? { x: strip.x - Math.round(strip.w * 0.8), y: strip.y } : { x: strip.x, y: strip.y - Math.round(strip.h * 0.8) }, steps);
    const seen = [];
    const lit = [];
    let between = false;
    await page.evaluate(() => {
      window.__dotsEv = [];
      const d = window.splitManager.lastUsedPanel.shadowRoot.querySelector('.tg-dots');
      window.addEventListener('pointerdown', (e) => { const n = e.composedPath()[0]; window.__dotsEv.push(`win-down:${n?.tagName}.${n?.className}@${Math.round(e.clientX)},${Math.round(e.clientY)}`); }, true);
      for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) d.addEventListener(t, (e) => { if (window.__dotsEv.length < 12) window.__dotsEv.push(`${t}@${Math.round(e.clientX)},${Math.round(e.clientY)}`); });
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pts[0]] });
    for (const p of pts.slice(1)) {
      await sleep(40);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] });
      await sleep(30);
      const x = await look(page);
      if (seen.at(-1) !== x.page) seen.push(x.page);
      const d = await litDot();
      if (lit.at(-1) !== d) lit.push(d);
      if (x.pageW && Math.abs(x.scrollLeft / x.pageW - Math.round(x.scrollLeft / x.pageW)) > 0.1) between = true;
    }
    await sleep(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(`${label}: dragging the dots strip pans through every page in turn, the lit dot following`,
      JSON.stringify(seen) === JSON.stringify([0, 1, 2, 3]) && JSON.stringify(lit) === JSON.stringify([0, 1, 2, 3]), JSON.stringify({ seen, lit, ev: await page.evaluate(() => window.__dotsEv) }));
    check(`${label}: …continuously (the pages sit between snap points during the drag)`, between);
    l = await lookUntil(page, (x) => x.page === 3 && Math.abs(x.scrollLeft - 3 * x.pageW) <= 2, 3000);
    check(`${label}: …and the release rests on the last page (the drag ran to the end)`, l.page === 3 && Math.abs(l.scrollLeft - 3 * l.pageW) <= 2, JSON.stringify({ page: l.page, sl: l.scrollLeft }));
    check(`${label}: …and selected nothing`, l.win === expected[0], `${nameOf(l.win)}`);
  }
  await sleep(600);   // past the drag's click guard
  await touch(cdp, [await dotAt(2)], 40);
  l = await lookUntil(page, (x) => x.page === 2 && Math.abs(x.scrollLeft - 2 * x.pageW) <= 2, 3000);
  check(`${label}: a tap on a dot still jumps to its page`, l.page === 2 && Math.abs(l.scrollLeft - 2 * l.pageW) <= 2, JSON.stringify({ page: l.page, sl: l.scrollLeft }));

  // A page dot: back to the first page.
  const dot = await page.evaluate(() => {
    const d = window.splitManager.lastUsedPanel?.shadowRoot?.querySelectorAll('.tg-dot')[0];
    if (!d) return { x: 5, y: 5 };
    const r = d.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await touch(cdp, [dot], 40);
  l = await lookUntil(page, (x) => x.page === 0 && x.scrollLeft <= 1, 3000);
  check(`${label}: a page dot goes to its page`, l.page === 0 && l.scrollLeft <= 1, JSON.stringify({ page: l.page, sl: l.scrollLeft }));

  // A tap selects; the panel stays; the order holds, then catches up.
  await page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());
  const pick = l.tiles.find((t) => t.at === 4) || { id: '?', x: region.x + 40, y: region.y + 40, width: 100, height: 60 };
  await touch(cdp, [centre(pick)], 40);
  l = await lookUntil(page, (x) => x.win === pick.id, 4000);
  st = await lastState(page);
  check(`${label}: a tap on a tile selects that window in the terminal`, l.win === pick.id, `want ${nameOf(pick.id)} got ${nameOf(l.win)}`);
  check(`${label}: …the panel stays, state.panel 'lastUsed', inputTarget 'terminal'`, l.on && st?.panel === 'lastUsed' && st?.inputTarget === 'terminal', JSON.stringify(st));
  check(`${label}: …the keyboard stays in the terminal`, l.termHasKeys);
  // The pick's own window change re-ranks the panel in the same layout push: no hold,
  // no later tick. (A recents-strip pick goes through goToWindow: the same push.)
  l = await lookUntil(page, (x) => x.order?.[0] === pick.id, 300);
  check(`${label}: …the tapped window is first at once (within 300 ms), the one before second`, l.order?.[0] === pick.id && l.order?.[1] === expected[0],
    l.order?.map(nameOf).join(','));
  // A recents-strip pick: the panel's first tile (the current window) follows the
  // strip's active tab within 300 ms of the layout's activeWindowId changing.
  const rp = await page.evaluate(() => new Promise((resolve) => {
    const sm = window.splitManager;
    const act = () => sm.focusedUnit?.layout?.activeWindowId || '';
    const from = act();
    const tab = [...sm.toolbar.shadowRoot.querySelectorAll('.tab:not(.active)')][0];
    if (!tab) { resolve({ none: true }); return; }
    let tActive = 0; let tPanel = 0; const t0 = performance.now();
    const tick = () => {
      const now = performance.now();
      const a = act();
      if (!tActive && a && a !== from) tActive = now;
      if (tActive && !tPanel && sm.lastUsedPanel?.order?.[0] === a) tPanel = now;
      if (tPanel || now - t0 > 4000) { resolve({ lag: tActive ? tPanel ? tPanel - tActive : -1 : -2, none: false }); return; }
      requestAnimationFrame(tick);
    };
    tab.click();
    requestAnimationFrame(tick);
  }));
  check(`${label}: …a recents-strip pick: the panel's current tile follows the layout's active window (${rp.lag} ms)`, !rp.none && rp.lag >= 0 && rp.lag <= 300, JSON.stringify(rp));
  check(`${label}: …the reordered tiles are the walk's again`, JSON.stringify(l.order) === JSON.stringify(l.walk));

  // Captures (item 181). Open a capture view of the focused window (the reader chord's
  // path), focused: it is a visit, so it is first in the list, the current tile.
  await sleep(HOLD_GUARD);
  const capWin = await page.evaluate(() => window.splitManager.focusedUnit.layout?.activeWindowId || '');
  const capKey = await page.evaluate(() => { const r = window.splitManager.openReader(); return r ? `cap:${r.id}` : ''; });
  l = await lookUntil(page, (x) => x.order?.[0] === capKey && x.tiles[0]?.ink > 0 && x.tiles[0]?.current && / · \d/.test(x.tiles[0]?.name || ''), 6000);
  const ct = l.tiles.find((t) => t.id === capKey);
  const capWalk = await page.evaluate(() => window.splitManager.mruWalkOrder().order.filter((e) => !String(e.id).startsWith('mark:')).map((e) => e.id));
  check(`${label}: captures: an opened capture view is first in the list, the current tile`, !!capKey && l.item === capKey && l.order?.[0] === capKey && !!ct?.current,
    JSON.stringify({ capKey, item: l.item, order: l.order?.slice(0, 3), cur: ct?.current }));
  check(`${label}: …the list is the ⌃⌥L walk with its captures`, JSON.stringify(l.order) === JSON.stringify(capWalk), `${l.order?.slice(0, 4)} / ${capWalk.slice(0, 4)}`);
  check(`${label}: …its tile is marked as a capture (≣, the "capture" tag)`, !!ct?.capture && ct.idx === '≣' && ct.tag === 'capture', JSON.stringify(ct));
  check(`${label}: …named "Capture of <session>:<index> <name> · <time>"`, /^Capture of \S+:\d+ \S+ · \d/.test(ct?.name || '')
    && (ct?.name || '').includes(nameOf(capWin)), ct?.name);
  const capDbg = (ct?.ink || 0) > 0 ? null : await page.evaluate((k) => {
    const m = window.splitManager;
    const el = m.lastUsedPanel;
    const r = m._captureByKey(k);
    const shot = el?._captureShot?.(k);
    const rec = el?._terms?.get(k);
    const b = rec?.term?.buffer?.active;
    return {
      read: !!r?.capturedAt, rows: r?.rowCount, shot: shot ? { n: shot.lines.length, ink: shot.lines.filter((x) => x.trim()).length, cols: shot.cols, rows: shot.rows } : null,
      term: rec ? { cols: rec.term.cols, rows: rec.term.rows, first: b ? [0, 1, 2].map((i) => b.getLine(i)?.translateToString(true)) : null, attached: el._termAttached(k) } : null,
    };
  }, capKey);
  check(`${label}: …painted from the reader's copy`, (ct?.ink || 0) > 0, `${ct?.ink} ${JSON.stringify(capDbg)}`);
  await page.screenshot({ path: `${OUT}/panel-last-used-${label}-capture.png` });

  // A window tapped after it ranks above it: the capture second.
  await sleep(HOLD_GUARD);
  const winTile = l.tiles.find((t) => t.visible && !t.capture && t.id !== capWin) || { id: '?', x: region.x + 40, y: region.y + 40, width: 100, height: 60 };
  await touch(cdp, [centre(winTile)], 40);
  l = await lookUntil(page, (x) => x.order?.[0] === winTile.id && x.order?.[1] === capKey && x.item === winTile.id, 4000);
  check(`${label}: …a window picked after it ranks above it, the capture second`, l.order?.[0] === winTile.id && l.order?.[1] === capKey && l.item === winTile.id,
    JSON.stringify({ item: l.item, order: l.order?.slice(0, 3) }));

  // A tap on the capture's tile reopens that capture view in the focused view.
  await sleep(HOLD_GUARD);
  const capTile = l.tiles.find((t) => t.id === capKey);
  if (capTile) await touch(cdp, [centre(capTile)], 40);
  l = await lookUntil(page, (x) => x.item === capKey && x.order?.[0] === capKey, 4000);
  check(`${label}: …a tap on the capture's tile reopens that capture view (first again)`, !!capTile && l.item === capKey && l.order?.[0] === capKey && l.order?.[1] === winTile.id,
    JSON.stringify({ item: l.item, order: l.order?.slice(0, 3) }));

  // Deleted, it leaves the list; its stale id selects nothing.
  await page.evaluate((k) => window.splitManager.deleteCapture(k), capKey);
  await sleep(HOLD_GUARD);
  l = await lookUntil(page, (x) => !x.order?.includes(capKey) && !x.caps.includes(capKey), 4000);
  check(`${label}: …deleted, the capture leaves the list`, !l.order?.includes(capKey) && !l.caps.includes(capKey) && !l.tiles.some((t) => t.id === capKey),
    JSON.stringify(l.order?.slice(0, 3)));
  const itemBefore = l.item;
  await page.evaluate((k) => window.splitManager.selectLastUsed(k, ''), capKey);
  await sleep(400);
  l = await look(page);
  check(`${label}: …selecting its stale id changes nothing`, l.item === itemBefore && !l.order?.includes(capKey), JSON.stringify({ before: itemBefore, item: l.item }));

  // Another panel replaces it; no region, false.
  check(`${label}: showPanel('expose') answers true`, (await cmd(page, 'showPanel', 'expose')) === true);
  st = await stateUntil(page, (s) => s.panel === 'expose');
  l = await look(page);
  check(`${label}: …and the panel left the page`, st?.panel === 'expose' && !l.on, JSON.stringify({ panel: st?.panel, on: l.on }));
  // With the toolbar row in the region (toolbarPlace 'panel') the panel sits under it,
  // as the other panels do: in the layout's panel box, the row above it left alone.
  await setProfile(page, profileOf(pose, { toolbarPlace: 'panel' }));
  await sleep(700);
  check(`${label}: toolbarPlace 'panel': showPanel('lastUsed') answers true`, (await cmd(page, 'showPanel', 'lastUsed')) === true);
  l = await lookUntil(page, (x) => x.on && x.tiles.length >= 6, 4000);
  const lay = await page.evaluate(() => window.tmuxToGoHost.getLayout());
  const bar = lay?.toolbar;
  check(`${label}: …the toolbar row is the top of the region`, !!bar && bar.y === region.y && bar.height > 0, JSON.stringify(bar));
  check(`${label}: …the panel fills the box under it`, !!l.bar && !!lay?.panel && Math.abs(l.bar.y - lay.panel.y) <= 1 && Math.abs(l.bar.height - lay.panel.height) <= 1
    && Math.abs(l.bar.y - (bar.y + bar.height)) <= 1, JSON.stringify({ panel: l.bar, layout: lay?.panel }));
  check(`${label}: …its tiles are all under the row, six on the page`, l.tiles.filter((t) => t.visible).length === 6
    && l.tiles.every((t) => t.y >= bar.y + bar.height) && l.tiles.filter((t) => t.visible).every((t) => inside(t, region)),
  JSON.stringify(l.tiles.filter((t) => t.visible).map((t) => [t.x, t.y, t.width, t.height])));
  await page.screenshot({ path: `${OUT}/panel-last-used-${label}-toolbar.png` });
  await setProfile(page, profileOf(pose));
  await sleep(500);
  await setProfile(page, profileOf(pose, { panelRegion: null, hinge: null }));
  await sleep(800);
  l = await look(page);
  check(`${label}: the region going takes it away`, !l.on);
  check(`${label}: without a region showPanel('lastUsed') answers false`, (await cmd(page, 'showPanel', 'lastUsed')) === false);
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync(OUT, { recursive: true });
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  // Twelve more windows, never visited: four pages of tiles in all.
  tmux('new-session', '-d', '-s', 'more', '-n', 'm0', '-x', '220', '-y', '50');
  for (let i = 1; i < 12; i++) tmux('new-window', '-t', 'more', '-n', `m${i}`);
  for (let i = 0; i < 12; i++) tmux('send-keys', '-t', `more:m${i}`, `echo window m${i}`, 'Enter');
  const browser = await chromium.launch();
  const errors = [];
  await run(browser, 'book', POSES.book, ['editor', 'build', 'server', 'htop', 'logs', 'shell', 'panes', 'state', 'tests'], errors);
  await run(browser, 'laptop', POSES.laptop, ['tests', 'logs', 'editor', 'state', 'htop', 'server', 'panes', 'build', 'shell'], errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

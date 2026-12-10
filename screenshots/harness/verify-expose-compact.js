// Verification driver: Exposé's compact header (resources/js/expose-compact.js,
// resources/js/components/expose-overlay.js) and the host bridge's openSettings
// message (resources/js/host-bridge.js). Contract: README.md § Host bridge, *Settings*.
//
// The user (2026-11-16, the iPhone app, Exposé in the fold's panel half): "all the
// settings are visible as controls, leaving no room to see the previews. We only need
// the type filter visible. The rest should be accessible via a button on the view."
//
// PARTS
//   region-585   the propped Duo (669×951 touch), Exposé in a 585×421 panel region, a
//     fake host WITHOUT hostSettings:
//     • the header is one row ≤ HEADER_MAX px; only the filter field, the count suffix
//       and the options button are visible (no option rows, no key hints, no title);
//     • the tiles take the rest: N rows of equal height fill the grid, which reaches the
//       region's bottom; taller tiles and more visible tile area than the full header
//       in the same region (the instance forced to the full header for the "before");
//     • a tap on the options button opens the sheet inside the region, with the four
//       option rows; no hover hint opens from the tap;
//     • Sort and Grid pressed in the sheet: one settings.set each (strict false), the
//       same store write as setSetting with the same value; Grid 2×2 gives 2 wider
//       tiles per row behind the open sheet (3×3 is 3x2 in this wide half); Sort reorders (the grid rebuilds);
//     • the dot: none at defaults; Show 'Working' draws it; Reset clears it and writes
//       statusFilter 'all';
//     • × closes; Escape closes; a tap on a tile outside closes it and does not pick
//       the tile;
//     • typing in the filter field filters the tiles.
//   hosted-585   the same with hostSettings ['expose']: hello lists openSettings; a tap
//     on the options button posts { type: 'openSettings', group: 'expose' } and opens
//     no sheet; with nobody answering the request, the in-page sheet opens instead.
//   half-tall    the fold turned (951×669 touch), Exposé in a TALL 440×635 panel region
//     beside the hinge (README § Windows Mosaic, 3×3 (adaptive)): the Grid option reads
//     "3×3 (adaptive)"; at 3×3 the tiles are 2 per row and 3 rows fill the grid
//     (layout 2x3); at 2×2 they are 2×2 as before. region-585 is the WIDE half: 3×3
//     lays out 3x2 there (3 per row, 2 rows fill). desk-1400 (Exposé over the whole
//     window) keeps 3×3; phone-382 (phone-sized) lays out 2×2.
//   camera       the closed phone with a host and the camera housing blocked (84×82 at the
//     top right; 382 wide with the side bar, 466 without, and the housing under the
//     toolbar row), and closed landscape: the header row (filter, count, options, ×)
//     and the first row of tiles keep clear of the blocked rectangle, inside the screen.
//   small        phone-sized boxes, Exposé over the whole screen, 3×3 (adaptive) stored:
//     the closed phone with a host (382×678 portrait, 678×382 landscape, 466×678 with
//     the side bar hidden) and a phone browser without one (393×659): layout 2x2, 2 per
//     row, 2 rows fill, the stored value still 3; 2×2 stored is 2×2 too. Also an 800×600
//     mouse window (shorter side ≥ 500) keeps 3×3.
//   phone-382    382×678 touch, no host, Exposé over the whole screen: compact, one row,
//     the sheet fits the screen's width; tiles taller than with the full header.
//   desk-1400    1400×900 mouse, no host: the full header, unchanged — the same element
//     structure as before (title, count, type hint, key hints, spacer, Show, Search,
//     Grid, Sort), no options button, no field; with EXPOSE_BASELINE=<path in /src> (the
//     component as it was) a second context serves it and the header must match pixel
//     for pixel.
//
//   tiles-585    the compact tiles are the Pinned / Last used tile (tile-label.js): no
//     two-part label or corner dot, ONE label line (stoplight, index, name) with the
//     same height, font and border as those panels' tiles measured in the same region
//     (also at 585×377, the host's toolbar row in the region, and at 382×678); the
//     picture gains the old label's room (numbers printed); a finger held on a tile
//     previews it through the shared HoverPreview (tmux and the view stay put), a slide
//     moves the preview, lifting picks nothing; a quick tap picks (Exposé stays in the
//     region; on the phone it closes). tiles-1400: a mouse keeps the full view's tiles.
//
// BREAK=nocompact serves the component never compact; BREAK=rows serves it without the
// measured tile rows; BREAK=host serves host-bridge.js without the openSettings answer;
// BREAK=swallow serves the component letting the outside tap pick the tile;
// BREAK=labels serves the compact tiles with the full view's label; BREAK=noscrub
// serves them without the scrub. Each must
// make the driver fail. Run exactly like run.sh does, with DRIVER=verify-expose-compact.js.
const { chromium } = require('playwright');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const SHOTS = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();

const HEADER_MAX = 40;
const ALL = ['status', 'tools', 'mode', 'sidebar'];
const PROPPED = {
  vp: { width: 669, height: 951 },
  profile: {
    toolbar: 'recents', hostControls: ALL, hostInput: true,
    insets: { top: 82, right: 0, bottom: 34, left: 0 },
    panelRegion: { x: 0, y: 496, width: 585, height: 421 }, hinge: { x: 0, y: 455, width: 669, height: 40 },
  },
};
const TOUCH = (vp) => ({ viewport: vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

// Every settings.set the page makes, and the shared store on window.
const RECORDER = `
import { stateStore as __ttgStore } from './state-store.js';
window.__ttgStore = __ttgStore;
window.__ttgSettingsCalls = [];
{ const __set = settings.set.bind(settings);
  settings.set = (id, value, o) => { window.__ttgSettingsCalls.push({ id, value, strict: !!(o && o.strict) }); return __set(id, value, o); }; }
`;

const BREAKS = {
  nocompact: ['/js/components/expose-overlay.js', [['    return exposeCompact({', '    return false && exposeCompact({']]],
  rows: ['/js/components/expose-overlay.js', [['    if (this.open && this._compact && grid.clientHeight > 0) {', '    if (false) {']]],
  host: ['/js/host-bridge.js', [['    if (bridge.openSettings(ev?.detail?.group)) ev.preventDefault?.();', '    /* BREAK=host */']]],
  swallow: ['/js/components/expose-overlay.js', [['    if (!this._swallowClick) return;', '    if (true) return;']]],
  labels: ['/js/components/expose-overlay.js', [['    :host([compact-tiles]) .tile-label,\n    :host([compact-tiles]) .tile-work { display: none; }', ''], ['    :host(:not([compact-tiles])) .plabel { display: none; }', '    .plabel { display: none; }']]],
  noscrub: ['/js/components/expose-overlay.js', [["    if (e.pointerType !== 'touch' || !e.isPrimary || !this._compactTiles) return;", '    return;']]],
};

async function newPage(browser, opts, profile, errors, { host = true, baseline = null } = {}) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  await ctx.route('**/js/settings-registry.js', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()) + RECORDER });
  });
  const br = baseline ? null : BREAKS[process.env.BREAK];
  if (br) {
    await ctx.route(`**${br[0]}`, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of br[1]) {
        if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a}`);
        body = body.replace(a, b);
      }
      await route.fulfill({ response: res, body });
    });
  }
  if (baseline) {
    await ctx.route('**/js/components/expose-overlay.js', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: fs.readFileSync(baseline, 'utf8') });
    });
  }
  if (host) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  // The page is ready when its window layout has arrived and Exposé exists; a fixed wait
  // was shorter than a slow load and left window.splitManager.expose undefined.
  await page.waitForFunction(() => window.splitManager?.expose && window.splitManager?.units?.[0]?.layout?.activeWindowId, null, { timeout: 30000 });
  return { ctx, page };
}

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const calls = (page) => page.evaluate(() => window.__ttgSettingsCalls || []);
const storeExpose = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__ttgStore?.section('expose') || {})));
const setExpose = (page, values) => page.evaluate((v) => {
  const ex = window.splitManager.expose;
  // Through the page's own setters (settings.set), so a page without a host works too.
  ex._setStatusFilter(v.statusFilter); ex._setSearchBuffers(v.searchBuffers); ex.setDensity(v.grid); ex._setSort(v.sort);
}, values);
const DEFAULTS = { statusFilter: 'all', searchBuffers: false, grid: 3, sort: 'session' };
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(80); }
  return v;
}

// Exposé as drawn: the header's visible parts, the grid, the tiles and the sheet.
const view = (page) => page.evaluate(() => {
  const ex = document.querySelector('tmuxtogo-expose');
  const sr = ex?.shadowRoot;
  const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), r: Math.round(r.right) }; };
  const vis = (el) => !!el && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== 'hidden';
  const head = sr?.querySelector('.head');
  // The tiles are pages of the shared tile grid (tile-grid-view.js): the "grid" measured is
  // the page (the grid's scroller), the tiles those on the shown page.
  const grid = sr?.querySelector('.grid .tg-scroller') || sr?.querySelector('.grid');
  const gr = R(grid);
  // Placed by its cell: the full view's cursor tile is drawn lifted and scaled a little.
  const box = (t) => (t.closest('.tg-cell') || t).getBoundingClientRect();
  const onPage = (t) => { const r = box(t); return !gr || (r.left >= gr.x - 1 && r.right <= gr.r + 1 && r.top >= gr.y - 1 && r.bottom <= gr.b + 1); };
  const top = (t) => Math.round(box(t).top);
  // In reading order (data-at): the grid keeps a tile's cell across a reorder, so the DOM
  // order is not the order drawn.
  const tiles = [...(sr?.querySelectorAll('.grid .tile') || [])].filter(vis).filter(onPage)
    .sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at));
  const top0 = tiles[0] ? top(tiles[0]) : 0;
  const perRow = tiles.filter((t) => Math.abs(top(t) - top0) <= 1).length;
  // Layout size (offsetHeight): the cursor tile is drawn scaled up a little.
  const tileH = tiles[0] ? tiles[0].offsetHeight : 0;
  const tileW = tiles[0] ? tiles[0].offsetWidth : 0;
  // The tile area visible without paging (each tile clipped to the page's box).
  let area = 0;
  if (gr) for (const t of tiles) {
    const r = box(t);
    const h = Math.max(0, Math.min(r.bottom, gr.b) - Math.max(r.top, gr.y));
    const w = Math.max(0, Math.min(r.right, gr.r) - Math.max(r.left, gr.x));
    area += h * w;
  }
  // The page's room that is not rows of tiles: the band above the first row (the page's
  // pad, and a section's header with sections) and the pad under the last row.
  const PAD = 8;
  const headH0 = tiles[0] && gr ? top0 - gr.y + PAD : 0;
  const fullRows = gr ? new Set(tiles.filter((t) => box(t).bottom <= gr.b + 1).map(top)).size : 0;
  const headKids = head ? [...head.children].filter(vis).map((c) => c.className || c.tagName.toLowerCase()) : [];
  const headAll = head ? [...head.children].map((c) => c.className) : [];
  const sheet = sr?.querySelector('.sheet');
  const opts = sr?.querySelector('.opts');
  const tip = sr?.querySelector('.ttg-tip');
  return {
    open: !!ex?.open, region: !!ex?.region, density: ex?.density, layout: ex?.getAttribute('layout') || null, compact: !!head?.classList.contains('compact'),
    // area0: the whole tile area (the pages and their dots), under the header.
    head: R(head), backdrop: R(sr?.querySelector('.backdrop')), grid: gr, area0: R(sr?.querySelector('.grid')), headKids, headAll,
    labels: [...(sr?.querySelectorAll('.head .sort .lbl') || [])].filter(vis).map((l) => l.textContent.trim()),
    keyHint: [...(sr?.querySelectorAll('.head kbd') || [])].some(vis),
    field: vis(sr?.querySelector('.head .filter-field')), opts: vis(opts), optsRect: R(opts),
    optsName: opts?.getAttribute('aria-label') || null, optsId: opts?.id || null, optsPart: opts?.getAttribute('part') || null,
    dot: vis(sr?.querySelector('.opts .dot')),
    sheet: vis(sheet), sheetRect: R(sheet),
    sheetLabels: [...(sheet?.querySelectorAll('.sort .lbl') || [])].map((l) => l.textContent.trim()),
    tiles: tiles.length, perRow, tileH, tileW, area: Math.round(area), fullRows, headH0,
    // Every tile (on any page), in reading order.
    keys: [...(sr?.querySelectorAll('.grid .tile') || [])].sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at)).map((t) => t.dataset.key),
    query: ex?._query ?? null,
    tip: !!tip && tip.classList.contains('show') && getComputedStyle(tip).opacity !== '0' && getComputedStyle(tip).display !== 'none',
  };
});
// Press a button in the open sheet by its row label and text.
const pressSheet = (page, group, text) => page.evaluate(([g, t]) => {
  const sr = document.querySelector('tmuxtogo-expose')?.shadowRoot;
  for (const s of sr?.querySelectorAll('.sheet .sort') || []) {
    if (s.querySelector('.lbl')?.textContent.trim() !== g) continue;
    const b = [...s.querySelectorAll('button')].find((x) => x.textContent.trim() === t);
    if (b) { b.click(); return true; }
  }
  return false;
}, [group, text]);
// The same exposé forced to the full header (the "before"), measured, then released.
async function fullHeaderView(page) {
  await page.evaluate(() => {
    const ex = window.splitManager.expose;
    Object.defineProperty(ex, '_compact', { configurable: true, get: () => false });
    ex.requestUpdate();
  });
  await sleep(700);
  const v = await view(page);
  await page.evaluate(() => { const ex = window.splitManager.expose; delete ex._compact; ex.requestUpdate(); });
  await sleep(700);
  return v;
}
const inside = (a, b) => !!a && !!b && a.x >= b.x - 1 && a.y >= b.y - 1 && a.r <= b.r + 1 && a.b <= b.b + 1;
// Full screen adds the × (a panel region's Exposé stays, so it has none).
// A short box's head row also carries the shown page's session name (item 249,
// verify-expose-headrow.js): it is the tiles' heading, not an option.
const onlyFieldAndButton = (v) => JSON.stringify(v.headKids.filter((k) => !/^page-head\b/.test(k))) === JSON.stringify(['filter-field', 'count', 'opts', ...(v.region ? [] : ['ex-close'])])
  && v.labels.length === 0 && !v.keyHint;
const rowsFill = (v) => {
  // N equal rows (gap 8) fill the grid's height to within a few px; N is the layout's
  // rows (3×3 adapts to 3x2 / 2x3 in a half), the density when there is no layout.
  const n = v.layout ? Number(v.layout.split('x')[1]) : v.density;
  // Sorted by session the tiles are in titled sections (item 180): the first heading
  // shares the first screen with the N rows.
  return v.grid && v.tileH > 0 && Math.abs(n * v.tileH + (n - 1) * 8 + v.headH0 - v.grid.h) <= n + 2;
};

// ---------------------------------------------------------------------------------

async function regionPart(browser, errors) {
  const label = 'region-585';
  const { ctx, page } = await newPage(browser, TOUCH(PROPPED.vp), PROPPED.profile, errors);
  check(`${label}: showPanel('expose') answers true`, (await cmd(page, 'showPanel', 'expose')) === true);
  await sleep(600);
  await setExpose(page, DEFAULTS);
  await sleep(1200);
  const v = await view(page);
  const reg = v.backdrop;
  check(`${label}: Exposé is in the 585×421 region, compact`, v.region && v.compact && reg && reg.w === 585 && reg.h === 421, JSON.stringify({ region: v.region, compact: v.compact, box: reg }));
  check(`${label}: the header is one row ≤ ${HEADER_MAX}px (measured ${v.head?.h}px)`, v.head && v.head.h <= HEADER_MAX, JSON.stringify(v.head));
  check(`${label}: only the filter field, its count and the options button are visible (no option rows, no key hints)`,
    onlyFieldAndButton(v) && v.field && v.opts, JSON.stringify({ kids: v.headKids, labels: v.labels, keyHint: v.keyHint }));
  check(`${label}: the button is named "Exposé options", id and part expose-options`,
    v.optsName === 'Exposé options' && v.optsId === 'expose-options' && v.optsPart === 'expose-options', JSON.stringify([v.optsName, v.optsId, v.optsPart]));
  check(`${label}: ${v.layout} rows of tiles fill the grid (tile ${v.tileW}×${v.tileH}, page ${v.grid?.h}px)`,
    rowsFill(v) && v.area0.b >= reg.b - 12, JSON.stringify({ tileH: v.tileH, headH0: v.headH0, perRow: v.perRow, grid: v.grid, area0: v.area0, reg }));
  check(`${label}: 3×3 (adaptive) in this wide half lays out 3 columns × 2 rows (layout ${v.layout}, ${v.perRow} per row)`,
    v.density === 3 && v.layout === '3x2' && v.perRow === 3 && rowsFill(v), JSON.stringify({ density: v.density, layout: v.layout, perRow: v.perRow }));
  const before = await fullHeaderView(page);
  check(`${label}: taller tiles and more tile area than the full header (header ${before.head?.h}→${v.head?.h}px, tile height ${before.tileH}→${v.tileH}px, visible tile area ${before.area}→${v.area}px², whole rows ${before.fullRows}→${v.fullRows})`,
    !before.compact && v.tileH > before.tileH && v.area > before.area && v.head.h < before.head.h,
    JSON.stringify({ before: { head: before.head?.h, tileH: before.tileH, area: before.area, rows: before.fullRows }, after: { head: v.head?.h, tileH: v.tileH, area: v.area, rows: v.fullRows } }));
  await page.screenshot({ path: `${SHOTS}/expose-compact-region-closed.png`, clip: { x: reg.x, y: reg.y, width: reg.w, height: reg.h } });

  // ---- the sheet ----
  await page.locator('tmuxtogo-expose .opts').tap();
  await sleep(1300);   // past the hint's delay: a tap must not open one
  const s = await view(page);
  check(`${label}: a tap on the options button opens the sheet inside the region`, s.sheet && inside(s.sheetRect, reg), JSON.stringify({ sheet: s.sheetRect, reg }));
  check(`${label}: the sheet has Show, Search, Grid and Sort`, JSON.stringify(s.sheetLabels) === JSON.stringify(['Show', 'Search', 'Grid', 'Sort']), JSON.stringify(s.sheetLabels));
  check(`${label}: no hover hint opens from the tap`, !s.tip);
  await page.screenshot({ path: `${SHOTS}/expose-compact-region-open.png`, clip: { x: reg.x, y: reg.y, width: reg.w, height: reg.h } });

  // Sort and Grid in the sheet: one path, and the tiles change behind the open sheet.
  for (const [group, text, id, value, reset] of [['Sort', 'Last accessed', 'expose.sort', 'recent', 'session'], ['Grid', '2×2', 'expose.grid', 2, 3]]) {
    await cmd(page, 'setSetting', { id, value: reset });
    await sleep(500);
    const v0 = await view(page);
    await page.evaluate(() => { const ex = window.splitManager.expose; window.__rebuilds = 0; if (!ex.__wrapped) { const o = ex._rebuild.bind(ex); ex._rebuild = (...a) => { window.__rebuilds += 1; return o(...a); }; ex.__wrapped = true; } });
    const n0 = (await calls(page)).length;
    const pressed = await pressSheet(page, group, text);
    await sleep(900);
    const byPage = (await calls(page)).slice(n0);
    const storePage = await storeExpose(page);
    const v1 = await view(page);
    const rebuilds = await page.evaluate(() => window.__rebuilds);
    await cmd(page, 'setSetting', { id, value: reset });
    await sleep(400);
    const n1 = (await calls(page)).length;
    const okHost = await cmd(page, 'setSetting', { id, value });
    await sleep(400);
    const byHost = (await calls(page)).slice(n1);
    const storeHost = await storeExpose(page);
    check(`${label}: the sheet's ${group} button writes through settings.set('${id}', ${JSON.stringify(value)}), the same write as setSetting`,
      pressed && byPage.length === 1 && byPage[0].id === id && byPage[0].value === value && byPage[0].strict === false
      && okHost === true && byHost.length === 1 && JSON.stringify(storePage) === JSON.stringify(storeHost),
      JSON.stringify({ pressed, byPage, byHost, storePage, storeHost }));
    if (group === 'Grid') {
      // From 3×3 (adaptive), which is 3x2 in this wide half: 2 rows either way, so
      // the tiles get wider, not taller.
      check(`${label}: Grid 2×2 in the sheet: 2 tiles per row, wider (${v0.tileW}→${v1.tileW}px), rows still fill the grid, sheet still open`,
        v0.perRow === 3 && v1.perRow === 2 && v1.tileW > v0.tileW && v1.tileH >= v0.tileH && rowsFill(v1) && v1.sheet, JSON.stringify({ v0: [v0.perRow, v0.tileH], v1: [v1.perRow, v1.tileH], sheet: v1.sheet }));
    } else {
      check(`${label}: Sort in the sheet rebuilds the tiles behind the open sheet (${JSON.stringify(v0.keys.slice(0, 3))} → ${JSON.stringify(v1.keys.slice(0, 3))})`,
        rebuilds >= 1 && v1.sheet && v1.keys.length === v0.keys.length, JSON.stringify({ rebuilds, sheet: v1.sheet, n: [v0.keys.length, v1.keys.length] }));
    }
    await cmd(page, 'setSetting', { id, value: reset });
    await sleep(400);
  }

  // The dot.
  const d0 = await view(page);
  const n2 = (await calls(page)).length;
  await pressSheet(page, 'Show', 'Working');
  await sleep(600);
  const d1 = await view(page);
  await page.evaluate(() => window.splitManager.expose.shadowRoot.querySelector('.sheet .reset').click());
  await sleep(600);
  const d2 = await view(page);
  const resetCalls = (await calls(page)).slice(n2);
  check(`${label}: no dot at defaults; Show 'Working' draws it; Reset clears it (through settings.set)`,
    !d0.dot && d1.dot && !d2.dot && (await storeExpose(page)).statusFilter === 'all'
    && resetCalls.map((c) => `${c.id}=${c.value}`).join(',') === 'expose.statusFilter=working,expose.statusFilter=all',
    JSON.stringify({ d0: d0.dot, d1: d1.dot, d2: d2.dot, resetCalls }));

  // Closing: ×, Escape, a tap outside (which does not pick the tile).
  await page.evaluate(() => window.splitManager.expose.shadowRoot.querySelector('.sheet .close').click());
  await sleep(300);
  const c1 = await view(page);
  await page.locator('tmuxtogo-expose .opts').tap();
  await sleep(300);
  await page.keyboard.press('Escape');
  await sleep(300);
  const c2 = await view(page);
  await page.locator('tmuxtogo-expose .opts').tap();
  await sleep(300);
  await page.evaluate(() => {
    const m = window.splitManager;
    window.__picks = 0;
    const o = m.goToWindow.bind(m);
    m.goToWindow = (...a) => { window.__picks += 1; return o(...a); };
  });
  const last = (await view(page));
  // The last tile, under the sheet's bottom-left or beside it: outside the sheet.
  const target = await page.evaluate(() => {
    const sr = window.splitManager.expose.shadowRoot;
    const sh = sr.querySelector('.sheet').getBoundingClientRect();
    const g = (sr.querySelector('.grid .tg-scroller') || sr.querySelector('.grid')).getBoundingClientRect();
    for (const t of sr.querySelectorAll('.grid .tile')) {
      const r = t.getBoundingClientRect();
      if (r.left < g.left - 1 || r.right > g.right + 1) continue;   // another page of the tile grid
      const x = r.left + 10, y = r.top + 10;
      if (r.height > 20 && (x < sh.left || x > sh.right || y > sh.bottom)) return { x, y };
    }
    return null;
  });
  if (target) await page.touchscreen.tap(target.x, target.y);
  await sleep(600);
  const c3 = await view(page);
  const picks = await page.evaluate(() => window.__picks);
  check(`${label}: × closes the sheet, Escape closes it, a tap outside closes it without picking the tile`,
    !c1.sheet && !c2.sheet && last.sheet && !!target && !c3.sheet && picks === 0, JSON.stringify({ x: c1.sheet, esc: c2.sheet, outside: c3.sheet, target, picks }));
  // Once closed, a tap on a tile picks it as before.
  if (target) await page.touchscreen.tap(target.x, target.y);
  await sleep(600);
  check(`${label}: with the sheet closed, a tap on the tile picks it`, (await page.evaluate(() => window.__picks)) === 1);

  // Typing in the field filters.
  const total = (await view(page)).tiles;
  await page.locator('tmuxtogo-expose .filter-field').tap();
  await page.keyboard.type('panes');
  await sleep(600);
  const f = await view(page);
  check(`${label}: typing in the filter field filters the tiles (${total} → ${f.tiles})`, f.query === 'panes' && f.tiles >= 1 && f.tiles < total,
    JSON.stringify({ total, tiles: f.tiles, q: f.query }));
  await page.keyboard.press('Escape');
  check(`${label}: no openSettings without hostSettings`, !(await msgs(page)).some((m) => m.type === 'openSettings'));
  await ctx.close();
}

async function hostedPart(browser, errors) {
  const label = 'hosted-585';
  const { ctx, page } = await newPage(browser, TOUCH(PROPPED.vp), { ...PROPPED.profile, hostSettings: ['expose'] }, errors);
  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  check(`${label}: hello lists the feature openSettings`, !!hello?.features?.includes('openSettings'), JSON.stringify(hello?.features));
  await cmd(page, 'showPanel', 'expose');
  await sleep(1200);
  const v = await view(page);
  check(`${label}: hosted, the same compact header (one row ${v.head?.h}px, filter and button only)`, v.compact && v.head.h <= HEADER_MAX && onlyFieldAndButton(v), JSON.stringify(v.headKids));
  await page.locator('tmuxtogo-expose .opts').tap();
  await sleep(600);
  const sent = (await msgs(page)).filter((m) => m.type === 'openSettings');
  const s = await view(page);
  check(`${label}: the options button posts {type:'openSettings', group:'expose'} and opens no sheet`,
    sent.length === 1 && JSON.stringify(sent[0]) === JSON.stringify({ type: 'openSettings', group: 'expose' }) && !s.sheet,
    JSON.stringify({ sent, sheet: s.sheet }));
  // Nobody answers (the request never reaches a listener): the page's own sheet instead.
  await page.evaluate(() => {
    const d = window.dispatchEvent.bind(window);
    window.dispatchEvent = (e) => (e?.type === 'tmuxtogo-open-settings' ? true : d(e));
  });
  await page.locator('tmuxtogo-expose .opts').tap();
  await sleep(600);
  const f = await view(page);
  const sent2 = (await msgs(page)).filter((m) => m.type === 'openSettings');
  check(`${label}: with no answer to the request, the button opens the in-page sheet`, f.sheet && sent2.length === 1, JSON.stringify({ sheet: f.sheet, sent: sent2.length }));
  await ctx.close();
}

// The fold turned: the panel half is tall, beside the hinge.
const TURNED = {
  vp: { width: 951, height: 669 },
  profile: {
    toolbar: 'recents', hostControls: ALL, hostInput: true,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
    panelRegion: { x: 511, y: 0, width: 440, height: 635 }, hinge: { x: 471, y: 0, width: 40, height: 669 },
  },
};

async function halfTallPart(browser, errors) {
  const label = 'half-tall';
  const { ctx, page } = await newPage(browser, TOUCH(TURNED.vp), TURNED.profile, errors);
  check(`${label}: showPanel('expose') answers true`, (await cmd(page, 'showPanel', 'expose')) === true);
  await sleep(600);
  await setExpose(page, DEFAULTS);
  await sleep(1200);
  const v = await view(page);
  const reg = v.backdrop;
  check(`${label}: Exposé is in the 440×635 region (a tall half)`, v.region && reg && reg.w === 440 && reg.h === 635, JSON.stringify({ region: v.region, box: reg }));
  check(`${label}: 3×3 (adaptive) in a tall half lays out 2 columns × 3 rows (layout ${v.layout}, ${v.perRow} per row, tile ${v.tileW}×${v.tileH})`,
    v.density === 3 && v.layout === '2x3' && v.perRow === 2 && rowsFill(v), JSON.stringify({ density: v.density, layout: v.layout, perRow: v.perRow, tileH: v.tileH, grid: v.grid }));
  await page.locator('tmuxtogo-expose .opts').tap();
  await sleep(600);
  const grid = await page.evaluate(() => {
    const sr = document.querySelector('tmuxtogo-expose')?.shadowRoot;
    for (const s of sr?.querySelectorAll('.sheet .sort') || []) {
      if (s.querySelector('.lbl')?.textContent.trim() !== 'Grid') continue;
      return [...s.querySelectorAll('button')].map((b) => ({ t: b.textContent.trim(), on: b.classList.contains('active') }));
    }
    return null;
  });
  check(`${label}: the sheet's Grid options read 2×2 and 3×3 (adaptive), 3×3 (adaptive) chosen`,
    JSON.stringify(grid) === JSON.stringify([{ t: '2×2', on: false }, { t: '3×3 (adaptive)', on: true }]), JSON.stringify(grid));
  await page.screenshot({ path: `${SHOTS}/expose-half-tall.png`, clip: { x: reg.x, y: reg.y, width: reg.w, height: reg.h } });
  const pressed = await pressSheet(page, 'Grid', '2×2');
  await sleep(900);
  const v2 = await view(page);
  check(`${label}: 2×2 in the tall half is unchanged: 2 per row, 2 rows fill (layout ${v2.layout})`,
    pressed && v2.density === 2 && v2.layout === '2x2' && v2.perRow === 2 && rowsFill(v2), JSON.stringify({ pressed, layout: v2.layout, perRow: v2.perRow }));
  await pressSheet(page, 'Grid', '3×3 (adaptive)');
  await sleep(900);
  const v3 = await view(page);
  check(`${label}: back to 3×3 (adaptive): 2x3 again, stored value 3`,
    v3.density === 3 && v3.layout === '2x3' && (await storeExpose(page)).grid === 3, JSON.stringify({ layout: v3.layout, store: await storeExpose(page) }));
  await ctx.close();
}

// The closed phone's page, with a host and its side bar floating.
const CLOSED = { toolbar: 'recents', hostControls: ALL, hostInput: true, sidebar: 'floating' };

async function smallPart(browser, errors) {
  for (const [label, vp, profile, want] of [
    ['small closed-portrait-382', { width: 382, height: 678 }, CLOSED, '2x2'],
    ['small closed-landscape-678', { width: 678, height: 382 }, CLOSED, '2x2'],
    ['small closed-bar-hidden-466', { width: 466, height: 678 }, CLOSED, '2x2'],
    ['small phone-browser-393', { width: 393, height: 659 }, null, '2x2'],
    ['small window-800x600', { width: 800, height: 600 }, null, '3x3'],
  ]) {
    const opts = want === '3x3' ? { viewport: vp } : TOUCH(vp);
    const { ctx, page } = await newPage(browser, opts, profile, errors, { host: !!profile });
    await page.evaluate(() => window.splitManager.expose.openOverlay());
    await sleep(600);
    await setExpose(page, DEFAULTS);
    await sleep(1200);
    const v = await view(page);
    const per = Number(want[0]);
    check(`${label}: 3×3 (adaptive) over the whole ${vp.width}×${vp.height} screen lays out ${want} (layout ${v.layout}, ${v.perRow} per row, box ${v.backdrop?.w}×${v.backdrop?.h}, tile ${v.tileW}×${v.tileH})`,
      v.open && !v.region && v.density === 3 && v.layout === want && v.perRow === per && (v.compact ? rowsFill(v) : true),
      JSON.stringify({ open: v.open, region: v.region, density: v.density, layout: v.layout, perRow: v.perRow, tiles: v.tiles, grid: v.grid }));
    if (want === '2x2') {
      await page.screenshot({ path: `${SHOTS}/expose-small-${vp.width}x${vp.height}.png` });
      await page.evaluate(() => window.splitManager.expose.setDensity(2));
      await sleep(900);
      const v2 = await view(page);
      check(`${label}: 2×2 stored is 2×2 too (layout ${v2.layout}, ${v2.perRow} per row)`,
        v2.density === 2 && v2.layout === '2x2' && v2.perRow === 2 && rowsFill(v2), JSON.stringify({ density: v2.density, layout: v2.layout, perRow: v2.perRow }));
      await page.evaluate(() => window.splitManager.expose.setDensity(3));
      await sleep(600);
      check(`${label}: the stored value is still 3`, (await storeExpose(page)).grid === 3, JSON.stringify(await storeExpose(page)));
    }
    await ctx.close();
  }
}

// The closed phone with a host: the compact header (filter, options, ×) and the first row
// of tiles keep clear of the host's blocked rectangle (the camera housing) — the
// full-screen Windows and Pinned panels' rule (full-panels.js fullBox).
async function cameraPart(browser, errors) {
  const CAM = { x: 382, y: 0, width: 84, height: 82 };
  const Z = { top: 0, right: 0, bottom: 0, left: 0 };
  // The host bridge driver's closed profile (verify-host-bridge.js fold-466): the toolbar
  // row beside the housing, so the terminal area starts at the row's bottom (44 px).
  const BARE = { toolbar: 'recents', hostControls: ALL, insets: Z, panelRegion: null, hinge: null };
  for (const [label, vp, profile] of [
    ['camera portrait-382 (bar shown)', { width: 382, height: 678 }, { ...CLOSED, insets: Z, blocked: [CAM] }],
    ['camera portrait-466 (bar hidden)', { width: 466, height: 678 }, { ...CLOSED, insets: Z, blocked: [CAM] }],
    ['camera portrait-466×562 (bar hidden, the row beside the housing)', { width: 466, height: 562 }, { ...BARE, blocked: [CAM] }],
    ['camera portrait-466 (bar hidden, under the toolbar row)', { width: 466, height: 678 }, { ...BARE, blocked: [{ x: 382, y: 44, width: 84, height: 38 }] }],
    ['camera portrait-466×562 (the housing set by a later profile, the sidebar opened and closed)', { width: 466, height: 562 }, { ...BARE, blocked: [CAM], later: true }],
    ['camera landscape-678', { width: 678, height: 382 }, { ...BARE, blocked: [] }],
  ]) {
    const { later, ...prof } = profile;
    const blocked = prof.blocked;
    const { ctx, page } = await newPage(browser, TOUCH(vp), later ? { ...prof, blocked: [] } : prof, errors);
    if (later) {
      await page.evaluate((p) => window.tmuxToGoHost.setProfile(p), prof);
      await sleep(600);
      await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = false; });
      await sleep(700);
      await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = true; });
      await sleep(500);
    }
    await page.evaluate(() => window.splitManager.expose.openOverlay());
    await sleep(600);
    await setExpose(page, DEFAULTS);
    await sleep(1200);
    const r = await page.evaluate(() => {
      const sr = window.splitManager.expose.shadowRoot;
      const R = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, what: el.className || el.tagName }; };
      const head = [...sr.querySelectorAll('.head > *')].filter((e) => e.getBoundingClientRect().width > 0).map(R);
      // The tiles on the shown page of the tile grid (the next page sits beside it).
      const g = (sr.querySelector('.grid .tg-scroller') || sr.querySelector('.grid')).getBoundingClientRect();
      const onPage = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.left >= g.left - 1 && b.right <= g.right + 1 && b.top >= g.top - 1 && b.bottom <= g.bottom + 1; };
      const tiles = [...sr.querySelectorAll('.grid .tile')].filter(onPage);
      const top0 = tiles[0]?.getBoundingClientRect().top;
      const row = tiles.filter((t) => Math.abs(t.getBoundingClientRect().top - top0) < 1).map(R);
      return { head, row, open: window.splitManager.expose.open };
    });
    // What a tap inside each blocked rectangle would hit (into the shadow root, so a
    // control's enlarged target counts): only Exposé's backdrop, or nothing of it.
    const tapHits = await page.evaluate((rects) => {
      const out = [];
      for (const b of rects) {
        for (let y = Math.ceil(b.y); y < b.y + b.height; y += 2) {
          for (let x = Math.ceil(b.x); x < b.x + b.width; x += 2) {
            let el = document.elementFromPoint(x, y);
            while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
            const n = el ? `${el.tagName.toLowerCase()}.${String(el.className || '').split(' ')[0]}` : '';
            if (el && el.closest?.('.head, .grid') && !out.includes(n)) out.push(n);
          }
        }
      }
      return out;
    }, blocked);
    const ov = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
    const all = [...r.head, ...r.row];
    const hits = all.filter((a) => blocked.some((b) => ov(a, b))).map((a) => a.what);
    const out = all.filter((a) => a.x < -0.5 || a.y < -0.5 || a.x + a.width > vp.width + 0.5 || a.y + a.height > vp.height + 0.5).map((a) => a.what);
    check(`${label}: the header row (${r.head.map((h) => h.what).join(', ')}) and the first row of ${r.row.length} tiles keep clear of the blocked rectangle and inside the screen (header top ${Math.round(r.head[0]?.y)})`,
      r.open && r.head.some((h) => /ex-close/.test(h.what)) && r.row.length > 0 && hits.length === 0 && out.length === 0, JSON.stringify({ hits, out, head: r.head }));
    check(`${label}: a tap anywhere in the blocked rectangle reaches no header control or tile (enlarged targets included)`, tapHits.length === 0, JSON.stringify(tapHits));
    await page.screenshot({ path: `${SHOTS}/expose-${label.replace(/[^a-z0-9]+/gi, '-')}.png` });
    await ctx.close();
  }
}

async function phonePart(browser, errors) {
  const label = 'phone-382';
  const vp = { width: 382, height: 678 };
  const { ctx, page } = await newPage(browser, TOUCH(vp), null, errors, { host: false });
  await page.evaluate(() => window.splitManager.expose.openOverlay());
  await sleep(600);
  await setExpose(page, DEFAULTS);
  await sleep(1200);
  const v = await view(page);
  check(`${label}: compact, one row ≤ ${HEADER_MAX}px (measured ${v.head?.h}px), filter and button only`,
    v.compact && v.head.h <= HEADER_MAX && onlyFieldAndButton(v), JSON.stringify({ head: v.head, kids: v.headKids }));
  check(`${label}: ${v.layout} rows of tiles fill the grid (tile ${v.tileW}×${v.tileH})`, rowsFill(v), JSON.stringify({ tileH: v.tileH, grid: v.grid }));
  // The tiles leave only the 10 px padding of backdrop: the header's × is the way out.
  const xr = await page.evaluate(() => { const b = window.splitManager.expose.shadowRoot.querySelector('.head .ex-close'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, name: b.getAttribute('aria-label') }; });
  check(`${label}: a × "Close Exposé" in the header (${xr?.w}×${xr?.h}), inside the screen`, !!xr && xr.name === 'Close Exposé' && xr.x < vp.width && xr.y < 40, JSON.stringify(xr));
  check(`${label}: phone-sized, 3×3 (adaptive) lays out 2×2 (layout ${v.layout}, ${v.perRow} per row)`,
    v.density === 3 && v.layout === '2x2' && v.perRow === 2, JSON.stringify({ density: v.density, layout: v.layout, perRow: v.perRow }));
  const before = await fullHeaderView(page);
  check(`${label}: taller tiles and more tile area than the full header (header ${before.head?.h}→${v.head?.h}px, tile height ${before.tileH}→${v.tileH}px, visible tile area ${before.area}→${v.area}px², whole rows ${before.fullRows}→${v.fullRows})`,
    v.area > before.area && v.head.h < before.head.h && v.fullRows >= before.fullRows,
    JSON.stringify({ before: [before.head?.h, before.tileH, before.area, before.fullRows, before.layout, before.grid], after: [v.head?.h, v.tileH, v.area, v.fullRows, v.layout, v.grid] }));
  await page.locator('tmuxtogo-expose .opts').tap();
  await sleep(500);
  const s = await view(page);
  check(`${label}: the sheet fits the 382 px screen`, s.sheet && inside(s.sheetRect, { x: 0, y: 0, r: vp.width, b: vp.height }), JSON.stringify(s.sheetRect));
  await page.keyboard.press('Escape');
  await sleep(400);
  const w0 = await page.evaluate(() => window.splitManager.focusedUnit.layout?.activeWindowId);
  const xb = await page.evaluate(() => { const r = window.splitManager.expose.shadowRoot.querySelector('.head .ex-close').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.touchscreen.tap(xb.x, xb.y);
  await sleep(700);
  const closed = await page.evaluate(() => ({ open: window.splitManager.expose.open, win: window.splitManager.focusedUnit.layout?.activeWindowId }));
  check(`${label}: a tap on the × closes Exposé and picks nothing`, !closed.open && closed.win === w0, JSON.stringify({ w0, closed }));
  await page.screenshot({ path: `${SHOTS}/expose-compact-phone-open.png` });
  await ctx.close();
}

async function deskPart(browser, errors) {
  const label = 'desk-1400';
  const opts = { viewport: { width: 1400, height: 900 } };
  const look = async (baseline) => {
    const { ctx, page } = await newPage(browser, opts, null, errors, { host: false, baseline });
    await page.evaluate(() => window.splitManager.expose.openOverlay());
    await sleep(600);
    await setExpose(page, DEFAULTS);
    await sleep(1500);
    const v = await view(page);
    const struct = await page.evaluate(() => {
      const head = window.splitManager.expose.shadowRoot.querySelector('.head');
      const walk = (el) => `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).trim().split(/\s+/).join('.') : ''}[${[...el.children].map(walk).join(',')}]`;
      return walk(head) + '|' + head.textContent.replace(/\s+/g, ' ').trim();
    });
    // The backdrop is translucent over live terminals: make it opaque in both runs so
    // only the header's own pixels are compared.
    await page.evaluate(() => {
      const b = window.splitManager.expose.shadowRoot.querySelector('.backdrop');
      b.style.background = '#10142a'; b.style.backdropFilter = 'none';
    });
    await sleep(300);
    const png = await page.screenshot({ path: `${SHOTS}/expose-compact-desk-head-${baseline ? 'base' : 'now'}.png`, clip: { x: v.head.x, y: v.head.y, width: v.head.w, height: v.head.h } });
    await ctx.close();
    return { v, struct, png };
  };
  const now = await look(null);
  const v = now.v;
  check(`${label}: the full header (not compact), header ${v.head?.h}px`, !v.compact && !v.opts && !v.field, JSON.stringify({ compact: v.compact, opts: v.opts, field: v.field }));
  check(`${label}: … with the same parts as before: title, count, type hint, key hints, spacer, Show, Search, Grid, Sort`,
    JSON.stringify(v.headAll) === JSON.stringify(['title', '', 'typehint', '', 'spacer', 'sort', 'sort', 'sort', 'sort'])
    && JSON.stringify(v.labels) === JSON.stringify(['Show', 'Search', 'Grid', 'Sort']) && v.keyHint, JSON.stringify(v.headAll));
  check(`${label}: the full header's tiles are pages of the tile grid too: ${v.layout} rows fill the page (tile ${v.tileW}×${v.tileH})`, rowsFill(v), JSON.stringify({ tileH: v.tileH, grid: v.grid, headH0: v.headH0 }));
  check(`${label}: over the whole window 3×3 stays 3×3 (layout ${v.layout}, ${v.perRow} per row)`,
    v.layout === '3x3' && v.perRow === 3, JSON.stringify({ layout: v.layout, perRow: v.perRow }));
  if (process.env.EXPOSE_BASELINE) {
    const base = await look(process.env.EXPOSE_BASELINE);
    check(`${label}: the header's element structure and text equal the baseline component's`, base.struct === now.struct,
      now.struct === base.struct ? '' : `\n  now ${now.struct}\n  was ${base.struct}`);
    check(`${label}: the header is pixel-identical to the baseline component's (${now.png.length} vs ${base.png.length} bytes, ${v.head.w}×${v.head.h} vs ${base.v.head.w}×${base.v.head.h})`,
      Buffer.compare(now.png, base.png) === 0 && base.v.head.h === v.head.h);
    check(`${label}: the tiles are the same size as with the baseline (${v.tileW}×${v.tileH} vs ${base.v.tileW}×${base.v.tileH})`, base.v.tileH === v.tileH && base.v.tileW === v.tileW);
  } else {
    console.log('note  EXPOSE_BASELINE not set: pixel comparison with the baseline component skipped');
  }
}

// ---- compact tiles: the Pinned / Last used tile (tile-label.js) and its scrub ------

const { execFileSync } = require('child_process');
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', '/tmp/wt.sock', ...args], { encoding: 'utf8' });
const tmuxWin = (sess) => { try { return tmux('display', '-p', '-t', `${sess}:`, '#{window_id}').trim(); } catch (e) { return ''; } };
const sizes = {};

// One tile of a component, as drawn: its box, its picture, its label line.
const TILE_LOOK = (root, tileSel, frameSel) => {
  const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none'; };
  const tiles = [...root.querySelectorAll(tileSel)].filter(vis);
  const t = tiles[0];
  if (!t) return null;
  const lab = t.querySelector('.plabel');
  const cs = lab ? getComputedStyle(lab) : null;
  const ts = getComputedStyle(t);
  const idx = lab?.querySelector('.idx');
  return {
    n: tiles.length, tileH: t.offsetHeight, tileW: t.offsetWidth, frameH: t.querySelector(frameSel)?.offsetHeight || 0,
    labelH: lab && vis(lab) ? lab.offsetHeight : 0,
    font: cs ? `${cs.fontSize} ${cs.fontFamily} ${cs.lineHeight} pad ${cs.padding} gap ${cs.gap}` : '',
    // The Pinned tile's label is two lines (name above the controls, c7e9ee0): its line height,
    // padding and gap differ on purpose. The face is what must match.
    face: cs ? `${cs.fontSize} ${cs.fontFamily}` : '',
    idxFont: idx ? `${getComputedStyle(idx).fontSize} ${getComputedStyle(idx).color}` : '',
    border: `${ts.borderTopWidth} ${ts.borderRadius}`,
    dot: vis(lab?.querySelector('.pwork.stoplight')),
    labelText: lab && vis(lab) ? lab.innerText.replace(/\s+/g, ' ').trim() : '',
  };
};
const exTile = (page) => page.evaluate(`(${TILE_LOOK})(window.splitManager.expose.shadowRoot, '.grid .tile', '.tile-frame')`);
const pinTile = (page) => page.evaluate(`(${TILE_LOOK})(window.splitManager.pip.shadowRoot, '.ptile', '.pframe')`);
const luTile = (page) => page.evaluate(`(${TILE_LOOK})(window.splitManager.lastUsedPanel.shadowRoot, '.ptile', '.pframe')`);
// Exposé's tiles with the full view's two-part label (the "before"): the compact tiles
// switched off for one measurement.
const fullLabelTile = (page) => page.evaluate(() => {
  const ex = window.splitManager.expose;
  ex.removeAttribute('compact-tiles');
  const t = ex.shadowRoot.querySelector('.grid .tile');
  const out = { tileH: t?.offsetHeight || 0, frameH: t?.querySelector('.tile-frame')?.offsetHeight || 0, labelH: t?.querySelector('.tile-label')?.offsetHeight || 0 };
  ex.setAttribute('compact-tiles', '');
  return out;
});
// The labels on Exposé's tiles: none of the full view's, every one a single line.
const exLabels = (page) => page.evaluate(() => {
  const sr = window.splitManager.expose.shadowRoot;
  const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none'; };
  const tiles = [...sr.querySelectorAll('.grid .tile')];
  return {
    compactTiles: window.splitManager.expose.hasAttribute('compact-tiles'),
    oldShown: tiles.filter((t) => vis(t.querySelector('.tile-label'))).length,
    cornerDots: tiles.filter((t) => vis(t.querySelector('.tile-work'))).length,
    newShown: tiles.filter((t) => vis(t.querySelector('.plabel'))).length,
    oneLine: tiles.every((t) => { const l = t.querySelector('.plabel'); if (!vis(l)) return false; const lh = parseFloat(getComputedStyle(l).fontSize) * 1.6; return l.offsetHeight - 10 <= lh && l.scrollHeight <= l.offsetHeight + 1; }),
    names: tiles.map((t) => t.getAttribute('aria-label')),
    roles: tiles.every((t) => t.getAttribute('role') === 'button'),
    n: tiles.length,
  };
});
const state = (page) => page.evaluate(() => {
  const m = window.splitManager, u = m.focusedUnit;
  return {
    open: m.expose.open, region: m.expose.region,
    previewing: m.hover._active?.windowId || '', target: m.hover.windowId, source: m.hover.source,
    held: !!m.hover.activeUnit && m.hover.activeUnit === u,
    win: u.layout?.activeWindowId || '', sess: u.layout?.sessionName || '',
    // The tile under a scrubbing finger: its tile-grid cell is .tg-over.
    ringed: [...m.expose.shadowRoot.querySelectorAll('.grid .tg-over > .tile')].map((t) => t.dataset.window),
    picks: window.__picks || 0,
  };
});
async function waitState(page, pred, ms = 5000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) { s = await state(page); if (pred(s)) return s; await sleep(100); }
  return s;
}
const exTileAt = (page, id) => page.evaluate((id) => {
  const ex = window.splitManager.expose;
  const t = ex.shadowRoot.querySelector(`.grid .tile[data-window="${id}"]`);
  if (!t) return null;
  // Turn to the tile's page of the tile grid (at once: no smooth scroll to wait for).
  const pg = t.closest('.tg-cell')?.dataset.page;
  if (pg != null && ex._view) ex._view.goPage(Number(pg), false);
  const r = t.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, id);
const countPicks = (page) => page.evaluate(() => {
  const m = window.splitManager;
  window.__picks = 0;
  if (m.__picksWrapped) return;
  const o = m.goToWindow.bind(m);
  m.goToWindow = (...a) => { window.__picks += 1; return o(...a); };
  m.__picksWrapped = true;
});
// Windows the focused view is not showing, by name where there is one.
// visible: only tiles wholly on the shown page, so a scrub across them never turns the
// page under the finger (3×3 (adaptive) shows 3×2 in a half).
const others = (page, names, visible = false) => page.evaluate(([names, visible]) => {
  const m = window.splitManager, home = m.focusedUnit.layout.activeWindowId;
  const sr = m.expose.shadowRoot;
  const g = (sr.querySelector('.grid .tg-scroller') || sr.querySelector('.grid')).getBoundingClientRect();
  const inView = (t) => { const r = t.getBoundingClientRect(); return r.top >= g.top - 1 && r.bottom <= g.bottom + 1 && r.left >= g.left - 1 && r.right <= g.right + 1; };
  const tiles = [...m.expose.shadowRoot.querySelectorAll('.grid .tile')].filter((t) => t.dataset.window.startsWith('@')
    && !m.units.some((u) => u.layout?.activeWindowId === t.dataset.window) && (!visible || inView(t)));
  const out = [];
  for (const n of names) {
    const t = tiles.find((x) => (x.getAttribute('aria-label') || '').includes(`: ${n},`) && !out.includes(x.dataset.window));
    if (t) out.push(t.dataset.window);
  }
  for (const t of tiles) if (out.length < names.length && !out.includes(t.dataset.window)) out.push(t.dataset.window);
  return { home, ids: out };
}, [names, visible]);
async function tDown(cdp, p) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }); }
async function tSlide(cdp, from, to, steps = 10) {
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(from.x + (to.x - from.x) * i / steps), y: Math.round(from.y + (to.y - from.y) * i / steps) }] });
    await sleep(16);
  }
}
async function tUp(cdp) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }

async function tilesPart(browser, errors) {
  const label = 'tiles-585';
  // A long window name, as agents' windows have: the full view's label wraps it.
  try { tmux('rename-window', '-t', 'scratch:2', 'claude review the capture cache delta path and its tests'); } catch (e) { /* no such window */ }
  const { ctx, page } = await newPage(browser, TOUCH(PROPPED.vp), PROPPED.profile, errors);
  const cdp = await ctx.newCDPSession(page);
  // The Pinned and Last used tiles in the same region, for the comparison.
  await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    for (const w of (l.windows || []).slice(0, 4)) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
  });
  await cmd(page, 'showPanel', 'preview');
  await sleep(1500);
  const pin = await pinTile(page);
  await cmd(page, 'showPanel', 'lastUsed');
  await sleep(1500);
  const lu = await luTile(page);
  await cmd(page, 'showPanel', 'expose');
  await sleep(600);
  await setExpose(page, DEFAULTS);
  await sleep(1500);
  const ex = await exTile(page);
  const before = await fullLabelTile(page);
  sizes['585x421'] = { before, ex, pin, lu };
  const L = await exLabels(page);
  check(`${label}: compact tiles: no two-part label and no corner dot on any tile; every tile has the one-line label`,
    L.compactTiles && L.oldShown === 0 && L.cornerDots === 0 && L.newShown === L.n && L.oneLine, JSON.stringify({ ...L, names: undefined }));
  check(`${label}: …with the stoplight, the index and the name ("${ex.labelText}")`, ex.dot && /^\d+ \S/.test(ex.labelText), JSON.stringify(ex));
  // What is meant to match: ONE label line in the same font, index font and border as
  // the Pinned and Last used tiles, and the Last used tile's height. Exposé's tiles have no
  // "⋯" (a tap picks, a finger scrubs), so their strip stays one line high; the Pinned
  // tile's strip is taller on a touch screen only because its "⋯" keeps 44 px (ed0e9b7).
  check(`${label}: the label line is the Pinned and Last used tiles' (${ex.labelH}px = Last used ${lu?.labelH}px, Pinned ${pin?.labelH}px with its "⋯"; ${ex.font}; index ${ex.idxFont}; border ${ex.border})`,
    !!pin && !!lu && ex.labelH === lu.labelH && pin.labelH >= ex.labelH && ex.face === pin.face && ex.font === lu.font
    && ex.idxFont === pin.idxFont && ex.border === pin.border,
    JSON.stringify({ ex: [ex.labelH, ex.font, ex.idxFont, ex.border], pin: pin && [pin.labelH, pin.font, pin.idxFont, pin.border], lu: lu && [lu.labelH, lu.font, lu.idxFont, lu.border] }));
  check(`${label}: the picture took the old label's room (tile ${before.tileH}→${ex.tileH}px, picture ${before.frameH}→${ex.frameH}px, label ${before.labelH}→${ex.labelH}px; Pinned ${pin?.tileW}×${pin?.tileH} picture ${pin?.frameH}, Last used ${lu?.tileW}×${lu?.tileH} picture ${lu?.frameH})`,
    ex.frameH > before.frameH && ex.tileH - ex.frameH === lu.tileH - lu.frameH, JSON.stringify({ before, ex: [ex.tileH, ex.frameH], pin: pin && [pin.tileH, pin.frameH], lu: lu && [lu.tileH, lu.frameH] }));
  const longName = await page.evaluate(() => {
    const ex = window.splitManager.expose;
    const t = [...ex.shadowRoot.querySelectorAll('.grid .tile')].find((x) => (x.getAttribute('aria-label') || '').includes('claude review'));
    if (!t) return null;
    const now = { label: t.querySelector('.plabel').offsetHeight, frame: t.querySelector('.tile-frame').offsetHeight, text: t.querySelector('.plabel .name').textContent };
    ex.removeAttribute('compact-tiles');
    const was = { label: t.querySelector('.tile-label').offsetHeight, frame: t.querySelector('.tile-frame').offsetHeight };
    ex.setAttribute('compact-tiles', '');
    return { now, was };
  });
  sizes['585x421 long name'] = longName && { before: { tileH: ex.tileH, frameH: longName.was.frame, labelH: longName.was.label }, ex: { tileH: ex.tileH, frameH: longName.now.frame, labelH: longName.now.label } };
  check(`${label}: a long window name: the full view's label wraps to ${longName?.was.label}px (picture ${longName?.was.frame}px); the one-line label stays ${longName?.now.label}px ("${longName?.now.text}", ellipsised; picture ${longName?.now.frame}px)`,
    !!longName && longName.now.label === ex.labelH && longName.was.label > longName.now.label && longName.now.frame > longName.was.frame, JSON.stringify(longName));
  // The same region drawn with the full view's tiles, for the before/after pair.
  await page.evaluate(() => window.splitManager.expose.removeAttribute('compact-tiles'));
  await sleep(400);
  await page.screenshot({ path: `${SHOTS}/expose-tiles-region-before.png`, clip: { x: 0, y: 496, width: 585, height: 421 } });
  await page.evaluate(() => window.splitManager.expose.setAttribute('compact-tiles', ''));
  await sleep(400);
  check(`${label}: tiles are buttons named in full ("${L.names[0]}")`, L.roles && L.names.every((n) => n && /^\S+: .+, /.test(n)), JSON.stringify(L.names.slice(0, 3)));
  await page.screenshot({ path: `${SHOTS}/expose-tiles-region.png`, clip: { x: 0, y: 496, width: 585, height: 421 } });

  await page.evaluate(() => { window.splitManager.expose._view?.goPage(0, false); });
  const { home, ids } = await others(page, ['tests', 'shell', 'server'], true);
  const [A, B, C] = ids;
  let s = await state(page);
  const sess0 = s.sess, tmux0 = tmuxWin(sess0);
  await countPicks(page);

  // ---- scrub: hold on B → B previews; slide to C → C; lift → nothing picked ----
  const pb = await exTileAt(page, B), pc = await exTileAt(page, C);
  await tDown(cdp, pb);
  await sleep(500);
  s = await waitState(page, (x) => x.previewing === B && x.held);
  check(`${label}: a finger held on B previews B in the terminal, B ringed`, s.previewing === B && s.held && s.source === 'expose' && JSON.stringify(s.ringed) === JSON.stringify([B]), JSON.stringify(s));
  check(`${label}: …a preview is not a switch: tmux and the view stay on ${home}`, tmuxWin(sess0) === tmux0 && s.win === home && s.picks === 0, JSON.stringify({ tmux: tmuxWin(sess0), tmux0, s }));
  await page.screenshot({ path: `${SHOTS}/expose-tiles-scrub.png` });
  await tSlide(cdp, pb, pc);
  s = await waitState(page, (x) => x.previewing === C && x.held);
  check(`${label}: slide on to C — C previews, C ringed`, s.previewing === C && JSON.stringify(s.ringed) === JSON.stringify([C]), JSON.stringify(s));
  await tUp(cdp);
  await sleep(1200);
  s = await state(page);
  check(`${label}: lifting ends the look — no preview, nothing picked, the view and tmux on ${home}, Exposé open`,
    !s.previewing && !s.held && !s.target && s.picks === 0 && s.win === home && tmuxWin(sess0) === tmux0 && s.open && s.ringed.length === 0, JSON.stringify(s));
  // A slide with no hold: across the pages' flow it is a look at once; along it, the pages'
  // own pan (item 252: they scroll freely, no flick) and no look.
  const pa = await exTileAt(page, A);
  const flowAx = await page.evaluate(() => window.splitManager.expose._view?.axis || 'y');
  const along = flowAx === 'x' ? Math.abs(pb.x - pa.x) >= Math.abs(pb.y - pa.y) : Math.abs(pb.y - pa.y) >= Math.abs(pb.x - pa.x);
  await tDown(cdp, pa);
  await sleep(60);
  await tSlide(cdp, pa, pb);
  s = along ? (await sleep(500), await state(page)) : await waitState(page, (x) => x.previewing === B && x.held);
  const slid = s;
  await tUp(cdp);
  await sleep(1200);
  s = await state(page);
  if (along) check(`${label}: a slide from A to B along the flow pans, previews nothing, and its lift picks nothing`, !slid.previewing && !s.previewing && s.picks === 0 && s.win === home, JSON.stringify({ slid, s }));
  else check(`${label}: a slide from A onto B (across the flow) previews B at once, and its lift picks nothing`, slid.previewing === B && !s.previewing && s.picks === 0 && s.win === home, JSON.stringify({ slid, s }));

  // ---- a quick tap picks, Exposé stays ----
  await page.touchscreen.tap(pa.x, pa.y);
  s = await waitState(page, (x) => x.win === A, 4000);
  await sleep(500);
  s = await state(page);
  check(`${label}: a quick tap on A picks it (view ${s.win}, tmux ${tmuxWin(s.sess)}), one pick, Exposé stays in the region`,
    s.win === A && tmuxWin(s.sess) === A && s.picks === 1 && s.open && s.region && !s.held, JSON.stringify(s));

  // The filter still filters.
  const total = (await view(page)).tiles;
  await page.locator('tmuxtogo-expose .filter-field').tap();
  await page.keyboard.type('tests');
  await sleep(600);
  const f = await view(page);
  check(`${label}: the filter field still filters (${total} → ${f.tiles})`, f.tiles >= 1 && f.tiles < total, JSON.stringify({ total, tiles: f.tiles }));
  await page.keyboard.press('Escape');
  await ctx.close();

  // ---- 585×377: the host's toolbar row across the region's top ----
  {
    const { ctx: c2, page: p2 } = await newPage(browser, TOUCH(PROPPED.vp), { ...PROPPED.profile, toolbarPlace: 'panel' }, errors);
    await p2.evaluate(() => {
      const m = window.splitManager, l = m.focusedUnit.layout;
      for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
      for (const w of (l.windows || []).slice(0, 4)) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    });
    await cmd(p2, 'showPanel', 'preview');
    await sleep(1500);
    const pin2 = await pinTile(p2);
    await cmd(p2, 'showPanel', 'lastUsed');
    await sleep(1500);
    const lu2 = await luTile(p2);
    await cmd(p2, 'showPanel', 'expose');
    await sleep(600);
    await setExpose(p2, DEFAULTS);
    await sleep(1500);
    const v = await view(p2);
    const ex2 = await exTile(p2);
    const b2 = await fullLabelTile(p2);
    sizes['585x377'] = { before: b2, ex: ex2, pin: pin2, lu: lu2 };
    check(`tiles-585x377: Exposé ${v.backdrop?.w}×${v.backdrop?.h}; picture ${b2.frameH}→${ex2.frameH}px (tile ${ex2.tileH}px), label ${ex2.labelH}px = Last used ${lu2?.labelH}px (Pinned ${pin2?.labelH}px with its "⋯"), same font`,
      v.backdrop?.h === 377 && ex2.frameH > b2.frameH && ex2.labelH === lu2?.labelH && (pin2?.labelH || 0) >= ex2.labelH && ex2.face === pin2?.face, JSON.stringify({ box: v.backdrop, b2, ex2, pin2, lu2 }));
    await c2.close();
  }
}

// The closed phone: a tap picks and closes; a held finger previews and lifting picks nothing.
async function phoneTilesPart(browser, errors) {
  const label = 'tiles-382';
  const vp = { width: 382, height: 678 };
  const { ctx, page } = await newPage(browser, TOUCH(vp), null, errors, { host: false });
  const cdp = await ctx.newCDPSession(page);
  await page.evaluate(() => window.splitManager.expose.openOverlay());
  await sleep(600);
  await setExpose(page, DEFAULTS);
  await sleep(1500);
  const ex = await exTile(page);
  const before = await fullLabelTile(page);
  sizes['382x678'] = { before, ex };
  const L = await exLabels(page);
  check(`${label}: compact tiles with the one-line label; picture ${before.frameH}→${ex.frameH}px (tile ${ex.tileH}px, label ${before.labelH}→${ex.labelH}px)`,
    L.compactTiles && L.oldShown === 0 && L.newShown === L.n && L.oneLine && ex.frameH > before.frameH, JSON.stringify({ L: { ...L, names: undefined }, before, ex }));
  const { home, ids } = await others(page, ['tests', 'shell']);
  const [A, B] = ids;
  await countPicks(page);
  const pb = await exTileAt(page, B);
  await tDown(cdp, pb);
  await sleep(500);
  let s = await waitState(page, (x) => x.target === B, 3000);
  const held = s;
  await tUp(cdp);
  await sleep(1000);
  s = await state(page);
  check(`${label}: a held finger previews B (behind Exposé) and its lift picks nothing; Exposé stays open`,
    held.target === B && held.ringed.includes(B) && !s.target && s.picks === 0 && s.open && s.win === home, JSON.stringify({ held, s }));
  await page.screenshot({ path: `${SHOTS}/expose-tiles-phone.png` });
  const pa = await exTileAt(page, A);
  await page.touchscreen.tap(pa.x, pa.y);
  s = await waitState(page, (x) => !x.open && x.win === A, 4000);
  check(`${label}: a quick tap picks A and closes Exposé`, !s.open && s.win === A && tmuxWin(s.sess) === A && s.picks === 1, JSON.stringify(s));
  await ctx.close();
}

// A mouse on a desktop: the full view's tiles, unchanged; one click picks and closes.
async function deskTilesPart(browser, errors) {
  const label = 'tiles-1400';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 900 } }, null, errors, { host: false });
  await page.evaluate(() => window.splitManager.expose.openOverlay());
  await sleep(600);
  await setExpose(page, DEFAULTS);
  await sleep(1500);
  const L = await exLabels(page);
  const cornerDots = L.cornerDots;
  check(`${label}: a mouse: no compact tiles — the two-part labels (${L.oldShown}/${L.n}) and the corner dots, no one-line label`,
    !L.compactTiles && L.oldShown === L.n && cornerDots === L.n && L.newShown === 0, JSON.stringify({ ...L, names: undefined }));
  const { ids } = await others(page, ['tests', 'shell']);
  const p1 = await exTileAt(page, ids[1]);
  await page.mouse.move(p1.x, p1.y, { steps: 4 });
  await sleep(500);
  const cur = await page.evaluate(() => window.splitManager.expose.shadowRoot.querySelector('.tile.cursor')?.dataset.window);
  let s = await state(page);
  check(`${label}: hover moves the cursor onto the tile and previews nothing (as before)`, cur === ids[1] && !s.target, JSON.stringify({ cur, s }));
  const p0 = await exTileAt(page, ids[0]);
  await page.mouse.click(p0.x, p0.y);
  s = await waitState(page, (x) => !x.open && x.win === ids[0], 3000);
  check(`${label}: one click picks the window and closes Exposé`, !s.open && s.win === ids[0], JSON.stringify(s));
  await ctx.close();
}

// The software keyboard up over Exposé (the user, 2026-11-18): the grid takes the visible
// part, expose-density.js gridShape `covered`. The seam is window.visualViewport, which the
// page already reads for the keyboard (keyboard-follow.js keyboardUp): a fake whose height
// we set, then a resize event.
async function keyboardPart(browser, errors) {
  for (const [label, vp, profile, covered, down, up, grid] of [
    ['kbd closed-portrait-382', { width: 382, height: 678 }, CLOSED, 300, '2x2', '2x2', 3],
    ['kbd open-landscape-951', { width: 951, height: 669 }, null, 270, '3x3', '3x2', 3],
    ['kbd fixed-2x2-951', { width: 951, height: 669 }, null, 270, '2x2', '2x2', 2],
  ]) {
    const { ctx, page } = await newPage(browser, TOUCH(vp), profile, errors, { host: !!profile });
    await page.evaluate((h) => {
      const t = new EventTarget();
      const fake = Object.assign(t, { height: h, offsetTop: 0, offsetLeft: 0, scale: 1, width: innerWidth });
      Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
    }, vp.height);
    await page.evaluate(() => window.splitManager.expose.openOverlay());
    await sleep(600);
    await setExpose(page, { ...DEFAULTS, grid });
    await sleep(1000);
    const v0 = await view(page);
    check(`${label}: keyboard down lays out ${down} (layout ${v0.layout})`, v0.layout === down, JSON.stringify({ layout: v0.layout }));
    await page.evaluate((h) => { window.visualViewport.height = h; window.visualViewport.dispatchEvent(new Event('resize')); }, vp.height - covered);
    await sleep(1000);
    const v1 = await view(page);
    const rowsWant = Number(up[2]);
    const bottom = await page.evaluate(() => {
      const g = window.splitManager.expose.renderRoot.querySelector('.grid');
      const r = g.getBoundingClientRect();
      return { bottom: r.bottom, kids: g.children.length };
    });
    check(`${label}: keyboard up (${covered}px) lays out ${up} (layout ${v1.layout}, ${v1.perRow} per row)`, v1.layout === up, JSON.stringify({ layout: v1.layout, perRow: v1.perRow }));
    check(`${label}: the grid ends above the keyboard (grid bottom ${Math.round(bottom.bottom)} <= ${vp.height - covered})`, bottom.bottom <= vp.height - covered + 1, JSON.stringify(bottom));
    await page.screenshot({ path: `${SHOTS}/expose-kbd-${vp.width}x${vp.height}-g${grid}.png` });
    await page.evaluate((h) => { window.visualViewport.height = h; window.visualViewport.dispatchEvent(new Event('resize')); }, vp.height);
    await sleep(1000);
    const v2 = await view(page);
    check(`${label}: keyboard down again returns to ${down} (layout ${v2.layout})`, v2.layout === down, JSON.stringify({ layout: v2.layout }));
    await ctx.close();
  }
}

// The keyboard counted ONCE in an app that already cleared it (the user's phone, 2026-11-18:
// the tiles were squashed into a 20 px strip). Two hosted shapes: the host insets the page
// by the keyboard's height while the page still spans the screen (the visualViewport shrinks
// as well), and the host resizes the page itself to the area above the keyboard (the
// visualViewport equals it). Either way the tiles fill what shows.
async function hostedKeyboardPart(browser, errors) {
  const KB = 300;
  for (const [label, vp, shortened, profile] of [
    ['hosted-inset', { width: 382, height: 678 }, false, { ...CLOSED, insets: { top: 0, right: 0, bottom: KB, left: 0 } }],
    ['hosted-lifted', { width: 382, height: 678 }, true, CLOSED],
  ]) {
    const { ctx, page } = await newPage(browser, TOUCH(vp), profile, errors, { host: true });
    const area = vp.height - KB;
    if (shortened) await page.setViewportSize({ width: vp.width, height: area });
    await page.evaluate((h) => {
      const t = new EventTarget();
      const fake = Object.assign(t, { height: h, offsetTop: 0, offsetLeft: 0, scale: 1, width: innerWidth });
      Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
      fake.dispatchEvent(new Event('resize'));
    }, area);
    await page.evaluate(() => window.splitManager.expose.openOverlay());
    await sleep(600);
    await setExpose(page, DEFAULTS);
    await sleep(1000);
    const v = await page.evaluate(() => {
      const g = window.splitManager.expose.renderRoot.querySelector('.grid');
      const r = g.getBoundingClientRect();
      const tiles = [...g.children].map((c) => Math.round(c.getBoundingClientRect().height));
      return { bottom: r.bottom, gridH: r.height, tiles, layout: window.splitManager.expose.layout };
    });
    check(`${label}: 2x2 with the keyboard up (layout ${v.layout})`, v.layout === '2x2', JSON.stringify(v));
    check(`${label}: tiles fill the box, not a strip (grid ${Math.round(v.gridH)} px, tiles ${v.tiles.slice(0, 4)})`, v.gridH > 200 && v.tiles.length > 0 && v.tiles.slice(0, 4).every((h) => h > 80), JSON.stringify(v));
    check(`${label}: the grid ends above the keyboard (${Math.round(v.bottom)} <= ${area})`, v.bottom <= area + 1, JSON.stringify(v));
    await page.screenshot({ path: `${SHOTS}/expose-kbd-${label}.png` });
    await ctx.close();
  }
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  const only = process.env.PARTS ? process.env.PARTS.split(',') : null;
  const parts = [['region', regionPart], ['hosted', hostedPart], ['halftall', halfTallPart], ['small', smallPart], ['keyboard', keyboardPart], ['hostedkbd', hostedKeyboardPart], ['camera', cameraPart], ['phone', phonePart], ['desk', deskPart],
    ['tiles', tilesPart], ['phonetiles', phoneTilesPart], ['desktiles', deskTilesPart]];
  for (const [name, fn] of parts) {
    if (only && !only.includes(name)) continue;
    try { await fn(browser, errors); } catch (e) { check(`${name}: ran without throwing`, false, String(e && e.stack || e)); }
  }
  for (const [k, v] of Object.entries(sizes)) {
    const f = (t) => (t ? `tile ${t.tileW || ''}${t.tileW ? '×' : ''}${t.tileH} picture ${t.frameH} label ${t.labelH}` : '-');
    console.log(`size  ${k}: Exposé before (two-part label) tile ${v.before.tileH} picture ${v.before.frameH} label ${v.before.labelH} | Exposé now ${f(v.ex)} | Pinned ${f(v.pin)} | Last used ${f(v.lu)}`);
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();

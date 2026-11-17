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
//       same store write as setSetting with the same value; Grid 2×2 gives 2 tiles per
//       row and taller tiles behind the open sheet; Sort reorders (the grid rebuilds);
//     • the dot: none at defaults; Show 'Working' draws it; Reset clears it and writes
//       statusFilter 'all';
//     • × closes; Escape closes; a tap on a tile outside closes it and does not pick
//       the tile;
//     • typing in the filter field filters the tiles.
//   hosted-585   the same with hostSettings ['expose']: hello lists openSettings; a tap
//     on the options button posts { type: 'openSettings', group: 'expose' } and opens
//     no sheet; with nobody answering the request, the in-page sheet opens instead.
//   phone-382    382×678 touch, no host, Exposé over the whole screen: compact, one row,
//     the sheet fits the screen's width; tiles taller than with the full header.
//   desk-1400    1400×900 mouse, no host: the full header, unchanged — the same element
//     structure as before (title, count, type hint, key hints, spacer, Show, Search,
//     Grid, Sort), no options button, no field; with EXPOSE_BASELINE=<path in /src> (the
//     component as it was) a second context serves it and the header must match pixel
//     for pixel.
//
// BREAK=nocompact serves the component never compact; BREAK=rows serves it without the
// measured tile rows; BREAK=host serves host-bridge.js without the openSettings answer;
// BREAK=swallow serves the component letting the outside tap pick the tile. Each must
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
  window.webkit = { messageHandlers: { webtmuxHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__webtmuxHostInit = { v: 1, profile };
};

// Every settings.set the page makes, and the shared store on window.
const RECORDER = `
import { stateStore as __wtStore } from './state-store.js';
window.__wtStore = __wtStore;
window.__wtSettingsCalls = [];
{ const __set = settings.set.bind(settings);
  settings.set = (id, value, o) => { window.__wtSettingsCalls.push({ id, value, strict: !!(o && o.strict) }); return __set(id, value, o); }; }
`;

const BREAKS = {
  nocompact: ['/js/components/expose-overlay.js', [['    return exposeCompact({', '    return false && exposeCompact({']]],
  rows: ['/js/components/expose-overlay.js', [['    if (this.open && this._compact && grid.clientHeight > 0) {', '    if (false) {']]],
  host: ['/js/host-bridge.js', [['    if (bridge.openSettings(ev?.detail?.group)) ev.preventDefault?.();', '    /* BREAK=host */']]],
  swallow: ['/js/components/expose-overlay.js', [['    if (!this._swallowClick) return;', '    if (true) return;']]],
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
  await sleep(3500);
  return { ctx, page };
}

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.webtmuxHost?.command(n, a), [name, args]);
const calls = (page) => page.evaluate(() => window.__wtSettingsCalls || []);
const storeExpose = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__wtStore?.section('expose') || {})));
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
  const ex = document.querySelector('webtmux-expose');
  const sr = ex?.shadowRoot;
  const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), r: Math.round(r.right) }; };
  const vis = (el) => !!el && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== 'hidden';
  const head = sr?.querySelector('.head');
  const grid = sr?.querySelector('.grid');
  const gr = R(grid);
  const tiles = [...(sr?.querySelectorAll('.grid .tile') || [])].filter(vis);
  const top0 = tiles[0]?.offsetTop;
  const perRow = tiles.filter((t) => t.offsetTop === top0).length;
  // Layout size (offsetHeight): the cursor tile is drawn scaled up a little.
  const tileH = tiles[0] ? tiles[0].offsetHeight : 0;
  const tileW = tiles[0] ? tiles[0].offsetWidth : 0;
  // The tile area visible without scrolling (each tile clipped to the grid's box).
  let area = 0;
  if (gr) for (const t of tiles) {
    const r = t.getBoundingClientRect();
    const h = Math.max(0, Math.min(r.bottom, gr.b) - Math.max(r.top, gr.y));
    area += h * r.width;
  }
  const fullRows = gr ? new Set(tiles.filter((t) => t.getBoundingClientRect().bottom <= gr.b + 1).map((t) => t.offsetTop)).size : 0;
  const headKids = head ? [...head.children].filter(vis).map((c) => c.className || c.tagName.toLowerCase()) : [];
  const headAll = head ? [...head.children].map((c) => c.className) : [];
  const sheet = sr?.querySelector('.sheet');
  const opts = sr?.querySelector('.opts');
  const tip = sr?.querySelector('.wt-tip');
  return {
    open: !!ex?.open, region: !!ex?.region, density: ex?.density, compact: !!head?.classList.contains('compact'),
    head: R(head), backdrop: R(sr?.querySelector('.backdrop')), grid: gr, headKids, headAll,
    labels: [...(sr?.querySelectorAll('.head .sort .lbl') || [])].filter(vis).map((l) => l.textContent.trim()),
    keyHint: [...(sr?.querySelectorAll('.head kbd') || [])].some(vis),
    field: vis(sr?.querySelector('.head .filter-field')), opts: vis(opts), optsRect: R(opts),
    optsName: opts?.getAttribute('aria-label') || null, optsId: opts?.id || null, optsPart: opts?.getAttribute('part') || null,
    dot: vis(sr?.querySelector('.opts .dot')),
    sheet: vis(sheet), sheetRect: R(sheet),
    sheetLabels: [...(sheet?.querySelectorAll('.sort .lbl') || [])].map((l) => l.textContent.trim()),
    tiles: tiles.length, perRow, tileH, tileW, area: Math.round(area), fullRows,
    keys: tiles.map((t) => t.dataset.key),
    autoRows: grid?.style.gridAutoRows || '',
    query: ex?._query ?? null,
    tip: !!tip && tip.classList.contains('show') && getComputedStyle(tip).opacity !== '0' && getComputedStyle(tip).display !== 'none',
  };
});
// Press a button in the open sheet by its row label and text.
const pressSheet = (page, group, text) => page.evaluate(([g, t]) => {
  const sr = document.querySelector('webtmux-expose')?.shadowRoot;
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
const onlyFieldAndButton = (v) => JSON.stringify(v.headKids) === JSON.stringify(['filter-field', 'count', 'opts'])
  && v.labels.length === 0 && !v.keyHint;
const rowsFill = (v) => {
  // N equal rows (gap 8) fill the grid's height to within a few px.
  const n = v.density;
  return v.grid && v.tileH > 0 && Math.abs(n * v.tileH + (n - 1) * 8 - v.grid.h) <= n + 2;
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
  check(`${label}: ${v.density} rows of tiles fill the grid (tile ${v.tileW}×${v.tileH}, grid ${v.grid?.h}px, rows ${v.autoRows})`,
    rowsFill(v) && v.grid.b >= reg.b - 12, JSON.stringify({ tileH: v.tileH, grid: v.grid, reg }));
  const before = await fullHeaderView(page);
  check(`${label}: taller tiles and more tile area than the full header (header ${before.head?.h}→${v.head?.h}px, tile height ${before.tileH}→${v.tileH}px, visible tile area ${before.area}→${v.area}px², whole rows ${before.fullRows}→${v.fullRows})`,
    !before.compact && v.tileH > before.tileH && v.area > before.area && v.head.h < before.head.h,
    JSON.stringify({ before: { head: before.head?.h, tileH: before.tileH, area: before.area, rows: before.fullRows }, after: { head: v.head?.h, tileH: v.tileH, area: v.area, rows: v.fullRows } }));
  await page.screenshot({ path: `${SHOTS}/expose-compact-region-closed.png`, clip: { x: reg.x, y: reg.y, width: reg.w, height: reg.h } });

  // ---- the sheet ----
  await page.locator('webtmux-expose .opts').tap();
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
      check(`${label}: Grid 2×2 in the sheet: 2 tiles per row, taller (${v0.tileH}→${v1.tileH}px), rows still fill the grid, sheet still open`,
        v0.perRow === 3 && v1.perRow === 2 && v1.tileH > v0.tileH && rowsFill(v1) && v1.sheet, JSON.stringify({ v0: [v0.perRow, v0.tileH], v1: [v1.perRow, v1.tileH, v1.autoRows], sheet: v1.sheet }));
    } else {
      check(`${label}: Sort in the sheet rebuilds the tiles behind the open sheet (${JSON.stringify(v0.keys.slice(0, 3))} → ${JSON.stringify(v1.keys.slice(0, 3))})`,
        rebuilds >= 1 && v1.sheet && v1.tiles === v0.tiles, JSON.stringify({ rebuilds, sheet: v1.sheet }));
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
  await page.locator('webtmux-expose .opts').tap();
  await sleep(300);
  await page.keyboard.press('Escape');
  await sleep(300);
  const c2 = await view(page);
  await page.locator('webtmux-expose .opts').tap();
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
    for (const t of sr.querySelectorAll('.grid .tile')) {
      const r = t.getBoundingClientRect();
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
  await page.locator('webtmux-expose .filter-field').tap();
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
  await page.locator('webtmux-expose .opts').tap();
  await sleep(600);
  const sent = (await msgs(page)).filter((m) => m.type === 'openSettings');
  const s = await view(page);
  check(`${label}: the options button posts {type:'openSettings', group:'expose'} and opens no sheet`,
    sent.length === 1 && JSON.stringify(sent[0]) === JSON.stringify({ type: 'openSettings', group: 'expose' }) && !s.sheet,
    JSON.stringify({ sent, sheet: s.sheet }));
  // Nobody answers (the request never reaches a listener): the page's own sheet instead.
  await page.evaluate(() => {
    const d = window.dispatchEvent.bind(window);
    window.dispatchEvent = (e) => (e?.type === 'webtmux-open-settings' ? true : d(e));
  });
  await page.locator('webtmux-expose .opts').tap();
  await sleep(600);
  const f = await view(page);
  const sent2 = (await msgs(page)).filter((m) => m.type === 'openSettings');
  check(`${label}: with no answer to the request, the button opens the in-page sheet`, f.sheet && sent2.length === 1, JSON.stringify({ sheet: f.sheet, sent: sent2.length }));
  await ctx.close();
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
  check(`${label}: ${v.density} rows of tiles fill the grid (tile ${v.tileW}×${v.tileH})`, rowsFill(v), JSON.stringify({ tileH: v.tileH, grid: v.grid }));
  const before = await fullHeaderView(page);
  check(`${label}: taller tiles and more tile area than the full header (header ${before.head?.h}→${v.head?.h}px, tile height ${before.tileH}→${v.tileH}px, visible tile area ${before.area}→${v.area}px², whole rows ${before.fullRows}→${v.fullRows})`,
    v.area > before.area && v.head.h < before.head.h && v.fullRows >= before.fullRows,
    JSON.stringify({ before: [before.head?.h, before.tileH, before.area, before.fullRows], after: [v.head?.h, v.tileH, v.area, v.fullRows] }));
  await page.locator('webtmux-expose .opts').tap();
  await sleep(500);
  const s = await view(page);
  check(`${label}: the sheet fits the 382 px screen`, s.sheet && inside(s.sheetRect, { x: 0, y: 0, r: vp.width, b: vp.height }), JSON.stringify(s.sheetRect));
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
  check(`${label}: tile rows from the CSS as before (no measured rows)`, v.autoRows === '', v.autoRows);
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

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  const only = process.env.PARTS ? process.env.PARTS.split(',') : null;
  const parts = [['region', regionPart], ['hosted', hostedPart], ['phone', phonePart], ['desk', deskPart]];
  for (const [name, fn] of parts) {
    if (only && !only.includes(name)) continue;
    try { await fn(browser, errors); } catch (e) { check(`${name}: ran without throwing`, false, String(e && e.stack || e)); }
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();

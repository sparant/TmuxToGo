// Shared fixture of the eight tile-grid behaviour drivers (item 233, phase 3):
//   verify-tilegrid-{layout,paging,headers,select,hover,scrub,edge,keys}.js
//
// Every tile / row surface of the page is opened through the fake host bridge in the poses the
// plan names, and each driver asks the SAME question of every one of them:
//
//   id             surface                                      pose (see POSES)
//   pinned-bar     Pinned, docked bar                           closed 382×678, no region
//   pinned-full    Pinned, full-screen grid (panelFull)         closed
//   pinned-book    Pinned in the panel region                   book   region 464×669 (tall)
//   pinned-propped Pinned in the panel region                   propped region 669×540 (wide)
//   last-book      Last used in the region                      book
//   last-propped   Last used in the region                      propped
//   expose-full    Exposé, full screen                          closed
//   expose-book    Exposé in the region                         book
//   expose-propped Exposé in the region                         propped
//   queue-book     Work Queue in the region                     book
//   recents        Recents strip (touch pans)                   closed
//
// The Windows sidebar is not a tile-grid surface any more (item 251, second pass, user
// 2026-12-01: "i used to see the entire window name and now i see fixed width and ... after
// that"): its own list is checked by verify-grid-flow.js, verify-sidebar-full-names.js,
// verify-sidebar-sections-overlap.js, verify-hold-scrub.js and verify-tap-arm.js. The
// 'sidebar' accessor branches below are unused.
//
// The target behaviour is the plan's (plan-tile-grid-233.md, Solution + the user's answers):
// flow along the long side (panels) / along the edge (bars), one tile size, fixed pages that snap
// with dots, headers repeated per page, edge pan = one page per zone entry, one hold time, a
// mouse previews, arrows and PageUp/PageDown walk the pages. The code today is the audit's
// (plan-artifacts/tile-grid-233/audit.md): every place it differs is a row of PENDING below.
//
// PENDING: { driver: { surface: [check names] } }. A pending check that FAILS prints PENDING
// (the driver still exits 0); a pending check that PASSES prints FAIL ("stale PENDING"), so the
// list shrinks only by migrating a surface. A check not listed fails as FAIL. Phases 4-8 empty
// the rows; phase 9 asserts the table is empty.
//
// BREAK=<kind> sabotages the surfaces through the DOM (implementation-agnostic: inline styles on
// the tiles, the scroller, the dots or the headers; a capturing key swallower), and every driver
// must then exit non-zero: see BREAKS below for the kinds.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOLD = 380; // past the one 300 ms hold of the plan (Q3)
const N_WINDOWS = 22; // enough for three pages everywhere (Exposé shows 24 tiles at most)

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const BASE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating' };
const FULL = { ...BASE, panelFull: true };
const POSES = {
  closed: { vp: { width: 382, height: 678 }, profile: BASE },
  book: { vp: { width: 951, height: 669 }, profile: { ...BASE, toolbarPlace: 'panel', panelRegion: { x: 487, y: 0, width: 464, height: 669 }, hinge: { x: 467, y: 0, width: 20, height: 669 } } },
  propped: { vp: { width: 669, height: 1100 }, profile: { ...BASE, panelRegion: { x: 0, y: 560, width: 669, height: 540 }, hinge: { x: 0, y: 550, width: 669, height: 10 } } },
  // mouse poses (the hover driver): a desktop window, no touch
  desk: { vp: { width: 1100, height: 720 }, profile: { ...BASE, toolbarPlace: 'panel', panelRegion: { x: 560, y: 0, width: 540, height: 720 }, hinge: { x: 550, y: 0, width: 10, height: 720 } } },
  deskfull: { vp: { width: 1100, height: 720 }, profile: BASE },
};
const MOUSE_POSE = { closed: 'deskfull', book: 'desk' };

// axis: 'edge' (bars: along the docked edge), 'long' (the container's long side), 'x' / 'y' fixed.
// holdLift: what a still hold then lift does (Q3): 'restore' ends the preview, 'keep' leaves it.
// hover: 'preview' a mouse previews the tile, 'none' it does not (Exposé full screen, Q4).
// dots: 'always' | 'panning' (the strip, Q2: only while it pans) | 'none'.
// flow: 'free' the pages scroll freely and rest part way, the dots light the nearest page (item
//       252); 'snap' the pages snap (the strip); 'continuous' no pages at all, the list runs on in
//       the panel's own scrolling column (no surface since item 251's second pass).
// size: 'both' every tile one size, 'height' rows/tabs of one height.
const SURFACES = [
  { id: 'pinned-bar', flow: 'free', pose: 'closed', kind: 'bar', acc: 'pinned', axis: 'edge', headers: false, dots: 'always', size: 'both', holdLift: 'restore', hover: 'preview', pin: true,
    setup: (h) => h.cmd('setPreviewShown', true), teardown: (h) => h.cmd('setPreviewShown', false) },
  { id: 'pinned-full', flow: 'free', pose: 'closed', kind: 'panel', acc: 'pinned', axis: 'long', headers: false, dots: 'always', size: 'both', holdLift: 'restore', hover: 'preview', pin: true,
    setup: async (h) => { await h.setProfile(FULL); await sleep(300); await h.cmd('setPreviewShown', true); },
    teardown: async (h) => { await h.cmd('setPreviewShown', false); await h.setProfile(BASE); await sleep(300); } },
  { id: 'pinned-book', flow: 'free', pose: 'book', kind: 'panel', acc: 'pinned', axis: 'long', headers: false, dots: 'always', size: 'both', holdLift: 'restore', hover: 'preview', pin: true,
    setup: (h) => h.cmd('setPreviewShown', true), teardown: (h) => h.cmd('showPanel', 'none') },
  { id: 'pinned-propped', flow: 'free', pose: 'propped', kind: 'panel', acc: 'pinned', axis: 'long', headers: false, dots: 'always', size: 'both', holdLift: 'restore', hover: 'preview', pin: true,
    setup: (h) => h.cmd('setPreviewShown', true), teardown: (h) => h.cmd('showPanel', 'none') },
  { id: 'last-book', flow: 'free', pose: 'book', kind: 'panel', acc: 'last', axis: 'long', headers: false, dots: 'always', size: 'both', holdLift: 'restore', hover: 'preview',
    setup: (h) => h.cmd('showPanel', 'lastUsed'), teardown: (h) => h.cmd('showPanel', 'none') },
  { id: 'last-propped', flow: 'free', pose: 'propped', kind: 'panel', acc: 'last', axis: 'long', headers: false, dots: 'always', size: 'both', holdLift: 'restore', hover: 'preview',
    setup: (h) => h.cmd('showPanel', 'lastUsed'), teardown: (h) => h.cmd('showPanel', 'none') },
  { id: 'expose-full', flow: 'free', pose: 'closed', kind: 'panel', acc: 'expose', axis: 'long', headers: true, dots: 'always', size: 'both', holdLift: 'restore', hover: 'none',
    setup: (h) => h.cmd('setExpose', true), teardown: (h) => h.cmd('setExpose', false) },
  { id: 'expose-book', flow: 'free', pose: 'book', kind: 'panel', acc: 'expose', axis: 'long', headers: true, dots: 'always', size: 'both', holdLift: 'restore', hover: 'preview',
    setup: (h) => h.cmd('showPanel', 'expose'), teardown: (h) => h.cmd('showPanel', 'none') },
  { id: 'expose-propped', flow: 'free', pose: 'propped', kind: 'panel', acc: 'expose', axis: 'long', headers: true, dots: 'always', size: 'both', holdLift: 'restore', hover: 'preview',
    setup: (h) => h.cmd('showPanel', 'expose'), teardown: (h) => h.cmd('showPanel', 'none') },
  { id: 'queue-book', flow: 'free', pose: 'book', kind: 'panel', acc: 'expose', axis: 'long', headers: true, dots: 'always', size: 'both', holdLift: 'restore', hover: 'preview',
    setup: (h) => h.cmd('setWorkQueue', true), teardown: (h) => h.cmd('setWorkQueue', false) },
  { id: 'recents', flow: 'snap', pose: 'closed', kind: 'bar', acc: 'recents', axis: 'x', headers: false, dots: 'panning', size: 'height', holdLift: 'keep', hover: 'preview', recents: true,
    setup: async () => {}, teardown: async () => {} },
];

// What does not match the plan today, from the audit (plan-artifacts/tile-grid-233/audit.md). Each
// entry is "surface/check"; a driver reads PENDING[its name]. Reconciled by the baseline run (see
// the run log and the audit row behind each entry; retired HANDOFF-233-phase3.md, in git at 97e1cc6c).
const PENDING = require('./tilegrid-pending.js');

// ---- in-page accessors: one table per surface kind -------------------------------------------
// Returns the reader as a function string-free closure: page.evaluate(READ, { acc, kind }).
function READ({ acc, kind }) {
  const m = window.splitManager;
  const R = (r) => ({ x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 });
  const up = (n) => n && (n.parentNode || n.host);
  const scrollerFrom = (n) => {
    for (let e = n; e; e = up(e)) {
      if (e.nodeType !== 1) continue;
      const cs = getComputedStyle(e);
      const sy = e.scrollHeight - e.clientHeight > 2 && /auto|scroll/.test(cs.overflowY);
      const sx = e.scrollWidth - e.clientWidth > 2 && /auto|scroll/.test(cs.overflowX);
      if (sx || sy || (cs.scrollSnapType && cs.scrollSnapType !== 'none')) return e;
    }
    return null;
  };
  let root, tiles = [], dots = [], heads = [], host = null, scroller = null, ids = (t) => t.dataset.window, secOf = () => '', edge = null;
  // A surface on the shared tile grid (tile-grid-view.js): its scroller, its cells' items in
  // reading order, its dots.
  const grid = (g, item = (c) => c.firstElementChild || c) => {
    scroller = g.querySelector('.tg-scroller');
    tiles = [...g.querySelectorAll('.tg-cell')].map(item).filter(Boolean).sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at));
    dots = [...g.querySelectorAll('.tg-dot')];
  };
  if (acc === 'pinned') {
    host = m.pip; root = host.shadowRoot;
    const bar = root.querySelector('.bar'); edge = bar?.getAttribute('edge') || null;
    const g = root.querySelector('.bar .tg-host');
    if (g) grid(g, (c) => c.querySelector('.ptile'));
    else {
      scroller = root.querySelector('.bar.paged .pages') || root.querySelector('.bar .tiles[data-slot="bar"]');
      tiles = [...root.querySelectorAll('.bar .tiles[data-slot="bar"] .ptile')].sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at));
      dots = [...root.querySelectorAll('.bar .dot')];
    }
  } else if (acc === 'last') {
    host = m.lastUsedPanel; root = host?.shadowRoot;
    if (!root) return { ok: false };
    const g = root.querySelector('.tg-host');
    if (g) grid(g, (c) => c.querySelector('.ptile'));
    else {
      scroller = root.querySelector('.pages');
      tiles = [...root.querySelectorAll('.ptile')].sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at));
      dots = [...root.querySelectorAll('.dot')];
    }
  } else if (acc === 'expose') {
    host = m.expose; root = host.renderRoot;
    if (!host.open) return { ok: false };
    const g = root.querySelector('.grid .tg-host');
    if (g) {
      // The tile grid: a tile's section is its cell's; the header of that section on the
      // tile's page is the one that must head it.
      grid(g, (c) => c.querySelector('.tile'));
      heads = [...g.querySelectorAll('.tg-head')];
      // A short box lifts the heading opening the shown page into the header row (item 249):
      // it heads that page from above it.
      const lifted = root.querySelector('.head .page-head');
      if (lifted) heads.push(lifted);
      secOf = (t) => {
        const c = t.closest('.tg-cell');
        const h = c && heads.find((e) => e.dataset.section === c.dataset.section && e.dataset.page === c.dataset.page);
        return h ? h.textContent.trim() : (c?.dataset.section || '');
      };
    } else {
      tiles = [...root.querySelectorAll('.grid .tile, .qgrid .tile')];
      heads = [...root.querySelectorAll('.qhead')];
      secOf = (t) => t.closest('.qgroup')?.querySelector('.qhead')?.textContent.trim() || '';
      dots = [...root.querySelectorAll('.dot')];
    }
  } else if (acc === 'sidebar') {
    // The session's window list: a tile grid of rows (phase 7). Its window rows are the
    // tiles (not the "+" entries); a row's section header is the band of its cell's
    // section on the row's page.
    host = m.sidebar; root = host.shadowRoot;
    const g = root.querySelector('.window-tabs .tg-host');
    if (g) {
      // No pages (item 251): the list runs on in the panel's scrolling column, which is
      // then the scroller the checks read.
      scroller = g.hasAttribute('data-paged') ? g.querySelector('.tg-scroller') : scrollerFrom(g.parentNode || g);
      // Every cell is a tile (the "+" entries too: they page with the rows); only the
      // window rows have an id. Reading order from the cells' places.
      const at = (c) => [Number(c.dataset.page), parseFloat(c.style.top) || 0, parseFloat(c.style.left) || 0];
      const cmp = (a, b) => { const x = at(a), y = at(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
      // The cells are the tiles (a row's button leaves room for its time slot; a "+"
      // entry's is its own size); a row's id and glow are its button's.
      const cells = [...g.querySelectorAll('.tg-cell')].filter((c) => c.querySelector('.window-tab'));
      tiles = cells.sort(cmp);
      ids = (t) => t.querySelector('.window-tab')?.dataset.win || '';
      heads = [...g.querySelectorAll('.tg-head')];
      secOf = (t) => {
        const c = t.closest('.tg-cell');
        const h = c && heads.find((e) => e.dataset.section === c.dataset.section && e.dataset.page === c.dataset.page);
        return h ? h.textContent.trim() : (c?.dataset.section || '');
      };
      dots = [...g.querySelectorAll('.tg-dot')];
    }
  } else if (acc === 'recents') {
    // The panned strip: a tile grid of tabs (phase 8), its scroller still `.tabs`. The
    // tabs are its cells' tab buttons in order (the "⋯" cell is not one); a tab's id is
    // its entry's window, by the cell's key. The dots show only while it moves.
    host = m.toolbar; root = host.shadowRoot;
    const g = root.querySelector('.tabs-grid.tg-host');
    if (g) {
      scroller = g.querySelector('.tg-scroller');
      const cells = [...g.querySelectorAll('.tg-cell')].filter((c) => c.querySelector('.rtab .tab'));
      tiles = cells.map((c) => c.querySelector('.rtab .tab'));
      ids = (t) => host.recent?.find((w) => `${w.session} ${w.id}` === t.closest('.tg-cell')?.dataset.id)?.id || '';
      dots = [...g.querySelectorAll('.tg-dot')];
    } else {
      scroller = root.querySelector('.tabs');
      const els = [...root.querySelectorAll('.rtab:not(.spare)')];
      tiles = els.map((e) => e.querySelector('.tab') || e);
      ids = (t) => host.recent?.[els.indexOf(t.closest('.rtab') || t)]?.id || '';
    }
  }
  if (!tiles.length) return { ok: false, tiles: [] };
  if (!scroller) scroller = scrollerFrom(tiles[0]);
  const box = scroller ? scroller.getBoundingClientRect() : null;
  const cs = scroller ? getComputedStyle(scroller) : null;
  const ox = scroller ? scroller.scrollWidth - scroller.clientWidth : 0;
  const oy = scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
  const axis = ox > oy + 2 ? 'x' : oy > ox + 2 ? 'y' : null;
  const extent = scroller ? (axis === 'y' ? scroller.clientHeight : scroller.clientWidth) : 0;
  const total = scroller ? (axis === 'y' ? scroller.scrollHeight : scroller.scrollWidth) : 0;
  const scroll = scroller ? (axis === 'y' ? scroller.scrollTop : scroller.scrollLeft) : 0;
  const inBox = (b) => box && b.x + b.w / 2 >= box.left - 1 && b.x + b.w / 2 <= box.right + 1 && b.y + b.h / 2 >= box.top - 1 && b.y + b.h / 2 <= box.bottom + 1;
  const T = tiles.map((t, i) => { const b = R(t.getBoundingClientRect()); return { i, id: ids(t), sec: secOf(t), ...b, vis: b.w > 0 && inBox(b), glow: t.classList.contains('ttg-preview-glow') || t.classList.contains('ttg-preview-glow-ring') || (acc === 'sidebar' && !!t.querySelector('.ttg-preview-glow, .ttg-preview-glow-ring')) }; });
  const D = dots.map((d) => { const b = R(d.getBoundingClientRect()); return { x: Math.round(b.x + b.w / 2), y: Math.round(b.y + b.h / 2), w: b.w, on: d.classList.contains('on') || d.classList.contains('tg-on') }; }).filter((d) => d.w > 0);
  const H = heads.map((h) => { const b = R(h.getBoundingClientRect()); const lifted = h.classList.contains('page-head'); return { text: h.textContent.trim(), ...b, lifted, vis: b.w > 0 && (lifted || inBox(b)) }; }).filter((h) => h.w > 0);
  return {
    ok: true, edge, axis, extent, total, scroll,
    pages: extent ? Math.max(1, Math.ceil(total / extent - 0.02)) : 1,
    page: extent ? Math.round(scroll / extent) : 0,
    aligned: extent ? Math.abs(scroll / extent - Math.round(scroll / extent)) * extent < 3 : true,
    snap: cs ? cs.scrollSnapType : 'none',
    box: box ? R(box) : null, tiles: T, dots: D, heads: H, strip: dots[0]?.parentElement ? R(dots[0].parentElement.getBoundingClientRect()) : null,
    win: m.focusedUnit?.layout?.activeWindowId || '',
    preview: m.hover?._active?.windowId || '',
    hasHost: !!host, hostTag: host && host.tagName ? host.tagName.toLowerCase() : '',
  };
}

const BREAKS = {
  size: 'every second tile is shrunk (layout)',
  nosnap: 'the scroller has no snap (paging)',
  nodots: 'the dots are hidden (paging)',
  noheads: 'the headers are hidden (headers)',
  notap: 'tiles take no pointer (select, hover, scrub)',
  noscroll: 'the scroller cannot scroll (edge, paging)',
  nohover: 'HoverPreview.enter does nothing (hover)',
  nokeys: 'key presses are swallowed before the page sees them (keys)',
};

// ---- harness ------------------------------------------------------------------------------------
const results = [];
let currentDriver = '';
function report(surface, name, ok, detail = '') {
  const key = `${surface}/${name}`;
  const pend = (PENDING[currentDriver] || {})[surface]?.includes(name);
  results.push({ key, ok, pend });
  const d = detail ? ' — ' + String(detail).slice(0, 300) : '';
  if (pend) console.log(ok ? `FAIL  ${key}: stale PENDING (it passes; remove it from tilegrid-pending.js)${d}` : `PENDING  ${key}${d}`);
  else console.log(`${ok ? 'PASS' : 'FAIL'}  ${key}${d}`);
}

function helpers(page, cdp) {
  const h = {
    page, cdp,
    cmd: (name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]),
    setProfile: (p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p),
  };
  h.read = (S) => page.evaluate(READ, { acc: S.acc, kind: S.kind });
  h.readUntil = async (S, pred, ms = 4000) => {
    const t0 = Date.now(); let r = null;
    while (Date.now() - t0 < ms) { r = await h.read(S); if (r.ok && pred(r)) return r; await sleep(120); }
    return r || { ok: false, tiles: [] };
  };
  // wait until the scroll position has stopped (two equal reads 150 ms apart; bounded)
  h.settle = async (S, ms = 2500) => {
    const t0 = Date.now(); let prev = null, r;
    while (Date.now() - t0 < ms) { r = await h.read(S); if (prev !== null && r.scroll === prev) return r; prev = r.scroll; await sleep(150); }
    return r;
  };
  h.goPage = async (S, k) => {
    await page.evaluate(([acc, kind, k]) => {
      const m = window.splitManager;
      const sc = (() => {
        let root;
        if (acc === 'pinned') root = m.pip.shadowRoot.querySelector('.bar .tg-scroller') || m.pip.shadowRoot.querySelector('.bar.paged .pages') || m.pip.shadowRoot.querySelector('.bar .tiles[data-slot="bar"]');
        else if (acc === 'last') root = m.lastUsedPanel.shadowRoot.querySelector('.tg-scroller') || m.lastUsedPanel.shadowRoot.querySelector('.pages');
        else if (acc === 'expose') root = m.expose.renderRoot.querySelector('.grid .tg-scroller');
        else if (acc === 'recents') root = m.toolbar.shadowRoot.querySelector('.tabs-grid .tg-scroller') || m.toolbar.shadowRoot.querySelector('.tabs');
        else if (acc === 'sidebar') {
          // No pages (item 251): the panel's scrolling column around the list.
          const g = m.sidebar.shadowRoot.querySelector('.window-tabs .tg-host');
          if (g && g.hasAttribute('data-paged')) root = g.querySelector('.tg-scroller');
          else for (let e = g && g.parentNode; e; e = e.parentNode || e.host) { if (e.nodeType === 1 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 2) { root = e; break; } }
        }
        if (root) return root;
        const first = acc === 'expose' ? m.expose.renderRoot.querySelector('.tile') : m.sidebar.shadowRoot.querySelector('.window-tabs .wrow:not(.plus-row) > .window-tab');
        for (let e = first; e; e = e.parentNode || e.host) { if (e.nodeType === 1 && (e.scrollHeight - e.clientHeight > 2 || e.scrollWidth - e.clientWidth > 2) && /auto|scroll/.test(getComputedStyle(e).overflowY + getComputedStyle(e).overflowX)) return e; }
        return null;
      })();
      if (!sc) return;
      const y = sc.scrollHeight - sc.clientHeight > sc.scrollWidth - sc.clientWidth;
      sc.scrollTo({ [y ? 'top' : 'left']: k * (y ? sc.clientHeight : sc.clientWidth), behavior: 'instant' });
    }, [S.acc, S.kind, k]);
    return h.settle(S);
  };
  h.sabotage = (S, how) => page.evaluate(({ acc, kind, how }) => {
    // Finds the same elements READ does, through the page's own components.
    const m = window.splitManager;
    let root; const q = (sel) => [...root.querySelectorAll(sel)];
    let tiles = [], dots = [], heads = [], scroller = null;
    if (acc === 'pinned') { root = m.pip.shadowRoot; tiles = q('.bar .tiles[data-slot="bar"] .ptile, .bar .tg-cell .ptile'); dots = q('.bar .dot, .bar .tg-dot'); scroller = root.querySelector('.bar .tg-scroller') || root.querySelector('.bar.paged .pages') || root.querySelector('.bar .tiles[data-slot="bar"]'); }
    else if (acc === 'last') { root = m.lastUsedPanel.shadowRoot; tiles = q('.ptile'); dots = q('.dot, .tg-dot'); scroller = root.querySelector('.tg-scroller') || root.querySelector('.pages'); }
    else if (acc === 'expose') { root = m.expose.renderRoot; tiles = q('.grid .tile, .qgrid .tile'); heads = q('.qhead'); dots = q('.dot, .tg-dot'); scroller = root.querySelector('.grid .tg-scroller'); }
    else if (acc === 'sidebar') { root = m.sidebar.shadowRoot; tiles = q('.window-tabs .tg-cell'); heads = q('.window-tabs .tg-head'); dots = q('.window-tabs .tg-dot'); const g = root.querySelector('.window-tabs .tg-host'); scroller = g && g.hasAttribute('data-paged') ? g.querySelector('.tg-scroller') : null; }
    else if (acc === 'recents') { root = m.toolbar.shadowRoot; tiles = q('.rtab:not(.spare) .tab'); scroller = root.querySelector('.tabs-grid .tg-scroller') || root.querySelector('.tabs'); dots = q('.tabs-grid .tg-dot'); }
    if (!scroller && tiles[0]) for (let e = tiles[0]; e; e = e.parentNode || e.host) { if (e.nodeType === 1 && /auto|scroll/.test(getComputedStyle(e).overflowY + getComputedStyle(e).overflowX) && (e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2)) { scroller = e; break; } }
    const set = (el, css) => { for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v, 'important'); };
    if (how === 'size') tiles.forEach((t, i) => { if (i % 2) set(t, { width: '40px', height: '40px', 'min-width': '0', 'min-height': '0', 'max-width': '40px' }); });
    if (how === 'nosnap' && scroller) set(scroller, { 'scroll-snap-type': 'none' });
    if (how === 'nodots') dots.forEach((d) => set(d, { display: 'none' }));
    if (how === 'noheads') heads.forEach((e) => set(e, { display: 'none' }));
    // A tile-grid surface hit-tests by its layout model, so its scroller takes no pointer too.
    if (how === 'notap') { tiles.forEach((t) => set(t, { 'pointer-events': 'none' })); if (scroller?.classList.contains('tg-scroller')) set(scroller, { 'pointer-events': 'none' }); }
    if (how === 'noscroll' && scroller) set(scroller, { overflow: 'clip' });
    return { tiles: tiles.length, dots: dots.length, heads: heads.length, scroller: !!scroller };
  }, { acc: S.acc, kind: S.kind, how });
  // a finger, through the browser's own input pipeline (real pointer and touch events)
  h.down = (p) => cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(p.x), y: Math.round(p.y) }] });
  h.moveTo = (p) => cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(p.x), y: Math.round(p.y) }] });
  h.up = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  h.cancel = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  h.dismiss = async () => { await page.evaluate(() => window.splitManager.hover?.cancel?.()); await sleep(300); };
  h.slide = async (a, b, n = 8, stepMs = 30) => {
    for (let i = 1; i <= n; i++) { await h.moveTo({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }); await sleep(stepMs); }
  };
  h.swipe = async (a, b, n = 8) => { await h.down(a); await sleep(40); await h.slide(a, b, n, 16); await sleep(40); await h.up(); };
  h.home = () => page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId || '');
  h.goHome = async (id) => { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(500); };
  return h;
}
const centre = (t) => ({ x: t.x + t.w / 2, y: t.y + t.h / 2 });

async function newContext(browser, poseName, errors, { touch = true } = {}) {
  const pose = POSES[poseName];
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: pose.vp, deviceScaleFactor: 1, isMobile: touch, hasTouch: touch });
  await ctx.addInitScript((profile) => {
    window.__hostMsgs = [];
    window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
    window.__tmuxToGoHostInit = { v: 1, profile };
    window.__clicks = [];
    document.addEventListener('click', (e) => window.__clicks.push({ t: e.composedPath().map((n) => n.tagName || '').filter(Boolean).slice(0, 4).join('>'), host: e.composedPath().map((n) => (n.tagName || '').toLowerCase()) }), true);
  }, pose.profile);
  if (process.env.BREAK === 'nokeys') {
    await ctx.addInitScript(() => { for (const t of ['keydown', 'keyup', 'keypress']) window.addEventListener(t, (e) => { e.stopImmediatePropagation(); e.stopPropagation(); }, true); });
  }
  if (process.env.BREAK === 'nohover') {
    // every way a preview starts goes through the page's HoverPreview: it starts none
    await ctx.addInitScript(() => { const t = setInterval(() => { const h = window.splitManager?.hover; if (h) { h.enter = () => {}; clearInterval(t); } }, 20); });
  }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.expose && window.splitManager?.units?.[0]?.layout?.activeWindowId, null, { timeout: 30000 });
  await sleep(2000);
  return { ctx, page, cdp: touch ? await ctx.newCDPSession(page) : null };
}

let WINS = [];
async function ensureWindows(page) {
  const have = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.length);
  for (let i = have; i < N_WINDOWS; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `tg-${i}`); } catch (e) { /* ignore */ } }
  await sleep(3000);
  WINS = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => w.id));
}
const pinN = (page, n) => page.evaluate(([ids]) => {
  const m = window.splitManager, l = m.focusedUnit.layout;
  for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
  for (const id of ids) { const w = l.windows.find((x) => x.id === id); m.pip.addWindow(id, { index: w?.index, name: w?.name, session: l.sessionName }); }
}, [WINS.slice(1, 1 + n)]);
// Fill the recents strip: visit windows (each a real switch).
async function visitRecents(page) {
  for (const id of WINS.slice(0, 16)) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(200); }
  await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), WINS[0]);
  await page.evaluate(() => window.tmuxToGoHost.command('setSetting', { id: 'toolbar.recentMax', value: 16 }));
  await sleep(600);
}

// Run `body(h, S, ctxInfo)` for every surface of the poses; `poses` maps a surface to its pose
// name (default: its own). `opts.touch` false = mouse context. `opts.surfaces` filters.
async function runSurfaces(driver, body, opts = {}) {
  currentDriver = driver;
  const browser = await chromium.launch();
  const errors = [];
  const only = (process.env.SURFACES || '').split(',').filter(Boolean);
  const list = SURFACES.filter((S) => (!opts.surfaces || opts.surfaces(S)) && (!only.length || only.includes(S.id)));
  const poseOf = (S) => (opts.mouse ? MOUSE_POSE[S.pose] : S.pose);
  const poses = [...new Set(list.map(poseOf).filter(Boolean))];
  for (const poseName of poses) {
    const { ctx, page, cdp } = await newContext(browser, poseName, errors, { touch: !opts.mouse });
    await ensureWindows(page);
    const h = helpers(page, cdp);
    let recentsFilled = false;
    for (const S0 of list.filter((S) => poseOf(S) === poseName)) {
      const S = S0;
      const home = await h.home();
      await pinN(page, S.pin ? 14 : 0);
      if (S.recents && !recentsFilled) { await visitRecents(page); recentsFilled = true; }
      try {
        await S.setup(h);
        const r = await h.readUntil(S, (x) => x.tiles.length >= 4, 7000);
        if (!r.ok || r.tiles.length < 4) { report(S.id, 'opens', false, `tiles: ${r.tiles?.length ?? 0}`); continue; }
        await sleep(500);
        if (process.env.BREAK && !['nokeys', 'nohover'].includes(process.env.BREAK)) await h.sabotage(S, process.env.BREAK);
        h.reopen = async () => { await S.setup(h); await h.readUntil(S, (x) => x.tiles.length >= 4, 5000); if (process.env.BREAK && !['nokeys', 'nohover'].includes(process.env.BREAK)) await h.sabotage(S, process.env.BREAK); };
        await body(h, S, { home, pose: POSES[poseName], poseName });
      } catch (e) {
        report(S.id, 'driver', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | '));
      }
      try { await S.teardown(h); } catch (e) { /* ignore */ }
      await sleep(300);
      await h.goHome(home);
    }
    await ctx.close();
  }
  await browser.close();
  finish(driver, errors);
}

function finish(driver, errors) {
  if (errors && errors.length) report('page', 'no page errors', false, errors.slice(0, 3).join(' | '));
  const fail = results.filter((r) => r.pend ? r.ok : !r.ok);
  const pend = results.filter((r) => r.pend && !r.ok).length;
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  console.log(`\n${driver}: ${results.length - fail.length - pend} passed, ${pend} pending, ${fail.length} failed (of ${results.length})`);
  process.exit(fail.length ? 1 : 0);
}

module.exports = { SURFACES, POSES, PENDING, BREAKS, HOLD, N_WINDOWS, sleep, tmux, report, runSurfaces, centre, tmux };

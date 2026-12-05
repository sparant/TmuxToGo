// tile-grid-view.js under node: the DOM binding driven through a small fake DOM (just
// what the binding touches: elements, classes, styles, listeners, a host rectangle and
// a scroller), with the hold timer, the clock and requestAnimationFrame in the test's
// hands. The real-browser checks are the phase-3 drivers (screenshots/harness/
// verify-tilegrid-*.js) against every surface and the fixture surface
// (screenshots/harness/tilegrid-fixture.js). Item 233, phase 2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TileGridView, TILE_GRID_CSS_TEXT } from '../resources/js/tile-grid-view.js';
import { surfaceSettings, HOLD_MS } from '../resources/js/tile-grid.js';

import { selectsOnTap } from '../resources/js/tile-grid.js';

// A continuous list of rows: the Windows sidebar's settings under item 233 phase 7 (402151c)
// until item 251's second pass took the sidebar off the tile grid (user, 2026-12-01: "i used
// to see the entire window name and now i see fixed width and ... after that"). No surface
// uses it now; the binding keeps the shape (rows, pages: false, outerPan, select-or-arm with
// a kept hold), so its tests stay, as kind 'rows-list'.
const ROWS_LIST = { pages: false, dots: false, flow: 'y', shape: 'rows', cols: 2, colMin: 240, dotsBandY: 22, headerH: 24, headers: true, tap: 'select-or-arm', selectsOnTap, holdLift: 'keep', outerPan: 'y', hover: false, clicks: false, keyTarget: 'window', scrubNearest: true };

// ---- a fake DOM ------------------------------------------------------------------
class ClassList {
  constructor(el) { this.el = el; this.set = new Set(); }
  add(...c) { c.forEach((x) => this.set.add(x)); }
  remove(...c) { c.forEach((x) => this.set.delete(x)); }
  toggle(c, on) { const v = on ?? !this.set.has(c); if (v) this.set.add(c); else this.set.delete(c); return v; }
  contains(c) { return this.set.has(c); }
}
class Listeners {
  constructor() { this.map = new Map(); }
  addEventListener(t, f) { if (!this.map.has(t)) this.map.set(t, new Set()); this.map.get(t).add(f); }
  removeEventListener(t, f) { this.map.get(t)?.delete(f); }
  dispatch(t, ev = {}) { const e = { type: t, cancelable: true, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...ev }; for (const f of [...(this.map.get(t) || [])]) f(e); return e; }
  count(t) { return this.map.get(t)?.size || 0; }
}
class El extends Listeners {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.classList = new ClassList(this);
    const props = {};
    this.style = Object.assign(props, {
      setProperty(k, v) { props[k] = v; }, getPropertyValue(k) { return props[k] || ''; },
    });
    this.dataset = {};
    this.attrs = {};
    this.textContent = '';
    this.tabIndex = -1;
    this.scrollLeft = 0; this.scrollTop = 0;
  }
  set className(v) { this.classList.set = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classList.set].join(' '); }
  get firstChild() { return this.children[0] || null; }
  appendChild(c) { c.parentNode?.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  remove() { this.parentNode?.removeChild(this); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  closest(sel) { const c = sel.replace(/^\./, ''); for (let n = this; n; n = n.parentNode) if (n.classList?.contains(c)) return n; return null; }
  getBoundingClientRect() { return this.rect || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  find(cls) { const out = []; const walk = (n) => { for (const c of n.children) { if (c.classList.contains(cls)) out.push(c); walk(c); } }; walk(this); return out; }
}

function harness({ kind = 'fixture', box = { width: 382, height: 678 }, view = { width: 382, height: 678 }, sections, over = {}, adapterOver = {} } = {}) {
  const doc = { createElement: (t) => new El(t), documentElement: { clientWidth: view.width, clientHeight: view.height } };
  const win = new Listeners();
  let now = 1000;
  const timers = [];
  const frames = [];
  const log = [];
  const host = new El('div');
  host.ownerDocument = doc;
  const setBox = (b) => { host.rect = { left: 0, top: 0, right: b.width, bottom: b.height, width: b.width, height: b.height }; };
  setBox(box);
  let secs = sections || [
    { key: 'main', title: 'main', items: Array.from({ length: 7 }, (_, i) => ({ id: `@${i}` })) },
    { key: 'work', title: 'work', items: Array.from({ length: 3 }, (_, i) => ({ id: `@w${i}` })) },
  ];
  const adapter = {
    sections: () => secs,
    render: (item, el, { fresh }) => { if (fresh) el.textContent = item.id; },
    preview: {
      enter: (id, how) => log.push(['enter', id, how]),
      prime: (id) => log.push(['prime', id]),
      leave: () => log.push(['leave']),
      cancel: () => log.push(['cancel']),
    },
    select: (id) => log.push(['select', id]),
    arm: (id) => log.push(['arm', id]),
    confirm: (id) => log.push(['confirm', id]),
    disarm: () => log.push(['disarm']),
    keep: (id) => log.push(['keep', id]),
    onPage: (p, live) => log.push(['page', p, live.length]),
    onCursor: (id) => log.push(['cursor', id]),
    escape: () => { log.push(['escape']); return true; },
    ...adapterOver,
  };
  let tails = 0;
  const v = new TileGridView(host, surfaceSettings(kind, { ...(kind === 'rows-list' ? ROWS_LIST : {}), noResizeObserver: true, ...over }), adapter, {
    win, doc, now: () => now,
    raf: (f) => frames.push(f),
    setTimeout: (f, ms) => { const t = { f, at: now + ms, on: true }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.on = false; },
    cancelTapTail: () => { tails++; },
  });
  // The scroller's sizes, as a browser would report them, and its scrolling.
  const sc = v.scroller;
  Object.defineProperty(sc, 'clientWidth', { get: () => { const r = v._scrollerRect(); return r.right - r.left; } });
  Object.defineProperty(sc, 'clientHeight', { get: () => { const r = v._scrollerRect(); return r.bottom - r.top; } });
  Object.defineProperty(sc, 'scrollWidth', { get: () => parseFloat(v.strip.style.width) || 0 });
  Object.defineProperty(sc, 'scrollHeight', { get: () => parseFloat(v.strip.style.height) || 0 });
  sc.scrollTo = ({ left, top }) => {
    if (left != null) sc.scrollLeft = Math.max(0, Math.min(left, sc.scrollWidth - sc.clientWidth));
    if (top != null) sc.scrollTop = Math.max(0, Math.min(top, sc.scrollHeight - sc.clientHeight));
    sc.dispatch('scroll');
  };
  const api = {
    v, host, win, log, timers, frames,
    get tails() { return tails; },
    setSections(s) { secs = s; },
    setBox,
    advance(ms) { now += ms; for (const t of timers) if (t.on && t.at <= now) { t.on = false; t.f(); } },
    flush(max = 50) { for (let i = 0; i < max && frames.length; i++) frames.shift()(); },
    // The client point at the middle of tile `id`.
    at(id) {
      const t = v.tiles.find((x) => x.id === id);
      const o = v._pageOffset(t.page);
      const r = v._scrollerRect();
      return { x: r.left + o.x + t.x + t.width / 2 - sc.scrollLeft, y: r.top + o.y + t.y + t.height / 2 - sc.scrollTop };
    },
    down(p, type = 'touch') { sc.dispatch('pointerdown', { pointerId: 1, pointerType: type, isPrimary: true, clientX: p.x, clientY: p.y }); },
    move(p) { win.dispatch('pointermove', { pointerId: 1, pointerType: 'touch', clientX: p.x, clientY: p.y }); },
    up(p) { win.dispatch('pointerup', { pointerId: 1, pointerType: 'touch', clientX: p.x, clientY: p.y }); },
    kinds() { return log.map((x) => x[0]); },
  };
  return api;
}

// ---- layout --------------------------------------------------------------------

test('view: the closed phone flows down with headers repeated, the dots beside', () => {
  const h = harness();
  const { v, host } = h;
  assert.equal(host.dataset.flow, 'y');
  assert.equal(v.grid.cols, 2);
  assert.equal(v.cursor, '');
  assert.ok(v.pages.length >= 3, `pages ${v.pages.length}`);
  const heads = v.strip.find('tg-head');
  // Every page starts with a header; continued ones are marked.
  for (const p of v.pages) assert.equal(p.items[0].kind, 'header');
  assert.ok(heads.some((x) => x.classList.contains('tg-cont')));
  assert.equal(v.strip.find('tg-cell').length, 10);
  assert.equal(v.dots.children.length, v.pages.length);
  assert.equal(v.dots.children[0].classList.contains('tg-on'), true);
  assert.equal(v.scroller.style.touchAction, 'pan-y', 'free pages (item 252): the browser pans them, no flick');
  assert.equal('paged' in host.dataset, true);
  assert.equal('snap' in host.dataset, false, 'item 252: the pages do not snap');
  assert.equal(parseFloat(v.strip.style.height), v.pages.length * v.grid.pageH);
  assert.ok(TILE_GRID_CSS_TEXT.includes('.tg-dots'));
});

test('view: a wide panel half pages sideways; one page needs no dots', () => {
  const h = harness({ box: { width: 585, height: 421 }, view: { width: 585, height: 852 } });
  assert.equal(h.host.dataset.flow, 'x');
  assert.equal(parseFloat(h.v.strip.style.width), h.v.pages.length * 585);
  const one = harness({ box: { width: 585, height: 421 }, view: { width: 585, height: 852 }, sections: [{ key: '', items: [{ id: 'a' }] }] });
  assert.equal(one.v.pages.length, 1);
  assert.equal(one.v.dots.children.length, 0);
  assert.equal(one.v.strip.find('tg-head').length, 0, 'a flat list has no header band');
});

test('view: cells are kept by id across a layout (live tiles keep their element)', () => {
  const h = harness();
  const el = h.v._cells.get('@3');
  h.setSections([{ key: 'main', title: 'main', items: ['@9', '@3'].map((id) => ({ id })) }]);
  h.v.layout();
  assert.equal(h.v._cells.get('@3'), el);
  assert.equal(h.v._cells.has('@0'), false);
  assert.equal(h.v.strip.find('tg-cell').length, 2);
});

test('view: a re-grid keeps the first tile of the shown page in view', () => {
  const h = harness();
  h.v.goPage(2, false);
  const first = h.v.tiles.find((t) => t.page === 2).id;
  h.setBox({ width: 1400, height: 900 });
  h.v.layout();
  assert.equal(h.v.pages[h.v.page].items.some((it) => it.id === first), true);
});

// ---- touch ---------------------------------------------------------------------

test('view: a tap selects at the lift and cancels the tap\'s tail', () => {
  const h = harness();
  const p = h.at('@1');
  h.down(p);
  assert.deepEqual(h.log.filter((x) => ['prime', 'enter'].includes(x[0])), [['prime', '@1']], 'the press asks for the capture and shows nothing (item 277)');
  h.up(p);
  assert.deepEqual(h.log[h.log.length - 1], ['select', '@1']);
  assert.equal(h.tails, 1);
  assert.equal(h.win.count('pointermove'), 0, 'the window listeners are gone');
});

test('view: hold, slide, lift — previews follow the finger, the lift only ends the look', () => {
  const h = harness();
  h.down(h.at('@0'));
  h.advance(HOLD_MS);
  h.move(h.at('@1'));
  h.move(h.at('@3'));
  h.up(h.at('@3'));
  const enters = h.log.filter((x) => x[0] === 'enter');
  // The press primes @0 (no look); the hold looks at it; the slide follows.
  assert.deepEqual(h.log.find((x) => x[0] === 'prime'), ['prime', '@0']);
  assert.deepEqual(enters.map((x) => x[1]), ['@0', '@1', '@3']);
  assert.equal(enters[0][2].scrub, true);
  assert.ok(enters.every((x) => x[2].immediate === true), 'preview mode: every look immediate (item 277)');
  assert.equal(h.kinds().includes('select'), false);
  assert.equal(h.log[h.log.length - 1][0], 'cancel');
  assert.equal(h.host.classList.contains('tg-scrubbing'), false);
});

test('view: the edge zone turns one page per entry, settled by rAF stillness', () => {
  const h = harness();
  const { v } = h;
  h.down(h.at('@0'));
  h.advance(HOLD_MS);
  const r = v._scrollerRect();
  const bottom = { x: 100, y: r.bottom - 5 };
  h.move(bottom);
  assert.equal(v.scroller.scrollTop, v.grid.pageH, 'one page');
  h.flush();
  assert.equal(v.page, 1);
  h.move({ x: 100, y: r.bottom - 3 });
  h.flush();
  assert.equal(v.page, 1, 'still in the zone: no second step, no timer');
  h.move({ x: 100, y: 300 });
  h.move(bottom);
  h.flush();
  assert.equal(v.page, 2, 'leave and re-enter: another page');
  assert.ok(h.log.some((x) => x[0] === 'page' && x[1] === 2));
  h.up({ x: 100, y: 300 });
  assert.equal(h.timers.filter((t) => t.on).length, 0, 'no timer left behind');
});

// Item 277 (user, 2026-12-03): "There should be a pause before beginning to show previews on a
// tap hold. But once showing previews they should be able to scroll and pan the page to
// continue to show previews without additional hold" — "Without additional pause time I mean."
for (const [label, opts] of [
  ['paged panel (pan-y)', {}],
  ['a panel that fits (nothing to pan)', { sections: [{ key: 'main', title: 'main', items: [{ id: '@0' }, { id: '@1' }, { id: '@2' }] }] }],
  ['the recents strip', { kind: 'recents', box: { width: 390, height: 44 }, view: { width: 390, height: 700 } }],
  ['the docked Pinned bar', { kind: 'pinnedBar', box: { width: 382, height: 90 } }],
]) {
  test(`item 277 view, ${label}: a drag before the hold (along, across, diagonal) pans — no look, no hold, the press is over`, () => {
    for (const [dx, dy] of [[0, -40], [40, 0], [-25, 25]]) {
      const h = harness(opts);
      const a = h.at(h.v.tiles[0].id);
      h.down(a);
      h.advance(60);
      h.move({ x: a.x + dx, y: a.y + dy });
      assert.equal(h.v._press, null, `${dx},${dy}: the press is over`);
      assert.equal(h.timers.filter((t) => t.on).length, 0, 'its hold timer is stopped');
      h.advance(HOLD_MS * 2);
      h.move({ x: a.x + dx * 2, y: a.y + dy * 2 });
      h.up({ x: a.x + dx * 2, y: a.y + dy * 2 });
      const scrubs = h.log.filter((x) => x[0] === 'enter' && x[2]?.scrub);
      assert.deepEqual(scrubs, [], `${dx},${dy}: never a scrub look`);
      assert.equal(h.kinds().includes('select'), false, 'nothing selected');
      assert.equal(h.kinds().includes('keep'), false, 'nothing kept');
      assert.equal(h.host.classList.contains('tg-scrubbing'), false);
      assert.deepEqual(h.log.filter((x) => x[0] === 'enter'), [], 'no look at all: the press only primed (tiles)');
    }
  });
}

test('item 277 view: after the hold, every move onto another tile looks at it on that move (immediate, no dwell); the edge turns pages and the look goes on with no new hold', () => {
  const h = harness();
  const { v } = h;
  h.down(h.at('@0'));
  h.advance(HOLD_MS);
  assert.equal(v._press?.g.scrubbing, true, 'the hold: preview mode');
  const lastEnter = () => h.log.filter((x) => x[0] === 'enter').pop();
  let e = lastEnter();
  assert.equal(e[1], '@0'); assert.equal(e[2].immediate, true); assert.equal(e[2].start, true, 'the hold\'s own look');
  for (const id of ['@1', '@3', '@2']) {
    h.move(h.at(id));
    e = lastEnter();
    assert.equal(e[1], id, `the move onto ${id} looks at ${id} at once`);
    assert.equal(e[2].immediate, true, 'no enter dwell in preview mode');
    assert.equal(e[2].start, false);
  }
  assert.equal(h.timers.filter((t) => t.on).length, 0, 'no timer: the hold was the only one');
  // Into the trailing zone: one page, and the tile under the finger is looked at once it settles.
  const r = v._scrollerRect();
  const zone = { x: h.at('@0').x, y: r.bottom - 5 };
  h.move(zone);
  assert.equal(v.scroller.scrollTop, v.grid.pageH, 'one page turned while previewing');
  h.flush();
  assert.equal(v.page, 1);
  // Back over a tile of page 1: looked at on that move, no hold.
  const t1 = v.tiles.find((t) => t.page === 1 && t.kind !== 'header');
  h.move(h.at(t1.id));
  e = lastEnter();
  assert.equal(e[1], t1.id, 'a tile of the new page is looked at on the first move over it');
  assert.equal(e[2].immediate, true);
  assert.equal(v._press?.g.scrubbing, true, 'still preview mode');
  h.up(h.at(t1.id));
  assert.equal(h.log[h.log.length - 1][0], 'cancel', 'the lift ends the look');
  assert.equal(h.kinds().includes('select'), false);
});

test('view: the keys walk from the shown page; a drag held at an end steps one page per entry', () => {
  const h = harness({ box: { width: 585, height: 421 }, view: { width: 585, height: 852 } });
  const { v, host } = h;
  const key = (k) => host.dispatch('keydown', { key: k, target: host });
  key('ArrowRight');
  key('ArrowRight');
  assert.equal(v.cursor, '@1');
  v.goPage(2, false);
  key('PageUp');
  assert.equal(v.page, 1, 'PageUp turns back from the page shown, not from the cursor\'s');
  v.goPage(0, false);
  key('PageDown');
  assert.equal(v.page, 1);
  // The drag: entering the trailing zone steps once; staying steps no more; leaving and
  // re-entering steps again; nothing past the last page.
  v.goPage(0, false);
  const r = v._scrollerRect();
  const y = (r.top + r.bottom) / 2;
  assert.equal(v.dragEdge(r.right - 5, y), true);
  assert.equal(v.page, 1);
  assert.equal(v.dragEdge(r.right - 4, y), false);
  v.dragEdge((r.left + r.right) / 2, y);
  v.dragEdge(r.right - 5, y);
  assert.equal(v.page, 2);
  v.dragEdge((r.left + r.right) / 2, y);
  v.dragEdge(r.right - 5, y);
  assert.equal(v.page, Math.min(3, v.pages.length - 1));
  v.dragEnd();
  assert.equal(v._dragStep, null);
});

test('view: a tap on a cell\'s own control is the control\'s; a hold from it is still the grid\'s', () => {
  const h = harness({ adapterOver: { controlPress: () => true } });
  const a = h.at('@0');
  h.down(a);
  h.advance(60);
  h.up(a);
  assert.equal(h.kinds().includes('select'), false);
  assert.equal(h.kinds().includes('enter'), false, 'no press preview from a control');
  assert.equal(h.tails, 0, 'its click is left alone');
  h.down(a);
  h.advance(HOLD_MS);
  h.move(h.at('@1'));
  const e = h.log.filter((x) => x[0] === 'enter').pop();
  assert.equal(e[1], '@1', 'held, the finger slides the look off the control');
  h.up(h.at('@1'));
  assert.equal(h.kinds().includes('select'), false);
});

test('view: new items in the same grid keep the shown page', () => {
  const h = harness();
  h.v.goPage(1, false);
  h.setSections([{ key: 'main', title: 'main', items: Array.from({ length: 9 }, (_, i) => ({ id: `@${i}` })) },
    { key: 'work', title: 'work', items: [{ id: '@w0' }] }]);
  h.v.layout();
  assert.equal(h.v.page, 1);
});

test('view: lists keep the hover after a still hold, and arm then confirm the "+" items', () => {
  const sections = [{ key: 's', title: 'main', items: [{ id: 'w\n@1' }, { id: 'w\n@2' }, { id: '+\nnew' }] }];
  const h = harness({ kind: 'rows-list', sections, box: { width: 300, height: 600 }, view: { width: 900, height: 600 } });
  assert.equal(h.v.grid.cols, 1);
  h.down(h.at('w\n@1'));
  assert.equal(h.kinds().includes('enter'), false, 'a list looks at the hold, not the press');
  h.advance(HOLD_MS);
  h.up(h.at('w\n@1'));
  assert.deepEqual(h.log.slice(-2).map((x) => x.slice(0, 2)), [['enter', 'w\n@1'], ['keep', 'w\n@1']]);
  assert.equal(h.v.armed, 'w\n@1');
  h.log.length = 0;
  h.down(h.at('+\nnew')); h.up(h.at('+\nnew'));
  assert.deepEqual(h.log.map((x) => x.slice(0, 2)), [['enter', '+\nnew'], ['arm', '+\nnew']]);
  h.log.length = 0;
  h.down(h.at('+\nnew')); h.up(h.at('+\nnew'));
  assert.deepEqual(h.log, [['confirm', '+\nnew']]);
  h.down(h.at('w\n@2')); h.up(h.at('w\n@2'));
  assert.deepEqual(h.log[h.log.length - 1], ['select', 'w\n@2']);
  assert.equal(selectsOnTap('w\n@2'), true);
});

// ---- mouse ---------------------------------------------------------------------

test('view: a mouse hovers to preview and clicks to select; Exposé hovers only in the region (Q4)', () => {
  const h = harness();
  const p = h.at('@2');
  h.v.scroller.dispatch('pointermove', { pointerType: 'mouse', clientX: p.x, clientY: p.y });
  assert.deepEqual(h.log[h.log.length - 1].slice(0, 2), ['enter', '@2']);
  h.v.scroller.dispatch('pointerleave', { pointerType: 'mouse' });
  assert.deepEqual(h.log[h.log.length - 1], ['leave']);
  h.v.scroller.dispatch('click', { pointerType: 'mouse', clientX: p.x, clientY: p.y });
  assert.deepEqual(h.log[h.log.length - 1], ['select', '@2']);
  // Assistive activation (element.click(): detail 0, no position): the cell it was sent to.
  const cell = h.v._cells.get('@4');
  h.v.scroller.dispatch('click', { detail: 0, clientX: 0, clientY: 0, composedPath: () => [cell.children[0] || cell, cell, h.v.strip, h.v.scroller] });
  assert.deepEqual(h.log[h.log.length - 1], ['select', '@4']);

  let place = 'full';
  const e = harness({ kind: 'expose', adapterOver: { placement: () => place } });
  const q = e.at('@2');
  e.v.scroller.dispatch('pointermove', { pointerType: 'mouse', clientX: q.x, clientY: q.y });
  assert.equal(e.kinds().includes('enter'), false, 'full screen: no hover preview');
  place = 'region';
  e.v.scroller.dispatch('pointermove', { pointerType: 'mouse', clientX: q.x + 1, clientY: q.y });
  assert.deepEqual(e.log[e.log.length - 1].slice(0, 2), ['enter', '@2']);
});

// ---- dots ----------------------------------------------------------------------

test('view: a dot tap jumps; a drag along the dots pans and snaps', () => {
  const h = harness();
  const { v } = h;
  const dot = v.dots.children[2];
  v.dots.dispatch('click', { target: dot });
  assert.equal(v.page, 2);
  assert.equal(v.scroller.scrollTop, 2 * v.grid.pageH);
  v.dots.rect = { left: 346, top: 0, right: 382, bottom: 678, width: 36, height: 678 };
  v.dots.dispatch('pointerdown', { pointerId: 7, clientX: 360, clientY: 60 });
  v.dots.dispatch('pointermove', { pointerId: 7, clientX: 360, clientY: 600 });
  assert.equal(v.scroller.classList.contains('tg-panning'), true);
  assert.equal(v.page, 0, 'dragging toward the end brings earlier pages (as dragging the pages would)');
  v.dots.dispatch('pointerup', { pointerId: 7, clientX: 360, clientY: 600 });
  assert.equal(v.scroller.classList.contains('tg-panning'), false);
  v.dots.dispatch('click', { target: v.dots.children[1] });
  assert.equal(v.page, 0, 'the drag\'s own click is swallowed');
});

// ---- keyboard ------------------------------------------------------------------

test('view: arrows move one cursor through the pages, the page follows; Enter selects', () => {
  const h = harness({ box: { width: 585, height: 421 }, view: { width: 585, height: 852 } });
  const { v, host } = h;
  const key = (k, target = host) => host.dispatch('keydown', { key: k, target });
  key('ArrowRight');
  assert.equal(v.cursor, '@0');
  key('PageDown');
  assert.equal(v.page, 1);
  assert.equal(v.pages[1].items.some((it) => it.id === v.cursor), true);
  key('Enter');
  assert.deepEqual(h.log[h.log.length - 1], ['select', v.cursor]);
  const before = v.cursor;
  key('ArrowRight', { tagName: 'INPUT' });
  assert.equal(v.cursor, before, 'off while a field types');
  key('Escape');
  assert.deepEqual(h.log[h.log.length - 1], ['escape']);
  assert.equal(v._cells.get(v.cursor).classList.contains('tg-cursor'), true);
});

test('view: a surface that forwards its keys (keyTarget adapter, Exposé) gets no listener; navKey walks the pages', () => {
  const h = harness({ kind: 'expose', box: { width: 585, height: 421 }, view: { width: 585, height: 852 }, over: { keyTarget: 'adapter' } });
  const { v, host, win } = h;
  assert.equal(host.count('keydown') + win.count('keydown'), 0, 'no key listener of its own');
  assert.equal(host.tabIndex, -1, 'not focusable: the surface keeps the focus where it is');
  host.dispatch('keydown', { key: 'ArrowRight', target: host });
  assert.equal(v.cursor, '', 'keys reach it only through navKey');
  assert.equal(v.navKey('Enter'), false, 'Enter is the surface\'s');
  assert.equal(v.navKey('ArrowRight'), true);
  assert.equal(v.cursor, '@0', 'the first arrow shows the cursor on the shown page');
  assert.equal(v.navKey('PageDown'), true);
  assert.equal(v.page, 1);
  assert.equal(v.pages[1].items.some((it) => it.id === v.cursor), true, 'the page follows the cursor');
  assert.deepEqual(h.log[h.log.length - 1], ['cursor', v.cursor]);
});

test('view: destroy removes every listener it added', () => {
  const h = harness();
  h.down(h.at('@0'));
  h.v.destroy();
  assert.equal(h.win.count('pointermove'), 0);
  assert.equal(h.v.scroller.count('pointerdown'), 0);
  assert.equal(h.host.classList.contains('tg-host'), false);
});

// ---- the Windows sidebar's list and its other items (phase 7) ----------------------

test('view: an armed item is disarmed by a press outside (a finger\'s is spent) or Escape; presses around the grid are left to it', () => {
  const sections = [{ key: 's', title: 'main', items: [{ id: 'p\nmain\n0' }, { id: 'w\n@2' }] }];
  const around = { host: null };
  const spent = [];
  const h = harness({ kind: 'rows-list', sections, box: { width: 300, height: 600 }, adapterOver: { outsideRoot: () => around } });
  h.v.spendTouch = (id) => spent.push(id);
  h.down(h.at('p\nmain\n0')); h.up(h.at('p\nmain\n0'));
  assert.equal(h.v.armed, 'p\nmain\n0');
  h.log.length = 0;
  h.win.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 7, composedPath: () => [around] });
  assert.equal(h.v.armed, 'p\nmain\n0', 'a press around the grid is its own items\' to decide');
  h.win.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 8, composedPath: () => [{}] });
  assert.equal(h.v.armed, '');
  assert.deepEqual(h.kinds(), ['disarm', 'cancel']);
  assert.deepEqual(spent, [8]);
  assert.equal(h.win.count('pointerdown'), 0, 'the outside watch goes with the arm');
  h.down(h.at('p\nmain\n0')); h.up(h.at('p\nmain\n0'));
  h.log.length = 0;
  h.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(h.v.armed, '');
  assert.deepEqual(h.kinds(), ['disarm', 'cancel']);
});

test('view: a list on one page leaves a slide to the column around it (outerPan); its rows keep their own mouse clicks', () => {
  const few = [{ key: 's', title: 'main', items: [{ id: 'w\n@1' }, { id: 'w\n@2' }] }];
  const h = harness({ kind: 'rows-list', sections: few, box: { width: 300, height: 600 } });
  assert.equal(h.v.pages.length, 1);
  assert.equal(h.v.scroller.style.touchAction, 'pan-y');
  h.v.scroller.dispatch('click', { pointerType: 'mouse', detail: 1, clientX: h.at('w\n@1').x, clientY: h.at('w\n@1').y });
  assert.equal(h.kinds().includes('select'), false, 'clicks: false — the row\'s own button takes it');
  // Item 251: a long list is still ONE page (no pages, no dots, no snap): it runs on in the
  // column, which takes the vertical slide.
  const many = [{ key: 's', title: 'main', items: Array.from({ length: 30 }, (_, i) => ({ id: `w\n@${i}` })) }];
  const m = harness({ kind: 'rows-list', sections: many, box: { width: 300, height: 600 } });
  assert.equal(m.v.pages.length, 1);
  assert.equal(m.v.dots.children.length, 0);
  assert.equal('paged' in m.host.dataset, false);
  assert.equal('snap' in m.host.dataset, false);
  assert.equal(m.v.scroller.style.touchAction, 'pan-y', 'the column pans');
  const last = m.v.tiles[m.v.tiles.length - 1];
  assert.ok(parseFloat(m.v.strip.style.height) >= last.y + last.height, 'the strip holds every row');
  assert.equal(m.v.strip.find('tg-head').length, 1, 'one header: nothing repeats');
});

test('view (item 251): a held slide into the column\'s end zone scrolls the column on, one entry one step', () => {
  const many = [{ key: 's', title: 'main', items: Array.from({ length: 30 }, (_, i) => ({ id: `w\n@${i}` })) }];
  const col = { scrollTop: 0, scrollHeight: 2000, clientHeight: 400, getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 400 }) };
  const h = harness({ kind: 'rows-list', sections: many, box: { width: 300, height: 1400 }, adapterOver: { outer: () => col } });
  const { v } = h;
  // the list is taller than the column: the host's rectangle moves with the column's scroll
  const place = () => h.setBox({ width: 300, height: 1400 });
  place();
  const a = h.at('w\n@1');
  h.down(a); h.advance(HOLD_MS);
  assert.equal(v._press.g.scrubbing, true);
  h.move({ x: a.x, y: 395 });
  const row = v.grid.tileH + v.grid.gap;
  assert.equal(col.scrollTop, 400 - row, 'one view less a row');
  h.move({ x: a.x, y: 396 });
  assert.equal(col.scrollTop, 400 - row, 'still in the zone: no second step');
  h.move({ x: a.x, y: 200 }); h.move({ x: a.x, y: 395 });
  assert.equal(col.scrollTop, 2 * (400 - row), 'leave and re-enter: another');
  h.move({ x: a.x, y: 200 }); h.move({ x: a.x, y: 5 });
  assert.equal(col.scrollTop, 400 - row, 'the top zone steps back');
  h.up({ x: a.x, y: 5 });
  assert.equal(v.pages.length, 1);
});

test('view (item 252): a key pressed while a page turn is on its way walks from the target page', () => {
  const h = harness({ box: { width: 585, height: 421 }, view: { width: 585, height: 852 } });
  const { v, host } = h;
  const key = (k) => host.dispatch('keydown', { key: k, target: host });
  v.goPage(1);                              // smooth: the fake scrolls at once and fires 'scroll'
  assert.equal(v.page, 1);
  v.scroller.scrollLeft = Math.round(0.2 * v.pageExtent);   // as if still on its way
  v.scroller.dispatch('scroll');
  assert.equal(v.page, 1, 'the dots stay on the target while our scroll moves');
  v.scroller.dispatch('scrollend');
  assert.equal(v.page, 0, 'settled: the nearest page');
  key('PageDown');
  assert.equal(v.page, 1);
});

test('view (item 251): a vertical swipe from a sidebar row is the column\'s scroll — no hold, no look, no choice', () => {
  const many = [{ key: 's', title: 'main', items: Array.from({ length: 30 }, (_, i) => ({ id: `w\n@${i}` })) }];
  const h = harness({ kind: 'rows-list', sections: many, box: { width: 300, height: 1400 } });
  assert.equal(h.v.scroller.style.touchAction, 'pan-y');
  h.log.length = 0;                     // the first layout's page announcement
  const a = h.at('w\n@3');
  h.down(a);
  assert.deepEqual(h.log, [], 'a list\'s press starts no look');
  h.advance(120);
  h.move({ x: a.x + 1, y: a.y - 14 });   // past the slop, along the column, before the hold
  assert.equal(h.v._press, null, 'the press is over: the browser scrolls');
  h.advance(HOLD_MS);
  assert.equal(h.timers.filter((t) => t.on).length, 0, 'its hold timer went with it');
  h.up({ x: a.x, y: a.y - 160 });
  assert.deepEqual(h.log, [], 'nothing looked at, armed, kept or selected');
  assert.equal(h.v.armed, '');
});

// ---- item 252: the pages flow freely ------------------------------------------------

test('view (item 252): free pages rest part way, the dots light the nearest page, a dot aligns', () => {
  const h = harness();
  const { v } = h;
  const ext = v.pageExtent;
  assert.ok(v.pages.length >= 3);
  v.scroller.scrollTop = Math.round(1.4 * ext);
  v.scroller.dispatch('scroll');
  assert.equal(v.page, 1, 'the dots follow while it moves');
  h.flush();
  v.scroller.dispatch('scrollend');
  assert.equal(v.scroller.scrollTop, Math.round(1.4 * ext), 'no snap: it stays where it stopped');
  assert.equal(v.page, 1);
  assert.equal(v.dots.children[1].classList.contains('tg-on'), true);
  v.scroller.scrollTop = Math.round(1.6 * ext);
  v.scroller.dispatch('scroll');
  v.scroller.dispatch('scrollend');
  assert.equal(v.page, 2, 'nearest page');
  assert.equal(v.dots.children[2].classList.contains('tg-on'), true);
  // a tap on the lit dot brings its page square
  v.dots.dispatch('click', { target: v.dots.children[2] });
  assert.equal(v.scroller.scrollTop, 2 * ext);
  // a re-layout of the same grid keeps a part-way rest
  v.scroller.scrollTop = Math.round(0.7 * ext);
  v.scroller.dispatch('scroll'); v.scroller.dispatch('scrollend');
  v.layout();
  assert.equal(v.scroller.scrollTop, Math.round(0.7 * ext));
});

test('view (item 252): from part way, the edge zone and a held drag step to the boundary ahead', () => {
  const h = harness({ box: { width: 585, height: 421 }, view: { width: 585, height: 852 } });
  const { v } = h;
  const ext = v.pageExtent;
  assert.equal(v.axis, 'x');
  v.scroller.scrollLeft = Math.round(0.6 * ext);
  v.scroller.dispatch('scroll'); v.scroller.dispatch('scrollend');
  assert.equal(v.page, 1, 'nearest');
  const r = v._scrollerRect();
  const y = (r.top + r.bottom) / 2;
  assert.equal(v.dragEdge(r.right - 5, y), true);
  assert.equal(v.scroller.scrollLeft, ext, 'to page 1, not past it to page 2');
  v.dragEnd();
  v.scroller.scrollLeft = Math.round(1.6 * ext);
  v.scroller.dispatch('scroll'); v.scroller.dispatch('scrollend');
  assert.equal(v.dragEdge(r.left + 5, y), true);
  assert.equal(v.scroller.scrollLeft, ext, 'back: the boundary behind');
  v.dragEnd();
});

test('view (item 252): a dots drag on free pages stays where it is let go', () => {
  const h = harness();
  const { v } = h;
  v.dots.getBoundingClientRect = () => ({ width: 22, height: 600 });
  v.dots.dispatch('pointerdown', { pointerId: 7, clientX: 370, clientY: 500 });
  v.dots.dispatch('pointermove', { pointerId: 7, clientX: 370, clientY: 420 });
  const at = v.scroller.scrollTop;
  assert.ok(at > 0);
  v.dots.dispatch('pointerup', { pointerId: 7, clientX: 370, clientY: 420 });
  assert.equal(v.scroller.scrollTop, at);
});

test('view: the recents strip still snaps; its tabs share the whole strip when they all fit (item 250)', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'more' }];
  const h = harness({ kind: 'recents', box: { width: 684, height: 40 }, sections: [{ key: '', items }] });
  const { v, host } = h;
  assert.equal('snap' in host.dataset, true);
  assert.equal(v.pages.length, 1);
  const t = v.tiles;
  assert.equal(t[3].width, 44, 'the "⋯" keeps its own width');
  assert.ok(t[0].width > 200, `tab ${t[0].width}`);
  assert.ok(t[3].x + t[3].width <= 684 - 4 + 0.5, 'inside the strip');
  assert.ok(t[3].x + t[3].width >= 684 - 4 - 3, 'reaching its end');
});

test('view: after a hold the browser\'s click for the touch is cancelled; a tap is acted on before its tail is', () => {
  const sections = [{ key: 's', title: 'main', items: [{ id: 'w\n@1' }, { id: 'w\n@2' }] }];
  const order = [];
  const h = harness({ kind: 'rows-list', sections, box: { width: 300, height: 600 }, adapterOver: { select: (id) => order.push(['select', id]) } });
  h.v.cancelTapTail = () => order.push(['tail']);
  h.down(h.at('w\n@2')); h.up(h.at('w\n@2'));
  assert.deepEqual(order, [['select', 'w\n@2'], ['tail']]);
  order.length = 0;
  h.down(h.at('w\n@1')); h.advance(HOLD_MS); h.up(h.at('w\n@1'));
  assert.deepEqual(order, [['tail']]);
});

test('TapItems: a tap selects, a hold arms and its lift keeps it, a held slide moves it, a tap on nothing disarms; "+"-like items arm then confirm', async () => {
  const { TapItems } = await import('../resources/js/tile-grid-view.js');
  const win = new Listeners();
  let now = 0;
  const timers = [];
  const log = [];
  const els = { 'w\n1': { k: 'w\n1' }, 'w\n2': { k: 'w\n2' }, 'p\n0': { k: 'p\n0' } };
  let under = 'w\n2';
  const root = new Listeners();
  root.elementFromPoint = () => ({ k: under, parentNode: null });
  const t = new TapItems({
    item: (path) => { const n = path.find((x) => x && els[x.k]); return n ? { key: n.k, el: els[n.k] } : null; },
    control: (path) => path.includes('ctl'),
    elementFor: (k) => els[k] || null,
    selectsOnTap: (k) => k.startsWith('w\n'),
    arm: (k) => log.push(['arm', k]),
    confirm: (k) => log.push(['confirm', k]),
    disarm: (k) => log.push(['disarm', k]),
  }, {}, {
    win, now: () => now,
    setTimeout: (f, ms) => { const x = { f, at: now + ms, on: true }; timers.push(x); return x; },
    clearTimeout: (x) => { if (x) x.on = false; },
    cancelTapTail: () => log.push(['tail']),
    spendTouch: () => {},
  });
  t.attach(root);
  const advance = (ms) => { now += ms; for (const x of timers) if (x.on && x.at <= now) { x.on = false; x.f(); } };
  const down = (k, x = 10, y = 10) => root.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: x, clientY: y, composedPath: () => [els[k] || {}] });
  const move = (x, y) => win.dispatch('pointermove', { pointerId: 1, clientX: x, clientY: y });
  const up = (x = 10, y = 10) => win.dispatch('pointerup', { pointerId: 1, clientX: x, clientY: y });

  down('w\n1'); up();
  assert.deepEqual(log, [['confirm', 'w\n1'], ['tail']]);
  log.length = 0;
  down('w\n1'); advance(HOLD_MS); up();
  assert.deepEqual(log, [['arm', 'w\n1'], ['tail']]);
  assert.equal(t.key, 'w\n1', 'a still hold keeps the hover');
  log.length = 0;
  down('w\n1'); advance(HOLD_MS); move(10, 60);
  assert.equal(t.key, 'w\n2', 'the held finger slides the arm');
  up(10, 60);
  assert.deepEqual(log.map((x) => x[0]), ['arm', 'arm', 'tail', 'disarm'], 'a slide\'s lift lets it go');
  log.length = 0;
  down('p\n0'); up();
  assert.deepEqual(log, [['arm', 'p\n0'], ['tail']]);
  log.length = 0;
  down('p\n0'); up();
  assert.deepEqual(log.map((x) => x[0]), ['disarm', 'confirm', 'tail']);
  log.length = 0;
  down('p\n0'); up(); log.length = 0;
  root.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 5, clientY: 5, composedPath: () => [{}] }); up(5, 5);
  assert.deepEqual(log, [['tail'], ['disarm', 'p\n0']]);
  log.length = 0;
  down('w\n1'); move(10, 40); up(10, 40);
  assert.deepEqual(log, [], 'a slide before the hold is a scroll: nothing');
  t.detach();
  assert.equal(root.count('pointerdown'), 0);
});

test('view: a re-grid keeps the adapter\'s anchor in view (the row being renamed), else the first shown tile', () => {
  let anchor = '@w2';
  const h = harness({ adapterOver: { anchor: () => anchor } });
  const { v } = h;
  assert.equal(v.page, 0);
  h.setBox({ width: 382, height: 300 });     // the keyboard arrives: fewer rows a page
  v.layout();
  assert.equal(v.page, v.pages.findIndex((p) => p.items.some((it) => it.id === '@w2')));
  assert.ok(v.page > 0);
  anchor = '';
  h.setBox({ width: 382, height: 678 });
  v.layout();
  assert.equal(v.pages[v.page].items.some((it) => it.id === '@w2'), true, 'no anchor: the first shown tile (@w2) stays');
});

test('view: a list\'s scrub looks at the nearest row in the room under its last one (scrubNearest)', () => {
  const sections = [{ key: 's', title: 'main', items: [{ id: 'w\n@1' }, { id: 'w\n@2' }] }];
  const h = harness({ kind: 'rows-list', sections, box: { width: 300, height: 600 } });
  h.down(h.at('w\n@1')); h.advance(HOLD_MS);
  const below = { x: h.at('w\n@2').x, y: 500 };
  assert.equal(h.v.tileAt(below.x, below.y), '');
  h.move(below);
  assert.deepEqual(h.log.filter((x) => x[0] === 'enter').map((x) => x[1]), ['w\n@1', 'w\n@2']);
  assert.equal(h.kinds().includes('leave'), false);
  const e = harness({ sections });   // a tile surface: off the tiles the look ends
  e.down(e.at('w\n@1')); e.advance(HOLD_MS); e.move({ x: e.at('w\n@1').x, y: 660 });
  assert.equal(e.kinds().includes('leave'), true);
});

test('view: the recents strip — pages of tabs in DOM order, dots only while it moves, a hidden lead / trail', () => {
  const items = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}` }));
  const h = harness({ kind: 'recents', box: { width: 366, height: 44 }, view: { width: 382, height: 678 }, sections: [{ key: '', title: '', items }] });
  const { v, host } = h;
  assert.equal(v.axis, 'x');
  assert.equal(v.grid.cols, 3);
  assert.equal(v.pages.length, 3);
  assert.equal(host.dataset.dots, 'moving');
  assert.equal(v.dots.children.length, 3, 'the dots are drawn …');
  assert.equal(host.classList.contains('tg-moving'), false, '… and hidden at rest');
  // a finger sliding the strip shows them; they go once it settles with no finger
  const sc = v.scroller;
  sc.dispatch('touchstart', { touches: [{ clientX: 100, clientY: 20 }] });
  sc.dispatch('touchmove', { touches: [{ clientX: 80, clientY: 20 }] });
  assert.equal(host.classList.contains('tg-moving'), true);
  sc.scrollLeft = 120; sc.dispatch('scroll');
  sc.dispatch('touchend', { touches: [] });
  assert.equal(host.classList.contains('tg-moving'), true, 'still scrolling');
  h.flush();
  assert.equal(host.classList.contains('tg-moving'), false, 'settled');
  // a reorder moves the cells into reading order
  h.setSections([{ key: '', title: '', items: [items[3], ...items.filter((x) => x !== items[3])] }]);
  v.layout();
  assert.deepEqual(v.strip.children.filter((c) => c.classList.contains('tg-cell')).map((c) => c.dataset.id).slice(0, 3), ['t3', 't0', 't1']);
  // a hidden trail (the track under a host's side strip): the pages are the width
  // between, the strip keeps room so the last page lands clear of it
  const t = harness({ kind: 'recents', box: { width: 366 + 92, height: 44 }, sections: [{ key: '', title: '', items }], adapterOver: { box: () => ({ trail: 92 }) } });
  assert.equal(t.v.grid.pageW, 366);
  assert.equal(parseFloat(t.v.strip.style.width), 3 * 366 + 92);
  assert.equal(t.v._edgeRect().right, 366);
  const l = harness({ kind: 'recents', box: { width: 366 + 92, height: 44 }, sections: [{ key: '', title: '', items }], adapterOver: { box: () => ({ lead: 92 }) } });
  assert.equal(parseFloat(l.v.cell('t0').style.left), 92 + 4, 'the first tab clear of the lead');
  assert.equal(l.v.tileAt(92 + 10, 20), 't0');
  assert.equal(l.v._edgeRect().left, 92);
});

test('TapItems (holdLift restore: the corner tiles): a press primes (no look), a tap selects, a hold scrubs (a slide before it does not, item 277), the lift ends it', async () => {
  const { TapItems } = await import('../resources/js/tile-grid-view.js');
  const win = new Listeners();
  let now = 0;
  const timers = [];
  const log = [];
  const tiles = { a: { k: 'a' }, b: { k: 'b' } };
  const at = (x) => (x < 100 ? 'a' : x < 200 ? 'b' : '');
  const root = new Listeners();
  const t = new TapItems({
    item: (path) => { const n = path.find((x) => x && tiles[x.k]); return n ? { key: n.k, el: n } : null; },
    control: (path) => path.includes('ctl'),
    tileAt: (x) => at(x),
    preview: { enter: (k, how) => log.push(['enter', k, how.press ? 'press' : 'scrub']), prime: (k) => log.push(['prime', k]), leave: () => log.push(['leave']), cancel: () => log.push(['cancel']) },
    select: (k) => log.push(['select', k]),
    pressing: (on) => log.push(['pressing', on]),
    over: (k) => log.push(['over', k]),
  }, { holdLift: 'restore' }, {
    win, now: () => now,
    setTimeout: (f, ms) => { const x = { f, at: now + ms, on: true }; timers.push(x); return x; },
    clearTimeout: (x) => { if (x) x.on = false; },
    cancelTapTail: () => log.push(['tail']),
    spendTouch: () => {},
  });
  t.attach(root);
  const advance = (ms) => { now += ms; for (const x of timers) if (x.on && x.at <= now) { x.on = false; x.f(); } };
  const down = (path, x = 50) => root.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: x, clientY: 10, composedPath: () => path });
  const move = (x) => win.dispatch('pointermove', { pointerId: 1, clientX: x, clientY: 10 });
  const up = (x = 50) => win.dispatch('pointerup', { pointerId: 1, clientX: x, clientY: 10 });

  down([tiles.a]); up();
  assert.deepEqual(log, [['pressing', true], ['prime', 'a'], ['pressing', false], ['select', 'a'], ['tail']], 'the press primes, shows nothing (277)');
  log.length = 0;
  down([tiles.a]); advance(HOLD_MS);
  assert.equal(t.pressing.scrubbing, true);
  move(150); up(150);
  assert.deepEqual(log.filter((x) => x[0] !== 'pressing'), [
    ['prime', 'a'], ['over', 'a'], ['enter', 'a', 'scrub'], ['over', 'b'], ['enter', 'b', 'scrub'], ['over', ''], ['tail'], ['cancel'],
  ], 'the hold scrubs, the slide follows, the lift ends the look and selects nothing');
  log.length = 0;
  down([tiles.a]); move(50); move(150);   // a slide before the hold: the press is over (item 277)
  assert.equal(t.pressing, null);
  advance(HOLD_MS * 2);
  up(150);
  assert.equal(log.some((x) => x[0] === 'select'), false);
  assert.equal(log.some((x) => x[0] === 'enter'), false, 'no look at all');
  log.length = 0;
  down(['ctl', tiles.a]);
  assert.deepEqual(log, [], 'a tile\'s own control keeps its tap');
  down([tiles.a]); up(300);
  assert.deepEqual(log.slice(-2), [['pressing', false], ['cancel']], 'a tap lifted off every tile only ends the look');
});

// ---- item 259: the hold timer's firing is the hold; state, not time, stops a stale one ----
// WebKit (iPhone Safari, the app's WKWebView) runs a setTimeout(f, 300) callback when its
// performance.now() has advanced 299.9999999999982 ms (item 258's probe: 5 of 60 early). The
// firing is the one signal: no clock reading may refuse it. What a hold must never do is act
// for a press that is over: a timer of a lifted, cancelled or previous press, or of a press
// that moved past the slop, is stopped by state (bindHold / clearHold).
const EARLY = 0.0001;
// Run timer `t`'s callback even when it was cleared (a callback already queued when the press
// ended still runs once): the guard must be state, not the clear alone.
const fire = (t) => { t.on = false; t.f(); };
const live = (timers) => timers.filter((t) => t.on);

test('item 259: TileGridView — a hold timer that fires early by the clock still holds (scrub, then the slide follows)', () => {
  const h = harness();
  h.down(h.at('@0'));
  h.advance(HOLD_MS - EARLY);
  assert.equal(live(h.timers).length, 1, 'the hold timer is still pending');
  fire(live(h.timers)[0]);
  assert.equal(h.host.classList.contains('tg-scrubbing'), true, 'the early timer is the hold: a scrub');
  h.move(h.at('@1'));
  assert.deepEqual(h.log.filter((x) => x[0] === 'enter').map((x) => x[1]), ['@0', '@1'], 'the slide is a scrub, not a pan');
  h.up(h.at('@1'));
  assert.equal(h.kinds().includes('select'), false);
});

test('item 259: TileGridView — a timer of a lifted, cancelled or previous press never holds', () => {
  const h = harness();
  const p0 = h.at('@0'), p1 = h.at('@1');
  // Lifted (a tap): its timer is cleared, and run anyway it does nothing.
  h.down(p0);
  const tapT = live(h.timers)[0];
  h.up(p0);
  assert.equal(tapT.on, false, 'the lift clears the timer');
  const n = h.log.length;
  fire(tapT);
  assert.equal(h.host.classList.contains('tg-scrubbing'), false);
  assert.deepEqual(h.log.slice(n), [], 'nothing after the lift');
  // Cancelled.
  h.down(p0);
  const cT = live(h.timers)[0];
  h.win.dispatch('pointercancel', { pointerId: 1, pointerType: 'touch' });
  assert.equal(cT.on, false, 'the cancel clears the timer');
  const m = h.log.length;
  fire(cT);
  assert.deepEqual(h.log.slice(m), [], 'nothing after the cancel');
  // Previous press: the next press clears it; run anyway it does not hold the new press.
  h.down(p0);
  const oldT = live(h.timers)[0];
  h.down(p1);                         // a new press (its own pointerdown) before the old timer
  assert.equal(oldT.on, false, 'the next press clears the previous timer');
  const newT = live(h.timers)[0];
  fire(oldT);
  assert.equal(h.host.classList.contains('tg-scrubbing'), false, 'the old timer does not hold the new press');
  assert.equal(h.v._press.g.state, 'pressed');
  fire(newT);
  assert.equal(h.host.classList.contains('tg-scrubbing'), true, 'the new press\'s own timer holds it');
});

test('item 259: TileGridView — a move past the slop before the timer cancels it', () => {
  const h = harness();
  const p0 = h.at('@0');
  h.down(p0);
  const t = live(h.timers)[0];
  h.move({ x: p0.x + 30, y: p0.y });  // across the pan axis: a pan too (item 277), not a hold
  assert.equal(t.on, false, 'the move past the slop cleared the timer');
  assert.equal(h.v._press, null, 'the press is over');
  fire(t);
  assert.equal(h.host.classList.contains('tg-scrubbing'), false, 'run anyway, the timer adds no hold');
  h.up({ x: p0.x + 30, y: p0.y });
  // Along the pan axis: a pan, and the press ends with its timer.
  h.down(p0);
  const t2 = live(h.timers)[0];
  h.move({ x: p0.x, y: p0.y + 30 });
  assert.equal(t2.on, false);
  assert.equal(h.v._press, null, 'a pan ends the press');
});

// Item 274 (user, 2026-12-03: "The recents bar used to support tap drag on the phone to move the
// recents bar and pan it around. It now immediately starts the hover/preview mode."): item 250
// made the strip's tabs share a strip they fit, so it was one page, pan axis '' (touch-action
// none), and every move past the slop became a scrub — the tab under the finger previewed.
for (const [label, box] of [['one page (the tabs share the strip)', { width: 684, height: 40 }], ['several pages', { width: 300, height: 40 }]]) {
  test(`item 274: the recents strip, ${label} — a drag before the hold looks at nothing; a still hold does`, () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'more' }];
    const h = harness({ kind: 'recents', box, sections: [{ key: '', items }] });
    const looks = () => h.log.filter((x) => ['enter', 'arm', 'keep', 'select'].includes(x[0]));
    h.log.length = 0;
    // Along the strip, across it: the press is over at the first move past the slop.
    for (const [dx, dy] of [[-30, 0], [-4, 25]]) {
      const a = h.at('b');
      h.down(a);
      h.advance(60);
      h.move({ x: a.x + dx, y: a.y + dy });
      assert.equal(h.v._press, null, `${dx},${dy}: the press is over (the browser has it)`);
      assert.equal(live(h.timers).length, 0, 'its hold timer went with it');
      h.advance(HOLD_MS * 2);           // the finger then held still: no hold for that press
      h.up({ x: a.x + dx, y: a.y + dy });
      assert.deepEqual(looks(), [], 'nothing previewed, armed, kept or selected');
      assert.equal(h.v.host.classList.contains('tg-scrubbing'), false);
    }
    // A still press of the hold time: the tab's hover, kept at the lift.
    const b = h.at('b');
    h.down(b);
    h.move({ x: b.x + 4, y: b.y + 3 });  // inside the slop
    h.advance(HOLD_MS);
    assert.deepEqual(looks().map((x) => x.slice(0, 2)), [['enter', 'b']], 'the hold looks at b');
    h.up(b);
    assert.deepEqual(looks().map((x) => x.slice(0, 2)), [['enter', 'b'], ['keep', 'b']]);
    // A tap still selects.
    h.log.length = 0;
    const t = h.at('a');
    h.down(t);
    h.advance(80);
    h.up(t);
    assert.deepEqual(looks().map((x) => x.slice(0, 2)), [['select', 'a']]);
  });
}

test('item 274: the docked Pinned bar that fits — a drag looks at nothing, no scrub; item 277: a panel that fits too', () => {
  const items = [{ id: 'p1' }, { id: 'p2' }];
  const h = harness({ kind: 'pinnedBar', box: { width: 900, height: 120 }, sections: [{ key: '', items }] });
  assert.equal(h.v.pages.length, 1);
  h.log.length = 0;
  const a = h.at('p1');
  h.down(a);                             // tiles: the press starts the preview's clock
  h.move({ x: a.x + 40, y: a.y });
  assert.equal(h.v._press, null);
  assert.deepEqual(h.kinds(), ['prime'], 'no look (the press only primed)');
  h.advance(HOLD_MS * 2);
  assert.deepEqual(h.kinds(), ['prime']);
  // Item 277: a panel (the fixture) on one page no longer slides to look at once (233's rule):
  // the same as the bar.
  const f = harness({ sections: [{ key: '', items: [{ id: 'x' }, { id: 'y' }] }] });
  f.log.length = 0;
  const x = f.at('x');
  f.down(x);
  f.move({ x: x.x, y: x.y + 40 });
  assert.equal(f.v._press, null);
  assert.deepEqual(f.kinds(), ['prime']);
});

function tapItemsKeep(TapItems) {
  const win = new Listeners();
  let now = 0;
  const timers = [];
  const log = [];
  const els = { 'w\n1': { k: 'w\n1' }, 'w\n2': { k: 'w\n2' } };
  const root = new Listeners();
  root.elementFromPoint = () => ({ k: 'w\n1', parentNode: null });
  const t = new TapItems({
    item: (path) => { const n = path.find((x) => x && els[x.k]); return n ? { key: n.k, el: els[n.k] } : null; },
    control: () => false,
    elementFor: (k) => els[k] || null,
    selectsOnTap: () => true,
    arm: (k) => log.push(['arm', k]),
    confirm: (k) => log.push(['confirm', k]),
    disarm: (k) => log.push(['disarm', k]),
  }, {}, {
    win, now: () => now,
    setTimeout: (f, ms) => { const x = { f, at: now + ms, on: true }; timers.push(x); return x; },
    clearTimeout: (x) => { if (x) x.on = false; },
    cancelTapTail: () => log.push(['tail']),
    spendTouch: () => {},
  });
  t.attach(root);
  return {
    t, log, timers, win,
    setNow: (v) => { now = v; },
    down: (k, x = 10, y = 10) => root.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: x, clientY: y, composedPath: () => [els[k]] }),
    move: (x, y) => win.dispatch('pointermove', { pointerId: 1, clientX: x, clientY: y }),
    up: (x = 10, y = 10) => win.dispatch('pointerup', { pointerId: 1, clientX: x, clientY: y }),
    cancel: () => win.dispatch('pointercancel', { pointerId: 1 }),
  };
}

test('item 259: TapItems (keep) — an early hold timer arms the item and its lift keeps it', async () => {
  const { TapItems } = await import('../resources/js/tile-grid-view.js');
  const k = tapItemsKeep(TapItems);
  k.down('w\n1');
  k.setNow(HOLD_MS - EARLY);
  fire(live(k.timers)[0]);
  assert.deepEqual(k.log, [['arm', 'w\n1']], 'the early timer is the hold: armed');
  k.setNow(HOLD_MS + 50);
  k.up();
  assert.equal(k.t.key, 'w\n1', 'a still hold keeps the hover');
  assert.equal(k.log.some((x) => x[0] === 'confirm'), false, 'not read as a tap');
});

test('item 259: TapItems (keep) — stale timers (lifted, cancelled, previous press, moved) never arm', async () => {
  const { TapItems } = await import('../resources/js/tile-grid-view.js');
  const k = tapItemsKeep(TapItems);
  k.down('w\n1'); const a = live(k.timers)[0]; k.up();
  assert.equal(a.on, false, 'the lift clears it');
  k.log.length = 0; fire(a);
  assert.deepEqual(k.log, [], 'lifted: nothing');
  k.down('w\n1'); const b = live(k.timers)[0]; k.cancel();
  assert.equal(b.on, false, 'the cancel clears it');
  fire(b);
  assert.deepEqual(k.log, [], 'cancelled: nothing');
  k.down('w\n1'); const c = live(k.timers)[0]; k.down('w\n2');
  assert.equal(c.on, false, 'the next press clears it');
  fire(c);
  assert.deepEqual(k.log, [], 'previous press: nothing');
  k.up();
  k.log.length = 0;
  k.down('w\n1'); const d = live(k.timers)[0]; k.move(10, 60);
  assert.equal(d.on, false, 'a move past the slop clears it');
  fire(d);
  assert.equal(k.log.some((x) => x[0] === 'arm'), false, 'moved: nothing');
});

function tapItemsTiles(TapItems) {
  const win = new Listeners();
  let now = 0;
  const timers = [];
  const log = [];
  const tiles = { a: { k: 'a' }, b: { k: 'b' } };
  const root = new Listeners();
  const t = new TapItems({
    item: (path) => { const n = path.find((x) => x && tiles[x.k]); return n ? { key: n.k, el: n } : null; },
    control: () => false,
    tileAt: (x) => (x < 100 ? 'a' : x < 200 ? 'b' : ''),
    preview: { enter: (k, how) => log.push(['enter', k, how.press ? 'press' : 'scrub']), leave: () => {}, cancel: () => log.push(['cancel']) },
    select: (k) => log.push(['select', k]),
    pressing: () => {},
    over: () => {},
  }, { holdLift: 'restore' }, {
    win, now: () => now,
    setTimeout: (f, ms) => { const x = { f, at: now + ms, on: true }; timers.push(x); return x; },
    clearTimeout: (x) => { if (x) x.on = false; },
    cancelTapTail: () => {},
    spendTouch: () => {},
  });
  t.attach(root);
  return {
    t, log, timers, tiles,
    setNow: (v) => { now = v; },
    down: (key, x = 50) => root.dispatch('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: x, clientY: 10, composedPath: () => [tiles[key]] }),
    move: (x) => win.dispatch('pointermove', { pointerId: 1, clientX: x, clientY: 10 }),
    up: (x = 50) => win.dispatch('pointerup', { pointerId: 1, clientX: x, clientY: 10 }),
    cancel: () => win.dispatch('pointercancel', { pointerId: 1 }),
  };
}

test('item 259: TapItems (restore: tiles) — an early hold timer scrubs', async () => {
  const { TapItems } = await import('../resources/js/tile-grid-view.js');
  const k = tapItemsTiles(TapItems);
  k.down('a');
  k.setNow(HOLD_MS - EARLY);
  fire(live(k.timers)[0]);
  assert.equal(k.t.pressing?.scrubbing, true, 'the early timer is the hold: a scrub');
  k.move(150); k.up(150);
  assert.equal(k.log.some((x) => x[0] === 'select'), false, 'the scrub selects nothing');
  assert.deepEqual(k.log.filter((x) => x[0] === 'enter').map((x) => x[1]), ['a', 'b']);
});

test('item 259: TapItems (restore: tiles) — stale timers never scrub; a move past the slop cancels', async () => {
  const { TapItems } = await import('../resources/js/tile-grid-view.js');
  const k = tapItemsTiles(TapItems);
  k.down('a'); const a = live(k.timers)[0]; k.up();
  assert.equal(a.on, false);
  k.log.length = 0; fire(a);
  assert.deepEqual(k.log, [], 'lifted: nothing');
  k.down('a'); const b = live(k.timers)[0]; k.cancel();
  assert.equal(b.on, false);
  k.log.length = 0; fire(b);
  assert.deepEqual(k.log, [], 'cancelled: nothing');
  k.down('a'); const c = live(k.timers)[0]; k.down('b', 150);
  assert.equal(c.on, false, 'the next press clears it');
  fire(c);
  assert.equal(k.t.pressing?.scrubbing, false, 'the old timer does not scrub the new press');
  k.up(150);
  k.down('a'); const d = live(k.timers)[0]; k.move(80);
  assert.equal(d.on, false, 'a move past the slop clears it');
  assert.equal(k.t.pressing, null, 'the press is over: a move before the hold is a pan (item 277)');
  const n = k.log.length;
  fire(d);
  assert.deepEqual(k.log.slice(n), [], 'run anyway, the timer adds nothing');
});

// Item 260: a re-layout keeps the dot buttons (a click between a press and its lift must find
// the same button), updating which one is lit.
test('the dots: a re-layout keeps the buttons and moves the lit one', () => {
  const { v } = harness();
  const before = [...v.dots.children];
  assert.ok(before.length > 1);
  v.goPage(1, false);
  v.layout();
  assert.deepEqual([...v.dots.children], before, 'the same buttons');
  assert.equal(v.dots.children[1].classList.contains('tg-on'), true);
  assert.equal(v.dots.children[0].classList.contains('tg-on'), false);
  assert.equal(v.dots.children[1].getAttribute('aria-selected'), 'true');
});

// Item 263: a dot tap turns the page at the press's own lift, not on the browser's click. A
// touch that lands while the browser still carries a fast swipe's fling gets no click
// (Chromium spends the tap on stopping the fling): the tap must not depend on it.
test('the dots (item 263): a tap turns the page at its lift; its click, if it comes, is spent', () => {
  const h = harness();
  const { v } = h;
  const dot = v.dots.children[2];
  v.dots.dispatch('pointerdown', { pointerId: 3, pointerType: 'touch', clientX: 360, clientY: 300, target: dot });
  v.dots.dispatch('pointerup', { pointerId: 3, pointerType: 'touch', clientX: 360, clientY: 300, target: dot });
  assert.equal(v.page, 2, 'the lift turned the page, no click needed');
  let stopped = false;
  v.goPage(0, false);
  v.dots.dispatch('click', { detail: 1, target: dot, stopPropagation() { stopped = true; } });
  assert.equal(v.page, 0, 'the press\'s own click does not act again');
  assert.equal(stopped, true, 'and goes no further (a surface\'s own tap-to-close)');
});

test('the dots (item 263): a tap whose click never came swallows nothing after it', () => {
  const h = harness();
  const { v } = h;
  const tapDot = (i, id) => {
    const b = v.dots.children[i];
    v.dots.dispatch('pointerdown', { pointerId: id, pointerType: 'touch', clientX: 360, clientY: 300, target: b });
    v.dots.dispatch('pointerup', { pointerId: id, pointerType: 'touch', clientX: 360, clientY: 300, target: b });
  };
  tapDot(2, 4);                       // the browser sends no click for it
  assert.equal(v.page, 2);
  // Enter on a focused dot: a click with no pointer behind it is its own activation.
  v.dots.dispatch('click', { detail: 0, target: v.dots.children[1] });
  assert.equal(v.page, 1);
  // A drag, then (its click never comes) a tap: the tap acts, its click is spent.
  v.dots.rect = { left: 346, top: 0, right: 382, bottom: 678, width: 36, height: 678 };
  v.dots.dispatch('pointerdown', { pointerId: 5, clientX: 360, clientY: 60 });
  v.dots.dispatch('pointermove', { pointerId: 5, clientX: 360, clientY: 600 });
  v.dots.dispatch('pointerup', { pointerId: 5, clientX: 360, clientY: 600 });
  tapDot(2, 6);
  assert.equal(v.page, 2, 'a tap right after a drag turns the page (no time window)');
  // A press that ends in a cancel (the browser took the touch) turns nothing.
  const b0 = v.dots.children[0];
  v.dots.dispatch('pointerdown', { pointerId: 7, pointerType: 'touch', clientX: 360, clientY: 300, target: b0 });
  v.dots.dispatch('pointercancel', { pointerId: 7, pointerType: 'touch', target: b0 });
  assert.equal(v.page, 2);
});

// Item 263: a re-grid keeps the tile the shown page was CHOSEN by, through every re-grid until
// the page is turned again. A pose change arrives as two re-grids (the window's size, then the
// app's region); keeping each in-between grid's own first tile drifted to the wrong page.
test('view (item 263): a round trip through a grid that holds everything comes back to the chosen page', () => {
  const secs = [{ key: 'p', title: '', items: Array.from({ length: 9 }, (_, i) => ({ id: `@${i}` })) }];
  const h = harness({ sections: secs });
  const { v } = h;
  assert.ok(v.pages.length >= 2);
  v.goPage(1, false);
  const chosen = v.tiles.find((t) => t.page === 1).id;
  h.setBox({ width: 669, height: 540 });
  v.layout();
  assert.equal(v.pages.length, 1, 'the in-between grid holds every tile on one page');
  h.setBox({ width: 382, height: 678 });
  v.layout();
  assert.equal(v.page, 1, 'back on the page that was chosen');
  assert.equal(v.pages[v.page].items.some((it) => it.id === chosen), true);
  // Turning the page chooses again: the next round trip keeps the new page.
  v.goPage(0, false);
  h.setBox({ width: 669, height: 540 }); v.layout();
  h.setBox({ width: 382, height: 678 }); v.layout();
  assert.equal(v.page, 0);
});

// Item 276: the chosen page outlives the view. The app's book → propped pose goes through closed
// (the control helper never turns a partly folded Duo), where Pinned is the docked bar: the pinned
// overlay remakes its TileGridView for the bar and again for the region's grid, and each new view
// opened on page 0. A view made with `keep` (its predecessor's `chosen`) opens on that tile's page.
test('view (item 276): a view made with keep opens on the chosen tile\'s page; its chosen is passed on', () => {
  const secs = [{ key: 'p', title: '', items: Array.from({ length: 9 }, (_, i) => ({ id: `@${i}` })) }];
  const a = harness({ sections: secs });
  assert.ok(a.v.pages.length >= 3);
  a.v.goPage(2, false);
  const chosen = a.v.chosen;
  assert.equal(chosen, a.v.tiles.find((t) => t.page === 2).id, 'chosen: the first tile of the page turned to');
  // The next view (another kind of grid, another box) opens where that tile is.
  const b = harness({ sections: secs, box: { width: 669, height: 300 }, over: { keep: chosen } });
  assert.equal(b.v.pages[b.v.page].items.some((it) => it.id === chosen), true, 'the new view shows the chosen tile');
  assert.ok(b.v.page > 0);
  assert.equal(b.v.chosen, chosen, 'and passes the same tile on');
  // A view whose items lack the tile opens on page 0.
  const c = harness({ sections: secs, over: { keep: '@nope' } });
  assert.equal(c.v.page, 0);
});

test('view (item 276): a grid that goes empty keeps the chosen tile for when its tiles come back', () => {
  const nine = [{ key: 'p', title: '', items: Array.from({ length: 9 }, (_, i) => ({ id: `@${i}` })) }];
  const h = harness({ sections: nine });
  const { v } = h;
  v.goPage(2, false);
  const chosen = v.chosen;
  h.setSections([{ key: 'p', title: '', items: [] }]);
  h.setBox({ width: 0, height: 0 });
  v.layout();
  assert.equal(v.chosen, chosen, 'an empty grid forgets nothing');
  h.setSections(nine);
  h.setBox({ width: 382, height: 678 });
  v.layout();
  assert.equal(v.pages[v.page].items.some((it) => it.id === chosen), true, 'back on the chosen page');
  assert.ok(v.page > 0);
});

// Item 276: a box that grows before the grid is re-laid lets the browser clamp the scroll (a
// wider bar's last page ends sooner). That scroll is not a person turning the page: the view
// re-lays for the box and keeps the chosen tile, it does not turn to where the clamp landed.
test('view (item 276): a scroll clamped by a grown box before the re-grid keeps the chosen page', () => {
  const nine = [{ key: 'p', title: '', items: Array.from({ length: 9 }, (_, i) => ({ id: `@${i}` })) }];
  const h = harness({ sections: nine, box: { width: 300, height: 200 } });
  const { v } = h;
  const last = v.pages.length - 1;
  assert.ok(last >= 2, `pages ${v.pages.length}`);
  v.goPage(last, false);
  const chosen = v.chosen;
  const x = v.axis === 'x';
  // The box grows along the flow; the strip is still the old grid's, so the browser clamps.
  h.setBox(x ? { width: 520, height: 200 } : { width: 300, height: 380 });
  const sc = v.scroller;
  const max = x ? sc.scrollWidth - sc.clientWidth : sc.scrollHeight - sc.clientHeight;
  if (x) sc.scrollLeft = Math.min(sc.scrollLeft, max); else sc.scrollTop = Math.min(sc.scrollTop, max);
  sc.dispatch('scroll');
  h.flush();
  sc.dispatch('scrollend');
  assert.equal(v.pages[v.page].items.some((it) => it.id === chosen), true, `the chosen tile ${chosen} is on the shown page ${v.page}`);
  assert.equal(v.chosen, chosen, 'still chosen by the same tile');
});

test('view: a resize observation lays out in the next frame, never inside the delivery', () => {
  // WebKit: a re-grid inside the delivery resizes the observed box and its scroller, and
  // the undelivered change is a page error ("ResizeObserver loop completed with…").
  const seen = [];
  const had = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { constructor(cb) { seen.push(cb); } observe() {} disconnect() {} };
  try {
    const h = harness({ over: { noResizeObserver: false } });
    h.flush();
    assert.equal(seen.length, 1);
    const before = h.v.grid;
    h.setBox({ width: 1400, height: 900 });
    seen[0]();
    seen[0]();
    assert.equal(h.v.grid, before, 'nothing is laid out inside the observer callback');
    assert.equal(h.frames.length, 1, 'two observations before the frame are one re-grid');
    h.flush();
    assert.notEqual(h.v.grid, before);
    assert.notEqual(h.v.grid.cols, before.cols);
    // A view destroyed before its frame lays nothing out.
    seen[0]();
    h.v.destroy();
    const last = h.v.grid;
    h.setBox({ width: 382, height: 678 });
    h.flush();
    assert.equal(h.v.grid, last);
  } finally { globalThis.ResizeObserver = had; }
});

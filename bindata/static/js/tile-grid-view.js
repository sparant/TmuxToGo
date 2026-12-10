// tile-grid-view — the DOM binding of tile-grid.js (item 233). A surface attaches it to
// its container with a settings object (tile-grid.js SURFACES) and a small adapter, and
// gets every browsing behaviour from one place: fixed pages along the container's long
// side (snapped, or flowing freely with `snap: false`, item 252; or none at all with
// `pages: false`, item 251), the dot guide (tap to jump, drag to pan), section headers repeated per page, the
// hold-then-slide scrub (item 277: a drag before the hold pans, the hold starts preview mode,
// then the finger slides the look and turns pages at the edges with no second hold), the
// mouse's hover preview, tap to select (or arm then confirm), the edge page step, the wheel
// and the keyboard cursor.
//
//   const view = new TileGridView(hostEl, surfaceSettings('expose'), {
//     sections() { return [{ key, title, items: [{ id, ... }] }]; }  // or items()
//     render(item, el, { fresh }) { ... }         // fill a cell (fresh: just created)
//     renderHeader(section, el, { cont }) { ... } // optional; default: the title text
//     preview: { enter(id, how), leave(), cancel(), prime(id) },   // the surface's preview entry
//                                                 // (prime: a touch landed on the tile — ask
//                                                 // for its capture, show nothing yet)
//     select(id), arm(id), confirm(id), disarm(), keep(id),
//     onPage(page, liveIds), onCursor(id), escape(), placement() → 'region' | …,
//     ignorePress(e) (not the grid's press: a drag grip), controlPress(e) (a cell's own
//     control: its tap is the control's, a hold or slide the grid's), box(),
//     keysOn() → bool (keys on the window: is this surface on top),
//     laidOut() (after every layout: a surface re-fits what it drew in the cells),
//     anchor() → id (the item a re-grid keeps in view; default: the first shown),
//   });
//   box() may also give `lead` / `trail`: px at the start / end of an x-flow container
//   that something drawn over it hides (the recents track under a host's side strip):
//   the pages are the width between, and the scroll still lands each one there.
//   view.layout();   // after a frame from the app's view, a resize, new items
//   view.dragEdge(x, y) / view.dragEnd();   // a drag held over it steps pages at the ends
//   view.destroy();
//
// THE RULES live in tile-grid.js; this file only measures, draws and listens. What it
// draws inside the container — the shown page, the cursor, a scrub — is page-local, as
// a scroll position is (DESIGN-view-description.md § 1, item 233 Q5): no choice, no
// message to the app. The container's frame comes from the app's view as before.
//
// TIMERS: one — the hold. A hold is time by definition and changes no choice (the plan's
// trade-offs). The timer firing IS the hold, decided by state alone (bindHold, item 259):
// no second clock reading second-guesses it (WebKit runs a setTimeout(f, 300) callback when
// its performance.now() says 299.99… ms); a stale timer is stopped by the press's state. The edge step is a state (tile-grid.js EdgeStep), a page settles on
// `scrollend` or a requestAnimationFrame stillness check, never on a safety timer.
// (preview-dismiss.js cancelTapTail keeps its own one-shot guard for the tap's tail.)
//
// Hit-testing uses the layout model (the cells' page positions and the scroll offset),
// not each cell's client rectangle, so a glow drawn over the tiles, the finger's implicit
// capture or a cell re-laid mid-scrub cannot change the answer. Pointer Events only; the
// move/up/cancel listeners of a touch go on the window (the cell it landed on may be
// re-laid while the finger is down).
import {
  pageGrid, paginate, flatSections, pageTiles, pageOf, pageKeepingIn, liveIds, pageAt, pageStep, flowAxis,
  Gesture, EdgeStep, tileAtPoint, tileTouchAction, dotsModel, dotsPanScroll, cursorMove, wheelPan, pathFrom,
  TAP_PX, HOLD_MS, outsideAction, DOTS_COMPACT_BAND, DOTS_REACH,
} from './tile-grid.js';
import { cancelTapTail, spendTouch } from './preview-dismiss.js';

// The binding's styles, scoped by the .tg- classes. A plain string so the module loads
// without lit (and under node); a lit surface adopts it with unsafeCSS(TILE_GRID_CSS_TEXT)
// (tile-label.js TILE_GRID_CSS), a plain page gets it injected (`injectStyle`).
export const TILE_GRID_CSS_TEXT = `
  .tg-host { position: relative; display: flex; overflow: hidden; box-sizing: border-box; }
  .tg-host[data-flow='x'] { flex-direction: column; }
  .tg-host[data-flow='y'] { flex-direction: row; }
  .tg-scroller {
    position: relative; flex: 1 1 auto; min-width: 0; min-height: 0;
    overscroll-behavior: contain; scrollbar-width: none;
  }
  .tg-scroller::-webkit-scrollbar { display: none; }
  .tg-host[data-flow='x'] .tg-scroller { overflow-x: auto; overflow-y: hidden; }
  .tg-host[data-flow='y'] .tg-scroller { overflow-y: auto; overflow-x: hidden; }
  .tg-host[data-flow='x'][data-snap] .tg-scroller { scroll-snap-type: x mandatory; }
  .tg-host[data-flow='y'][data-snap] .tg-scroller { scroll-snap-type: y mandatory; }
  .tg-scroller.tg-panning { scroll-snap-type: none !important; scroll-behavior: auto; }
  .tg-strip { position: relative; }
  .tg-snap { position: absolute; scroll-snap-align: start; pointer-events: none; }
  .tg-cell, .tg-head { position: absolute; box-sizing: border-box; }
  .tg-head {
    display: flex; align-items: center; padding: 0 6px; overflow: hidden; white-space: nowrap;
    font-size: 12px; color: var(--ttg-c-8aa4cc, #8aa4cc); text-overflow: ellipsis;
  }
  .tg-head.tg-cont::after { content: ' (cont.)'; opacity: 0.6; margin-left: 4px; }
  .tg-cell.tg-over { outline: 2px solid var(--ttg-c-4fd6ff, #4fd6ff); outline-offset: -2px; }
  .tg-cell.tg-cursor { outline: 2px solid var(--ttg-c-4a9eff, #4a9eff); outline-offset: -2px; }
  .tg-cell.tg-armed { outline: 2px dashed var(--ttg-c-4fd6ff, #4fd6ff); outline-offset: -2px; }
  .tg-dots {
    box-sizing: border-box; display: flex; align-items: center; justify-content: center; gap: 4px;
    touch-action: none; flex: 0 0 var(--tg-dots-band, 36px);
  }
  .tg-host[data-flow='y'] .tg-dots { flex-direction: column; }
  .tg-dots:empty { display: none; }
  .tg-dot {
    width: 18px; height: 18px; padding: 0; border: none; background: none; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
  }
  .tg-dot::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--ttg-c-2c5a94, #2c5a94); }
  .tg-dot.tg-on::before { background: var(--ttg-c-4fd6ff, #4fd6ff); }
  /* The compact dots (item 260, tile-grid.js dotsCompact): a short box's thin strip with
     smaller dots, one after another with no gaps; each dot's hit area reaches DOTS_REACH
     into the pages' edge (::after), so the target stays DOTS_COMPACT_BAND + DOTS_REACH.
     The host isolates, so the raised dots stay inside the grid (over its tiles' edge,
     never over a surface's sheet or menu). */
  .tg-host[data-dots-compact] { isolation: isolate; }
  .tg-host[data-dots-compact] .tg-dots { gap: 0; position: relative; z-index: 6; }
  .tg-host[data-dots-compact] .tg-dot { position: relative; width: ${DOTS_COMPACT_BAND}px; height: 100%; }
  .tg-host[data-flow='y'][data-dots-compact] .tg-dot { width: 100%; height: ${DOTS_COMPACT_BAND}px; }
  .tg-host[data-dots-compact] .tg-dot::before { width: 5px; height: 5px; }
  .tg-host[data-dots-compact] .tg-dot::after {
    content: ''; position: absolute; left: 0; right: 0; bottom: 100%; height: ${DOTS_REACH}px;
  }
  .tg-host[data-flow='y'][data-dots-compact] .tg-dot::after {
    left: auto; right: 100%; top: 0; bottom: 0; width: ${DOTS_REACH}px; height: auto;
  }
  .tg-host[data-dots='moving'] .tg-dots {
    position: absolute; left: 0; right: 0; bottom: 0; height: 8px; gap: 2px;
    pointer-events: none; display: none;
  }
  .tg-host[data-dots='moving'].tg-moving .tg-dots:not(:empty) { display: flex; }
  .tg-host[data-dots='moving'] .tg-dot { width: 8px; height: 8px; }
  .tg-host[data-dots='moving'] .tg-dot::before { width: 5px; height: 5px; }
`;

const FIELD = /^(INPUT|TEXTAREA|SELECT)$/;
const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);

// The hold timer of press `p` (item 259). Its firing is the hold: one signal, no clock read
// against it. What it must never do is act for a press that is over, so state decides, not
// time: each press gets a sequence number, the callback acts only while `owner._press` is
// still that press, with that number, still 'pressed' (not lifted, cancelled, scrubbing or
// panning); and the binding clears the timer at the lift, a cancel, a move past the slop and
// the next press (clearHold). `fire()` runs when the hold turned the press into a scrub.
export function bindHold(owner, p, fire) {
  const seq = p.seq = (owner._pressSeq = (owner._pressSeq || 0) + 1);
  p.timer = owner.setTimer(() => {
    p.timer = 0;
    const live = owner._press;
    if (live !== p || live.seq !== seq || p.g.state !== 'pressed') return;
    if (p.g.hold()) fire();
  }, p.g.holdMs);
}

// Stop press `p`'s hold timer (the lift, a cancel, a move past the slop, the next press).
export function clearHold(owner, p) {
  if (p?.timer) owner.clearTimer(p.timer);
  if (p) p.timer = 0;
}

export class TileGridView {
  // `env` (tests): { win, doc, now, raf, setTimeout, clearTimeout, cancelTapTail }.
  constructor(host, settings = {}, adapter = {}, env = {}) {
    this.host = host;
    this.settings = { holdMs: HOLD_MS, ...settings };
    this.adapter = adapter;
    const g = globalThis;
    this.win = env.win || g.window;
    this.doc = env.doc || host.ownerDocument || g.document;
    this.now = env.now || (() => (g.performance ? g.performance.now() : Date.now()));
    this.raf = env.raf || ((f) => (this.win?.requestAnimationFrame ? this.win.requestAnimationFrame(f) : g.setTimeout(f, 16)));
    this.setTimer = env.setTimeout || ((f, ms) => g.setTimeout(f, ms));
    this.clearTimer = env.clearTimeout || ((t) => g.clearTimeout(t));
    this.cancelTapTail = env.cancelTapTail || cancelTapTail;
    this.spendTouch = env.spendTouch || spendTouch;

    this.grid = null;
    this.pages = [];
    this.page = 0;
    this.cursor = '';
    this._cells = new Map();     // id → cell element (kept across layouts: live tiles stay)
    this._heads = [];
    this._press = null;          // the touch now down
    this._dotsDrag = null;
    this._dotsPressed = '';      // the last dots press acted at its lift ('tap' | 'drag'): its click is spent
    // The tile the shown page was chosen by (re-grids keep it in view). `settings.keep`: the
    // chosen tile of the view this one replaces (a surface that remakes its grid, the pinned
    // bar ↔ the region's grid, item 276): the first grid with tiles opens on its page.
    this._keep = typeof settings.keep === 'string' ? settings.keep : '';
    this._hoverId = '';
    this._settling = false;
    this._gesture = new Gesture(this._gestureSettings(''));   // keeps the armed item between touches

    this._build();
    this._listen();
    this.layout();
  }

  // ---- building ---------------------------------------------------------------------

  _el(tag, cls) {
    const el = this.doc.createElement(tag);
    if (cls) el.className = cls;
    return el;
  }

  _build() {
    const h = this.host;
    h.classList.add('tg-host');
    if (this.settings.injectStyle) {
      const st = this._el('style');
      st.textContent = TILE_GRID_CSS_TEXT;
      h.appendChild(st);
      this._style = st;
    }
    this.scroller = this._el('div', 'tg-scroller');
    // `scrollerClass`: the surface's own name for its scroller (the recents strip's
    // `.tabs`, which its code and drivers read).
    if (this.settings.scrollerClass) this.scroller.classList.add(this.settings.scrollerClass);
    // dots 'moving': shown only while the pages move (tg-moving), over their foot.
    if (this.settings.dots === 'moving') h.dataset.dots = 'moving';
    this.strip = this._el('div', 'tg-strip');
    this.scroller.appendChild(this.strip);
    this.dots = this._el('div', 'tg-dots');
    this.dots.setAttribute('role', 'tablist');
    this.dots.setAttribute('aria-label', 'Pages');
    h.appendChild(this.scroller);
    h.appendChild(this.dots);
    // Keys on the container need it focusable; keys taken on the window must not make it
    // focusable (a tap would take the focus, and the software keyboard, off the terminal).
    // A surface that forwards its keys itself (keyTarget 'adapter': navKey) gets neither.
    if (this.settings.keys && !['window', 'adapter'].includes(this.settings.keyTarget) && h.tabIndex < 0) h.tabIndex = 0;
  }

  _listen() {
    const on = (el, type, fn, opts) => { el.addEventListener(type, fn, opts); this._offs.push(() => el.removeEventListener(type, fn, opts)); };
    this._offs = [];
    on(this.scroller, 'pointerdown', (e) => this._onDown(e));
    on(this.scroller, 'pointermove', (e) => this._onHoverMove(e));
    on(this.scroller, 'pointerleave', (e) => this._onHoverLeave(e));
    on(this.scroller, 'click', (e) => this._onClick(e));
    on(this.scroller, 'scroll', () => this._onScroll());
    on(this.scroller, 'scrollend', () => this._settled());
    on(this.scroller, 'wheel', (e) => this._onWheel(e), { passive: false });
    // A scrub keeps the finger: the browser must not start a pan under it (a pan would
    // cancel the pointer). Only a cancelled touchmove stops one; a pointermove cannot.
    on(this.scroller, 'touchmove', (e) => { if (this._press?.g.scrubbing && e.cancelable) e.preventDefault(); this._fingerMove(e); }, { passive: false });
    // A finger on the pages, for the dots that show only while they move.
    on(this.scroller, 'touchstart', (e) => this._fingerDown(e), { passive: true });
    on(this.scroller, 'touchend', (e) => this._fingerUp(e), { passive: true });
    on(this.scroller, 'touchcancel', (e) => this._fingerUp(e), { passive: true });
    // A long press on a cell raises no system menu: the hold is the grid's.
    on(this.scroller, 'contextmenu', (e) => { if (this.now() - (this._touchAt ?? -Infinity) < 1500 && this.tileAt(e.clientX, e.clientY)) e.preventDefault?.(); });
    on(this.dots, 'pointerdown', (e) => this._dotsDown(e));
    on(this.dots, 'pointermove', (e) => this._dotsMove(e));
    on(this.dots, 'pointerup', (e) => this._dotsUp(e));
    on(this.dots, 'pointercancel', (e) => this._dotsUp(e));
    on(this.dots, 'click', (e) => this._dotClick(e));
    if (this.settings.keys && this.settings.keyTarget !== 'adapter') on(this.settings.keyTarget === 'window' ? this.win : this.host, 'keydown', (e) => this._onKey(e));
    const RO = this.win?.ResizeObserver || globalThis.ResizeObserver;
    if (RO && !this.settings.noResizeObserver) {
      // Laid out in the next frame, never inside the observer's delivery: a re-grid resizes
      // the observed box itself (a strip's host is as wide as its tabs) and its scroller,
      // and WebKit reports a change it cannot deliver in the same frame as a page error,
      // "ResizeObserver loop completed with undelivered notifications". Frames coalesce.
      let waiting = false;
      this._ro = new RO(() => {
        if (waiting) return;
        waiting = true;
        this.raf(() => { waiting = false; if (!this._dead) this.layout(); });
      });
      this._ro.observe(this.host);
    }
  }

  destroy() {
    // A destroyed view chooses nothing: a scroll its scroller still reports (its box gone, a
    // settle still ticking) must not turn its page, which the next view opens on (item 276).
    this._dead = true;
    this._settling = false;
    this._endPress();
    this._watchOutside(false);
    for (const off of this._offs || []) off();
    this._offs = [];
    this._ro?.disconnect?.();
    this.scroller.remove?.();
    this.dots.remove?.();
    this._style?.remove?.();
    this.host.classList.remove('tg-host');
    this._cells.clear();
  }

  // ---- layout -------------------------------------------------------------------------

  // The container's box, the window and the keyboard: what pageGrid takes.
  _box() {
    const r = this.host.getBoundingClientRect();
    const de = this.doc?.documentElement;
    const { lead = 0, trail = 0, ...extra } = this.adapter.box?.() || {};
    this._lead = Math.max(0, lead || 0);
    this._trail = Math.max(0, trail || 0);
    return {
      width: Math.max(0, r.width - this._lead - this._trail), height: r.height,
      viewWidth: de?.clientWidth || this.win?.innerWidth || 0,
      viewHeight: de?.clientHeight || this.win?.innerHeight || 0,
      ...extra,
    };
  }

  _sections() {
    if (this.adapter.sections) return this.adapter.sections() || [];
    return flatSections(this.adapter.items?.() || []);
  }

  get axis() { return this.grid?.axis || 'y'; }
  get pageExtent() { return this.axis === 'x' ? this.grid?.pageW || 0 : this.grid?.pageH || 0; }
  get paged() { return this.settings.pages !== false && this.pages.length > 1; }
  // The pages snap (the recents strip) or flow freely (snap: false, item 252).
  get snaps() { return this.settings.pages !== false && this.settings.snap !== false; }
  get tiles() { return pageTiles(this.pages); }
  // The header lifted off page `p` (settings.liftHead): { section, title, cont } or null.
  pageHead(p = this.page) { return this.pages[p]?.head || null; }

  // Measure, paginate and draw. A re-grid keeps the tile first on the shown page in view.
  layout() {
    const box = this._box();
    let sections = this._sections();
    const heads = this.settings.headers !== false;
    if (!heads) sections = sections.map((x) => ({ ...x, title: '' }));
    const titled = heads && sections.some((x) => x && x.title);
    // `count`: how many items there are (a 'tabs' strip shares its width among fewer
    // items than fit, item 250).
    const count = sections.reduce((a, x) => a + (Array.isArray(x?.items) ? x.items.length : 0), 0);
    const s = { ...this.settings, headerH: titled ? (this.settings.headerH ?? 28) : 0, count };
    // pages: false (item 251): ONE page as long as its content along the flow (at least
    // the container): no page breaks, no repeated headers, no dots.
    const flat = this.settings.pages === false;
    const flatAxis = flat ? flowAxis(s, box) : '';
    // `liftHead` (item 249): the header opening a page goes to the surface's own header row
    // (pageHead), so no band comes off the page; a section starting lower still draws one.
    const lift = titled && this.settings.liftHead === true;
    const grid = pageGrid(lift ? { ...s, headerH: 0 } : s, flat ? { ...box, [flatAxis === 'x' ? 'width' : 'height']: 1e7 } : box);
    const pages = paginate(sections, grid, { headerH: s.headerH, liftHead: lift });
    if (flat) {
      let end = 0;
      for (const p of pages) for (const it of p.items) end = Math.max(end, flatAxis === 'x' ? it.x + it.width : it.y + it.height);
      if (flatAxis === 'x') grid.pageW = Math.max(box.width, Math.ceil(end + grid.pad));
      else grid.pageH = Math.max(box.height, Math.ceil(end + grid.pad));
    }
    const oldPages = this.pages, old = this.grid;
    // The same grid (new items, a reorder): the page stays, as a scroll position does. A
    // new grid (a rotation, another area): the tile first on the shown page stays in view.
    const sameGrid = old && old.axis === grid.axis && old.cols === grid.cols && old.rows === grid.rows;
    // The adapter's `anchor()` (the row being renamed, say) stays in view over a re-grid;
    // else the tile first on the shown page does.
    const anchor = !sameGrid && oldPages.length ? this.adapter.anchor?.() : '';
    const anchored = anchor ? pageOf(pages, anchor) : -1;
    // Else the tile the shown page was CHOSEN by (item 263): the first on it when a dot, a
    // swipe, a key or a reveal turned to it, kept through every re-grid until the page is
    // turned again. Re-anchoring on each grid's own first tile drifted: a pose change comes
    // as two re-grids (the window's size, then the app's new region), and the in-between
    // grid's page started earlier, so the second re-grid kept the wrong tile (pin 7 lost).
    const kept = !sameGrid && anchored < 0 && this._keep && pageOf(oldPages, this._keep) === this.page ? pageOf(pages, this._keep) : -1;
    // A grid with no tiles before it (the first, or one that was empty: a hidden panel, a
    // view remade for another kind of grid) opens on the chosen tile's page (item 276), else
    // on page 0.
    const fresh = !pageTiles(oldPages).length;
    const reopened = fresh && this._keep ? pageOf(pages, this._keep) : -1;
    const page = fresh ? Math.max(0, reopened) : sameGrid ? this.page
      : anchored >= 0 ? anchored : kept >= 0 ? kept : pageKeepingIn(oldPages, this.page, pages);
    const moved = !this.grid || this.grid.axis !== grid.axis || this.grid.pageW !== grid.pageW
      || this.grid.pageH !== grid.pageH || page !== this.page;
    this.grid = grid;
    this.pages = pages;
    this.page = Math.min(page, Math.max(0, pages.length - 1));
    // The kept tile stays while it is still on the shown page; else that page's first is. A
    // grid with no tiles keeps it for when they come back (item 276).
    if (pageTiles(pages).length && (!this._keep || pageOf(pages, this._keep) !== this.page)) this._keep = this._firstOn(this.page);
    this._draw();
    if (moved) this._scrollToPage(false);
    if (this.cursor && pageOf(pages, this.cursor) < 0) this.cursor = '';
    this._paintMarks();
    this._announcePage(true);
    this.adapter.laidOut?.();
    // The scroller's box this grid was laid out for (item 276): a scroll that comes while the
    // box differs is the browser clamping to a box the next re-grid has not seen yet.
    this._laidFor = this._scrollerBox();
  }

  // A page's scroll offset (where its snap point is) …
  _pageOffset(p) {
    return this.axis === 'x' ? { x: p * this.grid.pageW, y: 0 } : { x: 0, y: p * this.grid.pageH };
  }

  // … and where its cells start: past the hidden lead of an x flow (box().lead).
  _cellOffset(p) {
    const o = this._pageOffset(p);
    if (this.axis === 'x') o.x += this._lead || 0;
    return o;
  }

  _draw() {
    const g = this.grid, n = Math.max(1, this.pages.length);
    const h = this.host;
    h.dataset.flow = g.axis;
    if (this.settings.pages !== false) h.dataset.paged = ''; else delete h.dataset.paged;
    if (this.snaps) h.dataset.snap = ''; else delete h.dataset.snap;
    h.style.setProperty('--tg-dots-band', `${g.dotsBand}px`);
    // A short box's compact strip (item 260): smaller dots, the target reaching the pages.
    if (g.dotsCompact) h.dataset.dotsCompact = ''; else delete h.dataset.dotsCompact;
    const st = this.strip.style;
    st.width = `${g.axis === 'x' ? n * g.pageW + (this._lead || 0) + (this._trail || 0) : g.pageW}px`;
    st.height = `${g.axis === 'y' ? n * g.pageH : g.pageH}px`;
    // Snap points are kept (and only moved when the grid moved): a snap point removed
    // under a smooth scroll ends that scroll where it is. Header bands are rebuilt; cells
    // are kept by id.
    this._snaps = this._snaps || [];
    while (this._snaps.length > n) this._snaps.pop().remove();
    for (let p = 0; p < n; p++) {
      let snap = this._snaps[p];
      if (!snap) { snap = this._el('div', 'tg-snap'); this.strip.appendChild(snap); this._snaps.push(snap); }
      const o = this._pageOffset(p);
      const css = { left: `${o.x}px`, top: `${o.y}px`, width: `${g.pageW}px`, height: `${g.pageH}px` };
      for (const k in css) if (snap.style[k] !== css[k]) snap.style[k] = css[k];
    }
    for (const el of this._heads) el.remove();
    this._heads = [];
    const seen = new Set();
    for (const page of this.pages) {
      const o = this._cellOffset(page.index);
      for (const it of page.items) {
        if (it.kind === 'header') {
          const el = this._el('div', `tg-head${it.cont ? ' tg-cont' : ''}`);
          el.dataset.section = String(it.section ?? '');
          el.dataset.page = String(page.index);
          Object.assign(el.style, { left: `${o.x + g.pad}px`, top: `${o.y + it.y}px`, width: `${g.pageW - 2 * g.pad}px`, height: `${it.height}px` });
          if (this.adapter.renderHeader) this.adapter.renderHeader({ key: it.section, title: it.title }, el, { cont: it.cont, page: page.index });
          else el.textContent = it.title || '';
          this.strip.appendChild(el);
          this._heads.push(el);
          continue;
        }
        seen.add(it.id);
        let el = this._cells.get(it.id);
        const fresh = !el;
        if (fresh) {
          el = this._el('div', 'tg-cell');
          el.dataset.id = it.id;
          this._cells.set(it.id, el);
          this.strip.appendChild(el);
        }
        el.dataset.page = String(page.index);
        const css = { left: `${o.x + it.x}px`, top: `${o.y + it.y}px`, width: `${it.width}px`, height: `${it.height}px` };
        for (const k in css) if (el.style[k] !== css[k]) el.style[k] = css[k];
        this.adapter.render?.(it.item, el, { fresh, page: page.index });
      }
    }
    for (const [id, el] of this._cells) {
      if (seen.has(id)) continue;
      el.remove();
      this._cells.delete(id);
      this.adapter.removed?.(id, el);
    }
    // `domOrder`: the cells in reading order in the DOM too (a surface whose own code
    // reads its items in document order), moved only when an order changed.
    if (this.settings.domOrder) {
      const want = pageTiles(this.pages).map((t) => this._cells.get(t.id)).filter(Boolean);
      const have = this.strip.children ? [...this.strip.children].filter((c) => c.classList.contains('tg-cell')) : [];
      if (want.some((el, i) => have[i] !== el)) for (const el of want) this.strip.appendChild(el);
    }
    this._drawDots();
    this._paintTouch();
  }

  _drawDots() {
    const showDots = this.settings.dots && this.settings.pages !== false;
    const model = showDots ? dotsModel(this.pages.length, this.page) : [];
    // The buttons are kept and updated in place (item 260): a re-layout between a finger's
    // press and its click (Last used re-lays on every release, the Work Queue on a poll)
    // must not replace the dot under it, or the browser sends the click nowhere and the
    // tap is lost.
    while (this.dots.children.length > model.length) this.dots.removeChild(this.dots.children[this.dots.children.length - 1]);
    model.forEach((d, i) => {
      let b = this.dots.children[i];
      if (!b) { b = this._el('button', 'tg-dot'); b.setAttribute('role', 'tab'); this.dots.appendChild(b); }
      b.classList.toggle('tg-on', !!d.on);
      const idx = String(d.index);
      if (b.dataset.index !== idx) b.dataset.index = idx;
      const sel = d.on ? 'true' : 'false';
      if (b.getAttribute('aria-selected') !== sel) b.setAttribute('aria-selected', sel);
      if (b.getAttribute('aria-label') !== d.label) b.setAttribute('aria-label', d.label);
    });
  }

  // The container's pan axis now ('' when one page holds everything), and the matching
  // touch-action — read when a touch starts, so it is set before the finger lands. A slide
  // along the flow before the hold is the browser's own pan (item 277: every surface); after
  // the hold the scrub keeps the finger (its touchmove is cancelled).
  // `outerPan` ('x' | 'y'): a grid inside a scrolling column (the Windows sidebar's list)
  // that fits on one page leaves a slide along that axis to the column's own scroll.
  get panAxis() {
    if (this.pages.length > 1) return this.axis;
    return this.settings.outerPan || '';
  }
  // The edge zones: along the pages; a grid with no pages in a scrolling column (pages:
  // false + outerPan, the Windows sidebar, item 251) steps that column instead.
  get edgeAxis() {
    if (this.pages.length > 1) return this.axis;
    return this.settings.pages === false && this.settings.outerPan ? this.settings.outerPan : '';
  }
  _paintTouch() {
    const v = tileTouchAction(this.panAxis);
    if (this.scroller.style.touchAction !== v) this.scroller.style.touchAction = v;
  }

  _paintMarks() {
    for (const [id, el] of this._cells) {
      el.classList.toggle('tg-cursor', !!this.cursor && id === this.cursor);
      el.classList.toggle('tg-armed', !!this._gesture.armed && id === this._gesture.armed);
      el.classList.toggle('tg-over', !!this._press && this._press.over === id);
    }
  }

  // ---- pages --------------------------------------------------------------------------

  _scrollPos() { return this.axis === 'x' ? this.scroller.scrollLeft : this.scroller.scrollTop; }

  _scrollToPage(smooth) {
    const at = this.page * this.pageExtent;
    if (Math.abs(this._scrollPos() - at) < 1) return;
    // A scroll WE started: the shown page is already its target, so the dots do not walk
    // back through the pages it passes (free pages, _onScroll) and a key pressed during it
    // walks from the target page. Cleared when it settles.
    this._goingTo = this.page;
    const key = this.axis === 'x' ? 'left' : 'top';
    try { this.scroller.scrollTo({ [key]: at, behavior: smooth ? 'smooth' : 'auto' }); }
    catch (e) { this.scroller[this.axis === 'x' ? 'scrollLeft' : 'scrollTop'] = at; }
  }

  // One page step in direction `dir` from where the pages are now: the boundary ahead
  // (tile-grid.js pageStep), so from part way between pages (snap: false) a step finishes
  // the page it is on rather than skipping past it.
  _step(dir, smooth = true) {
    this.goPage(pageStep(this._scrollPos(), this.pageExtent, dir, this.pages.length), smooth);
  }

  // The tile the shown page was chosen by: what a view that replaces this one opens on
  // (settings.keep, item 276).
  get chosen() { return this._keep; }

  // The first tile on page `p` (the tile a turn to that page is kept by).
  _firstOn(p) { return pageTiles(this.pages, p)[0]?.id || ''; }

  // The page was turned (a dot, a swipe, a key, a reveal): the turn's page is kept by its
  // first tile from now on.
  _turned(p) { this.page = p; this._keep = this._firstOn(p); }

  goPage(p, smooth = true) {
    const q = Math.min(Math.max(0, p | 0), Math.max(0, this.pages.length - 1));
    const changed = q !== this.page;
    if (changed || pageOf(this.pages, this._keep) !== q) this._turned(q);
    this._scrollToPage(smooth);
    if (changed) { this._drawDots(); this._announcePage(); }
  }

  _announcePage(quiet = false) {
    const key = `${this.page}/${this.pages.length}`;
    if (quiet && key === this._announced) return;
    this._announced = key;
    this.adapter.onPage?.(this.page, liveIds(this.pages, this.page));
  }

  // A scroll moved: settle by `scrollend`, or by the position standing still for two
  // frames (engines without scrollend). No timer.
  _onScroll() {
    if (this.paged) this._moving(true);
    if (this._dotsDrag?.moved) return;
    // Free pages (snap: false): the dots follow the scroll as it moves (the nearest page);
    // not while a scroll we started is on its way to its page.
    if (this._finger) this._goingTo = null;      // a finger took the scroll over
    if (!this.snaps && this._goingTo == null) this._nearest();
    if (this._settling) return;
    this._settling = true;
    let last = this._scrollPos(), still = 0;
    const tick = () => {
      if (!this._settling) return;
      const now = this._scrollPos();
      still = now === last ? still + 1 : 0;
      last = now;
      if (still >= 2) this._settled();
      else this.raf(tick);
    };
    this.raf(tick);
  }

  _settled() {
    this._settling = false;
    this._goingTo = null;
    if (!this._finger) this._moving(false);
    if (this._dotsDrag?.moved) return;
    this._nearest();
    const w = this._pagingWait;
    if (w) { this._pagingWait = null; w(); }
  }

  // The scroller's box now (its client size: what the browser clamps the scroll to).
  _scrollerBox() { return `${this.scroller.clientWidth}x${this.scroller.clientHeight}`; }

  // The grid no longer fits its scroller (a resize the ResizeObserver has not laid out yet)
  // or the view is destroyed: a scroll now is not a person choosing a page (item 276). The
  // browser clamped the scroll to the new box (a wider bar's last page ends sooner), and
  // turning to where it landed re-chose the page by a tile the person never chose. So the
  // grid is re-laid for the box first (what the ResizeObserver would do next: it keeps the
  // chosen tile's page and scrolls there), then the nearest page is read; a destroyed view,
  // or one whose box is gone, does nothing.
  _stale() { return this._dead || (this._laidFor != null && this._scrollerBox() !== this._laidFor); }

  // The shown page is the nearest one to the scroll position (its dot lit).
  _nearest() {
    if (this._stale()) {
      if (this._dead || !(this.scroller.clientWidth > 0 && this.scroller.clientHeight > 0)) return;
      this.layout();
    }
    const p = pageAt(this._scrollPos(), this.pageExtent, this.pages.length, 1);
    if (p !== this.page) { this._turned(p); this._drawDots(); this._announcePage(); }
  }

  // Wait for the scroll the edge step started: scrollend, or rAF stillness after it
  // moved (or once it has stood still for a few frames without moving: it could not).
  _afterScroll(done) {
    this._pagingWait = done;
    if ('onscrollend' in this.scroller) return;
    const start = this._scrollPos();
    let last = start, still = 0;
    const tick = () => {
      if (this._pagingWait !== done) return;
      const now = this._scrollPos();
      still = now === last ? still + 1 : 0;
      last = now;
      if ((now !== start && still >= 2) || (now === start && still >= 6)) this._settled();
      else this.raf(tick);
    };
    this.raf(tick);
  }

  // Dots 'moving': on while a finger slides the pages or they scroll, off once they
  // settle with no finger down. A state, not a timer.
  _moving(on) {
    if (this.settings.dots !== 'moving') return;
    this.host.classList.toggle('tg-moving', !!on && this.paged);
  }
  _fingerDown(e) {
    const t = e.touches?.[0];
    if (t && e.touches.length === 1) this._finger = { x: t.clientX, y: t.clientY };
  }
  _fingerMove(e) {
    const f = this._finger, t = e.touches?.[0];
    if (!f || !t || f.moved) return;
    if (Math.hypot(t.clientX - f.x, t.clientY - f.y) > TAP_PX) { f.moved = true; this._moving(true); }
  }
  _fingerUp(e) {
    if (e.touches?.length) return;
    this._finger = null;
    if (!this._settling) this._moving(false);
  }

  _onWheel(e) {
    if (this.settings.wheel === false || this.axis !== 'x') return;   // y flow: the native wheel
    const d = wheelPan(e, 'x');
    if (!d) return;
    if (e.cancelable) e.preventDefault();
    this.scroller.scrollLeft += d;
  }

  // ---- hit testing --------------------------------------------------------------------

  // Where the edge zones are: the scroller less the hidden lead and trail (box()).
  _edgeRect() {
    const r = this._scrollerRect();
    return this.axis === 'x' ? { ...r, left: r.left + (this._lead || 0), right: r.right - (this._trail || 0) } : r;
  }

  // The scroller's client rectangle: the container less the dots band.
  _scrollerRect() {
    const r = this.host.getBoundingClientRect();
    const band = this.dots.firstChild ? this.grid.dotsBand : 0;
    return this.axis === 'x'
      ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom - band }
      : { left: r.left, top: r.top, right: r.right - band, bottom: r.bottom };
  }

  // The tile on the shown page nearest a client point inside the pages ('' outside them):
  // a list's scrub keeps a row under the finger in the gaps and the room under its last
  // row (where the edge zone is), so the look does not drop out at the edge.
  tileNear(x, y) {
    const hit = this.tileAt(x, y);
    if (hit) return hit;
    const r = this._scrollerRect();
    if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return '';
    const sx = this.scroller.scrollLeft || 0, sy = this.scroller.scrollTop || 0;
    const o = this._cellOffset(this.page);
    let best = '', bd = Infinity;
    for (const it of this.pages[this.page]?.items || []) {
      if (it.kind !== 'tile') continue;
      const left = r.left + o.x + it.x - sx, top = r.top + o.y + it.y - sy;
      const dx = Math.max(left - x, 0, x - (left + it.width));
      const dy = Math.max(top - y, 0, y - (top + it.height));
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = it.id; }
    }
    return best;
  }

  // The tile a scrubbing finger looks at: under it, or (scrubNearest: lists) the nearest.
  _scrubTile(x, y) { return this.settings.scrubNearest ? this.tileNear(x, y) : this.tileAt(x, y); }

  // The tile under a client point, from the layout model.
  tileAt(x, y) {
    const r = this._scrollerRect();
    if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return '';
    const sx = this.scroller.scrollLeft || 0, sy = this.scroller.scrollTop || 0;
    const rects = [];
    for (const page of this.pages) {
      if (Math.abs(page.index - this.page) > 1) continue;
      const o = this._cellOffset(page.index);
      for (const it of page.items) {
        if (it.kind !== 'tile') continue;
        const left = r.left + o.x + it.x - sx, top = r.top + o.y + it.y - sy;
        rects.push({ id: it.id, left, top, right: left + it.width, bottom: top + it.height });
      }
    }
    return tileAtPoint(rects, x, y);
  }

  // ---- the press (touch and pen) ------------------------------------------------------

  _gestureSettings(axis) {
    const s = this.settings;
    return {
      holdMs: s.holdMs, axis, edgeAxis: this.edgeAxis, tap: s.tap || 'select',
      selectsOnTap: s.selectsOnTap, holdLift: s.holdLift || 'restore', liftSelects: !!s.liftSelects,
    };
  }

  _onDown(e) {
    if (e.pointerType === 'mouse' || e.isPrimary === false) return;
    if (this.adapter.ignorePress?.(e)) return;           // not the grid's at all (a drag grip)
    this._endPress();
    this._touchAt = this.now();
    // On one of the cell's own controls (a button, a badge): a tap is the control's (its
    // click is left alone), a hold and the held finger's slide still the grid's.
    const ctl = !!this.adapter.controlPress?.(e);
    const id = this.tileAt(e.clientX, e.clientY);
    // A machine for today's axes; the armed item survives between touches.
    const g = new Gesture(this._gestureSettings(this.panAxis));
    g.armedId = this._gesture.armedId;
    this._gesture = g;
    g.down(e.clientX, e.clientY, this.now());
    const p = {
      g, pointerId: e.pointerId, id, ctl, over: '', lookId: '', x: e.clientX, y: e.clientY, paging: false, looked: false,
      seq: 0, timer: 0,
      move: (ev) => { if (ev.pointerId === p.pointerId) this._onMove(ev); },
      up: (ev) => { if (ev.pointerId === p.pointerId) this._onUp(ev); },
      cancel: (ev) => { if (ev.pointerId === p.pointerId) this._onCancel(); },
    };
    this._press = p;
    bindHold(this, p, () => this._scrubStart());
    this.win.addEventListener('pointermove', p.move, true);
    this.win.addEventListener('pointerup', p.up, true);
    this.win.addEventListener('pointercancel', p.cancel, true);
    // Tiles: the press asks for the tile's capture (prime), so the hold's look draws at once;
    // it shows NOTHING before the hold (item 277: "There should be a pause before beginning to
    // show previews on a tap hold" — a preview that came up at the enter dwell, before the
    // hold, then let the lift be a tap that switched). Lists: nothing to fetch.
    if (id && !ctl && this._pressPrimes()) this.adapter.preview?.prime?.(id);
  }

  _pressPrimes() { return (this.settings.holdLift || 'restore') === 'restore'; }

  _onMove(e) {
    const p = this._press;
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    p.g.move(e.clientX, e.clientY);
    if (p.g.moved) clearHold(this, p);      // past the slop: no hold for this press
    if (p.g.state === 'panning') {          // before the hold: a scroll, the browser has it (277)
      const looked = p.looked;
      this._endPress();
      if (looked) this.adapter.preview?.leave?.();
      return;
    }
    // Preview mode (after the hold): the tile under the finger is looked at on this very
    // move, and the edge zones turn pages, with no second hold (item 277).
    if (p.g.scrubbing) {
      if (e.cancelable) e.preventDefault();  // the scrub keeps the finger
      this._over(this._scrubTile(p.x, p.y));
      this._edge();
    }
  }

  _scrubStart() {
    const p = this._press;
    if (!p) return;
    this.host.classList.add('tg-scrubbing');
    this._over(this._scrubTile(p.x, p.y), { start: true });
    this._edge();
  }

  // The scrubbing finger is over `id` ('' none). Preview mode began with the hold, so every
  // look in it is immediate: no enter dwell for the next tile, nor after a page turn. The
  // user (2026-12-03): "once showing previews they should be able to scroll and pan the page
  // to continue to show previews without additional hold" — "Without additional pause time
  // I mean." `start`: the hold's own look (the first of the touch).
  _over(id, { start = false } = {}) {
    const p = this._press;
    if (!p || p.over === id) return;
    p.over = id;
    if (id === p.lookId) { this._paintMarks(); return; }
    p.lookId = id;
    if (id) { p.looked = true; this.adapter.preview?.enter?.(id, { touch: true, scrub: true, immediate: true, start }); }
    else this.adapter.preview?.leave?.();
    this._paintMarks();
  }

  // The finger at either end of the flow axis: one page per entry (tile-grid.js EdgeStep).
  _edge() {
    const p = this._press;
    if (!p || p.paging || !p.g.edgeAxis) return;
    if (this.settings.pages === false) { this._edgeOuter(p); return; }
    const r = this._edgeRect();
    const x = this.axis === 'x';
    const sc = this.scroller;
    const act = p.g.edge(x ? p.x : p.y, {
      lo: x ? r.left : r.top, hi: x ? r.right : r.bottom,
      scroll: this._scrollPos(),
      scrollMax: x ? sc.scrollWidth - sc.clientWidth : sc.scrollHeight - sc.clientHeight,
      tileSize: this.pageExtent, snaps: true,
    });
    if (!act) return;
    p.paging = true;
    this._afterScroll(() => {
      p.paging = false;
      if (this._press === p) { this._over(this._scrubTile(p.x, p.y)); this._edge(); }
    });
    this._step(act.dir);
  }

  // The scrolling column a grid with no pages runs on in (adapter.outer(), else the nearest
  // ancestor that scrolls along outerPan).
  _outerScroller() {
    if (this.adapter.outer) return this.adapter.outer() || null;
    const cs = this.win?.getComputedStyle?.bind(this.win);
    if (!cs) return null;
    const y = this.settings.outerPan !== 'x';
    for (let n = this.host.parentNode || this.host.host; n; n = n.parentNode || n.host) {
      if (n.nodeType !== 1) continue;
      const st = cs(n);
      if (y ? /auto|scroll/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 1
        : /auto|scroll/.test(st.overflowX) && n.scrollWidth > n.clientWidth + 1) return n;
    }
    return null;
  }

  // The held finger at an end of the column's VISIBLE box (no pages): one step per entry
  // (EdgeStep, no timer) of the box's length less a row — the row at the edge stays in sight
  // — at once, and the row now under the finger is looked at.
  _edgeOuter(p) {
    const o = this._outerScroller();
    if (!o) return;
    const ax = this.settings.outerPan === 'x';
    const r = o.getBoundingClientRect();
    const vw = this.win?.innerWidth || Infinity, vh = this.win?.innerHeight || Infinity;
    const lo = ax ? Math.max(r.left, 0) : Math.max(r.top, 0);
    const hi = ax ? Math.min(r.right, vw) : Math.min(r.bottom, vh);
    const scroll = ax ? o.scrollLeft : o.scrollTop;
    const max = ax ? o.scrollWidth - o.clientWidth : o.scrollHeight - o.clientHeight;
    const act = p.g.edge(ax ? p.x : p.y, { lo, hi, scroll, scrollMax: max, tileSize: 0, snaps: false });
    if (!act) return;
    const row = this.grid ? (ax ? this.grid.tileW : this.grid.tileH) + this.grid.gap : 0;
    const by = Math.max(row, hi - lo - row);
    o[ax ? 'scrollLeft' : 'scrollTop'] = Math.min(max, Math.max(0, scroll + act.dir * by));
    this._over(this._scrubTile(p.x, p.y));
  }

  _onUp(e) {
    const p = this._press;
    if (!p) return;
    const over = this.tileAt(e.clientX, e.clientY);
    const wasTap = p.g.state === 'pressed';
    const act = p.g.lift(over);
    const looked = p.looked;
    this._endPress();
    if (wasTap && p.ctl) return;                 // the control's tap: its own click acts
    // After a hold or a slide the browser may still click what is under the finger (a
    // cell's own button): that click is not the person's.
    if (!wasTap) this.cancelTapTail();
    // A click the browser still sends for this touch (after a hold or a slide) is not a
    // mouse's click: a time stamp, not a timer.
    this._swallowClickUntil = this.now() + 700;
    const pv = this.adapter.preview || {};
    // A tap the grid acted on: the browser's compat mouse events and click for it are
    // cancelled (cancelTapTail) AFTER the act, so a surface whose act is its cell's own
    // click (`el.click()`) is not eaten by the cancel.
    switch (act.kind) {
      case 'select':
        this.adapter.select?.(act.id, { touch: true });
        if (wasTap) this.cancelTapTail();
        break;
      case 'arm':
        pv.enter?.(act.id, { touch: true, immediate: true });
        this.adapter.arm?.(act.id);
        this.cancelTapTail();
        break;
      case 'confirm':
        if (this.adapter.confirm) this.adapter.confirm(act.id); else this.adapter.select?.(act.id, { touch: true });
        this.cancelTapTail();
        break;
      case 'disarm':
        this.adapter.disarm?.();
        pv.cancel?.();
        this.cancelTapTail();
        break;
      case 'keep':
        this.adapter.keep?.(act.id);
        break;
      default:                                   // 'restore', or a tap on nothing
        if (looked) pv.cancel?.();
        break;
    }
    this._paintMarks();
    this._watchOutside(!!this._gesture.armed);
  }

  _onCancel() {
    const p = this._press;
    if (!p) return;
    const looked = p.looked;
    this._endPress();
    if (looked) this.adapter.preview?.cancel?.();
  }

  _endPress() {
    const p = this._press;
    if (!p) return;
    this._press = null;
    clearHold(this, p);
    if (p.g.state !== 'idle') p.g.end();
    this.win.removeEventListener('pointermove', p.move, true);
    this.win.removeEventListener('pointerup', p.up, true);
    this.win.removeEventListener('pointercancel', p.cancel, true);
    this.host.classList.remove('tg-scrubbing');
    if (this._pagingWait) this._pagingWait = null;
    this._paintMarks();
  }

  // The touch now down, for a surface that has to know (a platform drag starting from a
  // long press gives way to a scrub that already moved): { moved, scrubbing } or null.
  get pressing() { const p = this._press; return p ? { moved: !!p.g.moved, scrubbing: p.g.scrubbing } : null; }
  // Drop the touch now down without acting on it (a drag took it over).
  cancelPress() { this._endPress(); }

  // ---- a drag held over the grid -------------------------------------------------------
  //
  // An HTML drag (or touch-drag.js's pumped one) moving over the grid: one page per entry
  // into an end zone of the flow (tile-grid.js EdgeStep), the scrub's rule. No dwell timer,
  // so the zone is the narrowest one (EDGE_ZONE_MIN_PX, the box's very edge): a drop aimed
  // at the far side of an outer tile must not turn the page under it.
  dragEdge(x, y) {
    if (this.pages.length < 2) return false;
    const r = this._edgeRect();
    const ax = this.axis === 'x';
    const sc = this.scroller;
    this._dragStep = this._dragStep || new EdgeStep();
    const act = this._dragStep.step(ax ? x : y, {
      lo: ax ? r.left : r.top, hi: ax ? r.right : r.bottom,
      scroll: this._scrollPos(),
      scrollMax: ax ? sc.scrollWidth - sc.clientWidth : sc.scrollHeight - sc.clientHeight,
      tileSize: 0, snaps: false,
    });
    if (!act) return false;
    this._step(act.dir);
    return true;
  }
  dragEnd() { this._dragStep = null; }

  // Forget an armed / kept item (Escape, the surface closing, a preview ended elsewhere).
  // No adapter call: the caller is the one that knows.
  disarm() { this._gesture.disarm(); this._paintMarks(); this._watchOutside(false); }

  // While an item is armed: a press outside the grid disarms it, and a finger's press
  // there is spent (it does nothing else); Escape disarms. Presses inside the grid are
  // the grid's own to decide. The adapter's `outsideRoot()` (a surface around the grid,
  // whose other items decide for themselves) and `outsideKeeps(path)` (a menu of the
  // armed item, drawn elsewhere) are not outside.
  _watchOutside(on) {
    const w = this.win;
    if (!w) return;
    if (on && !this._outside) {
      const down = (e) => this._outsidePress(e);
      const key = (e) => {
        if (e.key !== 'Escape' || !this._gesture.armed) return;
        this._disarmAll();
        e.preventDefault?.();
        e.stopPropagation?.();
      };
      w.addEventListener('pointerdown', down, true);
      w.addEventListener('keydown', key, true);
      this._outside = () => { w.removeEventListener('pointerdown', down, true); w.removeEventListener('keydown', key, true); };
    } else if (!on && this._outside) {
      this._outside();
      this._outside = null;
    }
  }

  _disarmAll() {
    this.disarm();
    this.adapter.disarm?.();
    this.adapter.preview?.cancel?.();
  }

  _outsidePress(e) {
    if (!this._gesture.armed) { this._watchOutside(false); return; }
    const path = e.composedPath ? e.composedPath() : [];
    if (path.includes(this.host)) return;
    const around = this.adapter.outsideRoot?.();
    if (around && (path.includes(around) || (around.host && path.includes(around.host)))) return;
    if (this.adapter.outsideKeeps?.(path)) return;
    const act = outsideAction({ current: this._gesture.armed, pointerType: e.pointerType, isPrimary: e.isPrimary });
    if (act === 'pass') return;
    this._disarmAll();
    if (act !== 'cancel') return;
    e.stopPropagation?.();
    if (e.cancelable) e.preventDefault();
    this.spendTouch(e.pointerId);
  }
  get armed() { return this._gesture.armed; }

  // ---- the mouse ----------------------------------------------------------------------

  _hoverOn() {
    const h = this.settings.hover;
    if (h === 'region') return this.adapter.placement?.() === 'region';
    return h !== false;
  }

  _onHoverMove(e) {
    if (e.pointerType !== 'mouse' || this._press) return;
    const id = this._hoverOn() ? this.tileAt(e.clientX, e.clientY) : '';
    if (id === this._hoverId) return;
    this._hoverId = id;
    if (id) this.adapter.preview?.enter?.(id, { mouse: true });
    else this.adapter.preview?.leave?.();
  }

  _onHoverLeave(e) {
    if (e.pointerType !== 'mouse' || !this._hoverId) return;
    this._hoverId = '';
    this.adapter.preview?.leave?.();
  }

  // A mouse click selects (touch taps were acted at the lift and their click cancelled).
  _onClick(e) {
    if (this.settings.clicks === false) return;   // the cells' own controls take a mouse's click
    if (e.pointerType && e.pointerType !== 'mouse') return;
    if (this.now() < (this._swallowClickUntil || 0)) return;
    // A click with no pointer behind it (detail 0: assistive activation of a tile's button,
    // element.click()) has no position to hit-test: the cell it was sent to is the tile.
    const id = e.detail === 0 ? this._cellIdOf(e) : this.tileAt(e.clientX, e.clientY);
    if (!id) return;
    const mode = this._gesture.tapMode(id);
    if (mode === 'select') { this.adapter.select?.(id, { mouse: true }); return; }
    const act = this._gesture.armed === id ? 'confirm' : 'arm';
    this._gesture.armedId = act === 'arm' ? id : '';
    if (act === 'confirm') { if (this.adapter.confirm) this.adapter.confirm(id); else this.adapter.select?.(id, { mouse: true }); }
    else this.adapter.arm?.(id);
    this._paintMarks();
  }

  // The id of the cell an event was sent to ('' none).
  _cellIdOf(e) {
    const path = e.composedPath ? e.composedPath() : [e.target];
    for (const n of path) {
      if (n === this.scroller) break;
      const id = n?.classList?.contains?.('tg-cell') ? n.dataset?.id : '';
      if (id && this._cells.get(id) === n) return id;
    }
    return '';
  }

  // ---- the dots -----------------------------------------------------------------------

  _dotsDown(e) {
    this._dotsPressed = '';      // a new press: the last one's click can no longer come
    const r = this.dots.getBoundingClientRect?.() || { width: 0, height: 0 };
    const x = this.axis === 'x';
    this._dotsDrag = {
      id: e.pointerId, at: x ? e.clientX : e.clientY, start: this._scrollPos(), moved: false,
      len: (x ? r.width : r.height) || this.pageExtent,
    };
  }

  _dotsMove(e) {
    const d = this._dotsDrag;
    if (!d || e.pointerId !== d.id) return;
    const delta = (this.axis === 'x' ? e.clientX : e.clientY) - d.at;
    if (!d.moved) {
      if (Math.abs(delta) <= TAP_PX) return;
      d.moved = true;
      try { this.dots.setPointerCapture?.(e.pointerId); } catch (err) { /* not capturable */ }
      this.scroller.classList.add('tg-panning');
    }
    const s = dotsPanScroll({ startScroll: d.start, dx: delta, pageW: this.pageExtent, n: this.pages.length, stripW: d.len, size: 1 });
    this.scroller[this.axis === 'x' ? 'scrollLeft' : 'scrollTop'] = s;
    const p = pageAt(s, this.pageExtent, this.pages.length, 1);
    if (p !== this.page) { this._turned(p); this._drawDots(); this._announcePage(); }
  }

  // A dot press that did not move is the tap: it turns the page at its LIFT (item 263), on
  // the press's own pointerup, not on the click the browser may or may not send after it.
  // A touch that lands while the browser still carries the fling of a fast swipe just before
  // (a drag along the dots, a flick) gets no click at all: Chromium spends that tap on
  // stopping the fling, so a dot tapped within ~300 ms of a fast drag did nothing.
  // The press's click, when it comes, is spent: `_dotsPressed` names the press that acted
  // and the next press clears it, so a click that never came swallows nothing later.
  _dotsUp(e) {
    const d = this._dotsDrag;
    if (!d || (e && e.pointerId !== d.id)) return;
    this._dotsDrag = null;
    if (!d.moved) {
      if (e?.type !== 'pointerup' || (e.pointerType === 'mouse' && e.button > 0)) return;
      const b = e.target?.closest ? e.target.closest('.tg-dot') : null;
      const i = b?.dataset?.index;
      if (i == null || b.parentNode !== this.dots) return;
      this._dotsPressed = 'tap';
      this.goPage(Number(i));
      return;
    }
    // The drag's click, if the browser sends one, is not a tap.
    this._dotsPressed = 'drag';
    this.scroller.classList.remove('tg-panning');
    // Snapped pages land on the nearest page; free ones stay where the drag left them.
    if (this.snaps) this.goPage(pageAt(this._scrollPos(), this.pageExtent, this.pages.length, 1));
    else this._nearest();
  }

  _dotClick(e) {
    // The click of a press that acted at its lift (a tap) or dragged. A click with no
    // pointer behind it (detail 0: Enter or Space on a focused dot, assistive activation)
    // is its own activation.
    const spent = this._dotsPressed;
    if (spent && e.detail !== 0) {
      this._dotsPressed = '';
      if (spent === 'tap') e.stopPropagation?.();
      return;
    }
    const b = e.target?.closest ? e.target.closest('.tg-dot') : e.target;
    const i = b?.dataset?.index;
    if (i == null) return;
    e.stopPropagation?.();
    this.goPage(Number(i));
  }

  // ---- the keyboard -------------------------------------------------------------------

  _typing(e) {
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    return !!t && (FIELD.test(t.tagName || '') || t.isContentEditable);
  }

  _onKey(e) {
    if (this._typing(e) || e.altKey || e.ctrlKey || e.metaKey) return;
    // Keys taken on the window: only while this surface is the one on top (the adapter says).
    if (this.adapter.keysOn && !this.adapter.keysOn()) return;
    if (!this.tiles.length) return;
    if (NAV_KEYS.has(e.key)) {
      if (this.navKey(e.key)) e.preventDefault?.();
      return;
    }
    if (e.key === 'Enter' && this.cursor) {
      e.preventDefault?.();
      this.adapter.select?.(this.cursor, { key: true });
      return;
    }
    if (e.key === 'Escape') {
      if (this._gesture.armed) { this.disarm(); this.adapter.disarm?.(); this.adapter.preview?.cancel?.(); e.preventDefault?.(); return; }
      if (this.adapter.escape?.(e)) e.preventDefault?.();
    }
  }

  // One navigation key (arrows, PageUp/PageDown, Home/End): the cursor moves, the page
  // follows. True when it was one. A surface with its own key handler (keyTarget
  // 'adapter': Exposé's type-ahead and filter field) forwards these here.
  //
  // The cursor walks from the shown page: with none yet, or one left on a page since
  // scrolled away from, it starts at the shown page's first tile (an arrow first only
  // shows it there; PageUp/PageDown turn from the shown page).
  navKey(key) {
    if (!NAV_KEYS.has(key) || !this.tiles.length) return false;
    let cur = this.cursor;
    if (!cur || pageOf(this.pages, cur) !== this.page) {
      cur = pageTiles(this.pages, this.page)[0]?.id || '';
      if (!cur) return false;
      if (key.startsWith('Arrow')) { this.setCursor(cur); return true; }
    }
    const r = cursorMove(key, cur, this.pages, this.grid);
    if (!r.id) return false;
    this.setCursor(r.id);
    return true;
  }

  // Move the cursor (the page follows).
  setCursor(id) {
    this.cursor = id || '';
    const p = pageOf(this.pages, this.cursor);
    // The cursor's page in full view (free pages may rest part way: goPage aligns it).
    if (p >= 0) this.goPage(p);
    this._paintMarks();
    this.adapter.onCursor?.(this.cursor);
  }

  // The cell drawn for item `id` (null when none is).
  cell(id) { return this._cells.get(id) || null; }

  // Turn to the page holding `id` (the current window changed from outside). `smooth`
  // false turns at once (a caller about to measure the cell).
  reveal(id, smooth = true) {
    const p = pageOf(this.pages, id);
    if (p >= 0 && p !== this.page) this.goPage(p, smooth);
  }
}

// ---- items the grid does not lay out ----------------------------------------------------
//
// TapItems: the same press rules (tile-grid.js Gesture: one hold time, select-or-arm, a
// still hold keeps the hover, a held finger scrubs) for a surface's items that are not
// cells of a grid: the Windows sidebar's session tabs, clipboard entries, captures and
// marks. They stay where the surface draws them, so the item under a finger is found
// from the DOM (`adapter.item(path)`), and nothing pages. Pointer Events, as the grid.
//
//   const taps = new TapItems({
//     item(path) → { key, el } | null,  control(path) → bool (an item's own control),
//     ignore(path) → bool (not ours: a grid's cells, a field, a drag grip),
//     elementFor(key) → el (after a re-render), selectsOnTap(key),
//     arm(key, el), confirm(key, el), disarm(key),
//     anyArmed() → bool (the surface has an item armed by another binding),
//     disarmAll(), outsideKeeps(path),
//   });
//   taps.attach(root); taps.detach();
//
// With `holdLift: 'restore'` the items are TILES laid out by the surface (the Pinned
// corner boxes, one tile each): a press starts the tile's preview (the clock, as a
// mouse's arrival would), a tap selects, a move before the hold ends the press (the box's
// own scroll has it), a hold scrubs and the held finger slides the look from tile to tile,
// and the lift ends the look — the grid's tile rules (item 277). Adapter:
//   item(path), control(path) (the tile's own controls: not a press at all), ignore(path),
//   tileAt(x, y) → key ('' none: the tile under a point, on top), panAxis(key) → 'x'|'y'|'',
//   preview: { enter(key, how), leave(), cancel() }, select(key),
//   pressing(on) (a touch is down: a surface lifts its platform drag for it),
//   over(key) (the tile a scrub is on, '' none).
export class TapItems {
  constructor(adapter = {}, settings = {}, env = {}) {
    this.adapter = adapter;
    this.settings = { holdMs: HOLD_MS, holdLift: 'keep', ...settings };
    const g = globalThis;
    this.win = env.win || g.window;
    this.now = env.now || (() => (g.performance ? g.performance.now() : Date.now()));
    this.setTimer = env.setTimeout || ((f, ms) => g.setTimeout(f, ms));
    this.clearTimer = env.clearTimeout || ((t) => g.clearTimeout(t));
    this.cancelTapTail = env.cancelTapTail || cancelTapTail;
    this.spendTouch = env.spendTouch || spendTouch;
    this.key = '';
    this._press = null;
    this._root = null;
    this._onDown = (e) => this._down(e);
    this._onTouchMove = (e) => { if (this._press?.held && e.cancelable) e.preventDefault(); };
    this._onCtx = (e) => {
      if (this.now() - (this._touchAt ?? -Infinity) < 1500 && this.adapter.item?.(e.composedPath?.() || [])) e.preventDefault();
    };
  }

  get armed() { return !!this.key; }
  // The touch now down ({ moved, scrubbing } or null), and dropping it unacted (a drag
  // took it over), as TileGridView's.
  get pressing() { const p = this._press; return p ? { moved: !!p.g.moved, scrubbing: !!p.held } : null; }
  cancelPress() { this._end(); }

  attach(root) {
    if (!root || this._root === root) return;
    this.detach();
    this._root = root;
    root.addEventListener('pointerdown', this._onDown);
    root.addEventListener('touchmove', this._onTouchMove, { passive: false });
    root.addEventListener('contextmenu', this._onCtx);
  }

  detach() {
    const r = this._root;
    if (r) {
      r.removeEventListener('pointerdown', this._onDown);
      r.removeEventListener('touchmove', this._onTouchMove, { passive: false });
      r.removeEventListener('contextmenu', this._onCtx);
    }
    this._root = null;
    this._end();
    this.disarm();
  }

  // Arm `key` (its element `el`): the adapter shows its hover.
  arm(key, el) {
    this.key = key;
    this._watch(true);
    this.adapter.arm?.(key, el);
  }

  // Disarm, telling the adapter.
  disarm() {
    const k = this.key;
    if (!k) return;
    this.forget();
    this.adapter.disarm?.(k);
  }

  // Forget the armed item without telling anyone (another binding armed one).
  forget() { this.key = ''; this._watch(false); }

  _tapMode(key) {
    const s = this.adapter.selectsOnTap;
    return !s || s(key) ? 'select' : 'arm-confirm';
  }

  _down(e) {
    if (e.pointerType === 'mouse' || e.isPrimary === false) return;
    const path = e.composedPath?.() || [];
    if (this.adapter.ignore?.(path)) return;
    if (this.settings.holdLift === 'restore') { this._downTile(e, path); return; }
    this._end();
    this._touchAt = this.now();
    const hit = this.adapter.item?.(path) || null;
    const g = new Gesture({ holdMs: this.settings.holdMs, axis: '', tap: 'select-or-arm', selectsOnTap: (k) => this._tapMode(k) === 'select', holdLift: 'keep' });
    g.armedId = this.key;
    g.down(e.clientX, e.clientY, this.now());
    const p = {
      g, pointerId: e.pointerId, key: hit?.key || '', control: !!this.adapter.control?.(path), held: false, scrubbed: false,
      seq: 0, timer: 0,
      move: (ev) => { if (ev.pointerId === p.pointerId) this._move(ev); },
      up: (ev) => { if (ev.pointerId === p.pointerId) this._up(ev); },
      cancel: (ev) => { if (ev.pointerId === p.pointerId) { const s = p.scrubbed; this._end(); if (s) this.disarm(); } },
    };
    this._press = p;
    // A hold arms a select-on-tap item (its hover); the rest arm on a tap.
    if (p.key && !p.control && this._tapMode(p.key) === 'select') {
      bindHold(this, p, () => {
        const el = this.adapter.elementFor?.(p.key);
        if (!el) return;
        p.held = true;
        this.arm(p.key, el);
      });
    }
    this.win.addEventListener('pointermove', p.move, true);
    this.win.addEventListener('pointerup', p.up, true);
    this.win.addEventListener('pointercancel', p.cancel, true);
  }

  _move(e) {
    const p = this._press;
    if (!p) return;
    if (p.tile) { this._moveTile(e); return; }
    if (p.held) {
      // The held finger scrubs: the select-on-tap item under it is the armed one.
      if (p.control) return;
      const doc = this._root?.elementFromPoint ? this._root : this.win.document;
      const at = doc?.elementFromPoint?.(e.clientX, e.clientY);
      const hit = at ? this.adapter.item?.(pathFrom(at)) : null;
      if (!hit || hit.key === this.key || this._tapMode(hit.key) !== 'select') return;
      const el = this.adapter.elementFor?.(hit.key) || hit.el;
      if (el) { p.scrubbed = true; this.arm(hit.key, el); }
      return;
    }
    p.g.move(e.clientX, e.clientY);
    if (p.g.moved) this._end();                    // a scroll or a slide: not a tap, no hold
  }

  _up(e) {
    const p = this._press;
    if (!p) return;
    if (p.tile) { this._upTile(e); return; }
    this._end();
    // The lift of a hold: the item stays armed (its hover); of a scrub, it goes.
    if (p.held) { this.cancelTapTail(); if (p.scrubbed) this.disarm(); return; }
    if (p.g.state !== 'pressed') return;
    if (p.control) {
      // The control acts as it always has; a control of ANOTHER item disarms this one.
      if (this.key && p.key && p.key !== this.key) this.disarm();
      return;
    }
    if (!p.key) {
      // A tap on nothing: it disarms whatever is armed here, and does nothing else.
      if (this.key || this.adapter.anyArmed?.()) { this.cancelTapTail(); this.disarm(); this.adapter.disarmAll?.(); }
      return;
    }
    const act = p.g.lift(p.key);
    const el = this.adapter.elementFor?.(p.key);
    if (!el) { this.disarm(); return; }
    // The act first, then the tap's tail cancelled (a confirm is the item's own click).
    if (act.kind === 'select' || act.kind === 'confirm') {
      this.disarm();
      this.adapter.disarmAll?.();
      this.adapter.confirm?.(p.key, el);
    } else if (act.kind === 'arm') { this.adapter.disarmAll?.(); this.arm(p.key, el); }
    this.cancelTapTail();
  }

  // ---- tiles (holdLift 'restore') ---------------------------------------------------

  _downTile(e, path) {
    if (this.adapter.control?.(path)) return;        // the tile's own controls keep their taps
    const hit = this.adapter.item?.(path) || null;
    if (!hit) return;
    this._end();
    this._touchAt = this.now();
    const g = new Gesture({ holdMs: this.settings.holdMs, axis: this.adapter.panAxis?.(hit.key) || '', tap: 'select', holdLift: 'restore' });
    g.down(e.clientX, e.clientY, this.now());
    const p = {
      g, tile: true, pointerId: e.pointerId, key: hit.key, over: '', held: false, x: e.clientX, y: e.clientY,
      seq: 0, timer: 0,
      move: (ev) => { if (ev.pointerId === p.pointerId) this._move(ev); },
      up: (ev) => { if (ev.pointerId === p.pointerId) this._up(ev); },
      cancel: (ev) => { if (ev.pointerId === p.pointerId) { this._end(); this.adapter.preview?.cancel?.(); } },
    };
    this._press = p;
    bindHold(this, p, () => this._scrubTile());
    this.adapter.pressing?.(true);
    this.win.addEventListener('pointermove', p.move, true);
    this.win.addEventListener('pointerup', p.up, true);
    this.win.addEventListener('pointercancel', p.cancel, true);
    // The press asks for the tile's capture; nothing shows before the hold (item 277).
    this.adapter.preview?.prime?.(hit.key);
  }

  _moveTile(e) {
    const p = this._press;
    p.x = e.clientX; p.y = e.clientY;
    p.g.move(e.clientX, e.clientY);
    if (p.g.moved) clearHold(this, p);      // past the slop: no hold for this press
    if (p.g.state === 'panning') { this._end(); this.adapter.preview?.leave?.(); return; }
    if (p.g.scrubbing) this._overTile(this.adapter.tileAt?.(p.x, p.y) || '');
  }

  _scrubTile() {
    const p = this._press;
    if (!p) return;
    p.held = true;                                  // the scrub keeps the finger
    this._overTile(this.adapter.tileAt?.(p.x, p.y) || '');
  }

  _overTile(key) {
    const p = this._press;
    if (!p || p.over === key) return;
    p.over = key;
    this.adapter.over?.(key);
    if (key) this.adapter.preview?.enter?.(key, { touch: true, scrub: true, immediate: true });
    else this.adapter.preview?.leave?.();
  }

  _upTile(e) {
    const p = this._press;
    const tap = p.g.state === 'pressed';
    this._end();
    if (!tap) { this.cancelTapTail(); this.adapter.preview?.cancel?.(); return; }
    // A tap selects the tile under the finger at the lift; off every tile the press's
    // look ends and the touch's click goes where it falls.
    const key = this.adapter.tileAt?.(e.clientX, e.clientY) || '';
    if (!key) { this.adapter.preview?.cancel?.(); return; }
    this.adapter.select?.(key);
    this.cancelTapTail();
  }

  _end() {
    const p = this._press;
    if (!p) return;
    this._press = null;
    if (p.tile) { p.g.end(); if (p.over) this.adapter.over?.(''); this.adapter.pressing?.(false); }
    clearHold(this, p);
    this.win.removeEventListener('pointermove', p.move, true);
    this.win.removeEventListener('pointerup', p.up, true);
    this.win.removeEventListener('pointercancel', p.cancel, true);
  }

  // While armed: a press outside the root disarms (a finger's press is spent); Escape too.
  _watch(on) {
    const w = this.win;
    if (!w) return;
    if (on && !this._off) {
      const down = (e) => {
        const path = e.composedPath?.() || [];
        const r = this._root;
        if (r && (path.includes(r) || (r.host && path.includes(r.host)))) return;
        if (this.adapter.outsideKeeps?.(path)) return;
        const act = outsideAction({ current: this.key, pointerType: e.pointerType, isPrimary: e.isPrimary });
        if (act === 'pass') return;
        this.disarm();
        if (act !== 'cancel') return;
        e.stopPropagation();
        if (e.cancelable) e.preventDefault();
        this.spendTouch(e.pointerId);
      };
      const key = (e) => {
        if (e.key !== 'Escape' || !this.key) return;
        this.disarm();
        e.preventDefault();
        e.stopPropagation();
      };
      w.addEventListener('pointerdown', down, true);
      w.addEventListener('keydown', key, true);
      this._off = () => { w.removeEventListener('pointerdown', down, true); w.removeEventListener('keydown', key, true); };
    } else if (!on && this._off) {
      this._off();
      this._off = null;
    }
  }
}

// Touch drag and drop — a finger drives the SAME drag the mouse does.
//
// The report (iPhone app, 2026-11-17): "drag and drop on the windows side bar works on
// the desktop … on the iphone [it] doesnt seem accessible. tapping switches right away.
// tap scroll scrolls." Every drag in the app (windows rows: reorder, onto a session to
// link; session tabs: reorder; recents tabs: reorder, onto a view to put the window
// there; pinned tiles: reorder in the bar, out of a corner into the bar) is an HTML
// drag: dragstart / dragover / drop handlers reading and writing a DataTransfer. A
// touch screen never starts one from a tap or a scroll, and iOS's own long-press drag
// is neither discoverable nor reliable inside the app.
//
// So the handlers are not forked: a finger on an item's GRIP (a handle the item shows
// on a touch screen — on an armed row or tab, tile-grid-view.js / tap-hover.js; on every
// pinned tile) PUMPS those same events. dragstart on the item, then, as the finger
// moves, dragenter / dragleave / dragover on whatever is under it, and drop + dragend
// when it lifts — each a MouseEvent carrying the finger's coordinates and one shared
// DataTransfer stand-in, so every handler reads its private type and its payload as it
// does from a mouse. Only the grip takes the touch (touch-action: none on it alone), so
// the list still scrolls and the strip still pans everywhere else. Near the edge of the
// list or strip under the finger it scrolls that way (edgeSpeed). A second finger, or
// Escape, cancels: dragleave and dragend, no drop. A ghost of the item follows the
// finger; each surface draws its own drop indicator, as for a mouse.
//
// The arithmetic (edgeSpeed) is pure and tested (test/touch-drag.test.mjs).

// How close to a scrolling box's edge the finger must be to scroll it, and how fast at
// the very edge (px per frame).
export const EDGE_ZONE = 44;
export const EDGE_MAX = 16;

/** Scroll speed for a finger at `pos` in a box spanning [start, end): negative near the
 *  start, positive near the end, 0 in the middle; ramps up to EDGE_MAX at the edge. */
export function edgeSpeed(pos, start, end, zone = EDGE_ZONE, max = EDGE_MAX) {
  if (!(end > start)) return 0;
  const z = Math.min(zone, (end - start) / 3);
  if (pos < start + z) return -Math.ceil(max * Math.min(1, (start + z - pos) / z));
  if (pos > end - z) return Math.ceil(max * Math.min(1, (pos - (end - z)) / z));
  return 0;
}

// A DataTransfer for synthetic events: the parts the app's handlers use.
export function makeTransfer() {
  const data = new Map();
  return {
    dropEffect: 'move',
    effectAllowed: 'all',
    get types() { return [...data.keys()]; },
    setData(t, v) { data.set(String(t), String(v)); },
    getData(t) { return data.get(String(t)) ?? ''; },
    clearData(t) { if (t == null) data.clear(); else data.delete(String(t)); },
    setDragImage() {},
    items: [],
    files: [],
  };
}

function dragEvent(type, x, y, dt, related = null) {
  const ev = new MouseEvent(type, {
    bubbles: type !== 'dragenter' && type !== 'dragleave' ? true : true,
    cancelable: type !== 'dragleave' && type !== 'dragend',
    composed: true, clientX: x, clientY: y, relatedTarget: related, view: globalThis.window,
  });
  Object.defineProperty(ev, 'dataTransfer', { value: dt });
  return ev;
}

// The element on top at (x, y), through open shadow roots.
export function deepTop(x, y) {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

// The nearest box under `el` that scrolls (through shadow hosts).
function scroller(el) {
  for (let n = el; n; n = n.parentNode || n.host) {
    if (n.nodeType !== 1) continue;
    // A box that turns its own pages under a drag (the pinned grid) is not scrolled.
    if (n.hasAttribute?.('data-drag-noscroll')) return null;
    const cs = getComputedStyle(n);
    const y = /(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1;
    const x = /(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1;
    if (x || y) return { el: n, x, y };
  }
  return null;
}

/**
 * Start a touch drag of `source` from the press `down` (a pointerdown of type touch on
 * its grip). Returns the drag (with .cancel()), or null when the item refused it (its
 * dragstart was prevented). `onEnd(dropped)` runs when it is over.
 */
export function startTouchDrag(source, down, { onEnd = () => {} } = {}) {
  const win = globalThis.window;
  const dt = makeTransfer();
  let x = down.clientX, y = down.clientY;
  const start = dragEvent('dragstart', x, y, dt);
  source.dispatchEvent(start);
  if (start.defaultPrevented) return null;

  // The ghost: a copy of the item's box and words, under the finger.
  const r = source.getBoundingClientRect();
  const ghost = document.createElement('div');
  ghost.setAttribute('data-wt-drag-ghost', '');
  ghost.textContent = (source.querySelector?.('.wname, .btext, .plabel')?.textContent || source.textContent || '').replace(/[×⋯]/g, '').trim().slice(0, 40);
  Object.assign(ghost.style, {
    position: 'fixed', zIndex: '2147483001', pointerEvents: 'none',
    left: '0px', top: '0px', width: `${Math.min(r.width, 260)}px`, minHeight: `${Math.min(r.height, 44)}px`,
    boxSizing: 'border-box', padding: '8px 12px', borderRadius: '10px',
    background: 'var(--wt-c-16213e, #16213e)', color: 'var(--wt-c-eaf0ff, #eaf0ff)',
    border: '2px solid var(--wt-c-4fd6ff, #4fd6ff)', boxShadow: '0 10px 28px rgba(0,0,0,0.5)',
    font: '15px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    opacity: '0.92', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
  });
  document.body.appendChild(ghost);
  const dx = Math.min(r.width, 260) / 2, dy = Math.min(r.height, 44) / 2;
  const place = () => { ghost.style.transform = `translate(${Math.round(x - dx)}px, ${Math.round(y - dy - 28)}px)`; };
  place();

  let over = null;          // element under the finger
  let accepted = false;     // did its last dragover accept the drop?
  let raf = 0;
  let done = false;

  const hover = () => {
    const t = deepTop(x, y);
    if (t !== over) {
      if (over) over.dispatchEvent(dragEvent('dragleave', x, y, dt, t));
      if (t) t.dispatchEvent(dragEvent('dragenter', x, y, dt, over));
      over = t;
    }
    if (!over) { accepted = false; return; }
    const ev = dragEvent('dragover', x, y, dt);
    over.dispatchEvent(ev);
    accepted = ev.defaultPrevented;
  };

  // Scroll the box under the finger while it rests near its edge.
  const tick = () => {
    raf = 0;
    if (done) return;
    const s = over && scroller(over);
    if (!s) return;
    const b = s.el.getBoundingClientRect();
    const vy = s.y ? edgeSpeed(y, b.top, b.bottom) : 0;
    const vx = s.x ? edgeSpeed(x, b.left, b.right) : 0;
    if (!vx && !vy) return;
    const was = [s.el.scrollLeft, s.el.scrollTop];
    s.el.scrollLeft += vx; s.el.scrollTop += vy;
    if (s.el.scrollLeft !== was[0] || s.el.scrollTop !== was[1]) hover();
    raf = requestAnimationFrame(tick);
  };

  const finish = (drop) => {
    if (done) return;
    done = true;
    if (raf) cancelAnimationFrame(raf);
    remove();
    ghost.remove();
    let dropped = false;
    if (drop && over && accepted) {
      const ev = dragEvent('drop', x, y, dt);
      over.dispatchEvent(ev);
      dropped = true;
    } else if (over) {
      over.dispatchEvent(dragEvent('dragleave', x, y, dt, null));
    }
    if (!dropped) dt.dropEffect = 'none';
    source.dispatchEvent(dragEvent('dragend', x, y, dt));
    onEnd(dropped);
  };

  // Two input streams. A finger is followed by its TOUCH events (by identifier): on iOS
  // a pointer stream from a touch can be cancelled (pointercancel) the moment WebKit
  // decides the gesture is a scroll or its own drag, while touch events whose
  // touchstart was cancelled (bindGrip) keep coming. A pen or mouse is followed by its
  // pointer events.
  const touchId = down.touchId;
  const viaTouch = touchId != null;
  const id = down.pointerId;
  const step = (cx, cy) => {
    x = cx; y = cy;
    place();
    hover();
    if (!raf) raf = requestAnimationFrame(tick);
  };
  const find = (list) => { for (const t of list || []) if (t.identifier === touchId) return t; return null; };
  const onMove = (e) => {
    if (e.pointerId !== id) return;
    e.preventDefault();
    step(e.clientX, e.clientY);
  };
  const onUp = (e) => { if (e.pointerId === id) finish(e.type === 'pointerup'); };
  const onOther = (e) => { if (e.pointerType === 'touch' && e.pointerId !== id && !viaTouch) finish(false); };   // a second finger
  const onTouchMove = (e) => {
    const t = find(e.changedTouches);
    if (!t) return;
    if (e.cancelable) e.preventDefault();
    step(t.clientX, t.clientY);
  };
  const onTouchEnd = (e) => { if (find(e.changedTouches)) finish(e.type === 'touchend'); };
  const onTouchStart = (e) => { if (e.touches.length > 1 || !find(e.touches)) finish(false); };   // a second finger
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } };
  const opts = { capture: true, passive: false };
  const on = viaTouch
    ? [['touchmove', onTouchMove], ['touchend', onTouchEnd], ['touchcancel', onTouchEnd], ['touchstart', onTouchStart]]
    : [['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp], ['pointerdown', onOther]];
  // A touch keeps targeting the element it landed on even after that element leaves
  // the document — and then its events never reach the window. The grip can be
  // re-rendered away mid-drag, so its own events are followed too (each handled once).
  const seen = new WeakSet();
  const once = (f) => (e) => { if (seen.has(e)) return; seen.add(e); f(e); };
  const wrapped = on.map(([t, f]) => [t, once(f)]);
  const el = viaTouch ? down.el : null;
  for (const [t, f] of wrapped) { win.addEventListener(t, f, opts); el?.addEventListener(t, f, opts); }
  win.addEventListener('keydown', onKey, true);
  const remove = () => {
    for (const [t, f] of wrapped) { win.removeEventListener(t, f, opts); el?.removeEventListener(t, f, opts); }
    win.removeEventListener('keydown', onKey, true);
  };
  hover();
  return { cancel: () => finish(false), get over() { return over; } };
}

/**
 * Make `grip` a drag handle for `source`: a finger's touchstart on it is cancelled
 * (non-passive) — which on iOS stops the list scrolling, the long-press callout and
 * WebKit's own lift-and-drag — and starts the drag, followed by its touch events; a
 * pen's or mouse's pointerdown starts it followed by pointer events (a mouse drags the
 * item itself, by HTML drag, and normally never sees a grip). The press is stopped at
 * the grip, so nothing under it (a tap-to-arm, a tile's scrub) takes it as its own.
 * `opts.allow()` may refuse (a tile where tiles do not move); `opts.start()` runs as it
 * begins, `opts.onEnd(dropped)` when it is over; `opts.tap()` runs for a finger that
 * lifts without moving. Returns the unbinder.
 */
// How far a finger on a grip moves before it is a drag rather than a tap.
export const GRIP_SLOP = 8;

export function bindGrip(grip, source, opts = {}) {
  const begin = (down) => {
    if (opts.allow && !opts.allow()) return;
    opts.start?.();
    startTouchDrag(typeof source === 'function' ? source() : source, down, { onEnd: opts.onEnd });
  };
  // A finger's drag begins once it has MOVED past the slop; a touch that lifts without
  // moving is a tap on the grip, which counts as a tap on its item (opts.tap) — a
  // second tap aimed at an armed item that lands on its grip still confirms it.
  const onTouch = (e) => {
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    if (e.touches.length !== 1) return;
    const t0 = e.changedTouches[0];
    const id = t0.identifier;
    const win = globalThis.window;
    const opt = { capture: true, passive: false };
    const find = (list) => { for (const t of list || []) if (t.identifier === id) return t; return null; };
    const seen = new WeakSet();
    const off = () => {
      for (const [ty, f] of hs) { win.removeEventListener(ty, f, opt); grip.removeEventListener(ty, f, opt); }
    };
    const move = (ev) => {
      if (seen.has(ev)) return; seen.add(ev);
      const t = find(ev.changedTouches);
      if (!t) return;
      if (ev.cancelable) ev.preventDefault();
      if (Math.abs(t.clientX - t0.clientX) <= GRIP_SLOP && Math.abs(t.clientY - t0.clientY) <= GRIP_SLOP) return;
      off();
      begin({ clientX: t0.clientX, clientY: t0.clientY, touchId: id, el: grip });
    };
    const end = (ev) => {
      if (seen.has(ev)) return; seen.add(ev);
      if (!find(ev.changedTouches)) return;
      off();
      if (ev.type === 'touchend') { if (ev.cancelable) ev.preventDefault(); opts.tap?.(); }
    };
    const hs = [['touchmove', move], ['touchend', end], ['touchcancel', end]];
    for (const [ty, f] of hs) { win.addEventListener(ty, f, opt); grip.addEventListener(ty, f, opt); }
  };
  const onPointer = (e) => {
    e.stopPropagation();
    if (e.pointerType === 'touch' || e.pointerType === 'mouse') return;   // the touchstart (or HTML drag) has it
    e.preventDefault();
    begin(e);
  };
  const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
  grip.addEventListener('touchstart', onTouch, { passive: false });
  grip.addEventListener('pointerdown', onPointer);
  grip.addEventListener('click', stop);
  grip.addEventListener('contextmenu', stop);
  return () => {
    grip.removeEventListener('touchstart', onTouch, { passive: false });
    grip.removeEventListener('pointerdown', onPointer);
    grip.removeEventListener('click', stop);
    grip.removeEventListener('contextmenu', stop);
  };
}

// The grip is drawn by CSS (six dots), never by a font glyph: a symbol the device's
// fonts lack draws nothing at all (2026-11-17: on the iPhone the braille "⠿" left an
// empty box no one could see). Each component writes the same rule (css`` takes no
// values), shown here for reference:
//   .wt-grip::after { content: ''; width: 10px; height: 16px;
//     background: radial-gradient(circle, currentColor 1.7px, transparent 2px) 0 0 / 5px 5.33px; }
export const GRIP_DOTS_CSS = `content: ''; display: block; width: 10px; height: 16px; background-image: radial-gradient(circle, currentColor 1.7px, transparent 2.1px); background-size: 5px 5.334px; background-repeat: repeat;`;

// A finger that lands off the thumbnails puts a window preview away — and does
// nothing else.
//
// The report (iPhone app, 2026-11-17): "tapping on the pinned can preview. tapping not
// on a thumbnail should dismiss the preview". A preview (hover-preview.js: a window's
// screen borrowed into a terminal region) is a pointer's thing — a mouse that rests on
// a tile, or a finger scrubbing the tiles, which ends it on lift (tile-grid.js Gesture). On a
// touch screen nothing should be left showing once the finger is up, but WebKit makes
// that hard to guarantee: after a tap it sends the compat mouse events (mouseenter
// among them) and then leaves `:hover` on the tapped element, so no mouseleave comes
// until something else is tapped. A preview opened that way stays.
//
// The rule, for whatever left a preview up:
//
//   • a finger landing on a THUMBNAIL (a Pinned or Last used tile, an Exposé tile —
//     any element marked data-thumb) is left alone: the tile does what a tap / scrub
//     on it does today (a tap selects, a scrub moves the preview);
//   • a finger landing anywhere else ends the preview, and that whole touch is spent
//     on the dismissal: its pointer and touch events stop at the window, the touch's
//     default actions (compat mouse events, the click, focus, a scroll) are
//     cancelled. In particular a tap on the terminal under a preview neither focuses
//     it (no keyboard popping up on the phone) nor sends tmux a click: the region was
//     showing ANOTHER window's screen, so whatever the finger was aimed at is not
//     what the terminal really has there;
//   • a preview a recents tab or a sidebar item opened by a TAP is that surface's own
//     (the tile grid's press rules, tile-grid-view.js); for the strip: a
//     tap on its tab commits it, a tap on another tab moves it, and the strip ends it
//     on a tap elsewhere with this same spendTouch;
//   • Escape ends a preview too (split-manager.js keydown, unchanged);
//   • a mouse is not affected: it ends a preview by leaving the tile.
//
// "Showing" means a preview is drawn in a region (HoverPreview.activeUnit), or a
// thumbnail is pointing at a window another region already shows (the holder's focus
// frame throbs instead — still something on screen the finger may want gone). A
// sidebar row or recents tab pointing at its own window draws nothing and is not
// treated as a preview here, and the ⌃⌥L switcher's preview is its own to end
// (OWN_DISMISS_SOURCES).
//
// The decision is pure (previewShowing, dismissAction, onThumbnail) and tested under
// node — test/preview-dismiss.test.mjs; the DOM binding is installPreviewDismiss and
// cancelTapTail.

// The HoverPreview sources (preview-glow.js SOURCE) that are thumbnails.
export const THUMB_SOURCES = Object.freeze(['tile', 'expose']);

// Sources whose preview is not this rule's to end: the ⌃⌥L switcher bar holds its
// preview on purpose until Enter / Escape / a press outside the bar, and a finger on
// the bar's own items must reach them (split-manager.js _abortMruSwitcher).
export const OWN_DISMISS_SOURCES = Object.freeze(['switcher']);

// How long after the dismissing touch ends a straggling click / compat mouse event
// is still taken to be its own.
export const TAIL_MS = 700;

/** Is a preview showing that a stray finger should put away? `hover` is a HoverPreview
 *  (or a plain { activeUnit, windowId, source }). */
export function previewShowing(hover, thumbSources = THUMB_SOURCES) {
  if (!hover) return false;
  if (OWN_DISMISS_SOURCES.includes(hover.source)) return false;
  if (hover.activeUnit) return true;
  return !!hover.windowId && thumbSources.includes(hover.source);
}

/** Is any element on an event's composed path a thumbnail (data-thumb)? */
export function onThumbnail(path) {
  for (const el of path || []) {
    if (el && el.dataset && Object.prototype.hasOwnProperty.call(el.dataset, 'thumb')) return true;
  }
  return false;
}

/** What a pointerdown does about a showing preview: 'dismiss' (end it, spend the touch)
 *  or 'pass' (let it through untouched). */
export function dismissAction({ pointerType = '', isPrimary = true, showing = false, thumb = false, owned = false } = {}) {
  if (pointerType !== 'touch' || !isPrimary) return 'pass';
  // A preview the recents strip opened by a hold (tile-grid-view.js) is the strip's to end:
  // a second tap on its tab commits it, and the strip spends a tap elsewhere itself.
  if (owned) return 'pass';
  if (!showing || thumb) return 'pass';
  return 'dismiss';
}

// ---- DOM binding ---------------------------------------------------------------------

const POINTER_TAIL = ['pointermove', 'pointerup', 'pointercancel'];
const TOUCH_TAIL = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];
const MOUSE_TAIL = ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu'];

// Spend one touch: stop its remaining pointer/touch events at the window and cancel
// their default actions, then swallow the compat mouse events and click that may
// still come for it.
//
// The touch is over at its pointerup / pointercancel, not its touchend: a touch event
// goes to the element the finger landed on even after that element has left the
// document, and then never reaches the window — and ending the preview repaints the
// very terminal rows the finger is on. Pointer events do reach it. A touchend that
// does arrive after the pointerup is still this touch's; the next touchstart is not.
export function spendTouch(pointerId) {
  const win = globalThis.window;
  const opts = { capture: true, passive: false };
  let tailUntil = Infinity;
  const stop = (e) => { e.stopPropagation(); if (e.cancelable) e.preventDefault(); };
  const onPointer = (e) => {
    if (e.pointerId !== pointerId) return;
    stop(e);
    if (e.type !== 'pointermove') tail();
  };
  const onTouch = (e) => {
    if (e.type === 'touchstart' && tailUntil !== Infinity) { remove(); return; }   // a new touch
    stop(e);
  };
  const onMouse = (e) => {
    if (performance.now() > tailUntil) { remove(); return; }
    stop(e);
  };
  const remove = () => {
    for (const t of POINTER_TAIL) win.removeEventListener(t, onPointer, opts);
    for (const t of TOUCH_TAIL) win.removeEventListener(t, onTouch, opts);
    for (const t of MOUSE_TAIL) win.removeEventListener(t, onMouse, opts);
    clearTimeout(guard);
  };
  const tail = () => {
    if (tailUntil !== Infinity) return;
    for (const t of POINTER_TAIL) win.removeEventListener(t, onPointer, opts);
    tailUntil = performance.now() + TAIL_MS;
    clearTimeout(guard);
    guard = setTimeout(remove, TAIL_MS + 50);
  };
  for (const t of POINTER_TAIL) win.addEventListener(t, onPointer, opts);
  for (const t of TOUCH_TAIL) win.addEventListener(t, onTouch, opts);
  for (const t of MOUSE_TAIL) win.addEventListener(t, onMouse, opts);
  // A touch whose end never reaches us (the page lost it) must not hold the page.
  let guard = setTimeout(tail, 10000);
}

/** End a showing preview when a finger lands off the thumbnails (see the top). Returns
 *  the uninstaller. */
export function installPreviewDismiss(manager) {
  const win = globalThis.window;
  if (!win || typeof win.addEventListener !== 'function' || !manager) return () => {};
  const onDown = (e) => {
    const hover = manager.hover;
    const act = dismissAction({
      pointerType: e.pointerType,
      isPrimary: e.isPrimary,
      showing: previewShowing(hover),
      thumb: onThumbnail(e.composedPath?.() || []),
      owned: !!manager.toolbar?.tapHovering?.() || !!manager.sidebar?.tapArming?.(),
    });
    if (act !== 'dismiss') return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    hover.cancel();
    spendTouch(e.pointerId);
  };
  const opts = { capture: true };
  win.addEventListener('pointerdown', onDown, opts);
  return () => win.removeEventListener('pointerdown', onDown, opts);
}

/** A tile acted on a tap at its lift (pointerup): cancel the touchend's default, so the
 *  browser sends no compat mouse events (WebKit would leave the tile `:hover`, and its
 *  mouseenter is a preview's start) and no click to act a second time — or, when the
 *  tap closed an overlay, to land on whatever was under it. One-shot.
 *
 *  The touchend goes to the element the touch STARTED on. When the tap closed an
 *  overlay (Exposé disposes its tiles at the pick), that element has left the document,
 *  so the touchend never reaches the window and cannot be cancelled here — and the
 *  browser then sends the compat mousedown / mouseup and the click at the tap's point,
 *  to whatever is under it now (a Pinned tile under Exposé: a second, wrong pick;
 *  2026-11-17). So those are eaten too, at the window, until the click (or the
 *  timeout). */
export const TAP_TAIL_EVENTS = Object.freeze(['mousedown', 'mouseup', 'click']);
export function cancelTapTail() {
  const win = globalThis.window;
  if (!win || typeof win.addEventListener !== 'function') return;
  const opts = { capture: true, passive: false };
  const eatTouch = (e) => { if (e.cancelable) e.preventDefault(); done(); };
  const eatMouse = (e) => {
    if (e.cancelable) e.preventDefault();
    e.stopImmediatePropagation?.();
    e.stopPropagation?.();
    if (e.type === 'click') done();
  };
  const done = () => {
    win.removeEventListener('touchend', eatTouch, opts);
    for (const t of TAP_TAIL_EVENTS) win.removeEventListener(t, eatMouse, opts);
    clearTimeout(timer);
  };
  // pointerup is dispatched before its touchend; a touchend (or a compat click) that
  // has not come by now belongs to some later touch.
  const timer = setTimeout(done, 400);
  win.addEventListener('touchend', eatTouch, opts);
  for (const t of TAP_TAIL_EVENTS) win.addEventListener(t, eatMouse, opts);
}

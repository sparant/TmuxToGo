// Full-screen panels (host bridge profile field `panelFull`, feature `panelFull`).
//
// On a phone-sized screen (the iPhone app sends the field for its closed layout: the
// closed iPhone Duo, or any ordinary narrow iPhone window) the windows list and the
// pinned windows must not compete with the terminal for room. With the field, outside
// a panel region:
//
//   • the windows sidebar, when open, covers the whole box inside the host's insets —
//     the toolbar row too — opaque, with a close button on the right of its head. The
//     terminal under it keeps its exact size (the sidebar is out of the flow, as when
//     it floats; no re-fit, no tmux resize): it is covered, not squeezed. It is a
//     picker there: a tap on a window selects it and closes the list; the rows' other
//     actions (the touch "⋯" menu: pin, rename, kill) leave it open. Wide enough
//     (the closed Duo in landscape) its rows go two to a line, row-wise, as in the
//     panel region (components/sidebar.js); one column in portrait. Float and
//     auto-hide are forced, whatever the saved float|mount and pin|auto say
//     (hosted-sidebar.js sidebarForced).
//   • the pinned windows are not the docked bar nor the corner boxes (the bar reserves
//     its room from the terminal): they are drawn only while OPENED, as a grid of live
//     tiles that fills the same box, with a close button on the right of its head. A
//     tap on a tile selects that window and closes the grid. Opened and closed by
//     setPreviewShown / ⌃⌥H; while closed nothing of them is drawn and nothing is
//     reserved. The opening is this tab's alone: the shared hidden flag (the bar's
//     hide/show, other browsers) is neither read nor written by it, and `previewHidden`
//     in the bridge's state says "not open" (the host's button reads it as off).
//   • while either is open the host's keys are the overlay's, not the covered
//     terminal's (fullKeyTarget): the windows list takes the arrows, Enter, Escape and
//     type-ahead as from a keyboard; the pinned grid closes on Escape and ignores the
//     rest. ⌃⌥ chords still reach the page's chord handler. Escape from a real
//     keyboard closes either too.
//   • a panel region coming, or the field going, closes them (opening a foldable lands
//     in its split's own panel; a rotation within the narrow layout keeps them open,
//     re-laid out).
//
// Without the field (desktops, unhosted pages, a host from before it) nothing here
// applies: the sidebar floats or mounts as saved and the pinned windows are the bar
// and corners, exactly as before.
//
// Dependency-free, so it is unit-tested under node (test/full-panels.test.mjs).

export const FULL_FEATURE = 'panelFull';

// The full-screen panels apply: the profile asks, and the panel is not in a panel
// region (in one it fills the region as before).
export function panelFull(profile, inRegion = false) {
  return profile?.panelFull === true && !inRegion;
}

// Where a host key goes while a full-screen panel is open: 'sidebar' (the windows list
// takes it as a keyboard key), 'pinned' (the grid: Escape closes, the rest is
// swallowed), or null (no full panel open, or a ⌃⌥ chord, which the page's own chord
// handler takes as always). `init` is host-input.js keyEventInit's shape.
export function fullKeyTarget({ sidebarOpen = false, pinnedOpen = false } = {}, init = null) {
  if (!init || typeof init.key !== 'string') return null;
  if (init.ctrlKey && init.altKey) return null;
  if (sidebarOpen) return 'sidebar';
  if (pinnedOpen) return 'pinned';
  return null;
}

// What the pinned grid does with a key: 'close' for Escape, else 'ignore'.
export function pinnedKeyAction(init) {
  return init?.key === 'Escape' ? 'close' : 'ignore';
}

// The full-screen panels close: the field is going, or a panel region is coming
// (`next` is the profile about to be applied; a region in it takes the panels).
export function fullPanelsEnd(wasFull, next) {
  if (!wasFull) return false;
  return !(next?.panelFull === true && !next?.panelRegion);
}

// Typed text, as the windows list's type-ahead keys: one key per character that a
// keyboard could type (control characters dropped), at most `max`.
export function textKeys(text, max = 64) {
  if (typeof text !== 'string') return [];
  const out = [];
  for (const ch of text) {
    if (out.length >= max) break;
    if (ch.length !== 1) continue;
    const cp = ch.charCodeAt(0);
    if (cp < 0x20 || cp === 0x7f) continue;
    out.push(ch);
  }
  return out;
}

// ---- where a full-screen panel goes ---------------------------------------------
//
// The box: the page's own layout size (documentElement.clientWidth × clientHeight,
// what #app and the terminal are laid out in) inside the host's insets, and kept off
// every blocked rectangle (a camera housing) by cutting the box back from the nearer
// of its top and bottom edges. The insets and rectangles are the PROFILE's (set on the
// root by the host bridge as --ttg-full-inset-* and data-ttg-full-blocked), not the
// --ttg-host-inset-* variables, which blocked rectangles redefine for the terminal area
// (with the side bar swiped away they put the list's top 38 px down, under the camera).
//
// `clear` (the profile's panelClear: full screen's cut-outs, the island or a housing the
// terminal runs under) is kept off the same way, but from whichever of the four edges loses
// the least of the box: in landscape the island at the side cuts the box from that side.
export function fullBox({ width = 0, height = 0, insets = {}, blocked = [], clear = [] } = {}) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  let top = n(insets.top), bottom = n(insets.bottom);
  let left = n(insets.left), right = n(insets.right);
  const valid = (b) => b && b.width > 0 && b.height > 0;
  const inside = (b) => !(b.x >= width - right || b.x + b.width <= left || b.y + b.height <= top || b.y >= height - bottom);
  for (const b of Array.isArray(blocked) ? blocked : []) {
    if (!valid(b) || !inside(b)) continue;
    const fromTop = b.y + b.height, fromBottom = height - b.y;
    if (fromTop <= fromBottom) top = Math.max(top, fromTop);
    else bottom = Math.max(bottom, fromBottom);
  }
  for (const b of Array.isArray(clear) ? clear : []) {
    if (!valid(b) || !inside(b)) continue;
    const w = width - left - right, h = height - top - bottom;
    const cuts = [
      ['top', (b.y + b.height - top) * w], ['bottom', (height - bottom - b.y) * w],
      ['left', (b.x + b.width - left) * h], ['right', (width - right - b.x) * h],
    ].sort((p, q) => p[1] - q[1]);
    switch (cuts[0][0]) {
      case 'top': top = b.y + b.height; break;
      case 'bottom': bottom = height - b.y; break;
      case 'left': left = b.x + b.width; break;
      default: right = width - b.x; break;
    }
  }
  return { x: left, y: top, width: Math.max(0, width - left - right), height: Math.max(0, height - top - bottom) };
}

// The containing block's offset in the document for an absolutely positioned child of
// `parent`: the nearest positioned ancestor (light DOM; `getStyle` is getComputedStyle),
// its offsetLeft/offsetTop chain plus its border. Document coordinates, never the
// viewport's: on iOS a fixed element is placed against WebKit's layout viewport, which
// the UI process updates lazily (a tap brings it up to date), so a panel laid out with
// position: fixed could show displaced until then while the in-flow terminal was right.
export function containerOffset(parent, getStyle) {
  let cb = parent;
  while (cb && cb.nodeType === 1 && cb.tagName !== 'HTML' && getStyle(cb).position === 'static') cb = cb.parentElement;
  // None: the initial containing block, at the document's origin.
  // (w and h: its padding box, the size right and bottom are measured from; null for
  // the initial containing block, which is the page's layout size.)
  if (!cb || cb.nodeType !== 1 || cb.tagName === 'HTML') return { x: 0, y: 0, w: null, h: null };
  const cs = getStyle(cb);
  let x = parseFloat(cs.borderLeftWidth) || 0, y = parseFloat(cs.borderTopWidth) || 0;
  for (let el = cb; el; el = el.offsetParent) { x += el.offsetLeft || 0; y += el.offsetTop || 0; }
  return { x, y, w: cb.clientWidth ?? null, h: cb.clientHeight ?? null };
}

// The profile's insets and blocked rectangles as the root carries them (host-bridge.js).
export function fullBoxInputs(doc) {
  const root = doc?.documentElement;
  let blocked = [], clear = [];
  try { blocked = JSON.parse(root?.getAttribute('data-ttg-full-blocked') || '[]'); } catch (e) { blocked = []; }
  try { clear = JSON.parse(root?.getAttribute('data-ttg-full-clear') || '[]'); } catch (e) { clear = []; }
  const v = (k) => parseFloat(root?.style?.getPropertyValue(k)) || 0;
  return {
    width: root?.clientWidth || 0, height: root?.clientHeight || 0,
    insets: { top: v('--ttg-full-inset-top'), right: v('--ttg-full-inset-right'), bottom: v('--ttg-full-inset-bottom'), left: v('--ttg-full-inset-left') },
    blocked,
    clear: Array.isArray(clear) ? clear : [],
  };
}

// What full screen's cut-outs (panelClear) take from the box, as padding: a full-screen panel
// covers the whole box, under the island too (nothing of the terminal shows beside it), and
// keeps what it holds clear of the cut-outs by this padding (user, 2026-12-18: the Windows list
// cut back below the island left the terminal showing in a strip across the top).
export function fullPad(inputs) {
  const outer = fullBox({ ...inputs, clear: [] });
  const inner = fullBox(inputs);
  return {
    box: outer,
    pad: {
      top: inner.y - outer.y,
      left: inner.x - outer.x,
      bottom: (outer.y + outer.height) - (inner.y + inner.height),
      right: (outer.x + outer.width) - (inner.x + inner.width),
    },
  };
}

// Place `el` (absolutely positioned, a child of `parent`'s containing block) on the
// full-screen box less its blocked rectangles, with the cut-outs (panelClear) as the
// padding --ttg-full-pad-t/r/b/l; returns the box. Every call measures again: on opening, and on every
// resize of the page or change of the profile (FullPlacer below).
export function placeFull(el, parent, win = globalThis) {
  const doc = win.document;
  const inputs = fullBoxInputs(doc);
  const { box, pad } = fullPad(inputs);
  const o = containerOffset(parent, (e) => win.getComputedStyle(e));
  const s = el.style;
  // Anchored on all four sides of the containing block, not given a width: when the page
  // changes size the box follows in the same layout, before any event can place it again
  // (a box of fixed px stayed the old size until then).
  const cbW = o.w ?? inputs.width, cbH = o.h ?? inputs.height;
  s.setProperty('--ttg-full-l', `${box.x - o.x}px`);
  s.setProperty('--ttg-full-t', `${box.y - o.y}px`);
  s.setProperty('--ttg-full-r', `${(o.x + cbW) - (box.x + box.width)}px`);
  s.setProperty('--ttg-full-b', `${(o.y + cbH) - (box.y + box.height)}px`);
  s.setProperty('--ttg-full-w', `${box.width}px`);
  s.setProperty('--ttg-full-h', `${box.height}px`);
  s.setProperty('--ttg-full-pad-t', `${pad.top}px`);
  s.setProperty('--ttg-full-pad-r', `${pad.right}px`);
  s.setProperty('--ttg-full-pad-b', `${pad.bottom}px`);
  s.setProperty('--ttg-full-pad-l', `${pad.left}px`);
  return box;
}

// Keeps a full-screen panel placed while it is open: a window resize, the visual
// viewport's, the root's size (ResizeObserver), the bridge's 'tmuxtogo-full-layout'
// event (a profile applied), any transition ending and the page becoming visible again
// each place it again, in the frame they happen; and on opening it is placed at once
// and again on each of the next two animation frames (the iPhone app opens it from its
// windows button while its own choices come up over the page in the same moment).
export const SETTLE_FRAMES = 2;
export class FullPlacer {
  constructor(place, win = globalThis) { this.place = place; this.win = win; this.off = null; }
  start() {
    if (this.off) return;
    const w = this.win;
    const go = () => { try { this.place(); } catch (e) { /* cosmetic */ } };
    w.addEventListener?.('resize', go);
    w.visualViewport?.addEventListener?.('resize', go);
    w.addEventListener?.('tmuxtogo-full-layout', go);
    w.addEventListener?.('transitionend', go, true);
    const vis = () => { if (w.document?.visibilityState !== 'hidden') go(); };
    w.document?.addEventListener?.('visibilitychange', vis);
    let frames = 0;
    let raf = 0;
    const tick = () => { raf = 0; go(); if (++frames < SETTLE_FRAMES && w.requestAnimationFrame) raf = w.requestAnimationFrame(tick); };
    if (w.requestAnimationFrame) raf = w.requestAnimationFrame(tick);
    let ro = null;
    try { ro = new w.ResizeObserver(go); ro.observe(w.document.documentElement); } catch (e) { ro = null; }
    this.off = () => {
      w.removeEventListener?.('resize', go);
      w.visualViewport?.removeEventListener?.('resize', go);
      w.removeEventListener?.('tmuxtogo-full-layout', go);
      w.removeEventListener?.('transitionend', go, true);
      w.document?.removeEventListener?.('visibilitychange', vis);
      if (raf && w.cancelAnimationFrame) w.cancelAnimationFrame(raf);
      ro?.disconnect();
    };
    go();
  }
  stop() { this.off?.(); this.off = null; }
}

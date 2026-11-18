// The panel region's geometry: from a native host's profile (host-bridge.js) —
// `panelRegion`, `hinge` and `insets` — and the page's viewport, where the terminals
// go, where the one panel goes, and how far every piece of floating chrome must keep
// from each edge. Pure: plain numbers in, plain numbers out, so it runs under node
// (test/panel-region.test.mjs). panel-host.js applies the result to the page.
//
// Coordinates are CSS pixels of the page's viewport (the web view), origin top left —
// the same space as position:fixed and getBoundingClientRect. The host sends absolute
// rectangles, so the result depends on the viewport: it is recomputed whenever the
// viewport changes size as well as when the profile changes.
//
// THE MODEL. The region can sit on any side: below the terminals (an open foldable
// held as a book), beside them (held as a laptop, or a region on the right), above or
// to the left. Nothing here assumes "bottom". The terminal area is the viewport inside
// the insets, cut back on one side until it touches neither the region nor the hinge;
// each cut takes the side that leaves the most area. That cut is expressed as the
// four distances from the viewport's edges (`chrome`), which are never less than the
// host's insets: the body pads by them, so the terminals really shrink (xterm refits,
// tmux resizes), and every fixed panel that keeps inside the insets keeps out of the
// region and the hinge as well.

const SIDES = ['top', 'right', 'bottom', 'left'];

const area = (r) => (r ? Math.max(0, r.width) * Math.max(0, r.height) : 0);

// The part of `r` inside [0, 0, w, h], or null when nothing of it is.
export function clampRect(r, w, h) {
  if (!r) return null;
  const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y);
  const x1 = Math.min(w, r.x + r.width), y1 = Math.min(h, r.y + r.height);
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function intersects(a, b) {
  if (!a || !b) return false;
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// The four pieces of `r` on each side of `cut` (above, below, left, right), each the
// full width or height of `r`. Only the ones with area.
function sidesOf(r, cut) {
  const out = [];
  const add = (side, x, y, width, height) => { if (width > 0 && height > 0) out.push({ side, rect: { x, y, width, height } }); };
  add('above', r.x, r.y, r.width, cut.y - r.y);
  add('below', r.x, cut.y + cut.height, r.width, r.y + r.height - (cut.y + cut.height));
  add('left', r.x, r.y, cut.x - r.x, r.height);
  add('right', cut.x + cut.width, r.y, r.x + r.width - (cut.x + cut.width), r.height);
  return out;
}

// The biggest of those pieces (first wins a tie: above, below, left, right).
function biggestSide(r, cut) {
  let best = null;
  for (const s of sidesOf(r, cut)) if (!best || area(s.rect) > area(best.rect)) best = s;
  return best;
}

// Which side of the page the region is on, from the side of it the terminals kept.
const REGION_SIDE = { above: 'bottom', below: 'top', left: 'right', right: 'left' };

// The layout for one viewport and one profile.
//
//   viewport  { width, height }
//   profile   { insets: {top,right,bottom,left}, panelRegion: rect|null, hinge: rect|null,
//               toolbarPlace: 'terminals'|'panel'|'span', blocked: [rect] }
//             (as normalizeProfile in host-bridge.js leaves it)
//   opts      { toolbarH }: the toolbar row's height (44); 0 with profile.toolbarHidden
//             (no row anywhere: 'panel' and 'span' then place nothing)
//
// Returns
//   active    false without a usable region: no region, or one that misses the
//             viewport or lies wholly inside the hinge. The page is then laid out as
//             if panelRegion were null (the hinge alone does nothing).
//   side      'bottom' | 'top' | 'right' | 'left' — where the region is; null if inactive
//   panel     the panel's rectangle: the region, clamped to the viewport, with any
//             overlap with the hinge cut away (the larger remaining piece); null if inactive
//   hinge     the hinge clamped to the viewport, or null
//   terminal  the rectangle left to the toolbar and the terminals
//   chrome    { top, right, bottom, left }: the terminal rectangle as distances from the
//             viewport's edges; equals the insets when inactive
//   toolbar   null, or — with toolbarPlace 'panel' and an active region — the toolbar
//             row's rectangle: the top `toolbarH` px of the region, its full width. The
//             panel is then the part of the region below it, and the terminal rectangle
//             has no toolbar row: the terminals start at its top. A region too short to
//             hold the row and some panel (under twice the row) keeps the toolbar with
//             the terminals (toolbar null).
//             With toolbarPlace 'span' and a region on the left or the right: the top
//             `toolbarH` px of the inset box, its FULL width (over the terminal side,
//             the hinge and the region). The terminal rectangle, the panel and the
//             hinge are each what is left of them under the row's bottom. A region
//             above or below the terminals, a terminal side or panel that would keep
//             less than the row's height under it, or a blocked rectangle in the row,
//             keeps the toolbar with the terminals, as 'terminals' does (toolbar null).
//   toolbarPlace  where the toolbar row went: 'panel', 'span', or null (with the
//             terminals, in the page's column)
//   overlay   true with profile.panelOverlay: the panel is drawn OVER the terminals.
//             The terminal rectangle and chrome are then not cut by the region or the
//             hinge: they are opts.keep's ({ terminal, chrome }: the layout the
//             terminals had before, so nothing re-fits), or the inset box without one.
//             'span' places nothing then (the row stays with the terminals).
export const TOOLBAR_PLACES = Object.freeze(['terminals', 'panel', 'span']);

// The part of `r` under the horizontal line `y` (null when nothing of it is).
function below(r, y) {
  if (!r) return null;
  if (r.y >= y) return r;
  const h = r.y + r.height - y;
  return h > 0 ? { x: r.x, y, width: r.width, height: h } : null;
}

export function regionLayout(viewport, profile, { toolbarH = 44, keep = null } = {}) {
  const W = Math.max(0, Number(viewport?.width) || 0);
  const H = Math.max(0, Number(viewport?.height) || 0);
  const insets = {};
  for (const s of SIDES) {
    const v = Number(profile?.insets?.[s]);
    insets[s] = Number.isFinite(v) && v > 0 ? v : 0;
  }
  const inner = {
    x: insets.left, y: insets.top,
    width: Math.max(0, W - insets.left - insets.right),
    height: Math.max(0, H - insets.top - insets.bottom),
  };
  const inactive = (hinge = null) => ({
    active: false, side: null, panel: null, hinge, terminal: inner, chrome: { ...insets }, toolbar: null, toolbarPlace: null,
  });

  const hinge = clampRect(profile?.hinge, W, H);
  let panel = clampRect(profile?.panelRegion, W, H);
  if (!panel) return inactive(hinge);
  if (hinge && intersects(panel, hinge)) {
    const rest = biggestSide(panel, clampRect(hinge, W, H));
    if (!rest) return inactive(hinge);
    panel = rest.rect;
  }

  // Cut the terminal rectangle back from the region, then from the hinge.
  let terminal = inner;
  let side = null;
  for (const cut of [panel, hinge]) {
    if (!cut || !intersects(terminal, cut)) continue;
    const keep = biggestSide(terminal, cut);
    if (!keep) { terminal = { x: terminal.x, y: terminal.y, width: 0, height: 0 }; break; }
    terminal = keep.rect;
    if (cut === panel) side = REGION_SIDE[keep.side];
  }
  // A region that does not touch the inset box (wholly inside an inset) cuts nothing;
  // it is still where the panel goes. Name its side from where it sits.
  if (!side) {
    const cx = panel.x + panel.width / 2, cy = panel.y + panel.height / 2;
    const dx = cx - W / 2, dy = cy - H / 2;
    side = Math.abs(dy) * W >= Math.abs(dx) * H ? (dy >= 0 ? 'bottom' : 'top') : (dx >= 0 ? 'right' : 'left');
  }
  // The toolbar row at the top of the region (toolbarPlace 'panel'), the panel under it.
  let toolbar = null;
  let place = null;
  let hingeOut = hinge;
  const T = profile?.toolbarHidden === true ? 0 : Math.max(0, Number(toolbarH) || 0);
  if (profile?.toolbarPlace === 'panel' && T > 0 && panel.height >= 2 * T) {
    toolbar = { x: panel.x, y: panel.y, width: panel.width, height: T };
    panel = { x: panel.x, y: panel.y + T, width: panel.width, height: panel.height - T };
    place = 'panel';
  } else if (profile?.toolbarPlace === 'span' && profile?.panelOverlay !== true && T > 0 && (side === 'left' || side === 'right')) {
    // The row across the whole inset box, the terminals and the panel under it.
    const row = { x: inner.x, y: inner.y, width: inner.width, height: Math.min(T, inner.height) };
    const rowB = row.y + row.height;
    const t2 = below(terminal, rowB);
    const p2 = below(panel, rowB);
    const blockedInRow = (Array.isArray(profile?.blocked) ? profile.blocked : [])
      .some((b) => intersects(clampRect(b, W, H), row));
    if (row.height === T && t2 && t2.height >= T && p2 && p2.height >= T && !blockedInRow) {
      toolbar = row;
      terminal = t2;
      panel = p2;
      hingeOut = below(hinge, rowB);
      place = 'span';
    }
  }
  // The part of the panel inside the bottom inset (a region the host runs down to the
  // screen's edge, under a home indicator): the panel's background fills it, its content
  // keeps above it (--wt-panel-pad-bottom).
  const padBottom = Math.max(0, Math.min(panel.height, panel.y + panel.height - (H - insets.bottom)));
  if (profile?.panelOverlay === true) {
    return {
      active: true, side, panel, padBottom, hinge: hingeOut, toolbar, toolbarPlace: place, overlay: true,
      terminal: keep?.terminal ? { ...keep.terminal } : inner,
      chrome: keep?.chrome ? { ...keep.chrome } : { ...insets },
    };
  }
  return {
    active: true,
    side,
    panel,
    padBottom,
    hinge: hingeOut,
    toolbar,
    toolbarPlace: place,
    terminal,
    chrome: {
      top: terminal.y,
      left: terminal.x,
      right: Math.max(0, W - terminal.x - terminal.width),
      bottom: Math.max(0, H - terminal.y - terminal.height),
    },
  };
}

// The CSS variables a layout puts on the root element. --wt-host-inset-* are the
// distances every fixed panel keeps from the viewport's edges (the host's insets,
// widened to keep out of the region and the hinge); --wt-panel-* place the panel.
export function layoutVars(layout) {
  const px = (v) => `${Math.round(v * 100) / 100}px`;
  const vars = {};
  for (const s of SIDES) vars[`--wt-host-inset-${s}`] = px(layout.chrome[s]);
  const p = layout.panel || { x: 0, y: 0, width: 0, height: 0 };
  vars['--wt-panel-x'] = px(p.x);
  vars['--wt-panel-y'] = px(p.y);
  vars['--wt-panel-w'] = px(p.width);
  vars['--wt-panel-h'] = px(p.height);
  vars['--wt-panel-pad-bottom'] = px(layout.padBottom || 0);
  return vars;
}

// The CSS variables for a toolbar row drawn at the top of the panel region
// (layout.toolbar; index.html applies them under html[data-wt-toolbar-panel]). Null
// when the toolbar is with the terminals. The panel's bottom is `panelBottom` (the
// region's, for the menus that hang under the row).
//   --wt-bar-x/y/w/h   the row's rectangle
//   --wt-toolbar-h     0: nothing hangs under a toolbar on the terminal side, so every
//                      piece of floating chrome placed at --wt-toolbar-h +
//                      --wt-host-inset-top starts at the terminals' top
//   --wt-tray-top      where the tools tray and the status menu hang: under the row
//   --wt-tray-right    their right edge's distance from the viewport's: the region's
//   --wt-tray-maxw     never wider than the row
//   --wt-tray-maxh     the status menu stops at the region's bottom (with 'span', the
//                      lower of the region's and the terminal side's bottoms)
// The same variables serve toolbarPlace 'span': the row is then the inset box's top,
// and the tray and the menu hang under its right end.
export function toolbarVars(viewport, layout) {
  const b = layout?.toolbar;
  if (!b) return null;
  const W = Math.max(0, Number(viewport?.width) || 0);
  const px = (v) => `${Math.round(Math.max(0, v) * 100) / 100}px`;
  // Under a row that spans the terminals too, the menu may run down either side.
  let bottom = layout.panel ? layout.panel.y + layout.panel.height : b.y + b.height;
  if (layout.toolbarPlace === 'span' && layout.terminal) bottom = Math.max(bottom, layout.terminal.y + layout.terminal.height);
  return {
    '--wt-bar-x': px(b.x),
    '--wt-bar-y': px(b.y),
    '--wt-bar-w': px(b.width),
    '--wt-bar-h': px(b.height),
    '--wt-toolbar-h': '0px',
    '--wt-tray-top': px(b.y + b.height),
    '--wt-tray-right': px(W - b.x - b.width),
    '--wt-tray-maxw': px(b.width),
    '--wt-tray-maxh': px(bottom - (b.y + b.height) - 16),
  };
}
export const TOOLBAR_VARS = Object.freeze(Object.keys(toolbarVars({ width: 0, height: 0 }, {
  toolbar: { x: 0, y: 0, width: 0, height: 0 }, panel: null,
})));

// A grid for `n` tiles in a w×h box: the column count whose tiles come out biggest
// at the given aspect (width / height), with `gap` px between tiles. Tiles never get
// shorter than `minH`: past that the grid scrolls (rows beyond the box).
export function tileGrid(n, w, h, { aspect = 1.6, gap = 8, minH = 90 } = {}) {
  const count = Math.max(1, Math.floor(n) || 0);
  let best = null;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const tw = (w - gap * (cols - 1)) / cols;
    const th = (h - gap * (rows - 1)) / rows;
    if (tw <= 0 || th <= 0) continue;
    // The size of the biggest picture of that aspect that fits the cell.
    const scale = Math.min(tw / aspect, th);
    if (!best || scale > best.scale + 1e-9) best = { cols, rows, scale, tileW: tw, tileH: th };
  }
  if (!best) return { cols: 1, rows: count, tileW: Math.max(0, w), tileH: minH };
  return { cols: best.cols, rows: best.rows, tileW: best.tileW, tileH: Math.max(minH, best.tileH) };
}

// What the bridge's state reports as `panel`: null with no region, 'none' with a
// region showing nothing, otherwise the panel's name.
export function panelState(active, shown) {
  if (!active) return null;
  return ['sidebar', 'windows', 'marks', 'clipboard', 'preview', 'expose', 'lastUsed'].includes(shown) ? shown : 'none';
}

// ---- blocked rectangles -----------------------------------------------------------
//
// A host's `blocked` rectangles (profile field; host-bridge.js): parts of the web
// view the page must not draw a control or a terminal cell under — a camera housing,
// a lens, a cut-out. Same coordinate space as panelRegion. The rule, applied to the
// box regionLayout left for the toolbar and the terminals (`base.terminal`, i.e.
// inside the insets and out of the region and the hinge):
//
//   1. THE TOOLBAR ROW starts at the top of the box, full width, `toolbarH` tall. For
//      each blocked rectangle it overlaps it keeps to one side of the rectangle: the
//      side away from the box edge the rectangle touches, else the wider side (the
//      left on a tie). If that leaves the row less than `minBarFrac` of the box's
//      width (or the rectangle touches both edges), the row moves down to start
//      under the rectangle at full width instead. Repeated until the row overlaps
//      nothing (each step moves it down or narrows it).
//   2. THE TERMINAL AREA starts under the row, full width, to the bottom of the box.
//      Each blocked rectangle that overlaps it cuts it back on the side that leaves
//      the most area (the panel region's rule; first wins a tie in the order: area
//      above, below, left, right of the rectangle). Rows stay full width: the area is
//      always one rectangle.
//   3. THE ROW GROWS down beside a rectangle it flowed around that reaches below
//      it, as far as the terminal area's top (or the rectangle's bottom, if higher),
//      up to twice its height and never onto a blocked rectangle. Any other gap
//      between the row and the terminal area stays empty.
//
// Rectangles are clipped to the viewport; a rectangle that misses the box (inside an
// inset, the region or the hinge) changes nothing. With none overlapping the box
// the result is `active: false` and the page lays out exactly as without them.
//
// Returns
//   active    whether any rectangle changed the layout
//   box       base.terminal (where toolbar and terminals go without blocked rectangles)
//   toolbar   the toolbar row's rectangle
//   terminal  the terminal area's rectangle (full-width rows; no blocked cell in it)
//   blocked   each rectangle, clipped to the viewport, with
//               toolbar:  'beside' | 'below' | null — how the row kept clear of it
//               terminal: 'top' | 'bottom' | 'left' | 'right' | null — the side of the
//                         terminal area it was cut back from (null: no cut needed)
//             (rectangles wholly outside the viewport are left out)
export const BLOCKED_MAX = 8;
const CUT_SIDE = { above: 'bottom', below: 'top', left: 'right', right: 'left' };

export function blockedLayout(viewport, base, blocked, { toolbarH = 44, minBarFrac = 0.5 } = {}) {
  const W = Math.max(0, Number(viewport?.width) || 0);
  const H = Math.max(0, Number(viewport?.height) || 0);
  const box = base?.terminal || { x: 0, y: 0, width: W, height: H };
  const T = Math.min(toolbarH, box.height);
  const rects = (Array.isArray(blocked) ? blocked : []).slice(0, BLOCKED_MAX)
    .map((r) => clampRect(r, W, H)).filter(Boolean);
  const notes = rects.map((r) => ({ ...r, toolbar: null, terminal: null }));
  // The part of each inside the box (null when it misses the box).
  const inBox = rects.map((r) => {
    const x0 = Math.max(r.x, box.x), y0 = Math.max(r.y, box.y);
    const x1 = Math.min(r.x + r.width, box.x + box.width), y1 = Math.min(r.y + r.height, box.y + box.height);
    return x1 - x0 > 0 && y1 - y0 > 0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
  });
  const plain = {
    active: false,
    box,
    toolbar: { x: box.x, y: box.y, width: box.width, height: T },
    terminal: { x: box.x, y: box.y + T, width: box.width, height: Math.max(0, box.height - T) },
    blocked: notes,
  };
  if (!inBox.some(Boolean)) return plain;

  const EPS = 0.5;
  const boxR = box.x + box.width, boxB = box.y + box.height;

  // 1. The toolbar row.
  let bar = { x: box.x, y: box.y, width: box.width, height: T };
  for (let guard = 0; guard < 4 * BLOCKED_MAX + 4; guard++) {
    const i = inBox.findIndex((r) => r && intersects(r, bar));
    if (i < 0) break;
    const r = inBox[i];
    const left = { x: bar.x, width: r.x - bar.x };
    const right = { x: r.x + r.width, width: bar.x + bar.width - (r.x + r.width) };
    const atLeft = r.x <= box.x + EPS, atRight = r.x + r.width >= boxR - EPS;
    let keep = null;
    if (!(atLeft && atRight)) {
      keep = atLeft ? right : atRight ? left : (right.width > left.width ? right : left);
      if (keep.width < minBarFrac * box.width) keep = null;
    }
    if (keep) {
      bar = { x: keep.x, y: bar.y, width: keep.width, height: T };
      if (notes[i].toolbar !== 'below') notes[i].toolbar = 'beside';
    } else {
      bar = { x: box.x, y: r.y + r.height, width: box.width, height: Math.max(0, Math.min(T, boxB - (r.y + r.height))) };
      notes[i].toolbar = 'below';
      // a row that moved down starts over: earlier "beside" calls were for a row above
      for (const n of notes) if (n.toolbar === 'beside') n.toolbar = null;
    }
    if (bar.height <= 0) break;
  }

  // 2. The terminal area.
  const top = bar.y + bar.height;
  let term = { x: box.x, y: top, width: box.width, height: Math.max(0, boxB - top) };
  inBox.forEach((r, i) => {
    if (!r || !intersects(term, r)) return;
    const keep = biggestSide(term, r);
    if (!keep) { term = { x: term.x, y: term.y, width: 0, height: 0 }; return; }
    term = keep.rect;
    notes[i].terminal = CUT_SIDE[keep.side];
  });

  // 3. The row grows into the gap above the terminal area.
  // Only beside a rectangle the row flowed around that reaches below it.
  const reach = Math.max(-Infinity, ...inBox.map((r, i) => (r && notes[i].toolbar === 'beside' && r.y < top ? r.y + r.height : -Infinity)));
  if (term.y > top && reach > top) {
    let h = Math.min(term.y, reach) - bar.y;
    h = Math.min(h, 2 * T);
    for (const r of inBox) {
      if (!r || r.x >= bar.x + bar.width || r.x + r.width <= bar.x || r.y < top) continue;
      h = Math.min(h, r.y - bar.y);
    }
    if (h > bar.height) bar = { ...bar, height: h };
  }

  return { active: true, box, toolbar: bar, terminal: term, blocked: notes };
}

// The CSS a blocked layout puts on the root element while it is active (all removed
// otherwise; index.html applies the --wt-blk-* ones only under html[data-wt-blocked]).
//   --wt-host-inset-*  floating chrome keeps inside the terminal area: left, right and
//                      bottom are its distances from the viewport's edges; top is its
//                      top less the toolbar height, because everything that hangs
//                      under the toolbar is placed at --wt-toolbar-h + --wt-host-inset-top
//   --wt-toolbar-h     the toolbar row's height
//   --wt-blk-body-*    the body's padding: the row's top, the box's sides, the
//                      terminal area's bottom
//   --wt-blk-bar-*     the toolbar's side margins inside the box
//   --wt-blk-app-*     #app's (and the bottom bar's) margins: the gap under the row,
//                      the terminal area's sides inside the box
//   --wt-blk-top/right/left  the terminal area's distances from those edges (a
//                      full-screen overlay pads by them)
//   --wt-blk-maxw      the terminal area's width (floating panels never wider)
//   --wt-blk-floor     the distance from the terminal area's bottom to the viewport's
export function blockedVars(viewport, bl) {
  const W = Math.max(0, Number(viewport?.width) || 0);
  const H = Math.max(0, Number(viewport?.height) || 0);
  const px = (v) => `${Math.round(Math.max(0, v) * 100) / 100}px`;
  const { box, toolbar: bar, terminal: t } = bl;
  const termB = t.y + t.height;
  return {
    '--wt-host-inset-top': px(t.y - bar.height),
    '--wt-host-inset-right': px(W - t.x - t.width),
    '--wt-host-inset-bottom': px(H - termB),
    '--wt-host-inset-left': px(t.x),
    '--wt-toolbar-h': px(bar.height),
    '--wt-blk-body-top': px(bar.y),
    '--wt-blk-body-right': px(W - box.x - box.width),
    '--wt-blk-body-bottom': px(H - termB),
    '--wt-blk-body-left': px(box.x),
    '--wt-blk-bar-left': px(bar.x - box.x),
    '--wt-blk-bar-right': px(box.x + box.width - bar.x - bar.width),
    '--wt-blk-app-top': px(t.y - bar.y - bar.height),
    '--wt-blk-app-left': px(t.x - box.x),
    '--wt-blk-app-right': px(box.x + box.width - t.x - t.width),
    '--wt-blk-top': px(t.y),
    '--wt-blk-right': px(W - t.x - t.width),
    '--wt-blk-left': px(t.x),
    '--wt-blk-maxw': px(t.width),
    '--wt-blk-floor': px(H - termB),
  };
}
export const BLOCKED_VARS = Object.freeze(Object.keys(blockedVars({ width: 0, height: 0 }, {
  box: { x: 0, y: 0, width: 0, height: 0 }, toolbar: { x: 0, y: 0, width: 0, height: 0 }, terminal: { x: 0, y: 0, width: 0, height: 0 },
})));

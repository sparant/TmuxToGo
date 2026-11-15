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
//   profile   { insets: {top,right,bottom,left}, panelRegion: rect|null, hinge: rect|null }
//             (as normalizeProfile in host-bridge.js leaves it)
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
export function regionLayout(viewport, profile) {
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
    active: false, side: null, panel: null, hinge, terminal: inner, chrome: { ...insets },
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
  return {
    active: true,
    side,
    panel,
    hinge,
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
  return vars;
}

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
  return shown === 'sidebar' || shown === 'preview' || shown === 'expose' ? shown : 'none';
}

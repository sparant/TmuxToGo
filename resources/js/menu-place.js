// Where an item menu (item-menu.js) goes, and in what shape — the part with no DOM.
//
// The report (iPhone app, 2026-11-17): the windows list's "⋯" opened its menu half off
// the screen outside the split view, so it could not even be read; the recents strip's
// "⋯" seemed to do nothing at all. "make sure it's visible in all orientations and
// configurations … it shouldn't flow off of the window and not be visible."
//
// So a menu is never placed by its anchor alone. It is laid out inside the AREA a person
// can actually see and touch: the visual viewport (an on-screen keyboard takes its part
// away), minus the host's insets, minus the host's blocked rectangles (a camera), minus
// a margin — and it never exceeds that area:
//
//   • 'anchored' — enough room (a desktop-wide area): a popup beside its "⋯", by the
//     shared rule (popup-place.js), then clamped into the area;
//   • 'sheet' — a narrow area (a phone, a split half): a sheet across the area's width
//     (up to SHEET_MAX_W), at its bottom, where a thumb is;
//   • 'compact' — a short area (a closed phone in landscape, the keyboard up): the
//     actions as a grid of buttons, several per row, under one header line.
// In every shape the header (name + close) stays put and the action rows scroll inside
// the menu when even that does not fit; nothing is ever clipped by the screen.
//
// Pure and import-free (test/menu-place.test.mjs).

export const MENU_MARGIN = 8;
export const ROW_H = 44;          // one action row, and the close target (44 pt)
export const HEAD_H = 52;         // the header: the item's name and the close button
export const MENU_W = 300;        // an anchored menu's width
export const SHEET_MAX_W = 420;   // a sheet's widest
export const SHEET_BELOW_W = 560; // an area narrower than this gets a sheet
export const COMPACT_COL_W = 150; // a compact grid's narrowest column
export const PAD = 8;             // the menu's own padding, top and bottom together

const rect = (left, top, right, bottom) => ({ left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) });
const fin = (n, d = 0) => (Number.isFinite(n) ? n : d);

/** Do two rects (left/top/right/bottom) overlap with positive area? */
export function overlaps(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** The largest rect inside `area` that overlaps none of `blocked` (each {x,y,width,height}
 *  or left/top/right/bottom). Brute force over the rects' edges — a host sends at most 8. */
export function largestFree(area, blocked = []) {
  const bs = (blocked || []).map((b) => (b && 'x' in b
    ? rect(fin(b.x), fin(b.y), fin(b.x) + fin(b.width), fin(b.y) + fin(b.height))
    : rect(fin(b?.left), fin(b?.top), fin(b?.right), fin(b?.bottom))))
    .filter((b) => b.width > 0 && b.height > 0 && overlaps(b, area));
  if (!bs.length) return area;
  const xs = [...new Set([area.left, area.right, ...bs.flatMap((b) => [b.left, b.right])])]
    .filter((x) => x >= area.left && x <= area.right).sort((a, b) => a - b);
  const ys = [...new Set([area.top, area.bottom, ...bs.flatMap((b) => [b.top, b.bottom])])]
    .filter((y) => y >= area.top && y <= area.bottom).sort((a, b) => a - b);
  let best = rect(area.left, area.top, area.left, area.top);
  let bestA = -1;
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      for (let k = 0; k < ys.length; k++) {
        for (let l = k + 1; l < ys.length; l++) {
          const r = rect(xs[i], ys[k], xs[j], ys[l]);
          const a = r.width * r.height;
          if (a <= bestA) continue;
          if (bs.some((b) => overlaps(b, r))) continue;
          best = r; bestA = a;
        }
      }
    }
  }
  return best;
}

/** The area a menu may use: the layout viewport ∩ the visual viewport (the keyboard),
 *  minus `insets`, minus `blocked`, minus `margin`. */
export function menuArea({ viewport, visual = null, insets = null, blocked = [], margin = MENU_MARGIN } = {}) {
  const vw = fin(viewport?.width), vh = fin(viewport?.height);
  // The host's insets are measured from the layout viewport's edges (a native host keeps clear
  // of its own keyboard by a bottom inset from the window's bottom): taken from the layout
  // viewport first, then cut by the visual viewport. Taken from the visual viewport instead,
  // a keyboard that both shrinks the visual viewport and is in the bottom inset counted twice:
  // the iPhone app's closed portrait with its keyboard up left a 28 pt strip, the form's field
  // clipped out of it, and a tap on the field fell on the scrim and closed the form.
  const ins = insets || {};
  let a = rect(Math.max(0, fin(ins.left)), Math.max(0, fin(ins.top)),
    vw - Math.max(0, fin(ins.right)), vh - Math.max(0, fin(ins.bottom)));
  if (visual && visual.width > 0 && visual.height > 0) {
    const l = fin(visual.left), t = fin(visual.top);
    a = rect(Math.max(a.left, l), Math.max(a.top, t), Math.min(a.right, l + visual.width), Math.min(a.bottom, t + visual.height));
  }
  a = largestFree(a, blocked);
  const m = Math.min(margin, a.width / 4, a.height / 4);
  return rect(a.left + m, a.top + m, a.right - m, a.bottom - m);
}

/** How tall the menu wants to be with `rows` actions in `cols` columns. */
export function menuHeight(rows, cols = 1) {
  return HEAD_H + Math.ceil(Math.max(0, rows) / Math.max(1, cols)) * ROW_H + PAD;
}

/**
 * Lay a menu out in `area` (from menuArea). `anchor` is the "⋯" (left/top/right/bottom),
 * `rows` the number of actions, `wantW` the width its labels would like.
 * → { mode, left, top, width, height, cols } — height is what it may take at most (its
 * rows scroll inside past that); the whole box always lies inside `area`.
 */
export function menuLayout({ area, anchor = null, rows = 1, wantW = MENU_W } = {}) {
  const A = area;
  const full1 = menuHeight(rows, 1);
  const clampBox = (left, top, width, height) => {
    const w = Math.max(0, Math.min(width, A.width));
    const h = Math.max(0, Math.min(height, A.height));
    const l = Math.min(Math.max(left, A.left), A.right - w);
    const t = Math.min(Math.max(top, A.top), A.bottom - h);
    return { left: Math.round(l), top: Math.round(t), width: Math.round(w), height: Math.round(h) };
  };

  // Short: a grid of buttons, as many columns as fit, if one column would not fit.
  if (full1 > A.height && A.width >= 2 * COMPACT_COL_W) {
    const cols = Math.max(1, Math.min(rows, Math.floor(A.width / COMPACT_COL_W)));
    const w = Math.min(A.width, cols * 210);
    const h = Math.min(menuHeight(rows, cols), A.height);
    return { mode: 'compact', cols, ...clampBox(A.left + (A.width - w) / 2, A.bottom - h, w, h) };
  }
  // Narrow: a sheet along the bottom of the area.
  if (A.width < SHEET_BELOW_W || !anchor) {
    const w = Math.min(A.width, SHEET_MAX_W);
    const h = Math.min(full1, A.height);
    return { mode: 'sheet', cols: 1, ...clampBox(A.left + (A.width - w) / 2, A.bottom - h, w, h) };
  }
  // Room: beside the "⋯" — below it, else above, right edges aligned, then clamped.
  const w = Math.min(Math.max(MENU_W, wantW), A.width, 360);
  const h = Math.min(full1, A.height);
  const below = A.bottom - anchor.bottom;
  const above = anchor.top - A.top;
  const top = below >= h || below >= above ? anchor.bottom + 4 : anchor.top - 4 - h;
  const left = anchor.right - w;
  return { mode: 'anchored', cols: 1, ...clampBox(left, top, w, h) };
}

// ---- a tool's form (tool-form.js) -----------------------------------------------
//
// A form (Save Buffer, Transfer Files, the scrollback buffer, find, the split chooser) opened
// without the toolbar's tray — a host listing the tools natively, or a touch screen —
// is its own surface, laid out in the same AREA as an item menu: a sheet along the
// bottom on a narrow area or when nothing anchors it (the host's menu is not in the
// page), else a popup beside the tray button that opened it. Its header (title, ×)
// stays put; the form scrolls inside when it is taller than the area.

export const FORM_MAX_W = 520;    // a form sheet's or popup's widest

/**
 * Lay a form out in `area`. `height` is the form's measured height (0 before it is
 * measured), `wantW` the width it would like, `anchor` the tray button or null.
 * → { mode: 'sheet' | 'anchored', left, top, width, height } inside `area`.
 */
export function formLayout({ area, anchor = null, wantW = 360, height = 0 } = {}) {
  const A = area;
  const h = Math.max(0, Math.min(fin(height), A.height));
  const clamp = (left, top, w) => {
    const l = Math.min(Math.max(left, A.left), A.right - w);
    const t = Math.min(Math.max(top, A.top), A.bottom - h);
    return { left: Math.round(l), top: Math.round(t), width: Math.round(w), height: Math.round(h) };
  };
  if (!anchor || A.width < SHEET_BELOW_W) {
    const w = Math.min(A.width, FORM_MAX_W);
    return { mode: 'sheet', ...clamp(A.left + (A.width - w) / 2, A.bottom - h, w) };
  }
  const w = Math.min(Math.max(fin(wantW, MENU_W), MENU_W), A.width, FORM_MAX_W);
  const below = A.bottom - anchor.bottom;
  const above = anchor.top - A.top;
  const top = below >= h || below >= above ? anchor.bottom + 4 : anchor.top - 4 - h;
  return { mode: 'anchored', ...clamp(anchor.right - w, top, w) };
}

// Which pinned windows are ON SCREEN right now — the windows the recents strip leaves
// out (recents-strip.js "preview suppression").
//
// The report (iPhone app, 2026-11-17): "in the desktop version, when the pinned window
// button is shown, the entries in there are not in the recents bar. this makes sense
// because both are on the screen at the same time. in the iphone app, there are many
// times where the pins are not visible, and the recents bar doesn't have the entries …
// only when pins are visible on screen … should the recents bar omit the pins."
//
// The strip used to ask "is the preview drawn?" (not tucked away), which in a native
// host is true in places where nothing of it can be seen: a split whose panel half shows
// something else (the preview is PARKED there), or a closed phone whose pinned windows
// are a full-screen grid that is not open. Now a pinned window counts only while its
// tile is actually on screen:
//   • the split's panel region showing Pinned: every pinned window;
//   • the panel region showing anything else (parked): none;
//   • the full-screen grid (a host's panelFull): every pinned window while it is open
//     (it then covers the strip anyway), none while it is closed;
//   • otherwise (the bar and the corner boxes), none while tucked away ("Hide pinned
//     windows"); else the bar's windows while the bar is drawn on screen, and each
//     corner box's window while that box is.
// The bar counts as a SURFACE — all its windows or none — not tile by tile: a bar that
// pages or scrolls would otherwise move windows in and out of the strip as it is
// scrolled, and the strip's tabs would come and go under the finger.
//
// Pure (the DOM measuring is pip-overlay.js visibleWindowIds) — test/pins-visible.test.mjs.

/**
 * @param {object} s
 * @param {{windowId: string, slot: string}[]} s.wins  the pinned windows and their slots ('bar' or a corner)
 * @param {string} s.placement  'normal' | 'region' | 'parked'
 * @param {boolean} s.full      a host's full-screen grid is the surface (panelFull, outside a region)
 * @param {boolean} s.fullOpen  …and it is open
 * @param {boolean} s.hidden    tucked away (the bar's hide)
 * @param {boolean} s.barShown  the bar is drawn on screen
 * @param {(corner: string) => boolean} s.cornerShown  that corner's box is drawn on screen
 * @returns {string[]}
 */
export function visiblePinnedIds({ wins = [], placement = 'normal', full = false, fullOpen = false,
  hidden = false, barShown = false, cornerShown = () => false } = {}) {
  const all = (Array.isArray(wins) ? wins : []).filter((w) => w && w.windowId);
  if (!all.length || placement === 'parked') return [];
  if (placement === 'region') return all.map((w) => w.windowId);
  if (full) return fullOpen ? all.map((w) => w.windowId) : [];
  if (hidden) return [];
  return all.filter((w) => (w.slot === 'bar' ? barShown : cornerShown(w.slot))).map((w) => w.windowId);
}

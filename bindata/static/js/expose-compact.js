// When Exposé draws its compact header, and which of its options are not at their
// defaults (the options button's dot).
//
// The full header is a title, a count, the filter, the key hints and four rows of
// segmented buttons (Show, Search, Grid, Sort). On a big desktop window with a mouse
// that is fine. In the fold's panel half (about 585×421), on a phone (382 wide) or on
// any touch screen it leaves no room for the tiles (the user, 2026-11-16: "all the
// settings are visible as controls, leaving no room to see the previews. We only need
// the type filter visible"). There the header is ONE row: the filter field and an
// options button beside it; the four option rows are behind the button.
//
// Decided by Exposé's own room and input, not by what the page runs in:
//   • in a panel region (the `region` attribute), always;
//   • the overlay's box is less than COMPACT_BELOW_HEIGHT high or COMPACT_BELOW_WIDTH
//     wide (CSS px; a box not measured yet does not count);
//   • the primary pointer is coarse (a finger);
//   • a native host has taken the group over (hostSettings has 'expose'): the header
//     was already one row there, and the button opens the host's own settings.
// Otherwise (a big window with a mouse) the full header, as before.
//
// Pure, so it runs under node (test/expose-compact.test.mjs).
import { DEFAULT_GRID } from './expose-density.js';

export const COMPACT_BELOW_HEIGHT = 600;
export const COMPACT_BELOW_WIDTH = 700;

/** True when Exposé should draw the compact header. */
export function exposeCompact({ region = false, hosted = false, coarse = false, width = 0, height = 0 } = {}) {
  if (region || hosted || coarse) return true;
  const w = Number.isFinite(width) && width > 0 ? width : null;
  const h = Number.isFinite(height) && height > 0 ? height : null;
  return (h !== null && h < COMPACT_BELOW_HEIGHT) || (w !== null && w < COMPACT_BELOW_WIDTH);
}

// "Default" is what Exposé shows with nothing stored in the shared `expose` section:
// the registry's fallbacks in settings/expose.js (every window, names only, 3×3,
// session order). The store keeps no separate default, so this is the one place.
export const EXPOSE_DEFAULTS = Object.freeze({
  statusFilter: 'all',
  searchBuffers: false,
  grid: DEFAULT_GRID,
  sort: 'session',
});

/** The option names whose value differs from EXPOSE_DEFAULTS, in that order. */
export function exposeNonDefault(values = {}) {
  return Object.keys(EXPOSE_DEFAULTS).filter((k) => k in values && values[k] !== EXPOSE_DEFAULTS[k]);
}

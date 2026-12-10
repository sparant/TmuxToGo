// The one-line label strip under a window tile — the stoplight dot, the window index
// and its name — shared by every tile surface that shows a grid of live windows: the
// Pinned bar and corner boxes (pip-overlay.js), the Last used panel (which IS a
// <tmuxtogo-pip>) and Exposé's compact tiles (expose-overlay.js).
//
// The user (2026-11-16, the fold's panel half): Exposé "seems to be using different
// layout logic than the Last used panel and the Pinned panel. Those ones seem to
// reserve one line for the text/status etc. and that works well in those views. Try
// to make Exposé more like them so the text doesn't dominate." So the strip is one
// rule set, used by both components, and a tile in Exposé's compact view reads like a
// pinned one: .plabel > .pwork.stoplight, .idx, .name.
//
// The name is windowLabel() (window-label.js), shaped by the Recent ▾ "Labels" toggles.
import { css, unsafeCSS } from 'lit';
import { TILE_GRID_CSS_TEXT } from './tile-grid-view.js';

export const TILE_LABEL_CSS = css`
    .plabel {
      flex: 0 0 auto;
      display: flex; align-items: center; gap: 7px;
      padding: 5px 9px; font-size: 12px; color: var(--ttg-c-d6ddf5, #d6ddf5); white-space: nowrap;
    }
    /* Index + name, drawn the way a recents tab draws them (toolbar.js .tab .sess /
       .wname) and shaped by the same Recent ▾ "Labels" toggles. */
    .plabel .idx { flex: 0 0 auto; color: var(--ttg-c-4a9eff, #4a9eff); font-size: 11px; opacity: 0.85; font-variant-numeric: tabular-nums; }
    .plabel .name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    /* The working stoplight at the head of the label. Look and colours: .stoplight in
       STOPLIGHT_CSS (stoplight-dot.js). */
    .pwork { --stoplight-size: 9px; }
`;

// The tiles' font, as the Pinned bar sets it on its container.
export const TILE_FONT = 'var(--ttg-ui-font)';

// The tile grid's own rules (tile-grid-view.js, item 233: pages, dots, header bands, the
// scrub and cursor marks), beside the label strip's, for a lit surface's `static styles`.
export const TILE_GRID_CSS = unsafeCSS(TILE_GRID_CSS_TEXT);

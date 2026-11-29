// <webtmux-pip> — the live "Preview": a set of read-only, always-fresh previews of
// tmux windows, fed from the shared CaptureCache (the same per-window capture
// buffers Exposé uses) and polled so they stay live. Clicking a preview switches
// the FOCUSED region to that window.
//
// A previewed window is drawn on ONE of two kinds of surface, and which one is the
// window's own property — its SLOT (see preview-slots.js) — not a function of how many
// windows are being previewed:
//
//   • the docked PREVIEW BAR, spanning a screen edge (top/bottom/left/right). The
//     default, and where Ctrl+Alt+I puts a window. Unlike a floating box the bar does
//     NOT cover the terminal — it RESERVES space (via the --wt-preview-* vars that pad
//     #app), so it sits at the terminal's own level. Holds any number of tiles.
//   • a corner PICTURE-IN-PICTURE box, pinned to one of the four screen corners and
//     floating OVER the terminal (z-index 50). Each corner holds at most one window, so
//     up to four windows can be pipped at once — and one window can be pipped while
//     others sit in the bar.
//
// The two used to be one derived shape: one previewed window WAS a corner box, two or
// more WERE a bar, and neither was askable for. So a single window could not be a bar
// tile, adding a second silently dissolved your corner box, and the other three corners
// were unreachable. Now every tile carries the same hover control cluster — the four
// corner buttons (only the ones that are actually free), a "back to the bar" button when
// it is pinned, and a close — so moving a window between the two surfaces is one click
// from wherever it currently is.
//
// A SEPARATE hide/show toggle blanks the whole preview without forgetting the set, so
// you can tuck it away and bring it back with the same windows in the same places. Owned
// by the SplitManager (one instance); the toolbar drives add/remove/hide.
//
// Chrome (bar frame, corner boxes, bar controls) is Lit-rendered; each window's tile —
// xterm, label, stoplight and control cluster — lives in a static `.tiles` container
// reconciled imperatively in _syncTiles(), so a reactive re-render (a bar re-dock, a
// label update) never orphans a terminal.
import { LitElement, html, css } from 'lit';
import { Terminal } from '@xterm/xterm';
import { writeTracked, writesStuck } from '../term-write.js';
import { pinsForced, pinsFloat, pinsOverlay, pinsAutoHides } from '../hosted-pins.js';
import { CaptureCache, placementKey } from '../capture-cache.js';
import { chord } from '../os.js';
import { stateStore } from '../state-store.js';
import { settings } from '../settings-registry.js';
import {
  paintWorkClass, workLabel, workTip, workBadge, workBadgeTip, workBadgeModes, nextBadgeMode,
} from '../stoplight.js';
import { STOPLIGHT_CSS } from '../stoplight-dot.js';
import { TILE_LABEL_CSS } from '../tile-label.js';
import { ALERT_CSS, alertClass, alertTip } from '../alert-flash.js';
import { GLOW_CSS, SOURCE, glows } from '../preview-glow.js';
import { alertOf } from '../work-alerts.js';
import { Tip, TIP_CSS } from '../tooltip.js';
import { ItemMenu, ITEM_MENU_CSS } from '../item-menu.js';
import { tileActions, barActions } from '../item-actions.js';
import {
  BAR, CORNERS, EDGES, CORNER_GLYPH, CORNER_NAME, EDGE_GLYPH, EDGE_NAME,
  PREVIEW_DRAG_TYPE, normalizeSlot, cornerOccupancy, freeCorner, placeWindow,
  tileControls, winsFromState, storedWins, barWins, dropInBar, moveInSet, previewDragPayload, parsePreviewDrag,
  carriesPreviewDrag, tileSide, tileTip, barAxis, clampBarThick, barThickFor, withBarThick,
  dragThick, BAR_THICK_DEFAULT,
} from '../preview-slots.js';
import { labelPrefs, windowLabel } from '../window-label.js';
import {
  TileScrub, SCRUB_HOLD_MS, tileAtPoint, panAxis, tileTouchAction, liftAction,
} from '../tile-scrub.js';
import { cancelTapTail } from '../preview-dismiss.js';
import { fullBox, fullBoxInputs, placeFull, FullPlacer } from '../full-panels.js';
import { pinnedGrid, pageKeeping } from '../pinned-grid.js';
import { pageCount, clampPage, tileBox, pageAt, dotsPanScroll, TAP_PX } from '../last-used.js';
import { revealInView, pageOfIndex } from '../reveal-in-view.js';
import { pointerOrigin } from '../pointer-origin.js';
import { bindGrip } from '../touch-drag.js';
import { visiblePinnedIds } from '../pins-visible.js';
import { xtermTheme, loadTheme } from '../term-theme.js';
import { bindDoubleTap } from '../double-tap.js';
import { emptyTapAction, PressKind } from '../empty-tap.js';
import {
  terminalContentBox, cropBox, fitTransform, CropTracker, sameBox,
} from '../content-bounds.js';

const XTERM_CSS = new URL('../../vendor/xterm.css', import.meta.url).href;
// This webtmux server's identity (its listen port, from config.js), which keys the
// bar's persisted thickness — see "the bar's THICKNESS" in preview-slots.js.
const INSTANCE = (typeof window !== 'undefined' && window.webtmux_instance) || '';
// The paged grid's drag page turn: how close to the left/right edge, and how long held.
const PAGE_EDGE_PX = 36;
const PAGE_DWELL_MS = 550;
const POLL_MS = 1500;      // keep previews live (server coalesces to 500ms)
const STALE_MS = 5000;     // no fresh capture for this long => the window is gone

export class WebtmuxPip extends LitElement {
  static properties = {
    // Reflected so the host CSS (and a debugging eye) can tell a live preview from an
    // empty or tucked-away one: 'on' | 'off'. It no longer names a SHAPE — the shape is
    // per-window now, and both shapes can be on screen at the same time.
    mode: { type: String, reflect: true },
    // Which edge the docked bar is on (reflected for the harness / debugging).
    edge: { type: String, reflect: true },
    // Where the preview is drawn: 'normal' (the bar and the corner boxes), 'region'
    // (every previewed window as a grid in a native host's panel region) or 'parked'
    // (nothing drawn while the region shows another panel). Set by panel-host.js;
    // each window keeps its own slot throughout, so 'normal' puts them all back.
    placement: { type: String, reflect: true },
    // The settings groups a native host draws itself (host bridge `hostSettings`).
    // With 'preview' the bar's dock and hide buttons are not drawn (the host draws
    // them from the settings registry, settings/preview.js); the grip and the tiles'
    // own buttons stay: they act on what is being looked at.
    hostSettings: { type: Array },
    // The host's profile (the bridge sets it): its `pins` field forces the bar to float
    // (hosted-pins.js).
    hostProfile: { type: Object },
    // A host's panelFull (full-panels.js; set by the host bridge): outside a panel
    // region the pinned windows are no bar and no corners, only a full-screen grid
    // while OPENED (_fullOpen, this tab's alone; setFullOpen).
    full: { type: Boolean },
    _fullOpen: { state: true },
    // The page shown of a paged grid (the region, full screen; pinned-grid.js), and the
    // Last used panel's (components/last-used-panel.js), which shares the pager.
    _page: { state: true },
    _wins: { state: true },     // [{windowId, session, label, index, name, slot}]
    _hidden: { state: true },   // true = tucked away (set kept, nothing drawn)
    _stale: { state: true },    // Set<windowId> of windows whose captures stopped
    _focusedWinId: { state: true }, // window id the FOCUSED terminal is showing (self-preview hint)
    // Live drag-to-place state: the tile being dragged, and the insertion GAP in the
    // bar the drop would land in (-1 = not over the bar). Reactive because the SURFACES
    // are Lit-rendered and light up as targets for the length of the drag; the tiles
    // themselves are imperative, so their dragging/insertion classes are painted in
    // _paintDrag(), which a re-render runs anyway.
    _dragId: { state: true },
    _dropIndex: { state: true },
  };

  static styles = [css`
    /* The host draws nothing itself: it holds the docked bar and up to four corner
       boxes, each of which positions ITSELF against the viewport. display:contents keeps
       the host out of the way entirely rather than making it a fixed full-screen layer —
       a layer would be one stacking context, and the bar (below the sidebars) and the
       corner boxes (above the terminal) deliberately sit at different depths. */
    :host { display: contents; }

    /* xterm 6 leaves its viewport layer (under the screen) black; xterm 5 painted
       it the theme's background, which is what shows around the rows. */
    .xterm .xterm-viewport { background-color: var(--term-bg); }

    /* ---- the docked BAR: a strip at terminal z-level (space is reserved by #app
       padding via the --wt-preview-* vars, so it never floats over content) --- */
    .bar { display: none; }
    .bar.on {
      display: flex;
      position: fixed;
      z-index: 30;
      background: var(--wt-c-0e1220, #0e1220);
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      box-sizing: border-box;
      font-family: Menlo, Monaco, "Courier New", monospace;
    }
    /* FLOATING (float|mount, hosted-pins.js): the same strip drawn OVER the terminals,
       which keep their size (_applySpace reserves nothing). Translucent like the other
       overlays; the bottom edge stays above the host's reserved area. */
    .bar.on.float {
      background: color-mix(in srgb, var(--wt-c-0e1220, #0e1220) 82%, transparent);
      -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
      z-index: 45;
    }
    .bar.on.float[edge='bottom'] { bottom: calc(var(--wt-host-inset-bottom, 0px) + var(--wt-panel-pad-bottom, 0px)); }
    .bar[edge='top'] {
      top: calc(var(--wt-toolbar-h, 44px) + var(--wt-host-inset-top, 0px)); left: var(--wt-host-inset-left, 0px); right: var(--wt-host-inset-right, 0px); height: var(--bar-thick, 200px);
      border-width: 0 0 1px 0; flex-direction: row;
    }
    .bar[edge='bottom'] {
      bottom: var(--wt-host-inset-bottom, 0px); left: var(--wt-host-inset-left, 0px); right: var(--wt-host-inset-right, 0px); height: var(--bar-thick, 200px);
      border-width: 1px 0 0 0; flex-direction: row;
    }
    .bar[edge='left'] {
      left: var(--wt-host-inset-left, 0px); top: calc(var(--wt-toolbar-h, 44px) + var(--wt-host-inset-top, 0px)); bottom: var(--wt-host-inset-bottom, 0px); width: var(--bar-thick, 200px);
      border-width: 0 1px 0 0; flex-direction: column;
    }
    /* Inside any MOUNTED sidebars, which keep the screen edge (index.html leaves the
       bar's gap between them and the terminal); a floating one still covers it. */
    .bar[edge='right'] {
      right: calc(var(--wt-sidebar-dock-w, 0px) + var(--wt-host-inset-right, 0px)); top: calc(var(--wt-toolbar-h, 44px) + var(--wt-host-inset-top, 0px)); bottom: var(--wt-host-inset-bottom, 0px); width: var(--bar-thick, 200px);
      border-width: 0 0 0 1px; flex-direction: column;
    }

    /* In a native host's panel region (placement 'region'): the region's rectangle,
       every previewed window in the paged grid (pinned-grid.js), no dock or
       hide controls, no grip. */
    .bar[edge='region'] {
      left: var(--wt-panel-x, 0px); top: var(--wt-panel-y, 0px);
      width: var(--wt-panel-w, 0px); height: var(--wt-panel-h, 0px);
      border-width: 0; flex-direction: column; z-index: 40;
      padding-bottom: var(--wt-panel-pad-bottom, 0px); box-sizing: border-box;
    }
    .bar[edge='region'] .tbtn.corner, .bar[edge='region'] .tbtn.tobar { display: none; }
    /* Full screen (placement 'normal' under a host's panelFull, opened): the whole box
       inside the host's insets, the toolbar row too, opaque, over the page; the grid
       fills it under a head with the close button on the right. Nothing reserved:
       the terminal under it keeps its size. Placed in document coordinates, measured
       on opening and on every resize or profile (full-panels.js placeFull; on the
       iPhone a fixed element follows a layout viewport WebKit updates lazily). */
    .bar[edge='full'] {
      position: absolute;
      left: var(--wt-full-l, 0px); top: var(--wt-full-t, 0px);
      right: var(--wt-full-r, 0px); bottom: var(--wt-full-b, 0px);
      width: auto; height: auto; transform: none;
      border-width: 0; flex-direction: column; z-index: 190;
      background: var(--wt-c-10142a, #10142a);
    }
    /* The PAGED grid (the region and full screen; pinned-grid.js): fixed tiles from a
       fixed grid, pages side by side in a sideways scroller that snaps to them, the
       page dots under it — the Last used panel's pager, which these rules serve too.
       Elsewhere (the bar) the scroller is no box at all and the dots are not drawn. */
    .pages { display: contents; }
    .snaps, .dots { display: none; }
    .bar.paged .pages {
      display: block; position: relative; flex: 1 1 auto; min-height: 0;
      overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory;
      overscroll-behavior: contain; scrollbar-width: none;
    }
    .bar.paged .pages::-webkit-scrollbar { display: none; }
    .bar.paged .pages.panning { scroll-snap-type: none; scroll-behavior: auto; }
    .bar.paged .snaps { display: flex; position: absolute; top: 0; left: 0; height: 100%; pointer-events: none; }
    .bar.paged .snap { flex: 0 0 auto; height: 100%; scroll-snap-align: start; }
    .bar.paged .tiles {
      position: absolute; top: 0; left: 0; height: 100%;
      display: block; padding: 0; overflow: visible;
    }
    .bar.paged .ptile { position: absolute; }
    .bar.paged .dots {
      box-sizing: border-box; flex: 0 0 36px; padding-top: 8px;
      display: flex; align-items: center; justify-content: center; gap: 4px;
      touch-action: none;
    }
    .bar.paged .dot {
      width: 18px; height: 18px; padding: 0; border: none; background: none; cursor: pointer;
      display: flex; align-items: center; justify-content: center;
    }
    .bar.paged .dot::before {
      content: ''; width: 7px; height: 7px; border-radius: 50%;
      background: var(--wt-c-2c5a94, #2c5a94);
    }
    .bar.paged .dot.on::before { background: var(--wt-c-4fd6ff, #4fd6ff); }
    .bar[edge='full'] .tbtn.corner, .bar[edge='full'] .tbtn.tobar { display: none; }
    .full-head {
      flex: 0 0 auto;
      display: flex; align-items: center; gap: 8px;
      min-height: 48px; padding: 0 4px 0 12px;
      border-bottom: 1px solid var(--wt-c-0f3460, #0f3460);
      background: var(--wt-c-16213e, #16213e);
    }
    .full-title {
      flex: 1 1 auto; min-width: 0;
      color: var(--wt-c-eaf0ff, #eaf0ff);
      font: 600 16px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .full-close {
      flex: 0 0 auto; width: 44px; height: 44px; padding: 0;
      display: inline-flex; align-items: center; justify-content: center;
      color: var(--wt-c-cfd8ff, #cfd8ff); background: transparent;
      border: none; border-radius: 8px; font-size: 26px; line-height: 1; cursor: pointer;
    }
    .full-close:active { background: var(--wt-c-0f3460, #0f3460); }
    .bar .empty {
      margin: auto; padding: 16px; max-width: 32em; text-align: center;
      color: var(--wt-c-8fa3c8, #8fa3c8); font-size: 13px; line-height: 1.5;
    }

    /* The resize GRIP: a thin strip along the bar's INNER edge (the one facing the
       terminal). Drag it to set the bar's thickness; double-click to reset it. It sits
       above the tiles so a tile's own drag (reorder / undock) never starts from it. */
    .grip { position: absolute; z-index: 3; background: transparent; touch-action: none; }
    .grip:hover, .grip.active { background: rgba(var(--wt-c-7cc0ff-rgb, 124, 192, 255), 0.45); }
    .bar[edge='top'] .grip    { left: 0; right: 0; bottom: -3px; height: 7px; cursor: ns-resize; }
    .bar[edge='bottom'] .grip { left: 0; right: 0; top: -3px; height: 7px; cursor: ns-resize; }
    .bar[edge='left'] .grip   { top: 0; bottom: 0; right: -3px; width: 7px; cursor: ew-resize; }
    .bar[edge='right'] .grip  { top: 0; bottom: 0; left: -3px; width: 7px; cursor: ew-resize; }

    /* ---- a corner PiP box: one per corner, floating over the terminal ------- */
    .pipbox { display: none; }
    .pipbox.on {
      display: block;
      position: fixed;
      z-index: 50;
      width: 360px;
      background: var(--wt-c-12131f, #12131f);
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      border-radius: 8px;
      box-shadow: 0 10px 34px rgba(0, 0, 0, 0.6);
      overflow: hidden;
      font-family: Menlo, Monaco, "Courier New", monospace;
      /* The box no longer balloons on hover: hovering it previews the window in a real
         terminal region, which is bigger and doesn't cover what the box was over. The
         transition stays for the mini↔normal change below. */
      transition: width 0.2s ease;
    }
    /* Corner offsets clear everything that has already spoken for that edge: the
       toolbar, the two right-edge panels (windows sidebar + copy buffers, each
       publishing the width it occupies, 0 when closed) and — new, now that both can be
       on screen at once — the space the docked BAR reserved. A PiP box that floats over
       the bar would be covering the one surface that was built not to cover anything. */
    /* …and a native host's insets (--wt-host-inset-*, which also keep them out of a
       panel region and its hinge; see js/panel-region.js). */
    .pipbox[corner='tl'] {
      top: calc(var(--wt-toolbar-h, 44px) + var(--wt-host-inset-top, 0px) + var(--wt-preview-top, 0px) + 12px);
      left: calc(var(--wt-host-inset-left, 0px) + var(--wt-preview-left, 0px) + 16px);
    }
    .pipbox[corner='tr'] {
      top: calc(var(--wt-toolbar-h, 44px) + var(--wt-host-inset-top, 0px) + var(--wt-preview-top, 0px) + 12px);
      right: calc(var(--wt-host-inset-right, 0px) + var(--wt-sidebar-w, 0px) + var(--wt-preview-right, 0px) + 16px);
    }
    .pipbox[corner='bl'] {
      bottom: calc(var(--wt-host-inset-bottom, 0px) + var(--wt-preview-bottom, 0px) + 16px);
      left: calc(var(--wt-host-inset-left, 0px) + var(--wt-preview-left, 0px) + 16px);
    }
    .pipbox[corner='br'] {
      bottom: calc(var(--wt-host-inset-bottom, 0px) + var(--wt-preview-bottom, 0px) + 16px);
      right: calc(var(--wt-host-inset-right, 0px) + var(--wt-sidebar-w, 0px) + var(--wt-preview-right, 0px) + 16px);
    }
    /* A box narrower than its 360px when the space between the insets is (a phone, a
       half screen), so it never hangs past them. */
    .pipbox.on { max-width: calc(100vw - var(--wt-host-inset-left, 0px) - var(--wt-host-inset-right, 0px) - var(--wt-sidebar-w, 0px) - 32px); }

    /* Self-preview HINT: a corner box holding the very window the FOCUSED pane is
       already showing is a live copy of what is right in front of you. We don't blank it
       (that made pinning the current window feel like a no-op — nothing appeared);
       instead it shrinks to 1/4 of the normal box (width 360→90, frame 216→54 below) so
       the gesture visibly does something, and pops back to full size on a hover-and-pause
       when you want to read it. Only corner boxes do this; a bar tile reserves its own
       space and covers nothing, so there is nothing to get out of the way. */
    .pipbox.mini { width: 90px; }
    .pipbox.mini:hover { width: 360px; transition-delay: 0.35s; }

    /* The tiles container: a row for top/bottom bars, a column for left/right, and the
       whole box inside a corner PiP. Scrolls when the bar's previews overflow. */
    .tiles {
      flex: 1 1 auto;
      min-width: 0;
      min-height: 0;
      display: flex;
      gap: 8px;
    }
    .pipbox .tiles { padding: 0; gap: 0; height: 100%; }
    .bar[edge='top'] .tiles,
    .bar[edge='bottom'] .tiles { flex-direction: row; overflow-x: auto; overflow-y: hidden; padding: 8px; }
    .bar[edge='left'] .tiles,
    .bar[edge='right'] .tiles { flex-direction: column; overflow-y: auto; overflow-x: hidden; padding: 8px; }

    /* A single preview tile: a scaled screen + a label strip. THE SAME ELEMENT in the
       bar and in a corner box — only its size and border come from the surface it is in.
       Hovering one previews the window in a real terminal region (see hover-preview.js) —
       bigger, in place, and the same gesture everywhere else in the UI. */
    .ptile {
      position: relative;
      display: flex;
      flex-direction: column;
      background: var(--wt-c-12131f, #12131f);
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      border-radius: 6px;
      overflow: hidden;
      box-sizing: border-box;
      /* A preview is a picture of a window and the frame is one button; nothing in
         it is text you drag across (see .screen-host below). */
      user-select: none;
      -webkit-user-select: none;
    }
    /* In a corner box the one tile fills the box (no border/radius of its own). */
    .pipbox .ptile {
      flex: 1 1 auto;
      border: none;
      border-radius: 0;
    }
    /* Bar tile sizing: fixed-ish along the scroll axis, full across it. */
    .bar[edge='top'] .ptile,
    .bar[edge='bottom'] .ptile { flex: 0 0 calc(var(--bar-thick, 200px) * 1.5); height: 100%; }
    .bar[edge='left'] .ptile,
    .bar[edge='right'] .ptile { flex: 0 0 auto; height: calc(var(--bar-thick, 200px) * 0.75); width: 100%; }
    .ptile.current { border-color: var(--wt-c-37d17a, #37d17a); }
    /* Shown in another view (view-identity.js): the dotted "elsewhere" look. */
    .ptile.elsewhere { border-style: dotted; }
    .pipbox .ptile.current { border: none; }

    /* ---- scrubbing with a finger (tile-scrub.js) ------------------------------
       A finger down on a tile and slid across the others previews the window under
       it, as hovering does with a mouse. --tile-touch is set per container by
       _paintTilePan: none while every tile fits (each move is the scrub's), the
       container's own pan axis when it scrolls (a swipe along it still scrolls). No
       callout or selection on a long press — the hold is the scrub's. The tile under
       the finger wears a ring in the focus blue: the touch stand-in for "the one the
       pointer is on", which is why it doesn't glow (preview-glow.js). Its hover
       buttons stay hidden: a finger sliding past them is not reaching for one. */
    .ptile { touch-action: var(--tile-touch, none); -webkit-touch-callout: none; }
    .ptile.scrub-over::after {
      content: ''; position: absolute; inset: 0; z-index: 4; pointer-events: none;
      border: 2px solid var(--wt-c-4a9eff, #4a9eff); border-radius: inherit;
      box-shadow: inset 0 0 12px rgba(var(--wt-c-4a9eff-rgb, 74, 158, 255), 0.45);
    }
    .tiles.scrubbing .tbtn { opacity: 0 !important; pointer-events: none !important; }

    /* ---- drag to place ------------------------------------------------------
       A tile is picked up and put where you want it. THE BAR IS THE DROP TARGET,
       and the only one: within it a drag is a reorder, and from a corner box into it
       a drag is "dock this, HERE". The corners stay button-only — an empty corner
       draws nothing (a .pipbox with no window is display:none), so three of the four
       could not be aimed at with a pointer even if the drop were wired, and a gesture
       that works on the corner that happens to be occupied is worse than one that
       plainly belongs to the bar.

       The pointer says "you can pick this up" only on the frame — .plabel is the one
       part of a tile that is text, and it holds the stoplight dot, which answers a
       hover with its own hint. */
    .ptile[draggable] .pframe { cursor: grab; }
    .ptile.dragging { opacity: 0.4; }
    .ptile.dragging .pframe { cursor: grabbing; }

    /* The insertion line for a bar drop, drawn in the gap before this tile (or after
       the last one). INSIDE the tile's edge, not in the 8px gap beside it: .ptile
       clips its overflow, so a line at a negative offset would not be drawn at all. */
    .ptile.drop-before::before,
    .ptile.drop-end::after {
      content: '';
      position: absolute;
      z-index: 4;
      background: var(--wt-c-6ba8ff, #6ba8ff);
      box-shadow: 0 0 7px rgba(var(--wt-c-6ba8ff-rgb, 107, 168, 255), 0.95);
      pointer-events: none;
    }
    /* A row bar cuts vertically between tiles; a column bar cuts horizontally. */
    .bar[edge='top'] .ptile.drop-before::before,
    .bar[edge='bottom'] .ptile.drop-before::before { top: 0; bottom: 0; left: 0; width: 3px; }
    .bar[edge='top'] .ptile.drop-end::after,
    .bar[edge='bottom'] .ptile.drop-end::after { top: 0; bottom: 0; right: 0; width: 3px; }
    .bar[edge='left'] .ptile.drop-before::before,
    .bar[edge='right'] .ptile.drop-before::before { left: 0; right: 0; top: 0; height: 3px; }
    .bar[edge='left'] .ptile.drop-end::after,
    .bar[edge='right'] .ptile.drop-end::after { left: 0; right: 0; bottom: 0; height: 3px; }
    /* The paged grid reads in rows: the line stands before (or after) the tile. */
    .bar.paged .ptile.drop-before::before { top: 0; bottom: 0; left: 0; width: 3px; }
    .bar.paged .ptile.drop-end::after { top: 0; bottom: 0; right: 0; width: 3px; }

    /* The bar says it is the target for the length of the drag — which is the whole
       instruction for a corner box being dragged, since until the pointer is over the
       bar there is no insertion line to read. */
    .bar.dragging { border-color: var(--wt-c-4a7fd0, #4a7fd0); }

    .pframe {
      position: relative;
      flex: 1 1 auto;
      min-height: 0;
      background: var(--wt-c-1a1a2e, #1a1a2e);
      overflow: hidden;
      cursor: pointer;                 /* the whole preview is click-to-activate */
      border-bottom: 1px solid var(--wt-c-0f3460, #0f3460);
    }
    /* A corner box keeps the classic fixed-height frame. */
    .pipbox .pframe { height: 216px; flex: none; transition: height 0.2s ease; }
    /* Mini self-preview frame: 1/4 height at rest, back to the normal 216 on hover.
       This grow SURVIVES the hover-preview change above, because the mini box holds the
       window the focused region is already showing — so hovering it previews nothing
       (there'd be nothing new to see), and popping it back is the only way to read it. */
    .pipbox.mini .pframe { height: 54px; }
    .pipbox.mini:hover .pframe { height: 216px; transition-delay: 0.35s; }
    /* THE PREVIEW IS INERT — the same rule the Exposé tiles follow, for the same
       reason (see .tile-screen there). The xterm inside a preview is read-only but
       still a live control: it takes mousedown to focus its hidden textarea and
       runs its own selection service, so pressing a preview started selecting the
       snapshot — with the highlight in the wrong place, because the screen is
       CSS-scaled and xterm's hit-testing knows nothing about that — instead of
       pressing the tile. Transparent to the pointer, the whole frame is the single
       click-to-activate target it is documented to be, and the controls / stoplight
       that sit on top of it are unaffected (they are siblings, not children). */
    .screen-host { position: absolute; inset: 0; pointer-events: none; }
    .screen { position: absolute; top: 0; left: 0; transform-origin: top left; }

    /* Dim + tag a preview once its window stops producing captures (closed). */
    .pframe.stale { filter: grayscale(0.8) brightness(0.55); }
    .stale-tag {
      position: absolute; inset: 0;
      display: flex; align-items: center; justify-content: center;
      color: var(--wt-c-ffb4b4, #ffb4b4); font-size: 13px; letter-spacing: 0.04em;
      text-shadow: 0 1px 4px var(--wt-c-000000, #000); pointer-events: none;
    }

    /* The label strip (.plabel, .idx, .name) and the stoplight in it (.pwork): one
       rule set with Exposé's compact tiles — TILE_LABEL_CSS (tile-label.js).

       The stoplight sits at the head of every tile's label (bar tile and corner box
       alike) — where the recents tab has it, next to the name it belongs to. It used
       to sit in the frame's top-right corner, which is also where the "pin top-right"
       button appears on hover; down here it covers nothing, so it is hoverable, and
       the key is what hovering IT says. */

    /* ---- the tile's hover CONTROLS — one cluster, both surfaces --------------
       Where a previewed window is drawn is a property of the window, so the controls
       that move it are a property of the TILE, and a bar tile and a corner box get the
       same ones from the same builder (_paintControls):
         • four corner buttons, laid out at the tile's own corners so the button's
           position IS the placement it names. Only free corners are drawn — a corner
           another window already holds is not a placement, so it is not offered — plus
           this tile's own corner, marked active.
         • "▤" back to the docked bar, shown only when the tile is pinned to a corner.
         • "✕" take this window out of the preview altogether.
       They differ in exactly one thing: buttons are smaller in the bar, whose tiles are
       smaller. */
    .tctl { position: absolute; inset: 0; pointer-events: none; z-index: 3; }
    .tbtn {
      position: absolute;
      display: flex; align-items: center; justify-content: center;
      border-radius: 6px;
      border: 2px solid rgba(var(--wt-c-a0bef5-rgb, 160, 190, 245), 0.85);
      background: rgba(var(--wt-c-090d1c-rgb, 9, 13, 28), 0.9);
      color: var(--wt-c-e2e9fb, #e2e9fb); cursor: pointer; line-height: 1; padding: 0;
      opacity: 0; pointer-events: none;
      transition: opacity 0.12s, transform 0.1s, border-color 0.12s, background 0.12s;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.55);
    }
    .ptile:hover .tbtn { opacity: 1; pointer-events: auto; }
    /* A mini box is 90px wide until the hover-and-pause pops it back to 360; drawing the
       cluster into those 90px would stack every button on top of every other one for a
       third of a second. Hold them until the box has finished growing (the same 0.35s
       delay, plus the 0.2s the width takes). Scoped to :hover so they still vanish the
       instant the pointer leaves. */
    .pipbox.mini .ptile:hover .tbtn { transition-delay: 0.55s; }
    .tbtn.corner { width: 32px; height: 32px; font-size: 18px; }
    .bar .tbtn.corner { width: 26px; height: 26px; font-size: 15px; }
    .tbtn.tl { top: 8px; left: 8px; }
    .tbtn.tr { top: 8px; right: 8px; }
    .tbtn.bl { bottom: 8px; left: 8px; }
    .tbtn.br { bottom: 8px; right: 8px; }
    .tbtn.corner:hover { transform: scale(1.15); border-color: var(--wt-c-7cc0ff, #7cc0ff); background: rgba(var(--wt-c-141c36-rgb, 20, 28, 54), 0.95); color: var(--wt-c-ffffff, #fff); }
    .tbtn.corner.active { border-color: var(--wt-c-37d17a, #37d17a); color: var(--wt-c-37d17a, #37d17a); }
    .tbtn.corner.active:hover { border-color: var(--wt-c-5be39a, #5be39a); color: var(--wt-c-ffffff, #fff); }
    /* Close (top centre) and back-to-the-bar (bottom centre): the two controls that are
       not about a corner get the two edges no corner button claims. */
    .tbtn.close, .tbtn.tobar {
      left: 50%; transform: translateX(-50%);
      width: 34px; height: 26px; font-size: 14px;
    }
    .tbtn.close { top: 8px; border-color: rgba(233, 69, 96, 0.7); }
    .tbtn.tobar { bottom: 8px; }
    .tbtn.close:hover { transform: translateX(-50%) scale(1.12); border-color: var(--wt-c-e94560, #e94560); background: var(--wt-c-e94560, #e94560); color: var(--wt-c-ffffff, #fff); }
    .tbtn.tobar:hover { transform: translateX(-50%) scale(1.12); border-color: var(--wt-c-7cc0ff, #7cc0ff); background: rgba(var(--wt-c-141c36-rgb, 20, 28, 54), 0.95); color: var(--wt-c-ffffff, #fff); }

    /* ---- bar chrome: a compact always-visible control cluster ---------------- */
    .barctl {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 6px;
      background: var(--wt-c-0b0f1c, #0b0f1c);
    }
    .bar[edge='left'] .barctl,
    .bar[edge='right'] .barctl { flex-direction: row; flex-wrap: wrap; justify-content: center; }
    .barctl .grp { display: flex; gap: 4px; }
    .bar[edge='top'] .barctl,
    .bar[edge='bottom'] .barctl { flex-direction: column; justify-content: center; }
    .bbtn {
      width: 28px; height: 28px;
      display: flex; align-items: center; justify-content: center;
      border-radius: 6px;
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      background: var(--wt-c-1a1a2e, #1a1a2e); color: var(--wt-c-cccccc, #ccc);
      cursor: pointer; font-size: 15px; line-height: 1; padding: 0;
    }
    .bbtn:hover { border-color: var(--wt-c-4a9eff, #4a9eff); color: var(--wt-c-ffffff, #fff); }
    .bbtn.active { border-color: var(--wt-c-37d17a, #37d17a); color: var(--wt-c-37d17a, #37d17a); }
    .bbtn.hide { border-color: rgba(233, 69, 96, 0.5); color: var(--wt-c-f3a7b4, #f3a7b4); }
    .bbtn.hide:hover { background: var(--wt-c-e94560, #e94560); color: var(--wt-c-ffffff, #fff); border-color: var(--wt-c-e94560, #e94560); }

    /* ATTENTION FLASH on a thumbnail: the RING variant from alert-flash.js, drawn
       inset on the tile. A thumbnail is there to be read, so it is the one surface
       that must not fill with the alert colour — that would hide the very screen the
       flash is telling you to go and look at. Inset so the tile's own overflow can't
       clip it and its size never changes mid-pulse. */

    /* ---- the same controls on a touch screen: one "⋯" (item-actions.js) ----------
       No hover, so the cluster above never shows (a tap's sticky :hover must not
       reveal it under the finger that just selected the tile); the "⋯" at the end of
       the label strip opens the tile's actions in words instead. Its target is the
       full 44px: the label's height plus the strip of frame above it, at the tile's
       bottom-right corner, where a tap would otherwise select. */
    .plabel .wt-more {
      position: relative; z-index: 4;
      flex: 0 0 auto; align-self: stretch;
      width: 44px; margin: -5px -9px -5px -4px;
    }
    .plabel .wt-more::before {
      content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 44px;
    }
    @media (hover: none), (pointer: coarse) {
      .ptile:hover .tbtn, .pipbox.mini .ptile:hover .tbtn { opacity: 0; pointer-events: none; }
    }
    /* The tile's drag handle on a touch screen (touch-drag.js), at the label's start;
       its target reaches up into the frame like the "⋯"'s. Only where tiles move. */
    .plabel .wt-grip {
      display: none;
      position: relative; z-index: 4;
      flex: 0 0 auto; align-self: stretch; align-items: center; justify-content: center;
      width: 40px; margin: -5px 2px -5px -9px;
      font-size: 16px; line-height: 1; color: var(--wt-c-7cc0ff, #7cc0ff);
      touch-action: none; cursor: grab;
      -webkit-user-select: none; user-select: none;
    }
    .plabel .wt-grip::before { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 44px; }
    .plabel .wt-grip::after { content: ''; display: block; width: 10px; height: 16px; background-image: radial-gradient(circle, currentColor 1.7px, transparent 2.1px); background-size: 5px 5.334px; background-repeat: repeat; }
    /* On a touch screen the dock and hide buttons stand down: the bar's position is a
       tool (tools.pinnedBar) — in a host's tools menu, or the page's own tools tray —
       and the bar gives its whole length to the tiles (the user, 2026-11-17). Only
       where no tools list can be reached does the bar keep its own "⋯" (barmore). */
    .barctl .wt-more.barmore { width: 44px; height: 44px; flex: 0 0 auto; }
    .barctl.only-more { display: none; }
    @media (hover: none), (pointer: coarse) {
      .barctl.only-more { display: flex; }
      .barctl .grp, .barctl .bbtn.hide { display: none; }
      .barctl:not(.with-more):not(.only-more) { display: none; }
    }
    @media (hover: none), (pointer: coarse) {
      .plabel .wt-grip { display: inline-flex; }
    }

    /* TWO LINES on a pinned tile (the user, 2026-11-18: "not enough room to see the
       name alongside the other information"). Line 1 is the window's name alone, the
       full tile width, ellipsis only past it; line 2 holds the grip, stoplight, time,
       index and the "⋯". The name is first by \`order\`, so the DOM (and the controls'
       order on the second line) is as it was. The strip is 3 + 14 + 14 + 4 = 35px
       (was 25): the frame, which is flex:1, gives up the 10px. Last used tiles are the
       same component but draw no grip or "⋯", so they keep their one line. */
    :host(:not(webtmux-last-used)) .plabel {
      flex-wrap: wrap; gap: 0 7px; padding: 3px 9px 4px; line-height: 14px;
    }
    :host(:not(webtmux-last-used)) .plabel .name { order: -1; flex: 0 0 100%; }
    :host(:not(webtmux-last-used)) .plabel .wt-more { margin: -3px -9px -4px auto; }
    :host(:not(webtmux-last-used)) .plabel .wt-grip { margin: -3px 2px -4px -9px; }
  `, TILE_LABEL_CSS, STOPLIGHT_CSS, ALERT_CSS, GLOW_CSS, TIP_CSS, ITEM_MENU_CSS];

  constructor() {
    super();
    // A tap on empty space closes the full-screen grid (empty-tap.js), as its ×.
    this._press = new PressKind();
    this.addEventListener('pointerdown', (e) => this._press.note(e), true);
    this.addEventListener('click', (e) => {
      if (!this.fullOpen || this.region) return;
      const act = emptyTapAction({
        pointerType: this._press.type, path: e.composedPath(), host: this,
        blanks: ['bar', 'full-head', 'pages', 'tiles', 'dots'],
      });
      if (act === 'close') this.setFullOpen(false);
    });
    this.mode = 'off';
    this.placement = 'normal';
    this.hostSettings = [];
    this.hostProfile = null;
    // The bar's EDGE is a shared 'pip' pref → StateStore, as is `corner` — which is no
    // longer where "the" box lives (each pipped window names its own corner) but which
    // corner a NEW pip prefers, and how a pre-slot blob is read back. The window SET +
    // hidden flag are persisted too (for reload restore) but applied once via
    // restoreState(), not from this subscription — so re-adding restored windows can't
    // loop back through the store.
    const pip = stateStore.section('pip');
    this.edge = EDGES.includes(pip.previewEdge) ? pip.previewEdge : 'bottom';
    this._preferCorner = CORNERS.includes(pip.corner) ? pip.corner : 'tr';
    // The bar's thickness on its current axis, and the in-flight grip drag (null when
    // none). While a drag runs the store is not consulted, so a push arriving mid-drag
    // can't yank the edge out from under the pointer.
    this._thick = barThickFor(pip, INSTANCE, this.edge);
    this._resize = null;
    // How a tile's label is shaped: the recents strip's "Labels" toggles (show the
    // session, trim the name), which live in the shared 'toolbar' section. The same
    // prefs, so a window reads the same in the strip and in the bar.
    this._labelPrefs = labelPrefs(stateStore.section('toolbar'));
    stateStore.subscribe((_state, fromRemote) => {
      const p = stateStore.section('pip');
      // LIVE SYNC of the preview itself — the window set, each window's placement,
      // the bar order and the hidden flag. Another browser changed them: show the same
      // here, within a layout push, not only after a reload. (restoreState adopts the
      // blob once at load; without this every open browser kept its own set and the
      // last one to write overwrote the rest.) A local edit still in the store's
      // debounce is replayed on top of what it hands us, so it is not lost. Queued OUT
      // of the subscriber: it runs under the store's _applying guard, which would
      // swallow the prune a dead window's removal has to publish.
      if (fromRemote && stateStore.loadedOnce && !this._syncQueued) {
        this._syncQueued = true;
        setTimeout(() => {
          this._syncQueued = false;
          this._applyPersisted(stateStore.section('pip'));
        }, 0);
      }
      if (EDGES.includes(p.previewEdge)) this.edge = p.previewEdge;
      if (CORNERS.includes(p.corner)) this._preferCorner = p.corner;
      if (!this._resize) this._thick = barThickFor(p, INSTANCE, this.edge);
      // The labels are imperative (see _buildTile), so a render would not reach them —
      // repaint them directly, and only when a toggle actually moved.
      const lp = labelPrefs(stateStore.section('toolbar'));
      if (lp.showSession !== this._labelPrefs.showSession || lp.trimName !== this._labelPrefs.trimName) {
        this._labelPrefs = lp;
        for (const w of this._wins) this._paintLabel(w);
      }
      this.requestUpdate();
    });
    this.cache = null;      // shared CaptureCache — set by SplitManager
    this.manager = null;    // SplitManager — set by SplitManager
    this.onChange = null;   // fired whenever the set / hidden state changes (toolbar sync)
    this._wins = [];        // [{windowId, session, label, index, name, slot}]
    this._hidden = false;
    this.full = false;      // a host's panelFull (full-panels.js)
    this._page = 0;         // the paged grid's page (pinned-grid.js)
    this._grid = null;      // …its grid (pinnedGrid), measured in willUpdate
    this._pageW = 0;
    this._fullOpen = false; // …and the full-screen grid opened (this tab only)
    this._on = false;          // derived in willUpdate: is anything actually drawn?
    this._restoring = false;   // applying a persisted set — writes are suppressed
    // Has the USER changed the preview on this client? Until they have, the shared
    // blob is allowed to re-apply itself over what we restored from the cache.
    this._userTouched = false;
    this._syncQueued = false;  // a remote 'pip' apply is queued (see the subscription)
    this._stale = new Set();
    this._focusedWinId = null; // set by SplitManager: the window the focused pane shows
    this._dragId = '';         // window id of the tile being dragged (see _onTileDragStart)
    this._dropIndex = -1;      // insertion gap in the bar under the pointer, -1 = none
    // The finger scrubbing across the tiles, null when none (see _scrubDown), and
    // until when a click that follows a scrub's own commit is swallowed.
    this._scrub = null;
    this._scrubSwallowClickUntil = 0;
    this._terms = new Map(); // windowId -> {term, screen, cols, rows}
    // A theme change (SplitManager._applyLook) recolours the tiles already made.
    this._onLook = () => { const t = xtermTheme(loadTheme()); for (const r of this._terms.values()) r.term.options.theme = t; };
    this._pollTimer = null;
    // Per-window @wt_working, pushed by the SplitManager (the same map the recents
    // strip reads) so each tile can show its stoplight.
    this._working = new Map();
    // …and the two "how long" readings the recents tab's time-in-state badge is built
    // from (@wt_working_since, #{window_activity}), plus which reading a click on a
    // tile's badge picked — the same per-window override the toolbar keeps.
    this._since = new Map();
    this._activity = new Map();
    this._badgeMode = new Map();
    // Per-window attention flash, from the same shared registry the recents strip and
    // the sidebar read (a WorkAlerts.snapshot()). A tile in the preview is often the
    // ONLY place a window is visible at all, so a window that stops while it is sitting
    // in the bar has to say so on the tile itself — otherwise the preview is the one
    // surface showing you the window and staying silent about it.
    this._alerts = null;
    // Repaint only the tiles whose captures actually arrived. One that only says
    // the window is unchanged (screen and labels) redraws nothing: it is alive.
    this._onCacheUpdate = (e) => {
      const caps = (e && e.detail && e.detail.captures) || [];
      for (const c of caps) {
        if (!this._has(c.windowId)) continue;
        // One tile throwing must not stop the others in this update, and a tile whose
        // terminal is no longer inside its tile (a re-render replaced the element) is
        // repainted even when the capture only says "unchanged".
        try {
          // A terminal whose write queue is stuck (term-write.js) is rebuilt.
          const rec = this._terms.get(c.windowId);
          if (rec) {
            if (writesStuck(rec)) {
              console.error('pinned tile terminal stopped applying writes; rebuilding', c.windowId);
              this._teardownTerm(c.windowId);
              this._paint(c.windowId);
              continue;
            }
          }
          if (c.unchanged && this._termAttached(c.windowId)) this._touch(c.windowId);
          else this._paint(c.windowId);
        } catch (err) {
          // A terminal that throws while painting is wedged: rebuild it from the
          // cache next time rather than staying frozen (the way hide→show did).
          console.error('pinned tile paint failed', c.windowId, err);
          this._teardownTerm(c.windowId);
          try { this._paint(c.windowId); } catch (e2) { this._teardownTerm(c.windowId); }
        }
      }
    };
    // The hover-to-enlarge CSS resizes a corner box; re-letterbox the xterm inside it
    // when that transition settles. Transitions on the boxes bubble to the host.
    this.addEventListener('transitionend', () => this._rescaleAll());
    this._tip = new Tip(this);  // shared hover hint — see tooltip.js
    this._itemMenu = new ItemMenu(this);  // a tile's actions on a touch screen — item-menu.js
  }

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener('webtmux-look', this._onLook);
    // A double tap on the resize grip resets the bar's size, as a double-click does.
    this._unDoubleTap?.();
    this._unDoubleTap = bindDoubleTap(this.renderRoot, (path) => (path.some((n) => n?.classList?.contains('grip'))
      ? { key: 'grip', run: () => this._onGripReset({ preventDefault() {}, stopPropagation() {} }) } : null));
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unDoubleTap?.();
    this._unDoubleTap = null;
    window.removeEventListener('webtmux-look', this._onLook);
    this._tip.dispose();
    this._itemMenu.dispose();
    this._scrubEnd();
    this._teardownAll();
    this._tilePreviewEnd();
    if (this._pollTimer) { clearInterval(this._pollTimer); this._pollTimer = null; }
    this.cache?.removeEventListener('update', this._onCacheUpdate);
    this.mode = 'off';    // so _applySpace releases any reserved edge padding
    this._on = false;
    this._applySpace();
  }

  // ---- public API (driven by SplitManager) -----------------------------------

  get count() { return this._wins.length; }
  get hidden() { return this._hidden; }
  hasWindow(id) { return this._has(id); }
  // Where a previewed window is drawn: 'bar', a corner, or null when it isn't previewed.
  slotOf(id) { return this._wins.find((w) => w.windowId === id)?.slot || null; }
  // The windows the preview is currently SHOWING. The SplitManager treats these as
  // covered when deciding what the strip's overflow arrow still has to announce — a
  // tile flashing in the bar (or in a corner box) has already done the arrow's job for
  // that window.
  //
  // Empty while the preview is tucked away: a hidden tile flashes at nobody, and
  // counting it would let the arrow go quiet about a window that has no visible
  // surface anywhere — the exact failure the arrow exists to prevent.
  windowIds() { return this._drawn ? this._wins.map((w) => w.windowId) : []; }
  // Every window in the set, drawn or tucked away (the sidebar's pins).
  allWindowIds() { return this._wins.map((w) => w.windowId); }
  // The pinned windows in their pinned order, drawn or not (worklist item 191: the host's arrows
  // and the two-finger swipe step in it once Pinned was the panel used last).
  pinnedOrder() { return this._wins.map((w) => ({ id: w.windowId, session: w.session || '', name: w.name || '' })); }

  // The pinned windows whose tile is ON SCREEN right now (pins-visible.js): the ones
  // the recents strip leaves out. The bar and each corner box are measured as drawn.
  visibleWindowIds() {
    const shown = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return false;
      if (r.right <= 0 || r.bottom <= 0 || r.left >= (globalThis.innerWidth || 0) || r.top >= (globalThis.innerHeight || 0)) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    };
    const root = this.renderRoot;
    return visiblePinnedIds({
      wins: this._wins,
      placement: this.placement,
      full: this._fullOn,
      fullOpen: !!this._fullOpen,
      hidden: !this._drawn,
      barShown: shown(root?.querySelector('.bar.on')),
      cornerShown: (c) => shown(root?.querySelector(`.pipbox.on[corner="${c}"]`)),
    });
  }

  // Drawn unless tucked away — and always in a native host's panel region, where
  // showing the preview is the split's own choice: it never touches the hidden flag
  // (which is the person's, and shared through the store), so the preview is tucked
  // away again, here and in every other browser, the moment the region goes.
  //
  // Under a host's panelFull (outside a region) only while opened (setFullOpen): the
  // hidden flag is not read there, and not written.
  get _drawn() {
    if (this.placement === 'region') return true;
    if (this._fullOn) return this._fullOpen;
    return !this._hidden;
  }

  // The bar (or the full-screen grid) is on screen: the settings registry names the
  // preview the element in front then (settings-registry.js currentOf), so a host's
  // dialogue opens on Pinned, with the bar's position first.
  get barShown() {
    if (!this._on || this.placement !== 'normal') return false;
    return this.fullOpen || this._wins.some((w) => w.slot === BAR);
  }
  // The docked bar floats over the terminals (they keep their size) rather than being
  // mounted beside them: the saved float|mount (`pip.barOverlay`), forced by a host's
  // `pins: 'floating'`, or as the app's view says (`viewDocked`/`viewFloating`, hosted-pins.js).
  get barFloating() {
    return pinsFloat(stateStore.section('pip'), this.hostProfile);
  }
  // The person's saved float|mount alone (no host forcing, no view): the bridge reports it once
  // (state.pinsSaved) so the app can take it as the first choice it keeps.
  get savedFloat() {
    return pinsOverlay(stateStore.section('pip'), false);
  }
  // The float|mount value is written through here, which re-lays the bar out.
  setBarOverlay(v) {
    stateStore.patchSection('pip', { barOverlay: !!v });
    this.requestUpdate();
    this.updateComplete.then(() => { this._applySpace(); this._rescaleAll(); });
  }

  // The DOCKED bar is on screen beside the terminal: not the full-screen grid (nor a
  // host's panelFull at all), not the panel region, not only corner boxes, not hidden
  // or empty. While it is, the tools list carries "Pinned bar position"
  // (settings/tools.js tools.pinnedBar).
  get barDocked() {
    return !!this._on && this.placement === 'normal' && !this._fullOn && this._wins.some((w) => w.slot === BAR);
  }

  // Can a finger reach a tools list that carries tools.pinnedBar? A host draws the
  // tools (hostSettings has 'tools'), or the page's toolbar is on screen with its
  // "More tools" button. Where neither, the bar keeps its own "⋯".
  _toolsReachable() {
    if (Array.isArray(this.hostSettings) && this.hostSettings.includes('tools')) return true;
    const tb = this.manager?.toolbar;
    const fold = tb?.renderRoot?.querySelector?.('.tbtn.fold');
    if (!fold) return false;
    const r = fold.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // ---- full screen (a host's panelFull, full-panels.js) -------------------------

  // The full-screen mode applies: the host asks, and the preview is not in (or parked
  // by) a panel region.
  get _fullOn() { return !!this.full && this.placement === 'normal'; }
  // The full-screen grid is open.
  get fullOpen() { return this._fullOn && !!this._fullOpen; }
  // What "hidden" means to the toolbar and the host's state (previewHidden): under
  // panelFull, not open; else the person's hidden flag.
  get looksHidden() { return this._fullOn ? !this._fullOpen : this._hidden; }

  // Open or close the full-screen grid. Opening with nothing pinned answers false and
  // changes nothing; outside the mode, false. Neither the shared hidden flag nor the
  // set is touched (nothing is persisted): it is this tab's view.
  setFullOpen(on) {
    if (!this._fullOn) return false;
    const v = !!on;
    if (v && !this._wins.length) return false;
    if (this._fullOpen === v) return true;
    this._fullOpen = v;
    if (v) this.cache?.request(this._wins.map((w) => w.windowId), true);
    else { this._tip?.leave?.(); this.manager?.hover?.cancel?.(); }
    this._watchFull(v);
    this._syncPolling();
    this.requestUpdate();
    if (this.onChange) this.onChange();
    return true;
  }
  _has(id) { return this._wins.some((w) => w.windowId === id); }

  // The window the FOCUSED terminal is currently showing. A corner box holding exactly
  // this window shrinks to a hint rather than floating a live copy of what you are
  // already looking at (see the .pipbox.mini rules). Reactive state, so a change
  // re-derives which box is mini; a no-op when unchanged.
  setFocusedWindow(id) {
    const v = id || null;
    if (this._focusedWinId === v) return;
    this._focusedWinId = v;
  }

  // Add a window to the preview (no-op if already present). meta = {index,name,session}.
  // Lands in the docked bar unless a slot is named — the bar is the placement that
  // covers nothing and has no capacity limit, so it is what a keystroke should mean.
  addWindow(id, meta = {}, slot = BAR) {
    if (!id || this._has(id)) return;
    this._wins = placeWindow([...this._wins, this._entry(id, meta, slot)], id, slot);
    // Adding reveals — unless a host's view is the writer of what shows (item 102 R1): then a
    // window pinned (or restored from the shared store) leaves the hidden flag to the view.
    if (!this._viewWriter) this._hidden = false;   // view-gate: adding reveals only without a view writer
    this._ensurePolling();
    this.cache?.request([id], true);   // prime a capture immediately
    this._changed();
    if (!this._restoring) this._wanted();
  }

  // Asked for while parked (a window added, the preview shown): the panel host puts
  // the preview in the region (panel-host.js).
  _wanted() {
    if (this.placement !== 'parked') return;
    try { window.dispatchEvent(new CustomEvent('webtmux-preview-wanted')); } catch (e) {}
  }

  // The panel region changed size: re-grid and re-letterbox.
  regionResized() {
    if (this.placement !== 'region') return;
    this.requestUpdate();
    this.updateComplete.then(() => { this._rescaleAll(); this._scrollToPage(false); });
  }

  // Remove a window from the preview.
  removeWindow(id) {
    if (!this._has(id)) return;
    this._wins = this._wins.filter((w) => w.windowId !== id);
    this._teardownTerm(id);
    this._stale.delete(id);
    this._changed();
  }

  // Drop every previewed window whose window has closed (gone(id, session) → true) —
  // a bar tile or a corner box alike. The SplitManager calls this with the same test
  // that prunes the recents strip. Not a user edit, so it doesn't stop the shared blob
  // from being adopted (_userTouched), but it IS persisted: the window is gone for
  // every browser, and a blob still naming it would only bring a dead tile back.
  dropWindows(gone) {
    const dead = this._wins.filter((w) => gone(w.windowId, w.session)).map((w) => w.windowId);
    if (!dead.length) return;
    const touched = this._userTouched;
    for (const id of dead) {
      this._wins = this._wins.filter((w) => w.windowId !== id);
      this._teardownTerm(id);
      this._stale.delete(id);
    }
    this._changed();
    this._userTouched = touched;
  }

  // Add if absent, remove if present — the toolbar button / Ctrl+Alt+I behavior.
  toggleWindow(id, meta = {}, slot = BAR) {
    if (this._has(id)) this.removeWindow(id);
    else this.addWindow(id, meta, slot);
  }

  // Pin a window to a corner (Ctrl+Alt+Shift+I and the tiles' corner buttons), or send
  // it back to the bar if it is already pinned — one key that walks a window between the
  // two surfaces. A window that isn't previewed at all joins at a free corner, falling
  // back to the bar when all four are taken: the corners are a fixed resource, and
  // silently doing nothing is a worse answer than the placement that always works.
  togglePip(id, meta = {}) {
    if (!id) return;
    const slot = this.slotOf(id);
    if (slot && slot !== BAR) { this.setSlot(id, BAR); return; }
    const corner = freeCorner(this._wins, this._preferCorner) || BAR;
    if (slot === BAR) this.setSlot(id, corner);
    else this.addWindow(id, meta, corner);
  }

  // A host view is applied: the app writes whether the preview shows (host-bridge.js applyView).
  setViewWriter(on) { this._viewWriter = !!on; }

  // Hide/show the whole preview WITHOUT forgetting the set.
  setHidden(h) {
    const v = !!h;
    if (this._hidden === v) return;
    this._hidden = v;
    // Re-showing rebuilds the tiles from scratch (the hide tore their terminals
    // down), so prime a fresh capture for every previewed window immediately —
    // otherwise they'd sit blank until the next 1.5s poll tick.
    if (!v && this._wins.length) this.cache?.request(this._wins.map((w) => w.windowId), true);
    this._changed();
    if (!v && !this._restoring) this._wanted();
  }
  toggleHidden() { this.setHidden(!this._hidden); }

  // ---- placement --------------------------------------------------------------

  // Move one previewed window between the bar and the four corners. Corner collisions
  // can't normally happen (the controls only offer free corners), but placeWindow bumps
  // an occupant to the bar rather than drawing two boxes in one place if one ever does.
  setSlot(id, slot) {
    if (!this._has(id)) return;
    const want = normalizeSlot(slot);
    if (this.slotOf(id) === want) return;
    this._wins = placeWindow(this._wins, id, want);
    // Remember the corner as the default for the NEXT pip: whichever corner you keep
    // reaching for is the one an unaimed "pin this" should use.
    // (…but not while a persisted set is being applied: adopting a blob is not the user
    // reaching for a corner, and publishing a preference from it is churn.)
    if (want !== BAR) {
      this._preferCorner = want;
      if (!this._restoring) stateStore.patchSection('pip', { corner: want });
    }
    // A tile that changed surface is rebuilt (see _syncTiles), so re-prime its capture:
    // the cache still holds the last screen, and repainting from it is instant.
    this.cache?.request([id], true);
    this._changed();
  }

  setEdge(e) {
    if (!EDGES.includes(e)) return;
    this.edge = e;
    // Each axis remembers its own thickness: moving bottom → left picks up the width
    // the side bar last had, not the bottom bar's height.
    this._thick = barThickFor(stateStore.section('pip'), INSTANCE, e);
    stateStore.patchSection('pip', { previewEdge: e });
    // The reserved-space axis changes; re-letterbox once the bar re-lays-out.
    this.updateComplete.then(() => { this._applySpace(); this._rescaleAll(); });
  }

  // ---- lit lifecycle ----------------------------------------------------------

  willUpdate() {
    // Out of the full-screen mode (the host's field gone, a panel region came): the
    // grid is closed, not waiting to pop up again.
    if (this._fullOpen && !this._fullOn) { this._fullOpen = false; this._watchFull(false); }
    // Is anything drawn at all? Derived BEFORE render so the reflected `mode` attribute
    // is correct this frame, and so _syncTiles knows whether to build or tear down.
    this._on = this._drawn && this._wins.length > 0 && this.placement !== 'parked';
    this.mode = this._on ? 'on' : 'off';
    if (this._paged) this._measurePaged();
  }

  // ---- the paged grid (pinned-grid.js) and the pager the Last used panel shares --

  // The pinned windows are laid out in pages: in the panel region, and full screen.
  get _paged() { return this.placement === 'region' || (this._on && this._fullOn); }

  // The pager's three hooks (the Last used panel has its own): how many items, how many
  // a page holds, and what follows a page change.
  _pagerCount() { return this._wins.length; }
  _pagerSize() { return this._grid?.size || 1; }
  _pageMoved() { this.requestUpdate(); }

  get page() { return this._page; }
  get pages() { return pageCount(this._pagerCount(), this._pagerSize()); }

  // The grid for the area the panel owns now (fixed tiles; pinned-grid.js), keeping the
  // first tile of the shown page in view when the grid changes (a rotation).
  _measurePaged() {
    let w = 0, h = 0;
    if (this._fullOn) {
      const b = this._fullBox();
      w = b.width;
      h = b.height - 49;   // the head and its rule
    } else {
      const rs = document.documentElement.style;
      w = parseFloat(rs.getPropertyValue('--wt-panel-w')) || 0;
      h = (parseFloat(rs.getPropertyValue('--wt-panel-h')) || 0) - (parseFloat(rs.getPropertyValue('--wt-panel-pad-bottom')) || 0);
    }
    const root = document.documentElement;
    const g = pinnedGrid({ width: w, height: h, viewWidth: root.clientWidth || window.innerWidth, viewHeight: root.clientHeight || window.innerHeight });
    const old = this._grid;
    const n = this._wins.length;
    const page = old && old.size !== g.size ? pageKeeping(this._page, old.size, g.size, n) : clampPage(this._page, n, g.size);
    if (!old || old.pageW !== g.pageW || old.size !== g.size || page !== this._page) this._needScroll = true;
    this._grid = g;
    this._pageW = g.pageW;
    this._page = page;
  }

  // The id of the terminal whose tile is the current one, and the ids of the tiles in
  // order (the Last used panel overrides both): what revealCurrent looks for.
  _currentId() { return this.manager?.focusedUnit?.layout?.activeWindowId || ''; }
  _orderIds() { return this._wins.map((w) => w.windowId); }

  // The terminal in front changed from outside the panel (swipe arrows, a chord): the page
  // of the grid that holds its tile is turned to, or its tile scrolled into view (item 218).
  revealCurrent() {
    const id = this._currentId();
    const i = id ? this._orderIds().indexOf(id) : -1;
    if (i < 0) return;
    if (this._scroller()) {
      const p = pageOfIndex(i, this._pagerSize());
      if (p !== this._page) this.goPage(p);
      return;
    }
    const tile = this._tileEl(id);
    if (tile) revealInView(tile);
  }

  goPage(p) {
    const q = clampPage(p, this._pagerCount(), this._pagerSize());
    if (q !== this._page) {
      this._page = q;
      this._pageMoved();
    }
    this._scrollToPage(true);
  }

  _scroller() { return this.renderRoot?.querySelector('.bar.paged .pages') || null; }

  _scrollToPage(smooth) {
    const sc = this._scroller();
    if (!sc || !this._pageW) return;
    const left = this._page * this._pageW;
    if (Math.abs(sc.scrollLeft - left) < 1) return;
    try { sc.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' }); } catch (e) { sc.scrollLeft = left; }
  }

  _onScroll() {
    if (this._scrollTimer) clearTimeout(this._scrollTimer);
    this._scrollTimer = setTimeout(() => {
      this._scrollTimer = null;
      const sc = this._scroller();
      if (!sc) return;
      const p = pageAt(sc.scrollLeft, this._pageW, this._pagerCount(), this._pagerSize());
      if (p !== this._page) { this._page = p; this._pageMoved(); }
    }, 120);
  }

  // A press-and-drag on the dots row pans the pages (last-used.js dotsPanScroll); past
  // TAP_PX it is a drag (the strip takes the pointer, snapping is off, the shown page's
  // dot follows), and the release snaps to the nearest page. Less is a tap: the dot's
  // own click jumps to its page.
  _dotsDown(e) {
    const sc = this._scroller();
    this._dotsSlide = {
      id: e.pointerId, x: e.clientX, start: sc ? sc.scrollLeft : 0, moved: false,
      w: e.currentTarget?.getBoundingClientRect?.().width || this._pageW, el: e.currentTarget,
    };
  }
  // A click on the strip between the dots does nothing (a dot's own click jumps), but
  // the listener makes the strip a tap target of its own: without one the browser's
  // touch adjustment hands a touch near its top edge to the tile label just above.
  _dotsClick() {}

  _dotsMove(e) {
    const s = this._dotsSlide;
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x;
    const sc = this._scroller();
    if (!sc) return;
    if (!s.moved) {
      if (Math.abs(dx) <= TAP_PX) return;
      s.moved = true;
      try { s.el?.setPointerCapture?.(e.pointerId); } catch (err) { /* not capturable */ }
      sc.classList.add('panning');
    }
    const n = this._pagerCount(), size = this._pagerSize();
    sc.scrollLeft = dotsPanScroll({ startScroll: s.start, dx, pageW: this._pageW, n, stripW: s.w, size });
    const p = pageAt(sc.scrollLeft, this._pageW, n, size);
    if (p !== this._page) { this._page = p; this._pageMoved(); }
  }
  _dotsUp(e) {
    const s = this._dotsSlide;
    if (!s || (e && e.pointerId !== s.id)) return;
    this._dotsSlide = null;
    if (!s.moved) return;
    this._noClickUntil = Date.now() + 400;
    const sc = this._scroller();
    const p = sc ? pageAt(sc.scrollLeft, this._pageW, this._pagerCount(), this._pagerSize()) : this._page;
    sc?.classList.remove('panning');
    this.goPage(p);
  }

  _dotClick(i, e) {
    e.stopPropagation();
    if (Date.now() < (this._noClickUntil || 0)) return;
    this.goPage(i);
  }

  // The dots strip: one dot per page, the shown one lit; none for a single page.
  _dotsStrip(pages) {
    return html`<div class="dots" role="tablist" aria-label="Pages"
      @click=${this._dotsClick}
      @pointerdown=${this._dotsDown} @pointermove=${this._dotsMove}
      @pointerup=${this._dotsUp} @pointercancel=${this._dotsUp}
    >${pages > 1 ? Array.from({ length: pages }, (_, i) => html`<button
        class="dot ${i === this._page ? 'on' : ''}" role="tab"
        aria-selected=${i === this._page ? 'true' : 'false'}
        aria-label=${`Page ${i + 1} of ${pages}`}
        @click=${(e) => this._dotClick(i, e)}
      ></button>`) : ''}</div>`;
  }

  updated(changed) {
    // What is on screen may have changed (the bar hidden or shown, a corner box, the
    // region switched to another panel, the grid opened): let the recents strip know,
    // so a pinned window it stood down for comes back — or goes — at once.
    const sig = this.visibleWindowIds().join(' ');
    if (sig !== this._visibleSig) { this._visibleSig = sig; this.manager?._refreshToolbar?.(); }
    // A new surface rebuilds every tile (see _syncTiles): prime fresh captures.
    if (changed?.has('placement') && changed.get('placement') !== undefined && this._on) {
      this.cache?.request(this._wins.map((w) => w.windowId), true);
    }
    // Into or out of the region a hidden preview starts or stops being drawn.
    if (changed?.has('placement')) this._syncPolling();
    // The docked bar came or went, or moved: the registry's tools.pinnedBar (present
    // only while docked; its ticked edge) and the toolbar's tray entry follow.
    const docked = this.barDocked ? `${this.edge}:${this._thick}` : '';
    if (docked !== this._dockedWas) {
      this._dockedWas = docked;
      settings.notify();
      this.onChange?.();
    }
    // Keep the imperative xterm tiles, reserved space, and scaling in sync with the
    // current placement after every render.
    this._syncTiles();
    this._applySpace();
    this._rescaleAll();
    // A control the pointer was resting on may have just gone (bar hidden, window
    // unpinned): it never gets a mouseleave, so take its hint down here.
    this._tip.prune();
    // A new grid (a rotation, another area) or a page kept in view: show that page.
    if (this._needScroll && this._paged) { this._needScroll = false; this._scrollToPage(false); }
  }

  // Both surfaces are rendered UNCONDITIONALLY and shown with a class, rather than
  // being added and removed from the template. Their `.tiles` containers hold
  // imperatively-built tiles, so a container that Lit is free to recreate is a container
  // that can lose a live terminal on an unrelated re-render; a stable one cannot.
  render() {
    // In the panel region every window is drawn in the one grid, and the region is
    // drawn even with nothing in it (it is the panel the host asked for).
    const region = this.placement === 'region';
    // Full screen (opened under panelFull): every window in one grid, like the region.
    const full = this._on && this._fullOn;
    const grid = region || full;
    const bar = this._on ? (grid ? this._wins : barWins(this._wins)) : [];
    const corners = this._on && !grid ? cornerOccupancy(this._wins) : new Map();
    const style = `--bar-thick: ${this._thick}px`;
    // The paged grid (pinned-grid.js): pages of fixed tiles side by side, the dots under.
    const pages = grid ? pageCount(bar.length, this._pagerSize()) : 1;
    const pagesW = grid ? `width: ${pages * (this._pageW || 0)}px` : '';
    const empty = !this._wins.length
      ? `No pinned windows yet. ${chord('I')} on a window, or the pin button, pins the one you are looking at.`
      : 'Pinned windows are hidden. Show them again from the toolbar.';
    return html`
      <link rel="stylesheet" href=${XTERM_CSS} />
      <div
        class="bar ${bar.length || region ? 'on' : ''} ${grid ? 'paged' : ''} ${!grid && this.barFloating ? 'float' : ''} ${this._dragId ? 'dragging' : ''}"
        edge=${region ? 'region' : full ? 'full' : this.edge}
        style=${style}
        @dragover=${this._onBarDragOver}
        @dragleave=${this._onBarDragLeave}
        @drop=${this._onBarDrop}
      >
        ${bar.length && !grid ? this._barChrome() : ''}
        ${full ? this._fullHead() : ''}
        ${region && !bar.length ? html`<div class="empty">${empty}</div>` : ''}
        <div class="pages" data-drag-noscroll @scroll=${this._onScroll}>
          <div class="snaps" style=${pagesW}>${grid ? Array.from({ length: pages }, () => html`<div class="snap" style="width: ${this._pageW || 0}px"></div>`) : ''}</div>
          <div class="tiles" data-slot="bar" style=${pagesW}></div>
        </div>
        ${grid ? this._dotsStrip(pages) : ''}
        ${bar.length && !grid ? html`<div
          class="grip ${this._resize ? 'active' : ''}"
          aria-label="Resize pinned bar"
          @pointerdown=${this._onGripDown}
          @dblclick=${this._onGripReset}
          @mouseenter=${(ev) => { if (!this._resize) this._tip.enter(ev, 'Drag to resize the pinned bar (double-click: reset)'); }}
          @mouseleave=${() => this._tip.leave()}
        ></div>` : ''}
      </div>
      ${CORNERS.map((c) => html`
        <div
          class="pipbox ${corners.has(c) ? 'on' : ''} ${corners.get(c) === this._focusedWinId ? 'mini' : ''}"
          corner=${c}
        ><div class="tiles" data-slot=${c}></div></div>
      `)}
      <div class="wt-tip"></div>
      <div class="wt-imenu"></div>
    `;
  }

  // While the full-screen grid is open: Escape from a keyboard closes it, and a resize
  // (a rotation) re-grids it.
  _watchFull(on) {
    if (on && !this._fullWatch) {
      const key = (e) => {
        if (e.key !== 'Escape' || !this.fullOpen) return;
        e.preventDefault();
        e.stopPropagation();
        this.setFullOpen(false);
      };
      // Placed now and again on every resize, viewport change or profile; re-gridded.
      const placer = new FullPlacer(() => {
        placeFull(this, this.parentElement, window);
        this.requestUpdate();
        this.updateComplete.then(() => this._rescaleAll());
      });
      window.addEventListener('keydown', key, true);
      placer.start();
      this._fullWatch = () => {
        window.removeEventListener('keydown', key, true);
        placer.stop();
      };
    } else if (!on && this._fullWatch) {
      this._fullWatch();
      this._fullWatch = null;
    }
  }

  // The full-screen grid's head: its title and the close button on the right.
  _fullHead() {
    return html`
      <div class="full-head">
        <span class="full-title">Pinned</span>
        <button class="full-close" type="button" aria-label="Close pinned windows"
          @click=${(e) => { e.stopPropagation(); this.setFullOpen(false); }}>×</button>
      </div>
    `;
  }

  // The full-screen box (full-panels.js fullBox: the page's layout size inside the
  // profile's insets, clear of its blocked rectangles).
  _fullBox() { return fullBox(fullBoxInputs(document)); }

  // Bar controls: dock-to-edge buttons + a hide toggle, in a compact cluster at the
  // start of the bar (buttons aligned along the bar's cross-axis). These are the BAR's
  // own controls — where the strip is docked, and whether the preview is on screen at
  // all — as distinct from the per-tile cluster, which moves one window.
  //
  // Hinted through the shared Tip rather than native `title`, like every tile control:
  // `title` waits about a second and can't be told to hurry (see tooltip.js). A click
  // takes the hint down — both buttons move or remove the very control it is anchored
  // to, and a hint whose anchor left gets no mouseleave to tell it so.
  //
  // The buttons and the grip change the settings through the registry
  // (settings/preview.js), the one writer a host's setSetting uses too. Not drawn
  // while a host draws the preview's settings (hostSettings has 'preview').
  //
  // On a touch screen the cluster stands down: the bar's position, its size's reset
  // and hiding are tools (tools.pinnedBar, tools.togglePreview) in a host's tools menu
  // or the page's tools tray. Only where neither can be reached does the bar draw one
  // "⋯" (barmore, _barMenu) with them.
  _barChrome() {
    const more = this._toolsReachable() ? '' : html`<button class="wt-more barmore" type="button" aria-label="Pinned bar actions" aria-haspopup="menu"
      @click=${(ev) => { ev.stopPropagation(); this._barMenu(ev.currentTarget); }}>⋯</button>`;
    if (Array.isArray(this.hostSettings) && this.hostSettings.includes('preview')) {
      return more ? html`<div class="barctl only-more" @click=${(e) => e.stopPropagation()}>${more}</div>` : '';
    }
    return html`
      <div class="barctl ${more ? 'with-more' : ''}" @click=${(e) => e.stopPropagation()}>
        <div class="grp">
          ${EDGES.map((e) => html`
            <button
              class="bbtn ${this.edge === e ? 'active' : ''}"
              aria-label="Dock pinned bar to ${EDGE_NAME[e]}"
              @mouseenter=${(ev) => this._tip.enter(ev, `Dock the pinned bar to the ${EDGE_NAME[e]}`)}
              @mouseleave=${() => this._tip.leave()}
              @click=${(ev) => { ev.stopPropagation(); this._tip.leave(); settings.set('preview.edge', e); }}
            >${EDGE_GLYPH[e]}</button>
          `)}
        </div>
        ${pinsForced(this.hostProfile) ? '' : html`<button
          class="bbtn ${this.barFloating ? 'active' : ''}"
          aria-label=${this.barFloating ? 'Mount the pinned bar beside the terminal' : 'Float the pinned bar over the terminal'}
          @mouseenter=${(ev) => this._tip.enter(ev, this.barFloating
            ? 'Floating over the terminal, which keeps its size. Click to mount the bar beside it (the terminal shrinks).'
            : 'Mounted beside the terminal, which shrinks to make room. Click to float the bar over it.')}
          @mouseleave=${() => this._tip.leave()}
          @click=${(ev) => { ev.stopPropagation(); this._tip.leave(); settings.set('preview.placement', this.barFloating ? 'mount' : 'float'); }}
        >${this.barFloating ? '▣' : '▤'}</button>`}
        <button
          class="bbtn hide"
          aria-label="Hide pinned windows"
          @mouseenter=${(ev) => this._tip.enter(ev, `Hide pinned windows (these ${this._wins.length} stay pinned; ${chord('I')} on a window pins / unpins it)`)}
          @mouseleave=${() => this._tip.leave()}
          @click=${(ev) => { ev.stopPropagation(); this._tip.leave(); settings.set('preview.hidden', true); }}
        >⊘</button>
        ${more}
      </div>
    `;
  }

  // The bar's "⋯" menu: the same writes as the cluster and the grip's double-click,
  // through the registry.
  _barMenu(anchor) {
    this._tip.leave();
    this.manager?.hover?.leave?.();
    const reset = this._thickLimit(BAR_THICK_DEFAULT);
    this._itemMenu.show(anchor, {
      title: 'Pinned bar',
      actions: barActions({ edge: this.edge, sizeChanged: this._thick !== reset,
        float: this.barFloating, floatForced: pinsForced(this.hostProfile) }, {
        place: (v) => settings.set('preview.placement', v),
        move: (e) => settings.set('preview.edge', e),
        resetSize: () => settings.set('preview.barSize', this._thickLimit(BAR_THICK_DEFAULT)),
        hide: () => settings.set('preview.hidden', true),
      }),
    });
  }

  // ---- the resize grip --------------------------------------------------------
  //
  // A pointer drag (not HTML5 drag-and-drop — that is the tiles' reorder/undock
  // gesture, and the bar's dragover handlers would read a grip drag as one). The
  // thickness is applied live — the bar, the reserved #app padding and the tiles'
  // letterboxing follow the pointer — and persisted ONCE, on release, so a drag is a
  // single @wt_state write rather than one per mousemove.

  _onGripDown = (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    this._tip.leave();
    // Relative to where the grip was GRABBED, so pressing it never makes the edge jump
    // to the pointer — only moving does.
    const thick0 = this._thick;
    const at = (e) => dragThick(this.edge, e.clientX, e.clientY, window.innerWidth, window.innerHeight, 0);
    const grab = at(ev);
    const grip = ev.currentTarget;
    try { grip.setPointerCapture(ev.pointerId); } catch (e) {}
    const move = (e) => {
      const vp = barAxis(this.edge) === 'tb' ? window.innerHeight : window.innerWidth;
      const px = clampBarThick(thick0 + at(e) - grab, vp);
      if (px !== this._thick) { this._thick = px; this.requestUpdate(); }
    };
    const end = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      this._resize = null;
      this._persistThick();
      this.requestUpdate();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
    this._resize = { thick0 };
    this.requestUpdate();
  };

  _onGripReset = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    settings.set('preview.barSize', this._thickLimit(BAR_THICK_DEFAULT));
    this.requestUpdate();
  };

  // The grip's release: the thickness it was dragged to, through the registry.
  _persistThick() {
    if (!settings.set('preview.barSize', this._thick)) this._thick = barThickFor(stateStore.section('pip'), INSTANCE, this.edge);
  }

  // The thickness clamped to the grip's limits for the current axis.
  _thickLimit(px) {
    const vp = barAxis(this.edge) === 'tb' ? window.innerHeight : window.innerWidth;
    return clampBarThick(px, vp);
  }

  // Set the bar's thickness on its current axis (settings/preview.js preview.barSize's
  // writer): applied at once and kept in the shared store for this instance and axis.
  setBarThick(px) {
    this._thick = this._thickLimit(px);
    const pip = stateStore.section('pip');
    if (barThickFor(pip, INSTANCE, this.edge) !== this._thick) {
      stateStore.patchSection('pip', { barSize: withBarThick(pip, INSTANCE, this.edge, this._thick) });
    }
    this.requestUpdate();
  }

  // ---- imperative tile reconciliation ----------------------------------------

  _syncTiles() {
    // Going 'off' (empty set OR hidden) must DISPOSE the xterm instances, not just
    // drop their tile DOM: each rec.screen lives inside the tile we're about to
    // clear, so keeping the rec around orphans its terminal. On re-show _ensureTerm
    // would then hand back that orphaned rec and never re-attach it to the fresh
    // tile — leaving every preview blank. Tearing down here forces a clean
    // rebuild+repaint from the cache when the preview returns.
    const hosts = new Map();
    for (const el of this.renderRoot?.querySelectorAll('.tiles') || []) hosts.set(el.dataset.slot, el);
    if (!this._on) {
      this._teardownAll();
      for (const el of hosts.values()) el.textContent = '';
      return;
    }

    // Drop tiles that left the preview or CHANGED SURFACE. A tile that moved is rebuilt
    // in its new container rather than re-parented: an xterm carries measurement state
    // tied to where it is laid out, and the capture cache still holds this window's last
    // screen, so a fresh tile repaints from it in the same frame it is created.
    // In the panel region every window is drawn in the bar's grid, whatever its slot.
    const slotOf = (w) => (this.placement === 'region' || this._fullOn ? BAR : w.slot);
    for (const [slot, host] of hosts) {
      for (const el of [...host.children]) {
        const w = this._wins.find((x) => x.windowId === el.dataset.window);
        if (!w || slotOf(w) !== slot) { this._teardownTerm(el.dataset.window); el.remove(); }
      }
    }
    // …and sweep any terminal whose tile is no longer in the tree at all (a corner box
    // that went away takes its container's children with it, without passing through the
    // loop above).
    for (const id of [...this._terms.keys()]) {
      if (!this._tileEl(id)) this._teardownTerm(id);
    }

    // Add / reorder tiles to match the set order within each surface.
    for (const [slot, host] of hosts) {
      const want = this._wins.filter((w) => slotOf(w) === slot);
      want.forEach((w, i) => {
        let el = [...host.children].find((c) => c.dataset.window === w.windowId);
        if (!el) el = this._buildTile(w);
        if (host.children[i] !== el) host.insertBefore(el, host.children[i] || null);
      });
    }
    // Paint whatever's cached now — screen, controls, stoplight and flash. The status
    // pass has to run here and not only from setWorking/setAlerts: those only fire when
    // the VALUE changes, so a tile rebuilt while nothing was moving (re-showing the
    // preview, moving another window to a corner) would come back with a blank dot and no
    // ring on a window that has been asking for attention the whole time. The controls
    // pass has to run here too, and for a related reason: which corners a tile may offer
    // depends on where the OTHER windows are, so every tile's cluster is re-derived
    // whenever any window moves.
    for (const w of this._wins) {
      this._paint(w.windowId);
      this._paintControls(w);
      this._paintWork(w.windowId);
    }
    this._placePaged();
    this._paintDrag();
    this._paintTilePan();
  }

  // The paged grid's tiles at their fixed boxes (last-used.js tileBox); out of it, the
  // boxes cleared so the bar lays them out itself.
  _placePaged() {
    const host = this.renderRoot?.querySelector('.bar .tiles[data-slot="bar"]');
    if (!host) return;
    const g = this._paged ? this._grid : null;
    this._wins.forEach((w, i) => {
      const el = this._tileEl(w.windowId);
      if (!el || el.parentElement !== host) return;
      if (g) {
        const b = tileBox(w.at ?? i, g, g.size || this._pagerSize());
        el.style.left = `${b.x}px`;
        el.style.top = `${b.y}px`;
        el.style.width = `${b.width}px`;
        el.style.height = `${b.height}px`;
        el.dataset.at = String(w.at ?? i);
      } else if (el.dataset.at !== undefined) {
        for (const k of ['left', 'top', 'width', 'height']) el.style.removeProperty(k);
        delete el.dataset.at;
      }
    });
  }

  _buildTile(w) {
    const tile = document.createElement('div');
    tile.className = 'ptile';
    tile.dataset.window = w.windowId;
    // A thumbnail: a finger landing here is the tile's, never a preview's dismissal
    // (preview-dismiss.js).
    tile.dataset.thumb = '';

    // Pick it up and put it where you want it — a bar tile among its neighbours, a
    // corner box down into the bar. Every tile is draggable, not just the bar's: the
    // drop TARGET is the bar either way, and "drag it out of the corner" is the gesture
    // the ▬ button spells out in words.
    tile.draggable = true;
    tile.addEventListener('dragstart', (e) => this._onTileDragStart(e, w));
    tile.addEventListener('dragend', () => this._endDrag());

    // Re-letterbox this tile's xterm once a size transition settles (a corner box's
    // pframe grows on hover; bubbles to the tile within the shadow tree).
    tile.addEventListener('transitionend', () => this._rescale(w.windowId));

    // Hovering a preview shows that window full size in a terminal region (the
    // shared browse gesture — see hover-preview.js), and says which window it is.
    // See _tileEnter. A MOUSE's hover only (pointer-origin.js): the compat mouseenter
    // a tap sends is not one — on WebKit no mouseleave follows it until something
    // else is tapped, so a preview it started stayed up (the 2026-11-17 report). A
    // finger previews by scrubbing, below.
    const id = w.windowId;
    tile.addEventListener('mouseenter', (e) => { if (pointerOrigin.hoverAllowed(e)) this._tileEnter(tile, id); });
    tile.addEventListener('mouseleave', (e) => { if (pointerOrigin.hoverAllowed(e)) this._tileLeave(); });

    // A finger has no hover: it SCRUBS instead — down on a tile, slide across the
    // others, each previews as you cross it; lifting ends the look (see _scrubDown
    // and tile-scrub.js LIFT_SELECTS). Selecting stays a quick tap, anywhere on the
    // tile (the label strip too), acted on at the lift (_scrubUp). Touch only: a
    // mouse keeps the hover above, untouched.
    tile.addEventListener('pointerdown', (e) => this._scrubDown(e, id));
    // Once a scrub has the finger, a move along the tiles' scroll axis must not
    // scroll them out from under it (touch-action can't change mid-touch).
    tile.addEventListener('touchmove', (e) => { if (this._scrub?.g.scrubbing && e.cancelable) e.preventDefault(); },
      { passive: false });
    // The platform long-press menu would interrupt a press-and-hold scrub.
    tile.addEventListener('contextmenu', (e) => { if (this._scrub) e.preventDefault(); });
    // A finger's lift has had its say (a tap selected, a scrub ended the preview or,
    // with LIFT_SELECTS on, committed): a click the browser still sends for the touch
    // must not act a second time.
    tile.addEventListener('click', (e) => {
      if (performance.now() < this._scrubSwallowClickUntil) { e.stopPropagation(); e.preventDefault(); }
    }, true);

    // No native `title` on the frame any more: it took about a second to appear and
    // carried the stoplight key for a dot that isn't in the frame. The tile's hint is
    // the shared Tip (_tileEnter), which answers as fast as the recents tab's does.
    const frame = document.createElement('div');
    frame.className = 'pframe';
    frame.addEventListener('click', () => { this._tip.leave(); this._activate(id); });
    tile.appendChild(frame);

    const host = document.createElement('div');
    host.className = 'screen-host';
    frame.appendChild(host);

    // The placement/close cluster. Filled by _paintControls, which is re-run for every
    // tile whenever the set moves — its contents depend on the other windows.
    const ctl = document.createElement('div');
    ctl.className = 'tctl';
    frame.appendChild(ctl);

    const label = document.createElement('div');
    label.className = 'plabel';
    // Working stoplight, at the head of the label (see the .pwork rules). Built here
    // rather than in _paint so it exists before the first capture lands. Hovering it
    // is the ONE place the preview explains the colours — the tile's own hint names
    // the window and says what the gestures do, as the recents tab's does.
    const work = document.createElement('span');
    work.className = 'pwork stoplight';
    work.setAttribute('role', 'img');
    work.addEventListener('mouseenter', () => this._tip.enter({ currentTarget: work },
      workTip(this._working.get(id) || '', this._since.get(id), this._activity.get(id))));
    work.addEventListener('mouseleave', () => this._tileHint(tile, id));
    // Time in this state, right after the dot as on the recents tab (_paintAge fills
    // it; hidden while there is no reading). Click cycles the reading, like the tab's.
    const age = document.createElement('span');
    age.className = 'work-age';
    age.hidden = true;
    age.addEventListener('mouseenter', () => this._tip.enter({ currentTarget: age },
      workBadgeTip(this._since.get(id), this._activity.get(id), undefined, this._badgeMode.get(id))));
    age.addEventListener('mouseleave', () => this._tileHint(tile, id));
    age.addEventListener('click', (e) => { e.stopPropagation(); this._cycleBadgeMode(id); });
    const idx = document.createElement('span');
    idx.className = 'idx';
    const name = document.createElement('span');
    name.className = 'name';
    label.append(work, age, idx, name);
    tile.appendChild(label);
    this._paintLabel(w, tile);

    return tile;
  }

  // Write a tile's label: the window index, then its name as the recents strip would
  // label it (window-label.js — session shown or not, name trimmed or not, per the
  // Recent ▾ menu). Until the first capture says what the window is called, '…'.
  _paintLabel(w, tileEl) {
    const tile = tileEl || this._tileEl(w.windowId);
    if (!tile) return;
    const idxEl = tile.querySelector('.plabel .idx');
    const nameEl = tile.querySelector('.plabel .name');
    const known = w.name != null && w.name !== '';
    if (idxEl) idxEl.textContent = known && w.index != null ? String(w.index) : '';
    if (nameEl) nameEl.textContent = known ? windowLabel(w, this._labelPrefs) : (w.label || '…');
  }

  // The live entry for a window. Handlers look it up rather than closing over the `w`
  // a tile was built from: placement moves hand back new entries, and _paint keeps the
  // label on whichever one is current.
  _win(id) { return this._wins.find((x) => x.windowId === id) || null; }

  // ---- hovering a tile -------------------------------------------------------------
  //
  // What the recents tab does, for the same window, in the same words and at the same
  // speed (toolbar.js _tabEnter): the full "session — window N: name" and what the
  // gestures do after the shared hint's delay. It hangs off the side of the tile that
  // faces the middle of the screen (tileSide), because below a tile in a bottom bar is
  // off screen.

  // `touch` is set only by a scrub (_scrubOver): the deliberate press-and-hold / slide
  // that is a finger's form of hovering, so its hint may open under the finger. A
  // mouseenter — real, or the compat one a tap fires — goes through the shared rule
  // (pointer-origin.js) and a tap never opens it.
  _tileEnter(tile, id, { touch = false } = {}) {
    const w = this._win(id);
    if (!w) return;
    this._tip.enter({ currentTarget: tile }, this._tileTip(w), tileSide(w.slot, this.edge), { touch });
    this._tilePreview(id, w);
  }

  // The preview controller applies its own leave grace, so sweeping from one tile to
  // the next tears nothing down.
  _tileLeave() {
    this._tip.leave();
    this._tilePreviewLeave();
  }

  // What pointing at a tile previews, and how that preview ends: the tile's window in
  // the shared preview here. A subclass whose tiles are not all windows (the Last used
  // panel's capture tiles) answers for those itself.
  _tilePreview(id, w) {
    this.manager?.hover?.enter(id, w?.session || '', null, SOURCE.TILE);
  }

  _tilePreviewLeave() {
    this.manager?.hover?.leave();
  }

  // `fromTile`: end it only when a tile started it (a press's look that was not a pick).
  _tilePreviewEnd({ fromTile = false } = {}) {
    if (fromTile && this.manager?.hover?.source !== SOURCE.TILE) return;
    this.manager?.hover?.cancel();
  }

  // The pointer came off a control inside the tile (the dot, a pin button) and is back
  // on the tile itself: say the tile's own hint again.
  _tileHint(tile, id) {
    const w = this._win(id);
    if (!w) { this._tip.leave(); return; }
    this._tip.enter({ currentTarget: tile }, this._tileTip(w), tileSide(w.slot, this.edge));
  }

  // Fill (or refresh) one tile's hover controls from the shared placement model — the
  // SAME call for a bar tile and for a corner box, because "where should this window be
  // drawn" is one question with one answer wherever it is asked from.
  //
  // Rebuilt only when the answer actually changes: this runs for every tile on every
  // reconcile, and replacing the buttons under a pointer that is resting on one would
  // restart their fade and drop the press.
  _paintControls(w) {
    const tile = this._tileEl(w.windowId);
    const ctl = tile?.querySelector('.tctl');
    if (!ctl) return;
    this._paintMore(tile, w.windowId);
    const model = tileControls(this._wins, w.windowId);
    const sig = JSON.stringify(model);
    if (ctl.dataset.sig === sig) return;
    ctl.dataset.sig = sig;
    ctl.textContent = '';

    // Hinted through the shared Tip, not native `title` (see _barChrome); leaving a
    // button hands the hint back to the tile. A click takes it down — every one of
    // these moves or removes the tile the hint is anchored in.
    const button = (cls, glyph, title, fn) => {
      const b = document.createElement('button');
      b.className = `tbtn ${cls}`;
      b.textContent = glyph;
      b.setAttribute('aria-label', title);
      b.addEventListener('mouseenter', () => this._tip.enter({ currentTarget: b }, title));
      b.addEventListener('mouseleave', () => this._tileHint(tile, w.windowId));
      b.addEventListener('click', (e) => { e.stopPropagation(); this._tip.leave(); fn(); });
      ctl.appendChild(b);
      return b;
    };

    for (const { corner, active } of model.corners) {
      button(
        `corner ${corner}${active ? ' active' : ''}`,
        CORNER_GLYPH[corner],
        active
          ? `Floating in the ${CORNER_NAME[corner]} corner`
          : `Float in the ${CORNER_NAME[corner]} corner`,
        () => this.setSlot(w.windowId, corner),
      );
    }
    if (model.toBar) {
      // ▬ rather than ▤: at this size ▤ is three lines in a box, which is the sidebar's
      // ☰ with extra steps. A solid strip is what the docked bar looks like.
      button('tobar', '▬', 'Move back to the pinned bar', () => this.setSlot(w.windowId, BAR));
    }
    button('close', '✕', `Unpin (${chord('I')})`, () => this.removeWindow(w.windowId));
  }

  // The touch form of the cluster above (item-actions.js): a "⋯" at the end of the
  // label, shown by the CSS only on a touch screen, opening the same actions in the
  // words of their hints. Made once per tile; the menu reads the placement model when
  // it opens, so it always offers the corners free at that moment.
  _paintMore(tile, id) {
    const label = tile.querySelector('.plabel');
    if (!label || label.querySelector('.wt-more')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wt-more';
    b.textContent = '⋯';
    b.setAttribute('aria-label', 'Actions for this pinned window');
    b.setAttribute('aria-haspopup', 'menu');
    b.addEventListener('click', (e) => { e.stopPropagation(); this._tileMenu(id, b); });
    label.appendChild(b);
    // …and a grip at the label's start: a finger on it drags the tile as a mouse does
    // (touch-drag.js) — along the bar to reorder, out of a corner into the bar. A press
    // anywhere else on the tile is still its tap, hold and scrub. In the paged grid (a
    // panel region, the full-screen grid) it reorders the whole set, a page turning
    // under a drag held at the grid's edge.
    const g = document.createElement('span');
    g.className = 'wt-grip';
    g.setAttribute('role', 'button');
    g.setAttribute('aria-label', 'Drag to move this pinned window');
    bindGrip(g, tile, {
      allow: () => this.placement !== 'parked',
      start: () => this._tip.leave(),
    });
    label.prepend(g);
  }

  _tileMenu(id, anchor) {
    const w = this._win(id);
    if (!w) return;
    this._tip.leave();
    this.manager?.hover?.leave?.();
    const model = this.placement === 'region' || this._fullOn
      ? { corners: [], toBar: false }          // the panel region (and full screen) draws no corners
      : tileControls(this._wins, id);
    this._itemMenu.show(anchor, {
      title: this._tileTitle(w),
      actions: tileActions(model, {
        corner: (c, active) => (active ? `Floating in the ${CORNER_NAME[c]} corner` : `Float in the ${CORNER_NAME[c]} corner`),
        toBar: 'Move back to the pinned bar',
        close: 'Unpin',
      }, {
        corner: (c) => this.setSlot(id, c),
        toBar: () => this.setSlot(id, BAR),
        close: () => this.removeWindow(id),
      }),
    });
  }

  // The tile's window in words for the menu's title: "N: name", as its label reads.
  _tileTitle(w) {
    const known = w.name != null && w.name !== '';
    return known ? `${w.index != null ? w.index + ': ' : ''}${windowLabel(w, this._labelPrefs)}` : (w.label || '');
  }

  // ---- scrubbing with a finger ------------------------------------------------------
  //
  // The touch form of hovering the tiles (tile-scrub.js has the rules). Everything it
  // shows goes through the same calls the mouse hover makes (_tileEnter / _tileLeave
  // → HoverPreview), so the enter delay, the prefetch settle and the one capture per
  // window in flight hold for a scrub as they do for a mouse sweep.
  //
  // The move/up/cancel listeners go on the window, not the tile: the tile the finger
  // landed on can be re-laid (a poll reorders, a window closes) mid-scrub, and its
  // implicit pointer capture goes with it.

  _scrubDown(e, id) {
    if (e.pointerType !== 'touch' || !e.isPrimary) return;
    // The tile's own controls (pin/close buttons, the time badge) keep their taps.
    if (e.target?.closest?.('.tbtn, .work-age, .wt-more')) return;
    this._scrubEnd();
    const tile = this._tileEl(id);
    // A finger's hold on the tile's BODY is the scrub's, never the platform's drag-and-
    // drop (iOS lifts a draggable on a long press): the tile is not draggable for the
    // length of the touch. Only the grip drags a finger (touch-drag.js; its own press
    // never reaches here), and it pumps the drag events itself.
    const dragTile = tile && tile.draggable ? tile : null;
    if (dragTile) dragTile.draggable = false;
    const g = new TileScrub({ axis: tile ? this._panOf(tile.parentElement) : '' });
    g.down(e.clientX, e.clientY, performance.now());
    const s = {
      g, pointerId: e.pointerId, over: '', host: tile?.parentElement || null, x: e.clientX, y: e.clientY,
      dragTile, paging: false, pagingGuard: null,
      timer: setTimeout(() => {
        s.timer = null;
        if (this._scrub === s && g.hold(performance.now())) this._scrubStart();
      }, SCRUB_HOLD_MS),
      move: (ev) => { if (ev.pointerId === s.pointerId) this._scrubMove(ev); },
      up: (ev) => { if (ev.pointerId === s.pointerId) this._scrubUp(ev); },
      cancel: (ev) => { if (ev.pointerId === s.pointerId) this._scrubCancel(); },
    };
    this._scrub = s;
    window.addEventListener('pointermove', s.move, true);
    window.addEventListener('pointerup', s.up, true);
    window.addEventListener('pointercancel', s.cancel, true);
    // Start the preview's clock now, as the mouse's arrival would: a finger held on a
    // tile previews it after the usual enter delay. (A tap gets here too; its lift
    // selects, or ends this look — _scrubUp — so nothing it started outlives it.)
    const w = this._win(id);
    if (w) this._tilePreview(id, w);
  }

  _scrubMove(e) {
    const s = this._scrub;
    if (!s) return;
    s.x = e.clientX; s.y = e.clientY;
    const started = s.g.move(e.clientX, e.clientY);
    if (s.g.state === 'panning') {          // a scroll: the browser has it
      this._scrubEnd();
      this._tilePreviewLeave();
      return;
    }
    if (started) this._scrubStart();
    else if (s.g.scrubbing) { this._scrubOver(this._tileUnder(e.clientX, e.clientY)); this._scrubEdge(); }
  }

  // The press became a scrub: mark the tiles and preview what's under the finger.
  _scrubStart() {
    const s = this._scrub;
    if (!s) return;
    s.host?.classList.add('scrubbing');
    this._scrubOver(this._tileUnder(s.x, s.y));
    // The finger reaching either end of the tiles' scroll box turns one page of tiles
    // (tile-scrub.js edge): checked on each move, and now for the finger already there.
    this._scrubEdge();
  }

  // Ask the rules whether the finger at (s.x, s.y) has entered an edge zone and, if so,
  // scroll the strip one page. The scrub goes on: the tile now under the finger is
  // previewed once the scroll has settled (scrollend, or the last scroll event when
  // the browser has no scrollend) — never on a timer.
  _scrubEdge() {
    const s = this._scrub;
    if (!s || !s.g.axis || s.paging) return;
    const box = this._paged && s.host?.dataset?.slot === 'bar' ? this._scroller() : s.host;
    if (!box) return;
    const x = s.g.axis === 'x';
    const r = box.getBoundingClientRect();
    const first = s.host?.querySelector?.('.ptile') || this.renderRoot?.querySelector('.ptile');
    const fr = first?.getBoundingClientRect();
    const act = s.g.edge(x ? s.x : s.y, {
      lo: x ? r.left : r.top, hi: x ? r.right : r.bottom,
      scroll: x ? box.scrollLeft : box.scrollTop,
      scrollMax: x ? box.scrollWidth - box.clientWidth : box.scrollHeight - box.clientHeight,
      tileSize: fr ? (x ? fr.width : fr.height) : 0,
      snaps: (getComputedStyle(box).scrollSnapType || 'none') !== 'none' && !/^none/.test(getComputedStyle(box).scrollSnapType),
    });
    if (!act) return;
    s.paging = true;
    const done = () => {
      box.removeEventListener('scrollend', done);
      clearTimeout(s.pagingGuard);
      s.paging = false;
      if (this._scrub === s) {
        this._scrubOver(this._tileUnder(s.x, s.y));
        this._scrubEdge();
      }
    };
    if ('onscrollend' in box) {
      box.addEventListener('scrollend', done);
      // Safety only: a scroll that cannot move fires no scrollend.
      s.pagingGuard = setTimeout(done, 1500);
    }
    const d = act.dir * act.by;
    box.scrollBy({ [x ? 'left' : 'top']: d, behavior: 'smooth' });
    if (!('onscrollend' in box)) {
      let last = box[x ? 'scrollLeft' : 'scrollTop'];
      const poll = () => {
        const now = box[x ? 'scrollLeft' : 'scrollTop'];
        if (now === last) return done();
        last = now; requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    }
  }

  // The finger is over tile `id` ('' = between / outside the tiles).
  _scrubOver(id) {
    const s = this._scrub;
    if (!s || s.over === id) return;
    if (s.over) this._tileEl(s.over)?.classList.remove('scrub-over');
    s.over = id;
    const tile = id ? this._tileEl(id) : null;
    if (tile) {
      tile.classList.add('scrub-over');
      this._tileEnter(tile, id, { touch: true });
    } else {
      this._tileLeave();         // with the controller's leave grace, as a mouse gets
    }
  }

  _scrubUp(e) {
    const s = this._scrub;
    if (!s) return;
    const act = liftAction({ scrubbing: s.g.scrubbing, overId: this._tileUnder(e.clientX, e.clientY) });
    this._scrubEnd();
    this._tip.leave();
    this._scrubSwallowClickUntil = performance.now() + 700;
    if (act.kind === 'tap') {
      // A tap selects the tile under the finger here, at the lift, rather than in the
      // frame's click: the label strip has no click of its own, and a click WebKit
      // withholds (or sends to a :hover it then leaves stuck) must not decide whether
      // the press's preview ends. The touch's compat events and click are cancelled.
      // Lifted where no tile is on top (an edge, something drawn over it): no pick,
      // and the touch's click goes where it falls, as before; the press's look ends.
      if (!act.id) {
        this._scrubSwallowClickUntil = 0;
        this._tilePreviewEnd({ fromTile: true });
        return;
      }
      cancelTapTail();
      this._activate(act.id);
      return;
    }
    if (act.kind === 'select') {
      this._activate(act.id);
    } else {
      this._tilePreviewEnd();
    }
  }

  // The touch was taken away (the browser started a scroll, or the page lost it):
  // the preview ends and the region shows what it did before.
  _scrubCancel() {
    if (!this._scrub) return;
    this._scrubEnd();
    this._tip.leave();
    this._tilePreviewEnd();
  }

  // Forget the scrub's bookkeeping. Leaves the preview alone — callers decide that.
  _scrubEnd() {
    const s = this._scrub;
    if (!s) return;
    this._scrub = null;
    if (s.timer) clearTimeout(s.timer);
    s.g.end();
    if (s.pagingGuard) clearTimeout(s.pagingGuard);
    if (s.dragTile) s.dragTile.draggable = true;
    window.removeEventListener('pointermove', s.move, true);
    window.removeEventListener('pointerup', s.up, true);
    window.removeEventListener('pointercancel', s.cancel, true);
    s.host?.classList.remove('scrubbing');
    if (s.over) this._tileEl(s.over)?.classList.remove('scrub-over');
  }

  // The tile under a client point, by the tiles' rectangles (tile-scrub.js) — but
  // only where the preview is what's on top: a tile covered by something else (the
  // floating sidebar, a menu) is not under the finger.
  _tileUnder(x, y) {
    const top = document.elementFromPoint(x, y);
    if (top && top !== this && !this.contains(top)) return '';
    const rects = [...(this.renderRoot?.querySelectorAll('.ptile') || [])].map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.dataset.window, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
    return tileAtPoint(rects, x, y);
  }

  // In the paged grid the tiles pan with the pages' scroller (sideways, when there is
  // more than one page): a sideways swipe on a tile turns the page, a held or other
  // slide is the scrub.
  _panOf(host) {
    if (host && this._paged && host.dataset?.slot === 'bar') {
      const sc = this._scroller();
      return sc ? panAxis(sc) : '';
    }
    return host ? panAxis(host) : '';
  }

  // Give each tile container the touch-action its overflow calls for (tile-scrub.js
  // tileTouchAction). Re-run whenever tiles or sizes may have changed — touch-action
  // is read when a touch starts, so it has to be right before the finger lands.
  _paintTilePan() {
    for (const host of this.renderRoot?.querySelectorAll('.tiles') || []) {
      const v = tileTouchAction(this._panOf(host));
      if (host.style.getPropertyValue('--tile-touch') !== v) host.style.setProperty('--tile-touch', v);
    }
  }

  // ---- drag to place ----------------------------------------------------------
  // The bar's order is the user's: tiles are drawn in set order and nothing reshuffles
  // them, which is what makes the bar a place you can leave things — so it has to be
  // arrangeable by hand. Insertion-GAP semantics along whichever axis the bar is docked
  // on, mirroring the recents strip's reorder (toolbar.js) and the sidebar's: a line
  // shows the gap the tile will land in, and the drop moves it there.
  //
  // The same drop also DOCKS a corner box, at the position you point at — which is why
  // the move is computed by dropInBar (preview-slots.js) rather than by a plain splice:
  // it is one gesture with one answer, and the pinned windows that stayed put must not
  // be renumbered around the one that moved.

  _onTileDragStart(e, w) {
    // The region's grid is not the bar: nothing to reorder or dock into there.
    // The paged grid (the region, the full-screen grid) reorders the whole set too — a
    // finger's grip drag (touch-drag.js) and a mouse alike; only a parked surface does not.
    if (this.placement === 'parked') { e.preventDefault(); return; }
    // A finger that has already slid is scrubbing, and keeps it; a long press with
    // a still finger is the drag's (tile-scrub.js), so the scrub gives way.
    if (this._scrub) {
      if (this._scrub.g.moved) { e.preventDefault(); return; }
      this._scrubEnd();
    }
    this._dragId = w.windowId;
    this._dropIndex = -1;
    this._tip.leave();
    // Pointing at a tile previews its window in a real region (the tile's own
    // mouseenter — see _buildTile). Picking the tile UP is a rearrangement, not a
    // browse, so that preview is dismissed for the length of the drag; otherwise a
    // reorder is done while the pane behind it is showing something you didn't ask
    // for, and the mouseleave that would have ended it never fires mid-drag.
    this.manager?.hover?.cancel();
    try {
      e.dataTransfer.effectAllowed = 'move';
      // A private type: `types` is all a dragover handler can read, and it keeps this
      // drag out of every other drop handler in the app — see PREVIEW_DRAG_TYPE.
      e.dataTransfer.setData(PREVIEW_DRAG_TYPE, previewDragPayload(w.windowId));
    } catch (_) {}
  }

  _endDrag() {
    this._pageTurn(0);
    if (!this._dragId && this._dropIndex < 0) return;
    this._dragId = '';
    this._dropIndex = -1;
  }

  _onBarDragOver(e) {
    if (!this._dragId && !carriesPreviewDrag(e.dataTransfer)) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
    const idx = this._dropIndexAt(e);
    if (idx !== this._dropIndex) this._dropIndex = idx;
    // In the paged grid, a drag held at the left or right edge turns the page after a
    // short dwell, so a pin can move between pages; the dots follow.
    if (this._paged) {
      const sc = this._scroller()?.getBoundingClientRect();
      const edge = sc ? Math.min(PAGE_EDGE_PX, sc.width / 6) : 0;
      this._pageTurn(!sc ? 0 : e.clientX < sc.left + edge ? -1 : e.clientX > sc.right - edge ? 1 : 0);
    }
  }

  // Arm (dir ±1) or cancel (0) the drag's page turn. Turning again needs another dwell.
  _pageTurn(dir) {
    if (dir === (this._turnDir || 0)) return;
    clearTimeout(this._turnTimer);
    this._turnTimer = null;
    this._turnDir = dir;
    if (!dir) return;
    const turn = () => {
      if (this._turnDir !== dir || !this._dragId) return;
      const before = this._page;
      this.goPage(this._page + dir);
      if (this._page === before) return;
      this._turnTimer = setTimeout(turn, PAGE_DWELL_MS);   // still held there: on to the next
    };
    this._turnTimer = setTimeout(turn, PAGE_DWELL_MS);
  }

  // Only clear the line when the pointer truly leaves the bar — dragleave also fires
  // when crossing between the tiles inside it, where relatedTarget is still within.
  _onBarDragLeave(e) {
    if (!e.currentTarget.contains(e.relatedTarget)) this._dropIndex = -1;
  }

  _onBarDrop(e) {
    if (!this._dragId && !carriesPreviewDrag(e.dataTransfer)) return;
    e.preventDefault();
    // Prefer the live drag state; fall back to the payload so a re-render that cleared
    // _dragId (the poll repaints constantly) can never eat the drop.
    const id = this._dragId || this._dtWindow(e);
    // The grid is measured again at the drop: a page that turned under the drag has
    // moved every tile since the last dragover.
    const gap = this._paged || this._dropIndex < 0 ? this._dropIndexAt(e) : this._dropIndex;
    this._endDrag();
    if (!id) return;
    const next = this._paged ? moveInSet(this._wins, id, gap) : dropInBar(this._wins, id, gap);
    if (!next) return;
    this._wins = next;
    // A tile that came from a corner changed surface, so _syncTiles rebuilds it: prime
    // a capture the way setSlot does, and it repaints from the cache in the same frame.
    this.cache?.request([id], true);
    this._changed();
  }

  // The insertion gap under the pointer: the first tile whose midpoint is past it,
  // measured along the bar's OWN axis — a top/bottom bar is a row and a left/right bar
  // is a column, and a reorder that read the wrong coordinate would land every drop in
  // the same place.
  _dropIndexAt(e) {
    const host = this.renderRoot?.querySelector('.tiles[data-slot="bar"]');
    const tiles = [...(host?.children || [])];
    // The paged grid is two-dimensional: the gap is before or after the tile nearest
    // the pointer, by which half of it the pointer is in. Only tiles on screen count
    // (the pages beside the one shown are laid out off to the side).
    if (this._paged) {
      const sc = this._scroller()?.getBoundingClientRect();
      let best = -1, bestD = Infinity, after = false;
      tiles.forEach((t, i) => {
        const r = t.getBoundingClientRect();
        if (sc && (r.right <= sc.left || r.left >= sc.right)) return;
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
        const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
        const d = dx * dx + dy * dy + (Math.abs(e.clientX - cx) + Math.abs(e.clientY - cy)) * 1e-3;
        if (d < bestD) { bestD = d; best = i; after = e.clientX > cx; }
      });
      return best < 0 ? tiles.length : best + (after ? 1 : 0);
    }
    const vertical = this.edge === 'left' || this.edge === 'right';
    const pos = vertical ? e.clientY : e.clientX;
    for (let i = 0; i < tiles.length; i++) {
      const r = tiles[i].getBoundingClientRect();
      if (pos < (vertical ? r.top + r.height / 2 : r.left + r.width / 2)) return i;
    }
    return tiles.length;
  }

  // The dragged window recovered from the drop payload. Matched back against the
  // preview rather than trusted, so a payload from anywhere else can't name a window.
  _dtWindow(e) {
    let raw = '';
    try { raw = e.dataTransfer.getData(PREVIEW_DRAG_TYPE) || ''; } catch (_) { return ''; }
    const id = parsePreviewDrag(raw);
    return id && this._has(id) ? id : '';
  }

  // Paint the drag's two marks onto the imperative tiles: which one is in the air, and
  // which gap the drop would land in. Run from _syncTiles, so the reactive drag state
  // reaches the tiles through the same reconcile every other tile property does.
  _paintDrag() {
    const host = this.renderRoot?.querySelector('.tiles[data-slot="bar"]');
    const bar = [...(host?.children || [])];
    for (const el of this.renderRoot?.querySelectorAll('.ptile') || []) {
      el.classList.toggle('dragging', !!this._dragId && el.dataset.window === this._dragId);
      el.classList.remove('drop-before', 'drop-end');
    }
    if (!this._dragId || this._dropIndex < 0) return;
    // Past the last tile there is no tile to draw a line BEFORE, so the last one draws
    // it on its far edge instead.
    if (this._dropIndex < bar.length) bar[this._dropIndex].classList.add('drop-before');
    else if (bar.length) bar[bar.length - 1].classList.add('drop-end');
  }

  // A tile's hover hint: the full "session — window N: name", what the gestures do
  // (tileTip — the recents tab's format), and the window's attention flash if it has
  // one, as the tab's hint ends with. Computed at hover time from the live entry
  // (_paint keeps `label` current as captures land), so a rename shows up without
  // rebuilding the tile.
  _tileTip(w) {
    return tileTip(w, w.slot) + alertTip(this._alertFor(w.windowId));
  }

  // ---- live painting ----------------------------------------------------------

  _paint(id) {
    if (!this._on) return;
    const win = this._wins.find((w) => w.windowId === id);
    // Prefer the capture for THIS preview's own session (accurate index/session when
    // the window is linked into several); fall back to any representative — the
    // screen is identical across a window's placements.
    //
    // …but only while that placement is still being captured. A window moved to
    // another session (or whose session was renamed) leaves its old placement behind
    // in the cache until a full 'all' reply prunes it, and none comes while the
    // sidebar and Exposé are closed. Reading it froze the tile on its last screen
    // while the hover preview (which reads the representative) stayed live. The
    // representative is always the newest capture, so an own placement older than it
    // is a left-behind one: use the representative and re-anchor to its session.
    const rep = this.cache?.get(id);
    const own = win && this.cache?.byPlacement?.get(placementKey(win.session, id));
    const ownStale = own && rep && own !== rep && (own.epoch !== rep.epoch
      || (own.capturedAt || 0) < (rep.capturedAt || 0)
      || (typeof own.gen === 'number' && typeof rep.gen === 'number' && own.gen < rep.gen));
    const entry = (own && !ownStale) ? own : rep;
    if (!entry) return;
    if (win && ownStale && rep.sessionName) win.session = rep.sessionName;
    const tile = this._tileEl(id);
    if (!tile) return;
    const rec = this._ensureTerm(id, tile, entry);
    if (!rec) return;
    if (entry.cols && entry.rows && (entry.cols !== rec.cols || entry.rows !== rec.rows)) {
      try { rec.term.resize(entry.cols, entry.rows); } catch (e) {}
      rec.cols = entry.cols; rec.rows = entry.rows;
    }
    rec.term.write('\x1b[H\x1b[2J');
    // Re-crop from the WRITE CALLBACK, not from here: xterm parses off a queue, so
    // the buffer this frame's crop is measured from is only current once the write
    // has actually been applied. _rescale re-uses the last crop whenever it is
    // called for another reason (a resize, a transition ending), so the tile is
    // never left un-scaled waiting for this.
    // Never throws, see term-write.js; a failed crop rebuilds the terminal.
    writeTracked(rec, CaptureCache.decodeAnsi(entry), () => {
      if (this._terms.get(id) === rec) this._recrop(id);
    }, () => {
      this._teardownTerm(id);
      queueMicrotask(() => { try { this._paint(id); } catch (e) {} });
    });
    this._rescale(id);

    // Refresh label + session (rename/index can change on any capture). Keep the
    // add-time session unless it was unknown, so a linked window's preview stays
    // anchored to the session it was added from.
    if (win) {
      win.label = `${entry.index}: ${entry.name}`;
      // …and the parts, which the label strip formats (and the persisted set carries,
      // so a reload comes back with the renamed name rather than the add-time one).
      win.index = entry.index;
      win.name = entry.name;
      if (!win.session && entry.sessionName) win.session = entry.sessionName;
      this._paintLabel(win, tile);
    }
    this._touch(id, tile);
  }

  // What every arriving capture refreshes, changed or not: which tile is
  // current, its work light, and that it is alive.
  _touch(id, tile = this._tileEl(id)) {
    if (!this._on || !tile) return;
    // Mark active (matches the focused pane's current window).
    const activeId = this.manager?.focusedUnit?.layout?.activeWindowId;
    tile.classList.toggle('current', id === activeId);
    tile.classList.toggle('elsewhere', !!this.manager?.inOtherView?.(id));
    this._paintWork(id);
    // A capture just arrived => alive; clear any stale flag.
    if (this._stale.has(id)) { this._stale.delete(id); this._setStaleUI(id, false); }
  }

  // This window's terminal exists AND lives inside the tile now on screen. A tile
  // element replaced behind its terminal's back leaves a rec writing to a detached
  // screen: the tile looks frozen while the hover preview (its own terminal) is live.
  _termAttached(id) {
    const rec = this._terms.get(id);
    const tile = this._tileEl(id);
    return !!(rec && tile && tile.contains(rec.screen));
  }

  _ensureTerm(id, tile, entry) {
    let rec = this._terms.get(id);
    if (rec && !tile.contains(rec.screen)) { this._teardownTerm(id); rec = null; }
    if (rec) return rec;
    const screenHost = tile.querySelector('.screen-host');
    if (!screenHost) return null;
    const screen = document.createElement('div');
    screen.className = 'screen';
    screenHost.appendChild(screen);
    const term = new Terminal({
      cols: entry?.cols || 80,
      rows: entry?.rows || 24,
      fontSize: 14,
      // Match the main terminal's broad-coverage stack so preview glyphs render.
      fontFamily: '"DejaVu Sans Mono", Menlo, Monaco, "Cascadia Mono", "Noto Sans Mono", "Liberation Mono", "Courier New", "Symbols Nerd Font", monospace',
      theme: xtermTheme(loadTheme()),   // the terminal theme (term-theme.js)
      scrollback: 0,
      disableStdin: true,
      cursorStyle: 'bar',
      cursorInactiveStyle: 'none',
      allowProposedApi: true,
    });
    term.open(screen);
    rec = {
      term, screen, cols: entry?.cols || 0, rows: entry?.rows || 0,
      // Which part of the grid this tile is showing, and the hysteresis that keeps
      // it from re-scaling on every capture. null crop = the whole grid.
      crop: null,
      cropTracker: new CropTracker(),
    };
    this._terms.set(id, rec);
    return rec;
  }

  // Measure where this window's ink is and let the tracker decide whether to move
  // the crop. Only re-scales when the applied box actually changed — this runs on
  // every capture, and most captures don't move the box at all.
  _recrop(id) {
    const rec = this._terms.get(id);
    if (!rec) return;
    const gc = rec.term.cols;
    const gr = rec.term.rows;
    const box = rec.cropTracker.update(
      cropBox(terminalContentBox(rec.term), gc, gr), gc, gr,
    );
    const full = box.col === 0 && box.row === 0 && box.cols === gc && box.rows === gr;
    const next = full ? null : box;
    if (sameBox(rec.crop, next)) return;
    rec.crop = next;
    this._rescale(id);
  }

  // Fit the tile's terminal into its frame — the whole grid when there is no crop,
  // otherwise just the cropped rectangle, blown up to fill the frame instead.
  _rescale(id) {
    const rec = this._terms.get(id);
    const tile = this._tileEl(id);
    if (!rec || !tile) return;
    const frame = tile.querySelector('.pframe');
    if (!frame) return;
    requestAnimationFrame(() => {
      const t = fitTransform({
        box: rec.crop,
        gridCols: rec.term.cols,
        gridRows: rec.term.rows,
        screenW: rec.screen.offsetWidth || 1,
        screenH: rec.screen.offsetHeight || 1,
        frameW: frame.clientWidth,
        frameH: frame.clientHeight,
      });
      rec.screen.style.transform = t.css;
    });
  }

  _rescaleAll() { for (const id of this._terms.keys()) this._rescale(id); this._paintTilePan(); }

  // ---- staleness --------------------------------------------------------------

  _checkStale() {
    for (const w of this._wins) {
      const entry = this.cache?.get(w.windowId);
      if (!entry) continue;
      const stale = Date.now() - entry.capturedAt * 1000 > STALE_MS;
      if (stale !== this._stale.has(w.windowId)) {
        if (stale) this._stale.add(w.windowId); else this._stale.delete(w.windowId);
        this._setStaleUI(w.windowId, stale);
      }
    }
  }

  _setStaleUI(id, stale) {
    const tile = this._tileEl(id);
    if (!tile) return;
    const frame = tile.querySelector('.pframe');
    if (frame) frame.classList.toggle('stale', stale);
    let tag = tile.querySelector('.stale-tag');
    if (stale && !tag) {
      tag = document.createElement('div');
      tag.className = 'stale-tag';
      tag.textContent = 'window closed';
      frame?.appendChild(tag);
    } else if (!stale && tag) {
      tag.remove();
    }
  }

  // ---- helpers ----------------------------------------------------------------

  _entry(id, meta, slot) {
    const label = meta.index != null ? `${meta.index}: ${meta.name || 'bash'}` : (meta.name || '…');
    return {
      windowId: id, session: meta.session || '', label,
      index: meta.index, name: meta.name, slot: normalizeSlot(slot),
    };
  }

  _tileEl(id) {
    return this.renderRoot?.querySelector(`.ptile[data-window="${id}"]`) || null;
  }

  _activate(id) {
    if (!id) return;
    const win = this._wins.find((w) => w.windowId === id);
    // Commit through the shared preview so the window lands in the region that was
    // showing it while you hovered — clicking a preview means "put THAT where I was
    // just looking at it", not "hijack whichever pane happens to be focused".
    this.manager?.hover.commit(id, win?.session || '');
    // Full screen it is a picker: the pick closes it.
    if (this._fullOn) this.setFullOpen(false);
    // Float implies auto-hide (worklist 228, as the Windows sidebar's Float, item 123): a pick
    // from the docked bar closes it while it floats; Mount keeps it open. Never in the panel
    // region (Pinned owns that area), full screen, a corner box, or where a host forces float.
    else if (win && win.slot === BAR && pinsAutoHides(this.placement, this.barFloating, this.hostProfile)) this.setHidden(true);   // view-gate: setHidden is gated (closePanel)
  }

  // ---- working stoplight -------------------------------------------------------

  // Per-window @wt_working, pushed from the SplitManager on every layout refresh.
  // Only repaints when something actually changed — this runs on the 500ms poll.
  // sinceMap/activityMap feed the time-in-state badge; its text is re-checked every
  // call (the clock moves even when no value does) but only written when it differs.
  setWorking(map, sinceMap, activityMap) {
    if (!map) return;
    if (sinceMap) this._since = new Map(sinceMap);
    if (activityMap) this._activity = new Map(activityMap);
    let changed = map.size !== this._working.size;
    if (!changed) { for (const [k, v] of map) if (this._working.get(k) !== v) { changed = true; break; } }
    if (changed) this._working = new Map(map);
    for (const w of this._wins) {
      if (changed) this._paintWork(w.windowId);
      else this._paintAge(w.windowId);
    }
  }

  // The badge beside a tile's dot: the clicked-for reading if there is one, else
  // workBadge()'s own preference — exactly what the recents tab shows.
  _paintAge(id) {
    const age = this._tileEl(id)?.querySelector('.plabel .work-age');
    if (!age) return;
    const since = this._since.get(id);
    const activity = this._activity.get(id);
    const text = workBadge(since, activity, undefined, this._badgeMode.get(id));
    if (age.textContent !== text) age.textContent = text;
    age.hidden = !text;
    age.classList.toggle('cyclable', workBadgeModes(since, activity).length > 1);
  }

  _cycleBadgeMode(id) {
    const since = this._since.get(id);
    const activity = this._activity.get(id);
    const modes = workBadgeModes(since, activity);
    if (modes.length < 2) return;
    const current = this._badgeMode.get(id) || modes[0];
    this._badgeMode.set(id, nextBadgeMode(current, since, activity));
    this._paintAge(id);
    const age = this._tileEl(id)?.querySelector('.plabel .work-age');
    if (age?.matches(':hover')) {
      this._tip.enter({ currentTarget: age }, workBadgeTip(since, activity, undefined, this._badgeMode.get(id)));
    }
  }

  // Per-window attention flashes, pushed on the same refresh as setWorking. Cheap
  // change detection for the same reason: this runs on the 500ms poll, and rewriting
  // class lists every tick would restart the CSS animation twice a second, leaving
  // every tile stuck on the first frame of a pulse that never visibly moves.
  setAlerts(snapshot) {
    if (!snapshot) return;
    const changed = !this._alerts || snapshot.size !== this._alerts.size
      || [...snapshot].some(([k, v]) => this._alerts.get(k) !== v);
    if (!changed) return;
    this._alerts = new Map(snapshot);
    for (const w of this._wins) this._paintWork(w.windowId);
  }

  _paintWork(id) {
    const tile = this._tileEl(id);
    const dot = tile?.querySelector('.pwork');
    if (!dot) return;
    const v = this._working.get(id) || '';
    paintWorkClass(dot, v);
    dot.setAttribute('aria-label', workLabel(v));
    this._paintAge(id);
    this._paintAlert(id, tile);
  }

  // This window's flash, keyed by the session the tile was ADDED from (a linked
  // window's tile is anchored to one placement — see _paint's label refresh).
  _alertFor(id) {
    const win = this._wins.find((w) => w.windowId === id);
    return alertOf(this._alerts, win?.session || '', id);
  }

  // Put the ring flash on (or take it off) a tile. Applied to the TILE rather than
  // the frame so it rings the label too — in the bar the label is what tells you
  // WHICH window is asking, and a ring that stops short of it reads as decoration on
  // a screenshot rather than a flag on a window.
  _paintAlert(id, tile) {
    const el = tile || this._tileEl(id);
    if (!el) return;
    const want = alertClass(this._alertFor(id), 'ring').split(' ').filter(Boolean);
    for (const c of ['wt-alert-ring', 'wt-alert-off', 'wt-alert-wait']) {
      el.classList.toggle(c, want.includes(c));
    }
    this._paintGlow(id, el);
  }

  // The window being previewed somewhere else (a recents tab, a sidebar row, the ⌃⌥L
  // bar): its tile glows — see preview-glow.js. Set by the SplitManager. A tile shows
  // the window's screen whichever session it was added from, so it glows by id alone.
  setPreviewGlow(windowId, source) {
    this._glow = { windowId: windowId || '', source: source || '' };
    for (const w of this._wins) this._paintGlow(w.windowId);
  }

  _paintGlow(id, tile) {
    const el = tile || this._tileEl(id);
    if (!el) return;
    const g = this._glow || {};
    el.classList.toggle('wt-preview-glow-ring',
      glows({ id, previewId: g.windowId, source: g.source, own: SOURCE.TILE }));
  }

  _ensurePolling() {
    if (this._pollTimer) return;
    this.cache?.addEventListener('update', this._onCacheUpdate);
    this._pollTimer = setInterval(() => {
      const ids = this._wins.map((w) => w.windowId);
      if (!ids.length || this.placement === 'parked') return;
      this.cache?.request(ids, true);   // keep every preview live
      this._checkStale();
    }, POLL_MS);
  }

  // Live feeds as the view declares them (view-feeds.js, plan-view-description.md 2.5): make
  // the tile terminals exactly those of `ids`, keyed by window id. A terminal for a window not
  // listed is released; one whose screen is no longer inside the tile now on screen (a re-render,
  // a remote `pip` push or a reconnect replaced the element) is rebuilt from the capture cache.
  // Idempotent: with every listed window bound to its live tile, it changes nothing.
  reconcileFeed(ids) {
    const want = new Set(Array.isArray(ids) ? ids : []);
    for (const id of [...this._terms.keys()]) if (!want.has(id)) this._teardownTerm(id);
    if (!this._on) return;
    for (const id of want) {
      if (!this._has(id)) continue;
      const tile = this._tileEl(id);
      if (!tile) continue;
      const rec = this._terms.get(id);
      if (rec && !tile.contains(rec.screen)) this._teardownTerm(id);
      if (!this._terms.has(id)) this._paint(id);
    }
  }

  _teardownTerm(id) {
    const rec = this._terms.get(id);
    if (rec) {
      try { rec.term.dispose(); } catch (e) {}
      try { rec.screen?.remove(); } catch (e) {}
      this._terms.delete(id);
    }
  }

  _teardownAll() {
    for (const id of [...this._terms.keys()]) this._teardownTerm(id);
  }

  // Any change to the set, a window's placement, or the hidden flag: re-render, stop
  // polling when empty or tucked away (a hidden preview has no tiles to feed —
  // force-polling captures for it would fork tmux every 1.5s indefinitely for nothing),
  // tell the toolbar (via onChange) to refresh its preview buttons. setHidden(false)
  // re-primes.
  _changed() {
    // The last pinned window gone while the full-screen grid is open: it closes (a
    // window pinned later does not open it again).
    if (this._fullOpen && !this._wins.length) { this._fullOpen = false; this._watchFull(false); }
    // Anything that reaches here while we are NOT restoring is the user adding,
    // removing, moving or hiding a preview — so the shared blob stops re-applying
    // itself over this client's set (see the adopt in restoreState).
    if (!this._restoring) this._userTouched = true;
    this._syncPolling();
    this.requestUpdate();
    this._persist();
    if (this.onChange) this.onChange();
  }

  // Poll captures only while something is drawn.
  _syncPolling() {
    if (this._wins.length === 0 || !this._drawn) {
      if (this._pollTimer) { clearInterval(this._pollTimer); this._pollTimer = null; }
      this.cache?.removeEventListener('update', this._onCacheUpdate);
    } else {
      this._ensurePolling();
    }
  }

  // Persist the preview SET (window ids, labels and PLACEMENTS) and the hidden flag into
  // the shared 'pip' section so a reload restores the preview exactly as it was drawn.
  // Full entries (not bare ids) so labels are right before the first capture arrives.
  // Merged (patchSection) so corner/previewEdge are preserved. Skipped while
  // restoreState() is applying, so re-adding restored windows can't re-enter here
  // mid-restore.
  //
  // …and skipped before the first layout push, which is the guard that matters: until
  // then everything we hold came out of THIS browser's localStorage cache, and on a
  // first-ever visit that is an empty preview. The 'pip' section is shared, so
  // publishing it would close the preview every other browser has open.
  _persist() {
    if (this._restoring) return false;
    if (!stateStore.loadedOnce) return false;
    // windowIds as item refs; stored entries of other kinds are carried through.
    const wins = storedWins(this._wins, stateStore.section('pip'));
    return stateStore.patchSection('pip', { wins, hidden: this._hidden });
  }

  // Restore the preview set + placements + hidden flag from the shared 'pip' section
  // (reload recovery). Called once by the SplitManager after cache/manager are wired.
  // Guarded so the re-adds it performs don't write back through _persist() (idempotent
  // churn).
  //
  // ADOPT, DON'T RESTORE-ONCE. The cache read here makes the preview reappear
  // instantly, but it is this browser's private guess; the tmux server's copy is the
  // shared truth and arrives one layout push later. So the same apply runs again from
  // the authoritative blob — unless the user has already touched the preview, in
  // which case their set wins and nothing is yanked away.
  restoreState() {
    this._applyPersisted(stateStore.section('pip'));
    stateStore.onFirstLoad(() => {
      if (this._userTouched) return;
      this._applyPersisted(stateStore.section('pip'));
    });
  }

  // Make the live preview match a persisted 'pip' section: add what's missing, drop
  // what's no longer listed, move anything whose placement changed, and match the hidden
  // flag. RECONCILES rather than just adding, because the adopt above can run against a
  // blob holding FEWER windows than the cache did — and a preview that only ever grows
  // would keep resurrecting tiles another browser closed.
  //
  // winsFromState also upgrades a blob written before placements existed, so a preview
  // that was open across the change comes back looking like what it was (see
  // preview-slots.js).
  //
  // The unconditional re-persist this used to end with is gone. Its stated purpose
  // was "so its rev is current", which is precisely the bug: a restore is not an
  // edit, and republishing a cache-derived set at a fresh rev is how a stale (or
  // empty) preview overwrote the shared one.
  _applyPersisted(pip) {
    const want = winsFromState(pip);
    const wantIds = new Set(want.map((w) => w.windowId));
    // Under a view writer another tab's hidden flag is not the view's: the set and its places
    // are adopted, the flag is left as the view has it.
    const hidden = this._viewWriter ? this._hidden : !!(pip && pip.hidden);
    // Already showing exactly this (set, placements, order, hidden)? Then nothing to
    // do — the live sync calls this on every remote push, most of them about other
    // sections of the blob.
    const sig = (ws) => ws.map((w) => `${w.windowId}@${w.slot}`).join(' ');
    if (sig(want) === sig(this._wins) && this._hidden === hidden) return;
    this._restoring = true;
    try {
      for (const w of this._wins.map((x) => x.windowId)) {
        if (!wantIds.has(w)) this.removeWindow(w);
      }
      for (const w of want) {
        this.addWindow(w.windowId, { index: w.index, name: w.name, session: w.session }, w.slot);
        this.setSlot(w.windowId, w.slot);   // already present? move it to where the blob says
      }
      // …in the blob's ORDER: a tile dragged along the bar in another browser moves
      // here too. The live entries are kept (they carry the labels captures filled in).
      const order = new Map(want.map((w, i) => [w.windowId, i]));
      const sorted = [...this._wins].sort((a, b) => order.get(a.windowId) - order.get(b.windowId));
      if (sig(sorted) !== sig(this._wins)) { this._wins = sorted; this._changed(); }
      this.setHidden(hidden);
    } finally {
      this._restoring = false;
    }
  }

  // Reserve edge space for the docked BAR by publishing --wt-preview-* on :root
  // (consumed as #app padding, and read back by the corner boxes so they clear it). A
  // floating corner box reserves nothing — that is the difference between the two.
  _applySpace() {
    const vars = { top: '0px', bottom: '0px', left: '0px', right: '0px' };
    if (this._on && this.placement === 'normal' && !this._fullOn && !this.barFloating && this._wins.some((w) => w.slot === BAR)) vars[this.edge] = this._thick + 'px';
    try {
      const s = document.documentElement.style;
      s.setProperty('--wt-preview-top', vars.top);
      s.setProperty('--wt-preview-bottom', vars.bottom);
      s.setProperty('--wt-preview-left', vars.left);
      s.setProperty('--wt-preview-right', vars.right);
    } catch (e) {}
  }
}

customElements.define('webtmux-pip', WebtmuxPip);

// <tmuxtogo-expose> — a full-screen mosaic of every deduped window across every
// (grouped) session, each tile a faithful colored thumbnail of that window's
// active-pane capture — and of every other view item that has a tile (view-item.js):
// the scrollback readers' captures and the marks, drawn from the readers' copies
// (SplitManager.exposeItems) and picked as the recents strip picks them. Click (or arrow-nav + Enter) switches the FOCUSED region
// to that window; Esc / backdrop click dismisses.
//
// The overlay is a browser/window NAVIGATOR, not a new tmux client: a tile click
// calls manager.focusedUnit.selectWindowAs('pick', id), which the per-connection controller
// qualifies to that unit's own session. Tiles come straight from the shared
// CaptureCache (one entry per window_id), so "one tile per window regardless of
// how many split sessions" is intrinsic.
//
// Shadow DOM + an injected xterm stylesheet link so each tile's read-only xterm
// renders with correct cell geometry. Live xterm tiles are capped at N_MAX; the
// overflow degrades to a plain-text <pre> (SGR stripped) so huge window counts
// never exhaust renderer resources.
import { paintServiceArt } from '../service-tile-art.js';
import { emptyTapAction, PressKind } from '../empty-tap.js';
import { LitElement, html, css, unsafeCSS } from 'lit';
import { UI_FONT_CSS } from '../ui-font.js';
import { Terminal } from '@xterm/xterm';
import { writeTracked, writesStuck } from '../term-write.js';
import { CaptureCache, placementKey } from '../capture-cache.js';
import { CaptureFeed, onScreen } from '../capture-refresh.js';
import { matchesWords, appendChar, backspace, phraseText } from '../search.js';
import { stateStore } from '../state-store.js';
import { settings } from '../settings-registry.js';
import { WORK_QUEUE_GROUPS, normalizeQueueShown, groupQueue, queueEntries } from '../work-queue.js';
import { sessionSections, sectionEntries, isItemEntry, CAPTURES_SECTION } from '../expose-sections.js';
import { xtermTheme, loadTheme } from '../term-theme.js';
// The preview tiles are terminals: they draw in the terminal's own stack (an xterm option, so
// a literal stack, not the --ttg-code-font variable a stylesheet can name).
import { FALLBACK_STACK } from '../font-family.js';
import { keyboardUp } from '../keyboard-follow.js';
import { GRID_SIZES, DEFAULT_GRID, normalizeGrid, gridLabel, gridShape, keyboardCover } from '../expose-density.js';
import { exposeCompact, exposeHeadRow, exposeNonDefault, EXPOSE_DEFAULTS } from '../expose-compact.js';
import { fullBox } from '../full-panels.js';
import {
  paintWorkClass, workLabel, workTip, WORK_LEGEND,
  STATUS_FILTERS, normalizeStatusFilter, matchesStatus,
} from '../stoplight.js';
import { STOPLIGHT_CSS } from '../stoplight-dot.js';
import { TILE_LABEL_CSS, TILE_FONT, TILE_GRID_CSS } from '../tile-label.js';
import { labelPrefs, windowLabel } from '../window-label.js';
import { SOURCE } from '../preview-glow.js';
import { TileGridView } from '../tile-grid-view.js';
import { surfaceSettings, flatSections } from '../tile-grid.js';
import { Tip, TIP_CSS } from '../tooltip.js';
import { READ_ONLY_NOTICE } from '../write-guard.js';
import { KIND, kindOfId } from '../view-item.js';
import {
  terminalContentBox, cropBox, fitTransform, CropTracker, sameBox, trimBlankMargins,
} from '../content-bounds.js';

const N_MAX_TILES = 24;
// How far the header's × target reaches above its drawn box (.ex-close::before).
const EX_CLOSE_SLOP = 8;
// Navigation keys: the shared tile grid's cursor (tile-grid-view.js navKey).
const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);
// The options button's glyph: three sliders.
const SLIDERS = html`<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
  <line x1="2" y1="4" x2="14" y2="4" /><line x1="2" y1="8" x2="14" y2="8" /><line x1="2" y1="12" x2="14" y2="12" />
  <circle cx="10.5" cy="4" r="1.7" fill="currentColor" /><circle cx="5.5" cy="8" r="1.7" fill="currentColor" /><circle cx="9" cy="12" r="1.7" fill="currentColor" />
</svg>`;
const XTERM_CSS = new URL('../../vendor/xterm.css', import.meta.url).href;

class TmuxToGoExpose extends LitElement {
  static properties = {
    open: { type: Boolean, reflect: true },
    // In a native host's panel region (panel-host.js): drawn in the region rather than
    // over the whole page, and it stays open — picking a tile, or tapping a terminal,
    // does not close it — and it takes keys only after it is tapped.
    region: { type: Boolean, reflect: true },
    // How many tiles a page holds, as an N×N block: 2 => 2×2 (4), 3 => 3×3 (9).
    // The rest are on further pages (the shared tile grid, tile-grid-view.js).
    density: { type: Number, reflect: true },
    // What a page lays out, "<cols>x<rows>" (tile-grid.js pageGrid, shape 'adaptive':
    // the density's N×N block, except 3×3 in half the window, which is 3x2 (a wide half)
    // or 2x3 (a tall half), and fewer rows with the keyboard up). Reflected. Set in
    // willUpdate from the grid as drawn.
    layout: { type: String, reflect: true },
    _sort: { state: true }, // 'session' | 'recent'
    // The live type-ahead filter phrase (display form, e.g. "cla 2"). Reactive so
    // the header re-renders as you type. The word list backing it is _searchWords.
    _query: { state: true },
    // Whether the type-ahead also searches each window's captured pane output
    // (not just its session + window name). Reactive so the header toggle
    // re-renders. Default off; persisted across sessions.
    _searchBuffers: { state: true },
    // Narrow the grid to one work status ('all' | 'working' | 'attention' | 'idle').
    // Reactive so the header's segmented control re-renders when it changes — including
    // when another client changes it.
    _statusFilter: { state: true },
    // 'windows' (Exposé) or 'queue' (the Work Queue: the same tiles grouped by work
    // status, a chip per group to hide it; work-queue.js). Set by openOverlay(mode).
    mode: { type: String, reflect: true },
    _queueShown: { state: true },
    // The settings groups a native host draws itself (host bridge `hostSettings`).
    // With 'expose' in it the header is the compact one and its options button asks
    // the host to open its own settings on the group (README § Host bridge, Settings).
    hostSettings: { type: Array },
    // The host types the filter (bridge profile hostExposeFilter): no filter field is
    // drawn, the header shows the phrase and asks the host to take it on a tap, and the
    // host sets the phrase through hostFilterSet.
    hostFilter: { type: Boolean },
    // The overlay's box, CSS px ({ w, h }; 0 before it is measured), and whether the
    // primary pointer is coarse: with the region and hostSettings they decide the
    // compact header (expose-compact.js).
    _box: { state: true },
    _kbd: { state: true },
    _coarse: { state: true },
    // The compact header's options sheet is open (the four option rows, in the box).
    _sheet: { state: true },
    // Why there are no tiles ('' while there are): drawn in place of the grid.
    _empty: { state: true },
    // The session heading lifted into the head row ({ key, title, count, session, … }), or
    // null (_syncPageHead, item 249).
    _pageHead: { state: true },
  };

  // TIP_CSS is appended so a tile's stoplight hint matches the strip's and the
  // sidebar's — same delay, same look, for the very same dot.
  static styles = [UI_FONT_CSS, css`
    :host {
      display: none;
    }
    :host([open]) {
      display: block;
    }
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 200;
      background: rgba(var(--ttg-c-0a0c18-rgb, 10, 12, 24), 0.82);
      backdrop-filter: blur(3px);
      display: flex;
      flex-direction: column;
      /* 24px, or more to keep inside a host's terminal area while it has blocked
         rectangles (js/panel-region.js; the --ttg-blk-* variables exist only then). */
      /* …and clear of the host's blocked rectangles and insets as the PROFILE gives them
         (--ttg-ex-clear-*, _placeClear: full-panels.js fullBox, the full-screen Windows
         and Pinned panels' rule): the terminal-area variables let a header start beside
         a camera housing (the side bar swiped away), where nothing can be seen or tapped. */
      padding: max(24px, var(--ttg-blk-top, 0px), var(--ttg-ex-clear-top, 0px)) max(24px, var(--ttg-blk-right, 0px), var(--ttg-ex-clear-right, 0px))
        calc(max(24px, var(--ttg-blk-floor, 0px), var(--ttg-ex-clear-bottom, 0px)) + var(--ttg-ex-kbd, 0px)) max(24px, var(--ttg-blk-left, 0px), var(--ttg-ex-clear-left, 0px));
      box-sizing: border-box;
    }
    /* The panel region: the region's rectangle, opaque (the terminals beside it stay
       readable), with tighter spacing and rows that share the region's height. */
    :host([region]) .backdrop {
      inset: auto;
      left: var(--ttg-panel-x, 0px); top: var(--ttg-panel-y, 0px);
      width: var(--ttg-panel-w, 100vw); height: var(--ttg-panel-h, 100vh);
      z-index: 42;
      background: var(--ttg-c-10142a, #10142a);
      backdrop-filter: none;
      padding: 10px 10px calc(10px + var(--ttg-panel-pad-bottom, 0px) + var(--ttg-ex-kbd, 0px));
    }
    :host([region]) .head { margin-bottom: 8px; gap: 10px; }
    .head {
      color: var(--ttg-c-cfd8ff, #cfd8ff);
      font: 13px/1.4 var(--ttg-ui-font);
      margin-bottom: 14px;
      display: flex;
      gap: 16px;
      align-items: center;
      flex: 0 0 auto;
      /* Wraps rather than crushing its contents. The status segment grew a fifth
         button with the background state, and this row already carries a title, a
         count, a filter hint and a key legend — on a narrow window the overflow
         would land on the shortcut hints, which are the part someone reading this
         header for the first time needs most. */
      flex-wrap: wrap;
      row-gap: 8px;
    }
    .head .title {
      font-size: 15px;
      font-weight: 600;
      color: var(--ttg-c-eaf0ff, #eaf0ff);
    }
    .head kbd {
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 1px 6px;
      color: var(--ttg-c-4a9eff, #4a9eff);
      font-family: var(--ttg-code-font);
      font-size: 12px;
    }
    .head .spacer {
      flex: 1 1 auto;
    }
    /* Live type-ahead filter phrase shown at the top as you type. */
    .head .filter {
      color: var(--ttg-c-cfd8ff, #cfd8ff);
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      border: 1px solid var(--ttg-c-4a9eff, #4a9eff);
      border-radius: 4px;
      padding: 2px 8px;
    }
    .head .filter b {
      color: var(--ttg-c-eaf0ff, #eaf0ff);
      font-weight: 600;
    }
    /* Blinking caret after the filter text so it reads as an active input. */
    .head .filter .cur {
      color: var(--ttg-c-4a9eff, #4a9eff);
      animation: ttg-blink 1.1s step-end infinite;
    }
    @keyframes ttg-blink { 50% { opacity: 0; } }
    .head .typehint {
      color: var(--ttg-c-5b6690, #5b6690);
      font-style: italic;
    }
    .sort {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .sort .lbl {
      color: var(--ttg-c-7f8bb5, #7f8bb5);
    }
    .sort .seg {
      display: inline-flex;
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      overflow: hidden;
    }
    .sort button {
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-9fb0d8, #9fb0d8);
      border: none;
      padding: 4px 12px;
      font: 12px var(--ttg-ui-font);
      cursor: pointer;
    }
    .sort button:not(:last-child) {
      border-right: 1px solid var(--ttg-c-0f3460, #0f3460);
    }
    .sort button.active {
      background: var(--ttg-c-0f3460, #0f3460);
      color: var(--ttg-c-eaf0ff, #eaf0ff);
    }
    /* The tiles: the shared tile grid (tile-grid-view.js) on .tgrid, which Lit never
       fills. Fixed pages of the density's N×N block (3x2 / 2x3 in half the window)
       along the box's long side, the dots beside them, a session's or a group's header
       repeated on every page it reaches. Each cell holds one .tile. */
    .grid {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
      position: relative;
    }
    .tgrid { flex: 1 1 auto; min-width: 0; min-height: 0; }
    .grid.is-empty .tgrid { display: none; }
    .tg-cell > .tile { width: 100%; height: 100%; box-sizing: border-box; }
    /* The tile draws the cursor and the scrub ring itself (.tile.cursor, below). */
    .tgrid .tg-cell.tg-cursor, .tgrid .tg-cell.tg-over { outline: none; }
    /* Read-only server: the tiles are a gallery, not a switcher — clicking one
       would ask tmux to select a window, which is refused. Dim them; everything
       else in the overlay (search, sort, the live thumbnails) still works. */
    :host([readonly]) .tile { opacity: 0.55; }

    .tile {
      position: relative;
      cursor: pointer;
      border: 2px solid transparent;
      border-radius: 8px;
      background: var(--ttg-c-12131f, #12131f);
      overflow: hidden;
      /* Fill the fixed row: frame grows, label stays its natural height. */
      display: flex;
      flex-direction: column;
      min-height: 0;
      transition: transform 0.12s, border-color 0.12s, box-shadow 0.12s;
      /* A tile is a PICTURE of a window, and the whole of it is one button. Nothing
         in it is text you drag across — see the pointer-events rule below. */
      user-select: none;
      -webkit-user-select: none;
    }
    /* ONE selector, shared by mouse and keyboard. Hovering a tile MOVES the cursor
       to it (see the mouseenter handler in _buildTile); arrow keys move the same
       cursor. There is no separate :hover highlight, so the mouse and keyboard can
       never each show their own blue box — the last input to act owns the single
       selector. */
    .tile.cursor {
      border-color: var(--ttg-c-4a9eff, #4a9eff);
      box-shadow: 0 6px 22px rgba(0, 0, 0, 0.5);
      transform: translateY(-2px) scale(1.02);
    }
    .tile.current {
      border-color: var(--ttg-c-37d17a, #37d17a);
    }
    /* Shown in another view (an independent view, view-identity.js): the dotted
       "elsewhere" look the sidebar and the recents strip use. */
    .tile.elsewhere { border-style: dotted; }
    /* Read-only xterm tiles carry a hidden helper textarea; suppress any browser
       focus ring so it can't paint a stray blue outline that mimics the selector. */
    .tile-screen .xterm,
    .tile-screen .xterm textarea,
    .tile-screen textarea {
      outline: none !important;
    }
    /* xterm 6 leaves its viewport layer (under the screen) black; xterm 5 painted
       it the theme's background, which is what shows around the rows. */
    .xterm .xterm-viewport { background-color: var(--term-bg); }
    /* THE THUMBNAIL IS INERT. An xterm is a live control even when it can't be
       typed into: it grabs mousedown to focus its hidden textarea, and it runs its
       own text-selection service — so pressing on a tile started SELECTING the
       snapshot instead of pressing the tile. Two things went wrong with that. The
       highlight lands in the wrong place (the screen is CSS-scaled to letterbox
       into the frame, which xterm's hit-testing knows nothing about), and the press
       is spent on a gesture nobody asked for: only the parts of a tile the terminal
       does NOT cover behaved like the button the whole tile is meant to be.
       Selecting a window's text is what the window itself (or Save pane buffer) is
       for; a thumbnail is a picture. Making it transparent to the pointer gives the
       tile one uniform hit target and removes the phantom selection at the source
       — the xterm never sees the press at all. Same rule for the overflow tiles'
       plain-text preview, and the same reason. */
    .tile-screen,
    .tile-pre {
      pointer-events: none;
    }
    .tile-frame {
      position: relative;
      width: 100%;
      /* Fill the tile's row (grid-auto-rows) minus the label. */
      flex: 1 1 auto;
      min-height: 0;
      overflow: hidden;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      border-bottom: 1px solid var(--ttg-c-0f3460, #0f3460);
    }
    .tile-screen {
      position: absolute;
      top: 0;
      left: 0;
      transform-origin: top left;
    }
    .tile-pre {
      margin: 0;
      padding: 6px;
      font: 7px/1.1 var(--ttg-code-font);
      color: var(--ttg-c-b8c0d8, #b8c0d8);
      white-space: pre;
      overflow: hidden;
      width: 100%;
      height: 100%;
      box-sizing: border-box;
    }
    /* Working stoplight, top-right of every thumbnail — the same dot, the same
       colours and the same words as the recents strip, the sidebar list and the
       preview tiles (see stoplight.js). Exposé is the one place you see EVERY
       window at once, so it is where "which of these is still going / which is
       asking me something" is worth the most. Nothing else occupies this corner
       here (unlike the preview's ×), so the dot keeps its pointer events and
       answers for itself on hover; a click still falls through to the tile because
       the tile's own click listener catches the bubbled event. */
    .tile-work {
      position: absolute;
      top: 6px; right: 6px;
      --stoplight-size: 9px;
      z-index: 2;
    }
    /* Look and colours: .stoplight in STOPLIGHT_CSS (stoplight-dot.js). */

    .tile-label {
      flex: 0 0 auto;
      padding: 6px 10px;
      color: var(--ttg-c-d6ddf5, #d6ddf5);
      font: 12px/1.3 var(--ttg-ui-font);
      display: flex;
      justify-content: space-between;
      gap: 8px;
    }
    .tile-label .sess {
      color: var(--ttg-c-7f8bb5, #7f8bb5);
    }
    .tile.current .tile-label .idx {
      color: var(--ttg-c-37d17a, #37d17a);
    }
    /* A reader's or a mark's tile (view-item.js): its glyph in the mark colour. */
    .tile.item .tile-label .idx {
      color: var(--ttg-c-f0a742, #f0a742);
    }
    /* Compact (expose-compact.js: the panel region, a small box, a finger, or a host
       that draws the settings): ONE row, the filter field and the options button; the
       option rows are in the sheet behind the button, and the pages take the height
       left under the header. */
    :host(:not([region])) .backdrop.compact {
      padding: max(10px, var(--ttg-blk-top, 0px), var(--ttg-ex-clear-top, 0px)) max(10px, var(--ttg-blk-right, 0px), var(--ttg-ex-clear-right, 0px))
        calc(max(10px, var(--ttg-blk-floor, 0px), var(--ttg-ex-clear-bottom, 0px)) + var(--ttg-ex-kbd, 0px)) max(10px, var(--ttg-blk-left, 0px), var(--ttg-ex-clear-left, 0px));
    }
    /* A section's header band (the Work Queue's group, Exposé's session): a .tg-head of
       the tile grid, drawn again at the top of every page the section reaches. */
    .tg-head.qhead {
      display: flex; align-items: center; gap: 8px; padding: 0 2px;
      color: var(--ttg-c-cfd8ff, #cfd8ff); font: 600 13px/1.4 var(--ttg-ui-font);
    }
    .qhead .qn { font-weight: 400; opacity: 0.7; }
    .qdot { width: 10px; height: 10px; border-radius: 50%; box-sizing: border-box; flex: none; }
    .attention .qdot { background: #f5a623; }
    .idle .qdot { background: #e5534b; }
    .background .qdot { border: 2px solid #3fb950; background: transparent; }
    .working .qdot { background: #3fb950; }
    .head.queue { flex-wrap: wrap; gap: 8px; }
    .qchips { display: flex; flex-wrap: wrap; gap: 6px; }
    .qchip {
      display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
      font: 12px/1 var(--ttg-ui-font); color: var(--ttg-c-cfd8ff, #cfd8ff);
      background: transparent; border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 999px; padding: 6px 10px;
    }
    .qchip b { font-weight: 600; }
    .qchip[aria-pressed='true'] { background: var(--ttg-c-0f3460, #0f3460); }
    .qchip[aria-pressed='false'] { opacity: 0.5; }
    .head.compact,
    :host([region]) .head.compact {
      flex-wrap: nowrap;
      gap: 6px;
      margin-bottom: 6px;
      white-space: nowrap;
      min-width: 0;
    }
    .head.compact .filter-field {
      flex: 1 1 auto;
      min-width: 0;
      width: 100%;
      height: 28px;
      box-sizing: border-box;
      font: 13px/1.3 var(--ttg-ui-font);
      color: var(--ttg-c-eaf0ff, #eaf0ff);
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      padding: 3px 8px;
      outline: none;
      -webkit-appearance: none;
      appearance: none;
    }
    .head.compact .filter-ask {
      flex: 1 1 auto;
      min-width: 0;
      font: 13px/1.3 var(--ttg-ui-font);
      color: var(--ttg-c-eaf0ff, #eaf0ff);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      padding: 3px 4px;
    }
    .head.compact .filter-ask.empty { color: var(--ttg-c-5b6690, #5b6690); font-style: italic; }
    /* The head row (item 249): the filter field and the page's session name share the
       room the field had alone, each about half; the name ellipsizes, its count stays. */
    .head.compact.headrow .filter-field,
    .head.compact.headrow .filter-ask { flex: 1 1 0; width: auto; }
    .head.compact .page-head {
      flex: 1 1 0; min-width: 0; overflow: hidden;
      display: flex; align-items: center; gap: 8px; padding: 0 2px;
      color: var(--ttg-c-cfd8ff, #cfd8ff); font: 600 13px/1.4 var(--ttg-ui-font);
    }
    .head.compact .page-head .qname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .head.compact .page-head .qn { flex: none; }
    .head.compact .page-head.tg-cont .qname::after { content: ' (cont.)'; opacity: 0.6; }
    .head.compact .filter-field:focus { border-color: var(--ttg-c-4a9eff, #4a9eff); }
    .head.compact .count {
      flex: 0 0 auto;
      color: var(--ttg-c-9aa6d6, #9aa6d6);
      font-size: 11px;
    }
    .opts {
      flex: 0 0 auto;
      position: relative;
      width: 32px;
      height: 28px;
      box-sizing: border-box;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--ttg-c-9fb0d8, #9fb0d8);
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      cursor: pointer;
    }
    /* Close (full screen only; a panel region's Exposé stays): the full-screen Windows
       and Pinned headers' ×. On a phone the tiles fill the box, leaving 10 px of
       backdrop, so a tap on the backdrop is no way out there (2026-11-17); Escape and
       the toolbar's button are not reachable on a touch screen with Exposé on top.
       Drawn 28 px like the options button; its target reaches 44 px. */
    .ex-close {
      flex: 0 0 auto; position: relative;
      width: 32px; height: 28px; padding: 0;
      display: inline-flex; align-items: center; justify-content: center;
      color: var(--ttg-c-cfd8ff, #cfd8ff); background: transparent;
      border: none; border-radius: 6px; font-size: 24px; line-height: 1; cursor: pointer;
    }
    .ex-close::before { content: ''; position: absolute; left: -6px; right: -6px; top: -8px; bottom: -8px; } /* EX_CLOSE_SLOP */
    .ex-close:active { background: var(--ttg-c-0f3460, #0f3460); }
    .opts[aria-expanded='true'] {
      color: var(--ttg-c-eaf0ff, #eaf0ff);
      border-color: var(--ttg-c-4a9eff, #4a9eff);
    }
    .opts svg { width: 16px; height: 16px; display: block; }
    /* An option is not at its default (expose-compact.js EXPOSE_DEFAULTS): a Show
       filter hiding tiles must not be a mystery. */
    .opts .dot {
      position: absolute;
      top: -3px;
      right: -3px;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: var(--ttg-c-f0a742, #f0a742);
      border: 1px solid var(--ttg-c-10142a, #10142a);
    }
    /* The options sheet: over the tiles, inside Exposé's own box, under the header
       (top set from the header's measured bottom), as wide as fits. */
    .sheet {
      position: absolute;
      z-index: 5;
      top: 48px;
      right: 10px;
      width: min(480px, calc(100% - 20px));
      max-height: calc(100% - 58px);
      overflow: auto;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 8px 10px 12px;
      color: var(--ttg-c-cfd8ff, #cfd8ff);
      font: 12px/1.4 var(--ttg-ui-font);
      background: var(--ttg-c-12131f, #12131f);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 8px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55);
    }
    .sheet-head {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .sheet-head .sheet-title {
      flex: 1 1 auto;
      font-weight: 600;
      color: var(--ttg-c-eaf0ff, #eaf0ff);
    }
    .sheet-head button {
      font: 12px var(--ttg-ui-font);
      color: var(--ttg-c-9fb0d8, #9fb0d8);
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      padding: 4px 10px;
      cursor: pointer;
    }
    .sheet-head button:disabled { opacity: 0.45; cursor: default; }
    .sheet-head .close { font-size: 16px; line-height: 1; padding: 3px 9px; }
    .sheet .sort { flex-wrap: wrap; row-gap: 4px; }
    .sheet .sort .lbl { min-width: 6ch; }
    .sheet .sort .seg { flex-wrap: wrap; }
    .sheet .sort button { padding: 6px 10px; }
    /* Compact tiles (the host carries [compact-tiles] whenever the header is compact):
       the Pinned / Last used tile (pip-overlay.js .ptile / .pframe / .plabel) — a
       1px-bordered picture with ONE line under it for the stoplight, the index and the
       name (TILE_LABEL_CSS, tile-label.js). The two-part label, the dot in the frame's
       corner and the lifted cursor are the full view's. */
    :host([compact-tiles]) .tile {
      position: relative;
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      box-sizing: border-box;
      transition: none;
      -webkit-touch-callout: none;
    }
    :host([compact-tiles]) .tile.cursor {
      border-color: var(--ttg-c-4a9eff, #4a9eff);
      box-shadow: none;
      transform: none;
    }
    :host([compact-tiles]) .tile.current { border-color: var(--ttg-c-37d17a, #37d17a); }
    :host([compact-tiles]) .tile-label,
    :host([compact-tiles]) .tile-work { display: none; }
    :host(:not([compact-tiles])) .plabel { display: none; }
    :host([compact-tiles]) .plabel { font-family: ${unsafeCSS(TILE_FONT)}; font-variant-numeric: tabular-nums; }
    .tile.item .plabel .idx { color: var(--ttg-c-f0a742, #f0a742); }
    /* The tile under a scrubbing finger (the grid's .tg-over): the Pinned tiles' ring. */
    .tg-over > .tile::after {
      content: ''; position: absolute; inset: 0; z-index: 4; pointer-events: none;
      border: 2px solid var(--ttg-c-4a9eff, #4a9eff); border-radius: inherit;
      box-shadow: inset 0 0 12px rgba(var(--ttg-c-4a9eff-rgb, 74, 158, 255), 0.45);
    }
    .empty {
      color: var(--ttg-c-7f8bb5, #7f8bb5);
      font: 14px var(--ttg-ui-font);
      margin: auto;
    }
  `, TILE_LABEL_CSS, STOPLIGHT_CSS, TIP_CSS, TILE_GRID_CSS];

  constructor() {
    super();
    this._press = new PressKind();
    this.addEventListener('pointerdown', (e) => this._press.note(e), true);
    this.open = false;
    this.mode = 'windows';
    this._queueShown = readQueueShown();
    this.region = false;
    this.hostSettings = [];
    this.hostFilter = false;
    this._keys = false; // in the region: tapped, so it takes the keys (see _handleKey)
    // In the region a tap decides who has the keys: this panel, or (anywhere else) the
    // terminals. Elsewhere the overlay is modal and takes them all.
    this._onPointer = (e) => {
      const path = e.composedPath();
      this._keys = path.includes(this);
      // A press anywhere but the options sheet (or its button) closes the sheet. One
      // inside Exposé is spent on closing it: its click does not also pick a tile.
      if (this._sheet) {
        const sheet = this.renderRoot?.querySelector?.('.sheet');
        const btn = this.renderRoot?.querySelector?.('.opts');
        if (!(sheet && path.includes(sheet)) && !(btn && path.includes(btn))) {
          this._closeSheet();
          if (this._keys) {
            this._swallowClick = true;
            clearTimeout(this._swallowTimer);
            this._swallowTimer = setTimeout(() => { this._swallowClick = false; }, 800);
          }
        }
      }
    };
    this._box = { w: 0, h: 0 };
    this._kbd = 0;
    this._kbdPad = 0;
    this.hostProfile = null;   // the host's profile (host-bridge.js): _placeClear
    this._coarse = coarsePointer();
    this._sheet = false;
    this._swallowClick = false;
    this._swallowTimer = null;
    this._ro = null;
    // The compact tiles' label is the Pinned tiles' (tile-label.js), named per the
    // Recent ▾ "Labels" toggles.
    this._labelPrefs = labelPrefs(stateStore.section('toolbar'));
    // The shared tile grid (tile-grid-view.js) on .tgrid, made while open; its sections
    // (_gridSections) and each section's header facts by key (_secByKey).
    this._view = null;
    this._gridSections = [];
    this._secByKey = new Map();
    this._empty = '';
    this._pageHead = null;
    // A finger or a mouse arriving (a trackpad on an iPad) changes the header.
    try {
      this._coarseMq = globalThis.matchMedia?.('(pointer: coarse)') || null;
      this._coarseMq?.addEventListener?.('change', () => { this._coarse = coarsePointer(); });
    } catch (e) { this._coarseMq = null; }
    // Grid size (2×2 / 3×3) is a shared 'expose' pref, chosen in the header; 3×3 unless
    // set. Stored as `grid`, not the old `density` the open key used to cycle through.
    this.density = settings.get('expose.grid');
    this.cache = null; // shared CaptureCache — set by SplitManager
    this.manager = null; // SplitManager — set by SplitManager
    this._recs = new Map(); // placement key -> tile record (its .tile, its xterm), for disposal
    this._working = new Map(); // window id -> @ttg_working, pushed by the SplitManager
    this._tip = new Tip(this); // shared hover hint — see tooltip.js
    // Cursor + render tracking are keyed by PLACEMENT ("session windowId"), not
    // window id, so a window linked into two sessions has a distinct, individually
    // navigable tile per session and the cursor never conflates them. The cursor is
    // the tile grid's (its id is the placement key); this remembers it across a close.
    this._cursorKey = null; // placement key under the cursor — survives refresh/rebuild
    this._renderedKeys = []; // placement keys in current tile order
    this._sort = readSort(); // 'session' | 'recent' (persisted)
    // Type-ahead filter (same word-substring algorithm as the sidebar): only
    // windows whose "session index: name" label contains every typed word stay
    // visible. _searchWords is the backing word list; _query mirrors it for
    // display. The filter PERSISTS across close/reopen — it's only cleared by
    // pressing Escape while it's non-empty (the first Escape clears, the second
    // closes). Closing any other way (Enter, tile/backdrop click, re-toggle)
    // keeps it, so reopening lands you back in the same filtered view.
    this._searchWords = [];
    this._query = '';
    // When on, the type-ahead ALSO matches the captured pane content (like tmux's
    // find-mode over a pane's visible buffer); off => only session + window name.
    this._searchBuffers = readSearchBuffers();
    // Narrow by work status — the triage view. Shared like sort/density (every Exposé
    // pref is), and persisted, so "show me only what needs me" survives close/reopen.
    this._statusFilter = readStatusFilter();
    // Re-apply shared expose prefs on a remote change (another client toggled sort /
    // buffer-search / density / status filter). Only rebuild the grid when we're
    // actually open.
    stateStore.subscribe(() => {
      this._sort = readSort();
      this._searchBuffers = readSearchBuffers();
      this._statusFilter = readStatusFilter();
      this._queueShown = readQueueShown();
      this._labelPrefs = labelPrefs(stateStore.section('toolbar'));
      this.density = settings.get('expose.grid');
      this.requestUpdate();
      if (this.open) this._rebuild();
    });
    this._pollTimer = null;
    // On a capture refresh, update tiles IN PLACE (keep cursor + no xterm churn)
    // when the window set is unchanged; only a membership/sort change rebuilds.
    this._onCacheUpdate = () => this._refresh();
    this._onKey = (e) => this._handleKey(e);
  }

  // Keep xterm out of Lit's control: render the static chrome only; the grid is
  // filled imperatively so a reactive re-render never orphans a tile terminal.
  render() {
    const n = (this.cache ? this.cache.placementCount : 0) + this._items().length;
    const status = normalizeStatusFilter(this._statusFilter);
    // Two independent narrowings, and the header must not conflate them. `typing` owns
    // the query readout and the Escape hint, because Escape clears the TYPE-AHEAD and
    // nothing else. `hiding` owns the "N of M" count, because a status filter hides
    // windows just as effectively and the count would otherwise claim the server has
    // four windows when it has forty.
    const typing = this._searchWords.some((w) => w !== '');
    const hiding = typing || status !== 'all';
    const shown = hiding ? this._visibleEntries().length : n;
    const compact = this._compact;
    const queue = this.mode === 'queue';
    // One template either way, so the grid's node — filled imperatively with the
    // tiles — survives the header switching between full and compact.
    return html`
      <link rel="stylesheet" href=${XTERM_CSS} />
      <div class="backdrop ${compact ? 'compact' : ''}" @click=${this._onBackdrop}>
        <div class="head ${compact ? 'compact' : ''} ${queue ? 'queue' : ''} ${compact && !queue && this._headRow && this._pageHead ? 'headrow' : ''}" @click=${this._onPanelClick}>${queue
          ? this._queueHead({ typing })
          : compact
            ? this._compactHead({ n, typing, hiding, shown })
            : this._plainHead({ n, status, typing, hiding, shown })}</div>
        ${compact && this._sheet && !queue ? this._optionsSheet(status) : ''}
        <div class="grid ${this._empty ? 'is-empty' : ''}" @click=${this._onPanelClick}>
          <div class="tgrid"></div>
          ${this._empty ? html`<div class="empty">${this._empty}</div>` : ''}
        </div>
      </div>
      <!-- The shared hover hint (position:fixed, so it can sit last here). -->
      <div class="ttg-tip"></div>
    `;
  }

  // The Work Queue's header: the title, one chip per group with its count (a tap hides
  // or shows the group; the choice is the shared `expose.queue<Group>` setting), the
  // type-ahead readout while typing, and the ×.
  _queueHead({ typing }) {
    const { counts } = groupQueue(this.cache ? this.cache.all(this._sort) : [], this._working, {});
    const shown = normalizeQueueShown(this._queueShown);
    return html`
          <span class="title">Work Queue</span>
          <span class="qchips" part="queue-chips">${WORK_QUEUE_GROUPS.map((g) => html`
            <button class="qchip ${g.id}" type="button" data-group=${g.id} part="queue-chip"
              aria-pressed=${shown[g.id] ? 'true' : 'false'}
              aria-label=${`${g.label}: ${counts[g.id]} ${shown[g.id] ? 'shown' : 'hidden'}`}
              @mouseenter=${(e) => this._tip.enter(e, `${g.label}: ${g.hint}\n\nTap to ${shown[g.id] ? 'hide' : 'show'} this group.\n\n${WORK_LEGEND}`)}
              @mouseleave=${() => this._tip.leave()}
              @click=${(e) => { e.stopPropagation(); this._toggleQueueGroup(g.id); }}
            ><span class="qdot"></span>${g.label}<b>${counts[g.id]}</b></button>`)}</span>
          ${typing ? html`<span class="filter" @click=${() => this._askHostFilter()}>filter: <b>${this._query}</b>${this.hostFilter ? '' : html`<span class="cur">▏</span>`}</span>` : ''}
          <span class="spacer"></span>
          ${this.region ? '' : html`<button class="ex-close" part="expose-close" type="button" aria-label="Close Work Queue"
            @click=${(e) => { e.stopPropagation(); this._tip.leave(); this.closeOverlay(); }}>×</button>`}
    `;
  }

  _toggleQueueGroup(id) {
    const def = WORK_QUEUE_GROUPS.find((g) => g.id === id);
    if (!def) return false;
    return settings.set(`expose.queue${id[0].toUpperCase()}${id.slice(1)}`, !normalizeQueueShown(this._queueShown)[id]);
  }

  // The header in a browser (and in a host that has not taken the group over): the
  // title, the count, the filter, the key hints and the four option rows.
  _plainHead({ n, status, typing, hiding, shown }) {
    return html`
          <span class="title">Windows</span>
          <span>${hiding ? `${shown} of ${n}` : n} view${(hiding ? shown : n) === 1 ? '' : 's'}</span>
          ${typing
            ? html`<span class="filter" @click=${() => this._askHostFilter()}>filter: <b>${this._query}</b>${this.hostFilter ? '' : html`<span class="cur">▏</span>`}</span>`
            : html`<span class="typehint" @click=${() => this._askHostFilter()}>${this.hostFilter ? 'tap to filter' : 'type to filter'}</span>`}
          <span><kbd>←→↑↓</kbd> move · <kbd>Enter</kbd> switch · <kbd>Esc</kbd> ${typing ? 'clear filter' : 'close'}</span>
          <span class="spacer"></span>
          ${this._optionRows(status)}
    `;
  }

  // The four option rows — Show, Search, Grid, Sort — each button writing through the
  // settings registry. ONE template: the full header draws it, and so does the
  // compact header's options sheet, so both are the same controls on the same path.
  _optionRows(status) {
    return html`
          <span class="sort">
            <span class="lbl">Show</span>
            <span class="seg">
              ${STATUS_FILTERS.map((f) => html`
                <button
                  class=${status === f.id ? 'active' : ''}
                  @mouseenter=${(e) => this._tip.enter(e, f.id === 'all'
                    ? `Show every window, whatever it is doing.\n\n${WORK_LEGEND}`
                    : `Show only the windows that are ${f.hint}.\n\n${WORK_LEGEND}`)}
                  @mouseleave=${() => this._tip.leave()}
                  @click=${() => { this._tip.leave(); this._setStatusFilter(f.id); }}
                >${f.label}</button>
              `)}
            </span>
          </span>
          <span class="sort">
            <span class="lbl">Search</span>
            <span class="seg">
              <button
                class=${!this._searchBuffers ? 'active' : ''}
                title="Filter by session and window name only"
                @click=${() => this._setSearchBuffers(false)}
              >
                Names
              </button>
              <button
                class=${this._searchBuffers ? 'active' : ''}
                title="Also match text in each window's captured output (like tmux find)"
                @click=${() => this._setSearchBuffers(true)}
              >
                Names + output
              </button>
            </span>
          </span>
          <span class="sort">
            <span class="lbl">Grid</span>
            <span class="seg">
              ${GRID_SIZES.map((n) => html`
                <button
                  class=${this.density === n ? 'active' : ''}
                  title=${n === 3
                    ? 'Show 9 windows per screen, or 6 (3×2 or 2×3) when Exposé has half the screen (remembered)'
                    : `Show ${n * n} windows per screen (remembered)`}
                  @click=${() => this.setDensity(n)}
                >${gridLabel(n)}</button>
              `)}
            </span>
          </span>
          <span class="sort">
            <span class="lbl">Sort</span>
            <span class="seg">
              <button class=${this._sort === 'session' ? 'active' : ''} @click=${() => this._setSort('session')}>
                Session / window
              </button>
              <button class=${this._sort === 'recent' ? 'active' : ''} @click=${() => this._setSort('recent')}>
                Last accessed
              </button>
            </span>
          </span>
    `;
  }

  // A native host draws Exposé's settings (hostSettings has 'expose').
  get _hosted() {
    return Array.isArray(this.hostSettings) && this.hostSettings.includes('expose');
  }

  // The compact header (expose-compact.js): in the panel region, in a small box, on a
  // finger, or while a host draws the settings.
  get _compact() {
    return exposeCompact({
      region: this.region, hosted: this._hosted, coarse: this._coarse,
      width: this._box?.w, height: this._box?.h,
    });
  }

  // The head row (expose-compact.js exposeHeadRow, item 249): a short box's compact header
  // carries the session name of the page shown, and the filter field takes half the room.
  // Exposé's own sections only (the Work Queue's header is its chips).
  get _headRow() {
    return this.mode !== 'queue' && exposeHeadRow({ compact: this._compact, width: this._box?.w, height: this._box?.h });
  }

  // The heading lifted off the page shown (TileGridView.pageHead), with its facts; drawn
  // again when it changes (a page turn, a filter, a re-grid).
  _syncPageHead() {
    const head = this._headRow ? this._view?.pageHead?.() || null : null;
    const f = head ? this._secByKey.get(head.section) : null;
    const next = f ? { key: head.section, title: f.title, count: f.count, session: f.session || '', captures: !!f.captures, cont: !!head.cont, page: this._view.page } : null;
    const was = this._pageHead;
    if (JSON.stringify(was || null) === JSON.stringify(next)) return;
    this._pageHead = next;
  }

  // The option names not at their defaults (the options button's dot).
  _nonDefault() {
    return exposeNonDefault({
      statusFilter: normalizeStatusFilter(this._statusFilter),
      searchBuffers: this._searchBuffers === true,
      grid: normalizeGrid(this.density),
      sort: this._sort === 'recent' ? 'recent' : 'session',
    });
  }

  // The compact header: ONE row — the filter as a real text field (so a phone's
  // keyboard types into it; with a host, a tap reports inputTarget 'field' and the
  // host hands over the system keyboard), the count as a small suffix, and the options
  // button. No title, no key hints (the keys still work), no option rows.
  _compactHead({ n, hiding, shown }) {
    const count = hiding ? `${shown} of ${n}` : `${n}`;
    const changed = this._nonDefault();
    const names = { statusFilter: 'Show', searchBuffers: 'Search', grid: 'Grid', sort: 'Sort' };
    const tip = `Exposé options: Show, Search, Grid, Sort${changed.length
      ? `\n\nChanged: ${changed.map((k) => names[k]).join(', ')}` : ''}`;
    const field = this.hostFilter
      ? html`<span class="filter-ask ${this._query ? '' : 'empty'}" part="expose-filter" role="button"
            aria-label="Filter windows" @click=${() => this._askHostFilter()}>${this._query || 'Filter windows'}</span>`
      : html`<input class="filter-field" part="expose-filter" type="search" placeholder="Filter windows" data-ttg-lift="own"
            autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
            enterkeyhint="go" aria-label="Filter windows"
            .value=${this._query} @input=${(e) => this._setSearch(wordsOf(e.target.value))} />`;
    // The head row (item 249): the page's session name beside the field, the two sharing
    // the room the field had (.head.headrow: each about half).
    const ph = this._headRow ? this._pageHead : null;
    const pageHead = ph
      ? html`<span class="page-head qhead ${ph.session ? 'session' : ''} ${ph.captures ? 'captures' : ''} ${ph.cont ? 'tg-cont' : ''}"
            part="expose-page-head" data-session-name=${ph.session} data-section=${ph.key} data-page=${ph.page}
            ><span class="qname">${ph.title}</span><b class="qn">${ph.count}</b></span>`
      : '';
    return html`
          ${field}
          ${pageHead}
          <span class="count" aria-label=${`${count} views`}>${count}</span>
          <button class="opts" id="expose-options" part="expose-options" type="button"
            aria-label="Exposé options" aria-haspopup="dialog" aria-expanded=${this._sheet ? 'true' : 'false'}
            ?data-changed=${changed.length > 0}
            @mouseenter=${(e) => this._tip.enter(e, tip)}
            @mouseleave=${() => this._tip.leave()}
            @click=${(e) => this._onOptions(e)}
          >${SLIDERS}${changed.length ? html`<span class="dot" part="expose-options-badge"></span>` : ''}</button>
          ${this.region ? '' : html`<button class="ex-close" part="expose-close" type="button" aria-label="Close Exposé"
            @click=${(e) => { e.stopPropagation(); this._tip.leave(); this.closeOverlay(); }}>×</button>`}
    `;
  }

  // The options sheet: the full header's option rows, over the tiles inside Exposé's
  // own box. Changes apply live behind it; × , a press outside or Escape closes it.
  _optionsSheet(status) {
    const changed = this._nonDefault();
    return html`
        <div class="sheet" part="expose-options-sheet" role="dialog" aria-label="Exposé options"
          @click=${(e) => e.stopPropagation()}>
          <div class="sheet-head">
            <span class="sheet-title">Exposé options</span>
            <button class="reset" type="button" ?disabled=${!changed.length}
              @click=${() => this._resetOptions()}>Reset</button>
            <button class="close" type="button" aria-label="Close options" @click=${() => this._closeSheet()}>×</button>
          </div>
          ${this._optionRows(status)}
        </div>
    `;
  }

  // The options button: with a host that draws the group, ask it to open its own
  // settings there (host-bridge.js answers the event by posting openSettings); without
  // one, or when nobody answers, the sheet.
  _onOptions(e) {
    e?.stopPropagation?.();
    this._tip.leave();
    if (this._sheet) { this._closeSheet(); return; }
    if (this._hosted && this._askHostSettings()) return;
    this._sheet = true;
  }

  _askHostSettings() {
    try {
      const ev = new CustomEvent('tmuxtogo-open-settings', { detail: { group: 'expose' }, cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    } catch (err) { return false; }
  }

  _closeSheet() {
    if (!this._sheet) return;
    this._sheet = false;
    this._tip.leave();
  }

  // Every option back to its default (EXPOSE_DEFAULTS), each through its own setter.
  _resetOptions() {
    for (const k of this._nonDefault()) {
      if (k === 'statusFilter') this._setStatusFilter(EXPOSE_DEFAULTS.statusFilter);
      else if (k === 'searchBuffers') this._setSearchBuffers(EXPOSE_DEFAULTS.searchBuffers);
      else if (k === 'grid') this.setDensity(DEFAULT_GRID);
      else if (k === 'sort') this._setSort(EXPOSE_DEFAULTS.sort);
    }
  }

  // The click of a press that closed the sheet: spent (it does not pick a tile).
  _onSwallow(e) {
    if (!this._swallowClick) return;
    this._swallowClick = false;
    e.stopPropagation();
    e.preventDefault();
  }

  // Under the header, whatever its height.
  _placeSheet() {
    const sheet = this.renderRoot?.querySelector?.('.sheet');
    const head = this.renderRoot?.querySelector?.('.head');
    if (!sheet || !head) return;
    sheet.style.top = `${head.offsetTop + head.offsetHeight + 4}px`;
    sheet.style.maxHeight = `calc(100% - ${head.offsetTop + head.offsetHeight + 14}px)`;
  }

  firstUpdated() {
    const backdrop = this.renderRoot?.querySelector?.('.backdrop');
    backdrop?.addEventListener('click', (e) => this._onSwallow(e), true);
    if (typeof ResizeObserver !== 'function' || !backdrop) return;
    // The backdrop's box decides the header (expose-compact.js); the tile grid watches
    // its own container.
    this._ro = new ResizeObserver(() => {
      const r = backdrop.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const w = Math.round(r.width), h = Math.round(r.height);
        if (w !== this._box.w || h !== this._box.h) this._box = { w, h };
      }
      if (this._sheet) this._placeSheet();
    });
    this._ro.observe(backdrop);
  }

  // How much of the backdrop's bottom the software keyboard covers (visualViewport
  // shorter than the layout viewport by a keyboard's worth, keyboard-follow.js
  // keyboardUp). The backdrop pads its bottom by it so the tiles stay above the keyboard.
  _measureKbd() {
    const vv = globalThis.visualViewport;
    const backdrop = this.renderRoot?.querySelector?.('.backdrop');
    let covered = 0, extra = 0;
    if (this.open && vv && backdrop && !(vv.scale > 1.01)
        && keyboardUp(globalThis.innerHeight || 0, vv.height)) {
      const r = backdrop.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(backdrop).paddingBottom) || 0;
      const c = keyboardCover({
        boxBottom: r.bottom, boxHeight: r.height, kbdTop: vv.offsetTop + vv.height,
        padBottom: pad - this._kbdPad,
      });
      covered = Math.round(c.covered);
      extra = Math.round(c.extra);
    }
    if (covered === this._kbd && extra === this._kbdPad) return;
    this._kbd = covered;
    this._kbdPad = extra;
    backdrop?.style.setProperty('--ttg-ex-kbd', `${extra}px`);
    // The keyboard-up shape (fewer rows) and the padded box: lay the pages out again.
    requestAnimationFrame(() => { this._view?.layout(); for (const rec of this._tiles) this._rescale(rec); });
  }

  _filterField() {
    return this.renderRoot?.querySelector?.('.filter-field') || null;
  }

  // ---- open / close lifecycle -------------------------------------------------

  // `mode`: 'queue' opens the Work Queue, 'windows' Exposé; left out, an open overlay
  // stays as it is and a closed one opens as Exposé. Asking an open one for the other
  // mode switches it in place.
  openOverlay(mode) {
    const m = mode === 'queue' ? 'queue' : mode === 'windows' ? 'windows' : null;
    if (this.open) { if (m) this.setMode(m); return; }
    this.mode = m || 'windows';
    this.open = true;
    // Exposé is its own full-screen browser; a hover preview left over from the
    // toolbar/sidebar underneath it would keep a region hostage behind the overlay.
    this.manager?.hover?.cancel();
    // Start the cursor on the focused region's current window's OWN-session tile.
    // (Access recency is owned by SplitManager — the focused window was already
    // recorded when focused — so opening Exposé doesn't itself write recency.)
    this._cursorKey = this._focusedPlacementKey();
    this.cache?.addEventListener('update', this._onCacheUpdate);
    window.addEventListener('keydown', this._onKey, true);
    window.addEventListener('pointerdown', this._onPointer, true);
    this._keys = false;
    // Clear of a camera housing, now and on every resize or profile while open.
    this._placeClear();
    this._onClear ??= () => this._placeClear();
    window.addEventListener('resize', this._onClear);
    window.addEventListener('tmuxtogo-full-layout', this._onClear);
    this._onKbd ??= () => this._measureKbd();
    globalThis.visualViewport?.addEventListener?.('resize', this._onKbd);
    this._measureKbd();
    // The full-screen box is the viewport: known before the first measurement, so a
    // small window opens on the compact header at once.
    if (!this.region) {
      const w = Math.round(window.innerWidth || 0), h = Math.round(window.innerHeight || 0);
      if (w > 0 && h > 0) this._box = { w, h };
    }
    this._announce();
    // A fresh capture of every window once: the tiles are the windows the reply lists.
    this.cache?.request('all', true);
    this.updateComplete.then(() => { this._rebuild(); this._startFeed(); });
  }

  // While open, the tiles on screen stay live by the capture-refresh.js rule (in view,
  // printed since, or busy) instead of asking for every window every 1.5 s; a window made
  // or closed (the activity clock's membership) asks for all of them once, so the tile set
  // follows tmux's own change events. Scrolling or turning a page asks for what came into
  // view. (The power pass, 2026-12-26.)
  _startFeed() {
    if (!this.open) return;
    this._feed ||= new CaptureFeed({
      cache: this.cache,
      clock: this.manager?.activityClock,
      visible: () => this._feedIds(),
      onMembership: () => this.cache?.request('all', true),
    });
    this._feed.reset();
    this._feed.start();
    this._onFeedScroll ??= () => {
      if (this._feedScrollT) return;
      this._feedScrollT = setTimeout(() => { this._feedScrollT = null; this._feed?.poke(); }, 150);
    };
    // The list scrolls inside the shadow root or the element itself: hear both.
    this.renderRoot?.addEventListener?.('scroll', this._onFeedScroll, true);
    this.addEventListener('scroll', this._onFeedScroll, true);
  }

  _stopFeed() {
    this._feed?.stop();
    this.renderRoot?.removeEventListener?.('scroll', this._onFeedScroll, true);
    this.removeEventListener('scroll', this._onFeedScroll, true);
    clearTimeout(this._feedScrollT); this._feedScrollT = null;
  }

  // The window ids of the tiles on screen now.
  _feedIds() {
    if (!this.open || this.mode === 'queue') return [];
    const ids = [];
    for (const el of this.renderRoot?.querySelectorAll?.('.tile[data-window]') || []) {
      const id = el.dataset.window;
      if (id && id.startsWith('@') && onScreen(el)) ids.push(id);
    }
    return ids;
  }

  setMode(mode) {
    const m = mode === 'queue' ? 'queue' : 'windows';
    if (!this.open || this.mode === m) return;
    this.mode = m;
    this._sheet = false;
    this._announce();
    this.updateComplete.then(() => this._rebuild());
  }

  /** Open the Work Queue (also from Exposé), or close it when it is the one open. */
  toggleQueue() {
    if (this.open && this.mode === 'queue') this.closeOverlay();
    else this.openOverlay('queue');
  }

  get queueOpen() { return this.open && this.mode === 'queue'; }
  get exposeOpen() { return this.open && this.mode !== 'queue'; }

  closeOverlay() {
    if (!this.open) return;
    if (this._view?.pressing) { this._view.cancelPress(); this._endScrubPreview(); }
    this.open = false;
    this.cache?.removeEventListener('update', this._onCacheUpdate);
    window.removeEventListener('keydown', this._onKey, true);
    window.removeEventListener('pointerdown', this._onPointer, true);
    globalThis.visualViewport?.removeEventListener?.('resize', this._onKbd);
    this._kbd = 0;
    this._kbdPad = 0;
    this.renderRoot?.querySelector?.('.backdrop')?.style.removeProperty('--ttg-ex-kbd');
    if (this._onClear) {
      window.removeEventListener('resize', this._onClear);
      window.removeEventListener('tmuxtogo-full-layout', this._onClear);
    }
    this._announce();
    this._stopFeed();
    this._disposeTiles();
    this._sheet = false;
  }

  // Over the whole screen: the box clear of the host's blocked rectangles (a camera
  // housing) and insets, as the profile gives them (host-bridge.js sets hostProfile),
  // by the full-screen panels' rule (full-panels.js fullBox: cut back from the nearer of
  // top and bottom). Padding beyond it (--ttg-ex-clear-*); none in a panel region (the
  // region is the host's own clear rectangle) or without a host.
  _placeClear() {
    const st = this.style;
    const p = this.hostProfile;
    // …and of the host's status corner (cornerCover), which only the toolbar row runs under.
    const blocked = [...(Array.isArray(p?.blocked) ? p.blocked : []), ...(p?.cornerCover ? [p.cornerCover] : [])];
    // …and of full screen's cut-outs (panelClear), which the terminal runs under.
    const clear = Array.isArray(p?.panelClear) ? p.panelClear : [];
    const root = document.documentElement;
    const W = root?.clientWidth || 0, H = root?.clientHeight || 0;
    if (this.region || !p || !W || !H) {
      for (const s of ['top', 'right', 'bottom', 'left']) st.removeProperty(`--ttg-ex-clear-${s}`);
      return;
    }
    const b = fullBox({ width: W, height: H, insets: p.insets || {}, blocked, clear });
    // Cut back under a housing: the header's × reaches EX_CLOSE_SLOP px above its drawn
    // box (its 44 px target), so the row starts that much lower again — no part of a
    // control, drawn or tappable, under the housing.
    const insTop = Math.max(0, Number(p.insets?.top) || 0);
    const top = b.y > insTop ? b.y + EX_CLOSE_SLOP : b.y;
    st.setProperty('--ttg-ex-clear-top', `${top}px`);
    st.setProperty('--ttg-ex-clear-left', `${b.x}px`);
    st.setProperty('--ttg-ex-clear-right', `${Math.max(0, W - b.x - b.width)}px`);
    st.setProperty('--ttg-ex-clear-bottom', `${Math.max(0, H - b.y - b.height)}px`);
  }

  // Tell the panel region (panel-host.js) that Exposé opened or closed.
  _announce() {
    this._hostFilterChanged();
    try {
      window.dispatchEvent(new CustomEvent('tmuxtogo-expose-open', { detail: { open: this.open, mode: this.mode } }));
    } catch (e) { /* no window */ }
  }

  updated(changed) {
    if (changed.has('region') && this.open) this._placeClear();
    // The overlay's box (or the keyboard over it) decides the page's shape.
    // _ensureGrid: the box decides the head row, so the grid's liftHead follows it.
    if ((changed.has('_box') || changed.has('_kbd')) && this.open) this._ensureGrid()?.layout();
    // Into or out of the region: every tile's frame changed size.
    // So did a host taking the settings over or giving them back (the header's height).
    // And the layout (3×3 adapting to a half box, or back).
    if (((changed.has('region') && changed.get('region') !== undefined)
        || (changed.has('layout') && changed.get('layout') !== undefined)
        || (changed.has('hostSettings') && changed.get('hostSettings') !== undefined)) && this.open) {
      requestAnimationFrame(() => { for (const rec of this._tiles) this._rescale(rec); });
    }
    // The sheet sits under the header, and goes with the compact header.
    const compact = this._compact;
    // The page's sheet goes with the compact header, and when a host takes the group
    // over (its own settings replace it; a press after that asks the host first).
    if (this._sheet && (!compact || (changed.has('hostSettings') && this._hosted))) this._sheet = false;
    if (compact !== this._wasCompact && this.open) {
      requestAnimationFrame(() => { for (const rec of this._tiles) this._rescale(rec); });
    }
    this._wasCompact = compact;
    // The compact header goes with the compact tiles (the Pinned tiles' look).
    if (compact !== this.hasAttribute('compact-tiles')) {
      this.toggleAttribute('compact-tiles', compact);
      if (this.open) requestAnimationFrame(() => { for (const rec of this._tiles) this._rescale(rec); });
    }
    if (this._sheet) this._placeSheet();
  }

  // The page's columns × rows: the tile grid's as drawn; before it is drawn, the
  // stored size in Exposé's measured box (the backdrop: the viewport, or the panel
  // region) against the window (expose-density.js).
  _shape() {
    const g = this._view?.grid;
    if (g && g.cols > 0 && g.rows > 0) return { cols: g.cols, rows: g.rows };
    return gridShape(normalizeGrid(this.density), {
      width: this._box?.w || 0, height: this._box?.h || 0, covered: this._kbd || 0,
      viewWidth: Math.round(globalThis.innerWidth || 0), viewHeight: Math.round(globalThis.innerHeight || 0),
    });
  }

  willUpdate() {
    const { cols, rows } = this._shape();
    const layout = `${cols}x${rows}`;
    if (this.layout !== layout) this.layout = layout;
  }

  // Open / close. The chord and the trackpad only ever do this — the grid size is a
  // setting in the header (setDensity), not a step on the way to closing.
  toggle() {
    if (this.open) this.closeOverlay();
    else this.openOverlay();
  }

  // Change how many tiles fill the screen without a teardown. The tile DOM is
  // imperative (not Lit-managed), so it survives the attribute flip; we only need
  // to re-letterbox each live xterm to its resized frame and keep the cursor in view.
  // Through the settings registry (settings/expose.js), the one writer a host's
  // setSetting uses too; the store subscription above applies it and rebuilds.
  setDensity(density) {
    density = normalizeGrid(density);
    if (this.density === density) return;
    settings.set('expose.grid', density);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.closeOverlay();
    this._tip.dispose();
  }

  connectedCallback() {
    super.connectedCallback();
    // Back in the page after a move: watch the box again (firstUpdated set it up once).
    if (this._ro) {
      const backdrop = this.renderRoot?.querySelector?.('.backdrop');
      if (backdrop) this._ro.observe(backdrop);
    }
  }

  // ---- tile building ----------------------------------------------------------

  // Cached entries in sort order, narrowed by the work-status filter and then by the
  // active type-ahead filter. The haystack is "session index: name" so you can filter
  // by any of them (e.g. "claude" or "services 3"). No filter → every entry.
  //
  // Status first, deliberately: the two narrowings compose (type "claude" while
  // showing only amber and you get the agents that are waiting on you), and the status
  // pass is a map lookup per entry against a set that usually shrinks the list by an
  // order of magnitude, so the expensive buffer search runs over far fewer captures.
  _visibleEntries() {
    const all = this._statusEntries();
    const terms = this._searchWords.filter((w) => w !== '');
    if (!terms.length) return all;
    const withBuffers = this._searchBuffers;
    const hits = all.filter((e) => {
      let hay = `${e.sessionName} ${e.index}: ${e.name}`;
      // Opt-in: also fold in the captured pane content so a syllable can match
      // anything visible in the window (memoized per capture to keep per-keystroke
      // re-filtering cheap).
      if (withBuffers) hay += ' ' + entrySearchText(e);
      return matchesWords(hay, terms);
    });
    return this._sectioned() ? this._sectionsOf(hits).flatMap((s) => s.entries) : hits;
  }

  // Exposé sorted by session/name draws each session in its own titled section, and a
  // capture or mark right after the window it came from (expose-sections.js). The Work
  // Queue has its own groups; sorted by last access there are none.
  _sectioned() {
    return this.mode !== 'queue' && this._sort !== 'recent';
  }

  // The sections of a list of tiles (windows in session order plus view items). The
  // cache's whole window list places an item whose window a filter hides.
  _sectionsOf(entries) {
    const known = this.cache ? this.cache.all('session') : [];
    return sessionSections(entries.filter((e) => !isItemEntry(e)), entries.filter(isItemEntry), known);
  }

  // Every cached placement in sort order, narrowed by the work-status filter alone.
  // Split out from _visibleEntries so the header can say "8 of 40" against the count
  // the filter left standing rather than against the whole server — "3 of 40" when the
  // status filter is doing most of the hiding reads as a broken type-ahead.
  //
  // The other view items (readers, marks) have no work status — they are copies,
  // not running programs — so they are tiles only while the filter shows everything.
  // Sorted by session each follows the window it came from (_sectioned); by last access
  // they take their place among the windows on the one recency scale.
  _statusEntries() {
    const all = this.cache ? this.cache.all(this._sort) : [];
    if (this.mode === 'queue') return queueEntries(all, this._working, this._queueShown);
    if (this._statusFilter !== 'all') {
      return all.filter((e) => matchesStatus(this._working.get(e.windowId) || '', this._statusFilter));
    }
    const items = this._items();
    if (this._sectioned()) return sectionEntries(all, items, all);
    if (!items.length) return all;
    const seq = (e) => this.cache?.accessed?.get(e.windowId) || 0;
    const rest = [...items].sort((a, b) => b.recency - a.recency);
    const out = [];
    for (const w of all) {
      while (rest.length && rest[0].recency > seq(w)) out.push(rest.shift());
      out.push(w);
    }
    return [...out, ...rest];
  }

  // The tiles in the order this overlay lists them, for the host's arrows and the two-finger
  // swipe (worklist item 191, swipe-order.js): `queue` the Work Queue's groups in order, else
  // Exposé's sort as it is (by session in its sections, or by last access), narrowed by the
  // work-status filter as the grid is. The type-ahead filter is a search, not an order: left out.
  // Works whether the overlay is open or not.
  stepEntries(queue = false) {
    const all = this.cache ? this.cache.all(this._sort) : [];
    if (queue) return queueEntries(all, this._working, this._queueShown);
    if (this._statusFilter !== 'all') {
      return all.filter((e) => matchesStatus(this._working.get(e.windowId) || '', this._statusFilter));
    }
    return this._sort !== 'recent' ? sectionEntries(all, this._items(), all) : all;
  }

  // The tiles for view items that are not windows: { item, windowId: item id,
  // sessionName: '', index: glyph, name, cols, rows, lines, recency }.
  _items() {
    return this.manager?.exposeItems?.() || [];
  }

  // The placement key of the focused pane's current window IN its own session —
  // used to mark the "current" tile and seed the cursor. Matches the key the
  // capture cache / tiles use, so the right one of a linked window's tiles lights up.
  _focusedPlacementKey() {
    // A focused reader shows a capture or a mark: its tile is the current one.
    const shown = this.manager?.focusedItem?.();
    if (shown && kindOfId(shown.id) !== KIND.WINDOW) return placementKey('', shown.id);
    if (shown) return placementKey(shown.session || '', shown.id);
    const u = this.manager?.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id) return null;
    const sess = this.manager?.logicalSession
      ? this.manager.logicalSession(u)
      : (u.layout?.sessionBase || u.layout?.sessionName || '');
    return placementKey(sess, id);
  }

  // The terminal in front changed from outside the panel (swipe arrows, a chord): its tile
  // (in Exposé and in the Work Queue alike) is brought into view (item 218).
  revealCurrent() {
    if (!this.open) return;
    const key = this._focusedPlacementKey();
    if (key) this._view?.reveal(key);
  }

  // The tile records in the grid's order.
  get _tiles() { return [...this._recs.values()]; }

  _disposeRec(rec) {
    if (rec?.term) {
      try { rec.term.dispose(); } catch (e) {}
    }
  }

  _disposeTiles() {
    for (const rec of this._recs.values()) this._disposeRec(rec);
    this._recs.clear();
    this._view?.destroy();
    this._view = null;
    this._gridSections = [];
    this._secByKey = new Map();
  }

  // ---- the tile grid (tile-grid-view.js) ----------------------------------------
  //
  // Every tile is a cell of one TileGridView on .tgrid: fixed pages along the box's long
  // side with the dots beside them, the session's (or the Work Queue group's) header
  // repeated on every page it reaches, the hold-and-slide scrub, the mouse's hover
  // preview in the panel region (Q4), tap to select, the edge page step, the flick, the
  // wheel and the keyboard cursor. The view owns the cells; each holds its .tile (built
  // and painted here, as before). The shown page and the cursor are page-local, as a
  // scroll position is (DESIGN § 1, item 233 Q5).

  _gridSettings() {
    return surfaceSettings(this.mode === 'queue' ? 'workQueue' : 'expose', {
      grid: normalizeGrid(this.density),
      // The keys come through _handleKey (the type-ahead, the filter field, the region's
      // tap-to-take-keys rule), which forwards the navigation keys to navKey.
      keyTarget: 'adapter',
      // Beside down-going pages the band costs each tile its width: kept narrow there.
      dotsBandY: 22,
      // A short box: the heading opening a page goes up into the head row (item 249).
      liftHead: this._headRow,
    });
  }

  // The view on .tgrid, made (or remade, after Lit replaced the node) as needed.
  _ensureGrid() {
    const host = this.renderRoot?.querySelector?.('.tgrid') || null;
    if (this._view && this._view.host !== host) { this._view.destroy(); this._view = null; }
    if (!host) return null;
    if (this._view) { Object.assign(this._view.settings, this._gridSettings()); return this._view; }
    this._view = new TileGridView(host, this._gridSettings(), this._gridAdapter());
    return this._view;
  }

  _gridAdapter() {
    return {
      sections: () => this._gridSections,
      render: (item, cell) => this._renderCell(item, cell),
      renderHeader: (sec, el) => this._renderHead(sec, el),
      removed: (id) => { this._disposeRec(this._recs.get(id)); this._recs.delete(id); },
      preview: {
        enter: (id, how = {}) => this._scrubLook(id, how),
        // A press asks for the tile's window capture; nothing shows before the hold (277).
        prime: (id) => { const rec = this._recByKey(id); if (rec && !rec.entry?.item) this.manager?.hover?.prime?.(rec.windowId); },
        // With the preview's leave grace, as a mouse gets; a view item's preview ends.
        leave: () => { if (this._scrubItem) this._endScrubPreview(); else this.manager?.hover?.leave?.(); },
        cancel: () => this._endScrubPreview(),
      },
      select: (id) => { const rec = this._recs.get(id); if (rec) this._selectWindow(rec.windowId, rec.session); },
      placement: () => (this.region ? 'region' : 'full'),
      // The press that closed the options sheet is spent on that.
      ignorePress: () => !!this._swallowClick,
      onCursor: (id) => { this._cursorKey = id || null; this._paintCursor(); },
      // The shape is read from the whole overlay (the backdrop: the viewport, or the panel
      // region) against the window, as before (expose-density.js gridShape).
      box: () => ({
        shapeBox: {
          width: this._box?.w || 0, height: this._box?.h || 0, covered: this._kbd || 0,
          viewWidth: Math.round(globalThis.innerWidth || 0), viewHeight: Math.round(globalThis.innerHeight || 0),
        },
      }),
      onPage: () => { this._syncPageHead(); this._feed?.poke(); },
      laidOut: () => {
        this._syncPageHead();
        for (const rec of this._recs.values()) this._rescale(rec);
        this._paintCursor();
        const { cols, rows } = this._shape();
        if (this.layout !== `${cols}x${rows}`) this.requestUpdate();
      },
    };
  }

  // The grid's sections from the visible entries: Exposé by session (a session per
  // section, captures after their window, expose-sections.js), the Work Queue's status
  // groups (work-queue.js), or one untitled list (sorted by last access). ONE builder:
  // the grid draws every header band.
  _sectionsFor(entries) {
    let at = 0;
    const item = (e) => {
      const i = at++;
      return { id: placementKey(e.sessionName, e.windowId), entry: e, at: i, live: i < N_MAX_TILES };
    };
    const secs = [];
    const facts = new Map();
    const add = (key, title, f, list) => {
      const items = list.map(item);
      for (const it of items) it.section = key;
      secs.push({ key, title, items });
      facts.set(key, { ...f, title, count: list.length });
    };
    if (this.mode === 'queue') {
      for (const g of groupQueue(entries, this._working, {}).groups) add(`q:${g.id}`, g.label, { group: g.id }, g.entries);
    } else if (this._sectioned()) {
      for (const g of this._sectionsOf(entries)) {
        const captures = g.id === CAPTURES_SECTION.id;
        add(`s:${g.id}`, g.label, { session: captures ? '' : g.id, captures }, g.entries);
      }
    } else {
      return { sections: flatSections(entries.map(item)), facts };
    }
    return { sections: secs, facts };
  }

  // A header band: the group's dot (the Work Queue), the name and the count.
  _renderHead(sec, el) {
    const f = this._secByKey.get(sec.key) || { title: sec.title || '', count: 0 };
    el.classList.add('qhead');
    if (f.group) { el.classList.add(f.group); el.dataset.group = f.group; }
    else if (f.captures) el.classList.add('captures');
    else if (f.session) { el.classList.add('session'); el.dataset.sessionName = f.session; }
    el.innerHTML = `${f.group ? '<span class="qdot"></span>' : ''}<span class="qname"></span><b class="qn"></b>`;
    el.querySelector('.qname').textContent = f.title;
    el.querySelector('.qn').textContent = String(f.count);
  }

  // A cell: its placement's tile, built in it once (a live xterm for the first
  // N_MAX_TILES, a plain-text picture after them).
  _renderCell(item, cell) {
    let rec = this._recs.get(item.id);
    if (rec && (!!rec.term !== !!item.live || rec.tileEl.parentNode !== cell)) {
      this._disposeRec(rec);
      rec.tileEl.remove();
      rec = null;
    }
    if (!rec) {
      rec = this._buildTile(item.entry, item.live);
      this._recs.set(item.id, rec);
      cell.appendChild(rec.tileEl);
    } else if (rec.entry !== item.entry) {
      this._updateTileContent(rec, item.entry);
    }
    rec.tileEl.dataset.at = String(item.at);
    cell.dataset.section = item.section || '';
    rec.tileEl.classList.toggle('current', rec.key === this._currentKey);
    rec.tileEl.classList.toggle('elsewhere', !!this.manager?.inOtherView?.(item.entry.windowId));
  }

  // Lay the tiles out again (on open, a sort or filter change, a membership change),
  // keeping the tiles that stay. The cursor stays on the SAME placement it was on; else
  // the current window's tile, else the first.
  _rebuild() {
    if (!this.open) return;
    const entries = this._visibleEntries();
    const empty = entries.length ? '' : this._emptyText();
    // The grid comes back from hidden (no tiles before): lay it out once it is drawn.
    const shown = !!this._empty && !empty;
    this._empty = empty;
    this._currentKey = this._focusedPlacementKey();
    const { sections, facts } = this._sectionsFor(entries);
    this._gridSections = entries.length ? sections : [];
    this._secByKey = facts;
    this._renderedKeys = entries.map((e) => placementKey(e.sessionName, e.windowId));
    if (shown) { this.updateComplete.then(() => this._layoutGrid()); return; }
    this._layoutGrid();
  }

  _layoutGrid() {
    if (!this.open) return;
    const view = this._ensureGrid();
    if (!view) return;
    view.layout();
    const keys = this._renderedKeys;
    if (!keys.length) { this._laidKeys = ''; this._hostFilterChanged(); return; }
    // The same tiles (a rebuild for a store change, a refresh): the page stays where it is,
    // as a scroll position does — a reveal of the current window (item 218) is not undone.
    const sig = keys.join('\n');
    const same = sig === this._laidKeys && view.cursor && keys.includes(view.cursor);
    this._laidKeys = sig;
    if (same) { this._paintCursor(); return; }
    let key = this._cursorKey && keys.includes(this._cursorKey) ? this._cursorKey : null;
    if (!key && keys.includes(this._currentKey)) key = this._currentKey;
    view.setCursor(key || keys[0]);
  }

  // Why there are no tiles. Distinguish "nothing captured yet" from "something is
  // excluding everything" — and, when something is, say WHICH thing, because the status
  // filter is a control you can leave switched on and then forget while typing.
  _emptyText() {
    const typing = this._searchWords.some((w) => w !== '');
    const anyCached = this.cache && this.cache.placementCount > 0;
    if (this.mode === 'queue') {
      const reporting = this.cache ? this.cache.all(this._sort).some((e) => this._working.get(e.windowId)) : false;
      return !anyCached ? 'Capturing windows…'
        : typing ? `No queued windows match “${this._query}”`
        : reporting ? 'Every group with windows is hidden. Tap a chip to show it.'
        : 'No window is reporting a work status';
    }
    const status = normalizeStatusFilter(this._statusFilter);
    const label = (STATUS_FILTERS.find((f) => f.id === status) || {}).label;
    if (!anyCached) return 'Capturing windows…';
    if (typing && status !== 'all') return `No “${label}” windows match “${this._query}”`;
    if (typing) return `No windows match “${this._query}”`;
    if (status !== 'all') return `No windows are “${label}” right now`;
    return 'Capturing windows…';
  }

  // Called on every capture refresh. If the window set + order is unchanged,
  // repaint each tile's content IN PLACE — preserving the cursor, scroll
  // position, and xterm instances (no flicker, no lost navigation). Only a
  // membership/order change (window opened/closed) falls back to a full rebuild.
  _refresh() {
    if (!this.open) return;
    if (this.mode === 'queue') this.requestUpdate();   // the chips' counts follow the captures
    const entries = this._visibleEntries();
    const keys = entries.map((e) => placementKey(e.sessionName, e.windowId));
    const unchanged =
      keys.length === this._renderedKeys.length && keys.every((k, i) => k === this._renderedKeys[i]);
    if (!unchanged) {
      this._rebuild();
      return;
    }

    const currentKey = this._focusedPlacementKey();
    this._currentKey = currentKey;
    for (const entry of entries) {
      const rec = this._recs.get(placementKey(entry.sessionName, entry.windowId));
      if (!rec) continue;
      this._updateTileContent(rec, entry);
      rec.tileEl.classList.toggle('current', rec.key === currentKey);
      rec.tileEl.classList.toggle('elsewhere', !!this.manager?.inOtherView?.(entry.windowId));
    }
    // Cursor deliberately untouched — navigation state survives the refresh.
  }

  _buildTile(entry, live) {
    const key = placementKey(entry.sessionName, entry.windowId);
    const tile = document.createElement('div');
    tile.className = 'tile';
    tile.dataset.window = entry.windowId;
    tile.dataset.session = entry.sessionName;
    tile.dataset.key = key;
    // A thumbnail: a finger landing here is the tile's (preview-dismiss.js).
    tile.dataset.thumb = '';

    const frame = document.createElement('div');
    frame.className = 'tile-frame';
    tile.appendChild(frame);

    // Built here, before the first capture lands, so the corner never pops in late.
    const work = document.createElement('span');
    work.className = 'tile-work stoplight';
    work.setAttribute('role', 'img');
    // The shared hint rather than a native `title`: this is the same dot the strip
    // and the sidebar show, and it must not answer more slowly here. _paintWork
    // keeps `_tipText` current, and the handlers read it at hover time so a state
    // change while the hint is up doesn't leave stale words on screen.
    work.addEventListener('mouseenter', (e) => this._tip.enter(e, work._tipText || ''));
    work.addEventListener('mouseleave', () => this._tip.leave());
    frame.appendChild(work);
    // A copy has no work status of its own.
    if (entry.item) work.hidden = true;

    const rec = {
      windowId: entry.windowId,
      session: entry.sessionName,
      key,
      tileEl: tile,
      frame,
      screen: null,
      term: null,
      pre: null,
      work,
      cols: entry.cols,
      rows: entry.rows,
      labelLeft: null,
      entry,
      pwork: null,
      pidx: null,
      pname: null,
      // Which part of the grid this thumbnail shows (null = all of it), and the
      // hysteresis that decides when that may change. See content-bounds.js.
      crop: null,
      cropTracker: new CropTracker(),
    };

    if (live) {
      const screen = document.createElement('div');
      screen.className = 'tile-screen';
      frame.appendChild(screen);
      rec.screen = screen;
      rec.term = this._makeTerm(entry);
      rec.term.open(screen);
      writeTracked(rec, tileData(entry), () => this._recrop(rec), () => this._rebuildTerm(rec, entry));
      this._rescale(rec);
    } else {
      // Overflow: cheap plain-text preview (SGR stripped) — no renderer cost. Its
      // blank margins go too: nothing scales here, so a screenful of leading blank
      // rows would simply push the content out of a tile that clips at its edges.
      const pre = document.createElement('pre');
      pre.className = 'tile-pre';
      pre.textContent = trimBlankMargins(tileText(entry));
      frame.appendChild(pre);
      rec.pre = pre;
    }

    // A service's tile: its last picture, else the designed card (item 354).
    if (entry.item) paintServiceArt(frame, entry);

    const label = document.createElement('div');
    label.className = 'tile-label';
    const left = document.createElement('span');
    left.innerHTML = labelHtml(entry);
    rec.labelLeft = left;
    const right = document.createElement('span');
    right.className = 'sess';
    right.textContent = entry.item ? (entry.title || '') : entry.sessionName;
    if (entry.item) tile.classList.add('item');
    label.append(left, right);
    tile.appendChild(label);

    // The compact tiles' one-line label, the Pinned tiles' own (tile-label.js): the
    // stoplight, the index, the name per the "Labels" toggles. Hidden in the full view.
    const plabel = document.createElement('div');
    plabel.className = 'plabel';
    const pwork = document.createElement('span');
    pwork.className = 'pwork stoplight';
    pwork.setAttribute('role', 'img');
    pwork.addEventListener('mouseenter', (e) => this._tip.enter(e, pwork._tipText || ''));
    pwork.addEventListener('mouseleave', () => this._tip.leave());
    if (entry.item) pwork.hidden = true;
    const pidx = document.createElement('span');
    pidx.className = 'idx';
    const pname = document.createElement('span');
    pname.className = 'name';
    plabel.append(pwork, pidx, pname);
    tile.appendChild(plabel);
    Object.assign(rec, { pwork, pidx, pname });
    this._paintLabel(rec, entry);
    // A button, named in full ("3: name, session") whatever the label shows.
    tile.setAttribute('role', 'button');
    tile.setAttribute('aria-label', labelText(entry));

    // A tap, a click, a hold-and-slide, the edge step and the mouse's hover are the tile
    // grid's (tile-grid-view.js): a quick tap picks at the lift, a hold or a slide
    // previews the window under the finger, lifting picks nothing.
    tile.addEventListener('contextmenu', (e) => { if (this._view?.pressing) e.preventDefault(); });
    // Mouse and keyboard drive the SAME selector: entering a tile with the pointer
    // moves the cursor onto it, exactly as an arrow key would. mouseenter (not
    // mousemove) fires only when the pointer crosses INTO a tile, so a resting mouse
    // never fights the keyboard — arrow-navigating away from a hovered tile sticks.
    tile.addEventListener('mouseenter', () => this._cursorToTile(key));
    this._paintWork(rec);
    return rec;
  }

  // ---- working stoplight -------------------------------------------------------

  // Per-window @ttg_working, pushed from the SplitManager on every layout refresh —
  // the same map the recents dots and the preview tiles read, so one window's light
  // says the same thing on every surface. Arrives whether or not the overlay is
  // open; a closed overlay has no tiles to paint, and _buildTile paints from the
  // stored map on the way up, so opening it is never a beat behind.
  setWorking(map) {
    if (!map) return;
    let changed = map.size !== this._working.size;
    if (!changed) { for (const [k, v] of map) if (this._working.get(k) !== v) { changed = true; break; } }
    if (!changed) return;                       // this runs on the 500ms poll
    this._working = new Map(map);
    for (const rec of this._tiles) this._paintWork(rec);
    // Under a status filter the stoplight is not just paint — it is MEMBERSHIP. A
    // window that goes amber has to appear in the "Needs you" grid the moment it does,
    // which is the whole reason to sit in that view. _refresh rebuilds only when the
    // visible key list actually moved, so this costs nothing when it hasn't.
    if (this.open && (this._statusFilter !== 'all' || this.mode === 'queue')) {
      this._refresh();
      this.requestUpdate();   // the header's "N of M" counts filtered members too
    }
  }

  _paintWork(rec) {
    const dot = rec?.work;
    if (!dot) return;
    const v = this._working.get(rec.windowId) || '';
    paintWorkClass(dot, v);
    dot._tipText = workTip(v);
    dot.setAttribute('aria-label', workLabel(v));
    if (rec.pwork) {
      paintWorkClass(rec.pwork, v);
      rec.pwork._tipText = dot._tipText;
      rec.pwork.setAttribute('aria-label', workLabel(v));
    }
  }

  // The compact label: the index, then the name as the Pinned tiles label it
  // (windowLabel: session shown or not, name trimmed or not). A reader's or a mark's
  // tile: its glyph and its own title.
  _paintLabel(rec, entry) {
    if (!rec?.pname) return;
    rec.pidx.textContent = entry.index != null ? String(entry.index) : '';
    rec.pname.textContent = entry.item
      ? (entry.name || entry.title || '')
      : windowLabel({ name: entry.name, session: entry.sessionName }, this._labelPrefs);
  }

  // Repaint an existing tile with a fresh capture — no teardown.
  _updateTileContent(rec, entry) {
    // A terminal whose write queue is stuck (term-write.js) is rebuilt, even when the
    // capture itself is the screen already drawn.
    if (rec.term && writesStuck(rec)) {
      console.error('exposé tile terminal stopped applying writes; rebuilding', rec.key);
      this._rebuildTerm(rec, entry);
      return;
    }
    if (entry.item) paintServiceArt(rec.frame, entry);
    // The hash covers the screen and the labels: the same one is already drawn.
    if (entry.hash && rec.drawnHash === entry.hash) return;
    rec.drawnHash = entry.hash;
    if (rec.term) {
      if (entry.cols && entry.rows && (entry.cols !== rec.cols || entry.rows !== rec.rows)) {
        try {
          rec.term.resize(entry.cols, entry.rows);
        } catch (e) {}
        rec.cols = entry.cols;
        rec.rows = entry.rows;
      }
      rec.term.write('\x1b[H\x1b[2J');
      // The crop is measured from the WRITE CALLBACK: xterm parses off a queue, so
      // the buffer is only this capture's screen once the write has been applied.
      writeTracked(rec, tileData(entry), () => this._recrop(rec), () => this._rebuildTerm(rec, entry));
      this._rescale(rec);
    } else if (rec.pre) {
      rec.pre.textContent = trimBlankMargins(tileText(entry));
    }
    if (rec.labelLeft) rec.labelLeft.innerHTML = labelHtml(entry); // name/index may change
    rec.entry = entry;
    this._paintLabel(rec, entry);
    rec.tileEl?.setAttribute('aria-label', labelText(entry));
  }

  // Replace a tile's terminal with a fresh one holding this capture.
  _rebuildTerm(rec, entry) {
    if (!rec.screen || !rec.term) return;
    try { rec.term.dispose(); } catch (e) {}
    rec.screen.textContent = '';
    rec.pending = 0; rec.stall = 0; rec.crop = null; rec.cropTracker = new CropTracker();
    rec.cols = entry.cols; rec.rows = entry.rows;
    rec.term = this._makeTerm(entry);
    rec.term.open(rec.screen);
    rec.drawnHash = entry.hash;
    writeTracked(rec, tileData(entry), () => this._recrop(rec), () => {});
    this._rescale(rec);
  }

  // A read-only xterm sized to the capture's cols×rows. No WebGL addon: many
  // tiles would exhaust GL contexts.
  _makeTerm(entry) {
    return new Terminal({
      cols: entry.cols || 80,
      rows: entry.rows || 24,
      fontSize: 14,
      fontFamily: FALLBACK_STACK,
      theme: xtermTheme(loadTheme()),   // the terminal theme (term-theme.js)
      scrollback: 0,
      disableStdin: true,
      cursorStyle: 'bar',
      cursorInactiveStyle: 'none',
      allowProposedApi: true,
    });
  }

  // Re-measure where this window's ink is and let the tracker decide whether the
  // thumbnail's crop should move. Runs on every capture; most of them don't move it.
  _recrop(rec) {
    if (!rec.term) return;
    const gc = rec.term.cols;
    const gr = rec.term.rows;
    const box = rec.cropTracker.update(
      cropBox(terminalContentBox(rec.term), gc, gr), gc, gr,
    );
    const full = box.col === 0 && box.row === 0 && box.cols === gc && box.rows === gr;
    const next = full ? null : box;
    if (sameBox(rec.crop, next)) return;
    rec.crop = next;
    this._rescale(rec);
  }

  // CSS-scale a tile's terminal to fit its frame (letterboxed) once laid out —
  // the whole grid when there's no crop, otherwise the cropped rectangle blown up
  // to fill the frame in its place.
  _rescale(rec) {
    if (!rec.screen || !rec.frame) return;
    requestAnimationFrame(() => {
      const t = fitTransform({
        box: rec.crop,
        gridCols: rec.term ? rec.term.cols : rec.cols,
        gridRows: rec.term ? rec.term.rows : rec.rows,
        screenW: rec.screen.offsetWidth || 1,
        screenH: rec.screen.offsetHeight || 1,
        frameW: rec.frame.clientWidth,
        frameH: rec.frame.clientHeight,
      });
      rec.screen.style.transform = t.css;
    });
  }

  // The header's options go through the settings registry (settings/expose.js) —
  // the same writer a native host's setSetting uses — never into the store directly.
  // The store subscription in the constructor applies the new value and rebuilds
  // the grid (a reorder for Sort; a membership change for Show and Search).
  _setSort(mode) {
    if (this._sort === mode) return;
    settings.set('expose.sort', mode);
  }

  _setStatusFilter(id) {
    const next = normalizeStatusFilter(id);
    if (this._statusFilter === next) return;
    settings.set('expose.statusFilter', next);
  }

  _setSearchBuffers(on) {
    if (this._searchBuffers === on) return;
    settings.set('expose.searchBuffers', on);
  }

  // ---- interaction ------------------------------------------------------------

  _selectWindow(windowId, session = '') {
    // A reader's or a mark's tile: shown as the recents strip shows it. Reading a
    // copy moves nothing, so a read-only server allows it too.
    if (kindOfId(windowId) !== KIND.WINDOW) {
      const it = this._items().find((e) => e.windowId === windowId);
      if (it) this.manager?.pickItem?.(it.item);
      if (!this.region) this.closeOverlay();
      else { this._keys = false; this.regionPicked(); }   // the pick went to a view; so do the keys
      return;
    }
    // A read-only server refuses select-window (it moves the shared console), so
    // the tiles are a gallery, not a switcher. Explain rather than navigate to a
    // region that then fails to change. The tiles are greyed for this too — this
    // guard also covers the keyboard path (Enter on the cursor tile).
    if (this.manager?.readOnly) {
      this._endScrubPreview();   // the look a finger's press started ends with the refusal
      this.manager?.showNotice?.(READ_ONLY_NOTICE);
      return;
    }
    // Same navigation path as the toolbar recent-strip: jump to the region that
    // already shows it, or switch the focused region's session if the window lives
    // elsewhere, else select it here (optimistic paint happens in selectWindow). The
    // session comes from the clicked PLACEMENT, so a linked window's two tiles each
    // navigate to their own session's view.
    this.manager?.goToWindow(windowId, session);
    // In the panel region it stays, beside the window it just switched to, which now
    // has the keys (goToWindow focused it).
    if (!this.region) this.closeOverlay();
    else { this._keys = false; this.regionPicked(); }
  }

  // A tile was picked in the panel region (the half beside the terminals). The panel stays, but a
  // host that writes the view is told (view gate: `windowPicked`), because it may have a find in
  // progress over Exposé that a pick ends (the app decides; a no-op for any other host).
  regionPicked() {}

  // ---- the preview a finger or the mouse starts here -----------------------------
  //
  // The tile grid's preview entry (its adapter's preview.enter / leave / cancel): the
  // shared HoverPreview — a capture painted in the focused terminal, tmux never
  // switches — or, for a reader's or a mark's tile, the item preview the recents strip
  // uses.

  _recByKey(key) {
    return this._recs.get(key) || null;
  }

  // Preview the tile `key`'s window (or view item). `immediate`: a scrub's look in preview
  // mode (after the hold): no enter dwell (item 277).
  _scrubLook(key, { immediate = false } = {}) {
    const rec = this._recByKey(key);
    const m = this.manager;
    if (!rec || !m) return;
    const entry = rec.entry || {};
    if (entry.item) {
      m.previewItem?.(entry.item, { source: SOURCE.EXPOSE, immediate });
      this._scrubItem = entry.item;
    } else {
      if (this._scrubItem) { if (m.previewingItem?.(this._scrubItem)) m.endItemPreview?.(); this._scrubItem = null; }
      m.hover?.enter(rec.windowId, rec.session || '', null, SOURCE.EXPOSE, { immediate });
    }
  }

  // End a preview a finger here started — and no other surface's.
  _endScrubPreview() {
    const m = this.manager;
    if (!m) return;
    if (this._scrubItem) {
      if (m.previewingItem?.(this._scrubItem)) m.endItemPreview?.();
      this._scrubItem = null;
    }
    if (m.hover && m.hover.source === SOURCE.EXPOSE && m.hover.windowId) m.hover.cancel();
  }

  // The cursor's placement key ('' none) and its index in the grid's order (-1 none).
  get _cursorId() {
    const id = this._view?.cursor || '';
    return id && this._recs.has(id) ? id : '';
  }

  get _cursorIndex() {
    const id = this._cursorId;
    return id ? this._renderedKeys.indexOf(id) : -1;
  }

  // The cursor's tile record, or the first tile's (Enter in the field, the host's accept).
  _cursorOrFirst() {
    return this._recs.get(this._cursorId) || this._recs.get(this._renderedKeys[0]) || null;
  }

  // The cursor drawn on its tile (the grid moved its page already).
  _paintCursor() {
    const id = this._cursorId;
    for (const rec of this._recs.values()) rec.tileEl.classList.toggle('cursor', rec.key === id);
    this._hostFilterChanged();
  }

  _handleKey(e) {
    if (!this.open) return;
    const mods = e.ctrlKey || e.metaKey || e.altKey;
    // In the panel region the terminals keep the keys until Exposé is tapped — except the
    // tile grid's own keys (arrows, PageUp/PageDown, Home/End, Enter) while no field or
    // terminal holds the focus, as every tile grid in a region takes them (Pinned, Last
    // used: tile-grid-view.js keyTarget 'window').
    if (this.region && !this._keys) {
      const t = e.composedPath?.()[0] || e.target;
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable);
      if (typing || mods || !(NAV_KEYS.has(e.key) || e.key === 'Enter')) return;
    }
    // The options sheet closes on Escape before anything else does.
    if (this._sheet && e.key === 'Escape') {
      this._closeSheet();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // The compact header's filter field types for itself; from it only Escape (clear, then hand
    // the keys back), Enter and the up/down moves are Exposé's.
    const field = this._filterField();
    if (field && e.composedPath?.()[0] === field) {
      // In a native host's web view (html[data-ttg-hosted]) the field's keys come from
      // the host's keyboard, and leaving the field is how the host learns the user is
      // done (inputTarget back to 'terminal'): Escape clears the filter AND leaves it,
      // Enter leaves it even with no tile to pick.
      const hosted = document.documentElement.hasAttribute('data-ttg-hosted');
      const leave = () => { field.blur(); if (this.region) { this._keys = false; this.manager?.focusedView?.focus?.(); } };
      if (e.key === 'Escape') {
        const filtered = this._searchWords.some((w) => w !== '');
        if (filtered) this._setSearch([]);
        if (filtered && hosted) leave();
        else if (!filtered) { field.blur(); if (this.region) { this._keys = false; this.manager?.focusedView?.focus?.(); } else this.closeOverlay(); }
      } else if (e.key === 'Enter') {
        const rec = this._cursorOrFirst();
        if (rec) { field.blur(); this._selectWindow(rec.windowId, rec.session); }
        else if (hosted) leave();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        this._view?.navKey(e.key);
      } else {
        return; // the field's own editing
      }
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.key === 'Escape') {
      // First Escape clears an active filter; a second (empty filter) closes the
      // overlay. So typing-then-Escape backs out of the filter without closing.
      // In the region the second one hands the keys back to the terminal instead.
      if (this._searchWords.some((w) => w !== '')) this._setSearch([]);
      else if (this.region) { this._keys = false; this.manager?.focusedView?.focus?.(); }
      else this.closeOverlay();
    } else if (e.key === 'Enter') {
      const rec = this._recs.get(this._cursorId);
      if (rec) this._selectWindow(rec.windowId, rec.session);
    } else if (NAV_KEYS.has(e.key) && !mods) {
      // One cursor through the pages, the page following (tile-grid.js cursorMove).
      if (!this._view?.navKey(e.key)) return;
    } else if (e.key === 'Backspace') {
      this._setSearch(backspace(this._searchWords));
    } else if (e.key.length === 1 && !mods) {
      // Type-ahead filter: printable char grows the phrase (space = new word),
      // using the SAME word-substring algorithm as the sidebar.
      this._setSearch(appendChar(this._searchWords, e.key));
    } else {
      return; // not ours
    }
    e.preventDefault();
    e.stopPropagation();
  }

  // Apply a new filter word list: mirror it into the reactive _query (re-renders the
  // header) and rebuild the (imperative) tile grid so membership matches. The cursor
  // is restored to the same placement inside _rebuild, or the first visible tile.
  _setSearch(words) {
    this._searchWords = words;
    this._query = phraseText(words);
    if (this.open) this._rebuild();
    this._hostFilterChanged();
  }

  // ---- filter typed by a host (bridge feature hostExposeFilter) ---------------
  // The host's own field supplies the phrase; the matching, the tiles and the cursor
  // are the type-ahead's. All no-ops (false) while Exposé is closed.

  // A tap on the header's phrase: the page's way to ask for the filter. True when a host
  // took it (the window event was cancelled).
  _askHostFilter() {
    if (!this.hostFilter) return false;
    const ev = new CustomEvent('tmuxtogo-host-expose-filter-request', { cancelable: true });
    window.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  // Always announced: state.exposeFilter is in the host's state whether or not the profile
  // draws the field there (hostFilter), so a change not announced stayed stale until some
  // unrelated poke flushed it — the tile count arriving with the captures went out only on
  // the next view the app sent, "the same view" included (item 271).
  _hostFilterChanged() {
    try { window.dispatchEvent(new Event('tmuxtogo-host-expose-filter')); } catch { /* no DOM */ }
  }

  // Open Exposé for the host's filter, starting on `query`; with no query the filter
  // left from last time stays, as when Exposé is reopened on the desktop (it persists
  // across close/reopen), and the host reads it back from state.exposeFilter.
  hostFilterOpen(query) {
    if (!this.open) this.openOverlay();
    if (typeof query === 'string') this._setSearch(wordsOf(query));
    else this._hostFilterChanged();
    return true;
  }

  hostFilterSet(query = '') {
    if (!this.open) return false;
    this._setSearch(wordsOf(query));
    return true;
  }

  // Move the highlighted tile: the grid's next / previous (+1 / -1), or a row (+n / -n).
  hostFilterMove(delta) {
    if (!this.open || !this._renderedKeys.length) return false;
    this._moveCursor(delta);
    this._hostFilterChanged();
    return true;
  }

  // A row: the page's columns (the grid's cols), across pages in reading order.
  hostFilterMoveRow(dir) {
    return this.hostFilterMove(dir * (this._view?.grid?.cols || 1));
  }

  // Switch to the highlighted tile (the first one when none is highlighted).
  hostFilterAccept() {
    const rec = this.open ? this._cursorOrFirst() : null;
    if (!rec) return false;
    this._selectWindow(rec.windowId, rec.session);
    return true;
  }

  // Clear the phrase and close Exposé.
  // Closes Exposé and KEEPS the phrase, as closing it any way but Escape does on the
  // desktop (user, 2026-11-18: the phone's filter should be remembered like the desktop's);
  // emptying the field (exposeFilterSet '') is how the host clears it.
  hostFilterClose() {
    if (!this.open) return false;
    this.closeOverlay();
    return true;
  }

  // { open, query, count, index, window } — count is the tiles the filter leaves,
  // index the highlighted one (-1 none), window its tmux window id ('' none).
  hostFilterState() {
    const cur = this.open ? this._recs.get(this._cursorId) || null : null;
    const typing = this._searchWords.some((w) => w !== '');
    const status = normalizeStatusFilter(this._statusFilter);
    const n = (this.cache ? this.cache.placementCount : 0) + this._items().length;
    return {
      open: !!this.open,
      query: this._query,
      count: this.open ? (typing || status !== 'all' ? this._visibleEntries().length : n) : 0,
      index: cur ? this._cursorIndex : -1,
      window: cur ? (cur.windowId || '') : '',
    };
  }

  // Move the cursor by `delta` tiles in the grid's order (the page follows).
  _moveCursor(delta) {
    const keys = this._renderedKeys;
    if (!keys.length || !this._view) return;
    const i = this._cursorIndex;
    const next = i < 0 ? 0 : Math.max(0, Math.min(keys.length - 1, i + delta));
    this._view.setCursor(keys[next]);
  }

  // Move the shared selector onto a tile the mouse just entered; a no-op if the cursor
  // is already there (avoids needless repaints on re-entry).
  _cursorToTile(key) {
    if (!this._view || key === this._cursorId || !this._recs.has(key)) return;
    this._view.setCursor(key);
  }

  _onBackdrop() {
    if (!this.region) this.closeOverlay();
  }

  // A click inside the head or the grid is theirs, not the backdrop's; except a finger's
  // tap on their empty space (the head's bare part, the gaps between tiles), which
  // dismisses like a tap on the backdrop (empty-tap.js).
  _onPanelClick(e) {
    e.stopPropagation();
    const act = emptyTapAction({
      pointerType: this._press.type, path: e.composedPath(), active: !this.region,
      blanks: ['head', 'grid', 'spacer', 'tgrid', 'tg-scroller', 'tg-strip', 'tg-dots'],
    });
    if (act === 'close') this.closeOverlay();
  }
}

function decodeUtf8(b64) {
  if (!b64) return '';
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch (e) {
    return '';
  }
}

// A tile's screen: a window's capture, or a view item's lines of plain text.
function tileData(entry) {
  if (entry.item) return (entry.lines || []).join('\r\n');
  return CaptureCache.decodeAnsi(entry);
}

function tileText(entry) {
  if (entry.item) return (entry.lines || []).join('\n');
  return stripSgr(decodeUtf8(entry.data));
}

// The tile's accessible name: "3: name, session" (a view item: its title for the session).
function labelText(entry) {
  const where = entry.item ? (entry.title || '') : (entry.sessionName || '');
  return `${entry.index}: ${entry.name}${where ? `, ${where}` : ''}`;
}

function labelHtml(entry) {
  return `<span class="idx">${entry.index}:</span> ${escapeHtml(entry.name)}`;
}

// Exposé's options, read through the settings registry (settings/expose.js).
function readSort() {
  return settings.get('expose.sort');
}

function readSearchBuffers() {
  return settings.get('expose.searchBuffers');
}

function readQueueShown() {
  return normalizeQueueShown(Object.fromEntries(WORK_QUEUE_GROUPS.map((g) => [g.id,
    settings.get(`expose.queue${g.id[0].toUpperCase()}${g.id.slice(1)}`) !== false])));
}

function readStatusFilter() {
  return settings.get('expose.statusFilter');
}

// A touch-first device (the primary pointer is a finger): the compact header.
function coarsePointer() {
  try { return !!globalThis.matchMedia?.('(pointer: coarse)').matches; } catch (e) { return false; }
}

// The filter field's text as the type-ahead's word list (the same rules as typing it
// key by key: lower case, a space starts a new word).
function wordsOf(text) {
  let words = [];
  for (const ch of String(text || '')) words = appendChar(words, ch);
  return words;
}

// Decoded + SGR-stripped pane text for content search, memoized on the entry and
// keyed by capture time so re-filtering on each keystroke never re-decodes a
// buffer that hasn't changed.
function entrySearchText(e) {
  if (e.item) return (e.lines || []).join('\n').toLowerCase();
  if (e.__searchText !== undefined && e.__searchTextAt === e.capturedAt) return e.__searchText;
  const text = stripSgr(decodeUtf8(e.data)).toLowerCase();
  e.__searchText = text;
  e.__searchTextAt = e.capturedAt;
  return text;
}

function stripSgr(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, '');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

customElements.define('tmuxtogo-expose', TmuxToGoExpose);

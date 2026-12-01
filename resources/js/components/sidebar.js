// Sidebar component with minimap
import { windowRowCurrent } from '../captures-panel.js';
import { revealInView } from '../reveal-in-view.js';
import { LitElement, html, css, nothing, render as litRender } from 'lit';
import { MOD_KEYS, chord } from '../os.js';
import { matchesWords, appendChar, backspace, phraseText } from '../search.js';
import {
  buildTree, filterTree, flattenTree, stepRow, moveTargetPos, translateGap, sessionCountOf,
  rowKey, rowText,
} from '../window-tree.js';
import {
  sessionKey, windowKey, makePending, pendingWindow, pendingSession, prunePending,
} from '../kill-pending.js';
import { stateStore, commonStore } from '../state-store.js';
import { clientStore } from '../client-store.js';
import { workClass, workLabel, workTip, workBadge, workBadgeTip, workBadgeModes, nextBadgeMode } from '../stoplight.js';
import { STOPLIGHT_CSS } from '../stoplight-dot.js';
import { ALERT_CSS, alertClass, alertTip } from '../alert-flash.js';
import { GLOW_CSS, SOURCE } from '../preview-glow.js';
import { alertOf } from '../work-alerts.js';
import { Tip, TIP_CSS } from '../tooltip.js';
import { ConfirmPopup, CONFIRM_CSS } from '../confirm-popup.js';
import { ItemMenu, ITEM_MENU_CSS } from '../item-menu.js';
import { TileGridView, TapItems } from '../tile-grid-view.js';
import { surfaceSettings, listExtent, selectsOnTap, ROW_H } from '../tile-grid.js';
import { TILE_GRID_CSS } from '../tile-label.js';
import { bindDoubleTap } from '../double-tap.js';
import { bindGrip } from '../touch-drag.js';
import { pointerOrigin } from '../pointer-origin.js';
import { clipItem as armClipItem } from '../view-item.js';
import { trimPastedName } from '../paste-name.js';
import { keyboardTop, renameLift } from '../rename-lift.js';
import {
  menuFor, displayName, describe as describeEntry,
  withCmdAt, withoutIndex, withAppended, isDefaultMenu,
} from '../newcmd-menu.js';
import { copyBuffers } from '../copy-buffer-store.js';
import { placeGroups, rowKeyOf } from '../mark-groups.js';
import { SidebarCopy, SIDEBAR_COPY_CSS, COPY_REFUSED_PEEK_TAG } from './sidebar-copy.js';
import { isCoarsePointer } from '../touch-bubble.js';
import { keyHints } from '../key-hints.js';
import { BOTTOM_BAR_EVENT, loadBottomBar } from '../bottom-bar.js';
import { settings } from '../settings-registry.js';
import { initialSidebarCollapsed, hostFirstCollapse } from '../phone-width.js';
import { sidebarForced, showsToggleHint, sidebarPlacement, showsPlacementSwitches, peeksAlone } from '../hosted-sidebar.js';
import { panelFull, placeFull, FullPlacer } from '../full-panels.js';
import { showsPart, sectionTitle, normalizeSection } from '../sidebar-sections.js';
import { renderServicesGroup } from './services-group.js';
import { hostInput } from '../host-input.js';
import { emptyTapAction, PressKind } from '../empty-tap.js';

// How many renders revealWindow's "scroll this row into view" waits for its row to
// appear. A cross-session reveal needs the new session's window list to arrive, which
// is a layout push or two (~500ms each) — this is generous enough to cover a slow one
// and short enough that a target which never arrives is forgotten, not remembered.
const REVEAL_TRIES = 20;

// How long the panel stays up after a copy, a mark or a capture has floated it in
// (see peek()). Long enough to read where it landed; short enough that ignoring it
// costs nothing. The countdown pauses while the pointer is on the panel, so this is
// a floor on how long you get, not a ceiling.
const PEEK_MS = 3200;

// In a native host's web view (host-bridge.js marks <html data-wt-hosted>).
const hostedPage = () => { try { return document.documentElement.hasAttribute('data-wt-hosted'); } catch (e) { return false; } };

// A press on one of an item's own controls (its "⋯", ×, pin, time badge, paste, the drag
// grip, a field): the control's tap, not the item's.
const ROW_CONTROLS = ['wt-more', 'kill', 'pin', 'work-age', 'bpaste', 'wt-grip'];
function isRowControl(path) {
  return path.some((n) => n?.classList && (ROW_CONTROLS.some((c) => n.classList.contains(c)) || n.tagName === 'INPUT'));
}
// An item's "⋯" menu (item-menu.js) is drawn in a layer on <body>: a press in it is the
// menu's, and the item stays armed through it.
const inItemMenu = (path) => path.some((n) => n?.hasAttribute?.('data-wt-imenu'));
// The "Add new start command" entry selects on a tap like the rows (it arms nothing).
const sidebarSelectsOnTap = (key) => selectsOnTap(key) || key.startsWith('a\n');
// The list grids' settings (tile-grid.js SURFACES.sidebar).
const GRID_SETTINGS = surfaceSettings('sidebar', { selectsOnTap: sidebarSelectsOnTap });

class WebtmuxSidebar extends LitElement {
  static properties = {
    // One section shown alone (sidebar-sections.js: 'windows', 'marks', 'clipboard'),
    // or null for everything. Set by the host bridge as it opens the panel; back to
    // null when the panel closes. Reflected for the styles below.
    section: { type: String, reflect: true },
    layout: { type: Object },
    activePane: { type: String },
    activeWindow: { type: String },
    collapsed: { type: Boolean },
    overlay: { type: Boolean },
    pinned: { type: Boolean },
    // In a native host's panel region (panel-host.js): fills it, and stays open like
    // a pinned panel. Set and cleared only by the panel host.
    region: { type: Boolean },
    // The native host's profile (host-bridge.js), or null. Its `sidebar: 'floating'`
    // forces float + auto-hide and drops the keystroke hint (hosted-sidebar.js). Set
    // only by the host bridge.
    hostProfile: { type: Object },
    // The settings groups a native host draws itself (host bridge `hostSettings`).
    // With 'sidebar' the four switches (and, on touch, the ⌃⌥W hint) are not drawn:
    // the host draws them from the settings registry (settings/sidebar.js).
    hostSettings: { type: Array },
    editingWindow: { type: String },
    // Session name currently being renamed inline ('' = none). Parity with editingWindow.
    editingSession: { type: String },
    // The capture ('cap:N') being named inline ('' = none; item 187, sidebar-copy.js).
    editingCapture: { type: String },
    // Which new-window menu entry is open for editing, as "<session>\0<index>"
    // ('' = none). Keyed by both halves because the tree view draws a plus row
    // under every session. State, not a property: nothing outside sets it.
    _editingCmd: { state: true },
    // FLAT ("all windows") view: every session on the server, each with its own
    // windows listed beneath it — the tree `prefix + w` shows. The default view
    // (sessions across the top, only the current session's windows below) answers
    // "what else is in here"; this one answers "where is that window". A shared
    // pref, so a browser you open tomorrow lists windows the way you left it.
    treeView: { type: Boolean },
    // Session names currently COLLAPSED in the tree view — a Set, replaced wholesale
    // on every change because lit re-renders on identity, not on mutation. Persisted
    // beside treeView (a folded-away session should stay folded away).
    treeCollapsed: { type: Object },
    // Window id currently being dragged for reorder ('' = none).
    draggingWindow: { type: String },
    // Which SESSION's row the dragged window came from. A window linked into two
    // sessions has a row under each, and they are separate things to drag: the same
    // window is reorderable within either list, independently.
    draggingWindowSession: { type: String },
    // In the tree view, the session whose window list the insertion line belongs to
    // ('' = none / the single-session view, which has only one list).
    dropSession: { type: String },
    // Insertion GAP index the reorder drop would land at while a window is dragged
    // over the window list: 0 = before the first row, N = after the last (move to
    // end). -1 = not currently over the list. Drives the single insertion line.
    dropIndex: { type: Number },
    // Session name currently under a dragged WINDOW (link drop-target highlight).
    dragOverSession: { type: String },
    // Session-tab REORDER drag state (distinct from the window-link drag above).
    // tmux has no native session order (it lists sessions alphabetically and has no
    // swap-session), so this order is a webtmux-local, per-browser preference.
    draggingSession: { type: String },
    // The session tab the reorder drop is hovering, and whether it lands AFTER it
    // (pointer past the tab's horizontal midpoint) — drives the insertion marker.
    sessionDropTarget: { type: String },
    sessionDropAfter: { type: Boolean },
    // Window ids on screen in OTHER split views. Still selectable — picking one trades
    // it into the focused view — just marked, so you can see it is showing somewhere.
    // Set by the SplitManager.
    elsewhereWindows: { type: Array },
    // The windows in the live preview (pip-overlay.js), by id — set by the
    // SplitManager whenever the preview's set changes. Draws each row's pin.
    previewIds: { type: Array },
    // The window the shared HoverPreview is showing ('' = none). Browsing — with the
    // pointer or the arrow keys — moves THIS, not activeWindow: nothing is committed
    // until you click or press Enter. Set by the SplitManager.
    previewWindow: { type: String },
    // …and the SESSION the previewed placement was reached through. In the tree view
    // a linked window has a row under every session it lives in; without this, both
    // rows would light up for a preview that is only ever of one of them.
    previewSession: { type: String },
    // …and the surface the preview came from (preview-glow.js SOURCE). Browsing HERE
    // marks the row dashed (it is the cursor); a preview from anywhere else — a
    // recents tab, a tile, the ⌃⌥L bar — makes the row glow instead.
    previewSource: { type: String },
    // The window (and session) of the split view under the pointer: its row glows.
    paneWindow: { type: String },
    paneSession: { type: String },
    // Attention flashes, as a WorkAlerts.snapshot() (see work-alerts.js): the windows
    // whose stoplight dropped out of green while you were looking elsewhere. Rows
    // flash for exactly the windows the recents tabs and the preview tiles flash for
    // — and this list is where the strip's overflow arrow sends you, so the window it
    // was flashing about has to be findable here the moment you arrive. Replaced
    // wholesale on every refresh (lit re-renders on identity), never mutated.
    alerts: { type: Object },
    // This webtmux was started without `-w`: every control in here changes tmux
    // (selecting a window moves the shared console, never mind new/kill/rename/
    // drag), so on a read-only server the sidebar becomes what it already half is
    // — a list. Reflected to a `readonly` attribute for the CSS below; set by the
    // SplitManager from the connect handshake (see write-guard.js).
    readOnly: { type: Boolean, reflect: true, attribute: 'readonly' },
    // Below the windows (sidebar-copy.js): the scrollback marks (SplitManager.marks)
    // and the readers' captures ({id, windowId, title, at, open, rows, key}), pushed
    // by the SplitManager; the one being previewed; the capture shown in the split
    // view under the pointer (its row glows).
    marks: { type: Array },
    captures: { type: Array },
    previewMarkId: { type: String },
    paneCapture: { type: String },
    // The capture that is the focused view ('cap:N'), or '': its row is the current one, and
    // the Captures panel's Capture, which takes the focused window, is not offered (item 183).
    focusedCapture: { type: String },
    // Bumped by the copy-buffer ring's subscription to force a re-render. The ring
    // is a plain object outside lit's reactivity, and it MUTATES its entries in place
    // (a copy into a spent slot changes text without changing identity).
    copyRev: { type: Number },
  };

  // TIP_CSS is appended so the stoplight hint here is the same hint, after the
  // same delay, as the one the recents strip shows for the very same dot.
  // CONFIRM_CSS does the same for the kill confirmations: the question opens at
  // the × you clicked, in the app's own colours — see confirm-popup.js.
  static styles = [css`
    :host {
      display: block;
      width: 330px;
      background: var(--wt-c-16213e, #16213e);
      border-left: 1px solid var(--wt-c-0f3460, #0f3460);
      padding: 12px;
      overflow-y: auto;
      transition: width 0.2s, padding 0.2s;
    }

    /* ---- read-only mode (server started without -w) ------------------------
       Every actionable row here drives a tmux mutation, so all of them go inert:
       the window/session tabs (select, switch, new), the hover kill/unlink ×,
       and the drags they carry (reorder, link). The list, the filter, the
       stoplights and the hover previews all keep working — which is the whole
       point of a read-only viewer. */
    :host([readonly]) .session-tab,
    :host([readonly]) .window-tab,
    :host([readonly]) .window-tab .kill,
    :host([readonly]) .session-tab .kill { opacity: 0.45; pointer-events: none; }
    .ro-note {
      display: block;
      margin-top: 6px;
      color: var(--wt-c-f2c774, #f2c774);
      font-size: 10.5px;
      line-height: 1.4;
    }

    /* Overlay ("hover") mode: float over the right of the terminal instead of
       taking a flex column (which would shrink the terminal). position:fixed
       removes the host from its region's flex flow, so the region's .region-term
       expands to full width and its ResizeObserver re-fits xterm automatically. */
    :host(.overlay) {
      position: fixed;
      top: calc(var(--wt-toolbar-h, 0px) + var(--wt-host-inset-top, 0px));
      right: var(--wt-host-inset-right, 0px);
      height: calc(100% - var(--wt-toolbar-h, 0px) - var(--wt-host-inset-top, 0px) - var(--wt-host-inset-bottom, 0px));
      max-width: var(--wt-blk-maxw, none);   /* a host's blocked rectangles: js/panel-region.js */
      z-index: 50;
      box-shadow: -8px 0 24px rgba(0, 0, 0, 0.5);
    }

    /* In a native host's panel region (panel-host.js): fills the region, whatever
       the float/mount pref says. Below the overlay rules so it wins over both. (Not
       the class .region: that is a split-view region's, styled by index.html.) */
    :host(.wt-panel-region) {
      position: fixed;
      left: var(--wt-panel-x, 0px);
      top: var(--wt-panel-y, 0px);
      right: auto;
      width: var(--wt-panel-w, 330px);
      /* The scrolling box stops above the host's bottom reserve (--wt-panel-pad-bottom,
         the same rule Exposé, Pinned and Last used keep), so rows never scroll under
         the host's buttons; a shadow paints the panel's background down the reserve. */
      height: calc(var(--wt-panel-h, 100%) - var(--wt-panel-pad-bottom, 0px));
      box-shadow: 0 var(--wt-panel-pad-bottom, 0px) 0 0 var(--wt-c-16213e, #16213e);
      box-sizing: border-box;
      border-left: none;
      transition: none;
      z-index: 45;
    }

    /* The popup sidebar is toggled from the toolbar button (and Ctrl+Alt+W); when
       collapsed it fully hides — the toolbar toggle brings it back. */
    :host(.collapsed) {
      display: none;
    }

    .mode-row {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-bottom: 12px;
    }

    .shortcut-hint {
      color: var(--wt-c-888888, #888);
      font-size: 13px;
    }

    .shortcut-hint kbd {
      background: var(--wt-c-1a1a2e, #1a1a2e);
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 1px 6px;
      color: var(--wt-c-4a9eff, #4a9eff);
      font-family: monospace;
      font-size: 12px;
    }

    /* The three panel toggles share one row. Each is a two-option segmented
       button: both options are always written out, the current one lit and the other
       dimmed, so the label reads as "which of these is on" rather than as a command.
       A click anywhere on the button flips it. Labels are one short word each so all
       three fit the 330px panel; they wrap to a second row rather than clip. */
    .mode-toggles {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .mode-toggles .mode-btn.seg {
      flex: 1 1 auto;
      width: auto;
      display: flex;
      padding: 0;
      overflow: hidden;
      font-size: 12px;
      white-space: nowrap;
    }

    .seg > span {
      flex: 1 1 50%;
      padding: 6px 6px;
      color: var(--wt-c-4a5a78, #4a5a78);
      background: var(--wt-c-11172b, #11172b);
      transition: background 0.2s, color 0.2s;
    }

    .seg > span + span {
      border-left: 1px solid var(--wt-c-0f3460, #0f3460);
    }

    .seg > span.on {
      color: var(--wt-c-ffffff, #fff);
      background: var(--wt-c-0f3460, #0f3460);
      font-weight: 600;
    }

    .view-row {
      margin-top: 16px;
    }

    .mode-toggles .mode-btn.seg:hover > span:not(.on) {
      color: var(--wt-c-8aa4cc, #8aa4cc);
    }

    .mode-btn {
      width: 100%;
      background: var(--wt-c-1a1a2e, #1a1a2e);
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      border-radius: 4px;
      color: var(--wt-c-4a9eff, #4a9eff);
      padding: 9px;
      font-size: 14px;
      cursor: pointer;
      transition: all 0.2s;
    }

    .mode-btn:hover {
      border-color: var(--wt-c-4a9eff, #4a9eff);
      color: var(--wt-c-ffffff, #fff);
    }

    .sidebar-content {
      position: relative;
    }

    /* The panel takes keyboard focus so ↑/↓ navigate windows; hide the default
       focus ring (it would box the whole pane) and show a subtle left accent. */
    .sidebar-content:focus,
    .sidebar-content:focus-visible {
      outline: none;
    }

    h3 {
      color: var(--wt-c-e94560, #e94560);
      font-size: 16px;
      text-transform: uppercase;
      letter-spacing: 1px;
      margin: 0 0 12px 0;
    }

    /* The window list: a paged tile grid of rows (tile-grid-view.js, item 233) — one
       column, or two of at least 240px where the list is wide enough (the panel region,
       full screen; tile-grid.js SURFACES.sidebar colMin): across then down, so it reads
       like text. Its height is set by
       _sizeGrid; the grid draws the session's header on every page, and dots beside the
       pages when there is more than one. */
    .window-tabs {
      display: block;
      margin-bottom: 16px;
    }
    .window-tabs > .tgrid { width: 100%; }
    .tgrid .tg-cell { display: flex; align-items: center; }
    .tgrid .tg-cell > .wrow { flex: 1 1 auto; min-width: 0; height: 100%; box-sizing: border-box; position: relative; }
    .tgrid .tg-head { text-transform: uppercase; letter-spacing: 1px; font-size: 11px; color: var(--wt-c-8aa4cc, #8aa4cc); }

    /* One row of the window list = the stoplight dot + the tab, side by side. The
       dot lives OUTSIDE the tab button for the same reason it does in the recents
       strip: the active row is filled solid var(--wt-c-e94560, #e94560), and a red "stopped" dot on that
       fill was nearly invisible — precisely when you most want to see it. Out here it
       always has the sidebar's own background behind it. The "+" row carries an empty
       dot-width spacer so every tab in the list still shares one left edge. */
    .wrow {
      --dotcol: 14px;   /* dot width + gap — the tabs' inset, reused by the drop line */
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .wrow > .window-tab,
    .wrow > .window-edit { flex: 1 1 auto; min-width: 0; }
    /* The time badge's slot: as wide as the widest time CURRENTLY shown in its column
       (tabular figures), the same for every row of that column, so the tabs' right edges
       line up (_fitTimeCols, below). */
    .wrow > .work-age { flex: 0 0 auto; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }

    /* The session|all switch (the only one drawn in the region) rides the first
       heading's line instead of taking a row: right-aligned at its natural size, the
       heading kept left and vertically centred against it. The row has no height of
       its own, so the list starts right under that line. */
    :host(.wt-panel-region) .mode-row {
      position: absolute;
      top: 0;
      right: 0;
      margin: 0;
      z-index: 1;
    }
    :host(.wt-panel-region) .mode-row .mode-toggles { flex-wrap: nowrap; }
    :host(.wt-panel-region) .mode-row .mode-toggles .mode-btn.seg {
      flex: 0 0 auto;
      width: max-content;
      min-width: 102px;   /* the width the switch has in a desktop sidebar's row of three */
      min-height: 28px;
    }
    :host(.wt-panel-region) .mode-row .mode-toggles .mode-btn.seg > span {
      display: flex;
      align-items: center;
    }
    :host(.wt-panel-region) .mode-row + h3 {
      display: flex;
      align-items: center;
      min-height: 30px;
      padding-right: 118px;
      box-sizing: border-box;
    }
    /* Equal boxes: every row of a column reserves the same room for its time badge
       (drawn in it, right-aligned, whether or not the row has one: _fitTimeCols), so the
       tabs' right edges line up; the name stays on ONE line with an ellipsis. The whole
       name is in the row's hover card / touch-hold hint. */
    .window-tabs .wrow { padding-right: var(--tw, 0px); }
    .window-tabs .wrow > .window-tab {
      flex: 1 1 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .window-tabs .wrow > .work-age {
      position: absolute; right: 0; top: 50%; transform: translateY(-50%);
      width: var(--tw, auto); text-align: right;
    }
    /* A pending kill's bar runs along the row's foot, inside its cell. */
    .window-tabs .wrow > .killbar-row { position: absolute; left: var(--dotcol, 14px); right: 0; bottom: 0; }

    /* Full screen (a host's panelFull, full-panels.js: the closed phone): the whole
       box inside the host's insets, the toolbar row too, opaque, over everything the
       page draws. Out of the flow like the floating panel, so the terminal under it
       keeps its size: covered, not squeezed. Below the region rule: a panel region
       takes it out of this mode (_full is false there).
       Placed in DOCUMENT coordinates (position: absolute, the box measured on opening
       and on every resize or profile: full-panels.js placeFull), not against the
       viewport: on the iPhone a fixed element follows WebKit's layout viewport, which
       is brought up to date lazily, and the list showed displaced until a tap. Never
       a sideways scroll, no transform. */
    :host(.wt-full) {
      position: absolute;
      left: var(--wt-full-l, 0px);
      top: var(--wt-full-t, 0px);
      right: var(--wt-full-r, 0px);
      bottom: var(--wt-full-b, 0px);
      width: auto;
      height: auto;
      max-width: none;
      overflow-x: hidden;
      transform: none;
      box-sizing: border-box;
      padding: 0 12px 12px;
      border-left: none;
      box-shadow: none;
      transition: none;
      /* Over the toolbar (20), its tray (95) and the corner boxes (50); under Exposé
         (200) and the Last used overlay (199/200), which may open over it. */
      z-index: 190;
      overscroll-behavior: contain;
    }
    /* Its head: the title, and the close button on the right; it stays in view while
       the list scrolls. */
    .full-head {
      position: sticky;
      top: 0;
      z-index: 2;
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 48px;
      margin: 0 -12px 8px;
      padding: 0 4px 0 12px;
      background: var(--wt-c-16213e, #16213e);
      border-bottom: 1px solid var(--wt-c-0f3460, #0f3460);
    }
    .full-title {
      flex: 1 1 auto;
      min-width: 0;
      color: var(--wt-c-eaf0ff, #eaf0ff);
      font-size: 16px;
      font-weight: 600;
    }
    .full-close {
      flex: 0 0 auto;
      width: 44px;
      height: 44px;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--wt-c-cfd8ff, #cfd8ff);
      background: transparent;
      border: none;
      border-radius: 8px;
      font-size: 26px;
      line-height: 1;
      cursor: pointer;
    }
    .full-close:active { background: var(--wt-c-0f3460, #0f3460); }
    /* Comfortable rows, and two to a line row-wise when the list is wide enough (the
       closed Duo in landscape), as in the panel region. */
    :host(.wt-full) .window-tab { min-height: 44px; }
    .window-tab, .session-tab { touch-action: manipulation; }   /* a double tap renames, never zooms */
    /* One section alone under the full-screen heading (sidebar-sections.js): its own
       heading would say the same again. */
    :host(.wt-full[section='marks']) .marks-h,
    :host(.wt-full[section='clipboard']) .clip-h { display: none; }
    .section-empty {
      color: var(--wt-c-8fa3c8, #8fa3c8); font-size: 13px; line-height: 1.5;
      margin: 8px 0 12px;
    }

    /* Working-status dot — the same stoplight the recents tabs, the preview tiles and
       Exposé show, read from the same @wt_working value: green = working, green ring
       = working in the background, amber = prompting (blocked on your answer), red =
       waiting for work to do, unfilled = not reporting. Clients drive it with:
       tmux set -w @wt_working 1|3|2|0 (set -u to clear). The words come from
       stoplight.js and hovering the dot prints the key. */
    .work, .work-gap {
      flex: 0 0 auto; width: 8px; height: 8px; box-sizing: border-box;
    }
    /* Look and colours: .stoplight in STOPLIGHT_CSS (stoplight-dot.js). */

    /* The always-visible "how long has it been like this" reading (workBadge() in
       stoplight.js). Placed AFTER the tab/edit-input, not between the dot and the
       tab: the drop-line reorder indicator (.wrow's --dotcol, below) extends back
       from the tab by exactly [dot width + gap] to reach the row's left edge, and
       a sibling inserted there would have thrown that measurement off by its own
       width. Muted (not competing for attention) but readable at a glance — 9px
       measured too small in practice. Hovering it explains the mechanism
       (workBadgeTip()), same as hovering the dot explains the colour. The
       .cyclable variant (both readings exist) invites a click to switch between
       them — see
       _cycleBadgeMode(). */
    /* .work-age's look is in STOPLIGHT_CSS (stoplight-dot.js). */

    .window-tab {
      display: block;
      position: relative;
      width: 100%;
      box-sizing: border-box;
      text-align: left;
      background: var(--wt-c-1a1a2e, #1a1a2e);
      color: var(--wt-c-888888, #888);
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 6px 10px;
      font-size: 15px;
      cursor: pointer;
      transition: all 0.2s;
    }

    /* Hover-revealed kill affordance on window & session tabs. A <span> (not a
       nested <button>, which is invalid inside the tab <button>); stopPropagation on
       click so it kills rather than selecting/switching. Reserve the room ALWAYS
       (not just on :hover) on tabs that actually have a kill span — growing padding
       only on :hover, in a flex-wrap row like .session-tabs, could tip a tab right at
       the wrap boundary onto the next line, which drops :hover the instant it moves,
       shrinking it back and re-wrapping it: an endless flicker. Fixed width means
       hover never changes the box, so it can never cross the wrap boundary. Tabs with
       no kill span (the "+" buttons) get no reservation and never grow on hover. */
    .window-tab.has-kill, .session-tab.has-kill { padding-right: 26px; }
    .window-tab .kill, .session-tab .kill {
      display: none;
      position: absolute;
      top: 50%;
      right: 5px;
      transform: translateY(-50%);
      width: 18px;
      height: 18px;
      line-height: 17px;
      text-align: center;
      border-radius: 3px;
      color: var(--wt-c-f3a7b4, #f3a7b4);
      font-size: 15px;
    }
    .window-tab:hover .kill, .session-tab:hover .kill { display: block; }

    /* Pin: the window's place in the live preview, just left of the ×. Hover-only
       like the × while the window is NOT previewed; always drawn (dimmed) while it
       is, so the list says which windows the preview holds. Window rows only. */
    .window-tab.has-pin { padding-right: 46px; }
    .window-tab .pin {
      display: none;
      position: absolute;
      top: 50%;
      right: 25px;
      transform: translateY(-50%);
      width: 18px;
      height: 18px;
      border-radius: 3px;
      color: var(--wt-c-888888, #888);
      align-items: center;
      justify-content: center;
    }
    .window-tab .pin svg { width: 12px; height: 12px; display: block; }
    .window-tab:hover .pin { display: flex; }
    .window-tab .pin.on { display: flex; color: var(--wt-c-e94560, #e94560); opacity: 0.7; }
    .window-tab:hover .pin.on { opacity: 1; }
    /* The active row is filled with the accent: a lit pin there is drawn white. */
    .window-tab.active .pin, .window-tab.active .pin.on { color: var(--wt-c-ffffff, #fff); }
    .window-tab .pin:hover { background: var(--wt-c-0f3460, #0f3460); color: var(--wt-c-ffffff, #fff); opacity: 1; }
    .window-tab .kill:hover, .session-tab .kill:hover { background: var(--wt-c-e94560, #e94560); color: var(--wt-c-ffffff, #fff); }

    /* Pending kill: the row is being torn down but the layout that removes it
       has not arrived yet (kill-session on a busy session can take a good while
       — tmux waits for the processes to die). Without this, the untouched row
       in an otherwise-quiet list reads as "the × did nothing". The bar is the
       acknowledgment: accepted, draining. See kill-pending.js for the state —
       it is keyed by placement and settled by the first push whose list no
       longer draws the row (a kill, an unlink, or a rename, which settles it
       harmlessly); a push that draws the row again settles nothing. */
    .wrow .killbar { margin-top: 3px; }
    .killbar {
      display: block;
      position: relative;
      height: 4px;
      border-radius: 2px;
      background: var(--wt-c-0f3460, #0f3460);
      overflow: hidden;
    }
    .killbar::after {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      width: 40%;
      border-radius: 2px;
      background: var(--wt-c-e94560, #e94560);
      animation: wt-killbar 1.1s ease-in-out infinite;
    }
    @keyframes wt-killbar {
      from { left: -40%; }
      to { left: 100%; }
    }
    .killbar-label {
      color: var(--wt-c-666666, #666);
      font-size: 12px;
      line-height: 1;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    /* Full-width wrapper: a block child of the session's tnode (the session bar
       spans the whole branch, not just the tab) or of a window's .wrow (a flex
       item that takes the whole row, dot included). */
    .killbar-row { display: block; }
    .wrow .killbar-row { flex: 1 1 100%; }

    /* The row being killed: wrap the bar onto its own line (a 100%-basis flex
       item in a nowrap row would just squeeze the tab) and dim the tab so the
       list reads as draining, not frozen. */
    .wrow.killing { flex-wrap: wrap; }
    .wrow.killing > .window-tab { opacity: 0.55; }
    .wrow.killing > .window-tab:hover { opacity: 1; }

    .window-tab:hover {
      border-color: var(--wt-c-e94560, #e94560);
      color: var(--wt-c-ffffff, #fff);
    }

    .window-tab.active {
      background: var(--wt-c-e94560, #e94560);
      border-color: var(--wt-c-e94560, #e94560);
      color: var(--wt-c-ffffff, #fff);
    }

    /* Being PREVIEWED (pointer resting on it, or the arrow keys/type-ahead sitting
       on it). Dashed and unfilled so it never reads as the committed selection —
       the whole point of the browse is that nothing has happened yet. */
    .window-tab.previewing {
      border-style: dashed;
      border-color: var(--wt-c-4fd6ff, #4fd6ff);
      color: var(--wt-c-ffffff, #fff);
    }

    /* The attention flash (.wt-alert…) is spliced in from alert-flash.js, so a row
       here blinks in the same colours, at the same rate, as the tab in the recents
       strip for the very same window. */

    /* On screen in another split view. Picking it brings it into the focused view
       (the two views trade windows), so it is marked, not disabled. */
    .window-tab.elsewhere { border-style: dotted; }

    /* Drag-and-drop reordering: the row being dragged dims. */
    .window-tab[draggable] { cursor: grab; }
    .window-tab.dragging {
      opacity: 0.4;
      cursor: grabbing;
    }
    /* A single bright insertion line marking exactly where the dragged window will
       land — drawn in the gap ABOVE the row at the current drop index (and above the
       "+" row when dropping at the end). Unmistakable, and it makes "move to end"
       obvious, unlike highlighting a whole target row. Sits in the 4px flex gap so it
       never shifts layout. Extends back across the stoplight column (--dotcol) so it
       still spans the whole list, not just the inset tab. */
    .window-tab.drop-before::before {
      content: '';
      position: absolute;
      left: calc(-1 * var(--dotcol, 0px));
      right: 0;
      top: -3px;
      height: 2px;
      border-radius: 2px;
      background: var(--wt-c-4a9eff, #4a9eff);
      box-shadow: 0 0 6px rgba(var(--wt-c-4a9eff-rgb, 74, 158, 255), 0.9);
    }

    .window-edit {
      background: var(--wt-c-0f3460, #0f3460);
      color: var(--wt-c-ffffff, #fff);
      border: 1px solid var(--wt-c-e94560, #e94560);
      border-radius: 4px;
      padding: 6px 10px;
      font-size: 15px;
      width: 100%;
      box-sizing: border-box;
      font-family: inherit;
      outline: none;
    }

    .session-info {
      color: var(--wt-c-666666, #666);
      font-size: 14px;
      margin-top: 16px;
      padding-top: 12px;
      border-top: 1px solid var(--wt-c-0f3460, #0f3460);
    }

    .session-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-bottom: 16px;
    }

    .session-tab {
      position: relative;
      background: var(--wt-c-1a1a2e, #1a1a2e);
      color: var(--wt-c-888888, #888);
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 6px 10px;
      font-size: 15px;
      cursor: pointer;
      transition: all 0.2s;
    }

    /* The new-window menu: one "+" per command the session offers. Sits where the
       single "+" used to, at the end of the window list, because that is where a
       new window comes from — the buttons name what they will start. */
    .plus-row {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      align-items: center;
    }

    .plus-row .window-tab { flex: 0 1 auto; }

    /* Same style as the Sessions / Windows headings, a little smaller; on its own line. */
    .plus-row > h3.plus-head {
      flex: 0 0 100%;
      font-size: 13px;
      margin: 4px 0 2px 0;
    }

    /* The add-another button is quieter than the ones that DO something: it makes
       a menu entry, it does not start a window. */
    .plus-add {
      opacity: 0.55;
      font-size: 13px;
      padding-left: 6px;
      padding-right: 6px;
    }
    .plus-add:hover { opacity: 1; }

    /* The command editor replaces its own button in place, so the row does not
       jump while you type. Monospace because the content is a command line. */
    .cmd-edit {
      flex: 1 1 100%;
      min-width: 0;
      background: var(--wt-c-0f3460, #0f3460);
      color: var(--wt-c-ffffff, #fff);
      border: 1px solid var(--wt-c-4a9eff, #4a9eff);
      border-radius: 4px;
      padding: 5px 8px;
      font-size: 13px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      box-sizing: border-box;
      outline: none;
    }
    .cmd-edit::placeholder { color: var(--wt-c-6a7a9e, #6a7a9e); }

    /* Inline session rename input (double-click a session tab). Mirrors .window-edit
       but sized like a session tab so it doesn't jump the row. */
    .session-edit {
      background: var(--wt-c-0f3460, #0f3460);
      color: var(--wt-c-ffffff, #fff);
      border: 1px solid var(--wt-c-4a9eff, #4a9eff);
      border-radius: 4px;
      padding: 6px 10px;
      font-size: 15px;
      width: 9em;
      box-sizing: border-box;
      font-family: inherit;
      outline: none;
    }

    .session-tab:hover {
      border-color: var(--wt-c-4a9eff, #4a9eff);
      color: var(--wt-c-ffffff, #fff);
    }

    .session-tab.active {
      background: var(--wt-c-4a9eff, #4a9eff);
      border-color: var(--wt-c-4a9eff, #4a9eff);
      color: var(--wt-c-ffffff, #fff);
    }

    /* A session tab highlighted as the drop target while dragging a window onto it
       (drag-to-link): bright ring so it reads as "drop here to link the window". */
    .session-tab.link-target {
      border-color: var(--wt-c-37d17a, #37d17a);
      color: var(--wt-c-ffffff, #fff);
      box-shadow: 0 0 0 2px rgba(55, 209, 122, 0.6);
    }

    .session-tab .win-count {
      font-size: 12px;
      opacity: 0.7;
      margin-left: 4px;
    }

    /* Session-tab reordering (webtmux-local — tmux has no native session order). */
    .session-tab[draggable] { cursor: grab; }
    .session-tab.sdragging { opacity: 0.4; cursor: grabbing; }
    /* A vertical insertion line on the side the dragged session will land — mirrors
       the window list's insertion line, adapted to the horizontal (wrapping) row. */
    .session-tab.sdrop-before::before,
    .session-tab.sdrop-after::after {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      border-radius: 2px;
      background: var(--wt-c-4a9eff, #4a9eff);
      box-shadow: 0 0 6px rgba(var(--wt-c-4a9eff-rgb, 74, 158, 255), 0.9);
    }
    .session-tab.sdrop-before::before { left: -3px; }
    .session-tab.sdrop-after::after { right: -3px; }

    /* ---- the flat "all windows" tree ------------------------------------------
       Same rows, same tabs, same dots as the default view — only the arrangement
       differs: sessions stack as a column, each with its windows indented under it.
       Everything below is layout; nothing here restyles a control, so a row reads
       identically whichever view you are in. */
    .tnode { margin-bottom: 6px; }

    /* A session header row: the twisty, then the session tab filling the width.
       Sessions stack vertically here (they wrap along a row in the default view),
       so the reorder insertion line is HORIZONTAL — see .tdrop-*. */
    .srow {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .srow > .session-tab, .srow > .session-edit { flex: 1 1 auto; min-width: 0; text-align: left; }

    .twisty {
      flex: 0 0 auto;
      width: 18px;
      height: 22px;
      background: transparent;
      border: none;
      color: var(--wt-c-6f7fa5, #6f7fa5);
      font-size: 12px;
      line-height: 22px;
      padding: 0;
      cursor: pointer;
    }
    .twisty:hover { color: var(--wt-c-4a9eff, #4a9eff); }

    /* Insertion line for a session reorder in the tree — the horizontal counterpart
       of .sdrop-before/.sdrop-after, in the same colour and weight. */
    .session-tab.tdrop-before::before,
    .session-tab.tdrop-after::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      height: 2px;
      border-radius: 2px;
      background: var(--wt-c-4a9eff, #4a9eff);
      box-shadow: 0 0 6px rgba(var(--wt-c-4a9eff-rgb, 74, 158, 255), 0.9);
    }
    .session-tab.tdrop-before::before { top: -3px; }
    .session-tab.tdrop-after::after { bottom: -3px; }

    /* A session's windows: indented under its header, with a hairline spine so a
       long list still reads as belonging to the session above it. */
    .window-tabs.tree-wins {
      margin: 4px 0 0 8px;
      padding-left: 10px;
      border-left: 1px solid var(--wt-c-22345c, #22345c);
      margin-bottom: 6px;
    }

    /* Dropping a window from ANOTHER session onto this branch links it in — the
       whole branch lights, exactly as its session tab does, because it is the same
       action and the same target. */
    .window-tabs.link-into {
      border-left-color: var(--wt-c-37d17a, #37d17a);
      box-shadow: -2px 0 0 0 rgba(55, 209, 122, 0.6);
    }

    .tree-new { width: 100%; text-align: left; margin-top: 4px; }
    .tree-empty { color: var(--wt-c-666666, #666); font-size: 14px; padding: 6px 2px; }

    /* The live type-ahead phrase, shown only while it is narrowing the tree. */
    .filter-chip {
      display: flex;
      align-items: baseline;
      gap: 6px;
      background: var(--wt-c-1a1a2e, #1a1a2e);
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 4px 8px;
      margin-bottom: 8px;
      font-size: 13px;
    }
    .fc-label { color: var(--wt-c-6f7fa5, #6f7fa5); text-transform: uppercase; letter-spacing: 1px; font-size: 11px; }
    .fc-text { color: var(--wt-c-ffffff, #fff); font-family: monospace; flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .fc-hint { color: var(--wt-c-6f7fa5, #6f7fa5); font-size: 11px; }
    .fc-clear {
      flex: 0 0 auto;
      background: transparent;
      border: none;
      color: var(--wt-c-f3a7b4, #f3a7b4);
      font-size: 13px;
      line-height: 1;
      padding: 2px 3px;
      border-radius: 3px;
      cursor: pointer;
    }
    .fc-clear:hover { background: var(--wt-c-e94560, #e94560); color: var(--wt-c-ffffff, #fff); }

    /* ---- touch: one "⋯" per row instead of the hover controls (item-actions.js) ---
       The pin and × on a window row, the × on a session tab, a "+" entry's × and the
       × on a buffer, capture or mark row are hover controls. On a touch screen they
       stand down (WebKit leaves :hover on the row a tap just selected, which would
       put a × under that finger) and each such row carries a "⋯" in their place, a
       44px square at the row's right end, opening the row's actions in words. The
       rows grow to 44px tall to hold it; the rest of a row keeps its tap. A pinned
       window's lit pin stays drawn, as a sign, left of the "⋯". */
    .row-more {
      /* Over the row's 1px border too, so the square is the full 44px. */
      position: absolute; top: -1px; right: -1px; bottom: -1px;
      width: 44px;
      border-radius: 0 4px 4px 0;
    }
    /* The armed item's drag handle (touch-drag.js): the only part that takes the finger
       for a drag, so the list still scrolls everywhere else. */
    .wt-grip {
      position: absolute; left: -1px; top: -1px; bottom: -1px; width: 44px;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 20px; line-height: 1; color: var(--wt-c-4fd6ff, #4fd6ff);
      background: var(--wt-c-0f3460, #0f3460);
      box-shadow: inset 0 0 0 1px var(--wt-c-4fd6ff, #4fd6ff);
      border-radius: 4px 0 0 4px;
      touch-action: none; cursor: grab; z-index: 2;
      -webkit-user-select: none; user-select: none;
      -webkit-touch-callout: none; -webkit-user-drag: none;
    }
    /* Six dots, drawn — never a font glyph (touch-drag.js GRIP_DOTS_CSS). */
    .wt-grip::after { content: ''; display: block; width: 10px; height: 16px; background-image: radial-gradient(circle, currentColor 1.7px, transparent 2.1px); background-size: 5px 5.334px; background-repeat: repeat; }
    .window-tab.armed, .session-tab.armed { position: relative; padding-left: 50px !important; }
    /* An item a finger armed (a hold, or a tap on a "+"): its hover, held for the next tap. */
    .armed {
      outline: 2px dashed var(--wt-c-4fd6ff, #4fd6ff) !important;
      outline-offset: -2px;
      background: rgba(79, 214, 255, 0.16) !important;
      color: var(--wt-c-ffffff, #fff) !important;
    }
    @media (hover: none), (pointer: coarse) {
      .window-tab .kill, .session-tab .kill, .buf .kill { display: none !important; }
      /* Rows and session tabs move by their grip only (touch-drag.js): no system
         long-press lift, callout or text selection on them. */
      .window-tab, .session-tab { touch-action: manipulation; -webkit-user-drag: none; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
      .window-tab .pin:not(.on) { display: none !important; }
      .window-tab .pin.on { right: 44px; pointer-events: none; }
      .window-tab.has-more, .session-tab.has-more, .buf.has-more {
        padding-right: 48px; min-height: 44px; padding-top: 12px; padding-bottom: 12px;
      }
      .buf.has-more { padding-top: 6px; padding-bottom: 6px; }
      .buf.has-more:hover { padding-right: 48px; }
      .window-tab.has-more.has-pin { padding-right: 66px; }
      /* An ARMED item shows its hover controls at touch size, as a mouse
         hover does — a window row its pin and ×, a session tab, buffer, mark or capture
         its × — each a 44 px target between the name and the "⋯". Rename and the rest
         stay in the "⋯". */
      .window-tab.armed.has-pin { padding-right: 140px !important; }
      .session-tab.armed.has-kill, .buf.armed.has-more { padding-right: 96px !important; }
      .window-tab.armed .pin, .window-tab.armed .kill, .session-tab.armed .kill, .buf.armed .kill {
        display: flex !important; align-items: center; justify-content: center;
        top: -1px; bottom: -1px; height: auto; width: 44px; transform: none;
        border-radius: 0; pointer-events: auto; opacity: 1;
        z-index: 2;
      }
      .window-tab.armed .pin { right: 88px; }
      .window-tab.armed .kill, .session-tab.armed .kill, .buf.armed .kill { right: 44px; font-size: 22px; }
      .window-tab.armed .pin svg { width: 18px; height: 18px; }
    }
  `, STOPLIGHT_CSS, ALERT_CSS, GLOW_CSS, TIP_CSS, CONFIRM_CSS, SIDEBAR_COPY_CSS, ITEM_MENU_CSS, TILE_GRID_CSS];

  constructor() {
    super();
    this.layout = null;
    this.activePane = '';
    this.activeWindow = '';
    this._tip = new Tip(this);  // shared hover hint — see tooltip.js
    this._confirm = new ConfirmPopup(this);  // kill confirmations — see confirm-popup.js
    this._itemMenu = new ItemMenu(this);  // a row's actions on a touch screen — item-menu.js
    // Touch (tile-grid-view.js, item 233): the window lists are paged tile grids (one per
    // session list, _syncGrids), and the items around them (session tabs, clipboard
    // entries, captures and marks) take the same press rules through TapItems. On window
    // rows, session tabs, captures and clipboard entries a tap selects at once and a
    // touch-and-hold is the hover (armed), which a held finger slides from item to item;
    // the "+" entries keep tap to arm, tap to confirm.
    this._grids = new Map();       // session name → { host, node, plus, view }
    this._gridSpecs = new Map();   // session name → { node, plus } of the render under way
    this._taps = new TapItems({
      item: (path) => this._armItem(path),
      control: (path) => isRowControl(path),
      ignore: (path) => path.some((n) => n?.classList?.contains('tg-host')),
      elementFor: (key) => this._armEl(key),
      selectsOnTap: sidebarSelectsOnTap,
      arm: (key, el) => this._onArm(key, el, this._taps),
      confirm: (key, el) => this._onArmConfirm(key, el),
      disarm: (key) => this._onDisarm(key),
      anyArmed: () => !!this._armedKey,
      disarmAll: () => this._disarmAll(),
      outsideKeeps: (path) => inItemMenu(path),
    });
    // A tap on empty space closes the full-screen panel (empty-tap.js), as its ×.
    this._press = new PressKind();
    this.addEventListener('pointerdown', (e) => this._press.note(e), true);
    this.addEventListener('click', (e) => {
      if (!this.full || this.collapsed) return;
      const act = emptyTapAction({
        pointerType: this._press.type, path: e.composedPath(), host: this, active: !this.region,
        blanks: ['sidebar-content', 'full-head', 'tree', 'session-info', 'mode-row', 'mode-toggles',
          'section-empty', 'tree-empty', 'session-tabs', 'ro-note', 'clipboard', 'clip-h', 'buffers', 'marks', 'mtree',
          'mempty', 'note', 'csec-h', 'marks-h'],
      });
      if (act === 'close') this._closeFull();
    });
    // Collapsed is per-client viewport state (a reload restores YOUR collapse, it
    // must not leak to other browsers) → ClientStore, not the shared blob. With no
    // collapse of yours stored, a phone-width screen starts with the panel closed:
    // open, it would cover most of the terminal (phone-width.js).
    this.collapsed = initialSidebarCollapsed(clientStore.section('sidebar').collapsed);   // view-gate: the start, before any view
    // overlay (hover vs side-by-side) and pinned are shared sidebar prefs → the
    // shared StateStore. Read synchronously from its offline cache; a later remote
    // blob re-applies via the subscription below.
    const sb = stateStore.section('sidebar');
    this.overlay = sb.overlay !== false;   // default hover (float over the terminal)
    this.pinned = sb.pinned === true;      // default auto-hide
    this.region = false;
    this.hostProfile = null;
    this.hostSettings = [];
    // Which view: sessions-then-windows (default) or the flat all-windows tree.
    this.treeView = sb.tree === true;
    this.treeCollapsed = readCollapsed(sb);
    // Which view of the window list this view profile uses: this panel, or the bottom bar
    // (bottom-bar.js). Picking the bar closes the panel; picking side opens it.
    this.bottomBar = loadBottomBar();
    window.addEventListener(BOTTOM_BAR_EVENT, (e) => {
      this.bottomBar = !!e.detail?.on;
      this.collapsed = this.bottomBar;   // view-gate: the desktop's bottom bar setting (no host draws it)
      this.requestUpdate();
    });
    // Per-window override of which "how long" reading the duration badge shows
    // (see stoplight.js workBadgeModes()) — a plain Map, not a reactive property,
    // read-modify-render entirely inside _cycleBadgeMode(), which calls
    // requestUpdate() itself. Keyed by window id so it survives layout refreshes.
    this._badgeMode = new Map();
    // Kills accepted but not yet reflected in a layout push (see kill-pending.js).
    // A live Map, replaced rather than mutated on settle — the same lit identity
    // rule as treeCollapsed.
    this._killing = new Map();
    // Window id currently being renamed inline ('' = none).
    this.editingWindow = '';
    // Session name currently being renamed inline ('' = none).
    this.editingSession = '';
    this.editingCapture = '';
    this._editingCmd = '';
    // Set when an entry is added, so its editor opens once the layout carrying it
    // arrives — the add and the edit cannot be the same render.
    this._pendingEdit = '';
    // Drag-and-drop reorder state.
    this.draggingWindow = '';
    this.draggingWindowSession = '';
    this.dropIndex = -1;
    this.dropSession = '';
    this.dragOverSession = '';
    // Session-reorder drag state + the persisted webtmux-local session order (a list
    // of session names; unknown/new sessions fall through to the server's order).
    this.draggingSession = '';
    this.sessionDropTarget = '';
    this.sessionDropAfter = false;
    this._sessionOrder = readSessionOrder();
    // Re-apply shared sidebar prefs whenever another client (or the initial tmux
    // blob) changes them. Read-only apply — the StateStore `_applying` guard stops
    // these property writes from looping back into a patch.
    stateStore.subscribe(() => this._applySharedState());
    commonStore.subscribe(() => this._applySharedState());
    // Type-ahead search state: the live filter phrase (typing in the focused panel
    // narrows the list and previews the first match). It has no expiry — see
    // _typeahead — so this is emptied only by an explicit clear or a panel close.
    this._searchWords = [];
    // The view (window + logical session) that was active when the panel last took
    // keyboard focus — the "baseline" to restore if the browse is DISCARDED (Escape).
    // Arrow/type-ahead browsing switches the live view as a PREVIEW; Enter (or a
    // click into the terminal) ACCEPTS it, Escape reverts to this. Null = no browse
    // in progress. Captured in updated() on the collapsed→open transition.
    this._baseline = null;
    // Windows on screen in other split views. SplitManager updates it.
    this.elsewhereWindows = [];
    this.previewIds = [];
    this.previewWindow = '';
    this.previewSession = '';
    this.previewSource = '';
    this.paneWindow = '';
    this.paneSession = '';
    this.alerts = null;      // WorkAlerts.snapshot(), pushed by the SplitManager
    this.readOnly = false;   // set from the connect handshake (see write-guard.js)
    this._revealRow = '';    // pending revealWindow() scroll target
    this._revealSess = '';   // …and the session whose row it is (tree view)
    this._revealTries = 0;   // renders left to find it in before giving up
    // The captures, marks and clipboard below the windows (sidebar-copy.js).
    this.marks = [];
    this.captures = [];
    this.previewMarkId = '';
    this.paneCapture = '';
    this.focusedCapture = '';
    this.copyRev = 0;
    this._copy = new SidebarCopy(this);
    this._openTo = '';       // a list to put the keyboard in as the panel opens
    // --- auto-peek state (see peek()) -------------------------------------------
    this._peeking = false;      // on screen only because something just landed
    this._peekTag = '';         // what landed, shown on its section's heading
    this._peekKey = '';         // the row it landed in, lit for a moment
    this._peekTimer = null;     // the countdown to closing it again
    this._peekGlowTimer = null; // …to unlighting the row
    this._onOutside = null;     // the "anything else you do ends it" listener
    this._overlayOverride = null;  // the float/mount pref a peek is standing on
    this._unsubscribeCopy = copyBuffers.subscribe((reason) => {
      this.copyRev++;
      // A copy that reached the clipboard does NOT peek the panel or move its
      // highlight: the ring is there when you open it. One the browser REFUSED
      // (tmux's own yank in Safari has no gesture behind it) does, because the
      // amber row is the only sign ⌘V will not paste it — and the place to fix it.
      // The store reports the refusal as a second 'copy' with clipboardOk false
      // (its first notice is optimistic). Not on a touch screen: there the panel
      // covers the terminal, and split-manager.js shows a bubble instead.
      if (reason === 'copy' && copyBuffers.clipboardOk === false && !isCoarsePointer()) {
        this.peek({ tag: COPY_REFUSED_PEEK_TAG, key: copyBuffers.focusId });
      }
    });

    // The TerminalUnit that owns this sidebar sets `this.unit = <unit>` when it
    // binds, and pushes layout/activePane/activeWindow onto us directly (scoped —
    // no global event), so a split's N sidebars each reflect only their own unit.
    this.unit = null;
  }

  // A host's `sidebar` field changing, or the panel region coming or going, changes which float/pin values apply (hosted-sidebar.js).
  // The host's panelFull (full-panels.js) makes it a full-screen picker outside the region.
  willUpdate(changed) {
    // The first profile of a native host: open on the terminal, not on this panel (phone-width.js).
    if (changed.has('hostProfile') && this.hostProfile && !this._hostSeen) {
      this._hostSeen = true;
      if (hostFirstCollapse({ stored: clientStore.section('sidebar').collapsed, collapsed: this.collapsed,
                              region: this.region, peeking: this._peeking })) {
        this._quietCollapse = true;
        this.collapsed = true;   // view-gate: a host's first profile, before its first view
      }
    }
    if (changed.has('hostProfile') || changed.has('region')) {
      this._applyPlacement();
      this._full = panelFull(this.hostProfile, this.region);
    }
  }

  // Full screen (a host's panelFull, outside the panel region): see full-panels.js.
  get full() { return !!this._full; }

  // overlay/pinned from the saved settings, or forced to float + auto-hide.
  _applyPlacement(sb = stateStore.section('sidebar')) {
    const { overlay, pinned } = sidebarPlacement(sb, sidebarForced(this.hostProfile, this.region));
    // A peek is standing ON the float/mount value rather than changing it: what it
    // puts back when it ends is updated instead, so a remote blob arriving mid-peek
    // does not yank the panel into the flow and resize every terminal underneath it.
    if (this._overlayOverride) this._overlayOverride.overlay = overlay;
    else this.overlay = overlay;
    this.pinned = pinned;
  }

  // The list's rows are grid cells (item 233), so they cannot share a CSS track. Per
  // visual column (cells with the same left edge, on every page) the time slot is the
  // widest time now shown there, set as --tw on each row. Runs on every render (times
  // tick, rows come and go) and on every resize.
  _fitTimeCols() {
    for (const list of this.shadowRoot.querySelectorAll('.window-tabs')) {
      const rows = [...list.querySelectorAll('.tg-cell > .wrow:not(.plus-row)')];
      for (const r of rows) r.style.removeProperty('--tw');
      const cols = new Map();
      for (const r of rows) {
        const age = r.querySelector(':scope > .work-age');
        const w = age ? Math.ceil(age.getBoundingClientRect().width) : 0;
        const k = Math.round((r.parentElement || r).offsetLeft);
        const c = cols.get(k) || { w: 0, rows: [] };
        c.w = Math.max(c.w, w);
        c.rows.push(r);
        cols.set(k, c);
      }
      // The slot keeps a 6px gap from the tab when it has a time to show.
      for (const c of cols.values()) for (const r of c.rows) r.style.setProperty('--tw', (c.w ? c.w + 6 : 0) + 'px');
    }
  }

  updated(changedProperties) {
    if ((changedProperties.has('editingWindow') || changedProperties.has('editingSession') || changedProperties.has('editingCapture'))
        && !this.editingWindow && !this.editingSession && !this.editingCapture) this._stopRenameWatch();
    this._syncGrids();
    this._fitTimeCols();
    this._reapplyArm();
    // A layout push has landed: settle any pending-kill bars whose rows it no
    // longer draws (a kill, an unlink, or a rename — all of them remove the row,
    // and all of them settle harmlessly). Runs after the render the bar lingered
    // through, so a bar lives at most one push past the removal it waits for —
    // pushes arrive in bursts, so the difference is not visible.
    if (changedProperties.has('layout')) this._settleKills();
    // An entry just added by addCmd: open its editor as soon as the layout carrying
    // it arrives. The add and the edit cannot happen in one render — the entry does
    // not exist here until the server has stored it and pushed it back.
    if (this._pendingEdit && changedProperties.has('layout')) {
      const [session, idx] = this._pendingEdit.split('\u0000');
      if (this._menu(session).length > Number(idx)) {
        this._pendingEdit = '';
        this.startCmdEdit(session, Number(idx));
      }
    }
    // A pending "scroll to this row" from revealWindow, re-tried until the row shows
    // up (a cross-session reveal waits for the new session's window list to arrive).
    if (this._revealRow) this._scrollRevealIntoView();
    // Whatever is being PREVIEWED — a recents tab under the pointer, an Exposé tile,
    // a preview tile, ↑/↓ — marks a row here. The mark is no use below the fold, and
    // the panel is long now that the tree can list every window on the server, so
    // bring it into view. (block:'nearest' means a row already on screen doesn't
    // move, so this never fights your own scrolling.)
    if (changedProperties.has('previewWindow') || changedProperties.has('previewSession')) {
      this._scrollPreviewIntoView();
    }
    if (changedProperties.has('collapsed')) {
      if (this.collapsed) {
        // A section is the host's for one opening: closed, the panel shows everything
        // again the next time anything else opens it (the page's own chords included).
        if (this.section) this.section = null;
        this.classList.add('collapsed');
        this._stopCapturePoll();
        // A mark preview is put back with the list it came from.
        this.unit?.manager?.endMarkPreview?.();
        // A peek is over the moment the panel is shut, HOWEVER that happened — the
        // countdown, an outside click, the chord, or the SplitManager's
        // click-into-the-terminal rule, which sets `collapsed` directly and knows
        // nothing about peeks. Tearing down here is what stops a stale countdown or a
        // borrowed float pref outliving the panel that borrowed them.
        this._peeking = false;
        this._clearPeekTimer();
        this._unwatchOutside();
        this._restoreOverlay();
        // The panel is going away; any browse it was driving goes with it. A no-op
        // when the collapse came from dismissAccept/dismissDiscard (already settled).
        this.unit?.manager?.hover.cancel();
        // …and so does any unanswered kill question. The popup lives INSIDE this
        // panel, so a collapse would hide it mid-question while it still held the
        // keyboard and swallowed the next click somewhere off screen.
        this._confirm.close();
        // …and the filter. It no longer expires on its own, so without this a phrase
        // typed now would still be hiding rows when you reopened the panel later —
        // and the ✕ that clears it would be hidden along with everything else.
        this._resetSearch();
      } else {
        this.classList.remove('collapsed');
        // A peek deliberately does NOT take the keyboard: you are mid-copy in a pane,
        // and a panel that grabs focus to tell you the copy worked has interrupted
        // the very thing it was reporting on. It is opened for real if you reach for
        // it (_promotePeek).
        if (!this._peeking) this._opened();
      }
      this._openTo = '';
      // Persist collapse per-client (ephemeral, per-tab) so a reload restores it
      // without leaking to other browsers or thrashing the shared tmux blob. A peek
      // persists nothing: the panel was never opened, and a reload that restored it
      // would turn a two-second glance into a panel you now have to close. Nor does
      // the first render: that is the default, not a choice, and storing it would
      // pin a tab opened wide to an open panel after it is narrowed and reloaded.
      const first = changedProperties.get('collapsed') === undefined;
      // Nor does the panel region, which opens and closes it for the host.
      if (!this._peeking && !first && !this.region && !this._quietCollapse) clientStore.patchSection('sidebar', { collapsed: this.collapsed });
      this._quietCollapse = false;
      // Keep the toolbar's toggle icon in sync with our collapsed state.
      this.dispatchEvent(new CustomEvent('webtmux-sidebar-collapsed', {
        bubbles: true, composed: true, detail: { collapsed: this.collapsed, peek: this._peeking },
      }));
    }
    if (changedProperties.has('overlay')) {
      // Toggling in/out of flow changes #terminal's width; its ResizeObserver
      // re-fits xterm. A deferred fit() nudge covers the reflow timing.
      this.classList.toggle('overlay', this.overlay);
      setTimeout(() => { try { this.unit?.fit(); } catch (e) {} }, 80);
    }
    if (changedProperties.has('region')) this.classList.toggle('wt-panel-region', !!this.region);
    this.classList.toggle('wt-full', this.full);
    // Full screen and open: placed now, and kept placed while it stays open.
    if (this.full && !this.collapsed) {
      this._fullPlacer ??= new FullPlacer(() => this._placeFull());
      this._fullPlacer.start();
      this._placeFull();
    } else {
      this._fullPlacer?.stop();
    }
    if (changedProperties.has('collapsed') || changedProperties.has('overlay') || changedProperties.has('region')) {
      // Re-publish the occupied width for the PiP boundary — now, and again after
      // the width transition settles.
      this._publishSidebarWidth();
      setTimeout(() => this._publishSidebarWidth(), 240);
    }
  }

  // The panel is open for real: by a toggle, or a peek you reached for.
  _opened() {
    // Remember the view we're on BEFORE any browsing, so Escape can restore it.
    // (Enter / click-away keep whatever is previewed instead.)
    this._baseline = {
      windowId: this.activeWindow,
      session: this.layout?.sessionBase || this.layout?.sessionName || '',
    };
    // Opening the panel grabs keyboard focus so ↑/↓ navigate windows — or the
    // marks (⌃⌥G) or the clipboard (⌃⌥⇧=), when that is what opened it.
    // Not in the panel region: there it opens beside the terminals, which keep the
    // keyboard until the panel is tapped.
    // Full screen under a host's keyboard: the panel takes no focus (the host's keys
    // reach it through the bridge, full-panels.js), so the host's keyboard stays as it
    // was and the terminal under the list keeps its size.
    if (this._openTo) this._copy.focusZone(this._openTo);
    else if (!this.region && !this._fullNoFocus) this.focusPanel();
    if (this.section === 'marks') this._copy.revealCurrent();
    // …and starts warming capture buffers so window switches paint instantly.
    this._startCapturePoll();
  }

  firstUpdated() {
    // A resize refits the time slots and re-sizes the list grids (their room is the panel's).
    try {
      new ResizeObserver(() => {
        for (const g of this._grids.values()) this._sizeGrid(g);
        this._fitTimeCols();
      }).observe(this);
    } catch (e) { /* no observer: renders still refit */ }
    this._publishSidebarWidth();
    this._taps.attach(this.renderRoot);
    // Bound AFTER the tap items: the second tap's own click has run when the rename opens.
    this._unDoubleTap = bindDoubleTap(this.renderRoot, (path) => this._doubleTapItem(path));
  }

  // A double tap is a double-click: rename the window row or session tab (double-tap.js).
  // Full screen the list closes on the first tap, so there is no second one: the row's
  // "⋯" menu keeps Rename there.
  _doubleTapItem(path) {
    if (this.full || this.readOnly) return null;
    if (path.some((n) => n?.classList && (n.classList.contains('wt-more') || n.classList.contains('kill')
      || n.classList.contains('pin') || n.classList.contains('work-age') || n.classList.contains('wt-grip')
      || n.tagName === 'INPUT'))) return null;
    for (const n of path) {
      if (!n?.classList) continue;
      if (n.classList.contains('window-tab') && n.dataset.win) return { key: `w\n${n.dataset.win}`, run: () => this.startRename(n.dataset.win) };
      if (n.classList.contains('session-tab') && n.dataset.sname) return { key: `s\n${n.dataset.sname}`, run: () => this.startSessionRename(n.dataset.sname) };
      if (n.classList.contains('cap-row') && n.dataset.mark) return { key: `c\n${n.dataset.mark}`, run: () => this._copy.startRename(n.dataset.mark) };
    }
    return null;
  }

  // Expose the sidebar's occupied right-edge width as a :root CSS var so the
  // Picture-in-Picture box can treat an OPEN sidebar (side-by-side column or
  // popped-out overlay) as its right boundary — it offsets its right-corner
  // positions by this so it never overlaps the sidebar. 0 when collapsed/hidden.
  // Mounted, the same width also goes out as --wt-sidebar-dock-w: a right-docked
  // preview bar sits just inside it (see index.html).
  _publishSidebarWidth() {
    // A PEEK publishes nothing: it is a transient notice, like a tooltip, and having
    // the preview box scoot sideways and back on every copy is worse than letting a
    // two-second overlay pass in front of it.
    // Nor does the panel region: it is not on the right edge.
    // Nor full screen: it covers everything rather than taking an edge.
    const w = (this.collapsed || this._peeking || this.region || this.full) ? 0 : Math.round(this.getBoundingClientRect().width);
    try {
      const s = document.documentElement.style;
      s.setProperty('--wt-sidebar-w', w + 'px');
      s.setProperty('--wt-sidebar-dock-w', (this.overlay ? 0 : w) + 'px');
    } catch (e) {}
  }

  // ⌃⌥W and the toolbar's ☰. During a peek this is reaching FOR the panel — the
  // same as clicking into it — so the peek becomes a real open panel.
  toggleCollapsed() {
    if (this._peeking) { this._promotePeek(); return; }
    this.collapsed = !this.collapsed;   // view-gate: toggleCollapsed is gated
  }

  // The person's close of the panel (a pick that closes it, Enter, Escape, a tap into the
  // terminal, the chord with the keyboard already in the list). While a native host's view
  // decides which panel shows, the view gate turns this into the app's `closePanel` intent and
  // nothing changes here: the app's next view closes it (view-gate.js; worklist item 177: a
  // local close was undone by the next view, so the panel came back). Every close by a person
  // goes through here, never through `collapsed` directly (test/view-gate-writes.test.mjs).
  dismissPanel() {
    this.collapsed = true;   // view-gate: dismissPanel is gated
  }

  // The person's open of the panel by a chord (rename, reveal, kill, a section's chord): the
  // app's `openPanel` intent while its view decides, as dismissPanel.
  revealPanel() {
    this.collapsed = false;   // view-gate: revealPanel is gated
  }

  // ⌃⌥G ('marks') and ⌃⌥⇧= ('clip'): the panel with the keyboard in that list — or,
  // with the keyboard already there, the panel closed, pinned or not: the chord asks
  // for exactly that, unlike a click elsewhere, which a pin is there to ignore.
  toggleZone(zone) {
    if (this._peeking) this._promotePeek();
    if (this.collapsed) {
      this._openTo = zone;
      this.revealPanel();
      return;
    }
    if (this._copy.hasFocus(zone)) {
      this.dismissPanel();
      try { this.unit?.manager?.focusedView?.focus?.(); } catch (e) { /* nothing focusable */ }
      return;
    }
    this._copy.focusZone(zone);
  }

  // Close and hand the keyboard back to the view, with no browse to accept or undo
  // — the marks' and the clipboard's Escape. Pinned, the panel stays.
  dismissQuiet() {
    if (this.pinned && !this.region) { this.focusPanel(); return; }
    if (!this.region) this.dismissPanel();   // in the panel region it stays
    try { this.unit?.manager?.focusedView?.focus?.(); } catch (e) { /* nothing focusable */ }
  }

  // The clipboard's row for a copy buffer (SplitManager's pick of a clip item).
  selectBuffer(id) {
    this._copy.selectBuffer(id);
  }

  // ---- auto-peek ---------------------------------------------------------------
  //
  // A mark, a capture or a refused copy happens in a VIEW, and the list it lands in is
  // here. So it shows you the list for a moment, with the row it landed in lit.
  //
  // Four things make it a notice rather than an interruption:
  //
  //   IT ONLY EVER APPEARS WHEN IT WASN'T THERE. Already open — because you opened
  //   it, or pinned it — the panel only brings the row into view. It is never
  //   auto-collapsed, because it was never auto-shown.
  //
  //   IT ALWAYS FLOATS. Never mounted, whatever the pref says: mounting shrinks every
  //   terminal and reflows the tmux windows underneath, which is a real disturbance
  //   to charge for a glance. The pref is restored on the way out.
  //
  //   IT NEVER TAKES THE KEYBOARD. You are typing in a view; keep typing.
  //
  //   ANYTHING ELSE YOU DO ENDS IT EARLY. A keystroke, a click, a scroll, a touch —
  //   anywhere but in the panel — and it goes immediately.
  //
  // tag: what just happened, shown on the heading of its section ('marked',
  // 'buffer captured', 'not on the clipboard'). key: the row it landed in.
  peek({ tag = '', key = '' } = {}) {
    this._peekTag = tag;
    this._lightRow(key);
    if (this.region) return;   // the panel region shows one panel, picked by the host
    if (!peeksAlone(this.hostProfile)) {
      // The host's view decides what shows (item 164): it is told, and says it briefly.
      const win = globalThis;
      if (tag && typeof win.dispatchEvent === 'function' && typeof win.CustomEvent === 'function') {
        win.dispatchEvent(new win.CustomEvent('webtmux-host-peek', { cancelable: true, detail: { tag } }));
      }
      return;
    }
    if (!this.collapsed && !this._peeking) return;   // already on screen for real
    if (this._peeking) { this._armPeekTimer(); return; }   // a second one re-arms it
    this._peeking = true;
    this._overlayOverride = { overlay: this.overlay };
    this.overlay = true;
    this.collapsed = false;   // view-gate: a peek, only where no host draws the sidebar's button (peeksAlone)
    this._armPeekTimer();
    this._watchOutside();
  }

  // Light the row something landed in, and bring it into view.
  _lightRow(key) {
    this._peekKey = key || '';
    clearTimeout(this._peekGlowTimer);
    this._peekGlowTimer = setTimeout(() => { this._peekKey = ''; this.requestUpdate(); }, PEEK_MS);
    this.requestUpdate();
    if (!key) return;
    this.updateComplete.then(() => {
      const k = CSS.escape(key);
      this.renderRoot.querySelector(`[data-mark="${k}"], [data-buf="${k}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  }

  // Engagement: you reached for the panel while it was peeking, so it stops being a
  // notice and becomes an open panel — countdown cancelled, persisted as open. The
  // float override stays until it closes: snapping back into the flow under a
  // pointer already moving toward a row would move the row out from under it.
  _promotePeek() {
    if (!this._peeking) return;
    this._peeking = false;
    this._clearPeekTimer();
    this._unwatchOutside();
    clientStore.patchSection('sidebar', { collapsed: false });
    this._opened();
    this._publishSidebarWidth();
    this.requestUpdate();   // drop the peek tag — this is a real panel now
  }

  // Close a peek. The teardown lives in updated()'s collapse branch, which every
  // other way of shutting the panel also goes through.
  _endPeek() {
    if (this._peeking) this.collapsed = true;   // view-gate: a peek's end (peeksAlone)
  }

  // Put the float/mount pref back. Also called when a PROMOTED peek is closed
  // normally, which is why it does not live inside _endPeek.
  _restoreOverlay() {
    if (!this._overlayOverride) return;
    const { overlay } = this._overlayOverride;
    this._overlayOverride = null;
    this.overlay = overlay;
  }

  _armPeekTimer() {
    this._clearPeekTimer();
    this._peekTimer = setTimeout(() => { this._peekTimer = null; this._endPeek(); }, PEEK_MS);
  }

  _clearPeekTimer() {
    if (this._peekTimer) { clearTimeout(this._peekTimer); this._peekTimer = null; }
  }

  // Capture-phase and PASSIVE: this only ever watches. A peek must not swallow the
  // keystroke or the click that dismissed it.
  _watchOutside() {
    if (this._onOutside) return;
    this._onOutside = (e) => {
      const inside = typeof e.composedPath === 'function' && e.composedPath().includes(this);
      if (inside) this._promotePeek();
      else this._endPeek();
    };
    for (const type of ['keydown', 'mousedown', 'wheel', 'touchstart']) {
      window.addEventListener(type, this._onOutside, { capture: true, passive: true });
    }
  }

  _unwatchOutside() {
    if (!this._onOutside) return;
    for (const type of ['keydown', 'mousedown', 'wheel', 'touchstart']) {
      window.removeEventListener(type, this._onOutside, { capture: true });
    }
    this._onOutside = null;
  }

  // Pointing at a peeking panel holds it open — you are reading it. Leaving
  // restarts the countdown.
  _peekHover(over) {
    if (!this._peeking) return;
    if (over) this._clearPeekTimer();
    else this._armPeekTimer();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._stopRenameWatch?.();
    this._fullPlacer?.stop();
    this._taps.detach();
    for (const e of this._grids.values()) e.view.destroy();
    this._grids.clear();
    this._unDoubleTap?.();
    this._unsubscribeCopy?.();
    this._clearPeekTimer();
    clearTimeout(this._peekGlowTimer);
    this._unwatchOutside();
    this._stopCapturePoll();
    this._tip.dispose();
    this._confirm.dispose();
    this._itemMenu.dispose();
  }

  // While the panel is open, keep this focused region's capture buffers warm so
  // optimistic paint always has something fresh to blit: one refresh after 2s,
  // then every 5s. The shared client debounce + server freshness TTL keep this
  // from stampeding tmux even when the Exposé overlay is polling concurrently
  // (both drive the SAME CaptureCache).
  _startCapturePoll() {
    this._stopCapturePoll();
    this._captureWarmTimer = setTimeout(() => {
      this.unit?.captureCache?.request('all');
      this._captureInterval = setInterval(() => this.unit?.captureCache?.request('all'), 5000);
    }, 2000);
  }

  _stopCapturePoll() {
    if (this._captureWarmTimer) { clearTimeout(this._captureWarmTimer); this._captureWarmTimer = null; }
    if (this._captureInterval) { clearInterval(this._captureInterval); this._captureInterval = null; }
  }

  // Does not run while a host forces float + auto-hide (the button is not drawn).
  // Through the settings registry (settings/sidebar.js), the one writer a host's
  // setSetting uses too; the store subscription brings the value back here.
  toggleOverlay() {
    if (sidebarForced(this.hostProfile, this.region)) return;
    // The two useful pairs are mount + pin and float + auto hide, so the choice also
    // sets the closing default; Settings' "Closing" overrides it for the other two.
    const toMount = this.overlay;
    settings.set('sidebar.overlay', toMount ? 'mount' : 'float');
    settings.set('sidebar.pinned', toMount ? 'pin' : 'auto');
  }

  // Pull the shared sidebar prefs (overlay/pinned) and the session order out of the
  // StateStore into our reactive props. Called on construct and on every remote
  // change (another client wrote, or the first tmux blob arrived).
  _applySharedState() {
    const sb = stateStore.section('sidebar');
    this._applyPlacement(sb);
    this.treeView = sb.tree === true;
    this.treeCollapsed = readCollapsed(sb);
    this._sessionOrder = readSessionOrder();
    this.requestUpdate();
  }

  // Flip between the two views. Durable (StateStore → @wt_state), so it survives a
  // reload, a reconnect and a webtmux restart, and every browser on this tmux server
  // agrees on which view the sidebar is in. Any in-progress type-ahead is dropped:
  // the phrase FILTERS in the tree and merely SELECTS in the list, so carrying it
  // across would silently change what it was doing.
  toggleTree() {
    settings.set('sidebar.tree', this.treeView ? 'session' : 'all');
    this._resetSearch();
    this.focusPanel();
  }

  // Fold a session's windows away in the tree view (the twisty, or ←/→). Persisted
  // with the view itself — a session you folded away should still be folded away
  // tomorrow, or it isn't really out of the way.
  toggleSessionCollapsed(name) {
    const next = new Set(this.treeCollapsed || []);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    this.treeCollapsed = next;                       // new identity => lit re-renders
    stateStore.patchSection('sidebar', { treeCollapsed: [...next] });
  }

  _isCollapsed(name) {
    return !!(this.treeCollapsed && this.treeCollapsed.has(name));
  }


  // The sidebar keeps only the controls that shape the PANEL itself (what it lists,
  // hover vs side-by-side, pinned). Action buttons — split-add, Exposé,
  // Picture-in-Picture, scroll mode, keyboard shortcuts — live on the toolbar, and
  // closing a view is the ✕ on that view's own header strip (region-head.js).
  modeRow() {
    // The three panel toggles share one row. They were full-width stacked buttons whose
    // labels spelled out the whole state ("▣ Hover over terminal", "📌 Pinned (stays
    // open)"), which cost rows at the top of a panel whose actual job is the window
    // list. Each is now a segmented two-option button that names BOTH states and lights
    // the current one, so it reads as a state rather than as a command; the full
    // explanation lives in the shared hint (the same ~600ms tooltip the stoplight dots
    // use, so a hover here doesn't answer more slowly than a hover there).
    // A host's `sidebar: 'floating'`: no keystroke hint, and no float|mount
    // switch while those are forced — they would show a setting that does not apply.
    // No hint in the panel region either (hosted-sidebar.js).
    // Nor in the panel region, where they do nothing (the sidebar fills the panel);
    // the settings registry reports them applies: false there (placementReason).
    const forced = !showsPlacementSwitches(this.hostProfile, this.region);
    // A host that draws the sidebar's settings (hostSettings 'sidebar'): none of the
    // switches, and no hint on touch.
    const hosted = this._hostedSettings;
    const hint = showsToggleHint(this.hostProfile, this.region) && (!hosted || keyHints());
    if (hosted && !hint) return '';
    return html`
      <div class="mode-row">
        ${!hint ? '' : html`<div class="shortcut-hint">Toggle panel: <kbd>${MOD_KEYS[0]}</kbd>+<kbd>${MOD_KEYS[1]}</kbd>+<kbd>W</kbd></div>`}
        ${hosted ? '' : html`<div class="mode-toggles">
          <button
            class="mode-btn seg"
            aria-pressed=${this.treeView ? 'true' : 'false'}
            @mouseenter=${(e) => this._tip.enter(e, 'What the panel lists.\n'
              + `▸ ${this.treeView ? 'all windows' : 'this session'} — ${this.treeView
                ? 'every session on the server, its windows beneath it (tmux’s prefix+w tree)'
                : "the session list, with the current session’s windows below it"}\n`
              + `Click for ${this.treeView ? 'this session' : 'all windows'}. Drag, rename, kill and type-ahead work the same in both.`)}
            @mouseleave=${() => this._tip.leave()}
            @click=${this.toggleTree}
          >
            <span class=${this.treeView ? '' : 'on'}>session</span><span class=${this.treeView ? 'on' : ''}>all</span>
          </button>
          ${forced ? '' : html`<button
            class="mode-btn seg"
            aria-pressed=${this.overlay ? 'true' : 'false'}
            @mouseenter=${(e) => this._tip.enter(e, 'How the panel shares space with the terminal.\n'
              + `▸ ${this.overlay ? 'float' : 'mount'} — ${this.overlay
                ? 'floating OVER the terminal; the terminal keeps its full width'
                : 'MOUNTED beside the terminal, which shrinks to make room'}\n`
              + `Click for ${this.overlay ? 'mount (and stays open until closed)' : 'float (and closes after a click in the terminal or a pick)'}. Settings > Closing changes that on its own.`)}
            @mouseleave=${() => this._tip.leave()}
            @click=${this.toggleOverlay}
          >
            <span class=${this.overlay ? 'on' : ''}>float</span><span class=${this.overlay ? '' : 'on'}>mount</span>
          </button>`}
        </div>`}
      </div>
    `;
  }

  // A native host draws the sidebar's settings (hostSettings has 'sidebar').
  get _hostedSettings() {
    return Array.isArray(this.hostSettings) && this.hostSettings.includes('sidebar');
  }

  // The foot of the panel: side | bottom, which view of the window list this view
  // profile uses (bottom-bar.js). Same segmented look as the toggles at the top. Picking bottom closes this
  // panel and shows the bar; the bar's own "Side" button comes back.
  viewRow() {
    if (this._hostedSettings) return '';
    return html`
      <div class="mode-toggles view-row">
        <button
          class="mode-btn seg"
          aria-pressed=${this.bottomBar ? 'true' : 'false'}
          @mouseenter=${(e) => this._tip.enter(e, 'Where the window list lives, for this view profile.\n'
            + `▸ ${this.bottomBar ? 'bottom' : 'side'} — ${this.bottomBar
              ? 'a bar along the foot of the page: window tabs plus touch-sized ^B, split and new-window keys'
              : 'this panel'}\n`
            + `Click for ${this.bottomBar ? 'this panel' : 'the bottom bar (its Side button comes back here)'}.`)}
          @mouseleave=${() => this._tip.leave()}
          @click=${() => { this._tip.leave(); settings.set('sidebar.bottomBar', this.bottomBar ? 'side' : 'bottom'); }}
        >
          <span class=${this.bottomBar ? '' : 'on'}>side</span><span class=${this.bottomBar ? 'on' : ''}>bottom</span>
        </button>
      </div>
    `;
  }

  render() {
    if (!this.layout) {
      return html`
        <div class="sidebar-content" tabindex="0" @keydown=${this.onKeyDown}>
          ${this.modeRow()}
          <h3>tmux</h3>
          <p style="color: var(--wt-c-666666, #666); font-size: 16px;">Connecting...</p>
        </div>
      `;
    }

    return html`
      <div
        class="sidebar-content"
        tabindex=${this._fullNoFocus ? nothing : '0'}
        @keydown=${this.onKeyDown}
        @mouseenter=${() => this._peekHover(true)}
        @mouseleave=${() => this._peekHover(false)}
      >
      ${this._fullHead()}
      ${this._shows('windows') ? this.modeRow() : ''}
      ${this._shows('windows') ? (this.treeView ? this.renderTree() : this.renderSessionView()) : ''}
      ${this._shows('windows') ? renderServicesGroup(this) : ''}
      ${this.section === 'marks' ? this._copy.renderMarksSection(this._copy.groups(), { alone: true }) : ''}
      ${this.section === 'clipboard' ? this._clipboardEmpty() : ''}
      ${this._shows('clipboard') ? this._copy.renderClipboard() : ''}
      ${this.section ? '' : this.viewRow()}
      </div>
      <!-- The shared hover hint. position:fixed, so it can sit last and still land
           anywhere on screen; it escapes the panel's own overflow-y clip. -->
      <div class="wt-tip"></div>
      <!-- The kill confirmation, positioned at whichever × asked. Same reason it
           sits last and is position:fixed; its contents are built imperatively so
           this element is stable across re-renders. -->
      <div class="wt-confirm"></div>
      <!-- A row's "⋯" menu on a touch screen (item-menu.js); stable for the same reason. -->
      <div class="wt-imenu"></div>
    `;
  }

  // ---- tap to arm (touch) — tile-grid-view.js (the list grids, TapItems) -----------
  //
  // On a touch screen a window row, a session tab, a clipboard buffer, a mark or a
  // capture selects on a tap; a touch-and-hold is its hover (armed): the item is
  // outlined, its preview shows at once (a window in the focused view, a buffer or mark
  // over it), its hint says what a tap does, and all of it stays; a held finger slides
  // the hover from item to item, and its lift lets it go. A "+" entry arms on a tap and
  // runs on a second. Its "⋯", pin and × act as before; a tap anywhere else or Escape
  // puts it back. One armed item in the panel (_armedKey), whichever binding armed it.

  // Is a tap holding an item armed? (preview-dismiss.js leaves its preview to us.)
  tapArming() { return !!this._armedKey; }

  // The armable item a touch landed on, as { key, el }.
  _armItem(path) {
    for (const n of path) {
      if (!n?.dataset || !n.classList) continue;
      const k = this._armKeyOf(n);
      if (k) return { key: k, el: n };
    }
    return null;
  }

  _armKeyOf(n) {
    if (n.classList.contains('window-tab') && n.dataset.win) return `w\n${n.dataset.sess || ''}\n${n.dataset.win}`;
    if (n.classList.contains('session-tab') && n.dataset.sname) return `s\n${n.dataset.sname}`;
    if (n.dataset.plus) return `p\n${n.dataset.plus}`;
    if (n.dataset.add) return `a\n${n.dataset.add}`;
    if (n.classList.contains('buf') && n.dataset.mark) return `m\n${n.dataset.mark}`;
    if (n.classList.contains('buf') && n.dataset.buf) return `b\n${n.dataset.buf}`;
    return '';
  }

  // The element for a key now (a render may have replaced it).
  _armEl(key) {
    for (const el of this.renderRoot?.querySelectorAll('[data-win], [data-sname], [data-plus], [data-add], [data-mark], [data-buf]') || []) {
      if (this._armKeyOf(el) === key) return el;
    }
    return null;
  }

  _onArm(key, el, from = null) {
    this._armedKey = key;
    // One armed item in the whole panel: the other bindings forget theirs.
    if (from !== this._taps) this._taps.forget();
    for (const e of this._grids.values()) if (e.view !== from) e.view.disarm();
    for (const x of this.renderRoot.querySelectorAll('.armed')) x.classList.remove('armed');
    this._removeGrips();
    el.classList.add('armed');
    const [kind, a, b] = key.split('\n');
    this._addGrip(el, kind);
    const mgr = this.unit?.manager || this._copy?.mgr;
    // One preview at a time: whatever was up for the last item goes.
    mgr?.endItemPreview?.();
    if (kind === 'w') {
      mgr?.hover?.enter(b, a || this._ownSession(), null, SOURCE.SIDEBAR, { immediate: true });
    } else if (kind === 'm') {
      mgr?.previewItem?.(this._copy.rowItem(a), { immediate: true });
    } else if (kind === 'b') {
      const entry = copyBuffers.entries.find((e) => `${e.id}` === a);
      if (entry && entry.text) mgr?.previewItem?.(armClipItem(entry.id, { text: entry.text }), { immediate: true });
    } else {
      mgr?.hover?.cancel?.();
    }
    // A clip's preview is the card over the pane, with its own label: no hint under the row,
    // where it would cover the clips the finger is about to slide onto.
    if (kind !== 'b') this._tip.show(el, this._armTip(kind, a, b, el));
  }

  _onDisarm(key) {
    this._armedKey = '';
    if (!this._touchDrag) this._removeGrips();
    for (const x of this.renderRoot?.querySelectorAll('.armed') || []) x.classList.remove('armed');
    this._tip.leave();
    const kind = key.split('\n')[0];
    const mgr = this.unit?.manager || this._copy?.mgr;
    if (kind === 'w') mgr?.hover?.cancel?.();
    else mgr?.endItemPreview?.();
  }

  // Disarm whatever is armed, in every binding, and end its hover.
  _disarmAll() {
    const k = this._armedKey;
    this._forgetArm();
    if (k) this._onDisarm(k);
  }

  // The bindings forget the armed item (its hover is handled by the caller).
  _forgetArm() {
    this._taps.forget();
    for (const e of this._grids.values()) e.view.disarm();
  }

  _onArmConfirm(key, el) {
    this._onDisarmVisual();
    const kind = key.split('\n')[0];
    // A window's preview is what its click commits; any other item's preview goes.
    if (kind !== 'w') (this.unit?.manager || this._copy?.mgr)?.endItemPreview?.();
    el.click();
  }

  _onDisarmVisual() {
    this._armedKey = '';
    this._removeGrips();
    for (const x of this.renderRoot?.querySelectorAll('.armed') || []) x.classList.remove('armed');
    this._tip.leave();
  }

  // A render rewrites the items' classes: put the outline back, or let go when the item
  // is gone.
  _reapplyArm() {
    const key = this._armedKey;
    if (!key) return;
    const el = this._armEl(key);
    if (!el) { this._disarmAll(); return; }
    if (!el.classList.contains('armed')) el.classList.add('armed');
    this._addGrip(el, key.split('\n')[0]);
  }

  // An armed window row or session tab carries a grip: a finger on it drags the item
  // exactly as a mouse does (touch-drag.js) — reorder, or a row onto a session to link.
  _addGrip(el, kind) {
    if ((kind !== 'w' && kind !== 's') || this.readOnly || el.querySelector(':scope > .wt-grip')) return;
    const g = document.createElement('span');
    g.className = 'wt-grip';
    g.setAttribute('role', 'button');
    g.setAttribute('aria-label', 'Drag to move');
    bindGrip(g, el, {
      // A tap on the grip is a tap on the armed item: it confirms.
      tap: () => { const key = this._armedKey; if (!key) return; this._forgetArm(); this._onArmConfirm(key, el); },
      start: () => { this._tip.leave(); this._touchDrag = true; },
      onEnd: () => { this._touchDrag = null; this._disarmAll(); this._removeGrips(); },
    });
    el.prepend(g);
  }

  _removeGrips() {
    for (const g of this.renderRoot?.querySelectorAll('.wt-grip') || []) g.remove();
  }

  // What an armed item says: its name, then what a second tap does.
  _armTip(kind, a, b, el) {
    const name = (el.querySelector('.btext')?.textContent || el.textContent || '')
      .replace(/[×⋯📌]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
    // The words match the preview's own label (index.html, data-preview-how="touch"):
    // "select again to …, tap anywhere else to dismiss".
    const more = 'pin, × and "⋯" act on it';
    const off = 'tap anywhere else to dismiss';
    if (kind === 'w') return `${name}\n\nPreview — tap to switch${this.full ? ' (and close the list)' : ''}, ${off} · ${more} · drag the dots to move it`;
    if (kind === 's') return `session ${a}\n\nTap to switch to it, ${off} · × and "⋯" act on it · drag the dots to move it`;
    if (kind === 'a') return name;
    if (kind === 'p') return `${name}\n\nSelect again to open a new window with this command, ${off} · "⋯" to edit`;
    if (kind === 'm') return `${name}\n\nPreview — tap to keep it, ${off} · slide to preview the next · × and "⋯" act on it`;
    return `${name}\n\nPreview — select again to put it on the clipboard, ${off} · × and "⋯" act on it`;
  }

  // A row's touch "⋯" (item-actions.js): a span, as the × is, because the row is a
  // <button> and buttons do not nest. `actions` is called when it opens, so the menu
  // says what the row is at that moment.
  _more(label, title, actions) {
    return html`<span
      class="wt-more row-more"
      role="button"
      aria-label=${label}
      aria-haspopup="menu"
      @click=${(e) => { e.stopPropagation(); this.openRowMenu(e.currentTarget, title, actions()); }}
      @dblclick=${(e) => e.stopPropagation()}
      @mousedown=${(e) => e.stopPropagation()}
    >⋯</span>`;
  }

  openRowMenu(anchor, title, actions) {
    this._tip.leave();
    // A tap's compat mouseenter may have started the row's preview: put it away, or
    // the next tap (on the menu) would only dismiss it (preview-dismiss.js).
    this.endPreview();
    this._copy?.mgr?.leaveItem?.();
    this._itemMenu.show(anchor, { title, actions });
  }

  // The actions of a session tab, and of a window row: what the hover controls do,
  // plus rename (a double-click otherwise).
  _sessionActions(name) {
    return [
      { key: 'rename', label: 'Rename', run: () => this.startSessionRename(name) },
      { key: 'kill', label: 'Kill session', note: 'and all its windows', danger: true,
        run: (a) => this.killSession(name, a) },
    ];
  }

  _windowActions(win) {
    const on = this._isPinned(win);
    return [
      { key: 'pin', label: on ? 'Unpin' : 'Pin', note: on ? 'take it off the pinned bar' : 'keep it on the pinned bar',
        run: () => this.togglePreviewPin(win) },
      { key: 'rename', label: 'Rename', run: () => this.startRename(win.id) },
      { key: 'kill', ...this._windowKillWords(win), danger: true, run: (a) => this.killWindow(win, a) },
    ];
  }

  // ---- the default view: the session list, then THIS session's windows ----------
  renderSessionView() {
    // The server already hides the ephemeral per-region web-* grouped sessions
    // and marks Active by GROUP (so a split viewing "services" through web-abc
    // marks the services tab active); the client filter is belt-and-braces.
    const sessions = this._sessionList();
    const own = this._ownSession();
    // One node, so the window list below is rendered by exactly the same code the
    // tree uses — same rows, same drag semantics, same ×. Its windows are the
    // FILTERED ones: typing narrows this list exactly as it narrows the tree.
    const node = { name: own, windows: this._rows() };
    this._placed = null;   // the tree's: captures and marks beneath their windows

    return html`
      <h3>Sessions</h3>
      <div class="session-tabs">
        ${sessions.map(sess => sess.name === this.editingSession
          ? html`
            <input
              class="session-edit"
              .value=${sess.name}
              @keydown=${(e) => this.onSessionRenameKey(e, sess.name)}
              @paste=${(e) => this.onNamePaste(e)}
              @blur=${(e) => this.commitSessionRename(e, sess.name)}
              @click=${(e) => e.stopPropagation()}
            >`
          : html`
          <button
            data-sname=${sess.name}
            class="session-tab has-kill has-more ${sess.active ? 'active' : ''} ${sess.name === this.dragOverSession ? 'link-target' : ''} ${sess.name === this.draggingSession ? 'sdragging' : ''} ${sess.name === this.sessionDropTarget ? (this.sessionDropAfter ? 'sdrop-after' : 'sdrop-before') : ''}"
            draggable="true"
            @click=${() => this.pickSession(sess.name)}
            @dblclick=${() => this.startSessionRename(sess.name)}
            @dragstart=${(e) => this.onSessionDragStart(e, sess.name)}
            @dragend=${() => this.onSessionDragEnd()}
            @dragover=${(e) => this.onSessionDragOver(e, sess.name)}
            @dragleave=${() => this.onSessionDragLeave(sess.name)}
            @drop=${(e) => this.onSessionDrop(e, sess.name)}
            title="Click to switch · double-click to rename · drag to reorder · drop a window here to link it"
          >
            ${sess.name}<span class="win-count">(${sess.windows})</span><span
              class="kill"
              aria-label="Kill session ${sess.name}"
              title="Kill session ${sess.name} and all its windows — ends their processes"
              @click=${(e) => { e.stopPropagation(); this.killSession(sess.name, e.currentTarget); }}
            >×</span>${this._more(`Actions for session ${sess.name}`, `session ${sess.name}`, () => this._sessionActions(sess.name))}
          </button>
        `)}
        <button class="session-tab" title="New session" @click=${() => this.newSession()}>+</button>
      </div>

      <h3>Windows</h3>
      ${this._filterChip()}
      ${node.windows.length ? '' : html`<div class="tree-empty">No window matches that.</div>`}
      ${this.renderWindowList(node, { plus: true })}

      <div class="session-info">
        Session: ${this.layout.sessionBase || this.layout.sessionName}<br>
        ${this.layout.windows?.length || 0} windows
        ${this._roNote()}
      </div>

      ${this._shows('marks') ? this._copy.renderMarksSection(this._copy.groups()) : ''}
    `;
  }

  // ---- the new-window menu -----------------------------------------------------
  // One "+" per command the session offers, captioned with what it starts. Replaces
  // the single "+" that always produced a bare prompt, and the session-level field
  // that could only describe ONE command — a session holds windows that do the same
  // KIND of thing, but rarely only one kind.
  //
  // The menu lives on the tmux session (@wt_newcmds), so it is shared by every
  // client, outlives the tab, and can be declared by scripts/stack.sh.
  // The "+" entries are cells of the list's grid, in its "Create New Windows" section
  // (the section's header is the old row's heading): one per command, then "Add new
  // start command".
  _plusEntry(node, i) {
    const menu = this._menu(node.name);
    const entry = menu[i];
    if (!entry) return nothing;
    return html`<div class="wrow plus-row">${this._editingCmd === this._cmdKey(node.name, i)
      ? html`
        <input
          class="cmd-edit"
          .value=${entry.cmd}
          placeholder="command to run in the new window \u2014 empty for a plain shell"
          @keydown=${(e) => this.onCmdKey(e, node.name, i)}
          @blur=${(e) => this.commitCmd(e, node.name, i)}
          @click=${(e) => e.stopPropagation()}
        >`
      : html`
      <button
        class="window-tab ${this._dropLine(node, node.windows.length) && i === 0 ? 'drop-before' : ''} ${this.readOnly ? '' : 'has-more'}"
        data-plus=${`${node.name}\n${i}`}
        title=${describeEntry(entry, node.name)}
        @click=${() => this.newWindow(node.name, i)}
        @dblclick=${() => this.startCmdEdit(node.name, i)}
      >+ ${displayName(entry)}${this.readOnly || menu.length < 2 ? '' : html`<span
          class="kill"
          aria-label="Remove this + from ${node.name}"
          title="Remove this + (does not touch any window)"
          @click=${(e) => { e.stopPropagation(); this.removeCmd(node.name, i); }}
        >\u00d7</span>`}${this.readOnly ? '' : this._more(`Actions for + ${displayName(entry)}`, `+ ${displayName(entry)}`, () => [
          { key: 'edit', label: 'Edit command', run: () => this.startCmdEdit(node.name, i) },
          menu.length < 2 ? null
            : { key: 'remove', label: 'Remove this +', note: 'does not touch any window', danger: true, run: () => this.removeCmd(node.name, i) },
        ])}</button>`}</div>`;
  }

  _plusAdd(node) {
    if (this.readOnly) return nothing;
    return html`<div class="wrow plus-row"><button
      class="window-tab plus-add"
      data-add=${node.name}
      title="Add another + to ${node.name}, with its own command"
      @click=${() => this.addCmd(node.name)}
    >Add new start command</button></div>`;
  }

  // This session's menu, from the layout push. menuFor supplies the single plain
  // "+" for a session that has no menu, so the row is never empty.
  _menu(name) {
    const sess = (this.layout?.sessions || []).find((x) => x.name === name);
    return menuFor(sess);
  }

  // Editing is keyed by (session, index) rather than by index alone: the tree view
  // draws a plus row under EVERY session, and an index-only key would open the
  // editor on all of them at once.
  _cmdKey(session, index) { return `${session}\u0000${index}`; }

  startCmdEdit(session, index) {
    if (this.readOnly) return;
    this._editingCmd = this._cmdKey(session, index);
    this.requestUpdate();
    // Focus after lit has swapped the button for the input.
    this.updateComplete.then(() => {
      const el = this.renderRoot?.querySelector('.cmd-edit');
      if (el) { el.focus(); el.select(); }
    });
  }

  onCmdKey(e, session, index) {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.currentTarget.blur(); // commit through the one path, rather than twice
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      this._editingCmd = '';   // discard before the blur handler can commit
      e.currentTarget.blur();
      this.requestUpdate();
      return;
    }
    // Everything else is the user typing a command line; the sidebar's own key
    // handling (type-ahead filter, arrow navigation, single-letter shortcuts) must
    // not see it.
    e.stopPropagation();
  }

  commitCmd(e, session, index) {
    if (this._editingCmd !== this._cmdKey(session, index)) return; // cancelled
    const next = e.currentTarget.value;
    this._editingCmd = '';
    const menu = this._menu(session);
    if (index < menu.length && next === menu[index].cmd) { this.requestUpdate(); return; }
    this._sendMenu(session, withCmdAt(menu, index, next));
  }

  removeCmd(session, index) {
    if (this.readOnly) return;
    this._sendMenu(session, withoutIndex(this._menu(session), index));
  }

  addCmd(session) {
    if (this.readOnly) return;
    const menu = withAppended(this._menu(session));
    this._sendMenu(session, menu);
    // Open the new entry's editor as soon as the layout carrying it arrives — an
    // added "+" with no command is only useful if you can say what it runs.
    this._pendingEdit = this._cmdKey(session, menu.length - 1);
  }

  // One message per edit: the whole menu, replaced. A per-entry protocol would
  // need the server to reconcile two lists and could leave a half-applied menu.
  _sendMenu(session, menu) {
    // A single empty entry is what a session with NO menu already shows, so store
    // nothing rather than something indistinguishable from nothing.
    this.unit?.setSessionCmds(session, isDefaultMenu(menu) ? [] : menu);
    this.requestUpdate();
  }

  // The one line that explains a sidebar full of inert rows.  // The one line that explains a sidebar full of inert rows. Sits in the footer
  // both views already render, so neither view has to grow a banner.
  _roNote() {
    if (!this.readOnly) return '';
    return html`<span class="ro-note">Read-only server (started without -w) — windows and
      sessions can be watched here, not changed.</span>`;
  }

  // ---- the flat view: every session on the server, its windows beneath it -------
  //
  // The tree is built fresh each render from the server-wide directory that already
  // rides every layout push (layout.allWindows), so it costs no extra tmux traffic —
  // the data was there all along, only the current session's slice of it was shown.
  renderTree() {
    const tree = this._tree();
    const total = tree.reduce((n, s) => n + s.windows.length, 0);
    // Each window's captures and marks go beneath its row (the first, for a window
    // linked into two sessions); those whose window has no row on screen — folded
    // away, filtered out, or closed — are listed below the tree.
    // The windows section alone (sidebar-sections.js): no captures or marks at all.
    const { placed, rest } = this._shows('marks')
      ? placeGroups(this._copy.groups(), flattenTree(tree, this.treeCollapsed))
      : { placed: new Map(), rest: [] };
    this._placed = this._shows('marks') ? placed : null;
    return html`
      <h3>All windows</h3>
      ${this._filterChip()}
      <div class="tree">
        ${tree.map((node) => this.renderTreeSession(node))}
        ${tree.length ? '' : html`<div class="tree-empty">No window matches that.</div>`}
        <button class="session-tab tree-new" title="New session" @click=${() => this.newSession()}>+ New session</button>
      </div>

      <div class="session-info">
        Session: ${this.layout.sessionBase || this.layout.sessionName}<br>
        ${tree.length} session${tree.length === 1 ? '' : 's'} · ${total} window${total === 1 ? '' : 's'}${
          this._searchWords.length ? ' matching' : ''}
        ${this._roNote()}
      </div>

      ${this._shows('marks') ? this._copy.renderMarksSection(rest, { placed: placed.size }) : ''}
    `;
  }

  // One session in the tree: its header row (the same session tab as the default
  // view, so click/rename/kill/reorder/link all behave identically) plus its windows.
  renderTreeSession(node) {
    const collapsed = this._isCollapsed(node.name);
    const killing = pendingSession(this._killing, node.name);
    return html`
      <div class="tnode">
        <div class="srow">
          <button
            class="twisty"
            aria-label=${collapsed ? `Expand ${node.name}` : `Collapse ${node.name}`}
            title=${collapsed ? 'Expand — or press → on one of its windows' : 'Collapse — or press ← on one of its windows'}
            @click=${() => this.toggleSessionCollapsed(node.name)}
          >${collapsed ? '▸' : '▾'}</button>
          ${node.name === this.editingSession
            ? html`
          <input
            class="session-edit tree-edit"
            .value=${node.name}
            @keydown=${(e) => this.onSessionRenameKey(e, node.name)}
            @paste=${(e) => this.onNamePaste(e)}
            @blur=${(e) => this.commitSessionRename(e, node.name)}
            @click=${(e) => e.stopPropagation()}
          >`
            : html`
          <button
            data-sname=${node.name}
            class="session-tab srow-tab has-kill has-more ${node.active ? 'active' : ''} ${node.name === this.dragOverSession ? 'link-target' : ''} ${node.name === this.draggingSession ? 'sdragging' : ''} ${node.name === this.sessionDropTarget ? (this.sessionDropAfter ? 'tdrop-after' : 'tdrop-before') : ''}"
            draggable="true"
            @click=${() => this.pickSession(node.name)}
            @dblclick=${() => this.startSessionRename(node.name)}
            @dragstart=${(e) => this.onSessionDragStart(e, node.name)}
            @dragend=${() => this.onSessionDragEnd()}
            @dragover=${(e) => this.onSessionDragOver(e, node.name)}
            @dragleave=${() => this.onSessionDragLeave(node.name)}
            @drop=${(e) => this.onSessionDrop(e, node.name)}
            title="Click to switch · double-click to rename · drag to reorder · drop a window here to link it"
          >
            ${node.name}<span class="win-count">(${node.windows.length})</span><span
              class="kill"
              aria-label="Kill session ${node.name}"
              title="Kill session ${node.name} and all its windows — ends their processes"
              @click=${(e) => { e.stopPropagation(); this.killSession(node.name, e.currentTarget); }}
            >×</span>${this._more(`Actions for session ${node.name}`, `session ${node.name}`, () => this._sessionActions(node.name))}
          </button>`}
        </div>
        ${killing ? html`
          <div class="killbar-row" aria-hidden="true">
            <span class="killbar"></span>
            <span class="killbar-label">${killing.label} — killing…</span>
          </div>` : ''}
        ${collapsed ? '' : this.renderWindowList(node, { plus: true, indent: true })}
      </div>
    `;
  }

  // The window rows of ONE session — the whole of the default view's list, and one
  // branch of the tree. The list is the reorder drop target: dropping a row from
  // THIS session lands it in the gap the insertion line marks; dropping one from
  // another session LINKS it here instead (the same thing dropping on the session
  // tab does, which is what the whole branch reads as while you drag).
  //
  // `plus` adds the "new window" row — under EVERY session in the tree, each
  // creating its window in the session it sits under (the pane stays where it is;
  // adding a window to a session you are looking at is not a reason to go there).
  //
  // The rows are the cells of a paged tile grid (tile-grid-view.js, item 233): `.tgrid`
  // is stable and lit never fills it; _syncGrids() lays the rows out in it after each
  // render, drawing each cell with renderWindowRow / the "+" entries. In the tree, the
  // captures and marks of the session's windows follow its grid.
  renderWindowList(node, { plus = false, indent = false } = {}) {
    const linking = !!this.draggingWindow && this.dragOverSession === node.name;
    this._gridSpecs.set(node.name, { node, plus });
    return html`
      <div
        class="window-tabs ${indent ? 'tree-wins' : ''} ${linking ? 'link-into' : ''}"
        data-sess=${node.name}
        @dragover=${(e) => this.onWinListDragOver(e, node)}
        @dragleave=${(e) => this.onWinListDragLeave(e)}
        @drop=${(e) => this.onWinListDrop(e, node)}
      ><div class="tgrid" data-sess=${node.name}></div></div>
      ${this._placed ? node.windows.map((win) => this._placedGroup(win, node)) : ''}
    `;
  }

  // ---- the list grids (tile-grid-view.js) ------------------------------------------

  // After a render: one TileGridView per window list drawn, fed the list that render
  // drew; a list no longer drawn lets its grid go.
  _syncGrids() {
    const seen = new Set();
    for (const host of this.renderRoot?.querySelectorAll('.window-tabs > .tgrid') || []) {
      const key = host.dataset.sess || '';
      const spec = this._gridSpecs.get(key);
      if (!spec) continue;
      seen.add(key);
      let e = this._grids.get(key);
      if (e && e.host !== host) { e.view.destroy(); e = null; }
      const fresh = !e;
      if (fresh) {
        e = { host, node: spec.node, plus: spec.plus, view: null };
        this._grids.set(key, e);
        e.view = new TileGridView(host, GRID_SETTINGS, this._gridAdapter(e));
      }
      e.node = spec.node;
      e.plus = spec.plus;
      this._sizeGrid(e);
      e.view.layout();
      // A list just drawn opens on the page of the row you are on.
      if (fresh) {
        const cur = spec.node.windows.find((w) => this._isActiveRow(w));
        if (cur) e.view.reveal(`w\n${cur.session || ''}\n${cur.id}`, false);
      }
    }
    for (const [k, e] of this._grids) if (!seen.has(k)) { e.view.destroy(); this._grids.delete(k); }
    this._gridSpecs.clear();
  }

  // The list's sections: its session's windows, then (with `plus`) the "+" entries.
  _gridSections(e) {
    const { node, plus } = e;
    const out = [{
      key: node.name, title: node.name,
      items: node.windows.map((win, i) => ({ id: `w\n${win.session || ''}\n${win.id}`, kind: 'w', win, i })),
    }];
    if (plus) {
      const items = this._menu(node.name).map((entry, i) => ({ id: `p\n${node.name}\n${i}`, kind: 'p', i }));
      if (!this.readOnly) items.push({ id: `a\n${node.name}`, kind: 'a' });
      out.push({ key: '+', title: 'Create New Windows', items });
    }
    return out;
  }

  // A grid's height: what its rows need. The list flows on in the panel's own scrolling
  // column (item 251: no pages, GRID_SETTINGS.pages false). A paged list (pages not false)
  // would be at most the room from its top to the bottom of that box, then page with dots,
  // and never less than a few rows.
  _sizeGrid(e) {
    const host = e.host;
    // While a name is being edited the list holds still: the keyboard arriving shrinks
    // the panel, and a re-grid would move the row out from under the field, which the
    // panel's own scroll keeps in view (_liftRename, _keepRenameInView).
    if ((this.editingWindow || this._editingCmd) && host.style.height) return;
    const width = host.getBoundingClientRect().width;
    if (!(width > 0)) return;
    const need = listExtent(GRID_SETTINGS, width, this._gridSections(e), { headerH: GRID_SETTINGS.headerH });
    if (GRID_SETTINGS.pages === false) {
      const css = `${Math.max(0, Math.round(need))}px`;
      if (host.style.height !== css) host.style.height = css;
      return;
    }
    let sc = null;
    for (let n = host.parentNode || host.host; n; n = n.parentNode || n.host) {
      if (n.nodeType !== 1) continue;
      if (/auto|scroll/.test(getComputedStyle(n).overflowY)) { sc = n; break; }
    }
    // The box's VISIBLE height (never more than the window: a box that grows with its
    // content would otherwise make room for any list), and the list's offset in it.
    const vh = window.innerHeight || 600;
    const b = sc ? sc.getBoundingClientRect() : { top: 0, bottom: vh };
    const view = Math.max(0, Math.min(b.bottom, vh) - Math.max(b.top, 0));
    const top = host.getBoundingClientRect().top - b.top + (sc ? sc.scrollTop : 0);
    const room = view - top - 8;
    const min = Math.min(need, 3 * ROW_H + GRID_SETTINGS.headerH + 32);
    const h = Math.max(min, Math.min(need, Math.max(room, Math.round(view * 0.6))));
    const css = `${Math.max(0, Math.round(h))}px`;
    if (host.style.height !== css) host.style.height = css;
  }

  _gridAdapter(e) {
    return {
      sections: () => this._gridSections(e),
      render: (item, cell) => {
        cell.dataset.section = item.kind === 'w' ? e.node.name : '+';
        litRender(this._gridCell(e, item), cell, { host: this });
      },
      renderHeader: (sec, el) => {
        el.textContent = sec.title || '';
        el.classList.toggle('plus-head', sec.key === '+');
        el.classList.toggle('sess-head', sec.key !== '+');
      },
      preview: {
        // The finger's look (a hold, a scrub): the item's hover, as an armed item.
        enter: (id, how = {}) => { if (how.mouse) return; const el = this._armEl(id); if (el) this._onArm(id, el, e.view); },
        leave: () => this._disarmAll(),
        cancel: () => this._disarmAll(),
      },
      select: (id) => this._gridConfirm(id),
      confirm: (id) => this._gridConfirm(id),
      disarm: () => { const k = this._armedKey; this._forgetArm(); if (k) this._onDisarm(k); },
      ignorePress: (ev) => (ev.composedPath?.() || []).some((n) => n?.classList?.contains('wt-grip') || /^(INPUT|TEXTAREA)$/.test(n?.tagName || '')),
      controlPress: (ev) => isRowControl(ev.composedPath?.() || []),
      outsideRoot: () => this.renderRoot,
      outsideKeeps: (path) => inItemMenu(path),
      keysOn: () => this._gridKeysOn(e),
      // The keyboard cursor's row in view: the list flows on in the panel's column (item
      // 251), whose own scroll brings the row in (nearest edge, no move when it shows).
      onCursor: (id) => { const c = id && e.view?.cell(id); if (c) revealInView(c); },
      // A re-grid (the keyboard arriving shrinks the panel) keeps the row being renamed in
      // view, else the armed one, else the one you are on.
      anchor: () => {
        const row = (pred) => e.node.windows.find(pred);
        const w = (this.editingWindow && row((x) => x.id === this.editingWindow)) || row((x) => this._isActiveRow(x));
        const armed = this._armedKey && e.view.pages.some((p) => p.items.some((it) => it.id === this._armedKey)) ? this._armedKey : '';
        if (this.editingWindow && w) return `w\n${w.session || ''}\n${w.id}`;
        return armed || (w ? `w\n${w.session || ''}\n${w.id}` : '');
      },
    };
  }

  // A tap on a row (or Enter on the cursor's, a second tap on an armed "+"): what a click
  // on it always did.
  _gridConfirm(id) {
    const el = this._armEl(id);
    this._forgetArm();
    if (!el) { const k = this._armedKey; if (k) this._onDisarm(k); return; }
    this._onArmConfirm(id, el);
  }

  // The grid's keys (arrows walk the rows across pages, PageUp/PageDown, Enter) are taken
  // on the window while the list fills a panel (the region, full screen) and nothing in
  // the panel holds the focus (the panel's own keys then: onKeyDown). One grid: the one of
  // the session this view shows, else the first.
  _gridKeysOn(e) {
    if (this.collapsed || !(this.region || this.full)) return false;
    if (this.shadowRoot?.activeElement) return false;
    const m = this.unit?.manager;
    if (m?.expose?.open || m?.lastUsedPanel?.active) return false;
    const own = this._grids.get(this._ownSession());
    return e === (own || this._grids.values().next().value);
  }

  // One cell of a list grid.
  _gridCell(e, item) {
    if (item.kind === 'w') return this.renderWindowRow(item.win, item.i, e.node);
    if (item.kind === 'p') return this._plusEntry(e.node, item.i);
    return this._plusAdd(e.node);
  }

  // One window row: the stoplight dot + the tab (or the inline rename input). `win`
  // always carries its own `session` — the placement it is a row for — so every
  // action below (preview, select, reorder, unlink) targets the right one of a
  // linked window's several homes.
  renderWindowRow(win, i, node) {
    const elsewhere = this._windowElsewhere(win.id);
    const killing = pendingWindow(this._killing, win.session || node.name, win.id);
    return html`
      <div class="wrow ${killing ? 'killing' : ''}">
        <span
          class="work stoplight ${workClass(this._working(win))}"
          role="img"
          aria-label=${workLabel(this._working(win))}
          @mouseenter=${(e) => this._tip.enter(e, workTip(this._working(win), this._workingSince(win), this._activity(win)))}
          @mouseleave=${() => this._tip.leave()}
        ></span>
        ${win.id === this.editingWindow
          ? html`
        <input
          class="window-edit"
          .value=${win.name || ''}
          @keydown=${(e) => this.onRenameKey(e, win.id)}
          @paste=${(e) => this.onNamePaste(e)}
          @blur=${(e) => this.commitRename(e, win.id)}
          @click=${(e) => e.stopPropagation()}
        >`
          : html`
        <button
          data-widx=${i}
          data-win=${win.id}
          data-sess=${win.session || ''}
          class="window-tab has-kill has-pin has-more ${this._isActiveRow(win) ? 'active' : ''} ${elsewhere ? 'elsewhere' : ''} ${this._isDraggingRow(win) ? 'dragging' : ''} ${this._dropLine(node, i) ? 'drop-before' : ''} ${this._isPaneRow(win) ? 'wt-preview-glow' : (!this._isActiveRow(win) && this._isPreviewRow(win) ? (this.previewSource === SOURCE.SIDEBAR ? 'previewing' : 'wt-preview-glow') : '')} ${alertClass(this._alert(win))}"
          draggable="true"
          @mouseenter=${(e) => { if (pointerOrigin.hoverAllowed(e)) this.previewWindowRow(win.id, win.session); }}
          @mouseleave=${() => { if (!this._armedKey) this.endPreview(); }}
          @click=${() => this.selectWindow(win.id, win.session)}
          @dblclick=${() => this.startRename(win.id)}
          @dragstart=${(e) => this.onDragStart(e, win.id, win.session)}
          @dragend=${() => this.onDragEnd()}
          title=${(elsewhere && this.unit?.manager?.inOtherView?.(win.id) ? 'Shown in another view · ' : elsewhere ? 'On screen in another view — click to bring it into the focused view (the two views trade windows) · ' : 'Hover to preview · click to switch · ') + 'double-click to rename · drag between rows to reorder, or onto another session to link' + alertTip(this._alert(win))}
        >
          ${win.index}: ${win.name || 'bash'}${this._pinButton(win)}<span
            class="kill"
            aria-label=${this._windowKillLabel(win)}
            title=${this._windowKillLabel(win)}
            @click=${(e) => { e.stopPropagation(); this.killWindow(win, e.currentTarget); }}
          >×</span>${this._more(`Actions for window ${win.index}: ${win.name || 'bash'}`, `${win.index}: ${win.name || 'bash'}`, () => this._windowActions(win))}
        </button>`}<span
          class="work-age ${workBadgeModes(this._workingSince(win), this._activity(win)).length > 1 ? 'cyclable' : ''}"
          aria-label=${this._badge(win)}
          @click=${(e) => {
            e.stopPropagation();
            if (workBadgeModes(this._workingSince(win), this._activity(win)).length > 1) this._cycleBadgeMode(win);
          }}
          @mouseenter=${(e) => this._badge(win) && this._tip.enter(e, workBadgeTip(this._workingSince(win), this._activity(win), undefined, this._badgeMode.get(win.id)))}
          @mouseleave=${() => this._tip.leave()}
        >${this._badge(win)}</span>
        ${killing ? html`
        <span class="killbar-row" aria-hidden="true">
          <span class="killbar"></span>
          <span class="killbar-label">${killing.label} — killing…</span>
        </span>` : ''}
      </div>
    `;
  }

  // In the tree: the window's captures and marks, beneath its row.
  _placedGroup(win, node) {
    const g = this._placed?.get(rowKeyOf(win.id, win.session || node.name));
    return g ? this._copy.renderTreeGroup(g, { win: win.id, sess: win.session || node.name }) : '';
  }

  // What the user has typed, shown for as long as it is narrowing the list — in
  // both views, because in both views it now hides rows, and a list that is hiding
  // things has to say so. Cleared with Escape, by backspacing it away, or with the ✕
  // (the mouse's version of the same thing — you should not have to reach for the
  // keyboard to undo something you can see).
  _filterChip() {
    if (!this._searchWords.length) return '';
    return html`
      <div class="filter-chip">
        <span class="fc-label">filter</span>
        <span class="fc-text">${phraseText(this._searchWords)}</span>
        <span class="fc-hint">⌫ · Esc</span>
        <button
          class="fc-clear"
          aria-label="Clear the filter"
          title="Clear the filter"
          @click=${() => this.clearFilter()}
        >✕</button>
      </div>
    `;
  }

  // The tree, narrowed by the live type-ahead phrase. Built from the server-wide
  // directory; the session ORDER is the sidebar's own persisted one, so dragging a
  // session in either view moves it in both.
  _tree() {
    const tree = buildTree({
      sessions: this._sessionList(),
      allWindows: this.layout?.allWindows || [],
      windows: this.layout?.windows || [],
      ownSession: this._ownSession(),
      working: this.layout?.allWorking || null,
    });
    return filterTree(tree, this._searchWords);
  }

  // Is this row the pane's current window? In the tree, only under the session the
  // pane is actually viewing it through — the same window's row under another
  // session is somewhere you can still go, not where you are.
  // While a capture is the focused view the current item is that capture's row (sidebar-copy
  // renderCapture), not the window of the pane under it: that window was the one last shown
  // there, which read as the selection jumping to another window (item 183, desktop).
  _isActiveRow(win) {
    if (!windowRowCurrent({ winId: win.id, activeWindow: this.activeWindow, focusedCapture: this.focusedCapture })) return false;
    return !this.treeView || (win.session || '') === this._ownSession();
  }

  // Is this row the one being PREVIEWED? Keyed by placement in the tree so a linked
  // window's other row doesn't light up for it.
  _isPreviewRow(win) {
    if (!this.previewWindow || win.id !== this.previewWindow) return false;
    if (this.treeView && this.previewSession) return (win.session || '') === this.previewSession;
    return true;
  }

  // Does the split view under the pointer show this row's window? Same placement rule.
  _isPaneRow(win) {
    if (!this.paneWindow || win.id !== this.paneWindow) return false;
    if (this.treeView && this.paneSession) return (win.session || '') === this.paneSession;
    return true;
  }

  // Is this row the one being dragged? Same placement rule.
  _isDraggingRow(win) {
    if (!this.draggingWindow || win.id !== this.draggingWindow) return false;
    if (this.treeView && this.draggingWindowSession) return (win.session || '') === this.draggingWindowSession;
    return true;
  }

  // Should the insertion line be drawn above row `i` of `node`'s list? Only during a
  // window drag, and only in the list the pointer is actually over (the tree has one
  // list per session, and two lines would be two answers to "where will it land").
  _dropLine(node, i) {
    if (!this.draggingWindow || this.dropIndex !== i) return false;
    return !this.dropSession || this.dropSession === node.name;
  }

  // --- Drag-and-drop window reordering -------------------------------------
  // Window tabs are draggable. Reordering uses INSERTION-GAP semantics: as you drag
  // over the window list a single bright line shows the gap the window will land in
  // (between any two rows, before the first, or after the last = "move to end"),
  // and dropping moves it there. Dropping on a SESSION tab LINKS it instead.
  //
  // The tree view has one list per session, so a drop there means one of two things,
  // decided by whether the dragged row belongs to the list under the pointer:
  //   • its own session's list -> REORDER, with the insertion line, as ever;
  //   • another session's list -> LINK it into that session (exactly what dropping
  //     on that session's tab does — the branch you are over IS the session, and
  //     making the reader aim at the header instead would be a needless trap).
  onDragStart(e, winId, session = '') {
    this.draggingWindow = winId;
    this.draggingWindowSession = session || this._ownSession();
    try {
      // MUST allow BOTH 'move' (reorder onto the window list) and 'link' (drop onto
      // a session): a dropEffect the effectAllowed set doesn't permit makes the
      // browser suppress the drop entirely (no-drop cursor, no `drop` event). The
      // old 'move' rejected the session's 'link' dropEffect — that's why dropping a
      // window on a session did nothing. 'all' permits every dropEffect we use.
      e.dataTransfer.effectAllowed = 'all';
      e.dataTransfer.setData('text/plain', winId);   // payload (Firefox needs it; also our drop fallback)
    } catch (_) {}
  }

  // Over a window list: either mark the insertion gap (a reorder within this
  // session) or light the whole branch as a link target (a row from elsewhere).
  // preventDefault marks the list a valid drop target so the drop actually fires.
  onWinListDragOver(e, node) {
    if (!this.draggingWindow) return;                 // only during a window drag
    e.preventDefault();
    // Held at either end of a paged list: one page per entry (tile-grid-view.js dragEdge).
    this._grids.get(node.name)?.view.dragEdge(e.clientX, e.clientY);
    if (this._dragIsForeign(node)) {
      // Not this session's window — dropping it here links it in. Same highlight
      // and same dropEffect as its session tab, because it is the same action.
      try { e.dataTransfer.dropEffect = 'link'; } catch (_) {}
      this.dropIndex = -1;
      if (this.dragOverSession !== node.name) this.dragOverSession = node.name;
      return;
    }
    try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
    if (this.dragOverSession) this.dragOverSession = '';
    const idx = this._dropIndexAt(e.clientY, e.currentTarget, e.clientX);
    if (idx !== this.dropIndex) this.dropIndex = idx;
    if (this.dropSession !== node.name) this.dropSession = node.name;
  }

  // Clear the line only when the pointer truly leaves the list (not when crossing
  // between child rows, where dragleave also fires and relatedTarget stays inside).
  onWinListDragLeave(e) {
    if (!e.currentTarget.contains(e.relatedTarget)) {
      this.dropIndex = -1;
      this.dropSession = '';
      const name = e.currentTarget.dataset?.sess;
      if (name && this.dragOverSession === name) this.dragOverSession = '';
    }
  }

  onWinListDrop(e, node) {
    e.preventDefault();
    // Prefer the live drag state; fall back to the dataTransfer payload so a stray
    // reactive re-render that cleared draggingWindow can never eat the drop.
    const srcId = this.draggingWindow || this._dtWindowId(e);
    const foreign = this._dragIsForeign(node);
    const insert = this.dropIndex >= 0 ? this.dropIndex : this._dropIndexAt(e.clientY, e.currentTarget, e.clientX);
    this.onDragEnd();
    if (!srcId) return;
    if (foreign) { this.unit?.linkWindow(srcId, node.name); return; }
    // The gap was measured against the rows ON SCREEN, which a filter may have
    // thinned; re-anchor it to the session's full list before turning it into an
    // ordinal, or a drop while filtered would land at the wrong index (tmux counts
    // the windows the filter is hiding).
    const full = this._fullWindowsOf(node.name);
    const gap = translateGap(node.windows, full, insert);
    // Translate the insertion GAP (0..N) into MoveWindow's FINAL ordinal (0..N-1);
    // -1 means the gap is the row's own slot (nothing to do).
    const finalPos = moveTargetPos(full, srcId, gap);
    if (finalPos < 0) return;
    // Name the session: in the tree the list being reordered can belong to a session
    // no region is attached to, which the server can't infer from this connection.
    this.unit?.moveWindow(srcId, finalPos, node.name);
  }

  // Is the row being dragged from a DIFFERENT session than the list it is over? Only
  // ever true in the tree view (the default view has a single list, which is always
  // the dragged row's own). A row whose window happens to be linked into the target
  // session too is not foreign — it has a row there, and that row is what moves.
  _dragIsForeign(node) {
    if (!this.draggingWindow || !node) return false;
    return !(node.windows || []).some((w) => w.id === this.draggingWindow);
  }

  // The insertion gap for pointer-Y within `container`: the first row whose vertical
  // midpoint is below the pointer marks the gap ABOVE it; past every row => after
  // the last (end). Scoped to one list — the tree has several. A list in two
  // columns (the panel region, filled across then down): only the column under
  // pointer-X counts — the gap is above the first row of that column the pointer is
  // over or above — and below every row of the column is the end of the list.
  _dropIndexAt(y, container, x) {
    const scope = container || this.renderRoot;
    // In reading order (a grid's cells are not in it: they keep their DOM place).
    const rows = [...scope.querySelectorAll('.window-tab[data-widx]')]
      .sort((a, b) => Number(a.dataset.widx) - Number(b.dataset.widx));
    const left = (el) => Math.round((el.parentElement || el).getBoundingClientRect().left);
    let col = null;
    if (Number.isFinite(x) && rows.length) {
      const lefts = [...new Set(rows.map(left))].sort((a, b) => a - b);
      if (lefts.length > 1) col = lefts.filter((l) => l <= x).pop() ?? lefts[0];
    }
    let last = -1;
    for (let i = 0; i < rows.length; i++) {
      if (col !== null && left(rows[i]) !== col) continue;
      const r = rows[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
      last = i;
    }
    return rows.length;
  }

  // The dragged window id from the drop event's dataTransfer (robust fallback).
  _dtWindowId(e) {
    try { return e.dataTransfer.getData('text/plain') || ''; } catch (_) { return ''; }
  }

  onDragEnd() {
    for (const e of this._grids.values()) e.view.dragEnd();
    this.draggingWindow = '';
    this.draggingWindowSession = '';
    this.dropIndex = -1;
    this.dropSession = '';
    this.dragOverSession = '';
  }

  // --- Drag-a-window-onto-a-session to LINK it ------------------------------
  // A window tab dropped on a session tab links that window into the session (it
  // keeps running and appears in both). Only meaningful for a window NOT already
  // in that session — the current pane's own logical session is skipped.
  onSessionDragOver(e, sessionName) {
    // REORDER: a session tab dragged over another session tab. Insertion lands
    // before the tab, or after it when the pointer is past its horizontal midpoint.
    if (this.draggingSession) {
      if (this.draggingSession === sessionName) { this.sessionDropTarget = ''; return; }
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
      const r = e.currentTarget.getBoundingClientRect();
      // The session tabs wrap along a ROW in the default view and stack as a COLUMN
      // in the tree, so "past the midpoint" is a different axis in each — the same
      // gesture, measured the way the list you're looking at actually runs.
      const after = this.treeView
        ? e.clientY > r.top + r.height / 2
        : e.clientX > r.left + r.width / 2;
      if (this.sessionDropTarget !== sessionName) this.sessionDropTarget = sessionName;
      if (this.sessionDropAfter !== after) this.sessionDropAfter = after;
      return;
    }
    // LINK: a window tab dragged onto a session tab (existing behavior).
    if (!this.draggingWindow) return;                 // only during a window drag
    if (this._draggedWindowIn(sessionName)) return;   // already there — not a link target
    e.preventDefault();                               // allow the drop
    try { e.dataTransfer.dropEffect = 'link'; } catch (_) {}
    if (this.dragOverSession !== sessionName) this.dragOverSession = sessionName;
  }

  onSessionDragLeave(sessionName) {
    if (this.dragOverSession === sessionName) this.dragOverSession = '';
    if (this.sessionDropTarget === sessionName) this.sessionDropTarget = '';
  }

  onSessionDrop(e, sessionName) {
    e.preventDefault();
    e.stopPropagation();                              // don't also bubble to the window-list drop
    // REORDER drop: move the dragged session before/after this one.
    if (this.draggingSession) {
      const drag = this.draggingSession;
      const after = this.sessionDropAfter;
      this.onSessionDragEnd();
      if (drag && drag !== sessionName) this.reorderSession(drag, sessionName, after);
      return;
    }
    // LINK drop: prefer live drag state; fall back to the dataTransfer payload so the
    // link fires even if a re-render cleared draggingWindow before the drop landed.
    const srcId = this.draggingWindow || this._dtWindowId(e);
    const already = this._draggedWindowIn(sessionName);
    this.onDragEnd();
    if (!srcId || already) return;
    this.unit?.linkWindow(srcId, sessionName);
  }

  // True when the window being dragged already lives in sessionName, so linking it
  // there would be a no-op. Answered from the server-wide directory, which knows
  // every placement; without one (first paint, older server) it falls back to "is
  // this our own session" — the same answer in the default view, whose rows are all
  // from that session anyway.
  _draggedWindowIn(sessionName) {
    const dir = this.layout?.allWindows || [];
    if (this.draggingWindow && dir.length) {
      return dir.some((w) => w.id === this.draggingWindow && w.session === sessionName);
    }
    return this._isCurrentSession(sessionName);
  }

  // --- Session-tab reorder drag (tmux has no native session order; webtmux-local) ---
  onSessionDragStart(e, sessionName) {
    this.draggingSession = sessionName;
    try {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', 'session:' + sessionName);
    } catch (_) {}
  }

  onSessionDragEnd() {
    this.draggingSession = '';
    this.sessionDropTarget = '';
    this.sessionDropAfter = false;
  }

  // True if sessionName is the session this pane is logically viewing (so a window
  // "linked" there would already be present — a no-op).
  _isCurrentSession(sessionName) {
    return sessionName === (this.layout?.sessionBase || this.layout?.sessionName);
  }

  // When the panel (or a control inside it) has keyboard focus, ↑/↓ move to the
  // previous/next window and ←/→ move to the previous/next session, so you can
  // flip through both with the arrow keys while the pane is open. Any other key
  // falls through to normal handling.
  onKeyDown(e) {
    // A capture or mark row, or the clipboard, has its own keys (sidebar-copy.js);
    // nothing typed there filters the windows.
    const zone = this._copy.zoneOf(e);
    if (zone === 'marks') { this._copy.marksKey(e); return; }
    if (zone === 'clip') { this._copy.clipKey(e); return; }
    // Don't hijack arrows while renaming a window/session/capture inline (caret movement).
    if (this.editingWindow || this.editingSession || this.editingCapture) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    // The Captures panel alone (the host's Captures): its keys, its type-to-filter (item 187).
    if (this.section === 'marks') { this._copy.marksKey(e); return; }

    // The arrows walk the rows that are ON SCREEN — so with a filter up they walk
    // the matches, and the filter survives. They used to clear it first, from when
    // the phrase was a transient type-ahead that only moved a highlight: now that it
    // hides rows, clearing it on the first ↓ would throw away the list you were
    // stepping through at the moment you started stepping through it.
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.navigateWindow(-1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.navigateWindow(1);
    } else if (e.key === 'ArrowLeft') {
      // In the tree ←/→ FOLD the session you're standing in, the way they do in
      // tmux's own tree — there is no "previous session" to step to when every
      // session is already on screen, and folding is what that view needs instead.
      e.preventDefault();
      if (this.treeView) this.foldCurrentSession(true);
      else this.navigateSession(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (this.treeView) this.foldCurrentSession(false);
      else this.navigateSession(1);
    } else if (e.key === 'Backspace') {
      // Rub out the last typed character of the type-ahead phrase (in the tree, of
      // the filter). Only meaningful while a phrase is up; otherwise fall through.
      if (!this._searchWords.length) return;
      e.preventDefault();
      this._backspaceSearch();
    } else if (e.key === 'Escape') {
      // With a filter up, Escape clears the FILTER first — dismissing the panel on
      // the same key would throw away the browse you were in the middle of. A second
      // Escape (nothing left to clear) dismisses as always.
      e.preventDefault();
      if (this._searchWords.length) {
        this.clearFilter();
        // In a native host's web view the filter's keys come from its keyboard: done
        // with the filter, the keyboard goes back to the terminal (inputTarget
        // 'terminal'), so the host can put its layout back.
        if (hostedPage()) this._handKeysBack();
        return;
      }
      // Escape DISCARDS the browse: restore the window/session we were on before
      // the panel took focus, then dismiss — wherever focus sits inside it.
      this._resetSearch();
      this.dismissDiscard();
    } else if (e.key === 'Enter' && tag !== 'BUTTON') {
      // Enter ACCEPTS the currently-previewed window (it becomes the new focus) and
      // dismisses — but only from the panel itself; on a button (window tab, +, mode
      // toggle) Enter still activates that control.
      e.preventDefault();
      this._resetSearch();
      this.dismissAccept();
      if (hostedPage()) this._handKeysBack();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Type-ahead: printable characters build a search phrase that selects a
      // window (like the ↑/↓ preview). preventDefault so Space/Enter can't also
      // activate a focused window-tab button.
      e.preventDefault();
      this._typeahead(e.key);
    }
  }

  // Type-ahead. The phrase is split into space-separated WORDS; a window matches
  // when EVERY word is a substring of its label. It does two things at once: the
  // list FILTERS down to the matches, and the first of them is previewed, so one
  // phrase both narrows the list and points at an answer — "cla" lands on claude-1
  // while "cla 2" lands on claude-2. A printable char grows the current word; if the
  // grown phrase would match nothing we DISCARD the char (pretend it wasn't typed),
  // so the list can never filter itself down to nothing. Space starts a new word.
  //
  // The phrase LASTS until you clear it — Escape, backspacing it away, the chip's ✕,
  // or closing the panel. It used to expire on a ~2s pause, which meant the filter
  // you were reading vanished while you looked at it; a filter you can see is a
  // filter you have to be able to keep.
  _typeahead(ch) {
    const words = appendChar(this._searchWords, ch);
    if (ch === ' ') {
      // Separator: an empty trailing word doesn't narrow the match — selection holds.
      this._searchWords = words;
      this.requestUpdate();
      return;
    }

    const match = this._findWindowByWords(words);
    if (!match) return;                         // no match → reject this character
    this._searchWords = words;
    this.requestUpdate();                       // the list narrows to what's left
    // Preview it in the pane exactly like arrow-key nav — Enter commits.
    this.previewWindowRow(match.id, match.session);
    this.focusPanel();
  }

  // Rub out the last character. Unlike typing, this never rejects: shortening a
  // phrase can only ever widen the match set, so the row you were on stays matched
  // and the list simply shows more around it.
  _backspaceSearch() {
    this._searchWords = backspace(this._searchWords);
    this.requestUpdate();
  }

  // Drop the filter and show everything again (Escape, the chip's ✕). Keyboard focus
  // stays on the panel so the next keystroke starts a new phrase rather than falling
  // through to the terminal.
  clearFilter() {
    if (!this._searchWords.length) return;
    this._resetSearch();
    this.requestUpdate();
    this.focusPanel();
  }

  // First selectable row whose label contains every non-empty search word, or null
  // if none match. The label is "index: name" in the default view and "session
  // index: name" in the tree, where the session is on screen and worth filtering by.
  _findWindowByWords(words) {
    const terms = words.filter(w => w !== '');
    if (terms.length === 0) return null;
    const tree = this.treeView;
    return this._rows({ filtered: false }).find(w => {
      return matchesWords(tree ? rowText(w) : `${w.index}: ${w.name || 'bash'}`, terms);
    }) || null;
  }

  _resetSearch() {
    this._searchWords = [];
    if (this._copy) this._copy.capWords = [];
  }

  // The rows the keyboard walks, top to bottom, exactly as rendered: this session's
  // windows in the default view; every visible window in the tree (collapsed
  // sessions contribute none — they aren't on screen). `filtered` narrows by the
  // live phrase, which is what ↑/↓ should walk and what the list should show; the
  // type-ahead's own search deliberately looks at the UNFILTERED set, or growing a
  // phrase could never move the selection off the rows that phrase already matched.
  _rows({ filtered = true } = {}) {
    if (!this.treeView) {
      const own = this._ownSession();
      const rows = (this.layout?.windows || []).map((w) => ({ ...w, session: own }));
      if (!filtered) return rows;
      return this._narrow(rows);
    }
    const tree = filtered ? this._tree() : buildTree({
      sessions: this._sessionList(),
      allWindows: this.layout?.allWindows || [],
      windows: this.layout?.windows || [],
      ownSession: this._ownSession(),
      working: this.layout?.allWorking || null,
    });
    return flattenTree(tree, this.treeCollapsed);
  }

  // Narrow a default-view row list by the live phrase. The haystack is "index: name"
  // here (the tree adds the session, which is on screen there and worth filtering by;
  // in this view every row is from the same session, so it would only ever match all
  // of them or none).
  _narrow(rows) {
    const terms = this._searchWords.filter((w) => w !== '');
    if (!terms.length) return rows;
    return rows.filter((w) => matchesWords(`${w.index}: ${w.name || 'bash'}`, terms));
  }

  // A session's FULL window list, whatever the filter is showing — the list a drag's
  // insertion gap has to be expressed against, because tmux ordinals count hidden
  // windows too (see translateGap).
  _fullWindowsOf(sessionName) {
    if (!this.treeView) {
      const own = this._ownSession();
      return (this.layout?.windows || []).map((w) => ({ ...w, session: own }));
    }
    const node = buildTree({
      sessions: this._sessionList(),
      allWindows: this.layout?.allWindows || [],
      windows: this.layout?.windows || [],
      ownSession: this._ownSession(),
      working: this.layout?.allWorking || null,
    }).find((n) => n.name === sessionName);
    return node ? node.windows : [];
  }

  // ACCEPT the browse: keep whatever window is currently previewed and — unless the
  // panel is PINNED — collapse it. Focusing the unit (via SplitManager.focus) records
  // the previewed window as a real access (MRU) — the commit point — and hands
  // keyboard focus back to the terminal. Clicking into the terminal takes the SAME
  // path (region mousedown → focus), so a click is also an accept.
  //
  // Pinned means "this panel stays open" — it is the setting you turn on to work OUT
  // of the window list, and having Enter yank it shut was the one hole in that
  // promise: clicking a row (the mouse's version of the same accept) has always left
  // it open. So pinned + Enter commits and stays, exactly like the click.
  // The keyboard back to the terminal (a native host's: its focus call takes the
  // keyboard off the panel, host-input.js).
  // After the render, since clearFilter / the in-place accept put the keyboard back on
  // the panel once it has rendered (focusPanel).
  _handKeysBack() {
    this.updateComplete.then(() => {
      try { this.unit?.focus(); } catch (e) { try { this.unit?.terminal?.focus(); } catch (_) {} }
    });
  }

  dismissAccept() {
    // Commit whatever the browse is sitting on. Window browsing is a preview now, so
    // this is the moment it becomes real (and enters the recents strip); a SESSION
    // browse already switched for real, and focusing the unit records it as before.
    const mgr = this.unit?.manager;
    if (this.pinned || this.region) {
      this._acceptInPlace(mgr?.hover.windowId, mgr?.hover.session);
      return;
    }
    this._baseline = null;
    this.dismissPanel();
    if (mgr?.hover.windowId) mgr.hover.commit();
    try { this.unit?.focus(); } catch (e) { try { this.unit?.terminal?.focus(); } catch (_) {} }
  }

  // Accept the browse WITHOUT dismissing — the shared half of "pinned Enter" and of
  // clicking a window row. Two things have to happen that a plain commit doesn't do:
  //
  //   THE BASELINE IS RE-ARMED to what was just accepted. The baseline is what Escape
  //   reverts to, and it was captured when the panel opened. Leaving it there means a
  //   later Escape silently throws away the window you deliberately committed to on
  //   the way here — which reads as Escape closing the panel AND navigating you
  //   somewhere unrelated.
  //
  //   KEYBOARD FOCUS COMES BACK TO THE PANEL. The commit routes through
  //   goToWindowIn, which ends in terminal.focus() — correct when the accept is a
  //   dismissal, and the reason ↑/↓ went dead after the first click: the panel was
  //   still open and still looked focused, but the arrows were going to the shell.
  _acceptInPlace(windowId = '', session = '') {
    const mgr = this.unit?.manager;
    const target = windowId || this.activeWindow;
    const sess = session || this._ownSession();
    if (windowId && mgr) mgr.hover.commit(windowId, sess);
    else if (windowId) this.unit?.selectWindow(windowId);
    this._baseline = target ? { windowId: target, session: sess } : null;
    if (!this.collapsed) this.focusPanel();
  }

  // DISCARD the browse: restore the window/session that was active when the panel
  // took focus (the baseline), then collapse and return focus to the terminal. If
  // nothing was previewed (no baseline or already on it) this is just a plain
  // dismiss.
  dismissDiscard() {
    const b = this._baseline;
    this._baseline = null;
    if (!this.region) this.dismissPanel();   // in the panel region it stays
    // Drop the window preview outright — it never touched tmux, so "undo" is just
    // restoring the region. A session browse DID switch for real, so that still has
    // to be walked back (_revertTo).
    this.unit?.manager?.hover.cancel();
    this._revertTo(b);
  }

  // Restore the pane to baseline b = {windowId, session}. The revert must NOT count
  // as a new access (we're going back, not navigating), so suppress the resulting
  // window(s): _suppressAccessIds for the target window, and _suppressAccessNext for
  // the intermediate window a session switch lands on. Falls through to a plain
  // terminal focus when there's nothing to undo.
  _revertTo(b) {
    const u = this.unit;
    if (!u) return;
    const curWin = this.activeWindow;
    const curSess = this.layout?.sessionBase || this.layout?.sessionName || '';
    const needSess = b?.session && b.session !== curSess;
    const needWin = b?.windowId && b.windowId !== curWin;
    if (!needSess && !needWin) { try { u.terminal?.focus(); } catch (e) {} return; }
    if (b.windowId) u._suppressAccessIds?.add(b.windowId);
    if (needSess) {
      u._suppressAccessNext = true;
      u.switchSession(b.session);
    }
    if (b.windowId) u.selectWindow(b.windowId);
    try { u.terminal?.focus(); } catch (e) {}
  }

  // True if a window is on screen in ANOTHER split view. The pane's own current
  // window never is.
  _windowElsewhere(id) {
    return id !== this.activeWindow && (this.elsewhereWindows || []).includes(id);
  }

  // A window's raw @wt_working value for its stoplight dot. Prefer the layout's
  // GLOBAL allWorking map (one `list-windows -a` covering every session) over the
  // per-session copy carried on the window row — the same order of preference the
  // recents dots use, so one window's dot can never read differently in the sidebar
  // than it does in the strip. allWorking is omitempty, hence the fallback.
  _working(win) {
    const all = this.layout?.allWorking;
    if (all && win && Object.prototype.hasOwnProperty.call(all, win.id)) return all[win.id];
    return (win && win.working) || '';
  }

  // Same preference order as _working, for the two hover-only "how long" readings
  // (see stoplight.js workTip()). Kept as their own methods rather than folded into
  // _working so a caller that only needs the colour never has to think about them.
  _workingSince(win) {
    const all = this.layout?.allWorkingSince;
    if (all && win && Object.prototype.hasOwnProperty.call(all, win.id)) return all[win.id];
    return (win && win.workingSince) || '';
  }

  _activity(win) {
    const all = this.layout?.allActivity;
    if (all && win && Object.prototype.hasOwnProperty.call(all, win.id)) return all[win.id];
    return (win && win.activity) || '';
  }

  // The always-visible short reading next to the dot (see stoplight.js
  // workBadge()) — the answer someone scanning the window list needs without
  // hovering anything. An explicit per-window override (from clicking the badge —
  // see _cycleBadgeMode) wins over the default auto preference.
  _badge(win) {
    const mode = this._badgeMode.get(win.id);
    return workBadge(this._workingSince(win), this._activity(win), undefined, mode);
  }

  // Click-to-cycle the duration badge between its available readings (see
  // stoplight.js workBadgeModes()/nextBadgeMode()). The caller already checked
  // there's something to cycle TO before wiring this up.
  _cycleBadgeMode(win) {
    // No override yet means the badge is showing workBadge()'s own auto preference,
    // which is exactly workBadgeModes()[0] by construction — treat that as "current"
    // so the first click moves to the OTHER mode, not a no-op wrap back to itself.
    const modes = workBadgeModes(this._workingSince(win), this._activity(win));
    const current = this._badgeMode.get(win.id) || modes[0];
    this._badgeMode.set(win.id, nextBadgeMode(current, this._workingSince(win), this._activity(win)));
    this.requestUpdate();
  }

  // A window's attention flash ('' | '0' | '2'), from the shared registry. Keyed by
  // (this panel's session, window) so a linked window is acknowledged per placement,
  // exactly as its recents tabs are.
  _alert(win) {
    return alertOf(this.alerts, win?.session || this._ownSession(), win?.id);
  }

  // Step delta windows from the active one (wrapping), by the sidebar's own window
  // order, SKIPPING windows shown in another split pane, and select it. Refocus
  // the panel afterwards: selecting a window re-renders the tabs, which would
  // otherwise drop keyboard focus (and break a second arrow press) if focus had
  // been on a now-replaced tab button.
  navigateWindow(delta) {
    const rows = this._rows();
    if (!rows.length) return;
    // Step from wherever the browse currently sits — the previewed row if one is up,
    // otherwise the pane's real window in its own session. In the tree the walk
    // crosses session boundaries: the last window of one session is followed by the
    // first of the next, because that is what the list on screen does.
    const from = this.previewWindow
      ? rowKey(this.previewSession || this._ownSession(), this.previewWindow)
      : rowKey(this._ownSession(), this.activeWindow);
    const cand = stepRow(rows, from, delta);
    if (!cand) return;
    // Arrow-key browsing is a PREVIEW, exactly like hovering: the region shows the
    // window's captured screen, tmux is not touched, and nothing enters the recents
    // strip until Enter (or a click) commits it.
    this.previewWindowRow(cand.id, cand.session);
    this.focusPanel();
  }

  // ← / → in the tree: fold the session the browse is standing in away, or unfold
  // it. Folding does NOT move the preview — you asked to tidy the list, not to go
  // somewhere — but the folded rows leave the ↑/↓ walk with them, which is the point.
  foldCurrentSession(collapse) {
    const name = this._cursorSession();
    if (!name) return;
    if (collapse === this._isCollapsed(name)) return;   // already folded / unfolded
    this.toggleSessionCollapsed(name);
    this.focusPanel();
  }

  // The session the browse is currently in: the previewed row's, else the pane's own.
  _cursorSession() {
    if (this.previewWindow && this.previewSession) return this.previewSession;
    return this._ownSession();
  }

  // The user-selectable session list: exactly what render() shows (web-* shadow
  // sessions excluded), so arrow-key session nav can never land on another
  // pane's ephemeral grouped session.
  _sessionList() {
    const list = (this.layout?.sessions || []).filter(s => !/^web-/.test(s.name));
    return this._applySessionOrder(list);
  }

  // Reorder the server's session list by the persisted webtmux-local order. Names in
  // the stored order sort by their stored position; names NOT in it (new sessions)
  // keep their server order and trail the known ones (Array.prototype.sort is stable).
  _applySessionOrder(sessions) {
    const order = this._sessionOrder;
    if (!order || !order.length) return sessions;
    const pos = new Map(order.map((n, i) => [n, i]));
    const rank = (s) => (pos.has(s.name) ? pos.get(s.name) : Number.POSITIVE_INFINITY);
    return [...sessions].sort((a, b) => rank(a) - rank(b));
  }

  // Commit a new session order after a reorder drag: move `dragName` to just before
  // `targetName` (or after it when `after`), or to the end when targetName is null.
  // Persists the FULL displayed order so it's stable across new/removed sessions.
  reorderSession(dragName, targetName, after) {
    const cur = this._sessionList().map(s => s.name);
    const from = cur.indexOf(dragName);
    if (from === -1) return;
    cur.splice(from, 1);
    let to = targetName == null ? cur.length : cur.indexOf(targetName);
    if (to === -1) to = cur.length;
    else if (after) to += 1;
    cur.splice(to, 0, dragName);
    this._sessionOrder = cur;
    commonStore.patch({ sessionOrder: cur });
    this.requestUpdate();
  }

  // Step delta sessions from the active one (wrapping) and switch to it, so ←/→
  // flip between sessions the same way ↑/↓ flip between windows. No-op with a
  // single session. Refocus the panel afterwards (the re-render would otherwise
  // drop keyboard focus and break a second arrow press).
  navigateSession(delta) {
    const sessions = this._sessionList();
    if (sessions.length < 2) return;
    const base = this.layout?.sessionBase || this.layout?.sessionName;
    let idx = sessions.findIndex(s => s.active);
    if (idx === -1) idx = sessions.findIndex(s => s.name === base);
    if (idx === -1) idx = 0;
    // The pane goes to a window of the session no other view shows (SplitManager.
    // browseSession); a session whose every window is on screen elsewhere is stepped
    // past, as it has nothing to show here.
    for (let k = 1; k < sessions.length; k++) {
      const target = sessions[(idx + delta * k + sessions.length * k) % sessions.length];
      if (!target || target.active) return;
      const how = this.unit?.manager?.browseSession(this.unit, target.name) || 'unknown';
      if (how === 'busy') continue;
      if (how === 'unknown') {
        // Arrow-key session browsing only PREVIEWS in the pane — like ↑/↓ window
        // nav, it must not populate the recents strip. The landing window id isn't
        // known until the new session's layout arrives, so flag the NEXT access to
        // be skipped; it commits to recents only when the pane itself takes focus.
        if (this.unit) this.unit._suppressAccessNext = true;
        this.switchSession(target.name);
      }
      this.focusPanel();
      return;
    }
  }

  // Give keyboard focus to the panel so arrow-key window navigation works
  // immediately (called when the panel opens and after each navigation).
  focusPanel() {
    this.updateComplete.then(() => {
      const el = this.renderRoot.querySelector('.sidebar-content');
      if (el) el.focus({ preventScroll: true });
    });
  }

  // Click a window row = COMMIT the browse: the previewed window becomes real. Goes
  // through the shared HoverPreview so it lands in the region the preview was shown
  // in — the same path the toolbar recents and the Preview tiles take. The panel
  // stays open (that has always been the rule for a row click), so the accept is the
  // in-place one: keyboard focus comes back here and ↑/↓ keep working from the row
  // you just picked, rather than dying at the first click.
  //
  // Committing a row in ANOTHER session hops the pane there on the way (goToWindowIn
  // handles it) — which is exactly what clicking a window listed under a different
  // session in the tree should mean.
  //
  // Full screen (a host's panelFull) the list is a picker: the tap selects the window
  // AND closes the list, the keyboard (focus) back to the terminal.
  selectWindow(windowId, session = '') {
    if (this.full) { this._pickAndClose(windowId, session || this._ownSession()); return; }
    this._acceptInPlace(windowId, session || this._ownSession());
  }

  _pickAndClose(windowId, session) {
    const mgr = this.unit?.manager;
    this._resetSearch();
    this._baseline = null;
    this.dismissPanel();
    if (windowId && mgr) mgr.hover.commit(windowId, session);
    else if (windowId) this.unit?.selectWindow(windowId);
    try { this.unit?.focus(); } catch (e) { try { this.unit?.terminal?.focus(); } catch (_) {} }
  }

  // The full-screen box, measured now (full-panels.js placeFull); no sideways scroll.
  _placeFull() {
    if (!this.full || this.collapsed) return;
    placeFull(this, this.parentElement, window);
    if (this.scrollLeft) this.scrollLeft = 0;
  }

  // Full screen under a host's keyboard: the panel is not focusable, so neither the
  // open nor a tap moves the keyboard off the terminal (full-panels.js).
  get _fullNoFocus() { return this.full && hostInput.on; }

  // A host key while full screen (host-bridge.js, full-panels.js fullKeyTarget): the
  // list's own key handling, as for a keyboard key typed in it. True when delivered.
  hostKey(init) {
    const el = this.renderRoot?.querySelector('.sidebar-content');
    if (!el || this.collapsed) return false;
    try {
      el.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, composed: true, cancelable: true }));
    } catch (e) { return false; }
    return true;
  }

  // The close button of the full-screen head: as Escape (a browse is undone).
  _closeFull() {
    this._resetSearch();
    this.dismissDiscard();
  }

  // Is a part of the panel drawn (sidebar-sections.js showsPart)?
  _shows(part) { return showsPart(this.section, part); }

  // Show one section alone, or everything (null). The host bridge's.
  setSection(section) { this.section = normalizeSection(section); }

  // The Clipboard alone with nothing in it: say so, and how something gets there.
  _clipboardEmpty() {
    const entries = copyBuffers.entries || [];
    if (entries.some((e) => (e?.text || '').length)) return '';
    return html`<div class="section-empty">Nothing copied yet. Select text in the terminal (or copy in tmux's copy mode) and it lands here.</div>`;
  }

  _fullHead() {
    if (!this.full) return '';
    return html`
      <div class="full-head">
        <span class="full-title">${sectionTitle(this.section)}</span>
        <button class="full-close" type="button" aria-label=${`Close ${sectionTitle(this.section).toLowerCase()}`}
          @click=${(e) => { e.stopPropagation(); this._closeFull(); }}>×</button>
      </div>
    `;
  }

  // Open the panel ON a specific window and point the browse at it — the landing for
  // the recents strip's overflow arrow (SplitManager.revealOverflowAlert).
  //
  // Everything here is the browse the panel already does when you arrow onto a row:
  // the window is PREVIEWED, not switched to. Enter (or clicking the row, or clicking
  // into the terminal) commits it; Escape restores the baseline the panel captured on
  // the way open. That is the whole reason the arrow reuses this path rather than
  // navigating — you asked to see what changed, not to leave what you were doing.
  //
  // A target in ANOTHER session needs the panel pointed there first, or the row it is
  // meant to land on simply isn't in the list. A session switch is real (unlike the
  // window preview, which never touches tmux), so it is flagged NOT to count as an
  // access — otherwise merely looking at what an arrow was flashing about would
  // rewrite the recents strip — and Escape walks it back via the baseline.
  revealWindow(windowId, session = '') {
    if (!windowId) return;
    // Open FIRST: the collapsed -> open transition is what captures the baseline, and
    // it has to capture where you actually were, not where the session hop below has
    // already taken us. (Already open = the baseline from when you opened it stands.)
    if (this.collapsed) this.revealPanel();
    // A live filter could be hiding the very row we are about to point at, and the
    // arrow's whole promise is that it takes you to the window it was flashing about.
    this._resetSearch();
    const target = session || this._ownSession();
    // The TREE already lists the target's row, whatever session it is in, so there is
    // nothing to point at it — and hopping the pane's session to reveal a window you
    // have not yet chosen would be a navigation the arrow never asked for.
    if (target && target !== this._ownSession() && this.unit && !this.treeView) {
      this.unit._suppressAccessNext = true;
      this.switchSession(target);
    }
    // …but a row folded away is not on screen either: unfold its session so the
    // scroll below has something to land on.
    if (this.treeView && this._isCollapsed(target)) this.toggleSessionCollapsed(target);
    this.unit?.manager?.hover.enter(windowId, target, null, SOURCE.SIDEBAR);
    // The row may not exist yet (a session hop lands a layout or two later), so the
    // scroll is a standing request the next render fulfils.
    this._revealRow = windowId;
    this._revealSess = target;
    this._revealTries = REVEAL_TRIES;
    this._scrollRevealIntoView();
    this.focusPanel();
  }

  // Bring the row `_revealRow` names into view, once it exists. Re-tried from
  // updated() because the window list it lives in can arrive several pushes after the
  // request — a long list would otherwise put the flashing row below the fold, which
  // is the one place the arrow must never leave you.
  //
  // The retry is BOUNDED. A target that never shows up (the window was killed between
  // the arrow being drawn and being clicked, or a session switch that never lands)
  // would otherwise leave a standing request that fires the moment some unrelated
  // future render happens to contain that id — a scroll with no cause, minutes later.
  _scrollRevealIntoView() {
    const id = this._revealRow;
    if (!id) return;
    if (this.collapsed || --this._revealTries <= 0) { this._revealRow = ''; return; }
    const sess = this._revealSess;
    this.updateComplete.then(() => {
      // In the tree the same window can have a row under several sessions, so aim at
      // the placement the arrow was flashing about; fall back to the id alone when
      // no session was given (or that row hasn't rendered yet).
      const root = this.renderRoot;
      const el = (sess && root?.querySelector(`.window-tab[data-win="${id}"][data-sess="${sess}"]`))
        || root?.querySelector(`.window-tab[data-win="${id}"]`);
      if (!el || this._revealRow !== id) return;
      this._revealRow = '';
      this._revealSess = '';
      this._showRow(el);
    });
  }

  // Bring a row into view: in a list grid, turn to its page and bring the grid in view;
  // anything else scrolls itself into view (nearest edge).
  // The page turns at once, so the cell is in its grid's view when the panel's own scroll
  // brings it in (reveal-in-view.js: the nearest edge, no move when it shows already).
  _showRow(el, { smooth = false } = {}) {
    const cell = el?.closest?.('.tg-cell');
    const e = cell && [...this._grids.values()].find((g) => g.host.contains(cell));
    if (e) e.view.reveal(cell.dataset.id, false);
    revealInView(e ? cell : el, { smooth });
  }

  // The terminal in front changed by anything but a tap here (swipe arrows, a chord, a
  // command): bring its row (or, on the Captures section, its capture) into view. Smooth,
  // nearest edge, no move when it shows already (reveal-in-view.js, item 218).
  revealCurrent() {
    if (this.collapsed) return;
    if (this.section === 'marks') { this._copy.revealCurrent(); return; }
    this.updateComplete.then(() => {
      const row = this.renderRoot?.querySelector('.window-tab.active');
      if (row) this._showRow(row, { smooth: true });
    });
  }

  // Bring the previewed row into view. When the tree has that session FOLDED there is
  // no row to scroll to — folding is an explicit "hide this", so it is not undone
  // behind your back; the session's own header is scrolled to instead, which at least
  // shows where the preview lives.
  _scrollPreviewIntoView() {
    const id = this.previewWindow;
    if (!id || this.collapsed) return;
    const rr = this.renderRoot;
    if (!rr) return;
    const sess = this.previewSession || '';
    const row = (sess && rr.querySelector(`.window-tab[data-win="${id}"][data-sess="${sess}"]`))
      || rr.querySelector(`.window-tab[data-win="${id}"]`)
      || (sess && this._isCollapsed(sess) ? this._sessionHeaderEl(sess) : null);
    if (!row) return;
    this._showRow(row);
  }

  // The tree's header button for a session, or null (default view / not rendered).
  _sessionHeaderEl(name) {
    for (const el of this.renderRoot.querySelectorAll('.srow .session-tab')) {
      if (el.textContent.trim().startsWith(name)) return el;
    }
    return null;
  }

  // Point at a window row: PREVIEW it (see hover-preview.js). Pure browsing —
  // nothing switches until a click or Enter. Rows for windows another region already
  // shows are NOT skipped: the preview controller sees they're on screen and simply
  // draws nothing, which keeps the browse "engaged" so moving on to the next row is
  // still instant instead of re-pausing.
  previewWindowRow(windowId, session = '') {
    this.unit?.manager?.hover.enter(windowId, session || this._ownSession(), null, SOURCE.SIDEBAR);
  }

  // Stop pointing at a row. The preview controller applies its own grace, so
  // sweeping between adjacent rows doesn't flicker.
  endPreview() {
    this.unit?.manager?.hover.leave();
  }

  // This panel's logical session — the session a window listed here is reached
  // through (a linked window can be browsed via more than one).
  _ownSession() {
    return this.layout?.sessionBase || this.layout?.sessionName || '';
  }

  // Begin an inline rename. `append` puts the caret at the END instead of selecting
  // the whole name: that's what the rename CHORD wants, because reaching for it
  // mid-work almost always means "add something to this name" (a ticket, a branch),
  // and a select-all makes the next keystroke silently destroy the existing name.
  // Double-click keeps select-all — deliberately picking a name out of a list reads
  // as "replace this".
  startRename(windowId, { append = false } = {}) {
    this.editingWindow = windowId;
    this.updateComplete.then(() => {
      const input = this.renderRoot.querySelector('.window-edit');
      if (!input) return;
      // Above where the keyboard will be BEFORE it comes up (item 152), then focus.
      this._liftRename();
      input.focus();
      this._keepRenameInView();
      if (append) {
        const end = input.value.length;
        input.setSelectionRange(end, end);
      } else {
        input.select();
      }
    });
  }

  onRenameKey(e, windowId) {
    if (e.key === 'Enter') {
      e.preventDefault();
      this.commitRename(e, windowId);
      // Committing via the keyboard should leave the keyboard where it was: hand
      // focus back to the panel so ↑/↓ (and the rest of the panel keymap) keep
      // working. Without this, focus falls to <body> when the input is removed and
      // the sidebar goes keyboard-dead until you click it. Blur-commits (clicking
      // away) intentionally DON'T refocus — the click already moved focus elsewhere.
      this.focusPanel();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();       // don't also bubble to the panel's Escape (collapse)
      this.editingWindow = '';   // cancel the edit only
      // Hand focus back to the panel (not lost to <body>), so a SECOND Escape is
      // seen by onKeyDown and collapses the sidebar. Without this the rename input
      // vanishes and focus falls to the body, deadening further keyboard control —
      // the reason Escape-after-rename didn't collapse the panel.
      this.focusPanel();
    }
  }

  // Paste into either rename input (window or session): insert the PATH-TRIMMED text
  // rather than the raw clipboard. Renaming is very often "call it after the thing I am
  // working on", and the thing is on the clipboard as a path —
  // `webtmux/plan-webtmux-portable-deps.md` when what you want is
  // `plan-webtmux-portable-deps`. See paste-name.js for what is and isn't trimmed.
  //
  // Only the paste path goes through this; typing is untouched, so the transform is
  // always attached to an action the user just took and stays editable afterwards. The
  // insert respects the current selection (a paste over selected text replaces it, as
  // it would natively) and leaves the caret after the inserted text — a select-all
  // would make the next keystroke destroy what you just pasted.
  onNamePaste(e) {
    const raw = e.clipboardData?.getData('text');
    if (!raw) return;                          // non-text paste: let the browser have it
    const trimmed = trimPastedName(raw);
    if (!trimmed || trimmed === raw) return;   // nothing to improve; default paste
    e.preventDefault();
    const input = e.target;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.value = input.value.slice(0, start) + trimmed + input.value.slice(end);
    const caret = start + trimmed.length;
    input.setSelectionRange(caret, caret);
  }

  commitRename(e, windowId) {
    if (this.editingWindow !== windowId) return;   // already handled (guards blur+Enter)
    this.editingWindow = '';
    const name = e.target.value.trim();
    if (name) this.unit?.renameWindow(windowId, name);
  }

  // A session tab clicked: the pane shows that session, as a clicked window row
  // shows its window — a reader shown in the pane gives way to it.
  //
  // It names one of the session's windows (SplitManager.goToSession), so the pane
  // never lands on a window another view already shows.
  pickSession(sessionName) {
    const cur = this.layout?.sessionBase || this.layout?.sessionName;
    const mgr = this.unit?.manager;
    if (sessionName !== cur && mgr?.goToSession(this.unit, sessionName)) return;
    mgr?.showLiveView(this.unit);
    this.switchSession(sessionName);
  }

  switchSession(sessionName) {
    // Already viewing this session (possibly through a grouped shadow) — no-op.
    const cur = this.layout?.sessionBase || this.layout?.sessionName;
    if (sessionName === cur) return;
    this.unit?.switchSession(sessionName);
  }

  // --- Session rename (double-click a session tab; parity with window rename) ---
  startSessionRename(sessionName) {
    this.editingSession = sessionName;
    this.updateComplete.then(() => {
      const input = this.renderRoot.querySelector('.session-edit');
      if (input) { this._liftRename(); input.focus(); this._keepRenameInView(); input.select(); }
    });
  }

  // Keep the rename input visible: the keyboard arriving (a visualViewport resize, or
  // the host's bottom inset changing -> 'webtmux-full-layout') can push the row out of
  // the sidebar's scrolling box, so scroll it back in now and after each such change,
  // until the rename ends.
  _keepRenameInView() {
    const show = () => {
      const el = this.renderRoot?.querySelector('.window-edit, .session-edit');
      if (!el) { this._stopRenameWatch(); return; }
      try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch { /* no layout */ }
      this._liftRename();
    };
    show();
    if (this._renameWatch) return;
    const vv = window.visualViewport;
    const onChange = () => { show(); requestAnimationFrame?.(show); };
    vv?.addEventListener?.('resize', onChange);
    window.addEventListener('webtmux-full-layout', onChange);
    this._renameWatch = () => {
      vv?.removeEventListener?.('resize', onChange);
      window.removeEventListener('webtmux-full-layout', onChange);
      this._renameWatch = null;
    };
  }

  _stopRenameWatch() { this._renameWatch?.(); this._unpadRename(); }

  // The rename field above the keyboard's top (rename-lift.js, webtmux-ios item 152): the
  // host's bottom inset now, the inset it will have once a field has the keyboard
  // (profile.fieldKeyboard), and the visual viewport. The sidebar's scroll box is scrolled
  // so the row's bottom sits above that line, with room added at the list's end when the
  // row is too near it to scroll so far. Synchronous: called before the field takes focus,
  // and again on every layout while the rename lasts (_keepRenameInView).
  _liftRename() {
    const el = this.renderRoot?.querySelector?.('.window-edit, .session-edit');
    if (!el || typeof window === 'undefined') return;
    let box = null;
    for (let n = el.parentNode; n; n = n.parentNode || n.host) {
      if (n.nodeType !== 1) continue;
      // A list grid's pages are not the box to lift in: the panel's own scroll is.
      if (n.classList?.contains('tg-scroller')) continue;
      const oy = getComputedStyle(n).overflowY;
      if (oy === 'auto' || oy === 'scroll') { box = n; break; }
    }
    if (!box) return;
    const vv = window.visualViewport;
    const kbTop = keyboardTop({ viewportHeight: window.innerHeight, profile: this.hostProfile,
                                visualBottom: vv ? vv.offsetTop + vv.height : null });
    if (kbTop === null) return;
    const b = box.getBoundingClientRect();
    // The full-screen list's head stays at the top while the list scrolls: the row's top
    // stays below it.
    const head = box === this ? this.renderRoot.querySelector('.full-head') : null;
    const top = head ? Math.max(b.top, head.getBoundingClientRect().bottom) : b.top;
    const r = el.getBoundingClientRect();
    const { scroll, pad } = renameLift({ row: { top: r.top, bottom: r.bottom }, kbTop,
      box: { top, scrollTop: box.scrollTop, scrollHeight: box.scrollHeight, clientHeight: box.clientHeight } });
    if (pad > 0) {
      const st = this._renamePad?.el === box ? this._renamePad : null;
      const base = st ? st.base : (parseFloat(getComputedStyle(box).paddingBottom) || 0);
      const extra = (st ? st.extra : 0) + pad;
      if (!st) this._renamePad = { el: box, base, prev: box.style.paddingBottom, prevTransition: box.style.transition };
      this._renamePad.extra = extra;
      box.style.transition = 'none';   // the room is there at once, not after the padding transition
      box.style.paddingBottom = `${base + extra}px`;
    }
    if (scroll > 0) box.scrollTop += scroll;
  }

  // The rename has ended: the list's end loses the room added for it.
  _unpadRename() {
    const st = this._renamePad;
    if (!st) return;
    this._renamePad = null;
    st.el.style.paddingBottom = st.prev;
    st.el.style.transition = st.prevTransition;
  }

  onSessionRenameKey(e, oldName) {
    if (e.key === 'Enter') {
      e.preventDefault();
      this.commitSessionRename(e, oldName);
      this.focusPanel();          // keep keyboard focus on the panel (parity with window rename)
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();        // don't also bubble to the panel's Escape (collapse)
      this.editingSession = '';   // cancel the edit only
      this.focusPanel();          // refocus so a second Escape collapses the panel
    }
  }

  commitSessionRename(e, oldName) {
    if (this.editingSession !== oldName) return;   // already handled (guards blur+Enter)
    this.editingSession = '';
    const name = e.target.value.trim();
    if (name && name !== oldName) this.unit?.renameSession(oldName, name);
  }

  // --- Preview pin (left of the × on a window row) ---
  // Toggles the window in the live preview (the bar tiles / corner boxes), exactly
  // as Ctrl+Alt+I does for the focused window — but for any row. The SplitManager
  // owns the preview, so this only asks (webtmux-preview-pin) and the answer comes
  // back as previewIds.
  _isPinned(win) { return (this.previewIds || []).includes(win.id); }

  _pinButton(win) {
    const on = this._isPinned(win);
    const label = on ? `Unpin ${win.index}: ${win.name || 'bash'}` : `Pin ${win.index}: ${win.name || 'bash'} to the pinned bar`;
    return html`<span
      class="pin ${on ? 'on' : ''}"
      role="button"
      aria-pressed=${on ? 'true' : 'false'}
      aria-label=${label}
      title=${label}
      @click=${(e) => { e.stopPropagation(); this.togglePreviewPin(win); }}
      @dblclick=${(e) => e.stopPropagation()}
      @mousedown=${(e) => e.stopPropagation()}
    ><svg viewBox="0 0 16 16" aria-hidden="true"><path
      d="M5.5 1.5h5l-.8 4.2 2.8 2.6v1.2H8.6V15l-.6.5-.6-.5V9.5H4.5V8.3l2.8-2.6z"
      fill=${on ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg></span>`;
  }

  togglePreviewPin(win) {
    if (!win?.id) return;
    window.dispatchEvent(new CustomEvent('webtmux-preview-pin', {
      detail: { windowId: win.id, session: win.session || this._ownSession(), index: win.index, name: win.name || 'bash' },
    }));
  }

  // --- Kill affordances (hover × on a window/session tab) ---
  // The window × does one of two things depending on where the window lives:
  //   • linked into other sessions too -> UNLINK it from this session (the window
  //     keeps running elsewhere). Non-destructive, so it fires without a confirm.
  //   • last session it's in -> KILL it (ends its processes). Destructive, so it
  //     confirms first — the × is small and hover-only, but a stray click still
  //     shouldn't tear down live work.
  //
  // The confirmation opens AT the × (`anchor`), not in the middle of the screen —
  // see confirm-popup.js for why. Anything but its Yes dismisses it untouched.
  // `win` is the ROW that was clicked, so the unlink removes the window from the
  // session that row is under — which in the tree need not be the session this pane
  // is viewing.
  killWindow(win, anchor) {
    if (!win) return;
    const windowId = win.id;
    if (this._windowLinkedElsewhere(win)) {
      this.unit?.unlinkWindow(windowId, win.session || '');   // remove it from THAT session
      return;
    }
    const label = `window ${win.index}: ${win.name || 'bash'}`;
    this._confirm.ask(anchor, {
      message: `Kill ${label}?\nThis ends its processes.`,
      yes: 'Kill',
      onConfirm: () => {
        this._noteKilling(makePending('window', windowKey(win.session || this._ownSession(), windowId), label));
        this.unit?.killWindow(windowId);
      },
    });
  }

  // The keyboard's way to the × (Ctrl+Alt+&): open the panel if it is shut, then ask
  // at the window's own row so the question sits next to what it is about.
  killWindowById(windowId) {
    const win = (this.layout?.windows || []).find((w) => w.id === windowId);
    if (!win) return;
    const row = { ...win, session: win.session || this._ownSession() };
    if (this.collapsed) this.revealPanel();
    this.updateComplete.then(() => {
      const w = CSS.escape(windowId);
      const el = this.renderRoot?.querySelector(`[data-win="${w}"][data-sess="${CSS.escape(row.session)}"]`)
        || this.renderRoot?.querySelector(`[data-win="${w}"]`) || this;
      this.killWindow(row, el);
    });
  }

  // A window is "linked elsewhere" when it belongs to more than one logical session.
  // The server-wide directory answers this for every row, including the ones in
  // sessions no pane is attached to (which carry no sessionCount of their own); the
  // current session's rows still prefer their own count, which is the same number.
  _windowLinkedElsewhere(win) {
    return this._sessionCount(win) > 1;
  }

  _sessionCount(win) {
    if (!win) return 1;
    if (win.sessionCount) return win.sessionCount;
    return sessionCountOf(this.layout?.allWindows, win.id);
  }

  // Tooltip/aria-label for a window's × — distinguishes the unlink case ("Remove
  // from session") from the kill case ("Kill window"), matching what the click does.
  // The menu's words for the same action: a short label and the consequence as a note.
  _windowKillWords(win) {
    const count = this._sessionCount(win);
    if (count > 1) {
      const others = count - 1;
      return { label: 'Remove from this session', note: `stays open in ${others} other session${others === 1 ? '' : 's'}` };
    }
    return { label: 'Kill window', note: 'ends its processes' };
  }

  _windowKillLabel(win) {
    const count = this._sessionCount(win);
    if (count > 1) {
      const others = count - 1;
      const where = win.session ? `from ${win.session}` : 'from this session';
      return `Remove window ${win.index} ${where} — stays open in ${others} other session${others === 1 ? '' : 's'}`;
    }
    return `Kill window ${win.index}: ${win?.name || 'bash'} — ends its processes`;
  }

  // Killing a session confirms first UNLESS it's empty (a single idle-shell window
  // with nothing running — the backend flags it), where there's no live work to
  // protect and the confirm is just friction.
  killSession(sessionName, anchor) {
    const sess = (this.layout?.sessions || []).find(s => s.name === sessionName);
    if (sess?.empty) {
      this._noteKilling(makePending('session', sessionKey(sessionName), `session “${sessionName}”`));
      this.unit?.killSession(sessionName);
      return;
    }
    this._confirm.ask(anchor, {
      message: `Kill session “${sessionName}” and all its windows?\nThis ends their processes.`,
      yes: 'Kill',
      onConfirm: () => {
        this._noteKilling(makePending('session', sessionKey(sessionName), `session “${sessionName}”`));
        this.unit?.killSession(sessionName);
      },
    });
  }

  // --- Pending-kill bars (see kill-pending.js) --------------------------------
  // A kill the server accepted but whose layout push has not landed yet gets a
  // bar on its row: without it, a row that sits untouched for seconds after a
  // confirmed click reads as "nothing happened". Marked here, settled by
  // _settleKills on every layout push. Replaced, never mutated — lit re-renders
  // on identity, and settle runs between renders.
  _noteKilling(pending) {
    this._killing.set(pending.key, pending);
    this.requestUpdate();
  }

  // One pass per layout push: prune what the new list no longer draws.
  _settleKills() {
    if (!this.layout || !this._killing.size) return;
    const gone = prunePending(this._killing, this.layout.sessions, this.layout.allWindows || [], this._ownSession());
    if (!gone.length) return;
    this._killing = new Map([...this._killing.entries()].filter(([, p]) => !gone.includes(p)));
    this.requestUpdate();
  }

  // The "+" at the end of a session's window list — one per session in the tree, so
  // the session it sits under is the session the window is created in.
  //
  // Our OWN session is deliberately sent as "" (the backend's "this pane's session")
  // rather than by name. tmux makes a new window current in the session it targeted,
  // and a split pane views its session through an ephemeral grouped shadow: naming
  // the base would create the window in the shared list but leave the pane sitting
  // where it was, so the "+" you just pressed would appear to do nothing. Sending ""
  // targets the pane's own client, which follows the new window — the behaviour the
  // default view's "+" has always had.
  newWindow(session = '', menu = 0) {
    this.unit?.newWindow(session === this._ownSession() ? '' : session, menu);
  }

  // Create a fresh session and switch this pane's view to it (the "+" at the end
  // of the session list, mirroring the windows "+"). The server names it.
  newSession() {
    this.unit?.newSession();
  }
}

// The persisted webtmux-local session order (array of session names), or [] if
// absent/corrupt. tmux itself has no session order, so this is a webtmux
// preference for how the sidebar lists sessions — shared via the common blob
// (@wt_common_state), so every browser and view profile on this server sees the same order.
function readSessionOrder() {
  const v = commonStore.get('sessionOrder', []);
  return Array.isArray(v) ? v.filter((n) => typeof n === 'string') : [];
}

// The persisted set of sessions folded away in the tree view, as a Set (stored as a
// plain array — the blob is JSON). Anything malformed reads as "nothing folded",
// which is the harmless answer: you see more than you asked for, not less.
function readCollapsed(sidebarSection) {
  const v = sidebarSection?.treeCollapsed;
  return new Set(Array.isArray(v) ? v.filter((n) => typeof n === 'string') : []);
}

customElements.define('webtmux-sidebar', WebtmuxSidebar);

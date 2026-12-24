// Top toolbar: a most-recently-accessed window strip on the LEFT and the sidebar
// toggle on the RIGHT. The SplitManager owns the data — it sets `recent`
// (up to `recentMax` {id,index,name,active,working,alert}) and `collapsed`, and
// handles clicks via `manager.pickRecentWindow(id)` /
// `manager.sidebar.toggleCollapsed()`.
//
// Folded (every page load), that is nearly all of it: the status gear, the strip, ⋯,
// NORMAL/COPY and the sidebar toggle. Everything else — the shortcuts list ⌨, the
// strip's own Recent ▾ options, find, split, Exposé, reader, save, scrollback, mouse,
// show/hide 👁 — is a ⋯ tool, so the strip gets the room.
//
// `recent` is only the TABS: the first `recentMax` remembered windows that the preview
// isn't already showing. Two kinds of entry are missing from it and neither is gone —
// a window sitting in the PiP or the preview bar is on screen and one click away, so it
// does not also spend a tab (`recentHeld` counts those), and a window pushed past the
// last slot keeps its place in line (`recentQueued` counts those). Both come back, in
// place, when a slot frees. See recents-strip.js.
//
// The strip ends in an OVERFLOW ARROW (`overflowAlerts`, also from the SplitManager):
// the windows that need attention and have no tab here, because a bounded strip
// cannot promise to hold every window that stops. Without it, "nothing in the strip is
// flashing" quietly meant "nothing in the few windows I happen to be keeping tabs on
// is flashing" — which is not a thing anyone can act on. Raising the tab count (the
// "Recent ▾" menu) shrinks that gap but never closes it; the arrow is what makes the
// remainder honest.
//
// Hovering a recent tab does NOT pop a thumbnail here any more: it asks the shared
// HoverPreview to show that window in a real terminal region (see hover-preview.js),
// which is bigger, in place, and the same behavior every other switcher now has.
import { LitElement, html, css, svg, render as litRender } from 'lit';
import { UI_FONT_CSS } from '../ui-font.js';
import { chord, IS_MAC } from '../os.js';
import { keyHints } from '../key-hints.js';
import { stateStore } from '../state-store.js';
import { settings } from '../settings-registry.js';
import { viewProfile } from '../view-profile.js';
import { recoveryWords } from '../page-recovery.js';
import { currentLauncher } from '../launcher-boot.js';
import { workClass, workLabel, workTip, workBadgeTip, workBadge, workBadgeModes, nextBadgeMode } from '../stoplight.js';
import { ALERT_CSS, alertClass, alertTip } from '../alert-flash.js';
import { GLOW_CSS, SOURCE, glows } from '../preview-glow.js';
import { STOPLIGHT_CSS } from '../stoplight-dot.js';
import { Tip, TIP_CSS } from '../tooltip.js';
import { pointerOrigin } from '../pointer-origin.js';
import { TileGridView, TapItems } from '../tile-grid-view.js';
import { surfaceSettings } from '../tile-grid.js';
import { TILE_GRID_CSS } from '../tile-label.js';
import { bindGrip } from '../touch-drag.js';
import { saveHint } from '../save-target.js';
import {
  DEFAULT_SAVE_SCOPE, SCOPE_OPTIONS, normalizeScope,
  downloadLabel, copyLabel, saveButtonLabel,
} from '../save-scope.js';
import {
  HISTORY_PRESETS, parseLimit, formatLines, formatBytes, windowUsage, resizePlan,
  configFileHint, workName, scrollbackHint, focusedWindow, windowTag, windowLimit,
} from '../scrollback.js';
import {
  THERE, TRANSFER_BLURB, UPLOAD_TITLE, DOWNLOAD_TITLE,
  uploadPlan, transferSummary, uploadLabel, transferHint,
  defaultTransferDir, transferPlaceholder,
} from '../file-transfer.js';
import { READ_ONLY_NOTICE } from '../write-guard.js';
import { countLabel, distanceLabel } from '../scrollback-find.js';
import { PIN_COLORS, MAX_PINS } from '../find-highlights.js';

// The match list's rows: one fixed height, so a row's offset is arithmetic.
// FIND_LIST_MAX_H is the most the list can show (the menu's 560px cap), so the
// rows drawn always cover the view without measuring it.
// The most of a reader's title or a mark's line a recents tab shows.
// The least gap a dropdown keeps from the window's left edge (_keepMenusOnScreen).
const MENU_EDGE = 4;
const ITEM_LABEL_MAX = 28;
// The panned strip's tile grid (tile-grid.js SURFACES.recents, item 233): its scroller
// keeps the strip's name, `.tabs`. The "⋯" after the tabs is a cell of its own.
const STRIP_GRID = surfaceSettings('recents', { scrollerClass: 'tabs' });
const STRIP_MORE = '\u0000more';
const FIND_ROW_H = 22;
const FIND_LIST_MAX_H = 560;
const FIND_OVERSCAN = 8;
import { copyText } from '../clipboard.js';
import { copyBuffers } from '../copy-buffer-store.js';
import { onScrollDefaultChange } from '../scroll-default.js';
import { SCROLL_MODES as SCROLL_ORDER, normalizeScrollMode as normalizeScroll } from '../terminal-unit.js';
import { wording, foldMouse } from '../touch-wording.js';
import { MOUSE_MODES as MOUSE_ORDER, normalizeMouseMode as normalizeMouse } from '../mouse-mode.js';
import { FONT_SIZE_DEFAULT, FONT_SIZE_MIN, FONT_SIZE_MAX, loadFontSize, clampFontSize } from '../font-size.js';
import {
  DEFAULT_FACES, SYSTEM_FACES, CANDIDATE_FACES, loadFontFamily, probeFace, coverageSummary, canvasMeasure,
} from '../font-family.js';
import {
  THEMES, DARK_THEMES, LIGHT_THEMES, APPEARANCES, APPEARANCE_LABELS, loadAppearance, loadDarkTheme, loadLightTheme, normalizeWeight, clampSpacing, SPACING_MIN, SPACING_MAX, SPACING_STEP,
  loadTheme, loadWeight, loadSpacing,
} from '../term-theme.js';
import {
  clampRecentsMax, fitTabCount, stripEdges, RECENTS_MIN, RECENTS_MAX, recentsPrefs, clampKept, clampPerPage, PER_PAGE_MIN, PER_PAGE_MAX,
  RECENT_DRAG_TYPE, recentDragPayload, parseRecentDrag,
  stripTrack, coverTrack, ARMED_TAB_MIN, armedShift,
} from '../recents-strip.js';
import { labelPrefs, windowLabel, windowTitle } from '../window-label.js';
import { KIND, kindOf, kindTraits, itemTitle, holdStands } from '../view-item.js';
import { ConfirmPopup, CONFIRM_CSS } from '../confirm-popup.js';
import { ItemMenu, ITEM_MENU_CSS } from '../item-menu.js';
import { FormSheet } from '../tool-form.js';
import { SURFACES, toolDef } from '../settings/tools.js';
import { proseMode, WEBGL_REASON } from '../prose-mode.js';

// Recent-tab label shape (LABEL_DEFAULTS, trimWindowName, windowLabel) lives in
// window-label.js — the preview's tiles are labelled by the same prefs.

// Scroll-wheel modes, in the order the toolbar cycles them — the one list
// terminal-unit.js owns. `name` is the short form the closed mouse button and the
// dropdown rows show; `hint` is the sentence beside it. (This control moved here from
// the sidebar, and then from a button of its own into the mouse-capture dropdown.)
const SCROLL_META = Object.fromEntries([['app', 'app'], ['buffer', 'buf'], ['adaptive-mode', 'auto'], ['adaptive-probe', 'auto+']].map(([k, name]) => [k, {
  name,
  // The sentence follows the device's input (touch-wording.js): a swipe or a tap on a touch screen.
  get hint() { return wording().scrollHints[k]; },
}]));

// Mouse click/drag modes — the same four-way question asked about the OTHER
// gesture: who gets a button press, the program or a text selection. See
// mouse-mode.js for what each one does.
//
// This used to need a distinguishing label ('sel app' next to '🖱 app') because the
// two axes were two adjacent buttons and nothing on either said which gesture it
// governed. Now they are two titled groups in one dropdown, so the group heading does
// that job and the mode keeps only its bare name.
const MOUSE_META = Object.fromEntries([['app', 'app'], ['buffer', 'buf'], ['adaptive-mode', 'auto'], ['adaptive-probe', 'auto+']].map(([k, name]) => [k, {
  name,
  // The sentence follows the device's input (touch-wording.js): a swipe or a tap on a touch screen.
  get hint() { return wording().mouseHints[k]; },
}]));

// The closed button has to answer "what am I in?" without a click, so it shows both
// current modes by their short names. A metaMap lookup that can't fail: an unknown
// stored mode falls back to the default rather than rendering `undefined`.
const modeName = (metaMap, cur) => (metaMap[cur] || metaMap['adaptive-probe']).name;

// Hovering the closed button says what is in force NOW, on both axes — one line
// each — and that a click offers the alternatives. Every mode's description lives
// in the dropdown, where it sits beside the choice it describes; repeating all
// eight here made a wall of text to read past the two lines that mattered.
const mouseCaptureTooltip = (mouseCur, scrollCur, fontPx, fontFace) => {
  const m = MOUSE_META[foldMouse(mouseCur)] || MOUSE_META['adaptive-probe'];
  const w = SCROLL_META[scrollCur] || SCROLL_META['adaptive-probe'];
  return [
    'Mouse capture — who gets your gestures, the program or TmuxToGo.',
    '',
    `${wording().mouseTitle} ${m.name} — ${m.hint}`,
    '',
    `${wording().scrollMenu}: ${w.name} — ${w.hint}`,
    '',
    `text: ${fontPx}px${fontFace ? ', ' + fontFace : ''} — size with ${chord('=')} / ${chord('−')}`,
    '',
    'Click to change any of them (▾).',
  ].join('\n');
};

// The split button's hover hint.
const SPLIT_TIP = [
  'Split view — split the focused view in two, left | right or top / bottom.',
  '',
  'Unlike tmux panes, which subdivide one window and travel with it, each view is independent: it shows any window from any session.',
  '',
  'Once split, the menu also adds a view across the whole screen: full height on the right, or full width along the bottom.',
  '',
  'The focused view has the bright frame; every switcher (recents, sidebar, Exposé) changes the window in it.',
  '',
  'Point near the top of a view for its controls: move it left / right / up / down, or close it. Drag a divider to resize.',
  '',
  `Click for the directions (▾). Shortcuts: ${chord('V')} chooses a direction, ${chord('%')} left | right, ${chord('"')} top / bottom, ${chord('X')} closes the focused view.`,
].join('\n');

// The Exposé button's icon. It used to be ▦ — a grid glyph that, next to the
// split button's ⊞, read as "another box" and said nothing about windows. Four
// UNEVEN tiles, each with a title bar, are the picture of "every window, spread
// out": uneven because a grid of identical cells is a table, and title bars
// because that is what makes a rectangle a window. Drawn rather than typed so it
// doesn't depend on a font having a usable glyph — the same lesson as the
// renderer's system-font fallback.
function workQueueIcon() {
  return html`
    <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
        <circle cx="3.6" cy="4.6" r="1.5"></circle>
        <circle cx="3.6" cy="10" r="1.5"></circle>
        <circle cx="3.6" cy="15.4" r="1.5"></circle>
        <line x1="8" y1="4.6" x2="18" y2="4.6"></line>
        <line x1="8" y1="10" x2="18" y2="10"></line>
        <line x1="8" y1="15.4" x2="18" y2="15.4"></line>
      </g>
    </svg>
  `;
}

function exposeIcon() {
  return html`
    <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round">
        <rect x="1.4" y="2.6" width="7.6" height="6.2" rx="1.2"></rect>
        <rect x="11" y="1.4" width="7.6" height="7.4" rx="1.2"></rect>
        <rect x="1.4" y="10.6" width="7.6" height="7.4" rx="1.2"></rect>
        <rect x="11" y="11.2" width="7.6" height="6.2" rx="1.2"></rect>
      </g>
      <g stroke="currentColor" stroke-width="1.1" stroke-linecap="round" opacity="0.75">
        <line x1="1.4" y1="4.6" x2="9" y2="4.6"></line>
        <line x1="11" y1="3.4" x2="18.6" y2="3.4"></line>
        <line x1="1.4" y1="12.6" x2="9" y2="12.6"></line>
        <line x1="11" y1="13.2" x2="18.6" y2="13.2"></line>
      </g>
    </svg>
  `;
}

// The overflow arrow's glyph: "there is more, that way". Drawn rather than typed for
// the same reason the Exposé icon is — a font without a usable ➜ would silently ship
// a tofu box on the one control whose entire job is to be noticed. A solid shaft into
// a filled head, so it still reads as an arrow at 14px and while flashing.
function overflowIcon() {
  return html`
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d="M1.5 8h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path>
      <path d="M9.5 3.4 14.6 8l-5.1 4.6z" fill="currentColor"></path>
    </svg>
  `;
}

// The tmux-activity spinner, drawn rather than typed — for the third time in this
// file, and this one had already shipped broken. It was the character ✳ (U+2733),
// which has emoji presentation: Chromium renders it from the color-emoji font, and a
// color-emoji glyph ignores `color` completely. The spinner had been painting itself
// green-on-navy for as long as it has existed, and NOTHING that recolors it — least
// of all the red "we lost tmux" state below — could ever have been visible.
//
// The same glyph also hid the rotation, and the reason is geometry, not fonts: an
// eight-spoke star is SYMMETRIC UNDER 45°, so a 45° notch maps it exactly onto
// itself. Every step this control has ever taken has been a no-op on screen.
//
// Hence SPIN_STEP_DEG = 22.5 — exactly half the symmetry period, which is the most
// distinguishable step a shape with 45° symmetry admits. The star simply alternates
// between spokes-on-the-axes and spokes-on-the-diagonals, which is unmistakable at
// 22px. The first fix instead tried a graded-opacity "bright spoke" to mark the
// heading; that works in principle but not at this size, and it only reads at all if
// the tail is dimmed to the point where the icon looks half-missing against the navy
// bar. Uniform spokes are both maximally visible AND legibly stepped, so there is
// nothing left to trade off.
//
// Geometry, in viewBox units on a 20x20 box centred at (10,10). The outer radius is
// capped so the round cap still fits: an <svg> clips at its viewport, so
// SPIN_OUTER + SPIN_WIDTH/2 must stay under 10 or the spoke tips get shaved off.
const SPIN_INNER = 3.4;
const SPIN_OUTER = 8.3;
const SPIN_WIDTH = 3.1;
export const SPIN_STEP_DEG = 22.5;

const SPIN_SPOKES = Array.from({ length: 8 }, (_, i) => {
  const a = (i * Math.PI) / 4;
  const sin = Math.sin(a), cos = Math.cos(a);
  return {
    x1: (10 + SPIN_INNER * sin).toFixed(2), y1: (10 - SPIN_INNER * cos).toFixed(2),
    x2: (10 + SPIN_OUTER * sin).toFixed(2), y2: (10 - SPIN_OUTER * cos).toFixed(2),
  };
});

// The spokes are interpolated with lit's `svg` tag, NOT `html`. A nested html``
// template is parsed as an HTML fragment even when it lands inside an <svg>, so its
// <line>s are created in the XHTML namespace and the browser draws exactly nothing —
// no error, no warning, an empty 20x20 box that looks like the icon was never wired
// up. (The other two icons in this file get away with plain html`` because their
// shapes are literal children of one <svg> the HTML parser handles as foreign
// content; only INTERPOLATED children need this.)
function spinIcon() {
  return html`
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
      <g stroke="currentColor" stroke-width=${SPIN_WIDTH} stroke-linecap="round">
        ${SPIN_SPOKES.map((s) => svg`
          <line x1=${s.x1} y1=${s.y1} x2=${s.x2} y2=${s.y2}></line>
        `)}
      </g>
    </svg>
  `;
}

// Exposé's hover text. The trackpad gesture is listed HERE, on the button that
// does the same thing, because that is where someone looking for "how do I get
// all my windows" is already pointing — the shortcuts overlay only helps people
// who already knew to open it. Mac-only, matching the gesture's own gating in
// SplitManager (a ctrl+wheel on other platforms is still page zoom).
// The scrollback reader button (reader-view.js).
const READER_TIP = `Capture and View (${chord('R')}) — a second, read-only view: a capture of the focused pane's whole history, `
  + 'shown in its place, at the same size. To see both, split (⌃⌥Enter): the new pane '
  + 'opens on the window the capture was taken from, so you can read there while you keep typing '
  + 'in the live pane; the live pane never goes into copy mode.\n\n'
  + 'It is a snapshot: new output shows as a count in its header — click the count to '
  + 'read again at the end, or ↻ to read again where you are.\n\n'
  + 'A capture is what a pane shows, as a window is: pick a window while it is focused and the window '
  + 'takes its place; pick a capture in the sidebar, beneath its window, '
  + `(${chord('G')}) and it takes the focused pane's place. What a pane showed before is kept — `
  + 'a window in the sidebar and recents, a capture in that list, which shows it again or deletes it.\n\n'
  + 'Keys there: ↑ ↓ PgUp PgDn Home End to move; m marks (or unmarks) the line you clicked, '
  + `[ and ] step between marks; the sidebar's marks (${chord('G')}) reach all of them.\n\n`
  + `Like any view, it has the keyboard while it is focused; click another view (or ${chord('O')}) to type there.`;

const EXPOSE_TIP = 'Exposé — a thumbnail of every window across all sessions.'
  + (IS_MAC ? '\n\nTrackpad: spread two fingers to open it, spread again for 9 smaller tiles;'
            + '\npinch back to 4, and pinch once more to close.' : '')
  + `\n\nShortcut: ${chord('F')}`;

const WORK_QUEUE_TIP = 'Work Queue — the windows grouped by what they are doing:\nneeds you, stopped, busy but green, busy. Chips hide a group.';
// The spinner's hover hint ends with what clicking it does. It is a separate
// constant because the sentences ABOVE it are the link's own report, shared
// verbatim with the menu (see _linkDetail) — only this tail belongs to the hint.
const LINK_MENU_HINT = '\n\nClick for the connection in full, and for tmux\'s own settings.';

// The per-tab × hint. A function rather than an inline string because _syncTabHover
// has to be able to say it too: after a × click the pointer is left sitting on the
// NEXT tab's ×, and re-hinting it with the tab's own text would describe a control
// the pointer isn't on. Only the CURRENT window's tab names the shortcut: ⌃⌥D
// removes the window you are on, so on any other tab it would promise the wrong one.
const closeTabTip = (active) =>
  'Remove this tab from Recent.\n\nThe window keeps running — this does not close or kill it.'
  + (active ? `\n\nShortcut: ${chord('D')}` : '');

class TmuxToGoToolbar extends LitElement {
  static properties = {
    recent: { type: Array },
    collapsed: { type: Boolean },
    // Current scroll-wheel mode (mirror of the focused unit's setting). Set from
    // the 🖱 menu; one of SCROLL_ORDER.
    scrollMode: { type: String },
    // Current mouse click/drag mode (mirror of the focused unit's setting).
    // Set from the 🖱 menu; one of MOUSE_ORDER.
    mouseMode: { type: String },
    // True when the focused split region's active pane is in tmux copy/view mode.
    // Reflected to the `copymode` attribute so :host() can recolor the whole bar.
    copyMode: { type: Boolean, reflect: true, attribute: 'copymode' },
    // The focused view is a scrollback reader: the find bar is always up for it.
    readerFocused: { type: Boolean },
    // How many copy buffers actually hold something. Shown on the mode pill so a
    // clipboard you have been filling up says so from the toolbar, without the
    // sidebar having to be open.
    bufferCount: { type: Number },
    // Preview state (SplitManager sets): how many windows are in the preview,
    // whether it's hidden, and whether the focused pane's window is one of them.
    previewCount: { type: Number },
    previewHidden: { type: Boolean },
    previewHasFocused: { type: Boolean },
    // Terminal > Text, 'mono' | 'smart' (prose-mode.js, item 278): read from proseMode.
    proseText: { type: String },
    // Whether the build-id chip on the far left is shown. Hidden by default;
    // toggled by Ctrl+Alt+B (see the shortcuts overlay). Persisted per browser.
    showBuild: { type: Boolean },
    // Save dropdown: whether it's open, and the transient result banner it shows
    // (null | {state:'saving'|'ok'|'err', text}). Both set by this component and,
    // for saveStatus, by the SplitManager when a server-side save resolves.
    saveOpen: { type: Boolean },
    // Which half the save form shows: 'buffer' (Save Buffer) or 'transfer' (Transfer Files).
    saveMode: { type: String },
    saveStatus: { type: Object },
    // This tmuxtogo was started without `-w` (see write-guard.js). Reflected to a
    // `readonly` attribute so :host([readonly]) can grey out the controls that
    // would change tmux, and rendered as a badge — a viewer who is told is not a
    // viewer hunting for the click that works.
    readOnly: { type: Boolean, reflect: true, attribute: 'readonly' },
    // One transient line of explanation (read-only refusals, and the controller's
    // "refuse, don't guess" errors). '' = nothing to say. Set by the SplitManager.
    notice: { type: String },
    // Where a save would land, as the server describes it (a SaveEnv; see
    // webtty/savepath.go). Requested when the dropdown opens and rendered as its
    // hint line, so an invisible pane directory is disclosed before a failed save
    // rather than after one. Null until the answer arrives.
    saveInfo: { type: Object },
    // WHICH buffer a save means — the whole scrollback or just the visible screen
    // (see save-scope.js). Qualifies BOTH destinations in the dropdown, and is
    // re-set to the default every time the menu opens: "entire buffer" is the
    // answer that should never depend on what someone picked an hour ago.
    saveScope: { type: String },
    // What the user has picked to upload — an uploadPlan (see file-transfer.js),
    // or null when nothing is chosen. Held here rather than read out of the file
    // input at send time because a <input type=file> cannot be re-filled
    // programmatically, so the pick has to survive the re-renders that the
    // progress banner causes.
    uploadPick: { type: Object },
    // Whether an upload may replace files that are already there. Defaults to
    // false and resets with every pick: "replace" is a decision about ONE
    // transfer, and a sticky tick is how a folder upload silently overwrites work
    // somebody else did on that machine in between.
    uploadOverwrite: { type: Boolean },
    // The window the shared HoverPreview is currently showing ('' = none), the
    // session it was reached through, and the surface it came from (preview-glow.js
    // SOURCE). The tab you are pointing at is marked dashed; a tab for a window
    // previewed from ANYWHERE ELSE glows. Set by the SplitManager.
    previewWindow: { type: String },
    previewSession: { type: String },
    previewSource: { type: String },
    // The window a two-finger feed is on (outlined, scrolled into view, not yet current).
    feedWindow: { type: String },
    feedSession: { type: String },
    // The reader or mark (a view item's id, view-item.js) the sidebar's or the
    // strip's preview is showing: its tab is marked as a window's is.
    previewItemId: { type: String },
    // The window (and session) of the split view under the pointer: its tab glows.
    paneWindow: { type: String },
    paneSession: { type: String },
    // Scrollback form (Settings > Terminal > Scrollback): whether it's open, the server's last report
    // (a tmux.HistoryReport plus an action outcome — see webtty/history.go), the
    // transient banner under it, and the pending "this rebuilds panes" question.
    // The report is what makes a pane's ACTUAL capacity visible, as opposed to
    // the option that only governs the next pane to be created.
    historyOpen: { type: Boolean },
    historyInfo: { type: Object },
    historyStatus: { type: Object },
    historyConfirm: { type: Object },
    // Whether the mouse-capture dropdown is open (the two gesture modes live in it).
    mouseMenuOpen: { type: Boolean },
    // Terminal text size in px, and whether the view profile has a pick (font-size.js);
    // set by the SplitManager whenever it changes.
    fontSize: { type: Number },
    fontSizeChosen: { type: Boolean },
    // Terminal face ('' default, 'system', or a name — font-family.js), whether the
    // face list is unfolded, and what probing has found so far ({ face: result }).
    fontFamily: { type: String },
    fontListOpen: { type: Boolean },
    fontProbe: { type: Object },
    // Colour theme, text weight and letter spacing (term-theme.js), the view profile's.
    termTheme: { type: String },
    // Bumped by every applied look, so the theme rows redraw when only appearance moved.
    themeRev: { type: Number },
    fontWeight: { type: String },
    letterSpacing: { type: Number },
    // Recent-tab label shape (see LABEL_DEFAULTS) + whether its little menu is open.
    showSession: { type: Boolean },
    trimName: { type: Boolean },
    labelMenuOpen: { type: Boolean },
    // How many tabs the strip holds. Mirrors the shared toolbar.recentMax pref; the
    // SplitManager is what actually enforces it (see setRecentsMax).
    recentMax: { type: Number },
    // Tabs on screen at once on a panning strip (0 on a fitted one): toolbar.recentPerPage.
    recentPerPage: { type: Number },
    // How many recent windows are currently standing down because the preview is
    // showing them (see recents-strip.js). Not tabs — these draw nothing. It is here
    // so the "Recent ▾" menu survives previewing every recent window at once, and so
    // the strip can explain the tab that disappeared when a window was previewed.
    recentHeld: { type: Number },
    // How many remembered windows are queued behind the last tab because the cap ran
    // out (see recents-strip.js). They are not lost — the head of that queue takes the
    // next slot that frees — so the "Recent ▾" menu says how many are waiting, right
    // beside the number that decides it.
    recentQueued: { type: Number },
    // The head of that queue, handed over so its tab can be MEASURED without being
    // shown (see .rtab.spare and _fitStrip). Null when the queue is empty, or when the
    // user's cap rather than the width is what is holding it back — then there is
    // nothing a wider window would let in, so there is nothing to measure.
    recentNext: { type: Object },
    // Everything the strip remembers: tabs + queue + the ones the preview is holding.
    // The clear affordance is about this number, not about the tabs — clearing only
    // what is drawn is precisely the treadmill it exists to end (see clearRecents).
    recentTotal: { type: Number },
    // The strip PANS rather than fits (recents-strip.js stripPans: a touch-only screen,
    // or the native app). Reflected as [pans], which the strip's scrolling CSS keys on.
    stripPans: { type: Boolean, reflect: true, attribute: 'pans' },
    // A drag along the strip rearranges it: the stable order only (toolbar.recentOrder).
    // In the last-used order a tab still drags onto a view, but the strip takes no drop.
    stripReorders: { type: Boolean },
    // The split button's ▾ menu (left | right, or top / bottom).
    splitMenuOpen: { type: Boolean },
    // The clear-the-strip question asked from a host's tools list, shown as a form of
    // its own (askClearRecentsAlone): no page control asked, so none to anchor at.
    clearAsk: { type: Boolean },
    // The docked pinned bar's edge while it is on screen beside the terminal, else ''
    // (SplitManager sets, from pip.barDocked). On a touch screen the tray then carries
    // "Pinned bar position" (tools.pinnedBar); its ▾ menu below.
    pinnedBarEdge: { type: String },
    pinnedBarMenuOpen: { type: Boolean },
    // The folded tools (split, Exposé, reader, save buffer, transfer files, mouse,
    // preview add) are on the toolbar. Folded away by default, every time the page
    // loads: on a laptop the room is the recents strip's.
    toolsOpen: { type: Boolean },
    // The settings groups a native host draws itself (host bridge `hostSettings`);
    // see _hostsGroup.
    hostSettings: { type: Array },
    // Recents drag-reorder: the tab being dragged, and the insertion GAP the drop
    // would land in (0..n, -1 = not over the strip).
    dragKey: { type: String },
    dropIndex: { type: Number },
    // tmux-activity spinner position, in increments (rendered as rotation).
    activity: { type: Number },
    // The spinner's OTHER job: the health of the link to tmux — 'live', 'slow' (asked,
    // not answered yet) or 'lost' — with how many regions are in each failing state:
    // closed socket vs open-but-mute vs merely late (see SplitManager._refreshConnection
    // and link-health.js). `disconnected` is the old boolean, kept because the red
    // state's aria-label and pulse are the same thing they always were.
    linkState: { type: String },
    disconnected: { type: Boolean },
    lostRegions: { type: Number },
    stalledRegions: { type: Number },
    slowRegions: { type: Number },
    // A fourth answer (link-status.js): a closed socket that IS being retried, or one
    // opening — the page working on it. Drawn orange and pulsing, where `lost` (red)
    // is kept for what nobody is retrying. retryingRegions counts them.
    linkRetrying: { type: Boolean },
    // For a host (bridge feature `landing`, landing-state.js): the view is still landing after a
    // reconnect; and the window the main terminal actually draws (null while held hidden).
    landing: { type: Boolean },
    shownWindow: { type: String },
    // The page's recovery state (page-recovery.js): { phase, attempt, max, nextAt, ... }, for the words.
    recovery: { type: Object },
    ladder: { type: Object },
    retryingRegions: { type: Number },
    // The spinner's THIRD job: it is the button that opens the link menu — the
    // connection in longhand, and the tmux settings that have nowhere else to live.
    // tmuxSettings is the server's last TmuxSettings report (see pkg/tmux/settings.go),
    // null until one arrives; tmuxSettingsBusy covers the round trip after a toggle,
    // so the checkbox stays on what tmux says rather than jumping to what was clicked.
    linkMenuOpen: { type: Boolean },
    tmuxSettings: { type: Object },
    tmuxSettingsBusy: { type: Boolean },
    // Flashing windows with no tab of their own — see the overflow arrow below.
    // [{id, session, index, name, alert}], most recently raised first.
    overflowAlerts: { type: Array },
    // Find in scrollback (see scrollback-find.js; the session itself is
    // manager.find). The field shows whenever the focused pane is in copy mode —
    // that is when there is a scrollback on screen to search — and also when
    // findOpen says the user asked for it (⌃⌥S, or clicking into the field)
    // from normal mode. × dismisses it until copy mode is next entered.
    findOpen: { type: Boolean },
    findMenuOpen: { type: Boolean },
    _findDismissed: { state: true },
    // The unfolded tools did not fit the toolbar, so they hang below it (_fitTools).
    _toolsTray: { state: true },
    // The layout profile a native host set through the host bridge (host-bridge.js),
    // or null — always null in a browser. Reflected to attributes the CSS below hides
    // controls by: recents-only, hosted-status, hosted-tools, hosted-mode, hosted-sidebar
    // (and hosted-expose, hosted-pinned: the tray buttons that only open a view the
    // host has its own button for are then not rendered at all, _hostsControl).
    hostProfile: { type: Object },
  };

  // TIP_CSS is appended so the hover hint is byte-identical to the sidebar's.
  static styles = [UI_FONT_CSS, css`
    :host {
      display: flex;
      align-items: center;
      height: var(--ttg-toolbar-h, 44px);
      box-sizing: border-box;
      background: var(--ttg-c-16213e, #16213e);
      border-bottom: 1px solid var(--ttg-c-0f3460, #0f3460);
      padding: 0 8px;
      gap: 8px;
      flex: 0 0 auto;
      z-index: 70;
      transition: background 0.15s, border-color 0.15s;
    }
    /* COPY MODE: recolor the entire toolbar so it's unmistakable which mode the
       focused pane is in. Amber = copy/view mode; default navy = normal input. */
    :host([copymode]) {
      background: var(--ttg-c-7a4a12, #7a4a12);
      border-bottom-color: var(--ttg-c-f0a742, #f0a742);
    }
    /* The strip is FITTED, not scrolled: the manager draws only as many tabs as there
       is room for and queues the rest (see recents-strip.js "the width cap"). So this
       box never has anything to scroll — overflow:hidden is the backstop for the one
       frame between a resize and the re-measure, not the mechanism.
       position:relative makes it the containing block for the width probe below. */
    .tabs {
      display: flex;
      align-items: center;
      gap: 6px;
      overflow: hidden;
      position: relative;
      flex: 1 1 auto;
      min-width: 0;
    }
    /* …EXCEPT on touch (:host([pans]), recents-strip.js stripPans). A phone has room for
       two or three tabs, and fitting there left a one-tab switcher; a finger pans a row
       for free. So the strip draws every tab the cap allows, in fixed PAGES of tabs
       (the shared tile grid, tile-grid-view.js, item 233): .tabs-grid is the grid's
       container and its scroller keeps the name .tabs. A one-finger horizontal pan
       turns the pages (native scrolling, snapped), the dots show while it moves, and
       a faint fade marks the end with more. Every tab of a page has one width. */
    .tabs-grid { position: relative; flex: 1 1 auto; min-width: 0; align-self: stretch; }
    .tabs-grid .tabs { display: block; gap: 0; overflow-y: hidden; -webkit-overflow-scrolling: touch; }
    .tabs-grid .tg-cell { display: flex; align-items: center; }
    .tabs-grid .rtab { flex: 1 1 auto; min-width: 0; width: 100%; }
    .tabs-grid .rtab .tab { flex: 1 1 auto; min-width: 0; overflow: hidden; }
    .tabs-grid .rtab .wname { min-width: 0; }
    .tabs-grid .rtab .ttg-grip, .tabs-grid .rtab .tap-close { min-width: 30px; }
    /* The armed tab keeps its cell: its grip and × take the room of its dot and badge
       (the hint beside it says both), and its button gives the rest to the name. In a cell
       too narrow for the three it lies over its neighbour (_placeArmedTab), opaque. */
    .tabs-grid .rtab.armed { gap: 3px; position: relative; z-index: 2; background: var(--ttg-c-16213e, #16213e); }
    .tabs-grid .rtab.armed .work, .tabs-grid .rtab.armed .work-age { display: none; }
    .tabs-grid .rtab .tab { padding-left: 8px; padding-right: 8px; }
    .tabs-grid .strip-more { margin: 0 auto; }
    :host([pans]) .tabs.fade-start {
      -webkit-mask-image: linear-gradient(to right, transparent 0, #000 18px);
      mask-image: linear-gradient(to right, transparent 0, #000 18px);
    }
    :host([pans]) .tabs.fade-end {
      -webkit-mask-image: linear-gradient(to left, transparent 0, #000 18px);
      mask-image: linear-gradient(to left, transparent 0, #000 18px);
    }
    :host([pans]) .tabs.fade-start.fade-end {
      -webkit-mask-image: linear-gradient(to right, transparent 0, #000 18px, #000 calc(100% - 18px), transparent 100%);
      mask-image: linear-gradient(to right, transparent 0, #000 18px, #000 calc(100% - 18px), transparent 100%);
    }
    /* THE TRACK UNDER THE SYSTEM'S SIDE STRIP (recents-strip.js stripTrack). A host that
       reserves a vertical strip at a screen edge (profile barStrip) lets the track run
       on under it, to that edge: the track takes the extension as negative margin (and
       the row's own 8px padding with it), and the grid keeps that part out of its pages
       (_stripInset: box().lead / trail), so every page's tabs, the last one's too, land
       clear of the strip. Everything else in the row stays
       where it was. --ttg-strip-x is the extension; the attributes strip-left/right are
       set only while the row meets the strip. */
    :host([strip-right]) .tabs-grid { margin-right: calc(-1 * var(--ttg-strip-x, 0px) - 8px); }
    :host([strip-left]) .tabs-grid { margin-left: calc(-1 * var(--ttg-strip-x, 0px) - 8px); }
    /* THE ROW UNDER THE HOST'S STATUS CORNER (recents-strip.js coverTrack, profile
       cornerCover): the track runs on to the row's end under the system's clock and icons,
       and the grid keeps --ttg-cover-x of it out of its pages (_stripInset), so the last
       tab and the "⋯" scroll clear. A fitted (unpanned) strip just ends before it. */
    :host([cover-right][pans]) .tabs-grid { margin-right: -8px; }
    :host([cover-left][pans]) .tabs-grid { margin-left: -8px; }
    :host([cover-right]:not([pans])) { padding-right: calc(var(--ttg-cover-x, 0px) + 8px); }
    :host([cover-left]:not([pans])) { padding-left: calc(var(--ttg-cover-x, 0px) + 8px); }
    /* A phone-width panned strip: tighter tabs, so three or more are on screen at once
       on a ~370px strip (the closed foldable's) rather than two. Long names ellipsize;
       the full name is in the tab's hint and the sidebar. */
    @media (max-width: 659px) {
      :host([pans]) .tabs { gap: 4px; }
      :host([pans]) .rtab { gap: 3px; }
      :host([pans]) .tab { padding: 5px 8px; font-size: 13px; gap: 4px; }
      :host([pans]) .tab .wname { max-width: 11ch; }
      /* …but not on the grid's tabs: their cell is the bound (item 250: the tabs share
         the whole strip when they all fit, and a long name gets that room). */
      :host([pans]) .tabs-grid .tab .wname { max-width: none; }
    }
    /* The width probe: the next window in line, rendered for its WIDTH alone. Taken out
       of the flow (absolute) so it costs no space, hidden so it is never seen, and inert
       so it can't be hovered, dragged or clicked — but still laid out, which is the
       whole point: _fitStrip measures a real tab instead of guessing at one.
       Anchored to the RIGHT edge so that, in a strip narrower than the probe, it hangs
       off the left: absolutely positioned boxes still count toward their scroll
       container's scrollable overflow, but overflow past the start edge never does.
       max-content pins its width to the natural one either way. */
    .rtab.spare {
      position: absolute;
      right: 0;
      top: 0;
      width: max-content;
      visibility: hidden;
      pointer-events: none;
    }
    .label {
      color: var(--ttg-c-666666, #666); font-size: 12px; margin-right: 2px; white-space: nowrap; flex: 0 0 auto;
      background: none; border: none; padding: 2px 4px; border-radius: 4px;
      font-family: inherit; cursor: pointer;
    }
    .label:hover { color: var(--ttg-c-9fc4ff, #9fc4ff); background: var(--ttg-c-1a1a2e, #1a1a2e); }

    /* Clear the whole strip. Hung off the "Recent" label, revealed on hover, because
       it is a rare gesture that must not sit permanently next to the ordinary ones —
       and because the label is exactly the thing it is about.

       Its space is RESERVED even while it is invisible, rather than the button being
       taken out of the flow. The tabs are width-fitted to what is left of the toolbar
       (see _fitStrip), so a control that only claimed room once the pointer arrived
       would re-measure the strip on hover and could drop a tab out from under the very
       pointer that revealed it. Only the ink comes and goes. */
    .label-clear {
      flex: 0 0 auto;
      margin-right: 2px;
      padding: 2px 3px;
      border: none;
      background: none;
      color: var(--ttg-c-6b7ba8, #6b7ba8);
      font-size: 12px;
      line-height: 1;
      font-family: inherit;
      border-radius: 4px;
      cursor: pointer;
      opacity: 0;
      /* Invisible means unclickable: an opacity-0 button still takes clicks, and this
         one is destructive. Keyboard focus re-enables it via :focus-within below, so
         it stays reachable without a pointer. */
      pointer-events: none;
      transition: opacity 0.12s ease;
    }
    .label-wrap:hover .label-clear,
    .label-wrap:focus-within .label-clear { opacity: 1; pointer-events: auto; }
    .label-clear:hover { color: var(--ttg-c-e94560, #e94560); background: var(--ttg-c-1a1a2e, #1a1a2e); }
    /* Nothing to clear: no ink, no target, even on hover. */
    .label-clear[disabled] { opacity: 0 !important; pointer-events: none !important; }

    /* A recents entry = the status dot + the tab, as one drag unit. The dot lives
       OUTSIDE the tab button on purpose: inside, it sat on the tab's own background,
       and a red dot on the selected tab's red fill was nearly invisible — exactly
       when you most want to see it. Out here it always has the toolbar behind it. */
    .rtab {
      position: relative;
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .rtab[draggable] { cursor: grab; user-select: none; }
    /* A strip of one is the one case _fitStrip can't fix by dropping tabs: the floor
       is one (fitTabCount, "one tab that overflows beats no strip at all"), so when the
       toolbar leaves less room than a single tab needs, that tab used to hang past the
       strip's edge. Instead it gives way: the dot and duration badge keep their size and
       the name ellipsizes first, then the tab itself is clipped. Only a LONE tab may
       shrink — the fit measures drawn tabs, and tabs that shrank to fit would never be
       dropped. Clipping the .rtab also clips its drop line, which is harmless: a strip
       of one has nothing to reorder against. */
    .tabs.solo .rtab:not(.spare) { flex: 0 1 auto; min-width: 0; overflow: hidden; }
    .tabs.solo .rtab:not(.spare) .tab { flex: 0 1 auto; min-width: 0; overflow: hidden; }
    .tabs.solo .rtab:not(.spare) .wname { min-width: 0; }
    .rtab.dragging { opacity: 0.4; cursor: grabbing; }
    /* A reader's or a mark's tab (view-item.js): its kind's glyph stands where a
       window's index is, in the mark colour the readers draw marks in. */
    .tab.item .sess { color: var(--ttg-c-f0a742, #f0a742); }
    .tab.item .wname { font-style: italic; }
    /* Insertion line for the reorder drop, drawn in the gap before this entry (or
       after the last one). Same vocabulary as the sidebar's window-list reorder. */
    .rtab.drop-before::before,
    .rtab.drop-end::after {
      content: '';
      position: absolute;
      top: 2px;
      bottom: 2px;
      width: 2px;
      border-radius: 2px;
      background: var(--ttg-c-4a9eff, #4a9eff);
      box-shadow: 0 0 6px rgba(var(--ttg-c-4a9eff-rgb, 74, 158, 255), 0.9);
    }
    .rtab.drop-before::before { left: -4px; }
    .rtab.drop-end::after { right: -4px; }

    /* Working-status dot: green = working, green ring = working in the background,
       amber = prompting (blocked on your answer), red = waiting for work to do,
       unfilled = not reporting. Clients drive it with: tmux set -w @ttg_working
       1|3|2|0 (set -u to clear). The words live in stoplight.js — every surface that
       shows this dot says them the same way, and hovering it prints the whole key. */
    /* Look and colours: .stoplight in STOPLIGHT_CSS (stoplight-dot.js). */

    /* The always-visible "how long has it been like this" reading (workBadge() in
       stoplight.js) — the answer someone scanning the whole strip needs without
       hovering anything. Muted (not competing with the window name for attention)
       but readable at a glance — 9px measured too small in practice. Hovering it
       explains the mechanism (workBadgeTip()), same as hovering the dot explains
       the colour. The .cyclable variant (both readings exist) invites a click to
       switch between them — see _cycleBadgeMode(). */
    /* .work-age's look is in STOPLIGHT_CSS (stoplight-dot.js). */

    /* The attention flash itself (.ttg-alert and friends) is spliced in from
       alert-flash.js — the sidebar rows and the preview tiles flash for the same
       windows, and a signal that pulses differently in each place stops reading as
       one signal. Colour says WHICH transition, matching the dot you'd have seen. */

    /* OVERFLOW ARROW: the strip holds a bounded number of tabs, and the windows that
       need you do not care about that. When a window drops out of green with no tab, no preview tile
       and no region of its own, this arrow appears at the end of the strip and flashes
       in its place — so "nothing is flashing" can be trusted to mean "nothing needs
       you", which is the only thing that makes the flashes worth watching at all.
       Reuses .tbtn's shape (it is an action, not a tab) with the count beside it.

       It sits just PAST .tabs rather than inside it. The strip scrolls horizontally
       once the tabs outgrow the bar, and a warning that can scroll out of sight is
       not a warning — this is the one control in here that has to be on screen
       whenever it exists. */
    .oflow {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 28px;
      box-sizing: border-box;
      padding: 0 8px;
      margin-left: 2px;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-dddddd, #ddd);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 4px;
      cursor: pointer;
      font-family: var(--ttg-ui-font);
      font-variant-numeric: tabular-nums;
      font-size: 12px;
      white-space: nowrap;
    }
    .oflow:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    .oflow svg { display: block; }
    .oflow .n { font-weight: 600; letter-spacing: 0.02em; }

    .tab {
      display: inline-flex;
      align-items: baseline;
      gap: 6px;
      flex: 0 0 auto;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-dddddd, #ddd);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 6px 14px;
      font-size: 14px;
      cursor: pointer;
      white-space: nowrap;
      max-width: 340px;
      font-family: var(--ttg-ui-font);
      transition: all 0.15s;
    }
    .tab:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    .tab.active { background: var(--ttg-c-e94560, #e94560); border-color: var(--ttg-c-e94560, #e94560); color: var(--ttg-c-ffffff, #fff); }
    /* On screen in another split view. Clicking brings it into the focused view (the
       two views trade windows), so it is NOT dimmed like a dead control — just a
       dotted edge, so you can see it is already showing somewhere. */
    .tab.elsewhere { border-style: dotted; }
    .tab .sess { color: var(--ttg-c-4a9eff, #4a9eff); font-size: 11px; opacity: 0.85; flex: 0 0 auto; font-variant-numeric: tabular-nums; }
    .tab.active .sess { color: var(--ttg-c-ffd7de, #ffd7de); }
    /* The tab whose window the shared hover preview is currently showing. Dashed,
       not filled: the preview is transient and nothing has been committed yet, so it
       must not look like the selected tab. */
    .tab.previewing { border-style: dashed; border-color: var(--ttg-c-4fd6ff, #4fd6ff); color: var(--ttg-c-ffffff, #fff); }
    /* …and the tab a finger TAPPED to preview it (the tile grid's hold, tile-grid-view.js): the same dashed edge,
       made unmistakable — a tinted fill and a ring — because on a touch screen it is
       the only sign that the strip is holding a preview for a second tap to take. */
    /* The tapped tab's drag handle (touch-drag.js): only it takes the finger for a drag,
       so the strip still pans everywhere else. */
    .rtab .ttg-grip {
      flex: 0 0 auto; align-self: stretch;
      display: inline-flex; align-items: center; justify-content: center;
      min-width: 40px; min-height: 44px; margin: -4px 2px -4px 0;
      border-radius: 6px;
      font-size: 18px; line-height: 1;
      color: var(--ttg-c-4fd6ff, #4fd6ff);
      background: var(--ttg-c-0f3460, #0f3460);
      box-shadow: inset 0 0 0 1px var(--ttg-c-4fd6ff, #4fd6ff);
      touch-action: none; cursor: grab;
      -webkit-user-select: none; user-select: none;
      -webkit-touch-callout: none; -webkit-user-drag: none;
    }
    /* Six dots, drawn — never a font glyph (touch-drag.js GRIP_DOTS_CSS). */
    .rtab .ttg-grip::after { content: ''; display: block; width: 10px; height: 16px; background-image: radial-gradient(circle, currentColor 1.7px, transparent 2.1px); background-size: 5px 5.334px; background-repeat: repeat; }
    /* The tapped tab's × (touch): its hover ×, at touch size, OUTSIDE the tab button at
       its trailing edge — a second tap aimed at the tab cannot land on it. The hit area
       is the strip's full height (44 px); the mark itself is compact. */
    .rtab .tap-close {
      flex: 0 0 auto; align-self: stretch;
      display: inline-flex; align-items: center; justify-content: center;
      min-width: 40px; min-height: 44px; margin: -4px 0 -4px 2px;
      cursor: pointer; -webkit-tap-highlight-color: transparent; touch-action: manipulation;
      -webkit-user-select: none; user-select: none;
    }
    .rtab .tap-close > span {
      width: 24px; height: 24px; border-radius: 50%;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 17px; line-height: 1;
      color: var(--ttg-c-ffffff, #fff);
      background: var(--ttg-c-e94560, #e94560);
    }
    .tab.tapped {
      border-style: dashed; border-color: var(--ttg-c-4fd6ff, #4fd6ff); color: var(--ttg-c-ffffff, #fff);
      background: rgba(79, 214, 255, 0.16);
      box-shadow: 0 0 0 1px var(--ttg-c-4fd6ff, #4fd6ff);
    }
    .tab .wname { overflow: hidden; text-overflow: ellipsis; }
    /* Per-tab remove-from-recents affordance: hidden until the tab is hovered. */
    .tab .close {
      display: none;
      flex: 0 0 auto;
      align-self: center;
      margin-left: 2px;
      width: 16px;
      height: 16px;
      line-height: 16px;
      text-align: center;
      border-radius: 3px;
      color: var(--ttg-c-aaaaaa, #aaa);
      font-size: 15px;
    }
    .tab:hover .close { display: inline-block; }
    .tab .close:hover { background: var(--ttg-c-e94560, #e94560); color: var(--ttg-c-ffffff, #fff); }
    .sidebar-toggle {
      flex: 0 0 auto;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-cccccc, #ccc);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      width: 32px;
      height: 32px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
    }
    .sidebar-toggle:hover { border-color: var(--ttg-c-e94560, #e94560); color: var(--ttg-c-ffffff, #fff); }

    /* Toolbar action buttons (moved out of the sidebar): split-add, Exposé, scroll
       mode, keyboard shortcuts. Icon-only by default; the stateful scroll button
       adds .text for a small current-mode label. Grouped to the right, just left
       of the copy-mode pill. */
    .tbtn {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      height: 32px;
      box-sizing: border-box;
      padding: 0 9px;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-cccccc, #ccc);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      cursor: pointer;
      font-size: 16px;
      white-space: nowrap;
    }
    .tbtn:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    /* The folded tools, laid out as if they were the toolbar's own children. */
    .tools { display: contents; }
    /* …unless they do not fit (a phone, a narrow window): then they hang just under
       the toolbar, wrapped onto as many rows as they need, so fold, NORMAL, the
       preview and sidebar toggles keep their places on screen instead of being pushed
       past its right edge (see _fitTools). Not clipped, so the menus still drop down
       from their buttons. */
    .tools.tray,
    :host([recents-only]) .tools,
    :host([hosted-tools]) .tools {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      align-items: center;
      gap: 8px;
      position: fixed;
      /* --ttg-tray-*: under a toolbar row drawn in a host's panel region (js/panel-region.js) */
      top: var(--ttg-tray-top, calc(var(--ttg-toolbar-h, 44px) + var(--ttg-host-inset-top, 0px)));
      right: var(--ttg-tray-right, var(--ttg-host-inset-right, 0px));
      max-width: var(--ttg-tray-maxw, var(--ttg-blk-maxw, 100vw));   /* a host's blocked rectangles: js/panel-region.js */
      box-sizing: border-box;
      padding: 6px 8px;
      background: var(--ttg-c-16213e, #16213e);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-top: none;
      border-radius: 0 0 0 8px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    }
    :host([copymode]) .tools.tray,
    :host([copymode][recents-only]) .tools,
    :host([copymode][hosted-tools]) .tools { background: var(--ttg-c-7a4a12, #7a4a12); border-color: var(--ttg-c-f0a742, #f0a742); }
    /* A native host's profile (host-bridge.js). Each control the host draws itself is
       hidden here; one it does not name stays. The status menu, its gear gone, opens
       from the top right under the toolbar, where the tools tray hangs too. */
    :host([hosted-status]) .spin-wrap { display: contents; }
    :host([hosted-status]) .spin { display: none; }
    :host([hosted-status]) .link-menu {
      position: fixed; left: auto;
      top: calc(var(--ttg-tray-top, calc(var(--ttg-toolbar-h, 44px) + var(--ttg-host-inset-top, 0px))) + 6px);
      right: calc(var(--ttg-tray-right, var(--ttg-host-inset-right, 0px)) + 6px);
      max-height: var(--ttg-tray-maxh, calc(100vh - var(--ttg-toolbar-h, 44px) - var(--ttg-host-inset-top, 0px) - var(--ttg-blk-floor, 0px) - 16px));
    }
    :host([hosted-tools]) .tbtn.fold,
    :host([hosted-mode]) .mode,
    :host([hosted-sidebar]) .sidebar-toggle,
    :host([recents-only]) .build,
    :host([recents-only]) .tsep { display: none; }
    /* One size folded or out, in one place (next to NORMAL), so it toggles under a
       still pointer: the tools open to its left. */
    .tbtn.fold { width: 34px; padding: 0; font-size: 15px; }
    .tbtn.fold.on { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); background: var(--ttg-c-1d3157, #1d3157); }
    /* Drawn (SVG) icon rather than a glyph: strokes inherit the button's colour,
       so hover/pressed states keep working without per-icon rules. */
    .tbtn.icon { padding: 0 8px; }
    .tbtn.icon svg { display: block; }
    /* Stateful button (scroll mode): show a small text label beside the glyph. */
    .tbtn.text {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: var(--ttg-c-9fc4ff, #9fc4ff);
      font-family: var(--ttg-ui-font);
    }
    /* A thin divider separating the action group from the recent-tabs strip. */
    /* FIND IN SCROLLBACK. One compact row that sits between the recents strip
       and the action buttons. Its width comes out of the strip — the strip is
       fitted to what is left (see _fitStrip), so tabs that no longer fit queue
       behind the last one exactly as they do on a narrow window — rather than
       out of the buttons, which keep their places so a wheel notch that enters
       copy mode never moves a button out from under the pointer. Where the
       strip has no more to give, the field leaves the row instead (see _fitFind). */
    .find {
      position: relative;
      flex: 0 1 auto;
      min-width: 0;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      height: 32px;
      box-sizing: border-box;
      padding: 0 3px 0 8px;
      background: var(--ttg-c-0b1020, #0b1020);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      font-family: var(--ttg-ui-font);
    }
    /* THE FIND FIELD IN A CROWDED ROW (item 255; never under a host). It sits in the
       row only while the row holds all of it beside a strip of one tab's room: the strip
       gives way first (basis 0, so its tabs do not compete), then the input narrows.
       Otherwise it hangs under the toolbar's left end (.hung), clear of the capture
       pill at the terminal's right, and every button stays where it was. */
    :host([find-inline]) > .tabs,
    :host([find-inline]) > .tabs-grid { flex-basis: 0; min-width: 120px; }
    :host([find-inline]) .find-q { min-width: 90px; }
    .find.hung {
      position: fixed;
      left: 8px;
      top: calc(var(--ttg-toolbar-h, 44px) + var(--ttg-host-inset-top, 0px) + 4px);
      z-index: 80;
      max-width: calc(100vw - 16px);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    }
    .find:focus-within { border-color: var(--ttg-c-4a9eff, #4a9eff); }
    :host([copymode]) .find { border-color: var(--ttg-c-f0a742, #f0a742); }
    .find-q {
      width: 150px;
      min-width: 60px;
      flex: 0 1 auto;
      background: transparent;
      color: var(--ttg-c-e8eefc, #e8eefc);
      border: none;
      outline: none;
      font: inherit;
      /* It searches terminal text, so what is typed reads as the terminal does. */
      font-family: var(--ttg-code-font);
      font-size: 12px;
      padding: 0 4px;
    }
    .find-q.bad { color: var(--ttg-c-ff8a80, #ff8a80); }
    .find-q::placeholder { color: var(--ttg-c-6f7fa8, #6f7fa8); }
    .find-b {
      flex: 0 0 auto;
      height: 24px;
      min-width: 24px;
      padding: 0 5px;
      box-sizing: border-box;
      background: none;
      color: var(--ttg-c-9fc4ff, #9fc4ff);
      border: 1px solid transparent;
      border-radius: 4px;
      font: inherit;
      font-size: 12px;
      cursor: pointer;
    }
    .find-b:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    .find-b.on { background: var(--ttg-c-0f3460, #0f3460); border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    .find-b:disabled { opacity: 0.35; cursor: default; border-color: transparent; }
    .find-n {
      flex: 0 0 auto;
      color: var(--ttg-c-9fc4ff, #9fc4ff);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      padding: 0 4px;
      white-space: nowrap;
    }
    .find-n.none { color: var(--ttg-c-ff8a80, #ff8a80); }
    /* The dropdown: options in words, where the buffer came from, and every
       match. Left-aligned under the field (the field sits mid-toolbar, so
       there is room both ways and the list reads from where you typed). */
    .find-menu {
      position: absolute;
      top: calc(100% + 6px);
      left: 0;
      z-index: 95;
      width: min(560px, 94vw);
      max-height: min(70vh, 560px);
      box-sizing: border-box;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      background: var(--ttg-c-0b1020, #0b1020);
      border: 1px solid var(--ttg-c-4a9eff, #4a9eff);
      border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
      font-size: 12px;
      color: var(--ttg-c-e8eefc, #e8eefc);
    }
    .find-opts { display: flex; flex-wrap: wrap; gap: 6px 14px; }
    .find-opts label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; color: var(--ttg-c-cfd8f0, #cfd8f0); }
    .find-info { display: flex; align-items: center; gap: 8px; color: var(--ttg-c-8fa3c8, #8fa3c8); font-size: 11px; }
    .find-info .grow { flex: 1 1 auto; }
    .find-err { color: var(--ttg-c-ff8a80, #ff8a80); font-size: 11px; white-space: pre-wrap; }
    .find-list {
      overflow-y: auto;
      /* Room for a few rows even under a long highlight list above it. */
      min-height: 96px;
      flex: 1 1 auto;
      border-top: 1px solid var(--ttg-c-0f3460, #0f3460);
    }
    /* Virtualised: .find-rows is as tall as every match together, and only the
       rows in view are drawn, each placed at its own offset. So rows have ONE
       fixed height (FIND_ROW_H) — the offsets are computed, not measured. */
    .find-rows { position: relative; }
    .find-row {
      position: absolute;
      left: 0;
      right: 0;
      height: 22px;
      box-sizing: border-box;
      line-height: 16px;
      display: flex;
      gap: 8px;
      align-items: baseline;
      padding: 3px 6px;
      border-radius: 4px;
      cursor: pointer;
      white-space: pre;
      overflow: hidden;
    }
    .find-row:hover { background: var(--ttg-c-16213e, #16213e); }
    .find-row.cur { background: var(--ttg-c-0f3460, #0f3460); outline: 1px solid var(--ttg-c-4a9eff, #4a9eff); }
    .find-row .where { flex: 0 0 7.5em; text-align: right; color: var(--ttg-c-6f7fa8, #6f7fa8); font-size: 11px; font-variant-numeric: tabular-nums; }
    /* A matched line of terminal text: code font, as the terminal draws it. */
    .find-row .text { overflow: hidden; text-overflow: ellipsis; color: var(--ttg-c-cfd8f0, #cfd8f0); font-family: var(--ttg-code-font); }
    .find-row mark { background: var(--ttg-c-f0a742, #f0a742); color: var(--ttg-c-16213e, #16213e); border-radius: 2px; }
    /* Pinned finds. In the field: one dot per pin, in its colour — click to put
       that find back in the field. Outside it (field hidden): the same dots as a
       chip, so marks still on screen are never unexplained. */
    .pin-dots { display: inline-flex; align-items: center; gap: 3px; padding: 0 3px; flex: 0 0 auto; }
    .pin-dot {
      width: 11px; height: 11px; padding: 0; border-radius: 50%;
      border: 1px solid rgba(0, 0, 0, 0.5); cursor: pointer;
    }
    .pin-dot.hidden { opacity: 0.3; }
    .pin-dot.cur { outline: 2px solid var(--ttg-c-ffffff, #fff); outline-offset: 1px; }
    .pin-chip {
      flex: 0 0 auto; display: inline-flex; align-items: center; gap: 3px;
      height: 32px; box-sizing: border-box; padding: 0 8px;
      background: var(--ttg-c-0b1020, #0b1020); border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 6px; cursor: pointer;
    }
    .pin-chip:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); }
    .find-pins { display: flex; flex-direction: column; gap: 4px; border-top: 1px solid var(--ttg-c-0f3460, #0f3460); padding-top: 6px; }
    .find-pins .head { display: flex; align-items: center; color: var(--ttg-c-9fc4ff, #9fc4ff); font-size: 11px; }
    .find-pins .head .grow { flex: 1 1 auto; }
    .pin-row { flex: none; display: flex; align-items: center; gap: 8px; padding: 2px 4px; border-radius: 4px; }
    .pin-row:hover { background: var(--ttg-c-16213e, #16213e); }
    .pin-row.cur { background: var(--ttg-c-0f3460, #0f3460); }
    .pin-row .q { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: pre; cursor: pointer; }
    .pin-row .q.hidden { opacity: 0.45; text-decoration: line-through; }
    .pin-row .tag { color: var(--ttg-c-6f7fa8, #6f7fa8); font-size: 10px; }
    .pin-row .cnt { color: var(--ttg-c-8fa3c8, #8fa3c8); font-size: 11px; white-space: nowrap; }
    .pin-swatch {
      width: 14px; height: 14px; padding: 0; border-radius: 3px; cursor: pointer;
      border: 1px solid rgba(0, 0, 0, 0.5); flex: 0 0 auto;
    }

    .tsep {
      flex: 0 0 auto;
      width: 1px;
      height: 22px;
      background: var(--ttg-c-0f3460, #0f3460);
      margin: 0 2px;
    }

    /* Action button in its pressed/open state (e.g. the save button while its
       dropdown is showing). */
    .tbtn.on { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); background: var(--ttg-c-0f3460, #0f3460); }

    /* Save-buffer control: a normal .tbtn that toggles a dropdown anchored beneath
       it. The wrapper is the positioning context; a transparent full-screen
       backdrop closes the menu on an outside click. */
    .save-wrap { position: relative; flex: 0 0 auto; display: inline-flex; }
    .save-backdrop { position: fixed; inset: 0; z-index: 90; background: transparent; }
    .save-menu {
      position: absolute;
      top: calc(100% + 6px);
      /* Right-aligned, not left. Both buttons that open this menu sit near the
         right end of the toolbar, so a left-anchored panel grows toward — and
         past — the window's right edge; the scrollback menu was already spilling
         a little before the wider transfer sections made it obvious. Same rule
         popup-place.js calls align:'right', in CSS because this menu is
         positioned by the stylesheet rather than measured in JS. */
      right: 0;
      z-index: 95;
      min-width: 330px;
      /* The dropdown now holds four sections (scope, download, save, transfer),
         which on a short window is taller than the viewport. Capping it and
         scrolling INSIDE keeps the last section reachable; without this the
         transfer controls simply fall off the bottom of the screen with nothing
         to indicate they are there. */
      max-width: min(620px, 94vw);
      max-height: min(78vh, 660px);
      /* An explicit width is required, not merely nice: this menu is positioned
         against .save-wrap, which is the width of the ⤓ button, so shrink-to-fit
         has ~28px of "available space" to work with and collapses the panel to
         its min-width no matter what max-width says. Without .wide below, the
         two transfer columns silently stack back into one. */
      overflow-y: auto;
      box-sizing: border-box;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      background: var(--ttg-c-0b1020, #0b1020);
      border: 1px solid var(--ttg-c-4a9eff, #4a9eff);
      border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
      font-family: var(--ttg-ui-font);
    }
    /* Wide enough for the transfer pair to sit in two columns. Applied only when
       those sections are actually rendered — a read-only server shows a sentence
       in their place, and a 600px panel around one sentence is just a big hole. */
    .save-menu.wide { width: min(600px, 94vw); }
    .save-item {
      display: flex;
      align-items: center;
      gap: 8px;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-e8eefc, #e8eefc);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 13px;
      cursor: pointer;
      text-align: left;
    }
    .save-item:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    /* Download and copy are two destinations for the SAME buffer, so they sit
       side by side. They wrap onto two rows when the menu is narrow (the
       read-only menu has no .wide), rather than squeezing the labels. */
    .save-pair { display: flex; flex-wrap: wrap; gap: 8px; }
    .save-pair .save-item { flex: 1 1 200px; justify-content: center; }
    .save-sep { height: 1px; background: var(--ttg-c-0f3460, #0f3460); }
    /* The scope chooser sits ABOVE both destinations, because it qualifies both:
       whichever button you press next, this is which buffer it means. */
    .save-scope { display: flex; flex-direction: column; gap: 4px; }
    .save-scope-opt {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 6px 8px;
      border: 1px solid transparent;
      border-radius: 6px;
      cursor: pointer;
      color: var(--ttg-c-c9d4e8, #c9d4e8);
      font-size: 12px;
      line-height: 1.35;
    }
    .save-scope-opt:hover { background: var(--ttg-c-14233f, #14233f); }
    .save-scope-opt.on { border-color: var(--ttg-c-4a9eff, #4a9eff); background: var(--ttg-c-14233f, #14233f); color: var(--ttg-c-e8eefc, #e8eefc); }
    .save-scope-opt input { margin: 2px 0 0; accent-color: var(--ttg-c-4a9eff, #4a9eff); cursor: pointer; }
    .save-scope-note { display: block; color: var(--ttg-c-6b7690, #6b7690); font-size: 10.5px; margin-top: 2px; }
    .save-label { color: var(--ttg-c-9fc4ff, #9fc4ff); font-size: 11px; letter-spacing: 0.02em; }
    .save-row { display: flex; gap: 6px; }
    .save-path {
      flex: 1 1 auto;
      min-width: 0;
      box-sizing: border-box;
      background: var(--ttg-c-05070f, #05070f);
      color: var(--ttg-c-e8eefc, #e8eefc);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      padding: 7px 9px;
      font-size: 12px;
      /* A file path: code font. */
      font-family: var(--ttg-code-font);
    }
    .save-path:focus { outline: none; border-color: var(--ttg-c-4a9eff, #4a9eff); }
    .save-go {
      flex: 0 0 auto;
      background: var(--ttg-c-e94560, #e94560);
      color: var(--ttg-c-ffffff, #fff);
      border: 1px solid var(--ttg-c-e94560, #e94560);
      border-radius: 6px;
      padding: 7px 14px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .save-go:hover { background: var(--ttg-c-ff5c78, #ff5c78); }
    /* Server-side saving has nowhere to write (see save-target.js's blocked
       case). The controls stay VISIBLE but dead: hiding them would leave the
       "Save on the machine tmux runs on" heading describing nothing, and the
       warning below explains why they're greyed. */
    .save-go[disabled], .save-path[disabled] {
      opacity: 0.4;
      cursor: not-allowed;
      background: var(--ttg-c-2a2f3f, #2a2f3f);
      border-color: var(--ttg-c-2a2f3f, #2a2f3f);
      color: var(--ttg-c-9aa3b8, #9aa3b8);
    }
    .save-go[disabled]:hover { background: var(--ttg-c-2a2f3f, #2a2f3f); }
    /* The settled answer to "which directory?", kept in view (and correctable)
       rather than hidden once given — it is a claim about this deployment, and a
       wrong one is exactly what makes files land where nobody looks. */
    .save-dir-note {
      display: flex; align-items: center; gap: 8px;
      color: var(--ttg-c-9fc4ff, #9fc4ff); font-size: 11.5px;
    }
    .save-dir-note b { color: var(--ttg-c-e8eefc, #e8eefc); font-weight: 600; overflow-wrap: anywhere; }
    .save-dir-change {
      margin-left: auto; flex: 0 0 auto;
      background: none; border: none; padding: 2px 4px;
      color: var(--ttg-c-6b7690, #6b7690); font-size: 11px; font-family: inherit;
      text-decoration: underline; cursor: pointer;
    }
    .save-dir-change:hover { color: var(--ttg-c-9fc4ff, #9fc4ff); }
    .save-hint { color: var(--ttg-c-6b7690, #6b7690); font-size: 10.5px; line-height: 1.4; white-space: pre-line; overflow-wrap: anywhere; }
    /* The destination is NOT what the label above the input implies (the pane's
       directory isn't visible here, or isn't writable). It has to look different,
       not merely read differently — this is the line that stops a save from
       failing in a way that looks like the user's mistake. */
    .save-hint.warn {
      color: var(--ttg-c-ffc9a3, #ffc9a3);
      background: var(--ttg-c-3a2a14, #3a2a14);
      border: 1px solid var(--ttg-c-7a5a24, #7a5a24);
      border-radius: 5px;
      padding: 6px 8px;
    }
    .save-status {
      font-size: 11.5px;
      padding: 6px 8px;
      border-radius: 5px;
      overflow-wrap: anywhere;
    }
    .save-status.saving { background: var(--ttg-c-14233f, #14233f); color: var(--ttg-c-9fc4ff, #9fc4ff); }
    .save-status.ok { background: var(--ttg-c-103524, #103524); color: var(--ttg-c-6ee7a8, #6ee7a8); border: 1px solid var(--ttg-c-1f6b45, #1f6b45); }
    .save-status.err { background: var(--ttg-c-3a1420, #3a1420); color: var(--ttg-c-ff9db0, #ff9db0); border: 1px solid var(--ttg-c-7a2438, #7a2438); }
    /* "The file is already there" is the one save error the user can answer in
       place, so it gets a button rather than just a sentence. */
    .save-status.confirm { background: var(--ttg-c-33260f, #33260f); color: var(--ttg-c-f2c774, #f2c774); border: 1px solid var(--ttg-c-7a5a24, #7a5a24); }
    /* An upload that mostly worked. Looks like 'confirm' because it is the same
       kind of news — something needs your attention, nothing is lost — but it is
       deliberately a DIFFERENT state name, because the dropdown renders the
       Overwrite button from the state alone and this banner has nothing left to
       overwrite. Its text runs to several lines (one per file that didn't land),
       hence the pre-line. */
    .save-status.partial {
      background: var(--ttg-c-33260f, #33260f);
      color: var(--ttg-c-f2c774, #f2c774);
      border: 1px solid var(--ttg-c-7a5a24, #7a5a24);
      white-space: pre-line;
      max-height: 140px;
      overflow-y: auto;
    }
    .save-confirm { display: flex; gap: 6px; margin-top: 6px; }
    .save-confirm button {
      background: var(--ttg-c-7a2438, #7a2438);
      color: var(--ttg-c-ffffff, #fff);
      border: 1px solid var(--ttg-c-aa3333, #a33);
      border-radius: 5px;
      padding: 4px 10px;
      font-size: 11px;
      cursor: pointer;
    }
    .save-confirm button.cancel { background: var(--ttg-c-2a2f3f, #2a2f3f); color: var(--ttg-c-cccccc, #ccc); border-color: var(--ttg-c-0f3460, #0f3460); }

    /* ---- file transfer -----------------------------------------------------
       Two sections that move whole FILES between the machine this browser runs
       on and the machine tmux runs on (see file-transfer.js).

       They deliberately reuse the save chrome (.save-row/.save-path/.save-go)
       rather than growing a second look, with one addition that is not
       decoration: .xfer-dir, the line naming BOTH machines in the direction the
       bytes travel. It is styled as the loudest thing in its section because it
       is the only defence against the one mistake this feature can make — an
       upload the user reads as a download, which on a shared machine means
       overwriting the good copy with the stale one. */
    /* Upload and download sit SIDE BY SIDE. Stacked, they pushed the download
       section below the fold of a 720px-tall window — a feature you have to
       scroll a dropdown to discover is one most people never find. Two columns
       also state the thing the headings are working to say: these are one pair of
       opposite directions, not two unrelated tools.

       They wrap back to one column when there is no room (a phone, a narrow
       window), which is the case the scrolling cap above still covers. */
    .xfer-pair { display: flex; gap: 12px; align-items: flex-start; flex-wrap: wrap; }
    .xfer-pair > .xfer { flex: 1 1 250px; min-width: 0; }
    .xfer { display: flex; flex-direction: column; gap: 6px; }
    .xfer-dir {
      color: var(--ttg-c-9fc4ff, #9fc4ff);
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: 0.01em;
      overflow-wrap: anywhere;
    }
    .xfer-lbl { color: var(--ttg-c-6b7690, #6b7690); font-size: 10.5px; }
    .xfer-pick { display: flex; gap: 6px; flex-wrap: wrap; }
    /* The file inputs themselves are hidden and driven by their labels: a bare
       <input type=file> renders as an OS-styled button that cannot be made to
       match anything around it, and its text ("No file chosen") contradicts the
       summary line below. */
    .xfer-btn {
      flex: 1 1 auto;
      text-align: center;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-e8eefc, #e8eefc);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 5px;
      padding: 5px 8px;
      font-size: 11px;
      cursor: pointer;
    }
    .xfer-btn:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); }
    .xfer-btn input { display: none; }
    .xfer-sum {
      display: flex;
      align-items: baseline;
      gap: 6px;
      color: var(--ttg-c-6ee7a8, #6ee7a8);
      font-size: 11px;
      overflow-wrap: anywhere;
    }
    .xfer-ow {
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--ttg-c-9fc4ff, #9fc4ff);
      font-size: 10.5px;
      cursor: pointer;
    }
    .xfer-ow input { accent-color: var(--ttg-c-4a9eff, #4a9eff); cursor: pointer; }
    /* Full width: it is the button that acts, and it restates the destination. */
    .xfer-go { width: 100%; }

    /* ---- read-only mode (server started without -w) ------------------------
       Two visible effects. The badge SAYS so, once, next to the build chip; the
       rules below grey out every control that would change tmux — the recent-tab
       switcher (a select-window moves the shared console), copy mode, and the
       whole "save on the machine tmux runs on" half of the save dropdown. The
       controls that only rearrange this browser (split, Exposé, preview, mouse
       mode, sidebar toggle) stay live: read-only is about tmux, not about the UI. */
    .ro-badge {
      flex: 0 0 auto;
      background: var(--ttg-c-33260f, #33260f);
      color: var(--ttg-c-f2c774, #f2c774);
      border: 1px solid var(--ttg-c-7a5a24, #7a5a24);
      border-radius: 5px;
      padding: 3px 7px;
      font-size: 10.5px;
      letter-spacing: 0.04em;
      cursor: default;
    }
    :host([readonly]) .tabs,
    :host([readonly]) .mode { opacity: 0.45; pointer-events: none; }
    :host([readonly]) .save-ro { color: var(--ttg-c-f2c774, #f2c774); font-size: 11px; line-height: 1.4; }

    /* Scrollback-buffer control. Reuses the save dropdown's chrome wholesale
       (.save-menu/.save-row/.save-path/.save-go/.save-status/.save-confirm) —
       it is the same kind of object in the same place, and a second set of the
       same rules is a second set to keep in step. Only what is genuinely new
       lives here: a fullness gauge, the per-pane breakdown, and the preset chips. */
    .save-menu.hist { min-width: 340px; max-width: min(380px, 92vw); }
    .hist-num {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      color: var(--ttg-c-9fc4ff, #9fc4ff);
    }
    .hist-num b { color: var(--ttg-c-e8eefc, #e8eefc); font-weight: 600; }
    /* The gauge. Blue while there is room; amber once the buffer is full, which
       is not decoration — a full buffer is already dropping the oldest lines, and
       that is the moment worth noticing BEFORE the output you wanted is gone. */
    .hist-bar {
      position: relative;
      height: 8px;
      border-radius: 4px;
      background: var(--ttg-c-14233f, #14233f);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      overflow: hidden;
    }
    .hist-fill {
      position: absolute;
      top: 0; bottom: 0; left: 0;
      background: var(--ttg-c-4a9eff, #4a9eff);
      transition: width 0.2s;
    }
    .hist-bar.full .hist-fill { background: var(--ttg-c-f0a742, #f0a742); }
    .hist-panes { display: flex; flex-direction: column; gap: 2px; }
    .hist-pane {
      display: flex;
      gap: 8px;
      font-size: 10.5px;
      font-variant-numeric: tabular-nums;
      color: var(--ttg-c-6b7690, #6b7690);
      white-space: nowrap;
    }
    .hist-pane.on { color: var(--ttg-c-9fc4ff, #9fc4ff); }
    /* The pane's running command: code font. */
    .hist-pane .cmd {
      flex: 1;
      font-family: var(--ttg-code-font);
      color: var(--ttg-c-9aa4bf, #9aa4bf);
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .hist-pane.on .cmd { color: var(--ttg-c-e8eefc, #e8eefc); }
    .hist-presets { display: flex; gap: 4px; flex-wrap: wrap; }
    .hist-preset {
      background: var(--ttg-c-14233f, #14233f);
      color: var(--ttg-c-9fc4ff, #9fc4ff);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 2px 7px;
      font-size: 10.5px;
      font-family: inherit;
      cursor: pointer;
    }
    .hist-preset:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    /* "Clear" is destructive in the quiet way — nothing looks different afterwards
       except that the history is gone — so it is styled as a warning rather than
       as another neutral row. */
    .hist-clear {
      background: var(--ttg-c-2a1a20, #2a1a20);
      color: var(--ttg-c-ff9db0, #ff9db0);
      border: 1px solid var(--ttg-c-7a2438, #7a2438);
      border-radius: 4px;
      padding: 5px 8px;
      font-size: 11px;
      font-family: inherit;
      cursor: pointer;
    }
    .hist-clear:hover { background: var(--ttg-c-3a1420, #3a1420); color: var(--ttg-c-ffffff, #fff); }
    /* "Save for next time" is a normal, safe action — it writes a config file and
       changes nothing running — so it is styled as a quiet secondary button rather
       than borrowing the destructive red of Clear. */
    .hist-persist {
      background: var(--ttg-c-14233f, #14233f);
      color: var(--ttg-c-9fc4ff, #9fc4ff);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 5px 8px;
      font-size: 11px;
      font-family: inherit;
      cursor: pointer;
      text-align: left;
    }
    .hist-persist:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    /* The "start it again afterwards" tickbox, shown only when tmux actually knows
       the window's launch command. Same shape as the save dropdown's scope options,
       since it is the same kind of thing: a choice about what the button you are
       looking at will do. */
    .hist-rerun {
      display: flex;
      gap: 6px;
      align-items: flex-start;
      padding: 6px;
      border: 1px solid var(--ttg-c-7a5a24, #7a5a24);
      border-radius: 4px;
      background: var(--ttg-c-241b0d, #241b0d);
      color: var(--ttg-c-f2c774, #f2c774);
      font-size: 11px;
      line-height: 1.4;
      cursor: pointer;
    }
    .hist-rerun input { margin: 2px 0 0; accent-color: var(--ttg-c-f0a742, #f0a742); cursor: pointer; }
    /* The transient explanation line (read-only refusals, controller refusals).
       Sits in the bar itself so it is visible wherever the click happened. */
    .notice {
      flex: 1 1 auto;
      min-width: 0;
      background: var(--ttg-c-33260f, #33260f);
      color: var(--ttg-c-f2c774, #f2c774);
      border: 1px solid var(--ttg-c-7a5a24, #7a5a24);
      border-radius: 5px;
      padding: 3px 8px;
      font-size: 11px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Picture-in-Picture toggle (left of the sidebar toggle). Highlights when on.
       The ◳ glyph reads as an inset in the upper-right — the PiP's default corner. */
    .pip-toggle {
      flex: 0 0 auto;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-cccccc, #ccc);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 6px;
      width: 32px;
      height: 32px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
    }
    .pip-toggle:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    .pip-toggle.on {
      background: var(--ttg-c-0f3460, #0f3460);
      border-color: var(--ttg-c-4a9eff, #4a9eff);
      color: var(--ttg-c-ffffff, #fff);
    }

    /* Copy pill (second from the right). Shows the focused pane's mode — green-ish
       = NORMAL, amber = COPY — and OPENS THE COPY-BUFFER PANEL, which holds the
       button that flips the mode. Mode and buffers are one subject (you enter copy
       mode in order to fill the buffers), so the pill leads to both rather than
       being a one-trick switch; ⌃⌥[ still flips the mode with no panel at all. */
    .mode {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 32px;
      box-sizing: border-box;
      padding: 0 12px;
      border-radius: 6px;
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-9fe3bd, #9fe3bd);
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.04em;
      font-family: var(--ttg-ui-font);
      white-space: nowrap;
      transition: all 0.15s;
    }
    .mode:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    .mode .mdot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--ttg-c-37d17a, #37d17a);
      box-shadow: 0 0 5px rgba(55, 209, 122, 0.7);
    }
    .mode.copy {
      background: var(--ttg-c-f0a742, #f0a742);
      border-color: var(--ttg-c-f0a742, #f0a742);
      color: var(--ttg-c-2a1902, #2a1902);
    }
    .mode.copy .mdot {
      background: var(--ttg-c-2a1902, #2a1902);
      box-shadow: none;
    }
    /* How many buffers are being held, shown only once there is more than one —
       i.e. once the pill leads somewhere with a choice in it. */
    .mode .bufn {
      padding: 1px 5px;
      border-radius: 8px;
      background: rgba(var(--ttg-c-4a9eff-rgb, 74, 158, 255), 0.22);
      border: 1px solid rgba(var(--ttg-c-4a9eff-rgb, 74, 158, 255), 0.55);
      color: var(--ttg-c-cfe3ff, #cfe3ff);
      font-size: 10.5px;
      line-height: 1.3;
    }
    .mode.copy .bufn {
      background: rgba(42, 25, 2, 0.18);
      border-color: rgba(42, 25, 2, 0.5);
      color: var(--ttg-c-2a1902, #2a1902);
    }

    /* tmux-activity spinner, far left. Advances one notch (SPIN_STEP_DEG) every time
       tmuxtogo sends tmux a command, debounced — so it flicks when you switch/rename/capture
       and sits still when nothing is talking to tmux. A liveness tell you can read
       out of the corner of your eye; there is no other signal that the tmux side of
       the connection is actually doing anything. */
    /* It has to be READABLE at a glance, which the first drawn version was not: 15px
       of thin, 75%-faded stroke in a mid blue disappeared into the navy bar. It is
       full-size, full-opacity and a brighter blue now — the whole point of this
       control is to be caught out of the corner of your eye, and one that has to be
       hunted for is telling you nothing. */
    /* The spinner is a BUTTON (see the link menu below), so it carries the
       button reset the other .tbtn-shaped controls get from .tbtn: no UA chrome,
       no inherited font metrics, and a pointer cursor — it does something now. */
    .spin {
      flex: 0 0 auto;
      width: 22px;
      height: 22px;
      margin-right: 3px;
      padding: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: none;
      border: 0;
      /* The connection's colour, the same three everywhere (the iPhone app's status
         button too): GREEN connected, ORANGE connecting / reconnecting (pulsing) or
         slow to answer (steady), RED lost with nothing retrying. Their own tokens, so
         every theme can make them legible on its bar while keeping the hue (the light
         themes map them, term-theme.js); before 2026-11-17 live was the bar's blue. */
      color: var(--ttg-c-3ddc84, #3ddc84);
      line-height: 1;
      cursor: pointer;
      transition: transform 0.18s ease-out;
    }
    .spin svg { display: block; }
    /* Open state. The spinner cannot take .tbtn's filled "on" look — it is
       rotating, and a box that rotates with it reads as broken — so being open is
       said with the icon's own colour instead. */
    .spin.open { border-radius: 50%; box-shadow: 0 0 0 1.5px currentColor; }
    /* …and the same spinner in red when the socket to tmux is gone. It PULSES rather
       than sitting still: a stopped spinner is exactly what an idle one looks like,
       and this state is a request (go and look), not a report. Red matches the
       stoplight vocabulary's "not working", which is precisely what tmux is doing. */
    /* (Open: a ring in the state's own colour, so the colour still says the state.) */
    .spin.lost {
      color: var(--ttg-c-ff4d4d, #ff4d4d);
      /* drop-shadow, not text-shadow: the spinner is drawn (see spinIcon) and a text
         shadow would have nothing to attach to. */
      filter: drop-shadow(0 0 5px rgba(255, 77, 77, 0.85));
    }
    /* Reconnecting PULSES, and only reconnecting (2026-11-17): the pulse says "being
       worked on" — the page is opening the socket again — so a red that is waiting
       on you stays steady and the two cannot be mistaken for each other. The pulse
       dips, it does not blink out. No pulse for anyone who asked for less motion. */
    .spin.reconnecting {
      color: var(--ttg-c-ff9f1c, #ff9f1c);
      filter: drop-shadow(0 0 4px rgba(255, 159, 28, 0.75));
      animation: ttg-retry 1.2s ease-in-out infinite;
    }
    @keyframes ttg-retry { 50% { opacity: 0.45; } }
    @media (prefers-reduced-motion: reduce) {
      .spin.reconnecting, .link-menu .mstat.reconnecting .sdot { animation: none; }
    }

    /* …and amber for the state in between, which the spinner used to have to round to
       one side or the other: we have asked tmux something and it has not answered YET.
       Amber matches the stoplight vocabulary's "something is pending on you looking at
       it" without claiming the link is gone — a slow box lands here and goes back to
       blue by itself the moment the answer arrives.

       It does NOT pulse. Amber is a "hang on", not a "go and look", and a second
       pulsing control competing with a flashing tab for the same corner of your eye
       would make both of them mean less. The glow is enough to catch a glance. */
    .spin.slow {
      color: var(--ttg-c-ff9f1c, #ff9f1c);
      filter: drop-shadow(0 0 4px rgba(255, 159, 28, 0.6));
    }

    /* Build id on the far left — read it aloud, or click it to copy (revealing it
       copies it too; see toggleBuild). A button, not a label, because it does
       something. */
    .build {
      flex: 0 0 auto;
      color: var(--ttg-c-55aa77, #5a7);
      /* A commit id, copied and read out character by character: code font. */
      font-family: var(--ttg-code-font);
      font-size: 12px;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 3px 7px;
      margin-right: 4px;
      white-space: nowrap;
      cursor: pointer;
    }
    .build:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-8fe3b5, #8fe3b5); }

    /* The hover hint itself lives in tooltip.js (TIP_CSS, spliced in below the
       component's own rules) — the sidebar shows the same hint for the same
       stoplights, and a hint that appears after a different delay in each place
       reads as one of them being slow. position:fixed also escapes the .tabs
       overflow clip (the strip hides overflow-y), and the whole thing is driven
       imperatively so hovering a tab never re-renders the bar. */

    /* Recent-tab label-shape menu, anchored under the "Recent" label. */
    .label-wrap, .split-wrap { position: relative; flex: 0 0 auto; display: inline-flex; }
    /* The split button's ▾, kept small: the button says "split" first and "has a menu"
       second, and stays about the width it always was. */
    .split-wrap .caret { font-size: 8px; margin-left: 2px; opacity: 0.8; }
    .label-backdrop { position: fixed; inset: 0; z-index: 90; background: transparent; }
    .label-menu {
      position: absolute;
      top: calc(100% + 6px);
      left: 0;
      z-index: 95;
      min-width: 230px;
      box-sizing: border-box;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      background: var(--ttg-c-0b1020, #0b1020);
      border: 1px solid var(--ttg-c-4a9eff, #4a9eff);
      border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
      font-family: var(--ttg-ui-font);
    }
    .label-menu .mtitle { color: var(--ttg-c-9fc4ff, #9fc4ff); font-size: 11px; letter-spacing: 0.02em; }
    .label-menu .mitem {
      display: flex; align-items: center; gap: 8px;
      background: var(--ttg-c-1a1a2e, #1a1a2e); color: var(--ttg-c-e8eefc, #e8eefc);
      border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 6px;
      padding: 7px 9px; font-size: 12.5px; cursor: pointer; text-align: left;
    }
    .label-menu .mitem:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); }
    /* The one item in here that throws something away wears the app's destructive
       colour, so it can never be mistaken for another display toggle. */
    .label-menu .mitem.danger { color: var(--ttg-c-d99aa8, #d99aa8); }
    .label-menu .mitem.danger:hover { border-color: var(--ttg-c-e94560, #e94560); color: var(--ttg-c-ffffff, #fff); }
    .label-menu .mitem[disabled] { opacity: 0.35; cursor: default; }
    .label-menu .mitem[disabled]:hover { border-color: var(--ttg-c-0f3460, #0f3460); color: var(--ttg-c-d99aa8, #d99aa8); }
    .label-menu .mitem .mark { width: 12px; flex: 0 0 auto; color: var(--ttg-c-37d17a, #37d17a); }
    .split-menu .mitem .mark { color: var(--ttg-c-9fc4ff, #9fc4ff); }
    .split-menu .mkey { margin-left: auto; padding-left: 12px; color: var(--ttg-c-6b7690, #6b7690); font-size: 11px; }
    .label-menu .mprev {
      color: var(--ttg-c-6b7690, #6b7690); font-size: 11px; padding: 2px 2px 0;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    /* Strip-size stepper. A −/number/+ row rather than a set of preset buttons:
       the useful value is "as many as fit on MY toolbar", which is a number nobody
       else can guess, and stepping to it while watching the strip resize live is the
       only way to find it. */
    .label-menu .msize {
      display: flex; align-items: center; gap: 8px;
      background: var(--ttg-c-1a1a2e, #1a1a2e); border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 6px;
      padding: 5px 9px; font-size: 12.5px; color: var(--ttg-c-e8eefc, #e8eefc);
    }
    .label-menu .msize .mlabel { flex: 1 1 auto; }
    .label-menu .msize .mstep {
      flex: 0 0 auto; width: 22px; height: 22px; line-height: 1;
      background: var(--ttg-c-0b1020, #0b1020); color: var(--ttg-c-e8eefc, #e8eefc);
      border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 4px;
      font-family: inherit; font-size: 14px; cursor: pointer;
    }
    .label-menu .msize .mstep:hover:not([disabled]) { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    .label-menu .msize .mstep[disabled] { opacity: 0.3; cursor: default; }
    .label-menu .msize .profile-select, .label-menu .msize .profile-new {
      flex: 1 1 auto; min-width: 0; box-sizing: border-box;
      background: var(--ttg-c-0b1020, #0b1020); color: var(--ttg-c-e8eefc, #e8eefc);
      border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 4px; padding: 3px 6px;
      font-family: inherit; font-size: 12.5px;
    }
    .label-menu .msize .profile-add { width: auto; padding: 0 8px; font-size: 12px; }
    .label-menu .msize .mnum {
      flex: 0 0 auto; min-width: 18px; text-align: center;
      font-variant-numeric: tabular-nums; font-weight: 600; color: var(--ttg-c-9fc4ff, #9fc4ff);
    }

    /* Mouse-capture dropdown. Reuses .label-menu wholesale — it is the same kind of
       object (a small settings menu hung off a toolbar control) and two menus that
       looked subtly different would read as two mechanisms. Only three things differ:
       it opens from the RIGHT edge (the button sits near the end of the toolbar, so
       left-aligning would push it off screen), it is wider because every row carries a
       sentence, and its rows stack name-over-hint instead of being one line. */
    .mouse-wrap { position: relative; flex: 0 0 auto; display: inline-flex; }
    .mouse-menu {
      left: auto; right: 0; min-width: 330px;
      /* Text size + the unfolded font list made it taller than a laptop screen. */
      max-height: calc(100vh - var(--ttg-toolbar-h, 44px) - 16px); overflow-y: auto;
    }
    /* …so the MENU scrolls and nothing in it shrinks. A flex column under a
       max-height squeezes its children instead of overflowing, and the font list
       (overflow: auto, so its min-height is 0) was squeezed to nothing: the
       arrow unfolded and no list appeared. */
    .mouse-menu > * { flex-shrink: 0; }
    .mouse-menu .mitem { align-items: flex-start; }
    /* The text-size hint is a sentence, not a one-line preview — let it wrap. */
    .mouse-menu .mprev { white-space: normal; line-height: 1.35; }
    .mouse-menu .mreset {
      margin-left: 4px; padding: 0 6px; background: none; color: var(--ttg-c-9fc4ff, #9fc4ff);
      border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 4px;
      font-family: inherit; font-size: 11px; cursor: pointer;
    }
    .mouse-menu .mreset:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    /* The face list can be long on a machine with many fonts; it scrolls inside
       the menu rather than pushing the menu off the bottom of the screen. */
    .mouse-menu .font-list {
      display: flex; flex-direction: column; gap: 4px;
      max-height: 260px; overflow-y: auto; padding-left: 12px;
    }
    .mouse-menu .font-other input {
      width: 100%; box-sizing: border-box; padding: 4px 8px;
      background: var(--ttg-c-0b1020, #0b1020); color: var(--ttg-c-e8eefc, #e8eefc); border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 4px;
      font-family: inherit; font-size: 12px;
    }
    .mouse-menu .font-other input:focus { outline: none; border-color: var(--ttg-c-4a9eff, #4a9eff); }
    .mouse-menu .merr { color: var(--ttg-c-ff8fa3, #ff8fa3); font-size: 11px; line-height: 1.35; padding: 0 2px; }
    .mouse-menu .mitem .mark { margin-top: 2px; }
    .mouse-menu .mtext { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .mouse-menu .mtext b { font-weight: 600; color: var(--ttg-c-e8eefc, #e8eefc); }
    .mouse-menu .mhint {
      color: var(--ttg-c-8b96b4, #8b96b4); font-size: 11px; line-height: 1.35;
      white-space: normal;                /* the hints are sentences, so let them wrap */
    }

    /* The link menu, hung off the spinner at the FAR LEFT of the bar — so it
       opens left-aligned, the mirror of .mouse-menu's right. Same .label-menu
       chrome as the other two for the same reason: three settings menus that
       looked like three different objects would read as three mechanisms.

       It is wider than the mouse menu because its first row is not a choice at
       all — it is the connection in longhand, the paragraphs the spinner's hover
       hint has always carried, now in something you can read at your own pace
       instead of racing a tooltip timeout. */
    .spin-wrap { position: relative; flex: 0 0 auto; display: inline-flex; }
    /* max-height, unlike the other two menus, because this one GROWS: the rename
       row lists a window per opt-in on top of three settings that each explain
       themselves in a paragraph. Without it a laptop viewport gets a menu whose
       bottom rows are off-screen and unreachable — the rows are anchored to the
       toolbar at the top, so there is nothing to scroll the page to. */
    .link-menu {
      left: 0; right: auto; min-width: 340px; max-width: min(380px, 92vw);
      max-height: calc(100vh - 56px); overflow-y: auto;
    }
    .link-menu .mitem { align-items: flex-start; }
    .link-menu .mitem .mark { margin-top: 2px; }
    .link-menu .mtext { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .link-menu .mtext b { font-weight: 600; color: var(--ttg-c-e8eefc, #e8eefc); }
    .link-menu .mhint { color: var(--ttg-c-8b96b4, #8b96b4); font-size: 11px; line-height: 1.35; white-space: normal; }
    /* The connection row. A DIV, not a button: it reports, it does not act, and a
       row that looked clickable would be promising a reconnect nothing here can
       deliver. Its dot repeats the spinner's colour so the menu and the control
       that opened it can never disagree about what state we are in. */
    .link-menu .mstat {
      display: flex; align-items: flex-start; gap: 8px;
      background: var(--ttg-c-1a1a2e, #1a1a2e); border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 6px;
      padding: 7px 9px; font-size: 12.5px; color: var(--ttg-c-e8eefc, #e8eefc);
    }
    .link-menu .mstat .sdot {
      flex: 0 0 auto; width: 9px; height: 9px; margin-top: 5px;
      border-radius: 50%; background: var(--ttg-c-3ddc84, #3ddc84);
    }
    .link-menu .mstat.slow .sdot { background: var(--ttg-c-ff9f1c, #ff9f1c); }
    .link-menu .mstat.reconnecting .sdot {
      background: var(--ttg-c-ff9f1c, #ff9f1c);
      animation: ttg-retry 1.2s ease-in-out infinite;
    }
    .link-menu .mstat.lost .sdot { background: var(--ttg-c-ff4d4d, #ff4d4d); }
    /* pre-line, because the body is the SAME string the hover hint shows and its
       paragraph breaks are real newlines. One text, two presentations. */
    .link-menu .mstat .mhint { white-space: pre-line; }
    .link-menu .mitem[disabled] { opacity: 0.45; cursor: default; }
    .link-menu .mitem[disabled]:hover { border-color: var(--ttg-c-0f3460, #0f3460); }
    /* The hook's command, verbatim. Shown rather than summarised: it names a
       script on the tmux machine, and "something runs when you rename a window"
       is not a thing to ask anyone to take on trust. It wraps rather than
       ellipsing for the same reason — a path cut off in the middle is the half
       that does not identify it. */
    .link-menu .mcode {
      font-family: var(--ttg-code-font);
      font-size: 10.5px; line-height: 1.4; color: var(--ttg-c-9fb2d6, #9fb2d6);
      background: var(--ttg-c-0b1a30, #0b1a30); border: 1px solid var(--ttg-c-14315a, #14315a); border-radius: 4px;
      padding: 4px 6px; margin-top: 4px;
      white-space: pre-wrap; overflow-wrap: anywhere; max-height: 88px; overflow-y: auto;
    }
    /* The opted-in windows. Indented under the row they belong to, and scrollable
       rather than unbounded: a busy server can have a dozen, and the menu must not
       grow past the viewport it is anchored in. */
    .link-menu .rwins {
      display: flex; flex-direction: column; gap: 2px;
      margin: -2px 0 2px 22px; max-height: 168px; overflow-y: auto;
    }
    .link-menu .rwin {
      display: flex; align-items: center; gap: 6px; width: 100%;
      background: transparent; border: 1px solid transparent; border-radius: 4px;
      padding: 3px 6px; color: var(--ttg-c-c8d4ee, #c8d4ee); font: inherit; font-size: 11px;
      text-align: left; cursor: pointer;
    }
    .link-menu .rwin:hover:not([disabled]) { border-color: var(--ttg-c-0f3460, #0f3460); background: var(--ttg-c-0d1c33, #0d1c33); }
    .link-menu .rwin[disabled] { opacity: 0.45; cursor: default; }
    .link-menu .rwin .mark { flex: 0 0 10px; margin-top: 0; color: var(--ttg-c-57d9a3, #57d9a3); }
    /* The window's identity gets the room; the handler name is the smaller fact
       and shrinks first, because "which tab" is what you scan the list for. */
    .link-menu .rwin .rwname {
      flex: 1 1 auto; min-width: 0; overflow: hidden;
      text-overflow: ellipsis; white-space: nowrap;
    }
    .link-menu .rwin .rwh {
      flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
      white-space: nowrap; color: var(--ttg-c-7e8db0, #7e8db0); font-size: 10.5px;
    }
    /* A window switched off still lists what it would run, in the same row, so
       turning it back on is not a leap of faith. */
    .link-menu .rwin.off .rwname, .link-menu .rwin.off .rwh { color: var(--ttg-c-6b7899, #6b7899); }
    /* The one failure this list can report: the hook ran and the name did not
       land. Amber, the same "waiting on you" colour the stoplight uses. */
    .link-menu .rwin .rwpend { flex: 0 0 auto; color: var(--ttg-c-ffb454, #ffb454); font-size: 15px; line-height: 1; }
    .link-menu .rwins-hint { padding: 0 2px; }
    .link-menu .merr { color: var(--ttg-c-ff8fa3, #ff8fa3); font-size: 11px; line-height: 1.35; padding: 0 2px; }

    /* ---- the strip's touch "⋯" (item-actions.js) -------------------------------
       A tab's × is a hover control, and the tabs are too small to carry a "⋯" each
       (and a finger pans them), so the strip carries one, right after the tabs (see
       _stripMore for where): its
       menu lists every tab to take out of Recent, and the strip's own Clear. On a
       touch screen the hover × stands down: WebKit leaves :hover on the tab a tap just
       selected, which would put a × under the very finger that picked it. */
    .strip-more {
      flex: 0 0 auto; align-self: stretch;
      min-width: 44px; min-height: 44px;
      color: var(--ttg-c-aaaaaa, #aaa);
    }
    @media (hover: none), (pointer: coarse) {
      .tab:hover .close { display: none; }
      /* On a touch screen a tab moves by its grip only (touch-drag.js): no system
         long-press lift (WebKit's own drag, which carried the tab off without the
         strip's drop), no callout, no text selection. */
      .rtab, .rtab .tab { -webkit-user-drag: none; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
    }
  `, STOPLIGHT_CSS, ALERT_CSS, GLOW_CSS, TIP_CSS, CONFIRM_CSS, ITEM_MENU_CSS, TILE_GRID_CSS];

  constructor() {
    super();
    this.recent = [];
    this.recentHeld = 0;
    this.recentQueued = 0;
    this.recentTotal = 0;
    this.stripReorders = true;
    this.recentNext = null;
    // "Are you sure?" for the one destructive control up here — the same popup the
    // sidebar asks kill questions with, anchored at whatever was clicked.
    this._confirm = new ConfirmPopup(this);
    this._itemMenu = new ItemMenu(this);  // the strip's touch "⋯" — item-menu.js
    // A tool's form shown alone, without the tray (tool-form.js): a host listing the
    // tools, or a touch screen. The form's markup and styles are this component's.
    this._formSheet = new FormSheet({
      styles: this.constructor.elementStyles,
      onDismiss: (key) => this._dismissForm(key),
    });
    this.splitMenuOpen = false;
    this.clearAsk = false;
    this.pinnedBarEdge = '';
    this.pinnedBarMenuOpen = false;
    this.toolsOpen = false;
    this.hostSettings = [];
    this.collapsed = false;
    // Per-window override of which "how long" reading the duration badge shows
    // (see stoplight.js workBadgeModes()) — a plain Map, not a reactive property,
    // because it's read-modify-render entirely inside click handlers that already
    // call requestUpdate() themselves. Keyed by window id so it survives the
    // recents array being REPLACED wholesale on every layout poll (~500ms).
    this._badgeMode = new Map();
    // Scroll-wheel mode mirror (moved here from the sidebar). Seeded from the same
    // shared 'renderer' pref the terminal reads, so the label is right on first paint.
    this.scrollMode = normalizeScroll(stateStore.section('renderer').scrollMode || '');
    this.mouseMode = normalizeMouse(stateStore.section('renderer').mouseMode || '');
    onScrollDefaultChange(() => { this.scrollMode = normalizeScroll(stateStore.section('renderer').scrollMode || ''); });
    this.copyMode = false; // focused pane in tmux copy/view mode (SplitManager sets)
    this.readerFocused = false;
    // Read straight from the ring singleton rather than being pushed by the
    // SplitManager: the clipboard is global, so the count is the same number for
    // every region and there is nothing for the manager to decide.
    this.bufferCount = copyBuffers.filled;
    this._unsubCopy = copyBuffers.subscribe(() => { this.bufferCount = copyBuffers.filled; });
    this.proseText = proseMode.get();
    // Never unsubscribed: one toolbar for the page's life, and a re-attached one must still hear it.
    this._unsubProse = proseMode.subscribe(() => { this.proseText = proseMode.get(); });
    this.previewCount = 0;        // windows currently in the preview (SplitManager sets)
    this.previewHidden = false;   // preview tucked away (SplitManager sets)
    this.previewHasFocused = false; // focused window is in the preview (SplitManager sets)
    this.manager = null;   // SplitManager, set directly
    // Build id (git short-hash) served fresh by config.js from the RUNNING binary —
    // read it out loud to identify exactly which build is deployed.
    this.build = (typeof window !== 'undefined' && window.tmuxtogo_build) || '?';
    this.built = (typeof window !== 'undefined' && window.tmuxtogo_built) || '';
    // Build-id chip hidden by default (it's clutter for daily use); Ctrl+Alt+B
    // reveals it when you need to read the running build aloud. Persisted.
    this.showBuild = stateStore.section('toolbar').showBuild === true;
    this._applyLabelPrefs();
    // Re-apply shared prefs (scroll + mouse mode, build-chip visibility, recents
    // label shape) on any remote change — e.g. cycling a mode from another split
    // region, or another client toggling.
    stateStore.subscribe(() => {
      this.scrollMode = normalizeScroll(stateStore.section('renderer').scrollMode || '');
      this.mouseMode = normalizeMouse(stateStore.section('renderer').mouseMode || '');
      this.showBuild = stateStore.section('toolbar').showBuild === true;
      this._applyLabelPrefs();
      this.requestUpdate();
    });
    this._tip = new Tip(this);  // shared hover hint — see tooltip.js
    this.mouseMenuOpen = false;  // mouse-capture dropdown open?
    this.fontSize = loadFontSize() ?? FONT_SIZE_DEFAULT;
    this.fontSizeChosen = loadFontSize() != null;
    this.fontFamily = loadFontFamily();
    this.fontListOpen = false;
    this.fontProbe = {};
    this.termTheme = loadTheme();
    this.fontWeight = loadWeight();
    this.letterSpacing = loadSpacing();
    this._fontProbing = false;
    this.saveOpen = false;   // save dropdown open?
    this.saveMode = 'buffer';
    this.saveStatus = null;  // transient save result banner (see properties)
    this.saveInfo = null;    // server's "where would this land?" answer
    this.saveScope = DEFAULT_SAVE_SCOPE; // which buffer a save means (see save-scope.js)
    this._editingDir = false; // save-directory row open for editing (see _saveDirRow)
    this.uploadPick = null;      // files chosen to upload (see file-transfer.js)
    this.uploadOverwrite = false; // may an upload replace what is already there?
    this._xferDest = null;       // typed upload destination; null = use the prefill
    this._xferSrc = null;        // typed download source; null = untouched
    this.historyOpen = false;    // scrollback form open?
    this.findOpen = false;
    this.findMenuOpen = false;
    this._findDismissed = false;
    this.historyInfo = null;     // last report from the server
    this.historyStatus = null;   // transient result banner
    this.historyConfirm = null;  // pending "this rebuilds panes" question
    this.readOnly = false;   // set from the connect handshake (see write-guard.js)
    this.notice = '';        // transient explanation line
    this.previewWindow = ''; // window the shared hover preview is showing
    this.previewSession = '';
    this.previewSource = '';
    this.feedWindow = '';
    this.feedSession = '';
    this.paneWindow = '';
    this.paneSession = '';
    // Which recents tab the pointer is on, as this component last told the hover
    // controller — '' for none. Not derivable from `previewWindow` (that is what the
    // preview is SHOWING, which lags the pointer by the enter delay and stays empty
    // for a window already on screen), and it is what _syncTabHover compares the
    // strip against after a re-render. See "hovering a tab that changed underneath".
    this._hoverKey = '';
    // The tab a finger armed ('' for none): a hold's hover (preview, mark, hint, × and
    // grip), held until a tap on it switches, or a tap elsewhere or Escape ends it. The
    // press rules are the tile grid's (tile-grid-view.js): the panned strip is a
    // TileGridView (_grid, _syncStripGrid), the fitted one's tabs take a finger through
    // TapItems (_taps); both arm, keep, confirm and disarm through _tapHover /
    // _tapCommit / _tapCancel. _tapAt is when the strip last spent a tap (a stray click
    // after it is that tap's).
    this._tapKey = '';
    this._tapAt = -Infinity;
    this._grid = null;
    this._taps = new TapItems({
      item: (path) => {
        const rtab = path.find((n) => n?.classList?.contains('rtab') && !n.classList.contains('spare'));
        const w = rtab ? this._entryOfTab(rtab) : null;
        return w ? { key: this._key(w), el: rtab } : null;
      },
      control: (path) => path.some((n) => n?.classList?.contains('tap-close') || n?.classList?.contains('strip-more')),
      ignore: (path) => path.some((n) => n?.classList?.contains('ttg-grip')),
      elementFor: (key) => this._tabEl(key),
      arm: (key, el) => { const w = this._entry(key); if (w) { this._tapAt = performance.now(); this._tapHover(el, w); } },
      confirm: (key) => this._stripSelect(key),
      disarm: () => this._tapCancel(),
      // The fitted strip's "⋯" sits after the tabs: it still opens (and ends the hover).
      outsideKeeps: (path) => path.some((n) => n?.classList?.contains('strip-more')),
    });
    this.labelMenuOpen = false;
    this.dragKey = '';
    this.dropIndex = -1;
    this.activity = 0;
    this.disconnected = false;
    this.lostRegions = 0;
    this.stalledRegions = 0;
    this.slowRegions = 0;
    this.linkState = 'live';
    this.linkMenuOpen = false;   // link menu (connection + tmux settings) open?
    this.tmuxSettings = null;    // last TmuxSettings report; null = never asked
    this.tmuxSettingsBusy = false;
    this.overflowAlerts = [];
  }

  // Pull the recents label-shape prefs out of the shared store (they ride @ttg_state,
  // so the strip looks the same in every browser on this tmux server).
  _applyLabelPrefs() {
    const t = stateStore.section('toolbar');
    const prefs = labelPrefs(t);
    this.showSession = prefs.showSession;
    this.trimName = prefs.trimName;
    const strip = recentsPrefs(t, this.stripPans);
    this.recentMax = strip.kept;
    this.recentPerPage = strip.perPage;
  }

  // Resize the strip. Only the shared pref is written here — the SplitManager holds
  // the strip itself and subscribes to the blob, so the eviction rule for a shrink
  // lives in ONE place (setRecentsMax) whether the change came from this menu or
  // from another browser.
  // Through the settings registry (settings/toolbar.js), the one writer a host's
  // setSetting uses too; the store subscription brings the values back here.
  _setRecentsMax(n) {
    const next = this.stripPans ? clampKept(n, this.recentPerPage) : clampRecentsMax(n);
    if (next === this.recentMax) return;
    settings.set('toolbar.recentMax', next);
  }

  _setRecentsPerPage(n) {
    const next = clampPerPage(n);
    if (next === this.recentPerPage) return;
    settings.set('toolbar.recentPerPage', next);
  }

  _setLabelPref(key, value) {
    settings.set(key === 'showSession' ? 'toolbar.recentShowSession' : 'toolbar.recentTrimName', value);
  }

  // The visible text of a recent tab under the current label prefs.
  _tabLabel(w) {
    // A reader's or a mark's tab: its title, or its line, cut to a tab's length.
    if (kindOf(w) !== KIND.WINDOW) {
      const n = String(w.name || '');
      return n.length > ITEM_LABEL_MAX ? `${n.slice(0, ITEM_LABEL_MAX - 1)}…` : n;
    }
    return windowLabel(w, { showSession: this.showSession, trimName: this.trimName });
  }

  // Advance the tmux-activity spinner one notch. Called (debounced) by the
  // SplitManager whenever a region sends tmux a command.
  //
  // Deliberately unbounded rather than modulo-8. The counter is multiplied into a CSS
  // rotation, so wrapping it means one step in eight animates BACKWARDS through seven
  // notches — a visible counter-spin that reads as something undoing itself. Nothing
  // else consumes this value, and a session would have to send tmux a command every
  // second for a month to reach a number a double notices.
  tickActivity() {
    this.activity += 1;
  }

  // Show/hide the build-id chip (Ctrl+Alt+B, wired by the SplitManager). Persisted
  // so the choice survives a reload.
  //
  // Revealing it also COPIES the build id: the only reason to show this chip is to
  // report which build is running — into a bug report, a chat message, a commit
  // note — and every one of those ends in a paste. Reading seven characters off a
  // screen and retyping them is the one step a computer should be doing.
  toggleBuild() {
    settings.set('toolbar.showBuild', !this.showBuild);
    if (this.showBuild) this._copyBuild();
  }

  // Copy the build id and say so ON the chip. The confirmation matters more than
  // usual here: a clipboard write is invisible, and "did that work?" is exactly
  // the doubt that sends you back to reading the characters by hand. Uses the
  // shared hint (shown immediately, not after the hover delay) so the message
  // appears where the pointer already is, then clears itself.
  _copyBuild() {
    this.updateComplete.then(async () => {
      const el = this.renderRoot?.querySelector('.build');
      if (!el) return;
      const ok = await copyText(this.build);
      this._tip.show(el, ok
        ? `Copied build id "${this.build}" to the clipboard`
        : `Could not reach the clipboard — the build id is ${this.build}`);
      clearTimeout(this._buildTipTimer);
      this._buildTipTimer = setTimeout(() => this._tipLeave(), 1600);
    });
  }

  // Set a mode outright (the dropdown rows). The focused unit owns the setting and
  // persists it into the shared 'renderer' pref, so every region and every other
  // browser follows.
  setScrollMode(mode) {
    if (!SCROLL_ORDER.includes(mode)) return;
    this.scrollMode = mode;
    const u = this.manager?.focusedUnit;
    if (u?.setScrollMode) u.setScrollMode(mode);
    else stateStore.patchSection('renderer', { scrollMode: mode });
  }

  setMouseMode(mode) {
    if (!MOUSE_ORDER.includes(mode)) return;
    this.mouseMode = mode;
    const u = this.manager?.focusedUnit;
    if (u?.setMouseMode) u.setMouseMode(mode);
    else stateStore.patchSection('renderer', { mouseMode: mode });
  }

  // ---- mouse-capture dropdown ---------------------------------------------------
  // ONE button for both gesture modes. They used to be two toolbar buttons labelled
  // "🖱 auto+" and "sel auto+", which is the shape of the problem: two adjacent
  // controls answering the same question about different gestures, each with room for
  // seven characters and no room to say WHICH gesture it governs. The tooltip carried
  // all of that, so the only way to find out what either button did was to hover it.
  //
  // In a dropdown each group can be titled with the gesture it is about — "click+drag:"
  // and "copymode on scroll:" — and every mode can show its own one-line hint next to
  // its name, so the whole four-by-two space is legible at once instead of one cell at
  // a time. The cost is a click to change a mode; the cyclers stay for the keyboard and
  // for anything that still wants to step.
  _mouseMenu() {
    const cur = { mouse: foldMouse(normalizeMouse(this.mouseMode)), scroll: normalizeScroll(this.scrollMode) };
    const group = (kind, title, order, metaMap, apply) => html`
      <div class="mtitle">${title}</div>
      ${order.map((m) => html`
        <button
          class="mitem"
          data-kind=${kind}
          data-mode=${m}
          @click=${() => apply(m)}
        >
          <span class="mark">${cur[kind] === m ? '✓' : ''}</span>
          <span class="mtext"><b>${metaMap[m].name}</b><span class="mhint">${metaMap[m].hint}</span></span>
        </button>
      `)}
    `;
    return html`
      <div class="label-backdrop" @click=${() => { this.mouseMenuOpen = false; }}></div>
      <div class="label-menu mouse-menu" @click=${(e) => e.stopPropagation()}>
        ${group('mouse', wording().mouseTitle, MOUSE_ORDER.filter((m) => foldMouse(m) === m), MOUSE_META, (m) => settings.set('terminal.mouseMode', m))}
        ${group('scroll', wording().scrollTitle, SCROLL_ORDER, SCROLL_META, (m) => settings.set('terminal.scrollMode', m))}
        ${this._themeRows()}
        ${this._fontSizeRows()}
        ${this._textStyleRows()}
        ${this._fontFamilyRows()}
        ${this._profileRows()}
        ${this._keyboardRows()}
        ${this._scrollbackRows()}
      </div>
    `;
  }

  // Settings > Terminal > Left Option sends Alt (option-alt.js): one row, only where the
  // registry has the entry (a Mac, not under a native host), drawn from and written through it.
  _keyboardRows() {
    const e = settings.entry('terminal.leftOptionAlt');
    if (!e) return '';
    const on = e.value === true;
    return html`
      <div class="mtitle">keyboard:</div>
      <button class="mitem" data-left-option-alt aria-pressed=${on ? 'true' : 'false'}
        @click=${() => { settings.set('terminal.leftOptionAlt', !on); this.requestUpdate(); }}>
        <span class="mark">${on ? '✓' : ''}</span>
        <span class="mtext"><b>${e.label}</b><span class="mhint">⌥F reaches the program as Alt+F (Esc f); the right Option still types é, ü …</span></span>
      </button>
    `;
  }

  // Settings > Terminal > Scrollback: one row that opens the form (usage of this
  // window, resizing it, the default for new windows, clearing it).
  _scrollbackRows() {
    return html`
      <div class="mtitle">Scrollback:</div>
      <button class="mitem" data-scrollback @click=${() => { this.mouseMenuOpen = false; settings.run('terminal.scrollbackWindow'); }}>
        <span class="mark"></span>
        <span class="mtext"><b>This window's scrollback…</b><span class="mhint">${scrollbackHint(this.historyInfo)}</span></span>
      </button>
    `;
  }

  // Text size lives in this menu, not on a button of its own: like the two gesture
  // modes it is about how THIS browser's terminal behaves, where the link menu's
  // rows change the tmux server for everyone. Changing it changes the cols/rows
  // tmux is told, so the hint says so — it is why the text reflows.
  _fontSizeRows() {
    const px = this.fontSize;
    // Through the settings registry (settings/terminal.js), as every row of this menu.
    const step = (d) => settings.set('terminal.fontSize', clampFontSize(px + d));
    return html`
      <div class="mtitle">text size:</div>
      <div class="msize">
        <span class="mlabel">Terminal text${this.fontSizeChosen ? '' : ' (default)'}</span>
        <button
          class="mstep"
          aria-label="Smaller text"
          title=${chord('−')}
          ?disabled=${px <= FONT_SIZE_MIN}
          @click=${() => step(-1)}
        >−</button>
        <span class="mnum">${px}</span>
        <button
          class="mstep"
          aria-label="Bigger text"
          title=${chord('=')}
          ?disabled=${px >= FONT_SIZE_MAX}
          @click=${() => step(+1)}
        >+</button>
      </div>
      <div class="mprev">
        Every view; part of the view profile, so devices on the same profile
        share it. Smaller text fits more columns, so tmux widens its windows to match.${this.fontSizeChosen ? html`
        <button class="mreset" @click=${() => this.manager?.setFontSize?.(null)}>reset to ${FONT_SIZE_DEFAULT}px</button>` : ''}
      </div>
    `;
  }

  // ---- view profile -------------------------------------------------------------
  // Through the registry's profile group (settings/profile.js), as a host's settings do.
  // A pick or a new name moves this browser onto that profile; a refused name shows a hint.
  _profileRows() {
    if (this._hostsGroup('profile')) return '';
    const names = settings.entry('profile.name')?.options || [];
    const locked = settings.entry('profile.name')?.applies === false;
    const add = (input) => {
      const ok = settings.set('profile.create', input.value);
      this._profileRefused = !ok;
      if (!ok) this.requestUpdate();
    };
    return html`
      <div class="mtitle">view profile:</div>
      <div class="mprev">Now: <b class="profile-now">${viewProfile.key}</b>${locked ? ' (set in the address)' : ''}</div>
      <div class="msize">
        <select class="profile-select" aria-label="View profile" ?disabled=${locked}
          @change=${(e) => settings.set('profile.name', e.target.value)}>
          ${names.map((o) => html`<option value=${o.value} ?selected=${o.value === viewProfile.name}>${o.label}</option>`)}
        </select>
      </div>
      <div class="msize">
        <input class="profile-new" type="text" maxlength="24" placeholder="new name" aria-label="New profile name"
          ?disabled=${locked}
          @input=${() => { if (this._profileRefused) { this._profileRefused = false; this.requestUpdate(); } }}
          @keydown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') add(e.target); }} />
        <button class="mstep profile-add" ?disabled=${locked}
          @click=${(e) => add(e.target.parentElement.querySelector('.profile-new'))}>Add</button>
      </div>
      ${this._profileRefused ? html`<div class="mprev profile-hint">letters, digits and - only</div>` : ''}
      <div class="mprev">A new profile starts as a copy of this one.</div>
    `;
  }

  // ---- theme, weight, spacing ---------------------------------------------------
  // Same view-profile rule as the size and face (term-theme.js for why).
  _themeRows() {
    void this.themeRev;
    const ap = loadAppearance();
    const dark = loadDarkTheme();
    const light = loadLightTheme();
    const rows = (key, list, cur, pick) => list.map((t) => html`
      <button class="mitem" data-theme=${t} data-theme-group=${key} @click=${() => pick(t)}>
        <span class="mark">${cur === t ? '✓' : ''}</span>
        <span class="mtext"><b>${THEMES[t].name}</b><span class="mhint">${THEMES[t].hint}</span></span>
      </button>
    `);
    return html`
      <div class="mtitle">appearance:</div>
      ${APPEARANCES.map((a) => html`
        <button class="mitem" data-appearance=${a} @click=${() => settings.set('terminal.appearance', a)}>
          <span class="mark">${ap === a ? '✓' : ''}</span>
          <span class="mtext"><b>${APPEARANCE_LABELS[a]}</b></span>
        </button>
      `)}
      <div class="mtitle">dark theme:</div>
      ${rows('dark', DARK_THEMES, dark, (t) => settings.set('terminal.darkTheme', t))}
      <div class="mtitle">light theme:</div>
      ${rows('light', LIGHT_THEMES, light, (t) => settings.set('terminal.lightTheme', t))}
    `;
  }

  _textStyleRows() {
    const w = normalizeWeight(this.fontWeight);
    const sp = clampSpacing(this.letterSpacing);
    const weightRow = (key, title, hint) => html`
      <button class="mitem" data-weight=${key} @click=${() => settings.set('terminal.fontWeight', key)}>
        <span class="mark">${w === key ? '✓' : ''}</span>
        <span class="mtext"><b>${title}</b><span class="mhint">${hint}</span></span>
      </button>
    `;
    // The one prose switch (items 278, 302): unusable with the WebGL renderer, and says why.
    const webgl = !!this.manager?.units?.some((u) => u._wantsWebgl || u._webgl);
    const smart = this.proseText === 'smart';
    return html`
      <div class="mtitle">text (${chord('T')}):</div>
      <button class="mitem" data-smart-text aria-pressed=${smart ? 'true' : 'false'} ?disabled=${webgl && !smart}
        @click=${() => settings.set('terminal.text', !smart)}>
        <span class="mark">${smart ? '✓' : ''}</span>
        <span class="mtext"><b>Prose text</b><span class="mhint">prose in the system font; tables and boxes stay monospace. Off: monospace everywhere</span></span>
      </button>
      ${webgl ? html`<div class="mprev">${WEBGL_REASON}</div>` : ''}
      <button class="mitem" data-applications @click=${() => { this.mouseMenuOpen = false; settings.run('terminal.applications'); }}>
        <span class="mark"></span>
        <span class="mtext"><b>Applications…</b><span class="mhint">how each is recognised, its sequence groups, Always monospace</span></span>
      </button>
      <div class="mtitle">text weight:</div>
      ${weightRow('regular', 'Regular', 'the usual weight')}
      ${weightRow('light', 'Light', 'thinner strokes; best on a high-resolution screen')}
      <div class="msize">
        <span class="mlabel">Letter spacing</span>
        <button
          class="mstep"
          aria-label="Less letter spacing"
          ?disabled=${sp <= SPACING_MIN}
          @click=${() => settings.set('terminal.letterSpacing', clampSpacing(sp - SPACING_STEP))}
        >−</button>
        <span class="mnum spacing">${sp}</span>
        <button
          class="mstep"
          aria-label="More letter spacing"
          ?disabled=${sp >= SPACING_MAX}
          @click=${() => settings.set('terminal.letterSpacing', clampSpacing(sp + SPACING_STEP))}
        >+</button>
      </div>
      <div class="mprev">Extra pixels between characters. Wider cells fit fewer columns.</div>
    `;
  }

  // ---- terminal face ------------------------------------------------------------
  // Folded to one row until asked: the list is only useful once probed, and the
  // probe is the one part of this that costs anything, so unfolding is what starts
  // it. One face per timer tick keeps the menu responsive while it runs; results
  // are kept for the life of the page, so the second unfold is instant.
  _toggleFontList() {
    this.fontListOpen = !this.fontListOpen;
    if (!this.fontListOpen) return;
    this._probeFonts();
    // The list unfolds at the bottom of a tall menu — often below its fold on a
    // laptop. Scroll it into view so the click visibly did something.
    this.updateComplete.then(() => {
      this.renderRoot?.querySelector('.mouse-menu .font-list')?.scrollIntoView({ block: 'nearest' });
    });
  }

  _probeFonts(extra) {
    const want = [...new Set([...DEFAULT_FACES, ...SYSTEM_FACES, ...CANDIDATE_FACES,
      ...(extra ? [extra] : []),
      ...(this.fontFamily && this.fontFamily !== 'system' ? [this.fontFamily] : [])])]
      .filter((f) => !(f in this.fontProbe));
    if (!want.length || this._fontProbing) return;
    this._fontProbing = true;
    const next = () => {
      const face = want.shift();
      if (face === undefined) { this._fontProbing = false; this._probeFonts(); return; }
      let r;
      try { r = probeFace(canvasMeasure, face); } catch (e) { r = { face, installed: false }; }
      this.fontProbe = { ...this.fontProbe, [face]: r };
      setTimeout(next, 0);
    };
    setTimeout(next, 0);
  }

  // The face a stack actually draws in here: its first installed, monospaced name.
  _resolvedFace(faces) {
    for (const f of faces) {
      const p = this.fontProbe[f];
      if (!p) return null;               // still checking
      if (p.installed && p.mono) return f;
    }
    return null;
  }

  _fontLabel(c) {
    if (!c) return 'Default';
    if (c === 'system') return 'System terminal font';
    return c;
  }

  // A listed face is a choice of terminal.fontFamily; any other name (the "another
  // installed font" field) is terminal.fontCustom (settings/terminal.js).
  _setFont(c) {
    if (!settings.set('terminal.fontFamily', c)) settings.set('terminal.fontCustom', c);
  }

  _addCustomFont(input) {
    const name = input.value.trim();
    if (!name) return;
    this._probeFonts(name);
    this._customFont = name;
    input.value = '';
    this.requestUpdate();
  }

  _fontRow(choice, title, hint) {
    const on = (this.fontFamily || '') === choice;
    return html`
      <button class="mitem" @click=${() => this._setFont(choice)}>
        <span class="mark">${on ? '✓' : ''}</span>
        <span class="mtext"><b>${title}</b><span class="mhint">${hint}</span></span>
      </button>
    `;
  }

  _fontFamilyRows() {
    const cur = this.fontFamily || '';
    const head = html`
      <div class="mtitle">font:</div>
      <button class="mitem" aria-expanded=${this.fontListOpen ? 'true' : 'false'} @click=${() => this._toggleFontList()}>
        <span class="mark">${this.fontListOpen ? '▾' : '▸'}</span>
        <span class="mtext"><b>${this._fontLabel(cur)}</b><span class="mhint">${this.fontListOpen
          ? 'Default is Monaspace Argon, built in. Your pick goes in front of the fallback list, so any glyph it lacks still comes from there.'
          : 'Choose the terminal font — only fonts installed on this machine are listed.'}</span></span>
      </button>
    `;
    if (!this.fontListOpen) return head;
    const P = this.fontProbe;
    const resolvedHint = (faces) => {
      const f = this._resolvedFace(faces);
      const name = f === 'ui-monospace' ? 'SF Mono' : f;
      return f ? `${name} here — ${coverageSummary(P[f])}` : 'checking…';
    };
    const custom = this._customFont;
    const shown = [...new Set([...CANDIDATE_FACES, ...(cur && cur !== 'system' ? [cur] : []), ...(custom ? [custom] : [])])]
      .filter((f) => P[f]?.installed && P[f]?.mono);
    const pending = [...new Set([...DEFAULT_FACES, ...SYSTEM_FACES, ...CANDIDATE_FACES])].filter((f) => !P[f]).length;
    const customBad = custom && P[custom] && !(P[custom].installed && P[custom].mono)
      ? `"${custom}": ${coverageSummary(P[custom])}` : '';
    return html`
      ${head}
      <div class="font-list">
        ${this._fontRow('', 'Default', resolvedHint(DEFAULT_FACES))}
        ${this._fontRow('system', 'System terminal font', resolvedHint(SYSTEM_FACES))}
        ${shown.map((f) => this._fontRow(f, f, coverageSummary(P[f])))}
        ${pending ? html`<div class="mprev">checking ${pending} more font${pending === 1 ? '' : 's'}…</div>` : ''}
        <div class="font-other">
          <input
            type="text" spellcheck="false" autocomplete="off"
            placeholder="another installed font…"
            @keydown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); this._addCustomFont(e.target); } }}
          >
        </div>
        ${customBad ? html`<div class="merr">${customBad}</div>` : ''}
      </div>
    `;
  }

  // Toggle the save-buffer dropdown. On open, clear any stale result banner and
  // prefill the path input with a sensible default filename (focused + selected so
  // the user can type over it or edit it). Setting .value imperatively (not via the
  // template) means later re-renders — e.g. a status update — never clobber typing.
  // `mode` picks the half shown ('buffer' | 'transfer'); asking for the other half while
  // one is open switches to it instead of closing.
  _toggleSaveMenu(mode = 'buffer') {
    const switching = this.saveOpen && this.saveMode !== mode;
    this.saveMode = mode;
    this.saveOpen = switching ? true : !this.saveOpen;
    if (!this.saveOpen) return;
    this.saveStatus = null;
    // Ask where a relative path would actually land for THIS window. Dropped
    // first so a stale answer from another window can't be read as this one's;
    // the hint falls back to the general rule until the reply arrives.
    this.saveInfo = null;
    this._editingDir = false;
    // Back to the whole buffer on every open. A scope is a decision about ONE
    // save, not a preference: someone who once grabbed a screenshot of a screen
    // should not silently get 24 rows the next time they reach for a build log.
    this.saveScope = DEFAULT_SAVE_SCOPE;
    // Same rule as the scope above, and for a stronger reason: a transfer acts on
    // another machine's filesystem, so a selection left over from the last time
    // this menu was open — possibly against a different window, in a different
    // session, on a different host — must not be one click from being sent.
    this.clearUploadPick();
    this._xferDest = null;
    this._xferSrc = null;
    this.manager?.requestSaveInfo?.();
    const def = this.manager?.suggestedSaveName?.() || 'pane.txt';
    this.updateComplete.then(() => {
      const el = this._q('.save-path');
      if (!el) return;
      if (!el.value) el.value = def;
      // As its own surface (a host's list, a touch screen) the form does not take the
      // keyboard by itself: the field takes it when tapped (tool-form.js).
      if (!this._formSheets) { el.focus(); el.select(); }
    });
  }

  // "Download …" — hands the browser a .txt of the chosen buffer.
  //
  // The menu deliberately STAYS OPEN. It used to close on the click, which was
  // honest when the download was a synchronous read of a screen already in the
  // cache; a whole-buffer read is a round trip to tmux that can take a moment and
  // can fail, and its result — including how much text actually came out — is
  // reported in the banner this menu is the only home for.
  _saveToBrowser() {
    this._tipLeave();
    this.saveStatus = null;
    this.manager?.savePaneBuffer(this.saveScope);
  }

  // "Copy … to clipboard" — the same buffer as the download, onto the system
  // clipboard. Stays open for the same reason: the banner reports how much was
  // copied, or why the browser refused.
  _copyToClipboard() {
    this._tipLeave();
    this.saveStatus = null;
    this.manager?.copyPaneBuffer?.(this.saveScope);
  }

  // The scope chooser: which buffer BOTH destinations below mean.
  _saveScopeRow() {
    const current = normalizeScope(this.saveScope);
    return html`
      <div class="save-scope" role="radiogroup" aria-label="Which buffer to save">
        ${SCOPE_OPTIONS.map((opt) => html`
          <label class="save-scope-opt ${current === opt.value ? 'on' : ''}">
            <input
              type="radio"
              name="save-scope"
              .checked=${current === opt.value}
              @change=${() => { this.saveScope = opt.value; }}
            >
            <span>${opt.label}<span class="save-scope-note">${opt.note}</span></span>
          </label>
        `)}
      </div>
    `;
  }

  // True while tmuxtogo has no directory it can honestly save into and is waiting
  // for the user to name one (or has rejected the one they named). The filename
  // row is dead until that's settled — there is no destination for it yet.
  _askingForDir() {
    return this.saveInfo?.blocked === true || !!this.saveInfo?.chosenError;
  }

  // The "which directory?" row. Shown while asking, and — collapsed to a single
  // line with a "change" link — once an answer is in force, because the answer is
  // a claim about the deployment that should stay visible and correctable.
  _saveDirRow() {
    const info = this.saveInfo;
    if (!info) return '';
    const chosen = info.chosen && info.baseDir === info.chosen ? info.chosen : '';
    if (!this._askingForDir() && !chosen) return '';
    if (chosen && !this._editingDir) {
      return html`
        <div class="save-dir-note">
          saving into <b>${chosen}</b>
          <button class="save-dir-change" @click=${() => { this._editingDir = true; this.requestUpdate(); }}>change</button>
        </div>
      `;
    }
    return html`
      <div class="save-row">
        <input
          class="save-path save-dir"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="/data"
          .value=${chosen || ''}
          @keydown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); this._useSaveDir(); } e.stopPropagation(); }}
        >
        <button class="save-go" @click=${() => this._useSaveDir()}>Use</button>
      </div>
    `;
  }

  // Hand the typed directory to the manager, which remembers it in the shared UI
  // state and re-probes. The server decides whether it's usable — a directory
  // that doesn't exist inside the container comes back as chosenError, and the
  // row stays open with the reason.
  _useSaveDir() {
    const el = this._q('.save-dir');
    const dir = (el?.value || '').trim();
    if (!dir) return;
    this._editingDir = false;
    settings.set('toolbar.saveDir', dir);
  }

  // The line under the path input: where a relative path will ACTUALLY land, per
  // the server's answer (save-target.js turns a SaveEnv into English). It is a
  // warning, styled as one, whenever that isn't the pane's own directory — the
  // whole point is that the mismatch is visible before the save, not after it.
  _saveHint() {
    const hint = saveHint(this.saveInfo);
    return html`<div class="save-hint ${hint.level}">${hint.text}</div>`;
  }

  // "Save on the machine tmux runs on" — send the typed path to the server. Keep
  // the menu open so the SplitManager's onSaveResult can show success/error here.
  _saveToPath() {
    const el = this._q('.save-path');
    const path = (el?.value || '').trim();
    if (!path) { this.saveStatus = { state: 'err', text: 'Enter a path' }; return; }
    this.manager?.savePaneBufferToPath(path, false, this.saveScope);
  }

  // The answer to "that file already exists". Re-sends the refused REQUEST (the
  // manager kept it) rather than re-reading the input, which the user may have
  // edited or scrolled away from since.
  _confirmOverwrite() {
    this.manager?.confirmOverwriteSave();
  }

  // ---- file transfer -------------------------------------------------------
  //
  // Two sections below the save half, moving whole FILES between the machine this
  // browser runs on and the machine tmux runs on. The wording rules — and why
  // every label names both machines rather than saying "upload" and trusting the
  // reader — are in file-transfer.js. The paths resolve through exactly the same
  // machinery as a save, so the directory question above answers both.

  // The two path boxes are backed by fields rather than read straight out of the
  // DOM on every render, the same pattern the scrollback panel's inputs use: an
  // upload posts a progress banner several times a second, and each one is a
  // re-render that would otherwise clobber whatever is half-typed beside it.
  // `null` means untouched, which is what lets the server's answer prefill them
  // the moment it lands rather than only on the next open.
  _uploadDest() {
    return this._xferDest ?? defaultTransferDir(this.saveInfo);
  }

  _downloadSrc() {
    return this._xferSrc ?? '';
  }

  // A pick happened. The plan (see uploadPlan) is kept whole rather than reduced
  // to a count, because the relative paths inside it are what make a folder
  // arrive as a folder.
  _pickUpload(e) {
    const plan = uploadPlan(e.target?.files);
    this.uploadPick = plan.files ? plan : null;
    this.uploadOverwrite = false;
    this.saveStatus = null;
  }

  // Forget the pick. Public because the SplitManager calls it after a clean
  // upload — a selection that has already been sent should not sit there looking
  // like it is about to be sent again.
  //
  // Clearing the INPUTS matters as much as clearing the field: a file input whose
  // value is unchanged fires no `change` event, so without this, picking the same
  // folder a second time (after fixing something in it) would appear to do
  // nothing at all.
  clearUploadPick() {
    this.uploadPick = null;
    this.uploadOverwrite = false;
    this._qAll('.xfer-file').forEach((el) => { el.value = ''; });
  }

  _doUpload() {
    this.manager?.uploadToTmuxMachine(this.uploadPick, this._uploadDest(), this.uploadOverwrite);
  }

  _doDownload() {
    this.manager?.downloadFromTmuxMachine(this._downloadSrc());
  }

  // The two transfer sections. Read-only servers get a sentence instead — see
  // transferAllowed in server/handler_transfer.go for why a DOWNLOAD is gated on
  // the write flag too.
  _transferSections() {
    if (this.readOnly) {
      return html`
        <div class="save-label">Transfer files</div>
        <div class="save-ro">Not available — this server is read-only (started without -w).
          Reading a file is not a write, but ${'-w'} is what separates watching these terminals
          from acting on the machine behind them.</div>
      `;
    }
    // The save half is still asking which directory it may use, and that one
    // answer governs transfers too. Pointing at the question already on screen
    // beats asking it again here in different words.
    const asking = this._askingForDir();
    const plan = this.uploadPick;
    const hint = transferHint(this.saveInfo);
    return html`
      <div class="save-label">Transfer files</div>
      <div class="save-hint">${TRANSFER_BLURB}</div>

      <div class="xfer-pair">
      <div class="xfer">
        <div class="xfer-dir">${UPLOAD_TITLE}</div>
        <label class="xfer-lbl">Folder on ${THERE} to put them in</label>
        <input
          class="save-path xfer-dest"
          type="text"
          spellcheck="false"
          autocomplete="off"
          ?disabled=${asking}
          placeholder=${transferPlaceholder(this.saveInfo, 'upload')}
          .value=${this._uploadDest()}
          @input=${(e) => { this._xferDest = e.target.value; }}
          @keydown=${(e) => e.stopPropagation()}
        >
        <div class="xfer-pick">
          <label class="xfer-btn">Choose files…
            <input class="xfer-file" type="file" multiple ?disabled=${asking} @change=${(e) => this._pickUpload(e)}>
          </label>
          <label class="xfer-btn">Choose a folder…
            <input class="xfer-file" type="file" webkitdirectory ?disabled=${asking} @change=${(e) => this._pickUpload(e)}>
          </label>
        </div>
        ${plan ? html`
          <div class="xfer-sum">
            <span>${transferSummary(plan)}</span>
            <button class="save-dir-change" @click=${() => this.clearUploadPick()}>clear</button>
          </div>
          <label class="xfer-ow">
            <input
              type="checkbox"
              .checked=${this.uploadOverwrite}
              @change=${(e) => { this.uploadOverwrite = e.target.checked; }}
            >
            replace files that already exist
          </label>
        ` : ''}
        <button
          class="save-go xfer-go"
          ?disabled=${asking || !plan}
          @click=${() => this._doUpload()}
        >${uploadLabel(plan)}</button>
      </div>

      <div class="xfer">
        <div class="xfer-dir">${DOWNLOAD_TITLE}</div>
        <label class="xfer-lbl">File or folder on ${THERE}</label>
        <div class="save-row">
          <input
            class="save-path xfer-src"
            type="text"
            spellcheck="false"
            autocomplete="off"
            ?disabled=${asking}
            placeholder=${transferPlaceholder(this.saveInfo, 'download')}
            .value=${this._downloadSrc()}
            @input=${(e) => { this._xferSrc = e.target.value; }}
            @keydown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); this._doDownload(); } e.stopPropagation(); }}
          >
          <button class="save-go" ?disabled=${asking} @click=${() => this._doDownload()}>Download</button>
        </div>
      </div>
      </div>
      <div class="save-hint ${hint.level}">${hint.text}</div>
    `;
  }

  // ---- scrollback buffer ---------------------------------------------------
  //
  // The panel is laid out as an argument, in this order:
  //
  //   1. what this window's buffer IS — capacity, how full, per pane;
  //   2. what it would take to change it — a rebuild, stated as such;
  //   3. what NEW windows get, which is the only part that is a mere setting.
  //
  // (3) sits last on purpose even though it is the cheap, safe one. Putting the
  // setting first is what taught everybody that `history-limit` resizes a pane:
  // you change it, nothing happens to what you are looking at, and there is
  // nothing on screen to say why. Here the pane's own number is the first thing
  // you read, so the two can never be mistaken for each other.

  _toggleHistoryMenu() {
    this.historyOpen = !this.historyOpen;
    if (!this.historyOpen) return;
    this.historyStatus = null;
    this.historyConfirm = null;
    // Dropped first, like the save dropdown's env: a report about the window you
    // were looking at a minute ago must not be read as this one's while the fresh
    // answer is still in flight.
    this.historyInfo = null;
    this._histResize = null;
    this._histDefault = null;
    this.manager?.requestHistoryInfo?.();
  }

  _closeHistoryMenu() {
    this.historyOpen = false;
    this.historyStatus = null;
    this.historyConfirm = null;
  }

  // The two inputs are backed by fields rather than read out of the DOM, so a
  // re-render (a status line, the settling re-poll) can never clobber what
  // someone is halfway through typing. `null` means untouched, which is what lets
  // the current value prefill them the moment the report lands.
  _resizeValue() {
    // This window's own limit (its panes), not the default new windows get.
    const own = windowLimit(this.historyInfo, focusedWindow(this.manager));
    return this._histResize ?? String(own ?? this.historyInfo?.default ?? '');
  }

  // A size chosen in the settings: the form comes up already asking, naming what the rebuild
  // costs; nothing happens to the window until Rebuild is pressed. True when the question is up.
  askWindowResize(limit) {
    if (!this.historyOpen) {
      this.closeToolForms?.('history');
      this.historyOpen = true;
      this.historyStatus = null;
      this.historyConfirm = null;
      this._histResize = null;
      this._histDefault = null;
      this.manager?.requestHistoryInfo?.();
    }
    this._histResize = String(limit);
    this._askResize();
    return !!this.historyConfirm || this.historyStatus?.state === 'ok';
  }

  _defaultValue() {
    return this._histDefault ?? String(this.historyInfo?.default ?? '');
  }

  // Set what NEW windows are born with. Not a resize, and the banner says so.
  _setHistoryDefault() {
    const parsed = parseLimit(this._defaultValue());
    if (!parsed.ok) { this.historyStatus = { state: 'err', text: parsed.error }; return; }
    this.historyConfirm = null;
    // Through the settings registry (settings/tmux.js historyEntries: terminal.historyLimit).
    settings.set('terminal.historyLimit', parsed.value);
  }

  // …and make it stick across tmux restarts, by writing the config file. Reads the
  // SAME input as "Set default": they are one number at two scopes, and two boxes
  // for it would invite them to disagree.
  _persistHistoryDefault() {
    const parsed = parseLimit(this._defaultValue());
    if (!parsed.ok) { this.historyStatus = { state: 'err', text: parsed.error }; return; }
    this.historyConfirm = null;
    // terminal.persistHistory, with the number typed here.
    settings.run('terminal.persistHistory', undefined, { limit: parsed.value });
  }

  // Ask to rebuild. Never acts on the click: a rebuild kills what is running and
  // discards the scrollback, and neither is recoverable, so the plan is put on
  // screen in words first (see scrollback.js's resizePlan).
  _askResize(rerun = true) {
    const parsed = parseLimit(this._resizeValue());
    if (!parsed.ok) { this.historyStatus = { state: 'err', text: parsed.error }; return; }
    const plan = resizePlan(this.historyInfo?.panes || [], parsed.value, rerun);
    if (plan.none) { this.historyStatus = { state: 'ok', text: plan.text }; return; }
    this.historyStatus = null;
    // `relaunchable` drives the tickbox below; ticking it re-computes the plan,
    // because what the rebuild costs genuinely changes with the answer.
    this.historyConfirm = {
      kind: 'resize', limit: parsed.value, label: 'Rebuild', text: plan.text,
      rerun, relaunchable: plan.relaunchable || [],
    };
  }

  _askClear() {
    const n = (this.historyInfo?.panes || []).length || 1;
    this.historyStatus = null;
    this.historyConfirm = {
      kind: 'clear',
      label: 'Clear',
      text: `Discard the scrollback of ${n} pane${n === 1 ? '' : 's'} in this window. `
        + 'What is on screen stays, and nothing running is disturbed — but the '
        + 'history above it is gone. Download it first with ⤓ if you might want it.',
    };
  }

  _doHistoryConfirm() {
    const c = this.historyConfirm;
    if (!c) return;
    this.historyConfirm = null;
    // force: the user has just read what it costs and said yes. The server refuses
    // a rebuild without it (webtty/history.go), so this flag IS the confirmation.
    if (c.kind === 'resize') this.manager?.resizeWindowHistory(c.limit, true, !!c.rerun);
    else this.manager?.clearWindowHistory();
  }

  // The window's capacity and how much of it holds anything, with a per-pane
  // breakdown whenever there is more than one — a window's panes can genuinely
  // have different capacities (they were created at different times), and one
  // summary number would hide the pane that is about to start dropping lines.
  _historyUsage() {
    const panes = this.historyInfo?.panes || [];
    if (!panes.length) {
      return html`<div class="save-hint">${this.historyInfo?.error ? '' : 'Reading this window…'}</div>`;
    }
    const use = windowUsage(panes);
    return html`
      <div class="hist-num">
        <span>${use.mixed ? 'Smallest pane holds' : 'Buffer'} <b>${formatLines(use.limit)}</b> lines</span>
        <span><b>${formatLines(use.size)}</b> used · ${formatBytes(use.bytes)}</span>
      </div>
      <div class="hist-bar ${use.full ? 'full' : ''}">
        <div class="hist-fill" style="width:${Math.round(use.pct)}%"></div>
      </div>
      ${use.full ? html`
        <div class="save-hint warn">This buffer is full — tmux is already dropping its
          oldest lines to make room. Rebuild it bigger below, or download it with ⤓.</div>
      ` : ''}
      ${panes.length > 1 ? html`
        <div class="hist-panes">
          ${panes.map((p) => html`
            <div class="hist-pane ${p.active ? 'on' : ''}">
              <span>${p.active ? '▸' : ' '}${p.index}</span>
              <span class="cmd">${p.command || 'shell'}</span>
              <span>${formatLines(p.size)} / ${formatLines(p.limit)}</span>
              <span>${formatBytes(p.bytes)}</span>
            </div>
          `)}
        </div>
      ` : ''}
    `;
  }

  _historyPresets(apply) {
    return html`
      <div class="hist-presets">
        ${HISTORY_PRESETS.map((n) => html`
          <button class="hist-preset" @click=${() => { apply(String(n)); this.requestUpdate(); }}>
            ${formatLines(n)}
          </button>
        `)}
      </div>
    `;
  }

  // The scrollback form's contents, in the form surface (_formBody): Settings > Terminal > Scrollback.
  _historyBody() {
    const info = this.historyInfo;
    const confirm = this.historyConfirm;
    return html`
        <div class="save-label">Scrollback \u2014 this terminal${windowTag(focusedWindow(this.manager)) ? html` (${windowTag(focusedWindow(this.manager))})` : ''}</div>
        ${this._historyUsage()}

        ${this.readOnly ? html`
          <div class="save-sep"></div>
          <div class="save-ro">${READ_ONLY_NOTICE} Buffer sizes are shown because reading
            them changes nothing; resizing or clearing one would.</div>
        ` : html`
          <div class="save-sep"></div>
          <div class="save-label">Resize this terminal's scrollback</div>
          <div class="save-row">
            <input
              class="save-path"
              type="text"
              inputmode="numeric"
              spellcheck="false"
              autocomplete="off"
              placeholder="lines"
              .value=${this._resizeValue()}
              @input=${(e) => { this._histResize = e.target.value; }}
              @keydown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); this._askResize(); } e.stopPropagation(); }}
            >
            <button class="save-go" @click=${() => this._askResize()}>Resize</button>
          </div>
          ${this._historyPresets((v) => { this._histResize = v; })}
          <div class="save-hint">tmux fixes a pane's buffer when the pane is created,
            so this rebuilds the panes: the shells restart in place and the current
            scrollback is lost. Anything still running is killed.</div>

          ${this._hostsGroup('terminal') ? '' : html`<div class="save-sep"></div>
          <div class="save-label">New windows start with (tmux's own setting, for every terminal)</div>
          <div class="save-row">
            <input
              class="save-path"
              type="text"
              inputmode="numeric"
              spellcheck="false"
              autocomplete="off"
              placeholder="lines"
              .value=${this._defaultValue()}
              @input=${(e) => { this._histDefault = e.target.value; }}
              @keydown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); this._setHistoryDefault(); } e.stopPropagation(); }}
            >
            <button class="save-go" @click=${() => this._setHistoryDefault()}>Set default</button>
          </div>
          ${this._historyPresets((v) => { this._histDefault = v; })}
          <div class="save-hint">Every window and pane created from now on
            (<code>set-option -g history-limit</code>). Windows that already exist keep
            the size they were born with${info && info.global !== info.default
              ? ` — and this session overrides the server default of ${formatLines(info.global)}`
              : ''}.</div>
          <button class="hist-persist" @click=${() => this._persistHistoryDefault()}>
            Also save it for future tmux servers
          </button>
          <div class="save-hint">A default set above lasts only as long as this tmux
            SERVER — a reboot or <code>tmux kill-server</code> puts it back. This writes
            <code>set -g history-limit</code> into ${configFileHint(info?.configFiles)},
            which every tmux started afterwards reads.</div>`}

          <div class="save-sep"></div>
          <button class="hist-clear" @click=${() => this._askClear()}>
            Clear this window's scrollback
          </button>
        `}

        ${confirm ? html`
          <div class="save-status confirm">${confirm.text}</div>
          ${confirm.relaunchable?.length ? html`
            <label class="hist-rerun">
              <input
                type="checkbox"
                .checked=${!!confirm.rerun}
                @change=${(e) => this._askResize(e.target.checked)}
              >
              <span>Start ${confirm.relaunchable.map(workName).join(', ')} again afterwards
                <span class="save-scope-note">tmux launched this window with it, so the
                  rebuilt pane can run it too — from the beginning, not where it left
                  off.</span></span>
            </label>
          ` : ''}
          <div class="save-confirm">
            <button @click=${() => this._doHistoryConfirm()}>${confirm.label}</button>
            <button class="cancel" @click=${() => { this.historyConfirm = null; }}>Cancel</button>
          </div>
        ` : ''}
        ${this.historyStatus ? html`
          <div class="save-status ${this.historyStatus.state}">${this.historyStatus.text}</div>
        ` : ''}
    `;
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    clearTimeout(this._buildTipTimer);
    this._tip.dispose();
    this._confirm.dispose();
    this._itemMenu.dispose();
    this._formSheet.dispose();
    this._unsubCopy?.();
    this._stripObserver?.disconnect();
    this._stripObserver = null;
    if (this._onWinResize) {
      globalThis.removeEventListener?.('resize', this._onWinResize);
      globalThis.removeEventListener?.('orientationchange', this._onWinResize);
      this._onWinResize = null;
    }
    this._tapEnd();
    this._grid?.destroy();
    this._grid = null;
    this._taps.detach();
    this.manager?.hover?.cancel();
  }

  // Thin wrappers over the shared hint controller (tooltip.js). Kept as methods
  // because the ~30 call sites in render() read better as _tipEnter/_tipLeave than
  // as reaching through a field, and because the sidebar shows the same hint for
  // the same stoplight — the delay and the look have to come from one place.
  // ---- find in scrollback ------------------------------------------------------

  // One of the ⋯ tools, so only while they are out. Then: up while asked for,
  // while the focused pane is in copy mode (a scrollback on screen), and always
  // while a reader is focused — a reader IS a scrollback, and has no copy mode of
  // its own to bring the field up with.
  //
  // Where a host lists the tools (formsAlone) there is no tray: the field is a form of
  // its own, shown only while asked for (a reader or copy mode does not bring it up).
  get findVisible() {
    if (this._hostFinds()) return false;
    if (this.formsAlone) return !!this.findOpen;
    if (!this.toolsOpen) return false;
    return this.findOpen || this.readerFocused || (this.copyMode && !this._findDismissed);
  }

  willUpdate(changed) {
    // The strip's kind (pans or fits) decides which of the two numbers it reads (item 294).
    if (changed.has('stripPans')) this._applyLabelPrefs();
    // Dismissing the field lasts until copy mode is LEFT: the next time the
    // pane is scrolled up, there is a scrollback on screen again and the field
    // comes back with it.
    if (changed.has('copyMode') && !this.copyMode) this._findDismissed = false;
    // The sidebar opening while the tools hang in their tray (a narrow screen): the
    // tray would cover the panel's top row, and the panel is what was asked for.
    if (changed.has('collapsed') && changed.get('collapsed') === true && !this.collapsed
        && (this._toolsTray || this._toolsTrayForced) && this.toolsOpen) this._toggleTools();
    // A host hiding the toolbar row (profile toolbarHidden): what hangs under it closes,
    // and stays closed whatever opens it while the row is hidden.
    if (this.hostProfile?.toolbarHidden) {
      if (this.toolsOpen) this.toolsOpen = false;
      // The status menu shown alone does not hang from the row: it stays.
      if (this.linkMenuOpen && !this.formsAlone && !this._hostedStatus) this.linkMenuOpen = false;
    }
    // A host that lists the tools natively (formsAlone): the tray never comes out,
    // whatever asks for it — its buttons are the host's menu items, and each form is
    // shown alone (tool-form.js). The user (iPhone app, 2026-11-17): "if ever we need
    // to bring up the toolbar … we are probably doing it wrong in the iphone app".
    if (this.formsAlone && this.toolsOpen) this.toolsOpen = false;
    if (changed.has('hostProfile')) {
      const p = this.hostProfile;
      this.toggleAttribute('recents-only', p?.toolbar === 'recents');
      this._applyStrip();
      for (const c of ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned', 'workQueue']) {
        this.toggleAttribute(`hosted-${c}`, !!p?.hostControls?.includes(c));
      }
    }
  }

  // A host profile that shows the strip only, or that took the ⋯ button away, puts
  // the tools in the tray under the toolbar whatever the width.
  // A page control a native host draws its own button for (profile hostControls).
  _hostsControl(name) { return !!this.hostProfile?.hostControls?.includes(name); }

  get _toolsTrayForced() {
    return this.hostProfile?.toolbar === 'recents' || !!this.hostProfile?.hostControls?.includes('tools');
  }

  _findInput() {
    return this._q('.find-q');
  }

  findFocused() {
    const q = this._findInput();
    return !!q && q.getRootNode?.()?.activeElement === q;
  }

  // ---- tools' forms on their own (tool-form.js) -----------------------------------

  // The host finds (tools.find's `hostHandles` is a capability the host's profile has).
  _hostFinds() {
    const h = toolDef('tools.find')?.hostHandles;
    return !!h && settings.deps?.hostTakes?.(h) === true;
  }

  // A host lists the tools natively (`tools` in the profile's hostSettings): the tray
  // never opens and every form is shown alone. settings/tools.js reads it too.
  get formsAlone() { return this._hostsGroup('tools'); }

  // Forms shown as their own surface rather than hanging from the tray: alone (above),
  // or on a touch screen, where a dropdown hanging from a tray button had no visible
  // way out. A desktop pointer keeps the dropdowns.
  get _formSheets() {
    if (this.formsAlone) return true;
    try { return !!globalThis.matchMedia?.('(hover: none), (pointer: coarse)')?.matches; } catch { return false; }
  }

  // Which form the surface shows now, or null. One at a time.
  _sheetForm() {
    // A host's status button (status in hostControls): the connection, shown alone.
    if (this.linkMenuOpen && this._hostedStatus) return 'status';
    // The scrollback form is a setting (Terminal), opened from the settings, never from the tray.
    if (this.historyOpen) return 'history';
    if (!this._formSheets) return null;
    const shown = this.toolsOpen || this.formsAlone;
    if (!shown) return null;
    if (this.saveOpen) return this.saveMode === 'transfer' ? 'transfer' : 'save';
    if (this.splitMenuOpen) return 'split';
    if (this.pinnedBarMenuOpen) return 'pinbar';
    if (this.formsAlone && this.clearAsk) return 'clear';
    if (this.formsAlone && this.linkMenuOpen) return 'status';
    if (this.formsAlone && this.findVisible) return 'find';
    return null;
  }

  // Close every tool's form but `except` (a form is about to show alone).
  closeToolForms(except = null) {
    if (this.saveOpen && except !== (this.saveMode === 'transfer' ? 'transfer' : 'save')) { this.saveOpen = false; this.saveStatus = null; }
    if (except !== 'history' && this.historyOpen) this._closeHistoryMenu();
    if (except !== 'split' && this.splitMenuOpen) this.splitMenuOpen = false;
    if (except !== 'pinbar' && this.pinnedBarMenuOpen) this.pinnedBarMenuOpen = false;
    if (except !== 'clear' && this.clearAsk) this.clearAsk = false;
    if (except !== 'find' && this.findOpen) this.closeFind();
    if (except !== 'status' && this.linkMenuOpen) this.linkMenuOpen = false;
  }

  // The surface's ×, a tap outside it, or Escape: close that form. Closing find gives
  // the keyboard back to the terminal (SplitManager.closeFind).
  _dismissForm(key) {
    if (key === 'save' || key === 'transfer') { this.saveOpen = false; this.saveStatus = null; }
    else if (key === 'history') this._closeHistoryMenu();
    else if (key === 'split') this.splitMenuOpen = false;
    else if (key === 'pinbar') this.pinnedBarMenuOpen = false;
    else if (key === 'clear') this.clearAsk = false;
    else if (key === 'status') this.linkMenuOpen = false;
    else if (key === 'find') { if (this.manager?.closeFind) this.manager.closeFind(); else this.closeFind(); }
    this._formSheet.hide();
  }

  // Clear the strip, asked from a host's list: the question as a form of its own.
  askClearRecentsAlone() {
    if (!this.recentTotal) return;
    this.clearAsk = true;
  }

  // The surface's title for a form: its tool's label (settings/tools.js).
  _formTitle(key) {
    if (key === 'status') return 'Status';
    if (key === 'pinbar') return 'Pinned bar position';
    const id = { save: 'tools.saveBuffer', transfer: 'tools.transfer', split: 'tools.split', find: 'tools.find' }[key];
    if (key === 'history') return 'Scrollback';
    if (key === 'clear') return 'Clear the recents strip';
    const l = toolDef(id)?.label;
    return String(typeof l === 'string' ? l : key).replace(/…$/, '');
  }

  _formBody(key) {
    switch (key) {
      case 'save': return html`<div class="save-menu in-sheet ${this.readOnly ? '' : 'wide'}">${this._saveBody('buffer')}</div>`;
      case 'transfer': return html`<div class="save-menu in-sheet wide">${this._saveBody('transfer')}</div>`;
      case 'history': return html`<div class="save-menu hist in-sheet">${this._historyBody()}</div>`;
      case 'split': return html`<div class="label-menu split-menu in-sheet">${this._splitBody()}</div>`;
      case 'pinbar': return html`<div class="label-menu split-menu pinbar-menu in-sheet" role="menu">${this._pinnedBarBody()}</div>`;
      case 'find': return html`<div class="find-sheet">${this._findBar()}</div>`;
      case 'clear': return this._clearAskBody();
      case 'status': return html`<div class="label-menu link-menu in-sheet">${this._linkBody()}</div>`;
      default: return '';
    }
  }

  _clearAskBody() {
    const n = this.recentTotal;
    const hidden = Math.max(0, n - this.recent.length);
    return html`<div class="save-menu in-sheet clear-ask">
      <div class="save-label">${n} remembered ${n === 1 ? 'window' : 'windows'}${hidden
        ? ` — ${this.recent.length} with a tab, ${hidden} with none yet (waiting behind the last tab, or pinned)` : ''}.</div>
      <div class="save-ro">The windows keep running; only the strip forgets them.</div>
      <div class="save-confirm">
        <button class="clear-yes" @click=${() => { this.clearAsk = false; this.manager?.clearRecents?.(); }}>Clear</button>
        <button class="cancel" @click=${() => { this.clearAsk = false; }}>Cancel</button>
      </div>
    </div>`;
  }

  // Bring the surface in line with the state (called after every render).
  _syncFormSheet() {
    const key = this._sheetForm();
    if (!key) { if (this._formSheet.open) this._formSheet.hide(); return; }
    // The hosted status hangs from the toolbar row's right end, where the hidden gear's
    // menu hung: a popup there where the area is wide, a sheet where it is narrow.
    const anchor = key === 'status' && this._hostedStatus ? this._rowEndAnchor()
      : key === 'history' ? this.renderRoot?.querySelector('.mouse-wrap .tbtn') || null
      : this.formsAlone ? null : this.renderRoot?.querySelector(`[data-tool="${{
        save: 'tools.saveBuffer', transfer: 'tools.transfer', split: 'tools.split', pinbar: 'tools.pinnedBar',
      }[key] || ''}"]`) || null;
    this._formSheet.show({
      key,
      title: this._formTitle(key),
      content: this._formBody(key),
      anchor,
      wantW: { save: 520, transfer: 520, history: 380, split: 300, pinbar: 300, find: 480, clear: 340, status: 380 }[key] || 360,
    });
  }

  // The toolbar row's right end (44 px), as an anchor (isConnected, getBoundingClientRect).
  _rowEndAnchor() {
    const row = this;
    return this._rowEnd ??= {
      get isConnected() { return row.isConnected && row.getBoundingClientRect().width > 0; },
      getBoundingClientRect() {
        const r = row.getBoundingClientRect();
        const w = Math.min(44, r.width);
        return { left: r.right - w, top: r.top, right: r.right, bottom: r.bottom, width: w, height: r.height };
      },
    };
  }

  // A form's element, wherever the form is drawn (the tray or its own surface).
  _q(sel) {
    return this.renderRoot?.querySelector(sel) || this._formSheet?.root?.querySelector(sel) || null;
  }

  _qAll(sel) {
    return [...(this.renderRoot?.querySelectorAll(sel) || []), ...(this._formSheet?.root?.querySelectorAll(sel) || [])];
  }

  // Show the field and put the keyboard in it, with what was typed last time
  // selected so a new word replaces it. The buffer is re-read: whatever was
  // read for the last find is older than the output since.
  // ⌃⌥S puts the ⋯ tools out: the field is one of them.
  //
  // Where a host lists the tools (formsAlone) the field is a form of its own: the tray
  // stays in, and the field takes the keyboard when tapped, not by itself.
  async openFind() {
    // A host with its own find (a tool's `hostHandles`, settings/tools.js): ask it, and
    // open nothing here — not the field, not the tray.
    if (this._hostFinds()) { this.manager?.requestFind?.(); return; }
    if (this.formsAlone) {
      this.closeToolForms('find');
      this.findOpen = true;
      this._findDismissed = false;
      await this.updateComplete;
      if (this.manager?.find?.query) this.manager.find.refresh();
      return;
    }
    // The field lives in the tools, under the toolbar row: not while a host hides it.
    if (this.hostProfile?.toolbarHidden) return;
    this.toolsOpen = true;
    this.findOpen = true;
    this._findDismissed = false;
    await this.updateComplete;
    const q = this._findInput();
    q?.focus();
    q?.select();
    if (this.manager?.find?.query) this.manager.find.refresh();
  }

  // Leave the field. It stays drawn while the pane is in copy mode (the
  // arrows still step through the matches); in normal mode it goes.
  closeFind() {
    this.findOpen = false;
    this.findMenuOpen = false;
    this._findInput()?.blur();
  }

  _dismissFind() {
    this._findDismissed = true;
    this.manager?.closeFind();
  }

  _onFindKey(e) {
    const f = this.manager?.find;
    // ⌃⌥ chords are the SplitManager's (its window listener has already run);
    // everything else typed here belongs to the field and nothing behind it.
    e.stopPropagation();
    if (!f) return;
    if (e.key === 'Enter' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      // Enter walks UP, toward older output, because a find starts at the
      // newest match and the rest of them are above it. Shift reverses.
      const older = e.key === 'ArrowUp' || (e.key === 'Enter' && !e.shiftKey);
      f.step(older ? -1 : +1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (this.findMenuOpen) this.findMenuOpen = false;
      else this.manager?.closeFind();
    }
  }

  _findBar() {
    if (!this.findVisible) return '';
    const f = this.manager?.find;
    if (!f) return '';
    const n = f.matches.length;
    const label = countLabel(f);
    // The focused view is a scrollback reader (SplitManager.findReader):
    // its own copy of the buffer, scrolled in the reader — the live pane stays put.
    const inReader = !!this.manager?.findReader;
    return html`
      <div class="find">
        <input
          class="find-q ${f.error ? 'bad' : ''}"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder=${inReader ? 'Find in capture' : 'Find on screen'}
          aria-label=${inReader ? 'Find in the capture' : "Find on the focused pane's screen"}
          .value=${f.query}
          @focus=${() => { this.findOpen = true; }}
          @input=${(e) => f.setQuery(e.target.value)}
          @keydown=${(e) => this._onFindKey(e)}
          @mouseenter=${(e) => this._tipEnter(e, (inReader
            ? `Find in the focused capture — its whole copy of the buffer.\n\n`
              + `Type to find; the capture scrolls to the newest match. The live pane is not moved.\n`
            : `Find on the focused pane's screen — what it shows now.\n\n`
              + `Type to find; every match on screen is outlined. Capture (or ${chord('R')}) to search the whole scrollback.\n`)
            + `Enter / ↑ — the match above (older).  ⇧Enter / ↓ — the match below.\n`
            + `Esc — back to the terminal, left where the find put it.\n\n`
            + `▾ lists every match.\n\nShortcut: ${chord('S')}`)}
          @mouseleave=${() => this._tipLeave()}
        >
        <button
          class="find-b ${f.caseSensitive ? 'on' : ''}"
          aria-label="Match case"
          aria-pressed=${f.caseSensitive ? 'true' : 'false'}
          @mouseenter=${(e) => this._tipEnter(e, f.caseSensitive
            ? 'Match case: ON — "foo" does not find "Foo".'
            : 'Match case: off — "foo" finds "Foo" and "FOO" too.')}
          @mouseleave=${() => this._tipLeave()}
          @click=${() => f.setOptions({ caseSensitive: !f.caseSensitive })}
        >Aa</button>
        <button
          class="find-b ${f.regex ? 'on' : ''}"
          aria-label="Regular expression"
          aria-pressed=${f.regex ? 'true' : 'false'}
          @mouseenter=${(e) => this._tipEnter(e, f.regex
            ? 'Regular expression: ON — the query is a JavaScript regex (\\d, \\b, [a-z]+, a|b …). A match never spans two screen rows.'
            : 'Regular expression: off — the query is found as typed; . * ( mean themselves.')}
          @mouseleave=${() => this._tipLeave()}
          @click=${() => f.setOptions({ regex: !f.regex })}
        >.*</button>
        ${label ? html`<span class="find-n ${n || !f.query || f.status === 'reading' ? '' : 'none'}"
          title=${f.error || ''}>${label}</span>` : ''}
        ${this._pinButton(f)}
        ${this._pinDots(f)}
        <button class="find-b" aria-label="Previous match (older)" ?disabled=${!n}
          @click=${() => f.step(-1)}>↑</button>
        <button class="find-b" aria-label="Next match (newer)" ?disabled=${!n}
          @click=${() => f.step(+1)}>↓</button>
        <button class="find-b ${this.findMenuOpen ? 'on' : ''}" aria-label="Every match, and the find options"
          aria-expanded=${this.findMenuOpen ? 'true' : 'false'}
          @click=${() => { this._tipLeave(); this._toggleFindMenu(); }}>▾</button>
        <button class="find-b" aria-label="Close find"
          @mouseenter=${(e) => this._tipEnter(e, 'Close the find field. It comes back the next time the pane enters copy mode, or with ' + chord('S') + '.')}
          @mouseleave=${() => this._tipLeave()}
          @click=${() => { this._tipLeave(); this._dismissFind(); }}>×</button>
        ${this.findMenuOpen ? html`
          <div class="save-backdrop" @click=${() => { this.findMenuOpen = false; }}></div>
          ${this._findMenu(f)}
        ` : ''}
      </div>
    `;
  }

  // The dropdown. The list is virtualised: a find for "e" over a 100k-line
  // buffer is ten thousand matches, and ten thousand rows is a page that stops
  // scrolling. The list scrolls over all of them, but only the rows in view
  // (and a few either side) exist.
  _findMenu(f) {
    const n = f.matches.length;
    const top = this._listTop || 0;
    const lo = Math.max(0, Math.floor(top / FIND_ROW_H) - FIND_OVERSCAN);
    const hi = Math.min(n, Math.ceil((top + FIND_LIST_MAX_H) / FIND_ROW_H) + FIND_OVERSCAN);
    const rows = f.matches.slice(lo, hi);
    const total = f.totalLines;
    const ago = f.buffer ? Math.max(0, Math.round((Date.now() - f.buffer.at) / 1000)) : 0;
    return html`
      <div class="find-menu" @click=${(e) => e.stopPropagation()} @keydown=${(e) => this._onFindKey(e)}>
        <div class="find-opts">
          <label><input type="checkbox" .checked=${f.caseSensitive}
            @change=${(e) => f.setOptions({ caseSensitive: e.target.checked })}> Match case</label>
          <label><input type="checkbox" .checked=${f.regex}
            @change=${(e) => f.setOptions({ regex: e.target.checked })}> Regular expression</label>
        </div>
        <div class="find-info">
          <span class="grow">${f.status === 'reading' ? 'Reading the buffer…'
            : f.buffer ? `${total.toLocaleString('en-US')} lines searched · read ${ago}s ago`
            : 'Nothing read yet — type to search.'}${f.truncated ? ` · first ${n.toLocaleString('en-US')} matches only` : ''}</span>
          <button class="find-b" @click=${() => f.refresh()}
            @mouseenter=${(e) => this._tipEnter(e, 'Read the buffer again — for output that arrived since the last read. A changed query re-reads it by itself once it is a few seconds old.')}
            @mouseleave=${() => this._tipLeave()}>⟳ Re-read</button>
        </div>
        ${f.error ? html`<div class="find-err">${f.error}</div>` : ''}
        ${this._pinsSection(f)}
        ${n ? html`
          <div class="find-list" @scroll=${(e) => this._onListScroll(e)}>
            <div class="find-rows" style="height:${n * FIND_ROW_H}px">
              ${rows.map((m, k) => this._findRow(f, m, lo + k, total))}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  // Bring the current match's row into view — but only when the menu opens or
  // the current match changes (a step, a click, a new query or read). The
  // toolbar re-renders constantly (tab activity, the "read Ns ago" tick), and
  // scrolling on every render yanked the list back while it was being scrolled.
  _revealCurrentRow() {
    const f = this.manager?.find;
    const want = this.findMenuOpen && f ? f.index : -1;
    if (want === this._revealedIndex && f?.matches === this._revealedMatches) return;
    this._revealedIndex = want;
    this._revealedMatches = f?.matches;
    const list = this._q('.find-list');
    if (want < 0 || !list) return;
    // The row may not be drawn yet, so this is arithmetic, not scrollIntoView.
    const y = want * FIND_ROW_H;
    if (y < list.scrollTop) list.scrollTop = y;
    else if (y + FIND_ROW_H > list.scrollTop + list.clientHeight) list.scrollTop = y + FIND_ROW_H - list.clientHeight;
    // A list just opened starts at 0 whatever the last one was scrolled to.
    if (list.scrollTop !== (this._listTop || 0)) { this._listTop = list.scrollTop; this.requestUpdate(); }
  }

  // At most one re-render per frame, however fast the wheel turns.
  _onListScroll(e) {
    this._listTop = e.target.scrollTop;
    if (this._listFrame) return;
    this._listFrame = requestAnimationFrame(() => { this._listFrame = 0; this.requestUpdate(); });
  }

  _toggleFindMenu() {
    this.findMenuOpen = !this.findMenuOpen;
    // The pin counts are over the whole buffer, so opening the list is reason
    // enough to read one when there is none yet.
    const f = this.manager?.find;
    if (this.findMenuOpen && f && !f.buffer && f.status !== 'reading'
        && this.manager.pins?.pins.length) f.refresh();
  }

  _pinButton(f) {
    const pins = this.manager?.pins;
    if (!pins) return '';
    const pinned = f.query ? pins.find(f) : null;
    const full = !pinned && pins.pins.length >= MAX_PINS;
    const c = pinned ? PIN_COLORS[pinned.color] : null;
    return html`<button
      class="find-b ${pinned ? 'on' : ''}"
      aria-label=${pinned ? 'Stop highlighting this find' : 'Highlight this find in its own colour'}
      aria-pressed=${pinned ? 'true' : 'false'}
      ?disabled=${!f.query || !!f.error || full}
      style=${c ? `color:${c.edge};border-color:${c.edge}` : ''}
      @mouseenter=${(e) => this._tipEnter(e, pinned
        ? `Highlighted in ${c.name}. Click to stop.`
        : full ? `${MAX_PINS} finds are highlighted already — remove one in ▾ first.`
        : 'Highlight this find in its own colour, in every view, and keep it highlighted while you search for something else — several at once, each in a different colour.\n\nUnlike tmux\'s own match colours these show in normal mode too, and stay while you scroll.')}
      @mouseleave=${() => this._tipLeave()}
      @click=${() => this.manager?.togglePinCurrent()}
    >✎</button>`;
  }

  _pinDots(f) {
    const pins = this.manager?.pins?.pins || [];
    if (!pins.length) return '';
    const cur = f?.query ? this.manager.pins.find(f) : null;
    return html`<span class="pin-dots">${pins.map((p) => html`<button
      class="pin-dot ${p.hidden ? 'hidden' : ''} ${cur === p ? 'cur' : ''}"
      style="background:${PIN_COLORS[p.color].edge}"
      aria-label="Find ${p.query}"
      @mouseenter=${(e) => this._tipEnter(e, `${PIN_COLORS[p.color].name}: ${p.query}${p.caseSensitive ? '  (Aa)' : ''}${p.regex ? '  (.*)' : ''}${p.hidden ? '  — hidden' : ''}\n\nClick to put it in the find field and step through its matches.`)}
      @mouseleave=${() => this._tipLeave()}
      @click=${() => { this._tipLeave(); this.manager?.loadPin(p.id); }}
    ></button>`)}</span>`;
  }

  // The field is hidden but marks are still on screen: say whose they are.
  _pinChip() {
    const pins = this.manager?.pins?.pins || [];
    if (this.findVisible || !pins.length) return '';
    return html`<button class="pin-chip" aria-label="Highlighted finds"
      @mouseenter=${(e) => this._tipEnter(e, `${pins.length} highlighted find${pins.length === 1 ? '' : 's'}:\n`
        + pins.map((p) => `  ${PIN_COLORS[p.color].name}: ${p.query}${p.hidden ? ' (hidden)' : ''}`).join('\n')
        + `\n\nClick to manage them.`)}
      @mouseleave=${() => this._tipLeave()}
      @click=${async () => { this._tipLeave(); await this.openFind(); this._toggleFindMenu(); }}
    >${pins.map((p) => html`<span class="pin-dot ${p.hidden ? 'hidden' : ''}"
        style="background:${PIN_COLORS[p.color].edge}"></span>`)}</button>`;
  }

  _pinsSection(f) {
    const set = this.manager?.pins;
    if (!set?.pins.length) return '';
    const cur = f.query ? set.find(f) : null;
    return html`
      <div class="find-pins">
        <div class="head"><span class="grow">Highlighted — in every view, ${set.pins.length} of ${MAX_PINS}</span>
          <button class="find-b" @click=${() => set.clear()}>Clear all</button></div>
        ${set.pins.map((p) => {
          const c = PIN_COLORS[p.color];
          const cnt = this.manager.pinCount(p);
          return html`
            <div class="pin-row ${cur === p ? 'cur' : ''}">
              <button class="pin-swatch" style="background:${c.edge}" aria-label="Change colour (${c.name})"
                title="${c.name} — click for the next free colour" @click=${() => set.cycleColor(p.id)}></button>
              <span class="q ${p.hidden ? 'hidden' : ''}" title="Put it in the find field"
                @click=${() => this.manager.loadPin(p.id)}>${p.query}</span>
              ${p.caseSensitive ? html`<span class="tag">Aa</span>` : ''}
              ${p.regex ? html`<span class="tag">.*</span>` : ''}
              <span class="cnt">${cnt ? `${cnt.n.toLocaleString('en-US')}${cnt.more ? '+' : ''} in buffer` : ''}</span>
              <button class="find-b" aria-label=${p.hidden ? 'Show highlight' : 'Hide highlight'}
                title=${p.hidden ? 'Show it again' : 'Hide it, keeping the pin'}
                @click=${() => set.toggleHidden(p.id)}>${p.hidden ? '◌' : '◉'}</button>
              <button class="find-b" aria-label="Remove highlight" title="Remove"
                @click=${() => set.remove(p.id)}>×</button>
            </div>`;
        })}
      </div>
    `;
  }

  _findRow(f, m, i, total) {
    const line = f.buffer?.lines[m.line] || '';
    const from = Math.max(0, m.index - 40);
    const to = Math.min(line.length, m.index + m.text.length + 80);
    return html`
      <div class="find-row ${i === f.index ? 'cur' : ''}" data-i=${i} style="top:${i * FIND_ROW_H}px"
        @click=${() => f.goTo(i)}>
        <span class="where">${distanceLabel(m.line, total)}</span>
        <span class="text">${from > 0 ? '…' : ''}${line.slice(from, m.index)}<mark>${m.text}</mark>${line.slice(m.index + m.text.length, to)}${to < line.length ? '…' : ''}</span>
      </div>
    `;
  }

  _tipEnter(ev, text) {
    this._tip.enter(ev, text);
  }
  _tipLeave() { this._tip.leave(); }

  // ---- hovering a tab that changed underneath -----------------------------------
  //
  // A recents tab is a SLOT, not a window. The strip re-renders on every layout push
  // and lit reuses the tab elements positionally, so the window a tab stands for can
  // change while the same DOM node sits under a motionless pointer — × on a tab is
  // the everyday case, because the entry at the head of the off-strip queue slides
  // straight into the slot the pointer is already on.
  //
  // No mouse event reports that. mouseenter/mouseleave fire when the POINTER crosses
  // an element boundary, and here nothing crossed anything: the node kept its
  // identity and only its data changed. So the hover state the strip had told
  // HoverPreview about was the old window's — and the user had to move the pointer
  // off the tab and back to see the preview of the tab they were already pointing at.
  //
  // The fix is to re-derive the hover from the DOM after every render instead of
  // trusting the events alone. `:hover` is the browser's own answer to "what is the
  // pointer on", it needs no pointer-position bookkeeping of our own, and — unlike
  // the events — it is a state, so it is still true for a node whose contents were
  // swapped. Everything below funnels through _tabEnter/_tabLeave so the event path
  // and the re-render path can't develop different ideas of what is hovered.

  // The preview marking for one tab: dashed for the tab the preview came from, the
  // glow for a tab standing for a window previewed from somewhere else.
  _previewClass(w) {
    // The tab a finger tapped: its preview is held for the second tap (tile-grid-view.js).
    if (this._tapKey && this._tapKey === this._key(w)) return 'previewing tapped';
    if (this.feedWindow && kindOf(w) === KIND.WINDOW && this.feedWindow === w.id
        && (!this.feedSession || !w.session || w.session === this.feedSession)) return 'previewing';
    // A reader or a mark: its preview has one source at a time (previewItem).
    if (kindOf(w) !== KIND.WINDOW) {
      if (w.active || this.previewItemId !== w.id) return '';
      return this._hoverKey === this._key(w) ? 'previewing' : 'ttg-preview-glow';
    }
    // The split view under the pointer shows this tab's window (SplitManager
    // _paintPointed) — the active tab's too, since it is that view's.
    if (this.paneWindow === w.id && (!this.paneSession || !w.session || w.session === this.paneSession)) {
      return 'ttg-preview-glow';
    }
    if (w.active || this.previewWindow !== w.id) return '';
    if (this.previewSource === SOURCE.RECENTS) return 'previewing';
    return glows({
      id: w.id, session: w.session, previewId: this.previewWindow,
      previewSession: this.previewSession, source: this.previewSource, own: SOURCE.RECENTS,
    }) ? 'ttg-preview-glow' : '';
  }

  // Point at a tab: hint it, and start the shared preview. Idempotent — the entry
  // path and the post-render sync can both call it for the same tab.
  _tabEnter(el, w) {
    if (!el || !w) return;
    // A real mouse pointing at the strip takes over from a tap's held preview.
    if (this._tapKey) this._tapEnd();
    this._hoverKey = this._key(w);
    this._tipEnter({ currentTarget: el }, this._tabTip(w));
    // Every kind of tab previews through the one entry point (view-item.js).
    this.manager?.previewItem?.(w, { source: SOURCE.RECENTS });
  }

  // Stop pointing at a tab. The preview controller applies its own leave grace, so
  // sweeping from one tab to the next doesn't tear anything down.
  _tabLeave() {
    this._hoverKey = '';
    this._tipLeave();
    this.manager?.leaveItem?.();
  }

  // What a tab says when you point at it. Recomputed (rather than captured in the
  // render closure) so the sync below can re-hint a slot whose window changed.
  //
  // A window shown in ANOTHER split view still comes to the focused view when you
  // pick it — the two views trade windows — so the hint says that rather than
  // pretending it is out of reach.
  _tabTip(w, { touch = false } = {}) {
    if (touch) return this._tapTip(w);
    // In the last-used order a drag along the strip does not rearrange it (stripReorders).
    const drag = this.stripReorders ? 'drag to reorder' : 'drag onto a view to show it there';
    if (kindOf(w) !== KIND.WINDOW) {
      const noun = kindTraits(kindOf(w)).noun;
      return `${itemTitle(w)}\n\n`
        + (w.elsewhere
          ? `A ${noun}, on screen in another view — click to go there · ${drag}`
          : `A ${noun} — hover to preview it in the focused view · click to show it there · ${drag}`);
    }
    const full = windowTitle(w.session, w.index, w.name);
    // One-line name, blank line, what it does — the toolbar's tooltip layout. The
    // alert line (it starts with its own newline) gets a blank line of its own too.
    return (w.elsewhere
      ? `${full}\n\nOn screen in another view — click to bring it into the focused view (the two views trade windows) · ${drag}`
      : `${full}\n\nHover to preview it in the focused view · click to switch there · ${drag}`)
      + (w.alert ? '\n' + alertTip(w.alert) : '');
  }

  // Re-read what the pointer is on after a render, and re-point the preview when the
  // answer changed without a mouse event to announce it. Runs from updated(), so it
  // catches the slot swap in the same frame that draws it — and, because the strip
  // re-renders with every layout push, it also self-corrects within one poll for any
  // rearrangement the browser reports late (a tab APPEARING under a still pointer
  // updates `:hover` only after the next layout).
  //
  // The "nothing is hovered any more" branch matters just as much: when the last tab
  // is removed and no queued entry replaces it, the node under the pointer is deleted
  // outright and there is no element left to fire a mouseleave — without this the
  // preview would sit there held open by a hover that has ceased to exist.
  _syncTabHover() {
    // Not mid-drag. A drag is a rearrangement, not a browse (_onTabDragStart cancels
    // the preview on purpose), and the hover state under a dragged tab is the
    // browser's to interpret — re-opening a preview from it would undo that cancel
    // on every drop-indicator re-render.
    if (this.dragKey) return;
    // Nor while a tap holds a preview: that is the finger's, not the pointer's, and
    // a touch screen's :hover says nothing about it (pointer-origin.js).
    if (this._tapKey) return;
    const tabs = this.renderRoot?.querySelector('.tabs');
    if (!tabs) return;
    // The invisible width probe is excluded: it is `pointer-events: none`, so it can
    // never be what the pointer is on, and it is not in `this.recent` either.
    const els = [...tabs.querySelectorAll('.rtab:not(.spare)')];
    // A touch screen's :hover is the last tab TAPPED, not one being pointed at
    // (pointer-origin.js): it must not re-open a preview or a hint after a render.
    const i = this._canHover() ? els.findIndex((el) => el.matches(':hover')) : -1;
    const w = i >= 0 ? this.recent[i] : null;
    const key = w ? this._key(w) : '';
    if (key === this._hoverKey) return;
    if (!w) { this._tabLeave(); return; }
    this._tabEnter(els[i], w);
    // …and hint whichever control inside the tab the pointer actually ended up on.
    // After a × click that is the new tab's ×, sitting in the same place the old
    // one was.
    const inner = els[i].querySelector('.close');
    if (inner?.matches(':hover')) this._tipEnter({ currentTarget: inner }, closeTabTip(w.active));
    const dot = els[i].querySelector('.work');
    if (dot?.matches(':hover')) this._tipEnter({ currentTarget: dot }, workTip(w.working, w.workingSince, w.activity));
    const age = els[i].querySelector('.work-age');
    if (age?.matches(':hover')) this._tipEnter({ currentTarget: age }, workBadgeTip(w.workingSince, w.activity, undefined, this._badgeMode.get(w.id)));
  }

  // ---- select on tap, hover on hold (touch) --------------------------------------
  //
  // A finger has no hover: a tap on a tab switches to it at once, and a touch-and-hold
  // is the hover — it previews the tab's window and shows its hint at once, and holds
  // both (the tab armed) until the next tap: on that tab to switch, on another to switch
  // there, anywhere else (or Escape) to go back. A finger still down after the hold
  // slides the hover from tab to tab; its lift ends the look. Nothing switches by
  // itself. The press rules are the tile grid's (tile-grid-view.js, item 233): the
  // panned strip is a TileGridView, the fitted one's tabs take a finger through
  // TapItems; both cancel the tail of every tap they act on, so the browser sends
  // neither the compat mouse events nor the click.

  // Is a tap holding a preview? (preview-dismiss.js leaves that preview to us.)
  tapHovering() { return !!this._tapKey; }

  // A click that follows a tap the strip already acted on is that tap's.
  _tapSpent() { return performance.now() - this._tapAt < 800; }

  // The tapped tab's grip: a finger on it drags the tab exactly as a mouse does
  // (touch-drag.js) — along the strip to reorder, onto a view to put the window there.
  // Bound once per grip element, after the render that drew it (touch-drag.js bindGrip:
  // a finger's touchstart on it is cancelled, so iOS neither scrolls the strip nor lifts
  // the tab with its own drag).
  _bindGrips() {
    for (const g of this.renderRoot?.querySelectorAll('.rtab .ttg-grip') || []) {
      if (g._ttgGrip) continue;
      g._ttgGrip = bindGrip(g, () => g.closest('.rtab'), {
        // A tap on the grip is a tap on the tapped tab: it switches.
        tap: () => { if (this._tapKey) this._stripSelect(this._tapKey); },
        // The tapped tab (and so its grip) stays drawn for the length of the drag: the
        // drag's own start ends the preview, which would otherwise let the tap go.
        start: () => { this._tipLeave(); this._gripDragging = true; },
        onEnd: () => { this._gripDragging = false; this._tapCancel(); },
      });
    }
  }

  // The panned strip's armed tab is at least ARMED_TAB_MIN wide and stays inside the
  // strip (recents-strip.js, item 304). Lit reuses tab elements, so every other tab is
  // put back to its cell.
  _placeArmedTab() {
    if (!this._grid) return;
    const armed = this._tapKey ? this._tabEl(this._tapKey) : null;
    for (const t of this.renderRoot.querySelectorAll('.tabs-grid .rtab')) {
      t.style.marginLeft = '';
      t.style.minWidth = t === armed ? `${ARMED_TAB_MIN}px` : '';
    }
    const cell = armed?.closest('.tg-cell');
    if (!cell) return;
    const c = cell.getBoundingClientRect();
    const width = armed.getBoundingClientRect().width;
    if (width <= c.width + 0.5) return;
    const view = this._grid.scroller.getBoundingClientRect();
    const inset = this._stripInset();
    const shift = armedShift({ left: c.left, width, viewLeft: view.left + (inset.lead || 0), viewRight: view.right - (inset.trail || 0) });
    if (shift) armed.style.marginLeft = `${shift}px`;
  }

  // The entry a tab stands for, by key or by its element (tabs are drawn in order).
  _entry(key) { return this.recent.find((w) => this._key(w) === key) || null; }
  _entryOfTab(rtab) {
    const els = [...(this.renderRoot?.querySelectorAll('.tabs .rtab:not(.spare)') || [])];
    const i = els.indexOf(rtab);
    return i >= 0 ? this.recent[i] || null : null;
  }
  _tabEl(key) {
    if (this._grid) return this._grid.cell(key)?.querySelector('.rtab') || null;
    const i = this.recent.findIndex((w) => this._key(w) === key);
    return i >= 0 ? this.renderRoot?.querySelectorAll('.tabs .rtab:not(.spare)')[i] || null : null;
  }

  // A tap on a tab (or a held one, or Enter on the cursor's): switch to its window.
  _stripSelect(key) {
    const w = this._entry(key);
    if (!w) return;
    this._tapAt = performance.now();
    this._tapCommit(w);
  }

  // The panned strip as a tile grid (item 233): kept after every render while the strip
  // pans, its cells drawn from _recentTab; the fitted strip's tabs take a finger
  // through TapItems instead.
  _syncStripGrid() {
    const host = this.stripPans ? this.renderRoot?.querySelector('.tabs-grid') : null;
    if (this._grid && this._grid.host !== host) { this._grid.destroy(); this._grid = null; this._revealedKey = ''; }
    if (host && !this._grid) {
      this._grid = new TileGridView(host, STRIP_GRID, this._stripAdapter());
      this._grid.scroller.addEventListener('scroll', () => { this._stripEdges(); this._retipSoon(); }, { passive: true });
    }
    if (this._grid) this._grid.settings.perPage = this.recentPerPage > 0 ? this.recentPerPage : 0;
    this._grid?.layout();
    const tabs = this.stripPans ? null : this.renderRoot?.querySelector('.tabs');
    if (tabs) this._taps.attach(tabs);
    else if (this._taps._root) this._taps.detach();
  }

  _stripAdapter() {
    const path = (ev) => ev.composedPath?.() || [];
    const has = (ev, ...cls) => path(ev).some((n) => cls.some((c) => n?.classList?.contains(c)));
    return {
      items: () => [
        ...this.recent.map((w, i) => ({ id: this._key(w), w, i })),
        ...(this.recent.length ? [{ id: STRIP_MORE, more: true }] : []),
      ],
      render: (item, cell) => litRender(item.more ? this._stripMore() : this._recentTab(item.w, item.i), cell, { host: this }),
      preview: {
        // A hold, or the held finger sliding onto a tab: that tab's hover (armed).
        enter: (id, how = {}) => {
          const w = this._entry(id);
          if (!w || how.mouse) return;
          this._tapAt = performance.now();
          this._tapHover(this._tabEl(id), w, { scrub: !!how.scrub && !how.start });
        },
        // Off the tabs the held finger keeps the last one (as the list scrubs do).
        leave: () => {},
        cancel: () => this._tapCancel(),
      },
      select: (id) => (id === STRIP_MORE ? this._stripMenu(this._grid?.cell(id)?.querySelector('.strip-more')) : this._stripSelect(id)),
      keep: () => { this._tapAt = performance.now(); },
      disarm: () => this._tapCancel(),
      // The grip drags (touch-drag.js); the armed tab's × and the "⋯" take their taps.
      ignorePress: (ev) => has(ev, 'ttg-grip'),
      controlPress: (ev) => has(ev, 'tap-close', 'strip-more'),
      keysOn: () => this._stripKeysOn(),
      escape: () => { if (!this._grid?.cursor) return false; this._grid.setCursor(''); return true; },
      box: () => this._stripInset(),
    };
  }

  // Keys on the window go to the panned strip only while nothing else has them: no
  // field or view focused, no overlay, no list in the panel region or full screen.
  _stripKeysOn() {
    if (!this.stripPans) return false;
    const a = document.activeElement;
    if (a && a !== document.body && a !== document.documentElement) return false;
    const m = this.manager;
    if (m?.expose?.open || m?.lastUsedPanel?.active || m?.splitChooser?.open || m?.shortcuts?.open) return false;
    const sb = m?.sidebar;
    return !(sb && !sb.collapsed && (sb.region || sb.full));
  }

  // The track under the host's side strip (_applyStrip): the part of the strip that
  // runs on under it is hidden, so the pages are the width before it.
  _stripInset() {
    const keep = parseFloat(this.style.getPropertyValue('--ttg-cover-x')) || 0;
    if (keep && this.hasAttribute('cover-left')) return { lead: keep + 8 };
    if (keep && this.hasAttribute('cover-right')) return { trail: keep + 8 };
    const x = parseFloat(this.style.getPropertyValue('--ttg-strip-x')) || 0;
    if (!x) return {};
    if (this.hasAttribute('strip-left')) return { lead: x + 8 };
    if (this.hasAttribute('strip-right')) return { trail: x + 8 };
    return {};
  }

  // Preview `w` now and hint it, and hold both.
  _tapHover(el, w, { scrub = false } = {}) {
    const key = this._key(w);
    this._tapKey = key;
    this._hoverKey = key;
    this.manager?.previewItem?.(w, { source: SOURCE.RECENTS, immediate: true });
    if (el) this._tip.show(el, this._tabTip(w, { touch: true }));
    this.requestUpdate();
    // The armed tab grows a grip and a × (drawn on this render, inside its cell): the
    // hint goes back beside the tab as drawn.
    this.updateComplete.then(() => {
      if (this._tapKey !== key || scrub) return;
      const at = this._tabEl(key);
      if (at?.isConnected) this._tip.show(at, this._tabTip(w, { touch: true }));
    });
  }

  // The armed tab's ×: end the preview (back to the window you were on), then take the
  // tab out of Recent — a slot frees and the next window in line takes it.
  _tapClose(w) {
    this._tapCancel();
    this.manager?.removeRecent(w);
  }

  // The second tap: switch to the previewed tab's window (the preview is what lands).
  _tapCommit(w) {
    this._tapEnd();
    this._tipLeave();
    this.manager?.pickRecentWindow(w);
  }

  // Back to the window you were on.
  _tapCancel() {
    if (!this._tapKey) return;
    this._tapEnd();
    this._tipLeave();
    this.manager?.endItemPreview?.();
  }

  // Forget the tap's hold (the preview itself is the caller's to keep or end).
  _tapEnd() {
    if (this._tapKey) this.requestUpdate();
    this._tapKey = '';
    this._hoverKey = '';
    clearTimeout(this._retipTimer);
    // The binding that armed it forgets it too (no call back here).
    this._grid?.disarm();
    this._taps?.forget();
  }

  // After a render: a held tap whose tab is gone, or whose preview something else
  // ended (a switch, a layout change, the window closing), lets go too.
  _checkTapHover() {
    if (!this._tapKey || this._gripDragging) return;
    const w = this.recent.find((x) => this._key(x) === this._tapKey);
    if (w && holdStands(w, this.manager?.previewingItem?.(w))) return;
    this._tapEnd();
    this._tipLeave();
  }

  // A finger landing closes every hint (tooltip.js), panning the strip included; once
  // the strip has come to rest, put the held tab's hint back beside it — or leave it
  // down while that tab is panned out of sight.
  _retipSoon() {
    if (!this._tapKey) return;
    clearTimeout(this._retipTimer);
    this._retipTimer = setTimeout(() => {
      if (!this._tapKey || this._grid?.pressing) return;
      this._placeArmedTab();
      const tabs = this.renderRoot?.querySelector('.tabs');
      const i = this.recent.findIndex((x) => this._key(x) === this._tapKey);
      const el = i >= 0 ? tabs?.querySelectorAll('.rtab:not(.spare)')[i] : null;
      if (!el) return;
      const box = tabs.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      if (r.right <= box.left || r.left >= box.right) { this._tipLeave(); return; }
      this._tip.show(el, this._tabTip(this.recent[i], { touch: true }));
    }, 160);
  }

  // What a tapped tab's hint says: the same name line, then the touch verbs.
  _tapTip(w) {
    const isWindow = kindOf(w) === KIND.WINDOW;
    const full = isWindow ? windowTitle(w.session, w.index, w.name) : itemTitle(w);
    const noun = isWindow ? 'window' : kindTraits(kindOf(w)).noun;
    const drag = this.stripReorders ? 'drag the dots to move it' : 'drag the dots onto a view to show it there';
    const what = w.active
      ? `The ${noun} you are on.\n\nTap anywhere else to dismiss · × takes it out of Recent · ${drag}`
      : w.elsewhere
        ? `On screen in another view — tap to bring it into the focused view (the two views trade windows), tap anywhere else to dismiss · × takes it out of Recent · ${drag}`
        : `Preview — tap to switch, tap anywhere else to dismiss · × takes it out of Recent · ${drag}`;
    return `${full}\n\n${what}` + (isWindow && w.alert ? '\n' + alertTip(w.alert) : '');
  }

  // ---- recents drag-reorder ----------------------------------------------------
  // The strip's order is deliberately stable (re-accessing a window never moves its
  // tab), which is what makes it a place you can build muscle memory — so it should
  // be arrangeable by hand. Horizontal INSERTION-GAP semantics, mirroring the
  // sidebar's vertical window reorder: a line shows the gap the tab will land in,
  // and the drop moves it there.

  // A stable identity for a tab. Not the window id alone: a window linked into two
  // sessions earns a tab per session, and they must be independently draggable.
  _key(w) { return `${w.session} ${w.id}`; }

  _onTabDragStart(e, w) {
    this.dragKey = this._key(w);
    this._tipLeave();
    this.manager?.endItemPreview?.();  // a drag is a rearrangement, not a browse
    // We just told the controller "nothing is hovered", so say so here too — else the
    // post-drop sync would compare against a tab it thinks is still previewing and
    // leave the dropped tab, now under the pointer, without one.
    this._hoverKey = '';
    // A tab can be dropped on a view to put it there, so every region is told to
    // show itself as a target for the length of the drag.
    this.manager?.noteRecentDrag?.(true);
    try {
      e.dataTransfer.effectAllowed = 'move';
      // A PRIVATE type, not text/plain: the regions have to decide in `dragover`
      // whether they accept this, and `types` is all that is readable that early —
      // see RECENT_DRAG_TYPE. It doubles as the strip's own drop payload, so both
      // drops read the same thing.
      e.dataTransfer.setData(RECENT_DRAG_TYPE, recentDragPayload(w));
    } catch (_) {}
  }

  _onTabDragEnd() {
    this.dragKey = '';
    this.dropIndex = -1;
    this._grid?.dragEnd();
    this.manager?.noteRecentDrag?.(false);
  }

  // Over the strip: the insertion gap is the first tab whose horizontal midpoint is
  // right of the pointer; past them all means "move to the end".
  _onStripDragOver(e) {
    // Not a drop target unless the strip is arranged by drag (the last-used order is not).
    if (!this.dragKey || !this.stripReorders) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
    // Held at either end of the panned strip: one page per entry (tile-grid-view.js).
    this._grid?.dragEdge(e.clientX, e.clientY);
    const idx = this._dropIndexAt(e.clientX);
    if (idx !== this.dropIndex) this.dropIndex = idx;
  }

  // Only clear the line when the pointer truly leaves the strip — dragleave also
  // fires when crossing between child tabs, where relatedTarget is still inside.
  _onStripDragLeave(e) {
    if (!e.currentTarget.contains(e.relatedTarget)) { this.dropIndex = -1; this._grid?.dragEnd(); }
  }

  _onStripDrop(e) {
    e.preventDefault();
    // Prefer live drag state; fall back to the dataTransfer payload so a stray
    // re-render that cleared dragKey can never eat the drop.
    if (!this.stripReorders) { this._onTabDragEnd(); return; }
    const key = this.dragKey || this._dtKey(e);
    const gap = this.dropIndex >= 0 ? this.dropIndex : this._dropIndexAt(e.clientX);
    this._onTabDragEnd();
    if (!key) return;
    const entry = this.recent.find((w) => this._key(w) === key);
    if (entry) this.manager?.reorderRecent(entry, gap);
  }

  _dropIndexAt(x) {
    const tabs = [...(this.renderRoot?.querySelectorAll('.rtab') || [])];
    for (let i = 0; i < tabs.length; i++) {
      const r = tabs[i].getBoundingClientRect();
      if (x < r.left + r.width / 2) return i;
    }
    return tabs.length;
  }

  // The dragged tab's identity recovered from the drop payload — the fallback for a
  // stray re-render that cleared dragKey. Matched back against the strip rather than
  // trusted as a key, so a payload from anywhere else can't name a tab.
  _dtKey(e) {
    let raw = '';
    try { raw = e.dataTransfer.getData(RECENT_DRAG_TYPE) || ''; } catch (_) { return ''; }
    const drag = parseRecentDrag(raw);
    if (!drag) return '';
    const entry = this.recent.find((w) => w.id === drag.id && (w.session || '') === drag.session);
    return entry ? this._key(entry) : '';
  }

  // ---- recents label-shape menu ------------------------------------------------
  // Hung off the "Recent" label itself rather than adding another toolbar button:
  // it's a rarely-touched display preference, and the label is exactly the thing it
  // is about.
  // The split button's menu. With one view there is one question — which way to split
  // it. Once the screen is split there are two: divide the FOCUSED view, or add a view
  // across the WHOLE screen (full height on the right, full width along the bottom) —
  // without the second, a left | right split could only ever be subdivided further,
  // never given a strip that runs the full width under both halves.
  // Show or fold away the tools. Folding closes any menu a tool had open — its
  // button is about to go.
  _toggleTools() {
    this.toolsOpen = !this.toolsOpen;
    if (!this.toolsOpen) {
      if (this.findFocused()) this.manager?.closeFind();
      this.findOpen = false;
      this.findMenuOpen = false;
      this.splitMenuOpen = false;
      this.pinnedBarMenuOpen = false;
      this.mouseMenuOpen = false;
      this.labelMenuOpen = false;
      if (this.saveOpen) { this.saveOpen = false; this.saveStatus = null; }
    }
  }

  // "Pinned bar position" in the tray, on a touch screen while the docked bar shows
  // (the bar's own dock buttons stand down there): tools.pinnedBar's choices, the
  // current edge ticked, through the registry as a host's menu runs them.
  _pinnedBarTool() {
    if (!this.pinnedBarEdge) return '';
    let touch = false;
    try { touch = !!globalThis.matchMedia?.('(hover: none), (pointer: coarse)')?.matches; } catch { touch = false; }
    if (!touch) return '';
    return html`<span class="split-wrap pinbar-wrap">
          <button
            class="tbtn ${this.pinnedBarMenuOpen ? 'on' : ''}"
            data-tool="tools.pinnedBar"
            aria-label="Pinned bar position"
            aria-haspopup="menu"
            @click=${() => {
              this._tipLeave();
              if (!this.pinnedBarMenuOpen) this.closeToolForms('pinbar');
              this.pinnedBarMenuOpen = !this.pinnedBarMenuOpen;
            }}
          >▤<span class="caret">▾</span></button>
          ${this.pinnedBarMenuOpen && !this._formSheets ? this._pinnedBarMenu() : ''}
        </span>`;
  }

  // On a touch screen (always, for this tool) the choices are a form of their own
  // (tool-form.js, _syncFormSheet 'pinbar'); the dropdown is the pointer's form.
  _pinnedBarMenu() {
    return html`
      <div class="label-backdrop" @click=${() => { this.pinnedBarMenuOpen = false; }}></div>
      <div class="label-menu split-menu pinbar-menu" role="menu" @click=${(e) => e.stopPropagation()}>
        <div class="mtitle">Pinned bar position</div>
        ${this._pinnedBarBody()}
      </div>
    `;
  }

  _pinnedBarBody() {
    const opts = settings.entry('tools.pinnedBar')?.options || [];
    const pick = (v) => { this.pinnedBarMenuOpen = false; settings.run('tools.pinnedBar', v); };
    return html`
        ${opts.map((o) => html`
          <button class="mitem" role=${o.value === 'reset' ? 'menuitem' : 'menuitemradio'}
            aria-checked=${o.on ? 'true' : 'false'}
            data-value=${o.value} @click=${() => pick(o.value)}>
            <span class="mark">${o.on ? '✓' : ''}</span> ${o.label}
          </button>
        `)}
    `;
  }

  _splitMenu() {
    return html`
      <div class="label-backdrop" @click=${() => { this.splitMenuOpen = false; }}></div>
      <div class="label-menu split-menu" @click=${(e) => e.stopPropagation()}>${this._splitBody()}</div>
    `;
  }

  // The split chooser's choices: in the tray's dropdown, or alone (_formBody).
  _splitBody() {
    // Through the registry's tools.split (settings/tools.js), as a host's menu runs it.
    const pick = (dir, span = false) => { settings.run('tools.split', `${dir}${span ? 'Span' : ''}`); };
    const split = (this.manager?.units?.length || 0) > 1;
    return html`
        <div class="mtitle">${split ? 'Split the focused view' : 'Split the view'}</div>
        <button class="mitem" @click=${() => pick('row')}>
          <span class="mark">◫</span> Left | right ${keyHints() ? html`<span class="mkey">${chord('%')} · ${chord('⏎')}</span>` : ''}
        </button>
        <button class="mitem" @click=${() => pick('col')}>
          <span class="mark">⊟</span> Top / bottom ${keyHints() ? html`<span class="mkey">${chord('"')}</span>` : ''}
        </button>
        ${split ? html`
          <div class="mtitle">Add a view across the whole screen</div>
          <button class="mitem span" @click=${() => pick('row', true)}>
            <span class="mark">▐</span> Full height, on the right
          </button>
          <button class="mitem span" @click=${() => pick('col', true)}>
            <span class="mark">▄</span> Full width, along the bottom
          </button>
        ` : ''}
    `;
  }

  // A native host draws this settings group itself (host bridge hostSettings):
  // 'toolbar' — the recents options' rows; 'tools' — the ⋯ button (its menu runs the
  // tools; command('toggleTools') still puts the tray out); 'terminal' — the "Mouse
  // capture & text" tool, which holds nothing but the terminal's settings; 'tmux' —
  // the status menu's three tmux rows; 'terminal' — the mouse & text menu, and the scrollback
  // form's "New windows" rows.
  _hostsGroup(id) {
    return Array.isArray(this.hostSettings) && this.hostSettings.includes(id);
  }

  _labelMenu() {
    const sample = this.recent[0] || { session: 'services', name: 'ssh web-01', index: 3 };
    const shape = (showSession, trimName) => windowLabel(sample, { showSession, trimName });
    return html`
      <div class="label-backdrop" @click=${() => { this.labelMenuOpen = false; }}></div>
      <div class="label-menu" @click=${(e) => e.stopPropagation()}>
        <div class="mtitle">Recent tabs</div>
        ${this._hostsGroup('toolbar') || !this.stripPans ? '' : html`<div class="msize">
          <span class="mlabel">Tabs per page</span>
          <button
            class="mstep"
            aria-label="Show fewer tabs per page"
            ?disabled=${this.recentPerPage <= PER_PAGE_MIN}
            @click=${() => this._setRecentsPerPage(this.recentPerPage - 1)}
          >−</button>
          <span class="mnum">${this.recentPerPage}</span>
          <button
            class="mstep"
            aria-label="Show more tabs per page"
            ?disabled=${this.recentPerPage >= PER_PAGE_MAX}
            @click=${() => this._setRecentsPerPage(this.recentPerPage + 1)}
          >+</button>
        </div>`}
        ${this._hostsGroup('toolbar') ? '' : html`<div class="msize">
          <span class="mlabel">Tabs kept</span>
          <button
            class="mstep"
            aria-label="Keep fewer recent tabs"
            ?disabled=${this.recentMax <= (this.stripPans ? this.recentPerPage : RECENTS_MIN)}
            @click=${() => this._setRecentsMax(this.recentMax - 1)}
          >−</button>
          <span class="mnum">${this.recentMax}</span>
          <button
            class="mstep"
            aria-label="Keep more recent tabs"
            ?disabled=${this.recentMax >= RECENTS_MAX}
            @click=${() => this._setRecentsMax(this.recentMax + 1)}
          >+</button>
        </div>`}
        <div class="mprev">
          ${this.recentMax === 1
            ? 'one tab; every other window waits in line behind it'
            : `${this.recentMax} tabs, then the least recently used one waits in line`}${
              this.recentQueued
                ? ` — ${this.recentQueued} waiting; +1 brings the next one back`
                : ''}
        </div>
        ${this._widthBound() ? html`
          <div class="mprev">
            only ${this.recent.length} fit in this window right now, so raising the number
            here changes nothing until it is wider — the rest are waiting, not closed
          </div>
        ` : ''}
        <button
          class="mitem danger"
          ?disabled=${!this.recentTotal}
          @click=${(e) => { this.labelMenuOpen = false; this._clearRecentsFrom(e.currentTarget); }}
        ><span class="mark"></span>Clear the strip${this.recentTotal ? ` (${this.recentTotal})` : ''}…</button>
        ${this._hostsGroup('toolbar') ? '' : html`<div class="mtitle">Labels — tabs and pinned tiles</div>
        <button class="mitem" @click=${() => this._setLabelPref('showSession', !this.showSession)}>
          <span class="mark">${this.showSession ? '✓' : ''}</span>Show session
        </button>
        <button class="mitem" @click=${() => this._setLabelPref('trimName', !this.trimName)}>
          <span class="mark">${this.trimName ? '✓' : ''}</span>Trim name to after first space
        </button>
        <div class="mprev">now: ${shape(this.showSession, this.trimName)}</div>`}
      </div>
    `;
  }

  // ---- clearing the strip --------------------------------------------------------
  //
  // Two ways in, on purpose, and they run the same code.
  //
  // The ✕ beside the label is the one the gesture deserves — clearing follows a run of
  // × clicks that didn't do what the user wanted, and it should not be three clicks
  // deeper than the thing it rescues. It is revealed on hover so it isn't a permanent
  // destructive control sitting among the ordinary ones.
  //
  // But hover is not a gesture a touch device has, and hidden-until-hovered is not a
  // thing you can find by looking. So the menu — where every other strip-wide decision
  // already lives, and which is reachable by tap and by keyboard — carries it too, in
  // words, with the count spelled out.

  // Both hang off the "Recent ▾" label, which is now rendered UNCONDITIONALLY — it used
  // to appear only once the strip held something. That gate was harmless while the only
  // way to an empty strip was a fresh boot, where the first focus admits a window inside
  // the first poll. It stops being harmless the moment the strip can be emptied on
  // purpose: the label is the only door to the tab-count control AND to the clear
  // itself, so a clear that takes its own way back off screen is a trapdoor. The cost
  // is one quiet word on a toolbar that is never empty in practice.

  // The reveal-on-hover ✕. Rendered even with nothing to clear (disabled, and the CSS
  // keeps it invisible either way) so the space it reserves never changes: it sits
  // inside the width the strip fits its tabs into, and a control that came and went
  // with the count would re-fit the strip underneath it.
  _clearButton() {
    const n = this.recentTotal;
    const hidden = Math.max(0, n - this.recent.length);
    return html`
      <button
        class="label-clear"
        ?disabled=${!n}
        aria-label="Clear the recents strip"
        @mouseenter=${(e) => this._tipEnter(e, `Clear the recents strip — all ${n} remembered ${n === 1 ? 'window' : 'windows'}`
          + (hidden ? `, including the ${hidden} with no tab right now (waiting behind the last tab, or pinned)` : '')
          + `.\n\nThis is the one that empties it: × on a tab frees a slot, and the next window in line immediately takes it.`
          + `\n\nNothing is closed or killed — the windows keep running and the split regions keep their views.`)}
        @mouseleave=${() => this._tipLeave()}
        @click=${(e) => { this._tipLeave(); this._clearRecentsFrom(e.currentTarget); }}
      >✕</button>
    `;
  }

  // Ask before emptying it. Destructive and not undoable (the strip's hand-arranged
  // order is real work), so it goes through the shared confirm popup — anchored at
  // whichever control asked, like every other question in the app.
  //
  // The message leads with the number the user cannot see, because that number IS the
  // confusion this affordance answers: a strip that "won't empty" is a strip with a
  // queue behind it, and saying so here is the only place the queue is ever named at
  // the moment it matters.
  // The strip's own ✕ and ⋯ menus ask here (no longer a tools-menu entry). Asked with
  // no anchor, alone on screen: a form of its own; else at the control that asked.
  _clearRecentsFrom(anchor) {
    if (!this.recentTotal) return false;
    if (!anchor && this.formsAlone) { this.closeToolForms?.('clear'); this.askClearRecentsAlone(); return true; }
    this._askClearRecents(anchor || this.renderRoot?.querySelector?.('.label-clear') || this);
    return true;
  }

  _askClearRecents(anchor) {
    const n = this.recentTotal;
    if (!n || !anchor) return;
    const hidden = Math.max(0, n - this.recent.length);
    this._confirm.ask(anchor, {
      message: `Clear the recents strip?\n\n${n} remembered ${n === 1 ? 'window' : 'windows'}`
        + (hidden
          ? ` — ${this.recent.length} with a tab, ${hidden} with none yet (waiting behind the last tab, or pinned).`
          : '.')
        + `\n\nThe windows keep running; only the strip forgets them.`,
      yes: 'Clear',
      onConfirm: () => this.manager?.clearRecents(),
    });
  }

  // The overflow arrow at the end of the strip: N windows need you and none of them
  // has a tab here. Clicking it opens the window list and points the browse at the
  // most recent one — see SplitManager.revealOverflowAlert.
  // Is the browser window, rather than the user's own cap, what is holding tabs back?
  // The strip is drawing fewer tabs than the cap allows AND there are windows queued
  // for a slot: the only thing that can mean is that they don't fit. Worth saying out
  // loud in the menu, because the number in there stops responding when it's true.
  _widthBound() {
    return this.recentQueued > 0 && this.recent.length < this.recentMax;
  }

  // Click-to-cycle the duration badge between its available readings (see
  // stoplight.js workBadgeModes()/nextBadgeMode()). The caller already checked
  // there's something to cycle TO before wiring this up.
  _cycleBadgeMode(w) {
    // No override yet means the badge is showing workBadge()'s own auto preference,
    // which is exactly workBadgeModes()[0] by construction — treat that as "current"
    // so the first click moves to the OTHER mode, not a no-op wrap back to itself.
    const modes = workBadgeModes(w.workingSince, w.activity);
    const current = this._badgeMode.get(w.id) || modes[0];
    this._badgeMode.set(w.id, nextBadgeMode(current, w.workingSince, w.activity));
    this.requestUpdate();
  }

  // One recents tab. Also renders the width probe (`spare`), and that is the reason
  // this is a function rather than inline markup: the probe has to be the SAME BOX as
  // a real tab or it measures a lie, and two copies of this template would drift apart
  // the first time a tab grew a badge. The handlers come along for the ride — a spare
  // is `visibility: hidden; pointer-events: none`, so none of them can fire.
  _recentTab(w, i, spare = false) {
    const key = this._key(w);
    const isWindow = kindOf(w) === KIND.WINDOW;
    const full = isWindow ? windowTitle(w.session, w.index, w.name) : itemTitle(w);
    const tip = this._tabTip(w);
    const last = !spare && i === this.recent.length - 1;
    // An explicit override (from clicking the badge) wins; otherwise fall back to
    // the default/auto reading split-manager already computed into w.badge — kept
    // as the fallback rather than always recomputing here so the width-fitting
    // probe (which renders the NEXT tab via this same function) measures exactly
    // what a real, never-yet-clicked tab would show.
    const badgeMode = this._badgeMode.get(w.id);
    const badge = badgeMode ? workBadge(w.workingSince, w.activity, undefined, badgeMode) : w.badge;
    const cyclable = workBadgeModes(w.workingSince, w.activity).length > 1;
    return html`
          <span
            class="rtab ${spare ? 'spare' : ''} ${!spare && this._tapKey === key ? 'armed' : ''} ${!spare && this.dragKey === key ? 'dragging' : ''} ${!spare && this.dragKey && this.dropIndex === i ? 'drop-before' : ''} ${!spare && this.dragKey && last && this.dropIndex === this.recent.length ? 'drop-end' : ''}"
            aria-hidden=${spare ? 'true' : 'false'}
            draggable=${spare ? 'false' : 'true'}
            @dragstart=${(e) => this._onTabDragStart(e, w)}
            @dragend=${() => this._onTabDragEnd()}
            @mouseenter=${(e) => { if (pointerOrigin.hoverAllowed(e)) this._tabEnter(e.currentTarget, w); }}
            @mouseleave=${() => { if (!this._tapKey) this._tabLeave(); }}
          >${!spare && this._tapKey === key ? html`<span
            class="ttg-grip"
            role="button"
            aria-label=${this.stripReorders ? 'Drag to move this tab, or onto a view to show it there' : 'Drag onto a view to show it there'}
          ></span>` : ''}${isWindow ? html`<span
            class="work stoplight ${workClass(w.working)}"
            role="img"
            aria-label=${workLabel(w.working)}
            @mouseenter=${(e) => { e.stopPropagation(); this._tipEnter(e, workTip(w.working, w.workingSince, w.activity)); }}
            @mouseleave=${(e) => { e.stopPropagation(); this._tipEnter({ currentTarget: e.currentTarget.closest('.rtab') }, tip); }}
          ></span>` : ''}${badge ? html`<span
            class="work-age ${cyclable ? 'cyclable' : ''}"
            aria-label=${badge}
            @click=${(e) => { e.stopPropagation(); if (cyclable) this._cycleBadgeMode(w); }}
            @mouseenter=${(e) => { e.stopPropagation(); this._tipEnter(e, workBadgeTip(w.workingSince, w.activity, undefined, badgeMode)); }}
            @mouseleave=${(e) => { e.stopPropagation(); this._tipEnter({ currentTarget: e.currentTarget.closest('.rtab') }, tip); }}
          >${badge}</span>` : ''}<button
            class="tab ${isWindow ? '' : `item ${kindOf(w)}`} ${w.active ? 'active' : ''} ${w.elsewhere ? 'elsewhere' : ''} ${this._previewClass(w)} ${alertClass(w.alert)}"
            aria-label=${full}
            @click=${() => { if (this._tapSpent()) return; this._tipLeave(); this.manager?.pickRecentWindow(w); }}
          ><span class="sess">${w.index}</span><span class="wname">${this._tabLabel(w)}</span><span
              class="close"
              aria-label=${isWindow ? 'Remove from Recent (does not close the window)' : 'Remove from Recent (it stays in the sidebar)'}
              @mouseenter=${(e) => { e.stopPropagation(); this._tipEnter(e, isWindow ? closeTabTip(w.active) : `Remove from Recent — the ${kindTraits(kindOf(w)).noun} stays in the sidebar (${chord('G')}).`); }}
              @mouseleave=${(e) => { e.stopPropagation(); this._tipEnter({ currentTarget: e.currentTarget.closest('.tab') }, tip); }}
              @click=${(e) => { e.stopPropagation(); this._tipLeave(); this.manager?.removeRecent(w); }}
            >×</span></button>${!spare && this._tapKey === key ? html`<span
            class="tap-close"
            role="button"
            aria-label=${isWindow ? 'Remove from Recent (does not close the window)' : 'Remove from Recent (it stays in the sidebar)'}
            @click=${(e) => { e.stopPropagation(); e.preventDefault(); this._tapClose(w); }}
          ><span>×</span></span>` : ''}</span>
    `;
  }

  // The strip's touch menu (the "⋯" after the tabs; item-actions.js): the strip's
  // Clear, which asks first as it does from the Recent ▾ menu. One tab comes out by
  // the × its hold shows on it, so the menu no longer lists the tabs.
  // Where the "⋯" sits: after the last tab INSIDE a panned strip (it scrolls with the
  // tabs, so on the narrowest phone it costs no tab its place on screen: a pan to the
  // end, where the fade points, shows it), after the strip in a fitted one (which
  // measures only its tabs).
  _stripMore() {
    if (!this.recent.length) return '';
    return html`<button
      class="ttg-more strip-more"
      type="button"
      aria-label="Recent tabs: clear the strip"
      aria-haspopup="menu"
      @click=${(e) => this._stripMenu(e.currentTarget)}
    >⋯</button>`;
  }

  _stripMenu(anchor) {
    // An armed tab lets go: the "⋯" ends its hover and still opens.
    this._tapCancel();
    this._tipLeave();
    // A single tab comes out of Recent by its own × (tap the tab: its × shows on it);
    // what has no other home on a touch screen is clearing the whole strip.
    this._itemMenu.show(anchor, {
      title: 'Recent tabs',
      actions: [
        { key: 'clear', label: 'Clear the recents strip…', note: 'nothing is closed — the windows keep running', danger: true,
          run: (a) => this._clearRecentsFrom(a) },
      ],
    });
  }

  // ---- fitting the strip to the toolbar ----------------------------------------
  //
  // The tabs used to overflow into a horizontal scrollbar. A switcher you have to
  // scroll to see isn't glance-able, and the scrolled-away tabs were invisible to the
  // alert machinery as well — they HAD tabs, so the overflow arrow didn't speak for
  // them, and a window flashing for attention could sit off the left edge unseen.
  //
  // So the strip is measured against the space it has and the surplus is queued (see
  // recents-strip.js "the width cap"). The manager owns the resulting cap; this is the
  // measurement it can't make, reported after every render and on every resize.
  //
  // Three widths go into the answer, most trustworthy first:
  //   • the drawn tabs — measured;
  //   • the next window in line — measured too, via the invisible spare, which is what
  //     makes GROWING exact rather than a guess that oscillates;
  //   • the slots beyond that — assumed to look like the widest tab on screen. Only
  //     this last one is an estimate, and it only decides how much room the strip
  //     claims to have SPARE, which is what a newly-visited window is placed against.
  _fitStrip() {
    const tabs = this.renderRoot?.querySelector('.tabs');
    if (!tabs || !this.manager) return;
    // A panned strip draws the whole cap and is never fitted (stripCap): only its edge
    // fade and the active tab's place on screen follow the width.
    if (this.stripPans) { this._revealActive(); this._stripEdges(); return; }
    // Not while the MOUSE is on the strip. A hovered tab reveals its × and so grows
    // by ~18px, and re-fitting against that would drop the last tab the moment you
    // reached for one — then put it back when you left. The measurement resumes on the
    // way out; nothing else in here changes while a mouse sits still.
    // Only where hovering is a mouse's: a touch screen's :hover sticks to the last
    // element tapped, and the strip it stuck to never re-fitted until a tap elsewhere.
    if (this._canHover() && tabs.matches(':hover')) return;
    const gap = this._stripGap(tabs);
    const widths = [];
    let spare = 0;
    for (const el of tabs.querySelectorAll('.rtab')) {
      const w = el.getBoundingClientRect().width;
      if (el.classList.contains('spare')) spare = w;
      else widths.push(w);
    }
    // Nothing drawn yet: no measurement to report. Say nothing rather than "1 fits" —
    // the strip is empty because there are no recents, not because it is out of room.
    if (!widths.length) return;
    const widest = Math.max(...widths, spare);
    const candidates = [...widths];
    if (spare) candidates.push(spare);
    while (candidates.length < RECENTS_MAX) candidates.push(widest);
    this.manager.setRecentsFit(fitTabCount(candidates, tabs.clientWidth, gap));
  }

  // The shared rule (pointer-origin.js): the last pointer was a mouse/trackpad/pen,
  // not a finger — so an iPad with a trackpad still counts the mouse's hover, and a
  // tap's sticky :hover never does.
  _canHover() {
    return pointerOrigin.hoverAllowed();
  }

  // The edge fade of a panned strip: which ends have tabs past them.
  _stripEdges() {
    const tabs = this.stripPans ? this._grid?.scroller : null;
    if (!tabs) return;
    const e = stripEdges(tabs);
    tabs.classList.toggle('fade-start', e.start);
    tabs.classList.toggle('fade-end', e.end);
  }

  // Keep the active tab on screen in a panned strip — after a switch, and when the
  // strip is first drawn — without undoing a pan the user made since: only when the
  // active tab changed (or the strip changed width) does the strip turn to its page.
  _revealActive() {
    const fi = this.feedWindow ? this.recent.findIndex((w) => w.id === this.feedWindow) : -1;
    const i = fi >= 0 ? fi : this.recent.findIndex((w) => w.active);
    const g = this._grid;
    const key = i >= 0 && g ? `${this._key(this.recent[i])}|${g.host.clientWidth}` : '';
    if (!key || key === this._revealedKey) return;
    this._revealedKey = key;
    g.reveal(this._key(this.recent[i]), false);
  }

  // The flex gap between tabs, read from the stylesheet rather than repeated here so
  // the arithmetic can't disagree with the layout. Cached: _fitStrip runs on every
  // toolbar update (twice a second, with the layout push) and the gap never changes.
  _stripGap(tabs) {
    if (this._gapPx == null) {
      const raw = parseFloat(getComputedStyle(tabs).columnGap);
      this._gapPx = Number.isFinite(raw) ? raw : 6;
    }
    return this._gapPx;
  }

  // A window resize changes the strip's width without changing a single property, so
  // updated() alone would leave the fit stale until the next layout push happened to
  // re-render. Observing the box itself also catches the toolbar's OWN reflows — a
  // long notice, the read-only badge, the overflow arrow appearing — which take room
  // from the tabs just as surely as dragging the window narrower does.
  //
  // Idempotent and driven from updated() rather than firstUpdated() so a detach/attach
  // (or a first render with no strip to observe yet) re-arms it instead of silently
  // leaving the strip unfitted for the rest of the session.
  // The track under the host's side strip: where the row sits against the strip, from the
  // host's profile and the row's own box. Only the recents-only toolbar (the native host's)
  // takes it, since the rest of a full toolbar's controls sit at the row's end. Sets the
  // strip-left/strip-right attributes and --ttg-strip-x only when they change, so the track's
  // own resize (it grows by the extension) does not come back here as a new answer.
  _applyStrip() {
    this._applyCover();
    const p = this.hostProfile;
    let t = null;
    if (p?.barStrip && p.toolbar === 'recents') {
      const r = this.getBoundingClientRect();
      const vw = globalThis.innerWidth || document.documentElement?.clientWidth || 0;
      t = stripTrack({
        strip: p.barStrip, bar: { x: r.left, width: r.width }, viewportWidth: vw,
        blocked: p.blocked, row: { y: r.top, height: r.height },
      });
    }
    const side = t?.side || '';
    const x = t ? `${t.extend}px` : '';
    if (this.hasAttribute('strip-left') !== (side === 'left')) this.toggleAttribute('strip-left', side === 'left');
    if (this.hasAttribute('strip-right') !== (side === 'right')) this.toggleAttribute('strip-right', side === 'right');
    if ((this.style.getPropertyValue('--ttg-strip-x') || '') !== x) {
      if (x) this.style.setProperty('--ttg-strip-x', x); else this.style.removeProperty('--ttg-strip-x');
    }
  }

  // The row's end under the host's status corner (profile cornerCover, recents-only):
  // cover-left/cover-right and --ttg-cover-x, set only when they change, and the panned
  // strip laid out again then (its box need not change for its kept end to).
  _applyCover() {
    const p = this.hostProfile;
    let t = null;
    if (p?.cornerCover && p.toolbar === 'recents') {
      const r = this.getBoundingClientRect();
      t = coverTrack({ cover: p.cornerCover, bar: { x: r.left, y: r.top, width: r.width, height: r.height } });
    }
    const side = t?.side || '';
    const x = t ? `${t.keep}px` : '';
    let changed = false;
    for (const s of ['left', 'right']) {
      if (this.hasAttribute(`cover-${s}`) !== (side === s)) { this.toggleAttribute(`cover-${s}`, side === s); changed = true; }
    }
    if ((this.style.getPropertyValue('--ttg-cover-x') || '') !== x) {
      if (x) this.style.setProperty('--ttg-cover-x', x); else this.style.removeProperty('--ttg-cover-x');
      changed = true;
    }
    if (changed) this._grid?.layout();
  }

  _observeStrip() {
    if (this._stripObserver || typeof ResizeObserver === 'undefined') return;
    const tabs = this.renderRoot?.querySelector('.tabs');
    if (!tabs) return;
    const refit = () => { this._applyStrip(); this._fitFind(); this._fitTools(); this._fitStrip(); };
    this._stripObserver = new ResizeObserver(refit);
    this._stripObserver.observe(tabs);
    // …and the window itself: a rotation or a native host's new layout (the web view
    // resized with no reload) must re-fit with no interaction, and on some engines the
    // observer reports a box that has not moved yet on the first frame of a rotation.
    // One more fit a frame later catches that settle.
    this._onWinResize = () => { refit(); requestAnimationFrame?.(refit); };
    globalThis.addEventListener?.('resize', this._onWinResize);
    globalThis.addEventListener?.('orientationchange', this._onWinResize);
    // The toolbar itself too: with the tools overflowing it the strip is already at
    // zero width, and stays there however the window is resized.
    this._stripObserver.observe(this);
  }

  // Does the row hold the whole find field? Asked afresh each time with the field put
  // back in the row, so the answer depends on the widths alone and not on where it was
  // before. It is held when its last button ends inside its box. Runs before _fitTools,
  // which then judges the row without a hung field. A host's toolbar and the tray lay
  // the field out themselves.
  _fitFind() {
    const find = this.renderRoot?.querySelector('.find');
    const inRow = !!find && !this.hostProfile && !this._toolsTray;
    if (this.hasAttribute?.('find-inline') !== inRow) this.toggleAttribute?.('find-inline', inRow);
    find?.classList.remove('hung');
    if (!inRow) return;
    const close = find.querySelector('[aria-label="Close find"]');
    if (!close || close.getBoundingClientRect().right <= find.getBoundingClientRect().right + 0.5) return;
    this.toggleAttribute('find-inline', false);
    find.classList.add('hung');
  }

  // Do the unfolded tools fit in the toolbar? Laid out in it, they cost about 520px
  // whatever the strip gives up, and on a phone (or any window narrower than ~770px)
  // that pushed fold, NORMAL and the toggles past the right edge, where nothing could
  // reach them — not even the fold button that would have put the tools away. So when
  // the toolbar overflows they go to a tray under it, and they come back once it is
  // as wide as the width they needed (remembered, so the two layouts can't alternate
  // at one width).
  _fitTools() {
    if (!this.toolsOpen) {
      if (this._toolsTray) this._toolsTray = false;
      return;
    }
    if (!this._toolsTray) {
      if (this.scrollWidth > this.clientWidth + 1) {
        this._trayBelow = this.scrollWidth;
        this._toolsTray = true;
      }
    } else if (this.clientWidth >= this._trayBelow) {
      this._toolsTray = false;   // the render this causes checks again
    }
  }

  // The save dropdown hangs right-aligned under its button. In the
  // tray on a narrow screen (a phone; a host's tools menu opens them with the tray)
  // the button can sit far enough from the right edge that the panel would run off
  // the LEFT edge: nudge it right just enough to stay on screen. Untouched when it
  // fits, which is every desktop width.
  _keepMenusOnScreen() {
    if (!this.saveOpen) return;
    for (const el of this.renderRoot?.querySelectorAll?.('.save-menu') || []) {
      el.style.right = '';
      const r = el.getBoundingClientRect();
      if (r.width && r.left < MENU_EDGE) el.style.right = `${-(MENU_EDGE - r.left)}px`;
    }
  }

  updated(changed) {
    // The host bridge's state watch (host-bridge.js); unset without a host.
    this.onHostUpdate?.(changed);
    this._syncStripGrid();
    this._placeArmedTab();
    this._observeStrip();
    this._fitFind();
    this._fitTools();
    this._fitStrip();
    this._keepMenusOnScreen();
    // A form shown alone follows the state this render drew (tool-form.js).
    this._syncFormSheet();
    // The field showing or hiding decides whether the find in progress is drawn.
    this.manager?.syncActiveFind?.();
    this._revealCurrentRow();
    // After the strip is drawn, not before: the answer to "which window is the
    // pointer on" is read off the tabs this render just produced.
    this._syncTabHover();
    this._checkTapHover();
    this._bindGrips();
  }

  // ---- the "⋯" tray: one item per SURFACES.tray id (settings/tools.js) -------------
  //
  // The tray has no list of its own: SURFACES.tray says which items it draws and in
  // what order, the tool definitions (TOOLS) say what each tool is, and this draws one
  // item. A tool with `hostControl` is left out while the host draws that button
  // itself (profile hostControls). test/tools-surfaces.test.mjs checks that every
  // `case` here is a declared id and that the tray draws nothing outside this method.
  _trayItem(id) {
    const def = toolDef(id);
    if (def?.hostControl && this._hostsControl(def.hostControl)) return '';
    switch (id) {
      case 'tools.shortcuts':
        // The shortcuts list and the strip's options lead the ⋯ tools: neither is
        // needed often, and folded away the recents strip has their room.
        return html`
        <button
          class="tbtn"
          aria-label="Keyboard shortcuts"
          @mouseenter=${(e) => this._tipEnter(e, `Keyboard shortcuts — every key, listed.\n\n${chord('?')} instead: the help overlay — notes and arrows on every part of the screen.\n\nShortcut: ${chord('K')}`)}
          @mouseleave=${() => this._tipLeave()}
          @click=${() => { this._tipLeave(); settings.run('tools.shortcuts'); }}
        >⌨</button>`;
      case 'tray.recent':
        return html`
        <span class="label-wrap">
          ${this._clearButton()}
          <button
            class="label"
            aria-label="Recent tab options"
            @mouseenter=${(e) => this._tipEnter(e, `Recent windows — the strip's options.\n\nHow many tabs to keep (now ${this.recentMax}), and their labels (show the session, trim the window name). Drag tabs to reorder them.`
              + (this.recentHeld
                ? `\n\n${this.recentHeld} recent ${this.recentHeld === 1 ? 'window is' : 'windows are'} pinned right now, so ${this.recentHeld === 1 ? 'its tab is' : 'their tabs are'} hidden — already on screen there. Unpin ${this.recentHeld === 1 ? 'it' : 'them'} or hide pinned windows and ${this.recentHeld === 1 ? 'it comes' : 'they come'} back.`
                : '')
              + (this.recentQueued
                ? `\n\n${this.recentQueued} more ${this.recentQueued === 1 ? 'window is' : 'windows are'} waiting behind the last tab. Close a tab (×) or keep more tabs and ${this.recentQueued === 1 ? 'it slides' : 'they slide'} back in.`
                : '')
              + '\n\nClick for the options (▾).')}
            @mouseleave=${() => this._tipLeave()}
            @click=${() => { this._tipLeave(); this.labelMenuOpen = !this.labelMenuOpen; }}
          >Recent ▾</button>
          ${this.labelMenuOpen ? this._labelMenu() : ''}
        </span>`;
      case 'tools.find':
        // Alone (a host's list) the field is a form of its own (_formBody).
        return this.formsAlone ? '' : this._findBar();
      case 'tray.findMarks':
        return this._pinChip();
      case 'tools.split':
        // Two views at most (a host's profile views 'two'): no view is made by hand.
        if (this.manager?.viewsCapped) return '';
        return html`
        <span class="split-wrap">
          <button
            data-tool="tools.split"
            class="tbtn ${this.splitMenuOpen ? 'on' : ''}"
            aria-label="Split view — split the focused view"
            @mouseenter=${(e) => this._tipEnter(e, SPLIT_TIP)}
            @mouseleave=${() => this._tipLeave()}
            @click=${() => { this._tipLeave(); this.splitMenuOpen = !this.splitMenuOpen; }}
          >⊞<span class="caret">▾</span></button>
          ${this.splitMenuOpen && !this._formSheets ? this._splitMenu() : ''}
        </span>`;
      case 'tools.expose':
        return html`<button
          class="tbtn icon"
          aria-label="Exposé — all windows"
          @mouseenter=${(e) => this._tipEnter(e, EXPOSE_TIP)}
          @mouseleave=${() => this._tipLeave()}
          @click=${() => { this._tipLeave(); settings.run('tools.expose'); }}
        >${exposeIcon()}</button>`;
      case 'tools.workQueue':
        return html`<button
          class="tbtn icon"
          aria-label="Work Queue — windows by what they are doing"
          @mouseenter=${(e) => this._tipEnter(e, WORK_QUEUE_TIP)}
          @mouseleave=${() => this._tipLeave()}
          @click=${() => { this._tipLeave(); settings.run('tools.workQueue'); }}
        >${workQueueIcon()}</button>`;
      case 'tools.reader':
        return html`
        <button
          class="tbtn"
          aria-label="Capture and View — read the focused pane's history in its place"
          @mouseenter=${(e) => this._tipEnter(e, READER_TIP)}
          @mouseleave=${() => this._tipLeave()}
          @click=${() => { this._tipLeave(); settings.run('tools.reader'); }}
        >≣</button>`;
      case 'tools.saveBuffer':
      case 'tools.transfer': {
        const xfer = id === 'tools.transfer';
        const mode = xfer ? 'transfer' : 'buffer';
        const mine = this.saveOpen && this.saveMode === mode;
        return html`
        <div class="save-wrap">
          <button
            data-tool=${id}
            class="tbtn ${mine ? 'on' : ''}"
            aria-label=${xfer ? 'Transfer files between the machines' : 'Save pane buffer'}
            @mouseenter=${(e) => this._tipEnter(e, xfer
              ? `Transfer Files — whole files and folders between this machine and the machine tmux runs on.\n\n`
                + `The thing you would otherwise open a second terminal and type scp for.`
              : `Save Buffer — the focused pane's buffer.\n\n`
                + `Save the whole scrollback (default) or just the visible screen: download it, copy it to the clipboard, or write it to a file on the machine tmux runs on.`)}
            @mouseleave=${() => this._tipLeave()}
            @click=${() => { this._tipLeave(); settings.run(id); }}
          >${xfer ? '⇄' : '⤓'}</button>
          ${mine && !this._formSheets ? html`
            <div class="save-backdrop" @click=${() => { this.saveOpen = false; this.saveStatus = null; }}></div>
            <div class="save-menu ${this.readOnly && !xfer ? '' : 'wide'}" @click=${(e) => e.stopPropagation()}>${this._saveBody(mode)}</div>
          ` : ''}
        </div>`;
      }
      case 'tray.mouse':
        if (this._hostsGroup('terminal')) return '';
        return html`<div class="mouse-wrap">
          <button
            class="tbtn text ${this.mouseMenuOpen ? 'on' : ''}"
            aria-label="Mouse capture — click+drag and scroll-wheel modes"
            @mouseenter=${(e) => this._tipEnter(e, mouseCaptureTooltip(
              normalizeMouse(this.mouseMode), normalizeScroll(this.scrollMode), this.fontSize, this._fontLabel(this.fontFamily)))}
            @mouseleave=${() => this._tipLeave()}
            @click=${() => { this._tipLeave(); this.mouseMenuOpen = !this.mouseMenuOpen; if (this.mouseMenuOpen) this.manager?.requestHistoryInfo?.(); }}
          >🖱 ${modeName(MOUSE_META, foldMouse(normalizeMouse(this.mouseMode)))}/${modeName(SCROLL_META, normalizeScroll(this.scrollMode))} ▾</button>
          ${this.mouseMenuOpen ? this._mouseMenu() : ''}
        </div>`;
      case 'tools.togglePreview':
        if (!this.previewCount) return '';
        return html`
          <button
            class="pip-toggle ${this.previewHidden ? '' : 'on'}"
            aria-label="Show or hide pinned windows"
            @mouseenter=${(e) => this._tipEnter(e, `${this.previewHidden ? 'Show' : 'Hide'} pinned windows.\n\n${this.previewCount === 1 ? 'The window stays' : `All ${this.previewCount} windows stay`} pinned, each where it is drawn.\n\nShortcut: ${chord('H')}`)}
            @mouseleave=${() => this._tipLeave()}
            @click=${() => { this._tipLeave(); settings.run('tools.togglePreview'); }}
          >${this.previewHidden ? '🙈' : '👁'}</button>
        `;
      case 'tools.proseText': {
        // Not in the host's list (EXCLUDED.host), so not a registry entry: the tool's own run().
        const smart = this.proseText === 'smart';
        return html`
          <button
            data-tool="tools.proseText"
            class="tbtn ${smart ? 'on' : ''}"
            aria-label=${smart ? 'Prose text on — turn off' : 'Prose text off — turn on'}
            aria-pressed=${smart ? 'true' : 'false'}
            @mouseenter=${(e) => this._tipEnter(e, `Prose text: ${smart ? 'on' : 'off'}.\n\nOn: prose (answers, messages, logs) in the system font, monospace where alignment matters: tables, boxes, columns, applications set to Always monospace. Off: monospace everywhere. Copying is unchanged.\n\nClick to turn it ${smart ? 'off' : 'on'}.\n\nShortcut: ${chord('T')}`)}
            @mouseleave=${() => this._tipLeave()}
            @click=${() => { this._tipLeave(); toolDef('tools.proseText').run({ manager: this.manager }); }}
          >Aa</button>`;
      }
      case 'tools.pinnedBar':
        return this._pinnedBarTool();
      default:
        return '';
    }
  }

  // Save Buffer's ('buffer') or Transfer Files' ('transfer') contents: in the tray's
  // dropdown, or alone (_formBody). One body, two halves.
  _saveBody(mode = this.saveMode) {
    const transfer = mode === 'transfer';
    return html`
              ${transfer ? html`${this.readOnly ? '' : this._saveDirRow()}${this._transferSections()}` : html`
              ${this._saveScopeRow()}
              <div class="save-sep"></div>
              <div class="save-pair">
                <button class="save-item" @click=${() => this._saveToBrowser()}>⤓&nbsp; ${downloadLabel(this.saveScope)}</button>
                <button class="save-item save-copy" @click=${() => this._copyToClipboard()}>⧉&nbsp; ${copyLabel(this.saveScope)}</button>
              </div>
              <div class="save-sep"></div>
              <div class="save-label">Save on the machine tmux runs on</div>
              ${this.readOnly ? html`
                <div class="save-ro">Not available — this server is read-only (started without -w),
                  so it will not write files. The download above needs nothing written anywhere
                  and still works — including for the whole scrollback.</div>
              ` : html`
                ${this._saveDirRow()}
                <div class="save-row">
                  <input
                    class="save-path"
                    type="text"
                    spellcheck="false"
                    autocomplete="off"
                    ?disabled=${this._askingForDir()}
                    placeholder=${this._askingForDir() ? 'name a directory first' : '~/out.txt or ./out.txt'}
                    @keydown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); this._saveToPath(); } e.stopPropagation(); }}
                  >
                  <button class="save-go" ?disabled=${this._askingForDir()} @click=${() => this._saveToPath()}>${saveButtonLabel(this.saveScope)}</button>
                </div>
                ${this._saveHint()}
              `}
              `}
              ${this.saveStatus ? html`
                <div class="save-status ${this.saveStatus.state}">${this.saveStatus.text}</div>
                ${this.saveStatus.state === 'confirm' ? html`
                  <div class="save-confirm">
                    <button @click=${() => this._confirmOverwrite()}>Overwrite</button>
                    <button class="cancel" @click=${() => { this.saveStatus = null; }}>Cancel</button>
                  </div>
                ` : ''}
              ` : ''}
    `;
  }

  _overflowArrow() {
    const list = this.overflowAlerts || [];
    if (!list.length) return '';
    const top = list[0];
    // Loudest of the pending alerts wins the colour: amber (something is BLOCKED on
    // you) outranks red (something merely ran out of work), because one of them is a
    // request and the other is a report.
    const worst = list.some((w) => w.alert === '2') ? '2' : '0';
    const names = list.slice(0, 5)
      .map((w) => `  ● ${w.session}${w.index == null ? '' : ' — window ' + w.index}: ${w.name}`)
      .join('\n');
    const more = list.length > 5 ? `\n  …and ${list.length - 5} more` : '';
    const tip = `${list.length} window${list.length === 1 ? '' : 's'} need${list.length === 1 ? 's' : ''}`
      + ` attention and ${list.length === 1 ? 'has' : 'have'} no tab here:\n${names}${more}`
      + `\n\nClick to open the window list (${chord('W')}) and preview the most recent`
      + ` — ${top.session}: ${top.name}. Nothing switches until you press Enter or click it;`
      + ` Escape puts everything back.`;
    return html`
      <button
        class="oflow ${alertClass(worst)}"
        aria-label="${list.length} more windows need attention"
        @mouseenter=${(e) => this._tipEnter(e, tip)}
        @mouseleave=${() => this._tipLeave()}
        @click=${() => { this._tipLeave(); this.manager?.revealOverflowAlert(); }}
      ><span class="n">${list.length}</span>${overflowIcon()}</button>
    `;
  }

  // What the red spinner says when you point at it. The important sentence is the
  // last one: everything on screen still LOOKS live — the terminals keep their last
  // painted screen and the window list keeps listing windows — so the one thing worth
  // saying is that none of it is current.
  //
  // The two failures get different advice on purpose. A dropped socket is already
  // being retried, so "wait" is true. A STALLED one is not being retried by anybody —
  // the browser thinks the connection is fine — so the only thing that helps is
  // reloading, and saying "hang on, it's reconnecting" would be a lie that keeps
  // someone typing into a dead socket.
  _lostTip() {
    const stalled = this.stalledRegions || 0;
    const closed = this.lostRegions || 0;
    const plural = (n, one, many) => (n === 1 ? one : many);
    const tail = `\n\nWhat is on screen is the last thing that arrived, not what tmux looks`
      + ` like now; anything you type goes nowhere until the link is back.`;
    if (stalled) {
      const which = closed
        ? `${stalled + closed} terminal regions have`
        : plural(stalled, 'The terminal has', `${stalled} terminal regions have`);
      return `tmux has stopped answering. ${which} an open connection that has gone`
        + ` silent — the server is still there, but it is not responding to input, so`
        + ` nothing is automatically retrying. Reconnect now (below) opens it again; Reload`
        + ` starts over.${tail}`;
    }
    const which = plural(closed || 1, 'The terminal has', `${closed} terminal regions have`);
    return `Lost the connection to tmux. ${which} no live link to the server, and`
      + ` nothing is retrying it. Reconnect now (below) tries again.${tail}`;
  }

  // What the ORANGE, pulsing spinner says: a socket is being opened again (or for the
  // first time), and nothing is asked of you.
  _retryTip() {
    const n = this.retryingRegions || 0;
    const first = !(this.lostRegions || 0);
    const which = n > 1 ? `${n} terminal regions are` : 'The terminal is';
    if (first) return `${which} connecting to tmux.`;
    return `${which} reconnecting to tmux — the connection dropped and TmuxToGo is opening`
      + ` it again; this clears by itself the moment it gets through.\n\nWhat is on screen is`
      + ` the last thing that arrived; anything you type goes nowhere until the link is back.`;
  }

  // What the AMBER spinner says. The distinction it is drawing is the one that took a
  // dead link ten seconds to admit to: we asked, and the answer is late — which is what
  // a loaded box looks like, and also what a dead one looks like for its first second.
  // So it says how long, and says plainly that it does not know yet which of the two
  // this is. The seconds are read live from the manager at hover time, so the number is
  // the number now and not whenever the toolbar last re-rendered.
  _slowTip() {
    const waited = this.manager?.linkWaitedMs?.() || 0;
    const secs = Math.max(1, Math.round(waited / 1000));
    const n = this.slowRegions || 0;
    const which = n > 1 ? `${n} terminal regions have` : 'The terminal has';
    return `tmux is answering slowly. ${which} been waiting about ${secs}s for a reply`
      + ` to something already sent.\n\nThis is normally a busy machine or a slow link and`
      + ` clears itself — what is on screen is still current, and anything you type is`
      + ` queued, not lost. If it goes red, the link is gone rather than late.`;
  }

  // Which of the three the spinner is showing. Derived from linkState so there is one
  // answer, and defaulted from the old boolean so a caller that only sets `disconnected`
  // still gets red rather than silently nothing.
  _linkClass() {
    if (this.linkRetrying) return 'reconnecting';
    if (this.linkState === 'lost' || this.disconnected) return 'lost';
    return this.linkState === 'slow' ? 'slow' : '';
  }

  // The link's state as a headline and a body, ONE string each, used by both the
  // hover hint and the menu row. They used to be two texts saying the same thing
  // in two places, which is how a tooltip ends up a version behind the panel it
  // duplicates. The body keeps its paragraph breaks; the menu renders them with
  // white-space: pre-line and the tooltip renders them as-is.
  _linkDetail() {
    const kind = this._linkClass();
    // While the page recovers on its own it says which attempt, and when the next is
    // (page-recovery.js recoveryWords); when it has given up it says so.
    const words = recoveryWords(this.recovery, Date.now());
    // Through the desktop launcher its ladder's state is the one to show (launcher-link.js).
    const lw = this.ladder && kind !== 'live' && kind !== 'slow' ? (currentLauncher()?.words() || null) : null;
    if (lw) return { kind, head: lw.head, body: lw.body };
    if (kind === 'reconnecting') {
      const first = !(this.lostRegions || 0);
      const body = this._retryTip();
      if (words && this.recovery.phase !== 'paused') return { kind, head: words.head, body: `${words.body}\n\n${body}` };
      return { kind, head: first ? 'Connecting to tmux…' : 'Reconnecting to tmux…', body };
    }
    if (kind === 'lost') {
      if (words && (this.recovery.phase === 'stopped' || this.recovery.phase === 'paused')) {
        return { kind, head: words.head, body: `${words.body}\n\n${this._lostTip()}` };
      }
      return { kind, head: 'Connection to tmux lost', body: this._lostTip() };
    }
    if (kind === 'slow') return { kind, head: 'tmux is answering slowly', body: this._slowTip() };
    // A host that draws its own status button (the iPhone app) opens this menu from it:
    // there is no spinner to talk about, only the icon the person pressed.
    if (this.hostProfile?.hostControls?.includes('status')) {
      return {
        kind: 'live',
        head: 'Connected to tmux',
        body: 'The status icon is green while connected, orange while reconnecting (pulsing)'
          + ' or waiting on an answer (steady), and red when the connection is gone and'
          + ' nothing is retrying it.',
      };
    }
    return {
      kind: 'live',
      head: 'Connected to tmux',
      body: 'The spinner advances one notch each time TmuxToGo sends tmux a command'
        + ' (window switches, renames, captures, saved state), so it flicks when'
        + ' something is driving tmux and sits still when nothing is.'
        + '\n\nIt is green while connected, orange while TmuxToGo is still waiting on'
        + ' an answer (steady) or reconnecting (pulsing), and red when the link is gone'
        + ' and nothing is retrying it.',
    };
  }

  // ---- the link menu ------------------------------------------------------------
  // The spinner was the only control on the bar that reported without doing
  // anything, and its report was locked inside a hover hint: a paragraph you had
  // to keep the pointer still to read, that vanished if you moved to reach for
  // anything, and that could not hold a control. Giving it a menu costs nothing —
  // the icon keeps spinning and keeps its colour — and buys the one thing the bar
  // had no home for: SETTINGS THAT BELONG TO TMUX rather than to tmuxtogo.
  //
  // That distinction is the whole reason this is not another .tbtn. Every other
  // menu on this bar changes how tmuxtogo behaves. The rows here change the tmux
  // SERVER, which other clients are attached to — so they live behind the control
  // that is already about the link to that server, and each says who else it
  // affects.
  _toggleLinkMenu() {
    this.linkMenuOpen = !this.linkMenuOpen;
    if (!this.linkMenuOpen) return;
    // Alone (a host lists the tools): one surface at a time.
    if (this.formsAlone || this._hostedStatus) this.closeToolForms('status');
    // Clear any in-flight marker left by a toggle whose reply never landed (the
    // socket dropped while it was out). Without this the row would stay disabled
    // for the life of the page, which looks exactly like a setting that is not
    // allowed rather than one whose answer went missing.
    this.tmuxSettingsBusy = false;
    // Ask tmux on every open rather than trusting the last answer. `status` can be
    // changed from a terminal attached to the same server, from .tmux.conf, or by
    // another browser — a checkbox drawn from what THIS page last set would be
    // confidently wrong in all three cases.
    this.manager?.requestTmuxSettings?.();
  }

  // Flip the tmux status line. Nothing is drawn optimistically: the reply carries
  // the state tmux was actually left in (see webtty/settings.go), and a toggle that
  // ticked itself before tmux agreed would show "on" against a server that had
  // refused.
  // Through the settings registry (settings/tmux.js), as a host's setSetting.
  _toggleStatusBar() {
    const on = !!this.tmuxSettings?.on;
    settings.set('tmux.statusLine', !on);
  }

  // Flip whether a program running in a pane can put text on THIS browser's
  // clipboard. Nothing optimistic, same as above.
  _toggleClipboard() {
    const on = !!this.tmuxSettings?.clipboardOn;
    settings.set('tmux.clipboard', !on);
  }

  // Flip tmux's `after-rename-window` hook as a whole, and one window's opt-in to
  // it. Nothing optimistic, same as above.
  _toggleRenameForward() {
    const on = !!this.tmuxSettings?.renameOn;
    settings.set('tmux.renameForward', !on);
  }

  _toggleRenameWindow(w) {
    this.manager?.setTmuxRenameForward?.(!w.on, w.id);
  }

  // The rename row's second line. It has a harder job than the other two: those
  // describe a tmux setting most people have at least heard of, while this one has
  // to establish that renaming a window can RUN something at all — a tmux ability
  // that lives in `show-hooks`, a command almost nobody types.
  _renameHint(set) {
    const what = 'tmux can run a command every time a window is renamed'
      + ' (`set-hook -g after-rename-window`). It is a server-wide hook, so it'
      + ' covers a rename typed here, one from `⌃b ,`, and one from a script.';
    if (!set) return what;
    if (set.renameOn) {
      const n = (set.renameWindows || []).filter((w) => w.on).length;
      const who = n === 0
        ? ' No window has opted in, so nothing happens on a rename yet.'
        : ` ${n} window${n === 1 ? '' : 's'} below ${n === 1 ? 'has' : 'have'} opted in`
          + ' — renaming one of those does something as well as changing the name.';
      return `${what} It is set on this server:${who}`;
    }
    if (set.renameSaved) {
      return `${what} Switched off from here — the command is remembered and goes`
        + ' back exactly as it was.';
    }
    // The honest third state. An off checkbox over a server that never had a hook
    // would invite a click that cannot do anything, so the row says so and is inert.
    return `${what} Nothing is hooked on this server. TmuxToGo does not write the`
      + ' command itself — it names a script on the machine tmux runs on, which'
      + ' this browser cannot see — so it can only switch off one that is there'
      + ' and put it back.';
  }

  // The per-window list under the rename row: which windows do something when you
  // rename them, and what. This is the part that makes the row worth opening —
  // "a hook is installed" is server trivia, "this tab renames its Claude session"
  // is the thing you actually wanted to know.
  _renameWindowRows(set, locked) {
    const wins = set?.renameWindows || [];
    if (!wins.length) return '';
    // A heading: without one the list read as a list of windows, each with its own
    // connection (the user, 2026-11-17). ✓ = renaming it runs the command shown.
    return html`
      <div class="mtitle rwins-title">when renamed, these windows also run a command:</div>
      <div class="mhint rwins-hint">✓ = renaming the window runs the command beside it. Tap one to switch it off or on.</div>
      <div class="rwins">
        ${wins.map((w) => html`
          <button
            class="rwin ${w.on ? '' : 'off'}"
            ?disabled=${locked || this.tmuxSettingsBusy}
            aria-pressed=${w.on ? 'true' : 'false'}
            title=${w.on
              ? `Renaming ${w.session}:${w.name} runs "${w.handler}"`
                + (w.pane ? ` against pane ${w.pane}` : '')
                + (w.synced ? '' : ' — its last rename has not been applied')
              : `Renaming ${w.session}:${w.name} does nothing. Click to restore "${w.handler}".`}
            @click=${() => this._toggleRenameWindow(w)}
          >
            <span class="mark">${w.on ? '✓' : ''}</span>
            <span class="rwname">${w.session}:${w.name}</span>
            <span class="rwh">${w.handler}</span>
            ${w.on && !w.synced ? html`<span class="rwpend" title="The last rename has not reached it">·</span>` : ''}
          </button>
        `)}
      </div>
    `;
  }

  // The clipboard row's second line. This one has to explain a mechanism, not just
  // a preference, because the thing it fixes looks like a bug in the OTHER program:
  // you press the key it offers, it says it copied, and nothing is on your
  // clipboard — with no error anywhere, because tmux dropped the request silently.
  _clipboardHint(set) {
    const scope = 'set-clipboard is a tmux server option, so this applies to every'
      + ' client on this tmux server.';
    const what = 'A program in a pane can offer to copy something — a login URL, a'
      + ' token — by writing an OSC 52 escape. TmuxToGo turns that into a copy on the'
      + ' clipboard of the machine running this browser, which is the one you can'
      + ' paste from.';
    if (!set) return `${what} ${scope}`;
    if (set.clipboardOn) {
      return `${what} tmux is forwarding those (\`set-clipboard on\`), so "press c to`
        + ` copy" in a pane reaches you here. Any program in any pane can then replace`
        + ` your clipboard — but not read it, and not quietly: every arriving copy`
        + ` floats the sidebar in at its clipboard, where the copy it replaced is`
        + ` still a row above it. ${scope}`;
    }
    // The two "no" values are not the same and the difference is worth a sentence:
    // one still lets tmux's OWN copies out, the other lets nothing out at all.
    const state = set.clipboard === 'off'
      ? 'tmux is dropping them, and its own copy-mode yanks too (`set-clipboard off`).'
      : `tmux is dropping them (\`set-clipboard ${set.clipboard || 'external'}\`) — its own`
        + ' copy-mode yanks still get through, but a program\'s do not. This is tmux\'s'
        + ' default, and it is why "(c to copy)" in a remote program appears to do nothing.';
    return `${what} ${state} ${scope}`;
  }

  // The status-line row's second line: what the setting is, and — the part that is
  // genuinely surprising — who else it moves. tmux has no per-client `status`, so
  // there is no version of this that only affects the browser.
  _statusBarHint(set) {
    const scope = 'tmux has no per-client status line, so this applies to every'
      + ' client on this tmux server — a terminal attached to the same session included.';
    if (!set) return `The bar tmux draws across the bottom row (\`set -g status\`). ${scope}`;
    if (set.on) {
      return `tmux is drawing it (\`status ${set.status}\`). Turning it off gives the row`
        + ` back to the terminal — TmuxToGo's own toolbar and sidebar already name the`
        + ` session, list the windows and show what each one is doing. ${scope}`;
    }
    return (set.chosen
      ? 'Hidden. Turn it back on to get tmux\'s own bar again.'
      : 'Hidden by TmuxToGo when it attached, because this toolbar and the sidebar'
        + ' already show what it shows — and in a split it costs a row per region.'
        + ' Turning it on here is remembered for as long as this tmux server runs.')
      + ` ${scope}`;
  }

  _linkMenu() {
    return html`
      <div class="label-backdrop" @click=${() => { this.linkMenuOpen = false; }}></div>
      <div class="label-menu link-menu" @click=${(e) => e.stopPropagation()}>${this._linkBody()}</div>
    `;
  }

  // A host draws the status button (status in hostControls; the iPhone app). Its status
  // menu is shown ALONE (tool-form.js, _sheetForm 'status': wholly on screen, a sheet
  // on a narrow screen, a header with ×) and holds ONLY the connection: the headline,
  // what it means (the seconds waited while slow, the regions while reconnecting) and
  // Reconnect now while not live. No tmux server settings — they are the host's
  // Settings (the registry's tmux group) — and no per-window rename opt-ins, which stay
  // in the desktop menu (the registry has no list of toggles). The user, 2026-11-17:
  // "i dont understand why each needs a listing and its own connection".
  get _hostedStatus() { return this._hostsControl('status'); }

  // The status menu's contents: under the status gear, or alone (a host's status button:
  // _formBody 'status').
  _linkBody() {
    const st = this._linkDetail();
    const connOnly = this._hostedStatus;
    const set = this.tmuxSettings;
    const on = !!set?.on;
    const clip = !!set?.clipboardOn;
    const rename = !!set?.renameOn;
    // Read-only servers watch; they do not rearrange the tmux server they are
    // watching (see webtty/authority.go). The row still SHOWS the setting — the
    // read behind it is allowed — it just cannot be clicked, and says why.
    const locked = !!this.readOnly;
    return html`
        <div class="mtitle">connection:</div>
        <div class="mstat ${st.kind}">
          <span class="sdot"></span>
          <span class="mtext"><b>${st.head}</b><span class="mhint">${st.body}</span></span>
        </div>
        ${st.kind !== 'live' ? html`<button
          class="mitem reconnect-now"
          @click=${() => { this.manager?.reconnectAll?.(); if (connOnly) this.linkMenuOpen = false; }}
        >
          <span class="mark">↻</span>
          <span class="mtext">
            <b>Reconnect now</b>
            <span class="mhint">Open every terminal's connection again now, instead of waiting for the next retry.</span>
          </span>
        </button>` : ''}
        ${connOnly || this._hostsGroup('tmux') ? '' : html`<div class="mtitle">tmux settings:</div>
        <button
          class="mitem"
          ?disabled=${locked || !set || this.tmuxSettingsBusy}
          aria-pressed=${on ? 'true' : 'false'}
          @click=${() => this._toggleStatusBar()}
        >
          <span class="mark">${on ? '✓' : ''}</span>
          <span class="mtext">
            <b>tmux status line</b>
            <span class="mhint">${!set ? 'Asking tmux…'
              : locked
                ? 'This server is read-only, so the setting can be seen but not changed. '
                  + this._statusBarHint(set)
                : this._statusBarHint(set)}</span>
          </span>
        </button>
        <button
          class="mitem"
          ?disabled=${locked || !set || this.tmuxSettingsBusy}
          aria-pressed=${clip ? 'true' : 'false'}
          @click=${() => this._toggleClipboard()}
        >
          <span class="mark">${clip ? '✓' : ''}</span>
          <span class="mtext">
            <b>copy from a program to this browser</b>
            <span class="mhint">${!set ? 'Asking tmux…'
              : locked
                ? 'This server is read-only, so the setting can be seen but not changed. '
                  + this._clipboardHint(set)
                : this._clipboardHint(set)}</span>
          </span>
        </button>
        <button
          class="mitem"
          ?disabled=${locked || !set || this.tmuxSettingsBusy || !(set.renameOn || set.renameSaved)}
          aria-pressed=${rename ? 'true' : 'false'}
          @click=${() => this._toggleRenameForward()}
        >
          <span class="mark">${rename ? '✓' : ''}</span>
          <span class="mtext">
            <b>run a command when a window is renamed</b>
            <span class="mhint">${!set ? 'Asking tmux…'
              : locked
                ? 'This server is read-only, so the setting can be seen but not changed. '
                  + this._renameHint(set)
                : this._renameHint(set)}</span>
            ${(set?.renameHook || []).length ? html`
              <code class="mcode">${(set.renameHook || []).join('\n')}</code>` : ''}
          </span>
        </button>`}
        ${set && !connOnly ? this._renameWindowRows(set, locked) : ''}
        ${set?.error && !connOnly ? html`<div class="merr">${set.error}</div>` : ''}
    `;
  }

  render() {
    return html`
      <div class="spin-wrap">
        <button
          class="spin ${this._linkClass()} ${this.linkMenuOpen ? 'open' : ''}"
          style="transform: rotate(${this.activity * SPIN_STEP_DEG}deg)"
          aria-label=${this._linkDetail().head + ' — connection details and tmux settings'}
          aria-expanded=${this.linkMenuOpen ? 'true' : 'false'}
          @mouseenter=${(e) => { const d = this._linkDetail(); this._tipEnter(e, `${d.head}\n\n${d.body}${LINK_MENU_HINT}`); }}
          @mouseleave=${() => this._tipLeave()}
          @click=${() => { this._tipLeave(); this._toggleLinkMenu(); }}
        >${spinIcon()}</button>
        ${this.linkMenuOpen && !this.formsAlone && !this._hostedStatus ? this._linkMenu() : ''}
      </div>
      ${this.showBuild ? html`
        <button
          class="build"
          aria-label="TmuxToGo build ${this.build} — click to copy"
          @mouseenter=${(e) => this._tipEnter(e, `TmuxToGo build ${this.build}${this.built ? ' — built ' + this.built : ''}\n\nClick to copy it (it is also copied whenever you reveal this chip).\n\nHide with ${chord('B')}.`)}
          @mouseleave=${() => this._tipLeave()}
          @click=${() => this._copyBuild()}
        >⬢ ${this.build}</button>
      ` : ''}
      ${this.readOnly ? html`
        <span
          class="ro-badge"
          role="img"
          aria-label="Read-only server"
          @mouseenter=${(e) => this._tipEnter(e, READ_ONLY_NOTICE
            + '\n\nWatching, capture, hover previews and the save-to-browser download all still work.')}
          @mouseleave=${() => this._tipLeave()}
        >READ-ONLY</span>
      ` : ''}
      ${this.notice ? html`<div class="notice" title=${this.notice}>${this.notice}</div>` : ''}
      ${this.stripPans ? html`<div
        class="tabs-grid"
        @dragover=${(e) => this._onStripDragOver(e)}
        @dragleave=${(e) => this._onStripDragLeave(e)}
        @drop=${(e) => this._onStripDrop(e)}
      ></div>` : html`<div
        class="tabs ${this.recent.length === 1 ? 'solo' : ''}"
        @scroll=${() => this._retipSoon()}
        @dragover=${(e) => this._onStripDragOver(e)}
        @dragleave=${(e) => this._onStripDragLeave(e)}
        @drop=${(e) => this._onStripDrop(e)}
      >
        ${this.recent.map((w, i) => this._recentTab(w, i))}
        ${this.recentNext ? this._recentTab(this.recentNext, -1, true) : ''}
      </div>${this._stripMore()}`}
      ${this._overflowArrow()}
      <div class="ttg-tip"></div>
      <div class="ttg-confirm"></div>
      <div class="ttg-imenu"></div>
      <span class="tsep"></span>
      ${this.toolsOpen ? html`<span class="tools ${this._toolsTray ? 'tray' : ''}">
        <!-- TRAY:BEGIN — one item per id of SURFACES.tray (settings/tools.js), each drawn by _trayItem. -->
        ${SURFACES.tray.map((id) => this._trayItem(id))}
        <!-- TRAY:END -->
      </span>` : ''}
      ${this._hostsGroup('tools') ? '' : html`<button
        class="tbtn fold ${this.toolsOpen ? 'on' : ''}"
        aria-label=${this.toolsOpen ? 'Fold the tools away' : 'More tools'}
        aria-expanded=${this.toolsOpen ? 'true' : 'false'}
        @mouseenter=${(e) => this._tipEnter(e, `${this.toolsOpen ? 'Fold the tools away' : 'More tools'} — the keyboard shortcuts, the recents strip's options, find in the capture, split, Exposé, Capture and View, save buffer, transfer files, mouse & text (and the scrollback settings), and showing or hiding pinned windows.\n\n`
          + 'Folded, the recents strip has their room.\n\n'
          + `Click to ${this.toolsOpen ? 'fold them away' : 'show them'} · split from the keyboard: ${chord('V')} · find: ${chord('S')}`)}
        @mouseleave=${() => this._tipLeave()}
        @click=${() => { this._tipLeave(); this._toggleTools(); }}
      >${this.toolsOpen ? '›' : '⋯'}</button>`}
      <button
        class="mode ${this.copyMode ? 'copy' : ''}"
        aria-label="Copy mode — click to flip"
        @mouseenter=${(e) => this._tipEnter(e, `Copy mode — the focused pane is in ${this.copyMode ? 'COPY (scrollback)' : 'NORMAL (input)'} mode.\n\n`
          + 'In copy mode the wheel and the arrows walk the pane’s history, and a drag selects text to copy.\n\n'
          + `${this.bufferCount > 1 ? `${this.bufferCount} buffers held. ` : ''}What you copy is in the clipboard at the bottom of the sidebar (${chord('⇧=')}).\n\n`
          + `Click to ${this.copyMode ? 'leave' : 'enter'} copy mode · ${chord('[')} (tmux ⌃b [)`)}
        @mouseleave=${() => this._tipLeave()}
        @click=${() => { this._tipLeave(); this.manager?.toggleCopyMode(); }}
      ><span class="mdot"></span>${this.copyMode ? 'COPY' : 'NORMAL'}${
        this.bufferCount > 1 ? html`<span class="bufn">${this.bufferCount}</span>` : ''}</button>
      <button
        class="sidebar-toggle"
        aria-label="Toggle sidebar"
        @mouseenter=${(e) => this._tipEnter(e, `Toggle the windows & sessions sidebar.\n\nShortcut: ${chord('W')}`)}
        @mouseleave=${() => this._tipLeave()}
        @click=${() => { this._tipLeave(); this.manager?.sidebar?.toggleCollapsed(); }}
      >${this.collapsed ? '☰' : '✕'}</button>
    `;
  }
}

customElements.define('tmuxtogo-toolbar', TmuxToGoToolbar);

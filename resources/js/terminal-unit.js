// TerminalUnit — one self-contained terminal region: an xterm instance, its own
// websocket to a specific tmux session (grouped or the shared base), all of the
// input/copy/scroll/selection handling, and the sidebar element bound to it.
//
// Extracted from the former monolithic TmuxToGo class so the split view can run N
// of these side by side, each driving its OWN grouped session + sidebar. A unit
// is keyed to a `sessionName` (empty = the shared base / primary region) and a
// pair of DOM elements: the div xterm opens into, and its sidebar component.
import { mayMove } from './window-move.js';
import { readClipboardForPaste, imagesFromDataTransfer, dragHasFiles } from './image-paste.js';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
// @xterm/addon-webgl is NOT imported here — see the renderer block in init().
// It is 104 KB and the WebGL renderer is opt-in, so it is loaded with a dynamic
// import() only when someone has actually opted in.
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { CaptureCache } from './capture-cache.js';
import { CopyModeArbiter, layoutModeWins } from './copy-mode.js';
// A copy from a pane goes through the ring, not straight to the clipboard: the
// ring writes it to the clipboard AND keeps what was there before, which is the
// whole point of it (see copy-buffers.js).
import { copyBuffers } from './copy-buffer-store.js';
import { Osc52Stream } from './osc52.js';
import { copyNotices } from './copy-notice.js';
import { stateStore, commonStore } from './state-store.js';
import { viewProfile } from './view-profile.js';
import { lookOptions } from './term-theme.js';
import { arrowSequence } from './arrow-keys.js';
import { createAltTracker, leftOptionBytes, leftOptionApplies, loadLeftOptionAlt } from './option-alt.js';
import { WheelArrows, WHEEL_REPORTED, arrowRun } from './wheel-arrows.js';
import { IS_MAC, chord } from './os.js';
import { FONT_SIZE_DEFAULT, loadFontSize } from './font-size.js';
import { fontStack, loadFontFamily } from './font-family.js';
import { ResizeSettle, saneSize } from './resize-settle.js';
import { sizeHold } from './size-hold.js';
import { renameSessionPayload, sessionCmdsPayload, newWindowPayload } from './tmux-payloads.js';
import { planReconnectLanding, reconnectReturnPending, planAttachLanding } from './restore-view.js';
import {
  normalizeMouseMode, resolvePress, needsForcedSelection, forceSelectionModifier,
  movedEnough, leaveCopyModeFirst, PressArbiter,
  isExtendPress, extendAnchor, selectionSpan, cellOffset, viewLeftItsWindow, edgeScrollDir,
} from './mouse-mode.js';
import { writeAuthority, READ_ONLY_NOTICE } from './write-guard.js';
import { TouchScroll, FingerRoute } from './touch-scroll.js';
import { LiveButton } from './back-to-live.js';
import { CaptureButton } from './capture-button.js';
import { TwoFingerGesture, PINCH_STEP_PX } from './terminal-pan.js';
import { TwoFingerSwipe, feedTarget, feedStart, overshoot, stepFling, REST_MS } from './two-finger-swipe.js';
import { SwipeStrip } from './swipe-strip.js';
import { PanView } from './pan-chip.js';
import { HOLD_MS, movedPastSlop, wordAt, touchFlushBand } from './touch-select.js';
import { touchBubble, isCoarsePointer } from './touch-bubble.js';
import { SelectionHandles, boundaryCell, proseXAt } from './selection-handles.js';
import { markLinesAt, screenRowOf } from './scrollback-marks.js';
import { LinkHealth, LIVE, LOST } from './link-health.js';
import { isDriven, isLauncherOwned, standsDown, notifySocketClosed, createOutbox } from './link-driven.js';
import { launcherLpUrl } from './launcher-boot.js';
import { HighlightLayer } from './highlight-layer.js';
import { attachProse, drawnCell, drawnClientX, capturePlan } from './prose-wiring.js';
import { captureAppOf } from './capture-apps.js';
import { screenGate, paneRegions, isProseProgram } from './prose-classify.js';
import { proseMode } from './prose-mode.js';
import { monoOverride } from './applications.js';
import { applyActivity } from './layout-activity.js';
import { probeVerdict, decisionApplies } from './wheel-probe.js';
import { ownsKeyboard } from './keyboard-owner.js';
import { bindTerminal } from './host-input.js';
import { tapRaisesKeyboard, tapAfterAside, programWantsMouse } from './tap-keyboard.js';
import { cursorCell, cursorTarget, inTarget, stillCursorTap, tapGoesTo } from './cursor-tap.js';
import { acceptsInput } from './stoplight.js';
import { LandingHold, landingPending } from './landing-hold.js';
import { LandingState } from './landing-state.js';
import { rebuildPlan } from './socket-rebuild.js';

// Which Option key is down (option-alt.js): one tracker for the page, fed by window
// listeners in the capture phase (so a key pressed while the sidebar or a field had focus
// still counts) and cleared when the window loses focus (a keyup it will never see).
let optionTracker = null;
function optionHeld() {
  if (optionTracker) return optionTracker;
  optionTracker = createAltTracker();
  const w = globalThis.window;
  w?.addEventListener?.('keydown', (ev) => optionTracker.key(ev), true);
  w?.addEventListener?.('keyup', (ev) => optionTracker.key(ev), true);
  w?.addEventListener?.('blur', () => optionTracker.reset());
  return optionTracker;
}

// The loading screen (index.html's first-paint block, window.__ttgLoader), while it is
// up: null once the first frame has been drawn, and always outside a browser page.
function firstPaint() {
  const l = globalThis.window?.__ttgLoader;
  return l && !l.done ? l : null;
}
// A step of the primary terminal's first connect, for the connection log (index.html mark).
function paintStep(unit, name) {
  if (unit.primary) firstPaint()?.mark?.(name);
}
// The primary terminal's first output has been parsed: xterm draws it in its next
// animation frame, so the loading screen goes in the frame after that has been queued.
// `unit`: the terminal whose sizes the `ready` message reports (the last size sent to tmux
// and its cols x rows, after making sure tmux has the latter: TerminalUnit.ensureSize).
function finishFirstPaint(unit) {
  const l = firstPaint();
  if (!l) return;
  const raf = globalThis.requestAnimationFrame || ((f) => setTimeout(f, 16));
  raf(() => {
    let size = null;
    try { size = unit?.readySize?.() || null; } catch (e) { size = null; }
    l.finish(size ? { size } : undefined);
  });
}

// Protocol message types (must match Go constants)
export const MSG = {
  // Input (client -> server)
  Input: '1',
  Ping: '2',
  ResizeTerminal: '3',
  SetEncoding: '4',
  TmuxSelectPane: '5',
  TmuxSelectWindow: '6',
  TmuxSplitPane: '7',
  TmuxCopyMode: '9',
  TmuxScrollUp: 'B',
  TmuxScrollDown: 'C',
  TmuxNewWindow: 'D',
  TmuxSwitchSession: 'E',
  TmuxRenameWindow: 'F',
  TmuxCaptureRequest: 'G',
  TmuxMoveWindow: 'H',
  TmuxNewSession: 'I',
  TmuxRenameSession: 'J',
  TmuxKillWindow: 'K',
  TmuxKillSession: 'L',
  TmuxLinkWindow: 'M',
  TmuxUnlinkWindow: 'N',
  TmuxSavePaneFile: 'O',
  TmuxSetState: 'P',
  TmuxRefresh: 'Q',
  TmuxSaveInfoRequest: 'R',
  TmuxScrollbackRequest: 'S',
  TmuxHistoryInfoRequest: 'T',
  TmuxHistoryAction: 'U',
  TmuxSettingsRequest: 'V',
  TmuxSettingsAction: 'W',
  TmuxSetSessionCmds: 'X',
  // Find in scrollback: read the pane's whole buffer to search it (view-only),
  // and scroll copy mode to one match (a write). See scrollback-find.js.
  TmuxFindRequest: 'Y',
  TmuxFindReveal: 'Z',
  // The scrollback reader: a snapshot of one pane's buffer, or its counters
  // (view-only). See scrollback-reader.js.
  TmuxReaderRequest: 'a',
  // Pan this view's own tmux client over a bigger window (view-only), and make
  // the window this view's size (a write). See terminal-pan.js / pan-chip.js.
  TmuxPan: 'b',
  TmuxFitWindow: 'c',
  TmuxBufferRequest: 'd',
  TmuxBufferAction: 'e',
  // Patch the scrollback marks kept in the tmux option @tmuxtogo-marks (a write;
  // they come back on the layout push as layout.marks). See split-manager.js.
  TmuxMarksAction: 'f',
  // Persist the blob every view profile shares (a write; it comes back on the layout push
  // as layout.common). See commonStore in state-store.js.
  TmuxSetCommonState: 'g',
  TmuxCopyTap: 'h',
  // App recognition rules: this server's (a write: file + @ttg_app_rules) and this
  // connection's app layer (view-only; memory). Payload: a JSON array of
  // {match, key, label}. See pkg/tmux/apprules.go.
  TmuxSetAppRules: 'i',
  TmuxSetAppLayerRules: 'j',
  // This server's layer of key sequences (a write): {sequences, groups}. Comes back on the
  // layout push as layout.serverSequences. See pkg/tmux/seqstore.go.
  TmuxSetServerSequences: 'k',
  // The match trace of the active pane's command line, asked for by the host's editor
  // (bridge command appTrace; needs -w): {id, mine, server?}. Answered by TmuxAppTrace.
  // And this server's applications and the host's groups (a write): {groups, applications};
  // back on the layout push as layout.sequenceGroups. See pkg/tmux/apptrace.go, applications.go.
  TmuxAppTraceRequest: 'l',
  TmuxSetSequenceGroups: 'm',
  // The remote services list (item 106, a write): a JSON array of {name, port, path?},
  // stored in @ttg_services; the launcher forwards each port. See services.js.
  TmuxSetServices: 'n',
  // Single edits of this server's applications (a write): {edits}; each applied to what the
  // file holds then. Back on the layout push. See pkg/tmux/appedit.go.
  TmuxEditApplications: 'o',

  // Output (server -> client)
  Output: '1',
  Pong: '2',
  SetWindowTitle: '3',
  SetPreferences: '4',
  SetReconnect: '5',
  SetBufferSize: '6',
  TmuxLayoutUpdate: '7',
  TmuxModeUpdate: '9',
  TmuxCaptureData: 'A',
  // A command tmuxtogo REFUSED to send, with the reason. Not the same thing as a
  // tmux command that failed (those are routine races the layout push repairs and
  // are never sent here) — this is "I could not tell which object you meant, so I
  // did nothing", which looks exactly like a broken button unless it is said.
  TmuxError: 'B',
  TmuxSaveResult: 'C',
  TmuxSaveInfo: 'D',
  // One window's ENTIRE pane buffer, base64, answering a TmuxScrollbackRequest.
  // Not a TmuxCaptureData: it is not a screen and must never reach the capture
  // cache — it is handed straight to a download and dropped.
  TmuxScrollbackData: 'E',
  // One window's scrollback ACCOUNTING — how big each pane's buffer is, how much
  // of it is used, and what new windows will be born with. Answers both the
  // question and the three actions, so the panel's numbers are always the ones
  // tmux held after the last thing that was done to them.
  TmuxHistoryInfo: 'F',
  // The tmux settings the link menu shows and changes — currently just whether
  // tmux draws its own status line. Answers both the question and the toggle, so
  // the checkbox can never be drawn from a state older than the last change.
  TmuxSettings: 'G',
  // One pane's whole buffer for the find bar, answering a TmuxFindRequest. The
  // same text as TmuxScrollbackData plus the pane it came from, because a find's
  // line numbers are that pane's and the reveal must name it.
  TmuxFindData: 'H',
  // The answer to a TmuxReaderRequest, routed to the reader that asked.
  TmuxReaderData: 'I',
  // Activity clocks that moved, sent instead of a layout when nothing else in it
  // changed. See layout-activity.js.
  TmuxActivityUpdate: 'J',
  // This view's tmux client and window sizes, and where its crop of a bigger
  // window is (pan-chip.js).
  TmuxViewInfo: 'K',
  TmuxBuffers: 'L',
  // The answer to a TmuxAppTraceRequest: {id, trace} or {id, error}. It carries a command
  // line, so it goes straight to the host and is kept nowhere (SplitManager.onAppTrace).
  TmuxAppTrace: 'M',
  // The answer to a state write that named its rev (state-store.js result).
  TmuxStateResult: 'N',
};

// Scroll-wheel behavior. Cycled by the sidebar button through all four:
//   app            — always pass the wheel to the program (Claude/vim/less)
//   buffer         — always scroll tmux history (copy-mode)
//   adaptive-mode  — decide per-event from xterm's terminal mode state
//                    (mouse-tracking / alt-screen): apps that grab the mouse or
//                    own the screen get the wheel; a plain shell scrolls history
//   adaptive-probe — like adaptive, but for the ambiguous no-mouse case it PROBES:
//                    let the wheel hit the app, then compare the viewport a moment
//                    later; if it neither scrolled, repainted, nor rewrote the
//                    rows under the pointer (edits in place — spinners, counters —
//                    don't count), the app ignored it, so switch to history scroll.
//                    Decision is cached per (window, command), and per band of
//                    rows when only part of the screen reacted (wheel-probe.js).
export const SCROLL_MODES = ['app', 'buffer', 'adaptive-mode', 'adaptive-probe'];

// Client messages that make tmuxtogo TALK TO TMUX (as opposed to writing bytes to
// the pty, which is the shell's business). The toolbar's activity spinner ticks on
// these — it's a "tmuxtogo is driving tmux right now" light. Input/Ping/resize are
// deliberately absent: they're pty traffic and would keep it spinning while you type.
const TMUX_MSG_TYPES = new Set([
  MSG.TmuxSelectPane, MSG.TmuxSelectWindow, MSG.TmuxSplitPane,
  MSG.TmuxCopyMode, MSG.TmuxScrollUp, MSG.TmuxScrollDown, MSG.TmuxNewWindow,
  MSG.TmuxSwitchSession, MSG.TmuxRenameWindow, MSG.TmuxCaptureRequest,
  MSG.TmuxMoveWindow, MSG.TmuxNewSession, MSG.TmuxRenameSession, MSG.TmuxKillWindow,
  MSG.TmuxKillSession, MSG.TmuxLinkWindow, MSG.TmuxUnlinkWindow,
  MSG.TmuxSavePaneFile, MSG.TmuxSaveInfoRequest, MSG.TmuxScrollbackRequest,
  MSG.TmuxHistoryInfoRequest, MSG.TmuxHistoryAction,
  MSG.TmuxSettingsRequest, MSG.TmuxSettingsAction,
  MSG.TmuxSetState, MSG.TmuxRefresh, MSG.TmuxSetSessionCmds,
  MSG.TmuxFindRequest, MSG.TmuxFindReveal,
  MSG.TmuxSetCommonState, MSG.TmuxCopyTap,
]);

// --- liveness heartbeat -------------------------------------------------------
// A CLOSED socket is the easy half of "we lost tmux" and the rarer one. The failure
// that actually strands you leaves the socket wide OPEN: the server (or tmux, or the
// box) wedges, nothing comes back, readyState stays OPEN forever, and the UI goes on
// looking perfectly healthy while your keystrokes vanish. TCP will not tell us — a
// stalled peer that never closes is indistinguishable from an idle one at that layer.
//
// So we ask. The protocol has had a Ping/Pong pair since gotty and nothing ever sent
// one; the server answers Ping from the SAME serialized handler loop that writes your
// keystrokes into the pty, so a Pong is proof of exactly the thing typing needs. If
// that loop is blocked, the Pong stops for the same reason your input does.
//
// LAYOUT PUSHES CANNOT BE USED FOR THIS. The server only sends a layout when it
// CHANGES (handlers.go: `if currentLayout != lastLayout`), so silence from an idle
// tmux is entirely normal and "no push for N seconds" would fire constantly.
//
// WHEN to ask, and what the answer (or its absence) means, is LinkHealth's business —
// see link-health.js, which owns the whole judgement as a pure state machine. This
// file owns the socket, the timer and the Ping frame, and nothing else about liveness.
//
// There is no fixed interval any more: the unit re-arms a single timer for whenever
// LinkHealth says something could next happen, so an idle hidden tab schedules nothing
// at all and a link with an unanswered keystroke wakes at the exact millisecond its
// colour changes.
//
// A gap this much larger than the shortest thing we ever schedule means OUR clock
// stopped — a suspended laptop, or a background tab throttled to a beat a minute — not
// that the server went quiet. See LinkHealth.resumed() for what we do about it, which
// is emphatically not "assume everything is fine".
const CLOCK_GAP_MS = 7500;

// How long after a picture of another window was painted the terminal's output ends it.
const PICTURE_MS = 1500;

// The cursor stops blinking after this long with nothing typed and nothing printed, and
// starts again at the next key (the power pass, 2026-12-26: an endless 1 s blink keeps
// the renderer drawing a frame a second on an idle phone). See _cursorAwake.
export const BLINK_QUIET_MS = 5000;

// Map any stored/legacy value onto a valid mode. The old two-state setting used
// 'passthrough' for what is now 'app'.
import { defaultScrollMode, onScrollDefaultChange } from './scroll-default.js';
export function normalizeScrollMode(m) {
  if (m === 'passthrough') return 'app';
  // Default (unset / unknown) is 'auto+' (adaptive-probe): the smartest mode —
  // full-screen / mouse-tracking apps get the wheel, a plain shell scrolls history,
  // and the ambiguous no-mouse case is probed. Kept in sync with the sidebar mirror.
  return SCROLL_MODES.includes(m) ? m : defaultScrollMode();
}

export class TerminalUnit {
  // opts:
  //   sessionName: '' for the primary/shared region, or a grouped session name.
  //   terminalEl:  the div xterm opens into (this unit's terminal area).
  //   primary:     true for the first/primary unit — it also broadcasts the
  //                global 'tmux-layout-update' event that mobile-controls listens
  //                to (mobile is single-terminal and never splits).
  //   onTitle:     optional callback(title) when the server sets the window title.
  // The sidebar is NOT per-unit: SplitManager owns one shared sidebar and binds it
  // to the focused unit. This unit signals via onFocus/onLayout/onTerminalMousedown.
  // startWindow: { id, session } — the window a new split region opens on (an id,
  // or 'new' for a new window), sent with the first connect only; the server has
  // attach-web.sh select it as the grouped session is made (server/init_message.go).
  constructor({ sessionName = '', terminalEl, primary = false, onTitle = null, startWindow = null } = {}) {
    this.sessionName = sessionName;
    this._startWindow = startWindow;
    this.terminalEl = terminalEl;
    this.primary = primary;
    this.onTitle = onTitle;

    this.terminal = null;
    this.fitAddon = null;
    this.ws = null;
    this.reconnectInterval = null;
    // Has this region's socket ever CLOSED? Latched, and never cleared, because it is
    // what separates "still opening for the first time" from "we had tmux and lost
    // it" — see connectionLost(). Without the latch the boot's own CONNECTING state
    // reads identically to a drop, and the toolbar would flash a connection warning on
    // every single page load.
    this._wasClosed = false;
    // Liveness: LinkHealth holds the judgement (live / slow / lost — see
    // link-health.js), this holds the machinery. `_lastTickAt` is how we notice our own
    // clock stopping, `_liveTimer` is the single self-re-arming timer that probes and
    // re-judges, and `_linkState` is the last verdict we told the owner about — kept so
    // the callback fires on CHANGES rather than on every re-judgement.
    this.link = new LinkHealth();
    this._lastTickAt = 0;
    this._liveTimer = null;
    this._linkState = LIVE;
    // Called on every open/close/stall change so the owner (SplitManager) can surface it.
    this.onConnectionChange = null;
    this.bufferSize = 1024 * 1024;
    this._inCopyMode = false;
    this._modeSetAt = 0;      // when _inCopyMode was last decided locally
    // Scroll-wheel behavior: 'buffer' (default) = wheel drives tmux copy-mode
    // history scrolling; 'passthrough' = let xterm forward the wheel to the app
    // (so a TUI like Claude, vim, less handles its own scrolling). Persisted +
    // toggled from the sidebar. Read here so the handlers below see it on load.
    this.scrollMode = normalizeScrollMode(stateStore.section('renderer').scrollMode);
    // Mouse click/drag behavior — the same four-way choice for the OTHER gesture:
    // who gets a button press, the program or a local text selection. Separate from
    // scrollMode because the answers genuinely differ (Claude Code wants the wheel
    // AND the clicks, but you still want to drag-select its output). See
    // mouse-mode.js for what each mode means.
    this.mouseMode = normalizeMouseMode(stateStore.section('renderer').mouseMode);
    // Keep both modes live-synced: they're shared 'renderer' prefs, so a change from
    // any region's sidebar/toolbar (or another client) updates every unit. Store the
    // unsubscribe so a removed split region doesn't leak the closure.
    this._unsubState = stateStore.subscribe(() => {
      this.scrollMode = normalizeScrollMode(stateStore.section('renderer').scrollMode);
      this.mouseMode = normalizeMouseMode(stateStore.section('renderer').mouseMode);
    });
    // The host profile may arrive after first paint: an unset mode then means 'app'.
    this._unsubScrollDefault = onScrollDefaultChange(() => {
      this.scrollMode = normalizeScrollMode(stateStore.section('renderer').scrollMode);
    });
    // adaptive-probe state: per-window cached decision + in-flight probe.
    // A decision may be about a band of rows only (see wheel-probe.js).
    this._scrollDecisions = new Map();   // windowId -> {cmd, decision:'app'|'buffer', band, inside, ts}
    this._probing = false;
    this._probeBefore = null;
    this._probeLines = 0;
    this._probeRow = -1;
    this.PROBE_DELAY_MS = 130;           // wait this long for the app to react
    this.PROBE_COOLDOWN_MS = 15000;      // reuse a decision this long (refreshed while scrolling)
    this.layout = null;
    // View we're on (logical session + window), remembered so we can restore it
    // after a reconnect (tty loss) — the fresh attach otherwise resets us to the
    // base session's current window.
    this.desiredWindowId = null;
    this.desiredWindowIndex = null;
    this.desiredSession = null;
    this.restorePending = false;
    // The window whose text is on screen right now, as far as any highlight is
    // concerned. Not the same thing as desiredWindowId, which is where we WANT to
    // be (and is set mid-restore, before the content arrives) — see _viewChanged.
    this._shownWindowId = null;
    // While a post-reconnect restore hop is in flight, the window this region is
    // PARKED on — where the fresh attach dropped us, not anywhere the user went.
    // Read by SplitManager._markWorkAlerts, which otherwise treats "on screen in a
    // region" as having looked at it and would clear that window's attention flash
    // for you. Null whenever the region has actually landed (see _rememberOrRestore).
    this._parkedWindowId = null;
    // Toolbar MRU bookkeeping (read by SplitManager): last window it recorded as a
    // toolbar "access", and window ids whose next arrival should NOT count (they
    // came from sidebar arrow-key WINDOW browsing). _suppressAccessNext is the
    // by-id-unknown variant for ←/→ SESSION browsing: the landing window id isn't
    // known until the new session's layout arrives, so we suppress the NEXT access.
    this._accessSeenId = null;
    this._suppressAccessIds = new Set();
    this._suppressAccessNext = false;
    // A cross-session hop can briefly emit an intermediate layout that still shows
    // the TARGET window in the OLD session before the switch lands. That transient
    // must not be recorded as an access (it would resurrect a recents tab you just
    // removed). SplitManager.goToWindow sets this to {id, session} = the exact
    // (window, old-session) pair to skip; the access path clears it on landing.
    this._navSuppress = null;
    // Watches the output stream for a program's OSC 52 clipboard writes and holds
    // one back across frames when it is split. Per-unit, because each region has
    // its own socket and its own half-finished sequence to remember.
    this._osc52 = new Osc52Stream();
    this.resizeObserver = null;
    // Copy-mode keystroke arbitration: works out whether keys typed at a pane in
    // copy mode are motions or someone typing, holding them until it can tell.
    this._copyArbiter = new CopyModeArbiter({
      sendKeys: (s) => this.sendInput(s),
      exitCopyMode: () => { if (this.inCopyMode) this.exitCopyMode(); },
    });
    // Preview hold: while a HoverPreview is borrowing this region's xterm to show
    // ANOTHER window, our own output is buffered here instead of being painted over
    // the preview, and replayed when the region is handed back.
    this._previewHold = false;
    this._previewBuf = [];
    // Landing hold (landing-hold.js, item 190): while this terminal is on its way to the
    // window it should show after a connect, its screen is hidden, so the window the attach
    // parked it on is never seen. Pings and Pongs are counted per socket for its end.
    this._land = new LandingHold();
    // The honest boolean for a host (landing-state.js, bridge feature `landing`).
    this._ls = new LandingState();
    this._pingsSent = 0;
    this._pongsSeen = 0;

    this.init();
  }

  // Copy-mode flag. An accessor rather than a plain field so the ONE thing that must
  // happen on every entry into copy mode — rearming the keystroke arbiter — can't be
  // forgotten at any of the half-dozen places that set it (wheel, drag-select, touch,
  // the probe, the toolbar pill, the server's mode push).
  // The prose layer's regions and gates (prose-classify.js screenGate / paneRegions), from
  // tmux's layout: the PANE's alternate screen, mouse request and program — never xterm's own
  // modes, which describe tmux's client (always on the alternate screen, and asking for the
  // mouse whenever tmux's `mouse` option is on). Split tmux panes are regions of their own,
  // each with its own gate. No layout yet: one region, whose mouse answer falls back to
  // xterm's mode (under tmux that keeps the screen monospace until the layout arrives).
  _prosePlan() {
    const l = this.layout;
    const t = this.terminal;
    // Another window's picture in this terminal (a hover preview, the optimistic paint of a
    // switch): planned as that window's, until the real screen is back.
    if (this._pictureOf) {
      return capturePlan({ cols: t?.cols || 0, rows: t?.rows || 0, layer: this._proseLayerData(), app: this._appOfWindow(this._pictureOf.windowId) });
    }
    const w = l && (l.windows || []).find((x) => x.id === l.activeWindowId);
    const panes = w?.panes || [];
    const activeId = l?.activePaneId || panes.find((x) => x.active)?.id;
    const active = panes.find((x) => x.id === activeId) || null;
    const app = typeof l?.activePaneApp?.key === 'string' ? l.activePaneApp.key : null;
    const gateOf = (p) => {
      const isActive = !p || p.id === activeId;
      return screenGate({
        rectSelect: isActive ? l?.activePaneRectSelect === true : p.rectSelect === true,
        altScreen: isActive ? l?.activePaneAltScreen === true : p.altScreen === true,
        mouse: isActive ? programWantsMouse(l, t?.modes?.mouseTrackingMode) : p.mouseAny === true,
        app: isActive ? app : null,
        command: typeof p?.command === 'string' ? p.command : null,
        override: monoOverride(l?.sequenceGroups, { app: isActive ? app : null, command: p?.command }),
        gate: proseMode.gate(),
      });
    };
    const info = {
      layout: !!l, pane: activeId || null, panes: panes.length, app,
      appSource: typeof l?.activePaneApp?.source === 'string' ? l.activePaneApp.source : null,
      command: typeof active?.command === 'string' ? active.command : null,
      alt: l?.activePaneAltScreen === true, mouse: programWantsMouse(l, t?.modes?.mouseTrackingMode),
      copy: !!this._inCopyMode || !!l?.activePaneInMode,
      rect: l?.activePaneRectSelect === true,
      prose: isProseProgram({ app, command: active?.command ?? null }),
      gate: proseMode.gate(),
    };
    const regions = paneRegions(panes, { cols: t?.cols || 0, rows: t?.rows || 0, gateOf })
      || [{ left: 0, top: 0, width: t?.cols || 0, height: t?.rows || 0, gate: gateOf(active) }];
    return { regions, info };
  }

  _appOfWindow(windowId) {
    return this.manager?.appOfWindow?.(windowId) ?? captureAppOf([this.layout], { windowId });
  }

  _proseLayerData() { return this.manager?.applicationsLayer?.() || this.layout?.sequenceGroups || null; }

  // This terminal now holds a picture of window `windowId` (null: its own screen again).
  showPicture(windowId) {
    this._pictureOf = windowId ? { windowId, at: Date.now() } : null;
    this.prose?.refresh();
  }

  get inCopyMode() { return this._inCopyMode; }
  set inCopyMode(v) {
    const on = !!v;
    if (on && !this._inCopyMode) this._copyArbiter?.reset();
    this._inCopyMode = on;
    this._live?.render();
    this._capture?.render();
    this.prose?.refresh();
    // When this was last decided here. _syncCopyModeFromLayout uses it to tell a
    // layout that hasn't caught up yet from one that is correcting us.
    this._modeSetAt = Date.now();
  }

  // Reconcile the copy-mode flag with tmux's own #{pane_in_mode}, which rides
  // every layout push. Most of the flag's writers are optimistic (wheel, drag,
  // touch, the paste path), and tmux can leave copy mode without telling anyone
  // — `q`, a `y` that copies-and-cancels, Enter, a mouse copy, or the ssh console
  // sharing the session. Nothing used to close that gap, so the flag could sit
  // stale-true indefinitely, and every wheel notch or paste while it did aimed a
  // copy-mode-only command at a pane in normal mode.
  _syncCopyModeFromLayout() {
    const truth = !!this.layout?.activePaneInMode;
    if (truth === this._inCopyMode) return;
    if (!layoutModeWins(this._modeSetAt, Date.now())) return;
    this.inCopyMode = truth;
    // Left copy mode without us asking: keys the arbiter is still holding for a
    // verdict belong at the prompt now (same rule as the server's mode push).
    if (!truth && this._copyArbiter?.held) this._copyArbiter.flush('typing');
  }

  // Images into this terminal by the browser's OWN paste (Edit ▸ Paste, a context
  // menu) and by dropping image files on it — the Ctrl/Cmd+V key path is in the
  // key handler. Text pastes and non-image drops are left alone (xterm handles
  // text; a dropped non-image has nowhere to go). Capture phase, so this sees the
  // paste before xterm's textarea handler, which would ignore it.
  _bindImagePaste(el) {
    if (!el?.addEventListener) return;
    const paste = (images) => globalThis.splitManager?.pasteImages?.(images, this);
    el.addEventListener('paste', (e) => {
      const images = imagesFromDataTransfer(e.clipboardData);
      if (!images.length) return;
      e.preventDefault();
      e.stopPropagation();
      paste(images);
    }, true);
    el.addEventListener('dragover', (e) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    el.addEventListener('drop', (e) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      const images = imagesFromDataTransfer(e.dataTransfer);
      if (images.length) paste(images);
      else globalThis.splitManager?.showNotice?.('Only images (PNG, JPEG, GIF, WebP) can be dropped on a terminal.');
    });
  }

  init() {
    // Create terminal
    this.terminal = new Terminal({
      cursorBlink: true,
      // This browser's pick (font-size.js), else the default.
      fontSize: loadFontSize() ?? FONT_SIZE_DEFAULT,
      // The WebGL renderer rasterizes each glyph through the browser's canvas,
      // which falls back per-character across THIS list (and then system fonts).
      // The old stack was Mac-only (Menlo/Monaco/Courier New); on a Linux client
      // none resolve, so symbol/box-drawing glyphs Claude emits (●, ⎿, ✓, tree
      // rules) landed on a fallback that lacks them and rendered as broken boxes.
      // The stack (font-family.js DEFAULT_STACK) leads with the bundled Monaspace
      // Argon (Latin only), then DejaVu Sans Mono for the symbols, and keeps the Mac fonts + a Noto symbol fallback so coverage is broad on every
      // client; a face picked in the 🖱 menu goes in FRONT of it, never instead.
      fontFamily: fontStack(loadFontFamily()),
      // Correct wcwidth for modern Unicode (default tables are v6, which mis-measure
      // some of those same symbols → a width-2 glyph clipped into one cell reads as
      // garbage). Activated after loadAddon below.
      allowProposedApi: true,
      // Colour theme, glyph weight, letter spacing — the view profile's picks
      // (term-theme.js). Soft by default.
      ...lookOptions(),
      scrollback: 0, // tmux handles scrollback via copy mode
      // Required by the mouse-mode toggle, not a Mac preference. xterm's one way
      // to say "this press is a selection, not a mouse report" is a modifier —
      // shift on Windows/Linux, but option on a Mac ONLY if this option is on
      // (SelectionService.shouldForceSelection). Without it there is no forced
      // selection on a Mac at all. It also restores the ⌥-drag-to-select that
      // every native terminal offers over a mouse-grabbing program.
      macOptionClickForcesSelection: true,
      // macOptionIsMeta stays off: it would turn BOTH Option keys into Meta and take
      // away é, ü … The left Option sends Alt in the key handler instead (option-alt.js).
    });

    // Unicode 11 width tables — must load BEFORE the first write so wide glyphs
    // (geometric shapes, box-drawing, emoji) are measured correctly and don't clip.
    try {
      this.terminal.loadAddon(new Unicode11Addon());
      this.terminal.unicode.activeVersion = '11';
    } catch (e) {
      console.warn('Unicode11 addon not supported:', e);
    }

    // Add fit addon
    this.fitAddon = new FitAddon();
    this.terminal.loadAddon(this.fitAddon);
    // A tmux window bigger than this view: the chip, panning, Show all. Every fit
    // passes through it, so Show all can hold the terminal to the window's size.
    this._pan = new PanView(this);
    // "Live ↓" over the terminal while it is scrolled back or panned (back-to-live.js).
    this._live = new LiveButton(this, { touch: () => isCoarsePointer() || !!globalThis.tmuxToGoHost });
    // "Find in capture" over the terminal while a host's find searches its screen
    // (capture-button.js): the reader chord's path, so the tip names the chord.
    this._capture = new CaptureButton(this, {
      touch: () => isCoarsePointer() || !!globalThis.tmuxToGoHost,
      tip: `Open this window's buffer as a read-only capture (${chord('R')}), and find in it`,
    });
    this.terminal.onResize(() => { this._live?.render(); this._capture?.render(); });
    const fitOnce = this.fitAddon.fit.bind(this.fitAddon);
    this.fitAddon.fit = () => {
      // A collapsed box (a host's web view kept off screen, a frame shrunk to
      // nothing) is no size to fit to: xterm would cut its buffer to 2x1 and the
      // screen come back garbled. Keep the size it has (resize-settle.js saneSize).
      const p = this.fitAddon.proposeDimensions?.();
      if (p && !saneSize({ columns: p.cols, rows: p.rows })) return;
      fitOnce(); this._pan?.capDims();
    };

    // Open terminal
    const container = this.terminalEl;
    this.terminal.open(container);
    this._cursorAwake(true);
    // A tap or click after a quiet spell probes this region's link at once (link-health.js
    // touched): the idle probe is rare now (one region per page, 30 s on cellular).
    container.addEventListener('pointerdown', () => this.noteTouch(), { capture: true, passive: true });
    this._bindImagePaste(container);
    // A native host that supplies the keyboard (host bridge hostInput): the page
    // then never focuses this terminal by itself (host-input.js).
    this._unbindHostInput = bindTerminal(this.terminal);

    // Pinned finds, drawn over this region's screen in their own colours, and
    // the find in progress when this region is the one being searched. Both
    // come from the SplitManager (one pin set, one find); until it hands them
    // over there is nothing to draw.
    this.highlights = new HighlightLayer(this.terminal, () => {
      const pins = this.pinSet?.matchers() || [];
      const active = this.activeFindMatchers?.() || [];
      return active.length ? pins.concat(active) : pins;
    }, { prose: () => this.prose });

    // Renderer choice — the crux of the glyph-rendering bug. xterm's WebGL renderer
    // rasterizes glyphs into its own texture atlas and does NOT fall back to the
    // browser's system fonts for codepoints the configured fontFamily lacks: a glyph
    // missing from every listed font renders as tofu / a wrong shape. That's why the
    // SAME Mac shows Claude's symbols (●, ⎿, ✓, box rules…) correctly in Terminal.app
    // over ssh — the OS supplies them from Apple Symbols / a system fallback — but the
    // browser terminal did not: WebGL never reached that fallback.
    //
    // xterm's DEFAULT (DOM) renderer draws through normal browser text layout, which
    // DOES do full native font fallback — the same mechanism Terminal.app benefits
    // from — so those glyphs resolve on every client regardless of which fonts happen
    // to be installed. Correctness beats the WebGL throughput here, so we default to
    // the DOM renderer and make WebGL strictly opt-in (StateStore renderer.webgl)
    // for anyone who wants the GPU path and has a font stack that covers their glyphs.
    //
    // Because it is opt-in, the addon is fetched with a dynamic import() rather
    // than a static one at the top of the file: at 104 KB it was the largest
    // thing every page load downloaded for a renderer almost nobody enables.
    // The importmap entry in index.html resolves import() identically.
    //
    // Deliberately NOT awaited. init() is called from the constructor, so it
    // cannot be async, and everything below this block — fit, focus, the resize
    // observer, input handling — must be wired synchronously. xterm accepts an
    // addon on an already-open terminal, so the DOM renderer simply draws until
    // the fetch lands and WebGL takes over.
    //
    // A stored preference wins; the server's --enable-webgl only seeds clients
    // that have never chosen. (Before that seed existed the flag was read by
    // nothing, so it advertised a renderer it could not select.)
    const rendererPrefs = stateStore.section('renderer');
    const wantsWebgl = rendererPrefs.webgl === undefined
      ? (typeof window !== 'undefined' && window.tmuxtogo_webgl === true)
      : rendererPrefs.webgl === true;
    this._wantsWebgl = wantsWebgl;
    // The prose font (item 278, prose-layer.js): prose rows in the system UI font while
    // Terminal > Text is Smart. DOM renderer only; the gate is the active pane's program.
    this.prose = attachProse(this.terminal, {
      webgl: () => !!this._wantsWebgl || !!this._webgl,
      plan: () => this._prosePlan(),
    });
    // The prose layer's paint for what is shown has run: part of a settled landing.
    this.prose.onSettle?.(() => this._pokeLanding());
    if (wantsWebgl) {
      import('@xterm/addon-webgl')
        .then(({ WebglAddon }) => { this._webgl = new WebglAddon(); this.terminal.loadAddon(this._webgl); })
        .catch((e) => console.warn('WebGL addon not supported:', e));
    }

    // Fit terminal and focus (only the focused view — see _takeKeyboard)
    this.fitAddon.fit();
    this._takeKeyboard();
    // The face may not be loaded at the instant xterm measured its cell — the
    // bundled default is a web font — so refit once it is.
    this._refitWhenFontLoads();

    // Setup resize observer. xterm refits every frame; tmux hears once the size
    // settles (resize-settle.js).
    this._resizeSettle = new ResizeSettle(() => this._dims(), () => this.sendResize(),
      { repaint: () => this.refreshClient() });
    this.resizeObserver = new ResizeObserver(() => {
      this.fitAddon.fit();
      this._resizeSettle.changed();
    });
    this.resizeObserver.observe(container);
    // The host's first view applied (size-hold.js): tmux hears this terminal's size from the
    // layout that view put up, never from the guess before it. That layout may still be settling
    // (the pinned bar the view hides leaves in a later frame), so the size goes the way every box
    // change does: refit now, sent once it holds still (resize-settle.js), and a box change on the
    // way only moves that on.
    this._unholdSize = sizeHold.onRelease(() => {
      if (this.destroyed || !this._resizeSettle) return;
      try { this.fitAddon?.fit(); } catch (e) { /* a box mid-teardown */ }
      this._resizeSettle.changed();
    });

    // Setup input handling
    this.encoder = new TextEncoder();

    // Start watching which Option key is down now, before the first press needs it.
    optionHeld();

    // Intercept arrow keys and control chars to ensure correct sequences
    this.terminal.attachCustomKeyEventHandler((ev) => {
      // Only handle keydown events
      if (ev.type !== 'keydown') return true;

      // (Ctrl+Alt+W sidebar toggle is a global shortcut owned by the bootstrap /
      // split manager so it works regardless of which unit/pane has focus.)

      // Allow Cmd+C / Ctrl+C to copy selected text. Exclude the Option/Alt variant:
      // Ctrl/Cmd+Option+C is the "new window" global chord (owned by SplitManager),
      // not a copy — without the !altKey guard a Control+Option+C with no selection
      // fell through here and was sent to the pane as a bare Ctrl+C, interrupting
      // the foreground job and stealing the shortcut.
      if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && ev.key === 'c') {
        const selection = this.terminal.getSelection();
        if (selection) {
          // Into the copy-buffer ring, which also puts it on the system clipboard
          // (execCommand fallback covers plain-HTTP LAN access). Copying twice
          // without pasting in between keeps BOTH — see copy-buffers.js.
          copyBuffers.copy(selection);
          // Clear the highlight once copied — and with it the anchor, since the
          // next selection will be a new gesture with an anchor of its own.
          this.terminal.clearSelection();
          this._selAnchor = null;
          // Deliberately STAY in copy-mode after copying: you often want to copy
          // several regions in a row (e.g. to paste into different windows) without
          // re-entering the scrollback each time. Paste is what drops you back to
          // normal mode (see the V handler) — copy no longer does.
          return false; // Handled
        }
        // No selection - let it pass through as Ctrl+C (interrupt)
        return true;
      }

      // Allow Cmd+V / Ctrl+V to paste
      if ((ev.metaKey || ev.ctrlKey) && ev.key === 'v') {
        ev.preventDefault(); // Prevent browser's native paste
        // The host's compose bar takes pastes first (bridge feature `compose`).
        if (globalThis.splitManager?._pasteToHost?.(null)) return false;
        // If the pane is in tmux copy/view mode, pasted bytes would be swallowed as
        // copy-mode key commands instead of inserted at the prompt. Drop back to
        // normal mode FIRST — this send rides the same serialized ws ahead of the
        // (async, clipboard-gated) paste, so copy mode is already gone when it lands.
        // The exit is harmless when the pane turns out NOT to be in copy mode: the
        // server exits the mode idempotently (`copy-mode -q`), which matters because
        // this flag is only ever as fresh as the last layout push.
        if (this.inCopyMode) this.exitCopyMode();
        // read(), not readText(), where the browser has it: a clipboard holding
        // only an IMAGE (a screenshot) is pasted as an uploaded file's path, which
        // is how Claude Code takes an image through a terminal (image-paste.js).
        readClipboardForPaste().then(({ text, image }) => {
          if (image) { globalThis.splitManager?.pasteImages?.([image], this); return; }
          // sendInput, not a hand-rolled frame: it chunks. A paste sent as ONE
          // Input message overflowed the server's per-message read buffer above
          // ~96KB of text, which drops the WebSocket and takes the pane's tmux
          // client with it ([lost tty]), and `String.fromCharCode(...bytes)` blew
          // the stack on a large paste before it even got that far.
          if (text) this.sendInput(text);
          // The SYSTEM CLIPBOARD is what gets pasted, always — the ring chooses
          // what is in it, it never substitutes for it. Telling the ring what just
          // went out does two things: it marks the focused buffer as used (so the
          // next copy reuses that slot instead of growing the list), and it adopts
          // text that came from outside tmuxtogo, so the panel can never point at a
          // buffer that is not what ⌘V just delivered.
          copyBuffers.pasted(text);
        }).catch(err => {
          console.warn('Failed to paste:', err);
        });
        return false; // Handled
      }

      // Left Option sends Alt on a Mac (option-alt.js; Settings > Terminal): ESC + the key's
      // base character, worked out from ev.code, never from ev.key (that is the composed `ƒ`
      // or `Dead`). preventDefault stops the composed character and a dead key (Option+E)
      // from starting. Sent through xterm's own input path, as typing, so copy mode, a
      // borrowed preview and a panned view treat it like any other key.
      // (The setting and the platform are read only for a key with Alt down.)
      const altBytes = ev.altKey
        ? leftOptionBytes(ev, optionHeld(), { enabled: loadLeftOptionAlt(), mac: leftOptionApplies() })
        : null;
      if (altBytes) {
        ev.preventDefault();
        this.terminal.input(altBytes, true);
        return false;
      }

      // Map arrow keys to CSI sequences (ESC [ A/B/C/D)
      // Using CSI instead of SS3 for better compatibility.
      // Modifiers are part of the mapping, not dropped: an earlier version keyed
      // on ev.key alone, which turned Option+→ (word jump) into a plain →.
      const seq = arrowSequence(ev, IS_MAC);
      if (seq) {
        // Send raw CSI sequence
        const binary = String.fromCharCode(...[...seq].map(c => c.charCodeAt(0)));
        this.sendMessage(MSG.Input, btoa(binary));
        return false; // Prevent xterm.js default handling
      }

      // Handle Ctrl+N (down) and Ctrl+P (up) for fzf navigation
      if (ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        const ctrlMap = {
          'n': '\x0e', // Ctrl+N = 0x0e = 14
          'p': '\x10', // Ctrl+P = 0x10 = 16
          'j': '\x0a', // Ctrl+J = newline
          'k': '\x0b', // Ctrl+K
        };
        const key = ev.key.toLowerCase();
        if (ctrlMap[key]) {
          const binary = String.fromCharCode(ctrlMap[key].charCodeAt(0));
          this.sendMessage(MSG.Input, btoa(binary));
          return false;
        }
      }

      return true; // Let xterm.js handle other keys
    });

    // The selection guard's primary trigger: entering copy mode can wipe a drag's
    // selection, and this fires in the same tick as that wipe — early enough to put
    // it back before the pane repaints under the anchor. See _guardSelection.
    this.terminal.onSelectionChange(() => this._onSelectionChange());

    // Resizing repaints the LAST selection rectangle even when there is no longer a
    // selection to repaint — see _clearGhostSelection for what that leaves on screen.
    this.terminal.onResize(() => this._clearGhostSelection());
    // A reflow (cols or rows really changed — xterm fires onResize only then) means
    // tmux redraws the pane, so xterm's selection coordinates now cover other text:
    // dismiss it, its handles and the touch bubble. tmux's own copy-mode selection is
    // the server's and is not touched.
    this.terminal.onResize(() => this._dismissSelectionOnReflow());
    // The chip keeps off the cursor's rows, and follows the terminal's size.
    this.terminal.onCursorMove(() => { if (this._pan?.larger) this._pan.render(); });
    this.terminal.onResize(() => this._pan?.render());
    // The focused terminal's cols x rows go in the host's state (find keeps the terminal's
    // size, find-keep.js; tmuxtogo-ios item 245): a host's test waits on it.
    this.terminal.onResize(() => {
      if (this.manager?.focusedUnit && this.manager.focusedUnit !== this) return;
      try { globalThis.dispatchEvent?.(new globalThis.Event('tmuxtogo-term-resized')); } catch { /* no window */ }
    });

    // xterm fires onUserInput just before onData for what the person (or the host's input)
    // typed, and not for its own replies to the server's queries: those are marked, so a
    // reply is never kept across a socket reopen (link-driven.js createOutbox).
    this._userInputNext = false;
    const core = this.terminal._core?.coreService;
    const tellsUserInput = typeof core?.onUserInput === 'function';
    if (tellsUserInput) core.onUserInput(() => { this._userInputNext = true; });
    this.terminal.onData((data) => {
      const reply = tellsUserInput && !this._userInputNext;
      this._userInputNext = false;
      if (!reply) this._cursorAwake(true);
      // While a hover preview borrows this terminal, the screen shows ANOTHER
      // window but keyboard focus (and this handler) still belong to the region's
      // real, hidden one. Sending would type into a window the user can't see —
      // the preview badge marks the screen as borrowed, so honor it for input too.
      if (this._previewHold) return;
      // Typing puts a panned view back on the cursor. The server does this too on
      // the Input it receives (view.go unpanOnInput), but a key the copy-mode
      // arbiter holds sends nothing yet — and host input (the bridge's key, text,
      // paste) all arrives here, so this is the one place that covers every kind.
      this._followIfPanned();
      // In copy mode a keystroke is ambiguous: a command, or someone typing at a
      // pane they forgot was scrolled up. The arbiter decides (see copy-mode.js) and
      // owns the send when it takes the keys.
      if (!reply && this.inCopyMode && this._copyArbiter.handle(data)) return;
      this.sendInput(data, { reply });
    });

    // Drag handles at the ends of a selection (selection-handles.js).
    this._setupSelectionHandles();

    // Setup touch/scroll handling for copy mode
    this.setupTouchHandling();

    // Click-to-focus + drag-to-select with edge auto-scroll
    this.setupMouseSelection();

    // Connect WebSocket
    this.connect();
  }

  setupTouchHandling() {
    const container = this.terminalEl;
    const swipe = new TouchScroll();

    // Touch: a one-finger swipe over the terminal scrolls IT, never the page.
    //
    // It used to be a passive listener that scrolled tmux itself — and only in
    // 'buffer' mode. Passive meant it could not stop the browser, so iOS Safari
    // scrolled (or rubber-banded) the page under the finger instead; and 'app'
    // mode returned early, which is every pane once tmux has `mouse on` (xterm
    // then sees mouse tracking everywhere), so a swipe did nothing at all. Now the
    // swipe becomes wheel steps through the wheel's own path below, so touch gets
    // whatever a wheel would: tmux history, the program, or the auto+ probe.
    // touch-action stops the browser claiming the gesture for a pan or zoom; a
    // tap still focuses and raises the keyboard (only touchmove is cancelled).
    // Two fingers are classified once as a pan or a pinch (terminal-pan.js). A pan
    // moves this view's crop of a tmux window bigger than it (pan-chip.js); with a
    // window that fits, it pans the PAGE as before: the on-screen keyboard covers
    // the bottom of the page without resizing it, and this is how the part it
    // hides is reached (by hand with scrollBy, because touch-action: none also
    // stops the browser's own two-finger pan). A pinch changes the text size, in
    // steps that each need a large movement.
    const pan = new TwoFingerGesture();
    // Two-finger swipes (two-finger-swipe.js; a host that asked for them): the same two
    // fingers, read as a feed of windows (vertical) or a step through the host's options
    // (horizontal) instead of a pan of the page.
    const swiper = new TwoFingerSwipe();
    const swipeSize = () => { const r = container.getBoundingClientRect(); return { w: r.width, h: r.height }; };
    const swipesOn = () => this.manager?.swipeEnabled === true && !this._pan?.larger;
    const pts = (e) => Array.from(e.touches, (t) => ({ x: t.clientX, y: t.clientY }));
    container.style.touchAction = 'none';
    // iOS Safari and WKWebView zoom the page on a pinch through their own gesture
    // events, whatever touch-action says; the pinch here is ours.
    for (const t of ['gesturestart', 'gesturechange']) {
      container.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    }
    // No iOS text-selection magnifier or callout over the terminal: a long-press
    // here is ours (below), not the browser's.
    container.style.webkitUserSelect = 'none';
    container.style.webkitTouchCallout = 'none';

    // Long-press to select (touch-select.js). Hold still HOLD_MS, then drag; the
    // finger lifting shows a [Copy] [Paste] bubble, because only a tap may write
    // the clipboard in Safari. A hold that never moves selects the word under it.
    // `tap`: this touch is still a tap — one finger that has not moved past the
    // slop and has not become a hold.
    // `inTarget`: the touch went down on the cursor's tap target (cursor-tap.js; only while
    // the host asked for cursor taps): a bigger wobble stays a tap and scrolls nothing.
    const hold = { timer: null, x0: 0, y0: 0, active: false, moved: false, tap: false,
                   lastX: 0, lastY: 0, edgeTimer: null, edgeDir: 0, anchor: null, inTarget: false };
    const cancelHold = () => { clearTimeout(hold.timer); hold.timer = null; };
    const stopEdge = () => { clearInterval(hold.edgeTimer); hold.edgeTimer = null; hold.edgeDir = 0; };

    // Who owns the fingers (touch-scroll.js FingerRoute): a one-finger scroll a
    // second finger lands on is SPENT, never a pan — a pan holds this client's crop
    // of a bigger window off the cursor, and new output then lands out of view.
    const route = new FingerRoute();
    // End the gesture now, whatever the fingers do next: nothing a touch started
    // (a scroll, a pan, a hold-select and its edge-scroll timer, the mouse
    // swallow) may outlive it. For a lost touchend/touchcancel — the page blurred
    // or hidden, the host's profile changed, the terminal resized mid-drag.
    const cancelGesture = () => {
      const wasHolding = hold.active;
      this._touchHolding = false;
      swipe.end();
      pan.end();
      swiper.reset();
      this._swipeAbort();
      this._pan?.endPan();
      cancelHold();
      stopEdge();
      route.cancel();
      untrack();
      hold.tap = false;
      hold.inTarget = false;
      if (wasHolding) {
        hold.active = false;
        this._touchHolding = false;
        this._suppressMouseUntil = performance.now() + 700;
        this._touchSelectEnd(hold.lastX, hold.lastY);
      }
    };
    this.cancelTouchGesture = cancelGesture;
    this._holdActive = () => hold.active;

    container.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      const n = e.touches.length;
      const mode = route.down(n, { moved: n > 1 && !hold.tap, t: performance.now() });
      swipe.start(t.clientY, mode === 'one' ? 1 : n);
      if (mode === 'two') {
        pan.start(pts(e)); swiper.start(pts(e), e.timeStamp);
        // Previews need fresh captures: ask now, so they are in by the time a step is made.
        if (swipesOn()) { try { this.captureCache?.request('all'); } catch (err) {} }
      } else { pan.end(); swiper.reset(); }
      cancelHold();
      if (mode === 'spent') { stopEdge(); hold.tap = false; return; }
      if (mode !== 'one') return;
      touchBubble.hide();
      hold.x0 = hold.lastX = t.clientX; hold.y0 = hold.lastY = t.clientY;
      hold.active = false; hold.moved = false; hold.tap = true;
      hold.inTarget = this.manager?.cursorTapEnabled === true && inTarget(this.cursorTargetNow(), t.clientX, t.clientY);
      hold.timer = setTimeout(() => {
        hold.timer = null;
        if (this._touchSelectStart(hold.x0, hold.y0)) {
          hold.active = true;
          hold.tap = false;
          this._touchHolding = true;
          swipe.end();                       // this finger selects now, it does not scroll
        }
      }, HOLD_MS);
    }, { passive: true });

    const onMove = (e) => {
      if (e.touches.length >= 2 || !route.one) {
        if (e.cancelable) e.preventDefault();   // no pinch-zoom of the page either
        // A spent touch (a finger added to a scroll, three fingers, the finger
        // left over from two) does nothing until every finger has lifted.
        if (!route.two || e.touches.length !== 2) return;
        hold.tap = false;
        cancelHold();
        swipe.end();
        const g = pan.move(pts(e));
        // Swipes take the two fingers when the host asked for them and there is no
        // cropped window to pan; a pinch stays a pinch.
        if (swipesOn() && pan.kind !== 'pinch') {
          const r = swiper.move(pts(e), e.timeStamp, swipeSize());
          if (r?.kind === 'swipe' && r.axis === 'v') this._swipeFeedMove(r);
          return;
        }
        if (g?.kind === 'pan' && !this._pan?.panBy(g.dx, g.dy)) this._panPage(-g.dx, -g.dy);
        else if (g?.kind === 'pinch' && g.step) this._pinchStep(g.step);
        return;
      }
      const t = e.touches[0];
      if (hold.active) {
        if (e.cancelable) e.preventDefault();
        hold.lastX = t.clientX; hold.lastY = t.clientY;
        if (!hold.moved) {
          hold.moved = true;
          // Now it is a real drag: freeze the pane in copy mode, so output arriving
          // meanwhile does not slide the text out from under the selection.
          if (!this.inCopyMode) this.enterCopyMode();
        }
        this._touchSelectTo(t.clientX, t.clientY);
        // Past the top or bottom edge: scroll for more, taking the selection along.
        // The same rule as a mouse drag (edgeScrollDir) — never on the first or
        // last row itself, or a drag along the top line scrolls it away — with a
        // deeper strip where the pane is flush with the screen edge, for a finger.
        const rect = container.getBoundingClientRect();
        const rowH = rect.height / Math.max(1, this.terminal?.rows || 1);
        const dir = edgeScrollDir(t.clientY, { top: rect.top, bottom: rect.bottom,
          viewportHeight: window.innerHeight, flushBand: touchFlushBand(rowH) });
        if (dir !== hold.edgeDir) {
          stopEdge();
          hold.edgeDir = dir;
          if (dir) hold.edgeTimer = setInterval(() => {
            this._scrollBuffer(dir < 0, 1);
            this._touchSelectTo(hold.lastX, hold.lastY);
          }, 150);
        }
        return;
      }
      if (hold.tap && (hold.inTarget ? !stillCursorTap(hold.x0, hold.y0, t.clientX, t.clientY)
        : movedPastSlop(hold.x0, hold.y0, t.clientX, t.clientY))) {
        hold.tap = false;
        cancelHold();
        // Past the cursor target's wobble: a real drag, which scrolls from here on.
        if (hold.inTarget) swipe.start(t.clientY, 1);
      }
      // A wobble on the cursor's target scrolls nothing (it would enter tmux copy mode).
      if (hold.inTarget && hold.tap) return;
      if (!swipe.active) return;
      const lines = swipe.move(t.clientY, e.touches.length);
      if (!swipe.active) return;
      // Not while it is still a tap: a cancelled touchmove makes the browser drop
      // the click it would have made of the tap, and a finger always jitters a
      // little. touch-action: none already keeps the page from moving.
      if (e.cancelable && !hold.tap) e.preventDefault();
      if (lines) this._touchWheel(lines, t.clientX, t.clientY);
    };

    const done = (e) => {
      // A tap focuses the view it landed on. Done here, not left to the click the
      // browser emulates from the tap: that click is unreliable (a jitter, a hold
      // timer, a DOM change under the finger can all lose it), and a tap that only
      // sometimes moves the focus between split views is worse than none.
      if (hold.tap && hold.timer && e && e.type === 'touchend' && e.touches.length === 0 && this._focusTapOnly(e)) {
        // A tap on the terminal without the focus while both terminals show: that focus move
        // and nothing else (worklist item 217, tap-keyboard.js tapMovesFocus).
        hold.tap = false;
      } else if (hold.tap && hold.timer && e && e.type === 'touchend' && e.touches.length === 0) {
        hold.tap = false;
        this.focus();
        // A tap that closed a panel over the terminal does only that (worklist item 177,
        // tap-keyboard.js tapAfterAside): no keyboard, no cursor tap, and the program does
        // not get it as a click.
        const closed = this.onTerminalMousedown ? this.onTerminalMousedown() === true : false;
        // A tap with a selection up only dismisses it, and a tap in copy mode
        // selects the word under the finger instead of leaving the mode (touch
        // only: the mouse keeps its own behavior). Taking the tap here means the
        // emulated mouse events that follow it are swallowed — they would clear
        // the selection themselves or, with auto+, leave copy mode.
        const ct = e.changedTouches?.[0];
        if (tapAfterAside(closed) === 'spent') {
          if (e.cancelable) e.preventDefault();
          this._suppressMouseUntil = performance.now() + 700;
        } else if (this._touchTap(ct)) {
          if (e.cancelable) e.preventDefault();
          this._suppressMouseUntil = performance.now() + 700;
        } else if (ct && tapGoesTo({ onTarget: hold.inTarget, layout: this.layout, trackingMode: this.terminal?.modes?.mouseTrackingMode }) === 'cursorTap'
          && this.manager?.requestCursorTap?.(ct.clientX, ct.clientY)) {
          // A tap on the cursor (cursor-tap.js): the host raises its keyboard and shows its
          // edit menu with Paste there, also over a program that asked for the mouse. The
          // emulated click is the program's no more (it is not sent on as a click either).
          if (e.cancelable) e.preventDefault();
          this._suppressMouseUntil = performance.now() + 700;
        } else if (tapRaisesKeyboard({ tap: true, layout: this.layout, trackingMode: this.terminal?.modes?.mouseTrackingMode })) {
          // The program asked for no mouse: the tap raises the host's keyboard (a plain
          // browser has no host and does nothing here).
          this.manager?.requestRaiseKeyboard?.();
        }
      }
      swipe.end();
      cancelHold();
      stopEdge();
      if (!e || e.touches.length === 0) hold.inTarget = false;
      if (!e || e.touches.length < 2) {
        pan.end(); this._pan?.endPan();
        // The lift ends a swipe (a cancelled touch abandons it).
        const r = swiper.end(swipeSize());
        if (r && e && e.type === 'touchend' && swipesOn()) {
          if (r.axis === 'v') { this._swipeFeedEnd(r); if (r.steps) this.manager?.swipeStepped?.(this); }
          else if (r.steps) this.manager?.requestSwipe?.(r.dir, 'terminal');
        } else this._swipeAbort();
      }
      route.up(e ? e.touches.length : 0);
      if (!e || e.touches.length === 0) this._touchHolding = false;
      if (hold.active) {
        hold.active = false;
        this._touchHolding = false;
        // The lift must not turn into an emulated click: that would hand the press
        // to the program or start a new selection, clearing this one.
        if (e?.cancelable) e.preventDefault();
        // …and browsers send one anyway around a long press (Chromium does, as a
        // mousedown/mouseup pair), which reaches xterm and clears the selection.
        // Emulated mouse events are swallowed during the hold and a moment after.
        this._suppressMouseUntil = performance.now() + 700;
        this._touchSelectEnd(hold.lastX, hold.lastY);
      }
    };
    // A touch keeps its ORIGINAL target for the whole gesture, and xterm's DOM
    // renderer replaces a row's nodes when it redraws it — a selection does. Once
    // the node under the finger is detached, its events no longer reach the
    // container at all: the drag and the lift were simply lost. So the gesture is
    // also followed on the touched node itself (listeners on a detached node still
    // run), each event handled once whichever listener sees it first.
    const seen = new WeakSet();
    const once = (fn) => (e) => { if (seen.has(e)) return; seen.add(e); fn(e); };
    const moveOnce = once(onMove);
    const doneOnce = once((e) => { untrack(); done(e); });
    let tracked = null;
    const untrack = () => {
      if (!tracked) return;
      tracked.removeEventListener('touchmove', moveOnce);
      tracked.removeEventListener('touchend', doneOnce);
      tracked.removeEventListener('touchcancel', doneOnce);
      tracked = null;
    };
    container.addEventListener('touchstart', (e) => {
      untrack();
      if (e.target === container || !e.target?.addEventListener) return;
      tracked = e.target;
      tracked.addEventListener('touchmove', moveOnce, { passive: false });
      tracked.addEventListener('touchend', doneOnce, { passive: false });
      tracked.addEventListener('touchcancel', doneOnce, { passive: false });
    }, { passive: true });
    container.addEventListener('touchmove', moveOnce, { passive: false });
    container.addEventListener('touchend', doneOnce, { passive: false });
    container.addEventListener('touchcancel', doneOnce, { passive: false });
    // The swallow itself: capture phase on the container, ahead of xterm and of
    // the mouse-selection handler (registered later, so this one runs first).
    const swallow = (e) => {
      // Chromium sends it while the finger is still down, as soon as it
      // recognises the long press — so for the whole hold, and a moment after.
      if (!this._touchHolding && performance.now() >= (this._suppressMouseUntil || 0)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // Chromium also never sends the touchend for a long press it turned into
      // mouse events — the emulated release IS the lift there. (iOS sends a real
      // touchend first, which has already ended the hold by now.)
      if (hold.active && (e.type === 'mouseup' || e.type === 'click')) done(null);
    };
    for (const t of ['mousedown', 'mouseup', 'click', 'contextmenu']) container.addEventListener(t, swallow, true);

    // Endings that never reach the terminal as a touchend or touchcancel.
    const onHide = () => { if (document.visibilityState === 'hidden') cancelGesture(); };
    window.addEventListener('blur', cancelGesture);
    window.addEventListener('pagehide', cancelGesture);
    document.addEventListener('visibilitychange', onHide);
    const resized = this.terminal.onResize(() => { if (route.mode !== 'idle') cancelGesture(); });
    this._releaseTouch = () => {
      window.removeEventListener('blur', cancelGesture);
      window.removeEventListener('pagehide', cancelGesture);
      document.removeEventListener('visibilitychange', onHide);
      try { resized?.dispose?.(); } catch (e) {}
    };

    // Mouse wheel for desktop scroll -> copy mode. The effective behavior ('app'
    // = let xterm forward the wheel to the program; 'buffer' = scroll tmux
    // history) depends on this.scrollMode — see _resolveWheel / _resolveScroll.
    this._wheelArrows = new WheelArrows();
    this.terminal.attachCustomWheelEventHandler((event) => {
      const lines = Math.max(1, Math.floor(Math.abs(event.deltaY) / 50));
      if (this._resolveWheel(event, lines) === 'app') {
        return this._appWheel(event);   // to the program: a mouse report, or arrows
      }
      // Buffer behavior: wheel-up enters copy mode (entering history); then the
      // tmux scroll follows the wheel direction. The scroll itself enters it
      // (ScrollUp: `copy-mode -e`), so scrolling back to the bottom leaves it and
      // the pane is live again — a plain `copy-mode` here stayed in it at the
      // bottom, frozen for every client, with no way out a phone could see.
      if (event.deltaY < 0 && !this.inCopyMode) this.inCopyMode = true;
      if (this.inCopyMode) {
        // Wheel up (deltaY < 0) = older history; down = newer.
        this._scrollBuffer(event.deltaY < 0, lines);
        return false; // Prevent default scroll
      }
      // Not in copy mode + wheel-down: nothing to scroll here, so it goes on to
      // the program as any other wheel would.
      return this._appWheel(event);
    });
  }

  // The wheel goes to the program. When the program takes mouse reports, xterm
  // sends it one (true: hand it on). Otherwise it becomes arrow keys, counted as
  // xterm 5 counted them (wheel-arrows.js) and sent from here: false, so xterm's
  // own one-arrow-per-event conversion never runs.
  _appWheel(event) {
    const t = this.terminal;
    if (WHEEL_REPORTED.has(t?.modes?.mouseTrackingMode)) return true;
    const screen = this._xtermScreen();
    const rowHeight = screen && t.rows ? screen.offsetHeight / t.rows : 0;
    const n = this._wheelArrows.lines(event, rowHeight, {
      scrollSensitivity: t.options.scrollSensitivity ?? 1,
      fastScrollSensitivity: t.options.fastScrollSensitivity ?? 5,
      rows: t.rows,
    });
    if (!n) return false;
    t.input(arrowRun(n, !!t.modes?.applicationCursorKeysMode), true);
    event.preventDefault();
    event.stopPropagation();
    return false;
  }

  // A finger tap that is not a plain click. Returns true when it was taken here.
  //   a page (xterm) selection up  -> it is dismissed, nothing else changes;
  //   tmux copy mode, no page selection -> tmux clears ITS selection if it has one,
  //     else selects the word at the cell (TmuxCopyTap), and copy mode stays on.
  // Normal mode with nothing selected is not ours: the click goes on to the program.
  _touchTap(touch) {
    const t = this.terminal;
    if (!t) return false;
    if (t.hasSelection?.()) {
      this._dropSelection();
      try { touchBubble.hide(); } catch (e) {}
      return true;
    }
    if (!this.inCopyMode || !touch) return false;
    const cell = this._cellAtPoint(touch.clientX, touch.clientY, { drawn: true, floor: true });
    if (!cell) return false;
    const col = cell.x;
    const row = cell.y - (t.buffer?.active?.viewportY || 0);
    // The cell is the window's; tmux wants the pane's.
    const l = this.layout;
    const w = l && (l.windows || []).find((x) => x.id === l.activeWindowId);
    const p = w && ((w.panes || []).find((x) => x.id === l.activePaneId) || (w.panes || []).find((x) => x.active));
    const pc = col - (p?.left || 0), pr = row - (p?.top || 0);
    if (p && (pc < 0 || pr < 0 || pc >= p.width || pr >= p.height)) return true;   // another pane
    this.sendMessage(MSG.TmuxCopyTap, `${pc},${pr}`);
    return true;
  }

  // The cursor's tap target now (cursor-tap.js), in client coordinates, or null: none while
  // a selection is up, in copy mode, with the cursor hidden by the program (?25l) or off the
  // shown screen. A program that asked for the mouse keeps it (item 174: Claude Code parks
  // the cursor after its input and tracks the mouse); only taps off the target are its clicks.
  // The line to the cursor's right joins it while the window's stoplight says it accepts
  // input; it ends at the active pane's edge.
  cursorTargetNow() {
    const t = this.terminal;
    if (!t || this.inCopyMode || t.hasSelection?.()) return null;
    const el = this._xtermScreen?.();
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const b = t.buffer?.active;
    let hidden = false;
    try { hidden = t._core?.coreService?.isCursorHidden === true; } catch (e) { /* no core */ }
    const cell = cursorCell({ box, cols: t.cols, rows: t.rows, cursorX: b?.cursorX, cursorY: b?.cursorY,
      baseY: b?.baseY, viewportY: b?.viewportY, hidden,
      xAt: proseXAt(this.prose) });
    if (!cell) return null;
    const l = this.layout;
    const id = l?.activeWindowId;
    const w = id ? (l.windows || []).find((x) => x.id === id) : null;
    const working = l?.allWorking && id && Object.prototype.hasOwnProperty.call(l.allWorking, id) ? l.allWorking[id] : (w?.working || '');
    const p = w && ((w.panes || []).find((x) => x.id === l.activePaneId) || (w.panes || []).find((x) => x.active));
    const right = p && t.cols ? box.left + ((p.left || 0) + p.width) * (box.width / t.cols) : null;
    return cursorTarget({ cell, box, accepting: acceptsInput(working), right });
  }

  // ---- long-press selection (touch) -------------------------------------------
  //
  // Written straight into xterm with terminal.select(), the way shift-click
  // extension is (_extendSelectionTo), so it works the same over a program that
  // grabs the mouse and never goes near the mouse-mode arbitration.

  // The hold fired at (x, y): select the word there. Returns false if there is no
  // terminal to select in.
  _touchSelectStart(x, y) {
    const t = this.terminal;
    // The character drawn under the finger (floor), not the nearest column boundary.
    const cell = this._cellAtPoint(x, y, { drawn: true, floor: true });
    if (!t || !cell) return false;
    const row = cell.y - (t.buffer?.active?.viewportY || 0);
    const w = wordAt(this._lineText(row), cell.x);
    this._dropSelection();
    this._restoringSelection = true;
    try { t.select(w.start, cell.y, w.end - w.start); } finally { this._restoringSelection = false; }
    // No remembered anchor: the first drag pivots on the word's far end
    // (extendAnchor's fallback), so dragging either way grows away from it.
    this._selAnchor = null;
    this._touchAnchor = null;
    return true;
  }

  // The finger is at (x, y) mid-drag.
  _touchSelectTo(x, y) {
    const t = this.terminal;
    if (!t) return;
    if (!t.hasSelection?.() && this._touchAnchor) {
      // Entering copy mode can wipe the selection (a mouse-protocol change — see
      // _guardSelection); rebuild it from the anchor.
      this._restoringSelection = true;
      try { t.select(this._touchAnchor.x, this._touchAnchor.y, 1); } finally { this._restoringSelection = false; }
      this._selAnchor = { ...this._touchAnchor };
    }
    if (this._extendSelectionTo(x, y, { drawn: true }) && this._selAnchor) this._touchAnchor = { ...this._selAnchor };
  }

  // The finger lifted. Offer to copy what is selected (to copy and paste it), or to paste when nothing is.
  _touchSelectEnd(x, y) {
    const offer = () => {
      const t = this.terminal;
      if (t && !t.hasSelection?.() && this._touchAnchor) this._touchSelectTo(x, y);
      const has = !!t?.getSelection?.();
      const items = [];
      if (has) items.push({ label: 'Copy', action: 'copy', onTap: () => this._touchCopy() });
      // With a selection, Paste would paste the clipboard over what was just selected;
      // offer to copy it and type that same text instead (no clipboard read-back).
      if (has) items.push({ label: 'Copy and Paste', action: 'copypaste', onTap: () => this._touchCopyAndPaste() });
      if (has) items.push({ label: 'Mark', action: 'mark', onTap: () => this._touchMark() });
      if (!has) items.push({ label: 'Paste', action: 'paste', onTap: () => {
        this._touchDismissSelection();
        globalThis.splitManager?.pasteFromClipboard?.(this);
      } });
      touchBubble.show({ x, y, items });
      this._selHandles?.schedule();
    };
    // A copy-mode entry made during the drag can wipe the selection a few tens of
    // ms after it; let that land and repair it before offering.
    setTimeout(offer, 120);
  }

  // ---- selection handles (touch and mouse) ---------------------------------
  // Two drag handles at the ends of the xterm selection. Under tmux's own mouse mode a
  // selection tmux makes is drawn by tmux, not held by xterm, so there is nothing for
  // the handles to hold and none show; selections this page makes (forced past the
  // program's mouse mode, or the long-press) are xterm's, and get them.
  _setupSelectionHandles() {
    const h = new SelectionHandles(this);
    this._selHandles = h;
    h.onEdge = (y) => {
      const rect = this.terminalEl.getBoundingClientRect();
      const rowH = rect.height / Math.max(1, this.terminal?.rows || 1);
      return edgeScrollDir(y, { top: rect.top, bottom: rect.bottom, viewportHeight: window.innerHeight,
        flushBand: touchFlushBand(rowH) });
    };
    h.onDragStart = () => {
      this._handleBubble = touchBubble.open;
      // Freeze the pane (as a long-press drag does) so output does not slide the text.
      if (!this.inCopyMode) this.enterCopyMode();
    };
    h.onDragEnd = (rect) => {
      // Entering copy mode can wipe the selection a few ms later: put it back.
      setTimeout(() => {
        const k = this._handleKeep;
        if (k && this.terminal && !this.terminal.hasSelection?.()) this._selectOffsets(k.s, k.e, k.fixed);
      }, 150);
      if ((this._handleBubble || h.lastTouch) && rect && this.terminal?.hasSelection?.()) {
        this._touchSelectEnd((rect.left + rect.right) / 2, rect.top + 14);
      }
      this._handleBubble = false;
    };
  }

  // The selection as boundary offsets [start, end) — written straight into xterm.
  // `fixed` is the end that stays put, remembered as the shift-click anchor.
  _selectOffsets(start, end, fixed) {
    const t = this.terminal;
    if (!t) return;
    const cols = t.cols;
    if (this._selGuard) { clearTimeout(this._selGuard); this._selGuard = null; }
    this._selGuardPress = null;
    const a = boundaryCell(start, cols), len = Math.max(1, end - start);
    this._selAnchor = { x: fixed % cols, y: Math.floor(fixed / cols) };
    this._touchAnchor = { ...this._selAnchor };
    this._handleKeep = { s: start, e: end, fixed };
    this._restoringSelection = true;
    try { t.select(a.x, a.y, len); } finally { this._restoringSelection = false; }
  }

  // [Mark]: the line the selection starts on.
  _touchMark() {
    const sel = this.terminal?.getSelectionPosition?.();
    const row = sel ? sel.start.y : -1;
    const ok = row >= 0 && globalThis.splitManager?.markUnitRow?.(this, row);
    if (ok) this._touchDismissSelection();
    return ok ? 'Marked' : '';
  }

  // The marked line at buffer row `row` and its context (scrollback-marks.js markLinesAt).
  markLinesAt(row) {
    const buf = this.terminal?.buffer?.active;
    if (!buf) return null;
    return markLinesAt(buf.length, (i) => {
      const line = buf.getLine(i);
      return { text: line?.translateToString(!buf.getLine(i + 1)?.isWrapped) || '', wrapped: !!line?.isWrapped };
    }, row);
  }

  // Where a find's current match is on screen: { row (buffer row), x, y } (client
  // pixels, the match's first character), or null while it is not shown.
  findPoint(bufLines, match) {
    const t = this.terminal;
    const buf = t?.buffer?.active;
    if (!buf || !match) return null;
    const screen = [];
    for (let i = 0; i < t.rows; i++) screen.push(this._lineText(i));
    const r = screenRowOf(screen, bufLines, match.line);
    if (r < 0) return null;
    const box = this._xtermScreen()?.getBoundingClientRect();
    if (!box) return null;
    const x = (this._xForCell(r, match.col, 'start', box) + this._xForCell(r, match.col + 1, 'end', box)) / 2;
    return { row: buf.viewportY + r, x, y: this._yForRow(r) };
  }

  // What the terminal shows, one line per row (a host's find on screen searches it,
  // worklist item 164; xterm keeps no scrollback here, so these rows are the screen).
  screenText() {
    const t = this.terminal;
    if (!t?.buffer?.active) return null;
    const rows = [];
    for (let i = 0; i < t.rows; i++) rows.push(this._lineText(i));
    return rows.join('\n');
  }

  // [Copy]: inside the tap, so the clipboard write is allowed.
  _touchCopy() {
    const text = this.terminal?.getSelection?.() || '';
    if (!text) return '';
    copyBuffers.copy(text);
    this._touchDismissSelection();
    return 'Copied';
  }

  // [Copy and Paste]: Copy exactly as above, then type the same text into this pane.
  _touchCopyAndPaste() {
    const text = this.terminal?.getSelection?.() || '';
    if (!text) return '';
    const done = this._touchCopy();
    globalThis.splitManager?.pasteSelection?.(text, this);
    return done;
  }

  _touchDismissSelection() {
    this._dropSelection();
    this._touchAnchor = null;
    if (this.inCopyMode) this.exitCopyMode();
  }

  // ---- two-finger swipes: the feed of windows -----------------------------------
  //
  // The session's windows are stacked on one tall strip drawn over the terminal
  // (swipe-strip.js): it follows the two fingers 1:1, keeps moving after a flick and snaps
  // to a window; at the first or last window it stretches a little and springs back. The live
  // terminal is not touched meanwhile: once the strip has settled for REST_MS (a display
  // choice) the window it stopped on is selected for real and the strip goes. A new swipe in
  // that moment takes hold of the strip where it is, so flicks run through several windows
  // without rendering each one. Up is the next window.
  _swipeFeedMove(r) {
    let f = this._sf;
    if (!f) {
      // The windows in the order the host named (item 191, SplitManager.swipeFeed), else tmux's.
      const { windows, start } = this._feedList();
      if (start < 0) { this._sf = { none: true }; return; }
      f = this._sf = { none: false, strip: new SwipeStrip({ host: this.terminalEl, windows, cache: this.captureCache, live: this.terminal, start,
        appOf: (id) => this._appOfWindow(id), layer: () => this._proseLayerData() }), began: false, timer: null, released: null, outlined: this._feedShown || null };
    }
    if (f.none) return;
    clearTimeout(f.timer); f.timer = null;
    if (!f.began) { f.strip.begin(); f.began = true; }
    f.strip.move(r.travel);
    this._feedViewing(f.strip.windows[f.strip.nearest()]?.id);
  }

  _swipeFeedEnd(r) {
    const f = this._sf;
    if (!f || f.none) { this._sf = null; return; }
    f.began = false;
    const idx = f.strip.release(r.velocity || 0, (i) => {
      f.timer = setTimeout(() => this._swipeCommit(f, i), REST_MS);
    });
    f.released = idx;
    this._feedViewing(f.strip.windows[idx]?.id);
  }

  // The window the feed is on is shown in the recents bar as previewed (outlined, scrolled
  // into view), not as current: it becomes current, and a visit, when the pane is tapped
  // into (SplitManager.focus).
  _feedViewing(id) {
    if (id && id !== this._feedShown) { this._feedShown = id; this.manager?.setFeedPreview?.(this, id); }
  }

  // The strip settled: show the real window (or just drop the strip when it is where it began).
  _swipeCommit(f, idx) {
    if (this._sf !== f) return;
    this._sf = null;
    const w = f.strip.windows[idx];
    const id = w?.id;
    // A stop of the host's order may be in another session (item 191): the manager hops there.
    if (id && idx !== f.strip.start) {
      if (typeof this.manager?.feedSelect === 'function') this.manager.feedSelect(this, w);
      else this.selectWindowAs('step', id, { feed: true });   // paints its capture at once
    }
    f.strip.destroy();
  }

  // The feed's windows and where this view's window is in them: the host's order (item 191,
  // SplitManager.swipeFeed), or tmux's order in this session.
  _feedList() {
    if (typeof this.manager?.swipeFeed === 'function') return this.manager.swipeFeed(this);
    const windows = this.layout?.windows || [];
    return { windows, start: windows.findIndex((w) => w.id === this.layout?.activeWindowId) };
  }

  // Drop the feed's strip where it is, committing nothing (the host's Go back, item 191).
  dropFeed() {
    const f = this._sf;
    this._sf = null;
    if (!f || f.none) return;
    clearTimeout(f.timer);
    f.strip.destroy();
  }

  // The gesture was cancelled: it was never released, so it selects nothing (item 305: a
  // preview never changes tmux). A swipe released before it, still settling when this one
  // took hold of the strip, keeps the window it was released on.
  _swipeAbort() {
    const f = this._sf;
    if (!f || f.none || !f.began) return;
    f.began = false;
    if (f.released != null) {
      this._feedViewing(f.strip.windows[f.released]?.id);
      this._swipeCommit(f, f.released);
      return;
    }
    this.dropFeed();
    this._feedShown = null;
    if (f.outlined) this._feedViewing(f.outlined);
    else this.manager?.setFeedPreview?.(this, null);
  }

  // A window step asked by the host (or a swipe on the terminal half of a split):
  // `delta` +1 the next window, -1 the previous. True when it moved; at an end it
  // bounces and answers false.
  stepWindow(delta) {
    const { ids, from } = feedStart(this.layout?.windows, this.layout?.activeWindowId);
    if (from < 0) return false;
    const t = feedTarget(ids.length, from, delta);
    if (t.bounced) { this._swipeBounceOnce(delta); return false; }
    this.selectWindowAs('step', ids[t.index]);
    return true;
  }

  // A step asked by the host's arrow buttons (bridge command windowSwipe, worklist item 144):
  // the feed moves one window exactly as a vertical two-finger flick does — the same strip,
  // settle and commit (_swipeFeedMove, _swipeFeedEnd), only the release speed comes from
  // stepFling instead of the fingers. A press while the strip still moves steps on from the
  // window it is heading to. `delta` +1 the next window, -1 the previous. True when it moves;
  // at an end it bounces (as stepWindow) and answers false.
  swipeWindow(delta) {
    if (!this._sf || this._sf.none) {
      const { windows, start } = this._feedList();
      if (start < 0) return false;
      if (feedTarget(windows.length, start, Math.sign(delta)).bounced) { this._swipeBounceOnce(delta); return false; }
    }
    this._swipeFeedMove({ travel: 0 });
    const f = this._sf;
    if (!f || f.none) { this._sf = null; return false; }
    const step = stepFling({ y: f.strip.y, index: f.strip.index, delta, pageH: f.strip.pageH, count: f.strip.windows.length });
    this._swipeFeedEnd({ velocity: step ? step.velocity : 0 });
    return !!step?.moved;
  }

  // The pull at an end: drawn once, then it springs back on the next frame.
  _swipeBounceOnce(delta) {
    this._swipeBounce(-Math.sign(delta) * 60);
    requestAnimationFrame(() => this._swipeBounce(0, true));
  }

  // Pull the terminal `px` along its swipe axis (display only); 0 lets it spring back.
  _swipeBounce(px, settle = false) {
    const el = this.terminalEl;
    if (!el) return;
    const now = el.style.transform || '';
    if (!px && !now && !settle) return;
    el.style.transition = px ? 'none' : 'transform 180ms ease-out';
    el.style.transform = px ? `translateY(${overshoot(px).toFixed(1)}px)` : '';
    if (px) void el.offsetHeight;   // the pull is laid out before it is released
  }

  // Move the page itself by (dx, dy) — a two-finger drag over the terminal. The
  // page only has room to move while the phone's keyboard covers part of it.
  _panPage(dx, dy) {
    window.scrollBy(dx, dy);
  }

  // One step of a (deliberately stiff) pinch: the text size for every view, the
  // same as the toolbar's buttons — or, in Show all, back to the normal size.
  _pinchStep(step) {
    if (this._pan?.showAll) { this._pan.exitShowAll(); return; }
    const delta = step * PINCH_STEP_PX;
    if (this.manager?.stepFontSize) this.manager.stepFontSize(delta);
    else this.setFontSize(Math.max(8, Math.min(32, this.fontSize + delta)));
  }

  // Scroll by `lines` (negative = older) as if a mouse wheel had turned at
  // (x, y): one synthetic wheel event per line, dispatched on xterm's screen so it
  // meets the custom wheel handler and, when that hands it on, xterm's own
  // mouse-report forwarding. 50px is what the handler counts as one line.
  _touchWheel(lines, x, y) {
    const target = this._xtermScreen();
    if (!target) return;
    const n = Math.min(Math.abs(lines), 20);
    for (let i = 0; i < n; i++) {
      target.dispatchEvent(new WheelEvent('wheel', {
        deltaY: Math.sign(lines) * 50, deltaMode: 0, clientX: x, clientY: y,
        bubbles: true, cancelable: true,
      }));
    }
  }

  // ----- Scroll-mode resolution -------------------------------------------------

  // The effective behavior ('app' | 'buffer') for NON-wheel gestures (touch,
  // drag-select). The wheel uses _resolveWheel, which can additionally kick off
  // the adaptive-probe. Already in copy mode => always keep scrolling history.
  _resolveScroll() {
    if (this.inCopyMode) return 'buffer';
    switch (this.scrollMode) {
      case 'app': return 'app';
      case 'buffer': return 'buffer';
      case 'adaptive-mode': return this._modeDecision();
      case 'adaptive-probe': {
        if (this._mouseTracking()) return 'app';
        // No pointer row here, so a verdict about one band of rows doesn't apply.
        const cached = this._probeDecision(this.layout?.activeWindowId || '', this._activeCommand(), -1);
        return cached || this._modeDecision();   // no probe result yet -> best guess
      }
      default: return 'buffer';
    }
  }

  // The effective behavior for a wheel event. For adaptive-probe this may start a
  // probe (returning 'app' to let the event reach the program during the probe
  // window; if the program ignores it, _finishProbe replays the scroll to tmux).
  _resolveWheel(event, lines) {
    if (this.inCopyMode) return 'buffer';
    switch (this.scrollMode) {
      case 'app': return 'app';
      case 'buffer': return 'buffer';
      case 'adaptive-mode': return this._modeDecision();
      case 'adaptive-probe': {
        if (this._mouseTracking()) return 'app';     // app definitively owns the wheel
        const winId = this.layout?.activeWindowId || '';
        const cmd = this._activeCommand();
        const row = this._rowAtY(event.clientY);
        const cached = this._probeDecision(winId, cmd, row);
        if (cached) return cached;
        // No fresh decision for this spot. Only wheel-UP (entering history) is
        // worth probing; let wheel-down pass through until we have a verdict.
        if (event.deltaY < 0) {
          if (this._probing) this._probeLines += lines;
          else this._beginProbe(winId, cmd, lines, row);
        }
        return 'app';   // pass through while probing
      }
      default: return 'buffer';
    }
  }

  // Deterministic decision from xterm's terminal mode state. An app that grabbed
  // the mouse, or that owns the whole screen (alt-screen), gets the wheel; a plain
  // shell on the normal screen scrolls tmux history.
  _modeDecision() {
    if (this._mouseTracking()) return 'app';
    if (this.terminal?.buffer?.active?.type === 'alternate') return 'app';
    return 'buffer';
  }

  _mouseTracking() {
    const m = this.terminal?.modes?.mouseTrackingMode;
    return !!m && m !== 'none';
  }

  // "Does the program in this pane want the mouse?" — which is NOT the same
  // question as _mouseTracking() once copy mode is in play.
  //
  // Entering tmux copy mode makes tmux stop forwarding the pane program's mouse
  // mode to the client, so xterm reports 'none' no matter what Claude/vim asked
  // for. Read live, that says "plain shell" about a pane running a full TUI — and
  // since selecting now ENTERS copy mode, the very first drag-select would flip
  // that answer and strand every later click in the buffer.
  //
  // So the last answer seen OUTSIDE copy mode is remembered and used while inside
  // it, forgotten when the window changes (a different program, a different
  // answer). Callers that need the other question — "will xterm eat this press?",
  // which is about mouse REPORTING and nothing else — must still use
  // _mouseTracking() directly.
  _programWantsMouse() {
    const live = this._mouseTracking();
    const win = this.layout?.activeWindowId || '';
    if (!this.inCopyMode) {
      this._trackingSeen = live;
      this._trackingWin = win;
      return live;
    }
    if (live) return true;
    return this._trackingWin === win && !!this._trackingSeen;
  }

  // The foreground command of the focused pane, used to key probe decisions so a
  // decision auto-invalidates when the running program changes (bash -> vim -> bash).
  _activeCommand() {
    const l = this.layout;
    if (!l) return '';
    const w = (l.windows || []).find(x => x.id === l.activeWindowId);
    if (!w) return '';
    const p = (w.panes || []).find(x => x.id === l.activePaneId)
      || (w.panes || []).find(x => x.active);
    return p ? (p.command || '') : '';
  }

  // Cached probe verdict for (winId, cmd) at viewport row `row`, or null if
  // absent/stale/for another command, or about a band of rows the pointer isn't
  // in (or is, for a verdict about everywhere else). A hit refreshes the timestamp
  // so continuous scrolling never re-probes.
  _probeDecision(winId, cmd, row) {
    const e = this._scrollDecisions.get(winId);
    if (!e || e.cmd !== cmd) return null;
    if (Date.now() - e.ts > this.PROBE_COOLDOWN_MS) return null;
    if (!decisionApplies(e, row)) return null;
    e.ts = Date.now();
    return e.decision;
  }

  _beginProbe(winId, cmd, lines, row) {
    this._probing = true;
    this._probeWin = winId;
    this._probeCmd = cmd;
    this._probeLines = lines;
    this._probeRow = row;
    this._probeBefore = this._snapshotViewport();
    setTimeout(() => this._finishProbe(), this.PROBE_DELAY_MS);
  }

  _finishProbe() {
    // Bail if we were torn down or the user left adaptive-probe mid-probe.
    if (this.destroyed || this.scrollMode !== 'adaptive-probe') {
      this._probing = false;
      this._probeBefore = null;
      return;
    }
    const v = probeVerdict(this._probeBefore, this._snapshotViewport(), this._probeRow);
    const decision = v.reacted ? 'app' : 'buffer';
    this._scrollDecisions.set(this._probeWin, {
      cmd: this._probeCmd, decision, band: v.band, inside: v.inside, ts: Date.now(),
    });
    // The app ignored the wheel -> replay the ticks we swallowed into tmux history.
    if (decision === 'buffer' && this._probeLines > 0) {
      // The scroll enters copy mode itself, leaving at the bottom (see the wheel).
      if (!this.inCopyMode) this.inCopyMode = true;
      this._scrollBuffer(true, this._probeLines);
    }
    this._probing = false;
    this._probeBefore = null;
  }

  // The visible rows as trimmed strings (xterm's own buffer — no server round-trip).
  _snapshotViewport() {
    const buf = this.terminal?.buffer?.active;
    if (!buf) return [];
    const rows = this.terminal.rows || 24;
    const top = buf.viewportY;
    const out = [];
    for (let i = 0; i < rows; i++) {
      const ln = buf.getLine(top + i);
      out.push(ln ? ln.translateToString(true) : '');
    }
    return out;
  }

  // Click-to-focus, click-and-drag to select, and edge auto-scroll.
  //
  // The hard part is WHO GETS THE PRESS. While a program has mouse tracking on
  // (Claude Code, vim, htop) xterm disables its own text selection and forwards
  // every press to the program, so a drag over the pane highlights nothing. This
  // used to be "fixed" by entering tmux copy mode once a drag was recognised, on
  // the theory that it takes the pane out of the app's mouse grab — but xterm's
  // selection is gated on the mouse-reporting ESCAPE SEQUENCES it has seen, which
  // a tmux mode change does not necessarily retract, and the press it needed to
  // anchor on was already spent. Hence the constant "enter copy mode FIRST, then
  // drag" dance.
  //
  // What actually works is xterm's own escape hatch: a press carrying the
  // force-selection modifier skips the mouse report and starts a local selection
  // (see mouse-mode.js). So the press is intercepted in the CAPTURE phase, before
  // either of xterm's handlers sees it, and re-dispatched as whichever kind of
  // press this.mouseMode says it should have been. Nothing tmux-side is touched:
  // copy mode is now entered only where it is genuinely needed, at the edge, to
  // drag a selection PAST the visible screen.
  setupMouseSelection() {
    const container = this.terminalEl;
    let press = null;               // the live gesture, or null between them
    let edgeDir = 0, edgeTimer = null;

    const setEdge = (dir) => {
      if (dir === edgeDir) return;
      edgeDir = dir;
      if (edgeTimer) { clearInterval(edgeTimer); edgeTimer = null; }
      if (dir !== 0) {
        edgeTimer = setInterval(() => {
          // beginSelection has already put us here, but a stale flag or a pane that
          // left copy mode on its own would otherwise aim a scroll at a pane in
          // normal mode.
          beginSelection();
          this._scrollBuffer(edgeDir < 0, 2);
        }, 120);
      }
    };

    // A selection is genuinely under way — a drag, or a multi-click that selected a
    // word — as opposed to a press that merely might become one. This is where the
    // pane goes into tmux copy mode: selecting IS reading the buffer, so the mode
    // should say so without anyone having to remember to set it, and it is what
    // lets a drag to the pane edge scroll for more. Idempotent per gesture, so a
    // long drag doesn't re-send it on every mousemove.
    const beginSelection = () => {
      if (press) {
        if (press.selecting) return;
        press.selecting = true;
      }
      if (!this.inCopyMode) {
        this.sendMessage(MSG.TmuxCopyMode, '1');
        this.inCopyMode = true;
      }
    };

    // A deferred press finally declared itself: give it to whoever it belongs to.
    const arbiter = new PressArbiter({
      resolve: (verdict) => {
        if (!press) return;
        press.verdict = verdict;
        if (verdict === 'buffer') {
          // The drag is what resolved it, so the selection starts now. Note the
          // order: re-dispatch BEFORE entering copy mode, so the anchor is decided
          // against the mouse-reporting state the press was judged under.
          this._startSelection(press);
          beginSelection();
          // ...and put it back if entering copy mode wipes it — see _guardSelection.
          this._guardSelection(press);
          return;
        }
        // Going to the program instead. If a previous selection left the pane in
        // copy mode, this click's job is to get out of it: the pane is scrolled up
        // and reading, so a press replayed into it would land on the wrong thing.
        // Clicking away means "done reading" — the mode drops, the highlight goes,
        // and the NEXT click reaches the program with mouse reporting restored.
        // (It can't be done in one press: the exit is a round-trip to tmux, and
        // until it lands xterm is still not reporting.)
        if (leaveCopyModeFirst({ mode: this.mouseMode, verdict, inCopyMode: this.inCopyMode })) {
          this.exitCopyMode();
          this.terminal?.clearSelection();
          this._selAnchor = null;
          return;
        }
        this._replayPressToApp(press);
      },
    });

    // The gesture is over (or being abandoned): stop edge-scrolling and stop
    // listening at the document. The listeners live only for the duration of a
    // press so a page-wide mousemove handler isn't running per split region.
    const release = () => {
      setEdge(0);
      arbiter.cancel();
      if (!press) return;
      press = null;
      document.removeEventListener('mousemove', onDocMove, true);
      document.removeEventListener('mouseup', onDocUp, true);
    };
    this._releaseGesture = release;

    // Capture phase on OUR container — an ancestor of everything xterm binds to,
    // so this runs before both xterm's selection handler and its mouse-report one
    // and can still decide which of them gets to see the press.
    container.addEventListener('mousedown', (e) => {
      if (this._syntheticMouse) return;   // our own re-dispatch: it is meant for xterm
      if (e.button !== 0) return;         // right/middle stay the program's (and the browser's)
      this.focus();                       // click brings keyboard focus (+ focuses this unit)
      // Clicking into the terminal collapses the (single, shared) sidebar out of
      // the way — the owner (SplitManager) decides, honoring the pin toggle.
      if (this.onTerminalMousedown) this.onTerminalMousedown();

      release();                          // whatever came before is done with

      // Shift-click adjusts the selection already on screen instead of starting a
      // new one: same anchor, new endpoint. It is decided before anything else
      // because none of the questions below apply to it — the program is not being
      // given this press either way, and the pane's copy mode is left exactly as
      // the drag that made the selection left it (dropping out of it here would
      // take the highlight with it, which is the opposite of adjusting it).
      if (isExtendPress({ shiftKey: e.shiftKey, button: e.button,
                          hasSelection: !!this.terminal?.hasSelection?.() })
          && this._extendSelectionTo(e.clientX, e.clientY)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        press = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY,
                  detail: e.detail, verdict: 'extend', live: this._mouseTracking(),
                  extending: true, dragging: false, selecting: true,
                  done: false, reasserts: 0, anchorText: '' };
        // Held and dragged, the same press keeps moving that endpoint — so an
        // adjustment that overshoots is fixed without letting go, and a shift-drag
        // reads the same way as the click it starts with.
        document.addEventListener('mousemove', onDocMove, true);
        document.addEventListener('mouseup', onDocUp, true);
        return;
      }

      // Two different questions, and conflating them is a bug in both directions:
      //   wants — does a program want the mouse? decides WHO gets the press.
      //   live  — is xterm reporting the mouse right now? decides whether the
      //           press has to be forced past that reporting to select.
      // Copy mode drives them apart: it masks the program's mouse mode, so `live`
      // goes false while the program still wants clicks.
      const wants = this._programWantsMouse();
      const live = this._mouseTracking();
      const verdict = resolvePress({
        mode: this.mouseMode,
        mouseTracking: wants,
        inCopyMode: this.inCopyMode,
        detail: e.detail,
      });
      press = {
        x: e.clientX, y: e.clientY,       // the ANCHOR: where the selection starts
        lastX: e.clientX, lastY: e.clientY,
        detail: e.detail, verdict, live, dragging: false, selecting: false,
        done: false, reasserts: 0,
        // What the anchor was pointing AT, so a repair can follow the line if the
        // pane scrolls underneath it — see _anchorY.
        anchorText: this._lineText(this._rowAtY(e.clientY)),
      };
      document.addEventListener('mousemove', onDocMove, true);
      document.addEventListener('mouseup', onDocUp, true);

      // A multi-click has ALREADY selected something (a word, a line) — there is no
      // drag to wait for, so this is a selection as of right now. A single press is
      // not: it may still turn out to be a click, and putting the pane in copy mode
      // for every click would be worse than the problem being solved.
      if (verdict === 'buffer' && e.detail >= 2) beginSelection();


      // Cases that need no interference: the program's press, or a selection that
      // xterm is already able to make for itself (nothing is reporting the mouse).
      if (verdict !== 'defer' && !needsForcedSelection(verdict, live)) return;

      // From here the program must not see this press at all.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (verdict === 'buffer') this._startSelection(press);
      else arbiter.start(e.clientX, e.clientY);
    }, true);

    // Auto-scroll only when dragging PAST the top or bottom edge (see
    // edgeScrollDir — an in-pane band made the top lines unselectable). Measured
    // at the document, so it keeps scrolling once the pointer leaves the pane —
    // which is exactly where a drag-to-select-more ends up.
    const trackEdge = (clientY) => {
      const rect = container.getBoundingClientRect();
      setEdge(edgeScrollDir(clientY, { top: rect.top, bottom: rect.bottom,
                                       viewportHeight: window.innerHeight }));
    };

    const onDocMove = (e) => {
      if (!press) return;
      if ((e.buttons & 1) === 0) { release(); return; }   // only while left-dragging
      press.lastX = e.clientX; press.lastY = e.clientY;
      // A shift-click being dragged: every move is another endpoint, re-selected
      // from the anchor that has not moved.
      if (press.extending) {
        this._extendSelectionTo(e.clientX, e.clientY);
        trackEdge(e.clientY);
        return;
      }
      // Still undecided: this move may be what settles it (and if it does, the
      // selection is started from the anchor, not from here).
      if (arbiter.pending) { arbiter.move(e.clientX, e.clientY); return; }
      if (press.verdict !== 'buffer') return;             // the program owns this drag
      if (!press.dragging) {
        if (!movedEnough(e.clientX - press.x, e.clientY - press.y)) return;
        press.dragging = true;
        // The press has become a drag, so a selection is being made — including on
        // the paths that never touch a synthetic event at all ('buf', and 'auto' in
        // a plain shell, where xterm was already selecting natively).
        beginSelection();
        // These paths enter copy mode too, so they can be wiped by the same
        // protocol change; the repair works whether or not xterm's own selection
        // was the one that started it.
        this._guardSelection(press);
      }
      trackEdge(e.clientY);
    };

    const onDocUp = () => {
      // A press that never moved is a click, and the program has been waiting for
      // it. Resolving from the CAPTURE phase matters: the re-dispatched press
      // reaches xterm in time to register the release listener for this very
      // mouseup, so the program gets a press/release pair rather than a lone press.
      if (arbiter.pending) arbiter.up();
      // Noted BEFORE release() drops the gesture: the selection guard outlives the
      // button, and a repair made after the release has to close itself with a
      // mouseup or xterm is left mid-drag.
      if (press) press.done = true;
      // ...and so does the anchor, which is the only record of WHICH end of the
      // finished selection the gesture started from. A shift-click reads it much
      // later, by which time the press is long gone.
      if (press && !press.extending) this._recordSelectionAnchor(press);
      release();
    };
  }

  // xterm's screen element — the node below both of its mouse listeners, so an
  // event dispatched here reaches the selection handler AND, if that one declines
  // it, the mouse-report handler above it. Looked up per use because the terminal
  // is re-created on some reattach paths.
  _xtermScreen() {
    const el = this.terminal?.element;
    return el?.querySelector('.xterm-screen') || el || null;
  }

  // Re-dispatch a press we swallowed. `mods` carries the force-selection modifier
  // (or nothing, to hand the press to the program untouched). Flagged while it is
  // in flight so the capture handler above lets its own event through.
  _dispatchPress(press, mods, { x = press.x, y = press.y, type = 'mousedown' } = {}) {
    const target = this._xtermScreen();
    if (!target) return;
    const ev = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: 1,
      // Preserved so double/triple-click still select a word/line rather than
      // arriving as three unrelated single clicks.
      detail: type === 'mousedown' ? press.detail : 0,
      ...mods,
    });
    this._syntheticMouse = true;
    try { target.dispatchEvent(ev); } finally { this._syntheticMouse = false; }
  }

  // Start a local text selection at the anchor, re-dispatching the press we
  // swallowed. The force-selection modifier goes on ONLY if xterm was reporting
  // the mouse when the press happened (press.live) — that is the only case it is
  // needed, and adding it when xterm's own selection is already enabled means
  // _handleIncrementalClick, i.e. extending the previous selection instead of
  // starting a new one. That case is reachable: inside copy mode tmux stops
  // reporting the mouse, so a deferred press there resolves with live === false.
  _startSelection(press) {
    this._dispatchPress(press, press.live ? forceSelectionModifier(IS_MAC) : {});
    // If the press only became a selection once the pointer had moved, xterm has
    // just anchored at the press point and knows nothing of the travel since.
    // Catch it up so the highlight covers the drag so far instead of appearing to
    // start a few pixels late.
    if (press.lastX !== press.x || press.lastY !== press.y) {
      this._dispatchPress(press, { buttons: 1 },
        { x: press.lastX, y: press.lastY, type: 'mousemove' });
    }
  }

  // Entering copy mode can WIPE the selection that started the gesture, roughly
  // 20ms after the press — and then the drag looks like it did nothing, so you
  // drag once to "enter copy mode" and again to actually select.
  //
  // The cause is xterm's, not tmux's. Any change of mouse-reporting PROTOCOL runs
  //     onProtocolChange -> selectionService.disable() -> clearSelection()
  // and a pane entering copy mode is exactly such a change: with tmux's own
  // `mouse on`, tmux stops forwarding the program's mode and starts using its own,
  // so a program tracking ANY-event motion (1003 — what Claude Code and other
  // hover-aware TUIs ask for) flips 'any' -> 'drag'. Non-zero to non-zero, which
  // takes the disable() branch. Programs using 1000/1002 happen to match what tmux
  // switches to, which is why this only bites on some TUIs.
  //
  // Nothing can be done about the clear (it is inside xterm, and the mode change is
  // legitimate), so the selection is re-asserted after it, from the remembered
  // ANCHOR to wherever the pointer has reached.
  //
  // WHEN it is re-asserted is the whole game, because the anchor is a PIXEL and a
  // pixel only means a line until the pane redraws. Repairing from a 40ms poll put
  // the redraw that follows the mode change INSIDE the gap: the selection was
  // rebuilt against content that had already scrolled, so it landed a line or two
  // off — usually the line above. Doing it from xterm's own selection-change event
  // instead means the repair runs in the same tick as the clear, with the screen
  // exactly as it was when the press was judged. Everything after that is xterm's
  // problem again, and it handles it: once a selection exists, xterm keeps its
  // buffer coordinates correct across scrolls and trims. The poll survives only as
  // a backstop, at a coarse interval, for a clear that somehow fires no event.
  SELECTION_GUARD_MS = 800;
  SELECTION_REASSERT_MAX = 6;
  SELECTION_BACKSTOP_MS = 150;

  _guardSelection(press) {
    if (this._selGuard) { clearTimeout(this._selGuard); this._selGuard = null; }
    this._selGuardPress = press;
    this._selGuardUntil = Date.now() + this.SELECTION_GUARD_MS;
    const tick = () => {
      this._selGuard = null;
      if (this.destroyed || this._selGuardPress !== press) return;
      this._repairSelection();
      if (Date.now() < this._selGuardUntil) {
        this._selGuard = setTimeout(tick, this.SELECTION_BACKSTOP_MS);
      } else {
        this._selGuardPress = null;
      }
    };
    this._selGuard = setTimeout(tick, this.SELECTION_BACKSTOP_MS);
  }

  // xterm says the selection changed. If it just went empty inside a guard window,
  // put it back NOW — synchronously, before the pane can repaint underneath it.
  _onSelectionChange() {
    if (this._restoringSelection) return;
    if (!this._selGuardPress || Date.now() > this._selGuardUntil) return;
    this._repairSelection();
  }

  _repairSelection() {
    const press = this._selGuardPress;
    if (!press || !press.selecting) return;
    // A drag with nowhere to go has nothing to restore, and re-anchoring on it
    // would loop for the whole window for no reason.
    if (press.lastX === press.x && press.lastY === press.y) return;
    if (press.reasserts >= this.SELECTION_REASSERT_MAX) return;
    if (this.terminal?.getSelection()) return;   // still there — nothing to repair
    press.reasserts++;
    this._reassertSelection(press);
  }

  // Re-create the selection from the anchor to the pointer's latest position.
  // `live` is read FRESH rather than reused from the press: the protocol change is
  // the whole reason we are here, so whether the modifier is needed may have
  // flipped since. If the button has already been released, the synthetic gesture
  // has to be closed with a mouseup or xterm stays mid-drag.
  // Viewport row under a client y, and the y at the middle of a viewport row.
  _rowAtY(y) {
    const el = this._xtermScreen();
    const rows = this.terminal?.rows || 0;
    if (!el || !rows) return -1;
    const box = el.getBoundingClientRect();
    if (!box.height) return -1;
    return Math.floor(((y - box.top) / box.height) * rows);
  }

  _yForRow(row) {
    const el = this._xtermScreen();
    const rows = this.terminal?.rows || 0;
    if (!el || !rows) return null;
    const box = el.getBoundingClientRect();
    return box.top + ((row + 0.5) / rows) * box.height;
  }

  _lineText(row) {
    const buf = this.terminal?.buffer?.active;
    const ln = buf?.getLine(buf.viewportY + row);
    return ln ? ln.translateToString(true) : '';
  }

  // Where the anchor LINE is now. A pixel only names a line until the pane scrolls,
  // and a streaming program (Claude Code prints constantly, and xterm here keeps no
  // scrollback of its own — tmux owns that — so every printed line moves the buffer)
  // can scroll several times during the round trip that wipes the selection. Re-
  // anchoring on the raw pixel then rebuilds the selection one or two lines off,
  // which is what "it selects the line above" is.
  //
  // So the anchor's line CONTENT is remembered with it, and if that content has
  // moved a little, the repair follows it. Only a small search: past a few lines
  // this stops being the same gesture, and selecting nothing beats selecting
  // something the user never pointed at.
  ANCHOR_SEARCH_ROWS = 4;

  _anchorY(press) {
    const fallback = press.y;
    if (!press.anchorText) return fallback;
    const row = this._rowAtY(press.y);
    if (row < 0) return fallback;
    if (this._lineText(row) === press.anchorText) return fallback;   // hasn't moved
    for (let d = 1; d <= this.ANCHOR_SEARCH_ROWS; d++) {
      for (const r of [row - d, row + d]) {
        if (r < 0 || r >= (this.terminal?.rows || 0)) continue;
        if (this._lineText(r) === press.anchorText) {
          const y = this._yForRow(r);
          return y === null ? fallback : y;
        }
      }
    }
    return fallback;
  }

  _reassertSelection(press) {
    const mods = this._mouseTracking() ? forceSelectionModifier(IS_MAC) : {};
    const anchorY = this._anchorY(press);
    // The drag end moves with the same scroll, by the same number of rows.
    const endY = press.lastY + (anchorY - press.y);
    // Flagged so the selection-change events this very repair produces don't
    // re-enter _onSelectionChange and repair the repair.
    this._restoringSelection = true;
    try {
      this._dispatchPress(press, mods, { y: anchorY });
      this._dispatchPress(press, { buttons: 1 },
        { x: press.lastX, y: endY, type: 'mousemove' });
      if (press.done) {
        this._dispatchPress(press, { buttons: 0 },
          { x: press.lastX, y: endY, type: 'mouseup' });
      }
    } finally {
      this._restoringSelection = false;
    }
  }

  // Hand the program the press it never got. No modifier, so xterm takes its
  // normal mouse-report path.
  _replayPressToApp(press) {
    this._dispatchPress(press, {});
  }

  // The buffer cell a screen point names: THE point→cell conversion of the terminal
  // (prose-wiring.js drawnCell, over selection-handles.js pointToCell). Rows floor into the row they land on; columns round to
  // the nearest column BOUNDARY, because a selection's edge lives between characters —
  // clicking the right half of a character takes it, the left half doesn't (xterm decides its
  // own drags the same way: half a cell added before rounding, in getCoords(..., isSelection))
  // — or, with `floor`, the column of the character under the point.
  // `drawn`: the point is a finger's, on the screen as drawn, so on a prose row the column is
  // the one of the character drawn there (prose-layer.js xToCell). A mouse event's point is
  // already in cells: the layer moved the event there (prose-mouse.js), so never `drawn`.
  _cellAtPoint(clientX, clientY, { drawn = false, floor = false } = {}) {
    // Absolute buffer row: terminal.select() and getSelectionPosition() both speak buffer
    // coordinates, and the viewport is only at 0 while nothing has scrolled.
    return drawnCell({ terminal: this.terminal, screen: this._xtermScreen(), prose: this.prose,
      x: clientX, y: clientY, drawn, floor });
  }

  // The reverse, for what is placed by a cell: the client x of boundary `col` of screen row
  // `row`, where it is drawn (prose-wiring.js drawnClientX), else on the cell grid.
  _xForCell(row, col, side, box) {
    return drawnClientX({ prose: this.prose, cols: this.terminal.cols, row, col, side, box });
  }

  // Re-select from the anchor to this point. The selection is written straight into
  // xterm rather than replayed as a press, so it works the same over a program that
  // is grabbing the mouse (where xterm's own shift-click does nothing at all — see
  // mouse-mode.js). Returns false when there is nothing to extend, which is the
  // caller's cue to let the press be an ordinary one.
  _extendSelectionTo(clientX, clientY, { drawn = false } = {}) {
    const t = this.terminal;
    const sel = t?.getSelectionPosition?.();
    if (!sel) return false;
    const point = this._cellAtPoint(clientX, clientY, { drawn });
    if (!point) return false;
    const anchor = extendAnchor(this._selAnchor, sel, point, t.cols);
    const span = selectionSpan(anchor, point, t.cols);
    if (span.y < 0) return false;
    this._selAnchor = anchor;
    // The repair watcher belongs to the drag that made this selection, and it
    // remembers that drag's endpoints. Left running it would answer the next wipe
    // by rebuilding the span this adjustment just replaced.
    if (this._selGuard) { clearTimeout(this._selGuard); this._selGuard = null; }
    this._selGuardPress = null;
    // Setting a selection fires the change event; the guard above is gone, but the
    // flag also covers a guard armed by some other in-flight gesture.
    this._restoringSelection = true;
    try { t.select(span.x, span.y, span.length); } finally { this._restoringSelection = false; }
    return true;
  }

  // Remember which END of the selection the gesture that made it started from, so a
  // later shift-click pivots on the right one — a drag made upwards anchors at the
  // BOTTOM, and extending it from the top would grow the wrong way.
  //
  // The press point is matched against the (order-normalised) ends rather than
  // trusted as the anchor itself, so a double-click that snapped to a word boundary
  // and a drag that ended a few pixels off both still name a real end.
  _recordSelectionAnchor(press) {
    const t = this.terminal;
    const sel = t?.getSelectionPosition?.();
    if (!sel) { this._selAnchor = null; return; }
    // Followed to wherever the press's line has scrolled to, for the same reason
    // the repair follows it (see _anchorY).
    const from = this._cellAtPoint(press.x, this._anchorY(press));
    if (!from) { this._selAnchor = { ...sel.start }; return; }
    const off = (c) => cellOffset(c, t.cols);
    this._selAnchor = Math.abs(off(from) - off(sel.start)) <= Math.abs(off(from) - off(sel.end))
      ? { ...sel.start } : { ...sel.end };
  }

  // Scroll the tmux buffer, and take any highlight with it.
  //
  // Every scroll goes through here rather than sending the message directly,
  // because scrolling in copy mode is not an xterm scroll and xterm cannot know
  // about it. This terminal runs with scrollback: 0 — tmux owns the history — so
  // asking tmux to scroll makes it REPAINT the same viewport with different text.
  // No line ever moves as far as xterm is concerned, so nothing adjusts a selection
  // the way xterm's own trim handling would, and the highlight sits at fixed screen
  // coordinates while other text slides underneath it.
  //
  // We are the ones who know the scroll happened, and by how many lines, so we are
  // the ones who have to move the selection: `up` shows OLDER text, which pushes
  // the content already on screen DOWN by that many rows.
  _scrollBuffer(up, lines) {
    const n = Math.max(1, Number(lines) || 1);
    // Scrolling ends the copy-mode-transition repair watcher. Without this it
    // fights the scroll: a selection that this shift deliberately drops (because it
    // scrolled out of view) looks to the watcher like the wipe it exists to undo,
    // and it puts the highlight back at the old screen position — over whatever
    // text has just slid into that spot. A scroll means the drag is well behind us.
    if (this._selGuard) { clearTimeout(this._selGuard); this._selGuard = null; }
    this._selGuardPress = null;
    this.sendMessage(up ? MSG.TmuxScrollUp : MSG.TmuxScrollDown, String(n));
    this._shiftSelection(up ? n : -n);
  }

  // Drop the highlight, and everything that would put it back — for when the text it
  // named has left the screen (see viewLeftItsWindow for why that ends a selection).
  //
  // The guard goes with it. That watcher exists to undo a wipe (see _guardSelection),
  // and this wipe is deliberate: left armed, it would re-assert the very highlight
  // being removed, against the new window's text.
  _dropSelection() {
    if (this._selGuard) { clearTimeout(this._selGuard); this._selGuard = null; }
    this._selGuardPress = null;
    this._selAnchor = null;
    this.terminal?.clearSelection();
  }

  // Wipe the highlight xterm draws for a selection that no longer exists.
  //
  // A resize repaints the last selection rectangle whether or not anything is still
  // selected: the models are all empty afterwards (getSelection() is '', hasSelection()
  // is false, so are the selection service's own start/end), and yet .xterm-selection
  // is refilled with divs at the old coordinates. What is left is a grey box over
  // text nobody chose, invisible to everything that asks the terminal what is
  // selected — and unclearable by hand, because over a mouse-grabbing program a press
  // never reaches xterm's selection service. The one thing that does clear it is the
  // mouse-protocol change of entering and leaving tmux copy mode, which is exactly
  // the dance people were doing to get rid of it.
  //
  // The preview is the path that made this common (it resizes a borrowed region to
  // the captured grid and back, so a glance at a thumbnail conjured the ghost of a
  // selection made minutes earlier), but the divider drag and a browser window
  // resize reach it just as well — hence the fix at the terminal's own resize event
  // rather than in the preview.
  //
  // Only when nothing is selected: a resize with a LIVE selection must repaint it,
  // which is the same code doing its job.
  _dismissSelectionOnReflow() {
    const t = this.terminal;
    if (!t?.hasSelection?.()) return;
    t.clearSelection();
    try { this._selHandles?.hideAll(); this._selHandles?.schedule(); } catch (e) {}
    try { touchBubble.hide(); } catch (e) {}
  }

  _clearGhostSelection() {
    const t = this.terminal;
    if (t && !t.hasSelection?.()) t.clearSelection();
  }

  // Record which window this pane is now showing, and say whether that is a change.
  // Read from the LAYOUT rather than from our own selectWindow calls, so switches we
  // did not make are caught too: tmux's own `prefix n` typed into the pane, another
  // client moving this session, the hop a reconnect restores.
  _noteShownWindow() {
    const next = this.layout?.activeWindowId || null;
    const changed = viewLeftItsWindow({ shown: this._shownWindowId, next });
    this._shownWindowId = next;
    return changed;
  }

  // Move the selection `rows` down the buffer (negative = up), clipping it to what
  // is still on screen and dropping it once it has scrolled entirely out of view —
  // a highlight parked on a line nobody can see is worse than none.
  _shiftSelection(rows) {
    const t = this.terminal;
    if (!rows || !t) return;
    const pos = t.getSelectionPosition();
    if (!pos) return;
    const cols = t.cols;
    const lastRow = (t.buffer?.active?.length || t.rows) - 1;
    let sy = pos.start.y + rows, sx = pos.start.x;
    let ey = pos.end.y + rows, ex = pos.end.x;
    // Guarded because re-selecting fires selection-change events, and the repair
    // watcher from a just-finished drag must not read this as a wipe to undo.
    // The shift-click anchor names a cell in the same buffer, so it moves with it —
    // and once it has been scrolled off, it is dropped rather than left pointing at
    // a row that no longer exists (extendAnchor falls back on its own from there).
    const dropAnchor = () => { this._selAnchor = null; };
    if (this._selAnchor) {
      const ay = this._selAnchor.y + rows;
      if (ay < 0 || ay > lastRow) dropAnchor();
      else this._selAnchor = { x: this._selAnchor.x, y: ay };
    }
    this._restoringSelection = true;
    try {
      if (ey < 0 || sy > lastRow) { t.clearSelection(); dropAnchor(); return; }
      if (sy < 0) { sy = 0; sx = 0; }                 // clip the part scrolled off the top
      if (ey > lastRow) { ey = lastRow; ex = cols; }  // ...and off the bottom
      const length = (ey - sy) * cols + (ex - sx);
      if (length <= 0) { t.clearSelection(); dropAnchor(); return; }
      t.select(sx, sy, length);
    } finally {
      this._restoringSelection = false;
    }
  }

  connect() {
    // A reconnect timer scheduled before this unit was destroyed must not
    // resurrect it: a fresh ws would make the server recreate the region's
    // grouped web-* session and stream output into a disposed xterm.
    if (this.destroyed) return;
    // Drop any half-arrived OSC 52 from the socket that just died. Its other half
    // is never coming, and carrying it forward would paste the dead session's
    // fragment onto the front of the new one's first chunk.
    this._osc52 = new Osc52Stream();
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = launcherLpUrl(`${protocol}//${window.location.host}${window.location.pathname}ws`);

    // A socket that is replaced (a retry racing an attempt, a reopen) must not leave its
    // handlers live: its late close would schedule a second retry, mark the new open
    // socket lost and put "Retrying" back on the loading screen. Every handler below
    // ignores events from a socket that is no longer this.ws.
    const prev = this.ws;
    if (prev && prev.readyState !== WebSocket.CLOSED) {
      prev.onopen = null; prev.onmessage = null; prev.onclose = null; prev.onerror = null;
      try { prev.close(); } catch (e) { /* already gone */ }
    }
    const ws = new WebSocket(wsUrl, ['webtty']);
    this.ws = ws;
    // The unit's first socket, which the document's first rebuild may keep (reopenNow).
    if (!this._firstWs) this._firstWs = ws;
    this._connectingSince = Date.now();
    if (this.primary) { firstPaint()?.setPhase('connecting'); firstPaint()?.fail(''); }
    // Opening (or re-opening) is a state of its own on the indicator — orange, moving
    // (link-status.js) — so the owner hears of it now, not only when it opens or fails.
    if (this.onConnectionChange) this.onConnectionChange(this);

    this.ws.onopen = () => {
      if (this.ws !== ws) return;
      if (this.primary) firstPaint()?.setPhase('tmux');
      // This socket's first layout decides whether the terminal is held (landing-hold.js).
      this._land.opened();
      this._ls.opened();
      this._pingsSent = 0;
      this._pongsSeen = 0;
      // Send auth token + this unit's chosen tmux session (grouped split region,
      // or '' for the shared base). The server threads Session into the pty env
      // and its per-connection layout controller.
      const authToken = window.gotty_auth_token || '';
      // Where to attach (restore-view.js planAttachLanding): a new split's start window
      // (the first connect only: a reconnect's view has moved on since), else the landing
      // this socket's first layout would plan — a reconnect's view in memory, a reload's
      // restore target. The first layout verifies it as ever.
      const start = this._startWindow;
      this._startWindow = null;
      const land = planAttachLanding({
        shared: this.sharedSession,
        start,
        reconnecting: this.restorePending,
        desiredSession: this.desiredSession,
        desiredWindowId: this.desiredWindowId,
        restore: this._restoreWindowId || this._restoreSession
          ? { id: this._restoreWindowId || null, session: this._restoreSession || null } : null,
      });
      this.ws.send(JSON.stringify({
        AuthToken: authToken, Arguments: '', Session: this.sessionName || '',
        // The view profile (view-profile.js): the server reads and writes this
        // connection's UI state in @ttg_state_<Profile>. Every unit sends it, so a split
        // region's layout carries the same profile's blob as the primary's.
        Profile: viewProfile.key, ProfileSeed: viewProfile.seed,
        ...land,
      }));

      // Tell server to expect base64 encoded input
      this.sendMessage(MSG.SetEncoding, 'base64');
      // The app layer of recognition rules lives in this connection's memory on the
      // server: a new socket is given it again (SplitManager.hostSetAppRules).
      if (this.appLayerRules) this.sendMessage(MSG.TmuxSetAppLayerRules, JSON.stringify(this.appLayerRules));
      // Keys typed while the socket was down go now, each once (link-driven.js).
      this._flushOutbox();

      // The initial size and the keyboard wait for this socket's first layout (or its
      // landing's release, or output with no layout): _sizeOnLanding. A size sent now would
      // resize the window the attach parked on, which the view may be about to leave.
      this._resizeSettle?.reset();
      this._openSized = false;
      this._keyOnShow = false;
      // (Window restore after a reconnect happens when the first layout arrives —
      // see _rememberOrRestore, gated by this.restorePending.)
      //
      // Shared UI state has the same problem and needs telling too: a write that
      // was handed to a socket that had already gone was never sent (sendMessage
      // reports that below), so the store is still holding it. Nothing else would
      // ever ask it to try again — the debounce that would have re-flushed it fired
      // long ago — so the reconnect is the trigger. Only the PRIMARY unit owns the
      // store's transport, so only it re-arms.
      if (this.primary) stateStore.resync();
      this.link.opened(Date.now());
      this._startLiveness();
      // The owner learns of every open, and whether it is a reconnect: a view coming
      // back checks the other views before it claims its windows again (SplitManager
      // _beginViewReturn). _everOpened is set after, so the first open says false.
      if (this.onOpen) this.onOpen(this, { reconnect: !!this._everOpened });
      this._everOpened = true;
      if (this.onConnectionChange) this.onConnectionChange(this);
      this._settleOpen({ ok: true });
      // Page recovery (page-recovery.js) hears of every open: all down regions open = recovered.
      if (this.onRecovery) this.onRecovery('opened', this);
    };

    this.ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      // Any frame proves SOMETHING is coming down the wire, which is enough to let an
      // otherwise silent link off the idle probe. It is not enough to discharge an ask —
      // see link-health.js on why only a Pong answers.
      this.link.inbound(Date.now());
      this.handleMessage(event.data);
    };

    this.ws.onclose = () => {
      if (this.destroyed || this.ws !== ws) return;
      this._wasClosed = true;
      // A closed socket is reported as closed, not as mute — and there is nothing left
      // to ping, so the liveness timer stands down until a retry opens.
      this._stopLiveness();
      this.link.closed();
      this._linkState = LOST;
      this._settleOpen({ ok: false, reason: 'closed' });
      this._settlePings({ ok: false, reason: 'closed' });
      // Before the first frame: the loading screen says so and steps aside for the
      // page's own lost-connection state (the retry below goes on as ever).
      if (this.primary && firstPaint()) {
        firstPaint().setPhase('connecting');
        firstPaint().fail('The server closed the connection. Retrying\u2026', true);
      }

      // Reconnect to the SAME session (a grouped region's session is recreated by
      // attach-web.sh under the same name) and RESTORE the window we were viewing
      // — otherwise the fresh attach resets us to the base's current window. We no
      // longer hop to a different session on reconnect (that reset the view).
      // Who brings it back: the host's ladder when driven (reconnect(runId)); otherwise the
      // page's one recovery (page-recovery.js), which the owner hears of below. No timer here.
      this.restorePending = true;
      this._dropClaims();
      this._ls.begin();
      if (standsDown()) notifySocketClosed(this);
      // Told before the owner decides: a closed socket with a retry coming is
      // "reconnecting", one the recovery has given up on is lost (link-status.js).
      if (this.onConnectionChange) this.onConnectionChange(this);
      if (!standsDown() && this.onRecovery) this.onRecovery('closed', this);
    };

    this.ws.onerror = (error) => {
      console.error('WebSocket error:', error);
    };
  }

  // Re-attach NOW — page recovery's attempt for a region whose socket is closed (or the
  // user's Reconnect now). A socket that is CONNECTING is already on its way.
  // The loading screen's words while recovery works (or has given up).
  showRecoveryWords(text) {
    if (this.primary && this._wasClosed) firstPaint()?.fail(text, true);
  }

  reconnectNow() {
    if (this.destroyed || this.isConnected()) return;
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) return;
    this.restorePending = true;
    this._dropClaims();
    this._ls.begin();
    this.connect();
  }

  // The user's Reconnect now on a region whose socket is open: ask it. A Pong settles it; a
  // silence is judged mute by link-health after its stall time and recovery reopens it (no
  // timer of this unit's own).
  probeOpen() {
    if (this.destroyed || !this.isConnected()) return;
    this.link.resumed(Date.now());
    this.probeLink();
    this._judge();
  }

  // Driven mode (the host's reconnect(runId)): open a fresh socket now whatever this one is
  // doing, with no timer of the page's own. Resolves { ok: true } when it opens and
  // { ok: false, reason } when it closes first.
  // The document's first rebuild keeps this unit's first socket once, verified (socket-rebuild.js):
  // a connecting one resolves when it opens or closes, an open one when a ping answers (else it is
  // reopened now). `kept` says so in the result.
  reopenNow({ firstRebuild = false } = {}) {
    if (this.destroyed) return Promise.resolve({ ok: false, reason: 'destroyed' });
    const ws = this.ws;
    const plan = rebuildPlan({ firstRebuild, firstSocket: !!ws && ws === this._firstWs, kept: this._firstKept, state: ws?.readyState });
    if (plan !== 'reopen') this._firstKept = true;
    if (plan === 'wait-open') return new Promise((resolve) => { (this._openWaiters ||= []).push((r) => resolve(r.ok ? { ...r, kept: true } : r)); });
    if (plan === 'ping') {
      return this.pingOnce().then((r) => (r.ok && this.ws === ws ? { ok: true, kept: true } : this.reopenNow()));
    }
    return new Promise((resolve) => {
      (this._openWaiters ||= []).push(resolve);
      this._reopen();
    });
  }

  _settleOpen(r) {
    const w = this._openWaiters;
    if (!w || !w.length) return;
    this._openWaiters = [];
    for (const f of w) f(r);
  }

  // Driven mode's check: one Ping down this socket, resolved by its Pong. A socket not open
  // fails at once with why; the caller (ladder-bridge.js) owns the deadline.
  pingOnce() {
    if (this.destroyed) return Promise.resolve({ ok: false, reason: 'destroyed' });
    const ws = this.ws;
    if (!ws) return Promise.resolve({ ok: false, reason: 'none' });
    if (ws.readyState === WebSocket.CONNECTING) return Promise.resolve({ ok: false, reason: 'connecting' });
    if (ws.readyState !== WebSocket.OPEN) return Promise.resolve({ ok: false, reason: 'closed' });
    return new Promise((resolve) => {
      const at = Date.now();
      (this._pingWaiters ||= []).push((r) => resolve(r.ok ? { ok: true, rttMs: Date.now() - at } : r));
      this.probeLink();
    });
  }

  _settlePings(r) {
    const w = this._pingWaiters;
    if (!w || !w.length) return;
    this._pingWaiters = [];
    for (const f of w) f(r);
  }

  _flushOutbox() {
    const box = this._outbox;
    if (!box || !box.size) return;
    box.flush((p) => this.ws && this.ws.readyState === WebSocket.OPEN && this.sendMessage(MSG.Input, p) !== false);
  }

  // Abandon the current socket (stuck opening, or open and silent) and open a new one
  // now. Its handlers are taken off first, so it can never close into a second retry;
  // the rest is what onclose does for a socket that closed.
  _reopen() {
    if (this.destroyed) return;
    const old = this.ws;
    if (old) {
      old.onopen = null; old.onmessage = null; old.onclose = null; old.onerror = null;
      try { old.close(); } catch (e) { /* already gone */ }
    }
    this.ws = null;
    this._wasClosed = true;
    this._stopLiveness();
    this.link.closed();
    this._linkState = LOST;
    this.restorePending = true;
    this._dropClaims();
    this._ls.begin();
    this.connect();
  }

  // This region's connection facts for link-status.js (the indicator's colour).
  linkFacts() {
    const ws = this.ws;
    const connecting = !!ws && ws.readyState === WebSocket.CONNECTING;
    return {
      connected: this.isConnected(),
      connecting,
      wasClosed: !!this._wasClosed,
      retrying: connecting || !!this.manager?.recoveryRetrying?.(this),
      state: this.isConnected() ? this.link.state(Date.now()) : LIVE,
      mute: this.isMute(),
    };
  }

  handleMessage(data) {
    const type = data[0];
    const payload = data.slice(1);

    switch (type) {
      case MSG.Output:
        this._cursorAwake(false);
        // Decode base64 to Uint8Array for proper UTF-8 handling
        const binaryString = atob(payload);

        // Check for OSC 52 clipboard sequences and handle them
        const processed = this.handleOSC52(binaryString);

        const bytes = new Uint8Array(processed.length);
        for (let i = 0; i < processed.length; i++) {
          bytes[i] = processed.charCodeAt(i);
        }
        // Held for a hover preview? Park the bytes rather than painting them over
        // the preview (and rather than dropping them — they replay on release).
        // A landing in flight (landing-hold.js): the bytes are the parked window's, or the
        // target's arriving under the hidden screen; either way the loading screen stays
        // until the landing ends (_landingChanged).
        paintStep(this, 'first output');
        this._landingChanged(this._land.output());
        this._sizeOnLanding();
        this._ls.output();
        const landing = this._land.hidden;
        // The real screen arriving long after a picture was painted ends it (the layout
        // that names its window ends it sooner).
        if (!this._previewHold && this._pictureOf && Date.now() - this._pictureOf.at > PICTURE_MS) this._pictureOf = null;
        if (this._previewHold) this._holdOutput(bytes);
        else this.terminal.write(bytes, this.primary && firstPaint() && !landing ? () => finishFirstPaint(this) : undefined);
        // (Held: the preview is what is drawn, so that counts as the first frame.)
        if (this._previewHold && this.primary && !landing) finishFirstPaint(this);
        break;

      case MSG.Pong:
        this._lastPongAt = Date.now();
        this._pongsSeen += 1;
        this._landingChanged(this._land.pong(this._pongsSeen));
        this._sizeOnLanding();
        this._ls.pong(this._pongsSeen);
        this._pokeLanding();
        this._settlePings({ ok: true });
        // Proof the server's input loop is still turning — see the liveness block
        // above. This is the ONLY frame that discharges an outstanding ask, and the
        // only one that measures the link's round trip.
        this.link.pong(Date.now());
        this._judge();
        // Every push the server queued before this answer has been read: what a
        // returning view waits for before it checks the other views (view-identity.js
        // ViewReturn).
        if (this.onPong) this.onPong(this);
        break;

      case MSG.SetWindowTitle:
        // Only the primary unit owns the browser tab title; extra split regions
        // report theirs via the onTitle callback (used for region labels).
        if (this.primary) document.title = payload;
        if (this.onTitle) this.onTitle(payload);
        break;

      case MSG.SetPreferences:
        const prefs = JSON.parse(payload);
        // This connection's write authority (webtty/authority.go). Absent only
        // from a server older than the gate, where everything was permitted — so
        // an omitted field must NOT be read as read-only, or a new bundle against
        // an old binary would grey out a UI that works.
        if (prefs.permitWrite !== undefined) {
          writeAuthority.set(prefs.permitWrite !== false);
          if (this.onWriteAuthority) this.onWriteAuthority(prefs.permitWrite !== false);
        }
        break;

      case MSG.SetReconnect:
        this.reconnectInterval = parseInt(payload, 10);
        if (this.onRecovery) this.onRecovery('cap', this);
        break;

      case MSG.SetBufferSize:
        this.bufferSize = parseInt(payload, 10);
        break;

      case MSG.TmuxLayoutUpdate:
        paintStep(this, 'first layout');
        this.layout = JSON.parse(payload);
        if (this._pictureOf && !this._previewHold && this.layout.activeWindowId === this._pictureOf.windowId) this._pictureOf = null;
        this.prose?.refresh();
        // A different window is on screen now, so any highlight is over text that is
        // no longer there — see viewLeftItsWindow.
        if (this._noteShownWindow()) this._dropSelection();
        this._syncCopyModeFromLayout();
        this._rememberOrRestore();
        this.dispatchLayoutUpdate();
        // Every landing decision for this layout is made by now (the reconnect's above, the
        // owner's restore / split / view landing in dispatchLayoutUpdate): held until the
        // terminal shows where it is going (landing-hold.js).
        this._landingChanged(this._land.layout({ pending: this._landingPending() }));
        this._sizeOnLanding();
        this._ls.layout({
          active: this.layout.activeWindowId,
          session: this.layout.sessionBase || this.layout.sessionName || '',
          windows: (this.layout.windows || []).map((w) => w.id),
          sessions: (this.layout.sessions || []).map((x) => x.name),
        });
        this._pokeLanding();
        break;

      case MSG.TmuxViewInfo:
        try { this._pan?.setView(JSON.parse(payload)); } catch (e) { console.warn('bad view info', e); }
        break;

      case MSG.TmuxActivityUpdate:
        // Only clocks moved: the window on screen, copy mode and the view to
        // remember are as the last full layout left them.
        if (!this.layout) break;
        this.layout = applyActivity(this.layout, JSON.parse(payload));
        this.dispatchLayoutUpdate();
        break;

      case MSG.TmuxModeUpdate:
        const modeState = JSON.parse(payload);
        this.inCopyMode = modeState.inCopyMode;
        // Left copy mode (from anywhere — the toolbar pill, tmux itself, `q`): any
        // keys still held for arbitration belong at the prompt now.
        if (!this.inCopyMode && this._copyArbiter.held) this._copyArbiter.flush('typing');
        break;

      case MSG.TmuxCaptureData:
        // Server-global capture buffers came back on this unit's ws; route them
        // to the shared CaptureCache (SplitManager sets onCaptureData).
        try {
          this.onCaptureData?.(JSON.parse(payload));
        } catch (e) {
          console.warn('Bad capture data:', e);
        }
        break;

      case MSG.TmuxScrollbackData:
        // A whole pane buffer came back. Routed straight through to the
        // SplitManager, which matches it against the request it is waiting on and
        // hands it to a download — it is never cached anywhere.
        try {
          this.onScrollbackData?.(JSON.parse(payload));
        } catch (e) {
          console.warn('Bad scrollback data:', e);
        }
        break;

      case MSG.TmuxSaveResult:
        // Result of a "save pane buffer to a server file" request; SplitManager
        // routes it to the toolbar's save dropdown for success/error feedback.
        try {
          this.onSaveResult?.(JSON.parse(payload));
        } catch (e) {
          console.warn('Bad save result:', e);
        }
        break;

      case MSG.TmuxError:
        // Surfaced in the toolbar (see SplitManager.showNotice) rather than
        // swallowed: nothing changed, so the layout push that follows looks
        // identical to the one before it and says nothing at all.
        console.warn('tmux refused:', payload);
        // The server just said this view is not where the page thought: the layout it sends
        // next is the truth, and no in-flight claim may steer the next pick.
        this._dropClaims();
        this._ls.refused();
        this._pokeLanding();
        if (this.onNotice) this.onNotice(payload);
        break;

      case MSG.TmuxSaveInfo:
        // Answer to "where would a save land?" — routed to the toolbar's save
        // dropdown so it can say so before anything is written.
        try {
          this.onSaveInfo?.(JSON.parse(payload));
        } catch (e) {
          console.warn('Bad save info:', e);
        }
        break;

      case MSG.TmuxFindData:
        // A whole pane buffer for the find bar. Like TmuxScrollbackData it goes
        // straight to the SplitManager and is never cached.
        try {
          this.onFindData?.(JSON.parse(payload));
        } catch (e) {
          console.warn('Bad find data:', e);
        }
        break;

      case MSG.TmuxBuffers:
        // Text of shared clips, or where a clip write landed — to the clip store,
        // which matches it to the request by token.
        try {
          copyBuffers.onReply(JSON.parse(payload));
        } catch (e) {
          console.warn('Bad buffer data:', e);
        }
        break;

      case MSG.TmuxReaderData:
        // A scrollback reader's snapshot or poll — to the SplitManager, which
        // hands it to the reader holding the token. Never cached.
        try {
          this.onReaderData?.(JSON.parse(payload));
        } catch (e) {
          console.warn('Bad reader data:', e);
        }
        break;

      case MSG.TmuxHistoryInfo:
        // Scrollback sizes/usage, and the outcome of whatever action asked for
        // them. Routed to the toolbar's scrollback dropdown.
        try {
          this.onHistoryInfo?.(JSON.parse(payload));
        } catch (e) {
          console.warn('Bad scrollback info:', e);
        }
        break;

      case MSG.TmuxSettings:
        // What tmux's own settings look like now, and the outcome of whatever
        // asked. Routed to the toolbar's link menu.
        try {
          this.onTmuxSettings?.(JSON.parse(payload));
        } catch (e) {
          console.warn('Bad tmux settings:', e);
        }
        break;

      case MSG.TmuxStateResult:
        // The server's answer to a state write (only the primary sends them).
        if (!this.primary) break;
        try {
          const r = JSON.parse(payload);
          (r.option === 'common' ? commonStore : stateStore).result(r);
        } catch (e) {
          console.warn('Bad state answer:', e);
        }
        break;

      case MSG.TmuxAppTrace:
        // A trace for the host's editor: handed on, never kept, never logged (a bad frame
        // is dropped without printing it: it would hold a command line).
        try {
          this.onAppTrace?.(JSON.parse(payload));
        } catch {
          console.warn('Bad app trace frame');
        }
        break;

      default:
        console.warn('Unknown message type:', type);
    }
  }

  // Returns whether the message actually went out. Most callers ignore it — a
  // dropped keystroke or resize is corrected by the next one — but the shared
  // StateStore cannot: a persisted change handed to a closed socket is simply gone,
  // and the store has to know to keep holding it rather than mark it written.
  sendMessage(type, payload = '', { reply = false } = {}) {
    // A size still settling goes first, so tmux has it before what follows.
    if (type !== MSG.ResizeTerminal) this._resizeSettle?.flush();
    // A server without `-w` drops mutating messages at its own gate
    // (webtty/authority.go). Refusing here too is not belt-and-braces for
    // security — the server is the boundary — it is what makes the refusal
    // VISIBLE: the frame never leaves, the caller learns it failed, and the
    // notice below says why once rather than the UI optimistically painting a
    // tmux server that did not move.
    if (!writeAuthority.allows(type)) {
      this._noteReadOnly();
      return false;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      // Tick the toolbar's activity spinner for anything that drives tmux (the
      // callback debounces, so a burst is one increment).
      if (TMUX_MSG_TYPES.has(type) && this.onTmuxActivity) this.onTmuxActivity();
      this.ws.send(type + payload);
      // Anything the USER did is also a liveness probe we got for free, and the one
      // that matters most: the moment you type into a wedged link is the moment you
      // deserve to be told. Ping is excluded — the prober books that itself — and so is
      // everything the client sends on its own behalf (resizes, encoding, state
      // flushes), which nobody is sitting there waiting on.
      if (type === MSG.Input || TMUX_MSG_TYPES.has(type)) {
        this.link.asked(Date.now());
        this._judge();
      }
      return true;
    }
    // A key typed while the socket is down is kept, and goes once it opens.
    if (type === MSG.Input && !this.destroyed && payload) {
      return (this._outbox ||= createOutbox()).push(payload, { reply });
    }
    console.warn('WebSocket not ready, state:', this.ws?.readyState);
    return false;
  }

  // Surface the read-only refusal, throttled: a keystroke, a wheel spin and the
  // 500ms state flush all end up here, and a banner per frame is noise. One
  // notice every few seconds is enough to explain a dead-feeling UI.
  _noteReadOnly() {
    const now = Date.now();
    if (this._roNoticeAt && now - this._roNoticeAt < 4000) return;
    this._roNoticeAt = now;
    if (this.onNotice) this.onNotice(READ_ONLY_NOTICE);
  }

  // ----- preview hold -----------------------------------------------------------
  // Lend this region's xterm to a HoverPreview. While held, our own output is
  // buffered (see the Output case) so it neither paints over the preview nor goes
  // missing. Cap the buffer: a chatty window under a long hover shouldn't grow it
  // without bound — past the cap the oldest chunks are dropped, and the repaint on
  // release fixes up the visible screen anyway.
  beginPreviewHold() {
    // A preview is another window's screen painted into this pane, so it ends any
    // highlight in this one for exactly the reason a window SWITCH does (see
    // viewLeftItsWindow): the highlight names text, xterm holds it as buffer
    // coordinates, and the blit puts different characters under every one of them.
    //
    // Left alone it is not merely stale-looking. While the preview is up the
    // rectangle sits over the PREVIEWED window's text and ⌘C copies that — text the
    // user never selected, out of a window they were only glancing at. And the
    // release puts this region's own screen back with the rectangle still on it,
    // where nothing in the UI can clear it: over a mouse-grabbing program a press
    // never reaches xterm's selection service, so it takes a trip through copy mode
    // by hand. Dropping it here — the moment the screen is actually replaced, not
    // when a target is merely pointed at — is what a hover costs, and it costs
    // nothing when the preview never draws.
    //
    // Not restored on release, deliberately. The text it named is gone: the region
    // is resized to the capture and back, and whatever the pane printed while held
    // is replayed underneath. Putting the rectangle back at the same coordinates
    // would recreate the very thing this drops.
    this._dropSelection();
    this._previewHold = true;
    this._previewBuf = [];
  }

  _holdOutput(bytes) {
    this._previewBuf.push(bytes);
    let total = 0;
    for (const b of this._previewBuf) total += b.length;
    while (total > 512 * 1024 && this._previewBuf.length > 1) total -= this._previewBuf.shift().length;
  }

  // Hand the region back.
  //
  // restore:true (the normal end-of-hover path) — replay what this region's own
  //   window printed while we held it, and ask tmux to repaint. The replay alone
  //   can't be trusted to undo the preview's full-screen blit, and the repaint alone
  //   would be a beat late; together the screen is right immediately and exact
  //   shortly after.
  // restore:false — the caller is COMMITTING, i.e. this region is about to switch to
  //   a different window entirely. The buffered bytes belong to the window we're
  //   leaving, so they're dropped rather than flashed on screen just before the new
  //   window paints over them.
  endPreviewHold({ restore = true } = {}) {
    if (!this._previewHold) return;
    this._previewHold = false;
    const buf = this._previewBuf;
    this._previewBuf = [];
    this.showPicture(null);
    // A size that changed while the preview held the region (a font, the box) goes now.
    this.ensureSize();
    if (!restore) return;
    this.refreshClient();
    for (const bytes of buf) { try { this.terminal?.write(bytes); } catch (e) {} }
  }

  // Ask tmux to fully repaint this pane's client.
  refreshClient() {
    this.sendMessage(MSG.TmuxRefresh, '');
  }

  // The page is on screen again after being hidden, or the host showed its kept web
  // view again (SplitManager.repairViews): re-fit, then have tmux put its screen back:
  // a resize when the size changed (tmux redraws on one), else refresh-client. What
  // xterm shows may be stale or cut down while the page was away; when it was not,
  // the repaint writes the same cells again and nothing visibly changes.
  repairView() {
    if (this.destroyed || !this.terminal || this.ws?.readyState !== WebSocket.OPEN) return 'none';
    if (this._previewHold) return 'none';   // the hold ends with its own refresh
    this.fitAddon?.fit();
    return this._resizeSettle ? this._resizeSettle.repair() : 'none';
  }

  // Send terminal input (keystrokes OR a paste) to the server as one or more
  // base64 Input messages. A large paste arrives from xterm as a SINGLE onData
  // call; sending it as one message overflowed the server's per-message read
  // buffer — which tore down the WebSocket and dropped the paste ("lost TTY") —
  // and `String.fromCharCode(...bytes)` on a big array threw a RangeError. So we
  // chunk the RAW bytes: each chunk is independently base64-encoded and decoded
  // server-side, and concatenating them in order reproduces the original input.
  // CHUNK is well under the server bufferSize even after base64's 4/3 growth.
  // `reply`: xterm's answer to a query from the server, not typed input (never kept while the
  // socket is down: createOutbox).
  sendInput(data, { reply = false } = {}) {
    const bytes = this.encoder.encode(data);
    if (bytes.length === 0) { this.sendMessage(MSG.Input, ''); return; }
    const CHUNK = 8192;
    for (let off = 0; off < bytes.length; off += CHUNK) {
      const slice = bytes.subarray(off, off + CHUNK);
      // Build the binary string without spread (avoids the arg-count / stack limit).
      let binary = '';
      for (let i = 0; i < slice.length; i++) binary += String.fromCharCode(slice[i]);
      this.sendMessage(MSG.Input, btoa(binary), { reply });
    }
  }

  sendResize() {
    // Not before the host's first view (size-hold.js): the layout is still a guess. The view's
    // release sends it (ensureSize).
    if (sizeHold.held) return;
    // Not before this socket's first layout has said the terminal is not moving, nor while its
    // landing is held (landing-hold.js sizeMayGo): tmux would resize the parked window, which the
    // person never sees. _sizeOnLanding sends it once it may.
    if (!this._land.sizeMayGo) return;
    // Not while a hover preview borrows this terminal: its cols x rows are the previewed
    // capture's (hover-preview.js _fit), no size of this region. The release refits and ensures.
    if (this._previewHold) return;
    const dims = this._dims();
    // Never a degenerate size: tmux would resize the window for every client.
    if (!saneSize(dims)) return;
    if (this.sendMessage(MSG.ResizeTerminal, JSON.stringify(dims))) this._resizeSettle?.sent(dims);
  }

  // tmux should have this terminal's size now: at the page's `ready`, when a landing ends, when a
  // hover preview hands the region back. Refits from
  // the layout as it is (a forced reflow: the view was applied in one synchronous step) and sends
  // the size if tmux was last told another one. 'resize', 'none'.
  ensureSize() {
    if (this.destroyed || !this.terminal || sizeHold.held || this._previewHold) return 'none';
    if (this.ws?.readyState !== WebSocket.OPEN) return 'none';   // the socket's open sends it
    try { this.fitAddon?.fit(); } catch (e) { /* a box mid-teardown: what xterm has */ }
    return this._resizeSettle ? this._resizeSettle.ensure() : 'none';
  }

  // What the page's `ready` reports (index.html finish): the last size tmux was told on this
  // socket ('' before any) and the terminal's cols x rows, once ensureSize has had its say.
  readySize() {
    this.ensureSize();
    const t = this.terminal;
    return { sent: this._resizeSettle?.sentKey || '', terminal: t ? `${t.cols}x${t.rows}` : '' };
  }

  _dims() {
    return { columns: this.terminal.cols, rows: this.terminal.rows };
  }

  // Push the layout to THIS unit's bound sidebar (scoped — not a global event).
  // The primary unit additionally broadcasts the global event that the mobile
  // controls listen to (mobile is single-terminal and never splits).
  dispatchLayoutUpdate() {
    if (this.primary) {
      window.dispatchEvent(new CustomEvent('tmux-layout-update', {
        detail: this.layout
      }));
    }
    // Let the owner (SplitManager) react to this unit's layout: forward it to the
    // single shared sidebar IF this unit is focused, and handle add-region
    // auto-pick. The sidebar is no longer per-unit.
    if (this.onLayout) this.onLayout(this);
  }

  // On every layout: normally remember the view (logical session + window) so a
  // later reconnect can restore it. When a reconnect just happened
  // (restorePending), the fresh attach lands us on the base session's current
  // window — instead re-select what we remembered: hop back to the session we
  // were on first (the fresh grouped attach is always on the base), then the
  // window (by id, falling back to index — index only valid same-session).
  //
  // WHICH of those two moves each region is allowed to make — and why the primary
  // may hop sessions but not pick its own window — is planReconnectLanding's job
  // (restore-view.js), where the rules are pinned by tests.
  _rememberOrRestore() {
    const active = this.layout.activeWindowId;
    const activeWin = (this.layout.windows || []).find(w => w.id === active);
    const base = this.layout.sessionBase || this.layout.sessionName;
    if (this.restorePending) {
      this.restorePending = false;
      const plan = planReconnectLanding({
        // The console-sharing rule is the BASE session's: an independent view's primary
        // (its own grouped session, web-v-<id>) restores its window freely, as a split
        // region does.
        primary: this.sharedSession,
        base,
        activeWindowId: active,
        desiredSession: this.desiredSession,
        desiredWindowId: this.desiredWindowId,
        desiredWindowIndex: this.desiredWindowIndex,
        windows: this.layout.windows || [],
        placements: (this.layout.allWindows || []).map(w => ({ id: w.id, session: w.session || '' })),
        sessions: (this.layout.sessions || []).map(s => s.name),
      });
      // The window this first post-reconnect layout shows is where the fresh attach
      // PARKED us — the base session's current window — not somewhere the user went.
      // SplitManager's access-note (which sees this layout right after us) treats
      // any unseen window as a visit, so without this mark every reconnect stamped
      // the base session's parked window (typically its window 0) into the recents
      // strip. Marking it seen suppresses only this layout; the hop back below
      // lands on the desired window, whose OWN layout records the view as before.
      this._accessSeenId = plan.markSeen;
      if (plan.hop || plan.select) {
        // Same transient guard as goToWindow: the hop can emit an intermediate
        // layout showing the target window while still naming the base session,
        // which must not be recorded as a visit in a session it never had.
        if (plan.hop && plan.select) this._navSuppress = { id: plan.select, session: base };
        // Same reasoning one level up, for attention flashes rather than recents:
        // this layout is dispatched to SplitManager before the restore below lands,
        // so for one poll the region "shows" the parked window. Left unmarked, that
        // counts as having looked at it and cancels its flash.
        this._parkedWindowId = plan.park;
        // …and the window it goes back to was this view's before the drop: coming back
        // to it is no visit either (SplitManager._onUnitLayout). In a split every view
        // reconnects, and each landing recorded anew put the other view's window above
        // the one the Last used toggle should go back to (item 188).
        this._returnTo = plan.select || null;
        this._returnSession = plan.hop || null;
        // Claim the view we are on our way to, the same way a live switch does.
        // SplitManager saves a region's view from these when they are set, so a
        // persist triggered by this parked layout (the session half of the view
        // just changed, which is itself a trigger) records where we are GOING
        // rather than overwriting the saved view with the parking spot.
        if (plan.select) this._targetWindowId = plan.select;
        if (plan.hop) this._targetSession = plan.hop;
        // Both sends ride the same serialized ws (see goToWindow).
        // A shared session's window is left as tmux has it: the landing there is no
        // visit this device chose.
        if (plan.hop && !plan.select && this.sharedSession) this._suppressAccessNext = true;
        if (plan.hop) this.switchSessionAs('restore', plan.hop);
        if (plan.select) this.selectWindowAs('restore', plan.select);
        this._expectLanding({ window: plan.select, session: plan.hop });
        return;   // the resulting layout re-remembers the restored view
      }
    }
    // A second layout of the parking spot, the return not landed yet: keep waiting.
    if (this._returnPending(this.layout)) return;
    // Reached on every layout that is NOT an in-flight restore hop — including the
    // one the hop above lands on — so the parked marker clears itself the moment the
    // region is genuinely showing something.
    this._parkedWindowId = null;
    this.desiredWindowId = active;
    this.desiredSession = base;
    if (activeWin) this.desiredWindowIndex = activeWin.index;
    // Access recency is recorded centrally by SplitManager (focus + layout
    // transition, with arrow-browse suppression) — the single write path shared
    // by the toolbar strip and the Exposé sort. Nothing to mark here.
  }

  // This socket's size goes once its landing has decided (landing-hold.js sizeMayGo): the first
  // layout not moving, the landing's release, or output with no layout (a server without tmux).
  // Once per socket, with the keyboard (the focused view only), as the socket's open used to.
  _sizeOnLanding() {
    if (this._openSized || !this._land.sizeMayGo || !this.isConnected()) return;
    this._openSized = true;
    this.ensureSize();
    // A released screen is shown a frame later (_landingChanged): a hidden terminal cannot take
    // the keyboard, so the show does.
    if (this.terminalEl?.dataset?.landing) this._keyOnShow = true;
    else this._takeKeyboard();
  }

  // Focus this view's terminal when it opens or reconnects, but only if it is the
  // view the split has focused (keyboard-owner.js). Without the check, the last view
  // to reconnect took the keyboard while the highlight stayed on another.
  _takeKeyboard() {
    if (ownsKeyboard({ self: this, focused: this.manager?.focusedView, covered: !!this.cover })) {
      this.terminal?.focus();
    }
  }

  // A finger tap that only moves the focus (worklist item 217, user 2026-11-27): with both
  // terminals drawn, a tap on the one without the focus is decided first as that focus move
  // (tap-keyboard.js tapMovesFocus) and goes through focusByTap, which is the app's `focus`
  // intent while it writes the view (view-gate.js) and the page's own focus otherwise. No
  // keyboard, no cursor tap, no closing of a panel, and the program gets no click: the emulated
  // mouse events that follow the tap are swallowed. True when the tap was that.
  _focusTapOnly(e) {
    const m = this.manager;
    if (!m || typeof m.tapMovesFocus !== 'function' || typeof m.focusByTap !== 'function') return false;
    if (m.tapMovesFocus(this) !== true) return false;
    m.focusByTap(this);
    if (e?.cancelable) e.preventDefault();
    this._suppressMouseUntil = performance.now() + 700;
    return true;
  }

  // Give this unit keyboard focus. In the split, SplitManager overrides/augments
  // this to also mark the unit focused (show its sidebar, route shortcuts).
  focus() {
    this.terminal?.focus();
    if (this.onFocus) this.onFocus(this);
  }

  fit() {
    this.fitAddon?.fit();
  }

  // New text size. The container has not changed, so the ResizeObserver stays
  // quiet — refit and tell tmux the new cols/rows ourselves.
  setFontSize(px) {
    // Show all holds its own size; this is the one to come back to.
    if (this._pan?.takesFontSize(px)) return;
    if (!this.terminal || this.terminal.options.fontSize === px) return;
    this.terminal.options.fontSize = px;
    this.fitAddon?.fit();
    this.sendResize();
  }

  // New face (a CSS font-family stack, font-family.js fontStack). Changes the
  // cell width, so it is a resize for tmux, same as the size.
  setFontFamily(stack) {
    if (!this.terminal || this.terminal.options.fontFamily === stack) return;
    this.terminal.options.fontFamily = stack;
    // The WebGL renderer caches rasterized glyphs; they are the old face's.
    try { this._webgl?.clearTextureAtlas?.(); } catch (e) {}
    this.fitAddon?.fit();
    this.sendResize();
    this._refitWhenFontLoads();
  }

  // Theme, weight and letter spacing (term-theme.js lookOptions). Weight and
  // spacing change the cell, so like a new face it is a resize for tmux.
  setLook(look) {
    if (!this.terminal) return;
    const o = this.terminal.options;
    const cellChanged = o.fontWeight !== look.fontWeight || o.letterSpacing !== look.letterSpacing;
    o.theme = look.theme;
    o.fontWeight = look.fontWeight;
    o.fontWeightBold = look.fontWeightBold;
    o.letterSpacing = look.letterSpacing;
    o.minimumContrastRatio = look.minimumContrastRatio;
    try { this._webgl?.clearTextureAtlas?.(); } catch (e) {}
    if (!cellChanged) return;
    this.fitAddon?.fit();
    this.sendResize();
    this._refitWhenFontLoads();
  }

  _refitWhenFontLoads() {
    const fonts = typeof document !== 'undefined' && document.fonts;
    if (!fonts?.load) return;
    const o = this.terminal.options;
    const spec = `${o.fontWeight || 400} ${o.fontSize}px ${o.fontFamily}`;
    // Already in when xterm measured: nothing to redo.
    let loadedBefore = false;
    try { loadedBefore = fonts.check(spec); } catch (e) {}
    if (loadedBefore) return;
    fonts.load(spec).then(() => {
      if (this.destroyed || !this.terminal) return;
      // xterm measured its cell in a fallback face and does not watch for fonts
      // arriving; any fontFamily change makes it measure again, so change it and
      // change it back.
      const f = this.terminal.options.fontFamily;
      this.terminal.options.fontFamily = `${f} `;
      this.terminal.options.fontFamily = f;
      try { this._webgl?.clearTextureAtlas?.(); } catch (e) {}
      const { cols, rows } = this.terminal;
      this.fitAddon?.fit();
      if ((cols !== this.terminal.cols || rows !== this.terminal.rows)
          && this.ws?.readyState === WebSocket.OPEN) this.sendResize();
    }).catch(() => {});
  }

  get fontSize() {
    return this.terminal?.options.fontSize ?? FONT_SIZE_DEFAULT;
  }

  // Tear the unit down: stop reconnecting, close the socket, dispose xterm and
  // observers. Used by the split manager when a region is closed.
  destroy() {
    this.destroyed = true;
    this._unholdSize?.();
    this._ls.dispose();
    this._outbox?.clear();
    this._settleOpen({ ok: false, reason: 'destroyed' });
    this._settlePings({ ok: false, reason: 'destroyed' });
    this._stopLiveness();    // else a closed region keeps pinging a dead socket forever
    if (this._blinkTimer) { clearTimeout(this._blinkTimer); this._blinkTimer = null; }
    if (this.onRecovery) this.onRecovery('forget', this);
    if (this._unsubScrollDefault) { try { this._unsubScrollDefault(); } catch (e) {} this._unsubScrollDefault = null; }
    if (this._unsubState) { try { this._unsubState(); } catch (e) {} this._unsubState = null; }
    // A gesture in flight holds document-level listeners; the container going away
    // does not take those with it.
    try { this._releaseGesture?.(); } catch (e) {}
    if (this._selGuard) { clearTimeout(this._selGuard); this._selGuard = null; }
    this._selGuardPress = null;
    if (this.resizeObserver) { try { this.resizeObserver.disconnect(); } catch (e) {} }
    this._resizeSettle?.reset();
    if (this.ws) { try { this.ws.onclose = null; this.ws.close(); } catch (e) {} }
    try { this.highlights?.dispose(); } catch (e) {}
    try { this.prose?.dispose(); } catch (e) {}
    try { this._unbindHostInput?.(); } catch (e) {}
    try { this._pan?.destroy(); } catch (e) {}
    try { clearTimeout(this._sf?.timer); this._sf?.strip?.destroy(); } catch (e) {}
    try { this._releaseTouch?.(); } catch (e) {}
    try { this._selHandles?.destroy(); } catch (e) {}
    try { this._live?.destroy(); } catch (e) {}
    try { this._capture?.destroy(); } catch (e) {}
    if (this.terminal) { try { this.terminal.dispose(); } catch (e) {} }
  }

  // Public API for components (sidebar / mobile controls) — resolve to THIS unit.
  selectPane(paneId) {
    this.sendMessage(MSG.TmuxSelectPane, paneId);
  }

  // Is this terminal on a session others show too? The primary view's main terminal is
  // (window-move.js); a split region and a named view's terminals have their own.
  get sharedSession() {
    return !!this.primary && !this.sessionName;
  }

  // Make `windowId` this terminal's session's current window. `why` is a reason of
  // window-move.js; on a shared session only the person's own action sends anything.
  selectWindowAs(why, windowId, { feed = false } = {}) {
    if (!mayMove({ move: 'select', why, shared: this.sharedSession })) return false;
    this._landingMove(why, { window: windowId });
    // Any other way of moving the pane ends the feed's pending preview; the feed's own
    // select is no visit either (it is recorded when the pane is tapped into).
    // Moving on from a window the feed settled on records it first (it was being seen).
    if (feed) this._suppressAccessIds.add(windowId);
    else { this.manager?._commitFeedWindow?.(this); this._feedShown = null; this.manager?.setFeedPreview?.(this, null); }
    this._pageNavAt = Date.now();   // the page moved this pane (SplitManager._swapOnTmuxSwitch)
    // The highlight belongs to the window being left. Dropped BEFORE the optimistic
    // paint below, so it never gets a frame over the new window's text — the layout
    // that follows would drop it anyway, but a round-trip later.
    if (viewLeftItsWindow({ shown: this._shownWindowId, next: windowId })) this._dropSelection();
    // Optimistic paint FIRST so the switch looks instant on every path that ends
    // here (sidebar click, ↑/↓ arrow-nav, Exposé click); the server's
    // select-window repaint overwrites it a beat later (authoritative).
    this.paintOptimistic(windowId);
    // (Access recency is recorded by SplitManager on the resulting layout change,
    // so arrow-browse suppression applies uniformly — see noteAccess.)
    this.sendMessage(MSG.TmuxSelectWindow, windowId);
    this._armLanding();
    return true;
  }

  // Blit the target window's cached capture into this unit's xterm immediately,
  // if a fresh-enough buffer exists. Guarded no-op otherwise (unchanged behavior).
  // captureCache is set by the SplitManager.
  paintOptimistic(windowId) {
    const cache = this.captureCache;
    if (!cache || !this.terminal) return false;
    const entry = cache.fresh(windowId);
    if (!entry) return false;
    this.showPicture(this.layout?.activeWindowId === windowId ? null : windowId);
    // Home + clear, then write the color-preserving snapshot.
    this.terminal.write('\x1b[H\x1b[2J');
    this.terminal.write(CaptureCache.decodeAnsi(entry));
    return true;
  }

  renameWindow(windowId, name) {
    // "<windowID> <name>" — windowID is "@N" so the first space delimits.
    this.sendMessage(MSG.TmuxRenameWindow, windowId + ' ' + name);
  }

  splitPane(horizontal) {
    this.sendMessage(MSG.TmuxSplitPane, horizontal ? 'h' : 'v');
  }

  // Create a window in `session` (empty = this pane's own session) and run the
  // `menu`-th entry of that session's new-window menu in it. The sidebar draws one
  // "+" per entry and passes its index; the toolbar chord passes none, meaning the
  // first entry — which for a stack-declared session is a plain shell.
  newWindow(session = '', menu = 0) {
    this._pageNavAt = Date.now();   // the page moved this pane (SplitManager._swapOnTmuxSwitch)
    this.sendMessage(MSG.TmuxNewWindow, newWindowPayload(session, menu));
  }

  // Reorder a window to ordinal position `targetPos` (0-based, in index order)
  // within `session`'s window list — the server bubbles it there via swap-window.
  // Driven by drag-and-drop in the sidebar; `session` is what lets its tree view
  // reorder a session this pane isn't attached to (empty = this pane's own).
  moveWindow(windowId, targetPos, session = '') {
    this.sendMessage(MSG.TmuxMoveWindow, windowId + ' ' + targetPos + (session ? ' ' + session : ''));
  }

  // Create a fresh session and switch this pane's view to it (the server picks the
  // name). Parity with newWindow(); driven by the sidebar's Sessions "+" button.
  newSession() {
    this.sendMessage(MSG.TmuxNewSession, '');
  }

  // Rename a session by its (current) logical name. Parity with renameWindow;
  // driven by double-clicking a session tab in the sidebar.
  renameSession(oldName, newName) {
    // "<oldName>\0<newName>" — BOTH halves are user-typed session names, so the
    // payload needs a separator neither can contain (see tmux-payloads.js). The
    // old first-space split aimed a rename of "my project" at "my".
    this.sendMessage(MSG.TmuxRenameSession, renameSessionPayload(oldName, newName));
  }

  // Replace `session`'s new-window menu — the list of commands its "+" buttons
  // offer (an empty list clears it). Driven by the plus row in the sidebar; the
  // server stores it on the session itself, so every client sees the same menu.
  setSessionCmds(session, cmds) {
    this.sendMessage(MSG.TmuxSetSessionCmds, sessionCmdsPayload(session, cmds));
  }

  // Kill a window by id (sidebar hover ×). Grouped sessions share the list, so the
  // server's kill-window by @id removes it from every pane.
  killWindow(windowId) {
    this.manager?.noteClosedHere?.({ window: windowId });
    this._pageNavAt = Date.now();   // the page moved this pane (SplitManager._swapOnTmuxSwitch)
    this.sendMessage(MSG.TmuxKillWindow, windowId);
  }

  // Kill a session by logical name (sidebar hover ×).
  killSession(sessionName) {
    this.manager?.noteClosedHere?.({ session: sessionName });
    this.sendMessage(MSG.TmuxKillSession, sessionName);
  }

  // Link a window into another session (drag a window tab onto a session tab).
  // The window keeps running and appears in both sessions afterwards.
  linkWindow(windowId, targetSession) {
    // "<windowID> <targetSession>" — windowID is "@N" so the first space delimits.
    this.sendMessage(MSG.TmuxLinkWindow, windowId + ' ' + targetSession);
  }

  // Unlink a window from `session` (empty = THIS pane's own), leaving it running in
  // the other sessions it's linked into (sidebar hover × when the window lives
  // elsewhere too). The sidebar's tree view names the session, because the row whose
  // × was clicked can belong to any of them.
  unlinkWindow(windowId, session = '') {
    this.manager?.noteClosedHere?.({ window: windowId });
    this.sendMessage(MSG.TmuxUnlinkWindow, windowId + (session ? ' ' + session : ''));
  }

  // The server's tmux state is the truth (user, 2026-12-20). `_targetSession` / `_targetWindowId`
  // say where this view is on its way to while a switch is in flight; they are a note, never the
  // state. A note dies with the socket its request went out on (the next connection's server never
  // heard of it), and with a refusal (the server just said the view is not where the note says).
  // A note left standing past either made every pick in the noted session a plain select the server
  // refused ("That window is not available here"), until a reload.
  _dropClaims() {
    this._targetSession = null;
    this._targetWindowId = null;
  }

  // Show `sessionName` in this terminal (its own client only), for a reason of window-move.js.
  switchSessionAs(why, sessionName) {
    if (!mayMove({ move: 'switch', why, shared: this.sharedSession })) return false;
    this._landingMove(why, { session: sessionName });
    this._pageNavAt = Date.now();   // the page moved this pane (SplitManager._swapOnTmuxSwitch)
    // Any region may switch sessions. The backend switches only THIS pane's own
    // tmux client (-c <its tty>) and RE-GROUPS a split onto the target session
    // (fresh grouped web-* session), so no pane ever couples with the console or
    // another pane — cross-session navigation is safe for every pane.
    this.sendMessage(MSG.TmuxSwitchSession, sessionName);
    this._armLanding();
    return true;
  }

  // Is this unit's ws currently usable for sending a request?
  isConnected() {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  // ----- liveness ---------------------------------------------------------------
  // The judgement lives in link-health.js; what follows is the machinery that feeds it
  // a clock, a Ping and the page's own events.

  _startLiveness() {
    this._lastTickAt = Date.now();
    this._judge();
  }

  _stopLiveness() {
    if (this._liveTimer) { clearTimeout(this._liveTimer); this._liveTimer = null; }
  }

  // Probe if a probe is due, re-read the verdict, tell the owner if it changed, and
  // re-arm for whenever the next thing could happen. Called from every event that could
  // move the answer (a frame arriving, a keystroke going out, the tab coming back) and
  // from its own timer in between — so there is no fixed interval anywhere, and a link
  // with nothing outstanding in a hidden tab schedules nothing at all.
  _judge() {
    this._stopLiveness();
    if (this.destroyed) return;
    const now = Date.now();

    // A gap much larger than anything we scheduled is OUR clock having stopped — a
    // suspended laptop, or this tab throttled in the background. Hand it to LinkHealth,
    // which forgives the silence without concluding anything from it, and probes.
    if (this._lastTickAt && now - this._lastTickAt > CLOCK_GAP_MS) this.link.resumed(now);
    this._lastTickAt = now;

    if (this.link.dueProbe(now) && this.isConnected()) {
      this.link.probeSent(now);
      this._pingsSent += 1;
      // Straight down the socket rather than through sendMessage: a Ping is not an ask
      // (the prober books it as one itself), and it must not tick the activity spinner —
      // a spinner that advanced on its own heartbeat would say "tmuxtogo is driving tmux"
      // when nobody is.
      try { this.ws.send(MSG.Ping); } catch (e) { /* the close handler will deal with it */ }
    }

    const state = this.link.state(now);
    if (state !== this._linkState) {
      this._linkState = state;
      if (this.onConnectionChange) this.onConnectionChange(this);
      // An open socket that stopped answering: nobody else retries it (page-recovery.js).
      if (state === LOST && this.isMute()) {
        if (isLauncherOwned()) notifySocketClosed(this, { mute: true });   // the launcher's ladder reopens it
        else if (this.onRecovery && !isDriven()) this.onRecovery('mute', this);
      }
    }

    const at = this.link.nextEventAt(now);
    if (at) this._liveTimer = setTimeout(() => this._judge(), Math.max(16, at - now));
  }

  // The page-level events that tell us our knowledge is stale — the tab becoming
  // visible, the window regaining focus, the OS reporting the network back. Wired once
  // by SplitManager (see _watchPageLiveness) and fanned out to every region: this is
  // what makes coming back to the app produce an answer in about a second instead of
  // whenever the next beat happened to land.
  noteWake() {
    this.link.setActive(true);
    this.link.resumed(Date.now());
    this._judge();
  }

  // Ask the server for a Pong now (a returning view waits on one: view-identity.js
  // ViewReturn). Booked as the prober's own probe, so the link's verdict stays right.
  probeLink() {
    if (this.destroyed || !this.isConnected()) return;
    this.link.probeSent(Date.now());
    this._pingsSent += 1;
    try { this.ws.send(MSG.Ping); } catch (e) { /* the close handler will deal with it */ }
    this._judge();
  }

  // ----- landing hold (landing-hold.js, item 190) ---------------------------------
  // Is this terminal on its way to another view (a landing the page sent and the layout
  // does not show yet)?
  _landingPending() {
    const l = this.layout;
    if (!l) return false;
    return landingPending({
      activeWindowId: l.activeWindowId,
      session: l.sessionBase || l.sessionName || '',
      targetWindowId: this._targetWindowId,
      targetSession: this._targetSession,
    });
  }

  // ----- state.landing (landing-state.js, item 319) -------------------------------
  // The reconnect's landing (or a re-pick) was sent: it ends at its goal, or at the Pong of a
  // Ping sent after it (every layout owed for the command comes before that Pong).
  _expectLanding(goal) {
    if (!goal.window && !goal.session) return;
    let ping = 0;
    if (this.isConnected()) { this.probeLink(); ping = this._pingsSent; }
    this._ls.expect(goal, ping);
  }

  // A move of this pane by `why`: the reconnect's own is the plan's (_expectLanding); the view
  // return's re-pick is one more landing; anything else is the person moving the view.
  _landingMove(why, goal) {
    if (why === 'restore') return;
    if (why === 'repick') {
      // Merged with a goal still open (a hop and its select are two commands).
      const g = this._ls.goal;
      this._expectLanding({ window: goal.window || g?.window || null, session: goal.session || g?.session || null });
    } else this._ls.moved();
    this._pokeLanding();
  }

  // Is the reconnect's return (its hop, its select) still on its way in layout `l`?
  _returnPending(l) {
    return reconnectReturnPending({
      returnTo: this._returnTo, returnSession: this._returnSession, parked: this._parkedWindowId,
      active: l.activeWindowId, session: l.sessionBase || l.sessionName || '',
      target: this._targetWindowId, targetSession: this._targetSession,
      windows: (l.windows || []).map((w) => w.id), sessions: (l.sessions || []).map((x) => x.name),
    });
  }

  // Everything that must be quiet for a settled landing (the owner's half of landing()).
  landingNow() {
    if (this.destroyed) return false;
    const l = this.layout;
    const quiet = !(this._land.hidden || this.terminalEl?.dataset?.landing)
      && !(l && this._returnPending(l))
      && !(l && this.manager?.viewReturnPending?.(this))
      && !this.prose?.busy;
    return this._ls.landing({ quiet });
  }

  // The window the visible terminal draws (for tests): null while the screen is held hidden.
  // The layout's active window, or the picture painted over it (paintOptimistic). Output
  // follows the layout on the wire, so it is the layout's window a beat before its text.
  drawnWindowId() {
    if (this._land.hidden || this.terminalEl?.dataset?.landing) return null;
    return this._pictureOf?.windowId || this.layout?.activeWindowId || null;
  }

  _pokeLanding() { try { this.manager?._refreshLanding?.(); } catch (e) { /* the owner is gone */ } }

  // A landing command went down while held: a Ping after it bounds the wait (its Pong comes
  // after the layout that answers the command, landed or not).
  _armLanding() {
    if (!this._land.hidden || !this.isConnected()) return;
    this.probeLink();
    this._land.armed(this._pingsSent);
  }

  // The hold's answer: hide the screen now, or show it once what has arrived is drawn.
  _landingChanged(change) {
    if (!change) return;
    const el = this.terminalEl;
    paintStep(this, change === 'hold' ? 'landing held' : 'landed');
    if (change === 'hold') {
      if (el) el.style.visibility = 'hidden';
      if (el) el.dataset.landing = '1';
      this._armLanding();
      return;
    }
    // Released: everything received is parsed first (an empty write's callback), and the
    // screen is shown in the frame after xterm's render of it, so the first frame seen is
    // the window landed on. The page's loading screen goes with it (the primary), if output
    // has come; otherwise on the first output, as always.
    // Shown is one of the things a settled landing waits for (landingNow): it hears it here, not
    // at whatever event comes next (on the phone, the cover lifted only at the next layout).
    const show = () => {
      if (this.destroyed || this._land.hidden) return;
      if (el) { el.style.visibility = ''; delete el.dataset.landing; }
      if (this._keyOnShow) { this._keyOnShow = false; this._takeKeyboard(); }
      // The landing ended: tmux has the size of the terminal now shown (a layout that moved while
      // held reached tmux through the observer, or here).
      this.ensureSize();
      this._pokeLanding();
    };
    const done = () => {
      if (globalThis.requestAnimationFrame) globalThis.requestAnimationFrame(show); else show();
      if (this.primary && firstPaint() && this._land.outputSeen) finishFirstPaint(this);
    };
    if (this.terminal) this.terminal.write('', done); else done();
  }

  noteHidden() {
    this.link.setActive(false);
    this._judge();
  }

  // Is this region the page's one idle prober (SplitManager._syncProber: the focused
  // region on screen)? The others probe only when used or woken (link-health.js).
  setProber(v) {
    if (this.link.setProber(v)) this._judge();
  }

  // The idle probe's period for the network path the host reported (setNetworkPath).
  setIdleProbeMs(ms) {
    if (this.link.setIdleProbeMs(ms)) this._judge();
  }

  // The cursor blinks while something happens: input (true) starts it again, output only
  // keeps a blinking one going; BLINK_QUIET_MS after the last of either it stops. One
  // timer, re-armed only when it fires early (not on every frame).
  _cursorAwake(input) {
    const t = this.terminal;
    if (!t || this.destroyed) return;
    this._blinkLast = Date.now();
    if (input && !t.options.cursorBlink) t.options.cursorBlink = true;
    if (t.options.cursorBlink && !this._blinkTimer) this._blinkTimer = setTimeout(() => this._cursorQuiet(), BLINK_QUIET_MS);
  }

  _cursorQuiet() {
    this._blinkTimer = null;
    if (this.destroyed || !this.terminal) return;
    const left = this._blinkLast + BLINK_QUIET_MS - Date.now();
    if (left > 0) { this._blinkTimer = setTimeout(() => this._cursorQuiet(), left); return; }
    this.terminal.options.cursorBlink = false;
  }

  // A tap or click on this terminal: after a quiet spell, probe its link now.
  noteTouch() {
    this.link.touched(Date.now());
    this._judge();
  }

  noteOnline(v) {
    this.link.setOnline(v);
    if (v) this.link.resumed(Date.now());
    this._judge();
  }

  // live / slow / lost for THIS region — what the toolbar spinner is a picture of.
  // The closed-socket latch is applied here rather than inside LinkHealth's own
  // `_everOpen` because it is this unit that knows the difference between a first
  // connect and a retry: the socket spends its first moments in CONNECTING, which is
  // indistinguishable from a reconnect attempt by readyState alone, and warning on
  // every page load would be worse than the bug this fixes.
  linkState() {
    if (this._wasClosed && !this.isConnected()) return LOST;
    return this.link.state(Date.now());
  }

  // Open, but not answering. Kept separate from the closed case because the two need
  // different words: a closed socket is already being retried and "wait" is honest
  // advice, a mute one is not being retried by anybody.
  isMute() {
    return this.isConnected() && this.link.isMute(Date.now());
  }

  // How long the oldest thing we are waiting on has gone unanswered — the number the
  // spinner's tooltip counts out loud. Read at hover time, so it is always current.
  waitedMs() {
    return this.link.waitedMs(Date.now());
  }

  // Have we LOST the connection to tmux (as opposed to never having had it yet)?
  //
  // Two different failures, one answer. The socket may be CLOSED: the server runs this
  // region's tmux client on the far end of it, so tmux dying, the server dying and the
  // network dropping all arrive as a close. Or the socket may be OPEN AND MUTE, which
  // is the one that actually strands you — see the liveness block above.
  //
  // What the closed half must not report is the ordinary boot: the socket spends its
  // first moments in CONNECTING, which is indistinguishable from a reconnect attempt by
  // readyState alone. Hence the latch — only a socket that has closed at least once can
  // be "lost", and it stays lost across the CONNECTING gaps of the retry loop (which
  // would otherwise strobe the warning once per retry) until a retry actually opens.
  connectionLost() {
    return this.linkState() === LOST;
  }

  // Request server-global capture buffers over THIS unit's ws. The reply (a
  // TmuxCaptureData frame) returns on the same ws and is routed to the shared
  // CaptureCache via onCaptureData. windows: 'all' or an array of window ids;
  // have: window id -> the screen hash already held (CaptureCache.request).
  // v 2: the reply carries only what changed (CaptureCache.ingest).
  sendCaptureRequest(windows = 'all', force = false, have = undefined) {
    if (!this.isConnected()) return false;
    this.sendMessage(MSG.TmuxCaptureRequest, JSON.stringify({ windows, force, have, v: 2 }));
    return true;
  }

  // Ask the server to save a window's pane buffer to a file on the machine tmux
  // runs on. The server re-captures the pane itself (so the file matches the
  // browser download) and resolves a relative path against the pane's own working
  // directory. The outcome comes back as a TmuxSaveResult -> onSaveResult.
  // `dir` is the save directory the user picked in the dropdown (see
  // save-target.js); the server validates it and may still refuse.
  // `overwrite` is the answer to the server's "that file already exists"
  // refusal, which it never assumes: a save into a taken name comes back as a
  // question (see savepath.go) and only a request carrying this replaces the file.
  // `scope` picks WHICH buffer gets written — the whole scrollback or just the
  // visible screen (see save-scope.js). The server honors the same two words for
  // the download below, so the dropdown's choice means one thing everywhere.
  sendSavePaneFile(windowId, path, dir = '', overwrite = false, scope = '') {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxSavePaneFile,
      JSON.stringify({ windowId, path, dir, overwrite, scope }));
  }

  // Ask for a window's ENTIRE pane buffer — tmux history plus the visible screen
  // — for a browser download. Read-only on the server (it forks `capture-pane
  // -S -`), so it works on a read-only tmuxtogo, which is the point: downloading
  // is the one save that asks nothing of anyone's filesystem.
  //
  // `token` comes back on the reply. The browser gives up on a slow read and the
  // user can click again, so a reply has to identify the request it answers —
  // without that, a late first answer would satisfy the second download with the
  // buffer from before.
  sendScrollbackRequest(windowId, token) {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxScrollbackRequest, JSON.stringify({ windowId, token }));
  }

  // Ask for a window's whole pane buffer to SEARCH it. Read-only, like the
  // download above; the reply is a TmuxFindData -> onFindData, carrying the
  // same token and the pane the text came from.
  sendFindRequest(windowId, token) {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxFindRequest, JSON.stringify({ windowId, token }));
  }

  // A scrollback reader's read: text=true for a snapshot of the whole buffer,
  // false for a poll (the counters, and the lines since the snapshot's anchor). Deliberately not a TMUX_MSG_TYPES member: the
  // poll runs every few seconds on the reader's own behalf, and must neither
  // spin the activity indicator nor count as the user waiting on the link.
  // store: keep the snapshot in tmux as the capture buffer of that name; restore:
  // read the stored capture of that name back instead of a pane (capture-names.js).
  sendReaderRequest({ windowId = '', paneId = '', token = 0, text = false, anchor = '', mark = false, store = '', restore = '' } = {}) {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxReaderRequest, JSON.stringify({ windowId, paneId, token, text, anchor, mark, store, restore }));
  }

  // Patch the shared scrollback marks: { put: [mark…], remove: [id…] }.
  sendMarksPatch(patch) {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxMarksAction, JSON.stringify(patch));
  }

  // The shared clips' traffic (copy-buffer-store.js): kind 'request' reads
  // buffers' text, 'action' writes or deletes one. Not TMUX_MSG_TYPES members —
  // they run on the store's behalf, not as something the user is waiting on.
  sendBufferMessage(kind, body) {
    if (!this.isConnected()) return false;
    const type = kind === 'action' ? MSG.TmuxBufferAction : MSG.TmuxBufferRequest;
    return this.sendMessage(type, JSON.stringify(body));
  }

  // Scroll copy mode to one find match and have tmux highlight it: line/col as
  // the TmuxFindData text numbers them, and the tmux search that lands on it
  // (scrollback-find.js tmuxSearchFor). Enters copy mode if the pane is not in
  // it, so the flag is set here the way the wheel sets it; the server answers
  // with the real mode either way.
  sendFindReveal(paneId, line, col, search) {
    if (!this.isConnected()) return false;
    const sent = this.sendMessage(MSG.TmuxFindReveal, JSON.stringify({ paneId, line, col, search }));
    if (sent && !this.inCopyMode) this.inCopyMode = true;
    return sent;
  }

  // Ask where a save for this window WOULD land — which directory a relative path
  // resolves against, whether tmuxtogo can see the pane's own directory at all, and
  // whether it is containerized. Writes nothing; the reply is a TmuxSaveInfo ->
  // onSaveInfo. Sent when the save dropdown opens, so the answer is on screen
  // before the user commits to a name (see save-target.js).
  sendSaveInfoRequest(windowId, dir = '') {
    if (!this.isConnected()) return false;
    this.sendMessage(MSG.TmuxSaveInfoRequest, JSON.stringify({ windowId, dir }));
    return true;
  }

  // Ask how big this window's scrollback is and how much of it is used. Read-only
  // on the server (`list-panes -F` + `show-options -v`), so it answers on a
  // read-only tmuxtogo too: seeing how full a buffer is changes nothing. The reply
  // is a TmuxHistoryInfo -> onHistoryInfo.
  sendHistoryInfoRequest(windowId) {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxHistoryInfoRequest, JSON.stringify({ windowId }));
  }

  // Change a scrollback buffer: 'default' (what NEW windows are born with),
  // 'resize' (rebuild this window's panes at a new size — destructive, hence
  // `force`; `rerun` asks that panes tmux knows a launch command for come back
  // running it rather than as bare shells), or 'clear'. The reply is the same TmuxHistoryInfo frame, carrying
  // the outcome AND the numbers it produced, so the panel can never report a
  // change beside figures from before it.
  sendHistoryAction(windowId, action, limit = 0, force = false, rerun = false) {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxHistoryAction,
      JSON.stringify({ windowId, action, limit, force, rerun }));
  }

  // Ask what tmux's own settings are. Read-only on the server (`show-options -g
  // -v`), so it answers on a read-only tmuxtogo too — the menu shows the state and
  // the toggle below is the part that needs -w. The reply is a TmuxSettings ->
  // onTmuxSettings.
  sendSettingsRequest() {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxSettingsRequest, '');
  }

  // Draw or hide tmux's own status line (`set-option -g status on|off`), and
  // record the choice so tmuxtogo stops hiding it by default. The reply is the same
  // TmuxSettings frame carrying the state tmux was left in, so the checkbox is
  // never drawn from what we ASKED for — only from what happened.
  sendStatusBar(on) {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxSettingsAction, JSON.stringify({ statusBar: !!on }));
  }

  // Let a program inside a pane put text on THIS browser's clipboard, or stop it
  // (`set-option -g set-clipboard on|external`). Stock tmux drops an application's
  // OSC 52, which is why "(c to copy)" in a program on the far end appears to do
  // nothing; tmuxtogo turns it on when it attaches, and this is the switch that
  // says otherwise. Same reply as the status line — one setting per frame.
  sendClipboard(on) {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxSettingsAction, JSON.stringify({ clipboard: !!on }));
  }

  // Switch tmux's `after-rename-window` hook — the command tmux runs whenever a
  // window is renamed. With a window id it switches that ONE window's opt-in
  // instead, leaving the hook itself alone. Same reply frame as the two above.
  //
  // Neither form ever sends a hook COMMAND: the server restores what it stashed,
  // so a browser cannot make a tmux server run something new. See
  // pkg/tmux/rename_forward.go.
  sendRenameForward(on, windowId = '') {
    if (!this.isConnected()) return false;
    return this.sendMessage(MSG.TmuxSettingsAction,
      JSON.stringify({ renameForward: !!on, window: windowId || '' }));
  }

  enterCopyMode() {
    this.sendMessage(MSG.TmuxCopyMode, '1');
    this.inCopyMode = true;
  }

  exitCopyMode() {
    this.sendMessage(MSG.TmuxCopyMode, '0');
    this.inCopyMode = false;
  }

  // Back to live output: out of copy mode, and the crop following the cursor
  // again. The "Live ↓" button (back-to-live.js).
  goLive() {
    if (this.inCopyMode) this.exitCopyMode();
    this._followIfPanned(true);
    this._live?.render();
  }

  // A panned crop follows the cursor again (TmuxPan {follow}). Only when the view
  // says it is panned, unless `force`.
  _followIfPanned(force = false) {
    const v = this._pan?.view;
    if (!force && !(v && v.pan)) return;
    if (v) v.pan = false;            // until the server's answer says otherwise
    this.sendMessage('b', JSON.stringify({ follow: true }));
    this._pan?.render();
  }

  // Switch scroll-wheel behavior (one of SCROLL_MODES); called from the sidebar
  // cycle button. Switching to plain 'app' leaves copy mode so you aren't stuck
  // scrolled up in history; the adaptive modes may re-enter it on their own.
  setScrollMode(mode) {
    this.scrollMode = normalizeScrollMode(mode);
    stateStore.patchSection('renderer', { scrollMode: this.scrollMode });
    if (this.scrollMode === 'app' && this.inCopyMode) {
      this.exitCopyMode();
    }
  }

  // Switch mouse click/drag behavior (one of MOUSE_MODES); called from the toolbar
  // cycle button. Unlike the scroll modes this never touches copy mode: the whole
  // point of the setting is that selecting no longer requires a mode change, so
  // changing it shouldn't cause one either.
  setMouseMode(mode) {
    this.mouseMode = normalizeMouseMode(mode);
    stateStore.patchSection('renderer', { mouseMode: this.mouseMode });
    // A gesture that was mid-flight was arbitrated under the OLD rules; drop it
    // rather than resolve it under rules the user just changed.
    this._releaseGesture?.();
  }

  // Pull every OSC 52 clipboard write out of one chunk of terminal output and put
  // what it carried into the copy ring. Returns the chunk with those sequences
  // removed — and with any sequence that is only PART WAY here held back until the
  // rest arrives (see osc52.js, which owns the parsing).
  //
  // Two quite different things arrive down this path, and both belong in the ring:
  //
  //   • tmux's OWN copy — a mouse drag in copy mode, `y`, copy-pipe -w — which tmux
  //     forwards to its client as OSC 52. Without this, half the ways to copy in
  //     this app would bypass the buffers.
  //   • an APPLICATION's copy: the "(c to copy)" a program offers for a URL or a
  //     token it wants you to have. That one reaches us only when tmux is set to
  //     forward it (`set-clipboard on`) — stock tmux drops it, which is why tmuxtogo
  //     turns it on when it attaches. See pkg/tmux/settings.go.
  //
  // When the same copy reaches the ring twice (⌘C over an xterm selection, then
  // tmux's own OSC 52 moments later), the ring's duplicate guard collapses it to
  // one entry.
  //
  // Either way nothing on screen says a copy happened, so the toolbar says
  // "Clipboard copy: …" for a few seconds — unless it is a copy this page made
  // itself a moment ago coming back (copy-notice.js has the one rule).
  handleOSC52(data) {
    const { text, copies } = this._osc52.feed(data);
    for (const copied of copies) {
      const notice = copyNotices.forTerminal(copied);
      copyBuffers.copy(copied);
      if (notice && this.onNotice) this.onNotice(notice);
    }
    return text;
  }
}

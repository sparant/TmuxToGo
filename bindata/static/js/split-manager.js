// SplitManager — owns the TerminalUnits of the split view, laid out as a tree of
// left|right and top/bottom splits (split-tree.js), a focused unit, and ONE shared
// sidebar. The first unit is the PRIMARY region on the shared base session (stays in
// sync with the ssh console); each added region gets a freshly generated
// grouped-session name so it has its own current window while sharing the window list.
//
// THE NAVIGATION MODEL (the invariants every switcher relies on):
//   1. focusedUnit is the ONE navigation target. Every switcher — sidebar window
//      tabs, sidebar session tabs, sidebar arrow keys, toolbar recents, Exposé —
//      changes what the FOCUSED view shows, even when that means the view hops to
//      another session. Exactly what happens with no split at all: picking a window
//      replaces the window in the view you are in. A window does NOT remember which
//      view it was last in and go back there — that made the split sticky, every
//      window pulling its own view to the front instead of landing where you were.
//      (A tab dropped onto a view names that view outright; moveWindowTo is that
//      path.)
//   2. A window is VISIBLE in at most one view. Picking a window another view is
//      showing does not mirror it: the focus moves to that view, and nothing moves
//      (hovering it makes that view throb, the focused one stays as it is). Only a
//      tab DROPPED on a view names that view, and then the two views TRADE windows
//      (see region-move.js). occupiedWindowIds() is the one source of "on screen
//      elsewhere" — the keyboard walkers skip those windows, and a new split's
//      auto-pick avoids them.
//   3. A pane's LOGICAL session is layout.sessionBase (the server resolves a
//      split's ephemeral web-* grouped session to the group's base). All display
//      and comparison uses it; the web-* shadow names never surface.
//   4. Recency has ONE write path (noteAccess -> captureCache.accessed,
//      persisted) shared by the toolbar strip and the Exposé sort.
//   5. Cross-session navigation is safe for any pane: the backend switches only
//      the pane's own tmux client (-c <its tty>) and re-groups split panes onto
//      the target session, so panes never couple with the console or each other.
//   6. A window the preview is SHOWING does not also hold a recents tab — it is on
//      screen already, and the strip's few slots are for windows that are not. The
//      ENTRY stays (the tab comes back, in place, when the preview lets go); only
//      the tab stands down. See recents-strip.js.
//
// One-sidebar illusion: there is a SINGLE <tmuxtogo-sidebar> element, always in the
// same spot, bound to whichever region is FOCUSED. Clicking a region's terminal
// focuses it and the shared sidebar re-points to reflect/control that region.
import { mayMove, ClosedHere, swapWhy } from './window-move.js';
import { CAPTURE_APPS, appToKeep, captureAppOf, captureAppStored, noteApp } from './capture-apps.js';
import { clearAllCaptures, CAPTURE_NAMES, captureNameOf, captureNamePatch, cleanCaptureName, compactCaptureNames, sidebarCover } from './captures-panel.js';
import { toPage } from './cursor-tap.js';
import { panelsAside, tapMovesFocus } from './tap-keyboard.js';
import { clipCardPlace } from './clip-card-place.js';
import { TwoFingerSwipe } from './two-finger-swipe.js';
import { TerminalUnit, MSG } from './terminal-unit.js';
import { CaptureCache } from './capture-cache.js';
import { linkSummary } from './link-status.js';
import { createPageRecovery, recoveryWords, PAUSED, TRYING, WAITING } from './page-recovery.js';
import { isDriven, isLauncherOwned, standsDown } from './link-driven.js';
import { currentLauncher } from './launcher-boot.js';
import { HoverPreview } from './hover-preview.js';
import { WorkAlerts, AlertsPersistence, hiddenAlerts, alertOf } from './work-alerts.js';
import {
  clampRecentsMax, recentsPrefs, RECENTS_MIN, RECENTS_MAX, RecentsPersistence,
  visibleRecents, offStripRecents, admitRecent, stripPans, stripCap, trimRecentsHistory, reorderVisibleRecents,
  recentsOrder, switchRecentsOrder, ORDER_RECENT,
  RECENT_DRAG_TYPE, parseRecentDrag, carriesRecentDrag, mergePageLocal,
} from './recents-strip.js';
import { planRegionMove } from './region-move.js';
import { pickPlan, hopStep } from './window-pick.js';
import {
  ROW, COL, leaf, leaves, splitLeaf, splitAll, removeLeaf, replaceKey, moveBranch, focusAfterClose, evenAt,
  toShape, fromShape, shapeSignature, sizesOf, withSizes, setSizesAt, mapKeys,
} from './split-tree.js';
import { windowTitle } from './window-label.js';
import { captureStamp, captureSource } from './capture-head.js';
import { workBadge } from './stoplight.js';
import { buildMruOrder, pickSplitWindow, pickSessionWindow, mergeViewItems } from './mru-order.js';
import { returnIsVisit, feedIsVisit, focusCommitsPreview, focusIsVisit } from './visit-rule.js';
import { lastUsedWindows, lastUsedStops, captureTileName, isCaptureStop, isServiceStop, HOST_STEP_IDLE_MS, HOST_TRANSIT_MS, HOST_AIM_MS, stepIndex, stepOrder, hostStepGate, hostEndPlan, hostIdleCommits, REVERT_HIGHLIGHT } from './last-used.js';
import { SplitPersistence, readSplitState, storedView } from './split-state.js';
import {
  pageViewId, pageStartWindow, viewSection, viewSession, ViewBeats, otherViewWindows, anyLiveView, prunableSections,
  pickViewStart, freeWindowCount, viewOfSection,
  ViewReturn, viewBeatStep, planViewReturn, pageScope, inScope,
  sectionAway, planViewSwap, swapStep, mergeOwnView, incomingSwap, awayTargets, swapToken, parseViewId,
} from './view-identity.js';
import { resolveRestoreView, planRestoreLanding, bootIsVisit } from './restore-view.js';
import { findHandler } from './host-bridge.js';
import { isTouchOnly } from './phone-width.js';
import { saveResultBanner } from './save-target.js';
import {
  KIND, kindOf, kindOfId, kindTraits, remembers, windowItem, captureItem, markItem, clipItem, markIdOf, clipIdOf,
  sameItem, tabActive, recencyKey, itemTitle, legacyServiceNameOf,
} from './view-item.js';
import { ServiceFrames } from './service-frames.js';
import { DEFAULT_SAVE_SCOPE, normalizeScope, isScrollback, fetchingText } from './save-scope.js';
import { FindSession, findMatches, findScopeOf, staleAfterMs, FIND_SCOPE_SCREEN } from './scrollback-find.js';
import { hostInput, deepActiveElement } from './host-input.js';
import { pickFocus, pickTarget, PICK_SOURCE } from './pick-focus.js';
import { ringStates, viewHolding, isControlFocus, applyRing, panelHolding, panelRings, hostRings, normalizeHostKeys, keyPanelName } from './focus-ring.js';
import { ReaderView } from './reader-view.js';
import { MarkStore, newMark } from './scrollback-marks.js';
import { captureName, parseCaptureName, isCaptureName } from './capture-names.js';
import { capRingOf, capRingChanged, pinAction, sizeAction, windowNeedsBump } from './capture-ring.js';
import { PinSet, pinRegExp, MAX_PINS, activeMatchers } from './find-highlights.js';
import {
  ACTION_DEFAULT, ACTION_PERSIST, ACTION_RESIZE, ACTION_CLEAR, actionBanner, formatBytes,
} from './scrollback.js';
import {
  transferUrl, probeBanner, uploadBanner, uploadProgressText,
} from './file-transfer.js';
import { IS_MAC, chord } from './os.js';
import { FONT_SIZE_DEFAULT, clampFontSize, loadFontSize, saveFontSize } from './font-size.js';
import { fontStack, loadFontFamily, saveFontFamily } from './font-family.js';
import { applyThemeCss, loadTheme, saveTheme, saveAppearance, setSystemDark, loadWeight, saveWeight, loadSpacing, saveSpacing, lookOptions } from './term-theme.js';
import { stateStore, commonStore } from './state-store.js';
import { wireCommonState } from './common-migrate.js';
import { viewProfile } from './view-profile.js';
import { lookSnapshot, lookChangedKeys } from './look-storage.js';
import { BOTTOM_BAR_KEY, BOTTOM_BAR_EVENT, loadBottomBar } from './bottom-bar.js';
import { FONT_SIZE_KEY } from './font-size.js';
import { FONT_FAMILY_KEY } from './font-family.js';
import { settings } from './settings-registry.js';
import { proseMode, WEBGL_REASON } from './prose-mode.js';
import { setProse, monoOverride } from './applications.js';
import './components/applications-panel.js';
import { windowGoneTest } from './window-gone.js';
import { clientStore } from './client-store.js';
import { READ_ONLY_NOTICE, writeAuthority } from './write-guard.js';
import { copyBuffers } from './copy-buffer-store.js';
import { copyTextLater } from './clipboard.js';
import { touchBubble, findBubble, isCoarsePointer } from './touch-bubble.js';
import { openPasteBox } from './paste-box.js';
import { readClipboardForPaste, uploadPastedImage, pastedPathText } from './image-paste.js';
import { SOURCE, syncGlows } from './preview-glow.js';
import { installPreviewDismiss } from './preview-dismiss.js';
import { pointerOrigin } from './pointer-origin.js';
import { bindDoubleTap } from './double-tap.js';
import { findKeep } from './find-keep.js';
import { normalizeSwipeOrder, swipeStops, stripStops, runFor } from './swipe-order.js';
import { tmuxIdOf } from './item-ref.js';
import { IDLE_PROBE_MS, IDLE_PROBE_EXPENSIVE_MS } from './link-health.js';
import { ActivityClock } from './capture-refresh.js';
import {
  OTHER_SECTION, INITIAL_OTHER, isSwapPick, nextOtherState, otherPlacement, keyboardInsetUp, otherStartWindow, storedOther, otherSectionPatch, normalizeOtherArgs,
  closeViewCommand,
} from './other-terminal.js';

export class SplitManager {
  constructor(container) {
    this.container = container;   // #app — holds .region elements, .divider bars, and the shared sidebar
    this.units = [];
    // Every window's #{window_activity} as last heard (capture-refresh.js): what the
    // capture surfaces (pinned tiles, Exposé, the sidebar's warming) refresh by.
    this.activityClock = new ActivityClock();
    // Scrollback readers (reader-view.js) on screen: each is what a pane shows, in
    // a pane of its own or over a pane's live view (see "views" below) — no tmux
    // client, no session, never saved in the shared split. Their reads are
    // matched back to them by token.
    this.readers = [];
    // Every reader's capture, on screen or not: a reader taken off screen is
    // parked (ReaderView.park), and the sidebar lists them all, which is where
    // one is shown again or deleted.
    this.captures = [];
    this._readerToken = 0;
    this._readerByToken = new Map();
    // The focused view, of either kind (focus). focusedUnit is the live view the
    // toolbar, sidebar and window commands act on: the focused pane's own, also
    // while a reader is shown over it — picking a window puts it in that pane.
    this.focusedView = null;
    this.focusedUnit = null;
    // The split's shape (split-tree.js), keyed by each unit's REGION element: regions
    // exist (and are in the DOM) before their unit does, because xterm measures its
    // container when it opens. Null until the primary is added.
    this.tree = null;
    // Everything the tree draws goes in here — nested .split-node containers, the
    // .region elements and the .divider bars between them. One box ahead of the shared
    // sidebar, so the panels on the right never take part in the split's layout.
    this.splitRoot = document.createElement('div');
    this.splitRoot.className = 'split-root';
    this.container.appendChild(this.splitRoot);

    // ONE client-side capture cache for the whole app. Requests go out over any
    // connected unit's ws (capture is server-global, so the connection is
    // irrelevant); every unit routes the TmuxCaptureData reply back here.
    this.captureCache = new CaptureCache((windows, force, have) => {
      const unit = (this.focusedUnit && this.focusedUnit.isConnected() && this.focusedUnit)
        || this.units.find((u) => u.isConnected());
      if (unit) unit.sendCaptureRequest(windows, force, have);
    });

    // The ONE transient-preview controller. Every switcher (toolbar recents, sidebar
    // rows + arrow browsing, Preview tiles) points at a window through this, and
    // commits through it — so "hovering shows it, acting switches to it" is a single
    // behavior with a single implementation rather than one popup per surface.
    this.hover = new HoverPreview(this);
    // A finger landing off the thumbnails puts a showing preview away, and does
    // nothing else (preview-dismiss.js).
    installPreviewDismiss(this);

    // The single shared sidebar (last child of #app; its own CSS floats it at the
    // right — viewport-fixed in overlay/collapsed mode, or a 330px column in
    // side-by-side mode). Regions are inserted BEFORE it.
    this.sidebar = document.createElement('tmuxtogo-sidebar');
    this.container.appendChild(this.sidebar);

    // The Exposé overlay (hidden until opened via Ctrl+Alt+F or the sidebar).
    this.expose = document.createElement('tmuxtogo-expose');
    this.expose.cache = this.captureCache;
    this.expose.manager = this;
    this.container.appendChild(this.expose);

    // Services on the remote machine (item 106, service-frames.js): asked of the launcher
    // now and every SERVICES_POLL_MS; nothing shows until it answers.
    this.services = new ServiceFrames(this);
    this.sidebar.services = this.services;
    this.services.start();

    // The keyboard-shortcuts overlay (hidden until opened via Ctrl+Alt+K or the
    // sidebar's "Keyboard shortcuts" button — makes the hotkeys discoverable).
    this.shortcuts = document.createElement('tmuxtogo-shortcuts');
    this.container.appendChild(this.shortcuts);

    // The ⌃⌥L switcher bar (components/mru-switcher.js): the recent windows as a row
    // of name boxes, opened by a second tap of L within one hold. See navigateMru.
    this.mruSwitcher = document.createElement('tmuxtogo-mru-switcher');
    this.mruSwitcher.addEventListener('mru-pick', (e) => this._commitMruSwitcher(e.detail.index));
    this.container.appendChild(this.mruSwitcher);

    // The split chooser (components/split-chooser.js, ⌃⌥V): the ways to split the
    // view, as boxes in the middle of the screen. See openSplitChooser.
    this.splitChooser = document.createElement('tmuxtogo-split-chooser');
    this.splitChooser.addEventListener('split-pick', (e) => {
      const unit = this.splitAdd(e.detail.dir, { span: e.detail.span });
      unit?.terminal?.focus();
    });
    this.splitChooser.addEventListener('split-cancel', () => this.focusedView?.focus?.());
    this.container.appendChild(this.splitChooser);

    // The help overlay (components/help-overlay.js): hold the chord's modifiers with
    // no key and it points at every part of the UI. It only ever listens — every
    // event still reaches the handlers below — and it reads the live UI through this
    // manager, so it is created here, ahead of _installControls, and on <body> so no
    // panel's stacking can cover it. A tab's first connection shows it once.
    this.help = document.createElement('tmuxtogo-help');
    this.help.manager = this;
    document.body.appendChild(this.help);

    // The live Preview: a docked edge bar plus up to four floating corner boxes, with
    // each previewed window carrying which of the two it is drawn on (see
    // preview-slots.js). Hidden until a window is added via Ctrl+Alt+I or the toolbar
    // button.
    // Reads from the same shared CaptureCache; any change to its set/hidden state
    // syncs the toolbar's preview buttons via onChange.
    this.pip = document.createElement('tmuxtogo-pip');
    this.pip.cache = this.captureCache;
    this.pip.manager = this;
    this.pip.onChange = () => { this._refreshToolbar(); this._syncPreviewPins(); };
    // A window row's pin in the sidebar: in or out of the preview, any window.
    window.addEventListener('tmuxtogo-preview-pin', (e) => {
      const d = e.detail || {};
      if (!d.windowId) return;
      // A service (item 106) is pinned only where a launcher answers for it.
      if (kindOfId(d.windowId) === KIND.INSTANCE && !this.services?.launcher) return;
      this.pip.toggleWindow(d.windowId, { index: d.index, name: d.name, session: d.session });
    });
    this.container.appendChild(this.pip);

    // Top toolbar (above #app): most-recently-accessed windows + sidebar toggle.
    // Recent-windows strip: entries keep a STABLE display position — re-accessing
    // a shown window never reorders it. Recency itself is NOT tracked here: the
    // single source of truth is this.captureCache.accessed (persisted), fed by
    // noteAccess() and also read by the Exposé "Last accessed" sort — one code
    // path for both. This list holds only the toolbar's bounded/stable view.
    // Persisted (shared 'recentTabs' section) so the strip survives a reload — see
    // _persistRecents/_restoreRecents. Recency lives in captureCache.accessed; this
    // list is the stable ORDER, which recency alone can't reconstruct.
    //
    // It is LONGER than the strip: the first recentsMax entries draw tabs and the rest
    // are the off-strip queue, waiting for a slot (see recents-strip.js). Only the user
    // (× on a tab) and a window dying take an entry out of it.
    // View items (view-item.js) — windows, readers' captures, marks — stable order.
    this.recentItems = [];
    // How many tabs the strip may draw. A shared pref (toolbar.recentMax) rather than
    // a constant — see recents-strip.js. Read BEFORE addUnit(): that path can already
    // reach noteAccess, which places entries against this cap.
    this.recentsMax = RECENTS_MAX;   // set from the profile below, once stripPans is known
    // …and how many there is ROOM to draw, measured by the toolbar against its own
    // width (setRecentsFit). Deliberately NOT shared: the pref is a property of the
    // workspace and belongs in the blob every client reads, but this is a property of
    // THIS browser window, and letting a narrow phone publish it would shrink the
    // strip on the wide monitor next to it. Starts at the ceiling so the strip renders
    // at full size on the first paint and is trimmed by the first measurement.
    this.recentsFit = RECENTS_MAX;
    // Inside the native app (a host bridge — installed before this constructor runs):
    // the window shown at connect is a visit (restore-view.js bootIsVisit), and the
    // strip pans rather than fits (recents-strip.js stripPans), as on any touch-only
    // screen.
    this.hosted = !!findHandler(globalThis);
    this.stripPans = stripPans({ hosted: this.hosted, touchOnly: isTouchOnly() });
    // Tabs kept and (panning strip only) tabs per page, from this view profile's blob.
    const rp = recentsPrefs(stateStore.section('toolbar'), this.stripPans);
    this.recentsMax = rp.kept;
    this.recentsPerPage = rp.perPage;
    // Stable (drag) or last used first (recents-strip.js recentsOrder); unset, last used
    // where the strip pans.
    this.recentsOrder = recentsOrder(stateStore.section('toolbar'), this.stripPans);
    // Must exist before addUnit() below: that path reaches _refreshToolbar (and so
    // _persistRecents) while the strip is still empty and unrestored. Bounded by the
    // history ceiling, not the tab cap: the queue is stored too, or a reload would
    // quietly close every tab that was waiting to come back.
    this._recents = new RecentsPersistence(stateStore, 'recentTabs');
    // Same no-write-before-first-read rule for the 'split' section, plus the
    // shared one (nothing before the tmux server's own blob has been seen) and the
    // adopt/touched bookkeeping — all of it in SplitPersistence, which is testable
    // without a DOM. `_splitRestored` mirrors its read flag for the per-client
    // focusedIndex write in focus(), which is not part of the shared section.
    //
    // An independent VIEW (view-identity.js) — a secondary app window — keeps its split
    // in a section of its own, 'split@<id>', instead: read and written there, never
    // mirrored from the shared one nor into it. It is that section's only writer, so its
    // own copy wins a collision with another client's write (registerMerge).
    this.viewId = pageViewId({ search: globalThis.location?.search || '', hosted: this.hosted });
    // Two views at most (a native host's profile `views: 'two'`, the phone): the main
    // terminal and the other terminal (other-terminal.js), and no way to make another.
    // Read from the host's init profile here, before the saved split is restored (which
    // then brings back no generic regions); the bridge keeps it current (setViewsCap).
    this._viewsCap = this.hosted && globalThis.__tmuxToGoHostInit?.profile?.views === 'two';
    this._other = { ...INITIAL_OTHER, unit: null };
    this._split = new SplitPersistence(stateStore, viewSection(this.viewId));
    // A view page opened on a window handed to it (`?view=<id>&start=@N`: the other terminal
    // shown in a second app window). It starts there over its saved layout, and the saved
    // layout is not adopted over it (the arrangement counts as this client's own).
    this._startWindow = pageStartWindow({ search: globalThis.location?.search || '', hosted: this.hosted });
    if (this._startWindow) this._split.markTouched();
    // Whose views keep out of each other's windows: one app instance's (the host's
    // instance id, profile `instance`); none for a plain browser, which is never refused a
    // window and refuses none (view-identity.js pageScope).
    this.viewScope = pageScope({ hosted: this.hosted, instance: globalThis.__tmuxToGoHostInit?.profile?.instance });
    // …except over a swap it has not followed yet (view-identity.js mergeOwnView).
    // The primary view's section too: its pages' edits are kept when another page's whole-blob
    // write replaced theirs at the same rev (the server keeps the first write of a rev).
    stateStore.registerMerge(this._split.sectionName, mergeOwnView);
    // The common blob: the `profiles` merge, this page's key in it, and the one-time copy of
    // the session order and the save directory from the profile blob (common-migrate.js).
    wireCommonState(stateStore, commonStore, viewProfile.key);
    // Off screen, as the host says (setAway): this view holds nothing (view-identity.js
    // sectionAway). And the last swap mark of its own section it followed (or found).
    this._away = false;
    this._lastSwapN = null;
    // Which windows OTHER views show (windowId -> view id, null = the primary view), as
    // their sections say while their heartbeats keep coming (_refreshViews).
    this._viewBeats = new ViewBeats();
    this._otherViews = new Map();
    this._otherViewsSig = '[]';
    // A view coming back from off screen or from a dropped socket holds its heartbeat
    // until it has checked the other views (_beginViewReturn).
    this._viewReturn = new ViewReturn();
    this._splitRestored = false;
    this._watchRefusedCopies();
    // Which WINDOWS — every window on the server, not just the five in the strip —
    // are flashing for attention because their stoplight dropped out of green while
    // you were looking elsewhere (see work-alerts.js). Every surface that can show a
    // window reads its flash from this one registry.
    this.workAlerts = new WorkAlerts();
    // …and kept across a reload. The flashes are derived from a sequence of polls, so
    // they used to die with the page — which meant refreshing the browser to get the
    // connection back after a laptop sleep silently answered every flash waiting for
    // you. Restored HERE, before addUnit() below can reach _refreshToolbar, so the
    // first poll compares against the baseline we left rather than against nothing.
    // (Per-tab store, not the shared blob — see AlertsPersistence for why.)
    this._alertState = new AlertsPersistence(clientStore, 'alerts');
    this._alertState.restore(this.workAlerts);
    // Every (session, window) placement on the server, marked with its alert — the
    // universe the registry was last run over, kept so the overflow arrow can be
    // recomputed (and survive a push that arrived without a directory).
    this._placements = [];
    // The flashing windows with nowhere to show themselves: not in the strip, not in
    // the preview, not on screen in any region. The strip's overflow arrow renders
    // them, and its click target is the first of them. Most recent first.
    this.overflowAlerts = [];
    this.toolbar = document.createElement('tmuxtogo-toolbar');
    this.toolbar.manager = this;
    this.container.parentNode.insertBefore(this.toolbar, this.container);
    // Find in scrollback: one session, over whichever pane is focused. The
    // toolbar draws it; see _setupFind.
    this._setupFind();
    this._setupMarks();
    // Keep the toolbar's toggle icon in sync with the sidebar's collapsed state.
    window.addEventListener('tmuxtogo-sidebar-collapsed', (e) => {
      this.toolbar.collapsed = !!e.detail?.collapsed;
    });

    this._installControls();
    this._startRecovery();
    this._watchPageLiveness();
    this._watchKeyFocus();

    // The primary/shared region (session '' => base 'services'). An independent view's
    // primary is on its own grouped session instead (web-v-<id>, the mechanism split
    // regions use), opening on the window its layout last showed, or on the one it
    // would start on as far as this browser's copy of the store can tell — so its
    // attach never lands, even for a moment, on a window another view shows.
    this.addUnit({ sessionName: viewSession(this.viewId), primary: true, startWindow: this._viewBootWindow() });

    // Restore visual state that used to be lost on reload, now that a unit exists
    // (so capture requests have a ws) and the StateStore sender is wired:
    //   • the Preview/PiP window set + hidden flag (shared 'pip' section),
    //   • the recents strip itself (shared 'recentTabs' section),
    //   • any saved split-view regions (shared 'split' section, per-client widths).
    this.pip.restoreState();
    this._restoreRecents();
    this._restoreSplitState();
    this._followLook();
    this._followSystemAppearance();

    // After the first layout push has had a moment to draw the toolbar and strip,
    // so the first-run help has something to point at.
    setTimeout(() => this.help?.showFirstRun(), 1200);
  }

  // --- write authority ----------------------------------------------------------
  // A tmuxtogo started without `-w` refuses everything that would change tmux or
  // write a file (webtty/authority.go). The browser is told at connect; this is
  // what it does with the answer.
  //
  // Two halves, and both are needed. The `readonly` ATTRIBUTE on each overlay
  // greys its mutating controls out, so a viewer isn't hunting for the click that
  // works — nothing here is a security measure, the server already refused. And
  // the shared StateStore is put in read-only mode: @ttg_state is a tmux write, so
  // a viewer's UI arrangement stays in their own browser instead of being queued
  // forever against a server that will never accept it.
  applyWriteAuthority(permit) {
    const ro = permit === false;
    if (this._readOnly === ro) return;
    this._readOnly = ro;
    for (const el of [this.toolbar, this.sidebar, this.expose, this.pip]) {
      el?.toggleAttribute?.('readonly', ro);
    }
    if (this.toolbar) this.toolbar.readOnly = ro;
    if (this.sidebar) this.sidebar.readOnly = ro;
    stateStore.setReadOnly(ro);
    commonStore.setReadOnly(ro);
    if (ro) this.showNotice(READ_ONLY_NOTICE);
  }

  // Is this connection read-only? Read by the surfaces that build their controls
  // imperatively (Exposé tiles) rather than from a template.
  get readOnly() { return !!this._readOnly; }

  // ---- the prose font (item 278) ------------------------------------------------
  // Smart text, the one prose switch: 'smart' (on) | 'mono' (off) (prose-mode.js). Every
  // terminal's ProseLayer hears the change from proseMode itself; off clears their layers at once.
  proseText() { return proseMode.get(); }

  setProseText(mode) {
    if (!proseMode.set(mode)) return false;
    try { settings.notify(); } catch { /* the registry is optional */ }
    const webgl = this.units.some((u) => u._wantsWebgl || u._webgl);
    this.showNotice(mode === 'smart'
      ? (webgl ? `Prose text on — ${WEBGL_REASON}` : 'Prose text on — prose in the system font, monospace where alignment matters')
      : 'Prose text off — monospace everywhere');
    return true;
  }

  toggleProseText() { return this.setProseText(proseMode.get() === 'smart' ? 'mono' : 'smart'); }

  // One transient line in the toolbar. Used for the read-only refusal and for the
  // controller's "refuse, don't guess" errors (TmuxError) — the two cases where an
  // action did nothing for a reason the user cannot see in the terminal.
  // A host that draws notices itself (bridge feature hostNotice, profile hostNotice) takes the
  // text through the cancelable 'tmuxtogo-host-notice' event, and the toolbar draws no line.
  showNotice(text) {
    if (!text) return;
    try {
      const ev = new CustomEvent('tmuxtogo-host-notice', { cancelable: true, detail: { text: String(text) } });
      if (!globalThis.dispatchEvent(ev)) return;
    } catch { /* no host: the toolbar line */ }
    if (!this.toolbar) return;
    this.toolbar.notice = String(text);
    clearTimeout(this._noticeTimer);
    this._noticeTimer = setTimeout(() => {
      if (this.toolbar) this.toolbar.notice = '';
    }, 6000);
  }

  // ---- paste without a keyboard ----------------------------------------------
  //
  // ⌘V is the desktop's paste. A phone has none, so these are what its Paste
  // buttons call (the long-press bubble, the bottom bar, the sidebar clipboard).

  // Type `text` into a pane (the focused one by default) as a paste. Out of copy
  // mode first, or tmux would read the bytes as copy-mode keys.
  pasteText(text, unit = this.focusedUnit) {
    const s = String(text ?? '');
    if (!s || !unit) return false;
    if (this.readOnly) { this.showNotice('Read-only server — pasting into a pane is off.'); return false; }
    if (unit.inCopyMode) unit.exitCopyMode();
    unit.sendInput(s);
    return true;
  }

  // A native host's paste (host bridge `paste`, host-bridge.js): pasteText's rules —
  // the focused pane, out of copy mode first, refused read-only — and the ring told,
  // as a paste of the clipboard is; but typed through xterm's paste, so a program
  // that asked for bracketed paste gets it wrapped and line ends arrive as a
  // terminal's CR. The page's own pastes are left as they are.
  pasteFromHost(text, unit = this.focusedUnit) {
    const s = String(text ?? '');
    if (!s || !unit?.terminal) return false;
    if (this.readOnly) { this.showNotice('Read-only server — pasting into a pane is off.'); return false; }
    if (unit.inCopyMode) unit.exitCopyMode();
    unit.terminal.paste(s);
    copyBuffers.pasted(s);
    return true;
  }

  // A copy the native host made in a view of its own (host bridge `adoptCopy`, feature
  // adoptCopy: the iPhone app's service views): into the ring as a copy (no clipboard
  // write, the host's clipboard already has it) and announced like a terminal's copy.
  adoptCopy(text) {
    const s = String(text ?? '');
    if (!s) return false;
    const notice = copyBuffers.adopted(s);
    if (notice) this.showNotice(notice);
    return true;
  }

  // ---- the host's compose bar (host bridge feature `compose`) ------------------

  // The host's draft (bridge `pasteDraft`): pasteFromHost's rules and xterm's paste
  // (bracketed when the program asked for it, line ends as CR), but the clipboard list
  // is NOT told — a draft the person typed is not a clipboard, and the list is shared
  // through tmux with every browser.
  pasteDraft(text, unit = this.focusedUnit) {
    const s = String(text ?? '');
    if (!s || !unit?.terminal) return false;
    if (this.readOnly) { this.showNotice('Read-only server — pasting into a pane is off.'); return false; }
    if (unit.inCopyMode) unit.exitCopyMode();
    unit.terminal.paste(s);
    return true;
  }

  // The clipboard list for the host (bridge `getClips`): the entries that hold text,
  // newest first, each with a short preview and its size; `getClip(id)` has the text.
  hostClips() {
    return copyBuffers.entries.filter((e) => e.text).map((e) => {
      const text = String(e.text);
      return {
        id: String(e.id),
        preview: text.slice(0, 200),
        lines: text.split('\n').length,
        chars: text.length,
        focused: e.id === copyBuffers.focusId,
      };
    });
  }

  hostClip(id) {
    const entry = copyBuffers.entries.find((e) => String(e.id) === String(id));
    return entry?.text ? String(entry.text) : null;
  }

  // The focused view's text for the host (bridge `getViewText`): a reader's whole
  // capture, or what a live terminal holds (its screen and whatever xterm kept above
  // it). Rows as text, trailing blanks trimmed, empty rows at the end dropped.
  hostViewText() {
    const view = this.focusedView;
    const buf = view?.terminal?.buffer?.active;
    if (!buf || typeof buf.getLine !== 'function') return null;
    const rows = [];
    for (let i = 0; i < buf.length; i++) {
      const ln = buf.getLine(i);
      rows.push(ln ? ln.translateToString(true) : '');
    }
    while (rows.length && !rows[rows.length - 1].trim()) rows.pop();
    return { kind: this._isReaderPane(view) ? 'reader' : 'terminal', text: rows.join('\n') };
  }

  // With the host's profile field pasteToHost (feature `compose`) the page's paste
  // actions hand the text to the host (its compose bar shows it first) instead of
  // pasting: a cancelable window event that the installed bridge answers. `text` null
  // means the system clipboard (the host reads its own). True when handed over.
  _pasteToHost(text) {
    const win = globalThis;
    if (typeof win.dispatchEvent !== 'function' || typeof win.CustomEvent !== 'function') return false;
    const ev = new win.CustomEvent('tmuxtogo-host-paste', {
      cancelable: true, detail: { text: typeof text === 'string' ? text : null },
    });
    win.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  // Paste the SYSTEM clipboard (what another app copied). Reading it is allowed
  // in a secure context (https, or localhost — the usual tunnel) from inside a
  // tap; iOS then shows its own small "Paste" confirmation. Where it is missing or
  // refused, the paste box takes the system's own Paste instead.
  pasteFromClipboard(unit = this.focusedUnit) {
    if (this._pasteToHost(null)) return;
    const box = () => openPasteBox((text) => {
      if (this.pasteText(text, unit)) copyBuffers.pasted(text);
    });
    const cb = globalThis.navigator?.clipboard;
    if (!cb?.readText && !cb?.read) { box(); return; }
    readClipboardForPaste().then(({ text, image }) => {
      if (image) { this.pasteImages([image], unit); return; }
      if (!text) { this.showNotice('The clipboard is empty.'); return; }
      if (this.pasteText(text, unit)) copyBuffers.pasted(text);
    }).catch(() => box());
  }

  // Paste IMAGES (a clipboard screenshot, a dropped picture) into `unit`: each is
  // uploaded to the machine tmux runs on and its PATH is pasted, bracketed, which
  // is what Claude Code turns into an [Image #N] (image-paste.js,
  // webtty/pasteimage.go). One at a time, in order, so N images give N paths in
  // the order they were given. True when at least one went in.
  async pasteImages(images, unit = this.focusedUnit) {
    const list = Array.from(images || []);
    if (!list.length || !unit?.terminal) return false;
    if (this.readOnly) { this.showNotice('Read-only server — pasting into a pane is off.'); return false; }
    if (unit.inCopyMode) unit.exitCopyMode();
    const win = unit.layout?.activeWindowId || '';
    let pasted = 0;
    for (const image of list) {
      try {
        unit.terminal.paste(await this._uploadImageText(image, win));
        pasted++;
      } catch (e) {
        this.showNotice(e?.message || String(e));
        break;
      }
    }
    return pasted > 0;
  }

  // One image to the machine tmux runs on; resolves to the text that stands for it in a
  // paste (its path, shell-safe, one space after).
  async _uploadImageText(image, win) {
    return pastedPathText(await uploadPastedImage(image, { base: this._transferBase(), win }));
  }

  // A native host's picture (host bridge `pasteImage`, feature pasteImage): the same
  // upload and path as a pasted image above, into the pane focused when it was asked
  // for. `draft`: nothing is typed, the host puts the answered text into its draft.
  // Resolves to { ok: true, text } or { ok: false, error }; shows no notice (the host does).
  async hostPasteImage(image, { draft = false } = {}) {
    const unit = this.focusedUnit;
    if (!unit?.terminal) return { ok: false, error: 'there is no terminal to paste into' };
    if (this.readOnly) return { ok: false, error: 'the server is read-only, so nothing can be pasted into it' };
    let text;
    try {
      text = await this._uploadImageText(image, unit.layout?.activeWindowId || '');
    } catch (e) {
      return { ok: false, error: e?.reason || e?.message || String(e) };
    }
    if (draft) return { ok: true, text };
    if (!this.units.includes(unit)) return { ok: false, error: 'the terminal closed before the picture arrived' };
    if (unit.inCopyMode) unit.exitCopyMode();
    unit.terminal.paste(text);
    return { ok: true, text };
  }

  // Type text the user just selected and copied into `unit`: no clipboard read.
  pasteSelection(text, unit = this.focusedUnit) {
    if (this._pasteToHost(text)) return;
    if (this.pasteText(text, unit)) copyBuffers.pasted(text);
  }

  // A clipboard-list entry's Paste: that entry, typed into the focused pane. It
  // goes on the system clipboard too (focus does that, inside this tap), so the
  // list keeps meaning "the focused entry is the clipboard". On a narrow screen
  // the sidebar is in the way of the pane it just pasted into; put it aside.
  pasteBuffer(id) {
    const entry = copyBuffers.entries.find((e) => e.id === id);
    if (!entry?.text) return;
    copyBuffers.focus(id);
    if (this._pasteToHost(entry.text)) { this._panelsAside(); return; }
    if (this.pasteText(entry.text)) copyBuffers.pasted(entry.text);
    this._panelsAside();
  }

  // A copy made INSIDE the terminal (tmux's own yank, a program's "c to copy")
  // arrives with no tap behind it, and Safari refuses to put it on the
  // clipboard. On a desktop the sidebar peeks open on the amber row; on
  // a phone, say so where it can be fixed in one tap.
  _watchRefusedCopies() {
    copyBuffers.subscribe((reason) => {
      if (reason !== 'copy' || copyBuffers.clipboardOk !== false || !isCoarsePointer()) return;
      touchBubble.show({
        x: globalThis.innerWidth / 2, y: 70, ttl: 8000,
        label: 'Copied in the terminal, not yet on the clipboard',
        items: [{ label: 'Tap to copy to clipboard', action: 'retry', onTap: () => {
          copyBuffers.retryClipboard();
          return 'Copied';
        } }],
      });
    });
  }

  // Short, sanitized, unique-ish grouped session name (server also sanitizes).
  genSessionName() {
    const rnd = Math.random().toString(36).slice(2, 8);
    return `web-${rnd}`;
  }

  // Add a region. `from` is the unit whose view is split to make room and `dir` which
  // way (ROW = the new view goes to its right, COL = below it); without `from` the
  // focused view is the one split. `span` instead adds the new view across the WHOLE
  // split — full height on the right, or full width along the bottom. `replace`
  // puts it in place of the pane whose region that is (a reader pane — _liveIn).
  // startWindow: the window it opens on (TerminalUnit; a new split — splitAdd).
  addUnit({ sessionName = null, primary = false, from = null, dir = ROW, span = false, replace = null, startWindow = null } = {}) {
    if (sessionName === null) sessionName = this.genSessionName();

    // The region, with the terminal area below its strip. The sidebar is shared,
    // not per-region.
    const { region, head } = this._newRegion();
    region.dataset.session = sessionName || 'primary';
    const term = document.createElement('div');
    term.className = 'region-term';
    region.appendChild(term);
    // Into the tree, and so into the DOM, BEFORE the unit opens its terminal on it.
    this._placeRegion(region, { from, dir, span, replace });

    const unit = new TerminalUnit({ sessionName, terminalEl: term, primary, startWindow });
    unit.region = region;
    unit.head = head;
    // Back-reference so components bound to a unit (the shared sidebar) can reach
    // app-wide services — chiefly the one HoverPreview every switcher goes through.
    unit.manager = this;
    // The shared StateStore writes @ttg_state over the PRIMARY unit's ws (any ws
    // works — @ttg_state is server-global — but the primary is always present and
    // console-synced). Its layout pushes carry the blob back; feed them in below.
    if (primary) stateStore.setSender((json) => unit.sendMessage(MSG.TmuxSetState, json));
    if (primary) commonStore.setSender((json) => unit.sendMessage(MSG.TmuxSetCommonState, json));
    // A focus echoed back from the DOM while a reader is taken off a view that is
    // about to change window is no visit of the window going (goToWindowIn).
    unit.onFocus = (u) => this.focus(u, { quiet: this._passingThrough === u });
    unit.onLayout = (u) => this._onUnitLayout(u);
    // Every tmux command this region sends ticks the toolbar's activity spinner.
    unit.onTmuxActivity = () => this.pulseTmuxActivity();
    // …and losing/regaining the socket recolors it — see _refreshConnection.
    unit.onConnectionChange = () => { this._refreshConnection(); this._reviveClosedViews(); };
    // …and so does the page's one recovery (page-recovery.js): closes, opens, mute verdicts.
    unit.onRecovery = (kind, u) => this._recoveryEvent(kind, u);
    // A returning view's check waits for the primary socket to be current (ViewReturn);
    // any region's reconnect is a return.
    unit.onOpen = (u, { reconnect }) => this._onUnitOpen(u, reconnect);
    unit.onPong = (u) => { if (u.primary && this._viewReturn.pong(Date.now())) this._runViewReturn(); };
    // A region born into a hidden tab or an offline browser starts from what is true
    // now, not from the defaults: _watchPageLiveness only reports CHANGES, and a split
    // restored on load would otherwise idle-probe from a tab nobody is looking at.
    if (document.visibilityState !== 'visible') unit.noteHidden();
    if (navigator.onLine === false) unit.noteOnline(false);
    if (this._expensivePath) unit.setIdleProbeMs?.(IDLE_PROBE_EXPENSIVE_MS);
    // The server's write authority, learned from the preferences frame at connect
    // (webtty/authority.go). Every region's connection carries the same answer;
    // applying it from whichever arrives first is idempotent.
    unit.onWriteAuthority = (permit) => this.applyWriteAuthority(permit);
    // A refused control (read-only) explains itself once in the toolbar rather
    // than looking broken.
    unit.onNotice = (text) => this.showNotice(text);
    // Route this unit's capture replies into the shared cache, and give the unit
    // read access for optimistic paint on window switch.
    unit.captureCache = this.captureCache;
    // The floating Find-in-capture pill: focus this pane, the reader chord's own path, and a find in
    // the capture at once (worklist item 164).
    unit.onCaptureRequest = (u) => this.captureAndFind(u);
    unit.onCaptureData = (payload) => this.captureCache.ingest(payload);
    // Server-side "save pane buffer to file" outcome -> toolbar dropdown feedback,
    // and the pre-save "where would this land?" answer that goes with it.
    unit.onSaveResult = (res) => this.onSaveResult(res);
    unit.onSaveInfo = (info) => this.onSaveInfo(info);
    // A whole-buffer read coming back for a download. Deliberately NOT routed
    // into the capture cache: it is a one-shot object bigger than everything
    // else in the page, and the download is the only thing that ever wants it.
    unit.onScrollbackData = (payload) => this.onScrollbackData(payload);
    // The same kind of read for the find bar — never cached either.
    unit.onFindData = (payload) => this.onFindData(payload);
    // …and for the scrollback readers.
    unit.onReaderData = (payload) => this.onReaderData(payload);
    // A trace for the host's editor (bridge command appTrace): handed to the bridge, kept nowhere.
    unit.onAppTrace = (payload) => this.onAppTrace(payload);
    // Pinned finds are drawn over every region; this one draws them too.
    unit.pinSet = this.pins;
    // …and the find in progress, when this is the region it is searching.
    unit.activeFindMatchers = () => (unit === this.focusedUnit && !this.findReader ? this._activeFind : []);
    unit.highlights?.refresh();
    // Scrollback SIZES (as opposed to contents) -> the ⛁ dropdown.
    unit.onHistoryInfo = (res) => this.onHistoryInfo(res);
    // tmux's OWN settings (currently: is it drawing a status line?) -> the link
    // menu hung off the toolbar spinner.
    unit.onTmuxSettings = (res) => this.onTmuxSettings(res);
    // Clicking the terminal collapses either panel out of the way (unless pinned).
    unit.onTerminalMousedown = () => this._panelsAside();
    this._adoptView(unit);
    this._acceptRecentDrops(region, unit);

    this.units.push(unit);
    this._syncSplitClass();
    this.focus(unit);
    this._refitSoon();
    if (!primary) {
      this._touchSplit();                  // a new region is this client's own arrangement
      this._persistSplitState();           // region count changed → shared 'split'
    }
    return unit;
  }

  // ---- views ---------------------------------------------------------------------
  //
  // A PANE is a leaf of the split tree, and what it shows is either a tmux window
  // or a reader (a ReaderView: a read-only view of a pane's scrollback). Panes are
  // placed, moved, sized, focused and closed by the same code whatever they show,
  // and putting a window or a reader into a pane is one rule: whatever the pane
  // showed is replaced, and kept — a reader as a capture the sidebar lists, a
  // window in the sidebar and recents. Every pick goes into the focused pane; one
  // another pane is showing takes the focus there instead, and nothing moves. A
  // reader opened by hand (⌃⌥R, openReader) is no exception: it takes the focused
  // pane, and a split made from it then opens on the window it was read from.
  //
  // Two kinds of pane, for one reason: a live view is a tmux client, and a client
  // attaching resizes the window it lands on. So a pane that shows only a reader
  // is the reader alone (a "reader pane", its region a leaf of the tree), and gets a
  // live view (a TerminalUnit) only when a window is picked into it (_liveIn). A
  // pane with a live view shows a reader put into it OVER that view (_showIn): the
  // view stays connected underneath, on its window, and comes back when a window
  // is picked there again.

  // A view's region: its header strip (components/region-head.js — shown only while
  // split) above whatever the view draws in it.
  _newRegion(className = 'region') {
    const region = document.createElement('div');
    region.className = className;
    const head = document.createElement('tmuxtogo-region-head');
    head.manager = this;
    region.appendChild(head);
    this._watchHeadProximity(region, head);
    return { region, head };
  }

  // A new view takes its place: its strip acts on it, and clicking anywhere in its
  // region (even outside the terminal) focuses it.
  _adoptView(view) {
    view.head.unit = view;
    view.region.addEventListener('mousedown', () => this.focusByTap(view), true);
    view.region.addEventListener('mouseenter', () => this._pointPane(this._paneOf(view)));
    view.region.addEventListener('mouseleave', (e) => {
      // Into a reader shown over this pane is still this pane.
      if (!view.region.contains(e.relatedTarget)) this._pointPane(null);
    });
  }

  // ---- the pane under the pointer ----------------------------------------------
  //
  // The other way round from a hovered recents tab throbbing the pane that shows its
  // window (onHoverPreviewChange): pointing at a pane makes everything that stands
  // for what it shows glow — its window's recents tab and windows-sidebar row, or,
  // a reader, its capture's row in the sidebar. The same glow (preview-glow.js),
  // so "this is that" reads the same both ways. Only while split, and only for a pane
  // other than the focused one, whose tab and row are already lit as current.

  _pointPane(pane) {
    this._pointed = pane || null;
    this._paintPointed();
  }

  _paintPointed() {
    // Not the focused pane: its tab and row already wear the focus red.
    const pane = this._pointed && leaves(this.tree).length > 1 && this._pointed !== this._focusedPane()
      ? this._pointed : null;
    const shown = pane ? (pane.cover || pane) : null;
    // The pane itself takes the dashed hover border a pointed-at recents tab or sidebar
    // row wears (index.html .region.pointed), so the pane reads as hovered too.
    const region = pane?.region || null;
    if (this._pointedRegion !== region) {
      this._pointedRegion?.classList.remove('pointed');
      region?.classList.add('pointed');
      this._pointedRegion = region;
    }
    const reader = shown && this.readers.includes(shown) ? shown : null;
    const win = shown && !reader ? (shown.layout?.activeWindowId || '') : '';
    const session = win ? this.logicalSession(shown) || '' : '';
    if (this.toolbar) { this.toolbar.paneWindow = win; this.toolbar.paneSession = session; }
    if (this.sidebar) { this.sidebar.paneWindow = win; this.sidebar.paneSession = session; }
    if (this.sidebar) this.sidebar.paneCapture = reader ? `cap:${reader.id}` : '';
    if (win || reader) this._syncGlowsSoon();
  }

  // Put a new region into the tree beside `from` (the focused view by default), or
  // across the whole split with `span`, or in place of the pane whose region is
  // `replace`, and draw it.
  _placeRegion(region, { from = null, dir = ROW, span = false, replace = null } = {}) {
    const split = this._paneOf(from || this.focusedView)?.region;
    if (!this.tree) this.tree = leaf(region);
    else if (replace) this.tree = replaceKey(this.tree, replace, region);
    else if (span) this.tree = splitAll(this.tree, region, dir);
    else this.tree = split ? splitLeaf(this.tree, split, region, dir) : splitAll(this.tree, region, dir);
    this._renderLayout();
  }

  // Every view on screen, unit or reader.
  _allViews() {
    return [...this.units, ...this.readers];
  }

  // A reader on screen in a pane of its own, with no live view under it.
  _isReaderPane(view) {
    return !!view && !view.host && this.readers.includes(view);
  }

  // The pane a view is in: a unit, or a reader pane. A reader shown over a live
  // view is in that view's pane.
  _paneOf(view) {
    return view?.host || view || null;
  }

  // The pane whose region this is.
  _paneAt(region) {
    return this.units.find((u) => u.region === region)
      || this.readers.find((r) => !r.host && r.region === region) || null;
  }

  // What the pane whose region this is shows.
  _viewAt(region) {
    const pane = this._paneAt(region);
    return pane?.cover || pane;
  }

  // Every view in reading order — the order "next view" means.
  _views() {
    return leaves(this.tree).map((r) => this._viewAt(r)).filter(Boolean);
  }

  // The pane every pick goes into: the focused one.
  _focusedPane() {
    return this._isReaderPane(this.focusedView) ? this.focusedView : this.focusedUnit;
  }

  // The focused view when it is a reader: what the find bar searches instead of
  // the focused live view's pane.
  get findReader() {
    return this.readers.includes(this.focusedView) ? this.focusedView : null;
  }

  // ---- what a pane shows ----------------------------------------------------------

  // Show `reader` in `pane` — a live view's pane (over the view) or a reader
  // pane (in place of its reader) — or, in a live view's pane, null to show the
  // view again. What the pane showed before is parked and stays listed. The
  // reader must be off screen: one on screen trades places instead (_swapPanes).
  // preview: only for a look — the focus stays where it is (_focusShown takes it
  // over if the look is kept). Returns the pane as it now is.
  _showIn(pane, reader, { preview = false } = {}) {
    if (!pane) return null;
    if (this._isReaderPane(pane)) {
      if (!reader || reader === pane) return pane;
      const keys = pane.region.contains(document.activeElement);
      this.tree = replaceKey(this.tree, pane.region, reader.region);
      this._detach(pane);
      pane.park();
      this._renderLayout();
      this._attach(reader);
      if (!preview) this._focusShown(reader, pane, keys);
      this._capturesChanged();
      return reader;
    }
    const unit = pane;
    if (unit.cover === reader) return unit;
    const old = unit.cover;
    const keys = unit.region.contains(document.activeElement);
    if (old) {
      this._detach(old);
      old.park();
    }
    if (reader) {
      reader.region.classList.add('covering');
      unit.region.appendChild(reader.region);
      unit.cover = reader;
      reader.host = unit;
      this._attach(reader);
    }
    if (!preview) this._focusShown(unit, old, keys);
    this._paintHead(unit);
    this._capturesChanged();
    return unit;
  }

  // A reader goes on screen (its region already placed).
  _attach(reader) {
    this.readers.push(reader);
    if (reader.parked) reader.unpark();
    else reader.fit();
    this._paintHead(reader);
  }

  // The focus stays with the pane, on whatever it shows now: it was on `old`,
  // what the pane showed before, or on the pane's live view. keys: the keyboard
  // was in the pane, and goes to what it shows.
  _focusShown(pane, old, keys = false) {
    const shown = pane.cover || pane;
    const f = this.focusedView;
    if (f === shown || !(f === pane || (old && f === old))) return;
    this.focusedView = shown;
    this._paintFocus();
    this._findFollowsFocus();
    if (keys) shown.focus?.();
  }

  // Take a reader off screen, as it is: the caller parks it, or shows it again.
  // A reader pane's place in the tree is the caller's.
  _detach(reader) {
    const unit = reader.host;
    if (unit) unit.cover = null;
    reader.host = null;
    reader.region.classList.remove('covering', 'focused');
    if (reader.head) reader.head.focused = false;
    reader.region.remove();
    const i = this.readers.indexOf(reader);
    if (i >= 0) this.readers.splice(i, 1);
  }

  // A live view's pane shows its window again on its own (a reader closed in the
  // last pane, a capture deleted). Under the reader it may have been sitting on a
  // window another pane has since taken — a window is on screen once, so it picks
  // one of its own, as a new pane does.
  _reveal(unit, why = 'repick') {
    this._showIn(unit, null);
    const id = unit?.layout?.activeWindowId;
    if (id && this._unitShowing(id, unit)) { unit._autoPickWhy = why; this._autoPick(unit); }
  }

  // A pane shows its own live view again, as a switcher acting on it asks.
  showLiveView(unit) {
    if (this.units.includes(unit)) this._showIn(unit, null);
  }

  // A reader pane gets a live view: a new one in its place, the reader parked.
  // id/session: the window it opens on; without one it picks, as a new pane does.
  _liveIn(pane, id = '', session = '') {
    const unit = this.addUnit({ replace: pane.region });
    this._detach(pane);
    pane.park();
    this._capturesChanged();
    if (id) {
      // Claimed now, so no other pane picks it while this one connects; selected
      // when its first layout arrives (_onUnitLayout).
      unit._targetWindowId = id;
      unit._targetSession = session || null;
      unit._pickOnLayout = { id, session };
    } else { unit._autoPickPending = true; unit._autoPickWhy = 'pick'; }
    return unit;
  }

  // Two panes trade places — and so trade what they show, with nothing re-read
  // or re-sent to tmux. How a pick trades with the pane that already shows it
  // when a reader is involved and the window was dropped on a pane: the exchange
  // region-move.js makes for windows.
  _swapPanes(a, b) {
    if (!a || !b || a === b) return;
    const tmp = {};
    this.tree = replaceKey(replaceKey(replaceKey(this.tree, a.region, tmp), b.region, a.region), tmp, b.region);
    this._renderLayout();
    this._touchSplit();
    this._persistSplitState();
    this._persistSizes();
  }

  // Close a view's pane — the header's ✕, ⌃⌥X. Its space goes to the pane next to
  // it, and if it had the focus, the NEXT pane takes it (the previous one when it
  // was last) — the same rule closing a recents tab follows. A reader's ✕ closes
  // its pane exactly as a live view's does; the reader is kept as a capture
  // (discard deletes it too). A reader over the only live view can't take that
  // view with it: it only steps aside.
  //
  // The last live view can't be closed. ANY other can, the primary's included,
  // but the primary UNIT can't go: it is the one attached to the shared base
  // session (in sync with the ssh console, and the one StateStore writes
  // through). So closing the primary's pane closes the next live view's UNIT
  // instead and moves the primary into that slot, showing that pane's window (and
  // reader) — on screen, exactly what closing the primary's pane should look like.
  // quiet: put the focus back without recording an access.
  closeView(view, { quiet = false, discard = false, why = 'close' } = {}) {
    const reader = this.readers.includes(view) ? view : null;
    if (reader) {
      if (this._markPreview?.reader === reader) { this._markPreview = null; this._paintMarkPreview(); }
      if (!reader.host) { this._closeReaderPane(reader, { quiet, discard }); return; }
      view = reader.host;
      if (this.units.length < 2) {
        const had = this.focusedView === reader;
        this._reveal(view, why);
        if (discard) this._dropCapture(reader);
        this._capturesChanged();
        if (had) this.focus(view, { quiet });
        return;
      }
    }
    if (this.units.length < 2 || !this.units.includes(view)) return;
    const had = view === this.focusedView || (!!view.cover && view.cover === this.focusedView);
    const liveBefore = this.focusedUnit;
    let next = this._paneAt(focusAfterClose(this.tree, view.region));
    let moveTo = null;            // the window the primary takes over, when it moves
    this._showIn(view, null);     // its reader is kept, as a capture
    if (view.primary) {
      // The next pane may be a reader pane, which has no live view to give up.
      const donor = this.units.includes(next) ? next : this.units.find((u) => u !== view);
      const shown = donor.cover;  // the donor pane's reader moves over with it
      if (shown) this._detach(shown);
      moveTo = this._viewOf(donor);
      this.tree = replaceKey(removeLeaf(this.tree, view.region), donor.region, view.region);
      this._dropUnit(donor);
      if (next === donor) next = view;
      if (this.focusedUnit === donor) this.focusedUnit = view;
      if (shown) this._showIn(view, shown);
    } else {
      this.tree = removeLeaf(this.tree, view.region);
      this._dropUnit(view);
      if (this.focusedUnit === view) {
        this.focusedUnit = this.units.includes(next) ? next : this.units[0];
      }
    }
    if (reader && discard) this._dropCapture(reader);
    this._capturesChanged();
    this._renderLayout();
    // Where the focus ends up: the next pane if this one had it, else where it was.
    let keep = had ? next : this.focusedView;
    if (!keep || !this._allViews().includes(keep.cover || keep)) keep = this.focusedUnit;   // the primary swap's donor
    // The live view the toolbar and sidebar were on went: point them at the one
    // that replaced it first (that view may not be the one taking the focus).
    if (this.focusedUnit !== liveBefore) this.focus(this.focusedUnit, { quiet: true });
    this.focus(keep, { quiet });
    if (moveTo?.windowId) this._placeWindowIn(view, moveTo.windowId, moveTo.session || '', why);
    this._syncSplitClass();
    this._refitSoon();

    // A closed region takes its (possibly dead) socket with it — the warning must go
    // with it, or closing the broken region leaves the toolbar claiming tmux is gone.
    this._refreshConnection();
    this._touchSplit();              // closing a region is this client's own arrangement
    this._persistSplitState();       // region count changed → shared 'split'
    this._persistSizes();
  }

  // Close a reader pane: its space goes to the pane next to it, and the focus too
  // if it had it. The reader is kept as a capture, or (discard) deleted.
  _closeReaderPane(reader, { quiet = false, discard = false } = {}) {
    const had = reader === this.focusedView;
    const next = this._paneAt(focusAfterClose(this.tree, reader.region));
    this.tree = removeLeaf(this.tree, reader.region);
    this._detach(reader);
    if (discard) this._dropCapture(reader);
    else reader.park();
    this._capturesChanged();
    this._renderLayout();
    if (had) this.focus(next || this.focusedUnit, { quiet });
    this._syncSplitClass();
    this._refitSoon();
  }

  // ---- a recents tab dropped on a region ---------------------------------------
  //
  // The strip's tabs have always been draggable among THEMSELVES (reorder). Dragging
  // one onto a terminal region puts its window in THAT view rather than the focused
  // one: point at the pane you mean and let go (moveWindowTo).
  //
  // Listeners go on the region rather than on #app because the answer to "which pane
  // is under the pointer" should be the browser's, not arithmetic over pane rects
  // that the divider drag could put out of date.
  _acceptRecentDrops(region, unit) {
    region.addEventListener('dragover', (e) => {
      // `types` is the only part of a drag readable this early — which is exactly why
      // the payload rides a private MIME type (see RECENT_DRAG_TYPE). Without the
      // check every region would light up for a dragged link or text selection, and
      // preventDefault here is what claims the drop from the terminal underneath.
      if (!carriesRecentDrag(e.dataTransfer)) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
      region.classList.add('drop-target');
    });
    region.addEventListener('dragleave', (e) => {
      // dragleave also fires crossing between the region's own children (the xterm
      // rows), where the pointer never left the region at all.
      if (!region.contains(e.relatedTarget)) region.classList.remove('drop-target');
    });
    region.addEventListener('drop', (e) => {
      region.classList.remove('drop-target');
      let raw = '';
      try { raw = e.dataTransfer.getData(RECENT_DRAG_TYPE); } catch (_) {}
      const drag = parseRecentDrag(raw);
      if (!drag) return;
      e.preventDefault();
      e.stopPropagation();
      this.noteRecentDrag(false);
      // A reader's or a mark's tab names the view as a window's does: it is shown there.
      if (kindOfId(drag.id) !== KIND.WINDOW) {
        const item = this.recentItems.find((x) => x.id === drag.id);
        if (item) { this.focus(this._paneOf(unit), { quiet: true }); this.pickItem(item); }
        return;
      }
      // A reader pane has no live view to name: the window goes into the pane.
      if (this._isReaderPane(unit)) this._windowIntoReaderPane(unit, drag.id, drag.session, { named: true });
      else this.moveWindowTo(this._paneOf(unit), drag.id, drag.session);
    });
  }

  // A recents drag started/ended. Regions can only style themselves as targets once
  // the pointer is over them (`dragover`), which is too late to tell the user the
  // gesture EXISTS — so #app carries the flag for the length of the drag and every
  // region shows a faint "you can drop here" edge from the moment the tab lifts.
  noteRecentDrag(on) {
    this.container.classList.toggle('recent-drag', !!on);
    if (!on) {
      for (const r of this.container.querySelectorAll('.region.drop-target')) {
        r.classList.remove('drop-target');
      }
    }
  }

  // ---- sending a window to a NAMED region --------------------------------------
  //
  // Put a window in ONE named region, trading with whichever region already has it.
  // goToWindowIn hands the focused region here whenever the window is on screen
  // elsewhere, and a tab dropped on a region names that region outright. The exchange
  // lives in region-move.js — including why the other region takes this one's view
  // rather than being sent somewhere of its own.
  // `why`: a person's reason (window-move.js): a drop, a pick, a promote.
  moveWindowTo(unit, id, session = '', why = 'pick') {
    const u = unit || this.focusedUnit;
    if (!u || !id) return;
    const target = this.units.indexOf(u);
    if (target < 0) return;
    // A window another view shows is not traded across views: it stays there.
    if (!this._unitShowing(id, null) && this._pickInOtherView(id, u)) return;
    // This pane shows a reader: it has no window to hand over, so the two panes
    // trade places instead — the window comes here, the reader goes there.
    if (u.cover) {
      const holder = this._unitShowing(id, u);
      if (!holder) {
        this._showIn(u, null);
      } else {
        this.hover.cancel();
        this._swapPanes(u, holder);
        this.focus(holder);
        this._placeWindowIn(holder, id, session, why);
        holder.terminal?.focus();
        return;
      }
    }
    const plan = planRegionMove({
      views: this.units.map((x) => this._viewOf(x)),
      target,
      windowId: id,
      session,
    });
    if (!plan) return;
    // A move is a real navigation, so it ends any browse — including the one that is
    // very likely showing this window in this very region right now.
    this.hover.cancel();
    const landing = this.units[plan.focus] || u;
    // Focus BEFORE switching, exactly as goToWindowIn does: focus() notes an access
    // for the window the pane is leaving, and doing it afterwards would credit the
    // arriving window with an access it is about to get on its own.
    if (landing !== this.focusedUnit) this.focus(landing);
    for (const m of plan.moves) {
      const mu = this.units[m.index];
      this._placeWindowIn(mu, m.windowId, m.session, why);
      // The hidden other terminal takes the window that was showing: kept now (its pairing
      // for a reopen), and not counted as a visit.
      if (mu && this._isParked(mu)) {
        mu._suppressAccessIds.add(m.windowId);
        if (mu === this._other.unit) this._otherRemember(m.windowId, m.session || '');
      }
    }
    // The displaced region had no view to take in exchange — hand it the same
    // most-recently-used auto-pick a freshly split region gets, on its next layout.
    if (plan.vacate != null && this.units[plan.vacate]) {
      this.units[plan.vacate]._autoPickPending = true;
      this.units[plan.vacate]._autoPickWhy = why;
    }
    landing.terminal?.focus();
  }

  // --- split-view persistence --------------------------------------------------
  // Shared: which VIEW each region shows — (session, window), never a window id
  // alone. `regions` covers the EXTRA regions only — regions[i] is units[i+1] — and
  // the primary's view is a SEPARATE `primaryWindowId`/`primarySession` pair rather
  // than regions[0].
  //
  // That split looks redundant but is deliberate: `regions` already exists in every
  // saved blob with the meaning "extras only". Folding the primary in as regions[0]
  // would silently reinterpret that stored data, and a blob holding one extra region
  // would read back as "primary, no splits" — quietly destroying a split on first
  // load. A new key is unambiguous for old and new blobs alike.
  //
  // The SESSION is half the address, not a nice-to-have: a pane's window list only
  // covers the session it is attached to, and every reload re-attaches the primary to
  // the shared base (attach-web.sh mode 2), so a window id saved while the pane was
  // viewing another session cannot be found on load. Without the session the restore
  // just no-ops and the primary parks on the base session's current window — which is
  // why a refresh always landed on the same base-session window instead of where you
  // were. See split-state.js.
  //
  // The primary's view is real tmux state (its attach is SHARED with the ssh
  // console — server/handlers.go), not a private browser view, so it belongs in the
  // shared blob rather than ClientStore. Restoring it re-selects the base session's
  // current window, which moves the console too; that is the accepted trade for the
  // main region remembering where you were. Per-client width/focus stay in ClientStore.
  // The whole saved view: the extra regions plus the primary's own pair.
  //
  // …and the SHAPE: which views sit side by side and which are stacked, by unit index
  // (split-tree.js toShape). Shared like the region count, because the two only make
  // sense together. How big each view is stays per-client — see _persistSizes.
  _splitView() {
    // A view in its empty state shows no window: the one parked under the notice is
    // another view's, and naming it would claim it with the next heartbeat.
    const primary = this._viewEmpty ? { windowId: null, session: null } : this._viewOf(this.units[0]);
    return {
      regions: this.units.slice(1).map((u) => this._viewOf(u)),
      primaryWindowId: primary.windowId,
      primarySession: primary.session,
      // Two views at most: the arrangement is the host's (the pose), never restored.
      tree: this._viewsCap ? null : toShape(this._unitTree(), (r) => this._unitIndexOf(r)),
    };
  }

  // A region element's position in `units` — the number a saved shape calls it by.
  _unitIndexOf(region) {
    return this.units.findIndex((u) => u.region === region);
  }

  // Publish the current view. Both write guards live in SplitPersistence (see
  // split-state.js): nothing before this client has READ the section, and nothing
  // before the first layout push has told us what the tmux server actually holds.
  // The second one is what stops a browser opening for the first time from
  // publishing its empty cache over everyone else's split.
  _persistSplitState() {
    if (this._restoringSplit) return false;
    return this._split.persist(this._splitView());
  }

  // The user has arranged THIS client's split by hand — navigated a region, added
  // one, closed one. That only matters before the first load: the server's copy is
  // then not adopted over the top (see _adoptSplitState), since that would yank the
  // view out from under someone who acted. After it, changes from other browsers
  // are mirrored regardless (_mirrorSplitState) — the split is one shared
  // arrangement. Restore-driven changes are not touches, hence the guard.
  _touchSplit() {
    if (!this._restoringSplit) this._split.markTouched();
  }

  // A region's saveable view: the window it shows (or is on its way to) plus the
  // LOGICAL session it shows it in — the pair every restore needs. In-flight values
  // win over the live layout, for two reasons:
  //   • a save mid-switch should record where the pane is going, not what it is leaving;
  //   • a cross-session hop emits an intermediate layout that reports the TARGET window
  //     while still naming the OLD session (the transient _navSuppress guards against).
  //     Reading the session off that layout would save a pair that cannot be honored,
  //     so the pending _targetSession — the session we asked for — is used instead.
  // A region recreated by _restoreSplitState has neither yet, only the view it is
  // waiting to land on; without that branch any persist that happens between the
  // region being created and its first layout arriving would replace every saved
  // region view with a null.
  _viewOf(unit) {
    if (!unit) return { windowId: null, session: null };
    if (unit._restoreWindowId) {
      return { windowId: unit._restoreWindowId, session: unit._restoreSession || null };
    }
    return {
      windowId: unit._targetWindowId || unit.layout?.activeWindowId || null,
      session: unit._targetSession || this.logicalSession(unit) || null,
    };
  }

  // Per-client: how big each view is (every split's size ratios), stamped with the
  // shape they were measured on so they are only ever re-applied to that shape. A
  // reload restores your own view sizes without sharing them across browsers — a
  // phone and a wide monitor want different ones.
  _persistSizes() {
    // With a reader pane open the shape on screen is not one any other load will
    // have (readers are never restored), so there is nothing worth keeping.
    if (this._restoringSplit || this.readers.some((r) => !r.host)) return;
    clientStore.patch({
      splitSizes: {
        shape: shapeSignature(this.tree, (r) => this._unitIndexOf(r)),
        sizes: sizesOf(this.tree),
      },
    });
  }

  // …and put them back, if they still describe the split on screen.
  _restoreSizes() {
    const saved = clientStore.get('splitSizes', null);
    if (!saved || saved.shape !== shapeSignature(this.tree, (r) => this._unitIndexOf(r))) return;
    this.tree = withSizes(this.tree, saved.sizes);
    this._renderLayout();
  }

  // Recreate the saved extra regions (shared) and re-apply per-client widths + focus.
  // Called once from the constructor after the primary unit + StateStore sender exist.
  // Defensive: a stale/absent view just leaves that region on its default (handled
  // in _onUnitLayout via _applyRestoreTarget); no saved regions => a no-op.
  _restoreSplitState() {
    // Read BEFORE anything can write (SplitPersistence enforces that). readSplitState
    // also owns the rule that `regions` excludes the primary — see split-state.js.
    let saved = this._split.restore();
    // Opened on a handed window: the saved primary window is not restored over it.
    if (this._startWindow) saved = { ...saved, primaryWindowId: null, primarySession: null };

    // Every read of the blob is done, so writes are safe from here on. Region
    // creation below is covered separately by _restoringSplit.
    this._splitRestored = true;

    this._applySplitView(saved, { boot: true });
    // An independent view with no layout of its own yet starts on a window no other
    // view shows (_landView), decided once its first layout — and with it the store —
    // is in.
    if (this.viewId && !saved.primaryWindowId && this.units[0]) this.units[0]._viewLandPending = true;

    // Per-client sizes (applied AFTER the regions and their shape exist).
    this._restoreSizes();

    // Per-client focused region.
    const fi = clientStore.get('focusedIndex', 0);
    if (Number.isInteger(fi) && this.units[fi]) this.focus(this.units[fi]);

    // ADOPT, DON'T RESTORE-ONCE. Everything above came out of this browser's own
    // localStorage cache, which on a first-ever visit is empty and on a stale one is
    // wrong. The tmux server's copy is the shared truth, and it lands one layout push
    // later — so re-apply from it, unless the user has already arranged this client's
    // split by hand in the meantime.
    stateStore.onFirstLoad(() => {
      // A swap mark already in the server's copy is history, not one to follow now.
      this._lastSwapN = stateStore.section(this._split.sectionName)?.swap?.n ?? null;
      this._adoptSplitState();
      // From here every browser's split changes are mirrored live (see
      // _mirrorSplitState). Not before: until the server's copy has been adopted,
      // the store's "remote" blob is the one that first load is about to apply.
      // An independent view mirrors nothing: its layout is its own.
      this._mirrorLive = !this.viewId;
      // Say at once that this view is here (and which windows it shows).
      setTimeout(() => this._viewTick(), 0);
    });
    stateStore.subscribe((_state, fromRemote) => {
      if (!fromRemote || !this._mirrorLive || this._mirrorQueued) return;
      // Out of the subscriber: it runs under the store's _applying guard, which
      // would swallow every write the mirror's navigation goes on to make.
      this._mirrorQueued = true;
      setTimeout(() => { this._mirrorQueued = false; this._mirrorSplitState(); }, 0);
    });
    // Other views' sections change with any blob (and go stale with time): re-read
    // which windows they show, out of the subscriber like the mirror.
    stateStore.subscribe(() => {
      if (this._viewsQueued) return;
      this._viewsQueued = true;
      setTimeout(() => { this._viewsQueued = false; this._refreshViews(); }, 0);
    });
    this._viewTimer = setInterval(() => this._viewTick(), VIEW_TICK_MS);
    // A capture named in another browser (item 187): relabel it here, out of the subscriber.
    this._capNamesSig = '';
    commonStore.subscribe(() => {
      // A capture's application recorded in another browser (item 306).
      this._capturesProseCheck();
      const sig = JSON.stringify(commonStore.section(CAPTURE_NAMES));
      if (sig === this._capNamesSig) return;
      this._capNamesSig = sig;
      setTimeout(() => this._captureNamesChanged(), 0);
    });
  }

  // ---- independent views (view-identity.js) -------------------------------------
  //
  // Every view's layout section says which windows it shows; these are the windows
  // OTHER views show, treated like windows this page's own other regions show
  // (occupiedWindowIds): marked "elsewhere", skipped by the walkers and auto-picks, and
  // a pick of one refused (_pickInOtherView). A view counts while its heartbeat keeps
  // coming (ViewBeats), so one that went away frees its windows within STALE_MS.
  _refreshViews(now = Date.now()) {
    const state = stateStore.state;
    // Another view traded windows with this one (a swap mark in its own section): show
    // what the section says now. The primary view's pages follow through their live
    // mirror; a named view mirrors its own section only for this.
    if (this.viewId && stateStore.loadedOnce && this._splitRestored) {
      const s = incomingSwap(state && state[this._split.sectionName], { last: this._lastSwapN, self: this.viewId });
      if (s) {
        this._lastSwapN = s.n;
        this._mirrorSplitState();
      }
    }
    this._confirmSwap(state, now);
    this._viewBeats.observe(state, now);
    const next = otherViewWindows(state, { self: this._split.sectionName, beats: this._viewBeats, now, scope: this.viewScope });
    const sig = JSON.stringify([...next]);
    if (sig === this._otherViewsSig) return;
    this._otherViewsSig = sig;
    this._otherViews = next;
    this._pushElsewhere();
    this._refreshToolbar();
    // The empty state goes as soon as a window is free to show.
    if (this._viewEmpty && this.units[0]?.layout) this._landView(this.units[0]);
  }

  // The periodic half: staleness is a matter of time, the heartbeat is due every
  // BEAT_MS, and the sections of views gone for RETAIN_MS are deleted. A secondary view
  // beats always, rewriting its whole section (it is its only writer, so a copy lost to
  // another client's write comes back); the primary view's pages stamp the shared
  // section only while some secondary view is alive, so a server with none sees no
  // extra writes. A read-only server takes no writes at all, and then no view can claim
  // a window: nothing is refused.
  _viewTick(now = Date.now()) {
    this._refreshViews(now);
    if (this.readOnly || !stateStore.loadedOnce || this._restoringSplit || !this._splitRestored) return;
    const state = stateStore.state;
    const self = this._split.sectionName;
    const own = stateStore.section(self);
    // Timers that were stopped (a kept web view in the background) can wake before the
    // page hears it is visible: a claim that may have lapsed is a return all the same.
    // A returning view writes no heartbeat before its check (_beginViewReturn).
    const step = viewBeatStep({
      named: !!this.viewId,
      anyLive: !this.viewId && anyLiveView(state, { self, beats: this._viewBeats, now, scope: this.viewScope }),
      holding: this._viewReturn.holding,
      lastBeat: this._lastBeat || 0,
      checked: this._viewReturn.checked,
      connected: !!this.units.find((u) => u.primary)?.isConnected?.(),
      // Off screen (setAway): no beat. Declared away by another window while on screen
      // (viewsAway), and not checked since: a return.
      away: this._away,
      markedAway: sectionAway(own) && Number(own.away) > (this._viewReturn.checked || 0),
      now,
    });
    if (step.begin) this._beginViewReturn({ probe: true });
    // A hosted primary page (an app's first window) says the shared section is also its
    // app's (scope), from its first tick, so that app's other windows count its windows
    // before its first heartbeat. A plain browser never stamps it.
    if (!this.viewId && this.viewScope && stateStore.section(self)?.scope !== this.viewScope) {
      stateStore.patchSection(self, { scope: this.viewScope });
    }
    if (step.beat) {
      // A named view says it can follow a swap (swaps: 1); any page clears an `away`.
      const extra = this.viewId
        ? { scope: this.viewScope, swaps: 1, away: 0 }
        : { scope: this.viewScope, ...(Number(own.away) > 0 ? { away: 0 } : {}) };
      const ok = this.viewId
        ? this._split.beat(this._splitView(), now, { full: true, extra })
        : this._split.beat(null, now, { extra });
      if (ok) this._lastBeat = now;
    }
    for (const name of prunableSections(state, { self, now })) stateStore.dropSection(name);
  }

  // ---- a view coming back (bridge feature `viewReturn`) ---------------------------
  //
  // A page kept alive off screen (the iPhone app keeps its web view in the background)
  // or whose socket dropped has not beaten meanwhile, and after STALE_MS another view
  // may have taken a window it shows. Coming back it FIRST checks the other views, with
  // its heartbeat held so it cannot claim a taken window again: a region whose window
  // no other view shows stays exactly where it is; one whose window another view shows
  // now gives it up (the view that took it keeps it) and lands by the load rule
  // (view-identity.js planViewReturn). The check waits until the page's copy of the
  // other views is current (ViewReturn: a layout on a socket opened since, or a Pong
  // since — the wake probes the link at once).
  _beginViewReturn({ probe = false } = {}) {
    if (this.readOnly) return;   // no view claims a window on a read-only server
    this._viewReturn.begin(Date.now());
    // The page-visible paths probe through noteWake; the heartbeat's own path asks here.
    if (probe) this.units.find((u) => u.primary)?.probeLink?.();
  }

  // A region's socket opened. The primary's is the store's transport: its freshness is
  // what a return waits on. A reconnect of the primary is a return; a reconnect of any
  // other region is checked on its own first layout (the page's copy is current then,
  // unless a return is already waiting, which checks every region).
  _onUnitOpen(unit, reconnect) {
    if (unit.primary) {
      this._viewReturn.opened(Date.now());
      if (reconnect) this._beginViewReturn();
    } else if (reconnect) {
      unit._returnCheck = true;
    }
  }

  // The check itself, once the page's copy of the other views is current. Regions mid
  // restore are judged by the window they are on their way to (_shownWindowId), so a
  // reconnect's own restore of a taken window is overridden here.
  _runViewReturn() {
    this._viewReturn.done(Date.now());
    this._refreshLanding();
    if (!this._splitRestored || !stateStore.loadedOnce) return;
    this._refreshViews();
    const units = this.units.filter((u) => !u.cover && u.layout);
    const main = this.units.find((u) => u.primary);
    const live = this._liveWindowIds();
    const alive = (list) => (list || []).filter((e) => !live.size || live.has(e.id || e.windowId));
    const plan = planViewReturn({
      named: !!this.viewId,
      units: units.map((u) => ({
        key: u, window: this._shownWindowId(u) || null, session: this._viewOf(u).session || '', main: u === main,
      })),
      others: this._otherViews,
      placements: main?.layout?.allWindows || [],
      captures: alive(this.captureCache.all('recent')),
      recents: alive(this._recentWindows()),
      accessed: this.captureCache.accessed,
      previewed: [...this.previewedWindowIds()],
    });
    for (const step of plan) {
      const u = step.key;
      if (step.action === 'move') {
        if (u === main && this.viewId) this._setViewEmpty(false);
        // A restore still on its way must not land after us on the taken window.
        u._restoreWindowId = null;
        u._restoreSession = null;
        this._placeWindowIn(u, step.id, step.session || '', 'repick');
      } else if (step.action === 'empty') {
        this._setViewEmpty(true);
      } else if (step.action === 'close') {
        this.closeView(u, { quiet: true, why: 'repick' });
      }
    }
    // Claim what the page shows now (the window it moved to, or the one it kept).
    setTimeout(() => this._viewTick(), 0);
  }

  // Is window `id` shown by another view? (The surfaces' "in another view" mark.)
  inOtherView(id) {
    return !!id && this._otherViews.has(id);
  }

  // A pick of a window ANOTHER view shows. A window is shown in one view at a time, and
  // across app windows the page cannot move the focus there, so it does not show it
  // twice: it asks the host to bring that view forward (the cancelable window event
  // 'tmuxtogo-focus-view', which the host bridge answers by posting `focusView` when the
  // host said it can — host-bridge.js), and without such a host refuses with a notice.
  // True when the pick was taken here (the caller does nothing more).
  //
  // First, though, it TRADES when it can (feature viewSwap, _swapWithView): `unit` (the
  // pane the pick was for) takes the window and the other view gets the one it showed.
  _pickInOtherView(id, unit = this.focusedUnit) {
    if (!id || !this._otherViews.has(id)) return false;
    this.hover.cancel();
    if (this._swapWithView(id, unit)) return true;
    let handled = false;
    try {
      const ev = new CustomEvent('tmuxtogo-focus-view', { cancelable: true, detail: { view: this._otherViews.get(id), window: id } });
      handled = !globalThis.dispatchEvent(ev);
    } catch { handled = false; }
    if (!handled) this.showNotice(SHOWN_IN_OTHER_VIEW);
    return true;
  }

  // ---- away and swap (features viewAway, viewSwap; view-identity.js) -------------
  //
  // A pick of window `id`, which another view shows, for `unit`: the two views trade —
  // the other view's section is rewritten to show `unit`'s window instead (with a swap
  // mark its pages follow), and this view's own section to show `id`, in the same store
  // write, so no window is ever claimed twice in the store. False when there is nothing
  // to trade (a reader pane, no window, the same window) or the other view cannot follow
  // (planViewSwap), and the caller keeps the old rule.
  _swapWithView(id, unit) {
    if (this.readOnly || !stateStore.loadedOnce || !this._splitRestored || this._away || this._viewReturn.holding) return false;
    const u = unit || this.focusedUnit;
    if (!u || this._isReaderPane(u)) return false;
    const give = this._viewOf(u);
    if (!give.windowId || give.windowId === id) return false;
    const plan = planViewSwap({
      state: stateStore.state, owner: this._otherViews.get(id) ?? null, take: id,
      give: give.windowId, giveSession: give.session, by: this.viewId, n: swapToken(),
    });
    if (!plan || !stateStore.patchSection(plan.section, plan.patch)) return false;
    this._noteSwap(plan, id, give.windowId, give.session);
    this._putWindowIn(u, id, plan.takeSession || '', { focus: true, why: 'pick' });
    this._persistSplitState();
    this._refreshViews();
    u.terminal?.focus();
    return true;
  }

  // The same trade when tmux itself moved a pane onto a window another view shows (a
  // prefix key in the terminal, the console): the page did not ask, so it trades after
  // the fact — the other view gets the window this pane was on. Judged on every layout
  // of a pane; anything the page itself set in motion (a pick, a restore, a reconnect's
  // landing, a mirror) is left alone.
  //
  // Only in a named view: the primary view's main terminal is on the shared base session,
  // which a desktop browser and the ssh console move too — their moves must never disturb
  // an app window (the primary view is never refused a window, and shares windows).
  _swapOnTmuxSwitch(unit) {
    if (!this.viewId) return;
    const cur = unit?.layout?.activeWindowId || null;
    const prev = unit._swapPrev || null;
    const prevSession = unit._swapPrevSession || null;
    unit._swapPrev = cur;
    unit._swapPrevSession = this.logicalSession(unit) || null;
    if (!cur || !prev || cur === prev || unit.cover) return;
    if (unit._targetWindowId || unit._restoreWindowId || unit.restorePending || unit._navSuppress) return;
    if (this._restoringSplit || Date.now() - (unit._pageNavAt || 0) < 2500) return;
    if (!this._otherViews.has(cur) || this._unitShowing(cur, unit)) return;
    if (this.readOnly || !stateStore.loadedOnce || !this._splitRestored || this._away || this._viewReturn.holding) return;
    const plan = planViewSwap({
      state: stateStore.state, owner: this._otherViews.get(cur) ?? null, take: cur,
      give: prev, giveSession: prevSession, by: this.viewId, n: swapToken(),
    });
    if (!plan || !stateStore.patchSection(plan.section, plan.patch)) return;
    this._noteSwap(plan, cur, prev, prevSession);
    this._persistSplitState();
    this._refreshViews();
  }

  // A trade is one write of the whole blob, and another page writing ITS copy of the blob
  // at the same moment (its heartbeat, a recents visit) can put both sections back as they
  // were — consistently, but this page's pane has already moved. So for a few seconds the
  // trade is kept: while the other view's section lacks its mark yet still shows the
  // traded window, both sections are written again (_confirmSwap).
  _noteSwap(plan, take, give, giveSession) {
    this._swapPending = {
      section: plan.section, n: plan.patch.swap.n, owner: plan.owner, take, give, giveSession, at: Date.now(),
    };
  }

  // Idempotent and order-independent: no timer. The trade is kept until the store shows it
  // whole: the other section carries this swap's mark (or a newer one: superseded) AND this
  // page's own section claims `take` (as the live view does). A lost half is re-applied on
  // the next state, whenever that is. Dropped when it no longer applies: the other view moved
  // on, or this page's view no longer shows `take`.
  _confirmSwap(state, now = Date.now()) {
    const p = this._swapPending;
    if (!p) return;
    const v = this._splitView();
    const step = swapStep({ state, pending: p, own: this._split.sectionName, view: v });
    if (step === 'drop') { this._swapPending = null; return; }
    if (step === 'done') { this._swapPending = null; return; }
    const markOk = step === 'own';
    if (!markOk) {
      const again = planViewSwap({
        state, owner: p.owner, take: p.take, give: p.give, giveSession: p.giveSession, by: this.viewId, now, n: p.n,
      });
      // The other view no longer shows the window (it moved on by itself): nothing to keep.
      if (!again) { this._swapPending = null; return; }
      if (!stateStore.patchSection(again.section, again.patch)) return;
    }
    stateStore.patchSection(this._split.sectionName, storedView(v));
  }

  // Bridge command setAway: the host's window for this page went off screen (true) or
  // came back (false). Away, the page writes `away` into its own section at once (sent
  // now, not after the store's debounce: the host may suspend it within moments) and
  // stops beating; every view sees its windows free. Back, it returns: checks the other
  // views, keeps what is still free, moves off what was taken, then beats (clearing
  // `away`). True when the page took it.
  setAway(on) {
    const away = !!on;
    if (away === this._away) return true;
    this._away = away;
    if (away) {
      if (!this.readOnly && stateStore.loadedOnce && this._splitRestored) {
        stateStore.patchSection(this._split.sectionName, { away: Date.now() });
        stateStore.flushNow();
      }
    } else {
      this._beginViewReturn({ probe: true });
    }
    return true;
  }

  // Bridge command viewsAway: another window of the same host is off screen (the host
  // knows which of its windows are; the one off screen may already be suspended and
  // unable to say it itself). Each named view (null: the primary view) gets `away` in
  // its section, sent at once. This page's own view is never one of them. True for a
  // list (even one naming nothing it can mark).
  markViewsAway(ids) {
    const views = awayTargets(ids, this.viewId);
    if (!views) return false;
    if (this.readOnly || !stateStore.loadedOnce) return true;
    const now = Date.now();
    let any = false;
    for (const v of views) {
      const name = this._sectionOfView(v);
      if (!name || !(name in (stateStore.state || {}))) continue;
      any = stateStore.patchSection(name, { away: now }) || any;
    }
    if (any) { stateStore.flushNow(); this._refreshViews(); }
    return true;
  }

  _sectionOfView(v) {
    if (v === null) return 'split';
    const id = parseViewId(v);
    return id ? 'split@' + id : null;
  }

  // Where an independent view's primary lands when it has no saved window, or the one
  // it was on is shown elsewhere now: stays when its window is free, else the most
  // recently used window no view shows (view-identity.js pickViewStart); with every
  // window shown elsewhere, an empty state with a way to make a new window.
  _landView(unit) {
    unit._viewLandPending = false;
    if (!unit.layout) { unit._viewLandPending = true; return; }
    const cur = unit.layout.activeWindowId || null;
    // Other views' windows in full: the window this view sits on counts too (it may
    // be exactly the one another view shows — occupiedWindowIds leaves it out).
    const occupied = new Set([...this.occupiedWindowIds(unit), ...this._otherViews.keys()]);
    if (cur && !occupied.has(cur)) { this._setViewEmpty(false); return; }
    const live = this._liveWindowIds();
    const alive = (list) => (list || []).filter((e) => !live.size || live.has(e.id || e.windowId));
    const pick = pickViewStart({
      placements: unit.layout.allWindows || [],
      captures: alive(this.captureCache.all('recent')),
      recents: alive(this._recentWindows()),
      accessed: this.captureCache.accessed,
      occupied: [...occupied],
      previewed: [...this.previewedWindowIds()],
    });
    if (!pick) { this._setViewEmpty(true); return; }
    this._setViewEmpty(false);
    // The window the attach parked it on was passed through, not visited.
    if (cur && cur !== pick.id) unit._accessSeenId = cur;
    this._placeWindowIn(unit, pick.id, pick.session || '', 'land');
  }

  // The empty state of a view whose every window is shown in another view: over its
  // main terminal, saying so, with a button that makes a new window there.
  _setViewEmpty(on) {
    const unit = this.units[0];
    const was = !!this._viewEmpty;
    this._viewEmpty = !!on;
    // What the section says this view shows changes with it (_splitView).
    if (was !== this._viewEmpty) this._persistSplitState();
    let el = unit?.region?.querySelector(':scope > .view-empty');
    if (!on) { el?.remove(); return; }
    if (!unit || el) return;
    el = document.createElement('div');
    el.className = 'view-empty';
    el.style.cssText = 'position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;align-items:center;'
      + 'justify-content:center;gap:12px;background:var(--ttg-term-bg,#1e1e1e);color:var(--ttg-term-fg,#ddd);font:15px var(--ttg-ui-font);text-align:center;padding:16px';
    const text = document.createElement('div');
    text.textContent = 'Every window is shown in another view.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'view-empty-new';
    btn.textContent = 'New window';
    btn.style.cssText = 'font:inherit;padding:8px 16px;border-radius:8px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer';
    btn.addEventListener('click', () => {
      if (this.readOnly) { this.showNotice(READ_ONLY_NOTICE); return; }
      // No session named: the server makes it in this view's OWN grouped session, so
      // it becomes current here only. (Naming the logical session would make it the
      // base session's current window — moving the primary view and the console.)
      unit.newWindow();
    });
    el.append(text, btn);
    if (getComputedStyle(unit.region).position === 'static') unit.region.style.position = 'relative';
    unit.region.appendChild(el);
  }

  // The window an independent view's primary attaches on (TerminalUnit startWindow:
  // the server passes it to the attach script, which selects it before the client
  // attaches): the window its saved layout showed, else the start pick over this
  // browser's copy of the store — recency, the recents strip, and every window another
  // view's section names (no liveness yet: the copy may be old, so all of them count).
  // A window that has gone is the attach script's to skip; the first layout checks the
  // landing against the server's copy (_landView). Null for the primary view: the
  // attach is today's.
  _viewBootWindow() {
    if (!this.viewId) return null;
    if (this._startWindow) return { ...this._startWindow };
    const saved = readSplitState(stateStore.section(this._split.sectionName));
    if (saved.primaryWindowId) return { id: saved.primaryWindowId, session: saved.primarySession || '' };
    const others = otherViewWindows(stateStore.state, { self: this._split.sectionName, scope: this.viewScope });
    // Stored as item refs ('tmux:@3', item 106) or legacy bare ids: tmux windows only, bare.
    const recents = (stateStore.section('recentTabs').windows || [])
      .filter((e) => e && !e.kind && tmuxIdOf(e.id))
      .map((e) => ({ ...e, id: tmuxIdOf(e.id) }));
    const pick = pickViewStart({ recents, accessed: this.captureCache.accessed, occupied: [...others.keys()] });
    return pick ? { id: pick.id, session: pick.session || '' } : null;
  }

  // For the host bridge (state.views): this page's view id (null = the primary view),
  // how many windows the server has, how many no view shows, and how many views are
  // alive, this one included. What an app needs to offer "New Window" sensibly.
  viewsState() {
    const placements = this.units[0]?.layout?.allWindows || [];
    const shown = new Set(this._otherViews.keys());
    for (const u of this.units) { const id = this._shownWindowId(u); if (id) shown.add(id); }
    const others = new Set();
    const now = Date.now();
    for (const name of Object.keys(stateStore.state || {})) {
      if (name !== this._split.sectionName && viewOfSection(name) !== undefined && inScope(stateStore.state[name], this.viewScope)
        && this._viewBeats.live(name, now)) others.add(name);
    }
    return {
      view: this.viewId,
      windows: new Set(placements.map((p) => p?.id).filter(Boolean)).size,
      free: freeWindowCount({ placements, shown: [...shown] }),
      views: others.size + 1,
    };
  }

  // LIVE MIRROR. Another browser changed the shared split (added or closed a view,
  // rearranged them, or moved one to another window): show the same here, within a
  // layout push. Incremental, unlike the boot apply — views that already exist keep
  // their sockets and just navigate, so a window switch on one browser is a window
  // switch on the others, not a teardown. Sizes and focus stay this browser's own
  // (a phone and a wide monitor want different ones); they come back only if the
  // shape is one they were saved for. Readers are this browser's own and are left.
  _mirrorSplitState() {
    const view = this._split.mirror();
    if (!view) return;
    // Another page's layout moves no shared session (window-move.js). The one exception is
    // a trade the person has just made in this app's other window.
    let mark = null;
    if (!this.viewId) {
      mark = incomingSwap(stateStore.section(this._split.sectionName), { last: this._lastSwapN, self: null });
      if (mark) this._lastSwapN = mark.n;
    }
    if (this._viewsCap) { this._applyMainView(view, { mark }); return; }
    const list = view.regions || [];
    const want = list.length + 1;
    let reshaped = false;
    this._restoringSplit = true;
    try {
      while (this.units.length > want) {
        this.closeView(this.units[this.units.length - 1], { quiet: true, why: 'mirror' });
        reshaped = true;
      }
      while (this.units.length < want) {
        const unit = this.addUnit({ from: this.units[this.units.length - 1] });
        const v = list[this.units.length - 2];
        if (v?.windowId) { unit._restoreWindowId = v.windowId; unit._restoreSession = v.session; }
        else unit._autoPickPending = true;
        reshaped = true;
      }
      // Where each existing view should be. A view still connecting has its target
      // set as a restore, which its first layout applies.
      const targets = [{ windowId: view.primaryWindowId, session: view.primarySession }, ...list];
      this.units.forEach((u, i) => {
        const t = targets[i];
        if (!t?.windowId) return;
        if (!u.layout) { u._restoreWindowId = t.windowId; u._restoreSession = t.session; return; }
        // Mirrored, not visited: the browser that moved there recorded the visit.
        u._suppressAccessIds.add(t.windowId);
        if (!this._placeWindowIn(u, t.windowId, t.session || '', swapWhy(mark, t.windowId))) u._suppressAccessIds.delete(t.windowId);
      });
      // The arrangement, only if it differs — rebuilding it resets the sizes.
      const regions = this.units.map((u) => u.region);
      const tree = mapKeys(fromShape(view.tree ?? null, regions.length), (i) => regions[i]);
      const idx = (r) => this._unitIndexOf(r);
      if (reshaped || shapeSignature(tree, idx) !== shapeSignature(this._unitTree(), idx)) {
        // A reader pane of ours has no place in the shared shape: close it (it is
        // kept as a capture) rather than let the new tree drop its region.
        for (const r of this.readers.filter((x) => !x.host)) this._closeReaderPane(r, { quiet: true });
        this.tree = tree;
        this._renderLayout();
        this._restoreSizes();
        this._syncSplitClass();
        this._refitSoon();
      }
    } finally {
      this._restoringSplit = false;
    }
  }

  // Put a saved view on screen. At boot the extra regions don't exist yet, so this
  // creates them. On an ADOPT the current ones are torn down first — reached only
  // when the user hasn't touched this client's split, so nothing of theirs is lost.
  //
  // The primary's view is claimed before the extras so that a stale blob naming the
  // same window twice resolves deterministically in the primary's favour rather than
  // by whichever layout happens to arrive first. A view with no primaryWindowId
  // (blobs written before it was persisted) leaves the primary on whatever window
  // the base session is showing — the old console-driven behavior.
  _applySplitView(view, { boot = false } = {}) {
    // Two views at most (the phone): only the main terminal's window is restored. The
    // saved regions name the other terminal's window (so other views keep out of it);
    // the other terminal itself is the host's to turn on (otherTerminal).
    if (this._viewsCap) { this._applyMainView(view, { boot }); return; }
    const list = (view && view.regions) || [];
    if (!boot && !list.length && this.units.length === 1 && !view.primaryWindowId) return;
    this._restoringSplit = true;
    try {
      if (!boot) {
        // Readers are not part of a saved view: their panes close, or show their
        // live views.
        for (const r of this.readers.filter((x) => !x.host)) this._closeReaderPane(r, { quiet: true });
        for (const u of this.units) this._showIn(u, null);
        for (const v of this.units.slice(1)) this.closeView(v, { why: 'mirror' });
      }
      if (view && view.primaryWindowId && this.units[0]) {
        this.units[0]._restoreWindowId = view.primaryWindowId;
        this.units[0]._restoreSession = view.primarySession;
      }
      for (const v of list) {
        const unit = this.addUnit({ from: this.units[this.units.length - 1] });
        if (v.windowId) {
          unit._restoreWindowId = v.windowId;
          unit._restoreSession = v.session;
        } else {
          unit._autoPickPending = true;   // no saved window → MRU auto-pick
        }
      }
      // Now that every region exists, arrange them the way they were saved. A view
      // with no shape (saved before views could be stacked) reads as one row.
      const regions = this.units.map((u) => u.region);
      this.tree = mapKeys(fromShape(view?.tree ?? null, regions.length), (i) => regions[i]);
      this._renderLayout();
    } finally {
      this._restoringSplit = false;
    }
  }

  // Re-apply the split from the authoritative blob (decision 2). A no-op when the
  // server agrees with what we already show, and when the user has taken over.
  _adoptSplitState() {
    const view = this._split.adopt();
    if (!view) return;
    this._applySplitView(view);
    // The shape may have changed; the sizes saved for it come back only if it didn't.
    this._restoreSizes();
    this._refitSoon();
  }

  // Tear one unit down and take its region out of the DOM. The tree is the caller's.
  _dropUnit(unit) {
    // Release it if it happens to be hosting a hover preview right now, BEFORE it dies.
    this.hover.forgetUnit(unit);
    if (this._pointed === unit) this._pointPane(null);
    unit.destroy();   // closes its ws -> the grouped session self-reaps (destroy-unattached)
    unit.region.remove();
    const idx = this.units.indexOf(unit);
    if (idx >= 0) this.units.splice(idx, 1);
    this._syncProber();
  }

  // ONE region of the page idle-probes its link: the focused one, while it is on screen;
  // else the first region that is (link-health.js setProber). A parked region (the other
  // terminal off, the main one under \`replace\`) and the other regions of a split probe
  // only when used or woken (the power pass, 2026-12-26: every region pinged every 6 s).
  _syncProber() {
    const shown = this.units.filter((u) => !this._isParked(u));
    const prober = shown.includes(this.focusedUnit) ? this.focusedUnit : (shown[0] || null);
    for (const u of this.units) u.setProber?.(u === prober);
  }

  // The host's word on the network path (host bridge \`networkPath\`): on an expensive one
  // (cellular, a hotspot, Low Data Mode) the idle probe waits IDLE_PROBE_EXPENSIVE_MS and
  // the services list is asked less often. Returns whether it changed.
  setNetworkPath({ expensive = false } = {}) {
    const e = expensive === true;
    if (e === !!this._expensivePath) return false;
    this._expensivePath = e;
    for (const u of this.units) u.setIdleProbeMs?.(e ? IDLE_PROBE_EXPENSIVE_MS : IDLE_PROBE_MS);
    this.services?.setExpensivePath?.(e);
    return true;
  }

  get expensivePath() { return !!this._expensivePath; }

  // ---- scrollback readers ---------------------------------------------------
  //
  // A read-only view of a pane's buffer, so old output can be read while the
  // prompt is in use (reader-view.js). It reads the pane that was active when it
  // opened and stays on that pane.

  // Open a reader. By hand (⌃⌥R, no target) from a live view it reads that view's
  // pane and takes its place, at the same size: shown over the view, which stays
  // connected underneath. Nothing is split — to see both, split: the window under
  // the reader is the most recently used one no pane shows, so the new pane opens
  // on it (splitAdd). From a reader, it reads the same pane again, in place.
  // target: { windowId, paneId, title } — a mark's pane, read for a jump: shown
  // in the focused pane, as a picked window would be. pane: the pane to show it
  // in, outright (a preview, with preview set). focus: false leaves the focus
  // where it is. Opened by hand, the sidebar shows for a moment where the
  // capture is listed, as it does for a copy.
  // shelf: read it without showing it — a capture taken for a mark (_liveMarkRead),
  // listed closed in the sidebar.
  // markId: the reader is opened to show that mark (jumpToMark), and is that mark's view.
  // restore: the name of a capture already in tmux (a page reloaded, or another
  // browser made it): the reader shows that buffer, read back, rather than the
  // pane; restoreAt is when tmux made it. Otherwise the reader's copy is kept in
  // tmux as a new capture buffer, named here (capture-names.js), when this
  // connection may write.
  openReader(target = null, { focus = true, pane = null, preview = false, shelf = false, markId = '', restore = '', restoreAt = 0 } = {}) {
    const from = !target && this.readers.includes(this.focusedView) ? this.focusedView : null;
    const unit = this.focusedUnit;
    const id = target?.windowId || from?.windowId || (from ? '' : unit?.layout?.activeWindowId);
    if (!id) {
      this.showNotice('No window to read yet.');
      return null;
    }
    const owner = this.units.find((u) => (u.layout?.windows || []).some((w) => w.id === id)) || unit;
    const win = (owner?.layout?.windows || []).find((w) => w.id === id);
    const title = from?.title
      || (win ? windowTitle(this.logicalSession(owner), win.index, win.name) : (target?.title || id));
    const host = shelf ? null : (pane || this._focusedPane());
    if (!host && !shelf) return null;
    const { region, head } = this._newRegion('region reader-region');
    const bufferName = restore || (writeAuthority.permitWrite ? this._newCaptureName(id, win?.name || '') : '');
    // Making a capture is a use of its window: the captures' ring ranks by it (item 231).
    // Recorded only when another window leads the last-used order, so a capture of the
    // window being viewed writes nothing and the Last used history keeps its order.
    if (bufferName && !restore && !preview && windowNeedsBump(this.captureCache?.accessed, id)) {
      this.captureCache.markAccessed(id);
    }
    const reader = new ReaderView({
      region,
      head,
      windowId: id,
      paneId: target?.paneId || from?.paneId || '',
      title,
      send: (req) => this._readerSend(reader, req),
      onLoaded: (r) => { this._readerLoaded(r); this._paintHead(r); this._capturesChanged(); },
      marks: this.marks,
      onMarkMissing: (markId) => this._markMissing(markId),
      bufferName,
      restore: !!restore,
      restoreAt,
      onUnstored: (r, was) => this._captureUnstored(r, was),
      applications: () => this.applicationsLayer(),
      appOf: (windowId, paneId) => this.appOfWindow(windowId, paneId),
      storedApp: (name) => captureAppStored(commonStore.section(CAPTURE_APPS), name),
      onApp: (r) => this._keepCaptureApp(r),
    });
    // A restored capture is in tmux's list already (see _syncCaptures).
    reader._listed = !!restore;
    reader.pinSet = this.pins;
    reader.shownMark = markId || null;
    // A click into the reader puts the panels aside, as one into a live view does.
    region.querySelector('.reader-body')?.addEventListener('mousedown', () => this._panelsAside());
    reader.activeFindMatchers = () => (reader === this.findReader ? this._activeFind : []);
    this._adoptView(reader);
    this._acceptRecentDrops(region, reader);
    this.captures.push(reader);
    if (shelf) {
      // Off screen, but in the page: xterm measures its element when it opens.
      this._captureShelf().appendChild(region);
      reader.init();
      reader.park();
      this._capturesChanged();
      return reader;
    }
    this._showIn(host, reader, { preview });
    reader.init();
    this._capturesChanged();
    if (focus) this.focus(reader);
    else this._paintFocus();
    if (!target && !pane) this.sidebar?.peek({ tag: 'buffer captured', key: `cap:${reader.id}` });
    return reader;
  }

  // A fresh capture buffer name for window `id`; strictly increasing, so two
  // captures taken in the same millisecond still differ.
  _newCaptureName(id, windowName) {
    const now = Math.max(Date.now(), (this._capMs || 0) + 1);
    this._capMs = now;
    return captureName(id, windowName, now);
  }

  // The server did not keep a capture's read in tmux (a read-only connection): it
  // is this page's own, and its marks become ordinary marks of their pane.
  _captureUnstored(reader, was) {
    for (const m of this.marks.ofCapture(was)) this.marks.release(m.id);
    this._capturesChanged();
  }

  // ---- captures kept in tmux (capture-names.js) -----------------------------------
  //
  // Every capture is a named tmux paste buffer, so the buffer list on the layout
  // push (the same one the clipboard panel reads, minus these) IS the list of
  // captures: after a reload, or in another browser, the ones this page has no
  // reader for are read back (one at a time, newest MAX_RESTORE first), and ones
  // that vanished from tmux — forgotten in another browser — are dropped here.

  _syncCaptures(unit) {
    const list = unit.layout?.buffers;
    if (!Array.isArray(list)) return;
    const refs = new Map();
    for (const r of list) if (isCaptureName(r.name)) refs.set(r.name, r);
    if (!this._forgotten) this._forgotten = new Set();
    for (const n of [...this._forgotten]) if (!refs.has(n)) this._forgotten.delete(n);
    // Forgotten elsewhere: it was in the list once, and is not now.
    for (const r of [...this.captures]) {
      if (!r.bufferName) continue;
      if (refs.has(r.bufferName)) r._listed = true;
      else if (r._listed) this.deleteCapture(`cap:${r.id}`, { remote: true });
    }
    // A mark of a capture that is nowhere (its forget reached tmux but not the
    // marks, say). Not a young one: its buffer may still be on its way.
    const have = new Set(this.captures.map((r) => r.bufferName).filter(Boolean));
    const orphans = this.marks.marks.filter((m) => isCaptureName(m.cap) && !refs.has(m.cap)
      && !have.has(m.cap) && Date.now() - (m.at || 0) > 30000).map((m) => m.id);
    if (orphans.length) this.marks.remove(orphans);
    // Captures this page has no reader for.
    const live = this._liveWindowIds();
    const known = unit.layout.allWindows?.length > 0;
    const missing = [];
    for (const ref of [...refs.values()].sort((a, b) => b.created - a.created)) {
      if (have.has(ref.name) || this._forgotten.has(ref.name)) continue;
      const p = parseCaptureName(ref.name);
      if (!p) continue;
      // A capture goes with its window (as it always has): one whose window has
      // closed is forgotten rather than listed under nothing.
      if (known && !live.has(p.windowId)) { this._deleteCaptureBuffer(ref.name); continue; }
      missing.push({ ref, p });
    }
    this._capMissing = missing.slice(0, MAX_RESTORE);
    this._pumpCaptureRestore();
    this._compactCaptureNames(refs);
    // The captures' ring (item 231, capture-ring.js): its limit and pins, owned by the server.
    const ring = capRingOf(unit.layout.ring);
    if (capRingChanged(this.capRing || null, ring)) {
      this.capRing = ring;
      this._capturesChanged();
      try { settings.notify(); } catch { /* the registry is optional */ }
    }
  }

  // Read the next missing capture back, when none is being read.
  _pumpCaptureRestore() {
    if (!this._capMissing?.length) return;
    if (this.captures.some((r) => r._restoring && !r._gone)) return;
    while (this._capMissing.length) {
      const { ref, p } = this._capMissing.shift();
      if (this.captures.some((r) => r.bufferName === ref.name)) continue;
      this.openReader({ windowId: p.windowId, title: p.slug || p.windowId },
        { focus: false, shelf: true, restore: ref.name, restoreAt: (ref.created || 0) * 1000 });
      return;
    }
  }

  // Delete a capture's tmux buffer (a forget). Hidden from restores meanwhile.
  // ---- the captures' ring (item 231, capture-ring.js) -------------------------------

  // Pin capture `key` ('cap:N'), or unpin it: a pinned capture never drops out of the ring.
  // The pin is the server's (a tmux option); the row shows it once the layout says so.
  pinCapture(key, pin = true) {
    const r = this._captureByKey(key);
    if (!r?.bufferName || !this.capRing) return false;
    return this._sendCapRing(pinAction(r.bufferName, pin));
  }

  // The "Captures kept" setting: the server prunes to it at once.
  setCaptureLimit(n) {
    if (!this.capRing) return false;
    return this._sendCapRing(sizeAction(n));
  }

  _sendCapRing(act) {
    if (!writeAuthority.permitWrite) return false;
    const unit = this.units.find((u) => u.primary && u.isConnected?.()) || this.units.find((u) => u.isConnected?.());
    if (!unit) return false;
    unit.sendBufferMessage('action', act);
    return true;
  }

  _deleteCaptureBuffer(name) {
    if (!name || !writeAuthority.permitWrite) return;
    const unit = this.units.find((u) => u.primary && u.isConnected?.()) || this.units.find((u) => u.isConnected?.());
    if (!unit) return;
    if (!this._forgotten) this._forgotten = new Set();
    this._forgotten.add(name);
    unit.sendBufferMessage('action', { op: 'delete', name, token: 0 });
  }

  // Where a capture read without being shown is drawn while it reads: out of
  // sight, at a size it can measure.
  _captureShelf() {
    if (!this._shelf) {
      this._shelf = document.createElement('div');
      this._shelf.className = 'capture-shelf';
      this._shelf.setAttribute('aria-hidden', 'true');
      document.body.appendChild(this._shelf);
    }
    return this._shelf;
  }

  // Show a capture in the focused pane, as a picked window is shown. One another
  // pane is showing takes the focus there, as a window does.
  // quiet: focus it without recording a visit (the last-viewed walk's hops).
  _showCapture(reader, { focus = true, quiet = false } = {}) {
    const pane = this._focusedPane();
    if (!pane) return reader;
    if (this.readers.includes(reader)) {
      this.focus(reader, { quiet });
      return reader;
    }
    this._showIn(pane, reader);
    if (focus) this.focus(reader, { quiet });
    else this._paintFocus();
    return reader;
  }

  // Delete a capture: its buffer goes. A pane showing it over its live view
  // shows the view again, as a pane whose window is killed shows another one; a
  // reader pane, with nothing else to show, closes.
  // remote: it was forgotten in another browser, which took its marks and buffer.
  deleteCapture(key, { remote = false } = {}) {
    const reader = this._captureByKey(key);
    if (!reader) return;
    if (this._markPreview?.reader === reader) this.endMarkPreview();
    if (!remote) {
      // Its marks were found in it, and go with it — and so does its tmux buffer.
      this.marks.remove(this.marks.ofCapture(reader.capKey).map((m) => m.id));
      this._deleteCaptureBuffer(reader.bufferName);
      if (reader.bufferName && captureNameOf(commonStore.section(CAPTURE_NAMES), reader.bufferName)) {
        commonStore.patchSection(CAPTURE_NAMES, captureNamePatch(reader.bufferName, ''));
      }
      if (captureAppStored(commonStore.section(CAPTURE_APPS), reader.bufferName)) {
        commonStore.patchSection(CAPTURE_APPS, { [reader.bufferName]: null });
      }
    }
    if (reader.host) this._reveal(reader.host, remote ? 'repick' : 'close');
    else if (this.readers.includes(reader)) { this._closeReaderPane(reader, { discard: true }); return; }
    this._dropCapture(reader);
    this._capturesChanged();
    this._refreshToolbar();   // its recents tab goes with it (_pruneDeletedItems)
  }

  // The Captures panel's "Clear all captures" (item 183): every capture is deleted the way
  // its × deletes it, so an open capture view closes by the same path.
  clearCaptures() { return clearAllCaptures(this); }

  // ---- a capture's own name (item 187, captures-panel.js) --------------------------

  // The name the person gave capture view `r`, or '' (its default label). Kept in the common
  // state under its tmux buffer's name, so every browser and view that lists it shows it; a
  // capture with no buffer (a read-only connection's) keeps it on the reader.
  captureName(r) {
    if (!r) return '';
    if (r.bufferName) return captureNameOf(commonStore.section(CAPTURE_NAMES), r.bufferName);
    return cleanCaptureName(r.name || '');
  }

  // Name capture `key` ('cap:N'): an empty name restores the default label. Relabels its row,
  // its tiles and its view's info bar.
  renameCapture(key, name) {
    const r = this._captureByKey(key);
    if (!r) return false;
    const n = cleanCaptureName(name);
    if (r.bufferName) {
      if (!writeAuthority.permitWrite) return false;
      if (captureNameOf(commonStore.section(CAPTURE_NAMES), r.bufferName) !== n) {
        commonStore.patchSection(CAPTURE_NAMES, captureNamePatch(r.bufferName, n));
      }
    } else {
      r.name = n;
    }
    this._captureNamesChanged();
    return true;
  }

  // Keep the application of capture `r` under its tmux buffer's name once it matters (item
  // 306, capture-apps.js appToKeep). `read`: it was just read.
  _keepCaptureApp(r, read = true) {
    if (!r.bufferName || !writeAuthority.permitWrite) return;
    const value = appToKeep({ app: r.app, read, stored: captureAppStored(commonStore.section(CAPTURE_APPS), r.bufferName),
      monoApp: !!monoOverride(this.applicationsLayer(), { app: r.app }) });
    if (value !== undefined) commonStore.patchSection(CAPTURE_APPS, { [r.bufferName]: value });
  }

  // The application key of a window (its active pane, or `paneId`), or null (capture-apps.js).
  appOfWindow(windowId, paneId = '') {
    return captureAppOf(this.units.map((u) => u.layout), { windowId, paneId }, this._seenApps);
  }

  // The applications, or a capture's recorded one, may have changed.
  _capturesProseCheck() {
    for (const r of this.captures || []) { r.proseCheck?.(); this._keepCaptureApp(r, false); }
  }

  // The names changed (here, or in another browser): every place a capture is labelled.
  _captureNamesChanged() {
    this._capturesChanged();
    try {
      for (const r of this.readers) if (this.captures.includes(r)) this._paintHead(r);
      this._refreshToolbar();
      this.lastUsedPanel?.refreshOrder?.(true);
      this.expose?._refresh?.();
    } catch (e) { /* not drawn yet: the next paint labels it */ }
  }

  // The name now of the window capture `r` came from ('' when it has closed), for the
  // Captures panel's filter.
  _captureWindowName(r) {
    const win = this.units.flatMap((u) => u.layout?.windows || []).find((w) => w.id === r.windowId)
      || (this._placements || []).find((p) => p.id === r.windowId);
    return win?.name || '';
  }

  // Names no capture holds any more go (tmux's buffer list, `refs`, and this page's
  // captures say which are held): the section rewritten whole, only when one would go.
  _compactCaptureNames(refs) {
    if (!writeAuthority.permitWrite || !commonStore.loadedOnce) return;
    const keep = new Set([...refs.keys(), ...this.captures.map((r) => r.bufferName).filter(Boolean)]);
    for (const section of [CAPTURE_NAMES, CAPTURE_APPS]) {
      const next = compactCaptureNames(commonStore.section(section), keep);
      if (next) commonStore.patch({ [section]: next });
    }
  }

  _dropCapture(reader) {
    for (const [tok, r] of this._readerByToken) if (r === reader) this._readerByToken.delete(tok);
    reader.destroy();
    this.captures = this.captures.filter((r) => r !== reader);
  }

  // The panel names a capture 'cap:<reader id>', beside the marks' ids.
  _captureByKey(key) {
    return this.captures.find((r) => `cap:${r.id}` === key) || null;
  }

  // The captures changed (one opened, closed, re-read or went): relist them.
  _capturesChanged() {
    if (this._pointed) this._paintPointed();
    if (!this.sidebar) return;
    this.sidebar.captures = this.captures.map((r) => ({
      id: `cap:${r.id}`,
      windowId: r.windowId,
      title: r.title,
      name: this.captureName(r),
      windowName: this._captureWindowName(r),
      at: r.capturedAt || r._restoreAt,
      open: this.readers.includes(r),
      rows: r.rowCount,
      key: r.capKey,
      // The captures' ring (item 231): null = no ring on this server (no pin offered).
      pinned: this.capRing && r.bufferName ? this.capRing.pins.has(r.bufferName) : null,
    }));
  }

  // A click into a view puts the panel out of the way (unless pinned, or in a native
  // host's panel region, which is beside the views rather than over them). True when the
  // click closed one (worklist item 177): a tap that closes a panel does only that, so the
  // terminal unit then neither raises the host's keyboard nor sends a cursor tap. While a
  // host's view decides, the close is the app's `closePanel` intent (sidebar.dismissPanel,
  // gated) and the page changes nothing until the app's next view.
  _panelsAside() {
    return panelsAside(this.sidebar);
  }

  // Readers' reads are server-global, so any connected unit can carry them.
  _readerSend(reader, req) {
    const unit = (this.focusedUnit?.isConnected() && this.focusedUnit)
      || this.units.find((u) => u.isConnected());
    if (!unit) return false;
    const token = ++this._readerToken;
    this._readerByToken.set(token, reader);
    if (unit.sendReaderRequest({ ...req, token })) return true;
    this._readerByToken.delete(token);
    return false;
  }

  // A reader re-read its buffer: if the find was searching it, what the find
  // holds is the old copy, with old row numbers. Read the new one.
  _readerLoaded(reader) {
    // A capture taken for a mark: should the pane have moved on between the two
    // reads, it does not hold the line after all, and the mark is an ordinary
    // mark of its pane.
    if (reader._heldMark) {
      if (!reader.holdsMark(reader._heldMark)) this.marks.release(reader._heldMark);
      reader._heldMark = null;
    }
    if (reader !== this.findReader || !this.find?.buffer) return;
    this.find.invalidate();
    if (this.find.query && this._findShown) this.find.refresh();
  }

  onReaderData(msg) {
    const mark = this._markByToken.get(msg?.token);
    if (mark) {
      this._markByToken.delete(msg.token);
      this._liveMarkRead(mark, msg);
      return;
    }
    const reader = this._readerByToken.get(msg?.token);
    if (!reader) return;
    this._readerByToken.delete(msg.token);
    reader.receive(msg);
    // A capture read back: the next one can be (_pumpCaptureRestore).
    this._pumpCaptureRestore();
  }

  // ---- scrollback marks (scrollback-marks.js) -----------------------------------
  //
  // Marked lines of a pane's history, kept with the window in the shared
  // StateStore until their lines leave the buffer. Set with ⌃⌥M (in a reader, on
  // the line you clicked; in a live view, on the cursor's line) or m in a reader;
  // listed in the sidebar's marks (⌃⌥G), which previews them and jumps
  // to them. A jump shows the mark in a reader of its pane, opening one when none
  // is open.

  _setupMarks() {
    this._markByToken = new Map();
    this._markPreview = null;   // { id, reader, opened, top } while a mark is previewed
    this._markEnterTimer = null;
    this._markLeaveTimer = null;
    this.marks = new MarkStore({ onChange: () => this._marksChanged(true) });
    this._marksSent = new Map();  // id -> JSON of the marks tmux holds, as far as this page knows
    this._marksRaw = null;        // the layout's marks text last applied
    this._marksLatest = '';       // the newest layout's marks text
    this._marksLocalAt = 0;       // when this page last changed one
    this._marksReady = false;
    this._marksChanged(false);
  }

  // ---- marks in tmux (pkg/tmux/marks.go) ----------------------------------------
  //
  // All marks are one tmux server option, read back with every layout push
  // (layout.marks, present only while there are marks) and changed by PATCHES
  // (TmuxMarksAction: marks to put, ids to remove), so two browsers marking at
  // once keep each other's. A local change shows at once; the layout's copy is
  // not applied for MARKS_GRACE_MS after it, so a push that predates the write
  // cannot flash the old list back.

  // A layout push's marks (primary view only).
  _syncMarks(unit) {
    this._marksLatest = unit.layout?.marks ? JSON.stringify(unit.layout.marks) : '';
    if (!this._marksReady) {
      this._marksReady = true;
      this._marksRaw = this._marksLatest;
      this.marks.load(unit.layout?.marks);
      this._marksSent = this.marks.sentMap();
      this._migrateLegacyMarks();
      this._marksChanged(false);
      return;
    }
    this._applyServerMarks();
  }

  _applyServerMarks() {
    clearTimeout(this._marksTimer);
    const wait = MARKS_GRACE_MS - (Date.now() - this._marksLocalAt);
    if (wait > 0) { this._marksTimer = setTimeout(() => this._applyServerMarks(), wait + 20); return; }
    if (this._marksLatest === this._marksRaw) return;
    this._marksRaw = this._marksLatest;
    this.marks.load(this._marksLatest ? JSON.parse(this._marksLatest) : []);
    this._marksSent = this.marks.sentMap();
    this._marksChanged(false);
  }

  // Marks used to live in the shared UI blob (@ttg_state, section 'marks'): the
  // first page to connect to a server with none in tmux moves them across.
  _migrateLegacyMarks() {
    const legacy = stateStore.section('marks')?.list;
    if (!Array.isArray(legacy) || !legacy.length || !writeAuthority.permitWrite) return;
    if (!this.marks.marks.length) {
      const old = new MarkStore();
      old.load(legacy);
      // Their captures were page memory, long gone: ordinary marks of their pane.
      for (const m of old.marks) this.marks.marks.push({ ...m, cap: '' });
      this._marksChanged(true);
    }
    stateStore.patchSection('marks', { list: [] });
  }

  // Send what changed since tmux's copy, as a patch.
  _sendMarks() {
    if (!writeAuthority.permitWrite) return;
    const patch = this.marks.diff(this._marksSent);
    if (!patch.put.length && !patch.remove.length) return;
    const unit = this.units.find((u) => u.primary && u.isConnected?.()) || this.units.find((u) => u.isConnected?.());
    if (!unit?.sendMarksPatch(patch)) return;
    this._marksLocalAt = Date.now();
    this._marksSent = this.marks.sentMap();
    // The layout may have changed meanwhile and not be pushed again.
    this._applyServerMarks();
  }

  // The marks changed: save them (when the change is ours), redraw them in every
  // reader, and refresh the list.
  _marksChanged(local) {
    if (local) this._sendMarks();
    for (const r of this.readers) r.paintMarks();
    if (this.sidebar) this.sidebar.marks = this.marks.marks.slice();
    // A mark set here shows the sidebar for a moment, as a copy does: that is
    // where marks are kept.
    const ids = new Set(this.marks.marks.map((m) => m.id));
    const added = local && this._markIds ? [...ids].find((id) => !this._markIds.has(id)) : null;
    if (added) this.sidebar?.peek({ tag: 'marked', key: added });
    this._markIds = ids;
    // A mark forgotten takes its recents tab with it (_pruneDeletedItems).
    if (this.units?.length) this._refreshToolbar();
  }

  // Drop the marks of windows that are gone — only on the server-wide directory's
  // word, never on one session's window list (see _pruneDeletedRecents).
  // A parked capture of a window that is gone goes with it.
  _pruneMarks() {
    const parked = this.captures.filter((r) => !this.readers.includes(r));
    if (!this.marks?.marks.length && !parked.length) return;
    if (!this.units.some((u) => u.isConnected?.() && u.layout?.allWindows?.length)) return;
    const live = this._liveWindowIds();
    this.marks.keepWindows(live);
    const gone = parked.filter((r) => !live.has(r.windowId));
    if (!gone.length) return;
    for (const r of gone) {
      this._deleteCaptureBuffer(r.bufferName);
      this._dropCapture(r);
    }
    this._capturesChanged();
  }

  // ⌃⌥M: mark the current line of the focused view.
  markHere() {
    if (this.findReader) { this.findReader.markHere(); return; }
    const unit = this.focusedUnit;
    const id = unit?.layout?.activeWindowId;
    if (!unit || !id) return;
    const win = (unit.layout?.windows || []).find((w) => w.id === id);
    const title = win ? windowTitle(this.logicalSession(unit), win.index, win.name) : id;
    const token = ++this._readerToken;
    this._markByToken.set(token, { windowId: id, title });
    if (!unit.sendReaderRequest({ windowId: id, token, mark: true })) {
      this._markByToken.delete(token);
      this.showNotice('Not connected — the line could not be marked.');
    }
  }

  // The live pane's cursor line came back: mark it.
  _liveMarkRead({ windowId, title }, msg) {
    if (msg.error || !Array.isArray(msg.lines)) {
      this.showNotice(msg.error || 'The line could not be marked.');
      return;
    }
    this._markLive({ windowId, title, paneId: msg.info?.paneId || '', lines: msg.lines, prefix: true });
  }

  // Mark a line of a live window: a capture of the pane, taken now, holds the line,
  // and the mark is found in it — whatever the pane does next (a full-screen program
  // redrawing itself takes the line away). It is listed, closed, with the mark
  // under it. lines: the marked line last, its context above it.
  _markLive({ windowId, title, paneId = '', lines, prefix = false }) {
    const cap = this.openReader({ windowId, paneId, title }, { focus: false, shelf: true });
    const m = this.marks.add(newMark({
      windowId, paneId, title, lines, prefix, cap: cap?.capKey || '',
    }));
    if (cap) cap._heldMark = m.id;
    this.showNotice(`Marked: ${m.text.trim() || '(a blank line)'} — ${chord('G')} lists your marks.`);
    return m;
  }

  // Mark the line at buffer row `row` of a live view (the selection's first line, a
  // find's current match). True when it was marked.
  markUnitRow(unit, row) {
    const windowId = unit?.layout?.activeWindowId;
    const lines = windowId && unit.markLinesAt?.(row);
    if (!lines?.length) return false;
    const win = (unit.layout?.windows || []).find((w) => w.id === windowId);
    const title = win ? windowTitle(this.logicalSession(unit), win.index, win.name) : windowId;
    this._markLive({ windowId, title, lines });
    return true;
  }

  // The Captures panel's Capture: a copy of the focused window's buffer, listed
  // closed in the panel (the way a mark's capture is), without leaving it.
  captureHere() {
    const unit = this.focusedUnit;
    const id = unit?.layout?.activeWindowId;
    if (!unit || !id) { this.showNotice('No window to capture yet.'); return null; }
    const win = (unit.layout?.windows || []).find((w) => w.id === id);
    const title = win ? windowTitle(this.logicalSession(unit), win.index, win.name) : id;
    const cap = this.openReader({ windowId: id, title }, { focus: false, shelf: true });
    if (cap) this.showNotice(`Captured: ${title}`);
    return cap;
  }

  // ---- the bubble at a find's current match ------------------------------------
  //
  // One bubble with [Mark], anchored at the current match: it moves with next / prev
  // and goes when the find does. Live windows reveal a match by scrolling tmux's copy
  // mode, which draws a moment later, so the screen is looked at again a few times
  // for the row that shows the match.
  _syncFindBubble() {
    const f = this.find;
    const cur = f?.current;
    const want = this._findShown && cur && (isCoarsePointer() || this.hosted);
    const key = want ? `${this.findReader ? this.findReader.id : this.units.indexOf(this.focusedUnit)}|${f.query}|${cur.line}:${cur.col}` : '';
    if (key === this._fbKey) return;
    this._fbKey = key;
    clearTimeout(this._fbTimer);
    this._fbAt = '';
    if (!key) { findBubble.hide(); this._fbRevealed = ''; return; }
    this._placeFindBubble(key, 0);
  }

  // Half a row of the focused terminal (CSS px), for revealing a match's row.
  _findRowHalf() {
    const u = this.focusedUnit;
    const rows = u?.terminal?.rows || 0;
    const h = u?._xtermScreen?.()?.getBoundingClientRect?.().height || 0;
    return rows > 0 && h > 0 ? h / rows / 2 : 10;
  }

  _placeFindBubble(key, attempt) {
    if (key !== this._fbKey) return;
    const locate = () => {
      const cur = this.find?.current;
      const reader = this.findReader;
      return cur && (reader ? reader.findPoint(cur) : this.find.buffer && this.focusedUnit?.findPoint?.(this.find.buffer.lines, cur));
    };
    let p = locate();
    // Find keeps the terminal's size (find-keep.js): a new current match is first brought
    // out from under the host's keyboard and find bar, once (a drag afterwards is the person's).
    if (p && findKeep.on && this._fbRevealed !== key) {
      this._fbRevealed = key;
      const half = this._findRowHalf();
      if (findKeep.reveal(p.y - half, p.y + half)) p = locate() || p;
    } else if (p && findKeep.on) {
      const half = this._findRowHalf();
      findKeep.noteShown(p.y - half, p.y + half);
    }
    // The screen may still show the match where it was before tmux scrolled: look
    // again a few times, and move the bubble if the row moved.
    if (attempt < 8) this._fbTimer = setTimeout(() => this._placeFindBubble(key, attempt + 1), 200);
    if (!p) { findBubble.hide(); this._fbAt = ''; return; }
    const at = `${Math.round(p.x)},${Math.round(p.y)}`;
    if (at === this._fbAt && findBubble.open) return;
    this._fbAt = at;
    findBubble.show({
      x: p.x, y: p.y, sticky: true, label: 'Mark the line of the current match',
      items: [{ label: 'Mark', action: 'mark', onTap: () => {
        clearTimeout(this._fbTimer);
        const q = locate() || p;
        if (this.findReader) { this.findReader.markHere(); return 'Marked'; }
        return this.markUnitRow(this.focusedUnit, q.row) ? 'Marked' : '';
      } }],
    });
  }

  // The reader a mark is shown in: its capture, when it has one in this page;
  // else one of its pane on screen, else the newest parked capture of it, else
  // none (one is opened).
  _readerFor(m) {
    const own = m.cap && this.captures.find((r) => r.capKey === m.cap);
    if (own) return own;
    const fits = (r) => r.windowId === m.windowId && (!m.paneId || r.paneId === m.paneId);
    return this.readers.find(fits)
      || [...this.captures].reverse().find((r) => fits(r) && !this.readers.includes(r))
      || null;
  }

  // Show a mark: in a reader of its pane (focused, unless focus is false),
  // opening one when there is none.
  // The reader then shows the mark (shownMark): it is what the view holds, and its
  // visit is the mark's, not the capture's (_itemOf).
  jumpToMark(id, { focus = true, quiet = false } = {}) {
    const m = this.marks.get(id);
    if (!m) return;
    let reader = this._readerFor(m);
    if (reader) {
      reader.shownMark = id;
      this._showCapture(reader, { focus, quiet });
    } else {
      reader = this.openReader({ windowId: m.windowId, paneId: m.paneId, title: m.title }, { focus: false, markId: id });
      if (reader && focus) this.focus(reader, { quiet });
    }
    if (reader && !reader.revealMark(id)) this._markMissing(id);
  }

  // ---- previewing from the sidebar's marks -----------------------------------
  //
  // As the windows list previews a window: pointing at a row (or ↑ ↓ onto it)
  // shows it in the focused pane — where choosing it puts it — without taking the
  // focus, marked as a preview, and leaving puts the pane back. A capture is shown
  // there; a mark in a reader of its pane — a parked capture of it, failing that
  // one read for the purpose and deleted again. A reader another pane is showing
  // stays there, throbbing as a pane holding a hovered window does (and scrolled
  // to the mark); choosing it moves the focus there. The preview is drawn over the
  // pane, so the window under it keeps its size. Choosing the row (click, ⏎)
  // keeps what the preview shows, and ⏎ focuses it. Same dwell and grace as the
  // window preview (hover-preview.js), so sweeping across the list does not open
  // a reader for every row passed.

  // Point at a row: preview it once the pointer has rested on it.
  hoverMark(key, { now = false } = {}) {
    clearTimeout(this._markLeaveTimer);
    clearTimeout(this._markEnterTimer);
    if (this._markPreview?.id === key) return;
    if (now) { this.previewMark(key); return; }
    this._markEnterTimer = setTimeout(() => this.previewMark(key), MARK_ENTER_MS);
  }

  // Stop pointing at a row: end the preview after a grace, so moving to the
  // next row does not close the reader only to open it again.
  leaveMark() {
    clearTimeout(this._markEnterTimer);
    clearTimeout(this._markLeaveTimer);
    this._markLeaveTimer = setTimeout(() => this.endMarkPreview(), MARK_LEAVE_MS);
  }

  // Show a row's mark or capture without choosing it.
  previewMark(key) {
    const cap = this._captureByKey(key);
    const m = cap ? null : this.marks.get(key);
    if (!cap && !m) return;
    const fits = cap
      ? (r) => r === cap
      : (r) => r.windowId === m.windowId && (!m.paneId || r.paneId === m.paneId);
    // A preview in another reader is put back first; one in this one keeps the
    // place it will be put back to.
    const p = this._markPreview;
    if (p && !fits(p.reader)) this.endMarkPreview();
    if (!this._markPreview) {
      const pane = this._focusedPane();
      if (!pane) return;
      const reader = cap || this._readerFor(m);
      const top = reader?.terminal?.buffer.active.viewportY ?? null;
      if (reader && this.readers.includes(reader)) {
        // On screen already: in the focused pane it is simply scrolled; in another
        // pane it stays there, and that pane says so.
        this._markPreview = { id: key, reader, placed: false, prev: null, discard: false, top };
        if (this._paneOf(reader) !== pane) reader.region.classList.add('holds-hovered');
      } else {
        // What the pane showed: its reader, if it shows one.
        const prev = this._isReaderPane(pane) ? pane : pane.cover;
        let shown = reader;
        if (shown) this._showIn(pane, shown, { preview: true });
        else shown = this.openReader({ windowId: m.windowId, paneId: m.paneId, title: m.title }, { focus: false, pane, preview: true });
        if (!shown) return;
        shown.region.classList.add('previewing');
        this._markPreview = { id: key, reader: shown, placed: true, prev, discard: !reader, top: reader ? top : null };
      }
    }
    this._markPreview.id = key;
    this._paintMarkPreview();
    if (m && !this._markPreview.reader.revealMark(key)) this._markMissing(key);
  }

  // The sidebar's list and the recents strip show which row is being previewed.
  _paintMarkPreview() {
    const key = this._markPreview?.id || '';
    if (this.sidebar) this.sidebar.previewMarkId = key;
    if (this.toolbar) this.toolbar.previewItemId = !key ? '' : (this._captureByKey(key) ? key : markItem(key).id);
  }

  // Put back what a preview changed.
  endMarkPreview() {
    clearTimeout(this._markEnterTimer);
    clearTimeout(this._markLeaveTimer);
    const p = this._markPreview;
    this._markPreview = null;
    this._paintMarkPreview();
    if (!p) return;
    const r = p.reader;
    r.region.classList.remove('previewing', 'holds-hovered');
    if (!this.captures.includes(r)) return;
    r._pendingMark = null;
    r.terminal?.clearSelection();
    if (p.top != null) r.terminal?.scrollToLine(p.top);
    if (p.placed && this.readers.includes(r)) {
      const prev = p.prev && this.captures.includes(p.prev) ? p.prev : null;
      // A reader pane can't be left empty: with what it showed gone, it closes.
      if (this._isReaderPane(r) && !prev) this._closeReaderPane(r, { quiet: true });
      else this._showIn(this._paneOf(r), prev, { preview: true });
    }
    if (p.discard) {
      this._dropCapture(r);
      this._capturesChanged();
    }
  }

  // Choose a row: keep its mark or capture on screen, in the focused pane.
  // focus: give that reader the keyboard (⏎); a click leaves it with the list.
  // Either way it is a visit of the row's item (a capture, or a mark), with the
  // focus or without, as a window picked from the windows list is.
  chooseMark(key, { focus = true } = {}) {
    clearTimeout(this._markEnterTimer);
    clearTimeout(this._markLeaveTimer);
    const cap = this._captureByKey(key);
    const p = this._markPreview;
    if (p && p.id === key && p.placed && this.readers.includes(p.reader)) {
      this._markPreview = null;
      this._paintMarkPreview();
      p.reader.region.classList.remove('previewing');
      p.reader.shownMark = cap ? null : key;
      if (focus) this.focus(p.reader);
      else { this._focusShown(this._paneOf(p.reader), p.prev); this.noteItemAccess(this._itemOf(p.reader)); }
      return;
    }
    this.endMarkPreview();
    if (cap) {
      cap.shownMark = null;
      this._showCapture(cap, { focus });
      if (!focus) this.noteItemAccess(this._itemOf(cap));
    } else {
      this.jumpToMark(key, { focus });
      const m = this.marks.get(key);
      if (!focus && m) this.noteItemAccess(markItem(m.id, { windowId: m.windowId, title: m.title, text: m.text }));
    }
  }

  // ---- previewing a copy buffer ---------------------------------------------
  //
  // Pointing at a row of the sidebar's clipboard shows the whole buffer over the
  // focused pane, framed as a preview — the same dwell and grace as the rows
  // above. Leaving the row ends it; the preview itself takes no pointer, so the
  // pane under it is as it was the moment it goes. Clicking the row puts that
  // buffer on the clipboard and the preview goes. The pane under it is not
  // touched: the buffer is drawn over it, not into it.

  hoverBuffer(id, { now = false } = {}) {
    clearTimeout(this._bufLeaveTimer);
    clearTimeout(this._bufEnterTimer);
    if (this._bufPreview?.id === id) return;
    const show = () => this._showBuffer(id);
    if (this._bufPreview || now) show();   // already up: move straight on
    else this._bufEnterTimer = setTimeout(show, MARK_ENTER_MS);
  }

  leaveBuffer() {
    clearTimeout(this._bufEnterTimer);
    clearTimeout(this._bufLeaveTimer);
    this._bufLeaveTimer = setTimeout(() => this.endBufferPreview(), MARK_LEAVE_MS);
  }

  endBufferPreview() {
    clearTimeout(this._bufEnterTimer);
    clearTimeout(this._bufLeaveTimer);
    this._bufPreview?.el.remove();
    this._bufPreview = null;
  }

  _showBuffer(id) {
    const entry = copyBuffers.entries.find((e) => e.id === id);
    const pane = this._focusedPane();
    if (!entry || !entry.text || !pane) { this.endBufferPreview(); return; }
    let p = this._bufPreview;
    if (!p) {
      const el = document.createElement('div');
      el.className = 'buffer-preview';
      const pre = document.createElement('pre');
      const label = document.createElement('span');
      label.className = 'bp-label';
      el.append(pre, label);
      p = this._bufPreview = { id, el, pre, label };
    }
    // In the words of the input that showed it (as the window preview's label).
    p.label.textContent = pointerOrigin.last === 'touch'
      ? 'copy buffer — lift to dismiss, slide to preview another; tap a row to copy it'
      : 'copy buffer — click its row to put it on the clipboard, move away to dismiss';
    p.id = id;
    // Over whatever the pane shows (a reader too), below its strip.
    const region = pane.region;
    if (p.el.parentElement !== region) region.appendChild(p.el);
    const head = (pane.cover || pane).head;
    p.el.style.top = `${head?.offsetHeight || 0}px`;
    this._dockBufferCard(p.el);
    p.pre.style.fontFamily = fontStack(loadFontFamily());
    p.pre.style.fontSize = `${loadFontSize() ?? FONT_SIZE_DEFAULT}px`;
    p.pre.textContent = entry.text;
    p.pre.scrollTop = 0;
  }

  // Under a finger, with the sidebar laid over most of the pane (a phone), the whole-pane
  // card would sit on the list it is previewing. It then takes only the half of the screen
  // the finger is NOT in (clip-card-place.js): a fixed card above the sidebar, the rows
  // beside the finger staying visible. Otherwise the pane has room beside the list, and
  // the card keeps the pane (unchanged, as for a mouse).
  _dockBufferCard(el) {
    const sb = this.sidebar;
    const row = sb?.shadowRoot?.querySelector('.buf.armed');
    const sr = sb?.getBoundingClientRect?.();
    const pr = el.parentElement?.getBoundingClientRect?.();
    const vw = globalThis.innerWidth || 0, vh = globalThis.innerHeight || 0;
    const place = row && sr && pr ? clipCardPlace({
      sidebar: { left: sr.left, right: sr.right }, pane: { left: pr.left, right: pr.right },
      row: row.getBoundingClientRect(), vw, vh,
    }) : null;
    const st = el.style;
    if (!place) { st.position = st.left = st.right = st.bottom = st.height = st.zIndex = ''; return; }
    st.position = 'fixed';
    st.left = '8px'; st.right = '8px'; st.zIndex = '100';
    st.height = `${place.height}px`;
    if (place.at === 'top') { st.top = '8px'; st.bottom = 'auto'; } else { st.top = 'auto'; st.bottom = '8px'; }
  }

  // ---- one preview, one pick, for every kind of item ---------------------------
  //
  // Every surface that lists view items (view-item.js) — the recents strip, the ⌃⌥L
  // switcher, the Exposé, the sidebar — points at and picks them through these,
  // never through a kind's own machinery. Each kind still previews its own way (a
  // window: HoverPreview blits its capture into the focused view; a capture or a
  // mark: a reader shown over it, previewMark; a copy buffer: its text drawn over it,
  // _showBuffer), with the same dwell and grace, and a pick is a visit either way.
  // Pointing at an item of another kind ends the preview of the last one at once,
  // so two previews are never up together.

  // What each kind does, in one place: the only per-kind code the surfaces reach. A
  // new kind is a row in VIEW_KINDS (view-item.js) and an entry here; every switcher,
  // the strip, the walk and the Exposé then handle it, and none of them can drift.
  //
  //   preview(item, {source, unit})  point at it      leave()  stop pointing (grace)
  //   end()                          end the preview, now
  //   previewing(item)               is it the one being previewed?
  //   pick(item, {focus, unit})      show it, and count a visit
  //   showQuiet(item, unit)          show it without counting one (the ⌃⌥L walk)
  //   live(item)                     does what it names still exist?
  _kindOps(item) {
    if (!this._ops) {
      const reader = {
        leave: () => this.leaveMark(),
        end: () => this.endMarkPreview(),
      };
      this._ops = {
        [KIND.WINDOW]: {
          preview: (it, { source, unit, immediate }) => this.hover.enter(it.id, it.session || '', unit, source, { immediate }),
          leave: () => this.hover.leave(),
          end: () => this.hover.cancel(),
          previewing: (it) => this.hover.windowId === it.id,
          pick: (it, { unit }) => this.hover.commit(it.id, it.session || '', unit),
          showQuiet: (it, unit) => {
            unit?._suppressAccessIds?.add(it.id);
            this.goToWindowIn(unit, it.id, it.session);
          },
          live: () => true,   // the window directory's to say (_pruneDeletedRecents)
        },
        [KIND.CAPTURE]: {
          ...reader,
          preview: (it, { immediate }) => this.hoverMark(it.id, { now: immediate }),
          previewing: (it) => this._markPreview?.id === it.id,
          pick: (it, { focus }) => this.chooseMark(it.id, { focus }),
          showQuiet: (it) => {
            const r = this._captureByKey(it.id);
            if (r) { r.shownMark = null; this._showCapture(r, { quiet: true }); }
          },
          live: (it) => !!this._captureByKey(it.id),
        },
        [KIND.MARK]: {
          ...reader,
          preview: (it, { immediate }) => this.hoverMark(markIdOf(it), { now: immediate }),
          previewing: (it) => !!markIdOf(it) && this._markPreview?.id === markIdOf(it),
          pick: (it, { focus }) => this.chooseMark(markIdOf(it), { focus }),
          showQuiet: (it) => this.jumpToMark(markIdOf(it), { quiet: true }),
          // Kept until the first layout has brought tmux's marks (_syncMarks): other
          // loads redraw the strip sooner (item 304).
          live: (it) => !this._marksReady || !!this.marks?.get(markIdOf(it)),
        },
        [KIND.CLIP]: {
          preview: (it, { immediate }) => this.hoverBuffer(clipIdOf(it), { now: immediate }),
          leave: () => this.leaveBuffer(),
          end: () => this.endBufferPreview(),
          previewing: (it) => !!this._bufPreview && `${this._bufPreview.id}` === clipIdOf(it),
          pick: (it) => { this.endBufferPreview(); this.sidebar?.selectBuffer(clipIdOf(it)); },
          showQuiet: () => {},   // preview only: never a stop on the walk
          live: (it) => copyBuffers.entries.some((e) => `${e.id}` === clipIdOf(it)),
        },
        // A service (item 106): no hover preview; a pick shows it (service-frames.js).
        // Until the launcher has answered, an entry is kept (not this page's to forget).
        [KIND.INSTANCE]: {
          preview: () => {},
          leave: () => {},
          end: () => {},
          previewing: () => false,
          pick: (it) => this.services.open(it),
          showQuiet: (it) => this.services.open(it, { quiet: true }),
          live: (it) => !this.services.launcher || !commonStore.loadedOnce || this.services.live(it),
        },
        // A stored 'service:<name>' entry (before instances): kept until it is migrated to an
        // instance (service-frames.js _migrateLegacy), or its service is not configured.
        [KIND.SERVICE]: {
          preview: () => {},
          leave: () => {},
          end: () => {},
          previewing: () => false,
          pick: (it) => this.services.open(it),
          showQuiet: () => {},
          live: (it) => !this.services.launcher || !!this.services.model.byName(legacyServiceNameOf(it)),
        },
      };
    }
    return this._ops[kindOf(item)] || null;
  }

  // `immediate`: no dwell before it shows (a recents tab tapped to preview it).
  previewItem(item, { source = '', unit = null, immediate = false } = {}) {
    const ops = item?.id && this._kindOps(item);
    if (!ops) return;
    const was = this._itemPreview;
    if (was && kindOf(was) !== kindOf(item)) this.endItemPreview();
    this._itemPreview = item;
    ops.preview(item, { source, unit, immediate });
  }

  // Stop pointing: the preview goes after its kind's grace.
  leaveItem() {
    const p = this._itemPreview;
    if (p) this._kindOps(p)?.leave();
  }

  // End whatever item preview is up, now.
  endItemPreview() {
    const p = this._itemPreview;
    this._itemPreview = null;
    if (p) this._kindOps(p)?.end();
  }

  // Is `item` the one being previewed?
  previewingItem(item) {
    return !!this._kindOps(item)?.previewing(item);
  }

  // Pick an item: show it in the focused view (or `unit`, for a window dropped on
  // one) and count it as a visit. A preview of it up already is what is kept.
  pickItem(item, { focus = true, unit = null, source = PICK_SOURCE.POINTER } = {}) {
    const ops = item?.id && this._kindOps(item);
    if (!ops) return;
    if (this._itemPreview && kindOf(this._itemPreview) !== kindOf(item)) this.endItemPreview();
    this._itemPreview = null;
    ops.pick(item, { focus, unit });
    if (focus) this.focusAfterPick(item, { source });
  }

  // THE place a pick puts the keys (item 296, pick-focus.js): on what the pick shows. Returns
  // true when it moved them (false: the caller's own surface keeps them, as under a host).
  focusAfterPick(item = null, { source = PICK_SOURCE.POINTER } = {}) {
    if (pickFocus({ source, hosted: hostInput.on }) !== 'move') return false;
    const k = item ? kindOf(item) : KIND.WINDOW;
    try {
      if (pickTarget(k) === 'frame') return !!this.services?.focusFrame?.(item);
      if (k === KIND.CAPTURE || k === KIND.MARK) return true;   // chooseMark's own focus
      const u = this.focusedUnit;
      if (!u?.terminal) return false;
      u.terminal.focus();
      return true;
    } catch (e) { return false; }
  }

  // Show an item in `unit`'s view (the focused one for a reader or a mark) without
  // counting a visit — the last-viewed walk's hops, whose landing is recorded once,
  // on release (_endMruCycle).
  _showItemQuiet(item, unit = this.focusedUnit) {
    this._kindOps(item)?.showQuiet(item, unit);
  }

  // A mark asked for is not in its pane's buffer (any more): say so, and forget it.
  _markMissing(id) {
    const m = this.marks.get(id);
    if (!m) return;
    // A mark of a capture goes with the capture, not with what a read finds.
    if (m.cap && this.captures.some((r) => r.capKey === m.cap)) {
      this.showNotice(`That mark's line is not in its capture any more (re-read since?): ${m.text.trim() || '(a blank line)'}`);
      return;
    }
    this.marks.remove(id);
    this.showNotice(`That mark has left the buffer: ${m.text.trim() || '(a blank line)'}`);
  }

  removeMark(id) {
    if (this._markPreview?.id === id) this.endMarkPreview();
    this.marks.remove(id);
  }

  clearMarks() {
    this.endMarkPreview();
    this.marks.clear();
  }

  // The tree without its reader panes: the shape a saved split describes.
  _unitTree() {
    let t = this.tree;
    for (const r of this.readers) if (!r.host) t = t && removeLeaf(t, r.region);
    return t;
  }

  // Move a view one step left / right / up / down, keeping every view's size: the
  // view — or, when its own split runs the other way, the group it sits in — swaps
  // with its neighbour at the first split along that axis (split-tree.js moveBranch).
  // Windows and focus stay with their views.
  moveRegion(unit, dir) {
    const u = this._paneOf(unit || this.focusedView);
    if (!u) return;
    const next = moveBranch(this.tree, u.region, dir);
    if (!next) return;
    this.tree = next;
    this._renderLayout();
    this.focus(u);
    this._refitSoon();
    this._touchSplit();
    this._persistSplitState();
    this._persistSizes();
  }

  // Which directions a view could move in — what its header offers.
  _movesFor(unit) {
    const out = {};
    const pane = this._paneOf(unit);
    for (const d of ['left', 'right', 'up', 'down']) out[d] = !!(pane && moveBranch(this.tree, pane.region, d));
    return out;
  }

  // Focus a view of either kind. A pane showing a reader is focused on the
  // reader: it takes the keyboard and the focus frame, and the find bar searches
  // it, while the pane's live view is the one the toolbar and sidebar act on
  // (focusedUnit) — so a window picked now replaces the reader.
  //
  // quiet: move the focus without recording an access — the MRU walk's mid-walk
  // hops, whose landing is committed once on release (_endMruCycle).
  // tap: the focus is a click in the region (focusByTap), which commits a preview there.
  focus(unit, { quiet = false, tap = false } = {}) {
    if (!unit) return;
    // Tapping into a terminal the feed has been through commits what it shows: the
    // outlined tab goes solid and the visit is recorded below like any focus.
    // A quiet focus (a walk's hop) records nothing of its own, so the window is recorded
    // as it is left (_commitFeedWindow).
    if (this.feedPreview && (this.feedPreview.unit === unit || this.feedPreview.unit === unit.cover)) {
      if (quiet) this._commitFeedWindow(this.feedPreview.unit);
      unit._feedShown = null;
      this.feedPreview = null;
    }
    // Focusing a region is a deliberate act, so it settles any transient preview:
    // clicking INTO the region that is showing one is "yes, this window" (commit);
    // clicking anywhere else abandons the browse (restore). Same rule the sidebar's
    // keyboard browse always had — click-away accepted what you were looking at.
    // (A window previewed in a reader pane is drawn by a host of the reader's own.)
    // Only a CLICK commits (`tap`, focusByTap): the region focused any other way — the
    // terminal taking the keyboard back as a capture view closes, a view closed beside
    // it, a walk's hop — leaves the preview as it is. A preview the pointer happened to
    // be resting on was committed that way, a switch nobody made, which then sat
    // between the two views the Last used toggle flips (item 188).
    if (this.hover.windowId) {
      const held = this.hover.activeUnit;
      if (held && (held === unit || held.previewOf === unit)) {
        if (focusCommitsPreview({ here: true, tap })) {
          this.hover.commit();
          if (!this._allViews().includes(unit)) return;   // the reader pane got a live view
        }
      } else this.hover.cancel();
    }
    if (unit.cover) unit = unit.cover;
    const was = this.focusedView;
    if (was && was !== unit) this._lastFocused = was;
    this.focusedView = unit;
    this._paintFocus();
    // The find bar searches the focused view; re-aim it when a reader is involved.
    const reaim = was !== unit && (this.readers.includes(was) || this.readers.includes(unit));
    if (this.readers.includes(unit)) {
      const pane = unit.host;
      if (pane && pane !== this.focusedUnit) {
        // The pane is the navigation target; its hidden window is no visit.
        this.focusedUnit = pane;
        this._syncProber();
        window.tmuxtogo = pane;
        this.sidebar.unit = pane;
        this._pushLayout(pane);
        this._refreshToolbar();
        this._saveFocusedIndex(pane);
      }
      if (reaim) this._findFollowsFocus();
      unit.focus();
      // A reader is visited as a window is: what it shows (its capture, or the mark
      // it was shown for) is remembered on the same surfaces.
      const item = this._itemOf(unit);
      if (!quiet && focusIsVisit({ shown: item?.id, seen: unit._seenItem })) this.noteItemAccess(item);
      else this._refreshToolbar();
      return;
    }
    this.focusedUnit = unit;
    this._syncProber();
    if (reaim) this._findFollowsFocus();
    // Compat shim: mobile-controls + any global shortcut target the focused unit.
    window.tmuxtogo = unit;
    // Re-point the single shared sidebar at the focused region and paint its state.
    this.sidebar.unit = unit;
    this._pushLayout(unit);
    // Focusing a region "accesses" the window it's showing (MRU toolbar) — this is
    // the commit point for a previewed session/window, so clear any pending
    // preview-suppression so it can't swallow this or a later real access.
    unit._suppressAccessNext = false;
    const win = unit.layout?.activeWindowId;
    // Only what the view shows that is not yet a visit of it (a window the sidebar's
    // browse or a swipe left there) is recorded; moving the focus to a view whose
    // window already is — the other half of a split, the other terminal — is no switch
    // and records nothing (item 188, user 2026-11-26).
    if (win && !quiet && focusIsVisit({ shown: win, seen: unit._seenItem })) { unit._accessSeenId = win; this.noteAccess(win, this._metaFor(unit, win)); }
    else this._refreshToolbar();
    unit.terminal?.focus();
    // Which region is focused is per-client viewport state → ClientStore (a reload
    // restores your own focus without leaking to other browsers). Gated on
    // _splitRestored like _persistSplitState: the constructor's addUnit() focuses
    // the primary before _restoreSplitState has read the saved index, and that
    // write would clobber it with 0 (ClientStore writes synchronously).
    this._saveFocusedIndex(unit);
  }

  _saveFocusedIndex(unit) {
    if (this._splitRestored && !this._restoringSplit) {
      clientStore.patch({ focusedIndex: this.units.indexOf(unit) });
    }
  }

  // The find bar follows the focus between a reader and a live view — and is
  // always up while a reader is focused.
  _findFollowsFocus() {
    this._refreshPanes();
    this.toolbar?.requestUpdate();
  }

  // The focus frame (and the header's lit label) on the focused view, of either kind.
  _paintFocus() {
    const f = this.focusedView;
    for (const v of this._allViews()) {
      v.region.classList.toggle('focused', v === f);
      if (v.head) v.head.focused = v === f;
      // The pill shows only over the focused live terminal (item 183).
      v._capture?.render();
    }
    // The Captures panel's Capture takes the focused window: none while a capture is focused.
    if (this.sidebar) this.sidebar.focusedCapture = f && this.readers.includes(f) ? `cap:${f.id}` : '';
    if (this._pointed) this._paintPointed();
    this._paintKeys();
  }

  // Forward a unit's layout to the shared sidebar ONLY when it is the focused
  // region (so the one sidebar always reflects the focused window), and drive the
  // most-recently-used-window auto-pick for a freshly added region.
  _onUnitLayout(unit) {
    // Shared visual state rides every layout push (layout.state === @ttg_state). Feed
    // it from the primary unit only — the blob is identical across units, so one
    // authority avoids redundant applies. StateStore ignores echoes of our own write.
    // The serverStart half is the tmux SERVER's identity: it keys the browser's
    // offline cache, so a socket swap (or a killed-and-restarted server, whose rev
    // sequence restarts at 1) can't have a stale cached rev suppress the new
    // server's real blob. Absent from older servers => the legacy single key.
    // layout.stateFrom is set while this profile's own option is unset (the blob is the seed
    // profile's or @ttg_state): the store claims it by writing it to the own option once.
    const seq = unit.layout ? !!unit.layout.stateSeq : undefined;
    if (unit.primary) stateStore.load(unit.layout && unit.layout.state, unit.layout && unit.layout.serverStart, { from: unit.layout && unit.layout.stateFrom, seq });
    // …and what other views show, at once: the landings below (a view's first window,
    // a restore) must not wait for the deferred re-read the store's subscriber queues.
    if (unit.primary) commonStore.load(unit.layout && unit.layout.common, unit.layout && unit.layout.serverStart, { seq });
    if (unit.primary) this._refreshViews();
    // tmux moved this pane onto a window another view shows: trade after the fact.
    this._swapOnTmuxSwitch(unit);
    // The other terminal keeps the window it shows (other-terminal.js).
    this._noteOtherWindow(unit);
    // A view coming back checks the other views once its copy of them is current
    // (_beginViewReturn); a region's own reconnect, on its first layout.
    if (unit.primary && this._viewReturn.layout()) this._runViewReturn();
    else if (unit._returnCheck && !this._viewReturn.holding && unit.layout) { unit._returnCheck = false; this._runViewReturn(); }
    // The shared clips: tmux's paste-buffer list rides the same push, and the
    // primary view's connection carries the clip traffic (copy-buffer-store.js).
    if (unit.primary) copyBuffers.syncList(unit.layout && unit.layout.buffers, unit, unit.layout && unit.layout.ring);
    // …and the same list holds the captures (kept in tmux), the same push the marks.
    if (unit.primary) { this._syncMarks(unit); this._syncCaptures(unit); }

    // The same push carries the server-wide window DIRECTORY, which is the only
    // thing that can tell the recency store that a window it still ranks no longer
    // exists. Fed from the primary alone (the directory is identical on every unit).
    if (unit.primary && unit.layout?.allWindows?.length) {
      this.captureCache.noteLiveWindows(new Set(unit.layout.allWindows.map((w) => w.id)));
    }

    // The window this view was showing closed under it: put the next one in its place
    // ourselves rather than keep whatever tmux fell back to. Before anything below
    // reads the layout, so the fallback is never counted as a visit.
    this._replaceClosedWindow(unit);

    if (unit === this.focusedUnit) this._pushLayout(unit);
    else this._pushElsewhere();   // another view moved -> refresh what's on screen elsewhere
    if (unit.layout) noteApp(this._seenApps || (this._seenApps = new Map()), unit.layout);
    if (unit === this.focusedUnit) {
      this.applications?.refresh();   // Settings > Applications
      this._capturesProseCheck();     // …and the captures' Always monospace (item 306)
    }
    if (this._pointed === unit) this._paintPointed();
    this._paintHead(unit);

    if (unit._autoPickPending && unit.layout) this._autoPick(unit);
    // An independent view's first window (no saved layout): a restore target adopted
    // from the server's copy outranks it, and lands through _applyRestoreTarget below.
    if (unit._viewLandPending && unit.layout) {
      if (unit._restoreWindowId) unit._viewLandPending = false;
      else this._landView(unit);
    }
    // A view in its empty state that now shows a window of its own (a new window).
    if (this._viewEmpty && unit === this.units[0] && unit.layout?.activeWindowId
      && !this._otherViews.has(unit.layout.activeWindowId)) this._setViewEmpty(false);
    if (unit._splitStart && unit.layout) this._landSplit(unit);
    // A pane that got its live view for a picked window (_liveIn): go there now.
    // The window it attached on was passed through, not visited.
    if (unit._pickOnLayout && unit.layout) {
      const { id, session } = unit._pickOnLayout;
      unit._pickOnLayout = null;
      if (unit.layout.activeWindowId !== id) unit._accessSeenId = unit.layout.activeWindowId;
      this._placeWindowIn(unit, id, session, 'pick');
    }

    this._applyRestoreTarget(unit);

    // An in-flight goToWindow target that the layout now confirms is no longer
    // "pending" — clear it even when it wasn't a change (e.g. re-selecting the
    // window the pane was already on), so it can't linger as a phantom claim.
    const newId = unit.layout?.activeWindowId;
    if (unit._targetWindowId && unit._targetWindowId === newId) unit._targetWindowId = null;
    // The session half of the same claim (read by _viewOf while a hop is in flight)
    // clears only once the pane really is on that session — a cross-session hop's
    // intermediate layout reports the target window with the OLD session still named,
    // and dropping the claim there would persist a (session, window) pair that never
    // existed. A hop that never lands keeps the claim, exactly as the window half
    // above already does.
    if (unit._targetSession && unit._targetSession === this.logicalSession(unit)) {
      unit._targetSession = null;
    }

    // MRU access: a region now shows a window it wasn't = an access — UNLESS the
    // switch came from sidebar browsing (marked in _suppressAccessIds for arrow-key
    // WINDOW nav, or _suppressAccessNext for ←/→ SESSION nav where the landing
    // window id isn't known ahead of time). Browsing only PREVIEWS in the pane; the
    // window is committed to recents when the pane actually takes focus (see focus()).
    // Expose browsing doesn't switch a region, so it never lands here.
    if (newId && newId !== unit._accessSeenId) {
      unit._accessSeenId = newId;
      unit._targetWindowId = null;   // an in-flight goToWindow switch has landed
      const landSession = this.logicalSession(unit);
      let suppressed = unit._suppressAccessIds.delete(newId) || unit._suppressAccessNext;
      unit._suppressAccessNext = false;
      // Cross-session-hop guard: while a view hops to (window, session), only that
      // window in that session is a visit. On the way the view passes through
      // other screens — the hopped window still in the OLD session (cycling recents
      // onto a linked window would resurrect the very tab you removed), and the NEW
      // session's current window, shown for a moment before the window is
      // selected in it (which used to land in the recents strip as a window you
      // never went to). The landing records normally and ends the guard; a hop
      // that never lands stops guarding after HOP_GUARD_MS (window-pick.js hopStep).
      const step = hopStep(unit._navSuppress, { id: newId, session: landSession, ttl: HOP_GUARD_MS });
      if (!step.count) suppressed = true;
      if (!step.keep) unit._navSuppress = null;
      // A reconnect's way back to the window this view showed before the drop is no
      // visit (TerminalUnit._rememberOrRestore): the view never left it.
      if (returnIsVisit({ returnTo: unit._returnTo, id: newId }) === false) suppressed = true;
      // A pane showing a reader is not showing its window: no visit either.
      if (!suppressed && !unit.cover) this.noteAccess(newId, this._metaFor(unit, newId));
      // Any region landing on a new window changes the saved layout — including the
      // primary, whose view is now restored too (primaryWindowId + primarySession).
      this._persistSplitState();
    }

    // The reconnect's return ends with the first layout that is not its parked one.
    if (unit._returnTo && !unit._parkedWindowId) unit._returnTo = null;

    // A pane can change SESSION without changing window: a window LINKED into two
    // sessions, viewed through the other one. The saved view is a pair, so that hop
    // needs its own trigger — the window-change branch above never fires for it, and
    // the blob would keep naming the session we left.
    const nowSession = this.logicalSession(unit);
    if (unit._seenSession !== nowSession) {
      unit._seenSession = nowSession;
      this._persistSplitState();
    }
    // A fresh directory may be the one that says a dead view's window is gone.
    this._reviveClosedViews();
    this._refreshToolbar();
    this._refreshLanding();
  }

  // ---- a view whose window closed ----------------------------------------------
  //
  // Closing a tmux window must never close the VIEW showing it — only ✕ does that.
  // The view takes the most recently used window no other view shows instead
  // (_pickWindowFor). Two ways a window can close under a view:
  //
  //   • its session survives. tmux has already moved the view somewhere — its own
  //     choice, which knows nothing of the strip and may well be a window another
  //     view is showing, two views mirroring one window. _replaceClosedWindow
  //     overrides it.
  //   • it was the LAST window of its session. The session dies with it and takes the
  //     view's tmux client along; the view is left holding a dead socket.
  //     _reviveClosedViews re-attaches it at once and lands it on the replacement.

  // Window ids that exist anywhere on the server right now, from every live view's
  // directory (any one would do; a closed view's would be stale).
  _liveWindowIds() {
    const live = new Set();
    for (const u of this.units) {
      if (!u.isConnected?.() || !u.layout) continue;
      for (const w of (u.layout.allWindows || [])) live.add(w.id);
      for (const w of (u.layout.windows || [])) live.add(w.id);
    }
    return live;
  }

  // THE window a view comes to show when it loses what it showed, or has nothing to
  // show yet: the first window of the ⌃⌥L walk — most recently used first, never-
  // visited after — that no other view shows or previews (mru-order.js
  // pickSplitWindow). Every such path asks this, and only this: a window closing under
  // a view (_replaceClosedWindow, _reviveClosedViews), its tab's × (removeRecent), a
  // pane auto-picking (_autoPick — a reader closed over a taken window, a vacated
  // region, a restore with nothing saved, a reader pane given a live view) and a new
  // split (splitAdd). `gone`: the window being left, never the answer. Null when every
  // live window is on screen.
  _pickWindowFor(unit, gone = null) {
    const live = this._liveWindowIds();
    const busy = new Set([...this.occupiedWindowIds(unit), ...this.previewedWindowIds()]);
    if (gone?.id) busy.add(gone.id);
    // The captures and the strip may still name windows that have died.
    const alive = (list) => (list || []).filter((e) => !live.size || live.has(e.id || e.windowId));
    const pick = pickSplitWindow({
      placements: alive(this._placements),
      captures: alive(this.captureCache.all('recent')),
      recents: alive(this._recentWindows()),
      accessed: this.captureCache.accessed,
      occupied: busy,
    });
    return pick ? { id: pick.id, session: pick.session || '' } : null;
  }

  // Case one: the view is still attached and tmux moved it off a window that has left
  // its session's list. Only a move within the SAME session counts — a hop to another
  // session leaves its old window list behind legitimately — and never one this app
  // asked for.
  _replaceClosedWindow(unit) {
    const lay = unit.layout;
    const cur = lay?.activeWindowId || null;
    const session = this.logicalSession(unit);
    const prev = unit._lastView;
    if (cur) unit._lastView = { id: cur, session };
    if (!prev?.id || !cur || cur === prev.id) return;
    // A different session is a hop that leaves its old window list behind legitimately,
    // unless the window itself is gone from the whole server: the last window of its session
    // died with it and the page's recovery re-attached the view before any other directory
    // could say so (it parked on the base's current window).
    const all = lay.allWindows || [];
    const vanished = all.length > 0 && !all.some((w) => w.id === prev.id);
    if (prev.session !== session && !vanished) return;
    if (unit._targetWindowId && unit._targetWindowId === cur) return;
    if ((lay.windows || []).some((w) => w.id === prev.id)) return;
    // A shared session whose window went by itself (or by another device) stays on tmux's
    // own choice: every device attached would otherwise pick one, over each other.
    const why = this._closeWhy(prev.id);
    if (!mayMove({ move: 'select', why, shared: !!unit.sharedSession })) return;
    const next = this._pickWindowFor(unit, prev);
    // Where tmux parked the view is not somewhere the user went.
    unit._accessSeenId = cur;
    if (next && next.id !== cur) this._placeWindowIn(unit, next.id, next.session, why);
  }

  // Case two: the view's socket closed because its session died with the window. Once
  // a live view's directory confirms the window is gone, re-attach straight away (no
  // waiting out the reconnect timer — the server is fine, only the session went) and
  // land on the replacement, through the same restore target a reload uses. Nothing
  // to take over: the view auto-picks, as a new split does.
  _reviveClosedViews() {
    let live = null;
    for (const u of this.units) {
      if (u.destroyed || u.isConnected() || !u._wasClosed) continue;
      const gone = u._lastView;
      if (!gone?.id || u._revivedFrom === gone.id) continue;
      live = live || this._liveWindowIds();
      if (!live.size || live.has(gone.id)) continue;
      u._revivedFrom = gone.id;
      const next = this._pickWindowFor(u, gone);
      // The reconnect's own restore would chase the dead window; aim it nowhere and
      // let the restore target below do the landing.
      u.desiredWindowId = null;
      u.desiredSession = null;
      u.desiredWindowIndex = null;
      u._lastView = null;
      if (next) {
        u._restoreWindowId = next.id;
        u._restoreSession = next.session;
        u._restoreWhy = this._closeWhy(gone.id);
      } else {
        u._autoPickPending = true;
        u._autoPickWhy = this._closeWhy(gone.id);
      }
      u.reconnectNow();
    }
  }

  // Restore-target: a region wants to land on the VIEW — (session, window) — it showed
  // last time, either an extra region recreated by _restoreSplitState() or the primary
  // restored from primaryWindowId/primarySession. Runs once per region, on the first
  // layout after boot. WHICH view (and why the session half is not optional) is
  // resolveRestoreView's job — see restore-view.js; this is the part that has to touch
  // the live pane.
  //
  // When the resolved view is in another session we HOP first, exactly as goToWindowIn
  // does for a live switch: that is what brings a window outside this pane's own
  // session list within reach of select-window.
  //
  // For the PRIMARY a select-window acts on the base session, whose attach is SHARED
  // with the ssh console, so the console follows. The already-there check below means
  // that only happens when the view actually differs — a reload that lands where tmux
  // already is stays silent.
  _applyRestoreTarget(unit) {
    if (!unit.layout) return;
    if (!unit._restoreWindowId) {
      // The PRIMARY can reach its first layout with no saved view at all (a blob from
      // before primaryWindowId was persisted, a cold localStorage cache, a first-ever
      // visit). That layout shows wherever the attach parked it — the base session's
      // current window — and it is an attach, not a visit: mark it seen so the
      // access-note in _onUnitLayout doesn't put it in the recents strip. Every other
      // unit arrives with a restore target or _autoPickPending, which own their own
      // suppression; _accessSeenId is only ever null before the first layout, so this
      // cannot swallow a later real switch.
      if (unit.primary && unit._accessSeenId == null && !bootIsVisit({ hosted: this.hosted })) {
        unit._accessSeenId = unit.layout.activeWindowId;
      }
      return;
    }
    const saved = { windowId: unit._restoreWindowId, session: unit._restoreSession };
    const why = unit._restoreWhy || 'restore';
    unit._restoreWindowId = null;
    unit._restoreSession = null;
    unit._restoreWhy = null;

    const cur = this.logicalSession(unit);
    const view = resolveRestoreView({
      saved,
      session: cur,
      windows: (unit.layout.windows || []).map((w) => w.id),
      placements: this._windowPlacements(unit),
      occupied: this.occupiedWindowIds(unit),
      recents: this._recentWindows(),
      recency: (id) => this.captureCache.accessed.get(id) ?? 0,
    });

    // The boot window is a visit only if the USER picks it later; whether to mark it
    // seen — including on the stay-put outcomes, which used to leak it into the
    // recents strip on every reload — is planRestoreLanding's job (restore-view.js),
    // where the rules are pinned by tests. The linked-window exception (same id,
    // other session: marking would swallow the landing's real access) lives there
    // too; its intermediate layout is covered by _navSuppress below instead.
    const bootId = unit.layout.activeWindowId;
    // On a shared session a restore selects nothing (window-move.js): with nowhere else to
    // switch to, it stays where tmux is, as with nothing saved.
    const follow = !mayMove({ move: 'select', why, shared: !!unit.sharedSession });
    const hop = !!view && !!view.session && view.session !== cur;
    const plan = planRestoreLanding({ view: follow && !hop ? null : view, bootId, session: cur, bootVisit: bootIsVisit({ hosted: this.hosted }) });
    if (plan.markSeen) unit._accessSeenId = plan.markSeen;
    // An independent view's primary staying put must not stay on a window another view
    // shows (its saved one was taken meanwhile): it lands as a new view would.
    if (!plan.nav && this.viewId && unit === this.units[0]) { this._landView(unit); return; }
    if (!plan.nav) return;   // nothing restorable, or already there
    if (follow) { this._followIntoSession(unit, plan.nav.session, why); return; }
    unit._targetWindowId = plan.nav.id;
    unit._targetSession = plan.nav.session;
    if (plan.nav.hop) {
      // Same transient guard the live switcher uses (see _onUnitLayout's _navSuppress).
      unit._navSuppress = hopGuard(plan.nav.id, plan.nav.session);
      unit.switchSessionAs(why, plan.nav.session);
    }
    unit.selectWindowAs(why, plan.nav.id);
  }

  // A new split's first layout (splitAdd). It shows the window picked, as a rule:
  // a visit, recorded as usual. Showing another (an attach-web.sh that does not
  // know the start window), that one was never visited: it is marked seen, and
  // the view moved to the window picked — or, picked a new window, it gets one
  // when the one it shows is on screen elsewhere.
  _landSplit(unit) {
    const start = unit._splitStart;
    unit._splitStart = null;
    const shown = unit.layout.activeWindowId;
    if (start.id === 'new') {
      if (shown && this._unitShowing(shown, unit)) {
        unit._accessSeenId = shown;
        unit.newWindow(this.logicalSession(unit));
      }
      return;
    }
    if (shown === start.id) return;
    unit._accessSeenId = shown;
    this._placeWindowIn(unit, start.id, start.session || '', 'land');
  }

  // Land a new pane (or one whose window was taken) on the most recently used
  // window no other pane shows (_pickWindowFor) — in any session: a hop if need be.
  _autoPick(unit) {
    unit._autoPickPending = false;
    if (!unit.layout) { unit._autoPickPending = true; return; }
    const why = unit._autoPickWhy || 'repick';
    unit._autoPickWhy = null;
    if (!mayMove({ move: 'select', why, shared: !!unit.sharedSession })) return;
    const activeId = unit.layout.activeWindowId;
    const target = this._pickWindowFor(unit);
    if (target && target.id !== activeId) {
      // The window the pane spawned (or was left) on was only PASSED THROUGH while it
      // relocates, never really viewed: marked seen so it stays out of the recents
      // strip (_onUnitLayout). _placeWindowIn claims the target at once, so a rapid
      // second split can't grab it; the landing is recorded when its layout arrives.
      unit._accessSeenId = activeId;
      this._placeWindowIn(unit, target.id, target.session, why);
    }
  }

  // Every (session, window) placement on the tmux server, from the directory that
  // rides every layout push (layout.allWindows — see pkg/tmux/types.go). Empty when a
  // server sends no directory; the caller owns what to do then (resolveRestoreView
  // falls back to the pane's own single-session window list).
  //
  // Not to be confused with the `_placements` FIELD, which is the alert-marked
  // universe the flash registry was last run over — a different question about the
  // same directory.
  _windowPlacements(unit) {
    return (unit.layout?.allWindows || []).map((w) => ({ id: w.id, session: w.session || '' }));
  }

  // A pane's LOGICAL session: the group's base for a split's ephemeral web-*
  // grouped session (server-resolved), else the session itself. All display and
  // session comparison goes through this — shadow names never surface.
  logicalSession(unit) {
    return unit?.layout?.sessionBase || unit?.layout?.sessionName || '';
  }

  // Window ids already claimed by panes OTHER than `exclude` — the single source
  // for "disabled" in every switcher (toolbar recents + sidebar tabs/arrows).
  // A pane claims its current window AND an in-flight _targetWindowId (a switch
  // that hasn't landed), so fast clicks can't put two panes on one window. A pane
  // showing a reader claims nothing: its window is not on screen.
  //
  // …and every window another VIEW shows (independent views, _refreshViews): one
  // window, one view, across views as across regions. The excluded region's own window
  // is left out of that half, so a region never reads as "elsewhere" to itself.
  occupiedWindowIds(exclude) {
    const set = new Set(
      this.units
        .filter(u => u !== exclude && !u.cover)
        .map(u => this._shownWindowId(u))
        .filter(Boolean)
    );
    const own = exclude ? this._shownWindowId(exclude) : null;
    for (const id of this._otherViews.keys()) if (id !== own) set.add(id);
    return set;
  }

  // The window a region shows, or is on its way to showing. A pending
  // _restoreWindowId counts as a claim too: during boot several regions hold a
  // restore target and none has navigated yet, so without this two of them could
  // resolve onto the same window depending on which layout arrived first.
  //
  // One accessor because "is this window taken" and "which region has it" are the
  // same question asked twice (occupiedWindowIds / _unitShowing) — answering them
  // from different expressions is how they end up disagreeing.
  _shownWindowId(u) {
    return u._targetWindowId || u._restoreWindowId || u.layout?.activeWindowId;
  }

  // The region OTHER than `exclude` that is showing (or claiming) `id`, if any.
  _unitShowing(id, exclude) {
    return this.units.find(u => u !== exclude && !u.cover && this._shownWindowId(u) === id) || null;
  }

  // Snapshot a window's display metadata (index/name/session) from the accessing
  // region's layout — captured at access time so recents survive across sessions
  // even when that window isn't in the focused region's window list anymore.
  _metaFor(unit, id) {
    const w = (unit.layout?.windows || []).find(x => x.id === id);
    return { index: w?.index, name: w?.name || 'bash', session: this.logicalSession(unit) };
  }

  // Record an access. Order is STABLE: a window that already has a tab keeps its slot
  // (only its recency + metadata update). A window WITHOUT one — never seen, or pushed
  // off the strip by later windows — is admitted: it takes a free slot if there is one,
  // otherwise the least-recently-used tab steps aside into the off-strip queue and this
  // one takes its place. So the tab order only changes when the SET of tabs changes.
  //
  // Nothing is destroyed here. A window that loses its slot keeps its entry and its
  // place in line, and comes back the moment a slot frees (see recents-strip.js) —
  // "pushed off" and "closed" are different, and only × on a tab is the latter.
  //
  // Entries are keyed by (SESSION, window-id), not window-id alone: a window LINKED
  // into two sessions is reachable in each, so it earns a tab per session you've
  // visited it through — otherwise the second session's view was unreachable from
  // the strip (it collapsed onto the first). meta.session is the logical session
  // the access happened in.
  noteAccess(id, meta = {}) {
    if (!id) return;
    this.noteItemAccess({ ...windowItem(id, meta.session, meta), name: meta.name });
  }

  // Record an access of any view item (view-item.js): a window, a reader's capture, a
  // mark. One path for every kind, so whatever a view can show is remembered the same
  // way — recency on the one scale (captureCache), and a recents tab when its kind
  // takes one. A kind that does not persist keeps its recency in this page only.
  noteItemAccess(item) {
    if (!item?.id) return;
    // A window a feed settled on and left un-tapped is what was being seen until now.
    this._commitFeedWindow(null, item);
    // Bump recency in the ONE store (also drives the Exposé sort + persists).
    this.captureCache.markAccessed(recencyKey(item), { local: !remembers(item, 'persist') });
    // The views on screen showing it have had it as a visit (focusIsVisit).
    // (A live view a reader covers shows the reader: revealed again, its window is a
    // switch back, recorded on its focus.)
    for (const v of this._allViews()) if (this._itemOf(v.cover || v)?.id === item.id) v._seenItem = item.id;
    if (!remembers(item, 'recents')) { this._refreshToolbar(); return; }
    const existing = this.recentItems.find(e => sameItem(e, item));
    if (existing) {
      if (item.name) existing.name = item.name;
      if (item.index != null) existing.index = item.index;
      if (item.title) existing.title = item.title;
    }
    // Recency is bumped ABOVE, so the entry just accessed can never be the one demoted.
    // admitRecent returns the list unchanged when it is already a tab, so the common
    // case (flipping between windows you can see) costs a scan and no allocation.
    const entry = existing
      || { ...item, name: item.name || (kindOf(item) === KIND.WINDOW ? 'bash' : kindTraits(kindOf(item)).noun) };
    if (kindOf(entry) === KIND.WINDOW) delete entry.kind;   // stored as it always was
    this.recentItems = trimRecentsHistory(
      admitRecent(this.recentItems, entry, this._recentsCapOpts()),
    );
    // Before the shared state's first load this visit would be lost to the stored
    // strip that load brings (RecentsPersistence.noteVisit keeps it on top).
    this._recents.noteVisit(entry);
    this._refreshToolbar();
  }

  // What a view shows, as a view item: a live view's window, or a reader's capture —
  // or the mark it was shown for (reader.shownMark), which is then what the view is.
  _itemOf(view) {
    if (!view) return null;
    if (view.serviceCover) return this.services.itemOf(view);
    if (this.captures.includes(view)) {
      const m = view.shownMark ? this.marks.get(view.shownMark) : null;
      if (m) return markItem(m.id, { windowId: m.windowId, title: m.title || view.title, text: m.text });
      return captureItem(view.id, { windowId: view.windowId, title: view.title, name: this.captureName(view) });
    }
    const id = view.layout?.activeWindowId;
    return id ? windowItem(id, this.logicalSession(view), this._metaFor(view, id)) : null;
  }

  // The item the focused view shows.
  focusedItem() {
    return this._itemOf(this.focusedView);
  }

  // Is the thing `item` names still there? A window is the directory's to say
  // (_pruneDeletedRecents); a capture lives while this page holds it; a mark while
  // the MarkStore does.
  _itemLive(item) {
    return !!this._kindOps(item)?.live(item);
  }

  // The views on screen showing `item`, other than `exclude`.
  // `item.session == null` matches a window in any session (a bare window id).
  _viewsShowing(item, exclude = null) {
    if (!item?.id) return [];
    if (kindOf(item) === KIND.WINDOW && item.session != null) {
      const u = this._unitShowing(item.id, exclude);
      if (u && this.logicalSession(u) !== item.session) return [];
      return u ? [u] : [];
    }
    return this._allViews().filter((v) => v !== exclude && !v.cover
      && this._itemsOf(v).some((x) => x.id === item.id));
  }

  // Everything a view's content answers to: the item it shows, and — for a reader
  // shown for a mark — the capture it is a reader of, too. So a capture's tab
  // stands for its reader whatever line it shows.
  _itemsOf(view) {
    const it = this._itemOf(view);
    if (!it) return [];
    if (kindOf(it) !== KIND.MARK) return [it];
    return [it, captureItem(view.id, { windowId: view.windowId, title: view.title, name: this.captureName(view) })];
  }

  // A service's tile copy (Exposé, Last used): its name, address and how it opens.
  _serviceShot(item) {
    const s = this.services?.info(item);
    if (!s) return null;
    const how = this.services.mode(item) === 'iframe' ? 'opens here' : 'opens in a new tab';
    // `image`: the last picture the service gave (service-shots.js), else `card`: the designed
    // fallback; the lines stay under both (search, accessibility).
    const image = this.services.shot?.(item) || '';
    return { cols: 40, rows: 8, image, card: { name: s.name, address: s.url || '', alive: !!s.alive, how },
      lines: ['', `  ◍ ${s.name}`, '', `  ${s.url || ''}`, `  ${s.alive ? 'answering' : 'not answering'} · ${how}`] };
  }

  // The Exposé's tiles for the items that are not windows: each drawn from a
  // reader's copy — a capture's rows in view, or the rows around a mark in a reader
  // that holds it; a mark no reader in this page holds shows its line alone.
  exposeItems() {
    return this._otherItems().filter((e) => remembers(e, 'expose')).map((item) => {
      const kind = kindOf(item);
      let shot = null;
      if (kind === KIND.CAPTURE) shot = this._captureByKey(item.id)?.thumbLines() || null;
      else if (kind === KIND.INSTANCE) shot = this._serviceShot(item);
      else {
        const id = markIdOf(item);
        const m = this.marks.get(id);
        const r = m ? this._readerFor(m) : null;
        if (r?.holdsMark(id)) shot = r.thumbLines(id);
      }
      return {
        item,
        windowId: item.id,
        sessionName: '',
        index: item.index,
        name: item.name,
        title: item.title || '',
        image: shot?.image || '',
        card: shot?.card || null,
        cols: shot?.cols || 80,
        rows: shot?.rows || 24,
        lines: shot?.lines || ['', `  ${item.title || ''}`, '', `  ${item.index} ${item.name}`],
        recency: this.captureCache.recencyOf(item.id),
      };
    });
  }

  // Every capture and mark there is, as view items: the candidates the last-viewed
  // walk and the Exposé add to the windows.
  _otherItems() {
    const out = this.captures.filter((r) => r.capturedAt || r.rowCount)
      .map((r) => captureItem(r.id, { windowId: r.windowId, title: r.title, name: this.captureName(r) }));
    for (const m of this.marks?.marks || []) out.push(markItem(m.id, { windowId: m.windowId, title: m.title, text: m.text }));
    // Every configured service (none without a launcher): an Exposé tile and a stop.
    out.push(...(this.services?.items() || []));
    return out;
  }

  // The strip's window entries alone — for the rules that only windows have (a
  // closed window's successor, the restore landing, a new split's pick).
  _recentWindows() {
    return this.recentItems.filter((e) => kindOf(e) === KIND.WINDOW);
  }

  // The windows the preview (corner PiP or docked bar) is SHOWING right now — the
  // tabs the strip stands down for. Empty while the preview is tucked away, so
  // hiding it brings every tab straight back. One source, shared by the render, the
  // cap, the keyboard walk and the drag-reorder, so they can never disagree about
  // which tabs exist.
  // "Showing" means ON SCREEN (pins-visible.js): a pinned window the person cannot see
  // — the split's panel half on another panel, a closed full-screen grid, a bar that is
  // not drawn — keeps its tab.
  previewedWindowIds() {
    const pip = this.pip;
    return new Set((pip?.visibleWindowIds ? pip.visibleWindowIds() : pip?.windowIds?.()) || []);
  }

  // The strip as the user sees it. Everything that talks about "the tabs" — the
  // toolbar render, ⌃⌥P/N — goes through here; everything that talks about the
  // durable list (persistence, the MRU walk's extra candidates, removeRecent) keeps
  // using this.recentItems, which is longer.
  visibleRecents() {
    return visibleRecents(this.recentItems, this._standingDown(), this.recentsCap());
  }

  // The entries that have no tab now: what the preview shows, and service items while
  // no launcher answers (item 106: hidden, not forgotten).
  _standingDown() {
    const ids = this.previewedWindowIds();
    if (this.services?.launcher) return ids;
    const out = new Set(ids);
    for (const e of this.recentItems) if (kindOf(e) === KIND.INSTANCE || kindOf(e) === KIND.SERVICE) out.add(e.id);
    return out;
  }

  // The entries queued behind the tabs, nearest first. Only the toolbar's explanatory
  // text needs these; nothing renders them.
  offStripRecents() {
    return offStripRecents(this.recentItems, this._standingDown(), this.recentsCap());
  }

  // How many tabs the strip actually draws: the user's cap, or what fits, whichever
  // is smaller. Every rule that says "the tabs" (render, drag, eviction, the queue)
  // asks here, so the two constraints can never disagree about where the strip ends.
  // A strip that pans (touch) draws the whole cap and lets the row scroll instead
  // (recents-strip.js stripCap).
  recentsCap() {
    return stripCap({ max: this.recentsMax, fit: this.recentsFit, pans: this.stripPans, perPage: this.recentsPerPage });
  }

  // Shared argument bundle for the placement helpers: what is suppressed, how many
  // tabs fit, and how to rank entries by access recency.
  _recentsCapOpts() {
    return {
      previewed: this._standingDown(),
      max: this.recentsCap(),
      recency: (e) => this.captureCache.accessed.get(e.id) ?? 0,
      order: this.recentsOrder,
    };
  }

  // Change the strip's order (the settings' "Recent tabs order", or another browser of
  // this view profile writing toolbar.recentOrder). No entry is added or dropped: to
  // last used re-sorts the list by recency, to stable keeps the current order as the
  // arrangement (recents-strip.js switchRecentsOrder).
  setRecentsOrder(section) {
    const next = recentsOrder(section, this.stripPans);
    if (next === this.recentsOrder) return;
    const from = this.recentsOrder;
    this.recentsOrder = next;
    this.recentItems = switchRecentsOrder(this.recentItems, from, next, this._recentsCapOpts().recency);
    this._refreshToolbar();
  }

  // Change how many tabs the strip DRAWS (the "Recent ▾" menu, or another browser
  // writing toolbar.recentMax). Nothing is added or removed: raising it pulls entries
  // back off the queue in order, lowering it pushes the tail of the strip onto the
  // queue, and either is undone by moving the number back. A size control that
  // silently deleted the tabs it no longer had room for would make "let me try 3"
  // an irreversible decision.
  setRecentsMax(raw, perPageRaw) {
    const rp = recentsPrefs({ recentMax: raw, recentPerPage: perPageRaw }, this.stripPans);
    if (rp.kept === this.recentsMax && rp.perPage === this.recentsPerPage) return;
    this.recentsMax = rp.kept;
    this.recentsPerPage = rp.perPage;
    this._refreshToolbar();
  }

  // How many tabs there is ROOM for, reported by the toolbar after it measures its own
  // strip (see _fitStrip). Same eviction rule as setRecentsMax and for the same reason:
  // a window that no longer fits is queued, never closed, so widening the browser puts
  // it back. Called on every toolbar update, so the no-change case must stay free.
  setRecentsFit(n) {
    const next = Math.max(RECENTS_MIN, Math.min(RECENTS_MAX, Math.floor(n)));
    if (!Number.isFinite(next) || next === this.recentsFit) return;
    this.recentsFit = next;
    this._refreshToolbar();
  }

  // An instance was renamed (here or in another browser): the recents tabs and the pinned tiles
  // that hold it carry its new name.
  _refreshInstanceLabels() {
    const sf = this.services;
    if (!sf) return;
    let changed = false;
    this.recentItems = this.recentItems.map((e) => {
      if (kindOf(e) !== KIND.INSTANCE) return e;
      const i = sf.instanceOf(e);
      if (!i || (i.name === e.name && (i.service === e.name ? '' : i.service) === (e.title || ''))) return e;
      changed = true;
      return { ...e, name: i.name, title: i.service === i.name ? '' : i.service };
    });
    if (changed) this._refreshToolbar();
  }

  // Rebuild the toolbar's recent strip. Resolve each id to fresh index/name/session
  // from the server-wide capture cache (so windows in OTHER sessions still show),
  // falling back to the snapshot taken at access time. Mark the focused region's
  // current window active. Never dropped for being outside the focused session.
  // Drop recents whose window no longer exists. A region's layout.windows is the
  // live window list for its session; grouped/primary regions all share the base
  // (services) list. So a recent window is deleted if it's absent from the union
  // of all regions' live windows AND its session is one a region currently covers
  // (we only prune sessions we can actually observe — never false-positive a
  // window in a session no region is on).
  _pruneDeletedRecents() {
    this._pruneDeletedItems();
    if (!this.recentItems.length) return;
    const gone = this._windowGoneTest();
    if (!gone) return;
    const kept = this.recentItems.filter(e => kindOf(e) !== KIND.WINDOW || !gone(e.id, e.session));
    if (kept.length !== this.recentItems.length) this.recentItems = kept;
  }

  // A window in the preview (a bar tile or a corner PiP box) goes when its window
  // does — by the same test as a recents tab, so the two never disagree about whether
  // a window still exists.
  _pruneDeletedPreview() {
    if (!this.pip?.count || !stateStore.loadedOnce) return;
    const gone = this._windowGoneTest();
    // A pinned service (item 106) goes when the launcher has said it is not configured
    // any more (_itemLive), never by the window test.
    const svcGone = (id) => !this._itemLive({ id, kind: KIND.INSTANCE });
    this.pip.dropWindows((id, session) => (kindOfId(id) === KIND.INSTANCE ? svcGone(id) : !!gone && gone(id, session)));
  }

  // THE "has this window closed?" test (window-gone.js), fed from every view that has
  // a layout. gone(id, logicalSession) → bool, or null when nothing can be judged yet.
  _windowGoneTest() {
    return windowGoneTest(this.units.filter((u) => u.layout).map((u) => ({
      session: this.logicalSession(u),
      windows: (u.layout.windows || []).map((w) => w.id),
      allWindows: (u.layout.allWindows || []).map((w) => w.id),
      connected: !!u.isConnected?.(),
    })));
  }

  // The other kinds of item go when what they name does: a capture deleted, a mark
  // forgotten or gone from its buffer. Their recency goes with them. Marks are only
  // judged once the shared blob has answered — before that the MarkStore holds this
  // browser's cached copy, which may simply be behind.
  _pruneDeletedItems() {
    if (!stateStore.loadedOnce) return;
    const dead = (e) => kindOf(e) !== KIND.WINDOW && !this._itemLive(e);
    if (this.recentItems.some(dead)) this.recentItems = this.recentItems.filter((e) => !dead(e));
    for (const map of [this.captureCache.accessed, this.captureCache.localAccessed]) {
      for (const id of [...map.keys()]) {
        const kind = kindOfId(id);
        // '' = an item kind this page does not know (item 106): not this page's to forget.
        if (kind && kind !== KIND.WINDOW && !this._itemLive({ id, kind })) this.captureCache.forgetAccessed(id);
      }
    }
  }

  // --- recents-strip persistence -----------------------------------------------
  // The strip is SHARED durable state (like the PiP window set): the tabs you built
  // up are a view of the tmux server, so every browser on that server should see the
  // same ones, and they should outlive a reload. captureCache.accessed already
  // persists RECENCY, but it cannot rebuild the strip: entries are keyed by
  // (session, id) so a linked window earns a tab per session, and the display ORDER
  // is deliberately stable/drag-arranged rather than recency-derived.
  //
  // Called from _refreshToolbar — the one funnel every mutation routes through
  // (noteAccess, removeRecent, reorderRecent, _pruneDeletedRecents) — so there is no
  // path that changes the strip without persisting it. Because that funnel also runs
  // on every 500ms layout push, the signature guard is what keeps this from writing
  // (and bumping @ttg_state's rev) 2x/second: only a real change schedules a write.
  //
  // That funnel ALSO runs during construction (addUnit -> focus -> _refreshToolbar),
  // before _restoreRecents has read anything. RecentsPersistence.persist is inert
  // until restore() has run precisely because of that: writing there would clobber
  // the saved strip with [] and make the restore read back its own empty write.
  _persistRecents() {
    this._recents.persist(this.recentItems);
  }

  // Seed the strip from the shared blob at boot, and adopt it when ANOTHER client
  // changes it. Entries are sanitized (the blob is user-writable tmux state) and held
  // to the history ceiling — the tabs AND the queue behind them, so a reload doesn't
  // silently close every window that was waiting for a slot. Windows that died while this
  // client was away are NOT filtered here — no layout has arrived yet, so there is
  // nothing to compare against; _pruneDeletedRecents drops them on the first push.
  _restoreRecents() {
    this.recentItems = this._recents.restore();

    // A remote write (another browser) replaces the strip wholesale — same
    // last-writer-wins rule the rest of the blob follows. The refresh below runs
    // inside StateStore's _applying guard, so the _persistRecents it triggers is a
    // no-op and cannot loop the adopted value back to the server.
    stateStore.subscribe((_state, fromRemote) => {
      // The cap first, and on LOCAL writes too: the "Recent ▾" menu patches the blob
      // and this is what turns that into an actual resize. setRecentsMax is a no-op
      // when the value hasn't moved, which is every other write to the blob.
      this.setRecentsMax(stateStore.section('toolbar').recentMax, stateStore.section('toolbar').recentPerPage);
      this.setRecentsOrder(stateStore.section('toolbar'));
      if (!fromRemote) return;
      const next = this._recents.adopt();
      if (!next) return;                // echo of our own write, or another section
      // The blob holds no captures (they live in this page): keep ours in place.
      this.recentItems = mergePageLocal(next, this.recentItems);
      // OUT of the apply, deliberately. This subscriber runs inside StateStore's
      // _applying guard, which swallows every write — and the refresh is not just a
      // render: it PRUNES tabs whose window has died (_pruneDeletedRecents) and has
      // to publish that. Swallowed, the prune happened locally and never reached the
      // blob, so the next push handed the dead tab straight back and the two clients
      // traded it forever. A microtask is the smallest possible delay that lands
      // after the apply has finished.
      queueMicrotask(() => this._refreshToolbar());
    });

    if (this.recentItems.length) this._refreshToolbar();
  }

  // Remove a window from the recent strip WITHOUT killing the tmux window — the
  // per-tab × affordance. Also forget its access recency so the Exposé "Last
  // accessed" sort stops ranking it as recent (refreshes an open Exposé).
  //
  // This is the ONE thing that deletes an entry outright (a window ceasing to exist is
  // the other). Everything else only ever moves an entry off the strip and keeps it in
  // line — so the slot this frees is immediately taken by the window at the head of
  // that queue, which is exactly the window you were in before the one you just
  // dismissed. "I'm done with this" and "this didn't fit" have to end differently.
  removeRecent(entry) {
    // Accept the full entry (id + session) so only THIS session's tab is removed;
    // tolerate a bare id string for older callers.
    const id = typeof entry === 'string' ? entry : entry?.id;
    if (!id) return;
    // Only a window's tab is per session; a reader's or a mark's id is the whole key.
    const session = (entry && typeof entry === 'object' && kindOfId(id) === KIND.WINDOW)
      ? (entry.session ?? null) : null;
    const matches = (e) => e.id === id && (session == null || e.session === session);
    // The tab being removed may be the one under the pointer, with its preview up —
    // and it's about to stop existing. Drop the preview first so it can't outlive
    // the tab that owns it (nothing would ever fire the matching leave).
    if (this._itemPreview?.id === id) this.endItemPreview();
    if (this.hover.windowId === id) this.hover.cancel();
    // Any view currently SHOWING what the tab stands for — this exact (window,
    // session), or this reader or mark — would be stranded on something no longer in
    // the strip, so it moves on to the most recently used window no other view shows
    // (_pickWindowFor) — as when its window closes. One rule for every kind of tab. A
    // view is never CLOSED for this: only its ✕ does that. (No change if there's
    // nothing else to go to.) A reader taken off its view is kept — the sidebar
    // lists it.
    for (const v of this._viewsShowing({ id, session })) {
      const pane = this._paneOf(v);
      const next = this._pickWindowFor(pane, { id, session: session ?? (this._itemOf(v)?.session || '') });
      if (next) this._putWindowIn(pane, next.id, next.session, { why: 'close' });
    }
    const before = this.recentItems.length;
    this.recentItems = this.recentItems.filter(e => !matches(e));
    // Only forget the shared access recency once NO remaining tab references this
    // window id (a linked window may still have another session's tab in the strip).
    if (!this.recentItems.some(e => e.id === id)) this.captureCache?.forgetAccessed(id);
    if (this.recentItems.length !== before) this._refreshToolbar();
  }

  // Remove the FOCUSED pane's CURRENT window from the recents strip — the keyboard
  // equivalent of clicking × on the recent tab you're looking at (Ctrl+Alt+D). It
  // reuses removeRecent, so the view moves on as it does there (_pickWindowFor).
  // No-op if the current window isn't in the strip (nothing to remove). Prefer the tab for the pane's own
  // session; fall back to any tab for this window id.
  //
  // With a reader focused, ⌃⌥D closes the reader: the key acts on the view you
  // are in, never on a live view the focus has left.
  removeFocusedFromRecents() {
    if (this.readers.includes(this.focusedView)) {
      this.closeView(this.focusedView);
      return;
    }
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id) return;
    const session = this.logicalSession(u);
    const entry = this.recentItems.find(e => e.id === id && e.session === session)
      || this.recentItems.find(e => e.id === id);
    if (entry) this.removeRecent(entry);
  }

  // Empty the strip — every tab AND the whole off-strip queue standing behind them.
  //
  // This exists because × on a tab is the wrong tool for "I am done with all of it",
  // and looks broken when it is used that way. Removing one entry FREES A SLOT, and
  // the head of the off-strip queue immediately takes it (see recents-strip.js) —
  // exactly right for "I am done with this one", and, repeated down a strip backed by
  // a 50-entry history, it just deals the next card fifty times. The strip appears to
  // refuse to empty, because nothing the user can click is addressed to the queue.
  //
  // So clearing reaches the whole durable list, not the tabs. That includes the
  // entries whose tabs are standing down for the preview: those are hidden, not gone,
  // and leaving them would put tabs back the moment the preview let go — the same
  // "it came back" the clear was asked to end.
  //
  // What it deliberately does NOT do, unlike removeRecent: move the views showing these
  // windows on to another one. That is the tail of a per-window "I am done with this
  // one" gesture; applied to the whole strip it would reshuffle every view to tidy a
  // history list. Every window keeps running and every view keeps its window — only
  // the strip forgets.
  //
  // The strip is not sealed shut afterwards: recents are a record of where you go, so
  // the next window you focus earns a tab again, from an empty strip. That is the
  // difference between clearing a history and turning the feature off (the cap, which
  // never goes below one tab, is the control for the latter).
  clearRecents() {
    if (!this.recentItems.length) return;
    // A tab's hover preview must not outlive the tab that owns it — nothing would ever
    // fire the matching leave (same reason removeRecent cancels it).
    if (this.hover?.windowId) this.hover.cancel();
    if (this._itemPreview) this.endItemPreview();
    // Forget the shared access recency as well, so the Exposé's "Last accessed" sort
    // stops ranking these as recent. Same pairing as removeRecent, which is the
    // single-entry version of this.
    for (const e of this.recentItems) this.captureCache?.forgetAccessed(e.id);
    this.recentItems = [];
    // Persisted by _persistRecents inside the refresh. The empty list is a real change,
    // so the signature guard lets it through to @ttg_state — and every other browser on
    // this tmux server clears with us, which is what a shared strip has to mean.
    this._refreshToolbar();
  }

  // Surface the focused region's copy-mode state (ground truth from the layout poll's
  // #{pane_in_mode}) so the toolbar can recolor + show the status. (Which view is
  // focused is the view's own frame now, not a row of dots up here.)
  _refreshPanes() {
    if (!this.toolbar) return;
    // A focused reader has no copy mode; the live view behind it is not the one
    // you are looking at.
    const inMode = !this.findReader && !!this.focusedUnit?.layout?.activePaneInMode;
    this.toolbar.copyMode = inMode;
    this.toolbar.readerFocused = !!this.findReader;
    this._syncFindTarget();
    this.syncActiveFind();
  }

  // ---- find in scrollback ---------------------------------------------------
  //
  // The matching lives in scrollback-find.js (FindSession); this is the wiring.
  // A find always means the FOCUSED region's current window: the buffer is read
  // from it, and reveals scroll it. When that changes — another region focused,
  // another window shown — the buffer held is someone else's, so it is dropped
  // and, if the bar is up with a query in it, re-read.
  _setupFind() {
    this.find = new FindSession({
      requestBuffer: (token) => {
        // A reader's buffer is already in this page: answer at once (but not
        // synchronously — the session marks the read in flight after this returns).
        const r = this.findReader;
        if (r) {
          setTimeout(() => this.find.ingest({ token, paneId: `reader:${r.id}`, text: r.bufferText() }), 0);
          return true;
        }
        const u = this.focusedUnit;
        // A host's find on a live window searches its screen (item 164): read at once, here.
        if (this._findScope === FIND_SCOPE_SCREEN) {
          const text = u?.screenText?.();
          if (text == null) return false;
          const paneId = `screen:${this.units.indexOf(u)}`;
          setTimeout(() => this.find.ingest({ token, paneId, text }), 0);
          return true;
        }
        const id = u?.layout?.activeWindowId;
        if (!u || !id || !u.sendFindRequest(id, token)) return false;
        // Same patience as the download: a deep history is a big fork and a big
        // frame, but a read that never answers must end in a sentence.
        setTimeout(() => {
          this.find.ingest({ token, error: 'Timed out reading the buffer — ▾ to try again.' });
        }, SCROLLBACK_TIMEOUT_MS);
        return true;
      },
      reveal: (paneId, match, search) => {
        // A match on screen is shown where it is: highlighted, with the bubble at the current
        // one. Nothing scrolls, and the pane does not enter copy mode.
        if (paneId.startsWith('screen:')) return;
        // A reader's match is shown by scrolling the reader; tmux is not told.
        if (paneId.startsWith('reader:')) {
          this.readers.find((r) => `reader:${r.id}` === paneId)?.reveal(match);
          return;
        }
        // A reveal from normal mode ENTERS copy mode; recolor the toolbar now,
        // as toggleCopyMode does, rather than half a second later on the poll.
        if (this.focusedUnit?.sendFindReveal(paneId, match.line, match.col, search) && this.toolbar) {
          this.toolbar.copyMode = true;
        }
      },
      onChange: () => { this.syncActiveFind(); this.toolbar?.requestUpdate(); this._hostFindChanged(); this._syncFindBubble(); },
      staleMs: () => staleAfterMs(this._findScope),
    });
    // Find keeps the terminal's size (find-keep.js): a drag that pans ends whatever the
    // terminals' own touch handling began (a hold-select, a scroll, a tap).
    findKeep.onDragStart = () => { for (const u of this.units || []) u.cancelTouchGesture?.(); };
    // The size kept from now (the host's profile came after the match): the current match is
    // brought into view then, once.
    findKeep.onKeep = () => {
      if (!this._fbKey) return;
      this._fbRevealed = '';
      this._placeFindBubble(this._fbKey, 8);
    };
    this._findKey = '';
    this._activeFind = [];
    this._activeFindKey = '';

    // Pinned finds: several patterns highlighted at once, each in its own
    // colour, in every region (see find-highlights.js / highlight-layer.js).
    // Kept per browser TAB, in the clientStore: they survive a reload, but they
    // are this viewer's marks, not something to impose on every other client
    // attached to the same tmux.
    this.pins = new PinSet({
      onChange: () => {
        clientStore.patch({ findPins: this.pins.toJSON() });
        this.syncActiveFind();
        for (const v of this._allViews()) v.highlights?.refresh();
        this.toolbar?.requestUpdate();
      },
    });
    this.pins.load(clientStore.get('findPins', []));
    this._pinCounts = { at: -1, counts: new Map() };
  }

  // Recompute what the find in progress draws over the focused region, and
  // repaint only when that changed. Called on every find change, every toolbar
  // render (the field showing or hiding is a toolbar state) and every layout
  // push, so it is a key comparison first and work only on a change.
  //
  // Drawn while the field is up: the field is what says "a find is going on".
  // Closed (×, or Esc back to a normal-mode prompt), the marks go with it.
  syncActiveFind() {
    this._syncScreenFind();
    const f = this.find;
    const visible = this._findShown;
    const u = this.focusedUnit;
    const pinned = f?.query ? !!this.pins?.find(f) : false;
    const target = this.findReader ? `r${this.findReader.id}` : this.units.indexOf(u);
    this._syncFindBubble();
    const key = visible && f?.query && !pinned
      ? `${target}|${f.caseSensitive ? 1 : 0}${f.regex ? 1 : 0}|${f.query}` : '';
    if (key === this._activeFindKey) return;
    this._activeFindKey = key;
    this._activeFind = key ? activeMatchers(f, this.pins) : [];
    for (const v of this._allViews()) v.highlights?.refresh();
  }

  // Pin the find in the field, or unpin it when it already is.
  togglePinCurrent() {
    const f = this.find;
    if (!f?.query) return;
    const have = this.pins.find(f);
    if (have) this.pins.remove(have.id);
    else if (!this.pins.add(f)) {
      this.showNotice(f.error ? 'That pattern does not compile, so it cannot be highlighted.'
        : `At most ${MAX_PINS} finds can be highlighted at once — remove one first (▾).`);
    }
  }

  // Put a pinned find back in the field, so ↑ ↓ (and tmux's highlight) walk it.
  loadPin(id) {
    const p = this.pins.pins.find((x) => x.id === id);
    if (!p || !this.find) return;
    this.find.load(p);
  }

  // How often a pin matches in the focused pane's WHOLE buffer — the one the
  // find bar last read. null until there is a buffer. Cached per buffer read:
  // the dropdown asks on every render.
  pinCount(pin) {
    const buf = this.find?.buffer;
    if (!buf) return null;
    if (this._pinCounts.at !== buf.at) this._pinCounts = { at: buf.at, counts: new Map() };
    const key = `${pin.regex ? 1 : 0}${pin.caseSensitive ? 1 : 0}${pin.query}`;
    let n = this._pinCounts.counts.get(key);
    if (n === undefined) {
      const re = pinRegExp(pin);
      n = re ? findMatches(buf.lines, re) : { matches: [], truncated: false };
      n = { n: n.matches.length, more: n.truncated };
      this._pinCounts.counts.set(key, n);
    }
    return n;
  }

  _syncFindTarget() {
    if (!this.find) return;
    const u = this.focusedUnit;
    this._syncScreenFind();
    const key = this.findReader ? `reader:${this.findReader.id}`
      : u ? `${this.units.indexOf(u)}|${u.layout?.activeWindowId || ''}|${this._findScope}` : '';
    if (key === this._findKey) return;
    const had = this._findKey;
    this._findKey = key;
    if (!had) return;  // first sighting: nothing held yet to be wrong about
    this.find.invalidate();
    if (this.find.query && this._findShown) this.find.refresh();
  }

  // A TmuxFindData frame. Decoded here (the same byte path as the download) and
  // handed to the session, which drops it unless it answers the read in flight.
  onFindData(payload) {
    if (!payload || !this.find) return;
    this.find.ingest({
      token: payload.token,
      paneId: payload.paneId,
      error: payload.error,
      text: payload.error ? '' : decodeScrollback(payload.data),
    });
  }

  // ⌃⌥S: open the find bar and put the keyboard in it. Pressed again while the
  // field already has the keyboard, it closes — the same toggle every other
  // chord here is. A host that draws find itself (bridge feature hostFind, profile
  // hostFind) is asked instead and the page draws nothing.
  toggleFind() {
    if (this.requestFind()) return;
    if (!this.toolbar) return;
    if (this.toolbar.findFocused()) this.closeFind();
    else settings.run('tools.find');   // the tools menu's Find (settings/tools.js)
  }

  // ---- find driven by a host (bridge feature hostFind) ------------------------
  //
  // A native host draws its own find field (the iPhone app's compose bar in find
  // mode) and drives the same FindSession through these: no toolbar row, tray or
  // find field of the page appears. Matches are highlighted and revealed as the
  // page's own find does (tmux copy mode on the match, or a reader scrolled to it),
  // inside the terminal area the host's profile leaves. Closing clears the query
  // and its highlight and returns the pane to its live screen.

  // The find's highlight and re-reads are live: the page's field is up, or a host drives it.
  get _findShown() { return !!this.toolbar?.findVisible || !!this._hostFind; }

  // What the find searches now (scrollback-find.js findScopeOf, worklist item 164): a host's
  // find on a live window, its screen; a reader, its whole capture; the page's own field, the
  // live pane's whole history.
  get _findScope() { return findScopeOf({ reader: !!this.findReader }); }

  // The focused live terminal shows its pill, reading "Find in capture", while a find
  // searches its screen (capture-button.js): the way to the whole scrollback. Every other
  // terminal, and copy mode alone (item 323), shows none.
  _syncScreenFind() {
    const on = this._findShown && this._findScope === FIND_SCOPE_SCREEN ? this.focusedUnit : null;
    for (const u of this.units || []) {
      const want = u === on;
      if (!!u.screenFind !== want) { u.screenFind = want; u._capture?.render(); }
    }
  }

  // The Capture pill (worklist item 164): the whole buffer captured into a reader, focused,
  // and a find started in it at once: the host's field where a host draws find (it opens with
  // the keyboard in it), else the page's own field. A find already open follows the focus
  // into the reader (_syncFindTarget) and keeps its query.
  captureAndFind(unit) {
    if (unit) this.focus(unit);
    const reader = this.openReader();
    if (!reader) return null;
    if (this._hostFind) { this._syncFindTarget(); this.requestFind(); return reader; }
    if (this.requestFind()) return reader;
    if (this.toolbar && !this.toolbar.findFocused()) settings.run('tools.find');
    return reader;
  }

  // A page entry point to find (⌃⌥S, the tools' Find): handed to a host that draws
  // find itself. True when the host took it (the window event was cancelled).
  requestFind() {
    const win = globalThis;
    if (!this.hosted || typeof win.dispatchEvent !== 'function' || typeof win.CustomEvent !== 'function') return false;
    const ev = new win.CustomEvent('tmuxtogo-host-find-request', { cancelable: true });
    win.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  // ---- two-finger swipes (bridge feature twoFingerSwipe) ------------------------
  //
  // A host that asks for them (profile twoFingerSwipe) gets the two-finger swipes
  // (two-finger-swipe.js): the vertical one is the page's own feed of windows
  // (TerminalUnit), the horizontal one is reported — { type: 'swipe', dir, where } —
  // because the host owns the options around the terminal and the pose they sit in.
  // `swipeEnabled` is set by the bridge from the profile; a plain browser never has it.

  // Report a swipe the page does not act on itself. `dir` is the way the fingers moved
  // ('left' | 'right'), `where` 'terminal' or 'panel'. True when the host took it.
  requestSwipe(dir, where) {
    const win = globalThis;
    if (!this.swipeEnabled || typeof win.dispatchEvent !== 'function' || typeof win.CustomEvent !== 'function') return false;
    const ev = new win.CustomEvent('tmuxtogo-host-swipe', { cancelable: true, detail: { dir, where } });
    win.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  // A tap that should raise the host's keyboard (tap-keyboard.js): true when the host took it.
  requestRaiseKeyboard() {
    const win = globalThis;
    if (typeof win.dispatchEvent !== 'function' || typeof win.CustomEvent !== 'function') return false;
    const ev = new win.CustomEvent('tmuxtogo-host-raise-keyboard', { cancelable: true });
    win.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  // A tap on the cursor's tap target (cursor-tap.js; feature cursorTap): the host raises its
  // keyboard and shows its edit menu with Paste there. (x, y) is the tap in client
  // coordinates; the host is told page coordinates. True when the host took it.
  // `cursorTapEnabled` is set by the bridge from the profile; a plain browser never has it.
  requestCursorTap(x, y) {
    const win = globalThis;
    if (!this.cursorTapEnabled || typeof win.dispatchEvent !== 'function' || typeof win.CustomEvent !== 'function') return false;
    const sx = Number(win.scrollX) || 0, sy = Number(win.scrollY) || 0;
    const ev = new win.CustomEvent('tmuxtogo-host-cursor-tap', { cancelable: true,
      detail: { x: Math.round((x + sx) * 10) / 10, y: Math.round((y + sy) * 10) / 10 } });
    win.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  // The focused terminal's cursor tap target in page coordinates (cursor-tap.js toPage), or
  // null: the bridge's getCursorTarget(), what the host's UI tests find the cursor by.
  hostCursorTarget() {
    const u = this.focusedUnit;
    const win = globalThis;
    const t = typeof u?.cursorTargetNow === 'function' ? u.cursorTargetNow() : null;
    return toPage(t, Number(win.scrollX) || 0, Number(win.scrollY) || 0);
  }

  // The host's answer to a horizontal swipe on the terminal half of a split: step the
  // focused terminal's window, `dir` 'next' or 'prev', through the same step the feed
  // uses. True when it moved.
  hostWindowStep(dir) {
    if (!this.swipeEnabled || (dir !== 'next' && dir !== 'prev')) return false;
    const u = this.focusedUnit;
    return typeof u?.stepWindow === 'function' && u.stepWindow(dir === 'next' ? 1 : -1) === true;
  }

  // The host's arrow buttons (bridge command windowSwipe, worklist item 144): the focused
  // terminal's feed moves one window as a vertical two-finger swipe does, with the same
  // animation (TerminalUnit.swipeWindow). Not gated on swipeEnabled: the buttons are the
  // host's own controls, shown whatever its swipe setting. True when it moved.
  hostWindowSwipe(dir) {
    if (dir !== 'next' && dir !== 'prev') return false;
    const u = this.focusedUnit;
    return typeof u?.swipeWindow === 'function' && u.swipeWindow(dir === 'next' ? 1 : -1) === true;
  }

  // ---- the swipe order (worklist item 191) ------------------------------------------
  //
  // The host's description names the order the arrows and the vertical two-finger swipe step in
  // (view.swipeOrder: the selector panel the person used last). Without a host that names one,
  // the feed walks tmux's order as before and keeps no run.

  // The order the host's view named, null without one (host-bridge.js applyView).
  setSwipeOrder(order) {
    const o = normalizeSwipeOrder(order);
    if (o === this.swipeOrder) return;
    this.swipeOrder = o;
    // A new order ends the run: the next step takes its list afresh, from the window then shown.
    this._swipeRun = null;
  }

  // The stops for the order now, from what this page holds (swipe-order.js swipeStops).
  _swipeSources(unit) {
    const session = this.logicalSession(unit);
    const src = { session, windows: unit?.layout?.windows || [] };
    const o = this.swipeOrder;
    if (o === 'expose' || o === 'workQueue') {
      src[o] = typeof this.expose?.stepEntries === 'function'
        ? this.expose.stepEntries(o === 'workQueue') : this.captureCache.all('session');
    } else if (o === 'pinned') {
      src.pinned = typeof this.pip?.pinnedOrder === 'function' ? this.pip.pinnedOrder() : [];
    } else if (o === 'lastUsed') {
      src.lastUsed = this.lastUsedWindows();
    }
    return src;
  }

  // The feed's windows for `unit` and where its window is in them: { windows, start }. In tmux's
  // order without a host's order; with one, the run's stops (taken at its first step and kept
  // until the host ends the run, swipeRunEnd, or names another order).
  swipeFeed(unit) {
    const current = { id: unit?.layout?.activeWindowId || '', session: this.logicalSession(unit) };
    if (!this.swipeOrder || unit !== this.focusedUnit) {
      const windows = unit?.layout?.windows || [];
      return { windows, start: windows.findIndex((w) => w.id === current.id) };
    }
    const fresh = () => swipeStops(this.swipeOrder, this._swipeSources(unit), current.id);
    this._swipeRun = runFor(this._swipeRun, this.swipeOrder, current, fresh);
    const live = unit.layout?.windows || [];
    const { list, start } = stripStops(this._swipeRun.stops, current);
    // Names from the live list where the stop has none (a pinned id).
    const windows = list.map((s) => ({ ...s, name: s.name || live.find((w) => w.id === s.id)?.name || '' }));
    return { windows, start };
  }

  // The feed settled on `stop` ({ id, session }): it is shown in `unit` as the feed shows a
  // window (no visit until the pane is tapped into, item 188). A stop of another session hops the
  // pane there first.
  feedSelect(unit, stop) {
    if (!unit || !stop?.id) return;
    const session = this.logicalSession(unit);
    if (!stop.session || stop.session === session) {
      unit.selectWindowAs('step', stop.id, { feed: true });
      return;
    }
    unit._suppressAccessIds?.add(stop.id);
    this._placeWindowIn(unit, stop.id, stop.session, 'step');
  }

  // The host's Go back (bridge command windowSwipeBack, item 191): the focused terminal returns to
  // the window it showed before this run's first step, and the run ends. A strip still moving is
  // dropped first. False with no run, or when it is there already.
  hostSwipeBack() {
    const run = this._swipeRun;
    this._swipeRun = null;
    const u = this.focusedUnit;
    if (!run?.origin?.id || !u) return false;
    if (typeof u.dropFeed === 'function') u.dropFeed();
    if (u.layout?.activeWindowId === run.origin.id && (!run.origin.session || run.origin.session === this.logicalSession(u))) return false;
    this.goToWindowIn(u, run.origin.id, run.origin.session);
    return true;
  }

  // The host's app-recognition rules (bridge command setAppRules, feature paneApp).
  // scope 'server': this server's rules, saved on the server (a write; the focused view
  // sends them). scope 'app': the app's own layer, kept here and given to every
  // connection now and on each reconnect (view-only on the server). `rules` is an array
  // of { match, key, label } already shape-checked by the bridge; the server validates
  // the regular expressions and answers a bad one with a tmux error. True when sent.
  hostSetAppRules(scope, rules) {
    if (scope === 'app') {
      let sent = false;
      for (const u of this.units) {
        u.appLayerRules = rules;
        if (u.isConnected()) sent = u.sendMessage(MSG.TmuxSetAppLayerRules, JSON.stringify(rules)) !== false || sent;
      }
      return sent || this.units.length > 0;
    }
    const unit = this.focusedUnit && this.focusedUnit.isConnected() ? this.focusedUnit : this.units.find((u) => u.isConnected());
    return !!unit && unit.sendMessage(MSG.TmuxSetAppRules, JSON.stringify(rules)) !== false;
  }

  // The host's layer of sequences for this server (bridge command setServerSequences, feature
  // serverSequences): `layer` is { sequences, groups } already shape-checked by the bridge. A
  // write; the focused view sends it and every client gets it back on the layout push. True when sent.
  hostSetServerSequences(layer) {
    const unit = this.focusedUnit && this.focusedUnit.isConnected() ? this.focusedUnit : this.units.find((u) => u.isConnected());
    return !!unit && unit.sendMessage(MSG.TmuxSetServerSequences, JSON.stringify(layer)) !== false;
  }

  // ---- applications (item 302, applications.js) -----------------------------------
  // This server's layer as the focused terminal's layout carries it ({ applications,
  // groups? }), and the application running in it ({ key, label } or null).
  applicationsLayer() {
    const l = this.focusedUnit?.layout?.sequenceGroups;
    return l && Array.isArray(l.applications) ? l : { applications: [] };
  }

  runningApp() {
    const a = this.focusedUnit?.layout?.activePaneApp;
    return typeof a?.key === 'string' && a.key ? { key: a.key, label: a.label || a.key } : null;
  }

  // Send edits of this server's applications (applications.js: one change each, applied to
  // what the machine holds then; a write; every device gets the result on the layout push).
  // True when sent.
  saveApplications(edits) {
    if (!edits || this.readOnly) return false;
    const unit = this.focusedUnit && this.focusedUnit.isConnected() ? this.focusedUnit : this.units.find((u) => u.isConnected());
    return !!unit && unit.sendMessage(MSG.TmuxEditApplications, JSON.stringify({ edits })) !== false;
  }

  // The bridge command setApplicationProse: one application's override ('follow' | 'mono').
  setApplicationProse(key, choice) {
    if (!this.focusedUnit?.layout) return false;
    return this.saveApplications(setProse(this.applicationsLayer(), key, choice));
  }

  // Settings > Applications (desktop). True when the screen is up.
  openApplications(key = null) {
    if (!this.applications) {
      this.applications = document.createElement('tmuxtogo-applications');
      this.applications.manager = this;
      this.container.appendChild(this.applications);
    }
    if (this.toolbar) this.toolbar.mouseMenuOpen = false;
    this.applications.openOverlay(key);
    return true;
  }

  // The host's applications and groups for this server (bridge command setSequenceGroups,
  // feature sequenceGroups): `layer` is { groups, applications } already shape-checked by the
  // bridge. A write; the focused view sends it, every client gets it back on the layout push
  // (layout.sequenceGroups). True when sent.
  hostSetSequenceGroups(layer) {
    const unit = this.focusedUnit && this.focusedUnit.isConnected() ? this.focusedUnit : this.units.find((u) => u.isConnected());
    return !!unit && unit.sendMessage(MSG.TmuxSetSequenceGroups, JSON.stringify(layer)) !== false;
  }

  // The host's editor asks for the match trace of the focused terminal's command line (bridge
  // command appTrace, feature appTrace): `req` is { id, mine, server? } already shape-checked by
  // the bridge; the reply goes to `sink` (the bridge, which posts it to the host). The focused
  // view asks (a write: a read-only server refuses it, and so does sendMessage). Nothing here
  // keeps a reply. True when sent.
  hostAppTrace(req, sink) {
    const unit = this.focusedUnit && this.focusedUnit.isConnected() ? this.focusedUnit : null;
    if (!unit) return false;
    this._appTraceSink = typeof sink === 'function' ? sink : null;
    return unit.sendMessage(MSG.TmuxAppTraceRequest, JSON.stringify(req)) !== false;
  }

  // A TmuxAppTrace frame from any view: to the bridge's sink, as is.
  onAppTrace(payload) {
    try { this._appTraceSink?.(payload); } catch { /* the host's problem, not the page's */ }
  }

  // The host's stepping is over (bridge command swipeRunEnd, item 191): the next step starts a
  // new run. True.
  hostSwipeRunEnd() {
    this._swipeRun = null;
    return true;
  }

  // A vertical two-finger swipe moved the focused terminal's feed: the host shows its stepping
  // items (bridge swipeStepRequested, feature swipeOrder).
  swipeStepped(unit) {
    const win = globalThis;
    if (unit !== this.focusedUnit || typeof win.dispatchEvent !== 'function' || typeof win.CustomEvent !== 'function') return;
    win.dispatchEvent(new win.CustomEvent('tmuxtogo-host-swipe-step'));
  }

  // Is the touch on a panel: inside the host's panel region (the other half of a split), on
  // a panel drawn over the terminal (Exposé, Last Used, the windows sidebar, Pinned), or
  // anywhere while a full-screen panel is open? Never on a terminal: its own touch handling
  // reports its swipes. `path` is the event's composedPath (the panels draw inside shadow roots).
  _swipePanelAt(x, y, target, path = []) {
    if (target?.closest?.('.xterm, [data-ttg-swipe-skip]')) return false;
    if ((this.sidebar?.full && !this.sidebar.collapsed) || this.pip?.fullOpen) return true;
    const over = [];
    if (this.expose?.open) over.push(this.expose);
    if (this.lastUsedPanel?.overlayOpen) over.push(this.lastUsedPanel);
    if (this.sidebar && !this.sidebar.collapsed) over.push(this.sidebar);
    if (this.pip?.fullOpen) over.push(this.pip);
    if (over.some((el) => path.includes(el))) return true;
    const r = this.swipeRegion;
    return !!r && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
  }

  // Horizontal swipes on the panel, reported with where 'panel'. Wired once, to the
  // document (the panels are separate elements over the region, not children of it).
  wireSwipePanel(doc = globalThis.document) {
    if (this._swipePanelWired || !doc?.addEventListener) return;
    this._swipePanelWired = true;
    const rec = new TwoFingerSwipe();
    const pts = (e) => Array.from(e.touches, (t) => ({ x: t.clientX, y: t.clientY }));
    const size = () => ({ w: globalThis.innerWidth || 1, h: globalThis.innerHeight || 1 });
    doc.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2 && this.swipeEnabled) {
        const p = pts(e);
        if (this._swipePanelAt((p[0].x + p[1].x) / 2, (p[0].y + p[1].y) / 2, e.target, e.composedPath?.() || [])) { rec.start(p, e.timeStamp); return; }
      }
      rec.reset();
    }, { capture: true, passive: true });
    doc.addEventListener('touchmove', (e) => {
      if (!rec.active) return;
      const r = rec.move(pts(e), e.timeStamp, size());
      if (r?.axis && e.cancelable) e.preventDefault();   // a swipe is not the list's scroll
    }, { capture: true, passive: false });
    doc.addEventListener('touchend', (e) => {
      if (e.touches.length >= 2) return;
      const r = rec.end(size());
      if (r && r.axis === 'h' && r.steps) this.requestSwipe(r.dir, 'panel');
    }, { capture: true, passive: true });
    doc.addEventListener('touchcancel', () => rec.reset(), { capture: true, passive: true });
  }

  _hostFindChanged() {
    const win = globalThis;
    if (!this._hostFindWired || typeof win.dispatchEvent !== 'function' || typeof win.Event !== 'function') return;
    win.dispatchEvent(new win.Event('tmuxtogo-host-find'));
  }

  hostFindOpen() {
    if (!this.find) return false;
    this._hostFindWired = true;
    if (this.toolbar?.findVisible) this.toolbar.closeFind();   // never the page's own field as well
    // The host's field has the keyboard now: nothing of the page keeps the focus (a reader's
    // input focused by a tap, a field), so the page never bids for the keyboard while the
    // host's find holds it (item 164: the keyboard came and went over a reader).
    if (hostInput.on) {
      const doc = globalThis.document;
      const el = deepActiveElement(doc);
      if (el && el !== doc?.body && typeof el.blur === 'function') el.blur();
    }
    if (!this._hostFind) {
      this._hostFind = true;
      this.find.invalidate();   // a fresh read of the pane as it is now
    }
    this._syncFindTarget();
    this.syncActiveFind();
    this._hostFindChanged();
    return true;
  }

  hostFindSet({ query = '', caseSensitive = false, regex = false } = {}) {
    if (!this._hostFind || !this.find) return false;
    this.find.load({ query: String(query ?? ''), caseSensitive: !!caseSensitive, regex: !!regex });
    this.syncActiveFind();
    return true;
  }

  // dir -1: older (up, the page's ⏎), +1: newer (toward the live screen). Wraps.
  hostFindStep(dir) {
    if (!this._hostFind || !this.find?.matches.length) return false;
    this.find.step(dir < 0 ? -1 : 1);
    return true;
  }

  hostFindClose() {
    if (!this._hostFind || !this.find) return false;
    const scope = this._findScope;
    this._hostFind = false;
    findKeep.reset();   // back where the terminal was; the host's next view re-fits it
    this.find.load({ query: '' });
    this._syncFindTarget();
    this.syncActiveFind();
    // Back to the live screen: out of the copy mode the reveals entered (a find on screen
    // entered none, and leaves a copy mode the person was in alone).
    const u = this.focusedUnit;
    if (!this.findReader && scope !== FIND_SCOPE_SCREEN && u?.inCopyMode) u.exitCopyMode();
    this._hostFindChanged();
    return true;
  }

  // { open, query, caseSensitive, regex, count, index, truncated, reading, error }:
  // index is 0-based, -1 with no current match.
  hostFindState() {
    const f = this.find;
    if (!f) return null;
    return {
      open: !!this._hostFind,
      // 'screen' (a live window: what is on screen) or 'scrollback' (a reader's whole capture):
      // what the host's field says it searches (item 164).
      scope: findScopeOf({ reader: !!this.findReader }),
      query: f.query,
      caseSensitive: f.caseSensitive,
      regex: f.regex,
      count: f.matches.length,
      index: f.index,
      truncated: !!f.truncated,
      reading: f.status === 'reading',
      error: f.error || '',
    };
  }

  // Put the keyboard back in the terminal. The pane stays where the find left
  // it — in copy mode, on the match — which is the point of having looked.
  closeFind() {
    this.toolbar?.closeFind();
    if (this.findReader) this.findReader.focus();
    else this.focusedUnit?.terminal?.focus();
  }

  // Text size for every region at once (font-size.js: it belongs to the view profile).
  // One size, not one per region: a split whose halves drew different sizes would
  // line up nothing, and "make the text bigger" means all of it. `null` forgets
  // the profile's pick and goes back to the default. Save, then apply.
  setFontSize(px) {
    const v = px == null ? (saveFontSize(null), FONT_SIZE_DEFAULT) : saveFontSize(px);
    return this._applyFontSize(v);
  }

  // The apply half: also what a size picked on another device of this profile runs
  // (_followLook). Writes nothing.
  _applyFontSize(v = loadFontSize() ?? FONT_SIZE_DEFAULT) {
    for (const view of this._allViews()) view.setFontSize?.(v);
    if (this.toolbar) {
      this.toolbar.fontSize = v;
      this.toolbar.fontSizeChosen = loadFontSize() != null;
    }
    settings.notify();   // a look-storage value: the registry hears of it here
    return v;
  }

  // Terminal face for every region at once ('' = default, 'system', or a face
  // name; font-family.js). Same one-for-all rule as the size above.
  setFontFamily(choice) {
    return this._applyFontFamily(saveFontFamily(choice));
  }

  _applyFontFamily(c = loadFontFamily()) {
    const stack = fontStack(c);
    for (const v of this._allViews()) v.setFontFamily?.(stack);
    if (this.toolbar) this.toolbar.fontFamily = c;
    settings.notify();
    return c;
  }

  // Colour theme, glyph weight, letter spacing for every view at once — the
  // profile's picks (term-theme.js), applied the same one-for-all way as the face.
  _applyLook() {
    const look = lookOptions();
    applyThemeCss(loadTheme());
    for (const v of this._allViews()) v.setLook?.(look);
    // Everything else that draws a terminal (the preview tiles) follows this, and so
    // does a host's theme (host-bridge.js maps this event to themeChanged).
    window.dispatchEvent(new CustomEvent('tmuxtogo-look'));
    if (this.toolbar) {
      this.toolbar.termTheme = loadTheme();
      this.toolbar.themeRev = (this.toolbar.themeRev || 0) + 1;
      this.toolbar.fontWeight = loadWeight();
      this.toolbar.letterSpacing = loadSpacing();
    }
    settings.notify();
  }

  // Another device (or tab) of this view profile changed a look value: apply what
  // moved, without saving it again. The six values are compared as the page reads
  // them (lookSnapshot), so the migration's copy of this browser's own values, or an
  // echo of this page's own pick, applies nothing. A local pick only moves the
  // baseline. The apply runs out of the subscriber, which sits under the store's
  // _applying guard; the apply halves write nothing anyway.
  //
  // A size or face change resizes this page's tmux client. That happens once per
  // change: the units ignore a size they already have, so two pages of one profile
  // cannot bounce a resize between them.
  _followLook() {
    this._lookSeen = lookSnapshot();
    stateStore.subscribe((_state, fromRemote) => {
      if (!fromRemote) { this._lookSeen = lookSnapshot(); return; }
      if (this._lookQueued) return;
      this._lookQueued = true;
      setTimeout(() => { this._lookQueued = false; this._applyRemoteLook(); }, 0);
    });
  }

  _applyRemoteLook() {
    const next = lookSnapshot();
    const moved = lookChangedKeys(this._lookSeen, next);
    this._lookSeen = next;
    if (!moved.length) return [];
    if (moved.includes(FONT_SIZE_KEY)) this._applyFontSize();
    if (moved.includes(FONT_FAMILY_KEY)) this._applyFontFamily();
    if (moved.some((k) => k !== FONT_SIZE_KEY && k !== FONT_FAMILY_KEY && k !== BOTTOM_BAR_KEY)) this._applyLook();
    if (moved.includes(BOTTOM_BAR_KEY)) {
      window.dispatchEvent(new CustomEvent(BOTTOM_BAR_EVENT, { detail: { on: loadBottomBar() } }));
    }
    return moved;
  }

  setTermTheme(name) { saveTheme(name); this._applyLook(); }
  setAppearance(v) { saveAppearance(v); this._applyLook(); }

  // The OS's light/dark changed (prefers-color-scheme), or a host sent its appearance:
  // re-resolve the theme. A no-op when the effective theme did not move.
  _followSystemAppearance() {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    setSystemDark(mq.matches);
    const on = (e) => {
      setSystemDark(typeof e?.matches === 'boolean' ? e.matches : mq.matches);
      if (loadTheme() !== document.documentElement.dataset.termTheme) this._applyLook();
    };
    if (mq.addEventListener) mq.addEventListener('change', on); else mq.addListener?.(on);
  }
  setFontWeight(w) { saveWeight(w); this._applyLook(); }
  setLetterSpacing(n) { saveSpacing(n); this._applyLook(); }

  // ⌃⌥= / ⌃⌥−: through the settings registry (settings/terminal.js), as the menu's
  // − / + are.
  stepFontSize(delta) {
    const cur = this.focusedUnit?.fontSize ?? loadFontSize() ?? FONT_SIZE_DEFAULT;
    settings.set('terminal.fontSize', clampFontSize(cur + delta));
    return loadFontSize() ?? FONT_SIZE_DEFAULT;
  }

  // Toolbar copy-mode pill: toggle copy mode on the FOCUSED region's active pane.
  // Uses the layout's ground-truth mode to decide direction, and updates the
  // pill optimistically for snappy feedback (the 500ms poll then confirms it).
  // A focused reader has no copy mode: nothing happens (its find bar is always up).
  toggleCopyMode() {
    const u = this.focusedUnit;
    if (!u || this.findReader) return;
    const inMode = !!u.layout?.activePaneInMode;
    if (inMode) u.exitCopyMode();
    else u.enterCopyMode();
    if (this.toolbar) this.toolbar.copyMode = !inMode;
  }

  // Download the FOCUSED pane's buffer to the browser as a .txt.
  //
  // `scope` decides WHICH buffer (see save-scope.js), and the two scopes come
  // from two different places for a reason:
  //
  //   • the SCREEN comes out of the shared CaptureCache — the snapshot Exposé and
  //     the previews already keep fresh, so a screen download costs nothing new;
  //   • the SCROLLBACK is fetched on its own request and never cached. It is
  //     bounded only by tmux's history-limit, it is wanted once, and putting it
  //     in the cache that a 500ms poll walks would make the biggest object in
  //     the page the one held longest.
  savePaneBuffer(scope = DEFAULT_SAVE_SCOPE) {
    const fname = this.suggestedSaveName();
    this._readPaneText(scope, {
      ok: (text) => this._deliverDownload(fname, text),
      fail: () => {},
    });
  }

  // Copy the FOCUSED pane's buffer — same two scopes, same two sources as the
  // download — to the system clipboard.
  //
  // The clipboard write is STARTED here, synchronously inside the click, with
  // the text still on its way (copyTextLater hands the browser a promise). A
  // whole-buffer read is a server round trip, and Safari/Firefox only let a page
  // write the clipboard during the user gesture that asked for it: writing once
  // the frame lands would be refused on exactly the scope this button exists for.
  copyPaneBuffer(scope = DEFAULT_SAVE_SCOPE) {
    let ok, fail;
    const textP = new Promise((res, rej) => { ok = res; fail = rej; });
    let readFailed = false;
    this._readPaneText(scope, { ok, fail: (e) => { readFailed = true; fail(e); } });
    copyTextLater(textP).then((copied) => {
      // A failed READ has already said why in the banner; don't bury that under
      // a clipboard error that is only its echo.
      if (readFailed) return;
      textP.then((text) => {
        if (copied) {
          const lines = text ? text.split('\n').length : 0;
          this._setSaveStatus({ state: 'ok', text: `Copied ${lines.toLocaleString()} lines, ${formatBytes(text.length)} to the clipboard` });
        } else {
          this._setSaveStatus({ state: 'err', text: text
            ? 'Could not reach the clipboard (the browser refused it). Use Download instead.'
            : 'Nothing to copy — the buffer is empty.' });
        }
      }, () => {});
    });
  }

  // Read the chosen buffer's text and hand it to `handlers.ok(text)`. Every way
  // it can fail posts its own sentence to the banner and then calls
  // `handlers.fail()`, so a caller never waits on a read that ended.
  _readPaneText(scope, handlers) {
    return isScrollback(scope) ? this._readScrollback(handlers) : this._readScreen(handlers);
  }

  // The whole buffer: ask the server, wait for the frame carrying OUR token.
  _readScrollback(handlers) {
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id || !u) { handlers.fail(); return; }
    const failWith = (text) => { this._setSaveStatus({ state: 'err', text }); handlers.fail(text); };
    // A newer request supersedes one still in flight: settle the old one so
    // nothing is left waiting on a reply that will now be ignored.
    if (this._pendingScrollback) {
      clearTimeout(this._pendingScrollback.timer);
      this._pendingScrollback.handlers.fail();
      this._pendingScrollback = null;
    }
    const token = (this._scrollbackToken = (this._scrollbackToken || 0) + 1);
    this._setSaveStatus({ state: 'saving', text: fetchingText(DEFAULT_SAVE_SCOPE) });
    if (!u.sendScrollbackRequest(id, token)) {
      failWith('Not connected to TmuxToGo — nothing to read.');
      return;
    }
    // A deep history takes a tmux fork and a big frame; a request that never
    // comes back must end in a sentence, not in a banner that says "reading…"
    // forever. The token is what makes giving up safe: a late reply to THIS
    // request is ignored rather than delivered under a later request's name.
    const timer = setTimeout(() => {
      if (this._pendingScrollback?.token !== token) return;
      this._pendingScrollback = null;
      failWith('Timed out reading the buffer. Try again, or use the visible screen.');
    }, SCROLLBACK_TIMEOUT_MS);
    this._pendingScrollback = { token, windowId: id, timer, handlers, failWith };
  }

  // The visible screen: force a fresh capture of this one window, then — as soon
  // as its frame lands (or a short grace period elapses) — decode it and strip
  // SGR colour codes.
  _readScreen(handlers) {
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id) { handlers.fail(); return; }
    const cache = this.captureCache;
    this._setSaveStatus({ state: 'saving', text: fetchingText('screen') });

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      cache.removeEventListener('update', onUpdate);
      const entry = cache.get(id);
      if (!entry) {
        const text = 'Nothing captured for this window yet.';
        this._setSaveStatus({ state: 'err', text });
        handlers.fail(text);
        return;
      }
      handlers.ok(paneBufferText(entry));
    };
    // Only OUR window's frame finishes the read: 'update' also fires for every
    // other surface's poll (PiP 1.5s, sidebar 5s) and for the empty recency-only
    // events, any of which would deliver whatever stale snapshot the cache held
    // while the forced capture was still in flight.
    const onUpdate = (e) => {
      if ((e.detail?.captures || []).some((c) => c.windowId === id)) finish();
    };
    // Finish on the next capture frame (our forced one), with a grace-period
    // fallback so a slow/missing reply still uses the best snapshot cached.
    cache.addEventListener('update', onUpdate);
    cache.request([id], true);
    setTimeout(finish, 1200);
  }

  // A TmuxScrollbackData frame arrived. Only the request currently being waited
  // on is honored — an answer to a request already given up on is dropped,
  // because by now it is a different window's or a stale buffer.
  onScrollbackData(payload) {
    const pending = this._pendingScrollback;
    if (!pending || !payload || payload.token !== pending.token) return;
    clearTimeout(pending.timer);
    this._pendingScrollback = null;
    if (payload.error) {
      pending.failWith(payload.error);
      return;
    }
    pending.handlers.ok(decodeScrollback(payload.data));
  }

  // Hand the browser the file and SAY how much came out.
  //
  // The size is the point, not decoration. The whole defect being fixed here was
  // invisible — a download of the last 24 rows looks exactly like a download of
  // everything until you open it — so the confirmation states the amount rather
  // than just "done".
  _deliverDownload(fname, text) {
    downloadText(fname, text);
    const lines = text ? text.split('\n').length : 0;
    this._setSaveStatus({ state: 'ok', text: `Downloaded ${fname} — ${lines.toLocaleString()} lines, ${formatBytes(text.length)}` });
  }

  // Post one line of feedback into the save dropdown (its only place to speak).
  _setSaveStatus(status) {
    if (this.toolbar) this.toolbar.saveStatus = status;
  }

  // A sensible default filename for the FOCUSED pane's buffer: "session-index-name.txt".
  // Used to prefill the save dropdown's path input.
  suggestedSaveName() {
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id) return 'pane.txt';
    const win = (u.layout?.windows || []).find((w) => w.id === id);
    const sess = this.logicalSession(u) || 'session';
    const idx = win?.index ?? 0;
    const name = win?.name || 'bash';
    return sanitizeFilename(`${sess}-${idx}-${name}`) + '.txt';
  }

  // Save the FOCUSED pane's buffer to a file ON THE MACHINE TMUX RUNS ON at the
  // user-typed `path`. Unlike savePaneBuffer (a browser download), the server does
  // the capture + write itself and resolves a relative path against the pane's own
  // working directory. The outcome arrives via onSaveResult (toolbar feedback).
  savePaneBufferToPath(path, overwrite = false, scope = DEFAULT_SAVE_SCOPE) {
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id || !u) return;
    const p = String(path || '').trim();
    if (!p) return;
    // Remember what was asked for: the server refuses an existing file on the
    // first ask, and answering "Overwrite" has to re-send the SAME path — and the
    // same SCOPE — rather than re-read controls the user may have clicked away
    // from. A confirmed overwrite that silently changed which buffer it wrote
    // would be the one case where "Overwrite" answers a different question than
    // the one that was asked.
    this._lastSaveRequest = { windowId: id, path: p, unit: u, scope: normalizeScope(scope) };
    this._setSaveStatus({ state: 'saving', text: 'Saving…' });
    u.sendSavePaneFile(id, p, this.saveDir(), overwrite, normalizeScope(scope));
  }

  // "Overwrite" in the save dropdown: re-send the refused request with the answer
  // attached. Bound to the request that was refused, not to the input box.
  confirmOverwriteSave() {
    const req = this._lastSaveRequest;
    if (!req || !req.unit) return;
    this._setSaveStatus({ state: 'saving', text: 'Saving…' });
    req.unit.sendSavePaneFile(req.windowId, req.path, this.saveDir(), true, req.scope);
  }

  // Ask the server where a save for the FOCUSED window would land. Called when the
  // save dropdown opens: the answer (onSaveInfo) replaces the dropdown's hint, so
  // a container's invisible pane directory is disclosed BEFORE a failed save
  // rather than as an open(2) error afterwards. See save-target.js.
  requestSaveInfo() {
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id || !u) return;
    u.sendSaveInfoRequest(id, this.saveDir());
  }

  // The save directory the user named when tmuxtogo had none of its own (a
  // container that shares no directory with the machine tmux runs on — see
  // save-target.js). Kept in the COMMON blob (@ttg_common_state, every view profile) rather than per browser: it is a
  // fact about this deployment ("/workspace is the mounted one"), true for every
  // client on this tmux server, and worth answering once rather than per browser.
  saveDir() {
    return String(commonStore.section('save').dir || '');
  }

  // Remember (or clear) that directory and re-probe, so the dropdown immediately
  // shows the destination it produces — or the reason it was rejected.
  setSaveDir(dir) {
    commonStore.patchSection('save', { dir: String(dir || '').trim() });
    this.requestSaveInfo();
  }

  // The server's answer. Held on the toolbar, which renders it as the dropdown's
  // hint line and keeps it for the success banner's wording.
  onSaveInfo(info) {
    if (this.toolbar) this.toolbar.saveInfo = info || null;
  }

  // Surface a server-side save outcome in the toolbar's save dropdown. Success
  // shows the absolute path it landed at and auto-dismisses; an error stays up so
  // the user can read it and correct the path.
  onSaveResult(res) {
    if (!this.toolbar) return;
    // The reply carries the environment it was resolved against; keep it so the
    // banner and the hint below it can't tell different stories.
    if (res && res.env && res.env.baseDir) this.toolbar.saveInfo = res.env;
    // Three outcomes, not two: 'confirm' is "that file already exists", which the
    // dropdown answers in place with an Overwrite button. See save-target.js.
    const banner = saveResultBanner(res);
    this.toolbar.saveStatus = { state: banner.state, text: banner.text };
    if (banner.state !== 'ok') return;
    setTimeout(() => {
      if (this.toolbar && this.toolbar.saveStatus?.state === 'ok') {
        this.toolbar.saveOpen = false;
        this.toolbar.saveStatus = null;
      }
    }, 1800);
  }

  // ---- file transfer (the ⤓ dropdown's other two sections) ----------------
  //
  // Moving whole files between the machine this browser runs on and the machine
  // tmux runs on. See file-transfer.js for the wording rules and
  // webtty/transfer.go for what a path is allowed to mean.
  //
  // Unlike everything else in this class these go over HTTP rather than the
  // websocket, for one reason: size. A websocket frame is JSON, so its payload
  // has to be base64, which means the whole object exists in memory three times
  // over before anyone sees it. That is a fair price for a scrollback and an
  // absurd one for the tarball someone wants off a build machine.

  // The URL prefix the transfer routes hang off — the page's own path, so they
  // inherit the page's Basic auth and whatever ssh tunnel got the browser here.
  _transferBase() {
    return window.location.pathname;
  }

  // The two query parameters every transfer carries: which window's pane
  // directory to resolve relative paths against, and the shared save directory in
  // force. Both are exactly what the save half sends, so a path that works in one
  // section works in the other.
  _transferContext() {
    const u = this.focusedUnit;
    return { win: u?.layout?.activeWindowId || '', dir: this.saveDir() };
  }

  // Download a file or folder FROM the machine tmux runs on TO this browser.
  //
  // Two steps, and the first one is the point. The download itself is a real
  // navigation — that is what gets the browser's own progress bar, a Cancel
  // button, and a stream straight to disk instead of the whole file held in a JS
  // blob first. But a failed navigation renders its error wherever the browser
  // likes, and the useful place for "no such file" is this dropdown, beside the
  // path that was mistyped. So the server is asked first (?probe=1), any refusal
  // is shown in place, and the navigation only happens once the answer is yes.
  async downloadFromTmuxMachine(path) {
    const p = String(path || '').trim();
    if (!p) {
      this._setSaveStatus({ state: 'err', text: 'Enter the path of a file or folder to download.' });
      return;
    }
    const ctx = this._transferContext();
    this._setSaveStatus({ state: 'saving', text: 'Looking for it…' });
    let probe;
    try {
      const res = await fetch(transferUrl(this._transferBase(), 'download', { ...ctx, path: p, probe: true }),
        { credentials: 'same-origin' });
      probe = await res.json();
    } catch (err) {
      this._setSaveStatus({ state: 'err', text: `Could not reach TmuxToGo: ${err}` });
      return;
    }
    const banner = probeBanner(probe);
    this._setSaveStatus(banner);
    if (!probe?.ok) return;

    // A hidden anchor rather than assigning location: navigating the page away
    // would tear down every terminal in it, and a browser that decides to render
    // rather than save would do exactly that. `download` forces the save.
    const a = document.createElement('a');
    a.href = transferUrl(this._transferBase(), 'download', { ...ctx, path: p });
    a.download = probe.name || '';
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // Upload files or a folder FROM this browser TO the machine tmux runs on.
  //
  // XMLHttpRequest, not fetch: fetch cannot report upload progress, and the whole
  // reason someone reaches for this is that the thing they are sending is big
  // enough to wonder about. The plan's entries carry their path relative to the
  // chosen folder, sent as the FIELD name — a part's filename is only the
  // basename in some browsers, which would flatten a folder without saying so.
  uploadToTmuxMachine(plan, dest, overwrite = false) {
    if (!plan?.files) {
      this._setSaveStatus({ state: 'err', text: 'Choose files or a folder to upload first.' });
      return;
    }
    const d = String(dest || '').trim();
    if (!d) {
      this._setSaveStatus({ state: 'err', text: 'Enter the folder on the machine tmux runs on to upload into.' });
      return;
    }
    const body = new FormData();
    for (const e of plan.entries) body.append(`path:${e.rel}`, e.file, e.file.name);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', transferUrl(this._transferBase(), 'upload',
      { ...this._transferContext(), dest: d, overwrite }));
    xhr.withCredentials = true;
    this._setSaveStatus({ state: 'saving', text: uploadProgressText(0, plan.bytes) });
    xhr.upload.onprogress = (e) => {
      this._setSaveStatus({ state: 'saving', text: uploadProgressText(e.loaded, e.total || plan.bytes) });
    };
    xhr.onload = () => {
      let out = null;
      try { out = JSON.parse(xhr.responseText); } catch { /* handled below */ }
      if (!out) {
        this._setSaveStatus({ state: 'err', text: xhr.responseText || `Upload failed (HTTP ${xhr.status})` });
        return;
      }
      const banner = uploadBanner(out);
      this._setSaveStatus(banner);
      // Only a clean upload clears the pick. A partial one leaves it in place so
      // the same selection can be re-sent with "replace existing" ticked, which
      // is the whole reason that checkbox is beside it.
      if (banner.state === 'ok' && this.toolbar) this.toolbar.clearUploadPick();
    };
    xhr.onerror = () => {
      this._setSaveStatus({ state: 'err', text: 'The upload could not reach TmuxToGo.' });
    };
    xhr.send(body);
  }

  // ---- scrollback buffer (the ⛁ dropdown) ---------------------------------
  //
  // Everything here speaks about the FOCUSED region's active window, like the
  // save dropdown beside it. A tmux scrollback belongs to a pane, so the panel
  // reports the window's panes individually and acts on all of them at once —
  // "this window's buffer" is the object a person means, and silently acting on
  // only the visible pane of a split is how a cleared window keeps most of its
  // history (see ClearWindowHistory).

  // Ask for this window's sizes/usage. Sent when the dropdown opens, and again
  // after every action, so the numbers on screen are never older than the last
  // thing that changed them.
  requestHistoryInfo() {
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id || !u) return false;
    return u.sendHistoryInfoRequest(id);
  }

  // The server's answer, to the question OR to an action. One frame for both, so
  // the panel can't show a success line beside figures from before it.
  onHistoryInfo(res) {
    if (!this.toolbar) return;
    this.toolbar.historyInfo = res || null;
    // A plain info request says nothing; only an action earns a banner.
    if (!res || !res.action) return;
    this.toolbar.historyStatus = actionBanner(res);
    // One more read a moment later. A rebuild's replacement shells are still
    // starting when the reply is written, so the figures in it are honest but
    // instantaneous; this is what makes the panel settle on what the window
    // actually ended up with.
    if (res.ok) {
      clearTimeout(this._historySettle);
      this._historySettle = setTimeout(() => this.requestHistoryInfo(), 900);
    }
  }

  // What NEW windows are born with (`set-option -g history-limit`). Deliberately
  // does not touch any existing window — that is what resizeWindowHistory is for,
  // and conflating them is how you kill a running program by changing a default.
  setDefaultHistoryLimit(limit) {
    this._historyAction(ACTION_DEFAULT, limit, false);
  }

  // The same default, written into the tmux CONFIG FILE so a tmux server started
  // later comes up with it. Separate from setDefaultHistoryLimit because they
  // answer different questions — "what will the next window get" versus "what will
  // the next tmux get" — and the second is the one people discover the hard way,
  // after a reboot puts everything back to 2,000. It sets the live default too;
  // a saved setting the running server disagreed with would be its own puzzle.
  persistDefaultHistoryLimit(limit) {
    this._historyAction(ACTION_PERSIST, limit, false);
  }

  // Rebuild this window's panes at `limit` lines. Destructive: see scrollback.js's
  // resizePlan for the sentence the toolbar makes the user agree to first, and
  // pkg/tmux/history.go for why tmux leaves no gentler option. `force` is that
  // agreement; without it the server refuses a window running anything but shells.
  resizeWindowHistory(limit, force = false, rerun = true) {
    this._historyAction(ACTION_RESIZE, limit, force, rerun);
  }

  clearWindowHistory() {
    this._historyAction(ACTION_CLEAR, 0, false);
  }

  // ---- tmux settings (the link menu) ---------------------------------------
  //
  // These speak about the tmux SERVER, not about a window or a region — `status`
  // is a session option with no per-client form, so there is exactly one answer
  // for the whole server and any region may ask for it. The focused region is
  // used simply because it is the one whose socket we know is the user's.

  // Ask what tmux's settings are. Sent when the link menu opens, so the checkbox
  // is drawn from tmux rather than from what this browser last asked for — a
  // status line turned on from a terminal shows as on here.
  requestTmuxSettings() {
    const u = this.focusedUnit;
    if (!u) return false;
    return u.sendSettingsRequest();
  }

  // The server's answer, to the question OR to the toggle. One frame for both,
  // like the scrollback panel's.
  onTmuxSettings(res) {
    if (!this.toolbar) return;
    this.toolbar.tmuxSettingsBusy = false;
    this.toolbar.tmuxSettings = res || null;
  }

  // Draw or hide tmux's own status line. The checkbox is NOT moved here — it is
  // moved when the reply lands — so a refused or failed change leaves the menu
  // showing what tmux actually did rather than what was clicked.
  setTmuxStatusBar(on) {
    const u = this.focusedUnit;
    if (!u || !this.toolbar) return;
    this.toolbar.tmuxSettingsBusy = true;
    if (!u.sendStatusBar(!!on)) {
      // A refused send (read-only, or a closed socket) explains itself in the
      // notice line; drop the pending marker rather than spin on a reply that was
      // never asked for.
      this.toolbar.tmuxSettingsBusy = false;
    }
  }

  // Let a program inside a pane reach this browser's clipboard (`set-clipboard`).
  // Same shape as the status line for the same reason: the checkbox moves when the
  // reply lands, never when the click happens.
  setTmuxClipboard(on) {
    const u = this.focusedUnit;
    if (!u || !this.toolbar) return;
    this.toolbar.tmuxSettingsBusy = true;
    if (!u.sendClipboard(!!on)) this.toolbar.tmuxSettingsBusy = false;
  }

  // Switch tmux's rename hook, or one window's opt-in to it (windowId set).
  //
  // Unlike the two above, this one is not about the region asking — the hook is
  // server-global and a window id is a server-wide identifier, so any region may
  // ask about any window. Same no-optimism rule: the row moves when the reply
  // lands, so a window whose option tmux refused to move keeps showing what it is.
  setTmuxRenameForward(on, windowId = '') {
    const u = this.focusedUnit;
    if (!u || !this.toolbar) return;
    this.toolbar.tmuxSettingsBusy = true;
    if (!u.sendRenameForward(!!on, windowId)) this.toolbar.tmuxSettingsBusy = false;
  }

  _historyAction(action, limit, force, rerun = false) {
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id || !u || !this.toolbar) return;
    this.toolbar.historyStatus = { state: 'saving', text: 'Asking tmux…' };
    if (!u.sendHistoryAction(id, action, Number(limit) || 0, !!force, !!rerun)) {
      // A refused send (read-only, or a closed socket) already explains itself in
      // the notice line; clear the pending banner so the panel isn't left waiting
      // on a reply that was never asked for.
      this.toolbar.historyStatus = null;
    }
  }

  _refreshToolbar() {
    if (!this.toolbar) return;
    this._refreshPanes();
    this._pruneDeletedRecents();
    this._pruneDeletedPreview();
    this._pruneMarks();
    const focused = this.focusedUnit;
    const activeId = focused?.layout?.activeWindowId;
    const cache = this.captureCache?.byWindow;
    // Ground-truth window metadata from every region's LIVE layout — the same
    // source the sidebar reads, refreshed by the 500ms layout poll. A tmux rename
    // lands here immediately, whereas the capture cache only refreshes when a
    // capture frame arrives (Exposé/capture poll), so we MUST trust live first or
    // renamed tabs go stale while the sidebar updates. Keyed by (session, id) so a
    // linked window resolves to ITS OWN index/name in each session (they can differ),
    // with a by-id fallback for sessions no region currently covers.
    const liveByKey = new Map();
    const liveById = new Map();
    for (const u of this.units) {
      const sess = this.logicalSession(u);
      for (const w of (u.layout?.windows || [])) {
        const k = sess + '\x00' + w.id;
        if (!liveByKey.has(k)) liveByKey.set(k, w);
        if (!liveById.has(w.id)) liveById.set(w.id, w);
      }
    }
    // Global @ttg_working for EVERY window id, regardless of which session each region
    // is attached to. Each region's `layout.windows` only lists ITS OWN session, so a
    // window in another session (an `editors` tab while this region views `services`)
    // had no status and its dot flipped blank/stale as focus roamed. `allWorking` is
    // the server's `list-windows -a` snapshot (same on every layout); merge across
    // regions so it's populated even before the focused region's first layout arrives.
    const workingById = new Map();
    // Same merge, for the two "how long" readings that ride alongside @ttg_working —
    // see stoplight.js workTip(). Kept as separate maps (not folded into workingById)
    // so a server too old to send them just omits the keys and every reader's
    // `.get(id)` returns undefined, which workTip already treats as "don't show it".
    const workingSinceById = new Map();
    const activityById = new Map();
    for (const u of this.units) {
      const aw = u.layout?.allWorking;
      if (aw) for (const id in aw) if (!workingById.has(id)) workingById.set(id, aw[id]);
      const asnc = u.layout?.allWorkingSince;
      if (asnc) for (const id in asnc) if (!workingSinceById.has(id)) workingSinceById.set(id, asnc[id]);
      const act = u.layout?.allActivity;
      if (act) for (const id in act) if (!activityById.has(id)) activityById.set(id, act[id]);
    }
    // The views' header strips draw the same light (see _paintHead).
    this._work = { workingById, workingSinceById, activityById };
    // The activity clocks drive which captures are asked for (capture-refresh.js): a
    // window on screen somewhere is asked for again when it printed, not on a timer.
    if (activityById.size) this.activityClock.note(activityById);
    for (const v of this._allViews()) this._paintHead(v);
    // Raise/clear the attention flashes across the WHOLE server before anything is
    // rendered, so every surface below reads one settled answer.
    this._placements = this._markWorkAlerts(workingById);
    // Save the settled registry so a reload restores the flashes instead of dismissing
    // them. Signature-guarded, so the common no-change poll costs one JSON.stringify.
    this._alertState.persist(this.workAlerts);
    const alerts = this.workAlerts.snapshot();
    // Windows on screen in ANOTHER view. Still clickable — picking one trades it into
    // the focused view (goToWindowIn) — but the tab's hint says what will happen.
    const occupied = this.occupiedWindowIds(focused);
    // Tabs the preview is standing in for. Walked over the WHOLE list rather than the
    // visible slice so a suppressed — or merely off-strip — entry still picks up tmux
    // renames while it waits, instead of coming back wearing a stale name (and
    // persisting it).
    const previewed = this.previewedWindowIds();
    let held = 0;
    for (const e of this.recentItems) {
      const live = liveByKey.get(e.session + '\x00' + e.id) || liveById.get(e.id);
      // Keep the access-time snapshot fresh from the live layout so the name/index
      // stay correct even after the window later leaves every region's window list
      // (recents outlive the session they were accessed in).
      if (live?.name) e.name = live.name;
      if (live?.index != null) e.index = live.index;
      // On screen in the preview: no tab. It is already visible and one click away,
      // and a duplicate of it is the one thing the strip's few slots can't afford.
      if (previewed.has(e.id)) held++;
    }
    // The tabs themselves: the first `recentsCap()` entries the preview isn't showing.
    // Everything past that is the off-strip queue — no tab, but a kept place in line.
    // One rule for every kind: a tab is active when it is the focused item (focusedItem
    // knows a reader, a mark and a service cover over a region hide its window).
    const fp = this.feedPreview;
    const feedHolds = !!fp && fp.unit === focused;
    const focusedItem = this.focusedItem();
    // A tab for an item that is not a window: a reader's capture, or a mark. It has
    // no work status of its own (it is a copy, not a running program) — its kind's
    // glyph stands where a window's index would.
    const itemView = (e) => {
      const kind = kindOf(e);
      return {
        kind,
        id: e.id,
        index: e.index ?? kindTraits(kind).glyph,
        name: e.name || kindTraits(kind).noun,
        title: e.title || '',
        windowId: e.windowId || '',
        session: '',
        active: tabActive(focusedItem, e),
        elsewhere: this._viewsShowing(e, this.focusedView).length > 0,
        working: '', workingSince: '', activity: '', badge: '', alert: null,
      };
    };
    const tabView = (e) => {
      if (kindOf(e) !== KIND.WINDOW) return itemView(e);
      const live = liveByKey.get(e.session + '\x00' + e.id) || liveById.get(e.id);
      const c = cache?.get(e.id);
      return {
        kind: KIND.WINDOW,
        id: e.id,
        index: live?.index ?? c?.index ?? e.index ?? '?',
        name: live?.name || c?.name || e.name || 'bash',
        // Keep the entry's OWN logical session — never overwrite it with the capture
        // cache's single label, or the two linked-window tabs would collapse to one.
        session: e.session || c?.sessionName || '',
        // Active only when the focused item is this window IN THIS entry's session
        // (sameItem). (not while the focused pane's feed has a window outlined: that one is pending)
        active: tabActive(focusedItem, e, { feedHolds }),
        elsewhere: occupied.has(e.id),
        // Self-reported work status from @ttg_working: "1" working (green), "0" stopped
        // (red), "" unset (unfilled dot). Prefer the global map (correct across sessions)
        // and fall back to the focused region's per-session copy only if absent.
        working: workingById.has(e.id) ? workingById.get(e.id) : (live?.working || ''),
        // Same preference order as working, for the two hover-only "how long" readings.
        workingSince: workingSinceById.has(e.id) ? workingSinceById.get(e.id) : (live?.workingSince || ''),
        activity: activityById.has(e.id) ? activityById.get(e.id) : (live?.activity || ''),
        // The always-visible short reading next to the dot — see stoplight.js
        // workBadge(). Computed here (not read lazily by the template) so every
        // consumer of a tabView() object, including the width-fitting probe tab,
        // measures the SAME text a real render would show.
        badge: workBadge(
          workingSinceById.has(e.id) ? workingSinceById.get(e.id) : (live?.workingSince || ''),
          activityById.has(e.id) ? activityById.get(e.id) : (live?.activity || ''),
        ),
        // Flash this tab if its window dropped out of green behind your back. Read
        // from the server-wide registry rather than computed here, so a tab that gets
        // evicted and later returns shows the same alert the sidebar and the preview
        // have been showing for it all along.
        alert: alertOf(alerts, e.session, e.id),
      };
    };
    let tabs = this.visibleRecents();
    // A window the feed is on that has no tab yet (never visited) is drawn as one, last, for as
    // long as the feed is on it: previewed, not a recents entry until the tap commits it.
    if (fp && !tabs.some((e) => kindOf(e) === KIND.WINDOW && e.id === fp.id)) {
      const meta = this._metaFor(fp.unit, fp.id);
      const entry = { ...windowItem(fp.id, meta.session, meta), name: meta.name };
      if (kindOf(entry) === KIND.WINDOW) delete entry.kind;
      tabs = [...tabs, entry];
    }
    this.toolbar.feedWindow = fp ? fp.id : '';
    this.toolbar.feedSession = fp ? fp.session : '';
    this.toolbar.recent = tabs.map(tabView);
    this.toolbar.stripPans = this.stripPans;
    // Whether a drag along the strip rearranges it (the stable order only).
    this.toolbar.stripReorders = this.recentsOrder !== ORDER_RECENT;
    // How many tabs are standing down for the preview. The toolbar needs the count
    // for two reasons: the "Recent ▾" menu only renders when the strip has something
    // in it (previewing every recent window would otherwise take the cap control off
    // screen), and a strip that quietly loses a tab should be able to say why.
    this.toolbar.recentHeld = held;
    // …and how many windows are queued behind the last tab. Same reason: a cap that
    // is currently costing the user tabs should be able to say so, in the menu where
    // the number that decides it lives.
    const queued = this.offStripRecents();
    this.toolbar.recentQueued = queued.length;
    // …and the whole durable list, which is the number the clear affordance is about:
    // tabs + queue + the ones the preview is holding. Pushed as its own count rather
    // than left to the toolbar to add the three up, so the two can never disagree about
    // how much "clear" is about to forget.
    this.toolbar.recentTotal = this.recentItems.length;
    // The width probe. The toolbar can measure the tabs it drew, but not the width of
    // one it hasn't — and guessing is what makes a fitted strip flap between N and N+1
    // forever. So the next entry in line is handed over and rendered as an invisible
    // spare: real markup, real width, no space taken and nothing on screen. The strip
    // then grows by one whenever that measured width genuinely fits.
    //
    // Only while the FIT is the binding constraint. If the user's own cap is what is
    // holding the queue back, more room changes nothing and there is nothing to probe.
    this.toolbar.recentNext = (queued.length && tabs.length < this.recentsMax)
      ? tabView(queued[0])
      : null;
    // Persist AFTER the loop above refreshed each entry's name/index from the live
    // layouts, so a tmux rename is durable too (and after the prune, so a deleted
    // window doesn't come back on the next reload). Signature-guarded — see
    // _persistRecents; the common no-change case costs one JSON.stringify.
    this._persistRecents();
    this.toolbar.collapsed = !!this.sidebar?.collapsed;
    // Keep the toolbar's mode labels reflecting the focused pane's settings.
    if (focused?.scrollMode) this.toolbar.scrollMode = focused.scrollMode;
    if (focused?.mouseMode) this.toolbar.mouseMode = focused.mouseMode;
    // The same working map the recents dots read, handed to the Preview and to Exposé
    // so their tiles show each window's stoplight in their top-right corner. One map,
    // four surfaces (strip, sidebar list, preview, Exposé) — a window's light can
    // never say different things in two places.
    this.pip?.setWorking(workingById, workingSinceById, activityById);
    this.expose?.setWorking(workingById);
    // …and the same for the attention flashes: the sidebar's window rows and the
    // preview's thumbnails flash for exactly the windows the strip's tabs do. Between
    // them and the overflow arrow below, EVERY window that needs you is announced
    // somewhere, which is the whole point — five tabs could never promise that.
    if (this.sidebar) this.sidebar.alerts = alerts;
    this.pip?.setAlerts(alerts);
    // …and the "Last used" panel's tiles, which also re-read the walk's order here.
    this.lastUsedPanel?.refresh?.(workingById, workingSinceById, activityById, alerts);
    this._refreshOverflowAlerts();
    this.toolbar.previewWindow = this.hover?.windowId || '';
    // Preview button state: how many windows are queued, whether it's hidden, and
    // whether the FOCUSED pane's current window is one of them (so the add/remove
    // button can show it's already in the preview).
    this.toolbar.previewCount = this.pip?.count || 0;
    // Under a host's panelFull (full-panels.js) "hidden" is "the full-screen grid is
    // not open"; else the person's hidden flag.
    this.toolbar.previewHidden = !!(this.pip?.looksHidden ?? this.pip?.hidden);
    const focusSvc = this._focusedService();
    this.toolbar.previewHasFocused = focusSvc ? !!this.pip?.hasWindow(focusSvc.id) : !!(activeId && this.pip?.hasWindow(activeId));
    // The docked bar beside the terminal: the tray's "Pinned bar position" (touch).
    this.toolbar.pinnedBarEdge = this.pip?.barDocked ? (this.pip.edge || '') : '';
    if (!this.toolbar.pinnedBarEdge) this.toolbar.pinnedBarMenuOpen = false;
    // Tell the preview which window the focused pane shows, so a corner PiP box holding
    // that very window shrinks to a hint (it'd only duplicate what's already on
    // screen). Back to full size the instant the focused pane moves to another window.
    this.pip?.setFocusedWindow(activeId);
    // A service cover is the focused item: the sidebar's window rows are not current (as
    // under a focused capture), item 290. Hosted, a service the app shows in its own region draws
    // no cover here, yet it is what the view shows (hostShownItem): no window row is current either,
    // so a tap on one is a real pick that closes the service (user, 2026-12-20).
    if (this.sidebar) this.sidebar.focusedCover = sidebarCover(this.services?.hostShownItem?.(), focusedItem);
  }

  // ---- attention flashes -------------------------------------------------------

  // Run the alert state machine over EVERY (session, window) placement on the tmux
  // server and return the marked list.
  //
  // The universe is `layout.allWindows` — the server-wide directory that rides every
  // layout push (see pkg/tmux/types.go). It has to be the whole server, not the
  // strip: an alert that is only computed for windows the strip happens to be holding
  // is an alert you can only get for windows you were already watching, which is
  // precisely backwards.
  //
  // ACKNOWLEDGEMENT (`active`) is "some region is displaying this placement" — the
  // flash asks you to go and look at the window, and having it on screen IS having
  // looked. Scoped per PLACEMENT, not per window: a linked window watched through
  // session A says nothing about the tab you keep for it in session B, matching how
  // the strip has always treated the two as separate tabs.
  _markWorkAlerts(workingById) {
    // …with one exception: a region mid-reconnect is parked on whatever window the
    // fresh attach happened to land on, for the one poll before its restore hop takes
    // effect. Counting that as "you looked" let a reconnect cancel the flash of a
    // window you never saw — the same dismissal-by-accident the persisted registry
    // exists to prevent, arriving by a different route.
    const shown = new Set();
    for (const u of this.units) {
      const id = u.layout?.activeWindowId;
      if (id && id !== u._parkedWindowId) shown.add(WorkAlerts.keyOf(this.logicalSession(u), id));
    }
    const placements = [];
    const seen = new Set();
    for (const u of this.units) {
      for (const w of (u.layout?.allWindows || [])) {
        const key = WorkAlerts.keyOf(w.session, w.id);
        if (seen.has(key)) continue;       // every region carries the same directory
        seen.add(key);
        placements.push({
          id: w.id,
          session: w.session || '',
          index: w.index,
          name: w.name || 'bash',
          // The directory's own copy can be a refresh behind the map the dots read;
          // prefer the map so a flash can never disagree with the dot beside it.
          working: workingById.has(w.id) ? workingById.get(w.id) : (w.working || ''),
          active: shown.has(key),
        });
      }
    }
    // No directory yet (first paint, or a tmux error swallowed the listing): leave the
    // registry ALONE. Marking an empty universe would evict every live alert as
    // "gone", and the windows would then have to drop out of green a second time
    // before anyone heard about it again.
    if (!placements.length) return this._placements || [];
    return this.workAlerts.mark(placements);
  }

  // Recompute the strip's overflow arrow: the flashing windows that have no surface
  // of their own. A window is COVERED when it has a recents tab, sits in the preview,
  // or is on screen in a region — in each case something else is already flashing (or
  // simply visible) on its behalf.
  _refreshOverflowAlerts() {
    const covered = new Set();
    for (const e of (this.toolbar?.recent || [])) covered.add(e.id);
    for (const id of (this.pip?.windowIds?.() || [])) covered.add(id);
    for (const u of this.units) {
      const id = u.layout?.activeWindowId;
      if (id) covered.add(id);
    }
    this.overflowAlerts = hiddenAlerts(this._placements || [], covered);
    if (this.toolbar) this.toolbar.overflowAlerts = this.overflowAlerts;
  }

  // Click on the strip's overflow arrow: go and find the window it is flashing about.
  //
  // It deliberately does NOT switch to that window. It reuses the browse the whole app
  // already speaks — open the window list, PREVIEW the target in a region, leave the
  // commit to the user (Enter, or a click) — because the arrow's own claim is only
  // "something over here changed", and an arrow that hijacked your focused region to
  // prove it would be worse than the problem it solves. Escape restores exactly what
  // was on screen, like every other browse.
  revealOverflowAlert() {
    const target = this.overflowAlerts[0];   // most recently raised
    if (!target || !this.sidebar) return;
    this.sidebar.revealWindow(target.id, target.session);
  }

  // Navigate to a window from ANY switcher (toolbar recent-strip, Exposé tile):
  // change what the FOCUSED pane shows — the model's single navigation rule.
  //   1) Already shown by another pane -> go to THAT pane (see goToWindowIn).
  //   2) In the focused pane's own window list -> select it.
  //   3) In another session -> hop the pane there, then select. Safe for every
  //      pane: the backend switches only this pane's own tmux client and
  //      re-groups a split onto the target session (it never couples with the
  //      console or another pane). The two sends ride the same serialized ws,
  //      and the server's session switch refreshes its layout cache before the
  //      select resolves the window id — no timing gap, no setTimeout.
  goToWindow(id, session = '') {
    this.goToWindowIn(this.focusedUnit, id, session);
  }

  // goToWindow, but into an EXPLICIT region. The rule in (1) above — "the focused
  // pane is the one navigation target" — holds for every switcher the user drives
  // blind; committing a hover preview is the one case where the user has already
  // SEEN the window somewhere specific, so it switches there instead (and focuses
  // it, which makes it the navigation target from then on). Everything else routes
  // through goToWindow and lands on the focused region exactly as before.
  goToWindowIn(unit, id, session = '') {
    if (!id) return;
    // A pick aimed at the focused live view goes into the focused pane, which may
    // be a reader pane; a preview drawn in a reader pane names that pane.
    const pane = unit?.previewOf || (!unit || unit === this.focusedUnit ? this._focusedPane() : unit);
    if (this._isReaderPane(pane)) { this._windowIntoReaderPane(pane, id, session); return; }
    const u = pane;
    if (!u) return;
    // A window picked into a pane showing a service hides it there; it stays open (item 292).
    if (u.serviceCover) this.services.hide(u);
    // Hosted, the service is the app's region: it closes on a window picked in the page.
    else this.services?.closeHosted?.();
    // Any real navigation ends an in-progress browse. Reached from commit() this is
    // already a no-op (commit clears the preview before calling us); it matters for
    // the switchers that navigate outright — Exposé, ⌃⌥P/N, the MRU walk — which
    // must not leave a region stuck holding someone else's screen.
    this.hover.cancel();
    // Already on screen in ANOTHER view: the focus goes there, and nothing moves — the
    // view that throbbed while it was hovered (onHoverPreviewChange). Keyed on the
    // window ALONE, not the (session, window) placement: a linked window's two tiles
    // are the same screen, so honouring the session half would put identical content
    // in two views.
    const holder = this._unitShowing(id, u);
    // The other terminal's parked view holds it (not drawn): the two trade windows, so the
    // pick lands where the person is looking (other-terminal.js).
    if (isSwapPick({ holder: !!holder, parked: !!holder && this._isParked(holder) })) { this.moveWindowTo(u, id, session); return; }
    if (pickPlan({ holder: !!holder }) === 'focus') { this.focus(holder); holder.terminal?.focus(); return; }
    // Shown in another view (another app window): never twice (_pickInOtherView).
    if (this._shownWindowId(u) !== id && this._pickInOtherView(id, u)) return;
    this._putWindowIn(u, id, session, { focus: true, why: 'pick' });
    u.terminal?.focus();
  }

  // Put a window into a view's pane, whatever the pane shows now: a reader over a
  // live view gives way to it (the reader stays listed), a reader pane gets a live
  // view of it (_liveIn). focus: the pane takes the focus before it switches, as a
  // pick does; without it, the focus is left where it is (a tab's × moving a view on).
  _putWindowIn(pane, id, session = '', { focus = false, why = 'pick' } = {}) {
    if (!pane || !id) return null;
    if (this._isReaderPane(pane)) return this._liveIn(pane, id, session);
    // The window under a reader is only passed through on the way to `id`.
    this._passingThrough = pane.cover && this._shownWindowId(pane) !== id ? pane : null;
    try { this._showIn(pane, null); } finally { this._passingThrough = null; }
    if (focus && pane !== this.focusedUnit) this.focus(pane);
    this._placeWindowIn(pane, id, session, why);
    return pane;
  }

  // The window a picked session opens on in `unit`'s pane: { free, any } from
  // mru-order.js pickSessionWindow, over the windows the OTHER views show.
  sessionWindow(session, unit = this.focusedUnit) {
    const pane = !unit || unit === this.focusedUnit ? this._focusedPane() : unit;
    return pickSessionWindow({
      session,
      placements: this._placements || [],
      captures: this.captureCache.all('recent'),
      recents: this._recentWindows(),
      accessed: this.captureCache.accessed,
      occupied: this.occupiedWindowIds(this._isReaderPane(pane) ? null : pane),
    });
  }

  // A session picked (a session tab in the windows panel): the pane goes to one of
  // its windows BY NAME, as any window pick does — never "the session, on whatever
  // window tmux has current there", which could be the window another view already
  // shows and put it in two views at once. Every window of the session on screen
  // elsewhere: that is a pick of a window another view shows, and the focus goes
  // there (goToWindowIn). Returns false when nothing is known of the session's
  // windows yet; the caller then switches session bare.
  goToSession(unit, session) {
    const { free, any } = this.sessionWindow(session, unit);
    const pick = free || any;
    if (!pick) return false;
    this.goToWindowIn(unit, pick.id, session);
    return true;
  }

  // ←/→ through sessions in the windows panel: the same window a click would open,
  // but a browse — not a visit until the pane takes focus (see _onUnitLayout's
  // _suppressAccessIds). 'busy' when every window of the session is on screen
  // elsewhere (the browse steps past it); 'unknown' when nothing is known of it.
  browseSession(unit, session) {
    if (!unit || this._isReaderPane(this._focusedPane()) || unit.cover) return 'unknown';
    const { free, any } = this.sessionWindow(session, unit);
    if (!free) return any ? 'busy' : 'unknown';
    unit._suppressAccessIds.add(free.id);
    this._placeWindowIn(unit, free.id, session, 'step');
    return 'moved';
  }

  // A window picked into a reader pane: when another pane shows it the focus goes
  // there, as from any pane (goToWindowIn), unless the window was dropped on this
  // pane (named) — then the two trade places, as dropped windows do. Otherwise the
  // pane gets a live view of it, and the reader is kept.
  _windowIntoReaderPane(pane, id, session = '', { named = false } = {}) {
    this.hover.cancel();
    const holder = this._unitShowing(id, null);
    if (!holder && this._pickInOtherView(id, pane)) return;
    const plan = pickPlan({ holder: !!holder, named });
    if (plan === 'place') { this._putWindowIn(pane, id, session, { why: 'pick' }); return; }
    if (plan === 'trade') this._swapPanes(pane, holder);
    this.focus(holder);
    if (plan === 'trade') this._placeWindowIn(holder, id, session, 'pick');
    holder.terminal?.focus();
  }

  // Put a window on screen in ONE region: the hop-if-needed, claim, select sequence,
  // with no opinion about focus and no "somebody else has it" guard.
  //
  // Split out of goToWindowIn because moveWindowTo drives it for TWO regions in a row
  // (the exchange — see region-move.js), where both of those opinions are wrong: the
  // second region is the one giving a window up, so it must not steal focus, and the
  // window it is being handed is by definition one another region was just showing.
  // Returns false when the region is already on that view and nothing was sent.
  // `why`: a reason of window-move.js. On a shared session a move the page makes by itself
  // sends no select (a restore may still switch back to its session), and claims nothing.
  _placeWindowIn(u, id, session, why) {
    if (!u || !id) return false;
    // The session the pane is GOING to when a hop is in flight (its layout not back yet):
    // the server reads what follows against that session, so a window of the session the
    // layout still names needs a hop back (a quick flip back across sessions), or the
    // server refuses the select and the pane stays where the first hop went.
    const curSession = u._targetSession || this.logicalSession(u);
    // A target session that differs from the pane's current one means HOP there —
    // even if the pane is already on this window id (a window linked into two
    // sessions: switching from its session-A view to its session-B view is a real
    // navigation, not a no-op).
    const needHop = !!session && session !== curSession;
    // Already showing it here — unless a switch to ANOTHER window is still in flight (its
    // layout not back yet): then the layout's report is stale and `id` must be selected,
    // or the pane ends on the in-flight window (a quick flip back before the flip landed).
    const inFlight = !!u._targetWindowId && u._targetWindowId !== id;
    if (u.layout?.activeWindowId === id && !needHop && !inFlight) return false;
    // Mid-hop the layout's window list is the old session's: the target session's windows
    // are selected as they are (the server has the hop already).
    const listStale = !!u._targetSession && u._targetSession !== this.logicalSession(u);
    const inList = listStale || (u.layout?.windows || []).some(w => w.id === id);
    const select = mayMove({ move: 'select', why, shared: !!u.sharedSession });
    if (!select) {
      if (!needHop || !mayMove({ move: 'switch', why, shared: !!u.sharedSession })) return false;
      this._followIntoSession(u, session, why);
      return true;
    }
    if (needHop) {
      // Guard the hop's intermediate layouts: on the way it shows this window in the
      // session we're LEAVING, then the new session's current window, and neither
      // is a visit — see _onUnitLayout's _navSuppress handling.
      u._navSuppress = hopGuard(id, session);
      u.switchSessionAs(why, session);
    } else if (!inList) {
      if (!session || !u.layout || session === curSession) return false; // unreachable
      u._navSuppress = hopGuard(id, session);
      u.switchSessionAs(why, session);
    }
    // A deliberate navigation: the first-load adopt must not undo it (see _touchSplit).
    this._touchSplit();
    // Claim BOTH halves of the view we're switching to: the window (so no other pane
    // grabs it mid-flight) and the session (so a save mid-hop records where we're
    // going — see _viewOf).
    u._targetSession = session || curSession;
    u._targetWindowId = id;
    u.selectWindowAs(why, id);
    return true;
  }

  // Back into a shared session, on whatever window it shows now: no window is claimed. The
  // one it lands on counts as the restore's landing does (a visit).
  _followIntoSession(u, session, why) {
    u._targetSession = session;
    u._targetWindowId = null;
    u._navSuppress = null;
    u.switchSessionAs(why, session);
  }

  // The person closed a window or a session on this device (window-move.js ClosedHere).
  noteClosedHere({ window: id = '', session = '' } = {}) {
    this._closedHere ||= new ClosedHere();
    this._closedHere.note(session
      ? (this._placements || []).filter((p) => p.session === session).map((p) => p.id)
      : [id]);
  }

  _closeWhy(id) {
    return this._closedHere?.has(id) ? 'close' : 'repick';
  }

  // Keyboard nav across the recents strip: move to the VISUALLY adjacent entry
  // in the bar's stable left→right order (this.recentItems) — NOT the recency
  // ranking that decides which windows the bar holds. Anchors on the focused
  // pane's current window, skips entries another pane already shows (same rule as
  // the greyed toolbar tabs / goToWindow's guard), and wraps at both ends since
  // the strip is short (≤5). If the focused window isn't in the bar, prev picks
  // the last entry and next the first. dir = -1 (previous/left) or +1 (next/right).
  // Selection reuses goToWindow so it inherits all the pane-targeting logic.
  // Mirrors tmux's Ctrl-b p / Ctrl-b n over the toolbar's bounded window set.
  navigateRecents(dir) {
    // The TABS, not the durable strip: this walk is "the next tab along", and a stop
    // on a window that has no tab would read as a dropped keypress. The windows it
    // skips are the previewed ones, which are on screen already — and ⌃⌥L still walks
    // every window on the server, previewed or not.
    const list = this.visibleRecents();
    if (!list || !list.length) return;
    const focused = this.focusedUnit;
    const occupied = this.occupiedWindowIds(focused);
    const selectable = list.filter(e => kindOf(e) !== KIND.WINDOW || !occupied.has(e.id));
    if (!selectable.length) return;
    // Anchor on the entry for exactly what the focused view shows — the (window,
    // session), so stepping walks past a linked window's OTHER-session tab rather than
    // sticking; or the reader or mark it shows.
    const shown = this.focusedItem();
    const isActive = (e) => sameItem(e, shown);
    const idx = selectable.findIndex(isActive);
    const next = idx === -1
      ? selectable[dir > 0 ? 0 : selectable.length - 1]
      : selectable[(idx + dir + selectable.length) % selectable.length];
    if (!next || isActive(next)) return;
    if (kindOf(next) === KIND.WINDOW) this.goToWindow(next.id, next.session);
    else this.pickItem(next);
  }

  // Keyboard nav across the focused pane's OWN tmux window list (⌃⌥⇧N / ⌃⌥⇧P, and
  // ⌘⌥⇧N/P on a Mac) — the direct analogue of tmux's next-window / previous-window.
  // It walks EVERY window of the session that pane is attached to, in tmux's index
  // order (the same order the sidebar lists), and never leaves that session. That
  // is what makes it worth its own key next to navigateRecents, which walks the ≤5
  // hand-ordered strip and will happily hop sessions.
  // Windows another region already shows are skipped, not landed on (occupiedWindowIds,
  // the one rule every switcher shares — two panes on one window would just mirror),
  // and the walk wraps at both ends exactly like tmux's. If the pane's current
  // window somehow isn't in the list, next starts at the first entry and previous
  // at the last. dir = -1 (previous) or +1 (next).
  navigateWindows(dir) {
    const focused = this.focusedUnit;
    const windows = focused?.layout?.windows || [];
    if (!windows.length) return;
    const activeId = focused.layout?.activeWindowId;
    const occupied = this.occupiedWindowIds(focused);
    const found = windows.findIndex(w => w.id === activeId);
    // Start one step BEFORE the first candidate so the loop's first advance lands on it.
    let i = found === -1 ? (dir > 0 ? -1 : 0) : found;
    for (let n = 0; n < windows.length; n++) {
      i = ((i + dir) % windows.length + windows.length) % windows.length;
      const cand = windows[i];
      if (!cand || cand.id === activeId) continue;   // wrapped back to where we started
      if (occupied.has(cand.id)) continue;           // already on screen in another region
      this.goToWindow(cand.id, this.logicalSession(focused));
      return;
    }
    // Every other window in this session is occupied — nothing to move to.
  }

  // Ctrl+Alt+L recent-window cycle — the "hold the chord and tap L" MRU walker,
  // like alt-tab. ONE tap flips straight to the last window (committed on release,
  // below); a SECOND tap in the same hold opens the switcher bar instead, which only
  // previews and ends on Enter / Escape (_stepMruSwitcher). Distinct from navigateRecents (the ≤5 stable strip on P/N): this
  // walks the FULL access history newest→oldest. The order is SNAPSHOTTED when a
  // cycle starts and reused until the chord is released (_endMruCycle): each hop
  // really switches tmux — which re-ranks recency — so re-reading the order mid-walk
  // would make it squirm under you. dir = +1 forward (older), -1 backward (Shift+L).
  //
  // The ranking itself lives in mru-order.js. It used to be built here from
  // captureCache.all('recent') alone, which meant the chord did NOTHING for the first
  // few seconds after a browser reload with the sidebar collapsed: nothing was
  // requesting captures, so there were no candidates to rank (the recency map itself
  // reloads fine — it rides @ttg_state). The candidate set is now the server-wide
  // window directory, which arrives with every layout push whether or not anything is
  // capturing. See mru-order.js.
  //
  // Windows other views show are stops on the walk too, and landing on one moves the
  // FOCUS to that view rather than pulling the window into this one. Moving the focus
  // between views is no visit (item 188: focus() records only what a view shows that is
  // not yet a visit of it), so the walk is the windows the views were switched between.
  // Anything not on screen loads into the view the walk started in (c.unit), which takes
  // the focus back.
  //
  // `keep` (the host's quick flip, hostLastUsedStep): a filter on the stops after the
  // first, applied when a walk starts. Answers false when there is nowhere to go.
  // `current` (the host's quick flip): the window the walk starts from when the view's
  // own report may lag (a switch asked for and not landed yet; _hostCurrent).
  navigateMru(dir, { keep = null, current = null } = {}) {
    const focused = this.focusedUnit;
    if (!focused) return false;
    // The chord pressed while a host's quick flip is open: that flip is committed first.
    if (this._mruCycle?.host) this._endHostLastUsed('commit');
    if (!this._mruCycle) {
      // Readers and marks you have looked at are stops too (view-item.js), on the
      // same recency scale. With a reader focused, IT is where the walk starts.
      let { order, onItem } = this.mruWalkOrder(focused, current);
      if (typeof keep === 'function') order = order.filter((e, i) => i === 0 || keep(e));
      // Fewer than two stops means there is nowhere to go — no layout has landed yet,
      // or this really is the only window. Either way, do nothing rather than
      // "cycling" back into the window we are already in.
      if (order.length < 2) return false;
      this._mruCycle = {
        order, pos: 0, unit: focused, last: null, taps: 0, ui: false,
        origin: onItem || { id: current || focused.layout?.activeWindowId, session: this.logicalSession(focused) },
      };
    }
    const c = this._mruCycle;
    c.taps++;
    // A SECOND tap within the same hold is a search, not a flip: open the switcher
    // bar, which previews instead of switching and waits for Enter / Escape.
    if (c.ui || c.taps >= 2) { this._stepMruSwitcher(dir); return true; }
    c.pos = (c.pos + dir + c.order.length) % c.order.length;
    const t = c.order[c.pos];
    if (t && kindOf(t) !== KIND.WINDOW) {
      // A reader or a mark: shown in the view the walk started in (or focused where
      // another view shows it), quietly, as a window hop is.
      c.last = t;
      if (this.units.includes(c.unit) && c.unit !== this.focusedUnit) this.focus(c.unit, { quiet: true });
      this.hover.cancel();
      this._showItemQuiet(t);
      return true;
    }
    if (t) {
      c.last = t;
      // DEFER the recency commit until the chord is released: each hop only PREVIEWS
      // the window (like arrow-browsing the sidebar), so mid-walk hops don't re-rank
      // recency and make the order squirm under you. Suppress this hop's access-note
      // (and focus quietly); the window we finally land on is committed once in
      // _endMruCycle.
      let holder = this.units.includes(c.unit) ? this._unitShowing(t.id, c.unit) : null;
      // A window the hidden other terminal holds is not on screen: it comes here (goToWindowIn trades).
      if (holder && this._isParked(holder)) holder = null;
      if (holder) {
        c.landed = holder;
        this.hover.cancel();
        this.focus(holder, { quiet: true });
        return true;
      }
      if (!this.units.includes(c.unit)) c.unit = this.focusedUnit;
      c.landed = c.unit;
      if (c.unit !== this.focusedUnit) this.focus(c.unit, { quiet: true });
      c.unit._suppressAccessIds.add(t.id);
      (c.unit._suppressOwner ||= new Map()).set(t.id, c);
      this.goToWindowIn(c.unit, t.id, t.session);
      // A focused reader pane got a live view for the window: the walk goes on there.
      if (this.focusedUnit !== c.unit) c.unit = c.landed = this.focusedUnit;
    }
    return true;
  }

  // The ⌃⌥L walk's order, newest first, the focused view's window (or reader) pinned
  // first: the one place it is built, for the chord, its switcher bar and the panel
  // region's "Last used" panel (last-used.js). { order, onItem }: onItem is the
  // reader the focused view shows, when it shows one.
  //
  // `current`: the window to pin first instead of the one the view's last layout reports
  // (the host's quick flip, whose switches may not have landed yet).
  // A service the app shows in its own region (no cover here) is what the view shows: the walk
  // starts from it, so the flip goes back to the window under it (item 292).
  mruWalkOrder(focused = this.focusedUnit, current = null) {
    if (!focused) return { order: [], onItem: null };
    const shown = this.services?.hostShownItem?.() || this.focusedItem();
    const onItem = shown && kindOf(shown) !== KIND.WINDOW ? shown : null;
    const windows = buildMruOrder({
      placements: this._placements || [],
      captures: this.captureCache.all('recent'),
      recents: this._recentWindows(),
      accessed: this.captureCache.accessed,
      currentId: onItem ? '' : (current || focused.layout?.activeWindowId),
      currentSession: this.logicalSession(focused),
    });
    const order = mergeViewItems(
      windows, this._otherItems().filter((e) => remembers(e, 'mru')),
      (id) => this.captureCache.recencyOf(id), onItem,
    );
    return { order, onItem };
  }

  // The "Last used" panel (components/last-used-panel.js): made the first time a panel
  // region shows it (panel-host.js) or the host bridge's setLastUsed opens it as an
  // overlay, never in a plain browser.
  ensureLastUsedPanel() {
    if (!this.lastUsedPanel) {
      const el = document.createElement('tmuxtogo-last-used');
      el.cache = this.captureCache;
      el.manager = this;
      el.home = this.container;
      this.lastUsedPanel = el;
    }
    return this.lastUsedPanel;
  }

  // Its tiles: the walk's windows and captures (last-used.js lastUsedStops), each window
  // labelled from the same sources, in the same order, as the switcher bar's boxes
  // (_mruItem); a capture as "Capture of <session>:<index> <name> · <time>" with the
  // reader's ≣ for its index (kind 'capture'). A capture no longer held is left out.
  // `order`: another walk to label (the host's quick flip's snapshot), else the live one.
  lastUsedWindows(order = null) {
    return lastUsedStops(order || this.mruWalkOrder().order).map((e) => {
      if (isCaptureStop(e)) return this._lastUsedCapture(e.id);
      if (isServiceStop(e)) {
        const s = this.services?.info(e);
        return s ? { id: e.id, session: '', kind: KIND.INSTANCE, index: kindTraits(KIND.INSTANCE).glyph, name: s.name } : null;
      }
      const live = (this.focusedUnit?.layout?.windows || []).find((w) => w.id === e.id);
      const dir = (this._placements || []).find((p) => p.id === e.id && (!e.session || p.session === e.session))
        || (this._placements || []).find((p) => p.id === e.id);
      const cap = this.captureCache.get(e.id);
      const name = live?.name || dir?.name || cap?.name || 'bash';
      return { id: e.id, session: e.session, name, index: live?.index ?? dir?.index ?? cap?.index };
    }).filter(Boolean);
  }

  // A capture's Last used tile entry, or null when this page no longer holds it.
  _lastUsedCapture(key) {
    const r = this._captureByKey(key);
    if (!r) return null;
    const dir = (this._placements || []).filter((p) => p.id === r.windowId);
    const live = this.units.map((u) => (u.layout?.windows || []).find((w) => w.id === r.windowId)).find(Boolean);
    const place = dir.find((p) => r.title && String(r.title).startsWith(`${p.session} — `)) || dir[0];
    const name = captureTileName({
      session: place?.session || '', index: live?.index ?? place?.index, name: live?.name || place?.name || '',
      title: r.title, at: r.capturedAt || r._restoreAt || 0, label: this.captureName(r),
    });
    return {
      id: key, session: '', kind: KIND.CAPTURE, index: kindTraits(KIND.CAPTURE).glyph, name,
      windowId: r.windowId, at: r.capturedAt || r._restoreAt || 0, rows: r.rowCount || 0,
    };
  }

  // A tap on a "Last used" tile: the switcher bar's pick (_commitMruSwitcher), from
  // the focused view — a window another view shows focuses that view; anything else
  // comes to the focused view through the shared preview's commit, which records the
  // access, so the walk (and the panel) re-rank.
  //
  // A capture's tile reopens that capture view in the focused view (as its row in the
  // Captures panel does, a visit), or focuses the view already showing it. One deleted
  // meanwhile is dropped from the list instead.
  selectLastUsed(id, session = '') {
    const unit = this.focusedUnit;
    if (!id || !unit) return;
    if (isServiceStop({ id })) {
      this.hover.cancel();
      this.pickItem({ kind: KIND.INSTANCE, id, session: '', name: this.services?.instanceOf?.({ kind: KIND.INSTANCE, id })?.name || '' });
      return;
    }
    if (isCaptureStop({ id })) {
      const item = { kind: KIND.CAPTURE, id };
      if (!this._itemLive(item)) { this.hover.cancel(); this.lastUsedPanel?.refreshOrder?.(true); return; }
      this.hover.cancel();
      const view = this._viewsShowing(item)[0];
      if (view && view !== this.focusedView && !this._markPreview) { this.focus(view); return; }
      this.pickItem(item);
      return;
    }
    const holder = this._unitShowing(id, unit);
    if (holder && !this._isParked(holder)) { this.hover.cancel(); this.focus(holder); return; }
    if (!holder && this._shownWindowId(unit) !== id && this._pickInOtherView(id, unit)) return;
    this.hover.commit(id, session);
  }

  // ---- the host's quick flip (bridge command lastUsedStep, feature lastUsedStep) ----
  //
  // A host's own Last used button doing what the ⌃⌥L chord does, the host keeping the
  // time (README § Host bridge, "Last used as a quick flip"; the arithmetic is
  // last-used.js stepIndex / stepOrder):
  //
  //   { back: 1 }       the flip: straight to the previous window, as the chord's first
  //                     tap (navigateMru), its access held back until the commit;
  //   { back: 2 }       a second tap: the Last used overlay opens as the picker with the
  //                     third most recent window highlighted (index 2 of its order);
  //   { back: n }       the highlight at index n; { back: 'next' } one further (wrapping);
  //   { commit: true }  the taps stopped: the highlighted window is selected (recorded as
  //                     a visit; the window the flip passed through is not), or, with no
  //                     picker, the flip is recorded — so the next flip comes back;
  //   { cancel: true }  the picker closes and the view stays where the flip landed (which
  //                     is then recorded, as a commit of the flip alone).
  //   { revert: true }  (feature lastUsedRevert) a second tap of the SAME sequence while its
  //                     flip is still open (the host has not committed it): the view goes
  //                     back to where the sequence started, and the Last used overlay opens
  //                     as the picker in the order from before the flip, the window the flip
  //                     went to highlighted (_hostRevert). Its ends: a tile tap selects and
  //                     records that window; Escape, the scrim, the host's cancel, the view
  //                     closing it, or a newer sequence leave the view on the origin and
  //                     record nothing. No idle commit picks from it.
  //
  // Stepping only moves the highlight: nothing is switched or recorded until the commit.
  // Windows other views show are no stops (one view per window); readers and marks are
  // not either (the picker shows windows). A tile tap while stepping is the pick; Escape
  // or a tap on the scrim is a cancel. Answers false when there is nowhere to go or for
  // a malformed argument.
  //
  // GENERATIONS (`seq`, a whole number the host raises for each new sequence of taps and
  // sends with every step of it; last-used.js hostStepGate): a step of a sequence older
  // than the newest seen, or of one that has ended, is refused (false) and changes
  // nothing — so a late or repeated message can never close or move the picker of a
  // newer sequence. A newer sequence's first step commits an older one still open (its
  // commit never came). A second flip of the same sequence is a repeat: ignored. Steps
  // without `seq` (a host from before it) are taken as they come.
  //
  // INDEPENDENT OF RENDERING: the walk starts from the window the view was last SENT to
  // (_hostCurrent), not from the last layout, so a flip made while the previous one is
  // still landing walks from where that one is going; the picker's order is captured at
  // the first tap and held; the picker closes only on a commit, a cancel, a tile tap,
  // Escape / the scrim, or the page's idle commit — never because a switch landed.
  hostLastUsedStep(args) {
    if (!args || typeof args !== 'object') return false;
    const kind = args.commit === true ? 'commit' : args.cancel === true ? 'cancel'
      : args.revert === true ? 'revert'
        : args.back === 1 ? 'flip'
          : (args.back === 'next' || (Number.isInteger(args.back) && args.back >= 2)) ? 'step' : '';
    if (!kind) return false;
    const open = this._mruCycle?.host ? this._mruCycle : null;
    const gate = hostStepGate({
      seq: args.seq, kind, newest: this._hostSeq || 0, ended: this._hostEnded || 0, open: !!open, openSeq: open ? (open.seq ?? null) : null,
      picker: !!open?.picker,
    });
    const stale = gate.action === 'refuse';
    if (stale) return false;
    if (gate.newest !== undefined) this._hostSeq = gate.newest;
    if (gate.commitOpen && open) this._endHostLastUsed('commit');
    if (gate.action === 'repeat') return true;
    const seq = Number.isInteger(args.seq) ? args.seq : null;
    if (kind === 'commit') return this._endHostLastUsed('commit');
    if (kind === 'cancel') return this._endHostLastUsed('cancel');
    if (kind === 'flip') return this._hostFlip(seq);
    if (kind === 'revert') return this._hostRevert();
    return this._hostStep(args.back, seq);
  }

  // The second tap's picker, reverted (feature lastUsedRevert; last-used.js hostEndPlan): the
  // open flip's view goes back, quietly, to where the sequence started, and the Last used
  // overlay opens over it with the flip's snapshot in its own order (the origin first, as the
  // order stood before the flip), the window the flip went to highlighted. The window the flip
  // passed through is still held out of the visits (navigateMru suppressed it; its release at
  // the end holds it HOST_TRANSIT_MS). Nothing is recorded here: the sequence's end records,
  // or not (_endHostLastUsed). False when no flip of this sequence is open or the overlay
  // cannot open (the flip then stays open for the host's commit).
  _hostRevert() {
    const c = this._mruCycle;
    if (!c?.host || c.picker || !c.last) return false;
    const el = typeof this.ensureLastUsedPanel === 'function' ? this.ensureLastUsedPanel() : null;
    if (!el?.showOverlay) return false;
    const wins = lastUsedStops(c.order).filter((e, i) => i === 0 || this._hostKeeps(e));
    const list = this.lastUsedWindows(stepOrder(wins, ''));
    if (list.length < 2) return false;
    // Back to the origin, as the chord's switcher takes its first hop back (_stepMruSwitcher).
    if (!this.units.includes(c.unit)) c.unit = this.focusedUnit;
    if (c.unit !== this.focusedUnit) this.focus(c.unit, { quiet: true });
    this._restoreMruOrigin(c);
    if (c.origin?.id && kindOf(c.origin) === KIND.WINDOW) this._aimHost(c.unit, c.origin.id);
    c.passed = c.last;
    c.last = null;
    c.landed = null;
    clearTimeout(c.idle);
    c.list = list;
    c.pick = REVERT_HIGHLIGHT % list.length;
    c.picker = true;
    c.revert = true;
    el.showOverlay({ order: c.list });
    el.stepHighlight?.(c.list[c.pick]?.id || '');
    return true;
  }

  // The window a host's walk starts from: the one the focused view was last sent to by a
  // host's flip or pick while that switch has not landed (HOST_AIM_MS at most), else the
  // window it claims (an in-flight switch included), else the one its layout reports.
  _hostCurrent(unit) {
    const aim = this._hostAim;
    if (aim && aim.unit === unit && Date.now() - aim.at < HOST_AIM_MS && (this._placements || []).some((p) => p.id === aim.id)) {
      if (unit.layout?.activeWindowId !== aim.id) return aim.id;
    }
    this._hostAim = null;
    return this._shownWindowId(unit) || unit?.layout?.activeWindowId || '';
  }

  _aimHost(unit, id) {
    if (unit && id) this._hostAim = { unit, id, at: Date.now() };
  }

  // The stops a host's flip or step may land on: windows no other view shows, and
  // captures (item 181: the Last used list holds captures, so its quick flip walks
  // them too). Marks are no stops (the picker shows no marks).
  _hostKeeps(e) {
    if (!e) return false;
    if (kindOf(e) === KIND.CAPTURE || (!e.kind && isCaptureStop(e))) return this._itemLive({ kind: KIND.CAPTURE, id: e.id });
    if (kindOf(e) === KIND.INSTANCE) return !!this.services?.launcher && this._itemLive(e);
    return kindOf(e) === KIND.WINDOW && !e.id.includes(':') && !this._otherViews?.has(e.id);
  }

  _hostFlip(seq = null) {
    // A flip still open (its commit not here yet) is committed first, so each flip
    // starts from where the last one landed; a chord walk or switcher bar ends too.
    const open = this._mruCycle;
    if (open?.host) this._endHostLastUsed('commit');
    else if (open?.ui) this._abortMruSwitcher();
    else if (open) this._endMruCycle();
    // A Last used picker the person opened (setLastUsed) gives way to the flip.
    if (this.lastUsedPanel?.overlayOpen) this.lastUsedPanel.hide();
    const focused = this.focusedUnit;
    if (!focused) return false;
    const current = this._hostCurrent(focused);
    if (!this.navigateMru(+1, { keep: (e) => this._hostKeeps(e), current })) return false;
    const c = this._mruCycle;
    if (!c) return false;
    c.host = true;
    c.seq = seq;
    if (c.last && kindOf(c.last) === KIND.WINDOW) this._aimHost(c.landed || c.unit, c.last.id);
    this._armHostStep(c);
    return true;
  }

  _hostStep(back, seq = null) {
    let c = this._mruCycle;
    if (!c?.host || (seq != null && c.seq !== seq)) {
      // No flip open (it was committed, or the host never sent one): the picker opens
      // from where the view is, nothing switched.
      if (c?.host) this._endHostLastUsed('commit');
      else if (c?.ui) this._abortMruSwitcher();
      else if (c) this._endMruCycle();
      const focused = this.focusedUnit;
      if (!focused) return false;
      const current = this._hostCurrent(focused);
      c = this._mruCycle = {
        order: [], pos: 0, unit: focused, last: null, taps: 1, ui: false, host: true, seq,
        current, origin: { id: current, session: this.logicalSession(focused) },
      };
    }
    const el = typeof this.ensureLastUsedPanel === 'function' ? this.ensureLastUsedPanel() : null;
    if (!el?.showOverlay) { this._endHostLastUsed('cancel'); return false; }
    if (!c.picker) {
      // The picker's order: the flip's snapshot seen from where it landed, else the walk
      // from here; windows only, none another view shows. Held while stepping.
      const landed = c.last && this._hostKeeps(c.last) ? c.last.id : '';
      const walk = c.last ? c.order : this.mruWalkOrder(this.focusedUnit, c.current || null).order;
      const wins = lastUsedStops(walk).filter((e, i) => i === 0 || this._hostKeeps(e));
      c.list = this.lastUsedWindows(stepOrder(wins, landed));
      if (c.list.length < 2) { this._endHostLastUsed('cancel'); return false; }
      c.pick = -1;
      c.picker = true;
      el.showOverlay({ order: c.list });
    }
    c.pick = stepIndex(back, c.pick, c.list.length);
    el.stepHighlight?.(c.list[c.pick]?.id || '');
    // A picker that is up stays up until the person picks, cancels or the host commits:
    // no idle commit closes it (user, 2026-11-17: the previews are there to choose from).
    clearTimeout(c.idle);
    return true;
  }

  // The page's own commit when the host goes quiet after a flip (HOST_STEP_IDLE_MS), so a
  // host gone mid-flip leaves it recorded. Never while a picker is up.
  _armHostStep(c) {
    clearTimeout(c.idle);
    c.idle = setTimeout(() => { if (this._mruCycle === c && hostIdleCommits(c)) this._endHostLastUsed('commit'); }, HOST_STEP_IDLE_MS);
  }

  // End a host's quick flip: 'commit' selects the highlighted window (a picker) or
  // records the flip; 'cancel' closes the picker and records the flip. The reverted picker
  // (_hostRevert) records only the person's pick: any other end leaves the view on the
  // origin with nothing recorded (last-used.js hostEndPlan). False with no flip open.
  // `picked`: the end is the person's tile tap (pickHostLastUsed).
  _endHostLastUsed(mode, { picked = false } = {}) {
    const c = this._mruCycle;
    if (!c?.host) return false;
    clearTimeout(c.idle);
    this._mruCycle = null;   // first: the overlay's close hook then sees no flip open
    if (Number.isInteger(c.seq)) this._hostEnded = Math.max(this._hostEnded || 0, c.seq);
    const landed = c.last && (kindOf(c.last) === KIND.WINDOW || kindOf(c.last) === KIND.CAPTURE) ? c.last.id : '';
    if (c.picker) {
      c.picker = false;
      const t = mode === 'commit' ? c.list?.[c.pick] : null;
      if (this.lastUsedPanel?.overlayOpen) this.lastUsedPanel.hide();
      const here = landed || c.current || this._shownWindowId(c.unit) || '';
      const plan = hostEndPlan({ mode, picker: true, revert: !!c.revert, picked, pickId: t?.id || '', here });
      if (plan.nothing) {
        // The reverted picker closed without a pick: the view is on the origin, and nothing
        // is a visit (the window the flip passed through stays held HOST_TRANSIT_MS).
        this._releaseMruSuppress(c, null, HOST_TRANSIT_MS);
        return true;
      }
      if (plan.select) {
        // Another window picked: the one the flip passed through is never a visit, even
        // when its switch lands after this one was asked for (held HOST_TRANSIT_MS); the
        // pick's own landing is (its id is no longer held back).
        this._releaseMruSuppress(c, t.id, HOST_TRANSIT_MS);
        this.selectLastUsed(t.id, t.session || '');
        this._aimHost(this.focusedUnit, t.id);
        return true;
      }
    }
    // Where the flip landed is the visit (as the chord's release records it).
    this._endMruCycle(c);
    return true;
  }

  // A tile tapped in the Last used overlay while a host steps through it: the pick.
  // False when no step is open (the tile's ordinary select then runs).
  pickHostLastUsed(id, session = '') {
    const c = this._mruCycle;
    if (!c?.host || !c.picker || !id) return false;
    let i = (c.list || []).findIndex((e) => e.id === id);
    if (i < 0) { c.list.push({ id, session }); i = c.list.length - 1; }
    c.pick = i;
    return this._endHostLastUsed('commit', { picked: true });
  }

  // The Last used overlay closed by itself (Escape, the scrim, Exposé opening, a panel
  // region coming) while a host stepped through it: a cancel.
  hostLastUsedClosed() {
    const c = this._mruCycle;
    if (!c?.host || !c.picker) return;
    c.picker = false;
    this._endHostLastUsed('cancel');
  }

  // End the held-chord MRU walk (Ctrl/Alt keyup or window blur). Commit the window
  // we actually LANDED on as a single access now — the per-hop notes were suppressed
  // while cycling (see navigateMru), mirroring how sidebar browsing commits on
  // release, not on every step. The next chord then starts a fresh, correctly-ranked
  // walk (so tapping again toggles back to where you came from).
  //
  // `given`: a host quick flip's cycle, already taken off _mruCycle (_endHostLastUsed).
  _endMruCycle(given = null) {
    const c = given || this._mruCycle;
    // The switcher bar outlives the chord: it ends on Enter / Escape, not on release;
    // a host's step picker ends on the host's commit or cancel.
    if (c?.ui || (!given && c?.host)) return;
    if (this._mruCycle === c) this._mruCycle = null;
    if (!c || !c.last) return;
    // A reader or a mark: what the focused view shows now is the visit.
    if (kindOf(c.last) !== KIND.WINDOW) {
      this._releaseMruSuppress(c, null);
      const shown = this.focusedItem();
      this.noteItemAccess(sameItem(shown, c.last) ? shown : c.last);
      return;
    }
    // The view the walk ended in: the start view, or the one whose window it landed on.
    const unit = [c.landed, c.unit, this.focusedUnit].find((u) => u && this.units.includes(u));
    if (!unit) return;
    const t = c.last;
    this._releaseMruSuppress(c, t.id);
    unit._accessSeenId = t.id;   // it's the shown window now; keep the layout path from re-noting
    const cap = this.captureCache.get(t.id);
    // Label the new strip entry from the pane's live window list, then the capture,
    // then the window DIRECTORY — the last of which is the only source that covers a
    // window in a session this pane isn't attached to when nothing has captured it.
    // That is the same gap that used to make the walk itself come up empty after a
    // reload; without it the tab lands in the strip labelled 'bash'. (Deliberately
    // not _metaFor: its 'bash' placeholder is always truthy and would swallow both
    // fallbacks.)
    const live = (unit.layout?.windows || []).find((w) => w.id === t.id);
    const dir = (this._placements || []).find(
      (p) => p.id === t.id && (!t.session || p.session === t.session),
    ) || (this._placements || []).find((p) => p.id === t.id);
    this.noteAccess(t.id, {
      index: live?.index ?? cap?.index ?? dir?.index,
      name: live?.name || cap?.name || dir?.name || 'bash',
      session: t.session || this.logicalSession(unit) || '',
    });
  }

  // Drop the walk's per-hop access suppressions. Rapid taps are coalesced by the 500ms
  // layout poll, so a skipped hop never lands and its entry would otherwise sit in the
  // set forever — silently swallowing the access note the next time that window is
  // genuinely visited. But a hop whose layout push is still in flight WILL land, and
  // unsuppressing it now would record it as the newest visit, ranking it above the
  // window the walk ended on. So only `keepId` (the landing, which is about to be
  // recorded) is released at once; the rest go after the in-flight pushes have had
  // time to arrive.
  //
  // `holdMs`: how long the others stay suppressed (a host's quick flip that ends on
  // another window holds the window it passed through for HOST_TRANSIT_MS: on a phone
  // its switch can land seconds late, and landing must still not make it a visit). An
  // id a later walk suppressed again is left to that walk.
  _releaseMruSuppress(c, keepId, holdMs = 1500) {
    const set = c.unit?._suppressAccessIds;
    if (!set) return;
    const owner = c.unit._suppressOwner;
    if (keepId) { set.delete(keepId); owner?.delete(keepId); }
    const ids = c.order.map((e) => e.id).filter((id) => id !== keepId);
    setTimeout(() => {
      for (const id of ids) {
        const by = owner?.get(id);
        if (by && by !== c) continue;
        set.delete(id);
        owner?.delete(id);
      }
    }, holdMs);
  }

  // The switcher bar's step: open it on the walk's second tap, then move the
  // selection and preview the selected window in the view the walk started in.
  _stepMruSwitcher(dir) {
    const c = this._mruCycle;
    if (!c) return;
    if (!c.ui) {
      c.ui = true;
      // The first tap really switched (that is what makes a single tap instant). Take
      // it back, quietly, so the view shows where the walk started again and every
      // stop from here on is only a preview — Escape then has nothing to undo.
      if (!this.units.includes(c.unit)) c.unit = this.focusedUnit;
      if (c.unit !== this.focusedUnit) this.focus(c.unit, { quiet: true });
      if (c.last) this._restoreMruOrigin(c);
      c.last = null;
      this.mruSwitcher.items = c.order.map((e) => this._mruItem(e));
      this._placeMruSwitcher(c.unit);
      this.mruSwitcher.open = true;
      window.addEventListener('pointerdown', this._onMruPointerDown, true);
    }
    c.pos = (c.pos + dir + c.order.length) % c.order.length;
    this.mruSwitcher.pos = c.pos;
    const t = c.order[c.pos];
    // Back on the start: nothing to preview, the view already shows it.
    if (c.pos === 0 || !t) { this.endItemPreview(); this.hover.cancel(); }
    else this.previewItem(t, { source: SOURCE.SWITCHER, unit: kindOf(t) === KIND.WINDOW ? c.unit : null });
  }

  // Centre the bar on the view it previews in, not on the page: with the sidebar
  // open, or the view one of several splits, the page's middle is off to one side.
  _placeMruSwitcher(unit) {
    const r = unit?.region?.getBoundingClientRect();
    const st = this.mruSwitcher.style;
    if (!r || !r.width) { ['--mru-cx', '--mru-cy', '--mru-max-w'].forEach((v) => st.removeProperty(v)); return; }
    st.setProperty('--mru-cx', `${r.left + r.width / 2}px`);
    st.setProperty('--mru-cy', `${r.top + r.height / 2}px`);
    st.setProperty('--mru-max-w', `${Math.max(120, r.width - 32)}px`);
  }

  // Put back what the walk's first tap showed: the window, reader or mark it started on.
  _restoreMruOrigin(c) {
    const o = c.origin;
    if (!o?.id) return;
    // A reader the first tap put over the view goes (goToWindowIn shows the window), and so does
    // a service the app's region shows over it (the flip went onto one): the window under it is
    // not what is on screen.
    if (kindOf(o) === KIND.WINDOW && this._shownWindowId(c.unit) === o.id && !c.unit.cover
      && !this.services?.hostShownInstance?.()) return;
    this._showItemQuiet(o, c.unit);
  }

  // A box's label: the window's name from the pane's own list, the window directory,
  // or a capture, in that order (the same sources _endMruCycle labels a strip tab from).
  _mruItem(e) {
    if (kindOf(e) !== KIND.WINDOW) {
      return { id: e.id, session: '', kind: kindOf(e), glyph: kindTraits(kindOf(e)).glyph, name: e.name, title: itemTitle(e) };
    }
    const live = (this.focusedUnit?.layout?.windows || []).find((w) => w.id === e.id);
    const dir = (this._placements || []).find((p) => p.id === e.id && (!e.session || p.session === e.session))
      || (this._placements || []).find((p) => p.id === e.id);
    const cap = this.captureCache.get(e.id);
    const index = live?.index ?? dir?.index ?? cap?.index;
    const name = live?.name || dir?.name || cap?.name || 'bash';
    return { id: e.id, session: e.session, name, title: windowTitle(e.session, index, name) };
  }

  // Enter, or a click on a box: switch to the selected window (or the clicked one) for
  // real. Goes through the ordinary navigation path, so the access is recorded and the
  // window moves to the front of the order — the next single tap flips straight back
  // to where the walk started.
  _commitMruSwitcher(index = null) {
    const c = this._mruCycle;
    if (!c?.ui) return;
    if (index != null) c.pos = index;
    const t = c.order[c.pos];
    this._closeMruSwitcher();
    if (!t || c.pos === 0) { this.endItemPreview(); this.hover.cancel(); this._releaseMruSuppress(c, null); return; }
    this._releaseMruSuppress(c, t.id);
    if (kindOf(t) !== KIND.WINDOW) { this.pickItem(t); return; }
    // Shown in another view: focus that view, as a single tap onto it would.
    const holder = this.units.includes(c.unit) ? this._unitShowing(t.id, c.unit) : null;
    if (holder && !this._isParked(holder)) { this.hover.cancel(); this.focus(holder); return; }
    if (this.units.includes(c.unit) && c.unit !== this.focusedUnit) this.focus(c.unit, { quiet: true });
    this.hover.commit(t.id, t.session);
  }

  // Escape, a click outside the bar, or the page losing focus: put the view back.
  _abortMruSwitcher() {
    const c = this._mruCycle;
    if (!c?.ui) return;
    this._closeMruSwitcher();
    this.endItemPreview();
    this.hover.cancel();
    this._releaseMruSuppress(c, null);
  }

  _closeMruSwitcher() {
    this._mruCycle = null;
    this.mruSwitcher.open = false;
    window.removeEventListener('pointerdown', this._onMruPointerDown, true);
  }

  _onMruPointerDown = (ev) => {
    if (!ev.composedPath().includes(this.mruSwitcher)) this._abortMruSwitcher();
  };

  // While the bar is open it owns the keyboard: ←/→ (or Tab / ⇧Tab, or the chord's
  // own L / ⇧L) move, Enter commits, Escape discards. Everything else is swallowed,
  // so nothing typed meanwhile reaches the terminal behind it. Bare modifier presses
  // pass — they are how the chord gets pressed again.
  _onMruSwitcherKey(ev) {
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(ev.key)) return;
    if (ev.key === 'Escape') this._abortMruSwitcher();
    else if (ev.key === 'Enter') this._commitMruSwitcher();
    else if (ev.key === 'ArrowRight' || (ev.key === 'Tab' && !ev.shiftKey)) this._stepMruSwitcher(+1);
    else if (ev.key === 'ArrowLeft' || (ev.key === 'Tab' && ev.shiftKey)) this._stepMruSwitcher(-1);
    else if (ev.code === 'KeyL' && ev.ctrlKey && ev.altKey && !ev.repeat) this._stepMruSwitcher(ev.shiftKey ? -1 : +1);
    ev.preventDefault();
    ev.stopPropagation();
  }

  // Toolbar recent-tab click -> COMMIT the preview you were already looking at (so
  // it lands in the region that showed it), falling back to a plain navigation when
  // nothing was previewed (a click with no hover — touch, or a very fast click).
  // Any kind of tab: a reader's or a mark's is picked as its kind is (pickItem).
  pickRecentWindow(entry) {
    const id = typeof entry === 'string' ? entry : entry?.id;
    if (!id) return;
    this.pickItem(typeof entry === 'object' ? entry : { id, session: '' });
  }

  // Move a recents tab to a new slot (drag-and-drop reorder). Only in the stable order
  // (toolbar.recentOrder): last used first re-sorts on every visit, so there a drag
  // along the strip is refused. In the stable order re-accessing a window never moves its tab, so
  // dragging is the only way to arrange it, and the arrangement survives everything
  // short of the user closing the tab.
  //
  // `toIndex` is the target GAP (0..length) in the TABS the toolbar drew — the first
  // recentsMax entries the preview isn't showing — so the move is computed in those
  // coordinates and written back through the durable list (reorderVisibleRecents).
  // A drag rearranges tabs among themselves and never touches the queue behind them:
  // dropping a tab in a new place must not promote or demote anything.
  reorderRecent(entry, toIndex) {
    const next = reorderVisibleRecents(this.recentItems, {
      previewed: this._standingDown(), entry, toIndex, max: this.recentsMax, order: this.recentsOrder,
    });
    if (!next) return;
    this.recentItems = next;
    this._refreshToolbar();
  }

  // Tick the toolbar's tmux-activity spinner. Debounced so a burst of commands (a
  // window switch fires several) reads as one increment rather than a blur.
  pulseTmuxActivity() {
    const now = Date.now();
    if (now - (this._lastPulseAt || 0) < 200) return;
    this._lastPulseAt = now;
    this.toolbar?.tickActivity?.();
  }

  // Recolor that same spinner when a region's socket drops or comes back.
  //
  // It goes on the SPINNER rather than in a banner because the spinner is already the
  // one thing on screen that means "the tmux side is alive" — it ticks when tmuxtogo
  // talks to tmux, so a dead connection expresses itself as a spinner that simply
  // stops. That is indistinguishable from an idle one, which is the whole problem:
  // the panes keep showing their last painted screen, the window list keeps listing
  // windows, and nothing looks wrong until you type into a terminal that answers
  // nothing. Red on the control you already read for liveness says it in the place
  // you were already looking.
  //
  // ANY region counts. A split's regions each hold their own socket, and one of them
  // going dark means part of what's on screen is a photograph — the toolbar spinner
  // is global, so it reports the worst case and the tooltip names the count.
  //
  // The two failures are counted separately because they need different words. A
  // CLOSED socket is self-healing: the retry loop is already running and the tooltip
  // can honestly say to wait. A MUTE one — open but not answering, see link-health.js
  // — is not: nothing is retrying, because as far as the browser is concerned nothing
  // is wrong. Telling someone to sit tight in that case is telling them to keep typing
  // into a socket that will never answer.
  //
  // And there is now a third colour between them. A link that has been asked something
  // and has not answered YET is not gone, it is late — a loaded box, a slow network,
  // tmux busy repainting — so it goes amber and climbs back to green by itself when the
  // answer lands. Amber is the state the old boolean had to round to one side or the
  // other, and it rounded to green, which is how a dead link kept its healthy colour
  // for ten seconds after you came back to it.
  //
  // And a fourth answer, which is what the colours are now drawn from (link-status.js):
  // a closed socket that IS being retried, or one opening, is "reconnecting" — orange and
  // pulsing, the page working on it — while red is kept for what nobody is retrying.
  // `linkState` keeps its three values (the host bridge's `link` reads it, and a host
  // from before the fourth reads it as it always did); `linkRetrying` adds the fourth.
  _refreshConnection() {
    if (!this.toolbar) return;
    const s = linkSummary(this.units.map((u) => (u.linkFacts ? u.linkFacts() : {
      connected: u.isConnected(), wasClosed: !!u._wasClosed, state: u.linkState?.(), mute: !!u.isMute?.(),
    })));
    this.toolbar.lostRegions = s.closed;
    this.toolbar.stalledRegions = s.mute;
    this.toolbar.slowRegions = s.slow;
    this.toolbar.retryingRegions = s.retrying;
    // Worst case wins: one region holding a photograph is worth the whole toolbar
    // saying so, and the tooltip names the count.
    this.toolbar.linkState = s.link;
    this.toolbar.linkRetrying = s.state === 'reconnecting';
    this.toolbar.disconnected = s.link === 'lost';
    this._refreshLanding();
  }

  // state.landing / state.shownWindow for a host (landing-state.js): any region still landing;
  // the window the focused (else first) region draws. Idempotent; the toolbar's properties
  // are what the bridge's state follows.
  _refreshLanding() {
    if (!this.toolbar) return;
    const flags = this.units.map((u) => (typeof u.landingNow === 'function' ? u.landingNow() : false));
    this.toolbar.landing = flags.some(Boolean);
    const u = this.focusedUnit || this.units[0];
    this.toolbar.shownWindow = (typeof u?.drawnWindowId === 'function' ? u.drawnWindowId() : null) || '';
  }

  // Is this region's view-return check still owed (a reconnected primary's, or a split
  // region's own first-layout check)? For landing-state.js: settled only after it ran.
  viewReturnPending(unit) {
    return unit.primary ? this._viewReturn.holding : !!unit._returnCheck;
  }

  // The page's ONE recovery for its sockets (page-recovery.js) when no host drives the
  // page: every close, mute verdict, open and page-level wake feeds it, and it owns the
  // single timer. A driven page never feeds it: the host's ladder recovers those.
  _startRecovery() {
    this._recoveryTimer = null;
    this._recovery = createPageRecovery({
      reopen: (units) => { for (const u of units) if (!u.destroyed) u.reopenNow?.(); },
      arm: (ms, token) => {
        if (this._recoveryTimer) clearTimeout(this._recoveryTimer);
        this._recoveryTimer = setTimeout(() => { this._recoveryTimer = null; this._recovery.timer(token, Date.now()); }, ms);
      },
      disarm: () => { if (this._recoveryTimer) { clearTimeout(this._recoveryTimer); this._recoveryTimer = null; } },
      changed: (st) => this._recoveryChanged(st),
    });
  }

  _recoveryEvent(kind, u) {
    if (standsDown() || !this._recovery) return;
    const now = Date.now();
    // A page-mode attempt that opens a socket is a named event that may find a launcher.
    if (kind === 'opened' && this._recovery.state().phase !== 'live') currentLauncher()?.pageSocketOpened();
    switch (kind) {
      case 'closed': this._recovery.socketClosed(u, now); break;
      case 'mute': this._recovery.socketMute(u, now); break;
      case 'opened': this._recovery.socketOpened(u, now); break;
      case 'forget': this._recovery.forget(u, now); break;
      case 'cap': this._recovery.setCap(u.reconnectInterval); break;
      default: break;
    }
  }

  // Is this region being retried (for its colour)? While the recovery tries or waits, yes;
  // paused only because the tab is hidden counts as retrying too (it restarts on show).
  recoveryRetrying(u) {
    if (isLauncherOwned()) return !!currentLauncher()?.words()?.retrying;
    if (!this._recovery || isDriven()) return false;
    const st = this._recovery.state();
    if (st.phase === TRYING || st.phase === WAITING) return true;
    return st.phase === PAUSED && st.hidden && !st.offline;
  }

  _recoveryChanged(st) {
    if (this.toolbar) this.toolbar.recovery = st;
    // The loading screen says it in the same words.
    const w = recoveryWords(st, Date.now());
    const primary = this.units.find((u) => u.primary);
    if (w && primary) primary.showRecoveryWords?.(st.phase === 'stopped' ? w.head : w.body);
    this._refreshConnection();
  }

  // The user's Reconnect now, and the host bridge's `reconnect` command (a hosted page that is
  // not driven): the recovery starts again at attempt 1 for whatever is down, and an open
  // socket is asked (a silent one is judged mute and reopened).
  reconnectAll() {
    if (isDriven()) return;
    if (isLauncherOwned()) {   // the launcher's ladder owns it: ask for a run at once
      currentLauncher()?.retry();
      return;
    }
    for (const u of this.units) u.probeOpen?.();
    this._recovery?.retry(Date.now());
    this._refreshConnection();
  }

  // The owner of recovery changed (launcher-link.js): `launcher` — the page's own recovery stands
  // down and forgets what it was retrying; `page` — the launcher socket ended, so anything down
  // is the page's to bring back, now.
  _launcherOwner(owner) {
    const now = Date.now();
    if (owner === 'launcher') {
      for (const u of this.units) this._recovery?.forget(u, now);
    } else {
      for (const u of this.units) if (!u.destroyed && !u.isConnected()) this._recovery?.socketClosed(u, now);
    }
    this._launcherChanged();
  }

  // The ladder's state changed (a `state` message) or the owner did: draw it.
  _launcherChanged() {
    const l = currentLauncher();
    const w = isLauncherOwned() ? l?.words() : null;
    if (this.toolbar) this.toolbar.ladder = w || null;
    const primary = this.units.find((u) => u.primary);
    if (w && primary) primary.showRecoveryWords?.(w.stopped ? w.head : w.body);
    this._refreshConnection();
  }

  // How long the region that has been waiting LONGEST has gone unanswered. Read by the
  // spinner's tooltip at hover time (never stored on the component) so the number it
  // shows is the number right now, and no re-render is needed to keep it true.
  linkWaitedMs() {
    return this.units.reduce((max, u) => Math.max(max, u.waitedMs?.() || 0), 0);
  }

  // Wire the page-level events that mean "what you believe about the connection may be
  // out of date": this tab becoming visible again, the window regaining focus, and the
  // OS reporting the network up or down.
  //
  // These live HERE, once, rather than in each TerminalUnit — a split with four regions
  // would otherwise install four copies of each listener — and they are the whole reason
  // the spinner can be honest about a laptop that has been shut. Coming back to the app
  // is an EVENT; without listening for it the only thing that could notice was the next
  // scheduled beat, which is exactly the delay you saw.
  // The keys ring (item 293): which view the document's keyboard focus is in, painted from
  // focusin/focusout (no timers). A focusout is read through its relatedTarget, the element
  // about to take the focus (null: nothing does). The rule is focus-ring.js; the look is
  // the existing view ring (index.html), its classes set only by focus-ring.js.
  _watchKeyFocus() {
    const read = (el) => { this._keyFocusEl = el || null; this._paintKeys(); };
    document.addEventListener('focusin', (e) => read(e.composedPath?.()[0] || e.target), true);
    document.addEventListener('focusout', (e) => read(e.relatedTarget), true);
    this._keyFocusEl = deepActiveElement(document);
  }

  _paintKeys() {
    const views = this._allViews();
    // The phone app delivers keys itself (hostInput): its own scene decides (the view's `keys`,
    // item 295); a view without it draws none.
    const panels = [this.sidebar, this.lastUsedPanel].filter(Boolean);
    if (hostInput.on) {
      const names = [this.sidebar && 'sidebar', this.lastUsedPanel && 'lastUsed'].filter(Boolean);
      const r = hostRings({ keys: this._hostKeys, views: views.map((v) => ({ focused: v === this.focusedView })), panels: names });
      views.forEach((v, i) => applyRing(v.region.classList, r.views[i]));
      panels.forEach((p, i) => applyRing(p.classList, r.panels[i]));
      return;
    }
    const el = this._keyFocusEl;
    // A panel's focus is inside its shadow root: the host contains the event target through the composed tree.
    const inPanel = (p, e) => p.contains(e) || p.shadowRoot?.contains(e);
    const held = panelHolding(el, panels, inPanel);
    panelRings({ panels, holding: held }).forEach((st, i) => applyRing(panels[i].classList, st));
    const at = viewHolding(el, views.map((v) => v.region));
    const states = ringStates({
      split: views.length > 1,
      controlFocus: at < 0 && isControlFocus(el, document.body),
      views: views.map((v, i) => ({
        keys: i === at,
        focused: v === this.focusedView,
        previewing: v.region.classList.contains('previewing'),
      })),
    });
    views.forEach((v, i) => applyRing(v.region.classList, states[i]));
  }

  // The app's say on where the keys go (view.keys, item 295): redrawn at once.
  setHostKeys(k) {
    const n = normalizeHostKeys(k);
    if (n === (this._hostKeys ?? null)) return;
    this._hostKeys = n;
    this._paintKeys();
  }

  // The key panel that holds the focus, by name, or null (a text field keeps its caret): the
  // page's state `keyPanel`, which the app reads to decide the ring.
  keyPanelHeld() {
    const inPanel = (p, e) => p.contains(e) || p.shadowRoot?.contains(e);
    const panels = [{ name: 'sidebar', panel: this.sidebar }, { name: 'lastUsed', panel: this.lastUsedPanel }].filter((p) => p.panel);
    return keyPanelName({ el: deepActiveElement(document), panels, contains: inPanel });
  }

  _watchPageLiveness() {
    const wake = () => { for (const u of this.units) u.noteWake?.(); };
    const rec = () => (standsDown() ? null : this._recovery);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { this._beginViewReturn(); wake(); this.repairViews(); rec()?.visible(Date.now()); }
      else { for (const u of this.units) u.noteHidden?.(); rec()?.hidden(Date.now()); }
    });
    // A hosted page going away for good (its window closed, the app loading another
    // page in its place): it holds nothing from now on (setAway), told at once. A plain
    // browser tab keeps the heartbeat's own lapse rule.
    window.addEventListener('pagehide', () => { if (this.hosted) this.setAway(true); });
    // Back from the back/forward cache: the same "what you see may be stale".
    window.addEventListener('pageshow', (e) => { if (e.persisted) { this._beginViewReturn(); wake(); this.repairViews(); rec()?.pageshow(Date.now()); } });
    // focus as well as visibilitychange: an unfocused-but-visible window (another app
    // on top, a second monitor) never fires visibilitychange, and coming back to it is
    // the same "I have been away" signal. It refreshes what the link knows; it is not a
    // recovery trigger (it fires too often to restart a back-off).
    window.addEventListener('focus', wake);
    window.addEventListener('online', () => { for (const u of this.units) u.noteOnline?.(true); rec()?.online(Date.now()); });
    window.addEventListener('offline', () => { for (const u of this.units) u.noteOnline?.(false); rec()?.offline(Date.now()); });
    // Born into a hidden tab or an offline browser: start from what is true now.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') this._recovery?.hidden(Date.now());
    if (typeof navigator !== 'undefined' && navigator.onLine === false) this._recovery?.offline(Date.now());
  }

  // The page is on screen again (a hidden tab shown, a host app's kept web view shown
  // again, the host bridge's `redraw`): every terminal view re-fits and has tmux repaint
  // its client (TerminalUnit.repairView). While hidden, a view's box may have collapsed
  // or changed and come back, and xterm's own buffer with it, with no redraw from tmux
  // to put it right (the iPhone app's kept connections came back garbled until a window
  // switch, 2026-11-16). Run once the layout has settled — the next frame, or a timer
  // where frames are not drawn — and once for events that arrive together.
  repairViews() {
    if (this._repairPending) return;
    this._repairPending = true;
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      this._repairPending = false;
      for (const u of this.units) u.repairView?.();
    };
    requestAnimationFrame(run);
    setTimeout(run, 120);
  }

  // Where a window preview is drawn when no region is named: the focused pane —
  // in a reader pane, on a host the reader keeps for it (ReaderView.previewHost).
  previewTarget() {
    const f = this.focusedView;
    return this._isReaderPane(f) ? f.previewHost() : this.focusedUnit;
  }

  // The two-finger feed of `unit` is looking at window `id` (null: it is not). Shown in the
  // recents bar as previewed, with the visit left for the tap that commits it.
  // The window a terminal's two-finger feed (or the host's arrow buttons) settled on is a
  // visit waiting for the tap into the pane (outlined in the recents bar meanwhile). Left by
  // any committed switch — a pick, a capture opened over it, the Last used toggle — it is
  // the visit it was: recorded here, BEFORE the switch's own landing, so the toggle comes
  // back to it (item 188: viewing A, swipe to B; the toggle goes to A and then to B, never
  // a third). Only a window the pane really shows counts: the strip settled, its select
  // landed and no reader covers it. A window the strip passed, or still moves over, never
  // does. `unit`: only that pane's feed (null: whichever has one); `except`: the item being
  // recorded, which is the feed's own window when the tap commits it.
  _commitFeedWindow(unit = null, except = null) {
    const fp = this.feedPreview;
    if (!fp || (unit && fp.unit !== unit)) return false;
    const u = fp.unit;
    if (!this.units.includes(u)) return false;
    if (!feedIsVisit({
      feed: fp, shown: u.layout?.activeWindowId || '', moving: !!(u._sf && !u._sf.none), covered: !!u.cover,
      except: except && kindOf(except) === KIND.WINDOW ? except.id : '',
    })) return false;
    this.feedPreview = null;
    u._feedShown = null;
    this.noteAccess(fp.id, this._metaFor(u, fp.id));
    return true;
  }

  setFeedPreview(unit, id) {
    const cur = this.feedPreview;
    if (!id) { if (cur && cur.unit === unit) { this.feedPreview = null; this._refreshToolbar(); } return; }
    this.feedPreview = { unit, id, session: this.logicalSession(unit) };
    this._refreshToolbar();
  }

  // A hover preview appeared/moved/ended: repaint the switchers' "being previewed"
  // highlight. Cheap — both are Lit components that diff.
  onHoverPreviewChange() {
    // The window being pointed at may already be on screen in ANOTHER view. Then that
    // view throbs the focus frame — "it's over here", where a click takes the focus —
    // and the focused view is left as it is (HoverPreview draws nothing).
    const id = this.hover.windowId;
    const pane = this._focusedPane();
    let holder = id && this.units.length + this.readers.length > 1
      ? this._unitShowing(id, this._isReaderPane(pane) ? null : pane) : null;
    if (holder && this._isParked(holder)) holder = null;
    for (const u of this.units) u.region.classList.toggle('holds-hovered', u === holder);
    if (this.toolbar) {
      this.toolbar.previewWindow = this.hover.windowId;
      this.toolbar.previewSession = this.hover.session || '';
      this.toolbar.previewSource = this.hover.source;
    }
    if (this.sidebar) {
      this.sidebar.previewWindow = this.hover.windowId;
      // …and WHICH placement: the sidebar's tree view lists a linked window once per
      // session, and only the row the preview belongs to should light up.
      this.sidebar.previewSession = this.hover.session || '';
      this.sidebar.previewSource = this.hover.source;
    }
    // Every other control for the previewed window glows (preview-glow.js).
    this.pip?.setPreviewGlow?.(this.hover.windowId, this.hover.source);
    this.lastUsedPanel?.setPreviewGlow?.(this.hover.windowId, this.hover.source);
    this._syncGlowsSoon();
    this._paintKeys();
  }

  // Line every glow up on one beat (syncGlows) once the surfaces have rendered the
  // change — Lit updates on a microtask, so the next frame has them all. While a
  // preview is up it is re-done every second: the sidebar and the strip re-render on
  // the layout poll, and an element they rebuild starts its animation from scratch.
  _syncGlowsSoon() {
    const sync = () => syncGlows([document, ...[this.toolbar, this.sidebar, this.pip].map((el) => el?.shadowRoot)]);
    requestAnimationFrame(sync);
    const on = !!this.hover.windowId || this.units.some((u) => u.region.classList.contains('holds-hovered'));
    if (on && !this._glowSyncTimer) this._glowSyncTimer = setInterval(sync, 1000);
    else if (!on && this._glowSyncTimer) { clearInterval(this._glowSyncTimer); this._glowSyncTimer = null; }
  }

  _pushLayout(unit) {
    const sb = this.sidebar;
    sb.layout = unit.layout || null;
    sb.activePane = unit.layout?.activePaneId || '';
    sb.activeWindow = unit.layout?.activeWindowId || '';
    sb.previewWindow = this.hover?.windowId || '';
    sb.previewSession = this.hover?.session || '';
    sb.previewSource = this.hover?.source || '';
    this._pushElsewhere();
    if (unit === this.focusedUnit) this._revealCurrentIfMoved();
  }

  // The terminal in front changed (a swipe step, a chord, a command, a tap elsewhere): each
  // open panel scrolls its entry for it into view — the one hook for the Windows list,
  // Captures, Exposé, the Work Queue, Pinned and Last used (reveal-in-view.js, item 218). A
  // panel whose entry shows already does not move.
  _revealCurrentIfMoved() {
    const key = `${this.focusedUnit?.layout?.activeWindowId || ''}\n${this.focusedItem?.()?.id || ''}`;
    if (key === this._revealedKey) return;
    this._revealedKey = key;
    const run = () => {
      for (const el of [this.sidebar, this.expose, this.pip, this.lastUsedPanel]) {
        try { el?.revealCurrent?.(); } catch (e) { /* presentation only */ }
      }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else run();
  }

  // Tell the shared sidebar which windows other views are showing, so it can mark
  // them. Same source as the toolbar (occupiedWindowIds), so in-flight switches count.
  _pushElsewhere() {
    const focused = this.focusedUnit;
    if (!focused) return;
    this.sidebar.elsewhereWindows = [...this.occupiedWindowIds(focused)];
  }

  // Split the FOCUSED view in two — `dir` ROW puts the new view to its right, COL
  // below it — or, with `span`, add a view across the whole screen: full height on
  // the right (ROW) or full width along the bottom (COL). The new view opens on the
  // first window of the ⌃⌥L walk (most recently used first) that no view shows
  // (_pickWindowFor), or on a new window when every one is on screen.
  //
  // It opens THERE, not on the group's current window and then switched: the
  // window goes to the server with the connect, and attach-web.sh puts the
  // grouped session on it before the client attaches — so no other window is
  // ever shown in it, and nothing is counted as a visit that was not one. Should
  // the first layout show another window all the same (an older attach-web.sh
  // that does not know the start window), that one is not counted either, and
  // the view is moved to the one picked (_onUnitLayout).
  splitAdd(dir = ROW, { span = false } = {}) {
    // Two views at most (the phone): no view is made by hand; the other terminal is the
    // host's (otherTerminal).
    if (this._viewsCap) return null;
    const pick = this._pickWindowFor(null);
    const startWindow = pick || { id: 'new', session: this.logicalSession(this.focusedUnit) || '' };
    const unit = this.addUnit({ from: this.focusedView, dir: dir === COL ? COL : ROW, span, startWindow });
    unit._splitStart = startWindow;
    if (pick) {
      // Claimed now, so a second split right after this one picks another window.
      unit._targetWindowId = pick.id;
      unit._targetSession = pick.session || null;
    }
    return unit;
  }

  // ⌃⌥V: the split chooser in the middle of the screen — the toolbar's ⊞ menu,
  // reached from the keyboard now that ⊞ sits in the folded tools. A preview up is
  // put back first: the split is of the view as it is.
  openSplitChooser() {
    if (this._mruCycle?.ui || this._viewsCap) return;
    this.hover?.cancel?.();
    this.splitChooser?.show((this.units?.length || 0) > 1);
  }

  closeFocused() {
    // Two views at most: closing a live view turns the other terminal off (closeTwoView).
    if (this._viewsCap && this.focusedView && !this.readers.includes(this.focusedView)) {
      this.closeTwoView(this.focusedUnit);
      return;
    }
    if (this.focusedView) this.closeView(this.focusedView);
  }

  // A view's head closes it ("Close this view", its ✕). Two views at most (the phone), a live
  // view's close is closeTwoView; anything else closes as on the desktop.
  closeHead(view) {
    if (this._viewsCap && this.units.includes(view)) return this.closeTwoView(view);
    return this.closeView(view);
  }

  // ---- the other terminal (two views at most: the phone; other-terminal.js) --------
  //
  // With the host's profile `views: 'two'` the page has the main terminal and the other
  // terminal, and nothing else: no view is made or closed by hand (splitAdd, the chords,
  // the split tool, the region heads' close). The host turns the other one on and off and
  // says how its pose arranges the two (otherTerminal). The other terminal is a unit like
  // a split region's (a grouped session of its own, units[1]); off, it is parked — kept
  // live, not drawn — so on again is instant; `replace` parks the main one instead. Its
  // window is kept in the view profile's blob (OTHER_SECTION), so a reload or a reconnect
  // opens it where it was.

  get viewsCapped() { return !!this._viewsCap; }

  // The bridge: the profile's `views` changed. On: any generic region beyond the main
  // terminal and the other terminal closes. Off: the other terminal goes (the desktop's
  // generic views are back).
  setViewsCap(on) {
    const cap = !!on;
    if (cap === !!this._viewsCap) return;
    this._viewsCap = cap;
    if (cap) {
      for (const u of this.units.slice(1)) if (u !== this._other.unit) this.closeView(u, { quiet: true, why: 'repick' });
    } else {
      this._otherDrop();
      this._other = { ...INITIAL_OTHER, unit: null };
      this._otherApply();
    }
    for (const v of this._allViews()) this._paintHead(v);
    this.toolbar?.requestUpdate?.();
    try { settings.notify(); } catch { /* the registry is optional */ }
  }

  // The bridge: whether a panel region is shown now (the `panel` arrangement draws there).
  setOtherRegion(active) {
    const a = !!active;
    if (a === !!this._otherRegion) return;
    this._otherRegion = a;
    if (this._other.arrange === 'panel') this._otherApply();
  }

  // The bridge: the profile's bottom inset (the host's keyboard shows as one). Stacked,
  // only the focused view shows while it is up (otherPlacement).
  setHostKeyboard(bottom) {
    const up = keyboardInsetUp(bottom);
    if (up === !!this._otherKb) return;
    this._otherKb = up;
    if (this._viewsCap && this._other.on && this._other.arrange === 'stacked') this._otherApply();
  }

  // Where the two views are drawn now (other-terminal.js otherPlacement).
  _otherPlace() {
    const o = this._other;
    const focusedOther = !!o.unit && this.focusedUnit === o.unit;
    return otherPlacement(o, { regionActive: !!this._otherRegion, keyboardUp: !!this._otherKb, focused: focusedOther ? 'other' : 'main' });
  }

  // Which of the two a live view is ('main' | 'other'), or null.
  _twoViewWhich(view) {
    if (!view) return null;
    if (view === this.units[0]) return 'main';
    return view === this._other.unit ? 'other' : null;
  }

  // A tap in a view's region focuses it. While the app writes the view and both terminals show,
  // the view gate turns a tap on the terminal without the focus into the app's `focus` intent
  // (view-gate.js), and the next view's `focus` moves it (focusTerminal).
  focusByTap(view) { this.focus(view, { tap: true }); }

  // Is a finger tap on this view a focus move only (worklist item 217; tap-keyboard.js
  // tapMovesFocus)? Both terminals drawn and the tap on the one without the focus. The terminal
  // unit then calls focusByTap alone: no keyboard, no cursor tap, no click for the program.
  tapMovesFocus(view) {
    let focused = null, tapped = null;
    try { focused = this.focusedTerminal(); tapped = this.terminalOf(view); } catch { return false; }
    return tapMovesFocus({ focused, tapped });
  }

  // For the bridge (view.focus): which of the two terminals has the focus while both are drawn,
  // 'main' or 'other'; null with one terminal on screen.
  focusedTerminal() {
    const o = this._other;
    if (!o.unit || !o.on || o.away || this._isParked(o.unit) || this._isParked(this.units[0])) return null;
    return this.focusedUnit === o.unit ? 'other' : 'main';
  }

  // Which terminal a view belongs to ('main' | 'other'; a reader counts as its pane), or null.
  terminalOf(view) {
    const v = this.readers.includes(view) ? view.host : view;
    return this._twoViewWhich(v);
  }

  // The view's focus (feature viewFocus): the named terminal takes the focus. True when it moved.
  focusTerminal(which) {
    const now = this.focusedTerminal();
    if (!now || now === which || (which !== 'main' && which !== 'other')) return false;
    const u = which === 'other' ? this._other.unit : this.units[0];
    if (!u) return false;
    this.focus(u);
    return true;
  }

  // Can the person close this view now (both drawn)? The head offers it only then.
  twoViewClosable(view) {
    return !!this._viewsCap && !!closeViewCommand(this._otherPlace(), this._twoViewWhich(view));
  }

  // Close one of the two views by hand (worklist item 157): the remaining terminal is the one
  // on screen alone; closing the main one leaves the other terminal's window in the main
  // terminal (closeViewCommand). With the app writing the view this is an intent instead
  // (view-gate.js `closeView`: the app turns the other terminal off, and its command does
  // this); without it the page does it itself. True when something closed.
  closeTwoView(view) {
    const cmd = this._viewsCap ? closeViewCommand(this._otherPlace(), this._twoViewWhich(view)) : null;
    if (!cmd) return false;
    return this.otherTerminal(cmd);
  }

  // Bridge command otherTerminal { on?, arrange?, window?, session?, away?, promote? }. True
  // when the page took it; false for a bad argument, or when the page is not capped at two.
  // `promote` (with on false): the main terminal takes the window the other terminal showed,
  // traded, before it goes off (closing the main view by hand, closeViewCommand).
  otherTerminal(args) {
    const a = normalizeOtherArgs(args);
    if (!a || !this._viewsCap || !this.units[0]) return false;
    const unit = this._other.unit;
    // What the other terminal shows now, for a promote: read before it is parked.
    const promoted = a.promote === true && a.on === false && unit && !this._isParked(unit) && this._shownWindowId(unit)
      ? { id: this._shownWindowId(unit), session: unit._targetSession || this.logicalSession(unit) || '' }
      : null;
    this._other = { ...nextOtherState(this._other, a), unit };
    // A window handed back (the host's other window closed): the other terminal's now.
    if (a.window) {
      // Handed back by the app: it is this terminal's, whatever a closing window's page
      // still claims for a moment (its heartbeat goes stale on its own).
      this._otherHanded = { id: a.window, session: a.session || '' };
      this._otherRemember(a.window, a.session || '');
      const holder = this._unitShowing(a.window, null);
      if (unit && !holder) this._placeWindowIn(unit, a.window, a.session || '', 'repick');
    }
    // Shown in the host's other window: nothing of it here, its window free for that one.
    if (a.away === true) this._otherDrop();
    this._otherApply();
    // The main terminal takes the other's window; the parked other takes the main's (a trade,
    // moveWindowTo with the holder parked), so reopening it shows the window the main had.
    if (promoted && this._other.unit && this._isParked(this._other.unit)) {
      this.moveWindowTo(this.units[0], promoted.id, promoted.session);
    }
    this._otherChanged();
    return true;
  }

  // For the bridge (state.otherTerminal): on (and shown here), how it is arranged, its
  // window (the one it shows, else the one it will open on), away (in the other window).
  otherTerminalState() {
    const o = this._other;
    const u = o.unit;
    const win = (u && this._shownWindowId(u)) || o.window || storedOther(stateStore.section(OTHER_SECTION))?.window || null;
    const session = (u && (u._targetSession || this.logicalSession(u))) || o.session || null;
    return { on: !!o.on && !o.away, arrange: o.arrange, window: win, session, away: !!o.away };
  }

  // For the bridge (state.mainWindow): the window the main terminal shows (or is on its way
  // to), and its session; null before it has one. The app hands this window back from a
  // second window's page when that window closes.
  mainWindowState() {
    const u = this.units[0];
    const win = u ? this._shownWindowId(u) : null;
    if (!win) return null;
    return { window: win, session: u._targetSession || this.logicalSession(u) || null };
  }

  // A view kept live and not drawn (the other terminal off, or the main one under
  // `replace`).
  _isParked(unit) {
    return !!unit && !!this._park && this._park.contains(unit.region);
  }

  // Draw the two as the state says (other-terminal.js otherPlacement).
  _otherApply() {
    const main = this.units[0];
    if (!main) return;
    const o = this._other;
    const place = this._otherPlace();
    const want = place.tree !== 'main' || place.panel;
    if (want && !o.unit) this._otherCreate();
    const other = o.unit;
    const visibleBefore = other && !this._isParked(other);
    let tree;
    if (!other || place.tree === 'main') tree = leaf(main.region);
    else if (place.tree === 'other') tree = leaf(other.region);
    else tree = { dir: place.tree === 'col' ? COL : ROW, kids: [leaf(main.region), leaf(other.region)], sizes: [1, 1] };
    // A reader pane of ours has no place in the two views' shape: closed (kept as a capture).
    for (const r of this.readers.filter((x) => !x.host)) this._closeReaderPane(r, { quiet: true });
    const parked = place.park === 'main' ? main : place.park === 'other' ? other : null;
    this._setPark(parked);
    this._setOtherPanel(place.panel ? other : null);
    this.tree = tree;
    this._renderLayout();
    // Who has the focus: under `replace` the one shown; the other one when it has just
    // come on screen; the main one when the focused one went off screen.
    const shownNow = other && !this._isParked(other);
    if (place.collapsed) { /* the focused one stays focused */ }
    else if (place.tree === 'other') { if (this.focusedUnit !== other) this.focus(other); }
    else if (shownNow && !visibleBefore) this.focus(other);
    else if (this._isParked(this.focusedUnit) || !this.units.includes(this.focusedUnit)) this.focus(main);
    this._refitSoon();
  }

  // Make the other terminal: on the window it showed last while that window is alive and
  // no other view shows it, else the most recently used window not on screen (the same
  // pick a new split gets), else a new window.
  _otherCreate() {
    const main = this.units[0];
    const handed = this._otherHanded && !this._unitShowing(this._otherHanded.id, null) ? this._otherHanded : null;
    this._otherHanded = null;
    const start = handed || otherStartWindow({
      remembered: (this._other.window ? { window: this._other.window, session: this._other.session || '' } : null)
        || storedOther(stateStore.section(OTHER_SECTION)),
      live: this._liveWindowIds(),
      occupied: this.occupiedWindowIds(null),
      pick: this._pickWindowFor(null),
    }) || { id: 'new', session: this.logicalSession(main) || '' };
    const unit = this.addUnit({ from: main, dir: ROW, startWindow: start });
    unit._splitStart = start;
    if (start.id !== 'new') {
      unit._targetWindowId = start.id;
      unit._targetSession = start.session || null;
      this._otherRemember(start.id, start.session || '');
    }
    this._other.unit = unit;
    return unit;
  }

  // The other terminal goes (shown in the host's other window, or no cap any more).
  _otherDrop() {
    const u = this._other.unit;
    this._other.unit = null;
    if (!u || u.primary) return;
    this._showIn(u, null);
    if (leaves(this.tree).includes(u.region)) this.tree = removeLeaf(this.tree, u.region);
    const had = this.focusedUnit === u;
    this._dropUnit(u);
    if (had) this.focusedUnit = this.units[0] || null;
    this._refreshConnection();
    this._persistSplitState();
  }

  // Park a view (or none): its region in a box over the split area, the same size, not
  // drawn and taking no input, so its terminal keeps its size and tmux is not resized.
  _setPark(unit) {
    if (!unit) {
      if (this._park) { this._park.remove(); this._park = null; this.splitRoot.style.position = ''; }
      this._syncProber();
      return;
    }
    if (!this._park) {
      this._park = document.createElement('div');
      this._park.className = 'split-park';
      this._park.style.cssText = 'position:absolute;inset:0;display:flex;visibility:hidden;pointer-events:none;z-index:0;';
    }
    this.splitRoot.style.position = 'relative';
    unit.region.style.flex = '1 1 0';
    if (this._park.firstChild !== unit.region || this._park.childNodes.length !== 1) this._park.replaceChildren(unit.region);
    this._syncProber();
  }

  // The other terminal in the panel region (a book split's right pane), or none.
  _setOtherPanel(unit) {
    if (!unit) {
      if (this._otherPanel) { this._otherPanel.remove(); this._otherPanel = null; }
      return;
    }
    if (!this._otherPanel) {
      this._otherPanel = document.createElement('div');
      this._otherPanel.id = 'ttg-other-panel';
      this._otherPanel.style.cssText = 'position:fixed;left:var(--ttg-panel-x);top:var(--ttg-panel-y);width:var(--ttg-panel-w);'
        + 'height:calc(var(--ttg-panel-h) - var(--ttg-panel-pad-bottom, 0px));z-index:21;display:flex;background:var(--term-bg);';
      document.body.appendChild(this._otherPanel);
    }
    unit.region.style.flex = '1 1 0';
    if (this._otherPanel.firstChild !== unit.region) this._otherPanel.replaceChildren(unit.region);
  }

  // Keep the other terminal's window (the view profile's blob), for a reload or a reconnect.
  _otherRemember(id, session = '') {
    if (!id || typeof id !== 'string') return;
    const same = this._other.window === id && (this._other.session || '') === (session || '');
    this._other.window = id;
    this._other.session = session || '';
    if (same && storedOther(stateStore.section(OTHER_SECTION))?.window === id) return;
    if (this.readOnly || !stateStore.loadedOnce || this.viewId) return;
    stateStore.patchSection(OTHER_SECTION, otherSectionPatch(id, session));
  }

  // A layout of the other terminal: the window it shows now is the one it keeps.
  _noteOtherWindow(unit) {
    if (!unit || unit !== this._other.unit) return;
    const id = this._shownWindowId(unit);
    if (!id) return;
    const before = this._other.window;
    this._otherRemember(id, unit._targetSession || this.logicalSession(unit) || '');
    if (before !== id) this._otherChanged();
  }

  // The state the host sees changed (the installed bridge listens).
  _otherChanged() {
    try { window.dispatchEvent(new CustomEvent('tmuxtogo-other-terminal')); } catch { /* no DOM */ }
  }

  // Two views at most: a saved or mirrored split restores only the main terminal's window.
  // navigate: move it there now (a mirror); else it is set as a restore its layout applies.
  _applyMainView(view, { boot = false, mark = null } = {}) {
    const main = this.units[0];
    if (!main || !view?.primaryWindowId) return;
    const id = view.primaryWindowId;
    const session = view.primarySession || '';
    if (boot || !main.layout) { main._restoreWindowId = id; main._restoreSession = session || null; return; }
    if (main.layout.activeWindowId === id || this._shownWindowId(main) === id) return;
    this._restoringSplit = true;
    try {
      main._suppressAccessIds.add(id);
      if (!this._placeWindowIn(main, id, session, swapWhy(mark, id))) main._suppressAccessIds.delete(id);
    } finally {
      this._restoringSplit = false;
    }
  }

  // Is the keyboard somewhere that owns Escape/Enter itself — the sidebar (it runs
  // its own keyboard browse), or a text field? A toolbar
  // or preview-tile BUTTON that merely kept focus after a click does not count, or a
  // click on ⛁ earlier would quietly disable the preview's keys. Focus inside a shadow
  // root reads as its host, so walk down to the real element.
  //
  // The full-screen windows list (a host's panelFull, full-panels.js) owns them while
  // it is open: the host's keys are dispatched to it without moving focus.
  _keyboardInPanel() {
    if (this.sidebar?.full && !this.sidebar.collapsed) return true;
    let el = document.activeElement;
    const hosts = [];
    while (el?.shadowRoot?.activeElement) { hosts.push(el.tagName); el = el.shadowRoot.activeElement; }
    if (!el || el === document.body) return false;
    if (el.classList?.contains('xterm-helper-textarea')) return false;
    if (['TMUXTOGO-SIDEBAR', 'TMUXTOGO-COPY-SIDEBAR'].some((t) => t === el.tagName || hosts.includes(t))) return true;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
  }

  // Ctrl+Alt+O (tmux `o`): focus the next view in reading order, wrapping — a
  // reader as much as a live view. dir = -1 walks back.
  focusNextRegion(dir = +1) {
    const views = this._views();
    const n = views.length;
    if (n < 2) return;
    const i = views.indexOf(this.focusedView);
    this.focus(views[((i + dir) % n + n) % n]);
  }

  // Ctrl+Alt+; (tmux `;`, last-pane): back to the region focused before this one, so
  // pressing it again flips between the two. Falls back to the next region when that
  // one has been closed.
  focusLastRegion() {
    const last = this._lastFocused;
    if (last && last !== this.focusedView && this._views().includes(last)) this.focus(last);
    else this.focusNextRegion(+1);
  }

  // Ctrl+Alt+0..9 (tmux `0`-`9`): the window with that INDEX in the focused pane's
  // session. A window another region is already showing is reached by jumping to
  // that region (goToWindow's rule), never by mirroring it into this one.
  selectWindowIndex(index) {
    const u = this.focusedUnit;
    const win = (u?.layout?.windows || []).find((w) => Number(w.index) === index);
    if (!win) { this.showNotice?.(`No window ${index} in this session`); return; }
    if (win.id === u.layout?.activeWindowId) return;
    this.goToWindow(win.id, this.logicalSession(u));
  }

  // Ctrl+Alt+& (tmux `&`, kill-window): the focused window, through the sidebar's ×
  // so it is the same action with the same confirmation — and the same rule that a
  // window linked into other sessions is unlinked from this one rather than killed.
  killFocusedWindow() {
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id || !this.sidebar) return;
    this.sidebar.killWindowById(id);
  }

  // Ctrl+Alt+] (tmux `]`, paste-buffer): type the focused copy buffer into the focused
  // pane — the same text ⌘V would paste, read from the ring rather than the system
  // clipboard, so it needs no clipboard permission. Leaves copy mode first, as ⌘V does.
  pasteFocusedBuffer() {
    const u = this.focusedUnit;
    const text = copyBuffers.focused?.text || '';
    if (!u || !text) return;
    if (u.inCopyMode) u.exitCopyMode();
    u.sendInput(text);
    copyBuffers.pasted(text);
  }

  // Create a new tmux window in the FOCUSED pane's own session (Command+Option+C /
  // Ctrl+Option+C). The server creates it with `new-window -t <that pane's session>`
  // and tmux switches to it, so the focused pane lands on the fresh window — and,
  // for a split region, it joins the shared (base) window list like any other.
  newWindowInFocused() {
    this.focusedUnit?.newWindow();
  }

  // Ctrl+Alt+, (tmux's `,` = rename-window): open the sidebar if it's collapsed
  // and begin inline-renaming the focused pane's current window. The sidebar owns
  // the rename input, so wait for it to render before starting.
  //
  // append:true — the caret goes to the END of the existing name rather than
  // selecting it. Reaching for this chord mid-work is nearly always "add something
  // to what this window is called"; a select-all would make the very next keystroke
  // wipe the name you were extending.
  renameActiveWindow() {
    const u = this.focusedUnit;
    const id = u?.layout?.activeWindowId;
    if (!id) return;
    const sb = this.sidebar;
    if (sb.collapsed) sb.revealPanel();
    sb.updateComplete.then(() => sb.startRename(id, { append: true }));
  }

  // Add/remove the FOCUSED region's current window to/from the live preview
  // (Ctrl+Alt+I and the toolbar preview button). It lands in the DOCKED BAR, which
  // reserves its own space and covers nothing — the placement a bare keystroke should
  // mean. From there its hover controls pin it to any free screen corner, and
  // toggleFocusedPip below is the keyboard's way to the same place. onChange keeps the
  // toolbar synced.
  toggleFocusedInPreview() {
    if (!this.pip) return;
    const u = this.focusedUnit;
    const svc = this._focusedService();
    if (svc) { this.pip.toggleWindow(svc.id, { index: svc.index, name: svc.name, session: '' }); return; }
    const id = u?.layout?.activeWindowId;
    if (!id) return;   // nothing to preview yet (no layout) — no-op
    this.pip.toggleWindow(id, this._metaFor(u, id));
  }

  // Pin the FOCUSED region's window to a free screen corner as a floating PiP box, or
  // send it back to the bar if it is already pinned (Ctrl+Alt+Shift+I). Corners hold one
  // window each, so this walks a window between the two surfaces without asking which
  // corner — the tile's own controls are there when you want to aim.
  toggleFocusedPip() {
    if (!this.pip) return;
    const u = this.focusedUnit;
    const svc = this._focusedService();
    if (svc) { this.pip.togglePip(svc.id, { index: svc.index, name: svc.name, session: '' }); return; }
    const id = u?.layout?.activeWindowId;
    if (!id) return;
    this.pip.togglePip(id, this._metaFor(u, id));
  }

  // The service shown over the focused view (item 106), or null: what the pin keys pin then.
  _focusedService() {
    const it = this.focusedUnit?.serviceCover ? this.services?.itemOf(this.focusedUnit) : null;
    return it && this.services?.launcher ? it : null;
  }

  // Tell the sidebar which windows the preview holds, for its rows' pins.
  _syncPreviewPins() {
    if (!this.sidebar || !this.pip) return;
    const ids = this.pip.allWindowIds();
    const cur = this.sidebar.previewIds || [];
    if (ids.length === cur.length && ids.every((x, i) => x === cur[i])) return;
    this.sidebar.previewIds = ids;
  }

  // Hide/show the whole preview without forgetting which windows are in it.
  // Under a host's panelFull the chord opens or closes the full-screen grid instead
  // (full-panels.js), leaving the shared hidden flag alone.
  togglePreviewHidden() {
    if (this.pip?.full && this.pip.placement === 'normal') { this.pip.setFullOpen(!this.pip.fullOpen); return; }
    this.pip?.toggleHidden();
  }

  // #app gets .split-active only with >1 pane, so single-view keeps its exact old
  // look (no focus outline, no divider, no header — a reader keeps its own).
  _syncSplitClass() {
    this.container.classList.toggle('split-active', leaves(this.tree).length > 1);
    // Both terminals drawn with the other one OUTSIDE the tree (a book split's panel region,
    // #ttg-other-panel, a child of body): the focus frame shows there too (worklist item 216).
    // Only the frame: the views' heads, dividers and the rest of split-active stay as they are.
    globalThis.document?.body?.classList.toggle('ttg-two-drawn', !!this._otherPanel && !!this.tree && leaves(this.tree).length === 1);
  }

  // Draw the tree: one .split-node per split (a flex row or column), the .region
  // elements as its leaves, and a .divider between every two children. The regions are
  // MOVED into the new containers, never recreated — each one carries a live xterm and
  // its socket. Rebuilt whole on every change of shape; a divider drag only touches
  // the flex weights of the two children it sits between.
  _renderLayout() {
    const build = (node, path) => {
      if (!node.kids) return node.key;
      const el = document.createElement('div');
      el.className = `split-node ${node.dir}`;
      node.kids.forEach((k, i) => {
        if (i) {
          const divider = document.createElement('div');
          divider.className = `divider ${node.dir}`;
          divider.addEventListener('mousedown', (e) => this._startDividerDrag(divider, path, e));
          divider.addEventListener('dblclick', () => this._evenDivider(path, i));
          bindDoubleTap(divider, () => ({ key: 'divider', run: () => this._evenDivider(path, i) }));
          divider.title = 'Drag to resize; double-click (touch: double-tap) to share the space evenly';
          el.appendChild(divider);
        }
        const child = build(k, [...path, i]);
        child.style.flex = `${node.sizes[i]} 1 0`;
        el.appendChild(child);
      });
      return el;
    };
    const top = this.tree ? build(this.tree, []) : null;
    if (top) top.style.flex = '1 1 0';
    // Moving a region out of the document blurs its terminal; give the keyboard back.
    const f = this.focusedView;
    const hadFocus = f?.region?.contains(document.activeElement);
    this.splitRoot.replaceChildren(...(top ? [top] : []), ...(this._park ? [this._park] : []));
    if (hadFocus) f.terminal?.focus();
    this._syncSplitClass();
    this._refitSoon();
    // Which way each view can move depends on where everything now is.
    requestAnimationFrame(() => { for (const v of this._allViews()) this._paintHead(v); });
  }

  // Refresh a view's header: the window it shows, and the directions it can move.
  // Only drawn while split (CSS hides it otherwise), so skip the work in single view.
  _paintHead(unit) {
    const head = unit?.head;
    const reader = this.readers.includes(unit);
    // Two views at most: whether it closes by hand follows what is drawn, one view included
    // (the other terminal in the panel region is drawn outside the split's tree).
    if (head && !reader && this._viewsCap) head.closable = this.twoViewClosable(unit);
    if (!head || (!reader && leaves(this.tree).length < 2)) return;
    // A reader's strip: its own title, the stoplight of the window it reads.
    const id = reader ? unit.windowId : unit.layout?.activeWindowId;
    const win = reader
      ? this.units.flatMap((u) => u.layout?.windows || []).find((w) => w.id === id)
      : (unit.layout?.windows || []).find((w) => w.id === id);
    if (!reader) head.label = win ? windowTitle(this.logicalSession(unit), win.index, win.name) : '';
    // The last pane can't close (closeView), so a live view's strip doesn't offer
    // to; a reader's always can — in the last pane, that shows the window again.
    // Two views at most (the phone): a live view closes by hand while both are drawn, and
    // the remaining one is then on screen alone (closeTwoView, worklist item 157).
    if (reader) {
      // A capture is a frozen copy: its strip says when it was taken, not what the window
      // it came from is doing now; the window's name brings that window into view
      // (goToWindowIn — what the Windows sidebar does for a pick).
      const owner = this.units.find((u) => (u.layout?.windows || []).some((w) => w.id === id));
      const src = captureSource({ win, title: unit.title });
      if (win && owner) src.run = () => this.goToWindowIn(unit.host || unit, id, this.logicalSession(owner));
      const stamp = captureStamp(unit.capturedAt);
      const named = this.captureName(unit);
      if (head.name !== named) head.name = named;
      if (head.work) head.work = null;
      if (head.stamp !== stamp) head.stamp = stamp;
      if (head.source?.text !== src.text || head.source?.gone !== src.gone || head.source?.label !== src.label) head.source = src;
      else head.source.run = src.run;
    }
    head.closable = reader || (this._viewsCap ? this.twoViewClosable(unit) : this.units.length > 1);
    // The window's stoplight and time-in-state, from the same server-wide maps the
    // recents tabs read (falling back to this view's own session copy).
    const w = this._work;
    const pick = (map, own) => (map?.has(id) ? map.get(id) : (own || ''));
    const work = win && !reader ? {
      working: pick(w?.workingById, win.working),
      since: pick(w?.workingSinceById, win.workingSince),
      activity: pick(w?.activityById, win.activity),
    } : null;
    // The badge text is part of the comparison, so the age keeps counting up.
    if (work) work.badge = workBadge(work.since, work.activity);
    if (JSON.stringify(work) !== JSON.stringify(head.work)) head.work = work;
    const moves = this._movesFor(unit);
    if (JSON.stringify(moves) !== JSON.stringify(head.moves)) head.moves = moves;
  }

  // Show a view's header controls while the pointer is near the top of the view: over
  // the strip itself, or within a few rows below it. Hovering anywhere in the view
  // would light every header up as the pointer crosses the screen; this keeps them
  // out of the way until you reach for them.
  _watchHeadProximity(region, head) {
    const NEAR_PX = 48;
    region.addEventListener('mousemove', (e) => {
      const near = e.clientY - region.getBoundingClientRect().top < NEAR_PX;
      if (head.near !== near) head.near = near;
    });
    region.addEventListener('mouseleave', () => { head.near = false; });
  }

  _refitSoon() {
    setTimeout(() => {
      for (const v of this._allViews()) { try { v.fit(); } catch (e) {} }
    }, 60);
  }

  // Divider drag-to-resize. A divider sits between two children of one split node —
  // regions or nested splits — and dragging it moves space between those two along
  // the split's axis (across for a left|right split, down for a top/bottom one).
  // Every child of that node is first pinned to its current pixel size as its flex
  // weight, so the others hold still and the weights stay proportional through later
  // window resizes. Each region's terminal has a ResizeObserver (fit + sendResize), so
  // xterm reflows and tmux gets the new size live as we drag; on release the weights
  // go back into the tree (and the per-client store) and a final refit settles it.
  _startDividerDrag(divider, path, e) {
    if (e.button !== 0) return;                  // left-drag only
    const node = divider.parentElement;
    const prev = divider.previousElementSibling;
    const next = divider.nextElementSibling;
    if (!node || !prev || !next) return;
    e.preventDefault();
    const across = node.classList.contains(ROW);
    const kids = [...node.children].filter((c) => !c.classList.contains('divider'));
    // Measure EVERY child in one pass BEFORE writing any weight: interleaving read and
    // write forces a reflow between them, so a later child would be measured after an
    // earlier one already took the space — snapping the divider to one side.
    const px = kids.map((c) => {
      const r = c.getBoundingClientRect();
      return Math.max(1, Math.round(across ? r.width : r.height));
    });
    kids.forEach((c, i) => { c.style.flexGrow = String(px[i]); });
    const i1 = kids.indexOf(prev);
    const i2 = kids.indexOf(next);
    const start = across ? e.clientX : e.clientY;
    const from = px[i1];
    const total = px[i1] + px[i2];
    const MIN = across ? 80 : 60;                // keep a usable sliver on both sides

    const onMove = (ev) => {
      let a = from + ((across ? ev.clientX : ev.clientY) - start);
      a = Math.max(MIN, Math.min(total - MIN, a));
      px[i1] = Math.round(a);
      px[i2] = total - px[i1];
      prev.style.flexGrow = String(px[i1]);
      next.style.flexGrow = String(px[i2]);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      this.tree = setSizesAt(this.tree, path, px);
      this._refitSoon();
      this._persistSizes();   // final sizes → per-client ClientStore
      for (const v of this._allViews()) this._paintHead(v);
    };
    // userSelect/cursor overrides keep the drag from selecting page text or
    // flipping to the default cursor when the pointer briefly leaves the 4px bar.
    document.body.style.userSelect = 'none';
    document.body.style.cursor = across ? 'col-resize' : 'row-resize';
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
  }

  // Double-click on a divider: the two views either side of it share their space
  // 50/50 (split-tree.js evenAt).
  _evenDivider(path, i) {
    this.tree = evenAt(this.tree, path, i);
    this._renderLayout();
    this._persistSizes();
  }

  _installControls() {
    // Global shortcuts (capture phase, Ctrl+Alt / Ctrl+Option based so they never
    // hit tmux's own Ctrl-b prefix and browsers don't reserve them). Where tmux has
    // a natural key AFTER its prefix we reuse that same letter, so muscle memory
    // carries over (Ctrl+Alt+<key> here == Ctrl-b <key> in tmux):
    //   w  choose-tree (window/session list) -> toggle the sidebar
    //   p  previous-window / n  next-window   -> step the recents strip
    //   P  previous-window / N  next-window   -> step the SESSION's window list
    //   x  kill-pane                          -> close the focused region
    //   [  copy-mode                          -> toggle copy/normal on the focused pane
    //   =  choose-buffer                      -> the sidebar's clipboard
    //   ?  list-keys                          -> the help overlay, up without holding
    //                                            (physical '/', Shift or not); the
    //                                            plain shortcut list moved to K (keys)
    //   0-9 select-window                     -> window N of the focused pane's session
    //   %  split-window -h                    -> split the focused view left | right
    //   "  split-window -v                    -> split the focused view top / bottom
    //   o  select-pane (next) / ; last-pane   -> move focus between regions
    //   &  kill-window                        -> kill the focused window (confirms)
    //   ]  paste-buffer                       -> paste the focused copy buffer
    //   f  find-window                        -> Exposé
    // Split-add has no unmodified tmux letter (tmux uses % / ", both need Shift), so
    // it keeps the intuitive Enter. Preview add ('i' = pIp, with ⇧ for a
    // floating corner box instead of the bar), preview hide/show ('h' = Hide) and
    // remove-current-from-recents ('d' = Dismiss) are tmuxtogo-only, so they keep their
    // own mnemonic letters.
    // stopPropagation keeps xterm from seeing them.
    window.addEventListener('keydown', (ev) => {
      // AltGr on Windows (and some Linux layouts) reports as Ctrl+Alt, so without
      // this guard every AltGr+letter — € on German, ę/ń/ć on Polish — would fire
      // a chord (KeyX closes a region, KeyC opens a window) and never reach the
      // terminal. AltGraph is never part of our chords.
      if (ev.getModifierState && ev.getModifierState('AltGraph')) return;
      if (this._mruCycle?.ui) { this._onMruSwitcherKey(ev); return; }
      // The split chooser is up: every key is its (Tab, the arrows, a digit, ⏎,
      // Esc), and nothing reaches the terminal. ⌃⌥V again closes it.
      if (this.splitChooser?.open) {
        if (['Control', 'Alt', 'Shift', 'Meta'].includes(ev.key)) return;
        if (ev.ctrlKey && ev.altKey && ev.code === 'KeyV') this.splitChooser._cancel();
        else this.splitChooser.onKey(ev);
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      // An open modal layer owns the keyboard. Its own capture listener can't
      // shield us — stopPropagation doesn't reach other listeners on the same
      // target, and this one was registered first — so the refusal lives here:
      // while a confirm question, the shortcuts overlay, or Exposé is up, the only
      // chord that still acts is the one that toggles that layer itself.
      if (this.sidebar?._confirm?.open) return;
      if (this.shortcuts?.open && ev.code !== 'KeyK') return;
      if (this.applications?.open) return;          // Settings > Applications has the keys
      // (Exposé in a native host's panel region is beside the views, not over them.)
      if (this.expose?.open && !this.expose.region && ev.code !== 'KeyF') return;
      // A hover preview on screen answers Escape (put the region back) and Enter (switch
      // to that window) wherever it came from — a recents tab, a preview tile, a region
      // chip — the way the sidebar's browse always did. Only while one is actually drawn,
      // so an Enter at the prompt is never taken from the terminal, and not while the
      // keyboard is in a panel or a field: the sidebar runs its own browse (its Escape
      // also closes it) and a text field's Enter is its own.
      if ((ev.key === 'Escape' || ev.key === 'Enter') && !ev.ctrlKey && !ev.altKey && !ev.metaKey
          && !ev.shiftKey && this.hover.activeUnit && !this._keyboardInPanel()) {
        if (ev.key === 'Escape') this.hover.cancel();
        else this.hover.commit();
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      // New window in the focused pane's session: Command+Option+C (Mac) OR
      // Ctrl+Option+C. Handled BEFORE the ⌃⌥-only guard below so the Cmd variant
      // (metaKey, no ctrlKey) is caught too, and swallowed so xterm never sees it
      // as a bare Ctrl+C (which would interrupt the foreground job — see the copy
      // handler in terminal-unit.js).
      if (ev.altKey && (ev.ctrlKey || ev.metaKey) && ev.code === 'KeyC') {
        this.newWindowInFocused();
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      // CAPITAL N / P (i.e. the chord + Shift): step the focused pane's own tmux
      // WINDOW LIST, in tmux's index order — literally tmux's ⌃b n / ⌃b p. The
      // lowercase n/p in the switch below step the recents strip instead; the two
      // are different lists (the strip holds ≤5 windows, can span sessions, and is
      // hand-ordered), so they get different keys rather than one key that guesses.
      // Matched HERE, above the ⌃⌥-only guard, so Command+Option+⇧N/P works on a
      // Mac too — same both-hands-fit reasoning as the ⌥C new-window chord above.
      if (ev.altKey && ev.shiftKey && (ev.ctrlKey || ev.metaKey) &&
          (ev.code === 'KeyN' || ev.code === 'KeyP')) {
        this.navigateWindows(ev.code === 'KeyN' ? +1 : -1);
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      if (!ev.ctrlKey || !ev.altKey || ev.metaKey) return;
      // Two views at most (the phone, profile views 'two'): the chords that make a view
      // do nothing (⌃⌥⏎, ⌃⌥%, ⌃⌥", the chooser ⌃⌥V), and reach no terminal either.
      if (this._viewsCap && (['Enter', 'KeyV'].includes(ev.code) || (ev.shiftKey && (ev.code === 'Digit5' || ev.code === 'Quote')))) {
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      // tmux's shifted keys, matched by physical key so they work on any layout's
      // shift row: % splits left | right and " splits top / bottom, as tmux's own
      // split-window does; & kills the window. Checked before the switch because
      // Digit5/Digit7 unshifted mean "go to window 5/7".
      if (ev.shiftKey && (ev.code === 'Digit5' || ev.code === 'Quote')) {
        this.splitAdd(ev.code === 'Quote' ? COL : ROW);
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      if (ev.shiftKey && ev.code === 'Digit7') {
        this.killFocusedWindow();
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      // Text size: the plain =/+ key is bigger and − smaller, the zoom keys every
      // browser and editor uses, with no Shift on either. That took = from the
      // copy buffers, which moved to the same key shifted (⇧=, still tmux's `=`,
      // choose-buffer): the sidebar with the keyboard in its clipboard, matched just
      // below. Key-repeat allowed: holding the chord keeps stepping.
      if (ev.code === 'Equal' && ev.shiftKey) {
        if (!ev.repeat) this.sidebar?.toggleZone('clip');
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      if (ev.code === 'Equal' || ev.code === 'NumpadAdd') {
        this.stepFontSize(+1);
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      if (ev.code === 'Minus' || ev.code === 'NumpadSubtract') {
        this.stepFontSize(-1);
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      // tmux 0–9 (select-window -t :N): the window with that index in the focused
      // pane's session.
      const digit = /^Digit([0-9])$/.exec(ev.code);
      if (digit && !ev.shiftKey) {
        this.selectWindowIndex(Number(digit[1]));
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      switch (ev.code) {
        case 'KeyV':                                   // the split chooser: how to split the view
          if (!ev.repeat) this.openSplitChooser();
          break;
        case 'KeyW':                                   // tmux 'w' (choose-tree): toggle sidebar
          this.sidebar?.toggleCollapsed();
          break;
        case 'Enter':                                  // split the focused view left | right
          this.splitAdd();
          break;
        case 'KeyX':                                   // tmux 'x' (kill-pane): close focused region
        case 'Backspace':                              // legacy alias, kept for muscle memory
          this.closeFocused();
          break;
        case 'KeyF':                                   // tmux 'f' (find-window): open/close Exposé
          this.expose?.toggle();
          break;
        case 'KeyO':                                   // tmux 'o' (select-pane -t :.+): next region
          this.focusNextRegion(+1);
          break;
        case 'Semicolon':                              // tmux ';' (last-pane): previously focused region
          this.focusLastRegion();
          break;
        case 'BracketRight':                           // tmux ']' (paste-buffer): paste the focused copy buffer
          this.pasteFocusedBuffer();
          break;
        case 'KeyI':                                   // add/remove focused window in the preview (i = pIp)
          // …and with Shift, pin it to a screen CORNER instead of the bar (or unpin it).
          // Same letter because it is the same question — where do I want to keep an eye
          // on this window — with Shift asking for the floating answer.
          if (ev.shiftKey) this.toggleFocusedPip();
          else this.toggleFocusedInPreview();
          break;
        case 'KeyH':                                   // hide/show the whole preview (h = Hide)
          this.togglePreviewHidden();
          break;
        case 'KeyD':                                   // remove the current window from recents/view (d = Dismiss)
          this.removeFocusedFromRecents();
          break;
        case 'KeyP':                                   // tmux 'p' (previous-window): recents left
          this.navigateRecents(-1);
          break;
        case 'KeyN':                                   // tmux 'n' (next-window): recents right
          this.navigateRecents(+1);
          break;
        case 'KeyL':                                   // hold ⌃⌥ + tap L: cycle MRU windows (⇧ reverses)
          if (!ev.repeat) this.navigateMru(ev.shiftKey ? -1 : +1);  // deliberate taps, not key-repeat runaway
          break;
        case 'Slash':                                  // tmux '?' (list-keys): the help overlay
          // Up without holding (as on a tab's first connection) until the chord is
          // tapped, Enter/Esc, or ⌃⌥? again. Shift or not: it is the ?-key either
          // way, and a Mac's Option layer makes "did they hold Shift" a guess.
          this.help?.toggleSticky();
          break;
        case 'KeyK':                                   // the full shortcut list (k = keys)
          this.shortcuts?.toggle();
          break;
        case 'Comma':                                  // tmux ',' (rename-window): rename current
          this.renameActiveWindow();
          break;
        case 'BracketLeft':                            // tmux '[' (copy-mode): toggle copy/normal
          this.toggleCopyMode();
          break;
        case 'KeyB':                                   // show/hide the build-id chip
          this.toolbar?.toggleBuild();
          break;
        case 'KeyM':                                   // mark the current line (tmux 'm' marks too)
          this.markHere();
          break;
        case 'KeyG':                                   // the sidebar's marks: go to a mark
          this.sidebar?.toggleZone('marks');
          break;
        case 'KeyS':                                   // find in the scrollback (s = search)
          this.toggleFind();
          break;
        case 'KeyT':                                   // the prose switch: Prose text on ⇄ off (t = text)
          // …and with Shift, its debug readout: why each row is drawn as it is.
          if (!ev.repeat) { if (ev.shiftKey) proseMode.setDebug(!proseMode.debug()); else this.toggleProseText(); }
          break;
        case 'KeyR':                                   // a scrollback reader of the focused view (r = read)
          if (!ev.repeat) this.openReader();           // from a reader: a fresh copy of its pane, in its place
          break;
        default:
          return;                                      // not ours — let it through
      }
      ev.preventDefault();
      ev.stopPropagation();
    }, true);

    // Releasing either half of the Ctrl+Alt chord ends an in-progress MRU walk, so
    // the next hold restarts from the freshly-updated recency order. A window blur
    // (tab switch, devtools) can swallow the keyup, so end there too.
    window.addEventListener('keyup', (ev) => {
      if (this._mruCycle && !this._mruCycle.host && (ev.key === 'Control' || ev.key === 'Alt')) this._endMruCycle();
    }, true);
    // A host's quick flip is no held chord: it ends on the host's commit (or the page's
    // own idle commit, HOST_STEP_IDLE_MS), not on a blur a tap on the host's button
    // may cause.
    window.addEventListener('blur', () => {
      if (this._mruCycle?.host) return;
      if (this._mruCycle?.ui) this._abortMruSwitcher();
      else this._endMruCycle();
    });

    // Mac trackpad 2-finger PINCH → Exposé. Browsers report a trackpad pinch as a
    // `wheel` event with ctrlKey set (the same signal used for pinch-zoom): deltaY
    // < 0 = spread (fingers apart / zoom-in), > 0 = pinch (fingers together). We
    // accumulate that signal: a decisive SPREAD opens Exposé and a decisive pinch
    // closes it, at whatever grid size its header is set to. One action per gesture
    // (see _pinchFired). Each such wheel is swallowed so the page never zooms. This
    // ctrlKey-wheel path is the one signal every engine emits for a trackpad pinch
    // (Chrome/Edge/Firefox/Safari), so there's enough info on the Mac to do this.
    // Gated to Mac so a Ctrl+scroll on a Windows/Linux mouse still zooms as usual.
    //
    // HOW MUCH FINGER TRAVEL IT TAKES IS OURS, not the OS's: the browser reports
    // every increment of the gesture and PINCH_THRESH decides how much of it is
    // "decisive". It started at 40, which was most of a full spread across the
    // trackpad before anything happened — the gesture felt broken rather than
    // deliberate. 12 fires about a third of the way in, still well past the
    // accidental two-finger jitter of a scroll (which doesn't set ctrlKey anyway).
    // The cost of over-sensitivity is small and self-correcting: the opposite
    // gesture is the undo, and _pinchFired keeps ONE gesture from toggling twice.
    if (IS_MAC) {
      this._pinchAccum = 0;
      this._pinchAt = 0;
      this._pinchFired = false;
      const PINCH_THRESH = 12;
      const PINCH_GAP = 250;                   // a pause this long = a fresh gesture
      window.addEventListener('wheel', (ev) => {
        if (!ev.ctrlKey) return;              // only the pinch-zoom gesture sets ctrlKey
        ev.preventDefault();                   // never let the pinch zoom the page
        ev.stopPropagation();                  // and never let it scroll the terminal
        const now = Date.now();
        if (now - this._pinchAt > PINCH_GAP) { // fresh gesture: forget the last one
          this._pinchAccum = 0;
          this._pinchFired = false;
        }
        this._pinchAt = now;
        // Already acted on this gesture — keep swallowing its tail (so it can't
        // zoom the page) but don't toggle again until the fingers come off.
        if (this._pinchFired) return;
        this._pinchAccum += -ev.deltaY;        // spread accumulates positive, pinch negative
        if (this._pinchAccum >= PINCH_THRESH) {
          this._pinchFired = true;
          if (!this.expose?.open) this.expose?.toggle();
        } else if (this._pinchAccum <= -PINCH_THRESH) {
          this._pinchFired = true;
          if (this.expose?.open) this.expose?.toggle();
        }
      }, { passive: false, capture: true });
    }
  }
}

// How many stored captures a page reads back after a reload, newest first; older
// ones stay in tmux (choose-buffer has them) but are not listed.
const MAX_RESTORE = 30;
// After a local mark change, how long the layout's copy of the marks is not applied.
const MARKS_GRACE_MS = 1500;

// A mark preview's dwell and grace: the window preview's (hover-preview.js).
const MARK_ENTER_MS = 220;

// How long a cross-session hop guards its view's intermediate layouts
// (_onUnitLayout): ample for a hop to land, short enough that one that never
// does cannot keep the view's real visits from counting.
const HOP_GUARD_MS = 5000;
// How often the independent views' state is re-read and the heartbeat checked
// (_viewTick), and the notice a refused pick of another view's window shows.
const VIEW_TICK_MS = 5000;
// How long a trade of windows with another view is kept against a blob written over it
// (_confirmSwap).
const SHOWN_IN_OTHER_VIEW = 'Shown in another view.';

// The guard for a view hopping to window `id` in `session`.
function hopGuard(id, session) {
  return { id, to: session, at: Date.now() };
}
const MARK_LEAVE_MS = 260;

// --- pane-buffer save helpers ------------------------------------------------

// How long to wait for a whole-buffer read before saying so. Generous: it is one
// tmux fork over a history that can be 100k lines, on a socket that may be busy,
// and the cost of waiting is a banner while the cost of giving up early is a
// download the user has to ask for twice.
const SCROLLBACK_TIMEOUT_MS = 30000;

// Decode a TmuxScrollbackData payload's base64 into text. Same byte path as a
// capture (atob -> Uint8Array -> UTF-8) because it is the same kind of thing: raw
// terminal output, which may hold multi-byte characters that a naive atob-to-
// string would tear in half.
function decodeScrollback(b64) {
  if (!b64) return '';
  const text = new TextDecoder().decode(CaptureCache.decodeAnsi({ data: b64 }));
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

// Decode a capture entry to plain text: base64 ANSI -> UTF-8, then strip SGR
// colour codes (the capture is stored WITH colour, same as the Exposé thumbnails)
// so the saved file is clean readable text.
function paneBufferText(entry) {
  if (!entry || !entry.data) return '';
  const text = new TextDecoder().decode(CaptureCache.decodeAnsi(entry));
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

// Turn a "session-index-name" stub into a safe download filename.
function sanitizeFilename(s) {
  return String(s).replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'pane';
}

// Hand the browser a text file download (Blob + object URL + synthetic click).
function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}


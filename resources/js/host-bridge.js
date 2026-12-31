// The host bridge, version 2: how an app that shows this page in a web view (the
// iPhone app's WKWebView) tells the page what layout to use, drives it with named
// commands, and learns its state. The contract is in README.md ("Host bridge").
//
//   app → page, before load   window.__tmuxToGoHostInit = { v: 1, profile: {…} }
//   page → app                window.webkit.messageHandlers.tmuxToGoHost.postMessage(msg)
//                             { type: 'hello', bridge: 2, commands: [...], features: [...], state }
//                             { type: 'state', state }   (on change, one per frame)
//                             { type: 'profile', profile, layout }   (after each setProfile)
//                             { type: 'profile', profile, layout, reason: 'viewport' [, rev] }
//                               (after a relayout for a resize: the new viewport, nothing new applied)
//                             { type: 'openSettings', group }   (feature openSettings)
//                             { type: 'paste', text }   (feature compose, profile pasteToHost)
//                             { type: 'pasteImageResult', id, ok, text } or { …, ok: false, error }
//                               (feature pasteImage: the answer to the host's pasteImage command, once)
//                             { type: 'find' }   (feature hostFind, profile hostFind)
//                             { type: 'exposeFilter' }   (feature hostExposeFilter, profile hostExposeFilter)
//                             { type: 'swipe', dir, where }   (feature twoFingerSwipe, profile twoFingerSwipe)
//                             { type: 'swipeStep' }   (feature swipeOrder: a vertical swipe stepped the terminal)
//                             { type: 'raiseKeyboard' }   (feature tapKeyboard, profile tapKeyboard)
//                             { type: 'cursorTap', x, y }   (feature cursorTap, profile cursorTap)
//                             { type: 'appTrace', id, trace } or { type: 'appTrace', id, error }
//                               (feature appTrace: the answer to the host's appTrace command, once)
//   app → page, after load    window.tmuxToGoHost.setProfile(p)
//                             window.tmuxToGoHost.command(name, args) → true | false
//                             window.tmuxToGoHost.getProfile() / getLayout()
//                             window.tmuxToGoHost.getSettings()   (feature settings)
//                             window.tmuxToGoHost.getClips() / getClip(id) / getViewText()   (feature compose)
//                             window.tmuxToGoHost.getCursorTarget()   (feature cursorTap)
//
// Cursor tap (feature `cursorTap`, still bridge 2; cursor-tap.js, worklist item 167): with the
// profile flag cursorTap, a tap on the cursor's tap target (the cursor's cell enlarged to 44 px,
// plus the rest of its line while the window's stoplight accepts input) posts
// { type: 'cursorTap', x, y } (the tap, in page coordinates: client + scroll) instead of
// raiseKeyboard; the host raises its keyboard and shows its own edit menu with Paste there.
// It holds also while the program has mouse tracking on (item 174); that tap is not sent on
// as the program's click, and taps off the target stay its clicks.
// The page draws no menu for it. getCursorTarget() is the focused terminal's target now, in
// page coordinates ({ cell, rects, accepting } or null), for the host's tests.
//
// Settings (feature `settings`, still bridge 2): the page's settings registry
// (settings-registry.js), injected as `settings`. The commands setSetting and
// runAction, getSettings(), the `settings` message (after hello, then on change, one
// per frame) and the profile field hostSettings (the groups the host draws itself).
// Without a registry none of it is there and hello is as before.
//
// openSettings (feature `openSettings`, with settings): a page control that stands for
// a group the host draws (Exposé's options button, with 'expose' in hostSettings)
// asks the host to open its settings on that group: { type: 'openSettings', group }.
// The page raises a cancelable window event 'tmuxtogo-open-settings' { detail: { group } };
// the installed bridge posts the message and cancels the event, so the control knows
// it was handled (else it draws its own in-page options).
//
// Theme (feature `theme`, still bridge 2): hello.theme, then a `theme` message
// { type: 'theme', theme } whenever the applied terminal theme changes (the page's
// menu, setSetting('terminal.theme'), another tab of this browser), so a host can
// paint its own chrome to match (term-theme.js themeEcho). Injected as `theme`.
//
// INERT WITHOUT THE HOST'S HANDLER. installHostBridge() returns null and defines
// nothing when window.webkit.messageHandlers.tmuxToGoHost is absent, so a normal
// browser never sees a hosted layout: there is no query flag, no storage key and no
// server option that turns this on. Only a native host can register that handler.
//
// The page owns all state. The bridge reads it from the toolbar — the same
// properties the page's own buttons render — and reports it whenever the toolbar
// re-renders with one of them changed, whatever changed it (the page's buttons, a
// keyboard chord, the server, or a bridge command). Native buttons are remote
// controls that render what they are sent.
//
// Everything outside installHostBridge() is plain data and injected objects, so it
// runs under node (test/host-bridge.test.mjs).
//
// The panel region (panelRegion, hinge, showPanel, state.panel) is panel-host.js,
// injected as `panels`; its geometry is panel-region.js.
//
// Views (feature `views`, still bridge 2; view-identity.js): with a `views` source,
// hello.view says which view this page is (null = the primary view, else the id the host
// put in the page address as ?view=<id>), state.views counts windows for a "New Window"
// offer, the profile field focusView says the host can bring another view forward, and a
// pick of a window another view shows posts { type: 'focusView', view, window } (the page
// raises the cancelable window event 'tmuxtogo-focus-view'; the installed bridge posts and
// cancels it, so the page knows it was handled, else it shows a notice).
// Feature `viewReturn` comes with `views`: a view coming back checks the other views
// before it beats again, and gives up a window another view took meanwhile.
//
// Compose (feature `compose`, still bridge 2): for a host with its own compose bar (a
// native text field the person drafts a command in). The command pasteDraft (the draft
// as one paste: the page's paste path, bracketed when the program asked for it, but the
// clipboard list is not told), getClips() / getClip(id) (the clipboard list), getViewText()
// (the focused view's text: a reader's whole capture, or a live terminal's screen), and
// the profile field pasteToHost: the page's paste actions (the touch Paste, a clip's
// Paste, the bottom bar, Ctrl/Cmd+V) post { type: 'paste', text } instead of pasting
// (text null: the system clipboard, which the host reads itself). The page raises the
// cancelable window event 'tmuxtogo-host-paste' { detail: { text } }; the installed bridge
// posts and cancels it when the profile asks, else the page pastes as before.
//
// The view (feature `view`, still bridge 2; view-apply.js, view-gate.js, view-feeds.js): the app's
// scene, the page's part, as one message `window.tmuxToGoHost.view(v)` { rev, panels, recents,
// pinnedBar, profile, feeds }. The page puts up exactly that (each panel draws its own inside),
// idempotently, drops a view older than the one applied, and echoes the rev it applied as
// state.viewRev. From the first view on the app is the one writer: a tap in the page that would
// change a panel's frame posts { type: 'intent', intent, panel?, rev } instead (view-gate.js) and
// waits for the next view. Without a view the page behaves as before; the desktop never gets one.
// One layout message (feature `viewWithProfile`, still bridge 2; plan-view-description 6b.5): the
// app's view carries the whole profile as `profile` (insets, region, hinge, strip, blocked, …)
// and the page applies the profile and the panels in ONE synchronous step (one layout pass: no
// frame where the panels are new and the edges old, or the reverse), then acknowledges the one
// rev: view() answers true, state.viewRev says it, and the profile echo, when the profile moved,
// carries it as { type: 'profile', profile, layout, rev }. A stale rev is dropped (false), the
// same rev again changes nothing. An app that lists no such thing keeps sending setProfile and
// a view without `profile`, which work as before.
// `feeds` says which live screens are wanted; applying reconciles the page's captures and tile
// terminals to that set, keyed by window id (view-feeds.js).
//
// Pictures (feature `pasteImage`, still bridge 2): the command pasteImage { id, type,
// data (base64), draft? } is a picture the host read itself (its clipboard, its photo
// picker). It goes the way a picture pasted here goes (image-paste.js: uploaded to the
// machine tmux runs on, its path pasted into the focused pane); with draft nothing is
// typed and the answer's `text` goes into the host's draft. Types: PNG, JPEG, GIF,
// WebP. The answer is posted once per accepted command: pasteImageResult.
//
// The network path (feature `networkPath`, still bridge 2): the command networkPath
// { expensive: true | false }, sent by the host after hello and on every path change
// (iOS: NWPath.isExpensive || isConstrained). On an expensive path the page probes its idle
// link every 30 s instead of 6 s and asks for the services list every 90 s instead of 30 s.
//
// Version 2 adds input (host-input.js): the commands key, text and paste, the
// profile flag hostInput and the state field inputTarget. Nothing version 1
// defined changed. The DOM side of key delivery and focus tracking is injected as
// `input`.
import { installFieldLift } from './field-lift.js';
import { createPanelHost } from './panel-host.js';
import { isPasteImageType } from './image-paste.js';
import { TOOLBAR_PLACES } from './panel-region.js';
import { hostInput, keyEventInit, createInputHost } from './host-input.js';
import { SIDEBAR_MODES } from './hosted-sidebar.js';
import { PINS_MODES } from './hosted-pins.js';
import { normalizeSection, sectionState, toggleAction, SECTIONS } from './sidebar-sections.js';
import { fullKeyTarget, pinnedKeyAction, fullPanelsEnd, textKeys } from './full-panels.js';
import { settings as pageSettings } from './settings-registry.js';
import { hostPreviewArgs } from './service-shots.js';
import { themeEcho, loadTheme, THEME_KEY, APPEARANCE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY, setHostAppearance } from './term-theme.js';
import { setScrollHosted } from './scroll-default.js';
import { createLookStorage } from './look-storage.js';
import { viewProfile as pageViewProfile } from './view-profile.js';
import { normalizeView, panelTarget, currentPanel, planPanel, profileFor, planOther, planFocus, planTray } from './view-apply.js';
import { createViewGate, installGate, wrapLastUsed } from './view-gate.js';
import { createFeedReconciler } from './view-feeds.js';
import { createLadderBridge } from './ladder-bridge.js';
import { setDriven, isDriven, onSocketClosed } from './link-driven.js';
import { findKeep, FIND_KEEP_FEATURE } from './find-keep.js';
import { proseMode, proseDrawing } from './prose-mode.js';
import { appList, isMonoProse, editsArg, PROSE_CHOICES } from './applications.js';
import { toRef, parse as parseRef, INSTANCE, SERVICE } from './item-ref.js';
import { instanceItem } from './view-item.js';
import { sizeHold } from './size-hold.js';
// The focused terminals' resizes seen (xterm's onResize, terminal-unit.js): state.findKeep.resizes.
let termResizes = 0;

export const BRIDGE_VERSION = 2;

// Feature ladder: the page answers the host's connection ladder (ladder-bridge.js): hello(runId),
// check(runId), reconnect(runId), and `socketClosed` messages. With `driven` in the init object
// the page also recovers nothing on its own (link-driven.js). README § Host bridge.
export const LADDER_FEATURE = 'ladder';

// setWorkQueue (feature workQueue): the Work Queue (Exposé's tiles grouped by work status,
// with a chip per group) on or off, explicitly; state.workQueueOpen says it is open, and
// state.exposeOpen is then false (one overlay, two modes).
// setExpose and setPreviewShown (feature overlayState) are explicit on/off forms of
// the Exposé chord and the preview's show/hide, with state.exposeOpen to match;
// setLastUsed (feature lastUsedOverlay) the "Last used" tiles as an overlay outside a
// panel region, with state.lastUsedOpen.
// lastUsedStep (feature lastUsedStep): the host's own Last used button as a quick
// flip — one tap to the previous window at once, more taps (the host keeps the time)
// stepping a highlight back through the Last used overlay, then a commit or a cancel
// (SplitManager.hostLastUsedStep; README § Host bridge, "Last used as a quick flip").
// lastUsedRevert (feature lastUsedRevert): a host that keeps the flip's sequence open for
// its quick-succession window ({ back: 1, seq }, its commit when the window runs out) sends
// { revert: true, seq } for a second tap in it: the view goes back to where the sequence
// started and the Last used overlay opens as the picker in the order from before the flip;
// only a pick from it is recorded (SplitManager._hostRevert).
// reconnect (feature reconnect): the host's tunnel is back; every terminal's socket is
// made live now (SplitManager.reconnectAll), and state.reconnecting says while one is
// being opened or retried.
// setAppRules (feature paneApp): recognition rules for the app running in the focused
// terminal. `{ scope: 'server' | 'app', rules: [{ match, key, label }] }` (a bare array is
// the server's): 'server' replaces this server's rules (saved on the server, a write);
// 'app' is the host's own layer, tried after the server's. The server refuses a bad
// regular expression with a tmux error. State field `activeApp` { key, label } is what the
// server recognised (only a key and a label ever cross: never a command line).
// setServerSequences (feature serverSequences): `{ sequences, groups }` replaces this server's layer
// of key sequences (saved on the server, a write; every device sees it). State field
// `serverSequences` is that layer, sent at hello and whenever it changes.
// activeApp.source (item 279) says which signal named the app: 'proc' or 'ps' (the foreground
// command line), 'name' (tmux's pane_current_command) or 'pane_title' (a title rule, for a
// program in another container or behind ssh); a word, never the line or the title.
// activeApp.gen (feature appTrace) is a counter that rises when the focused terminal's command
// line changes (never the line, nor its hash): the host's open editor asks for a new trace then.
// appTrace (feature appTrace, item 232): `{ id, mine: [application], server?: [application] }`,
// an application being `{ key, name?, match: [string], groups? }`, asks the server for the
// match trace of the focused terminal's command line: mine is the host's own applications as
// its editor holds them now (drafts included), server (optional) the server's for this answer
// only. A write (a read-only server, and this page for it, refuses: false). The answer is
// posted ONCE as { type: 'appTrace', id, trace } (or { …, error }) and kept nowhere: it is the
// only message that carries a command line, and the page itself never asks.
// setSequenceGroups (feature sequenceGroups): `{ groups, applications }` replaces this server's
// applications and the host's groups (saved on the server, a write; every device sees them).
// State field `sequenceGroups` is `{ applications, groups? }` (groups absent: never written).
// setSidebar (feature sidebarSections): the windows sidebar open or closed, explicitly,
// on one section ({ open, section }); toggleSidebar takes { section } too.
export const COMMANDS = Object.freeze(['toggleSidebar', 'toggleCopyMode', 'toggleTools', 'openStatus', 'showPanel', 'key', 'text', 'paste', 'redraw', 'setExpose', 'setPreviewShown', 'setLastUsed', 'reconnect', 'lastUsedStep', 'setSidebar', 'windowStep', 'setWorkQueue', 'windowSwipe', 'windowSwipeBack', 'swipeRunEnd', 'setAppRules', 'setServerSequences', 'appTrace', 'setSequenceGroups']);
// expose and pinned (feature viewControls): the tools tray's Exposé button and its
// show/hide-pinned toggle, which only open views a host has its own buttons for.
export const HOST_CONTROLS = Object.freeze(['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned', 'workQueue']);
export const PANELS = Object.freeze(['sidebar', 'windows', 'marks', 'clipboard', 'preview', 'expose', 'lastUsed', 'none']);
export const TOOLBARS = Object.freeze(['full', 'recents']);
// What `features` in hello lists: panelRegion (with a panel host),
// profileEcho (hello.profile, the profile message, getProfile), statusOpen (the state
// field), blocked (the profile field; with a panel host, which applies it),
// sidebarMode (the profile's `sidebar` field: hosted-sidebar.js), toolbarPlace (the
// profile's `toolbarPlace` field: the toolbar row at the top of the panel region; with a
// panel host, which applies it), panelLastUsed (showPanel('lastUsed'), the "Last used"
// panel; with a panel host), toolbarSpan (toolbarPlace 'span': the row across the top of
// a side-by-side split, terminals and panel under it; with a panel host), toolbarHidden
// (the profile's `toolbarHidden`: no toolbar row drawn or reserved; with a panel host),
// overlayState (the commands setExpose and setPreviewShown, the state field exposeOpen),
// lastUsedOverlay (setLastUsed, state.lastUsedOpen: the "Last used" panel's component as
// an overlay outside a panel region), panelOverlay (the profile's `panelOverlay`: the
// region drawn over the terminals, which keep their layout; with a panel host),
// viewControls (hostControls takes `expose` and `pinned`), reconnect (the `reconnect`
// command and the state field `reconnecting`), lastUsedStep (the `lastUsedStep` command),
// panelFull (the profile's `panelFull`: outside a panel region the windows sidebar and
// the pinned windows open full screen over the terminal, which keeps its size;
// full-panels.js), sidebarSections (the sidebar shown as one section: toggleSidebar's
// { section }, setSidebar, showPanel's 'windows' / 'marks' / 'clipboard', the state
// field sidebarSection; sidebar-sections.js), viewProfile (hello.viewProfile = { platform,
// name, key }: which saved view profile this page reads and writes, view-profile.js;
// always present), recentsStrip (the profile's `barStrip` { side, width }: the system's
// side strip the recents track runs on under, to the screen edge; the --ttg-host-strip-*
// variables; recents-strip.js stripTrack), cornerCover (the profile's `cornerCover` { x, y,
// width, height }: the system's status cluster over an end of the toolbar row; the recents
// track runs on under it and scrolls clear, Exposé keeps below it; recents-strip.js
// coverTrack), panelClear (the profile's `panelClear` [{ x, y, width, height }]: full screen's
// cut-outs, which only the full-screen panels and Exposé keep clear of; full-panels.js fullBox),
// pinnedBarFrame (the state field `pinnedBarFrame` { x, y, width, height }: the docked pinned bar's
// box while it is mounted beside the terminals, in CSS px viewport coordinates (the web view's own),
// null while it is hidden, empty, floating, a corner box, the full-screen grid or in the panel
// region; sent again whenever it changes: a resize, show or hide, mount or float, the bar moving.
// A host drawing over the terminal's area (the app's service region) leaves it showing beside;
// hosted-pins.js pinnedBarFrame), sidebarFrame (the state field `sidebarFrame` { x, y, width,
// height, floating }: the open sidebar's box beside or over the terminals, in CSS px viewport
// coordinates, `floating` true when it floats over them rather than mounted beside them; null
// while it is closed, in the panel region or full screen; sent again whenever it changes. A host
// drawing over the terminal's area keeps beside a mounted one and leaves a floating one showing
// through; hosted-sidebar.js sidebarFrame), lastUsedRevert (the `lastUsedStep` command takes
// `{ revert: true, seq }`: a second tap of a flip the host has not committed yet goes back to
// where the sequence started and opens the Last used picker there, recording only a pick).
// Not the host's layout `profile` above: that is hello.profile.
export const FEATURES = Object.freeze(['panelRegion', 'profileEcho', 'statusOpen', 'blocked', 'sidebarMode', 'toolbarPlace', 'panelLastUsed', 'toolbarSpan', 'toolbarHidden', 'overlayState', 'lastUsedOverlay', 'panelOverlay', 'viewControls', 'reconnect', 'lastUsedStep', 'panelFull', 'sidebarSections', 'pinsMode', 'ready', 'viewProfile', 'twoFingerSwipe', 'tapKeyboard', 'workQueue', 'view', 'recentsStrip', 'paneCommand', 'viewWithProfile', 'cursorTap', 'swipeOrder', 'paneApp', 'serverSequences', 'appTrace', 'sequenceGroups', 'viewToolsTray', 'cornerCover', 'viewKeys', 'panelClear', 'pinnedBarFrame', 'sidebarFrame', 'lastUsedRevert']);
// Where the toolbar row goes while a panel region is shown: TOOLBAR_PLACES (panel-region.js).
export { TOOLBAR_PLACES };
// Features that need the panel host.
const PANEL_FEATURES = Object.freeze(['panelRegion', 'blocked', 'toolbarPlace', 'panelLastUsed', 'toolbarSpan', 'toolbarHidden', 'panelOverlay']);
// With a settings registry: the feature, and the two commands, appended to the lists.
export const SETTINGS_FEATURE = 'settings';
// The pinned bar's Float/Mount asked by a host's settings call: the setting itself, or the Tools entry's option.
export const placementAsk = (id, value) => (value === 'float' || value === 'mount') && (id === 'preview.placement' || id === 'tools.pinnedBar');
export const SETTINGS_COMMANDS = Object.freeze(['setSetting', 'runAction']);
// With a settings registry too: the page may ask the host to open its settings on a
// group the host draws (bridge.openSettings, the `openSettings` message).
export const OPEN_SETTINGS_FEATURE = 'openSettings';
// With settings too: the profile's hostHandles and the hostTool message (a host takes an
// action over natively; see settings-registry.js run).
export const HOST_HANDLES_FEATURE = 'hostHandles';
// With a theme source: the feature (hello.theme and the `theme` message).
export const THEME_FEATURE = 'theme';
// With a views source: the feature (hello.view, state.views, profile.focusView, focusView).
export const VIEWS_FEATURE = 'views';
// …and with it: a view coming back (shown again, or its socket reconnected) checks the
// other views before it claims its windows again, and moves off a window another view
// took meanwhile (view-identity.js planViewReturn). No field, command or message.
export const VIEW_RETURN_FEATURE = 'viewReturn';
// …and with it: a view off screen holds nothing (feature viewAway: the commands setAway,
// for this page's own window, and viewsAway, for other windows of the same host), and a
// pick of a window another view shows trades windows with it (feature viewSwap; no field
// or command: the focusView message is then only for a view that cannot trade).
export const VIEW_AWAY_FEATURE = 'viewAway';
export const VIEW_SWAP_FEATURE = 'viewSwap';
export const VIEW_COMMANDS = Object.freeze(['setAway', 'viewsAway']);
// With the other terminal (other-terminal.js): the profile field `views` ('two': the main
// terminal and the other terminal, and no way to make another view), the command
// otherTerminal { on?, arrange?, window?, session?, away?, promote? }, state.otherTerminal
// { on, arrange, window, session, away } and state.mainWindow { window, session } (the main
// terminal's window). A view page opened with ?view=<id>&start=@N starts on that window. README § Host bridge, "The other terminal".
export const OTHER_TERMINAL_FEATURE = 'otherTerminal';
// With the other terminal, the view carries it: view.otherTerminal { shown, arrange, rect } is
// applied like a panel (the app then sends no otherTerminal command for it), and view.focus
// names the terminal with the focus while both show (a tap on the other one is the `focus`
// intent, view-gate.js).
export const VIEW_OTHER_TERMINAL_FEATURE = 'viewOtherTerminal';
export const VIEW_FOCUS_FEATURE = 'viewFocus';
export const OTHER_TERMINAL_COMMANDS = Object.freeze(['otherTerminal']);
// With remote services (item 106 phase 4; the manager has `services`, service-frames.js): a
// service picked anywhere in the page posts { type: 'openService', name, url, frameable } and
// the page draws nothing for it (the app shows it in its own region); a window picked in the
// page afterwards posts { type: 'closeService' }. The command openService { name } picks a
// service as the page's own lists do (a visit: Recents, Exposé, Last used). State:
// services [{ name, url, frameable, alive, remotePort?, localPort? }] (empty while no launcher answers), launcher
// (bool), focusedItem (the item ref the focused terminal shows: 'tmux:@N', a capture...).
// While the app shows an instance, a new sign-in address for it in the launcher's list (a new launcher
// after a resume: ticket or port) is posted again as openService with renewed: true, once per change.
// A service the host's own Last used flip or revert shows or leaves (lastUsedStep { back: 1, seq } or
// { revert: true, seq }) is posted with hop: seq on openService or closeService: the view passing
// through it, not a pick (no visit is counted for it either), so the host keeps that sequence open
// and a picker the revert opens stays up.
export const SERVICES_FEATURE = 'services';
// With the profile field serviceInstances (item 292): state.serviceInstances is the live instances
// [{ id: 'svcinst:<id>', service, name, order }] in list order, and the commands
// openServiceInstance { id } (open and show that one) and closeServiceInstance { id } (close
// that one for good; the service stays registered) take the id from the list. stepAsideServiceInstance
// { id } (item 329) hides the shown instance and moves the pane on as the page's own bar × does; the
// instance, its frame, history, Last used and Exposé entries stay.
// servicePreview { instance, image } (item 354c) is the app's own snapshot of an instance's view (a
// jpeg or png data URL of at most 60 KB): the page keeps it as that instance's preview (service-shots.js);
// false for an unknown instance or an image the page does not accept.
export const SERVICES_COMMANDS = Object.freeze(['openService', 'openServiceInstance', 'closeServiceInstance', 'stepAsideServiceInstance', 'servicePreview']);
// With a compose source: the feature and its command (getClips, getClip, getViewText,
// profile.pasteToHost and the `paste` message come with it).
export const COMPOSE_FEATURE = 'compose';
export const COMPOSE_COMMANDS = Object.freeze(['pasteDraft']);
// With a manager that takes a host's pictures (SplitManager hostPasteImage): the feature
// and its command.
export const PASTE_IMAGE_FEATURE = 'pasteImage';
export const PASTE_IMAGE_COMMANDS = Object.freeze(['pasteImage']);
// With a manager that adopts copies (SplitManager.adoptCopy): the feature and its command
// adoptCopy (text). A copy the host made in a view of its own (the iPhone app's service
// views) joins the clipboard ring as a copy, announced like a terminal's; the page writes
// no clipboard (the host's already holds it). False for a non-string or empty text.
export const ADOPT_COPY_FEATURE = 'adoptCopy';
// With a manager that adapts to the network path (SplitManager.setNetworkPath; the power
// pass, 2026-12-26): the feature and its command networkPath { expensive } — true on a path
// that costs the phone (iOS NWPath.isExpensive or isConstrained: cellular, a personal
// hotspot, Low Data Mode), false otherwise. The host sends it once after hello and again on
// every path change. On an expensive path the page's idle link probe waits 30 s instead of
// 6 s and the services list is asked every 90 s instead of 30 s. False when args is not
// { expensive: boolean }. The launcher's own half is sshx Transport.SetExpensivePath.
export const NETWORK_PATH_FEATURE = 'networkPath';
export const NETWORK_PATH_COMMANDS = Object.freeze(['networkPath']);
export const ADOPT_COPY_COMMANDS = Object.freeze(['adoptCopy']);
// With a host-find source: a host draws the find field itself and drives the page's find
// in scrollback (README § Host bridge, "Find driven by the host"): the commands, state.find,
// the profile field hostFind and the `find` message.
export const HOST_FIND_FEATURE = 'hostFind';
export const HOST_FIND_COMMANDS = Object.freeze(['findOpen', 'findSet', 'findNext', 'findPrev', 'findClose']);
// With a host-expose-filter source: a host types Exposé's filter in its own field (README §
// Host bridge, "Exposé filter typed by the host"): the commands, state.exposeFilter, the
// profile field hostExposeFilter and the `exposeFilter` message.
export const HOST_EXPOSE_FILTER_FEATURE = 'hostExposeFilter';
// Prose text, the phone preview (feature `proseText`, item 278; prose-mode.js setHost): the
// profile field proseText (only `true`) turns Smart text on, with Markdown marks; the state
// field prose ('on' | 'off') says whether the focused terminal's prose layer is drawing.
export const PROSE_TEXT_FEATURE = 'proseText';
// The page's one-line notices (a refusal, a read-only note) go to the host as `{ type: 'notice',
// text }` when the profile asks (profile field hostNotice), and the toolbar draws no line (item 318).
export const HOST_NOTICE_FEATURE = 'hostNotice';
// state.landing (boolean): true from a socket close / reconnect until the view is settled (the
// window the view returns to shown, the view return checked, the prose layer applied); and
// state.shownWindow, for tests: the window the visible terminal draws (null while held hidden).
// landing-state.js has the rule and every exit; README § Host bridge, state.landing.
export const LANDING_FEATURE = 'landing';
export const HOST_EXPOSE_FILTER_COMMANDS = Object.freeze(['exposeFilterOpen', 'exposeFilterSet', 'exposeFilterMove', 'exposeFilterAccept', 'exposeFilterClose']);
// At most this many blocked rectangles are kept (the first ones that are valid).
export const MAX_BLOCKED = 8;
const SIDES = ['top', 'right', 'bottom', 'left'];

// The toolbar properties the state is read from. A toolbar re-render that changed
// none of them sends nothing (the activity spinner re-renders it constantly).
export const STATE_SOURCES = Object.freeze([
  'copyMode', 'bufferCount', 'collapsed', 'toolsOpen', 'previewCount', 'previewHidden', 'linkState',
  'linkMenuOpen', 'linkRetrying', 'landing', 'shownWindow',
]);

export const DEFAULT_PROFILE = Object.freeze({
  toolbar: 'full',
  hostControls: Object.freeze([]),
  insets: Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 }),
  panelRegion: null,
  hinge: null,
  blocked: Object.freeze([]),
  hostInput: false,
  sidebar: 'saved',
  pins: 'saved',
  toolbarPlace: 'terminals',
  toolbarHidden: false,
  panelOverlay: false,
  findKeepsSize: false,
  panelFull: false,
  hardwareKeyboard: false,
  twoFingerSwipe: false,
  tapKeyboard: false,
  cursorTap: false,
  appearance: null,
  fieldKeyboard: 0,
});

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function rect(r) {
  if (!isObj(r)) return null;
  const x = num(r.x), y = num(r.y), width = num(r.width), height = num(r.height);
  if (x === null || y === null || width === null || height === null || width < 0 || height < 0) return null;
  return { x, y, width, height };
}

// A profile from the host, made safe to apply: a known toolbar or 'full', only known
// controls (each once), non-negative finite insets (0 otherwise), a rectangle or null,
// and up to MAX_BLOCKED blocked rectangles with a size (bad and empty ones dropped).
// Rectangles are kept as sent: clipping to the viewport is the layout's (it changes
// with the viewport; the clipped ones are in the layout object).
// Unknown fields are dropped — versions are additive, so a newer host's extra fields
// must not break an older page.
//
// `settingsGroups` (the registry's group ids, when the page has one) adds the field
// hostSettings: the named groups that are known, each once, in the registry's order.
//
// `views` (the page has a views source) adds the field focusView: only `true` says the
// host can bring another view forward when asked (the focusView message).
//
// `compose` (the page has the compose feature) adds the field pasteToHost: only `true`
// sends the page's paste actions to the host (the `paste` message).
//
// `hostFind` (the page has the hostFind feature) adds the field hostFind: only `true` sends
// the page's own ways to find (⌃⌥S, the tools' Find) to the host (the `find` message).
//
// `hostExposeFilter` (the page has the hostExposeFilter feature) adds the field
// hostExposeFilter: only `true` removes Exposé's own filter field and sends the page's ways
// to start filtering to the host (the `exposeFilter` message).
//
// `handles` (the names the registry's tools declare as `hostHandles`, with a registry)
// adds the field hostHandles: the named ones that are known, each once, in that order.
//
// `prose` (the page has the proseText feature) adds the field proseText: only `true` turns
// Smart text on (prose-mode.js setHost); anything else keeps Monospace.
export function normalizeProfile(p, settingsGroups = null, { views = false, compose = false, hostFind = false, hostExposeFilter = false, handles = null, twoViews = false, prose = false, hostNotice = false } = {}) {
  const out = normalizeProfileV2(p);
  const strip = barStrip(p);
  if (strip) out.barStrip = strip;
  // The host's status cluster over an end of the toolbar row (recents-strip.js coverTrack):
  // kept when it is a rectangle with a size, else absent.
  const cover = isObj(p) ? rect(p.cornerCover) : null;
  if (cover && cover.width > 0 && cover.height > 0) out.cornerCover = cover;
  // Full screen's cut-outs (feature panelClear: the island, a camera housing): only the
  // full-screen panels keep clear of them (full-panels.js fullBox, Exposé's _placeClear); the
  // terminal runs under them. Kept when rectangles with a size, at most MAX_BLOCKED; else absent.
  const clear = isObj(p) && Array.isArray(p.panelClear)
    ? p.panelClear.map(rect).filter((r) => r && r.width > 0 && r.height > 0).slice(0, MAX_BLOCKED) : [];
  if (clear.length) out.panelClear = clear;
  if (views) out.focusView = isObj(p) && p.focusView === true;
  // The host's instance id (scope of the one-window-one-view rule; view-identity.js
  // pageScope): kept when well formed, else null (the page then uses one scope per host).
  if (views) out.instance = isObj(p) && typeof p.instance === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(p.instance) ? p.instance : null;
  if (compose) out.pasteToHost = isObj(p) && p.pasteToHost === true;
  if (hostFind) out.hostFind = isObj(p) && p.hostFind === true;
  if (hostExposeFilter) out.hostExposeFilter = isObj(p) && p.hostExposeFilter === true;
  if (hostNotice) out.hostNotice = isObj(p) && p.hostNotice === true;
  // `twoViews` (the page has the other terminal) adds the field views: 'two' caps the page
  // at the main terminal and the other terminal; anything else is null (generic views).
  if (twoViews) out.views = isObj(p) && p.views === 'two' ? 'two' : null;
  if (prose) out.proseText = isObj(p) && p.proseText === true;
  // The host draws Settings > Applications (feature applicationsSettings, item 302).
  if (isObj(p) && p.applicationsSettings === true) out.applicationsSettings = true;
  // The host takes `svcinst:<id>` refs unchanged (feature serviceInstances); else it is sent `service:<name>`.
  if (isObj(p) && (p.serviceInstances === true || p.serviceInstances === 1)) out.serviceInstances = true;
  if (Array.isArray(settingsGroups)) {
    const asked = isObj(p) && Array.isArray(p.hostSettings) ? p.hostSettings : [];
    out.hostSettings = settingsGroups.filter((g) => asked.includes(g));
  }
  if (Array.isArray(handles)) {
    const asked = isObj(p) && Array.isArray(p.hostHandles) ? p.hostHandles : [];
    out.hostHandles = handles.filter((h) => asked.includes(h));
  }
  return out;
}

// The host's occluded side strip: { side: 'left'|'right', width } with a positive finite
// width, else nothing (the field is then absent, and the page draws as it always did).
function barStrip(p) {
  const b = isObj(p) ? p.barStrip : null;
  if (!isObj(b) || (b.side !== 'left' && b.side !== 'right')) return null;
  const width = num(b.width);
  return width !== null && width > 0 ? { side: b.side, width } : null;
}

function normalizeProfileV2(p) {
  if (!isObj(p)) return { ...DEFAULT_PROFILE, hostControls: [], insets: { ...DEFAULT_PROFILE.insets }, blocked: [] };
  const insets = {};
  for (const s of SIDES) {
    const v = isObj(p.insets) ? num(p.insets[s]) : null;
    insets[s] = v !== null && v > 0 ? v : 0;
  }
  return {
    toolbar: TOOLBARS.includes(p.toolbar) ? p.toolbar : 'full',
    hostControls: Array.isArray(p.hostControls)
      ? HOST_CONTROLS.filter((c) => p.hostControls.includes(c))
      : [],
    insets,
    panelRegion: rect(p.panelRegion),
    hinge: rect(p.hinge),
    blocked: Array.isArray(p.blocked)
      ? p.blocked.map(rect).filter((r) => r && r.width > 0 && r.height > 0).slice(0, MAX_BLOCKED)
      : [],
    hostInput: p.hostInput === true,
    sidebar: SIDEBAR_MODES.includes(p.sidebar) ? p.sidebar : 'saved',
    // 'floating' forces the docked pinned bar to float over the terminals (hosted-pins.js).
    pins: PINS_MODES.includes(p.pins) ? p.pins : 'saved',
    toolbarPlace: TOOLBAR_PLACES.includes(p.toolbarPlace) ? p.toolbarPlace : 'terminals',
    // The toolbar row is not drawn and takes no room (the host shows its own row there,
    // e.g. a key row while its keyboard is up). Only `true` hides it.
    toolbarHidden: p.toolbarHidden === true,
    // The panelRegion is drawn over the terminals, which keep the layout they had.
    panelOverlay: p.panelOverlay === true,
    // Find keeps the terminal's size (find-keep.js): the terminals keep the layout they had
    // before the flag; the insets are then only what the host covers. Only `true` turns it on.
    findKeepsSize: p.findKeepsSize === true,
    // Outside a panel region the windows sidebar and the pinned windows open full
    // screen over the terminal (full-panels.js). Only `true` turns it on.
    panelFull: p.panelFull === true,
    // A hardware keyboard is attached: the keyboard shortcut hints show (key-hints.js).
    hardwareKeyboard: p.hardwareKeyboard === true,
    // Two-finger swipes (two-finger-swipe.js; feature twoFingerSwipe): only `true` turns them
    // on. The host's Settings switch sends false.
    twoFingerSwipe: p.twoFingerSwipe === true,
    // A tap on a terminal whose program asked for no mouse raises the host's keyboard
    // (tap-keyboard.js; feature tapKeyboard): posted as { type: 'raiseKeyboard' }.
    tapKeyboard: p.tapKeyboard === true,
    // A tap on the cursor's tap target asks the host for its keyboard and edit menu
    // (cursor-tap.js; feature cursorTap): posted as { type: 'cursorTap', x, y }.
    cursorTap: p.cursorTap === true,
    // The host's resolved light/dark ('dark' | 'light'; the app resolves "follow the
    // system" itself, live). While set it picks the theme group, over this page's own
    // Appearance pick (term-theme.js resolveGroup). null = the page decides.
    appearance: p.appearance === 'dark' || p.appearance === 'light' ? p.appearance : null,
    // The bottom inset the page will have once one of its fields (a rename) has the
    // keyboard: the host's last measured keyboard in this pose; 0 = not known. The windows
    // sidebar scrolls a row being renamed above it before the keyboard comes up
    // (rename-lift.js). Positive finite numbers only.
    fieldKeyboard: (() => { const v = num(p.fieldKeyboard); return v !== null && v > 0 ? v : 0; })(),
  };
}

// A deep copy, so what the host is given can never alias what the page uses.
const copy = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));

// The state, read off the toolbar (what the page's own buttons show), the panel
// region's `panel` off `panels` (panel-host.js) when there is one, and where typing
// goes off `input` (version 2).
export function activePaneCommand(layout) {
  const w = layout && (layout.windows || []).find((x) => x.id === layout.activeWindowId);
  const p = w && ((w.panes || []).find((x) => x.id === layout.activePaneId) || (w.panes || []).find((x) => x.active));
  return typeof p?.command === 'string' ? p.command : null;
}

const paneCommandField = (manager) => {
  const c = activePaneCommand(manager?.focusedView?.layout || manager?.focusedUnit?.layout);
  return c === null ? {} : { activePaneCommand: c };
};

// Feature paneApp: the app the server recognised in the focused terminal's active pane.
// Only a key and a short label; anything else on the layout field is dropped.
export function activePaneApp(layout) {
  const a = layout && layout.activePaneApp;
  if (!a || typeof a.key !== 'string' || !a.key || a.key.length > 40) return null;
  const label = typeof a.label === 'string' && a.label ? a.label.slice(0, 40) : a.key;
  const out = { key: a.key, label };
  // Feature appTrace: gen, a counter (never the command line).
  if (Number.isSafeInteger(a.gen) && a.gen >= 0) out.gen = a.gen;
  // Item 279: which signal named the app, one word from a fixed list (never the line or the title).
  if (APP_SOURCES.includes(a.source)) out.source = a.source;
  return out;
}

// activeApp.source: "proc" / "ps" (the foreground command line), "name" (tmux's
// pane_current_command) or "pane_title" (a title rule: the cross-container signal).
export const APP_SOURCES = Object.freeze(['proc', 'ps', 'name', 'pane_title']);

const paneAppField = (manager) => {
  const a = activePaneApp(manager?.focusedView?.layout || manager?.focusedUnit?.layout);
  return a === null ? {} : { activeApp: a };
};

// Feature serverSequences: this server's layer of key sequences, { sequences, groups }, as the
// server keeps it (the host's own JSON; only the two arrays of objects cross).
export function serverSequencesLayer(raw) {
  if (!isObj(raw)) return null;
  const objs = (a) => Array.isArray(a) && a.every(isObj);
  const sequences = raw.sequences === undefined ? [] : raw.sequences;
  const groups = raw.groups === undefined ? [] : raw.groups;
  if (!objs(sequences) || !objs(groups) || sequences.length > 500 || groups.length > 200) return null;
  return { sequences, groups };
}

const serverSequencesField = (manager) => {
  const l = serverSequencesLayer(manager?.focusedView?.layout?.serverSequences || manager?.focusedUnit?.layout?.serverSequences);
  return l === null ? {} : { serverSequences: l };
};

// An application as the host's editor and the server's file hold it: { key, name?, match, suggestions?,
// groups? }; null when malformed. Patterns are checked by the server (a draft's error is
// part of the trace).
function applicationArg(a) {
  if (!isObj(a) || typeof a.key !== 'string' || !a.key || a.key.length > 40) return null;
  if (a.name !== undefined && typeof a.name !== 'string') return null;
  const match = a.match === undefined ? [] : a.match;
  if (!Array.isArray(match) || !match.every((m) => typeof m === 'string' && m.length <= 500)) return null;
  if (a.groups !== undefined && !Array.isArray(a.groups)) return null;
  if (a.suggestions !== undefined && typeof a.suggestions !== 'boolean') return null;
  // The prose override (item 302): "mono" (or false) is Always monospace; null or "follow"
  // removes it; anything else is left out, and the server keeps what it holds.
  const prose = isMonoProse(a.prose) ? 'mono' : a.prose === null || a.prose === 'follow' ? null : undefined;
  return {
    ...(prose !== undefined ? { prose } : {}),
    key: a.key,
    ...(a.name ? { name: a.name } : {}),
    match,
    ...(a.groups ? { groups: a.groups } : {}),
    ...(a.suggestions !== undefined ? { suggestions: a.suggestions } : {}),
  };
}

// A list of applications: at most 200, 500 patterns in all.
function applicationsArg(list) {
  if (!Array.isArray(list) || list.length > 200) return null;
  const out = list.map(applicationArg);
  if (out.some((a) => a === null) || out.reduce((n, a) => n + a.match.length, 0) > 500) return null;
  return out;
}

// pasteImage's argument: { id (a string of at most 64), type (an image type the upload
// takes), data (base64), draft? }, or null.
export function pasteImageArg(args) {
  if (!isObj(args)) return null;
  const { id, type, data } = args;
  if (typeof id !== 'string' || !id || id.length > 64) return null;
  if (!isPasteImageType(type)) return null;
  if (typeof data !== 'string' || !data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  return { id, type: type.toLowerCase(), data, draft: args.draft === true };
}

function imageBlob({ type, data }) {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

// appTrace's argument: { id (a string of at most 64, or a finite number), mine, server? }.
export function appTraceArg(args) {
  if (!isObj(args)) return null;
  const { id } = args;
  if (!((typeof id === 'string' && id.length > 0 && id.length <= 64) || (typeof id === 'number' && Number.isFinite(id)))) return null;
  const mine = applicationsArg(args.mine === undefined ? [] : args.mine);
  const server = args.server === undefined ? undefined : applicationsArg(args.server);
  if (!mine || server === null) return null;
  return server ? { id, mine, server } : { id, mine };
}

// setSequenceGroups' argument: { groups: [object], applications }, at most 200 groups.
export function sequenceGroupsArg(args) {
  if (!isObj(args)) return null;
  const groups = args.groups === undefined ? [] : args.groups;
  if (!Array.isArray(groups) || groups.length > 200 || !groups.every(isObj)) return null;
  const applications = applicationsArg(args.applications === undefined ? [] : args.applications);
  return applications ? { groups, applications } : null;
}

// Feature sequenceGroups: the state field from layout.sequenceGroups — { applications, groups? }
// (groups only once written), as the server keeps them.
export function sequenceGroupsLayer(raw) {
  if (!isObj(raw)) return null;
  const applications = applicationsArg(raw.applications === undefined ? [] : raw.applications);
  if (!applications) return null;
  if (raw.groups === undefined) return { applications };
  if (!Array.isArray(raw.groups) || raw.groups.length > 200 || !raw.groups.every(isObj)) return null;
  return { applications, groups: raw.groups };
}

const sequenceGroupsField = (manager) => {
  const l = sequenceGroupsLayer(manager?.focusedView?.layout?.sequenceGroups || manager?.focusedUnit?.layout?.sequenceGroups);
  return l === null ? {} : { sequenceGroups: l };
};

// Feature applicationsSettings (item 302): with the profile field applicationsSettings,
// state.applications is the one list of applications (applications.js appList: built-ins
// first, the person's own, the running one marked), setApplicationProse sets one's override
// and editApplications({ edits }) sends single changes (applications.js, EDIT_OPS).
export const APPLICATIONS_FEATURE = 'applicationsSettings';
export const APPLICATIONS_COMMANDS = Object.freeze(['setApplicationProse', 'editApplications']);
const applicationsField = (manager) => {
  const l = manager?.focusedUnit?.layout;
  if (!l) return {};
  const running = typeof l.activePaneApp?.key === 'string' ? { key: l.activePaneApp.key, label: l.activePaneApp.label || l.activePaneApp.key } : null;
  return { applications: appList(l.sequenceGroups, running) };
};

// setApplicationProse's argument: { key, prose: 'follow' | 'mono' }; null when malformed.
export function applicationProseArg(args) {
  if (!isObj(args) || typeof args.key !== 'string' || !/^[A-Za-z0-9._+@-]{1,40}$/.test(args.key)) return null;
  return PROSE_CHOICES.includes(args.prose) ? { key: args.key, prose: args.prose } : null;
}

// setAppRules' argument: [{ match, key, label }], at most 200, strings only. Null when
// malformed (the server checks the expressions themselves).
export function appRulesArg(args) {
  const scope = Array.isArray(args) ? 'server' : isObj(args) ? args.scope : null;
  const list = Array.isArray(args) ? args : isObj(args) ? args.rules : null;
  if ((scope !== 'server' && scope !== 'app') || !Array.isArray(list) || list.length > 200) return null;
  const rules = [];
  for (const r of list) {
    if (!isObj(r) || typeof r.match !== 'string' || typeof r.key !== 'string') return null;
    if (r.label !== undefined && typeof r.label !== 'string') return null;
    rules.push({ match: r.match, key: r.key, ...(r.label ? { label: r.label } : {}) });
  }
  return { scope, rules };
}

// Feature services: the services the launcher carries, whether one answers, and the item
// the focused terminal shows (an item ref).
//
// Service instances (item 292 step 2): the page's ids for service items are `svcinst:<id>`. A native
// host that has not declared support (profile `serviceInstances: true`, listed in hello.features as
// `serviceInstances`) only knows `service:<name>`: every ref sent to it is translated here, in this
// one place (hostItemRef), and a `service:<name>` it sends names that service's first instance
// (hostServiceName, the openService command).
export const SERVICE_INSTANCES_FEATURE = 'serviceInstances';

// The ref as the host should see it: an instance ref becomes `service:<service name>` unless the
// host takes instances; null when the instance is gone (no service to name). `instances` is the
// page's ServiceInstances (service-instances.js).
export function hostItemRef(ref, instancesOn, instances) {
  const p = parseRef(typeof ref === 'string' ? ref : '');
  if (!p || p.kind !== INSTANCE || instancesOn) return ref;
  let name = '';
  try { name = instances?.get?.(p.id)?.service || ''; } catch { name = ''; }
  return name ? `${SERVICE}:${name}` : null;
}

// A service name from what a host sent: `service:<name>` or a bare name; '' when it is neither.
export function hostServiceName(v) {
  if (typeof v !== 'string' || !v) return '';
  const p = parseRef(v);
  if (p && p.kind === SERVICE) return p.id;
  return v.includes(':') ? '' : v;
}

// The launcher's ports for a service (item 298): remotePort where it runs, localPort where it is
// reached here. Each only when the launcher said it.
const servicePorts = (s) => ({
  ...(Number.isInteger(s.remotePort) ? { remotePort: s.remotePort } : {}),
  ...(Number.isInteger(s.localPort) ? { localPort: s.localPort } : {}),
});

export function servicesState(manager, instancesOn = false) {
  const svc = manager?.services;
  const on = !!svc?.launcher;
  const list = on && Array.isArray(svc.model?.services) ? svc.model.services : [];
  let focused = null;
  try { focused = manager._itemOf?.(manager.focusedView)?.id ?? null; } catch { focused = null; }
  if (focused) focused = hostItemRef(toRef(focused) || focused, instancesOn, svc?.instances);
  // A service shown in the app's own region draws no cover, so the focused view is still the window:
  // a host that takes instances is told the shown instance instead.
  let shown = null;
  if (instancesOn && on) { try { shown = svc.hostShownInstance?.() || null; } catch { shown = null; } }
  if (shown) focused = `svcinst:${shown}`;
  return {
    services: list.map((s) => ({ name: String(s.name), url: String(s.url || ''), frameable: !!s.frameable, alive: !!s.alive, ...servicePorts(s) })),
    launcher: on,
    // Why the launcher's last list ask failed ('ok' when it did not): a host's log reads it.
    ...(svc?.model?.lastPoll ? { servicesPoll: String(svc.model.lastPoll) } : {}),
    focusedItem: focused || null,
    // Only for a host that declared serviceInstances: the instances it can open and close by id.
    ...(instancesOn ? { serviceInstances: serviceInstanceList(svc, on) } : {}),
  };
}

// The live service instances as the host sees them, in list order; empty while no launcher answers.
export function serviceInstanceList(svc, on = true) {
  let all = [];
  try { all = on ? svc?.instances?.all?.() || [] : []; } catch { all = []; }
  return all.filter((i) => !svc.model?.byName || svc.model.byName(i.service))
    .map((i, k) => ({ id: `${INSTANCE}:${i.id}`, service: String(i.service), name: String(i.name), order: k }));
}

// A bare instance id from what a host sent (`svcinst:<id>` or the bare id); '' otherwise.
export function hostInstanceId(v) {
  if (typeof v !== 'string' || !v) return '';
  const p = parseRef(v);
  if (p) return p.kind === INSTANCE ? p.id : '';
  return v.includes(':') ? '' : v;
}

export function readState(manager, panels = null, input = null) {
  const tb = manager?.toolbar || {};
  const link = tb.linkState;
  return {
    copyMode: !!tb.copyMode,
    bufferCount: Number.isFinite(tb.bufferCount) ? tb.bufferCount : 0,
    sidebarOpen: tb.collapsed === undefined ? !manager?.sidebar?.collapsed : !tb.collapsed,
    toolsOpen: !!tb.toolsOpen,
    previewCount: Number.isFinite(tb.previewCount) ? tb.previewCount : 0,
    previewHidden: !!tb.previewHidden,
    link: link === 'slow' || link === 'lost' ? link : 'live',
    // Feature reconnect: a terminal's socket is being opened or retried — the page is
    // working on it (orange, moving); `link` says `lost` for a closed one meanwhile, as
    // it always has. Red is `link: 'lost'` with this false: nothing is retrying.
    reconnecting: !!tb.linkRetrying,
    // What the panel region shows: null with no region, 'none' for an empty one,
    // else 'sidebar', 'preview' or 'expose'.
    panel: panels ? panels.panel : null,
    // The status (link) menu is open — by openStatus, the page's gear, or anything
    // else; closed by a second openStatus, the gear, or a tap outside it.
    statusOpen: !!tb.linkMenuOpen,
    // Version 2: where typing goes — 'field' (a text field of the page has focus),
    // 'terminal' (a terminal or reader view is focused), 'none' (no view yet).
    // Feature viewKeys: the key panel ('sidebar', 'lastUsed') the focus is in, null otherwise or in a
    // text field; the app decides the ring from it (item 295).
    ...(typeof manager?.keyPanelHeld === 'function' ? { keyPanel: manager.keyPanelHeld() } : {}),
    inputTarget: typeof input?.target === 'function' ? input.target(manager) : (manager?.focusedView ? 'terminal' : 'none'),
    // Exposé is open (overlayState) — full screen, or as the panel region's panel —
    // by any route: setExpose, the chord, the toolbar; closed by Escape, a pick, a tap.
    exposeOpen: !!manager?.expose?.open && manager.expose.mode !== 'queue',
    // The Work Queue is open (feature workQueue; setWorkQueue, the toolbar, Tools) —
    // full screen or as the panel region's panel; exposeOpen is false meanwhile.
    workQueueOpen: !!manager?.expose?.open && manager.expose.mode === 'queue',
    // The "Last used" tiles are open as an overlay (lastUsedOverlay; in a panel region
    // they are the panel, state.panel 'lastUsed', and this stays false).
    lastUsedOpen: !!manager?.lastUsedPanel?.overlayOpen,
    // Feature sidebarSections: which of the sidebar's sections is open — null while it
    // is closed, 'all' while it shows everything, else 'windows', 'marks' or 'clipboard'.
    // Feature paneCommand: the focused terminal's active pane's foreground command
    // (tmux's #{pane_current_command}); null with no tmux layout or an old server.
    ...paneCommandField(manager),
    // Feature paneApp: { key, label } of the app the server recognised (never an argv).
    ...paneAppField(manager),
    // Feature serverSequences: { sequences, groups }, this server's layer shared by every device.
    ...serverSequencesField(manager),
    // Feature sequenceGroups: { applications, groups? }, this server's applications and groups.
    ...sequenceGroupsField(manager),
    sidebarSection: sectionState(tb.collapsed === undefined ? !manager?.sidebar?.collapsed : !tb.collapsed, manager?.sidebar?.section),
  };
}

// The host's message handler, or null. Anything without a callable postMessage is
// treated as absent.
export function findHandler(win) {
  try {
    const h = win?.webkit?.messageHandlers?.tmuxToGoHost;
    return h && typeof h.postMessage === 'function' ? h : null;
  } catch {
    return null;
  }
}

// The bridge itself. `handler` receives the messages; `init` is the host's
// __tmuxToGoHostInit; `schedule` runs a callback on the next frame; `root` is the
// element whose style takes the --ttg-host-inset-* variables (document.documentElement);
// `panels` is the panel region (panel-host.js), which then sets those variables itself
// — widened to keep out of the region — and answers showPanel. `input` delivers
// keys and says where typing goes (host-input.js createInputHost); `flag` is the
// page's hostInput flag the profile sets.
export function createHostBridge({
  handler, init = null, schedule = (fn) => setTimeout(fn, 16), root = null, panels = null, input = null, flag = hostInput,
  settings = null, theme = null, views = null, compose = false, hostFind = false, hostExposeFilter = false, hostNotice = false, landing = false,
  vp = pageViewProfile, otherTerminal = false, prose = null,
}) {
  let manager = null;
  // The view (feature `view`): the last rev applied (null before the first), the view as
  // applied, the gate that turns the page's taps into intents once a view has been applied,
  // and the reconciler of live feeds.
  let viewRev = null;
  let lastView = null;
  const gate = createViewGate({ post: (m) => { try { handler.postMessage(m); } catch { /* a broken host must not break the page */ } } });
  const feeds = createFeedReconciler({
    ids: {
      pinnedTiles: () => manager?.pip?.windowIds?.() ?? [],
      exposeTiles: () => 'all',
      sidebarThumbs: () => 'all',
      recentsPreviews: () => [],
      hoverPreview: () => [],
    },
    bind: {
      pinnedTiles: (ids) => manager?.pip?.reconcileFeed?.(ids),
    },
    request: (ids, force) => manager?.captureCache?.request?.(ids, force),
  });
  // The registry's group ids, or null without a registry (no hostSettings field then).
  const settingsGroups = settings ? settings.groups.map((g) => g.id) : null;
  // What a host may take over (an entry's `hostHandles`: the host does it natively, the
  // page opens nothing — find through the app's own field, for one), or null.
  const handles = settings
    ? [...new Set(settings.ids().map((id) => settings.entry(id)?.hostHandles).filter((h) => typeof h === 'string' && h))]
    : null;
  const viewsOn = typeof views === 'function';
  const composeOn = compose === true;
  const findOn = hostFind === true;
  const exFilterOn = hostExposeFilter === true;
  const noticeOn = hostNotice === true;
  const landingOn = landing === true;
  const otherOn = otherTerminal === true;
  // Feature proseText: `prose` is { mode (prose-mode.js), state() → 'on' | 'off' }.
  const proseOn = isObj(prose) && typeof prose.mode?.setHost === 'function';
  const proseState = () => { try { return prose.state(manager) === 'on' ? 'on' : 'off'; } catch { return 'off'; } };
  const profileOpts = { views: viewsOn, compose: composeOn, hostFind: findOn, hostExposeFilter: exFilterOn, handles, twoViews: otherOn, prose: proseOn, hostNotice: noticeOn };
  let profile = normalizeProfile(isObj(init) ? init.profile : null, settingsGroups, profileOpts);
  // The state, with the views' counts when there is a views source (state.views).
  const stateNow = () => {
    const st = readState(manager, panels, input);
    if (manager?.services) Object.assign(st, servicesState(manager, profile.serviceInstances === true));
    if (profile.applicationsSettings === true) Object.assign(st, applicationsField(manager));
    if (viewsOn) {
      let v = null;
      try { v = views(manager); } catch { v = null; }
      st.views = isObj(v) ? copy(v) : null;
    }
    // The docked pinned bar's saved Float/Mount ('float' | 'mount'), with the other terminal (the
    // phone page): the app takes it once as the first pinned-bar choice it keeps across
    // connections; the view decides afterwards.
    if (otherOn) {
      let f = null;
      try { f = manager?.pip?.savedFloat; } catch { f = null; }
      st.pinsSaved = typeof f === 'boolean' ? (f ? 'float' : 'mount') : null;
    }
    // Feature hostFind: the find in scrollback as the host draws it.
    if (findOn) {
      let f = null;
      try { f = typeof manager?.hostFindState === 'function' ? manager.hostFindState() : null; } catch { f = null; }
      st.find = isObj(f) ? copy(f) : null;
    }
    // Feature findKeepsSize: the size kept, the pan, whether the current match is shown, and
    // the focused terminal's cols x rows with a count of its resizes (tmuxtogo-ios item 245).
    if (findOn && panels) {
      const t = manager?.focusedUnit?.terminal;
      st.findKeep = { ...findKeep.state(), cols: t?.cols ?? 0, rows: t?.rows ?? 0, resizes: termResizes };
    }
    // Feature otherTerminal: the other terminal (other-terminal.js).
    if (otherOn) {
      let o = null;
      try { o = typeof manager?.otherTerminalState === 'function' ? manager.otherTerminalState() : null; } catch { o = null; }
      st.otherTerminal = isObj(o) ? copy(o) : null;
      let mw = null;
      try { mw = typeof manager?.mainWindowState === 'function' ? manager.mainWindowState() : null; } catch { mw = null; }
      st.mainWindow = isObj(mw) ? copy(mw) : null;
    }
    // Feature hostExposeFilter: Exposé's filter as the host types it.
    if (exFilterOn) {
      let f = null;
      try { f = typeof manager?.expose?.hostFilterState === 'function' ? manager.expose.hostFilterState() : null; } catch { f = null; }
      st.exposeFilter = isObj(f) ? copy(f) : null;
    }
    // Feature proseText: the focused terminal's prose layer is drawing.
    if (proseOn) st.prose = proseState();
    // Feature landing: see landing-state.js.
    if (landingOn) {
      st.landing = !!manager?.toolbar?.landing;
      st.shownWindow = manager?.toolbar?.shownWindow || null;
    }
    // Feature pinnedBarFrame: the mounted pinned bar's box in viewport px, or null.
    let pf = null;
    try { pf = typeof manager?.pip?.dockedBarFrame === 'function' ? manager.pip.dockedBarFrame() : null; } catch { pf = null; }
    st.pinnedBarFrame = isObj(pf) ? copy(pf) : null;
    // Feature sidebarFrame: the open sidebar's box in viewport px and whether it floats, or null.
    let sf = null;
    try { sf = typeof manager?.sidebar?.hostFrame === 'function' ? manager.sidebar.hostFrame() : null; } catch { sf = null; }
    st.sidebarFrame = isObj(sf) ? copy(sf) : null;
    if (viewRev !== null) st.viewRev = viewRev;
    return st;
  };
  // The init profile's hostInput holds from the start: the terminals are built (and
  // would take the keyboard as they open) before the page attaches the bridge.
  flag?.set(profile.hostInput);
  if (proseOn) prose.mode.setHost(profile.proseText === true);
  setHostAppearance(profile.appearance);
  setScrollHosted(true);
  let appliedAppearance = profile.appearance;   // the page's boot already used it
  let lastSent = null;     // JSON of the last state the host was told
  let pending = false;     // a state message is scheduled for the next frame
  let announced = false;
  // The host's flip or revert being applied (lastUsedStep { back: 1 | revert, seq }): its seq while
  // the manager runs it, else null. A service the step's hop shows or leaves is posted with
  // hop: seq (openService / closeService), so the host tells the view passing through it from a
  // pick: the sequence stays open, and a picker it reverted under stays up.
  let hop = null;
  let lastSettings = null; // JSON of the last settings snapshot the host was told
  let lastTheme = null;    // JSON of the last theme the host was told
  // The applied theme as the host sees it (themeEcho), or null without a source.
  const readTheme = () => {
    if (typeof theme !== 'function') return null;
    try { return theme(); } catch { return null; }
  };

  const layoutEcho = () => (panels ? copy(panels.echo) : null);
  // The viewport of the last layout the host was told (hello, a profile echo).
  let echoedViewport = null;
  const vpKey = (l) => (l?.viewport ? `${l.viewport.width}x${l.viewport.height}` : null);

  const post = (msg) => {
    try { handler.postMessage(msg); } catch { /* a broken host must not break the page */ }
  };

  // Feature appTrace: the ids of trace requests sent and not yet answered (ids only: no
  // trace is ever kept). An answer is posted once, for an id asked; anything else is dropped.
  const tracePending = new Set();
  const traceKey = (id) => `${typeof id}:${id}`;
  const traceReply = (r) => {
    if (!isObj(r)) return;
    const k = traceKey(r.id);
    if (!tracePending.delete(k)) return;
    if (isObj(r.trace)) post({ type: 'appTrace', id: r.id, trace: r.trace });
    else post({ type: 'appTrace', id: r.id, error: typeof r.error === 'string' && r.error ? r.error : 'no trace' });
  };

  // Feature pasteImage: the picture goes to the manager; its answer is posted once.
  const pasteImage = (a) => {
    const reply = (r) => post(r?.ok === true
      ? { type: 'pasteImageResult', id: a.id, ok: true, text: String(r.text ?? '') }
      : { type: 'pasteImageResult', id: a.id, ok: false, error: String(r?.error || 'the picture could not be pasted') });
    Promise.resolve()
      .then(() => manager.hostPasteImage(imageBlob(a), { draft: a.draft }))
      .then(reply, (e) => reply({ ok: false, error: e?.message || String(e) }));
  };

  // The full-screen panels (full-panels.js) are on as last applied.
  let fullOn = false;
  // The full-screen panels end (the field going, a panel region coming): close what is
  // open first, so a region coming saves the sidebar as closed and nothing pops up
  // again when the narrow layout comes back.
  const endFull = () => {
    const sb = manager?.sidebar;
    if (sb && !sb.collapsed && sb.full) sb.dismissDiscard?.({ revert: false });
    manager?.pip?.setFullOpen?.(false);
  };
  const applyFull = () => {
    const on = profile.panelFull === true;
    if (manager?.pip) manager.pip.full = on;
    try {
      if (on) root?.setAttribute?.('data-ttg-panel-full', '');
      else root?.removeAttribute?.('data-ttg-panel-full');
      // The box the full-screen panels fill (full-panels.js fullBox): the profile's own
      // insets and blocked rectangles, which the terminal-area variables do not carry.
      if (on) {
        for (const s of SIDES) root?.style?.setProperty?.(`--ttg-full-inset-${s}`, `${profile.insets[s]}px`);
        root?.setAttribute?.('data-ttg-full-blocked', JSON.stringify(profile.blocked || []));
        root?.setAttribute?.('data-ttg-full-clear', JSON.stringify(profile.panelClear || []));
      } else if (fullOn) {
        for (const s of SIDES) root?.style?.removeProperty?.(`--ttg-full-inset-${s}`);
        root?.removeAttribute?.('data-ttg-full-blocked');
        root?.removeAttribute?.('data-ttg-full-clear');
      }
    } catch { /* no DOM */ }
    fullOn = on;
  };
  // A host key or text while a full-screen panel is open: the panel's, not the covered
  // terminal's. True/false when it took it (the command's answer), null when it is not
  // for a full-screen panel.
  const fullOpenNow = () => ({
    sidebarOpen: !!(manager?.sidebar?.full && !manager.sidebar.collapsed),
    pinnedOpen: !!manager?.pip?.fullOpen,
  });
  // The host's key is the person's: run as a tap, not as the bridge's own change, so under a
  // view Escape posts a closePanel intent and the app (the one writer) closes the panel.
  const fullKey = (init) => {
    const where = fullKeyTarget(fullOpenNow(), init);
    if (where === 'sidebar') return gate.asTap(() => manager.sidebar.hostKey?.(init) === true);
    if (where === 'pinned') {
      if (pinnedKeyAction(init) === 'close') gate.asTap(() => manager.pip.setFullOpen(false));
      return true;
    }
    return null;
  };

  const applyProfile = () => {
    // A profile change (a fold, a rotation) rebuilds the layout under the finger:
    // whatever touch was under way on a terminal ends here, not on a touchend that
    // may never come (terminal-unit.js cancelTouchGesture).
    if (typeof manager?._allViews === 'function') {
      for (const v of manager._allViews()) { try { v?.cancelTouchGesture?.(); } catch { /* a view mid-teardown */ } }
    }
    if (manager && fullPanelsEnd(fullOn, profile)) endFull();
    applyFull();
    if (panels) panels.apply(profile);
    else if (root?.style?.setProperty) {
      for (const s of SIDES) root.style.setProperty(`--ttg-host-inset-${s}`, `${profile.insets[s]}px`);
    }
    // The occluded side strip, for the recents track that runs on under it (toolbar.js).
    // Set only while there is one, and taken away with it: no strip leaves the root as it was.
    if (root?.style?.setProperty) {
      for (const s of ['left', 'right']) {
        if (profile.barStrip) root.style.setProperty(`--ttg-host-strip-${s}`, `${profile.barStrip.side === s ? profile.barStrip.width : 0}px`);
        else if (root.style.getPropertyValue?.(`--ttg-host-strip-${s}`)) root.style.removeProperty?.(`--ttg-host-strip-${s}`);
      }
    }
    // Set before the components get the profile, so their re-render reads it (key-hints.js).
    try { root?.toggleAttribute?.('data-ttg-hwkbd', profile.hardwareKeyboard === true); } catch { /* no DOM */ }
    if (manager?.toolbar) manager.toolbar.hostProfile = profile;
    // Exposé over the whole screen keeps clear of the blocked rectangles (_placeClear).
    if (manager?.expose) manager.expose.hostProfile = profile;
    if (exFilterOn && manager?.expose) manager.expose.hostFilter = profile.hostExposeFilter === true;
    flag?.set(profile.hostInput);
    // Two-finger swipes: the feed is the page's, the horizontal ones go to the host.
    if (manager) {
      manager.swipeEnabled = profile.twoFingerSwipe === true;
      manager.swipeRegion = profile.panelRegion;
      if (manager.swipeEnabled) manager.wireSwipePanel?.();
      manager.cursorTapEnabled = profile.cursorTap === true;
    }
    // Feature proseText: the app's Prose text preview turns Smart on (and off) by itself.
    if (proseOn) prose.mode.setHost(profile.proseText === true);
    // The host's light/dark picks the theme group: re-apply the look when that moves the theme.
    setHostAppearance(profile.appearance);
    setScrollHosted(true);
    if (profile.appearance !== appliedAppearance) {
      appliedAppearance = profile.appearance;
      try { if (typeof manager?._applyLook === 'function') manager._applyLook(); } catch { /* a look that cannot apply yet */ }
    }
    if (manager?.sidebar) manager.sidebar.hostProfile = profile;
    if (manager?.pip) manager.pip.hostProfile = profile;
    // The components that draw a group's settings stop drawing the groups the host
    // has taken over (entries with inView excepted).
    if (settingsGroups && manager?.expose) manager.expose.hostSettings = profile.hostSettings;
    if (settingsGroups && manager?.sidebar) manager.sidebar.hostSettings = profile.hostSettings;
    if (settingsGroups && manager?.pip) manager.pip.hostSettings = profile.hostSettings;
    if (settingsGroups && manager?.toolbar) manager.toolbar.hostSettings = profile.hostSettings;
    // Feature otherTerminal: two views at most while the profile says so, and whether a
    // panel region is there for the `panel` arrangement.
    if (otherOn && manager) {
      try {
        manager.setViewsCap?.(profile.views === 'two');
        manager.setOtherRegion?.(panels ? panels.panel !== null : false);
        manager.setHostKeyboard?.(profile.insets.bottom);
      } catch { /* the page must not break on a layout it cannot apply yet */ }
      scheduleState();
    }
    // An open full-screen panel is placed again for the new profile (full-panels.js).
    try { globalThis.dispatchEvent?.(new CustomEvent('tmuxtogo-full-layout')); } catch { /* no DOM */ }
    syncFocus();
  };

  // The registry's snapshot, posted when it differs from the last one sent.
  const flushSettings = () => {
    if (!settings || !announced) return;
    const snap = settings.snapshot();
    const json = JSON.stringify(snap);
    if (json === lastSettings) return;
    lastSettings = json;
    post({ type: 'settings', settings: snap });
  };

  // The theme, posted when it differs from the last one sent (hello carries the first).
  const flushTheme = () => {
    if (!announced) return;
    const t = readTheme();
    if (!t) return;
    const json = JSON.stringify(t);
    if (json === lastTheme) return;
    lastTheme = json;
    post({ type: 'theme', theme: t });
  };

  // The focused terminal's cursor follows where typing goes (host-input.js sync).
  const syncFocus = () => {
    if (!manager || typeof input?.sync !== 'function') return;
    try { input.sync(manager); } catch { /* the cursor must not break the bridge */ }
  };

  const flush = () => {
    pending = false;
    syncFocus();
    if (!announced || !manager) return;
    flushSettings();
    flushTheme();
    const state = stateNow();
    const json = JSON.stringify(state);
    if (json === lastSent) return;
    lastSent = json;
    post({ type: 'state', state });
  };

  // ---- the connection ladder (feature `ladder`; ladder-bridge.js) ----------------------------
  const ladder = createLadderBridge({
    post: (m) => post(m),
    units: () => (Array.isArray(manager?.units) ? manager.units : []),
    bridgeVersion: BRIDGE_VERSION,
    driven: isDriven,
    // The sockets are back: the live feeds are re-asserted in the view's own reconcile, when
    // the page has one (item 102's `reconcileLiveFeeds`); none, nothing to do.
    afterReconnect: () => { if (typeof bridge.reconcileLiveFeeds === 'function') bridge.reconcileLiveFeeds(); },
  });

  const scheduleState = () => {
    if (pending) return;
    pending = true;
    schedule(flush);
  };

  // Feature otherTerminal: the other terminal drawn in the panel region gives way to a panel
  // shown there by any route (the host's showPanel, the page's own chord): it goes off.
  const otherYields = () => {
    if (!otherOn || !manager || !panels || typeof manager.otherTerminalState !== 'function') return;
    let o = null;
    try { o = manager.otherTerminalState(); } catch { return; }
    const panel = panels.panel;
    if (o?.on && o.arrange === 'panel' && panel !== null && panel !== 'none') manager.otherTerminal({ on: false });
  };

  const announce = () => {
    if (announced) return;
    announced = true;
    const state = stateNow();
    lastSent = JSON.stringify(state);
    // `features` (added with the panel region, still bridge 1): what this page can do
    // beyond the commands, so a host knows before it relies on it. panelRegion and
    // blocked need the panel host (always there on the real page).
    const hello = {
      type: 'hello', bridge: BRIDGE_VERSION,
      commands: [...COMMANDS, ...(typeof manager?.setApplicationProse === 'function' ? APPLICATIONS_COMMANDS : []), ...(settings ? SETTINGS_COMMANDS : []), ...(composeOn ? COMPOSE_COMMANDS : []), ...(viewsOn ? VIEW_COMMANDS : []),
        ...(findOn ? HOST_FIND_COMMANDS : []), ...(exFilterOn ? HOST_EXPOSE_FILTER_COMMANDS : []),
        ...(otherOn ? OTHER_TERMINAL_COMMANDS : []), ...(manager?.services ? SERVICES_COMMANDS : []),
        ...(typeof manager?.hostPasteImage === 'function' ? PASTE_IMAGE_COMMANDS : []),
        ...(typeof manager?.adoptCopy === 'function' ? ADOPT_COPY_COMMANDS : []),
        ...(typeof manager?.setNetworkPath === 'function' ? NETWORK_PATH_COMMANDS : [])],
    };
    hello.features = FEATURES.filter((f) => panels || !PANEL_FEATURES.includes(f));
    if (settings) hello.features.push(SETTINGS_FEATURE, OPEN_SETTINGS_FEATURE, HOST_HANDLES_FEATURE);
    const t = readTheme();
    if (t) {
      hello.features.push(THEME_FEATURE);
      hello.theme = t;
      lastTheme = JSON.stringify(t);
    }
    if (composeOn) hello.features.push(COMPOSE_FEATURE);
    if (typeof manager?.hostPasteImage === 'function') hello.features.push(PASTE_IMAGE_FEATURE);
    if (typeof manager?.adoptCopy === 'function') hello.features.push(ADOPT_COPY_FEATURE);
    if (typeof manager?.setNetworkPath === 'function') hello.features.push(NETWORK_PATH_FEATURE);
    if (manager?.services) hello.features.push(SERVICES_FEATURE, SERVICE_INSTANCES_FEATURE);
    if (typeof manager?.setApplicationProse === 'function') hello.features.push(APPLICATIONS_FEATURE);
    if (findOn) hello.features.push(HOST_FIND_FEATURE);
    // Find keeps the terminal's size (find-keep.js): the host's find, and a panel host to keep it.
    if (findOn && panels) hello.features.push(FIND_KEEP_FEATURE);
    if (exFilterOn) hello.features.push(HOST_EXPOSE_FILTER_FEATURE);
    if (noticeOn) hello.features.push(HOST_NOTICE_FEATURE);
    if (landingOn) hello.features.push(LANDING_FEATURE);
    if (otherOn) hello.features.push(OTHER_TERMINAL_FEATURE, VIEW_OTHER_TERMINAL_FEATURE, VIEW_FOCUS_FEATURE);
    if (proseOn) hello.features.push(PROSE_TEXT_FEATURE);
    // Only a driven page says so (the app set `driven` in its init); the ladder's asks are there either way.
    if (isDriven()) { hello.features.push(LADDER_FEATURE); hello.driven = true; }
    if (viewsOn) {
      hello.features.push(VIEWS_FEATURE, VIEW_RETURN_FEATURE, VIEW_AWAY_FEATURE, VIEW_SWAP_FEATURE);
      hello.view = typeof manager?.viewId === 'string' ? manager.viewId : null;
    }
    // Which view profile this page is on (feature viewProfile); a host can show it.
    hello.viewProfile = { platform: vp.platform, name: vp.name, key: vp.key };
    hello.state = state;
    // The profile as applied (profileEcho), and the geometry the page made of it.
    hello.profile = copy(profile);
    hello.layout = layoutEcho();
    echoedViewport = vpKey(hello.layout);
    post(hello);
    // The settings follow hello at once, then on every change (flush).
    flushSettings();
  };

  // ---- the view (feature `view`) ----------------------------------------------------------

  // Reconcile the live feeds to the declared set of the view as applied (none declared: leave
  // them alone, an older app sends no `feeds`).
  const reconcileFeeds = () => {
    if (!lastView || !lastView.feeds) return;
    feeds.reconcile(new Set(lastView.feeds));
  };
  // After the pinned bar has drawn (a remote push changes the set, then the bar re-renders).
  const reconcileFeedsSoon = () => {
    if (!lastView || !lastView.feeds || !manager) return;
    const done = () => { try { reconcileFeeds(); } catch { /* a bar mid-teardown */ } };
    const u = manager.pip?.updateComplete;
    if (u && typeof u.then === 'function') u.then(done, done);
    else done();
  };

  // Replace the profile and echo it (never before hello, which carries the profile itself). `rev`:
  // the view that carried it (one layout message), in the echo; null for setProfile.
  const setProfileNow = (p, rev) => {
    if (!isObj(p)) return false;
    profile = normalizeProfile(p, settingsGroups, profileOpts);
    applyProfile();
    if (announced) {
      const echo = { type: 'profile', profile: copy(profile), layout: layoutEcho() };
      if (Number.isInteger(rev)) echo.rev = rev;
      echoedViewport = vpKey(echo.layout);
      post(echo);
    }
    return true;
  };

  // The page laid out again for a resize (the window, or the visual viewport catching up): the
  // host is told the new viewport with the profile it already applied. Not a new
  // acknowledgement: `rev` is the view already applied (if any), `reason` is 'viewport'. Without
  // it a host that resent an unchanged profile for the new size got nothing (an unchanged
  // profile is not applied again), and its idea of the page's layout stayed at the old size.
  const echoViewport = () => {
    if (!announced) return;
    const layout = layoutEcho();
    const key = vpKey(layout);
    if (!key || key === echoedViewport) return;
    echoedViewport = key;
    const echo = { type: 'profile', profile: copy(profile), layout, reason: 'viewport' };
    if (Number.isInteger(viewRev)) echo.rev = viewRev;
    post(echo);
  };
  if (panels && typeof panels === 'object') panels.onResized = echoViewport;

  const regionNow = () => !!panels && panels.panel !== null;
  const pinnedFullOpen = () => !!(manager?.pip?.full && manager.pip.placement === 'normal' && manager.pip.fullOpen);

  // Put up exactly `v`, each panel's inside left to the panel. Idempotent: only a difference
  // from what the page shows now runs a command, and every command is an explicit on/off form.
  const applyView = (raw) => {
    if (!manager) return false;
    const v = normalizeView(raw);
    if (!v) return false;
    // A view older than the one applied is dropped (the same rev again is fine: a resend).
    if (viewRev !== null && v.rev < viewRev) return false;
    gate.setWriter(true, v.rev);
    panels?.setViewWriter?.(true);
    manager.pip?.setViewWriter?.(true);
    wrapLastUsed(gate, manager);
    // One synchronous step (feature viewWithProfile): the profile, then the panels, the pinned
    // bar and the feeds, all before the browser lays out or paints again, so no frame shows the
    // one without the other.
    gate.run(() => {
      // 1. The geometry the view asks for (the profile, the recents place, docked or floating).
      const want = profileFor(v, profile);
      if (want) {
        const next = normalizeProfile(want, settingsGroups, profileOpts);
        if (JSON.stringify(next) !== JSON.stringify(profile)) setProfileNow(want, v.profile ? v.rev : null);
      }
      // 2. The one panel it shows.
      const target = panelTarget(v);
      if (target) {
        const region = regionNow();
        const cur = currentPanel({ state: readState(manager, panels, input), region, panel: panels ? panels.panel : null, pinnedFullOpen: pinnedFullOpen() });
        for (const [name, args] of planPanel(cur, target, { region })) bridge.runCommand(name, args);
      }
      // 3. The pinned bar (docked or floating, outside a region and outside the full grid).
      if (v.pinnedBar && v.pinnedBar.shown !== null && !regionNow() && !pinnedFullOpen() && !manager.pip?.full) {
        const hidden = !!manager.toolbar?.previewHidden;
        if (hidden === v.pinnedBar.shown) bridge.runCommand('setPreviewShown', v.pinnedBar.shown);
      }
      // 4. The other terminal, as the app's description has it (feature viewOtherTerminal).
      if (otherOn && v.otherTerminal && profile.views === 'two' && typeof manager.otherTerminalState === 'function') {
        let cur = null;
        try { cur = manager.otherTerminalState(); } catch { cur = null; }
        const args = planOther(cur, v.otherTerminal);
        if (args) bridge.runCommand('otherTerminal', args);
      }
      // 5. Which terminal has the focus while both show (feature viewFocus).
      if (otherOn && v.focus && typeof manager.focusTerminal === 'function') {
        let now = null;
        try { now = manager.focusedTerminal?.() ?? null; } catch { now = null; }
        const want = planFocus(v.focus, now);
        if (want) manager.focusTerminal(want);
      }
      // 6. The order the arrows and the two-finger swipe step in (feature swipeOrder, item 191).
      if (v.swipeOrder && typeof manager.setSwipeOrder === 'function') manager.setSwipeOrder(v.swipeOrder);
      // 6b. The page's tray of tools (feature viewToolsTray): only a view that carries it; an older
      // app's view leaves the tray to the toggleTools command (and the page's own toggle).
      gate.setTray(typeof v.toolsTray === 'boolean');
      if (typeof v.toolsTray === 'boolean' && !profile.toolbarHidden && !manager.toolbar?.formsAlone
          && planTray(v.toolsTray, typeof manager.toolbar?.toolsOpen === 'boolean' ? !!manager.toolbar.toolsOpen : null)) {
        bridge.runCommand('toggleTools');
      }
      // 6c. Where the keys go, for the ring (feature viewKeys, item 295): the view's say, drawn by focus-ring.js.
      if (typeof manager.setHostKeys === 'function') manager.setHostKeys(v.keys ?? null);
      viewRev = v.rev;
      lastView = v;
      // 7. The live feeds.
      reconcileFeeds();
    });
    // 8. The first view of this document ends the size hold (size-hold.js): the terminals tell
    // tmux the size of the layout just put up, never the one guessed before it.
    sizeHold.viewApplied();
    scheduleState();
    return true;
  };

  const bridge = {
    version: BRIDGE_VERSION,

    get profile() { return profile; },

    // The applied theme may have changed (term-theme.js applied a look): checked on
    // the next frame, posted when it differs.
    themeChanged() { scheduleState(); },

    // An overlay opened or closed with no toolbar change (Exposé, by any route,
    // including the user closing it in the page): the state is checked on the next frame.
    overlayChanged() { scheduleState(); },

    // Another tab of this browser stored a new theme (the storage event): apply it
    // here as the page's own menu would, which then pushes it.
    themeStoredElsewhere() {
      if (typeof manager?._applyLook === 'function') {
        try { manager._applyLook(); } catch { /* a look that fails must not break the bridge */ }
      }
      scheduleState();
    },

    // The connection ladder's asks (feature `ladder`): each answers with a message tagged by runId.
    hello(runId) { return ladder.hello(runId); },
    check(runId, deadlineMs) { return ladder.check(runId, deadlineMs); },
    reconnect(runId, deadlineMs) { return ladder.reconnect(runId, deadlineMs); },
    socketClosed(unit) { ladder.socketClosed(unit); },

    // After the ladder's sockets rung reconnects (afterReconnect above): re-assert the live feeds
    // the view asked for (item 102's reconciler; item 98 plan 3.5 / 4.7).
    reconcileLiveFeeds() { reconcileFeeds(); },

    // The profile as applied: sanitised, every field present (a copy).
    getProfile() { return copy(profile); },

    // The geometry the page computed from the profile and the viewport (a copy), or
    // null without a panel host.
    getLayout() { return layoutEcho(); },

    // The page is up: start applying the profile, watching the toolbar and announcing.
    // `hello` goes after the toolbar's first render, so it carries the state the page
    // actually drew and the profile is already applied when the host hears from us.
    attach(m) {
      manager = m;
      // Feature services: the page's service picks go to the app (service-frames.js host).
      if (m?.services && !m.services.host) {
        m.services.host = {
          open: (sv, instanceId, { renewed = false } = {}) => {
            if (!announced) return false;
            // A private service's open address signs the app's view in (item 106 security). A host
            // that takes instances is also told which instance is shown. `renewed`: not a pick, the
            // shown instance's sign-in address changed (a new launcher: ticket or port;
            // ServiceFrames._renewHostAddress).
            post({
              type: 'openService', name: sv.name, url: sv.open || sv.url, frameable: !!sv.frameable,
              ...(profile.serviceInstances === true && instanceId ? { instance: `svcinst:${instanceId}` } : {}),
              ...(renewed ? { renewed: true } : {}),
              ...(hop !== null && !renewed ? { hop } : {}),
            });
            return true;
          },
          close: () => { if (!announced) return false; post({ type: 'closeService', ...(hop !== null ? { hop } : {}) }); return true; },
        };
        m.services.model?.subscribe?.(() => scheduleState());
        m.services.instances?.subscribe?.(() => scheduleState());
      }
      panels?.attach(m, () => { otherYields(); scheduleState(); });
      // The view's gate and feeds (feature `view`): inert until the first view is applied.
      installGate(gate, m, panels);
      if (typeof m?.ensureLastUsedPanel === 'function' && !m.ensureLastUsedPanel.__viewGate) {
        const ensure = m.ensureLastUsedPanel;
        m.ensureLastUsedPanel = function ensureGated(...a) {
          const el = ensure.apply(this, a);
          wrapLastUsed(gate, m);
          return el;
        };
        m.ensureLastUsedPanel.__viewGate = true;
      }
      // Feature pinnedBarFrame: the mounted bar's box moved, came or went (pip-overlay.js onFrame),
      // or the viewport resized under it: the state is checked on the next frame.
      if (m?.pip) m.pip.onFrame = () => scheduleState();
      // Feature sidebarFrame: the open sidebar's box came, went, moved, or floats or mounts.
      if (m?.sidebar) m.sidebar.onFrame = () => scheduleState();
      globalThis.addEventListener?.('resize', scheduleState);
      // The pinned set changed (a tap, a remote `pip` push): the live feeds are reconciled again
      // once the bar has drawn, so no tile stays bound to a replaced terminal.
      if (m?.pip && !m.pip.onChange?.__viewFeeds) {
        const prev = m.pip.onChange;
        const chained = function onPipChange(...a) {
          const r = typeof prev === 'function' ? prev.apply(this, a) : undefined;
          reconcileFeedsSoon();
          return r;
        };
        chained.__viewFeeds = true;
        m.pip.onChange = chained;
      }
      // The registry reads the manager (current, applies) and the panel region's
      // panel; any change it hears of is checked on the next frame.
      if (settings) {
        settings.attach({
          manager: m, panel: () => (panels ? panels.panel : null),
          // An action the host takes over (its `hostHandles` named in the profile's
          // hostHandles): the page posts { type: 'hostTool', id, handle, value? } and
          // opens nothing of its own (settings-registry.js run).
          hostTakes: (name) => profile[name] === true || !!profile.hostHandles?.includes(name),
          toHost: (id, handle, value) => {
            if (!announced) return false;
            const msg = { type: 'hostTool', id, handle };
            if (value !== undefined) msg.value = value;
            post(msg);
            return true;
          },
        });
        settings.subscribe(scheduleState);
      }
      // Focus moving in or out of a text field changes inputTarget.
      input?.watch?.(scheduleState);
      applyProfile();
      const tb = m?.toolbar;
      if (tb) {
        tb.onHostUpdate = (changed) => {
          // Any re-render (a view gained focus, a window switched): re-aim the cursor.
          syncFocus();
          // A settings value can change with any re-render (a tmux option's reply).
          if (!changed || settings || STATE_SOURCES.some((k) => changed.has(k))) scheduleState();
        };
      }
      const first = tb?.updateComplete;
      if (first && typeof first.then === 'function') first.then(announce, announce);
      else announce();
    },

    // Replace the profile. Missing fields go back to their defaults; unknown ones are
    // ignored. Never reloads the page. Returns false (and changes nothing) for a
    // non-object.
    setProfile(p) { return setProfileNow(p, null); },

    // Run a named command. Synchronous: true when the page knows the command and acted
    // on it, false for an unknown name, a bad argument, or before the page is up.
    // Legacy commands run as the bridge's own changes: they are never turned into intents.
    command(name, args) {
      return gate.run(() => bridge.runCommand(name, args));
    },

    // The app's view (feature `view`): see applyView. True when it was applied (also when it
    // changed nothing), false for a stale or malformed one, or before the page is up.
    view(v) { return applyView(v); },

    // Run a named command, without the gate.
    runCommand(name, args) {
      if (!manager) return false;
      const tb = manager.toolbar;
      switch (name) {
        case 'toggleSidebar': {
          const sb = manager.sidebar;
          if (!sb?.toggleCollapsed) return false;
          // Feature sidebarSections: { section } opens that section alone, switches to it
          // if another is open, closes it if it is the one open. A bad section answers
          // false. Without an argument, as before (opening shows everything).
          if (args !== undefined && args !== null) {
            const section = isObj(args) ? args.section : undefined;
            if (!SECTIONS.includes(section)) return false;
            const panel = panels ? panels.panel : null;
            if (panel !== null) {
              // In a panel region: the region shows it, or nothing.
              return panels.show(panel === section ? 'none' : section);
            }
            // A peek (the panel shown for a moment after a copy or a mark) is not open:
            // the toggle makes it a real opening (toggleCollapsed promotes a peek).
            const act = toggleAction(!sb.collapsed && !sb._peeking, sb.section, section);
            if (act === 'close') { sb.toggleCollapsed(); return true; }
            sb.setSection?.(section);
            if (act === 'open') sb.toggleCollapsed();
            scheduleState();
            return true;
          }
          if (sb.collapsed) sb.setSection?.(null);
          sb.toggleCollapsed();
          return true;
        }
        // Feature sidebarSections: the sidebar open on a section (none: everything) or
        // closed, explicitly; true when it now is as asked. In a panel region it is the
        // region's panel (showPanel with the section, or 'none').
        case 'setSidebar': {
          const sb = manager.sidebar;
          if (!isObj(args) || typeof args.open !== 'boolean' || !sb?.toggleCollapsed) return false;
          if (args.section !== undefined && args.section !== null && !SECTIONS.includes(args.section)) return false;
          const section = normalizeSection(args.section);
          const panel = panels ? panels.panel : null;
          if (panel !== null) {
            if (args.open) return panels.show(section || 'sidebar');
            return ['sidebar', ...SECTIONS].includes(panel) ? panels.show('none') : true;
          }
          // Closing a peek shuts it (toggleCollapsed would promote it to a real opening).
          if (!args.open) {
            if (sb._peeking) sb.collapsed = true;
            else if (!sb.collapsed) sb.toggleCollapsed();
            return true;
          }
          sb.setSection?.(section);
          // Opening on a peek makes it a real opening.
          if (sb.collapsed || sb._peeking) sb.toggleCollapsed();
          scheduleState();
          return true;
        }
        case 'toggleCopyMode':
          if (typeof manager.toggleCopyMode !== 'function') return false;
          manager.toggleCopyMode();
          return true;
        case 'toggleTools':
          // The tray hangs under the toolbar row: nothing to put out while it is hidden.
          // Nor where the host lists the tools (`tools` in hostSettings): the tray never
          // opens there, each tool's form is shown alone (toolbar.js formsAlone).
          if (!tb?._toggleTools || profile.toolbarHidden || tb.formsAlone) return false;
          tb._toggleTools();
          return true;
        case 'openStatus':
          // The status (link) menu, as the hidden gear would open it. A second call
          // closes it again: the host has only the one button (state.statusOpen
          // says which it is now).
          // Where the host lists the tools the menu is shown alone, row or no row.
          if (!tb?._toggleLinkMenu || (profile.toolbarHidden && !tb.formsAlone)) return false;
          tb._toggleLinkMenu();
          return true;
        case 'showPanel': {
          const panel = typeof args === 'string' ? args : isObj(args) ? args.name : undefined;
          if (!PANELS.includes(panel)) return false;
          // True when the region now shows it; false with no region in the profile.
          return panels ? panels.show(panel) : false;
        }
        // overlayState: Exposé on or off, explicitly (the second argument a boolean).
        // In a panel region it opens there, as by any other route. True when it is
        // now as asked (also when it already was).
        case 'setExpose': {
          const ex = manager.expose;
          if (typeof args !== 'boolean' || typeof ex?.openOverlay !== 'function') return false;
          // Asking for Exposé while the Work Queue is open switches to it; off closes
          // only Exposé itself (the Work Queue has its own command).
          if (args && (!ex.open || ex.mode === 'queue')) ex.openOverlay('windows');
          else if (!args && ex.open && ex.mode !== 'queue') ex.closeOverlay();
          return true;
        }
        // workQueue: the Work Queue on or off, explicitly (the second argument a
        // boolean). Opens as an Exposé mode, in the panel region when there is one.
        case 'setWorkQueue': {
          const ex = manager.expose;
          if (typeof args !== 'boolean' || typeof ex?.openOverlay !== 'function') return false;
          if (args && (!ex.open || ex.mode !== 'queue')) ex.openOverlay('queue');
          else if (!args && ex.open && ex.mode === 'queue') ex.closeOverlay();
          return true;
        }
        // The preview shown or hidden: the person's hidden flag, as the toolbar's
        // show/hide writes it (shared). Nothing pinned: showing answers false and changes
        // nothing; hiding answers true (nothing is shown). In a panel region showing also
        // brings the preview into the region, and hiding empties the region if the
        // preview is its panel (it is drawn there whatever the flag says).
        case 'setPreviewShown': {
          const pip = manager.pip;
          if (typeof args !== 'boolean' || typeof pip?.setHidden !== 'function') return false;
          const count = Number.isFinite(pip.count) ? pip.count : 0;
          if (!count) return !args;
          // Full screen (panelFull, outside a region): opens or closes the grid; the
          // shared hidden flag is left alone (full-panels.js).
          if (pip.full && pip.placement === 'normal' && typeof pip.setFullOpen === 'function') return pip.setFullOpen(args);
          pip.setHidden(!args);
          const panel = panels ? panels.panel : null;
          if (args && panel && panel !== 'preview') panels.show('preview');
          else if (!args && panel === 'preview') panels.show('none');
          return true;
        }
        // lastUsedOverlay: the "Last used" tiles as an overlay over the terminal, outside
        // a panel region (in one, showPanel('lastUsed') shows them as the panel, and this
        // answers false). A tap on a tile picks and closes it. True when it is now as
        // asked (also when it already was).
        case 'setLastUsed': {
          if (typeof args !== 'boolean') return false;
          if (panels && panels.panel !== null) return false;
          if (!args) {
            if (manager.lastUsedPanel?.overlayOpen) manager.lastUsedPanel.hide();
            return true;
          }
          const el = typeof manager.ensureLastUsedPanel === 'function' ? manager.ensureLastUsedPanel() : null;
          if (typeof el?.showOverlay !== 'function') return false;
          el.showOverlay();
          return true;
        }
        // lastUsedStep: the host's quick flip. { back: 1 } flips to the previous window;
        // { back: n ≥ 2 } / { back: 'next' } open the Last used overlay as a picker and
        // move its highlight (refused while a panel region is shown: the overlay is not
        // offered there); { commit: true } selects the highlighted window or records the
        // flip; { cancel: true } closes the picker where the flip landed; { revert: true }
        // (feature lastUsedRevert) the second tap of an open flip: back to where it started,
        // the picker over it (refused in a panel region too).
        case 'lastUsedStep': {
          if (!isObj(args) || typeof manager.hostLastUsedStep !== 'function') return false;
          const step = args.back === 'next' || (Number.isInteger(args.back) && args.back >= 2) || args.revert === true;
          if (step && panels && panels.panel !== null) return false;
          // A flip or a revert moves the view: what it shows or leaves of a service is that step's hop.
          const moves = (args.back === 1 || args.revert === true) && Number.isInteger(args.seq);
          hop = moves ? args.seq : null;
          try {
            return manager.hostLastUsedStep(args) === true;
          } finally {
            hop = null;
          }
        }
        // Version 2: input. Each takes one argument and answers false for a bad one.
        case 'key': {
          // { key, ctrl, alt, shift, meta, repeat }: delivered as a real key to the
          // focused view (host-input.js). True when a view took it.
          const ev = keyEventInit(args);
          if (!ev) return false;
          // A full-screen panel open: the key is its (full-panels.js).
          const full = fullKey(ev);
          if (full !== null) return full;
          return !!input && input.key(manager, ev) === true;
        }
        case 'text': {
          // Typed text (the system keyboard, dictation) into the focused terminal,
          // through xterm's input path, so copy mode's arbiter, a borrowed preview and
          // the read-only guard apply as to typing. A reader takes no input.
          // A full-screen panel open: the windows list takes the text as type-ahead
          // keys; the pinned grid ignores it. Never typed into the covered terminal.
          if (typeof args === 'string' && args && fullKeyTarget(fullOpenNow(), { key: args }) !== null) {
            if (!fullOpenNow().sidebarOpen) return true;
            for (const ch of textKeys(args)) { const ev = keyEventInit({ key: ch }); if (ev) fullKey(ev); }
            return true;
          }
          const view = manager.focusedView;
          if (typeof args !== 'string' || !args || typeof view?.sendInput !== 'function'
              || typeof view.terminal?.input !== 'function') return false;
          view.terminal.input(args, true);
          return !manager.readOnly;
        }
        case 'paste':
          // A paste into the focused pane, the page's paste path (out of copy mode
          // first, refused read-only), wrapped for bracketed paste when the program
          // asked for it.
          if (typeof args !== 'string' || !args || typeof manager.pasteFromHost !== 'function') return false;
          return manager.pasteFromHost(args) === true;
        // Settings: change one option through the registry (the page's own buttons
        // call the same settings.set), or run one action.
        case 'networkPath':
          // Feature networkPath: what the network path costs (NETWORK_PATH_FEATURE). True
          // when taken, changed or not.
          if (typeof manager.setNetworkPath !== 'function' || !isObj(args) || typeof args.expensive !== 'boolean') return false;
          manager.setNetworkPath({ expensive: args.expensive });
          return true;
        case 'redraw':
          // The host showed its kept web view again: every terminal re-fits and tmux
          // repaints it (SplitManager.repairViews). True when the page will do so.
          if (typeof manager.repairViews !== 'function') return false;
          manager.repairViews();
          return true;
        case 'reconnect':
          // Feature reconnect: the host's tunnel to the server is back (the iPhone app's
          // launcher said `ready` after a drop). Every terminal's socket is made live now:
          // a closed one retried at once, one stuck opening or open but silent opened
          // again (SplitManager.reconnectAll: recovery restarts). True when the page will.
          if (isDriven() || typeof manager.reconnectAll !== 'function') return false;   // driven: reconnect(runId)
          manager.reconnectAll();
          return true;
        case 'windowStep':
          // Feature twoFingerSwipe: the host's answer to a horizontal swipe on the terminal
          // half of a split — step the focused terminal's window. { dir: 'next' | 'prev' }.
          if (!isObj(args) || typeof manager.hostWindowStep !== 'function') return false;
          return manager.hostWindowStep(args.dir) === true;
        case 'windowSwipe':
          // The host's arrow buttons (worklist item 144): the focused terminal's feed moves one
          // window as a vertical two-finger swipe does, with its animation. { dir: 'next' | 'prev' }.
          // True when it moved (at an end it bounces and answers false).
          if (!isObj(args) || typeof manager.hostWindowSwipe !== 'function') return false;
          return manager.hostWindowSwipe(args.dir) === true;
        case 'windowSwipeBack':
          // Feature swipeOrder (item 191): the host's Go back. The focused terminal returns to the
          // window it showed before this stepping run began, and the run ends. True when it moved.
          if (typeof manager.hostSwipeBack !== 'function') return false;
          return manager.hostSwipeBack() === true;
        case 'setAppRules': {
          // Feature paneApp: recognition rules (see the header). True when sent.
          const a = appRulesArg(args);
          if (!a || typeof manager.hostSetAppRules !== 'function') return false;
          return manager.hostSetAppRules(a.scope, a.rules) === true;
        }
        case 'setServerSequences': {
          // Feature serverSequences: replace this server's layer ({ sequences, groups }; a write).
          const l = serverSequencesLayer(args);
          if (!l || typeof manager.hostSetServerSequences !== 'function') return false;
          return manager.hostSetServerSequences(l) === true;
        }
        case 'adoptCopy':
          // Feature adoptCopy: a copy made in one of the host's own views joins the ring.
          if (typeof args !== 'string' || !args || typeof manager.adoptCopy !== 'function') return false;
          return manager.adoptCopy(args) === true;
        case 'pasteImage': {
          // Feature pasteImage: true when taken; pasteImageResult follows.
          const a = pasteImageArg(args);
          if (!a || typeof manager.hostPasteImage !== 'function') return false;
          pasteImage(a);
          return true;
        }
        case 'appTrace': {
          // Feature appTrace: ask for the focused terminal's trace; the answer is posted once
          // (traceReply). True when sent.
          const a = appTraceArg(args);
          if (!a || typeof manager.hostAppTrace !== 'function') return false;
          const k = traceKey(a.id);
          tracePending.add(k);
          while (tracePending.size > 16) tracePending.delete(tracePending.values().next().value);
          const sent = manager.hostAppTrace(a, traceReply) === true;
          if (!sent) tracePending.delete(k);
          return sent;
        }
        case 'setApplicationProse': {
          // Feature applicationsSettings: one application's override on this server (a write).
          const a = applicationProseArg(args);
          if (profile.applicationsSettings !== true || !a || typeof manager.setApplicationProse !== 'function') return false;
          return manager.setApplicationProse(a.key, a.prose) === true;
        }
        case 'editApplications': {
          // Feature applicationsSettings: single changes of this server's applications (a write).
          const edits = editsArg(args?.edits);
          if (profile.applicationsSettings !== true || !edits || typeof manager.saveApplications !== 'function') return false;
          return manager.saveApplications(edits) === true;
        }
        case 'setSequenceGroups': {
          // Feature sequenceGroups: replace this server's applications and groups (a write).
          const l = sequenceGroupsArg(args);
          if (!l || typeof manager.hostSetSequenceGroups !== 'function') return false;
          return manager.hostSetSequenceGroups(l) === true;
        }
        case 'swipeRunEnd':
          // Feature swipeOrder (item 191): the host's stepping is over; the next step starts a new
          // run (a new origin for Go back, the order's list taken afresh).
          if (typeof manager.hostSwipeRunEnd !== 'function') return false;
          return manager.hostSwipeRunEnd() === true;
        case 'setAway':
          // Feature viewAway: this page's window went off screen (true) or came back
          // (false). True when the page took it.
          if (!viewsOn || typeof args !== 'boolean' || typeof manager.setAway !== 'function') return false;
          return manager.setAway(args) === true;
        case 'viewsAway':
          // Feature viewAway: other windows of this host are off screen — an array of view
          // ids, null for the primary view (this page's own is ignored).
          if (!viewsOn || !Array.isArray(args) || typeof manager.markViewsAway !== 'function') return false;
          return manager.markViewsAway(args) === true;
        // Feature hostFind: the page's find in scrollback, driven by the host's own field.
        case 'findOpen':
          if (!findOn || typeof manager.hostFindOpen !== 'function') return false;
          return manager.hostFindOpen() === true;
        case 'findSet': {
          if (!findOn || !isObj(args) || typeof args.query !== 'string' || typeof manager.hostFindSet !== 'function') return false;
          return manager.hostFindSet({ query: args.query, caseSensitive: args.caseSensitive === true, regex: args.regex === true }) === true;
        }
        case 'findNext':
        case 'findPrev':
          // Next is the page's ⏎ (the next older match, up); Prev its ⇧⏎. Both wrap.
          if (!findOn || typeof manager.hostFindStep !== 'function') return false;
          return manager.hostFindStep(name === 'findNext' ? -1 : 1) === true;
        case 'findClose':
          if (!findOn || typeof manager.hostFindClose !== 'function') return false;
          return manager.hostFindClose() === true;
        // Feature hostExposeFilter: Exposé's filter typed in the host's own field.
        case 'exposeFilterOpen': {
          const ex = manager.expose;
          if (!exFilterOn || typeof ex?.hostFilterOpen !== 'function') return false;
          if (args != null && !(isObj(args) && (args.query === undefined || typeof args.query === 'string'))) return false;
          return ex.hostFilterOpen(args?.query) === true;   // no query: the remembered filter stays
        }
        case 'exposeFilterSet': {
          const ex = manager.expose;
          if (!exFilterOn || !isObj(args) || typeof args.query !== 'string' || typeof ex?.hostFilterSet !== 'function') return false;
          return ex.hostFilterSet(args.query) === true;
        }
        case 'exposeFilterMove': {
          // { delta } tiles (+1 next, -1 previous), or { row: ±1 } for a grid row.
          const ex = manager.expose;
          if (!exFilterOn || !isObj(args) || typeof ex?.hostFilterMove !== 'function') return false;
          const d = Number.isFinite(args.delta) ? Math.trunc(args.delta) : null;
          if (d !== null) return ex.hostFilterMove(d) === true;
          return typeof ex.hostFilterMoveRow === 'function' && Number.isFinite(args.row) && ex.hostFilterMoveRow(args.row < 0 ? -1 : 1) === true;
        }
        case 'exposeFilterAccept':
          if (!exFilterOn || typeof manager.expose?.hostFilterAccept !== 'function') return false;
          return manager.expose.hostFilterAccept() === true;
        case 'exposeFilterClose':
          if (!exFilterOn || typeof manager.expose?.hostFilterClose !== 'function') return false;
          return manager.expose.hostFilterClose() === true;
        // Feature otherTerminal: the other terminal on or off, how the pose arranges it,
        // a window handed back, or away (shown in the host's other window). Only while the
        // profile caps the page at two views. `panel` empties the panel region for it.
        case 'openService': {
          const svc = manager?.services;
          if (!svc || !isObj(args) || typeof args.name !== 'string' || !svc.launcher) return false;
          // `service:<name>` (what a host without instance support knows) names the service's first instance.
          const name = hostServiceName(args.name);
          if (!name) return false;
          const it = svc.ensureItem?.(name);
          if (!it) return false;
          manager.pickItem(it);
          scheduleState();
          return true;
        }
        case 'openServiceInstance':
        case 'closeServiceInstance':
        case 'stepAsideServiceInstance': {
          const svc = manager?.services;
          if (profile.serviceInstances !== true || !svc?.launcher || !isObj(args)) return false;
          const bare = hostInstanceId(args.id);
          const inst = bare ? svc.instances?.get?.(bare) : null;
          if (!inst) return false;
          if (name === 'closeServiceInstance') {
            const ok = svc.closeInstance?.(bare) === true;
            if (ok) scheduleState();
            return ok;
          }
          if (name === 'stepAsideServiceInstance') {
            // The page's bar × path (ServiceFrames.stepAside); false when that instance is not shown.
            const ok = svc.stepAside?.(bare) === true;
            if (ok) scheduleState();
            return ok;
          }
          const it = instanceItem(inst.id, { name: inst.name, service: inst.service });
          if (!it) return false;
          manager.pickItem(it);
          scheduleState();
          return true;
        }
        case 'servicePreview': {
          const svc = manager?.services;
          if (profile.serviceInstances !== true || !svc?.launcher || typeof svc.putHostShot !== 'function') return false;
          const p = hostPreviewArgs(args, hostInstanceId);
          return p ? svc.putHostShot(p.id, p.image) === true : false;
        }
        case 'otherTerminal': {
          if (!otherOn || !isObj(args) || typeof manager.otherTerminal !== 'function' || profile.views !== 'two') return false;
          let arrange = args.arrange;
          if (arrange === undefined) { try { arrange = manager.otherTerminalState?.()?.arrange; } catch { arrange = undefined; } }
          if (args.on === true && arrange === 'panel' && panels && panels.panel !== null && panels.panel !== 'none') panels.show('none');
          manager.setOtherRegion?.(panels ? panels.panel !== null : false);
          const ok = manager.otherTerminal(args) === true;
          if (ok) scheduleState();
          return ok;
        }
        case 'pasteDraft':
          // Feature compose: the host's draft as one paste into the focused pane (the
          // paste path's rules; the clipboard list is not told).
          if (!composeOn || typeof args !== 'string' || !args || typeof manager.pasteDraft !== 'function') return false;
          return manager.pasteDraft(args) === true;
        case 'setSetting': {
          if (!settings || !isObj(args) || typeof args.id !== 'string') return false;
          // The pinned bar's Float/Mount from the app's Settings is the person's tap (item 338).
          if (placementAsk(args.id, args.value)) return gate.asTap(() => settings.set(args.id, args.value, { strict: true }));
          return settings.set(args.id, args.value, { strict: true });
        }
        case 'runAction': {
          // The id, or { id, value } for an action with options (tools.split).
          const id = typeof args === 'string' ? args : isObj(args) ? args.id : undefined;
          if (!settings || typeof id !== 'string') return false;
          // `tools.save` ("Save & transfer") was split in two; an old caller gets Save Buffer.
          const runId = id === 'tools.save' ? 'tools.saveBuffer' : id;
          const value = isObj(args) ? args.value : undefined;
          // The Tools menu's Float/Mount likewise (item 338): a tap, so under the app's view it is
          // the dockPinnedBar intent; run as a bridge change it wrote the page's own saved value
          // and the view's float/mount still won, so nothing moved.
          if (placementAsk(runId, value)) return gate.asTap(() => settings.run(runId, value));
          return settings.run(runId, value);
        }
        default:
          return false;
      }
    },

    // The current state, on demand (the same object a state message carries).
    getState() {
      return manager ? stateNow() : null;
    },

    // Feature compose: the clipboard list [{ id, preview, lines, chars, focused }] (newest
    // first, entries with text only), one entry's text, and the focused view's text
    // ({ kind: 'reader' | 'terminal', text }). Null without the feature, before the page
    // is up, or when there is nothing (an unknown id, no view).
    getClips() {
      if (!composeOn || !manager || typeof manager.hostClips !== 'function') return null;
      try { return copy(manager.hostClips()); } catch { return null; }
    },

    getClip(id) {
      if (!composeOn || !manager || typeof manager.hostClip !== 'function' || id == null) return null;
      try {
        const t = manager.hostClip(String(id));
        return typeof t === 'string' ? t : null;
      } catch { return null; }
    },

    getViewText() {
      if (!composeOn || !manager || typeof manager.hostViewText !== 'function') return null;
      try {
        const v = manager.hostViewText();
        return isObj(v) && typeof v.text === 'string' ? { kind: v.kind === 'reader' ? 'reader' : 'terminal', text: v.text } : null;
      } catch { return null; }
    },

    // A page entry point to find (⌃⌥S, the tools' Find; feature hostFind): posted to the
    // host as { type: 'find' }, and true, only when the profile asks (hostFind) once hello
    // has gone; false otherwise, and the page opens its own find field as before.
    findRequested() {
      if (!findOn || !announced || !profile.hostFind) return false;
      post({ type: 'find' });
      return true;
    },

    // Something landed in the sidebar while the host draws its button (a capture taken, a
    // mark added; hosted-sidebar.js peeksAlone: the page does not slide its sidebar out): posted
    // as { type: 'peek', tag } once hello has gone, so the host can say so briefly (item 164).
    peekRequested(tag) {
      if (!announced || typeof tag !== 'string' || !tag) return false;
      post({ type: 'peek', tag });
      return true;
    },

    // A vertical two-finger swipe stepped the focused terminal (feature swipeOrder, item 191):
    // posted as { type: 'swipeStep' } once hello has gone, so the host shows its stepping items
    // (the swipe-order note, Go back).
    swipeStepRequested() {
      if (!announced) return false;
      post({ type: 'swipeStep' });
      return true;
    },

    // A horizontal two-finger swipe the page does not act on (feature twoFingerSwipe):
    // posted as { type: 'swipe', dir: 'left' | 'right', where: 'terminal' | 'panel' }, and
    // true, only when the profile asks (twoFingerSwipe) once hello has gone.
    swipeRequested(dir, where) {
      if (!announced || !profile.twoFingerSwipe) return false;
      if ((dir !== 'left' && dir !== 'right') || (where !== 'terminal' && where !== 'panel')) return false;
      post({ type: 'swipe', dir, where });
      return true;
    },

    // A tap on a terminal whose program asked for no mouse (feature tapKeyboard): posted as
    // { type: 'raiseKeyboard' }, and true, only when the profile asks once hello has gone.
    raiseKeyboardRequested() {
      if (!announced || !profile.tapKeyboard) return false;
      post({ type: 'raiseKeyboard' });
      return true;
    },

    // A tap on the cursor's tap target (feature cursorTap): posted as { type: 'cursorTap', x, y }
    // (page coordinates), and true, only when the profile asks once hello has gone.
    cursorTapRequested(x, y) {
      if (!announced || !profile.cursorTap) return false;
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
      post({ type: 'cursorTap', x, y });
      return true;
    },

    // The focused terminal's cursor tap target, page coordinates, or null (feature cursorTap).
    getCursorTarget() {
      try { return copy(manager?.hostCursorTarget?.() ?? null); } catch { return null; }
    },

    // A page entry point to Exposé's filter (a tap on its header's phrase; feature
    // hostExposeFilter): posted to the host as { type: 'exposeFilter' }, and true, only when
    // the profile asks (hostExposeFilter) once hello has gone.
    exposeFilterRequested() {
      if (!exFilterOn || !announced || !profile.hostExposeFilter) return false;
      post({ type: 'exposeFilter' });
      return true;
    },

    // A one-line notice of the page (feature hostNotice): posted to the host as
    // { type: 'notice', text }, and true, only when the profile asks (hostNotice) once hello
    // has gone; false otherwise, and the toolbar draws its line as before.
    noticeRequested(text) {
      if (!noticeOn || !announced || !profile.hostNotice || typeof text !== 'string' || !text) return false;
      post({ type: 'notice', text });
      return true;
    },

    // Exposé's host-typed filter changed (phrase, tiles, highlight): the state follows.
    exposeFilterChanged() { scheduleState(); },

    // The host-driven find changed (a read answered, a step, open or close): the state
    // message carries it on the next frame.
    findChanged() { scheduleState(); },

    // A paste action of the page (feature compose): posted to the host, and true, only
    // when the profile asks (pasteToHost) once hello has gone; false otherwise, and the
    // page pastes as before. `text` null: the system clipboard (the host reads its own).
    pasteToHost(text) {
      if (!composeOn || !announced || !profile.pasteToHost) return false;
      post({ type: 'paste', text: typeof text === 'string' ? text : null });
      return true;
    },

    // The registry's snapshot { rev, current, groups, entries } (a copy), or null
    // without a registry or before the page is up.
    getSettings() {
      return settings && manager ? copy(settings.snapshot()) : null;
    },

    // A page control asks the host to open its settings on `group` (feature
    // openSettings): posted, and true, only for a group the host draws (in the
    // profile's hostSettings) once hello has gone; false otherwise, and the control
    // draws its own options. The settings message with `current` still follows as
    // usual; this only says "the user asked for these now".
    // A pick of a window another view shows (feature views): ask the host to bring that
    // view forward — posted, and true, only when the host said it can (profile
    // focusView) and hello has gone; false otherwise, and the page shows its notice.
    // `view` is the view showing it: null for the primary view, else its id.
    focusView(view, windowId) {
      if (!viewsOn || !announced || !profile.focusView || typeof windowId !== 'string' || !windowId) return false;
      post({ type: 'focusView', view: typeof view === 'string' ? view : null, window: windowId });
      return true;
    },

    openSettings(group) {
      if (!settings || !announced || typeof group !== 'string') return false;
      if (!Array.isArray(profile.hostSettings) || !profile.hostSettings.includes(group)) return false;
      flushSettings();
      post({ type: 'openSettings', group });
      return true;
    },
  };
  return bridge;
}

// Install on the real page. Returns null, and defines no global, without the host's
// handler.
export function installHostBridge(win = globalThis) {
  const handler = findHandler(win);
  if (!handler) return null;
  const raf = typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame.bind(win) : null;
  // Hosted: the page's edges a host keeps for itself (insets, a home indicator, room
  // beside its own controls) take the terminal's colour, not the toolbar's (index.html).
  try { win.document?.documentElement?.setAttribute('data-ttg-hosted', ''); } catch { /* no DOM */ }
  // Driven (link-driven.js): the host's ladder recovers the sockets, the page does not.
  setDriven(win.__tmuxToGoHostInit?.driven === true);
  const bridge = createHostBridge({
    handler,
    init: win.__tmuxToGoHostInit,
    // One message per frame, and still delivered when frames are not being drawn (a
    // hidden page): whichever of the frame and the fallback timer comes first.
    schedule: (fn) => {
      let done = false;
      const once = () => { if (!done) { done = true; fn(); } };
      if (raf) raf(once);
      setTimeout(once, 100);
    },
    root: win.document?.documentElement || null,
    panels: createPanelHost({ win }),
    input: createInputHost({ win }),
    settings: pageSettings,
    // The theme the page has APPLIED (applyThemeCss marks it on <html>), not merely the one
    // stored: another tab's or device's pick counts once this page has applied it. Before
    // anything is applied, the stored one: the view profile's (look-storage.js), or this
    // window's localStorage until the profile's look is migrated.
    theme: () => {
      const applied = win.document?.documentElement?.dataset?.termTheme;
      if (applied) return themeEcho(applied);
      const store = createLookStorage({ local: () => win.localStorage ?? null });
      return themeEcho(loadTheme(store));
    },
    // Independent views (view-identity.js): the manager's counts for state.views.
    views: (m) => (typeof m?.viewsState === 'function' ? m.viewsState() : null),
    // The host's compose bar (SplitManager pasteDraft, hostClips, hostClip, hostViewText).
    compose: true,
    // The host's find field (SplitManager hostFindOpen/Set/Step/Close/State).
    hostFind: true,
    // Exposé's filter typed in the host's field (TmuxToGoExpose hostFilter*).
    hostExposeFilter: true,
    // The page's one-line notices (SplitManager showNotice, the tmuxtogo-host-notice event).
    hostNotice: true,
    // state.landing / state.shownWindow (TerminalUnit landingNow, SplitManager _refreshLanding).
    landing: true,
    // The other terminal and the two-views cap (SplitManager otherTerminal, setViewsCap).
    otherTerminal: true,
    // Prose text, the phone preview: the profile's proseText drives the switch; the state says
    // whether the focused terminal's layer is drawing prose (prose-layer.js proseDrawing).
    prose: { mode: proseMode, state: (m) => (proseDrawing((m?.findReader || m?.focusedUnit)?.prose?.state) ? 'on' : 'off') },
  });
  onSocketClosed((u) => bridge.socketClosed(u));
  // A focused text field of a panel stays above the keyboard the profile reports (field-lift.js,
  // tmuxtogo-ios item 285): the keyboard covers the web view without resizing it.
  installFieldLift(() => bridge.profile, { win, doc: win.document });
  // The other terminal changed (on, off, its window): the state follows.
  win.addEventListener?.('tmuxtogo-other-terminal', () => bridge.overlayChanged());
  // A prose layer came or went (prose-layer.js 'tmuxtogo-prose'): state.prose follows.
  win.addEventListener?.('tmuxtogo-prose', () => bridge.overlayChanged());
  // A look applied (split-manager.js _applyLook: the menu, setSetting, the storage
  // event below, or a look change from another device of this view profile, which
  // split-manager.js _followLook applies) may have changed the theme.
  win.addEventListener?.('tmuxtogo-look', () => bridge.themeChanged());
  // Another tab of this browser picked a theme: follow it (hosted only — a plain
  // browser tab keeps its own until reload, as before). Since the look moved into the
  // view profile this fires only before the profile's look is migrated; kept for that.
  win.addEventListener?.('storage', (ev) => {
    if (ev && ([THEME_KEY, APPEARANCE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY].includes(ev.key) || ev.key === null)) bridge.themeStoredElsewhere();
  });
  // Exposé opening or closing changes `current` with no toolbar change (full screen,
  // outside a panel region): tell the registry.
  win.addEventListener?.('tmuxtogo-expose-open', () => { pageSettings.notify(); bridge.overlayChanged(); });
  // The "Last used" overlay opening or closing (setLastUsed, a pick, Escape, a tap).
  win.addEventListener?.('tmuxtogo-last-used-open', () => bridge.overlayChanged());
  // The sidebar would have peeked (a capture, a mark) where the host draws its button.
  win.addEventListener?.('tmuxtogo-host-peek', (ev) => {
    if (bridge.peekRequested(ev?.detail?.tag)) ev.preventDefault?.();
  });
  // A page control asks for the host's settings on a group it draws (Exposé's
  // options button): post openSettings and tell the control it was handled.
  win.addEventListener?.('tmuxtogo-open-settings', (ev) => {
    if (bridge.openSettings(ev?.detail?.group)) ev.preventDefault?.();
  });
  // A pick of a window another view shows: post focusView and tell the page it was
  // handled (else it shows "Shown in another view").
  win.addEventListener?.('tmuxtogo-focus-view', (ev) => {
    if (bridge.focusView(ev?.detail?.view, ev?.detail?.window)) ev.preventDefault?.();
  });
  // A paste action of the page (the touch Paste, a clip's Paste, Ctrl/Cmd+V): to the
  // host's compose bar when its profile asks, and the page does not paste.
  win.addEventListener?.('tmuxtogo-host-notice', (ev) => {
    if (bridge.noticeRequested(ev?.detail?.text)) ev.preventDefault?.();
  });
  win.addEventListener?.('tmuxtogo-host-paste', (ev) => {
    if (bridge.pasteToHost(ev?.detail?.text ?? null)) ev.preventDefault?.();
  });
  // The find the host drives changed: the state follows. A page entry point to find:
  // to the host when its profile asks (hostFind), and the page draws no field.
  win.addEventListener?.('tmuxtogo-host-raise-keyboard', (ev) => {
    if (bridge.raiseKeyboardRequested()) ev.preventDefault?.();
  });
  win.addEventListener?.('tmuxtogo-host-cursor-tap', (ev) => {
    if (bridge.cursorTapRequested(ev?.detail?.x, ev?.detail?.y)) ev.preventDefault?.();
  });
  win.addEventListener?.('tmuxtogo-host-swipe-step', () => bridge.swipeStepRequested());
  win.addEventListener?.('tmuxtogo-host-swipe', (ev) => {
    if (bridge.swipeRequested(ev?.detail?.dir, ev?.detail?.where)) ev.preventDefault?.();
  });
  win.addEventListener?.('tmuxtogo-host-find', () => bridge.findChanged());
  // Find keeps the terminal's size: the pan and the focused terminal's size are in the state.
  findKeep.onChange = () => bridge.findChanged();
  win.addEventListener?.('tmuxtogo-term-resized', () => { termResizes += 1; bridge.findChanged(); });
  win.addEventListener?.('tmuxtogo-host-expose-filter', () => bridge.exposeFilterChanged());
  win.addEventListener?.('tmuxtogo-host-expose-filter-request', (ev) => {
    if (bridge.exposeFilterRequested()) ev.preventDefault?.();
  });
  win.addEventListener?.('tmuxtogo-host-find-request', (ev) => {
    if (bridge.findRequested()) ev.preventDefault?.();
  });
  const api = {
    version: BRIDGE_VERSION,
    setProfile: (p) => bridge.setProfile(p),
    hello: (runId) => bridge.hello(runId),
    check: (runId, ms) => bridge.check(runId, ms),
    reconnect: (runId, ms) => bridge.reconnect(runId, ms),
    command: (name, args) => bridge.command(name, args),
    getState: () => bridge.getState(),
    getProfile: () => bridge.getProfile(),
    getLayout: () => bridge.getLayout(),
    getSettings: () => bridge.getSettings(),
    getClips: () => bridge.getClips(),
    getClip: (id) => bridge.getClip(id),
    getViewText: () => bridge.getViewText(),
    getCursorTarget: () => bridge.getCursorTarget(),
    view: (v) => bridge.view(v),
  };
  try {
    Object.defineProperty(win, 'tmuxToGoHost', { value: Object.freeze(api), configurable: false, writable: false });
  } catch {
    win.tmuxToGoHost = api;
  }
  return bridge;
}

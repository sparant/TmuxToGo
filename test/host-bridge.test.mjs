// The host bridge, version 2 (resources/js/host-bridge.js; the input parts are in
// test/host-input.test.mjs). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BRIDGE_VERSION, COMMANDS, DEFAULT_PROFILE, normalizeProfile, readState, findHandler,
  createHostBridge, installHostBridge, FEATURES, MAX_BLOCKED, activePaneApp, APP_SOURCES, appRulesArg, serverSequencesLayer,
  appTraceArg, sequenceGroupsArg, sequenceGroupsLayer, hostItemRef, hostServiceName, servicesState,
} from '../resources/js/host-bridge.js';
import { createPanelHost } from '../resources/js/panel-host.js';

// A handler that records what the page posts.
const recorder = () => {
  const msgs = [];
  return { msgs, postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) };
};

// A toolbar and manager shaped like the real ones, as far as the bridge reads them.
// `set(props)` changes toolbar properties and runs the toolbar's update hook the way
// Lit's updated() does, with the changed keys.
function fakePage(props = {}) {
  const calls = [];
  const toolbar = {
    copyMode: false, bufferCount: 0, collapsed: true, toolsOpen: false,
    previewCount: 0, previewHidden: false, linkState: 'live', activity: 0,
    hostProfile: null,
    updateComplete: Promise.resolve(true),
    _toggleTools() { calls.push('toggleTools'); set({ toolsOpen: !this.toolsOpen }); },
    _toggleLinkMenu() { calls.push('openStatus'); this.linkMenuOpen = !this.linkMenuOpen; },
    ...props,
  };
  const set = (changes) => {
    Object.assign(toolbar, changes);
    toolbar.onHostUpdate?.(new Map(Object.keys(changes).map((k) => [k, undefined])));
  };
  const manager = {
    toolbar,
    sidebar: { collapsed: true, toggleCollapsed() { calls.push('toggleSidebar'); this.collapsed = !this.collapsed; set({ collapsed: this.collapsed }); } },
    toggleCopyMode() { calls.push('toggleCopyMode'); set({ copyMode: !toolbar.copyMode }); },
  };
  return { toolbar, manager, calls, set };
}

// A frame scheduler the test steps by hand.
const frames = () => {
  const q = [];
  return { schedule: (fn) => q.push(fn), run: () => { const fs = q.splice(0); fs.forEach((f) => f()); return fs.length; }, get size() { return q.length; } };
};

const fakeRoot = () => {
  const vars = {};
  return { vars, style: { setProperty: (k, v) => { vars[k] = v; } } };
};

const tick = () => new Promise((r) => setTimeout(r, 0));

// ---- profile -----------------------------------------------------------------

test('a missing or broken profile is the full toolbar with nothing hosted', () => {
  for (const p of [undefined, null, 'recents', 42, []]) {
    assert.deepEqual(normalizeProfile(p), {
      toolbar: 'full', hostControls: [], insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null, blocked: [], hostInput: false,
      sidebar: 'saved', pins: 'saved', toolbarPlace: 'terminals', toolbarHidden: false, panelOverlay: false, findKeepsSize: false, panelFull: false,
  hardwareKeyboard: false,
  twoFingerSwipe: false,
  tapKeyboard: false,
  cursorTap: false,
  appearance: null,
  fieldKeyboard: 0,
    });
  }
  assert.equal(DEFAULT_PROFILE.toolbar, 'full');
});

test('a profile keeps known values and drops unknown ones', () => {
  const p = normalizeProfile({
    toolbar: 'recents',
    hostControls: ['mode', 'bogus', 'status', 'mode', 'sidebar', 'tools'],
    insets: { top: 10, right: -4, bottom: 'x', left: 2.5, extra: 9 },
    panelRegion: { x: 0, y: 300, width: 669, height: 400 },
    hinge: { x: 0, y: 'no', width: 1, height: 1 },
    device: 'Duo',
  });
  assert.equal(p.toolbar, 'recents');
  assert.deepEqual(p.hostControls, ['status', 'tools', 'mode', 'sidebar']);
  assert.deepEqual(p.insets, { top: 10, right: 0, bottom: 0, left: 2.5 });
  assert.deepEqual(p.panelRegion, { x: 0, y: 300, width: 669, height: 400 });
  assert.equal(p.hinge, null);
  assert.equal('device' in p, false);
  assert.equal(normalizeProfile({ toolbar: 'compact' }).toolbar, 'full');
  assert.equal(normalizeProfile({ panelRegion: { x: 0, y: 0, width: -1, height: 5 } }).panelRegion, null);
});

// ---- inert without a handler ---------------------------------------------------

test('without the host handler nothing is installed', () => {
  for (const win of [{}, { webkit: {} }, { webkit: { messageHandlers: {} } },
    { webkit: { messageHandlers: { tmuxToGoHost: {} } } },
    { webkit: { messageHandlers: { ttgios: { postMessage() {} } } } },
    { __tmuxToGoHostInit: { v: 1, profile: { toolbar: 'recents' } } }]) {
    assert.equal(findHandler(win), null);
    assert.equal(installHostBridge(win), null);
    assert.equal('tmuxToGoHost' in win, false);
  }
});

test('with the handler, window.tmuxToGoHost is the one global and is read-only', () => {
  const h = recorder();
  const win = { webkit: { messageHandlers: { tmuxToGoHost: h } }, document: { documentElement: fakeRoot() } };
  const bridge = installHostBridge(win);
  assert.ok(bridge);
  assert.equal(win.tmuxToGoHost.version, 2);
  assert.equal(typeof win.tmuxToGoHost.setProfile, 'function');
  assert.equal(typeof win.tmuxToGoHost.command, 'function');
  assert.throws(() => { win.tmuxToGoHost = null; }, TypeError);
  assert.throws(() => { win.tmuxToGoHost.command = () => true; }, TypeError);
  assert.ok(win.tmuxToGoHost);
  assert.equal(h.msgs.length, 0, 'nothing is posted before the page is up');
});

// ---- hello ---------------------------------------------------------------------

test('hello carries the version, every command and the state the toolbar drew', async () => {
  const h = recorder();
  const { manager } = fakePage({ copyMode: true, bufferCount: 3, collapsed: false, previewCount: 2, linkState: 'slow' });
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  b.attach(manager);
  assert.equal(h.msgs.length, 0, 'hello waits for the toolbar\'s first render');
  await tick();
  assert.equal(h.msgs.length, 1);
  assert.deepEqual(h.msgs[0], {
    type: 'hello', bridge: 2,
    commands: ['toggleSidebar', 'toggleCopyMode', 'toggleTools', 'openStatus', 'showPanel', 'key', 'text', 'paste', 'redraw', 'setExpose', 'setPreviewShown', 'setLastUsed', 'reconnect', 'lastUsedStep', 'setSidebar', 'windowStep', 'setWorkQueue', 'windowSwipe', 'windowSwipeBack', 'swipeRunEnd', 'setAppRules', 'setServerSequences', 'appTrace', 'setSequenceGroups'],
    features: ['profileEcho', 'statusOpen', 'sidebarMode', 'overlayState', 'lastUsedOverlay', 'viewControls', 'reconnect', 'lastUsedStep', 'panelFull', 'sidebarSections', 'pinsMode', 'ready', 'viewProfile', 'twoFingerSwipe', 'tapKeyboard', 'workQueue', 'view', 'recentsStrip', 'paneCommand', 'viewWithProfile', 'cursorTap', 'swipeOrder', 'paneApp', 'serverSequences', 'appTrace', 'sequenceGroups', 'viewToolsTray', 'cornerCover', 'viewKeys', 'panelClear', 'pinnedBarFrame', 'sidebarFrame', 'lastUsedRevert'],
    viewProfile: { platform: 'desktop', name: 'default', key: 'desktop-default' },
    state: { copyMode: true, bufferCount: 3, sidebarOpen: true, toolsOpen: false, previewCount: 2, previewHidden: false, link: 'slow', panel: null, statusOpen: false, inputTarget: 'none', exposeOpen: false, workQueueOpen: false, lastUsedOpen: false, sidebarSection: 'all', reconnecting: false, pinnedBarFrame: null, sidebarFrame: null },
    profile: { toolbar: 'full', hostControls: [], insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null, blocked: [], hostInput: false, sidebar: 'saved', pins: 'saved', toolbarPlace: 'terminals', toolbarHidden: false, panelOverlay: false, findKeepsSize: false, panelFull: false, hardwareKeyboard: false, twoFingerSwipe: false, tapKeyboard: false, cursorTap: false, appearance: null, fieldKeyboard: 0 },
    layout: null,
  });
  assert.equal(BRIDGE_VERSION, 2);
  assert.deepEqual([...COMMANDS], h.msgs[0].commands);
});

test('the init profile is on the toolbar and the root before hello', async () => {
  const h = recorder();
  const root = fakeRoot();
  const { manager, toolbar } = fakePage();
  const b = createHostBridge({
    handler: h, root, schedule: frames().schedule,
    init: { v: 1, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: { top: 4, right: 8 } } },
  });
  b.attach(manager);
  assert.equal(toolbar.hostProfile.toolbar, 'recents');
  assert.deepEqual(toolbar.hostProfile.hostControls, ['status', 'tools', 'mode', 'sidebar']);
  assert.deepEqual(root.vars, {
    '--ttg-host-inset-top': '4px', '--ttg-host-inset-right': '8px', '--ttg-host-inset-bottom': '0px', '--ttg-host-inset-left': '0px',
  });
});

test('an init of a later version still applies the fields this page knows', () => {
  const { manager, toolbar } = fakePage();
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, init: { v: 7, profile: { toolbar: 'recents', futureThing: 1 } } });
  b.attach(manager);
  assert.equal(toolbar.hostProfile.toolbar, 'recents');
});

// ---- commands ------------------------------------------------------------------

test('each command reaches the entry point the page\'s own button uses', () => {
  const { manager, calls } = fakePage();
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  b.attach(manager);
  assert.equal(b.command('toggleSidebar'), true);
  assert.equal(b.command('toggleCopyMode'), true);
  assert.equal(b.command('toggleTools'), true);
  assert.equal(b.command('openStatus'), true);
  assert.deepEqual(calls, ['toggleSidebar', 'toggleCopyMode', 'toggleTools', 'openStatus']);
  assert.equal(manager.sidebar.collapsed, false);
  assert.equal(manager.toolbar.copyMode, true);
  assert.equal(manager.toolbar.toolsOpen, true);
  assert.equal(manager.toolbar.linkMenuOpen, true);
  assert.equal(b.command('openStatus'), true);
  assert.equal(manager.toolbar.linkMenuOpen, false, 'a second openStatus closes the menu');
});

test('an unknown command, or one sent before the page is up, returns false', () => {
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  assert.equal(b.command('toggleSidebar'), false, 'before attach');
  const { manager, calls } = fakePage();
  b.attach(manager);
  for (const n of ['nope', '', undefined, null, 'toString', 'constructor', '__proto__', 'TOGGLESIDEBAR']) {
    assert.equal(b.command(n), false, String(n));
  }
  assert.deepEqual(calls, []);
});

test('showPanel is declared, checks its name, and answers false with no panel region', () => {
  const { manager } = fakePage();
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  b.attach(manager);
  for (const a of ['sidebar', 'preview', 'expose', 'none', { name: 'sidebar' }, 'bogus', undefined]) {
    assert.equal(b.command('showPanel', a), false);
  }
  assert.ok(COMMANDS.includes('showPanel'));
});

test('redraw is declared and asks the page to repair its views (false without repairViews)', () => {
  const { manager } = fakePage();
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  assert.equal(b.command('redraw'), false, 'before attach');
  b.attach(manager);
  assert.equal(b.command('redraw'), false, 'a page without repairViews');
  let repaired = 0;
  manager.repairViews = () => { repaired++; };
  assert.equal(b.command('redraw'), true);
  assert.equal(repaired, 1);
  assert.ok(COMMANDS.includes('redraw'));
});

test('networkPath: declared only with a manager that adapts, takes { expensive: boolean } only', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const seen = [];
  manager.setNetworkPath = (p) => { seen.push(p); return true; };
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  assert.equal(b.command('networkPath', { expensive: true }), false, 'before attach');
  b.attach(manager);
  await tick();
  assert.ok(h.msgs[0].features.includes(NETWORK_PATH_FEATURE));
  assert.ok(h.msgs[0].commands.includes('networkPath'));
  for (const bad of [undefined, true, 'cellular', { expensive: 1 }, { cellular: true }, [true]]) {
    assert.equal(b.command('networkPath', bad), false, JSON.stringify(bad));
  }
  assert.equal(b.command('networkPath', { expensive: true }), true);
  assert.equal(b.command('networkPath', { expensive: false }), true);
  assert.deepEqual(seen, [{ expensive: true }, { expensive: false }]);
  // A page without the method advertises neither.
  const h2 = recorder();
  const { manager: m2 } = fakePage();
  const b2 = createHostBridge({ handler: h2, schedule: frames().schedule });
  b2.attach(m2);
  await tick();
  assert.ok(!h2.msgs[0].features.includes(NETWORK_PATH_FEATURE));
  assert.equal(b2.command('networkPath', { expensive: true }), false);
});

test('reconnect is declared, asks the page to revive its sockets, and state.reconnecting follows the toolbar', async () => {
  const h = recorder();
  const f = frames();
  const { manager, set } = fakePage();
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  assert.equal(b.command('reconnect'), false, 'before attach');
  b.attach(manager);
  assert.equal(b.command('reconnect'), false, 'a page without reconnectAll');
  let revived = 0;
  manager.reconnectAll = () => { revived++; };
  assert.equal(b.command('reconnect'), true);
  assert.equal(revived, 1);
  assert.ok(COMMANDS.includes('reconnect'));
  assert.ok(FEATURES.includes('reconnect'));
  await tick();
  const n = h.msgs.length;
  // A closed socket being retried: link stays 'lost' (as a host before the feature read
  // it), reconnecting says the page is working on it.
  set({ linkState: 'lost', linkRetrying: true });
  f.run();
  assert.equal(h.msgs.length, n + 1);
  assert.equal(h.msgs[n].state.link, 'lost');
  assert.equal(h.msgs[n].state.reconnecting, true);
  set({ linkState: 'live', linkRetrying: false });
  f.run();
  assert.equal(h.msgs[n + 1].state.reconnecting, false);
  assert.equal(h.msgs[n + 1].state.link, 'live');
});

test('with panels injected: profile, showPanel, attach and state.panel go to them', async () => {
  const { manager } = fakePage();
  const h = recorder();
  const f = frames();
  const root = fakeRoot();
  const seen = { applied: [], shown: [], attached: null };
  let panel = null;
  const panels = {
    apply(p) { seen.applied.push(p); panel = p.panelRegion ? 'none' : null; },
    attach(m, onChange) { seen.attached = { m, onChange }; },
    show(name) { if (panel === null) return false; seen.shown.push(name); panel = name; seen.attached.onChange(); return true; },
    get panel() { return panel; },
  };
  const region = { x: 0, y: 481, width: 669, height: 470 };
  const b = createHostBridge({ handler: h, schedule: f.schedule, root, panels, init: { v: 1, profile: { panelRegion: region } } });
  b.attach(manager);
  await tick();
  assert.equal(seen.attached.m, manager);
  // The panels set the inset variables, not the bridge.
  assert.deepEqual(root.vars, {});
  assert.deepEqual(seen.applied.at(-1).panelRegion, region);
  assert.equal(h.msgs[0].type, 'hello');
  assert.deepEqual(h.msgs[0].features, ['panelRegion', 'profileEcho', 'statusOpen', 'blocked', 'sidebarMode', 'toolbarPlace', 'panelLastUsed', 'toolbarSpan', 'toolbarHidden', 'overlayState', 'lastUsedOverlay', 'panelOverlay', 'viewControls', 'reconnect', 'lastUsedStep', 'panelFull', 'sidebarSections', 'pinsMode', 'ready', 'viewProfile', 'twoFingerSwipe', 'tapKeyboard', 'workQueue', 'view', 'recentsStrip', 'paneCommand', 'viewWithProfile', 'cursorTap', 'swipeOrder', 'paneApp', 'serverSequences', 'appTrace', 'sequenceGroups', 'viewToolsTray', 'cornerCover', 'viewKeys', 'panelClear', 'pinnedBarFrame', 'sidebarFrame', 'lastUsedRevert'], 'hello advertises the panel region (and the later additions)');
  assert.equal(h.msgs[0].state.panel, 'none');
  assert.equal(b.command('showPanel', 'sidebar'), true);
  assert.equal(b.command('showPanel', { name: 'expose' }), true);
  assert.equal(b.command('showPanel', 'bogus'), false);
  assert.equal(b.command('showPanel', 'lastUsed'), true, 'the "Last used" panel is a panel name');
  assert.equal(b.command('showPanel', 'expose'), true);
  assert.deepEqual(seen.shown, ['sidebar', 'expose', 'lastUsed', 'expose']);
  f.run();
  assert.equal(h.msgs.at(-1).type, 'state');
  assert.equal(h.msgs.at(-1).state.panel, 'expose');
  assert.equal(b.getState().panel, 'expose');
  b.setProfile({ panelRegion: null });
  assert.equal(b.command('showPanel', 'sidebar'), false);
  assert.equal(b.getState().panel, null);
});

test('panelRegion and hinge are stored on the profile', () => {
  const { manager, toolbar } = fakePage();
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  b.attach(manager);
  b.setProfile({ panelRegion: { x: 0, y: 476, width: 669, height: 475 }, hinge: { x: 0, y: 466, width: 669, height: 10 } });
  assert.deepEqual(b.profile.panelRegion, { x: 0, y: 476, width: 669, height: 475 });
  assert.deepEqual(toolbar.hostProfile.hinge, { x: 0, y: 466, width: 669, height: 10 });
});

// ---- state -----------------------------------------------------------------------

test('readState maps the toolbar to the fields', () => {
  assert.deepEqual(readState({ toolbar: { collapsed: true, linkState: 'lost', bufferCount: 1 } }), {
    copyMode: false, bufferCount: 1, sidebarOpen: false, toolsOpen: false, previewCount: 0, previewHidden: false, link: 'lost', panel: null, statusOpen: false,
    inputTarget: 'none', exposeOpen: false, workQueueOpen: false, lastUsedOpen: false, sidebarSection: null, reconnecting: false,
  });
  assert.equal(readState({ toolbar: {}, lastUsedPanel: { overlayOpen: true } }).lastUsedOpen, true);
  assert.equal(readState({ toolbar: {}, expose: { open: true } }).exposeOpen, true);
  assert.equal(readState({ toolbar: { linkState: 'weird' } }).link, 'live');
  assert.equal(readState({ toolbar: {}, sidebar: { collapsed: false } }).sidebarOpen, true);
  assert.equal(readState({ toolbar: { bufferCount: NaN } }).bufferCount, 0);
});

test('changes in one frame are one state message, and only when something changed', async () => {
  const h = recorder();
  const f = frames();
  const { manager, set } = fakePage();
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  b.attach(manager);
  await tick();
  assert.equal(h.msgs.length, 1);
  // Three changes before the frame: one message with all three.
  set({ copyMode: true });
  set({ bufferCount: 2 });
  set({ previewCount: 1, previewHidden: true });
  assert.equal(f.size, 1, 'one frame scheduled for the lot');
  f.run();
  assert.equal(h.msgs.length, 2);
  assert.deepEqual(h.msgs[1], {
    type: 'state',
    state: { copyMode: true, bufferCount: 2, sidebarOpen: false, toolsOpen: false, previewCount: 1, previewHidden: true, link: 'live', panel: null, statusOpen: false, inputTarget: 'none', exposeOpen: false, workQueueOpen: false, lastUsedOpen: false, sidebarSection: null, reconnecting: false, pinnedBarFrame: null, sidebarFrame: null },
  });
  // A render that changed nothing the host sees (the activity spinner) schedules nothing.
  set({ activity: 5 });
  assert.equal(f.size, 0);
  // A change and its undo inside one frame: nothing new to say.
  set({ toolsOpen: true });
  set({ toolsOpen: false });
  f.run();
  assert.equal(h.msgs.length, 2);
});

test('state follows a change whatever made it: command, page button, server', async () => {
  const h = recorder();
  const f = frames();
  const { manager, set } = fakePage();
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  b.attach(manager);
  await tick();
  b.command('toggleSidebar');            // the host
  f.run();
  assert.equal(h.msgs.at(-1).state.sidebarOpen, true);
  manager.toggleCopyMode();              // the page's own NORMAL/COPY pill (or ⌃⌥[)
  f.run();
  assert.equal(h.msgs.at(-1).state.copyMode, true);
  set({ linkState: 'lost' });            // the server went quiet
  f.run();
  assert.equal(h.msgs.at(-1).state.link, 'lost');
  set({ collapsed: true });              // ⌃⌥W
  f.run();
  assert.equal(h.msgs.at(-1).state.sidebarOpen, false);
  assert.deepEqual(h.msgs.map((m) => m.type), ['hello', 'state', 'state', 'state', 'state']);
});

test('no state message goes before hello', () => {
  const h = recorder();
  const f = frames();
  const { manager, set } = fakePage({ updateComplete: new Promise(() => {}) });
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  b.attach(manager);
  set({ copyMode: true });
  f.run();
  assert.equal(h.msgs.length, 0);
});

test('a toolbar without updateComplete announces at once', () => {
  const h = recorder();
  const { manager } = fakePage({ updateComplete: undefined });
  createHostBridge({ handler: h, schedule: frames().schedule }).attach(manager);
  assert.equal(h.msgs[0].type, 'hello');
});

test('a host whose postMessage throws does not break the page', async () => {
  const { manager, set } = fakePage();
  const f = frames();
  const b = createHostBridge({ handler: { postMessage() { throw new Error('gone'); } }, schedule: f.schedule });
  b.attach(manager);
  await tick();
  set({ copyMode: true });
  assert.doesNotThrow(() => f.run());
  assert.equal(b.command('toggleTools'), true);
});

// ---- profile changes ---------------------------------------------------------------

test('setProfile replaces the profile live and returns true', () => {
  const root = fakeRoot();
  const { manager, toolbar } = fakePage();
  const b = createHostBridge({ handler: recorder(), root, schedule: frames().schedule, init: { v: 1, profile: { toolbar: 'recents', hostControls: ['mode'], insets: { right: 84 } } } });
  b.attach(manager);
  assert.equal(b.setProfile({ toolbar: 'full' }), true);
  assert.deepEqual(toolbar.hostProfile.hostControls, [], 'missing fields go back to their defaults');
  assert.equal(toolbar.hostProfile.toolbar, 'full');
  assert.equal(root.vars['--ttg-host-inset-right'], '0px');
  assert.equal(b.setProfile({ toolbar: 'recents', hostControls: ['status', 'sidebar'] }), true);
  assert.deepEqual(toolbar.hostProfile.hostControls, ['status', 'sidebar']);
  assert.equal(b.setProfile('recents'), false);
  assert.equal(b.setProfile(null), false);
  assert.equal(toolbar.hostProfile.toolbar, 'recents', 'a rejected profile changes nothing');
});

test('setProfile before the page is up is applied when it comes up', () => {
  const { manager, toolbar } = fakePage();
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  assert.equal(b.setProfile({ toolbar: 'recents' }), true);
  b.attach(manager);
  assert.equal(toolbar.hostProfile.toolbar, 'recents');
});

test('the installed global drives the same bridge', async () => {
  const h = recorder();
  const win = { webkit: { messageHandlers: { tmuxToGoHost: h } }, document: { documentElement: fakeRoot() } };
  const bridge = installHostBridge(win);
  const { manager, toolbar } = fakePage();
  bridge.attach(manager);
  await tick();
  assert.equal(h.msgs[0].type, 'hello');
  assert.equal(win.tmuxToGoHost.command('toggleTools'), true);
  assert.equal(toolbar.toolsOpen, true);
  assert.equal(win.tmuxToGoHost.command('nope'), false);
  assert.equal(win.tmuxToGoHost.setProfile({ toolbar: 'recents' }), true);
  assert.equal(toolbar.hostProfile.toolbar, 'recents');
  assert.equal(win.tmuxToGoHost.getState().toolsOpen, true);
  // The real scheduler: the state arrives within a frame or the fallback timer.
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(h.msgs.at(-1).type, 'state');
  assert.equal(h.msgs.at(-1).state.toolsOpen, true);
});

// ---- profile echo (feature profileEcho) -----------------------------------------

const MESSY = {
  toolbar: 'compact', hostControls: ['tools', 'bogus', 'tools'], insets: { top: -3, left: 'x', right: 12.5 },
  panelRegion: { x: 0, y: 0, width: -1, height: 9 }, hinge: { x: 0, y: 466, width: 669, height: 10 },
  blocked: [{ x: 382, y: 0, width: 84, height: 82 }, { x: 1, y: 2, width: 0, height: 5 }, 'no', null, { x: 'a', y: 0, width: 1, height: 1 }],
  device: 'Fold', v: 9,
};
const MESSY_APPLIED = {
  toolbar: 'full', hostControls: ['tools'], insets: { top: 0, right: 12.5, bottom: 0, left: 0 },
  panelRegion: null, hinge: { x: 0, y: 466, width: 669, height: 10 },
  blocked: [{ x: 382, y: 0, width: 84, height: 82 }],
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
};

test('blocked: valid rectangles with a size are kept, in order, at most MAX_BLOCKED', () => {
  assert.deepEqual(normalizeProfile({}).blocked, []);
  assert.deepEqual(normalizeProfile({ blocked: 'x' }).blocked, []);
  assert.deepEqual(normalizeProfile({ blocked: { x: 0, y: 0, width: 5, height: 5 } }).blocked, [], 'not an array');
  assert.deepEqual(normalizeProfile(MESSY).blocked, [{ x: 382, y: 0, width: 84, height: 82 }]);
  // Kept as sent (negative origin, past the viewport): clipping is the layout's.
  assert.deepEqual(normalizeProfile({ blocked: [{ x: -5, y: 9000, width: 10, height: 10, extra: 1 }] }).blocked,
    [{ x: -5, y: 9000, width: 10, height: 10 }]);
  const many = Array.from({ length: 12 }, (_, i) => ({ x: i, y: 0, width: 1, height: 1 }));
  const kept = normalizeProfile({ blocked: [{ x: 0, y: 0, width: -1, height: 1 }, ...many] }).blocked;
  assert.equal(MAX_BLOCKED, 8);
  assert.equal(kept.length, 8);
  assert.deepEqual(kept.map((r) => r.x), [0, 1, 2, 3, 4, 5, 6, 7], 'the first eight valid ones');
  assert.deepEqual(DEFAULT_PROFILE.blocked, []);
});

test('hello carries the applied init profile; getProfile returns it as a copy', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile: MESSY } });
  b.attach(manager);
  await tick();
  assert.deepEqual(h.msgs[0].profile, MESSY_APPLIED);
  assert.deepEqual(b.getProfile(), MESSY_APPLIED);
  const got = b.getProfile();
  got.blocked.push({ x: 0, y: 0, width: 1, height: 1 });
  got.insets.top = 99;
  assert.deepEqual(b.getProfile(), MESSY_APPLIED, 'changing the copy changes nothing');
  assert.ok(h.msgs[0].features.includes('profileEcho'));
});

test('every setProfile is echoed with what was applied, after hello and never before it', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  assert.equal(b.setProfile({ toolbar: 'recents' }), true);
  assert.equal(h.msgs.length, 0, 'before the page is up: nothing (hello will carry it)');
  b.attach(manager);
  await tick();
  assert.equal(h.msgs.length, 1);
  assert.equal(h.msgs[0].profile.toolbar, 'recents');
  assert.equal(b.setProfile(MESSY), true);
  assert.equal(h.msgs.length, 2, 'the echo is posted at once');
  assert.deepEqual(h.msgs[1], { type: 'profile', profile: MESSY_APPLIED, layout: null });
  b.setProfile({});
  assert.deepEqual(h.msgs[2].profile, { ...MESSY_APPLIED, toolbar: 'full', hostControls: [], insets: { top: 0, right: 0, bottom: 0, left: 0 }, hinge: null, blocked: [] });
  assert.equal(b.setProfile('nope'), false);
  assert.equal(h.msgs.length, 3, 'a refused profile is not echoed');
  b.setProfile({});
  assert.equal(h.msgs.length, 4, 'echoed even when nothing changed: one per setProfile');
});

// A fake window for the real panel host (panel-host.js), sized like the closed fold.
function hostWin(width = 466, height = 562) {
  const vars = {};
  const attrs = {};
  return {
    vars, attrs, innerWidth: width, innerHeight: height,
    document: {
      body: { appendChild() {} },
      createElement: (tag) => ({ tag }),
      documentElement: {
        style: { setProperty: (k, v) => { vars[k] = v; }, removeProperty: (k) => { delete vars[k]; } },
        setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; },
      },
    },
    addEventListener() {},
  };
}

test('with the panel host: hello and the profile message carry the layout the page computed', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const win = hostWin();
  const b = createHostBridge({ handler: h, schedule: frames().schedule, panels: createPanelHost({ win }) });
  b.attach(manager);
  await tick();
  assert.deepEqual(h.msgs[0].layout, {
    viewport: { width: 466, height: 562 },
    toolbar: { x: 0, y: 0, width: 466, height: 44 },
    terminal: { x: 0, y: 44, width: 466, height: 518 },
    panel: null, hinge: null, blocked: [],
  });
  b.setProfile({ toolbar: 'recents', blocked: [{ x: 382, y: -10, width: 120, height: 92 }] });
  const m = h.msgs.at(-1);
  assert.equal(m.type, 'profile');
  assert.deepEqual(m.profile.blocked, [{ x: 382, y: -10, width: 120, height: 92 }], 'the profile keeps what was sent');
  assert.deepEqual(m.layout.blocked, [{ x: 382, y: 0, width: 84, height: 82, toolbar: 'beside', terminal: 'top' }], 'the layout has it clipped');
  assert.deepEqual(m.layout.toolbar, { x: 0, y: 0, width: 382, height: 82 });
  assert.deepEqual(m.layout.terminal, { x: 0, y: 82, width: 466, height: 480 });
  assert.deepEqual(b.getLayout(), m.layout);
  assert.deepEqual(h.msgs[0].features, [...FEATURES]);
});

test('a relayout for a resize echoes the new viewport once, marked viewport, acknowledging nothing new', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const win = hostWin(466, 642);
  const listeners = {};
  win.addEventListener = (t, fn) => { (listeners[t] ||= []).push(fn); };
  const fire = (t) => { for (const fn of listeners[t] || []) fn({}); };
  const b = createHostBridge({ handler: h, schedule: frames().schedule, panels: createPanelHost({ win }) });
  b.attach(manager);
  await tick();
  b.setProfile({ toolbar: 'recents' });
  const n = h.msgs.length;
  assert.deepEqual(h.msgs.at(-1).layout.viewport, { width: 466, height: 642 });
  fire('resize');                                          // the same size: nothing to tell
  assert.equal(h.msgs.length, n);
  win.innerHeight = 678;                                   // the web view grew (hello's placement)
  fire('resize');
  const m = h.msgs.at(-1);
  assert.equal(h.msgs.length, n + 1);
  assert.equal(m.type, 'profile');
  assert.equal(m.reason, 'viewport');
  assert.equal(m.rev, undefined, 'no view applied: no rev');
  assert.deepEqual(m.layout.viewport, { width: 466, height: 678 });
  assert.deepEqual(m.profile, b.getProfile(), 'the profile already applied');
  fire('resize');
  assert.equal(h.msgs.length, n + 1, 'once per viewport');
});

// ---- statusOpen (feature statusOpen) ---------------------------------------------

test('state.statusOpen follows the status menu by every route, coalesced and never repeated', async () => {
  const h = recorder();
  const f = frames();
  const { manager, toolbar, set } = fakePage({
    // The real toolbar's _toggleLinkMenu flips the reactive linkMenuOpen; Lit then
    // runs updated() with it in the changed set.
    _toggleLinkMenu() { set({ linkMenuOpen: !this.linkMenuOpen }); },
  });
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  b.attach(manager);
  await tick();
  assert.equal(h.msgs[0].state.statusOpen, false);
  const states = () => h.msgs.filter((m) => m.type === 'state').map((m) => m.state.statusOpen);

  assert.equal(b.command('openStatus'), true);           // the openStatus command
  f.run();
  assert.deepEqual(states(), [true]);
  assert.equal(b.getState().statusOpen, true);
  set({ linkMenuOpen: false });                          // a tap outside it (the backdrop)
  f.run();
  assert.deepEqual(states(), [true, false]);
  toolbar._toggleLinkMenu();                             // the page's own gear
  f.run();
  assert.deepEqual(states(), [true, false, true]);
  toolbar._toggleLinkMenu();                             // …and the gear again
  f.run();
  assert.deepEqual(states(), [true, false, true, false]);
  // Open and closed within one frame: nothing changed, nothing sent.
  b.command('openStatus'); b.command('openStatus');
  assert.equal(f.size, 1, 'one message scheduled for the frame');
  f.run();
  assert.deepEqual(states(), [true, false, true, false]);
  // A re-render that did not touch it sends nothing.
  set({ activity: 3 });
  f.run();
  assert.deepEqual(states(), [true, false, true, false]);
  assert.ok(h.msgs[0].features.includes('statusOpen'));
});

// ---- sidebarMode -----------------------------------------------------------------

test('pins: only floating or saved, saved by default and for anything else', () => {
  assert.equal(normalizeProfile({}).pins, 'saved');
  assert.equal(normalizeProfile({ pins: 'floating' }).pins, 'floating');
  for (const v of ['Floating', 'mount', 1, true, null, {}]) assert.equal(normalizeProfile({ pins: v }).pins, 'saved', String(v));
  assert.equal(DEFAULT_PROFILE.pins, 'saved');
});

test('sidebar: only floating or saved, saved by default and for anything else', () => {
  assert.equal(normalizeProfile({}).sidebar, 'saved');
  assert.equal(normalizeProfile({ sidebar: 'floating' }).sidebar, 'floating');
  for (const v of ['Floating', 'mount', 1, true, null, {}]) assert.equal(normalizeProfile({ sidebar: v }).sidebar, 'saved', String(v));
  assert.equal(DEFAULT_PROFILE.sidebar, 'saved');
});

test('the profile reaches the sidebar too, on attach and on every setProfile, and is echoed', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile: { hostControls: ['sidebar'], sidebar: 'floating' } } });
  b.attach(manager);
  await tick();
  assert.equal(manager.sidebar.hostProfile.sidebar, 'floating');
  assert.ok(h.msgs[0].features.includes('sidebarMode'));
  assert.equal(h.msgs[0].profile.sidebar, 'floating');
  b.setProfile({ hostControls: ['sidebar'] });
  assert.equal(manager.sidebar.hostProfile.sidebar, 'saved', 'field gone: the sidebar is told, so the saved settings apply again');
  assert.equal(h.msgs.at(-1).profile.sidebar, 'saved');
});

// ---- settings (feature `settings`) -------------------------------------------------

import { createSettings } from '../resources/js/settings-registry.js';
import { exposeGroup } from '../resources/js/settings/expose.js';
import { SETTINGS_COMMANDS, OPEN_SETTINGS_FEATURE, NETWORK_PATH_FEATURE } from '../resources/js/host-bridge.js';

function settingsStore(init = {}) {
  const state = JSON.parse(JSON.stringify(init));
  const writes = [];
  return {
    state, writes,
    section(name) { return state[name] && typeof state[name] === 'object' ? state[name] : {}; },
    patchSection(name, partial) { writes.push({ [name]: partial }); state[name] = { ...this.section(name), ...partial }; return true; },
  };
}
const OTHER_GROUP = { id: 'zz', label: 'Other', entries: () => [
  { id: 'zz.on', label: 'On', kind: 'toggle', scope: 'device', read: () => false, write: () => true },
  { id: 'zz.go', label: 'Go', kind: 'action', scope: 'device', run: () => true },
] };
const settingsPage = (init) => {
  const stateStore = settingsStore(init);
  const reg = createSettings({ groups: [exposeGroup, OTHER_GROUP], deps: { stateStore } });
  const f = frames();
  const h = recorder();
  const page = fakePage();
  page.manager.expose = { open: false, hostSettings: null };
  const b = createHostBridge({ handler: h, schedule: f.schedule, settings: reg });
  return { stateStore, reg, f, h, b, ...page };
};
const settingsMsgs = (h) => h.msgs.filter((m) => m.type === 'settings');

test('settings: hello lists the feature and the two commands after the others; without a registry it is as before', async () => {
  const { h, b, manager } = settingsPage();
  b.attach(manager);
  await tick();
  assert.deepEqual(h.msgs[0].commands, [...COMMANDS, 'setSetting', 'runAction']);
  assert.deepEqual([...SETTINGS_COMMANDS], ['setSetting', 'runAction']);
  assert.deepEqual(h.msgs[0].features.slice(-3), ['settings', 'openSettings', 'hostHandles']);
  assert.equal(OPEN_SETTINGS_FEATURE, 'openSettings');
  assert.deepEqual(h.msgs[0].profile.hostSettings, []);
  const plain = recorder();
  const b2 = createHostBridge({ handler: plain, schedule: frames().schedule });
  b2.attach(fakePage().manager);
  await tick();
  assert.deepEqual(plain.msgs[0].commands, [...COMMANDS]);
  assert.equal(plain.msgs[0].features.includes('settings'), false);
  assert.equal(plain.msgs[0].features.includes('openSettings'), false);
  assert.equal(b2.openSettings('expose'), false);
  assert.equal('hostSettings' in plain.msgs[0].profile, false);
  assert.equal(b2.command('setSetting', { id: 'expose.grid', value: 2 }), false);
  assert.equal(b2.getSettings(), null);
});

test('settings: a settings message follows hello at once, and getSettings equals it', async () => {
  const { h, b, manager } = settingsPage({ expose: { grid: 2 } });
  b.attach(manager);
  assert.equal(settingsMsgs(h).length, 0, 'nothing before hello');
  await tick();
  assert.equal(h.msgs[0].type, 'hello');
  assert.equal(h.msgs[1].type, 'settings');
  const snap = h.msgs[1].settings;
  assert.equal(snap.rev, 0);
  assert.equal(snap.current, 'terminal');
  assert.deepEqual(snap.groups, [{ id: 'expose', label: 'Exposé' }, { id: 'zz', label: 'Other' }]);
  assert.equal(snap.entries.find((e) => e.id === 'expose.grid').value, 2);
  assert.deepEqual(b.getSettings(), snap);
  const copy = b.getSettings();
  copy.entries.length = 0;
  assert.equal(b.getSettings().entries.length, 11, 'a copy');
});

test('settings: setSetting writes through the registry, answers, and is pushed once on the next frame', async () => {
  const { h, f, b, manager, stateStore } = settingsPage();
  b.attach(manager);
  await tick();
  f.run();
  const n0 = settingsMsgs(h).length;
  assert.equal(b.command('setSetting', { id: 'expose.grid', value: 2 }), true);
  assert.equal(b.command('setSetting', { id: 'expose.sort', value: 'recent' }), true);
  assert.deepEqual(stateStore.writes, [{ expose: { grid: 2 } }, { expose: { sort: 'recent' } }]);
  assert.equal(settingsMsgs(h).length, n0, 'not synchronously');
  f.run();
  assert.equal(settingsMsgs(h).length, n0 + 1, 'one message for the two changes in one frame');
  const last = settingsMsgs(h).at(-1).settings;
  assert.equal(last.rev, 1);
  assert.equal(last.entries.find((e) => e.id === 'expose.grid').value, 2);
  assert.equal(last.entries.find((e) => e.id === 'expose.sort').value, 'recent');
  assert.equal(b.command('setSetting', { id: 'expose.grid', value: 2 }), true, 'the same value again: true');
  f.run();
  assert.equal(settingsMsgs(h).length, n0 + 1, 'and no message: nothing changed');
});

test('settings: bad ids, values and shapes answer false; before the page is up too', async () => {
  const { b, manager, stateStore } = settingsPage();
  assert.equal(b.command('setSetting', { id: 'expose.grid', value: 2 }), false, 'before attach');
  b.attach(manager);
  await tick();
  for (const a of [{ id: 'expose.nope', value: 1 }, { id: 'expose.grid', value: 4 }, { id: 'expose.grid', value: '2' },
    { id: 'zz.go', value: true }, { value: 2 }, 'expose.grid', null, undefined, ['expose.grid', 2]]) {
    assert.equal(b.command('setSetting', a), false, JSON.stringify(a));
  }
  assert.equal(stateStore.writes.length, 0);
});

test('settings: a read-only server refuses the host a shared write; the page itself is not refused', async () => {
  const { b, manager, reg, stateStore } = settingsPage();
  manager.readOnly = true;
  b.attach(manager);
  await tick();
  assert.equal(b.command('setSetting', { id: 'expose.grid', value: 2 }), false);
  assert.equal(b.command('setSetting', { id: 'zz.on', value: true }), true, 'a device setting is this browser\'s own');
  assert.equal(reg.set('expose.grid', 2), true, 'the page\'s own button keeps its local copy, as before');
  assert.deepEqual(stateStore.writes, [{ expose: { grid: 2 } }]);
});

test('settings: runAction runs an action by id; anything else is false', async () => {
  const { b, manager } = settingsPage();
  b.attach(manager);
  await tick();
  assert.equal(b.command('runAction', 'zz.go'), true);
  assert.equal(b.command('runAction', { id: 'zz.go' }), true);
  assert.equal(b.command('runAction', 'zz.on'), false);
  assert.equal(b.command('runAction', 'nope'), false);
  assert.equal(b.command('runAction', 3), false);
});

test('settings: a change by another route (another browser, via the store) is pushed', async () => {
  const { h, f, b, manager, reg, stateStore } = settingsPage();
  b.attach(manager);
  await tick();
  f.run();
  const n0 = settingsMsgs(h).length;
  stateStore.state.expose = { statusFilter: 'attention' };   // a remote blob adopted
  reg.notify();                                               // the store's subscription
  f.run();
  assert.equal(settingsMsgs(h).length, n0 + 1);
  assert.equal(settingsMsgs(h).at(-1).settings.entries[0].value, 'attention');
  // A toolbar re-render (a tmux reply) checks too, whatever changed.
  stateStore.state.expose.sort = 'recent';
  manager.toolbar.onHostUpdate(new Map([['activity', 1]]));
  f.run();
  assert.equal(settingsMsgs(h).length, n0 + 2);
});

test('settings: current follows Exposé opening, pushed', async () => {
  const { h, f, b, manager, reg } = settingsPage();
  b.attach(manager);
  await tick();
  manager.expose.open = true;
  reg.notify();
  f.run();
  assert.equal(settingsMsgs(h).at(-1).settings.current, 'expose');
  assert.equal(b.getSettings().current, 'expose');
});

test('settings: the page route (settings.set, what Exposé\'s buttons call) and setSetting give the same write and the same push', async () => {
  const run = async (how) => {
    const p = settingsPage();
    p.b.attach(p.manager);
    await tick();
    p.f.run();
    const n0 = p.h.msgs.length;
    for (const [id, value] of [['expose.statusFilter', 'idle'], ['expose.searchBuffers', true], ['expose.grid', 2], ['expose.sort', 'recent']]) {
      assert.equal(how(p, id, value), true);
      p.f.run();
    }
    return { writes: p.stateStore.writes, pushed: p.h.msgs.slice(n0) };
  };
  const page = await run((p, id, value) => p.reg.set(id, value));
  const host = await run((p, id, value) => p.b.command('setSetting', { id, value }));
  assert.deepEqual(host, page);
  assert.equal(page.pushed.length, 4);
});

test('hostSettings: only the registry\'s groups, each once, in its order; echoed; reaches Exposé', async () => {
  const { h, b, manager } = settingsPage();
  b.attach(manager);
  await tick();
  assert.deepEqual(manager.expose.hostSettings, []);
  b.setProfile({ hostSettings: ['zz', 'nope', 'expose', 'expose', 3] });
  assert.deepEqual(h.msgs.at(-1).profile.hostSettings, ['expose', 'zz']);
  assert.deepEqual(b.getProfile().hostSettings, ['expose', 'zz']);
  assert.deepEqual(manager.expose.hostSettings, ['expose', 'zz']);
  for (const bad of ['expose', null, {}, 5]) {
    b.setProfile({ hostSettings: bad });
    assert.deepEqual(b.getProfile().hostSettings, [], JSON.stringify(bad));
  }
  b.setProfile({});
  assert.deepEqual(manager.expose.hostSettings, [], 'left out: nothing taken over');
  assert.deepEqual(normalizeProfile({ hostSettings: ['expose'] }, ['expose']).hostSettings, ['expose']);
  assert.equal('hostSettings' in normalizeProfile({ hostSettings: ['expose'] }), false, 'no registry, no field');
});

test('hostSettings in the init profile applies from attach and is in hello', async () => {
  const stateStore = settingsStore();
  const reg = createSettings({ groups: [exposeGroup], deps: { stateStore } });
  const h = recorder();
  const { manager } = fakePage();
  manager.expose = { open: false };
  const b = createHostBridge({ handler: h, schedule: frames().schedule, settings: reg, init: { v: 1, profile: { hostSettings: ['expose'] } } });
  b.attach(manager);
  await tick();
  assert.deepEqual(manager.expose.hostSettings, ['expose']);
  assert.deepEqual(h.msgs[0].profile.hostSettings, ['expose']);
});

// ---- theme (feature `theme`) ----------------------------------------------------

import { THEME_FEATURE } from '../resources/js/host-bridge.js';
import { themeEcho } from '../resources/js/term-theme.js';

const themePage = (start = 'soft') => {
  const h = recorder();
  const f = frames();
  let current = start;
  const b = createHostBridge({ handler: h, schedule: f.schedule, theme: () => themeEcho(current) });
  const page = fakePage();
  const looks = { n: 0 };
  page.manager._applyLook = () => { looks.n++; };
  return { h, f, b, ...page, looks, setTheme: (n) => { current = n; } };
};
const themeMsgs = (h) => h.msgs.filter((m) => m.type === 'theme');

test('theme: hello lists the feature and carries the applied theme; without a source it is as before', async () => {
  const { h, b, manager } = themePage('linen');
  b.attach(manager);
  await tick();
  assert.equal(THEME_FEATURE, 'theme');
  assert.ok(h.msgs[0].features.includes('theme'));
  assert.deepEqual(h.msgs[0].theme, themeEcho('linen'));
  assert.equal(h.msgs[0].theme.dark, false);
  assert.equal(themeMsgs(h).length, 0, 'hello carries the first; no theme message with it');
  const plain = recorder();
  const b2 = createHostBridge({ handler: plain, schedule: frames().schedule });
  b2.attach(fakePage().manager);
  await tick();
  assert.equal(plain.msgs[0].features.includes('theme'), false);
  assert.equal('theme' in plain.msgs[0], false);
});

test('theme: a change is pushed once on the next frame; no change sends nothing; nothing before hello', async () => {
  const { h, f, b, manager, setTheme } = themePage();
  setTheme('classic');
  b.themeChanged();
  b.attach(manager);
  await tick();
  f.run();
  assert.equal(h.msgs[0].theme.name, 'classic');
  assert.equal(themeMsgs(h).length, 0);
  setTheme('cream');
  b.themeChanged(); b.themeChanged();
  f.run();
  assert.equal(themeMsgs(h).length, 1);
  assert.deepEqual(themeMsgs(h)[0].theme, themeEcho('cream'));
  b.themeChanged();
  f.run();
  assert.equal(themeMsgs(h).length, 1, 'same theme: nothing');
  setTheme('soft');
  b.themeChanged();
  f.run();
  assert.equal(themeMsgs(h).at(-1).theme.dark, true);
  assert.equal(themeMsgs(h).length, 2);
});

test('theme: a theme stored by another tab is applied through the manager, then pushed', async () => {
  const { h, f, b, manager, setTheme, looks } = themePage();
  b.attach(manager);
  await tick();
  setTheme('parchment');
  b.themeStoredElsewhere();
  assert.equal(looks.n, 1);
  f.run();
  assert.equal(themeMsgs(h).at(-1).theme.name, 'parchment');
});

test('theme: the installed bridge reads this browser\'s stored theme and follows the look and storage events', async () => {
  const h = recorder();
  const store = new Map([['tmuxtogo-appearance', 'light'], ['tmuxtogo-theme-light', 'light']]);
  const listeners = {};
  const win = {
    webkit: { messageHandlers: { tmuxToGoHost: h } }, document: { documentElement: fakeRoot() },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
  };
  const bridge = installHostBridge(win);
  const { manager } = fakePage();
  let looks = 0;
  manager._applyLook = () => { looks++; };
  bridge.attach(manager);
  await tick();
  assert.equal(h.msgs[0].theme.name, 'light');
  store.set('tmuxtogo-appearance', 'dark'); store.set('tmuxtogo-theme-dark', 'classic');
  listeners['tmuxtogo-look'].forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(h.msgs.filter((m) => m.type === 'theme').at(-1).theme.name, 'classic');
  store.set('tmuxtogo-appearance', 'light'); store.set('tmuxtogo-theme-light', 'linen');
  listeners.storage.forEach((fn) => fn({ key: 'tmuxtogo-font-size' }));
  assert.equal(looks, 0, 'another key: not applied');
  listeners.storage.forEach((fn) => fn({ key: 'tmuxtogo-theme-light' }));
  assert.equal(looks, 1);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(h.msgs.filter((m) => m.type === 'theme').at(-1).theme.name, 'linen');
});

test('theme: the installed bridge reports the theme the page applied, not one merely stored', async () => {
  const h = recorder();
  const root = { ...fakeRoot(), dataset: { termTheme: 'classic' } };
  const win = {
    webkit: { messageHandlers: { tmuxToGoHost: h } }, document: { documentElement: root },
    localStorage: { getItem: () => 'light', setItem() {}, removeItem() {} },
  };
  const bridge = installHostBridge(win);
  bridge.attach(fakePage().manager);
  await tick();
  assert.equal(h.msgs[0].theme.name, 'classic');
});

test('openSettings: posted only for a group the host draws, after hello; false otherwise', async () => {
  const { h, b, manager } = settingsPage();
  assert.equal(b.openSettings('expose'), false, 'before hello');
  b.attach(manager);
  await tick();
  const sent = () => h.msgs.filter((m) => m.type === 'openSettings');
  assert.equal(b.openSettings('expose'), false, 'expose not in hostSettings');
  assert.equal(sent().length, 0);
  b.setProfile({ hostSettings: ['expose'] });
  assert.equal(b.openSettings('expose'), true);
  assert.deepEqual(sent(), [{ type: 'openSettings', group: 'expose' }]);
  assert.equal(b.openSettings('zz'), false, 'a known group the host does not draw');
  for (const bad of [undefined, null, 7, {}, 'nope']) assert.equal(b.openSettings(bad), false);
  assert.equal(sent().length, 1);
  b.setProfile({});
  assert.equal(b.openSettings('expose'), false, 'given back');
});

// ---- views (feature views) -------------------------------------------------------

import { VIEWS_FEATURE, VIEW_RETURN_FEATURE } from '../resources/js/host-bridge.js';

test('views: hello.view and the feature, state.views, profile.focusView — only with a views source', async () => {
  const h = recorder();
  const { manager, set } = fakePage();
  manager.viewId = 'b';
  let counts = { view: 'b', windows: 4, free: 2, views: 2 };
  manager.viewsState = () => counts;
  const f = frames();
  const b = createHostBridge({ handler: h, schedule: f.schedule, views: (m) => m.viewsState(), init: { profile: { focusView: true } } });
  b.attach(manager);
  await tick();
  const hello = h.msgs[0];
  assert.equal(VIEWS_FEATURE, 'views');
  assert.ok(hello.features.includes('views'));
  assert.equal(VIEW_RETURN_FEATURE, 'viewReturn');
  assert.ok(hello.features.includes('viewReturn'), 'a returning view checks the other views (with views)');
  assert.ok(hello.features.includes('viewAway') && hello.features.includes('viewSwap'), 'away and swap (with views)');
  assert.ok(hello.commands.includes('setAway') && hello.commands.includes('viewsAway'));
  assert.equal(hello.bridge, 2, 'additive: still bridge 2');
  assert.equal(hello.view, 'b');
  assert.deepEqual(hello.state.views, { view: 'b', windows: 4, free: 2, views: 2 });
  assert.equal(hello.profile.focusView, true);
  // A change of the counts goes out with the next state.
  counts = { view: 'b', windows: 5, free: 3, views: 2 };
  set({ copyMode: true });
  f.run();
  assert.deepEqual(h.msgs.at(-1).state.views, { view: 'b', windows: 5, free: 3, views: 2 });
  assert.deepEqual(b.getState().views, counts);
  // The primary view says null.
  const h2 = recorder();
  const p2 = fakePage();
  p2.manager.viewsState = () => ({ view: null, windows: 1, free: 0, views: 1 });
  createHostBridge({ handler: h2, schedule: frames().schedule, views: (m) => m.viewsState() }).attach(p2.manager);
  await tick();
  assert.equal(h2.msgs[0].view, null);
  assert.equal(h2.msgs[0].profile.focusView, false, 'not said: false');
});

test('views: focusView is posted only when the host said it can, after hello', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule, views: () => null, init: { profile: { focusView: true } } });
  assert.equal(b.focusView('b', '@3'), false, 'before the page is up');
  b.attach(manager);
  await tick();
  assert.equal(b.focusView('b', '@3'), true);
  assert.deepEqual(h.msgs.at(-1), { type: 'focusView', view: 'b', window: '@3' });
  assert.equal(b.focusView(null, '@1'), true);
  assert.deepEqual(h.msgs.at(-1), { type: 'focusView', view: null, window: '@1' }, 'the primary view is null');
  assert.equal(b.focusView('b', ''), false, 'no window');
  b.setProfile({});
  const n = h.msgs.length;
  assert.equal(b.focusView('b', '@3'), false, 'the host no longer says it can');
  assert.equal(h.msgs.length, n);
});

test('views: without a views source nothing changes (no feature, no field, no message)', async () => {
  const h = recorder();
  const { manager } = fakePage();
  manager.viewId = 'b';
  const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { profile: { focusView: true } } });
  b.attach(manager);
  await tick();
  assert.ok(!h.msgs[0].features.includes('views'));
  assert.ok(!h.msgs[0].features.includes('viewReturn'));
  assert.equal('view' in h.msgs[0], false);
  assert.equal('views' in h.msgs[0].state, false);
  assert.equal('focusView' in h.msgs[0].profile, false);
  assert.equal(b.focusView('b', '@3'), false);
});

test('views: the installed bridge answers the page\'s tmuxtogo-focus-view event', async () => {
  const h = recorder();
  const listeners = {};
  const win = {
    webkit: { messageHandlers: { tmuxToGoHost: h } },
    document: { documentElement: fakeRoot() },
    addEventListener: (name, fn) => { listeners[name] = fn; },
    __tmuxToGoHostInit: { v: 1, profile: { focusView: true } },
  };
  const bridge = installHostBridge(win);
  const { manager } = fakePage();
  manager.viewsState = () => ({ view: null, windows: 2, free: 1, views: 2 });
  bridge.attach(manager);
  await tick();
  assert.ok(h.msgs[0].features.includes('views'), 'the real page has a views source');
  let prevented = false;
  listeners['tmuxtogo-focus-view']({ detail: { view: 'b', window: '@3' }, preventDefault: () => { prevented = true; } });
  assert.ok(prevented, 'handled: the page shows no notice');
  assert.deepEqual(h.msgs.at(-1), { type: 'focusView', view: 'b', window: '@3' });
});

// ---- toolbarHidden (profile) --------------------------------------------------------

test('toolbarHidden: only true hides; the tools and the status menu do not open while it is hidden', async () => {
  assert.equal(normalizeProfile({}).toolbarHidden, false);
  assert.equal(normalizeProfile({ toolbarHidden: 'yes' }).toolbarHidden, false);
  assert.equal(normalizeProfile({ toolbarHidden: true }).toolbarHidden, true);
  const h = recorder();
  const { manager, calls } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile: { toolbarHidden: true } } });
  b.attach(manager);
  await tick();
  assert.equal(manager.toolbar.hostProfile.toolbarHidden, true, 'the toolbar is told');
  assert.equal(b.command('toggleTools'), false);
  assert.equal(b.command('openStatus'), false);
  b.setProfile({});
  assert.equal(b.command('toggleTools'), true);
  assert.equal(b.command('openStatus'), true);
  assert.deepEqual(calls, ['toggleTools', 'openStatus'], 'only the calls after it was shown reached the toolbar');
});

// ---- overlayState: setExpose, setPreviewShown, state.exposeOpen ---------------------

// Exposé and the preview as far as the bridge drives them: the real Exposé posts
// tmuxtogo-expose-open, which installHostBridge turns into overlayChanged().
const overlays = (b, { count = 0, hidden = false } = {}) => ({
  expose: {
    open: false, opened: 0, closed: 0,
    openOverlay() { this.open = true; this.opened++; b?.overlayChanged(); },
    closeOverlay() { this.open = false; this.closed++; b?.overlayChanged(); },
  },
  pip: { count, hidden, writes: [], setHidden(v) { this.writes.push(v); this.hidden = !!v; } },
});

test('setExpose opens and closes Exposé explicitly; exposeOpen follows, also when the page closes it', async () => {
  const h = recorder();
  const f = frames();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  Object.assign(manager, overlays(b));
  b.attach(manager);
  await tick();
  assert.ok(h.msgs[0].features.includes('overlayState'));
  assert.equal(h.msgs[0].state.exposeOpen, false);
  assert.equal(b.command('setExpose', true), true);
  assert.equal(manager.expose.open, true);
  f.run();
  assert.equal(h.msgs.at(-1).type, 'state');
  assert.equal(h.msgs.at(-1).state.exposeOpen, true);
  assert.equal(b.command('setExpose', true), true, 'already open: true, nothing done');
  assert.equal(manager.expose.opened, 1);
  // The user closes it in the page (Escape, a pick, a tap on the backdrop).
  manager.expose.closeOverlay();
  f.run();
  assert.equal(h.msgs.at(-1).state.exposeOpen, false);
  assert.equal(b.command('setExpose', false), true, 'already closed');
  assert.equal(manager.expose.closed, 1);
  for (const bad of [undefined, 'true', 1, null, {}]) assert.equal(b.command('setExpose', bad), false);
  assert.equal(b.getState().exposeOpen, false);
});

test('setPreviewShown writes the hidden flag; with nothing pinned showing answers false and changes nothing', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  Object.assign(manager, overlays(b, { count: 0, hidden: false }));
  b.attach(manager);
  await tick();
  assert.equal(b.command('setPreviewShown', true), false, 'nothing pinned: nothing to show');
  assert.equal(b.command('setPreviewShown', false), true, 'nothing pinned: nothing is shown');
  assert.deepEqual(manager.pip.writes, [], 'no change either way');
  manager.pip.count = 2;
  manager.pip.hidden = true;
  assert.equal(b.command('setPreviewShown', true), true);
  assert.equal(manager.pip.hidden, false);
  assert.equal(b.command('setPreviewShown', false), true);
  assert.equal(manager.pip.hidden, true);
  assert.deepEqual(manager.pip.writes, [false, true]);
  for (const bad of [undefined, 'yes', 0]) assert.equal(b.command('setPreviewShown', bad), false);
});

test('setPreviewShown in a panel region brings the preview in, and hiding it empties the region', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const shown = [];
  const panels = {
    panel: 'sidebar', echo: null,
    apply() {}, attach() {},
    show(name) { shown.push(name); this.panel = name; return true; },
  };
  const b = createHostBridge({ handler: h, schedule: frames().schedule, panels });
  Object.assign(manager, overlays(b, { count: 1, hidden: false }));
  b.attach(manager);
  await tick();
  assert.equal(b.command('setPreviewShown', true), true);
  assert.deepEqual(shown, ['preview']);
  assert.equal(b.command('setPreviewShown', false), true);
  assert.deepEqual(shown, ['preview', 'none']);
  assert.equal(manager.pip.hidden, true);
});

// ---- lastUsedOverlay: setLastUsed, state.lastUsedOpen ---------------------------------

// The "Last used" element as far as the bridge drives it (the real one announces
// tmuxtogo-last-used-open, which installHostBridge turns into overlayChanged()).
const lastUsedFake = (b) => ({
  overlayOpen: false, shown: 0,
  showOverlay() { this.overlayOpen = true; this.shown++; b?.overlayChanged(); },
  hide() { this.overlayOpen = false; b?.overlayChanged(); },
});

test('setLastUsed opens and closes the Last used overlay outside a region; lastUsedOpen follows', async () => {
  const h = recorder();
  const f = frames();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  let made = 0;
  manager.ensureLastUsedPanel = () => { made++; manager.lastUsedPanel ||= lastUsedFake(b); return manager.lastUsedPanel; };
  b.attach(manager);
  await tick();
  assert.ok(h.msgs[0].features.includes('lastUsedOverlay'));
  assert.ok(h.msgs[0].commands.includes('setLastUsed'));
  assert.equal(h.msgs[0].state.lastUsedOpen, false);
  assert.equal(b.command('setLastUsed', false), true, 'closed already: true, nothing made');
  assert.equal(made, 0);
  assert.equal(b.command('setLastUsed', true), true);
  f.run();
  assert.equal(h.msgs.at(-1).state.lastUsedOpen, true);
  // A pick (or Escape, or a tap outside) closes it in the page: state follows.
  manager.lastUsedPanel.hide();
  f.run();
  assert.equal(h.msgs.at(-1).state.lastUsedOpen, false);
  b.command('setLastUsed', true);
  assert.equal(b.command('setLastUsed', false), true);
  assert.equal(manager.lastUsedPanel.overlayOpen, false);
  for (const bad of [undefined, 'true', 1]) assert.equal(b.command('setLastUsed', bad), false);
});

test('setLastUsed answers false in a panel region (showPanel lastUsed is the way there) and without the element', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const panels = { panel: 'none', echo: null, apply() {}, attach() {}, show() { return true; } };
  const b = createHostBridge({ handler: h, schedule: frames().schedule, panels });
  manager.ensureLastUsedPanel = () => (manager.lastUsedPanel ||= lastUsedFake(b));
  b.attach(manager);
  await tick();
  assert.equal(b.command('setLastUsed', true), false);
  assert.equal(manager.lastUsedPanel, undefined, 'nothing made');
  panels.panel = null;   // the region gone
  assert.equal(b.command('setLastUsed', true), true);
  const plain = fakePage();
  const b2 = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  b2.attach(plain.manager);
  assert.equal(b2.command('setLastUsed', true), false, 'a page without the element');
});

test('panelOverlay: only true; applied and echoed', () => {
  assert.equal(normalizeProfile({}).panelOverlay, false);
  assert.equal(normalizeProfile({ panelOverlay: 1 }).panelOverlay, false);
  assert.equal(normalizeProfile({ panelOverlay: true }).panelOverlay, true);
});

test('hostControls: expose and pinned (feature viewControls) are kept once each, in table order', async () => {
  assert.deepEqual(normalizeProfile({ hostControls: ['pinned', 'expose', 'status', 'pinned', 'bogus'] }).hostControls, ['status', 'expose', 'pinned']);
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile: { hostControls: ['pinned', 'expose', 'tools'] } } });
  b.attach(manager);
  await tick();
  assert.ok(h.msgs[0].features.includes('viewControls'));
  assert.deepEqual(h.msgs[0].profile.hostControls, ['tools', 'expose', 'pinned'], 'echoed in table order');
  assert.deepEqual(manager.toolbar.hostProfile.hostControls, ['tools', 'expose', 'pinned'], 'the toolbar is told');
});

// ---- lastUsedStep: the host's quick flip ------------------------------------------

test('lastUsedStep is listed and hands each well-formed step to the manager', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const got = [];
  manager.hostLastUsedStep = (a) => { got.push(a); return a.back !== 1 || !manager.alone; };
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  b.attach(manager);
  await tick();
  assert.ok(h.msgs[0].commands.includes('lastUsedStep'));
  assert.ok(h.msgs[0].features.includes('lastUsedStep'));
  assert.equal(b.command('lastUsedStep', { back: 1 }), true, 'the flip');
  assert.equal(b.command('lastUsedStep', { back: 2 }), true, 'a second tap');
  assert.equal(b.command('lastUsedStep', { back: 'next' }), true);
  assert.equal(b.command('lastUsedStep', { commit: true }), true);
  assert.equal(b.command('lastUsedStep', { cancel: true }), true);
  assert.deepEqual(got, [{ back: 1 }, { back: 2 }, { back: 'next' }, { commit: true }, { cancel: true }]);
  assert.equal(b.command('lastUsedStep', { back: 2, seq: 7 }), true);
  assert.deepEqual(got.pop(), { back: 2, seq: 7 }, 'the generation reaches the manager as sent');
  assert.ok(h.msgs[0].features.includes('lastUsedRevert'), 'the reverted picker is offered');
  assert.equal(b.command('lastUsedStep', { revert: true, seq: 8 }), true, 'the second tap of an open flip');
  assert.deepEqual(got.pop(), { revert: true, seq: 8 });
  manager.alone = true;
  assert.equal(b.command('lastUsedStep', { back: 1 }), false, 'nowhere to go: the manager\'s false');
  for (const bad of [undefined, null, 1, 'next', [1], true]) assert.equal(b.command('lastUsedStep', bad), false, String(bad));
  assert.equal(got.length, 6, 'malformed arguments never reach the manager');
});

test('lastUsedStep: no picker step while a panel region is shown; the flip, commit and cancel still go', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const got = [];
  manager.hostLastUsedStep = (a) => { got.push(a); return true; };
  const panels = { panel: 'sidebar', echo: null, apply() {}, attach() {}, show() { return true; } };
  const b = createHostBridge({ handler: h, schedule: frames().schedule, panels });
  b.attach(manager);
  await tick();
  assert.equal(b.command('lastUsedStep', { back: 2 }), false);
  assert.equal(b.command('lastUsedStep', { back: 'next' }), false);
  assert.equal(b.command('lastUsedStep', { back: 1 }), true);
  assert.equal(b.command('lastUsedStep', { commit: true }), true);
  assert.equal(b.command('lastUsedStep', { cancel: true }), true);
  assert.deepEqual(got, [{ back: 1 }, { commit: true }, { cancel: true }]);
  assert.equal(b.command('lastUsedStep', { revert: true, seq: 3 }), false, 'the reverted picker is a picker step: refused in a region');
  panels.panel = null;
  assert.equal(b.command('lastUsedStep', { back: 2 }), true, 'no region: the picker step goes');
  assert.equal(b.command('lastUsedStep', { revert: true, seq: 3 }), true, 'no region: the reverted picker goes');
  assert.deepEqual(got.pop(), { revert: true, seq: 3 });
  const plain = fakePage();
  const b2 = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  b2.attach(plain.manager);
  assert.equal(b2.command('lastUsedStep', { back: 1 }), false, 'a page without the manager method');
});

test('views: setAway and viewsAway reach the page, only with a views source and good arguments', async () => {
  const calls = [];
  const { manager } = fakePage();
  manager.viewId = 'b';
  manager.setAway = (on) => { calls.push(['away', on]); return true; };
  manager.markViewsAway = (ids) => { calls.push(['views', ids]); return true; };
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, views: () => null });
  b.attach(manager);
  await tick();
  assert.equal(b.command('setAway', true), true);
  assert.equal(b.command('setAway', false), true);
  assert.equal(b.command('setAway', 'yes'), false, 'a boolean only');
  assert.equal(b.command('viewsAway', ['c', null]), true);
  assert.equal(b.command('viewsAway', 'c'), false, 'an array only');
  assert.deepEqual(calls, [['away', true], ['away', false], ['views', ['c', null]]]);
  const p2 = fakePage();
  p2.manager.setAway = () => true;
  const b2 = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  b2.attach(p2.manager);
  await tick();
  assert.equal(b2.command('setAway', true), false, 'no views source: not offered');
});

// ---- view profile ----------------------------------------------------------------

test('hello carries viewProfile, and lists the feature, with or without a registry', async () => {
  const h = recorder();
  const { manager } = fakePage({});
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  b.attach(manager);
  await tick();
  assert.deepEqual(h.msgs[0].viewProfile, { platform: 'desktop', name: 'default', key: 'desktop-default' });
  assert.ok(h.msgs[0].features.includes('viewProfile'));
  assert.ok(FEATURES.includes('viewProfile'));
});

test('hello.viewProfile is the profile the bridge was given, copied', async () => {
  const h = recorder();
  const { manager } = fakePage({});
  const vp = { platform: 'iphone', name: 'work', key: 'iphone-work', seed: 'desktop-default', fromUrl: false };
  const b = createHostBridge({ handler: h, schedule: frames().schedule, vp });
  b.attach(manager);
  await tick();
  assert.deepEqual(h.msgs[0].viewProfile, { platform: 'iphone', name: 'work', key: 'iphone-work' }, 'no seed, no fromUrl on the wire');
  vp.key = 'changed';
  assert.equal(h.msgs[0].viewProfile.key, 'iphone-work');
});

// Last in the file: it loads the page's stateStore singleton, which the theme tests above
// expect to be empty (their stored theme comes from the window's localStorage).
test('theme: a look change from another device of the profile is posted once applied; the stored theme is the profile\'s', async () => {
  const { stateStore } = await import('../resources/js/state-store.js');
  const h = recorder();
  const local = new Map([['tmuxtogo-theme', 'light']]);
  const listeners = {};
  const root = fakeRoot();
  const win = {
    webkit: { messageHandlers: { tmuxToGoHost: h } }, document: { documentElement: root },
    localStorage: { getItem: (k) => (local.has(k) ? local.get(k) : null), setItem: (k, v) => local.set(k, v), removeItem: (k) => local.delete(k) },
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
  };
  stateStore.load({ rev: 1, look: { migrated: 1, 'tmuxtogo-theme': 'classic' } });
  const bridge = installHostBridge(win);
  bridge.attach(fakePage().manager);
  await tick();
  assert.equal(h.msgs[0].theme.name, 'tmuxtogo', 'the profile\'s saved classic is migrated to tmuxtogo, not this window\'s localStorage');
  // Another device picks linen; the page applies it (split-manager _followLook →
  // _applyLook marks <html> and dispatches tmuxtogo-look).
  stateStore.load({ rev: 2, look: { migrated: 1, 'tmuxtogo-theme': 'linen' } });
  root.dataset = { ...(root.dataset || {}), termTheme: 'linen' };
  listeners['tmuxtogo-look'].forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 150));
  const themes = h.msgs.filter((m) => m.type === 'theme');
  assert.equal(themes.length, 1);
  assert.equal(themes[0].theme.name, 'linen');
});

// ---- two-finger swipes (feature twoFingerSwipe) -------------------------------

test('swipes: the profile field turns them on, only `true`, and the manager follows it', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile: { twoFingerSwipe: 'yes' } } });
  b.attach(manager);
  await tick();
  assert.equal(b.getProfile().twoFingerSwipe, false);
  assert.equal(manager.swipeEnabled, false);
  assert.ok(h.msgs[0].features.includes('twoFingerSwipe'));
  b.setProfile({ twoFingerSwipe: true, panelRegion: { x: 0, y: 400, width: 300, height: 300 } });
  assert.equal(manager.swipeEnabled, true);
  assert.deepEqual(manager.swipeRegion, { x: 0, y: 400, width: 300, height: 300 });
  b.setProfile({ twoFingerSwipe: false });
  assert.equal(manager.swipeEnabled, false);
});

test('swipes: a swipe is posted with its direction and where, only when the profile asks', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  assert.equal(b.swipeRequested('left', 'terminal'), false, 'before hello: nothing');
  b.attach(manager);
  await tick();
  assert.equal(b.swipeRequested('left', 'terminal'), false, 'the profile did not ask');
  b.setProfile({ twoFingerSwipe: true });
  const n = h.msgs.length;
  assert.equal(b.swipeRequested('left', 'terminal'), true);
  assert.equal(b.swipeRequested('right', 'panel'), true);
  assert.deepEqual(h.msgs.slice(n), [{ type: 'swipe', dir: 'left', where: 'terminal' }, { type: 'swipe', dir: 'right', where: 'panel' }]);
  assert.equal(b.swipeRequested('up', 'terminal'), false, 'only horizontal swipes go to the host');
  assert.equal(b.swipeRequested('left', 'sidebar'), false);
  assert.equal(h.msgs.length, n + 2);
});

test('tapKeyboard: raiseKeyboard is posted only when the profile asks, after hello', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  assert.equal(b.raiseKeyboardRequested(), false, 'before hello: nothing');
  b.attach(manager);
  await tick();
  assert.ok(h.msgs[0].features.includes('tapKeyboard'));
  assert.equal(h.msgs[0].profile.tapKeyboard, false);
  assert.equal(b.raiseKeyboardRequested(), false, 'the profile did not ask');
  assert.equal(h.msgs.filter((m) => m.type === 'raiseKeyboard').length, 0);
  b.setProfile({ tapKeyboard: true });
  assert.equal(b.getProfile().tapKeyboard, true);
  const n = h.msgs.length;
  assert.equal(b.raiseKeyboardRequested(), true);
  assert.deepEqual(h.msgs.slice(n), [{ type: 'raiseKeyboard' }]);
  b.setProfile({ tapKeyboard: 'yes' });
  assert.equal(b.getProfile().tapKeyboard, false, 'only true turns it on');
});

test('cursorTap: posted only when the profile asks, after hello; the manager follows the flag; getCursorTarget copies', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const target = { cell: { x: 10, y: 20, width: 8, height: 16 }, rects: [{ x: -8, y: 6, width: 44, height: 44 }], accepting: false };
  manager.hostCursorTarget = () => target;
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  assert.equal(b.cursorTapRequested(10, 20), false, 'before hello: nothing');
  b.attach(manager);
  await tick();
  assert.ok(h.msgs[0].features.includes('cursorTap'));
  assert.equal(h.msgs[0].profile.cursorTap, false);
  assert.equal(manager.cursorTapEnabled, false, 'the manager is told the flag (off)');
  assert.equal(b.cursorTapRequested(10, 20), false, 'the profile did not ask');
  b.setProfile({ cursorTap: true });
  assert.equal(b.getProfile().cursorTap, true);
  assert.equal(manager.cursorTapEnabled, true, 'the manager is told the flag (on)');
  const n = h.msgs.length;
  assert.equal(b.cursorTapRequested(12.5, 300), true);
  assert.deepEqual(h.msgs.slice(n), [{ type: 'cursorTap', x: 12.5, y: 300 }]);
  assert.equal(b.cursorTapRequested(NaN, 3), false, 'a point that is no point posts nothing');
  assert.equal(b.cursorTapRequested('1', 3), false);
  const got = b.getCursorTarget();
  assert.deepEqual(got, target);
  assert.notEqual(got, target, 'a copy, never the page\'s own object');
  manager.hostCursorTarget = () => { throw new Error('no terminal'); };
  assert.equal(b.getCursorTarget(), null, 'a failing read is null');
  b.setProfile({ cursorTap: 'yes' });
  assert.equal(b.getProfile().cursorTap, false, 'only true turns it on');
  assert.equal(manager.cursorTapEnabled, false);
});

test('swipes: windowStep asks the manager for the next or previous window', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const steps = [];
  manager.hostWindowStep = (dir) => { steps.push(dir); return dir === 'next' || dir === 'prev'; };
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  b.attach(manager);
  await tick();
  assert.equal(b.command('windowStep', { dir: 'next' }), true);
  assert.equal(b.command('windowStep', { dir: 'prev' }), true);
  assert.equal(b.command('windowStep', { dir: 'sideways' }), false);
  assert.equal(b.command('windowStep', 'next'), false);
  assert.deepEqual(steps, ['next', 'prev', 'sideways']);
  assert.ok(h.msgs[0].commands.includes('windowStep'));
});

test('arrows: windowSwipe asks the manager for the swipe feed\'s next or previous window, whatever the swipe setting', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const steps = [];
  manager.hostWindowSwipe = (dir) => { steps.push(dir); return dir === 'next' || dir === 'prev'; };
  const b = createHostBridge({ handler: h, schedule: frames().schedule });   // twoFingerSwipe off
  b.attach(manager);
  await tick();
  assert.equal(b.getProfile().twoFingerSwipe, false);
  assert.equal(b.command('windowSwipe', { dir: 'next' }), true);
  assert.equal(b.command('windowSwipe', { dir: 'prev' }), true);
  assert.equal(b.command('windowSwipe', { dir: 'up' }), false);
  assert.equal(b.command('windowSwipe', 'next'), false);
  assert.deepEqual(steps, ['next', 'prev', 'up']);
  assert.ok(h.msgs[0].commands.includes('windowSwipe'), 'hello lists it: the host shows its arrows only then');
});

// ---- cornerCover: the system's status cluster over the toolbar row --------------------
test('cornerCover: kept when a rectangle with a size, absent otherwise, and advertised', () => {
  assert.ok(FEATURES.includes('cornerCover'));
  const r = { x: 525, y: 0, width: 144, height: 82 };
  assert.deepEqual(normalizeProfile({ cornerCover: r }).cornerCover, r);
  for (const bad of [undefined, null, 5, {}, { ...r, width: 0 }, { ...r, x: 'a' }]) {
    assert.equal('cornerCover' in normalizeProfile({ cornerCover: bad }), false, JSON.stringify(bad));
  }
  assert.equal('cornerCover' in DEFAULT_PROFILE, false);
});

// ---- panelClear: full screen's cut-outs, for the full-screen panels only ------------------
test('panelClear: rectangles with a size kept (at most MAX_BLOCKED), absent otherwise, and advertised', () => {
  assert.ok(FEATURES.includes('panelClear'));
  const island = { x: 133, y: 11, width: 126, height: 37 };
  assert.deepEqual(normalizeProfile({ panelClear: [island] }).panelClear, [island]);
  assert.deepEqual(normalizeProfile({ panelClear: [island, { ...island, width: 0 }, null, 'x'] }).panelClear, [island]);
  assert.equal(normalizeProfile({ panelClear: Array(12).fill(island) }).panelClear.length, 8);
  for (const bad of [undefined, null, 5, {}, [], [{ ...island, height: 0 }]]) {
    assert.equal('panelClear' in normalizeProfile({ panelClear: bad }), false, JSON.stringify(bad));
  }
  assert.equal('panelClear' in DEFAULT_PROFILE, false);
  // The terminal keeps no reserve for them: `blocked` (what the terminal keeps clear of) is untouched.
  assert.deepEqual(normalizeProfile({ panelClear: [island] }).blocked, []);
});

// ---- barStrip: the system's side strip ----------------------------------------------
test('barStrip: kept when well formed, absent otherwise, and advertised as recentsStrip', () => {
  assert.ok(FEATURES.includes('recentsStrip'));
  assert.ok(FEATURES.includes('paneCommand'));
  assert.deepEqual(normalizeProfile({ barStrip: { side: 'right', width: 84 } }).barStrip, { side: 'right', width: 84 });
  assert.deepEqual(normalizeProfile({ barStrip: { side: 'left', width: 84.5, extra: 1 } }).barStrip, { side: 'left', width: 84.5 });
  for (const bad of [null, 5, [], {}, { side: 'top', width: 84 }, { side: 'right' }, { side: 'right', width: 0 },
    { side: 'right', width: -3 }, { side: 'right', width: NaN }, { side: 'right', width: '84' }, { side: 'right', width: Infinity }]) {
    const out = normalizeProfile({ barStrip: bad });
    assert.equal('barStrip' in out, false, JSON.stringify(bad));
  }
  assert.equal('barStrip' in normalizeProfile(null), false);
  assert.equal('barStrip' in DEFAULT_PROFILE, false);
});

test('readState carries the active pane command of the focused unit', () => {
  const layout = { activeWindowId: '@1', activePaneId: '%2', windows: [{ id: '@1', panes: [{ id: '%1', command: 'bash' }, { id: '%2', command: 'claude' }] }] };
  assert.equal(readState({ toolbar: {}, focusedUnit: { layout } }).activePaneCommand, 'claude');
  assert.equal(readState({ toolbar: {}, focusedView: { layout } }).activePaneCommand, 'claude');
  assert.equal('activePaneCommand' in readState({ toolbar: {} }), false);
  assert.equal('activePaneCommand' in readState({ toolbar: {}, focusedUnit: { layout: { windows: [] } } }), false);
});

test('readState carries only the recognised app: a key and a label (feature paneApp)', () => {
  assert.ok(FEATURES.includes('paneApp'));
  assert.ok(COMMANDS.includes('setAppRules'));
  const layout = { activePaneApp: { key: 'vim', label: 'Vim', argv: ['vim', '-psecret'], command: 'vim -psecret' } };
  assert.deepEqual(readState({ toolbar: {}, focusedUnit: { layout } }).activeApp, { key: 'vim', label: 'Vim' });
  assert.deepEqual(readState({ toolbar: {}, focusedView: { layout } }).activeApp, { key: 'vim', label: 'Vim' });
  assert.deepEqual(activePaneApp({ activePaneApp: { key: 'ssh' } }), { key: 'ssh', label: 'ssh' });
  // absent on an old layout; bad shapes are dropped
  assert.equal('activeApp' in readState({ toolbar: {} }), false);
  assert.equal('activeApp' in readState({ toolbar: {}, focusedUnit: { layout: { windows: [] } } }), false);
  for (const bad of [null, 5, {}, { key: '' }, { key: 7 }, { key: 'x'.repeat(41) }]) {
    assert.equal(activePaneApp({ activePaneApp: bad }), null, JSON.stringify(bad));
  }
  // no argv-shaped field in the state, whatever the layout holds
  const st = JSON.stringify(readState({ toolbar: {}, focusedUnit: { layout } }));
  assert.equal(st.includes('secret'), false);
});

test('setAppRules: shape-checked, then handed to the manager by scope (feature paneApp)', async () => {
  assert.deepEqual(appRulesArg([{ match: '^a', key: 'a', label: 'A' }]), { scope: 'server', rules: [{ match: '^a', key: 'a', label: 'A' }] });
  assert.deepEqual(appRulesArg({ scope: 'app', rules: [{ match: 'b', key: 'b', extra: 1 }] }), { scope: 'app', rules: [{ match: 'b', key: 'b' }] });
  for (const bad of [null, 'x', {}, { scope: 'other', rules: [] }, { scope: 'app' }, [{ match: 1, key: 'a' }],
    [{ match: 'a' }], [{ match: 'a', key: 'k', label: 5 }], Array(201).fill({ match: 'a', key: 'k' })]) {
    assert.equal(appRulesArg(bad), null, JSON.stringify(bad).slice(0, 60));
  }
  const h = recorder();
  const { manager } = fakePage({});
  const got = [];
  manager.hostSetAppRules = (scope, rules) => { got.push([scope, rules]); return true; };
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  b.attach(manager);
  await tick();
  assert.equal(b.command('setAppRules', [{ match: 'a', key: 'k' }]), true);
  assert.equal(b.command('setAppRules', { scope: 'app', rules: [] }), true);
  assert.equal(b.command('setAppRules', { scope: 'app', rules: 'no' }), false);
  assert.deepEqual(got, [['server', [{ match: 'a', key: 'k' }]], ['app', []]]);
});

test('serverSequences: state field from the layout, setServerSequences hands a checked layer to the manager', async () => {
  assert.ok(FEATURES.includes('serverSequences'));
  const layer = { sequences: [{ id: 'a', name: 'x', steps: [{ text: 'q' }] }], groups: [{ id: 'g', name: 'G', apps: ['vim'], members: ['a'] }] };
  assert.deepEqual(readState({ toolbar: {}, focusedUnit: { layout: { serverSequences: layer } } }).serverSequences, layer);
  assert.deepEqual(readState({ toolbar: {}, focusedView: { layout: { serverSequences: { sequences: [] } } } }).serverSequences, { sequences: [], groups: [] });
  assert.equal('serverSequences' in readState({ toolbar: {} }), false);
  assert.equal('serverSequences' in readState({ toolbar: {}, focusedUnit: { layout: { serverSequences: { sequences: 'no' } } } }), false);
  for (const bad of [null, 'x', [], { sequences: [1] }, { groups: {} }, { sequences: Array(501).fill({}) }]) assert.equal(serverSequencesLayer(bad), null);
  const h = recorder();
  const { manager } = fakePage({});
  const got = [];
  manager.hostSetServerSequences = (l) => { got.push(l); return true; };
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  b.attach(manager);
  await tick();
  assert.equal(b.command('setServerSequences', layer), true);
  assert.equal(b.command('setServerSequences', { sequences: 'no' }), false);
  assert.deepEqual(got, [layer]);
});

// ---- item 232: the trace and the server's applications ----------------------------------

const TRACE_SECRET = 'SECRET-MARKER-41aa';

test('appTrace: forwarded to the manager shape-checked; the answer is posted once, for an id asked, and kept nowhere', async () => {
  assert.ok(FEATURES.includes('appTrace') && COMMANDS.includes('appTrace'));
  const h = recorder();
  const { manager } = fakePage({});
  const asked = [];
  let sink = null;
  manager.hostAppTrace = (req, s) => { asked.push(req); sink = s; return true; };
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  b.attach(manager);
  await tick();
  const mine = [{ key: 'sleepy', name: 'Sleepy', match: ['^sleep 6'], groups: ['g1'], extra: 1 }];
  assert.equal(b.command('appTrace', { id: 't1', mine }), true);
  assert.deepEqual(asked, [{ id: 't1', mine: [{ key: 'sleepy', name: 'Sleepy', match: ['^sleep 6'], groups: ['g1'] }] }]);
  const trace = { levels: [{ depth: 0, line: `nice -n 5 sleep 600 ${TRACE_SECRET}`, peeled: '', tried: [] }], result: { key: 'sleep', label: 'sleep', via: 'default', level: 1 } };
  const n0 = h.msgs.length;
  sink({ id: 't1', trace });
  sink({ id: 't1', trace });          // a second answer for the same id: dropped
  sink({ id: 'other', trace });       // an id never asked: dropped
  sink({ id: 1, trace });             // 1 is not '1'
  const posted = h.msgs.slice(n0).filter((m) => m.type === 'appTrace');
  assert.deepEqual(posted, [{ type: 'appTrace', id: 't1', trace }]);
  // An error answer is posted as such.
  assert.equal(b.command('appTrace', { id: 7, mine: [], server: [{ key: 's', match: ['('] }] }), true);
  assert.deepEqual(asked[1], { id: 7, mine: [], server: [{ key: 's', match: ['('] }] });
  sink({ id: 7, error: 'no active pane' });
  assert.deepEqual(h.msgs.filter((m) => m.type === 'appTrace').pop(), { type: 'appTrace', id: 7, error: 'no active pane' });
  // Kept nowhere: no state, no later message, getState carries no command line.
  await tick();
  for (const m of h.msgs.filter((x) => x.type !== 'appTrace')) assert.equal(JSON.stringify(m).includes(TRACE_SECRET), false, m.type);
  assert.equal(JSON.stringify(b.getState()).includes(TRACE_SECRET), false);
  // Refused when the manager could not send it (read-only): false, and its id is not pending.
  manager.hostAppTrace = (req, s) => { sink = s; return false; };
  assert.equal(b.command('appTrace', { id: 'ro', mine: [] }), false);
  sink({ id: 'ro', trace });
  assert.equal(h.msgs.filter((m) => m.type === 'appTrace' && m.id === 'ro').length, 0);
});

test('appTrace and setSequenceGroups refuse bad arguments', async () => {
  const app = (o) => ({ key: 'k', match: ['a'], ...o });
  for (const bad of [null, 'x', [], {}, { id: '' }, { id: 'x'.repeat(65) }, { id: NaN }, { id: {} }, { id: 'a', mine: 'no' },
    { id: 'a', mine: [app({ key: '' })] }, { id: 'a', mine: [app({ match: [1] })] }, { id: 'a', mine: [app({ match: 'a' })] },
    { id: 'a', mine: [app({ name: 5 })] }, { id: 'a', mine: [app({ groups: {} })] }, { id: 'a', mine: Array(201).fill(app()) },
    { id: 'a', mine: Array(101).fill(app({ match: ['a', 'b', 'c', 'd', 'e'] })) }, { id: 'a', mine: [], server: 'x' },
    { id: 'a', mine: [app({ match: ['x'.repeat(501)] })] }]) {
    assert.equal(appTraceArg(bad), null, JSON.stringify(bad).slice(0, 80));
  }
  assert.deepEqual(appTraceArg({ id: 3 }), { id: 3, mine: [] });
  for (const bad of [null, [], { groups: 'x' }, { groups: [1] }, { groups: Array(201).fill({}) }, { applications: [{ key: 7 }] }]) {
    assert.equal(sequenceGroupsArg(bad), null, JSON.stringify(bad).slice(0, 80));
  }
  assert.deepEqual(sequenceGroupsArg({ groups: [{ id: 'g' }], applications: [{ key: 'vim', match: ['^vim'] }] }),
    { groups: [{ id: 'g' }], applications: [{ key: 'vim', match: ['^vim'] }] });
  // Item 236: an application's "Suggestions in compose" is kept as a boolean, anything else is malformed.
  assert.deepEqual(sequenceGroupsArg({ groups: [], applications: [{ key: 'claude', match: [], suggestions: true }, { key: 'vim', suggestions: false }] }),
    { groups: [], applications: [{ key: 'claude', match: [], suggestions: true }, { key: 'vim', match: [], suggestions: false }] });
  for (const bad of ['yes', 1, null]) assert.equal(sequenceGroupsArg({ groups: [], applications: [{ key: 'vim', suggestions: bad }] }), null, String(bad));
  assert.deepEqual(sequenceGroupsLayer({ applications: [{ key: 'claude', suggestions: true }] }), { applications: [{ key: 'claude', match: [], suggestions: true }] });
  const h = recorder();
  const { manager } = fakePage({});
  let calls = 0;
  manager.hostAppTrace = () => { calls++; return true; };
  manager.hostSetSequenceGroups = () => { calls++; return true; };
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  b.attach(manager);
  await tick();
  assert.equal(b.command('appTrace', { id: '', mine: [] }), false);
  assert.equal(b.command('setSequenceGroups', { groups: 5 }), false);
  assert.equal(calls, 0);
  assert.equal(b.command('setSequenceGroups', { groups: [], applications: [] }), true);
  assert.equal(calls, 1);
});

test('activeApp.source: one word from the fixed list, never the title (item 279)', () => {
  assert.deepEqual(APP_SOURCES, ['proc', 'ps', 'name', 'pane_title']);
  for (const source of APP_SOURCES) {
    assert.deepEqual(activePaneApp({ activePaneApp: { key: 'claude', label: 'claude', gen: 3, source } }),
      { key: 'claude', label: 'claude', gen: 3, source });
  }
  // an unknown word, a title or a line in the field: dropped, the app kept
  for (const source of ['✳ Claude Code', 'docker exec -it box claude', 'tmux', 7, '']) {
    assert.deepEqual(activePaneApp({ activePaneApp: { key: 'claude', label: 'claude', source } }), { key: 'claude', label: 'claude' });
  }
  const layout = { activePaneApp: { key: 'claude', label: 'claude', source: 'pane_title', title: '✳ secret topic' } };
  const st = readState({ toolbar: {}, focusedUnit: { layout } });
  assert.deepEqual(st.activeApp, { key: 'claude', label: 'claude', source: 'pane_title' });
  assert.equal(JSON.stringify(st).includes('secret'), false);
});

test('sequenceGroups state field and activeApp.gen; no command line in the state', () => {
  assert.ok(FEATURES.includes('sequenceGroups') && COMMANDS.includes('setSequenceGroups'));
  const sg = { applications: [{ key: 'vim', name: 'Vim', match: ['^vim'], groups: ['g'] }], groups: [{ id: 'g', name: 'tmux', allApps: true, sequences: [] }] };
  assert.deepEqual(readState({ toolbar: {}, focusedUnit: { layout: { sequenceGroups: sg } } }).sequenceGroups, sg);
  // groups absent (never written): absent in the state too, so the host migrates
  assert.deepEqual(readState({ toolbar: {}, focusedView: { layout: { sequenceGroups: { applications: [] } } } }).sequenceGroups, { applications: [] });
  assert.equal('sequenceGroups' in readState({ toolbar: {} }), false);
  for (const bad of [null, [], { applications: 'x' }, { applications: [], groups: [1] }]) assert.equal(sequenceGroupsLayer(bad), null);
  // gen rides activeApp; nothing argv-shaped does
  const layout = { activePaneApp: { key: 'sleep', label: 'sleep', gen: 3, argv: ['nice', TRACE_SECRET], line: TRACE_SECRET }, sequenceGroups: sg };
  const st = readState({ toolbar: {}, focusedUnit: { layout } });
  assert.deepEqual(st.activeApp, { key: 'sleep', label: 'sleep', gen: 3 });
  assert.equal(JSON.stringify(st).includes(TRACE_SECRET), false);
  for (const g of [-1, 1.5, '2', null]) assert.deepEqual(activePaneApp({ activePaneApp: { key: 'a', gen: g } }), { key: 'a', label: 'a' });
});

test('fieldKeyboard: a positive finite number is kept, anything else is 0 (tmuxtogo-ios item 152)', () => {
  assert.equal(normalizeProfile({ fieldKeyboard: 291.5 }).fieldKeyboard, 291.5);
  for (const v of [undefined, null, 0, -4, NaN, Infinity, '300', true]) assert.equal(normalizeProfile({ fieldKeyboard: v }).fieldKeyboard, 0);
});

// ---- prose text, the phone preview (feature proseText, item 278) ---------------

test('proseText: the host flag turns Smart (and marks) on under a native host, off without it', async () => {
  const { createProseMode } = await import('../resources/js/prose-mode.js');
  const store = new Map([['tmuxtogo-prose-text', 'smart']]);   // a stored desktop choice: ignored under a host
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const mode = createProseMode({ storage, search: '?prose=1', host: () => false });
  const h = recorder();
  const f = frames();
  const { manager } = fakePage();
  let layerOn = false;
  manager.focusedUnit = { prose: { get state() { return { on: layerOn }; } } };
  const b = createHostBridge({ handler: h, init: { v: 1, profile: { proseText: 'yes' } }, schedule: f.schedule, prose: { mode, state: (m) => (m?.focusedUnit?.prose?.state?.on ? 'on' : 'off') } });
  b.attach(manager);
  await tick();
  assert.ok(h.msgs[0].features.includes('proseText'), 'hello lists the feature');
  assert.equal(b.getProfile().proseText, false, 'only `true` turns it on');
  assert.equal(mode.get(), 'mono', 'without the flag: Monospace, whatever is stored or in the URL');
  assert.equal(mode.md(), false);
  assert.equal(mode.set('smart'), false, "the page's own switches do nothing under a host");
  assert.equal(h.msgs[0].state.prose, 'off');
  b.setProfile({ proseText: true });
  assert.equal(mode.get(), 'smart', 'the flag turns Smart on');
  assert.equal(mode.md(), true, 'with Markdown marks');
  assert.equal(b.getProfile().proseText, true, 'echoed');
  layerOn = true;
  b.overlayChanged();
  f.run();
  assert.equal(h.msgs.filter((m) => m.type === 'state').at(-1)?.state.prose, 'on', 'state.prose follows the layer');
  b.setProfile({});
  assert.equal(mode.get(), 'mono', 'the field gone: Monospace again');
});

test('proseText: without a prose source there is no feature, field or state', async () => {
  const h = recorder();
  const { manager } = fakePage();
  const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile: { proseText: true } } });
  b.attach(manager);
  await tick();
  assert.equal(h.msgs[0].features.includes('proseText'), false);
  assert.equal('proseText' in b.getProfile(), false);
  assert.equal('prose' in h.msgs[0].state, false);
});

// ---- service instances for a host that does not know them (item 292) ------------------------------

const instOf = () => ({ get: (id) => (id === 'aaaa' ? { id, service: 'grafana', name: 'grafana 2' } : null) });
const svcManager = (focusedId, picks = []) => {
  const { manager } = fakePage();
  manager.focusedView = {};
  manager._itemOf = () => (focusedId ? { id: focusedId } : null);
  manager.services = {
    launcher: true, model: { services: [{ name: 'grafana', url: 'http://x', frameable: true, alive: true }] },
    instances: instOf(), ensureItem: (n) => ({ id: `svcinst:made-${n}` }),
  };
  manager.pickItem = (it) => picks.push(it.id);
  return manager;
};

test('hostItemRef: an instance ref reaches a host without instance support as service:<name>', () => {
  assert.equal(hostItemRef('svcinst:aaaa', false, instOf()), 'service:grafana');
  assert.equal(hostItemRef('svcinst:gone', false, instOf()), null, 'a closed instance names no service');
  assert.equal(hostItemRef('svcinst:aaaa', true, instOf()), 'svcinst:aaaa', 'a host that takes instances gets the ref as is');
  for (const r of ['tmux:@3', 'cap:5', 'service:web']) assert.equal(hostItemRef(r, false, instOf()), r, r);
});

test('hostServiceName: service:<name> or a bare name; nothing else', () => {
  assert.equal(hostServiceName('service:grafana'), 'grafana');
  assert.equal(hostServiceName('grafana'), 'grafana');
  for (const v of ['tmux:@3', 'svcinst:aaaa', '', 'service:', 7, null]) assert.equal(hostServiceName(v), '', String(v));
});

test('servicesState: focusedItem is service:<name> for an instance unless the host declared instances', () => {
  assert.equal(servicesState(svcManager('svcinst:aaaa')).focusedItem, 'service:grafana');
  assert.equal(servicesState(svcManager('svcinst:aaaa'), true).focusedItem, 'svcinst:aaaa');
  assert.equal(servicesState(svcManager('svcinst:gone')).focusedItem, null);
  assert.equal(servicesState(svcManager('@3')).focusedItem, 'tmux:@3');
});

test('serviceInstances: the profile flag is echoed only when set, hello lists the feature, state follows it', async () => {
  for (const [profile, want] of [[{}, 'service:grafana'], [{ serviceInstances: true }, 'svcinst:aaaa'], [{ serviceInstances: 1 }, 'svcinst:aaaa'], [{ serviceInstances: 'yes' }, 'service:grafana']]) {
    const h = recorder();
    const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile } });
    b.attach(svcManager('svcinst:aaaa'));
    await tick();
    assert.ok(h.msgs[0].features.includes('serviceInstances'), 'the page offers it');
    assert.equal(h.msgs[0].state.focusedItem, want, JSON.stringify(profile));
    assert.equal(b.getProfile().serviceInstances === true, want.startsWith('svcinst'));
  }
});

test('openService: service:<name> from a host without instances picks that service\'s first instance', async () => {
  for (const name of ['grafana', 'service:grafana']) {
    const h = recorder(); const picks = [];
    const b = createHostBridge({ handler: h, schedule: frames().schedule });
    b.attach(svcManager('@3', picks));
    await tick();
    assert.equal(b.command('openService', { name }), true, name);
    assert.deepEqual(picks, ['svcinst:made-grafana'], name);
  }
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  b.attach(svcManager('@3'));
  assert.equal(b.command('openService', { name: 'tmux:@3' }), false);
});

// ---- the live instance list and open/close by id (item 292, for an app that takes instances) -------

const liveManager = (picks, closed) => {
  const m = svcManager('@3', picks);
  const list = [{ id: 'aaaa', service: 'grafana', name: 'grafana', path: '/', order: 0 }, { id: 'bbbb', service: 'grafana', name: 'grafana 2', path: '/d', order: 1 }];
  m.services.model.byName = (n) => (n === 'grafana' ? { name: n } : null);
  m.services.instances = { all: () => list, get: (id) => list.find((i) => i.id === id) || null, subscribe: () => {} };
  m.services.closeInstance = (id) => { closed.push(id); return true; };
  return m;
};

test('serviceInstances: state lists the live instances only for a host that declared them', async () => {
  for (const [profile, want] of [[{}, false], [{ serviceInstances: true }, true]]) {
    const h = recorder();
    const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile } });
    b.attach(liveManager([], []));
    await tick();
    assert.equal('serviceInstances' in h.msgs[0].state, want, JSON.stringify(profile));
    if (want) assert.deepEqual(h.msgs[0].state.serviceInstances, [
      { id: 'svcinst:aaaa', service: 'grafana', name: 'grafana', order: 0 },
      { id: 'svcinst:bbbb', service: 'grafana', name: 'grafana 2', order: 1 }]);
  }
});

test('openServiceInstance / closeServiceInstance act on the named instance, for a host that declared instances', async () => {
  const picks = []; const closed = [];
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, init: { v: 1, profile: { serviceInstances: true } } });
  b.attach(liveManager(picks, closed));
  await tick();
  assert.equal(b.command('openServiceInstance', { id: 'svcinst:bbbb' }), true);
  assert.deepEqual(picks, ['svcinst:bbbb']);
  assert.equal(b.command('closeServiceInstance', { id: 'svcinst:aaaa' }), true);
  assert.deepEqual(closed, ['aaaa']);
  for (const id of ['svcinst:gone', 'tmux:@3', 'service:grafana', '', 7]) {
    assert.equal(b.command('openServiceInstance', { id }), false, String(id));
    assert.equal(b.command('closeServiceInstance', { id }), false, String(id));
  }
  assert.equal(picks.length, 1);
  // A host that did not declare instances cannot use them.
  const old = createHostBridge({ handler: recorder(), schedule: frames().schedule });
  old.attach(liveManager([], closed));
  assert.equal(old.command('openServiceInstance', { id: 'svcinst:aaaa' }), false);
  assert.equal(old.command('closeServiceInstance', { id: 'svcinst:aaaa' }), false);
});

test('stepAsideServiceInstance (item 329): refused without the feature, uses stepAside, unknown id is a no-op', async () => {
  const stepped = [];
  const mk = (profile) => {
    const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, init: { v: 1, profile } });
    const m = liveManager([], []);
    m.services.stepAside = (id) => { stepped.push(id); return id === 'aaaa'; };
    b.attach(m);
    return b;
  };
  const b = mk({ serviceInstances: true });
  await tick();
  assert.equal(b.command('stepAsideServiceInstance', { id: 'svcinst:aaaa' }), true);
  assert.deepEqual(stepped, ['aaaa']);
  assert.equal(b.command('stepAsideServiceInstance', { id: 'svcinst:bbbb' }), false, 'not shown: stepAside answers false');
  for (const id of ['svcinst:gone', 'tmux:@3', 'service:grafana', '', 7, undefined]) assert.equal(b.command('stepAsideServiceInstance', { id }), false, String(id));
  assert.equal(b.command('stepAsideServiceInstance'), false);
  assert.deepEqual(stepped, ['aaaa', 'bbbb'], 'only known ids reach stepAside');
  stepped.length = 0;
  const old = mk({});
  assert.equal(old.command('stepAsideServiceInstance', { id: 'svcinst:aaaa' }), false);
  assert.deepEqual(stepped, [], 'refused without the serviceInstances feature');
});

test('servicePreview (item 354c): refused without the feature, passes a checked picture for a known instance', async () => {
  const got = [];
  const mk = (profile) => {
    const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, init: { v: 1, profile } });
    const m = liveManager([], []);
    m.services.putHostShot = (id, image) => { got.push([id, image]); return id === 'aaaa'; };
    b.attach(m);
    return b;
  };
  const image = 'data:image/jpeg;base64,/9j/4AAQ';
  const b = mk({ serviceInstances: true });
  await tick();
  assert.equal(b.command('servicePreview', { instance: 'svcinst:aaaa', image }), true);
  assert.equal(b.command('servicePreview', { instance: 'svcinst:gone', image }), false, 'unknown instance');
  for (const a of [{ instance: 'svcinst:aaaa', image: 'data:text/html;base64,AAAA' }, { instance: 'tmux:@3', image }, { instance: 'svcinst:aaaa' }, { image }, null, undefined])
    assert.equal(b.command('servicePreview', a), false, JSON.stringify(a)?.slice(0, 50));
  assert.deepEqual(got, [['aaaa', image], ['gone', image]], 'only a well-formed picture reaches the store');
  got.length = 0;
  assert.equal(mk({}).command('servicePreview', { instance: 'svcinst:aaaa', image }), false);
  assert.deepEqual(got, [], 'refused without the serviceInstances feature');
});

// ---- the shown instance and the launcher's ports (item 298 step 2) --------------------------------

test('openService names the shown instance for a host that takes instances; focusedItem follows it', async () => {
  for (const [profile, withInst] of [[{}, false], [{ serviceInstances: true }, true]]) {
    const h = recorder();
    const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile } });
    const m = liveManager([], []);
    let shown = null;
    m.services.hostShownInstance = () => shown;
    m.services.host = null;
    b.attach(m);
    await tick();
    assert.equal(m.services.host.open({ name: 'grafana', url: 'http://x', frameable: true }, 'bbbb'), true);
    const post = h.msgs.find((x) => x.type === 'openService');
    assert.equal(post.instance, withInst ? 'svcinst:bbbb' : undefined, JSON.stringify(profile));
    assert.equal('instance' in post, withInst);
    shown = 'bbbb';
    const f = b.getState().focusedItem;
    if (withInst) assert.equal(f, 'svcinst:bbbb');
    if (!withInst) assert.notEqual(f, 'svcinst:bbbb');
  }
});

test('state.services carries remotePort and localPort when the launcher says them', async () => {
  const h = recorder();
  const b = createHostBridge({ handler: h, schedule: frames().schedule });
  const m = svcManager('@3');
  m.services.model.services = [
    { name: 'a', url: 'http://x', frameable: true, alive: true, remotePort: 3000, localPort: 18191 },
    { name: 'b', url: 'http://y', frameable: false, alive: false }];
  b.attach(m);
  await tick();
  const [a, c] = b.getState().services;
  assert.equal(a.remotePort, 3000);
  assert.equal(a.localPort, 18191);
  assert.equal('remotePort' in c || 'localPort' in c, false);
});

test('applicationsSettings (item 302): state.applications and setApplicationProse only with the profile field', async () => {
  const run = async (profile) => {
    const h = recorder();
    const { manager } = fakePage();
    const sets = [];
    manager.setApplicationProse = (k, v) => { sets.push([k, v]); return true; };
    manager.focusedUnit = { layout: { activePaneApp: { key: 'claude', label: 'claude' }, sequenceGroups: { applications: [{ key: 'logs', name: 'Logs', match: ['^tail'], prose: 'mono' }] } } };
    const b = createHostBridge({ handler: h, schedule: frames().schedule, init: { v: 1, profile } });
    b.attach(manager);
    await tick();
    return { hello: h.msgs[0], ok: b.command('setApplicationProse', { key: 'claude', prose: 'mono' }), bad: b.command('setApplicationProse', { key: 'claude', prose: 'prose' }), sets };
  };
  const on = await run({ applicationsSettings: true });
  assert.ok(on.hello.features.includes('applicationsSettings') && on.hello.commands.includes('setApplicationProse'));
  const rows = on.hello.state.applications;
  assert.deepEqual(rows.find((r) => r.key === 'claude'), { key: 'claude', name: 'Claude', builtin: true, inFile: false, match: [], groups: [], suggestions: true, prose: 'follow', running: true });
  assert.deepEqual([rows.at(-1).key, rows.at(-1).prose, rows.at(-1).builtin], ['logs', 'mono', false]);
  assert.deepEqual([on.ok, on.bad, on.sets], [true, false, [['claude', 'mono']]]);
  const off = await run({});
  assert.equal('applications' in off.hello.state, false);
  assert.deepEqual([off.ok, off.sets], [false, []]);
});

// ---- pinnedBarFrame: the mounted pinned bar's box (the app's service region keeps beside it) ----
test('pinnedBarFrame: advertised, null without a pinned bar, sent again whenever the box changes', async () => {
  assert.ok(FEATURES.includes('pinnedBarFrame'));
  const h = recorder();
  const f = frames();
  const { manager } = fakePage();
  let box = null;
  manager.pip = { dockedBarFrame: () => box };
  const b = createHostBridge({ handler: h, init: { v: 1 }, schedule: f.schedule });
  b.attach(manager);
  await tick();
  assert.equal(h.msgs[0].state.pinnedBarFrame, null, 'hello: no mounted bar');
  assert.equal(typeof manager.pip.onFrame, 'function', 'the bar tells the bridge when its box moves');
  const last = () => h.msgs.filter((m) => m.type === 'state').at(-1)?.state.pinnedBarFrame;
  box = { x: 0, y: 569, width: 951, height: 100 };
  manager.pip.onFrame();
  f.run();
  assert.deepEqual(last(), box, 'mounted: its box');
  const n = h.msgs.length;
  manager.pip.onFrame();
  f.run();
  assert.equal(h.msgs.length, n, 'the same box: nothing sent');
  box = null;
  manager.pip.onFrame();
  f.run();
  assert.equal(last(), null, 'floating or hidden: null');
  const { manager: bare } = fakePage();
  const h2 = recorder();
  const b2 = createHostBridge({ handler: h2, init: { v: 1 }, schedule: frames().schedule });
  b2.attach(bare);
  await tick();
  assert.equal(h2.msgs[0].state.pinnedBarFrame, null, 'no pinned bar at all: null');
});

// ---- sidebarFrame: the open sidebar's box (the app's service region keeps beside it or shows it through) ----
test('sidebarFrame: advertised, null while closed, sent again whenever the box or its float changes', async () => {
  assert.ok(FEATURES.includes('sidebarFrame'));
  const h = recorder();
  const f = frames();
  const { manager } = fakePage();
  let box = null;
  manager.sidebar.hostFrame = () => box;
  const b = createHostBridge({ handler: h, init: { v: 1 }, schedule: f.schedule });
  b.attach(manager);
  await tick();
  assert.equal(h.msgs[0].state.sidebarFrame, null, 'hello: closed');
  assert.equal(typeof manager.sidebar.onFrame, 'function', 'the sidebar tells the bridge when its box changes');
  const last = () => h.msgs.filter((m) => m.type === 'state').at(-1)?.state.sidebarFrame;
  box = { x: 621, y: 44, width: 330, height: 626, floating: false };
  manager.sidebar.onFrame();
  f.run();
  assert.deepEqual(last(), box, 'mounted: its box');
  const n = h.msgs.length;
  manager.sidebar.onFrame();
  f.run();
  assert.equal(h.msgs.length, n, 'the same box: nothing sent');
  box = { ...box, floating: true };
  manager.sidebar.onFrame();
  f.run();
  assert.deepEqual(last(), box, 'floating: sent again');
  box = null;
  manager.sidebar.onFrame();
  f.run();
  assert.equal(last(), null, 'closed: null');
});

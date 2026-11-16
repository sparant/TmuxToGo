// The host bridge, version 2 (resources/js/host-bridge.js; the input parts are in
// test/host-input.test.mjs). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BRIDGE_VERSION, COMMANDS, DEFAULT_PROFILE, normalizeProfile, readState, findHandler,
  createHostBridge, installHostBridge, FEATURES, MAX_BLOCKED,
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
      sidebar: 'saved',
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
    { webkit: { messageHandlers: { webtmuxHost: {} } } },
    { webkit: { messageHandlers: { wtios: { postMessage() {} } } } },
    { __webtmuxHostInit: { v: 1, profile: { toolbar: 'recents' } } }]) {
    assert.equal(findHandler(win), null);
    assert.equal(installHostBridge(win), null);
    assert.equal('webtmuxHost' in win, false);
  }
});

test('with the handler, window.webtmuxHost is the one global and is read-only', () => {
  const h = recorder();
  const win = { webkit: { messageHandlers: { webtmuxHost: h } }, document: { documentElement: fakeRoot() } };
  const bridge = installHostBridge(win);
  assert.ok(bridge);
  assert.equal(win.webtmuxHost.version, 2);
  assert.equal(typeof win.webtmuxHost.setProfile, 'function');
  assert.equal(typeof win.webtmuxHost.command, 'function');
  assert.throws(() => { win.webtmuxHost = null; }, TypeError);
  assert.throws(() => { win.webtmuxHost.command = () => true; }, TypeError);
  assert.ok(win.webtmuxHost);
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
    commands: ['toggleSidebar', 'toggleCopyMode', 'toggleTools', 'openStatus', 'showPanel', 'key', 'text', 'paste'],
    features: ['profileEcho', 'statusOpen', 'sidebarMode'],
    state: { copyMode: true, bufferCount: 3, sidebarOpen: true, toolsOpen: false, previewCount: 2, previewHidden: false, link: 'slow', panel: null, statusOpen: false, inputTarget: 'none' },
    profile: { toolbar: 'full', hostControls: [], insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null, blocked: [], hostInput: false, sidebar: 'saved' },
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
    '--wt-host-inset-top': '4px', '--wt-host-inset-right': '8px', '--wt-host-inset-bottom': '0px', '--wt-host-inset-left': '0px',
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
  assert.deepEqual(h.msgs[0].features, ['panelRegion', 'profileEcho', 'statusOpen', 'blocked', 'sidebarMode'], 'hello advertises the panel region (and the later additions)');
  assert.equal(h.msgs[0].state.panel, 'none');
  assert.equal(b.command('showPanel', 'sidebar'), true);
  assert.equal(b.command('showPanel', { name: 'expose' }), true);
  assert.equal(b.command('showPanel', 'bogus'), false);
  assert.deepEqual(seen.shown, ['sidebar', 'expose']);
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
    inputTarget: 'none',
  });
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
    state: { copyMode: true, bufferCount: 2, sidebarOpen: false, toolsOpen: false, previewCount: 1, previewHidden: true, link: 'live', panel: null, statusOpen: false, inputTarget: 'none' },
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
  assert.equal(root.vars['--wt-host-inset-right'], '0px');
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
  const win = { webkit: { messageHandlers: { webtmuxHost: h } }, document: { documentElement: fakeRoot() } };
  const bridge = installHostBridge(win);
  const { manager, toolbar } = fakePage();
  bridge.attach(manager);
  await tick();
  assert.equal(h.msgs[0].type, 'hello');
  assert.equal(win.webtmuxHost.command('toggleTools'), true);
  assert.equal(toolbar.toolsOpen, true);
  assert.equal(win.webtmuxHost.command('nope'), false);
  assert.equal(win.webtmuxHost.setProfile({ toolbar: 'recents' }), true);
  assert.equal(toolbar.hostProfile.toolbar, 'recents');
  assert.equal(win.webtmuxHost.getState().toolsOpen, true);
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

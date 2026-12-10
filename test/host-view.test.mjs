// The bridge applies a view (feature `view`): resources/js/host-bridge.js applyView.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostBridge, FEATURES } from '../resources/js/host-bridge.js';
import { VIEW_PANELS } from '../resources/js/view-apply.js';
import { createSettings } from '../resources/js/settings-registry.js';
import { previewGroup } from '../resources/js/settings/preview.js';
import { toolsGroup } from '../resources/js/settings/tools.js';

const recorder = () => { const msgs = []; return { msgs, postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) }; };
const frames = () => { const q = []; return { schedule: (fn) => q.push(fn), run: () => { const fs = q.splice(0); fs.forEach((f) => f()); } }; };
const panels = (shown = {}) => Object.fromEntries(VIEW_PANELS.map((id) => [id, { shown: !!shown[id] }]));

function page() {
  const calls = [];
  const toolbar = { copyMode: false, bufferCount: 0, collapsed: true, toolsOpen: false, previewCount: 1, previewHidden: false,
    linkState: 'live', updateComplete: Promise.resolve(true) };
  const ex = { open: false, mode: 'windows',
    openOverlay(m) { calls.push(['openExpose', m]); this.open = true; this.mode = m === 'queue' ? 'queue' : 'windows'; },
    closeOverlay() { calls.push(['closeExpose']); this.open = false; } };
  const sidebar = { collapsed: true, section: null, setSection(s) { this.section = s; }, toggleCollapsed() { calls.push(['toggleSidebar']); this.collapsed = !this.collapsed; toolbar.collapsed = this.collapsed; } };
  const pip = { _hidden: false, count: 1, full: false, placement: 'normal', fullOpen: false, reconciled: [], updateComplete: Promise.resolve(),
    setHidden(h) { calls.push(['setHidden', h]); this._hidden = !!h; toolbar.previewHidden = !!h; },
    windowIds() { return ['@1', '@2']; },
    hostProfile: null, overlay: false,
    setBarOverlay(v) { this.overlay = !!v; },
    get barFloating() { return this.hostProfile?.pins === 'viewFloating' || (this.hostProfile?.pins !== 'viewDocked' && this.overlay); },
    reconcileFeed(ids) { this.reconciled.push(ids); },
    onChange() {} };
  const manager = { toolbar, expose: ex, sidebar, pip, captureCache: { request: (ids, f) => calls.push(['request', ids, f]) } };
  return { manager, calls, ex, sidebar, pip };
}

function make() {
  const h = recorder(); const f = frames(); const p = page();
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  b.attach(p.manager);
  return { b, h, f, ...p };
}
const flush = async (f) => { await Promise.resolve(); await Promise.resolve(); f.run(); };

test('hello lists the view feature', async () => {
  const { h } = make();
  await Promise.resolve(); await Promise.resolve();
  assert.ok(FEATURES.includes('view'));
  assert.ok(h.msgs.find((m) => m.type === 'hello').features.includes('view'));
});

test('a view puts up the panel; the same view again changes nothing; viewRev is echoed', async () => {
  const { b, h, f, calls, ex } = make();
  await flush(f);
  assert.equal(b.view({ rev: 1, panels: panels({ expose: true }) }), true);
  assert.equal(ex.open, true);
  const n = calls.length;
  assert.equal(b.view({ rev: 1, panels: panels({ expose: true }) }), true);
  assert.equal(calls.length, n);
  await flush(f);
  assert.equal(h.msgs.filter((m) => m.type === 'state').at(-1).state.viewRev, 1);
  assert.equal(b.view({ rev: 2, panels: panels({}) }), true);
  assert.equal(ex.open, false);
});

test('a stale rev is dropped', async () => {
  const { b, ex, f } = make();
  await flush(f);
  b.view({ rev: 5, panels: panels({ expose: true }) });
  assert.equal(b.view({ rev: 4, panels: panels({}) }), false);
  assert.equal(ex.open, true);
  assert.equal(b.view('nope'), false);
});

test('once a view is applied a page tap is an intent and changes nothing', async () => {
  const { b, h, f, ex, sidebar } = make();
  await flush(f);
  // before the first view: the page acts as before
  sidebar.toggleCollapsed();
  assert.equal(sidebar.collapsed, false);
  assert.equal(h.msgs.filter((m) => m.type === 'intent').length, 0);
  b.view({ rev: 3, panels: panels({}) });
  assert.equal(sidebar.collapsed, true);
  ex.openOverlay();
  assert.equal(ex.open, false);
  const intents = h.msgs.filter((m) => m.type === 'intent');
  assert.deepEqual(intents, [{ type: 'intent', intent: 'openPanel', panel: 'expose', rev: 3 }]);
  // the legacy commands still work as the bridge's own
  assert.equal(b.command('setExpose', true), true);
  assert.equal(ex.open, true);
  assert.equal(h.msgs.filter((m) => m.type === 'intent').length, 1);
});

test('a view reconciles the live feeds to its declared set', async () => {
  const { b, f, pip, calls } = make();
  await flush(f);
  b.view({ rev: 1, feeds: ['pinnedTiles'] });
  assert.deepEqual(pip.reconciled.at(-1), ['@1', '@2']);
  assert.deepEqual(calls.filter((c) => c[0] === 'request'), [['request', ['@1', '@2'], true]]);
  b.view({ rev: 1, feeds: ['pinnedTiles'] });
  assert.equal(calls.filter((c) => c[0] === 'request').length, 1);
  b.view({ rev: 2, feeds: [] });
  assert.deepEqual(pip.reconciled.at(-1), []);
  // no `feeds`: left alone
  const n = pip.reconciled.length;
  b.view({ rev: 3 });
  assert.equal(pip.reconciled.length, n);
});

test('a change of the pinned set (a remote push) reconciles again after the bar draws', async () => {
  const { b, f, pip } = make();
  await flush(f);
  b.view({ rev: 1, feeds: ['pinnedTiles'] });
  const n = pip.reconciled.length;
  pip.onChange();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(pip.reconciled.length, n + 1);
});

test('the pinned bar shown or hidden', async () => {
  const { b, f, calls, pip } = make();
  await flush(f);
  b.view({ rev: 1, pinnedBar: { shown: false, docked: true } });
  assert.equal(pip._hidden, true);
  b.view({ rev: 2, pinnedBar: { shown: false, docked: true } });
  assert.equal(calls.filter((c) => c[0] === 'setHidden').length, 1);
  b.view({ rev: 3, pinnedBar: { shown: true, docked: true } });
  assert.equal(pip._hidden, false);
});

// ---- one layout message (feature viewWithProfile, plan-view-description 6b.5) ---------------

// A page whose toolbar records each profile it is given, in order with the panel commands.
function makeOne() {
  const m = make();
  let hp = null;
  Object.defineProperty(m.manager.toolbar, 'hostProfile', {
    get() { return hp; },
    set(v) { hp = v; m.calls.push(['profile', v?.insets?.bottom ?? null]); },
    configurable: true,
  });
  return m;
}
const ONE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: { top: 0, right: 0, bottom: 300, left: 0 } };

test('hello lists viewWithProfile', async () => {
  const { h, f } = make();
  await flush(f);
  assert.ok(FEATURES.includes('viewWithProfile'));
  assert.ok(h.msgs.find((m) => m.type === 'hello').features.includes('viewWithProfile'));
});

test('one message: the profile and the panels are applied in the one call, then the one rev is echoed', async () => {
  const { b, h, f, calls, ex } = makeOne();
  await flush(f);
  const n0 = calls.length;
  const pending = h.msgs.length;
  assert.equal(b.view({ rev: 4, profile: ONE, panels: panels({ expose: true }) }), true);
  // Both happened inside view(), the profile first; no frame ran in between (the frame queue
  // is only run by the test).
  const during = calls.slice(n0).map((c) => c[0]);
  assert.deepEqual(during.filter((c) => c === 'profile' || c === 'openExpose'), ['profile', 'openExpose']);
  assert.equal(b.getProfile().insets.bottom, 300);
  assert.equal(ex.open, true);
  // The profile echo carries the rev; the state echo (next frame) says the rev too.
  const echo = h.msgs.slice(pending).filter((m) => m.type === 'profile');
  assert.equal(echo.length, 1);
  assert.equal(echo[0].rev, 4);
  assert.equal(echo[0].profile.insets.bottom, 300);
  await flush(f);
  const st = h.msgs.filter((m) => m.type === 'state').at(-1).state;
  assert.equal(st.viewRev, 4);
  assert.equal(st.exposeOpen, true);
});

test('one message is idempotent: the same view again applies nothing and echoes nothing new', async () => {
  const { b, h, f, calls } = makeOne();
  await flush(f);
  b.view({ rev: 1, profile: ONE, panels: panels({ marks: true }) });
  await flush(f);
  const n = calls.length, m = h.msgs.length;
  assert.equal(b.view({ rev: 1, profile: ONE, panels: panels({ marks: true }) }), true, 'a resend answers true (the acknowledgement)');
  await flush(f);
  assert.equal(calls.length, n, 'no command, no profile');
  assert.equal(h.msgs.length, m, 'no profile echo, no state message');
});

test('one message: a stale rev is dropped whole, profile and panels', async () => {
  const { b, h, f, ex } = makeOne();
  await flush(f);
  b.view({ rev: 6, profile: ONE, panels: panels({ expose: true }) });
  const m = h.msgs.length;
  assert.equal(b.view({ rev: 5, profile: { ...ONE, insets: { top: 0, right: 0, bottom: 0, left: 0 } }, panels: panels({}) }), false);
  assert.equal(b.getProfile().insets.bottom, 300, 'the edges stay');
  assert.equal(ex.open, true, 'the panels stay');
  await flush(f);
  assert.equal(h.msgs.slice(m).filter((x) => x.type === 'profile').length, 0, 'no echo of a dropped view');
  assert.equal(h.msgs.filter((x) => x.type === 'state').at(-1).state.viewRev, 6);
});

test('an older app: setProfile and a view without profile work as before, the echo has no rev', async () => {
  const { b, h, f, ex } = makeOne();
  await flush(f);
  assert.equal(b.setProfile(ONE), true);
  const echo = h.msgs.filter((m) => m.type === 'profile').at(-1);
  assert.equal(echo.rev, undefined);
  assert.equal(echo.profile.insets.bottom, 300);
  assert.equal(b.view({ rev: 1, panels: panels({ expose: true }) }), true);
  assert.equal(ex.open, true);
  assert.equal(b.getProfile().insets.bottom, 300, 'a view without profile leaves the edges');
});

test('the pinned bar\'s Float/Mount is the dockPinnedBar intent while the view decides it', async () => {
  const { b, h, f, pip } = make();
  await flush(f);
  // before any view: the saved value is written as before
  pip.setBarOverlay(true);
  assert.equal(pip.overlay, true);
  pip.overlay = false;
  b.view({ rev: 7, panels: panels({}), pinnedBar: { shown: true, docked: true } });
  assert.equal(b.profile.pins, 'viewDocked');
  pip.hostProfile = b.profile;   // the page hands the profile to the pip
  pip.setBarOverlay(true);
  assert.equal(pip.overlay, false, 'the press changed nothing');
  assert.deepEqual(h.msgs.filter((m) => m.type === 'intent').at(-1), { type: 'intent', intent: 'dockPinnedBar', docked: false, rev: 7 });
  const n = h.msgs.filter((m) => m.type === 'intent').length;
  pip.setBarOverlay(false);
  assert.equal(h.msgs.filter((m) => m.type === 'intent').length, n, 'already docked: no intent');
  b.view({ rev: 8, panels: panels({}), pinnedBar: { shown: true, docked: false } });
  assert.equal(b.profile.pins, 'viewFloating');
});

// Item 338: the app's Settings/Tools menu reaches the page as setSetting / runAction, which run as
// the bridge's own changes. Float/Mount from there must be the person's tap, so under the app's view
// it is the dockPinnedBar intent (not the page's saved value, which the view's float/mount overrides).
test('the host\'s Float/Mount (setSetting, runAction) is the dockPinnedBar intent under the view', async () => {
  const h = recorder(); const f = frames(); const p = page();
  p.pip.barDocked = true;
  const stateStore = { section: () => ({}), patchSection: () => true };
  const settings = createSettings({ groups: [previewGroup, toolsGroup], deps: { stateStore, manager: p.manager } });
  const b = createHostBridge({ handler: h, schedule: f.schedule, settings });
  b.attach(p.manager);
  await flush(f);
  b.view({ rev: 7, panels: panels({}), pinnedBar: { shown: true, docked: false } });
  p.pip.hostProfile = b.profile;
  assert.equal(b.profile.pins, 'viewFloating');
  const intents = () => h.msgs.filter((m) => m.type === 'intent');
  assert.equal(b.command('runAction', { id: 'tools.pinnedBar', value: 'mount' }), true);
  assert.deepEqual(intents().at(-1), { type: 'intent', intent: 'dockPinnedBar', docked: true, rev: 7 });
  assert.equal(p.pip.overlay, false, 'the page\'s saved value is not written');
  assert.equal(b.command('setSetting', { id: 'preview.placement', value: 'mount' }), true);
  assert.equal(intents().length, 2);
  // an edge move is still the bridge's own change
  assert.equal(b.command('runAction', { id: 'tools.pinnedBar', value: 'top' }), true);
  assert.equal(intents().length, 2);
});

// ---- worklist item 177: the person's close is the app's, and a closing tap is only that ----
import { tapAfterAside, panelsAside } from '../resources/js/tap-keyboard.js';

// A page whose sidebar has the person's close and open (sidebar.js dismissPanel, revealPanel),
// shown or not by the view's windows panel, with `section` as setSidebar leaves it.
function makeSidebar() {
  const m = make();
  const sb = m.sidebar;
  sb.pinned = false; sb.region = false; sb._peeking = false;
  // The toolbar follows the sidebar's collapse (split-manager.js, 'tmuxtogo-sidebar-collapsed').
  let v = sb.collapsed;
  Object.defineProperty(sb, 'collapsed', {
    get() { return v; },
    set(x) { if (x !== v) m.seen.push(x); v = x; m.manager.toolbar.collapsed = x; },
    configurable: true,
  });
  m.seen = [v];
  sb.dismissPanel = function dismissPanel() { this.collapsed = true; };
  sb.revealPanel = function revealPanel() { this.collapsed = false; };
  // The gate wraps at attach: attach again now that the methods exist (each is wrapped once).
  m.b.attach(m.manager);
  return m;
}

test('once a view is applied the sidebar\'s dismissPanel and revealPanel are intents and change nothing', async () => {
  const { b, h, f, sidebar } = makeSidebar();
  await flush(f);
  // Before the first view: the page's own close, as on the desktop.
  sidebar.collapsed = false;
  sidebar.dismissPanel();
  assert.equal(sidebar.collapsed, true);
  b.view({ rev: 4, panels: panels({ windows: true }) });
  assert.equal(sidebar.collapsed, false);
  sidebar.dismissPanel();
  assert.equal(sidebar.collapsed, false, 'the app closes it, with its next view');
  b.view({ rev: 5, panels: panels({}) });
  assert.equal(sidebar.collapsed, true);
  sidebar.revealPanel();
  assert.equal(sidebar.collapsed, true);
  const intents = h.msgs.filter((m) => m.type === 'intent').map(({ intent, panel, rev }) => ({ intent, panel, rev }));
  assert.deepEqual(intents, [{ intent: 'closePanel', panel: 'windows', rev: 4 }, { intent: 'openPanel', panel: 'windows', rev: 5 }]);
  // A close with nothing open, and an open of an open panel, ask nothing.
  sidebar.dismissPanel();
  b.view({ rev: 6, panels: panels({ windows: true }) });
  sidebar.revealPanel();
  assert.equal(h.msgs.filter((m) => m.type === 'intent').length, 2);
});

// The app, as far as this replay needs it (ChoiceTransitions): the windows panel chosen or not,
// the keyboard wanted or not; each change is a new view (the keyboard moves the bottom inset).
function fakeApp(b) {
  const app = { rev: 10, windows: true, keyboard: false, seen: 0 };
  app.write = () => {
    app.rev++;
    b.view({ rev: app.rev, panels: panels({ windows: app.windows }), profile: { tapKeyboard: true, insets: { top: 0, right: 0, bottom: app.keyboard ? 300 : 0, left: 0 } } });
  };
  // Answers every message the page posted since the last call, as SceneHost does.
  app.answer = (h) => {
    for (const m of h.msgs.slice(app.seen)) {
      if (m.type === 'intent' && m.intent === 'closePanel') { app.windows = false; app.write(); }
      if (m.type === 'raiseKeyboard' || m.type === 'cursorTap') { app.keyboard = true; app.write(); }
    }
    app.seen = h.msgs.length;
  };
  return app;
}

// The terminal tap as terminal-unit.js runs it: the click-into-the-terminal rule, then the
// keyboard unless that tap closed a panel. `old`: the page before item 177 (the rule wrote
// `collapsed` itself and the tap went on to raise the keyboard).
function terminalTap(b, sidebar, { old = false } = {}) {
  let closed;
  if (old) {
    closed = !sidebar.collapsed && !sidebar.pinned && !sidebar.region;
    if (closed) sidebar.collapsed = true;
    b.raiseKeyboardRequested();
    return;
  }
  closed = panelsAside(sidebar);
  if (tapAfterAside(closed) === 'terminal') b.raiseKeyboardRequested();
}

async function replay177({ old }) {
  const m = makeSidebar();
  await flush(m.f);
  m.b.setProfile({ tapKeyboard: true });
  const app = fakeApp(m.b);
  app.write();
  assert.equal(m.sidebar.collapsed, false, 'the Windows sidebar shows');
  m.seen.length = 0; m.seen.push(m.sidebar.collapsed);   // every change the person could see, from here
  const seen = m.seen;
  terminalTap(m.b, m.sidebar, { old });
  app.answer(m.h);
  // Three more views (mirror updates): nothing comes back.
  for (let i = 0; i < 3; i++) app.write();
  return { seen, app, m };
}

test('item 177: a terminal tap over the Windows sidebar closes it once and raises no keyboard', async () => {
  const { seen, app, m } = await replay177({ old: false });
  assert.deepEqual(seen, [false, true], 'one stable change');
  assert.equal(app.keyboard, false);
  assert.equal(m.h.msgs.filter((x) => x.type === 'raiseKeyboard' || x.type === 'cursorTap').length, 0);
  assert.equal(m.h.msgs.filter((x) => x.type === 'intent' && x.intent === 'closePanel').length, 1);
  // The next tap, with no panel showing, raises the keyboard (item 113).
  terminalTap(m.b, m.sidebar);
  app.answer(m.h);
  assert.equal(app.keyboard, true);
  assert.deepEqual(seen, [false, true]);
});

test('item 177, the old page: the same tap closes the sidebar, raises the keyboard and the sidebar comes back', async () => {
  const { seen, app } = await replay177({ old: true });
  assert.deepEqual(seen, [false, true, false], 'goes away and comes right back');
  assert.equal(app.keyboard, true);
});

test('item 177: a pick that closes the Windows list, then find, keeps it closed', async () => {
  const m = makeSidebar();
  await flush(m.f);
  const app = fakeApp(m.b);
  app.write();
  m.sidebar.dismissPanel();   // the pick's close (sidebar.js _pickAndClose)
  app.answer(m.h);
  assert.equal(m.sidebar.collapsed, true);
  app.keyboard = true; app.write();   // Find in window: the keyboard comes up, a new view
  assert.equal(m.sidebar.collapsed, true, 'find never brings the Windows panel back');
});

test('under a view Escape over the full-screen pinned grid posts an intent instead of closing it', async () => {
  const h = recorder(); const f = frames(); const p = page();
  const pip = p.manager.pip;
  pip._fullOn = true; pip._fullOpen = true; pip.fullOpen = true;
  pip.setFullOpen = function setFullOpen(o) { this._fullOpen = !!o; this.fullOpen = !!o; return true; };
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  b.attach(p.manager);
  await flush(f);
  // before a view the key closes it as before
  assert.equal(b.command('key', { key: 'Escape' }), true);
  assert.equal(pip.fullOpen, false);
  assert.equal(h.msgs.filter((m) => m.type === 'intent').length, 0);
  pip._fullOpen = true; pip.fullOpen = true;
  b.view({ rev: 9, panels: panels({}) });
  assert.equal(b.command('key', { key: 'Escape' }), true);
  assert.equal(pip.fullOpen, true, 'the app closes it, not the page');
  assert.deepEqual(h.msgs.filter((m) => m.type === 'intent').at(-1), { type: 'intent', intent: 'closePanel', panel: 'preview', rev: 9 });
});

// ---- item 191: the swipe order the host names, its Go back and the run's end --------
test('swipeOrder: the view names the order to the manager; an unknown one is ignored; the commands reach it', async () => {
  const { b, h, f, manager } = make();
  const got = [];
  manager.setSwipeOrder = (o) => got.push(o);
  let back = 0, ended = 0;
  manager.hostSwipeBack = () => { back += 1; return true; };
  manager.hostSwipeRunEnd = () => { ended += 1; return true; };
  await flush(f);
  assert.ok(h.msgs.find((m) => m.type === 'hello').features.includes('swipeOrder'));
  b.view({ rev: 1, panels: panels({}), swipeOrder: 'lastUsed' });
  b.view({ rev: 2, panels: panels({}), swipeOrder: 'sideways' });
  b.view({ rev: 3, panels: panels({}), swipeOrder: 'expose' });
  assert.deepEqual(got, ['lastUsed', 'expose'], 'each view names it; an unknown order changes nothing');
  assert.equal(b.command('windowSwipeBack'), true);
  assert.equal(b.command('swipeRunEnd'), true);
  assert.deepEqual([back, ended], [1, 1]);
});

test('swipeStep: a vertical swipe that stepped is posted to the host once hello has gone', async () => {
  const { b, h, f } = make();
  await flush(f);
  assert.equal(b.swipeStepRequested(), true);
  assert.deepEqual(h.msgs.filter((m) => m.type === 'swipeStep'), [{ type: 'swipeStep' }]);
});

// 6b.9 (a): the tools tray is the app's while its view carries `toolsTray` (feature viewToolsTray).
test('viewToolsTray: the view puts the tray out or back; the page\'s own toggle is an intent', async () => {
  const h = recorder(); const f = frames(); const p = page();
  const manager = p.manager;
  const tb = manager.toolbar;
  tb._toggleTools = function () { this.toolsOpen = !this.toolsOpen; };
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  b.attach(manager);
  assert.ok(FEATURES.includes('viewToolsTray'));
  await flush(f);
  assert.ok(h.msgs.find((m) => m.type === 'hello').features.includes('viewToolsTray'));
  // an older app: a view without the field leaves the tray, and the page's toggle still works itself
  b.view({ rev: 1, panels: panels({}) });
  assert.equal(tb.toolsOpen, false);
  tb._toggleTools(); assert.equal(tb.toolsOpen, true);
  tb._toggleTools(); assert.equal(tb.toolsOpen, false);
  assert.equal(h.msgs.filter((m) => m.type === 'intent').length, 0);
  // a view that carries it
  b.view({ rev: 2, panels: panels({}), toolsTray: true });
  assert.equal(tb.toolsOpen, true);
  b.view({ rev: 2, panels: panels({}), toolsTray: true });   // idempotent
  assert.equal(tb.toolsOpen, true);
  tb._toggleTools();   // the tray's own close: an intent, and nothing changes yet
  assert.equal(tb.toolsOpen, true);
  assert.deepEqual(h.msgs.filter((m) => m.type === 'intent').pop(), { type: 'intent', intent: 'toolsTray', open: false, rev: 2 });
  b.view({ rev: 3, panels: panels({}), toolsTray: false });
  assert.equal(tb.toolsOpen, false);
  tb._toggleTools();   // opened by the page itself: an intent as well
  assert.equal(tb.toolsOpen, false);
  assert.deepEqual(h.msgs.filter((m) => m.type === 'intent').pop(), { type: 'intent', intent: 'toolsTray', open: true, rev: 3 });
  // the toggleTools command (an older app) is the bridge's own change, never an intent
  const n = h.msgs.filter((m) => m.type === 'intent').length;
  assert.equal(b.command('toggleTools'), true);
  assert.equal(tb.toolsOpen, true);
  assert.equal(h.msgs.filter((m) => m.type === 'intent').length, n);
});

// ---- item 269: the Work Queue in a panel region, opened by the view ---------------------

import { createPanelHost } from '../resources/js/panel-host.js';

// A window as panel-host.js reads it, its listeners fired by hand like the page's own events.
function regionWin(width = 669, height = 951) {
  const listeners = {};
  return {
    innerWidth: width, innerHeight: height,
    document: { body: { appendChild() {} }, createElement: (tag) => ({ tag }),
      documentElement: { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {} } },
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
    fire: (t, detail) => { for (const fn of listeners[t] || []) fn({ detail }); },
  };
}
const BOOK = { insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: { x: 0, y: 481, width: 669, height: 470 }, hinge: { x: 0, y: 471, width: 669, height: 10 } };

// The bridge on the real panel host in a region, its sidebar and Exposé announcing themselves the
// way the page's components do, and the Last used panel and preview as panel-host.js drives them.
function makeRegion() {
  const win = regionWin();
  const h = recorder(); const f = frames(); const p = page();
  const { ex, sidebar, pip, manager } = p;
  sidebar.collapsed = true; sidebar.region = false; sidebar._peeking = false;
  // The real sidebar's collapse is reflected on the toolbar (state.sidebarOpen) and announced.
  let col = true;
  Object.defineProperty(sidebar, 'collapsed', { get: () => col, set: (v) => { col = !!v; manager.toolbar.collapsed = col; win.fire('tmuxtogo-sidebar-collapsed', { collapsed: col }); }, configurable: true });
  ex.region = false;
  const open0 = ex.openOverlay, close0 = ex.closeOverlay;
  ex.openOverlay = function (m) { if (this.open) { this.mode = m === 'queue' ? 'queue' : m === 'windows' ? 'windows' : this.mode; } else open0.call(this, m); win.fire('tmuxtogo-expose-open', { open: true, mode: this.mode }); };
  ex.closeOverlay = function () { if (!this.open) return; close0.call(this); win.fire('tmuxtogo-expose-open', { open: false }); };
  const lu = { shown: false, show() { this.shown = true; }, hide() { this.shown = false; }, overlayOpen: false };
  manager.ensureLastUsedPanel = () => { manager.lastUsedPanel = lu; return lu; };
  const ph = createPanelHost({ win });
  const b = createHostBridge({ handler: h, schedule: f.schedule, panels: ph });
  b.attach(manager);
  b.setProfile(BOOK);
  return { b, h, f, ph, ex, sidebar, pip, lu, manager };
}

for (const [from, shown] of [
  ['windows', { windows: true }],
  ['marks', { marks: true }],
  ['pinned', { pinned: { presentation: 'region' } }],
  ['expose', { expose: true }],
  ['lastUsed', { lastUsed: true }],
  ['nothing', {}],
]) {
  test(`item 269: in a region the view's Work Queue replaces ${from}: queue open, sidebar closed, Exposé the panel`, async () => {
    const { b, h, f, ph, ex, sidebar, pip, lu } = makeRegion();
    await flush(f);
    const P = (s) => Object.fromEntries(VIEW_PANELS.map((id) => [id, typeof s[id] === 'object' ? { shown: true, ...s[id] } : { shown: !!s[id] }]));
    assert.equal(b.view({ rev: 1, panels: P(shown) }), true);
    assert.equal(b.view({ rev: 2, panels: P({ workQueue: true }) }), true);
    assert.equal(ex.open && ex.mode, 'queue', 'the queue is open');
    assert.equal(ph.panel, 'expose', 'the region\'s panel is Exposé (the queue is its mode)');
    assert.equal(sidebar.collapsed, true, 'the Windows list is not drawn over the queue');
    assert.equal(pip.placement, 'parked', 'the preview is out of the region');
    assert.equal(lu.shown, false, 'Last used is out of the region');
    await flush(f);
    const st = h.msgs.filter((m) => m.type === 'state').at(-1).state;
    assert.equal(st.workQueueOpen, true);
    assert.equal(st.sidebarOpen, false);
    assert.equal(st.panel, 'expose');
    // Leaving the queue for another panel.
    assert.equal(b.view({ rev: 3, panels: P({ windows: true }) }), true);
    assert.equal(ex.open, false, 'the queue closed');
    assert.equal(sidebar.collapsed, false);
    assert.equal(ph.panel, 'windows');
    assert.equal(b.view({ rev: 4, panels: P({ workQueue: true }) }), true);
    assert.equal(b.view({ rev: 5, panels: P({ expose: true }) }), true);
    assert.equal(ex.open && ex.mode, 'windows');
    assert.equal(ph.panel, 'expose');
    assert.equal(sidebar.collapsed, true);
    assert.equal(b.view({ rev: 6, panels: P({ workQueue: true }) }), true);
    assert.equal(b.view({ rev: 7, panels: P({}) }), true);
    assert.equal(ex.open, false);
    assert.equal(ph.panel, 'none');
  });
}

// ---- item 295: the view's `keys` ring, drawn by the manager (feature viewKeys) ----
test('viewKeys: the view hands the manager where the keys go; a view without it hands null', async () => {
  const h = recorder(); const f = frames(); const p = page();
  const manager = p.manager;
  const seen = [];
  manager.setHostKeys = (k) => seen.push(k);
  const b = createHostBridge({ handler: h, schedule: f.schedule });
  b.attach(manager);
  assert.ok(FEATURES.includes('viewKeys'));
  await flush(f);
  assert.ok(h.msgs.find((m) => m.type === 'hello').features.includes('viewKeys'));
  b.view({ rev: 1, panels: panels({}) });
  b.view({ rev: 2, panels: panels({}), keys: 'sidebar' });
  b.view({ rev: 3, panels: panels({}), keys: 'terminal' });
  b.view({ rev: 4, panels: panels({}), keys: 'bogus' });
  assert.deepEqual(seen, [null, 'sidebar', 'terminal', null]);
});

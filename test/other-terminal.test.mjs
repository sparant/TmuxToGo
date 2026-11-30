// The other terminal (resources/js/other-terminal.js) and its bridge surface
// (host-bridge.js: the profile field `views`, the command otherTerminal, state.otherTerminal).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OTHER_ARRANGES, viewsCapped, normalizeOtherArgs, nextOtherState, otherPlacement, keyboardInsetUp, otherStartWindow, storedOther, otherSectionPatch,
  INITIAL_OTHER, closeViewCommand, CLOSE_VIEW_INTENT,
} from '../resources/js/other-terminal.js';
import {
  createHostBridge, normalizeProfile, OTHER_TERMINAL_FEATURE, OTHER_TERMINAL_COMMANDS, COMMANDS,
  VIEW_OTHER_TERMINAL_FEATURE, VIEW_FOCUS_FEATURE,
} from '../resources/js/host-bridge.js';

// ---- the pure part --------------------------------------------------------------

test('the four arrangements', () => {
  assert.deepEqual([...OTHER_ARRANGES], ['replace', 'stacked', 'sideBySide', 'panel']);
});

test('views two caps the page; anything else does not', () => {
  assert.equal(viewsCapped({ views: 'two' }), true);
  for (const p of [null, {}, { views: 'Two' }, { views: 2 }, { views: true }, 'two']) assert.equal(viewsCapped(p), false);
});

test('the argument: only known fields of the right type, else null', () => {
  assert.deepEqual(normalizeOtherArgs({ on: true, arrange: 'stacked' }), { on: true, arrange: 'stacked' });
  assert.deepEqual(normalizeOtherArgs({ on: false, away: true }), { on: false, away: true });
  assert.deepEqual(normalizeOtherArgs({ window: '@12', session: 'dev', on: true }), { window: '@12', session: 'dev', on: true });
  assert.deepEqual(normalizeOtherArgs({ on: true, extra: 1 }), { on: true });
  for (const bad of [null, undefined, 'on', [], {}, { on: 'yes' }, { arrange: 'grid' }, { window: '12' }, { window: 5 },
    { away: 1 }, { session: 3 }, { extra: 1 }]) {
    assert.equal(normalizeOtherArgs(bad), null, JSON.stringify(bad));
  }
});

test('state: on and arrange follow the command, other fields kept', () => {
  let s = nextOtherState(null, null);
  assert.deepEqual(s, { ...INITIAL_OTHER });
  assert.equal(s.on, false, 'off by default');
  s = nextOtherState(s, { arrange: 'stacked' });
  assert.deepEqual(s, { on: false, arrange: 'stacked', away: false });
  s = nextOtherState(s, { on: true });
  assert.deepEqual(s, { on: true, arrange: 'stacked', away: false });
  s = nextOtherState(s, { arrange: 'sideBySide' });
  assert.equal(s.on, true);
  assert.equal(s.arrange, 'sideBySide');
});

test('state: away turns it off here; a window handed back or an on ends away', () => {
  let s = nextOtherState({ on: true, arrange: 'replace', away: false }, { on: false, away: true });
  assert.deepEqual(s, { on: false, arrange: 'replace', away: true });
  // away with on:true still means off here: the other window shows it.
  assert.equal(nextOtherState({ on: false }, { on: true, away: true }).on, false);
  const back = nextOtherState(s, { window: '@3', on: true });
  assert.deepEqual(back, { on: true, arrange: 'replace', away: false });
  const backOff = nextOtherState(s, { window: '@3' });
  assert.deepEqual(backOff, { on: false, arrange: 'replace', away: false });
});

test('placement for each arrangement', () => {
  assert.deepEqual(otherPlacement({ on: false, arrange: 'stacked' }), { tree: 'main', panel: false, park: 'other' });
  assert.deepEqual(otherPlacement({ on: true, arrange: 'replace' }), { tree: 'other', panel: false, park: 'main' });
  assert.deepEqual(otherPlacement({ on: true, arrange: 'stacked' }), { tree: 'col', panel: false, park: null });
  assert.deepEqual(otherPlacement({ on: true, arrange: 'sideBySide' }), { tree: 'row', panel: false, park: null });
  assert.deepEqual(otherPlacement({ on: true, arrange: 'panel' }, { regionActive: true }), { tree: 'main', panel: true, park: null });
  assert.deepEqual(otherPlacement({ on: true, arrange: 'panel' }, { regionActive: false }), { tree: 'main', panel: false, park: 'other' });
  assert.deepEqual(otherPlacement({ on: true, arrange: 'replace', away: true }), { tree: 'main', panel: false, park: 'other' });
});

test('start window: the remembered one while alive and free, else the pick, else none', () => {
  const pick = { id: '@7', session: 's' };
  const remembered = { window: '@2', session: 'dev' };
  assert.deepEqual(otherStartWindow({ remembered, live: new Set(['@2', '@7']), occupied: new Set(['@1']), pick }), { id: '@2', session: 'dev' });
  assert.deepEqual(otherStartWindow({ remembered, live: new Set(['@7']), occupied: new Set(), pick }), pick, 'gone');
  assert.deepEqual(otherStartWindow({ remembered, live: new Set(['@2']), occupied: new Set(['@2']), pick }), pick, 'shown elsewhere');
  assert.deepEqual(otherStartWindow({ remembered, live: new Set(), pick }), { id: '@2', session: 'dev' }, 'liveness unknown: trusted');
  assert.deepEqual(otherStartWindow({ remembered: null, pick }), pick, 'first use: the pick');
  assert.equal(otherStartWindow({ remembered: null, pick: null }), null);
});

test('what the store keeps', () => {
  assert.deepEqual(storedOther({ window: '@4', session: 'dev', junk: 1 }), { window: '@4', session: 'dev' });
  assert.deepEqual(storedOther({ window: '@4' }), { window: '@4', session: '' });
  for (const bad of [null, {}, { window: 4 }, { window: 'x' }]) assert.equal(storedOther(bad), null);
});

test('the other terminal remembers its window as an item ref (item 106)', () => {
  assert.deepEqual(otherSectionPatch('@4', 'dev'), { window: 'tmux:@4', session: 'dev' });
  assert.deepEqual(storedOther(otherSectionPatch('@4', 'dev')), { window: '@4', session: 'dev' });
  assert.equal(storedOther({ window: 'service:g' }), null);
});

// ---- the bridge -------------------------------------------------------------------

const recorder = () => {
  const msgs = [];
  return { msgs, postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) };
};
const frames = () => {
  const q = [];
  return { schedule: (fn) => q.push(fn), run: () => { const fs = q.splice(0); fs.forEach((f) => f()); return fs.length; } };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

// A manager with the other terminal's surface, recording what the bridge asks of it.
function fakeManager() {
  const calls = [];
  const toolbar = { updateComplete: Promise.resolve(true), linkState: 'live' };
  const m = {
    toolbar,
    sidebar: { collapsed: true },
    cap: false,
    region: null,
    other: { on: false, arrange: 'replace', window: null, away: false },
    setViewsCap(on) { calls.push(['cap', on]); this.cap = on; },
    setOtherRegion(a) { this.region = a; },
    otherTerminal(args) { calls.push(['other', args]); Object.assign(this.other, args); return true; },
    otherTerminalState() { return { ...this.other }; },
  };
  return { m, calls };
}

// A panel host stand-in: `panel` null without a region, else what it shows.
function fakePanels(panel = null) {
  let notify = () => {};
  const p = {
    panel, shown: [],
    apply() {}, attach(_m, fn) { notify = fn; },
    show(name) { p.panel = name; p.shown.push(name); notify(); return true; },
    get echo() { return null; },
    fire() { notify(); },
  };
  return p;
}

test('normalizeProfile: the views field only with the feature, only "two"', () => {
  assert.equal('views' in normalizeProfile({ views: 'two' }), false, 'no field without the feature');
  assert.equal(normalizeProfile({ views: 'two' }, null, { twoViews: true }).views, 'two');
  for (const v of [undefined, 'three', 2, true, null]) assert.equal(normalizeProfile({ views: v }, null, { twoViews: true }).views, null);
});

test('hello lists the feature and the command only with the other terminal', async () => {
  const h = recorder();
  const { m } = fakeManager();
  const b = createHostBridge({ handler: h, otherTerminal: true, init: { profile: { views: 'two' } } });
  b.attach(m);
  await tick();
  const hello = h.msgs[0];
  assert.ok(hello.features.includes(OTHER_TERMINAL_FEATURE));
  assert.deepEqual(hello.commands.slice(-OTHER_TERMINAL_COMMANDS.length), [...OTHER_TERMINAL_COMMANDS]);
  assert.deepEqual(hello.state.otherTerminal, { on: false, arrange: 'replace', window: null, away: false });
  assert.equal(hello.profile.views, 'two');

  const h2 = recorder();
  const plain = createHostBridge({ handler: h2 });
  plain.attach(fakeManager().m);
  await tick();
  assert.equal(h2.msgs[0].features.includes(OTHER_TERMINAL_FEATURE), false);
  assert.deepEqual(h2.msgs[0].commands, [...COMMANDS]);
  assert.equal('otherTerminal' in h2.msgs[0].state, false);
  assert.equal(plain.command('otherTerminal', { on: true }), false);
});

test('the profile sets the cap on the page, and a profile without it lifts it', () => {
  const { m, calls } = fakeManager();
  const b = createHostBridge({ handler: recorder(), otherTerminal: true, init: { profile: { views: 'two' } } });
  b.attach(m);
  assert.equal(m.cap, true);
  b.setProfile({});
  assert.equal(m.cap, false);
  b.setProfile({ views: 'two' });
  assert.equal(m.cap, true);
  assert.deepEqual(calls.filter((c) => c[0] === 'cap').map((c) => c[1]), [true, false, true]);
});

test('otherTerminal: refused without the cap or with a bad argument; passed through otherwise', () => {
  const { m, calls } = fakeManager();
  const b = createHostBridge({ handler: recorder(), otherTerminal: true });
  b.attach(m);
  assert.equal(b.command('otherTerminal', { on: true }), false, 'not capped');
  b.setProfile({ views: 'two' });
  assert.equal(b.command('otherTerminal', 'on'), false);
  assert.equal(b.command('otherTerminal'), false);
  assert.equal(b.command('otherTerminal', { on: true, arrange: 'stacked' }), true);
  assert.deepEqual(calls.filter((c) => c[0] === 'other').map((c) => c[1]), [{ on: true, arrange: 'stacked' }]);
});

test('state.otherTerminal follows the page (one message per frame)', async () => {
  const h = recorder();
  const f = frames();
  const { m } = fakeManager();
  const b = createHostBridge({ handler: h, schedule: f.schedule, otherTerminal: true, init: { profile: { views: 'two' } } });
  b.attach(m);
  await tick();
  f.run();
  h.msgs.length = 0;
  b.command('otherTerminal', { on: true, arrange: 'sideBySide' });
  m.other.window = '@5';
  f.run();
  const st = h.msgs.filter((x) => x.type === 'state').pop()?.state;
  assert.deepEqual(st.otherTerminal, { on: true, arrange: 'sideBySide', window: '@5', away: false });
});

test('panel: turning it on there empties the region; a panel shown there turns it off', () => {
  const { m, calls } = fakeManager();
  const panels = fakePanels('windows');
  const b = createHostBridge({ handler: recorder(), panels, otherTerminal: true, init: { profile: { views: 'two' } } });
  b.attach(m);
  assert.equal(b.command('otherTerminal', { on: true, arrange: 'panel' }), true);
  assert.deepEqual(panels.shown, ['none'], 'the region is emptied for it');
  assert.equal(m.region, true, 'the page knows a region is there');
  assert.equal(m.other.on, true);
  // The host (or the page) shows Exposé in the region: the other terminal gives way.
  panels.show('expose');
  assert.deepEqual(calls.filter((c) => c[0] === 'other').pop()[1], { on: false });
  // Arranged otherwise, a panel shown changes nothing.
  m.other = { on: true, arrange: 'stacked', window: null, away: false };
  const n = calls.length;
  panels.show('windows');
  assert.equal(calls.length, n);
});

// ---- the hand-off to a second app window: the start window and state.mainWindow ----------

import { pageStartWindow } from '../resources/js/view-identity.js';

test('a view page opened with start=@N starts there; only a named view of a hosted page', () => {
  assert.deepEqual(pageStartWindow({ search: '?view=other&start=@7&startSession=dev', hosted: true }), { id: '@7', session: 'dev' });
  assert.deepEqual(pageStartWindow({ search: '?view=other&start=@7', hosted: true }), { id: '@7', session: '' });
  assert.equal(pageStartWindow({ search: '?start=@7', hosted: true }), null, 'the primary view has no start');
  assert.equal(pageStartWindow({ search: '?view=other&start=@7', hosted: false }), null, 'a browser never');
  assert.equal(pageStartWindow({ search: '?view=other&start=7', hosted: true }), null);
  assert.deepEqual(pageStartWindow({ search: '?view=other&start=@7&startSession=a%20b', hosted: true }), { id: '@7', session: '' }, 'a bad session is dropped');
});

test('state.mainWindow comes with the other terminal, from the page', async () => {
  const h = recorder();
  const { m } = fakeManager();
  m.mainWindowState = () => ({ window: '@3', session: 'dev' });
  const b = createHostBridge({ handler: h, otherTerminal: true, init: { profile: { views: 'two' } } });
  b.attach(m);
  await tick();
  assert.deepEqual(h.msgs[0].state.mainWindow, { window: '@3', session: 'dev' });
  const h2 = recorder();
  const plain = createHostBridge({ handler: h2 });
  plain.attach(fakeManager().m);
  await tick();
  assert.equal('mainWindow' in h2.msgs[0].state, false);
});

import { isSwapPick } from '../resources/js/other-terminal.js';
test('isSwapPick: only a window held by a parked view trades', () => {
  assert.equal(isSwapPick({ holder: true, parked: true }), true);
  assert.equal(isSwapPick({ holder: true, parked: false }), false);
  assert.equal(isSwapPick({ holder: false, parked: false }), false);
  assert.equal(isSwapPick(), false);
});

test('keyboard up, stacked: only the focused view shows, the other parks; down: both', () => {
  const st = { on: true, arrange: 'stacked', away: false };
  assert.equal(otherPlacement(st, { keyboardUp: false }).tree, 'col');
  assert.deepEqual(otherPlacement(st, { keyboardUp: true, focused: 'main' }),
    { tree: 'main', panel: false, park: 'other', collapsed: true });
  assert.deepEqual(otherPlacement(st, { keyboardUp: true, focused: 'other' }),
    { tree: 'other', panel: false, park: 'main', collapsed: true });
  // other arrangements and an off state are not touched by the keyboard
  assert.equal(otherPlacement({ ...st, arrange: 'sideBySide' }, { keyboardUp: true }).tree, 'row');
  assert.equal(otherPlacement({ ...st, arrange: 'replace' }, { keyboardUp: true, focused: 'main' }).tree, 'other');
  assert.equal(otherPlacement({ ...st, on: false }, { keyboardUp: true, focused: 'other' }).tree, 'main');
});

test('the host keyboard is a bottom inset of 120 px or more, not a home indicator', () => {
  assert.equal(keyboardInsetUp(0), false);
  assert.equal(keyboardInsetUp(34), false);
  assert.equal(keyboardInsetUp(119), false);
  assert.equal(keyboardInsetUp(120), true);
  assert.equal(keyboardInsetUp(336), true);
  assert.equal(keyboardInsetUp(undefined), false);
  assert.equal(keyboardInsetUp(NaN), false);
});

// ---- closing one of the two by hand (worklist item 157) ---------------------------

test('promote is a boolean field of the argument', () => {
  assert.deepEqual(normalizeOtherArgs({ on: false, promote: true }), { on: false, promote: true });
  assert.equal(normalizeOtherArgs({ on: false, promote: 'yes' }), null);
});

test('a view closes by hand only while both are drawn; the main one promotes the other', () => {
  assert.equal(CLOSE_VIEW_INTENT, 'closeView');
  const side = otherPlacement({ on: true, arrange: 'sideBySide' });
  const stacked = otherPlacement({ on: true, arrange: 'stacked' });
  const panel = otherPlacement({ on: true, arrange: 'panel' }, { regionActive: true });
  for (const place of [side, stacked, panel]) {
    assert.deepEqual(closeViewCommand(place, 'other'), { on: false });
    assert.deepEqual(closeViewCommand(place, 'main'), { on: false, promote: true });
  }
  // One view drawn: nothing to close it into.
  for (const place of [
    otherPlacement({ on: false, arrange: 'sideBySide' }),
    otherPlacement({ on: true, arrange: 'replace' }),
    otherPlacement({ on: true, arrange: 'stacked' }, { keyboardUp: true }),
    otherPlacement({ on: true, arrange: 'panel' }, { regionActive: false }),
    otherPlacement({ on: true, arrange: 'sideBySide', away: true }),
  ]) {
    assert.equal(closeViewCommand(place, 'main'), null, JSON.stringify(place));
    assert.equal(closeViewCommand(place, 'other'), null, JSON.stringify(place));
  }
  assert.equal(closeViewCommand(side, 'reader'), null);
  assert.equal(closeViewCommand(null, 'main'), null);
});

test('the state after a close: off, the arrangement kept', () => {
  const s = nextOtherState({ on: true, arrange: 'sideBySide', away: false }, normalizeOtherArgs({ on: false, promote: true }));
  assert.deepEqual(s, { on: false, arrange: 'sideBySide', away: false });
});

// ---- the view carries the other terminal and the focus (HANDOFF-press.md, feat/press-transitions) ----

const panelsOff = () => Object.fromEntries(['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'].map((id) => [id, { shown: false }]));

function twoManager() {
  const { m, calls } = fakeManager();
  m.focused = 'main';
  m.focusedTerminal = function () { return this.other.on ? this.focused : null; };
  m.focusTerminal = function (w) { calls.push(['focus', w]); this.focused = w; return true; };
  m.terminalOf = (view) => view;   // the fake's views are named by their terminal
  m.focusByTap = function (view) { calls.push(['tap', view]); this.focused = view; };
  return { m, calls };
}

test('hello lists viewOtherTerminal and viewFocus only with the other terminal', async () => {
  const h = recorder();
  createHostBridge({ handler: h, otherTerminal: true, init: { profile: { views: 'two' } } }).attach(fakeManager().m);
  await tick();
  assert.ok(h.msgs[0].features.includes(VIEW_OTHER_TERMINAL_FEATURE));
  assert.ok(h.msgs[0].features.includes(VIEW_FOCUS_FEATURE));
  const h2 = recorder();
  createHostBridge({ handler: h2 }).attach(fakeManager().m);
  await tick();
  assert.equal(h2.msgs[0].features.includes(VIEW_OTHER_TERMINAL_FEATURE), false);
});

test('a view puts the other terminal up as its description says; the same view again sends nothing', () => {
  const { m, calls } = twoManager();
  const b = createHostBridge({ handler: recorder(), otherTerminal: true, init: { profile: { views: 'two' } } });
  b.attach(m);
  assert.equal(b.view({ rev: 1, panels: panelsOff(), otherTerminal: { shown: true, arrange: 'stacked', rect: null } }), true);
  assert.deepEqual(calls.filter((c) => c[0] === 'other').map((c) => c[1]), [{ on: true, arrange: 'stacked' }]);
  b.view({ rev: 2, panels: panelsOff(), otherTerminal: { shown: true, arrange: 'stacked', rect: null } });
  assert.equal(calls.filter((c) => c[0] === 'other').length, 1, 'idempotent');
  b.view({ rev: 3, panels: panelsOff(), otherTerminal: { shown: false, arrange: 'replace', rect: null } });
  assert.deepEqual(calls.filter((c) => c[0] === 'other').at(-1)[1], { on: false });
  // a view from an older app (no otherTerminal) leaves it alone
  m.other.on = true;
  b.view({ rev: 4, panels: panelsOff() });
  assert.equal(m.other.on, true);
});

test('the focus: the view moves it, a tap on the other terminal is an intent while both show', () => {
  const { m, calls } = twoManager();
  const h = recorder();
  const b = createHostBridge({ handler: h, otherTerminal: true, init: { profile: { views: 'two' } } });
  b.attach(m);
  // before any view: a tap focuses as before
  m.other.on = true;
  m.focusByTap('other');
  assert.equal(m.focused, 'other');
  m.focused = 'main';
  b.view({ rev: 5, panels: panelsOff(), otherTerminal: { shown: true, arrange: 'stacked', rect: null }, focus: 'main' });
  assert.equal(calls.filter((c) => c[0] === 'focus').length, 0, 'already there');
  m.focusByTap('other');
  assert.equal(m.focused, 'main', 'the tap changed nothing');
  assert.deepEqual(h.msgs.filter((x) => x.type === 'intent'), [{ type: 'intent', intent: 'focus', terminal: 'other', rev: 5 }]);
  m.focusByTap('main');
  assert.equal(h.msgs.filter((x) => x.type === 'intent').length, 1, 'a tap on the focused one is no intent');
  b.view({ rev: 6, panels: panelsOff(), otherTerminal: { shown: true, arrange: 'stacked', rect: null }, focus: 'other' });
  assert.equal(m.focused, 'other');
  // one terminal on screen: a tap focuses as before, no intent
  m.other.on = false;
  m.focusByTap('main');
  assert.equal(h.msgs.filter((x) => x.type === 'intent').length, 1);
});

test('state.pinsSaved reports the saved Float/Mount with the other terminal, once the pip says', async () => {
  const h = recorder();
  const { m } = fakeManager();
  m.pip = { savedFloat: true };
  createHostBridge({ handler: h, otherTerminal: true, init: { profile: { views: 'two' } } }).attach(m);
  await tick();
  assert.equal(h.msgs[0].state.pinsSaved, 'float');
  const h2 = recorder();
  const { m: m2 } = fakeManager();
  createHostBridge({ handler: h2, otherTerminal: true, init: { profile: { views: 'two' } } }).attach(m2);
  await tick();
  assert.equal(h2.msgs[0].state.pinsSaved, null, 'no pip yet: not said');
  const h3 = recorder();
  createHostBridge({ handler: h3 }).attach(fakeManager().m);
  await tick();
  assert.equal('pinsSaved' in h3.msgs[0].state, false, 'the desktop: no field');
});

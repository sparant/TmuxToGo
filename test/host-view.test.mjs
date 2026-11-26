// The bridge applies a view (feature `view`): resources/js/host-bridge.js applyView.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostBridge, FEATURES } from '../resources/js/host-bridge.js';
import { VIEW_PANELS } from '../resources/js/view-apply.js';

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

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

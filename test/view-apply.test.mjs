// The view's pure parts (resources/js/view-apply.js, view-gate.js, view-feeds.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeView, panelTarget, currentPanel, planPanel, profileFor, planOther, planFocus, VIEW_PANELS } from '../resources/js/view-apply.js';
import { createViewGate, installGate } from '../resources/js/view-gate.js';
import { createFeedReconciler, planFeeds, byWindow } from '../resources/js/view-feeds.js';

const panels = (shown = {}) => Object.fromEntries(VIEW_PANELS.map((id) => [id, { shown: !!shown[id] === true || typeof shown[id] === 'object' ? true : false, ...(typeof shown[id] === 'object' ? shown[id] : {}) }]));

test('a view needs an integer rev; unknown parts are dropped', () => {
  for (const v of [null, undefined, 'x', [], {}, { rev: 1.5 }, { rev: -1 }, { rev: '3' }]) assert.equal(normalizeView(v), null);
  const v = normalizeView({ rev: 4, recents: 'bogus', feeds: ['pinnedTiles', 'nope'], panels: { expose: { shown: true, x: 1 } } });
  assert.equal(v.rev, 4);
  assert.equal(v.recents, null);
  assert.deepEqual(v.feeds, ['pinnedTiles']);
  assert.equal(v.panels.expose.shown, true);
  assert.equal(v.panels.windows.shown, false);
  assert.equal(normalizeView({ rev: 0 }).panels, null);
});

test('panelTarget picks the one panel shown', () => {
  const t = (shown) => panelTarget(normalizeView({ rev: 1, panels: panels(shown) }));
  assert.deepEqual(t({}), { kind: 'none', section: null });
  assert.deepEqual(t({ expose: true }), { kind: 'expose', section: null });
  assert.deepEqual(t({ workQueue: true }), { kind: 'workQueue', section: null });
  assert.deepEqual(t({ marks: true }), { kind: 'sidebar', section: 'marks' });
  assert.deepEqual(t({ windows: { collapsed: true } }), { kind: 'none', section: null });
  assert.deepEqual(t({ pinned: { presentation: 'region' } }), { kind: 'pinned', section: null });
  assert.deepEqual(t({ pinned: { presentation: 'docked' } }), { kind: 'none', section: null });
  assert.equal(panelTarget(normalizeView({ rev: 1 })), null);
});

test('planPanel: nothing when already there, explicit on/off forms otherwise', () => {
  const none = { kind: 'none', section: null };
  const ex = { kind: 'expose', section: null };
  const sb = (section) => ({ kind: 'sidebar', section });
  assert.deepEqual(planPanel(ex, ex), []);
  assert.deepEqual(planPanel(sb('marks'), sb('marks')), []);
  assert.deepEqual(planPanel(none, ex), [['setExpose', true]]);
  assert.deepEqual(planPanel(ex, none), [['setExpose', false]]);
  assert.deepEqual(planPanel(ex, sb('windows')), [['setExpose', false], ['setSidebar', { open: true, section: 'windows' }]]);
  assert.deepEqual(planPanel(sb('windows'), sb('marks')), [['setSidebar', { open: true, section: 'marks' }]]);
  assert.deepEqual(planPanel({ kind: 'workQueue', section: null }, ex), [['setExpose', true]]);
  assert.deepEqual(planPanel(none, { kind: 'lastUsed', section: null }), [['setLastUsed', true]]);
  assert.deepEqual(planPanel(none, { kind: 'pinned', section: null }), [['setPreviewShown', true]]);
  // in a region
  assert.deepEqual(planPanel(none, ex, { region: true }), [['showPanel', 'expose']]);
  assert.deepEqual(planPanel(ex, sb('clipboard'), { region: true }), [['showPanel', 'clipboard']]);
  assert.deepEqual(planPanel(ex, none, { region: true }), [['showPanel', 'none']]);
  assert.deepEqual(planPanel(none, { kind: 'pinned', section: null }, { region: true }), [['showPanel', 'preview']]);
});

test('currentPanel reads the page state', () => {
  assert.deepEqual(currentPanel({ state: { exposeOpen: true } }), { kind: 'expose', section: null });
  assert.deepEqual(currentPanel({ state: { sidebarSection: 'all' } }), { kind: 'sidebar', section: 'all' });
  assert.deepEqual(currentPanel({ state: {}, region: true, panel: 'preview' }), { kind: 'pinned', section: null });
  assert.deepEqual(currentPanel({ state: {}, region: true, panel: 'none' }), { kind: 'none', section: null });
  assert.deepEqual(currentPanel({ state: {}, pinnedFullOpen: true }), { kind: 'pinned', section: null });
});

test('profileFor lays the recents place and docked-or-floating over the profile', () => {
  assert.equal(profileFor(normalizeView({ rev: 1 }), {}), null);
  const cur = { toolbar: 'recents', toolbarPlace: 'terminals' };
  assert.deepEqual(profileFor(normalizeView({ rev: 1, recents: 'panelTop' }), cur),
    { toolbar: 'recents', toolbarPlace: 'panel', toolbarHidden: false });
  assert.equal(profileFor(normalizeView({ rev: 1, recents: 'hidden' }), cur).toolbarHidden, true);
  assert.equal(profileFor(normalizeView({ rev: 1, pinnedBar: { docked: false } }), cur).pins, 'viewFloating');
  assert.equal(profileFor(normalizeView({ rev: 1, pinnedBar: { docked: true } }), cur).pins, 'viewDocked');
  assert.equal(profileFor(normalizeView({ rev: 1, profile: { toolbar: 'full' } }), cur).toolbar, 'full');
});

// ---- the gate ----------------------------------------------------------------

function fakeManager() {
  const log = [];
  const ex = { open: false, mode: 'windows', openOverlay(m) { log.push(['open', m]); this.open = true; this.mode = m === 'queue' ? 'queue' : 'windows'; }, closeOverlay() { log.push(['close']); this.open = false; } };
  const sidebar = { collapsed: true, section: null, toggleCollapsed() { log.push(['toggle']); this.collapsed = !this.collapsed; } };
  const panelHost = { panel: 'none', show(n) { log.push(['show', n]); ex.open && n !== 'expose' && ex.closeOverlay(); this.panel = n; return true; } };
  const pip = { _hidden: false, _fullOn: false, _fullOpen: false, setHidden(h) { log.push(['hide', h]); this._hidden = !!h; }, setFullOpen(o) { this._fullOpen = !!o; return true; } };
  return { log, manager: { expose: ex, sidebar, pip }, panelHost };
}

test('without a writer the gate changes nothing', () => {
  const posts = [];
  const gate = createViewGate({ post: (m) => posts.push(m) });
  const { manager, panelHost, log } = fakeManager();
  installGate(gate, manager, panelHost);
  manager.expose.openOverlay();
  manager.sidebar.toggleCollapsed();
  assert.deepEqual(posts, []);
  assert.deepEqual(log, [['open', undefined], ['toggle']]);
});

test('with a writer a tap is an intent and changes nothing; the bridge itself passes through', () => {
  const posts = [];
  const gate = createViewGate({ post: (m) => posts.push(m) });
  const { manager, panelHost, log } = fakeManager();
  installGate(gate, manager, panelHost);
  gate.setWriter(true, 7);
  manager.expose.openOverlay();
  assert.deepEqual(posts.pop(), { type: 'intent', intent: 'openPanel', panel: 'expose', rev: 7 });
  assert.equal(manager.expose.open, false);
  manager.sidebar.toggleCollapsed();
  assert.deepEqual(posts.pop(), { type: 'intent', intent: 'openPanel', panel: 'windows', rev: 7 });
  assert.equal(manager.sidebar.collapsed, true);
  assert.equal(panelHost.show('none'), true);   // already none: not a tap
  panelHost.show('marks');
  assert.deepEqual(posts.pop(), { type: 'intent', intent: 'pick', panel: 'marks', rev: 7 });
  manager.pip.setHidden(true);
  assert.deepEqual(posts.pop(), { type: 'intent', intent: 'closePanel', panel: 'preview', rev: 7 });
  manager.pip.setHidden(false);   // already shown: runs as before
  assert.equal(posts.length, 0);
  assert.deepEqual(log, [['show', 'none'], ['hide', false]]);
  gate.run(() => manager.expose.openOverlay('queue'));
  assert.deepEqual(log.at(-1), ['open', 'queue']);
  assert.equal(posts.length, 0);
  // a close of what is open is an intent too; a no-op close is not
  manager.expose.closeOverlay();
  assert.deepEqual(posts.pop(), { type: 'intent', intent: 'closePanel', panel: 'workQueue', rev: 7 });
});

test('a call made inside a gated call is part of it', () => {
  const posts = [];
  const gate = createViewGate({ post: (m) => posts.push(m) });
  const { manager, panelHost, log } = fakeManager();
  installGate(gate, manager, panelHost);
  manager.expose.open = true;
  gate.setWriter(true, 1);
  gate.run(() => panelHost.show('marks'));   // the bridge: show closes Exposé inside
  assert.deepEqual(posts, []);
  assert.deepEqual(log.map((l) => l[0]), ['show', 'close']);
});

test('one of the two views closed by hand is a closeView intent with a writer, the page closes it without', () => {
  const posts = [];
  const gate = createViewGate({ post: (m) => posts.push(m) });
  const main = { id: 'main' };
  const other = { id: 'other' };
  const closed = [];
  const manager = {
    units: [main, other],
    both: true,
    twoViewClosable(v) { return this.both && (v === main || v === other); },
    closeTwoView(v) { if (!this.twoViewClosable(v)) return false; closed.push(v.id); return true; },
  };
  installGate(gate, manager, null);
  assert.equal(manager.closeTwoView(main), true);
  assert.deepEqual(closed, ['main']);
  assert.deepEqual(posts, []);
  gate.setWriter(true, 4);
  assert.equal(manager.closeTwoView(main), true);
  assert.deepEqual(posts.pop(), { type: 'intent', intent: 'closeView', view: 'main', rev: 4 });
  manager.closeTwoView(other);
  assert.deepEqual(posts.pop(), { type: 'intent', intent: 'closeView', view: 'other', rev: 4 });
  assert.deepEqual(closed, ['main'], 'with a writer the page closes nothing itself');
  // One view drawn: not a tap that changes anything (runs as before, answers false).
  manager.both = false;
  assert.equal(manager.closeTwoView(other), false);
  assert.equal(posts.length, 0);
  // The app's own command passes through.
  manager.both = true;
  gate.run(() => manager.closeTwoView(other));
  assert.deepEqual(closed, ['main', 'other']);
  assert.equal(posts.length, 0);
});

// ---- the feeds ---------------------------------------------------------------

test('planFeeds and byWindow key by window id', () => {
  const plan = planFeeds(new Set(['pinnedTiles', 'exposeTiles', 'hoverPreview']), {
    pinnedTiles: () => ['@1', '@2', '@1'], exposeTiles: () => 'all', hoverPreview: () => { throw new Error('x'); },
  });
  assert.deepEqual(plan.get('pinnedTiles'), ['@1', '@2']);
  assert.equal(plan.get('exposeTiles'), 'all');
  assert.deepEqual(plan.get('hoverPreview'), []);
  assert.deepEqual([...byWindow(plan)], [['@1', ['pinnedTiles']], ['@2', ['pinnedTiles']]]);
});

test('the reconciler is idempotent and rebinds on every call', () => {
  const calls = []; const reqs = [];
  let pinned = ['@1', '@2'];
  const r = createFeedReconciler({
    ids: { pinnedTiles: () => pinned, exposeTiles: () => 'all' },
    bind: { pinnedTiles: (ids) => calls.push(ids.slice()) },
    request: (ids, force) => reqs.push([ids, force]),
  });
  assert.deepEqual(r.reconcile(['pinnedTiles']), { added: ['@1', '@2'], removed: [] });
  assert.deepEqual(reqs, [[['@1', '@2'], true]]);
  assert.deepEqual(r.reconcile(['pinnedTiles']), { added: [], removed: [] });
  assert.equal(reqs.length, 1);                          // nothing primed twice
  assert.deepEqual(calls, [['@1', '@2'], ['@1', '@2']]); // the panel's bind is idempotent, so always called
  pinned = ['@2', '@3'];                                 // a remote push replaced the set
  assert.deepEqual(r.reconcile(['pinnedTiles']), { added: ['@3'], removed: ['@1'] });
  assert.deepEqual(r.reconcile([]), { added: [], removed: ['@2', '@3'] });
  assert.deepEqual(calls.at(-1), []);                    // undeclared: bound to none
  r.reconcile(['exposeTiles']);
  assert.deepEqual(reqs.at(-1), ['all', false]);
  r.reconcile(['exposeTiles']);
  assert.equal(reqs.filter((q) => q[0] === 'all').length, 1);
});

test('the other terminal and the focus: normalized only when the view carries them', () => {
  const plain = normalizeView({ rev: 1 });
  assert.equal('otherTerminal' in plain, false);
  assert.equal('focus' in plain, false);
  const v = normalizeView({ rev: 2, otherTerminal: { shown: true, arrange: 'stacked', rect: null }, focus: 'other' });
  assert.deepEqual(v.otherTerminal, { shown: true, arrange: 'stacked', rect: null });
  assert.equal(v.focus, 'other');
  assert.equal(normalizeView({ rev: 3, otherTerminal: { shown: true, arrange: 'bogus' } }).otherTerminal.arrange, 'replace');
  assert.deepEqual(normalizeView({ rev: 3, otherTerminal: { shown: false, rect: { x: 1, y: 2, w: 3, h: 4 } } }).otherTerminal.rect, { x: 1, y: 2, w: 3, h: 4 });
  assert.equal('otherTerminal' in normalizeView({ rev: 4, otherTerminal: { arrange: 'panel' } }), false, 'no shown: not a frame');
  assert.equal('focus' in normalizeView({ rev: 4, focus: 'left' }), false);
});

test('planOther: the command that takes the page to the view, idempotent', () => {
  const on = (arrange) => ({ shown: true, arrange, rect: null });
  const off = { shown: false, arrange: 'replace', rect: null };
  assert.deepEqual(planOther({ on: false, arrange: 'replace' }, on('stacked')), { on: true, arrange: 'stacked' });
  assert.equal(planOther({ on: true, arrange: 'stacked' }, on('stacked')), null);
  assert.deepEqual(planOther({ on: true, arrange: 'stacked' }, on('sideBySide')), { on: true, arrange: 'sideBySide' });
  assert.deepEqual(planOther({ on: true, arrange: 'panel' }, off), { on: false });
  assert.equal(planOther({ on: false, arrange: 'panel' }, off), null);
  assert.equal(planOther(null, off), null);
  assert.equal(planOther({ on: true, away: true, arrange: 'replace' }, off), null, 'shown in the other window: not this page\'s');
  assert.equal(planOther({ on: false }, undefined), null);
});

test('planFocus: only while both show, only a change', () => {
  assert.equal(planFocus('other', 'main'), 'other');
  assert.equal(planFocus('main', 'other'), 'main');
  assert.equal(planFocus('main', 'main'), null);
  assert.equal(planFocus('other', null), null, 'one terminal on screen');
  assert.equal(planFocus(undefined, 'main'), null);
});

test('a tile picked in the panel region is a windowPicked intent with a writer, nothing without (item 226)', () => {
  const posts = [];
  const gate = createViewGate({ post: (m) => posts.push(m) });
  const { manager, panelHost } = fakeManager();
  let ran = 0;
  manager.expose.regionPicked = function () { ran++; };
  manager.expose.region = true;
  installGate(gate, manager, panelHost);
  manager.expose.open = true;
  manager.expose.regionPicked();   // no writer: runs as before
  assert.equal(ran, 1);
  assert.deepEqual(posts, []);
  gate.setWriter(true, 9);
  manager.expose.regionPicked();
  assert.deepEqual(posts.pop(), { type: 'intent', intent: 'windowPicked', panel: 'expose', rev: 9 });
  assert.equal(ran, 1);
  manager.expose.region = false;   // the overlay closes itself on a pick: no intent
  manager.expose.regionPicked();
  assert.equal(posts.length, 0);
});

test('toolsTray: kept only as a boolean; planTray toggles only on a known difference', async () => {
  const { planTray } = await import('../resources/js/view-apply.js');
  assert.equal(normalizeView({ rev: 1, toolsTray: true }).toolsTray, true);
  assert.equal(normalizeView({ rev: 1, toolsTray: false }).toolsTray, false);
  assert.equal('toolsTray' in normalizeView({ rev: 1 }), false);
  assert.equal('toolsTray' in normalizeView({ rev: 1, toolsTray: 'yes' }), false);
  assert.equal(planTray(true, false), true);
  assert.equal(planTray(false, true), true);
  assert.equal(planTray(true, true), false);
  assert.equal(planTray(undefined, false), false);
  assert.equal(planTray(true, null), false);
});

// Item 269: in a panel region the Work Queue is Exposé in its queue mode, and the region's panel
// is set by showPanel only (panel-host.js: under a view writer the page's own Exposé event moves
// no panel). So opening the queue there over any other panel opens it AND makes Exposé the
// region's panel, which takes the sidebar, the preview and Last used out of the region.
test('planPanel in a region: any panel → the Work Queue opens it and makes it the region\'s panel', () => {
  const wq = { kind: 'workQueue', section: null };
  const R = { region: true };
  const open = [['setWorkQueue', true], ['showPanel', 'expose']];
  for (const cur of [
    { kind: 'sidebar', section: 'windows' },
    { kind: 'sidebar', section: 'marks' },
    { kind: 'sidebar', section: 'clipboard' },
    { kind: 'pinned', section: null },
    { kind: 'lastUsed', section: null },
    { kind: 'none', section: null },   // nothing, or the other terminal in the panel half
  ]) assert.deepEqual(planPanel(cur, wq, R), open, `${cur.kind}/${cur.section} → workQueue`);
  // From Exposé the region's panel is Exposé already: the queue is a mode switch in place.
  assert.deepEqual(planPanel({ kind: 'expose', section: null }, wq, R), [['setWorkQueue', true]]);
  assert.deepEqual(planPanel(wq, wq, R), []);
});

test('planPanel in a region: the Work Queue → any other panel', () => {
  const wq = { kind: 'workQueue', section: null };
  const R = { region: true };
  assert.deepEqual(planPanel(wq, { kind: 'sidebar', section: 'windows' }, R), [['showPanel', 'windows']]);
  assert.deepEqual(planPanel(wq, { kind: 'pinned', section: null }, R), [['showPanel', 'preview']]);
  assert.deepEqual(planPanel(wq, { kind: 'lastUsed', section: null }, R), [['showPanel', 'lastUsed']]);
  assert.deepEqual(planPanel(wq, { kind: 'none', section: null }, R), [['showPanel', 'none']]);
  assert.deepEqual(planPanel(wq, { kind: 'expose', section: null }, R), [['setExpose', true]]);
});

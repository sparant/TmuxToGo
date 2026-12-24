// The recents strip's order setting (toolbar.recentOrder): stable (arranged by drag) or
// last used first. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDER_STABLE, ORDER_RECENT, recentsOrder, switchRecentsOrder,
  admitRecent, visibleRecents, offStripRecents, reorderVisibleRecents,
} from '../resources/js/recents-strip.js';
import { createSettings } from '../resources/js/settings-registry.js';
import { toolbarGroup } from '../resources/js/settings/toolbar.js';

const entry = (id, extra = {}) => ({ id, index: 1, name: id, session: 's', ...extra });
const ids = (l) => l.map((e) => e.id);

// A recency store like captureCache.accessed: each visit gets the next sequence number.
function clock(seed = {}) {
  const seq = new Map(Object.entries(seed));
  let n = Math.max(0, ...seq.values());
  return {
    visit(id) { seq.set(id, ++n); },
    recency: (e) => seq.get(e.id) ?? 0,
  };
}
// Visit `id` (bump its recency first, as SplitManager.noteItemAccess does) and admit it.
const visit = (list, id, c, opts) => { c.visit(id); return admitRecent(list, list.find((e) => e.id === id) || entry(id), { recency: c.recency, ...opts }); };

test('the default: last used where the strip pans (touch or the app), stable otherwise', () => {
  assert.equal(recentsOrder({}, false), ORDER_STABLE);
  assert.equal(recentsOrder({}, true), ORDER_RECENT);
  assert.equal(recentsOrder(undefined, true), ORDER_RECENT);
  assert.equal(recentsOrder({ recentOrder: 'stable' }, true), ORDER_STABLE, 'a stored choice wins');
  assert.equal(recentsOrder({ recentOrder: 'recent' }, false), ORDER_RECENT);
  assert.equal(recentsOrder({ recentOrder: 'sideways' }, false), ORDER_STABLE, 'junk is the default');
  assert.equal(recentsOrder({ recentOrder: 7 }, true), ORDER_RECENT);
});

test('stable: a visit to a tab never moves it; a new one takes the slot after the last tab', () => {
  const c = clock();
  let l = [];
  for (const id of ['@1', '@2', '@3']) l = visit(l, id, c, { max: 5, order: ORDER_STABLE });
  const same = visit(l, '@1', c, { max: 5, order: ORDER_STABLE });
  assert.equal(same, l);
  assert.deepEqual(ids(visit(l, '@4', c, { max: 5, order: ORDER_STABLE })), ['@1', '@2', '@3', '@4']);
});

test('last used: each visit puts that tab first, the rest in recency order', () => {
  const c = clock();
  let l = [];
  for (const id of ['@1', '@2', '@3']) l = visit(l, id, c, { max: 5, order: ORDER_RECENT });
  assert.deepEqual(ids(l), ['@3', '@2', '@1']);
  l = visit(l, '@1', c, { max: 5, order: ORDER_RECENT });
  assert.deepEqual(ids(l), ['@1', '@3', '@2'], 'a tab already on the strip moves to the front');
  const again = visit(l, '@1', c, { max: 5, order: ORDER_RECENT });
  assert.equal(again, l, 'visiting the first tab again changes nothing (no churn of the blob)');
});

test('last used: a full strip pushes its least recent tab to the head of the queue, and the queue follows recency', () => {
  const c = clock();
  let l = [];
  for (const id of ['@1', '@2', '@3', '@4', '@5']) l = visit(l, id, c, { max: 3, order: ORDER_RECENT });
  assert.deepEqual(ids(visibleRecents(l, [], 3)), ['@5', '@4', '@3']);
  assert.deepEqual(ids(offStripRecents(l, [], 3)), ['@2', '@1'], 'nearest first');
  l = visit(l, '@1', c, { max: 3, order: ORDER_RECENT });
  assert.deepEqual(ids(visibleRecents(l, [], 3)), ['@1', '@5', '@4'], 'a queued window comes back first');
  assert.deepEqual(ids(offStripRecents(l, [], 3)), ['@3', '@2']);
  assert.equal(l.length, 5, 'nothing is lost');
});

test('last used: a window in the preview draws no tab but keeps its place by recency', () => {
  const c = clock();
  let l = [];
  for (const id of ['@1', '@2', '@3']) l = visit(l, id, c, { max: 3, order: ORDER_RECENT });
  l = visit(l, '@2', c, { max: 3, order: ORDER_RECENT, previewed: ['@2'] });
  assert.deepEqual(ids(l), ['@2', '@3', '@1']);
  assert.deepEqual(ids(visibleRecents(l, ['@2'], 3)), ['@3', '@1']);
});

test('last used: drag does not reorder (the next visit would undo it)', () => {
  const l = [entry('@1'), entry('@2'), entry('@3')];
  assert.equal(reorderVisibleRecents(l, { previewed: [], entry: l[2], toIndex: 0, order: ORDER_RECENT }), null);
  assert.deepEqual(ids(reorderVisibleRecents(l, { previewed: [], entry: l[2], toIndex: 0, order: ORDER_STABLE })), ['@3', '@1', '@2']);
});

test('switching stable -> last used re-sorts by recency; last used -> stable keeps the order; nothing is lost', () => {
  const c = clock({ '@1': 3, '@2': 9, '@3': 1, '@4': 7 });
  const arranged = [entry('@3'), entry('@1'), entry('@4'), entry('@2'), entry('@5')];
  const sorted = switchRecentsOrder(arranged, ORDER_STABLE, ORDER_RECENT, c.recency);
  assert.deepEqual(ids(sorted), ['@2', '@4', '@1', '@3', '@5'], 'never-visited entries keep their order at the end');
  const back = switchRecentsOrder(sorted, ORDER_RECENT, ORDER_STABLE, c.recency);
  assert.equal(back, sorted, 'last used -> stable: the current order is the new arrangement');
  assert.equal(switchRecentsOrder(arranged, ORDER_STABLE, ORDER_STABLE, c.recency), arranged);
  // Then stable again: a visit to a tab leaves the arrangement alone.
  c.visit('@3');
  assert.equal(admitRecent(back, back[3], { max: 5, recency: c.recency, order: ORDER_STABLE }), back);
});

// ---- the setting --------------------------------------------------------------
function fakeStore(init = {}) {
  const state = JSON.parse(JSON.stringify(init));
  const writes = [];
  return {
    state, writes,
    section(name) { return state[name] && typeof state[name] === 'object' ? state[name] : {}; },
    patchSection(name, partial) { writes.push({ [name]: partial }); state[name] = { ...this.section(name), ...partial }; return true; },
  };
}
const make = (store = {}, manager = {}) => {
  const stateStore = fakeStore(store);
  return { stateStore, s: createSettings({ groups: [toolbarGroup], deps: { stateStore, commonStore: fakeStore(), manager } }) };
};

test('the "Recent tabs order" choice: two options, default by whether the strip pans, stored in the toolbar section', () => {
  const desk = make();
  const e = desk.s.snapshot().entries.find((x) => x.id === 'toolbar.recentOrder');
  assert.ok(e, 'the entry exists');
  assert.equal(e.kind, 'choice');
  assert.equal(e.scope, 'shared');
  assert.deepEqual(e.options.map((o) => o.value), [ORDER_STABLE, ORDER_RECENT]);
  for (const o of e.options) assert.doesNotMatch(o.label + ' ' + e.label + ' ' + (e.help || ''), /page|browser|web/i);
  assert.equal(e.value, ORDER_STABLE);
  assert.equal(make({}, { stripPans: true }).s.get('toolbar.recentOrder'), ORDER_RECENT);
  assert.equal(desk.s.set('toolbar.recentOrder', ORDER_RECENT), true);
  assert.deepEqual(desk.stateStore.writes, [{ toolbar: { recentOrder: ORDER_RECENT } }]);
  assert.equal(desk.s.set('toolbar.recentOrder', ORDER_RECENT), true);
  assert.equal(desk.stateStore.writes.length, 1, 'the same value writes nothing');
  assert.equal(desk.s.set('toolbar.recentOrder', 'sideways'), false);
});

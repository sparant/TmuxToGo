// view-item.js — the one enumerable type for what a view shows, and the pure
// helpers the recents strip and the last-viewed walk build on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  KIND, VIEW_KINDS, kindOf, kindOfId, isWindowId, remembers, windowItem, captureItem, markItem, clipItem,
  markIdOf, clipIdOf, sameItem, placeKey, sanitizeItem, storedItem, itemTitle,
} from '../resources/js/view-item.js';
import {
  sanitizeRecents, persistableRecents, mergePageLocal, RecentsPersistence, admitRecent,
} from '../resources/js/recents-strip.js';
import { mergeViewItems } from '../resources/js/mru-order.js';

test('every kind names its surfaces; a clip is preview-only', () => {
  for (const k of Object.values(KIND)) assert.ok(VIEW_KINDS[k], k);
  const clip = clipItem('3', { text: 'hello\nworld' });
  for (const s of ['recents', 'mru', 'expose', 'persist']) assert.equal(remembers(clip, s), false, s);
  assert.equal(clip.name, 'hello');
  assert.equal(clipIdOf(clip), '3');
});

test('a capture lives in its page; a mark and a window persist', () => {
  assert.equal(remembers(captureItem(4), 'persist'), false);
  assert.equal(remembers(captureItem(4), 'recents'), true);
  assert.equal(remembers(markItem('m1'), 'persist'), true);
  assert.equal(remembers(windowItem('@1', 's'), 'persist'), true);
});

test('ids carry their kind; an entry with no kind is a window', () => {
  assert.equal(kindOfId('@7'), KIND.WINDOW);
  assert.equal(kindOfId('cap:2'), KIND.CAPTURE);
  assert.equal(kindOfId('mark:x'), KIND.MARK);
  assert.equal(kindOf({ id: '@1', session: 's' }), KIND.WINDOW);
  assert.ok(isWindowId('@1'));
  assert.ok(!isWindowId('mark:abc'));
  assert.equal(markIdOf(markItem('abc')), 'abc');
});

test('identity is (session, id): a linked window is two items, a mark one', () => {
  assert.ok(!sameItem(windowItem('@1', 'a'), windowItem('@1', 'b')));
  assert.ok(sameItem(windowItem('@1', 'a'), { id: '@1', session: 'a' }));
  assert.ok(sameItem(markItem('q'), markItem('q', { text: 'other' })));
  assert.notEqual(placeKey(markItem('q')), placeKey(captureItem('q')));
});

test('a window is stored as its item ref and read back bare; a legacy bare entry still reads', () => {
  const w = windowItem('@3', 'svc', { index: 2, name: 'vim' });
  assert.deepEqual(storedItem(w), { id: 'tmux:@3', index: 2, name: 'vim', session: 'svc' });
  assert.deepEqual(sanitizeItem(storedItem(w)), { id: '@3', index: 2, name: 'vim', session: 'svc' });
  assert.deepEqual(sanitizeItem({ id: '@3', index: 2, name: 'vim', session: 'svc' }),
    { id: '@3', index: 2, name: 'vim', session: 'svc' });
});

test('a mark stores its windowId as a ref; an unknown-kind ref is not a window', () => {
  const st = storedItem(markItem('k1', { windowId: '@2', text: 'x' }));
  assert.equal(st.windowId, 'tmux:@2');
  assert.equal(sanitizeItem(st).windowId, '@2');
  assert.equal(kindOfId('tmux:@4'), KIND.WINDOW);
  assert.equal(kindOfId('logs:sys'), '');
  assert.equal(kindOfId('service:grafana'), KIND.SERVICE);   // a known kind since phase 3
  assert.equal(kindOfId('@4'), KIND.WINDOW);
  assert.equal(sanitizeItem({ id: 'logs:sys', index: 1, name: 'g', session: '' }), null);
  assert.equal(sanitizeItem({ id: 'service:grafana', kind: 'service', name: 'grafana', session: '' }).kind, KIND.SERVICE);
});

test('sanitizeItem keeps a mark, drops unknown kinds and mislabelled ids', () => {
  const m = sanitizeItem(storedItem(markItem('k1', { windowId: '@2', title: 'svc 1: sh', text: '$ make' })));
  assert.equal(m.kind, KIND.MARK);
  assert.equal(m.windowId, '@2');
  assert.equal(m.name, '$ make');
  assert.equal(m.title, 'svc 1: sh');
  assert.equal(sanitizeItem({ id: 'x:1', kind: 'bogus' }), null);
  assert.equal(sanitizeItem({ id: '@1', kind: 'mark' }), null);       // a mark needs its prefix
  assert.equal(sanitizeItem({ id: 'mark:1', kind: 'window' }), null);
});

test('itemTitle names a window by session and index, the others by glyph', () => {
  assert.equal(itemTitle(windowItem('@1', 'svc', { index: 3, name: 'top' })), 'svc 3: top');
  assert.match(itemTitle(markItem('a', { text: '$ ls', title: 'svc 1: sh' })), /^⚑ \$ ls — svc 1: sh$/);
});

test('the strip restores a mixed list; only the persisting kinds are written', () => {
  const list = [
    { id: '@1', index: 1, name: 'a', session: 's' },
    captureItem(2, { windowId: '@1', title: 's 1: a' }),
    markItem('m', { windowId: '@1', text: 'line' }),
  ];
  assert.equal(sanitizeRecents(list).length, 3);
  assert.deepEqual(persistableRecents(list).map((e) => e.id), ['@1', 'mark:m']);
  const store = {
    loadedOnce: true, data: {},
    section(n) { return this.data[n] || {}; },
    patchSection(n, v) { this.data[n] = { ...this.data[n], ...v }; return true; },
  };
  const p = new RecentsPersistence(store);
  p.restore();
  assert.equal(p.persist(list), true);
  assert.deepEqual(store.data.recentTabs.windows.map((e) => e.id), ['tmux:@1', 'mark:m']);
  // A capture coming or going is no change to the blob.
  assert.equal(p.persist(list.filter((e) => e.id !== 'cap:2')), false);
});

test('the strip carries entries of a kind it does not know through restore and persist', () => {
  const svc = { id: 'logs:sys', kind: 'logs', index: '◎', name: 'sys', session: '' };
  const store = {
    loadedOnce: true, data: { recentTabs: { windows: [{ id: '@1', index: 1, name: 'a', session: 's' }, svc] } },
    section(n) { return this.data[n] || {}; },
    patchSection(n, v) { this.data[n] = { ...this.data[n], ...v }; return true; },
  };
  const p = new RecentsPersistence(store);
  assert.deepEqual(p.restore().map((e) => e.id), ['@1']);
  assert.equal(p.persist([{ id: '@2', index: 2, name: 'b', session: 's' }, { id: '@1', index: 1, name: 'a', session: 's' }]), true);
  assert.deepEqual(store.data.recentTabs.windows.map((e) => e.id), ['tmux:@2', 'tmux:@1', 'logs:sys']);
});

test('adopting another client\'s strip keeps this page\'s captures where they were', () => {
  const cap = captureItem(9);
  const local = [{ id: '@1', session: 's' }, cap, { id: '@2', session: 's' }];
  const shared = [{ id: '@0', session: 's' }, { id: '@1', session: 's' }, { id: '@2', session: 's' }];
  assert.deepEqual(mergePageLocal(shared, local).map((e) => e.id), ['@0', '@1', 'cap:9', '@2']);
  // Its anchor gone: back at its old index.
  assert.deepEqual(mergePageLocal([{ id: '@5', session: 's' }], local).map((e) => e.id), ['@5', 'cap:9']);
});

test('admitRecent places items by the same rule as windows', () => {
  const list = [{ id: '@1', session: 's' }];
  const out = admitRecent(list, markItem('z'), { max: 5 });
  assert.deepEqual(out.map((e) => e.id), ['@1', 'mark:z']);
});

test('mergeViewItems: visited items join the walk by recency, the current stays first', () => {
  const seq = { '@1': 9, '@2': 5, '@3': 1, 'cap:1': 7, 'mark:a': 3, 'mark:never': 0 };
  const rec = (id) => seq[id] || 0;
  const wins = [{ id: '@1' }, { id: '@2' }, { id: '@3' }, { id: '@4' }];
  const items = [captureItem(1), markItem('a'), markItem('never')];
  assert.deepEqual(mergeViewItems(wins, items, rec).map((e) => e.id),
    ['@1', 'cap:1', '@2', 'mark:a', '@3', '@4']);
  // A reader focused: it is the start of the walk, and the windows follow by recency.
  assert.deepEqual(mergeViewItems(wins, items, rec, captureItem(1)).map((e) => e.id),
    ['cap:1', '@1', '@2', 'mark:a', '@3', '@4']);
});

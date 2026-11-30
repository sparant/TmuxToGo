// The windows sidebar's settings group (resources/js/settings/sidebar.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { sidebarGroup } from '../resources/js/settings/sidebar.js';
import { BOTTOM_BAR_KEY, BOTTOM_BAR_EVENT } from '../resources/js/bottom-bar.js';
import { placementReason, PLACEMENT_REASONS } from '../resources/js/hosted-sidebar.js';

function fakeStore(init = {}) {
  const state = JSON.parse(JSON.stringify(init));
  const writes = [];
  return {
    state, writes, applying: false,
    section(name) { return state[name] && typeof state[name] === 'object' ? state[name] : {}; },
    patchSection(name, partial) {
      if (this.applying) return false;
      writes.push({ [name]: partial });
      state[name] = { ...this.section(name), ...partial };
      return true;
    },
  };
}
function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
function fakeWin() {
  const events = [];
  return { events, dispatchEvent: (e) => { events.push({ type: e.type, detail: e.detail }); return true; } };
}
const make = ({ store = {}, storage = {}, sidebar = {} } = {}) => {
  const stateStore = fakeStore(store);
  const st = fakeStorage(storage);
  const win = fakeWin();
  const sb = { region: false, hostProfile: null, newSessions: 0, newSession() { this.newSessions += 1; }, ...sidebar };
  const group = { ...sidebarGroup, entries: () => sidebarGroup.entries({ storage: st, win }) };
  const s = createSettings({ groups: [group], deps: { stateStore, manager: { sidebar: sb } } });
  return { s, stateStore, st, win, sb };
};

test('the seven entries: ids, kinds, scopes, options', () => {
  const { s } = make();
  const e = s.snapshot().entries;
  assert.deepEqual(e.map((x) => [x.id, x.kind, x.scope]), [
    ['sidebar.tree', 'choice', 'shared'],
    ['sidebar.overlay', 'choice', 'shared'],
    ['sidebar.pinned', 'choice', 'shared'],
    ['sidebar.bottomBar', 'choice', 'device'],
    ['sidebar.newSession', 'action', 'tmux'],
    ['sidebar.clipboardEntries', 'range', 'shared'],
    ['sidebar.captureEntries', 'range', 'shared'],
  ]);
  assert.deepEqual(e.slice(0, 4).map((x) => x.options.map((o) => o.value)),
    [['session', 'all'], ['float', 'mount'], ['pin', 'auto'], ['side', 'bottom']]);
  assert.ok(e.every((x) => x.inView === false));
  assert.deepEqual(s.groups, [{ id: 'sidebar', label: 'Sidebar' }]);
});

test('defaults read as the sidebar always read them (float, auto hide, this session, side)', () => {
  assert.deepEqual(make().s.snapshot().entries.slice(0, 4).map((x) => x.value), ['session', 'float', 'auto', 'side']);
  const set = make({ store: { sidebar: { tree: true, overlay: false, pinned: true } }, storage: { [BOTTOM_BAR_KEY]: '1' } });
  assert.deepEqual(set.s.snapshot().entries.slice(0, 4).map((x) => x.value), ['all', 'mount', 'pin', 'bottom']);
});

test('the shared entries write their own field of the sidebar section, once', () => {
  const { s, stateStore } = make();
  assert.equal(s.set('sidebar.tree', 'all'), true);
  assert.equal(s.set('sidebar.overlay', 'mount'), true);
  assert.equal(s.set('sidebar.pinned', 'pin'), true);
  assert.deepEqual(stateStore.writes, [{ sidebar: { tree: true } }, { sidebar: { overlay: false } }, { sidebar: { pinned: true } }]);
  assert.equal(s.set('sidebar.tree', 'all'), true, 'the same value is true…');
  assert.equal(stateStore.writes.length, 3, '…and writes nothing');
  stateStore.applying = true;
  assert.equal(s.set('sidebar.tree', 'session'), false, 'a write while a remote blob applies is refused');
});

test('side|bottom: local storage, and the event both views (and the registry) listen to', () => {
  const { s, st, win, stateStore } = make();
  assert.equal(s.set('sidebar.bottomBar', 'bottom'), true);
  assert.equal(st.m.get(BOTTOM_BAR_KEY), '1');
  assert.deepEqual(win.events, [{ type: BOTTOM_BAR_EVENT, detail: { on: true } }]);
  assert.equal(s.get('sidebar.bottomBar'), 'bottom');
  assert.equal(s.set('sidebar.bottomBar', 'bottom'), true);
  assert.equal(win.events.length, 1, 'the same value tells nobody');
  assert.equal(s.set('sidebar.bottomBar', 'side'), true);
  assert.equal(st.m.has(BOTTOM_BAR_KEY), false);
  assert.equal(stateStore.writes.length, 0, 'never the shared store');
});

test('values outside the options are refused', () => {
  const { s, stateStore, win } = make();
  for (const [id, v] of [['sidebar.tree', true], ['sidebar.overlay', 'hover'], ['sidebar.pinned', true], ['sidebar.bottomBar', 'top'], ['sidebar.newSession', null]]) {
    assert.equal(s.set(id, v), false, `${id} = ${JSON.stringify(v)}`);
  }
  assert.equal(stateStore.writes.length + win.events.length, 0);
});

test('float|mount and pin|auto do not apply in the panel region, nor under floating; the others do', () => {
  const region = make({ sidebar: { region: true } });
  const r = Object.fromEntries(region.s.snapshot().entries.map((e) => [e.id, e]));
  assert.deepEqual([r['sidebar.overlay'].applies, r['sidebar.overlay'].reason], [false, PLACEMENT_REASONS.region]);
  assert.deepEqual([r['sidebar.pinned'].applies, r['sidebar.pinned'].reason], [false, PLACEMENT_REASONS.region]);
  assert.equal(r['sidebar.tree'].applies && r['sidebar.bottomBar'].applies, true);
  assert.equal(region.s.set('sidebar.overlay', 'mount'), false, 'refused: it would do nothing');
  assert.equal(region.stateStore.writes.length, 0);

  const floating = make({ sidebar: { hostProfile: { sidebar: 'floating' } } });
  const f = Object.fromEntries(floating.s.snapshot().entries.map((e) => [e.id, e]));
  assert.deepEqual([f['sidebar.overlay'].applies, f['sidebar.overlay'].reason], [false, PLACEMENT_REASONS.overlay]);
  assert.deepEqual([f['sidebar.pinned'].applies, f['sidebar.pinned'].reason], [false, PLACEMENT_REASONS.pinned]);
  assert.equal(floating.s.set('sidebar.pinned', 'pin'), false);

  const saved = make({ sidebar: { hostProfile: { sidebar: 'saved' } } });
  assert.equal(saved.s.entry('sidebar.overlay').applies, true);
  assert.equal(saved.s.entry('sidebar.overlay').reason, undefined);
  // The reading is the one the sidebar itself uses to leave the switches out.
  assert.equal(placementReason('overlay', null, false), null);
});

test('New session runs the sidebar\'s own newSession (the + at the end of the list)', () => {
  const { s, sb } = make();
  assert.equal(s.run('sidebar.newSession'), true);
  assert.equal(sb.newSessions, 1);
  const none = createSettings({ groups: [sidebarGroup], deps: { stateStore: fakeStore(), manager: {} } });
  assert.equal(none.run('sidebar.newSession'), false, 'no sidebar yet');
});

test("the sidebar's switches write only through the registry (one code path)", () => {
  const src = readFileSync(new URL('../resources/js/components/sidebar.js', import.meta.url), 'utf8');
  for (const field of ['overlay', 'pinned', 'tree']) {
    assert.equal(new RegExp(`patchSection\\('sidebar', \\{ ${field}:`).test(src), false, `no direct write of sidebar.${field}`);
  }
  assert.equal(/setBottomBar\(/.test(src), false, 'side|bottom goes through the registry');
  for (const id of ['sidebar.tree', 'sidebar.overlay', 'sidebar.pinned', 'sidebar.bottomBar']) assert.ok(src.includes(`settings.set('${id}'`), id);
  const mc = readFileSync(new URL('../resources/js/components/mobile-controls.js', import.meta.url), 'utf8');
  assert.equal(/setBottomBar\(/.test(mc), false, "the bottom bar's Side button too");
  assert.ok(mc.includes("settings.set('sidebar.bottomBar', 'side')"));
});

test('Clipboard entries is a shared 5..50 range that resizes the clipboard ring', () => {
  const { s } = make();
  const sizes = [];
  const clipboard = { size: 10, setSize(n) { sizes.push(n); this.size = Math.max(5, Math.min(50, n)); } };
  s.attach({ clipboard });
  const e = s.snapshot().entries.find((x) => x.id === 'sidebar.clipboardEntries');
  assert.deepEqual([e.kind, e.scope, e.min, e.max, e.step, e.value], ['range', 'shared', 5, 50, 1, 10]);
  assert.equal(s.set('sidebar.clipboardEntries', 25), true);
  assert.deepEqual(sizes, [25]);
  assert.equal(s.get('sidebar.clipboardEntries'), 25);
  assert.equal(s.set('sidebar.clipboardEntries', 25), true);
  assert.deepEqual(sizes, [25], 'the same value writes nothing');
  assert.equal(s.set('sidebar.clipboardEntries', 4), false, 'below the range');
  assert.equal(s.set('sidebar.clipboardEntries', 51), false, 'above the range');
  assert.deepEqual(sizes, [25]);
});

test('Clipboard entries does not apply before the clipboard is attached', () => {
  const { s } = make();
  const e = s.snapshot().entries.find((x) => x.id === 'sidebar.clipboardEntries');
  assert.equal(e.applies, false);
});

test('Captures kept is a shared 1..50 range that asks the server for the new limit (item 231)', () => {
  const sent = [];
  const capRing = { size: 10, pins: new Set() };
  const { s } = make({ sidebar: {} });
  const e0 = s.snapshot().entries.find((x) => x.id === 'sidebar.captureEntries');
  assert.equal(e0.applies, false, 'not before the server sent a ring');
  const s2 = createSettings({
    groups: [{ ...sidebarGroup, entries: () => sidebarGroup.entries({}) }],
    deps: { manager: { sidebar: {}, capRing, setCaptureLimit(n) { sent.push(n); return true; } } },
  });
  const e = s2.snapshot().entries.find((x) => x.id === 'sidebar.captureEntries');
  assert.deepEqual([e.kind, e.scope, e.min, e.max, e.step, e.value, e.applies], ['range', 'shared', 1, 50, 1, 10, true]);
  assert.equal(s2.set('sidebar.captureEntries', 10), true);
  assert.deepEqual(sent, [], 'the same value sends nothing');
  assert.equal(s2.set('sidebar.captureEntries', 3), true);
  assert.deepEqual(sent, [3]);
  assert.equal(s2.set('sidebar.captureEntries', 0), false, 'below the range');
  assert.equal(s2.set('sidebar.captureEntries', 51), false, 'above the range');
});

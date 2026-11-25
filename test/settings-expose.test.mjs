// Exposé's settings group (resources/js/settings/expose.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { exposeGroup } from '../resources/js/settings/expose.js';
import { STATUS_FILTERS } from '../resources/js/stoplight.js';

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
const make = (init) => {
  const stateStore = fakeStore(init);
  return { stateStore, s: createSettings({ groups: [exposeGroup], deps: { stateStore } }) };
};

test('the nine entries: ids, kinds, scope, none inView (the compact header draws only the filter)', () => {
  const { s } = make();
  const e = s.snapshot().entries;
  assert.deepEqual(e.map((x) => [x.id, x.kind, x.scope, x.inView]), [
    ['expose.statusFilter', 'choice', 'shared', false],
    ['expose.searchBuffers', 'choice', 'shared', false],
    ['expose.grid', 'choice', 'shared', false],
    ['expose.sort', 'choice', 'shared', false],
    ['expose.queueAttention', 'toggle', 'shared', false],
    ['expose.queueIdle', 'toggle', 'shared', false],
    ['expose.queueBackground', 'toggle', 'shared', false],
    ['expose.queueWorking', 'toggle', 'shared', false],
    ['expose.queueNone', 'toggle', 'shared', false],
  ]);
  assert.deepEqual(e[0].options.map((o) => o.value), STATUS_FILTERS.map((f) => f.id));
  assert.deepEqual(e[1].options.map((o) => o.value), [false, true]);
  assert.deepEqual(e[2].options, [{ value: 2, label: '2×2' }, { value: 3, label: '3×3 (adaptive)' }]);
  assert.deepEqual(e[3].options.map((o) => o.value), ['session', 'recent']);
});

test('defaults read from an empty store, junk reads as the default', () => {
  assert.deepEqual(make().s.snapshot().entries.map((x) => x.value), ['all', false, 3, 'session', true, true, true, true, true]);
  const junk = make({ expose: { statusFilter: 'bogus', searchBuffers: 'yes', grid: 7, sort: 'x' } });
  assert.deepEqual(junk.s.snapshot().entries.map((x) => x.value), ['all', false, 3, 'session', true, true, true, true, true]);
  const set = make({ expose: { statusFilter: 'attention', searchBuffers: true, grid: 2, sort: 'recent' } });
  assert.deepEqual(set.s.snapshot().entries.map((x) => x.value), ['attention', true, 2, 'recent', true, true, true, true, true]);
});

test('each entry writes its own field of the shared expose section, once', () => {
  const { s, stateStore } = make();
  assert.equal(s.set('expose.statusFilter', 'working'), true);
  assert.equal(s.set('expose.searchBuffers', true), true);
  assert.equal(s.set('expose.grid', 2), true);
  assert.equal(s.set('expose.sort', 'recent'), true);
  assert.deepEqual(stateStore.writes, [
    { expose: { statusFilter: 'working' } },
    { expose: { searchBuffers: true } },
    { expose: { grid: 2 } },
    { expose: { sort: 'recent' } },
  ]);
  assert.equal(s.set('expose.grid', 2), true, 'the same value is true…');
  assert.equal(stateStore.writes.length, 4, '…and writes nothing');
});

test('values outside the options are refused', () => {
  const { s, stateStore } = make();
  for (const [id, v] of [['expose.statusFilter', 'busy'], ['expose.searchBuffers', 'true'], ['expose.grid', 4],
    ['expose.grid', '2'], ['expose.sort', 'name']]) assert.equal(s.set(id, v), false, `${id} = ${JSON.stringify(v)}`);
  assert.equal(stateStore.writes.length, 0);
});

test('a write while the store applies a remote blob answers false', () => {
  const { s, stateStore } = make();
  stateStore.applying = true;
  assert.equal(s.set('expose.sort', 'recent'), false);
});

test("Exposé's header writes its options only through the registry (one code path)", () => {
  const src = readFileSync(new URL('../resources/js/components/expose-overlay.js', import.meta.url), 'utf8');
  assert.equal(/patchSection\(\s*'expose'/.test(src), false, 'no direct write of the expose section');
  for (const id of ['expose.sort', 'expose.statusFilter', 'expose.searchBuffers', 'expose.grid']) {
    assert.ok(src.includes(`settings.set('${id}'`), id);
  }
});

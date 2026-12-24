// The toolbar's settings group (resources/js/settings/toolbar.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { toolbarGroup, SAVE_DIR_MAX } from '../resources/js/settings/toolbar.js';
import { RECENTS_MIN, RECENTS_MAX } from '../resources/js/recents-strip.js';
import { labelPrefs } from '../resources/js/window-label.js';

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
const make = ({ store = {}, common = {}, manager = {} } = {}) => {
  const stateStore = fakeStore(store);
  const commonStore = fakeStore(common);
  return { stateStore, commonStore, s: createSettings({ groups: [toolbarGroup], deps: { stateStore, commonStore, manager } }) };
};

test('the six entries: ids, kinds, scope, limits', () => {
  const { s } = make();
  const e = s.snapshot().entries;
  assert.deepEqual(e.map((x) => [x.id, x.kind, x.scope]), [
    ['toolbar.recentMax', 'range', 'shared'], ['toolbar.recentOrder', 'choice', 'shared'], ['toolbar.recentShowSession', 'toggle', 'shared'],
    ['toolbar.recentTrimName', 'toggle', 'shared'], ['toolbar.showBuild', 'toggle', 'shared'], ['toolbar.saveDir', 'text', 'shared'],
  ]);
  assert.deepEqual([e[0].min, e[0].max, e[0].step], [RECENTS_MIN, RECENTS_MAX, 1]);
  assert.equal(e[5].maxLength, SAVE_DIR_MAX);
});

test('defaults read as the toolbar reads them', () => {
  const { s } = make();
  const d = labelPrefs({});
  const v = s.snapshot().entries.map((x) => x.value);
  assert.deepEqual(v.slice(1), ['stable', d.showSession, d.trimName, false, '']);
  assert.ok(v[0] >= RECENTS_MIN && v[0] <= RECENTS_MAX);
  const set = make({ store: { toolbar: { recentMax: 7, recentOrder: 'recent', recentShowSession: true, recentTrimName: false, showBuild: true, saveDir: '/ignored' } }, common: { save: { dir: '/data' } } });
  assert.deepEqual(set.s.snapshot().entries.map((x) => x.value), [7, 'recent', true, false, true, '/data']);
});

test('each entry writes its own field of the shared toolbar section, once', () => {
  const { s, stateStore } = make({ store: { toolbar: { recentMax: 5 } } });
  assert.equal(s.set('toolbar.recentMax', 6), true);
  assert.equal(s.set('toolbar.recentShowSession', !labelPrefs({}).showSession), true);
  assert.equal(s.set('toolbar.recentTrimName', !labelPrefs({}).trimName), true);
  assert.equal(s.set('toolbar.showBuild', true), true);
  assert.deepEqual(stateStore.writes, [
    { toolbar: { recentMax: 6 } },
    { toolbar: { recentShowSession: !labelPrefs({}).showSession } },
    { toolbar: { recentTrimName: !labelPrefs({}).trimName } },
    { toolbar: { showBuild: true } },
  ]);
  assert.equal(s.set('toolbar.showBuild', true), true);
  assert.equal(stateStore.writes.length, 4, 'the same value writes nothing');
});

test('the save directory goes through the manager (which re-asks the server), trimmed', () => {
  const calls = [];
  const stateStore = fakeStore();
  const commonStore = fakeStore();
  const manager = { setSaveDir(d) { calls.push(d); commonStore.patchSection('save', { dir: d }); } };
  const s = createSettings({ groups: [toolbarGroup], deps: { stateStore, commonStore, manager } });
  assert.equal(s.set('toolbar.saveDir', '  /data  '), true);
  assert.deepEqual(calls, ['/data']);
  assert.equal(s.get('toolbar.saveDir'), '/data');
  assert.equal(s.set('toolbar.saveDir', '/data'), true);
  assert.equal(calls.length, 1, 'the same directory asks nothing');
  assert.equal(s.set('toolbar.saveDir', 'x'.repeat(SAVE_DIR_MAX + 1)), false);
  const bare = make();
  assert.equal(bare.s.set('toolbar.saveDir', '/srv'), true, 'without the manager, the store');
  assert.deepEqual(bare.commonStore.writes, [{ save: { dir: '/srv' } }]);
  assert.deepEqual(bare.stateStore.writes, [], 'nothing lands in the profile blob');
});

test('the save directory is read from the common store, never from the profile blob', () => {
  const { s } = make({ store: { toolbar: { saveDir: '/old' } } });
  assert.equal(s.get('toolbar.saveDir'), '');
  const both = make({ store: { toolbar: { saveDir: '/old' } }, common: { save: { dir: '/new' } } });
  assert.equal(both.s.get('toolbar.saveDir'), '/new');
});

test('values outside the limits are refused', () => {
  const { s, stateStore } = make();
  for (const [id, v] of [['toolbar.recentMax', RECENTS_MAX + 1], ['toolbar.recentMax', 0], ['toolbar.recentMax', 2.5],
    ['toolbar.recentShowSession', 'yes'], ['toolbar.showBuild', 1], ['toolbar.saveDir', 7]]) assert.equal(s.set(id, v), false, `${id} = ${v}`);
  assert.equal(stateStore.writes.length, 0);
});

test("the toolbar's options write only through the registry (one code path)", () => {
  const src = readFileSync(new URL('../resources/js/components/toolbar.js', import.meta.url), 'utf8');
  assert.equal(/patchSection\('toolbar'/.test(src), false, 'no direct write of the toolbar section');
  assert.equal(/manager\?\.setSaveDir\(/.test(src), false, 'the save directory goes through the registry');
  for (const id of ['toolbar.recentMax', 'toolbar.showBuild', 'toolbar.saveDir']) assert.ok(src.includes(`settings.set('${id}'`), id);
  assert.ok(src.includes("'toolbar.recentShowSession' : 'toolbar.recentTrimName'"));
});

// ---- item 294: tabs per page (a panning strip only) and tabs kept --------------------
test('tabs per page is there only on a panning strip; tabs kept follows it', () => {
  const fitted = make();
  assert.equal(fitted.s.present('toolbar.recentPerPage'), false);
  assert.equal(fitted.s.set('toolbar.recentPerPage', 4), false);
  assert.equal(fitted.s.snapshot().entries.find((x) => x.id === 'toolbar.recentMax').value, 5);
  const stateStore = fakeStore();
  const commonStore = fakeStore();
  const s = createSettings({ groups: [toolbarGroup], deps: { stateStore, commonStore, manager: { stripPans: true } } });
  const ent = (id) => s.snapshot().entries.find((x) => x.id === id);
  assert.deepEqual([ent('toolbar.recentPerPage').value, ent('toolbar.recentMax').value], [3, 9]);
  assert.deepEqual([ent('toolbar.recentPerPage').min, ent('toolbar.recentPerPage').max], [1, 8]);
  assert.deepEqual([ent('toolbar.recentMax').min, ent('toolbar.recentMax').max], [3, 20]);
  assert.equal(s.set('toolbar.recentMax', 2), false, 'fewer kept than a page is refused');
  assert.equal(s.set('toolbar.recentPerPage', 8), true);
  assert.equal(ent('toolbar.recentMax').value, 9);
  assert.equal(s.set('toolbar.recentMax', 8), true);
  assert.equal(s.set('toolbar.recentPerPage', 8), true);
  assert.equal(s.set('toolbar.recentPerPage', 9), false);
  // Per page above a stored kept lifts kept.
  stateStore.state.toolbar = { recentMax: 4, recentPerPage: 2 };
  assert.equal(s.set('toolbar.recentPerPage', 6), true);
  assert.deepEqual(stateStore.state.toolbar, { recentMax: 6, recentPerPage: 6 });
});

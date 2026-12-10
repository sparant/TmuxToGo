// The preview's settings group (resources/js/settings/preview.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { previewGroup } from '../resources/js/settings/preview.js';
import { BAR_THICK_MIN, BAR_THICK_DEFAULT, barThickFor, withBarThick } from '../resources/js/preview-slots.js';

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
// A stand-in for the preview element: its setters write the store as the real ones do.
function fakePip(store, win) {
  return {
    placement: 'normal', hidden: false, calls: [],
    setEdge(e) { this.calls.push(['setEdge', e]); store.patchSection('pip', { previewEdge: e }); },
    setHidden(h) { this.calls.push(['setHidden', h]); this.hidden = !!h; store.patchSection('pip', { hidden: !!h }); },
    setBarThick(px) {
      this.calls.push(['setBarThick', px]);
      const pip = store.section('pip');
      const edge = pip.previewEdge || 'bottom';
      store.patchSection('pip', { barSize: withBarThick(pip, win.tmuxtogo_instance, edge, px) });
    },
  };
}
const make = ({ store = {}, pip = true, win = { innerWidth: 1400, innerHeight: 860, tmuxtogo_instance: '8090' } } = {}) => {
  const stateStore = fakeStore(store);
  const p = pip ? fakePip(stateStore, win) : null;
  const group = { ...previewGroup, entries: () => previewGroup.entries({ win }) };
  const s = createSettings({ groups: [group], deps: { stateStore, manager: p ? { pip: p } : {} } });
  return { s, stateStore, pip: p, win };
};

test('the four entries: ids, kinds, scopes, options, the range limits', () => {
  const { s } = make();
  const e = s.snapshot().entries;
  assert.deepEqual(e.map((x) => [x.id, x.kind, x.scope]), [
    ['preview.edge', 'choice', 'shared'], ['preview.placement', 'choice', 'shared'], ['preview.hidden', 'toggle', 'shared'],
    ['preview.barSize', 'range', 'shared'], ['preview.corner', 'choice', 'shared'],
  ]);
  assert.deepEqual(e[0].options, [{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }, { value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]);
  assert.equal(e[0].label, 'Pinned bar position');
  assert.ok(e[0].help && /3\/4/.test(e[0].help));
  assert.deepEqual(e[4].options.map((o) => o.value), ['tl', 'tr', 'bl', 'br']);
  assert.deepEqual([e[3].min, e[3].max, e[3].step, e[3].unit], [BAR_THICK_MIN, Math.floor(860 * 0.75), 1, 'px']);
});

test('defaults as the preview reads them (bottom, shown, 200 px, top right)', () => {
  assert.deepEqual(make().s.snapshot().entries.map((x) => x.value), ['bottom', 'mount', false, BAR_THICK_DEFAULT, 'tr']);
  const set = make({ store: { pip: { previewEdge: 'left', corner: 'bl', barSize: { 8090: { lr: 333, tb: 150 } } } } });
  assert.deepEqual(set.s.snapshot().entries.map((x) => x.value), ['left', 'mount', false, 333, 'bl']);
});

test('the range follows the axis: its value and its limit', () => {
  const { s } = make({ store: { pip: { barSize: { 8090: { lr: 333, tb: 150 } } } } });
  assert.equal(s.get('preview.barSize'), 150);
  assert.equal(s.entry('preview.barSize').max, 645);
  assert.equal(s.set('preview.edge', 'right'), true);
  assert.equal(s.get('preview.barSize'), 333, 'the side bar keeps its own width');
  assert.equal(s.entry('preview.barSize').max, 1050);
  assert.equal(s.set('preview.barSize', 1000), true, 'allowed on the wide axis');
  assert.equal(s.set('preview.edge', 'bottom'), true);
  assert.equal(s.set('preview.barSize', 1000), false, 'too tall for the window');
  assert.equal(s.set('preview.barSize', BAR_THICK_MIN - 1), false);
  assert.equal(s.set('preview.barSize', 200.5), false, 'whole pixels');
});

test('the writers use the preview\'s own setters, which write the shared pip section', () => {
  const { s, stateStore, pip, win } = make();
  assert.equal(s.set('preview.edge', 'right'), true);
  assert.equal(s.set('preview.hidden', true), true);
  assert.equal(s.set('preview.barSize', 260), true);
  assert.equal(s.set('preview.corner', 'bl'), true);
  assert.deepEqual(pip.calls, [['setEdge', 'right'], ['setHidden', true], ['setBarThick', 260]]);
  assert.equal(stateStore.section('pip').previewEdge, 'right');
  assert.equal(stateStore.section('pip').hidden, true);
  assert.equal(barThickFor(stateStore.section('pip'), win.tmuxtogo_instance, 'right'), 260);
  assert.equal(stateStore.section('pip').corner, 'bl');
  const n = stateStore.writes.length;
  assert.equal(s.set('preview.corner', 'bl'), true);
  assert.equal(stateStore.writes.length, n, 'the same corner writes nothing');
});

test('before the preview exists the store is written directly (hidden needs the preview)', () => {
  const { s, stateStore } = make({ pip: false });
  assert.equal(s.set('preview.edge', 'top'), true);
  assert.equal(s.set('preview.barSize', 120), true);
  assert.equal(s.set('preview.hidden', true), false);
  assert.equal(stateStore.section('pip').previewEdge, 'top');
  assert.equal(barThickFor(stateStore.section('pip'), '8090', 'top'), 120);
});

test('values outside the options and limits are refused', () => {
  const { s, stateStore } = make();
  for (const [id, v] of [['preview.edge', 'middle'], ['preview.hidden', 'yes'], ['preview.barSize', '200'], ['preview.corner', 'tc']]) {
    assert.equal(s.set(id, v), false, `${id} = ${JSON.stringify(v)}`);
  }
  assert.equal(stateStore.writes.length, 0);
});

test('edge and bar size do not apply in the panel region; hidden and corner do', () => {
  const { s, pip, stateStore } = make();
  pip.placement = 'region';
  const e = Object.fromEntries(s.snapshot().entries.map((x) => [x.id, x]));
  assert.deepEqual([e['preview.edge'].applies, e['preview.edge'].reason], [false, 'Shown as a grid in the panel']);
  assert.deepEqual([e['preview.barSize'].applies, e['preview.barSize'].reason], [false, 'Shown as a grid in the panel']);
  assert.equal(e['preview.hidden'].applies && e['preview.corner'].applies, true);
  assert.equal(s.set('preview.edge', 'top'), false);
  assert.equal(stateStore.writes.length, 0);
});

test("the preview's bar controls write only through the registry (one code path)", () => {
  const src = readFileSync(new URL('../resources/js/components/pip-overlay.js', import.meta.url), 'utf8');
  assert.ok(src.includes("settings.set('preview.edge', e)"), 'dock buttons');
  assert.ok(src.includes("settings.set('preview.hidden', true)"), 'hide button');
  assert.ok(src.includes("settings.set('preview.barSize', this._thick)"), 'grip release');
  assert.ok(src.includes("settings.set('preview.barSize', this._thickLimit(BAR_THICK_DEFAULT))"), 'grip reset');
  assert.equal(/this\.setEdge\(e\)/.test(src), false, 'no dock button calls setEdge directly');
  assert.equal(/this\.setHidden\(true\); \}\}/.test(src), false, 'no hide button calls setHidden directly');
});

test('Pinned bar position reads and writes the stored pip.previewEdge, each value as it is', () => {
  for (const v of ['top', 'bottom', 'left', 'right']) {
    const { s, stateStore } = make({ store: { pip: { previewEdge: v } } });
    assert.equal(s.get('preview.edge'), v, `reads ${v}`);
    const other = v === 'top' ? 'left' : 'top';
    assert.equal(s.set('preview.edge', other), true);
    assert.equal(stateStore.section('pip').previewEdge, other, `writes ${other}`);
  }
  // A stored value the bar does not know reads as the default edge.
  assert.equal(make({ store: { pip: { previewEdge: 'middle' } } }).s.get('preview.edge'), 'bottom');
});

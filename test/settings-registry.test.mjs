// The settings registry (resources/js/settings-registry.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSettings, validValue, currentOf, KINDS, SCOPES, GROUPS, settings,
} from '../resources/js/settings-registry.js';

// One group with one entry of each kind, over a plain object.
function testGroup(box, extra = {}) {
  const rw = (k) => ({ read: () => box[k], write: (_d, v) => { box[k] = v; return true; } });
  return {
    id: 't',
    label: 'Test',
    entries: () => [
      { id: 't.on', label: 'On', kind: 'toggle', scope: 'shared', ...rw('on') },
      { id: 't.pick', label: 'Pick', kind: 'choice', scope: 'device', options: [{ value: 'a', label: 'A' }, { value: 2, label: 'Two' }], ...rw('pick') },
      { id: 't.size', label: 'Size', kind: 'range', scope: 'device', min: 8, max: 32, step: 2, unit: 'px', ...rw('size') },
      { id: 't.dir', label: 'Dir', kind: 'text', scope: 'tmux', maxLength: 5, placeholder: '~', ...rw('dir') },
      { id: 't.go', label: 'Go', kind: 'action', scope: 'device', run: () => { box.ran = (box.ran || 0) + 1; return true; } },
      { id: 't.off', label: 'Off', kind: 'toggle', scope: 'shared', applies: () => ({ applies: false, reason: 'not here' }), ...rw('off') },
      ...(extra.entries || []),
    ],
  };
}

test('the five kinds and three scopes', () => {
  assert.deepEqual([...KINDS], ['toggle', 'choice', 'range', 'text', 'action']);
  assert.deepEqual([...SCOPES], ['shared', 'device', 'tmux']);
});

test('validValue: each kind takes only its values', () => {
  assert.equal(validValue({ kind: 'toggle' }, true), true);
  assert.equal(validValue({ kind: 'toggle' }, 1), false);
  assert.equal(validValue({ kind: 'toggle' }, 'true'), false);
  const choice = { kind: 'choice', options: [{ value: 'a' }, { value: 2 }, { value: false }] };
  assert.equal(validValue(choice, 'a'), true);
  assert.equal(validValue(choice, 2), true);
  assert.equal(validValue(choice, false), true);
  assert.equal(validValue(choice, '2'), false, 'no type coercion');
  assert.equal(validValue(choice, 'b'), false);
  const range = { kind: 'range', min: 8, max: 32, step: 2 };
  assert.equal(validValue(range, 8), true);
  assert.equal(validValue(range, 32), true);
  assert.equal(validValue(range, 10), true);
  assert.equal(validValue(range, 9), false, 'off the step');
  assert.equal(validValue(range, 34), false);
  assert.equal(validValue(range, 6), false);
  assert.equal(validValue(range, NaN), false);
  assert.equal(validValue(range, Infinity), false);
  assert.equal(validValue(range, '10'), false);
  assert.equal(validValue({ kind: 'range', min: 0.5, max: 2, step: 0.1 }, 1.3), true, 'a decimal step');
  const text = { kind: 'text', maxLength: 3 };
  assert.equal(validValue(text, ''), true);
  assert.equal(validValue(text, 'abc'), true);
  assert.equal(validValue(text, 'abcd'), false);
  assert.equal(validValue(text, 3), false);
  assert.equal(validValue({ kind: 'action' }, null), false);
  assert.equal(validValue({ kind: 'nope' }, 1), false);
});

test('get, set, and a described entry for each kind', () => {
  const box = { on: false, pick: 'a', size: 12, dir: '~' };
  const s = createSettings({ groups: [testGroup(box)] });
  assert.deepEqual(s.ids(), ['t.on', 't.pick', 't.size', 't.dir', 't.go', 't.off']);
  assert.equal(s.get('t.on'), false);
  assert.equal(s.set('t.on', true), true);
  assert.equal(box.on, true);
  assert.equal(s.set('t.on', true), true, 'the same value again is still true');
  assert.equal(s.set('t.pick', 2), true);
  assert.equal(s.set('t.size', 16), true);
  assert.equal(s.set('t.dir', '/tmp'), true);
  assert.deepEqual(box, { on: true, pick: 2, size: 16, dir: '/tmp' });
  assert.deepEqual(s.entry('t.size'), { id: 't.size', group: 't', label: 'Size', kind: 'range', value: 16, scope: 'device', min: 8, max: 32, step: 2, unit: 'px', applies: true, inView: false });
  assert.deepEqual(s.entry('t.pick').options, [{ value: 'a', label: 'A' }, { value: 2, label: 'Two' }]);
  assert.deepEqual(s.entry('t.dir'), { id: 't.dir', group: 't', label: 'Dir', kind: 'text', value: '/tmp', scope: 'tmux', placeholder: '~', maxLength: 5, applies: true, inView: false });
  assert.equal(s.entry('t.go').value, null, 'an action has no value');
  assert.equal(s.entry('nope'), null);
  assert.equal(s.get('nope'), undefined);
});

test('bad ids and values answer false and write nothing', () => {
  const box = { on: false, pick: 'a', size: 12, dir: '~' };
  const s = createSettings({ groups: [testGroup(box)] });
  const before = JSON.stringify(box);
  for (const [id, v] of [
    ['nope', true], ['t.on', 'yes'], ['t.on', null], ['t.pick', 'z'], ['t.size', 13], ['t.size', 99],
    ['t.dir', 'toolong'], ['t.dir', 5], ['t.go', true], [undefined, 1], [42, true],
  ]) assert.equal(s.set(id, v), false, `${id} = ${JSON.stringify(v)}`);
  assert.equal(JSON.stringify(box), before);
});

test('an entry that does not apply now: reported with its reason, and set refuses it', () => {
  const box = { off: false };
  const s = createSettings({ groups: [testGroup(box)] });
  assert.deepEqual({ applies: s.entry('t.off').applies, reason: s.entry('t.off').reason }, { applies: false, reason: 'not here' });
  assert.equal(s.set('t.off', true), false);
  assert.equal(box.off, false);
  assert.equal(s.entry('t.on').reason, undefined, 'an entry that applies has no reason');
});

test('a writer that refuses makes set false; a throwing one too', () => {
  const g = { id: 'w', label: 'W', entries: () => [
    { id: 'w.no', label: 'No', kind: 'toggle', scope: 'shared', read: () => false, write: () => false },
    { id: 'w.boom', label: 'Boom', kind: 'toggle', scope: 'shared', read: () => { throw new Error('x'); }, write: () => { throw new Error('x'); } },
  ] };
  const s = createSettings({ groups: [g] });
  assert.equal(s.set('w.no', true), false);
  assert.equal(s.set('w.boom', true), false);
  assert.equal(s.get('w.boom'), null, 'a throwing reader reads as null');
});

test('strict (the host): a shared or tmux write on a read-only server is refused; device is not', () => {
  const box = { on: false, pick: 'a', size: 12, dir: '~' };
  const s = createSettings({ groups: [testGroup(box)], deps: { manager: { readOnly: true } } });
  assert.equal(s.set('t.on', true, { strict: true }), false, 'shared');
  assert.equal(s.set('t.dir', 'x', { strict: true }), false, 'tmux');
  assert.equal(s.set('t.size', 14, { strict: true }), true, 'device');
  assert.equal(s.set('t.on', true), true, "the page's own button still changes this browser's copy");
});

test('run: an action runs, anything else is false', () => {
  const box = {};
  const s = createSettings({ groups: [testGroup(box)] });
  assert.equal(s.run('t.go'), true);
  assert.equal(box.ran, 1);
  assert.equal(s.run('t.on'), false);
  assert.equal(s.run('nope'), false);
});

test('bad definitions throw when the registry is built', () => {
  const mk = (def) => () => createSettings({ groups: [{ id: 'b', label: 'B', entries: () => [def] }] });
  const ok = { id: 'b.x', label: 'X', kind: 'toggle', scope: 'shared', read: () => 1, write: () => true };
  assert.doesNotThrow(mk(ok));
  assert.throws(mk({ ...ok, id: 'other.x' }), /bad id/);
  assert.throws(mk({ ...ok, kind: 'slider' }), /unknown kind/);
  assert.throws(mk({ ...ok, scope: 'cloud' }), /unknown scope/);
  assert.throws(mk({ ...ok, label: '' }), /no label/);
  assert.throws(mk({ ...ok, write: undefined }), /read\(\) and write\(\)/);
  assert.throws(mk({ id: 'b.a', label: 'A', kind: 'action', scope: 'device' }), /run\(\)/);
  assert.throws(mk({ ...ok, kind: 'choice' }), /options/);
  assert.throws(() => createSettings({ groups: [{ id: 'b', label: 'B', entries: () => [ok, ok] }] }), /duplicate/);
});

test('snapshot: rev goes up by one per change, never for an unchanged read', () => {
  const box = { on: false, pick: 'a', size: 12, dir: '~' };
  const s = createSettings({ groups: [testGroup(box)] });
  const a = s.snapshot();
  assert.equal(a.rev, 0);
  assert.equal(a.current, 'terminal');
  assert.deepEqual(a.groups, [{ id: 't', label: 'Test' }]);
  assert.equal(a.entries.length, 6);
  assert.equal(s.snapshot().rev, 0, 'nothing changed');
  s.set('t.on', true);
  assert.equal(s.snapshot().rev, 1);
  assert.equal(s.snapshot().rev, 1);
  box.size = 20;                     // a change by another route (local storage, tmux)
  const c = s.snapshot();
  assert.equal(c.rev, 2);
  assert.equal(c.entries.find((e) => e.id === 't.size').value, 20, 'values are read fresh');
  s.set('t.on', true);               // the same value: no change
  assert.equal(s.snapshot().rev, 2);
});

test('current: expose, then sidebar, then the preview panel, else terminal', () => {
  assert.equal(currentOf({}), 'terminal');
  const m = { expose: { open: false }, sidebar: { collapsed: true } };
  let panel = null;
  const deps = { manager: m, panel: () => panel };
  assert.equal(currentOf(deps), 'terminal');
  m.pip = { barShown: false };
  assert.equal(currentOf(deps), 'terminal', 'pins with no bar on screen');
  m.pip.barShown = true;
  assert.equal(currentOf(deps), 'preview', 'the pinned bar on screen');
  m.pip.barShown = false;
  panel = 'preview';
  assert.equal(currentOf(deps), 'preview');
  m.pip.barShown = true;
  m.sidebar.collapsed = false;
  assert.equal(currentOf(deps), 'sidebar');
  m.expose.open = true;
  assert.equal(currentOf(deps), 'expose');
  const s = createSettings({ groups: [], deps });
  assert.equal(s.snapshot().current, 'expose');
  m.expose.open = false;
  assert.equal(s.snapshot().current, 'sidebar');
  assert.equal(s.snapshot().rev, 1, 'a change of current is a change');
});

test('subscribe: told on set, run, notify and attach; unsubscribe stops it', () => {
  const box = { on: false };
  const s = createSettings({ groups: [testGroup(box)] });
  let n = 0;
  const off = s.subscribe(() => { n += 1; });
  s.set('t.on', true);
  s.run('t.go');
  s.notify();
  s.attach({ manager: {} });
  assert.equal(n, 4);
  s.set('nope', 1);
  assert.equal(n, 4, 'a refused id tells nobody');
  off();
  s.notify();
  assert.equal(n, 4);
});

test("the page's registry: the group list, and every page group builds", () => {
  assert.deepEqual(GROUPS.map((g) => g.id), ['expose', 'sidebar', 'preview', 'appearance', 'terminal', 'tmux', 'toolbar', 'tools', 'diagnostics', 'profile']);
  assert.deepEqual(settings.groups, [{ id: 'expose', label: 'Exposé' }, { id: 'sidebar', label: 'Sidebar' }, { id: 'preview', label: 'Pinned' }, { id: 'appearance', label: 'Appearance' }, { id: 'terminal', label: 'Terminal' }, { id: 'tmux', label: 'tmux' },
    { id: 'toolbar', label: 'Toolbar' }, { id: 'tools', label: 'Tools' }, { id: 'diagnostics', label: 'Diagnostics' }, { id: 'profile', label: 'View profile' }]);
  assert.ok(settings.has('expose.grid'));
});

test('an entry may keep the id prefix it had before it moved group (idFrom); any other foreign prefix is refused', () => {
  const ok = { id: 'g', label: 'G', entries: () => [{ id: 'old.n', idFrom: 'old', label: 'N', kind: 'toggle', scope: 'device', read: () => true, write: () => true }] };
  const s = createSettings({ groups: [ok] });
  assert.equal(s.snapshot().entries[0].group, 'g');
  assert.equal(s.snapshot().entries[0].id, 'old.n');
  const bad = { id: 'g', label: 'G', entries: () => [{ id: 'old.n', label: 'N', kind: 'toggle', scope: 'device', read: () => true, write: () => true }] };
  assert.throws(() => createSettings({ groups: [bad] }), /bad id/);
});

test('options, min, max and step may be functions of deps, read at each snapshot and set', () => {
  let lim = 10;
  let opts = [{ value: 'a', label: 'A' }];
  let v = 5;
  let c = 'a';
  const g = { id: 'dyn', label: 'Dyn', entries: () => [
    { id: 'dyn.n', label: 'N', kind: 'range', scope: 'device', min: 1, max: () => lim, step: 1, read: () => v, write: (_d, x) => { v = x; return true; } },
    { id: 'dyn.c', label: 'C', kind: 'choice', scope: 'device', options: () => opts, read: () => c, write: (_d, x) => { c = x; return true; } },
  ] };
  const s = createSettings({ groups: [g] });
  assert.equal(s.entry('dyn.n').max, 10);
  assert.equal(s.set('dyn.n', 12), false);
  lim = 20;
  assert.equal(s.entry('dyn.n').max, 20);
  assert.equal(s.set('dyn.n', 12), true);
  assert.equal(s.set('dyn.c', 'b'), false);
  opts = [...opts, { value: 'b', label: 'B' }];
  assert.deepEqual(s.entry('dyn.c').options.map((o) => o.value), ['a', 'b']);
  assert.equal(s.set('dyn.c', 'b'), true);
  opts = () => { throw new Error('x'); };
  const bad = createSettings({ groups: [{ id: 'b', label: 'B', entries: () => [
    { id: 'b.c', label: 'C', kind: 'choice', scope: 'device', options: () => { throw new Error('probe failed'); }, read: () => 'a', write: () => true },
  ] }] });
  assert.deepEqual(bad.entry('b.c').options, [], 'a failing reader gives no options, not a throw');
  assert.equal(bad.set('b.c', 'a'), false);
});

test('symbol and on: optional fields a native menu draws (a symbol may follow the state)', () => {
  const box = { shown: false };
  const s = createSettings({
    groups: [testGroup(box, {
      entries: [
        { id: 't.show', label: 'Show', kind: 'action', scope: 'device', symbol: (d) => (d.flag ? 'eye.slash' : 'eye'), on: () => box.shown, run: () => true },
        { id: 't.icon', label: 'Icon', kind: 'toggle', scope: 'device', symbol: 'star', ...{ read: () => true, write: () => true } },
        { id: 't.bad', label: 'Bad', kind: 'action', scope: 'device', on: () => { throw new Error('x'); }, run: () => true },
      ],
    })],
    deps: {},
  });
  assert.deepEqual([s.entry('t.show').symbol, s.entry('t.show').on], ['eye', false]);
  box.shown = true;
  s.deps.flag = true;
  assert.deepEqual([s.entry('t.show').symbol, s.entry('t.show').on], ['eye.slash', true]);
  assert.equal(s.entry('t.icon').symbol, 'star');
  assert.equal('on' in s.entry('t.icon'), false, 'on is for actions');
  assert.equal('on' in s.entry('t.bad'), false, 'a reader that throws: no mark');
  assert.equal('symbol' in s.entry('t.go'), false, 'none given: none sent');
  assert.equal('on' in s.entry('t.go'), false);
  assert.throws(() => createSettings({ groups: [{ id: 'x', entries: () => [{ id: 'x.a', label: 'A', kind: 'toggle', scope: 'device', on: () => true, read: () => 1, write: () => true }] }] }), /on\(\) is for an action/);
  assert.throws(() => createSettings({ groups: [{ id: 'x', entries: () => [{ id: 'x.a', label: 'A', kind: 'action', scope: 'device', symbol: 3, run: () => true }] }] }), /a symbol is a name/);
});

test('present(): an entry that is not there is left out of the snapshot and refused', () => {
  const box = { here: false, v: false, ran: 0 };
  const g = { id: 'p', label: 'P', entries: () => [
    { id: 'p.t', label: 'T', kind: 'toggle', scope: 'device', present: () => box.here, read: () => box.v, write: (_d, v) => { box.v = v; return true; } },
    { id: 'p.a', label: 'A', kind: 'action', scope: 'device', present: () => box.here, run: () => { box.ran += 1; return true; },
      options: [{ value: 'x', label: 'X', on: true }, { value: 'y', label: 'Y' }] },
  ] };
  const s = createSettings({ groups: [g] });
  assert.deepEqual(s.snapshot().entries, []);
  assert.equal(s.entry('p.t'), null);
  assert.equal(s.set('p.t', true), false);
  assert.equal(s.run('p.a', 'x'), false);
  assert.equal(box.ran, 0);
  box.here = true;
  assert.deepEqual(s.snapshot().entries.map((e) => e.id), ['p.t', 'p.a']);
  assert.deepEqual(s.entry('p.a').options, [{ value: 'x', label: 'X', on: true }, { value: 'y', label: 'Y' }], 'an option\'s on is passed on');
  assert.equal(s.set('p.t', true), true);
  assert.equal(s.run('p.a', 'y'), true);
  assert.throws(() => createSettings({ groups: [{ id: 'q', entries: () => [{ id: 'q.t', label: 'T', kind: 'toggle', scope: 'device', present: true, read() {}, write() {} }] }] }));
});

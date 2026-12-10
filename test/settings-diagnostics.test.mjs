// The Diagnostics group (resources/js/settings/diagnostics.js; item 342): the WebGL renderer
// moved here from Terminal, keeping its storage (renderer.webgl, tmuxtogo-webgl) and behaviour.
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettings, GROUPS } from '../resources/js/settings-registry.js';
import { diagnosticsGroup } from '../resources/js/settings/diagnostics.js';
import { terminalGroup } from '../resources/js/settings/terminal.js';

function fakeStore(init = {}) {
  const state = JSON.parse(JSON.stringify(init));
  const writes = [];
  return {
    state, writes,
    section(name) { return state[name] && typeof state[name] === 'object' ? state[name] : {}; },
    patchSection(name, partial) { writes.push({ [name]: partial }); state[name] = { ...this.section(name), ...partial }; return true; },
  };
}
const make = ({ store = {}, win = {} } = {}) => {
  const stateStore = fakeStore(store);
  const group = { ...diagnosticsGroup, entries: () => diagnosticsGroup.entries({ win }) };
  return { stateStore, s: createSettings({ groups: [group], deps: { stateStore } }) };
};

test('the WebGL renderer is in Diagnostics and not in Terminal', () => {
  assert.ok(GROUPS.includes(diagnosticsGroup));
  const { s } = make();
  const e = s.snapshot().entries;
  assert.deepEqual(e.map((x) => [x.id, x.group, x.label, x.kind, x.scope]), [['diagnostics.webgl', 'diagnostics', 'WebGL renderer', 'toggle', 'shared']]);
  assert.match(s.entry('diagnostics.webgl').help, /reload/);
  assert.equal(terminalGroup.entries({}).some((x) => /webgl/i.test(x.id) || /WebGL/.test(x.label)), false);
});

test('defaults: the server seeds it, a stored choice wins', () => {
  assert.equal(make().s.get('diagnostics.webgl'), false);
  assert.equal(make({ win: { tmuxtogo_webgl: true } }).s.get('diagnostics.webgl'), true, "the server's --enable-webgl seeds it");
  assert.equal(make({ store: { renderer: { webgl: false } }, win: { tmuxtogo_webgl: true } }).s.get('diagnostics.webgl'), false, 'a stored choice wins');
});

test('WebGL: stored in the shared renderer section (read when a terminal starts); a non-boolean is refused', () => {
  const { s, stateStore } = make();
  assert.equal(s.set('diagnostics.webgl', 'on'), false);
  assert.equal(s.set('diagnostics.webgl', true), true);
  assert.deepEqual(stateStore.writes, [{ renderer: { webgl: true } }]);
  assert.equal(s.get('diagnostics.webgl'), true);
});

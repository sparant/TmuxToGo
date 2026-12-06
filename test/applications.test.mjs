// Settings > Applications and the per-application prose override (item 302): applications.js,
// the screen gate, and the host bridge's list and command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_APPS, appList, monoOverride, paneAppKey, setProse, setSuggestions, setPatterns, rename,
  enableGroup, moveGroup, addApp, deleteApp, editsArg, isMonoProse, patternLines,
} from '../resources/js/applications.js';
import { screenGate } from '../resources/js/prose-classify.js';
import { createProseMode, PROSE_KEY } from '../resources/js/prose-mode.js';
import { sequenceGroupsArg, sequenceGroupsLayer, applicationProseArg, normalizeProfile } from '../resources/js/host-bridge.js';

const layer = () => ({
  applications: [
    { key: 'vim', match: ['^vim'], groups: ['g1', 'gone', 'g2'], prose: 'mono' },
    { key: 'logs', name: 'Logs', match: ['^tail'] },
  ],
  groups: [{ id: 'g1', name: 'one' }, { id: 'g2', name: 'two' }, { id: 'tm', name: 'tmux', allApps: true }],
});
const get = (l, key) => l.applications.find((a) => a.key === key);
const gateFor = (l, pane, extra = {}) => screenGate({ ...pane, override: monoOverride(l, pane), gate: false, ...extra });

test('the list: built-ins marked and first, own after, the running one marked (listed even when unsaved)', () => {
  const rows = appList(layer(), { key: 'htop', label: 'htop' });
  assert.deepEqual(rows.slice(0, BUILTIN_APPS.length).map((r) => r.key), BUILTIN_APPS.map((b) => b.key));
  assert.ok(rows.slice(0, BUILTIN_APPS.length).every((r) => r.builtin));
  assert.deepEqual(rows.slice(BUILTIN_APPS.length).map((r) => [r.key, r.builtin, r.inFile, r.running]),
    [['logs', false, true, false], ['htop', false, false, true]]);
  assert.deepEqual(rows.find((r) => r.key === 'vim').prose, 'mono');
  assert.equal(rows.find((r) => r.key === 'claude').prose, 'follow', 'absent: follow');
  assert.equal(rows.find((r) => r.key === 'claude').suggestions, true);
  assert.equal(rows.find((r) => r.key === 'vim').suggestions, false);
});

test('on by default: with nothing stored and no override a pane is prose', () => {
  assert.equal(createProseMode({ storage: { getItem: () => null }, search: '' }).get(), 'smart');
  assert.deepEqual(gateFor({ applications: [] }, { app: 'claude', command: 'claude' }), { mono: false, reason: '' });
});

test('the switch wins: off is monospace whatever any application says; no per-app force-on exists', () => {
  const st = { getItem: (k) => (k === PROSE_KEY ? 'mono' : null), setItem() {}, removeItem() {} };
  assert.equal(createProseMode({ storage: st, search: '' }).get(), 'mono');
  // The override can only take prose away: any value but "mono"/false is "follow".
  for (const v of ['prose', 'smart', true, { font: 'serif' }, null, undefined]) assert.equal(isMonoProse(v), false);
  assert.equal(isMonoProse(false), true);
  assert.equal(setProse(layer(), 'vim', 'prose'), null);
});

test('per-application override: the focused pane\'s application decides, over the prose-program exception', () => {
  const l = { applications: [{ key: 'claude', match: [], prose: 'mono' }] };
  const g = gateFor(l, { app: 'claude', command: 'claude' }, { altScreen: true, mouse: true, gate: true });
  assert.equal(g.mono, true);
  assert.match(g.reason, /Claude is set to Always monospace/);
  assert.equal(gateFor(l, { app: 'vim', command: 'vim' }).mono, false, 'another application follows the switch');
  assert.equal(gateFor(l, { app: null, command: '2.1.7' }).mono, true, "a pane known by its command: Claude Code's version name");
  assert.equal(gateFor(layer(), { app: null, command: 'vim' }).mono, true);
  assert.equal(gateFor(layer(), { app: 'logs', command: 'tail' }).mono, false);
  // Without an override the exception and the screen gate are as before.
  assert.equal(gateFor({ applications: [] }, { app: 'claude' }, { altScreen: true, gate: true }).mono, false);
  assert.equal(gateFor({ applications: [] }, { app: 'htop' }, { altScreen: true, gate: true }).mono, true);
  assert.equal(paneAppKey({ app: 'claude', command: 'docker' }), 'claude');
});

test('an edit is one change, not the layer: it may make the entry only for a built-in or an unsaved one', () => {
  assert.deepEqual(setProse({ applications: [] }, 'claude', 'mono'), [{ op: 'prose', key: 'claude', prose: 'mono', create: true }]);
  assert.deepEqual(setProse(layer(), 'logs', 'follow'), [{ op: 'prose', key: 'logs', prose: 'follow' }], 'an own entry: no create, a delete wins');
  assert.deepEqual(setProse(layer(), 'htop', 'mono'), [{ op: 'prose', key: 'htop', prose: 'mono', create: true }]);
  assert.equal(setProse(layer(), 'a b', 'mono'), null);
});

test('two edits made before the layout push comes back are each whole by themselves (item 302)', () => {
  const seen = layer();
  const sent = [...setProse(seen, 'logs', 'mono'), ...setSuggestions(seen, 'logs', true)];
  assert.deepEqual(sent, [{ op: 'prose', key: 'logs', prose: 'mono' }, { op: 'suggestions', key: 'logs', on: true }]);
  assert.deepEqual(seen, layer(), 'nothing is built on the layer as seen');
});

test('add, rename, delete; built-ins are not deletable', () => {
  assert.deepEqual(addApp(layer(), 'My Logs'), { key: 'my-logs', edits: [{ op: 'add', key: 'my-logs', name: 'My Logs' }] });
  assert.equal(addApp({ applications: [{ key: 'my-logs' }] }, 'My Logs').key, 'my-logs-2');
  assert.equal(addApp(layer(), 'vim').key, 'vim-2', "a built-in's key is taken");
  assert.equal(addApp(layer(), '  '), null);
  assert.deepEqual(rename(layer(), 'logs', ' Tail '), [{ op: 'name', key: 'logs', name: 'Tail' }]);
  assert.equal(rename(layer(), 'logs', ''), null);
  assert.equal(rename(layer(), 'vim', '')[0].name, '');
  assert.equal(rename(layer(), 'vim', 'Vim')[0].name, '', "a built-in's own name is stored as none");
  assert.equal(deleteApp(layer(), 'vim'), null);
  assert.deepEqual(deleteApp(layer(), 'logs'), [{ op: 'delete', key: 'logs' }]);
  assert.deepEqual(setPatterns(layer(), 'logs', patternLines('^tail\n\n^less\n'))[0].match, ['^tail', '^less']);
});

test('groups: one toggle or one move; no move past an end, an unknown id is not counted', () => {
  assert.deepEqual(enableGroup(layer(), 'logs', 'g2', true), [{ op: 'group', key: 'logs', id: 'g2', on: true }]);
  assert.deepEqual(moveGroup(layer(), 'vim', 'g2', -1), [{ op: 'move', key: 'vim', id: 'g2', by: -1, create: true }]);
  assert.equal(moveGroup(layer(), 'vim', 'g1', -1), null);
  assert.equal(moveGroup(layer(), 'vim', 'g2', 1), null);
});

test('host bridge: editApplications takes edits only', () => {
  assert.deepEqual(editsArg([{ op: 'order', key: 'vim', ids: ['b', 'a'], junk: 1 }]), [{ op: 'order', key: 'vim', ids: ['b', 'a'] }]);
  for (const bad of [null, [], [{}], [{ op: 'layer', key: 'a' }], [{ op: 'add', key: 'a b' }], [{ op: 'move', key: 'a', by: 2 }],
    [{ op: 'prose', key: 'a', prose: 'smart' }], Array(201).fill({ op: 'delete', key: 'a' })]) assert.equal(editsArg(bad), null);
});

test('host bridge: the profile flag, the command argument, and prose carried through the layer', () => {
  assert.equal(normalizeProfile({ applicationsSettings: true }).applicationsSettings, true);
  assert.ok(!('applicationsSettings' in normalizeProfile({ applicationsSettings: 1 })));
  assert.deepEqual(applicationProseArg({ key: 'claude', prose: 'mono' }), { key: 'claude', prose: 'mono' });
  for (const bad of [null, {}, { key: 'a b', prose: 'mono' }, { key: 'vim', prose: 'prose' }]) assert.equal(applicationProseArg(bad), null);
  const sent = sequenceGroupsArg({ applications: [{ key: 'a', prose: false }, { key: 'b', prose: 'follow' }, { key: 'c' }, { key: 'd', prose: { x: 1 } }] });
  assert.deepEqual(sent.applications.map((a) => ('prose' in a ? a.prose : 'omitted')), ['mono', null, 'omitted', 'omitted']);
  assert.equal(sequenceGroupsLayer({ applications: [{ key: 'a', match: [], prose: 'mono' }] }).applications[0].prose, 'mono');
});

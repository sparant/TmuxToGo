// Settings > Applications and the per-application prose override (item 302): applications.js,
// the screen gate, and the host bridge's list and command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_APPS, appList, monoOverride, paneAppKey, setProse, setSuggestions, setPatterns, rename,
  enableGroup, moveGroup, addApp, deleteApp, isMonoProse, patternLines,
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
  const l = setProse({ applications: [] }, 'claude', 'mono');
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

test('a built-in given the override is stored as an entry; follow is sent as null', () => {
  const l = setProse({ applications: [] }, 'claude', 'mono');
  assert.deepEqual(l, { applications: [{ key: 'claude', match: [], prose: 'mono' }] });
  assert.ok(!('groups' in l), 'groups never written stay unwritten');
  assert.deepEqual(get(setProse(l, 'claude', 'follow'), 'claude').prose, null);
});

test('add, rename, delete; built-ins are not deletable', () => {
  const made = addApp(layer(), 'My Logs');
  assert.equal(made.key, 'my-logs');
  assert.equal(addApp(made.layer, 'My Logs').key, 'my-logs-2');
  assert.equal(addApp(layer(), 'vim').key, 'vim-2', "a built-in's key is taken");
  assert.equal(addApp(layer(), '  '), null);
  assert.equal(get(rename(layer(), 'logs', 'Tail'), 'logs').name, 'Tail');
  assert.equal(rename(layer(), 'logs', ''), null);
  assert.equal(get(rename(layer(), 'vim', ''), 'vim').name, undefined);
  assert.equal(deleteApp(layer(), 'vim'), null);
  assert.deepEqual(deleteApp(layer(), 'logs').applications.map((a) => a.key), ['vim']);
  assert.deepEqual(get(setPatterns(layer(), 'logs', patternLines('^tail\n\n^less\n')), 'logs').match, ['^tail', '^less']);
  assert.equal(get(setSuggestions(layer(), 'logs', true), 'logs').suggestions, true);
  assert.deepEqual(rename(layer(), 'logs', 'T').groups, layer().groups);
});

test('groups: enable at the end, disable, reorder; an unknown id keeps its place', () => {
  assert.deepEqual(get(enableGroup(layer(), 'logs', 'g2', true), 'logs').groups, ['g2']);
  assert.deepEqual(get(enableGroup(layer(), 'vim', 'g1', false), 'vim').groups, ['gone', 'g2']);
  assert.deepEqual(get(moveGroup(layer(), 'vim', 'g2', -1), 'vim').groups, ['g2', 'gone', 'g1']);
  assert.equal(moveGroup(layer(), 'vim', 'g1', -1), null);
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

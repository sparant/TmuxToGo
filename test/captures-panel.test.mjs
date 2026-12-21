import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearAllCaptures, clearCapturesMessage, CLEAR_CAPTURES_LABEL } from '../resources/js/captures-panel.js';

test('clear all deletes every capture through deleteCapture (item 183)', () => {
  const deleted = [];
  const mgr = {
    captures: [{ id: 3 }, { id: 7 }, { id: 9 }],
    // As SplitManager.deleteCapture does: the list is replaced on each delete.
    deleteCapture(key) { deleted.push(key); this.captures = this.captures.filter((r) => `cap:${r.id}` !== key); },
  };
  assert.equal(clearAllCaptures(mgr), 3);
  assert.deepEqual(deleted, ['cap:3', 'cap:7', 'cap:9']);
  assert.equal(mgr.captures.length, 0);
});
test('clear all with none deletes nothing', () => {
  let calls = 0;
  assert.equal(clearAllCaptures({ captures: [], deleteCapture() { calls++; } }), 0);
  assert.equal(clearAllCaptures(null), 0);
  assert.equal(calls, 0);
});
test('the confirmation names the count and says Captures wording', () => {
  assert.match(clearCapturesMessage(1), /^Delete the capture\?/);
  assert.match(clearCapturesMessage(4), /^Delete all 4 captures\?/);
  assert.equal(CLEAR_CAPTURES_LABEL, 'Clear all captures');
});

import { pickCloses, dismissPanel } from '../resources/js/captures-panel.js';
import { createViewGate, installGate } from '../resources/js/view-gate.js';

test('a pick closes the panel where the Windows sidebar\'s does (item 183)', () => {
  // A tap or click: only full screen (the portrait phone's panel is a picker).
  assert.equal(pickCloses({ full: true }), true);
  assert.equal(pickCloses({ full: false }), false);
  // Enter: unless pinned or in the panel region (sidebar.js dismissAccept).
  assert.equal(pickCloses({ keys: true }), true);
  assert.equal(pickCloses({ keys: true, pinned: true }), false);
  assert.equal(pickCloses({ keys: true, region: true }), false);
});

test('the close goes through the sidebar\'s gated entry, never a write of collapsed', () => {
  const calls = [];
  const withDismiss = { collapsed: false, dismissPanel() { calls.push('dismissPanel'); }, toggleCollapsed() { calls.push('toggle'); } };
  assert.equal(dismissPanel(withDismiss), true);
  assert.deepEqual(calls, ['dismissPanel']);
  assert.equal(withDismiss.collapsed, false);
  calls.length = 0;
  const peek = { collapsed: false, _peeking: true, _endPeek() { calls.push('endPeek'); }, toggleCollapsed() { calls.push('toggle'); } };
  dismissPanel(peek);
  assert.deepEqual(calls, ['endPeek']);
  assert.equal(dismissPanel({ collapsed: true, toggleCollapsed() { calls.push('x'); } }), false);
});

test('hosted, the Captures panel\'s pick-close is the app\'s closePanel intent and changes nothing here', () => {
  const posted = [];
  const gate = createViewGate({ post: (m) => posted.push(m) });
  const sb = { collapsed: false, section: 'marks', _peeking: false, toggleCollapsed() { this.collapsed = !this.collapsed; } };
  installGate(gate, { sidebar: sb }, null);
  gate.setWriter(true, 7);
  dismissPanel(sb);
  assert.equal(sb.collapsed, false);
  assert.deepEqual(posted, [{ type: 'intent', intent: 'closePanel', panel: 'marks', rev: 7 }]);
  // Not hosted (no view writer): the close is local.
  gate.setWriter(false);
  dismissPanel(sb);
  assert.equal(sb.collapsed, true);
});

import { windowRowCurrent } from '../resources/js/captures-panel.js';
test('a focused capture is the current item, not the window of the pane under it (item 183)', () => {
  assert.equal(windowRowCurrent({ winId: '@3', activeWindow: '@3' }), true);
  assert.equal(windowRowCurrent({ winId: '@3', activeWindow: '@3', focusedCapture: 'cap:2' }), false);
  assert.equal(windowRowCurrent({ winId: '@4', activeWindow: '@3' }), false);
  assert.equal(windowRowCurrent({}), false);
});

// ---- item 187: a capture's name, and the panel's type-to-filter -------------------------
import {
  CAPTURE_NAMES, CAPTURE_NAME_MAX, cleanCaptureName, captureNameOf, captureNamePatch,
  compactCaptureNames, captureHaystack, filterCaptureGroups,
} from '../resources/js/captures-panel.js';
import { matchesWords } from '../resources/js/search.js';
import { markGroups } from '../resources/js/mark-groups.js';
import { captureTileName } from '../resources/js/last-used.js';
import { captureItem } from '../resources/js/view-item.js';

test('a typed name is cleaned: white space folded, trimmed, capped', () => {
  assert.equal(cleanCaptureName('  build \n log\t'), 'build log');
  assert.equal(cleanCaptureName(''), '');
  assert.equal(cleanCaptureName(null), '');
  assert.equal(cleanCaptureName('x'.repeat(200)).length, CAPTURE_NAME_MAX);
});

test('names are kept by buffer name; an empty name clears the key', () => {
  assert.equal(CAPTURE_NAMES, 'captureNames');
  const sec = { 'tmuxtogo-cap-w1-1731942000123-a': 'deploy', 'tmuxtogo-cap-w2-1731942000124-b': null };
  assert.equal(captureNameOf(sec, 'tmuxtogo-cap-w1-1731942000123-a'), 'deploy');
  assert.equal(captureNameOf(sec, 'tmuxtogo-cap-w2-1731942000124-b'), '');
  assert.equal(captureNameOf(sec, ''), '');
  assert.equal(captureNameOf(undefined, 'x'), '');
  assert.deepEqual(captureNamePatch('b1', ' deploy '), { b1: 'deploy' });
  assert.deepEqual(captureNamePatch('b1', '   '), { b1: null });
});

test('names no capture holds go; nothing to drop leaves the section alone', () => {
  const sec = { a: 'one', b: 'two', c: null };
  assert.deepEqual(compactCaptureNames(sec, new Set(['a', 'b'])), { a: 'one', b: 'two' });
  assert.deepEqual(compactCaptureNames({ a: 'one' }, ['a']), null);
  assert.deepEqual(compactCaptureNames(sec, []), {});
  assert.equal(compactCaptureNames(null, []), null);
});

test('the name replaces the default label on the Last used tile and the view item', () => {
  const at = new Date(2026, 10, 26, 9, 5, 7).getTime();
  const now = new Date(2026, 10, 26, 12, 0, 0).getTime();
  assert.match(captureTileName({ session: 'main', index: 2, name: 'bash', at, now }), /^Capture of main:2 bash · /);
  const named = captureTileName({ session: 'main', index: 2, name: 'bash', at, now, label: 'before deploy' });
  assert.match(named, /^before deploy · /);
  assert.doesNotMatch(named, /Capture of/);
  assert.equal(captureItem(4, { windowId: '@1', title: 'main — window 2: bash', name: 'before deploy' }).name, 'before deploy');
  assert.equal(captureItem(4, { windowId: '@1', title: 'main — window 2: bash' }).name, 'main — window 2: bash');
});

test('the filter matches a capture by its name and by its window, keeping a match\'s marks', () => {
  const caps = [
    { id: 'cap:1', key: 'k1', windowId: '@1', title: 'main — window 1: build', name: 'green run', windowName: 'build', at: 1 },
    { id: 'cap:2', key: 'k2', windowId: '@1', title: 'main — window 1: build', name: '', windowName: 'build', at: 2 },
    { id: 'cap:3', key: 'k3', windowId: '@2', title: 'main — window 2: logs', name: '', windowName: 'tail-logs', at: 3 },
  ];
  const marks = [
    { id: 'm1', windowId: '@1', title: 'main — window 1: build', cap: 'k1', text: 'ok', at: 4 },
    { id: 'm2', windowId: '@2', title: 'main — window 2: logs', cap: '', text: 'error', at: 5 },
  ];
  const groups = markGroups(caps, marks, 10);
  const ids = (gs) => gs.flatMap((g) => [...g.caps.flatMap((c) => [c.id, ...c.marks.map((m) => m.id)]), ...g.list.map((m) => m.id)]);
  assert.deepEqual(filterCaptureGroups(groups, [], matchesWords), groups, 'no phrase: everything');
  assert.deepEqual(ids(filterCaptureGroups(groups, ['gre', 'run'], matchesWords)).sort(), ['cap:1', 'm1'], 'by name, with its mark');
  assert.deepEqual(ids(filterCaptureGroups(groups, ['build'], matchesWords)).sort(), ['cap:1', 'cap:2', 'm1'], 'by window');
  assert.deepEqual(ids(filterCaptureGroups(groups, ['tail'], matchesWords)), ['cap:3'], 'by the window\'s name now');
  assert.deepEqual(ids(filterCaptureGroups(groups, ['logs'], matchesWords)).sort(), ['cap:3', 'm2'], 'the window\'s own marks follow its title');
  assert.deepEqual(filterCaptureGroups(groups, ['zzz'], matchesWords), []);
  assert.equal(captureHaystack({ name: 'n', title: 't', windowName: 'w' }), 'n t w');
});

test('sidebarCover: a service the app shows hosted is the focused view, so no window row is current', async () => {
  const { sidebarCover, windowRowCurrent } = await import('../resources/js/captures-panel.js');
  const svc = { kind: 'svcinst', id: 'svcinst:a1', name: 'Grafana' };
  const win = { id: '@3' };
  assert.equal(sidebarCover(svc, win), 'svcinst:a1', 'shown in the app\'s region over window @3');
  assert.equal(sidebarCover(null, svc), 'svcinst:a1', 'a cover over the focused view (item 290)');
  assert.equal(sidebarCover(null, win), '', 'a window is the focused view');
  assert.equal(sidebarCover(null, null), '');
  assert.equal(windowRowCurrent({ winId: '@3', activeWindow: '@3', focusedCover: sidebarCover(svc, win) }), false,
    'the window under the shown service is not drawn as current');
});

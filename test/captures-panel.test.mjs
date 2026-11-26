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

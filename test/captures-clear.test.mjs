import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearAllCaptures, clearCapturesMessage, CLEAR_CAPTURES_LABEL } from '../resources/js/captures-clear.js';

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

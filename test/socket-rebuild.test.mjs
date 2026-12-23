// The ladder's rung-5 rebuild keeps the document's first socket once, verified, and otherwise
// reopens (resources/js/socket-rebuild.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rebuildPlan, CONNECTING, OPEN } from '../resources/js/socket-rebuild.js';

const first = { firstRebuild: true, firstSocket: true, kept: false };

test('the first rebuild keeps the first socket: a connecting one is awaited, an open one pinged', () => {
  assert.equal(rebuildPlan({ ...first, state: CONNECTING }), 'wait-open');
  assert.equal(rebuildPlan({ ...first, state: OPEN }), 'ping');
});

test('everything else reopens: a later rebuild, another socket, one kept before, one closing or closed', () => {
  assert.equal(rebuildPlan({ ...first, firstRebuild: false, state: CONNECTING }), 'reopen');
  assert.equal(rebuildPlan({ ...first, firstSocket: false, state: CONNECTING }), 'reopen');
  assert.equal(rebuildPlan({ ...first, kept: true, state: CONNECTING }), 'reopen');
  assert.equal(rebuildPlan({ ...first, kept: true, state: OPEN }), 'reopen');
  assert.equal(rebuildPlan({ ...first, state: 2 }), 'reopen');
  assert.equal(rebuildPlan({ ...first, state: 3 }), 'reopen');
  assert.equal(rebuildPlan({ ...first, state: undefined }), 'reopen');
  assert.equal(rebuildPlan(), 'reopen');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { edgeSpeed, EDGE_MAX_PX, pathFrom } from '../resources/js/hold-scrub.js';

test('edgeSpeed is 0 in the middle, signed and capped at the edges', () => {
  assert.equal(edgeSpeed(300, 0, 600), 0);
  assert.equal(edgeSpeed(0, 0, 600), -EDGE_MAX_PX);
  assert.equal(edgeSpeed(-50, 0, 600), -EDGE_MAX_PX);
  assert.equal(edgeSpeed(600, 0, 600), EDGE_MAX_PX);
  assert.ok(edgeSpeed(590, 0, 600) > 0 && edgeSpeed(590, 0, 600) < EDGE_MAX_PX);
  assert.equal(edgeSpeed(5, 10, 10), 0);
});

test('pathFrom climbs through hosts', () => {
  const host = { parentNode: null };
  const root = { parentNode: null, host };
  const el = { parentNode: root };
  assert.deepEqual(pathFrom(el), [el, root, host]);
});

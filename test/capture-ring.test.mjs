// The captures' ring, page half (worklist item 231): resources/js/capture-ring.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  capRingOf, capRingChanged, pinAction, sizeAction, clampCapSize, windowNeedsBump,
  CAP_RING_MIN, CAP_RING_MAX,
} from '../resources/js/capture-ring.js';

const CAP = 'tmuxtogo-cap-w3-1731942000123-build';

test('the ring state comes from layout.ring (capSize, capPins); none from an older server', () => {
  assert.equal(capRingOf(null), null);
  assert.equal(capRingOf({ size: 10, next: 1, pins: [] }), null, 'a clipboard-only ring: no captures ring');
  const r = capRingOf({ capSize: 7, capPins: [CAP, 3] });
  assert.equal(r.size, 7);
  assert.deepEqual([...r.pins], [CAP]);
  assert.equal(capRingOf({ capSize: 99, capPins: null }).size, CAP_RING_MAX);
  assert.equal(capRingOf({ capSize: 0 }).size, CAP_RING_MIN);
});

test('a change of limit or pins is a change; the same state is not', () => {
  const a = capRingOf({ capSize: 10, capPins: [CAP] });
  assert.equal(capRingChanged(a, capRingOf({ capSize: 10, capPins: [CAP] })), false);
  assert.equal(capRingChanged(a, capRingOf({ capSize: 9, capPins: [CAP] })), true);
  assert.equal(capRingChanged(a, capRingOf({ capSize: 10, capPins: [] })), true);
  assert.equal(capRingChanged(null, a), true);
  assert.equal(capRingChanged(null, null), false);
});

test('the actions the server knows: capPin, capUnpin, capSize (clamped)', () => {
  assert.deepEqual(pinAction(CAP, true), { op: 'capPin', name: CAP, token: 0 });
  assert.deepEqual(pinAction(CAP, false), { op: 'capUnpin', name: CAP, token: 0 });
  assert.deepEqual(sizeAction(200), { op: 'capSize', size: 50, token: 0 });
  assert.equal(clampCapSize('x'), 10);
});

test('making a capture records a use of its window only when another window leads', () => {
  // Capturing the window being viewed (it leads the windows): nothing is written, so the
  // Last used history (item 188) keeps its order. Non-window ids (a capture view's) do not rank.
  assert.equal(windowNeedsBump(new Map([['@1', 5], ['@2', 3], ['cap:4', 9]]), '@1'), false);
  assert.equal(windowNeedsBump(new Map([['@1', 5], ['@2', 8]]), '@1'), true);
  assert.equal(windowNeedsBump(new Map(), '@1'), true, 'never used: recorded');
  assert.equal(windowNeedsBump(new Map([['@1', 5]]), 'cap:1'), false, 'only windows');
});

// The recency source (check (a)): previews and scrubs never reach markAccessed — the one
// write of the last-used order is SplitManager.noteItemAccess, and the capture's own bump
// goes through the same store, skipped for a preview or a restore.
test('the bump is made in openReader for a new stored capture, never a preview or restore', () => {
  const src = readFileSync(new URL('../resources/js/split-manager.js', import.meta.url), 'utf8');
  const calls = src.match(/captureCache\.markAccessed\(/g) || [];
  assert.equal(calls.length, 2, 'noteItemAccess and the capture bump are the only writers');
  assert.match(src, /if \(bufferName && !restore && !preview && windowNeedsBump\(this\.captureCache\?\.accessed, id\)\)/);
  // item 233: the hold and the scrub live in the one tile grid module (hold-scrub.js is gone).
  const hold = ['tile-grid.js', 'tile-grid-view.js'].map((f) => readFileSync(new URL('../resources/js/' + f, import.meta.url), 'utf8'));
  const hover = readFileSync(new URL('../resources/js/hover-preview.js', import.meta.url), 'utf8');
  for (const s of [...hold, hover]) assert.equal(/markAccessed|noteItemAccess|noteAccess\(/.test(s), false);
});

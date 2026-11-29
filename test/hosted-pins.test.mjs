import test from 'node:test';
import assert from 'node:assert/strict';
import { PINS_MODES, pinsForced, pinsOverlay, pinsByView, pinsFloat } from '../resources/js/hosted-pins.js';
import { previewGroup, readPlacement } from '../resources/js/settings/preview.js';
import { barActions } from '../resources/js/item-actions.js';

test('modes and forcing', () => {
  assert.deepEqual([...PINS_MODES], ['saved', 'floating', 'viewDocked', 'viewFloating']);
  assert.equal(pinsForced({ pins: 'floating' }), true);
  for (const p of [null, {}, { pins: 'saved' }, { pins: 'float' }]) assert.equal(pinsForced(p), false);
});
test('the app\'s view decides docked or floating, and the control stays', () => {
  for (const p of [{ pins: 'viewDocked' }, { pins: 'viewFloating' }]) { assert.equal(pinsByView(p), true); assert.equal(pinsForced(p), false); }
  for (const p of [null, {}, { pins: 'saved' }, { pins: 'floating' }]) assert.equal(pinsByView(p), false);
  assert.equal(pinsFloat({ barOverlay: true }, { pins: 'viewDocked' }), false, 'the view mounts it whatever was saved');
  assert.equal(pinsFloat({ barOverlay: false }, { pins: 'viewFloating' }), true);
  assert.equal(pinsFloat({ barOverlay: true }, { pins: 'saved' }), true);
  assert.equal(pinsFloat({}, { pins: 'floating' }), true);
  assert.equal(pinsFloat({}, null), false);
});
test('under the view the placement entry reads the view and leaves the saved value alone', () => {
  const sec = { barOverlay: false };
  const calls = [];
  const d = deps(sec, { pins: 'viewFloating' }, { setBarOverlay: (v) => calls.push(v) });
  assert.equal(readPlacement(d), 'float');
  assert.equal(entry().applies(d).applies, true, 'the control is offered');
  assert.equal(entry().write(d, 'float'), true);
  assert.deepEqual(calls, [], 'already floating: nothing to ask');
  assert.equal(entry().write(d, 'mount'), true);
  assert.deepEqual(calls, [false], 'the pip is asked (its setBarOverlay is gated into the intent)');
  assert.equal(sec.barOverlay, false);
});
test('mount by default, float when saved or forced', () => {
  assert.equal(pinsOverlay({}, false), false);
  assert.equal(pinsOverlay(undefined, false), false);
  assert.equal(pinsOverlay({ barOverlay: false }, false), false);
  assert.equal(pinsOverlay({ barOverlay: true }, false), true);
  assert.equal(pinsOverlay({}, true), true);
  assert.equal(pinsOverlay({ barOverlay: false }, true), true);
});
const deps = (sec, profile, pip = {}) => ({
  stateStore: { section: () => sec, patchSection(_n, p) { Object.assign(sec, p); return true; } },
  manager: { pip: { hostProfile: profile, ...pip } },
});
const entry = () => previewGroup.entries().find((e) => e.id === 'preview.placement');
test('registry entry reads, writes and reports forcing', () => {
  const sec = {};
  const d = deps(sec, null);
  assert.equal(readPlacement(d), 'mount');
  assert.equal(entry().write(d, 'float'), true);
  assert.equal(sec.barOverlay, true);
  assert.equal(readPlacement(d), 'float');
  assert.equal(entry().write(d, 'bogus'), false);
  assert.equal(entry().scope, 'shared');
  assert.deepEqual(entry().options.map((o) => o.value), ['float', 'mount']);
  const f = deps({ barOverlay: false }, { pins: 'floating' });
  assert.equal(readPlacement(f), 'float');
  assert.equal(entry().applies(f).applies, false);
  assert.equal(entry().applies(d).applies, true);
  const region = deps({}, null, { placement: 'region' });
  assert.equal(entry().applies(region).applies, false);
});
test('bar menu offers the other placement unless forced', () => {
  const act = { place: () => {}, move() {}, resetSize() {}, hide() {} };
  const labels = (o) => barActions(o, act).map((a) => a.label);
  assert.ok(labels({ float: false }).includes('Float over the terminal'));
  assert.ok(labels({ float: true }).includes('Mount beside the terminal'));
  assert.ok(!labels({ floatForced: true }).some((l) => /terminal/.test(l)));
});

import { pinsAutoHides } from '../resources/js/hosted-pins.js';
import { test as t228 } from 'node:test';
import assert228 from 'node:assert/strict';
t228('item 228: a pick closes the floating bar only; mount, region, forced float keep it', () => {
  assert228.equal(pinsAutoHides('normal', true, null), true);
  assert228.equal(pinsAutoHides('normal', true, { pins: 'viewFloating' }), true);
  assert228.equal(pinsAutoHides('normal', false, null), false);
  assert228.equal(pinsAutoHides('region', true, null), false);
  assert228.equal(pinsAutoHides('normal', true, { pins: 'floating' }), false);
});

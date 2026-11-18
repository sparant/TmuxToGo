import test from 'node:test';
import assert from 'node:assert/strict';
import { PINS_MODES, pinsForced, pinsOverlay } from '../resources/js/hosted-pins.js';
import { previewGroup, readPlacement } from '../resources/js/settings/preview.js';
import { barActions } from '../resources/js/item-actions.js';

test('modes and forcing', () => {
  assert.deepEqual([...PINS_MODES], ['saved', 'floating']);
  assert.equal(pinsForced({ pins: 'floating' }), true);
  for (const p of [null, {}, { pins: 'saved' }, { pins: 'float' }]) assert.equal(pinsForced(p), false);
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

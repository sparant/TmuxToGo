// The native host's state.prose is "the layer is drawing prose" (README, Prose text): a layer
// whose whole screen a gate keeps monospace ({ on: true, mono: true }) is not, and the window
// hears 'tmuxtogo-prose' each time that changes (tmuxtogo-ios item 302: Always monospace left
// state.prose 'on').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProseLayer } from '../resources/js/prose-layer.js';
import { proseDrawing } from '../resources/js/prose-mode.js';

test('a monospace gate is not drawing, and each change is told', () => {
  const heard = [];
  const before = { window: globalThis.window, CustomEvent: globalThis.CustomEvent };
  globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init.detail; } };
  globalThis.window = { dispatchEvent: (e) => heard.push(e.detail.on) };
  try {
    const layer = Object.create(ProseLayer.prototype);
    layer._state = { on: false, reason: 'off' };
    const mono = { on: true, reason: 'Shell is set to Always monospace', mono: true };
    layer.state = mono;
    assert.deepEqual(heard, [], 'off to monospace: nothing came');
    layer.state = { on: true, reason: '', mono: false };
    layer.state = mono;
    layer.state = { on: true, reason: '', mono: false };
    layer.state = { on: false, reason: 'off' };
    assert.deepEqual(heard, [true, false, true, false]);
    assert.equal(proseDrawing(mono), false);
  } finally {
    Object.assign(globalThis, before);
  }
});

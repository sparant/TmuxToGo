// Tap to arm (resources/js/tap-arm.js) driven with fake touch events.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const winListeners = {};
globalThis.window = {
  addEventListener: (t, f) => { (winListeners[t] ||= new Set()).add(f); },
  removeEventListener: (t, f) => { winListeners[t]?.delete(f); },
};
const { TapArm } = await import('../resources/js/tap-arm.js');

function setup() {
  const handlers = {};
  const root = {
    addEventListener: (t, f) => { handlers[t] = f; },
    removeEventListener: (t) => { delete handlers[t]; },
  };
  const els = { a: { id: 'a', clicks: 0, click() { this.clicks++; } }, b: { id: 'b', clicks: 0, click() { this.clicks++; } } };
  const log = [];
  const arm = new TapArm({
    item: (path) => { const k = path.find((p) => els[p]); return k ? { key: k, el: els[k] } : null; },
    control: (path) => path.includes('ctl'),
    onArm: (k) => log.push(`arm ${k}`),
    onConfirm: (k, el) => { log.push(`confirm ${k}`); el.click(); },
    onDisarm: (k) => log.push(`disarm ${k}`),
    elementFor: (k) => els[k] || null,
  });
  arm.attach(root);
  // One touch: pointerdown, touchstart at (x,y), optional move, touchend.
  const touch = (path, { move = 0 } = {}) => {
    handlers.pointerdown({ pointerType: 'touch' });
    handlers.touchstart({ touches: [{ clientX: 10, clientY: 10 }], composedPath: () => path });
    if (move) handlers.touchmove({ touches: [{ clientX: 10, clientY: 10 + move }] });
    const ev = { touches: [], changedTouches: [{ clientX: 10, clientY: 10 + move }], cancelable: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    handlers.touchend(ev);
    return ev;
  };
  return { arm, els, log, touch, root };
}

test('a tap arms, a second tap on it confirms (its click runs), nothing by time', () => {
  const { arm, els, log, touch } = setup();
  const e1 = touch(['a']);
  assert.equal(arm.key, 'a');
  assert.equal(e1.defaultPrevented, true, 'no compat mouse events or click');
  assert.equal(els.a.clicks, 0);
  const e2 = touch(['a']);
  assert.equal(e2.defaultPrevented, true);
  assert.equal(els.a.clicks, 1);
  assert.equal(arm.key, '');
  assert.deepEqual(log, ['arm a', 'disarm a', 'confirm a']);
});

test('a tap on another item moves the arm', () => {
  const { arm, touch, els } = setup();
  touch(['a']);
  touch(['b']);
  assert.equal(arm.key, 'b');
  assert.equal(els.a.clicks + els.b.clicks, 0);
});

test('a tap on the background disarms and is spent; with nothing armed it passes', () => {
  const { arm, touch } = setup();
  const e0 = touch(['bg']);
  assert.equal(e0.defaultPrevented, false);
  touch(['a']);
  const e1 = touch(['bg']);
  assert.equal(arm.key, '');
  assert.equal(e1.defaultPrevented, true);
});

test('a control acts as before and keeps its own item armed; another item\'s control disarms', () => {
  const { arm, touch } = setup();
  touch(['a']);
  const e = touch(['ctl', 'a']);
  assert.equal(e.defaultPrevented, false, 'the control gets its click');
  assert.equal(arm.key, 'a');
  touch(['ctl', 'b']);
  assert.equal(arm.key, '');
});

test('a scroll (the finger moved) neither arms nor confirms', () => {
  const { arm, touch, els } = setup();
  const e = touch(['a'], { move: 40 });
  assert.equal(arm.key, '');
  assert.equal(e.defaultPrevented, false);
  touch(['a']);
  touch(['a'], { move: 40 });
  assert.equal(arm.key, 'a');
  assert.equal(els.a.clicks, 0);
});

test('Escape disarms', () => {
  const { arm, touch } = setup();
  touch(['a']);
  for (const f of winListeners.keydown) f({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(arm.key, '');
});

// Tap to arm (resources/js/tap-arm.js) driven with fake touch events.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const winListeners = {};
globalThis.window = {
  addEventListener: (t, f) => { (winListeners[t] ||= new Set()).add(f); },
  removeEventListener: (t, f) => { winListeners[t]?.delete(f); },
};
const { TapArm } = await import('../resources/js/tap-arm.js');

function setup(extra = {}) {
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
    ...extra,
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
  return { arm, els, log, touch, root, handlers };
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

// ---- select on tap, hover on hold (selectOnTap) ----------------------------------------

const selA = { selectOnTap: (k) => k === 'a' };

test('selectOnTap: a single tap selects at once and arms nothing', () => {
  const { arm, touch, els, log } = setup(selA);
  const e = touch(['a']);
  assert.equal(els.a.clicks, 1);
  assert.equal(arm.key, '');
  assert.equal(e.defaultPrevented, true);
  assert.deepEqual(log, ['confirm a']);
});

test('selectOnTap: an item that is not select-on-tap still arms on the first tap', () => {
  const { arm, touch, els } = setup(selA);
  touch(['b']);
  assert.equal(arm.key, 'b');
  assert.equal(els.b.clicks, 0);
});

test('selectOnTap: a hold arms (hover) and its lift selects nothing', async () => {
  const { arm, handlers, els, log } = holdSetup();
  handlers.pointerdown({ pointerType: 'touch' });
  handlers.touchstart({ touches: [{ clientX: 10, clientY: 10 }], composedPath: () => ['a'] });
  await new Promise((r) => setTimeout(r, 520));
  assert.equal(arm.key, 'a');
  const ev = { touches: [], changedTouches: [{ clientX: 10, clientY: 10 }], cancelable: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  handlers.touchend(ev);
  assert.equal(ev.defaultPrevented, true);
  assert.equal(els.a.clicks, 0);
  assert.deepEqual(log, ['arm a']);
  // from there a tap on the item selects, a tap elsewhere would dismiss
  handlers.pointerdown({ pointerType: 'touch' });
  handlers.touchstart({ touches: [{ clientX: 10, clientY: 10 }], composedPath: () => ['a'] });
  handlers.touchend({ ...ev, defaultPrevented: false, preventDefault() {} });
  assert.equal(els.a.clicks, 1);
  assert.equal(arm.key, '');
});

test('selectOnTap: a finger that moves before the hold never arms', async () => {
  const { arm, handlers } = holdSetup();
  handlers.pointerdown({ pointerType: 'touch' });
  handlers.touchstart({ touches: [{ clientX: 10, clientY: 10 }], composedPath: () => ['a'] });
  handlers.touchmove({ touches: [{ clientX: 10, clientY: 40 }] });
  await new Promise((r) => setTimeout(r, 520));
  assert.equal(arm.key, '');
  handlers.touchend({ touches: [], changedTouches: [{ clientX: 10, clientY: 40 }], cancelable: true, preventDefault() {} });
  assert.equal(arm.key, '');
});

test('selectOnTap: after a hold on a, a tap on b selects b and puts a away', async () => {
  const { arm, handlers, els } = holdSetup({ selectOnTap: () => true });
  handlers.pointerdown({ pointerType: 'touch' });
  handlers.touchstart({ touches: [{ clientX: 10, clientY: 10 }], composedPath: () => ['a'] });
  await new Promise((r) => setTimeout(r, 520));
  handlers.touchend({ touches: [], changedTouches: [{ clientX: 10, clientY: 10 }], cancelable: true, preventDefault() {} });
  handlers.pointerdown({ pointerType: 'touch' });
  handlers.touchstart({ touches: [{ clientX: 10, clientY: 10 }], composedPath: () => ['b'] });
  handlers.touchend({ touches: [], changedTouches: [{ clientX: 10, clientY: 10 }], cancelable: true, preventDefault() {} });
  assert.equal(els.b.clicks, 1);
  assert.equal(arm.key, '');
});

function holdSetup(extra = selA) {
  const s = setup(extra);
  // setup() hides its handlers; re-derive them through a fresh attach we can see.
  return { ...s, handlers: s.handlers };
}

// ---- item 251, second pass: the restored list (user, 2026-12-01) ------------------------

test('a swipe on a select-on-tap row is the list\'s own scroll: no preventDefault, no arm', async () => {
  const { arm, handlers, log } = holdSetup();
  handlers.pointerdown({ pointerType: 'touch' });
  handlers.touchstart({ touches: [{ clientX: 10, clientY: 10 }], composedPath: () => ['a'] });
  const mv = { touches: [{ clientX: 11, clientY: 60 }], cancelable: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  handlers.touchmove(mv);
  assert.equal(mv.defaultPrevented, false, 'the browser scrolls the list');
  await new Promise((r) => setTimeout(r, 520));
  const end = { touches: [], changedTouches: [{ clientX: 11, clientY: 120 }], cancelable: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  handlers.touchend(end);
  assert.equal(end.defaultPrevented, false);
  assert.equal(arm.key, '');
  assert.deepEqual(log, []);
});

test('the list hold time is the pre-233 450 ms', async () => {
  const { LIST_HOLD_MS } = await import('../resources/js/tap-arm.js');
  assert.equal(LIST_HOLD_MS, 450);
});

test('listEdgeStep: one step per entry into an end zone, the visible box less a row', async () => {
  const { listEdgeStep } = await import('../resources/js/tap-arm.js');
  const { EdgeStep } = await import('../resources/js/tile-grid.js');
  const e = new EdgeStep();
  const box = { top: 100, bottom: 500, scrollTop: 0, scrollMax: 1000, row: 40 };
  assert.equal(listEdgeStep(e, 300, box), null, 'the middle: nothing');
  assert.equal(listEdgeStep(e, 495, box), 360, 'entering the end zone: 400 - 40');
  assert.equal(listEdgeStep(e, 496, { ...box, scrollTop: 360 }), null, 'staying in the zone: no second step');
  assert.equal(listEdgeStep(e, 300, { ...box, scrollTop: 360 }), null);
  assert.equal(listEdgeStep(e, 498, { ...box, scrollTop: 360 }), 720, 'a new entry steps again');
  assert.equal(listEdgeStep(e, 300, { ...box, scrollTop: 720 }), null);
  assert.equal(listEdgeStep(e, 102, { ...box, scrollTop: 720 }), 360, 'the leading zone steps back');
  const e2 = new EdgeStep();
  assert.equal(listEdgeStep(e2, 495, { ...box, scrollTop: 1000 }), null, 'no step at the end');
});

// Unit tests for pointer-origin.js — the rule that decides whether a "hover" is a
// resting mouse's (a hint may open) or a finger's (a tap, the compat mouse events it
// fires, a sticky :hover: no hint) — and for the shared Tip (tooltip.js) obeying it.
// Run with `node --test test/`.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PointerOrigin, TOUCH_GRACE_MS, pointerOrigin } from '../resources/js/pointer-origin.js';

const clock = (t = 10000) => {
  const c = { t, now: () => c.t, at: (ms) => { c.t = ms; } };
  return c;
};
const touch = (type, fingers) => ({ type, touches: { length: fingers } });
const ptr = (type, pointerType) => ({ type, pointerType });

// A tap as the browser delivers it: pointer + touch events, then (WebKit, Chrome) the
// compat mouse events at the same point once the finger is up.
function tap(po, c, holdMs = 120) {
  po.note(ptr('pointerover', 'touch'));
  po.note(ptr('pointerdown', 'touch'));
  po.note(touch('touchstart', 1));
  c.t += holdMs;
  po.note(ptr('pointerup', 'touch'));
  po.note(touch('touchend', 0));
}

test('a page that has seen no touch: a hover is real (desktop unchanged)', () => {
  const c = clock();
  const po = new PointerOrigin({ now: c.now });
  assert.equal(po.hoverAllowed(), true);
  assert.equal(po.hoverAllowed({ type: 'mouseenter' }), true);
  po.note(ptr('pointermove', 'mouse'));
  assert.equal(po.hoverAllowed({ type: 'mouseenter' }), true);
});

test('an event typed as a touch is never a hover', () => {
  const po = new PointerOrigin({ now: clock().now });
  assert.equal(po.hoverAllowed({ type: 'pointerenter', pointerType: 'touch' }), false);
  assert.equal(po.hoverAllowed({ type: 'pointerenter', pointerType: 'mouse' }), true);
  assert.equal(po.hoverAllowed({ type: 'pointerenter', pointerType: 'pen' }), true);
});

test("Chrome's compat-event marker (sourceCapabilities.firesTouchEvents) is never a hover", () => {
  const po = new PointerOrigin({ now: clock().now });
  assert.equal(po.hoverAllowed({ type: 'mouseenter', sourceCapabilities: { firesTouchEvents: true } }), false);
  assert.equal(po.hoverAllowed({ type: 'mouseenter', sourceCapabilities: { firesTouchEvents: false } }), true);
});

test('while a finger is down nothing is a hover, however long it is held', () => {
  const c = clock();
  const po = new PointerOrigin({ now: c.now });
  po.note(ptr('pointerdown', 'touch'));
  po.note(touch('touchstart', 1));
  c.t += 5000;
  assert.equal(po.hoverAllowed({ type: 'mouseenter' }), false);
  po.note(touch('touchend', 0));
  assert.equal(po.hoverAllowed({ type: 'mouseenter' }), false);
});

test('the compat mouse events of a tap (inside the grace) are not a hover', () => {
  const c = clock();
  const po = new PointerOrigin({ now: c.now });
  for (const hold of [40, 100, 200, 300]) {
    tap(po, c, hold);
    for (const late of [0, 10, 350, TOUCH_GRACE_MS - 1]) {
      const t0 = c.t;
      c.t += late;
      assert.equal(po.hoverAllowed({ type: 'mouseenter' }), false, `hold ${hold} late ${late}`);
      c.t = t0;
    }
  }
});

test('a sticky :hover long after the tap is still a finger, not a hover', () => {
  const c = clock();
  const po = new PointerOrigin({ now: c.now });
  tap(po, c);
  c.t += 10 * TOUCH_GRACE_MS;
  // No event at all: a re-render re-reads :hover (toolbar _syncTabHover).
  assert.equal(po.hoverAllowed(), false);
  // A compat mousemove carries no pointerType and does not flip it either.
  po.note({ type: 'mousemove' });
  assert.equal(po.hoverAllowed({ type: 'mouseenter' }), false);
});

test('a real mouse after the grace gets its hover back (iPad trackpad, touch laptop)', () => {
  const c = clock();
  const po = new PointerOrigin({ now: c.now });
  tap(po, c);
  c.t += TOUCH_GRACE_MS + 1;
  po.note(ptr('pointerover', 'mouse'));
  assert.equal(po.hoverAllowed({ type: 'mouseenter' }), true);
  po.note(ptr('pointermove', 'pen'));
  assert.equal(po.hoverAllowed({ type: 'mouseenter' }), true);
});

test('a real mouse moved INSIDE the grace still waits it out', () => {
  const c = clock();
  const po = new PointerOrigin({ now: c.now });
  tap(po, c);
  c.t += 200;
  po.note(ptr('pointermove', 'mouse'));
  assert.equal(po.hoverAllowed({ type: 'mouseenter' }), false);
  c.t += TOUCH_GRACE_MS;
  assert.equal(po.hoverAllowed({ type: 'mouseenter' }), true);
});

test('pointer events alone (no touch events) also count fingers', () => {
  const c = clock();
  const po = new PointerOrigin({ now: c.now });
  po.hasTouchEvents = false;
  po.note(ptr('pointerdown', 'touch'));
  assert.equal(po.fingers, 1);
  c.t += 2000;
  assert.equal(po.hoverAllowed(), false);
  po.note(ptr('pointerup', 'touch'));
  assert.equal(po.fingers, 0);
  c.t += TOUCH_GRACE_MS;
  po.note(ptr('pointermove', 'mouse'));
  assert.equal(po.hoverAllowed(), true);
});

test('onTouch listeners run on each finger landing, not on moves or lifts', () => {
  const po = new PointerOrigin({ now: clock().now });
  let n = 0;
  const off = po.onTouch(() => { n++; });
  po.note(touch('touchstart', 1)); assert.equal(n, 1);
  po.note(touch('touchmove', 1)); assert.equal(n, 1);
  po.note(touch('touchend', 0)); assert.equal(n, 1);
  po.note(ptr('pointerdown', 'touch')); assert.equal(n, 2);
  po.note(ptr('pointerdown', 'mouse')); assert.equal(n, 2);
  off();
  po.note(touch('touchstart', 1)); assert.equal(n, 2);
});

// ---- the shared Tip ---------------------------------------------------------------
//
// tooltip.js imports `css` from lit (resolved by the browser's importmap), so it is
// loaded here from its own source with that one import stubbed and its relative
// imports pointed at the real files — the same pointerOrigin instance the test drives.
const root = new URL('../resources/js/', import.meta.url);
const src = readFileSync(new URL('tooltip.js', root), 'utf8')
  .replace("import { css } from 'lit';", 'const css = (s) => s.join("");')
  .replace("'./popup-place.js'", `'${new URL('popup-place.js', root)}'`)
  .replace("'./pointer-origin.js'", `'${new URL('pointer-origin.js', root)}'`);
const { Tip, TIP_DELAY } = await import('data:text/javascript,' + encodeURIComponent(src));

function fakeHost() {
  const classes = new Set();
  const tip = {
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    style: {}, textContent: '', offsetWidth: 100, offsetHeight: 20,
  };
  return { renderRoot: { querySelector: () => tip }, shown: () => classes.has('show') };
}
const target = { isConnected: true, getBoundingClientRect: () => ({ left: 10, top: 10, right: 40, bottom: 30, width: 30, height: 20 }) };
globalThis.window ??= { innerWidth: 800, innerHeight: 600 };

function withClock(fn) {
  return () => {
    const c = clock(1e6);
    const saved = { now: pointerOrigin.now, lastTouch: pointerOrigin.lastTouch, fingers: pointerOrigin.fingers, last: pointerOrigin.last };
    Object.assign(pointerOrigin, { now: c.now, lastTouch: -Infinity, fingers: 0, last: '' });
    mock.timers.enable({ apis: ['setTimeout'] });
    try { fn(c); } finally {
      mock.timers.reset();
      Object.assign(pointerOrigin, saved);
    }
  };
}
const advance = (c, ms) => { c.t += ms; mock.timers.tick(ms); };

test('Tip: a mouse hover opens the hint after the delay', withClock((c) => {
  const h = fakeHost(); const t = new Tip(h);
  pointerOrigin.note(ptr('pointerover', 'mouse'));
  t.enter({ currentTarget: target }, 'hello');
  advance(c, TIP_DELAY - 1); assert.equal(h.shown(), false);
  advance(c, 1); assert.equal(h.shown(), true);
}));

test("Tip: a tap's compat mouseenter never opens it, not even after the delay", withClock((c) => {
  const h = fakeHost(); const t = new Tip(h);
  tap(pointerOrigin, c);
  t.enter({ currentTarget: target, type: 'mouseenter' }, 'hello');
  advance(c, 5000); assert.equal(h.shown(), false);
  // …nor a re-render reading the sticky :hover long after.
  t.enter({ currentTarget: target }, 'hello');
  advance(c, 5000); assert.equal(h.shown(), false);
}));

test('Tip: a finger landing while the delay runs cancels it; one landing closes an open hint', withClock((c) => {
  const h = fakeHost(); const t = new Tip(h);
  pointerOrigin.note(ptr('pointerover', 'mouse'));
  t.enter({ currentTarget: target }, 'hello');
  advance(c, 300);
  pointerOrigin.note(touch('touchstart', 1));
  pointerOrigin.note(touch('touchend', 0));
  advance(c, 5000); assert.equal(h.shown(), false);
  // An open one closes at once.
  c.t += TOUCH_GRACE_MS; pointerOrigin.note(ptr('pointermove', 'mouse'));
  t.enter({ currentTarget: target }, 'hello');
  advance(c, TIP_DELAY); assert.equal(h.shown(), true);
  pointerOrigin.note(ptr('pointerdown', 'touch'));
  assert.equal(h.shown(), false);
}));

test('Tip: touch: true (a deliberate scrub) is the one way past the rule', withClock((c) => {
  const h = fakeHost(); const t = new Tip(h);
  pointerOrigin.note(touch('touchstart', 1));          // finger down, scrubbing
  t.enter({ currentTarget: target }, 'tile', null, { touch: true });
  advance(c, TIP_DELAY); assert.equal(h.shown(), true);
}));

test('Tip: a mouse hover more than the grace after a touch opens it', withClock((c) => {
  const h = fakeHost(); const t = new Tip(h);
  tap(pointerOrigin, c);
  c.t += TOUCH_GRACE_MS + 50;
  pointerOrigin.note(ptr('pointerover', 'mouse'));
  t.enter({ currentTarget: target, type: 'mouseenter' }, 'hello');
  advance(c, TIP_DELAY); assert.equal(h.shown(), true);
}));

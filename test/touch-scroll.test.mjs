// Unit tests for the swipe -> scroll-lines arithmetic. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TouchScroll, TOUCH_STEP_PX } from '../resources/js/touch-scroll.js';

test('dragging down shows older history (negative), up shows newer', () => {
  const s = new TouchScroll(20);
  s.start(100);
  assert.equal(s.move(140), -2);
  s.start(100);
  assert.equal(s.move(60), 2);
});

test('slow travel accumulates: the same distance scrolls the same lines', () => {
  const s = new TouchScroll(20);
  s.start(0);
  let total = 0;
  for (let y = 1; y <= 100; y++) total += s.move(y);
  assert.equal(total, -5);
});

test('reversing direction gives back the remainder first', () => {
  const s = new TouchScroll(20);
  s.start(0);
  assert.equal(s.move(15), 0);
  assert.equal(s.move(0), 0);     // back to where it started: nothing owed
  assert.equal(s.move(-20), 1);
});

test('a second finger ends the swipe; nothing scrolls until a fresh start', () => {
  const s = new TouchScroll(20);
  s.start(0, 2);
  assert.equal(s.active, false);
  assert.equal(s.move(100), 0);
  s.start(0);
  assert.equal(s.move(10, 2), 0);
  assert.equal(s.active, false);
  assert.equal(s.move(100), 0);
});

test('end() forgets the gesture', () => {
  const s = new TouchScroll();
  s.start(0); s.move(TOUCH_STEP_PX - 1); s.end();
  assert.equal(s.active, false);
  assert.equal(s.move(500), 0);
});

// ---- two-finger page pan -------------------------------------------------------
import { TwoFingerPan } from '../resources/js/touch-scroll.js';

test('two fingers moving up scroll the page down (content follows the fingers)', () => {
  const p = new TwoFingerPan();
  p.start([{ x: 100, y: 400 }, { x: 200, y: 400 }]);
  assert.deepEqual(p.move([{ x: 100, y: 350 }, { x: 200, y: 350 }]), { dx: 0, dy: 50 });
  assert.deepEqual(p.move([{ x: 110, y: 380 }, { x: 210, y: 380 }]), { dx: -10, dy: -30 });
});

test('the pan follows the midpoint, so a pinch alone does not move the page', () => {
  const p = new TwoFingerPan();
  p.start([{ x: 100, y: 300 }, { x: 200, y: 500 }]);
  assert.deepEqual(p.move([{ x: 50, y: 250 }, { x: 250, y: 550 }]), { dx: 0, dy: 0 });
});

test('one finger is not a pan; a pan that loses a finger stops', () => {
  const p = new TwoFingerPan();
  p.start([{ x: 1, y: 1 }]);
  assert.equal(p.active, false);
  p.start([{ x: 0, y: 0 }, { x: 10, y: 10 }]);
  assert.equal(p.move([{ x: 0, y: 0 }]), null);
  assert.equal(p.active, false);
});

// ---- FingerRoute: which gesture owns the fingers -------------------------------
import { FingerRoute, TWO_FINGER_GRACE_MS } from '../resources/js/touch-scroll.js';

test('route: one finger is a one-finger gesture; lifting it is idle', () => {
  const r = new FingerRoute();
  assert.equal(r.down(1, { t: 0 }), 'one');
  assert.equal(r.one, true);
  assert.equal(r.up(0), 'idle');
});

test('route: two fingers landing together are a two-finger gesture', () => {
  const r = new FingerRoute();
  assert.equal(r.down(2, { t: 0 }), 'two');
  assert.equal(r.two, true);
  // The second finger just after the first, before it moved: still two.
  const s = new FingerRoute();
  s.down(1, { t: 0 });
  assert.equal(s.down(2, { moved: false, t: 400 }), 'two');
  // Or moved, but within the grace time.
  const u = new FingerRoute();
  u.down(1, { t: 0 });
  assert.equal(u.down(2, { moved: true, t: TWO_FINGER_GRACE_MS - 1 }), 'two');
});

test('route: a second finger on a scroll that has started is SPENT, never a pan', () => {
  const r = new FingerRoute();
  r.down(1, { t: 0 });
  assert.equal(r.down(2, { moved: true, t: TWO_FINGER_GRACE_MS + 50 }), 'spent');
  assert.equal(r.one, false);
  assert.equal(r.two, false);
  // Lifting one of the two leaves it spent; lifting the last ends it.
  assert.equal(r.up(1), 'spent');
  assert.equal(r.up(0), 'idle');
  // The next touch starts clean.
  assert.equal(r.down(1, { t: 1000 }), 'one');
});

test('route: the finger left over from a two-finger gesture does nothing', () => {
  const r = new FingerRoute();
  r.down(2, { t: 0 });
  assert.equal(r.up(1), 'spent');
  // A third finger is spent too.
  const s = new FingerRoute();
  s.down(2, { t: 0 });
  assert.equal(s.down(3, { t: 10 }), 'spent');
  assert.equal(new FingerRoute().down(3, { t: 0 }), 'spent');
});

test('route: cancel ends any gesture (blur, hidden page, profile change)', () => {
  for (const setup of [(r) => r.down(1), (r) => r.down(2), (r) => { r.down(1); r.down(2, { moved: true, t: 999 }); }]) {
    const r = new FingerRoute();
    setup(r);
    r.cancel();
    assert.equal(r.mode, 'idle');
    // A touchend that arrives late after the cancel changes nothing.
    assert.equal(r.up(0), 'idle');
  }
});

test('route: a fresh single-finger touchstart always starts a one-finger gesture', () => {
  // A lost touchend (no up) must not leave the next touch spent or two.
  const r = new FingerRoute();
  r.down(1, { t: 0 });
  r.down(2, { moved: true, t: 999 });   // spent, then the touchend is lost
  assert.equal(r.down(1, { t: 5000 }), 'one');
});

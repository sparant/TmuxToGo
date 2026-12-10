// Where the first-run help's "seen" flag is kept (resources/js/help-seen.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SEEN_KEY, seenStorage, seenBefore, markSeen } from '../resources/js/help-seen.js';

const store = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};
const handler = { postMessage() {} };
const browserWin = () => ({ localStorage: store(), sessionStorage: store() });
const hostedWin = () => ({ ...browserWin(), webkit: { messageHandlers: { tmuxToGoHost: handler } } });

test('a plain browser keeps it per tab (sessionStorage)', () => {
  const w = browserWin();
  assert.equal(seenStorage(w), w.sessionStorage);
  assert.equal(seenBefore(w), false);
  markSeen(w);
  assert.equal(seenBefore(w), true);
  assert.equal(w.sessionStorage.m.get(SEEN_KEY), '1');
  assert.equal(w.localStorage.m.has(SEEN_KEY), false);
});

test('a native host keeps it per origin (localStorage)', () => {
  const w = hostedWin();
  assert.equal(seenStorage(w), w.localStorage);
  markSeen(w);
  assert.equal(w.localStorage.m.get(SEEN_KEY), '1');
  assert.equal(w.sessionStorage.m.has(SEEN_KEY), false);
  // A new web view of the same origin: fresh sessionStorage, same localStorage.
  const next = { ...hostedWin(), localStorage: w.localStorage };
  assert.equal(seenBefore(next), true);
});

test('a handler without postMessage is not a host', () => {
  const w = { ...browserWin(), webkit: { messageHandlers: { tmuxToGoHost: {} } } };
  assert.equal(seenStorage(w), w.sessionStorage);
});

test('a browser tab does not read a flag a hosted page left in localStorage', () => {
  const w = browserWin();
  w.localStorage.setItem(SEEN_KEY, '1');
  assert.equal(seenBefore(w), false);
});

test('blocked storage: never seen, and marking does not throw', () => {
  const throwing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const w = { localStorage: throwing, sessionStorage: throwing, webkit: { messageHandlers: { tmuxToGoHost: handler } } };
  assert.equal(seenBefore(w), false);
  assert.doesNotThrow(() => markSeen(w));
  const getterThrows = Object.defineProperty({}, 'sessionStorage', { get() { throw new Error('SecurityError'); } });
  assert.equal(seenStorage(getterThrows), null);
  assert.equal(seenBefore(getterThrows), false);
  assert.doesNotThrow(() => markSeen(getterThrows));
});

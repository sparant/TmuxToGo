// The page reads an adopted launcher's token from the URL fragment (launch-fragment.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readLaunchFragment, STORE_KEY, storedLaunchToken, clearStoredLaunchToken } from '../resources/js/launch-fragment.js';

const TOKEN = 'A'.repeat(43);
function fakeWin({ hash = '', token = '', readOnly = false, path = '/s3cret/', search = '', store = {} }) {
  const replaced = [];
  const win = {
    location: { hash, pathname: path, search },
    history: { state: { x: 1 }, replaceState: (st, t, url) => replaced.push(url) },
    replaced,
    sessionStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  };
  if (readOnly) Object.defineProperty(win, 'webtmux_launch_token', { get: () => token, set() {}, enumerable: true });
  else win.webtmux_launch_token = token;
  return win;
}

test('the fragment token fills the empty launch token and leaves the address bar', () => {
  const w = fakeWin({ hash: `#wlt=${TOKEN}` });
  assert.equal(readLaunchFragment(w), true);
  assert.equal(w.webtmux_launch_token, TOKEN);
  assert.deepEqual(w.replaced, ['/s3cret/']);
});

test('other fragment parts and the query stay', () => {
  const w = fakeWin({ hash: `#a=1&wlt=${TOKEN}&b=2`, search: '?q=1' });
  readLaunchFragment(w);
  assert.deepEqual(w.replaced, ['/s3cret/?q=1#a=1&b=2']);
});

test('an existing token is kept (a launched webtmux or the app), the fragment is still removed', () => {
  const w = fakeWin({ hash: `#wlt=${TOKEN}`, token: 'mine' });
  assert.equal(readLaunchFragment(w), false);
  assert.equal(w.webtmux_launch_token, 'mine');
  assert.deepEqual(w.replaced, ['/s3cret/']);
});

test('a read-only token (the app) is not taken over', () => {
  const w = fakeWin({ hash: `#wlt=${TOKEN}`, token: 'apps', readOnly: true });
  assert.equal(readLaunchFragment(w), false);
  assert.equal(w.webtmux_launch_token, 'apps');
});

test('no fragment, or a malformed or short token: nothing changes', () => {
  for (const hash of ['', '#', '#other=1', '#wlt=short', `#wlt=${TOKEN}!`]) {
    const w = fakeWin({ hash });
    assert.equal(readLaunchFragment(w), false, hash);
    assert.equal(w.webtmux_launch_token, '');
    assert.deepEqual(w.replaced, [], hash);
  }
});

test('the fragment token is also kept in sessionStorage', () => {
  const store = {};
  readLaunchFragment(fakeWin({ hash: `#wlt=${TOKEN}`, store }));
  assert.equal(store[STORE_KEY], TOKEN);
});

test('a reload without the fragment uses the stored token', () => {
  const store = { [STORE_KEY]: TOKEN };
  const w = fakeWin({ hash: '', store });
  assert.equal(readLaunchFragment(w), true);
  assert.equal(w.webtmux_launch_token, TOKEN);
  assert.deepEqual(w.replaced, []);
});

test('a new fragment replaces the stored token', () => {
  const NEW = 'B'.repeat(43);
  const store = { [STORE_KEY]: TOKEN };
  const w = fakeWin({ hash: `#wlt=${NEW}`, store });
  readLaunchFragment(w);
  assert.equal(w.webtmux_launch_token, NEW);
  assert.equal(store[STORE_KEY], NEW);
});

test('a non-empty token is never overwritten by the stored one, and nothing is stored from it', () => {
  const store = { [STORE_KEY]: TOKEN };
  const w = fakeWin({ hash: '', token: 'mine', store });
  assert.equal(readLaunchFragment(w), false);
  assert.equal(w.webtmux_launch_token, 'mine');
  const s2 = {};
  readLaunchFragment(fakeWin({ hash: `#wlt=${TOKEN}`, token: 'mine', store: s2 }));
  assert.deepEqual(s2, {});
});

test('no storage at all (blocked) is harmless', () => {
  const w = fakeWin({ hash: `#wlt=${TOKEN}` });
  w.sessionStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(readLaunchFragment(w), true);
  assert.equal(storedLaunchToken(w), '');
  clearStoredLaunchToken(w);
});

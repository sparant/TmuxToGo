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
  if (readOnly) Object.defineProperty(win, 'tmuxtogo_launch_token', { get: () => token, set() {}, enumerable: true });
  else win.tmuxtogo_launch_token = token;
  return win;
}

test('the fragment token fills the empty launch token and leaves the address bar', () => {
  const w = fakeWin({ hash: `#wlt=${TOKEN}` });
  assert.equal(readLaunchFragment(w), true);
  assert.equal(w.tmuxtogo_launch_token, TOKEN);
  assert.deepEqual(w.replaced, ['/s3cret/']);
});

test('other fragment parts and the query stay', () => {
  const w = fakeWin({ hash: `#a=1&wlt=${TOKEN}&b=2`, search: '?q=1' });
  readLaunchFragment(w);
  assert.deepEqual(w.replaced, ['/s3cret/?q=1#a=1&b=2']);
});

test('an existing token is kept (a launched tmuxtogo or the app), the fragment is still removed', () => {
  const w = fakeWin({ hash: `#wlt=${TOKEN}`, token: 'mine' });
  assert.equal(readLaunchFragment(w), false);
  assert.equal(w.tmuxtogo_launch_token, 'mine');
  assert.deepEqual(w.replaced, ['/s3cret/']);
});

test('a read-only token (the app) is not taken over', () => {
  const w = fakeWin({ hash: `#wlt=${TOKEN}`, token: 'apps', readOnly: true });
  assert.equal(readLaunchFragment(w), false);
  assert.equal(w.tmuxtogo_launch_token, 'apps');
});

test('no fragment, or a malformed or short token: nothing changes', () => {
  for (const hash of ['', '#', '#other=1', '#wlt=short', `#wlt=${TOKEN}!`]) {
    const w = fakeWin({ hash });
    assert.equal(readLaunchFragment(w), false, hash);
    assert.equal(w.tmuxtogo_launch_token, '');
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
  assert.equal(w.tmuxtogo_launch_token, TOKEN);
  assert.deepEqual(w.replaced, []);
});

test('a new fragment replaces the stored token', () => {
  const NEW = 'B'.repeat(43);
  const store = { [STORE_KEY]: TOKEN };
  const w = fakeWin({ hash: `#wlt=${NEW}`, store });
  readLaunchFragment(w);
  assert.equal(w.tmuxtogo_launch_token, NEW);
  assert.equal(store[STORE_KEY], NEW);
});

test('a non-empty token is never overwritten by the stored one, and nothing is stored from it', () => {
  const store = { [STORE_KEY]: TOKEN };
  const w = fakeWin({ hash: '', token: 'mine', store });
  assert.equal(readLaunchFragment(w), false);
  assert.equal(w.tmuxtogo_launch_token, 'mine');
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

// The installed Chrome app opens its saved address: no fragment. The launcher hands the token over.
function withXhr(w, { status = 200, body = JSON.stringify({ token: TOKEN }), hostname = '127.0.0.1', calls = [] } = {}) {
  w.location.hostname = hostname;
  w.XMLHttpRequest = class {
    open(m, u, async) { calls.push({ m, u, async }); }
    setRequestHeader(k, v) { calls.push({ k, v }); }
    send() { this.status = status; this.responseText = body; }
  };
  return calls;
}

test('the Chrome app (no fragment, nothing stored) gets the token from the launcher handoff', () => {
  const w = fakeWin({});
  const calls = withXhr(w);
  assert.equal(readLaunchFragment(w), true);
  assert.equal(w.tmuxtogo_launch_token, TOKEN);
  assert.deepEqual(calls[0], { m: 'GET', u: '/_launcher/handoff', async: false });
  assert.deepEqual(calls[1], { k: 'X-TmuxToGo-Handoff', v: '1' });
  assert.equal(storedLaunchToken(w), TOKEN);
});

test('the launcher handoff beats a stored token from an earlier launch', () => {
  const NEW = 'B'.repeat(43);
  const w = fakeWin({ store: { [STORE_KEY]: TOKEN } });
  withXhr(w, { body: JSON.stringify({ token: NEW }) });
  readLaunchFragment(w);
  assert.equal(w.tmuxtogo_launch_token, NEW);
});

test('no handoff on a non-loopback address, with an injected token, or on a refusal', () => {
  const far = fakeWin({}); const c1 = withXhr(far, { hostname: 'example.com' });
  assert.equal(readLaunchFragment(far), false); assert.deepEqual(c1, []);
  const has = fakeWin({ token: 'x' }); const c2 = withXhr(has);
  readLaunchFragment(has); assert.deepEqual(c2, []);
  const no = fakeWin({}); withXhr(no, { status: 403, body: 'refused' });
  assert.equal(readLaunchFragment(no), false); assert.equal(no.tmuxtogo_launch_token, '');
  const bad = fakeWin({}); withXhr(bad, { body: JSON.stringify({ token: 'short' }) });
  assert.equal(readLaunchFragment(bad), false);
});

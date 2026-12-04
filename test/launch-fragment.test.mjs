// The page reads an adopted launcher's token from the URL fragment (launch-fragment.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readLaunchFragment } from '../resources/js/launch-fragment.js';

const TOKEN = 'A'.repeat(43);
function fakeWin({ hash, token = '', readOnly = false, path = '/s3cret/', search = '' }) {
  const replaced = [];
  const win = {
    location: { hash, pathname: path, search },
    history: { state: { x: 1 }, replaceState: (st, t, url) => replaced.push(url) },
    replaced,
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

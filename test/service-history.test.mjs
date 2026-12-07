import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressHistory } from '../resources/js/service-history.js';

const fresh = (...paths) => { const h = new AddressHistory(); for (const p of paths) h.loaded(p); return h; };

test('loads append; the ends are disabled', () => {
  const h = fresh('/', '/a', '/b');
  assert.deepEqual(h.entries, ['/', '/a', '/b']);
  assert.equal(h.index, 2);
  assert.equal(h.canBack, true);
  assert.equal(h.canForward, false);
  const e = new AddressHistory();
  assert.equal(e.canBack, false); assert.equal(e.canForward, false);
  assert.equal(e.back(), null); assert.equal(e.forward(), null);
});

test('a reload (same address) appends nothing; an unknown address changes nothing', () => {
  const h = fresh('/', '/a');
  h.loaded('/a');
  h.loaded(null);
  assert.deepEqual(h.entries, ['/', '/a']);
});

test('back and forward move the index without appending', () => {
  const h = fresh('/', '/a', '/b');
  assert.equal(h.back(), '/a');
  h.loaded('/a'); // the load ◀ caused
  assert.deepEqual([h.index, h.entries.length], [1, 3]);
  assert.equal(h.back(), '/');
  h.loaded('/');
  assert.equal(h.canBack, false);
  assert.equal(h.forward(), '/a');
  h.loaded('/a');
  assert.equal(h.forward(), '/b');
  h.loaded('/b');
  assert.deepEqual([h.index, h.canForward], [2, false]);
});

test('a new address after going back truncates the forward entries', () => {
  const h = fresh('/', '/a', '/b');
  h.back(); h.loaded('/a');
  h.loaded('/c'); // a link clicked in the frame
  assert.deepEqual(h.entries, ['/', '/a', '/c']);
  assert.equal(h.index, 2);
  assert.equal(h.canForward, false);
});

test('a pending back that lands elsewhere (a redirect): the index stays, the entry is replaced', () => {
  const h = fresh('/', '/old', '/b');
  assert.equal(h.back(), '/old');
  h.loaded('/new'); // /old redirected
  assert.deepEqual(h.entries, ['/', '/new', '/b']);
  assert.equal(h.index, 1);
  assert.equal(h.pending, null);
  assert.equal(h.forward(), '/b');
});

test('a typed address is appended now and its load lands on it (a redirect replaces it)', () => {
  const h = fresh('/', '/a');
  h.back(); h.loaded('/');
  h.go('/typed'); // forward entry /a goes
  assert.deepEqual(h.entries, ['/', '/typed']);
  h.loaded('/typed/index.html');
  assert.deepEqual(h.entries, ['/', '/typed/index.html']);
  assert.equal(h.index, 1);
  h.loaded('/typed/index.html#x'); // not ours: a new address
  assert.equal(h.entries.length, 3);
});

test('a load with an unknown address still clears the pending target', () => {
  const h = fresh('/', '/a');
  h.back();
  h.loaded(null);
  assert.equal(h.pending, null);
  h.loaded('/z');
  assert.deepEqual(h.entries, ['/', '/z']); // the index was already at '/', so the new address replaced the forward entry
  assert.equal(h.current, '/z');
});

// Item 325: the launcher's location is path and query only (a request carries no #fragment),
// so a load we started at "/a.html#sec" came back as "/a.html" and the bar lost "#sec".
test('325: a load we started keeps its #fragment when the launcher names the same page', () => {
  const h = fresh('/', '/a.html');
  h.go('/b.html#sec-2');
  assert.equal(h.loaded('/b.html'), '/b.html#sec-2');
  assert.deepEqual(h.entries, ['/', '/a.html', '/b.html#sec-2']);
});

test('325: back and forward land on entries that keep their fragments', () => {
  const h = fresh('/', '/b.html#sec-2', '/c.html#top');
  assert.equal(h.back(), '/b.html#sec-2');
  h.loaded('/b.html');
  assert.deepEqual(h.entries, ['/', '/b.html#sec-2', '/c.html#top']);
  assert.equal(h.forward(), '/c.html#top');
  assert.equal(h.loaded('/c.html'), '/c.html#top');
});

test('325: a restore or reconnect (a load we asked for, no history yet) keeps the fragment; a redirect or a link elsewhere does not', () => {
  const h = new AddressHistory();
  assert.equal(h.loaded('/book/ch2.html', '/book/ch2.html#heading'), '/book/ch2.html#heading');
  assert.deepEqual(h.entries, ['/book/ch2.html#heading']);
  const r = new AddressHistory();
  assert.equal(r.loaded('/login', '/book/ch2.html#heading'), '/login');
  assert.equal(r.loaded('/other.html', null), '/other.html');
});

test('325: the script\'s own report (with its fragment) is taken as it is', () => {
  const h = fresh('/a.html');
  h.moved('/a.html#sec', 'pop');
  assert.deepEqual(h.entries, ['/a.html', '/a.html#sec']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAddress, frameAddress, fitLeft, locationUrl, queryLocation } from '../resources/js/service-address.js';

const svc = { name: 'nb', url: 'http://127.0.0.1:41234/', open: 'http://127.0.0.1:41234/__tmuxtogo/service-auth?ticket=T&to=%2F' };

test('a path, with or without its slash, is taken as is', () => {
  assert.deepEqual(parseAddress('/docs/a.html?x=1#h', svc), { ok: true, path: '/docs/a.html?x=1#h' });
  assert.deepEqual(parseAddress('docs/a.html', svc), { ok: true, path: '/docs/a.html' });
  assert.deepEqual(parseAddress('?q=1', svc), { ok: true, path: '/?q=1' });
  assert.deepEqual(parseAddress('  /x  ', svc), { ok: true, path: '/x' });
});

test('a full address on the service origin is accepted, another origin refused', () => {
  assert.deepEqual(parseAddress('http://127.0.0.1:41234/a/b', svc), { ok: true, path: '/a/b' });
  assert.deepEqual(parseAddress('http://127.0.0.1:41234', svc), { ok: true, path: '/' });
  for (const bad of ['http://127.0.0.1:41235/a', 'https://127.0.0.1:41234/a', 'https://example.com/', '//example.com/x',
    '/\\example.com/x', 'http://localhost:41234/a', 'javascript:alert(1)', 'http://127.0.0.1:41234@evil.com/']) {
    const r = parseAddress(bad, svc);
    assert.equal(r.ok, false, bad);
    assert.ok(r.message.length > 0 && r.message.length < 80);
  }
});

test('empty, control characters, spaces and the sign-in path are refused', () => {
  for (const bad of ['', '   ', '/a b', '/a\u0000b', '/__tmuxtogo/service-auth?ticket=x']) assert.equal(parseAddress(bad, svc).ok, false, JSON.stringify(bad));
});

test('frameAddress goes through the sign-in for a private service, plain for a public one', () => {
  const u = new URL(frameAddress(svc, '/docs/a.html?x=1'));
  assert.equal(u.pathname, '/__tmuxtogo/service-auth');
  assert.equal(u.searchParams.get('ticket'), 'T');
  assert.equal(u.searchParams.get('to'), '/docs/a.html?x=1');
  assert.equal(frameAddress({ name: 'p', url: 'http://127.0.0.1:18182/app', open: 'http://127.0.0.1:18182/app' }, '/z'), 'http://127.0.0.1:18182/z');
  assert.equal(new URL(frameAddress(svc, '//evil.com')).searchParams.get('to'), '/');
});

test('fitLeft keeps the tail of a path', () => {
  const m = (s) => s.length * 10;
  assert.equal(fitLeft('/a/b', 100, m), '/a/b');
  const r = fitLeft('/book/chapter/section-3.html', 100, m);
  assert.ok(r.startsWith('…') && r.length === 10 && '/book/chapter/section-3.html'.endsWith(r.slice(1)));
  assert.equal(fitLeft('/abc', 5, m), '…');
});

test('queryLocation reads the path, carries the token, and never throws', async () => {
  let asked;
  const ok = async (u) => { asked = u; return { ok: true, json: async () => ({ name: 'nb', path: '/x?y=1' }) }; };
  assert.equal(await queryLocation(ok, 'nb', 'tok'), '/x?y=1');
  assert.equal(asked, locationUrl('nb', 'tok'));
  assert.match(asked, /name=nb&t=tok$/);
  assert.equal(await queryLocation(async () => ({ ok: false }), 'nb'), null);
  assert.equal(await queryLocation(async () => { throw new Error('x'); }, 'nb'), null);
  assert.equal(await queryLocation(async () => ({ ok: true, json: async () => ({ path: '' }) }), 'nb'), null);
  assert.equal(await queryLocation(async () => ({ ok: true, json: async () => ({ path: 'http://evil/' }) }), 'nb'), null);
});

test('325: keepFragment keeps the asked #fragment only for the same page', async () => {
  const { keepFragment } = await import('../resources/js/service-address.js');
  assert.equal(keepFragment('/a.html', '/a.html#x'), '/a.html#x');
  assert.equal(keepFragment('/a.html?q=1', '/a.html?q=1#x'), '/a.html?q=1#x');
  assert.equal(keepFragment('/a.html', '/b.html#x'), '/a.html');
  assert.equal(keepFragment('/a.html#y', '/a.html#x'), '/a.html#y');
  assert.equal(keepFragment('/a.html', '/a.html'), '/a.html');
  assert.equal(keepFragment(null, '/a.html#x'), null);
  assert.equal(keepFragment('/a.html', null), '/a.html');
});

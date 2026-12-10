// Unit tests for resources/js/view-profile.js: how a page names its view profile.
// Run with `node --test test/`. The module is pure; under node there is no location, no
// handler and no storage, so the singleton is desktop-default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NAME_RE, KEY_RE, NAME_KEY, SEED_KEY, parseName, cleanName, hostedWindow,
  pageViewProfile, stateOptionFor, viewProfile, switchProfile,
} from '../resources/js/view-profile.js';
import { findHandler } from '../resources/js/host-bridge.js';

const store = (data = {}) => ({ getItem: (k) => (k in data ? data[k] : null) });

test('under node the singleton is desktop-default', () => {
  assert.equal(viewProfile.key, 'desktop-default');
  assert.equal(viewProfile.platform, 'desktop');
  assert.equal(viewProfile.seed, '');
  assert.equal(viewProfile.fromUrl, false);
});

test('names: the rules and parseName', () => {
  for (const ok of ['default', 'work', 'a', '0', 'a-b-c', 'x'.repeat(24), '1-2']) {
    assert.equal(parseName(ok), ok, ok);
    assert.ok(NAME_RE.test(ok));
  }
  for (const bad of ['', '-a', 'A', 'Work', 'a b', 'a_b', 'a.b', 'x'.repeat(25), 'é', ' a', 'a\n', null, undefined, 3, {}]) {
    assert.equal(parseName(bad), null, String(bad));
  }
});

test('keys: the server-side shape', () => {
  assert.ok(KEY_RE.test('iphone-default'));
  assert.ok(KEY_RE.test('desktop-work-2'));
  assert.ok(!KEY_RE.test('default'));
  assert.ok(!KEY_RE.test('Desktop-default'));
  assert.ok(!KEY_RE.test('desktop-'));
});

test('cleanName', () => {
  assert.equal(cleanName('Work'), 'work');
  assert.equal(cleanName('  My Work  Laptop! '), 'my-work-laptop');
  assert.equal(cleanName('--a--'), 'a');
  assert.equal(cleanName('a'.repeat(40)), 'a'.repeat(24));
  assert.equal(cleanName('a;b$c'), 'a-b-c');
  assert.equal(cleanName('日本'), null);
  assert.equal(cleanName('---'), null);
  assert.equal(cleanName(''), null);
  assert.equal(cleanName(null), null);
  for (const s of ['Work', 'My Work!', 'x'.repeat(30) + '-y', '9 lives']) assert.ok(NAME_RE.test(cleanName(s)), s);
});

test('name precedence: URL over init over storage over default', () => {
  const storage = store({ [NAME_KEY]: 'stored' });
  const init = { viewProfile: { name: 'fromhost' } };
  let p = pageViewProfile({ search: '?viewProfile=url', storage, init });
  assert.deepEqual([p.name, p.fromUrl, p.key], ['url', true, 'desktop-url']);
  p = pageViewProfile({ search: '?x=1', storage, init });
  assert.deepEqual([p.name, p.fromUrl], ['fromhost', false]);
  p = pageViewProfile({ search: '', storage });
  assert.deepEqual([p.name, p.fromUrl], ['stored', false]);
  p = pageViewProfile({});
  assert.deepEqual([p.name, p.key], ['default', 'desktop-default']);
});

test('an invalid value at one level falls to the next, not to a bad key', () => {
  const storage = store({ [NAME_KEY]: 'Bad Name' });
  let p = pageViewProfile({ search: '?viewProfile=BAD', storage, init: { viewProfile: { name: '../x' } } });
  assert.equal(p.name, 'default');
  assert.equal(p.fromUrl, false);
  p = pageViewProfile({ search: '?viewProfile=BAD', storage: store({ [NAME_KEY]: 'ok' }) });
  assert.equal(p.name, 'ok');
  assert.ok(KEY_RE.test(p.key));
});

test('hosted pages are iphone, others desktop', () => {
  assert.equal(pageViewProfile({ hosted: true }).key, 'iphone-default');
  assert.equal(pageViewProfile({ hosted: true, search: '?viewProfile=work' }).key, 'iphone-work');
  assert.equal(pageViewProfile({ hosted: false }).key, 'desktop-default');
  assert.equal(pageViewProfile({ hosted: true }).platform, 'iphone');
});

test('seed: a valid stored key other than the profile own key, else empty', () => {
  assert.equal(pageViewProfile({ storage: store({ [SEED_KEY]: 'desktop-work' }) }).seed, 'desktop-work');
  assert.equal(pageViewProfile({ storage: store({ [SEED_KEY]: 'desktop-default' }) }).seed, '', 'same as own key');
  assert.equal(pageViewProfile({ storage: store({ [SEED_KEY]: 'nonsense' }) }).seed, '');
  assert.equal(pageViewProfile({ storage: store({ [SEED_KEY]: 'x; kill-server' }) }).seed, '');
  assert.equal(pageViewProfile({ storage: store({}) }).seed, '');
  assert.equal(pageViewProfile({ hosted: true, storage: store({ [SEED_KEY]: 'desktop-default' }) }).seed, 'desktop-default');
});

test('storage that throws or is absent is treated as empty', () => {
  const throwing = { getItem() { throw new Error('denied'); } };
  const p = pageViewProfile({ storage: throwing, search: '' });
  assert.deepEqual([p.key, p.seed], ['desktop-default', '']);
  assert.equal(pageViewProfile({ storage: null }).key, 'desktop-default');
});

test('stateOptionFor', () => {
  assert.equal(stateOptionFor('iphone-default'), '@ttg_state_iphone-default');
});

test('hostedWindow agrees with host-bridge findHandler on five fake windows', () => {
  const wins = [
    {},
    { webkit: { messageHandlers: { tmuxToGoHost: {} } } },
    { webkit: { messageHandlers: { tmuxToGoHost: { postMessage() {} } } } },
    { webkit: { messageHandlers: { other: { postMessage() {} } } } },
    { get webkit() { throw new Error('boom'); } },
    null,
  ];
  for (const w of wins) assert.equal(hostedWindow(w), findHandler(w) !== null);
  assert.equal(hostedWindow(wins[2]), true);
  assert.equal(hostedWindow(wins[0]), false);
});

test('switchProfile writes the name and the seed, flushes, then reloads once', () => {
  const log = [];
  const data = {};
  const storage = { setItem: (k, v) => { data[k] = v; log.push(`set ${k}`); } };
  assert.equal(switchProfile('work', { storage, current: 'desktop-default', flush: () => log.push('flush'), reload: () => log.push('reload') }), true);
  assert.deepEqual(data, { [NAME_KEY]: 'work', [SEED_KEY]: 'desktop-default' });
  assert.deepEqual(log, [`set ${NAME_KEY}`, `set ${SEED_KEY}`, 'flush', 'reload']);
});

test('switchProfile still reloads when storage or flush throw', () => {
  let n = 0;
  const storage = { setItem() { throw new Error('denied'); } };
  assert.equal(switchProfile('x', { storage, current: 'desktop-default', flush: () => { throw new Error('f'); }, reload: () => { n++; } }), true);
  assert.equal(n, 1);
});

test('pickedElsewhere: a valid different name under NAME_KEY, not from the URL', async () => {
  const { pickedElsewhere } = await import('../resources/js/view-profile.js');
  const here = { name: 'default', fromUrl: false };
  assert.equal(pickedElsewhere({ key: NAME_KEY, newValue: 'work' }, here), true);
  assert.equal(pickedElsewhere({ key: NAME_KEY, newValue: 'default' }, here), false);
  assert.equal(pickedElsewhere({ key: NAME_KEY, newValue: 'Bad Name' }, here), false);
  assert.equal(pickedElsewhere({ key: NAME_KEY, newValue: null }, here), false);
  assert.equal(pickedElsewhere({ key: 'other', newValue: 'work' }, here), false);
  assert.equal(pickedElsewhere({ key: NAME_KEY, newValue: 'work' }, { name: 'default', fromUrl: true }), false);
});

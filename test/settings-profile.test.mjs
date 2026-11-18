// The view profile picker group (resources/js/settings/profile.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettings } from '../resources/js/settings-registry.js';
import { profileGroup, profileNames } from '../resources/js/settings/profile.js';

const make = ({ keys = {}, vp = {}, } = {}) => {
  const switched = [];
  const viewProfile = { platform: 'desktop', name: 'default', key: 'desktop-default', fromUrl: false, ...vp };
  const commonStore = { section: (n) => (n === 'profiles' ? { keys } : {}) };
  const s = createSettings({ groups: [profileGroup], deps: { commonStore, viewProfile, switchProfile: (n) => { switched.push(n); return true; } } });
  return { s, switched, viewProfile, commonStore };
};
const values = (s) => s.entry('profile.name').options.map((o) => o.value);

test('options: this platform only, default first, the rest sorted', () => {
  const { s } = make({ keys: { 'desktop-work': 1, 'iphone-couch': 1, 'desktop-alpha': 1, 'desktop-default': 1, 'bad key': 1 } });
  assert.deepEqual(values(s), ['default', 'alpha', 'work']);
  const h = make({ keys: { 'desktop-work': 1, 'iphone-couch': 1, 'iphone-default': 1 }, vp: { platform: 'iphone', key: 'iphone-default' } });
  assert.deepEqual(values(h.s), ['default', 'couch']);
});

test('the current name is always listed, even when unknown to the common store', () => {
  const { s } = make({ vp: { name: 'solo', key: 'desktop-solo' } });
  assert.deepEqual(values(s), ['default', 'solo']);
  assert.equal(s.get('profile.name'), 'solo');
  assert.deepEqual(profileNames({ viewProfile: { platform: 'desktop', name: 'default' } }), ['default']);
});

test('write of the current name is a no-op, another name switches', () => {
  const { s, switched } = make({ keys: { 'desktop-work': 1 } });
  assert.equal(s.set('profile.name', 'default'), true);
  assert.deepEqual(switched, []);
  assert.equal(s.set('profile.name', 'work'), true);
  assert.deepEqual(switched, ['work']);
  assert.equal(s.set('profile.name', 'nope'), false);
});

test('create cleans the text and refuses what leaves nothing', () => {
  const { s, switched } = make();
  assert.equal(s.get('profile.create'), '');
  assert.equal(s.set('profile.create', 'Work 2'), true);
  assert.deepEqual(switched, ['work-2']);
  assert.equal(s.set('profile.create', '  !!! '), false);
  assert.equal(s.set('profile.create', ''), false);
  assert.deepEqual(switched, ['work-2']);
  assert.equal(s.set('profile.create', 'x'.repeat(25)), false);
});

test('under fromUrl neither entry applies', () => {
  const { s, switched } = make({ vp: { fromUrl: true } });
  for (const id of ['profile.name', 'profile.create']) {
    const e = s.entry(id);
    assert.equal(e.applies, false);
    assert.equal(e.reason, 'Set in the page address');
  }
  assert.equal(s.set('profile.create', 'abc'), false);
  assert.deepEqual(switched, []);
});

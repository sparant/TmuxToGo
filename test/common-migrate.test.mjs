// The common blob's pure rules (resources/js/common-migrate.js) and their wiring in the
// real StateStore. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateCommon, mergeProfiles, profilesPatch, PROFILE_SEEN_MAX_AGE } from '../resources/js/common-migrate.js';
import { StateStore } from '../resources/js/state-store.js';

const profile = { sessionOrder: ['b', 'a'], toolbar: { saveDir: '/data', recentMax: 4 } };

test('migrateCommon copies the session order and the save directory, and marks it done', () => {
  assert.deepEqual(migrateCommon({ profileState: profile, commonState: {} }),
    { sessionOrder: ['b', 'a'], save: { dir: '/data' }, migrated: 1 });
  assert.deepEqual(migrateCommon({ profileState: profile, commonState: undefined }),
    { sessionOrder: ['b', 'a'], save: { dir: '/data' }, migrated: 1 });
});

test('migrateCommon: already migrated -> null; nothing to migrate -> just the mark', () => {
  assert.equal(migrateCommon({ profileState: profile, commonState: { migrated: 1 } }), null);
  assert.deepEqual(migrateCommon({ profileState: {}, commonState: {} }), { migrated: 1 });
  assert.deepEqual(migrateCommon({ profileState: null, commonState: null }), { migrated: 1 });
  assert.deepEqual(migrateCommon({ profileState: { sessionOrder: [], toolbar: { saveDir: '' } }, commonState: {} }), { migrated: 1 });
});

test('migrateCommon never overwrites a value the common blob already has', () => {
  const p = migrateCommon({ profileState: profile, commonState: { sessionOrder: ['z'], save: { dir: '/keep' } } });
  assert.deepEqual(p, { migrated: 1 });
  const q = migrateCommon({ profileState: profile, commonState: { save: { other: 1 } } });
  assert.deepEqual(q.save, { other: 1, dir: '/data' });
});

test('mergeProfiles: union of keys, the larger time wins, nothing else lost', () => {
  const out = mergeProfiles({ keys: { a: 1 } }, { keys: { a: 1, b: 5, c: 9 } }, { keys: { a: 1, c: 20, d: 3 }, x: 1 });
  assert.deepEqual(out, { keys: { a: 1, b: 5, c: 20, d: 3 }, x: 1 });
  assert.deepEqual(mergeProfiles(undefined, { keys: { a: 2 } }, undefined), { keys: { a: 2 } });
  assert.deepEqual(mergeProfiles(null, null, { keys: { a: 2 } }), { keys: { a: 2 } });
  assert.deepEqual(mergeProfiles({}, { keys: 'bad' }, { keys: [1] }), { keys: {} });
});

test('profilesPatch: written when absent or older than 24 h, not when fresh', () => {
  const now = 10 * PROFILE_SEEN_MAX_AGE;
  assert.deepEqual(profilesPatch({}, 'iphone-default', now), { keys: { 'iphone-default': now } });
  assert.deepEqual(profilesPatch(undefined, 'k', now), { keys: { k: now } });
  assert.equal(profilesPatch({ k: now - 1000 }, 'k', now), null);
  assert.deepEqual(profilesPatch({ k: now - PROFILE_SEEN_MAX_AGE - 1, o: 7 }, 'k', now), { keys: { k: now, o: 7 } });
  assert.equal(profilesPatch({}, '', now), null);
});

test('the real store carries the merge: two pages adding their keys at once keep both', () => {
  const mk = () => { const s = new StateStore({ cacheKey: 'test-common', legacy: false }); s.registerMerge('profiles', mergeProfiles); return s; };
  const a = mk();
  a.load({ v: 1, rev: 1, profiles: { keys: { x: 1 } } }, 's');
  a.patchSection('profiles', { keys: { x: 1, mine: 5 } });
  a.load({ v: 1, rev: 2, profiles: { keys: { x: 1, theirs: 6 } } }, 's');
  assert.deepEqual(a.section('profiles').keys, { x: 1, mine: 5, theirs: 6 });
});

import { wireCommonState } from '../resources/js/common-migrate.js';

const pair = () => {
  const p = new StateStore({ cacheKey: 'test-prof', legacy: false });
  const c = new StateStore({ cacheKey: 'test-comm', legacy: false });
  wireCommonState(p, c, 'desktop-default', () => 1000);
  return { p, c };
};
const profBlob = { v: 1, rev: 1, sessionOrder: ['b', 'a'], toolbar: { saveDir: '/data' } };

test('wireCommonState: profile loads first, then common', () => {
  const { p, c } = pair();
  p.load(profBlob, 's');
  assert.equal(c.state.migrated, undefined, 'waits for the common store');
  c.load(undefined, 's');
  assert.deepEqual(c.state.sessionOrder, ['b', 'a']);
  assert.deepEqual(c.state.save, { dir: '/data' });
  assert.equal(c.state.migrated, 1);
  assert.deepEqual(c.state.profiles.keys, { 'desktop-default': 1000 });
});

test('wireCommonState: common loads first, then profile', () => {
  const { p, c } = pair();
  c.load(undefined, 's');
  assert.equal(c.state.migrated, undefined, 'waits for the profile store');
  assert.deepEqual(c.state.profiles.keys, { 'desktop-default': 1000 });
  p.load(profBlob, 's');
  assert.deepEqual(c.state.sessionOrder, ['b', 'a']);
  assert.equal(c.state.save.dir, '/data');
  assert.equal(c.state.migrated, 1);
});

test('wireCommonState: already migrated -> nothing copied; fresh own key -> not rewritten', () => {
  const { p, c } = pair();
  p.load(profBlob, 's');
  c.load({ v: 1, rev: 4, migrated: 1, profiles: { keys: { 'desktop-default': 900 } } }, 's');
  assert.equal(c.state.sessionOrder, undefined);
  assert.equal(c.state.save, undefined);
  assert.deepEqual(c.state.profiles.keys, { 'desktop-default': 900 });
});

test('wireCommonState: nothing to migrate still marks it done', () => {
  const { p, c } = pair();
  p.load({ v: 1, rev: 1 }, 's');
  c.load(undefined, 's');
  assert.equal(c.state.migrated, 1);
  assert.equal(c.state.sessionOrder, undefined);
});

test('wireCommonState: a remote blob that lost this page\'s key gets it put back', async () => {
  const { c } = pair();
  c.load({ v: 1, rev: 1, migrated: 1 }, 's');
  assert.deepEqual(c.state.profiles.keys, { 'desktop-default': 1000 });
  c.load({ v: 1, rev: 5, migrated: 1, profiles: { keys: { other: 3 } } }, 's');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(c.state.profiles.keys, { other: 3, 'desktop-default': 1000 });
});

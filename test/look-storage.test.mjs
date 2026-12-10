// Unit tests for look-storage.js: the profile-backed `storage` of the six look settings.
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLookStorage, migrateLook, lookKeys, LOOK_SECTION } from '../resources/js/look-storage.js';
import { loadFontSize, saveFontSize } from '../resources/js/font-size.js';
import { loadTheme, saveTheme, saveAppearance, loadDarkTheme, loadLightTheme, loadAppearance, saveLightTheme } from '../resources/js/term-theme.js';

function memLocal(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    map: m,
  };
}
// The part of StateStore these functions use.
function fakeStore(look) {
  const state = look ? { [LOOK_SECTION]: { ...look } } : {};
  return {
    state,
    patches: 0,
    section: (n) => state[n] || {},
    patchSection(n, p) { this.patches++; state[n] = { ...(state[n] || {}), ...p }; return true; },
  };
}
const [SIZE, THEME, WEIGHT, SPACING, FAMILY, BAR] = lookKeys();

test('the look keys are the modules\' constants (the legacy theme key stays for the migration)', () => {
  assert.deepEqual(lookKeys(), [
    'tmuxtogo-font-size', 'tmuxtogo-theme', 'tmuxtogo-font-weight',
    'tmuxtogo-letter-spacing', 'tmuxtogo-font-family', 'tmuxtogo-bottom-bar',
    'tmuxtogo-appearance', 'tmuxtogo-theme-dark', 'tmuxtogo-theme-light',
  ]);
});

test('the six keys round-trip through the profile', () => {
  const store = fakeStore(); const local = memLocal();
  const s = createLookStorage({ store, local });
  const vals = ['16', 'light', '300', '1', 'Menlo', '1', 'dark', 'classic', 'linen'];
  lookKeys().forEach((k, i) => s.setItem(k, vals[i]));
  lookKeys().forEach((k, i) => assert.equal(s.getItem(k), vals[i]));
  assert.deepEqual(store.state.look, Object.fromEntries(lookKeys().map((k, i) => [k, vals[i]])));
  assert.equal(local.map.size, 0, 'nothing written to localStorage');
  s.removeItem(THEME);
  assert.equal(s.getItem(THEME), null);
  assert.equal(store.state.look[THEME], null);
});

test('other keys pass through to localStorage', () => {
  const store = fakeStore(); const local = memLocal({ other: 'x' });
  const s = createLookStorage({ store, local });
  assert.equal(s.getItem('other'), 'x');
  s.setItem('another', 'y');
  assert.equal(local.getItem('another'), 'y');
  s.removeItem('other');
  assert.equal(local.getItem('other'), null);
  assert.equal(store.patches, 0);
});

test('before migration reads come from localStorage; a profile value wins', () => {
  const store = fakeStore(); const local = memLocal({ [THEME]: 'light', [SIZE]: '18' });
  const s = createLookStorage({ store, local });
  assert.equal(s.getItem(THEME), 'light');
  s.setItem(THEME, 'soft');
  assert.equal(s.getItem(THEME), 'soft', 'a write is read back before migration');
  assert.equal(s.getItem(SIZE), '18');
  s.removeItem(SIZE);
  assert.equal(s.getItem(SIZE), null, 'a removal is read back before migration');
});

test('after migration reads ignore localStorage', () => {
  const store = fakeStore({ migrated: 1, [SIZE]: '20' }); const local = memLocal({ [THEME]: 'light', [SIZE]: '18' });
  const s = createLookStorage({ store, local });
  assert.equal(s.getItem(SIZE), '20');
  assert.equal(s.getItem(THEME), null);
});

test('migration copies only what is absent, leaves localStorage, and runs once', () => {
  const store = fakeStore({ [SIZE]: '22' });
  const local = memLocal({ [SIZE]: '18', [THEME]: 'light', [BAR]: '1', unrelated: 'q' });
  assert.equal(migrateLook(store, local), true);
  assert.deepEqual(store.state.look, { migrated: 1, [SIZE]: '22', [THEME]: 'light', [BAR]: '1' });
  assert.equal(store.patches, 1, 'one patchSection');
  assert.equal(local.getItem(THEME), 'light');
  const before = JSON.stringify(store.state);
  assert.equal(migrateLook(store, local), false);
  assert.equal(JSON.stringify(store.state), before);
  assert.equal(store.patches, 1);
});

test('migration with an empty or null localStorage writes nothing (not even the marker)', () => {
  for (const local of [memLocal(), null, () => null]) {
    const store = fakeStore();
    assert.equal(migrateLook(store, local), false);
    assert.equal(store.state.look, undefined);
    assert.equal(store.patches, 0);
  }
});

test('storage that throws does not throw', () => {
  const boom = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  const store = fakeStore();
  const s = createLookStorage({ store, local: boom });
  assert.equal(s.getItem(THEME), null);
  assert.equal(s.getItem('other'), null);
  assert.doesNotThrow(() => { s.setItem('other', '1'); s.removeItem('other'); });
  assert.deepEqual(migrateLook(store, () => { throw new Error('x'); }), false);
  const badStore = { section() { throw new Error('x'); }, patchSection() {} };
  assert.equal(createLookStorage({ store: badStore, local: memLocal() }).getItem(THEME), null);
});

test('the owning modules work over lookStorage-shaped storage', () => {
  const store = fakeStore({ migrated: 1 });
  const s = createLookStorage({ store, local: memLocal() });
  assert.equal(saveFontSize(17, s), 17);
  assert.equal(loadFontSize(s), 17);
  saveAppearance('light', s);
  saveTheme('linen', s);
  assert.equal(loadTheme(s), 'linen');
  assert.equal(store.state.look[SIZE], '17');
  assert.equal(store.state.look['tmuxtogo-theme-light'], 'linen');
});

test('a saved single theme in the profile (or this browser) migrates to darkTheme / lightTheme', () => {
  // classic -> darkTheme tmuxtogo; appearance stays Follow OS
  let store = fakeStore({ migrated: 1, [THEME]: 'classic' });
  let s = createLookStorage({ store, local: memLocal() });
  assert.equal(loadDarkTheme(s), 'tmuxtogo'); assert.equal(loadAppearance(s), 'system');
  saveLightTheme('linen', s);   // the first save settles the legacy value into the new keys
  assert.equal(store.state.look[THEME], null);
  assert.equal(store.state.look['tmuxtogo-theme-dark'], 'tmuxtogo');
  assert.equal(loadDarkTheme(s), 'tmuxtogo');
  // a light theme -> lightTheme, appearance not forced; before the profile is migrated, from localStorage
  store = fakeStore();
  s = createLookStorage({ store, local: memLocal({ [THEME]: 'parchment' }) });
  assert.equal(loadLightTheme(s), 'parchment'); assert.equal(loadAppearance(s), 'system');
  // migrateLook copies the old key and the new ones alike
  const local = memLocal({ [THEME]: 'linen', 'tmuxtogo-appearance': 'light' });
  store = fakeStore();
  migrateLook(store, local);
  assert.equal(store.state.look[THEME], 'linen'); assert.equal(store.state.look['tmuxtogo-appearance'], 'light');
  s = createLookStorage({ store, local });
  assert.equal(loadLightTheme(s), 'linen');
});

test('lookSnapshot reads the six values as the page sees them; lookChangedKeys names what moved', async () => {
  const { lookSnapshot, lookChangedKeys } = await import('../resources/js/look-storage.js');
  const store = fakeStore(); const local = memLocal({ [THEME]: 'light' });
  const s = createLookStorage({ store, local });
  const a = lookSnapshot(s);
  assert.equal(a[THEME], 'light', 'before migration: this browser\'s value');
  assert.equal(a[SIZE], null);
  migrateLook(store, local);
  const b = lookSnapshot(s);
  assert.deepEqual(lookChangedKeys(a, b), [], 'the migration copies the same value: nothing to apply');
  s.setItem(SIZE, '18'); s.setItem(THEME, 'soft');
  assert.deepEqual(lookChangedKeys(b, lookSnapshot(s)), [SIZE, THEME]);
  assert.deepEqual(lookChangedKeys(null, b).length, 1, 'no previous snapshot: every non-null key');
  const broken = { getItem() { throw new Error('blocked'); } };
  assert.deepEqual(Object.values(lookSnapshot(broken)), lookKeys().map(() => null));
});

test('mergeLook keeps our changed fields on top of another page\'s look', async () => {
  const { mergeLook } = await import('../resources/js/look-storage.js');
  // Two pages migrate at once: A copied its values, B had none.
  const a = { migrated: 1, [THEME]: 'light', [SIZE]: '16' };
  assert.deepEqual(mergeLook({}, { migrated: 1 }, a), a, 'B\'s empty migration keeps A\'s values');
  assert.deepEqual(mergeLook({}, a, { migrated: 1 }), a, 'A\'s migration survives B\'s write');
  // A later pick of one field wins that field only.
  assert.deepEqual(mergeLook(a, { ...a, [SIZE]: '18' }, { ...a, [THEME]: 'classic' }), { ...a, [THEME]: 'classic', [SIZE]: '18' });
  // A removal (null) is a change too.
  assert.deepEqual(mergeLook(a, { ...a, [THEME]: null }, a), { ...a, [THEME]: null });
  assert.deepEqual(mergeLook(null, null, null), {});
});

test('keepLookMigrated migrates again when a remote blob arrives without the marker', async () => {
  const { keepLookMigrated } = await import('../resources/js/look-storage.js');
  const store = fakeStore();
  const subs = [];
  store.subscribe = (fn) => { subs.push(fn); return () => {}; };
  store.loadedOnce = false;
  const local = memLocal({ [THEME]: 'light' });
  const later = [];
  keepLookMigrated(store, local, (fn) => later.push(fn));
  const emit = (fromRemote) => subs.forEach((fn) => fn(store.state, fromRemote));
  emit(true);
  assert.equal(later.length, 0, 'before the first load: onFirstLoad migrates');
  store.loadedOnce = true;
  emit(false);
  assert.equal(later.length, 0, 'a local change: nothing');
  emit(true); emit(true);
  assert.equal(later.length, 1, 'a remote blob without the marker: one migration queued');
  later.shift()();
  assert.deepEqual(store.state.look, { migrated: 1, [THEME]: 'light' });
  emit(true);
  assert.equal(later.length, 0, 'migrated: nothing more');
  // Lost again (another page's write replaced the section): migrates again.
  store.state.look = {};
  emit(true);
  later.shift()();
  assert.equal(store.state.look[THEME], 'light');
});

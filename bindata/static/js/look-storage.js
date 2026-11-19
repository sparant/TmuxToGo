// lookStorage — a `storage` (getItem / setItem / removeItem) for the look settings
// (text size, theme [appearance, dark theme, light theme], weight, letter spacing, font family, bottom bar), backed by the
// view profile's `look` section of the StateStore instead of the browser's localStorage.
// The modules that own those keys (font-size.js, term-theme.js, font-family.js,
// bottom-bar.js) take an injectable `storage` whose default is this object, so no call
// site changes.
//
// Until `look.migrated === 1` a read answers from the real localStorage (so the first paint
// after the upgrade keeps this browser's look), unless the profile already holds a value for
// that key (this page set it since, or another device did). Writes always go to the profile.
// Any key that is not one of the six goes straight to localStorage.
//
// `migrateLook` copies this browser's existing values into the profile once, on the store's
// first load: only keys present locally and absent in `look`, plus `migrated: 1`, in one
// patchSection; a browser with none of the six writes nothing. The localStorage values are
// left in place.
//
// createLookStorage / migrateLook take the store and the local storage as arguments so
// test/look-storage.test.mjs needs neither a page nor a server.
//
// Import cycle: the four modules import this file for their default `storage`, and this file
// imports their key constants. The keys are therefore read lazily (lookKeys()), never at
// module top level, so either side may be evaluated first.

import { stateStore } from './state-store.js';
import { FONT_SIZE_KEY } from './font-size.js';
import { THEME_KEY, APPEARANCE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY, FONT_WEIGHT_KEY, LETTER_SPACING_KEY } from './term-theme.js';
import { FONT_FAMILY_KEY } from './font-family.js';
import { BOTTOM_BAR_KEY } from './bottom-bar.js';

export const LOOK_SECTION = 'look';

export function lookKeys() {
  // THEME_KEY is the legacy single theme (term-theme.js MIGRATION): still a look key so a
  // browser's old value is copied and read, then replaced by the last three.
  return [FONT_SIZE_KEY, THEME_KEY, FONT_WEIGHT_KEY, LETTER_SPACING_KEY, FONT_FAMILY_KEY, BOTTOM_BAR_KEY,
    APPEARANCE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY];
}

function realLocal() {
  try { return globalThis.localStorage ?? null; } catch (e) { return null; }
}

function lookOf(store) {
  try { return store.section(LOOK_SECTION); } catch (e) { return {}; }
}

function resolve(local) {
  try { return typeof local === 'function' ? local() : local; } catch (e) { return null; }
}

export function createLookStorage({ store = stateStore, local = realLocal } = {}) {
  const isLook = (key) => lookKeys().includes(key);
  const fromLocal = (key) => { try { return resolve(local)?.getItem(key) ?? null; } catch (e) { return null; } };
  return {
    getItem(key) {
      if (!isLook(key)) return fromLocal(key);
      const look = lookOf(store);
      if (look.migrated !== 1 && look[key] === undefined) return fromLocal(key);
      const v = look[key];
      return v == null ? null : String(v);
    },
    setItem(key, value) {
      if (!isLook(key)) { try { resolve(local)?.setItem(key, value); } catch (e) { /* best-effort */ } return; }
      store.patchSection(LOOK_SECTION, { [key]: String(value) });
    },
    removeItem(key) {
      if (!isLook(key)) { try { resolve(local)?.removeItem(key); } catch (e) { /* best-effort */ } return; }
      store.patchSection(LOOK_SECTION, { [key]: null });
    },
  };
}

// Returns whether a patch was made.
export function migrateLook(store = stateStore, local = realLocal) {
  const look = lookOf(store);
  if (look.migrated === 1) return false;
  const loc = resolve(local);
  const partial = { migrated: 1 };
  for (const key of lookKeys()) {
    if (look[key] !== undefined) continue;
    let v = null;
    try { v = loc?.getItem(key) ?? null; } catch (e) { v = null; }
    if (v != null) partial[key] = String(v);
  }
  // Nothing of this browser's to copy: write nothing, not even the marker. An empty
  // migration would claim the profile ("the first device to migrate sets its look") and
  // so keep another device that loads at the same moment from copying the look it has.
  // Unmarked, this page's reads still take the profile's value wherever it has one, and
  // its own localStorage holds no look to fall back to.
  if (Object.keys(partial).length === 1) return false;
  store.patchSection(LOOK_SECTION, partial);
  return true;
}

// The six values as this page reads them now (what lookStorage answers for each key), so
// a listener can tell whether a store change altered what the page draws. Comparing the
// raw `look` section would also fire on `migrated` and on a key whose value was answered
// from localStorage before the migration copied the same value in.
export function lookSnapshot(storage = lookStorage) {
  const out = {};
  for (const key of lookKeys()) {
    let v = null;
    try { v = storage?.getItem(key) ?? null; } catch (e) { v = null; }
    out[key] = v;
  }
  return out;
}

// The keys whose value differs between two snapshots (either may be null: everything).
export function lookChangedKeys(prev, next) {
  return lookKeys().filter((k) => (prev?.[k] ?? null) !== (next?.[k] ?? null));
}

// Three-way merge for the `look` section (StateStore.registerMerge, rule 5): our changed
// fields (mine vs base) on top of the other client's section. Without it two pages of one
// profile that load together lose a value: the one with nothing of its own to copy writes
// `{ migrated: 1 }`, its whole section replaces the other's migrated look, and both settle
// on the defaults. Per field, a later pick still wins, as for any preference.
export function mergeLook(base, mine, remote) {
  const out = { ...(remote || {}) };
  const b = base || {};
  for (const [k, v] of Object.entries(mine || {})) {
    if (JSON.stringify(v) !== JSON.stringify(b[k])) out[k] = v;
  }
  return out;
}

export const lookStorage = createLookStorage();

// The migration can be lost: two pages of a profile that boot together each write a whole
// blob, and a write of another section made from a blob that had not yet seen this page's
// migration replaces it (an equal-rev collision: the server's copy wins, state-store.js rule
// 3). So whenever a remote blob arrives still without the marker, this page migrates again,
// out of the subscriber (its writes are refused under the store's _applying guard). A page
// with nothing of its own to copy writes nothing (migrateLook), so this settles as soon as
// one migration has landed.
export function keepLookMigrated(store = stateStore, local = realLocal, defer = (fn) => setTimeout(fn, 0)) {
  let queued = false;
  return store.subscribe((state, fromRemote) => {
    if (!fromRemote || !store.loadedOnce || queued) return;
    if (state?.[LOOK_SECTION]?.migrated === 1) return;
    queued = true;
    defer(() => { queued = false; migrateLook(store, local); });
  });
}

stateStore.registerMerge(LOOK_SECTION, mergeLook);
stateStore.onFirstLoad(() => migrateLook(stateStore));
keepLookMigrated(stateStore);

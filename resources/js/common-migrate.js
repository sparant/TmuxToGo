// The common blob (commonStore, tmux option @ttg_common_state): the pure rules for filling
// it. Three jobs, all node-tested (test/common-migrate.test.mjs):
//   migrateCommon   the one-time copy of the two values that used to live in the profile
//                   blob (the session order and the save directory);
//   mergeProfiles   the three-way merge of the `profiles` section (union of keys, the
//                   larger time wins), registered with commonStore.registerMerge;
//   profilesPatch   this page's own entry in `profiles.keys`, refreshed when older than a day.

export const PROFILE_SEEN_MAX_AGE = 24 * 3600 * 1000;

// → the top-level patch to apply to the common store, or null when it was migrated already.
// `profileState` is the profile blob (or null/undefined while it holds nothing). Values
// already present in the common blob are never overwritten; the profile's copies stay where
// they are and are no longer read.
export function migrateCommon({ profileState, commonState } = {}) {
  if (commonState && commonState.migrated === 1) return null;
  const patch = {};
  const order = profileState && profileState.sessionOrder;
  if (Array.isArray(order) && order.length && !(Array.isArray(commonState?.sessionOrder) && commonState.sessionOrder.length)) {
    patch.sessionOrder = order.filter((n) => typeof n === 'string');
  }
  const dir = profileState && profileState.toolbar && profileState.toolbar.saveDir;
  if (typeof dir === 'string' && dir && !(commonState?.save && commonState.save.dir)) {
    patch.save = { ...(commonState?.save || {}), dir };
  }
  patch.migrated = 1;
  return patch;
}

const keysOf = (sec) => (sec && sec.keys && typeof sec.keys === 'object' && !Array.isArray(sec.keys) ? sec.keys : {});

// Union of the keys of both sides (and the base's, which only matters as a no-op: a key is
// never removed by a page); for a key on both sides the larger time wins.
export function mergeProfiles(base, mine, remote) {
  const out = { ...keysOf(remote) };
  for (const [k, t] of Object.entries(keysOf(mine))) {
    if (!(Number(out[k]) >= Number(t))) out[k] = t;
  }
  return { ...(remote || {}), keys: out };
}

// → the `profiles` section patch ({ keys }) that records `key` as seen at `now`, or null when
// it is already there and newer than a day.
export function profilesPatch(keys, key, now, maxAge = PROFILE_SEEN_MAX_AGE) {
  if (!key) return null;
  const cur = keys && typeof keys === 'object' ? keys : {};
  const seen = Number(cur[key]);
  if (Number.isFinite(seen) && seen > 0 && now - seen < maxAge) return null;
  return { keys: { ...cur, [key]: now } };
}

// Wire the rules to the two stores: register the `profiles` merge; the migration runs once
// both stores have had their first load (in either order); this page's key is recorded on
// the common store's first load. Writes only through the stores, so a read-only server keeps
// them local (the stores' own rule). `now` is injectable for tests.
export function wireCommonState(profileStore, commonStore, key, now = Date.now) {
  commonStore.registerMerge('profiles', mergeProfiles);
  let migrated = false;
  const tryMigrate = () => {
    if (migrated || !profileStore.loadedOnce || !commonStore.loadedOnce) return;
    migrated = true;
    const patch = migrateCommon({ profileState: profileStore.state, commonState: commonStore.state });
    if (patch) commonStore.patch(patch);
  };
  profileStore.onFirstLoad(tryMigrate);
  const record = () => {
    const p = profilesPatch(commonStore.section('profiles').keys, key, now());
    if (p) commonStore.patchSection('profiles', p);
  };
  commonStore.onFirstLoad(() => {
    record();
    tryMigrate();
  });
  // Two pages that start together can write the same rev, and the store keeps whichever
  // landed last: a key can vanish with no pending edit left to merge it back. A remote blob
  // that lacks this page's key therefore puts it back (after the emit: a subscriber must not
  // write inside it).
  commonStore.subscribe((_state, fromRemote) => {
    if (!fromRemote || !commonStore.loadedOnce || !profilesPatch(commonStore.section('profiles').keys, key, now())) return;
    setTimeout(record, 0);
  });
}

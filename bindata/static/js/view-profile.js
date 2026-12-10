// View profile: which UI-state blob this page reads and writes.
//
// A view profile is the UI state of one kind of device under one name. Its key is
// `<platform>-<name>` ('iphone-default', 'desktop-work'); the server keeps it in the
// tmux option @ttg_state_<key> (pkg/tmux SetStateProfile). Platform is 'iphone' when
// the page runs inside a native host (the host bridge's message handler is present),
// else 'desktop'. See plan-artifacts/view-profiles/design.md § 1 and § 3.
//
// PURE and import-free: state-store.js imports this module, and host-bridge.js imports
// the settings registry, which imports state-store.js — so this file must not import
// host-bridge.js. hostedWindow() therefore repeats host-bridge.js findHandler(); a node
// test feeds both the same fake windows and requires the same answer.

export const VIEW_PROFILE_PARAM = 'viewProfile';
export const NAME_KEY = 'tmuxtogo-view-profile';
export const SEED_KEY = 'tmuxtogo-view-profile-seed';
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
export const KEY_RE = /^[a-z0-9]{1,16}-[a-z0-9][a-z0-9-]{0,23}$/;

// A valid profile name, or null.
export function parseName(raw) {
  return typeof raw === 'string' && NAME_RE.test(raw) ? raw : null;
}

// Turn free text into a valid name: lower-case, runs of other characters become one
// '-', trimmed of '-', cut to 24; null when nothing usable remains.
export function cleanName(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  return parseName(s);
}

// Whether `win` is a native host page: the same answer as host-bridge.js
// findHandler(win) !== null.
export function hostedWindow(win) {
  try {
    const h = win?.webkit?.messageHandlers?.tmuxToGoHost;
    return !!(h && typeof h.postMessage === 'function');
  } catch {
    return false;
  }
}

function readItem(storage, key) {
  try { return storage?.getItem(key) ?? null; } catch { return null; }
}

// Resolve this page's profile.
//   name: the URL parameter if valid (fromUrl true; never stored), else the host's
//         init.viewProfile.name if valid, else the stored pick, else 'default'.
//   seed: the stored seed key when it is a valid key other than this one, else ''.
export function pageViewProfile({ search = '', hosted = false, storage = null, init = null } = {}) {
  let name = null;
  let fromUrl = false;
  try {
    name = parseName(new URLSearchParams(search || '').get(VIEW_PROFILE_PARAM));
    fromUrl = name !== null;
  } catch { name = null; }
  if (name === null) name = parseName(init?.viewProfile?.name);
  if (name === null) name = parseName(readItem(storage, NAME_KEY));
  if (name === null) name = 'default';
  const platform = hosted ? 'iphone' : 'desktop';
  const key = `${platform}-${name}`;
  const storedSeed = readItem(storage, SEED_KEY);
  const seed = typeof storedSeed === 'string' && KEY_RE.test(storedSeed) && storedSeed !== key ? storedSeed : '';
  return { platform, name, key, seed, fromUrl };
}

// The tmux option holding a profile's blob.
export function stateOptionFor(key) {
  return '@ttg_state_' + key;
}

function safeLocalStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export const viewProfile = pageViewProfile({
  search: globalThis.location?.search,
  hosted: hostedWindow(globalThis),
  storage: safeLocalStorage(),
  init: globalThis.__tmuxToGoHostInit,
});

// Move this browser onto profile `name`: remember the name and the key it was picked
// from (the new profile starts as a copy of it), save what the old profile holds, then
// reload. `storage`, `flush` and `reload` are injected so node can test it; `current`
// is the key on screen. Returns true.
export function switchProfile(name, {
  storage = safeLocalStorage(),
  flush = () => {},
  reload = () => globalThis.location?.reload?.(),
  current = viewProfile.key,
} = {}) {
  try { storage?.setItem(NAME_KEY, name); } catch { /* storage refused: the reload keeps the old name */ }
  try { storage?.setItem(SEED_KEY, current); } catch { /* the seed is only a hint */ }
  try { flush(); } catch { /* a failed flush must not stop the switch */ }
  reload();
  return true;
}

// Does a `storage` event mean another page of this browser picked a different profile?
// (The event fires only in the OTHER pages, so the page that picked never sees its own.)
export function pickedElsewhere(e, profile = viewProfile) {
  if (!e || e.key !== NAME_KEY || profile.fromUrl) return false;
  const name = parseName(e.newValue);
  return name !== null && name !== profile.name;
}

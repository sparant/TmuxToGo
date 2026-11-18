// The view profile picker (settings group `profile`): which named profile this browser
// shows, and a field that creates a new one. A pick is stored in this browser's local
// storage and the page reloads onto it (view-profile.js switchProfile); a new name starts
// as a copy of the profile on screen (the seed). Design:
// plan-artifacts/view-profiles/design.md § 1, § 3, § 6.
import { viewProfile as pageProfile, cleanName, switchProfile as doSwitch, KEY_RE } from '../view-profile.js';

const current = (deps) => deps?.viewProfile || pageProfile;
const REASON_URL = 'Set in the page address';

// Names of the profiles this device's platform has seen, `default` first, the current one always listed.
export function profileNames(deps) {
  const cur = current(deps);
  const keys = deps?.commonStore?.section?.('profiles')?.keys;
  const names = new Set(['default', cur.name]);
  const prefix = `${cur.platform}-`;
  for (const k of Object.keys(keys && typeof keys === 'object' ? keys : {})) {
    if (KEY_RE.test(k) && k.startsWith(prefix)) names.add(k.slice(prefix.length));
  }
  return [...names].sort((a, b) => (a === 'default' ? -1 : b === 'default' ? 1 : a < b ? -1 : a > b ? 1 : 0));
}

const go = (deps, name) => {
  if (typeof deps?.switchProfile === 'function') return deps.switchProfile(name) === true;
  return doSwitch(name, {
    current: current(deps).key,
    flush: () => { deps?.stateStore?.flushNow?.(); deps?.commonStore?.flushNow?.(); },
  });
};
const applies = (deps) => (current(deps).fromUrl ? { applies: false, reason: REASON_URL } : { applies: true });

export const profileGroup = Object.freeze({
  id: 'profile',
  label: 'View profile',
  entries: () => [
    {
      id: 'profile.name',
      label: 'View profile',
      help: 'Each profile keeps its own layout, pins and look. A new one copies the one on screen.',
      kind: 'choice',
      scope: 'device',
      options: (deps) => profileNames(deps).map((n) => ({ value: n, label: n })),
      read: (deps) => current(deps).name,
      write: (deps, v) => (v === current(deps).name ? true : go(deps, v)),
      applies,
    },
    {
      id: 'profile.create',
      label: 'New profile',
      kind: 'text',
      scope: 'device',
      maxLength: 24,
      placeholder: 'new name',
      read: () => '',
      write: (deps, v) => {
        const name = cleanName(v);
        return name === null ? false : go(deps, name);
      },
      applies,
    },
  ],
});

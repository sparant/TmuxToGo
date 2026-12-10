// The bottom bar (components/mobile-controls.js) — window tabs, a ^B prefix key,
// split/new buttons — is an ALTERNATIVE VIEW of the windows sidebar, chosen with
// the side | bottom toggle at the foot of the sidebar and the "Side" button on the
// bar itself. It used to switch on by itself below 1024px wide, which put it on
// top of a merely narrow desktop window; now it shows only when picked.
//
// Belongs to the VIEW PROFILE (the `look` section, through look-storage.js), like the
// text size (font-size.js): the profile is per platform, so a phone's profile keeps the
// bar and a desktop's does not. Two screens of one platform that want different views
// use two profile names.
//
// Both components listen for BOTTOM_BAR_EVENT on window; whoever flips the view
// dispatches it (setBottomBar) and each side reacts — the bar shows or hides, the
// sidebar closes or opens.
//
// Dependency-free on purpose, so it is unit-tested under node
// (test/bottom-bar.test.mjs).

import { lookStorage } from './look-storage.js';

export const BOTTOM_BAR_KEY = 'tmuxtogo-bottom-bar';
export const BOTTOM_BAR_EVENT = 'tmuxtogo-bottom-bar';

// Whether this browser picked the bottom bar. `storage` is injectable for tests.
export function loadBottomBar(storage = lookStorage) {
  try {
    return storage?.getItem(BOTTOM_BAR_KEY) === '1';
  } catch (e) {
    return false;
  }
}

export function saveBottomBar(on, storage = lookStorage) {
  try {
    if (on) storage?.setItem(BOTTOM_BAR_KEY, '1');
    else storage?.removeItem(BOTTOM_BAR_KEY);
  } catch (e) { /* best-effort */ }
}

// Persist the choice and tell both views (and the settings registry, which listens
// for the same event: settings/sidebar.js `sidebar.bottomBar`).
export function setBottomBar(on, target = globalThis.window, storage = lookStorage) {
  saveBottomBar(!!on, storage);
  target?.dispatchEvent(new CustomEvent(BOTTOM_BAR_EVENT, { detail: { on: !!on } }));
}

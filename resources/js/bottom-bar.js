// The bottom bar (components/mobile-controls.js) — window tabs, a ^B prefix key,
// split/new buttons — is an ALTERNATIVE VIEW of the windows sidebar, chosen with
// the side | bottom toggle at the foot of the sidebar and the "Side" button on the
// bar itself. It used to switch on by itself below 1024px wide, which put it on
// top of a merely narrow desktop window; now it shows only when picked.
//
// A per-BROWSER preference, like the text size (font-size.js) and for the same
// reason: it describes the screen in front of you. A phone wants the bar, the
// laptop on the same tmux server does not. So: plain localStorage, this browser
// only.
//
// Both components listen for BOTTOM_BAR_EVENT on window; whoever flips the view
// dispatches it (setBottomBar) and each side reacts — the bar shows or hides, the
// sidebar closes or opens.
//
// Dependency-free on purpose, so it is unit-tested under node
// (test/bottom-bar.test.mjs).

export const BOTTOM_BAR_KEY = 'webtmux-bottom-bar';
export const BOTTOM_BAR_EVENT = 'webtmux-bottom-bar';

// Whether this browser picked the bottom bar. `storage` is injectable for tests.
export function loadBottomBar(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(BOTTOM_BAR_KEY) === '1';
  } catch (e) {
    return false;
  }
}

export function saveBottomBar(on, storage = globalThis.localStorage) {
  try {
    if (on) storage?.setItem(BOTTOM_BAR_KEY, '1');
    else storage?.removeItem(BOTTOM_BAR_KEY);
  } catch (e) { /* best-effort */ }
}

// Persist the choice and tell both views (and the settings registry, which listens
// for the same event: settings/sidebar.js `sidebar.bottomBar`).
export function setBottomBar(on, target = globalThis.window, storage = globalThis.localStorage) {
  saveBottomBar(!!on, storage);
  target?.dispatchEvent(new CustomEvent(BOTTOM_BAR_EVENT, { detail: { on: !!on } }));
}

// What a phone-width (or touch-only) screen changes about the page's first look.
//
// NARROW is a matter of room, so it is decided by the viewport's width: below
// twice the sidebar's 330px (components/sidebar.js) an open sidebar covers more
// than half the terminal — on a 390–430px phone, nearly all of it. The page has
// no CSS width breakpoint of its own to reuse (the bottom bar's old 1024px one was
// removed for catching narrow desktop windows — see bottom-bar.js), so the line
// is the sidebar's own width, and a portrait iPad (744px and up) stays above it.
//
// TOUCH-ONLY is a matter of input, so it is decided by pointer media queries: no
// pointer that can hover precisely at all — not merely a coarse primary one, so an
// iPad with a trackpad, or a touch-screen laptop, keeps the desktop behaviour.
//
// Dependency-free on purpose (width and matchMedia are injectable), so it is
// unit-tested under node — see test/phone-width.test.mjs.

export const SIDEBAR_WIDTH = 330;                 // keep in step with sidebar.js :host
export const NARROW_BELOW = 2 * SIDEBAR_WIDTH;    // 660px

export function isNarrow(width = globalThis.innerWidth) {
  return typeof width === 'number' && width > 0 && width < NARROW_BELOW;
}

// The sidebar's state on load. A collapse the user chose in this tab (ClientStore
// keeps it across a reload — only a real change is stored, never the default)
// wins; with none, it opens on a wide screen and stays closed on a narrow one.
export function initialSidebarCollapsed(stored, width = globalThis.innerWidth) {
  return typeof stored === 'boolean' ? stored : isNarrow(width);
}

// A native host's first profile arrives after the sidebar has drawn from its width alone.
// A host opens on the terminal: with nothing of yours stored and the sidebar standing open
// outside the panel region (where it is the panel), it closes. Not a choice, so not stored.
export function hostFirstCollapse({ stored, collapsed, region = false, peeking = false } = {}) {
  return typeof stored !== 'boolean' && collapsed === false && !region && !peeking;
}

export function isTouchOnly(matchMedia = globalThis.matchMedia) {
  try {
    if (typeof matchMedia !== 'function') return false;
    return !matchMedia('(any-pointer: fine)').matches && matchMedia('(any-pointer: coarse)').matches;
  } catch (e) { return false; }
}

// The help overlay speaks touch (tap to dismiss, no key or pointer instructions)
// on a touch-only device or a phone-width screen.
export function helpSpeaksTouch({ width = globalThis.innerWidth, matchMedia = globalThis.matchMedia } = {}) {
  return isNarrow(width) || isTouchOnly(matchMedia);
}

// Whether a tab's first connection shows the help unasked. Not at phone width:
// its notes have no room there, it would cover the terminal you came to use, and
// what it teaches is a keyboard chord and a pointer to hover with. Not in the app
// either (hosted: index.html's data-ttg-hosted), whatever its width: the iPad is
// wide and showed it on connect, which no phone does (user, 2026-12-11). ⌃⌥?
// still brings it up for anyone with a keyboard.
export function helpShowsFirstRun(width = globalThis.innerWidth,
  hosted = !!globalThis.document?.documentElement?.hasAttribute?.('data-ttg-hosted')) {
  return !hosted && !isNarrow(width);
}

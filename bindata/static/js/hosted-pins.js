// The docked pinned bar's float|mount placement, and a native host's `pins` profile
// field (host-bridge.js, feature pinsMode). The same vocabulary and the same kind of
// setting as the windows sidebar's (hosted-sidebar.js).
//
// 'mount' (today's behaviour, the default): the bar takes a strip of the window and the
// terminals shrink to make room, so every tmux window resizes when the bar is shown or
// hidden. 'float': the bar is drawn OVER the terminals, which keep their size, so the
// pins can be toggled up and down without disturbing the tmux windows (the iPhone app,
// 2026-11-18).
//
// A host's `pins: 'floating'` forces float whatever the saved setting says (the saved
// value is left alone: the forcing is a reading, not a write). 'saved' (the default)
// leaves the saved setting in charge. Only the docked bar has a placement; corner boxes
// already float, and the panel region and the full-screen grid have their own rules.
//
// Dependency-free, so it is unit-tested under node (test/hosted-pins.test.mjs).

export const PINS_MODES = Object.freeze(['saved', 'floating', 'viewDocked', 'viewFloating']);

// Float is forced by the profile.
export const pinsForced = (profile) => profile?.pins === 'floating';

// The app's view decides docked or floating (`view.pinnedBar.docked`, view-apply.js profileFor):
// 'viewDocked' mounts the bar, 'viewFloating' floats it, whatever the saved value says, and the
// Float/Mount control stays: a press asks the app (`{intent: 'dockPinnedBar', docked}`,
// view-gate.js) and the next view carries the answer.
export const pinsByView = (profile) => profile?.pins === 'viewDocked' || profile?.pins === 'viewFloating';

// The docked bar floats now: forced, or as the view says, else the saved value.
export const pinsFloat = (saved, profile) => {
  if (pinsForced(profile) || profile?.pins === 'viewFloating') return true;
  if (profile?.pins === 'viewDocked') return false;
  return pinsOverlay(saved, false);
};

// The saved value is the shared 'pip' section's `barOverlay`: float only when it is true
// (mount by default, unlike the sidebar, so a desktop keeps its layout).
export const pinsOverlay = (saved, forced) => forced === true || saved?.barOverlay === true;

export const PINS_FORCED_REASON = 'Always floats on this screen';

// Float implies auto-hide (worklist item 228): a pick from the floating docked bar closes it.
// Not in the panel region or any placement but 'normal'; not when the host forces float with
// its own rules (`pins: 'floating'`) — the app's view saying float (`viewFloating`) does count.
export const pinsAutoHides = (placement, floating, profile) =>
  placement === 'normal' && floating === true && !pinsForced(profile);

// The docked pinned bar's frame as a host reads it (feature pinnedBarFrame, state.pinnedBarFrame;
// the iPhone app, 2026-12-18): `{ x, y, width, height }` in CSS px, viewport coordinates (the
// web view's own), or null when the docked bar is not on screen as a mounted strip: hidden, empty,
// floating over the terminals, a corner box, the full-screen grid, the panel region. The app draws
// a service over the terminal's area and leaves this strip showing beside it. Rounded outward to
// whole px, so the box always contains the bar and a sub-pixel change sends nothing.
export const pinnedBarFrame = (docked, floating, rect) => {
  if (docked !== true || floating === true || !rect) return null;
  const { left, top, right, bottom } = rect;
  if (![left, top, right, bottom].every(Number.isFinite) || !(right > left) || !(bottom > top)) return null;
  const x = Math.floor(left), y = Math.floor(top);
  return { x, y, width: Math.ceil(right) - x, height: Math.ceil(bottom) - y };
};

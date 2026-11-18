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

export const PINS_MODES = Object.freeze(['saved', 'floating']);

// Float is forced by the profile.
export const pinsForced = (profile) => profile?.pins === 'floating';

// The saved value is the shared 'pip' section's `barOverlay`: float only when it is true
// (mount by default, unlike the sidebar, so a desktop keeps its layout).
export const pinsOverlay = (saved, forced) => forced === true || saved?.barOverlay === true;

export const PINS_FORCED_REASON = 'Always floats on this screen';

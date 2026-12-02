// A SHORT BOX: the one rule for "room is short" that a surface reads from its own box.
//
// Item 249 (Exposé's head row) and item 260 (the compact page dots) share it. The user
// (2026-12-01, the phone propped in split view, Exposé / Last used / Pinned in the panel
// half): the room there is short vertically, so what a surface draws above or below its
// tiles must give the tiles that height back.
//
// A box is short when it is less than SHORT_BELOW_HEIGHT CSS px high and at least
// SHORT_MIN_WIDTH wide (a box narrower than that is a sliver, where its own rules apply).
// Decided by the box, which follows the pose and the width, never by the device. A box
// not measured yet (no positive width or height) is not short.
//
// Import-free, so it runs under node (test/short-box.test.mjs) and every module can use it.
export const SHORT_BELOW_HEIGHT = 600;
export const SHORT_MIN_WIDTH = 320;

/** True when a box ({ width, height }, CSS px) is short. */
export function shortBox({ width = 0, height = 0 } = {}) {
  const w = Number.isFinite(width) && width > 0 ? width : null;
  const h = Number.isFinite(height) && height > 0 ? height : null;
  if (w === null || h === null) return false;
  return h < SHORT_BELOW_HEIGHT && w >= SHORT_MIN_WIDTH;
}

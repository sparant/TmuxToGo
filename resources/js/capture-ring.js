// The captures' ring (worklist item 231): at most N unpinned captures are kept, like
// the clipboard ring; pinned captures never drop out and do not count. The SERVER owns
// it (pkg/tmux/capring.go): it prunes as a capture is stored, and keeps the limit and
// the pins in tmux options, which ride the layout push in `layout.ring` (capSize,
// capPins). The page only shows a pin per capture row, offers the limit as a setting,
// and records the one use the server ranks by that the page would not otherwise:
// making a capture is a use of its window (windowNeedsBump).
//
// Dependency-free, unit-tested under node (test/capture-ring.test.mjs).

export const CAP_RING_DEFAULT = 10;
export const CAP_RING_MIN = 1;
export const CAP_RING_MAX = 50;

// The ring's state from a layout's `ring`: { size, pins: Set of buffer names }, or
// null when the server did not send one (an older server: no ring, no pins).
export function capRingOf(ring) {
  if (!ring || typeof ring !== 'object' || !Number.isFinite(ring.capSize)) return null;
  const size = Math.min(CAP_RING_MAX, Math.max(CAP_RING_MIN, Math.trunc(ring.capSize)));
  const pins = new Set(Array.isArray(ring.capPins) ? ring.capPins.filter((n) => typeof n === 'string') : []);
  return { size, pins };
}

// Did the ring's state change (so the Captures panel relists)?
export function capRingChanged(a, b) {
  if (!a || !b) return a !== b;
  if (a.size !== b.size || a.pins.size !== b.pins.size) return true;
  for (const n of a.pins) if (!b.pins.has(n)) return true;
  return false;
}

// The buffer action that pins (or unpins) capture buffer `name`.
export function pinAction(name, pin) {
  return { op: pin ? 'capPin' : 'capUnpin', name, token: 0 };
}

// The buffer action that sets the limit (clamped).
export function sizeAction(n) {
  return { op: 'capSize', size: clampCapSize(n), token: 0 };
}

export function clampCapSize(n) {
  const v = Math.trunc(Number(n));
  if (!Number.isFinite(v)) return CAP_RING_DEFAULT;
  return Math.min(CAP_RING_MAX, Math.max(CAP_RING_MIN, v));
}

// Making a capture of `windowId` moves its window to the top of the last-used order the
// server ranks captures by. `accessed`: the recency map (id -> seq, captureCache.accessed),
// where only WINDOW ids ("@N") rank captures. True when another window is above it, so the
// page records the use; false when it already leads the windows (the usual case: a capture
// of the window being viewed), so nothing is written and the Last used history (item 188,
// visit-rule.js) is untouched.
export function windowNeedsBump(accessed, windowId) {
  if (!/^@\d+$/.test(String(windowId || ''))) return false;
  const mine = accessed?.get?.(windowId) ?? 0;
  for (const [id, seq] of accessed || []) {
    if (id !== windowId && /^@\d+$/.test(id) && seq > mine) return true;
  }
  return mine === 0;
}

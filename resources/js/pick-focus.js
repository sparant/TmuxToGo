// Where the keys go after a pick (worklist item 296). The one rule, used by SplitManager.focusAfterPick:
//   a pointer pick (click or tap on a sidebar row, recents tab, Exposé tile, switcher box, service
//   instance row) and Enter after keyboard browsing both move the keys to what is shown: the
//   terminal of the view, or a service instance's frame;
//   keyboard browsing itself (arrows, type-ahead) keeps the keys where they are, in the sidebar;
//   hosted under the phone app the page never moves focus (the app owns the keyboard).
// Controls inside a row (rename field, pin, ×, drag handle) do not pick, so they keep their own focus.
// Dependency-free so it is unit-tested under node (test/pick-focus.test.mjs).

export const PICK_SOURCE = Object.freeze({ POINTER: 'pointer', ENTER: 'enter', BROWSE: 'browse' });

// 'move' | 'stay'
export function pickFocus({ source = PICK_SOURCE.POINTER, hosted = false } = {}) {
  if (hosted) return 'stay';
  return source === PICK_SOURCE.BROWSE ? 'stay' : 'move';
}

// What the keys go to for an item of `kind`: 'frame' for a service instance, else 'terminal'.
export function pickTarget(kind) {
  return kind === 'svcinst' || kind === 'service' ? 'frame' : 'terminal';
}

// THE view-ring rule (worklist item 293). Every ring decision on a view goes through here:
//   solid  = the keys go here (document focus is inside the view; a lone view too);
//   dashed = the focused control (sidebar row, recents tab, switcher) is previewing this view;
//   none otherwise (split only: the focused view keeps a dimmed solid ring while the keys are
//   elsewhere, so the next keys' destination stays visible). One styling, shared with views:
//   index.html `.region.focused` / `.region.pointed`, selected by the classes below.
// Checked by test/focus-ring.test.mjs (the rule), test/focus-ring-guard.test.mjs (nothing else
// sets the ring classes) and screenshots/harness/verify-terminal-focus-ring.js (REQUIRED-DRIVERS).
// Dependency-free so it is unit-tested under node.

// The index of the view whose region holds `el`, or -1. `contains(region, el)` is injected so
// the rule needs no DOM.
export function viewHolding(el, regions, contains = (r, e) => r.contains(e)) {
  if (!el) return -1;
  return regions.findIndex((r) => r && contains(r, el));
}

// views: [{ keys: bool (focus inside), previewing: bool, focused: bool }] in any order.
// controlFocus: focus is on some element that is not a view (not the body, not nothing).
// Returns one of 'solid' | 'dashed' | 'dim' | 'none' per view.
export function ringStates({ views, controlFocus = false, split = false }) {
  return views.map((v) => {
    if (v.keys) return 'solid';
    if (controlFocus && v.previewing) return 'dashed';
    if (split && v.focused && !views.some((o) => o.keys)) return 'dim';
    return 'none';
  });
}

// Is `el` a control that holds focus outside every view?
export function isControlFocus(el, body) {
  return !!el && el !== body && el.tagName !== 'HTML';
}

// The classes the ring look is selected by (index.html). Set only by applyRing.
export const RING_CLASSES = Object.freeze({ solid: 'has-keys', dim: 'keys-dim', dashed: 'keys-dashed' });

// Put a ringStates() result on a classList: exactly the class for `state`, none of the others.
export function applyRing(classList, state) {
  for (const [k, c] of Object.entries(RING_CLASSES)) classList.toggle(c, k === state);
}

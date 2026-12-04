// Which view wears which ring, as a function of where the document's keyboard focus is
// (worklist item 293). One rule, the one views already use:
//   solid  — the keys go here: document focus is inside this view (also a lone view).
//   dashed — focus is in a control (sidebar row, recents tab, switcher) that is previewing
//            this view's window: "that is what I am pointing at", the keys are not here.
//   dim    — split only: focus is elsewhere and this is the focused view, so the person can
//            still see which view their next keys would go to. A dimmed solid ring.
//   none   — everything else.
// Dependency-free so it is unit-tested under node (test/terminal-focus.test.mjs).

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

// THE view-ring rule (worklist item 293). Every ring decision on a view goes through here:
//   solid  = the keys go here: a terminal (document focus inside the view; a lone view too) or a
//            keyboard panel (the Windows sidebar, the Last used panel; item 296) -- always in exactly one
//            place, and never on a text field (it keeps its caret);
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

// ---- keyboard panels (item 296) ------------------------------------------------------------
// A panel that takes arrow-key browsing wears the same solid ring while the focus is inside it,
// except while the focus is a text field (a caret already says where the keys go).
export function isTextField(el) {
  if (!el) return false;
  const t = el.tagName;
  if (t === 'TEXTAREA') return true;
  if (t === 'INPUT') return !/^(button|checkbox|radio|submit|reset|range|color|file|image)$/i.test(el.type || 'text');
  return el.isContentEditable === true;
}

// The index of the panel holding `el` (-1: none), or -1 for a text field. `contains` injected as above.
export function panelHolding(el, panels, contains = (p, e) => p.contains(e)) {
  if (!el || isTextField(el)) return -1;
  return panels.findIndex((p) => p && contains(p, el));
}

// 'solid' | 'none' for each panel.
export function panelRings({ panels, holding }) {
  return panels.map((_, i) => (i === holding ? 'solid' : 'none'));
}

// ---- under a host that delivers the keys (item 295) ---------------------------------------------
// The phone app delivers keys itself (hostInput), so the page's DOM focus is not where the keys go
// and this file's focus rule has nothing to read. The app decides (its scene: who holds input, a
// panel beside the terminal, a hardware keyboard) and says it in the view as `keys`: 'terminal'
// (the focused view), a panel's name ('sidebar', 'lastUsed') or 'none'. Drawn here, the same solid
// ring, so the look stays one rule. A view without `keys` (an older app) draws no ring, as before.
export const HOST_KEYS = Object.freeze(['terminal', 'sidebar', 'lastUsed', 'none']);
export const normalizeHostKeys = (v) => (HOST_KEYS.includes(v) ? v : null);

// views: [{ focused: bool }]; panels: ['sidebar', 'lastUsed'] names present. 'solid' | 'none' each.
export function hostRings({ keys, views, panels }) {
  const k = normalizeHostKeys(keys);
  return {
    views: views.map((v) => (k === 'terminal' && v.focused ? 'solid' : 'none')),
    panels: panels.map((n) => (k === n ? 'solid' : 'none')),
  };
}

// Which key panel holds the focus, by name (null: none, or a text field, which keeps its caret):
// what the page tells the app (state `keyPanel`) so the app can decide the ring.
export function keyPanelName({ el, panels, contains }) {
  const i = panelHolding(el, panels.map((p) => p.panel), contains);
  return i < 0 ? null : panels[i].name;
}

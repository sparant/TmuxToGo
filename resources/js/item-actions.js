// What a finger gets instead of a hover: an item's actions, in words, behind one
// visible "⋯" button (item-menu.js draws the menu; this is the part with no DOM).
//
// THE PATTERN (touch only — a mouse keeps its hover controls exactly as they were).
// A control that a mouse finds by hovering an item — the × on a recents tab, a copy
// buffer, a mark or capture; the pin and × on a windows-list row; the float / back to
// the bar / unpin cluster on a Pinned tile — cannot be found by a finger: there is no
// hover, a tap opens no hint, and WebKit's sticky `:hover` after a tap would reveal a
// × only where the finger has just selected something, one stray tap from removing
// it. So on a touch screen every such item shows one small "⋯" with a full-size
// target, and a tap on it opens a menu listing what the hover controls did, named in
// the words their hints already use. The rest of the item keeps its tap (select), so
// a destructive action is always a deliberate second tap in a menu, never a target
// sitting next to the one you meant. The recents tabs are too small to carry a "⋯"
// each, so the strip carries one, and its menu lists the tabs.
//
// In the iPhone app the menu is the page's own, not a native one: the actions are not
// offered over the host bridge. Doing that would take a bridge message carrying the
// item's actions (key + label + danger) for the app to show, and a command back naming
// the key chosen; the lists built here are already in that shape.
//
// Pure and import-free so node can test it (test/item-actions.test.mjs).

// Where the "⋯" buttons show (and the hover-only controls stand down): no hover, or a
// coarse primary pointer. Written out in every component's CSS (css`` takes no values;
// item-menu.js ITEM_MENU_CSS shows the "⋯" by it) — this is the one to match.
export const TOUCH_MEDIA = '(hover: none), (pointer: coarse)';

// The smallest touch target, in CSS px (Apple's 44 pt).
export const TOUCH_TARGET = 44;

/**
 * Put a menu's actions in order: falsy entries dropped, the ordinary ones first in the
 * order given, the destructive ones (`danger`) last, with a separator (`sep: true`) on
 * the first destructive entry when anything precedes it. Entries are copied, never
 * changed. Each action: { label, run, danger?, checked?, disabled?, key? }.
 */
export function orderActions(list) {
  const items = (list || []).filter((a) => a && a.label);
  const plain = items.filter((a) => !a.danger).map((a) => ({ ...a, sep: false }));
  const danger = items.filter((a) => a.danger).map((a) => ({ ...a, sep: false }));
  if (plain.length && danger.length) danger[0].sep = true;
  return [...plain, ...danger];
}

// The pinned bar's edges, in the order its menu and the settings list them.
export const BAR_EDGE_ORDER = Object.freeze(['top', 'bottom', 'left', 'right']);

/**
 * The pinned bar's own actions — the touch form of its dock and hide buttons and the
 * grip's double-click reset (components/pip-overlay.js _barChrome): "Move to top /
 * bottom / left / right" (the current edge checked), "Reset bar size" while the bar's
 * thickness is not the default, "Hide pinned windows" (they stay pinned; not a
 * destructive action). `act`: { move(edge), resetSize(), hide() }.
 */
export function barActions({ edge = 'bottom', sizeChanged = false, float = false, floatForced = false } = {}, act) {
  const out = BAR_EDGE_ORDER.map((e) => ({
    key: `edge-${e}`, label: `Move to ${e}`, checked: e === edge, disabled: e === edge, run: () => act.move(e),
  }));
  if (!floatForced && act.place) {
    out.push({ key: 'place', label: float ? 'Mount beside the terminal' : 'Float over the terminal',
      run: () => act.place(float ? 'mount' : 'float') });
  }
  if (sizeChanged) out.push({ key: 'size-reset', label: 'Reset bar size', run: () => act.resetSize() });
  out.push({ key: 'hide', label: 'Hide pinned windows', run: () => act.hide() });
  return orderActions(out);
}

/**
 * A Pinned tile's actions, from the same placement model its hover cluster is drawn
 * from (preview-slots.js tileControls): float in each free corner (the tile's own
 * corner shown checked), back to the bar, unpin. `words` carries the labels the hover
 * buttons already use, so the menu says exactly what their hints say:
 *   { corner(c, active) → label, toBar → label, close → label }
 * `act` builds each run(): { corner(c), toBar(), close() }.
 */
export function tileActions(model, words, act) {
  const out = [];
  for (const { corner, active } of model?.corners || []) {
    out.push({ key: `corner-${corner}`, label: words.corner(corner, active), checked: !!active,
      disabled: !!active, run: () => act.corner(corner) });
  }
  if (model?.toBar) out.push({ key: 'tobar', label: words.toBar, run: () => act.toBar() });
  out.push({ key: 'close', label: words.close, danger: true, run: () => act.close() });
  return orderActions(out);
}

// The item menu's header ×: it dismisses, unless the item gives `closes` { label, run } — then
// it closes the item itself (the phone's two terminals, worklist item 157: the × of a view's
// menu closes that view; a tap outside still only dismisses). { label, run } where run is null
// for a plain dismiss.
export function headerX(closes) {
  if (closes && typeof closes.run === 'function') return { label: typeof closes.label === 'string' && closes.label ? closes.label : 'Close', run: closes.run };
  return { label: 'Close', run: null };
}

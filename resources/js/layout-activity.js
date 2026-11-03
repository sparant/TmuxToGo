// Activity clocks that arrive without a layout (TmuxActivityUpdate, see
// webtty/layout_delta.go). #{window_activity} moves every second for any window
// that prints, so the server sends just the clocks that moved and keeps the full
// layout for changes to anything else.
//
// The clocks live in three places in a layout — allActivity, and the activity
// field of each windows[] and allWindows[] entry — and a reader may use any of
// them, so all three take the new value. The result is a NEW layout object (and
// new containers for what changed): consumers see a changed layout the same way
// they did when a full one arrived, never the old object edited under them.
export function applyActivity(layout, changed) {
  if (!layout || !changed) return layout;
  const ids = Object.keys(changed);
  if (ids.length === 0) return layout;
  const patch = (list) => (list
    ? list.map(w => (Object.hasOwn(changed, w.id) ? { ...w, activity: changed[w.id] } : w))
    : list);
  return {
    ...layout,
    allActivity: { ...(layout.allActivity || {}), ...changed },
    windows: patch(layout.windows),
    allWindows: patch(layout.allWindows),
  };
}

// The Captures panel's rules (worklist item 183), kept the same as the Windows sidebar's.
//
// "Clear all captures": the panel asks first
// (sidebar-copy.js clearCaptures), then every capture is deleted the way its own × deletes
// it (SplitManager.deleteCapture), so its marks and tmux buffer go and an open capture view
// closes by the same path. Dependency-free, unit-tested under node (test/captures-panel.test.mjs).
//
// A pick, as in the Windows sidebar (sidebar.js selectWindow / dismissAccept): a tap or click
// on a row closes the panel only full screen (a phone's portrait panel: the list is a picker,
// so you see what you picked); Enter closes it unless it is pinned or in the panel region.
// Either close is the person's, so while the app hosts the view it is the app's (the
// sidebar's dismissPanel or toggleCollapsed, which the view gate turns into `closePanel`).

export const CLEAR_CAPTURES_LABEL = 'Clear all captures';

// The confirmation's question for n captures (n >= 1).
export function clearCapturesMessage(n) {
  return `Delete ${n === 1 ? 'the capture' : `all ${n} captures`}?\nTheir marks go with them, and open capture views close.`;
}

// Delete every capture of `mgr` ({captures: [{id}], deleteCapture(key)}). Each delete
// replaces mgr.captures, so walk a copy taken first. Returns how many were deleted.
export function clearAllCaptures(mgr) {
  const all = [...(mgr?.captures || [])];
  for (const r of all) mgr.deleteCapture(`cap:${r.id}`);
  return all.length;
}

// Does picking a row close the panel? `keys`: Enter, else a tap or click.
export function pickCloses({ keys = false, full = false, pinned = false, region = false } = {}) {
  return keys ? !pinned && !region : !!full;
}

// Close the panel as the person's close (`sb`: the sidebar). The sidebar's dismissPanel when it
// has one (gated: the app's `closePanel` intent while hosted); else its toggle, which the view
// gate turns into the same intent; a peek just ends. Never a write of `collapsed` here.
export function dismissPanel(sb) {
  if (!sb || sb.collapsed) return false;
  if (typeof sb.dismissPanel === 'function') { sb.dismissPanel(); return true; }
  if (sb._peeking) { sb._endPeek?.(); return true; }
  sb.toggleCollapsed?.();
  return true;
}

// One current item in the sidebar, the focused view's: a window row is the current one only
// while no capture is the focused view (then the capture's row is; item 183, desktop: the
// window of the pane under the capture lit instead, which read as the wrong window selected).
export function windowRowCurrent({ winId = '', activeWindow = '', focusedCapture = '' } = {}) {
  return !focusedCapture && !!winId && winId === activeWindow;
}

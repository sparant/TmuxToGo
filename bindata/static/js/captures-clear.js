// "Clear all captures" in the Captures panel (worklist item 183). The panel asks first
// (sidebar-copy.js clearCaptures), then every capture is deleted the way its own × deletes
// it (SplitManager.deleteCapture), so its marks and tmux buffer go and an open capture view
// closes by the same path. Dependency-free, unit-tested under node (test/captures-clear.test.mjs).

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

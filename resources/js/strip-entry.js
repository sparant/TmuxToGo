// Which capture a swipe-strip page shows (swipe-strip.js). The strip is a preview the live
// terminal replaces on settle, so it takes the window's latest capture at any age (unlike
// CaptureCache.fresh(), the guard for painting the live terminal). Only a window with no
// capture at all gets the name label.

// The entry to draw for a window: its latest capture with a screen, or null.
export function chooseEntry(cache, id) {
  const c = cache?.get?.(id);
  return c && c.data ? c : null;
}

// A page's drawn state is { key } (null while it shows the label or nothing). It needs a
// (re)draw when there is an entry and what is drawn is not that very capture.
export function entryKey(entry) {
  return entry ? `${entry.hash || ''}@${entry.gen ?? ''}@${entry.capturedAt ?? ''}` : null;
}
export function needsDraw(drawnKey, entry) {
  return !!entry && entryKey(entry) !== drawnKey;
}

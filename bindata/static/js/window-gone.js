// THE "has this window closed?" test, shared by every surface that names windows —
// the recents strip and the preview (bar tiles and corner PiP boxes) — so no two of
// them can disagree about whether a window still exists.
//
// Pure: facts in, predicate out. No DOM, no tmux — see test/window-gone.test.mjs.
//
// views: one entry per terminal view that has a layout —
//   { session,       its LOGICAL session name (items store logical names; a split's
//                    own web-* shadow session never matches)
//     windows,       ids of that session's live windows (layout.windows)
//     allWindows,    ids in the server-wide window directory (layout.allWindows), or
//                    empty when the server sent none
//     connected }    whether the view's socket is live (a dead view's directory is stale)
//
// Returns gone(id, session) → bool, or null when nothing can be judged yet (no view
// lists any window), in which case callers drop nothing.
//
// A live view's directory settles it outright: a window in no session at all is gone,
// including every window of a session that died with its last window, which no
// view's own list can cover. Without one, a window is gone only if it is absent from
// every view's live list AND its session is one a view covers — a window in a session
// no view is on is never judged, so it is never falsely dropped.
export function windowGoneTest(views) {
  const live = new Set();
  const covered = new Set();
  const directory = new Set();
  let haveDirectory = false;
  for (const v of views || []) {
    covered.add(v.session);
    for (const id of v.windows || []) live.add(id);
    if (v.connected && v.allWindows?.length) {
      haveDirectory = true;
      for (const id of v.allWindows) directory.add(id);
    }
  }
  if (!live.size) return null;
  if (haveDirectory) {
    // A connected view's own list counts as live too (its push may be newer than the
    // directory another view carried).
    for (const v of views) if (v.connected) for (const id of v.windows || []) directory.add(id);
    return (id) => !directory.has(id);
  }
  return (id, session) => !live.has(id) && covered.has(session);
}

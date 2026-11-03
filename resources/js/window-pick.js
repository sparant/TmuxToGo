// What pointing at, and picking, a window does — the rule every switcher shares
// (recents strip, sidebar, Exposé, the preview bar, a tab dropped on a pane).
//
// A window is on screen in at most one pane. Pointed at or picked from a switcher,
// it is for the FOCUSED pane — unless another pane already shows it: then that pane
// is where it is, so the hover makes THAT pane throb and leaves the focused one as
// it is (solid, nothing drawn over it), and the pick moves the focus there. Nothing
// moves. Only a tab dropped on a pane NAMES that pane: then it is previewed there,
// and dropping it trades the two panes' windows (region-move.js).
//
// Pure: facts in, decision out. No DOM, no tmux — see test/window-pick.test.mjs.

// Hovering a window.
//   shownHere   the pane the preview would use already shows it
//   holder      another pane shows it
//   named       the pane was named (a tab dragged onto it)
// Returns { draw, throb }: draw the preview in that pane; throb the holder.
export function hoverPlan({ shownHere = false, holder = false, named = false } = {}) {
  return {
    draw: !shownHere && (named || !holder),
    throb: holder,
  };
}

// Picking a window. Returns 'focus' (move the focus to the pane showing it),
// 'trade' (the named pane and the holder trade windows), or 'place' (put it in
// the pane).
export function pickPlan({ holder = false, named = false } = {}) {
  if (!holder) return 'place';
  return named ? 'trade' : 'focus';
}

// A view hopping to another session, to window `hop.id` in session `hop.to`
// (hop = { id, to, at }: what it set out for, and when). On the way it shows
// other screens — the window still in the session it is leaving, then the new
// session's current window before the window is selected in it — and none of
// them is a visit. Given what a layout now shows (`id` in `session`, at `now`):
//   count  whether that is a visit (only the landing is)
//   keep   whether the hop is still on its way (the guard stays)
// A hop that never lands stops guarding after `ttl` ms, so it cannot keep the
// view's later, real visits from counting.
export function hopStep(hop, { id, session, now = Date.now(), ttl = 5000 } = {}) {
  if (!hop) return { count: true, keep: false };
  const landed = id === hop.id && session === hop.to;
  if (landed || now - hop.at >= ttl) return { count: true, keep: false };
  return { count: false, keep: true };
}

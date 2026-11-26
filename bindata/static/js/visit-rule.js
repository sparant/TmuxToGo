// Which moves of a view enter the Last used history (worklist item 188).
//
// The Last used toggle (the ⌃⌥L chord's single tap, the host's quick flip) goes to the
// most recently VISITED view other than the one shown (mru-order.js buildMruOrder). So
// the toggle goes strictly A ↔ B — viewing A, switch to B by any route; the toggle goes
// to A, again to B, again to A — exactly when:
//
//   • every committed switch records the view it lands on, and the view it leaves has
//     been recorded by then (when it landed, or at the latest as it is left);
//   • nothing else is recorded: a preview (a hover, a hold-scrub, the switcher bar's or
//     the picker's stops), a pass-through (a window a swipe's strip went over, a flip
//     the picker moved on from, the window a hop shows on its way), or a view coming
//     back to what it already showed (a reconnect's return).
//
// The rules that are decisions live here, pure, so `node --test` pins them
// (test/visit-rule.test.mjs); SplitManager applies them.
//
// Kept import-free (like mru-order.js) so `node --test` loads it.

// A reconnect's landing on the window the view showed before the drop is no visit: the
// view never left it. In a split every view reconnects, and each landing recorded anew
// put the other view's window above the one the toggle should go back to. `returnTo`:
// the window the reconnect is taking the view back to (null: not reconnecting); `id`:
// the window the layout now shows. False: not a visit; true: this rule has no objection.
export function returnIsVisit({ returnTo = null, id = '' } = {}) {
  return !(returnTo && id && id === returnTo);
}

// The window a two-finger feed (or the host's arrow buttons, which run the same strip)
// settled on waits, as a visit, for the tap into the pane (the recents bar outlines it
// meanwhile). Should leaving it now record it? Yes when the pane really shows it — the
// strip is gone (`moving` false), the select landed (`shown` is the feed's window) and
// no reader covers it — unless what is being recorded is that window itself (`except`,
// the tap's own visit). A window the strip passed over, or still moves over, never is.
//
//   feed     { id } | null   the feed's window (SplitManager.feedPreview)
//   shown    string          the window the pane's layout reports
//   moving   bool            the strip is on screen (a swipe or its settle in progress)
//   covered  bool            a reader covers the pane
//   except   string          the window id being recorded right now, if any
export function feedIsVisit({ feed = null, shown = '', moving = false, covered = false, except = '' } = {}) {
  if (!feed?.id) return false;
  if (except && except === feed.id) return false;
  if (moving || covered) return false;
  return shown === feed.id;
}

// A hover preview shown in a view, and that view focused: does the focus commit the
// preview (switch to the previewed window, a visit)? Only a click in the view (`tap`)
// says "yes, this window". The view focused any other way — its terminal taking the
// keyboard back as a capture view closes, a view closed beside it, a walk's hop — is no
// choice of the previewed window; committing it there switched to a window the pointer
// merely rested on, which then sat between the two views the toggle flips. `here`: the
// preview is drawn in the view being focused.
export function focusCommitsPreview({ here = false, tap = false } = {}) {
  return !!(here && tap);
}

// A view focused (a click or tap into it, the focus moving between the halves of a split
// or the two terminals): does the focus record what the view shows? Only when that is
// not yet a visit of this view (`seen`: the item last recorded while this view showed
// it) — a window the sidebar's arrow browse or a swipe left there, committed by the tap
// into the pane. A view whose window already is a visit records nothing: moving the
// focus is no switch of what a terminal shows (user, 2026-11-26), so the toggle keeps
// going A <-> B of the windows the terminals were switched between.
export function focusIsVisit({ shown = '', seen = '' } = {}) {
  return !!shown && shown !== seen;
}

// The history as the toggle reads it, for tests and diagnostics: record `id` as the
// newest visit in `accessed` (Map id -> seq), the one write CaptureCache.markAccessed
// makes. Returns the new seq.
export function recordVisit(accessed, id, seq) {
  const next = (Number(seq) || 0) + 1;
  accessed.set(id, next);
  return next;
}

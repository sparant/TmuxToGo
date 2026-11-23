// Tap to hover — the recents strip's touch form of pointing at a tab.
//
// The report (iPhone app, 2026-11-17): "the recents bar seems hard to use now. a single
// tap outlines the recent - it doesn't preview or give tooltips during this state. it
// just pauses and eventually commits. i dont mind the tap for hover - but then it should
// preview and show tooltip like hover does."
//
// What a tap did: the strip only had mouse handlers, so a tap reached it as the
// browser's compat events — mouseenter (which started the shared hover preview's
// 220 ms dwell), then, some time later, a click (which switched). On iOS WebKit that
// "some time" is the content-change observer: after a tap it sends the hover events,
// watches the timers they start, and sends the click only once those have run and
// nothing new became visible. The dwell timer made it wait, the preview had marked the
// tab (dashed) by then, but its frame had not been drawn and the hint is never shown
// for a tap (pointer-origin.js) — so the user saw an outline, a pause, a switch. Before
// the touch "⋯" change the tab's hover × appeared under the finger, which iOS counts as
// new content: the tap stopped at hover, and only a second tap clicked.
//
// So the strip now takes the tap itself (toolbar.js, the .tabs touch handlers), cancels
// the touchend's default — no compat mouse events, no click, on any engine — and acts:
//
//   • a tap on a tab that is not being previewed: PREVIEW it — the window drawn in the
//     focused view at once (no dwell: the finger has already chosen), the tab marked,
//     its hint shown — and keep it up. Nothing switches by itself;
//   • a tap on the tab being previewed: COMMIT (switch to it);
//   • a tap on another tab: move the preview there;
//   • a tap anywhere off the tabs, or Escape: CANCEL back to the window you were on,
//     and that touch does nothing else (preview-dismiss.js spendTouch). The strip's own
//     "⋯" cancels the preview and still opens its menu;
//   • a pan (the finger moved past the slop, or the strip scrolled) does none of these,
//     and a long hold is not a tap either.
//
// A mouse is untouched: it never sends touch events, and its hover/click path is the
// one the strip always had.
//
// Pure and DOM-free so `node --test` loads it (test/tap-hover.test.mjs).

// How far a finger may drift and still be tapping, in CSS px.
export const TAP_SLOP_PX = 10;
// A press held longer than this is a hold (iOS starts a drag of a draggable tab), not
// a tap.
export const TAP_MAX_MS = 600;

/** Was this touch a tap? `dx`/`dy` the largest drift seen, `ms` how long it was down,
 *  `scrolled` how far the strip moved under it, `fingers` the most fingers seen. */
export function isTap({ dx = 0, dy = 0, ms = 0, scrolled = 0, fingers = 1 } = {}) {
  if (fingers !== 1) return false;
  if (Math.abs(dx) > TAP_SLOP_PX || Math.abs(dy) > TAP_SLOP_PX) return false;
  if (Math.abs(scrolled) >= 1) return false;
  return ms <= TAP_MAX_MS;
}

/** What a tap on the strip does, given the key of the tab being previewed by tap
 *  (`current`, '' for none) and what the tap landed on: `tab` (that tab's key), or
 *  `more` (the strip's "⋯"), or neither (the strip between tabs).
 *  → 'hover' (preview `tab`) | 'commit' (switch to `tab`) | 'cancel' (end the preview,
 *  spend the tap) | 'cancel-pass' (end the preview, let the tap through) | 'pass'. */
export function stripTapAction({ current = '', tab = '', more = false } = {}) {
  if (more) return current ? 'cancel-pass' : 'pass';
  if (tab) return tab === current ? 'commit' : 'hover';
  return current ? 'cancel' : 'pass';
}

/** What a press that lands OUTSIDE the strip's tabs does while a tab is previewed by
 *  tap: nothing when none is; else end the preview, and spend the press when it is a
 *  finger's (a mouse's press is the user's own business). `more`: the press is on the
 *  strip's "⋯" (outside the tabs in a fitted strip), which keeps working. */
export function outsideAction({ current = '', pointerType = '', isPrimary = true, more = false } = {}) {
  if (!current) return 'pass';
  if (more || pointerType !== 'touch' || !isPrimary) return 'cancel-pass';
  return 'cancel';
}

// ---- Select on tap, hover on hold (the recents strip and the windows list) -----------
//
// 2026-11-18: the two-tap idiom made quick switching slow, so on THESE two surfaces a
// single tap selects at once, and the hover — preview, hint, × and grip — is a
// touch-and-hold. (Exposé, Pinned and Last used keep tap to preview, tap again to
// select, with the functions above.)

// How long a still finger must stay down for it to be a hold, in ms.
export const HOLD_MS = 450;

/** What a press is. `dx`/`dy` the largest drift seen, `ms` how long it was down (so
 *  far), `scrolled` how far the list moved under it, `fingers` the most fingers seen.
 *  → 'move' (a pan, a pinch, a scroll) | 'hold' (still, down for HOLD_MS) | 'tap'. */
export function classifyPress({ dx = 0, dy = 0, ms = 0, scrolled = 0, fingers = 1 } = {}) {
  if (fingers !== 1) return 'move';
  if (Math.abs(dx) > TAP_SLOP_PX || Math.abs(dy) > TAP_SLOP_PX) return 'move';
  if (Math.abs(scrolled) >= 1) return 'move';
  return ms >= HOLD_MS ? 'hold' : 'tap';
}

/** What a finished TAP does on a select-on-tap surface. Like stripTapAction, except a
 *  tap on an item always selects it ('commit'), held or not; the strip between items,
 *  or anywhere else, still ends a hold and is spent. */
export function selectTapAction({ current = '', tab = '', more = false } = {}) {
  if (more) return current ? 'cancel-pass' : 'pass';
  if (tab) return 'commit';
  return current ? 'cancel' : 'pass';
}

/** Which sidebar items a tap selects at once, with the hover (preview) a touch-and-hold:
 *  window rows ('w'), session tabs ('s'), the Captures panel's rows — captures and
 *  marks ('m') — and clipboard entries ('b': a tap copies it at once). Only the '+' entries
 *  keep tap to arm, tap to confirm. */
export function selectsOnTap(key = '') {
  return key.startsWith('w\n') || key.startsWith('s\n') || key.startsWith('m\n') || key.startsWith('b\n');
}

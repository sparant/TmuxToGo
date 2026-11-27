// Tap raises the keyboard (feature tapKeyboard; profile tapKeyboard).
//
// A plain tap on a terminal asks the host to raise its keyboard, but only when the program
// in the active pane has not asked for mouse events: a program that did (a TUI, vim with
// mouse on) owns the tap as a click, and the keyboard stays as it is.
//
// Which answer says "the program wants the mouse":
//   - under tmux (the layout carries it): tmux's #{mouse_any_flag} for the active pane
//     (layout.activePaneMouse). tmux's own `mouse on` does not set it, whereas xterm's view
//     of tmux always shows mouse tracking then, so xterm's mode cannot be used there;
//   - with no tmux layout: xterm's terminal.modes.mouseTrackingMode.
// Neither is a timer or a guess: both are the program's last request.

// layout: the unit's tmux layout or null; trackingMode: xterm's mouseTrackingMode.
export function programWantsMouse(layout, trackingMode) {
  if (layout && typeof layout.activePaneMouse === 'boolean') return layout.activePaneMouse;
  return !!trackingMode && trackingMode !== 'none';
}

// Does this tap raise the keyboard? `tap` is a finger tap that stayed a tap (not a drag,
// a hold or a selection) and that no other handling took.
export function tapRaisesKeyboard({ tap, taken = false, layout = null, trackingMode = 'none' } = {}) {
  return tap === true && !taken && !programWantsMouse(layout, trackingMode);
}

// What is left of a terminal tap after the click-into-the-terminal rule ran
// (SplitManager._panelsAside, `closed`: it put a panel showing over the terminal away).
// Worklist item 177 (user, 2026-11-26): "If tapping the terminal is a confirmation of
// selection, then that same terminal tap should not be bringing up the keyboard." A tap that
// closed a panel is 'spent': no keyboard, no cursor tap, no selection or copy-mode tap, no
// click for the program. Otherwise 'terminal': the tap goes on as before (the next tap, with
// no panel showing, raises the keyboard).
export function tapAfterAside(closed) {
  return closed === true ? 'spent' : 'terminal';
}

// The click-into-the-terminal rule (SplitManager._panelsAside): a sidebar showing over the
// terminal (open, not pinned, not in a host's panel region) is put away through its
// dismissPanel, which is the app's `closePanel` intent while the app writes the view
// (view-gate.js) and the page's own close otherwise. True when the click closed one.
export function panelsAside(sb) {
  if (!sb || sb.collapsed || sb.pinned || sb.region) return false;
  sb.dismissPanel();
  return true;
}

// A terminal tap whose purpose is moving the focus (worklist item 217, user 2026-11-27): with
// both terminals drawn (the phone's two views: side by side, stacked, the other one in a book
// split's panel region), a tap on the terminal WITHOUT the focus only moves the focus there: no
// keyboard, no cursor tap, no selection or copy-mode tap, no click for the program. A tap on the
// terminal that has the focus goes on as before (it raises the keyboard). `focused`: the
// terminal with the focus while both show ('main' | 'other'), null with one on screen
// (SplitManager.focusedTerminal); `tapped`: the terminal the tap landed on, or null
// (SplitManager.terminalOf). Decided before the tap-raises-keyboard path, so the focus move is
// one named transition: the page's own focus without a host writing the view, the app's
// `focus` intent while it does (view-gate.js wraps focusByTap).
export function tapMovesFocus({ focused = null, tapped = null } = {}) {
  const two = (t) => t === 'main' || t === 'other';
  return two(focused) && two(tapped) && focused !== tapped;
}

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

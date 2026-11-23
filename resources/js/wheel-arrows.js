// How many arrow keys a wheel turn sends to a program that does not take the mouse.
//
// The terminal keeps no history of its own (scrollback 0: tmux owns it), so when
// the wheel goes to the program (scroll mode "app") and the program has not asked
// for mouse reports, xterm turns the wheel into up/down arrows instead — that is
// how a wheel scrolls less, man or a shell's history. xterm 5 sent one arrow per
// row the wheel travelled (Viewport.getLinesScrolled); xterm 6 sends ONE arrow per
// wheel event, however far it went, which made a wheel notch (or a touch swipe,
// fed in as wheel events, touch-scroll.js) move a third or less as far. The page
// sends the arrows itself, counted the xterm 5 way, so the feel is unchanged.
//
// Dependency-free so it loads under node for the unit tests.

// The mouse modes in which xterm reports the wheel to the program (x10 reports
// presses only, so its wheel still becomes arrows).
export const WHEEL_REPORTED = new Set(['vt200', 'drag', 'any']);

export class WheelArrows {
  constructor() { this.partial = 0; }

  // Signed rows for one wheel event (negative = up), as xterm 5 counted them:
  // pixel deltas over the row height, the fraction carried to the next event;
  // line deltas as they are; page deltas as screens. Alt is the fast modifier;
  // shift is horizontal and scrolls nothing.
  lines(ev, rowHeight, { scrollSensitivity = 1, fastScrollSensitivity = 5, rows = 24 } = {}) {
    if (!ev || !ev.deltaY || ev.shiftKey) return 0;
    let amount = ev.deltaY * scrollSensitivity * (ev.altKey ? fastScrollSensitivity : 1);
    if (!ev.deltaMode) {
      if (!(rowHeight > 0)) return 0;
      this.partial += amount / rowHeight;
      const whole = Math.trunc(this.partial) || 0;   // never -0
      this.partial -= whole;
      return whole;
    }
    if (ev.deltaMode === 2) amount *= rows;
    // xterm 5 sent one arrow per started row.
    return Math.sign(amount) * Math.ceil(Math.abs(amount));
  }
}

// The bytes for `lines` arrows (negative = up), in the cursor-key mode the
// program asked for.
export function arrowRun(lines, applicationCursor = false) {
  if (!lines) return '';
  const seq = '\x1b' + (applicationCursor ? 'O' : '[') + (lines < 0 ? 'A' : 'B');
  return seq.repeat(Math.abs(lines));
}

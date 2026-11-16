// Keep what you are typing above the phone's on-screen keyboard.
//
// The keyboard covers the bottom of the page without resizing it (resizing made
// every terminal refit, and iOS did not always size it back). iOS does scroll a
// focused field into view, but xterm's input field is a 1px textarea it parks
// itself, so that scroll was not enough to bring the pane's bottom — the prompt
// — out from under the keyboard. So we pan the page ourselves, the same way the
// two-finger drag does (window.scrollBy):
//
//   - keyboard opens: the bottom of the focused pane goes just above it;
//   - while typing: if the cursor's line is hidden, it is brought into view.
//     Only then — a pan you made to look elsewhere is not undone while what
//     you type is still visible;
//   - keyboard closes: back to the top (nothing is left to scroll).
//
// The arithmetic is pure and exported for the unit tests.

// The visual viewport this much shorter than the layout one = a keyboard, not
// the browser's toolbars growing and shrinking (those are well under this).
export const KEYBOARD_MIN_PX = 120;
export const REVEAL_MARGIN_PX = 6;

export function keyboardUp(layoutHeight, visualHeight, min = KEYBOARD_MIN_PX) {
  return layoutHeight - visualHeight >= min;
}

// How far to scroll the page (positive = down) so that `bottom` — a y in the
// same coordinates as the visible band [visibleTop, visibleBottom] — sits inside
// it, `margin` clear of its lower edge. 0 when it is already visible. Not
// above the band either (a negative delta scrolls back up to it).
export function revealDelta({ bottom, visibleTop, visibleBottom, margin = REVEAL_MARGIN_PX }) {
  const want = bottom + margin - visibleBottom;
  if (want > 0) return Math.ceil(want);
  if (bottom < visibleTop) return Math.floor(bottom - margin - visibleTop);
  return 0;
}

// Wire it up. `focusedUnit()` returns the TerminalUnit being typed into. While
// `active()` is false nothing is done: a native host that supplies the keyboard
// (host bridge hostInput) places its own keyboard and the page beside it.
export function installKeyboardFollow(focusedUnit, { win = globalThis.window, doc = globalThis.document, active = () => true } = {}) {
  const vv = win?.visualViewport;
  if (!vv) return () => {};
  let wasUp = false;
  const band = () => ({ visibleTop: vv.offsetTop, visibleBottom: vv.offsetTop + vv.height });

  const reveal = (bottom) => {
    if (bottom == null || !Number.isFinite(bottom)) return;
    const d = revealDelta({ bottom, ...band() });
    if (d) win.scrollBy(0, d);
  };
  const paneBottom = () => focusedUnit()?.terminalEl?.getBoundingClientRect?.().bottom;
  const cursorBottom = () => {
    const u = focusedUnit();
    const t = u?.terminal;
    if (!t || typeof u._yForRow !== 'function') return null;
    const mid = u._yForRow(t.buffer?.active?.cursorY ?? 0);
    if (mid == null) return null;
    return mid + (u._xtermScreen()?.getBoundingClientRect().height || 0) / (2 * t.rows);
  };

  let openTimers = [];
  const onResize = () => {
    if (!active()) { openTimers.forEach(clearTimeout); wasUp = false; return; }
    if (vv.scale > 1.01) return;                 // pinch-zoomed: not a keyboard
    const up = keyboardUp(win.innerHeight, vv.height);
    if (up && !wasUp) {
      // iOS animates the keyboard in and fires resize along the way; settle on
      // where it ends.
      openTimers.forEach(clearTimeout);
      openTimers = [60, 350].map((ms) => setTimeout(() => {
        if (keyboardUp(win.innerHeight, vv.height)) reveal(paneBottom());
      }, ms));
    }
    if (!up && wasUp) {
      openTimers.forEach(clearTimeout);
      if (win.scrollX || win.scrollY) win.scrollTo(0, 0);
    }
    wasUp = up;
  };
  vv.addEventListener('resize', onResize);

  // Typing: once the echo has moved the cursor, make sure its line shows.
  let typeTimer = null;
  const onInput = (e) => {
    if (!wasUp || !active() || !e.target?.classList?.contains('xterm-helper-textarea')) return;
    clearTimeout(typeTimer);
    typeTimer = setTimeout(() => reveal(cursorBottom()), 150);
  };
  doc.addEventListener('input', onInput, true);
  doc.addEventListener('keydown', onInput, true);

  return () => {
    vv.removeEventListener('resize', onResize);
    doc.removeEventListener('input', onInput, true);
    doc.removeEventListener('keydown', onInput, true);
  };
}

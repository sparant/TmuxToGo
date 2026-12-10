// Keep a focused text field of a panel above the host's keyboard (tmuxtogo-ios item 285).
//
// In the app the keyboard is drawn over the web view without resizing it, so the browser's own
// "scroll the focused field into view" sees the field as visible inside its panel's scroll box
// while it sits under the keyboard (the Services group's add/edit form in the Windows sidebar:
// its last fields could not be typed in). The host tells the page the keyboard's space in the
// profile: `insets.bottom` while it is up, and `fieldKeyboard`, the space it will take once a
// field of the page has it. While a text field (an input that takes text, a textarea,
// contenteditable: host-input.js isTextField) inside a scrolling box has focus and the profile
// reports such a space, the box is scrolled so the field sits above the keyboard's top
// (rename-lift.js keyboardTop), with room added at the box's end when it cannot scroll so far.
// Again on every new profile ('tmuxtogo-full-layout') while the field has focus, and for each
// field focus moves to. A form may mark an answer under its fields (an error the save was refused
// with): the form carries data-ttg-lift-form, the answer data-ttg-lift-note, and when the answer
// appears the form dispatches 'tmuxtogo-lift-note' on the window: the box is then scrolled so
// the focused field down to the answer sits above the keyboard (item 312: Return seemed to do
// nothing, the reason sat under the keyboard). The room goes when focus leaves the box's fields. No timers.
//
// A tap focuses its field on mousedown, before its mouseup and click: scrolling then moves the
// box under the finger, the click lands on whatever slid there (the list's bare background, which
// closes a full-screen list: empty-tap.js). So a focus taken during a press is lifted at that
// press's click, when its target is already decided.
//
// Without a host (no profile) nothing is done: a desktop page is unchanged. Fields kept
// in view another way carry data-ttg-lift="own": the sidebar's renames (windows, sessions,
// captures: sidebar.js _liftRename) and Exposé's filter (the host moves its panel above the
// keyboard: panelOverlay).
//
// The arithmetic is pure and exported (test/field-lift.test.mjs); installFieldLift wires it.
import { keyboardTop, RENAME_LIFT_MARGIN } from './rename-lift.js';
import { isTextField } from './host-input.js';

export const FIELD_LIFT_MARGIN = RENAME_LIFT_MARGIN;

const pos = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** The keyboard space the host reports in `profile`, px (0: none, or no host). */
export function hostKeyboardSpace(profile) {
  if (!profile) return 0;
  return Math.max(pos(profile.insets?.bottom), pos(profile.fieldKeyboard));
}

/**
 * How far to scroll the field's box (positive = down) so the field sits between the box's
 * visible top and `kbTop` (its bottom `margin` above it), and how much room to add at the
 * box's end so it can scroll that far. A field above the box's top is scrolled back down to
 * it. A box too short for both keeps the field's top in view. → { scroll, pad }, pad >= 0.
 * @param {{ field: {top:number,bottom:number}, box: {top:number,scrollTop:number,scrollHeight:number,clientHeight:number},
 *           kbTop: number|null, margin?: number }} o
 */
export function fieldLift({ field, box, kbTop, margin = FIELD_LIFT_MARGIN }) {
  const none = { scroll: 0, pad: 0 };
  if (kbTop === null || kbTop === undefined || !field || !box) return none;
  if (field.top < box.top) return { scroll: Math.floor(field.top - margin - box.top), pad: 0 };
  let want = field.bottom + margin - kbTop;
  if (!(want > 0)) return none;
  want = Math.min(want, field.top - box.top);
  if (!(want > 0)) return none;
  want = Math.ceil(want);
  const room = Math.max(0, box.scrollHeight - box.clientHeight - box.scrollTop);
  return { scroll: want, pad: Math.max(0, want - Math.floor(room)) };
}

// The nearest box that scrolls vertically, across shadow roots; null when none.
export function scrollBoxOf(el, getStyle = globalThis.getComputedStyle) {
  for (let n = el?.parentNode; n; n = n.parentNode || n.host) {
    if (n.nodeType !== 1) continue;
    const oy = getStyle(n).overflowY;
    if (oy === 'auto' || oy === 'scroll') return n;
  }
  return null;
}

// A field that is lifted here: a text field, not one that lifts itself.
export function liftable(el) {
  return isTextField(el) && !el.closest?.('[data-ttg-lift="own"]');
}

/**
 * Wire it up. `profile()` returns the host's current profile (null without a host).
 * Returns the uninstall function.
 */
export function installFieldLift(profile, { win = globalThis.window, doc = globalThis.document } = {}) {
  if (!win || !doc?.addEventListener) return () => {};
  let focused = null;   // the lifted field that has focus
  let padded = null;    // { el, base, extra, prev, prevTransition }
  let pressed = false;  // between a mousedown and its click
  let owed = false;     // a focus taken during the press, its lift still to do

  const unpad = () => {
    const st = padded;
    if (!st) return;
    padded = null;
    st.el.style.paddingBottom = st.prev;
    st.el.style.transition = st.prevTransition;
  };

  const lift = () => {
    const el = focused;
    if (!el || !el.isConnected) { focused = null; unpad(); return; }
    const p = profile();
    if (!hostKeyboardSpace(p)) return;
    const box = scrollBoxOf(el, win.getComputedStyle.bind(win));
    if (!box) return;
    if (padded && padded.el !== box) unpad();
    const vv = win.visualViewport;
    const kbTop = keyboardTop({ viewportHeight: win.innerHeight, profile: p, visualBottom: vv ? vv.offsetTop + vv.height : null });
    // The box's visible top: below its scroll padding (a sticky head the box declares).
    const b = box.getBoundingClientRect();
    const top = b.top + (parseFloat(win.getComputedStyle(box).scrollPaddingTop) || 0);
    const r = el.getBoundingClientRect();
    // An answer the form shows under its fields stays in view with the field (item 312).
    const note = el.closest?.('[data-ttg-lift-form]')?.querySelector?.('[data-ttg-lift-note]');
    const nb = note ? note.getBoundingClientRect().bottom : r.bottom;
    const { scroll, pad } = fieldLift({ field: { top: r.top, bottom: Math.max(r.bottom, nb) }, kbTop,
      box: { top, scrollTop: box.scrollTop, scrollHeight: box.scrollHeight, clientHeight: box.clientHeight } });
    if (pad > 0) {
      if (!padded) padded = { el: box, base: parseFloat(win.getComputedStyle(box).paddingBottom) || 0, extra: 0, prev: box.style.paddingBottom, prevTransition: box.style.transition };
      padded.extra += pad;
      box.style.transition = 'none';   // the room is there at once, not after a padding transition
      box.style.paddingBottom = `${padded.base + padded.extra}px`;
    }
    if (scroll) box.scrollTop += scroll;
  };

  const onFocusIn = (e) => {
    const el = (typeof e.composedPath === 'function' ? e.composedPath()[0] : null) || e.target;
    if (!liftable(el)) { focused = null; unpad(); return; }
    focused = el;
    if (pressed) owed = true;
    else lift();
  };
  const onMouseDown = () => { pressed = true; };
  const onPressEnd = () => {
    pressed = false;
    if (!owed) return;
    owed = false;
    lift();
  };
  const onFocusOut = (e) => {
    // Focus going to another of the box's fields keeps the room (its focusin lifts again).
    const next = e.relatedTarget;
    if (next && liftable(next)) return;
    let to = next;
    while (to?.shadowRoot?.activeElement) to = to.shadowRoot.activeElement;
    if (to && liftable(to)) return;
    focused = null;
    unpad();
  };

  doc.addEventListener('focusin', onFocusIn, true);
  doc.addEventListener('focusout', onFocusOut, true);
  win.addEventListener('tmuxtogo-full-layout', lift);
  win.addEventListener('tmuxtogo-lift-note', lift);
  // On the window, capturing: before anything that stops the event on its way (the form does).
  win.addEventListener('mousedown', onMouseDown, true);
  win.addEventListener('click', onPressEnd, true);
  win.addEventListener('pointercancel', onPressEnd, true);
  return () => {
    doc.removeEventListener('focusin', onFocusIn, true);
    doc.removeEventListener('focusout', onFocusOut, true);
    win.removeEventListener('tmuxtogo-full-layout', lift);
    win.removeEventListener('tmuxtogo-lift-note', lift);
    win.removeEventListener('mousedown', onMouseDown, true);
    win.removeEventListener('click', onPressEnd, true);
    win.removeEventListener('pointercancel', onPressEnd, true);
    unpad();
  };
}

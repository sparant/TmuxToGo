// Keystroke hints ("M marks a line", the split menu's chords, "Toggle panel: ⌃⌥W") are
// for a keyboard. A native host's page on a touch screen (the iPhone app) shows them only
// while the host says a hardware keyboard is attached (profile `hardwareKeyboard`, which
// host-bridge.js mirrors onto <html data-ttg-hwkbd>). Elsewhere they always show.
import { isCoarsePointer } from './touch-bubble.js';

export const HW_KEYBOARD_ATTR = 'data-ttg-hwkbd';

export function keyHints() {
  let hosted = false, hw = false;
  try {
    const el = document.documentElement;
    hosted = el.hasAttribute('data-ttg-hosted');
    hw = el.hasAttribute(HW_KEYBOARD_ATTR);
  } catch (e) { /* none */ }
  return !(hosted && isCoarsePointer()) || hw;
}

// The host says a hardware keyboard is attached (wording for a keyboard, not a finger).
export function hardwareKeyboardAttached() {
  try { return document.documentElement.hasAttribute(HW_KEYBOARD_ATTR); } catch (e) { return false; }
}

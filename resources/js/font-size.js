// Terminal text size — how big xterm draws its glyphs, and therefore how many
// columns and rows fit in a region. Changing it is a RESIZE as far as tmux is
// concerned: smaller text, more columns, a wider tmux window.
//
// A per-BROWSER preference, not a shared one, which is why it is not in the
// StateStore 'renderer' section next to the mouse modes. Those describe how you
// like to work and follow you to every browser; a text size describes the screen
// in front of you. A laptop and a 4K monitor attached to the same tmux server want
// different sizes, and a shared value would resize the other one's tmux windows
// every time either was adjusted. So: plain localStorage, this browser only.
//
// It also outranks the server's -font-size preference (MSG.SetPreferences): that
// is the operator's default for every browser, this is the person at this one
// having picked something else.
//
// Dependency-free on purpose, so it is unit-tested under node
// (test/font-size.test.mjs).

export const FONT_SIZE_KEY = 'webtmux-font-size';
export const FONT_SIZE_DEFAULT = 14;
export const FONT_SIZE_MIN = 8;
export const FONT_SIZE_MAX = 32;

// Whole pixels only: xterm measures cells from the font size, and a fractional
// size gives fractional cells that blur under the DOM renderer.
export function clampFontSize(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return FONT_SIZE_DEFAULT;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, v));
}

// The size this browser picked, or null when it never picked one (so the server's
// preference, then the default, gets a say). `storage` is injectable for tests.
export function loadFontSize(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(FONT_SIZE_KEY);
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? clampFontSize(n) : null;
  } catch (e) {
    return null;
  }
}

// Remember a size, or forget it (null) so the next page load goes back to the
// server's / the default. Returns what was stored.
export function saveFontSize(n, storage = globalThis.localStorage) {
  try {
    if (n == null) { storage?.removeItem(FONT_SIZE_KEY); return null; }
    const v = clampFontSize(n);
    storage?.setItem(FONT_SIZE_KEY, String(v));
    return v;
  } catch (e) {
    return n == null ? null : clampFontSize(n);
  }
}

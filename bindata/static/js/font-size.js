// Terminal text size — how big xterm draws its glyphs, and therefore how many
// columns and rows fit in a region. Changing it is a RESIZE as far as tmux is
// concerned: smaller text, more columns, a wider tmux window.
//
// Belongs to the VIEW PROFILE (the `look` section of the StateStore blob, through
// look-storage.js), not to the browser: a profile is per platform (iphone-default,
// desktop-default), so it follows the screen class and survives a reinstall, and a
// change on one device of the profile reaches the others. Two screens that need
// different sizes (a laptop and a 4K monitor) use two profile names, because a
// shared size resizes the other screen's tmux windows every time either is adjusted.
//
// Dependency-free on purpose, so it is unit-tested under node
// (test/font-size.test.mjs).

import { lookStorage } from './look-storage.js';

export const FONT_SIZE_KEY = 'tmuxtogo-font-size';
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

// The size this browser picked, or null when it never picked one (so the default
// applies). `storage` is injectable for tests.
export function loadFontSize(storage = lookStorage) {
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
// default. Returns what was stored.
export function saveFontSize(n, storage = lookStorage) {
  try {
    if (n == null) { storage?.removeItem(FONT_SIZE_KEY); return null; }
    const v = clampFontSize(n);
    storage?.setItem(FONT_SIZE_KEY, String(v));
    return v;
  } catch (e) {
    return n == null ? null : clampFontSize(n);
  }
}

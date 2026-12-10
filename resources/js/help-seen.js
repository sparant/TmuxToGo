// Whether the first-run help (components/help-overlay.js) has been seen, and where
// that is remembered.
//
// In a browser: per TAB (sessionStorage). Every tab's first connection shows the
// help — closing a tab and opening tmuxtogo again is a fresh start — while a reload
// or reconnect of the same tab does not nag again. That is on purpose: a new tab is
// someone sitting down to tmuxtogo, and the overlay is how it teaches itself.
//
// In a native host (the iPhone app's web view: the host's message handler is
// present, host-bridge.js findHandler): per ORIGIN (localStorage). The app makes a
// new web view on every connect and on every launch, and each is a new "tab", so
// sessionStorage would show the help on every connect. The app gives each server
// its own fixed origin, so localStorage means once per server install. ⌃⌥? still
// brings the help up on demand, and the toolbar's (and the app's tools menu's)
// "Keyboard shortcuts" lists every key.
//
// Plain data and an injected window, so it runs under node (test/help-seen.test.mjs).
import { findHandler } from './host-bridge.js';

export const SEEN_KEY = 'tmuxtogo-help-seen';

// The storage that holds the flag for this page, or null when none is reachable
// (storage blocked: the help is then shown on each first connection).
export function seenStorage(win = globalThis) {
  try {
    return findHandler(win) ? win.localStorage : win.sessionStorage;
  } catch (e) {
    return null;
  }
}

export function seenBefore(win = globalThis) {
  try { return seenStorage(win)?.getItem(SEEN_KEY) === '1'; } catch (e) { return false; }
}

export function markSeen(win = globalThis) {
  try { seenStorage(win)?.setItem(SEEN_KEY, '1'); } catch (e) { /* storage blocked: shown again next time */ }
}

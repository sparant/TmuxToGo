// What a phone-width or touch-only screen changes on first look. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NARROW_BELOW, isNarrow, initialSidebarCollapsed, hostFirstCollapse, isTouchOnly, helpSpeaksTouch, helpShowsFirstRun,
} from '../resources/js/phone-width.js';

// A matchMedia answering from a fixed set of matching queries.
const media = (...on) => (q) => ({ matches: on.includes(q) });
const PHONE = media('(any-pointer: coarse)');
const DESKTOP = media('(any-pointer: fine)');
const IPAD_TRACKPAD = media('(any-pointer: coarse)', '(any-pointer: fine)');

test('narrow is below twice the sidebar width', () => {
  assert.equal(NARROW_BELOW, 660);
  for (const w of [320, 390, 402, 430, 659]) assert.equal(isNarrow(w), true, `${w}`);
  for (const w of [660, 744, 768, 820, 1024, 1400]) assert.equal(isNarrow(w), false, `${w}`);
});

test('an unknown width is not narrow (desktop behaviour is the fallback)', () => {
  for (const w of [undefined, 0, NaN, '402']) assert.equal(isNarrow(w), false, String(w));
});

test('no stored collapse: closed on a phone, open on a wide screen', () => {
  assert.equal(initialSidebarCollapsed(undefined, 402), true);
  assert.equal(initialSidebarCollapsed(undefined, 1400), false);
  assert.equal(initialSidebarCollapsed(undefined, 820), false);   // portrait iPad
});

test('a collapse the user chose in this tab wins at any width', () => {
  assert.equal(initialSidebarCollapsed(false, 402), false);   // opened on purpose on a phone
  assert.equal(initialSidebarCollapsed(true, 1400), true);
  assert.equal(initialSidebarCollapsed(true, 402), true);
  assert.equal(initialSidebarCollapsed(false, 1400), false);
});

test('touch-only means no fine pointer at all', () => {
  assert.equal(isTouchOnly(PHONE), true);
  assert.equal(isTouchOnly(DESKTOP), false);
  assert.equal(isTouchOnly(IPAD_TRACKPAD), false);
  assert.equal(isTouchOnly(media()), false);   // reports nothing: not assumed touch
  assert.equal(isTouchOnly(undefined), false);
  assert.equal(isTouchOnly(() => { throw new Error('no'); }), false);
});

test('help speaks touch on a phone, on a touch-only tablet, never on a wide desktop', () => {
  assert.equal(helpSpeaksTouch({ width: 402, matchMedia: PHONE }), true);
  assert.equal(helpSpeaksTouch({ width: 402, matchMedia: DESKTOP }), true);   // a narrowed desktop window
  assert.equal(helpSpeaksTouch({ width: 820, matchMedia: PHONE }), true);     // iPad, fingers only
  assert.equal(helpSpeaksTouch({ width: 1180, matchMedia: IPAD_TRACKPAD }), false);
  assert.equal(helpSpeaksTouch({ width: 1400, matchMedia: DESKTOP }), false);
});

test('help shows unasked on first connection except at phone width', () => {
  assert.equal(helpShowsFirstRun(402), false);
  assert.equal(helpShowsFirstRun(1400), true);
  assert.equal(helpShowsFirstRun(820), true);
  // In the app (hosted) never unasked, whatever the width: the iPad (user, 2026-12-11).
  assert.equal(helpShowsFirstRun(1366, true), false);
  assert.equal(helpShowsFirstRun(820, true), false);
  assert.equal(helpShowsFirstRun(1366, false), true);
});

test('a native host opens on the terminal when nothing is remembered', () => {
  assert.equal(hostFirstCollapse({ stored: undefined, collapsed: false }), true);
  assert.equal(hostFirstCollapse({ stored: false, collapsed: false }), false);   // opened on purpose before
  assert.equal(hostFirstCollapse({ stored: true, collapsed: true }), false);
  assert.equal(hostFirstCollapse({ stored: undefined, collapsed: true }), false);   // already closed
  assert.equal(hostFirstCollapse({ stored: undefined, collapsed: false, region: true }), false);   // the panel region's panel
  assert.equal(hostFirstCollapse({ stored: undefined, collapsed: false, peeking: true }), false);
});

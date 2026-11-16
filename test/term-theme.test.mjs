// Unit tests for the terminal look (theme, weight, letter spacing). Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  THEMES, THEME_ORDER, THEME_DEFAULT, THEME_KEY, FONT_WEIGHT_KEY, LETTER_SPACING_KEY,
  normalizeTheme, xtermTheme, loadTheme, saveTheme, loadWeight, saveWeight,
  loadSpacing, saveSpacing, clampSpacing, lookOptions, applyThemeCss,
} from '../resources/js/term-theme.js';

function mem() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}

test('soft is the default theme and unknown names fall back to it', () => {
  assert.equal(THEME_DEFAULT, 'soft');
  assert.equal(normalizeTheme('nope'), 'soft');
  assert.equal(normalizeTheme(null), 'soft');
  assert.equal(normalizeTheme('classic'), 'classic');
  assert.equal(normalizeTheme('__proto__'), 'soft');
  assert.deepEqual(THEME_ORDER.sort(), Object.keys(THEMES).sort());
});

test('classic keeps the old colours', () => {
  const t = xtermTheme('classic');
  assert.equal(t.background, '#000000');
  assert.equal(t.foreground, '#eaeaea');
});

test('soft sets a full 16-colour palette', () => {
  const t = xtermTheme('soft');
  for (const k of ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']) {
    assert.match(t[k], /^#[0-9a-f]{6}$/);
    assert.match(t['bright' + k[0].toUpperCase() + k.slice(1)], /^#[0-9a-f]{6}$/);
  }
});

test('a reader hides its cursor in the background colour, without touching the theme table', () => {
  const t = xtermTheme('soft', { hideCursor: true });
  assert.equal(t.cursor, t.background);
  assert.notEqual(THEMES.soft.xterm.cursor, THEMES.soft.xterm.background);
});

test('saving the default forgets the key', () => {
  const s = mem();
  saveTheme('classic', s); assert.equal(s.m.get(THEME_KEY), 'classic'); assert.equal(loadTheme(s), 'classic');
  saveTheme('soft', s); assert.equal(s.m.has(THEME_KEY), false); assert.equal(loadTheme(s), 'soft');
  saveWeight('light', s); assert.equal(loadWeight(s), 'light');
  saveWeight('regular', s); assert.equal(s.m.has(FONT_WEIGHT_KEY), false);
  saveSpacing(1, s); assert.equal(loadSpacing(s), 1);
  saveSpacing(0, s); assert.equal(s.m.has(LETTER_SPACING_KEY), false);
});

test('letter spacing snaps to half pixels and is clamped', () => {
  assert.equal(clampSpacing(0.3), 0.5);
  assert.equal(clampSpacing(0.2), 0);
  assert.equal(clampSpacing(9), 2);
  assert.equal(clampSpacing(-1), 0);
  assert.equal(clampSpacing('x'), 0);
});

test('storage that throws reads as the defaults', () => {
  const bad = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(loadTheme(bad), 'soft');
  assert.equal(saveTheme('classic', bad), 'classic');
  assert.deepEqual(lookOptions({ storage: bad }), {
    theme: xtermTheme('soft'), minimumContrastRatio: 1, fontWeight: '400', fontWeightBold: '700', letterSpacing: 0,
  });
});

test('lookOptions reflects the stored picks', () => {
  const s = mem();
  saveTheme('classic', s); saveWeight('light', s); saveSpacing(0.5, s);
  const o = lookOptions({ storage: s, hideCursor: true });
  assert.equal(o.theme.background, '#000000');
  assert.equal(o.theme.cursor, '#000000');
  assert.equal(o.fontWeight, '300');
  assert.equal(o.letterSpacing, 0.5);
});

test('applyThemeCss sets the page colour variables', () => {
  const props = {};
  const root = { dataset: {}, style: { setProperty: (k, v) => { props[k] = v; } } };
  applyThemeCss('soft', root);
  assert.equal(props['--term-bg'], THEMES.soft.xterm.background);
  assert.equal(props['--term-fg'], THEMES.soft.xterm.foreground);
});

test('light theme raises contrast for fixed colours; dark themes leave it alone', () => {
  const s = mem();
  saveTheme('light', s);
  assert.equal(lookOptions({ storage: s }).minimumContrastRatio, 4.5);
  saveTheme('soft', s);
  assert.equal(lookOptions({ storage: s }).minimumContrastRatio, 1);
});

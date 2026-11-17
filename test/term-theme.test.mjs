// Unit tests for the terminal look (theme, weight, letter spacing). Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  THEMES, THEME_ORDER, THEME_DEFAULT, THEME_KEY, FONT_WEIGHT_KEY, LETTER_SPACING_KEY,
  CHROME, applyChromeCss, normalizeTheme, xtermTheme, loadTheme, saveTheme, loadWeight, saveWeight,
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
  const root = { dataset: {}, style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } } };
  applyThemeCss('soft', root);
  assert.equal(props['--term-bg'], THEMES.soft.xterm.background);
  assert.equal(props['--term-fg'], THEMES.soft.xterm.foreground);
});

test('light theme raises contrast for fixed colours; dark themes leave it alone', () => {
  const s = mem();
  saveTheme('light', s);
  assert.equal(lookOptions({ storage: s }).minimumContrastRatio, 4.5);
  for (const t of ['cream', 'linen', 'parchment']) {
    saveTheme(t, s);
    assert.equal(lookOptions({ storage: s }).minimumContrastRatio, 4.5, t);
  }
  saveTheme('soft', s);
  assert.equal(lookOptions({ storage: s }).minimumContrastRatio, 1);
});

test('chrome: soft and light map the navy bar; classic sets nothing, so the originals draw', () => {
  const props = {};
  const root = { dataset: {}, style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } } };
  applyChromeCss('soft', root);
  assert.equal(props['--wt-c-16213e'], '#2a2826');
  assert.equal(props['--wt-c-4a9eff'], CHROME.soft['4a9eff']);
  applyChromeCss('light', root);
  assert.equal(props['--wt-c-16213e'], '#e4e1da');
  assert.equal(props['--wt-c-ffffff'], '#1f1e1d');
  applyChromeCss('linen', root);
  assert.equal(props['--wt-c-16213e'], '#e5dccb');
  assert.equal(props['--wt-c-0b1020'], THEMES.linen.xterm.background);
  assert.equal(props['--wt-c-4a9eff'], CHROME.light['4a9eff'], 'linen keeps light\'s amber highlight');
  applyChromeCss('classic', root);
  assert.deepEqual(Object.keys(props).filter((k) => k.startsWith('--wt-c-')), []);
});

test('chrome: soft keeps status colours, every theme maps the accent; rgb triplets are well formed', () => {
  for (const k of ['37d17a', 'f0a742']) assert.equal(CHROME.soft[k], undefined, k);
  for (const t of Object.keys(CHROME)) assert.ok(CHROME[t].e94560, `${t} themes the accent`);
  // the copy-mode badge is dark text on amber in every theme
  for (const t of Object.keys(CHROME)) assert.equal(CHROME[t]['2a1902'], undefined, t);
  for (const m of Object.values(CHROME)) {
    for (const [k, v] of Object.entries(m)) {
      if (k.endsWith('-rgb')) assert.match(v, /^\d+, \d+, \d+$/, k);
      else assert.match(v, /^#[0-9a-f]{6}$/, k);
    }
  }
});

// ---- themeEcho (host bridge feature `theme`) ----------------------------------

import { themeEcho, chromeColor, luminance, isDarkBackground } from '../resources/js/term-theme.js';

test('themeEcho: every theme, its terminal colours, dark from the background, chrome from CHROME', () => {
  const darkOnes = ['soft', 'classic'];
  for (const n of THEME_ORDER) {
    const e = themeEcho(n);
    assert.equal(e.name, n);
    assert.equal(e.label, THEMES[n].name);
    assert.equal(e.background, THEMES[n].xterm.background);
    assert.equal(e.foreground, THEMES[n].xterm.foreground);
    assert.equal(e.dark, darkOnes.includes(n), n);
    const map = CHROME[n] || {};
    assert.equal(e.chrome.bar, map['16213e'] || '#16213e');
    assert.equal(e.chrome.accent, map['e94560'] || '#e94560');
    for (const v of Object.values(e.chrome)) assert.match(v, /^#[0-9a-f]{6}$/i);
  }
  assert.equal(themeEcho('nope').name, 'soft');
});

test('themeEcho: the chrome is what applyChromeCss sets for the page\'s bars', () => {
  for (const n of THEME_ORDER) {
    const vars = {};
    applyChromeCss(n, { style: { setProperty: (k, v) => { vars[k] = v; }, removeProperty: (k) => { delete vars[k]; } } });
    const e = themeEcho(n);
    assert.equal(e.chrome.bar, vars['--wt-c-16213e'] || '#16213e', n);
    assert.equal(e.chrome.barEdge, vars['--wt-c-0f3460'] || '#0f3460', n);
    assert.equal(e.chrome.accent, vars['--wt-c-e94560'] || '#e94560', n);
    assert.equal(e.chrome.tabText, vars['--wt-c-dddddd'] || '#dddddd', n);
  }
});

test('luminance and isDarkBackground follow WCAG', () => {
  assert.equal(luminance('#000000'), 0);
  assert.equal(luminance('#ffffff'), 1);
  assert.equal(isDarkBackground('#000000'), true);
  assert.equal(isDarkBackground('#ffffff'), false);
  assert.equal(chromeColor('classic', 'e94560'), '#e94560');
  assert.equal(chromeColor('light', '16213e'), CHROME.light['16213e']);
});

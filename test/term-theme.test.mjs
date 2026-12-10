// Unit tests for the terminal look (theme, weight, letter spacing). Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  THEMES, THEME_ORDER, THEME_DEFAULT, THEME_KEY, FONT_WEIGHT_KEY,
  APPEARANCE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY, DARK_THEMES, LIGHT_THEMES, DARK_THEME_DEFAULT, LIGHT_THEME_DEFAULT,
  APPEARANCES, APPEARANCE_DEFAULT, resolveGroup, resolveTheme, splitLegacyTheme, setSystemDark, setHostAppearance,
  loadAppearance, loadDarkTheme, loadLightTheme, saveAppearance, saveDarkTheme, saveLightTheme, LETTER_SPACING_KEY,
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

test('tmuxtogo keeps the old colours (it was called classic)', () => {
  const t = xtermTheme('tmuxtogo');
  assert.equal(t.background, '#000000');
  assert.equal(t.foreground, '#eaeaea');
});

test('classic is green on black with a full palette', () => {
  const t = xtermTheme('classic');
  assert.equal(t.background, '#000000');
  assert.equal(t.foreground, '#33ff66');
  assert.equal(t.cursor, '#33ff66');
  for (const k of ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightWhite']) {
    assert.match(t[k], /^#[0-9a-f]{6}$/, k);
  }
  // the ANSI colours are distinct from each other and the foreground reads on black
  const cols = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'].map((k) => t[k]);
  assert.equal(new Set(cols).size, cols.length);
  assert.ok(luminance(t.foreground) > 0.5);
  assert.ok(luminance(t.brightBlack) > 0.15, 'dim text stays readable');
});

test('groups: dark soft/tmuxtogo/classic/powershell, light light/cream/linen/parchment; defaults soft and cream', () => {
  assert.deepEqual(DARK_THEMES, ['soft', 'tmuxtogo', 'classic', 'powershell']);
  assert.deepEqual(LIGHT_THEMES, ['light', 'cream', 'linen', 'parchment']);
  assert.equal(DARK_THEME_DEFAULT, 'soft');
  assert.equal(LIGHT_THEME_DEFAULT, 'cream');
  for (const n of DARK_THEMES) assert.equal(isDarkBackground(THEMES[n].xterm.background), true, n);
  for (const n of LIGHT_THEMES) assert.equal(isDarkBackground(THEMES[n].xterm.background), false, n);
  // light and cream are the two lightest
  const lum = (n) => luminance(THEMES[n].xterm.background);
  assert.deepEqual(LIGHT_THEMES.slice().sort((a, b) => lum(b) - lum(a)).slice(0, 2), ['light', 'cream']);
});

test('resolveGroup / resolveTheme: appearance, OS and host', () => {
  assert.equal(APPEARANCE_DEFAULT, 'system');
  assert.deepEqual(APPEARANCES, ['system', 'dark', 'light']);
  assert.equal(resolveGroup({ appearance: 'system', systemDark: true }), 'dark');
  assert.equal(resolveGroup({ appearance: 'system', systemDark: false }), 'light');
  assert.equal(resolveGroup({ appearance: 'dark', systemDark: false }), 'dark');
  assert.equal(resolveGroup({ appearance: 'light', systemDark: true }), 'light');
  assert.equal(resolveGroup({ appearance: 'bogus', systemDark: false }), 'light', 'unknown = Follow OS');
  assert.equal(resolveGroup({ appearance: 'dark', systemDark: true, host: 'light' }), 'light', 'a host wins');
  assert.equal(resolveGroup({ appearance: 'light', host: 'nope', systemDark: true }), 'light');
  assert.equal(resolveTheme({ appearance: 'system', systemDark: false, darkTheme: 'classic', lightTheme: 'linen' }), 'linen');
  assert.equal(resolveTheme({ appearance: 'system', systemDark: true, darkTheme: 'classic', lightTheme: 'linen' }), 'classic');
  assert.equal(resolveTheme({ systemDark: false }), 'cream');
  assert.equal(resolveTheme({ systemDark: true }), 'soft');
  assert.equal(resolveTheme({ appearance: 'light', darkTheme: 'cream', lightTheme: 'soft' }), 'cream', 'a theme of the wrong group is the group default');
});

test('loadTheme is the effective theme: live OS and host changes, storage of the three values', () => {
  const s = mem();
  try {
    setSystemDark(true); assert.equal(loadTheme(s), 'soft');
    setSystemDark(false); assert.equal(loadTheme(s), 'cream');
    saveLightTheme('parchment', s); assert.equal(loadTheme(s), 'parchment');
    saveDarkTheme('classic', s); assert.equal(loadTheme(s), 'parchment');
    saveAppearance('dark', s); assert.equal(loadTheme(s), 'classic');
    assert.equal(s.m.get(APPEARANCE_KEY), 'dark');
    setHostAppearance('light'); assert.equal(loadTheme(s), 'parchment', 'host appearance wins');
    setHostAppearance(null); assert.equal(loadTheme(s), 'classic');
    saveAppearance('system', s); assert.equal(s.m.has(APPEARANCE_KEY), false, 'the default is not stored');
    saveDarkTheme('soft', s); assert.equal(s.m.has(DARK_THEME_KEY), false);
    saveLightTheme('cream', s); assert.equal(s.m.has(LIGHT_THEME_KEY), false);
    saveTheme('linen', s); assert.equal(s.m.get(LIGHT_THEME_KEY), 'linen', 'saveTheme files a theme under its group');
    saveTheme('tmuxtogo', s); assert.equal(s.m.get(DARK_THEME_KEY), 'tmuxtogo');
    assert.equal(saveDarkTheme('linen', s), 'soft', 'a light theme is not a dark pick');
  } finally { setSystemDark(null); setHostAppearance(null); }
});

test('migration: the legacy single theme splits into darkTheme / lightTheme, appearance untouched', () => {
  assert.deepEqual(splitLegacyTheme('classic'), { dark: 'tmuxtogo' });
  assert.deepEqual(splitLegacyTheme('soft'), { dark: 'soft' });
  assert.deepEqual(splitLegacyTheme('cream'), { light: 'cream' });
  assert.deepEqual(splitLegacyTheme('nope'), {});
  assert.deepEqual(splitLegacyTheme(null), {});
  const legacy = (v) => { const s = mem(); s.setItem(THEME_KEY, v); return s; };
  let s = legacy('classic');
  assert.equal(loadDarkTheme(s), 'tmuxtogo'); assert.equal(loadLightTheme(s), 'cream'); assert.equal(loadAppearance(s), 'system');
  s = legacy('parchment');
  assert.equal(loadLightTheme(s), 'parchment'); assert.equal(loadDarkTheme(s), 'soft'); assert.equal(loadAppearance(s), 'system', 'not forced');
  s = legacy('soft');
  assert.equal(loadDarkTheme(s), 'soft');
  // the first save settles it: the other group keeps the migrated value, the old key goes
  s = legacy('classic');
  saveLightTheme('linen', s);
  assert.equal(s.m.has(THEME_KEY), false);
  assert.equal(s.m.get(DARK_THEME_KEY), 'tmuxtogo');
  assert.equal(s.m.get(LIGHT_THEME_KEY), 'linen');
  assert.equal(s.m.has(APPEARANCE_KEY), false);
  s = legacy('linen');
  saveDarkTheme('soft', s);   // picking the default must not bring the old value back
  assert.equal(s.m.has(THEME_KEY), false);
  assert.equal(loadLightTheme(s), 'linen'); assert.equal(loadDarkTheme(s), 'soft');
  // the new key wins over a stale legacy one
  s = legacy('classic'); s.setItem(DARK_THEME_KEY, 'classic');
  assert.equal(loadDarkTheme(s), 'classic', 'a saved new classic is the green one');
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
  saveTheme('classic', s); assert.equal(s.m.get(DARK_THEME_KEY), 'classic'); assert.equal(loadTheme(s), 'classic');
  saveTheme('soft', s); assert.equal(s.m.has(DARK_THEME_KEY), false); assert.equal(loadTheme(s), 'soft');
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
  assert.equal(saveTheme('classic', bad), 'soft');
  assert.deepEqual(lookOptions({ storage: bad }), {
    theme: xtermTheme('soft'), minimumContrastRatio: 1, fontWeight: '400', fontWeightBold: '700', letterSpacing: 0,
  });
});

test('lookOptions reflects the stored picks', () => {
  const s = mem();
  saveTheme('tmuxtogo', s); saveWeight('light', s); saveSpacing(0.5, s);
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
  saveAppearance('light', s);
  for (const t of LIGHT_THEMES) {
    saveLightTheme(t, s);
    assert.equal(lookOptions({ storage: s }).minimumContrastRatio, 4.5, t);
  }
  saveAppearance('dark', s);
  for (const t of DARK_THEMES) {
    saveDarkTheme(t, s);
    assert.equal(lookOptions({ storage: s }).minimumContrastRatio, 1, t);
  }
});

test('chrome: soft and light map the navy bar; classic sets nothing, so the originals draw', () => {
  const props = {};
  const root = { dataset: {}, style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } } };
  applyChromeCss('soft', root);
  assert.equal(props['--ttg-c-16213e'], '#2a2826');
  assert.equal(props['--ttg-c-4a9eff'], CHROME.soft['4a9eff']);
  applyChromeCss('light', root);
  assert.equal(props['--ttg-c-16213e'], '#e6e4de');
  assert.equal(props['--ttg-c-ffffff'], '#1f1e1d');
  applyChromeCss('linen', root);
  assert.equal(props['--ttg-c-16213e'], '#e5dccb');
  assert.equal(props['--ttg-c-0b1020'], THEMES.linen.xterm.background);
  assert.equal(props['--ttg-c-4a9eff'], CHROME.light['4a9eff'], 'linen keeps light\'s amber highlight');
  applyChromeCss('classic', root);
  assert.equal(props['--ttg-c-16213e'], CHROME.classic['16213e'], 'classic has a green chrome of its own');
  assert.match(props['--ttg-c-4a9eff'], /^#[0-9a-f]{6}$/);
  const hi = props['--ttg-c-4a9eff'];
  assert.ok(parseInt(hi.slice(3, 5), 16) > parseInt(hi.slice(1, 3), 16) && parseInt(hi.slice(3, 5), 16) > parseInt(hi.slice(5, 7), 16), 'the highlight is green: ' + hi);
  applyChromeCss('tmuxtogo', root);
  assert.deepEqual(Object.keys(props).filter((k) => k.startsWith('--ttg-c-')), []);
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
  const darkOnes = DARK_THEMES;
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
    assert.equal(e.chrome.bar, vars['--ttg-c-16213e'] || '#16213e', n);
    assert.equal(e.chrome.barEdge, vars['--ttg-c-0f3460'] || '#0f3460', n);
    assert.equal(e.chrome.accent, vars['--ttg-c-e94560'] || '#e94560', n);
    assert.equal(e.chrome.tabText, vars['--ttg-c-dddddd'] || '#dddddd', n);
  }
});

test('luminance and isDarkBackground follow WCAG', () => {
  assert.equal(luminance('#000000'), 0);
  assert.equal(luminance('#ffffff'), 1);
  assert.equal(isDarkBackground('#000000'), true);
  assert.equal(isDarkBackground('#ffffff'), false);
  assert.equal(chromeColor('tmuxtogo', 'e94560'), '#e94560');
  assert.equal(chromeColor('light', '16213e'), CHROME.light['16213e']);
});

// ---- light-theme greys and dim text ------------------------------------------------

import { DIM_ALPHA_LIGHT } from '../resources/js/term-theme.js';

const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// The colour of text drawn at `alpha` over `bg`, as '#rrggbb'.
const blend = (fg, bg, alpha) => '#' + hexRgb(fg).map((c, i) => Math.round(c * alpha + hexRgb(bg)[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('');

test('light themes: the grey palette entries are readable but clearly lighter than the foreground', () => {
  for (const n of LIGHT_THEMES) {
    const x = THEMES[n].xterm;
    for (const k of ['white', 'brightBlack']) {
      const r = contrast(x[k], x.background);
      assert.ok(r >= 4.8 && r <= 7.5, `${n} ${k} ${x[k]} is ${r.toFixed(2)}:1`);
    }
    assert.ok(contrast(x.foreground, x.background) > contrast(x.brightBlack, x.background) + 3, `${n} foreground stays distinct`);
  }
});

test('light themes: dim text (default colour and palette greys) reads at 4.5:1 or more', () => {
  for (const n of LIGHT_THEMES) {
    const x = THEMES[n].xterm;
    for (const k of ['foreground', 'black']) {
      const eff = blend(x[k], x.background, DIM_ALPHA_LIGHT);
      assert.ok(contrast(eff, x.background) >= 4.5, `${n} dim ${k} is ${contrast(eff, x.background).toFixed(2)}:1`);
    }
  }
});

test('applyThemeCss marks light themes and publishes the palette for dim text', () => {
  const props = {};
  const root = { dataset: {}, style: { setProperty: (k, v) => { props[k] = v; }, removeProperty() {} } };
  applyThemeCss('cream', root);
  assert.equal('termLight' in root.dataset, true);
  assert.equal(props['--term-dim-alpha'], String(DIM_ALPHA_LIGHT));
  assert.equal(props['--term-ansi-8'], THEMES.cream.xterm.brightBlack);
  applyThemeCss('soft', root);
  assert.equal('termLight' in root.dataset, false);
});

// ---- PowerShell (item 262) ------------------------------------------------------

const PALETTE = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];

test('every theme but tmuxtogo (xterm\'s stock palette) defines the terminal colours and all 16 ANSI colours', () => {
  for (const n of THEME_ORDER) {
    const x = THEMES[n].xterm;
    for (const k of ['background', 'foreground', 'cursor', 'selectionBackground']) assert.ok(x[k], `${n} ${k}`);
    if (n === 'tmuxtogo') continue;
    for (const k of ['cursorAccent', ...PALETTE]) assert.match(x[k], /^#[0-9a-f]{6}$/, `${n} ${k}`);
  }
});

test('powershell: the classic console\'s navy, a dark theme listed after the other dark ones', () => {
  const t = xtermTheme('powershell');
  assert.equal(THEMES.powershell.name, 'PowerShell');
  assert.equal(THEMES.powershell.group, 'dark');
  assert.equal(t.background, '#012456');
  assert.equal(t.foreground, '#eeedf0');
  assert.equal(t.cursorAccent, t.background);
  assert.equal(DARK_THEMES.at(-1), 'powershell');
  assert.equal(isDarkBackground(t.background), true);
  assert.equal(themeEcho('powershell').dark, true);
  // Campbell's colours that read on navy are kept as they are.
  for (const [k, v] of Object.entries({ yellow: '#c19c00', cyan: '#3a96dd', white: '#cccccc', brightGreen: '#16c60c',
    brightYellow: '#f9f1a5', brightCyan: '#61d6d6', brightWhite: '#f2f2f2', black: '#0c0c0c' })) assert.equal(t[k], v, k);
});

// Contrast of text colours on the theme background. WCAG 4.5:1 for every colour an app
// writes text in. Documented exceptions: `black` (a background colour, and the text on
// light fills, never text on the terminal background) in every dark theme. Themes from
// before item 262 that are under 4.5 on some colours are listed with the floor they keep
// so they cannot get worse; new themes must meet 4.5.
const TEXT_KEYS = ['foreground', ...PALETTE.filter((k) => k !== 'black')];
const KNOWN_LOW = {
  // soft and classic are tuned by eye for a dark grey / black page; their dims sit lower.
  soft: { brightBlack: 3.1 },
  classic: { brightBlack: 4.2 },
};

test('powershell: every text colour reads at 4.5:1 or more on the navy background', () => {
  const x = THEMES.powershell.xterm;
  for (const k of TEXT_KEYS) {
    const r = contrast(x[k], x.background);
    assert.ok(r >= 4.5, `powershell ${k} ${x[k]} is ${r.toFixed(2)}:1`);
  }
  // the lifted pairs stay ordered: a bright colour is lighter than its normal one
  for (const k of ['red', 'green', 'blue', 'magenta', 'cyan', 'white']) {
    const b = 'bright' + k[0].toUpperCase() + k.slice(1);
    assert.ok(luminance(x[b]) > luminance(x[k]), `${b} is lighter than ${k}`);
  }
});

test('dark themes: text colours on the background meet 4.5:1, except the documented ones', () => {
  for (const n of DARK_THEMES) {
    if (n === 'tmuxtogo') continue;   // xterm's stock palette, by design unchanged
    const x = THEMES[n].xterm;
    for (const k of TEXT_KEYS) {
      const floor = KNOWN_LOW[n]?.[k] ?? 4.5;
      const r = contrast(x[k], x.background);
      assert.ok(r >= floor, `${n} ${k} ${x[k]} is ${r.toFixed(2)}:1 (needs ${floor})`);
    }
  }
});

test('powershell chrome: navy bars a step lighter than the terminal, gold highlight, readable tabs and accent', () => {
  const m = CHROME.powershell;
  assert.deepEqual(Object.keys(m).sort(), Object.keys(CHROME.soft).sort(), 'maps every colour soft maps');
  const bg = THEMES.powershell.xterm.background;
  const bar = m['16213e'];
  const [r, g, b] = hexRgb(bar);
  assert.ok(b > g && g > r, 'the bar is navy: ' + bar);
  assert.ok(luminance(bar) > luminance(bg) && contrast(bar, bg) < 1.5, 'a step lighter than the terminal: ' + bar);
  const [hr, hg, hb] = hexRgb(m['4a9eff']);
  assert.ok(hr > hb && hg > hb, 'the highlight is gold: ' + m['4a9eff']);
  assert.ok(contrast(m['4a9eff'], bar) >= 3, 'the highlight reads on the bar');
  assert.ok(contrast('#dddddd', m['1a1a2e']) >= 4.5, 'tab text on a tab');
  // The accent is both a fill under white text (active window row) and heading text on the
  // bars (Sessions, Windows): the original #e94560 carries white at 3.6:1.
  assert.ok(contrast('#ffffff', m['e94560']) >= 3.6, 'white text on the accent');
  assert.ok(contrast(m['e94560'], bar) >= 3, 'the accent as heading text on the bar');
  // The highlight is a fill under white text too (the active session tab), at soft's level.
  assert.ok(contrast('#ffffff', m['4a9eff']) >= contrast('#ffffff', CHROME.soft['4a9eff']) - 0.05, 'white text on the highlight');
  assert.equal(m['e8eefc'], THEMES.powershell.xterm.foreground);
  // light text entries stay light, so text on the bars reads
  for (const k of ['c7d1e8', 'cfd8f0', 'dfe6f5', '9fb0d8']) assert.ok(contrast(m[k], bar) >= 4.5, `${k} ${m[k]} on the bar`);
  const props = {};
  applyChromeCss('powershell', { style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } } });
  assert.equal(props['--ttg-c-16213e'], bar);
});

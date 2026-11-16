// Terminal look — colour theme, glyph weight and letter spacing.
//
// Per-BROWSER, like the text size (font-size.js) and the face (font-family.js):
// how text reads depends on the screen in front of you. A Light weight that looks
// crisp on a phone's retina screen can look thin on an ordinary monitor, so one
// shared setting would be wrong on one of them.
//
// Themes:
//   soft    — warm off-white on a warm dark grey with a toned-down palette. The
//             default: pure white on pure black is the harshest pairing there is.
//   light   — dark text on warm paper. Apps that use the 16-colour palette follow
//             it; apps that paint fixed 24-bit colours do not, so fixed text colours
//             are pushed to a readable contrast (xterm minimumContrastRatio).
//   classic — the old look: #eaeaea on #000000 with xterm's stock palette.
//
// Dependency-free so it is unit-tested under node (test/term-theme.test.mjs).

export const THEME_KEY = 'webtmux-theme';
export const FONT_WEIGHT_KEY = 'webtmux-font-weight';
export const LETTER_SPACING_KEY = 'webtmux-letter-spacing';

export const THEME_DEFAULT = 'soft';

export const THEMES = {
  soft: {
    name: 'Soft',
    hint: 'warm off-white on dark grey, muted colours',
    xterm: {
      background: '#1f1e1d',
      foreground: '#e3e0d8',
      cursor: '#e3e0d8',
      cursorAccent: '#1f1e1d',
      selectionBackground: 'rgba(227, 224, 216, 0.28)',
      black: '#2e2c2a',
      red: '#d77c6f',
      green: '#9fbf7f',
      yellow: '#d9b871',
      blue: '#7fa2c9',
      magenta: '#c28fb8',
      cyan: '#7fbcb5',
      white: '#cfcac0',
      brightBlack: '#6f6b63',
      brightRed: '#e8907f',
      brightGreen: '#b5d394',
      brightYellow: '#e8cb8a',
      brightBlue: '#96b7dc',
      brightMagenta: '#d6a5cc',
      brightCyan: '#95d1ca',
      brightWhite: '#f2eee6',
    },
  },
  light: {
    name: 'Light',
    hint: 'dark text on warm paper; apps with their own fixed colours may clash',
    // Text an app paints in a fixed colour (24-bit, or "white" meant for a dark
    // background) is darkened until it reads against the paper. It cannot fix a
    // fixed BACKGROUND an app paints (a dark diff band stays dark).
    minimumContrastRatio: 4.5,
    xterm: {
      background: '#f7f5f0',
      foreground: '#2b2a27',
      cursor: '#2b2a27',
      cursorAccent: '#f7f5f0',
      selectionBackground: 'rgba(43, 42, 39, 0.18)',
      black: '#2b2a27',
      red: '#b5483a',
      green: '#4f7a32',
      yellow: '#8a6a10',
      blue: '#3a5f8f',
      magenta: '#8a4f80',
      cyan: '#2f7a73',
      white: '#8f8a80',
      brightBlack: '#77736b',
      brightRed: '#c65a4b',
      brightGreen: '#5f8f3f',
      brightYellow: '#a07c1a',
      brightBlue: '#4a72a8',
      brightMagenta: '#a0609a',
      brightCyan: '#3a8f87',
      brightWhite: '#1f1e1d',
    },
  },
  classic: {
    name: 'Classic',
    hint: 'light grey on black, standard colours',
    xterm: {
      background: '#000000',
      foreground: '#eaeaea',
      cursor: '#f0f0f0',
      selectionBackground: 'rgba(255, 255, 255, 0.3)',
    },
  },
};

export const THEME_ORDER = ['soft', 'light', 'classic'];

export function normalizeTheme(v) {
  return typeof v === 'string' && Object.hasOwn(THEMES, v) ? v : THEME_DEFAULT;
}

// The xterm `theme` option for a theme name. A reader is read-only and hides its
// cursor by drawing it in the background colour.
export function xtermTheme(name, { hideCursor = false } = {}) {
  const t = { ...THEMES[normalizeTheme(name)].xterm };
  if (hideCursor) t.cursor = t.background;
  return t;
}

// Weight of ordinary text. Bold stays bold either way.
export const WEIGHTS = { regular: '400', light: '300' };
export const WEIGHT_DEFAULT = 'regular';
export function normalizeWeight(v) {
  return typeof v === 'string' && Object.hasOwn(WEIGHTS, v) ? v : WEIGHT_DEFAULT;
}

// Extra space between characters, in CSS px, added to every cell. Half-pixel
// steps; xterm draws the cell that much wider, so more spacing = fewer columns.
export const SPACING_MIN = 0;
export const SPACING_MAX = 2;
export const SPACING_STEP = 0.5;
export const SPACING_DEFAULT = 0;
export function clampSpacing(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return SPACING_DEFAULT;
  const snapped = Math.round(v / SPACING_STEP) * SPACING_STEP;
  return Math.min(SPACING_MAX, Math.max(SPACING_MIN, snapped));
}

function load(storage, key) {
  try { return storage?.getItem(key) ?? null; } catch (e) { return null; }
}
function save(storage, key, value, isDefault) {
  try {
    if (isDefault) storage?.removeItem(key);
    else storage?.setItem(key, String(value));
  } catch (e) {}
}

export function loadTheme(storage = globalThis.localStorage) {
  return normalizeTheme(load(storage, THEME_KEY));
}
export function saveTheme(name, storage = globalThis.localStorage) {
  const t = normalizeTheme(name);
  save(storage, THEME_KEY, t, t === THEME_DEFAULT);
  return t;
}

export function loadWeight(storage = globalThis.localStorage) {
  return normalizeWeight(load(storage, FONT_WEIGHT_KEY));
}
export function saveWeight(w, storage = globalThis.localStorage) {
  const v = normalizeWeight(w);
  save(storage, FONT_WEIGHT_KEY, v, v === WEIGHT_DEFAULT);
  return v;
}

export function loadSpacing(storage = globalThis.localStorage) {
  const raw = load(storage, LETTER_SPACING_KEY);
  return raw == null ? SPACING_DEFAULT : clampSpacing(raw);
}
export function saveSpacing(n, storage = globalThis.localStorage) {
  const v = clampSpacing(n);
  save(storage, LETTER_SPACING_KEY, v, v === SPACING_DEFAULT);
  return v;
}

// Everything a Terminal constructor needs from this module, for the current pick.
export function lookOptions({ hideCursor = false, storage = globalThis.localStorage } = {}) {
  const name = loadTheme(storage);
  return {
    theme: xtermTheme(name, { hideCursor }),
    minimumContrastRatio: THEMES[name].minimumContrastRatio ?? 1,
    fontWeight: WEIGHTS[loadWeight(storage)],
    fontWeightBold: '700',
    letterSpacing: loadSpacing(storage),
  };
}

// The page around the terminals (pane backgrounds, the plain-text previews)
// follows the theme through two CSS custom properties.
export function applyThemeCss(name, root = globalThis.document?.documentElement) {
  if (!root?.style) return;
  const t = THEMES[normalizeTheme(name)].xterm;
  root.style.setProperty('--term-bg', t.background);
  root.style.setProperty('--term-fg', t.foreground);
  root.dataset.termTheme = normalizeTheme(name);
  applyChromeCss(name, root);
}

// ---- page chrome (toolbar, sidebar, menus, popups) -----------------------------
// Every colour the UI components use is written `var(--wt-c-<hex>, #<hex>)` (and
// `rgba(var(--wt-c-<hex>-rgb, r, g, b), a)` for the few with alpha), so with
// nothing set they draw exactly as they always have: that is Classic. A theme
// maps original colours to its own. The maps were derived by rule from a mockup:
//   soft  — navy / blue-grey become warm greys at the same lightness, the blue
//           highlight becomes amber, status colours (red, green, copy-mode amber)
//           stay as they are;
//   light — navy / blue-grey and neutral greys are inverted to light warm greys
//           (dark text, light surfaces), the highlight is a dark amber, status
//           fills keep their hue, and their dark tints / light text are inverted.
// A colour a theme does not list keeps its original value.
export const CHROME = {
  soft: {
    '040712-rgb': '11, 11, 11', '05070f': '#0a0a0a', '060a16-rgb': '15, 14, 13',
    '090d1c-rgb': '20, 19, 17', '0a0c18-rgb': '18, 17, 16', '0b0f1c': '#151412',
    '0b1020': '#242220', '0b1a30': '#201e1b', '0d1c33': '#23201d', '0e1220': '#191715',
    '0e1220-rgb': '25, 23, 21', '0e1526': '#1c1a18', '0f3460': '#46423c',
    '0f3460-rgb': '70, 66, 60', '10142a': '#1f1d1b', '11172b': '#201e1c', '111a33': '#25221f',
    '12131f': '#1a1917', '141c36-rgb': '40, 37, 34', '14233f': '#3a3732', '14315a': '#3b3833',
    '16213e': '#2a2826', '1a1a2e': '#32302c', '1a3a5c': '#403c36', '1d3157': '#3f3b35',
    '22345c': '#44403a', '2a2f3f': '#3a3732', '2c4f86': '#8a8175', '2c5a94': '#8a8175',
    '3a4f78': '#8a8175', '4a5a78': '#8a8175', '4a7fd0': '#d8a264', '4a9eff': '#c27a34',
    '4a9eff-rgb': '194, 122, 52', '4fd6ff': '#e5ab69', '4fd6ff-rgb': '229, 171, 105',
    '5a6a8a': '#8a8175', '5b6690': '#8a8175', '666666': '#808080', '6a7a9e': '#8e867a',
    '6b7690': '#8f8a80', '6b7899': '#8c8478', '6b7ba8': '#938b80', '6ba8ff': '#e1b889',
    '6ba8ff-rgb': '225, 184, 137', '6cb6ff': '#e2b889', '6f7fa5': '#938c81',
    '6f7fa8': '#9a948a', '6f84a8': '#958d82', '7cc0ff': '#e5c096',
    '7cc0ff-rgb': '229, 192, 150', '7e8db0': '#9f988f', '7f8bb5': '#a29b92',
    '7f8db0': '#a0998f', '8aa4cc': '#b2aca4', '8b96b4': '#a7a198', '8fa0c4': '#b0aba3',
    '8fa3c8': '#b2ada5', '99aabb': '#b1aba3', '9aa3b8': '#b0aaa2', '9aa4bf': '#b3aea6',
    '9fb0d8': '#c1bcb6', '9fb2d6': '#c0bbb5', '9fb4dc': '#c3beb8', '9fc4ff': '#e3c39c',
    'a0bef5-rgb': '234, 205, 171', 'b8c0d8': '#ccc9c4', 'b8f1ff': '#f4ddc3',
    'b9c4dc': '#cfcbc6', 'bdeeff': '#e1dedb', 'c7d1e8': '#dbd8d4', 'c8d3ea': '#dcdad6',
    'c8d4ee': '#dedbd8', 'c9d4e8': '#dcd9d5', 'c9d6ee': '#dedcd9', 'cfd8f0': '#e2e0dd',
    'cfd8ff': '#e9e7e5', 'cfe0ff': '#e9e7e5', 'cfe3ff': '#e9e7e5', 'd6ddf5': '#e8e6e3',
    'dfe6f5': '#eceae8', 'e2e9fb': '#f0efed', 'e8eefc': '#e3e0d8', 'eaf0ff': '#f5f5f4',
  },
  light: {
    '000000': '#f8f7f7', '040712-rgb': '239, 238, 238', '05070f': '#efefee',
    '060a16-rgb': '236, 236, 235', '090d1c-rgb': '234, 232, 230',
    '0a0c18-rgb': '235, 233, 231', '0b0f1c': '#e9e7e5', '0b1020': '#f7f5f0',
    '0b1a30': '#e1dfdc', '0d1c33': '#dfddda', '0e1220': '#e6e4e2',
    '0e1220-rgb': '230, 228, 226', '0e1526': '#e4e2df', '0f3460': '#c9c4ba',
    '0f3460-rgb': '201, 196, 186', '10142a': '#e2dfdc', '103524': '#c7eedc',
    '11172b': '#e1dfdc', '111a33': '#dedbd8', '12131f': '#e5e3e1',
    '141c36-rgb': '219, 217, 213', '14233f': '#e9e6df', '14315a': '#cdcac5',
    '16213e': '#e4e1da', '1a1a2e': '#f1efea', '1a3a5c': '#cac7c1', '1d3157': '#cbc7c2',
    '1f1e1d': '#dfdedd', '1f6b45': '#99e2bd', '22345c': '#c7c3be', '241b0d': '#f0e6d6',
    '2a1902': '#f8e8d1', '2a1a20': '#e3d2d9', '2a2f3f': '#d6d2ca', '2c4f86': '#6e675e',
    '2c5a94': '#6e675e', '2ecc71': '#208d4e', '33260f': '#efe1c8', '37d17a': '#208d50',
    '3a1420': '#eac3cf', '3a2a14': '#eadac3', '3a4f78': '#6e675e', '4a5a78': '#6e675e',
    '4a7fd0': '#cc7533', '4a9eff': '#b8692e', '4a9eff-rgb': '184, 105, 46',
    '4fd6ff': '#bd6928', '4fd6ff-rgb': '189, 105, 40', '55aa77': '#3a7451',
    '57d9a3': '#208d60', '5a6a8a': '#6e675e', '5b6690': '#6e675e', '5be39a': '#1a9352',
    '666666': '#696763', '6a7a9e': '#6e675e', '6b7690': '#5f5b54', '6b7899': '#6e675e',
    '6b7ba8': '#6e675e', '6ba8ff': '#985826', '6ba8ff-rgb': '152, 88, 38', '6cb6ff': '#985726',
    '6ee7a8': '#1a9354', '6f7fa5': '#6e675e', '6f7fa8': '#5f5b54', '6f84a8': '#6e675e',
    '7a4a12': '#eec08b', '7cc0ff': '#8d5123', '7cc0ff-rgb': '141, 81, 35', '7e8db0': '#6e675e',
    '7f8bb5': '#6e675e', '7f8db0': '#6e675e', '888888': '#696763', '8aa4cc': '#6e675e',
    '8b96b4': '#6e675e', '8fa0c4': '#6e675e', '8fa3c8': '#6e675e', '8fd18f': '#327b32',
    '8fe3b5': '#238b52', '99aabb': '#6e675e', '9aa3b8': '#6e675e', '9aa4bf': '#6e675e',
    '9fb0d8': '#615b53', '9fb2d6': '#625c53', '9fb4dc': '#5f5951', '9fc4ff': '#8a5a2b',
    '9fe3bd': '#2f7a4f', 'a0bef5-rgb': '124, 71, 31', 'aaaaaa': '#696763', 'b8c0d8': '#565049',
    'b8f1ff': '#bd6928', 'b9c4dc': '#534e47', 'bdeeff': '#423e38', 'c7d1e8': '#48433d',
    'c8d3ea': '#46423c', 'c8d4ee': '#44403a', 'c9d4e8': '#47423c', 'c9d6ee': '#44403a',
    'cccccc': '#3b3a36', 'cfd8f0': '#403c37', 'cfd8ff': '#3a3631', 'cfe0ff': '#3a3631',
    'cfe3ff': '#3a3631', 'd6ddf5': '#3b3732', 'dddddd': '#403e3c', 'dfe6f5': '#37332f',
    'e2e9fb': '#33302b', 'e3e0d8': '#474233', 'e8eefc': '#2b2a27', 'eaf0ff': '#2d2b27',
    'f3a7b4': '#841326', 'ff8fa3': '#8c142a', 'ff9db0': '#821328', 'ffb4b4': '#711010',
    'ffc9a3': '#7e3e12', 'ffd7de': '#570c1a', 'ffe7b0': '#745611', 'fff3d1': '#5c470d',
    'ffffff': '#1f1e1d',
  },
};

const CHROME_KEYS = [...new Set(Object.values(CHROME).flatMap((m) => Object.keys(m)))];

export function applyChromeCss(name, root = globalThis.document?.documentElement) {
  if (!root?.style) return;
  const map = CHROME[normalizeTheme(name)] || {};
  for (const k of CHROME_KEYS) {
    if (map[k]) root.style.setProperty(`--wt-c-${k}`, map[k]);
    else root.style.removeProperty(`--wt-c-${k}`);
  }
}

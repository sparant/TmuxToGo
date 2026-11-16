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
}

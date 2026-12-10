// Terminal look — colour theme, glyph weight and letter spacing.
//
// Part of the VIEW PROFILE (the `look` section, through look-storage.js), like the
// text size (font-size.js) and the face (font-family.js). The profile is per platform,
// which is the granularity at which a Light weight that looks crisp on a phone's retina
// screen differs from an ordinary monitor; a second screen of the same platform that
// wants a different look uses its own profile name.
//
// Themes:
//   soft    — warm off-white on a warm dark grey with a toned-down palette. The
//             default: pure white on pure black is the harshest pairing there is.
//   light   — dark text on neutral off-white (like the Claude app's light mode). Apps that use the 16-colour palette follow
//             it; apps that paint fixed 24-bit colours do not, so fixed text colours
//             are pushed to a readable contrast (xterm minimumContrastRatio).
//   cream / linen / parchment — Light made warmer, in three strengths: cream is
//             barely tinted, linen is sand panels with brown-black text and still
//             reads as white, parchment is sepia.
//   tmuxtogo — the old look (called classic until 2026-11-19): #eaeaea on #000000 with
//             xterm's stock palette.
//   classic — a green-screen terminal: phosphor green #33ff66 on #000000.
//   powershell — the classic Windows console: #eeedf0 on navy #012456, the console's
//             own palette with the colours that vanish on navy lifted to 4.5:1.
//
// Themes are divided into two GROUPS, each with its own default:
//   dark  — soft (default), tmuxtogo, classic, powershell
//   light — light, cream (default: the second lightest), linen, parchment
// and an APPEARANCE picks the group: dark, light, or system (Follow OS, the default).
// The look section holds three values: appearance, darkTheme and lightTheme. The effective
// theme is the picked group's theme. A native host (the iPhone app) may send its own
// resolved appearance in the view profile (host-bridge.js `appearance`); that wins over
// this page's own appearance pick while the host sends it.
//
// MIGRATION of the single value older versions saved (key tmuxtogo-theme): a saved `classic`
// becomes darkTheme `tmuxtogo`; any other dark theme becomes darkTheme; a light theme
// becomes lightTheme. Appearance is NOT touched (it stays Follow OS). The old key is read
// as a fallback while the new ones are absent, and is dropped by the first save of any of
// the three values (settleLegacy).
//
// Dependency-free so it is unit-tested under node (test/term-theme.test.mjs).

import { lookStorage } from './look-storage.js';

// THEME_KEY is the legacy single value (migration only); the three below replace it.
export const THEME_KEY = 'tmuxtogo-theme';
export const APPEARANCE_KEY = 'tmuxtogo-appearance';
export const DARK_THEME_KEY = 'tmuxtogo-theme-dark';
export const LIGHT_THEME_KEY = 'tmuxtogo-theme-light';
export const FONT_WEIGHT_KEY = 'tmuxtogo-font-weight';
export const LETTER_SPACING_KEY = 'tmuxtogo-letter-spacing';

export const DARK_THEME_DEFAULT = 'soft';
export const LIGHT_THEME_DEFAULT = 'cream';
// The theme of a page that has been told nothing: the dark default.
export const THEME_DEFAULT = DARK_THEME_DEFAULT;

export const APPEARANCES = ['system', 'dark', 'light'];
export const APPEARANCE_DEFAULT = 'system';
export const APPEARANCE_LABELS = { system: 'Follow OS', dark: 'Always dark', light: 'Always light' };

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
    hint: 'neutral off-white, like the Claude app’s light mode; apps with their own fixed colours may clash',
    // Text an app paints in a fixed colour (24-bit, or "white" meant for a dark
    // background) is darkened until it reads against the paper. It cannot fix a
    // fixed BACKGROUND an app paints (a dark diff band stays dark).
    minimumContrastRatio: 4.5,
    xterm: {
      background: '#f9f9f7',
      foreground: '#1f1e1d',
      cursor: '#1f1e1d',
      cursorAccent: '#f9f9f7',
      selectionBackground: 'rgba(31, 30, 29, 0.14)',
      black: '#1f1e1d',
      red: '#b5483a',
      green: '#4f7a32',
      yellow: '#8a6a10',
      blue: '#3a5f8f',
      magenta: '#8a4f80',
      cyan: '#2f7a73',
      white: '#6b6964',
      brightBlack: '#625f5a',
      brightRed: '#c65a4b',
      brightGreen: '#5f8f3f',
      brightYellow: '#a07c1a',
      brightBlue: '#4a72a8',
      brightMagenta: '#a0609a',
      brightCyan: '#3a8f87',
      brightWhite: '#1f1e1d',
    },
  },

  cream: {
    name: 'Cream',
    hint: 'barely warm white, a touch creamier than Light',
    // Same recipe as Linen, less tinted.
    minimumContrastRatio: 4.5,
    xterm: {
      background: '#faf7f0',
      foreground: '#2f2b25',
      cursor: '#2f2b25',
      cursorAccent: '#faf7f0',
      selectionBackground: 'rgba(184, 105, 46, 0.22)',
      black: '#2f2b25',
      red: '#b0463a',
      green: '#56762f',
      yellow: '#8a6510',
      blue: '#3a5f86',
      magenta: '#87507a',
      cyan: '#2f756c',
      white: '#6e675e',
      brightBlack: '#645e54',
      brightRed: '#c25a48',
      brightGreen: '#678a3c',
      brightYellow: '#a07818',
      brightBlue: '#4a71a0',
      brightMagenta: '#9c6290',
      brightCyan: '#3a8a80',
      brightWhite: '#221f1a',
    },
  },  linen: {
    name: 'Linen',
    hint: 'warm off-white with sand panels and brown-black text',
    // Light, warmer: same palette roles as Light, browned text, slate blues,
    // sand panels. Still reads as white paper at a glance.
    minimumContrastRatio: 4.5,
    xterm: {
      background: '#f5efe3',
      foreground: '#352c22',
      cursor: '#352c22',
      cursorAccent: '#f5efe3',
      selectionBackground: 'rgba(184, 105, 46, 0.22)',
      black: '#352c22',
      red: '#b0463a',
      green: '#56762f',
      yellow: '#8a6510',
      blue: '#3b5c78',
      magenta: '#87507a',
      cyan: '#2f756c',
      white: '#6b6256',
      brightBlack: '#62594c',
      brightRed: '#c25a48',
      brightGreen: '#678a3c',
      brightYellow: '#a07818',
      brightBlue: '#4b6f90',
      brightMagenta: '#9c6290',
      brightCyan: '#3a8a80',
      brightWhite: '#261f17',
    },
  },  parchment: {
    name: 'Parchment',
    hint: 'sepia paper, like an old book',
    // Same recipe as Linen, more tinted.
    minimumContrastRatio: 4.5,
    xterm: {
      background: '#efe6d4',
      foreground: '#3b2f21',
      cursor: '#3b2f21',
      cursorAccent: '#efe6d4',
      selectionBackground: 'rgba(184, 105, 46, 0.22)',
      black: '#3b2f21',
      red: '#b0463a',
      green: '#56762f',
      yellow: '#8a6510',
      blue: '#3d5868',
      magenta: '#87507a',
      cyan: '#2f756c',
      white: '#675d4d',
      brightBlack: '#5e5442',
      brightRed: '#c25a48',
      brightGreen: '#678a3c',
      brightYellow: '#a07818',
      brightBlue: '#4d6b7e',
      brightMagenta: '#9c6290',
      brightCyan: '#3a8a80',
      brightWhite: '#2a2016',
    },
  },

  tmuxtogo: {
    name: 'TmuxToGo',
    hint: 'light grey on black, standard colours (the former Classic)',
    xterm: {
      background: '#000000',
      foreground: '#eaeaea',
      cursor: '#f0f0f0',
      selectionBackground: 'rgba(255, 255, 255, 0.3)',
    },
  },

  classic: {
    name: 'Classic',
    hint: 'green phosphor on black, like a green-screen terminal',
    // Foreground #33ff66 on #000000 (contrast about 14:1). The ANSI colours stay
    // distinguishable but are pulled toward green: red is a warm coral, yellow an amber
    // (so it is not confused with the text green), blue and magenta are lifted so they
    // read on black, cyan is a blue-green clearly different from the text colour. white
    // and brightWhite are green-tinted greys; black is a dark green-black and brightBlack
    // (dim output) a mid green-grey that still reads.
    xterm: {
      background: '#000000',
      foreground: '#33ff66',
      cursor: '#33ff66',
      cursorAccent: '#000000',
      selectionBackground: 'rgba(51, 255, 102, 0.28)',
      black: '#0a1f10',
      red: '#ff6b5e',
      green: '#33ff66',
      yellow: '#e6c84a',
      blue: '#5f9fff',
      magenta: '#d68cff',
      cyan: '#3fe0c4',
      white: '#b7d9bf',
      brightBlack: '#4f7a5a',
      brightRed: '#ff8f84',
      brightGreen: '#7dff9b',
      brightYellow: '#fbe170',
      brightBlue: '#8abaff',
      brightMagenta: '#e5aeff',
      brightCyan: '#79f0da',
      brightWhite: '#e8fff0',
    },
  },

  powershell: {
    name: 'PowerShell',
    hint: 'light text on navy blue, like the classic Windows console',
    // Background #012456 and foreground #eeedf0 are the classic console's. The ANSI
    // colours start from the Windows console's own (Campbell) palette; the ones that
    // vanish on navy are lifted, same hue, to at least 4.5:1 on the background (the
    // unit test checks it): red #c50f1f -> #f25563, green #13a10e -> #16a811,
    // blue #0037da -> #5d86ff, magenta #881798 -> #d456e5, brightBlack #767676 ->
    // #8e8e8e, and the bright ones above them stay brighter (brightRed #ff8a92,
    // brightBlue #8fb0ff, brightMagenta #f08ef5). yellow, cyan, white and the other
    // brights are Campbell's. black stays #0c0c0c: it is a background colour (and the
    // text drawn on light fills), not text on navy.
    xterm: {
      background: '#012456',
      foreground: '#eeedf0',
      cursor: '#eeedf0',
      cursorAccent: '#012456',
      selectionBackground: 'rgba(238, 237, 240, 0.3)',
      black: '#0c0c0c',
      red: '#f25563',
      green: '#16a811',
      yellow: '#c19c00',
      blue: '#5d86ff',
      magenta: '#d456e5',
      cyan: '#3a96dd',
      white: '#cccccc',
      brightBlack: '#8e8e8e',
      brightRed: '#ff8a92',
      brightGreen: '#16c60c',
      brightYellow: '#f9f1a5',
      brightBlue: '#8fb0ff',
      brightMagenta: '#f08ef5',
      brightCyan: '#61d6d6',
      brightWhite: '#f2f2f2',
    },
  },
};

// Which group a theme belongs to; the order is the settings' order.
export const DARK_THEMES = ['soft', 'tmuxtogo', 'classic', 'powershell'];
export const LIGHT_THEMES = ['light', 'cream', 'linen', 'parchment'];
for (const n of DARK_THEMES) THEMES[n].group = 'dark';
for (const n of LIGHT_THEMES) THEMES[n].group = 'light';

export const THEME_ORDER = [...DARK_THEMES, ...LIGHT_THEMES];

export function normalizeTheme(v) {
  return typeof v === 'string' && Object.hasOwn(THEMES, v) ? v : THEME_DEFAULT;
}
export function normalizeAppearance(v) {
  return APPEARANCES.includes(v) ? v : APPEARANCE_DEFAULT;
}
// A theme of the dark group (else the dark default) / of the light group.
export function normalizeDarkTheme(v) {
  return typeof v === 'string' && DARK_THEMES.includes(v) ? v : DARK_THEME_DEFAULT;
}
export function normalizeLightTheme(v) {
  return typeof v === 'string' && LIGHT_THEMES.includes(v) ? v : LIGHT_THEME_DEFAULT;
}

// What the page does not store: whether the OS is dark (prefers-color-scheme, set live by
// the page) and the appearance a native host sent. null = not known / not sent.
const runtime = { systemDark: null, host: null };
export function setSystemDark(v) { runtime.systemDark = typeof v === 'boolean' ? v : null; }
export function setHostAppearance(v) { runtime.host = v === 'dark' || v === 'light' ? v : null; }
export function getHostAppearance() { return runtime.host; }
export function systemIsDark() {
  if (runtime.systemDark !== null) return runtime.systemDark;
  try {
    const mq = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    if (mq && typeof mq.matches === 'boolean') return mq.matches;
  } catch (e) { /* fall through */ }
  return true;   // nothing to ask: dark, as the page always was
}

// 'dark' or 'light': the host's appearance if it sent one, else the pick, else the OS.
export function resolveGroup({ appearance = APPEARANCE_DEFAULT, systemDark = true, host = null } = {}) {
  if (host === 'dark' || host === 'light') return host;
  const a = normalizeAppearance(appearance);
  if (a === 'dark' || a === 'light') return a;
  return systemDark ? 'dark' : 'light';
}
// The effective theme name from the three stored values.
export function resolveTheme({ appearance, darkTheme, lightTheme, systemDark = true, host = null } = {}) {
  return resolveGroup({ appearance, systemDark, host }) === 'light'
    ? normalizeLightTheme(lightTheme) : normalizeDarkTheme(darkTheme);
}

// The legacy single value split over the two groups: { dark?, light? }.
export function splitLegacyTheme(raw) {
  if (typeof raw !== 'string') return {};
  if (raw === 'classic') return { dark: 'tmuxtogo' };   // the old Classic is now TmuxToGo
  if (DARK_THEMES.includes(raw)) return { dark: raw };
  if (LIGHT_THEMES.includes(raw)) return { light: raw };
  return {};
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

// The stored values. darkTheme / lightTheme fall back to the legacy single value
// (splitLegacyTheme) while their own key is absent: the migration, as a pure read.
export function loadAppearance(storage = lookStorage) {
  return normalizeAppearance(load(storage, APPEARANCE_KEY));
}
export function loadDarkTheme(storage = lookStorage) {
  const own = load(storage, DARK_THEME_KEY);
  if (own != null) return normalizeDarkTheme(own);
  return normalizeDarkTheme(splitLegacyTheme(load(storage, THEME_KEY)).dark);
}
export function loadLightTheme(storage = lookStorage) {
  const own = load(storage, LIGHT_THEME_KEY);
  if (own != null) return normalizeLightTheme(own);
  return normalizeLightTheme(splitLegacyTheme(load(storage, THEME_KEY)).light);
}

// Writes the legacy value's meaning into the new keys and drops it, so a later pick of
// the default cannot make the old value reappear. Called before every save below.
function settleLegacy(storage) {
  const raw = load(storage, THEME_KEY);
  if (raw == null) return;
  const sp = splitLegacyTheme(raw);
  try {
    if (sp.dark && load(storage, DARK_THEME_KEY) == null && sp.dark !== DARK_THEME_DEFAULT) storage?.setItem(DARK_THEME_KEY, sp.dark);
    if (sp.light && load(storage, LIGHT_THEME_KEY) == null && sp.light !== LIGHT_THEME_DEFAULT) storage?.setItem(LIGHT_THEME_KEY, sp.light);
    storage?.removeItem(THEME_KEY);
  } catch (e) { /* best-effort */ }
}
export function saveAppearance(v, storage = lookStorage) {
  settleLegacy(storage);
  const a = normalizeAppearance(v);
  save(storage, APPEARANCE_KEY, a, a === APPEARANCE_DEFAULT);
  return a;
}
export function saveDarkTheme(name, storage = lookStorage) {
  settleLegacy(storage);
  const t = normalizeDarkTheme(name);
  save(storage, DARK_THEME_KEY, t, t === DARK_THEME_DEFAULT);
  return t;
}
export function saveLightTheme(name, storage = lookStorage) {
  settleLegacy(storage);
  const t = normalizeLightTheme(name);
  save(storage, LIGHT_THEME_KEY, t, t === LIGHT_THEME_DEFAULT);
  return t;
}

// The effective theme now: the group the appearance picks, that group's theme.
export function loadTheme(storage = lookStorage) {
  return resolveTheme({
    appearance: loadAppearance(storage),
    darkTheme: loadDarkTheme(storage),
    lightTheme: loadLightTheme(storage),
    systemDark: systemIsDark(),
    host: runtime.host,
  });
}
// Saves a theme as its group's theme (a dark theme is the dark pick, ...).
export function saveTheme(name, storage = lookStorage) {
  if (typeof name !== 'string' || !Object.hasOwn(THEMES, name)) return loadTheme(storage);
  if (THEMES[name].group === 'light') saveLightTheme(name, storage); else saveDarkTheme(name, storage);
  return loadTheme(storage);
}

export function loadWeight(storage = lookStorage) {
  return normalizeWeight(load(storage, FONT_WEIGHT_KEY));
}
export function saveWeight(w, storage = lookStorage) {
  const v = normalizeWeight(w);
  save(storage, FONT_WEIGHT_KEY, v, v === WEIGHT_DEFAULT);
  return v;
}

export function loadSpacing(storage = lookStorage) {
  const raw = load(storage, LETTER_SPACING_KEY);
  return raw == null ? SPACING_DEFAULT : clampSpacing(raw);
}
export function saveSpacing(n, storage = lookStorage) {
  const v = clampSpacing(n);
  save(storage, LETTER_SPACING_KEY, v, v === SPACING_DEFAULT);
  return v;
}

// Everything a Terminal constructor needs from this module, for the current pick.
export function lookOptions({ hideCursor = false, storage = lookStorage } = {}) {
  const name = loadTheme(storage);
  return {
    theme: xtermTheme(name, { hideCursor }),
    minimumContrastRatio: THEMES[name].minimumContrastRatio ?? 1,
    fontWeight: WEIGHTS[loadWeight(storage)],
    fontWeightBold: '700',
    letterSpacing: loadSpacing(storage),
  };
}

// Strength of dim text in light themes (xterm draws dim at 0.5 everywhere).
export const DIM_ALPHA_LIGHT = 0.75;

// The page around the terminals (pane backgrounds, the plain-text previews)
// follows the theme through two CSS custom properties.
export function applyThemeCss(name, root = globalThis.document?.documentElement) {
  if (!root?.style) return;
  const t = THEMES[normalizeTheme(name)].xterm;
  root.style.setProperty('--term-bg', t.background);
  root.style.setProperty('--term-fg', t.foreground);
  root.dataset.termTheme = normalizeTheme(name);
  // Light themes: xterm's DOM renderer bakes dim (SGR 2) as 50% alpha into its generated
  // stylesheet (~2.9:1 on cream), so index.html redraws dim at DIM_ALPHA_LIGHT from these.
  const light = !isDarkBackground(t.background);
  if (light) root.dataset.termLight = ''; else delete root.dataset.termLight;
  root.style.setProperty('--term-dim-alpha', String(DIM_ALPHA_LIGHT));
  const pal = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
  pal.forEach((k, i) => root.style.setProperty('--term-ansi-' + i, t[k]));
  applyChromeCss(name, root);
}

// ---- page chrome (toolbar, sidebar, menus, popups) -----------------------------
// Every colour the UI components use is written `var(--ttg-c-<hex>, #<hex>)` (and
// `rgba(var(--ttg-c-<hex>-rgb, r, g, b), a)` for the few with alpha), so with
// nothing set they draw exactly as they always have: that is TmuxToGo. Classic maps them to greens (greenChrome). A theme
// maps original colours to its own. The maps were derived by rule from a mockup:
//   soft  — navy / blue-grey become warm greys at the same lightness, the blue
//           highlight becomes amber, status colours (red, green, copy-mode amber)
//           stay as they are;
//   light — navy / blue-grey and neutral greys are inverted to light warm greys
//           (dark text, light surfaces), the highlight is a dark amber, status
//           fills keep their hue, and their dark tints / light text are inverted.
//   classic — soft's map recoloured green (greenChrome below).
//   powershell — soft's map recoloured navy, gold highlight (navyChrome below).
//   cream, linen, parchment — derived from light: its warm greys get a sand tint (constant chroma,
//           so darker surfaces do not turn yellow) and the text a brown cast;
//           amber highlight and status colours are light's.
//   every theme but tmuxtogo — the pink-red accent (#e94560: active tab, focused
//           window row, headings, close/kill hovers) becomes a clay or terracotta
//           that sits with the theme; it is an accent, not a status colour (the red
//           stoplight is its own colour and stays).
// A colour a theme does not list keeps its original value.
export const CHROME = {
  soft: {
    'e94560': '#b3654f',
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
    // The connection's three colours (toolbar spinner): darker, same hues, legible on the light bar.
    '3ddc84': '#13703a', 'ff9f1c': '#a14e00', 'ff4d4d': '#b5231a',
    'e94560': '#c8603f',
    '000000': '#f9f9f7', '040712-rgb': '239, 238, 238', '05070f': '#efefee',
    '060a16-rgb': '236, 236, 235', '090d1c-rgb': '234, 232, 230',
    '0a0c18-rgb': '235, 233, 231', '0b0f1c': '#e9e7e5', '0b1020': '#f9f9f7',
    '0b1a30': '#e6e4de', '0d1c33': '#dfddda', '0e1220': '#e6e4e2',
    '0e1220-rgb': '230, 228, 226', '0e1526': '#e4e2df', '0f3460': '#dcdad4',
    '0f3460-rgb': '201, 196, 186', '10142a': '#e2dfdc', '103524': '#c7eedc',
    '11172b': '#e1dfdc', '111a33': '#dedbd8', '12131f': '#e5e3e1',
    '141c36-rgb': '219, 217, 213', '14233f': '#efeeea', '14315a': '#cdcac5',
    '16213e': '#e6e4de', '1a1a2e': '#efeeea', '1a3a5c': '#cac7c1', '1d3157': '#cbc7c2',
    '1f1e1d': '#dfdedd', '1f6b45': '#99e2bd', '22345c': '#c7c3be', '241b0d': '#f0e6d6',
    '2a1a20': '#e3d2d9', '2a2f3f': '#d6d2ca', '2c4f86': '#6e675e',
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

  cream: {
    // The connection's three colours (toolbar spinner): darker, same hues, legible on the light bar.
    '3ddc84': '#13703a', 'ff9f1c': '#a14e00', 'ff4d4d': '#b5231a',
    'e94560': '#c8603f',
    '000000': '#fdfaf4', '040712-rgb': '245, 241, 234', '05070f': '#f5f1ea',
    '060a16-rgb': '242, 238, 231', '090d1c-rgb': '239, 235, 227',
    '0a0c18-rgb': '240, 236, 228', '0b0f1c': '#eeeae2', '0b1020': '#faf7f0',
    '0b1a30': '#e7e2d7', '0d1c33': '#e6e0d5', '0e1220': '#ece7de',
    '0e1220-rgb': '236, 231, 222', '0e1526': '#eae5db', '0f3460': '#d8cfbe',
    '0f3460-rgb': '216, 207, 190', '10142a': '#e8e3d8', '103524': '#c7eedc',
    '11172b': '#e7e2d7', '111a33': '#e4dfd3', '12131f': '#ebe6dd',
    '141c36-rgb': '226, 220, 208', '14233f': '#f5f0e6', '14315a': '#d5cebe',
    '16213e': '#ece6da', '1a1a2e': '#f5f0e6', '1a3a5c': '#d3caba', '1d3157': '#d3cbbb',
    '1f1e1d': '#e7e2d7', '1f6b45': '#99e2bd', '22345c': '#d0c7b6', '241b0d': '#f0e6d6',
    '2a1a20': '#e3d2d9', '2a2f3f': '#dbd4c6', '2c4f86': '#70675c',
    '2c5a94': '#70675c', '2ecc71': '#208d4e', '33260f': '#efe1c8', '37d17a': '#208d50',
    '3a1420': '#eac3cf', '3a2a14': '#eadac3', '3a4f78': '#70675c', '4a5a78': '#70675c',
    '4a7fd0': '#cc7533', '4a9eff': '#b8692e', '4a9eff-rgb': '184, 105, 46',
    '4fd6ff': '#bd6928', '4fd6ff-rgb': '189, 105, 40', '55aa77': '#3a7451',
    '57d9a3': '#208d60', '5a6a8a': '#70675c', '5b6690': '#70675c', '5be39a': '#1a9352',
    '666666': '#70675c', '6a7a9e': '#70675c', '6b7690': '#625a51', '6b7899': '#70675c',
    '6b7ba8': '#70675c', '6ba8ff': '#985826', '6ba8ff-rgb': '152, 88, 38',
    '6cb6ff': '#985726', '6ee7a8': '#1a9354', '6f7fa5': '#70675c', '6f7fa8': '#625a51',
    '6f84a8': '#70675c', '7a4a12': '#eec08b', '7cc0ff': '#8d5123',
    '7cc0ff-rgb': '141, 81, 35', '7e8db0': '#70675c', '7f8bb5': '#70675c',
    '7f8db0': '#70675c', '888888': '#70675c', '8aa4cc': '#70675c', '8b96b4': '#70675c',
    '8fa0c4': '#70675c', '8fa3c8': '#70675c', '8fd18f': '#327b32', '8fe3b5': '#238b52',
    '99aabb': '#70675c', '9aa3b8': '#70675c', '9aa4bf': '#70675c', '9fb0d8': '#635b51',
    '9fb2d6': '#645b51', '9fb4dc': '#61594f', '9fc4ff': '#8a5a2b', '9fe3bd': '#2f7a4f',
    'a0bef5-rgb': '124, 71, 31', 'aaaaaa': '#70675c', 'b8c0d8': '#575048',
    'b8f1ff': '#bd6928', 'b9c4dc': '#554e45', 'bdeeff': '#433d37', 'c7d1e8': '#49433c',
    'c8d3ea': '#48413a', 'c8d4ee': '#453f39', 'c9d4e8': '#48423b', 'c9d6ee': '#453f39',
    'cccccc': '#3e3933', 'cfd8f0': '#413c36', 'cfd8ff': '#3b3630', 'cfe0ff': '#3b3630',
    'cfe3ff': '#3b3630', 'd6ddf5': '#3c3731', 'dddddd': '#443e38', 'dfe6f5': '#38332e',
    'e2e9fb': '#342f2a', 'e3e0d8': '#473e33', 'e8eefc': '#2f2b25', 'eaf0ff': '#2e2a26',
    'f3a7b4': '#841326', 'ff8fa3': '#8c142a', 'ff9db0': '#821328', 'ffb4b4': '#711010',
    'ffc9a3': '#7e3e12', 'ffd7de': '#570c1a', 'ffe7b0': '#745611', 'fff3d1': '#5c470d',
    'ffffff': '#221f1a',
  },  linen: {
    // The connection's three colours (toolbar spinner): darker, same hues, legible on the light bar.
    '3ddc84': '#13703a', 'ff9f1c': '#a14e00', 'ff4d4d': '#b5231a',
    'e94560': '#c8603f',
    '000000': '#f9f3e6', '040712-rgb': '242, 235, 220', '05070f': '#f2ebdc',
    '060a16-rgb': '240, 232, 216', '090d1c-rgb': '237, 228, 212',
    '0a0c18-rgb': '237, 229, 213', '0b0f1c': '#ece4d3', '0b1020': '#f5efe3',
    '0b1a30': '#e5dcca', '0d1c33': '#e4dac8', '0e1220': '#e9e1d0',
    '0e1220-rgb': '233, 225, 208', '0e1526': '#e8dfcd', '0f3460': '#cdbfa6',
    '0f3460-rgb': '205, 191, 166', '10142a': '#e6ddca', '103524': '#c7eedc',
    '11172b': '#e5dcca', '111a33': '#e3d9c6', '12131f': '#e9e0ce',
    '141c36-rgb': '225, 215, 195', '14233f': '#eee6d6', '14315a': '#d5cab3',
    '16213e': '#e5dccb', '1a1a2e': '#eee6d6', '1a3a5c': '#d3c7af', '1d3157': '#d4c8b0',
    '1f1e1d': '#e5dcc9', '1f6b45': '#99e2bd', '22345c': '#d1c4ac', '241b0d': '#f0e6d6',
    '2a1a20': '#e3d2d9', '2a2f3f': '#dbd0ba', '2c4f86': '#7a6752',
    '2c5a94': '#7a6752', '2ecc71': '#208d4e', '33260f': '#efe1c8', '37d17a': '#208d50',
    '3a1420': '#eac3cf', '3a2a14': '#eadac3', '3a4f78': '#7a6752', '4a5a78': '#7a6752',
    '4a7fd0': '#cc7533', '4a9eff': '#b8692e', '4a9eff-rgb': '184, 105, 46',
    '4fd6ff': '#bd6928', '4fd6ff-rgb': '189, 105, 40', '55aa77': '#3a7451',
    '57d9a3': '#208d60', '5a6a8a': '#7a6752', '5b6690': '#7a6752', '5be39a': '#1a9352',
    '666666': '#7a6752', '6a7a9e': '#7a6752', '6b7690': '#6b5b48', '6b7899': '#7a6752',
    '6b7ba8': '#7a6752', '6ba8ff': '#985826', '6ba8ff-rgb': '152, 88, 38',
    '6cb6ff': '#985726', '6ee7a8': '#1a9354', '6f7fa5': '#7a6752', '6f7fa8': '#6b5b48',
    '6f84a8': '#7a6752', '7a4a12': '#eec08b', '7cc0ff': '#8d5123',
    '7cc0ff-rgb': '141, 81, 35', '7e8db0': '#7a6752', '7f8bb5': '#7a6752',
    '7f8db0': '#7a6752', '888888': '#7a6752', '8aa4cc': '#7a6752', '8b96b4': '#7a6752',
    '8fa0c4': '#7a6752', '8fa3c8': '#7a6752', '8fd18f': '#327b32', '8fe3b5': '#238b52',
    '99aabb': '#7a6752', '9aa3b8': '#7a6752', '9aa4bf': '#7a6752', '9fb0d8': '#6c5b48',
    '9fb2d6': '#6d5c48', '9fb4dc': '#6a5946', '9fc4ff': '#8a5a2b', '9fe3bd': '#2f7a4f',
    'a0bef5-rgb': '124, 71, 31', 'aaaaaa': '#7a6752', 'b8c0d8': '#5f5140',
    'b8f1ff': '#bd6928', 'b9c4dc': '#5c4e3e', 'bdeeff': '#493e31', 'c7d1e8': '#504335',
    'c8d3ea': '#4e4234', 'c8d4ee': '#4c4032', 'c9d4e8': '#4f4234', 'c9d6ee': '#4c4032',
    'cccccc': '#44392d', 'cfd8f0': '#473c30', 'cfd8ff': '#40362b', 'cfe0ff': '#40362b',
    'cfe3ff': '#40362b', 'd6ddf5': '#41372c', 'dddddd': '#4a3f32', 'dfe6f5': '#3d3429',
    'e2e9fb': '#383026', 'e3e0d8': '#493e31', 'e8eefc': '#352c22', 'eaf0ff': '#322b22',
    'f3a7b4': '#841326', 'ff8fa3': '#8c142a', 'ff9db0': '#821328', 'ffb4b4': '#711010',
    'ffc9a3': '#7e3e12', 'ffd7de': '#570c1a', 'ffe7b0': '#745611', 'fff3d1': '#5c470d',
    'ffffff': '#261f17',
  },  parchment: {
    // The connection's three colours (toolbar spinner): darker, same hues, legible on the light bar.
    '3ddc84': '#13703a', 'ff9f1c': '#a14e00', 'ff4d4d': '#b5231a',
    'e94560': '#c05a44',
    '000000': '#f4ead4', '040712-rgb': '237, 225, 202', '05070f': '#ede1ca',
    '060a16-rgb': '235, 222, 198', '090d1c-rgb': '232, 219, 194',
    '0a0c18-rgb': '232, 220, 195', '0b0f1c': '#e7dac1', '0b1020': '#efe6d4',
    '0b1a30': '#e1d4b9', '0d1c33': '#e0d2b7', '0e1220': '#e5d8be',
    '0e1220-rgb': '229, 216, 190', '0e1526': '#e3d6bc', '0f3460': '#c4b293',
    '0f3460-rgb': '196, 178, 147', '10142a': '#e2d4b9', '103524': '#c7eedc',
    '11172b': '#e1d4b9', '111a33': '#dfd1b6', '12131f': '#e4d7bd',
    '141c36-rgb': '221, 207, 179', '14233f': '#e7dcc6', '14315a': '#d4c5a6',
    '16213e': '#ddcfb6', '1a1a2e': '#e7dcc6', '1a3a5c': '#d2c2a3', '1d3157': '#d2c3a4',
    '1f1e1d': '#e1d3b9', '1f6b45': '#99e2bd', '22345c': '#d0c0a0', '241b0d': '#f0e6d6',
    '2a1a20': '#e3d2d9', '2a2f3f': '#d8caac', '2c4f86': '#836849',
    '2c5a94': '#836849', '2ecc71': '#208d4e', '33260f': '#efe1c8', '37d17a': '#208d50',
    '3a1420': '#eac3cf', '3a2a14': '#eadac3', '3a4f78': '#836849', '4a5a78': '#836849',
    '4a7fd0': '#cc7533', '4a9eff': '#b8692e', '4a9eff-rgb': '184, 105, 46',
    '4fd6ff': '#bd6928', '4fd6ff-rgb': '189, 105, 40', '55aa77': '#3a7451',
    '57d9a3': '#208d60', '5a6a8a': '#836849', '5b6690': '#836849', '5be39a': '#1a9352',
    '666666': '#836849', '6a7a9e': '#836849', '6b7690': '#735b40', '6b7899': '#836849',
    '6b7ba8': '#836849', '6ba8ff': '#985826', '6ba8ff-rgb': '152, 88, 38',
    '6cb6ff': '#985726', '6ee7a8': '#1a9354', '6f7fa5': '#836849', '6f7fa8': '#735b40',
    '6f84a8': '#836849', '7a4a12': '#eec08b', '7cc0ff': '#8d5123',
    '7cc0ff-rgb': '141, 81, 35', '7e8db0': '#836849', '7f8bb5': '#836849',
    '7f8db0': '#836849', '888888': '#836849', '8aa4cc': '#836849', '8b96b4': '#836849',
    '8fa0c4': '#836849', '8fa3c8': '#836849', '8fd18f': '#327b32', '8fe3b5': '#238b52',
    '99aabb': '#836849', '9aa3b8': '#836849', '9aa4bf': '#836849', '9fb0d8': '#735c41',
    '9fb2d6': '#745c41', '9fb4dc': '#715a3f', '9fc4ff': '#8a5a2b', '9fe3bd': '#2f7a4f',
    'a0bef5-rgb': '124, 71, 31', 'aaaaaa': '#836849', 'b8c0d8': '#665139',
    'b8f1ff': '#bd6928', 'b9c4dc': '#634e37', 'bdeeff': '#4e3e2c', 'c7d1e8': '#554430',
    'c8d3ea': '#53422f', 'c8d4ee': '#51402d', 'c9d4e8': '#54432f', 'c9d6ee': '#51402d',
    'cccccc': '#483a29', 'cfd8f0': '#4c3d2b', 'cfd8ff': '#443627', 'cfe0ff': '#443627',
    'cfe3ff': '#443627', 'd6ddf5': '#463827', 'dddddd': '#4f3f2d', 'dfe6f5': '#413425',
    'e2e9fb': '#3c3022', 'e3e0d8': '#4e3e2c', 'e8eefc': '#3b2f21', 'eaf0ff': '#362b1e',
    'f3a7b4': '#841326', 'ff8fa3': '#8c142a', 'ff9db0': '#821328', 'ffb4b4': '#711010',
    'ffc9a3': '#7e3e12', 'ffd7de': '#570c1a', 'ffe7b0': '#745611', 'fff3d1': '#5c470d',
    'ffffff': '#2a2016',
  },

};

// Classic's chrome: soft's map recoloured green on black. Soft's warm greys become
// near-neutral greys with a faint green cast; its saturated entries (the amber highlight,
// the clay accent) become greens of the same lightness, so the bars read as a green-screen
// terminal's and every pair soft keeps legible stays legible. Status colours soft does not
// list keep their original values.
function greenChrome(src) {
  const px = (v) => v.map((c) => Math.max(0, Math.min(255, Math.round(c))));
  const tint = ([r, g, b]) => {
    const l = 0.3 * r + 0.59 * g + 0.11 * b;
    const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / (Math.max(r, g, b) || 1);
    return sat > 0.2 ? px([0.35 * l, 1.1 * l, 0.45 * l]) : px([0.9 * l, l, 0.92 * l]);
  };
  const hex = (v) => '#' + v.map((c) => c.toString(16).padStart(2, '0')).join('');
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    if (k.endsWith('-rgb')) out[k] = tint(v.split(',').map(Number)).join(', ');
    else out[k] = hex(tint([1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16))));
  }
  return out;
}
CHROME.classic = greenChrome(CHROME.soft);

// PowerShell's chrome: soft's map recoloured navy around the #012456 terminal. Each
// colour soft maps keeps soft's lightness (soft's pairs are the legible ones) and takes
// the PowerShell blue hue (214°): dark surfaces get the original colour's saturation
// plus a navy boost and are lifted a little, so the bars read as a step lighter than the
// terminal; light text stays a pale blue-white. The bright blue highlights become a
// console gold (soft's amber turned to 44° at the amber's luminance, so white text on it
// reads as on soft's), the accent a crimson that carries white text at 4:1 and reads as
// heading text on the bars at 3:1, neutral greys stay soft's, and soft's off-white text is the
// theme's foreground. Status colours soft does not list keep their original values.
function navyChrome(src, { accent, foreground }) {
  const rgbOf = (v) => (v.startsWith('#') ? [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) : v.split(',').map(Number));
  const hsl = ([r, g, b]) => {
    [r, g, b] = [r, g, b].map((x) => x / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  };
  const fromHsl = ([h, s, l]) => [0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
  });
  const hex = (v) => '#' + v.map((c) => c.toString(16).padStart(2, '0')).join('');
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    const base = k.replace(/-rgb$/, '');
    const [, s, l] = hsl(rgbOf('#' + base));
    const soft = rgbOf(v), [, ss, ls] = hsl(soft);
    let px;
    if (base === 'e94560') px = rgbOf(accent);
    else if (base === 'e8eefc') px = rgbOf(foreground);
    else if (s < 0.08) px = soft;
    else if (s > 0.55 && l > 0.45 && l < 0.85) {
      // gold at soft's amber's luminance, so white text on it and it on the bars keep soft's contrast
      let lg = ls; px = fromHsl([44, ss, lg]);
      while (luminance(hex(px)) > luminance(hex(soft)) + 0.002 && lg > 0) { lg -= 0.005; px = fromHsl([44, ss, lg]); }
    }
    else px = fromHsl([214, ls < 0.3 ? Math.min(0.9, s + 0.35) : Math.min(s, 0.5), ls < 0.3 ? ls * 1.25 + 0.02 : ls]);
    out[k] = k.endsWith('-rgb') ? px.join(', ') : hex(px);
  }
  return out;
}
CHROME.powershell = navyChrome(CHROME.soft, { accent: '#d94d5e', foreground: THEMES.powershell.xterm.foreground });

const CHROME_KEYS = [...new Set(Object.values(CHROME).flatMap((m) => Object.keys(m)))];

export function applyChromeCss(name, root = globalThis.document?.documentElement) {
  if (!root?.style) return;
  const map = CHROME[normalizeTheme(name)] || {};
  for (const k of CHROME_KEYS) {
    if (map[k]) root.style.setProperty(`--ttg-c-${k}`, map[k]);
    else root.style.removeProperty(`--ttg-c-${k}`);
  }
}

// ---- the theme as a host sees it (host-bridge.js, feature `theme`) ---------------
// One colour of the page chrome for a theme: the theme's CHROME entry for an
// original colour, else the original (what applyChromeCss leaves in place). The
// same map the page's own bars draw with, so a host matches them exactly.
export function chromeColor(name, key) {
  const map = CHROME[normalizeTheme(name)] || {};
  return map[key] || `#${key}`;
}

// WCAG relative luminance of '#rrggbb'.
export function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

// Dark when white text on the background has more contrast than black text.
export function isDarkBackground(hex) {
  const l = luminance(hex);
  return (1.05 / (l + 0.05)) > ((l + 0.05) / 0.05);
}

// What `hello.theme` and the `theme` message carry (README "Host bridge", *Theme*):
// the terminal's colours and the chrome colours the toolbar / recents strip draws
// with (toolbar.js: bar #16213e, its edge #0f3460, a tab #1a1a2e with #dddddd text,
// the active tab #e94560 with #ffffff text, the highlight #4a9eff, copy mode's bar
// #7a4a12), each through CHROME as the page applies it.
export function themeEcho(name) {
  const n = normalizeTheme(name);
  const t = THEMES[n].xterm;
  const c = (k) => chromeColor(n, k);
  return {
    name: n,
    label: THEMES[n].name,
    dark: isDarkBackground(t.background),
    background: t.background,
    foreground: t.foreground,
    chrome: {
      bar: c('16213e'),
      barEdge: c('0f3460'),
      tab: c('1a1a2e'),
      tabText: c('dddddd'),
      accent: c('e94560'),
      accentText: c('ffffff'),
      highlight: c('4a9eff'),
      copyMode: c('7a4a12'),
    },
  };
}

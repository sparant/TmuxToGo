// Terminal font — which monospace face xterm draws in, and how tmuxtogo finds out
// whether a face is any good on THIS machine before offering it.
//
// The chosen face is only ever put IN FRONT of the default stack, never in place
// of it. Coverage has never come from one font: the DOM renderer lets the browser
// fall back per character down the stack (see the renderer block in
// terminal-unit.js), so a face that lacks ⎿ or the braille spinner still gets
// those glyphs from DejaVu / Menlo / Noto exactly as before. Picking a font can
// change how the text looks; it cannot make a glyph disappear.
//
// Per-BROWSER, like the text size (font-size.js) and for the same reason: which
// fonts exist is a fact about the machine in front of you, and a face installed
// on the laptop may not exist on the desktop.
//
// Nothing here runs at launch. Probing is done when the font list is opened in
// the 🖱 menu, one face at a time, and cached for the life of the page; at boot
// the saved name is just prepended to the stack.
//
// Dependency-free on purpose — the probe takes an injected `measure(text, font)`
// so its logic is unit-tested under node (test/font-family.test.mjs) against a
// fake canvas.

import { lookStorage } from './look-storage.js';

export const FONT_FAMILY_KEY = 'tmuxtogo-font-family';

// The face tmuxtogo ships inside its own binary (resources/fonts, @font-face in
// index.html), so every client — an iPhone included, which has only Menlo and SF
// Mono installed — draws the same letters. It carries Latin only: box drawing,
// blocks, shapes, ⎿, braille spinners all come from the faces behind it, per
// character, exactly as they did before it was added.
export const BUNDLED_FACE = 'Monaspace Argon';

// The default stack: the bundled face, then the stack the terminal always used —
// DejaVu Sans Mono (Linux, full box-drawing + geometric shapes), the Mac / Windows
// faces and a Noto + Nerd symbol fallback, so glyph coverage is broad on every client.
export const FALLBACK_STACK = '"DejaVu Sans Mono", Menlo, Monaco, "Cascadia Mono", "Noto Sans Mono", "Liberation Mono", "Courier New", "Symbols Nerd Font", monospace';
export const DEFAULT_STACK = `"${BUNDLED_FACE}", ${FALLBACK_STACK}`;

// The default stack's named faces, in order — the first one installed is what
// "Default" actually draws in here, which the menu says.
export const DEFAULT_FACES = [BUNDLED_FACE, 'DejaVu Sans Mono', 'Menlo', 'Monaco', 'Cascadia Mono', 'Noto Sans Mono', 'Liberation Mono', 'Courier New'];

// What the operating system's own terminal uses by default: Terminal.app is SF
// Mono (Menlo before Catalina), Windows Terminal is Cascadia Mono (Consolas
// before it), most Linux desktops DejaVu. `ui-monospace` is how Safari exposes
// SF Mono to a page; other browsers skip it and land on the next name.
export const SYSTEM_FACES = ['ui-monospace', 'SF Mono', 'Menlo', 'Cascadia Mono', 'Consolas', 'DejaVu Sans Mono'];

// Faces worth offering when installed. Uninstalled ones are not shown at all —
// a list of fonts you do not have is a list of things that do nothing.
export const CANDIDATE_FACES = [
  BUNDLED_FACE,
  'SF Mono', 'Menlo', 'Monaco',
  'Cascadia Mono', 'Cascadia Code', 'Consolas',
  'JetBrains Mono', 'Fira Code', 'Fira Mono', 'Source Code Pro', 'IBM Plex Mono',
  'Hack', 'Iosevka', 'Ubuntu Mono', 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono',
  // Nerd Font builds: the reason most people change a terminal font at all —
  // powerline arrows and prompt icons in starship / p10k.
  'MesloLGS NF', 'JetBrainsMono Nerd Font', 'Hack Nerd Font', 'FiraCode Nerd Font', 'CaskaydiaCove Nerd Font',
];

// The glyphs the panes actually emit, grouped the way the menu reports them.
// Samples, not whole ranges: a face that has these has the block they come from.
export const GLYPH_GROUPS = [
  { id: 'box',     name: 'box drawing', glyphs: ['─', '│', '┌', '┐', '└', '┘', '├', '┼', '═', '╭', '╯'] },
  { id: 'blocks',  name: 'blocks',      glyphs: ['█', '▀', '▄', '░', '▒', '▌'] },
  { id: 'shapes',  name: 'shapes',      glyphs: ['●', '○', '■', '□', '▶', '◆'] },
  { id: 'symbols', name: 'symbols',     glyphs: ['⎿', '✓', '✗', '→', '←', '↑', '…', '⏺'] },
  { id: 'braille', name: 'spinners',    glyphs: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴'] },
  // Optional: only a Nerd Font has these, and nothing is wrong without one.
  { id: 'powerline', name: 'powerline', optional: true, glyphs: ['\uE0B0', '\uE0B2', '\uE0A0', '\uF113'] },
];

// Generic names are keywords, not font names — quoting them breaks them.
const GENERIC = new Set(['monospace', 'ui-monospace', 'serif', 'sans-serif', 'system-ui']);

export function quoteFace(name) {
  const n = String(name).trim();
  if (GENERIC.has(n)) return n;
  return `"${n.replace(/["\\]/g, '')}"`;
}

// A stored choice: '' / null = default, 'system' = the OS terminal's face,
// anything else = one face's name.
export function normalizeFontChoice(v) {
  if (v == null) return '';
  const s = String(v).trim();
  return s.length > 80 ? '' : s;
}

// The CSS font-family for a choice: the choice in front, the default behind it.
export function fontStack(choice) {
  const c = normalizeFontChoice(choice);
  if (!c) return DEFAULT_STACK;
  const lead = c === 'system' ? SYSTEM_FACES : [c];
  // A pick goes in front of the fallback faces, not the bundled one: choosing
  // Menlo means Menlo's letters, not Monaspace's with Menlo behind them.
  return lead.map(quoteFace).join(', ') + ', ' + FALLBACK_STACK;
}

export function loadFontFamily(storage = lookStorage) {
  try { return normalizeFontChoice(storage?.getItem(FONT_FAMILY_KEY)); } catch (e) { return ''; }
}

export function saveFontFamily(choice, storage = lookStorage) {
  const c = normalizeFontChoice(choice);
  try {
    if (!c) storage?.removeItem(FONT_FAMILY_KEY);
    else storage?.setItem(FONT_FAMILY_KEY, c);
  } catch (e) {}
  return c;
}

// ---- probing --------------------------------------------------------------------
// The canvas trick: draw text as `"Face", A` and as `"Face", B` with two fallbacks
// that differ in width. If the two come out the same, Face drew it; if they differ,
// a fallback did. Measured at a large size so a half-pixel difference is visible.
const PROBE_PX = 40;
const FALLBACK_A = 'serif';
const FALLBACK_B = 'monospace';
const EPS = 0.5;
const font = (face, fallback) => `${PROBE_PX}px ${quoteFace(face)}, ${fallback}`;

// Did `face` draw `text` itself? Equal under both fallbacks, AND different from at
// least one fallback alone — when every fallback measures the same as the result,
// nothing can be told apart, and the answer is the cautious one.
function drawsItself(measure, face, text) {
  const a = measure(text, font(face, FALLBACK_A));
  const b = measure(text, font(face, FALLBACK_B));
  if (Math.abs(a - b) > EPS) return false;
  const fa = measure(text, `${PROBE_PX}px ${FALLBACK_A}`);
  const fb = measure(text, `${PROBE_PX}px ${FALLBACK_B}`);
  return Math.abs(a - fa) > EPS || Math.abs(a - fb) > EPS;
}

// `ui-monospace` goes through the same test: Safari maps it to SF Mono, other
// browsers do not know the keyword and draw the fallback — which the test sees.
export function isInstalled(measure, face) {
  if (face === 'monospace') return true;
  return drawsItself(measure, face, 'mmmmmmmmmmlli1WW@');
}

// Every ASCII cell the same advance — the definition of a terminal font.
export function isMonospace(measure, face) {
  const ws = ['i', 'W', 'M', '.', '1', 'm'].map((c) => measure(c, font(face, FALLBACK_A)));
  return ws.every((w) => Math.abs(w - ws[0]) <= EPS);
}

// For each glyph group: how many samples the face draws itself, AND at one cell
// width — a glyph that is present but wider than the cell overlaps its neighbour,
// and box-drawing lines stop joining. Missing ones still render, from the
// fallback stack, but in another face's shape.
export function probeCoverage(measure, face) {
  const cell = measure('M', font(face, FALLBACK_A));
  return GLYPH_GROUPS.map((g) => {
    let have = 0;
    for (const ch of g.glyphs) {
      if (!drawsItself(measure, face, ch)) continue;
      const w = measure(ch, font(face, FALLBACK_A));
      if (Math.abs(w - cell) <= EPS * 2) have++;
    }
    return { id: g.id, name: g.name, optional: !!g.optional, have, of: g.glyphs.length };
  });
}

// One face, start to finish. `installed: false` and `mono: false` end it early.
export function probeFace(measure, face) {
  if (!isInstalled(measure, face)) return { face, installed: false };
  if (!isMonospace(measure, face)) return { face, installed: true, mono: false };
  return { face, installed: true, mono: true, groups: probeCoverage(measure, face) };
}

// The menu's one-line verdict for a probed face.
export function coverageSummary(p) {
  if (!p) return 'checking…';
  if (!p.installed) return 'not installed here';
  if (!p.mono) return 'not monospaced — columns would not line up';
  const req = p.groups.filter((g) => !g.optional);
  const missing = req.reduce((n, g) => n + (g.of - g.have), 0);
  const total = req.reduce((n, g) => n + g.of, 0);
  const pl = p.groups.find((g) => g.optional);
  const plText = pl && pl.have === pl.of ? ' + powerline icons' : '';
  if (!missing) return `every terminal glyph${plText}`;
  const thin = req.filter((g) => g.have < g.of).map((g) => g.name).join(', ');
  return `${total - missing}/${total} glyphs; ${thin} from fallback${plText}`;
}

// A measure() over a real canvas. Lazily made, one per page.
let ctx = null;
export function canvasMeasure(text, fontCss) {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  ctx.font = fontCss;
  return ctx.measureText(text).width;
}

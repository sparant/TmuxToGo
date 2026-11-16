// Unit tests for the terminal face choice and the font probe. Run with:
//
//     node --test test/
//
// The probe measures through an injected measure(text, font); here that is a
// fake canvas that knows a few "installed" faces and falls back per character
// down the CSS list, the way a browser does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FONT_FAMILY_KEY, DEFAULT_STACK, FALLBACK_STACK, BUNDLED_FACE, GLYPH_GROUPS, fontStack, quoteFace,
  loadFontFamily, saveFontFamily, isInstalled, isMonospace, probeCoverage, probeFace, coverageSummary,
} from '../resources/js/font-family.js';

const ALL = GLYPH_GROUPS.flatMap((g) => g.glyphs);
const REQUIRED = GLYPH_GROUPS.filter((g) => !g.optional).flatMap((g) => g.glyphs);

// face → (char → width | undefined when missing). Units are 40px-probe pixels.
const FACES = {
  serif: (c) => (/[a-z.]/.test(c) ? 18 : 27) + (c.charCodeAt(0) % 3),   // proportional, has everything
  monospace: () => 22,                                                     // has everything
  'Mono Full': () => 24,
  'Mono Nerd': () => 24,
  'Mono Plain': (c) => (c.charCodeAt(0) < 128 ? 24 : undefined),          // ASCII only
  'Mono Wide': (c) => (c === '●' ? 48 : 24),                              // a double-width ●
  'Proportional Sans': (c) => (/[il.1]/.test(c) ? 9 : 25),
};
const HAS = {
  'Mono Full': (c) => REQUIRED.includes(c) || c.charCodeAt(0) < 128,
  'Mono Nerd': () => true,
  'Mono Wide': (c) => REQUIRED.includes(c) || c.charCodeAt(0) < 128,
};

function fakeMeasure(text, fontCss) {
  const families = fontCss.replace(/^\d+px\s+/, '').split(',').map((f) => f.trim().replace(/^"|"$/g, ''));
  let w = 0;
  for (const ch of [...text]) {
    for (const f of families) {
      const face = FACES[f];
      if (!face) continue;                      // not installed: skip, like the browser
      if (HAS[f] && !HAS[f](ch)) continue;      // installed but lacks the glyph
      const cw = face(ch);
      if (cw === undefined) continue;
      w += cw;
      break;
    }
  }
  return w;
}

test('the default stack is unchanged when nothing is picked', () => {
  assert.equal(fontStack(''), DEFAULT_STACK);
  assert.equal(fontStack(null), DEFAULT_STACK);
});

test('the bundled face leads the default, with the old glyph-coverage stack behind it', () => {
  assert.equal(DEFAULT_STACK, `"${BUNDLED_FACE}", ` + FALLBACK_STACK);
  assert.ok(FALLBACK_STACK.startsWith('"DejaVu Sans Mono", Menlo'));
  assert.ok(FALLBACK_STACK.endsWith('"Symbols Nerd Font", monospace'));
});

test('a picked face goes IN FRONT of the fallback faces, never instead of them', () => {
  assert.equal(fontStack('JetBrains Mono'), '"JetBrains Mono", ' + FALLBACK_STACK);
  assert.ok(fontStack('system').startsWith('ui-monospace, "SF Mono", "Menlo"'));
  assert.ok(fontStack('system').endsWith(FALLBACK_STACK));
});

test('quoting strips quotes and leaves generic keywords bare', () => {
  assert.equal(quoteFace('Evil", serif; x'), '"Evil, serif; x"');
  assert.equal(quoteFace('monospace'), 'monospace');
});

test('the choice round-trips through storage; empty forgets it', () => {
  const m = new Map();
  const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  saveFontFamily('Hack', st);
  assert.equal(loadFontFamily(st), 'Hack');
  saveFontFamily('', st);
  assert.equal(m.has(FONT_FAMILY_KEY), false);
  assert.equal(loadFontFamily(st), '');
});

test('installed and monospace are told apart', () => {
  assert.equal(isInstalled(fakeMeasure, 'Mono Full'), true);
  assert.equal(isInstalled(fakeMeasure, 'Not Here Mono'), false);
  assert.equal(isMonospace(fakeMeasure, 'Mono Full'), true);
  assert.equal(isMonospace(fakeMeasure, 'Proportional Sans'), false);
});

test('coverage: a full face has every required glyph, no powerline', () => {
  const g = probeCoverage(fakeMeasure, 'Mono Full');
  for (const r of g.filter((x) => !x.optional)) assert.equal(r.have, r.of, r.id);
  assert.equal(g.find((x) => x.id === 'powerline').have, 0);
  assert.equal(coverageSummary(probeFace(fakeMeasure, 'Mono Full')), 'every terminal glyph');
});

test('coverage: a Nerd face reports the powerline icons', () => {
  assert.equal(coverageSummary(probeFace(fakeMeasure, 'Mono Nerd')), 'every terminal glyph + powerline icons');
});

test('coverage: glyphs drawn by the fallback are not credited to the face', () => {
  const p = probeFace(fakeMeasure, 'Mono Plain');
  assert.equal(p.mono, true);
  const req = p.groups.filter((g) => !g.optional);
  assert.equal(req.every((g) => g.have === 0), true);
  assert.match(coverageSummary(p), /^0\/\d+ glyphs; box drawing, blocks, shapes, symbols, spinners from fallback$/);
});

test('coverage: a glyph wider than the cell does not count', () => {
  const shapes = probeCoverage(fakeMeasure, 'Mono Wide').find((g) => g.id === 'shapes');
  assert.equal(shapes.have, shapes.of - 1);
});

test('summaries for the early exits', () => {
  assert.equal(coverageSummary(undefined), 'checking…');
  assert.equal(coverageSummary(probeFace(fakeMeasure, 'Nope')), 'not installed here');
  assert.match(coverageSummary(probeFace(fakeMeasure, 'Proportional Sans')), /^not monospaced/);
});

test('the probe stays small: a bounded number of measurements per face', () => {
  let n = 0;
  probeFace((t, f) => { n++; return fakeMeasure(t, f); }, 'Mono Nerd');
  assert.ok(n <= 5 * ALL.length + 20, `${n} measurements`);
});

// One tile-grid module, no second copy (item 233, phase 9). Every surface that browses
// windows as tiles or rows (the Pinned bar and grid, the corner boxes, Last used, Exposé,
// the Work Queue, the recents strip, the Windows sidebar) takes its paging, dots, press
// rules (tap, hold, scrub), edge step and keys from tile-grid.js and tile-grid-view.js.
// Outside those two files nothing may bring back what the migration removed:
//
//   • a continuous edge auto-scroll (edgeSpeed, edgeScroll) — the edge turns one page per
//     entry into its zone (tile-grid.js EdgeStep);
//   • a second press machine or classifier (TileScrub, classifyPress, selectTapAction,
//     stripTapAction) or a surface's own scrub binding (a pointer or touch listener that
//     scrubs, the old _scrubDown / strip handlers);
//   • page dots drawn by a surface (a `dots` strip, "Page N of M" buttons).
//
// The checker is run on a fixture first, so a rule that cannot fire is caught too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../resources/js/', import.meta.url));
const MODULE = new Set(['tile-grid.js', 'tile-grid-view.js']);

const RULES = [
  { name: 'edge auto-scroll', re: /\b(edgeSpeed|edgeScroll)\b/ },
  { name: 'a second press machine', re: /\b(TileScrub|classifyPress|selectTapAction|stripTapAction)\b/ },
  { name: 'a surface scrub binding', re: /\b(_scrubDown|_scrubMove|_stripScrubTo|_stripScrollLoop|_onStripHold|_onStripTouch\w*|SCRUB_HOLD_MS)\b/ },
  { name: 'a surface scrub binding', re: /addEventListener\(\s*['"`](pointer|touch)(down|start|move)['"`][^;\n]*scrub/i },
  { name: 'page dots markup', re: /class=["'`]dots\b|Page \$\{[^}]*\} of\b/ },
];

// The offending lines of one file: [{ line, rule, text }].
export function offences(src) {
  const out = [];
  src.split('\n').forEach((text, i) => {
    for (const r of RULES) if (r.re.test(text)) out.push({ line: i + 1, rule: r.name, text: text.trim() });
  });
  return out;
}

function files(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== 'vendor') out.push(...files(p)); } else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

test('the checker fires on each kind of second copy, and not on the module\'s own words', () => {
  const bad = [
    "import { edgeSpeed } from '../hold-scrub.js';",
    'const stop = edgeScroll({ box, point, axis: "x" });',
    'const g = new TileScrub({ axis });',
    "if (classifyPress({ dx, dy, ms }) !== 'hold') return;",
    'const act = selectTapAction({ current, tab });',
    "tile.addEventListener('pointerdown', (e) => this._scrubDown(e, id));",
    "el.addEventListener('touchstart', (e) => this.onScrub(e), { passive: true });",
    '_onStripTouchStart(e) {',
    'this._stripScrollLoop(s, tabs);',
    '<div class="dots">${dots}</div>',
    'aria-label=${`Page ${i + 1} of ${n}`}',
  ];
  for (const line of bad) assert.ok(offences(line).length >= 1, `not caught: ${line}`);
  const good = [
    "import { TileGridView, TapItems } from '../tile-grid-view.js';",
    'const dir = edgeScrollDir(clientY, { top, bottom });',          // the terminal's selection scroll
    '<span class="dot" part="expose-options-badge"></span>',          // a badge, not page dots
    "tile.addEventListener('mouseenter', (e) => this._tileEnter(tile, id));",
    'this._grid?.dragEdge(e.clientX, e.clientY);',
  ];
  for (const line of good) assert.deepEqual(offences(line), [], `false alarm: ${line}`);
});

test('no edge auto-scroll, second press machine, surface scrub binding or dots markup outside tile-grid*.js', () => {
  const found = [];
  for (const p of files(ROOT)) {
    if (MODULE.has(basename(p))) continue;
    for (const o of offences(readFileSync(p, 'utf8'))) found.push(`${relative(ROOT, p)}:${o.line} ${o.rule}: ${o.text}`);
  }
  assert.deepEqual(found, []);
});

test('the old copies are gone', () => {
  for (const f of ['tile-scrub.js', 'hold-scrub.js', 'tap-hover.js', 'pinned-grid.js', 'tap-arm.js']) {
    assert.throws(() => statSync(join(ROOT, f)), `${f} still exists`);
  }
});

// One tile-grid module, no second copy (item 233, phase 9). Every surface that browses
// windows as tiles or rows (the Pinned bar and grid, the corner boxes, Last used, Exposé,
// the Work Queue, the recents strip) takes its paging, dots, press rules (tap, hold,
// scrub), edge step and keys from tile-grid.js and tile-grid-view.js.
//
// One exception, the Windows sidebar (item 251, second pass). The user (2026-12-01): "did
// something change in the desktop version of the windows sidebar? i used to see the entire
// window name and now i see fixed width and ... after that ... it was really working fine.
// i thought we had restored the windows sidebar to be the version we liked." Its own
// continuous list is back, with its own press binding, tap-arm.js (pre-233), used by
// components/sidebar.js alone. That file may hold the list's press classifier; every
// other rule still applies to it (its edge is the module's EdgeStep, no auto-scroll).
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
// The Windows sidebar's own binding (see the head): the rules it may break, by name.
const SIDEBAR_BINDING = 'tap-arm.js';
const SIDEBAR_BINDING_MAY = new Set(['a second press machine']);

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
    for (const o of offences(readFileSync(p, 'utf8'))) {
      if (basename(p) === SIDEBAR_BINDING && SIDEBAR_BINDING_MAY.has(o.rule)) continue;
      found.push(`${relative(ROOT, p)}:${o.line} ${o.rule}: ${o.text}`);
    }
  }
  assert.deepEqual(found, []);
});

test('the old copies are gone', () => {
  for (const f of ['tile-scrub.js', 'hold-scrub.js', 'tap-hover.js', 'pinned-grid.js']) {
    assert.throws(() => statSync(join(ROOT, f)), `${f} still exists`);
  }
});

test('tap-arm.js (the Windows sidebar\'s own binding, item 251 second pass) is used by the sidebar alone', () => {
  const users = [];
  for (const p of files(ROOT)) {
    if (basename(p) === SIDEBAR_BINDING) continue;
    if (/from\s+['"][./]*tap-arm\.js['"]/.test(readFileSync(p, 'utf8'))) users.push(relative(ROOT, p));
  }
  assert.deepEqual(users, ['components/sidebar.js']);
});

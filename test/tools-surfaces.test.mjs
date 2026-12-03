// One source for the tools (resources/js/settings/tools.js): the toolbar's "⋯" tray and
// a native host's tools menu (the registry's `tools` group) are both built from TOOLS,
// each ordering and filtering through the declared tables (SURFACES, TRAY_ONLY,
// EXCLUDED). This test FAILS when a tool is on one surface and not the other without a
// named exclusion, when the tray draws an id nobody declared, or when the tray draws a
// control outside `_trayItem` — so adding a toolbar button without registering it (or
// registering a tool the tray does not draw) breaks the build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS, SURFACES, TRAY_ONLY, EXCLUDED, surfaceTools, toolsGroup } from '../resources/js/settings/tools.js';
import { createSettings } from '../resources/js/settings-registry.js';

const TOOLBAR = readFileSync(new URL('../resources/js/components/toolbar.js', import.meta.url), 'utf8');

// The tray's render (between the TRAY markers) and `_trayItem`'s case labels.
export function trayFromSource(src) {
  const begin = src.indexOf('TRAY:BEGIN');
  const end = src.indexOf('TRAY:END');
  const block = begin >= 0 && end > begin ? src.slice(src.indexOf('-->', begin) + 3, src.lastIndexOf('<!--', end)) : null;
  const m = src.indexOf('  _trayItem(id) {');
  const body = m >= 0 ? src.slice(m, src.indexOf('\n  }\n', m)) : '';
  const cases = [...body.matchAll(/^\s+case '([^']+)':/gm)].map((x) => x[1]);
  return { block, cases };
}

// Every way the two surfaces can drift apart, as a list of problems ([] = in sync).
export function mirrorProblems({ tools, surfaces, trayOnly, excluded, src }) {
  const p = [];
  const ids = tools.map((t) => t.id);
  const isTool = new Set(ids);
  const held = (id) => trayOnly[id]?.holds || [];
  const trayTools = [];
  for (const id of surfaces.tray) {
    if (isTool.has(id)) trayTools.push(id);
    else if (!trayOnly[id]) p.push(`tray draws ${id}, which is neither a tool nor declared in TRAY_ONLY`);
    for (const h of held(id)) trayTools.push(h);
  }
  for (const [name, list] of [['tray', trayTools], ['host', surfaces.host]]) {
    const seen = new Set();
    for (const id of list) {
      if (seen.has(id)) p.push(`${name} lists ${id} twice`);
      seen.add(id);
      if (!isTool.has(id)) p.push(`${name} lists ${id}, which is not a tool`);
      if (excluded[name]?.[id]) p.push(`${name} lists ${id} and also excludes it`);
    }
    for (const id of ids) {
      if (!seen.has(id) && !excluded[name]?.[id]) p.push(`${id} is not on the ${name} surface and has no named exclusion`);
    }
    for (const [id, why] of Object.entries(excluded[name] || {})) {
      if (!isTool.has(id)) p.push(`${name} excludes ${id}, which is not a tool`);
      if (typeof why !== 'string' || why.length < 10) p.push(`${name} excludes ${id} without saying why`);
    }
  }
  for (const [id, d] of Object.entries(trayOnly)) {
    if (!surfaces.tray.includes(id)) p.push(`TRAY_ONLY ${id} is not in SURFACES.tray`);
    if (typeof d.why !== 'string' || d.why.length < 10) p.push(`TRAY_ONLY ${id} does not say why`);
  }
  const { block, cases } = trayFromSource(src);
  if (block === null) p.push('the tray render has no TRAY:BEGIN / TRAY:END markers');
  else if (block.replace(/\s+/g, '') !== '${SURFACES.tray.map((id)=>this._trayItem(id))}') {
    p.push('the tray draws something besides SURFACES.tray through _trayItem');
  }
  const caseSet = new Set(cases);
  for (const c of cases) if (!surfaces.tray.includes(c)) p.push(`_trayItem draws ${c}, which SURFACES.tray does not declare`);
  for (const id of surfaces.tray) if (!caseSet.has(id)) p.push(`SURFACES.tray declares ${id}, which _trayItem does not draw`);
  for (const m of src.matchAll(/settings\.run\('([^']+)'/g)) {
    if (m[1].startsWith('tools.') && !isTool.has(m[1])) p.push(`toolbar runs ${m[1]}, which is not a tool`);
  }
  return p;
}

const REAL = { tools: TOOLS, surfaces: SURFACES, trayOnly: TRAY_ONLY, excluded: EXCLUDED, src: TOOLBAR };

test('the tray and the host list mirror each other (every tool on both, or a named exclusion)', () => {
  assert.deepEqual(mirrorProblems(REAL), []);
});

test("the host's list is the registry's tools group, in SURFACES.host order", () => {
  // tools.pinnedBar is present only while the docked pinned bar is on screen.
  const s = createSettings({ groups: [toolsGroup], deps: {} });
  assert.deepEqual(s.snapshot().entries.map((e) => e.id), SURFACES.host.filter((id) => id !== 'tools.pinnedBar'));
  const docked = createSettings({ groups: [toolsGroup], deps: { manager: { pip: { barDocked: true } } } });
  assert.deepEqual(docked.snapshot().entries.map((e) => e.id), [...SURFACES.host]);
  assert.deepEqual(surfaceTools('host'), [...SURFACES.host]);
});

test('the check fires on drift (fixtures): a tool missing from a surface, an undeclared tray item, a stray tray button', () => {
  const extra = { ...TOOLS[0], id: 'tools.newThing' };
  assert.ok(mirrorProblems({ ...REAL, tools: [...TOOLS, extra] }).some((x) => x.includes('tools.newThing is not on the tray')),
    'a tool registered for the host but not drawn in the tray');
  assert.ok(mirrorProblems({ ...REAL, surfaces: { ...SURFACES, host: SURFACES.host.filter((x) => x !== 'tools.reader') } })
    .some((x) => x.includes('tools.reader is not on the host')), 'a tool dropped from the host list');
  assert.deepEqual(mirrorProblems({
    ...REAL,
    surfaces: { ...SURFACES, host: SURFACES.host.filter((x) => x !== 'tools.reader') },
    excluded: { ...EXCLUDED, host: { ...EXCLUDED.host, 'tools.reader': 'A host has its own reader, so it is left out here.' } },
  }), [], 'the same, with a named exclusion: fine');
  const strayCase = TOOLBAR.replace("      case 'tools.reader':", "      case 'tools.newButton':\n        return '';\n      case 'tools.reader':");
  assert.ok(mirrorProblems({ ...REAL, src: strayCase }).some((x) => x.includes('tools.newButton')), 'a tray item nobody declared');
  const strayBtn = TOOLBAR.replace('<!-- TRAY:END', '<button class="tbtn">new</button>\n        <!-- TRAY:END');
  assert.ok(mirrorProblems({ ...REAL, src: strayBtn }).some((x) => x.includes('besides SURFACES.tray')), 'a button drawn outside _trayItem');
  assert.ok(mirrorProblems({ ...REAL, surfaces: { ...SURFACES, tray: [...SURFACES.tray, 'tray.mystery'] } })
    .some((x) => x.includes('tray.mystery')), 'a tray id that is neither a tool nor TRAY_ONLY');
});

test('pinning the focused window is on neither surface (user, 2026-11-17)', () => {
  assert.equal(TOOLS.some((t) => t.id === 'tools.addFocused'), false);
  assert.equal(TOOLBAR.includes('aria-label="Pin or unpin the focused window"'), false);
});

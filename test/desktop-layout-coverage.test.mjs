// Coverage lint of the desktop layout-invariant driver (item 254). Run with:
//
//     node --test test/
//
// The rule: EVERY module in resources/js/components/ (each defines a custom element that
// draws a panel, bar, overlay or grid, or renders a section of one) is opened by a surface
// of screenshots/harness/desktop-layout-surfaces.js (the registry verify-desktop-layout.js
// walks), or is in that file's EXEMPT list with a reason. So a new component cannot ship
// without the desktop layout check covering it, or a written reason a desktop never draws
// it. The user (2026-12-01): "our tests on desktop are insufficient — the overlapping would
// have been a bug either way."
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { SURFACES, EXEMPT, coverage } = require('../screenshots/harness/desktop-layout-surfaces.js');
const COMPONENTS = join(here, '..', 'resources', 'js', 'components');
const files = () => readdirSync(COMPONENTS).filter((f) => f.endsWith('.js')).sort();

test('every component is covered by a desktop layout surface or exempt with a reason', () => {
  const c = coverage(files());
  assert.deepEqual(c.uncovered, [], `components the desktop layout driver does not open: ${c.uncovered.join(', ')} — add each to a surface in screenshots/harness/desktop-layout-surfaces.js (and a scenario in verify-desktop-layout.js), or to EXEMPT with the reason a desktop never draws it`);
  assert.deepEqual(c.stale, [], `registry names that are not components: ${c.stale.join(', ')}`);
  assert.deepEqual(c.noReason, [], `EXEMPT entries without a reason: ${c.noReason.join(', ')}`);
});

test('the lint fires: a new component that nobody registered is reported (fixture)', () => {
  const c = coverage([...files(), 'fake-new-panel.js']);
  assert.deepEqual(c.uncovered, ['fake-new-panel.js']);
});

test('the lint fires: a registry entry for a component that is gone is reported (fixture)', () => {
  const c = coverage(files().filter((f) => f !== 'sidebar.js'));
  assert.ok(c.stale.includes('sidebar.js'), JSON.stringify(c));
});

test('the lint fires: an exemption without a reason is reported (fixture)', () => {
  const c = coverage([...files(), 'fake-popup.js'], SURFACES, [...EXEMPT, { component: 'fake-popup.js', why: '' }]);
  assert.deepEqual(c.uncovered, []);
  assert.deepEqual(c.noReason, ['fake-popup.js']);
});

test('every surface of the registry has a scenario in the driver', () => {
  const src = readFileSync(join(here, '..', 'screenshots', 'harness', 'verify-desktop-layout.js'), 'utf8');
  const m = src.match(/const SCENARIOS = \{([\s\S]*?)\};/);
  assert.ok(m, 'verify-desktop-layout.js declares SCENARIOS');
  for (const s of SURFACES) assert.match(m[1], new RegExp(`(^|[\\s{,'])${s.id.replace('-', '\\-')}'?\\s*:`), `surface ${s.id} has no scenario`);
});

test('the driver is a required page driver', () => {
  const req = readFileSync(join(here, '..', 'screenshots', 'harness', 'REQUIRED-DRIVERS'), 'utf8');
  assert.match(req, /^verify-desktop-layout\.js\s+#\s*\S/m);
});

// Every page colour drawn through a chrome variable (`var(--ttg-c-<hex>, …)`) must be mapped by the
// light themes, or that part of the screen stays dark under them (user, 2026-12-04: the service bar
// stayed dark under the cream theme while everything around it turned light). A key a light theme
// does not map falls back to its dark original. KNOWN lists the gaps that predate this check, each
// with where it is drawn; a new unmapped key fails, and a KNOWN key that becomes mapped (or unused)
// fails as stale so the list only shrinks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { CHROME } from '../resources/js/term-theme.js';

const LIGHT = ['light', 'cream'];
const ROOT = new URL('../resources/js/', import.meta.url).pathname;
// Status and accent colours that read on both light and dark bars (dots, badges, warnings), or
// gaps owned by a later item. Key -> reason.
const KNOWN = {
  'f0a742': 'amber highlight (Exposé, switcher, copy, toolbar): readable on both',
  '9aa6d6': 'Exposé secondary text: predates this check',
  'ffd479': 'help overlay key colour: predates this check',
  '0a0c18': 'last-used panel shade: predates this check',
  '555555': 'sidebar copy border: predates this check',
  '3fb950': 'services status dot (up): status colour',
  'd29922': 'services status dot (checking): status colour',
  'ff7b72': 'services status dot (down): status colour',
  'e0a33a': 'sidebar copy highlight: predates this check',
  'f2c774': 'sidebar/toolbar pin gold: readable on both',
  'ff8a80': 'toolbar alert text: status colour',
  'ff5c78': 'toolbar alert: status colour',
  '7a5a24': 'toolbar badge shade: predates this check',
  '7a2438': 'toolbar badge shade: predates this check',
  'aa3333': 'toolbar alert shade: status colour',
  '2a1902': 'toolbar badge shade: predates this check',
  'd99aa8': 'toolbar alert text: status colour',
  'ffb454': 'toolbar working amber: status colour',
  'e74c3c': 'stoplight red: status colour',
  'f5c542': 'stoplight amber: status colour',
};

const walk = (d) => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
});

function unmapped() {
  const out = new Map();
  for (const f of walk(ROOT)) {
    for (const m of readFileSync(f, 'utf8').matchAll(/var\(--ttg-c-([0-9a-f]{6}(?:-rgb)?)/g)) {
      if (LIGHT.every((t) => CHROME[t][m[1]])) continue;
      if (!out.has(m[1])) out.set(m[1], new Set());
      out.get(m[1]).add(relative(ROOT, f));
    }
  }
  return out;
}

test('every chrome colour the page draws is mapped by the light themes (or KNOWN with a reason)', () => {
  const miss = unmapped();
  const fresh = [...miss].filter(([k]) => !(k in KNOWN)).map(([k, f]) => `${k} (${[...f].join(', ')})`);
  assert.deepEqual(fresh, [], `unmapped under ${LIGHT.join('/')}: map them in term-theme.js CHROME or use a mapped key`);
});

test('KNOWN has no stale entries', () => {
  const miss = unmapped();
  const stale = Object.keys(KNOWN).filter((k) => !miss.has(k));
  assert.deepEqual(stale, [], 'mapped or no longer used: remove from KNOWN');
});

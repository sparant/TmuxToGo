// Guard (item 293): the view-ring classes are set only by resources/js/focus-ring.js. A component
// that adds or toggles them itself is a second source of the ring rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { RING_CLASSES } from '../resources/js/focus-ring.js';

const ROOT = new URL('../resources/js/', import.meta.url).pathname;
const CLASSES = Object.values(RING_CLASSES);

export function offenders(files) {
  const bad = [];
  for (const [name, src] of files) {
    if (name === 'focus-ring.js') continue;
    for (const c of CLASSES) if (src.includes(c)) bad.push(`${name}: ${c}`);
  }
  return bad;
}
function walk(d, out = []) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (f === 'vendor') continue;
    if (statSync(p).isDirectory()) walk(p, out); else if (f.endsWith('.js')) out.push(p);
  }
  return out;
}

test('no component sets a view-ring class outside focus-ring.js', () => {
  const files = walk(ROOT).map((p) => [p.slice(ROOT.length), readFileSync(p, 'utf8')]);
  assert.ok(files.length > 50);
  assert.deepEqual(offenders(files), []);
});
test('the guard fires on a component that sets a ring class itself (fixture)', () => {
  assert.deepEqual(offenders([['x.js', "el.classList.add('has-keys')"], ['focus-ring.js', "'has-keys'"]]), ['x.js: has-keys']);
});
test('the guard stays quiet on clean code (fixture)', () => {
  assert.deepEqual(offenders([['x.js', "el.classList.add('focused')"]]), []);
});

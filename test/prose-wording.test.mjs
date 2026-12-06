// Item 320: the switch is called "Prose text" everywhere a user can read it, never "Smart text".
// Ids, setting keys ('smart' mode value, proseText) are unchanged on purpose; only wording is checked,
// and only outside comment lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'js');

export function smartTextLines(src) {
  return src.split('\n').map((l, i) => [i + 1, l])
    .filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l) && /smart text/i.test(l.replace(/\s\/\/.*$/, '')))
    .map(([n]) => n);
}

function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
}

test('lint fixture: fires on a visible "Smart text", quiet on a comment and on "Prose text"', () => {
  assert.deepEqual(smartTextLines("const a = 'Smart text on';\n// Smart text\nconst b = 'Prose text';"), [1]);
  assert.deepEqual(smartTextLines("x(); // Smart text note\n"), []);
});

test('no user-visible "Smart text" in resources/js', () => {
  const bad = walk(root).flatMap((f) => smartTextLines(fs.readFileSync(f, 'utf8')).map((n) => `${path.relative(root, f)}:${n}`));
  assert.deepEqual(bad, []);
});

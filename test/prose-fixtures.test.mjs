// Prose font (item 278): every user example is a permanent regression case. test/fixtures/
// prose-fixtures.json lists each fixture with its origin and what it must look like as data;
// this test checks every entry against prose-classify.js, and fails when a fixture file has no
// entry or an entry has no file (user, 2026-12-03: "are we collecting these examples all as test
// cases … that rule sets in the future can be judged against for regressions?").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { toCells, screenPlan, typingBlock } from '../resources/js/prose-classify.js';
import { markdownSpans } from '../resources/js/prose-markdown.js';

const DIR = fileURLToPath(new URL('./fixtures/', import.meta.url));
const MANIFEST = 'prose-fixtures.json';

// Problems between a fixture directory and its manifest: a fixture file (*.txt, *.raw) without an
// entry, an entry whose file is missing, an entry without an origin, a duplicate name.
export function manifestProblems(dir) {
  const m = JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8'));
  const out = [];
  const listed = new Set();
  const names = new Set();
  for (const f of m.fixtures) {
    if (names.has(f.name)) out.push(`duplicate entry ${f.name}`);
    names.add(f.name);
    if (!f.origin) out.push(`${f.name}: no origin`);
    if (!existsSync(join(dir, f.file))) out.push(`${f.name}: no file ${f.file}`);
    listed.add(f.file);
  }
  for (const f of readdirSync(dir)) if (/\.(txt|raw)$/.test(f) && !listed.has(f)) out.push(`${f}: no manifest entry`);
  return out;
}

const manifest = JSON.parse(readFileSync(join(DIR, MANIFEST), 'utf8'));

test('every fixture has a manifest entry and every entry has a file (and an origin)', () => {
  assert.deepEqual(manifestProblems(DIR), []);
});

test('…and the check fires: a stray fixture, a missing file', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'prose-fx-'));
  try {
    for (const f of readdirSync(DIR)) copyFileSync(join(DIR, f), join(tmp, f));
    writeFileSync(join(tmp, 'stray.txt'), 'a new user example\n');
    assert.deepEqual(manifestProblems(tmp).filter((p) => !/claude-fullscreen/.test(p)), ['stray.txt: no manifest entry']);
    rmSync(join(tmp, 'stray.txt'));
    rmSync(join(tmp, 'dua.txt'));
    assert.deepEqual(manifestProblems(tmp).filter((p) => !/claude-fullscreen/.test(p)), ['dua: no file dua.txt']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

const PIN = { L: 'left', R: 'right', '~': '' };
const kindOf = (r) => (r.kind === 'draw' ? 'D' : r.mono ? 'A' : 'T');

for (const f of manifest.fixtures.filter((x) => x.unit !== false)) {
  test(`fixture ${f.name}: ${f.origin}`, () => {
    const lines = readFileSync(join(DIR, f.file), 'utf8').replace(/\n$/, '').split('\n').map(toCells);
    const width = f.width || Math.max(...lines.map((l) => l.length));
    assert.ok(lines.every((l) => l.length <= width), `${f.name}: a line is wider than width ${width}`);
    const rows = lines.map((l) => l.concat(Array(width - l.length).fill(' ')));
    const cursor = f.cursor ? { x: f.cursor.col, y: f.cursor.row } : null;
    const P = screenPlan(rows, { cursor });
    const show = (y) => JSON.stringify(P[y].runs.map((r) => [r.start, r.end, kindOf(r), r.pin || '~', r.text]));
    const prose = (y) => P[y].runs.some((r) => r.kind === 'text' && !r.mono);
    for (const y of f.prose) assert.ok(prose(y), `row ${y} has a friendly-font run: ${show(y)} ${P[y].why}`);
    for (const y of f.mono) assert.ok(!prose(y), `row ${y} has no friendly-font run: ${show(y)}`);
    for (const [y, text, pin, kind = 'T'] of f.runs) {
      const r = P[y].runs.find((x) => x.text === text);
      assert.ok(r, `row ${y}: a run ${JSON.stringify(text)}: ${show(y)}`);
      assert.equal(kindOf(r), kind, `row ${y} ${JSON.stringify(text)}: kind`);
      assert.equal(r.pin, PIN[pin], `row ${y} ${JSON.stringify(text)}: pin ${pin}: ${show(y)}`);
    }
    for (const [edge, col, ys] of f.columns) {
      for (const y of ys) {
        const r = P[y].runs.find((x) => (edge === 'start' ? x.start === col : x.end === col));
        const ok = r && (r.kind === 'draw' || r.mono ? !!r.pin : r.pin === (edge === 'start' ? 'left' : 'right'));
        assert.ok(ok, `column ${edge} ${col}, row ${y}: ${show(y)}`);
      }
    }
    for (const y of f.flows || []) assert.ok(P[y].runs.slice(1).every((r) => !r.pin), `row ${y}: only its first run is pinned: ${show(y)}`);
    if (f.typing) assert.deepEqual(typingBlock(rows, cursor.y), f.typing, 'the typing block');
    // Markdown marks inside the row's prose runs (prose-markdown.js).
    const marksOf = (y) => P[y].runs.filter((r) => r.kind === 'text' && !r.mono)
      .flatMap((r) => markdownSpans(r.text, r.start > 0 ? rows[y][r.start - 1] : ''));
    for (const [y, text, role] of f.marks || []) {
      assert.ok(marksOf(y).some((m) => m.text === text && m.role === role), `row ${y}: mark ${role} ${JSON.stringify(text)}: ${JSON.stringify(marksOf(y))}`);
    }
    for (const y of f.nomarks || []) assert.deepEqual(marksOf(y), [], `row ${y}: no marks`);
  });
}

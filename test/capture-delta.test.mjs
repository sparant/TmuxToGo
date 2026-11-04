// The browser half of capture replies that carry only what changed
// (webtty/capture_delta.go, request "v":2). Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CaptureCache, applyRowDelta } from '../resources/js/capture-cache.js';

const b64 = (s) => btoa(s);
const rowsOf = (data) => atob(data).split('\r\n');
const screen = (...rows) => b64(rows.join('\r\n'));

const cap = (over) => ({
  windowId: '@1', sessionName: 's', index: 0, name: 'w', cols: 80, rows: 3,
  capturedAt: 100, data: screen('a', 'b', 'c'), hash: 'h1aaaaaaaaaaaaaa', gen: 1, ...over,
});

function cache() {
  const c = new CaptureCache(() => {});
  const events = [];
  c.addEventListener('update', (e) => events.push(e.detail.captures));
  return { c, events };
}

test('a row delta replaces just its rows, and can grow or shrink the screen', () => {
  const data = screen('one', 'two', 'three');
  assert.deepEqual(rowsOf(applyRowDelta(data, { n: 3, rows: { 1: b64('TWO') } })), ['one', 'TWO', 'three']);
  assert.deepEqual(rowsOf(applyRowDelta(data, { n: 2, rows: {} })), ['one', 'two']);
  assert.deepEqual(rowsOf(applyRowDelta(data, { n: 5, rows: { 4: b64('five') } })), ['one', 'two', 'three', '', 'five']);
});

test('UTF-8 and colour codes survive a delta byte for byte', () => {
  const utf8 = (s) => String.fromCharCode(...new TextEncoder().encode(s));
  const data = b64([utf8('\x1b[2m22:28:46 · Ctrl-C\x1b[0m'), utf8('◑ claude')].join('\r\n'));
  const out = applyRowDelta(data, { n: 2, rows: { 1: b64(utf8('◐ claude')) } });
  const bytes = Uint8Array.from(atob(out), (ch) => ch.charCodeAt(0));
  assert.equal(new TextDecoder().decode(bytes), '\x1b[2m22:28:46 · Ctrl-C\x1b[0m\r\n◐ claude');
});

test('a delta against the screen held is applied, and names the new hash', () => {
  const { c } = cache();
  c.ingest({ epoch: 'e', captures: [cap()] });
  c.ingest({ epoch: 'e', captures: [cap({ data: '', hash: 'h2bbbbbbbbbbbbbb', gen: 2, capturedAt: 102,
    delta: { base: 'h1aaaaaaaaaaaaaa', n: 3, rows: { 2: b64('C') } } })] });
  const got = c.get('@1');
  assert.deepEqual(rowsOf(got.data), ['a', 'b', 'C']);
  assert.equal(got.hash, 'h2bbbbbbbbbbbbbb');
  assert.equal(got.delta, undefined, 'what is held is a whole screen');
  assert.ok(!got.unchanged);
});

test('a delta against a screen no longer held is dropped', () => {
  const { c } = cache();
  c.ingest({ epoch: 'e', captures: [cap()] });
  c.ingest({ epoch: 'e', captures: [cap({ data: '', hash: 'h3', gen: 2,
    delta: { base: 'something-else', n: 3, rows: { 0: b64('X') } } })] });
  assert.equal(c.get('@1').hash, 'h1aaaaaaaaaaaaaa');
  assert.deepEqual(rowsOf(c.get('@1').data), ['a', 'b', 'c']);
});

test('a delta reaches every placement of a linked window', () => {
  const { c } = cache();
  c.ingest({ epoch: 'e', captures: [cap(), cap({ sessionName: 't', index: 4 })] });
  const delta = { base: 'h1aaaaaaaaaaaaaa', n: 3, rows: { 0: b64('A') } };
  c.ingest({ epoch: 'e', captures: [
    cap({ data: '', hash: 'h2', gen: 2, delta }), cap({ sessionName: 't', index: 4, data: '', hash: 'h2', gen: 2, delta }),
  ] });
  for (const p of c.byPlacement.values()) assert.deepEqual(rowsOf(p.data), ['A', 'b', 'c']);
});

test('a window listed as same is re-dated on every placement and marked unchanged', () => {
  const { c, events } = cache();
  c.ingest({ epoch: 'e', captures: [cap(), cap({ sessionName: 't', index: 4 })] });
  c.ingest({ epoch: 'e', captures: [], same: [{ w: '@1', t: 160, g: 7, h: 'h1aaaaaaaaaa' }] });
  const last = events.at(-1);
  assert.equal(last.length, 2);
  assert.ok(last.every((x) => x.unchanged && x.capturedAt === 160 && x.gen === 7));
  assert.equal(c.get('@1').capturedAt, 160, 'an unchanged screen is still a fresh one');
  assert.equal(c.get('@1').data, cap().data);
  assert.ok([...c.byPlacement.values()].every((p) => p.capturedAt === 160));
});

test('same for a screen no longer held, or an older gen, is dropped', () => {
  const { c } = cache();
  c.ingest({ epoch: 'e', captures: [cap({ gen: 5 })] });
  c.ingest({ epoch: 'e', captures: [], same: [{ w: '@1', t: 160, g: 7, h: 'zzzzzzzzzzzz' }] });
  c.ingest({ epoch: 'e', captures: [], same: [{ w: '@1', t: 170, g: 3, h: 'h1aaaaaaaaaa' }] });
  c.ingest({ epoch: 'e', captures: [], same: [{ w: '@9', t: 170, g: 9, h: 'h1aaaaaaaaaa' }] });
  assert.equal(c.get('@1').capturedAt, 100);
  assert.equal(c.get('@9'), undefined);
});

test('an all-windows reply keeps the placements of windows it lists as same', () => {
  const { c } = cache();
  c.ingest({ epoch: 'e', captures: [cap(), cap({ windowId: '@2', hash: 'h2' })] });
  c.ingest({ epoch: 'e', full: true, captures: [cap({ gen: 2 })], same: [] });
  assert.equal(c.byPlacement.size, 1, 'a window it does not list is gone');
  c.ingest({ epoch: 'e', captures: [cap({ windowId: '@2', hash: 'h2', gen: 3 })] });
  c.ingest({ epoch: 'e', full: true, captures: [], same: [
    { w: '@1', t: 200, g: 4, h: 'h1aaaaaaaaaa' }, { w: '@2', t: 200, g: 4, h: 'h2' },
  ] });
  assert.equal(c.byPlacement.size, 2);
});

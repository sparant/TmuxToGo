// Pinned finds — the pin set, and turning a terminal row into the spans the
// highlight layer draws. Run with:
//
//     node --test test/
//
// The cell-column arithmetic is the part worth pinning down: a highlight one
// cell off is a highlight over the wrong text, and the cases that get it wrong
// (wide glyphs, which xterm stores as a cell plus an empty zero-width cell)
// look fine on an ASCII screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PinSet, MAX_PINS, PIN_COLORS, pinRegExp, rowText, matchRow, spansKey,
} from '../resources/js/find-highlights.js';

// A row of xterm-ish cells from a string, wide glyphs taking two cells.
function cells(s, wide = new Set()) {
  const out = [];
  for (const ch of s) {
    if (wide.has(ch)) {
      out.push({ getChars: () => ch, getWidth: () => 2 });
      out.push({ getChars: () => '', getWidth: () => 0 });
    } else {
      out.push({ getChars: () => ch, getWidth: () => 1 });
    }
  }
  return out;
}
const row = (s, wide) => { const c = cells(s, wide); return rowText((x) => c[x], c.length); };

test('pins get distinct colours, in order, and keep them', () => {
  const changes = [];
  const set = new PinSet({ onChange: () => changes.push(set.pins.length) });
  const a = set.add({ query: 'error' });
  const b = set.add({ query: 'warn' });
  assert.deepEqual([a.color, b.color], [0, 1]);
  set.remove(a.id);
  const c = set.add({ query: 'info' });
  assert.equal(c.color, 0, 'the freed colour is reused');
  assert.equal(b.color, 1, 'removing a pin never repaints the others');
  assert.deepEqual(changes, [1, 2, 1, 2]);
});

test('the same find is one pin; options make it a different find', () => {
  const set = new PinSet();
  const a = set.add({ query: 'foo' });
  assert.equal(set.add({ query: 'foo' }), a);
  assert.notEqual(set.add({ query: 'foo', caseSensitive: true }), a);
  assert.equal(set.pins.length, 2);
  assert.equal(set.find({ query: 'foo', caseSensitive: true, regex: false }).caseSensitive, true);
});

test('nothing is pinned that cannot be drawn', () => {
  const set = new PinSet();
  assert.equal(set.add({ query: '' }), null);
  assert.equal(set.add({ query: '(', regex: true }), null);
  for (let i = 0; i < MAX_PINS; i++) assert.ok(set.add({ query: `q${i}` }));
  assert.equal(set.add({ query: 'one too many' }), null);
});

test('hidden pins are kept but not matched; colours cycle to a free one', () => {
  const set = new PinSet();
  const a = set.add({ query: 'a' });
  set.add({ query: 'b' });
  set.toggleHidden(a.id);
  assert.deepEqual(set.matchers().map((m) => m.pin.query), ['b']);
  set.cycleColor(a.id);
  assert.equal(a.color, 2, 'skips the colour b holds');
});

test('storage round-trip drops what it must not trust', () => {
  const set = new PinSet();
  set.add({ query: 'a' });
  set.add({ query: 'x+', regex: true, caseSensitive: true });
  const back = new PinSet();
  back.load([...set.toJSON(), { query: '(', regex: true }, { query: 7 }, null, { query: 'a' }]);
  assert.deepEqual(back.toJSON(), set.toJSON());
  const clash = new PinSet();
  clash.load([{ query: 'p', color: 3 }, { query: 'q', color: 3 }, { query: 'r', color: 99 }]);
  assert.deepEqual(clash.pins.map((p) => p.color), [3, 0, 1]);
});

test('plain pins are literal; case follows the option', () => {
  assert.equal(pinRegExp({ query: 'a.b' }).test('axb'), false);
  assert.equal(pinRegExp({ query: 'FOO' }).test('foo'), true);
  assert.equal(pinRegExp({ query: 'FOO', caseSensitive: true }).test('foo'), false);
});

test('a row maps text back to cell columns', () => {
  const set = new PinSet();
  set.add({ query: 'err' });
  const spans = matchRow(row('an err and ERR'), set.matchers());
  assert.deepEqual(spans.map(({ x, w }) => [x, w]), [[3, 3], [11, 3]]);
});

test('wide glyphs before and inside a match shift and widen it correctly', () => {
  const set = new PinSet();
  set.add({ query: '界x' });
  set.add({ query: 'tail' });
  // 世 and 界 are two cells each: "世界x tail" is cells 世(0,1) 界(2,3) x(4) ' '(5) tail(6..9)
  const spans = matchRow(row('世界x tail', new Set(['世', '界'])), set.matchers());
  assert.deepEqual(spans.map(({ x, w, color }) => [x, w, color]), [[2, 3, 0], [6, 4, 1]]);
});

test('several pins can mark the same text; empty matches and blank rows draw nothing', () => {
  const set = new PinSet();
  set.add({ query: 'abc' });
  set.add({ query: 'b' });
  set.add({ query: 'z*', regex: true });
  const spans = matchRow(row('abc'), set.matchers());
  assert.deepEqual(spans.map(({ x, w, color }) => [x, w, color]), [[0, 3, 0], [1, 1, 1]]);
  assert.deepEqual(matchRow(row('     '), set.matchers()), []);
});

test('the row key changes exactly when the drawing would', () => {
  const a = spansKey([{ x: 1, w: 2, color: 0 }]);
  assert.equal(a, spansKey([{ x: 1, w: 2, color: 0, pinId: 9 }]));
  assert.notEqual(a, spansKey([{ x: 1, w: 2, color: 1 }]));
  assert.equal(PIN_COLORS.length, MAX_PINS);
});

test('the find in progress is drawn in its own style, unless it is pinned', async () => {
  const { activeMatchers, styleOf, ACTIVE_COLOR, ACTIVE_STYLE } = await import('../resources/js/find-highlights.js');
  const set = new PinSet();
  const find = { query: 'err', caseSensitive: false, regex: false };
  const [m] = activeMatchers(find, set);
  assert.equal(m.pin.color, ACTIVE_COLOR);
  assert.deepEqual(matchRow(row('an err'), [m]).map(({ x, w, color }) => [x, w, color]), [[3, 3, ACTIVE_COLOR]]);
  assert.equal(styleOf(ACTIVE_COLOR), ACTIVE_STYLE);
  assert.equal(styleOf(1), PIN_COLORS[1]);
  set.add(find);
  assert.deepEqual(activeMatchers(find, set), [], 'a pinned find is drawn by its pin');
  assert.deepEqual(activeMatchers({ query: 'err', caseSensitive: true }, set).length, 1, 'other options: a different find');
  assert.deepEqual(activeMatchers({ query: '' }, set), []);
  assert.deepEqual(activeMatchers({ query: '(', regex: true }, set), []);
});

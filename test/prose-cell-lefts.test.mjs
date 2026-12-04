// ProseLayer._cellLefts: where xterm drew each cell, read from its row's elements (item 278).
// After the terminal narrows (a bigger text size on the phone: 41 → 34 columns at 17 px) xterm
// keeps an unwrapped line's old length and its DOM renderer writes the cells past the last
// column into the row's last element. Those characters are inside the element's width, so they
// must count in its advance; the layer once spread the whole width over the row's cells only
// (11.65 px a cell instead of 11, a pinned run 33 px right of its column by column 26).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProseLayer } from '../resources/js/prose-layer.js';

function layerFor(screenWidth) {
  const noop = () => ({ dispose() {} });
  const term = {
    onRender: noop, onResize: noop, onSelectionChange: noop, cols: 0, rows: 0,
    element: { querySelector: () => ({ offsetWidth: screenWidth }) },
    options: {}, buffer: { active: {} },
  };
  return new ProseLayer(term, { mode: { get: () => 'mono', subscribe: () => () => {} } });
}
// One element per span: [text, left, width].
const row = (spans) => ({ childNodes: spans.map(([text, left, width]) => ({ nodeType: 1, textContent: text, getBoundingClientRect: () => ({ left, width }) })) });
const cellsOf = (s, n) => { const c = Array.from(s.slice(0, n)); while (c.length < n) c.push(' '); return c; };
const SR = { left: 0, width: 374 };

test('a row exactly the width of the screen: column × cell width', () => {
  const text = 'gitlist          0.00%    3.2Mi   ';
  const L = layerFor(374)._cellLefts(row([[text, 0, 34 * 11]]), cellsOf(text, 34), SR, 11);
  assert.equal(L[26], 286);
  assert.equal(L[34], 374);
});

test('text past the last column counts in the element\'s advance', () => {
  const text = '   3                              e:';   // 36 characters on a 34-column screen
  const L = layerFor(374)._cellLefts(row([[text, 0, text.length * 11]]), cellsOf(text, 34), SR, 11);
  assert.ok(Math.abs(L[3] - 33) < 1e-9, `col 3 at ${L[3]}`);
  assert.ok(Math.abs(L[26] - 286) < 1e-9, `col 26 at ${L[26]} (the old reading spread 396 px over 34 cells: 302.8)`);
  assert.ok(Math.abs(L[34] - 374) < 1e-9);
});

test('a wide character past the last column counts as two cells', () => {
  const text = 'ab' + ' '.repeat(32) + '日x';             // 34 cells + 日 (2) + x (1)
  const L = layerFor(374)._cellLefts(row([[text, 0, 37 * 11]]), cellsOf(text, 34), SR, 11);
  assert.ok(Math.abs(L[20] - 220) < 1e-9, `col 20 at ${L[20]}`);
});

test('several spans: only the last one carries the text past the edge', () => {
  const a = 'NAME  '; const b = 'value' + ' '.repeat(23) + 'tail';  // 6 + 28 cells, then 4 past
  const L = layerFor(374)._cellLefts(row([[a, 0, 66], [b, 66, (b.length) * 11]]), cellsOf(a + b, 34), SR, 11);
  assert.ok(Math.abs(L[6] - 66) < 1e-9);
  assert.ok(Math.abs(L[30] - 330) < 1e-9, `col 30 at ${L[30]}`);
});

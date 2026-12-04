// The prose layer's contrast rule (resources/js/prose-color.js), as xterm's minimumContrastRatio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureContrast, contrast, parseColor } from '../resources/js/prose-color.js';

test('dark text on a black cell is lightened to the ratio (a light theme, 4.5)', () => {
  const c = ensureContrast('#3b3a36', '#000000', 4.5);
  assert.notEqual(c, '#3b3a36');
  assert.ok(contrast(parseColor(c), [0, 0, 0]) >= 4.5, c);
});

test('light text on a light cell is darkened; readable text is unchanged; min 1 is off', () => {
  const c = ensureContrast('#eeeeec', '#f9f9f7', 4.5);
  assert.ok(contrast(parseColor(c), parseColor('#f9f9f7')) >= 4.5, c);
  assert.equal(ensureContrast('#1f1e1d', '#f9f9f7', 4.5), '#1f1e1d');
  assert.equal(ensureContrast('#3b3a36', '#000000', 1), '#3b3a36');
  assert.equal(ensureContrast('rgb(10, 10, 10)', 'nonsense', 4.5), 'rgb(10, 10, 10)');
});

test('parseColor reads #rrggbb, #rgb and rgb()', () => {
  assert.deepEqual(parseColor('#ff8000'), [255, 128, 0]);
  assert.deepEqual(parseColor('#f80'), [255, 136, 0]);
  assert.deepEqual(parseColor('rgba(1, 2, 3, 0.5)'), [1, 2, 3]);
});

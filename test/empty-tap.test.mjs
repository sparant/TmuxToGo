import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyTapAction, PressKind } from '../resources/js/empty-tap.js';

const el = (...c) => ({ classList: { contains: (x) => c.includes(x) } });
const host = el();
const base = { pointerType: 'touch', host, blanks: ['grid', 'head'] };

test('touch tap on a blank container closes', () => {
  assert.equal(emptyTapAction({ ...base, path: [el('grid'), host] }), 'close');
  assert.equal(emptyTapAction({ ...base, path: [host] }), 'close');
});
test('a tile, row or control does not', () => {
  assert.equal(emptyTapAction({ ...base, path: [el('tile'), el('grid'), host] }), 'none');
  assert.equal(emptyTapAction({ ...base, path: [el('x'), host] }), 'none');
});
test('mouse, pen and a panel region keep their behaviour', () => {
  assert.equal(emptyTapAction({ ...base, pointerType: 'mouse', path: [el('grid')] }), 'none');
  assert.equal(emptyTapAction({ ...base, path: [el('grid')], active: false }), 'none');
  assert.equal(emptyTapAction({ ...base, path: [] }), 'none');
});
test('PressKind remembers the last pointer', () => {
  const p = new PressKind(); p.note({ pointerType: 'touch' }); assert.equal(p.type, 'touch');
});

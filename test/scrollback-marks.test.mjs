import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lineHash, newMark, resolveMarks, logicalLines, MarkStore, MARK_CONTEXT, MAX_MARKS,
  capKey, seesMark, inPageCapture,
} from '../resources/js/scrollback-marks.js';

const buf = (n, f = (i) => `line ${i}`) => Array.from({ length: n }, (_, i) => f(i));

test('a mark is found again by its line and the lines above it', () => {
  const lines = buf(50);
  const m = newMark({ windowId: '@1', lines: lines.slice(20, 30) });
  assert.equal(m.text, 'line 29');
  assert.equal(m.ctx.length, MARK_CONTEXT);
  assert.equal(resolveMarks([m], lines).get(m.id), 29);
  // The oldest rows trimmed off the top: the line moves, the mark follows it.
  assert.equal(resolveMarks([m], lines.slice(15)).get(m.id), 14);
  // …even when some of its context went with them.
  assert.equal(resolveMarks([m], lines.slice(25)).get(m.id), 4);
  // Gone with them: not found.
  assert.equal(resolveMarks([m], lines.slice(30)).has(m.id), false);
});

test('identical lines are told apart by their context', () => {
  const lines = ['a', 'b', '$ ', 'out 1', 'c', '$ ', 'out 2', '$ '];
  const first = newMark({ windowId: '@1', lines: lines.slice(0, 3) });
  const second = newMark({ windowId: '@1', lines: lines.slice(0, 6) });
  const got = resolveMarks([first, second], lines);
  assert.equal(got.get(first.id), 2);
  assert.equal(got.get(second.id), 5);
});

test('the same lines printed twice: the newest wins', () => {
  const block = buf(12, (i) => `x${i}`);
  const m = newMark({ windowId: '@1', lines: block });
  assert.equal(resolveMarks([m], [...block, ...block]).get(m.id), 23);
});

test('a live-pane mark matches its prompt line as it grows', () => {
  const m = newMark({ windowId: '@1', lines: ['one', 'two', '$ '], prefix: true });
  assert.equal(m.prefix, true);
  assert.equal(resolveMarks([m], ['one', 'two', '$ make test', 'ok']).get(m.id), 2);
  // An empty cursor line marks the last line above it with anything on it.
  const e = newMark({ windowId: '@1', lines: ['one', 'two', '', ''], prefix: true });
  assert.equal(e.text, 'two');
  assert.equal(e.prefix, false);
  assert.equal(resolveMarks([e], ['one', 'two', 'three']).get(e.id), 1);
});

test('logical lines join wrapped rows and keep where each starts', () => {
  const rows = [
    { text: 'abc', wrapped: false },
    { text: 'defgh  ', wrapped: false },
    { text: 'ij', wrapped: true },
    { text: 'k ', wrapped: false },
  ];
  const { lines, starts } = logicalLines(rows.length, (i) => rows[i]);
  assert.deepEqual(lines, ['abc', 'defgh  ij', 'k']);
  assert.deepEqual(starts, [0, 1, 3]);
});

test('the store dedupes, caps, prunes by window and survives a round trip', () => {
  let changes = 0;
  const s = new MarkStore({ onChange: () => changes++ });
  const a = s.add(newMark({ windowId: '@1', paneId: '%1', lines: ['x', 'y'] }));
  assert.equal(s.add(newMark({ windowId: '@1', paneId: '%1', lines: ['x', 'y'] })), a);
  s.add(newMark({ windowId: '@2', paneId: '%2', lines: ['z'] }));
  assert.equal(changes, 2);
  assert.equal(s.forPane('@1', '%1').length, 1);
  assert.equal(s.forPane('@1', '%9').length, 0);
  const t = new MarkStore();
  t.load(JSON.parse(JSON.stringify(s.toJSON())).concat([{ id: 'bad' }]));
  assert.equal(t.marks.length, 2);
  t.keepWindows(new Set(['@2']));
  assert.deepEqual(t.marks.map((m) => m.windowId), ['@2']);
  for (let i = 0; i < MAX_MARKS + 5; i++) s.add(newMark({ windowId: '@1', lines: [`l${i}`] }));
  assert.equal(s.marks.length, MAX_MARKS);
  assert.equal(lineHash('').length, 8);
});

test('a mark of a capture is seen by that capture, not by this page\'s other ones', () => {
  const mine = capKey(1, 'tabA');
  const m = newMark({ windowId: '@1', lines: ['x'], cap: mine });
  assert.equal(seesMark(m, mine, 'tabA'), true);
  assert.equal(seesMark(m, capKey(2, 'tabA'), 'tabA'), false);
});

test('a mark of no capture, or of another page\'s capture, is an ordinary mark everywhere', () => {
  const plain = newMark({ windowId: '@1', lines: ['x'] });
  const foreign = newMark({ windowId: '@1', lines: ['x'], cap: capKey(1, 'tabB') });
  assert.equal(seesMark(plain, capKey(2, 'tabA'), 'tabA'), true);
  assert.equal(seesMark(foreign, capKey(2, 'tabA'), 'tabA'), true);
});

test('the same line marked in two captures is two marks; a capture\'s marks go with it', () => {
  const store = new MarkStore();
  const a = store.add(newMark({ windowId: '@1', lines: ['ctx', 'x'], cap: 'tabA:1' }));
  const b = store.add(newMark({ windowId: '@1', lines: ['ctx', 'x'], cap: 'tabA:2' }));
  assert.notEqual(a.id, b.id);
  assert.deepEqual(store.ofCapture('tabA:1').map((m) => m.id), [a.id]);
  store.release(a.id);
  assert.equal(store.get(a.id).cap, '');
  assert.deepEqual(store.ofCapture('tabA:1'), []);
});

test('a mark\'s capture survives the store\'s round trip', () => {
  const store = new MarkStore();
  store.add(newMark({ windowId: '@1', lines: ['x'], cap: 'tabA:3' }));
  const again = new MarkStore();
  again.load(JSON.parse(JSON.stringify(store.toJSON())));
  assert.equal(again.marks[0].cap, 'tabA:3');
});

test('only a mark of this page\'s capture goes with its capture', () => {
  assert.equal(inPageCapture(newMark({ windowId: '@1', lines: ['x'], cap: 'tabA:1' }), 'tabA'), true);
  assert.equal(inPageCapture(newMark({ windowId: '@1', lines: ['x'], cap: 'tabB:1' }), 'tabA'), false);
  assert.equal(inPageCapture(newMark({ windowId: '@1', lines: ['x'] }), 'tabA'), false);
});

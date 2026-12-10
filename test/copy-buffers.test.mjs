// Unit tests for copy-buffers.js — the clipboard RING (N slots, a write slot that
// moves on and wraps) and the separate PINNED list. Run with:
//
//     node --test test/
//
// The module is import-free, so it loads cleanly under node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CopyBuffers, previewText, entryMeta, isEmptyEntry, PREVIEW_CHARS, PERSIST_BUDGET,
  slotName, pinName, isSlotName, isPinName, clampSize, RING_DEFAULT, RING_MIN, RING_MAX,
} from '../resources/js/copy-buffers.js';

const ring = (r) => r.slots.map((e) => (e ? e.text : null));
const pins = (r) => r.pins.map((e) => e.text);
const fill = (r, ...ts) => ts.forEach((t) => r.copy(t));

// ---- the ring -----------------------------------------------------------------

test('a fresh ring has ten empty slots, the write slot on 1, nothing pinned', () => {
  const r = new CopyBuffers();
  assert.equal(RING_DEFAULT, 10);
  assert.equal(r.size, 10);
  assert.equal(r.writeSlot, 1);
  assert.deepEqual(ring(r), new Array(10).fill(null));
  assert.deepEqual(pins(r), []);
  assert.equal(r.pristine, true);
  assert.equal(r.focused, null);
  assert.equal(r.text, '');
});

test('a copy goes into the write slot, which then moves to the next', () => {
  const r = new CopyBuffers();
  const e = r.copy('alpha');
  assert.equal(r.slotOf(e.id), 1);
  assert.equal(r.writeSlot, 2);
  r.copy('beta');
  assert.deepEqual(ring(r).slice(0, 3), ['alpha', 'beta', null]);
  assert.equal(r.writeSlot, 3);
  assert.equal(r.text, 'beta');
  assert.equal(r.pristine, false);
});

test('wrap-around: the write slot comes back to 1 and overwrites the OLDEST first', () => {
  const r = new CopyBuffers({ size: 5 });
  fill(r, 'a', 'b', 'c', 'd', 'e');
  assert.equal(r.writeSlot, 1);
  r.copy('f');
  assert.deepEqual(ring(r), ['f', 'b', 'c', 'd', 'e']);
  r.copy('g');
  assert.deepEqual(ring(r), ['f', 'g', 'c', 'd', 'e']);
  assert.equal(r.writeSlot, 3);
});

test('the same text arriving twice fills one slot, and an empty copy records nothing', () => {
  const r = new CopyBuffers();
  r.copy('alpha');
  r.copy('alpha');
  assert.equal(r.ringCount, 1);
  assert.equal(r.writeSlot, 2);
  assert.equal(r.copy(''), null);
  assert.equal(r.copy(null), null);
  assert.equal(r.ringCount, 1);
});

test('clear one empties just that slot and leaves the write slot alone', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b', 'c');
  const gone = r.clearSlot(2);
  assert.equal(gone.text, 'b');
  assert.deepEqual(ring(r).slice(0, 4), ['a', null, 'c', null]);
  assert.equal(r.writeSlot, 4);
  assert.equal(r.clearSlot(2), null, 'an empty slot has nothing to clear');
  assert.equal(r.clearSlot(99), null);
});

test('clearing the focused entry leaves nothing focused', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b');
  assert.equal(r.text, 'b');
  r.clearSlot(2);
  assert.equal(r.focused, null);
  assert.equal(r.text, '');
});

test('clear all empties the ring and returns what it held', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b', 'c');
  const gone = r.clearRing();
  assert.deepEqual(gone.map((e) => e.text), ['a', 'b', 'c']);
  assert.deepEqual(ring(r), new Array(10).fill(null));
  assert.equal(r.size, 10);
});

test('moving the write slot: the next copy lands there, then it moves on', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b');
  assert.equal(r.setNext(7), true);
  assert.equal(r.writeSlot, 7);
  r.copy('c');
  assert.equal(ring(r)[6], 'c');
  assert.equal(r.writeSlot, 8);
  assert.equal(r.setNext(0), false);
  assert.equal(r.setNext(11), false);
  assert.equal(r.setNext('x'), false);
  assert.equal(r.writeSlot, 8, 'a refused move changes nothing');
});

test('moving the write slot onto a filled slot overwrites it', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b', 'c');
  r.setNext(1);
  r.copy('z');
  assert.deepEqual(ring(r).slice(0, 3), ['z', 'b', 'c']);
});

test('shrinking drops the highest slots and wraps the write slot', () => {
  const r = new CopyBuffers();
  for (let i = 1; i <= 10; i++) r.copy('t' + i);
  assert.equal(r.writeSlot, 1);
  r.setNext(9);
  const dropped = r.resize(5);
  assert.deepEqual(dropped.map((e) => e.text), ['t6', 't7', 't8', 't9', 't10']);
  assert.deepEqual(ring(r), ['t1', 't2', 't3', 't4', 't5']);
  assert.equal(r.size, 5);
  assert.equal(r.writeSlot, 1, 'the write slot fell off the end, so it wraps to 1');
});

test('shrinking keeps a write slot that still fits; growing adds empty slots', () => {
  const r = new CopyBuffers();
  r.setNext(3);
  r.resize(8);
  assert.equal(r.writeSlot, 3);
  r.resize(12);
  assert.equal(r.size, 12);
  assert.equal(r.slots.length, 12);
  assert.equal(r.slots[11], null);
  assert.deepEqual(r.resize(12), []);
});

test('the size is clamped to 5..50', () => {
  assert.equal(RING_MIN, 5);
  assert.equal(RING_MAX, 50);
  assert.equal(clampSize(1), 5);
  assert.equal(clampSize(500), 50);
  assert.equal(clampSize('nope'), 10);
  const r = new CopyBuffers();
  r.resize(2);
  assert.equal(r.size, 5);
  r.resize(99);
  assert.equal(r.size, 50);
});

test('a shrink that drops the focused entry leaves nothing focused', () => {
  const r = new CopyBuffers();
  r.setNext(9);
  r.copy('far');
  assert.equal(r.text, 'far');
  r.resize(5);
  assert.equal(r.focused, null);
});

// ---- pinned -------------------------------------------------------------------

test('a pin MOVES the entry out of the ring and empties its slot', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b', 'c');
  const p = r.pin(2);
  assert.equal(p.text, 'b');
  assert.deepEqual(ring(r).slice(0, 3), ['a', null, 'c']);
  assert.deepEqual(pins(r), ['b']);
  assert.equal(r.slotOf(p.id), 0);
  assert.equal(r.isPinned(p.id), true);
  assert.equal(r.writeSlot, 4, 'the write slot does not move: the ring never skips a slot');
  assert.equal(r.pin(2), null, 'an empty slot cannot be pinned');
  assert.equal(r.pin(99), null);
});

test('pinning the focused entry keeps it focused, now as a pinned one', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b');
  const p = r.pin(2);
  assert.equal(r.focusId, p.id);
  assert.equal(r.text, 'b');
});

test('pinned entries are never overwritten by copies, however many go round', () => {
  const r = new CopyBuffers({ size: 5 });
  r.copy('keep');
  r.pin(1);
  for (let i = 0; i < 12; i++) r.copy('x' + i);
  assert.deepEqual(pins(r), ['keep']);
});

test('clear all leaves Pinned untouched', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b', 'c');
  r.pin(1);
  r.pin(3);
  r.clearRing();
  assert.deepEqual(pins(r), ['a', 'c']);
  assert.equal(r.ringCount, 0);
});

test('remove one pinned entry', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b', 'c');
  const a = r.pin(1);
  r.pin(2);
  assert.equal(r.removePin(a.id).text, 'a');
  assert.deepEqual(pins(r), ['b']);
  assert.equal(r.removePin(a.id), null);
  assert.equal(r.removePin('nope'), null);
});

test('clear Pinned empties it and leaves the ring alone', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b', 'c');
  r.pin(1);
  r.pin(2);
  const gone = r.clearPinned();
  assert.equal(gone.length, 2);
  assert.deepEqual(pins(r), []);
  assert.deepEqual(ring(r).slice(0, 3), [null, null, 'c']);
});

test('reorder Pinned by moving one to an index', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b', 'c');
  const [a, b, c] = [r.pin(1), r.pin(2), r.pin(3)];
  assert.deepEqual(pins(r), ['a', 'b', 'c']);
  assert.equal(r.movePin(c.id, 0), true);
  assert.deepEqual(pins(r), ['c', 'a', 'b']);
  assert.equal(r.movePin(c.id, 0), false, 'already there');
  assert.equal(r.movePin(a.id, 99), true, 'an index past the end clamps to the last place');
  assert.deepEqual(pins(r), ['c', 'b', 'a']);
  assert.equal(r.movePin('nope', 0), false);
  assert.equal(b.text, 'b');
});

test('unpin puts the entry back in the write slot, like a copy', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b');
  const a = r.pin(1);
  const back = r.unpin(a.id);
  assert.equal(back.slot, 3);
  assert.deepEqual(ring(r).slice(0, 4), [null, 'b', 'a', null]);
  assert.deepEqual(pins(r), []);
  assert.equal(r.writeSlot, 4);
  assert.equal(r.unpin(a.id), null);
});

test('clearing the focused pinned entry leaves nothing focused', () => {
  const r = new CopyBuffers();
  r.copy('a');
  r.pin(1);
  r.clearPinned();
  assert.equal(r.focused, null);
});

// ---- focus --------------------------------------------------------------------

test('a copy focuses the entry it made, and focus can move to a pinned one', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b');
  const a = r.pin(1);
  assert.equal(r.text, 'b');
  r.focus(a.id);
  assert.equal(r.text, 'a');
  assert.equal(r.focus('nope'), null);
  assert.equal(r.text, 'a');
});

test('step walks Pinned then the ring and clamps at both ends', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b', 'c');
  r.pin(1);
  // order: a (pinned), b, c
  r.focus(r.entries[0].id);
  assert.equal(r.step(-1), null);
  assert.equal(r.step(1).text, 'b');
  assert.equal(r.step(1).text, 'c');
  assert.equal(r.step(1), null);
  assert.equal(r.text, 'c');
});

test('step with nothing focused starts at the top, or the bottom going up', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b');
  r.clearSlot(2);
  assert.equal(r.focused, null);
  assert.equal(r.step(1).text, 'a');
  const e = new CopyBuffers();
  assert.equal(e.step(1), null);
});

test('remove clears a ring slot or removes a pin, by id', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b');
  const a = r.pin(1);
  r.remove(r.entries.find((e) => e.text === 'b').id);
  assert.equal(r.ringCount, 0);
  r.remove(a.id);
  assert.deepEqual(pins(r), []);
  assert.equal(r.remove('nope'), null);
});

// ---- helpers ------------------------------------------------------------------

test('the preview collapses whitespace so a multi-line copy is identifiable', () => {
  assert.equal(previewText('  git   status\n\n  # note '), 'git status # note');
});

test('the preview ellipsizes rather than running past the row', () => {
  const long = 'x'.repeat(PREVIEW_CHARS + 40);
  const p = previewText(long);
  assert.equal(p.length, PREVIEW_CHARS + 1, 'cut to the limit plus the ellipsis');
  assert.ok(p.endsWith('…'));
});

test('text that fits is shown whole, with no ellipsis', () => {
  assert.equal(previewText('short'), 'short');
});

test('the meta says how big a buffer is, and says nothing when the preview is all of it', () => {
  assert.deepEqual(entryMeta('one line'), { lines: 1, chars: 8, whole: true });
  const multi = entryMeta('a\nb\nc');
  assert.equal(multi.lines, 3);
  assert.equal(multi.chars, 5);
  assert.equal(multi.whole, false, 'a preview that hides two lines must not claim to be whole');
  assert.equal(entryMeta('x'.repeat(PREVIEW_CHARS + 1)).whole, false);
  assert.equal(entryMeta('').chars, 0);
});

// --- persistence ---------------------------------------------------------------

test('an empty entry is recognised', () => {
  assert.equal(isEmptyEntry(null), true);
  assert.equal(isEmptyEntry({ text: '' }), true);
  assert.equal(isEmptyEntry({ text: 'x' }), false);
});

test('buffer names: two-digit slots and pin ids', () => {
  assert.equal(slotName(3), 'ttg-clip-03');
  assert.equal(slotName(12), 'ttg-clip-12');
  assert.equal(pinName('abc1'), 'ttg-pin-abc1');
  assert.equal(isSlotName('ttg-clip-07'), true);
  assert.equal(isSlotName('ttg-clip-7'), false);
  assert.equal(isSlotName('buffer0'), false);
  assert.equal(isPinName('ttg-pin-x'), true);
  assert.equal(isPinName('ttg-clip-01'), false);
});

// ---- persistence --------------------------------------------------------------

test('a ring survives a round trip through toJSON, pinned and write slot included', () => {
  const r = new CopyBuffers({ size: 7 });
  fill(r, 'a', 'b', 'c');
  r.pin(1);
  r.setNext(5);
  const back = new CopyBuffers(JSON.parse(JSON.stringify(r.toJSON())));
  assert.equal(back.size, 7);
  assert.equal(back.writeSlot, 5);
  assert.deepEqual(ring(back), ring(r));
  assert.deepEqual(pins(back), ['a']);
  assert.equal(back.focusId, r.focusId);
});

test('restored ids never collide with newly minted ones', () => {
  const r = new CopyBuffers();
  fill(r, 'a', 'b');
  const back = new CopyBuffers(r.toJSON());
  const e = back.copy('c');
  const ids = back.entries.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(e.id);
});

test('an over-budget ring drops whole entries, never half of one', () => {
  const r = new CopyBuffers();
  fill(r, 'a'.repeat(50), 'b'.repeat(50), 'c'.repeat(50));
  const blob = r.toJSON({ budget: 120 });
  const kept = blob.slots.filter(Boolean).map((e) => e.text);
  assert.ok(kept.every((t) => t.length === 50));
  assert.ok(kept.length < 3);
  assert.ok(kept.includes('c'.repeat(50)), 'the focused entry is kept');
});

test('pinned entries are kept before ring slots when the budget is short', () => {
  const r = new CopyBuffers();
  fill(r, 'p'.repeat(60), 'q'.repeat(60));
  r.pin(1);
  r.focus(r.slots[1].id);
  const blob = r.toJSON({ budget: 130 });
  assert.equal(blob.pins.length, 1);
});

test('the default budget is generous enough for ordinary use', () => {
  assert.ok(PERSIST_BUDGET >= 64 * 1024);
});

test('a malformed blob reads as a fresh ring rather than throwing', () => {
  for (const bad of [null, undefined, 5, 'x', [], { slots: 'no' }, { slots: [5, null, { text: 3 }], pins: [{ id: '!!', text: 'x' }, null], size: 'big', next: 99 }]) {
    const r = new CopyBuffers(bad);
    assert.equal(r.size, 10);
    assert.equal(r.pristine, true);
    assert.equal(r.writeSlot, 1);
  }
});

test('a blob pointing at a focus that is not in it focuses nothing', () => {
  const r = new CopyBuffers({ slots: [{ id: 'b1', text: 'a' }], focus: 'b9' });
  assert.equal(r.focused, null);
});

// ---- sync with the server's ring ----------------------------------------------

const refs = (...pairs) => pairs.map(([name, created]) => ({ name, created, size: 1 }));
const textMap = (o) => new Map(Object.entries(o).map(([k, [created, text]]) => [k, { created, text }]));

test('sync: slots and pins from the server become entries, in the server\'s order', () => {
  const r = new CopyBuffers();
  const changed = r.sync(
    refs([slotName(1), 5], [slotName(3), 6], [pinName('z9'), 7], [pinName('a1'), 8]),
    textMap({ [slotName(1)]: [5, 'one'], [slotName(3)]: [6, 'three'], [pinName('z9')]: [7, 'zed'], [pinName('a1')]: [8, 'ay'] }),
    { size: 10, next: 4, pins: ['a1', 'z9'] });
  assert.equal(changed, true);
  assert.deepEqual(ring(r).slice(0, 4), ['one', null, 'three', null]);
  assert.deepEqual(pins(r), ['ay', 'zed']);
  assert.equal(r.writeSlot, 4);
  assert.deepEqual(r.pins.map((p) => p.id), ['a1', 'z9']);
  assert.equal(r.sync(refs([slotName(1), 5]), textMap({}), { size: 10, next: 4, pins: [] }), true);
});

test('sync: the server size and write slot are adopted; a smaller size drops slots', () => {
  const r = new CopyBuffers();
  r.sync([], textMap({}), { size: 6, next: 5, pins: [] });
  assert.equal(r.size, 6);
  assert.equal(r.writeSlot, 5);
});

test('sync: a buffer whose text is not fetched yet is left out until it is', () => {
  const r = new CopyBuffers();
  r.sync(refs([slotName(2), 1]), textMap({}), { size: 10, next: 1, pins: [] });
  assert.equal(r.ringCount, 0);
  r.sync(refs([slotName(2), 1]), textMap({ [slotName(2)]: [1, 'late'] }), { size: 10, next: 1, pins: [] });
  assert.deepEqual(ring(r).slice(0, 3), [null, 'late', null]);
});

test("sync: this tab's own pending write binds to its buffer instead of doubling", () => {
  const r = new CopyBuffers();
  const e = r.copy('mine');
  const first = r.slots[0];
  assert.equal(first, e);
  r.sync(refs([slotName(1), 4]), textMap({ [slotName(1)]: [4, 'mine'] }), { size: 10, next: 2, pins: [] });
  assert.equal(r.slots[0].id, e.id, 'the same entry, now bound');
  assert.deepEqual(r.slots[0].buf, { name: slotName(1), created: 4 });
  assert.equal(r.ringCount, 1);
});

test('sync: a slot cleared elsewhere empties here, focused or not; a local entry stays', () => {
  const r = new CopyBuffers();
  r.sync(refs([slotName(1), 1], [slotName(2), 2]), textMap({ [slotName(1)]: [1, 'one'], [slotName(2)]: [2, 'two'] }), { size: 10, next: 3, pins: [] });
  r.focus(r.slots[1].id);
  r.setNext(5);
  r.copy('local-only');
  r.slots[4].buf = undefined;
  r.sync([], textMap({}), { size: 10, next: 6, pins: [] });
  assert.deepEqual(ring(r).slice(0, 5), [null, null, null, null, 'local-only']);
  assert.equal(r.focusId, r.slots[4].id, 'the copy made since is focused');
  r.focus(r.slots[4].id);
  r.clearSlot(5);
  assert.equal(r.focused, null);
});

test('sync: a slot that changed elsewhere takes the new text once it is in, keeping focus', () => {
  const r = new CopyBuffers();
  r.sync(refs([slotName(1), 1]), textMap({ [slotName(1)]: [1, 'old'] }), { size: 10, next: 2, pins: [] });
  r.focus(r.slots[0].id);
  r.sync(refs([slotName(1), 9]), textMap({}), { size: 10, next: 2, pins: [] });
  assert.equal(r.text, 'old', 'waiting for the text');
  r.sync(refs([slotName(1), 9]), textMap({ [slotName(1)]: [9, 'new'] }), { size: 10, next: 2, pins: [] });
  assert.equal(r.text, 'new');
  assert.equal(r.focused.text, 'new');
});

test('sync: a local pin the server has not heard of stays; a bound pin it dropped goes', () => {
  const r = new CopyBuffers();
  r.sync(refs([pinName('k1'), 1]), textMap({ [pinName('k1')]: [1, 'kept'] }), { size: 10, next: 1, pins: ['k1'] });
  r.copy('local');
  r.pin(1);
  assert.deepEqual(pins(r), ['kept', 'local']);
  r.sync([], textMap({}), { size: 10, next: 2, pins: [] });
  assert.deepEqual(pins(r), ['local']);
});

test('sync: a pin the server now lists binds without a second fetch', () => {
  const r = new CopyBuffers();
  r.copy('x');
  const p = r.pin(1);
  r.sync(refs([pinName(p.id), 3]), textMap({}), { size: 10, next: 2, pins: [p.id] });
  assert.deepEqual(r.pins[0].buf, { name: pinName(p.id), created: 3 });
});

test('sync: an unusable list or no ring state (old server) changes nothing', () => {
  const r = new CopyBuffers();
  r.copy('local');
  assert.equal(r.sync(null, textMap({}), { size: 10, next: 1, pins: [] }), false);
  assert.equal(r.sync([], textMap({}), null), false);
  assert.equal(r.sync([], textMap({}), undefined), false);
  assert.deepEqual(ring(r).slice(0, 1), ['local']);
});

test('bind ties an entry to the buffer its write landed in, unless its text moved on', () => {
  const r = new CopyBuffers();
  const e = r.copy('text');
  assert.equal(r.bind(e.id, { name: slotName(1), created: 1 }, 'other'), false);
  assert.equal(r.bind('nope', { name: slotName(1), created: 1 }, 'text'), false);
  assert.equal(r.bind(e.id, { name: '', created: 1 }, 'text'), false);
  assert.equal(r.bind(e.id, { name: slotName(1), created: 1 }, 'text'), true);
  assert.deepEqual(e.buf, { name: slotName(1), created: 1 });
});

test('bindings survive a reload', () => {
  const r = new CopyBuffers();
  const e = r.copy('text');
  r.bind(e.id, { name: slotName(1), created: 1 }, 'text');
  const back = new CopyBuffers(r.toJSON());
  assert.deepEqual(back.slots[0].buf, { name: slotName(1), created: 1 });
});

test('sync: the focused entry goes with its cleared slot, leaving nothing focused', () => {
  const r = new CopyBuffers();
  r.sync(refs([slotName(2), 2]), textMap({ [slotName(2)]: [2, 'two'] }), { size: 10, next: 3, pins: [] });
  r.focus(r.slots[1].id);
  r.sync([], textMap({}), { size: 10, next: 3, pins: [] });
  assert.equal(r.ringCount, 0);
  assert.equal(r.focused, null);
});

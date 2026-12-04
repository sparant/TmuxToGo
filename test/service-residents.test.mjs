import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ResidentServices } from '../resources/js/service-residents.js';

const mk = () => ({ frame: {} });

test('open creates once and returns the same object', () => {
  const r = new ResidentServices();
  let made = 0;
  const a = r.open('a', () => { made++; return mk(); });
  assert.equal(r.open('a', () => { made++; return mk(); }), a);
  assert.equal(made, 1);
  assert.equal(a.name, 'a');
  assert.equal(r.size, 1);
});

test('hide keeps it open; show brings back the same object', () => {
  const r = new ResidentServices();
  const a = r.open('a', mk);
  r.show('a', 'u1');
  assert.equal(r.shownIn('u1'), a);
  assert.equal(r.hide('a'), true);
  assert.equal(r.shownIn('u1'), null);
  assert.equal(r.has('a'), true);
  r.show('a', 'u1');
  assert.equal(r.shownIn('u1'), a);
  assert.equal(r.get('a'), a);
});

test('showing another in the same place hides the first, both stay resident', () => {
  const r = new ResidentServices();
  const a = r.open('a', mk); const b = r.open('b', mk);
  r.show('a', 'u1');
  const hidden = r.show('b', 'u1');
  assert.deepEqual(hidden, [a]);
  assert.equal(a.shown, false);
  assert.equal(b.shown, true);
  assert.equal(r.size, 2);
});

test('hideIn hides what a place shows; other places untouched', () => {
  const r = new ResidentServices();
  const a = r.open('a', mk); const b = r.open('b', mk);
  r.show('a', 'u1'); r.show('b', 'u2');
  assert.deepEqual(r.hideIn('u1'), [a]);
  assert.equal(b.shown, true);
});

test('close removes the entry; reopening makes a new one', () => {
  const r = new ResidentServices();
  const a = r.open('a', mk);
  r.show('a', 'u1');
  assert.equal(r.close('a'), a);
  assert.equal(r.has('a'), false);
  assert.equal(r.shownIn('u1'), null);
  assert.equal(r.close('a'), null);
  assert.notEqual(r.open('a', mk), a);
});

test('a service removed from the configuration closes its resident', () => {
  const r = new ResidentServices();
  const a = r.open('a', mk); r.open('b', mk);
  const gone = r.closeMissing((n) => n === 'b');
  assert.deepEqual(gone, [a]);
  assert.deepEqual(r.names(), ['b']);
});

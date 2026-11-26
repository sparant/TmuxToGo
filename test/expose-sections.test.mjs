// Exposé sorted by session/name, in sections (resources/js/expose-sections.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionSections, sectionEntries, isItemEntry, CAPTURES_SECTION } from '../resources/js/expose-sections.js';

const w = (sessionName, windowId) => ({ sessionName, windowId, index: 0, name: windowId });
const cap = (id, src) => ({ item: { id: `cap:${id}`, windowId: src }, windowId: `cap:${id}`, sessionName: '' });
const ids = (list) => list.map((e) => e.windowId);
const shape = (secs) => secs.map((s) => [s.label, ids(s.entries)]);

test('one section per session, in the sort order, headed by the session name', () => {
  const wins = [w('alpha', '@1'), w('alpha', '@2'), w('beta', '@3')];
  assert.deepEqual(shape(sessionSections(wins)), [['alpha', ['@1', '@2']], ['beta', ['@3']]]);
});

test('a capture follows the window it came from, captures in capture order', () => {
  const wins = [w('alpha', '@1'), w('alpha', '@2'), w('beta', '@3')];
  const items = [cap('a', '@3'), cap('b', '@1'), cap('c', '@1')];
  assert.deepEqual(shape(sessionSections(wins, items)),
    [['alpha', ['@1', 'cap:b', 'cap:c', '@2']], ['beta', ['@3', 'cap:a']]]);
  assert.deepEqual(ids(sectionEntries(wins, items)), ['@1', 'cap:b', 'cap:c', '@2', '@3', 'cap:a']);
});

test('a window linked into two sessions: its captures follow its first tile only', () => {
  const wins = [w('alpha', '@1'), w('beta', '@1')];
  assert.deepEqual(shape(sessionSections(wins, [cap('a', '@1')])),
    [['alpha', ['@1', 'cap:a']], ['beta', ['@1']]]);
});

test('source window gone: a last "Captures" section', () => {
  const wins = [w('alpha', '@1')];
  const secs = sessionSections(wins, [cap('a', '@9'), cap('b', ''), cap('c', '@1')]);
  assert.deepEqual(shape(secs), [['alpha', ['@1', 'cap:c']], ['Captures', ['cap:a', 'cap:b']]]);
  assert.equal(secs[1].id, CAPTURES_SECTION.id);
});

test('source window hidden by a filter but known: the end of its session, in session order', () => {
  const known = [w('alpha', '@1'), w('beta', '@2'), w('beta', '@3'), w('gamma', '@4')];
  // The filter shows @3 and @4 only; a capture of @2 (beta, hidden) and of @1 (alpha, hidden).
  const secs = sessionSections([known[2], known[3]], [cap('a', '@2'), cap('b', '@1')], known);
  assert.deepEqual(shape(secs), [['alpha', ['cap:b']], ['beta', ['@3', 'cap:a']], ['gamma', ['@4']]]);
});

test('empty sections are left out (a filter that hides a whole session)', () => {
  const known = [w('alpha', '@1'), w('beta', '@2')];
  assert.deepEqual(shape(sessionSections([known[1]], [], known)), [['beta', ['@2']]]);
  assert.deepEqual(sessionSections([], []), []);
});

test('sectioning the flattened order again changes nothing (filter re-sections)', () => {
  const wins = [w('alpha', '@1'), w('alpha', '@2'), w('beta', '@3')];
  const flat = sectionEntries(wins, [cap('a', '@2'), cap('b', '@1'), cap('c', '@7'), cap('d', '@2')]);
  const again = sectionEntries(flat.filter((e) => !isItemEntry(e)), flat.filter(isItemEntry), wins);
  assert.deepEqual(ids(again), ids(flat));
  assert.deepEqual(ids(flat), ['@1', 'cap:b', '@2', 'cap:a', 'cap:d', '@3', 'cap:c']);
});

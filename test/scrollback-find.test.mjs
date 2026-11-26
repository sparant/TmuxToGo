// Find in scrollback — matching, the tmux search it hands over, and the
// session's read/reveal choreography. Run with:
//
//     node --test test/
//
// tmuxSearchFor is a contract with pkg/tmux/find.go and with tmux itself: the
// search it composes must land on the match the browser found, from a cursor
// one cell before it, under tmux's smart-case rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compileQuery, findMatches, tmuxSearchFor, anchorIndex, bufferLines, countLabel,
  distanceLabel, escapeERE, FindSession, BUFFER_STALE_MS, REVEAL_DEBOUNCE_MS,
} from '../resources/js/scrollback-find.js';

const lines = [
  'row 1 Foo foo',
  'nothing here',
  'a.b axb FOO',
  '',
  'tail foo',
];

const all = (q, opts) => findMatches(lines, compileQuery(q, opts).re).matches
  .map((m) => `${m.line}:${m.col}:${m.text}`);

test('plain text is literal, case-insensitive by default', () => {
  assert.deepEqual(all('foo'), ['0:6:Foo', '0:10:foo', '2:8:FOO', '4:5:foo']);
  // A dot is a dot, not "any character".
  assert.deepEqual(all('a.b'), ['2:0:a.b']);
});

test('the case toggle is real, in both directions', () => {
  assert.deepEqual(all('foo', { caseSensitive: true }), ['0:10:foo', '4:5:foo']);
  assert.deepEqual(all('FOO', { caseSensitive: true }), ['2:8:FOO']);
});

test('regex mode, and a bad pattern says why instead of matching nothing', () => {
  assert.deepEqual(all('a.b', { regex: true }), ['2:0:a.b', '2:4:axb']);
  assert.deepEqual(all('^\\w+ \\d', { regex: true }), ['0:0:row 1']);
  const bad = compileQuery('(', { regex: true });
  assert.ok(bad.error, 'an unterminated group is reported');
  assert.equal(compileQuery(''), null);
});

test('empty matches are skipped, not counted between every character', () => {
  assert.deepEqual(all('x*', { regex: true }), ['2:5:x']);
});

test('columns count characters, not UTF-16 units', () => {
  // The emoji is two UTF-16 units but one character; tmux's cursor-right
  // moves by characters, so the column must too.
  const m = findMatches(['😀 hit'], compileQuery('hit').re).matches[0];
  assert.equal(m.col, 2);
  assert.equal(m.index, 3);
});

test('the match list is capped, and says so', () => {
  const many = Array.from({ length: 50 }, () => 'e e e');
  const r = findMatches(many, compileQuery('e').re, 100);
  assert.equal(r.matches.length, 100);
  assert.equal(r.truncated, true);
});

test('tmux search: insensitive lowercases, so smart-case ignores case', () => {
  assert.deepEqual(tmuxSearchFor('FOO', 'FoO'), { regex: false, text: 'foo' });
});

test('tmux search: sensitive with an uppercase letter is already sensitive', () => {
  assert.deepEqual(tmuxSearchFor('Foo', 'Foo', { caseSensitive: true }), { regex: false, text: 'Foo' });
  // No letters at all: case cannot matter.
  assert.deepEqual(tmuxSearchFor('42;', '42;', { caseSensitive: true }), { regex: false, text: '42;' });
});

test('tmux search: sensitive all-lowercase becomes a regex carrying (A){0}', () => {
  assert.deepEqual(tmuxSearchFor('a.b', 'a.b', { caseSensitive: true }),
    { regex: true, text: 'a\\.b(A){0}' });
  // tmux's test is ASCII: a non-ASCII capital does not make it sensitive.
  assert.deepEqual(tmuxSearchFor('élan', 'élan', { caseSensitive: true }),
    { regex: true, text: 'élan(A){0}' });
});

test('tmux search: regex mode searches for the matched TEXT, never the pattern', () => {
  // JavaScript's \d is not POSIX; tmux gets the literal it can land on.
  assert.deepEqual(tmuxSearchFor('row 1', '^\\w+ \\d', { regex: true }), { regex: false, text: 'row 1' });
  assert.deepEqual(tmuxSearchFor('axb', 'a.b', { regex: true, caseSensitive: true }),
    { regex: true, text: 'axb(A){0}' });
});

test('tmux search: a very long match is cut to a prefix that still lands', () => {
  const long = 'x'.repeat(500);
  assert.equal(tmuxSearchFor(long, long).text.length, 200);
});

test('ERE escaping covers every POSIX special', () => {
  assert.equal(escapeERE('.[]()*+?{}|^$\\'), '\\.\\[\\]\\(\\)\\*\\+\\?\\{\\}\\|\\^\\$\\\\');
});

test('the anchor keeps a refined query on the match in view', () => {
  const ms = [{ line: 1 }, { line: 5 }, { line: 9 }];
  assert.equal(anchorIndex(ms), 2, 'no anchor: the newest match');
  assert.equal(anchorIndex(ms, 6), 1, 'the newest at or above the anchor');
  assert.equal(anchorIndex(ms, 0), 0, 'everything below: the oldest');
  assert.equal(anchorIndex([], 3), -1);
});

test('labels', () => {
  assert.deepEqual(bufferLines('a\nb\n'), ['a', 'b']);
  assert.equal(countLabel({ query: 'x', matches: [1, 2, 3], index: 0, status: 'ready' }), '1 of 3');
  assert.equal(countLabel({ query: 'x', matches: [1], index: 0, truncated: true, status: 'ready' }), '1 of 1+');
  assert.equal(countLabel({ query: 'x', matches: [], index: -1, status: 'ready' }), 'no matches');
  assert.equal(countLabel({ query: 'x', matches: [], status: 'reading' }), 'reading…');
  assert.equal(distanceLabel(9, 10), 'bottom');
  assert.equal(distanceLabel(0, 1501), '1,500 ↑');
});

// --- FindSession -------------------------------------------------------------

function harness() {
  let t = 1000;
  const timers = [];
  const h = {
    reads: [],
    reveals: [],
    changes: 0,
    advance(ms) {
      t += ms;
      for (const tm of [...timers]) {
        if (tm.at <= t && !tm.done) { tm.done = true; tm.fn(); }
      }
    },
  };
  h.session = new FindSession({
    requestBuffer: (token) => { h.reads.push(token); return true; },
    reveal: (paneId, match, search) => h.reveals.push({ paneId, line: match.line, col: match.col, search }),
    onChange: () => { h.changes++; },
    now: () => t,
    setTimer: (fn, ms) => { const tm = { fn, at: t + ms }; timers.push(tm); return tm; },
    clearTimer: (tm) => { if (tm) tm.done = true; },
  });
  return h;
}

const TEXT = 'one foo\ntwo\nthree foo\nfour Foo\n';

test('typing reads the buffer once, then lands on the newest match', () => {
  const h = harness();
  const s = h.session;
  s.setQuery('f');
  assert.equal(h.reads.length, 1);
  assert.equal(s.status, 'reading');
  s.setQuery('fo');
  s.setQuery('foo');
  assert.equal(h.reads.length, 1, 'no second read while one is in flight');
  s.ingest({ token: h.reads[0], paneId: '%3', text: TEXT });
  assert.equal(s.matches.length, 3);
  assert.equal(s.index, 2, 'the newest match');
  assert.equal(h.reveals.length, 0, 'the reveal waits for the query to settle');
  h.advance(REVEAL_DEBOUNCE_MS);
  assert.deepEqual(h.reveals, [{ paneId: '%3', line: 3, col: 5, search: { regex: false, text: 'foo' } }]);
});

test('next/previous wrap and reveal at once', () => {
  const h = harness();
  const s = h.session;
  s.setQuery('foo');
  s.ingest({ token: h.reads[0], paneId: '%3', text: TEXT });
  s.step(+1);
  assert.equal(s.index, 0, 'past the newest wraps to the oldest');
  s.step(-1);
  assert.equal(s.index, 2);
  assert.deepEqual(h.reveals.map((r) => r.line), [0, 3]);
});

test('a late reply to an abandoned read is dropped', () => {
  const h = harness();
  const s = h.session;
  s.setQuery('foo');
  const first = h.reads[0];
  s.invalidate();                 // another window: the read in flight is moot
  s.refresh();
  assert.equal(s.ingest({ token: first, paneId: '%1', text: 'foo' }), false);
  assert.equal(s.ingest({ token: h.reads[1], paneId: '%9', text: TEXT }), true);
  assert.equal(s.buffer.paneId, '%9');
});

test('a stale buffer is re-read when the query changes; a fresh one is not', () => {
  const h = harness();
  const s = h.session;
  s.setQuery('foo');
  s.ingest({ token: h.reads[0], paneId: '%3', text: TEXT });
  s.setQuery('fo');
  assert.equal(h.reads.length, 1);
  h.advance(BUFFER_STALE_MS + 1);
  s.setQuery('f');
  assert.equal(h.reads.length, 2);
});

test('refining the query stays on the match in view', () => {
  const h = harness();
  const s = h.session;
  s.setQuery('o');
  s.ingest({ token: h.reads[0], paneId: '%3', text: TEXT });
  s.goTo(1);                      // "two" — line 1
  s.setQuery('on');               // only "one" (line 0) is at or above it
  assert.equal(s.current.line, 0);
});

test('options re-match without a read, and a bad regex is an error, not a crash', () => {
  const h = harness();
  const s = h.session;
  s.setQuery('foo');
  s.ingest({ token: h.reads[0], paneId: '%3', text: TEXT });
  s.setOptions({ caseSensitive: true });
  assert.equal(s.matches.length, 2);
  s.setOptions({ regex: true });
  s.setQuery('(');
  assert.ok(s.error);
  assert.equal(s.matches.length, 0);
  assert.equal(h.reads.length, 1);
});

test('a server error is shown, and no read means no pretend progress', () => {
  const h = harness();
  h.session.setQuery('x');
  h.session.ingest({ token: h.reads[0], error: 'could not read the pane\'s buffer' });
  assert.equal(h.session.error, 'could not read the pane\'s buffer');
  const offline = new FindSession({ requestBuffer: () => false });
  offline.setQuery('x');
  assert.match(offline.error, /Not connected/);
  assert.equal(offline.status, 'ready');
});

test('a re-read refreshes the matches but never moves the pane', () => {
  const h = harness();
  const s = h.session;
  s.setQuery('foo');
  s.ingest({ token: h.reads[0], paneId: '%3', text: TEXT });
  h.advance(REVEAL_DEBOUNCE_MS);
  assert.equal(h.reveals.length, 1);
  s.refresh();                    // the bar reopening, or ⟳ Re-read
  s.ingest({ token: h.reads[1], paneId: '%3', text: TEXT + 'more foo\n' });
  h.advance(REVEAL_DEBOUNCE_MS);
  assert.equal(s.matches.length, 4, 'the new output is searched');
  assert.equal(h.reveals.length, 1, 'and nothing was scrolled');
  // A query typed while a re-read is in flight, against a buffer gone stale,
  // waits for that read — and DOES land when it answers.
  h.advance(BUFFER_STALE_MS + 1);
  s.refresh();
  s.setQuery('fo');
  assert.equal(h.reads.length, 3, 'no second read on top of the one in flight');
  s.ingest({ token: h.reads[2], paneId: '%3', text: TEXT });
  h.advance(REVEAL_DEBOUNCE_MS);
  assert.equal(h.reveals.length, 2);
});

// Worklist item 164: what a find searches. A host's find on a live window searches the
// screen (read again for every query); a reader, and the page's own field, the scrollback.
import { findScopeOf, staleAfterMs, FIND_SCOPE_SCREEN, FIND_SCOPE_SCROLLBACK, BUFFER_STALE_MS as STALE, FindSession as Session } from '../resources/js/scrollback-find.js';

test('find scope: a host find on a live window is the screen, a reader the scrollback', () => {
  assert.equal(findScopeOf({ host: true }), FIND_SCOPE_SCREEN);
  assert.equal(findScopeOf({ host: true, reader: true }), FIND_SCOPE_SCROLLBACK);
  assert.equal(findScopeOf({ reader: true }), FIND_SCOPE_SCROLLBACK);
  assert.equal(findScopeOf({}), FIND_SCOPE_SCROLLBACK, "the page's own field keeps the whole history");
  assert.equal(staleAfterMs(FIND_SCOPE_SCREEN), 0);
  assert.equal(staleAfterMs(FIND_SCOPE_SCROLLBACK), STALE);
});

test('a screen find reads the screen again for every query change', () => {
  let now = 1000;
  const reads = [];
  const s = new Session({
    requestBuffer: (t) => { reads.push(t); return true; },
    reveal: () => {}, onChange: () => {},
    staleMs: () => staleAfterMs(FIND_SCOPE_SCREEN),
    now: () => now, setTimer: () => 0, clearTimer: () => {},
  });
  s.setQuery('a');
  s.ingest({ token: reads.at(-1), paneId: 'screen:0', text: 'abc\nxyz' });
  now += 1;
  s.setQuery('ab');
  assert.equal(reads.length, 2, 'the second query read the screen again');
  s.ingest({ token: reads.at(-1), paneId: 'screen:0', text: 'abc\nabd' });
  assert.equal(s.matches.length, 2);
});

// Item 107 (the remaining 1-in-5 failure of verify-view-swap: "B resumes (nothing said): it
// moves off the window A took" — B stayed, and both views claimed @0 in the store).
//
// The interleaving: B is suspended. A marks B away (viewsAway) and takes B's window. B
// thaws, and its heartbeat timer runs before the layout push carrying A's writes: B writes
// its whole section (at: now, away: 0, still on @0) from its stale copy. The server drops
// that write (its rev is not past A's), B adopts A's blob and replays its pending beat over
// it through the section merge (StateStore rules 2 and 5) — and the merge let B's own copy
// win, clearing the away mark B never read. B then never runs its return check (markedAway
// is false), keeps @0, and the store has @0 claimed by A and B.
//
// Driven here with two real StateStores and a fake tmux server that keeps the first write
// of a rev (webtty/tmux.go TmuxSetState). No timers: flushNow sends at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StateStore } from '../resources/js/state-store.js';
import { mergeOwnView, sectionAway, unseenAway } from '../resources/js/view-identity.js';

const B = 'split@b2';

function server(initial) {
  let blob = initial;
  return {
    get: () => JSON.stringify(blob),
    blob: () => blob,
    send: (json) => {
      const next = JSON.parse(json);
      if ((Number(blob.rev) || 0) >= (Number(next.rev) || 0)) return true;   // dropped, as tmux.go does
      blob = next;
      return true;
    },
  };
}

function page(srv) {
  const s = new StateStore({ legacy: false });
  s.registerMerge('split', mergeOwnView);
  s.registerMerge(B, mergeOwnView);
  s.setSender(srv.send);
  s.load(srv.get());
  return s;
}

// Both views settled: A (primary) on @1, B on @0, B's last beat at 1000.
const start = () => server({
  v: 1, rev: 1,
  split: { primaryWindowId: '@1', regions: [], at: 1000 },
  [B]: { primaryWindowId: '@0', regions: [], at: 1000, swaps: 1, away: 0 },
});

// What a named view's heartbeat writes: its whole section (split-manager.js _viewTick).
const beat = (now) => ({ primaryWindowId: '@0', regions: [], at: now, swaps: 1, away: 0 });

// The store's windows claimed by more than one live (not away) view.
function doubles(blob) {
  const by = new Map();
  for (const name of ['split', B]) {
    const s = blob[name];
    if (!s || sectionAway(s)) continue;
    by.set(s.primaryWindowId, [...(by.get(s.primaryWindowId) || []), name]);
  }
  return [...by].filter(([, n]) => n.length > 1);
}

function aMarksAndTakes(srv, a) {
  a.patchSection(B, { away: 2000 });            // markViewsAway(['b2'])
  a.flushNow();
  a.patchSection('split', { primaryWindowId: '@0', at: 2100 });   // A takes @0
  a.flushNow();
  assert.equal(srv.blob().rev, 3);
}

test('B beats (flushed) before it reads A\'s away mark: the mark survives, nothing claimed twice', () => {
  const srv = start();
  const a = page(srv), b = page(srv);
  aMarksAndTakes(srv, a);
  // B thaws: its tick runs on the stale copy (no mark seen) and its write goes out at once.
  assert.equal(sectionAway(b.section(B)), false, 'B has not read the mark');
  b.patchSection(B, beat(3000));
  b.flushNow();
  assert.equal(srv.blob().rev, 3, 'B\'s stale write (rev 2) is dropped by the server');
  // Now the push with A's writes reaches B.
  b.load(srv.get());
  assert.equal(sectionAway(b.section(B)), true, 'B now sees itself marked away (its return check runs)');
  b.flushNow();   // whatever B still has pending goes out
  assert.deepEqual(doubles(srv.blob()), [], 'the store never has @0 claimed by A and B');
  assert.equal(sectionAway(srv.blob()[B]), true);
});

test('B beats (still in the debounce) when A\'s blob arrives: same result', () => {
  const srv = start();
  const a = page(srv), b = page(srv);
  aMarksAndTakes(srv, a);
  b.patchSection(B, beat(3000));               // not flushed yet
  b.load(srv.get());
  assert.equal(sectionAway(b.section(B)), true);
  b.flushNow();
  assert.deepEqual(doubles(srv.blob()), []);
});

test('a mark B has seen and checked is cleared by its next beat (no change)', () => {
  const srv = start();
  const a = page(srv), b = page(srv);
  aMarksAndTakes(srv, a);
  b.load(srv.get());                            // B reads the mark, runs its return check …
  assert.equal(sectionAway(b.section(B)), true);
  b.patchSection(B, { ...beat(4000), primaryWindowId: '@2' });   // … moved off to @2, beats
  b.flushNow();
  assert.equal(srv.blob()[B].primaryWindowId, '@2');
  assert.equal(sectionAway(srv.blob()[B]), false, 'B is live again');
  assert.deepEqual(doubles(srv.blob()), []);
});

test('unseenAway: the merge rule on its own', () => {
  const live = { primaryWindowId: '@0', at: 1000, away: 0 };
  const marked = { ...live, away: 2000 };
  const mine = { ...live, at: 3000 };
  assert.equal(unseenAway(live, mine, marked), true, 'a new mark over a beat that never saw it');
  assert.equal(mergeOwnView(live, mine, marked), marked);
  assert.equal(unseenAway(marked, mine, marked), false, 'already in the base: seen, cleared on purpose');
  assert.equal(mergeOwnView(marked, mine, marked), mine);
  assert.equal(unseenAway(live, { ...mine, away: 2500 }, marked), false, 'the page went away itself, later');
  assert.equal(unseenAway(live, mine, { ...live, at: 2500, away: 2000 }), false, 'a mark older than the section\'s own beat holds nothing');
  assert.equal(unseenAway(live, mine, live), false);
});

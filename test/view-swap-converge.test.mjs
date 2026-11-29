// Item 107: a swap pick must converge whatever order the two views' writes reached the store
// in, with no timer: a lost half is re-applied on the next state (swapStep).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planViewSwap, swapStep, mergeOwnView } from '../resources/js/view-identity.js';

const A = 'split@a', B = 'split@b';
const sec = (w) => ({ primaryWindowId: w, regions: [], swaps: 1 });

// Simulate A (the swapper) driving the store; `lose` rewrites the store the way a stale
// blob write from another page does.
function run(lose, laterTicks) {
  let state = { [A]: sec('@1'), [B]: sec('@0') };   // A shows @1, B shows @0; A picks @0
  const plan = planViewSwap({ state, owner: 'b', take: '@0', give: '@1', by: 'a', n: 'n1', now: 100 });
  state = { ...state, [B]: { ...state[B], ...plan.patch }, [A]: sec('@0') };
  const pending = { section: plan.section, n: 'n1', take: '@0', give: '@1', at: 100 };
  state = lose(state);
  let view = sec('@0');
  for (let i = 0; i < laterTicks; i++) {
    const step = swapStep({ state, pending, own: A, view });
    if (step === 'done' || step === 'drop') return { state, step };
    if (step === 'both') {
      const again = planViewSwap({ state, owner: 'b', take: '@0', give: '@1', by: 'a', n: 'n1', now: 100 + i });
      state = { ...state, [B]: { ...state[B], ...again.patch } };
    }
    state = { ...state, [A]: sec('@0') };
  }
  return { state, step: 'pending' };
}

test('both sections reverted (A@1 B@0 as before the pick): re-applied, ends A@0 B@1', () => {
  const r = run((s) => ({ [A]: sec('@1'), [B]: sec('@0') }), 5);
  assert.equal(r.step, 'done');
  assert.equal(r.state[A].primaryWindowId, '@0');
  assert.equal(r.state[B].primaryWindowId, 'tmux:@1');   // stored as an item ref (item 106)
});

test('only the swapper claim lost: repaired without touching the other view', () => {
  const r = run((s) => ({ ...s, [A]: sec('@1') }), 5);
  assert.equal(r.step, 'done');
  assert.equal(r.state[B].swap.n, 'n1');
});

test('long after the pick (no expiry): a lost mark is still re-applied', () => {
  const pending = { section: B, n: 'n1', take: '@0', give: '@1', at: 100 };
  const state = { [A]: sec('@0'), [B]: sec('@0') };   // A@0 B@0: the reported state
  assert.equal(swapStep({ state, pending, own: A, view: sec('@0') }), 'both');
});

test('a newer swap mark on the other section supersedes; a view that left take drops', () => {
  const pending = { section: B, n: 'n1', take: '@0', give: '@1', at: 100 };
  const newer = { [A]: sec('@0'), [B]: { ...sec('@2'), swap: { n: 'n2', at: 500 } } };
  assert.equal(swapStep({ state: newer, pending, own: A, view: sec('@0') }), 'drop');
  assert.equal(swapStep({ state: newer, pending, own: A, view: sec('@5') }), 'drop');
});

test('merge keeps the unseen mark (existing rule)', () => {
  const t = { primaryWindowId: '@1', swap: { n: 'x' } };
  assert.equal(mergeOwnView({}, sec('@0'), t), t);
});

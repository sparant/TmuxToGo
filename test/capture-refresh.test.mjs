// capture-refresh.js: which captures are asked for, and when (the power pass,
// 2026-12-26). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ActivityClock, dueCaptures, anyBusy, CaptureFeed, BUSY_MS, LIVE_POLL_MS } from '../resources/js/capture-refresh.js';

const T = 1_000_000;

test('the activity clock says which windows printed, and when the set of windows changed', () => {
  const c = new ActivityClock();
  const heard = [];
  c.subscribe((r) => heard.push(r));
  assert.deepEqual(c.note({ '@1': '100', '@2': '100' }, T), { changed: [], membership: false }, 'the first sight is not a move');
  assert.equal(c.busy('@1', T), false);
  assert.deepEqual(c.note(new Map([['@1', '105'], ['@2', '100']]), T + 5000), { changed: ['@1'], membership: false });
  assert.equal(c.busy('@1', T + 5000), true);
  assert.equal(c.busy('@1', T + 5000 + BUSY_MS), false, 'quiet again after BUSY_MS');
  assert.deepEqual(c.note({ '@1': '105', '@2': '100', '@3': '1' }, T + 6000), { changed: [], membership: true }, 'a window made');
  assert.deepEqual(c.note({ '@1': '105', '@3': '1' }, T + 7000), { changed: [], membership: true }, 'a window closed');
  assert.equal(c.note({ '@1': '105', '@3': '1' }, T + 8000).membership, false);
  assert.equal(heard.length, 3, 'subscribers hear only news');
});

test('due: a window just in view, one that printed since its ask, one busy past the poll; never a quiet one again', () => {
  const c = new ActivityClock();
  c.note({ '@1': 'a', '@2': 'a', '@3': 'a' }, T);
  const asked = new Map([['@1', T], ['@2', T]]);
  assert.deepEqual(dueCaptures(['@1', '@2', '@3'], { clock: c, asked, now: T + 60_000 }), ['@3'], 'only the one never asked: quiet ones stay as they are');
  c.note({ '@1': 'b', '@2': 'a', '@3': 'a' }, T + 1000);
  assert.deepEqual(dueCaptures(['@1', '@2'], { clock: c, asked, now: T + 1000 }), ['@1'], 'printed since its ask');
  asked.set('@1', T + 1000);
  assert.deepEqual(dueCaptures(['@1'], { clock: c, asked, now: T + 1000 + LIVE_POLL_MS - 1 }), []);
  assert.deepEqual(dueCaptures(['@1'], { clock: c, asked, now: T + 1000 + LIVE_POLL_MS }), ['@1'], 'busy: live at the poll');
  assert.equal(anyBusy(['@2', '@3'], c, T + 2000), false);
  assert.equal(anyBusy(['@1', '@2'], c, T + 2000), true);
});

// Fake timers and a cache that records what it is asked.
function rig(visible) {
  const timers = new Map(); let n = 1;
  const t = { setTimeout: (fn, ms) => { const id = n++; timers.set(id, { fn, ms }); return id; }, clearTimeout: (id) => timers.delete(id) };
  const asks = [];
  const listeners = new Set();
  const cache = {
    debounceMs: 200,
    request: (ids, force) => { asks.push({ ids: [...ids], force }); return true; },
    addEventListener: (_t, f) => listeners.add(f),
    removeEventListener: (_t, f) => listeners.delete(f),
    arrive: (ids) => { for (const f of listeners) f({ detail: { captures: ids.map((windowId) => ({ windowId })) } }); },
  };
  const clock = new ActivityClock();
  const feed = new CaptureFeed({ cache, clock, visible: () => visible.ids, timers: t });
  return { feed, cache, clock, asks, timers, fire: () => { const [id, x] = [...timers][0] || []; if (id) { timers.delete(id); x.fn(); } } };
}

test('a feed asks for what is on screen once, then only when tmux says it printed; no timer while all is quiet', async () => {
  const ms = () => new Promise((res) => setTimeout(res, 3));
  const vis = { ids: ['@1', '@2'] };
  const r = rig(vis);
  r.clock.note({ '@1': 'a', '@2': 'a', '@9': 'a' });
  r.feed.start();
  assert.deepEqual(r.asks, [{ ids: ['@1', '@2'], force: false }], 'only the windows on screen, never @9');
  assert.equal(r.timers.size, 0, 'nothing busy: no timer');
  r.feed.poke(); r.feed.poke();
  assert.equal(r.asks.length, 1, 'a re-render asks nothing new');
  await ms();
  r.clock.note({ '@1': 'b', '@2': 'a', '@9': 'a' });
  assert.deepEqual(r.asks.at(-1).ids, ['@1'], 'the one that printed, at once');
  assert.equal(r.timers.size, 1, 'busy on screen: a timer');
  await ms();
  r.clock.note({ '@1': 'b', '@2': 'a', '@9': 'b' });
  assert.equal(r.asks.length, 2, '@9 printed, but is not on screen');
  vis.ids = ['@2', '@9'];
  r.feed.poke();
  assert.deepEqual(r.asks.at(-1).ids, ['@9'], 'scrolled into view: asked');
  r.feed.stop();
  assert.equal(r.timers.size, 0);
});

test('a capture that came anyway counts as asked', () => {
  const vis = { ids: ['@1'] };
  const r = rig(vis);
  r.clock.note({ '@1': 'a' });
  r.feed.start();
  r.cache.arrive(['@5']);
  vis.ids = ['@1', '@5'];
  r.feed.poke();
  assert.equal(r.asks.length, 1, '@5 arrived (another surface asked): not asked again');
});

test('a quiet pinned tile is asked again only every QUIET_POLL_MS', () => {
  const c = new ActivityClock();
  c.note({ '@1': 'a' }, T);
  const asked = new Map([['@1', T]]);
  assert.deepEqual(dueCaptures(['@1'], { clock: c, asked, now: T + 4999, quietPollMs: 5000 }), []);
  assert.deepEqual(dueCaptures(['@1'], { clock: c, asked, now: T + 5000, quietPollMs: 5000 }), ['@1']);
  assert.deepEqual(dueCaptures(['@1'], { clock: c, asked, now: T + 60_000 }), [], 'without it: never');
});

test('a re-render does not push the next ask later', async () => {
  const vis = { ids: ['@1'] };
  const r = rig(vis);
  r.feed.quietPollMs = 5000;
  r.clock.note({ '@1': 'a' });
  r.feed.start();
  assert.equal([...r.timers.values()][0].ms, 5000);
  await new Promise((res) => setTimeout(res, 30));
  r.feed.poke();
  const ms = [...r.timers.values()][0].ms;
  assert.ok(ms <= 4975, `re-armed for ${ms} ms, not a fresh 5000`);
});

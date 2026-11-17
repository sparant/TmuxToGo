// Unit tests for when a region's new size goes to tmux. Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ResizeSettle, saneSize, MIN_COLS, MIN_ROWS } from '../resources/js/resize-settle.js';

// A fake clock whose timers run when time is advanced past them.
function rig({ repaint = false } = {}) {
  let t = 1000, seq = 0;
  const timers = new Map();
  const sent = [];
  const size = { columns: 80, rows: 24 };
  const r = new ResizeSettle(() => ({ ...size }), (d) => { sent.push(`${d.columns}x${d.rows}`); r.sent(d); }, {
    repaint: repaint ? () => sent.push('repaint') : null,
    setTimer: (f, ms) => { const id = ++seq; timers.set(id, { f, at: t + ms }); return id; },
    clearTimer: (id) => timers.delete(id),
    now: () => t,
  });
  const advance = (ms) => {
    const end = t + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      t = due[1].at;
      due[1].f();
    }
    t = end;
  };
  return { r, sent, size, advance };
}

test('a drag of many frames is one resize, once it settles', () => {
  const { r, sent, size, advance } = rig();
  for (let i = 0; i < 20; i++) { size.columns = 80 + i; r.changed(); advance(16); }
  assert.deepEqual(sent, []);
  advance(100);
  assert.deepEqual(sent, ['99x24']);
});

test('a long drag still updates every maxWait', () => {
  const { r, sent, size, advance } = rig();
  for (let i = 0; i < 70; i++) { size.columns = 80 + i; r.changed(); advance(16); }
  advance(200);
  assert.ok(sent.length >= 2 && sent.length <= 4, `sent ${sent}`);
  assert.equal(sent.at(-1), '149x24');
});

test('a size tmux already has is not sent again', () => {
  const { r, sent, advance } = rig();
  r.sent({ columns: 80, rows: 24 });
  r.changed();
  advance(200);
  assert.deepEqual(sent, []);
});

test('anything else sent first flushes the waiting size', () => {
  const { r, sent, size, advance } = rig();
  size.rows = 30;
  r.changed();
  r.flush(); // what sendMessage does before a keystroke or a reader request
  assert.deepEqual(sent, ['80x30']);
  advance(200);
  assert.deepEqual(sent, ['80x30'], 'the timer was cancelled');
  r.flush();
  assert.deepEqual(sent, ['80x30'], 'nothing waits, nothing is sent');
});

test('a new socket is told the size even if the old one had it', () => {
  const { r, sent, advance } = rig();
  r.sent({ columns: 80, rows: 24 });
  r.reset();
  r.changed();
  advance(200);
  assert.deepEqual(sent, ['80x24']);
});

// ---- degenerate sizes and repaints (the iPhone app's kept connections, 2026-11-16) ----

test('saneSize: a collapsed box is no size; a small real terminal is', () => {
  for (const d of [{ columns: 2, rows: 1 }, { columns: 0, rows: 0 }, { columns: 80, rows: 2 },
    { columns: MIN_COLS - 1, rows: 24 }, { columns: NaN, rows: 24 }, null, undefined, {}]) {
    assert.equal(saneSize(d), false, JSON.stringify(d));
  }
  for (const d of [{ columns: MIN_COLS, rows: MIN_ROWS }, { columns: 40, rows: 12 }, { columns: 220, rows: 50 }]) {
    assert.equal(saneSize(d), true, JSON.stringify(d));
  }
});

test('a degenerate size is never sent, and the real one after it is', () => {
  const { r, sent, size, advance } = rig({ repaint: true });
  r.sent({ columns: 80, rows: 24 });
  size.columns = 2; size.rows = 1;
  r.changed();
  advance(200);
  assert.deepEqual(sent, [], '2x1 stays in the page');
  size.columns = 100; size.rows = 30;
  r.changed();
  advance(200);
  assert.deepEqual(sent, ['100x30']);
});

test('back to the size tmux has after another one in between: a repaint, not silence', () => {
  const { r, sent, size, advance } = rig({ repaint: true });
  r.sent({ columns: 80, rows: 24 });
  size.rows = 10; r.changed(); advance(16);    // xterm cut to 10 rows…
  size.rows = 24; r.changed();                 // …and back, inside the settle window
  advance(200);
  assert.deepEqual(sent, ['repaint'], 'tmux must redraw what xterm cut down');
});

test('a size that never left what tmux has asks for nothing', () => {
  const { r, sent, advance } = rig({ repaint: true });
  r.sent({ columns: 80, rows: 24 });
  r.changed(); r.changed();
  advance(200);
  assert.deepEqual(sent, []);
});

test('repair: a resize when tmux has another size, else a repaint, nothing when degenerate', () => {
  const { r, sent, size, advance } = rig({ repaint: true });
  r.sent({ columns: 80, rows: 24 });
  assert.equal(r.repair(), 'repaint');
  size.rows = 30;
  r.changed();                                 // a waiting size is taken over by the repair
  assert.equal(r.repair(), 'resize');
  advance(200);
  assert.deepEqual(sent, ['repaint', '80x30'], 'the timer was cancelled');
  size.columns = 2; size.rows = 1;
  assert.equal(r.repair(), 'none');
  assert.deepEqual(sent, ['repaint', '80x30']);
});

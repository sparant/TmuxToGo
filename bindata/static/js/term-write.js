// xterm applies a write from its own queue and runs the write's callback inside the
// loop that drains it. A callback that throws aborts the loop with the queue still
// holding work: every later write is accepted and never applied, for good. A preview
// terminal in that state looks frozen (while another terminal showing the same window
// stays live) until it is rebuilt. So: callbacks passed to xterm never throw, and a
// terminal whose write has not completed after further captures arrived is rebuilt.
// No timers anywhere: the check is driven by the captures themselves.

// A callback that cannot throw. A failure is reported and handed to onError.
export function guarded(fn, onError) {
  return () => {
    try { fn(); } catch (err) {
      console.error('terminal write callback failed', err);
      if (onError) { try { onError(err); } catch (e2) { /* nothing more to do */ } }
    }
  };
}

// term.write(data, done) with the unfinished writes counted on `rec` (any object that
// belongs to the terminal) and `done` guarded.
export function writeTracked(rec, data, done, onError) {
  rec.pending = (rec.pending || 0) + 1;
  rec.term.write(data, () => {
    rec.pending = Math.max(0, (rec.pending || 0) - 1);
    if (done) guarded(done, onError)();
  });
}

// Call once per capture that arrives for the terminal's tile. True when a write is
// still unfinished after two such captures, i.e. the terminal's queue is stuck and it
// should be rebuilt. A page in the background defers xterm's callbacks, so it is not
// judged there.
export function writesStuck(rec, hidden = typeof document !== 'undefined' && document.hidden) {
  rec.stall = rec.pending > 0 && !hidden ? (rec.stall || 0) + 1 : 0;
  return rec.stall >= 2;
}

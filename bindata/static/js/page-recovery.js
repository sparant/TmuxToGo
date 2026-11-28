// PageRecovery — how a plain page (no host driving it) brings its sockets back: bounded,
// visible, and with ONE timer for the whole page.
//
// Before this, every region kept its own retry timer (forever), every wake or online event
// started a 45 s fast burst per region, and a socket that stayed open but stopped answering
// (mute) was retried by nobody. This is one machine for the page. Pure on purpose (no clock,
// no DOM, no timers of its own): `now` is passed in and the owner supplies the effects, so
// test/page-recovery.test.mjs runs every input without a browser.
//
// Phases
//   live     nothing is down
//   trying   attempt k: every down region is reopened now; the timer is the attempt's
//            deadline (a bound on the operation: it covers a socket stuck CONNECTING)
//   waiting  the timer is the back-off before attempt k+1: 1, 2, 4, 8, 16, 30, 30 s (capped
//            at the server's --reconnect-time when it sent one)
//   paused   the tab is hidden or the browser is offline: no timer, no attempt
//   stopped  MAX_ATTEMPTS failed: no timer, nothing retried until a restart signal
//
// A restart (visible, online, pageshow, the user's Reconnect now) begins again at attempt 1,
// at once. A socket that opens and then closes again within QUIET_MS of the last success
// continues the count instead, so a server that accepts and drops cannot loop tightly.
//
// Effects (all supplied by the owner):
//   reopen(units)      open a fresh socket for each of these regions now
//   arm(ms, token)     the page's ONE timer (replaces any armed one); call timer(token) when it fires
//   disarm()           stop it
//   changed(state)     the state changed: { phase, attempt, max, nextAt, down }
export const MAX_ATTEMPTS = 8;
export const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000];
export const ATTEMPT_DEADLINE_MS = 10000;
export const QUIET_MS = 60000;

export const LIVE = 'live';
export const TRYING = 'trying';
export const WAITING = 'waiting';
export const PAUSED = 'paused';
export const STOPPED = 'stopped';

export function createPageRecovery({
  reopen = () => {}, arm = () => {}, disarm = () => {}, changed = () => {},
  max = MAX_ATTEMPTS, backoff = BACKOFF_MS, attemptMs = ATTEMPT_DEADLINE_MS, quietMs = QUIET_MS,
} = {}) {
  let phase = LIVE;
  let attempt = 0;        // the attempt in progress (trying) or the last one made (waiting)
  let nextAt = 0;         // waiting: when the back-off ends
  let carry = 0;          // attempts counted against a recent success (accept-then-drop guard)
  let lastSuccessAt = -Infinity;
  let capMs = 0;          // the server's --reconnect-time, 0 = none
  let hidden = false;
  let offline = false;
  let seq = 0;            // the armed timer's identity: a stale firing is ignored
  let armed = null;       // token of the armed timer
  const down = new Set();     // regions with a closed or mute socket
  const inflight = new Set(); // regions reopened by the current attempt

  const state = () => ({ phase, attempt, max, nextAt, down: down.size, hidden, offline });
  const emit = () => changed(state());
  const stopTimer = () => { if (armed !== null) { armed = null; disarm(); } };
  const startTimer = (ms, kind) => { armed = `${kind}:${++seq}`; arm(ms, armed); };
  const paused = () => hidden || offline;
  const delayFor = (k) => {   // the wait after a failed attempt k
    const d = backoff[Math.min(k - 1, backoff.length - 1)];
    return capMs > 0 ? Math.min(d, capMs) : d;
  };

  function attemptNow(now) {
    attempt += 1;
    phase = TRYING;
    nextAt = 0;
    inflight.clear();
    for (const u of down) inflight.add(u);
    startTimer(attemptMs, 'attempt');
    emit();
    reopen([...down]);
  }

  function fail(now) {
    inflight.clear();
    if (attempt >= max) {
      phase = STOPPED; nextAt = 0; stopTimer(); emit();
      return;
    }
    if (paused()) { phase = PAUSED; stopTimer(); emit(); return; }
    phase = WAITING;
    const ms = delayFor(attempt);
    nextAt = now + ms;
    startTimer(ms, 'backoff');
    emit();
  }

  function succeed(now) {
    carry = attempt;
    lastSuccessAt = now;
    phase = LIVE; attempt = 0; nextAt = 0;
    inflight.clear();
    stopTimer();
    emit();
  }

  // Begin a sequence for whatever is down. fromRestart: a signal that the world changed.
  function begin(now, fromRestart, force = false) {
    if (!down.size) return;
    if (paused() && !force) { phase = PAUSED; stopTimer(); emit(); return; }
    if (fromRestart) { carry = 0; attempt = 0; attemptNow(now); return; }
    // The first close after live: attempt 1 at once, unless a success was only just made.
    if (now - lastSuccessAt >= quietMs) carry = 0;
    attempt = carry;
    if (carry > 0) {
      if (attempt >= max) { phase = STOPPED; stopTimer(); emit(); return; }
      phase = WAITING;
      const ms = delayFor(attempt);
      nextAt = now + ms;
      startTimer(ms, 'backoff');
      emit();
      return;
    }
    attemptNow(now);
  }

  function lose(unit, now) {
    down.add(unit);
    if (phase === LIVE) { begin(now, false); return; }
    if (phase === TRYING) {
      if (inflight.has(unit)) { fail(now); return; }   // the reopen was refused
      inflight.add(unit); reopen([unit]);               // joins the attempt under way
      return;
    }
    if (phase === PAUSED && !paused()) begin(now, true);
    else emit();
  }

  function restart(now, force = false) {
    if (!down.size) return;
    stopTimer();
    begin(now, true, force);
  }

  return {
    state,
    socketClosed(unit, now) { lose(unit, now); },
    socketMute(unit, now) { if (!(phase === TRYING && inflight.has(unit))) lose(unit, now); },
    socketOpened(unit, now) {
      if (!down.delete(unit)) return;
      inflight.delete(unit);
      if (!down.size && phase !== LIVE) succeed(now); else emit();
    },
    // A region that no longer exists (closed by the user) is neither down nor waited on.
    forget(unit, now) {
      if (!down.delete(unit)) return;
      inflight.delete(unit);
      if (!down.size && phase !== LIVE) succeed(now);
    },
    setCap(seconds) { capMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0; },
    hidden(now) { hidden = true; if (phase === TRYING || phase === WAITING) { phase = PAUSED; stopTimer(); inflight.clear(); emit(); } },
    visible(now) { hidden = false; if (!offline) restart(now); },
    offline(now) { offline = true; if (phase === TRYING || phase === WAITING) { phase = PAUSED; stopTimer(); inflight.clear(); emit(); } },
    online(now) { offline = false; if (!hidden) restart(now); },
    pageshow(now) { if (!paused()) restart(now); },
    // The user's Reconnect now (or the host's `reconnect`): tried whatever the page thinks.
    retry(now) { restart(now, true); },
    timer(token, now) {
      if (token !== armed) return;   // stale
      armed = null;
      if (phase === TRYING) fail(now);
      else if (phase === WAITING) {
        if (paused()) { phase = PAUSED; emit(); return; }
        attemptNow(now);
      }
    },
  };
}

// The words for a state, for the link menu and the loading screen. `now` is only needed to
// say how long until the next try.
export function recoveryWords(s, now = 0) {
  if (!s) return null;
  if (s.phase === STOPPED) {
    return { head: 'Gave up — Reconnect now', body: `Gave up after ${s.max} tries. Reconnect now tries again.` };
  }
  if (s.phase === TRYING || s.phase === WAITING) {
    const next = s.phase === WAITING && s.nextAt > now ? `, next try in ${Math.max(1, Math.ceil((s.nextAt - now) / 1000))} s` : '';
    return { head: 'Reconnecting…', body: `Reconnecting — attempt ${Math.max(1, s.attempt)} of ${s.max}${next}` };
  }
  if (s.phase === PAUSED) {
    return s.offline
      ? { head: 'Offline', body: 'The network is offline. Reconnecting resumes when it is back.' }
      : { head: 'Reconnecting…', body: 'Reconnecting resumes when this window is shown again.' };
  }
  return null;
}

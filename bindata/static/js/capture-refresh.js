// Which window captures to ask for, and when (the power pass, 2026-12-26).
//
// The user's ruling: "thumbnails only need updating when visible, and windows metadata
// needs updating when there is a change in metadata (window created, destroyed etc). Not
// all windows." Before, the Windows sidebar asked for every window's capture every 5 s
// while open (to keep the cache warm for optimistic paint), the pinned tiles forced a
// capture of every pinned window every 1.5 s, and Exposé asked for all windows every
// 1.5 s, whether any of it was on screen or had changed.
//
// The rule now, one for every surface that shows or warms captures:
//   - only windows ON SCREEN on that surface are asked for (a tile in view, a sidebar row
//     in view): onScreen() below;
//   - a window is asked for when it comes into view (never asked yet), when tmux says it
//     printed since it was last asked (its #{window_activity} clock moved: ActivityClock,
//     fed from every layout and activity update), and, while it keeps printing (busy:
//     its clock moved within BUSY_MS), again every pollMs, so a live tile stays live;
//   - a quiet window on screen is not asked again (the server would only answer `same`),
//     except a pinned tile, every QUIET_POLL_MS (see there). With nothing busy on screen
//     (and no pinned tile) no timer runs.
// Window metadata (which windows exist, their names) comes from the layout pushes that
// tmux's change events drive; a surface that lists windows from captures (Exposé) asks
// for all of them once more only when that set changes (ActivityClock `membership`).
//
// ActivityClock and dueCaptures are DOM-free (test/capture-refresh.test.mjs); CaptureFeed
// owns the timer and onScreen reads the DOM.

// How often a busy window on screen is asked again.
export const LIVE_POLL_MS = 1500;
// A pinned tile is a live preview: tmux's activity clock does not move for everything a
// window shows (typing at a prompt in the window a client is on left it still for 14 s and
// more in the harness), and only a forced capture sees past the server's own reuse of a
// capture whose clock did not move. So a QUIET pinned tile on screen is still asked for,
// every QUIET_POLL_MS rather than every 1.5 s; Exposé and the sidebar ask quiet ones never.
export const QUIET_POLL_MS = 5000;
// How long after its activity clock last moved a window counts as busy. The clocks reach
// the page with the server's layout refreshes (an event, or the 5 s safety refresh), so a
// window that keeps printing moves at least every ~5 s: two of those, and a little.
export const BUSY_MS = 12000;

// Every window's activity clock as the page last heard it, and when it last moved.
export class ActivityClock {
  constructor() {
    this._seen = new Map();   // id -> { a: clock, at: when it last moved here (0: never seen move) }
    this._ids = null;         // the set of window ids of the last note
    this._subs = new Set();
  }

  // The activity clocks of every window (a Map or an object, id -> clock). Returns
  // { changed: ids whose clock moved, membership: whether the set of windows changed },
  // and tells the subscribers when either is non-empty.
  note(activity, now = Date.now()) {
    const entries = activity instanceof Map ? [...activity] : Object.entries(activity || {});
    const changed = [];
    const ids = new Set();
    for (const [id, a] of entries) {
      ids.add(id);
      const p = this._seen.get(id);
      if (!p) this._seen.set(id, { a, at: 0 });
      else if (p.a !== a) { p.a = a; p.at = now; changed.push(id); }
    }
    let membership = false;
    if (this._ids && (ids.size !== this._ids.size || [...ids].some((i) => !this._ids.has(i)))) membership = true;
    for (const id of [...this._seen.keys()]) if (!ids.has(id)) this._seen.delete(id);
    this._ids = ids;
    const res = { changed, membership };
    if (changed.length || membership) for (const f of [...this._subs]) { try { f(res); } catch (e) { /* a surface gone */ } }
    return res;
  }

  movedAt(id) { return this._seen.get(id)?.at || 0; }
  busy(id, now = Date.now()) { const at = this.movedAt(id); return at > 0 && now - at < BUSY_MS; }
  subscribe(fn) { this._subs.add(fn); return () => this._subs.delete(fn); }
}

// Which of `ids` (on screen) to ask for now. `asked` maps id -> when it was last asked.
// quietPollMs (0: never) asks a quiet one again after that long.
export function dueCaptures(ids, { clock, asked, now = Date.now(), pollMs = LIVE_POLL_MS, quietPollMs = 0 }) {
  return ids.filter((id) => {
    const t = asked.get(id);
    if (!t) return true;                          // just came into view
    if (clock && clock.movedAt(id) > t) return true;   // printed since
    if (!!clock && clock.busy(id, now)) return now - t >= pollMs;
    return quietPollMs > 0 && now - t >= quietPollMs;
  });
}

// Is any of `ids` busy (worth a timer)?
export function anyBusy(ids, clock, now = Date.now()) {
  return !!clock && ids.some((id) => clock.busy(id, now));
}

// Is `el` on screen: displayed, inside the viewport, and not clipped away by an
// ancestor that scrolls or clips (a paged grid's scroller, the sidebar's list)? Crosses
// shadow roots. False while the page is hidden.
export function onScreen(el) {
  if (!el || !el.isConnected || typeof el.getBoundingClientRect !== 'function') return false;
  const doc = el.ownerDocument || globalThis.document;
  if (doc?.visibilityState === 'hidden') return false;
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true })) return false;
  const r = el.getBoundingClientRect();
  const win = doc?.defaultView || globalThis;
  let box = { l: r.left, t: r.top, r: r.right, b: r.bottom };
  const cut = (o) => {
    box = { l: Math.max(box.l, o.left), t: Math.max(box.t, o.top), r: Math.min(box.r, o.right), b: Math.min(box.b, o.bottom) };
    return box.r - box.l >= 1 && box.b - box.t >= 1;
  };
  if (!cut({ left: 0, top: 0, right: win.innerWidth || 0, bottom: win.innerHeight || 0 })) return false;
  const parentOf = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
  for (let a = parentOf(el); a && a !== doc.body && a !== doc.documentElement; a = parentOf(a)) {
    const cs = win.getComputedStyle ? win.getComputedStyle(a) : null;
    if (!cs || (cs.overflowX === 'visible' && cs.overflowY === 'visible')) continue;
    if (!cut(a.getBoundingClientRect())) return false;
  }
  return true;
}

// One surface's captures: asks the cache for what dueCaptures says, for the ids that
// `visible()` returns, whenever poke() is called (a render, a scroll, a page turn), when
// the activity clock moves, and on a timer only while a visible window is busy.
export class CaptureFeed {
  constructor({ cache, clock, visible, force = false, pollMs = LIVE_POLL_MS, quietPollMs = 0, onMembership = null, onAsk = null, timers = globalThis }) {
    this.cache = cache;
    this.clock = clock;
    this.visible = visible;
    this.force = force;
    this.pollMs = pollMs;
    this.quietPollMs = quietPollMs;
    this.onMembership = onMembership;
    this.onAsk = onAsk;
    this.timers = timers;
    this.asked = new Map();
    this._timer = null;
    this._unsub = null;
    this._on = false;
  }

  start() {
    if (this._on) return;
    this._on = true;
    // A capture that arrives for any reason (another surface's ask, an 'all') counts as
    // asked now: it is as fresh as an answer to our own ask would be.
    this._onUpdate ??= (e) => {
      const now = Date.now();
      for (const c of e?.detail?.captures || []) if (c?.windowId) this.asked.set(c.windowId, now);
    };
    this.cache?.addEventListener?.('update', this._onUpdate);
    this._unsub = this.clock?.subscribe?.(({ membership }) => {
      if (membership) { try { this.onMembership?.(); } catch (e) { /* drawn later */ } }
      this.poke();
    }) || null;
    this.poke();
  }

  stop() {
    this._on = false;
    this.cache?.removeEventListener?.('update', this._onUpdate);
    this._unsub?.(); this._unsub = null;
    if (this._timer) { this.timers.clearTimeout(this._timer); this._timer = null; }
  }

  // Forget what was asked (a surface re-opened: everything on it is new to it).
  reset() { this.asked.clear(); }

  // Ask for what is due now, and arm the timer only while a visible window is busy.
  poke() {
    if (!this._on) return;
    if (this._timer) { this.timers.clearTimeout(this._timer); this._timer = null; }
    let ids = [];
    try { ids = [...new Set(this.visible() || [])]; } catch (e) { ids = []; }
    const now = Date.now();
    const due = dueCaptures(ids, { clock: this.clock, asked: this.asked, now, pollMs: this.pollMs, quietPollMs: this.quietPollMs });
    let retry = false;
    if (due.length) {
      const sent = this.cache?.request?.(due, this.force);
      if (sent === false) retry = true;   // inside the cache's debounce: try again just after it
      else {
        for (const id of due) this.asked.set(id, now);
        try { this.onAsk?.(due); } catch (e) { /* the surface's own */ }
      }
    }
    // The next moment one of them comes due again (a re-render must not push it later).
    let wait = 0;
    if (retry) wait = (this.cache?.debounceMs || 200) + 10;
    else {
      for (const id of ids) {
        const period = this.clock?.busy?.(id, now) ? this.pollMs : this.quietPollMs;
        if (!(period > 0) || !Number.isFinite(period)) continue;
        const left = Math.max(1, (this.asked.get(id) || now) + period - now);
        if (!wait || left < wait) wait = left;
      }
    }
    if (wait) this._timer = this.timers.setTimeout(() => { this._timer = null; this.poke(); }, wait);
  }
}

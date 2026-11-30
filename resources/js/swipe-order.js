// The order the host's terminal arrows and the vertical two-finger swipe step through windows
// in (worklist item 191, the iPhone app's description: `view.swipeOrder`). The app names the
// order of the selector panel the person used last; this builds the list of stops for it from
// what the page holds. Pure: no DOM, no page objects (test/swipe-order.test.mjs).
//
//   windows    tmux's own window order in the focused view's session (Ctrl-B p / n)
//   expose     Exposé's tiles as it sorts them now (by session, in its sections, or by last access)
//   pinned     the pinned windows in their pinned order
//   lastUsed   most recently used first (the Last Used panel's walk, the current window first)
//   workQueue  the Work Queue's tiles, group by group
//
// Captures and marks are no stops (decided 2026-11-26: a capture is a reader, not a window the
// feed can show), so they are dropped from Exposé, the Work Queue and Last Used.
//
// A stop is { id, session, name }. A window linked into two sessions is one stop (its first
// tile): two stops would show the same screen twice.

export const SWIPE_ORDERS = Object.freeze(['windows', 'expose', 'pinned', 'lastUsed', 'workQueue']);

export const normalizeSwipeOrder = (v) => (SWIPE_ORDERS.includes(v) ? v : null);

const isWindowId = (id) => typeof id === 'string' && id !== '' && !id.includes(':');
// A 'tmux:@3' item ref (item 106) is that window; other kinds stay no stop.
const bare = (id) => (typeof id === 'string' && id.startsWith('tmux:') ? id.slice(5) : id);

// An entry from any of the sources as a stop, null for one that is no window.
//   layout windows   { id, name, index }
//   cache / Exposé   { windowId, sessionName, name, index, item? }   (item: a capture or mark tile)
//   Last Used        { id, session, name, kind? }                    (kind 'capture': a capture)
//   pinned           { id, session?, name? } or a bare id
function stop(e, session = '') {
  if (typeof e === 'string') return isWindowId(bare(e)) ? { id: bare(e), session, name: '' } : null;
  if (!e || typeof e !== 'object' || e.item || (e.kind && e.kind !== 'window')) return null;
  const id = bare(e.windowId ?? e.id);
  if (!isWindowId(id)) return null;
  const s = e.sessionName ?? e.session;
  return { id, session: typeof s === 'string' && s ? s : session, name: typeof e.name === 'string' ? e.name : '' };
}

// The stops for `order` from `src`:
//   { session,            the focused view's session (for entries that carry none)
//     windows: [...],     the focused view's layout windows, tmux order
//     expose: [...],      Exposé's entries in its order now
//     pinned: [...],
//     lastUsed: [...],
//     workQueue: [...] }
// An order whose source has no window other than `currentId` falls back to tmux's order (Pinned
// with nothing pinned steps as Windows does rather than going nowhere).
export function swipeStops(order, src = {}, currentId = '') {
  const session = typeof src.session === 'string' ? src.session : '';
  const list = (xs) => {
    const out = [];
    const seen = new Set();
    for (const e of Array.isArray(xs) ? xs : []) {
      const s = stop(e, session);
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
    return out;
  };
  const windows = list(src.windows);
  const o = normalizeSwipeOrder(order) || 'windows';
  if (o === 'windows') return windows;
  const stops = list(src[o]);
  return stops.some((s) => s.id !== currentId) ? stops : windows;
}

// The strip's list from the stops and the window on screen: the stops, and where the current
// window is in them. A current window that is not a stop (an order it is not in: a window not
// pinned, a window the Work Queue does not list) goes first, so the first step forward goes to
// the order's first window. `start` -1 only when there is no current window at all.
export function stripStops(stops, current) {
  const list = Array.isArray(stops) ? stops.slice() : [];
  if (!current?.id) return { list, start: -1 };
  let start = list.findIndex((s) => s.id === current.id);
  if (start < 0) { list.unshift({ id: current.id, session: current.session || '', name: current.name || '' }); start = 0; }
  return { list, start };
}

// A run of steps (the app's stepping items showing, item 191): the stops are taken once, at its
// first step, and kept until the run ends, so stepping never reorders the list under the person
// (Last Used would put each window stepped to first). `run` is null or { order, origin, stops };
// returns the run to keep: the same while its order still holds, else a new one from `fresh()`
// with `origin` (the window on screen at its first step: where Go back returns).
export function runFor(run, order, origin, fresh) {
  if (run && run.order === order) return run;
  return { order, origin: origin ? { id: origin.id, session: origin.session || '' } : null, stops: fresh() };
}

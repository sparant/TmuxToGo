// Live feeds are part of the view (plan-view-description.md 2.5, worklist item 137). The view
// declares which kinds of live screen it needs; this reconciles the page's capture subscriptions
// and tile terminals to that set, keyed by WINDOW ID (never by DOM element), idempotently:
// reconciling the same declaration twice changes nothing, and a remote `pip` push, a reload or a
// reconnect that replaced a tile leaves no tile bound to a replaced terminal, because the next
// reconcile (the bridge runs one after every change of the pinned set) rebinds it.
//
//   kinds     pinnedTiles, exposeTiles, sidebarThumbs, recentsPreviews, hoverPreview
//   ids       what each kind shows is the panel's inside: the panel says which window ids
//             (`ids[kind]()` → array of window ids, or 'all' for the whole server's windows).
//   bind      `bind[kind](ids)` makes the panel's terminals exactly that set (idempotent: it
//             rebuilds only a terminal whose tile was replaced); an undeclared kind binds [].
//   request   `request(ids, force)` primes captures for windows newly wanted.
//
// Pure: test/view-feeds.test.mjs.
import { FEED_KINDS } from './view-apply.js';

// kind → window ids (array) or 'all'.
export function planFeeds(declared, ids) {
  const out = new Map();
  for (const k of FEED_KINDS) {
    if (!declared.has(k)) continue;
    let v = [];
    try { v = ids[k] ? ids[k]() : []; } catch { v = []; }
    out.set(k, v === 'all' ? 'all' : (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x))] : []));
  }
  return out;
}

// window id → sorted kinds that need it, from a plan.
export function byWindow(plan) {
  const m = new Map();
  for (const [k, v] of plan) {
    if (v === 'all') continue;
    for (const id of v) {
      if (!m.has(id)) m.set(id, []);
      m.get(id).push(k);
    }
  }
  for (const v of m.values()) v.sort();
  return m;
}

export function createFeedReconciler({ ids = {}, bind = {}, request = () => {} } = {}) {
  let bound = new Map();     // window id → kinds, as last reconciled
  let all = new Set();       // the kinds that wanted every window
  return {
    // The windows with a live feed now (a copy), by id.
    get bound() { return new Map([...bound].map(([k, v]) => [k, [...v]])); },
    // Reconcile to `declared` (a Set or array of kinds). Returns { added, removed } window ids.
    reconcile(declared) {
      const want = declared instanceof Set ? declared : new Set(declared || []);
      const plan = planFeeds(want, ids);
      const next = byWindow(plan);
      const nextAll = new Set([...plan].filter(([, v]) => v === 'all').map(([k]) => k));
      const added = [...next.keys()].filter((id) => !bound.has(id));
      const removed = [...bound.keys()].filter((id) => !next.has(id));
      // Every kind binds its own terminals to its ids (an undeclared kind to none): idempotent.
      for (const k of FEED_KINDS) {
        if (!bind[k]) continue;
        const v = plan.get(k);
        try { bind[k](Array.isArray(v) ? v : []); } catch { /* a panel mid-teardown */ }
      }
      if (added.length) { try { request(added, true); } catch { /* no cache yet */ } }
      if ([...nextAll].some((k) => !all.has(k))) { try { request('all', false); } catch { /* no cache yet */ } }
      bound = next;
      all = nextAll;
      return { added, removed };
    },
  };
}

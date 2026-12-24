// Recents-strip helpers — the pure, testable half of the toolbar's recent-window
// tabs: which entries actually render (see "preview suppression" below), how the tab
// cap is spent, and keeping the strip in the shared @ttg_state blob.
//
// The strip lives in tmux server state, which means two things this module exists
// to handle:
//
//   IT IS UNTRUSTED INPUT. @ttg_state is a plain tmux user option: another client
//   (or a person with a tmux socket and `set -g @ttg_state ...`) can put anything
//   in it. A malformed entry must degrade to "no tab", never to a render crash in
//   _refreshToolbar, so sanitizeRecents is total — it always returns a well-formed
//   array, dropping what it can't repair.
//
//   IT IS WRITTEN FROM A HOT PATH. _refreshToolbar runs on every 500ms layout
//   push, and a naive persist there would bump @ttg_state's rev twice a second
//   forever, spamming every other client with remote-apply work for no change.
//   recentsSignature is the cheap equality test that gates the write down to
//   actual edits.
//
// Kept free of DOM and lit imports (it imports only the import-free view-item.js and
// section-merge.js) so `node --test` can load it directly; split-manager.js pulls in lit and could never run
// under the test harness.

import { mergeRecentTabs } from './section-merge.js';
import { sanitizeItem, storedItem, placeKey, kindOf, kindOfId, remembers } from './view-item.js';
import { parse as parseRef } from './item-ref.js';

// Tab slots the strip DRAWS, by default. The strip is a glance-able switcher, not a
// history: past ~5 the tabs stop being distinguishable at a glance and the Exposé is
// the better tool.
//
// It is only a default because "how many windows do I flip between" is a property of
// the user's workspace, not of the widget: on a wide monitor with a dozen live agents
// five tabs is an overflow arrow that never goes away. The cap is settable from the
// "Recent ▾" menu and rides the shared blob (toolbar.recentMax) like the other strip
// prefs, so every browser on this tmux server keeps the same strip.
//
// THE CAP BOUNDS THE TABS, NOT THE LIST. See "the off-strip queue" below: a window
// pushed out of the last slot keeps its entry and comes back when a slot frees.
export const MAX_RECENTS = 5;

// Bounds for the settable cap. The floor is 1 rather than 0 because a strip with no
// slots is not a smaller strip, it's a removed feature with no way back — the "Recent"
// label (and so the menu that would restore it) only renders when a tab exists. The
// ceiling is where the tabs stop fitting any plausible toolbar and the Exposé is
// unambiguously the better tool.
export const RECENTS_MIN = 1;
export const RECENTS_MAX = 20;

// ---- the off-strip queue ------------------------------------------------------
//
// The strip is the first `max` entries of a LONGER list. Everything past that point
// is off-strip: no tab, but a remembered position, waiting for a slot.
//
// This is the difference between "pushed off" and "closed", and the strip used to
// have no way to tell them apart. A sixth window arriving DESTROYED the least-recently
// used entry — so closing a tab afterwards left a gap that stayed a gap, even though
// the user had a perfectly good sixth window they had just been in. Meanwhile × on a
// tab, which is the user saying "I'm done with this one", did the same thing. One of
// those two is a statement of intent and the other is a side effect of running out of
// room, and only the first should be permanent.
//
// So: an access that doesn't fit DEMOTES the least-recently-used tab to the head of
// the off-strip queue, and a slot freeing up (× on a tab, a window dying, the cap
// being raised, a window moving into the preview) lets the head slide back in. The
// only thing that ERASES an entry is the user removing it, or its window ceasing to
// exist.
//
// WHY POSITION, RATHER THAN A SEPARATE SHELF WITH ITS OWN RANKING. The strip's order
// is hand-arrangeable (drag) and deliberately stable, so it is already a list whose
// index means something. Making the off-strip queue the TAIL of that same list means
// "what comes back next" needs no extra state, no second blob section, and no rule
// that could disagree with the tabs: it is simply the next entry along. Demotion
// inserts at the head of the tail (the slot just past the last tab), which keeps the
// queue in most-recently-used order without sorting it — the entry being demoted was
// the least-recently-used TAB, and every tab is at least as recent as anything already
// off-strip, so it belongs exactly there.
//
// The list is still bounded, just far above the cap: it holds live windows only
// (_pruneDeletedRecents drops the dead on the next layout push), and it rides a tmux
// user option that every client parses, so it gets a ceiling rather than being allowed
// to grow with every window the user has ever touched.
export const RECENTS_HISTORY_MAX = 50;

// Coerce a stored/typed cap into the allowed range. Total, like sanitizeRecents: the
// value comes from the same user-writable tmux blob, and a junk cap must degrade to
// the default rather than to a strip of NaN slots (which would evict every access —
// `list.length < NaN` is false — and quietly pin the strip at one tab).
// Only a number, or a string that is one, is a cap. Everything else — absent, null,
// blank, an object — means "no preference" and takes the default. Number() alone
// would not do: it turns null, '' and [] into 0, and a MISSING cap clamping to the
// floor is how "I never set this" silently becomes a one-tab strip.
export function clampRecentsMax(raw) {
  const n = typeof raw === 'number' ? raw
    : (typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN);
  if (!Number.isFinite(n)) return MAX_RECENTS;
  return Math.min(RECENTS_MAX, Math.max(RECENTS_MIN, Math.floor(n)));
}

// ---- the width cap -------------------------------------------------------------
//
// The cap above is a PREFERENCE ("how many windows do I flip between"). This one is a
// FACT about the browser window: how many of those tabs there is actually room to draw.
//
// The strip used to scroll when the tabs outgrew the toolbar, and a scrollbar is the
// wrong answer twice over. A glance-able switcher whose tabs are off screen isn't one,
// and the tabs that scrolled away were invisible to the alert machinery too — they had
// tabs, so the overflow arrow didn't count them, but you couldn't see them flash.
// Fitting the strip instead makes the two agree: what doesn't fit is off-strip, which
// is a state the rest of this module already knows how to explain and to undo.
//
// So the drawn count is min(the user's cap, what fits), and the surplus goes to the
// head of the off-strip queue — exactly where lowering the cap by hand would put it,
// and it slides back the moment the window is widened again.
//
// Widths come from the DOM (the toolbar measures its own tabs), which is why the
// arithmetic lives here and the measuring lives there: this half is testable.
//
// `slack` absorbs sub-pixel layout: clientWidth is an integer and the tab boxes are
// not, so a set that fits exactly can measure a hair over and drop a tab for nothing.
export function fitTabCount(widths, avail, gap = 0, { min = RECENTS_MIN, slack = 1 } = {}) {
  const list = Array.isArray(widths) ? widths : [];
  if (!list.length) return 0;
  // No width to measure against (never rendered, display:none, a zero-width toolbar):
  // say `min` rather than 0. A measurement that hasn't happened yet must not read as
  // "nothing fits" — that would empty the strip on first paint and take the "Recent ▾"
  // menu (the only way back) with it.
  if (!Number.isFinite(avail) || avail <= 0) return Math.min(list.length, min);
  let used = 0;
  let n = 0;
  for (const w of list) {
    used += (n ? gap : 0) + (Number.isFinite(w) && w > 0 ? w : 0);
    if (used > avail + slack) break;
    n++;
  }
  // Same floor as the cap control: one tab that overflows beats no strip at all.
  return Math.max(Math.min(list.length, min), n);
}

// ---- the pannable strip ---------------------------------------------------------
//
// The width cap above is right for a mouse: a tab you would have to scroll to is a
// tab you can't glance at, so what doesn't fit is queued. On a touch screen it is the
// wrong trade. A phone's strip has room for two or three tabs, and fitting it there
// turned the switcher into "the window you were just in" — the iPhone app's closed
// screen (about 366px of strip) drew a single tab with plenty of windows waiting. A
// finger pans a row for free, so on touch the strip draws every tab the user's cap
// allows and lets the row scroll: as many as fit are on screen, the rest are one
// horizontal pan away. The cap (recentMax) still decides how many are KEPT as tabs.
//
// Touch-only devices (no fine pointer at all — phone-width.js isTouchOnly) and pages
// inside the native app (a host bridge) pan; everything else keeps the fitted strip,
// so a desktop browser does not change.
export function stripPans({ hosted = false, touchOnly = false } = {}) {
  return !!hosted || !!touchOnly;
}

// ---- the armed tab in a narrow cell (item 304) ---------------------------------------
//
// An armed tab draws its grip, its body and its × side by side. A page of narrow cells
// (several tabs per page on a narrow strip) cannot hold the three: the × ran out of its
// cell and the next tab was drawn over it, so it could not be tapped. An armed tab is
// therefore never narrower than ARMED_TAB_MIN (30 px grip, 44 px body, 30 px ×, gaps);
// in a narrower cell it lies over its neighbour, shifted to stay inside the strip.
export const ARMED_TAB_MIN = 112;

// How far (<= 0, px) to move a tab `width` wide that starts at `left` so that it ends
// inside the view; never further than the view's left edge.
export function armedShift({ left, width, viewLeft, viewRight }) {
  const over = left + width - viewRight;
  if (!(over > 0)) return 0;
  return -Math.max(0, Math.min(over, left - viewLeft));
}

// ---- tabs per page and tabs kept (item 294) ----------------------------------------
//
// One number did two jobs on a panning strip: how many tabs are on screen at once and
// how many are kept to pan through. Set to 3 it showed 3 tabs and nothing to pan to.
// A panning strip now has two settings:
//   tabs per page  how many tabs are on screen at once (they share the strip's width);
//   tabs kept      how far the pan goes: per page … RECENTS_MAX, never the whole
//                  history (RECENTS_HISTORY_MAX).
// `toolbar.recentMax` stays the stored field of "tabs kept", so a profile that had one
// keeps it; `toolbar.recentPerPage` is new. Both live in the view profile's blob
// (@ttg_state_<key>), so a phone's values are not the desktop's. A fitted strip (desktop)
// has the single "tabs kept" (its default is MAX_RECENTS) and ignores per page.
export const PER_PAGE_DEFAULT = 3;
export const PER_PAGE_MIN = 1;
export const PER_PAGE_MAX = 8;
export const KEPT_DEFAULT_PANNING = 9;

const numberOf = (raw) => (typeof raw === 'number' ? raw
  : (typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN));

// Tabs per page: a number in PER_PAGE_MIN…PER_PAGE_MAX; anything else is "no preference".
export function clampPerPage(raw, fallback = PER_PAGE_DEFAULT) {
  const n = numberOf(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(PER_PAGE_MAX, Math.max(PER_PAGE_MIN, Math.floor(n)));
}

// Tabs kept on a strip that pans: per page … RECENTS_MAX; unset is KEPT_DEFAULT_PANNING.
export function clampKept(raw, perPage = PER_PAGE_DEFAULT) {
  const n = numberOf(raw);
  const floor = Math.max(RECENTS_MIN, Math.min(RECENTS_MAX, Math.floor(perPage)));
  if (!Number.isFinite(n)) return Math.max(floor, KEPT_DEFAULT_PANNING);
  return Math.min(RECENTS_MAX, Math.max(floor, Math.floor(n)));
}

// The two numbers a strip uses, from the profile's `toolbar` section. `perPage` is 0 on
// a fitted strip (it has no pages). A profile with a stored recentMax and no per-page
// value keeps that recentMax as its tabs kept (migration), with a per page of 3 — or of
// the kept count when that is fewer, so an old "2" still draws two tabs.
export function recentsPrefs(section, pans = false) {
  const t = section && typeof section === 'object' ? section : {};
  if (!pans) return { perPage: 0, kept: clampRecentsMax(t.recentMax) };
  const storedKept = numberOf(t.recentMax);
  let perPage = clampPerPage(t.recentPerPage, 0);
  if (!perPage) {
    perPage = PER_PAGE_DEFAULT;
    if (Number.isFinite(storedKept)) perPage = Math.min(perPage, clampRecentsMax(storedKept));
  }
  return { perPage, kept: clampKept(t.recentMax, perPage) };
}

// How many tabs the strip draws: the user's cap, and — only when the strip does not
// pan — no more than fit. Floored at RECENTS_MIN like both inputs. On a panning strip
// the cap is tabs kept (with its per-page floor).
export function stripCap({ max, fit = RECENTS_MAX, pans = false, perPage = PER_PAGE_DEFAULT } = {}) {
  if (pans) return clampKept(max, clampPerPage(perPage));
  const m = clampRecentsMax(max);
  const f = Number.isFinite(fit) ? Math.floor(fit) : RECENTS_MAX;
  return Math.max(RECENTS_MIN, Math.min(m, f));
}

// Which ends of a panned strip have more tabs past them, for the edge fade. `slack`
// absorbs the sub-pixel scrollLeft a momentum scroll can come to rest on.
export function stripEdges({ scrollLeft = 0, scrollWidth = 0, clientWidth = 0 } = {}, slack = 1) {
  const max = Math.max(0, scrollWidth - clientWidth);
  if (!(max > slack)) return { start: false, end: false };
  return { start: scrollLeft > slack, end: scrollLeft < max - slack };
}

// The scrollLeft that brings the tab spanning [left, right) (in the strip's content
// coordinates) fully into a box of `width` scrolled to `scrollLeft`, moving as little
// as possible — the active tab after a switch, so the window you are on is never the
// one panned out of sight. `pad` leaves room for the edge fade.
export function revealScroll({ left, right, scrollLeft = 0, width = 0, pad = 0 } = {}) {
  if (!Number.isFinite(left) || !Number.isFinite(right) || !(width > 0)) return scrollLeft;
  if (left - pad < scrollLeft) return Math.max(0, left - pad);
  if (right + pad > scrollLeft + width) return Math.max(0, Math.min(left - pad, right + pad - width));
  return scrollLeft;
}

// Coerce arbitrary blob content into well-formed strip entries.
//
// `id` is the only field with no sensible default — an entry without one can't be
// navigated to, resolved against a live layout, or de-duplicated, so it is dropped.
// Everything else is display metadata that _refreshToolbar re-derives from the live
// layout on the very next push, so a placeholder is strictly better than a drop:
// the tab survives, and it self-corrects within 500ms.
//
// `index` is deliberately passed through unvalidated-but-typed: tmux window indexes
// are numbers, but the strip renders `?` for a missing one (see _refreshToolbar),
// and forcing a 0 here would render a confident, wrong window number.
//
// The bound is the HISTORY ceiling, not the tab cap: what is stored is the strip plus
// its off-strip queue, and truncating a restore to the visible cap would throw away
// every entry waiting to come back — the reload would silently do what closing each
// of those tabs by hand does.
export function sanitizeRecents(raw, max = RECENTS_HISTORY_MAX) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const e of raw) {
    // An entry is a view item (view-item.js): a window, or a capture or mark. Kinds
    // are repaired, or dropped, there.
    const item = sanitizeItem(e);
    if (!item) continue;
    // Entries are keyed by (session, id): the SAME window reached through two
    // sessions is two legitimate tabs, but a duplicated (session, id) is corruption
    // — it would render two identical tabs that both claim to be active.
    const key = placeKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

// Stable content signature for change detection. Only the durable fields are
// included — the derived per-render flags (active/disabled/working) change on
// nearly every push and would defeat the guard entirely if they leaked in.
export function recentsSignature(list) {
  if (!Array.isArray(list)) return '[]';
  return JSON.stringify(
    list.map((e) => [e.id, e.index, e.name, e.session, kindOf(e)]),
  );
}

// The entries the shared blob holds: the kinds that persist (view-item.js). A
// capture lives in one page, so it never leaves it.
export function persistableRecents(list) {
  return (Array.isArray(list) ? list : []).filter((e) => remembers(e, 'persist'));
}

// Stored entries of an item kind this page does not show (an item ref such as
// 'service:grafana', written by a page that knows that kind). They are not
// this page's to drop: RecentsPersistence carries them through and writes them back
// after its own entries, so a page that does not know a kind never erases it.
export function foreignRecents(raw, max = RECENTS_HISTORY_MAX) {
  if (!Array.isArray(raw)) return [];
  const out = [], seen = new Set();
  for (const e of raw) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string') continue;
    if (!parseRef(e.id) || kindOfId(e.id) !== '') continue;
    const key = placeKey(e);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
    if (out.length >= max) break;
  }
  return out;
}

// Another client's strip, with this page's own entries (the kinds that do not
// persist) put back where they were. The shared list never holds them, so adopting
// it as it stands would drop this page's captures off the strip whenever any other
// browser wrote. Each goes back after the persisted entry it followed, or at its
// old position when nothing before it survived.
export function mergePageLocal(shared, local) {
  const out = Array.isArray(shared) ? [...shared] : [];
  const prev = Array.isArray(local) ? local : [];
  prev.forEach((e, i) => {
    if (!e || remembers(e, 'persist') || out.some((x) => placeKey(x) === placeKey(e))) return;
    let at = -1;
    for (let k = i - 1; k >= 0 && at < 0; k--) {
      const j = out.findIndex((x) => placeKey(x) === placeKey(prev[k]));
      if (j >= 0) at = j + 1;
    }
    if (at < 0) at = Math.min(i, out.length);
    out.splice(at, 0, e);
  });
  return out;
}

// Visits made before the shared state's first load, put on top of the strip that load
// brings: most recent first, each (session, window) once, the loaded entries after them
// in their own order. See RecentsPersistence.noteVisit.
export function mergeEarlyVisits(early, loaded, max = RECENTS_HISTORY_MAX) {
  const out = [];
  const seen = new Set();
  for (const e of [...(Array.isArray(early) ? early : []), ...(Array.isArray(loaded) ? loaded : [])]) {
    if (!e) continue;
    const key = placeKey(e);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
    if (out.length >= max) break;
  }
  return out;
}

// ---- preview suppression ------------------------------------------------------
//
// A window sitting in the preview — the corner PiP or the docked preview bar — is
// already on screen and one click from being switched to, so a recents TAB for it
// is a second copy of an affordance the user is looking at. The strip's scarce
// resource is horizontal space in the toolbar, and spending a slot on the one set
// of windows that needs no shortcut is the worst possible trade. So the strip
// renders every entry EXCEPT the ones the preview is currently showing.
//
// SUPPRESSION IS A VIEW, NEVER AN EDIT. The entry keeps its slot, its hand-arranged
// position, its name/index refresh and its place in the persisted blob for as long
// as the preview holds the window; the tab comes back — in the same position — the
// moment the preview lets go. That is why the source of truth is the preview's
// "what am I showing right now" (pip.windowIds(), which is empty while the preview
// is tucked away) rather than "what is in its set": a hidden preview shows nothing,
// so it suppresses nothing.
//
// Suppression is keyed by window ID ALONE, even though strip entries are keyed by
// (session, id). The preview shows a window's SCREEN, and a window linked into two
// sessions has one screen — both of its tabs are routes to the thing already on
// display, so both stand down.
//
// The MRU chord (⌃⌥L / ⌘⌥L) is deliberately NOT filtered by any of this: it walks
// the whole window directory (see mru-order.js) and a previewed window is a
// perfectly good place to walk to. Only the strip's tabs stand down.

// Normalize whatever the caller has (a Set, an array of ids, nothing) into a Set.
function suppressedSet(previewed) {
  if (previewed instanceof Set) return previewed;
  return new Set(Array.isArray(previewed) ? previewed : []);
}

// An entry's identity: (session, window). A window linked into two sessions is two
// tabs, so the id alone would collapse them (see sanitizeRecents).
const keyOf = placeKey;

// The POSITIONS in the durable list of the entries that draw a tab — the first `max`
// that the preview isn't already showing. This is the one place the two rules that
// decide what the user sees (suppression, then the cap) are applied, so the render,
// the drag and the eviction can't drift apart about which entries are "the tabs".
function visibleIndices(arr, hidden, max) {
  const out = [];
  for (let i = 0; i < arr.length && out.length < max; i++) {
    const e = arr[i];
    if (e && !hidden.has(e.id)) out.push(i);
  }
  return out;
}

// The entries that actually render as tabs, in strip order.
export function visibleRecents(list, previewed, max = MAX_RECENTS) {
  const arr = Array.isArray(list) ? list : [];
  return visibleIndices(arr, suppressedSet(previewed), max).map((i) => arr[i]);
}

// The entries queued behind the last tab, nearest first. Everything here is one freed
// slot away from being a tab again. Callers use it for counts and for explaining the
// strip; nothing needs it to render.
//
// Suppressed entries are NOT in this queue even though they draw no tab: they are held
// by the preview, not by the cap, and they come back on their own when it lets go.
// Counting them here would double-count them against recentHeld and would tell the
// user that raising the cap gets them back, which it wouldn't.
export function offStripRecents(list, previewed, max = MAX_RECENTS) {
  const arr = Array.isArray(list) ? list : [];
  const hidden = suppressedSet(previewed);
  const shown = new Set(visibleIndices(arr, hidden, max));
  return arr.filter((e, i) => e && !shown.has(i) && !hidden.has(e.id));
}

// ---- the order: stable or last used (toolbar.recentOrder) ------------------------
//
// Two ways to order the strip, one setting (the view profile's toolbar.recentOrder):
//
//   stable  the order is the user's, arranged by drag. A visit never moves a tab; a new
//           one takes the slot after the last tab; a full strip demotes its least
//           recently used tab (admitRecent below).
//   recent  last used first. The WHOLE list (tabs and the off-strip queue) is kept in
//           recency order, so a visit puts its entry first and everything else moves
//           down one: the least recent tab falls off the end of the tabs onto the head
//           of the queue, which is the demotion rule of the stable order, for free.
//           Drag does not reorder (the next visit would undo it); a tab can still be
//           dragged onto a view.
//
// Unset, the order follows the input: a strip that pans (a touch screen, the native
// app: stripPans) is last used, because a finger does not arrange tabs by drag; a
// fitted strip (mouse) is stable. Junk in the blob is "unset".
export const ORDER_STABLE = 'stable';
export const ORDER_RECENT = 'recent';

export function recentsOrder(section, pans = false) {
  const v = section && typeof section === 'object' ? section.recentOrder : undefined;
  if (v === ORDER_STABLE || v === ORDER_RECENT) return v;
  return pans ? ORDER_RECENT : ORDER_STABLE;
}

// The list in recency order, most recent first. Stable: entries of equal recency (never
// visited here, or two placements of one linked window) keep their order.
function byRecency(list, recency) {
  return list.map((e, i) => [e, recency(e), i])
    .sort((a, b) => (b[1] - a[1]) || (a[2] - b[2]))
    .map((x) => x[0]);
}

// The list to keep when the order changes. Nothing is added or dropped: stable -> last
// used sorts it by recency; last used -> stable keeps the current order as the new
// arrangement (returned by reference).
export function switchRecentsOrder(list, from, to, recency = () => 0) {
  const arr = Array.isArray(list) ? list : [];
  if (from === to || to !== ORDER_RECENT) return arr;
  return byRecency(arr, recency);
}

// Give `entry` a tab, and return the list it should be stored as.
//
// Called on every access to a window that isn't already a tab — whether it has never
// been in the strip or was pushed off it — because "the window I just moved to has no
// tab" is the same wrong answer in both cases.
//
// In the last-used order (`order: ORDER_RECENT`) there is one outcome: the entry goes
// first and the rest follow by recency (the list unchanged, by reference, when it is
// already first). A previewed window's entry is placed the same way: it draws nothing
// while the preview holds it, and its tab comes back at its place by recency.
//
// In the stable order, three outcomes:
//
//   • it is ALREADY a tab (or is suppressed and already in the list) — the list is
//     returned unchanged, by reference. In this order re-accessing a window must never move its
//     tab: the order is the user's, arranged by drag, and re-sorting it on every
//     visit is what makes a strip you can't aim at.
//   • there is ROOM — it takes the slot just past the last tab.
//   • the tabs are FULL — the least-recently-used one gives up its slot, in place, and
//     is re-filed at the head of the off-strip queue. Nothing is destroyed; the
//     demoted entry is first in line to come back.
//
// The cap counts TABS, not entries: an entry whose window is in the preview draws
// nothing, so it neither holds a slot nor gets demoted for one — demoting it would
// free no space and would re-file the tab that is waiting for the preview to let go.
//
// `recency` maps an entry to its access sequence (higher = more recent); the caller
// owns that store (captureCache.accessed), this module only ranks with it.
export function admitRecent(list, entry, { previewed, max = MAX_RECENTS, recency = () => 0, order = ORDER_STABLE } = {}) {
  if (!entry || !entry.id) return Array.isArray(list) ? list : [];
  const hidden = suppressedSet(previewed);
  const arr = Array.isArray(list) ? list : [];
  const key = keyOf(entry);
  if (order === ORDER_RECENT) {
    if (arr[0] && keyOf(arr[0]) === key) return arr;
    return [entry, ...byRecency(arr.filter((e) => e && keyOf(e) !== key), recency)];
  }
  // A suppressed window's entry is placed the moment it exists and then left alone:
  // it draws nothing either way, and moving it would rearrange the strip the user
  // gets back when the preview closes.
  const alreadyPlaced = hidden.has(entry.id)
    ? arr.some((e) => e && keyOf(e) === key)
    : visibleIndices(arr, hidden, max).some((i) => keyOf(arr[i]) === key);
  if (alreadyPlaced) return arr;

  // Off-strip and being visited again: it is coming back as a tab, so drop the stale
  // placement first and let the rules below decide where it lands.
  const next = arr.filter((e) => e && keyOf(e) !== key);
  const vis = visibleIndices(next, hidden, max);
  const after = vis.length ? vis[vis.length - 1] + 1 : 0;
  if (vis.length < max) {
    next.splice(after, 0, entry);
    return next;
  }
  // Full. vis.length === max >= 1, so there is always a tab to demote.
  let slot = vis[0];
  let lru = Infinity;
  for (const i of vis) {
    const seq = recency(next[i]);
    if (seq < lru) { lru = seq; slot = i; }
  }
  const demoted = next[slot];
  next[slot] = entry;
  // Head of the off-strip queue — the slot immediately past the last tab. `after` is
  // still that boundary: the swap above changed what is in a slot, not how many.
  next.splice(after, 0, demoted);
  return next;
}

// Hold the stored list to its ceiling. The tail is the least-recently-used end of the
// off-strip queue (see "the off-strip queue"), so dropping from there loses the
// entries the user is least likely to ever come back to — and never a tab, since tabs
// live in the first `max` slots and the ceiling is far above the cap.
export function trimRecentsHistory(list, max = RECENTS_HISTORY_MAX) {
  const arr = Array.isArray(list) ? list : [];
  return arr.length <= max ? arr : arr.slice(0, max);
}

// Drag-reorder in VISIBLE coordinates. The toolbar hands back an insertion gap into
// the tabs it drew — the strip minus the suppressed entries, cut off at the cap — so
// the move is computed there and then written back through the durable list.
//
// Entries with no tab (suppressed, or off-strip) hold their durable slots while the
// visible ones shuffle around them: their position is the position their tab will
// reappear in, and a drag the user made among the tabs they can see must not silently
// re-file the ones they can't. Returns a new list, or null when the drag is a no-op —
// always in the last-used order, where the next visit would undo any arrangement.
export function reorderVisibleRecents(list, { previewed, entry, toIndex, max = MAX_RECENTS, order = ORDER_STABLE } = {}) {
  if (order === ORDER_RECENT || !Number.isFinite(toIndex)) return null;
  const hidden = suppressedSet(previewed);
  const arr = Array.isArray(list) ? list : [];
  const slots = visibleIndices(arr, hidden, max);
  const from = slots.findIndex((i) => arr[i].id === entry?.id && arr[i].session === entry?.session);
  if (from === -1) return null;
  // Translate the insertion GAP into a final slot: removing the dragged tab first
  // shifts everything after it down one, so a gap past the source maps one lower.
  let to = toIndex > from ? toIndex - 1 : toIndex;
  to = Math.max(0, Math.min(slots.length - 1, to));
  if (to === from) return null;
  const moved = slots.map((i) => arr[i]);
  moved.splice(to, 0, moved.splice(from, 1)[0]);
  const out = [...arr];
  slots.forEach((slot, k) => { out[slot] = moved[k]; });
  return out;
}

// Owns the strip's half of the shared blob: the write guard, the change
// signature, and — critically — the rule that NOTHING MAY BE WRITTEN BEFORE THE
// FIRST READ.
//
// That rule exists because violating it silently destroys the user's data, and
// the SplitManager constructor violates it by default. addUnit() -> focus() ->
// _refreshToolbar() runs while recentItems is still [], BEFORE _restoreRecents()
// gets to look at the store. An unguarded persist there writes an empty strip;
// StateStore.patchSection mutates the in-memory blob (and the localStorage cache)
// synchronously, so the restore that follows reads back the empty array it just
// wrote, and 400ms later the debounced flush pushes that emptiness to tmux —
// erasing a strip the user spent real time arranging. The symptom is "recents
// never restore", and it looks exactly like a restore that was never implemented.
//
// Reordering the constructor would fix today's instance, but the hazard is a
// lifecycle invariant, not a line number: any future early refresh reintroduces
// it. So the guard lives with the data, and this class is deliberately free of
// DOM/lit dependencies so `node --test` can drive the real boot order against it.
export class RecentsPersistence {
  // `store` is the StateStore singleton (only .section()/.patchSection() are used,
  // so a plain stub works in tests).
  // The bound is the HISTORY ceiling, not the tab cap — what is stored is the strip
  // AND its off-strip queue, and the cap is a property of the rendering client (it can
  // even differ mid-write between two browsers) rather than of the stored data.
  constructor(store, section = 'recentTabs', max = RECENTS_HISTORY_MAX) {
    this.store = store;
    this.sectionName = section;
    this.max = Math.max(1, Math.floor(Number(max) || RECENTS_HISTORY_MAX));
    this._sig = null;
    this._restored = false;
    this._foreign = [];   // entries of kinds this page does not know (foreignRecents)
    // Visits recorded before the store's first load (noteVisit), most recent first.
    // That load replaces the strip with the stored one (adopt), which on a freshly
    // started tmux server is empty: the window the page opened on was wiped, and
    // nothing recorded it again until the next switch — an empty strip, no tab, no
    // "…". So until the load is in, every visit is kept here and put back on top of
    // whatever it brings; the next persist publishes them.
    this._early = [];
    store.onFirstLoad?.(() => { this._early = []; });
    // Two browsers visiting windows at the same moment each write the whole strip;
    // merge them rather than letting the later write erase the other's visit.
    store.registerMerge?.(section, mergeRecentTabs);
  }

  // Read the persisted strip. Until this has run, persist() is inert.
  restore() {
    const raw = this.store.section(this.sectionName).windows;
    this._foreign = foreignRecents(raw, this.max);
    const list = sanitizeRecents(raw, this.max);
    this._sig = recentsSignature(list);
    this._restored = true;
    return this._withEarly(list);
  }

  // A visit (an entry admitted to the strip). Only one made before the first load is
  // remembered: after it, the strip is the authority and persist writes it as it is.
  noteVisit(entry) {
    if (this.store.loadedOnce || !entry || !remembers(entry, 'persist')) return;
    const key = placeKey(entry);
    this._early = [entry, ...this._early.filter((e) => placeKey(e) !== key)];
  }

  // The stored list with the early visits on top. The signature stays the stored
  // list's, so the merged one counts as a change and the next persist writes it.
  _withEarly(list) {
    return this._early.length ? mergeEarlyVisits(this._early, list, this.max) : list;
  }

  // Write the strip if it actually changed. Returns whether a write was issued —
  // callers ignore it, but it makes the guard's behavior assertable.
  //
  // TWO guards, for two versions of the same hazard. `_restored` covers the local
  // boot order described above. `store.loadedOnce` covers the SHARED one: until the
  // first layout push, everything this client holds came out of its own localStorage
  // cache, and on a browser opening for the first time that is nothing at all.
  // Writing then publishes an empty strip to every other browser on the tmux server
  // — same erasure as before, but from a client that never had the data. So no
  // section writes until the server's own answer (or its "I hold nothing") is in.
  //
  // The signature only advances on an ACCEPTED write: patchSection returns false
  // when the store swallows it (mid-apply), and recording the signature anyway would
  // remember the change as published and never write it again.
  persist(list) {
    if (!this._restored) return false;        // the invariant above
    if (!this.store.loadedOnce) return false; // …and the shared one
    // Only the kinds that persist, and only their durable fields (storedItem);
    // active/disabled/working are per-render. A page-local entry changing is no
    // change to the blob.
    const kept = persistableRecents(list);
    const sig = recentsSignature(kept);
    if (sig === this._sig) return false;    // unchanged: do not bump the blob's rev
    const ok = this.store.patchSection(this.sectionName, { windows: kept.map(storedItem).concat(this._foreign) });
    if (ok) this._sig = sig;
    return ok;
  }

  // Re-read after another client wrote. Returns the new list, or null when the
  // blob still matches what we hold (the echo of our own write, or an unrelated
  // section changing) so the caller can skip a pointless re-render.
  adopt() {
    const raw = this.store.section(this.sectionName).windows;
    this._foreign = foreignRecents(raw, this.max);
    const list = sanitizeRecents(raw, this.max);
    const sig = recentsSignature(list);
    if (sig === this._sig) return null;
    this._sig = sig;
    return this._withEarly(list);
  }
}

// ---- dragging a tab out of the strip ------------------------------------------
//
// A recents tab has always been draggable WITHIN the strip (reorder). Dropping one
// onto a terminal region is the other half of the same gesture — "put that window
// THERE" — and it is the only way to name a region other than the focused one with
// the pointer alone (see SplitManager.moveWindowTo).
//
// It rides a private MIME type rather than text/plain for two reasons. The regions
// have to decide in `dragover` whether they accept the drop, and `types` is the only
// thing readable that early — a text/plain drag from anywhere else (a link, a
// selection) would otherwise light every region up as a target. And a payload the
// browser considers plain text is one some other drop handler may decide to paste;
// a type nobody else claims can only ever be read by the code that wrote it.
export const RECENT_DRAG_TYPE = 'application/x-tmuxtogo-recent';

// (session, window) is the pair a tab stands for — a window linked into two sessions
// earns a tab per session, and dropping one of them must land in the session it was
// dragged from. Newline-separated because a tmux session name may contain spaces (so
// the old space-joined key is ambiguous to split) but never a newline.
export function recentDragPayload(entry) {
  return `${(entry && entry.session) || ''}\n${(entry && entry.id) || ''}`;
}

// Total, like everything else that reads from outside: a payload that isn't one
// degrades to "not a recents drag" rather than to a move of window `undefined`.
export function parseRecentDrag(raw) {
  if (typeof raw !== 'string') return null;
  const nl = raw.indexOf('\n');
  if (nl < 0) return null;
  const id = raw.slice(nl + 1);
  return id ? { session: raw.slice(0, nl), id } : null;
}

// Is this drag one of ours? Asked by every region on every dragover, from `types`
// alone — see RECENT_DRAG_TYPE.
export function carriesRecentDrag(dt) {
  const types = dt && dt.types;
  if (!types) return false;
  return Array.prototype.includes.call(types, RECENT_DRAG_TYPE);
}

// ---- the track under the system's side strip ------------------------------------
//
// The native host reserves a vertical strip at one screen edge for its own buttons
// (profile `barStrip`: { side, width }). Everything the page lays out stays inside the
// safe width, but the recents TRACK may run on under that strip, to the screen edge.
// stripTrack says how far, from numbers only:
//
//   strip          { side: 'left'|'right', width } as the host sent it, or null
//   bar            the toolbar row's box { x, width } in the viewport
//   viewportWidth  the viewport's width
//   blocked        the host's blocked rectangles { x, y, width, height } (clock, icons)
//   row            the toolbar row's vertical span { y, height }, to test them against
//
// The row meets the strip only when its outer edge on the strip's side lies on the
// strip's inner edge (within a pixel): that is true of a full-width row and of the half
// of a split that touches the strip, and false of a half that ends at the hinge. Then
// the track extends by the gap to the screen edge, cut short at the nearest blocked
// rectangle that overlaps the row inside the strip, so no tab is drawn under one.
// `spacer` is the end room the track keeps (the same width), so the last tab can
// scroll fully into the clear area. No strip, or a row that does not meet it, or no
// room left: null, and the track is exactly what it was.
export function stripTrack({ strip, bar, viewportWidth, blocked = [], row = null } = {}) {
  const w = strip && Number.isFinite(strip.width) ? strip.width : 0;
  const side = strip?.side;
  if (!(w > 0) || (side !== 'left' && side !== 'right')) return null;
  const x = Number(bar?.x), bw = Number(bar?.width), vw = Number(viewportWidth);
  if (![x, bw, vw].every(Number.isFinite) || bw <= 0 || vw <= 0) return null;
  const gap = side === 'right' ? vw - (x + bw) : x;
  if (Math.abs(gap - w) > 1) return null;
  let extend = gap;
  const edge = side === 'right' ? x + bw : x;   // the row's outer edge, where the strip starts
  for (const r of Array.isArray(blocked) ? blocked : []) {
    if (!r || ![r.x, r.y, r.width, r.height].every(Number.isFinite) || r.width <= 0 || r.height <= 0) continue;
    if (row && (r.y >= row.y + row.height || r.y + r.height <= row.y)) continue;   // not in the row
    if (side === 'right') {
      if (r.x + r.width <= edge) continue;                  // wholly inside the row, not the strip
      extend = Math.min(extend, Math.max(0, r.x - edge));
    } else {
      if (r.x >= edge) continue;
      extend = Math.min(extend, Math.max(0, edge - (r.x + r.width)));
    }
  }
  if (!(extend > 0)) return null;
  return { side, extend, spacer: extend };
}

// ---- the row under the host's status corner ---------------------------------------
//
// The native host may move the toolbar row up beside the system's status cluster at a top
// corner (profile `cornerCover`: { x, y, width, height }, feature `cornerCover`). The row
// keeps its box; the track runs on under the cluster, and its pages end `keep` px short of
// that end, so the last tab and the "⋯" scroll fully into the clear.
//
//   cover  the host's rectangle in the viewport, or null
//   bar    the toolbar row's box { x, y, width, height } in the viewport
//
// { side: 'left'|'right', keep } when the rectangle lies over one end of the row, else null.
export function coverTrack({ cover, bar } = {}) {
  const ok = (r) => !!r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0;
  if (!ok(cover) || !ok(bar)) return null;
  if (cover.y >= bar.y + bar.height || cover.y + cover.height <= bar.y) return null;
  const barEnd = bar.x + bar.width, end = cover.x + cover.width;
  let side, keep;
  if (end >= barEnd - 1 && cover.x > bar.x) { side = 'right'; keep = barEnd - cover.x; }
  else if (cover.x <= bar.x + 1 && end < barEnd) { side = 'left'; keep = end - bar.x; }
  else return null;
  return keep > 0 && keep < bar.width ? { side, keep } : null;
}

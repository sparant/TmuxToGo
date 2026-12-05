// Independent VIEWS of one tmux server (DESIGN-multiwindow.md §3, phase 1).
//
// A view is one page with its own split layout: which regions exist and which window
// each shows, the main terminal's window included. The PRIMARY view is every page that
// has no view id — the first app window and every plain browser — and they stay in sync
// with each other exactly as before: the primary region on the shared base session, the
// layout in the shared 'split' section, mirrored live. A SECONDARY view (id `V`) puts its
// primary region on its own grouped session (VIEW_SESSION_PREFIX + V, the mechanism split
// regions already use) and keeps its layout in its own section (VIEW_SECTION_PREFIX + V)
// of the same shared store. Nothing else is per view: recents, pins, settings, theme,
// clips, marks and the session order stay shared.
//
// One window in one view: every view's section says which windows it shows, so each page
// treats the windows OTHER views show as it treats the windows its own other regions
// show. A view that has gone away must not hold its windows forever, so each section
// carries a heartbeat (`at`, the writer's clock, rewritten every BEAT_MS while the view
// is alive) and a section not refreshed for STALE_MS stops counting; one older than
// RETAIN_MS is deleted.
//
// Import-light and DOM-free so `node --test` loads it (split-manager.js imports lit and
// cannot); split-manager.js does the wiring.
import { pickSplitWindow } from './mru-order.js';
import { toRef, tmuxIdOf } from './item-ref.js';
import { ARRANGEMENT, mergeArrangement } from './section-merge.js';

// The page address parameter a native host sets when it opens a secondary view:
// `/?view=<id>`.
export const VIEW_PARAM = 'view';
// What an id may be: the grouped session name is built from it and the server keeps
// only [A-Za-z0-9_-] of a session name, capped at 64 (server/handlers.go
// sanitizeSessionName), so an id outside this set is refused rather than altered (two
// different ids must never sanitize to one session).
export const VIEW_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
// The shared layout (the primary view's) and the per-view sections.
export const SHARED_SECTION = 'split';
export const VIEW_SECTION_PREFIX = 'split@';
// A secondary view's grouped session: deterministic, so a reload or reconnect comes back
// on the same name (tmux reaps the old one when its client goes: destroy-unattached).
export const VIEW_SESSION_PREFIX = 'web-v-';
// Heartbeat: rewritten this often while a view is alive…
export const BEAT_MS = 15000;
// …stops holding its windows after this long without a beat (long enough for a
// background browser tab, whose timers run about once a minute)…
export const STALE_MS = 90000;
// …and its section is deleted after this long.
export const RETAIN_MS = 24 * 60 * 60 * 1000;

// A view id, or null for anything that is not one.
export function parseViewId(raw) {
  return typeof raw === 'string' && VIEW_ID_RE.test(raw) ? raw : null;
}

// THE GATE. The view id this page runs as, or null (the primary view).
//
// Honoured only in a native host (`hosted`: the host bridge's handler is present,
// host-bridge.js findHandler — only a native host can register it): a `?view=` typed into
// a plain browser is ignored, and that page is a primary view like any other. To let a
// desktop browser open independent views later, this is the one line to change (drop the
// `hosted` requirement, or replace it with a page-side opt-in); everything downstream
// already works from the id alone.
export function pageViewId({ search = '', hosted = false } = {}) {
  if (!hosted) return null;
  let raw = null;
  try { raw = new URLSearchParams(String(search || '')).get(VIEW_PARAM); } catch { raw = null; }
  return parseViewId(raw);
}

// A view page's start window (the other terminal handed over to a second app window,
// other-terminal.js): `?view=<id>&start=@N[&startSession=<s>]`. { id, session } or null —
// only for a named view of a hosted page, only a well-formed window id.
export const START_PARAM = 'start';
export const START_SESSION_PARAM = 'startSession';
export function pageStartWindow({ search = '', hosted = false } = {}) {
  if (!pageViewId({ search, hosted })) return null;
  let q = null;
  try { q = new URLSearchParams(String(search || '')); } catch { return null; }
  const id = q.get(START_PARAM);
  if (typeof id !== 'string' || !/^@[0-9]+$/.test(id)) return null;
  const s = q.get(START_SESSION_PARAM);
  return { id, session: typeof s === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(s) ? s : '' };
}

// The store section holding a view's layout: the shared one for the primary view.
export function viewSection(id) {
  const v = parseViewId(id);
  return v ? VIEW_SECTION_PREFIX + v : SHARED_SECTION;
}

// The session a view's primary region attaches: '' (the shared base) for the primary view.
export function viewSession(id) {
  const v = parseViewId(id);
  return v ? VIEW_SESSION_PREFIX + v : '';
}

// Which view a store section belongs to: null for the shared layout, the id for a view's
// own section, undefined for anything else (another section, or a malformed view name).
export function viewOfSection(name) {
  if (name === SHARED_SECTION) return null;
  if (typeof name !== 'string' || !name.startsWith(VIEW_SECTION_PREFIX)) return undefined;
  return parseViewId(name.slice(VIEW_SECTION_PREFIX.length)) ?? undefined;
}

// Every layout section in a store state: [name, view, section].
export function layoutSections(state) {
  const out = [];
  if (!state || typeof state !== 'object') return out;
  for (const name of Object.keys(state)) {
    const view = viewOfSection(name);
    const sec = state[name];
    if (view === undefined || !sec || typeof sec !== 'object' || Array.isArray(sec)) continue;
    out.push([name, view, sec]);
  }
  return out;
}

// The windows a layout section shows: the primary region's and every extra region's.
// The blob is untrusted, so anything that is not a window id is skipped. Stored ids are
// item refs ('tmux:@3', item 106) or legacy bare ids; both come back bare.
export function windowsOf(section) {
  const s = section && typeof section === 'object' ? section : {};
  const ids = [];
  const add = (v) => { const id = tmuxIdOf(v); if (id && !ids.includes(id)) ids.push(id); };
  add(s.primaryWindowId);
  if (Array.isArray(s.regions)) for (const r of s.regions) add(r && typeof r === 'object' ? r.windowId : null);
  return ids;
}

// Liveness of the layout sections, as THIS page sees it. A section is alive while its
// heartbeat keeps changing. The heartbeat is the writer's clock, and two devices' clocks
// can disagree, so it is trusted only once: the first time a section is seen its age is
// read from `at` (clamped to [0, stale]; a section with no `at` yet counts as just
// seen); after that only a CHANGE of `at`, timed by this page's own clock, keeps it alive.
// A skewed writer is thus misjudged for at most one beat.
export class ViewBeats {
  constructor({ stale = STALE_MS } = {}) {
    this.stale = stale;
    this._seen = new Map();   // section name -> { at, local }
  }

  observe(state, now = Date.now()) {
    const present = new Set();
    for (const [name, , sec] of layoutSections(state)) {
      present.add(name);
      const at = Number(sec.at) || 0;
      const prev = this._seen.get(name);
      if (prev && prev.at === at) continue;
      const age = prev || !at ? 0 : Math.min(Math.max(now - at, 0), this.stale);
      this._seen.set(name, { at, local: now - age });
    }
    for (const name of [...this._seen.keys()]) if (!present.has(name)) this._seen.delete(name);
  }

  live(name, now = Date.now()) {
    const s = this._seen.get(name);
    return !!s && now - s.local < this.stale;
  }
}

// The windows OTHER live views show: Map windowId -> the view showing it (null = the
// primary view). `self` is this page's own section name.
//
// `scope`: whose claims count (pageScope). Only the views of ONE app instance — the pages
// that share a host scope — keep out of each other's windows; a page with no scope (a
// plain browser: the primary view, the desktop) counts nobody's claims, and nobody counts
// a section written in another scope or in none. So a desktop browser, the ssh console
// and another device's app are never refused a window, and never refuse one.
export function otherViewWindows(state, { self = SHARED_SECTION, beats = null, now = Date.now(), scope = null } = {}) {
  const out = new Map();
  if (scope == null) return out;
  for (const [name, view, sec] of layoutSections(state)) {
    if (name === self || !inScope(sec, scope) || sectionAway(sec) || (beats && !beats.live(name, now))) continue;
    for (const id of windowsOf(sec)) if (!out.has(id)) out.set(id, view);
  }
  return out;
}

// Is any secondary view other than `self` alive? The primary view's pages beat only
// then: with no secondary view there is nobody to tell, and the store sees no extra
// writes.
export function anyLiveView(state, { self = SHARED_SECTION, beats = null, now = Date.now(), scope = null } = {}) {
  if (scope == null) return false;
  return layoutSections(state).some(([name, view, sec]) => view !== null && name !== self
    && inScope(sec, scope) && !sectionAway(sec) && (!beats || beats.live(name, now)));
}

// ---- scope: one app instance's views (README § Host bridge, Views) --------------
//
// The "one window, one view" rule is for the windows of one app on one device: they are
// the views a person sees side by side. It never binds a desktop browser, the console, or
// another device. A hosted page's scope is the host's instance id (profile `instance`,
// 1 to 64 of A–Z a–z 0–9 _ -), or HOST_SCOPE when the host gave none (an app from before
// the field: all its windows are one instance); a plain browser has none. Each page
// stamps its scope on the section it beats (`scope`), and only sections of its own scope
// count (otherViewWindows, anyLiveView).
export const SCOPE_FIELD = 'scope';
export const HOST_SCOPE = 'host';
const SCOPE_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function pageScope({ hosted = false, instance = null } = {}) {
  if (!hosted) return null;
  return typeof instance === 'string' && SCOPE_RE.test(instance) ? instance : HOST_SCOPE;
}

export function inScope(sec, scope) {
  return scope != null && !!sec && typeof sec === 'object' && sec[SCOPE_FIELD] === scope;
}

// The view sections to delete: another view's whose heartbeat is older than `retain`
// (writer's clock — at a day's scale, skew does not matter). The shared section and our
// own are never pruned; a section with no heartbeat yet is still being written.
export function prunableSections(state, { self = SHARED_SECTION, now = Date.now(), retain = RETAIN_MS } = {}) {
  return layoutSections(state)
    .filter(([name, view, sec]) => view !== null && name !== self && Number(sec.at) > 0 && now - Number(sec.at) > retain)
    .map(([name]) => name);
}

// The window a view with no saved layout starts on: the most recently used window no
// view shows (pinned windows avoided, as a new split avoids them), else any window no
// view shows (pickSplitWindow walks never-visited windows after the visited ones, in the
// listing order), else null — every window is shown elsewhere; the page then shows an
// empty state with a way to make one. `occupied`: windows shown by other views and by
// this page's other regions; `previewed`: the pinned windows.
export function pickViewStart({
  placements = [], captures = [], recents = [], accessed = null, occupied = [], previewed = [],
} = {}) {
  const busy = new Set(occupied || []);
  const withPins = new Set([...busy, ...(previewed || [])]);
  const lists = { placements, captures, recents, accessed };
  return pickSplitWindow({ ...lists, occupied: withPins }) || pickSplitWindow({ ...lists, occupied: busy }) || null;
}

// How many windows on the server no view shows (`shown`: every window any live view
// shows, this page's included). What a host needs to offer "New Window" sensibly.
export function freeWindowCount({ placements = [], shown = [] } = {}) {
  const busy = new Set(shown || []);
  const ids = new Set();
  for (const p of placements || []) {
    const id = p && typeof p.id === 'string' ? p.id : null;
    if (id && !busy.has(id)) ids.add(id);
  }
  return ids.size;
}

// ---- A view coming back (bridge feature `viewReturn`) ---------------------------
//
// A page can be kept alive off screen: the iPhone app keeps its web view while the app
// is in the background, and iOS stops the page's timers meanwhile. Its heartbeat stops
// with them, and after STALE_MS another view may take a window it showed. When it comes
// back (visible again, or its socket reconnected) it must not just carry on: its next
// beat would claim the taken window again, and two views would show one window.
//
// So a returning view first HOLDS its heartbeat, waits until what it knows of the other
// views is current, checks, and only then beats again. "Current" is judged on the
// primary unit's socket (the store's transport — every layout push carries the shared
// blob): either the first layout on a socket that opened after the return (a reconnect's
// first push is a full one), or a Pong received after the return on a socket that has
// already delivered a layout (the server wrote every push queued before it first; a
// socket kept across the gap delivers what it buffered before the answer). The waking
// page probes its link at once (TerminalUnit.noteWake), so that answer is about a
// second away.
export class ViewReturn {
  constructor() {
    this.since = 0;        // when the return began; 0 = not returning
    this._open = 0;        // when the primary socket last opened
    this._layout = false;  // has that socket delivered a layout yet?
    this._pong = 0;        // the last Pong on it
    this.checked = 0;      // when the last return was checked
  }

  // Returning: hold the heartbeat until the check. A second return before the check
  // keeps the first one's start (any fresh signal after it will do).
  begin(now = Date.now()) {
    if (!this.since) this.since = now || 1;
  }

  get holding() { return this.since > 0; }

  // The heartbeat may be written: never while a return is unchecked.
  mayBeat() { return !this.holding; }

  // The primary socket opened (connect or reconnect).
  opened(now = Date.now()) {
    this._open = now;
    this._layout = false;
    this._pong = 0;
  }

  // A layout arrived on the primary socket. True when the return can be checked now.
  layout() {
    this._layout = true;
    return this.fresh();
  }

  // A Pong arrived on the primary socket. True when the return can be checked now.
  pong(now = Date.now()) {
    this._pong = now;
    return this.fresh();
  }

  // Is the page's copy of the other views current enough to check against?
  fresh() {
    if (!this.since || !this._layout) return false;
    return this._open >= this.since || this._pong >= this.since;
  }

  // The check ran: the heartbeat may go again (and the claim counts as renewed from
  // now, so the next tick beats rather than starting another return).
  done(now = Date.now()) {
    this.since = 0;
    this.checked = now;
  }
}

// Has this page's own claim possibly lapsed? Its last beat is older than the limit
// after which other views stop counting it (`lastBeat` 0: it never beat, nothing to
// lapse). A page whose timers were stopped wakes with this true, possibly before the
// page hears it is visible again: it then returns as if it had been told.
export function claimLapsed({ lastBeat = 0, now = Date.now(), stale = STALE_MS } = {}) {
  return lastBeat > 0 && now - lastBeat >= stale;
}

// What each of a returning page's regions does. The check is against OTHER views only:
// a region whose window no other live view shows stays exactly where it is (nothing is
// re-picked, nothing moves). A region whose window another view shows now gives it up —
// the view that took it keeps it — and lands by the rule the page uses at load:
//   • a named view's main region: the most recently used window no view shows
//     (pickViewStart, as a new view starts), else the empty state;
//   • the primary view's main region (named: false): it stays — it is on the shared
//     base session, whose window a desktop browser and the ssh console show too, and the
//     primary view is never refused a window;
//   • any other region: the most recently used window no view shows, else it closes
//     (the main region always stays).
// Regions are settled in order, each landing claimed before the next picks.
//
// units:   [{ key, window, session, main }] — the page's regions on screen, main first
// others:  Map|iterable of window ids other LIVE views show
// -> [{ key, action: 'stay'|'move'|'empty'|'close', id?, session? }]
export function planViewReturn({
  named = false, units = [], others = [], placements = [], captures = [], recents = [],
  accessed = null, previewed = [],
} = {}) {
  const taken = new Set(others instanceof Map ? others.keys() : (others || []));
  const mine = new Set((units || []).map((u) => u && u.window).filter(Boolean));
  const out = [];
  for (const u of units || []) {
    if (!u) continue;
    if (!u.window || !taken.has(u.window)) { out.push({ key: u.key, action: 'stay' }); continue; }
    if (u.main && !named) {
      // The primary view is never moved off a window because another view shows it: its
      // main terminal is on the shared base session, which a desktop browser and the ssh
      // console show too (a window two views share is allowed for it).
      out.push({ key: u.key, action: 'stay' });
      continue;
    }
    mine.delete(u.window);
    const occupied = [...taken, ...mine];
    const pick = pickViewStart({ placements, captures, recents, accessed, occupied, previewed });
    if (pick) {
      mine.add(pick.id);
      out.push({ key: u.key, action: 'move', id: pick.id, session: pick.session || '' });
    } else {
      out.push({ key: u.key, action: u.main ? (named ? 'empty' : 'stay') : 'close' });
    }
  }
  return out;
}

// The heartbeat tick's decision (SplitManager._viewTick): does this tick start a return
// (the page's own claim may have lapsed while its timers were stopped), and may it write
// the heartbeat? Only a page that beats at all is concerned — a secondary view always,
// the primary view's pages while another view is alive (`anyLive`). A page holding a
// return (`holding`), or starting one now, writes no heartbeat: it checks the other
// views first (ViewReturn), so it cannot claim a window another view took meanwhile.
// `checked`: when the last return was checked (ViewReturn.checked) — a claim checked
// since its last beat has not lapsed. `connected`: the store's transport (the primary
// socket) is up — a beat written while it is down would only be queued, and sent on the
// reconnect BEFORE the return's check, claiming the windows again unchecked.
//
// `away`: the host said this page is off screen (bridge command setAway, feature
// viewAway): it holds nothing, so it neither beats nor starts a return until it is shown
// again. `markedAway`: its own section says away (another window of the same app
// declared it so, viewsAway) while it is not: a return all the same, so it checks and
// claims its windows again.
export function viewBeatStep({
  named = false, anyLive = false, holding = false, lastBeat = 0, checked = 0, connected = true,
  away = false, markedAway = false,
  now = Date.now(), beat = BEAT_MS, stale = STALE_MS,
} = {}) {
  if (away) return { begin: false, beat: false };
  const beating = !!named || !!anyLive;
  const begin = beating && !holding && (!!markedAway
    || claimLapsed({ lastBeat: lastBeat && Math.max(lastBeat, checked || 0), now, stale }));
  const write = beating && connected && !holding && !begin && now - (lastBeat || 0) >= beat;
  return { begin, beat: write };
}

// ---- Away and swap (bridge features viewAway and viewSwap) ----------------------
//
// AWAY. A view that is not on screen holds nothing. The host says when its window goes
// off screen (setAway) — or another window of the same app says it for a sibling it
// knows is off screen (viewsAway), which is the reliable path: the sibling may already
// be suspended. Either way the view's section gets `away` (the writer's clock): a
// section whose `away` is at or after its last heartbeat (`at`) holds no window, at
// once, for every page that reads the store — not after the STALE_MS lapse. The view
// clears it with its next heartbeat, which comes only after its return check (stay if
// its windows are still free, move off one another view took meanwhile).
export const AWAY_FIELD = 'away';

export function sectionAway(sec) {
  const away = Number(sec && sec[AWAY_FIELD]) || 0;
  return away > 0 && away >= (Number(sec && sec.at) || 0);
}

// SWAP. A pick of a window another view shows trades: this view takes it and the other
// view gets the window this view was showing, in one store write — both sections change
// together, so no window is ever claimed twice in the store. The other view's pages see
// their section rewritten and follow it (the primary view's pages through their live
// mirror; a named view through the `swap` mark below). Only a view whose pages can
// follow is traded with: the shared section (primary pages always mirror it), or a named
// section whose own pages wrote `swaps: 1` (this build and later). Any other keeps the
// old rule (the host brings it forward, or a notice).
export const SWAPS_FIELD = 'swaps';
export const SWAP_FIELD = 'swap';

export function canSwapWith(view, sec) {
  if (!sec || typeof sec !== 'object') return false;
  return view === null || !!sec[SWAPS_FIELD];
}

// A token for one swap (unique enough across the pages of one server).
export function swapToken(now = Date.now()) {
  return now.toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

// The other view's section patch for a swap: window `take` (which it shows) becomes
// `give` (the window this view shows, in `giveSession`), marked with `swap` so its pages
// know to follow. -> { section, patch, takeSession, owner } or null when the section cannot be
// traded with (canSwapWith) or does not show `take`.
export function planViewSwap({
  state, owner = null, take, give, giveSession = null, by = null, now = Date.now(), n = swapToken(now),
} = {}) {
  if (!take || !give || take === give) return null;
  const section = viewSection(owner);
  const sec = state && state[section];
  if (!canSwapWith(parseViewId(owner) ?? null, sec)) return null;
  let found = false;
  let takeSession = null;
  const patch = {};
  // `take` and `give` are bare ids; the section holds refs (or legacy bare ids).
  const giveRef = toRef(give) ?? give;
  if (tmuxIdOf(sec.primaryWindowId) === take) {
    found = true;
    takeSession = typeof sec.primarySession === 'string' ? sec.primarySession : null;
    patch.primaryWindowId = giveRef;
    patch.primarySession = giveSession || null;
  }
  if (Array.isArray(sec.regions)) {
    let changed = false;
    const regions = sec.regions.map((r) => {
      if (!r || typeof r !== 'object' || tmuxIdOf(r.windowId) !== take) return r;
      changed = true;
      if (!found) takeSession = typeof r.session === 'string' ? r.session : null;
      found = true;
      return { ...r, windowId: giveRef, session: giveSession || null };
    });
    if (changed) patch.regions = regions;
  }
  if (!found) return null;
  patch[SWAP_FIELD] = { n, take: toRef(take) ?? take, give: giveRef, by: by ?? null, at: now };
  return { section, patch, takeSession, owner: parseViewId(owner) ?? null };
}

// A named view's own section, merged when its pending writes meet another page's blob
// (StateStore rule 5): its own copy wins (it is the section's writer), except over a
// swap it has not seen yet — another view rewrote it to trade windows, and putting the
// old windows back would claim the traded window twice — and except over an `away` mark
// it has not seen yet (viewsAway from another window while this page was suspended):
// its heartbeat, built before it read the mark, would clear it and claim the window
// the marker then took, and the page would never run the return check the mark asks
// for. The mark stands until the page reads it; its return check, then its next beat,
// clear it as before. `base` is the section as the server held it before these edits:
// a mark already there was seen (the page clears it on purpose after its check).
export function mergeOwnView(base, mine, theirs) {
  const t = theirs && theirs[SWAP_FIELD];
  const m = mine && mine[SWAP_FIELD];
  if (t && t.n && (!m || m.n !== t.n)) return theirs;
  if (unseenAway(base, mine, theirs)) return theirs;
  // A write that did not touch the arrangement (a heartbeat) keeps the one another page
  // of this view made meanwhile (the primary view is shared by every plain browser).
  const group = (s) => JSON.stringify(ARRANGEMENT.map((k) => s?.[k] ?? null));
  if (group(mine) === group(base) && group(theirs) !== group(base)) return mergeArrangement(base, mine, theirs);
  return mine;
}

// Does `theirs` carry an away mark that the edits `mine` (made over `base`) never saw?
export function unseenAway(base, mine, theirs) {
  const ta = Number(theirs && theirs[AWAY_FIELD]) || 0;
  if (!(ta > 0) || !sectionAway(theirs)) return false;
  if (ta === (Number(base && base[AWAY_FIELD]) || 0)) return false;
  return ta > (Number(mine && mine[AWAY_FIELD]) || 0);
}

// A swap mark this page has not followed yet: the mark, or null. `last`: the token of
// the last one it followed (or found at load); `self`: this page's view id — a mark it
// wrote itself is not one to follow.
export function incomingSwap(sec, { last = null, self = null } = {}) {
  const s = sec && sec[SWAP_FIELD];
  if (!s || typeof s !== 'object' || !s.n || s.n === last) return null;
  if ((s.by ?? null) === (self ?? null) && self !== null) return null;
  return s;
}

// Which views a host's viewsAway names: ids (or null for the primary view), each valid,
// once each, never this page's own.
export function awayTargets(ids, self = null) {
  if (!Array.isArray(ids)) return null;
  const out = [];
  for (const raw of ids) {
    const v = raw === null ? null : parseViewId(raw);
    if (v === null && raw !== null) continue;
    if (v === (self ?? null)) continue;
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

// Does a view or layout section show window `id`: as primary or in a region.
// A live view holds bare ids, a stored section item refs (item 106): compared bare.
export function swapShows(v, id) {
  const want = tmuxIdOf(id);
  if (!v || !want) return false;
  if (tmuxIdOf(v.primaryWindowId) === want) return true;
  return Array.isArray(v.regions) && v.regions.some((r) => r && tmuxIdOf(r.windowId) === want);
}

// What a page that made a swap does with the store as it is now (no clock, no delay):
// 'drop'  - it no longer applies (this view left `take`, or the other view's section carries
//           a newer swap mark);
// 'done'  - the store shows the trade whole (the other section has the mark, this one claims take);
// 'own'   - the other half is in, only this page's own section lost its claim;
// 'both'  - the other section lacks the mark (lost to another writer's blob): write both again.
// Pure of the order the two views' writes reached the store in.
export function swapStep({ state, pending, own, view }) {
  if (!swapShows(view, pending.take)) return 'drop';
  const mark = state && state[pending.section] && state[pending.section][SWAP_FIELD];
  if (mark && mark.n !== pending.n && Number(mark.at) > pending.at) return 'drop';
  const markOk = !!mark && mark.n === pending.n;
  const ownOk = swapShows(state && state[own], pending.take);
  if (markOk && ownOk) return 'done';
  return markOk ? 'own' : 'both';
}

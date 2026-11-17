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
// The blob is untrusted, so anything that is not a window id is skipped.
export function windowsOf(section) {
  const s = section && typeof section === 'object' ? section : {};
  const ids = [];
  const add = (v) => { if (typeof v === 'string' && v && !ids.includes(v)) ids.push(v); };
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
export function otherViewWindows(state, { self = SHARED_SECTION, beats = null, now = Date.now() } = {}) {
  const out = new Map();
  for (const [name, view, sec] of layoutSections(state)) {
    if (name === self || (beats && !beats.live(name, now))) continue;
    for (const id of windowsOf(sec)) if (!out.has(id)) out.set(id, view);
  }
  return out;
}

// Is any secondary view other than `self` alive? The primary view's pages beat only
// then: with no secondary view there is nobody to tell, and the store sees no extra
// writes.
export function anyLiveView(state, { self = SHARED_SECTION, beats = null, now = Date.now() } = {}) {
  return layoutSections(state).some(([name, view]) => view !== null && name !== self
    && (!beats || beats.live(name, now)));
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

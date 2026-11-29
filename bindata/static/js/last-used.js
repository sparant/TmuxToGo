// The "Last used" panel's model: which windows, in what order, on which page, where
// each tile goes, which tiles are live, when a fresh order may replace the shown one,
// and what a finger slide on a tile means. The element is components/last-used-panel.js;
// it is shown in a native host's panel region by panel-host.js (showPanel('lastUsed')).
//
// THE LIST IS THE ⌃⌥L / ⌘⌥L SWITCHER'S. SplitManager.mruWalkOrder() is the one place
// that order is built (navigateMru walks it, the switcher bar draws it): the server's
// window directory ranked by access recency (captureCache.accessed, the shared
// @wt_state recency), never-visited windows after in (session, index) order, a linked
// window once, with the focused view's window pinned first. The switcher also visits
// readers (captures: a pane's scroll buffer read into a view) and marks. Captures are
// tiles here too (item 181: "the captures never show up in the list"), drawn from the
// reader's own copy and labelled "Capture of <session>:<index> <name> · <time>" with
// the reader's ≣ for an index (lastUsedStops, captureTileName); marks stay out (a mark
// is a line shown in a capture's reader). So the panel's order is the switcher's
// without its marks, the focused view's window or capture first (the current tile).
//
// Kept import-free (like mru-order.js, view-item.js) so `node --test` loads it.

// Tiles per page: the user asked for "the last 6 windows", more by panning.
export const PAGE_SIZE = 6;

// After a tap (or any touch) in the panel the shown order is held this long before a
// fresh one may replace it, so tiles never move under a finger that is about to tap
// the next one. A change made elsewhere (the keyboard, the sidebar) while nobody
// touches the panel shows on the next layout push.
export const HOLD_MS = 2500;

// The panel's windows from the switcher's walk: window stops only (an id with no kind
// prefix, or kind 'window'), in walk order, one entry per id.
export function lastUsedWindows(order) {
  const out = [];
  const seen = new Set();
  for (const e of Array.isArray(order) ? order : []) {
    if (!e || typeof e.id !== 'string' || !e.id) continue;
    if (e.kind && e.kind !== 'window') continue;
    if (!e.kind && e.id.includes(':')) continue;   // cap:, mark:, clip: ids
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push({ id: e.id, session: typeof e.session === 'string' ? e.session : '' });
  }
  return out;
}

// The panel's stops from the switcher's walk: its windows (as lastUsedWindows) and its
// captures ({ id: 'cap:N', session: '', kind: 'capture' }), in walk order, marks and
// copy buffers left out. A capture that was deleted is not in the walk (the walk lists
// only the captures this page still holds), so it drops out of the list by itself.
export function lastUsedStops(order) {
  const out = [];
  const seen = new Set();
  for (const e of Array.isArray(order) ? order : []) {
    if (!e || typeof e.id !== 'string' || !e.id || seen.has(e.id)) continue;
    const cap = e.kind === 'capture' || (!e.kind && e.id.startsWith('cap:'));
    if (cap) {
      if (!e.id.startsWith('cap:')) continue;
      seen.add(e.id);
      out.push({ id: e.id, session: '', kind: 'capture' });
      continue;
    }
    if (e.kind === 'service' || (!e.kind && isServiceStop(e))) {
      if (!isServiceStop(e)) continue;
      seen.add(e.id);
      out.push({ id: e.id, session: '', kind: 'service' });
      continue;
    }
    if (lastUsedWindows([e]).length) {
      seen.add(e.id);
      out.push({ id: e.id, session: typeof e.session === 'string' ? e.session : '' });
    }
  }
  return out;
}

export const isCaptureStop = (e) => !!e && typeof e.id === 'string' && e.id.startsWith('cap:');
// A service's stop (item 106): 'service:<name>'.
export const isServiceStop = (e) => !!e && typeof e.id === 'string' && e.id.startsWith('service:');
// A stop that is not a live window: drawn from the item's own copy, not a window capture.
export const isItemStop = (e) => isCaptureStop(e) || isServiceStop(e);

// When a capture was read, as the Captures panel says it (sidebar-copy.js renderCapture):
// the time to the second, the date before it when not today; '' before it is read.
export function captureStamp(at, now = Date.now()) {
  const n = Number(at);
  if (!Number.isFinite(n) || n <= 0) return '';
  const when = new Date(n);
  const today = when.toDateString() === new Date(now).toDateString();
  return (today ? '' : when.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ')
    + when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// A capture tile's name: "Capture of <session>:<index> <name> · <time>". The window's
// parts come from the window directory (the capture's window); a capture of a window
// that has gone keeps the title its reader was given ("main — window 2: bash").
// `label`: the name the person gave the capture (item 187), in place of "Capture of …".
export function captureTileName({ session = '', index, name = '', title = '', at = 0, now = Date.now(), label = '' } = {}) {
  if (label) {
    const stamp = captureStamp(at, now);
    return `${label}${stamp ? ` · ${stamp}` : ''}`;
  }
  let of = '';
  if (index != null && index !== '') of = `${session ? `${session}:` : ''}${index}${name ? ` ${name}` : ''}`;
  else of = String(title || name || 'a window');
  const stamp = captureStamp(at, now);
  return `Capture of ${of}${stamp ? ` · ${stamp}` : ''}`;
}

// The rows a capture's tile shows: the reader's rows in view, unless they are all blank
// (a window's capture ends in its screen's empty rows, and a reader smaller than the
// window shows those at the bottom): then the `rows` rows that end at the last line
// with ink. `line(i)` is buffer row i's text; [top, end) the rows.
export function captureTileRows(line, length, viewTop, rows) {
  const n = Math.max(0, Math.floor(length) || 0);
  const r = Math.max(1, Math.floor(rows) || 1);
  const top = Math.min(Math.max(0, Math.floor(viewTop) || 0), Math.max(0, n - 1));
  const ink = (i) => String(line(i) ?? '').trim() !== '';
  for (let i = top; i < Math.min(n, top + r); i++) if (ink(i)) return [top, Math.min(n, top + r)];
  let last = Math.min(n, top + r) - 1;
  while (last >= 0 && !ink(last)) last--;
  if (last < 0) return [top, Math.min(n, top + r)];
  return [Math.max(0, last + 1 - r), last + 1];
}

export function pageCount(n, size = PAGE_SIZE) {
  return Math.max(1, Math.ceil(Math.max(0, n) / size));
}

export function clampPage(page, n, size = PAGE_SIZE) {
  const p = Math.floor(Number(page) || 0);
  return Math.min(Math.max(0, p), pageCount(n, size) - 1);
}

// The indices whose tiles exist (and are polled): the page shown and its neighbours,
// so a swipe slides onto tiles that are already painted. [start, end).
export function liveRange(page, n, size = PAGE_SIZE) {
  const p = clampPage(page, n, size);
  return [Math.max(0, (p - 1) * size), Math.min(n, (p + 2) * size)];
}

// Where tile `i` goes: pages side by side, each laid out row-major in the grid that
// tileGrid() picked for one page (`cols` × `rows`), the page's own padding inside it.
// `pageW` is the page's width (the scroller's), `tileW`/`tileH` a cell's size.
export function tileBox(i, { cols, rows, tileW, tileH, pageW, gap = 8, pad = 8 }, size = PAGE_SIZE) {
  const page = Math.floor(i / size);
  const k = i % size;
  const c = cols > 0 ? k % cols : 0;
  const r = cols > 0 ? Math.floor(k / cols) : k;
  return {
    page,
    row: Math.min(r, Math.max(0, rows - 1)),
    col: c,
    x: page * pageW + pad + c * (tileW + gap),
    y: pad + r * (tileH + gap),
    width: tileW,
    height: tileH,
  };
}

// The page a scroll position shows (the nearest snap point).
export function pageAt(scrollLeft, pageW, n, size = PAGE_SIZE) {
  if (!(pageW > 0)) return 0;
  return clampPage(Math.round(scrollLeft / pageW), n, size);
}

export const orderSig = (list) => (list || []).map((e) => `${e.id}@${e.session || ''}`).join(' ');

// May a fresh order replace the shown one now? Only when it differs, and never while
// a pointer is down in the panel or within HOLD_MS of the last touch there.
export function mayReorder({ shown, fresh, pressed = false, heldUntil = 0, now = Date.now() }) {
  if (orderSig(shown) === orderSig(fresh)) return false;
  if (!shown || !shown.length) return true;
  return !pressed && now >= heldUntil;
}

// A press-and-drag along the page-dots strip PANS the pages continuously, as dragging
// the pages themselves would: the finger going left brings later pages in. So that one
// drag across the strip can reach every page, the pages move `dotsPanGain` px per px of
// finger: never less than 1 (the pages follow the finger), and enough that a drag over
// DOTS_TRAVEL of the strip's width goes from the first page to the last. The scroll is
// clamped to the pages; on release it snaps to the nearest page (pageAt).
export const DOTS_TRAVEL = 0.75;
export function dotsPanGain({ pageW, n, stripW, size = PAGE_SIZE }) {
  const max = (pageCount(n, size) - 1) * Math.max(0, pageW || 0);
  if (!(stripW > 0) || max <= 0) return 1;
  return Math.max(1, max / (DOTS_TRAVEL * stripW));
}
export function dotsPanScroll({ startScroll = 0, dx = 0, pageW, n, stripW, size = PAGE_SIZE }) {
  const max = (pageCount(n, size) - 1) * Math.max(0, pageW || 0);
  const s = startScroll - dx * dotsPanGain({ pageW, n, stripW, size });
  return Math.min(max, Math.max(0, s));
}

// What a finger slide that STARTED ON A TILE means. Drags along the page-dots strip
// pan the pages (above), and the gutters between tiles are the scroller's own native
// pan (scroll-snap); neither reaches this.
//
//   'page-next' / 'page-prev'  a fast horizontal flick: ≥ FLICK_PX across, mostly
//                              horizontal, within FLICK_MS — turns the page.
//   'tap'                      barely moved — the tile's click selects the window.
//   'slide'                    anything else: a slow or held slide over tiles. Turns
//                              no page; it is the preview's scrub (tile-scrub.js:
//                              the window under the finger is previewed, lifting
//                              ends the look).
export const FLICK_PX = 40;
export const FLICK_MS = 300;
export const TAP_PX = 10;
export function slideIntent({ dx = 0, dy = 0, ms = 0 }) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax <= TAP_PX && ay <= TAP_PX) return 'tap';
  if (ax >= FLICK_PX && ax >= 1.5 * ay && ms <= FLICK_MS) return dx < 0 ? 'page-next' : 'page-prev';
  return 'slide';
}

// ---- the host's quick flip (bridge command lastUsedStep, feature lastUsedStep) ----
//
// A host's own button doing what the ⌃⌥L chord does, with the HOST keeping the time:
// one tap flips to the previous window at once ({ back: 1 }); a second tap within the
// host's multi-tap window opens this panel as the overlay picker with the third most
// recent window highlighted ({ back: 2 }: index 2 of the picker's order, whose index 0
// is the window the flip landed on and index 1 the one it came from); each further
// tap moves the highlight one further back ({ back: 'next' }), wrapping; when the taps
// stop the host commits ({ commit: true }: the highlighted window is selected) or
// cancels ({ cancel: true }: the picker closes and the view stays where the flip
// landed). SplitManager.hostLastUsedStep does it; this is only the arithmetic.

// The page commits a step by itself when the host has said nothing for this long (a
// host that went away mid-sequence must not leave the picker up or the flip
// unrecorded). Well above any multi-tap window a host would offer.
export const HOST_STEP_IDLE_MS = 5000;

// A window a host's flip passed through, when the sequence ends on another window, stays
// out of the visits this long: its switch can land seconds late on a phone, and landing
// must not record it (that would make the next flip go back to it).
export const HOST_TRANSIT_MS = 10000;

// How long a host's walk trusts the window it last sent the view to over what the view's
// layout reports (a switch asked for and not landed yet).
export const HOST_AIM_MS = 5000;

// The generation rule for a host's steps (SplitManager.hostLastUsedStep). `seq` is the
// host's number for the sequence of taps a step belongs to (raised for each new one);
// `kind` 'flip' | 'step' | 'commit' | 'cancel'; `newest` the highest seq seen, `ended`
// the highest seq whose sequence has ended; `open` whether a host sequence is open and
// `openSeq` its seq (null for one opened without a seq).
//
//   { action: 'refuse' }  a step of an older or ended sequence, or a commit / cancel of a
//                         sequence that is not the open one: nothing changes;
//   { action: 'repeat' }  a second flip of the open sequence: ignored;
//   { action: 'go', newest, commitOpen }  act; `newest` the new highest seq (absent when
//                         unchanged), `commitOpen` an older sequence still open is to be
//                         committed first.
// A step with no whole-number seq (a host from before generations) always goes.
export function hostStepGate({ seq, kind, newest = 0, ended = 0, open = false, openSeq = null } = {}) {
  if (!Number.isInteger(seq)) return { action: 'go' };
  if (seq < newest || seq <= ended) return { action: 'refuse' };
  if (kind === 'commit' || kind === 'cancel') return open && openSeq === seq ? { action: 'go' } : { action: 'refuse' };
  if (kind === 'flip' && open && openSeq === seq) return { action: 'repeat' };
  const out = { action: 'go', commitOpen: open && openSeq !== seq };
  if (seq > newest) out.newest = seq;
  return out;
}

// The highlight's index after a step: `back` a whole number ≥ 1 goes to that index
// (wrapping when the order is shorter), 'next' one further than `pos` (wrapping; from
// no highlight yet, -1, it starts at index 2 as a first step would). -1 when there is
// nothing to highlight or `back` is not a step.
export function stepIndex(back, pos, count) {
  const n = Math.floor(Number(count) || 0);
  if (n < 1) return -1;
  if (back === 'next') {
    const p = Number.isInteger(pos) && pos >= 0 ? pos + 1 : 2;
    return p % n;
  }
  if (Number.isInteger(back) && back >= 1) return back % n;
  return -1;
}

// The picker's order for a step that follows a flip: the flip's snapshot (window stops
// only, from where it started: [origin, landed, …]) with the window it landed on put
// first, so the tiles read as they would from there — [landed, origin, …] — and the
// third most recent window is index 2 either way. Without a landing, the order as given.
export function stepOrder(windows, landedId = '') {
  const list = (Array.isArray(windows) ? windows : []).filter((e) => e && typeof e.id === 'string' && e.id);
  if (!landedId) return list;
  const i = list.findIndex((e) => e.id === landedId);
  if (i <= 0) return list;
  return [list[i], ...list.slice(0, i), ...list.slice(i + 1)];
}

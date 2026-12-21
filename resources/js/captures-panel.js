// The Captures panel's rules (worklist item 183), kept the same as the Windows sidebar's.
//
// "Clear all captures": the panel asks first
// (sidebar-copy.js clearCaptures), then every capture is deleted the way its own × deletes
// it (SplitManager.deleteCapture), so its marks and tmux buffer go and an open capture view
// closes by the same path. Unit-tested under node (test/captures-panel.test.mjs).
//
// A pick, as in the Windows sidebar (sidebar.js selectWindow / dismissAccept): a tap or click
// on a row closes the panel only full screen (a phone's portrait panel: the list is a picker,
// so you see what you picked); Enter closes it unless it is pinned or in the panel region.
// Either close is the person's, so while the app hosts the view it is the app's (the
// sidebar's dismissPanel or toggleCollapsed, which the view gate turns into `closePanel`).

import { KIND, kindOf } from './view-item.js';

export const CLEAR_CAPTURES_LABEL = 'Clear all captures';

// The confirmation's question for n captures (n >= 1).
export function clearCapturesMessage(n) {
  return `Delete ${n === 1 ? 'the capture' : `all ${n} captures`}?\nTheir marks go with them, and open capture views close.`;
}

// Delete every capture of `mgr` ({captures: [{id}], deleteCapture(key)}). Each delete
// replaces mgr.captures, so walk a copy taken first. Returns how many were deleted.
export function clearAllCaptures(mgr) {
  const all = [...(mgr?.captures || [])];
  for (const r of all) mgr.deleteCapture(`cap:${r.id}`);
  return all.length;
}

// Does picking a row close the panel? `keys`: Enter, else a tap or click.
export function pickCloses({ keys = false, full = false, pinned = false, region = false } = {}) {
  return keys ? !pinned && !region : !!full;
}

// Close the panel as the person's close (`sb`: the sidebar). The sidebar's dismissPanel when it
// has one (gated: the app's `closePanel` intent while hosted); else its toggle, which the view
// gate turns into the same intent; a peek just ends. Never a write of `collapsed` here.
export function dismissPanel(sb) {
  if (!sb || sb.collapsed) return false;
  if (typeof sb.dismissPanel === 'function') { sb.dismissPanel(); return true; }
  if (sb._peeking) { sb._endPeek?.(); return true; }
  sb.toggleCollapsed?.();
  return true;
}

// One current item in the sidebar, the focused view's: a window row is the current one only
// while no capture is the focused view (then the capture's row is; item 183, desktop: the
// window of the pane under the capture lit instead, which read as the wrong window selected).
export function windowRowCurrent({ winId = '', activeWindow = '', focusedCapture = '', focusedCover = '' } = {}) {
  return !focusedCapture && !focusedCover && !!winId && winId === activeWindow;
}

// The service the sidebar treats as the focused view (its `focusedCover`: then no window row is
// current), as an instance id, or '': the service the app shows in its own region while it hosts
// the page (`shown`, ServiceFrames.hostShownItem: no cover is drawn here, yet it is what the view
// shows), else a service cover over the focused view (`focused`, item 290). So with a service shown
// a tap on a window row is a real pick, and it closes the service (user, 2026-12-20).
export function sidebarCover(shown, focused) {
  const it = shown || focused;
  return it && kindOf(it) === KIND.INSTANCE ? it.id : '';
}

// ---- a capture's own name (item 187) ---------------------------------------------------
//
// Double tap (double-click) a capture row to name it, as a window row is renamed. The name is
// kept with the capture: in the shared common state (state-store.js commonStore, which rides
// the tmux server like the captures' buffers), under CAPTURE_NAMES, keyed by the capture's
// tmux buffer name — so it survives a reload and shows in every browser and view that lists
// the capture. It replaces the default label wherever a capture is labelled (the Captures
// row, its Exposé and Last used tiles, the capture view's info bar); an empty name restores
// the default. A capture with no buffer (a read-only connection's) keeps its name in the page.

export const CAPTURE_NAMES = 'captureNames';
export const CAPTURE_NAME_MAX = 80;

// What a typed name becomes: control characters and runs of white space one space, trimmed,
// at most CAPTURE_NAME_MAX characters. '' = no name (the default label).
export function cleanCaptureName(s) {
  // eslint-disable-next-line no-control-regex
  const t = String(s ?? '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return [...t].slice(0, CAPTURE_NAME_MAX).join('').trim();
}

// The name stored for buffer `bufferName` in the common state's section, or ''.
export function captureNameOf(section, bufferName) {
  if (!bufferName || !section || typeof section !== 'object') return '';
  const v = section[bufferName];
  return typeof v === 'string' ? cleanCaptureName(v) : '';
}

// The patch that names (or, with '', un-names) buffer `bufferName`: null clears the key.
export function captureNamePatch(bufferName, name) {
  const n = cleanCaptureName(name);
  return { [bufferName]: n || null };
}

// The section without the entries no capture holds any more (`keep`: the buffer names tmux
// lists, and those this page holds): the whole new section, or null when nothing would go.
export function compactCaptureNames(section, keep) {
  if (!section || typeof section !== 'object') return null;
  const has = keep instanceof Set ? keep : new Set(keep || []);
  const out = {};
  let dropped = false;
  for (const [k, v] of Object.entries(section)) {
    if (typeof v === 'string' && v && has.has(k)) out[k] = v;
    else dropped = true;
  }
  return dropped ? out : null;
}

// ---- the Captures panel's type-to-filter (item 187) -------------------------------------
//
// The Windows list's type-ahead (sidebar.js _typeahead, search.js): printable keys build a
// phrase of words, a row matches when every word is in its text, a key that would match
// nothing is dropped, ⌫ rubs out, Esc clears, the chip shows it. A capture's text is its
// name, the title of the window it came from ("session — window N: name") and that window's
// name now (`windowName`).

export function captureHaystack(c = {}) {
  return [c.name, c.title, c.windowName].filter((x) => typeof x === 'string' && x).join(' ');
}

// The groups (mark-groups.js markGroups) narrowed by `words` (search.js matchesWords): the
// captures that match, with their marks; a window's own marks while its title matches; groups
// left empty go. No words: the groups as they are.
export function filterCaptureGroups(groups, words, matches) {
  const terms = (words || []).filter((w) => w !== '');
  if (!terms.length) return groups || [];
  const out = [];
  for (const g of groups || []) {
    const caps = (g.caps || []).filter((c) => matches(captureHaystack(c), terms));
    const list = matches(String(g.title || ''), terms) ? (g.list || []) : [];
    if (caps.length || list.length) out.push({ ...g, caps, list });
  }
  return out;
}

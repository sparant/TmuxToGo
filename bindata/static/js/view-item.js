// What a view shows — one enumerable type for every kind of thing a pane can hold.
//
// A pane (a split view, or the only view) shows one of:
//
//   window   a live tmux window (a TerminalUnit's own window)
//   capture  a read-only copy of a pane's scrollback (a ReaderView — scrollback-reader.js)
//   mark     a marked line, shown in a reader of its pane (scrollback-marks.js)
//   clip     a copy buffer (copy-buffer-store.js) — PREVIEW ONLY, never remembered
//   service  a web service on the remote machine, forwarded by the launcher (item 106,
//            services.js): an iframe over a pane on the desktop, else a browser tab
//
// Every surface that remembers "something you looked at" — the recents strip, the
// ⌃⌥L last-viewed walk and its switcher, the Exposé, the hover preview — holds a list
// of these items, not of window ids. That is what lets a reader or a mark take a
// recents tab, be a stop on the last-viewed walk and a tile in the Exposé the same
// way a window does; and a new kind is one row in VIEW_KINDS plus its handlers in the
// SplitManager (pickItem / previewItem / _itemLive).
//
// THE SHAPE. An item is a plain object, because it is persisted (the recents strip
// rides @ttg_state) and must read back from an older blob:
//
//   { kind, id, session, index, name, ...kind fields }
//
//   id       unique across kinds: a window's tmux id ('@3'), 'cap:<reader id>',
//            'mark:<mark id>', 'clip:<buffer id>'. Only a window id has no prefix, so
//            a recents entry written before kinds existed ({id, session, index,
//            name}) reads back as the window it always was, and the recency map
//            (captureCache.accessed) stays keyed by window id for windows.
//   session  a window's logical session ('' for the rest): a window linked into two
//            sessions is two items, one per session, as it always had two tabs.
//   index    the label's short part: a window's index; for the others their glyph.
//   name     the label's long part: a window's name, a capture's title, a mark's line.
//   windowId the window a capture or mark was taken from (absent for a window).
//
// STORED IDS ARE ITEM REFS (item 106, item-ref.js): a window is stored as 'tmux:@3'
// and its capture's or mark's windowId likewise; inside the page it stays '@3'.
// storedItem writes the ref, sanitizeItem reads either form back to the bare id.
//
// Kept import-light (only item-ref.js, itself import-free) so `node --test` loads it.

import { toRef, fromRef } from './item-ref.js';

export const KIND = Object.freeze({
  WINDOW: 'window',
  CAPTURE: 'capture',
  MARK: 'mark',
  CLIP: 'clip',
  SERVICE: 'service',     // legacy 'service:<name>' entries, read only to migrate (item 292)
  INSTANCE: 'svcinst',    // an open view of a registered service (item 292)
});

// Where each kind may be remembered or shown.
//
//   prefix    the id prefix that names the kind ('' = a tmux window id)
//   glyph     what stands for the kind where a window would show its index
//   noun      how the UI names one
//   persist   kept in the shared blob (survives a reload, shows in every browser).
//             A capture lives in one page (it is a buffer in this browser's memory),
//             so remembering it anywhere else would name nothing.
//   recents   takes a recents tab when you visit it
//   mru       is a stop on the ⌃⌥L last-viewed walk
//   expose    has a tile in the Exposé
//   copyMode  tmux copy mode applies (a reader is read-only already: it has none)
//   previews  pointing at it (a hover, a recents tab's hold) can show it without picking it; a service
//             frame cannot, so a hold on its tab arms the tab with no preview to stand on (item 299)
export const VIEW_KINDS = Object.freeze({
  [KIND.WINDOW]: Object.freeze({
    prefix: '', glyph: '', noun: 'window',
    persist: true, recents: true, mru: true, expose: true, copyMode: true, previews: true,
  }),
  [KIND.CAPTURE]: Object.freeze({
    prefix: 'cap:', glyph: '≣', noun: 'capture',
    persist: false, recents: true, mru: true, expose: true, copyMode: false, previews: true,
  }),
  [KIND.MARK]: Object.freeze({
    prefix: 'mark:', glyph: '⚑', noun: 'mark',
    persist: true, recents: true, mru: true, expose: true, copyMode: false, previews: true,
  }),
  [KIND.CLIP]: Object.freeze({
    prefix: 'clip:', glyph: '⎘', noun: 'copy buffer',
    persist: false, recents: false, mru: false, expose: false, copyMode: false, previews: true,
  }),
  // A service (item 106): its id is its item ref, 'service:<name>'; shared by every
  // browser (the list is the server's @ttg_services), so it persists.
  [KIND.SERVICE]: Object.freeze({
    prefix: 'service:', glyph: '◍', noun: 'service',
    persist: true, recents: true, mru: false, expose: false, copyMode: false, previews: false,
  }),
  // A service instance (item 292): id 'svcinst:<id>', minted once (service-instances.js). Shared by
  // every browser (the instances live in the common state), so it persists.
  [KIND.INSTANCE]: Object.freeze({
    prefix: 'svcinst:', glyph: '◍', noun: 'service',
    persist: true, recents: true, mru: true, expose: true, copyMode: false, previews: false,
  }),
});

// A kind's traits; an unknown kind gets none of them (remembered nowhere).
const NONE = Object.freeze({ prefix: '?', glyph: '?', noun: 'item', persist: false, recents: false, mru: false, expose: false, copyMode: false, previews: false });
export function kindTraits(kind) {
  return VIEW_KINDS[kind] || NONE;
}

// Does a hold on a recents tab still stand? It stands while its preview is up; a kind with no
// preview (a service) has nothing that could end it, so it stands while the tab is drawn
// (item 299: the hold used to end at once for every service tab, for want of a preview).
export function holdStands(item, previewing) {
  return !kindTraits(kindOf(item)).previews || !!previewing;
}

// An item's kind. A missing kind is a window: that is every entry an older blob holds.
export function kindOf(item) {
  if (!item || typeof item !== 'object') return '';
  if (typeof item.kind === 'string' && item.kind) return item.kind;
  return KIND.WINDOW;
}

// The kind an id names, by its prefix. A 'tmux:' ref is a window; any other
// colon-prefixed id of a kind this page does not know (an item ref such as
// 'service:grafana') is '' — it is not a window.
export function kindOfId(id) {
  if (typeof id !== 'string' || !id) return '';
  for (const [kind, t] of Object.entries(VIEW_KINDS)) if (t.prefix && id.startsWith(t.prefix)) return kind;
  if (id.startsWith('tmux:')) return KIND.WINDOW;
  if (/^[a-z][a-z0-9_-]*:/.test(id)) return '';
  return KIND.WINDOW;
}

// Is `id` a tmux window id (no kind prefix)? The recency map holds both, and only
// window ids can be checked against the server's window directory.
export function isWindowId(id) {
  return kindOfId(id) === KIND.WINDOW;
}

// May `item` be remembered on `surface` ('recents' | 'mru' | 'expose' | 'persist')?
export function remembers(item, surface) {
  return !!kindTraits(kindOf(item))[surface];
}

// ---- constructors ---------------------------------------------------------------

export function windowItem(id, session = '', { index, name } = {}) {
  return { kind: KIND.WINDOW, id: String(id || ''), session: String(session || ''), index, name: name || 'bash' };
}

// A capture: reader `readerId` of this page, read from window `windowId`. `name`: the name
// the person gave it (item 187), which labels it in place of its window's title.
export function captureItem(readerId, { windowId = '', title = '', name = '' } = {}) {
  return {
    kind: KIND.CAPTURE, id: `${VIEW_KINDS.capture.prefix}${readerId}`, session: '',
    index: VIEW_KINDS.capture.glyph, name: String(name || title || windowId || 'capture'), windowId: String(windowId || ''),
  };
}

export function markItem(markId, { windowId = '', title = '', text = '' } = {}) {
  const line = String(text || '').trim();
  return {
    kind: KIND.MARK, id: `${VIEW_KINDS.mark.prefix}${markId}`, session: '',
    index: VIEW_KINDS.mark.glyph, name: line || '(a blank line)', windowId: String(windowId || ''),
    title: String(title || ''),
  };
}

export function clipItem(bufferId, { text = '' } = {}) {
  return {
    kind: KIND.CLIP, id: `${VIEW_KINDS.clip.prefix}${bufferId}`, session: '',
    index: VIEW_KINDS.clip.glyph, name: String(text || '').split('\n')[0] || 'copy buffer',
  };
}

// A legacy service entry ('service:<name>'): only what a stored blob may still hold.
export function legacyServiceNameOf(item) {
  return kindOf(item) === KIND.SERVICE ? item.id.slice(VIEW_KINDS.service.prefix.length) : '';
}

// A service instance: `bare` its id, `name` its own label, `service` the registered service.
export function instanceItem(bare, { name = '', service = '' } = {}) {
  return {
    kind: KIND.INSTANCE, id: `${VIEW_KINDS.svcinst.prefix}${bare}`, session: '',
    index: VIEW_KINDS.svcinst.glyph, name: String(name || service || 'service'),
    title: service && service !== name ? String(service) : '',
  };
}
export function instanceIdOf(item) {
  const id = item && typeof item.id === 'string' ? item.id : '';
  return id.startsWith(VIEW_KINDS.svcinst.prefix) ? id.slice(VIEW_KINDS.svcinst.prefix.length) : '';
}

// The kind's own id inside an item id: the reader's 'cap:N' key is what the copy
// panel already calls a capture, so a capture keeps its prefix; a mark's is the
// MarkStore id; a clip's the buffer id.
export function captureKey(item) {
  return kindOf(item) === KIND.CAPTURE ? item.id : '';
}
export function markIdOf(item) {
  return kindOf(item) === KIND.MARK ? item.id.slice(VIEW_KINDS.mark.prefix.length) : '';
}
export function clipIdOf(item) {
  return kindOf(item) === KIND.CLIP ? item.id.slice(VIEW_KINDS.clip.prefix.length) : '';
}

// ---- identity -----------------------------------------------------------------

// One item per (session, id): the identity every list of items de-duplicates on.
export function placeKey(item) {
  return (item && typeof item.session === 'string' ? item.session : '') + '\x00' + (item?.id || '');
}

export function sameItem(a, b) {
  return !!a && !!b && a.id === b.id && (a.session || '') === (b.session || '');
}

// THE ONE "current" RULE (item 290). A tab (any kind) is the active one when it IS the
// focused view's item (SplitManager.focusedItem: a reader's capture, a mark, a service
// cover or the window). `feedHolds`: the focused pane's feed has a window outlined, so
// the window under it is pending, not current. A window shown through a reader or a
// service cover is never active: the item the view shows is the cover's.
export function tabActive(focusedItem, entry, { feedHolds = false } = {}) {
  if (feedHolds && kindOf(entry) === KIND.WINDOW) return false;
  return sameItem(focusedItem, entry);
}

// The key an item's recency is kept under (captureCache.accessed): the id alone, so
// a linked window's placements share one recency, as they always did.
export function recencyKey(item) {
  return item?.id || '';
}

// One line naming an item, for hints and labels.
export function itemTitle(item) {
  const kind = kindOf(item);
  if (kind === KIND.WINDOW) {
    const s = item.session ? `${item.session} ` : '';
    return `${s}${item.index ?? '?'}: ${item.name || 'bash'}`;
  }
  const t = kindTraits(kind);
  const from = item.title || '';
  return `${t.glyph} ${item.name || t.noun}${from && from !== item.name ? ` — ${from}` : ''}`;
}

// ---- persistence ----------------------------------------------------------------

// Repair one stored item, or null. Total: the strip's blob is user-writable tmux
// state (see recents-strip.js). Unknown kinds are dropped rather than kept as
// windows they are not.
export function sanitizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  const kind = kindOf(raw);
  // A window is stored as its ref ('tmux:@3'); read it back as the bare id.
  if (kind === KIND.WINDOW) {
    const id = fromRef(raw.id);
    if (!id || id.includes(':')) return null;
    raw = { ...raw, id };
  }
  if (!VIEW_KINDS[kind]) return null;
  // The id must carry its kind's prefix, so ids never collide across kinds.
  if (kindOfId(raw.id) !== kind) return null;
  const out = {
    id: raw.id,
    index: typeof raw.index === 'number' || (kind !== KIND.WINDOW && typeof raw.index === 'string') ? raw.index : undefined,
    name: typeof raw.name === 'string' && raw.name ? raw.name : (kind === KIND.WINDOW ? 'bash' : kindTraits(kind).noun),
    session: kind === KIND.WINDOW && typeof raw.session === 'string' ? raw.session : '',
  };
  if (kind !== KIND.WINDOW) {
    out.kind = kind;
    if (out.index === undefined) out.index = kindTraits(kind).glyph;
    out.windowId = typeof raw.windowId === 'string' ? (fromRef(raw.windowId) ?? raw.windowId) : '';
    if (typeof raw.title === 'string' && raw.title) out.title = raw.title;
  }
  return out;
}

// The stored form: only what sanitizeItem reads back, and no `kind` on a window. A
// window's id (and a capture's or mark's windowId) is written as its item ref.
export function storedItem(item) {
  const kind = kindOf(item);
  const id = kind === KIND.WINDOW ? (toRef(item.id) ?? item.id) : item.id;
  const out = { id, index: item.index, name: item.name, session: item.session || '' };
  if (kind !== KIND.WINDOW) {
    out.kind = kind;
    out.windowId = item.windowId ? (toRef(item.windowId) ?? item.windowId) : '';
    if (item.title) out.title = item.title;
  }
  return out;
}

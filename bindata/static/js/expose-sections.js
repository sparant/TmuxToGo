// Exposé sorted by session/name, in sections (components/expose-overlay.js): one titled
// section per tmux session, headed like the Work Queue's groups, and every other view
// item (a scrollback reader's capture, a mark) placed right after the window it was
// taken from. Pure, so the grouping and the ordering are tested without a page.
//
//   windows   the window tiles in the session sort's order (CaptureCache.all('session')):
//             each { sessionName, windowId, ... }. A window linked into two sessions is
//             two tiles, one per session.
//   items     the other tiles in their own order (SplitManager.exposeItems: captures in
//             capture order, then marks): each { item: { windowId: source window }, ... }.
//   known     optional: the windows the cache holds even when a filter hides some of them,
//             so an item whose source window is filtered away still lands in that
//             window's session (at the section's end). Defaults to `windows`.
//
// An item goes right after its source window's first tile (in capture order, after any
// items placed there before it). Source window hidden by a filter but still known: at
// the end of that session's section. Source window gone (the cache no longer holds it;
// a capture records its window, not its session): a last section, "Captures".

export const CAPTURES_SECTION = Object.freeze({ id: '\u0000captures', label: 'Captures' });

/**
 * The sections, in order: [{ id, label, entries }]. A session's id and label are its
 * name; the gone-window section is CAPTURES_SECTION. Sections without tiles are left out.
 */
export function sessionSections(windows, items = [], known = null) {
  const sections = [];
  const bySession = new Map();
  const section = (id, label) => {
    let s = bySession.get(id);
    if (!s) {
      s = { id, label, entries: [], tail: [] };
      bySession.set(id, s);
      sections.push(s);
    }
    return s;
  };
  const after = new Map();   // windowId -> items placed after its first visible tile
  const firstTile = new Set();
  // Sessions in sort order: the known windows' order first, so a section that only a
  // hidden window's item keeps open still sits where its session sorts.
  for (const w of [...(known || []), ...(windows || [])]) section(w.sessionName, w.sessionName);
  for (const w of windows || []) {
    if (!firstTile.has(w.windowId)) {
      firstTile.add(w.windowId);
      after.set(w.windowId, []);
    }
  }
  const sessionOf = new Map();
  for (const w of known || windows || []) if (!sessionOf.has(w.windowId)) sessionOf.set(w.windowId, w.sessionName);

  let gone = null;
  for (const it of items || []) {
    const src = it?.item?.windowId || '';
    if (src && after.has(src)) after.get(src).push(it);
    else if (src && sessionOf.has(src)) bySession.get(sessionOf.get(src)).tail.push(it);
    else (gone ||= { ...CAPTURES_SECTION, entries: [], tail: [] }).tail.push(it);
  }
  const placed = new Set();
  for (const w of windows || []) {
    const s = bySession.get(w.sessionName);
    s.entries.push(w);
    if (!placed.has(w.windowId)) {
      placed.add(w.windowId);
      s.entries.push(...after.get(w.windowId));
    }
  }
  if (gone) sections.push(gone);
  return sections
    .map((s) => ({ id: s.id, label: s.label, entries: [...s.entries, ...s.tail] }))
    .filter((s) => s.entries.length);
}

/** The tiles in section order, flattened (what the grid draws, and the cursor walks). */
export function sectionEntries(windows, items = [], known = null) {
  return sessionSections(windows, items, known).flatMap((s) => s.entries);
}

/** An entry that is not a window (a capture or mark tile: it carries its view item). */
export function isItemEntry(e) {
  return !!(e && e.item);
}

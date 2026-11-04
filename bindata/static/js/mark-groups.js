// Where the windows sidebar lists the scrollback readers' CAPTURES and the MARKS.
//
// Both belong to a tmux window, so they are listed by window: a GROUP per window
// that has any, holding its captures (oldest first, each with the marks set in it
// beneath it) and then the window's own marks (in the order they were set). The
// group whose window was marked or read most recently comes first.
//
// The sidebar shows every group, whatever session or window it is looking at. In
// the default view the groups follow the window list. In the tree each group goes
// beneath its window's row instead (placeGroups) — and a group whose window has no
// row on screen (folded away, filtered out, or closed) still has to be somewhere,
// so it follows the tree as the default view's do.
//
// Import-free on purpose, so the test runner can load it directly.

// captures: [{id, windowId, title, at, key, …}] — `key` is what a mark's `cap`
// names. marks: [{id, windowId, title, at, cap, …}]. Returns
// [{windowId, title, at, caps: [{…capture, marks: […]}], list: [mark…]}].
export function markGroups(captures = [], marks = [], now = Date.now()) {
  const groups = new Map();
  const group = (x) => {
    if (!groups.has(x.windowId)) {
      groups.set(x.windowId, { windowId: x.windowId, title: x.title || x.windowId, caps: [], list: [], at: 0 });
    }
    const g = groups.get(x.windowId);
    g.at = Math.max(g.at, x.at || now);
    return g;
  };
  // A capture's own marks are listed under it (scrollback-marks.js).
  const caps = (captures || []).map((c) => ({ ...c, marks: [] }));
  const byKey = new Map(caps.filter((c) => c.key).map((c) => [c.key, c]));
  for (const c of caps) group(c).caps.push(c);
  for (const m of [...(marks || [])].sort((a, b) => a.at - b.at)) {
    const own = m.cap && byKey.get(m.cap);
    if (own) own.marks.push(m);
    else group(m).list.push(m);
  }
  return [...groups.values()].sort((a, b) => b.at - a.at);
}

// The ids of a group's rows, top to bottom: each capture, then its marks, then the
// window's own marks.
export function groupRowIds(g) {
  return [
    ...g.caps.flatMap((c) => [c.id, ...c.marks.map((m) => m.id)]),
    ...g.list.map((m) => m.id),
  ];
}

// The tree's half: each group beneath the FIRST row of its window that is on screen
// (`rows`, top to bottom, each {id, session}; a window linked into two sessions has
// a row under both, and its captures are listed once). Returns
// { placed: Map<"session\0windowId", group>, rest: [group…] } — `rest` keeps the
// groups' own order.
export function placeGroups(groups = [], rows = []) {
  const first = new Map();
  for (const r of rows || []) if (r && r.id && !first.has(r.id)) first.set(r.id, r.session || '');
  const placed = new Map();
  const rest = [];
  for (const g of groups || []) {
    if (first.has(g.windowId)) placed.set(rowKeyOf(g.windowId, first.get(g.windowId)), g);
    else rest.push(g);
  }
  return { placed, rest };
}

export function rowKeyOf(windowId, session = '') {
  return `${session}\u0000${windowId}`;
}

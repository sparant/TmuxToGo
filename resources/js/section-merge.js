// Three-way merges for the @ttg_state sections that are LISTS every browser edits at
// once — the recents strip ('recentTabs') and the last-used order ('recent').
//
// The store is last-writer-wins: each browser writes a whole section. For most
// sections that is right (a preference set twice keeps the later value). For these
// two it lost real work: two browsers visiting a window at the same moment each
// wrote their own list, and whichever landed second erased the other's visit.
//
// So when the store finds its write was replaced (or has local edits still pending
// as another browser's blob arrives), it calls the section's merge with:
//   base    the section as the server last held it before our edits
//   mine    the section with our edits applied
//   remote  the section the other browser wrote
// and keeps OUR CHANGES (mine vs base) on top of THEIRS (remote) rather than one or
// the other. Pure — see test/section-merge.test.mjs. StateStore.registerMerge wires
// them in.

import { toRef } from './item-ref.js';

const list = (sec, field) => (sec && Array.isArray(sec[field]) ? sec[field] : []);

// Ids are compared as item refs (item 106): a base written before refs holds '@3'
// where ours holds 'tmux:@3', and that is the same window, not a conflict.
const ref = (id) => toRef(id) ?? id;
const refPairs = (l) => l.filter((p) => Array.isArray(p)).map(([id, v]) => [ref(id), v]);

// ---- last-used order: { seq, windows: [[id, seq], …], gone: [[id, at], …] } ------
//
// A seq is a Lamport-style counter (each browser continues from the highest it has
// seen), so two accesses compare across browsers. Our accesses (a seq that moved)
// go in unless the remote already has that id at least as recent; our forgets (an id
// we dropped) come out unless the remote touched it since.
export function mergeRecency(base, mine, remote) {
  const B = new Map(refPairs(list(base, 'windows')));
  const M = new Map(refPairs(list(mine, 'windows')));
  const R = new Map(refPairs(list(remote, 'windows')));
  const accessed = new Set();
  for (const [id, s] of M) {
    if (B.get(id) === s) continue;
    accessed.add(id);
    if (!((R.get(id) ?? -Infinity) >= s)) R.set(id, s);
  }
  for (const [id, s] of B) if (!M.has(id) && R.get(id) === s) R.delete(id);

  const G = new Map(refPairs(list(remote, 'gone')));
  const BG = new Map(refPairs(list(base, 'gone')));
  const MG = new Map(refPairs(list(mine, 'gone')));
  for (const [id, at] of MG) if (!BG.has(id) && !G.has(id)) G.set(id, at);
  for (const id of BG.keys()) if (!MG.has(id)) G.delete(id);
  for (const id of accessed) G.delete(id);          // we just used it: it is alive

  let seq = Math.max(Number(remote && remote.seq) || 0, Number(mine && mine.seq) || 0);
  for (const s of R.values()) if (Number(s) > seq) seq = Number(s);
  const out = { ...(remote || {}), seq, windows: [...R] };
  if (G.size || (remote && remote.gone)) out.gone = [...G];
  return out;
}

// ---- the recents strip: { windows: [ {id, session, index, name, kind?}, … ] } ----
//
// One entry per (kind, id, session). If only one side changed the list, that side
// wins outright (so a reorder or a × is kept exactly). If both did, the remote list
// is the frame: our removals come out of it, and entries we added go in after the
// nearest entry that preceded them in ours (the front when none did).
const entryKey = (e) => `${e.kind || 'window'}|${ref(e.id)}|${e.session || ''}`;
const keysOf = (l) => l.map(entryKey).join('\n');

export function mergeRecentTabs(base, mine, remote) {
  const b = list(base, 'windows');
  const m = list(mine, 'windows');
  const r = list(remote, 'windows');
  if (keysOf(r) === keysOf(b)) return { ...(remote || {}), windows: m };
  if (keysOf(m) === keysOf(b)) return { ...(remote || {}), windows: r };
  const inBase = new Set(b.map(entryKey));
  const inMine = new Set(m.map(entryKey));
  const out = r.filter((e) => !(inBase.has(entryKey(e)) && !inMine.has(entryKey(e))));
  m.forEach((e, i) => {
    const k = entryKey(e);
    if (inBase.has(k) || out.some((x) => entryKey(x) === k)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const p = out.findIndex((x) => entryKey(x) === entryKey(m[j]));
      if (p >= 0) { at = p + 1; break; }
    }
    out.splice(at, 0, e);
  });
  return { ...(remote || {}), windows: out };
}

// ---- the whole blob: what a refused write is rebased with (item 308) ---------------
//
// mergeState(base, mine, theirs, merges) puts OUR CHANGES (mine vs base) onto THEIRS,
// the blob the server holds. Three rules:
//   1. Keys: merged one by one, nested objects too. What only one side changed is kept.
//      A removal (a key gone, or set to null) by either side wins over a change of the
//      same thing.
//   2. Lists of items with ids (LIST_IDS, and the recents lists above): item by item.
//      Either side's additions are kept, either side's removals respected; the order is
//      ours when theirs did not reorder, else theirs.
//   3. Anything else both sides changed (a value, another list, a view's arrangement)
//      is ours, whole: it is the later write.
// A section with a merge of its own (`merges`, StateStore.registerMerge) uses that.
// A whole section we dropped (a view gone for a day) stays if theirs changed it.

const same = (a, b) => a === b || stable(a) === stable(b);
const stable = (v) => (v === undefined ? '' : JSON.stringify(v, (k, x) => (isObj(x)
  ? Object.fromEntries(Object.keys(x).sort().map((n) => [n, x[n]])) : x)));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const absent = (v) => v === undefined || v === null;
const own = (o, k) => (isObj(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

const byValue = (x) => (typeof x === 'string' ? x : null);

// Where a list's items have an identity: 'section.field' (or a top-level key) -> id(item).
export const LIST_IDS = Object.freeze({
  sessionOrder: byValue,
  'sidebar.treeCollapsed': byValue,
  'pip.wins': (w) => (w && typeof w.windowId === 'string' ? String(ref(w.windowId)) : null),
});

// A view's arrangement is one value: a tree from one side naming another side's regions
// would not be a layout.
export const ARRANGEMENT = Object.freeze(['regions', 'tree', 'primaryWindowId', 'primarySession']);

export function mergeArrangement(base, mine, theirs) {
  const b = base || {}; const m = mine || {}; const t = theirs || {};
  const group = (s) => stable(ARRANGEMENT.map((k) => s[k] ?? null));
  const from = group(m) === group(b) ? t : m;
  const rest = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !ARRANGEMENT.includes(k)));
  const out = mergeValue(rest(b), rest(m), rest(t), '') || {};
  for (const k of ARRANGEMENT) if (from[k] !== undefined) out[k] = from[k];
  return out;
}

function mergeList(base, mine, theirs, idOf) {
  const keyed = (l) => new Map(l.map((x) => [idOf(x), x]));
  const B = keyed(base); const M = keyed(mine); const T = keyed(theirs);
  if (B.has(null) || M.has(null) || T.has(null)) return mine;   // not items: rule 3
  const gone = (id) => B.has(id) && (!M.has(id) || !T.has(id));
  const orderOf = (l, others) => l.map(idOf).filter((id) => B.has(id) && others.has(id)).join('\n');
  const theyReordered = orderOf(theirs, B) !== orderOf(base, T);
  const [frame, other] = theyReordered ? [theirs, mine] : [mine, theirs];
  const inFrame = theyReordered ? T : M;
  const out = frame.map(idOf).filter((id) => !gone(id));
  other.forEach((x, i) => {
    const id = idOf(x);
    if (inFrame.has(id) || gone(id) || out.includes(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const p = out.indexOf(idOf(other[j]));
      if (p >= 0) { at = p + 1; break; }
    }
    out.splice(at, 0, id);
  });
  return [...new Set(out)].map((id) => (M.has(id) && T.has(id) ? mergeValue(B.get(id), M.get(id), T.get(id), '') : (M.get(id) ?? T.get(id))));
}

export function mergeValue(base, mine, theirs, path = '') {
  if (same(mine, base)) return theirs;
  if (same(theirs, base) || same(mine, theirs)) return mine;
  if (!absent(base)) {
    if (absent(mine)) return mine;
    if (absent(theirs)) return theirs;
  }
  if (isObj(mine) && isObj(theirs)) {
    const out = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const v = mergeValue(own(base, k), own(mine, k), own(theirs, k), path ? `${path}.${k}` : k);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  const idOf = Object.prototype.hasOwnProperty.call(LIST_IDS, path) ? LIST_IDS[path] : null;
  if (idOf && Array.isArray(mine) && Array.isArray(theirs)) return mergeList(Array.isArray(base) ? base : [], mine, theirs, idOf);
  return mine;
}

export function mergeState(base, mine, theirs, merges = new Map()) {
  const out = {};
  for (const k of new Set([...Object.keys(theirs || {}), ...Object.keys(mine || {})])) {
    const b = own(base, k); const m = own(mine, k); const t = own(theirs, k);
    let v;
    if (same(m, b)) v = t;
    else if (same(t, b) || same(m, t)) v = m;
    else if (m === undefined) v = t;
    else {
      const fn = merges.get(k) || (k === 'split' || k.startsWith('split@') ? mergeArrangement : null);
      v = fn && isObj(m) ? fn(isObj(b) ? b : {}, m, isObj(t) ? t : {}) : mergeValue(b, m, t, k);
    }
    if (v !== undefined) out[k] = v;
  }
  return out;
}

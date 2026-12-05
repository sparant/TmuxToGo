// Three-way merges for the @wt_state sections that are LISTS every browser edits at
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

// ---- sections keyed by id: { <key>: value, … } ---------------------------------
//
// Common-state sections where each browser writes only its own keys: a service's open
// instances, captures' names and applications. Our changed keys go on top of theirs (a
// key we removed or nulled stays so); keys we did not touch take their value. Without
// this, a capture taken in one view just as another opened a service replaced the
// section holding that service, and it closed (item 306, found by verify-shared-window).
export function mergeKeyed(base, mine, remote) {
  const b = base || {}; const m = mine || {};
  const out = { ...(remote || {}) };
  for (const k of new Set([...Object.keys(b), ...Object.keys(m)])) {
    if (JSON.stringify(b[k]) === JSON.stringify(m[k])) continue;
    if (m[k] === undefined) delete out[k]; else out[k] = m[k];
  }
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

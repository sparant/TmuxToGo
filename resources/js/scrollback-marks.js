// Scrollback MARKS: lines of a pane's history you have marked, to jump back to.
//
// tmux has one mark per pane (copy mode's set-mark), and only while copy mode
// lasts; so these are tmuxtogo's own. A mark belongs to the WINDOW (and pane) it
// was set in, not to a reader: it is kept in the shared StateStore, so it
// survives closing the reader, reloading the page, and shows in every browser —
// until its line has left the pane's buffer.
//
// A line has no stable number. tmux drops the oldest rows as the history fills,
// a program can clear it, and a re-read rebuilds the reader's copy. So a mark
// names its line by CONTENT: a hash of the line, and hashes of the
// MARK_CONTEXT lines above it, which tell one "$ " prompt from another. Lines
// are LOGICAL lines (tmux's -J, a reader's wrapped rows joined), so a resize
// that re-wraps them cannot move a mark. Finding it again is resolveMarks;
// a mark not found in a buffer that is really there is gone, and is dropped.
//
// A mark set on the LIVE pane is set on the cursor's line — usually the prompt,
// which goes on to collect what you type after it. That line is matched as a
// PREFIX: "$ " still finds "$ make test".
//
// A mark can belong to a CAPTURE (a reader's copy of the buffer): one set in a
// reader belongs to that reader's copy, and one set on a live pane takes a
// capture of the pane first and belongs to that. It is found in its capture,
// which keeps it however the pane goes on (a full-screen program redrawing
// itself would otherwise take the line away), and goes with the capture.
//
// Captures live in tmux (capture-names.js: a named paste buffer), so a mark names
// its capture by BUFFER NAME, and every browser that lists the capture finds the
// mark in it. A capture that could not be kept in tmux (a read-only connection)
// lives in one page only: its mark names it with this page's TAB_ID, and in any
// other page it is an ordinary mark of its pane again (seesMark).
//
// The marks themselves are kept in one tmux server option (pkg/tmux/marks.go),
// written as patches (MarkStore.diff) and read back with the layout.

// The lines above a marked line that it keeps (pkg/tmux ReaderMarkContext).
export const MARK_CONTEXT = 8;
import { CAP_PREFIX } from './capture-names.js';

// The most marks kept across all windows; the oldest go first.
export const MAX_MARKS = 100;
// The most of a line kept for showing in the list (and for a prefix match).
const TEXT_MAX = 300;

// FNV-1a, 32 bits, as 8 hex digits: short, and plenty to tell lines apart once
// the context lines are compared too.
export function lineHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const trimEnd = (s) => String(s ?? '').replace(/\s+$/, '');

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// A mark on the last of `lines` (oldest first; the ones before it are its
// context). prefix: the line may grow after it (a live pane's cursor line). An
// empty cursor line names nothing, so the mark goes on the last line above it
// with anything on it, matched whole.
export function newMark({ windowId, paneId = '', title = '', lines, prefix = false, cap = '', now = Date.now() }) {
  const ls = (lines || []).map(trimEnd);
  if (prefix) {
    while (ls.length > 1 && !ls[ls.length - 1]) { ls.pop(); prefix = false; }
  }
  const text = ls.length ? ls[ls.length - 1] : '';
  return {
    id: newId(),
    windowId: String(windowId || ''),
    paneId: String(paneId || ''),
    title: String(title || ''),
    text: text.slice(0, TEXT_MAX),
    h: lineHash(text),
    ctx: ls.slice(Math.max(0, ls.length - 1 - MARK_CONTEXT), -1).map(lineHash),
    prefix: !!prefix,
    cap: String(cap || ''),
    at: now,
  };
}

// This page, for naming its captures (see the top).
export const TAB_ID = Math.random().toString(36).slice(2, 10);

// The capture key of reader `id` in this page — what a mark of a page-only
// capture carries (a capture kept in tmux is keyed by its buffer name instead).
export function capKey(id, tab = TAB_ID) {
  return `${tab}:${id}`;
}

// Is `m` a mark of a capture: one kept in tmux, or one of this page's own? Only
// then does it go with its capture rather than with what a read of its pane finds.
export function inPageCapture(m, tab = TAB_ID) {
  return !!m.cap && (m.cap.startsWith(CAP_PREFIX) || m.cap.startsWith(`${tab}:`));
}

// Does the reader whose capture key is `key` look for mark `m`? Its own marks,
// and marks of no capture — or of a capture in another page, which are ordinary
// marks here. Not the marks of this page's other captures.
export function seesMark(m, key, tab = TAB_ID) {
  return m.cap === key || !inPageCapture(m, tab);
}

// Same line, same place: setting a mark twice is one mark.
export function sameMark(a, b) {
  return a.windowId === b.windowId && a.paneId === b.paneId && a.h === b.h
    && a.prefix === b.prefix && (a.cap || '') === (b.cap || '') && a.ctx.join() === b.ctx.join();
}

// Where each mark's line is in `lines` (a buffer's logical lines, oldest first):
// Map id -> index, for the marks found. A line matches when its text does and so
// does every context line above it that the buffer still holds (the top of the
// history may have taken the oldest of them). When several do — the same lines
// printed twice — the newest wins.
export function resolveMarks(marks, lines) {
  const out = new Map();
  if (!marks.length || !lines.length) return out;
  lines = lines.map(trimEnd);
  const hashes = lines.map(lineHash);
  for (const m of marks) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const hit = m.prefix ? lines[i].startsWith(m.text) : hashes[i] === m.h;
      if (!hit) continue;
      let ok = true;
      for (let k = 0; k < m.ctx.length; k++) {
        const j = i - 1 - k;
        if (j < 0) break;
        if (hashes[j] !== m.ctx[m.ctx.length - 1 - k]) { ok = false; break; }
      }
      if (ok) { out.set(m.id, i); break; }
    }
  }
  return out;
}

// A terminal buffer's rows joined into logical lines: rowCount rows, row(i)
// giving { text, wrapped } (wrapped: the row continues the one above). Returns
// the lines and, for each, the row it starts on. A row that runs on into the
// next keeps its trailing blanks (they are part of the line); a line's end is
// trimmed as tmux's capture is.
export function logicalLines(rowCount, row) {
  const lines = [];
  const starts = [];
  for (let i = 0; i < rowCount; i++) {
    const r = row(i);
    if (r.wrapped && lines.length) lines[lines.length - 1] += r.text;
    else { lines.push(r.text); starts.push(i); }
  }
  return { lines: lines.map(trimEnd), starts };
}

// The logical lines of a buffer up to the one that holds row `at`, trimmed to the
// marked line and its MARK_CONTEXT lines above it — what newMark takes. Null when
// there is no such row.
export function markLinesAt(rowCount, row, at) {
  const { lines, starts } = logicalLines(rowCount, row);
  let i = starts.length - 1;
  while (i > 0 && starts[i] > at) i--;
  if (i < 0 || at < 0 || at >= rowCount) return null;
  return lines.slice(Math.max(0, i - MARK_CONTEXT), i + 1);
}

// Which row of the screen shows buffer line `line` of a find's buffer? The find's
// matches are rows of tmux's buffer; the screen (tmux's copy mode, scrolled to
// the match) shows a window of it. `screen` is the rows' text, `buf` the buffer's
// rows. A row equal to the buffer's row, with the rows above it equal too, wins;
// -1 when none shows it.
export function screenRowOf(screen, buf, line) {
  const want = trimEnd(buf[line]);
  if (!want) return -1;
  let best = -1, bestScore = -1;
  for (let r = 0; r < screen.length; r++) {
    if (trimEnd(screen[r]) !== want) continue;
    let score = 0;
    for (let k = 1; k <= 3 && r - k >= 0 && line - k >= 0; k++) {
      if (trimEnd(screen[r - k]) === trimEnd(buf[line - k])) score++; else break;
    }
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return best;
}

// The marks. onChange runs on every local change — the SplitManager sends the
// patch (diff) to tmux and repaints.
export class MarkStore {
  constructor({ onChange } = {}) {
    this.marks = [];
    this._onChange = onChange;
  }

  // Add a mark (or return the one already on that line).
  add(mark) {
    const have = this.marks.find((m) => sameMark(m, mark));
    if (have) return have;
    this.marks.push(mark);
    while (this.marks.length > MAX_MARKS) this.marks.shift();
    this._changed();
    return mark;
  }

  get(id) {
    return this.marks.find((m) => m.id === id) || null;
  }

  // The marks of capture `key`.
  ofCapture(key) {
    return this.marks.filter((m) => m.cap === key);
  }

  // A mark no longer of its capture: an ordinary mark of its pane.
  release(id) {
    const m = this.get(id);
    if (!m || !m.cap) return;
    m.cap = '';
    this._changed();
  }

  remove(ids) {
    const drop = new Set([].concat(ids));
    const n = this.marks.length;
    this.marks = this.marks.filter((m) => !drop.has(m.id));
    if (this.marks.length !== n) this._changed();
  }

  // Drop the marks of windows that no longer exist.
  keepWindows(live) {
    this.remove(this.marks.filter((m) => !live.has(m.windowId)).map((m) => m.id));
  }

  clear() {
    if (!this.marks.length) return;
    this.marks = [];
    this._changed();
  }

  // A pane's marks; '' as a mark's pane matches any pane of its window.
  forPane(windowId, paneId) {
    return this.marks.filter((m) => m.windowId === windowId && (!m.paneId || !paneId || m.paneId === paneId));
  }

  toJSON() {
    return this.marks.map((m) => ({ ...m }));
  }

  // What changed from `sent` (a Map of id -> JSON text, the marks tmux holds as
  // far as this page knows) to now: { put: [marks added or changed], remove: [ids] }.
  // A patch rather than the whole list, so two browsers marking at once do not
  // overwrite each other.
  diff(sent) {
    const put = [];
    const seen = new Set();
    for (const m of this.marks) {
      seen.add(m.id);
      if (sent.get(m.id) !== JSON.stringify(m)) put.push({ ...m });
    }
    const remove = [...sent.keys()].filter((id) => !seen.has(id));
    return { put, remove };
  }

  // The map diff() compares against, for the current marks.
  sentMap() {
    return new Map(this.marks.map((m) => [m.id, JSON.stringify(m)]));
  }

  // Restore from storage, dropping anything malformed.
  load(list) {
    const hex = /^[0-9a-f]{8}$/;
    this.marks = (Array.isArray(list) ? list : []).filter((m) => m && typeof m.id === 'string'
      && typeof m.windowId === 'string' && m.windowId && typeof m.text === 'string'
      && hex.test(m.h) && Array.isArray(m.ctx) && m.ctx.every((c) => hex.test(c)))
      .slice(-MAX_MARKS)
      .map((m) => ({
        id: m.id, windowId: m.windowId, paneId: String(m.paneId || ''), title: String(m.title || ''),
        text: m.text.slice(0, TEXT_MAX), h: m.h, ctx: m.ctx.slice(-MARK_CONTEXT),
        prefix: !!m.prefix, cap: typeof m.cap === 'string' ? m.cap : '', at: Number(m.at) || 0,
      }));
  }

  _changed() {
    this._onChange?.(this);
  }
}

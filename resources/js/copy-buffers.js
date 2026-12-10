// CopyBuffers — the clipboard RING behind "copy several things, then paste them one
// at a time", and the separate PINNED list beside it.
//
// THE PROBLEM. A system clipboard holds exactly one thing, so gathering three
// snippets out of a scrollback means three round trips. Every intermediate copy
// destroys the last one, silently.
//
// THE MODEL (user, 2026-11-21). A ring of N slots (default 10, set in Settings):
//
//   • EVERY copy goes into the WRITE SLOT, and the write slot then moves to the next
//     slot, wrapping round — so the OLDEST entry is overwritten first. There is no
//     "was it pasted" rule any more: the ring's position is the whole rule.
//   • The write slot can be moved by hand (setNext) to gather into a known place.
//   • Clear one empties a slot; Clear all empties the ring and NEVER touches Pinned.
//   • PINNED is a separate, open-ended list OUTSIDE the ring. Pinning MOVES an entry
//     out of the ring (its slot empties), so the ring never skips a slot and Clear
//     all never loses a pin. Pinned entries are never overwritten by copies; they
//     are removed, cleared and reordered on their own.
//
// And one rule ties it to the machine's single clipboard, as it always did:
//
//     THE FOCUSED ENTRY IS WHAT THE SYSTEM CLIPBOARD HOLDS.
//
// Focusing an entry writes it to the clipboard (the store does that half — this
// module is pure), so ⌘V keeps working in every app with no tmuxtogo involvement.
//
// SHARED. Slot k is the tmux paste buffer `ttg-clip-<kk>` and a pinned entry the
// buffer `ttg-pin-<id>`; the write slot, the size and the pin order are tmux server
// options, so every browser (and plain tmux) sees one ring. An entry BOUND to a
// buffer carries `buf: {name, created}`; an unbound one is local to this tab (not
// yet stored, too big to share, or the server is read-only/old). sync() reconciles
// the ring with the server's list and ring state.
//
// Import-free on purpose (like mru-order.js / work-alerts.js): every rule that can
// be got subtly wrong lives here, so it has to load under `node --test` without a
// DOM. The clipboard, persistence and the panel are somebody else's file — see
// copy-buffer-store.js and components/sidebar-copy.js.

export const RING_DEFAULT = 10;
export const RING_MIN = 5;
export const RING_MAX = 50;

// The tmux buffer names (pkg/tmux/ring.go has the server's half; they must agree).
export const SLOT_PREFIX = 'ttg-clip-';
export const PIN_PREFIX = 'ttg-pin-';
export const slotName = (k) => SLOT_PREFIX + String(k).padStart(2, '0');
export const pinName = (id) => PIN_PREFIX + id;
export const isSlotName = (n) => typeof n === 'string' && /^ttg-clip-\d{2}$/.test(n);
export const isPinName = (n) => typeof n === 'string' && n.startsWith(PIN_PREFIX);

export function clampSize(n) {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v)) return RING_DEFAULT;
  return Math.max(RING_MIN, Math.min(RING_MAX, v));
}

// How much of an entry's text a row shows before it is cut with an ellipsis. Wide
// enough to tell two shell commands apart, short enough that a row stays one line.
export const PREVIEW_CHARS = 72;

// Total characters of buffer text kept across a reload. Buffers are content, and
// content has no bound — a copied scrollback is megabytes — while the per-tab
// store it persists into is a few. Entries beyond the budget are DROPPED WHOLE;
// see toJSON for why nothing is ever truncated.
export const PERSIST_BUDGET = 256 * 1024;

// One-line label for a buffer: its text with every run of whitespace collapsed to
// a single space, cut to `max` with an ellipsis when there is more. The collapse
// is what makes a multi-line copy identifiable at a glance — the alternative,
// showing the raw first line, hides a 200-line block behind whatever its first
// line happens to be (often blank, or a bare `{`).
//
// Because the collapse can hide how BIG a buffer is, callers pair this with
// entryMeta() below rather than showing the preview alone.
export function previewText(text, max = PREVIEW_CHARS) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  return flat.slice(0, max).trimEnd() + '…';
}

// The size of a buffer, for the dim second line of a row: "3 lines · 412 chars".
// Returned as parts rather than a string so the component decides the wording.
// A single short line reports `lines: 1`, and the row hides the meta then — the
// preview already IS the whole buffer, and repeating its length is noise.
export function entryMeta(text, max = PREVIEW_CHARS) {
  const s = String(text ?? '');
  if (!s) return { lines: 0, chars: 0, whole: true };
  const lines = s.split('\n').length;
  // `whole` = the preview already shows everything there is, so a row can skip the
  // meta. One line that fits is the only case where that is true.
  const whole = lines === 1 && s.trim().length <= max;
  return { lines, chars: s.length, whole };
}

// Is this entry empty (a ring slot nobody has filled)?
export function isEmptyEntry(entry) {
  return !entry || !entry.text;
}

// A tmux buffer binding, or null if it is not one.
function cleanBuf(b) {
  if (!b || typeof b.name !== 'string' || !b.name || !Number.isFinite(b.created)) return null;
  return { name: b.name, created: b.created };
}

const PIN_ID = /^[a-z0-9]{1,24}$/;

export class CopyBuffers {
  // `init` is a toJSON() blob (or nothing, for a fresh ring). Anything malformed
  // reads as "a fresh ring" rather than throwing: this is restored from a browser
  // store on boot, and a bad blob must not take the whole page down with it.
  constructor(init = {}) {
    this._seq = Number.isFinite(init?.seq) && init.seq > 0 ? Math.floor(init.seq) : 0;
    this._size = clampSize(init?.size ?? RING_DEFAULT);
    this._slots = new Array(this._size).fill(null);
    const raw = Array.isArray(init?.slots) ? init.slots : [];
    for (let i = 0; i < this._size && i < raw.length; i++) {
      const e = raw[i];
      if (!e || typeof e.text !== 'string' || !e.text) continue;
      this._slots[i] = this._make(e);
    }
    const nx = Math.floor(Number(init?.next));
    this._next = Number.isFinite(nx) && nx >= 1 && nx <= this._size ? nx - 1 : 0;
    this._pins = [];
    for (const e of Array.isArray(init?.pins) ? init.pins : []) {
      if (!e || typeof e.text !== 'string' || !e.text || !PIN_ID.test(String(e.id))) continue;
      if (this._pins.some((p) => p.id === e.id)) continue;
      this._pins.push(this._make(e, e.id));
    }
    const wanted = typeof init?.focus === 'string' ? init.focus : '';
    this._focus = this.entries.some((e) => e.id === wanted) ? wanted : '';
  }

  _make(e, id) {
    const entry = { id: id || this._nextId(e.id), text: e.text };
    const buf = cleanBuf(e.buf);
    if (buf) entry.buf = buf;
    return entry;
  }

  // Ids are per-ring and stable across a reload (they key the DOM rows and the focus
  // pointer). A restored id is honored; the sequence is bumped past it.
  _nextId(restored = '') {
    const m = /^b(\d+)$/.exec(String(restored || ''));
    if (m) {
      const n = Number(m[1]);
      if (n > this._seq) this._seq = n;
      return restored;
    }
    this._seq += 1;
    return 'b' + this._seq;
  }

  // A fresh pinned id: letters and digits only (it becomes part of a buffer name).
  _pinId() {
    this._seq += 1;
    return 'p' + Date.now().toString(36) + this._seq.toString(36) + Math.floor(Math.random() * 1296).toString(36);
  }

  // ---- reading ---------------------------------------------------------------

  get size() { return this._size; }
  // The write slot, 1-based: where the next copy lands.
  get writeSlot() { return this._next + 1; }
  // Ring slots: index i is slot i+1; an empty slot is null.
  get slots() { return this._slots; }
  // The open-ended pinned list, in order.
  get pins() { return this._pins; }
  // Everything choosable, in the panel's order: Pinned first, then the filled slots.
  get entries() { return [...this._pins, ...this._slots.filter(Boolean)]; }
  get length() { return this.entries.length; }
  get focusId() { return this._focus; }
  get focused() { return this.entries.find((e) => e.id === this._focus) || null; }
  // The text a paste should deliver: whatever the focused entry holds.
  get text() { return this.focused?.text || ''; }
  // Nothing in the ring and nothing pinned.
  get pristine() { return !this._pins.length && !this._slots.some(Boolean); }
  get ringCount() { return this._slots.filter(Boolean).length; }
  // The slot (1-based) an entry sits in, or 0 (a pinned or unknown entry).
  slotOf(id) { return this._slots.findIndex((e) => e && e.id === id) + 1; }
  isPinned(id) { return this._pins.some((p) => p.id === id); }

  // ---- the ring ----------------------------------------------------------------

  // Record a copy: into the write slot, which then moves on (wrapping). Returns the
  // entry it landed in, or null when there was nothing to record.
  //
  // The DUPLICATE GUARD is not a nicety. One user-visible copy can reach here twice:
  // ⌘C copies the xterm selection, and tmux's own copy arrives moments later as an
  // OSC 52 sequence carrying the same text. Without the guard half the copies would
  // fill two slots. A re-copy of what is already focused is not new material.
  copy(raw) {
    const text = String(raw ?? '');
    if (!text) return null;
    const cur = this.focused;
    if (cur && cur.text === text) return cur;
    const i = this._next;
    const entry = { id: this._nextId(), text };
    this._slots[i] = entry;
    this._next = (i + 1) % this._size;
    this._focus = entry.id;
    return entry;
  }

  // Move the write slot (1-based). False when out of range.
  setNext(slot) {
    const k = Math.floor(Number(slot));
    if (!Number.isFinite(k) || k < 1 || k > this._size) return false;
    this._next = k - 1;
    return true;
  }

  // Empty one slot (Clear one). Returns the entry removed, or null.
  clearSlot(slot) {
    const k = Math.floor(Number(slot));
    if (!Number.isFinite(k) || k < 1 || k > this._size) return null;
    const e = this._slots[k - 1];
    if (!e) return null;
    this._slots[k - 1] = null;
    if (e.id === this._focus) this._focus = '';
    return e;
  }

  // Clear all: the ring empties, Pinned is never touched. Returns the entries removed.
  clearRing() {
    const gone = this._slots.filter(Boolean);
    this._slots = new Array(this._size).fill(null);
    if (gone.some((e) => e.id === this._focus)) this._focus = '';
    return gone;
  }
  clear() { return this.clearRing(); }

  // Change the ring's size (clamped). Shrinking drops the highest-numbered slots;
  // the write slot wraps to 1 when it fell off the end. Returns the entries dropped.
  resize(n) {
    const size = clampSize(n);
    if (size === this._size) return [];
    const dropped = this._slots.slice(size).filter(Boolean);
    const slots = this._slots.slice(0, size);
    while (slots.length < size) slots.push(null);
    this._slots = slots;
    this._size = size;
    if (this._next >= size) this._next = 0;
    if (dropped.some((e) => e.id === this._focus)) this._focus = '';
    return dropped;
  }

  // ---- pinned ------------------------------------------------------------------

  // Pin a ring entry: it MOVES to the end of Pinned and its slot empties. Returns the
  // pinned entry (a new id: it becomes a `ttg-pin-<id>` buffer), or null for an empty
  // slot. `id` may be given (tests, or to match a server answer).
  pin(slot, id) {
    const k = Math.floor(Number(slot));
    if (!Number.isFinite(k) || k < 1 || k > this._size) return null;
    const e = this._slots[k - 1];
    if (!e) return null;
    const pid = id && PIN_ID.test(id) && !this.isPinned(id) ? id : this._pinId();
    const pinned = { id: pid, text: e.text };
    this._slots[k - 1] = null;
    this._pins.push(pinned);
    if (e.id === this._focus) this._focus = pid;
    return pinned;
  }

  // Take an entry out of Pinned and put it back in the ring's write slot (the way a
  // copy would). Returns {entry, slot} or null.
  unpin(id) {
    const i = this._pins.findIndex((p) => p.id === id);
    if (i === -1) return null;
    const [p] = this._pins.splice(i, 1);
    const slot = this._next + 1;
    const entry = { id: this._nextId(), text: p.text };
    this._slots[this._next] = entry;
    this._next = (this._next + 1) % this._size;
    if (p.id === this._focus) this._focus = entry.id;
    return { entry, slot, from: p };
  }

  // Remove one pinned entry for good. Returns it, or null.
  removePin(id) {
    const i = this._pins.findIndex((p) => p.id === id);
    if (i === -1) return null;
    const [p] = this._pins.splice(i, 1);
    if (p.id === this._focus) this._focus = '';
    return p;
  }

  // Clear Pinned (the ring is never touched). Returns the entries removed.
  clearPinned() {
    const gone = this._pins;
    this._pins = [];
    if (gone.some((p) => p.id === this._focus)) this._focus = '';
    return gone;
  }

  // Reorder Pinned: move `id` to index `to`. Returns whether the order changed.
  movePin(id, to) {
    const from = this._pins.findIndex((p) => p.id === id);
    if (from === -1) return false;
    const at = Math.max(0, Math.min(this._pins.length - 1, Math.floor(Number(to))));
    if (!Number.isFinite(at) || at === from) return false;
    const [p] = this._pins.splice(from, 1);
    this._pins.splice(at, 0, p);
    return true;
  }

  // ---- focus -------------------------------------------------------------------

  // Focus an entry (the store then puts it on the clipboard).
  focus(id) {
    if (!this.entries.some((e) => e.id === id)) return null;
    this._focus = id;
    return this.focused;
  }

  // Step the focus by `delta` rows (↑/↓ in the panel). Clamped, not wrapped: wrapping
  // from the last row round to the first would silently change what ⌘V pastes when an
  // arrow key overshoots. A step off either end returns null and does nothing.
  step(delta) {
    const all = this.entries;
    if (!all.length) return null;
    const i = all.findIndex((e) => e.id === this._focus);
    const next = i === -1 ? (delta < 0 ? all.length - 1 : 0) : Math.max(0, Math.min(all.length - 1, i + delta));
    if (next === i) return null;
    return this.focus(all[next].id);
  }

  // Remove one entry by id (⌫ on the focused row): a ring entry clears its slot, a
  // pinned one is removed.
  remove(id) {
    const k = this.slotOf(id);
    if (k) return this.clearSlot(k);
    return this.removePin(id);
  }

  // ---- shared state ------------------------------------------------------------

  // Tie an entry to the tmux buffer it was stored in (the store, when tmux answers a
  // write). Returns false when the entry is gone or its text has moved on since the
  // write was sent — then the binding would describe other text.
  bind(id, ref, text) {
    const e = this.entries.find((x) => x.id === id);
    if (!e || e.text !== text) return false;
    const buf = cleanBuf(ref);
    if (!buf) return false;
    for (const o of this.entries) if (o !== e && o.buf?.name === buf.name) delete o.buf;
    e.buf = buf;
    return true;
  }

  _shape() {
    return JSON.stringify([this._size, this._next, this._slots.map((e) => e && [e.id, e.text, e.buf?.name, e.buf?.created]),
      this._pins.map((e) => [e.id, e.text, e.buf?.name, e.buf?.created]), this._focus]);
  }

  // Reconcile with the server. `list` is [{name, created, size}]; `texts` maps a
  // buffer name to {created, text} for buffers whose text has been fetched; `state`
  // is the server's {size, next (1-based), pins: [ids]}. Returns whether anything
  // changed. Without a `state` (an old server) the ring is purely local.
  //
  //   • a slot whose buffer is gone empties (cleared elsewhere, or by plain tmux),
  //     whether or not it was focused — the clipboard still holds its text, and a
  //     clear in one browser means clear in all; a LOCAL entry (never stored) stays;
  //   • a slot whose buffer is newer takes its text once that text is in (a local
  //     entry with the same text just binds);
  //   • Pinned follows the server's order; a local pin the server has not heard of
  //     yet stays at the end, and a bound pin the server dropped goes.
  sync(list, texts, state) {
    if (!Array.isArray(list) || !state || typeof state !== 'object') return false;
    const before = this._shape();
    const live = new Map();
    for (const r of list) if (r && typeof r.name === 'string') live.set(r.name, r);
    const textOf = (r) => {
      const t = texts?.get?.(r.name);
      return t && t.created === r.created && typeof t.text === 'string' ? t.text : null;
    };
    if (Number.isFinite(state.size)) this.resize(state.size);
    const nx = Math.floor(Number(state.next));
    if (Number.isFinite(nx) && nx >= 1 && nx <= this._size) this._next = nx - 1;

    for (let i = 0; i < this._size; i++) {
      const e = this._slots[i];
      const r = live.get(slotName(i + 1));
      if (!r) {
        if (e && e.buf) this._slots[i] = null;
        continue;
      }
      if (e && e.buf && e.buf.name === r.name && e.buf.created === r.created) continue;
      const t = textOf(r);
      if (t === null) continue;
      const buf = { name: r.name, created: r.created };
      if (!t) { if (e && e.buf) this._slots[i] = null; continue; }
      if (e && !e.buf && e.text === t) { e.buf = buf; continue; }
      const fresh = { id: this._nextId(), text: t, buf };
      this._slots[i] = fresh;
      if (e && e.id === this._focus) this._focus = fresh.id;
    }

    const wanted = Array.isArray(state.pins) ? state.pins.filter((id) => PIN_ID.test(String(id))) : [];
    const byId = new Map(this._pins.map((p) => [p.id, p]));
    const next = [];
    for (const id of wanted) {
      const r = live.get(pinName(id));
      const p = byId.get(id);
      byId.delete(id);
      if (!r) continue;
      if (p) {
        const buf = { name: r.name, created: r.created };
        if (!p.buf) p.buf = buf;
        else if (p.buf.created !== r.created) {
          const t = textOf(r);
          if (t !== null && t) { p.text = t; p.buf = buf; }
        }
        next.push(p);
      } else {
        const t = textOf(r);
        if (t) next.push({ id, text: t, buf: { name: r.name, created: r.created } });
      }
    }
    // What the server did not list: a local (unbound) pin stays; a bound one went.
    for (const p of byId.values()) if (!p.buf) next.push(p);
    this._pins = next;
    if (this._focus && !this.entries.some((e) => e.id === this._focus)) this._focus = '';
    return before !== this._shape();
  }

  // Persistable shape, within a character budget.
  //
  // Entries are dropped WHOLE. Truncating one to make it fit would leave a buffer
  // that still looks complete in the panel and pastes half a command into a shell.
  // The focused entry is always kept, whatever its size, because it is what the
  // clipboard holds; pinned entries come before ring slots; the rest are kept while
  // they fit.
  toJSON({ budget = PERSIST_BUDGET } = {}) {
    const keep = new Set();
    let used = 0;
    const focused = this.focused;
    if (focused) { keep.add(focused.id); used += focused.text.length; }
    for (const e of [...this._pins, ...this._slots.filter(Boolean)]) {
      if (keep.has(e.id)) continue;
      if (used + e.text.length > budget) continue;
      keep.add(e.id);
      used += e.text.length;
    }
    const out = (e) => (e.buf ? { id: e.id, text: e.text, buf: { ...e.buf } } : { id: e.id, text: e.text });
    return {
      seq: this._seq,
      size: this._size,
      next: this._next + 1,
      focus: this._focus,
      slots: this._slots.map((e) => (e && keep.has(e.id) ? out(e) : null)),
      pins: this._pins.filter((e) => keep.has(e.id)).map(out),
    };
  }
}

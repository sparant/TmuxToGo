// copyBuffers — the ONE live copy-buffer ring for the page, wired to the three
// things the pure ring (copy-buffers.js) deliberately knows nothing about: the
// system clipboard, per-tab persistence, and the components that redraw when it
// changes.
//
// A single module-level singleton, for the same reason stateStore is one: the
// custom elements construct themselves before any wiring could reach them, and
// the machine has ONE clipboard, so a per-region ring would mean several lists
// each claiming to describe it.
//
// WHICH STORE. The ring's slots and the Pinned list are tmux's PASTE BUFFERS
// (`ttg-clip-<kk>`, `ttg-pin-<id>`), with the write slot, the size and the pin order
// in tmux server options, so every browser on the tmux server sees one ring, and so
// does plain tmux. How the pieces move:
//
//   • the buffer LIST (names, times, sizes) and the ring STATE ({size, next, pins})
//     ride every layout push; the primary view hands both to syncList();
//   • a buffer's TEXT is fetched only when the list shows one this tab does not
//     have (TmuxBufferRequest) — content never rides the twice-a-second push;
//   • every change here (a copy, clear one/all, the write slot, the size, a pin, its
//     order) is applied to the local ring at once and sent to tmux as a
//     TmuxBufferAction. While one is in flight the layout push is not folded in, so
//     a push that predates the write cannot undo it for a moment.
//
// What stays PER BROWSER: which entry is focused and whether this machine's
// clipboard took it — a phone and a laptop have different clipboards. The ring is
// still saved per tab (ClientStore → sessionStorage) so a reload paints at once, and
// a read-only server, an old server (no ring state), or a clip too big to share
// (over 100 KB) keeps working locally.
import { clientStore } from './client-store.js';
import { copyText } from './clipboard.js';
import { CopyBuffers, isSlotName, isPinName, pinName, slotName } from './copy-buffers.js';
import { copyNotices } from './copy-notice.js';
import { writeAuthority } from './write-guard.js';

// Mirrors pkg/tmux/buffers.go: the biggest clip written into tmux (one argv
// element must stay under Linux's 128 KiB), and the biggest one read back.
export const MAX_SHARED_BYTES = 100 * 1024;
const REPLY_TIMEOUT_MS = 15000;

const utf8 = new TextEncoder();
export function toB64(text) {
  const bytes = utf8.encode(String(text ?? ''));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function fromB64(b64) {
  const bin = atob(String(b64 || ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const SECTION = 'copyBuffers';

class CopyBufferStore {
  constructor() {
    this.ring = new CopyBuffers(clientStore.section(SECTION));
    this._subs = new Set();
    // Did the LAST write to the system clipboard actually land? Not a formality.
    // A browser is allowed to refuse navigator.clipboard.writeText outside a user
    // gesture, and every copy that arrives from the terminal — tmux's own yank, a
    // program's "(c to copy)" — is by definition not one: nobody clicked anything
    // in the page. Firefox refuses those outright, Safari wants a gesture, and
    // Chrome wants the tab focused. When the write is refused the text is still in
    // the ring, so nothing is lost — but the panel's green "this is on the
    // clipboard" dot would be a lie, and ⌘V would paste something else entirely
    // with nothing on screen to explain why.
    //
    // Starts null = "no clipboard write has been attempted", which is neither ok
    // nor refused and is what an untouched ring should report.
    this.clipboardOk = null;
    // The text the last ATTEMPT was for, so a stale refusal from an entry you have
    // since moved off does not colour the row you are on now.
    this._clipboardFor = '';
    // The shared side. `_link` is the view whose connection carries the buffer
    // messages (the primary one); `_list` the last buffer list tmux reported;
    // `_texts` fetched text not yet folded into the ring, by name.
    this._link = null;
    this._list = null;
    this._texts = new Map();
    this._skip = new Set();      // name@created of buffers too large to read
    this._asking = new Set();    // name@created being fetched now
    this._pending = new Map();   // token -> resolve
    this._state = null;          // the server's ring state {size, next, pins}; null = local only
    this._inflight = 0;          // ring actions sent and not yet answered
    this._token = 0;
  }

  // ---- shared through tmux ------------------------------------------------------

  // Every layout push on the primary view: tmux's buffer list, the view to talk to
  // tmux through, and the ring's shared state. A list that is not an array, or no
  // state (an older server), leaves the ring purely local, as it always was.
  syncList(list, link, state) {
    if (link) this._link = link;
    if (!Array.isArray(list)) return;
    this._state = state && typeof state === 'object' ? state : null;
    // Captures (the scrollback reader's copies) and tmux's own buffers are not clips:
    // only the ring's slots and the pinned entries are listed here.
    list = list.filter((r) => isSlotName(r.name) || isPinName(r.name));
    const names = new Set(list.map((r) => r.name));
    this._list = list;
    for (const n of [...this._texts.keys()]) if (!names.has(n)) this._texts.delete(n);
    if (this._inflight > 0) return;
    this._fold();
    this._fetchMissing();
  }

  // A TmuxBuffers frame, from whichever view's connection carried it.
  onReply(msg) {
    const done = this._pending.get(msg?.token);
    if (!done) return;
    this._pending.delete(msg.token);
    done(msg);
  }

  _send(kind, body) {
    const link = this._link;
    if (!link?.sendBufferMessage) return Promise.resolve(null);
    const token = ++this._token;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this._pending.delete(token); resolve(null); }, REPLY_TIMEOUT_MS);
      this._pending.set(token, (msg) => { clearTimeout(timer); resolve(msg); });
      if (!link.sendBufferMessage(kind, { ...body, token })) {
        clearTimeout(timer);
        this._pending.delete(token);
        resolve(null);
      }
    });
  }

  // Can this tab write the shared ring? Needs the server's ring state, a link, and
  // write authority; otherwise every change stays local.
  get shared() {
    return !!(this._link && this._list && this._state && writeAuthority.permitWrite);
  }

  // Send one ring action and fold nothing in until tmux has answered it.
  _act(body) {
    if (!this.shared) return Promise.resolve(null);
    this._inflight += 1;
    return this._send('action', body).then((msg) => {
      this._inflight -= 1;
      return msg && !msg.error ? msg : null;
    });
  }

  // Ask for the text of every listed buffer the ring does not hold yet.
  _fetchMissing() {
    if (!this._list) return;
    const have = new Set(this.ring.entries.filter((e) => e.buf).map((e) => `${e.buf.name}@${e.buf.created}`));
    const localPins = new Set(this.ring.pins.filter((p) => !p.buf).map((p) => pinName(p.id)));
    const want = [];
    for (const r of this._list) {
      const key = `${r.name}@${r.created}`;
      if (have.has(key) || this._skip.has(key) || this._asking.has(key) || localPins.has(r.name)) continue;
      const t = this._texts.get(r.name);
      if (t && t.created === r.created) continue;
      want.push(r);
    }
    if (!want.length) return;
    const keys = want.map((r) => `${r.name}@${r.created}`);
    for (const k of keys) this._asking.add(k);
    this._send('request', { names: want.map((r) => r.name) }).then((msg) => {
      for (const k of keys) this._asking.delete(k);
      if (!msg || msg.error) return;
      for (const b of msg.buffers || []) {
        if (b.skipped === 'too large') { this._skip.add(`${b.name}@${b.created}`); continue; }
        if (typeof b.data !== 'string') continue;
        try { this._texts.set(b.name, { created: b.created, text: fromB64(b.data) }); } catch (e) { /* undecodable: skip */ }
      }
      this._fold();
      // A reply that was full ("later") leaves some still missing: ask again.
      if ((msg.buffers || []).some((b) => b.skipped === 'later')) this._fetchMissing();
    });
  }

  // Fold the list, the state and the fetched text into the ring.
  _fold() {
    if (!this._list || !this._state) return;
    if (this.ring.sync(this._list, this._texts, this._state)) {
      // Text the ring now holds needs no second copy here.
      for (const e of this.ring.entries) {
        const t = e.buf && this._texts.get(e.buf.name);
        if (t && t.created === e.buf.created) this._texts.delete(e.buf.name);
      }
      this._changed('sync');
    }
  }

  // Store a ring entry's text in its slot and move the write slot on, in tmux. A
  // clip over the argv cap cannot be stored: its slot is emptied there instead, so
  // the tab keeps it as a local entry and no stale text comes back over it.
  _shareSlot(entry) {
    const slot = this.ring.slotOf(entry.id);
    if (!slot || !this.shared) return;
    const next = this.ring.writeSlot;
    const { id, text } = entry;
    if (utf8.encode(text).length > MAX_SHARED_BYTES) {
      delete entry.buf;
      this._act({ op: 'clearSlot', slot }).then(() => this._act({ op: 'setNext', slot: next }));
      return;
    }
    this._act({ op: 'setSlot', slot, data: toB64(text), next }).then((msg) => {
      if (msg?.ref && this.ring.bind(id, msg.ref, text)) this._changed('sync');
    });
  }

  // Put `text` on the system clipboard and remember whether it worked. Every
  // clipboard write in this file goes through here so that "the focused entry is
  // what the clipboard holds" is a checked claim rather than an assumption.
  //
  // `reason` is passed on so subscribers redrawing after a refusal know it was a
  // clipboard outcome and not a fresh change to the ring.
  _toClipboard(text, reason) {
    const want = String(text ?? '');
    this._clipboardFor = want;
    // Optimistic: assume it lands, correct it if it does not. Waiting for the
    // promise before drawing would make every copy flicker through "not on the
    // clipboard" on the way to being on it.
    this.clipboardOk = true;
    copyText(want).then((ok) => {
      // A later copy has already moved on — its own attempt owns the flag now.
      if (this._clipboardFor !== want) return;
      if (ok) return;
      this.clipboardOk = false;
      this._notify(reason);
    }).catch(() => {
      if (this._clipboardFor !== want) return;
      this.clipboardOk = false;
      this._notify(reason);
    });
  }

  // Re-try the write for the focused entry from inside a real user gesture (the
  // sidebar clipboard's "put it on the clipboard" affordance). This is the recovery for
  // every browser that refuses an unsolicited write: the text was never lost, it
  // just needs a click to cross the last inch. Returns the promise so the caller
  // can report the outcome.
  async retryClipboard() {
    const entry = this.ring.focused;
    if (!entry?.text) return false;
    this._clipboardFor = entry.text;
    const ok = await copyText(entry.text);
    if (this._clipboardFor !== entry.text) return ok;
    this.clipboardOk = !!ok;
    this._notify('clipboard');
    return !!ok;
  }

  // fn(reason) on every change, where `reason` names WHAT happened — 'copy',
  // 'paste', 'focus', 'add', 'remove', 'clear', and 'clipboard' for a change to
  // whether the system clipboard actually took the text. Most subscribers just
  // redraw and ignore it; the panel needs it because a COPY is the one change that
  // happened somewhere else entirely (a pane, with the panel closed) and is
  // therefore the one worth announcing. Returns an unsubscribe, like
  // writeAuthority.subscribe.
  subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    this._subs.add(fn);
    return () => this._subs.delete(fn);
  }

  get entries() { return this.ring.entries; }
  get slots() { return this.ring.slots; }
  get pins() { return this.ring.pins; }
  get size() { return this.ring.size; }
  get writeSlot() { return this.ring.writeSlot; }
  get focusId() { return this.ring.focusId; }
  get focused() { return this.ring.focused; }
  get length() { return this.ring.length; }
  get pristine() { return this.ring.pristine; }
  // How many entries hold something — what the toolbar counts. Nothing in the ring
  // and nothing pinned reports 0, so the badge stays off until there is something.
  get filled() { return this.ring.length; }

  // A copy from anywhere in the app: ⌘C over an xterm selection, or tmux's own copy
  // arriving as OSC 52. Lands in the ring's write slot AND on the system clipboard,
  // so ⌘V (here or in any other app) pastes what was just copied.
  copy(text) {
    const before = this.ring.focused;
    const entry = this.ring.copy(text);
    if (!entry) return null;
    // Remembered so the same copy arriving again from the terminal (tmux echoing
    // it, a second split region) is not announced as news: see copy-notice.js.
    copyNotices.copied(entry.text);
    this._toClipboard(entry.text, 'copy');
    // A re-copy of what is already focused made no new entry: nothing to store.
    if (entry !== before) this._shareSlot(entry);
    this._changed('copy');
    return entry;
  }

  // A paste is about to happen with `text` — whatever the system clipboard just
  // handed us. If the clipboard no longer matches the focused entry, something
  // outside tmuxtogo copied (another tab, another app). That text is what the user
  // last copied and what is about to be pasted, so it belongs in the ring: without
  // this the panel would point at an entry that is NOT what ⌘V just delivered.
  // Adoption does not re-write the clipboard: the text came FROM it.
  pasted(text) {
    const s = String(text ?? '');
    if (s && s !== this.ring.text) {
      const before = this.ring.focused;
      const entry = this.ring.copy(s);
      if (entry && entry !== before) this._shareSlot(entry);
    }
    // A paste is PROOF about the clipboard: the browser just handed us what it
    // holds, and after adoption the focused entry is that text.
    if (s) { this._clipboardFor = this.ring.text; this.clipboardOk = true; }
    this._changed('paste');
  }

  // A copy the HOST made somewhere this page cannot see (the iPhone app's service
  // views: code-server's "Copy Relative Path", ⌘C in a service; host bridge
  // `adoptCopy`). Like pasted(): into the ring's write slot and shared with the other
  // clients, with no clipboard write (the host already put it on its own clipboard, so
  // the clipboard holds it). Unlike pasted() it is a COPY: copy-notice.js's rule
  // decides its notice, and subscribers hear 'copy'. Returns the notice text ('' when
  // there is nothing to announce: no text, or the same copy again within ECHO_MS).
  adopted(text) {
    const s = String(text ?? '');
    if (!s) return '';
    const notice = copyNotices.forTerminal(s);
    const before = this.ring.focused;
    const entry = this.ring.copy(s);
    if (!entry) return '';
    copyNotices.copied(entry.text);
    if (entry !== before) this._shareSlot(entry);
    this._clipboardFor = entry.text;
    this.clipboardOk = true;
    this._changed('copy');
    return notice;
  }

  // Focus an entry — and put it on the system clipboard, which is what makes
  // "copy/paste operate on the focused buffer" true rather than merely claimed.
  focus(id) {
    const entry = this.ring.focus(id);
    if (!entry) return null;
    if (entry.text) this._toClipboard(entry.text, 'focus');
    this._changed('focus');
    return entry;
  }

  // ↑/↓ in the panel. Same commit as a click: the row you land on goes to the
  // clipboard immediately. null = the arrow ran off the end, nothing moved.
  step(delta) {
    const entry = this.ring.step(delta);
    if (!entry) return null;
    if (entry.text) this._toClipboard(entry.text, 'step');
    this._changed('step');
    return entry;
  }

  // Clear one: a ring slot is emptied, a pinned entry removed.
  remove(id) {
    const slot = this.ring.slotOf(id);
    if (slot) return this.clearSlot(slot);
    if (this.ring.isPinned(id)) return this.removePin(id);
    return null;
  }

  clearSlot(slot) {
    const gone = this.ring.clearSlot(slot);
    if (!gone) return null;
    this._act({ op: 'clearSlot', slot });
    this._changed('remove');
    return gone;
  }

  // Clear all: the ring only. Pinned is never touched.
  clearRing() {
    const gone = this.ring.clearRing();
    if (!gone.length) return gone;
    this._act({ op: 'clearRing' });
    this._changed('clear');
    return gone;
  }
  clear() { return this.clearRing(); }

  // Move the write slot: where the next copy lands.
  setNext(slot) {
    if (!this.ring.setNext(slot)) return false;
    this._act({ op: 'setNext', slot: this.ring.writeSlot });
    this._changed('next');
    return true;
  }

  // The ring's size (the "Clipboard entries" setting), clamped to 5–50.
  setSize(n) {
    const before = this.ring.size;
    this.ring.resize(n);
    if (this.ring.size === before) return this.ring.size;
    this._act({ op: 'setSize', size: this.ring.size });
    this._changed('size');
    return this.ring.size;
  }

  // Pin a ring entry: it MOVES to Pinned and its slot empties.
  pin(slot) {
    const e = this.ring.slots[slot - 1];
    const bound = !!e?.buf;
    const pinned = this.ring.pin(slot);
    if (!pinned) return null;
    // Only an entry tmux holds can be moved there; a local one stays a local pin.
    if (bound) {
      this._act({ op: 'pin', slot, id: pinned.id }).then((msg) => {
        if (msg?.ref && this.ring.bind(pinned.id, msg.ref, pinned.text)) this._changed('sync');
      });
    }
    this._changed('pin');
    return pinned;
  }

  // Take a pinned entry back into the ring's write slot.
  unpin(id) {
    const moved = this.ring.unpin(id);
    if (!moved) return null;
    const { entry, slot } = moved;
    if (this.shared) {
      const next = this.ring.writeSlot;
      this._act({ op: 'setSlot', slot, data: toB64(entry.text), next }).then((msg) => {
        if (msg?.ref && this.ring.bind(entry.id, msg.ref, entry.text)) this._changed('sync');
        return this._act({ op: 'unpin', id });
      });
    }
    this._changed('pin');
    return entry;
  }

  removePin(id) {
    const gone = this.ring.removePin(id);
    if (!gone) return null;
    this._act({ op: 'unpin', id });
    this._changed('remove');
    return gone;
  }

  clearPinned() {
    const gone = this.ring.clearPinned();
    if (!gone.length) return gone;
    this._act({ op: 'clearPinned' });
    this._changed('clear');
    return gone;
  }

  // Reorder Pinned (drag): move `id` to index `to`.
  movePin(id, to) {
    if (!this.ring.movePin(id, to)) return false;
    this._act({ op: 'orderPins', ids: this.ring.pins.map((p) => p.id) });
    this._changed('pin');
    return true;
  }

  _changed(reason = '') {
    // Best-effort persistence: a ring too big for the tab store simply loses its
    // largest entries on the next reload (ClientStore swallows a quota failure),
    // which is why toJSON drops whole entries rather than trimming them.
    try { clientStore.patchSection(SECTION, this.ring.toJSON()); } catch (e) { /* best-effort */ }
    this._notify(reason);
  }

  // Redraw without persisting. Separate from _changed because a clipboard outcome
  // arriving late changes nothing about the RING — writing the same blob again on
  // every refusal would be churn for a fact the store does not persist anyway
  // (whether a clipboard write landed cannot survive a reload).
  _notify(reason = '') {
    for (const fn of this._subs) { try { fn(reason); } catch (e) { /* a bad subscriber is not the ring's problem */ } }
  }
}

export const copyBuffers = new CopyBufferStore();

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
// WHICH STORE. The clips themselves are tmux's PASTE BUFFERS, so every browser
// on the tmux server sees the same list, and so does plain tmux (paste-buffer,
// choose-buffer). How the pieces move:
//
//   • the buffer LIST (names, times, sizes) rides every layout push
//     (layout.buffers); the primary view hands it to syncList();
//   • a buffer's TEXT is fetched only when the list shows one this tab does not
//     have (TmuxBufferRequest) — content never rides the twice-a-second push;
//   • a copy here is stored as a new tmux buffer (TmuxBufferAction "set"); a copy
//     that reuses a pasted slot replaces that slot's buffer; × and Clear delete.
//
// What stays PER BROWSER: which entry is focused, whether it was pasted, and
// whether this machine's clipboard took it — a phone and a laptop have different
// clipboards. The ring is still saved per tab (ClientStore → sessionStorage) so a
// reload paints at once and a read-only server, an old server, or a clip too big
// to share (over 100 KB) keeps working locally.
import { clientStore } from './client-store.js';
import { copyText } from './clipboard.js';
import { CopyBuffers } from './copy-buffers.js';
import { isCaptureName } from './capture-names.js';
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
    this._doomed = new Set();    // buffers this tab is deleting: hidden until gone
    this._token = 0;
  }

  // ---- shared through tmux ------------------------------------------------------

  // Every layout push on the primary view: tmux's buffer list, and the view to
  // talk to tmux through. A list that is not an array (an older server) leaves
  // the ring purely local, as it always was.
  syncList(list, link) {
    if (link) this._link = link;
    if (!Array.isArray(list)) return;
    // Captures (the scrollback reader's copies, capture-names.js) are tmux buffers
    // too, but they are not clips: the Captures panel lists them, this one never.
    list = list.filter((r) => !isCaptureName(r.name));
    const names = new Set(list.map((r) => r.name));
    for (const n of [...this._doomed]) if (!names.has(n)) this._doomed.delete(n);
    // A buffer this tab is deleting (×, Clear, or the slot a copy replaced) stays
    // listed until tmux has done it; showing it meanwhile would flash it back in.
    this._list = list.filter((r) => !this._doomed.has(r.name));
    for (const n of [...this._texts.keys()]) if (!names.has(n)) this._texts.delete(n);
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

  // Ask for the text of every listed buffer the ring does not hold yet.
  _fetchMissing() {
    if (!this._list) return;
    const have = new Set(this.ring.entries.filter((e) => e.buf).map((e) => `${e.buf.name}@${e.buf.created}`));
    const want = [];
    for (const r of this._list) {
      const key = `${r.name}@${r.created}`;
      if (have.has(key) || this._skip.has(key) || this._asking.has(key)) continue;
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

  // Fold the list and the fetched text into the ring.
  _fold() {
    if (!this._list) return;
    if (this.ring.sync(this._list, this._texts)) {
      // Text the ring now holds needs no second copy here.
      for (const e of this.ring.entries) {
        const t = e.buf && this._texts.get(e.buf.name);
        if (t && t.created === e.buf.created) this._texts.delete(e.buf.name);
      }
      this._changed('sync');
    }
  }

  // Store an entry's text in tmux. `replace` is the buffer whose slot it reuses.
  _share(entry, replace = '') {
    if (!entry?.text || !this._link || !this._list || !writeAuthority.permitWrite) return;
    if (utf8.encode(entry.text).length > MAX_SHARED_BYTES) return;
    const { id, text } = entry;
    if (replace) this._doomed.add(replace);
    this._send('action', { op: 'set', data: toB64(text), replace }).then((msg) => {
      // A write that failed deleted nothing: let the old buffer show again.
      if (replace && (!msg || msg.error)) this._doomed.delete(replace);
      if (msg?.ref && this.ring.bind(id, msg.ref, text)) this._changed('sync');
    });
  }

  _unshare(names) {
    if (!this._link || !this._list || !writeAuthority.permitWrite) return;
    for (const name of names) {
      if (!name) continue;
      this._doomed.add(name);
      this._send('action', { op: 'delete', name }).then((msg) => {
        if (!msg || msg.error) this._doomed.delete(name);
      });
    }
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
  get focusId() { return this.ring.focusId; }
  get focused() { return this.ring.focused; }
  get length() { return this.ring.length; }
  get pristine() { return this.ring.pristine; }
  get spent() { return this.ring.spent; }
  // How many entries actually hold something — what the toolbar counts. A ring
  // resting at one empty entry reports 0, so the badge stays off until there is
  // genuinely something to manage.
  get filled() { return this.ring.entries.filter((e) => e.text).length; }

  // A copy from anywhere in the app: ⌘C over an xterm selection, or tmux's own
  // copy arriving as OSC 52. Lands in the ring AND on the system clipboard, so
  // ⌘V (here or in any other app) pastes what was just copied — the ring changes
  // which text that is, never whether it happens.
  copy(text) {
    const before = this.ring.focused;
    const oldBuf = before?.buf?.name || '';
    const oldText = before?.text;
    const entry = this.ring.copy(text);
    if (!entry) return null;
    this._toClipboard(entry.text, 'copy');
    this._afterCopy(entry, entry === before && oldText !== entry.text ? oldBuf : null);
    this._changed('copy');
    return entry;
  }

  // Share what a copy produced. `replaced` is the buffer of a slot the copy
  // overwrote (null: it did not overwrite one). A re-copy of what an entry
  // already holds (same text, still bound) needs no write.
  _afterCopy(entry, replaced) {
    if (replaced !== null) {
      // The slot now holds other text: its old binding describes nothing.
      delete entry.buf;
      this._share(entry, replaced);
    } else if (!entry.buf) {
      this._share(entry);
    }
  }

  // A paste is about to happen with `text` — whatever the system clipboard just
  // handed us. Two things are settled here:
  //
  //   ADOPTION. If the clipboard no longer matches the focused entry, something
  //   outside webtmux copied (another tab, another app). That text is what the
  //   user last copied and what is about to be pasted, so it belongs in the list:
  //   without this the panel would confidently point at an entry that is NOT what
  //   ⌘V just delivered, which is worse than not having a panel at all.
  //
  //   SPENDING. The focused slot is marked pasted, so the NEXT copy reuses it
  //   rather than growing the list (see copy-buffers.js for the whole rule).
  //
  // Adoption does not re-write the clipboard: the text came FROM it.
  pasted(text) {
    const s = String(text ?? '');
    if (s && s !== this.ring.text) {
      const before = this.ring.focused;
      const oldBuf = before?.buf?.name || '';
      const oldText = before?.text;
      const entry = this.ring.copy(s);
      if (entry) this._afterCopy(entry, entry === before && oldText !== entry.text ? oldBuf : null);
    }
    this.ring.notePaste();
    // A paste is PROOF about the clipboard: the browser just handed us what it
    // holds, and after adoption the focused entry is that text. Whatever an
    // earlier refused write left the flag saying, it is settled now.
    if (s) { this._clipboardFor = this.ring.text; this.clipboardOk = true; }
    this._changed('paste');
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
  // clipboard immediately, so there is no separate "and now press Enter" step to
  // forget before switching to the window you meant to paste into.
  step(delta) {
    // null = the arrow ran off the end of the list, so nothing moved and nothing
    // is written to the clipboard or persisted.
    const entry = this.ring.step(delta);
    if (!entry) return null;
    if (entry.text) this._toClipboard(entry.text, 'step');
    this._changed('step');
    return entry;
  }

  add() {
    const entry = this.ring.add();
    this._changed('add');
    return entry;
  }

  remove(id) {
    const gone = this.ring.entries.find((e) => e.id === id);
    if (gone?.buf) this._unshare([gone.buf.name]);
    const entry = this.ring.remove(id);
    // Removing the focused row moves the focus, and the focus is the clipboard.
    if (entry?.text) this._toClipboard(entry.text, 'remove');
    this._changed('remove');
    return entry;
  }

  clear() {
    const keep = this.ring.focused;
    this._unshare(this.ring.entries.filter((e) => e !== keep && e.buf).map((e) => e.buf.name));
    const entry = this.ring.clear();
    this._changed('clear');
    return entry;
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

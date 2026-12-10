// StateStore — the SHARED, durable UI visual-state store. One blob of JSON that
// lives in the tmux SERVER-global user option @ttg_state (written via TmuxSetState,
// read back on every TmuxLayoutUpdate as layout.state). Because it lives in the
// tmux server it is shared by every client/browser and survives reconnects and
// tmuxtogo server/client restarts — it dies only with the tmux server (kill-server
// / reboot), which is correct: the sessions it describes are gone then too.
//
// Two stores, split by lifetime (see client-store.js for the other half):
//   • StateStore  — SHARED durable config (sidebar prefs, session order, renderer,
//                   expose/pip/toolbar prefs, split window assignment, the recents
//                   strip, and access recency).
//   • ClientStore — per-tab ephemeral (focused window/pane, split flex widths).
// Every persisted field lives in exactly ONE of the two.
//
// A single module-level singleton (`stateStore`, exported below) is imported
// directly by the custom-element components — they run their constructors at
// createElement time, before any dependency injection could reach them, so a
// synchronously-available singleton is the only thing they can read at boot. The
// singleton seeds itself from a localStorage OFFLINE CACHE (one key, not the old
// scattered keys) so the first paint after a reload is correct before the tmux
// blob arrives ~500ms later; tmux remains the shared source of truth and wins on
// first receipt.
//
// THE SERVER OWNS THE SEQUENCE NUMBER (item 308; a server that says so with
// layout.stateSeq, webtty/statewrite.go). A write names the rev it was built on
// (casBase) and is stored only if that is still the stored rev, as the next one; the
// server answers every such write (result()). Refused: the answer carries the stored
// blob, our un-acknowledged changes are merged onto it item by item (section-merge.js
// mergeState: three rules) and sent again, at once at first, then backing off, until
// they are in. Nothing the user did is dropped for losing a race. One write is out at
// a time (flushNow may chain a second: casAfter), and blobs pushed meanwhile wait for
// the answer.
//
// With an older server (no stateSeq) the protocol below is what runs, unchanged:
//
// Sync protocol:
//   • Read on connect: the server includes `state` in every layout push. The first
//     valid blob is adopted (appliedRev = blob.rev); later pushes apply when they
//     are newer, or when they carry DIFFERENT content at the same rev (see the
//     tie-break below). Our own writes echo back unchanged and are ignored.
//   • Write-back: a local UI change → patch() → debounce ~400ms → bump rev →
//     send TmuxSetState. Client-authoritative rev; last-writer-wins across clients.
//   • Echo/loop guard: while applying a remote (or any) blob to subscribers the
//     `_applying` flag makes component setters that call patch() no-ops, so an
//     apply can never loop back into a write.
//
// FOUR RULES MAKE THAT PROTOCOL CONVERGE. Each of them exists because its absence
// silently destroyed state that a user had arranged by hand:
//
//   1. NOTHING IS FLUSHED BEFORE THE FIRST load(). The offline cache makes the
//      first paint instant, but it must never win a race against the authoritative
//      blob. A browser opening for the first time holds {} — and `regions: []` is a
//      perfectly valid last-writer-wins update, so flushing it erased the split
//      every OTHER browser was showing. `loadedOnce` / `onFirstLoad()` let each
//      section wait for the server's real answer (or its "I hold nothing"), which
//      arrives within one 500ms layout push.
//
//   2. UN-FLUSHED LOCAL PATCHES SURVIVE AN ADOPT. Adoption replaces the whole blob
//      (another client may have REMOVED a key, so merging would resurrect it), which
//      would otherwise drop any local edit still sitting in the 400ms debounce. Each
//      patch is recorded in `_pending` and replayed on top of whatever we adopt,
//      until the server hands back a blob at or past the rev we sent it in.
//
//   3. EQUAL REVS ARE A COLLISION, NOT A TIE. The rev is client-authoritative, so
//      two clients editing at once genuinely produce two different rev-N blobs.
//      Ignoring everything that is not strictly newer left them on different content
//      at the same number *forever*, with nothing on screen to say so. An equal rev
//      with a different content hash is therefore adopted: the server's copy wins,
//      visibly, in one push.
//
//   4. A SEND THAT DID NOT LEAVE IS STILL PENDING. The sender reports failure (the
//      ws is not OPEN) by returning false; the store then keeps the change dirty and
//      does NOT claim the rev, so a reconnect (`resync()`) re-flushes it instead of
//      leaving a rev burned on a write nobody ever saw.
//
//   5. LIST SECTIONS MERGE INSTEAD OF OVERWRITING. Last-writer-wins on a whole
//      section is right for a preference, and wrong for a list every browser adds
//      to at once: two browsers visiting a window in the same second each wrote
//      their own recents strip, and the second erased the first's visit — on BOTH
//      browsers, since the loser had already counted its write as landed. A section
//      with a merge (registerMerge; see section-merge.js) therefore gets a three-way
//      merge whenever our edits meet another browser's blob: when a pending edit is
//      replayed over an adopt (rule 2), and when our write turns out to have been
//      REPLACED (the server's blob at the rev we sent is not what we sent). The base
//      is the section as the server last held it before our edits.
//
// …and one more, about WHOSE state it is: the cache is keyed per tmux server
// (`load(blob, serverId)`), so pointing the same browser at a different socket does
// not let a stale rev from the old server suppress the new one's blob.

import { viewProfile } from './view-profile.js';
import { mergeState } from './section-merge.js';

const CACHE_KEY = 'tmuxtogo-state';        // single offline-cache localStorage key
// Which tmux server the cache above was written under, so the next boot reads the
// right one. Absent for caches written by builds before per-server keying, and for
// servers too old to report an identity — both fall back to the bare CACHE_KEY.
const SERVER_KEY = 'tmuxtogo-state-server';
const WRITE_DEBOUNCE_MS = 400;
const ANSWER_TIMEOUT_MS = 8000;   // a write never answered counts as unsent
const RETRY_NOW = 5;              // refusals in a row retried almost at once…
const RETRY_STEP_MS = 20;
const RETRY_MAX_MS = 5000;        // …then 250 ms doubling up to this
// The fields a write carries beside the blob; an older server stores them with it.
const WIRE_FIELDS = ['casBase', 'casId', 'casAfter'];

function clone(o) {
  try { return JSON.parse(JSON.stringify(o)); } catch (e) { return null; }
}

function sectionOf(state, name) {
  const v = state && state[name];
  return v && typeof v === 'object' ? v : {};
}

// The offline-cache key: <cacheKey>[:<serverId>][@<profileKey>]. The profile suffix keeps
// two view profiles in one browser from sharing a cache (and so a rev).
function cacheKeyFor(serverId, cacheKey = CACHE_KEY, profileKey = '') {
  return (serverId ? cacheKey + ':' + serverId : cacheKey) + (profileKey ? '@' + profileKey : '');
}

// Legacy per-feature localStorage keys, migrated ONCE into the blob (task 14).
// Each maps an old key to a (section, field, decode) target in the blob schema.
const LEGACY = [
  { key: 'tmuxtogo-session-order', apply: (s, v) => { try { s.sessionOrder = JSON.parse(v); } catch (e) {} } },
  { key: 'tmuxtogo-overlay',       apply: (s, v) => sect(s, 'sidebar').overlay = v !== 'false' },
  { key: 'tmuxtogo-pinned',        apply: (s, v) => sect(s, 'sidebar').pinned = v === 'true' },
  { key: 'tmuxtogo-webgl',         apply: (s, v) => sect(s, 'renderer').webgl = v === '1' },
  { key: 'tmuxtogo-scroll-mode',   apply: (s, v) => sect(s, 'renderer').scrollMode = v },
  { key: 'tmuxtogo-expose-sort',   apply: (s, v) => sect(s, 'expose').sort = v === 'recent' ? 'recent' : 'session' },
  { key: 'tmuxtogo-expose-search-buffers', apply: (s, v) => sect(s, 'expose').searchBuffers = v === '1' },
  { key: 'tmuxtogo-show-build',    apply: (s, v) => sect(s, 'toolbar').showBuild = v === 'true' },
  { key: 'tmuxtogo-pip-corner',    apply: (s, v) => sect(s, 'pip').corner = v },
  { key: 'tmuxtogo-preview-edge',  apply: (s, v) => sect(s, 'pip').previewEdge = v },
  {
    key: 'tmuxtogo-expose-accessed',
    apply: (s, v) => {
      try {
        const o = JSON.parse(v);
        sect(s, 'recent').seq = Number(o.seq) || 0;
        sect(s, 'recent').windows = o.entries || [];
      } catch (e) {}
    },
  },
];

function sect(state, name) {
  if (!state[name] || typeof state[name] !== 'object') state[name] = {};
  return state[name];
}

// --- content identity ---------------------------------------------------------
// The rev tie-break (rule 3) needs "is this the same blob we already applied?",
// which JSON.stringify cannot answer: two clients serialize the same object with
// different key order, and an echo would then look like a collision and re-apply
// forever. So: a key-sorted rendering, hashed, with the rev/version envelope left
// out (a re-send of identical content at a new rev is still the same content).
function stableRender(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(stableRender).join(',') + ']';
  const keys = Object.keys(v).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableRender(v[k])).join(',') + '}';
}

export function contentHash(state) {
  const rest = {};
  for (const k of Object.keys(state || {})) {
    if (k === 'rev' || k === 'v' || WIRE_FIELDS.includes(k)) continue;
    rest[k] = state[k];
  }
  // FNV-1a, 32-bit. Not a security hash — a collision costs one skipped re-apply,
  // and the next push corrects it.
  const s = stableRender(rest);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export class StateStore {
  // Options (all optional; the defaults are the behaviour before view profiles):
  //   cacheKey   the offline-cache localStorage key root;
  //   profileKey the view profile this store holds ('' = none): adds '@<key>' to the cache
  //              key and, while that cache is empty, boots from the un-suffixed one (the
  //              pre-profile cache, the same content the server will seed);
  //   legacy     whether an empty cache migrates the old scattered localStorage keys.
  constructor({ cacheKey = CACHE_KEY, profileKey = '', legacy = true } = {}) {
    this._cacheRoot = cacheKey;
    this._profileKey = profileKey;
    this._claimed = false;      // this boot already wrote a seeded blob to its own option
    this._send = null;          // (json) => boolean|void; wired by SplitManager once a ws exists
    this._subs = new Set();     // change listeners: fn(state, fromRemote)
    this._applying = false;     // guards setters from looping an apply back into a write
    this._writeTimer = null;
    this._everReceived = false; // seen at least one layout push?
    this._seededFromRemote = false;
    this._readOnly = false;     // server started without -w (see setReadOnly)

    this.appliedRev = 0;        // highest rev we've adopted (remote or our own writes)
    this.lastWrittenRev = 0;

    // Rule 1: the first-load gate. Flipped by the first load() — including one that
    // carries no blob, which is still the server answering "I hold nothing".
    this.loadedOnce = false;
    this._firstLoadCbs = [];

    // Rule 3: the content identity of the blob we last applied/sent.
    this._appliedHash = null;

    // Rule 2/4: local patches not yet known to have reached the server, in order.
    this._pending = [];
    // Rule 5: per-section three-way merges, and the server state our pending edits
    // were made against (null until the first adopt — then rule 2 replays as before).
    this._merges = new Map();
    this._base = null;
    this._sentHash = null;      // content identity of the flush waiting to be acked
    this._sentPayload = null;   // …and the blob it sent (the next base, once acked)
    this._sentRev = 0;          // rev of the flush waiting to be acked (0 = none)
    this._sentCount = 0;        // how many _pending entries that flush covered
    this._dirty = false;        // local change not yet on the wire
    // The server-owned sequence (item 308), while the server says it keeps it.
    this._seq = false;
    this._own = null;           // the stored rev of OUR option as the server last said (null: not yet)
    this._flights = [];         // writes sent and not answered: { wid, payload, count, timer }
    this._held = null;          // the last push that arrived while one was out
    this._refusals = 0;         // refusals in a row
    this._writes = 0;           // numbers casId
    this._writer = Math.random().toString(36).slice(2, 8);

    // Which tmux server this browser's cache belongs to. Read back from its own
    // key so a boot picks up the cache it last wrote for THIS server.
    this._serverId = readServerId();
    this._cacheKey = cacheKeyFor(this._serverId, this._cacheRoot, this._profileKey);

    // Boot from the offline cache (synchronous, so component constructors read real
    // values immediately). If the cache is empty, migrate the legacy scattered keys
    // one time. Either way `_dirtySeed` marks whether we hold state worth pushing to
    // a fresh tmux server that has no @ttg_state yet.
    let cached = this._readCache();
    // A profile's first boot in this browser: its own cache is empty, so start from the
    // pre-profile cache and write it under the profile's key.
    let fromPlainCache = false;
    if (this._profileKey && !(cached && Object.keys(cached).length)) {
      cached = this._readCache(cacheKeyFor(this._serverId, this._cacheRoot));
      fromPlainCache = !!(cached && Object.keys(cached).length);
    }
    if (cached && Object.keys(cached).length) {
      this.state = cached;
      this.appliedRev = Number(cached.rev) || 0;
      this.lastWrittenRev = this.appliedRev;
      this._dirtySeed = true;
      if (fromPlainCache) this._writeCache();
    } else if (!legacy) {
      this.state = {};
      this._dirtySeed = false;
    } else {
      this.state = this._migrateLegacy();
      this._dirtySeed = Object.keys(this.state).length > 0;
      if (this._dirtySeed) this._writeCache();
    }
  }

  // Read-only mode: this tmuxtogo server was started without `-w`, so TmuxSetState
  // is refused (webtty/authority.go) and @ttg_state is not ours to write.
  //
  // The store does NOT simply keep failing to send. Rule 4 would then hold every
  // change dirty forever, and every reconnect would re-attempt a write that can
  // never land. Instead the shared blob becomes read-only in the literal sense:
  // remote blobs are still adopted (a watcher sees the same arrangement everyone
  // else does), local UI changes still apply and still persist in this browser's
  // OFFLINE CACHE, and nothing is ever sent. A viewer can arrange their own
  // sidebar; they just cannot publish it.
  setReadOnly(ro) {
    const next = !!ro;
    if (next === this._readOnly) return;
    this._readOnly = next;
    if (next) {
      // Anything queued for the server is now un-sendable. Drop the send state —
      // the patches are already applied to this.state and cached — rather than
      // replaying them on top of every adopt for the life of the tab.
      clearTimeout(this._writeTimer);
      this._writeTimer = null;
      this._pending = [];
      this._sentRev = 0;
      this._sentCount = 0;
      this._dropFlights();
      this._pendingSend = false;
      this._dirty = false;
      this._writeCache();
    } else if (this._dirty || this._pending.length) {
      this._scheduleWrite();
    }
  }

  // Rule 5: give a LIST section a three-way merge, fn(base, mine, remote) → section,
  // used instead of overwriting when our edits meet another browser's blob.
  registerMerge(name, fn) {
    if (name && typeof fn === 'function') this._merges.set(name, fn);
  }

  // Wire the transport (primary unit's ws). If a seed/local change is already
  // pending, flush it now that we can actually send.
  setSender(fn) {
    this._send = fn;
    if (this._writeTimer) { /* a debounce is already scheduled; it will use _send */ }
    else if (this._pendingSend) { this._pendingSend = false; this._scheduleWrite(); }
  }

  // The transport came back after a drop (TerminalUnit calls this on reconnect).
  // Anything we were told we could not send — or sent without ever seeing it come
  // back — is re-flushed on top of the server's current blob, which arrives on the
  // next layout push. Re-flushing a write that DID land is harmless: the pending
  // entries are the same values, so the replay is idempotent.
  resync() {
    this._sentRev = 0;
    this._sentCount = 0;
    // The old socket's answers and pushes are gone: whether a write out on it landed,
    // the next push or answer shows.
    if (this._flights.length) this._dirty = true;
    this._dropFlights();
    if (this._readOnly) return;
    if (this._dirty || this._pendingSend || this._pending.length) {
      this._pendingSend = false;
      this._scheduleWrite();
    }
  }

  // Run `cb` once the authoritative server blob (or its absence) is known. Fires
  // immediately if that has already happened, so a late caller can't miss it.
  // This is how a section waits out rule 1 without polling.
  onFirstLoad(cb) {
    if (typeof cb !== 'function') return;
    if (this.loadedOnce) { this._runFirstLoadCb(cb); return; }
    this._firstLoadCbs.push(cb);
  }

  // --- reads -----------------------------------------------------------------
  get(key, dflt) {
    const v = this.state[key];
    return v === undefined ? dflt : v;
  }

  // A section object (e.g. 'sidebar', 'pip'); always an object, never undefined.
  section(name) {
    const v = this.state[name];
    return v && typeof v === 'object' ? v : {};
  }

  // --- writes ----------------------------------------------------------------
  // Merge a shallow partial into the top-level blob. Returns whether the write was
  // ACCEPTED: false while applying a remote blob (so a component setter reacting to
  // an apply can't write back), true otherwise. Callers that track "what have I
  // published" — RecentsPersistence, SplitPersistence — must only advance their
  // change signature on true, or a swallowed write is remembered as published and
  // the real change is never written at all.
  patch(partial) {
    if (this._applying) return false;
    return this._localPatch({ partial });
  }

  // Merge `partial` into a named section (e.g. patchSection('sidebar', {pinned:true})).
  patchSection(name, partial) {
    if (this._applying) return false;
    return this._localPatch({ section: name, partial });
  }

  // Remove a whole section from the blob (a view's layout section whose view has been
  // gone for a day: view-identity.js prunableSections). Recorded and replayed like a
  // patch; false when there is nothing to remove or while applying a remote blob.
  dropSection(name) {
    if (this._applying || typeof name !== 'string' || !(name in this.state)) return false;
    return this._localPatch({ drop: name });
  }

  _localPatch(entry) {
    this._pending.push(entry);
    this._applyEntry(entry);
    this._dirty = true;
    this._writeCache();
    this._scheduleWrite();
    this._emit(false);
    return true;
  }

  // The part of a covered patch the stored blob `theirs` did not change since `base`
  // (null when nothing is left); a section with a merge is kept whole (its merge decides).
  _unchangedByThem(e, base, theirs) {
    const same = (x, y) => JSON.stringify(x === undefined ? null : x) === JSON.stringify(y === undefined ? null : y);
    if (e.drop) return same(base && base[e.drop], theirs[e.drop]) ? e : null;
    if (e.section && this._merges.has(e.section)) return e;
    const b = e.section ? sectionOf(base, e.section) : (base || {});
    const t = e.section ? sectionOf(theirs, e.section) : theirs;
    const partial = {};
    for (const k of Object.keys(e.partial || {})) if (same(b[k], t[k])) partial[k] = e.partial[k];
    return Object.keys(partial).length ? { ...e, partial } : null;
  }

  // Apply one recorded patch to the current state. Replayed verbatim after an adopt,
  // which is what makes an un-flushed local edit survive another client's blob.
  _applyEntry(e, state = this.state) {
    if (e.drop) delete state[e.drop];
    else if (e.section) state[e.section] = { ...sectionOf(state, e.section), ...e.partial };
    else Object.assign(state, e.partial);
  }

  // --- subscription ----------------------------------------------------------
  // fn(state, fromRemote) runs on every change. Subscribers must be READ-ONLY
  // (apply state to their UI); they must not write back — the `_applying` guard
  // enforces that during the callback anyway.
  subscribe(fn) {
    this._subs.add(fn);
    return () => this._subs.delete(fn);
  }

  _emit(fromRemote) {
    const prev = this._applying;
    this._applying = true;
    for (const fn of this._subs) {
      try { fn(this.state, fromRemote); } catch (e) { console.warn('StateStore subscriber error', e); }
    }
    this._applying = prev;
  }

  // --- sync from server ------------------------------------------------------
  // Called with layout.state (a JSON string or object, or undefined) on every push.
  // `serverId` identifies the tmux server the push came from (layout.serverStart);
  // omit it for callers that have none — the cache then keeps its legacy key.
  //
  // `from` (optional, from layout.stateFrom): the blob came from another profile's
  // option (or @ttg_state) because this profile's own option is still unset. The store
  // then claims it once per boot: marks it dirty so it is written to the profile's own
  // option and the profile stops depending on the seed. Never in read-only mode.
  // `seq` (layout.stateSeq): this server owns the sequence number. Omitted: as it was.
  load(incoming, serverId, { from, seq } = {}) {
    try {
      if (seq !== undefined) this._setSeq(!!seq);
      this._loadInner(incoming, serverId, typeof from === 'string' && !!from);
    } finally {
      // Even a push that carried nothing is an answer: the server holds no blob.
      // Sections waiting on rule 1 must be released either way, or a fresh tmux
      // server would never accept a write at all.
      this._markLoaded();
    }
    if (typeof from === 'string' && from && !this._readOnly && !this._claimed) {
      this._claimed = true;
      this._dirty = true;
      this._scheduleWrite();
    }
  }

  _loadInner(incoming, serverId, seeded = false) {
    const firstCall = !this._everReceived;
    this._everReceived = true;
    this._bindServer(serverId);

    let blob = null;
    if (incoming) {
      try { blob = typeof incoming === 'string' ? JSON.parse(incoming) : incoming; }
      catch (e) { blob = null; }
    }
    if (blob && typeof blob === 'object') for (const k of WIRE_FIELDS) delete blob[k];

    if (this._seq) {
      if (this._flights.length) this._held = { blob, seeded, firstCall };
      else this._push(blob, seeded, firstCall);
      return;
    }

    // Server has no @ttg_state yet. On the very first push, seed it from our cache /
    // migrated legacy state so the shared store is initialized from this client.
    if (!blob || typeof blob !== 'object') {
      // The server holds nothing, which is a base too (rule 5): what we write next
      // is all ours.
      if (!this._base) this._base = {};
      if (firstCall && this._dirtySeed) {
        if (this._send) this._scheduleWrite();
        else this._pendingSend = true;
      }
      return;
    }

    const rev = Number(blob.rev) || 0;
    const hash = contentHash(blob);

    // Our own write has reached the server (this blob is at or past the rev we sent),
    // so the patches that flush covered are published and must not be replayed again
    // — otherwise a key another client later REMOVED would keep coming back.
    if (this._sentRev && rev >= this._sentRev) {
      const covered = this._pending.slice(0, this._sentCount);
      const rest = this._pending.slice(this._sentCount);
      if (hash === this._sentHash) {
        // Exactly what we sent: it landed, and is the new base for what is left.
        this._pending = rest;
        if (this._sentPayload) this._base = this._sentPayload;
      } else {
        // Something else stands at (or past) our rev: our write may have been
        // REPLACED. Merge sections keep their covered edits so the merge below can
        // put them back on top (a no-op when the newer blob already includes them).
        // Every other section keeps rule 3: the server's copy wins.
        //
        // At exactly our rev the stored blob is another page's write of the same rev: the
        // server keeps the first write of a rev, so ours never landed. What it covered goes
        // back on top (rule 2) as a three-way merge per key — base (what the server held
        // before our edits), mine (the edit), theirs (the stored blob): only a key the stored
        // blob still holds as the base did is put back; one the other page changed since
        // takes the stored value. A later rev is a write built after ours: rule 3 as before.
        const keptCovered = rev === this._sentRev
          ? covered.map((e) => this._unchangedByThem(e, this._base, blob)).filter(Boolean)
          : covered.filter((e) => e.section && this._merges.has(e.section));
        this._pending = keptCovered.concat(rest);
      }
      this._sentCount = 0;
      this._sentRev = 0;
      this._sentHash = null;
      this._sentPayload = null;
    }

    // Once we've adopted a remote blob OR written one ourselves, ignore anything
    // older, and ignore an equal rev only when it carries the SAME content — that
    // is the echo of our own write. An equal rev with different content is a real
    // collision between two clients (the rev is client-authoritative, so both
    // legitimately produced one): adopt it, or the two clients sit on different
    // state at the same number forever. The very first remote blob on a client that
    // has neither seeded nor written is always adopted (it establishes the baseline).
    if (this._seededFromRemote || this.lastWrittenRev > 0) {
      if (rev < this.appliedRev) return;
      if (rev === this.appliedRev && hash === this._appliedHash) return;
    }

    // Adopt the remote blob wholesale (another client may have removed a key, so a
    // merge would resurrect it). The server is authoritative and wins over our cache.
    const base = this._base;
    this._base = clone(blob);
    this.state = blob;
    this.appliedRev = rev;
    this.lastWrittenRev = Math.max(this.lastWrittenRev, rev);
    this._appliedHash = hash;
    this._seededFromRemote = true;
    this._dirtySeed = false;

    // Rule 2: local edits the server has not acknowledged go back on top, in order —
    // merged rather than replayed for a section that has a merge (rule 5).
    if (this._pending.length) {
      const keep = [];
      const merged = new Set();
      for (const e of this._pending) {
        const fn = base && e.section ? this._merges.get(e.section) : null;
        if (!fn) { this._applyEntry(e); keep.push(e); continue; }
        if (merged.has(e.section)) continue;
        merged.add(e.section);
        // Ours: the base section with every pending edit to it applied, in order.
        let mine = sectionOf(base, e.section);
        for (const x of this._pending) if (x.section === e.section) mine = { ...mine, ...x.partial };
        const theirs = sectionOf(blob, e.section);
        const out = fn(sectionOf(base, e.section), mine, theirs);
        if (out && JSON.stringify(out) !== JSON.stringify(theirs)) {
          const entry = { section: e.section, partial: out };
          this._applyEntry(entry);
          keep.push(entry);
        }
      }
      this._pending = keep;
      if (keep.length) {
        this._dirty = true;
        this._scheduleWrite();
      }
    }

    this._writeCache();
    this._emit(true);
  }

  // Bind the offline cache to a tmux server identity (decision 6). Called from every
  // load(); a push without an identity (an older tmuxtogo server) leaves today's key
  // in place, so nothing regresses for them.
  //
  // A DIFFERENT identity means the same browser is now talking to a different tmux
  // server — a socket swap, or the old server was killed and restarted. Its rev
  // sequence restarts at 1 while our cache still holds, say, rev 40; under one shared
  // key that stale rev would suppress every push until the new server climbed past
  // it, which is the whole bug. So the cache is re-read under the new key and the
  // foreign rev is dropped.
  _bindServer(serverId) {
    const next = serverId == null ? '' : String(serverId);
    if (!next || next === this._serverId) return;
    const swapped = this._serverId !== '';
    this._serverId = next;
    this._cacheKey = cacheKeyFor(next, this._cacheRoot, this._profileKey);
    writeServerId(next);
    if (!swapped) {
      // First time this browser learns any identity: the cache it booted from is
      // almost certainly THIS server's (written under the legacy key), so keep it
      // and just start writing under the keyed name from now on.
      this._writeCache();
      return;
    }
    const mine = this._readCache();
    this.state = mine && Object.keys(mine).length ? mine : {};
    this.appliedRev = Number(this.state.rev) || 0;
    this.lastWrittenRev = this.appliedRev;
    this._appliedHash = null;
    this._seededFromRemote = false;
    this._dirtySeed = false;
    // Patches recorded against the OTHER server's state are meaningless here.
    this._pending = [];
    this._base = null;
    this._sentRev = 0;
    this._sentCount = 0;
    this._own = null;
    this._dropFlights();
  }

  _markLoaded() {
    if (this.loadedOnce) return;
    this.loadedOnce = true;
    const cbs = this._firstLoadCbs;
    this._firstLoadCbs = [];
    for (const cb of cbs) this._runFirstLoadCb(cb);
    // Anything held back by rule 1 can go out now.
    if (this._dirty || this._pending.length) this._scheduleWrite();
  }

  _runFirstLoadCb(cb) {
    try { cb(this.state); } catch (e) { console.warn('StateStore onFirstLoad error', e); }
  }

  // Send what is pending NOW instead of after the debounce (a view going off screen:
  // the host may suspend the page within moments). Returns whether a write went out.
  flushNow() {
    if (!this._dirty) return false;
    clearTimeout(this._writeTimer);
    this._writeTimer = null;
    return this._flush({ now: true });
  }

  // The server's answer to one of our based writes (TmuxStateResult):
  // { id, ok, rev, state?, error? }.
  result(msg) {
    const i = this._flights.findIndex((f) => f.wid === msg?.id);
    if (i < 0) return;
    if (msg.ok) {
      const f = this._flights[i];
      for (const x of this._flights.splice(0, i + 1)) clearTimeout(x.timer);
      // What it covered is stored: it is the base for what is left.
      this._pending = this._pending.slice(f.count);
      for (const x of this._flights) x.count = Math.max(0, x.count - f.count);
      const rev = Number(msg.rev) || Number(f.payload.rev) || 0;
      this._base = { ...f.payload, rev };
      this._own = rev;
      Object.assign(this.state, { v: 1, rev });
      this.appliedRev = rev;
      this.lastWrittenRev = rev;
      this._seededFromRemote = true;
      this._dirtySeed = false;
      this._refusals = 0;
      if (this._pending.length && !this._flights.length) this._dirty = true;
      this._writeCache();
      this._takeHeld();
      if (this._dirty) this._scheduleWrite();
      return;
    }
    this._dropFlights({ keepHeld: true });
    this._refusals++;
    if (msg.error) {
      console.warn('StateStore write refused', msg.error);
      this._dirty = true;
      this._refusals = Math.max(this._refusals, RETRY_NOW + 1);   // not at once: it would fail again
    } else {
      let theirs = null;
      try { theirs = typeof msg.state === 'string' ? JSON.parse(msg.state) : (msg.state || null); } catch (e) { theirs = null; }
      if (theirs && typeof theirs === 'object') {
        for (const k of WIRE_FIELDS) delete theirs[k];
        // The server's word on what it holds, whatever revs we had seen.
        this._adopt(theirs, Number(theirs.rev) || 0);
      } else {
        // It holds nothing: all of ours goes.
        this._own = 0;
        this._base = {};
        this._dirty = true;
      }
    }
    this._takeHeld();
    if (this._dirty) this._scheduleWrite(this._retryDelay());
  }

  // --- internals -------------------------------------------------------------
  _scheduleWrite(delay = WRITE_DEBOUNCE_MS) {
    clearTimeout(this._writeTimer);
    this._writeTimer = setTimeout(() => this._flush(), delay);
  }

  // Push the current blob to tmux. Returns whether it actually went out.
  //
  // The rev is only CLAIMED on a send that succeeded (rule 4): the payload is built
  // as a copy, and this.state/appliedRev/lastWrittenRev move only afterwards. A
  // failed send therefore leaves the store exactly as it was — dirty, at the old
  // rev — so resync() can retry it rather than the change disappearing with a rev
  // burned on a write nobody received.
  _flush({ now = false } = {}) {
    this._writeTimer = null;
    // Read-only: the change lives on locally (state + offline cache) but never
    // goes out, and no rev is claimed for a write nobody will ever see.
    if (this._readOnly) {
      this._pending = [];
      this._dirty = false;
      this._writeCache();
      return false;
    }
    if (!this._send) { this._pendingSend = true; return false; }
    // Rule 1: never write over a blob we have not read.
    if (!this.loadedOnce) { this._pendingSend = true; return false; }
    if (this._seq) return this._flushSeq(now);

    const rev = Math.max(this.appliedRev, this.lastWrittenRev) + 1;
    const payload = { ...this.state, v: 1, rev };
    let ok = false;
    try { ok = this._send(JSON.stringify(payload)) !== false; }
    catch (e) { ok = false; console.warn('StateStore send failed', e); }
    if (!ok) {
      this._pendingSend = true;
      this._dirty = true;
      return false;
    }

    this.state.v = 1;
    this.state.rev = rev;
    this.appliedRev = rev;
    this.lastWrittenRev = rev;
    this._appliedHash = contentHash(this.state);
    this._sentRev = rev;
    this._sentCount = this._pending.length;
    this._sentHash = this._appliedHash;
    this._sentPayload = clone(this.state);
    this._dirty = false;
    this._writeCache();
    return true;
  }

  // --- the server-owned sequence (item 308) ------------------------------------
  _setSeq(on) {
    if (on === this._seq) return;
    this._seq = on;
    this._dropFlights();
    this._sentRev = 0;
    this._sentCount = 0;
    this._own = on && this._base ? Number(this._base.rev) || 0 : null;
    if (this._pending.length) this._dirty = true;
  }

  // A blob the layout carries. `seeded`: it came from another option and ours is unset.
  _push(blob, seeded, firstCall) {
    if (!blob || typeof blob !== 'object') {
      if (!this._base) { this._base = {}; this._own = 0; }
      if (firstCall && this._dirtySeed) {
        this._dirty = true;
        if (this._send) this._scheduleWrite();
        else this._pendingSend = true;
      }
      return;
    }
    const rev = Number(blob.rev) || 0;
    const own = seeded ? 0 : rev;
    if (this._own !== null && this._base) {
      if (seeded && (this._own > 0 || rev < (Number(this._base.rev) || 0))) return;   // read before our option was set
      if (!seeded && rev < this._own) return;                                         // an older read
      if (own === this._own && contentHash(blob) === contentHash(this._base)) return; // what we have
    }
    this._adopt(blob, own);
  }

  // `theirs` is what the server holds (own: our option's rev there). Our changes not
  // yet stored are merged onto it.
  _adopt(theirs, own) {
    const base = this._base;
    const next = clone(theirs);
    if (base && this._pending.length) {
      const mine = clone(base);
      for (const e of this._pending) this._applyEntry(e, mine);
      const merged = mergeState(base, mine, theirs, this._merges);
      this._pending = [];
      for (const k of new Set([...Object.keys(theirs), ...Object.keys(merged)])) {
        if (k === 'rev' || k === 'v' || JSON.stringify(merged[k]) === JSON.stringify(theirs[k])) continue;
        this._pending.push(k in merged ? { partial: { [k]: merged[k] } } : { drop: k });
      }
    }
    this._base = clone(theirs);
    this._own = own;
    this.state = next;
    for (const e of this._pending) this._applyEntry(e);
    this.appliedRev = Number(theirs.rev) || 0;
    this.lastWrittenRev = Math.max(this.lastWrittenRev, this.appliedRev);
    this._seededFromRemote = true;
    this._dirtySeed = false;
    this._dirty = this._pending.length > 0;
    if (this._dirty) this._scheduleWrite();
    this._writeCache();
    this._emit(true);
  }

  // Send the blob, built on the stored rev (or, `now`, on the write still out).
  _flushSeq(now) {
    if (!this._dirty) return false;
    const prev = this._flights[this._flights.length - 1];
    if (prev && !now) return false;               // its answer sends the rest
    const base = prev ? Number(prev.payload.rev) || 0 : this._own || 0;
    const rev = base > 0 ? base + 1 : Math.max(this.appliedRev, this.lastWrittenRev) + 1;
    const payload = clone({ ...this.state, v: 1, rev });
    const wid = `${this._writer}-${++this._writes}`;
    const wire = { ...payload, casBase: base, casId: wid };
    if (prev) wire.casAfter = prev.wid;
    let ok = false;
    try { ok = this._send(JSON.stringify(wire)) !== false; }
    catch (e) { ok = false; console.warn('StateStore send failed', e); }
    if (!ok) { this._pendingSend = true; return false; }
    const timer = setTimeout(() => {
      this._dropFlights({ keepHeld: true });
      this._dirty = true;
      this._takeHeld();
      this._scheduleWrite();
    }, ANSWER_TIMEOUT_MS);
    timer?.unref?.();                              // node tests
    this._flights.push({ wid, payload, count: this._pending.length, timer });
    this._dirty = false;
    return true;
  }

  _dropFlights({ keepHeld = false } = {}) {
    for (const f of this._flights) clearTimeout(f.timer);
    this._flights = [];
    if (!keepHeld) this._held = null;
  }

  _takeHeld() {
    if (this._flights.length || !this._held) return;
    const h = this._held;
    this._held = null;
    const dirty = this._dirty;
    this._push(h.blob, h.seeded, h.firstCall);
    // A push never settles what was still to go.
    if (dirty && this._pending.length) this._dirty = true;
  }

  _retryDelay() {
    const n = this._refusals;
    if (n <= RETRY_NOW) return n * RETRY_STEP_MS + Math.floor(Math.random() * RETRY_STEP_MS);
    return Math.min(RETRY_MAX_MS, 250 * 2 ** Math.min(n - RETRY_NOW - 1, 8));
  }

  _readCache(key = this._cacheKey) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const o = JSON.parse(raw);
      return o && typeof o === 'object' ? o : null;
    } catch (e) { return null; }
  }

  _writeCache() {
    try { localStorage.setItem(this._cacheKey, JSON.stringify(this.state)); } catch (e) { /* best-effort */ }
  }

  // One-time migration of the old scattered per-feature keys into a single blob.
  _migrateLegacy() {
    const s = {};
    for (const { key, apply } of LEGACY) {
      let v = null;
      try { v = localStorage.getItem(key); } catch (e) {}
      if (v !== null) apply(s, v);
    }
    return s;
  }
}

function readServerId() {
  try { return localStorage.getItem(SERVER_KEY) || ''; } catch (e) { return ''; }
}

function writeServerId(id) {
  try { localStorage.setItem(SERVER_KEY, id); } catch (e) { /* best-effort */ }
}

// The single shared instance every component imports.
export const stateStore = new StateStore({ profileKey: viewProfile.key });

// The blob every view profile shares (option @ttg_common_state, message TmuxSetCommonState):
// the save directory, the session order and the list of profiles. Its own offline cache, no
// profile suffix, and no old scattered keys to migrate.
export const commonStore = new StateStore({ cacheKey: 'tmuxtogo-common', legacy: false });

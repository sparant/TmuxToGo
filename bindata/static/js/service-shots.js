// A service's last state as a picture (item 354). The page cannot read a service frame's pixels
// (the frame is cross-origin on purpose, item 106), so a picture exists only when the SERVICE
// sends one: a page that includes the opt-in helper (integrations/service-snapshot-helper.js)
// answers `{ tmuxtogo: 'snapshot-request' }` with
//   { tmuxtogo: 'snapshot', image: 'data:image/jpeg;base64,...' }
// to its parent. This module is DOM-free: the message check, the image check, and the store
// (one image per service instance, bounded, least recently stored goes first). `node --test`
// loads it.
//
// What is trusted: nothing the frame sends but a small image. The message counts only from the
// frame we built (event.source) at the service's own origin (event.origin); the image must be a
// base64 jpeg or png data URL of at most SHOT_MAX_CHARS characters. It is drawn with an <img>
// (service-tile-art.js), never as markup.

export const SHOT_KEY = 'ttg-service-shots';
export const SHOT_MAX_CHARS = 60 * 1024;   // one image, as the data URL
export const SHOT_KEEP = 12;               // instances that keep one
export const SHOT_REFRESH_MS = 20000;      // how often a shown service is asked again
export const SHOT_MIN_GAP_MS = 2000;       // an instance's pictures are taken at most this often

const DATA_URL = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;

export function validShotImage(s) {
  return typeof s === 'string' && s.length <= SHOT_MAX_CHARS && DATA_URL.test(s);
}

// The message a service frame sent, as { image }, or null. `service` is the registered service
// (its url gives the origin); `frameWindow` the contentWindow of the frame we made for it.
export function snapshotMessage(event, { frameWindow, service }) {
  if (!service || !frameWindow || event?.source !== frameWindow) return null;
  let origin;
  try { origin = new URL(service.url).origin; } catch { return null; }
  if (event.origin !== origin) return null;
  const d = event.data;
  if (!d || typeof d !== 'object' || d.tmuxtogo !== 'snapshot' || !validShotImage(d.image)) return null;
  return { image: d.image };
}

// The request the page sends a frame (only to that frame, only to its own origin).
// The host's `servicePreview { instance, image }` command (item 354c): the phone app's own snapshot
// of a service view. Returns the bare instance id and the image when `args` is acceptable (an
// instance ref `svcinst:<id>` of at most 80 chars, a jpeg or png data URL within SHOT_MAX_CHARS),
// else null. The caller still checks that the instance exists.
export function hostPreviewArgs(args, bareId) {
  if (!args || typeof args !== 'object' || typeof args.instance !== 'string' || !validShotImage(args.image)) return null;
  if (args.instance.length > 80 || !args.instance.startsWith('svcinst:')) return null;
  const id = bareId(args.instance);
  return id && /^[A-Za-z0-9_.-]+$/.test(id) ? { id, image: args.image } : null;
}

export const SNAPSHOT_REQUEST = Object.freeze({ tmuxtogo: 'snapshot-request' });

const safeStorage = () => { try { return globalThis.localStorage || null; } catch { return null; } };

export class ServiceShots {
  constructor(storage = safeStorage(), { keep = SHOT_KEEP, now = () => Date.now() } = {}) {
    this.storage = storage;
    this.keep = keep;
    this.now = now;
    this._subs = new Set();
    this._mem = null;
  }

  subscribe(fn) { this._subs.add(fn); return () => this._subs.delete(fn); }
  _emit() { for (const f of [...this._subs]) { try { f(); } catch (e) { /* a listener's own */ } } }

  _load() {
    if (this._mem) return this._mem;
    let o = {};
    try {
      const t = JSON.parse(this.storage?.getItem(SHOT_KEY) || '{}');
      if (t && typeof t === 'object' && !Array.isArray(t)) o = t;
    } catch { /* unreadable: start empty */ }
    const out = {};
    for (const [id, e] of Object.entries(o)) {
      if (e && typeof e === 'object' && validShotImage(e.img)) out[id] = { img: e.img, at: Number(e.at) || 0 };
    }
    this._mem = out;
    return out;
  }

  _save(o) {
    this._mem = o;
    try { this.storage?.setItem(SHOT_KEY, JSON.stringify(o)); return true; } catch { return false; }
  }

  // The stored picture of instance `id` (bare), a data URL, or ''.
  get(id) { return this._load()[id]?.img || ''; }
  at(id) { return this._load()[id]?.at || 0; }
  ids() { return Object.keys(this._load()); }

  // Keep `img` for `id`. False when it is not a picture we accept, or came too soon after the last.
  // `force`: the host's own picture (taken when its view closes) skips the minimum gap.
  put(id, img, { force = false } = {}) {
    if (typeof id !== 'string' || !id || !validShotImage(img)) return false;
    const o = { ...this._load() };
    const t = this.now();
    if (!force && o[id] && t - o[id].at < SHOT_MIN_GAP_MS) return false;
    if (o[id]?.img === img) { o[id] = { img, at: t }; this._save(o); return false; }   // unchanged
    o[id] = { img, at: t };
    const ids = Object.keys(o).sort((a, b) => o[b].at - o[a].at);
    for (const x of ids.slice(this.keep)) delete o[x];
    // A full store: let the oldest go until it fits (the newest always stays).
    while (!this._save(o) && Object.keys(o).length > 1) {
      const oldest = Object.keys(o).filter((x) => x !== id).sort((a, b) => o[a].at - o[b].at)[0];
      delete o[oldest];
    }
    this._emit();
    return true;
  }

  remove(id) {
    const o = { ...this._load() };
    if (!(id in o)) return false;
    delete o[id];
    this._save(o);
    this._emit();
    return true;
  }

  // Forget every picture whose instance is not in `liveIds` (bare ids).
  prune(liveIds) {
    const live = new Set(liveIds);
    let n = 0;
    for (const id of this.ids()) if (!live.has(id) && this.remove(id)) n++;
    return n;
  }
}

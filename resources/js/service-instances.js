// The instances of services (item 292, step 2): a registered service (name, port, public/private;
// services.js) is what makes a view, and an instance is one open view of it, the way a tmux window
// is made by a command. Two instances of one service are independent: each has its own id, name,
// address and place in the order.
//
// An instance is { id, service, name, path, order }:
//   id       'svcinst:<16 hex>' as an item id (view-item.js); minted once from crypto.getRandomValues
//            and never reused (a closed id stays recorded as closed, so it cannot come back)
//   service  the registered service's name
//   name     this instance's own label (default the service's name, then "Name 2", "Name 3"…)
//   path     where it is now (its address on the service's origin), so a reload brings it back there
//   order    its place among the instances (sidebar list order)
//
// Kept in the shared common state (state-store.js commonStore, the section INSTANCES_SECTION, keyed
// by the bare id), so every browser on this machine lists the same instances, like tmux windows. A
// closed instance's key holds null (a patch cannot remove a key). The settings-file move (item 288)
// is a later step. DOM-free: `store` needs only section() / patchSection() / subscribe().
// `node --test` loads it.

export const INSTANCES_SECTION = 'svcInstances';
export const INSTANCE_NAME_MAX = 60;
export const INSTANCE_PREFIX = 'svcinst:';

// What a typed name becomes: control characters and white-space runs one space, trimmed, bounded.
export function cleanInstanceName(s) {
  // eslint-disable-next-line no-control-regex
  const t = String(s ?? '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return [...t].slice(0, INSTANCE_NAME_MAX).join('').trim();
}

// The default label: the service's name when no live instance of it has it, else "Name 2", "Name 3"…
export function defaultInstanceName(service, takenNames) {
  const taken = takenNames instanceof Set ? takenNames : new Set(takenNames || []);
  if (!taken.has(service)) return service;
  for (let n = 2; ; n++) if (!taken.has(`${service} ${n}`)) return `${service} ${n}`;
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

// A fresh bare id (16 hex) not in `taken` (the ids ever used, closed ones too). `rand(bytes)` fills
// and returns a Uint8Array; the default is crypto.getRandomValues.
export function mintInstanceId(taken = new Set(), rand = null) {
  const fill = rand || ((a) => globalThis.crypto.getRandomValues(a));
  for (let i = 0; i < 16; i++) {
    const id = hex(fill(new Uint8Array(8)));
    if (!taken.has(id)) return id;
  }
  throw new Error('could not mint an instance id');
}

export const instanceItemId = (bare) => `${INSTANCE_PREFIX}${bare}`;
export const bareInstanceId = (id) => (typeof id === 'string' && id.startsWith(INSTANCE_PREFIX) ? id.slice(INSTANCE_PREFIX.length) : '');

const cleanPath = (p) => {
  const s = typeof p === 'string' ? p : '';
  return s.startsWith('/') && s.length <= 4000 ? s : '/';
};

const valid = (e) => !!e && typeof e === 'object' && typeof e.service === 'string' && e.service
  && typeof e.name === 'string' && !!e.name;

// `ids` (bare, in list order) with `id` moved into insertion gap `gap` (0..ids.length, measured
// against the list as it stood): the new order, or null when it would not move.
export function reorderIds(ids, id, gap) {
  const from = ids.indexOf(id);
  if (from < 0) return null;
  const g = Math.max(0, Math.min(ids.length, Math.trunc(Number(gap))));
  if (g === from || g === from + 1) return null;
  const out = ids.filter((x) => x !== id);
  out.splice(g > from ? g - 1 : g, 0, id);
  return out;
}

export class ServiceInstances {
  constructor(store, { rand = null } = {}) {
    this.store = store;
    this._rand = rand;
  }

  _raw() { return this.store.section(INSTANCES_SECTION); }

  // The live instances in list order: [{ id (bare), service, name, path, order }].
  all() {
    const out = [];
    for (const [id, e] of Object.entries(this._raw())) {
      if (!valid(e)) continue;
      out.push({ id, service: e.service, name: e.name, path: cleanPath(e.path), order: Number(e.order) || 0 });
    }
    return out.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  }

  get(id) { return this.all().find((i) => i.id === id) || null; }
  has(id) { return valid(this._raw()[id]); }
  byService(service) { return this.all().filter((i) => i.service === service); }
  get size() { return this.all().length; }

  subscribe(fn) { return this.store.subscribe(fn); }

  _write(partial) { return this.store.patchSection(INSTANCES_SECTION, partial) === true; }

  // A new instance of `service`. Returns it, or null when the store refused the write.
  create(service, { name = '', path = '/' } = {}) {
    const live = this.all();
    const id = mintInstanceId(new Set(Object.keys(this._raw())), this._rand);
    const own = new Set(live.filter((i) => i.service === service).map((i) => i.name));
    const label = cleanInstanceName(name) || defaultInstanceName(service, own);
    const order = live.length ? Math.max(...live.map((i) => i.order)) + 1 : 0;
    const e = { service, name: label, path: cleanPath(path), order };
    return this._write({ [id]: e }) ? { id, ...e } : null;
  }

  // Only this instance's name; empty restores the default. False when it is not an instance.
  rename(id, name) {
    const cur = this.get(id);
    if (!cur) return false;
    const own = new Set(this.byService(cur.service).filter((i) => i.id !== id).map((i) => i.name));
    const label = cleanInstanceName(name) || defaultInstanceName(cur.service, own);
    if (label === cur.name) return true;
    return this._write({ [id]: { service: cur.service, name: label, path: cur.path, order: cur.order } });
  }

  setPath(id, path) {
    const cur = this.get(id);
    if (!cur) return false;
    const p = cleanPath(path);
    if (p === cur.path) return true;
    return this._write({ [id]: { service: cur.service, name: cur.name, path: p, order: cur.order } });
  }

  // Move `id` into insertion gap `gap` of the list (reorderIds). False when nothing moved.
  move(id, gap) {
    const list = this.all();
    const next = reorderIds(list.map((i) => i.id), id, gap);
    if (!next) return false;
    const patch = {};
    next.forEach((nid, k) => {
      const cur = list.find((i) => i.id === nid);
      if (cur.order !== k) patch[nid] = { service: cur.service, name: cur.name, path: cur.path, order: k };
    });
    return Object.keys(patch).length ? this._write(patch) : false;
  }

  // Close one instance (the view only; the service runs on). True when it was open.
  close(id) {
    if (!this.has(id)) return false;
    return this._write({ [id]: null });
  }

  // A service left the configuration: its instances close. Returns the bare ids closed.
  closeService(service) {
    const ids = this.byService(service).map((i) => i.id);
    if (ids.length) this._write(Object.fromEntries(ids.map((id) => [id, null])));
    return ids;
  }

  // Number of live instances of `service`.
  count(service) { return this.byService(service).length; }
}

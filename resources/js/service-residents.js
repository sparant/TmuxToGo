// The services a person has open (item 292, step 1). An opened service stays resident until
// it is explicitly closed: showing another item in its region hides it, and showing it again
// brings back the same frame (same address, same ◀ ▶ history, same scroll, no reload).
//
// This is the one place that owns them. Keyed by service name for now (later by instance id).
// DOM-free: an entry is whatever the caller's `create` returns (the services code keeps its
// frame element and history on it); the registry only tracks which are open and which are
// shown where (`place`: the region/unit showing it). Memory: no cap beyond what is open.
// `node --test` loads it.

export class ResidentServices {
  constructor() {
    this.map = new Map();
  }

  get size() { return this.map.size; }
  names() { return [...this.map.keys()]; }
  has(name) { return this.map.has(name); }
  get(name) { return this.map.get(name) || null; }
  entries() { return [...this.map.values()]; }

  // The resident for `name`, made by `create()` the first time only. Never replaced: the
  // same object comes back until close().
  open(name, create) {
    let e = this.map.get(name);
    if (!e) {
      e = create();
      e.name = name;
      e.shown = false;
      e.place = null;
      this.map.set(name, e);
    }
    return e;
  }

  // Show `name` in `place`. A resident already shown there is hidden (it stays open).
  // Returns the entries hidden by this call.
  show(name, place) {
    const e = this.map.get(name);
    if (!e) return [];
    const hidden = this.hideIn(place, name);
    e.shown = true;
    e.place = place;
    return hidden;
  }

  hide(name) {
    const e = this.map.get(name);
    if (!e || !e.shown) return false;
    e.shown = false;
    return true;
  }

  // Hide whatever is shown in `place` (except `keep`); returns the entries hidden.
  hideIn(place, keep = null) {
    const out = [];
    for (const e of this.map.values()) {
      if (e.shown && e.place === place && e.name !== keep) { e.shown = false; out.push(e); }
    }
    return out;
  }

  shownIn(place) {
    for (const e of this.map.values()) if (e.shown && e.place === place) return e;
    return null;
  }

  // Explicit close: the entry leaves the registry (caller removes its frame); returns it.
  close(name) {
    const e = this.map.get(name);
    if (!e) return null;
    this.map.delete(name);
    e.shown = false;
    e.place = null;
    return e;
  }

  // A service left the configuration: every resident whose name `has(name)` denies closes.
  closeMissing(has) {
    const out = [];
    for (const name of this.names()) if (!has(name)) out.push(this.close(name));
    return out;
  }
}

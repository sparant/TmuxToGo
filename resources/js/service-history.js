// A service tab's own history (item 289): the addresses its frame has shown and where the
// person is among them. The frame is another origin, so its history object is out of reach
// and the top window's history also holds the app's own entries; this list is fed by what
// the launcher saw the frame load (see service-address.js) and drives ◀ / ▶.
//
// DOM-free: `node --test` loads it.
import { keepFragment } from './service-address.js';

export class AddressHistory {
  constructor() {
    this.entries = [];
    this.index = -1;
    this.pending = null; // the index a navigation we started should land on
  }

  get current() { return this.index >= 0 ? this.entries[this.index] : null; }
  get canBack() { return this.index > 0; }
  get canForward() { return this.index >= 0 && this.index < this.entries.length - 1; }

  // The frame loaded and the launcher says it is at `path` (null: unknown, e.g. a public
  // service). A load we started (◀ ▶ or a typed address) lands on its target: the index
  // stays and the entry takes the address actually reached (a redirect). Any other load is
  // a new address: forward entries go, the address is appended. The same address again
  // (a reload) changes nothing.
  //
  // The launcher's path never has the #fragment (a request does not carry it): the address we
  // sent the frame to (the target entry, or `asked` for a load we started otherwise: a restore,
  // a reconnect) keeps its fragment when the launcher names the same page (item 325).
  loaded(path, asked = null) {
    const target = this.pending;
    this.pending = null;
    if (typeof path !== 'string') return null;
    if (target !== null && target >= 0 && target < this.entries.length) {
      path = keepFragment(path, this.entries[target]);
      this.index = target;
      this.entries[target] = path;
      return path;
    }
    path = keepFragment(path, asked);
    if (path === this.current) return path;
    this._push(path);
    return path;
  }

  // The frame said where it is (item 298, the fix-links script): 'load' a new document,
  // 'push' / 'replace' an in-page change, 'pop' the frame moved in its own history.
  moved(path, how) {
    if (typeof path !== 'string') return;
    if (how === 'load' || this.pending !== null) { this.loaded(path); return; }
    if (path === this.current) return;
    if (how === 'replace' && this.index >= 0) this.entries[this.index] = path;
    else if (how === 'pop' && this.entries[this.index - 1] === path) this.index -= 1;
    else if (how === 'pop' && this.entries[this.index + 1] === path) this.index += 1;
    else this._push(path);
  }

  // A typed address (or any navigation we start to a new place): appended now, and the next
  // load lands on it.
  go(path) {
    this._push(path);
    this.pending = this.index;
  }

  // The path ◀ / ▶ should navigate to, or null at an end. The next load lands there.
  back() { return this._move(this.index - 1); }
  forward() { return this._move(this.index + 1); }

  _move(i) {
    if (i < 0 || i >= this.entries.length) return null;
    this.index = i;
    this.pending = i;
    return this.entries[i];
  }

  _push(path) {
    this.entries.length = this.index + 1;
    this.entries.push(path);
    this.index = this.entries.length - 1;
  }
}

// When to tell tmux a region's new size.
//
// The ResizeObserver fires on every frame while a split divider or the browser
// window is dragged, and each frame used to send a ResizeTerminal: 30 to 70 in
// under a second per region. Every one makes tmux resize the window and the
// program in it redraw, so a single drag cost hundreds of KB of redraws nobody
// saw (the launcher's --traffic-log showed bursts of ws:resize 15-30ms apart).
//
// xterm is still refitted at once, so the region tracks the mouse. tmux is told
// once the size has held still for settleMs, at most maxWaitMs after the drag
// began (so a long drag still updates every half second), and not at all when
// the columns and rows come back to what tmux already has.
//
// Order still holds. Anything else sent on the socket first flushes a size that
// is waiting (flush), so tmux has the new size before the keystroke typed after
// it, and before a scrollback reader's request — the server takes a reader's
// snapshot only once tmux holds the connection's last size (webtty/reader.go
// awaitClientSize), which only works if that size was sent first.
//
// Dependency-free, with the timers injectable, so it is unit-tested under node
// (test/resize-settle.test.mjs).

export const RESIZE_SETTLE_MS = 100;
export const RESIZE_MAX_WAIT_MS = 500;

export class ResizeSettle {
  // dims() is the size now, {columns, rows}; send(dims) tells tmux.
  constructor(dims, send, {
    settleMs = RESIZE_SETTLE_MS, maxWaitMs = RESIZE_MAX_WAIT_MS,
    setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (t) => clearTimeout(t), now = () => Date.now(),
  } = {}) {
    Object.assign(this, { dims, send, settleMs, maxWaitMs, setTimer, clearTimer, now });
    this.timer = null;
    this.since = 0;    // when the waiting size first changed; 0 when nothing waits
    this.sentKey = ''; // the size tmux was last told on this socket
  }

  // The region changed size: tell tmux once it settles.
  changed() {
    const t = this.now();
    if (!this.since) this.since = t;
    if (this.timer !== null) this.clearTimer(this.timer);
    const wait = Math.max(0, Math.min(this.settleMs, this.since + this.maxWaitMs - t));
    this.timer = this.setTimer(() => this.flush(), wait);
  }

  // Send a waiting size now, unless tmux already has it.
  flush() {
    if (!this.since) return;
    this._clear();
    const d = this.dims();
    if (key(d) !== this.sentKey) this.send(d);
  }

  // A size was sent some other way (a new socket, a font change): it is what
  // tmux has, and nothing waits any more.
  sent(d) {
    this._clear();
    this.sentKey = key(d);
  }

  // The socket went away; the next one has been told nothing.
  reset() {
    this._clear();
    this.sentKey = '';
  }

  _clear() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.since = 0;
  }
}

const key = (d) => `${d.columns}x${d.rows}`;

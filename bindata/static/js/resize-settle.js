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
// Degenerate sizes are never sent. A page whose box collapses for a moment (a host
// app's web view kept off screen, a hidden or detached frame) fits xterm to its
// minimum, 2x1; tmux told that resized the window for every client, and a shell's
// lines rewrapped at two columns. saneSize says which sizes are real; TerminalUnit
// neither fits xterm to nor sends anything smaller.
//
// A size that came back to what tmux has still needs a repaint when xterm went
// through another size in between: xterm resized its own buffer (cut it to a few
// rows) while tmux, never told, sent no redraw, and the screen stayed garbled until
// something else repainted it (the iPhone app's kept connections, 2026-11-16). flush
// asks for `repaint` then (TmuxRefresh, refresh-client on this connection's client).
//
// Dependency-free, with the timers injectable, so it is unit-tested under node
// (test/resize-settle.test.mjs).

export const RESIZE_SETTLE_MS = 100;
export const RESIZE_MAX_WAIT_MS = 500;
// The smallest terminal ever sent to tmux (or fitted): below this the box has
// collapsed, it is not a size anybody reads a terminal at.
export const MIN_COLS = 10;
export const MIN_ROWS = 3;

// {columns, rows} is a size worth fitting and sending.
export function saneSize(d) {
  return !!d && Number.isFinite(d.columns) && Number.isFinite(d.rows)
    && d.columns >= MIN_COLS && d.rows >= MIN_ROWS;
}

export class ResizeSettle {
  // dims() is the size now, {columns, rows}; send(dims) tells tmux; repaint() asks
  // tmux to redraw this client at the size it has.
  constructor(dims, send, {
    settleMs = RESIZE_SETTLE_MS, maxWaitMs = RESIZE_MAX_WAIT_MS, repaint = null,
    setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (t) => clearTimeout(t), now = () => Date.now(),
  } = {}) {
    Object.assign(this, { dims, send, repaint, settleMs, maxWaitMs, setTimer, clearTimer, now });
    this.timer = null;
    this.since = 0;    // when the waiting size first changed; 0 when nothing waits
    this.sentKey = ''; // the size tmux was last told on this socket
    this.wandered = false; // xterm was at another size than sentKey since the last send
  }

  // The region changed size: tell tmux once it settles.
  changed() {
    const t = this.now();
    if (!this.since) this.since = t;
    if (this.sentKey && key(this.dims()) !== this.sentKey) this.wandered = true;
    if (this.timer !== null) this.clearTimer(this.timer);
    const wait = Math.max(0, Math.min(this.settleMs, this.since + this.maxWaitMs - t));
    this.timer = this.setTimer(() => this.flush(), wait);
  }

  // Send a waiting size now, unless tmux already has it.
  flush() {
    if (!this.since) return;
    const wandered = this.wandered;
    this._clear();
    const d = this.dims();
    if (!saneSize(d)) return;
    if (key(d) !== this.sentKey) this.send(d);
    else if (wandered) this.repaint?.();
  }

  // The view may be showing something other than tmux's screen (the page was hidden,
  // the host says it showed the view again): send the size if tmux has another one
  // (a resize redraws), else ask for a repaint. 'resize', 'repaint', or 'none' for a
  // degenerate size.
  repair() {
    this._clear();
    const d = this.dims();
    if (!saneSize(d)) return 'none';
    if (key(d) !== this.sentKey) { this.send(d); return 'resize'; }
    this.repaint?.();
    return 'repaint';
  }

  // The size tmux should have now (the first view applied after a hold, size-hold.js; the page's
  // `ready`; a landing's end): sent if tmux was last told another one, nothing otherwise (no
  // repaint: nothing says the screen is stale). 'resize' or 'none'.
  ensure() {
    this._clear();
    const d = this.dims();
    if (!saneSize(d) || key(d) === this.sentKey) return 'none';
    this.send(d);
    return 'resize';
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
    this.wandered = false;
  }
}

const key = (d) => `${d.columns}x${d.rows}`;

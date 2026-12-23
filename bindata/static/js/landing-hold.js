// LandingHold — a terminal is not shown while it is on its way to the window it should
// show (item 190, user 2026-11-26: "The terminal we expect to come up should be the only one
// that comes up").
//
// THE DETOUR THIS STOPS. Every connect (a page load, a socket's reconnect) attaches a tmux
// client, and a fresh attach shows its session's CURRENT window: for the primary view the
// shared base session's, which another client may have moved; for a split region or the
// other terminal, its group's. The view this terminal should show (a saved view, a
// reconnect's remembered one, a split's start window, a view's landing) is only put back by
// the select-window / switch-client the page sends once the first layout says where the
// attach parked. Until that landed, the parked window was painted — and on a page load the
// loading screen (and with it the app's cover, which ends on the page's `ready`) went on that
// first output. So a return visited one or more other windows before it settled.
//
// THE RULE. The server sends a connection's first layout BEFORE any of its output
// (webtty.go sendInitializeMessage runs before the pty is read), so the first layout of a
// socket always says, before anything is painted, whether the terminal must move:
//   • not moving (the attach parked it on its view): nothing is held;
//   • moving: the terminal's screen is hidden (the page's loading screen stays, for the
//     primary) until a layout shows the target, or — a landing that cannot complete (the
//     window went meanwhile) — until the Pong of a Ping sent after the last landing command
//     (the server answers every tmux command with a layout, in order, before that Pong).
// Events only, no timers. Output before any layout means a server without tmux: nothing is
// ever held. A later navigation by the person is never held: only a socket's first landing.
// The terminal's size waits for the same decision (sizeMayGo).
//
// A HOLD OUTLIVES ITS SOCKET. A socket can die while its terminal is held (the hop sent, its
// layout never came: a phone suspended mid-landing, a cellular drop). The screen stays hidden,
// and the next socket's first layout decides as ever: moving holds on; not moving (or output
// with no layout) shows it. Before 2026-12-21 a held screen whose next socket did not move was
// never shown again: the terminal stayed hidden and the host's state.landing true for good (the
// phone's landing cover over a live terminal for minutes, until a reload).
//
// Pure (no DOM) so `node --test` pins it; terminal-unit.js does the hiding.

// Is a terminal on its way to another view? The view it is going to is the claim the page
// set when it sent the landing (TerminalUnit _targetWindowId / _targetSession).
export function landingPending({ activeWindowId = null, session = '', targetWindowId = null, targetSession = null } = {}) {
  if (targetWindowId && targetWindowId !== activeWindowId) return true;
  if (targetSession && targetSession !== session) return true;
  return false;
}

export class LandingHold {
  constructor() {
    this.phase = 'idle';    // 'idle' | 'await' (socket open, no layout yet) | 'landing'
    this.held = false;      // the screen is hidden (from a 'hold' to its 'release', across sockets)
    this.outputSeen = false;
    this._expect = 0;       // the Pong count that ends a landing that cannot complete
  }

  // The terminal's screen is hidden.
  get hidden() { return this.held; }

  // May tmux hear this terminal's size now? Not while a socket's first layout is still to
  // decide, nor while its landing is held: under window-size latest a size resizes (and
  // rewraps the whole history of) the window the client shows, and until then that is the
  // parked window, one the person never sees and is about to leave. The size goes once the
  // first layout says the terminal is not moving, at the release, or on output with no
  // layout (a server without tmux).
  get sizeMayGo() { return this.phase !== 'await' && !this.held; }

  // A socket opened: its first layout decides (a screen still held from the last socket stays
  // hidden until then).
  opened() {
    this.phase = 'await';
    this.outputSeen = false;
    this._expect = 0;
  }

  // Output arrived. Before any layout: no tmux on this server, never held.
  // -> 'release' when a screen held from an earlier socket must show now, else null.
  output() {
    this.outputSeen = true;
    if (this.phase !== 'await') return null;
    this.phase = 'idle';
    return this.held ? this._release() : null;
  }

  // A layout was handled (the owner made its landing decisions on it).
  // -> 'hold' (hide now), 'release' (show now), or null (no change).
  layout({ pending = false } = {}) {
    if (this.phase === 'await') {
      if (pending) { this.phase = 'landing'; this.held = true; return 'hold'; }
      this.phase = 'idle';
      return this.held ? this._release() : null;
    }
    if (this.phase === 'landing' && !pending) return this._release();
    return null;
  }

  // A landing command went down while landing, followed by a Ping, the `pingIndex`-th sent on
  // this socket. Its Pong is the latest a layout answering the command can come.
  armed(pingIndex) {
    if (this.phase === 'landing') this._expect = pingIndex;
  }

  // The `pongIndex`-th Pong on this socket arrived.
  pong(pongIndex) {
    if (this.phase === 'landing' && this._expect > 0 && pongIndex >= this._expect) return this._release();
    return null;
  }

  _release() {
    this.phase = 'idle';
    this.held = false;
    this._expect = 0;
    return 'release';
  }
}

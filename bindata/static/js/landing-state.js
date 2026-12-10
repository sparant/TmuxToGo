// LandingState — one honest boolean for a host: "this terminal is still on its way to the
// view it will show" (bridge feature `landing`, state.landing; tmuxtogo-ios item 319).
//
// WHY. After a socket drop (a phone app coming back to the foreground) the page paints the
// base session's current window first and then hops / selects back to the view the person
// left (TerminalUnit._rememberOrRestore, planReconnectLanding). state.mainWindow names the
// TARGET during that stretch, so a host cannot tell what is drawn. `landing` says: do not
// trust what is drawn yet.
//
// THE RULE. landing is true from the moment a socket closes or a reconnect begins (begin) and
// stays true until the view is SETTLED, then false; it is a latch (a settled view going quiet
// again later is not a landing). Settled is all of:
//   1. the socket has opened and delivered its first layout (or, on a server without tmux,
//      its first output): phase 'live';
//   2. no landing move of ours is in flight: the goal { window, session } the reconnect plan
//      (or the view return's re-pick) asked for has been reached;
//   3. the owner says it is quiet (`quiet` of landing()): the layout shows no hop or select
//      in flight (reconnectReturnPending false), the landing hold has shown the screen, the
//      view-return check has run, and the prose layer has no paint pending for what is shown.
// EXIT PATHS, so that every landing ends with events only (no timers):
//   - nothing to restore (the plan has no hop and no select): there is no goal;
//   - the window is gone from the layout of the session it was asked in, or the session is
//     gone from the session list: that half of the goal is dropped (layout());
//   - the select or the hop was refused: TmuxError drops the goal (refused());
//   - a landing command that never gets its layout: the Pong of a Ping sent after the command
//     comes after every layout the server owes for it, so it drops the goal (pong());
//   - the person moves the view meanwhile (a pick, a step): settled at once (moved());
//   - the socket closes again: the goal is dropped and landing stays true until the next
//     settle (begin());
//   - the unit is destroyed (dispose()).
// Pure (no DOM) so `node --test` pins it.
export class LandingState {
  constructor() {
    this.active = false;
    this.phase = 'idle';   // 'idle' | 'down' (closed or opening) | 'await' (open, no layout yet) | 'live'
    this.goal = null;      // { window, session } still to be shown, or null
    this._expect = 0;      // the Pong count that ends a goal that cannot complete
  }

  // A socket closed, or a reconnect begins.
  begin() {
    this.active = true;
    this.phase = 'down';
    this.goal = null;
    this._expect = 0;
  }

  // A socket opened. Only a landing in progress cares (a first connect is not one).
  opened() {
    if (this.active) this.phase = 'await';
  }

  // Output arrived before any layout: no tmux on this server, nothing will land.
  output() {
    if (this.active && this.phase === 'await') this.phase = 'live';
  }

  // The plan of the reconnect (or the re-pick of a view return) sent a landing: it goes to
  // `window` in `session` (either may be null). `ping` is the index of the Ping sent after it.
  expect({ window = null, session = null } = {}, ping = 0) {
    if (!this.active || this.phase === 'down') return;
    if (!window && !session) return;
    this.goal = { window: window || null, session: session || null };
    this._expect = ping;
  }

  // A layout was handled: { active (window id), session (logical), windows (ids of the pane's
  // own list), sessions (names) }.
  layout({ active = null, session = '', windows = [], sessions = [] } = {}) {
    if (!this.active || this.phase === 'down') return;
    this.phase = 'live';
    const g = this.goal;
    if (!g) return;
    const inSession = !g.session || session === g.session;
    // Window gone: judged only in the layout of the session it was asked in (an intermediate
    // layout of the other session does not list it yet). An empty list says nothing.
    if (g.window && inSession && windows.length && !windows.includes(g.window)) g.window = null;
    // Session gone: an empty list says nothing.
    // (the window was asked in that session, so it goes with it).
    if (g.session && sessions.length && !sessions.includes(g.session)) { g.session = null; g.window = null; }
    const sessionOk = !g.session || session === g.session;
    const windowOk = !g.window || active === g.window;
    if ((sessionOk && windowOk) || (!g.window && !g.session)) this.goal = null;
  }

  // The `index`-th Pong of this socket arrived.
  pong(index = 0) {
    if (this.goal && this._expect > 0 && index >= this._expect) this.goal = null;
  }

  // The server refused a command (TmuxError).
  refused() {
    this.goal = null;
  }

  // The person moved the view: settled. Not while the socket is down (nothing can move then).
  moved() {
    if (this.active && this.phase !== 'down') { this.goal = null; this.active = false; this.phase = 'idle'; }
  }

  dispose() {
    this.active = false;
    this.phase = 'idle';
    this.goal = null;
  }

  // The honest boolean. `quiet`: the owner's checks of (3). Latches false once settled.
  landing({ quiet = true } = {}) {
    if (!this.active) return false;
    if (this.phase === 'live' && !this.goal && quiet) {
      this.active = false;
      this.phase = 'idle';
      return false;
    }
    return true;
  }
}

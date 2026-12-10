// Driven mode (plan-connection-ladder.md phase 3): a HOSTED page whose host runs the connection
// ladder does not recover its own sockets. The host says so in its init object
// (`__tmuxToGoHostInit.driven === true`); from then on a closed socket stays closed and is
// reported (`socketClosed`), the page's own recovery (page-recovery.js, the one bounded back-off a
// page runs for itself when nothing drives it) never starts, and the host's `reconnect(runId)`
// reopens the sockets. Never set without a host handler.
//
// Kept apart from host-bridge.js so the view/intents work (item 102) merges mechanically.
let driven = false;
const closedListeners = new Set();

export function setDriven(on) { driven = on === true; }
export function isDriven() { return driven; }

// Launcher-owned (launcher-link.js): the desktop launcher's ladder recovers this page's sockets
// (its rung 4), so the page keeps no recovery of its own and reports closes up its launcher
// socket instead. Set and cleared by launcher-link.js only, on the named owner changes.
let launcherOwned = false;
export function setLauncherOwned(on) { launcherOwned = on === true; }
export function isLauncherOwned() { return launcherOwned; }
// True when something else (the host app, or the launcher) recovers the sockets: the page's own
// bounded recovery (page-recovery.js) stands down.
export function standsDown() { return driven || launcherOwned; }

// Listeners hear every socket that closed while driven (the bridge posts `socketClosed`).
export function onSocketClosed(fn) {
  closedListeners.add(fn);
  return () => closedListeners.delete(fn);
}
export function notifySocketClosed(unit, detail = {}) {
  for (const fn of [...closedListeners]) {
    try { fn(unit, detail); } catch { /* a listener must not break the socket's close */ }
  }
}

// Keys typed while a socket is down (every mode): kept and sent once it opens, each sent
// at most once. tmux is the source of truth, so a sent key is never replayed. Bounded: the
// oldest go first.
//
// A terminal reply (`reply: true`: xterm's answer to a query from the server, a device
// attributes, status or colour report, not a key) is never kept: one made while no socket is
// open answers a tmux client that is gone (its query was still in xterm's write buffer when the
// host's reconnect reopened the socket). Sent on the new socket, it reached the new client
// ahead of that client's own reply, so tmux took the stale one and passed its own reply to the
// shell as typed keys ("0;276;0c" before the next command, iPhone w4-full-ui).
export const OUTBOX_MAX = 256;
export function createOutbox(max = OUTBOX_MAX) {
  const q = [];
  return {
    get size() { return q.length; },
    // Returns whether the payload was kept (a reply is not).
    push(payload, { reply = false } = {}) {
      if (reply) return false;
      q.push(payload);
      while (q.length > max) q.shift();
      return true;
    },
    // Hand every kept payload to `send(payload)` in order, removing each before it is sent; stop
    // (keeping the rest) when send returns false.
    flush(send) {
      let n = 0;
      while (q.length) {
        const p = q.shift();
        if (send(p) === false) { q.unshift(p); break; }
        n++;
      }
      return n;
    },
    clear() { q.length = 0; },
  };
}

// Driven mode (plan-connection-ladder.md phase 3): a HOSTED page whose host runs the connection
// ladder does not recover its own sockets. The host says so in its init object
// (`__webtmuxHostInit.driven === true`); from then on a closed socket stays closed and is
// reported (`socketClosed`), the page's own reconnect timers and bursts (retry timer, network
// and wake bursts) and reviveAction stand down, and the host's `reconnect(runId)` reopens the
// sockets. Never set without a host handler: the desktop page is unchanged.
//
// Kept apart from host-bridge.js so the view/intents work (item 102) merges mechanically.
let driven = false;
const closedListeners = new Set();

export function setDriven(on) { driven = on === true; }
export function isDriven() { return driven; }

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

// Keys typed while a socket is down (driven mode only): kept and sent once it opens, each sent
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

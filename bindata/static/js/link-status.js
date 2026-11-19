// LinkStatus — the page's connection state in the three colours, and what a region's
// socket needs when a host says its tunnel is back.
//
// link-health.js judges ONE open socket (live / slow / lost). This adds the part it does
// not see: a socket that is CLOSED and being retried, or opening, is "reconnecting" — the
// page is working on it, and the right thing to show is orange and moving, not the red of
// a link nobody is retrying. Red is kept for what needs the person: a mute socket (open,
// not answering, retried by nobody), a closed one with no retry, or no network at all.
//
//   green  — every region is connected and answering (`live`)
//   orange — a region is opening or retrying its socket (`reconnecting`, drawn pulsing),
//            or has been asked something and not answered yet (`slow`, drawn steady)
//   red    — a region is lost and nothing is retrying it (`lost`)
//
// Pure on purpose (no DOM, no timers, no clock of its own): test/link-status.test.mjs.

export const LIVE = 'live';
export const SLOW = 'slow';
export const RECONNECTING = 'reconnecting';
export const LOST = 'lost';

// The host bridge's `reconnect` (a host whose tunnel just came back): a socket still
// CONNECTING after this long is abandoned and opened again — it went to a tunnel that
// has since been replaced and may never be answered or refused.
export const STUCK_CONNECTING_MS = 3000;
// …and an OPEN socket is pinged; one that has not answered within this long is closed
// and opened again. A socket the tunnel's restart left open but dead is otherwise
// "mute" for good (link-health.js: nobody retries a mute socket).
export const REVIVE_PROBE_MS = 2500;

// One region's facts, as TerminalUnit.linkFacts() reports them:
//   connected  — its socket is OPEN
//   connecting — its socket is CONNECTING
//   wasClosed  — it has lost a socket before (latched)
//   retrying   — a retry is scheduled or under way
//   state      — link-health's verdict for an open socket: live / slow / lost
//   mute       — open, online, and not answering
// Returns this region's colour-state.
export function regionStatus(f) {
  if (!f) return LIVE;
  if (f.connected) {
    if (f.state === LOST) return LOST;        // mute, or the browser says offline
    return f.state === SLOW ? SLOW : LIVE;
  }
  if (f.connecting || f.retrying) return RECONNECTING;
  // Closed, and nothing will try again (a server without --reconnect, a destroyed
  // socket): lost. Never opened and not opening yet: nothing to say.
  return f.wasClosed ? LOST : LIVE;
}

// The whole page: the worst region wins, red over orange over green, so one region
// holding a photograph is worth the whole indicator saying so. `slow` ranks under
// `reconnecting`: "working on it" says more than "late". The counts are for the words.
//   state   — live / slow / reconnecting / lost (what the indicator draws)
//   link    — live / slow / lost: the host bridge's `link` field as it always was
//             (closed or mute → lost), so a host from before `reconnecting` reads the same
//   closed  — regions with a closed socket (retrying or not)
//   retrying, mute, slow, dead — regions in each state (dead: closed, no retry)
export function linkSummary(facts) {
  let closed = 0, retrying = 0, mute = 0, slow = 0, dead = 0, offline = 0;
  for (const f of facts || []) {
    const s = regionStatus(f);
    if (f && !f.connected && f.wasClosed) closed++;
    if (s === RECONNECTING) retrying++;
    else if (s === SLOW) slow++;
    else if (s === LOST) {
      if (f.connected) { if (f.mute) mute++; else offline++; } else dead++;
    }
  }
  const lost = mute + dead + offline;
  const state = lost ? LOST : retrying ? RECONNECTING : slow ? SLOW : LIVE;
  const link = closed + mute + offline + retrying > 0 ? LOST : slow ? SLOW : LIVE;
  return { state, link, closed, retrying, mute, slow, dead, offline };
}

// What a region does when the host says the tunnel is back (bridge `reconnect`):
//   'none'    — nothing to do (destroyed)
//   'retry'   — no socket, or a closed one: open one now, fast retries after
//   'restart' — abandon the socket and open a new one now
//   'wait'    — CONNECTING, not for long yet: look again at STUCK_CONNECTING_MS
//   'probe'   — OPEN: ping, and restart if no Pong within REVIVE_PROBE_MS
// readyState: the WebSocket's (0 CONNECTING, 1 OPEN, 2 CLOSING, 3 CLOSED), or null.
export function reviveAction({ destroyed = false, readyState = null, connectingFor = 0, mute = false } = {}) {
  if (destroyed) return 'none';
  if (readyState === 1) return mute ? 'restart' : 'probe';
  if (readyState === 0) return connectingFor >= STUCK_CONNECTING_MS ? 'restart' : 'wait';
  return 'retry';
}

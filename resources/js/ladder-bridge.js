// The page's side of the connection ladder (plan-connection-ladder.md phase 3): the host asks,
// the page answers, every answer tagged with the run id the host gave. Pure over its
// dependencies, so test/ladder-bridge.test.mjs runs it with fake units.
//
//   hello(runId)      → { type: 'helloResult', runId, tmuxtogo: true, bridge, docId, driven, sockets }
//   check(runId, ms)  → { type: 'checkResult', runId, ok, sockets: [{ unit, ok, reason?, rttMs? }] }
//                       each OPEN socket pings and answers within its own deadline; a socket not
//                       open fails at once with its reason ('closed', 'connecting', 'none').
//   reconnect(runId, ms) → { type: 'reconnectResult', runId, ok, sockets: [...] }
//                       every socket is reopened now (no timers of the page's own) and the result
//                       says when each is open; a socket that closes while opening fails it. The
//                       document's first reconnect keeps a unit's first socket instead, verified
//                       (it opens, or answers a ping), once (socket-rebuild.js).
//   socketClosed      → { type: 'socketClosed', unit, primary[, mute] } for each socket that closed while driven
//                       (or launcher-owned: the same bridge, posting over the launcher socket instead).
//
// A newer hello/check/reconnect supersedes an older of its kind: the older never answers (the
// host drops a stale run id anyway). The deadlines are the host's operation deadlines passed in
// (`ms`); they are check/rebuild bounds, not recovery timers.
export const DEFAULT_CHECK_MS = 3000;
export const DEFAULT_RECONNECT_MS = 15000;

export function createLadderBridge({
  post, units = () => [], bridgeVersion = 2, docId, driven = () => false, afterReconnect = null,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t),
} = {}) {
  const id = docId || `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const current = { check: null, reconnect: null };
  let rebuilds = 0;
  const label = (u, i) => ({ unit: i, primary: !!u.primary });
  const ms = (v, d) => (Number.isFinite(v) && v > 0 ? v : d);

  // One unit's answer within a deadline: `start(u)` returns a promise of { ok, reason?, rttMs? }.
  const withDeadline = (p, deadline) => new Promise((resolve) => {
    const t = setTimer(() => resolve({ ok: false, reason: 'deadline' }), deadline);
    p.then((r) => { clearTimer(t); resolve(r); }, () => { clearTimer(t); resolve({ ok: false, reason: 'error' }); });
  });

  const run = async (kind, runId, deadline, one, extra) => {
    current[kind] = runId;
    const list = units();
    const sockets = await Promise.all(list.map(async (u, i) => ({ ...label(u, i), ...(await withDeadline(one(u), deadline)) })));
    if (current[kind] !== runId) return null;   // superseded
    const ok = sockets.length > 0 && sockets.every((s) => s.ok);
    const msg = { type: `${kind}Result`, runId, ok, sockets };
    post(msg);
    if (extra) { try { extra(ok); } catch { /* the host's answer is already sent */ } }
    return msg;
  };

  return {
    docId: id,
    hello(runId) {
      post({ type: 'helloResult', runId, tmuxtogo: true, bridge: bridgeVersion, docId: id, driven: !!driven(), sockets: units().length });
      return true;
    },
    check(runId, deadlineMs) {
      run('check', runId, ms(deadlineMs, DEFAULT_CHECK_MS), (u) => (typeof u.pingOnce === 'function'
        ? u.pingOnce(ms(deadlineMs, DEFAULT_CHECK_MS))
        : Promise.resolve({ ok: false, reason: 'none' })));
      return true;
    },
    reconnect(runId, deadlineMs) {
      // The document's first rebuild may keep each unit's first socket, verified (socket-rebuild.js).
      const firstRebuild = rebuilds++ === 0;
      run('reconnect', runId, ms(deadlineMs, DEFAULT_RECONNECT_MS), (u) => (typeof u.reopenNow === 'function'
        ? u.reopenNow({ firstRebuild })
        : Promise.resolve({ ok: false, reason: 'none' })), (ok) => { if (ok && afterReconnect) afterReconnect(); });
      return true;
    },
    // A socket closed while driven (terminal-unit.js via link-driven.js).
    // Over the launcher socket (a second transport) the message also says whether the socket
    // was judged mute (open but not answering) rather than closed.
    socketClosed(unit, detail = {}) {
      const list = units();
      const i = list.indexOf(unit);
      const m = { type: 'socketClosed', unit: i, primary: !!unit?.primary };
      if (detail && detail.mute) m.mute = true;
      post(m);
    },
  };
}

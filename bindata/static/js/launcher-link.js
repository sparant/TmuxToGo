// The page's link to the desktop launcher's connection ladder (plan-desktop-page-recovery-225,
// Lane C; the wire format is README § "Launcher socket").
//
// Through `tmuxtogo-launch` the page can join the launcher's ladder as its rung 4: the page opens
// ONE WebSocket to `<prefix>__launch?t=<token>`. A valid `hello` within the deadline makes the
// owner of recovery `launcher` (page-recovery.js stands down, the ladder checks and rebuilds the
// page's sockets, and the page shows the ladder's state). Anything else (plain tmuxtogo answers
// the upgrade with the index page, so the socket fails; a deadline; a refusal) is `page`: the
// page's own bounded recovery.
//
// Probes happen once at load and on NAMED events only: a page-mode socket opened, the tab
// becoming visible. Never on a timer. The only timer here is the hello deadline: a bound on one
// probe, never a reason to start one. The launcher socket closing means `page` at once.
//
// Pure over its dependencies (WebSocket constructor, timers, effects), so
// test/launcher-link.test.mjs runs it with a fake socket.
export const HELLO_DEADLINE_MS = 1000;
export const OWNER_PAGE = 'page';
export const OWNER_LAUNCHER = 'launcher';

export function validHello(m) {
  return !!m && m.type === 'hello' && m.launcher === 'tmuxtogo-launch'
    && Number.isFinite(m.ladder) && m.ladder >= 1 && typeof m.page === 'string' && m.page !== '';
}

export function launcherUrl(loc, token) {
  if (!token) return null;
  const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${loc.host}${loc.pathname}__launch?t=${encodeURIComponent(token)}`;
}

// Append the `lp=<page id>` marker to a terminal socket's URL while the owner is `launcher`.
export function withLp(url, pageId) {
  if (!pageId) return url;
  return `${url}${url.includes('?') ? '&' : '?'}lp=${encodeURIComponent(pageId)}`;
}

// The ladder's state as words for the link menu. `now` says how long until the next attempt.
// Returns null when there is nothing to say (idle, running). `retrying`: the ladder is working
// on it; `stopped`: nobody is retrying until the person presses Reconnect now.
const RUNG_WORDS = {
  listener: 'Starting the local listener…',
  ssh: 'Signing in…',
  remote: 'Starting TmuxToGo…',
  'page-sockets': 'Reconnecting the page…',
};
export function ladderWords(s, now = 0) {
  if (!s) return null;
  switch (s.phase) {
    case 'checking':
      return { head: 'Checking the connection…', body: 'The launcher is checking the connection.', retrying: true, stopped: false };
    case 'rebuilding': {
      const w = RUNG_WORDS[s.rungName] || 'Reconnecting…';
      return { head: w, body: w, retrying: true, stopped: false };
    }
    case 'backoff': {
      const left = s.at && s.backoffMs ? Math.max(1, Math.ceil((s.at + s.backoffMs - now) / 1000)) : Math.ceil((s.backoffMs || 0) / 1000);
      const n = Math.max(1, s.failures || 1);
      const w = `Reconnecting — attempt ${n}, next in ${left} s`;
      return { head: 'Reconnecting…', body: w, retrying: true, stopped: false };
    }
    case 'stopped':
      return { head: 'Gave up — Reconnect now', body: 'The launcher stopped trying. Reconnect now tries again.', retrying: false, stopped: true };
    default:
      return null;
  }
}

export function createLauncherLink({
  WebSocketCtor, url = () => null, canProbe = () => true,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t), now = () => Date.now(),
  deadlineMs = HELLO_DEADLINE_MS,
  onOwner = () => {}, onState = () => {},
  check = () => {}, reconnect = () => {},
} = {}) {
  let owner = OWNER_PAGE;
  let pageId = null;
  let ws = null;          // the socket being probed, or the launcher socket once hello arrived
  let probing = false;
  let timer = null;
  let lastState = null;

  const setOwner = (o) => { if (o === owner) return; owner = o; onOwner(owner, pageId); };
  const stopTimer = () => { if (timer !== null) { clearTimer(timer); timer = null; } };
  const detach = (sock) => { sock.onopen = null; sock.onmessage = null; sock.onclose = null; sock.onerror = null; };

  function failProbe(sock) {
    if (ws !== sock) return;
    stopTimer(); probing = false; ws = null; detach(sock);
    try { sock.close(); } catch { /* already gone */ }
  }

  function lost(sock) {   // the launcher socket (after hello) ended
    if (ws !== sock) return;
    stopTimer(); ws = null; pageId = null; lastState = null; detach(sock);
    setOwner(OWNER_PAGE);
    onState(null);
  }

  function probe(reason = 'load') {
    if (owner === OWNER_LAUNCHER || probing || !WebSocketCtor) return false;
    if (!canProbe()) return false;
    const u = url();
    if (!u) return false;
    let sock;
    try { sock = new WebSocketCtor(u); } catch { return false; }
    ws = sock; probing = true;
    timer = setTimer(() => { timer = null; failProbe(sock); }, deadlineMs);
    sock.onerror = () => {};
    sock.onclose = () => { if (probing) failProbe(sock); else lost(sock); };
    sock.onmessage = (ev) => {
      let m = null;
      try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { m = null; }
      if (probing) {
        if (!validHello(m)) { failProbe(sock); return; }
        stopTimer(); probing = false; pageId = m.page;
        setOwner(OWNER_LAUNCHER);
        return;
      }
      if (ws !== sock || !m || typeof m.type !== 'string') return;
      if (m.type === 'state') { lastState = { ...m, at: now() }; onState(lastState); }
      else if (m.type === 'check') check(m.runId, m.deadlineMs);
      else if (m.type === 'reconnect') reconnect(m.runId, m.deadlineMs);
    };
    return true;
  }

  const sendRaw = (m) => {
    if (owner !== OWNER_LAUNCHER || !ws || ws.readyState !== 1) return false;
    try { ws.send(JSON.stringify(m)); return true; } catch { return false; }
  };

  return {
    owner: () => owner,
    pageId: () => pageId,
    state: () => lastState,
    words: (t = now()) => (owner === OWNER_LAUNCHER ? ladderWords(lastState, t) : null),
    // The named events that may change the owner. Nothing else probes.
    boot() { return probe('load'); },
    visible() { return probe('visible'); },
    pageSocketOpened() { return probe('open'); },
    // Up. Answers and events go to the launcher only while it is the owner.
    post: sendRaw,   // the ladder bridge's transport (socketClosed, checkResult, reconnectResult)
    retry() { return sendRaw({ type: 'retry' }); },
    lpUrl: (u) => (owner === OWNER_LAUNCHER ? withLp(u, pageId) : u),
    close() { if (ws) { const s = ws; ws = null; probing = false; stopTimer(); detach(s); try { s.close(); } catch { /* gone */ } pageId = null; setOwner(OWNER_PAGE); } },
  };
}

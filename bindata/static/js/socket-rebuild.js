// The ladder's rung-5 rebuild (the host's reconnect(runId)) for one terminal socket: reopen it, or
// keep the socket this document is already opening (DESIGN-ladder.md in the app, rung 5).
//
// Why: every connect loaded the page (rung 4's rebuild), the page opened its socket at once, and
// the same run's rung-5 rebuild arrived ~0.1 s later and closed that socket while it was still
// connecting ("WebSocket is closed before the connection is established"; the server logged a
// failed authentication) to open another: one tunnel round trip and a server attach thrown away on
// every connect (2026-12-22 logs).
//
// The rule, deterministic and verified: a rebuild keeps the unit's FIRST socket, only on the
// document's FIRST rebuild, at most once per socket. That socket was opened by a document rung 4
// just loaded, so after every rung below it was checked or rebuilt in that run or a later one
// whose rungs 1-3 checked ok (a lower rebuild would have loaded a new document). It is still
// verified: a connecting one counts only when it opens (a close or the host's deadline fails the
// rebuild, as a fresh socket would); an open one only when it answers a ping (else it is reopened
// in the same rebuild). Any later rebuild, or a socket that was reopened, closed or kept once
// already, is reopened as before: a failure always falls back to the ordinary path.
//
//   'wait-open'  keep the connecting socket; the rebuild resolves when it opens or closes
//   'ping'       keep the open socket if one ping answers; otherwise reopen it now
//   'reopen'     close it and open a fresh one (the rebuild as it always was)
export const CONNECTING = 0;
export const OPEN = 1;

export function rebuildPlan({ firstRebuild = false, firstSocket = false, kept = false, state } = {}) {
  if (!firstRebuild || !firstSocket || kept) return 'reopen';
  if (state === CONNECTING) return 'wait-open';
  if (state === OPEN) return 'ping';
  return 'reopen';
}

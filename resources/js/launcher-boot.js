// Wires launcher-link.js into the real page (Lane C of plan-desktop-page-recovery-225): the
// launcher socket, the ladder bridge as its second transport, and the `lp=` marker terminal
// sockets carry while the launcher owns recovery. Kept apart from terminal-unit.js and
// split-manager.js, which only ask `currentLauncher()`.
import { createLauncherLink, launcherUrl, OWNER_LAUNCHER } from './launcher-link.js';
import { createLadderBridge } from './ladder-bridge.js';
import { isDriven, setLauncherOwned, isLauncherOwned, onSocketClosed } from './link-driven.js';

let current = null;
export const currentLauncher = () => current;
export const launcherLpUrl = (url) => (current ? current.lpUrl(url) : url);

// `hosted`: a host bridge shows this page. The app's launcher serves no launcher socket, so a
// hosted page never opens one.
export function installLauncher({ manager, win = window, hosted = false } = {}) {
  if (current || !manager) return current;
  let bridge = null;
  const link = createLauncherLink({
    WebSocketCtor: function LauncherSocket(u) { return new win.WebSocket(u); },
    url: () => launcherUrl(win.location, win.tmuxtogo_launch_token),
    canProbe: () => !hosted && !isDriven() && !!win.tmuxtogo_launch_token,
    onOwner: (o) => {
      setLauncherOwned(o === OWNER_LAUNCHER);
      manager._launcherOwner?.(o);
    },
    onState: () => manager._launcherChanged?.(),
    check: (id, ms) => bridge.check(id, ms),
    reconnect: (id, ms) => bridge.reconnect(id, ms),
  });
  bridge = createLadderBridge({
    post: (m) => link.post(m),
    units: () => (Array.isArray(manager.units) ? manager.units : []),
    afterReconnect: () => { manager.reconcileLiveFeeds?.(); manager.services?.reloadResident?.(); },
  });
  onSocketClosed((unit, detail) => { if (isLauncherOwned()) bridge.socketClosed(unit, detail); });
  current = link;
  if (win.document) {
    win.document.addEventListener('visibilitychange', () => {
      if (win.document.visibilityState === 'visible') link.visible();
    });
  }
  link.boot();
  return link;
}

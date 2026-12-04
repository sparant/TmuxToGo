// An adopted webtmux has no launch key, so config.js serves an empty
// `webtmux_launch_token`. webtmux-launch mints one per launch and opens the address with it
// in the URL fragment (`#wlt=<token>`): a fragment is never sent to a server or logged. This
// reads it into the same `webtmux_launch_token` the app's injection defines (so every other
// reader of that value is unchanged), then removes it from the address bar. Nothing is read
// when a token is already there (a launched webtmux's, or the app's read-only one).
export const FRAGMENT_KEY = 'wlt';

// The fragment is gone from the address after the first load, so a reload of the tab would
// serve an empty token and the services list would vanish. The token is therefore also kept
// in sessionStorage: per tab, this origin only, gone when the tab closes. Never localStorage
// (outlives the tab) and never a cookie (cookies go to services on 127.0.0.1 ports).
export const STORE_KEY = 'wt-launch-token';

export function storedLaunchToken(win = window) {
  try { return win.sessionStorage?.getItem(STORE_KEY) || ''; } catch { return ''; }
}
export function storeLaunchToken(win, token) {
  try { win.sessionStorage?.setItem(STORE_KEY, token); } catch { /* storage blocked */ }
}
export function clearStoredLaunchToken(win = window) {
  try { win.sessionStorage?.removeItem(STORE_KEY); } catch { /* storage blocked */ }
}

export function readLaunchFragment(win = window) {
  const loc = win.location;
  const m = /^#(?:.*&)?wlt=([A-Za-z0-9_-]{32,})(?:&.*)?$/.exec(loc.hash || '');
  if (!m) {
    // A reload: no fragment. Use the tab's stored token, only where none is present.
    if (win.webtmux_launch_token) return false;
    const kept = storedLaunchToken(win);
    if (!kept) return false;
    try { win.webtmux_launch_token = kept; return win.webtmux_launch_token === kept; } catch { return false; }
  }
  let took = false;
  if (!win.webtmux_launch_token) {
    try { win.webtmux_launch_token = m[1]; took = win.webtmux_launch_token === m[1]; } catch { /* read-only */ }
    if (took) storeLaunchToken(win, m[1]);
  }
  const rest = loc.hash.slice(1).split('&').filter((p) => !p.startsWith(`${FRAGMENT_KEY}=`)).join('&');
  try { win.history.replaceState(win.history.state, '', loc.pathname + loc.search + (rest ? `#${rest}` : '')); } catch { /* none */ }
  return took;
}

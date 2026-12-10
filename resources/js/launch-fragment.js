// An adopted tmuxtogo has no launch key, so config.js serves an empty
// `tmuxtogo_launch_token`. tmuxtogo-launch mints one per launch and opens the address with it
// in the URL fragment (`#wlt=<token>`): a fragment is never sent to a server or logged. This
// reads it into the same `tmuxtogo_launch_token` the app's injection defines (so every other
// reader of that value is unchanged), then removes it from the address bar. Nothing is read
// when a token is already there (a launched tmuxtogo's, or the app's read-only one).
export const FRAGMENT_KEY = 'wlt';

// The fragment is gone from the address after the first load, so a reload of the tab would
// serve an empty token and the services list would vanish. The token is therefore also kept
// in sessionStorage: per tab, this origin only, gone when the tab closes. Never localStorage
// (outlives the tab) and never a cookie (cookies go to services on 127.0.0.1 ports).
export const STORE_KEY = 'ttg-launch-token';

export function storedLaunchToken(win = window) {
  try { return win.sessionStorage?.getItem(STORE_KEY) || ''; } catch { return ''; }
}
export function storeLaunchToken(win, token) {
  try { win.sessionStorage?.setItem(STORE_KEY, token); } catch { /* storage blocked */ }
}
export function clearStoredLaunchToken(win = window) {
  try { win.sessionStorage?.removeItem(STORE_KEY); } catch { /* storage blocked */ }
}

// An installed Chrome app opens its saved address and drops any fragment, so the page may load
// with neither fragment nor a (current) stored token. The launcher served this page itself, so it
// hands the token over on request: GET /_launcher/handoff, which answers only this page's own
// same-origin fetch (Sec-Fetch-Site same-origin + the X-TmuxToGo-Handoff header; see
// pkg/launch/front_http.go). Synchronous on purpose: every reader of tmuxtogo_launch_token runs at
// startup and expects it set, and the launcher is on loopback. Only asked on a loopback address
// (a launcher's front is nowhere else) and only when nothing injected a token.
export const HANDOFF_URL = '/_launcher/handoff';

export function isLoopbackHost(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

export function fetchHandoff(win = window) {
  try {
    if (!isLoopbackHost(win.location.hostname)) return '';
    const x = new win.XMLHttpRequest();
    x.open('GET', HANDOFF_URL, false);
    x.setRequestHeader('X-TmuxToGo-Handoff', '1');
    x.send();
    if (x.status !== 200) return '';
    const t = JSON.parse(x.responseText)?.token;
    return typeof t === 'string' && /^[A-Za-z0-9_-]{32,}$/.test(t) ? t : '';
  } catch { return ''; }
}

export function readLaunchFragment(win = window) {
  const loc = win.location;
  const m = /^#(?:.*&)?wlt=([A-Za-z0-9_-]{32,})(?:&.*)?$/.exec(loc.hash || '');
  if (!m) {
    // No fragment (a reload, or the Chrome app): ask the launcher, else use the tab's stored
    // token, only where none is present. The launcher's is first: a relaunch mints a new one.
    if (win.tmuxtogo_launch_token) return false;
    const kept = fetchHandoff(win) || storedLaunchToken(win);
    if (!kept) return false;
    try {
      win.tmuxtogo_launch_token = kept;
      const ok = win.tmuxtogo_launch_token === kept;
      if (ok) storeLaunchToken(win, kept);
      return ok;
    } catch { return false; }
  }
  let took = false;
  if (!win.tmuxtogo_launch_token) {
    try { win.tmuxtogo_launch_token = m[1]; took = win.tmuxtogo_launch_token === m[1]; } catch { /* read-only */ }
    if (took) storeLaunchToken(win, m[1]);
  }
  const rest = loc.hash.slice(1).split('&').filter((p) => !p.startsWith(`${FRAGMENT_KEY}=`)).join('&');
  try { win.history.replaceState(win.history.state, '', loc.pathname + loc.search + (rest ? `#${rest}` : '')); } catch { /* none */ }
  return took;
}

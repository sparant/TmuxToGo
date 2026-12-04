// An adopted webtmux has no launch key, so config.js serves an empty
// `webtmux_launch_token`. webtmux-launch mints one per launch and opens the address with it
// in the URL fragment (`#wlt=<token>`): a fragment is never sent to a server or logged. This
// reads it into the same `webtmux_launch_token` the app's injection defines (so every other
// reader of that value is unchanged), then removes it from the address bar. Nothing is read
// when a token is already there (a launched webtmux's, or the app's read-only one).
export const FRAGMENT_KEY = 'wlt';

export function readLaunchFragment(win = window) {
  const loc = win.location;
  const m = /^#(?:.*&)?wlt=([A-Za-z0-9_-]{32,})(?:&.*)?$/.exec(loc.hash || '');
  if (!m) return false;
  let took = false;
  if (!win.webtmux_launch_token) {
    try { win.webtmux_launch_token = m[1]; took = win.webtmux_launch_token === m[1]; } catch { /* read-only */ }
  }
  const rest = loc.hash.slice(1).split('&').filter((p) => !p.startsWith(`${FRAGMENT_KEY}=`)).join('&');
  try { win.history.replaceState(win.history.state, '', loc.pathname + loc.search + (rest ? `#${rest}` : '')); } catch { /* none */ }
  return took;
}

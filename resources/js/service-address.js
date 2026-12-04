// The address field in a service tab's bar (item 289): DOM-free, so `node --test` loads it.
//
// A service's frame is another origin, so the page cannot read where it is; the launcher
// records each frame navigation and answers it on /_launcher/services/location?name=<n>
// ({name, path}: path and query only). The bar shows the service's name and that path,
// and a typed path (or an address on the service's own origin) navigates the frame.

export const LOCATION_URL = '/_launcher/services/location';
// The launcher's private-service sign-in; never a place to navigate to.
const AUTH_PATH = '/__webtmux/service-auth';

export function locationUrl(name, token) {
  const q = `name=${encodeURIComponent(name)}${token ? `&t=${encodeURIComponent(token)}` : ''}`;
  return `${LOCATION_URL}?${q}`;
}

// queryLocation(fetch, name, token) -> the path string, or null when the launcher has none
// to give (404, an error, a malformed answer). Never throws.
export async function queryLocation(fetchFn, name, token = '') {
  try {
    const r = await fetchFn(locationUrl(name, token), { cache: 'no-store' });
    if (!r.ok) return null;
    const v = await r.json();
    return typeof v?.path === 'string' && v.path.startsWith('/') && !v.path.startsWith('//') ? v.path : null;
  } catch {
    return null;
  }
}

// parseAddress(typed, service) -> {ok:true, path} | {ok:false, message}.
// `typed` is a path ("/docs/a.html?x=1", or "docs/a.html"), or a full address on the
// service's own origin. Anything on another origin is refused.
export function parseAddress(typed, service) {
  const text = String(typed ?? '').trim();
  const refuse = (message) => ({ ok: false, message });
  if (!text) return refuse('Type a path on this service.');
  if (/[\u0000-\u001f\u007f\s]/.test(text)) return refuse('That address has a space or a control character in it.');
  let origin;
  try { origin = new URL(service.url).origin; } catch { return refuse('This service has no address.'); }
  let candidate;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || text.startsWith('//')) {
    candidate = text.startsWith('//') ? `http:${text}` : text;
  } else if (text.startsWith('/')) {
    candidate = origin + text;
  } else if (text.startsWith('?') || text.startsWith('#')) {
    candidate = `${origin}/${text}`;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/?#]*:\d+(\/|$)/.test(text)) {
    return refuse(`Only addresses on ${service.name} can be shown here.`);
  } else {
    candidate = `${origin}/${text}`;
  }
  let u;
  try { u = new URL(candidate); } catch { return refuse('That is not an address.'); }
  // "/\\host" and "//host" resolve to another origin: the origin check is on the result.
  if (u.origin !== origin) return refuse(`Only addresses on ${service.name} can be shown here.`);
  if (u.pathname === AUTH_PATH) return refuse('That path is not available.');
  if (u.pathname.startsWith('//')) return refuse('That is not an address on this service.');
  return { ok: true, path: u.pathname + u.search + u.hash };
}

// The address that shows `path` of the service: a private service's sign-in with its `to`
// replaced (so it works when its cookie is gone), else the plain address.
export function frameAddress(service, path) {
  const p = typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') ? path : '/';
  if (service.open && service.open.includes(AUTH_PATH)) {
    try {
      const u = new URL(service.open);
      u.searchParams.set('to', p);
      return u.toString();
    } catch { /* fall through */ }
  }
  try { return new URL(service.url).origin + p; } catch { return service.open || service.url || ''; }
}

// fitLeft(text, maxPx, measure) -> text that fits maxPx, shortened from its left with "…"
// (the tail of a path is the part that tells pages apart). measure(s) -> pixel width.
export function fitLeft(text, maxPx, measure) {
  if (measure(text) <= maxPx) return text;
  let lo = 0;
  let hi = text.length; // the largest tail length that fits
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure('…' + text.slice(text.length - mid)) <= maxPx) lo = mid; else hi = mid - 1;
  }
  return lo === 0 ? '…' : '…' + text.slice(text.length - lo);
}

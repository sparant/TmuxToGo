// The address field in a service tab's bar (item 289): DOM-free, so `node --test` loads it.
//
// A service's frame is another origin, so the page cannot read where it is; the launcher
// records each frame navigation and answers it on /_launcher/services/location?name=<n>
// ({name, path}: path and query only). The bar shows the service's name and that path,
// and a typed path (or an address on the service's own origin) navigates the frame.

export const LOCATION_URL = '/_launcher/services/location';
// The launcher's private-service sign-in; never a place to navigate to.
const AUTH_PATH = '/__tmuxtogo/service-auth';

export function locationUrl(name, token) {
  const q = `name=${encodeURIComponent(name)}${token ? `&t=${encodeURIComponent(token)}` : ''}`;
  return `${LOCATION_URL}?${q}`;
}

// queryLocation(fetch, name, token) -> the path string, or null when the launcher has none
// to give (404, an error, a malformed answer). Never throws.
export async function queryLocation(fetchFn, name, token = '') {
  return (await queryFrame(fetchFn, name, token))?.path ?? null;
}

const recordedPath = (p) => (typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') ? p : null);

// Item 325: the launcher sees requests, and a request never carries the #fragment, so what it
// reports for a load we started at "/a.html#sec" is "/a.html". `asked` is the address we sent the
// frame to; when the launcher's `reported` path is that same one without its fragment, the
// fragment is still in the frame's address and the bar keeps it.
export function keepFragment(reported, asked) {
  if (typeof reported !== 'string' || typeof asked !== 'string') return reported;
  const i = asked.indexOf('#');
  if (i < 0 || reported.includes('#')) return reported;
  return asked.slice(0, i) === reported ? asked : reported;
}

// queryFrame -> {path: string|null, loads: number}, or null when the launcher gave no answer.
// `loads` counts the frame navigations the launcher saw (0: it does not count them).
export async function queryFrame(fetchFn, name, token = '') {
  try {
    const r = await fetchFn(locationUrl(name, token), { cache: 'no-store' });
    if (!r.ok) return null;
    const v = await r.json();
    return { path: recordedPath(v?.path), loads: Number.isInteger(v?.loads) ? v.loads : 0 };
  } catch {
    return null;
  }
}

// Item 298: the frame loaded and the launcher saw no navigation since the load before it, so
// what it shows is not this service. Never claimed for a public service (no front sees it),
// before a first counted load, or without an answer.
export const leftService = (before, answer, service) => !!answer && !!service && service.public !== true
  && before > 0 && answer.loads === before;

// A message from the fix-links script in a service's frame (pkg/launch/fixlinks.js), checked:
// it must come from this frame's window and from the service's own origin, and the service
// must be private. A location report is taken with Fix links on or off; an 'open' request only
// with Fix links on. -> {kind:'location', how, path} | {kind:'open', port, path} | null.
export function scriptMessage(event, { frameWindow, service }) {
  if (!service || service.public === true) return null;
  if (!frameWindow || event?.source !== frameWindow) return null;
  let origin;
  try { origin = new URL(service.url).origin; } catch { return null; }
  if (event.origin !== origin) return null;
  const d = event.data;
  if (!d || typeof d !== 'object' || typeof d.path !== 'string' || d.path.length > 4096) return null;
  if (!d.path.startsWith('/') || d.path.startsWith('//') || d.path.startsWith('/\\') || /[\u0000-\u0020\u007f]/.test(d.path)) return null;
  if (d.path.split(/[?#]/)[0] === AUTH_PATH) return null;
  if (d.tmuxtogo === 'location' && ['load', 'push', 'replace', 'pop'].includes(d.how)) return { kind: 'location', how: d.how, path: d.path };
  if (d.tmuxtogo === 'open' && service.fixLinks === true && Number.isInteger(d.port) && d.port > 0 && d.port <= 65535) return { kind: 'open', port: d.port, path: d.path };
  return null;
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

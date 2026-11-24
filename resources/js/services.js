// Services on the remote machine as tabs (item 106): the page's model, DOM-free.
//
// The launcher answers /_launcher/services ([{name, port, path, url, frameable,
// alive}]) and /_launcher/services/detect ([{port}]); a 404 (or a network error)
// means "no launcher", which hides the feature. Edits go to the server as a whole
// list (TmuxSetServices) and come back through the next query.
//
// Import-light on purpose so `node --test` loads it.
import { SERVICE, format, parse } from './item-ref.js';

export const SERVICES_URL = '/_launcher/services';
export const DETECT_URL = '/_launcher/services/detect';

// queryServices(fetch) -> {launcher:boolean, services:[...]}. Never throws.
export async function queryServices(fetchFn, url = SERVICES_URL) {
  try {
    const r = await fetchFn(url, { cache: 'no-store' });
    if (!r.ok) return { launcher: false, services: [] };
    const list = await r.json();
    return { launcher: true, services: Array.isArray(list) ? list.filter(validInfo) : [] };
  } catch {
    return { launcher: false, services: [] };
  }
}

export async function detectPorts(fetchFn, configured = [], url = DETECT_URL) {
  try {
    const r = await fetchFn(url, { cache: 'no-store' });
    if (!r.ok) return [];
    const have = new Set(configured.map((s) => s.port));
    return (await r.json()).filter((p) => Number.isInteger(p?.port) && !have.has(p.port));
  } catch {
    return [];
  }
}

const validInfo = (s) => s && typeof s.name === 'string' && s.name && typeof s.url === 'string';

// The items a service list contributes to Recents, Pinned, Exposé, Last Used and
// the Windows list's Services group: {ref, kind, name, alive, frameable, url}.
export function serviceItems(services) {
  return services.map((s) => ({
    ref: format(SERVICE, s.name), kind: SERVICE, name: s.name,
    alive: s.alive === true, frameable: s.frameable === true, url: s.url,
    port: s.port, path: s.path || '',
  }));
}

// How a service item is displayed: hosted in the app (the scene lays out a native
// web view), else an iframe when the launcher says it can be framed, else "open"
// in a normal browser tab at its local address.
export function displayMode(item, { hosted = false } = {}) {
  if (!item || !item.url) return 'unavailable';
  if (hosted) return 'native';
  return item.frameable ? 'iframe' : 'open';
}

// The payload for TmuxSetServices from the editable list; throws on a bad entry.
export function editPayload(list) {
  const seen = new Set();
  const out = list.map((s) => {
    const name = String(s.name ?? '').trim();
    const port = Number(s.port);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(name)) throw new Error(`bad name: ${name}`);
    if (seen.has(name)) throw new Error(`duplicate name: ${name}`);
    seen.add(name);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`bad port: ${s.port}`);
    const e = { name, port };
    const path = String(s.path ?? '').trim();
    if (path) e.path = path.startsWith('/') ? path : `/${path}`;
    return e;
  });
  return JSON.stringify(out);
}

export const addService = (list, svc) => [...list, svc];
export const removeService = (list, name) => list.filter((s) => s.name !== name);
export const editService = (list, name, svc) => list.map((s) => (s.name === name ? svc : s));

// Items of a mixed list that are services still configured; a stale service ref
// (removed on another device) is dropped by the lists on the next query.
export function liveServiceRefs(refs, services) {
  const names = new Set(services.map((s) => s.name));
  return refs.filter((r) => {
    const p = parse(r);
    return p?.kind !== SERVICE || names.has(p.id);
  });
}

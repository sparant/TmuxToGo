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

// The launcher answers /_launcher/* only with the page socket's token when it has one
// (tmuxtogo_launch_token from config.js): `?t=<token>`.
export function withToken(url, token) {
  return token ? `${url}?t=${encodeURIComponent(token)}` : url;
}

// The first words of a refusal's body ("launcher request refused (sign-in)", the launcher's own error), one
// token for a log line; '' when there is none to read.
async function bodyNote(r) {
  try {
    const t = typeof r.text === 'function' ? String(await r.text()).trim().replace(/\s+/g, '_').slice(0, 120) : '';
    return t ? `:${t}` : '';
  } catch { return ''; }
}

// queryServices(fetch) -> {launcher:boolean, services:[...], stale?:true, why?:string}. Never throws.
// `why` names a failed ask for the log and the host bridge: the HTTP status, or `net` for a network error.
export async function queryServices(fetchFn, url = SERVICES_URL) {
  try {
    const r = await fetchFn(url, { cache: 'no-store' });
    // 403: a launcher answered but refused the token (missing or stale). Not "no launcher".
    if (r.status === 403) return { launcher: false, services: [], stale: true, why: `403${await bodyNote(r)}` };
    if (!r.ok) return { launcher: false, services: [], why: `${r.status}${await bodyNote(r)}` };
    const list = await r.json();
    return { launcher: true, services: Array.isArray(list) ? list.filter(validInfo) : [] };
  } catch {
    return { launcher: false, services: [], why: 'net' };
  }
}

// A failed ask on its own is not "no launcher": the launcher may have been busy, or the ask raced a reload.
// The last good list is kept until this many asks in a row have failed (a 404 or network error twice is
// "no launcher"). A 403 under the host's own token (a host that injects it read-only, the iPhone app) is
// never "no launcher": the token is not the page's to drop, so the list stays and the model reads stale.
export const FAILED_POLLS_BEFORE_GONE = 2;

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

// The address that shows a service (item 106 security): a private service's one-step
// sign-in (`open`, it carries a ticket that lasts as long as the launcher), else its
// plain address. Used only to show it, never stored (Recents and Pinned keep `url`).
export const openAddress = (s) => (s && (s.open || s.url)) || '';

// Item 298: the launcher reports each service's local and remote port. The note a row shows
// when they differ (nothing when they match or the launcher does not say): links inside the
// service that name the remote port won't open here.
export const portsDiffer = (s) => !!s && s.mismatch === true && Number.isInteger(s.remotePort || s.port);
export const portDiffersNote = (s) => (portsDiffer(s) ? `Port differs: links to ${s.remotePort || s.port} won't open` : '');

// Item 298 step 2: Fix links. A private service on another port here may get the launcher's
// script (pkg/launch/fixlinks.js); the person's answer is stored with the service
// (`fixLinks`: true on, false "Not now", absent not asked). canFixLinks: the launcher can.
export const canFixLinks = (s) => !!s && s.canFixLinks === true && s.public !== true;
export const linksFixed = (s) => canFixLinks(s) && s.fixLinks === true;
// Asked on its own: a mismatch not answered yet.
export const asksToFixLinks = (s) => canFixLinks(s) && portsDiffer(s) && typeof s.fixLinks !== 'boolean';
export const linksFixedNote = (s) => (linksFixed(s) && portsDiffer(s) ? `Links fixed (${s.remotePort || s.port} → ${s.localPort})` : '');

// The agreed dialogue, word for word (item 298).
export function fixLinksDialogue(name, remote, local) {
  return {
    title: `${name} is on a different port here.`,
    body: [
      `On the remote machine ${name} uses port ${remote}. Here it's on ${local}, because ${remote} is already in use on this computer. Links inside ${name} that name port ${remote} won't open.`,
      'Fix links for this service?',
      `Each time a ${name} screen loads, TmuxToGo adds a small script to it. It runs only inside ${name}. It does three things: turns links to port ${remote} into links to ${local}, so they open here; opens links to other websites in your normal browser instead of here; keeps the address bar and back/forward up to date when ${name} changes screens without reloading. It doesn't read what you type or the content you're viewing, and it doesn't send anything anywhere except to this TmuxToGo. ${name} itself isn't changed: the script is added on the way to this screen and removed when you turn this off. Some services refuse added scripts; if ${name} does, it simply works as it does now.`,
    ],
    yes: 'Fix links',
    no: 'Not now',
    after: `You can change this anytime in ${name}'s settings.`,
  };
}

const validInfo = (s) => s && typeof s.name === 'string' && s.name && typeof s.url === 'string';

// The items a service list contributes to Recents, Pinned, Exposé, Last Used and
// the Windows list's Services group: {ref, kind, name, alive, frameable, url}.
export function serviceItems(services) {
  return services.map((s) => ({
    ref: format(SERVICE, s.name), kind: SERVICE, name: s.name,
    alive: s.alive === true, frameable: s.frameable === true, url: s.url,
    port: s.port, path: s.path || '',
    mismatch: s.mismatch === true, localPort: Number.isInteger(s.localPort) ? s.localPort : 0,
    remotePort: Number.isInteger(s.remotePort) ? s.remotePort : s.port,
    public: s.public === true, publicPort: Number.isInteger(s.publicPort) ? s.publicPort : 0,
    canFixLinks: s.canFixLinks === true, ...(typeof s.fixLinks === 'boolean' ? { fixLinks: s.fixLinks } : {}),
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
    // Public opens the service to every app on the device; absent is private.
    if (s.public === true) e.public = true;
    if (typeof s.fixLinks === 'boolean') e.fixLinks = s.fixLinks;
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

// ServicesModel: the page's one copy of the list, shared by the Services group, the
// kind's ops in the SplitManager and the Exposé. DOM-free: `fetch` and `send` (the
// TmuxSetServices message, 'n') are given. `launcher` stays false until the launcher
// answers, so nothing shows in a plain browser.
export class ServicesModel {
  constructor({ fetch: fetchFn, token = '', send = () => false, onStale = () => {}, hostToken = false } = {}) {
    this._onStale = onStale;
    this._hostToken = hostToken === true;
    this.failures = 0;       // asks in a row that failed (0 after one that answered)
    this.lastPoll = '';      // 'ok', or why the last ask failed (queryServices `why`)
    this.stale = false;
    this._fetch = fetchFn;
    this.token = token || '';
    this._send = send;
    this.launcher = false;
    this.services = [];
    this.detected = [];
    this.error = '';
    this._subs = new Set();
    this._sig = '';
  }

  subscribe(fn) { this._subs.add(fn); return () => this._subs.delete(fn); }
  _emit() { for (const fn of this._subs) { try { fn(this); } catch (e) { /* one listener's fault */ } } }

  // Ask the launcher again. Emits only when what it said changed. Returns the model.
  async refresh() {
    if (!this._fetch) return this;
    // Queries overlap (the poll, an edit's re-asks): only the latest one started may land,
    // or an answer from before an edit could replace the one after it.
    const seq = (this._seq = (this._seq || 0) + 1);
    const r = await queryServices(this._fetch, withToken(SERVICES_URL, this.token));
    if (seq !== this._seq) return this;
    this.lastPoll = r.why || 'ok';
    if (r.stale && !this.stale) { try { this._onStale(); } catch (e) { /* storage */ } }
    this.stale = !!r.stale;
    if (r.launcher) this.failures = 0; else this.failures += 1;
    const keep = !r.launcher && this.launcher
      && (this.failures < FAILED_POLLS_BEFORE_GONE || (r.stale && this._hostToken));
    if (!keep) { this.launcher = r.launcher; this.services = r.services; }
    const sig = JSON.stringify([this.launcher, this.services, this.stale]);
    if (sig !== this._sig) { this._sig = sig; this._emit(); }
    return this;
  }

  byName(name) { return this.services.find((s) => s.name === name) || null; }
  items() { return this.launcher ? serviceItems(this.services) : []; }

  // The editable list: what @ttg_services holds ({name, port, path, public, fixLinks}).
  editable() {
    return this.services.map((s) => ({ name: s.name, port: s.port, path: s.path || '', public: s.public === true,
      ...(typeof s.fixLinks === 'boolean' ? { fixLinks: s.fixLinks } : {}) }));
  }

  // Write a whole list (TmuxSetServices). Throws on a bad entry (editPayload) before
  // anything is sent; false when no connection could send it.
  write(list) {
    const payload = editPayload(list);
    this.error = '';
    return this._send(payload) !== false;
  }
  add(svc) { return this.write(addService(this.editable(), svc)); }
  edit(name, svc) { return this.write(editService(this.editable(), name, svc)); }
  // The answer to "Fix links for this service?", stored with the service.
  setFixLinks(name, on) { return this.write(this.editable().map((s) => (s.name === name ? { ...s, fixLinks: on === true } : s))); }
  remove(name) { return this.write(removeService(this.editable(), name)); }

  async detect() {
    if (!this._fetch) return [];
    this.detected = await detectPorts(this._fetch, this.services, withToken(DETECT_URL, this.token));
    this._emit();
    return this.detected;
  }
}

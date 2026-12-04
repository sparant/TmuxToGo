// Services on the desktop page (item 106, phase 3): the wiring between the
// ServicesModel (services.js, DOM-free) and the SplitManager.
//
// A service item is shown the way the launcher says it can be:
//   iframe  a cover over the focused pane (like a reader over a live view): a strip with
//           its name, "Open in a new tab" and ×, then the service at its local address.
//           × closes the cover and leaves the service running; picking a window in that
//           pane closes it too (SplitManager.goToWindowIn).
//   open    the service cannot be framed (X-Frame-Options / CSP frame-ancestors): it opens
//           in a normal browser tab at its local address.
// Either way the pick is a visit (noteItemAccess), so the service takes a recents tab, a
// stop on the last-used walk and an Exposé tile like a window.
//
// Hosted in the app the scene lays out a native web view (phase 4); until the app has
// that, a hosted page shows services the desktop way.
//
// Without a launcher (/_launcher/services answers 404) the model stays empty: no Services
// group, no service items anywhere.
import { ServicesModel, displayMode, openAddress } from './services.js';
import { serviceItem, serviceNameOf } from './view-item.js';

// How often the list (and each service's liveness) is asked again while the page runs.
export const SERVICES_POLL_MS = 30000;

const STYLE = `
.service-cover { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column;
  background: var(--term-bg, #111); }
.service-cover .svc-head { display: flex; align-items: center; gap: 8px; padding: 2px 8px;
  font: 13px system-ui, sans-serif; color: var(--wt-c-dddddd, #ddd); background: var(--wt-c-222222, #222);
  border-bottom: 1px solid var(--wt-c-333333, #333); min-height: 24px; }
.service-cover .svc-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.service-cover .svc-head button { background: none; border: 0; color: inherit; cursor: pointer; font-size: 14px; }
.service-cover iframe { flex: 1; border: 0; width: 100%; background: #fff; }
.region.previewing > .service-cover { visibility: hidden; }
`;

function ensureStyle(doc) {
  if (!doc || doc.getElementById('wt-service-style')) return;
  const st = doc.createElement('style');
  st.id = 'wt-service-style';
  st.textContent = STYLE;
  doc.head.appendChild(st);
}

export class ServiceFrames {
  constructor(mgr, { win = globalThis, model = null } = {}) {
    this.mgr = mgr;
    this.win = win;
    const send = (payload) => {
      const MSG_SET_SERVICES = 'n';   // TmuxSetServices (terminal-unit.js MSG)
      const u = mgr.focusedUnit?.isConnected?.() ? mgr.focusedUnit : (mgr.units || []).find((x) => x.isConnected?.());
      return !!u && u.sendMessage(MSG_SET_SERVICES, payload) !== false;
    };
    this.model = model || new ServicesModel({
      fetch: typeof win.fetch === 'function' ? win.fetch.bind(win) : null,
      token: win.webtmux_launch_token || '',
      send,
    });
    this.model.subscribe(() => this._changed());
    this._timer = null;
  }

  start() {
    this.model.refresh();
    if (!this._timer && typeof this.win.setInterval === 'function') {
      this._timer = this.win.setInterval(() => this.model.refresh(), SERVICES_POLL_MS);
    }
  }

  // After an edit: the server writes @wt_services, the launcher reads it on its next list.
  refreshSoon() {
    const later = (ms) => this.win.setTimeout?.(() => this.model.refresh(), ms);
    later(300);
    later(1500);
  }

  get launcher() { return this.model.launcher; }

  // The items the lists show (empty without a launcher).
  items() {
    return this.model.items().map((s) => serviceItem(s.name, { url: s.url }));
  }

  info(item) { return this.model.byName(serviceNameOf(item)); }
  live(item) { return this.model.launcher && !!this.info(item); }

  mode(item) {
    const s = this.info(item);
    return s ? displayMode(s, { hosted: false }) : 'unavailable';
  }

  // Item 106 phase 4: set by the host bridge (feature `services`) while an app hosts the
  // page: { open(s), close() } post `openService` / `closeService`; the app shows the
  // service natively in its own region, so the page draws no iframe and opens no tab.
  // hostShown: the page told the app to show a service and has not told it to close since.
  get hostedDisplay() { return !!(this.host && this.mgr.hosted); }

  // Show a service item: an iframe cover over the focused pane, or a browser tab (the
  // app's own region when hosted). quiet: no visit (the last-used walk's hops).
  open(item, { quiet = false } = {}) {
    const s = this.info(item);
    if (!s) { this.mgr.showNotice?.(`The service ${serviceNameOf(item)} is not configured any more.`); return false; }
    const it = serviceItem(s.name, { url: s.url });
    if (this.hostedDisplay) {
      if (!s.url || this.host.open(s) !== true) return false;
      this.hostShown = true;
      if (!quiet) this.mgr.noteItemAccess(it);
      return true;
    }
    const mode = displayMode(s, { hosted: false });
    if (mode === 'open') {
      try { this.win.open(openAddress(s), '_blank', 'noopener'); } catch (e) { /* blocked: the notice says where */ }
      if (!quiet) this.mgr.noteItemAccess(it);
      return true;
    }
    if (mode !== 'iframe') return false;
    const pane = this.mgr.focusedUnit;
    if (!pane?.region) return false;
    // A reader over that pane steps aside for the service (both are covers).
    if (pane.cover) this.mgr._reveal?.(pane);
    this._cover(pane, s);
    if (!quiet) this.mgr.noteItemAccess(it);
    this.mgr._refreshToolbar?.();
    return true;
  }

  _cover(unit, s) {
    const doc = unit.region.ownerDocument;
    ensureStyle(doc);
    const was = unit.serviceCover;
    if (was && was.name === s.name && was.url === s.url) return was;
    if (was) was.el.remove();
    const el = doc.createElement('div');
    el.className = 'service-cover';
    el.dataset.service = s.name;
    const head = doc.createElement('div');
    head.className = 'svc-head';
    const name = doc.createElement('span');
    name.className = 'svc-name';
    name.textContent = `◍ ${s.name}`;
    name.title = s.url;
    const out = doc.createElement('button');
    out.className = 'svc-open';
    out.type = 'button';
    out.textContent = '↗';
    out.title = 'Open in a new browser tab';
    out.setAttribute('aria-label', `Open ${s.name} in a new tab`);
    out.addEventListener('click', () => { try { this.win.open(openAddress(s), '_blank', 'noopener'); } catch (e) { /* blocked */ } });
    const close = doc.createElement('button');
    close.className = 'svc-close';
    close.type = 'button';
    close.textContent = '×';
    close.title = 'Close this tab (the service keeps running)';
    close.setAttribute('aria-label', `Close ${s.name}`);
    close.addEventListener('click', () => this.close(unit));
    head.append(name, out, close);
    const frame = doc.createElement('iframe');
    frame.src = openAddress(s);
    frame.title = s.name;
    el.append(head, frame);
    unit.region.appendChild(el);
    unit.serviceCover = { name: s.name, url: s.url, el };
    return unit.serviceCover;
  }

  // A window picked in the page while hosted: the app's service region (if the page asked
  // for one since its last close) gives way to the window. The service runs on.
  closeHosted() {
    if (!this.hostedDisplay || !this.hostShown) return false;
    this.hostShown = false;
    return this.host.close?.() === true;
  }

  // Close the service shown over `unit` (× or a window picked there). The service runs on.
  close(unit) {
    const c = unit?.serviceCover;
    if (!c) return false;
    c.el.remove();
    unit.serviceCover = null;
    unit._seenItem = null;
    this.mgr._refreshToolbar?.();
    return true;
  }

  // The service item a view shows over its live view, or null.
  itemOf(view) {
    const c = view?.serviceCover;
    return c ? serviceItem(c.name, { url: c.url }) : null;
  }

  // The list changed: covers of removed services close, URLs follow, lists repaint.
  _changed() {
    for (const u of this.mgr.units || []) {
      const c = u.serviceCover;
      if (!c) continue;
      const s = this.model.launcher ? this.model.byName(c.name) : null;
      if (!s || displayMode(s) !== 'iframe') this.close(u);
      else if (s.url !== c.url) this._cover(u, s);
    }
    try {
      this.mgr.sidebar?.requestUpdate?.();
      this.mgr.pip?.servicesChanged?.();
      this.mgr._pruneDeletedItems?.();
      this.mgr._refreshToolbar?.();
      this.mgr.expose?._refresh?.();
      this.mgr.lastUsedPanel?.refreshOrder?.(true);
    } catch (e) { /* not drawn yet */ }
  }
}

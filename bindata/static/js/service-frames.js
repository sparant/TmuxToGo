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
import { clearStoredLaunchToken } from './launch-fragment.js';
import { ServicesModel, displayMode, openAddress } from './services.js';
import { serviceItem, serviceNameOf } from './view-item.js';
import { AddressHistory } from './service-history.js';
import { queryLocation, parseAddress, frameAddress, fitLeft } from './service-address.js';

// How often the list (and each service's liveness) is asked again while the page runs.
export const SERVICES_POLL_MS = 30000;

const STYLE = `
.service-cover { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column;
  background: var(--term-bg, #111); }
.service-cover .svc-head { display: flex; align-items: center; gap: 8px; padding: 2px 8px;
  font: 13px var(--wt-ui-font); color: var(--wt-c-dddddd, #ddd); background: var(--wt-c-16213e, #16213e);
  border-bottom: 1px solid var(--wt-c-2a2f3f, #2a2f3f); min-height: 24px; }
.service-cover .svc-head { position: relative; }
.service-cover .svc-name { flex: 0 1 auto; max-width: 30%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.service-cover .svc-addr { flex: 1; min-width: 0; font: inherit; color: inherit; background: transparent;
  border: 0; border-radius: 3px; padding: 1px 4px; outline: none; text-overflow: clip; }
.service-cover .svc-addr:hover { background: var(--wt-c-1d3157, #1d3157); }
.service-cover .svc-addr:focus { background: var(--wt-c-0b1020, #0b1020); box-shadow: 0 0 0 1px var(--wt-c-4a5a78, #4a5a78); }
.service-cover .svc-msg { position: absolute; left: 8px; top: 100%; z-index: 1; padding: 2px 8px; font-size: 12px;
  background: var(--wt-c-16213e, #16213e); color: var(--wt-c-ffc9a3, #ffc9a3); border: 1px solid var(--wt-c-2a2f3f, #2a2f3f);
  border-radius: 0 0 4px 4px; }
.service-cover .svc-head button:disabled { opacity: 0.3; cursor: default; }
.service-cover .svc-head button { background: none; border: 0; color: inherit; cursor: pointer; font-size: 14px; }
.service-cover iframe { flex: 1; border: 0; width: 100%; background: #fff;
  /* The root says color-scheme: dark (scrollbars), and a frame's prefers-color-scheme follows the used
     color-scheme of its element: without this every service drew its dark theme. 'light dark' hands the
     service the system's own preference, as in a normal tab. */
  color-scheme: light dark; }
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
      onStale: () => clearStoredLaunchToken(win),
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
  get stale() { return this.model.stale; }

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
    const mkNav = (cls, glyph, title) => {
      const b = doc.createElement('button');
      b.className = cls;
      b.type = 'button';
      b.textContent = glyph;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.disabled = true;
      return b;
    };
    const back = mkNav('svc-back', '◀', 'Back');
    const fwd = mkNav('svc-forward', '▶', 'Forward');
    const addr = doc.createElement('input');
    addr.className = 'svc-addr';
    addr.type = 'text';
    addr.spellcheck = false;
    addr.autocomplete = 'off';
    addr.setAttribute('aria-label', `Address in ${s.name}`);
    const msg = doc.createElement('span');
    msg.className = 'svc-msg';
    msg.hidden = true;
    msg.setAttribute('role', 'alert');
    const out = doc.createElement('button');
    out.className = 'svc-open';
    out.type = 'button';
    out.textContent = '↗';
    out.title = 'Open in a new browser tab';
    out.setAttribute('aria-label', `Open ${s.name} in a new tab`);
    out.addEventListener('click', () => {
      // The current address, not the service root (the sign-in carries the path to it).
      const cur = this.model.byName(s.name) || s;
      try { this.win.open(frameAddress(cur, cover.path), '_blank', 'noopener'); } catch (e) { /* blocked */ }
    });
    const close = doc.createElement('button');
    close.className = 'svc-close';
    close.type = 'button';
    close.textContent = '×';
    close.title = 'Close this tab (the service keeps running)';
    close.setAttribute('aria-label', `Close ${s.name}`);
    close.addEventListener('click', () => this.close(unit));
    head.append(back, fwd, name, addr, out, close, msg);
    const frame = doc.createElement('iframe');
    frame.src = openAddress(s);
    frame.title = s.name;
    el.append(head, frame);
    unit.region.appendChild(el);
    const cover = { name: s.name, url: s.url, el, path: s.path || '/', seq: 0, history: new AddressHistory() };
    unit.serviceCover = cover;
    this._wireAddress(cover, { doc, addr, msg, frame, back, fwd });
    return cover;
  }

  // The bar's address field (item 289): the frame's current path as the launcher saw it,
  // updated when the frame loads (no timer); Enter goes to the typed path on the service's
  // own origin, Escape restores.
  _wireAddress(cover, { doc, addr, msg, frame, back, fwd }) {
    const token = this.win.webtmux_launch_token || '';
    const fetchFn = typeof this.win.fetch === 'function' ? this.win.fetch.bind(this.win) : null;
    let ctx = null;
    try { ctx = doc.createElement('canvas').getContext('2d'); } catch (e) { /* no canvas */ }
    const shown = () => {
      if (doc.activeElement === addr) return;
      let text = cover.path;
      try {
        if (ctx && addr.clientWidth > 0) {
          const cs = (doc.defaultView || this.win).getComputedStyle(addr);
          ctx.font = cs.font;
          const room = addr.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0);
          text = fitLeft(cover.path, room, (t) => ctx.measureText(t).width);
        }
      } catch (e) { /* show it whole */ }
      addr.value = text;
      addr.title = cover.path;
    };
    cover.refit = shown;
    const hist = cover.history;
    const buttons = () => { back.disabled = !hist.canBack; fwd.disabled = !hist.canForward; };
    // ◀ ▶: the bar's own list (the frame's history is not reachable). Only the service's origin.
    const step = (path) => {
      const s = this.model.byName(cover.name);
      if (path === null || !s) { buttons(); return; }
      cover.path = path;
      cover.seq++; // an answer on its way is about the page before this one
      say('');
      frame.src = frameAddress(s, path);
      buttons();
      shown();
    };
    back.addEventListener('click', () => step(hist.back()));
    fwd.addEventListener('click', () => step(hist.forward()));
    const say = (text) => { msg.textContent = text; msg.hidden = !text; };
    shown();
    try { new (this.win.ResizeObserver || ResizeObserver)(() => shown()).observe(addr); } catch (e) { /* no observer */ }
    frame.addEventListener('load', async () => {
      if (!fetchFn) return;
      const seq = ++cover.seq;
      const p = await queryLocation(fetchFn, cover.name, token);
      if (seq !== cover.seq || !cover.el.isConnected) return;
      hist.loaded(p);
      buttons();
      if (p === null) return;
      cover.path = p;
      say('');
      shown();
    });
    addr.addEventListener('focus', () => { addr.value = cover.path; addr.select(); });
    addr.addEventListener('blur', () => { say(''); shown(); });
    addr.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault(); ev.stopPropagation();
        say('');
        addr.blur();
      } else if (ev.key === 'Enter') {
        ev.preventDefault(); ev.stopPropagation();
        const s = this.model.byName(cover.name);
        if (!s) return;
        const r = parseAddress(addr.value, s);
        if (!r.ok) { say(r.message); return; }
        say('');
        hist.go(r.path);
        step(r.path);
        addr.blur();
      } else {
        ev.stopPropagation(); // typing here is not the terminal's
      }
    });
    addr.addEventListener('input', () => say(''));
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

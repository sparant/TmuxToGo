// Services on the desktop page (item 106, phase 3): the wiring between the
// ServicesModel (services.js, DOM-free) and the SplitManager.
//
// A service item is shown the way the launcher says it can be:
//   iframe  a cover over the focused pane (like a reader over a live view): a strip with
//           its name, "Open in a new tab" and ×, then the service at its local address.
//           × closes the service (its frame and history go) and leaves it running. Anything
//           else shown in that pane (a window, a capture, another service) only HIDES it: an
//           opened service stays resident until closed, and comes back with the same frame
//           (no reload), address, ◀ ▶ history and scroll (item 292; service-residents.js).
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
import { ResidentServices } from './service-residents.js';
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
/* A resident that is not shown keeps its frame (moving or display:none would reload it): it is only
   invisible, out of reach of the pointer, the tab order and the accessibility tree. */
.service-cover[data-shown="0"] { visibility: hidden; pointer-events: none; }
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
    // Every opened service, shown or not, until closed (item 292). The only owner of the frames.
    this.residents = new ResidentServices();
    this._tracking = false;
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

  // Show service `s` over `unit`: its resident frame (made the first time, or again at its own
  // address when its element was lost with a closed pane), whatever else this pane showed hidden.
  _cover(unit, s) {
    const doc = unit.region.ownerDocument;
    ensureStyle(doc);
    let e = this.residents.get(s.name);
    const lost = e && !e.el.isConnected ? e : null;
    if (lost) { this.residents.close(s.name); e = null; }
    this._home = unit.region;
    if (!e) e = this.residents.open(s.name, () => this._build(doc, s, lost));
    // Shown in one place at a time: another pane that showed it lets go (its frame stays).
    for (const u of this.mgr.units || []) if (u !== unit && u.serviceCover === e) { u.serviceCover = null; u._seenItem = null; }
    for (const h of this.residents.show(s.name, unit)) this._apply(h);
    unit.serviceCover = e;
    this._apply(e);
    return e;
  }

  // Draw one entry's visible state: shown (placed over its pane) or hidden (kept, unreachable).
  _apply(e) {
    const shown = !!e.shown;
    e.el.dataset.shown = shown ? '1' : '0';
    e.el.inert = !shown;
    if (shown) e.el.removeAttribute('aria-hidden'); else e.el.setAttribute('aria-hidden', 'true');
    if (!shown) {
      for (const u of this.mgr.units || []) if (u.serviceCover === e) { u.serviceCover = null; u._seenItem = null; }
      return;
    }
    this._place(e);
  }

  // The frame is never re-parented (that reloads it): in its own pane it fills it, over another
  // pane it overlays that pane's box and follows it.
  _place(e) {
    const region = e.place?.region;
    const st = e.el.style;
    if (!region) return;
    if (e.el.parentNode === region) {
      st.position = ''; st.left = st.top = st.width = st.height = ''; st.inset = '';
      return;
    }
    this._follow(e);
    this._track();
  }

  _follow(e) {
    const r = e.place?.region?.getBoundingClientRect?.();
    if (!r) return;
    const st = e.el.style;
    st.position = 'fixed'; st.inset = 'auto';
    st.left = `${r.left}px`; st.top = `${r.top}px`; st.width = `${r.width}px`; st.height = `${r.height}px`;
  }

  // While a frame overlays a pane that is not its home, keep it on that pane's box.
  _track() {
    const raf = this.win.requestAnimationFrame;
    if (this._tracking || typeof raf !== 'function') return;
    this._tracking = true;
    const tick = () => {
      const live = this.residents.entries().filter((e) => e.shown && e.place?.region && e.el.parentNode !== e.place.region);
      for (const e of live) this._follow(e);
      if (live.length) raf.call(this.win, tick); else this._tracking = false;
    };
    raf.call(this.win, tick);
  }

  _build(doc, s, lost) {
    const home = this._home;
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
    close.addEventListener('click', () => this.closeService(cover.name));
    head.append(back, fwd, name, addr, out, close, msg);
    const frame = doc.createElement('iframe');
    frame.src = openAddress(s);
    frame.title = s.name;
    el.append(head, frame);
    home.appendChild(el);
    const cover = { name: s.name, url: s.url, el, frame, path: s.path || '/', seq: 0, history: new AddressHistory() };
    if (lost) { cover.path = lost.path; cover.history = lost.history; frame.src = frameAddress(s, lost.path); }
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

  // × on a service: it closes for good (frame and history go); the service keeps running.
  close(unit) {
    const c = unit?.serviceCover;
    return c ? this.closeService(c.name) : false;
  }

  closeService(name) {
    const e = this.residents.close(name);
    if (!e) return false;
    e.el.remove();
    for (const u of this.mgr.units || []) {
      if (u.serviceCover === e) { u.serviceCover = null; u._seenItem = null; }
    }
    this.mgr._refreshToolbar?.();
    return true;
  }

  // Something else is shown in `unit` (a window, a capture, a mark): the service there steps
  // aside and stays open. Its frame is not touched.
  hide(unit) {
    const c = unit?.serviceCover;
    if (!c) return false;
    this.residents.hide(c.name);
    this._apply(c);
    unit.serviceCover = null;
    unit._seenItem = null;
    this.mgr._refreshToolbar?.();
    return true;
  }

  // A reconnect that rebuilt the view: every resident reloads at its own current address.
  reloadResident() {
    for (const e of this.residents.entries()) {
      const s = this.model.byName(e.name);
      if (!s) continue;
      e.seq++;
      e.frame.src = frameAddress(s, e.path);
    }
  }

  // The service item a view shows over its live view, or null.
  itemOf(view) {
    const c = view?.serviceCover;
    return c ? serviceItem(c.name, { url: c.url }) : null;
  }

  // The list changed: residents of removed services close, URLs follow, lists repaint.
  _changed() {
    for (const e of this.residents.entries()) {
      const s = this.model.launcher ? this.model.byName(e.name) : null;
      if (!s || displayMode(s) !== 'iframe') this.closeService(e.name);
      else if (s.url !== e.url) {
        // Another origin now: the old path means nothing there; start at the root.
        e.url = s.url; e.path = s.path || '/'; e.seq++;
        e.history.entries.length = 0; e.history.index = -1; e.history.pending = null;
        e.frame.src = openAddress(s);
        e.refit?.();
      }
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

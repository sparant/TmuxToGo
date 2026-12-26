// Services on the desktop page (item 106, phase 3): the wiring between the
// ServicesModel (services.js, DOM-free) and the SplitManager.
//
// A service item is shown the way the launcher says it can be:
//   iframe  a cover over the focused pane (like a reader over a live view): a strip with
//           its name, "Open in a new tab" and ×, then the service at its local address.
//           × steps the pane on to the next view, the way closing a recents tab does, and the
//           instance stays: frame, history, and its place in Last used and Exposé. Anything
//           else shown in that pane (a window, a capture, another service) only HIDES it too:
//           an opened service stays resident until KILLED (the sidebar row's ×, which is the
//           only thing that removes an instance), and comes back with the same frame (no
//           reload), address, ◀ ▶ history and scroll (item 292; service-residents.js).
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
import { ServicesModel, displayMode, openAddress, linksFixed } from './services.js';
import { instanceItem, instanceIdOf, legacyServiceNameOf, KIND, kindOf } from './view-item.js';
import { ServiceInstances } from './service-instances.js';
import { commonStore, stateStore } from './state-store.js';
import { AddressHistory } from './service-history.js';
import { ResidentServices } from './service-residents.js';
import { ServiceShots, snapshotMessage, SNAPSHOT_REQUEST, SHOT_REFRESH_MS } from './service-shots.js';
import { queryFrame, parseAddress, frameAddress, fitLeft, leftService, scriptMessage } from './service-address.js';

// How often the list (and each service's liveness) is asked again while the page is on
// screen; on a network path the host says is expensive, less often (each ask is a command
// over the launcher's SSH connection). Not at all while the page is hidden: it is asked
// at once when the page is shown again (the power pass, 2026-12-26).
export const SERVICES_POLL_MS = 30000;
export const SERVICES_POLL_EXPENSIVE_MS = 90000;
export const SERVICES_RETRY_MS = 3000;

// The host injected the launch token (the iPhone app defines it before config.js runs, not replaceable).
function isHostToken(win) {
  try {
    const d = Object.getOwnPropertyDescriptor(win, 'tmuxtogo_launch_token');
    // An accessor (the app's) or a read-only value; a `var` declared by config.js is a writable value.
    return !!d && !!win.tmuxtogo_launch_token && d.configurable === false && (typeof d.get === 'function' || d.writable === false);
  } catch { return false; }
}

const STYLE = `
.service-cover { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column;
  background: var(--term-bg, #111); }
.service-cover .svc-head { display: flex; align-items: center; gap: 8px; padding: 2px 8px;
  font: 13px var(--ttg-ui-font); color: var(--ttg-c-dddddd, #ddd); background: var(--ttg-c-16213e, #16213e);
  border-bottom: 1px solid var(--ttg-c-2a2f3f, #2a2f3f); min-height: 24px; }
.service-cover .svc-head { position: relative; }
.service-cover .svc-name { flex: 0 1 auto; max-width: 30%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.service-cover .svc-addr { flex: 1; min-width: 0; font: inherit; color: inherit; background: transparent;
  border: 0; border-radius: 3px; padding: 1px 4px; outline: none; text-overflow: clip; }
.service-cover .svc-addr:hover { background: var(--ttg-c-1d3157, #1d3157); }
.service-cover .svc-addr:focus { background: var(--ttg-c-0b1020, #0b1020); box-shadow: 0 0 0 1px var(--ttg-c-4a5a78, #4a5a78); }
.service-cover .svc-msg { position: absolute; left: 8px; top: 100%; z-index: 1; padding: 2px 8px; font-size: 12px;
  background: var(--ttg-c-16213e, #16213e); color: var(--ttg-c-ffc9a3, #ffc9a3); border: 1px solid var(--ttg-c-2a2f3f, #2a2f3f);
  border-radius: 0 0 4px 4px; }
.service-cover .svc-left { position: absolute; left: 8px; right: 8px; top: 100%; z-index: 1; display: flex; flex-wrap: wrap;
  align-items: center; gap: 10px; padding: 3px 8px; font-size: 12px; background: var(--ttg-c-16213e, #16213e);
  color: var(--ttg-c-ffc9a3, #ffc9a3); border: 1px solid var(--ttg-c-2a2f3f, #2a2f3f); border-radius: 0 0 4px 4px; }
.service-cover .svc-left[hidden] { display: none; }
.service-cover .svc-head .svc-left button { font: inherit; text-decoration: underline; }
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
  if (!doc || doc.getElementById('ttg-service-style')) return;
  const st = doc.createElement('style');
  st.id = 'ttg-service-style';
  st.textContent = STYLE;
  doc.head.appendChild(st);
}

function storageOf(win) { try { return win.localStorage || null; } catch { return null; } }

export class ServiceFrames {
  constructor(mgr, { win = globalThis, model = null, store = commonStore, strip = stateStore, shots = null } = {}) {
    this.mgr = mgr;
    this.win = win;
    const send = (payload) => {
      const MSG_SET_SERVICES = 'n';   // TmuxSetServices (terminal-unit.js MSG)
      const u = mgr.focusedUnit?.isConnected?.() ? mgr.focusedUnit : (mgr.units || []).find((x) => x.isConnected?.());
      return !!u && u.sendMessage(MSG_SET_SERVICES, payload) !== false;
    };
    this.model = model || new ServicesModel({
      fetch: typeof win.fetch === 'function' ? win.fetch.bind(win) : null,
      token: win.tmuxtogo_launch_token || '',
      send,
      onStale: () => clearStoredLaunchToken(win),
      hostToken: isHostToken(win),
    });
    this.model.subscribe(() => this._changed());
    this._timer = null;
    // Every opened service, shown or not, until closed (item 292). The only owner of the frames.
    this.residents = new ResidentServices();
    this._tracking = false;
    // The instances (item 292 step 2): shared by every browser on this machine (common state).
    // A resident (frame) is made for an instance when it is first shown here.
    this.store = store;
    this.strip = strip;   // the store that holds the recents and pins (migrated once both are loaded)
    this.instances = new ServiceInstances(store);
    this.instances.subscribe?.(() => this._instancesChanged());
    // Item 298: what the fix-links script in a service's frame says (checked per frame).
    win.addEventListener?.('message', (ev) => this._onFrameMessage(ev));
    // Item 354: each instance's last picture (only what the service itself sends; service-shots.js).
    this.shots = shots || new ServiceShots(storageOf(win));
    this.shots.subscribe(() => this._shotsChanged());
    this._shotTimer = null;
    store.onFirstLoad?.(() => { this._migrateLegacy(); this._instancesChanged(); });
    strip.onFirstLoad?.(() => this._migrateLegacy());
  }

  // The last picture of instance `item`, a data URL, or '' (never captured).
  shot(item) {
    const id = instanceIdOf(item);
    return id ? this.shots.get(id) : '';
  }

  // Ask a resident's frame for a picture. Only that frame, only at its service's origin; a page
  // without the helper (integrations/service-snapshot-helper.js) never answers.
  requestShot(e) {
    const s = this.model.byName(e?.service);
    const w = e?.frame?.contentWindow;
    if (!s || !w) return false;
    try { w.postMessage(SNAPSHOT_REQUEST, new URL(s.url).origin); return true; } catch { return false; }
  }

  // The host's own picture of instance `id` (bare; `servicePreview`, item 354c). Only a known
  // instance keeps one; it need not be shown (the host sends it as its region closes, and the
  // instance is stepped aside by the time it arrives).
  putHostShot(id, image) {
    if (!this.instances?.has?.(id)) return false;
    return this.shots.put(id, image, { force: true });
  }

  // While a service is shown on a page on screen, it is asked for a picture now and then;
  // with none shown (the app draws its services in its own views) or the page hidden, no
  // timer runs at all. Re-checked whenever an entry is shown or hidden (_apply) and when
  // the page's visibility changes.
  _syncShotTimer() {
    const want = this._pageShown() && this.residents.entries().some((e) => e.shown);
    if (!want) {
      if (this._shotTimer) { this.win.clearInterval?.(this._shotTimer); this._shotTimer = null; }
      return;
    }
    if (this._shotTimer || typeof this.win.setInterval !== 'function') return;
    this._shotTimer = this.win.setInterval(() => {
      for (const e of this.residents.entries()) if (e.shown) this.requestShot(e);
    }, SHOT_REFRESH_MS);
  }

  _pageShown() {
    return this.win.document?.visibilityState !== 'hidden';
  }

  // The services list's own poll: SERVICES_POLL_MS (SERVICES_POLL_EXPENSIVE_MS on an
  // expensive path) while the page is shown, none while it is hidden.
  _armPoll() {
    if (this._timer) { this.win.clearInterval?.(this._timer); this._timer = null; }
    if (!this._started || !this._pageShown() || typeof this.win.setInterval !== 'function') return;
    this._timer = this.win.setInterval(() => this._refreshAndRetry(), this._expensive ? SERVICES_POLL_EXPENSIVE_MS : SERVICES_POLL_MS);
  }

  // The host's word on the network path (SplitManager.setNetworkPath).
  setExpensivePath(expensive) {
    const e = expensive === true;
    if (e === !!this._expensive) return;
    this._expensive = e;
    this._armPoll();
  }

  _onVisibility() {
    this._syncShotTimer();
    const was = !!this._timer;
    this._armPoll();
    // Shown again after a while: the list may have moved meanwhile, ask now.
    if (!was && this._timer) this._refreshAndRetry();
  }

  _shotsChanged() {
    try {
      this.mgr.pip?.servicesChanged?.();
      this.mgr.expose?._refresh?.();
      this.mgr.lastUsedPanel?.refreshOrder?.(true);
    } catch (e) { /* not drawn yet */ }
  }

  start() {
    this._started = true;
    this._syncShotTimer();
    this._refreshAndRetry();
    this._armPoll();
    if (!this._watchingVisibility) {
      this._watchingVisibility = true;
      this.win.document?.addEventListener?.('visibilitychange', () => this._onVisibility());
    }
  }

  // One ask; when it failed while a list is shown, ask again soon so a transient failure is not left
  // standing for a whole poll period (the list is kept meanwhile, ServicesModel).
  async _refreshAndRetry() {
    await this.model.refresh();
    if (this.model.failures > 0 && this.model.launcher) this.win.setTimeout?.(() => this.model.refresh(), SERVICES_RETRY_MS);
  }

  // After an edit: the server writes @ttg_services, the launcher reads it on its next list.
  refreshSoon() {
    const later = (ms) => this.win.setTimeout?.(() => this.model.refresh(), ms);
    later(300);
    later(1500);
  }

  get launcher() { return this.model.launcher; }
  get stale() { return this.model.stale; }

  // The items the lists show: the instances, in list order (empty without a launcher). Never a
  // registered service (item 292).
  items() {
    if (!this.model.launcher) return [];
    return this.instances.all().filter((i) => this.model.byName(i.service)).map((i) => instanceItem(i.id, { name: i.name, service: i.service }));
  }

  // The item's instance ({id, service, name, path, order}), or null.
  instanceOf(item) {
    const id = instanceIdOf(item);
    return id ? this.instances.get(id) : null;
  }

  // The registered service of an instance item, shown under the instance's own name:
  // { ...service, name: <instance name>, service: <service name>, instanceId }.
  info(item) {
    const inst = this.instanceOf(item);
    const s = inst ? this.model.byName(inst.service) : null;
    return s ? { ...s, name: inst.name, service: s.name, instanceId: inst.id } : null;
  }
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

  // Show an instance item: an iframe cover over the focused pane, or (the app) its own region.
  // quiet: no visit (the last-used walk's hops).
  open(item, { quiet = false } = {}) {
    if (kindOf(item) === KIND.SERVICE) return this.openService(legacyServiceNameOf(item), { quiet });
    const inst = this.instanceOf(item);
    const s = inst ? this.model.byName(inst.service) : null;
    if (!inst || !s) { this.mgr.showNotice?.(`${item?.name ? `The service ${item.name}` : 'This service'} is not open or configured any more.`); return false; }
    const it = instanceItem(inst.id, { name: inst.name, service: s.name });
    if (this.hostedDisplay) {
      if (!s.url || this.host.open(s, inst.id) !== true) return false;
      this.hostShown = true;
      this.hostShownId = inst.id;
      this.hostShownAddress = openAddress(s);
      if (!quiet) this.mgr.noteItemAccess(it);
      this.mgr._refreshToolbar?.();   // the sidebar's rows: none current while it shows
      return true;
    }
    if (displayMode(s, { hosted: false }) !== 'iframe') return this._openTab(s, it, quiet);
    const pane = this.mgr.focusedUnit;
    if (!pane?.region) return false;
    // A reader over that pane steps aside for the instance (both are covers).
    if (pane.cover) this.mgr._reveal?.(pane);
    this._cover(pane, inst, s);
    if (!quiet) this.mgr.noteItemAccess(it);
    this.mgr._refreshToolbar?.();
    return true;
  }

  // The instance the app's region shows now (its id), or null: none shown, or it was closed since.
  hostShownInstance() {
    return this.hostedDisplay && this.hostShown && this.hostShownId && this.instances.get(this.hostShownId) ? this.hostShownId : null;
  }

  // The shown instance as a view item (hostShownInstance), or null: what the app's region shows over
  // the focused view, which itself still holds the window under it (the last-used walk starts here).
  hostShownItem() {
    const i = this.instances.get(this.hostShownInstance());
    return i ? instanceItem(i.id, { name: i.name, service: i.service }) : null;
  }

  // The keys to the frame of instance `item`, when it is shown (a pick's focus, item 296).
  focusFrame(item) {
    const e = this.residents.get(item?.id);
    if (!e?.frame || !e.shown) return false;
    try { e.frame.focus(); } catch (_) { return false; }
    return true;
  }

  // A service that cannot be framed opens in a normal browser tab at its local address.
  _openTab(s, it, quiet) {
    try { this.win.open(openAddress(s), '_blank', 'noopener'); } catch (e) { /* blocked: the notice says where */ }
    if (it && !quiet) this.mgr.noteItemAccess(it);
    return true;
  }

  // Open registered service `name` as a NEW instance (the registered row's Open) and show it. A
  // service that cannot be framed has nothing to hold: it opens in a browser tab, no instance.
  openNew(name, { quiet = false } = {}) {
    const s = this.model.byName(name);
    if (!s) { this.mgr.showNotice?.(`The service ${name} is not configured any more.`); return false; }
    if (!this.hostedDisplay && displayMode(s, { hosted: false }) !== 'iframe') return this._openTab(s, null, quiet);
    const inst = this.instances.create(name, { path: s.path || '/' });
    if (!inst) { this.mgr.showNotice?.('Not connected: try again in a moment.'); return false; }
    return this.open(instanceItem(inst.id, { name: inst.name, service: name }), { quiet });
  }

  // The item of the first instance of `name`, made when there is none; null when the service is not
  // configured or the instance cannot be made (the app's openService picks it).
  ensureItem(name) {
    const s = this.model.byName(name);
    if (!s) return null;
    const i = this.instances.byService(name)[0] || this.instances.create(name, { path: s.path || '/' });
    return i ? instanceItem(i.id, { name: i.name, service: name }) : null;
  }

  // The first instance of `name`, or a new one (the app's openService, a legacy pick).
  openService(name, { quiet = false } = {}) {
    const have = this.instances.byService(name)[0];
    if (have) return this.open(instanceItem(have.id, { name: have.name, service: name }), { quiet });
    return this.openNew(name, { quiet });
  }

  // Show instance `inst` of service `s` over `unit`: its resident frame (made the first time it is
  // shown here, at its saved path, or again when its element was lost with a closed pane), whatever
  // else this pane showed hidden.
  _cover(unit, inst, s) {
    const doc = unit.region.ownerDocument;
    ensureStyle(doc);
    let e = this.residents.get(inst.id);
    const lost = e && !e.el.isConnected ? e : null;
    if (lost) { this.residents.close(inst.id); e = null; }
    this._home = unit.region;
    if (!e) e = this.residents.open(inst.id, () => this._build(doc, inst, s, lost));
    // Shown in one place at a time: another pane that showed it lets go (its frame stays).
    for (const u of this.mgr.units || []) if (u !== unit && u.serviceCover === e) { u.serviceCover = null; u._seenItem = null; }
    for (const h of this.residents.show(inst.id, unit)) this._apply(h);
    unit.serviceCover = e;
    this._apply(e);
    return e;
  }

  // Draw one entry's visible state: shown (placed over its pane) or hidden (kept, unreachable).
  _apply(e) {
    const shown = !!e.shown;
    this._syncShotTimer();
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

  _build(doc, inst, s, lost) {
    const home = this._home;
    const el = doc.createElement('div');
    el.className = 'service-cover';
    el.dataset.service = inst.id;
    el.dataset.serviceName = s.name;
    const head = doc.createElement('div');
    head.className = 'svc-head';
    const name = doc.createElement('span');
    name.className = 'svc-name';
    name.textContent = `◍ ${inst.name}`;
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
    addr.setAttribute('aria-label', `Address in ${inst.name}`);
    const msg = doc.createElement('span');
    msg.className = 'svc-msg';
    msg.hidden = true;
    msg.setAttribute('role', 'alert');
    const out = doc.createElement('button');
    out.className = 'svc-open';
    out.type = 'button';
    out.textContent = '↗';
    out.title = 'Open in a new browser tab';
    out.setAttribute('aria-label', `Open ${inst.name} in a new tab`);
    out.addEventListener('click', () => {
      // The current address, not the service root (the sign-in carries the path to it).
      const cur = this.model.byName(cover.service) || s;
      try { this.win.open(frameAddress(cur, cover.path), '_blank', 'noopener'); } catch (e) { /* blocked */ }
    });
    const close = doc.createElement('button');
    close.className = 'svc-close';
    close.type = 'button';
    close.textContent = '×';
    close.title = 'Switch to the next view (the service stays open in Last used and Exposé)';
    close.setAttribute('aria-label', `Leave ${inst.name}`);
    close.addEventListener('click', () => this.stepAside(cover.id));
    // Item 298: the frame loaded something the launcher never saw.
    const left = doc.createElement('span');
    left.className = 'svc-left';
    left.hidden = true;
    left.setAttribute('role', 'status');
    const leftText = doc.createElement('span');
    leftText.textContent = 'This link left the service';
    const leftOut = mkNav('svc-left-open', 'Open in browser', 'Open in browser');
    const leftBack = mkNav('svc-left-back', 'Back', `Back to ${inst.name}`);
    leftOut.disabled = leftBack.disabled = false;
    leftOut.addEventListener('click', () => out.click());
    left.append(leftText, leftOut, leftBack);
    head.append(back, fwd, name, addr, out, close, msg, left);
    const frame = doc.createElement('iframe');
    frame.src = frameAddress(s, inst.path);
    frame.title = inst.name;
    el.append(head, frame);
    home.appendChild(el);
    const cover = { id: inst.id, service: s.name, url: s.url, el, frame, nameEl: name, path: inst.path, seq: 0, history: new AddressHistory(),
      fix: linksFixed(s), loads: 0, spoke: false, expect: inst.path };
    if (lost) { cover.path = lost.path; cover.expect = lost.path; cover.history = lost.history; frame.src = frameAddress(s, lost.path); }
    this._wireAddress(cover, { doc, addr, msg, frame, back, fwd, left, leftBack });
    return cover;
  }

  // The bar's address field (item 289): the frame's current path as the launcher saw it,
  // updated when the frame loads (no timer); Enter goes to the typed path on the service's
  // own origin, Escape restores.
  _wireAddress(cover, { doc, addr, msg, frame, back, fwd, left, leftBack }) {
    const token = this.win.tmuxtogo_launch_token || '';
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
      const s = this.model.byName(cover.service);
      if (path === null || !s) { buttons(); return; }
      cover.path = path;
      cover.expect = path;
      cover.seq++; // an answer on its way is about the page before this one
      say('');
      left.hidden = true;
      frame.src = frameAddress(s, path);
      buttons();
      shown();
    };
    back.addEventListener('click', () => step(hist.back()));
    fwd.addEventListener('click', () => step(hist.forward()));
    const say = (text) => { msg.textContent = text; msg.hidden = !text; };
    shown();
    try { new (this.win.ResizeObserver || ResizeObserver)(() => shown()).observe(addr); } catch (e) { /* no observer */ }
    // The frame is at `p`: the bar, the saved address.
    const at = (p) => {
      buttons();
      if (p === null) return;
      cover.path = p;
      this.instances.setPath(cover.id, p);   // a reload brings it back here
      say('');
      shown();
    };
    // From the fix-links script: a new document's address, or an in-page change.
    cover.moved = (path, how) => {
      cover.seq++;
      if (how === 'load') cover.spoke = true;
      left.hidden = true;
      hist.moved(path, how);
      at(path);
    };
    cover.goTo = (path) => { hist.go(path); step(path); };
    leftBack.addEventListener('click', () => { hist.pending = hist.index; step(cover.path); });
    frame.addEventListener('load', async () => {
      this.win.setTimeout?.(() => this.requestShot(cover), 1500);   // item 354: a first picture
      if (!fetchFn) return;
      const spoke = cover.spoke;   // the script already gave this document's address
      cover.spoke = false;
      const asked = cover.expect;   // the address we sent the frame to, if this load is ours
      cover.expect = null;
      const seq = ++cover.seq;
      const r = await queryFrame(fetchFn, cover.service, token);
      if (seq !== cover.seq || !cover.el.isConnected) return;
      const gone = !spoke && leftService(cover.loads, r, this.model.byName(cover.service));
      if (r) cover.loads = r.loads;
      left.hidden = !gone;
      if (gone) { hist.pending = null; return; }
      if (spoke) return;
      // The launcher's path has no #fragment; the history keeps the one we asked for (item 325).
      const p = r ? hist.loaded(r.path, asked) : null;
      at(p);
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
        const s = this.model.byName(cover.service);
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

  _onFrameMessage(ev) {
    for (const e of this.residents.entries()) {
      const s = this.model.byName(e.service);
      const snap = snapshotMessage(ev, { frameWindow: e.frame?.contentWindow, service: s });
      if (snap) { this.shots.put(e.id, snap.image); return; }
      const m = scriptMessage(ev, { frameWindow: e.frame?.contentWindow, service: s });
      if (!m) continue;
      if (m.kind === 'location') e.moved(m.path, m.how);
      else if (e.shown) {
        // Another service, asked for by a click: only while the click is the person's.
        if (this.win.navigator?.userActivation?.isActive === false) return;
        const other = this.model.services.find((x) => (x.remotePort || x.port) === m.port && x.name !== e.service);
        if (other) this.openAt(other.name, m.path);
      }
      return;
    }
  }

  // Show service `name` at `path`: its first instance (made when there is none).
  openAt(name, path) {
    const s = this.model.byName(name);
    if (!s) return false;
    if (!this.hostedDisplay && displayMode(s, { hosted: false }) !== 'iframe') {
      try { this.win.open(frameAddress(s, path), '_blank', 'noopener'); } catch (e) { /* blocked */ }
      return true;
    }
    let i = this.instances.byService(name)[0];
    if (!i) i = this.instances.create(name, { path });
    if (!i) return false;
    const resident = this.residents.get(i.id);
    if (resident) resident.goTo(path); else this.instances.setPath(i.id, path);
    return this.open(instanceItem(i.id, { name: i.name, service: name }));
  }

  // A window picked in the page while hosted: the app's service region (if the page asked
  // for one since its last close) gives way to the window. The service runs on.
  closeHosted() {
    if (!this.hostedDisplay || !this.hostShown) return false;
    this.hostShown = false;
    this.hostShownId = null;
    this.hostShownAddress = '';
    this.mgr._refreshToolbar?.();
    return this.host.close?.() === true;
  }

  // The launcher's list changed while the app's region shows an instance (hosted): when that
  // instance's sign-in address is no longer the one the app was given (the app resumed a dropped
  // connection with a new launcher: a new ticket, or a new local port), the app is handed the new
  // one, the same openService a pick posts, marked `renewed` (no visit). The old cookie is refused
  // by the new launcher, so without it the region reloads into "This service is private". Only an
  // actual change posts; a poll with the same list posts nothing.
  _renewHostAddress() {
    const id = this.hostShownInstance();
    if (!id || !this.model.launcher) return false;
    const s = this.model.byName(this.instances.get(id)?.service);
    const addr = s?.url ? openAddress(s) : '';
    if (!addr || addr === this.hostShownAddress) return false;
    if (this.host.open(s, id, { renewed: true }) !== true) return false;
    this.hostShownAddress = addr;
    return true;
  }

  // The bar's × (and the host's stepAsideServiceInstance): the pane moves on to the next view (the one closing a recents tab picks,
  // _pickWindowFor) and the instance stays open and listed (frame, history, Last used, Exposé).
  // Only closeInstance (the sidebar row's kill) removes it.
  stepAside(id) {
    const unit = (this.mgr.units || []).find((u) => u.serviceCover?.id === id);
    // Shown in the app's region (hosted): the region gives way, as when a window is picked.
    if (!unit) return this.hostShownInstance() === id ? this.closeHosted() : false;
    this.hide(unit);
    const next = this.mgr._pickWindowFor?.(unit);
    if (next) this.mgr._putWindowIn?.(unit, next.id, next.session, { why: 'close' });
    return true;
  }

  // The unit's instance steps aside (see stepAside); it is not closed.
  close(unit) {
    const c = unit?.serviceCover;
    return c ? this.stepAside(c.id) : false;
  }

  // Kill instance `id` (bare), for good: its frame, its record (every browser), its recents tab and pin.
  closeInstance(id) {
    const had = this.instances.has(id);
    this._dropFrame(id);
    this.shots.remove(id);
    if (had) this.instances.close(id);
    this._pruneItems();
    return had;
  }

  // Only the resident frame goes (the instance record is untouched).
  _dropFrame(id) {
    const e = this.residents.close(id);
    if (!e) return false;
    e.el.remove();
    for (const u of this.mgr.units || []) {
      if (u.serviceCover === e) { u.serviceCover = null; u._seenItem = null; }
    }
    this.mgr._refreshToolbar?.();
    return true;
  }

  // Close every instance of service `name`; returns how many.
  closeInstancesOf(name) {
    const ids = this.instances.byService(name).map((i) => i.id);
    for (const id of ids) { this._dropFrame(id); this.shots.remove(id); }
    this.instances.closeService(name);
    if (ids.length) this._pruneItems();
    return ids.length;
  }

  _pruneItems() {
    try {
      this.mgr._pruneDeletedItems?.();
      this.mgr._pruneDeletedPreview?.();
      this.mgr.sidebar?.requestUpdate?.();
      this.mgr._refreshToolbar?.();
    } catch (e) { /* not drawn yet */ }
  }

  // Something else is shown in `unit` (a window, a capture, a mark): the instance there steps
  // aside and stays open. Its frame is not touched.
  hide(unit) {
    const c = unit?.serviceCover;
    if (!c) return false;
    this.requestShot(c);   // the frame stays alive, hidden: its answer lands after this
    this.residents.hide(c.id);
    this._apply(c);
    unit.serviceCover = null;
    unit._seenItem = null;
    this.mgr._refreshToolbar?.();
    return true;
  }

  // A reconnect that rebuilt the view: every resident reloads at its own current address.
  reloadResident() {
    for (const e of this.residents.entries()) {
      const s = this.model.byName(e.service);
      if (!s) continue;
      e.seq++;
      e.expect = e.path;
      e.frame.src = frameAddress(s, e.path);
    }
  }

  // The instance item a view shows over its live view, or null.
  itemOf(view) {
    const c = view?.serviceCover;
    if (!c) return null;
    const i = this.instances.get(c.id);
    return instanceItem(c.id, { name: i?.name || c.service, service: c.service });
  }

  // The instances changed (here, or in another browser): frames of instances that are gone close,
  // names follow, lists repaint.
  _instancesChanged() {
    for (const e of this.residents.entries()) {
      const i = this.instances.get(e.id);
      if (!i) { this._dropFrame(e.id); continue; }
      e.nameEl.textContent = `◍ ${i.name}`;
      e.frame.title = i.name;
    }
    // A picture outlives nothing: the instance killed here or in another browser takes its picture.
    if (this.store.loadedOnce) this.shots.prune(this.instances.all().map((i) => i.id));
    try {
      this.mgr._refreshInstanceLabels?.();
      this.mgr.sidebar?.requestUpdate?.();
      this.mgr.pip?.servicesChanged?.();
      this.mgr._pruneDeletedItems?.();
      this.mgr._refreshToolbar?.();
      this.mgr.expose?._refresh?.();
      this.mgr.lastUsedPanel?.refreshOrder?.(true);
    } catch (e) { /* not drawn yet */ }
  }

  // Item 292 migration: a stored 'service:<name>' entry (recents, pinned) becomes one instance of
  // that service (one per name, however many places named it). Entries of a service that is not
  // configured stay as they are (they are not this machine's to drop). Idempotent.
  _migrateLegacy() {
    if (!this.model.launcher || !this.store.loadedOnce || this.strip.loadedOnce === false) return false;
    const made = new Map();
    const convert = (name) => {
      const s = this.model.byName(name);
      if (!s) return null;
      let i = made.get(name);
      if (!i) {
        i = this.instances.byService(name)[0] || this.instances.create(name, { path: s.path || '/' });
        if (i) made.set(name, i);
      }
      return i ? instanceItem(i.id, { name: i.name, service: name }) : null;
    };
    let changed = false;
    const m = this.mgr;
    if (Array.isArray(m.recentItems)) {
      m.recentItems = m.recentItems.map((e) => {
        if (kindOf(e) !== KIND.SERVICE) return e;
        const it = convert(legacyServiceNameOf(e));
        if (it) changed = true;
        return it || e;
      });
      const seen = new Set();
      m.recentItems = m.recentItems.filter((e) => { const k = `${e.session}\0${e.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
    }
    if (m.pip?.migrateLegacyRefs?.((name) => { const it = convert(name); return it && { id: it.id, name: it.name }; })) changed = true;
    if (changed) { try { m._refreshToolbar?.(); } catch (e) { /* not drawn yet */ } }
    return changed;
  }

  // The list changed: a registered service that is gone closes its instances, URLs follow, lists
  // repaint. Without a launcher nothing is closed (the instances are the machine's, not this
  // page's); only the frames go.
  _changed() {
    if (this.model.launcher) {
      for (const i of this.instances.all()) {
        const s = this.model.byName(i.service);
        if (!s) { this._dropFrame(i.id); this.instances.close(i.id); }
      }
      this._migrateLegacy();
      this._renewHostAddress();
    }
    for (const e of this.residents.entries()) {
      const s = this.model.launcher ? this.model.byName(e.service) : null;
      if (!s || displayMode(s) !== 'iframe') { this._dropFrame(e.id); continue; }
      // Fix links turned on or off: the screen loads again, with or without the script.
      const reload = e.fix !== linksFixed(s);
      e.fix = linksFixed(s);
      if (s.url !== e.url) {
        // Another origin now: the old path means nothing there; start at the root.
        e.url = s.url; e.path = s.path || '/'; e.seq++;
        this.instances.setPath(e.id, e.path);
        e.history.entries.length = 0; e.history.index = -1; e.history.pending = null;
        e.loads = 0;
        e.frame.src = openAddress(s);
        e.refit?.();
      } else if (reload) {
        e.seq++;
        e.history.pending = e.history.index >= 0 ? e.history.index : null;
        e.expect = e.path;
        e.frame.src = frameAddress(s, e.path);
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

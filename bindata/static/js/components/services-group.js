// The Services group in the Windows sidebar (item 106, phase 3): the remote machine's web
// services, each a row that shows it (SplitManager.pickItem), plus add, edit, remove and
// Detect. Edits are written whole to @wt_services through the server action
// (TmuxSetServices, ServicesModel.write); the launcher reads the option on its next list.
//
// Drawn only while the launcher answers /_launcher/services (a plain browser has no SSH
// connection to carry services). Read-only connections see the rows, not the editors.
//
// State lives on the sidebar element (`host`): host.services (ServiceFrames) and the
// editor's draft (host._svcDraft). Pure rendering otherwise.
import { html } from 'lit';
import { serviceItem } from '../view-item.js';

export const SERVICES_STYLE = `
  .services-group { margin-top: 10px; }
  .services-group h3 { display: flex; align-items: center; gap: 6px; }
  .services-group .svc-row { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
  .services-group .svc-pick { flex: 1; text-align: left; background: none; border: 0; color: inherit; cursor: pointer;
    font: inherit; padding: 2px 4px; border-radius: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .services-group .svc-pick:hover { background: var(--wt-c-2a2a2a, #2a2a2a); }
  .services-group .svc-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--wt-c-666666, #666); flex: none; }
  .services-group .svc-dot.up { background: var(--wt-c-3fb950, #3fb950); }
  .services-group .svc-port { color: var(--wt-c-888888, #888); font-size: 12px; }
  .services-group .svc-act { background: none; border: 0; color: var(--wt-c-aaaaaa, #aaa); cursor: pointer; font-size: 14px; }
  .services-group .svc-pin { opacity: 0.55; }
  .services-group .svc-pin.on { opacity: 1; color: var(--wt-c-4a9eff, #4a9eff); }
  .services-group .svc-form { display: grid; grid-template-columns: auto 1fr; gap: 4px 6px; margin: 4px 0; font-size: 13px; }
  .services-group .svc-form input { min-width: 0; }
  .services-group .svc-form .svc-buttons { grid-column: 1 / -1; display: flex; gap: 6px; }
  .services-group .svc-reach { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 2px; border: 0; padding: 0; margin: 2px 0; }
  .services-group .svc-reach label { display: flex; align-items: baseline; gap: 6px; }
  .services-group .svc-reach .svc-why { color: var(--wt-c-888888, #888); font-size: 12px; }
  .services-group .svc-public { color: var(--wt-c-d29922, #d29922); font-size: 12px; }
  .services-group .svc-err { color: var(--wt-c-ff7b72, #ff7b72); font-size: 12px; }
  .services-group .svc-detected { font-size: 13px; }
  .services-group .svc-empty { color: var(--wt-c-888888, #888); font-size: 13px; }
`;

const draftOf = (host) => host._svcDraft || null;
const setDraft = (host, d) => { host._svcDraft = d; host.requestUpdate(); };

// Open the editor: `name` an existing service's, '' for a new one (`seed` prefills it).
export function editService(host, name = '', seed = {}) {
  const s = name ? host.services.model.editable().find((x) => x.name === name) : null;
  setDraft(host, { was: name, name: s?.name ?? seed.name ?? '', port: String(s?.port ?? seed.port ?? ''), path: s?.path ?? seed.path ?? '',
    public: s?.public === true, err: '' });
}

// Save the draft. False (with the reason in the form) when the entry is bad.
export function saveService(host) {
  const d = draftOf(host);
  if (!d) return false;
  const svc = { name: d.name.trim(), port: Number(d.port), path: d.path.trim(), public: d.public === true };
  const m = host.services.model;
  try {
    const ok = d.was ? m.edit(d.was, svc) : m.add(svc);
    if (!ok) { setDraft(host, { ...d, err: 'Not connected: try again in a moment.' }); return false; }
  } catch (e) {
    setDraft(host, { ...d, err: String(e.message || e) });
    return false;
  }
  setDraft(host, null);
  host.services.refreshSoon();
  return true;
}

export function removeServiceRow(host, name) {
  try { host.services.model.remove(name); } catch (e) { return false; }
  host.services.refreshSoon();
  return true;
}

export async function detectServices(host) {
  host._svcDetecting = true;
  host.requestUpdate();
  try { await host.services.model.detect(); } finally {
    host._svcDetecting = false;
    host.requestUpdate();
  }
}

function form(host, d) {
  const field = (k) => (e) => { d[k] = e.target.value; };
  return html`
    <div class="svc-form" @click=${(e) => e.stopPropagation()} @keydown=${(e) => {
      e.stopPropagation();
      if (e.key === 'Enter') saveService(host);
      if (e.key === 'Escape') setDraft(host, null);
    }}>
      <label for="svc-name">Name</label>
      <input id="svc-name" class="svc-in-name" .value=${d.name} @input=${field('name')} placeholder="grafana">
      <label for="svc-port">Port</label>
      <input id="svc-port" class="svc-in-port" .value=${d.port} @input=${field('port')} inputmode="numeric" placeholder="3000">
      <label for="svc-path">Path</label>
      <input id="svc-path" class="svc-in-path" .value=${d.path} @input=${field('path')} placeholder="/ (optional)">
      <fieldset class="svc-reach" aria-label="Who can reach it">
        <label><input type="radio" name="svc-reach" class="svc-in-private" .checked=${!d.public}
          @change=${() => { d.public = false; host.requestUpdate(); }}> Private
          <span class="svc-why">Only webtmux can open it.</span></label>
        <label><input type="radio" name="svc-reach" class="svc-in-public" .checked=${!!d.public}
          @change=${() => { d.public = true; host.requestUpdate(); }}> Public
          <span class="svc-why">Other apps on this device can reach it at 127.0.0.1:${publicPortHint(host, d)}.</span></label>
      </fieldset>
      ${d.err ? html`<span class="svc-err">${d.err}</span>` : ''}
      <div class="svc-buttons">
        <button class="svc-save" type="button" @click=${() => saveService(host)}>Save</button>
        <button class="svc-cancel" type="button" @click=${() => setDraft(host, null)}>Cancel</button>
      </div>
    </div>`;
}

// The port a public service has (or will ask for) on this device: its current one when
// it is public already, else its remote port (taken when free, else the next free one).
function publicPortHint(host, d) {
  const s = d.was ? host.services.model.byName(d.was) : null;
  if (s?.public && s.publicPort) return String(s.publicPort);
  return d.port ? String(d.port) : '<port>';
}

// Pin a service to Pinned (or unpin it), as a window row's pin does: the SplitManager
// owns Pinned, so this only asks (webtmux-preview-pin); host.previewIds says which are in.
function pinButton(name, on) {
  const label = on ? `Unpin ${name}` : `Pin ${name} to the pinned bar`;
  const ask = () => window.dispatchEvent(new CustomEvent('webtmux-preview-pin', {
    detail: { windowId: `service:${name}`, session: '', index: '◍', name },
  }));
  return html`<button class="svc-act svc-pin ${on ? 'on' : ''}" type="button" aria-pressed=${on ? 'true' : 'false'}
    aria-label=${label} title=${label} @click=${ask}><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path
      d="M5.5 1.5h5l-.8 4.2 2.8 2.6v1.2H8.6V15l-.6.5-.6-.5V9.5H4.5V8.3l2.8-2.6z"
      fill=${on ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg></button>`;
}

export function renderServicesGroup(host) {
  const sf = host.services;
  if (sf && !sf.launcher && sf.stale) {
    return html`
    <div class="services-group" data-group="services" data-stale="1">
      <style>${SERVICES_STYLE}</style>
      <h3>Services</h3>
      <div class="svc-empty svc-stale">Reopen from the launcher to show services</div>
    </div>`;
  }
  if (!sf || !sf.launcher) return '';
  const m = sf.model;
  const ro = !!host.readOnly;
  const d = draftOf(host);
  const mgr = sf.mgr;
  const pick = (s) => mgr?.pickItem?.(serviceItem(s.name, { url: s.url }));
  return html`
    <div class="services-group" data-group="services">
      <style>${SERVICES_STYLE}</style>
      <h3>Services</h3>
      ${m.services.length ? '' : html`<div class="svc-empty">No services yet. Add one by its port on the remote machine, or Detect.</div>`}
      ${m.services.map((s) => html`
        <div class="svc-row" data-service=${s.name}>
          <span class="svc-dot ${s.alive ? 'up' : ''}" title=${s.alive ? 'Answering' : 'Not answering'}></span>
          <button class="svc-pick" type="button" title=${`${s.url}\n${s.frameable ? 'Opens in this view' : 'Opens in a new browser tab'}`}
            @click=${() => pick(s)}>◍ ${s.name} <span class="svc-port">:${s.port}${s.path || ''}</span>${s.public ? html`
              <span class="svc-public" title="Public: other apps on this device can reach it at this address">public 127.0.0.1:${s.publicPort || '?'}</span>` : ''}</button>
          ${pinButton(s.name, (host.previewIds || []).includes(`service:${s.name}`))}
          ${ro ? '' : html`
            <button class="svc-act svc-edit" type="button" aria-label=${`Edit ${s.name}`} title="Edit" @click=${() => editService(host, s.name)}>✎</button>
            <button class="svc-act svc-remove" type="button" aria-label=${`Remove ${s.name}`} title="Remove (stops forwarding it; the service keeps running)"
              @click=${() => removeServiceRow(host, s.name)}>×</button>`}
        </div>
        ${d && d.was === s.name ? form(host, d) : ''}`)}
      ${ro ? '' : html`
        ${d && !d.was ? form(host, d) : ''}
        <div class="svc-row">
          <button class="svc-add session-tab" type="button" @click=${() => editService(host, '')}>+ Add service</button>
          <button class="svc-detect session-tab" type="button" ?disabled=${!!host._svcDetecting} @click=${() => detectServices(host)}>${host._svcDetecting ? 'Detecting…' : 'Detect'}</button>
        </div>
        ${m.detected.length ? html`
          <div class="svc-detected">Listening on the remote machine:
            ${m.detected.map((p) => html`
              <div class="svc-row" data-port=${p.port}>
                <span class="svc-port">:${p.port}</span>
                <button class="svc-act svc-use" type="button" aria-label=${`Add port ${p.port}`}
                  @click=${() => editService(host, '', { name: `port-${p.port}`, port: p.port })}>+ Add</button>
              </div>`)}
          </div>` : ''}`}
    </div>`;
}

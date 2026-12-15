// The Services group in the Windows sidebar (item 106, phase 3; instances item 292): at the top the
// live instances (click shows one, double-click renames it, drag reorders, pin, × closes the
// instance only), then the registered services of the remote machine (add, edit, remove, Detect;
// Open makes a new instance). A registered row is never highlighted or pinned. Edits are written whole to @ttg_services through the server action
// (TmuxSetServices, ServicesModel.write); the launcher reads the option on its next list.
//
// Drawn only while the launcher answers /_launcher/services (a plain browser has no SSH
// connection to carry services). Read-only connections see the rows, not the editors.
//
// State lives on the sidebar element (`host`): host.services (ServiceFrames) and the
// editor's draft (host._svcDraft). Pure rendering otherwise.
import { html } from 'lit';
import { instanceItem } from '../view-item.js';
import { instanceItemId } from '../service-instances.js';
import { portsDiffer, portDiffersNote, canFixLinks, linksFixed, asksToFixLinks, linksFixedNote,
  fixLinksDialogue } from '../services.js';

// .svc-pick names its colour (the dark themes' white, which every theme maps): `inherit` took the page's
// untinted white, unreadable on the light themes (verify-chrome-themes.js, state "services").
export const SERVICES_STYLE = `
  .services-group { margin-top: 10px; }
  .services-group h3 { display: flex; align-items: center; gap: 6px; }
  .services-group .svc-row { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
  .services-group .svc-pick { flex: 1; text-align: left; background: none; border: 0; color: var(--ttg-c-ffffff, #fff); cursor: pointer;
    font: inherit; padding: 2px 4px; border-radius: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .services-group .svc-pick:hover { background: var(--ttg-c-1d3157, #1d3157); }
  .services-group .svc-mismatch { color: var(--ttg-c-888888, #888); font-size: 11px; margin: 0 0 4px 22px; }
  .services-group .svc-mismatch button, .services-group .svc-fix-set button { font: inherit; font-size: 11px; cursor: pointer; margin-left: 6px; }
  .services-group .svc-fix { margin: 2px 0 8px; padding: 8px 10px; border: 1px solid var(--ttg-c-4a9eff, #4a9eff); border-radius: 6px;
    font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
  .services-group .svc-fix p { margin: 0 0 6px; }
  .services-group .svc-fix .svc-fix-title { font-weight: 600; }
  .services-group .svc-fix .svc-fix-buttons { display: flex; gap: 8px; margin: 0 0 6px; }
  .services-group .svc-fix .svc-fix-after { color: var(--ttg-c-888888, #888); margin: 0; }
  .services-group .svc-fix-set { grid-column: 1 / -1; font-size: 12px; }
  .services-group .svc-sub { color: var(--ttg-c-888888, #888); font-size: 12px; margin: 6px 0 2px; }
  .services-group .svc-inst-row { position: relative; }
  .services-group .svc-inst-row[draggable] { cursor: grab; }
  .services-group .svc-inst-row.dragging { opacity: 0.4; }
  .services-group .svc-inst-row.drop-before::before, .services-group .svc-inst-row.drop-after::after {
    content: ''; position: absolute; left: 0; right: 0; height: 2px; background: var(--ttg-c-4a9eff, #4a9eff); }
  .services-group .svc-inst-row.drop-before::before { top: -1px; }
  .services-group .svc-inst-row.drop-after::after { bottom: -1px; }
  .services-group .svc-inst-row.active .svc-pick { background: var(--ttg-c-1d3157, #1d3157); box-shadow: inset 2px 0 0 var(--ttg-c-4a9eff, #4a9eff); }
  .services-group .svc-rename { flex: 1; min-width: 0; font: inherit; }
  .services-group .svc-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ttg-c-666666, #666); flex: none; }
  .services-group .svc-dot.up { background: var(--ttg-c-3fb950, #3fb950); }
  .services-group .svc-port { color: var(--ttg-c-888888, #888); font-size: 12px; }
  .services-group .svc-act { background: none; border: 0; color: var(--ttg-c-aaaaaa, #aaa); cursor: pointer; font-size: 14px; }
  .services-group .svc-pin { opacity: 0.55; }
  .services-group .svc-pin.on { opacity: 1; color: var(--ttg-c-4a9eff, #4a9eff); }
  .services-group .svc-form { display: grid; grid-template-columns: auto 1fr; gap: 4px 6px; margin: 4px 0; font-size: 13px; }
  .services-group .svc-form input { min-width: 0; }
  .services-group .svc-form .svc-buttons { grid-column: 1 / -1; display: flex; gap: 6px; }
  .services-group .svc-reach { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 2px; border: 0; padding: 0; margin: 2px 0; }
  .services-group .svc-reach label { display: flex; align-items: baseline; gap: 6px; }
  .services-group .svc-reach .svc-why { color: var(--ttg-c-888888, #888); font-size: 12px; }
  .services-group .svc-public { color: var(--ttg-c-d29922, #d29922); font-size: 12px; }
  .services-group .svc-err { color: var(--ttg-c-ff7b72, #ff7b72); font-size: 12px; }
  .services-group .svc-detected { font-size: 13px; }
  .services-group .svc-empty { color: var(--ttg-c-888888, #888); font-size: 13px; }
`;

const draftOf = (host) => host._svcDraft || null;
const setDraft = (host, d) => { host._svcDraft = d; host.requestUpdate(); };
// A refusal is shown under the fields: on the phone that sits under the keyboard, so once it is
// drawn the field lift (field-lift.js) brings it into view (item 312).
const showRefusal = (host, d) => {
  setDraft(host, d);
  Promise.resolve(host.updateComplete).then(() => window.dispatchEvent(new CustomEvent('tmuxtogo-lift-note')));
};

// Open the editor: `name` an existing service's, '' for a new one (`seed` prefills it).
export function editService(host, name = '', seed = {}) {
  const s = name ? host.services.model.editable().find((x) => x.name === name) : null;
  setDraft(host, { was: name, name: s?.name ?? seed.name ?? '', port: String(s?.port ?? seed.port ?? ''), path: s?.path ?? seed.path ?? '',
    public: s?.public === true, fixLinks: s?.fixLinks, err: '' });
}

// Save the draft. False (with the reason in the form) when the entry is bad.
export function saveService(host) {
  const d = draftOf(host);
  if (!d) return false;
  const svc = { name: d.name.trim(), port: Number(d.port), path: d.path.trim(), public: d.public === true,
    ...(typeof d.fixLinks === 'boolean' ? { fixLinks: d.fixLinks } : {}) };
  const m = host.services.model;
  try {
    const ok = d.was ? m.edit(d.was, svc) : m.add(svc);
    if (!ok) { showRefusal(host, { ...d, err: 'Not connected: try again in a moment.' }); return false; }
  } catch (e) {
    showRefusal(host, { ...d, err: String(e.message || e) });
    return false;
  }
  setDraft(host, null);
  host.services.refreshSoon();
  return true;
}

// Remove a registered service. Its open instances close with it, so one that has any asks first.
export function removeServiceRow(host, name, anchor = null) {
  const doit = () => {
    try { host.services.model.remove(name); } catch (e) { return false; }
    host.services.closeInstancesOf?.(name);
    host.services.refreshSoon();
    return true;
  };
  const open = host.services.instances?.count?.(name) || 0;
  if (open > 0 && host._confirm?.ask && anchor) {
    host._confirm.ask(anchor, {
      message: `Remove ${name}?\nIts ${open} open ${open === 1 ? 'view' : 'views'} will close. The service keeps running.`,
      yes: 'Remove',
      onConfirm: () => { doit(); },
    });
    return false;
  }
  return doit();
}

// ---- Fix links (item 298) -------------------------------------------------------------

// Show the dialogue for service `name` (the row's or the settings' "Fix links").
export function askFixLinks(host, name) {
  host._svcFix = name;
  setDraft(host, null);
}

// The person's answer, stored with the service. False when it could not be sent.
export function answerFixLinks(host, name, on) {
  let ok = false;
  try { ok = host.services.model.setFixLinks(name, on); } catch (e) { ok = false; }
  if (!ok) return false;
  host._svcFix = '';
  setDraft(host, null);
  host.services.refreshSoon();
  return true;
}

// Under a service's row: its port status, and the dialogue while it is asking.
function fixRows(host, s, ro) {
  const fixed = linksFixed(s);
  const asking = !ro && canFixLinks(s) && !fixed && (asksToFixLinks(s) || host._svcFix === s.name) && portsDiffer(s);
  const note = portsDiffer(s) ? (linksFixedNote(s) || portDiffersNote(s)) : '';
  const offer = !ro && !asking && !fixed && portsDiffer(s) && canFixLinks(s);
  const dlg = asking ? fixLinksDialogue(s.name, s.remotePort || s.port, s.localPort) : null;
  return html`
    ${note ? html`<div class="svc-mismatch" data-service=${s.name}>${note}${offer ? html`<button class="svc-fix-on" type="button"
      @click=${() => askFixLinks(host, s.name)}>Fix links</button>` : ''}</div>` : ''}
    ${dlg ? html`<div class="svc-fix" role="group" aria-label=${dlg.title} data-service=${s.name}>
      <p class="svc-fix-title">${dlg.title}</p>
      ${dlg.body.map((t) => html`<p>${t}</p>`)}
      <div class="svc-fix-buttons">
        <button class="svc-fix-yes session-tab" type="button" @click=${() => answerFixLinks(host, s.name, true)}>${dlg.yes}</button>
        <button class="svc-fix-no session-tab" type="button" @click=${() => answerFixLinks(host, s.name, false)}>${dlg.no}</button>
      </div>
      <p class="svc-fix-after">${dlg.after}</p>
    </div>` : ''}`;
}

// In a service's settings: the stored answer, changeable any time.
function fixSetting(host, d) {
  const s = d.was ? host.services.model.byName(d.was) : null;
  if (!s || d.public || !canFixLinks(s)) return '';
  if (linksFixed(s)) {
    return html`<div class="svc-fix-set">${linksFixedNote(s) || 'Links fixed'}<button class="svc-fix-off" type="button"
      @click=${() => answerFixLinks(host, s.name, false)}>Turn off</button></div>`;
  }
  if (!portsDiffer(s)) return '';
  return html`<div class="svc-fix-set">${portDiffersNote(s)}<button class="svc-fix-on" type="button"
    @click=${() => askFixLinks(host, s.name)}>Fix links</button></div>`;
}

// ---- the instance rows ---------------------------------------------------------------

export function startInstanceRename(host, id) {
  host._svcRename = id;
  host.requestUpdate();
  host.updateComplete?.then(() => {
    const el = host.renderRoot?.querySelector('.svc-rename');
    if (el) { el.focus(); el.select(); }
  });
}

export function commitInstanceRename(host, id, value) {
  if (host._svcRename !== id) return;
  host._svcRename = '';
  host.services.instances.rename(id, value);
  host.requestUpdate();
}

const cancelRename = (host) => { host._svcRename = ''; host.requestUpdate(); };

// The insertion gap (0..n) for a pointer over row `index` of n: above its middle, before it.
export const gapAt = (index, y, rect) => index + (y > rect.top + rect.height / 2 ? 1 : 0);

function dragOver(host, e, index) {
  if (!host._svcDrag) return;
  e.preventDefault();
  try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* synthetic */ }
  const gap = gapAt(index, e.clientY, e.currentTarget.getBoundingClientRect());
  if (host._svcDrop !== gap) { host._svcDrop = gap; host.requestUpdate(); }
}

function dragDrop(host, e) {
  e.preventDefault();
  const id = host._svcDrag;
  const gap = host._svcDrop;
  host._svcDrag = ''; host._svcDrop = -1;
  host.requestUpdate();
  if (id && gap >= 0) host.services.instances.move(id, gap);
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
    <div class="svc-form" data-ttg-lift-form @click=${(e) => e.stopPropagation()} @keydown=${(e) => {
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
          <span class="svc-why">Only tmuxtogo can open it.</span></label>
        <label><input type="radio" name="svc-reach" class="svc-in-public" .checked=${!!d.public}
          @change=${() => { d.public = true; host.requestUpdate(); }}> Public
          <span class="svc-why">Other apps on this device can reach it at 127.0.0.1:${publicPortHint(host, d)}.</span></label>
      </fieldset>
      ${fixSetting(host, d)}
      ${d.err ? html`<span class="svc-err" data-ttg-lift-note>${d.err}</span>` : ''}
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
// owns Pinned, so this only asks (tmuxtogo-preview-pin); host.previewIds says which are in.
function pinButton(id, name, on) {
  const label = on ? `Unpin ${name}` : `Pin ${name} to the pinned bar`;
  const ask = () => window.dispatchEvent(new CustomEvent('tmuxtogo-preview-pin', {
    detail: { windowId: id, session: '', index: '◍', name },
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
      <div class="svc-empty svc-stale">The launcher's key for this window is out of date. Reload the window; if that does not help, run the launcher again.</div>
    </div>`;
  }
  if (!sf || !sf.launcher) return '';
  const m = sf.model;
  const ro = !!host.readOnly;
  const d = draftOf(host);
  const mgr = sf.mgr;
  const insts = sf.instances.all().filter((i) => m.byName(i.service));
  const itemOf = (i) => instanceItem(i.id, { name: i.name, service: i.service });
  const showInst = (i) => mgr?.pickItem?.(itemOf(i));
  const dragging = host._svcDrag || '';
  const drop = host._svcDrop ?? -1;
  return html`
    <div class="services-group" data-group="services">
      <style>${SERVICES_STYLE}</style>
      <h3>Services</h3>
      ${insts.length ? html`<div class="svc-instances" data-part="instances">
        ${insts.map((i, k) => {
          const s = m.byName(i.service);
          const id = instanceItemId(i.id);
          const renaming = host._svcRename === i.id;
          return html`
        <div class="svc-row svc-inst-row ${host.focusedCover === id ? 'active' : ''} ${dragging === i.id ? 'dragging' : ''} ${dragging && drop === k ? 'drop-before' : ''} ${dragging && drop === k + 1 && k === insts.length - 1 ? 'drop-after' : ''}"
          data-instance=${i.id} data-service=${i.service} data-name=${i.name} draggable=${renaming ? 'false' : 'true'}
          @dragstart=${(e) => { host._svcDrag = i.id; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); } catch (_) { /* synthetic */ } }}
          @dragover=${(e) => dragOver(host, e, k)}
          @drop=${(e) => dragDrop(host, e)}
          @dragend=${() => { host._svcDrag = ''; host._svcDrop = -1; host.requestUpdate(); }}>
          <span class="svc-dot ${s.alive ? 'up' : ''}" title=${s.alive ? 'Answering' : 'Not answering'}></span>
          ${renaming ? html`<input class="svc-rename" .value=${i.name} aria-label=${`Name of ${i.name}`}
              @click=${(e) => e.stopPropagation()}
              @keydown=${(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitInstanceRename(host, i.id, e.target.value);
                else if (e.key === 'Escape') cancelRename(host);
              }}
              @blur=${(e) => commitInstanceRename(host, i.id, e.target.value)}>`
            : html`<button class="svc-pick svc-inst" type="button" title=${`${s.url}\nDouble-click to rename · drag to reorder`}
              @click=${() => showInst(i)} @dblclick=${() => startInstanceRename(host, i.id)}>◍ ${i.name}${i.name === i.service ? '' : html` <span class="svc-port">${i.service}</span>`}</button>`}
          ${pinButton(id, i.name, (host.previewIds || []).includes(id))}
          <button class="svc-act svc-close" type="button" aria-label=${`Close ${i.name}`} title="Close this view for good: its page and history go (the service keeps running)"
            @click=${() => sf.closeInstance(i.id)}>×</button>
        </div>`;
        })}
      </div>` : ''}
      <div class="svc-sub" data-part="registered">Registered services</div>
      ${m.services.length ? '' : html`<div class="svc-empty">No services yet. Add one by its port on the remote machine, or Detect.</div>`}
      ${m.services.map((s) => html`
        <div class="svc-row" data-service=${s.name}>
          <span class="svc-dot ${s.alive ? 'up' : ''}" title=${s.alive ? 'Answering' : 'Not answering'}></span>
          <button class="svc-pick" type="button" title=${`${s.url}\n${s.frameable ? 'Open it in a new view' : 'Opens in a new browser tab'}`}
            @click=${() => sf.openNew(s.name)}>◍ ${s.name} <span class="svc-port">:${s.port}${s.path || ''}</span>${s.public ? html`
              <span class="svc-public" title="Public: other apps on this device can reach it at this address">public 127.0.0.1:${s.publicPort || '?'}</span>` : ''}</button>
          ${ro ? '' : html`
            <button class="svc-act svc-edit" type="button" aria-label=${`Edit ${s.name}`} title="Edit" @click=${() => editService(host, s.name)}>✎</button>
            <button class="svc-act svc-remove" type="button" aria-label=${`Remove ${s.name}`} title="Remove (stops forwarding it; the service keeps running)"
              @click=${(e) => removeServiceRow(host, s.name, e.currentTarget)}>×</button>`}
        </div>
        ${fixRows(host, s, ro)}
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

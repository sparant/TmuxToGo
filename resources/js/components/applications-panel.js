// Settings > Applications (item 302), the desktop's screen: the applications tmuxtogo
// recognises (built in, marked) and the person's own, the running one marked; and for one of
// them how it is recognised (patterns, tried against the focused terminal's command line), its
// sequence groups, suggestions in Compose, and the one prose override, Always monospace.
//
// The data is this server's layer (applications.js), read from the focused terminal's layout
// and saved change by change with SplitManager.saveApplications; each comes back on the layout push.
// The command line is asked for only when the person presses Test (or Save on patterns), is
// shown here and kept nowhere else.
//
// Opened from the 🖱 menu (settings entry terminal.applications). Esc or the backdrop closes.
// The iPhone app draws its own screen from the host bridge's state.applications.
import { LitElement, html, css, nothing } from 'lit';
import { UI_FONT_CSS } from '../ui-font.js';
import {
  appList, groupsOf, BUILTIN_APPS, setProse, setSuggestions, rename, setPatterns, patternLines,
  enableGroup, moveGroup, addApp, deleteApp, MAX_NAME,
} from '../applications.js';
import { proseMode } from '../prose-mode.js';

const READ_ONLY = 'This server is read-only (started without -w): applications can be seen but not changed.';

class TmuxToGoApplications extends LitElement {
  static properties = {
    open: { type: Boolean, reflect: true },
    sel: { state: true },
    draftName: { state: true },
    draftPatterns: { state: true },
    newName: { state: true },
    confirmDelete: { state: true },
    trace: { state: true },
    message: { state: true },
  };

  static styles = [UI_FONT_CSS, css`
    :host { display: none; position: fixed; inset: 0; z-index: 200; }
    :host([open]) { display: block; }
    .backdrop {
      position: absolute; inset: 0;
      background: rgba(var(--ttg-c-060a16-rgb, 6, 10, 22), 0.66);
      backdrop-filter: blur(2px);
    }
    .card {
      position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
      width: min(860px, calc(100vw - 32px)); height: min(640px, calc(100vh - 64px));
      display: flex; flex-direction: column; box-sizing: border-box; overflow: hidden;
      background: var(--ttg-c-16213e, #16213e); color: var(--ttg-c-dfe6f5, #dfe6f5);
      border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 10px;
      box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6); font-family: var(--ttg-ui-font); font-size: 13px;
    }
    .card:focus { outline: none; }
    .head { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px 10px; }
    h2 { margin: 0; font-size: 17px; color: var(--ttg-c-e94560, #e94560); text-transform: uppercase; letter-spacing: 1px; }
    h3 { margin: 16px 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--ttg-c-4a9eff, #4a9eff); }
    .note { color: var(--ttg-c-7f8db0, #7f8db0); font-size: 12px; line-height: 1.4; margin: 4px 0; }
    .warn { color: var(--ttg-c-e94560, #e94560); font-size: 12px; margin: 4px 18px; }
    .body { flex: 1; min-height: 0; display: flex; border-top: 1px solid var(--ttg-c-0f3460, #0f3460); }
    .list { flex: 0 0 240px; display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--ttg-c-0f3460, #0f3460); }
    .items { flex: 1; min-height: 0; overflow-y: auto; padding: 6px; }
    .add { flex: 0 0 auto; display: flex; gap: 6px; padding: 8px; border-top: 1px solid var(--ttg-c-0f3460, #0f3460); }
    .add input { flex: 1; min-width: 0; }
    .app {
      display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; padding: 6px 8px;
      background: none; border: 1px solid transparent; border-radius: 6px; color: inherit; font: inherit; cursor: pointer;
    }
    .app:hover { border-color: var(--ttg-c-0f3460, #0f3460); }
    .app.sel { background: var(--ttg-c-1a1a2e, #1a1a2e); border-color: var(--ttg-c-4a9eff, #4a9eff); }
    .app .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tag { flex: 0 0 auto; font-size: 10px; padding: 0 5px; border-radius: 8px; border: 1px solid var(--ttg-c-0f3460, #0f3460); color: var(--ttg-c-7f8db0, #7f8db0); }
    .tag.running { color: var(--ttg-c-ffffff, #fff); border-color: var(--ttg-c-4a9eff, #4a9eff); }
    .detail { flex: 1; min-width: 0; overflow-y: auto; padding: 0 18px 18px; }
    input[type=text], textarea {
      box-sizing: border-box; padding: 5px 8px; border-radius: 5px; border: 1px solid var(--ttg-c-0f3460, #0f3460);
      background: var(--ttg-c-1a1a2e, #1a1a2e); color: var(--ttg-c-dfe6f5, #dfe6f5); font: inherit;
    }
    input:focus, textarea:focus { outline: none; border-color: var(--ttg-c-4a9eff, #4a9eff); }
    textarea { width: 100%; resize: vertical; font-family: var(--ttg-code-font); font-size: 12px; }
    button.btn {
      padding: 5px 10px; border-radius: 5px; cursor: pointer; font: inherit;
      background: var(--ttg-c-1a1a2e, #1a1a2e); color: var(--ttg-c-cccccc, #ccc); border: 1px solid var(--ttg-c-0f3460, #0f3460);
    }
    button.btn:hover:not(:disabled) { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    button.btn:disabled, input:disabled, textarea:disabled { opacity: 0.5; cursor: default; }
    button.danger:hover:not(:disabled) { border-color: var(--ttg-c-e94560, #e94560); }
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 6px 0; }
    .row.name input { flex: 1; min-width: 160px; }
    label.opt { display: flex; align-items: baseline; gap: 8px; padding: 3px 0; cursor: pointer; }
    .group { display: flex; align-items: center; gap: 8px; padding: 3px 0; }
    .group label { flex: 1; min-width: 0; display: flex; gap: 8px; align-items: baseline; }
    .line { font-family: var(--ttg-code-font); font-size: 12px; white-space: pre-wrap; word-break: break-all; padding: 4px 8px; background: var(--ttg-c-1a1a2e, #1a1a2e); border-radius: 5px; }
    .line mark { background: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); border-radius: 2px; }
  `];

  constructor() {
    super();
    this.open = false;
    this.manager = null;
    this.sel = null;
    this.draftName = null;
    this.draftPatterns = null;
    this.newName = '';
    this.confirmDelete = false;
    this.trace = null;
    this.message = '';
    this._seen = '';
    this._traceId = 0;
    this._onKey = this._onKey.bind(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('keydown', this._onKey, true);
  }

  openOverlay(key = null) {
    const running = this.manager?.runningApp?.();
    this._select(key || running?.key || BUILTIN_APPS[0].key);
    this.newName = '';
    if (!this.open) {
      this.open = true;
      window.addEventListener('keydown', this._onKey, true);
    }
    this.updateComplete.then(() => this.renderRoot.querySelector('.card')?.focus());
  }

  closeOverlay() {
    if (!this.open) return;
    this.open = false;
    this.trace = null;
    window.removeEventListener('keydown', this._onKey, true);
    this.manager?.focusedUnit?.terminal?.focus();
  }

  // A layout push (SplitManager): draw again only when what is shown changed.
  refresh() {
    if (this.open && this._signature() !== this._seen) this.requestUpdate();
  }

  _signature() {
    const m = this.manager;
    return JSON.stringify([m?.applicationsLayer?.(), m?.runningApp?.(), !!m?.readOnly, proseMode.get()]);
  }

  // Every box and radio is set to what is stored (data-on) when what it stands for changes:
  // the same element is reused for another group or application, and a click leaves it ticked
  // when the value the template last wrote has not changed. While neither changes, a click
  // stands (the save comes back on the layout push; setting it at once would flick it back).
  updated() {
    for (const el of this.renderRoot.querySelectorAll('input[data-on]')) {
      const of = JSON.stringify([this.sel, el.closest('[data-group]')?.dataset.group ?? el.value, el.className, el.dataset.on]);
      if (el._stands === of) continue;
      el._stands = of;
      el.checked = el.dataset.on === 'true';
    }
  }

  _onKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    this.closeOverlay();
  }

  _select(key) {
    this.sel = key;
    this.draftName = null;
    this.draftPatterns = null;
    this._savedName = null;
    this._savedPatterns = null;
    this.confirmDelete = false;
    this.trace = null;
    this.message = '';
  }

  _layer() { return this.manager?.applicationsLayer?.() || { applications: [] }; }

  _save(edits) {
    if (!edits) { this.message = 'Not saved: that is not allowed.'; return false; }
    const ok = this.manager?.saveApplications?.(edits) === true;
    // Not sent: nothing will come back, so every box goes back to what is stored.
    if (!ok) for (const el of this.renderRoot.querySelectorAll('input[data-on]')) el._stands = null;
    this.message = ok ? '' : (this.manager?.readOnly ? READ_ONLY : 'Not saved: the terminal is not connected.');
    this.requestUpdate();
    return ok;
  }

  _rows() { return appList(this._layer(), this.manager?.runningApp?.() || null); }

  // The focused terminal's command line, traced against the applications with `patterns`
  // for the selected one. `then(trace)` runs when it answers.
  _askTrace(row, patterns, then = null) {
    const rows = this._rows();
    const server = rows.map((r) => ({ key: r.key, name: r.name, match: r.key === row.key ? patterns : r.match }))
      .filter((a) => a.match.length);
    const id = `applications-${++this._traceId}`;
    this.trace = { busy: true, key: row.key };
    const sent = this.manager?.hostAppTrace?.({ id, mine: [], server }, (reply) => {
      if (reply?.id !== id || this.sel !== row.key) return;
      this.trace = { key: row.key, trace: reply.trace || null, error: reply.error || (reply.trace ? '' : 'No answer.') };
      then?.(reply.trace || null);
    }) === true;
    if (!sent) this.trace = { key: row.key, error: this.manager?.readOnly ? 'A read-only server does not show command lines.' : 'The terminal is not connected.' };
    return sent;
  }

  _savePatterns(row) {
    const patterns = patternLines(this.draftPatterns ?? row.match.join('\n'));
    const store = () => { if (this._save(setPatterns(this._layer(), row.key, patterns))) this._savedPatterns = patterns.join('\n'); };
    // The server compiles the patterns (RE2): ask it first, so a bad one is shown here.
    if (!this._askTrace(row, patterns, (t) => {
      const bad = (t?.errors || []).filter((e) => e.ruleRef?.key === row.key);
      if (bad.length) this.message = `Not saved: pattern ${bad[0].ruleRef.index + 1}: ${bad[0].message}`;
      else store();
    })) store();
  }

  _rename(r, name) {
    const edits = rename(this._layer(), r.key, name);
    // The name the layout will carry (empty on a built-in: its own).
    if (this._save(edits)) this._savedName = String(name).trim() || BUILTIN_APPS.find((b) => b.key === r.key)?.name;
  }

  _add() {
    const made = addApp(this._layer(), this.newName);
    if (!made) { this.message = 'Give the application a name (at most 40 characters).'; return; }
    if (this._save(made.edits)) { this._select(made.key); this.newName = ''; }
  }

  _delete(row) {
    if (!this.confirmDelete) { this.confirmDelete = true; return; }
    if (this._save(deleteApp(this._layer(), row.key))) this._select(BUILTIN_APPS[0].key);
  }

  _renderList(rows, sel, ro) {
    return html`
      <div class="list">
        <div class="items">
          ${rows.map((r) => html`
            <button class="app ${r.key === sel?.key ? 'sel' : ''}" data-app=${r.key} aria-pressed=${r.key === sel?.key ? 'true' : 'false'}
              @click=${() => this._select(r.key)}>
              <span class="nm">${r.name}</span>
              ${r.running ? html`<span class="tag running">running</span>` : nothing}
              ${r.prose === 'mono' ? html`<span class="tag mono">mono</span>` : nothing}
              ${r.builtin ? html`<span class="tag builtin">built in</span>` : nothing}
            </button>`)}
        </div>
        <div class="add">
          <input type="text" class="new-name" placeholder="New application" maxlength=${MAX_NAME} .value=${this.newName} ?disabled=${ro}
            @input=${(e) => { this.newName = e.target.value; }}
            @keydown=${(e) => { if (e.key === 'Enter') this._add(); }}>
          <button class="btn add-app" ?disabled=${ro || !this.newName.trim()} @click=${() => this._add()}>Add</button>
        </div>
      </div>`;
  }

  _renderGroups(r, ro) {
    const groups = groupsOf(this._layer());
    const byId = new Map(groups.map((g) => [g.id, g]));
    const on = r.groups.map((id) => byId.get(id)).filter((g) => g && !g.allApps);
    const off = groups.filter((g) => !g.allApps && !r.groups.includes(g.id));
    const all = groups.filter((g) => g.allApps);
    const line = (g, i) => html`
      <div class="group" data-group=${g.id}>
        <label><input type="checkbox" data-on=${String(i >= 0)} ?disabled=${ro}
          @change=${(e) => this._save(enableGroup(this._layer(), r.key, g.id, e.target.checked))}><span>${g.name || 'Unnamed group'}</span></label>
        ${i >= 0 ? html`
          <button class="btn up" title="Move up" aria-label=${`Move ${g.name} up`} ?disabled=${ro || i === 0}
            @click=${() => this._save(moveGroup(this._layer(), r.key, g.id, -1))}>↑</button>
          <button class="btn down" title="Move down" aria-label=${`Move ${g.name} down`} ?disabled=${ro || i === on.length - 1}
            @click=${() => this._save(moveGroup(this._layer(), r.key, g.id, 1))}>↓</button>` : nothing}
      </div>`;
    return html`
      <h3>Sequence groups</h3>
      ${groups.length ? html`
        ${on.map((g, i) => line(g, i))}
        ${off.map((g) => line(g, -1))}
        ${all.map((g) => html`<div class="group"><label><input type="checkbox" checked disabled><span>${g.name || 'Unnamed group'} (applies to every application)</span></label></div>`)}
        <div class="note">Applied in this order, then the groups for every application. The sequences in a group are edited in the iPhone app.</div>`
        : html`<div class="note">No sequence groups are saved on this machine. Groups made for this server in the iPhone app appear here.</div>`}`;
  }

  _renderTrace(r) {
    const t = this.trace;
    if (!t || t.key !== r.key) return nothing;
    if (t.busy) return html`<div class="note trace-busy">Asking…</div>`;
    if (!t.trace) return html`<div class="note trace-error">${t.error}</div>`;
    const marked = (level) => {
      const hit = (level.tried || []).find((x) => x.ruleRef?.key === r.key && Array.isArray(x.span));
      if (!hit) return level.line;
      const c = Array.from(level.line);
      return html`${c.slice(0, hit.span[0]).join('')}<mark>${c.slice(hit.span[0], hit.span[1]).join('')}</mark>${c.slice(hit.span[1]).join('')}`;
    };
    const res = t.trace.result || {};
    const mine = res.key === r.key;
    return html`
      <div class="trace">
        ${(t.trace.levels || []).map((l) => html`
          ${l.peeled ? html`<div class="note">after ${l.peeled}</div>` : nothing}
          <div class="line">${marked(l)}</div>`)}
        ${t.trace.levels?.length ? nothing : html`<div class="note">The command line of this terminal cannot be read here; recognised by name or title.</div>`}
        ${(t.trace.errors || []).filter((e) => e.ruleRef?.key === r.key).map((e) => html`<div class="note trace-error">Pattern ${e.ruleRef.index + 1}: ${e.message}</div>`)}
        <div class="note trace-result">${mine ? `Recognised as ${r.name}.` : `Not ${r.name}: recognised as ${res.label || res.key || 'nothing'}.`}</div>
      </div>`;
  }

  _renderDetail(r, ro) {
    if (!r) return html`<div class="detail"><div class="note">Saving…</div></div>`;
    const how = BUILTIN_APPS.find((b) => b.key === r.key)?.how;
    const name = this.draftName ?? r.name;
    const stored = r.match.join('\n');
    if (this.draftPatterns !== null && this._savedPatterns === stored && patternLines(this.draftPatterns).join('\n') === stored) this.draftPatterns = null;
    if (this.draftName !== null && this._savedName === r.name) this.draftName = null;
    const patterns = this.draftPatterns ?? stored;
    const dirty = patternLines(patterns).join('\n') !== stored;
    const off = proseMode.get() !== 'smart';
    return html`
      <div class="detail" data-detail=${r.key}>
        <h3>Name</h3>
        <div class="row name">
          <input type="text" class="app-name" maxlength=${MAX_NAME} .value=${name} ?disabled=${ro} aria-label="Application name"
            @input=${(e) => { this.draftName = e.target.value; this._savedName = null; }}
            @keydown=${(e) => { if (e.key === 'Enter') this._rename(r, e.target.value); }}>
          <button class="btn rename" ?disabled=${ro || name.trim() === r.name}
            @click=${() => this._rename(r, name)}>Rename</button>
          ${r.builtin || !r.inFile ? nothing : html`<button class="btn danger delete" ?disabled=${ro}
            @click=${() => this._delete(r)}>${this.confirmDelete ? 'Really delete?' : 'Delete'}</button>`}
        </div>

        <h3>Text</h3>
        ${[['follow', 'Follow the Prose text switch'], ['mono', 'Always monospace']].map(([v, label]) => html`
          <label class="opt"><input type="radio" name="prose" value=${v} data-on=${String(r.prose === v)} ?disabled=${ro}
            @change=${() => this._save(setProse(this._layer(), r.key, v))}><span>${label}</span></label>`)}
        ${off ? html`<div class="note prose-off">Prose text is off, so everything is monospace now.</div>` : nothing}

        <h3>How it is recognised</h3>
        ${how ? html`<div class="note">Built in: ${how}.</div>` : nothing}
        <textarea class="patterns" rows="3" spellcheck="false" aria-label="Patterns, one per line" ?disabled=${ro}
          placeholder=${how ? 'More patterns, one per line' : 'A regular expression per line, matched against the command line'}
          .value=${patterns} @input=${(e) => { this.draftPatterns = e.target.value; this._savedPatterns = null; }}></textarea>
        <div class="row">
          <button class="btn save-patterns" ?disabled=${ro || !dirty} @click=${() => this._savePatterns(r)}>Save patterns</button>
          <button class="btn test" ?disabled=${ro} @click=${() => this._askTrace(r, patternLines(patterns))}>Test against the current command line</button>
        </div>
        ${this._renderTrace(r)}

        ${this._renderGroups(r, ro)}

        <h3>Suggestions</h3>
        <label class="opt"><input type="checkbox" class="suggestions" data-on=${String(r.suggestions)} ?disabled=${ro}
          @change=${(e) => this._save(setSuggestions(this._layer(), r.key, e.target.checked))}><span>Suggestions in Compose while it runs (iPhone app)</span></label>
      </div>`;
  }

  render() {
    if (!this.open) return nothing;
    this._seen = this._signature();
    const ro = !!this.manager?.readOnly;
    const rows = this._rows();
    const sel = rows.find((r) => r.key === this.sel) || null;
    return html`
      <div class="backdrop" @click=${() => this.closeOverlay()}></div>
      <div class="card" role="dialog" aria-label="Settings: Applications" tabindex="-1">
        <div class="head">
          <h2>Applications</h2>
          <button class="btn close-x" title="Close (Esc)" aria-label="Close" @click=${() => this.closeOverlay()}>✕</button>
        </div>
        ${ro ? html`<div class="warn">${READ_ONLY}</div>` : nothing}
        ${this.message ? html`<div class="warn message" role="alert">${this.message}</div>` : nothing}
        <div class="body">
          ${this._renderList(rows, sel, ro)}
          ${this._renderDetail(sel, ro)}
        </div>
      </div>`;
  }
}

customElements.define('tmuxtogo-applications', TmuxToGoApplications);

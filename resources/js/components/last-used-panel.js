// <tmuxtogo-last-used> — the "Last used" panel: live previews of the most recently used
// windows, in a native host's panel region (showPanel('lastUsed'); panel-host.js puts
// it there and takes it away). Never made in a plain browser.
//
// WHAT IT SHOWS. The ⌃⌥L / ⌘⌥L switcher's order (SplitManager.mruWalkOrder, through
// lastUsedWindows): newest first, the focused view's window first and marked current,
// marks left out. CAPTURES (a reader's copy of a pane's scroll buffer) are tiles too, at
// their place in the order (item 181): drawn from the reader's own copy (thumbLines, as
// the Exposé's capture tiles are), marked as one (the reader's ≣ for an index, a
// .capture tile with a "capture" tag on its frame) and named "Capture of
// <session>:<index> <name> · <time>"; a tap reopens that capture view in the focused
// view, pointing at one previews it (SplitManager.previewItem), and one deleted
// meanwhile leaves the list. Six tiles a page in the best-aspect grid for the region's
// shape, in the shared tile grid (tile-grid-view.js, surfaceSettings('lastUsed')): the
// pages follow the region's long side (a tall half pages down, a wide one sideways),
// the dots beside them.
//
// THE TILES ARE THE PREVIEW'S. This element IS a <tmuxtogo-pip> (it extends TmuxToGoPip)
// held in its region placement, so every tile is built, painted, labelled, lit and
// rung by the same code as a preview tile: a .ptile[data-window] holding a .pframe
// (the live xterm capture, letterboxed / cropped) and a .plabel (stoplight dot, time in
// state, index, name shaped by the Recent ▾ "Labels" toggles), the attention ring, the
// preview glow, "window closed" when its captures stop. What differs is overridden
// here: which windows (`_wins` is only the shown page and its neighbours, so only those
// tiles exist and are polled, through the shared capture cache), where each tile goes,
// no controls / drag / persistence, and what a tap does.
//
// A TAP on a tile selects that window in the focused view by the switcher's own pick
// (SplitManager.selectLastUsed): the access is recorded, so the order changes — but the
// shown order is held while a finger is down in the panel and for HOLD_MS after, so
// tiles do not jump under the next tap. The panel stays open, and it never takes the
// keyboard (mousedown is swallowed, nothing in it is focusable).
//
// PAGES, SLIDES AND THE SCRUB are the tile grid's, as on the Pinned grid: a drag along
// the dots pans the pages and snaps, a tap on a dot jumps; on a tile a fast flick turns
// the page, a held or slow slide is the SCRUB (the window under the finger previewed in
// the focused view; lifting ends the look, never selects), and the scrub reaching an end
// of the pages turns one page per entry (the edge step). Only the pages shown and their
// neighbours have tiles (onPage → _applyLive).
//
// It writes nothing to the shared store: _persist and _applyPersisted are no-ops and
// selecting a window writes only what selecting a window always writes.
//
// AS AN OVERLAY (showOverlay(); the host bridge's setLastUsed, outside a panel region):
// the same element, tiles, paging and dots, placed over the terminal area inside the
// host's insets (the box Exposé keeps to, under the toolbar row) on a dimmed scrim,
// instead of in the region (`overlay` reflected; only the placement and what ends it
// differ). There it is a picker: a tap on a tile selects that window and CLOSES it;
// Escape, a tap on the scrim or on the gaps between tiles closes it; Exposé opening
// closes it. It announces opening and closing (tmuxtogo-last-used-open) so the bridge's
// state.lastUsedOpen follows. A panel region coming takes it away (panel-host.js).
//
// AS A HOST'S STEP PICKER (the bridge's lastUsedStep; SplitManager.hostLastUsedStep):
// the overlay opened with a fixed order (showOverlay({ order })) that no layout push
// replaces while it is up, and one tile highlighted (stepHighlight: the page it is on
// is shown). A tap on a tile is the step's pick (SplitManager.pickHostLastUsed);
// Escape or the scrim closes it, which the manager takes as the step's cancel.
import { html, css } from 'lit';
import { TmuxToGoPip } from './pip-overlay.js';
import { BAR } from '../preview-slots.js';
import { surfaceSettings, liveRange } from '../tile-grid.js';
import { paintServiceArt } from '../service-tile-art.js';
import {
  isCaptureStop, isItemStop, isServiceStop, captureTileRows, PAGE_SIZE, HOLD_MS, mayReorder, orderSig,
} from '../last-used.js';

const XTERM_CSS = new URL('../../vendor/xterm.css', import.meta.url).href;

class TmuxToGoLastUsed extends TmuxToGoPip {
  static properties = {
    ...TmuxToGoPip.properties,
    _count: { state: true },
    // Placed as an overlay over the terminal area rather than in the panel region.
    overlay: { type: Boolean, reflect: true },
  };

  static styles = [...TmuxToGoPip.styles, css`
    .bar.lastused { flex-direction: column; overflow: hidden; }
    /* A capture's tile (item 181): the reader's ≣ for an index, in the accent colour,
       and a "capture" tag on the frame, so it never reads as a live window. */
    .bar.lastused .ptile.capture .plabel .idx { color: var(--ttg-c-4fd6ff, #4fd6ff); }
    .bar.lastused .ptile.capture .pframe { border-style: dashed; }
    .bar.lastused .ptile .cap-tag {
      position: absolute; top: 4px; right: 4px; z-index: 2; pointer-events: none;
      padding: 1px 6px; border-radius: 8px; font: 11px/16px var(--ttg-ui-font);
      color: var(--ttg-c-0a0c18, #0a0c18); background: var(--ttg-c-4fd6ff, #4fd6ff);
    }
    /* The tile a host's step has highlighted (stepHighlight): the focused view's cyan,
       as the switcher bar's selected box. Drawn in the page's padding, never clipped. */
    .bar.lastused .ptile.stepsel {
      outline: 3px solid var(--ttg-c-4fd6ff, #4fd6ff);
      outline-offset: 1px;
      z-index: 1;
    }

    /* As an overlay (showOverlay): over the terminal area inside the host's insets —
       under the toolbar row, kept off blocked rectangles by the same variables every
       floating panel uses — above a scrim whose tap closes it. */
    .scrim { display: none; }
    :host([overlay]) .scrim {
      display: block; position: fixed; inset: 0; z-index: 199;
      background: rgba(var(--ttg-c-0a0c18-rgb, 10, 12, 24), 0.6);
    }
    :host([overlay]) .bar[edge='region'] {
      left: var(--ttg-host-inset-left, 0px);
      top: calc(var(--ttg-toolbar-h, 44px) + var(--ttg-host-inset-top, 0px));
      right: var(--ttg-host-inset-right, 0px);
      bottom: var(--ttg-host-inset-bottom, 0px);
      width: auto; height: auto;
      padding-bottom: 0;
      z-index: 200;
      border-width: 1px 0 0 0;
    }
  `];

  constructor() {
    super();
    this.placement = 'region';
    this.overlay = false;
    this.active = false;
    this.home = null;          // where it is put while shown (the manager's container)
    this._order = [];          // [{id, session, name, index}] the switcher's windows
    this._count = 0;
    this._pressed = false;
    this._heldUntil = 0;
    this._fixed = null;        // a host step's order, held while it is up (showOverlay)
    this._stepId = '';         // the tile a host's step highlights
    this._onPress = () => { this._pressed = true; };
    this._onRelease = () => {
      if (!this._pressed) return;
      this._pressed = false;
      this._heldUntil = Date.now() + HOLD_MS;
      if (this.active && this._view) this._applyLive();   // drop what the press kept
    };
  }

  // ---- shown / hidden (panel-host.js in the region; showOverlay outside it) ----

  // In the panel region (panel-host.js), or — `overlay` — over the terminal area. Shown
  // already in the other placement: it moves there, its tiles kept.
  show(overlay = false) {
    const ov = !!overlay;
    if (this.active) {
      if (this.overlay === ov) return;
      this.overlay = ov;
      this._watchOverlay(ov);
      this._announce();
      this.regionResized();
      return;
    }
    this.active = true;
    this.overlay = ov;
    this._heldUntil = 0;
    if (this.home && !this.isConnected) this.home.appendChild(this);
    this.refreshOrder(true);
    this._watchOverlay(ov);
    if (ov) this._announce();
  }

  // The overlay: one picker over the terminal, so an open Exposé goes. `order` (a host's
  // step, SplitManager._hostStep / _hostRevert): the tiles in that order, kept until it
  // closes. Asked open again without an order while a host's step holds one (the app's view
  // carrying the same picker, setLastUsed): it is that picker already, left as it is.
  showOverlay({ order = null } = {}) {
    if (!Array.isArray(order) && this.overlayOpen && this._fixed) return;
    const ex = this.manager?.expose;
    if (ex?.open && !ex.region) ex.closeOverlay();
    this._fixed = Array.isArray(order) ? order : null;
    if (!this._fixed) this._stepId = '';
    const was = this.active;
    this.show(true);
    if (was && this._fixed) this.refreshOrder(true);
  }

  _currentId() { return this.manager?.focusedItem?.()?.id || ''; }

  // A host's step highlights this window's tile (and shows its page); '' clears it.
  stepHighlight(id) {
    this._stepId = typeof id === 'string' ? id : '';
    // Its page is shown once the grid has the order (a step's order may have just come).
    const want = this._stepId;
    if (want) this.updateComplete.then(() => { if (this._stepId === want) this._view?.reveal(want); });
    this._markStep();
  }

  // The window highlighted (for the harness and the host's curiosity).
  get stepped() { return this._stepId; }

  _markStep() {
    for (const el of this.renderRoot?.querySelectorAll('.ptile') || []) {
      const on = !!this._stepId && el.dataset.window === this._stepId;
      el.classList.toggle('stepsel', on);
      if (on) el.setAttribute('aria-current', 'true');
      else el.removeAttribute('aria-current');
    }
  }

  hide() {
    if (!this.active) return;
    const wasOverlay = this.overlay;
    this.active = false;
    this.overlay = false;
    this._watchOverlay(false);
    this._order = [];
    this._count = 0;
    this._wins = [];
    this._fixed = null;
    this._stepId = '';
    this._changed();
    if (this.isConnected) this.remove();
    if (wasOverlay) {
      this._announce();
      // A host's step through it ends with it (a cancel; its own commit closed it first).
      this.manager?.hostLastUsedClosed?.();
    }
  }

  // Open as an overlay (what the host bridge's state.lastUsedOpen reports).
  get overlayOpen() { return this.active && this.overlay; }

  _announce() {
    try {
      window.dispatchEvent(new CustomEvent('tmuxtogo-last-used-open', { detail: { open: this.overlayOpen } }));
    } catch (e) { /* no window */ }
  }

  // While it is an overlay: Escape closes it, Exposé opening closes it, and a resize
  // re-lays the pages out (in the region panel-host.js calls regionResized).
  _watchOverlay(on) {
    if (on && !this._ovWatch) {
      const key = (e) => {
        if (e.key !== 'Escape' || !this.overlayOpen) return;
        e.preventDefault();
        e.stopPropagation();
        this.hide();
      };
      const expose = (e) => { if (e?.detail?.open) this.hide(); };
      const resize = () => this.regionResized();
      window.addEventListener('keydown', key, true);
      window.addEventListener('tmuxtogo-expose-open', expose);
      window.addEventListener('resize', resize);
      this._ovWatch = () => {
        window.removeEventListener('keydown', key, true);
        window.removeEventListener('tmuxtogo-expose-open', expose);
        window.removeEventListener('resize', resize);
      };
    } else if (!on && this._ovWatch) {
      this._ovWatch();
      this._ovWatch = null;
    }
  }

  // A tap on the overlay that is not on a tile or the dots (the gaps, the empty note):
  // closes it, as the scrim does.
  _onBarClick(e) {
    if (!this.overlayOpen) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (path.some((n) => n?.classList?.contains?.('ptile') || n?.classList?.contains?.('tg-dots'))) return;
    this.hide();
  }

  // The layout push (SplitManager): the same status maps the preview gets, and a fresh
  // read of the walk's order.
  refresh(working, since, activity, alerts) {
    if (!this.active) return;
    if (working) this.setWorking(working, since, activity);
    if (alerts) this.setAlerts(alerts);
    this.refreshOrder();
  }

  refreshOrder(force = false) {
    if (!this.active || !this.manager?.lastUsedWindows) return;
    // A host's step holds its own order while it is up: nothing re-ranks under it.
    const fresh = this._fixed || this.manager.lastUsedWindows();
    if (this._fixed && !force && orderSig(fresh) === orderSig(this._order)) return;
    if (!this._fixed && !force && !mayReorder({ shown: this._order, fresh, pressed: this._pressed, heldUntil: this._heldUntil })) {
      // Same order: names and indices may still have moved. (A changed order that is
      // held keeps the shown one whole.)
      // A capture's name and copy move with no change of order (its read lands after
      // the tile was named: the time comes then), so its tile is refreshed here too.
      if (orderSig(fresh) === orderSig(this._order)) { this._order = fresh; this._refreshCaptures(); }
      return;
    }
    this._order = fresh;
    this._count = fresh.length;
    this._applyLive();
  }

  // The windows whose tiles exist: the page shown and its neighbours (liveRange, by the
  // grid's page size; the grid pages a flat list in order).
  //
  // While a finger is down none is dropped (only added): the tile a touch started on must
  // stay in the page, or the touch's moves land on a detached node, no listener cancels
  // them, and the free pages (item 252) pan under a held scrub. The release trims them.
  _applyLive() {
    const v = this._view;
    let [a, b] = liveRange(v?.page || 0, this._order.length, v?.grid?.size || PAGE_SIZE);
    if (this._pressed && this._live) { a = Math.min(a, this._live[0]); b = Math.max(b, this._live[1]); }
    this._live = [a, b];
    const want = this._order.slice(a, b);
    const prev = new Map(this._wins.map((w) => [w.windowId, w]));
    const added = [];
    const next = want.map((e, k) => {
      let w = prev.get(e.id);
      if (!w) { w = this._entry(e.id, e, BAR); added.push(e.id); }
      w.at = a + k;
      if (e.session) w.session = e.session;
      if (isItemStop(e)) w.kind = isCaptureStop(e) ? 'capture' : 'service';   // named and painted by _refreshCaptures
      return w;
    });
    const same = next.length === this._wins.length && next.every((w, i) => w === this._wins[i]);
    this._wins = next;
    if (!same) this._changed();
    else this.requestUpdate();
    this._refreshCaptures();
    const live = added.filter((id) => !isItemStop({ id }));
    if (live.length) this.cache?.request(live, true);
  }

  // ---- what TmuxToGoPip does that this panel does not ---------------------------

  _persist() { return false; }
  _applyPersisted() {}
  restoreState() {}
  _applySpace() {}
  _wanted() {}
  _paintControls() {}

  _tileTip(w) {
    if (w?.kind === 'capture') return `${w.name || 'Capture'}\nTap to reopen this capture in the focused view`;
    if (w?.kind === 'svcinst') return `${w.name || 'Service'}\nTap to show this service`;
    const label = w?.label || '…';
    const title = w?.session ? `${w.session} — window ${label}` : `window ${label}`;
    return `${title}\nTap to show it in the focused view`;
  }

  _buildTile(w) {
    const tile = super._buildTile(w);
    tile.draggable = false;
    // Keep the keyboard where it is: a press on a tile is not a focus change.
    tile.addEventListener('mousedown', (e) => e.preventDefault());
    return tile;
  }

  // ---- capture tiles (item 181) ----------------------------------------------------

  // The capture tiles' names, times and copies from the shown order (a same-order push).
  // A tile is repainted when what it would show differs from what it shows (capSig): the
  // reader's copy is written after its read is stamped, so the stamp alone is not enough.
  _refreshCaptures() {
    const byId = new Map(this._order.map((e) => [e.id, e]));
    for (const w of this._wins) {
      const e = byId.get(w.windowId);
      if (!e || !isItemStop(e) || !this._tileEl(w.windowId)) continue;
      const named = w.name === e.name;
      if (!named) { w.name = e.name; w.index = e.index; w.label = e.name; }
      w.capAt = e.at; w.capRows = e.rows;
      if (!named || this._shotSig(this._captureShot(w.windowId)) !== w.capSig) this._paint(w.windowId);
    }
  }

  _shotSig(shot) {
    return shot ? `${shot.cols}x${shot.rows}\n${shot.image ? shot.image.length + shot.image.slice(-24) : ''}\n${shot.lines.join('\n')}` : '';
  }

  // Its screen: the reader's copy as it is in view (ReaderView.thumbLines), written into
  // the tile's terminal as the Exposé draws a capture; its label the capture's name.
  _paint(id) {
    if (!isItemStop({ id })) { super._paint(id); return; }
    if (!this._on) return;
    const tile = this._tileEl(id);
    const w = this._win(id);
    if (!tile || !w) return;
    const shot = this._captureShot(id);
    const cols = shot?.cols || 80;
    const rows = shot?.rows || 24;
    const rec = this._ensureTerm(id, tile, { cols, rows });
    if (rec) {
      if (cols !== rec.cols || rows !== rec.rows) {
        try { rec.term.resize(cols, rows); } catch (e) { /* a terminal mid-teardown */ }
        rec.cols = cols; rec.rows = rows;
      }
      const lines = shot?.lines || ['', `  ${w.name || 'Capture'}`];
      w.capSig = this._shotSig(shot);
      rec.term.write('\x1b[H\x1b[2J' + lines.join('\r\n'));
      this._rescale(id);
    }
    paintServiceArt(tile.querySelector('.pframe'), shot);
    this._paintLabel(w, tile);
    tile.classList.toggle('current', this.manager?.focusedItem?.()?.id === id);
  }

  // The reader's rows for the tile (last-used.js captureTileRows: never a blank view of
  // a capture that has ink), or its thumbLines; null before it is read.
  _captureShot(id) {
    // A service's tile (item 106): its name, address and how it opens (SplitManager._serviceShot).
    if (isServiceStop({ id })) return this.manager?._serviceShot?.({ id }) || null;
    const r = this.manager?._captureByKey?.(id);
    const t = r?.terminal;
    const buf = t?.buffer?.active;
    if (!r || !buf || !(r.capturedAt || r.rowCount)) return r?.thumbLines?.() || null;
    const text = (i) => buf.getLine(i)?.translateToString(true) || '';
    const [a, b] = captureTileRows(text, buf.length, buf.viewportY, t.rows);
    const lines = [];
    for (let i = a; i < b; i++) lines.push(text(i));
    return { lines, cols: t.cols, rows: t.rows };
  }

  _paintLabel(w, tileEl) {
    const tile = tileEl || this._tileEl(w?.windowId);
    if (!tile || w?.kind !== 'capture') { super._paintLabel(w, tileEl); return; }
    tile.classList.add('capture');
    tile.dataset.kind = 'capture';
    const idxEl = tile.querySelector('.plabel .idx');
    const nameEl = tile.querySelector('.plabel .name');
    if (idxEl) idxEl.textContent = w.index || '≣';
    if (nameEl) nameEl.textContent = w.name || 'Capture';
    const frame = tile.querySelector('.pframe');
    if (frame && !frame.querySelector('.cap-tag')) {
      const tag = document.createElement('div');
      tag.className = 'cap-tag';
      tag.textContent = 'capture';
      frame.appendChild(tag);
    }
  }

  // A window tile is not the current one while the focused view shows a capture.
  _touch(id, tile = this._tileEl(id)) {
    super._touch(id, tile);
    if (tile && this.manager?.focusedItem?.()?.kind === 'capture') tile.classList.remove('current');
  }

  // Pointing at a capture tile previews that capture in the focused view (the Captures
  // panel's own preview, SplitManager.previewItem); a window tile the shared preview.
  // A capture or service tile has nothing to fetch ahead; a window tile primes as the others.
  _tilePrime(id) {
    if (isServiceStop({ id }) || isCaptureStop({ id })) return;
    super._tilePrime(id);
  }

  _tilePreview(id, w, { immediate = false } = {}) {
    if (isServiceStop({ id })) return;   // a service has no preview: a tap shows it
    if (isCaptureStop({ id })) {
      this.manager?.hover?.leave?.();
      this._capPrev = id;
      this.manager?.previewItem?.({ kind: 'capture', id }, { source: 'tile', immediate });
      return;
    }
    if (this._capPrev) { this._capPrev = ''; this.manager?.endItemPreview?.(); }
    super._tilePreview(id, w, { immediate });
  }

  _tilePreviewLeave() {
    if (this._capPrev) this.manager?.leaveItem?.();
    super._tilePreviewLeave();
  }

  _tilePreviewEnd(opts = {}) {
    if (this._capPrev) { this._capPrev = ''; this.manager?.endItemPreview?.(); }
    super._tilePreviewEnd(opts);
  }

  _activate(id) {
    if (!id) return;
    // A pick keeps a preview of what it picks (SplitManager.pickItem): no end of it here.
    this._capPrev = '';
    const w = this._win(id);
    // A pick is the one touch that is DONE moving tiles: the window it switches to is
    // confirmed by the layout push (refresh), which must re-rank at once. The hold the
    // release just armed (_onRelease) would block that push and leave the order stale
    // until some later tick, so the pick lifts it.
    this._pressed = false;
    this._heldUntil = 0;
    // A host stepping through the tiles (lastUsedStep): the tap is its pick, which
    // selects and closes.
    if (this.manager?.pickHostLastUsed?.(id, w?.session || '')) return;
    this.manager?.selectLastUsed?.(id, w?.session || '');
    // As an overlay it is a picker: the pick closes it.
    if (this.overlayOpen) this.hide();
  }

  // ---- the grid ---------------------------------------------------------------------
  // TmuxToGoPip's tile grid (tile-grid-view.js) with Last used's settings: six a page in
  // the best-aspect fit, the flick; the items are the switcher's order, and a page change
  // makes the tiles of the pages around it (only those exist and are polled).

  _gridKind() { return 'lastUsed'; }
  _gridSettings() { return surfaceSettings('lastUsed', { keyTarget: 'window' }); }
  _gridItems() { return this.active ? this._order.map((e, i) => ({ id: e.id, at: i })) : []; }
  _gridPage() { this._applyLive(); }
  _keysOn() { return this.active && !this.manager?.expose?.open; }
  // The ids in the order shown (for the harness and the host's curiosity).
  get order() { return this._order.map((e) => e.id); }

  regionResized() {
    this.requestUpdate();
    this.updateComplete.then(() => { this._view?.layout(); this._rescaleAll(); });
  }

  // ---- drawing ------------------------------------------------------------------

  render() {
    const n = this._count;
    return html`
      <link rel="stylesheet" href=${XTERM_CSS} />
      <div class="scrim" @mousedown=${(e) => e.preventDefault()} @click=${() => this.hide()}></div>
      <div class="bar on paged lastused" edge="region"
        @pointerdown=${this._onPress} @pointerup=${this._onRelease} @pointercancel=${this._onRelease}
        @mousedown=${(e) => e.preventDefault()} @click=${this._onBarClick}
      >
        ${n ? '' : html`<div class="empty">No windows yet.</div>`}
        <div class="tgrid" @pointerdown=${this._gridPointerDown}></div>
      </div>
      <div class="ttg-tip"></div>
    `;
  }

  _syncTiles() {
    super._syncTiles();
    this._markStep();
  }
}

customElements.define('tmuxtogo-last-used', TmuxToGoLastUsed);

// <webtmux-last-used> — the "Last used" panel: live previews of the most recently used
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
// meanwhile leaves the list. Six tiles a page in the grid tileGrid() picks for the
// region's shape; further pages sit to the right, reached by a horizontal pan (a
// scroll-snap scroller) or the page dots. Nothing scrolls vertically.
//
// THE TILES ARE THE PREVIEW'S. This element IS a <webtmux-pip> (it extends WebtmuxPip)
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
// SLIDES (last-used.js slideIntent): a press-and-drag along the dots strip under the
// tiles pans the pages continuously (dotsPanScroll: the pages follow the finger, faster
// with many pages so one drag reaches them all; the dot of the page nearest the view
// lights as it goes) and snaps to the nearest page on release; a tap on a dot still
// jumps to its page. The strip is 28px to look at but takes touches over 36px (it
// takes the pages' empty bottom padding, so no tile height is lost). The gutters between tiles are the scroller's own
// native pan (scroll-snap), though at 8px a finger mostly lands on a tile. On a tile,
// a fast flick turns the page; a held or slow slide is the preview's SCRUB, inherited
// with the tiles (pip-overlay.js _scrubDown, tile-scrub.js): the window under the
// finger is previewed in the focused view and lifting ends the look, never selects.
// The tiles' container does not overflow (the pages scroll in .pages around it), so
// the scrub's pan axis is '' and every move on a tile is the scrub's; a flick's lift
// ends that scrub (its preview is cancelled) and then turns the page here.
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
// closes it. It announces opening and closing (webtmux-last-used-open) so the bridge's
// state.lastUsedOpen follows. A panel region coming takes it away (panel-host.js).
//
// AS A HOST'S STEP PICKER (the bridge's lastUsedStep; SplitManager.hostLastUsedStep):
// the overlay opened with a fixed order (showOverlay({ order })) that no layout push
// replaces while it is up, and one tile highlighted (stepHighlight: the page it is on
// is shown). A tap on a tile is the step's pick (SplitManager.pickHostLastUsed);
// Escape or the scrim closes it, which the manager takes as the step's cancel.
import { html, css } from 'lit';
import { WebtmuxPip } from './pip-overlay.js';
import { BAR } from '../preview-slots.js';
import { tileGrid } from '../panel-region.js';
import { panAxis } from '../tile-scrub.js';
import {
  isCaptureStop, isItemStop, isServiceStop, captureTileRows, PAGE_SIZE, HOLD_MS, pageCount, clampPage, liveRange, tileBox, pageAt, mayReorder, slideIntent, orderSig,
  dotsPanScroll, TAP_PX,
} from '../last-used.js';

const XTERM_CSS = new URL('../../vendor/xterm.css', import.meta.url).href;
const DOTS_H = 28;   // the page-dots strip under the pages (also a slide-to-page strip)
const PAD = 8;
const GAP = 8;

class WebtmuxLastUsed extends WebtmuxPip {
  static properties = {
    ...WebtmuxPip.properties,
    _page: { state: true },
    _count: { state: true },
    // Placed as an overlay over the terminal area rather than in the panel region.
    overlay: { type: Boolean, reflect: true },
  };

  static styles = [...WebtmuxPip.styles, css`
    .bar.lastused { flex-direction: column; overflow: hidden; }
    .pages {
      position: relative;
      flex: 1 1 auto;
      min-height: 0;
      overflow-x: auto;
      overflow-y: hidden;
      scroll-snap-type: x mandatory;
      overscroll-behavior: contain;
      touch-action: pan-x;
      scrollbar-width: none;
    }
    .pages::-webkit-scrollbar { display: none; }
    /* While the dots strip is dragged the pages follow the finger: no snapping. */
    .pages.panning { scroll-snap-type: none; scroll-behavior: auto; }
    .snaps { position: absolute; top: 0; left: 0; height: 100%; display: flex; pointer-events: none; }
    .snap { flex: 0 0 auto; height: 100%; scroll-snap-align: start; }
    .bar.lastused .tiles {
      position: absolute; top: 0; left: 0; height: 100%;
      display: block; padding: 0; overflow: visible;
    }
    .bar.lastused .ptile { position: absolute; touch-action: none; }
    /* A capture's tile (item 181): the reader's ≣ for an index, in the accent colour,
       and a "capture" tag on the frame, so it never reads as a live window. */
    .bar.lastused .ptile.capture .plabel .idx { color: var(--wt-c-4fd6ff, #4fd6ff); }
    .bar.lastused .ptile.capture .pframe { border-style: dashed; }
    .bar.lastused .ptile .cap-tag {
      position: absolute; top: 4px; right: 4px; z-index: 2; pointer-events: none;
      padding: 1px 6px; border-radius: 8px; font: 11px/16px system-ui, sans-serif;
      color: var(--wt-c-0a0c18, #0a0c18); background: var(--wt-c-4fd6ff, #4fd6ff);
    }
    .dots {
      /* ${DOTS_H + PAD}px to the finger, the dots drawn in its lower ${DOTS_H}px: it takes
         the pages' bottom padding (the grid is measured as before, so the tiles keep
         their size and now end where the strip starts). Not overlapped by the scroller,
         whose own pan-x would take a touch that starts there. */
      box-sizing: border-box;
      flex: 0 0 ${DOTS_H + PAD}px; padding-top: ${PAD}px;
      display: flex; align-items: center; justify-content: center; gap: 4px;
      touch-action: none;
    }
    .dot {
      width: 18px; height: 18px; padding: 0; border: none; background: none; cursor: pointer;
      display: flex; align-items: center; justify-content: center;
    }
    .dot::before {
      content: ''; width: 7px; height: 7px; border-radius: 50%;
      background: var(--wt-c-2c5a94, #2c5a94);
    }
    .dot.on::before { background: var(--wt-c-4fd6ff, #4fd6ff); }
    /* The tile a host's step has highlighted (stepHighlight): the focused view's cyan,
       as the switcher bar's selected box. Drawn in the page's padding, never clipped. */
    .bar.lastused .ptile.stepsel {
      outline: 3px solid var(--wt-c-4fd6ff, #4fd6ff);
      outline-offset: 1px;
      z-index: 1;
    }

    /* As an overlay (showOverlay): over the terminal area inside the host's insets —
       under the toolbar row, kept off blocked rectangles by the same variables every
       floating panel uses — above a scrim whose tap closes it. */
    .scrim { display: none; }
    :host([overlay]) .scrim {
      display: block; position: fixed; inset: 0; z-index: 199;
      background: rgba(var(--wt-c-0a0c18-rgb, 10, 12, 24), 0.6);
    }
    :host([overlay]) .bar[edge='region'] {
      left: var(--wt-host-inset-left, 0px);
      top: calc(var(--wt-toolbar-h, 44px) + var(--wt-host-inset-top, 0px));
      right: var(--wt-host-inset-right, 0px);
      bottom: var(--wt-host-inset-bottom, 0px);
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
    this._page = 0;
    this._count = 0;
    this._grid = null;
    this._pageW = 0;
    this._pressed = false;
    this._heldUntil = 0;
    this._noClickUntil = 0;
    this._slide = null;        // a pointer down on a tile: {x, y, t}
    this._fixed = null;        // a host step's order, held while it is up (showOverlay)
    this._stepId = '';         // the tile a host's step highlights
    this._scrollTimer = null;
    this._onPress = () => { this._pressed = true; };
    this._onRelease = () => {
      if (!this._pressed) return;
      this._pressed = false;
      this._heldUntil = Date.now() + HOLD_MS;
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
    this._page = 0;
    this._heldUntil = 0;
    if (this.home && !this.isConnected) this.home.appendChild(this);
    this.refreshOrder(true);
    this._watchOverlay(ov);
    if (ov) this._announce();
  }

  // The overlay: one picker over the terminal, so an open Exposé goes. `order` (a host's
  // step, SplitManager._hostStep): the tiles in that order, kept until it closes.
  showOverlay({ order = null } = {}) {
    const ex = this.manager?.expose;
    if (ex?.open && !ex.region) ex.closeOverlay();
    this._fixed = Array.isArray(order) ? order : null;
    if (!this._fixed) this._stepId = '';
    const was = this.active;
    this.show(true);
    if (was && this._fixed) this.refreshOrder(true);
  }

  _currentId() { return this.manager?.focusedItem?.()?.id || ''; }
  _orderIds() { return this._order.map((e) => e.id); }

  // A host's step highlights this window's tile (and shows its page); '' clears it.
  stepHighlight(id) {
    this._stepId = typeof id === 'string' ? id : '';
    const i = this._stepId ? this._order.findIndex((e) => e.id === this._stepId) : -1;
    if (i >= 0) {
      const p = clampPage(Math.floor(i / PAGE_SIZE), this._order.length);
      if (p !== this._page) this.goPage(p);
    }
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
      window.dispatchEvent(new CustomEvent('webtmux-last-used-open', { detail: { open: this.overlayOpen } }));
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
      window.addEventListener('webtmux-expose-open', expose);
      window.addEventListener('resize', resize);
      this._ovWatch = () => {
        window.removeEventListener('keydown', key, true);
        window.removeEventListener('webtmux-expose-open', expose);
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
    if (!this.overlayOpen || Date.now() < this._noClickUntil) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (path.some((n) => n?.classList?.contains?.('ptile') || n?.classList?.contains?.('dots'))) return;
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
    const p = clampPage(this._page, fresh.length);
    const moved = p !== this._page;
    this._page = p;
    this._applyLive();
    if (moved || force) this.updateComplete.then(() => this._scrollToPage(false));
  }

  // The windows whose tiles exist: the page shown and its neighbours (liveRange).
  _applyLive() {
    const [a, b] = liveRange(this._page, this._order.length);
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

  // ---- what WebtmuxPip does that this panel does not ---------------------------

  _persist() { return false; }
  _applyPersisted() {}
  restoreState() {}
  _applySpace() {}
  _wanted() {}
  _paintControls() {}

  _tileTip(w) {
    if (w?.kind === 'capture') return `${w.name || 'Capture'}\nTap to reopen this capture in the focused view`;
    if (w?.kind === 'service') return `${w.name || 'Service'}\nTap to open this service`;
    const label = w?.label || '…';
    const title = w?.session ? `${w.session} — window ${label}` : `window ${label}`;
    return `${title}\nTap to show it in the focused view`;
  }

  _buildTile(w) {
    const tile = super._buildTile(w);
    tile.draggable = false;
    // Keep the keyboard where it is: a press on a tile is not a focus change.
    tile.addEventListener('mousedown', (e) => e.preventDefault());
    tile.addEventListener('pointerdown', (e) => {
      this._slide = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    tile.addEventListener('pointerup', (e) => this._endSlide(e));
    tile.addEventListener('pointercancel', () => { this._slide = null; });
    return tile;
  }

  // A slide that began on a tile: a fast flick turns the page; a tap is left to the
  // click; a slow slide does nothing (it is the scrub's, once attached).
  _endSlide(e) {
    const s = this._slide;
    this._slide = null;
    if (!s) return;
    const intent = slideIntent({ dx: e.clientX - s.x, dy: e.clientY - s.y, ms: performance.now() - s.t });
    if (intent === 'tap') return;
    this._noClickUntil = Date.now() + 400;
    if (intent === 'page-next') this.goPage(this._page + 1);
    else if (intent === 'page-prev') this.goPage(this._page - 1);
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
    return shot ? `${shot.cols}x${shot.rows}\n${shot.lines.join('\n')}` : '';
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
  _tilePreview(id, w) {
    if (isServiceStop({ id })) return;   // a service has no preview: a tap shows it
    if (isCaptureStop({ id })) {
      this.manager?.hover?.leave?.();
      this._capPrev = id;
      this.manager?.previewItem?.({ kind: 'capture', id }, { source: 'tile' });
      return;
    }
    if (this._capPrev) { this._capPrev = ''; this.manager?.endItemPreview?.(); }
    super._tilePreview(id, w);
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
    if (!id || Date.now() < this._noClickUntil) return;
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

  // ---- pages --------------------------------------------------------------------
  // The pager (goPage, the scroller, the dots and their drag) is WebtmuxPip's, which the
  // Pinned panel's paged grid uses too; this panel gives it its count, page size and
  // what a page change does.

  _pagerCount() { return this._order.length; }
  _pagerSize() { return PAGE_SIZE; }
  _pageMoved() { this._applyLive(); }
  // Its own measuring (_measure, in render) and its tiles' own touch handling.
  _measurePaged() {}
  _panOf(host) { return host ? panAxis(host) : ''; }
  // The ids in the order shown (for the harness and the host's curiosity).
  get order() { return this._order.map((e) => e.id); }

  regionResized() {
    this.requestUpdate();
    this.updateComplete.then(() => { this._rescaleAll(); this._scrollToPage(false); });
  }

  // ---- drawing ------------------------------------------------------------------

  _measure() {
    if (this.overlay) { this._measureOverlay(); return; }
    const rs = document.documentElement.style;
    const w = parseFloat(rs.getPropertyValue('--wt-panel-w')) || 0;
    // The region's box (under the toolbar row with toolbarPlace 'panel'), less the part
    // in the bottom inset, which the bar's padding keeps clear (pip-overlay.js).
    const h = (parseFloat(rs.getPropertyValue('--wt-panel-h')) || 0)
      - (parseFloat(rs.getPropertyValue('--wt-panel-pad-bottom')) || 0);
    const ph = Math.max(0, h - DOTS_H);
    const g = tileGrid(PAGE_SIZE, w - 2 * PAD, ph - 2 * PAD, { gap: GAP });
    this._pageW = w;
    this._grid = { cols: g.cols, rows: g.rows, tileW: Math.floor(g.tileW), tileH: Math.floor(g.tileH), pageW: w, gap: GAP, pad: PAD };
  }

  // The overlay's box: the viewport less the host insets and the toolbar row (the CSS
  // placement above), less the 1px top edge.
  _measureOverlay() {
    let cs = null;
    try { cs = getComputedStyle(document.documentElement); } catch (e) { /* no layout */ }
    const v = (k, d = 0) => { const n = parseFloat(cs?.getPropertyValue(k)); return Number.isFinite(n) ? n : d; };
    const w = Math.max(0, (window.innerWidth || 0) - v('--wt-host-inset-left') - v('--wt-host-inset-right'));
    const h = Math.max(0, (window.innerHeight || 0) - v('--wt-toolbar-h', 44) - v('--wt-host-inset-top') - v('--wt-host-inset-bottom') - 1);
    const ph = Math.max(0, h - DOTS_H);
    const g = tileGrid(PAGE_SIZE, w - 2 * PAD, ph - 2 * PAD, { gap: GAP });
    this._pageW = w;
    this._grid = { cols: g.cols, rows: g.rows, tileW: Math.floor(g.tileW), tileH: Math.floor(g.tileH), pageW: w, gap: GAP, pad: PAD };
  }

  render() {
    this._measure();
    const n = this._count;
    const pages = pageCount(n);
    const width = `${pages * this._pageW}px`;
    return html`
      <link rel="stylesheet" href=${XTERM_CSS} />
      <div class="scrim" @mousedown=${(e) => e.preventDefault()} @click=${() => this.hide()}></div>
      <div class="bar on paged lastused" edge="region"
        @pointerdown=${this._onPress} @pointerup=${this._onRelease} @pointercancel=${this._onRelease}
        @mousedown=${(e) => e.preventDefault()} @click=${this._onBarClick}
      >
        ${n ? '' : html`<div class="empty">No windows yet.</div>`}
        <div class="pages" @scroll=${this._onScroll}>
          <div class="snaps" style="width: ${width}">
            ${Array.from({ length: pages }, () => html`<div class="snap" style="width: ${this._pageW}px"></div>`)}
          </div>
          <div class="tiles" data-slot="bar" style="width: ${width}"></div>
        </div>
        <div class="dots" role="tablist" aria-label="Pages"
          @click=${this._dotsClick}
          @pointerdown=${this._dotsDown} @pointermove=${this._dotsMove}
          @pointerup=${this._dotsUp} @pointercancel=${this._dotsUp}
        >${pages > 1 ? Array.from({ length: pages }, (_, i) => html`<button
            class="dot ${i === this._page ? 'on' : ''}" role="tab"
            aria-selected=${i === this._page ? 'true' : 'false'}
            aria-label=${`Page ${i + 1} of ${pages}`}
            @click=${(e) => this._dotClick(i, e)}
          ></button>`) : ''}</div>
      </div>
      <div class="wt-tip"></div>
    `;
  }

  _syncTiles() {
    super._syncTiles();
    const g = this._grid;
    if (!g) return;
    for (const w of this._wins) {
      const el = this._tileEl(w.windowId);
      if (!el) continue;
      const b = tileBox(w.at ?? 0, g);
      el.style.left = `${b.x}px`;
      el.style.top = `${b.y}px`;
      el.style.width = `${b.width}px`;
      el.style.height = `${b.height}px`;
      el.dataset.at = String(w.at ?? 0);
    }
    this._markStep();
  }
}

customElements.define('webtmux-last-used', WebtmuxLastUsed);

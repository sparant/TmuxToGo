// ReaderView — one scrollback reader region: a header and a read-only xterm that
// holds a snapshot of one pane's whole buffer. The arithmetic (and why a reader
// is a snapshot rather than tmux's copy mode) is in scrollback-reader.js.
//
// It is what a pane shows, as a window is, but NOT a TerminalUnit: it has no tmux
// client, no session and no socket of its own. Its reads go out over whichever
// unit is connected (SplitManager._readerSend) — they are server-global, like
// captures — and come back to it by token.
//
// Width: the terminal is always exactly as wide as the PANE, never fitted to the
// region. The snapshot's lines are logical lines, so at the pane's width they
// wrap where tmux wrapped them and the reader looks like the pane. A region
// narrower than that scrolls sideways rather than re-wrapping, which would pull
// apart anything drawn for that width (tables, boxes, progress bars). When the
// pane is resized the terminal is resized with it at once, and re-wraps its copy
// the way tmux re-wraps the pane's history — and then reads the buffer again in
// place, because a program in the pane lays itself out for its width and only a
// re-read shows what it drew (staleReason in scrollback-reader.js).
//
// Every read is one you asked for (opening the reader, ↻, the badge, a mark it
// must find), and the copy it draws stays exactly as read until you ask again —
// whatever the pane does after: new output, a resize, a TUI (Claude Code, say)
// clearing and redrawing its history. The reader never re-reads by itself; a
// poll only paints the badge, which says how the copy differs from the pane.
// (Opening a reader resizes nothing: it is drawn over the pane's live view,
// whose client stays attached — SplitManager "Two kinds of pane".)
//
// Views: a reader is shown in a pane, as a window is — in a pane of its own (a
// reader pane: its region is a leaf of the split tree) or over a pane's live view.
// The SplitManager builds its region and header strip, places, focuses, moves and
// closes it with the same code as a live view (SplitManager "views"); this class
// only draws the buffer. Focused, it is SplitManager.findReader; over a live view,
// that view is the one the toolbar and sidebar act on (SplitManager.focusedUnit).
//
// Find: the find bar searches a reader while it is the focused view
// (SplitManager.findReader). The buffer searched is this
// terminal's own rows (bufferText), so a match is shown by scrolling here
// (reveal), never by sending anything to tmux — the live pane is left alone.
// Pinned finds are drawn over it by the same HighlightLayer a live region uses.
import { guarded } from './term-write.js';
import { Terminal } from '@xterm/xterm';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { FitAddon } from '@xterm/addon-fit';
import { copyBuffers } from './copy-buffer-store.js';
import { HighlightLayer } from './highlight-layer.js';
import { FONT_SIZE_DEFAULT, loadFontSize } from './font-size.js';
import { fontStack, loadFontFamily } from './font-family.js';
import { lookOptions } from './term-theme.js';
import { READER_POLL_MS, terminalText, newsLabel, keepPlace, staleReason } from './scrollback-reader.js';
import { MARK_CONTEXT, newMark, resolveMarks, logicalLines, capKey, seesMark, inPageCapture } from './scrollback-marks.js';
import { bindTerminal } from './host-input.js';
import { TouchScroll, TOUCH_STEP_PX } from './touch-scroll.js';
import { CaptureSelect } from './capture-select.js';
import { attachProse, capturePlan, drawnClientX } from './prose-wiring.js';
import { monoOverride } from './applications.js';

// Room left beside the columns: the .xterm padding (8px a side, index.html) and
// the vertical scrollbar, which the reader shows — unlike a live region, it has
// browser-side scrollback for the bar to move through.
const PAD_PX = 16;
const SCROLLBAR_PX = 12;

let nextId = 0;

export class ReaderView {
  // region and head are the region and header strip the SplitManager builds for
  // every view (_newRegion); the reader fills in the rest. send({paneId, windowId,
  // text, anchor}) issues a read and returns false when no connection could take
  // it; onLoaded(reader) says a snapshot has been written into it. marks is the
  // SplitManager's MarkStore (scrollback-marks.js); onMarkMissing(id) says a mark
  // this reader was asked to show is not in the pane's buffer.
  //
  // A capture is kept in tmux as a named paste buffer (capture-names.js):
  // bufferName is that name, chosen by the page, and every read of the pane is
  // stored under it. restore: this reader shows a capture that is already in tmux
  // (the page was reloaded, or another browser made it) — its first read is the
  // buffer, not the pane; restoreAt is when tmux made it. onUnstored(reader, name)
  // says the server did not keep a read (a read-only connection).
  constructor({ region, head, windowId, title, send, onLoaded, marks, onMarkMissing, paneId = '',
    bufferName = '', restore = false, restoreAt = 0, onUnstored,
    applications = () => null, appOf = () => null, storedApp = () => null, onApp = () => {} }) {
    this.id = ++nextId;
    this.windowId = windowId;
    this.paneId = paneId;
    this.title = title;
    this._send = send;
    this._onLoaded = onLoaded;
    this.marks = marks || null;
    this._onMarkMissing = onMarkMissing;
    this.bufferName = bufferName;     // the tmux paste buffer holding this capture ('' = page only)
    this._restoring = !!(restore && bufferName); // the next read is the buffer, not the pane
    this._restored = false;           // the copy on screen came from the buffer: no news to poll for
    this._restoreAt = restoreAt;
    this._onUnstored = onUnstored;
    // Smart text (item 306): applications() is the server's layer; the application this copy
    // was taken from is appOf(windowId, paneId) at each read, kept by onApp and read back
    // with storedApp(bufferName) for a copy another page took (capture-apps.js).
    this._applications = applications;
    this._appOf = appOf;
    this._storedApp = storedApp;
    this._onApp = onApp;
    this.app = null;
    this._override = '';
    this._marks = [];          // the markers and decorations drawn for the marks
    this._markRows = new Map(); // mark id -> the buffer row its line starts on
    this._lines = null;        // the buffer's logical lines, while they hold
    this._pointRow = null;     // the row last clicked: the line ⌃⌥M / m marks
    this._pendingMark = null;  // a mark to show once the snapshot is drawn
    // Set by the SplitManager, as for a TerminalUnit: the pinned finds, and the
    // find in progress while this reader is the one being searched.
    this.pinSet = null;
    this.activeFindMatchers = null;
    this.anchor = '';          // the snapshot's anchor (pkg/tmux/reader.go)
    this.news = null;          // what the last poll found since the snapshot
    this.info = null;          // the pane's counters as of the last read
    this._loading = false;
    this._closed = false;
    this._stale = '';          // why the copy is out of date, when it is (staleReason)
    this.parked = false;       // closed as a view, kept as a capture (park)
    this.capturedAt = 0;       // when the copy on screen was read
    this._gone = false;        // the pane no longer exists
    this._afterLoad = 'bottom';
    this._loaded = false;      // a snapshot has been drawn
    this.snapWidth = 0;        // the pane's width when the snapshot was taken
    this.snapScreen = '';      // the hash of its screen then (pkg/tmux ReaderShot)

    // The strip (components/region-head.js) already has the label, move and close
    // every view has. The reader adds re-read to its controls, and shows its icon,
    // its status and the new-output badge beside the label.
    head.classList.add('reader-head');
    head.innerHTML = `
      <span slot="lead" class="reader-icon" aria-hidden="true">≣</span>
      <span class="reader-status"></span>
      <button class="reader-new" hidden></button>
      <button class="reader-undo" hidden title="Put back the copy you had before this re-read, where you were reading it.">↶ undo</button>`;
    head.label = title;
    head.actions = [{
      key: 'refresh',
      glyph: '↻',
      label: 'Re-read the buffer here',
      tip: 'Re-read the buffer, keeping your place.',
      run: () => this.reload('keep'),
    }, {
      key: 'mark',
      glyph: '⚑',
      label: 'Mark this line',
      tip: 'Mark the line you clicked (or the top line in view), or unmark it.\n\n'
        + 'A mark stays with the window until its line leaves the buffer, capture open or not. '
        + '[ and ] step between marks here; the marks in the sidebar (⌃⌥G) preview and jump to any of them.\n\n'
        + 'Keys: m here; ⌃⌥M in any view.',
      run: () => this.markHere(),
    }];
    const body = document.createElement('div');
    body.className = 'reader-body';
    const term = document.createElement('div');
    term.className = 'reader-term';
    body.appendChild(term);
    region.appendChild(body);
    this.region = region;
    this.head = head;
    this._body = body;
    this._termEl = term;
    this._statusEl = head.querySelector('.reader-status');
    this._newEl = head.querySelector('.reader-new');
    // A copy gone stale reads again where you are; new output, at the end.
    this._newEl.addEventListener('click', () => this.reload(this._stale ? 'keep' : 'bottom'));
    // …and a re-read you asked for can be taken back (the last one only).
    this._undoEl = head.querySelector('.reader-undo');
    this._undoEl.addEventListener('click', () => this.undoReload());
  }

  // Open the terminal. The region must be in the DOM (xterm measures it).
  init() {
    this.terminal = new Terminal({
      disableStdin: true,
      cursorBlink: false,
      cursorInactiveStyle: 'none',
      fontSize: loadFontSize() ?? FONT_SIZE_DEFAULT,
      fontFamily: fontStack(loadFontFamily()),
      allowProposedApi: true,
      ...lookOptions({ hideCursor: true }),
      scrollback: 1000,
      // Marks show as ticks beside the scrollbar (paintMarks). The width is also
      // the scrollbar's: it sits in the SCROLLBAR_PX left beside the columns.
      overviewRuler: { width: 8 },
    });
    try {
      this.terminal.loadAddon(new Unicode11Addon());
      this.terminal.unicode.activeVersion = '11';
    } catch (e) { /* default widths */ }
    this.terminal.open(this._termEl);
    // Smart text, as on a live view (prose-wiring.js): prose rows in the system font; the
    // mouse, the selection, its handles and the find highlights follow the drawn letters.
    this.prose = attachProse(this.terminal, { plan: () => this._prosePlan() });
    this._bindTouchScroll();
    // Hold to select, the handles and the Copy / Mark bubble, as in a live view (item 204).
    this._select = new CaptureSelect(this, { onHold: () => this._swipe?.end() });
    // Under a native host's hostInput the page never focuses it by itself (host-input.js).
    this._unbindHostInput = bindTerminal(this.terminal);
    this._termEl.addEventListener('mousedown', (e) => this._notePoint(e));
    this.highlights = new HighlightLayer(this.terminal, () => {
      const pins = this.pinSet?.matchers() || [];
      const active = this.activeFindMatchers?.() || [];
      return active.length ? pins.concat(active) : pins;
    }, { prose: () => this.prose });

    // Keys: the reader takes none as input; these move the view, copy, and mark.
    // It keeps the keyboard, as any view does, until another view is focused
    // (a click, ⌃⌥O). Everything else is left alone so the
    // SplitManager's global chords still work from here.
    this.terminal.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return false;
      const t = this.terminal;
      if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && ev.key === 'c') {
        const sel = t.getSelection();
        if (sel) { copyBuffers.copy(sel); t.clearSelection(); }
        return false;
      }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      switch (ev.key) {
        case 'PageUp': t.scrollPages(-1); break;
        case 'PageDown': t.scrollPages(1); break;
        case 'ArrowUp': case 'k': t.scrollLines(-1); break;
        case 'ArrowDown': case 'j': t.scrollLines(1); break;
        case 'Home': case 'g': t.scrollToTop(); break;
        case 'End': case 'G': t.scrollToBottom(); break;
        case 'Escape': t.clearSelection(); break;
        case 'm': this.markHere(); break;
        case '[': this.stepMark(-1); break;
        case ']': this.stepMark(+1); break;
        default: return false;
      }
      ev.preventDefault();
      return false;
    });

    this._resizeObs = new ResizeObserver(() => this.fit());
    this._resizeObs.observe(this._body);
    this._poll = setInterval(() => this._tick(), READER_POLL_MS);
    this.reload('bottom');
  }

  // The application this copy was taken from (its key), or null.
  get appKey() {
    return this.app || this._storedApp(this.bufferName) || null;
  }

  _prosePlan() {
    const t = this.terminal;
    const layer = this._applications();
    const app = this.appKey;
    this._override = monoOverride(layer, { app });
    return capturePlan({ cols: t.cols, rows: t.rows, layer, app });
  }

  // The applications (or the capture's recorded one) may have changed: redraw when that
  // changes how this copy is drawn.
  proseCheck() {
    if (this.prose && monoOverride(this._applications(), { app: this.appKey }) !== this._override) this.prose.refresh();
  }

  // A one-finger drag scrolls the copy, content following the finger. xterm 6
  // dropped the touch scrolling xterm 5 did itself (its new scroll area takes
  // only the wheel), so the reader does it, the way xterm 5 did: every cell
  // height of travel is one row, and while the copy can move that way the move
  // is the reader's; at either end it goes on to the page.
  _bindTouchScroll() {
    const el = this.terminal.element;
    if (!el) return;
    const swipe = new TouchScroll();
    this._swipe = swipe;
    const onStart = (e) => {
      const t = this.terminal;
      const h = el.querySelector('.xterm-screen')?.getBoundingClientRect().height;
      swipe.step = h && t.rows ? h / t.rows : TOUCH_STEP_PX;
      swipe.start(e.touches[0].clientY, e.touches.length);
    };
    const onMove = (e) => {
      // A hold that selects owns its finger: it drags the selection, it does not scroll.
      if (!swipe.active || this._select?.holding) return;
      const y = e.touches[0].clientY;
      const dy = swipe.lastY - y;            // > 0: toward newer rows
      const lines = swipe.move(y, e.touches.length);
      if (!dy) return;
      const buf = this.terminal.buffer.active;
      if (dy < 0 ? buf.viewportY <= 0 : buf.viewportY >= buf.baseY) return;
      if (lines) this.terminal.scrollLines(lines);
      e.preventDefault();
      e.stopPropagation();
    };
    const onEnd = (e) => { if (!e.touches.length) swipe.end(); };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
  }

  // Ask for a snapshot. 'bottom' lands on the newest line; 'keep' stays on the
  // line you were reading (keepPlace).
  reload(after = 'bottom') {
    if (this._closed || this._loading || this._writing) return;
    // What the re-read replaces, should you want it back (undoReload).
    this._undoNext = this._shot && this._copyState();
    this._afterLoad = after;
    const buf = this.terminal?.buffer.active;
    // At the end, "keep your place" means stay at the end.
    this._atEnd = !!buf && buf.viewportY >= buf.baseY;
    this._keep = buf && {
      oldLength: buf.length,
      oldTop: buf.viewportY,
      topText: buf.getLine(buf.viewportY)?.translateToString(true) || '',
      added: this.news?.found ? this.news.lines : 0,
    };
    this._loading = true;
    this._setStatus('reading…');
    const req = { windowId: this.windowId, paneId: this.paneId, text: true };
    if (this._restoring) req.restore = this.bufferName;
    else if (this.bufferName) req.store = this.bufferName;
    if (!this._send(req)) {
      this._loading = false;
      this._setStatus('not connected');
    }
  }

  _tick() {
    if (this._closed || this.parked || this._loading || this._gone || !this.paneId) return;
    // A copy read back from tmux has no anchor to count news from (↻ takes one).
    if (this._restored) return;
    if (document.visibilityState !== 'visible') return;
    this._send({ windowId: this.windowId, paneId: this.paneId, text: false, anchor: this.anchor });
  }

  // A TmuxReaderData for this reader.
  receive(msg) {
    if (this._closed) return;
    if (msg.text) this._loading = false;
    if (msg.error) {
      // A snapshot refused because another whole-buffer read was in flight is
      // worth one retry; anything else (the pane is gone) ends the polling.
      const busy = /already reading/.test(msg.error);
      if (busy && msg.text && !this._retried) {
        this._retried = true;
        setTimeout(() => this.reload(this._afterLoad), 800);
        return;
      }
      this._retried = false;
      if (!busy) this._gone = true;
      this._setStatus(msg.error);
      return;
    }
    this._retried = false;
    const info = msg.info || {};
    if (msg.text) {
      const restoring = this._restoring;
      // The application the pane runs as it is read (a copy read back keeps its stored one).
      msg.app = restoring ? null : this._appOf(this.windowId, info.paneId || this.paneId);
      this._applySnapshot(msg, info, atob(msg.data || ''));
      this._restoring = false;
      this._restored = restoring;
      if (!restoring) this._onApp(this);
      // Asked to keep it in tmux and not told it was: the capture is this page's.
      if (!restoring && this.bufferName && msg.buffer !== this.bufferName) {
        const was = this.bufferName;
        this.bufferName = '';
        this._onUnstored?.(this, was);
      }
      return;
    }
    // A poll about another copy than the one on screen: sent before the read
    // that replaced it, or answered while that read is still on its way.
    if (this._loading || this._writing || (msg.anchor || '') !== this.anchor) return;
    this.info = info;
    if (info.dead) this._setStatus('pane exited');
    // The copy may no longer be the pane's (a different width, or a history
    // the pane has since cleared and redrawn). It stays as read all the same;
    // the badge says so, and a click reads again where you are.
    const stale = this._loaded ? staleReason({
      snapWidth: this.snapWidth, info, news: msg.news, anchor: this.anchor, snapScreen: this.snapScreen,
    }) : '';
    this._stale = stale;
    this.news = msg.news || null;
    this._paintNew();
  }

  _applySnapshot(msg, info, binary) {
    const t = this.terminal;
    this._shot = { msg, info, binary };
    this.app = msg.app || null;
    // A re-read landed: what it replaced can be put back.
    if (!this._undoing) {
      this._undo = this._undoNext || null;
      this._undoNext = null;
      this._undoEl.hidden = !this._undo;
    }
    this.paneId = info.paneId || this.paneId;
    this.info = info;
    this.anchor = msg.anchor || '';
    this.news = null;
    this._stale = '';
    this._gone = false;
    this._loaded = true;
    this.capturedAt = this._restoring && this._restoreAt ? this._restoreAt : Date.now();
    this.snapWidth = info.width || 0;
    this.snapScreen = msg.screen || '';
    // atob gives one char per byte; the buffer is UTF-8.
    const text = new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
    const lines = (text.match(/\n/g) || []).length;
    t.reset();
    t.options.scrollback = Math.max(1000, lines * 2 + 100);
    this._resizeCols(info.width || t.cols);
    // Hide the cursor: there is no prompt here to put it at.
    this._writing = true;
    t.write('\x1b[?25l' + terminalText(text), guarded(() => {
      this._writing = false;
      // The scroll range grows with every line the write scrolled in, so by
      // now it holds the whole buffer and the scrolls below land where they
      // are sent. (Before xterm 6 the range was a browser scroll track sized a
      // frame late, which clamped a jump to row 1793 to row 0 until a private
      // call sized it here.)
      const buf = t.buffer.active;
      // Closed while the copy was being written: the terminal is disposed, and
      // xterm 6 scrolls through its renderer, which is gone (a scroll threw here).
      if (this._closed) {
        /* nothing to scroll */
      } else if (this._afterLoad === 'line') {
        // Again once the scroll area has its new size, which can still clamp it.
        const top = this._restoreTop;
        t.scrollToLine(top);
        requestAnimationFrame(() => { if (!this._closed && t.buffer.active.viewportY !== top) t.scrollToLine(top); });
      } else if (this._afterLoad === 'keep' && this._keep && !this._atEnd) {
        t.scrollToLine(keepPlace({
          ...this._keep,
          newLength: buf.length,
          rowText: (i) => buf.getLine(i)?.translateToString(true) || '',
        }));
      } else {
        t.scrollToBottom();
      }
      this._lines = null;
      this.paintMarks(true);
      if (this._pendingMark) {
        const id = this._pendingMark;
        this._pendingMark = null;
        if (!this.revealMark(id, { reread: false })) this._onMarkMissing?.(id);
      }
      this._onLoaded?.(this);
    }));
    this._setStatus(info.dead ? 'pane exited' : '');
    this._paintNew();
  }

  // The copy on screen as it is now: the snapshot, where it is read, and what it
  // knows about the pane since — what undoReload puts back.
  _copyState() {
    const buf = this.terminal?.buffer.active;
    return {
      shot: this._shot,
      top: buf ? buf.viewportY : 0,
      atEnd: !!buf && buf.viewportY >= buf.baseY,
      stale: this._stale,
      news: this.news,
      capturedAt: this.capturedAt,
    };
  }

  // Take back the last re-read you asked for: the copy before it comes back,
  // where you were reading it, with its badge (so it can be read again).
  undoReload() {
    const u = this._undo;
    if (!u || this._closed || this._loading || this._writing) return;
    this._undo = null;
    this._undoNext = null;
    this._undoEl.hidden = true;
    this._undoing = true;
    this._afterLoad = u.atEnd ? 'bottom' : 'line';
    this._restoreTop = u.top;
    this._applySnapshot(u.shot.msg, u.shot.info, u.shot.binary);
    this._undoing = false;
    this.capturedAt = u.capturedAt;
    this._stale = u.stale;
    this.news = u.news;
    this._paintNew();
    this._say('re-read undone');
  }

  // The terminal's width is the pane's; its element is sized to fit exactly that
  // many columns, and the region scrolls sideways when it is narrower.
  _resizeCols(cols) {
    const t = this.terminal;
    const changed = cols !== t.cols;
    t.resize(Math.max(2, cols), t.rows);
    // Re-wrapped: rows moved, so the marks are drawn again where their lines are now.
    if (changed && this._loaded && !this._writing) { this._lines = null; this.paintMarks(); }
    this.fit();
  }

  fit() {
    const t = this.terminal;
    // Parked, the region is out of the page and measures nothing: keep the size.
    if (!t || this._closed || this.parked || !this.region.isConnected) return;
    const cell = t._core?._renderService?.dimensions?.css?.cell;
    if (!cell || !cell.width || !cell.height) return;
    this._termEl.style.width = `${Math.ceil(t.cols * cell.width) + PAD_PX + SCROLLBAR_PX}px`;
    const avail = this._body.clientHeight - PAD_PX;
    const rows = Math.max(2, Math.floor(avail / cell.height));
    if (rows !== t.rows) t.resize(t.cols, rows);
  }

  // The text the find bar searches: one line per row of this terminal, the same
  // rows a match is scrolled to and highlighted on.
  bufferText() {
    const buf = this.terminal?.buffer.active;
    if (!buf) return '';
    const rows = new Array(buf.length);
    for (let i = 0; i < buf.length; i++) rows[i] = buf.getLine(i)?.translateToString(true) || '';
    return rows.join('\n');
  }

  // A screenful of this copy as plain text, for a thumbnail (the Exposé's tile):
  // the rows in view, or — given a mark it holds — the rows around that mark,
  // placed as revealMark would place them. { lines, cols, rows }, or null before
  // the copy is read.
  thumbLines(markId = '') {
    const t = this.terminal;
    const buf = t?.buffer.active;
    if (!buf || !this._loaded) return null;
    const row = markId ? this._markRows?.get(markId) : null;
    const top = row != null ? Math.max(0, row - Math.floor(t.rows / 3)) : buf.viewportY;
    const lines = [];
    for (let i = top; i < Math.min(buf.length, top + t.rows); i++) {
      lines.push(buf.getLine(i)?.translateToString(true) || '');
    }
    return { lines, cols: t.cols, rows: t.rows };
  }

  // Show a find match ({line, col, text}): its row a third of the way down the
  // view, the match itself selected — the find's own highlight marks every
  // match, the selection says which one is current.
  reveal(match) {
    const t = this.terminal;
    if (!t || this._closed) return;
    t.scrollToLine(Math.max(0, match.line - Math.floor(t.rows / 3)));
    t.select(match.col, match.line, Math.max(1, [...match.text].length));
  }

  setFontSize(px) {
    if (!this.terminal) return;
    this.terminal.options.fontSize = px;
    this.fit();
  }

  setFontFamily(stack) {
    if (!this.terminal) return;
    this.terminal.options.fontFamily = stack;
    this.fit();
  }

  // Theme, weight, spacing (term-theme.js). A reader's cursor stays hidden.
  setLook(look) {
    if (!this.terminal) return;
    const o = this.terminal.options;
    o.theme = { ...look.theme, cursor: look.theme.background };
    o.fontWeight = look.fontWeight;
    o.fontWeightBold = look.fontWeightBold;
    o.letterSpacing = look.letterSpacing;
    o.minimumContrastRatio = look.minimumContrastRatio;
    this.fit();
  }

  _paintNew() {
    const label = this._stale === 'width' ? '↻ pane resized'
      : this._stale ? '↻ pane redrawn'
        : newsLabel(this.news, this.snapScreen);
    this._newEl.hidden = !label;
    this._newEl.textContent = label;
    this._newEl.title = this._stale === 'width'
      ? 'The pane is a different width than when this copy was read, so the program in it lays its output out differently now. Click to read it again where you are.'
      : this._stale
        ? 'The program in the pane has redrawn what this copy holds (cleared its history and drawn it again, as a full-screen program does). This copy stays as it was until you click to read it again, where you are.'
        : this.news && !this.news.found
      ? 'More output than can be counted arrived since this snapshot, or the pane was cleared. Click to read it again.'
      : this.news?.lines
        ? 'Output that arrived since this snapshot. Click to read the buffer again and jump to the end.'
        : 'What the pane shows has changed since this snapshot — redrawn in place, with nothing new scrolled into its history. Click to read it again.';
  }

  // A word about what a key just did, gone again shortly — unlike the status, it
  // reports an act rather than a state.
  _say(text) {
    this._setStatus(text);
    clearTimeout(this._sayTimer);
    this._sayTimer = setTimeout(() => {
      if (this._statusEl.textContent === text) this._setStatus('');
    }, 2500);
  }

  _setStatus(text) {
    this._statusEl.textContent = text || '';
  }

  focus() {
    this.terminal?.focus();
  }

  // ---- marks (scrollback-marks.js) ---------------------------------------------

  // The buffer's logical lines and the row each starts on, kept until the buffer
  // is rewritten or re-wrapped.
  _logical() {
    if (this._lines) return this._lines;
    const buf = this.terminal.buffer.active;
    this._lines = logicalLines(buf.length, (i) => {
      const line = buf.getLine(i);
      // A row that runs on into the next keeps its trailing blanks.
      return { text: line?.translateToString(!buf.getLine(i + 1)?.isWrapped) || '', wrapped: !!line?.isWrapped };
    });
    return this._lines;
  }

  // The key the marks of this reader's copy carry (scrollback-marks.js capKey).
  get capKey() {
    return this.bufferName || capKey(this.id);
  }

  // The marks this reader shows: its pane's, less those of this page's other
  // captures (seesMark).
  _paneMarks() {
    return (this.marks?.forPane(this.windowId, this.paneId) || []).filter((m) => seesMark(m, this.capKey));
  }

  // Draw this pane's marks: a band over each marked line and a tick beside the
  // scrollbar. prune (after a snapshot): a mark of this pane whose line is not in
  // the buffer has left it — scrolled off the top, or cleared — and is dropped.
  // Not when the snapshot had no history to anchor on: that can be a read taken
  // between a program clearing its history and printing it again. Nor a mark of
  // a capture in this page: it goes with its capture, not with what a read finds.
  paintMarks(prune = false) {
    const t = this.terminal;
    if (!t || this._closed || !this._loaded || this._writing) return;
    for (const d of this._marks) d.dispose();
    this._marks = [];
    this._markRows = new Map();
    const marks = this._paneMarks();
    if (!marks.length) return;
    const { lines, starts } = this._logical();
    const found = resolveMarks(marks, lines);
    const buf = t.buffer.active;
    const cursor = buf.baseY + buf.cursorY;
    for (const [id, i] of found) {
      const row = starts[i];
      const marker = t.registerMarker(row - cursor);
      if (!marker) continue;
      this._marks.push(marker);
      this._markRows.set(id, row);
      const deco = t.registerDecoration({
        marker,
        width: t.cols,
        layer: 'top',
        overviewRulerOptions: { color: '#f0a742', position: 'full' },
      });
      if (!deco) continue;
      deco.onRender((el) => el.classList.add('ttg-mark'));
      this._marks.push(deco);
    }
    if (prune && this.anchor) {
      const gone = marks.filter((m) => m.paneId === this.paneId && !inPageCapture(m) && !found.has(m.id)).map((m) => m.id);
      if (gone.length) this.marks.remove(gone);
    }
  }

  // Does this copy hold mark `id`'s line?
  holdsMark(id) {
    return this._markRows?.has(id) || false;
  }

  // The line a mark goes on: the one selected, else the one last clicked while it
  // is still in view, else the top line in view.
  _currentRow() {
    const t = this.terminal;
    const buf = t.buffer.active;
    const sel = t.getSelectionPosition?.();
    if (sel) return sel.start.y;
    const p = this._pointRow;
    if (p != null && p >= buf.viewportY && p < buf.viewportY + t.rows) return p;
    return buf.viewportY;
  }

  // Remember which row a click landed on.
  _notePoint(ev) {
    const t = this.terminal;
    const cell = t?._core?._renderService?.dimensions?.css?.cell;
    const screen = this._termEl.querySelector('.xterm-screen');
    if (!cell?.height || !screen) return;
    const y = Math.floor((ev.clientY - screen.getBoundingClientRect().top) / cell.height);
    if (y >= 0 && y < t.rows) this._pointRow = t.buffer.active.viewportY + y;
  }

  // Where a find's current match is on screen ({ x, y } in client pixels), or null
  // while it is scrolled out of view.
  findPoint(match) {
    const t = this.terminal;
    const screen = this._termEl?.querySelector('.xterm-screen');
    if (!t || !screen || !match || !this._loaded) return null;
    const r = match.line - t.buffer.active.viewportY;
    if (r < 0 || r >= t.rows) return null;
    const box = screen.getBoundingClientRect();
    if (!box.height) return null;
    // The middle of the match's first character, where it is drawn.
    const at = (col, side) => drawnClientX({ prose: this.prose, cols: t.cols, row: r, col, side, box });
    return { x: (at(match.col, 'start') + at(match.col + 1, 'end')) / 2, y: box.top + ((r + 0.5) / t.rows) * box.height };
  }

  // Mark the current line — or unmark it, when it is marked. Says which ('marked',
  // 'removed'), or '' when nothing could be marked.
  markHere() {
    if (!this.terminal || !this._loaded || !this.marks) return '';
    const row = this._currentRow();
    const { lines, starts } = this._logical();
    let i = starts.length - 1;
    while (i > 0 && starts[i] > row) i--;
    if (i < 0) return '';
    const start = starts[i];
    const here = [...this._markRows].filter(([, r]) => r === start).map(([id]) => id);
    if (here.length) {
      this.marks.remove(here);
      this._say('mark removed');
      return 'removed';
    }
    this.marks.add(newMark({
      windowId: this.windowId,
      paneId: this.paneId,
      title: this.title,
      lines: lines.slice(Math.max(0, i - MARK_CONTEXT), i + 1),
      cap: this.capKey,
    }));
    this._pointRow = start;
    this._say('marked');
    return 'marked';
  }

  // The next mark below the current line (dir +1), or above it (-1).
  stepMark(dir) {
    const rows = [...new Set(this._markRows.values())].sort((a, b) => a - b);
    if (!rows.length) { this._say('no marks here — m marks a line'); return; }
    const from = this._currentRow();
    const to = dir > 0 ? rows.find((r) => r > from) : rows.filter((r) => r < from).pop();
    if (to == null) { this._say(dir > 0 ? 'no mark below' : 'no mark above'); return; }
    this._showRow(to);
  }

  // Show a mark, now or once the snapshot on its way is drawn. A mark this copy
  // does not hold may have been set after it was read, so the buffer is read
  // again first (reread); false when even a fresh copy does not hold its line.
  revealMark(id, { reread = true } = {}) {
    if (!this._loaded || this._loading || this._writing) {
      this._pendingMark = id;
      return true;
    }
    const row = this._markRows.get(id);
    if (row == null) {
      // A mark of this copy is in this copy, or nowhere: reading again would
      // only replace the copy it belongs to.
      if (!reread || this.marks?.get(id)?.cap === this.capKey) return false;
      this._pendingMark = id;
      this.reload('keep');
      return true;
    }
    this._showRow(row);
    return true;
  }

  // Scroll a row a third of the way down the view and select it, so it is plain
  // which line it is (and m unmarks it).
  _showRow(row) {
    const t = this.terminal;
    t.scrollToLine(Math.max(0, row - Math.floor(t.rows / 3)));
    t.selectLines(row, row);
    this._pointRow = row;
    this._setStatus('');
  }

  // Closed as a view, the capture is kept (the sidebar lists it): the buffer
  // and the place you were reading stay, and the polling stops until it is shown.
  park() {
    this.parked = true;
    this._select?.clear();
    this._select?.reset();
    this._pendingMark = null;
  }

  // Shown again: catch up with the pane, and draw the marks set meanwhile.
  unpark() {
    if (!this.parked) return;
    this.parked = false;
    this.fit();
    this.prose?.refresh();
    this.paintMarks();
    this._tick();
  }

  // How many rows the capture holds.
  get rowCount() {
    return this.terminal?.buffer.active.length || 0;
  }

  // A window previewed in this reader's pane while the pane has no live view
  // under it (a reader pane — SplitManager): HoverPreview draws it in a terminal
  // of its own over the reader, made the first time it is needed. It has what
  // HoverPreview borrows of a live view, and previewOf names the pane, so a
  // commit puts the window there.
  previewHost() {
    if (this._preview) return this._preview;
    const overlay = document.createElement('div');
    overlay.className = 'reader-preview';
    const termEl = document.createElement('div');
    termEl.className = 'reader-preview-term';
    overlay.appendChild(termEl);
    this.region.appendChild(overlay);
    const terminal = new Terminal({
      disableStdin: true,
      cursorBlink: false,
      cursorInactiveStyle: 'none',
      fontSize: loadFontSize() ?? FONT_SIZE_DEFAULT,
      fontFamily: fontStack(loadFontFamily()),
      ...lookOptions({ hideCursor: true }),
      scrollback: 0,
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(termEl);
    const reader = this;
    // Smart text, as the previewed window's (item 306); the thumbnails stay monospace.
    let picture = null;
    const prose = attachProse(terminal, { plan: () => capturePlan({ cols: terminal.cols, rows: terminal.rows,
      layer: reader._applications(), app: picture ? reader._appOf(picture, '') : null }) });
    this._preview = {
      prose,
      showPicture(windowId) { picture = windowId; prose.refresh(); },
      previewOf: this,
      region: this.region,
      terminal,
      terminalEl: termEl,
      fitAddon,
      layout: null,
      // Below the reader's strip, which stays.
      beginPreviewHold() {
        overlay.style.top = `${reader.head?.offsetHeight || 0}px`;
        overlay.classList.add('on');
        try { fitAddon.fit(); } catch (e) { /* not laid out yet */ }
      },
      endPreviewHold() {
        overlay.classList.remove('on');
        try { terminal.reset(); } catch (e) { /* disposed */ }
      },
      paintOptimistic() { return false; },
    };
    return this._preview;
  }

  destroy() {
    this._preview?.prose.dispose();
    this._preview?.terminal.dispose();
    this._closed = true;
    clearInterval(this._poll);
    clearTimeout(this._sayTimer);
    this._resizeObs?.disconnect();
    this.prose?.dispose();
    this.highlights?.dispose();
    for (const d of this._marks) d.dispose();
    this._select?.destroy();
    this._unbindHostInput?.();
    this.terminal?.dispose();
  }
}

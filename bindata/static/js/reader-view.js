// ReaderView — one scrollback reader region: a header and a read-only xterm that
// holds a snapshot of one pane's whole buffer. The arithmetic (and why a reader
// is a snapshot rather than tmux's copy mode) is in scrollback-reader.js.
//
// It is a region of the split tree but NOT a TerminalUnit: it has no tmux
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
// Resizes and the first read: opening a reader splits the view, so the live
// pane is resized at the same moment the reader first reads it. The browser
// sends that resize before the reader's request, and the server takes the
// snapshot only once tmux has the new size (webtty/reader.go awaitClientSize).
// What the program in the pane then does about the new size — when it redraws,
// whether it clears its history first — nothing outside it can know, so the
// reader does not try to wait for it: it re-reads when a poll shows its copy is
// wrong, and the badge says when the screen has changed under it.
//
// Find: the find bar searches a reader when the reader was the last thing
// clicked or typed into (SplitManager.findReader). The buffer searched is this
// terminal's own rows (bufferText), so a match is shown by scrolling here
// (reveal), never by sending anything to tmux — the live pane is left alone.
// Pinned finds are drawn over it by the same HighlightLayer a live region uses.
import { Terminal } from '@xterm/xterm';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { copyBuffers } from './copy-buffer-store.js';
import { HighlightLayer } from './highlight-layer.js';
import { FONT_SIZE_DEFAULT, loadFontSize } from './font-size.js';
import { fontStack, loadFontFamily } from './font-family.js';
import { READER_POLL_MS, terminalText, newsLabel, keepPlace, staleReason } from './scrollback-reader.js';

// Room left beside the columns: the .xterm padding (8px a side, index.html) and
// the vertical scrollbar, which the reader shows — unlike a live region, it has
// browser-side scrollback for the bar to move through.
const PAD_PX = 16;
const SCROLLBAR_PX = 12;

let nextId = 0;

export class ReaderView {
  // send({paneId, windowId, text, anchor}) issues a read and returns false when no
  // connection could take it; onClose asks the manager to take the region out.
  // onFocus(reader) says the reader was clicked or given the keyboard;
  // onLoaded(reader) that a snapshot has been written into it.
  constructor({ windowId, title, send, onClose, onEscape, onFocus, onLoaded }) {
    this.id = ++nextId;
    this.windowId = windowId;
    this.paneId = '';
    this.title = title;
    this._send = send;
    this._onClose = onClose;
    this._onEscape = onEscape;
    this._onFocus = onFocus;
    this._onLoaded = onLoaded;
    // Set by the SplitManager, as for a TerminalUnit: the pinned finds, and the
    // find in progress while this reader is the one being searched.
    this.pinSet = null;
    this.activeFindMatchers = null;
    this.anchor = '';          // the snapshot's anchor (pkg/tmux/reader.go)
    this.news = null;          // what the last poll found since the snapshot
    this.info = null;          // the pane's counters as of the last read
    this._loading = false;
    this._closed = false;
    this._gone = false;        // the pane no longer exists
    this._afterLoad = 'bottom';
    this._loaded = false;      // a snapshot has been drawn
    this.snapWidth = 0;        // the pane's width when the snapshot was taken
    this.snapScreen = '';      // the hash of its screen then (pkg/tmux ReaderShot)

    const region = document.createElement('div');
    region.className = 'region reader-region';
    const head = document.createElement('div');
    head.className = 'reader-head';
    head.innerHTML = `
      <span class="reader-icon" aria-hidden="true">≣</span>
      <span class="reader-title"></span>
      <span class="reader-status"></span>
      <button class="reader-new" hidden></button>
      <button class="reader-btn reader-refresh" aria-label="Re-read the buffer here"
        title="Re-read the buffer, keeping your place">↻</button>
      <button class="reader-btn reader-close" aria-label="Close the scrollback reader"
        title="Close the reader">×</button>`;
    const body = document.createElement('div');
    body.className = 'reader-body';
    const term = document.createElement('div');
    term.className = 'reader-term';
    body.appendChild(term);
    region.append(head, body);
    this.region = region;
    this._body = body;
    this._termEl = term;
    this._titleEl = head.querySelector('.reader-title');
    this._statusEl = head.querySelector('.reader-status');
    this._newEl = head.querySelector('.reader-new');
    this._titleEl.textContent = title;
    this._newEl.addEventListener('click', () => this.reload('bottom'));
    head.querySelector('.reader-refresh').addEventListener('click', () => this.reload('keep'));
    head.querySelector('.reader-close').addEventListener('click', () => this._onClose?.(this));
    region.addEventListener('mousedown', () => this._onFocus?.(this), true);
    region.addEventListener('focusin', () => this._onFocus?.(this));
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
      theme: {
        background: '#000000',
        foreground: '#eaeaea',
        cursor: '#000000',
        selection: 'rgba(255, 255, 255, 0.3)',
      },
      scrollback: 1000,
    });
    try {
      this.terminal.loadAddon(new Unicode11Addon());
      this.terminal.unicode.activeVersion = '11';
    } catch (e) { /* default widths */ }
    this.terminal.open(this._termEl);
    this.highlights = new HighlightLayer(this.terminal, () => {
      const pins = this.pinSet?.matchers() || [];
      const active = this.activeFindMatchers?.() || [];
      return active.length ? pins.concat(active) : pins;
    });

    // Keys: the reader takes none as input; these move the view, copy, or hand
    // the keyboard back to the live pane. Everything else is left alone so the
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
        case 'Escape': this._onEscape?.(); break;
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

  // Ask for a snapshot. 'bottom' lands on the newest line; 'keep' stays on the
  // line you were reading (keepPlace).
  reload(after = 'bottom') {
    if (this._closed || this._loading || this._writing) return;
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
    if (!this._send({ windowId: this.windowId, paneId: this.paneId, text: true })) {
      this._loading = false;
      this._setStatus('not connected');
    }
  }

  _tick() {
    if (this._closed || this._loading || this._gone || !this.paneId) return;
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
      this._applySnapshot(msg, info, atob(msg.data || ''));
      return;
    }
    // A poll about another copy than the one on screen: sent before the read
    // that replaced it, or answered while that read is still on its way.
    if (this._loading || this._writing || (msg.anchor || '') !== this.anchor) return;
    this.info = info;
    if (info.dead) this._setStatus('pane exited');
    // The pane was resized: re-wrap the copy now, the way tmux re-wrapped the
    // pane, so the reader is the right width while the re-read is on its way.
    if (info.width && info.width !== this.terminal.cols) this._resizeCols(info.width);
    // The copy is wrong (a different width, or a history the pane has since
    // cleared and redrawn): read it again where you are.
    if (this._loaded && staleReason({ snapWidth: this.snapWidth, info, news: msg.news })) {
      this.reload('keep');
      return;
    }
    this.news = msg.news || null;
    this._paintNew();
  }

  _applySnapshot(msg, info, binary) {
    const t = this.terminal;
    this.paneId = info.paneId || this.paneId;
    this.info = info;
    this.anchor = msg.anchor || '';
    this.news = null;
    this._gone = false;
    this._loaded = true;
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
    t.write('\x1b[?25l' + terminalText(text), () => {
      this._writing = false;
      const buf = t.buffer.active;
      if (this._afterLoad === 'keep' && this._keep && !this._atEnd) {
        t.scrollToLine(keepPlace({
          ...this._keep,
          newLength: buf.length,
          rowText: (i) => buf.getLine(i)?.translateToString(true) || '',
        }));
      } else {
        t.scrollToBottom();
      }
      this._onLoaded?.(this);
    });
    this._setStatus(info.dead ? 'pane exited' : '');
    this._paintNew();
  }

  // The terminal's width is the pane's; its element is sized to fit exactly that
  // many columns, and the region scrolls sideways when it is narrower.
  _resizeCols(cols) {
    const t = this.terminal;
    t.resize(Math.max(2, cols), t.rows);
    this.fit();
  }

  fit() {
    const t = this.terminal;
    if (!t || this._closed) return;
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

  _paintNew() {
    const label = newsLabel(this.news, this.snapScreen);
    this._newEl.hidden = !label;
    this._newEl.textContent = label;
    this._newEl.title = this.news && !this.news.found
      ? 'More output than can be counted arrived since this snapshot, or the pane was cleared. Click to read it again.'
      : this.news?.lines
        ? 'Output that arrived since this snapshot. Click to read the buffer again and jump to the end.'
        : 'What the pane shows has changed since this snapshot — redrawn in place, with nothing new scrolled into its history. Click to read it again.';
  }

  _setStatus(text) {
    this._statusEl.textContent = text || '';
  }

  focus() {
    this.terminal?.focus();
  }

  destroy() {
    this._closed = true;
    clearInterval(this._poll);
    this._resizeObs?.disconnect();
    this.highlights?.dispose();
    this.terminal?.dispose();
  }
}

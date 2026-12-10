// What the windows sidebar lists below (and, in the tree, among) its windows: the
// scrollback readers' CAPTURES and the MARKS, and at the bottom the CLIPBOARD —
// the copy buffers. It used to be a second sidebar of its own; the rows, their
// hints and their keys are the same, only the furniture went.
//
// THE CLIPBOARD. Two lists: PINNED above (entries kept outside the ring: remove,
// reorder, Clear Pinned) and RECENT below, the fixed-size RING of numbered slots
// whose write slot (where the next copy lands) is marked and can be moved. At most
// one entry is FOCUSED, and the focused one is what the system clipboard holds — so
// choosing a row is how you choose what ⌘V will paste, in this app and in every
// other one. The rules live in copy-buffers.js, where they can be tested; this file
// renders them.
//
// CAPTURES AND MARKS, by window (mark-groups.js): each window's captures — the
// buffers its readers read — with the marks set in them beneath, then the lines of
// scrollback marked in the window itself. Every one is listed, whatever session or
// window the sidebar is looking at. Rows browse as window rows do — point at one
// (or ↑ ↓ onto it) and it is previewed, click or ⏎ keeps it — and ⌃⌥G brings the
// keyboard straight to them, as ⌃⌥⇧= does to the clipboard.
//
// The sidebar (components/sidebar.js) owns the data — marks, captures, the preview,
// the peek — and hands its keys here when the keyboard is on one of these rows.
import { revealInView } from '../reveal-in-view.js';
import { html, css } from 'lit';
import { MOD_KEYS } from '../os.js';
import { copyBuffers } from '../copy-buffer-store.js';
import { settings } from '../settings-registry.js';
import { CLIP_MIN, CLIP_MAX } from '../settings/sidebar.js';
import { previewText, entryMeta, PREVIEW_CHARS } from '../copy-buffers.js';
import { HOLD_MS, TAP_SLOP_PX } from '../tile-grid.js';
import { KIND, clipItem, markItem } from '../view-item.js';
import { markGroups } from '../mark-groups.js';
import { CAPTURES_TITLE, capturesEmpty } from '../sidebar-sections.js';
import { CLEAR_CAPTURES_LABEL, clearCapturesMessage, pickCloses, dismissPanel, filterCaptureGroups, cleanCaptureName } from '../captures-panel.js';
import { matchesWords, appendChar, backspace, phraseText } from '../search.js';
import { isCoarsePointer } from '../touch-bubble.js';
import { keyHints, hardwareKeyboardAttached } from '../key-hints.js';

// How much of a buffer the hover hint shows. Far more than the row's one-line
// preview — the hint is where you go when the preview wasn't enough to tell two
// similar buffers apart — but still bounded, because a hint the height of the
// screen is not a hint.
const HINT_CHARS = 600;

// The peek tag a copy the browser refused to put on the clipboard wears on the
// clipboard's heading (sidebar.js peeks only for those copies).
export const COPY_REFUSED_PEEK_TAG = 'not on the clipboard';

export const SIDEBAR_COPY_CSS = css`
    /* Shown only while the panel is here BECAUSE of a mark, capture or refused copy (sidebar.js peek()).
       Without it a panel that appeared on its own is a panel that appeared for no
       reason — and the reader has no way to tell it from one they opened and forgot. */
    .peek-tag {
      color: var(--ttg-c-9fe3bd, #9fe3bd);
      background: rgba(55, 209, 122, 0.12);
      border: 1px solid rgba(55, 209, 122, 0.5);
      border-radius: 10px;
      padding: 1px 8px;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: none;
    }

    .buffers {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 4px;
      margin-bottom: 12px;
    }

    /* One row = the clipboard marker + the entry button, laid out exactly like a
       window row's stoplight + tab. The marker sits OUTSIDE the button for the same
       reason the stoplight does: the focused row is filled solid, and a marker on
       that fill is hardest to see precisely when it matters most. */
    .brow {
      --dotcol: 14px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .brow > .buf { flex: 1 1 auto; min-width: 0; }
    /* Paste this entry into the focused pane — always visible, because a phone has
       no hover and no ⌘V. */
    .brow > .bpaste {
      flex: 0 0 auto; align-self: stretch;
      background: var(--ttg-c-1a1a2e, #1a1a2e); color: var(--ttg-c-99aabb, #9ab); border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 4px;
      padding: 0 9px; font-size: 12px; cursor: pointer;
    }
    .brow > .bpaste:hover, .brow > .bpaste:active { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }

    /* On the clipboard right now. Hollow on every other row, so the list has one
       obvious answer to "what will ⌘V paste?". */
    .clip, .clip-gap {
      flex: 0 0 auto; width: 8px; height: 8px; box-sizing: border-box;
    }
    .clip {
      border-radius: 50%;
      border: 1px solid var(--ttg-c-5a6a8a, #5a6a8a);
      background: transparent;
    }
    .clip.on { background: var(--ttg-c-37d17a, #37d17a); border-color: var(--ttg-c-37d17a, #37d17a); box-shadow: 0 0 4px var(--ttg-c-37d17a, #37d17a); }
    /* The focused row, whose text the browser REFUSED to put on the system
       clipboard. Amber rather than green because the difference is the whole
       point: the buffer is here, ⌘V will not produce it, and one click fixes
       that. Never silently green — a dot that claims the clipboard it does not
       have is worse than no dot. */
    .clip.blocked { background: var(--ttg-c-e0a33a, #e0a33a); border-color: var(--ttg-c-e0a33a, #e0a33a); box-shadow: 0 0 4px var(--ttg-c-e0a33a, #e0a33a); }

    .buf {
      display: block;
      position: relative;
      width: 100%;
      box-sizing: border-box;
      text-align: left;
      background: var(--ttg-c-1a1a2e, #1a1a2e);
      color: var(--ttg-c-888888, #888);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 6px 10px;
      font-size: 14px;
      cursor: pointer;
      transition: all 0.2s;
    }
    .buf:hover { border-color: var(--ttg-c-e94560, #e94560); color: var(--ttg-c-ffffff, #fff); padding-right: 26px; }
    .buf.focused {
      background: var(--ttg-c-e94560, #e94560);
      border-color: var(--ttg-c-e94560, #e94560);
      color: var(--ttg-c-ffffff, #fff);
    }

    /* The buffer's own text, in the terminal's font — it came from a terminal, and
       a proportional font makes two similar command lines look alike. */
    .btext {
      display: block;
      font-family: var(--ttg-code-font);
      font-size: 12.5px;
      line-height: 1.35;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .bempty { font-style: italic; opacity: 0.75; }
    /* Size + what-happens-next, dim under the preview. */
    .bmeta {
      display: block;
      margin-top: 2px;
      font-size: 10.5px;
      letter-spacing: 0.02em;
      opacity: 0.7;
    }

    .buf .kill {
      display: none;
      position: absolute;
      top: 50%;
      right: 5px;
      transform: translateY(-50%);
      width: 18px;
      height: 18px;
      line-height: 17px;
      text-align: center;
      border-radius: 3px;
      color: var(--ttg-c-f3a7b4, #f3a7b4);
      font-size: 15px;
    }
    .buf:hover .kill { display: block; }
    .buf .kill:hover { background: var(--ttg-c-e94560, #e94560); color: var(--ttg-c-ffffff, #fff); }

    /* "+" and "Clear" share the last row: one adds, one destroys, and putting them
       side by side keeps the pair readable while the × that removes a single row
       stays on the row itself. Clear is muted until there is something to clear. */
    .actions { display: flex; gap: 8px; }
    .actions .mode-btn { flex: 1 1 auto; }
    .actions.marks-actions { flex-wrap: wrap; }
    .clear-btn { color: var(--ttg-c-f3a7b4, #f3a7b4); }
    .clear-btn:hover { border-color: var(--ttg-c-e94560, #e94560); }
    .clear-btn[disabled] {
      opacity: 0.4;
      cursor: default;
      pointer-events: none;
    }

    /* The captures and marks: rows of the buffer rows' shape, by window; the amber
       edge is the band a mark wears in a reader. Below the windows, or in the tree
       beneath each window's row (.mtree). */
    h3.marks-h, h3.clip-h { display: flex; align-items: baseline; gap: 8px; margin-top: 18px; }
    .mcount { color: var(--ttg-c-f0a742, #f0a742); font-size: 12px; letter-spacing: 0; }
    .marks { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; border-radius: 4px; }
    .mgroup {
      color: var(--ttg-c-cfd8f0, #cfd8f0);
      font-size: 11.5px;
      margin: 6px 0 0 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .mark-row { border-left: 3px solid var(--ttg-c-f0a742, #f0a742); }
    /* A capture is not a line: the reader's blue, with its ≣. */
    .mark-row.cap-row { border-left-color: var(--ttg-c-4a9eff, #4a9eff); }
    .mark-row.in-cap { margin-left: 14px; width: calc(100% - 14px); }
    .cap-icon { color: var(--ttg-c-4a9eff, #4a9eff); }
    .mark-row.cap-row:not(.open) .btext { opacity: 0.75; }
    /* A capture being named (item 187): the window rename's field, a row's width. */
    .cap-edit { box-sizing: border-box; width: 100%; min-height: 32px; }
    .mark-row.cap-row .btext.cap-named { font-weight: 600; }
    .mark-row.cap-row .cpin { display: inline-block; margin-left: 6px; padding: 0 5px; border: 1px solid var(--ttg-c-555555, #555); border-radius: 3px; font-size: 11px; line-height: 16px; color: var(--ttg-c-aaaaaa, #aaa); cursor: pointer; }
    .mark-row.cap-row .cpin.on { border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-4a9eff, #4a9eff); }
    .mark-row.cap-row.current .cpin { color: var(--ttg-c-ffffff, #fff); border-color: var(--ttg-c-ffffff, #fff); }
    .capture-slot { visibility: hidden; pointer-events: none; }
    /* The capture that is the focused view: filled, as the Windows list fills its current
       window (item 183), in the reader's blue. */
    .mark-row.cap-row.current { background: var(--ttg-c-4a9eff, #4a9eff); border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    .mark-row.cap-row.current .bmeta, .mark-row.cap-row.current .cap-icon { color: var(--ttg-c-ffffff, #fff); }
    /* The row the keyboard is on: the row itself has it. */
    .mark-row:focus, .mark-row:focus-visible { outline: none; }
    .mark-row.cursor:focus { border-color: var(--ttg-c-4a9eff, #4a9eff); border-left-color: var(--ttg-c-f0a742, #f0a742); color: var(--ttg-c-ffffff, #fff); }
    .mark-row.cap-row.cursor:focus { border-left-color: var(--ttg-c-4a9eff, #4a9eff); }
    /* Previewed, not chosen: dashed, as the windows list marks a previewed row. */
    .mark-row.previewing { border-style: dashed; border-left-style: solid; color: var(--ttg-c-ffffff, #fff); }
    .mempty { color: var(--ttg-c-666666, #666); font-size: 12px; line-height: 1.5; margin-bottom: 12px; }
    .mempty kbd, .mkeys kbd {
      background: var(--ttg-c-1a1a2e, #1a1a2e); border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 4px;
      padding: 0 5px; color: var(--ttg-c-4a9eff, #4a9eff); font-family: var(--ttg-code-font); font-size: 11px;
    }
    .mkeys { color: var(--ttg-c-666666, #666); font-size: 11px; margin: -4px 0 8px 2px; }

    .note {
      color: var(--ttg-c-666666, #666);
      font-size: 12px;
      line-height: 1.5;
      margin-top: 16px;
      padding-top: 12px;
      border-top: 1px solid var(--ttg-c-0f3460, #0f3460);
    }

    /* In the tree: a window's captures and marks, beneath its row. */
    .mtree {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-left: var(--dotcol, 14px);
      padding-left: 6px;
      border-left: 1px dashed var(--ttg-c-0f3460, #0f3460);
    }
    .clipboard:focus, .clipboard:focus-visible { outline: none; }
    .clipboard:focus .buf.focused { box-shadow: 0 0 0 1px var(--ttg-c-4a9eff, #4a9eff); }
    /* The row a copy, a mark or a capture just landed in, while the panel shows it. */
    .peeked { box-shadow: 0 0 0 1px var(--ttg-c-37d17a, #37d17a), 0 0 6px rgba(55, 209, 122, 0.6); }

    /* The clipboard's two lists. */
    .csec-h {
      display: flex; align-items: baseline; gap: 8px;
      color: var(--ttg-c-cfd8f0, #cfd8f0); font-size: 11.5px; letter-spacing: 0.04em;
      margin: 4px 0 4px 2px;
    }
    .csec-h .csec-n { color: var(--ttg-c-666666, #666); font-size: 10.5px; }
    .csec-h .csec-act {
      margin-left: auto; background: none; border: none; cursor: pointer;
      color: var(--ttg-c-f3a7b4, #f3a7b4); font-size: 11px; padding: 0 2px;
    }
    .csec-h .csec-act:hover { color: var(--ttg-c-ffffff, #fff); text-decoration: underline; }
    .csec-h .csec-act[disabled] { opacity: 0.4; cursor: default; pointer-events: none; }
    /* The write slot's marker: tap it to say "the next copy goes here". Filled on the
       write slot, hollow elsewhere. */
    .brow > .wslot {
      flex: 0 0 auto; width: 16px; height: 16px; box-sizing: border-box; padding: 0;
      display: inline-flex; align-items: center; justify-content: center;
      background: none; border: 1px solid var(--ttg-c-5a6a8a, #5a6a8a); border-radius: 3px;
      color: transparent; font-size: 10px; line-height: 1; cursor: pointer;
    }
    .brow > .wslot:hover { border-color: var(--ttg-c-4a9eff, #4a9eff); }
    .brow > .wslot.on { background: var(--ttg-c-4a9eff, #4a9eff); border-color: var(--ttg-c-4a9eff, #4a9eff); color: var(--ttg-c-ffffff, #fff); }
    .bnum {
      display: inline-block; min-width: 1.6em; margin-right: 4px; opacity: 0.6;
      font-size: 10.5px; font-variant-numeric: tabular-nums;
    }
    .buf.slot-empty { opacity: 0.45; border-style: dashed; }
    .buf.slot-empty:hover { opacity: 0.8; }
    .brow > .bpin {
      flex: 0 0 auto; align-self: stretch;
      background: var(--ttg-c-1a1a2e, #1a1a2e); color: var(--ttg-c-99aabb, #9ab); border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 4px;
      padding: 0 8px; font-size: 12px; cursor: pointer;
    }
    .brow > .bpin:hover, .brow > .bpin:active { border-color: var(--ttg-c-f0a742, #f0a742); color: var(--ttg-c-ffffff, #fff); }
    .brow > .bdrag {
      flex: 0 0 auto; width: 14px; text-align: center; cursor: grab; color: var(--ttg-c-5a6a8a, #5a6a8a);
      user-select: none; -webkit-user-select: none; font-size: 13px;
    }
    .brow.pinned { border-left: 3px solid var(--ttg-c-f0a742, #f0a742); padding-left: 3px; }
    .csize { display: flex; align-items: center; gap: 8px; margin: 6px 2px 8px; color: var(--ttg-c-888888, #888); font-size: 11.5px; }
    .csize-in {
      width: 56px; box-sizing: border-box; background: var(--ttg-c-1a1a2e, #1a1a2e); color: var(--ttg-c-cfd8f0, #cfd8f0);
      border: 1px solid var(--ttg-c-0f3460, #0f3460); border-radius: 4px; padding: 3px 6px; font-size: 12px;
    }
    .brow.dragging { opacity: 0.4; }
    .brow.drop-before { box-shadow: 0 -2px 0 var(--ttg-c-4a9eff, #4a9eff); }
    .brow.drop-after { box-shadow: 0 2px 0 var(--ttg-c-4a9eff, #4a9eff); }
`;

const ago = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

// In a native host's web view (sidebar.js hostedPage): the filter's keys come from its keyboard.
const hostedPage = () => { try { return document.documentElement.hasAttribute('data-ttg-hosted'); } catch (e) { return false; } };

const kbd = (key) => html`<kbd>${MOD_KEYS[0]}</kbd>+<kbd>${MOD_KEYS[1]}</kbd>+<kbd>${key}</kbd>`;

// The rows, their keys and their sections, for one sidebar (`host`). The host
// supplies: marks, captures, previewMarkId, paneCapture, readOnly, pinned, the
// peek (_peeking, _peekTag, _peekKey), _tip, _confirm, unit (→ the SplitManager),
// renderRoot, collapsed, focusPanel() and dismissQuiet().
export class SidebarCopy {
  constructor(host) {
    this.host = host;
    // The marks row the keyboard is on (a mark's id, or a capture's 'cap:N').
    this.markCursor = '';
    // The Captures panel's type-to-filter phrase (item 187; the Windows list's, search.js).
    this.capWords = [];
  }

  get mgr() { return this.host.unit?.manager || null; }
  get tip() { return this.host._tip; }

  groups() {
    return filterCaptureGroups(this.allGroups(), this.capWords, matchesWords);
  }

  allGroups() {
    return markGroups(this.host.captures || [], this.host.marks || []);
  }

  // ---- where the keyboard is ---------------------------------------------------

  // Which of these lists a key event happened in: 'marks' (a capture or mark row),
  // 'clip' (the clipboard), or '' (somewhere else in the sidebar).
  zoneOf(e) {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    for (const el of path) {
      if (el === this.host) break;
      if (el?.dataset?.mark) return 'marks';
      if (el?.classList?.contains('clipboard')) return 'clip';
    }
    return '';
  }

  // Does the keyboard sit in that list now?
  hasFocus(zone) {
    const el = this.host.renderRoot?.activeElement;
    if (!el) return false;
    return zone === 'marks' ? !!el.dataset?.mark : !!el.closest?.('.clipboard');
  }

  focusZone(zone) {
    if (zone === 'marks') this.focusMarks();
    else this.focusClipboard();
  }

  // The marks rows in the order they are drawn — beneath their windows in the tree,
  // so the keys walk the list as you see it.
  markOrder() {
    return [...(this.host.renderRoot?.querySelectorAll('[data-mark]') || [])].map((el) => el.dataset.mark);
  }

  focusMarks() {
    this.host.updateComplete.then(() => {
      // A capture being named keeps the keyboard in its field.
      if (this.host.editingCapture) return;
      const order = this.markOrder();
      if (!order.length) {
        // Nothing to stand on: the section's own line says how to make a mark.
        this.host.renderRoot.querySelector('.marks-h')?.scrollIntoView({ block: 'nearest' });
        this.host.focusPanel();
        return;
      }
      if (!order.includes(this.markCursor)) this.markCursor = order.includes(this.host.focusedCapture) ? this.host.focusedCapture : order[0];
      this.host.requestUpdate();
      this.host.updateComplete.then(() => {
        const el = this.host.renderRoot.querySelector(`[data-mark="${CSS.escape(this.markCursor)}"]`);
        el?.focus({ preventScroll: true });
        el?.scrollIntoView({ block: 'nearest' });
      });
    });
  }

  // The panel opened on its Captures: the current capture's row in view, as the Windows list
  // shows its current window (item 183). Nothing is focused here: the open decides that.
  revealCurrent() {
    const k = this.host.focusedCapture;
    if (!k) return;
    this.host.updateComplete.then(() => {
      try { revealInView(this.host.renderRoot.querySelector(`[data-mark="${CSS.escape(k)}"]`)); } catch (e) { /* no layout */ }
    });
  }

  focusClipboard() {
    this.host.updateComplete.then(() => {
      const el = this.host.renderRoot.querySelector('.clipboard');
      el?.focus({ preventScroll: true });
      (el?.querySelector('.buf.focused') || el)?.scrollIntoView({ block: 'nearest' });
    });
  }

  // ---- keys --------------------------------------------------------------------

  // The marks rows' keys, as the windows list's: ↑ ↓ preview, ⏎ keeps the mark
  // (and, unless pinned, closes the panel with the reader focused), ⌫ / Del
  // forgets it, Esc puts the preview back and closes.
  marksKey(e) {
    const order = this.markOrder();
    const i = order.indexOf(this.markCursor);
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (!order.length) return;
      const n = order.length;
      const next = i < 0 ? 0 : ((i + (e.key === 'ArrowDown' ? 1 : -1)) % n + n) % n;
      this.markCursor = order[next];
      this.mgr?.previewItem(this.rowItem(this.markCursor));
      this.focusMarks();
    } else if (e.key === 'Enter') {
      if (i < 0) return;
      this.capWords = [];
      this.chooseMark(this.markCursor, { keys: true });
    } else if (e.key === 'Backspace' && this.capWords.length) {
      // With a filter up, ⌫ rubs out its last character, as in the Windows list.
      this.capWords = backspace(this.capWords);
      this.host.requestUpdate();
      this.focusMarks();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (i < 0) return;
      this.markCursor = order[i + 1] || order[i - 1] || '';
      this.forget(order[i]);
      this.focusMarks();
    } else if (e.key === 'Escape') {
      // With a filter up, Esc clears the filter first; a second one closes, as in the Windows list.
      if (this.capWords.length) {
        this.clearFilter();
        if (hostedPage()) this.host._handKeysBack?.();
      } else {
        this.mgr?.endMarkPreview();
        this.host.dismissQuiet();
      }
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      this.typeahead(e.key);
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  // The clipboard's keys: ↑/↓ walk the buffers — and landing on a row IS the commit
  // (it goes straight to the clipboard), so there is no second key to remember
  // before switching windows and pasting. Escape / Enter close; ⌫/Del drops the
  // focused buffer.
  clipKey(e) {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      copyBuffers.step(e.key === 'ArrowUp' ? -1 : 1);
      this.focusClipboard();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      copyBuffers.remove(copyBuffers.focusId);
      this.focusClipboard();
    } else if (e.key === 'Escape' || (e.key === 'Enter' && e.target?.tagName !== 'BUTTON')) {
      this.host.dismissQuiet();
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  // ---- actions -----------------------------------------------------------------

  // Keep a mark or capture on screen. As the Windows sidebar's pick (item 183,
  // captures-panel.js pickCloses): a tap or click closes the list full screen, Enter unless
  // pinned or in the panel region; closing, the capture (or the mark's reader) takes the
  // keyboard. Otherwise the panel stays and the keyboard keeps going here.
  chooseMark(id, { keys = false } = {}) {
    this.markCursor = id;
    const h = this.host;
    if (pickCloses({ keys, full: !!h.full, pinned: !!h.pinned, region: !!h.region })) {
      dismissPanel(h);
      this.mgr?.chooseMark(id, { focus: true });
      return;
    }
    this.mgr?.chooseMark(id, { focus: false });
    this.focusMarks();
  }

  // ---- type-to-filter (item 187) -----------------------------------------------------

  // A printable key: the phrase grows (search.js appendChar); a key that would leave no
  // row is dropped, so the list never filters itself down to nothing; the first row left is
  // the one the keyboard is on, previewed (as ↑/↓ do). Space starts another word.
  typeahead(ch) {
    const words = appendChar(this.capWords, ch);
    if (ch !== ' ') {
      const left = filterCaptureGroups(this.allGroups(), words, matchesWords);
      const first = left.flatMap((g) => [...g.caps.flatMap((c) => [c.id, ...c.marks.map((m) => m.id)]), ...g.list.map((m) => m.id)])[0];
      if (!first) return;
      this.markCursor = first;
      this.mgr?.previewItem(this.rowItem(first));
    }
    this.capWords = words;
    this.host.requestUpdate();
    this.focusMarks();
  }

  // Esc, the chip's ✕: every row again; the keyboard stays in the list.
  clearFilter() {
    if (!this.capWords.length) return;
    this.capWords = [];
    this.host.requestUpdate();
    this.focusMarks();
  }

  // What the person has typed, while it narrows the list: the Windows list's chip.
  filterChip() {
    if (!this.capWords.length) return '';
    return html`
      <div class="filter-chip cap-filter">
        <span class="fc-label">filter</span>
        <span class="fc-text">${phraseText(this.capWords)}</span>
        <span class="fc-hint">⌫ · Esc</span>
        <button
          class="fc-clear"
          aria-label="Clear the filter"
          title="Clear the filter"
          @click=${() => this.clearFilter()}
        >✕</button>
      </div>
    `;
  }

  // ---- naming a capture (item 187) ------------------------------------------------------

  // Begin naming capture `key` inline: the Windows list's rename (double tap / double-click,
  // or the row's ⋯ Rename) — the same field, lifted above the keyboard before it takes focus
  // (sidebar.js _liftRename, item 152) and kept in view while the keyboard comes up.
  startRename(key) {
    const h = this.host;
    if (h.readOnly || !(h.captures || []).some((c) => c.id === key)) return;
    h.editingWindow = '';
    h.editingSession = '';
    h.editingCapture = key;
    this.markCursor = key;
    h.updateComplete.then(() => {
      const input = h.renderRoot.querySelector('.cap-edit');
      if (!input) return;
      h._liftRename();
      input.focus();
      h._keepRenameInView();
      input.select();
    });
  }

  renameKey(e, key) {
    if (e.key === 'Enter') {
      e.preventDefault();
      this.commitRename(e, key);
      this.focusMarks();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();          // not also the panel's Escape
      this.host.editingCapture = '';
      this.focusMarks();
    }
  }

  // Enter or a blur: the name is kept; an empty one restores the default label.
  commitRename(e, key) {
    if (this.host.editingCapture !== key) return;   // already handled (blur after Enter)
    this.host.editingCapture = '';
    this.mgr?.renameCapture(key, cleanCaptureName(e.target.value));
  }

  // A row's × (and ⌫): a capture is deleted, a mark forgotten.
  forget(key) {
    if (key.startsWith('cap:')) this.mgr?.deleteCapture(key);
    else this.mgr?.removeMark(key);
  }

  clearMarks(anchor) {
    const n = (this.host.marks || []).length;
    if (!n) return;
    this.host._confirm.ask(anchor, {
      message: `Forget ${n === 1 ? 'the mark' : `all ${n} marks`}?\nThe lines stay in the buffer; only the marks go.`,
      yes: 'Forget',
      onConfirm: () => { this.mgr?.clearMarks(); this.focusMarks(); },
    });
  }

  // Clear all captures (item 183): asks first, then every capture goes the way its × takes
  // it (its marks and buffer too; an open capture view closes).
  clearCaptures(anchor) {
    const n = (this.host.captures || []).length;
    if (!n) return;
    this.host._confirm.ask(anchor, {
      message: clearCapturesMessage(n),
      yes: CLEAR_CAPTURES_LABEL,
      onConfirm: () => { this.mgr?.clearCaptures(); this.focusMarks(); },
    });
  }

  selectBuffer(id) {
    if (id === copyBuffers.focusId) {
      // Clicking the row that is ALREADY focused re-attempts the clipboard write —
      // the recovery when the browser refused an unsolicited one, because THIS write
      // is running inside a click and no longer is. Harmless when nothing was
      // refused: it writes the same text that is already there.
      copyBuffers.retryClipboard();
    } else {
      copyBuffers.focus(id);
    }
    // The panel stays open, as after a window row's click, so the keyboard comes
    // back to the list rather than falling to <body>.
    if (!this.host.collapsed) this.focusClipboard();
  }

  // A ring row that is empty: choosing it says where the next copy goes.
  selectSlot(slot) {
    copyBuffers.setNext(slot);
    if (!this.host.collapsed) this.focusClipboard();
  }

  // A row's ×: clear one slot, or remove one pinned entry. No confirmation: unlike
  // killing a window this ends no process, and the Clear buttons — which destroy
  // several at once — are the ones that ask.
  removeBuffer(id) {
    copyBuffers.remove(id);
    this.focusClipboard();
  }

  pinSlot(slot) {
    copyBuffers.pin(slot);
    this.focusClipboard();
  }

  // Clear all asks first when it would destroy something. Pinned is never touched,
  // and the question says so.
  clearBuffers(anchor) {
    const doomed = copyBuffers.entries.length - copyBuffers.pins.length;
    if (doomed <= 0) return;
    this.host._confirm.ask(anchor, {
      message: `Clear ${doomed === 1 ? 'the 1 entry' : `all ${doomed} entries`} in Recent?\nPinned entries stay.`,
      yes: 'Clear all',
      onConfirm: () => { copyBuffers.clearRing(); this.focusClipboard(); },
    });
  }

  // The "Entries kept" field: the setting, through the registry, like a host's.
  setSizeFrom(input) {
    const n = Math.round(Number(input.value));
    if (Number.isFinite(n)) settings.set('sidebar.clipboardEntries', Math.max(CLIP_MIN, Math.min(CLIP_MAX, n)));
    input.value = String(copyBuffers.size);
  }

  clearPinned(anchor) {
    const n = copyBuffers.pins.length;
    if (!n) return;
    this.host._confirm.ask(anchor, {
      message: `Remove ${n === 1 ? 'the pinned entry' : `all ${n} pinned entries`}?\nRecent is not touched.`,
      yes: 'Clear Pinned',
      onConfirm: () => { copyBuffers.clearPinned(); this.focusClipboard(); },
    });
  }

  // Drag a pinned row onto another to reorder (a touch screen uses the row menu's
  // Move up / Move down).
  dragPin(e, id) {
    this._dragId = id;
    try { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; } catch (err) { /* synthetic event */ }
  }

  dropPin(e, overId) {
    e.preventDefault();
    const id = this._dragId;
    this._dragId = '';
    this.host.renderRoot?.querySelectorAll('.brow.drop-before, .brow.drop-after, .brow.dragging')
      .forEach((n) => n.classList.remove('drop-before', 'drop-after', 'dragging'));
    if (!id || id === overId) return;
    const to = copyBuffers.pins.findIndex((p) => p.id === overId);
    if (to !== -1) copyBuffers.movePin(id, to);
    this.focusClipboard();
  }

  // A touch hold on an empty slot opens its menu (the "⋯" is the same menu, tapped). Filled
  // rows keep the hold for the preview (tile-grid-view.js TapItems); their menu is the "⋯".
  holdStart(e, open) {
    if (e.pointerType !== 'touch') return;
    this.holdCancel();
    this._holdAt = { x: e.clientX, y: e.clientY };
    const anchor = e.currentTarget;
    this._holdTimer = setTimeout(() => { this._holdTimer = 0; this._held = true; open(anchor); }, HOLD_MS);
  }

  holdMove(e) {
    if (!this._holdTimer || !this._holdAt) return;
    if (Math.hypot(e.clientX - this._holdAt.x, e.clientY - this._holdAt.y) > TAP_SLOP_PX) this.holdCancel();
  }

  holdCancel() {
    if (this._holdTimer) clearTimeout(this._holdTimer);
    this._holdTimer = 0;
  }

  // The click that ends a hold must not also choose the row.
  heldClick() {
    const was = this._held;
    this._held = false;
    return was;
  }

  ringActions(slot, entry) {
    const out = [];
    if (entry) out.push({ key: 'pin', label: 'Pin', note: 'keep it outside the ring', run: () => this.pinSlot(slot) });
    out.push({ key: 'next', label: 'Next copy here', note: `slot ${slot}`, run: () => this.selectSlot(slot) });
    if (entry) out.push({ key: 'clear', label: 'Clear', danger: true, run: () => this.removeBuffer(entry.id) });
    return out;
  }

  pinActions(pin) {
    const i = copyBuffers.pins.findIndex((p) => p.id === pin.id);
    const n = copyBuffers.pins.length;
    const out = [];
    if (i > 0) out.push({ key: 'up', label: 'Move up', run: () => copyBuffers.movePin(pin.id, i - 1) });
    if (i < n - 1) out.push({ key: 'down', label: 'Move down', run: () => copyBuffers.movePin(pin.id, i + 1) });
    out.push({ key: 'unpin', label: 'Move back to Recent', run: () => copyBuffers.unpin(pin.id) });
    out.push({ key: 'remove', label: 'Remove', danger: true, run: () => this.removeBuffer(pin.id) });
    return out;
  }

  // ---- captures and marks --------------------------------------------------------

  // One window's captures and marks. `title`: name the window above them (the
  // lists below the windows; in the tree the row above already does).
  renderGroup(g, { title = true } = {}) {
    return html`
      ${title ? html`<div class="mgroup">${g.title}</div>` : ''}
      ${g.caps.map((c) => html`${this.renderCapture(c)}${c.marks.map((m) => this.renderMark(m, true))}`)}
      ${g.list.map((m) => this.renderMark(m))}
    `;
  }

  // In the tree, beneath a window's row.
  // `win` / `sess`: the window row it belongs to (the tree lists it after that session's
  // list grid, item 233, so the row is named on it).
  renderTreeGroup(g, { win = '', sess = '' } = {}) {
    return html`<div class="mtree" data-win=${win} data-sess=${sess}>${this.renderGroup(g, { title: false })}</div>`;
  }

  // The section below the windows: `groups` are the windows' captures and marks to
  // list here — every one in the default view, and in the tree those whose window
  // has no row on screen. `placed`: how many the tree lists beneath their windows.
  // `alone`: shown as the host's single Captures section (sidebar-sections.js): its
  // heading and empty state say Captures.
  renderMarksSection(groups, { placed = 0, alone = false } = {}) {
    const n = (this.host.marks || []).length;
    const any = groups.length || placed;
    const caps = (this.host.captures || []).length;
    // Capture: a copy of the focused window's buffer, listed here at once — the way to
    // take one without a keyboard. (Marks are set from the selection menu, or ⌃⌥M.)
    // Offered only while a live window is focused, never a capture view (item 183).
    const addMark = this.host.focusedCapture ? '' : html`<button
      class="mode-btn capture-btn"
      @mouseenter=${(ev) => this.tip.enter(ev, 'Capture the focused window\'s buffer.\nIt is listed here: open it to read, search and mark its lines.')}
      @mouseleave=${() => this.tip.leave()}
      @click=${() => { this.tip.leave(); this.mgr?.captureHere(); }}
    >Capture current window now</button>`;
    const clearCaps = caps ? html`<button
      class="mode-btn clear-btn clear-caps-btn"
      @mouseenter=${(ev) => this.tip.enter(ev, 'Delete every capture, with its marks.\nOpen capture views close.')}
      @mouseleave=${() => this.tip.leave()}
      @click=${(ev) => { this.tip.leave(); this.clearCaptures(ev.currentTarget); }}
    >${CLEAR_CAPTURES_LABEL}</button>` : '';
    return html`
      <h3 class="marks-h">${alone ? CAPTURES_TITLE : 'Marks'}${n ? html`<span class="mcount">${n}</span>` : ''}${
        this.host._peeking && this.host._peekTag && this.host._peekTag !== COPY_REFUSED_PEEK_TAG
          ? html`<span class="peek-tag">${this.host._peekTag}</span>` : ''}</h3>
      ${any ? html`
        ${keyHints() ? html`<div class="mkeys">${kbd('M')} marks a line · ${kbd('G')} comes here</div>` : ''}
        ${this.filterChip()}
        ${placed && !groups.length && !this.capWords.length ? html`<div class="mempty">Listed beneath their windows above.</div>` : ''}
        <div class="marks">${groups.map((g) => this.renderGroup(g))}</div>
        <div class="actions marks-actions">
          ${addMark || this.captureSlot()}
          ${clearCaps}
          ${n ? html`<button
            class="mode-btn clear-btn"
            @mouseenter=${(ev) => this.tip.enter(ev, 'Forget every mark, in every window.\nThe lines stay in the buffer; only the marks go.')}
            @mouseleave=${() => this.tip.leave()}
            @click=${(ev) => { this.tip.leave(); this.clearMarks(ev.currentTarget); }}
          >Clear all marks</button>` : ''}
        </div>
      ` : alone ? html`
        <div class="mempty">${capturesEmpty(isCoarsePointer() && !hardwareKeyboardAttached())}</div>
        <div class="actions">${addMark}</div>
      ` : html`
        <div class="mempty">${keyHints() ? html`No marks yet. ${kbd('M')} marks the line the cursor is on — or, in a
          capture (≣), the line you clicked (<kbd>m</kbd> there too).` : 'No marks yet. Select text and tap Mark to mark its line — or, in a capture (≣), ⚑ marks the line you tapped.'}</div>
        <div class="actions">${addMark}</div>
      `}
    `;
  }

  // While a capture is focused the panel offers no "Capture current window now" (item 183),
  // but its room is kept: the first tap on a capture focuses it, and a list scrolled to its
  // end that lost the button's row would slide every row under the finger before the second
  // tap of a double tap (item 187: the rename's double tap landed on the row above).
  captureSlot() {
    return html`<button class="mode-btn capture-slot" tabindex="-1" aria-hidden="true" disabled>Capture current window now</button>`;
  }

  // inCap: listed under the capture it belongs to.
  renderMark(m, inCap = false) {
    const cursor = m.id === this.markCursor;
    const previewing = m.id === this.host.previewMarkId;
    return html`
      <button
        class="buf has-more mark-row ${inCap ? 'in-cap' : ''} ${cursor ? 'cursor' : ''} ${previewing ? 'previewing' : ''} ${m.id === this.host._peekKey ? 'peeked' : ''}"
        tabindex="-1"
        data-mark=${m.id}
        @mouseenter=${(e) => { this.tip.enter(e, this.markHint(m, inCap)); this.mgr?.previewItem(this.rowItem(m.id)); }}
        @mouseleave=${() => { this.tip.leave(); this.mgr?.leaveItem(); }}
        @click=${() => { this.tip.leave(); this.chooseMark(m.id); }}
      >
        <span class="btext ${m.text.trim() ? '' : 'bempty'}">${m.text.trim() || '(a blank line)'}</span>
        <span class="bmeta">${ago(m.at)}${m.prefix ? ' · set at the prompt' : ''}</span>
        <span
          class="kill"
          aria-label="Forget this mark"
          title="Forget this mark"
          @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.mgr?.removeMark(m.id); this.focusMarks(); }}
        >×</span>${this.host._more('Actions for this mark', m.text.trim() || '(a blank line)', () => [
          { key: 'forget', label: 'Forget this mark', danger: true, run: () => { this.mgr?.removeMark(m.id); this.focusMarks(); } },
        ])}
      </button>
    `;
  }

  // A reader's capture: when it was read, and whether its view is on screen.
  renderCapture(c) {
    if (c.id === this.host.editingCapture) {
      return html`
        <input
          class="window-edit cap-edit"
          data-ttg-lift="own"
          aria-label="Name this capture"
          placeholder="Name this capture"
          .value=${c.name || ''}
          @keydown=${(e) => this.renameKey(e, c.id)}
          @paste=${(e) => this.host.onNamePaste(e)}
          @blur=${(e) => this.commitRename(e, c.id)}
          @click=${(e) => e.stopPropagation()}
        >`;
    }
    const cursor = c.id === this.markCursor;
    const previewing = c.id === this.host.previewMarkId;
    const when = c.at ? new Date(c.at) : null;
    const today = when && when.toDateString() === new Date().toDateString();
    const stamp = !when ? 'reading…'
      : (today ? '' : when.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ')
        + when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return html`
      <button
        class="buf has-more mark-row cap-row ${cursor ? 'cursor' : ''} ${previewing ? 'previewing' : ''} ${c.open ? 'open' : ''} ${c.id === this.host.focusedCapture ? 'current' : ''} ${c.id === this.host.paneCapture ? 'ttg-preview-glow' : ''} ${c.id === this.host._peekKey ? 'peeked' : ''}"
        tabindex="-1"
        data-mark=${c.id}
        @mouseenter=${(e) => { this.tip.enter(e, this.captureHint(c)); this.mgr?.previewItem(this.rowItem(c.id)); }}
        @mouseleave=${() => { this.tip.leave(); this.mgr?.leaveItem(); }}
        @click=${() => { this.tip.leave(); this.chooseMark(c.id); }}
        @dblclick=${() => this.startRename(c.id)}
      >
        <span class="btext ${c.name ? 'cap-named' : ''}"><span class="cap-icon">≣</span> ${c.name || `captured ${stamp}`}</span>
        <span class="bmeta">${c.name ? `captured ${stamp} · ` : ''}${c.open ? 'on screen' : 'closed'}${c.rows ? ` · ${c.rows} rows` : ''}${this.capPin(c)}</span>
        <span
          class="kill"
          aria-label="Delete this capture"
          title="Delete this capture"
          @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.mgr?.deleteCapture(c.id); this.focusMarks(); }}
        >×</span>${this.host._more('Actions for this capture', c.name || `captured ${stamp}`, () => [
          ...(this.host.readOnly ? [] : [{ key: 'rename', label: 'Rename', run: () => this.startRename(c.id) }]),
          ...(this.host.readOnly || c.pinned == null ? [] : [{ key: 'pin', label: c.pinned ? 'Unpin' : 'Pin (always keep)', run: () => this.mgr?.pinCapture(c.id, !c.pinned) }]),
          { key: 'delete', label: 'Delete this capture', danger: true, run: () => { this.mgr?.deleteCapture(c.id); this.focusMarks(); } },
        ])}
      </button>
    `;
  }

  // A capture row's pin (the captures' ring, item 231): a pinned capture is always kept;
  // the others are the newest N by their windows' last use. Offered only when the server
  // keeps the ring (c.pinned is null otherwise) and this connection may write.
  capPin(c) {
    if (c.pinned == null || this.host.readOnly) return '';
    const tip = c.pinned
      ? 'Pinned: always kept.\nUnpin to let it go once newer captures pass the limit.'
      : 'Pin this capture to always keep it.\nUnpinned captures are kept up to the limit, those of the windows you used last first.';
    return html`<span
      class="cpin ${c.pinned ? 'on' : ''}"
      role="button"
      aria-label=${c.pinned ? 'Unpin this capture' : 'Pin this capture'}
      aria-pressed=${c.pinned ? 'true' : 'false'}
      data-cap-pin=${c.id}
      @mouseenter=${(e) => this.tip.enter(e, tip)}
      @mouseleave=${() => this.tip.leave()}
      @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.mgr?.pinCapture(c.id, !c.pinned); }}
    >${c.pinned ? 'Pinned' : 'Pin'}</span>`;
  }

  // The view item (view-item.js) a captures-and-marks row stands for: a capture
  // ('cap:N') or a mark. Pointing at it previews it through the one path every list
  // of items uses (SplitManager.previewItem).
  rowItem(key) {
    if ((this.host.captures || []).some((c) => c.id === key)) return { kind: KIND.CAPTURE, id: key, session: '' };
    const m = (this.host.marks || []).find((x) => x.id === key);
    return markItem(key, { windowId: m?.windowId, title: m?.title, text: m?.text });
  }

  captureHint(c) {
    return `${c.name ? `${c.name}\n` : ''}${c.title || c.windowId}\nA capture of the buffer.\n\n`
      + (c.open
        ? 'Its view is on screen. Closing the view keeps the capture here.\n'
        : 'Its view is closed. Point to look at it · click to show it again.\n')
      + '× deletes it, and the view with it.';
  }

  markHint(m, inCap = false) {
    return `${m.title || m.windowId}\n${m.text.trim() || '(a blank line)'}\n\n`
      + (inCap
        ? 'Point to preview it in its capture · click to keep it there · × forgets it.\n'
          + 'It is a mark of the capture above it: found there however the pane has changed since, '
          + 'and deleted with it.'
        : 'Point to preview it in a capture of its window · click to keep it there · × forgets it.\n'
          + 'The mark stays until its line has left the buffer.');
  }

  // ---- the clipboard -------------------------------------------------------------

  renderClipboard() {
    const pins = copyBuffers.pins;
    const slots = copyBuffers.slots;
    const ringFilled = slots.filter(Boolean).length;
    return html`
      <h3 class="clip-h">Clipboard${this.host._peeking && this.host._peekTag === COPY_REFUSED_PEEK_TAG
        ? html`<span class="peek-tag">${this.host._peekTag}</span>` : ''}</h3>
      <div class="clipboard" tabindex="0">
        ${pins.length ? html`
          <div class="csec-h pinned-h">Pinned<span class="csec-n">${pins.length}</span>
            <button class="csec-act clear-pins-btn" type="button"
              @mouseenter=${(ev) => this.tip.enter(ev, 'Remove every pinned entry.\nRecent is not touched.')}
              @mouseleave=${() => this.tip.leave()}
              @click=${(ev) => { this.tip.leave(); this.clearPinned(ev.currentTarget); }}
            >Clear Pinned</button></div>
          <div class="buffers pinned-list">
            ${pins.map((p) => this.renderPinned(p))}
          </div>` : ''}
        <div class="csec-h recent-h">Recent<span class="csec-n">${ringFilled} of ${slots.length}</span>
          <button class="csec-act clear-btn" type="button"
            ?disabled=${ringFilled < 1}
            @mouseenter=${(ev) => this.tip.enter(ev, 'Empty every slot in Recent.\nPinned entries stay, and so does the clipboard.')}
            @mouseleave=${() => this.tip.leave()}
            @click=${(ev) => { this.tip.leave(); this.clearBuffers(ev.currentTarget); }}
          >Clear all</button></div>
        <div class="buffers ring-list">
          ${slots.map((e, i) => this.renderSlot(i + 1, e))}
        </div>
        <label class="csize">Entries kept
          <input class="csize-in" type="number" inputmode="numeric" min=${CLIP_MIN} max=${CLIP_MAX} step="1"
            .value=${String(copyBuffers.size)}
            @change=${(e) => this.setSizeFrom(e.currentTarget)}
            @keydown=${(e) => e.stopPropagation()}
          />
        </label>
        ${this.host.readOnly ? '' : html`<div class="actions">
          <button
            class="mode-btn paste-clip-btn"
            @mouseenter=${(ev) => this.tip.enter(ev, 'Paste the system clipboard (what another app copied) into the focused pane.')}
            @mouseleave=${() => this.tip.leave()}
            @click=${() => { this.tip.leave(); this.mgr?.pasteFromClipboard(); this.mgr?._panelsAside(); }}
          >Paste clipboard</button>
        </div>`}
      </div>
      <div class="note">
        Every copy goes into the marked slot, then the mark moves on, so the oldest entry
        is replaced first. Tap a slot's square to choose where the next copy goes. Pin an
        entry to keep it: it moves out of Recent and is never replaced.
        ${keyHints() ? html`${kbd('⇧=')} brings the keyboard here.` : ''}
        ${this.host.readOnly ? html`<span class="ro-note">Read-only server (started without -w) — copying still works, but
          the copy-mode toggle and pasting into a pane do not.</span>` : ''}
      </div>
    `;
  }

  // The clipboard marker dot of a row: green on the focused row, amber when the
  // browser refused to put it there.
  _clipDot(focused, blocked) {
    return html`<span
      class="clip ${blocked ? 'blocked' : (focused ? 'on' : '')}"
      role="img"
      aria-label=${blocked ? 'Held here, but the browser would not put it on the clipboard'
        : focused ? 'On the clipboard' : 'Not on the clipboard'}
      @mouseenter=${(e) => this.tip.enter(e, blocked
        ? 'This entry is here, but the browser refused to put it on the system'
          + ' clipboard — it only allows that when you have just clicked something.'
          + ' Click this row to hand it over.'
        : focused
          ? 'This entry is on the system clipboard — it is what ⌘V/Ctrl+V pastes.'
          : 'Click this row to put this entry on the clipboard.')}
      @mouseleave=${() => this.tip.leave()}
    ></span>`;
  }

  _pasteBtn(entry) {
    return this.host.readOnly ? '' : html`<button
      class="bpaste"
      data-paste=${entry.id}
      aria-label="Paste this entry into the focused pane"
      @mouseenter=${(e) => this.tip.enter(e, 'Paste this entry into the focused pane.')}
      @mouseleave=${() => this.tip.leave()}
      @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.mgr?.pasteBuffer(entry.id); }}
    >Paste</button>`;
  }

  // One slot of the ring. A filled one is a row like any other, with its number, a pin
  // button and the write-slot marker; an empty one is a faint "empty" row.
  renderSlot(slot, entry) {
    const writeHere = slot === copyBuffers.writeSlot;
    const focused = !!entry && entry.id === copyBuffers.focusId;
    const blocked = focused && copyBuffers.clipboardOk === false;
    const menu = () => this.ringActions(slot, entry);
    return html`
      <div class="brow ring ${writeHere ? 'next' : ''}" data-slot=${slot}>
        ${this._clipDot(focused, blocked)}
        <button
          class="wslot ${writeHere ? 'on' : ''}"
          type="button"
          data-next=${slot}
          aria-label=${writeHere ? `Next copy goes to slot ${slot}` : `Make slot ${slot} the next copy's slot`}
          aria-pressed=${writeHere ? 'true' : 'false'}
          @mouseenter=${(e) => this.tip.enter(e, writeHere ? `The next copy goes here (slot ${slot}).` : `Make slot ${slot} the slot the next copy goes to.`)}
          @mouseleave=${() => this.tip.leave()}
          @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.selectSlot(slot); }}
        >${writeHere ? '▸' : ''}</button>
        ${entry ? html`<button
          class="buf has-more ${focused ? 'focused' : ''} ${entry.id === this.host._peekKey ? 'peeked' : ''}"
          data-buf=${entry.id}
          data-slot-row=${slot}
          @mouseenter=${(e) => { this.tip.enter(e, this.bufferHint(slot, entry, focused)); this.mgr?.previewItem(clipItem(entry.id, { text: entry.text })); }}
          @mouseleave=${() => { this.tip.leave(); this.mgr?.leaveItem(); }}
          @click=${() => { this.tip.leave(); this.mgr?.endBufferPreview(); this.selectBuffer(entry.id); }}
        >
          <span class="btext"><span class="bnum">${slot}</span>${previewText(entry.text, PREVIEW_CHARS)}</span>
          <span class="bmeta">${this.metaLine(entry)}</span>
          <span
            class="kill"
            aria-label="Clear this slot"
            title="Clear this slot"
            @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.removeBuffer(entry.id); }}
          >×</span>${this.host._more(`Actions for slot ${slot}`, previewText(entry.text, PREVIEW_CHARS), menu)}
        </button>` : html`<button
          class="buf slot-empty"
          data-slot-row=${slot}
          @mouseenter=${(e) => this.tip.enter(e, this.bufferHint(slot, null, false))}
          @mouseleave=${() => this.tip.leave()}
          @pointerdown=${(e) => this.holdStart(e, (a) => this.host.openRowMenu(a, `slot ${slot}`, menu()))}
          @pointermove=${(e) => this.holdMove(e)}
          @pointerup=${() => this.holdCancel()}
          @pointercancel=${() => this.holdCancel()}
          @click=${() => { if (this.heldClick()) return; this.tip.leave(); this.selectSlot(slot); }}
        ><span class="btext bempty"><span class="bnum">${slot}</span>empty</span></button>`}
        ${entry ? html`<button
          class="bpin"
          type="button"
          data-pin=${slot}
          aria-label="Pin this entry"
          @mouseenter=${(e) => this.tip.enter(e, 'Pin this entry: it moves out of Recent and is kept.')}
          @mouseleave=${() => this.tip.leave()}
          @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.pinSlot(slot); }}
        >Pin</button>` : ''}
        ${entry ? this._pasteBtn(entry) : ''}
      </div>
    `;
  }

  renderPinned(pin) {
    const focused = pin.id === copyBuffers.focusId;
    const blocked = focused && copyBuffers.clipboardOk === false;
    const menu = () => this.pinActions(pin);
    return html`
      <div class="brow pinned" data-pinned=${pin.id} draggable="true"
        @dragstart=${(e) => { e.currentTarget.classList.add('dragging'); this.dragPin(e, pin.id); }}
        @dragend=${(e) => { e.currentTarget.classList.remove('dragging'); }}
        @dragover=${(e) => { if (this._dragId && this._dragId !== pin.id) { e.preventDefault(); e.currentTarget.classList.add('drop-before'); } }}
        @dragleave=${(e) => e.currentTarget.classList.remove('drop-before')}
        @drop=${(e) => this.dropPin(e, pin.id)}
      >
        ${this._clipDot(focused, blocked)}
        <span class="bdrag" aria-label="Drag to reorder" title="Drag to reorder">⠿</span>
        <button
          class="buf has-more ${focused ? 'focused' : ''} ${pin.id === this.host._peekKey ? 'peeked' : ''}"
          data-buf=${pin.id}
          @mouseenter=${(e) => { this.tip.enter(e, this.bufferHint(0, pin, focused)); this.mgr?.previewItem(clipItem(pin.id, { text: pin.text })); }}
          @mouseleave=${() => { this.tip.leave(); this.mgr?.leaveItem(); }}
          @click=${() => { this.tip.leave(); this.mgr?.endBufferPreview(); this.selectBuffer(pin.id); }}
        >
          <span class="btext">${previewText(pin.text, PREVIEW_CHARS)}</span>
          <span class="bmeta">${this.metaLine(pin)}</span>
          <span
            class="kill"
            aria-label="Remove this pinned entry"
            title="Remove this pinned entry"
            @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.removeBuffer(pin.id); }}
          >×</span>${this.host._more('Actions for this pinned entry', previewText(pin.text, PREVIEW_CHARS), menu)}
        </button>
        ${this._pasteBtn(pin)}
      </div>
    `;
  }

  // The dim line under a row's preview: how big the entry is, when the preview is not
  // all of it.
  metaLine(entry) {
    const meta = entryMeta(entry.text);
    return meta.chars && !meta.whole ? `${meta.lines} line${meta.lines === 1 ? '' : 's'} · ${meta.chars} chars` : '';
  }

  bufferHint(slot, entry, focused) {
    if (!entry) {
      return slot === copyBuffers.writeSlot
        ? `Slot ${slot} is empty and is where the next copy goes.`
        : `Slot ${slot} is empty.\nClick to make it the slot the next copy goes to.`;
    }
    const meta = entryMeta(entry.text);
    const head = focused
      ? 'On the clipboard — ⌘V/Ctrl+V pastes this.'
      : 'Click to put this entry on the clipboard.';
    const body = entry.text.length > HINT_CHARS
      ? entry.text.slice(0, HINT_CHARS) + '\n…'
      : entry.text;
    return `${head}\n${meta.lines} line${meta.lines === 1 ? '' : 's'} · ${meta.chars} chars\n\n${body}`;
  }
}

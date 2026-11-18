// What the windows sidebar lists below (and, in the tree, among) its windows: the
// scrollback readers' CAPTURES and the MARKS, and at the bottom the CLIPBOARD —
// the copy buffers. It used to be a second sidebar of its own; the rows, their
// hints and their keys are the same, only the furniture went.
//
// THE CLIPBOARD. One row per copy buffer, exactly one of them FOCUSED, and the
// focused one is what the system clipboard holds — so choosing a row is how you
// choose what ⌘V will paste, in this app and in every other one. The rules that
// decide when a copy appends a row instead of overwriting one live in
// copy-buffers.js, where they can be tested; this file renders them and says, on
// the row itself, what the next copy is about to do.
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
import { html, css } from 'lit';
import { MOD_KEYS } from '../os.js';
import { copyBuffers } from '../copy-buffer-store.js';
import { previewText, entryMeta, isEmptyEntry, PREVIEW_CHARS } from '../copy-buffers.js';
import { KIND, clipItem, markItem } from '../view-item.js';
import { markGroups } from '../mark-groups.js';
import { CAPTURES_TITLE, capturesEmpty } from '../sidebar-sections.js';
import { isCoarsePointer } from '../touch-bubble.js';

// Keystroke hints ("M marks a line", "⇧= brings the keyboard here") are for a
// keyboard: a native host's page on a touch screen (the iPhone app) drops them.
const keyHints = () => {
  let hosted = false;
  try { hosted = document.documentElement.hasAttribute('data-wt-hosted'); } catch (e) { /* none */ }
  return !(hosted && isCoarsePointer());
};

// How much of a buffer the hover hint shows. Far more than the row's one-line
// preview — the hint is where you go when the preview wasn't enough to tell two
// similar buffers apart — but still bounded, because a hint the height of the
// screen is not a hint.
const HINT_CHARS = 600;

// The peek tag a copy wears on the clipboard's heading.
export const COPY_PEEK_TAG = 'a copy just landed';

export const SIDEBAR_COPY_CSS = css`
    /* Shown only while the panel is here BECAUSE of a copy (sidebar.js peek()).
       Without it a panel that appeared on its own is a panel that appeared for no
       reason — and the reader has no way to tell it from one they opened and forgot. */
    .peek-tag {
      color: var(--wt-c-9fe3bd, #9fe3bd);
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
      background: var(--wt-c-1a1a2e, #1a1a2e); color: var(--wt-c-99aabb, #9ab); border: 1px solid var(--wt-c-0f3460, #0f3460); border-radius: 4px;
      padding: 0 9px; font-size: 12px; cursor: pointer;
    }
    .brow > .bpaste:hover, .brow > .bpaste:active { border-color: var(--wt-c-4a9eff, #4a9eff); color: var(--wt-c-ffffff, #fff); }

    /* On the clipboard right now. Hollow on every other row, so the list has one
       obvious answer to "what will ⌘V paste?". */
    .clip, .clip-gap {
      flex: 0 0 auto; width: 8px; height: 8px; box-sizing: border-box;
    }
    .clip {
      border-radius: 50%;
      border: 1px solid var(--wt-c-5a6a8a, #5a6a8a);
      background: transparent;
    }
    .clip.on { background: var(--wt-c-37d17a, #37d17a); border-color: var(--wt-c-37d17a, #37d17a); box-shadow: 0 0 4px var(--wt-c-37d17a, #37d17a); }
    /* The focused row, whose text the browser REFUSED to put on the system
       clipboard. Amber rather than green because the difference is the whole
       point: the buffer is here, ⌘V will not produce it, and one click fixes
       that. Never silently green — a dot that claims the clipboard it does not
       have is worse than no dot. */
    .clip.blocked { background: var(--wt-c-e0a33a, #e0a33a); border-color: var(--wt-c-e0a33a, #e0a33a); box-shadow: 0 0 4px var(--wt-c-e0a33a, #e0a33a); }

    .buf {
      display: block;
      position: relative;
      width: 100%;
      box-sizing: border-box;
      text-align: left;
      background: var(--wt-c-1a1a2e, #1a1a2e);
      color: var(--wt-c-888888, #888);
      border: 1px solid var(--wt-c-0f3460, #0f3460);
      border-radius: 4px;
      padding: 6px 10px;
      font-size: 14px;
      cursor: pointer;
      transition: all 0.2s;
    }
    .buf:hover { border-color: var(--wt-c-e94560, #e94560); color: var(--wt-c-ffffff, #fff); padding-right: 26px; }
    .buf.focused {
      background: var(--wt-c-e94560, #e94560);
      border-color: var(--wt-c-e94560, #e94560);
      color: var(--wt-c-ffffff, #fff);
    }

    /* The buffer's own text, in the terminal's font — it came from a terminal, and
       a proportional font makes two similar command lines look alike. */
    .btext {
      display: block;
      font-family: Menlo, Monaco, "Courier New", monospace;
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
      color: var(--wt-c-f3a7b4, #f3a7b4);
      font-size: 15px;
    }
    .buf:hover .kill { display: block; }
    .buf .kill:hover { background: var(--wt-c-e94560, #e94560); color: var(--wt-c-ffffff, #fff); }

    /* "+" and "Clear" share the last row: one adds, one destroys, and putting them
       side by side keeps the pair readable while the × that removes a single row
       stays on the row itself. Clear is muted until there is something to clear. */
    .actions { display: flex; gap: 8px; }
    .actions .mode-btn { flex: 1 1 auto; }
    .clear-btn { color: var(--wt-c-f3a7b4, #f3a7b4); }
    .clear-btn:hover { border-color: var(--wt-c-e94560, #e94560); }
    .clear-btn[disabled] {
      opacity: 0.4;
      cursor: default;
      pointer-events: none;
    }

    /* The captures and marks: rows of the buffer rows' shape, by window; the amber
       edge is the band a mark wears in a reader. Below the windows, or in the tree
       beneath each window's row (.mtree). */
    h3.marks-h, h3.clip-h { display: flex; align-items: baseline; gap: 8px; margin-top: 18px; }
    .mcount { color: var(--wt-c-f0a742, #f0a742); font-size: 12px; letter-spacing: 0; }
    .marks { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; border-radius: 4px; }
    .mgroup {
      color: var(--wt-c-cfd8f0, #cfd8f0);
      font-size: 11.5px;
      margin: 6px 0 0 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .mark-row { border-left: 3px solid var(--wt-c-f0a742, #f0a742); }
    /* A capture is not a line: the reader's blue, with its ≣. */
    .mark-row.cap-row { border-left-color: var(--wt-c-4a9eff, #4a9eff); }
    .mark-row.in-cap { margin-left: 14px; width: calc(100% - 14px); }
    .cap-icon { color: var(--wt-c-4a9eff, #4a9eff); }
    .mark-row.cap-row:not(.open) .btext { opacity: 0.75; }
    /* The row the keyboard is on: the row itself has it. */
    .mark-row:focus, .mark-row:focus-visible { outline: none; }
    .mark-row.cursor:focus { border-color: var(--wt-c-4a9eff, #4a9eff); border-left-color: var(--wt-c-f0a742, #f0a742); color: var(--wt-c-ffffff, #fff); }
    .mark-row.cap-row.cursor:focus { border-left-color: var(--wt-c-4a9eff, #4a9eff); }
    /* Previewed, not chosen: dashed, as the windows list marks a previewed row. */
    .mark-row.previewing { border-style: dashed; border-left-style: solid; color: var(--wt-c-ffffff, #fff); }
    .mempty { color: var(--wt-c-666666, #666); font-size: 12px; line-height: 1.5; margin-bottom: 12px; }
    .mempty kbd, .mkeys kbd {
      background: var(--wt-c-1a1a2e, #1a1a2e); border: 1px solid var(--wt-c-0f3460, #0f3460); border-radius: 4px;
      padding: 0 5px; color: var(--wt-c-4a9eff, #4a9eff); font-family: monospace; font-size: 11px;
    }
    .mkeys { color: var(--wt-c-666666, #666); font-size: 11px; margin: -4px 0 8px 2px; }

    .note {
      color: var(--wt-c-666666, #666);
      font-size: 12px;
      line-height: 1.5;
      margin-top: 16px;
      padding-top: 12px;
      border-top: 1px solid var(--wt-c-0f3460, #0f3460);
    }

    /* In the tree: a window's captures and marks, beneath its row. */
    .mtree {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-left: var(--dotcol, 14px);
      padding-left: 6px;
      border-left: 1px dashed var(--wt-c-0f3460, #0f3460);
    }
    .clipboard:focus, .clipboard:focus-visible { outline: none; }
    .clipboard:focus .buf.focused { box-shadow: 0 0 0 1px var(--wt-c-4a9eff, #4a9eff); }
    /* The row a copy, a mark or a capture just landed in, while the panel shows it. */
    .peeked { box-shadow: 0 0 0 1px var(--wt-c-37d17a, #37d17a), 0 0 6px rgba(55, 209, 122, 0.6); }
`;

const ago = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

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
  }

  get mgr() { return this.host.unit?.manager || null; }
  get tip() { return this.host._tip; }

  groups() {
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
      const order = this.markOrder();
      if (!order.length) {
        // Nothing to stand on: the section's own line says how to make a mark.
        this.host.renderRoot.querySelector('.marks-h')?.scrollIntoView({ block: 'nearest' });
        this.host.focusPanel();
        return;
      }
      if (!order.includes(this.markCursor)) this.markCursor = order[0];
      this.host.requestUpdate();
      this.host.updateComplete.then(() => {
        const el = this.host.renderRoot.querySelector(`[data-mark="${CSS.escape(this.markCursor)}"]`);
        el?.focus({ preventScroll: true });
        el?.scrollIntoView({ block: 'nearest' });
      });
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
      this.chooseMark(this.markCursor, { keys: true });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (i < 0) return;
      this.markCursor = order[i + 1] || order[i - 1] || '';
      this.forget(order[i]);
      this.focusMarks();
    } else if (e.key === 'Escape') {
      this.mgr?.endMarkPreview();
      this.host.dismissQuiet();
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

  // Keep a mark on screen. From the keyboard (⏎) it is where you are going: the
  // reader takes the keyboard and the panel closes, unless pinned. A click keeps
  // going here, as a click on a window row does.
  chooseMark(id, { keys = false } = {}) {
    this.markCursor = id;
    if (keys && !this.host.pinned && !this.host.region) {
      this.host.collapsed = true;
      this.mgr?.chooseMark(id, { focus: true });
      return;
    }
    this.mgr?.chooseMark(id, { focus: false });
    this.focusMarks();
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

  addBuffer() {
    copyBuffers.add();
    this.focusClipboard();
  }

  // A row's ×. No confirmation: unlike killing a window this ends no process, and
  // Clear — which destroys several at once — is the one that asks.
  removeBuffer(id) {
    copyBuffers.remove(id);
    this.focusClipboard();
  }

  // Clear asks first when it would destroy something. The kept entry is the
  // focused one — the clipboard's — so the question can promise that ⌘V still
  // pastes what it pasted a moment ago.
  clearBuffers(anchor) {
    const doomed = copyBuffers.length - 1;
    if (doomed <= 0) return;
    this.host._confirm.ask(anchor, {
      message: `Clear ${doomed} buffer${doomed === 1 ? '' : 's'}?\nThe focused one stays, and so does the clipboard.`,
      yes: 'Clear',
      onConfirm: () => { copyBuffers.clear(); this.focusClipboard(); },
    });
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
  renderTreeGroup(g) {
    return html`<div class="mtree">${this.renderGroup(g, { title: false })}</div>`;
  }

  // The section below the windows: `groups` are the windows' captures and marks to
  // list here — every one in the default view, and in the tree those whose window
  // has no row on screen. `placed`: how many the tree lists beneath their windows.
  // `alone`: shown as the host's single Captures section (sidebar-sections.js): its
  // heading and empty state say Captures.
  renderMarksSection(groups, { placed = 0, alone = false } = {}) {
    const n = (this.host.marks || []).length;
    const any = groups.length || placed;
    // Add mark: the line the cursor is on in the focused window (⌃⌥M, markHere) — the
    // way to set a mark without a keyboard. The new mark is listed here at once.
    const addMark = html`<button
      class="mode-btn add-mark-btn"
      @mouseenter=${(ev) => this.tip.enter(ev, 'Mark the line the cursor is on in the focused window.\nThe window\'s buffer is captured with it, so the line stays findable.')}
      @mouseleave=${() => this.tip.leave()}
      @click=${() => { this.tip.leave(); this.mgr?.markHere(); }}
    >Add mark</button>`;
    return html`
      <h3 class="marks-h">${alone ? CAPTURES_TITLE : 'Marks'}${n ? html`<span class="mcount">${n}</span>` : ''}${
        this.host._peeking && this.host._peekTag && this.host._peekTag !== COPY_PEEK_TAG
          ? html`<span class="peek-tag">${this.host._peekTag}</span>` : ''}</h3>
      ${any ? html`
        ${keyHints() ? html`<div class="mkeys">${kbd('M')} marks a line · ${kbd('G')} comes here</div>` : ''}
        ${placed && !groups.length ? html`<div class="mempty">Listed beneath their windows above.</div>` : ''}
        <div class="marks">${groups.map((g) => this.renderGroup(g))}</div>
        <div class="actions">
          ${addMark}
          ${n ? html`<button
            class="mode-btn clear-btn"
            @mouseenter=${(ev) => this.tip.enter(ev, 'Forget every mark, in every window.\nThe lines stay in the buffer; only the marks go.')}
            @mouseleave=${() => this.tip.leave()}
            @click=${(ev) => { this.tip.leave(); this.clearMarks(ev.currentTarget); }}
          >Clear all marks</button>` : ''}
        </div>
      ` : alone ? html`
        <div class="mempty">${capturesEmpty(isCoarsePointer())}</div>
        <div class="actions">${addMark}</div>
      ` : html`
        <div class="mempty">${keyHints() ? html`No marks yet. ${kbd('M')} marks the line the cursor is on — or, in a
          scrollback reader (≣), the line you clicked (<kbd>m</kbd> there too).` : 'No marks yet. Add mark marks the line the cursor is on — or, in a scrollback reader (≣), ⚑ marks the line you tapped.'}</div>
        <div class="actions">${addMark}</div>
      `}
    `;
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
    const cursor = c.id === this.markCursor;
    const previewing = c.id === this.host.previewMarkId;
    const when = c.at ? new Date(c.at) : null;
    const today = when && when.toDateString() === new Date().toDateString();
    const stamp = !when ? 'reading…'
      : (today ? '' : when.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ')
        + when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return html`
      <button
        class="buf has-more mark-row cap-row ${cursor ? 'cursor' : ''} ${previewing ? 'previewing' : ''} ${c.open ? 'open' : ''} ${c.id === this.host.paneCapture ? 'wt-preview-glow' : ''} ${c.id === this.host._peekKey ? 'peeked' : ''}"
        tabindex="-1"
        data-mark=${c.id}
        @mouseenter=${(e) => { this.tip.enter(e, this.captureHint(c)); this.mgr?.previewItem(this.rowItem(c.id)); }}
        @mouseleave=${() => { this.tip.leave(); this.mgr?.leaveItem(); }}
        @click=${() => { this.tip.leave(); this.chooseMark(c.id); }}
      >
        <span class="btext"><span class="cap-icon">≣</span> captured ${stamp}</span>
        <span class="bmeta">${c.open ? 'on screen' : 'closed'}${c.rows ? ` · ${c.rows} rows` : ''}</span>
        <span
          class="kill"
          aria-label="Delete this capture"
          title="Delete this capture"
          @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.mgr?.deleteCapture(c.id); this.focusMarks(); }}
        >×</span>${this.host._more('Actions for this capture', `captured ${stamp}`, () => [
          { key: 'delete', label: 'Delete this capture', danger: true, run: () => { this.mgr?.deleteCapture(c.id); this.focusMarks(); } },
        ])}
      </button>
    `;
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
    return `${c.title || c.windowId}\nA scrollback reader's copy of the buffer.\n\n`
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
        : 'Point to preview it in a reader of its window · click to keep it there · × forgets it.\n'
          + 'The mark stays until its line has left the buffer.');
  }

  // ---- the clipboard -------------------------------------------------------------

  renderClipboard() {
    const entries = copyBuffers.entries;
    return html`
      <h3 class="clip-h">Clipboard${this.host._peeking && this.host._peekTag === COPY_PEEK_TAG
        ? html`<span class="peek-tag">${this.host._peekTag}</span>` : ''}</h3>
      <div class="clipboard" tabindex="0">
        <div class="buffers">
          ${entries.map((e) => this.renderBuffer(e))}
        </div>
        <div class="actions">
          <button
            class="mode-btn"
            @mouseenter=${(ev) => this.tip.enter(ev, 'Add an empty buffer and focus it.\nThe next copy lands there, so nothing you have already collected is touched.')}
            @mouseleave=${() => this.tip.leave()}
            @click=${() => { this.tip.leave(); this.addBuffer(); }}
          >+ buffer</button>
          <button
            class="mode-btn clear-btn"
            ?disabled=${copyBuffers.length < 2}
            @mouseenter=${(ev) => this.tip.enter(ev, 'Remove every buffer except the focused one.\nThe clipboard is unchanged — the entry it holds is the one that stays.')}
            @mouseleave=${() => this.tip.leave()}
            @click=${(ev) => { this.tip.leave(); this.clearBuffers(ev.currentTarget); }}
          >Clear</button>
        </div>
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
        The focused buffer is the clipboard. Copy again before pasting to make a new
        buffer. Copy after pasting replaces the buffer just used.
        ${keyHints() ? html`${kbd('⇧=')} brings the keyboard here.` : ''}
        ${this.host.readOnly ? html`<span class="ro-note">Read-only server (started without -w) — copying still works, but
          the copy-mode toggle and pasting into a pane do not.</span>` : ''}
      </div>
    `;
  }

  // One buffer row. The dim second line answers the two questions a one-line
  // preview cannot: how much is actually in there, and what the next copy will do
  // to this entry — which is the one piece of this feature that is otherwise
  // invisible until it has already happened.
  renderBuffer(entry) {
    const focused = entry.id === copyBuffers.focusId;
    const empty = isEmptyEntry(entry);
    const meta = entryMeta(entry.text);
    // The focused row normally IS the system clipboard — but only if the browser
    // accepted the write. It may not have: a copy that arrives from the terminal
    // (tmux's yank, a program's "(c to copy)") happens with no user gesture behind
    // it, and that is exactly the write browsers are allowed to refuse. Show the
    // refusal on the row, where the fix — clicking it, which IS a gesture — is.
    const blocked = focused && !empty && copyBuffers.clipboardOk === false;
    return html`
      <div class="brow">
        <span
          class="clip ${blocked ? 'blocked' : (focused ? 'on' : '')}"
          role="img"
          aria-label=${blocked ? 'Held here, but the browser would not put it on the clipboard'
            : focused ? 'On the clipboard' : 'Not on the clipboard'}
          @mouseenter=${(e) => this.tip.enter(e, blocked
            ? 'This buffer is here, but the browser refused to put it on the system'
              + ' clipboard — it only allows that when you have just clicked something.'
              + ' Click this row to hand it over.'
            : focused
              ? 'This buffer is on the system clipboard — it is what ⌘V/Ctrl+V pastes.'
              : 'Click this row to put this buffer on the clipboard.')}
          @mouseleave=${() => this.tip.leave()}
        ></span>
        <button
          class="buf has-more ${focused ? 'focused' : ''} ${entry.id === this.host._peekKey ? 'peeked' : ''}"
          data-buf=${entry.id}
          @mouseenter=${(e) => { this.tip.enter(e, this.bufferHint(entry, focused)); if (!empty) this.mgr?.previewItem(clipItem(entry.id, { text: entry.text })); }}
          @mouseleave=${() => { this.tip.leave(); this.mgr?.leaveItem(); }}
          @click=${() => { this.tip.leave(); this.mgr?.endBufferPreview(); this.selectBuffer(entry.id); }}
        >
          <span class="btext ${empty ? 'bempty' : ''}">${empty ? 'empty — the next copy lands here' : previewText(entry.text, PREVIEW_CHARS)}</span>
          <span class="bmeta">${this.metaLine(entry, focused, meta)}</span>
          <span
            class="kill"
            aria-label="Remove this buffer"
            title="Remove this buffer"
            @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.removeBuffer(entry.id); }}
          >×</span>${this.host._more('Actions for this buffer', empty ? 'empty buffer' : previewText(entry.text, PREVIEW_CHARS), () => [
            { key: 'remove', label: 'Remove this buffer', danger: true, run: () => this.removeBuffer(entry.id) },
          ])}
        </button>
        ${empty || this.host.readOnly ? '' : html`<button
          class="bpaste"
          data-paste=${entry.id}
          aria-label="Paste this buffer into the focused pane"
          @mouseenter=${(e) => this.tip.enter(e, 'Paste this buffer into the focused pane.')}
          @mouseleave=${() => this.tip.leave()}
          @click=${(e) => { e.stopPropagation(); this.tip.leave(); this.mgr?.pasteBuffer(entry.id); }}
        >Paste</button>`}
      </div>
    `;
  }

  // The dim line under a row's preview: size first (a fact), then what the next
  // copy does to THIS row (a consequence), and only on the focused row — the
  // append/overwrite rule is only ever about the focused buffer.
  metaLine(entry, focused, meta) {
    const size = meta.chars
      ? (meta.whole ? '' : `${meta.lines} line${meta.lines === 1 ? '' : 's'} · ${meta.chars} chars`)
      : '';
    if (!focused) return size;
    const next = isEmptyEntry(entry) || copyBuffers.spent
      ? 'next copy replaces this'
      : 'next copy adds a buffer';
    return size ? `${size} · ${next}` : next;
  }

  bufferHint(entry, focused) {
    if (isEmptyEntry(entry)) {
      return 'An empty buffer.\nCopy something (⌘C / Ctrl+C, or a tmux copy) and it lands here.';
    }
    const meta = entryMeta(entry.text);
    const head = focused
      ? 'On the clipboard — ⌘V/Ctrl+V pastes this.'
      : 'Click to put this buffer on the clipboard.';
    const body = entry.text.length > HINT_CHARS
      ? entry.text.slice(0, HINT_CHARS) + '\n…'
      : entry.text;
    return `${head}\n${meta.lines} line${meta.lines === 1 ? '' : 's'} · ${meta.chars} chars\n\n${body}`;
  }
}

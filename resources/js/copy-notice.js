// The toolbar line a TERMINAL copy shows: "Clipboard copy: <what was copied>".
//
// Copies reach the ring two ways. This page's own (⌘C over a selection, the touch
// Copy, a capture, the reader) the user just made with their own hand in this page,
// so they need no announcement. A copy that arrives as OSC 52 was made on the tmux
// side: a program's (ranger's `yp`, a CLI's "(c to copy)") or tmux's own copy-mode
// yank. Nothing on screen says that happened, so it gets a brief notice.
//
// One rule decides it: a terminal copy is announced unless the same text was copied
// in the last ECHO_MS. That is the same copy arriving a second time: this page's
// own copy coming back from tmux, or the second split region viewing the same
// window (tmux forwards the sequence to every client showing the pane).

export const ECHO_MS = 2000;

// The longest copied text quoted in the notice. The toolbar cuts the line to its
// width anyway; this only keeps a megabyte copy out of the DOM and the tooltip.
export const QUOTE_MAX = 80;

// "Clipboard copy: <text>" with the text on one line (runs of whitespace, newlines
// included, become one space) and cut at QUOTE_MAX with an ellipsis.
export function copyNoticeText(text) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return 'Clipboard copy';
  const quote = flat.length > QUOTE_MAX ? flat.slice(0, QUOTE_MAX).trimEnd() + '…' : flat;
  return `Clipboard copy: ${quote}`;
}

export class CopyNotices {
  constructor() { this._last = null; }

  // Every copy into the ring, from either source, calls this (CopyBufferStore.copy).
  copied(text, now = Date.now()) {
    this._last = { text: String(text ?? ''), at: now };
  }

  // The notice for a copy that arrived from the terminal, or '' when there is
  // nothing to announce. Ask BEFORE the copy goes into the ring, which records it.
  forTerminal(text, now = Date.now()) {
    const s = String(text ?? '');
    if (!s) return '';
    const last = this._last;
    if (last && last.text === s && now - last.at < ECHO_MS) return '';
    return copyNoticeText(s);
  }
}

export const copyNotices = new CopyNotices();

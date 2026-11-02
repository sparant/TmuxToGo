// The scrollback reader — the browser half's arithmetic. Import-free so node can
// test it; the view itself is reader-view.js.
//
// A reader is a read-only second view of one pane's history, opened beside the
// live pane so old output can be read while the prompt is in use. tmux cannot
// show one pane in two scroll positions (copy mode belongs to the pane, not the
// client), so the reader is a SNAPSHOT drawn here: the whole buffer, captured
// with colours and with tmux's own wraps joined back into logical lines (see
// pkg/tmux/reader.go), written into a terminal exactly as wide as the pane.
//
// The snapshot stays put — that is the point of it. While it is open the pane
// is polled, and what arrived since is shown as a count you can click to re-read
// the buffer at the bottom.

// How often an open reader polls the pane. One tmux command list (the counters
// and the last rows of history); cheap, but there is no reason to ask faster
// than someone reads a badge.
export const READER_POLL_MS = 2000;

// The text as a terminal wants it: capture-pane ends lines with a bare \n, which
// a terminal reads as "down one row, same column".
export function terminalText(text) {
  return String(text || '').replace(/\r?\n/g, '\r\n');
}

// The badge on the reader's header, from a poll's news (pkg/tmux/reader.go
// ReaderNews): how many lines have scrolled into the pane's history since the
// snapshot, counted after an anchor — the snapshot's last few history lines —
// so neither a full history trimming nor the pane being re-wrapped by a resize
// can throw the count off. When the anchor is gone (clear-history, or more
// output than the poll looks back through) the count is unknown, and the badge
// says there is new output without making a number up. '' when there is
// nothing to say.
//
// With no new lines, the screen can still have changed — a program redrawing
// in place (a status line, a spinner, a full-screen program laying itself out
// again for a new width). The snapshot's last screenful is then not what the
// pane shows, which the badge says too when it is given the snapshot's screen
// hash to compare with the poll's.
export function newsLabel(news, snapScreen = '') {
  if (!news) return '';
  if (!news.found) return '↓ new output';
  const n = Number(news.lines) || 0;
  if (n) return `↓ ${n.toLocaleString()} new line${n === 1 ? '' : 's'}`;
  if (snapScreen && news.screen && news.screen !== snapScreen) return '↓ updated';
  return '';
}

// Whether a poll says the reader's copy is out of date in a way the reader
// should put right by itself — re-read in place, without being asked — rather
// than leave to the badge. Not "something new arrived" (that is the badge's,
// and the reader stays put for it), but evidence that what it holds is wrong:
//
//   'width'  the pane is not the width the snapshot was taken at. A program in
//            the pane lays its output out for its width, so a copy re-wrapped
//            by the browser is a guess at what it will draw;
//   'anchor' the history lines the snapshot was anchored on are gone. That is
//            a program clearing its history to draw it all again (as a TUI
//            redrawing for a new size does), or clear-history: either way the
//            history the reader holds is no longer the pane's.
//   'unanchored'  the snapshot had too little history to anchor on (anchor ''),
//            and anything has changed since — lines added or the screen
//            redrawn. Without an anchor nothing tells new output from a
//            rewrite, so every change is treated as one. This is how a read
//            that landed between a program clearing its history and drawing
//            it again (a blank copy) puts itself right; and a copy with
//            no history has no place in it to lose.
//
// '' when none. No timing is involved: each is a fact about the pane now. The
// reader acts on one only once, while a read it was asked for settles
// (ReaderView, READER_SETTLE_MS); otherwise a stale copy stays, and its badge
// says so.
export function staleReason({ snapWidth, info, news, anchor = null, snapScreen = '' }) {
  if (info?.width && snapWidth && info.width !== snapWidth) return 'width';
  if (news && !news.found) return 'anchor';
  if (anchor === '' && news && ((Number(news.lines) || 0) > 0
    || (news.screen && news.screen !== snapScreen))) return 'unanchored';
  return '';
}


// Where a re-read should put the view to keep your place: the same distance
// from the end as before, plus the rows that arrived in between, then nudged to
// the nearest row whose text is the one that was at the top (a re-read can
// shift things by a few rows: the screen's contents, a line that wrapped).
// `rowText(i)` reads row i of the NEW buffer; returns the row to scroll to.
export function keepPlace({ oldLength, oldTop, topText, added, newLength, rowText, window = 300 }) {
  const guess = Math.max(0, newLength - (oldLength - oldTop) - (Number(added) || 0));
  if (!topText || !topText.trim()) return guess;
  for (let d = 0; d <= window; d++) {
    for (const i of d ? [guess - d, guess + d] : [guess]) {
      if (i >= 0 && i < newLength && rowText(i) === topText) return i;
    }
  }
  return guess;
}


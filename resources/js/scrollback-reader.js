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
export function newsLabel(news) {
  if (!news) return '';
  if (!news.found) return '↓ new output';
  const n = Number(news.lines) || 0;
  if (!n) return '';
  return `↓ ${n.toLocaleString()} new line${n === 1 ? '' : 's'}`;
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

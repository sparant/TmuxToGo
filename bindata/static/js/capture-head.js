// What a capture's own info strip says (reader-view.js, via SplitManager._paintHead):
// when the capture was taken, and which window it came from. The strip of a live view
// shows its window's work status; a capture is a frozen copy, so the status of the window
// it came from says nothing about it and the capture's date and time stand there instead.
//
// Pure — no DOM — so it is unit-tested under node (test/capture-head.test.mjs).

// "Captured 07:14" today; "Captured Nov 26, 07:14" on an earlier day. 0/unknown = ''
// (the copy has not been read yet).
export function captureStamp(at, now = Date.now(), locale) {
  if (!at) return '';
  const when = new Date(at);
  const time = when.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (when.toDateString() === new Date(now).toDateString()) return `Captured ${time}`;
  const day = when.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  return `Captured ${day}, ${time}`;
}

// The window name in the strip: a control that brings the window into view, or — when the
// window no longer exists — plain text with a "(closed)" hint. `name` is the window's own
// name (falls back to the title the capture was named with).
export function captureSource({ win, name, title }) {
  const shown = (win && win.name) || name || title || '';
  if (!win) return { text: title || shown, gone: true, hint: '(closed)', label: '' };
  return { text: title || shown, gone: false, hint: '', label: `Show window ${shown}` };
}

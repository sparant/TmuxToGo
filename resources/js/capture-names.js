// Captures live in tmux as NAMED paste buffers (pkg/tmux/capnames.go has the
// server's half; the two must agree). The name is
//
//   tmuxtogo-cap-w<window number>-<unix ms>-<window name, sanitized>
//
// e.g. tmuxtogo-cap-w12-1731942000123-build-logs. The page chooses it when it
// starts a capture, so marks can name their capture before tmux has made the
// buffer; the window number (the digits of @12) groups a window's captures, the
// milliseconds make it unique and order it, the slug is a label.

export const CAP_PREFIX = 'tmuxtogo-cap-';

const PATTERN = /^tmuxtogo-cap-w(\d{1,9})-(\d{10,16})-([A-Za-z0-9._-]{0,40})$/;

// Is `name` a capture buffer's (the copy-buffer panel hides these)?
export function isCaptureName(name) {
  return typeof name === 'string' && name.startsWith(CAP_PREFIX);
}

// A window's name as a name's label: letters, digits, . and _ kept, anything
// else a -, runs collapsed, trimmed, at most 40 characters.
export function captureSlug(title) {
  let s = '';
  let dash = false;
  for (const ch of String(title ?? '')) {
    if (/[A-Za-z0-9._]/.test(ch)) { s += ch; dash = false; }
    else if (!dash && s) { s += '-'; dash = true; }
  }
  s = s.replace(/-+$/, '');
  if (s.length > 40) s = s.slice(0, 40).replace(/-+$/, '');
  return s;
}

// The name for a capture of window `windowId` ("@12") taken at `now`, or '' when
// the id is not a window id.
export function captureName(windowId, title, now = Date.now()) {
  const m = /^@(\d{1,9})$/.exec(String(windowId ?? ''));
  if (!m) return '';
  return `${CAP_PREFIX}w${m[1]}-${Math.trunc(now)}-${captureSlug(title)}`;
}

// { windowId: '@12', at: ms, slug } for a capture name, or null for any other.
export function parseCaptureName(name) {
  const m = PATTERN.exec(String(name ?? ''));
  return m ? { windowId: `@${m[1]}`, at: Number(m[2]), slug: m[3] } : null;
}

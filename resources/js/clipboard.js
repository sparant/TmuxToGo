// Copy text to the system clipboard, from whichever browser context this page
// happens to be in.
//
// navigator.clipboard exists only in a SECURE context. tmuxtogo is normally
// reached through an ssh tunnel at http://localhost:8090 — which counts as
// secure — but the LAN fallback (TMUXTOGO_BIND=0.0.0.0, plain http to a host IP)
// does not, and there the API is simply missing. A copy button that silently
// does nothing on half the ways this app is reached isn't a button, so fall back
// to the old execCommand('copy') trick on a throwaway textarea.
//
// Returns a Promise<boolean> — copied or not — so the caller can say which.

export async function copyText(text, { nav = globalThis.navigator, doc = globalThis.document } = {}) {
  const s = String(text ?? '');
  if (!s) return false;
  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(s);
      return true;
    } catch (_) {
      // Denied permission or a non-secure context that still exposes the object;
      // fall through to the legacy path rather than reporting failure.
    }
  }
  if (!doc?.body || !doc.execCommand) return false;
  // Copying must never move focus: on the iPhone app, blurring xterm's textarea drops the
  // keyboard (user, 2026-11-19). First try a `copy` event handler that supplies the text,
  // with nothing selected or focused; only if the browser will not fire it without a
  // selection, use the throwaway textarea and give focus straight back, synchronously.
  const prior = doc.activeElement;
  try {
    let supplied = false;
    const onCopy = (e) => {
      if (!e.clipboardData) return;
      e.clipboardData.setData('text/plain', s);
      e.preventDefault();
      supplied = true;
    };
    doc.addEventListener('copy', onCopy, true);
    let ok = false;
    try { ok = doc.execCommand('copy'); } finally { doc.removeEventListener('copy', onCopy, true); }
    if (ok && supplied) return true;
  } catch (_) { /* fall through */ }
  try {
    const ta = doc.createElement('textarea');
    ta.value = s;
    // Off-screen but focusable: execCommand('copy') copies the SELECTION, so the
    // element has to be in the document and selected, and display:none can be
    // neither.
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    doc.body.appendChild(ta);
    ta.select();
    const ok = doc.execCommand('copy');
    doc.body.removeChild(ta);
    if (prior && prior !== doc.body && prior !== doc.activeElement && typeof prior.focus === 'function') {
      prior.focus({ preventScroll: true });
    }
    return !!ok;
  } catch (_) {
    return false;
  }
}

// Copy text that is NOT here yet — `textPromise` resolves to it (or rejects).
//
// Safari and Firefox let a page write the clipboard only during the user
// gesture that asked for it, so "await the text, then copyText()" is refused
// whenever the text needs a round trip (a whole tmux scrollback). The
// ClipboardItem API takes a PROMISE of the content: the write is begun inside
// the gesture and the browser waits for the data. Where that API is missing or
// refuses, fall back to copyText once the text arrives — which still works in
// Chrome and in any secure context with clipboard permission.
//
// Call it synchronously from the click handler. Returns Promise<boolean>.
export function copyTextLater(textPromise, {
  nav = globalThis.navigator,
  doc = globalThis.document,
  ClipboardItemCtor = globalThis.ClipboardItem,
} = {}) {
  const p = Promise.resolve(textPromise);
  const fallback = () => p.then((t) => copyText(t, { nav, doc }), () => false);
  if (!nav?.clipboard?.write || typeof ClipboardItemCtor !== 'function') return fallback();
  try {
    const blob = p.then((t) => {
      const s = String(t ?? '');
      if (!s) throw new Error('empty');
      return new Blob([s], { type: 'text/plain' });
    });
    blob.catch(() => {});  // its rejection is reported through write(), below
    const item = new ClipboardItemCtor({ 'text/plain': blob });
    return nav.clipboard.write([item]).then(() => true, fallback);
  } catch (_) {
    return fallback();
  }
}

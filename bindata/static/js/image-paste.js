// Pasting an IMAGE into a pane — the browser half (the server half and the reason
// it works this way are in webtty/pasteimage.go).
//
// A terminal paste is text, so an image cannot be pasted as itself. Claude Code,
// which is what people paste screenshots into, reads Ctrl+V's image from the OS
// clipboard of the machine IT runs on — through tmuxtogo that is the far end, which
// has no clipboard, so the image on this laptop never arrives. What it DOES take
// is a pasted absolute path to an image file. So: when the clipboard holds an image
// (and no text), upload it to the machine tmux runs on and paste the path the
// server answers with. In Claude Code that becomes [Image #N]; in a shell it is the
// path, as when a file is dropped on a Mac terminal.
//
// Import-free, and the clipboard/fetch are passed in, so node can test it.

// The image types Claude Code accepts by extension (png/jpg/jpeg/gif/webp) — the
// server sniffs the bytes and refuses anything else, so offering another type
// would only produce an error after the upload.
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

export function isPasteImageType(type) {
  return IMAGE_TYPES.includes(String(type || '').toLowerCase());
}

// What a clipboard read should paste: { text } or { image: Blob }.
//
// TEXT WINS when the clipboard has any: copying cells from a spreadsheet, or a
// file in Finder, puts text AND a picture (a rendering, the file's icon) on the
// clipboard, and the person meant the text. Only an image with no text — a
// screenshot, a browser's "Copy image" — is pasted as an image.
//
// navigator.clipboard.read() is used where it exists (it sees images; readText()
// does not); if it is missing or refuses, readText() as before.
export async function readClipboardForPaste(nav = globalThis.navigator) {
  const cb = nav?.clipboard;
  if (typeof cb?.read === 'function') {
    let items = null;
    try { items = await cb.read(); } catch { items = null; }
    if (items) {
      for (const it of items) {
        if ((it.types || []).includes('text/plain')) {
          const text = await (await it.getType('text/plain')).text();
          if (text) return { text };
        }
      }
      for (const it of items) {
        const type = (it.types || []).find(isPasteImageType);
        if (type) return { image: await it.getType(type) };
      }
      return { text: '' };
    }
  }
  if (typeof cb?.readText !== 'function') throw new Error('clipboard unavailable');
  return { text: await cb.readText() };
}

// The images a paste or drop event carries, when it carries no text (same rule as
// above). An empty list means "not an image paste — leave it to the terminal".
export function imagesFromDataTransfer(dt) {
  if (!dt) return [];
  const text = typeof dt.getData === 'function' ? dt.getData('text/plain') : '';
  if (text) return [];
  const out = [];
  for (const f of Array.from(dt.files || [])) if (isPasteImageType(f.type)) out.push(f);
  if (!out.length) {
    for (const it of Array.from(dt.items || [])) {
      if (it.kind === 'file' && isPasteImageType(it.type)) {
        const f = it.getAsFile?.();
        if (f) out.push(f);
      }
    }
  }
  return out;
}

// Does a drag carry files (so the terminal should accept the drop)?
export function dragHasFiles(dt) {
  return Array.from(dt?.types || []).includes('Files');
}

// The path as it is pasted: shell-safe (backslash before anything a shell would
// split or expand — Claude Code un-escapes backslashes in a pasted path, so the
// same text works in both) and followed by one space, as a dropped file is, so
// the next thing typed or pasted does not run into it.
export function pastedPathText(path) {
  return String(path).replace(/([^A-Za-z0-9_\-.,:/@%+=])/g, '\\$1') + ' ';
}

export function pasteImageUrl(base, win) {
  return `${base}paste/image${win ? `?win=${encodeURIComponent(win)}` : ''}`;
}

// An upload's error: `message` is the page's notice, `reason` the bare sentence a native
// host puts under its own words (host bridge `pasteImage`).
function failure(message, reason) {
  return Object.assign(new Error(message), { reason });
}

// Upload one image; resolves to the path to paste, rejects with the sentence to
// show. `fetchFn` is window.fetch (the route sits beside the page, so the page's
// Basic auth rides along).
//
// The URL is made absolute on location.origin: a page opened as
// http://user:pass@host/ has its credentials in the document's base URL, and
// fetch() refuses any relative URL resolved against it ("Request cannot be
// constructed from a URL that includes credentials"). The origin never carries
// them, and the browser still sends the Basic auth it has cached for it.
export async function uploadPastedImage(blob, { base, win, origin = globalThis.location?.origin, fetchFn = globalThis.fetch } = {}) {
  let res;
  const url = pasteImageUrl(base, win);
  try {
    res = await fetchFn(origin && origin !== 'null' && url.startsWith('/') ? origin + url : url, {
      method: 'POST',
      headers: { 'Content-Type': blob?.type || 'application/octet-stream' },
      body: blob,
      credentials: 'same-origin',
    });
  } catch (e) {
    throw failure(`Image paste failed: ${e?.message || e}`, 'the connection to the server failed');
  }
  let reply = null;
  try { reply = await res.json(); } catch { reply = null; }
  if (!reply) throw failure(`Image paste failed (HTTP ${res.status}).`, `the server answered with error ${res.status}`);
  if (!reply.ok || !reply.path) {
    const why = reply.error || 'no path came back';
    throw failure(`Image paste failed: ${why}`, why);
  }
  return reply.path;
}

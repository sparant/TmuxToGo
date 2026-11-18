// The small floating action bubble for touch screens — [Copy] [Paste] beside a
// selection made with a long-press, or a one-tap prompt such as "Tap to copy".
//
// Why a bubble at all: Safari only lets a page write to (or read from) the
// clipboard while handling a tap. A selection made by dragging cannot silently
// become a copy, so a tap has to commit it, and the cheapest tap is one right
// where the finger lifted. Plain DOM (no lit) so the terminal unit can use it.
//
// One bubble for the page. It goes away on any touch or click outside it, on
// Escape, or when show() replaces it.

const STYLE = `
  position: fixed; z-index: 30000; display: flex; gap: 2px; padding: 3px;
  background: var(--wt-c-0f3460, #0f3460); border: 1px solid var(--wt-c-4a9eff, #4a9eff); border-radius: 10px;
  box-shadow: 0 4px 16px rgba(0,0,0,0.5); font: 15px -apple-system, system-ui, sans-serif;
  -webkit-user-select: none; user-select: none; touch-action: manipulation;
`;
const BTN = `
  background: transparent; color: var(--wt-c-ffffff, #fff); border: 0; border-radius: 7px;
  padding: 9px 14px; font: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent;
`;

// Where to put a bubble of size (w, h) for a point (x, y): centred above it, or
// below when there is no room above, kept inside the viewport by `margin`.
// Exported for the unit tests.
export function placeBubble({ x, y, w, h, vw, vh, gap = 14, margin = 6 }) {
  let left = Math.round(x - w / 2);
  left = Math.max(margin, Math.min(vw - w - margin, left));
  let top = Math.round(y - h - gap);
  if (top < margin) top = Math.round(y + gap);
  top = Math.max(margin, Math.min(vh - h - margin, top));
  return { left, top };
}

class TouchBubble {
  constructor() {
    this.el = null;
    this._onOutside = (e) => {
      // A mouse event just after the bubble opened is the browser's emulation of
      // the touch that opened it (sent after a long press), not a click away.
      if (e.type === 'mousedown' && Date.now() - this._shownAt < 700) return;
      if (this.el && !this.el.contains(e.target)) this.hide();
    };
    this._shownAt = 0;
    this._onKey = (e) => { if (e.key === 'Escape') this.hide(); };
    this._timer = null;
  }

  get open() { return !!this.el; }

  // items: [{ label, onTap }] — onTap runs inside the tap, so it may use the
  // clipboard. Returning a string from onTap shows it in the bubble for a moment
  // ("Copied") before it closes. `ttl` closes the bubble by itself after ms.
  show({ x, y, items, ttl = 0, label = '', sticky = false }) {
    this.hide();
    const doc = globalThis.document;
    if (!doc?.body || !items?.length) return;
    const el = doc.createElement('div');
    el.className = 'wt-touch-bubble';
    el.setAttribute('role', 'menu');
    el.style.cssText = STYLE;
    if (label) el.setAttribute('aria-label', label);
    for (const it of items) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = it.label;
      b.dataset.action = it.action || it.label.toLowerCase();
      b.style.cssText = BTN;
      // A touch on the bubble must not reach the terminal under it, or the page's
      // own outside-dismiss, before the click that does the work.
      b.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        let said = '';
        try { said = it.onTap?.() || ''; } catch (err) { console.warn('bubble action failed', err); }
        if (typeof said === 'string' && said) this.flash(said);
        else this.hide();
      });
      el.appendChild(b);
    }
    doc.body.appendChild(el);
    this.el = el;
    this._shownAt = Date.now();
    const r = el.getBoundingClientRect();
    const { left, top } = placeBubble({ x, y, w: r.width, h: r.height,
      vw: globalThis.innerWidth, vh: globalThis.innerHeight });
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    // Armed on the next tick, so the touch that opened the bubble does not close it.
    if (sticky) el.dataset.sticky = '1';   // stays until hide(): a find's mark bubble
    else setTimeout(() => {
      if (this.el !== el) return;
      doc.addEventListener('touchstart', this._onOutside, true);
      doc.addEventListener('mousedown', this._onOutside, true);
      doc.addEventListener('keydown', this._onKey, true);
    }, 0);
    if (ttl) this._timer = setTimeout(() => { if (this.el === el) this.hide(); }, ttl);
  }

  // Replace the buttons with a short message, then close.
  flash(text, ms = 900) {
    if (!this.el) return;
    const el = this.el;
    el.textContent = '';
    const s = globalThis.document.createElement('span');
    s.textContent = text;
    s.style.cssText = 'padding: 9px 14px; color: var(--wt-c-8fd18f, #8fd18f);';
    el.appendChild(s);
    clearTimeout(this._timer);
    this._timer = setTimeout(() => { if (this.el === el) this.hide(); }, ms);
  }

  hide() {
    clearTimeout(this._timer);
    this._timer = null;
    const doc = globalThis.document;
    doc?.removeEventListener('touchstart', this._onOutside, true);
    doc?.removeEventListener('mousedown', this._onOutside, true);
    doc?.removeEventListener('keydown', this._onKey, true);
    if (this.el) this.el.remove();
    this.el = null;
  }
}

export const touchBubble = new TouchBubble();
// The bubble at a find's current match (a second one, so it never replaces — or is
// closed by — the selection's).
export const findBubble = new TouchBubble();

// Is this a touch-first device? Used to keep touch-only prompts off desktops.
export function isCoarsePointer() {
  try { return !!globalThis.matchMedia?.('(pointer: coarse)').matches; } catch (_) { return false; }
}

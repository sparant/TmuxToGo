// The hover hint — one tooltip, shared by every component that has one to show.
//
// Why not the browser's own `title`: it waits about a second before appearing,
// the delay isn't ours to tune, and it renders in the OS chrome style rather than
// the app's. That's fine for a rarely-needed label and wrong for anything you're
// meant to lean on — a hint you have to WAIT for is one you stop asking for.
//
// This lives in one place because the delay is the whole point. The toolbar had
// its own copy and the sidebar used native `title`, so the same stoplight dot
// answered after ~600ms in the strip and ~1s in the window list — the sort of
// difference that reads as "the sidebar is being slow" rather than as two
// mechanisms. One controller, one delay, one look.
import { css } from 'lit';
import { placePopup, placeOnSide, PLACE_MARGIN } from './popup-place.js';
import { pointerOrigin } from './pointer-origin.js';

// Every Tip with a hint pending or showing — so a finger landing anywhere can take
// them all down (see pointer-origin.js: a hint is a resting mouse's, never a tap's).
const live = new Set();
pointerOrigin.onTouch(() => { for (const t of [...live]) t.leave(); });

// How long the pointer has to rest before the hint appears. Long enough that
// crossing a strip of tabs doesn't strobe hints at you, short enough that
// deliberately pointing at something feels answered rather than endured.
export const TIP_DELAY = 600;

// Drop into a component's `static styles` alongside its own rules, and put a
// <div class="wt-tip"></div> in its render() — the controller finds it there.
export const TIP_CSS = css`
  .wt-tip {
    position: fixed;
    /* Above every piece of chrome in whatever shadow root this is dropped into —
       Exposé's backdrop alone sits at 200, and a hint that renders UNDER the thing
       it is describing is just an invisible hint. */
    z-index: 1000;
    /* Show the WHOLE hint — no ellipsis clipping. Wrap long single-line hints and
       honor \n in multi-line ones (pre-line), capping the width so it stays a
       readable column rather than one very long line. */
    max-width: min(440px, calc(100vw - 16px));
    padding: 6px 10px;
    border-radius: 5px;
    background: var(--wt-c-0b1020, #0b1020);
    border: 1px solid var(--wt-c-4a9eff, #4a9eff);
    color: var(--wt-c-e8eefc, #e8eefc);
    font-size: 12px;
    line-height: 1.45;
    font-family: Menlo, Monaco, "Courier New", monospace;
    white-space: pre-line;
    overflow-wrap: anywhere;
    pointer-events: none;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
    opacity: 0;
    visibility: hidden;
  }
  .wt-tip.show {
    opacity: 1;
    visibility: visible;
  }
`;

export class Tip {
  // `host` is the LitElement whose renderRoot holds the .wt-tip element.
  constructor(host) {
    this.host = host;
    this._timer = null;
  }

  _el() {
    return this.host?.renderRoot?.querySelector('.wt-tip');
  }

  // Schedule the hint to appear at `ev.currentTarget` after the delay — OR, if a
  // hint is already up (moving from a tab onto its child ×, or from one tab to the
  // next), swap its text and position INSTANTLY. Waiting again between neighbours
  // would make a row of hinted controls feel stuck; the delay is there to filter
  // out passing through, and you've already stopped passing through.
  //
  // `side` ('above' | 'below' | 'left' | 'right') is for an anchor that is a big box
  // docked against a screen edge — a preview tile — where the shared "below, else
  // above" rule lands the hint off screen or on top of the next tile (see
  // placeOnSide). Omit it for a control, which is every other caller.
  //
  // ONLY A REAL HOVER OPENS A HINT. A tap fires mouseenter too (the browser's compat
  // events), leaves `:hover` stuck on what it tapped, and a hint timed from that
  // opened after the tap had finished — so every call is checked against
  // pointer-origin.js, and checked again when the delay is up. `touch: true` is the
  // one way past it, for a deliberate finger gesture that IS the touch form of
  // hovering (the preview tiles' press-and-hold scrub, pip-overlay.js _scrubOver);
  // never pass it from a mouse/pointer event handler.
  enter(ev, text, side = null, { touch = false } = {}) {
    if (!text) return;
    const target = ev?.currentTarget;
    if (!target) return;
    if (this._timer) clearTimeout(this._timer);
    if (!touch && !pointerOrigin.hoverAllowed(ev)) { this.leave(); return; }
    live.add(this);
    const tip = this._el();
    if (tip && tip.classList.contains('show')) {
      this.show(target, text, side);
      return;
    }
    this._timer = setTimeout(() => {
      this._timer = null;
      if (!target.isConnected) return;   // re-rendered away while we waited
      // A finger that came down while we waited: that touch closed every hint, and
      // the hover it interrupted was not a resting mouse's after all.
      if (!touch && !pointerOrigin.hoverAllowed()) return;
      this.show(target, text, side);
    }, TIP_DELAY);
  }

  // Position + reveal the hint under `target` by the shared placement rule — see
  // popup-place.js, which the confirm popup follows too so the two can't end up
  // with different ideas of where "next to this control" is.
  show(target, text, side = null) {
    const tip = this._el();
    if (!tip || !target?.isConnected) return;
    live.add(this);
    tip.textContent = text;
    this._anchor = target;
    // Show first (still transparent) so it has real dimensions to measure against.
    tip.classList.add('show');
    const rect = target.getBoundingClientRect();
    const size = { width: tip.offsetWidth, height: tip.offsetHeight };
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const { left, top } = side
      ? placeOnSide(rect, size, side, { viewport, gap: PLACE_MARGIN })
      : placePopup(rect, size, { viewport });
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  // Take the hint down if what it points at is gone: removed, or inside something now
  // display:none. Such a control gets no mouseleave, so without this its hint would
  // stay up for good. Call after a render that may have hidden or removed controls.
  prune() {
    const a = this._anchor;
    const tip = this._el();
    if (!a || !tip?.classList.contains('show')) return;
    const gone = !a.isConnected
      || (typeof a.checkVisibility === 'function' ? !a.checkVisibility() : a.getClientRects().length === 0);
    if (gone) this.leave();
  }

  leave() {
    live.delete(this);
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    const tip = this._el();
    if (tip) tip.classList.remove('show');
  }

  // Call from the host's disconnectedCallback so a pending hint can't fire into a
  // detached tree.
  dispose() {
    live.delete(this);
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
  }
}

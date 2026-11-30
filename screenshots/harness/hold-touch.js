// A touch-and-hold for engines with no CDP touch input (Playwright's WebKit): the page's
// own press handlers (the tile grid's, tile-grid-view.js, which read Pointer Events with
// their position; toolbar.js's touch events) are driven with a synthetic pointerdown /
// touchstart, a still wait, then pointerup / touchend, dispatched on the element under
// (x, y), shadow roots pierced. `ms` below the hold time (HOLD_MS, 300) is a tap.
async function holdAt(page, x, y, ms = 650) {
  await page.evaluate(({ x, y }) => {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
    const t = { identifier: 77, clientX: x, clientY: y, pageX: x, pageY: y, target: el };
    // Plain Events carrying touches, as verify-grip-webkit.js builds them (the engine has
    // no Touch constructor and cannot inject a finger).
    window.__holdMk = (type, ended) => {
      const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
      Object.defineProperty(ev, 'touches', { value: ended ? [] : [t] });
      Object.defineProperty(ev, 'targetTouches', { value: ended ? [] : [t] });
      Object.defineProperty(ev, 'changedTouches', { value: [t] });
      return ev;
    };
    window.__holdEl = el;
    window.__holdPe = (type) => new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerType: 'touch', pointerId: 77, isPrimary: true, clientX: x, clientY: y });
    el.dispatchEvent(window.__holdPe('pointerdown'));
    el.dispatchEvent(window.__holdMk('touchstart', false));
  }, { x, y });
  await new Promise((r) => setTimeout(r, ms));
  await page.evaluate(() => {
    const el = window.__holdEl;
    el.dispatchEvent(window.__holdPe('pointerup'));
    el.dispatchEvent(window.__holdMk('touchend', true));
  });
}
module.exports = { holdAt };

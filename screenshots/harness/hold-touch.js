// A touch-and-hold for engines with no CDP touch input (Playwright's WebKit): the page's
// own touch handlers (tap-hover.js HOLD_MS, tap-arm.js, toolbar.js) are driven with
// synthetic pointerdown / touchstart, a still wait, then touchend, dispatched on the
// element under (x, y), shadow roots pierced. `ms` below HOLD_MS (450) is a tap.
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
    const pd = new Event('pointerdown', { bubbles: true, cancelable: true, composed: true });
    Object.defineProperties(pd, { pointerType: { value: 'touch' }, pointerId: { value: 77 }, isPrimary: { value: true } });
    el.dispatchEvent(pd);
    el.dispatchEvent(window.__holdMk('touchstart', false));
  }, { x, y });
  await new Promise((r) => setTimeout(r, ms));
  await page.evaluate(() => {
    const el = window.__holdEl;
    el.dispatchEvent(window.__holdMk('touchend', true));
    const pu = new Event('pointerup', { bubbles: true, cancelable: true, composed: true });
    Object.defineProperties(pu, { pointerType: { value: 'touch' }, pointerId: { value: 77 }, isPrimary: { value: true } });
    el.dispatchEvent(pu);
  });
}
module.exports = { holdAt };

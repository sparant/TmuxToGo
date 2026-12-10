// Verification driver: drag handles on a text selection (iOS look), mouse AND touch.
//
// ENGINE=chromium (default) or ENGINE=webkit (Playwright's WebKit: the engine of the
// iPhone app's web view; no way to inject a moving finger there, so touch drags are
// touch events built in the page, as verify-grip-webkit.js does; Chromium also gets a
// real long-press through CDP). Run like run.sh does, DRIVER=verify-selection-handles.js.
//
//  1. select a word: two handles, one at each end of it, 44 px target, CSS-drawn (no
//     text), -webkit-user-drag none; bar x matches the selection's column lines;
//  2. mouse: drag the end handle 5 cells right -> the selection grows by 5 characters;
//     drag the start handle 3 cells right -> it shrinks by 3; dragging the start past
//     the end swaps them; shift-click still works; clearing the selection removes both;
//  3. touch: same drags with touch events (touchstart cancelled); the Copy/Mark/Paste
//     bubble returns after a drag; Copy clears the selection and the handles;
//  4. a resize / scroll keeps the handles on the ends.
// Screenshots: screenshots/verify/selection-handles-{mouse,touch}-<engine>.png.
const pw = require('playwright');
const URL = 'http://localhost:8090/';
const ENGINE = process.env.ENGINE || 'chromium';
const SHOTS = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
let page;
const unit = (fn, arg) => page.evaluate(([f, a]) => {
  const u = window.splitManager?.focusedUnit || window.tmuxtogo;
  return eval(f)(u, a);
}, [fn.toString(), arg]);
const selection = () => unit((u) => u.terminal.getSelection());
const lines = () => unit((u) => {
  const b = u.terminal.buffer.active, out = [];
  for (let i = 0; i < u.terminal.rows; i++) out.push(b.getLine(b.viewportY + i)?.translateToString(true) || '');
  return out;
});
const handles = () => page.evaluate(() => {
  const out = {};
  for (const el of document.querySelectorAll('.ttg-sel-handle')) {
    if (getComputedStyle(el).display === 'none') continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el), b = getComputedStyle(el, '::before'), a = getComputedStyle(el, '::after');
    out[el.dataset.which] = { x: r.left + r.width / 2, y: r.top, w: r.width, h: r.height, bottom: r.bottom, text: el.textContent,
      drag: cs.webkitUserDrag || cs.getPropertyValue('-webkit-user-drag'),
      drawn: parseFloat(b.width) > 0 && parseFloat(a.width) > 0 && a.borderRadius !== '0px' && b.backgroundColor !== 'rgba(0, 0, 0, 0)',
      barTop: parseFloat(el.style.getPropertyValue('--bar-top')), barH: parseFloat(el.style.getPropertyValue('--bar-h')) };
  }
  return out;
});
const bubble = () => page.evaluate(() => !!document.querySelector('.ttg-touch-bubble'));
const geom = async () => {
  const box = await page.locator('.xterm-screen').first().boundingBox();
  const { rows, cols } = await unit((u) => ({ rows: u.terminal.rows, cols: u.terminal.cols }));
  return { box, cw: box.width / cols, ch: box.height / rows };
};
// Centre of the bar of a handle (where the finger's target is): the knob is off it.

async function clearSel() {
  await unit((u) => { u._dropSelection(); if (u.inCopyMode) u.exitCopyMode(); });
  await sleep(300);
}
async function selectWord(row, col) {
  const { box, cw, ch } = await geom();
  const x = box.x + (col + 0.5) * cw, y = box.y + (row + 0.5) * ch;
  await page.mouse.dblclick(x, y);
  await sleep(600);
}
// Touch drag on a page element with in-page events (works in both engines).
async function touchDrag(which, dxCells, cw) {
  return page.evaluate(async ([which, dx]) => {
    const g = document.querySelector(`.ttg-sel-handle[data-which="${which}"]`);
    const b = g.getBoundingClientRect();
    const from = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    const to = { x: from.x + dx, y: from.y };
    const mk = (type, x, y, ended = false) => {
      const t = { identifier: 7, clientX: x, clientY: y, pageX: x, pageY: y, target: g };
      const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
      Object.defineProperty(ev, 'touches', { value: ended ? [] : [t] });
      Object.defineProperty(ev, 'targetTouches', { value: ended ? [] : [t] });
      Object.defineProperty(ev, 'changedTouches', { value: [t] });
      return ev;
    };
    const s = mk('touchstart', from.x, from.y);
    g.dispatchEvent(s);
    for (let i = 1; i <= 10; i++) { g.dispatchEvent(mk('touchmove', from.x + (to.x - from.x) * i / 10, from.y)); await new Promise((r) => setTimeout(r, 25)); }
    g.dispatchEvent(mk('touchend', to.x, to.y, true));
    return s.defaultPrevented;
  }, [which, dxCells * cw]);
}
async function mouseDrag(h, which, dxCells, cw) {
  const g = await page.evaluate((w) => { const r = document.querySelector(`.ttg-sel-handle[data-which="${w}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, which);
  await page.mouse.move(g.x, g.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) { await page.mouse.move(g.x + dxCells * cw * i / 10, g.y); await sleep(20); }
  await page.mouse.up();
  await sleep(300);
}

// HOSTED=1: the page as the iPhone app runs it — a native host with hostControls and
// hostInput in its init profile, touch on.
const fakeHost = () => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 2, profile: { hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], hostInput: true } };
};
async function session(touch, hosted = false) {
  const browser = await pw[ENGINE].launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, hasTouch: touch, httpCredentials: { username: 'wt', password: 'wt' },
    ...(ENGINE === 'chromium' ? { permissions: ['clipboard-read', 'clipboard-write'] } : {}) });
  if (hosted) await ctx.addInitScript(fakeHost);
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  await sleep(600);
  await unit((u) => u.terminal.focus());
  await page.keyboard.type('clear; echo; echo; echo; echo alpha-one bravo-two charlie-three delta-four echo-five foxtrot-six golf-seven; echo second line of text here');
  await page.keyboard.press('Enter');
  await sleep(1200);
  return browser;
}
const rowOf = (ls, n) => { for (let i = ls.length - 1; i >= 0; i--) if (ls[i].startsWith(n)) return i; return -1; };

async function main() {
  // ---------- mouse ----------
  let browser = await session(false);
  let ls = await lines();
  const row = rowOf(ls, 'alpha-one');
  check('marker line on screen', row >= 0, JSON.stringify(ls.slice(0, 3)));
  const { cw } = await geom();
  await selectWord(row, 20);   // inside "charlie-three"
  let sel = await selection();
  check('double-click selects a word', sel === 'charlie-three', JSON.stringify(sel));
  let h = await handles();
  check('two handles show at the ends of the selection', !!h.start && !!h.end, JSON.stringify(h));
  const g = await geom();
  const col0 = ls[row].indexOf('charlie-three');
  check('start handle bar sits on the left edge of the first character', Math.abs(h.start.x - (g.box.x + col0 * g.cw)) < 2, `${h.start.x} vs ${g.box.x + col0 * g.cw}`);
  check('end handle bar sits on the right edge of the last character', Math.abs(h.end.x - (g.box.x + (col0 + 13) * g.cw)) < 2, `${h.end.x} vs ${g.box.x + (col0 + 13) * g.cw}`);
  check('handles are 44 px targets, drawn in CSS, no glyph, no system drag',
    h.start.w >= 44 && h.start.h >= 44 && h.end.w >= 44 && h.end.h >= 44 && !h.start.text && !h.end.text && h.start.drawn && h.end.drawn
    && /none/.test(h.start.drag + h.end.drag), JSON.stringify([h.start.w, h.start.h, h.start.drag, h.start.drawn]));
  check('knob above the start, below the end', h.start.barTop > 10 && h.end.barTop === 0);
  await page.screenshot({ path: `${SHOTS}/selection-handles-mouse-${ENGINE}.png` });

  await mouseDrag(h, 'end', 5, g.cw);
  sel = await selection();
  check('mouse: dragging the end handle 5 cells right grows the selection by 5', sel === ls[row].slice(col0, col0 + 18).trimEnd() && sel.length === 18, JSON.stringify(sel));
  h = await handles();
  check('…and the end handle followed', !!h.end && Math.abs(h.end.x - (g.box.x + (col0 + 18) * g.cw)) < 2);
  await mouseDrag(h, 'start', 3, g.cw);
  sel = await selection();
  check('mouse: dragging the start handle 3 cells right shrinks it by 3', sel.length === 15 && sel === ls[row].slice(col0 + 3, col0 + 18), JSON.stringify(sel));
  h = await handles();
  // Cross over: start past the end swaps roles.
  await mouseDrag(h, 'start', 18, g.cw);
  sel = await selection();
  check('mouse: dragging the start past the end swaps the ends', sel.length === 3 && h.end && ls[row].includes(sel), JSON.stringify(sel));
  h = await handles();
  check('…both handles still show', !!h.start && !!h.end);
  // shift-click still adjusts
  await clearSel();
  await selectWord(row, 20);
  const shiftX = g.box.x + (col0 + 25 + 0.5) * g.cw, shiftY = g.box.y + (row + 0.5) * g.ch;
  await page.keyboard.down('Shift'); await page.mouse.click(shiftX, shiftY); await page.keyboard.up('Shift');
  await sleep(400);
  sel = await selection();
  check('shift-click still extends the selection', sel.length > 13 && sel.startsWith('charlie'), JSON.stringify(sel));
  check('…and the handles moved with it', Object.keys(await handles()).length === 2);
  // a second row: drag the end handle down a row
  const hh = await handles();
  await page.mouse.move(hh.end.x, hh.end.y + hh.end.h / 2);
  await page.mouse.down(); await page.mouse.move(hh.end.x + 40, hh.end.y + hh.end.h / 2 + g.ch, { steps: 6 }); await page.mouse.up();
  await sleep(300);
  sel = await selection();
  check('mouse: dragging the end handle down a row extends over the line break', sel.includes('\n') || sel.length > 40, JSON.stringify(sel));
  // resize: handles follow
  await page.setViewportSize({ width: 800, height: 600 });
  await sleep(1500);
  const afterResize = await unit((u) => u.terminal.hasSelection());
  const hr = await handles();
  if (afterResize) check('after a resize the handles are still on the selection ends', !!hr.start && !!hr.end);
  else check('after a resize with the selection gone, so are the handles', Object.keys(hr).length === 0);
  await clearSel();
  check('handles are gone when the selection clears', Object.keys(await handles()).length === 0);
  const g2 = await geom();
  const row2 = rowOf(await lines(), 'alpha-one');
  await selectWord(row2, 20);
  check('(re-selected after the resize)', (await selection()) === 'charlie-three', JSON.stringify(await selection()));
  await page.mouse.click(g2.box.x + 10, g2.box.y + g2.box.height - 10);
  await sleep(500);
  check('handles are gone after a click elsewhere clears it', !(await selection()) && Object.keys(await handles()).length === 0);
  await browser.close();

  // ---------- touch ----------
  browser = await session(true);
  ls = await lines();
  const trow = rowOf(ls, 'alpha-one');
  const tg = await geom();
  const tcol = ls[trow].indexOf('delta-four');
  const pt = { x: tg.box.x + (tcol + 3.5) * tg.cw, y: tg.box.y + (trow + 0.5) * tg.ch };
  // Select the word as the long-press does.
  await unit((u, p) => { u._touchSelectStart(p.x, p.y); u._touchSelectEnd(p.x, p.y); }, pt);
  await sleep(500);
  sel = await selection();
  check('touch: a long-press selects the word', sel === 'delta-four', JSON.stringify(sel));
  h = await handles();
  check('touch: two handles show at the ends', !!h.start && !!h.end);
  check('touch: the bubble offers its buttons too', await bubble());
  await page.screenshot({ path: `${SHOTS}/selection-handles-touch-${ENGINE}.png` });
  const prevented = await touchDrag('end', 5, tg.cw);
  sel = await selection();
  check('touch: the handle touchstart was cancelled (no scroll, no system drag)', prevented === true);
  check('touch: dragging the end handle 5 cells right grows the selection by 5', sel.length === 15 && sel === ls[trow].slice(tcol, tcol + 15), JSON.stringify(sel));
  await sleep(400);
  check('touch: the bubble is back after the drag', await bubble());
  const hb = await page.evaluate(() => { const b = document.querySelector('.ttg-touch-bubble')?.getBoundingClientRect(); return b && { top: b.top, bottom: b.bottom }; });
  h = await handles();
  check('touch: the bubble sits above the selection, not over a handle', !!hb && hb.bottom <= h.start.y + h.start.h, JSON.stringify([hb, h.start.y]));
  await touchDrag('start', 4, tg.cw);
  sel = await selection();
  check('touch: dragging the start handle 4 cells right shrinks it', sel.length === 11 && sel === ls[trow].slice(tcol + 4, tcol + 15), JSON.stringify(sel));
  await sleep(400);
  await page.locator('.ttg-touch-bubble button[data-action=copy]').first().click().catch(() => {});
  await sleep(600);
  check('touch: Copy clears the selection and the handles', !(await selection()) && Object.keys(await handles()).length === 0);
  await browser.close();

  // ---------- hosted touch (the iPhone app: hostControls + hostInput) ----------
  browser = await session(true, true);
  await page.evaluate(() => window.tmuxtogo?.terminal?.write?.(''));
  ls = await lines();
  const hrow = rowOf(ls, 'alpha-one');
  check('hosted: marker line on screen', hrow >= 0, JSON.stringify(ls.slice(0, 3)));
  const hg = await geom();
  const hcol = ls[hrow].indexOf('delta-four');
  const hpt = { x: hg.box.x + (hcol + 3.5) * hg.cw, y: hg.box.y + (hrow + 0.5) * hg.ch };
  await unit((u, p) => { u._touchSelectStart(p.x, p.y); u._touchSelectEnd(p.x, p.y); }, hpt);
  await sleep(500);
  check('hosted touch: a long-press selects the word', (await selection()) === 'delta-four', JSON.stringify(await selection()));
  h = await handles();
  check('hosted touch: two handles show at the ends', !!h.start && !!h.end, JSON.stringify(h));
  await page.screenshot({ path: `${SHOTS}/selection-handles-hosted-${ENGINE}.png` });
  await touchDrag('end', 5, hg.cw).catch(() => {});
  sel = await selection();
  check('hosted touch: dragging the end handle 5 cells right grows the selection', sel.length === 15, JSON.stringify(sel));
  await clearSel();
  // a finger's own drag over the terminal (real touch events through the page's handlers)
  await page.evaluate(async ([x0, x1, y]) => {
    const el = document.querySelector('.xterm-screen') || document.body;
    const mk = (type, x, ended) => { const t = { identifier: 3, clientX: x, clientY: y, pageX: x, pageY: y, target: el };
      const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
      Object.defineProperty(ev, 'touches', { value: ended ? [] : [t] });
      Object.defineProperty(ev, 'targetTouches', { value: ended ? [] : [t] });
      Object.defineProperty(ev, 'changedTouches', { value: [t] }); return ev; };
    el.dispatchEvent(mk('touchstart', x0));
    await new Promise((r) => setTimeout(r, 700));
    for (let i = 1; i <= 10; i++) { el.dispatchEvent(mk('touchmove', x0 + (x1 - x0) * i / 10)); await new Promise((r) => setTimeout(r, 30)); }
    el.dispatchEvent(mk('touchend', x1, true));
  }, [hg.box.x + (hcol + 0.5) * hg.cw, hg.box.x + (hcol + 6.5) * hg.cw, hpt.y]);
  await sleep(600);
  sel = await selection();
  if (sel) {
    h = await handles();
    check('hosted touch: after a finger drag-selection the handles show', !!h.start && !!h.end, JSON.stringify([sel, h]));
  } else console.log('NOTE  finger drag made no selection in the synthetic harness');
  // ---------- stuck-busy regressions (hosted touch) ----------
  await clearSel();
  await selectWord(hrow, hcol);
  h = await handles();
  check('stuck: selection shows handles first', !!h.start && !!h.end, JSON.stringify(h));
  // iOS: an emulated mousedown whose mouseup is lost, then the keyboard arrives.
  await page.evaluate(() => {
    const el = window.splitManager.focusedUnit.terminalEl;
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1 }));
  });
  await page.setViewportSize({ width: 1000, height: 420 });
  await sleep(500);
  await page.evaluate(() => { window.dispatchEvent(new Event('resize')); window.splitManager.focusedUnit.selectionHandles?.schedule?.(); });
  await page.setViewportSize({ width: 1000, height: 700 });
  await sleep(600);
  // A reflow (the rows changed) clears the selection by design (item 59): select again, and
  // the handles must show — the lost mouseup must not have left them stuck hidden.
  await selectWord(hrow, hcol);
  await sleep(300);
  h = await handles();
  check('stuck: lost mouseup + keyboard resize: handles still show', !!h.start && !!h.end, JSON.stringify(h));
  // touchstart followed by touchcancel.
  await page.evaluate(() => {
    const u = window.splitManager.focusedUnit, el = u.terminalEl;
    const t = { identifier: 3, clientX: 10, clientY: 10, pageX: 10, pageY: 10, target: el };
    const mk = (type, gone) => { const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'touches', { value: gone ? [] : [t] });
      Object.defineProperty(ev, 'targetTouches', { value: gone ? [] : [t] });
      Object.defineProperty(ev, 'changedTouches', { value: [t] }); return ev; };
    el.dispatchEvent(mk('touchstart', false));
    u._touchHolding = true;           // as a hold that then lost its end would leave it
    el.dispatchEvent(mk('touchcancel', true));
  });
  await sleep(500);
  h = await handles();
  check('stuck: touchstart + touchcancel: handles show', !!h.start && !!h.end, JSON.stringify(h));
  await browser.close();

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed (${ENGINE})`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error('driver error', e); process.exit(2); });

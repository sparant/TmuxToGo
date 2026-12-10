// Verification driver for item 204: selecting text inside a capture view, as in a live
// terminal. Real touch input via CDP in a phone-sized touch context:
//
//  1. hold on a word in the capture: it is selected while the finger is still down; the
//     drag that follows extends the selection; the lift shows the bubble [Copy] [Copy and
//     Paste] [Mark] (Copy and Paste: the capture is over its own window) and two handles;
//  2. dragging the end handle shrinks the selection; the bubble comes back;
//  3. a one-finger scroll of the copy keeps the selection on its text, the handles follow
//     it, and the bubble comes back after the scroll;
//  4. Copy puts the selection on the clipboard, clears it and its handles;
//  5. Mark marks the selected line in this capture;
//  6. a tap with a selection up drops it;
//  7. Copy and Paste types the selection into the window the capture came from;
//  8. desktop: a mouse drag selects in the capture (no bubble), ⌘/Ctrl-C copies it.
//
// BREAK=1 serves reader-view.js without the capture's touch selection: the driver must fail.
// Run like run.sh does, DRIVER=verify-capture-selection.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 480000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
let page, cdp;

// Poll `fn` (in node) until it returns truthy or `ms` passes; the last value either way.
async function waitFor(fn, ms = 4000, every = 80) {
  const t0 = Date.now();
  let v;
  for (;;) {
    v = await fn();
    if (v || Date.now() - t0 > ms) return v;
    await sleep(every);
  }
}
const rd = (fn, arg) => page.evaluate(([f, a]) => {
  const sm = window.splitManager;
  const r = sm.findReader || sm.readers[sm.readers.length - 1];
  return eval(f)(r, a, sm);
}, [fn.toString(), arg]);
const selection = () => rd((r) => r.terminal.getSelection());
const rlines = () => rd((r) => {
  const b = r.terminal.buffer.active, out = [];
  for (let i = 0; i < r.terminal.rows; i++) out.push(b.getLine(b.viewportY + i)?.translateToString(true) || '');
  return out;
});
const viewportY = () => rd((r) => r.terminal.buffer.active.viewportY);
const bubble = () => page.evaluate(() => {
  const el = document.querySelector('.ttg-touch-bubble');
  if (!el) return null;
  return { actions: Array.from(el.querySelectorAll('button')).map((b) => b.dataset.action), text: el.textContent };
});
const handles = () => page.evaluate(() => {
  const out = {};
  for (const el of document.querySelectorAll('.ttg-sel-handle')) {
    if (getComputedStyle(el).display === 'none') continue;
    const r = el.getBoundingClientRect();
    out[el.dataset.which] = { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top };
  }
  return out;
});
const clip = () => page.evaluate(() => navigator.clipboard.readText());
const marks = () => page.evaluate(() => (window.splitManager.marks?.marks || []).map((m) => ({ text: m.text, cap: m.cap })));
async function geom() {
  return rd((r) => {
    const b = r._termEl.querySelector('.xterm-screen').getBoundingClientRect();
    return { x: b.left, y: b.top, cw: b.width / r.terminal.cols, ch: b.height / r.terminal.rows, rows: r.terminal.rows };
  });
}
// The drawn box of the character in column `col` of screen row `row`, in page x: where Smart
// text draws it on a prose row (item 306), else its cell.
async function drawnBox(row, col) {
  const g = await geom();
  const d = await rd((r, [row, col]) => { const b = r.prose?.cellBox(row, col); return b ? { left: b.left, width: b.width } : null; }, [row, col]);
  return d ? { l: g.x + d.left, r: g.x + d.left + d.width } : { l: g.x + col * g.cw, r: g.x + (col + 1) * g.cw };
}
// The middle of that character.
async function cellPoint(row, col) {
  const g = await geom();
  const b = await drawnBox(row, col);
  return { x: (b.l + b.r) / 2, y: g.y + (row + 0.5) * g.ch };
}
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
async function tapAt(x, y) { await touch('touchStart', [{ x, y }]); await sleep(40); await touch('touchEnd', []); }
async function tapAction(action) {
  const b = await page.evaluate((a) => {
    const el = document.querySelector(`.ttg-touch-bubble button[data-action=${a}]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, action);
  if (!b) return false;
  await tapAt(b.x, b.y);
  return true;
}
// Hold at p until the hold has selected something (finger still down), then return.
async function holdDown(p) {
  await touch('touchStart', [{ x: p.x, y: p.y }]);
  return waitFor(selection, 2000, 50);
}
async function moveFinger(from, to, steps = 8) {
  for (let i = 1; i <= steps; i++) {
    await touch('touchMove', [{ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps }]);
    await sleep(30);
  }
}
async function longPress(p) {
  const s = await holdDown(p);
  await touch('touchEnd', []);
  await waitFor(bubble, 1500);
  return s;
}
function rowOf(ls, needle) { for (let i = ls.length - 1; i >= 0; i--) if (ls[i].includes(needle) && !ls[i].includes('echo')) return i; return -1; }

async function newContext(browser, opts) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' },
    permissions: ['clipboard-read', 'clipboard-write'], ...opts });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/reader-view.js', async (route) => {
      const res = await route.fetch();
      const want = 'new CaptureSelect(this, { onHold: () => this._swipe?.end() })';
      let body = await res.text();
      if (!body.includes(want)) console.log('BREAK: replacement did not apply');
      body = body.split(want).join('null');
      await route.fulfill({ response: res, body });
    });
  }
  return ctx;
}

// Fill the window with history and the marker lines (mid-screen: a scroll keeps them in view), then open a capture of it over its pane.
async function prepare() {
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await waitFor(() => page.evaluate(() => !!window.splitManager?.focusedUnit?.terminal), 15000);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  await page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());
  await page.keyboard.type('clear; for i in $(seq 1 80); do echo "history-row-$i"; done; echo "CAPSEL-ALPHA bravo-word charlie"; echo "CAPSEL-OMEGA zulu"; for i in $(seq 1 14); do echo "after-row-$i"; done');
  await page.keyboard.press('Enter');
  await waitFor(() => page.evaluate(() => {
    const t = window.splitManager.focusedUnit.terminal, b = t.buffer.active;
    for (let i = 0; i < t.rows; i++) if ((b.getLine(b.viewportY + i)?.translateToString(true) || '').startsWith('after-row-14')) return true;
    return false;
  }), 8000);
  await page.evaluate(() => window.splitManager.openReader());
  const ok = await waitFor(() => rd((r) => !!r && r._loaded && !r._writing && r.bufferText().includes('after-row-14')), 10000);
  check('a capture of the window is open and focused', !!ok && await page.evaluate(() => !!window.splitManager.findReader));
}

async function phone(browser) {
  const ctx = await newContext(browser, { viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  await prepare();
  let ls = await rlines();
  let row = rowOf(ls, 'CAPSEL-ALPHA');
  check('the marker line is in view in the capture', row >= 0, JSON.stringify(ls.slice(-4)));

  // 1. Hold, drag, lift.
  const p0 = await cellPoint(row, 3);
  const held = await holdDown(p0);
  check('holding on a word selects it while the finger is down', held === 'CAPSEL-ALPHA', JSON.stringify(held));
  const col = ls[row].indexOf('charlie') + 6;
  await moveFinger(p0, await cellPoint(row, col));
  check('the drag extends the selection', (await waitFor(async () => (await selection()) === 'CAPSEL-ALPHA bravo-word charlie' && 1, 1500)) === 1,
    JSON.stringify(await selection()));
  await touch('touchEnd', []);
  let b = await waitFor(bubble, 1500);
  check('the lift shows the bubble: Copy, Copy and Paste, Mark', !!b && b.actions.join() === 'copy,copypaste,mark', JSON.stringify(b));
  check('…the selection stays after the lift', (await selection()) === 'CAPSEL-ALPHA bravo-word charlie', JSON.stringify(await selection()));
  let h = await waitFor(async () => { const x = await handles(); return x.start && x.end ? x : null; }, 1500);
  const g = await geom();
  const startBox = await drawnBox(row, ls[row].indexOf('CAPSEL'));
  const endBox = await drawnBox(row, ls[row].indexOf('charlie') + 6);
  const wordBox = await drawnBox(row, ls[row].indexOf('bravo-word') + 'bravo-word'.length - 1);
  check('two handles show at the ends of the selection', !!h && Math.abs(h.start.x - startBox.l) < 3
    && Math.abs(h.end.x - endBox.r) < 3, JSON.stringify({ h, g, startBox, endBox }));
  await page.screenshot({ path: '/src/screenshots/verify/capture-selection-phone.png' });

  // 2. Drag the end handle left over "charlie" and its space, to the end of "bravo-word".
  if (h?.end) {
    const from = { x: h.end.x, y: h.end.y };
    await touch('touchStart', [from]);
    await moveFinger(from, { x: from.x - (endBox.r - wordBox.r), y: from.y });
    await touch('touchEnd', []);
  }
  check('dragging the end handle shrinks the selection', (await waitFor(async () => (await selection()) === 'CAPSEL-ALPHA bravo-word' && 1, 1500)) === 1,
    JSON.stringify(await selection()));
  b = await waitFor(bubble, 1500);
  check('…and the bubble comes back', !!b && b.actions.includes('copy'), JSON.stringify(b));

  // 3. Scroll the copy with the selection up: a one-finger drag down shows older rows.
  const vy0 = await viewportY();
  const hb = await handles();
  const s0 = { x: g.x + 20 * g.cw, y: g.y + 4 * g.ch };
  await touch('touchStart', [s0]);
  await moveFinger(s0, { x: s0.x, y: s0.y + 6 * g.ch }, 12);
  await touch('touchEnd', []);
  const vy1 = await waitFor(async () => { const v = await viewportY(); return v < vy0 ? v : 0; }, 1500);
  check('a one-finger drag scrolls the capture with a selection up', vy1 > 0 && vy1 < vy0, JSON.stringify({ vy0, vy1 }));
  check('…the selection stays on its text', (await selection()) === 'CAPSEL-ALPHA bravo-word', JSON.stringify(await selection()));
  const ha = await waitFor(async () => { const x = await handles(); return x.start && hb.start && Math.abs((x.start.top - hb.start.top) - (vy0 - vy1) * g.ch) < 3 ? x : null; }, 1500);
  check('…the handles moved with it', !!ha, JSON.stringify({ hb, after: await handles(), rows: vy0 - vy1 }));
  b = await waitFor(bubble, 1500);
  check('…and the bubble is offered again after the scroll', !!b && b.actions.includes('copy'), JSON.stringify(b));

  // 4. Copy.
  await page.evaluate(() => navigator.clipboard.writeText('before'));
  await tapAction('copy');
  const c = await waitFor(async () => { const v = await clip(); return v !== 'before' ? v : ''; }, 2000);
  check('Copy puts the selection on the clipboard', c === 'CAPSEL-ALPHA bravo-word', JSON.stringify(c));
  check('…and clears the selection and its handles', !(await selection()) && Object.keys(await handles()).length === 0);

  // 5. Mark the OMEGA line (once the "Copied" flash has gone: it may sit over the line).
  await waitFor(async () => !(await bubble()), 2500);
  await rd((r) => r.terminal.scrollToBottom());
  ls = await rlines();
  row = rowOf(ls, 'CAPSEL-OMEGA');
  const before = (await marks()).length;
  const s = await longPress(await cellPoint(row, 2));
  check('a long-press selects a word', s === 'CAPSEL-OMEGA', JSON.stringify(s));
  await tapAction('mark');
  const capKey = await rd((r) => r.capKey);
  const mk = await waitFor(async () => { const m = await marks(); return m.length > before ? m : null; }, 2000);
  check('Mark marks the selected line, in this capture', !!mk && mk.some((m) => m.text.includes('CAPSEL-OMEGA') && m.cap === capKey), JSON.stringify({ mk, capKey }));
  check('…and the selection is cleared', !(await selection()));
  // A mark peeks the Windows list over the terminal (a plain browser's notice): put it away.
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (sb._peeking) sb._endPeek(); });
  await waitFor(() => page.evaluate(() => !window.splitManager.sidebar._peeking), 2000);

  // 6. A tap with a selection up drops it.
  await waitFor(async () => !(await bubble()), 2500);
  await longPress(await cellPoint(row, 15));
  check('(selected again)', !!(await selection()));
  await tapAt(g.x + 10 * g.cw, g.y + 2 * g.ch);
  check('a tap with a selection up drops it', !!(await waitFor(async () => !(await selection()), 1500)));

  // 7. Copy and Paste: into the window the capture came from (the live pane under it).
  await waitFor(async () => !(await bubble()), 2500);
  const word = await longPress(await cellPoint(row, 15));
  check('(zulu selected)', word === 'zulu', JSON.stringify(word));
  await tapAction('copypaste');
  const typed = await waitFor(() => page.evaluate(() => {
    const t = window.splitManager.focusedUnit.terminal, bb = t.buffer.active;
    return (bb.getLine(bb.baseY + bb.cursorY)?.translateToString(true) || '').trimEnd().endsWith('zulu');
  }), 3000);
  check('Copy and Paste types the selection into the window the capture came from', !!typed);
  check('…and puts it on the clipboard', (await clip()) === 'zulu', JSON.stringify(await clip()));
  await page.evaluate(() => window.splitManager.focusedUnit.sendInput('\x15'));   // ^U: clear the prompt again
  await ctx.close();
}

async function desktop(browser) {
  const ctx = await newContext(browser, { viewport: { width: 1000, height: 700 } });
  page = await ctx.newPage();
  await prepare();
  const ls = await rlines();
  const row = rowOf(ls, 'CAPSEL-ALPHA');
  const a = await cellPoint(row, 0), z = await cellPoint(row, 'CAPSEL-ALPHA bravo-word'.length - 1);
  const first = await drawnBox(row, 0), last = await drawnBox(row, 'CAPSEL-ALPHA bravo-word'.length - 1);
  await page.mouse.move(first.l + 1, a.y);
  await page.mouse.down();
  await page.mouse.move(last.r - 1, z.y, { steps: 8 });
  await page.mouse.up();
  const sel = await waitFor(selection, 1500);
  check('desktop: a mouse drag selects in the capture', sel === 'CAPSEL-ALPHA bravo-word', JSON.stringify(sel));
  check('desktop: no touch bubble for a mouse selection', !(await bubble()));
  await page.evaluate(() => navigator.clipboard.writeText('before'));
  await page.keyboard.press('Control+c');
  const c = await waitFor(async () => { const v = await clip(); return v !== 'before' ? v : ''; }, 2000);
  check('desktop: Ctrl-C copies the capture\'s selection', c === 'CAPSEL-ALPHA bravo-word', JSON.stringify(c));
  await ctx.close();
}

async function main() {
  const browser = await chromium.launch();
  await phone(browser);
  await desktop(browser);
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

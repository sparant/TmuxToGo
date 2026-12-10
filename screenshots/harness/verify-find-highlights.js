// Verification driver for pinned find highlights (find-highlights.js,
// highlight-layer.js) — several finds marked at once, each in its own colour.
//
// The node tests prove the span arithmetic on fake cells. What only a browser
// shows is that the boxes land on the right text of a real xterm, and follow
// it: through a copy-mode scroll, back in normal mode, and as new output
// arrives. So every count here is checked against the terminal's OWN visible
// text (xterm's buffer, read independently of the layer), and one box per
// colour is checked for position against the column its text sits in.
//
// Claims:
//   1. ✎ pins the find in the field; its matches on screen get boxes, one per
//      visible occurrence, at the right column.
//   2. A second pin gets a second colour; both are drawn at once.
//   3. Scrolling copy mode re-draws them over what is now on screen.
//   4. They stay in normal mode (no tmux highlight there), and follow new output.
//   5. With the field hidden, a chip shows the pins; ▾ lists them with counts.
//   6. Hiding a pin removes its boxes and keeps the pin; × removes it.
//   7. Pins survive a reload of the tab.
//
// Run exactly like run.sh does, with DRIVER=verify-find-highlights.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const toolbar = (fn, arg) => page.evaluate(([f, a]) => {
  const node = document.querySelector('tmuxtogo-toolbar');
  return eval(f)(node, node.shadowRoot, a);
}, [fn.toString(), arg]);
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });

// What the layer drew vs what the screen says, for one regex source + colour.
// Boxes are grouped by their underline colour (one per pin).
async function drawnVsScreen(src, flags, edge) {
  return mgr((m, [src, flags, edge]) => {
    const u = m.focusedUnit;
    const term = u.terminal;
    const screen = term.element.querySelector('.xterm-screen');
    const cw = screen.offsetWidth / term.cols;
    const root = screen.querySelector('.ttg-find-hl');
    const boxes = root ? [...root.querySelectorAll(':scope > div > div')]
      .filter((b) => b.style.boxShadow.includes(edge)) : [];
    const re = new RegExp(src, flags);
    const want = [];
    const buf = term.buffer.active;
    for (let y = 0; y < term.rows; y++) {
      const t = buf.getLine(buf.viewportY + y)?.translateToString(true) || '';
      for (const mm of t.matchAll(re)) want.push({ y, x: mm.index });
    }
    const first = boxes[0];
    let firstCol = first ? Math.round(parseFloat(first.style.left) / cw) : -1;
    const firstRow = first ? Math.round(parseFloat(first.parentElement.style.top)
      / (screen.offsetHeight / term.rows)) : -1;
    const firstWant = want.find((w) => w.y === firstRow);
    // On a prose row (Smart text, item 306) the box belongs at the drawn character, not on its
    // cell: the wanted column when it starts where that character is drawn (±1 px), else -3.
    const drawn = firstWant ? u.prose?.cellBox?.(firstRow, firstWant.x) : null;
    if (drawn) firstCol = Math.abs(parseFloat(first.style.left) - drawn.left) <= 1 ? firstWant.x : -3;
    return { drawn: boxes.length, want: want.length, firstCol, firstRow, wantCol: firstWant ? firstWant.x : -2 };
  }, [src, flags, edge]);
}

// Hex edge colour as the browser serialises it in box-shadow (rgb()).
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
const YELLOW = rgb('#ffd54f');
const GREEN = rgb('#81c784');

async function waitFor(fn, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(150); }
}
async function settled(src, flags, edge) {
  let last;
  const ok = await waitFor(async () => {
    last = await drawnVsScreen(src, flags, edge);
    return last.want > 0 && last.drawn === last.want && last.firstCol === last.wantCol ? last : null;
  });
  return { ok: !!ok, last };
}
async function typeQuery(q) {
  await toolbar((n, rr) => { const i = rr.querySelector('.find-q'); i.focus(); i.select(); });
  await page.keyboard.press('Backspace');
  await page.keyboard.type(q, { delay: 15 });
  await sleep(600);
}
// Click a control in the toolbar's shadow root, saying WHICH one is missing.
const clickIn = (sel) => toolbar((n, rr, q) => {
  const el = rr.querySelector(q);
  if (!el) throw new Error('no element for ' + q);
  el.click();
}, sel);
const pinButton = () => toolbar((n, rr) => rr.querySelector('.find-b[aria-label$="its own colour"], .find-b[aria-label="Stop highlighting this find"]').click());

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  await ctx.addInitScript(require('./unfold-tools.js'));   // the ⋯ tools are out
  page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => { pageErrors.push(e.message); console.log('PAGE ERROR:', e.message); });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  const win = await mgr((m) => m.focusedUnit?.layout?.activeWindowId);
  tmux('send-keys', '-t', win, 'clear; for i in $(seq 1 300); do if [ $((i%7)) = 0 ]; then echo "line $i ERR""OR boom"; '
    + 'elif [ $((i%5)) = 0 ]; then echo "line $i  wa""rn meh"; else echo "line $i ok"; fi; done; echo fill-done', 'Enter');
  await waitFor(async () => tmux('capture-pane', '-p', '-t', win).includes('fill-done\n'));

  // ---- 1 ---------------------------------------------------------------------
  await page.click('.xterm-screen');
  await page.keyboard.press('Control+Alt+KeyS');
  await sleep(300);
  await typeQuery('error');
  await pinButton();
  let r = await settled('error', 'gi', YELLOW);
  check('✎ pins the find: one yellow box per visible match, at its column', r.ok, JSON.stringify(r.last));
  const dots = await toolbar((n, rr) => rr.querySelectorAll('.find .pin-dot').length);
  check('the pin shows as a dot in the field', dots === 1, `dots=${dots}`);

  // ---- 2 ---------------------------------------------------------------------
  await typeQuery('warn');
  await pinButton();
  const r2 = await settled('warn', 'gi', GREEN);
  r = await settled('error', 'gi', YELLOW);
  check('a second pin is green, and both are drawn at once', r2.ok && r.ok, `${JSON.stringify(r2.last)} ${JSON.stringify(r.last)}`);
  await page.screenshot({ path: '/src/.scratch/hl-1-two-pins.png' });

  // ---- 3 ---------------------------------------------------------------------
  const before = await drawnVsScreen('error', 'gi', YELLOW);
  await page.keyboard.press('Escape');
  await page.mouse.move(400, 400);
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -300); await sleep(60); }
  await sleep(800);
  r = await settled('error', 'gi', YELLOW);
  const moved = await drawnVsScreen('error', 'gi', YELLOW);
  check('after a copy-mode scroll the boxes are over what is now on screen', r.ok && moved.firstRow !== before.firstRow,
    `${JSON.stringify(before)} -> ${JSON.stringify(moved)}`);
  await page.screenshot({ path: '/src/.scratch/hl-2-scrolled.png' });

  // ---- 4 ---------------------------------------------------------------------
  tmux('copy-mode', '-q', '-t', win);
  await waitFor(async () => !(await toolbar((n) => n.copyMode)), 4000);
  r = await settled('warn', 'gi', GREEN);
  check('back in normal mode, they are still drawn (tmux draws nothing there)', r.ok, JSON.stringify(r.last));
  tmux('send-keys', '-t', win, 'for i in 1 2 3; do echo "fresh ERR""OR $i"; done', 'Enter');
  await waitFor(async () => tmux('capture-pane', '-p', '-t', win).includes('fresh ERROR 3'));
  r = await settled('error', 'gi', YELLOW);
  check('…and follow new output', r.ok, JSON.stringify(r.last));

  // ---- 5 ---------------------------------------------------------------------
  // Normal mode and no keyboard in the field: it is already gone. (× if not.)
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Close find"]')?.click());
  await sleep(300);
  const chip = await toolbar((n, rr) => rr.querySelector('.pin-chip')?.querySelectorAll('.pin-dot').length || 0);
  check('with the field hidden, a chip shows both pins', chip === 2, `dots=${chip}`);
  await clickIn('.pin-chip');
  const rows = await waitFor(async () => {
    const rs = await toolbar((n, rr) => [...rr.querySelectorAll('.pin-row')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
    return rs.length === 2 && rs.every((t) => /in buffer/.test(t)) ? rs : null;
  });
  check('the chip opens ▾, which lists both pins with their counts in the buffer', !!rows, JSON.stringify(rows));
  await page.screenshot({ path: '/src/.scratch/hl-3-menu.png' });
  // The list under the pins must scroll, not squeeze: every row keeps a
  // readable height however many matches there are.
  // A find on a live window searches the screen (item 164): put 30 more on it first.
  tmux('send-keys', '-t', win, 'for i in $(seq 1 30); do echo "more ERR""OR $i wa""rn"; done', 'Enter');
  await waitFor(async () => tmux('capture-pane', '-p', '-t', win).includes('more ERROR 30'));
  // The find reads the PAGE's screen (xterm's buffer) at the moment the pin is loaded, and a
  // screen find does not re-read on output. tmux has the lines a few ms before the page has
  // parsed them, so waiting on tmux alone raced the click: the find read the old screen and
  // listed its 8 hits (deterministic on some builds, e.g. bf07b5b, by a few ms either way).
  const onPage = await waitFor(async () => mgr((m) => (m.focusedUnit?.screenText?.() || '').includes('more ERROR 30')), 4000);
  check('the 30 new lines are on the page\'s screen before the pin is loaded', !!onPage);
  await clickIn('.pin-row .q');   // load "error": 30 on screen
  await sleep(1200);
  const heights = await toolbar((n, rr) => [...rr.querySelectorAll('.find-row')].map((x) => x.getBoundingClientRect().height));
  check('a long match list scrolls instead of squeezing its rows',
    heights.length > 20 && Math.min(...heights) >= 14, `${heights.length} rows, min height ${Math.min(...heights)}`);
  // …and stays where it was scrolled. The toolbar re-renders all the time;
  // each render used to scroll the current row back into view.
  const kept = await toolbar(async (n, rr) => {
    const list = rr.querySelector('.find-list');
    list.scrollTop = 0;
    await new Promise((r) => setTimeout(r, 200));
    for (let i = 0; i < 5; i++) { n.requestUpdate(); await n.updateComplete; }
    await new Promise((r) => setTimeout(r, 1500));
    return { top: list.scrollTop, max: list.scrollHeight - list.clientHeight };
  });
  check('the list keeps its scroll position through re-renders', kept.max > 0 && kept.top === 0, JSON.stringify(kept));
  await toolbar((n, rr) => rr.querySelector('.find-list').scrollTop = 0);
  await clickIn('.find-b[aria-label^="Previous"]');
  await sleep(500);
  const shown = await toolbar((n, rr) => {
    const l = rr.querySelector('.find-list').getBoundingClientRect();
    const c = rr.querySelector('.find-row.cur').getBoundingClientRect();
    return c.top >= l.top - 1 && c.bottom <= l.bottom + 1;
  });
  check('stepping to another match still brings its row into view', shown);

  // ---- 6 ---------------------------------------------------------------------
  await clickIn('.pin-row .find-b[aria-label="Hide highlight"]');
  await sleep(500);
  let y = await drawnVsScreen('error', 'gi', YELLOW);
  const pinsLeft = await mgr((m) => m.pins.pins.length);
  check('hiding a pin removes its boxes but keeps the pin', y.drawn === 0 && pinsLeft === 2, `${JSON.stringify(y)} pins=${pinsLeft}`);
  await clickIn('.pin-row .find-b[aria-label="Show highlight"]');
  await sleep(300);

  // ---- 7 ---------------------------------------------------------------------
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const back = await mgr((m) => m.pins.pins.map((p) => `${p.query}/${p.color}/${p.hidden}`));
  r = await settled('warn', 'gi', GREEN);
  check('pins survive a reload, and are drawn again', back.join() === 'error/0/false,warn/1/false' && r.ok,
    `${JSON.stringify(back)} ${JSON.stringify(r.last)}`);

  await page.screenshot({ path: '/src/.scratch/hl-4-reload.png' });
  // The pane is still in copy mode (loading the pin above scrolled it), so the
  // field is up rather than the chip: open the list from whichever is shown.
  await toolbar((n, rr) => (rr.querySelector('.pin-chip') || rr.querySelector('.find-b[aria-label^="Every match"]')).click());
  await sleep(400);
  await clickIn('.pin-row .find-b[aria-label="Remove highlight"]');
  await sleep(500);
  y = await drawnVsScreen('error', 'gi', YELLOW);
  check('× removes a pin and its boxes', y.drawn === 0 && (await mgr((m) => m.pins.pins.length)) === 1, JSON.stringify(y));

  // ---- 8 ---------------------------------------------------------------------
  // Hundreds of matches: the list scrolls over ALL of them, end to end, while
  // only the rows in view exist.
  await mgr((m) => m.find.setQuery('line'));
  await waitFor(async () => (await mgr((m) => m.find.matches.length)) > 250);
  await toolbar((n) => { n.findMenuOpen = true; });
  const ends = await toolbar(async (n, rr) => {
    const total = n.manager.find.matches.length;
    const list = rr.querySelector('.find-list');
    const seen = async (to) => {
      list.scrollTop = to;
      await new Promise((r) => setTimeout(r, 300));
      const is = [...rr.querySelectorAll('.find-row')].map((r) => +r.dataset.i);
      return { lo: Math.min(...is), hi: Math.max(...is), drawn: is.length };
    };
    return { total, top: await seen(0), bottom: await seen(list.scrollHeight) };
  });
  check('a long list scrolls from the first match to the last, drawing only what is in view',
    ends.top.lo === 0 && ends.bottom.hi === ends.total - 1 && ends.top.drawn < 60 && ends.bottom.drawn < 60,
    JSON.stringify(ends));
  await page.screenshot({ path: '/src/.scratch/hl-5-long-list.png' });

  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });

// Verification driver for find (scrollback-find.js), the page's own field in a browser.
//
// Since worklist item 164 (the user, 2026-11-25) a find on a live window searches what is ON
// SCREEN; the whole history is searched in a reader, which the Capture pill (reading "Find in
// scrollback" while a find is up) opens with the find following into it.
//
// Claims:
//   1. In normal mode there is no find field; ⌃⌥S shows it ("Find on screen") with the keyboard in it.
//   2. A line that scrolled off long ago is not found on screen, and the pane stays out of copy mode.
//   3. Lines on screen are found with a count; Enter walks to older matches, ⇧Enter to newer, wrapping.
//   4. Match case is real in both directions.
//   5. Regex mode matches a pattern.
//   6. The ▾ list holds every match.
//   7. Every visible match carries the find's outline.
//   8. The pill reads "Find in scrollback" while the field is up; a click opens a focused reader of
//      the whole buffer and the find follows into it: the scrolled-off line is found there.
//   9. × hides the field and takes the outlines with it.
//
// Run exactly like run.sh does, with DRIVER=verify-scrollback-find.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const LINES = 400;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const toolbar = (fn, arg) => page.evaluate(([f, a]) => {
  const node = document.querySelector('webtmux-toolbar');
  return eval(f)(node, node.shadowRoot, a);
}, [fn.toString(), arg]);
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });

// Where tmux's copy mode is, for the focused window's pane.
function tmuxCursor(win) {
  const out = tmux('display-message', '-p', '-t', win,
    '#{pane_in_mode}\t#{copy_cursor_line}\t#{search_match}').replace(/\n$/, '');
  const [mode, line, match] = out.split('\t');
  return { mode, line: (line || '').trim(), match };
}

const findState = () => toolbar((n, rr) => ({
  shown: !!rr.querySelector('.find'),
  focused: rr.activeElement === rr.querySelector('.find-q'),
  count: rr.querySelector('.find-n')?.textContent.trim() || '',
}));

async function waitFor(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(150);
  }
}

async function typeQuery(q) {
  await toolbar((n, rr) => { const i = rr.querySelector('.find-q'); i.focus(); i.select(); });
  await page.keyboard.press('Backspace');
  await page.keyboard.type(q, { delay: 20 });
}

// Wait until tmux's copy-cursor line contains `text` — the reveal is
// asynchronous (a debounce, a websocket hop and three tmux forks).
async function landedOn(win, text) {
  return waitFor(() => {
    const c = tmuxCursor(win);
    return c.mode === '1' && c.line.includes(text) ? c : null;
  }, `cursor on ${text}`);
}

// The find-in-progress outlines (amber edge) the overlay drew in the focused
// view, against the visible matches of `src` in xterm's own text — and how
// many of those cells tmux itself still colours.
async function outlines(src) {
  return page.evaluate((src) => {
    const t = window.splitManager.focusedUnit.terminal;
    const screen = t.element.querySelector('.xterm-screen');
    const root = screen.querySelector('.wt-find-hl');
    const drawn = root ? [...root.querySelectorAll(':scope > div > div')]
      .filter((b) => b.style.boxShadow.includes('rgb(240, 167, 66)')).length : 0;
    const re = new RegExp(src, 'gi');
    const buf = t.buffer.active;
    let want = 0, tmuxColoured = 0;
    for (let y = 0; y < t.rows; y++) {
      const line = buf.getLine(buf.viewportY + y);
      for (const m of line.translateToString(true).matchAll(re)) {
        want++;
        if (!line.getCell(m.index).isBgDefault()) tmuxColoured++;
      }
    }
    return { drawn, want, tmuxColoured };
  }, src);
}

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
  tmux('send-keys', '-t', win,
    `clear; for i in $(seq 1 ${LINES}); do echo "find-marker-$i"; done; echo "Al""pha al""pha AL""PHA"; echo done-filling`,
    'Enter');
  await waitFor(() => tmux('capture-pane', '-p', '-t', win).includes('done-filling\n'), 'fill');
  console.log(`filled ${win}`);

  // ---- 1 ---------------------------------------------------------------------
  let st = await findState();
  check('no find field in normal mode', !st.shown);
  await page.click('.xterm-screen');
  await page.keyboard.press('Control+Alt+KeyS');
  st = await waitFor(async () => { const s = await findState(); return s.shown && s.focused ? s : null; }, 'open');
  check('⌃⌥S shows the field with the keyboard in it', !!st, JSON.stringify(await findState()));
  const ph = await toolbar((n, rr) => rr.querySelector('.find-q')?.placeholder);
  check('the field says it finds on screen', ph === 'Find on screen', ph);

  // ---- 2 ---------------------------------------------------------------------
  await typeQuery('find-marker-17');
  st = await waitFor(async () => { const s = await findState(); return s.count === 'no matches' ? s : null; }, 'none');
  check('a scrolled-off line is not found on screen', !!st, JSON.stringify(await findState()));
  check('the pane stays out of copy mode', tmuxCursor(win).mode === '0', JSON.stringify(tmuxCursor(win)));

  // ---- 3 ---------------------------------------------------------------------
  await typeQuery('find-marker-39');
  // 390–399 are on screen (find-marker-39 itself scrolled off long ago): 10 matches, the newest current.
  st = await waitFor(async () => { const s = await findState(); return s.count === '10 of 10' ? s : null; }, 'count');
  check('lines on screen are found, with a count', !!st, JSON.stringify(await findState()));
  await page.keyboard.press('Enter');
  st = await waitFor(async () => { const s = await findState(); return s.count === '9 of 10' ? s : null; }, 'older');
  check('Enter walks to the older match', !!st, JSON.stringify(await findState()));
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');   // past the newest: wraps to the oldest
  st = await waitFor(async () => { const s = await findState(); return s.count === '1 of 10' ? s : null; }, 'wrap');
  check('⇧Enter walks newer, and wraps', !!st, JSON.stringify(await findState()));
  check('still out of copy mode', tmuxCursor(win).mode === '0', JSON.stringify(tmuxCursor(win)));

  // ---- 4 ---------------------------------------------------------------------
  await typeQuery('alpha');
  st = await waitFor(async () => { const s = await findState(); return /of 3$/.test(s.count) ? s : null; }, 'alpha x3');
  check('case-insensitive by default: alpha finds all three', !!st, JSON.stringify(await findState()));
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Match case"]').click());
  st = await waitFor(async () => { const s = await findState(); return s.count === '1 of 1' ? s : null; }, 'alpha x1');
  check('Match case narrows it to the lowercase one', !!st, JSON.stringify(await findState()));
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Match case"]').click());

  // ---- 5 ---------------------------------------------------------------------
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Regular expression"]').click());
  await typeQuery('marker-39\\d\\b');
  st = await waitFor(async () => { const s = await findState(); return /of 10$/.test(s.count) ? s : null; }, 'regex');
  check('regex: marker-39\\d\\b finds 390–399', !!st, JSON.stringify(await findState()));

  // ---- 6 ---------------------------------------------------------------------
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label^="Every match"]').click());
  await sleep(300);
  const rows = await toolbar((n, rr) => [...rr.querySelectorAll('.find-row')].map((r) => r.textContent.trim()));
  check('▾ lists every match', rows.length === 10, `${rows.length} rows; first ${JSON.stringify(rows[0])}`);
  await toolbar((n, rr) => rr.querySelector('.save-backdrop')?.click());
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Regular expression"]').click());

  // ---- 7 ---------------------------------------------------------------------
  await typeQuery('find-marker-39');
  let o;
  const kept = await waitFor(async () => {
    o = await outlines('find-marker-39');
    return o.want > 0 && o.drawn === o.want ? o : null;
  });
  check('every visible match carries the find\'s outline', !!kept, JSON.stringify(o));
  await page.screenshot({ path: '/src/.scratch/find-1-screen.png' });

  // ---- 8 ---------------------------------------------------------------------
  const pill = await waitFor(() => page.evaluate(() => {
    const b = [...document.querySelectorAll('.wt-capture-button')].find((x) => x.style.display !== 'none' && x.offsetParent);
    return b ? b.textContent : null;
  }), 'pill');
  check('the pill reads "Find in scrollback" while the field is up', pill === 'Find in scrollback', String(pill));
  await page.click('.wt-capture-button');
  await waitFor(() => mgr((m) => !!m.findReader), 'reader');
  check('a click opens a focused reader', await mgr((m) => !!m.findReader));
  await typeQuery('find-marker-17');
  // 17, 170–179 → 11 matches in the whole buffer.
  st = await waitFor(async () => { const s = await findState(); return /of 11$/.test(s.count) ? s : null; }, 'scrollback', 10000);
  check('the find follows into the reader: the scrolled-off line is found', !!st, JSON.stringify(await findState()));
  const ph2 = await toolbar((n, rr) => rr.querySelector('.find-q')?.placeholder);
  check('…and says it finds in the scrollback', ph2 === 'Find in scrollback', ph2);
  await page.screenshot({ path: '/src/.scratch/find-2-reader.png' });
  await mgr((m) => { for (const r of [...m.readers]) if (r.host) m.showLiveView(r.host); m.focus(m.focusedUnit); });

  // ---- 9 ---------------------------------------------------------------------
  await typeQuery('find-marker-39');
  await waitFor(async () => (await outlines('find-marker-39')).drawn > 0, 'outlined', 4000);
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Close find"]').click());
  await sleep(300);
  check('× hides the field', !(await findState()).shown);
  o = await waitFor(async () => { const v = await outlines('find-marker-39'); return v.drawn === 0 ? v : null; }, 'gone', 3000);
  check('…and takes the outlines with it', !!o, JSON.stringify(await outlines('find-marker-39')));

  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });

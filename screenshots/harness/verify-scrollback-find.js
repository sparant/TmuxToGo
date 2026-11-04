// Verification driver for find in scrollback (scrollback-find.js, pkg/tmux/find.go).
//
// The node tests prove the matching and the search it hands tmux; the Go tests
// prove a reveal lands on a match in a real tmux. What only a browser can show
// is the whole loop: a keystroke in the toolbar reads the buffer, scrolls the
// pane in tmux, and leaves tmux highlighting the match the toolbar says is
// current. So every claim about WHERE the pane went is asked of tmux over its
// socket (#{copy_cursor_line}, #{search_match}), not read off the UI.
//
// Claims:
//   1. In normal mode there is no find field; ⌃⌥S shows it with the keyboard in it.
//   2. Typing a line that scrolled off long ago finds it, puts the pane in copy
//      mode, and leaves tmux's cursor on that line with tmux's search on it.
//   3. Enter walks to OLDER matches, ⇧Enter to newer, and the count follows.
//   4. Match case is real in both directions, and tmux lands on the exact case.
//   5. Regex mode matches a pattern, and tmux lands on the matched text.
//   6. The ▾ list holds every match; clicking a row scrolls there.
//   7. Esc gives the keyboard back to the terminal and leaves the pane in copy
//      mode where the find put it; the field stays while in copy mode.
//   7b. Scrolling clears tmux's own match colours (it does that to its search
//      marks on every copy-mode scroll), but every visible match keeps the
//      find's outline from webtmux's overlay; closing the field removes it.
//   8. × hides the field; entering copy mode again (⌃⌥[) brings it back WITHOUT
//      taking the keyboard from the terminal.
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

  // ---- 2 ---------------------------------------------------------------------
  await typeQuery('find-marker-17');
  // 17, 170–179 → 11 matches; the newest (179) is current.
  st = await waitFor(async () => { const s = await findState(); return /of 11$/.test(s.count) ? s : null; }, 'count');
  check('a scrolled-off line is found, with a count', !!st, JSON.stringify(await findState()));
  let c = await landedOn(win, 'find-marker-179');
  check('the pane is in copy mode with tmux\'s cursor on the newest match', !!c, JSON.stringify(tmuxCursor(win)));
  check('tmux\'s own search is on it (its highlight)', c?.match === 'find-marker-17', JSON.stringify(c));
  await page.screenshot({ path: '/src/.scratch/find-1-typed.png' });

  // ---- 3 ---------------------------------------------------------------------
  await page.keyboard.press('Enter');
  c = await landedOn(win, 'find-marker-178');
  st = await findState();
  check('Enter walks to the older match', !!c && st.count === '10 of 11', `${st.count} ${JSON.stringify(tmuxCursor(win))}`);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');   // past the newest: wraps to the oldest
  c = await landedOn(win, 'find-marker-17');
  st = await findState();
  check('⇧Enter walks newer, and wraps', !!c && st.count === '1 of 11' && !c.line.includes('find-marker-170'),
    `${st.count} ${JSON.stringify(tmuxCursor(win))}`);

  // ---- 4 ---------------------------------------------------------------------
  // (The fill command is quoted so its own echo on the command line does not
  // contain the words; only the output line does.)
  await typeQuery('alpha');
  st = await waitFor(async () => { const s = await findState(); return /of 3$/.test(s.count) ? s : null; }, 'alpha x3');
  check('case-insensitive by default: alpha finds all three', !!st, JSON.stringify(await findState()));
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Match case"]').click());
  st = await waitFor(async () => { const s = await findState(); return s.count === '1 of 1' ? s : null; }, 'alpha x1');
  check('Match case narrows it to the lowercase one', !!st, JSON.stringify(await findState()));
  c = await waitFor(() => { const t = tmuxCursor(win); return t.match === 'alpha' ? t : null; }, 'tmux on alpha');
  check('tmux lands on exactly "alpha", not "Alpha"', !!c, JSON.stringify(tmuxCursor(win)));
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Match case"]').click());

  // ---- 5 ---------------------------------------------------------------------
  // A new query starts from where the last one left the pane (the "alpha" line,
  // below every marker), so the first match is the newest at or above it: 39.
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Regular expression"]').click());
  await typeQuery('marker-3\\d\\b');
  st = await waitFor(async () => { const s = await findState(); return /of 10$/.test(s.count) ? s : null; }, 'regex');
  check('regex: marker-3\\d\\b finds 30–39 only', !!st, JSON.stringify(await findState()));
  c = await landedOn(win, 'find-marker-39');
  check('and tmux lands on the matched text', !!c && c.match === 'marker-39', JSON.stringify(tmuxCursor(win)));
  await page.screenshot({ path: '/src/.scratch/find-2-regex.png' });

  // ---- 6 ---------------------------------------------------------------------
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label^="Every match"]').click());
  await sleep(300);
  const rows = await toolbar((n, rr) => [...rr.querySelectorAll('.find-row')].map((r) => r.textContent.trim()));
  check('▾ lists every match', rows.length === 10, `${rows.length} rows; first ${JSON.stringify(rows[0])}`);
  await page.screenshot({ path: '/src/.scratch/find-3-list.png' });
  await toolbar((n, rr) => [...rr.querySelectorAll('.find-row')][2].click());
  c = await landedOn(win, 'find-marker-32');
  check('clicking a row scrolls there', !!c, JSON.stringify(tmuxCursor(win)));
  await toolbar((n, rr) => rr.querySelector('.save-backdrop')?.click());

  // ---- 7 ---------------------------------------------------------------------
  await toolbar((n, rr) => rr.querySelector('.find-q').focus());
  await page.keyboard.press('Escape');
  await sleep(400);
  st = await findState();
  const xtermFocused = await page.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea')
    || !!document.activeElement?.closest?.('.xterm'));
  check('Esc gives the keyboard back to the terminal', !st.focused && xtermFocused, JSON.stringify(st));
  check('…leaving the pane in copy mode on the match', tmuxCursor(win).mode === '1' && tmuxCursor(win).line.includes('find-marker-32'),
    JSON.stringify(tmuxCursor(win)));
  check('…and the field still shown while in copy mode', st.shown);

  // ---- 7b --------------------------------------------------------------------
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Regular expression"]').click());
  await typeQuery('find-marker-2');
  await landedOn(win, 'find-marker-2');
  await page.keyboard.press('Escape');
  await page.mouse.move(400, 400);
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -100); await sleep(80); }
  let o;
  const kept = await waitFor(async () => {
    o = await outlines('find-marker-2');
    return o.want > 0 && o.drawn === o.want ? o : null;
  });
  check('after scrolling, every visible match keeps the find\'s outline', !!kept, JSON.stringify(o));
  check('(…where tmux\'s own colours are gone — the reason the outline exists)', o.tmuxColoured === 0, JSON.stringify(o));
  await page.screenshot({ path: '/src/.scratch/find-5-scrolled.png' });

  // ---- 8 ---------------------------------------------------------------------
  await toolbar((n, rr) => rr.querySelector('.find-b[aria-label="Close find"]').click());
  await sleep(300);
  check('× hides the field', !(await findState()).shown);
  o = await waitFor(async () => { const v = await outlines('find-marker-2'); return v.drawn === 0 ? v : null; }, 'gone', 3000);
  check('…and takes the outlines with it', !!o, JSON.stringify(await outlines('find-marker-2')));
  tmux('copy-mode', '-q', '-t', win);
  await waitFor(async () => !(await toolbar((n) => n.copyMode)), 'normal mode', 4000);
  await page.click('.xterm-screen');
  await page.keyboard.press('Control+Alt+BracketLeft');
  st = await waitFor(async () => { const s = await findState(); return s.shown ? s : null; }, 'back', 4000);
  const stillTerm = await page.evaluate(() => !!document.activeElement?.closest?.('.xterm'));
  check('entering copy mode again brings it back without taking the keyboard', !!st && !st.focused && stillTerm,
    JSON.stringify(st));
  await page.screenshot({ path: '/src/.scratch/find-4-copymode.png' });

  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });

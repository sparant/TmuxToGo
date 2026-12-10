// Verification driver: a terminal view comes back from being hidden or collapsed
// showing exactly tmux's screen (the iPhone app's kept connections, 2026-11-16: going
// back to the server list and opening the connection again showed a garbled window,
// repaired only by switching windows).
//
// The page is hosted (a fake window.webkit host, as the app's WKWebView is) at phone
// size. For a shell and for a full-screen program (htop), each case ends by comparing
// every row of the view's xterm buffer with `tmux capture-pane` of its pane:
//
//   1. the page collapses to 1x1 for 40 ms and comes back: inside the resize settle
//      window, so tmux is never told; xterm cut its buffer to 2x1 and, with tmux
//      holding the same size as before, no redraw ever came (the garble);
//   2. the same collapse for 1.5 s: tmux was told 2x1 (every client's window shrank
//      to two columns); now no size below 10x3 reaches tmux;
//   3. the page shrinks to a real smaller height and back within 40 ms: tmux must
//      still repaint what xterm cut (a refresh, as the size it has did not change);
//   4. the view's buffer is cut down while the page is hidden (as a collapse did to
//      it), then the page becomes visible: it repairs itself;
//   5. the same, repaired by the host bridge's `redraw` command;
//   6. output that arrives while the page is frozen is all there when it thaws.
//
// BREAK=1 runs the checks against the old code (a binary built from before the fix)
// and expects the bugs: cases 1-5 garbled or a degenerate size at tmux.
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (a) => execSync(`tmux -S ${SOCK} ${a}`, { encoding: 'utf8' }).replace(/\n$/, '');
const W = 430, H = 860;

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
// The fix's expectation, or (BREAK) the bug's.
const expectFixed = (name, fixed, detail) => check(BREAK ? `[break] ${name}: the bug shows` : name, BREAK ? !fixed : fixed, detail);

const fakeHost = () => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  window.__tmuxToGoHostInit = { v: 1, profile: { toolbar: 'recents', hostControls: [], insets: { top: 0, right: 0, bottom: 0, left: 0 } } };
  // A visibility the driver can set (headless Chromium is always visible).
  window.__vis = 'visible';
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => window.__vis });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.__vis !== 'visible' });
};

// What the old code did to a view whose box collapsed for a moment: xterm cut to two
// rows and grown back, its buffer lost, tmux never told. (A view written over by the
// page itself is no test of a repaint: tmux's redraw moves the cursor relative to
// where tmux left it, and the page's own write moved it elsewhere.)
const cutDown = () => {
  const t = window.splitManager.units[0].terminal, rows = t.rows;
  t.resize(t.cols, 2);
  t.resize(t.cols, rows);
};

// Rows of the view's buffer that differ from tmux's pane.
async function mismatch() {
  const st = await page.evaluate(() => {
    const u = window.splitManager.units[0], t = u.terminal, b = t.buffer.active;
    const lines = [];
    for (let i = 0; i < t.rows; i++) lines.push(b.getLine(b.viewportY + i)?.translateToString(true) ?? '');
    return { size: `${t.cols}x${t.rows}`, pane: u.layout?.activePaneId, lines };
  });
  const cap = tmux(`capture-pane -p -t ${st.pane}`).split('\n');
  const h = Number(tmux(`display -p -t ${st.pane} '#{pane_height}'`));
  let bad = 0, first = '';
  for (let i = 0; i < h; i++) {
    const a = (st.lines[i] || '').trimEnd(), c = (cap[i] || '').trimEnd();
    if (a !== c) { bad++; if (!first) first = `row ${i}: view ${JSON.stringify(a.slice(0, 30))} tmux ${JSON.stringify(c.slice(0, 30))}`; }
  }
  return { bad, rows: h, size: st.size, first };
}
const describe = (m) => `${m.bad}/${m.rows} rows differ (view ${m.size})${m.first ? '; ' + m.first : ''}`;

// Every case starts from a correct view: tmux repaints every client (in break mode the
// previous case left the view garbled).
async function fresh() {
  for (const c of tmux(`list-clients -F '#{client_tty}'`).split('\n').filter(Boolean)) tmux(`refresh-client -t ${c}`);
  await sleep(1000);
}

async function collapse(ms, size = { width: 1, height: 1 }) {
  await page.setViewportSize(size);
  await sleep(ms);
  await page.setViewportSize({ width: W, height: H });
}

async function cases(kind, pane, win) {
  // 1. a brief collapse inside the settle window
  await fresh();
  await collapse(40);
  await sleep(2500);
  let m = await mismatch();
  expectFixed(`${kind}: after a 40 ms collapse the view is tmux's screen`, m.bad === 0, describe(m));

  // 2. a long collapse: what size reached tmux?
  await fresh();
  await page.setViewportSize({ width: 1, height: 1 });
  let minW = 999;
  for (let i = 0; i < 15; i++) {
    await sleep(100);
    minW = Math.min(minW, Number(tmux(`display -p -t ${win} '#{window_width}'`)));
  }
  await page.setViewportSize({ width: W, height: H });
  await sleep(2500);
  expectFixed(`${kind}: a 1.5 s collapse never gives tmux a degenerate size`, minW >= 10, `narrowest window ${minW} columns`);
  m = await mismatch();
  check(`${kind}: after the 1.5 s collapse the view is tmux's screen`, m.bad === 0, describe(m));

  // 3. a real smaller size and back, inside the settle window
  await fresh();
  await collapse(40, { width: W, height: 300 });
  await sleep(2500);
  m = await mismatch();
  expectFixed(`${kind}: after a 40 ms real shrink the view is tmux's screen`, m.bad === 0, describe(m));

  // 4. stale while hidden, then visible
  await fresh();
  await page.evaluate(() => { window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
  await page.evaluate(cutDown);
  await sleep(500);
  await page.evaluate(() => { window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(2000);
  m = await mismatch();
  expectFixed(`${kind}: visible again, a cut-down view is repaired`, m.bad === 0, describe(m));

  // 5. the host's redraw
  await fresh();
  await page.evaluate(cutDown);
  await sleep(300);
  const ok = await page.evaluate(() => window.tmuxToGoHost.command('redraw'));
  await sleep(2000);
  m = await mismatch();
  expectFixed(`${kind}: command('redraw') answers true and repairs a cut-down view`, ok === true && m.bad === 0, `answered ${ok}; ${describe(m)}`);
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, httpCredentials: { username: 'wt', password: 'wt' } });
  await ctx.addInitScript(fakeHost);
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(5000);
  check('setup: hosted page with one view', await page.evaluate(() => !!window.tmuxToGoHost && window.splitManager.units.length === 1));

  tmux(`new-window -t dev: -n rr`);
  await sleep(1500);
  const pane = tmux(`display -p -t dev:rr '#{pane_id}'`);
  const win = tmux(`display -p -t dev:rr '#{window_id}'`);
  tmux(`send-keys -t ${pane} 'clear; for i in $(seq 1 300); do echo line-$i-abcdefghijklmnopqrstuvwxyz; done' Enter`);
  await sleep(2500);
  let m = await mismatch();
  check('shell: baseline view is tmux\'s screen', m.bad === 0, describe(m));
  await cases('shell', pane, win);

  // A full-screen program. htop redraws every 60 s here (-d 600), so its screen holds
  // still while a case compares it; it is on the alternate screen like any TUI.
  tmux(`send-keys -t ${pane} 'clear; htop -d 600' Enter`);
  await sleep(3000);
  await fresh();
  m = await mismatch();
  const tuiUp = tmux(`display -p -t ${pane} '#{alternate_on} #{pane_current_command}'`);
  check('htop: baseline view is tmux\'s screen, on the alternate screen', m.bad === 0 && tuiUp === '1 htop', `${tuiUp}; ${describe(m)}`);
  await cases('htop', pane, win);

  // 6. output while frozen
  tmux(`send-keys -t ${pane} q`);
  await sleep(800);
  await fresh();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  tmux(`send-keys -t ${pane} 'clear; seq 7000 7100' Enter`);
  await sleep(4000);
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await sleep(2500);
  m = await mismatch();
  check('shell: output that came while frozen is all there', m.bad === 0, describe(m));

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed${BREAK ? ' (break mode: the old code)' : ''}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

// Verification driver: a window brought into a view is sized to THAT view at once.
//
// Under tmux's `window-size latest` a window takes the size of the client that last
// had activity on it. A switch the server makes for a view (select-window from the
// sidebar, recents strip or last-accessed list; switch-client for a session hop) is
// no activity of the view's own tmux client, so the window used to keep the size of
// the view that showed it before, until a mouse move or keystroke here. The server
// now re-announces the view's size after each switch (WebTTY.claimSize).
//
//   1. A window last shown in the tall left view, brought into the short top-right
//      view, takes the short view's size without any pointer or key input.
//   2. Brought back into the tall view, it grows back the same way.
//   3. The same through a session hop: a window of another session brought into a view.
//
// The pointer is never moved and nothing is typed: either would make the view's client
// the latest and hide the bug. Run exactly like run.sh does, with
// DRIVER=verify-switch-resize.js.
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (args) => execSync(`tmux -S ${SOCK} ${args}`, { encoding: 'utf8' }).trim();

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const winSize = (id) => tmux(`display -p -t ${id} '#{window_width}x#{window_height}'`);
// A view's terminal, less the status line tmux keeps for itself.
const viewSize = (i) => mgr((m, n) => {
  const t = m.units[n].terminal;
  return `${t.cols}x${t.rows}`;
}, i);
const shown = (i) => mgr((m, n) => m.units[n].layout?.activeWindowId, i);
const statusRows = () => (tmux('show -gv status') === 'off' ? 0 : 1);
const expectFor = async (i) => {
  const [c, r] = (await viewSize(i)).split('x').map(Number);
  return `${c}x${r - statusRows()}`;
};

// Bring `id` into view `i` the way the sidebar / recents / last-accessed list does,
// and wait until the view says it is showing it.
async function bring(i, id, session) {
  await mgr((m, a) => m.goToWindowIn(m.units[a.i], a.id, a.session), { i, id, session });
  for (let t = 0; t < 20; t++) {
    await sleep(200);
    if ((await shown(i)) === id) break;
  }
}

// The window's size, a short while after the switch, without touching anything.
async function sizeAfter(id, ms = 1500) {
  await sleep(ms);
  return winSize(id);
}

async function main() {
  for (const n of ['rz1', 'rz2', 'rz3']) tmux(`new-window -d -t dev: -n ${n} 'sleep 99999'`);
  const rz1 = tmux(`display -p -t dev:rz1 '#{window_id}'`);
  const rz2 = tmux(`display -p -t dev:rz2 '#{window_id}'`);
  const rz3 = tmux(`display -p -t dev:rz3 '#{window_id}'`);
  const other = tmux(`display -p -t ops: '#{window_id}'`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  // Park the pointer in a corner over nothing, once, before anything is drawn there.
  await page.mouse.move(1, 1);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  await mgr((m) => { m.sidebar.collapsed = true; });
  await sleep(800);
  // left | (top / bottom): the left view is full height, the top-right one half.
  await mgr((m) => m.splitAdd('row'));
  await sleep(3000);
  await mgr((m) => { m.focus(m.units[1]); m.splitAdd('col'); });
  await sleep(3000);
  const n = await mgr((m) => m.units.length);
  check('setup: three views', n === 3);
  const tall = await expectFor(0), short = await expectFor(1);
  check('setup: the left and top-right views differ in size', tall !== short, `${tall} vs ${short}`);

  // ---- 1. tall view -> short view -------------------------------------------------
  await bring(0, rz1, 'dev');
  check('rz1 sized to the tall view first', (await sizeAfter(rz1)) === tall, `${winSize(rz1)} want ${tall}`);
  await bring(0, rz2, 'dev');        // rz1 leaves the tall view, keeping its size
  await sleep(800);
  await bring(1, rz1, 'dev');
  let got = await sizeAfter(rz1);
  check('brought into the short view, rz1 takes its size with no input', got === short, `got ${got} want ${short}`);

  // ---- 2. and back ----------------------------------------------------------------
  await bring(1, rz3, 'dev');
  await sleep(800);
  await bring(0, rz1, 'dev');
  got = await sizeAfter(rz1);
  check('brought back into the tall view, rz1 grows back', got === tall, `got ${got} want ${tall}`);

  // ---- 3. a session hop ---------------------------------------------------------------
  await bring(0, other, 'ops');
  check('ops window sized to the tall view first', (await sizeAfter(other)) === tall, `${winSize(other)} want ${tall}`);
  await bring(0, rz2, 'dev');
  await sleep(800);
  await bring(1, other, 'ops');
  got = await sizeAfter(other);
  check('a window of another session brought into the short view takes its size', got === short, `got ${got} want ${short}`);

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

// Verification driver for the power pass (2026-12-26: the phone used 37% of its battery in
// 2.5 h; while idle about 24 exchanges a minute, most of them link probes and capture polls).
//
// What this checks, on the real UI, against a real server, with 40 quiet windows (each
// running `sleep`) beside the harness's busy ones (a rolling build, a request log):
//   1. one idle link probe per page: with two split views idle, only the focused one
//      pings; a click on the other after a quiet spell pings it at once;
//   2. networkPath { expensive: true } stretches the idle probe to 30 s, false restores it;
//   3. the cursor stops blinking after ~5 s with no input or output, and blinks again on a key;
//   4. the Windows sidebar open for 12 s: no request for all windows, only rows in view
//      are asked for, a quiet row at most once; scrolling asks for the rows that came into view;
//   5. Exposé open: one request for all windows (at the open), then only tiles on screen,
//      a quiet one at most once;
//   6. pinned tiles of quiet windows are not forced again every 1.5 s (at most once each).
// Before this pass every one of these failed: each region probed every 6 s, the cursor blinked
// forever, the sidebar asked for 'all' every 5 s, Exposé every 1.5 s, the pinned tiles forced
// every pinned window every 1.5 s.
//
// Run exactly like run.sh does, with DRIVER=verify-power-quiet.js.
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (args) => execSync(`tmux -S ${SOCK} ${args}`, { encoding: 'utf8' });

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

// The capture requests the page sends, as the cache hands them to a socket.
const spy = () => mgr((m) => {
  if (m.__asks) { m.__asks.length = 0; return; }
  m.__asks = [];
  const send = m.captureCache._send;
  m.captureCache._send = (w, force, have) => { m.__asks.push({ t: Date.now(), w: w === 'all' ? 'all' : [...w], force: !!force }); return send(w, force, have); };
});
const asks = () => mgr((m) => m.__asks.slice());

// On screen, judged here (not by the page's own onScreen): inside the viewport and every
// clipping ancestor, across shadow roots.
const VISIBLE = `(el) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  let l = Math.max(r.left, 0), t = Math.max(r.top, 0), rr = Math.min(r.right, innerWidth), b = Math.min(r.bottom, innerHeight);
  for (let a = el.parentElement || el.parentNode?.host; a && a !== document.body; a = a.parentElement || a.parentNode?.host) {
    const cs = getComputedStyle(a);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const q = a.getBoundingClientRect();
    l = Math.max(l, q.left); t = Math.max(t, q.top); rr = Math.min(rr, q.right); b = Math.min(b, q.bottom);
  }
  return rr - l >= 1 && b - t >= 1;
}`;

async function main() {
  // Everything quiet: the harness's printing panes (a rolling build, a request log, htop)
  // would defer the idle probe for ever (any frame does) and keep their windows busy.
  // (The scripts run as bash, so every pane goes, not only the obvious ones.)
  for (const pane of tmux(`list-panes -a -F '#{pane_id}'`).split('\n')) {
    if (pane) tmux(`respawn-pane -k -t ${pane} 'sleep 100000'`);
  }
  // 40 quiet windows.
  for (let i = 0; i < 40; i++) tmux(`new-window -d -t dev -n quiet${i} 'sleep 100000'`);
  const quiet = tmux(`list-windows -t dev -F '#{window_id} #{window_name}'`).split('\n')
    .filter((l) => / quiet\d+$/.test(l)).map((l) => l.split(' ')[0]);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, httpCredentials: { username: 'wt', password: 'wt' } });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await mgr((m) => {
    m.sidebar.collapsed = true;
    for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
    for (const u of m.units.slice(1)) m.closeView(u);
  });
  // The focused terminal on a quiet window: nothing prints in it.
  tmux(`select-window -t ${quiet[0]}`);
  await sleep(1500);
  await spy();

  // ---- 1. one idle probe per page -------------------------------------------------------
  await mgr((m) => m.splitAdd('row'));
  await sleep(2500);
  await mgr((m, q) => { const u = m.units[1]; u.selectWindowAs?.('pick', q); }, quiet[1]);
  await mgr((m) => m.focus(m.units[0]));
  await sleep(3000);
  const p0 = await mgr((m) => {
    const u = m.units[0];
    u.__frames = {};
    const h = u.handleMessage.bind(u);
    u.handleMessage = (d) => { u.__frames[d[0]] = (u.__frames[d[0]] || 0) + 1; return h(d); };
    return m.units.map((x) => x._pingsSent);
  });
  await sleep(14000);
  const p1 = await mgr((m) => m.units.map((u) => u._pingsSent));
  const why = await mgr((m) => { const u = m.units[0], l = u.link, t = Date.now();
    return JSON.stringify({ frames: u.__frames, prober: l._prober, active: l._active, open: l._open, sinceInbound: t - l._lastInboundAt, next: l.nextEventAt(t) ? l.nextEventAt(t) - t : 0, timer: !!u._liveTimer }); });
  check('setup: two views', p0.length === 2, JSON.stringify(p0));
  check('the focused view idle-probes', p1[0] - p0[0] >= 1, `pings ${p0[0]} -> ${p1[0]} in 14 s; ${why}`);
  check('the other view does not', p1[1] - p0[1] === 0, `pings ${p0[1]} -> ${p1[1]} in 14 s (each pinged every 6 s before)`);
  const box = await mgr((m) => { const r = m.units[1].terminalEl.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const before = (await mgr((m) => m.units[1]._pingsSent));
  await page.mouse.click(box.x, box.y);
  await sleep(400);
  const after = (await mgr((m) => m.units[1]._pingsSent));
  check('a click on it after a quiet spell probes it at once', after > before, `pings ${before} -> ${after} within 400 ms`);
  await mgr((m) => { for (const u of m.units.slice(1)) m.closeView(u); m.focus(m.units[0]); });
  await sleep(1500);

  // ---- 2. the network path --------------------------------------------------------------
  const exp = await mgr((m) => { m.setNetworkPath({ expensive: true }); const a = m.units.map((u) => u.link.idleProbeMs); m.setNetworkPath({ expensive: false }); return [a, m.units.map((u) => u.link.idleProbeMs)]; });
  check('networkPath expensive: idle probe every 30 s; not expensive: 6 s', exp[0].every((v) => v === 30000) && exp[1].every((v) => v === 6000), JSON.stringify(exp));

  // ---- 3. the cursor blink --------------------------------------------------------------
  await page.keyboard.press('Space');
  await sleep(300);
  const blinkTyped = await mgr((m) => m.units[0].terminal.options.cursorBlink);
  await sleep(6500);
  const blinkIdle = await mgr((m) => m.units[0].terminal.options.cursorBlink);
  await page.keyboard.press('Space');
  await sleep(300);
  const blinkAgain = await mgr((m) => m.units[0].terminal.options.cursorBlink);
  check('the cursor blinks after a key', blinkTyped === true);
  check('…stops after 5 s with nothing typed or printed', blinkIdle === false, `cursorBlink=${blinkIdle}`);
  check('…and blinks again at the next key', blinkAgain === true);

  // ---- 4. the Windows sidebar -----------------------------------------------------------
  await spy();
  await mgr((m) => { m.sidebar.collapsed = false; });
  await sleep(12000);
  const sideRows = await page.evaluate(([vis]) => {
    const v = eval(vis);
    const rows = [...window.splitManager.sidebar.renderRoot.querySelectorAll('.window-tab[data-win]')];
    return { all: rows.map((r) => r.dataset.win), shown: rows.filter(v).map((r) => r.dataset.win) };
  }, [VISIBLE]);
  let a = await asks();
  const allAsks = a.filter((x) => x.w === 'all');
  const named = a.flatMap((x) => (x.w === 'all' ? [] : x.w));
  const offScreen = named.filter((id) => !sideRows.shown.includes(id));
  // quiet[0] and quiet[1] were typed into and clicked above: their clocks moved.
  const quietTwice = quiet.slice(2).filter((id) => named.filter((x) => x === id).length > 1);
  check('setup: the sidebar lists more windows than it shows', sideRows.all.length > sideRows.shown.length + 10, `${sideRows.shown.length} of ${sideRows.all.length} rows in view`);
  check('sidebar open 12 s: no request for all windows', allAsks.length === 0, `${allAsks.length} 'all' requests`);
  check('…only rows in view are asked for', offScreen.length === 0, `off screen asked: ${[...new Set(offScreen)].join(' ')}`);
  check('…a quiet row at most once', quietTwice.length === 0, `asked again: ${quietTwice.join(' ')}`);
  await spy();
  await page.evaluate(() => {
    const rows = [...window.splitManager.sidebar.renderRoot.querySelectorAll('.window-tab[data-win]')];
    rows[rows.length - 1].scrollIntoView({ block: 'end' });
  });
  await sleep(1200);
  const shownNow = await page.evaluate(([vis]) => [...window.splitManager.sidebar.renderRoot.querySelectorAll('.window-tab[data-win]')].filter(eval(vis)).map((r) => r.dataset.win), [VISIBLE]);
  a = await asks();
  const newly = shownNow.filter((id) => !sideRows.shown.includes(id));
  const namedNow = a.flatMap((x) => (x.w === 'all' ? [] : x.w));
  check('scrolling asks for the rows that came into view', newly.length > 0 && newly.every((id) => namedNow.includes(id)), `came into view ${newly.length}, asked ${newly.filter((id) => namedNow.includes(id)).length}`);
  await mgr((m) => { m.sidebar.collapsed = true; });
  await sleep(800);

  // ---- 5. Exposé ------------------------------------------------------------------------
  await spy();
  await mgr((m) => m.expose.openOverlay('windows'));
  await sleep(8000);
  const tiles = await page.evaluate(([vis]) => {
    const rr = window.splitManager.expose.renderRoot;
    const all = [...rr.querySelectorAll('.tile[data-window]')];
    return { all: all.length, shown: all.filter(eval(vis)).map((t) => t.dataset.window) };
  }, [VISIBLE]);
  a = await asks();
  const exAll = a.filter((x) => x.w === 'all');
  const exNamed = a.flatMap((x) => (x.w === 'all' ? [] : x.w));
  const exOff = exNamed.filter((id) => !tiles.shown.includes(id));
  const exQuietTwice = quiet.slice(2).filter((id) => exNamed.filter((x) => x === id).length > 1);
  check('setup: Exposé has tiles off screen', tiles.all > tiles.shown.length, `${tiles.shown.length} of ${tiles.all} on screen`);
  check('Exposé open 8 s: all windows asked for once (at the open)', exAll.length === 1, `${exAll.length} 'all' requests (every 1.5 s before)`);
  check('…then only tiles on screen', exOff.length === 0, `off screen asked: ${[...new Set(exOff)].join(' ')}`);
  check('…a quiet one at most once', exQuietTwice.length === 0, `asked again: ${exQuietTwice.join(' ')}`);
  await mgr((m) => m.expose.closeOverlay());
  await sleep(800);

  // ---- 6. pinned tiles --------------------------------------------------------------------
  await mgr((m, ids) => { for (const id of ids) m.pip.addWindow(id, { session: 'dev' }); }, quiet.slice(2, 6));
  await sleep(1500);
  await spy();
  await sleep(8000);
  a = await asks();
  const pinNamed = a.flatMap((x) => (x.w === 'all' ? [] : x.w));
  const pinQuiet = quiet.slice(2, 6).map((id) => pinNamed.filter((x) => x === id).length);
  // A quiet pinned tile on screen is still asked every 5 s (QUIET_POLL_MS: tmux's activity
  // clock misses some output), never every 1.5 s; one off screen never.
  const pinShown = await page.evaluate(([vis, ids]) => ids.filter((id) => eval(vis)(window.splitManager.pip.renderRoot.querySelector(`.ptile[data-window="${id}"]`))), [VISIBLE, quiet.slice(2, 6)]);
  const pinOff = quiet.slice(2, 6).filter((id) => !pinShown.includes(id) && pinNamed.includes(id));
  check('pinned quiet windows are not forced every 1.5 s', pinQuiet.every((n) => n <= 2), `asks per pinned quiet window in 8 s: ${pinQuiet.join(' ')} (about 5 each before)`);
  check('…and one off screen not at all', pinOff.length === 0, `on screen ${pinShown.join(' ')}; asked off screen: ${pinOff.join(' ')}`);
  const stale = await mgr((m) => m.pip.renderRoot.querySelectorAll('.stale-tag').length);
  check('…and none is tagged stale for being quiet', stale === 0, `${stale} stale tags`);

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

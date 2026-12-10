// Verification driver: a VIEW COMING BACK (feature viewReturn; view-identity.js
// ViewReturn / planViewReturn, wired in split-manager.js _beginViewReturn). Two browser
// contexts on one tmux server, both with a fake native host:
//
//   A — the first app window (the primary view), at `/`;
//   B — a second app window, at `/?view=b2`.
//
// The page's view timings are shortened for the run (heartbeat 2 s, stale 8 s, tick 1 s;
// rewritten in the served modules for both pages alike) so a "kept in the background past
// the stale limit" takes seconds, not minutes. B is kept off screen as the iPhone app
// keeps a web view: hidden, then FROZEN (CDP Page.setWebLifecycleState — no timers, no
// tasks; its socket stays open and buffers), then thawed and shown.
//
// Checked:
//   • hello lists `viewReturn` (with `views`) and still says bridge 2;
//   • window still free: B frozen past the stale limit, nobody takes its window → shown
//     again, B stays exactly where it was;
//   • window taken: B frozen, A takes B's window once B has gone stale → shown again, B
//     moves to another window A does not show, and A keeps the window;
//   • in both, B's first heartbeat after the thaw comes after its check (B's beats and
//     checks are logged in the page), and that beat names the window B shows then;
//   • reconnect: B's sockets dropped (and held down) past the stale limit, A takes B's
//     window, B reconnects (visible all along) → B moves off, A keeps it, and no beat
//     went out before the check.
//
// BREAK=noreturn (no return is ever begun — visibility, reconnect and the heartbeat's own
// lapse check all removed — so the page beats as soon as its timers run, as before): the
// "taken" and "reconnect" checks must then fail.
// Run exactly like run.sh does, with DRIVER=verify-view-return.js.
const { chromium } = require('playwright');

const BASE = 'http://localhost:8090/';
const STALE = 8000;   // the shortened STALE_MS below
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 590000).unref();

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
  // A visibility the driver can set (a hidden kept web view, then shown again).
  window.__vis = 'visible';
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => window.__vis });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.__vis !== 'visible' });
};

// The timings, for every page alike.
const TIMINGS = {
  '**/js/view-identity.js': [
    ['export const BEAT_MS = 15000;', 'export const BEAT_MS = 2000;'],
    ['export const STALE_MS = 90000;', `export const STALE_MS = ${STALE};`],
  ],
  '**/js/split-manager.js': [['const VIEW_TICK_MS = 5000;', 'const VIEW_TICK_MS = 1000;']],
};
const BREAKS = {
  noreturn: {
    // As before viewReturn: the heartbeat goes on as soon as the timers run again.
    '**/js/view-identity.js': [['const begin = beating && !holding && claimLapsed(', 'const begin = false && claimLapsed(']],
    '**/js/split-manager.js': [
      ['if (step.begin) this._beginViewReturn({ probe: true });', ''],
      ["if (document.visibilityState === 'visible') { this._beginViewReturn(); wake();", "if (document.visibilityState === 'visible') { wake();"],
      ['if (reconnect) this._beginViewReturn();', ''],
    ],
  },
};

async function open(browser, { path = '', host = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, httpCredentials: { username: 'wt', password: 'wt' } });
  const cut = BREAKS[process.env.BREAK] || {};
  for (const pattern of Object.keys(TIMINGS)) {
    const reps = [...TIMINGS[pattern], ...(cut[pattern] || [])];
    await ctx.route(pattern, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of reps) {
        if (!body.includes(a)) console.log(`REWRITE did not apply: ${a}`);
        body = body.replace(a, b);
      }
      await route.fulfill({ response: res, body });
    });
  }
  if (host) await ctx.addInitScript(fakeHost, host);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(BASE + path);
  await page.waitForFunction(() => window.splitManager?.units?.[0]?.layout?.activeWindowId, null, { timeout: 15000 });
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp };
}

const view = (p) => p.evaluate(() => {
  const m = window.splitManager;
  return {
    wins: m.units.map((u) => u._targetWindowId || u.layout?.activeWindowId || null),
    sessions: m.units.map((u) => m.logicalSession(u)),
  };
});
const msgs = (p) => p.evaluate(() => window.__hostMsgs || []);
async function until(fn, pred, ms = 8000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await fn();
    if (pred(v)) return { ok: true, v };
    await sleep(250);
  }
  return { ok: false, v };
}
const go = (p, w) => p.evaluate((w) => window.splitManager.goToWindow(w.id, w.session), w);

// B's log of heartbeats and return checks, from now on.
const logBeats = (p) => p.evaluate(() => {
  const m = window.splitManager;
  window.__log = [];
  if (!m.__wrapped) {
    m.__wrapped = true;
    const beat = m._split.beat.bind(m._split);
    m._split.beat = (v, at, o) => { window.__log.push({ k: 'beat', t: Date.now(), w: v?.primaryWindowId ?? null }); return beat(v, at, o); };
    const run = m._runViewReturn.bind(m);
    m._runViewReturn = () => { window.__log.push({ k: 'check', t: Date.now() }); return run(); };
  }
});
// …the entries from `since` on (the page's clock is the driver's: one machine).
const log = (p, since = 0) => p.evaluate((since) => (window.__log || []).filter((e) => e.t >= since), since);
// The order a return must keep: a check, then (and only then) a beat naming `win`.
function beatOrder(entries, win) {
  const iCheck = entries.findIndex((e) => e.k === 'check');
  const iBeat = entries.findIndex((e) => e.k === 'beat');
  const firstBeat = entries[iBeat];
  return { ok: iCheck >= 0 && iBeat > iCheck && firstBeat.w === win, detail: JSON.stringify(entries.slice(0, 6)) };
}

const hide = (p) => p.evaluate(() => { window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
const show = (p) => p.evaluate(() => { window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
// Frozen: the page's script stops where it is (the debugger paused at the next thing it
// runs: a timer within a second) — no timers, no message handlers; the socket stays open
// and the browser buffers what arrives, as for a kept web view iOS has suspended.
const freeze = async (x) => { await x.cdp.send('Debugger.enable'); await x.cdp.send('Debugger.pause'); await sleep(1500); };
const thaw = async (x) => { await x.cdp.send('Debugger.resume'); await x.cdp.send('Debugger.disable'); };
// What B believes about the other views (for a failure's detail).
const trace = (p) => p.evaluate(() => {
  const m = window.splitManager;
  const st = m._split.store.state;
  return JSON.stringify({ others: [...m._otherViews], seen: [...m._viewBeats._seen], split: st.split && { at: st.split.at, w: st.split.primaryWindowId }, me: st['split@b2'] && { at: st['split@b2'].at, w: st['split@b2'].primaryWindowId }, now: Date.now(), checked: m._viewReturn.checked });
});
// A considers B gone (its heartbeat older than the stale limit): B's window is free to A.
const aSeesBGone = (A, id) => until(() => A.page.evaluate((id) => window.splitManager.inOtherView(id), id), (v) => v === false, STALE + 8000);
const aSeesB = (A, id) => until(() => A.page.evaluate((id) => window.splitManager.inOtherView(id), id), (v) => v === true, 8000);

async function main() {
  const browser = await chromium.launch();
  const A = await open(browser, { host: { focusView: true } });
  await sleep(1000);
  const B = await open(browser, { path: '?view=b2', host: { focusView: true } });
  await sleep(2500);

  const helloB = (await msgs(B.page)).find((m) => m.type === 'hello');
  check('hello lists viewReturn with views, still bridge 2',
    !!helloB && helloB.features.includes('views') && helloB.features.includes('viewReturn') && helloB.bridge === 2,
    JSON.stringify(helloB && { bridge: helloB.bridge, f: helloB.features }));

  // --- window still free → stays --------------------------------------------------
  let a = await view(A.page), b = await view(B.page);
  check('A and B start on different windows', !!b.wins[0] && b.wins[0] !== a.wins[0], `A ${a.wins} B ${b.wins}`);
  await aSeesB(A, b.wins[0]);
  await logBeats(B.page);
  await hide(B.page);
  await freeze(B);
  let r = await aSeesBGone(A, b.wins[0]);
  check('B frozen: A stops counting B after the stale limit', r.ok);
  await sleep(2000);
  let tBack = Date.now();
  await thaw(B);
  await show(B.page);
  await sleep(4000);
  let b2 = await view(B.page);
  check('window still free: B shown again stays exactly where it was', JSON.stringify(b2.wins) === JSON.stringify(b.wins), `was ${b.wins} now ${b2.wins}`);
  let ord = beatOrder(await log(B.page, tBack), b.wins[0]);
  check('…its first heartbeat after coming back follows the check', ord.ok, ord.detail);
  r = await aSeesB(A, b.wins[0]);
  check('…and A counts B (and its window) again', r.ok);

  // --- window taken → moves to its most recent free window ------------------------
  b = await view(B.page);
  const taken = { id: b.wins[0], session: b.sessions[0] };
  await logBeats(B.page);
  await hide(B.page);
  await freeze(B);
  r = await aSeesBGone(A, taken.id);
  check('B frozen again: its window is free to A after the stale limit', r.ok);
  await go(A.page, taken);
  r = await until(() => view(A.page), (v) => v.wins[0] === taken.id);
  check('A takes B\'s window', r.ok, JSON.stringify(r.v.wins));
  await sleep(1500);
  tBack = Date.now();
  await thaw(B);
  await show(B.page);
  r = await until(() => view(B.page), (v) => !!v.wins[0] && v.wins[0] !== taken.id, 8000);
  a = await view(A.page);
  check('window taken: B shown again moves off it', r.ok, `B ${r.v.wins} ${await trace(B.page)} A: ${await trace(A.page)}`);
  check('…to a window A does not show, and A keeps the window it took',
    !a.wins.includes(r.v.wins[0]) && a.wins[0] === taken.id, `A ${a.wins} B ${r.v.wins}`);
  await sleep(3000);
  b2 = await view(B.page);
  ord = beatOrder(await log(B.page, tBack), b2.wins[0]);
  check('…no heartbeat before the check; the first one names the window it moved to', ord.ok, ord.detail);
  r = await aSeesB(A, b2.wins[0]);
  const aStill = await A.page.evaluate((id) => window.splitManager.inOtherView(id), taken.id);
  check('…and A sees B on its new window, not on the one A took', r.ok && aStill === false, `taken still "elsewhere" in A: ${aStill}`);

  // --- reconnect (visible all along) ----------------------------------------------
  b = await view(B.page);
  const taken2 = { id: b.wins[0], session: b.sessions[0] };
  await logBeats(B.page);
  // Drop every socket of B and hold the reconnect back.
  await B.page.evaluate(() => {
    for (const u of window.splitManager.units) {
      u.__connect = u.connect;
      u.connect = () => {};
      try { u.ws.close(); } catch { /* closed */ }
    }
  });
  const tDown = Date.now() + 200;
  r = await aSeesBGone(A, taken2.id);
  check('B disconnected: its window is free to A after the stale limit', r.ok);
  await go(A.page, taken2);
  r = await until(() => view(A.page), (v) => v.wins[0] === taken2.id);
  check('A takes B\'s window', r.ok, JSON.stringify(r.v.wins));
  await sleep(1500);
  const beatsWhileDown = (await log(B.page, tDown)).filter((e) => e.k === 'beat').length;
  tBack = Date.now();
  await B.page.evaluate(() => {
    for (const u of window.splitManager.units) { u.connect = u.__connect; u.reconnectNow(); }
  });
  r = await until(() => view(B.page), (v) => !!v.wins[0] && v.wins[0] !== taken2.id, 10000);
  a = await view(A.page);
  check('reconnect: B moves off the window A took', r.ok, `B ${r.v.wins} ${await trace(B.page)} A: ${await trace(A.page)}`);
  check('…A keeps it', a.wins[0] === taken2.id && !a.wins.includes(r.v.wins[0]), `A ${a.wins} B ${r.v.wins}`);
  await sleep(3000);
  b2 = await view(B.page);
  ord = beatOrder(await log(B.page, tBack), b2.wins[0]);
  check('…no heartbeat while down, none before the check, the first one names the new window',
    beatsWhileDown === 0 && ord.ok, `while down ${beatsWhileDown}; ${ord.detail}`);

  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed${process.env.BREAK ? ` (BREAK=${process.env.BREAK})` : ''}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.log('FAIL  driver crashed:', e); process.exit(2); });

// Verification driver: views that are OFF SCREEN hold nothing, and a pick of a window
// another view shows TRADES windows (features viewAway and viewSwap; view-identity.js
// sectionAway / planViewSwap, wired in split-manager.js setAway, markViewsAway,
// _swapWithView, _swapOnTmuxSwitch). Two browser contexts on one tmux server, both with
// a fake native host:
//
//   A — the first app window (the primary view), at `/`;
//   B — a second app window, at `/?view=b2`.
//
// View timings are shortened (heartbeat 2 s, stale 8 s, tick 1 s) so that "at once" can be
// told apart from "after the stale limit".
//
// Checked:
//   • hello lists viewAway and viewSwap, and the commands setAway and viewsAway (bridge 2);
//   • swap A→B (a pick, goToWindow: the windows list, recents, Exposé): A shows B's window,
//     B shows the one A showed, no focusView posted, no notice; the store says the same;
//   • swap B→A through the Last used pick (selectLastUsed);
//   • swap through a dropped tab (moveWindowTo);
//   • swap when tmux itself moves B onto A's window (a prefix key in B's terminal): A gets
//     the window B was on; the console moving the base session onto B's window: A shows
//     it too and B is not disturbed (the primary view shares windows);
//   • setAway(true) on B: A sees B's window free within 1.5 s; A takes it (no swap: B
//     keeps its section's window until it comes back); setAway(false): B moves off to a
//     window A does not show, A keeps it;
//   • setAway then back with the window still free: B stays exactly where it was;
//   • viewsAway(['b2']) from A while B is frozen (suspended, cannot say it itself): free
//     at once; A takes it; B thawed (no command) moves off by itself;
//   • B's page closed (pagehide): its windows free within 2 s, not after the stale limit;
//   • the whole time, sampled from tmux every 150 ms: no window claimed by two views at
//     once (live, not away).
//
// BREAK=noswap (no view can be traded with) and BREAK=noaway (away ignored): the driver
// must then fail. Run exactly like run.sh does, with DRIVER=verify-view-swap.js.
const { chromium } = require('playwright');
const { execFile, execFileSync } = require('child_process');
const { stateOption } = require('./state-option.js');

const BASE = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const STALE = 8000;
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
};

const TIMINGS = {
  '**/js/view-identity.js': [
    ['export const BEAT_MS = 15000;', 'export const BEAT_MS = 2000;'],
    ['export const STALE_MS = 90000;', `export const STALE_MS = ${STALE};`],
  ],
  '**/js/split-manager.js': [['const VIEW_TICK_MS = 5000;', 'const VIEW_TICK_MS = 1000;']],
};
const BREAKS = {
  noswap: { '**/js/view-identity.js': [['return view === null || !!sec[SWAPS_FIELD];', 'return false;']] },
  noaway: { '**/js/view-identity.js': [['return away > 0 && away >= (Number(sec && sec.at) || 0);', 'return false;']] },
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
    live: m.units.map((u) => u.layout?.activeWindowId || null),
    sessions: m.units.map((u) => m.logicalSession(u)),
    base: m.units[0].layout?.sessionName || '',
  };
});
const msgs = (p) => p.evaluate(() => window.__hostMsgs || []);
const notice = (p) => p.evaluate(() => document.querySelector('tmuxtogo-toolbar')?.notice || '');
const cmd = (p, name, arg) => p.evaluate(([n, a]) => window.tmuxToGoHost.command(n, a), [name, arg]);
const inOther = (p, id) => p.evaluate((id) => window.splitManager.inOtherView(id), id);
const go = (p, w) => p.evaluate((w) => window.splitManager.goToWindow(w.id, w.session), w);
async function until(fn, pred, ms = 8000, every = 150) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await fn();
    if (pred(v)) return { ok: true, v, ms: Date.now() - t0 };
    await sleep(every);
  }
  return { ok: false, v, ms: Date.now() - t0 };
}
const freeze = async (x) => { await x.cdp.send('Debugger.enable'); await x.cdp.send('Debugger.pause'); await sleep(1500); };
const thaw = async (x) => { await x.cdp.send('Debugger.resume'); await x.cdp.send('Debugger.disable'); };
// Both pages settled: each shows (live, not in flight) the window it claims.
const settled = async () => {
  const a = await view(A.page), b = await view(B.page);
  return { a, b, ok: a.wins[0] === a.live[0] && b.wins[0] === b.live[0] && a.wins[0] !== b.wins[0] };
};
let A, B;

// ---- the store sampler: tmux's own copy, every 150 ms --------------------------------
let sampling = true;
let samples = 0;
let unreadable = 0;
const doubles = [];
// While the console has moved the base session onto B's window, the primary view shares
// it with B by design (the primary view is never refused a window): not a double claim —
// for that window, between the console's move and the store's next word on the primary.
const shared = [];
// What the driver did and when, to place a double claim (if any) among the steps.
const marks = [];
const mark = (label) => marks.push({ t: Date.now(), label });
const ROUNDS = Number(process.env.ROUNDS) || 4;
const tmuxState = () => new Promise((res) => {
  execFile('tmux', ['-S', SOCK, 'show-options', '-gqv', stateOption({ hosted: true })], (e, out) => res(e ? '' : out));
});
async function storeUntil(pred, ms = 6000) {
  const t0 = Date.now();
  let v = {};
  while (Date.now() - t0 < ms) {
    try { v = JSON.parse((await tmuxState()).trim() || '{}'); } catch { v = {}; }
    if (pred(v)) return { ok: true, v, ms: Date.now() - t0 };
    await sleep(100);
  }
  return { ok: false, v, ms: Date.now() - t0 };
}
const bare = (id) => (typeof id === 'string' ? id.replace(/^tmux:/, '') : id);
function claims(blob, now) {
  const by = new Map();
  for (const name of Object.keys(blob || {})) {
    if (name !== 'split' && !name.startsWith('split@')) continue;
    const s = blob[name];
    if (!s || typeof s !== 'object') continue;
    const at = Number(s.at) || 0;
    const away = Number(s.away) || 0;
    if (away > 0 && away >= at) continue;          // away: holds nothing
    if (at && now - at > STALE + 1500) continue;    // stale: holds nothing
    // Stored as item refs ('tmux:@N', item 106); compared bare.
    const ids = [s.primaryWindowId, ...(Array.isArray(s.regions) ? s.regions.map((r) => r && r.windowId) : [])].filter(Boolean).map(bare);
    for (const id of new Set(ids)) by.set(id, [...(by.get(id) || []), name]);
  }
  return [...by].filter(([, names]) => names.length > 1);
}
async function sampler() {
  while (sampling) {
    const raw = (await tmuxState()).trim();
    if (raw) {
      let blob = null;
      try { blob = JSON.parse(raw); } catch { unreadable += 1; }
      if (blob) {
        samples += 1;
        const d = claims(blob, Date.now());
        if (d.length) doubles.push({ t: Date.now(), d });
      }
    }
    await sleep(150);
  }
}

async function main() {
  const browser = await chromium.launch();
  A = await open(browser, { host: { focusView: true } });
  await sleep(1000);
  B = await open(browser, { path: '?view=b2', host: { focusView: true } });
  await sleep(3000);
  const sampling$ = sampler();

  const helloB = (await msgs(B.page)).find((m) => m.type === 'hello');
  check('hello lists viewAway and viewSwap, setAway and viewsAway, still bridge 2',
    !!helloB && helloB.bridge === 2 && ['views', 'viewReturn', 'viewAway', 'viewSwap'].every((f) => helloB.features.includes(f))
      && ['setAway', 'viewsAway'].every((c) => helloB.commands.includes(c)),
    JSON.stringify(helloB && { f: helloB.features, c: helloB.commands.slice(-4) }));

  // --- the trades, ROUNDS times over (a race shows up in some rounds only) ----------
  let s0 = await until(settled, (v) => v.ok, 8000);
  let a = s0.v.a, b = s0.v.b, r;
  check('A and B start on different windows', s0.ok, `A ${a.wins} B ${b.wins}`);
  for (let round = 1; round <= ROUNDS; round++) {
    const tag = ROUNDS > 1 ? ` [round ${round}]` : '';
    await sleep(1000);
    s0 = await until(settled, (v) => v.ok, 8000);
    a = s0.v.a; b = s0.v.b;

    // swap A→B: a pick
    mark(`round ${round}: A picks B's window ${b.wins[0]} (A on ${a.wins[0]})`);
    const nA = (await msgs(A.page)).length;
    await go(A.page, { id: b.wins[0], session: b.sessions[0] });
    r = await until(async () => [await view(A.page), await view(B.page)],
      ([x, y]) => x.live[0] === b.wins[0] && y.live[0] === a.wins[0], 6000);
    check(`swap A→B (a pick): A shows B's window, B shows the one A showed${tag}`, r.ok,
      `${r.ms} ms; A ${r.v[0].live} B ${r.v[1].live} (were A ${a.wins} B ${b.wins})`);
    const sentA = (await msgs(A.page)).slice(nA).filter((m) => m.type === 'focusView');
    check(`…no focusView posted and no "Shown in another view" notice${tag}`, sentA.length === 0 && !/another view/i.test(await notice(A.page)),
      `${JSON.stringify(sentA)} "${await notice(A.page)}"`);
    const st = await storeUntil((x) => bare(x.split?.primaryWindowId) === b.wins[0] && bare(x['split@b2']?.primaryWindowId) === a.wins[0], 4000);
    check(`…and the store says the same${tag}`, st.ok, JSON.stringify({ A: st.v.split?.primaryWindowId, B: st.v['split@b2']?.primaryWindowId }));

    // swap B→A: the Last used pick
    await sleep(1000);
    s0 = await until(settled, (v) => v.ok, 6000);
    a = s0.v.a; b = s0.v.b;
    mark(`round ${round}: B picks A's window ${a.wins[0]} (Last used; B on ${b.wins[0]})`);
    await B.page.evaluate(([id, ses]) => window.splitManager.selectLastUsed(id, ses), [a.wins[0], a.sessions[0]]);
    r = await until(async () => [await view(A.page), await view(B.page)],
      ([x, y]) => y.live[0] === a.wins[0] && x.live[0] === b.wins[0], 6000);
    check(`swap B→A (the Last used pick): both directions${tag}`, r.ok, `A ${r.v[0].live} B ${r.v[1].live} (were A ${a.wins} B ${b.wins})`);

    // swap through a dropped tab
    await sleep(1000);
    s0 = await until(settled, (v) => v.ok, 6000);
    a = s0.v.a; b = s0.v.b;
    mark(`round ${round}: a tab of B's window ${b.wins[0]} dropped on A (A on ${a.wins[0]})`);
    await A.page.evaluate(([id, ses]) => window.splitManager.moveWindowTo(window.splitManager.focusedUnit, id, ses), [b.wins[0], b.sessions[0]]);
    r = await until(async () => [await view(A.page), await view(B.page)],
      ([x, y]) => x.live[0] === b.wins[0] && y.live[0] === a.wins[0], 6000);
    check(`swap through a tab dropped on the view (moveWindowTo)${tag}`, r.ok, `A ${r.v[0].live} B ${r.v[1].live} (were A ${a.wins} B ${b.wins})`);

    // A prefix key in B's own terminal (its grouped session): B moves onto A's window, and
    // A (the app's first window) takes the one B was on.
    await sleep(3500);   // past the page's own last move
    s0 = await until(settled, (v) => v.ok, 6000);
    a = s0.v.a; b = s0.v.b;
    mark(`round ${round}: tmux moves B onto A's window ${a.wins[0]} (B on ${b.wins[0]})`);
    try { execFileSync('tmux', ['-S', SOCK, 'select-window', '-t', `web-v-b2:${a.wins[0]}`]); } catch (e) { console.log('select-window:', String(e).slice(0, 200)); }
    r = await until(async () => [await view(A.page), await view(B.page)],
      ([x, y]) => y.live[0] === a.wins[0] && x.live[0] === b.wins[0], 8000);
    check(`tmux moves B onto A's window: A takes the window B was on${tag}`, r.ok, `A ${r.v[0].live} B ${r.v[1].live} (were A ${a.wins} B ${b.wins})`);

    // The base session moved by someone else (the ssh console, a desktop browser) onto B's
    // window: the primary view shares it (by design: the primary view is never refused a
    // window), and B is not disturbed. The sharing lasts from the console's move until the
    // STORE says the primary view is on a window of its own again (not a fixed delay).
    await sleep(3500);
    s0 = await until(settled, (v) => v.ok, 6000);
    a = s0.v.a; b = s0.v.b;
    const span = { from: Date.now(), to: Infinity, win: b.wins[0] };
    shared.push(span);
    mark(`round ${round}: the console moves the base session onto B's window ${b.wins[0]}`);
    try { execFileSync('tmux', ['-S', SOCK, 'select-window', '-t', `${a.base}:${b.wins[0]}`]); } catch (e) { console.log('select-window:', String(e).slice(0, 200)); }
    r = await until(() => view(A.page), (x) => x.live[0] === b.wins[0], 6000);
    await sleep(2500);
    const bStill = await view(B.page);
    check(`the console moves the base session onto B's window: A shows it, B is not disturbed${tag}`, r.ok && bStill.live[0] === b.wins[0],
      `A ${r.v.live} B ${bStill.live}`);
    // Put A back on a window of its own for what follows.
    const free = await A.page.evaluate((avoid) => {
      const m = window.splitManager;
      const w = (m.units[0].layout?.allWindows || []).find((x) => !avoid.includes(x.id));
      return w ? { id: w.id, session: w.session } : null;
    }, [b.wins[0]]);
    mark(`round ${round}: the console moves the base session back, onto ${free.id}`);
    try { execFileSync('tmux', ['-S', SOCK, 'select-window', '-t', `${a.base}:${free.id}`]); } catch { /* checked below */ }
    await until(() => view(A.page), (x) => x.live[0] === free.id, 6000);
    const back = await storeUntil((x) => bare(x.split?.primaryWindowId) === free.id, 8000);
    span.to = Date.now();
    mark(`round ${round}: the store has the primary view on ${free.id} again`);
    check(`…and the store has the primary view on a window of its own again${tag}`, back.ok, `${back.ms} ms; ${back.v.split?.primaryWindowId}`);
  }

  // --- away: setAway(true), take, back → moves off ---------------------------------
  await sleep(1000);
  s0 = await until(settled, (v) => v.ok, 6000);
  a = s0.v.a; b = s0.v.b;
  check('A counts B\'s window before', await inOther(A.page, b.wins[0]) === true);
  await cmd(B.page, 'setAway', true);
  r = await until(() => inOther(A.page, b.wins[0]), (v) => v === false, STALE);
  check('setAway(true): A sees B\'s window free at once (not after the stale limit)', r.ok && r.ms < 1500, `${r.ms} ms`);
  await go(A.page, { id: b.wins[0], session: b.sessions[0] });
  r = await until(() => view(A.page), (v) => v.live[0] === b.wins[0], 5000);
  const bAway = await view(B.page);
  check('…A takes it (no trade with a view that is away)', r.ok && bAway.wins[0] === b.wins[0], `A ${r.v.live} B ${bAway.wins}`);
  await sleep(1000);
  await cmd(B.page, 'setAway', false);
  r = await until(() => view(B.page), (v) => !!v.live[0] && v.live[0] !== b.wins[0] && v.wins[0] === v.live[0], 8000);
  a = await view(A.page);
  check('setAway(false) with the window taken: B moves off, to one A does not show; A keeps it',
    r.ok && a.live[0] === b.wins[0] && !a.wins.includes(r.v.live[0]), `B ${r.v.live} A ${a.live}`);
  r = await until(() => inOther(A.page, r.v.live[0]), (v) => v === true, 6000);
  check('…and A counts B on its new window', r.ok);

  // --- away and back, window free → stays -----------------------------------------
  await sleep(1000);
  b = await view(B.page);
  await cmd(B.page, 'setAway', true);
  await until(() => inOther(A.page, b.wins[0]), (v) => v === false, 3000);
  await sleep(1500);
  await cmd(B.page, 'setAway', false);
  await sleep(4000);
  const b2 = await view(B.page);
  check('setAway and back with the window still free: B stays where it was', JSON.stringify(b2.wins) === JSON.stringify(b.wins), `was ${b.wins} now ${b2.wins}`);
  r = await until(() => inOther(A.page, b.wins[0]), (v) => v === true, 6000);
  check('…and holds it again', r.ok);

  // --- viewsAway from the visible window while B is suspended -----------------------
  b = await view(B.page);
  await freeze(B);
  const ok = await cmd(A.page, 'viewsAway', ['b2']);
  r = await until(() => inOther(A.page, b.wins[0]), (v) => v === false, STALE);
  check('viewsAway([b2]) from A with B suspended: B\'s window free at once', ok === true && r.ok && r.ms < 1500, `${ok} ${r.ms} ms`);
  await go(A.page, { id: b.wins[0], session: b.sessions[0] });
  r = await until(() => view(A.page), (v) => v.live[0] === b.wins[0], 5000);
  check('…A takes it', r.ok, `A ${r.v.live}`);
  await sleep(1000);
  await thaw(B);
  r = await until(() => view(B.page), (v) => !!v.live[0] && v.live[0] !== b.wins[0] && v.wins[0] === v.live[0], 10000);
  a = await view(A.page);
  check('B resumes (nothing said): it moves off the window A took; A keeps it',
    r.ok && a.live[0] === b.wins[0] && !a.wins.includes(r.v.live[0]), `B ${r.v.live} A ${a.live}`);

  // --- B's page closed --------------------------------------------------------------
  await sleep(3000);
  b = await view(B.page);
  r = await until(() => inOther(A.page, b.wins[0]), (v) => v === true, 6000);
  await B.page.goto('about:blank');
  r = await until(() => A.page.evaluate((ids) => ids.filter((id) => window.splitManager.inOtherView(id)), b.wins), (v) => v.length === 0, STALE + 4000);
  check('B\'s page closed (pagehide): its windows free within 2 s', r.ok && r.ms < 2000, `${r.ms} ms`);

  sampling = false;
  await sampling$;
  const excused = (x) => x.d.every(([id, names]) => names.includes('split')
    && shared.some((sp) => sp.win === id && x.t >= sp.from && x.t <= sp.to));
  const real = doubles.filter((x) => !excused(x));
  for (const x of real.slice(0, 5)) {
    const before = marks.filter((m) => m.t <= x.t).slice(-2).map((m) => `${m.label} (${x.t - m.t} ms before)`);
    console.log(`DOUBLE at ${x.t}: ${JSON.stringify(x.d)} — after: ${before.join(' | ')}`);
  }
  check(`no window claimed by two views at any sampled instant (${samples} samples)`, real.length === 0 && samples > 100,
    `${unreadable} unreadable; ${doubles.length - real.length} while the console shared one; ${JSON.stringify(real.slice(0, 3))}`);

  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed${process.env.BREAK ? ` (BREAK=${process.env.BREAK})` : ''}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.log('FAIL  driver crashed:', e); process.exit(2); });

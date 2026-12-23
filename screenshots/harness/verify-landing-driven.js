// Verification driver: every landing ends under the host's DRIVEN reconnect, also when the page
// is hidden for part of it (tmuxtogo-ios item 319; landing-state.js; user's phone, 2026-12-21:
// the app's landing cover stayed over a live terminal for minutes after a background/foreground,
// because state.landing never went back to false).
//
// A fake native host (driven: true, feature landing) records every state the page posts. The view
// is on another session's window (the base session is `dev`, the view on `scratch`, as the phone's
// `services` / `claude-editors`). Then the phone's sequence, one case at a time:
//   • the app goes to the background: the page is hidden (no animation frames run: WebKit draws
//     nothing for a page off screen) and told setAway(true); the socket dies meanwhile;
//   • the app comes back: visible, setAway(false), the close is reported, and the app's ladder
//     reopens the socket with reconnect(runId) — in one case while the page is hidden again (the
//     phone went back to the background for a moment, as at 01:19:57.898 in the log);
//   • then visible again, and nothing else happens: no Ping, no layout, no person.
// And the case the phone hit (01:19:58, then for good): the reconnect's hop cut short by a dying
// socket after a second layout of the parking spot, the screen held; then the next reconnect.
// Before the fix the second parked layout made the base session the view to return to (the
// primary's hop had no guard), the next connect did not move, and the screen held by the dead
// socket was never shown: landing true and the terminal hidden for good, on the wrong session.
// The cut-short cases strip the reconnect's landing from its init message (a server that does not
// know it): attached straight on scratch, a reconnect no longer parks or holds at all, which each
// cycle checks it asked for.
// Each case asserts state.landing returns to false with no further event of any kind (the design's
// "it always ends", by events only), that the terminal is shown, and where the view ends.
// Run exactly like run.sh does, with DRIVER=verify-landing-driven.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const tmux = (...a) => execFileSync('tmux', ['-S', '/tmp/wt.sock', ...a], { encoding: 'utf8' }).trim();

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 400000).unref();

// The host, and a page that can be hidden: animation frames wait while hidden (as in a web view
// off screen) and run when it shows again; visibilityState follows.
const fakeHost = () => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ t: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  window.__tmuxToGoHostInit = { v: 1, driven: true, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, proseText: true } };
  window.__hidden = false;
  // A tap on the page's sockets: `window.__tap(ws, ev, deliver)` sees every message and
  // delivers it (or not, or twice). Off unless a case sets it.
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    set onmessage(f) {
      const ws = this;
      super.onmessage = f && ((ev) => (window.__tap ? window.__tap(ws, ev, f) : f.call(ws, ev)));
    }
    get onmessage() { return super.onmessage; }
    // `window.__stripLand`: the init message goes without its landing (LandSession, Window),
    // as to a server that does not know them: the attach parks on the base session and the
    // ordinary landing hops (the only way a reconnect is held since the attach lands directly).
    // `window.__inits` records each socket's init message.
    send(data) {
      if (typeof data === 'string' && data.startsWith('{"AuthToken"')) {
        const m = JSON.parse(data);
        (window.__inits ||= []).push(m);
        if (window.__stripLand) { delete m.LandSession; delete m.Window; delete m.WindowSession; data = JSON.stringify(m); }
      }
      return super.send(data);
    }
  };
  const rafReal = window.requestAnimationFrame.bind(window);
  const cafReal = window.cancelAnimationFrame.bind(window);
  let seq = 0;
  const parked = new Map();
  window.requestAnimationFrame = (f) => {
    if (!window.__hidden) return rafReal(f);
    seq += 1; const id = -seq; parked.set(id, f); return id;
  };
  window.cancelAnimationFrame = (id) => { if (id < 0) parked.delete(id); else cafReal(id); };
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__hidden ? 'hidden' : 'visible') });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
  window.__setHidden = (h) => {
    window.__hidden = h;
    document.dispatchEvent(new Event('visibilitychange'));
    if (!h) { const fs = [...parked.values()]; parked.clear(); rafReal((t) => { for (const f of fs) f(t); }); }
  };
};

const lastState = (page) => page.evaluate(() => {
  const s = (window.__hostMsgs || []).filter((x) => x.m.type === 'state').pop();
  return s ? { landing: s.m.state.landing, shown: s.m.state.shownWindow } : null;
});
// What the unit says, for the log when a case fails.
const why = (page) => page.evaluate(() => {
  const u = window.splitManager.units[0];
  const l = u.layout || {};
  return {
    ls: { active: u._ls.active, phase: u._ls.phase, goal: u._ls.goal },
    held: u._land.hidden, dataLanding: u.terminalEl?.dataset?.landing || null,
    proseBusy: !!u.prose?.busy, viewReturn: window.splitManager._viewReturn.holding,
    returnTo: u._returnTo, parked: u._parkedWindowId, target: u._targetWindowId, targetSession: u._targetSession,
    active: l.activeWindowId, session: l.sessionBase || l.sessionName, ws: u.ws?.readyState,
  };
});
const host = (page, cmd, arg) => page.evaluate(([c, a]) => window.tmuxToGoHost.command(c, a), [cmd, arg]);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 457, height: 678 } });
  await ctx.addInitScript(fakeHost);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.splitManager?.units?.[0]?.layout, null, { timeout: 20000 });
  await sleep(1500);
  const hello = await page.evaluate(() => (window.__hostMsgs.find((x) => x.m.type === 'hello') || {}).m);
  check('hello is driven and lists the feature landing', hello?.driven === true && !!hello?.features?.includes('landing'));

  const dir = await page.evaluate(() => (window.splitManager.units[0].layout.allWindows || []).map((w) => ({ id: w.id, session: w.session, name: w.name })));
  const target = dir.find((w) => w.session === 'scratch' && w.name === 'state') || dir.find((w) => w.session === 'scratch');
  if (!target) { console.log('FAIL  harness: no scratch window staged'); process.exit(1); }
  await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [target.id, target.session]);
  await page.waitForFunction(([id]) => window.splitManager.units[0].layout?.activeWindowId === id, [target.id], { timeout: 10000 });
  await sleep(1500);
  const before = await lastState(page);
  check('settled on the target first: landing false', before?.landing === false && before.shown === target.id, JSON.stringify(before));

  let run = 0;
  // One background and return. `hiddenReconnect`: the ladder's reconnect runs while the page is
  // hidden again; `wakeFirst`: the app's foreground reaches the page before the close does.
  async function cycle(name, { hiddenReconnect = false, wakeFirst = true } = {}) {
    await page.evaluate(() => window.__setHidden(true));
    await host(page, 'setAway', true);
    if (!wakeFirst) await page.evaluate(() => window.splitManager.units[0].ws.close());
    await sleep(300);
    await page.evaluate(() => window.__setHidden(false));
    await host(page, 'setAway', false);
    if (wakeFirst) await page.evaluate(() => window.splitManager.units[0].ws.close());
    await page.waitForFunction(() => window.__hostMsgs.some((x) => x.m.type === 'state' && x.m.state.landing === true
      && x.t > (window.__mark || 0)), null, { timeout: 5000 }).catch(() => {});
    if (hiddenReconnect) { await page.evaluate(() => window.__setHidden(true)); await host(page, 'setAway', true); }
    run += 1;
    const id = `r${run}`;
    const inits = await page.evaluate(() => (window.__inits || []).length);
    await page.evaluate((r) => window.tmuxToGoHost.reconnect(r, 10000), id);
    await page.waitForFunction((r) => window.__hostMsgs.some((x) => x.m.type === 'reconnectResult' && x.m.runId === r), id, { timeout: 12000 }).catch(() => {});
    // The reconnect asked to be attached on its session (the primary: the session only, never
    // a window), so nothing parks on the base session on the way.
    const init = await page.evaluate((n) => (window.__inits || [])[n] || null, inits);
    check(`${name}: the reconnect asks to attach on scratch, no window`, init?.LandSession === 'scratch' && !init.Window, JSON.stringify(init));
    // Let the reconnect's hop land while (maybe) hidden, then show the page.
    await sleep(2500);
    if (hiddenReconnect) { await page.evaluate(() => window.__setHidden(false)); await host(page, 'setAway', false); }
    // Nothing else happens from here: the landing must end by itself.
    await page.waitForFunction(() => {
      const s = (window.__hostMsgs || []).filter((x) => x.m.type === 'state').pop();
      return s && s.m.state.landing === false;
    }, null, { timeout: 6000 }).catch(() => {});
    const st = await lastState(page);
    const where = await page.evaluate(() => { const l = window.splitManager.units[0].layout; return { w: l.activeWindowId, s: l.sessionBase || l.sessionName }; });
    check(`${name}: landing ends (false) with no further event`, st?.landing === false, `${JSON.stringify(st)} ${JSON.stringify(await why(page))}`);
    check(`${name}: the view is back on the window it left`, where.w === target.id && where.s === 'scratch', JSON.stringify(where));
  }

  // The phone's 01:19:58 run, cut short: the reconnect's first layout (parked on the base session,
  // the hop sent, the screen held), then (`twice`) another layout of the parking spot, then the
  // socket dies before the hop's layout. `between` runs before the next reconnect. That landing
  // must end, with the terminal shown, on `expect` (session, window).
  async function cutShort(name, { twice = true, between = null, expect = { s: 'scratch', w: target.id } } = {}) {
    await page.evaluate((twice) => {
      window.__stripLand = true;
      window.__cut = { seen: 0, twice };
      window.__tap = (ws, ev, f) => {
        const c = window.__cut;
        if (c.dead) return;
        if (typeof ev.data === 'string' && ev.data[0] === '7' && !c.seen) {
          c.seen = 1;
          f.call(ws, ev);
          if (c.twice) f.call(ws, ev);   // a second layout of the parking spot
          c.dead = true;
          setTimeout(() => ws.close(), 0);
          return;
        }
        f.call(ws, ev);
      };
    }, twice);
    await page.evaluate(() => window.splitManager.units[0].ws.close());
    run += 1;
    await page.evaluate((r) => window.tmuxToGoHost.reconnect(r, 10000), `r${run}`);
    await page.waitForFunction(() => window.__cut.dead && window.splitManager.units[0].ws?.readyState !== 1, null, { timeout: 12000 }).catch(() => {});
    await sleep(500);
    const held = await page.evaluate(() => window.splitManager.units[0]._land.hidden);
    check(`${name}: the socket died with the screen held`, held === true, String(held));
    await page.evaluate(() => { window.__tap = null; window.__stripLand = false; });
    if (between) await between();
    run += 1;
    const id = `r${run}`;
    await page.evaluate((r) => window.tmuxToGoHost.reconnect(r, 10000), id);
    await page.waitForFunction((r) => window.__hostMsgs.some((x) => x.m.type === 'reconnectResult' && x.m.runId === r), id, { timeout: 12000 }).catch(() => {});
    await page.waitForFunction(() => {
      const s = (window.__hostMsgs || []).filter((x) => x.m.type === 'state').pop();
      return s && s.m.state.landing === false;
    }, null, { timeout: 6000 }).catch(() => {});
    await sleep(500);
    const st = await lastState(page);
    const where = await page.evaluate(() => { const l = window.splitManager.units[0].layout; return { w: l.activeWindowId, s: l.sessionBase || l.sessionName }; });
    const shown = await page.evaluate(() => getComputedStyle(window.splitManager.units[0].terminalEl).visibility);
    check(`${name}: landing ends (false) with no further event`, st?.landing === false, `${JSON.stringify(st)} ${JSON.stringify(await why(page))}`);
    check(`${name}: the terminal is shown`, shown === 'visible', shown);
    check(`${name}: it ends on ${expect.s}${expect.w ? ' ' + expect.w : ''}`, where.s === expect.s && (!expect.w || where.w === expect.w), JSON.stringify(where));
  }

  await cutShort('a hop cut short by a dying socket, then the next reconnect');
  await cycle('reconnect while shown', {});
  await cycle('reconnect while hidden again (the phone at 01:19:57)', { hiddenReconnect: true });
  await cycle('close seen before the foreground, reconnect while shown', { wakeFirst: false });
  await cycle('a second reconnect while hidden', { hiddenReconnect: true, wakeFirst: false });
  // Last (it kills the view's session): held when the socket died, and the next connect has
  // nowhere to move (the session went meanwhile): the screen held by the dead socket shows.
  await cutShort('a held screen whose next connect does not move', {
    twice: false, between: async () => tmux('kill-session', '-t', 'scratch'), expect: { s: 'dev', w: null },
  });

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

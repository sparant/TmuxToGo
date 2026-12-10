// Verification driver for the page's own recovery (resources/js/page-recovery.js).
//
// With nothing driving the page, ONE bounded back-off recovers every socket: attempt 1 at
// once on a close, then waits of 1, 2, 4, 8, 16, 30, 30 s (capped by the server's
// --reconnect-time, 10 s in this rig), eight attempts, then "Gave up — Reconnect now". The
// page keeps no per-socket timer and no wake burst. Hidden and offline pause it; visible,
// online and the user's Reconnect now restart it at attempt 1. A mute socket is reopened by
// itself. Keys typed while down are kept and sent once.
//
// What this checks, on the real page against a real server, with WebSocket gated to a dead
// port while the "server" is down (as verify-reconnect-status.js does):
//   1. a close: attempt 1 at once, then the waits in order (read from the page's recovery
//      state, not by sleeping), at most one recovery timer armed at any moment
//   2. give-up at attempt 8: no timer armed, the spinner red, the menu says "Gave up"
//   3. Reconnect now (the menu button) recovers
//   4. offline pauses (no attempt, no timer) and online restarts at attempt 1
//   5. hidden pauses and visible restarts at attempt 1
//   6. a mute socket is reopened with nobody pressing anything
//   7. keys typed while down arrive once
//
// Run like run.sh does, with DRIVER=verify-page-recovery.js (default --reconnect-time 10).
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
let ctx;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// Gate WebSocket (new sockets go to a dead port while __serverDown) and instrument setTimeout
// so the recovery's own timers can be counted: a timer is "the recovery's" when its creator's
// stack names split-manager.js's _startRecovery (the arm effect). Timers made by anything
// named onclose / _retry are counted too and must stay at zero.
function installGate() {
  window.__serverDown = false;
  const W = window.WebSocket;
  function Gate(url, protocols) {
    const u = window.__serverDown ? 'ws://127.0.0.1:9/' : url;
    return protocols === undefined ? new W(u) : new W(u, protocols);
  }
  Gate.prototype = W.prototype;
  Object.setPrototypeOf(Gate, W);
  window.WebSocket = Gate;

  const st = window.setTimeout.bind(window);
  const ct = window.clearTimeout.bind(window);
  const live = new Map();
  window.__recTimersMax = 0;
  window.__strayTimers = 0;
  window.setTimeout = function (fn, ms, ...rest) {
    const stack = new Error().stack || '';
    const mine = /_startRecovery|arm \(|arm@|page-recovery/.test(stack) && /split-manager/.test(stack);
    if (/onclose|_retryBurst|_retryDelay|noteWake|noteOnline/.test(stack) && !mine) window.__strayTimers++;
    const id = st(function () { live.delete(id); return fn.apply(this, arguments); }, ms, ...rest);
    if (mine) {
      live.set(id, ms);
      window.__recTimersMax = Math.max(window.__recTimersMax, live.size);
    }
    return id;
  };
  window.clearTimeout = function (id) { live.delete(id); return ct(id); };
  window.__recTimersLive = () => live.size;
}

const units = () => page.evaluate(() => window.tmuxtogo.manager.units.map((u) => u.isConnected()));
const allConnected = async () => (await units()).every(Boolean);
const rec = () => page.evaluate(() => window.tmuxtogo.manager._recovery.state());
async function waitFor(pred, ms, every = 50) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await pred()) return Date.now() - t0;
    await sleep(every);
  }
  return null;
}
const spinClass = () => page.evaluate(() => {
  const s = document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelector('.spin');
  return s.className.replace(/\bspin\b|\bopen\b/g, '').trim();
});
const dropAll = () => page.evaluate(() => {
  window.__serverDown = true;
  for (const u of window.tmuxtogo.manager.units) u.ws.close();
});
const serverUp = () => page.evaluate(() => { window.__serverDown = false; });
async function menuDetail() {
  return page.evaluate(() => {
    const d = document.querySelector('tmuxtogo-toolbar')._linkDetail();
    return d.head + ' | ' + d.body;
  });
}
async function pressReconnectNow() {
  await page.evaluate(async () => {
    const el = document.querySelector('tmuxtogo-toolbar');
    if (!el.linkMenuOpen) el._toggleLinkMenu();
    await el.updateComplete;
    el.shadowRoot.querySelector('.link-menu .reconnect-now').click();
  });
}

(async () => {
  const browser = await chromium.launch();
  ctx = await browser.newContext({
    viewport: { width: 1200, height: 800 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  await page.addInitScript(installGate);
  await page.goto(URL);
  await page.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
  await sleep(1500);

  // The state log: every change the recovery announces, with the clock at that moment.
  await page.evaluate(() => {
    const m = window.tmuxtogo.manager;
    window.__log = [];
    const orig = m._recoveryChanged.bind(m);
    m._recoveryChanged = (st) => { window.__log.push({ ...st, at: Date.now() }); return orig(st); };
  });
  const cap = await page.evaluate(() => window.tmuxtogo.manager.units[0].reconnectInterval);
  check('the server sent its --reconnect-time (the cap)', cap === 10, String(cap));
  check('the page is not driven', await page.evaluate(() => !window.__tmuxToGoHostInit), '');

  // ---- 1 + 2. close: attempt 1 at once, the waits in order, give-up at 8 -------------
  const t0 = Date.now();
  await dropAll();
  const first = await waitFor(async () => (await page.evaluate(() => window.__log.length)) > 0, 1000, 20);
  const log0 = await page.evaluate(() => window.__log.slice());
  check('a close starts attempt 1 at once', first !== null && log0[0].phase === 'trying' && log0[0].attempt === 1,
    JSON.stringify(log0[0]));
  const stopped = await waitFor(async () => (await rec()).phase === 'stopped', 90000, 250);
  check('it gives up after 8 attempts', stopped !== null, stopped === null ? JSON.stringify(await rec()) : `${Date.now() - t0} ms`);
  const log = await page.evaluate(() => window.__log.slice());
  const attempts = [...new Set(log.filter((s) => s.phase === 'trying').map((s) => s.attempt))];
  check('attempts 1..8, each once', JSON.stringify(attempts) === JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8]), JSON.stringify(attempts));
  const waits = log.filter((s) => s.phase === 'waiting' && s.attempt).map((s) => Math.round((s.nextAt - s.at) / 100) / 10);
  const expected = [1, 2, 4, 8, 16, 30, 30].map((s) => Math.min(s, cap));
  check('the waits are 1, 2, 4, 8, then the cap', JSON.stringify(waits.slice(0, expected.length)) === JSON.stringify(expected),
    `${JSON.stringify(waits)} expected ${JSON.stringify(expected)}`);
  check('at most one recovery timer was ever armed', (await page.evaluate(() => window.__recTimersMax)) <= 1,
    String(await page.evaluate(() => window.__recTimersMax)));
  check('no timer from onclose, wake or online handlers', (await page.evaluate(() => window.__strayTimers)) === 0,
    String(await page.evaluate(() => window.__strayTimers)));
  check('given up: no timer armed', (await page.evaluate(() => window.__recTimersLive())) === 0);
  check('given up: the spinner is red', (await spinClass()) === 'lost', await spinClass());
  const gaveUp = await menuDetail();
  check('the menu says "Gave up — Reconnect now"', /Gave up — Reconnect now/.test(gaveUp), gaveUp.slice(0, 80));
  await page.screenshot({ path: '/src/screenshots/verify/page-recovery-gave-up.png', clip: { x: 0, y: 0, width: 300, height: 44 } });

  // ---- 3. Reconnect now --------------------------------------------------------------
  await serverUp();
  await pressReconnectNow();
  const back = await waitFor(async () => (await allConnected()) && (await rec()).phase === 'live', 8000);
  check('Reconnect now recovers', back !== null, back === null ? JSON.stringify(await rec()) : `${back} ms`);
  check('…and the spinner is green', await waitFor(async () => (await spinClass()) === '', 3000) !== null);

  // ---- 4. offline pauses, online restarts at attempt 1 --------------------------------
  await dropAll();
  await waitFor(async () => (await rec()).phase === 'waiting', 3000, 20);
  await ctx.setOffline(true);
  await sleep(300);
  const off = await rec();
  check('offline: paused, no timer', off.phase === 'paused' && (await page.evaluate(() => window.__recTimersLive())) === 0, JSON.stringify(off));
  const attAtOffline = await page.evaluate(() => window.__log.filter((s) => s.phase === 'trying').length);
  await sleep(3000);
  check('offline: no attempt is made', (await page.evaluate(() => window.__log.filter((s) => s.phase === 'trying').length)) === attAtOffline);
  await serverUp();
  await ctx.setOffline(false);
  const onl = await waitFor(async () => {
    const l = await page.evaluate(() => window.__log.slice(-6));
    return l.some((s) => s.phase === 'trying' && s.attempt === 1);
  }, 2000, 20);
  check('online restarts at attempt 1', onl !== null);
  check('…and recovers', await waitFor(async () => (await allConnected()) && (await rec()).phase === 'live', 8000) !== null);

  // ---- 5. hidden pauses, visible restarts -------------------------------------------
  const vis = (v) => page.evaluate((v) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
    document.dispatchEvent(new Event('visibilitychange'));
  }, v);
  await dropAll();
  await waitFor(async () => (await rec()).phase === 'waiting', 3000, 20);
  await vis('hidden');
  await sleep(300);
  const hid = await rec();
  check('hidden: paused, no timer', hid.phase === 'paused' && (await page.evaluate(() => window.__recTimersLive())) === 0, JSON.stringify(hid));
  await serverUp();
  await sleep(2500);
  check('hidden: still nothing connected (no attempt while hidden)', !(await allConnected()));
  await vis('visible');
  const shown = await waitFor(async () => (await allConnected()) && (await rec()).phase === 'live', 8000);
  check('visible restarts and recovers', shown !== null, shown === null ? JSON.stringify(await rec()) : `${shown} ms`);

  // ---- 6. a mute socket is reopened by itself ---------------------------------------
  await sleep(1000);
  const before = await page.evaluate(() => {
    const u = window.tmuxtogo.manager.units[0];
    window.__muteWs = u.ws;
    u.ws.send = () => {};
    u.ws.onmessage = () => {};
    return u.ws.readyState;
  });
  await page.click('.xterm-screen').catch(() => {});
  await page.keyboard.type('x');
  const reopened = await waitFor(() => page.evaluate(() => {
    const u = window.tmuxtogo.manager.units[0];
    return u.ws !== window.__muteWs && u.isConnected();
  }), 25000, 100);
  check('a mute socket is reopened with nobody pressing anything', before === 1 && reopened !== null,
    reopened === null ? 'never reopened' : `${reopened} ms`);
  check('…and the page is live again', await waitFor(async () => (await rec()).phase === 'live', 5000) !== null);

  // ---- 7. keys typed while down arrive once -----------------------------------------
  await sleep(1500);
  await dropAll();
  await waitFor(async () => !(await allConnected()), 2000, 20);
  await page.click('.xterm-screen').catch(() => {});
  await page.keyboard.type('zqwv7');
  await serverUp();
  await pressReconnectNow();
  await waitFor(async () => (await allConnected()), 8000);
  await sleep(2500);
  const count = await page.evaluate(() => {
    const t = window.tmuxtogo.manager.units[0].terminal;
    const b = t.buffer.active;
    let text = '';
    for (let i = 0; i < b.length; i++) text += (b.getLine(i)?.translateToString(true) || '') + '\n';
    return (text.match(/zqwv7/g) || []).length;
  });
  check('keys typed while down arrive exactly once', count === 1, `seen ${count}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

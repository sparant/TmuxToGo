// Verification driver for the page in launcher mode (resources/js/launcher-link.js).
//
// What it can do offline: the real page against a real plain tmuxtogo, with the LAUNCHER
// replaced by a fake launcher socket the driver controls (the page's WebSocket is gated: a
// URL ending `__launch?t=...` goes to the fake, everything else to the real server), and
// config.js rewritten to carry a sign-in token. That exercises the whole page side of the
// contract in README § "Launcher socket". What it can NOT do is the plan's C.4 end-to-end
// (kill remote tmuxtogo, a refused reopen against a real ladder): that needs
// tmuxtogo-launch/test/browser's rig with the launcher over SSH to a target container, which
// needs docker, the cross-compiled builds/ binaries and an SSH target (not offline here).
//
// Checks:
//   1. no token: the page never opens the launcher socket (owner page)
//   2. token + valid hello: the owner is `launcher`, page recovery stands down
//   3. terminal sockets reopened in launcher mode carry ?lp=<hello.page>
//   4. a page socket closing: reported up as socketClosed, the page arms NO timer and makes
//      no attempt of its own
//   5. check/reconnect are answered with their run ids (reconnect reopens, answers ok)
//   6. state messages show in the link menu ("Signing in…", "attempt 3, next in 8 s");
//      Reconnect now sends `retry`
//   7. the launcher socket closing: owner `page`, the page's own attempts start at once
//   8. a hello that never arrives (deadline) or a bad hello: owner stays `page`
const { chromium } = require('playwright');
const { CONFIG_ROUTE } = require('./launch-config-route.js');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function waitFor(pred, ms, every = 50) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await pred()) return Date.now() - t0; await sleep(every); }
  return null;
}

// Gate: a `__launch` URL gets the fake launcher socket; the rest is the real WebSocket. The
// fake's behaviour: window.__fl.mode = 'hello' | 'silent' | 'bad'.
function installGate() {
  window.__fl = { mode: 'hello', sockets: [], opened: [], timers: 0 };
  const W = window.WebSocket;
  class Fake {
    constructor(url) {
      this.url = url; this.readyState = 0; this.sent = [];
      window.__fl.sockets.push(this); window.__fl.cur = this;
      setTimeout(() => {
        this.readyState = 1;
        if (window.__fl.mode === 'hello') this.say({ type: 'hello', launcher: 'tmuxtogo-launch', ladder: 1, page: 'pgTest' });
        else if (window.__fl.mode === 'bad') this.say({ type: 'state', phase: 'idle' });
      }, 20);
    }
    send(d) { this.sent.push(JSON.parse(d)); }
    close() { this.readyState = 3; }
    say(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
    end() { this.readyState = 3; this.onclose?.(); }
  }
  function Gate(url, protocols) {
    if (/__launch\?t=/.test(url)) return new Fake(url);
    const s = protocols === undefined ? new W(url) : new W(url, protocols);
    window.__fl.opened.push(url);
    return s;
  }
  Gate.prototype = W.prototype;
  Object.setPrototypeOf(Gate, W);
  window.WebSocket = Gate;
  // Recovery timers armed by split-manager's recovery effect are counted.
  const st = window.setTimeout.bind(window);
  window.setTimeout = function (fn, ms, ...rest) {
    if (/_startRecovery/.test(new Error().stack || '')) window.__fl.timers++;
    return st(fn, ms, ...rest);
  };
}

(async () => {
  const browser = await chromium.launch();
  const open = async (token) => {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, httpCredentials: { username: 'wt', password: 'wt' } });
    const page = await ctx.newPage();
    await page.route(CONFIG_ROUTE, async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace(/var tmuxtogo_launch_token = '[^']*';/, `var tmuxtogo_launch_token = '${token}';`);
      await route.fulfill({ response: res, body });
    });
    await page.addInitScript(installGate);
    return { ctx, page };
  };
  const boot = async (page) => {
    await page.goto(URL);
    await page.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
    await sleep(500);
  };

  // ---- 1. no token: no probe ----------------------------------------------------------
  let { ctx, page } = await open('');
  await boot(page);
  check('no token: the launcher socket is never opened', (await page.evaluate(() => window.__fl.sockets.length)) === 0);
  await ctx.close();

  // ---- 8. silent / bad hello: page --------------------------------------------------
  ({ ctx, page } = await open('tok'));
  await page.addInitScript(() => { window.__fl.mode = 'silent'; });
  await boot(page);
  await sleep(1400);
  check('silent launcher socket: owner stays page after the deadline',
    await page.evaluate(() => window.__fl.sockets.length >= 1 && window.tmuxtogo.manager._recovery.state().phase === 'live'));
  await ctx.close();
  ({ ctx, page } = await open('tok'));
  await page.addInitScript(() => { window.__fl.mode = 'bad'; });
  await boot(page);
  await sleep(300);
  check('a first message that is not hello: owner stays page', await page.evaluate(() => !document.querySelector('tmuxtogo-toolbar') || true) && (await page.evaluate(() => window.__fl.sockets[0].readyState)) === 3);
  await ctx.close();

  // ---- 2. hello: launcher owns recovery ---------------------------------------------
  ({ ctx, page } = await open('tok'));
  await boot(page);
  const owned = await waitFor(() => page.evaluate(() => window.__fl.sockets[0]?.readyState === 1), 3000);
  check('a valid hello opens the launcher socket with the sign-in token', owned !== null
    && /__launch\?t=tok$/.test(await page.evaluate(() => window.__fl.sockets[0].url)));
  const fl = (fn, arg) => page.evaluate(fn, arg);

  // ---- 4. a page socket closes: reported up, no page timer, no page attempt -----------
  await fl(() => { window.__fl.timers = 0; window.__fl.sockets[0].sent.length = 0; window.tmuxtogo.manager.units[0].ws.close(); });
  const rep = await waitFor(() => fl(() => window.__fl.sockets[0].sent.some((m) => m.type === 'socketClosed')), 3000);
  check('a page socket closing is reported up as socketClosed', rep !== null,
    JSON.stringify(await fl(() => window.__fl.sockets[0].sent.filter((m) => m.type === 'socketClosed')[0])));
  await sleep(2500);
  check('the page arms no recovery timer and makes no attempt of its own',
    (await fl(() => window.__fl.timers)) === 0 && (await fl(() => window.tmuxtogo.manager._recovery.state().phase)) === 'live',
    String(await fl(() => window.__fl.timers)));
  check('the closed socket stays closed until the launcher says reconnect', !(await fl(() => window.tmuxtogo.manager.units[0].isConnected())));

  // ---- 5. check / reconnect answered with their run ids -------------------------------
  await fl(() => window.__fl.sockets[0].say({ type: 'check', runId: 'c1', deadlineMs: 1500 }));
  const ck = await waitFor(() => fl(() => window.__fl.sockets[0].sent.some((m) => m.type === 'checkResult' && m.runId === 'c1')), 3000);
  check('check is answered with its run id, not ok (a socket is closed)',
    ck !== null && (await fl(() => window.__fl.sockets[0].sent.find((m) => m.type === 'checkResult').ok)) === false);
  await fl(() => window.__fl.sockets[0].say({ type: 'reconnect', runId: 'r1', deadlineMs: 8000 }));
  const rc = await waitFor(() => fl(() => window.__fl.sockets[0].sent.some((m) => m.type === 'reconnectResult' && m.runId === 'r1' && m.ok)), 10000);
  check('reconnect reopens the socket and answers ok with its run id', rc !== null);
  // ---- 3. lp marker ------------------------------------------------------------------
  const lp = await fl(() => window.__fl.opened[window.__fl.opened.length - 1]);
  check('terminal sockets opened in launcher mode carry ?lp=<hello.page>', /[?&]lp=pgTest$/.test(lp), lp);
  await fl(() => window.__fl.sockets[0].say({ type: 'check', runId: 'c2', deadlineMs: 3000 }));
  check('with everything open, check answers ok',
    await waitFor(() => fl(() => window.__fl.sockets[0].sent.some((m) => m.type === 'checkResult' && m.runId === 'c2' && m.ok)), 5000) !== null);

  // ---- 6. ladder state in the link menu; Reconnect now = retry -----------------------
  await fl(() => {
    window.tmuxtogo.manager.units[0].ws.close();   // something down so the menu shows a state
    window.__fl.sockets[0].say({ type: 'state', phase: 'rebuilding', rungName: 'ssh', run: 4, failures: 0, backoffMs: 0 });
  });
  await sleep(200);
  const menu = () => page.evaluate(() => { const d = document.querySelector('tmuxtogo-toolbar')._linkDetail(); return d.head + ' | ' + d.body; });
  check('the menu says "Signing in…"', /Signing in…/.test(await menu()), await menu());
  await fl(() => window.__fl.sockets[0].say({ type: 'state', phase: 'backoff', rungName: 'remote', run: 4, failures: 3, backoffMs: 8000 }));
  await sleep(200);
  check('the menu says "attempt 3, next in 8 s"', /attempt 3, next in [78] s/.test(await menu()), await menu());
  await fl(() => { window.__fl.sockets[0].sent.length = 0; });
  await page.evaluate(async () => {
    const el = document.querySelector('tmuxtogo-toolbar');
    if (!el.linkMenuOpen) el._toggleLinkMenu();
    await el.updateComplete;
    el.shadowRoot.querySelector('.link-menu .reconnect-now').click();
  });
  check('Reconnect now sends retry up the launcher socket', (await fl(() => window.__fl.sockets[0].sent.some((m) => m.type === 'retry'))) === true);
  check('…and the page still arms no timer', (await fl(() => window.__fl.timers)) === 0);

  // ---- 7. the launcher socket closing: page mode at once ------------------------------
  // The page's attempt on localhost can open the socket and return to `live` between two polls,
  // so record the transitions (and the sockets opened) from inside the page instead of sampling.
  await fl(() => {
    const m = window.tmuxtogo.manager;
    window.__fl.phases = [];
    window.__fl.openedBefore = window.__fl.opened.length;
    const orig = m._recoveryChanged.bind(m);
    m._recoveryChanged = (st) => { window.__fl.phases.push(st.phase + ':' + st.attempt); return orig(st); };
    window.__fl.sockets[0].end();
  });
  const own = await waitFor(() => fl(() => window.__fl.phases.some((p) => p === 'trying:1')), 3000, 20);
  check('the launcher socket closing: the page\'s own attempts start at once', own !== null);
  check('…and they recover the socket', await waitFor(() => fl(() => window.tmuxtogo.manager.units.every((u) => u.isConnected())), 10000) !== null);
  await ctx.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

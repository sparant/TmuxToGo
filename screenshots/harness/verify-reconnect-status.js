// Verification driver for the connection's three colours and the host's `reconnect`.
//
// THE BUG (iPhone app, 2026-11-17). The phone was closed and opened again; the app's
// launcher said "ready" again within seconds, yet the status icon kept saying
// disconnected and the terminal answered nothing for a long while. The page's socket
// was either waiting out its retry timer (10 s by default, per region) or — worse — left
// OPEN but dead by the tunnel's restart: a mute socket that nobody retries
// (link-health.js). The host had no way to say "the tunnel is back, reconnect now".
//
// What this checks, on the real page against a real server:
//   1. connected is GREEN on the spinner, in every theme
//   2. the tunnel down: the spinner is ORANGE and PULSING (no pulse with reduced motion),
//      and the bridge says reconnecting: true (link stays 'lost', as hosts always read it)
//   3. the tunnel back: left alone the page is in its bounded back-off (page-recovery.js:
//      "attempt k of N", one timer); told `reconnect`, every region is live again within 3 s
//      [AMENDED ON PURPOSE, plan-desktop-page-recovery-225: this step used to say "left
//      alone the page waits out its per-socket timer"; that timer is gone]
//   4. a socket the tunnel left open but dead: `reconnect` pings it; the silence is judged
//      mute (link-health, 8 s) and the page opens a new socket by itself
//   5. a mute socket is reopened automatically (it used to be RED, retried by nobody); the
//      steady RED with a Reconnect now button is now a browser that is offline
//   6. the three hues hold in every theme (light themes draw them darker)
//
// Run like run.sh does, with DRIVER=verify-reconnect-status.js (the default
// --reconnect-time of 10 s is what makes step 3 meaningful).
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const OUT = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// A fake native host (records every bridge message), and a gate in front of WebSocket
// that sends new sockets to a dead port while the "tunnel" is down.
function installHostAndGate() {
  window.__msgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => { window.__msgs.push(JSON.parse(JSON.stringify(m))); },
  } } };
  window.__tunnelDown = false;
  const W = window.WebSocket;
  function Gate(url, protocols) {
    const u = window.__tunnelDown ? 'ws://127.0.0.1:9/' : url;
    return protocols === undefined ? new W(u) : new W(u, protocols);
  }
  Gate.prototype = W.prototype;
  Object.setPrototypeOf(Gate, W);
  window.WebSocket = Gate;
}

const spin = () => page.evaluate(() => {
  const el = document.querySelector('tmuxtogo-toolbar');
  const s = el.shadowRoot.querySelector('.spin');
  const cs = getComputedStyle(s);
  const units = window.tmuxtogo.manager.units;
  const last = [...window.__msgs].reverse().find((m) => m.type === 'state' || m.type === 'hello');
  return {
    cls: s.className.replace(/\bspin\b|\bopen\b/g, '').trim(),
    color: cs.color,
    anim: cs.animationName,
    connected: units.every((u) => u.isConnected()),
    link: last?.state?.link,
    reconnecting: last?.state?.reconnecting,
  };
});
const rgb = (c) => (String(c).match(/\d+/g) || []).map(Number).slice(0, 3);
const isGreen = (c) => { const [r, g, b] = rgb(c); return g > r + 40 && g > b; };
const isOrange = (c) => { const [r, g, b] = rgb(c); return r > g && g > b && r - b > 100 && g > r * 0.3; };
const isRed = (c) => { const [r, g, b] = rgb(c); return r > 2 * g && r > 2 * b; };

async function waitFor(pred, ms, every = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await pred()) return Date.now() - t0;
    await sleep(every);
  }
  return null;
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1200, height: 800 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  await page.addInitScript(installHostAndGate);
  await page.goto(URL);
  await page.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
  await sleep(1500);

  // ---- 1. connected: green ------------------------------------------------------
  const hello = await page.evaluate(() => window.__msgs.find((m) => m.type === 'hello'));
  check('hello offers the reconnect command and feature',
    !!hello && hello.commands.includes('reconnect') && hello.features.includes('reconnect'),
    JSON.stringify(hello && { c: hello.commands.slice(-3), f: hello.features.slice(-3) }));
  const live = await spin();
  check('connected: the spinner is green', live.cls === '' && isGreen(live.color), JSON.stringify(live));
  check('connected: the bridge says live, not reconnecting', live.link === 'live' && live.reconnecting === false, JSON.stringify(live));

  // ---- 2. the tunnel goes down: orange, pulsing ---------------------------------
  const downAt = Date.now();
  await page.evaluate(() => {
    window.__tunnelDown = true;
    for (const u of window.tmuxtogo.manager.units) u.ws.close();
  });
  await sleep(800);
  const down = await spin();
  check('tunnel down: the spinner is orange', down.cls === 'reconnecting' && isOrange(down.color), JSON.stringify(down));
  check('…and pulsing', down.anim === 'ttg-retry', down.anim);
  check('…and the bridge says reconnecting, link lost as it always was',
    down.reconnecting === true && down.link === 'lost', JSON.stringify(down));
  await page.screenshot({ path: `${OUT}/reconnect-status-orange.png`, clip: { x: 0, y: 0, width: 300, height: 44 } });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const still = await spin();
  check('reduced motion: orange without the pulse', still.anim === 'none' && isOrange(still.color), JSON.stringify(still));
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // ---- 3. the tunnel comes back: reconnect brings it back now -------------------
  // Wait for the page to be inside a long wait of its bounded back-off (attempt >= 3: 4 s or
  // more), then bring the tunnel back: the next attempt is not yet due, so "left alone" is
  // still waiting when we look. (The first attempt is immediate, so a fixed sleep is not a
  // reliable way to land inside a wait.)
  await waitFor(() => page.evaluate(() => {
    const st = window.tmuxtogo.manager._recovery.state();
    return st.phase === 'waiting' && st.attempt >= 3;
  }), 20000, 50);
  await page.evaluate(() => { window.__tunnelDown = false; });
  const waiting = await spin();
  const backoff = await page.evaluate(() => {
    const st = window.tmuxtogo.manager._recovery.state();
    const d = document.querySelector('tmuxtogo-toolbar')._linkDetail();
    return { phase: st.phase, attempt: st.attempt, max: st.max, text: d.head + ' ' + d.body };
  });
  check('tunnel back, page not told: it is in its bounded back-off, not retrying per socket',
    waiting.connected === false && waiting.cls === 'reconnecting' && backoff.phase === 'waiting'
      && backoff.attempt >= 2 && backoff.attempt <= backoff.max, JSON.stringify({ waiting, backoff: { ...backoff, text: undefined } }));
  check('…and the link menu says which attempt', /attempt \d+ of 8/.test(backoff.text), backoff.text.slice(0, 70));
  const told = await page.evaluate(() => {
    const units = window.tmuxtogo.manager.units;
    const before = units.map((u) => u.ws);
    const ok = window.tmuxToGoHost.command('reconnect');
    // The first retry is immediate: a new socket is opening before the command returns.
    const fresh = units.every((u, i) => u.ws !== before[i] && u.ws && u.ws.readyState <= 1);
    return { ok, fresh };
  });
  const ok = told.ok;
  check('reconnect answers true', ok === true, String(ok));
  check('…and every region\'s first retry starts at once (a new socket before the command returns)', told.fresh === true, JSON.stringify(told));
  const back = await waitFor(async () => { const s = await spin(); return s.connected && s.cls === ''; }, 5000);
  check('told reconnect: every region is live again within 3 s', back !== null && back < 3000, back === null ? 'never' : `${back} ms`);
  // The bridge posts state at most once a frame (100 ms without frames): give it that.
  await waitFor(async () => { const s = await spin(); return s.link === 'live' && s.reconnecting === false; }, 1500);
  const green = await spin();
  check('…green again, and the bridge says so', isGreen(green.color) && green.link === 'live' && green.reconnecting === false, JSON.stringify(green));

  // ---- 4. a socket left open but dead: reconnect replaces it --------------------
  await sleep(1000);
  const before = await page.evaluate(() => {
    const u = window.tmuxtogo.manager.units[0];
    window.__deadWs = u.ws;
    u.ws.send = () => {};          // what we send goes nowhere
    u.ws.onmessage = () => {};     // and nothing comes back: open, and dead
    return u.ws.readyState;
  });
  await page.evaluate(() => window.tmuxToGoHost.command('reconnect'));
  const replaced = await waitFor(() => page.evaluate(() => {
    const u = window.tmuxtogo.manager.units[0];
    return u.ws !== window.__deadWs && u.isConnected();
  }), 16000);
  check('an open but silent socket is replaced after reconnect (ping unanswered, judged mute)',
    before === 1 && replaced !== null, replaced === null ? 'never replaced' : `${replaced} ms`);
  const healthy = await waitFor(async () => (await spin()).cls === '', 3000);
  check('…and the spinner is green again', healthy !== null, JSON.stringify(await spin()));

  // An open, ANSWERING socket is left alone by reconnect.
  const kept = await page.evaluate(async () => {
    const u = window.tmuxtogo.manager.units[0];
    const ws = u.ws;
    window.tmuxToGoHost.command('reconnect');
    await new Promise((r) => setTimeout(r, 3500));
    return u.ws === ws && u.isConnected();
  });
  check('a socket that answers the ping is kept', kept === true);

  // ---- 5. a mute socket is reopened by itself; offline is red and steady ---------------
  await page.evaluate(() => {
    window.__muteWs = window.tmuxtogo.manager.units[0].ws;
    for (const u of window.tmuxtogo.manager.units) { u.ws.send = () => {}; u.ws.onmessage = () => {}; }
  });
  await page.click('.xterm-screen').catch(() => {});
  await page.keyboard.type('x');
  const autoOpened = await waitFor(() => page.evaluate(() => {
    const u = window.tmuxtogo.manager.units[0];
    return u.ws !== window.__muteWs && u.isConnected();
  }), 25000, 250);
  check('a mute socket is reopened automatically (nobody presses Reconnect now)', autoOpened !== null,
    autoOpened === null ? 'never' : `${autoOpened} ms`);
  await waitFor(async () => (await spin()).cls === '', 5000);
  await ctx.setOffline(true);
  await waitFor(async () => (await spin()).cls === 'lost', 14000, 250);
  const red = await spin();
  check('offline, nothing retrying: the spinner is red', red.cls === 'lost' && isRed(red.color), JSON.stringify(red));
  check('…and steady (only reconnecting pulses)', red.anim === 'none', red.anim);
  const menuHasButton = await page.evaluate(async () => {
    const el = document.querySelector('tmuxtogo-toolbar');
    el._toggleLinkMenu();
    await el.updateComplete;
    const b = el.shadowRoot.querySelector('.link-menu .reconnect-now');
    const dot = el.shadowRoot.querySelector('.link-menu .mstat .sdot');
    const r = { button: !!b, dot: dot ? getComputedStyle(dot).backgroundColor : '' };
    el._toggleLinkMenu();
    return r;
  });
  check('the menu offers Reconnect now, its dot red', menuHasButton.button && isRed(menuHasButton.dot), JSON.stringify(menuHasButton));
  await page.screenshot({ path: `${OUT}/reconnect-status-red.png`, clip: { x: 0, y: 0, width: 300, height: 44 } });
  await ctx.setOffline(false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
  await sleep(1000);

  // ---- 6. the three hues in every theme -----------------------------------------
  for (const theme of ['tmuxtogo', 'classic', 'soft', 'light', 'cream', 'linen', 'parchment']) {
    const c = await page.evaluate(async (theme) => {
      const m = await import(TTG_ASSETS + 'js/term-theme.js');
      m.applyChromeCss(theme);
      const el = document.querySelector('tmuxtogo-toolbar');
      const s = el.shadowRoot.querySelector('.spin');
      const read = async (retrying, state) => {
        el.linkRetrying = retrying; el.linkState = state; el.disconnected = state === 'lost';
        await el.updateComplete;
        return getComputedStyle(s).color;
      };
      const out = { live: await read(false, 'live'), retry: await read(true, 'lost'),
        slow: await read(false, 'slow'), lost: await read(false, 'lost') };
      await read(false, 'live');
      return out;
    }, theme);
    check(`${theme}: green / orange / orange / red`,
      isGreen(c.live) && isOrange(c.retry) && isOrange(c.slow) && isRed(c.lost), JSON.stringify(c));
  }

  // ---- 7. the menu a host's status button opens speaks of that button -----------
  const hostedText = await page.evaluate(async () => {
    window.tmuxToGoHost.setProfile({ hostControls: ['status'] });
    const el = document.querySelector('tmuxtogo-toolbar');
    await el.updateComplete;
    const d = el._linkDetail();
    window.tmuxToGoHost.setProfile({});
    return d.head + ' ' + d.body;
  });
  check('hosted status: the connected text names the status icon, not a spinner or a page',
    /status icon/.test(hostedText) && !/spinner|page|browser/i.test(hostedText), hostedText.slice(0, 90));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

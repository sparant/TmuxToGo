// Verification driver (item 303): only the person's own action on a device changes the shared
// tmux session's current window.
//
// Three pages on one server, all with their primary view on the shared base session `dev`:
//   P       a phone-sized hosted page (a stub native host): profile iphone-default
//   D1, D2  desktop pages: profile desktop-default (they share one blob and mirror each other)
// Every select-window ('6') and switch-session ('E') message any page puts on its socket is
// recorded with the call path that sent it, and tmux's current window of `dev` is sampled the
// whole run. In each scenario one actor acts (a pick, a tmux command typed at the host) or
// nobody does (a reconnect, a reload, a resize, a server restart); a page that was not acted on
// must send no select-window and no switch that did not come from the person, and `dev` must stay
// on the window the actor left it on.
//
// Item 305 adds the other side: an outside `tmux select-window` drives every view showing that
// session; a view showing a service or a capture is not left by it and shows tmux's current window
// once closed; a hover preview and a swipe not yet released change nothing in tmux.
// BASE sends on a split region's own grouped session are not this driver's subject.
// Run exactly like run.sh does, with DRIVER=verify-shared-window.js (TTG_RECONNECT_TIME=1).
const { chromium } = require('playwright');
const { execFileSync, spawn } = require('child_process');
const { stateOption } = require('./state-option.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' }).trim();
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 560000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const fakeHost = () => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
};
// Record what leaves each socket that would move a window, with who asked.
const spy = () => {
  window.__moves = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    if (typeof data === 'string' && (data[0] === '6' || data[0] === 'E')) {
      const m = window.splitManager;
      const unit = m?.units?.find((u) => u.ws === this);
      const path = (new Error().stack || '').split('\n').slice(2, 7)
        .map((l) => l.trim().replace(/^at /, '').replace(/ \(.*\/js\/([^):]+):(\d+):\d+\)/, ' $1:$2')).join(' < ');
      window.__moves.push({
        type: data[0] === '6' ? 'select-window' : 'switch-session', arg: data.slice(1),
        shared: !unit || (unit.primary && !unit.sessionName), path,
      });
    }
    return send.call(this, data);
  };
};

// A background tab: the browser aligns its timers to whole seconds and later.
const throttle = () => {
  const real = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...a) => real(fn, window.__slow ? Math.max(ms || 0, 1) + window.__slow : ms, ...a);
};

let browser;
let server = null;
const pages = {};
async function open(name, { hosted = false, query = '', slow = false } = {}) {
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: hosted ? { width: 402, height: 874 } : { width: 1400, height: 860 },
    ...(hosted ? { isMobile: true, hasTouch: true } : {}),
  });
  if (hosted) await ctx.addInitScript(fakeHost);
  if (slow) await ctx.addInitScript(throttle);
  await ctx.addInitScript(spy);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`PAGE ERROR ${name}:`, e.message));
  await page.goto(URL + query);
  pages[name] = { ctx, page };
  await ready(name);
  return page;
}
const ready = async (name) => {
  await pages[name].page.waitForFunction(() => window.splitManager?.units?.[0]?.layout, null, { timeout: 30000 });
  await sleep(1500);
};
const mgr = (name, fn, arg) => pages[name].page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const shownBy = (name) => mgr(name, (m) => m.units[0].layout?.activeWindowId || null);

const current = (s = 'dev') => tmux('display-message', '-p', '-t', `=${s}:`, '#{window_id}');
const ids = {};
const nameOf = (id) => Object.keys(ids).find((k) => ids[k] === id) || id;
// The base session's current window over time.
const trail = [];
let sampler = null;
const sample = () => {
  try { const c = current(); if (trail[trail.length - 1] !== c) trail.push(c); } catch (e) { /* restarting */ }
};

// The person picks a window on one device.
const pick = (name, win, session = 'dev') => mgr(name, (m, a) => { m.goToWindow(a.id, a.session); return true; }, { id: ids[win], session });

async function clearMoves() { for (const n of Object.keys(pages)) await pages[n].page.evaluate(() => { window.__moves = []; }).catch(() => {}); }
const movesOf = (name) => pages[name].page.evaluate(() => window.__moves);

// After `act` (the one actor's action, or nothing done by anyone), nobody in `idle` may have
// moved a shared session, and `dev` must be on `want` and have stayed there once it got there.
// path: the windows the actor goes through, in order — dev must show exactly those.
async function scenario(title, { before, act, idle, want, path, settle = 5000 }) {
  console.log(`\n--- ${title}`);
  if (before) await before();
  await clearMoves();
  trail.length = 0; sample();
  await act();
  await sleep(settle);
  sample();
  const offenders = [];
  for (const n of Object.keys(pages)) {
    for (const mv of await movesOf(n).catch(() => [])) {
      const line = `${n} ${mv.type} ${mv.type === 'select-window' ? nameOf(mv.arg) : mv.arg}${mv.shared ? ' [shared]' : ' [own]'} via ${mv.path}`;
      console.log('   sent: ' + line);
      if (idle.includes(n) && mv.shared) offenders.push(line);
    }
  }
  console.log('   dev current over time: ' + trail.map(nameOf).join(' -> '));
  const w = typeof want === 'function' ? want() : ids[want];
  check(`${title}: no idle device moves the shared session`, offenders.length === 0,
    offenders.length ? `${offenders.length} sends, first: ${offenders[0]}` : '');
  if (path) {
    const seen = trail.slice(1).map(nameOf).join(' ');
    check(`${title}: dev shows only the actor's windows, in order`, seen === path.join(' '), `${seen} (want ${path.join(' ')})`);
  } else {
    const at = trail.indexOf(w);
    check(`${title}: dev ends on ${nameOf(w)} and never leaves it`, at >= 0 && at === trail.length - 1,
      trail.map(nameOf).join(' -> '));
  }
}

// Item 305: tmux owns which window is current. A view showing a tmux window shows that session's
// current window; it changes tmux only when the person acts on it. Here someone else acts, with the
// tmux command line.
async function tmuxOwns() {
  console.log('\n=== item 305: tmux owns the current window');
  // Two stub services behind a faked launcher (the real one answers /_launcher/services).
  const stub = require('http').createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end('<h1>stub</h1>'); });
  stub.listen(18181, '127.0.0.1');
  tmux('set-option', '-g', '@ttg_services', JSON.stringify([{ name: 'nb', port: 18181 }]));
  for (const n of ['D1', 'D2', 'P']) {
    await pages[n].ctx.route(/\/_launcher\/services(\?|$)/, (route) => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify([{ name: 'nb', port: 18181, url: 'http://127.0.0.1:18181/', frameable: true, alive: true }]) }));
  }
  await pages.P.page.goto(URL); await ready('P');
  await pages.P.page.evaluate(() => window.tmuxToGoHost.setProfile({ serviceInstances: true }));
  for (const n of ['D1', 'D2', 'P']) await mgr(n, (m) => m.services.model.refresh().then(() => true));
  await pick('P', 'w1', 'dev'); await sleep(2500);

  // Nobody's page may send a move for anything below; `dev` shows what the command line chose.
  const sends = async () => {
    const out = [];
    for (const n of Object.keys(pages)) for (const mv of await movesOf(n)) if (mv.shared) out.push(`${n} ${mv.type} ${nameOf(mv.arg)} via ${mv.path}`);
    for (const l of out) console.log('   sent: ' + l);
    return out;
  };
  const outside = async (win, session = 'dev') => { tmux('select-window', '-t', `=${session}:${win}`); await sleep(2500); };
  const shows = async (names) => (await Promise.all(names.map(async (n) => `${n} ${nameOf(await shownBy(n))}`))).join(', ');
  const all = async (names, win) => { for (const n of names) if ((await shownBy(n)) !== ids[win]) return false; return true; };
  const focused = (n) => mgr(n, (m) => { const i = m.focusedItem(); return i ? { kind: i.kind || 'window', id: i.id } : null; });

  await clearMoves();
  await outside('build');
  check('305: an outside select-window drives every view of that session (phone and desktops)', await all(['D1', 'D2', 'P'], 'build'), await shows(['D1', 'D2', 'P']));
  check('...and no page answers it with a move', (await sends()).length === 0 && current() === ids.build, nameOf(current()));

  // A service and a capture are not tmux windows: first desktop service + phone capture, then
  // the other way round.
  const openService = (n) => mgr(n, (m) => m.services.openNew('nb'));
  const serviceUp = (n) => pages[n].page.evaluate(() => {
    const m = window.splitManager;
    if (!m.hosted) { const c = m.units[0].serviceCover; return !!c && c.el.isConnected && c.el.dataset.shown === '1' && m.focusedItem()?.kind === 'svcinst'; }
    // Hosted: the app's region shows it; the page must not have told the app to close it.
    const t = window.__hostMsgs.map((x) => x.type).filter((x) => x === 'openService' || x === 'closeService');
    return !!m.services.hostShownInstance() && t[t.length - 1] === 'openService';
  });
  const closeService = (n) => pages[n].page.evaluate(() => {
    const m = window.splitManager;
    if (!m.hosted) return m.services.close(m.units[0]);
    return window.tmuxToGoHost.command('closeServiceInstance', { id: `svcinst:${m.services.hostShownInstance()}` });
  });
  const openCapture = async (n) => {
    await mgr(n, (m) => { m.clearCaptures(); m.captureHere(); return true; });
    await pages[n].page.waitForFunction(() => window.splitManager.captures[0]?.capturedAt, null, { timeout: 10000 });
    await mgr(n, (m) => { m.chooseMark(`cap:${m.captures[0].id}`, { focus: true }); return true; });
    await sleep(800);
  };
  const captureUp = (n) => mgr(n, (m) => !!m.units[0].cover && m.units[0].cover === m.focusedView && m.focusedItem()?.kind === 'capture' && m.units[0].cover.region.isConnected);
  const closeCapture = (n) => mgr(n, (m) => { m.closeView(m.focusedView); return true; });

  for (const [svc, cap, first, second] of [['D1', 'P', 'w2', 'server'], ['P', 'D1', 'w3', 'tests']]) {
    await openService(svc); await openCapture(cap); await sleep(1000);
    const upBefore = (await serviceUp(svc)) && (await captureUp(cap));
    await clearMoves();
    await outside(first); await outside(second);
    check(`305: ${svc}'s service is not left by an outside switch`, upBefore && await serviceUp(svc), JSON.stringify(await focused(svc)));
    check(`305: ${cap}'s capture is not left by an outside switch`, upBefore && await captureUp(cap), JSON.stringify(await focused(cap)));
    check('...the window views of dev follow it meanwhile, and nobody sends a move',
      await all(['D2'], second) && (await sends()).length === 0 && current() === ids[second], `${await shows(['D2'])}, dev ${nameOf(current())}`);
    await closeService(svc); await closeCapture(cap); await sleep(2000);
    const fs = await focused(svc), fc = await focused(cap);
    check(`305: closing the service (${svc}) shows tmux's current window`, await all([svc], second) && (svc === 'P' || fs?.id === ids[second]), `${await shows([svc])} ${JSON.stringify(fs)}`);
    check(`305: closing the capture (${cap}) shows tmux's current window`, await all([cap], second) && fc?.id === ids[second], `${await shows([cap])} ${JSON.stringify(fc)}`);
    check('...and closing them moved nothing in tmux', (await sends()).length === 0 && current() === ids[second], nameOf(current()));
  }

  // Another session: that device shows that session's current, the others dev's.
  await pick('P', 'logs', 'ops'); await sleep(2500);
  await clearMoves();
  await outside('htop', 'ops');
  check('305: a device on another session shows that session\'s current after an outside switch there',
    await all(['P'], 'htop') && await all(['D1', 'D2'], 'tests'), await shows(['P', 'D1', 'D2']));
  await outside('build');
  check('...and a switch on dev moves only the devices on dev', await all(['P'], 'htop') && await all(['D1', 'D2'], 'build'), await shows(['P', 'D1', 'D2']));
  check('...with no move sent by any page', (await sends()).length === 0 && current('ops') === ids.htop, nameOf(current('ops')));

  // Previews never change tmux: a hover preview, and the phone's two-finger feed before release.
  await pick('P', 'w1', 'dev'); await sleep(2500);
  for (const n of ['D2', 'P']) {
    await clearMoves(); trail.length = 0; sample();
    await mgr(n, (m, id) => { m.previewItem({ kind: 'window', id, session: 'dev' }, { source: 'toolbar', immediate: true }); return true; }, ids.build);
    await sleep(1500);
    const up = await mgr(n, (m) => m.hover.windowId);
    await mgr(n, (m) => { m.endItemPreview(); return true; }); await sleep(1000);
    check(`305: a hover preview on ${n} never changes tmux`, up === ids.build && (await sends()).length === 0 && trail.length === 1 && current() === ids.w1,
      `preview ${nameOf(up)}, dev ${trail.map(nameOf).join(' -> ')}`);
  }
  const drag = () => mgr('P', (m) => { const u = m.units[0]; u._swipeFeedMove({ travel: 0 }); u._swipeFeedMove({ travel: -u.terminalEl.clientHeight }); return u._sf.strip.windows[u._sf.strip.nearest()].id; });
  for (const [how, end] of [['held', (m) => { m.units[0].dropFeed(); return true; }], ['cancelled', (m) => { m.units[0].cancelTouchGesture(); return true; }]]) {
    await clearMoves(); trail.length = 0; sample();
    const over = await drag(); await sleep(1000);
    const heldOk = trail.length === 1;
    await mgr('P', end); await sleep(1500);
    check(`305: a swipe ${how} before release never changes tmux`, over !== ids.w1 && heldOk && (await sends()).length === 0 && trail.length === 1 && current() === ids.w1,
      `over ${nameOf(over)}, dev ${trail.map(nameOf).join(' -> ')}`);
  }
  // The other side: a released swipe is the person's act, and a second touch that is cancelled
  // while the strip still settles does not take that release back.
  await clearMoves(); trail.length = 0; sample();
  await mgr('P', (m) => { const u = m.units[0]; u._swipeFeedMove({ travel: 0 }); u._swipeFeedMove({ travel: -u.terminalEl.clientHeight });
    u._swipeFeedEnd({ velocity: 0 }); u._swipeFeedMove({ travel: -40 }); u.cancelTouchGesture(); return true; });
  await sleep(2000);
  check('305: a released swipe still selects, a cancelled touch after it notwithstanding', current() === ids.w2 && trail.length === 2, trail.map(nameOf).join(' -> '));
  stub.close();
}

async function main() {
  for (const n of ['w1', 'w2', 'w3', 'w4', 'doomed']) tmux('new-window', '-d', '-t', 'dev:', '-n', n, 'sleep 99999');
  for (const line of tmux('list-windows', '-t', '=dev', '-F', '#{window_name} #{window_id}').split('\n')) {
    const [n, id] = line.split(' '); ids[n] = id;
  }
  browser = await chromium.launch();
  await open('D1', { slow: true });
  await open('D2');
  await open('P', { hosted: true });
  sampler = setInterval(sample, 80);

  await scenario('phone picks a window, desktops idle', {
    act: () => pick('P', 'w1'), idle: ['D1', 'D2'], want: 'w1',
  });
  check('the idle desktops follow tmux to the picked window',
    (await shownBy('D1')) === ids.w1 && (await shownBy('D2')) === ids.w1, `${nameOf(await shownBy('D1'))}, ${nameOf(await shownBy('D2'))}`);

  await scenario('phone steps quickly through windows, desktops idle', {
    act: async () => { for (const w of ['w2', 'w3', 'w4', 'build', 'w1', 'w3']) { await pick('P', w); await sleep(450); } },
    idle: ['D1', 'D2'], want: 'w3', path: ['w2', 'w3', 'w4', 'build', 'w1', 'w3'],
  });

  await scenario('one desktop is a background tab while the phone steps through windows', {
    before: () => pages.D1.page.evaluate(() => { window.__slow = 1300; }),
    act: async () => { for (const w of ['w1', 'build', 'w2', 'tests', 'w4', 'w1', 'w2', 'w3']) { await pick('P', w); await sleep(650); } },
    idle: ['D1', 'D2'], want: 'w3', path: ['w1', 'build', 'w2', 'tests', 'w4', 'w1', 'w2', 'w3'], settle: 8000,
  });
  await pages.D1.page.evaluate(() => { window.__slow = 0; });

  await scenario('windows switched at the host (tmux keys), every page idle', {
    act: async () => { for (const w of ['w1', 'w2', 'build', 'tests', 'w4', 'w2']) { tmux('select-window', '-t', `=dev:${w}`); await sleep(520); } },
    idle: ['D1', 'D2', 'P'], want: 'w2', path: ['w1', 'w2', 'build', 'tests', 'w4', 'w2'],
  });

  await scenario('phone socket drops and reconnects, nobody acts', {
    act: () => mgr('P', (m) => { window.__old = m.units[0].ws; window.__old.close(); return true; }), idle: ['D1', 'D2', 'P'], want: 'w2',
  });
  check('...and the phone did reconnect', await mgr('P', (m) => m.units[0].ws !== window.__old && m.units[0].isConnected()));

  await scenario('phone reloads after the desktop moved on', {
    before: async () => {
      await pick('P', 'w1'); await sleep(2500);
      // The phone goes away; the person moves the desktop to another window.
      pages.pCtx = pages.P;
      await pages.P.page.goto('about:blank'); await sleep(500);
      await pick('D1', 'w4'); await sleep(2500);
    },
    act: async () => { delete pages.pCtx; await pages.P.page.goto(URL); await ready('P'); },
    idle: ['D1', 'D2', 'P'], want: 'w4',
  });

  await scenario('keyboard up and down on the phone after a reconnect', {
    act: async () => {
      for (const h of [520, 874, 520, 874]) { await pages.P.page.setViewportSize({ width: 402, height: h }); await sleep(700); }
    },
    idle: ['D1', 'D2', 'P'], want: 'w4',
  });

  await scenario('a desktop reloads while the phone is elsewhere', {
    before: async () => {
      await pick('D1', 'w2'); await sleep(2500);
      await pages.D2.page.goto('about:blank'); await sleep(500);
      await pick('P', 'build'); await sleep(2500);
    },
    act: async () => { await pages.D2.page.goto(URL); await ready('D2'); },
    idle: ['D1', 'D2', 'P'], want: 'build',
  });

  await scenario('a desktop socket drops while the phone types', {
    act: async () => {
      await mgr('D1', (m) => { m.units[0].ws.close(); return true; });
      await mgr('D2', (m) => { m.units[0].ws.close(); return true; });
      for (let i = 0; i < 8; i++) { await mgr('P', (m) => { m.units[0].sendMessage('1', 'x'); return true; }); await sleep(400); }
    },
    idle: ['D1', 'D2', 'P'], want: 'build',
  });

  // A stale copy: a page of the desktop profile that was away while both moved on.
  await scenario('a desktop that was away comes back with an old copy', {
    before: async () => {
      await pick('D1', 'w1'); await sleep(2500);
      await pages.D2.ctx.setOffline(true);
      await mgr('D2', (m) => { m.units[0].ws.close(); return true; });
      await sleep(500);
      await pick('P', 'w3'); await sleep(2500);
    },
    act: async () => { await pages.D2.ctx.setOffline(false); await sleep(1000); },
    idle: ['D1', 'D2', 'P'], want: 'w3', settle: 6000,
  });

  await scenario('a window closes under every page', {
    // The most recently used window is not the one tmux falls back to.
    before: async () => {
      await pick('P', 'editor'); await sleep(2000); await pick('P', 'w4'); await sleep(2500);
      for (const n of ['D1', 'D2', 'P']) await mgr(n, (m, id) => { m.noteAccess(id, m._metaFor(m.units[0], id)); return true; }, ids.tests);
      await sleep(1500);
    },
    act: async () => { tmux('kill-window', '-t', ids.w4); },
    idle: ['D1', 'D2', 'P'], want: () => current(),
  });
  check('...and dev is where tmux put it, not where a page did', trail.length === 2, trail.map(nameOf).join(' -> '));

  // An old copy of the desktop profile's layout reaching the pages (another desktop page that
  // was slow, or asleep, writing what it last saw).
  await scenario('an old desktop layout copy arrives while the phone is elsewhere', {
    before: async () => { await pick('P', 'w1'); await sleep(2500); },
    act: async () => {
      const opt = stateOption({});
      const blob = JSON.parse(tmux('show-options', '-gqv', opt));
      blob.rev = (blob.rev || 0) + 1;
      blob.split = { ...blob.split, primaryWindowId: `tmux:${ids.w2}`, primarySession: 'dev' };
      tmux('set-option', '-g', opt, JSON.stringify(blob));
    },
    idle: ['D1', 'D2', 'P'], want: 'w1',
  });

  // The rule's other side: a window the person closes HERE still moves this view on to the
  // most recently used one, and only this device does it.
  await pick('P', 'tests'); await sleep(2000);
  await pick('P', 'doomed'); await sleep(2500);
  const doomed = ids.doomed;
  // The most recently used window is not the one tmux would fall back to.
  await mgr('P', (m, id) => { m.noteAccess(id, m._metaFor(m.units[0], id)); return true; }, ids.build); await sleep(1000);
  await clearMoves();
  await mgr('P', (m, id) => { m.units[0].killWindow(id); return true; }, doomed);
  await sleep(4000);
  const mine = (await movesOf('P')).filter((m) => m.type === 'select-window');
  const others = [...await movesOf('D1'), ...await movesOf('D2')];
  console.log('\n--- a window closed on the phone');
  check('a window the person closes here moves this view on (and nobody else sends)',
    mine.length === 1 && current() === mine[0].arg && others.length === 0,
    `P ${mine.map((m) => nameOf(m.arg)).join(',')}, desktops ${others.length}, dev ${nameOf(current())}`);

  // Every desktop asleep while the person moves on the phone: the first one back holds an old copy.
  await scenario('a lone desktop comes back after being away', {
    before: async () => {
      await pick('D1', 'w1'); await sleep(2500);
      await pages.D1.page.goto('about:blank'); await pages.D2.page.goto('about:blank'); await sleep(500);
      await pick('P', 'w3'); await sleep(2500);
    },
    act: async () => { await pages.D1.page.goto(URL); await ready('D1'); },
    idle: ['D1', 'P'], want: 'w3',
  });
  await pages.D2.page.goto(URL); await ready('D2');

  // The phone's second app window takes the window the first showed while that one was off
  // screen; the first comes back.
  await scenario('the phone comes back to a window its second app window took', {
    before: async () => {
      await pick('P', 'w1'); await sleep(2500);
      await mgr('P', (m) => { m.setAway(true); return true; }); await sleep(800);
      await open('P2', { hosted: true, query: '?view=second' });
      await pick('P2', 'w1'); await sleep(2500);
      tmux('select-window', '-t', '=dev:w1'); await sleep(1500);
    },
    act: async () => { await mgr('P', (m) => { m.setAway(false); return true; }); },
    idle: ['D1', 'D2', 'P', 'P2'], want: 'w1',
  });
  await pages.P2.ctx.close(); delete pages.P2;

  // The phone's full-screen windows list, open while the host moves on, closed by the app's
  // layout (the keyboard, a fold): not a discard of anything the person browsed.
  const Z = { top: 0, right: 0, bottom: 0, left: 0 };
  const FULL = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating', panelFull: true };
  await scenario('the app\'s layout closes the full-screen windows list after the host moved on', {
    before: async () => {
      await pick('P', 'w2'); await sleep(2000);
      await pages.P.page.evaluate((p) => window.tmuxToGoHost.setProfile(p), FULL); await sleep(800);
      await pages.P.page.evaluate(() => window.tmuxToGoHost.command('toggleSidebar')); await sleep(1500);
      tmux('select-window', '-t', '=dev:w3'); await sleep(1500);
    },
    act: async () => { await pages.P.page.evaluate((p) => window.tmuxToGoHost.setProfile(p), { ...FULL, panelFull: false }); },
    idle: ['D1', 'D2', 'P'], want: 'w3',
  });

  await scenario('the server restarts and every page reconnects', {
    before: async () => { await pick('P', 'w3'); await sleep(2500); },
    act: async () => {
      const pid = execFileSync('pgrep', ['-o', '-f', '^/src/tmuxtogo-test'], { encoding: 'utf8' }).trim();
      const argv = require('fs').readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
      process.kill(Number(pid));
      await sleep(800);
      tmux('select-window', '-t', '=dev:w1');   // someone at the host meanwhile
      server = spawn(argv[0], argv.slice(1), { stdio: 'ignore', env: { ...process.env, TMUXTOGO_SOCKET: SOCK, TMUXTOGO_SESSION: 'dev' } });
    },
    idle: ['D1', 'D2', 'P'], want: 'w1', settle: 9000,
  });

  // Another session, then a reconnect: the device may return to its own session (moving
  // only its own client), never changing which window anything shows.
  const opsWin = {};
  for (const line of tmux('list-windows', '-t', '=ops', '-F', '#{window_name} #{window_id}').split('\n')) {
    const [n, id] = line.split(' '); opsWin[n] = id; ids[n] = id;
  }
  await pick('P', 'logs', 'ops'); await sleep(2500);
  ids.htop = opsWin.htop;
  await clearMoves();
  console.log('\n--- phone in another session reconnects after that session moved');
  await mgr('P', (m) => { m.units[0].ws.close(); return true; });
  tmux('select-window', '-t', '=ops:htop');   // someone at the host, while the phone is away
  await sleep(5000);
  const pm = await movesOf('P');
  for (const mv of pm) console.log(`   sent: P ${mv.type} ${nameOf(mv.arg)} via ${mv.path}`);
  check('the phone returns to its session', await mgr('P', (m) => (m.units[0].layout.sessionBase || m.units[0].layout.sessionName) === 'ops'));
  check('...without selecting a window there', !pm.some((m) => m.type === 'select-window') && current('ops') === opsWin.htop,
    `ops on ${nameOf(current('ops'))}`);

  // Item 333: a click on a SESSION row only lists that session's windows. No select-window or
  // switch-session leaves any page, tmux's current windows stay, and a window row then picks as before.
  {
    console.log('\n--- a session row click lists its windows and selects nothing (flat list, then tree)');
    const sb = (fn, arg) => mgr('D1', (m, a) => { const n = m.sidebar; return eval(a.f)(n, n.shadowRoot, a.a); }, { f: fn.toString(), a: arg });
    const devNow = current('dev'), opsNow = current('ops');
    const settle = async () => { await sleep(1500); };
    await sb((n) => { n.collapsed = false; return true; }); await settle();
    if (await sb((n) => n.treeView)) { await sb((n) => { n.toggleTree(); return true; }); await settle(); }
    await clearMoves();
    await sb((n, r) => { r.querySelector('.session-tab[data-sname="ops"]').click(); return true; }); await settle();
    const flat = await sb((n, r) => [...r.querySelectorAll('.window-tab[data-win]')].map((e) => e.dataset.sess + ':' + e.dataset.win));
    check('333 flat: the session row click lists that session\'s windows', flat.length > 0 && flat.every((x) => x.startsWith('ops:')), flat.join(' '));
    const mv1 = await movesOf('D1');
    check('333 flat: ...and sends no select-window or switch-session', mv1.length === 0, mv1.map((m) => m.type + ' ' + m.arg).join(', '));
    check('333 flat: ...tmux current windows and the shown window are unchanged', current('dev') === devNow && current('ops') === opsNow && await shownBy('D1') === devNow,
      `dev ${nameOf(current('dev'))} ops ${nameOf(current('ops'))}`);
    // picking a window of the listed session still focuses it.
    await sb((n, r) => { r.querySelector('.window-tab:not(.active)').click(); return true; }); await sleep(2500);
    const mv2 = await movesOf('D1');
    check('333 flat: picking a window row afterwards still selects it', mv2.some((m) => m.type === 'select-window' || m.type === 'switch-session'), mv2.map((m) => m.type).join(','));
    // tree: a folded session unfolds, nothing is sent.
    await sb((n) => { n.toggleTree(); return true; }); await settle();
    const treeNow = await sb((n) => n.treeView);
    const ownNow = await mgr('D1', (m) => m.units[0].layout.sessionBase || m.units[0].layout.sessionName);
    const target = ownNow === 'ops' ? 'dev' : 'ops';
    await sb((n, r, t) => { n.treeCollapsed = new Set([t]); return true; }, target); await settle();
    await clearMoves();
    const hid = await sb((n, r, t) => r.querySelectorAll(`.window-tab[data-sess="${t}"]`).length, target);
    await sb((n, r, t) => { r.querySelector(`.session-tab[data-sname="${t}"]`).click(); return true; }, target); await settle();
    const shown = await sb((n, r, t) => r.querySelectorAll(`.window-tab[data-sess="${t}"]`).length, target);
    const mv3 = await movesOf('D1');
    check('333 tree: a folded session row click unfolds it', treeNow === true && hid === 0 && shown > 0, `tree ${treeNow} before ${hid} after ${shown}`);
    check('333 tree: ...and sends no select-window or switch-session', mv3.length === 0, mv3.map((m) => m.type).join(','));
    // put everything back for the scenarios after this one.
    await sb((n) => { n.toggleTree(); n.treeCollapsed = new Set(); return true; }); await settle();
    tmux('select-window', '-t', opsNow); tmux('select-window', '-t', devNow);
    await pick('D1', nameOf(devNow)); await sleep(2500);
  }

  await tmuxOwns();

  clearInterval(sampler);
  await browser.close();
  server?.kill();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

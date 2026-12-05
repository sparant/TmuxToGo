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
// BASE sends on a split region's own grouped session are not this driver's subject.
// Run exactly like run.sh does, with DRIVER=verify-shared-window.js (WT_RECONNECT_TIME=1).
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
  window.webkit = { messageHandlers: { webtmuxHost: {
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
      await pages.P.page.evaluate((p) => window.webtmuxHost.setProfile(p), FULL); await sleep(800);
      await pages.P.page.evaluate(() => window.webtmuxHost.command('toggleSidebar')); await sleep(1500);
      tmux('select-window', '-t', '=dev:w3'); await sleep(1500);
    },
    act: async () => { await pages.P.page.evaluate((p) => window.webtmuxHost.setProfile(p), { ...FULL, panelFull: false }); },
    idle: ['D1', 'D2', 'P'], want: 'w3',
  });

  await scenario('the server restarts and every page reconnects', {
    before: async () => { await pick('P', 'w3'); await sleep(2500); },
    act: async () => {
      const pid = execFileSync('pgrep', ['-o', '-f', '^/src/webtmux-test'], { encoding: 'utf8' }).trim();
      const argv = require('fs').readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
      process.kill(Number(pid));
      await sleep(800);
      tmux('select-window', '-t', '=dev:w1');   // someone at the host meanwhile
      server = spawn(argv[0], argv.slice(1), { stdio: 'ignore', env: { ...process.env, WEBTMUX_SOCKET: SOCK, WEBTMUX_SESSION: 'dev' } });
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

  clearInterval(sampler);
  await browser.close();
  server?.kill();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

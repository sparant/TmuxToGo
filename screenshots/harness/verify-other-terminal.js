// Verification driver: the other terminal (resources/js/other-terminal.js, SplitManager
// "the other terminal", host-bridge.js command otherTerminal and profile field views),
// driven through the host bridge the way the iPhone app drives it. Chromium and WebKit.
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, recording every message)
// gives the page the closed phone's profile (recents only, all four controls hosted,
// 382×678 with touch) with views 'two'. A wrapper on WebSocket counts every socket made.
//
// Part F — first use and memory (Chromium, on a fresh tmux server):
//   • after visits to server, build and editor (editor shown), turning the other terminal
//     on opens it on build: the most recent window not on screen;
//   • moved to tests, its window is in the view profile's blob in tmux
//     (@ttg_state_iphone-default, section otherTerminal) and in state.otherTerminal;
//   • the main terminal then visits server and editor again (server is now the most
//     recent window not on screen), the page is reloaded, and the other terminal turned on
//     opens on tests, the one it remembers.
//
// Part N — no way to make a third view (each browser):
//   • hello lists the feature otherTerminal and the command; the profile echo has views
//     'two'; the settings snapshot has no tools.split and runAction('tools.split') answers
//     false; with the full toolbar the tools tray has no split button;
//   • ⌃⌥⏎, ⌃⌥%, ⌃⌥", ⌃⌥V (the chooser stays shut), ⌃⌥⌫ and ⌃⌥X make or close no view, with
//     the other terminal off and with it on (stacked); a split-pick from the chooser, the
//     path every split menu and drag ends in, makes none (⌃⌥X with it on is part C's);
//   • the desktop is unchanged: the same page with a profile without views gets the split
//     button back and ⌃⌥⏎ splits (then the new view is closed with ⌃⌥X).
//
// Part C — closing one of the two by hand (worklist item 157; each browser, no view applied,
// so the page does it itself; with a view it is the app's intent, test/view-apply.test.mjs):
//   • side by side, each view's touch menu ("⋯") has no "Close this view" row: its header ×
//     is labelled "Close this view" and closes that view;
//   • the other one's menu × closes it: the other terminal goes off (state on false), the main
//     terminal is alone on screen and keeps its window, the other is parked, no socket made;
//   • on again, the main one's menu × closes it: the other terminal goes off and the main
//     terminal now shows the window the other showed (the parked other takes the main's);
//   • on again, ⌃⌥X closes the focused (other) one the same way;
//   • with one view drawn (off) no head offers close (a menu's × only dismisses).
// BREAK=close serves split-manager.js with the head's close of a live view doing nothing and
// no promote: part C must fail.
//
// Part A — each arrangement, switching instant (each browser):
//   • replace: on, the other view fills the split area and has the focus, the main view is
//     parked (in the page, not drawn, its socket open, its size kept); off, the reverse;
//     five flips in all; through it all no socket is made, closed or replaced, both stay
//     open, and neither terminal's columns and rows change; the switch is done when the
//     command returns (the boxes are measured in the same task);
//   • stacked: the two top and bottom, half each, inside the split area; a tap on each
//     focuses it; off parks the other and the main fills the area;
//   • sideBySide: left and right, half each;
//   • state.otherTerminal says on and the arrangement each time;
//   • panel (a book split: a panel region on the right, the toolbar row in it): on, the
//     other view fills the panel region under the row, the main view stays on the terminal
//     side, the region shows no panel; showPanel('windows') puts the sidebar there and the
//     other terminal goes off (parked), state on false; away closes it and its socket.
//
// Part H — the hand-off to a second app window (Chromium):
//   • state.mainWindow names the main terminal's window; state.otherTerminal its window;
//   • away frees the other terminal's window; a view page opened at
//     /?view=other&start=<that window>&startSession=<its session> shows exactly that window,
//     and its state.mainWindow says so;
//   • moved to another window and reloaded with the same start, it starts on the start
//     window again, not on the one its saved layout names;
//   • moved to a third window (its state.mainWindow follows), closed, and that window handed
//     back to the first page (otherTerminal { window, session, on, arrange }): the first page's
//     other terminal shows it.
// BREAK=start serves split-manager.js without the start window; BREAK=mainwindow serves
// host-bridge.js with state.mainWindow always null: part H must fail under each.
//
// BREAK=cap serves the page with the two-views cap ignored (host-bridge.js does not pass
// it on, split-manager.js does not read it at boot): part N must fail. BREAK=other serves
// host-bridge.js answering false to otherTerminal: parts F and A must fail.
// Part V — the app's view carries the other terminal, the focus and the pinned bar's dock
// (HANDOFF-press.md in the iPhone app; Chromium and WebKit, the closed phone, views 'two'):
//   • hello lists viewOtherTerminal and viewFocus, and its state the saved Float/Mount (pinsSaved);
//   • a view with otherTerminal { shown, arrange: 'stacked' } puts it up with no command;
//   • a tap (mousedown) in the other terminal's region posts { intent: 'focus', terminal:
//     'other', rev } and the focus stays on the main one; the next view's focus: 'other' moves it;
//   • the pinned bar's Float (its setBarOverlay, where every Float/Mount route ends) posts
//     { intent: 'dockPinnedBar', docked: false, rev } and the bar stays mounted; the next view's
//     pinnedBar.docked false floats it, the saved Float/Mount value untouched;
//   • a view with otherTerminal shown false parks it again;
//   • item 217: a finger tap on the terminal without the focus posts the focus intent only (no
//     raiseKeyboard, no cursorTap); a finger tap on the focused one raises the keyboard, no intent.
// Part A's panel arrangement (item 216): the focus frame is on the focused terminal only, the
// other one in the panel region included, and follows a tap.
// BREAK=focustap serves terminal-unit.js without the focus-only tap: part V must fail.
// BREAK=ring serves index.html without the panel region's focus frame: part A must fail.
// BREAK=viewother serves host-bridge.js without the view's other terminal: part V must fail.
// Run exactly like run.sh does, with DRIVER=verify-other-terminal.js.
const { chromium, webkit } = require('playwright');
const { execFileSync } = require('child_process');
const { stateOption } = require('./state-option.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let tag = '';
function check(name, ok, detail = '') {
  results.push({ name: `${tag}${name}`, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag}${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const PHONE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, sidebar: 'floating', views: 'two' };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
  // Count every socket the page makes.
  const W = window.WebSocket;
  window.__wsMade = 0;
  window.WebSocket = class extends W { constructor(...a) { super(...a); window.__wsMade++; } };
};

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].type === 'state' || all[i].type === 'hello') return all[i].state;
  return null;
};
async function stateUntil(page, pred, ms = 5000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await lastState(page);
    if (s && pred(s)) return s;
    await sleep(100);
  }
  return s;
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  let v = null;
  while (Date.now() - t0 < ms) {
    v = await fn();
    if (v) return v;
    await sleep(150);
  }
  return v;
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p);

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  const swap = async (glob, pairs) => ctx.route(glob, async (route) => {
    const res = await route.fetch();
    let body = await res.text();
    for (const [from, to] of pairs) body = body.replace(from, to);
    await route.fulfill({ response: res, body });
  });
  if (process.env.BREAK === 'cap') {
    await swap('**/js/host-bridge.js', [["manager.setViewsCap?.(profile.views === 'two');", '']]);
    await swap('**/js/split-manager.js', [["globalThis.__tmuxToGoHostInit?.profile?.views === 'two'", 'false']]);
  }
  if (process.env.BREAK === 'start') {
    await swap('**/js/split-manager.js', [['if (this._startWindow) return { ...this._startWindow };', ''],
      ['if (this._startWindow) saved = { ...saved, primaryWindowId: null, primarySession: null };', '']]);
  }
  if (process.env.BREAK === 'mainwindow') {
    await swap('**/js/host-bridge.js', [['st.mainWindow = isObj(mw) ? copy(mw) : null;', 'st.mainWindow = null;']]);
  }
  if (process.env.BREAK === 'close') {
    await swap('**/js/split-manager.js', [['if (this._viewsCap && this.units.includes(view)) return this.closeTwoView(view);', 'if (this._viewsCap && this.units.includes(view)) return false;'],
      ['this.moveWindowTo(this.units[0], promoted.id, promoted.session);', '']]);
  }
  if (process.env.BREAK === 'viewother') {
    await swap('**/js/host-bridge.js', [['if (otherOn && v.otherTerminal && profile.views', 'if (false && otherOn && v.otherTerminal && profile.views']]);
  }
  if (process.env.BREAK === 'focustap') {
    await swap('**/js/terminal-unit.js', [["e.touches.length === 0 && this._focusTapOnly(e)) {", "e.touches.length === 0 && false) {"]]);
  }
  if (process.env.BREAK === 'ring') {
    await swap('**/', [['body.ttg-two-drawn .region.focused::before {', 'body.ttg-two-drawn-off .region.focused::before {']]);
  }
  if (process.env.BREAK === 'other') {
    await swap('**/js/host-bridge.js', [["if (!otherOn || !isObj(args) || typeof manager.otherTerminal !== 'function'", 'if (true || !otherOn || !isObj(args)']]);
  }
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

// Everything about the two views, read in one task.
const look = (page) => page.evaluate(() => {
  const m = window.splitManager;
  if (!m) return { n: -1, focused: -1, area: null, units: [], wsMade: window.__wsMade, sameWs: false, chooser: false };
  const r = (el) => { const b = el.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
  const units = m.units.map((u) => ({
    rect: r(u.region),
    term: r(u.region.querySelector('.region-term') || u.region),
    hidden: getComputedStyle(u.region).visibility === 'hidden',
    inDoc: document.contains(u.region),
    inPanel: !!u.region.closest('#ttg-other-panel'),
    parked: !!u.region.closest('.split-park'),
    open: u.ws?.readyState === 1,
    cols: u.terminal?.cols, rows: u.terminal?.rows,
    win: u.layout?.activeWindowId || null,
    closable: !!u.head?.closable,
    closeBtn: !!u.head?.renderRoot?.querySelector('.tbtn.close'),
    // The focus frame (index.html, `.region.focused::before`): 'solid' while it is drawn. Only a
    // generated frame counts (content set), so a rule giving every ::before a border does not.
    ring: ((cs) => (cs.content && cs.content !== 'none' && cs.content !== 'normal' ? cs.borderTopStyle : 'none'))(getComputedStyle(u.region, '::before')),
  }));
  return {
    n: m.units.length,
    focused: m.units.indexOf(m.focusedUnit),
    area: r(m.splitRoot),
    units,
    wsMade: window.__wsMade,
    sameWs: Array.isArray(window.__ws0) && window.__ws0.length === m.units.length && m.units.every((u, i) => u.ws === window.__ws0[i]),
    chooser: !!m.splitChooser?.open,
  };
});
const keepWs = (page) => page.evaluate(() => { window.__ws0 = window.splitManager.units.map((u) => u.ws); });
// Run a command and measure in the same task: the switch is done when it returns.
const cmdLook = (page, args) => page.evaluate((a) => {
  const ok = window.tmuxToGoHost.command('otherTerminal', a);
  const m = window.splitManager;
  const vis = m.units.map((u) => getComputedStyle(u.region).visibility !== 'hidden' && document.contains(u.region) && u.region.getBoundingClientRect().width > 0);
  return { ok, vis, focused: m.units.indexOf(m.focusedUnit) };
}, args);

const near = (a, b, tol = 3) => Math.abs(a - b) <= tol;
const inside = (a, b, tol = 2) => a.x >= b.x - tol && a.y >= b.y - tol && a.x + a.w <= b.x + b.w + tol && a.y + a.h <= b.y + b.h + tol;

function windowIds() {
  const ids = {};
  for (const line of tmux('list-windows', '-a', '-F', '#{window_id} #{session_name}:#{window_name}').trim().split('\n')) {
    const [id, name] = line.split(' ');
    ids[name] = id;
  }
  return ids;
}
const goTo = (page, id) => page.evaluate((id) => window.splitManager.goToWindow(id), id);
const mainWin = (page) => page.evaluate(() => window.splitManager.units[0]?.layout?.activeWindowId || null);
const otherWin = (page) => page.evaluate(() => window.splitManager.units[1]?.layout?.activeWindowId || null);

// Up when hello has gone and the main terminal has its first layout (a loaded machine
// can take a while: wait on those signals, not on a fixed time).
const isUp = (page) => page.evaluate(() => !!(window.__hostMsgs || []).find((x) => x.type === 'hello')
  && !!window.splitManager?.units?.[0]?.isConnected?.() && !!window.splitManager.units[0].layout).catch(() => false);
async function boot(page, reload = false) {
  if (reload) await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  else await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const up = await until(() => isUp(page), 45000);
  if (!up) console.log('FAIL  page not up within 45 s');
  await sleep(1500);
}

// ---- part F: first use, and the window remembered across a reload ------------------

async function partF(browser, errors) {
  tag = 'F: ';
  const W = windowIds();
  const { ctx, page } = await newPage(browser, { viewport: { width: 382, height: 678 }, isMobile: true, hasTouch: true }, PHONE, errors);
  await boot(page);
  for (const name of ['dev:server', 'dev:build', 'dev:editor']) {
    await goTo(page, W[name]);
    await until(async () => (await mainWin(page)) === W[name]);
    await sleep(500);
  }
  check('the main terminal shows editor after visits to server, build, editor', (await mainWin(page)) === W['dev:editor'], await mainWin(page));
  const ok = await cmd(page, 'otherTerminal', { on: true, arrange: 'stacked' });
  await until(async () => (await otherWin(page)) !== null);
  await sleep(800);
  check('first use opens on the most recent window not on screen (build)', ok === true && (await otherWin(page)) === W['dev:build'],
    JSON.stringify({ ok, other: await otherWin(page), want: W['dev:build'] }));
  // Move the other terminal to tests.
  await page.evaluate(() => window.splitManager.focus(window.splitManager.units[1]));
  await goTo(page, W['dev:tests']);
  await until(async () => (await otherWin(page)) === W['dev:tests']);
  const s = await stateUntil(page, (st) => st.otherTerminal?.window === W['dev:tests']);
  check('moved to tests: state.otherTerminal says so', s?.otherTerminal?.window === W['dev:tests'], JSON.stringify(s?.otherTerminal));
  const kept = await until(() => {
    const raw = tmux('show-options', '-gqv', stateOption({ hosted: true }));
    // Stored as its item ref ('tmux:@N', item 106).
    try { return JSON.parse(raw)?.otherTerminal?.window === `tmux:${W['dev:tests']}` ? raw : null; } catch { return null; }
  });
  check('…and the view profile blob in tmux keeps it as an item ref (section otherTerminal)', !!kept);
  // The main terminal makes server the most recent window not on screen.
  await page.evaluate(() => window.splitManager.focus(window.splitManager.units[0]));
  for (const name of ['dev:server', 'dev:editor']) {
    await goTo(page, W[name]);
    await until(async () => (await mainWin(page)) === W[name]);
    await sleep(500);
  }
  await boot(page, true);
  const pickNow = await page.evaluate(() => window.splitManager._pickWindowFor(null)?.id || null);
  check('after the reload the most recent window not on screen is server (so memory is what decides)', pickNow === W['dev:server'], pickNow);
  await cmd(page, 'otherTerminal', { on: true, arrange: 'stacked' });
  await until(async () => (await otherWin(page)) !== null);
  await sleep(800);
  check('after a reload the other terminal opens on tests, the window it remembers', (await otherWin(page)) === W['dev:tests'],
    JSON.stringify({ other: await otherWin(page), want: W['dev:tests'] }));
  await ctx.close();
}

// ---- part N: no way to make a third view; the desktop unchanged ---------------------

const chords = [
  ['Control+Alt+Enter', '⌃⌥⏎'], ['Control+Alt+Shift+Digit5', '⌃⌥%'], ["Control+Alt+Shift+Quote", '⌃⌥"'],
  ['Control+Alt+KeyV', '⌃⌥V'], ['Control+Alt+Backspace', '⌃⌥⌫'], ['Control+Alt+KeyX', '⌃⌥X'],
];

async function partN(browser, name, errors) {
  tag = `N/${name}: `;
  const { ctx, page } = await newPage(browser, { viewport: { width: 382, height: 678 }, isMobile: true, hasTouch: true }, PHONE, errors);
  await boot(page);
  const hello = (await msgs(page)).find((x) => x.type === 'hello');
  check('hello lists otherTerminal (feature and command) and echoes views two',
    hello?.features?.includes('otherTerminal') && hello?.commands?.includes('otherTerminal') && hello?.profile?.views === 'two',
    JSON.stringify({ f: hello?.features?.includes('otherTerminal'), v: hello?.profile?.views }));
  const snap = await page.evaluate(() => window.tmuxToGoHost.getSettings());
  const hasSplit = !!snap?.entries?.find?.((e) => e.id === 'tools.split') || !!(snap?.entries && snap.entries['tools.split']);
  check('the settings snapshot has no tools.split', !!snap && !hasSplit);
  check("runAction('tools.split') answers false and makes no view",
    (await cmd(page, 'runAction', { id: 'tools.split', value: 'row' })) === false && (await look(page)).n === 1);

  const tryAll = async (want, when, list = chords) => {
    for (const [keys, label] of list) {
      await page.evaluate(() => window.splitManager.units[0].terminal.focus());
      await page.keyboard.press(keys);
      await sleep(250);
      const L = await look(page);
      check(`${label} ${when}: still ${want} view(s), no chooser`, L.n === want && !L.chooser, JSON.stringify({ n: L.n, chooser: L.chooser }));
      if (L.chooser) await page.keyboard.press('Escape');
    }
    const picked = await page.evaluate(() => {
      const m = window.splitManager;
      m.splitChooser.dispatchEvent(new CustomEvent('split-pick', { detail: { dir: 'row', span: false } }));
      return { add: m.splitAdd('col'), n: m.units.length };
    });
    check(`a split pick and splitAdd ${when} make no view`, picked.add === null && picked.n === want, JSON.stringify(picked));
  };
  await tryAll(1, 'with the other terminal off');
  await cmd(page, 'otherTerminal', { on: true, arrange: 'stacked' });
  await until(() => page.evaluate(() => !!window.splitManager.units[1]?.isConnected?.()));
  await sleep(600);
  // ⌃⌥X with it on closes one of the two (part C).
  await tryAll(2, 'with it on (stacked)', chords.filter(([k]) => k !== 'Control+Alt+KeyX'));

  // The full toolbar's tools tray, capped and not.
  const trayHasSplit = async () => {
    await cmd(page, 'toggleTools');
    await sleep(500);
    const has = await page.evaluate(() => !!window.splitManager.toolbar.renderRoot.querySelector('[data-tool="tools.split"]'));
    await cmd(page, 'toggleTools');
    await sleep(300);
    return has;
  };
  await cmd(page, 'otherTerminal', { on: false });
  await setProfile(page, { views: 'two' });
  await sleep(500);
  check('the full toolbar, capped: the tools tray has no split button', (await trayHasSplit()) === false);
  // The desktop: no views field.
  await setProfile(page, {});
  await sleep(500);
  check('without views: the split button is back', (await trayHasSplit()) === true);
  const snap2 = await page.evaluate(() => window.tmuxToGoHost.getSettings());
  check('without views: tools.split is in the snapshot again', !!snap2?.entries?.find?.((e) => e.id === 'tools.split'));
  const n0 = (await look(page)).n;
  await page.evaluate(() => window.splitManager.units[0].terminal.focus());
  await page.keyboard.press('Control+Alt+Enter');
  const n1 = await until(async () => { const n = (await look(page)).n; return n > n0 ? n : null; }, 3000);
  check('without views: ⌃⌥⏎ splits as on the desktop', n1 === n0 + 1, `${n0} -> ${n1}`);
  await sleep(800);
  await page.keyboard.press('Control+Alt+KeyX');
  const n2 = await until(async () => { const n = (await look(page)).n; return n === n0 ? n : null; }, 3000);
  check('without views: ⌃⌥X closes it again', n2 === n0, `${n2}`);
  await ctx.close();
}

// ---- part C: closing one of the two by hand (item 157) ------------------------------

async function partC(browser, name, errors) {
  tag = `C/${name}: `;
  const { ctx, page } = await newPage(browser, { viewport: { width: 678, height: 382 }, isMobile: true, hasTouch: true }, PHONE, errors);
  await boot(page);
  const on = async () => {
    await cmd(page, 'otherTerminal', { on: true, arrange: 'sideBySide' });
    await until(() => page.evaluate(() => {
      const u = window.splitManager.units[1];
      return !!u?.isConnected?.() && !!u.layout?.activeWindowId && u.layout.activeWindowId !== window.splitManager.units[0].layout?.activeWindowId;
    }), 15000);
    await sleep(600);   // the heads are painted on the next frame
  };
  // The view's touch menu: open it from its "⋯" and tap the header × (labelled "Close this
  // view"). False when the menu has a close row, or its × is a plain dismiss.
  const closeByHead = async (i) => {
    const r = await page.evaluate((i) => {
      const head = window.splitManager.units[i].head;
      const more = head.renderRoot.querySelector('.ttg-more');
      if (!more) return { ok: false, why: 'no menu button' };
      more.click();
      const layer = head._itemMenu?.layer;
      const root = layer?.shadowRoot;
      const x = root?.querySelector('.panel .head .close');
      const rows = [...(root?.querySelectorAll('.rows .item') || [])].map((b) => b.textContent.trim());
      if (!x) return { ok: false, why: 'no menu', rows };
      const label = x.getAttribute('aria-label');
      if (rows.some((t) => /Close this view/.test(t))) return { ok: false, why: 'a close row', rows };
      if (label !== 'Close this view') return { ok: false, why: `x labelled ${label}`, rows };
      x.click();
      return { ok: true, rows };
    }, i);
    if (!r.ok) console.log(`      menu: ${JSON.stringify(r)}`);
    return r.ok;
  };
  const offAlone = async (why) => {
    const s = await stateUntil(page, (st) => st.otherTerminal?.on === false, 5000);
    check(`${why}: the other terminal is off (state)`, s?.otherTerminal?.on === false, JSON.stringify(s?.otherTerminal));
    const L = await look(page);
    const main = L.units[0];
    check(`${why}: the main terminal alone fills the area`, !!main && !main.parked && main.inDoc
      && near(main.rect.w, L.area.w, 4) && L.units.slice(1).every((u) => u.parked || !u.inDoc), JSON.stringify({ area: L.area, units: L.units.map((u) => [u.rect, u.parked]) }));
    return L;
  };

  await on();
  let L = await look(page);
  check('side by side: both heads offer close', L.units.length === 2 && L.units.every((u) => u.closable), JSON.stringify(L.units.map((u) => u.closable)));
  const mw = L.units[0].win;
  const ow = L.units[1].win;
  await keepWs(page);
  const made = L.wsMade;
  check("the other one's menu: no close row, its × closes the view", await closeByHead(1));
  L = await offAlone('the other closed');
  check('the other closed: the main terminal keeps its window', L.units[0].win === mw, JSON.stringify({ main: L.units[0].win, mw }));
  check('the other closed: no socket made or replaced', L.wsMade === made && L.sameWs, JSON.stringify({ made, now: L.wsMade, same: L.sameWs }));
  L = await look(page);
  check('one view drawn: no head offers close', L.units.every((u) => !u.closable), JSON.stringify(L.units.map((u) => u.closable)));

  await on();
  const ow2 = await otherWin(page);
  check('on again: the other terminal shows the window it had', ow2 === ow, JSON.stringify({ ow, ow2 }));
  check("the main one's menu: no close row, its × closes the view", await closeByHead(0));
  await offAlone('the main closed');
  const promoted = await until(async () => ((await mainWin(page)) === ow2 ? ow2 : null), 8000);
  check('the main closed: the main terminal now shows the window the other showed', promoted === ow2,
    JSON.stringify({ main: await mainWin(page), want: ow2 }));
  const traded = await until(async () => ((await otherWin(page)) === mw ? mw : null), 8000);
  check("the main closed: the parked other terminal took the main one's window", traded === mw,
    JSON.stringify({ other: await otherWin(page), want: mw }));

  await on();
  await page.evaluate(() => { const m = window.splitManager; m.focus(m.units[1]); m.units[1].terminal.focus(); });
  await page.keyboard.press('Control+Alt+KeyX');
  await offAlone('⌃⌥X on the other');
  await ctx.close();
}

// ---- part A: each arrangement, both sockets live ------------------------------------

async function partA(browser, name, errors) {
  tag = `A/${name}: `;
  const { ctx, page } = await newPage(browser, { viewport: { width: 382, height: 678 }, isMobile: true, hasTouch: true }, PHONE, errors);
  await boot(page);

  // replace
  let r = await cmdLook(page, { on: true, arrange: 'replace' });
  check('replace on answers true; when it returns the other view is shown and focused, the main one not',
    r.ok === true && r.vis[1] === true && r.vis[0] === false && r.focused === 1, JSON.stringify(r));
  await until(() => page.evaluate(() => !!window.splitManager.units[1]?.isConnected?.() && !!window.splitManager.units[1].layout));
  await sleep(1200);
  let s = await stateUntil(page, (st) => st.otherTerminal?.on === true && st.otherTerminal.arrange === 'replace');
  check('state.otherTerminal: on, replace, with its window', s?.otherTerminal?.on === true && s.otherTerminal.arrange === 'replace' && /^@/.test(s.otherTerminal.window || ''),
    JSON.stringify(s?.otherTerminal));
  let L = await look(page);
  check('the other view fills the split area; the main view is parked, in the page, not drawn, its socket open',
    L.n === 2 && near(L.units[1].rect.w, L.area.w) && near(L.units[1].rect.h, L.area.h) && L.units[0].parked && L.units[0].hidden && L.units[0].inDoc
    && L.units[0].open && L.units[1].open, JSON.stringify(L));
  check('the parked view keeps the size of the area (nothing re-fits)', near(L.units[0].rect.w, L.area.w) && near(L.units[0].rect.h, L.area.h), JSON.stringify(L.units[0].rect));
  await keepWs(page);
  const made = L.wsMade;
  const sizes = L.units.map((u) => `${u.cols}x${u.rows}`).join(',');
  let flipsOk = true;
  const flips = [];
  for (let i = 0; i < 5; i++) {
    const on = i % 2 === 1;
    r = await cmdLook(page, { on });
    const want = on ? [false, true] : [true, false];
    const good = r.ok && r.vis[0] === want[0] && r.vis[1] === want[1] && r.focused === (on ? 1 : 0);
    flips.push({ on, ...r });
    if (!good) flipsOk = false;
    await sleep(300);
  }
  check('five flips (ending off): each done when the command returns, the shown one focused', flipsOk, JSON.stringify(flips));
  await sleep(1500);
  L = await look(page);
  check('through the flips no socket was made or replaced and both are open (no reconnect)',
    L.wsMade === made && L.sameWs && L.units.every((u) => u.open), JSON.stringify({ made, now: L.wsMade, same: L.sameWs }));
  check("neither terminal's columns and rows changed", L.units.map((u) => `${u.cols}x${u.rows}`).join(',') === sizes, `${sizes} -> ${L.units.map((u) => `${u.cols}x${u.rows}`).join(',')}`);
  check('off: the main view fills the area, the other parked', !L.units[0].hidden && near(L.units[0].rect.h, L.area.h) && L.units[1].parked && L.units[1].hidden, JSON.stringify(L.units.map((u) => [u.parked, u.hidden])));

  // stacked
  r = await cmdLook(page, { on: true, arrange: 'stacked' });
  await sleep(400);
  L = await look(page);
  const [a, b] = L.units.map((u) => u.rect);
  check('stacked: both shown, main on top, the other below, half each, inside the area',
    r.ok && r.vis[0] && r.vis[1] && a.y < b.y && a.y + a.h <= b.y + 2 && near(a.h, b.h, 6) && near(a.w, L.area.w) && near(b.w, L.area.w) && inside(a, L.area) && inside(b, L.area),
    JSON.stringify({ a, b, area: L.area }));
  s = await stateUntil(page, (st) => st.otherTerminal?.on === true && st.otherTerminal.arrange === 'stacked');
  check('state.otherTerminal: on, stacked', s?.otherTerminal?.arrange === 'stacked' && s.otherTerminal.on === true);
  await page.touchscreen.tap(a.x + a.w / 2, a.y + a.h / 2);
  await sleep(400);
  const f0 = (await look(page)).focused;
  await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(400);
  const f1 = (await look(page)).focused;
  check('a tap on each terminal focuses it', f0 === 0 && f1 === 1, `${f0}, ${f1}`);
  // keyboard up (the host's bottom inset): only the focused terminal, filling the area above it
  const area0 = L.area;
  await setProfile(page, { ...PHONE, insets: { top: 0, right: 0, bottom: 300, left: 0 } });
  await sleep(500);
  L = await look(page);
  const shown = L.units.map((u, i) => (u.hidden || u.parked ? -1 : i)).filter((i) => i >= 0);
  check('keyboard up, stacked: only the focused terminal shows, the other parked', shown.length === 1 && shown[0] === L.focused && L.focused === 1,
    JSON.stringify({ shown, focused: L.focused }));
  const fr = L.units[shown[0]]?.rect;
  check('…and it fills the area above the keyboard (about twice a half)', !!fr && near(fr.h, L.area.h) && near(fr.w, L.area.w) && L.area.h < area0.h - 200 && fr.h > (area0.h - 300) * 0.9,
    JSON.stringify({ fr, area: L.area, area0 }));
  await setProfile(page, { ...PHONE });
  await sleep(500);
  L = await look(page);
  const [a2, b2] = L.units.map((u) => u.rect);
  check('keyboard down: both are back, top and bottom, focus unchanged', !L.units[0].hidden && !L.units[1].hidden && a2.y < b2.y && near(a2.h, b2.h, 6) && L.focused === 1,
    JSON.stringify({ a2, b2, focused: L.focused }));
  r = await cmdLook(page, { on: false });
  L = await look(page);
  check('stacked off: the main view fills the area, the other parked, focus on main',
    r.ok && r.vis[0] && !r.vis[1] && near(L.units[0].rect.h, L.area.h) && L.units[1].parked && r.focused === 0, JSON.stringify(r));

  // sideBySide
  r = await cmdLook(page, { on: true, arrange: 'sideBySide' });
  await sleep(400);
  L = await look(page);
  const [c, d] = L.units.map((u) => u.rect);
  check('sideBySide: main on the left, the other on the right, half each',
    r.ok && r.vis[0] && r.vis[1] && c.x < d.x && c.x + c.w <= d.x + 2 && near(c.w, d.w, 6) && near(c.h, L.area.h) && near(d.h, L.area.h),
    JSON.stringify({ c, d, area: L.area }));
  s = await stateUntil(page, (st) => st.otherTerminal?.arrange === 'sideBySide');
  check('state.otherTerminal: on, sideBySide', s?.otherTerminal?.arrange === 'sideBySide' && s.otherTerminal.on === true);
  await cmd(page, 'otherTerminal', { on: false });
  await sleep(1000);
  L = await look(page);
  check('after every arrangement still no socket made or replaced, both open', L.wsMade === made && L.sameWs && L.units.every((u) => u.open),
    JSON.stringify({ made, now: L.wsMade, same: L.sameWs }));

  // panel (a book split)
  await page.setViewportSize({ width: 1100, height: 720 });
  const region = { x: 560, y: 0, width: 540, height: 720 };
  await setProfile(page, { ...PHONE, panelRegion: region, hinge: { x: 550, y: 0, width: 10, height: 720 }, toolbarPlace: 'panel' });
  await sleep(800);
  await cmd(page, 'showPanel', 'windows');
  await sleep(400);
  r = await cmdLook(page, { on: true, arrange: 'panel' });
  await sleep(500);
  L = await look(page);
  const layout = await page.evaluate(() => window.tmuxToGoHost.getLayout());
  const panelBox = layout?.panel ? { x: layout.panel.x, y: layout.panel.y, w: layout.panel.width, h: layout.panel.height } : null;
  s = await stateUntil(page, (st) => st.otherTerminal?.arrange === 'panel' && st.panel === 'none');
  check('panel: on, the other view fills the panel region under the toolbar row; the region shows no panel',
    r.ok && L.units[1].inPanel && !L.units[1].hidden && !!panelBox && near(L.units[1].rect.x, panelBox.x) && near(L.units[1].rect.y, panelBox.y)
    && near(L.units[1].rect.w, panelBox.w) && near(L.units[1].rect.h, panelBox.h) && panelBox.y >= 40 && s?.panel === 'none',
    JSON.stringify({ other: L.units[1].rect, panelBox, panel: s?.panel }));
  check('panel: the main view stays on the terminal side', L.units[0].rect.x + L.units[0].rect.w <= 552 && !L.units[0].hidden, JSON.stringify(L.units[0].rect));
  // Item 216: both terminals on screen, so the focus frame shows on the focused one (and only
  // there), also with the other one in the panel region outside the split's tree.
  const ringOn = (Lx) => Lx.units.map((u) => u.ring === 'solid');
  check('panel: the focus frame is drawn on the focused terminal only (item 216)',
    L.focused >= 0 && ringOn(L).filter(Boolean).length === 1 && ringOn(L)[L.focused] === true, JSON.stringify({ focused: L.focused, rings: L.units.map((u) => u.ring) }));
  {
    // A tap on the terminal without the focus moves it there, and the frame follows.
    const to = L.focused === 1 ? 0 : 1;
    const t = L.units[to].rect;
    await page.touchscreen.tap(t.x + t.w / 2, t.y + t.h / 2);
    const moved = await until(async () => { const x = await look(page); return x.focused === to ? x : null; }, 3000);
    check('panel: a tap on the other terminal moves the focus and the frame with it (item 216)',
      !!moved && ringOn(moved).filter(Boolean).length === 1 && ringOn(moved)[to] === true,
      JSON.stringify({ to, focused: moved?.focused, rings: moved?.units.map((u) => u.ring) }));
  }
  await cmd(page, 'showPanel', 'windows');
  s = await stateUntil(page, (st) => st.otherTerminal?.on === false && st.panel === 'windows');
  L = await look(page);
  check("panel: showPanel('windows') puts the sidebar there and the other terminal goes off (parked)",
    s?.otherTerminal?.on === false && s?.panel === 'windows' && L.units[1].parked, JSON.stringify({ st: s?.otherTerminal, panel: s?.panel, parked: L.units[1].parked }));
  L = await look(page);
  check('…still the same two sockets, open', L.wsMade === made && L.sameWs && L.units.every((u) => u.open));

  // away: shown in the host's other window
  check('away answers true', (await cmd(page, 'otherTerminal', { on: false, away: true })) === true);
  await sleep(500);
  L = await look(page);
  s = await stateUntil(page, (st) => st.otherTerminal?.away === true);
  check('away: the other terminal and its socket are gone here; state says away and off',
    L.n === 1 && s?.otherTerminal?.away === true && s.otherTerminal.on === false, JSON.stringify({ n: L.n, st: s?.otherTerminal }));
  await ctx.close();
}

// ---- part H: the hand-off to a second app window ------------------------------------

async function partH(browser, errors) {
  tag = 'H: ';
  const W = windowIds();
  const { ctx, page } = await newPage(browser, { viewport: { width: 382, height: 678 }, isMobile: true, hasTouch: true }, PHONE, errors);
  await boot(page);
  await cmd(page, 'otherTerminal', { on: true, arrange: 'stacked' });
  await until(async () => (await otherWin(page)) !== null);
  await sleep(800);
  let s = await stateUntil(page, (st) => st.mainWindow?.window && st.otherTerminal?.window);
  const main = await mainWin(page), other = await otherWin(page);
  check('state.mainWindow names the main terminal\'s window, state.otherTerminal the other\'s',
    s?.mainWindow?.window === main && s?.otherTerminal?.window === other && main !== other, JSON.stringify({ s: [s?.mainWindow, s?.otherTerminal], main, other }));
  const handed = { id: s?.otherTerminal?.window, session: s?.otherTerminal?.session || '' };
  check('away answers true and frees its window', (await cmd(page, 'otherTerminal', { on: false, away: true })) === true
    && (await page.evaluate(() => window.splitManager.units.length)) === 1);
  await sleep(1500);
  // Make another window the most recent one not on screen, so landing on the handed window
  // can only come from the start parameter.
  const decoy = [W['dev:server'], W['dev:tests'], W['dev:build'], W['dev:editor']].find((id) => id !== handed.id && id !== main);
  await goTo(page, decoy);
  await until(async () => (await mainWin(page)) === decoy);
  await sleep(800);
  await goTo(page, main);
  await until(async () => (await mainWin(page)) === main);
  await sleep(800);
  const pickNow = await page.evaluate(() => window.splitManager._pickWindowFor(null)?.id || null);
  check('before the second window opens, the most recent window not on screen is another one (so the start decides)',
    pickNow === decoy && decoy !== handed.id, JSON.stringify({ pickNow, decoy, handed: handed.id }));
  // The second app window: a view page started on the handed window.
  const b = await ctx.newPage();
  b.on('pageerror', (e) => errors.push(String(e)));
  const addr = `${URL}?view=other&start=${encodeURIComponent(handed.id || '')}&startSession=${encodeURIComponent(handed.session)}`;
  await b.goto(addr, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await until(() => isUp(b), 45000);
  await sleep(2500);
  s = await stateUntil(b, (st) => st.mainWindow?.window === handed.id, 6000);
  check('the second window\'s page shows exactly the handed window, and its state.mainWindow says so',
    !!handed.id && (await mainWin(b)) === handed.id && s?.mainWindow?.window === handed.id, JSON.stringify({ handed, shown: await mainWin(b), st: s?.mainWindow }));
  // Moved away and reloaded with the same start: the start wins over the saved layout.
  const elsewhere = [W['dev:server'], W['dev:tests'], W['dev:build'], W['dev:editor']].find((id) => id !== handed.id && id !== main);
  await goTo(b, elsewhere);
  await until(async () => (await mainWin(b)) === elsewhere);
  await sleep(1500);
  await boot(b, true);
  await sleep(1500);
  check('reloaded with the same start it starts on the start window, not the saved one', (await mainWin(b)) === handed.id,
    JSON.stringify({ shown: await mainWin(b), want: handed.id, saved: elsewhere }));
  // Moved to a third window, then closed: that window goes back to the first page.
  const third = [W['dev:server'], W['dev:tests'], W['dev:build'], W['dev:editor']].find((id) => id !== handed.id && id !== main && id !== elsewhere);
  await goTo(b, third);
  await until(async () => (await mainWin(b)) === third);
  s = await stateUntil(b, (st) => st.mainWindow?.window === third, 6000);
  check('its state.mainWindow follows the window it shows', s?.mainWindow?.window === third, JSON.stringify(s?.mainWindow));
  const back = s?.mainWindow;
  await b.close();
  await sleep(1500);
  const ok = await cmd(page, 'otherTerminal', { window: back?.window, session: back?.session || '', on: true, arrange: 'stacked' });
  await until(async () => (await otherWin(page)) === back?.window);
  s = await stateUntil(page, (st) => st.otherTerminal?.window === back?.window && st.otherTerminal.on && !st.otherTerminal.away);
  check('handed back: the first page\'s other terminal shows that window, on, not away', ok === true && (await otherWin(page)) === back?.window
    && s?.otherTerminal?.on === true && s.otherTerminal.away === false, JSON.stringify({ back, other: await otherWin(page), st: s?.otherTerminal }));
  await ctx.close();
}

// ---- part V: the view carries the other terminal, the focus and the pinned bar's dock ----------

const VPANELS = Object.fromEntries(['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'].map((id) => [id, { shown: false }]));

async function partV(browser, name, errors) {
  tag = `V/${name}: `;
  const { ctx, page } = await newPage(browser, { viewport: { width: 382, height: 678 }, isMobile: true, hasTouch: true }, { ...PHONE, tapKeyboard: true }, errors);
  await boot(page);
  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  check('hello lists viewOtherTerminal and viewFocus', !!hello && hello.features.includes('viewOtherTerminal') && hello.features.includes('viewFocus'),
    JSON.stringify(hello?.features));
  check("hello's state says the saved Float/Mount (pinsSaved)", ['float', 'mount'].includes(hello?.state?.pinsSaved), JSON.stringify(hello?.state?.pinsSaved));
  const view = (v) => page.evaluate((v) => window.tmuxToGoHost.view(v), v);
  const intents = async () => (await msgs(page)).filter((m) => m.type === 'intent');
  const base = (rev, extra) => ({ rev, panels: VPANELS, pinnedBar: { shown: true, docked: true }, otherTerminal: { shown: true, arrange: 'stacked', rect: null }, focus: 'main', ...extra });
  const commandsBefore = (await msgs(page)).length;
  await view(base(1));
  const up = await until(() => page.evaluate(() => {
    const u = window.splitManager.units[1];
    return !!u?.isConnected?.() && !!u.layout?.activeWindowId;
  }), 15000);
  let s = await stateUntil(page, (x) => x.otherTerminal?.on === true && x.viewRev === 1, 8000);
  check('a view with otherTerminal stacked puts it up (no command)', !!up && s?.otherTerminal?.on === true && s.otherTerminal.arrange === 'stacked',
    JSON.stringify({ up, other: s?.otherTerminal, viewRev: s?.viewRev, n: commandsBefore }));
  const n0 = (await intents()).length;
  await page.evaluate(() => window.splitManager.units[1].region.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
  let it = await intents();
  let f = await page.evaluate(() => window.splitManager.focusedTerminal());
  check('a tap on the other terminal posts the focus intent and the focus stays',
    it.length === n0 + 1 && it.at(-1).intent === 'focus' && it.at(-1).terminal === 'other' && it.at(-1).rev === 1 && f === 'main',
    JSON.stringify({ it: it.slice(n0), f }));
  // Item 217: a finger tap on the terminal without the focus is that focus move only: the
  // focus intent, no raiseKeyboard and no cursorTap, and the focus stays until the view moves it.
  const otherRect = await page.evaluate(() => { const b = window.splitManager.units[1].region.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  const all0 = (await msgs(page)).length;
  await page.touchscreen.tap(otherRect.x, otherRect.y);
  await sleep(400);
  let after = (await msgs(page)).slice(all0);
  f = await page.evaluate(() => window.splitManager.focusedTerminal());
  const focusIntents = after.filter((m) => m.type === 'intent' && m.intent === 'focus');
  check('a finger tap on the other terminal posts only the focus intent: no raiseKeyboard, no cursorTap (item 217)',
    focusIntents.length === 1 && focusIntents[0].terminal === 'other' && !after.some((m) => m.type === 'raiseKeyboard' || m.type === 'cursorTap') && f === 'main',
    JSON.stringify({ msgs: after.map((m) => m.type + (m.intent ? `:${m.intent}` : '')), f }));
  await view(base(2, { focus: 'other' }));
  f = await until(() => page.evaluate(() => (window.splitManager.focusedTerminal() === 'other' ? 'other' : null)), 3000);
  check("the view's focus moves it to the other terminal", f === 'other');
  // …and a tap on the terminal that has the focus raises the keyboard as before, with no intent.
  const all1 = (await msgs(page)).length;
  await page.touchscreen.tap(otherRect.x, otherRect.y);
  await until(async () => (await msgs(page)).slice(all1).some((m) => m.type === 'raiseKeyboard'), 3000);
  after = (await msgs(page)).slice(all1);
  check('a finger tap on the focused terminal raises the keyboard and posts no focus intent (item 217)',
    after.some((m) => m.type === 'raiseKeyboard') && !after.some((m) => m.type === 'intent' && m.intent === 'focus'),
    JSON.stringify(after.map((m) => m.type + (m.intent ? `:${m.intent}` : ''))));
  const n1 = (await intents()).length;
  const before = await page.evaluate(() => ({ floating: !!window.splitManager.pip?.barFloating, saved: window.splitManager.pip ? JSON.stringify(window.splitManager.pip.hostProfile?.pins) : null }));
  await page.evaluate(() => window.splitManager.pip?.setBarOverlay(true));
  it = await intents();
  const mid = await page.evaluate(() => !!window.splitManager.pip?.barFloating);
  check("the pinned bar's Float posts dockPinnedBar and the bar stays mounted",
    before.floating === false && it.length === n1 + 1 && it.at(-1).intent === 'dockPinnedBar' && it.at(-1).docked === false && mid === false,
    JSON.stringify({ before, it: it.slice(n1), mid }));
  await view(base(3, { focus: 'other', pinnedBar: { shown: true, docked: false } }));
  const fl = await until(() => page.evaluate(() => !!window.splitManager.pip?.barFloating), 3000);
  check("the view's docked false floats it", fl === true);
  await view(base(4, { otherTerminal: { shown: false, arrange: 'replace', rect: null } }));
  s = await stateUntil(page, (x) => x.otherTerminal?.on === false && x.viewRev === 4, 8000);
  check('a view with otherTerminal off parks it', s?.otherTerminal?.on === false, JSON.stringify(s?.otherTerminal));
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  try { tmux('select-window', '-t', 'dev:0'); } catch (e) { /* the harness session */ }
  const errors = [];
  const cr = await chromium.launch();
  await partF(cr, errors);
  await partN(cr, 'chromium', errors);
  await partC(cr, 'chromium', errors);
  await partA(cr, 'chromium', errors);
  await partH(cr, errors);
  await partV(cr, 'chromium', errors);
  await cr.close();
  const wk = await webkit.launch();
  await partN(wk, 'webkit', errors);
  await partC(wk, 'webkit', errors);
  await partA(wk, 'webkit', errors);
  await partV(wk, 'webkit', errors);
  await wk.close();
  tag = '';
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

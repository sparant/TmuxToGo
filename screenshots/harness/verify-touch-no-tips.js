// Verification driver: a tap never opens a hover hint (pointer-origin.js, tooltip.js).
//
// The report (2026-11-16, iPhone app): tapping the panel's session|all switch always
// brought up its hover card, and so did other buttons. A tap fires the browser's
// compat mouse events (mouseover/mouseenter/mousemove… then click) at the tapped
// point; the shared Tip started its 600 ms delay on that mouseenter and opened after
// the tap had finished — and on WebKit `:hover` then stays on the tapped element, so
// nothing closed it until another tap.
//
// Real touches through Chrome's own input pipeline (CDP Input.dispatchTouchEvent), so
// Chrome synthesises the compat mouse events itself. On each target, at phone sizes:
//   1. a plain tap (150 ms) — sampled for 2 s: no .ttg-tip is visible anywhere;
//   2. a tap followed by the WebKit compat sequence, dispatched by hand right after
//      touchend and again 350 ms later (iOS's double-tap wait): mouseover, mouseenter
//      on every element entered, mousemove — events WITHOUT Chrome's
//      sourceCapabilities marker, so only the time / last-pointer rule stops them;
//   3. on the recents tab, WebKit's sticky :hover (the tab still matches :hover after
//      the tap) and a re-render (toolbar _syncTabHover reads :hover): no hint.
// The recents tab is the one deliberate exception (tap-hover.js, 2026-11-17): a tap
// there IS its hover, so steps 1–2 expect that tab's own touch hint ("select again to
// switch") and nothing else, and step 3 runs after Escape has put that preview away.
// Targets: the sidebar's session|all switch in the fold's panel region and in the
// floating sidebar, a recents tab, a toolbar tool button, a preview tile, Exposé's
// options button and the Show filter in its options sheet, the "Live ↓" button and the size chip (those two carry only a
// native title — checked anyway).
// Then: a real mouse still opens the hint (desktop page, and on the touch page a
// mouse hover more than 800 ms after a touch); a finger landing closes an open hint;
// a touch held 1 s on a button opens nothing; a press held on a preview tile (the
// deliberate scrub, pip-overlay.js _scrubOver) shows the tile's hint while held and
// takes it down on lift. WebKit (Playwright's build, when present): a tap on the
// switch, with the compat events WebKit itself sends logged.
//
// BREAK=1 serves tooltip.js without the rule (and the recents strip without its
// :hover guard): steps 1–3 must FAIL while the mouse checks pass.
// Run exactly like run.sh does, with DRIVER=verify-touch-no-tips.js.
const pw = require('playwright');
const { execSync, spawn } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (a) => execSync(`tmux -u -S ${SOCK} ${a}`, { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const errors = [];

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
// The fold opened like a book: the panel region is the lower screen.
const BOOK = { vp: { width: 669, height: 1100 }, panelRegion: { x: 0, y: 560, width: 669, height: 540 }, hinge: { x: 0, y: 550, width: 669, height: 10 } };
const PHONE = { width: 390, height: 664 };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

// Page-side helpers: find across shadow roots, list visible hints, log compat events.
const helpers = () => {
  const roots = () => {
    const out = [document];
    for (let i = 0; i < out.length; i++) {
      for (const el of out[i].querySelectorAll('*')) if (el.shadowRoot) out.push(el.shadowRoot);
    }
    return out;
  };
  window.__tw = {
    roots,
    tips() {
      const shown = [];
      for (const r of roots()) {
        for (const t of r.querySelectorAll('.ttg-tip')) {
          const cs = getComputedStyle(t);
          if (cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0 && t.textContent.trim()) {
            shown.push(t.textContent.trim().split('\n')[0].slice(0, 60));
          }
        }
      }
      return shown;
    },
    // The element on top at a point, through shadow roots.
    top(x, y) {
      let el = document.elementFromPoint(x, y);
      while (el?.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === el) break;
        el = inner;
      }
      return el;
    },
    log: [],
  };
  for (const t of ['pointerover', 'pointerdown', 'touchstart', 'touchend', 'mouseover', 'mousemove', 'mousedown', 'mouseup', 'click']) {
    window.addEventListener(t, (e) => {
      if (window.__tw.log.length < 400) window.__tw.log.push(`${t}${e.pointerType ? ':' + e.pointerType : ''}@${Math.round(performance.now())}`);
    }, true);
  }
};

async function newPage(browser, opts, profile) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (BREAK) {
    const patch = (glob, pairs) => ctx.route(glob, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of pairs) { if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a.slice(0, 70)}`); body = body.split(a).join(b); }
      await route.fulfill({ response: res, body });
    });
    await patch('**/js/tooltip.js', [
      ['if (!touch && !pointerOrigin.hoverAllowed(ev)) { this.leave(); return; }', ''],
      ['if (!touch && !pointerOrigin.hoverAllowed()) return;', ''],
      ['pointerOrigin.onTouch(', '(() => {})('],
    ]);
    await patch('**/js/components/toolbar.js', [
      ["const i = this._canHover() ? els.findIndex((el) => el.matches(':hover')) : -1;", "const i = els.findIndex((el) => el.matches(':hover'));"],
    ]);
  }
  if (profile !== undefined) await ctx.addInitScript(fakeHost, profile);
  await ctx.addInitScript(helpers);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

// ---- input -------------------------------------------------------------------------
const touchDown = (cdp, p) => cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
const touchUp = (cdp) => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
async function tap(cdp, p, hold = 150) { await touchDown(cdp, p); await sleep(hold); await touchUp(cdp); }

// WebKit's compat sequence for a tap at p, by hand: mouseover on the element under
// the finger, mouseenter on it and every ancestor (composed path, outermost first),
// mousemove. No sourceCapabilities — what an iOS compat event looks like to the rule.
const webkitCompat = (page, p) => page.evaluate(({ x, y }) => {
  const el = window.__tw.top(x, y);
  if (!el) return 0;
  const init = { clientX: x, clientY: y, bubbles: true, composed: true, cancelable: true, view: window };
  el.dispatchEvent(new MouseEvent('mouseover', init));
  const path = [];
  for (let n = el; n; n = n.parentNode || n.host) if (n.nodeType === 1) path.unshift(n);
  for (const n of path) n.dispatchEvent(new MouseEvent('mouseenter', { ...init, bubbles: false, composed: false }));
  el.dispatchEvent(new MouseEvent('mousemove', init));
  return path.length;
}, p);

// Every visible hint seen while sampling for `ms`.
async function sampleTips(page, ms = 2000) {
  const seen = new Set();
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    for (const t of await page.evaluate(() => window.__tw.tips())) seen.add(t);
    await sleep(100);
  }
  return [...seen];
}
async function waitTip(page, ms = 2000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const t = await page.evaluate(() => window.__tw.tips());
    if (t.length) return t;
    await sleep(100);
  }
  return [];
}

// Centre of the element `find` (a page function source) returns, if it is on top there.
async function centreOf(page, find) {
  return page.evaluate((src) => {
    const el = eval(src)();
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
    const top = window.__tw.top(x, y);
    let onTop = false;
    for (let n = top; n; n = n.parentNode || n.host) if (n === el) { onTop = true; break; }
    const name = (n) => n ? `${n.tagName.toLowerCase()}.${String(n.className).trim().replace(/\s+/g, '.')}` : '-';
    return { x, y, onTop, what: name(el), ...(onTop ? {} : { covered: name(top) }) };
  }, find.toString());
}

// The three checks on one target. `prep` puts the target back on screen.
// Take down whatever hint an earlier step left up, so each target answers for itself
// (in BREAK mode a hint from one tap stays up until another hint replaces it).
const clearTips = (page) => page.evaluate(() => {
  for (const r of window.__tw.roots()) for (const t of r.querySelectorAll('.ttg-tip.show')) t.classList.remove('show');
});

async function probe(page, cdp, label, find, prep, { sticky = false } = {}) {
  await prep();
  await clearTips(page);
  let p = await centreOf(page, find);
  check(`${label}: on screen and on top`, !!p && p.onTop, JSON.stringify(p));
  if (!p) return;
  await tap(cdp, p);
  let tips = await sampleTips(page);
  check(`${label}: a tap — no hover hint within 2 s`, tips.length === 0, tips.join(' | '));

  await prep();
  await clearTips(page);
  p = await centreOf(page, find);
  if (!p) { check(`${label}: back on screen for the WebKit sequence`, false); return; }
  await tap(cdp, p);
  await webkitCompat(page, p);
  await sleep(350);
  await webkitCompat(page, p);
  tips = await sampleTips(page);
  check(`${label}: a tap + WebKit's compat mouseover/mouseenter/mousemove (0 and 350 ms) — no hint`, tips.length === 0, tips.join(' | '));

  if (sticky) {
    await prep();
    await clearTips(page);
    p = await centreOf(page, find);
    if (!p) { check(`${label}: back on screen for sticky :hover`, false); return; }
    await tap(cdp, p);
    await sleep(1200);
    // WebKit leaves :hover on what was tapped; Chrome's touch emulation does not
    // reliably, so give the tapped element WebKit's answer and force a re-render.
    const chromeHover = await page.evaluate((src) => {
      const el = eval(src)();
      const had = !!el?.matches(':hover');
      if (el) {
        const orig = el.matches.bind(el);
        el.matches = (s) => s === ':hover' || orig(s);
      }
      const tb = document.querySelector('tmuxtogo-toolbar');
      tb._hoverKey = '';            // as if the strip had lost track of the tab
      tb.requestUpdate();
      return had;
    }, find.toString());
    tips = await sampleTips(page);
    check(`${label}: sticky :hover (WebKit) + a re-render 1.2 s after the tap — no hint`, tips.length === 0,
      `${tips.join(' | ')} (Chrome itself left :hover: ${chromeHover})`);
    await page.evaluate((src) => { const el = eval(src)(); if (el) delete el.matches; }, find.toString());
  }
}

// The recents tab is the one deliberate tap-to-hover surface (tap-hover.js): a tap
// shows THAT tab's hint (the touch wording, "select again to switch") with its preview,
// and nothing else. What must still never appear there is a mouse hover hint — from
// the compat events, or from WebKit's sticky :hover read back after a re-render once
// the tapped preview has been put away (Escape).
const TAP_HINT = /select again to (switch|bring)|tap anywhere else/i;
const tipTexts = (page) => page.evaluate(() => {
  const out = [];
  for (const r of window.__tw.roots()) {
    for (const t of r.querySelectorAll('.ttg-tip')) {
      const cs = getComputedStyle(t);
      if (cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0 && t.textContent.trim()) out.push(t.textContent.trim());
    }
  }
  return out;
});
async function sampleTipTexts(page, ms = 2000) {
  const seen = new Set();
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    for (const t of await tipTexts(page)) seen.add(t);
    await sleep(100);
  }
  return [...seen];
}
async function recentsProbe(page, cdp, find, prep) {
  const label = 'recents tab';
  await prep();
  await clearTips(page);
  let p = await centreOf(page, find);
  check(`${label}: on screen and on top`, !!p && p.onTop, JSON.stringify(p));
  if (!p) return;
  await tap(cdp, p, 650);
  let tips = await sampleTipTexts(page);
  check(`${label}: a hold shows only the tab's own hold hint, no mouse hint`,
    tips.length >= 1 && tips.every((t) => TAP_HINT.test(t)), tips.map((t) => t.split('\n')[0] + ' / ' + t.split('\n').pop()).join(' | '));

  await prep();
  await clearTips(page);
  p = await centreOf(page, find);
  if (!p) { check(`${label}: back on screen for the WebKit sequence`, false); return; }
  await tap(cdp, p, 650);
  await webkitCompat(page, p);
  await sleep(350);
  await webkitCompat(page, p);
  tips = await sampleTipTexts(page);
  check(`${label}: a hold + WebKit's compat mouseover/mouseenter/mousemove (0 and 350 ms) — only the tap hint`,
    tips.every((t) => TAP_HINT.test(t)), tips.map((t) => t.split('\n')[0]).join(' | '));

  // Put the tapped preview away, then give the tab WebKit's sticky :hover and re-render.
  await prep();
  await clearTips(page);
  p = await centreOf(page, find);
  if (!p) { check(`${label}: back on screen for sticky :hover`, false); return; }
  await tap(cdp, p, 650);
  await sleep(400);
  await escape(page);
  await sleep(800);
  await page.evaluate((src) => {
    const el = eval(src)();
    if (el) {
      const orig = el.matches.bind(el);
      el.matches = (sel) => sel === ':hover' || orig(sel);
    }
    const tb = document.querySelector('tmuxtogo-toolbar');
    tb._hoverKey = '';
    tb.requestUpdate();
  }, find.toString());
  tips = await sampleTips(page);
  check(`${label}: sticky :hover (WebKit) + a re-render after the tapped preview was put away — no hint`, tips.length === 0, tips.join(' | '));
  await page.evaluate((src) => { const el = eval(src)(); if (el) delete el.matches; }, find.toString());
  await prep();
}

const sidebarSwitch = () => () => window.splitManager.sidebar.shadowRoot.querySelector('.mode-toggles .mode-btn.seg');
const escape = async (page) => { await page.keyboard.press('Escape'); await sleep(250); };

async function bookPart(browser) {
  const profile = { toolbar: 'full', hostControls: [], insets: Z, panelRegion: BOOK.panelRegion, hinge: BOOK.hinge };
  const { ctx, page } = await newPage(browser, { viewport: BOOK.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, profile);
  const cdp = await ctx.newCDPSession(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const prep = async () => {
    await page.evaluate(() => window.tmuxToGoHost?.command('showPanel', 'sidebar'));
    await sleep(500);
  };
  await probe(page, cdp, 'fold panel: sidebar session|all', sidebarSwitch(), prep);

  // A touch held still on a button for 1 s: no help on hold — no hint.
  await prep();
  await clearTips(page);
  const p = await centreOf(page, sidebarSwitch());
  await touchDown(cdp, p); await sleep(1000);
  let tips = await page.evaluate(() => window.__tw.tips());
  await touchUp(cdp);
  tips = tips.concat(await sampleTips(page, 1500));
  check('fold panel: a touch held 1 s on session|all opens no hint (no help on hold)', tips.length === 0, tips.join(' | '));
  if (p) await tap(cdp, p);      // put the view back as it was
  await sleep(500);

  // The preview tiles in the panel region: tap, and the deliberate press-and-hold.
  const ids = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    const others = (l?.windows || []).filter((w) => w.id !== l.activeWindowId).slice(0, 3);
    for (const w of others) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    return others.map((w) => w.id);
  });
  const tilePrep = async () => {
    await page.evaluate(() => window.tmuxToGoHost?.command('showPanel', 'preview'));
    await sleep(800);
  };
  const tile = (id) => `() => window.splitManager.pip.shadowRoot.querySelector('.ptile[data-window="${id}"]')`;
  await probe(page, cdp, 'fold panel: preview tile', tile(ids[0]), tilePrep);

  await tilePrep();
  await clearTips(page);
  const tp = await centreOf(page, tile(ids[1]));
  await touchDown(cdp, tp);
  const held = await waitTip(page, 2000);
  await touchUp(cdp);
  await sleep(400);
  const after = await page.evaluate(() => window.__tw.tips());
  check('fold panel: a press HELD on a tile (the scrub) shows the tile\'s hint while held', held.length > 0, held.join(' | '));
  check('fold panel: …and lifting takes it down', after.length === 0, after.join(' | '));
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await ctx.close();
}

async function phonePart(browser) {
  const { ctx, page } = await newPage(browser, { viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, undefined);
  const cdp = await ctx.newCDPSession(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  // Some recents: visit three windows, then come back.
  const home = await page.evaluate(async () => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    const ws = (l?.windows || []);
    for (const w of ws.slice(0, 4).reverse()) { m.goToWindow(w.id, ''); await new Promise((r) => setTimeout(r, 500)); }
    return l.activeWindowId;
  });
  await sleep(800);
  const closeSidebar = () => page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  const openSidebar = async () => {
    await page.evaluate(() => { const s = window.splitManager.sidebar; s.collapsed = false; });
    await sleep(500);
  };
  await probe(page, cdp, 'floating sidebar: session|all', sidebarSwitch(), openSidebar);
  await closeSidebar(); await sleep(500);

  const noSidebar = async () => { await escape(page); await closeSidebar(); await sleep(400); };
  const rtab = () => () => [...document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelectorAll('.rtab:not(.spare)')]
    // An inactive tab that is ON screen: the strip pans at phone width, so the first
    // inactive tab can sit off its left edge (a fresh view profile shows that).
    .find((t) => { const r = t.getBoundingClientRect(); return !t.classList.contains('active') && r.width > 0 && r.left >= 0 && r.right <= innerWidth; })
    || document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelector('.rtab:not(.spare)');
  await recentsProbe(page, cdp, rtab(), noSidebar);

  const tool = () => () => [...document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelectorAll('.tbtn, .sidebar-toggle')]
    .find((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth && !b.closest('[hidden]'); });
  const toolPrep = async () => { await escape(page); await closeSidebar(); await sleep(400); };
  await probe(page, cdp, 'toolbar tool button', tool(), toolPrep);
  await toolPrep();

  // A preview tile in the docked bar.
  const ids = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    const others = (l?.windows || []).filter((w) => w.id !== l.activeWindowId).slice(0, 2);
    for (const w of others) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    m.pip.setHidden(false); m.pip.setEdge('bottom');
    return others.map((w) => w.id);
  });
  const barTile = () => `() => window.splitManager.pip.shadowRoot.querySelector('.ptile[data-window="${ids[0]}"]')`;
  await probe(page, cdp, 'preview tile (docked bar)', barTile(), async () => { await closeSidebar(); await sleep(600); });
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await sleep(500);

  // Exposé on a phone: the compact header's options button (expose-compact.js), then
  // the Show filter in the sheet it opens.
  const exposeOpts = () => () => window.splitManager.expose?.shadowRoot?.querySelector('.head .opts');
  const optsPrep = async () => {
    await page.evaluate(() => { const e = window.splitManager.expose; if (!e.open) e.toggle(); e._closeSheet(); });
    await sleep(700);
  };
  await probe(page, cdp, 'Exposé header: options button', exposeOpts(), optsPrep);
  const exposeBtn = () => () => window.splitManager.expose?.shadowRoot?.querySelector('.sheet .sort .seg button:not(.active)')
    || window.splitManager.expose?.shadowRoot?.querySelector('.sheet .sort .seg button');
  const exposePrep = async () => {
    await page.evaluate(() => { const e = window.splitManager.expose; if (!e.open) e.toggle(); e._sheet = true; });
    await sleep(700);
  };
  await probe(page, cdp, 'Exposé options sheet: Show filter', exposeBtn(), exposePrep);
  await page.evaluate(() => { const e = window.splitManager.expose; e._closeSheet(); e._setStatusFilter('all'); });
  await page.evaluate(() => { const e = window.splitManager.expose; if (e.open) e.toggle(); });
  await sleep(500);

  // "Live ↓": copy mode on the focused pane, entered from tmux.
  await page.evaluate((h) => window.splitManager.goToWindow(h, ''), home);
  await sleep(800);
  const live = () => () => document.querySelector('.ttg-live-button');
  const livePrep = async () => {
    const shown = await page.evaluate(() => !!document.querySelector('.ttg-live-button') && getComputedStyle(document.querySelector('.ttg-live-button')).display !== 'none');
    if (!shown) {
      try { tmux('copy-mode -t dev:'); tmux('send-keys -t dev: -X -N 5 cursor-up'); } catch (e) { /* not in a window that allows it */ }
      await sleep(1200);
    }
  };
  await probe(page, cdp, '"Live ↓" button', live(), livePrep);
  try { execSync(`tmux -u -S ${SOCK} send-keys -t dev: -X cancel 2>/dev/null`); } catch (e) { /* already out */ }
  await sleep(600);

  // The size chip: a second, bigger tmux client makes the window bigger than the phone.
  // (As verify-touch-scroll-live.js: a same-size SIGWINCH makes it tmux's latest.)
  const big = spawn('script', ['-q', '-c', `stty cols 180 rows 50; exec tmux -u -S ${SOCK} attach -t dev`, '/dev/null'],
    { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, TERM: 'xterm-256color' } });
  const bigLatest = () => {
    for (const line of tmux(`list-clients -F '#{client_pid} #{client_width}x#{client_height}'`).trim().split('\n')) {
      const [pid, size] = line.split(' ');
      if (size === '180x50') execSync(`kill -WINCH ${pid}`);
    }
  };
  await sleep(2000);
  const chip = () => () => {
    const c = document.querySelector('.ttg-pan-chip');
    return c && getComputedStyle(c).display !== 'none' ? c : null;
  };
  const chipPrep = async () => {
    await escape(page);
    // The toolbar tool button tapped above unfolds the tools, whose row covers the chip.
    await page.evaluate(() => { const tb = document.querySelector('tmuxtogo-toolbar'); tb.toolsOpen = false; });
    for (let i = 0; i < 6; i++) {
      bigLatest();
      await sleep(800);
      if (await page.evaluate((src) => !!eval(src)(), chip().toString())) break;
    }
  };
  await probe(page, cdp, 'size chip', chip(), chipPrep);
  await escape(page);
  try { process.kill(big.pid); } catch (e) { /* gone */ }
  await sleep(1200);

  // A mouse on the same touch page: more than 800 ms after a touch, its hover opens
  // the hint (an iPad with a trackpad, a touch laptop).
  const term = await page.evaluate(() => {
    const r = window.splitManager.focusedUnit.terminalEl.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 200)) };
  });
  await openSidebar();
  await clearTips(page);
  const sp = await centreOf(page, sidebarSwitch());
  // The touch may open a row's menu or close the sidebar (a tap on empty space, item 132);
  // either would hide the switch. Escape, open the sidebar again, still over a second after
  // the touch.
  await tap(cdp, term);
  await sleep(300);
  await escape(page);
  await openSidebar();
  await sleep(450);
  await page.mouse.move(sp.x - 30, sp.y - 40);
  await page.mouse.move(sp.x, sp.y, { steps: 4 });
  const mt = await waitTip(page, 2000);
  check('touch page: a mouse hover 1 s after a touch opens the hint', mt.length > 0, mt.join(' | '));
  // …and a finger landing anywhere takes it down at once.
  await tap(cdp, term, 60);
  await sleep(150);
  const gone = await page.evaluate(() => window.__tw.tips());
  check('touch page: a finger landing anywhere closes the open hint', gone.length === 0, gone.join(' | '));
  await ctx.close();
}

async function desktopPart(browser) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 900 } }, undefined);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = false; });
  await sleep(600);
  const p = await centreOf(page, sidebarSwitch());
  await page.mouse.move(p.x - 40, p.y - 40);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  const t = await waitTip(page, 2000);
  check('desktop: a mouse hover on session|all opens its hint', t.some((x) => x.startsWith('What the panel lists')), t.join(' | '));
  const tb = await centreOf(page, () => [...document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelectorAll('.tbtn')]
    .find((b) => b.getBoundingClientRect().width > 0));
  await page.mouse.move(tb.x, tb.y, { steps: 4 });
  const t2 = await waitTip(page, 2000);
  check('desktop: a mouse hover on a toolbar button opens its hint', t2.length > 0, t2.join(' | '));
  await ctx.close();
}

// Playwright's WebKit, if the image has it: the real engine's compat events for a tap.
async function webkitPart() {
  let browser;
  try { browser = await pw.webkit.launch(); } catch (e) {
    console.log(`NOTE  WebKit not available here (${String(e.message).split('\n')[0]}) — the hand-made compat sequence above stands in`);
    return;
  }
  const { ctx, page } = await newPage(browser, { viewport: PHONE, isMobile: false, hasTouch: true }, undefined);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = false; });
  await sleep(600);
  const p = await centreOf(page, sidebarSwitch());
  if (!p) { check('webkit: the switch is on screen', false); await browser.close(); return; }
  await page.evaluate(() => { window.__tw.log.length = 0; });
  await page.touchscreen.tap(p.x, p.y);
  const tips = await sampleTips(page);
  const log = await page.evaluate(() => window.__tw.log.slice(0, 20));
  const hovered = await page.evaluate((src) => !!eval(src)()?.matches(':hover'), sidebarSwitch().toString());
  console.log(`NOTE  webkit tap sent: ${log.join(' ')} — switch still :hover after: ${hovered}`);
  check('webkit: a tap on session|all — no hint within 2 s', tips.length === 0, tips.join(' | '));
  await page.evaluate((pt) => { window.__tw.log.length = 0; }, p);
  await browser.close();
}

async function main() {
  if (BREAK) console.log('BREAK MODE: tooltip.js without the pointer-origin rule, recents :hover unguarded');
  const browser = await pw.chromium.launch();
  await bookPart(browser);
  await phonePart(browser);
  await desktopPart(browser);
  await browser.close();
  await webkitPart();
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

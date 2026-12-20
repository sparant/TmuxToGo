// Verification driver: the host bridge, version 1 (resources/js/host-bridge.js), on a
// version-2 page (version 2 adds input, checked by verify-host-input.js; nothing here
// changed but the version number and the three commands appended to the list).
//
// A fake native host — window.webkit.messageHandlers.tmuxToGoHost, installed before
// the page loads, recording every message — and __tmuxToGoHostInit with the closed-
// Duo profile (recents only, all four controls hosted). At phone width with touch
// (402×874) and at desktop width (1400×860):
//
//   • hello arrives once, soon after load, with version 2, the five version-1 commands
//     (then key, text, paste) and the
//     state the toolbar drew; window.tmuxToGoHost is there;
//   • the recents profile hides exactly the hosted controls and keeps the strip;
//   • every command changes the page and is answered in a state message: the
//     sidebar, copy mode (asked of tmux), the tools tray, the status menu — the
//     last two opening on screen although their buttons are hidden;
//     showPanel (no panel region in this profile) and unknown names answer false;
//   • state follows changes the host did not make: the page's ⌃⌥W and ⌃⌥[ chords,
//     a key that leaves copy mode inside tmux, and the page's own NORMAL/COPY pill;
//   • setProfile to 'full' and back restores and re-hides the controls with no
//     reload (a marker on window and the same xterm survive) and the terminal keeps
//     its text; insets move the toolbar and the tray in.
//   • without the handler: no global, every control shown, and neither a URL query
//     nor an init object nor local storage can put the page in a hosted layout.
//
// The later additions (still bridge 1; hello.features lists them), on the closed
// foldable's cover screen with the app's buttons hidden, 466×562 with touch:
//
//   • profileEcho: hello carries the applied init profile and the layout; every
//     setProfile is answered with { type: 'profile', profile, layout }, sanitised;
//     getProfile() / getLayout() agree;
//   • statusOpen: openStatus, a tap outside the menu, the page's own gear — the state
//     follows each;
//   • blocked: the camera housing (84×82, top right): no control and no terminal cell
//     under it (hit-tested, and xterm's cell geometry), the toolbar beside it, the
//     terminal's first row higher than with insets.top = 82 and more rows; every tab
//     and control in the toolbar takes a tap; the floating chrome (tools tray, status
//     menu, floating sidebar, Exposé, the preview bar and a corner box) keeps clear;
//     setProfile round trips with no
//     reload. Then a top-left rectangle and a lens on the right edge; and at desktop
//     size `blocked: []` changes nothing at all.
//
// sidebarMode (the profile's `sidebar` field; hosted-sidebar.js), with the saved
// settings set to mount + pin:
//
//   • phone (402×874, touch), recents + all four controls + sidebar: 'floating':
//     toggleSidebar opens the sidebar FLOATING (the terminal keeps its size), a tap in
//     the terminal closes it and so does Enter on a window; the float|mount and
//     pin|auto switches and the ⌃⌥W hint are not drawn; the saved settings are not
//     written. Without the field again (no reload): mounted and pinned as saved, the
//     switches and the hint back;
//   • wide (1400×860), the same native buttons but NO field (the open Duo in
//     landscape): mounted and pinned as saved, the switches and the hint drawn, a tap
//     in the terminal leaves it open, and the float switch still works.
//
// The match trace (item 232; features appTrace and sequenceGroups), on a window running
// `timeout 600 sleep 600` (timeout forks and waits, so the foreground leader's argv keeps
// both words; `nice` would exec sleep and leave only `sleep 600` to read):
//
//   • appTrace with no patterns answers once, for its id, with two levels (the full line,
//     then `sleep 600` with timeout peeled) and the application `sleep`;
//   • a draft `^sleep 6` matches at level 1, span [0, 7], and the result is the draft's;
//   • a draft that does not compile comes back as an error and the same result as with none;
//   • no state message (nor hello) carries the command line; activeApp has a gen and (item 279)
//     a source, "proc" here (tmuxtogo shares tmux's /proc in the harness).
//
// BREAK=1 serves a stub host-bridge.js (no bridge): the driver must then fail.
// BREAK=echo / BREAK=status / BREAK=blocked serve the page with that one addition cut
// out (no profile echo; statusOpen always false; blocked rectangles ignored): the
// checks for it must then fail. BREAK=sidebar serves hosted-sidebar.js with the
// forcing cut out (sidebarForced always false): the sidebarMode checks must then fail.
// BREAK=trace serves host-bridge.js with the appTrace command cut out: the trace checks must
// then fail.
// BREAK=stripmore draws the strip's touch "⋯" under the camera: the camera checks with
// tabs must then fail.
// Run exactly like run.sh does, with DRIVER=verify-host-bridge.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const CLOSED = { toolbar: 'recents', hostControls: ALL, insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null };

// The fake host, as an init script: records messages (structured-cloned, as WebKit
// does) with the time they arrived, and the time the DOM was ready.
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
  document.addEventListener('DOMContentLoaded', () => { window.__dcl = performance.now(); });
};

// Where each hosted control is drawn, and whether it is really on screen.
const SEL = { status: '.spin', tools: '.tbtn.fold', mode: '.mode', sidebar: '.sidebar-toggle' };
const controls = (page) => page.evaluate((SEL) => {
  const tb = document.querySelector('tmuxtogo-toolbar');
  const out = {};
  for (const [k, sel] of Object.entries(SEL)) {
    const b = tb.shadowRoot.querySelector(sel);
    const r = b ? b.getBoundingClientRect() : null;
    const x = r ? r.left + r.width / 2 : 0, y = r ? r.top + r.height / 2 : 0;
    const shown = !!r && r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth + 1;
    const hit = shown ? tb.shadowRoot.elementFromPoint(x, y) : null;
    out[k] = { shown, hits: !!hit && b.contains(hit), x: Math.round(x), y: Math.round(y) };
  }
  const tabs = tb.shadowRoot.querySelector('.tabs').getBoundingClientRect();
  out.tabsW = Math.round(tabs.width);
  out.tabCount = tb.shadowRoot.querySelectorAll('.tabs .rtab:not(.spare)').length;
  out.pageW = document.body.scrollWidth;
  out.vw = innerWidth;
  const tr = tb.getBoundingClientRect();
  out.tb = { top: Math.round(tr.top), bottom: Math.round(tr.bottom), left: Math.round(tr.left), right: Math.round(tr.right) };
  out.attrs = [...tb.attributes].map((a) => a.name).filter((n) => /^(hosted-|recents-only)/.test(n)).sort();
  return out;
}, SEL);

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state' || all[i].m.type === 'hello') return all[i].m.state;
  return null;
};
// Waits until the last reported state satisfies `pred` (or times out), and returns it.
async function stateUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await lastState(page);
    if (s && pred(s)) return s;
    await sleep(100);
  }
  return s;
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p);
const truth = (page) => page.evaluate(() => {
  const m = window.splitManager, tb = m.toolbar;
  return {
    sidebarOpen: !m.sidebar.collapsed,
    copyMode: !!tb.copyMode,
    tmuxInMode: !!m.focusedUnit?.layout?.activePaneInMode,
    toolsOpen: !!tb.toolsOpen,
    linkMenuOpen: !!tb.linkMenuOpen,
  };
});
// Waits until the page's own state satisfies `pred` (tmux answers through a poll).
async function truthUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let t = null;
  while (Date.now() - t0 < ms) {
    t = await truth(page);
    if (pred(t)) return t;
    await sleep(150);
  }
  return t;
}
// A fixed/tray box: where it is and whether it is wholly on screen.
// Found wherever the toolbar draws it: its shadow root, or a form shown alone
// (tool-form.js; toolbar._q) — the hosted status menu is one (status in hostControls),
// whose panel's `mode` says its shape ('anchored' under the row's right end, 'sheet').
const box = (page, sel) => page.evaluate((sel) => {
  const tb = document.querySelector('tmuxtogo-toolbar');
  const el0 = tb._q ? tb._q(sel) : tb.shadowRoot.querySelector(sel);
  // A form shown alone: measure its whole panel (header and ×), not the menu inside it.
  const el = el0?.closest?.('.panel') || el0;
  if (!el) return null;
  const root = el.getRootNode();
  const r = el.getBoundingClientRect();
  const visible = r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none';
  const inView = r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  const hit = visible ? root.elementFromPoint(r.left + Math.min(20, r.width / 2), r.top + Math.min(14, r.height / 2)) : null;
  return {
    visible, inView, onTop: !!hit && el.contains(hit), mode: el.dataset?.mode || 'menu',
    top: Math.round(r.top), right: Math.round(r.right), left: Math.round(r.left), bottom: Math.round(r.bottom), vw: innerWidth, vh: innerHeight,
  };
}, sel);
async function touchTap(cdp, { x, y }) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await sleep(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(400);
}
async function tap(page, cdp, at) {
  if (cdp) await touchTap(cdp, at);
  else { await page.mouse.click(at.x, at.y); await sleep(400); }
}
const chord = async (page, key) => {
  await page.keyboard.down('Control'); await page.keyboard.down('Alt');
  await page.keyboard.press(key);
  await page.keyboard.up('Alt'); await page.keyboard.up('Control');
};
const termText = (page) => page.evaluate(() => {
  const t = window.splitManager.focusedUnit.terminal;
  const b = t.buffer.active;
  let s = '';
  for (let i = 0; i < b.length; i++) s += (b.getLine(i)?.translateToString(true) || '') + '\n';
  return s;
});

async function newPage(browser, opts, init, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/host-bridge.js', (route) => route.fulfill({
      contentType: 'text/javascript', body: 'export function installHostBridge() { return null; }',
    }));
  }
  // One addition cut out at a time; each replacement must apply.
  const cut = {
    echo: ['**/js/host-bridge.js', [
      ['hello.profile = copy(profile);', ''],
      ['hello.layout = layoutEcho();', ''],
      ["if (announced) post({ type: 'profile', profile: copy(profile), layout: layoutEcho() });", ''],
      ['getProfile() { return copy(profile); },', 'getProfile() { return null; },'],
    ]],
    status: ['**/js/host-bridge.js', [['statusOpen: !!tb.linkMenuOpen,', 'statusOpen: false,']]],
    blocked: ['**/js/panel-host.js', [['blocked = blockedLayout(viewport(), layout, profile?.blocked);', 'blocked = blockedLayout(viewport(), layout, []);']]],
    sidebar: ['**/js/hosted-sidebar.js', [["return (profile?.sidebar === 'floating' || profile?.panelFull === true) && !inRegion;", 'return false;']]],
    trace: ['**/js/host-bridge.js', [["case 'appTrace': {", "case 'appTraceCut': {"]]],
    renew: ['**/js/service-frames.js', [['      this._renewHostAddress();\n', '']]],
    stripmore: ['**/js/components/toolbar.js', [['.strip-more {\n', '.strip-more {\n      position: fixed; left: 400px; top: 20px; z-index: 99;\n']]],
  }[process.env.BREAK];
  if (cut) {
    await ctx.route(cut[0], async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of cut[1]) {
        if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a}`);
        body = body.replace(a, b);
      }
      await route.fulfill({ response: res, body });
    });
  }
  if (init) await ctx.addInitScript(init.fn, init.arg);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

async function hostedRun(browser, label, opts, touch, errors) {
  const { ctx, page } = await newPage(browser, opts, { fn: fakeHost, arg: CLOSED }, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const cdp = touch ? await ctx.newCDPSession(page) : null;

  // ---- hello ----
  const all = await msgs(page);
  const hellos = all.filter((x) => x.m.type === 'hello');
  const h = hellos[0]?.m;
  const dcl = await page.evaluate(() => window.__dcl || 0);
  check(`${label}: hello arrives exactly once`, hellos.length === 1, `hellos=${hellos.length} msgs=${all.length}`);
  // (The first-paint `loading` message comes before the bridge: index.html, README.)
  const bridgeMsgs = all.filter((x) => x.m.type !== 'loading');
  check(`${label}: …first, and within 3 s of the DOM being ready`, bridgeMsgs[0]?.m.type === 'hello' && hellos[0].at - dcl < 3000,
    `after ${hellos[0] ? Math.round(hellos[0].at - dcl) : '?'} ms`);
  check(`${label}: hello says bridge 2 and lists the five version-1 commands first`, h?.bridge === 2
    && JSON.stringify(h.commands.slice(0, 5)) === JSON.stringify(['toggleSidebar', 'toggleCopyMode', 'toggleTools', 'openStatus', 'showPanel']), JSON.stringify(h?.commands));
  const st = h?.state || {};
  check(`${label}: hello's state has the version-1 fields`, typeof st.copyMode === 'boolean' && typeof st.bufferCount === 'number'
    && typeof st.sidebarOpen === 'boolean' && typeof st.toolsOpen === 'boolean' && typeof st.previewCount === 'number'
    && typeof st.previewHidden === 'boolean' && ['live', 'slow', 'lost'].includes(st.link) && st.panel === null, JSON.stringify(st));
  const t0 = await truth(page);
  check(`${label}: …and it is the page's state`, st.sidebarOpen === t0.sidebarOpen && st.copyMode === t0.copyMode && st.toolsOpen === t0.toolsOpen,
    `${JSON.stringify(st)} vs ${JSON.stringify(t0)}`);
  check(`${label}: window.tmuxToGoHost is version 2`, await page.evaluate(() => window.tmuxToGoHost?.version === 2));

  // ---- the recents profile ----
  let c = await controls(page);
  check(`${label}, recents: every hosted control is hidden`, ALL.every((k) => !c[k].shown), JSON.stringify(ALL.map((k) => [k, c[k].shown])));
  check(`${label}, recents: the strip keeps the toolbar`, c.tabsW > c.vw * 0.6, `tabs=${c.tabsW} of ${c.vw}, ${c.tabCount} tabs`);
  check(`${label}, recents: nothing overflows the page`, c.pageW <= c.vw, `page=${c.pageW} vw=${c.vw}`);
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-recents.png` });

  // Mark the page so a reload would show, and put text in the terminal to keep.
  await page.evaluate(() => { window.__noReload = 'kept'; window.__term0 = window.splitManager.focusedUnit.terminal; });
  const MARK = `hostmark${Date.now() % 100000}`;
  await page.evaluate(() => window.splitManager.focusedUnit.focus());
  await page.keyboard.type(`echo ${MARK}`); await page.keyboard.press('Enter');
  await sleep(1200);

  // ---- commands ----
  if (t0.sidebarOpen) await cmd(page, 'toggleSidebar');
  await sleep(500);
  const before = (await msgs(page)).length;
  check(`${label}: toggleSidebar answers true`, (await cmd(page, 'toggleSidebar')) === true);
  let s = await stateUntil(page, (x) => x.sidebarOpen === true);
  let t = await truth(page);
  check(`${label}: …the sidebar opens and the state says so`, t.sidebarOpen && s?.sidebarOpen === true, JSON.stringify(s));
  await sleep(600);
  const after = (await msgs(page)).slice(before);
  const sidebarMsgs = after.filter((x) => x.m.type === 'state');
  check(`${label}: …in one state message`, sidebarMsgs.length === 1, `${sidebarMsgs.length} messages: ${JSON.stringify(sidebarMsgs.map((x) => x.m.state))}`);
  await cmd(page, 'toggleSidebar');
  s = await stateUntil(page, (x) => x.sidebarOpen === false);
  check(`${label}: toggleSidebar again closes it`, !(await truth(page)).sidebarOpen && s?.sidebarOpen === false);

  check(`${label}: toggleCopyMode answers true`, (await cmd(page, 'toggleCopyMode')) === true);
  s = await stateUntil(page, (x) => x.copyMode === true);
  await sleep(1500);
  t = await truth(page);
  check(`${label}: …tmux puts the pane in copy mode and the state says COPY`, t.tmuxInMode && t.copyMode && s?.copyMode === true, JSON.stringify(t));
  await cmd(page, 'toggleCopyMode');
  s = await stateUntil(page, (x) => x.copyMode === false);
  await sleep(1500);
  t = await truth(page);
  check(`${label}: toggleCopyMode again leaves it`, !t.tmuxInMode && !t.copyMode && s?.copyMode === false, JSON.stringify(t));

  check(`${label}: toggleTools answers true`, (await cmd(page, 'toggleTools')) === true);
  s = await stateUntil(page, (x) => x.toolsOpen === true);
  await sleep(400);
  let tray = await box(page, '.tools');
  c = await controls(page);
  check(`${label}: …the tools hang in the tray under the toolbar, on screen, and the state says so`,
    s?.toolsOpen === true && tray?.visible && tray.inView && tray.onTop && Math.abs(tray.top - c.tb.bottom) <= 2 && tray.right >= tray.vw - 2,
    JSON.stringify({ tray, tb: c.tb }));
  check(`${label}: …and the ⋯ button stays hidden`, !c.tools.shown);
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-tools.png` });
  const expose = await page.evaluate(() => {
    const b = document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelector('button[aria-label="Exposé — all windows"]');
    const r = b?.getBoundingClientRect();
    return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  });
  if (expose) await tap(page, cdp, expose);
  const exposeOpen = await page.evaluate(() => !!window.splitManager.expose?.open);
  check(`${label}: …a tool in the tray takes a ${touch ? 'tap' : 'click'} (Exposé opens)`, exposeOpen, JSON.stringify(expose));
  if (exposeOpen) { await page.evaluate(() => window.splitManager.expose.toggle()); await sleep(500); }
  if ((await truth(page)).toolsOpen) await cmd(page, 'toggleTools');
  s = await stateUntil(page, (x) => x.toolsOpen === false);
  check(`${label}: toggleTools again folds them, and the state says so`, !(await truth(page)).toolsOpen && s?.toolsOpen === false);

  check(`${label}: openStatus answers true`, (await cmd(page, 'openStatus')) === true);
  await sleep(500);
  const menu = await box(page, '.link-menu');
  c = await controls(page);
  // Hosted (status in hostControls): the connection-only status menu shown alone — under
  // the toolbar's right end where the screen is wide, a sheet along the bottom where narrow.
  check(`${label}: …the status menu opens wholly on screen: ${menu?.mode === 'sheet' ? 'a sheet along the bottom (narrow)' : 'right-aligned under the toolbar'}`,
    !!menu && menu.visible && menu.inView && menu.onTop && menu.top >= c.tb.bottom
    && (menu.mode === 'sheet' ? menu.bottom >= menu.vh - 24 : menu.right >= menu.vw - 16),
    JSON.stringify({ menu, tb: c.tb }));
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-status.png` });
  check(`${label}: openStatus again closes it`, (await cmd(page, 'openStatus')) === true && !(await truth(page)).linkMenuOpen
    && !(await box(page, '.link-menu')));

  check(`${label}: showPanel answers false without a panel region`, (await cmd(page, 'showPanel', 'sidebar')) === false);
  check(`${label}: an unknown command answers false`, (await cmd(page, 'notACommand')) === false && (await cmd(page, 'toString')) === false);

  // ---- state follows changes the host did not make ----
  await page.evaluate(() => window.splitManager.focusedUnit.focus());
  await chord(page, 'KeyW');
  s = await stateUntil(page, (x) => x.sidebarOpen === true);
  check(`${label}: the page's ⌃⌥W opens the sidebar and the state follows`, (await truth(page)).sidebarOpen && s?.sidebarOpen === true, JSON.stringify(s));
  await chord(page, 'KeyW');
  s = await stateUntil(page, (x) => x.sidebarOpen === false);
  check(`${label}: …⌃⌥W again, and it follows back`, !(await truth(page)).sidebarOpen && s?.sidebarOpen === false);
  await page.evaluate(() => window.splitManager.focusedUnit.focus());
  await chord(page, 'BracketLeft');
  s = await stateUntil(page, (x) => x.copyMode === true, 5000);
  t = await truthUntil(page, (x) => x.tmuxInMode);
  check(`${label}: the page's ⌃⌥[ enters copy mode and the state follows`, s?.copyMode === true && t.tmuxInMode, JSON.stringify({ s, t }));
  await page.keyboard.press('q');   // tmux leaves copy mode itself; the page learns it from the poll
  s = await stateUntil(page, (x) => x.copyMode === false, 5000);
  t = await truthUntil(page, (x) => !x.tmuxInMode);
  check(`${label}: a q inside tmux leaves it and the state follows`, s?.copyMode === false && !t.tmuxInMode, JSON.stringify({ s, t }));

  // No two state messages in a row say the same thing.
  // (Only hello and state carry a state: the settings and profile messages do not.)
  const states = (await msgs(page)).filter((x) => x.m.type === 'state' || x.m.type === 'hello').map((x) => JSON.stringify(x.m.state));
  check(`${label}: no state message repeats the one before it`, states.every((x, i) => i === 0 || x !== states[i - 1]), `${states.length} messages`);

  // ---- setProfile round trips, no reload ----
  for (let round = 1; round <= 2; round++) {
    check(`${label}: setProfile full answers true (round ${round})`, (await setProfile(page, { toolbar: 'full', hostControls: [], futureField: 1 })) === true);
    await sleep(600);
    c = await controls(page);
    check(`${label}, full (round ${round}): every control is back and takes a ${touch ? 'tap' : 'click'} where it is drawn`,
      ALL.every((k) => c[k].shown && c[k].hits) && c.attrs.length === 0, JSON.stringify({ ...Object.fromEntries(ALL.map((k) => [k, c[k]])), attrs: c.attrs }));
    check(`${label}, full (round ${round}): nothing overflows`, c.pageW <= c.vw, `page=${c.pageW} vw=${c.vw}`);
    if (round === 1) {
      await page.screenshot({ path: `/src/screenshots/verify/host-${label}-full.png` });
      // The page's own pill, in the full toolbar: the host hears about it.
      await tap(page, cdp, c.mode);
      s = await stateUntil(page, (x) => x.copyMode === true, 5000);
      check(`${label}, full: the page's NORMAL pill enters copy mode and the state follows`, s?.copyMode === true, JSON.stringify(s));
      c = await controls(page);
      await tap(page, cdp, c.mode);
      s = await stateUntil(page, (x) => x.copyMode === false, 5000);
      // A tap can land while the pill is re-rendering after the enter (seen once in a loaded full run, not on local-main reruns): tap the redrawn pill once more.
      if (s?.copyMode !== false) { c = await controls(page); await tap(page, cdp, c.mode); s = await stateUntil(page, (x) => x.copyMode === false, 5000); }
      check(`${label}, full: …the COPY pill leaves it and the state follows`, s?.copyMode === false, JSON.stringify(s));
      await tap(page, cdp, c.sidebar);
      s = await stateUntil(page, (x) => x.sidebarOpen === true);
      check(`${label}, full: the page's ☰ opens the sidebar and the state follows`, s?.sidebarOpen === true, JSON.stringify(s));
      c = await controls(page);
      if (c.sidebar.hits) await tap(page, cdp, c.sidebar); else await cmd(page, 'toggleSidebar');
      s = await stateUntil(page, (x) => x.sidebarOpen === false);
      check(`${label}, full: …✕ closes it and the state follows`, s?.sidebarOpen === false, JSON.stringify(s));
    }
    check(`${label}: setProfile recents answers true (round ${round})`, (await setProfile(page, CLOSED)) === true);
    await sleep(600);
    c = await controls(page);
    check(`${label}, recents (round ${round}): the hosted controls are hidden again`, ALL.every((k) => !c[k].shown), JSON.stringify(c.attrs));
  }
  const kept = await page.evaluate(() => ({ mark: window.__noReload, sameTerm: window.__term0 === window.splitManager.focusedUnit.terminal }));
  check(`${label}: no reload across the round trips (the marker and the same xterm survive)`, kept.mark === 'kept' && kept.sameTerm, JSON.stringify(kept));
  check(`${label}: the terminal kept its text`, (await termText(page)).includes(MARK));
  check(`${label}: still exactly one hello`, (await msgs(page)).filter((x) => x.m.type === 'hello').length === 1);
  check(`${label}: a non-object profile answers false and changes nothing`,
    (await setProfile(page, 'full')) === false && (await controls(page)).attrs.length === 5);

  // ---- insets ----
  await setProfile(page, { ...CLOSED, insets: { top: 20, right: 30, bottom: 10, left: 6 } });
  await sleep(600);
  c = await controls(page);
  check(`${label}: insets move the toolbar in`, c.tb.top === 20 && c.tb.left === 6 && c.tb.right === c.vw - 30, JSON.stringify(c.tb));
  await cmd(page, 'toggleTools'); await sleep(500);
  tray = await box(page, '.tools');
  check(`${label}: …and the tools tray hangs inside them`, tray?.visible && tray.right === c.vw - 30 && Math.abs(tray.top - c.tb.bottom) <= 2, JSON.stringify(tray));
  await cmd(page, 'toggleTools');
  await cmd(page, 'openStatus'); await sleep(400);
  const m2 = await box(page, '.link-menu');
  check(`${label}: …and so does the status menu`, m2?.visible && m2.right <= c.vw - 30 && m2.top >= c.tb.bottom, JSON.stringify(m2));
  await cmd(page, 'openStatus');
  await setProfile(page, CLOSED); await sleep(400);
  c = await controls(page);
  check(`${label}: insets back to 0 put the toolbar back`, c.tb.top === 0 && c.tb.left === 0 && c.tb.right === c.vw, JSON.stringify(c.tb));

  await ctx.close();
}

async function browserRun(browser, label, opts, errors) {
  // A plain browser: no handler. Try every door a URL, an init object or storage
  // might open.
  const tryInit = () => {
    window.__tmuxToGoHostInit = { v: 1, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'] } };
    try { localStorage.setItem('tmuxToGoHost', JSON.stringify({ toolbar: 'recents', hostControls: ['mode'] })); } catch { /* ignore */ }
    // A handler without postMessage is no handler.
    window.webkit = { messageHandlers: { tmuxToGoHost: {} } };
  };
  const { ctx, page } = await newPage(browser, opts, { fn: tryInit }, errors);
  await page.goto(URL + '?toolbar=recents&hostControls=status,tools,mode,sidebar&tmuxToGoHost=1#host', { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const g = await page.evaluate(() => ({
    hasGlobal: 'tmuxToGoHost' in window,
    insetVars: ['top', 'right', 'bottom', 'left'].map((s) => getComputedStyle(document.documentElement).getPropertyValue(`--ttg-host-inset-${s}`).trim()),
    profile: document.querySelector('tmuxtogo-toolbar').hostProfile ?? null,
  }));
  check(`${label}, no handler: no window.tmuxToGoHost`, !g.hasGlobal);
  check(`${label}, no handler: no profile reaches the toolbar`, g.profile === null, JSON.stringify(g.profile));
  check(`${label}, no handler: the inset variables stay 0`, g.insetVars.every((v) => v === '0px'), JSON.stringify(g.insetVars));
  const c = await controls(page);
  check(`${label}, no handler: every control is shown and takes a ${opts.hasTouch ? 'tap' : 'click'}`, ALL.every((k) => c[k].shown && c[k].hits) && c.attrs.length === 0,
    JSON.stringify({ ...Object.fromEntries(ALL.map((k) => [k, c[k].shown])), attrs: c.attrs }));
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-browser.png` });
  await ctx.close();
}


// ---- the later additions: profileEcho, statusOpen, blocked --------------------------

const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const CAMERA = { x: 382, y: 0, width: 84, height: 82 };
const overlaps = (a, b) => !!a && !!b && a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5
  && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

// What is drawn where: the toolbar's box, every terminal's screen and the focused
// one's cells (xterm's own cell size × rows/columns), the first row's top, and what
// is hit at every 3 px across each `rects` (into shadow roots): anything but the
// page background (html, body) is a control or a cell under the rectangle.
const geo = (page, rects = []) => page.evaluate((rects) => {
  const R = (r) => ({ x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 });
  const tb = document.querySelector('tmuxtogo-toolbar');
  const t = window.splitManager.focusedUnit.terminal;
  const scrEl = t.element.querySelector('.xterm-screen');
  const scr = scrEl.getBoundingClientRect();
  const cell = t._core?._renderService?.dimensions?.css?.cell || { width: scr.width / t.cols, height: scr.height / t.rows };
  const screens = [...document.querySelectorAll('.xterm-screen')].map((e) => e.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0).map(R);
  const hits = [];
  for (const rect of rects) {
    // Whole CSS px strictly inside the rectangle (hit-testing rounds to whole px), every
    // 3 px and along its last row and column.
    const ys = [], xs = [];
    for (let y = Math.ceil(rect.y); y <= rect.y + rect.height - 1; y += 3) ys.push(y);
    for (let x = Math.ceil(rect.x); x <= rect.x + rect.width - 1; x += 3) xs.push(x);
    ys.push(Math.floor(rect.y + rect.height - 1)); xs.push(Math.floor(rect.x + rect.width - 1));
    for (const y of ys) {
      for (const x of xs) {
        let el = document.elementFromPoint(x, y);
        while (el?.shadowRoot) {
          const inner = el.shadowRoot.elementFromPoint(x, y);
          if (!inner || inner === el) break;
          el = inner;
        }
        if (el && el !== document.body && el !== document.documentElement) {
          const name = el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '');
          if (!hits.includes(name)) hits.push(name);
        }
      }
    }
  }
  const css = getComputedStyle(document.documentElement);
  return {
    tb: R(tb.getBoundingClientRect()),
    cells: { x: scr.left, y: scr.top, width: t.cols * cell.width, height: t.rows * cell.height },
    firstRow: Math.round(scr.top * 10) / 10,
    cellH: cell.height,
    rows: t.rows, cols: t.cols, screens, hits,
    blockedAttr: document.documentElement.hasAttribute('data-ttg-blocked'),
    vars: ['--ttg-toolbar-h', '--ttg-host-inset-top', '--ttg-host-inset-right', '--ttg-host-inset-bottom', '--ttg-host-inset-left', '--ttg-blk-body-top', '--ttg-blk-maxw']
      .map((k) => css.getPropertyValue(k).trim()),
    inline: document.documentElement.getAttribute('style') || '',
  };
}, rects);

// Every on-screen button or tab in the toolbar (not the hidden ones), with where it
// is and whether a tap there lands on it.
const toolbarControls = (page) => page.evaluate(() => {
  const tb = document.querySelector('tmuxtogo-toolbar');
  const out = [];
  for (const el of tb.shadowRoot.querySelectorAll('button, .rtab:not(.spare) button.tab, .spin, [role="button"]')) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || getComputedStyle(el).visibility === 'hidden') continue;
    if (el.closest('.tools') && !tb.toolsOpen) continue;
    if (el.closest('.link-menu, .label-menu')) continue;
    // A tab's tap point: its left part (the close × is at its right end).
    const x = el.classList.contains('tab') ? r.left + Math.min(14, r.width / 3) : r.left + r.width / 2;
    const y = r.top + r.height / 2;
    // Anything inside the strip's scroller — a tab, and since c3f5e49 the touch "⋯",
    // which sits after the last tab INSIDE a panned strip — is clipped by it: panned
    // out it is not drawn there, and half out only its part inside the strip's box is.
    // So such a control counts only if its tap point is inside that box, and its drawn
    // rectangle is the part inside it (the camera hit-test, every 3 px, checks
    // separately that nothing at all is drawn under a blocked rectangle).
    let rect = { x: r.left, y: r.top, width: r.width, height: r.height };
    if (el.closest('.tabs')) {
      const sb = tb.shadowRoot.querySelector('.tabs').getBoundingClientRect();
      if (x < sb.left || x > sb.right) continue;
      const left = Math.max(r.left, sb.left), right = Math.min(r.right, sb.right);
      rect = { x: left, y: r.top, width: right - left, height: r.height };
    }
    const hit = tb.shadowRoot.elementFromPoint(x, y);
    out.push({
      name: el.getAttribute('aria-label') || el.className.split(' ')[0],
      tab: el.classList.contains('tab'), active: el.classList.contains('active'),
      rect,
      x: Math.round(x), y: Math.round(y), hits: !!hit && (el === hit || el.contains(hit)),
    });
  }
  return out;
});

const lastOf = async (page, type) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === type) return all[i].m;
  return null;
};
const fbox = (page, sel, inShadowOf = 'tmuxtogo-toolbar') => page.evaluate(([sel, host]) => {
  const root = host ? document.querySelector(host)?.shadowRoot : document;
  const tbEl = host === 'tmuxtogo-toolbar' ? document.querySelector(host) : null;
  // The toolbar's forms shown alone (the hosted status menu) are found through _q.
  const el0 = tbEl?._q ? tbEl._q(sel) : root?.querySelector(sel);
  const el = el0?.closest?.('.panel') || el0;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}, [sel, inShadowOf]);


// The preview: one window in its bar and one in a corner box (top right, or `corner`);
// the boxes it draws.
const previewOn = (page, corner = 'tr') => page.evaluate((corner) => {
  const m = window.splitManager, l = m.focusedUnit.layout;
  const ws = (l?.windows || []).filter((w) => w.id !== l.activeWindowId).slice(0, 2);
  for (const w of ws) if (!m.pip.hasWindow(w.id)) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
  if (ws[0]) m.pip.setSlot(ws[0].id, 'bar');
  if (ws[1]) m.pip.setSlot(ws[1].id, corner);
  if (m.pip.hidden) m.pip.setHidden(false);
  return ws.map((w) => w.id);
}, corner);
const previewBoxes = (page) => page.evaluate(() => {
  const sr = window.splitManager.pip.shadowRoot;
  const R = (r) => ({ x: r.left, y: r.top, width: r.width, height: r.height });
  const bar = sr.querySelector('.bar');
  const br = bar && getComputedStyle(bar).display !== 'none' ? bar.getBoundingClientRect() : null;
  return {
    bar: br && br.width > 0 && br.height > 0 ? R(br) : null,
    corners: [...sr.querySelectorAll('.pipbox.on')].map((b) => R(b.getBoundingClientRect())),
  };
});
const previewOff = (page, ids) => page.evaluate((ids) => { for (const id of ids) window.splitManager.pip.removeWindow(id); }, ids);

const PHONE466 = { viewport: { width: 466, height: 562 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

async function additionsRun(browser, errors) {
  const label = 'fold-466';
  const BLOCKED = { ...CLOSED, blocked: [CAMERA] };
  const { ctx, page } = await newPage(browser, PHONE466, { fn: fakeHost, arg: { ...BLOCKED, junk: 1, insets: { top: -5 } } }, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const cdp = await ctx.newCDPSession(page);

  // ---- profileEcho ----
  const h = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello lists the features profileEcho, statusOpen, blocked, sidebarMode, toolbarPlace (and panelRegion)`,
    ['panelRegion', 'profileEcho', 'statusOpen', 'blocked', 'sidebarMode', 'toolbarPlace', 'ready'].every((f) => h?.features?.includes(f)) && h?.bridge === 2, JSON.stringify(h?.features));
  const want = { toolbar: 'recents', hostControls: ALL, insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null, blocked: [CAMERA], hostInput: false, sidebar: 'saved', pins: 'saved', toolbarPlace: 'terminals', toolbarHidden: false, panelOverlay: false, findKeepsSize: false, panelFull: false, hardwareKeyboard: false, twoFingerSwipe: false, tapKeyboard: false, cursorTap: false, appearance: null, fieldKeyboard: 0, focusView: false, instance: null, pasteToHost: false, hostFind: false, hostExposeFilter: false, hostNotice: false, views: null, proseText: false, hostSettings: [], hostHandles: [] };
  check(`${label}: hello.profile is the init profile as applied (junk dropped, bad inset 0)`, JSON.stringify(h?.profile) === JSON.stringify(want), JSON.stringify(h?.profile));
  check(`${label}: hello.layout has the camera honoured: toolbar beside it, terminal under it`,
    JSON.stringify(h?.layout?.toolbar) === JSON.stringify({ x: 0, y: 0, width: 382, height: 82 })
    && JSON.stringify(h?.layout?.terminal) === JSON.stringify({ x: 0, y: 82, width: 466, height: 480 })
    && h?.layout?.blocked?.[0]?.terminal === 'top' && h.layout.blocked[0].toolbar === 'beside', JSON.stringify(h?.layout));
  check(`${label}: getProfile() and getLayout() agree with hello`,
    await page.evaluate((w) => JSON.stringify(window.tmuxToGoHost.getProfile()) === JSON.stringify(w), want)
    && JSON.stringify(await page.evaluate(() => window.tmuxToGoHost.getLayout())) === JSON.stringify(h?.layout));
  const nBefore = (await msgs(page)).length;
  await setProfile(page, { ...BLOCKED, blocked: [{ x: 382, y: -30, width: 200, height: 112 }, { x: 5, y: 5, width: 0, height: 9 }, 'x'], hostControls: ['tools', 'nope', 'status', 'mode', 'sidebar'] });
  const pm = await lastOf(page, 'profile');
  check(`${label}: setProfile is answered at once with { type: 'profile', profile, layout }, sanitised`,
    (await msgs(page)).length > nBefore && !!pm && JSON.stringify(pm.profile.blocked) === JSON.stringify([{ x: 382, y: -30, width: 200, height: 112 }])
    && JSON.stringify(pm.profile.hostControls) === JSON.stringify(ALL)
    && JSON.stringify(pm.layout?.blocked?.map((b) => [b.x, b.y, b.width, b.height])) === JSON.stringify([[382, 0, 84, 82]]), JSON.stringify(pm));
  await setProfile(page, BLOCKED);
  await sleep(800);

  // ---- blocked: the motivating case ----
  let g = await geo(page, [CAMERA]);
  const after = g;
  check(`${label}, camera: nothing but the page background under it (hit-tested every 3 px)`, g.hits.length === 0, JSON.stringify(g.hits));
  check(`${label}, camera: no terminal cell under it (xterm's cells, and every screen)`, !overlaps(g.cells, CAMERA) && g.screens.every((r) => !overlaps(r, CAMERA)),
    JSON.stringify({ cells: g.cells, screens: g.screens }));
  check(`${label}, camera: the toolbar sits beside it, at the top, using the width to its left`,
    g.tb.y === 0 && g.tb.x === 0 && Math.abs(g.tb.width - 382) <= 1 && !overlaps(g.tb, CAMERA), JSON.stringify(g.tb));
  // (xterm's screen sits 8 px inside its region: the region's padding)
  check(`${label}, camera: the terminal's cells start right under it and keep full width`,
    g.firstRow >= 82 && g.firstRow <= 92 && g.cells.x <= 10 && g.cells.x + g.cells.width >= 466 - 8 - g.cells.width / g.cols - 1, JSON.stringify(g.cells));
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-blocked.png` });

  // Every control beside the camera takes a tap. Visit windows first, so the strip
  // has tabs to tap.
  for (const w of ['dev:1', 'dev:2', 'dev:0']) { try { tmux('select-window', '-t', w); } catch { /* ignore */ } await sleep(900); }
  let tc = await toolbarControls(page);
  const tabs = tc.filter((c) => c.tab);
  check(`${label}, camera: the strip has tabs, every control is on screen, clear of the camera and takes a tap where drawn`,
    tabs.length >= 2 && tc.every((c) => c.hits && !overlaps(c.rect, CAMERA) && c.rect.x + c.rect.width <= 382.5), JSON.stringify(tc.map((c) => [c.name, c.x, c.y, c.hits])));
  g = await geo(page, [CAMERA]);
  check(`${label}, camera, with tabs: still nothing but the page background under it`, g.hits.length === 0, JSON.stringify(g.hits));
  let switched = 0;
  for (const t of tabs.filter((x) => !x.active)) {
    const cur = (await toolbarControls(page)).find((c) => c.name === t.name);
    if (!cur) continue;
    // A tap switches to the tab at once (a hold would preview it: tap-hover.js).
    await touchTap(cdp, cur);
    await sleep(500);
    if ((await toolbarControls(page)).find((c) => c.name === t.name)?.active) switched++;
  }
  check(`${label}, camera: tapping each other tab switches to it`, switched >= 1 && switched === tabs.filter((x) => !x.active).length, `${switched} of ${tabs.length - 1}`);
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-blocked-tabs.png` });

  // The full toolbar beside the camera: the page's own controls, and the gear.
  await setProfile(page, { toolbar: 'full', hostControls: [], blocked: [CAMERA] });
  await sleep(800);
  g = await geo(page, [CAMERA]);
  tc = await toolbarControls(page);
  check(`${label}, camera, full toolbar: every control clear of it and takes a tap; nothing under it`,
    g.hits.length === 0 && tc.length >= 4 && tc.every((c) => c.hits && !overlaps(c.rect, CAMERA)), JSON.stringify({ hits: g.hits, tc: tc.filter((c) => !c.hits || overlaps(c.rect, CAMERA)).map((c) => [c.name, c.hits, c.x, c.y, JSON.stringify(c.rect)]) }));
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-blocked-full.png` });
  const ctl = await controls(page);
  await tap(page, cdp, ctl.mode);
  let s = await stateUntil(page, (x) => x.copyMode === true, 5000);
  check(`${label}, camera, full toolbar: NORMAL takes a tap (copy mode)`, s?.copyMode === true);
  await tap(page, cdp, (await controls(page)).mode);
  await stateUntil(page, (x) => x.copyMode === false, 5000);

  // ---- statusOpen, by every route ----
  await sleep(400);
  s = await lastState(page);
  check(`${label}: state.statusOpen is false with the menu closed`, s?.statusOpen === false, JSON.stringify(s));
  await cmd(page, 'openStatus');
  s = await stateUntil(page, (x) => x.statusOpen === true);
  check(`${label}: openStatus → statusOpen true`, s?.statusOpen === true && (await truth(page)).linkMenuOpen);
  let menu = await fbox(page, '.link-menu');
  check(`${label}, camera: the status menu keeps clear of it`, !!menu && !overlaps(menu, CAMERA), JSON.stringify(menu));
  // A tap outside the menu: the first point over the terminal where the menu's
  // backdrop (and not the menu, which grows as tmux's settings arrive) is hit.
  await sleep(600);
  const out = await page.evaluate(() => {
    const sr = document.querySelector('tmuxtogo-toolbar').shadowRoot;
    for (let y = innerHeight - 20; y > 100; y -= 20) {
      for (const x of [innerWidth - 12, 12, innerWidth / 2]) {
        if (sr.elementFromPoint(x, y)?.classList.contains('label-backdrop')) return { x: Math.round(x), y: Math.round(y) };
      }
    }
    return { x: innerWidth - 12, y: innerHeight - 20 };
  });
  await touchTap(cdp, out);
  s = await stateUntil(page, (x) => x.statusOpen === false);
  check(`${label}: a tap outside the menu closes it → statusOpen false`, s?.statusOpen === false && !(await truth(page)).linkMenuOpen, JSON.stringify(s));
  await tap(page, cdp, (await controls(page)).status);   // the page's own gear
  s = await stateUntil(page, (x) => x.statusOpen === true);
  check(`${label}: the page's gear → statusOpen true`, s?.statusOpen === true, JSON.stringify(s));
  await tap(page, cdp, (await controls(page)).status);
  s = await stateUntil(page, (x) => x.statusOpen === false);
  check(`${label}: the gear again → statusOpen false`, s?.statusOpen === false, JSON.stringify(s));
  await cmd(page, 'openStatus'); await cmd(page, 'openStatus');
  await sleep(500);
  const sts = (await msgs(page)).filter((x) => x.m.type === 'state').map((x) => JSON.stringify(x.m.state));
  check(`${label}: open and closed in one frame sends nothing; no state repeats`, sts.every((x, i) => i === 0 || x !== sts[i - 1])
    && JSON.parse(sts.at(-1)).statusOpen === false, `${sts.length} state messages`);

  // ---- floating chrome keeps clear of the camera ----
  await setProfile(page, BLOCKED);
  await sleep(600);
  await cmd(page, 'toggleTools'); await sleep(500);
  const trayB = await fbox(page, '.tools');
  check(`${label}, camera: the tools tray keeps clear of it`, !!trayB && !overlaps(trayB, CAMERA) && trayB.y >= 81.5, JSON.stringify(trayB));
  await cmd(page, 'toggleTools'); await sleep(300);
  await cmd(page, 'openStatus'); await sleep(400);
  menu = await fbox(page, '.link-menu');
  check(`${label}, camera: the status menu (gear hosted) keeps clear of it`, !!menu && !overlaps(menu, CAMERA), JSON.stringify(menu));
  await cmd(page, 'openStatus'); await sleep(300);
  await cmd(page, 'toggleSidebar'); await sleep(700);
  const sb = await page.evaluate(() => { const r = window.splitManager.sidebar.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; });
  g = await geo(page, [CAMERA]);
  check(`${label}, camera: the sidebar keeps clear of it`, sb.width > 0 && !overlaps(sb, CAMERA) && g.hits.length === 0, JSON.stringify({ sb, hits: g.hits }));
  await cmd(page, 'toggleSidebar'); await sleep(500);
  await page.evaluate(() => window.splitManager.expose?.toggle()); await sleep(700);
  g = await geo(page, [CAMERA]);
  check(`${label}, camera: Exposé draws no control under it`, (await page.evaluate(() => !!window.splitManager.expose?.open)) && g.hits.every((x) => /backdrop/.test(x)), JSON.stringify(g.hits));
  await page.evaluate(() => window.splitManager.expose?.toggle()); await sleep(500);

  const pv = await previewOn(page, 'tr');
  await sleep(1200);
  let pb = await previewBoxes(page);
  g = await geo(page, [CAMERA]);
  check(`${label}, camera: the preview bar and a top-right corner box keep clear of it`,
    pv.length === 2 && !!pb.bar && pb.corners.length === 1 && !overlaps(pb.bar, CAMERA) && pb.corners.every((c) => !overlaps(c, CAMERA)) && g.hits.length === 0,
    JSON.stringify({ pb, hits: g.hits }));
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-blocked-preview.png` });
  await previewOff(page, pv);
  await sleep(500);

  // ---- against insets.top = 82, the only way before ----
  await page.evaluate(() => { window.__noReload = 'kept'; window.__term0 = window.splitManager.focusedUnit.terminal; });
  await setProfile(page, { ...CLOSED, insets: { top: 82, right: 0, bottom: 0, left: 0 } });
  await sleep(900);
  const before = await geo(page, [CAMERA]);
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-insets82.png` });
  console.log(`MEASURE insets.top=82: toolbar ${JSON.stringify(before.tb)} first row ${before.firstRow} rows ${before.rows} cols ${before.cols} cellH ${before.cellH}`);
  console.log(`MEASURE blocked camera: toolbar ${JSON.stringify(after.tb)} first row ${after.firstRow} rows ${after.rows} cols ${after.cols} cellH ${after.cellH}`);
  check(`${label}: the blocked layout starts the terminal higher than insets.top = 82, with more rows and the same columns`,
    after.firstRow < before.firstRow - 40 && after.rows > before.rows && after.cols === before.cols,
    `first row ${after.firstRow} vs ${before.firstRow}, rows ${after.rows} vs ${before.rows}, cols ${after.cols} vs ${before.cols}`);
  // Round trip: blocked → none → blocked, with no reload.
  await setProfile(page, { ...CLOSED, blocked: [] }); await sleep(700);
  const none = await geo(page);
  await setProfile(page, BLOCKED); await sleep(700);
  const back = await geo(page, [CAMERA]);
  const kept = await page.evaluate(() => ({ mark: window.__noReload, same: window.__term0 === window.splitManager.focusedUnit.terminal }));
  const profiles = (await msgs(page)).filter((x) => x.m.type === 'profile').slice(-3).map((x) => x.m.layout.terminal.y);
  check(`${label}: setProfile round trips (82 → none → camera) without a reload, each echoed with its layout`,
    kept.mark === 'kept' && kept.same && none.firstRow < 55 && !none.blockedAttr && back.firstRow === after.firstRow && back.hits.length === 0
    && JSON.stringify(profiles) === JSON.stringify([126, 44, 82]),
    JSON.stringify({ kept, none: none.firstRow, back: back.firstRow, profiles }));

  // ---- a top-left rectangle and a lens on the right edge ----
  const TL = { x: 0, y: 0, width: 84, height: 82 };
  await setProfile(page, { ...CLOSED, blocked: [TL] }); await sleep(800);
  g = await geo(page, [TL]);
  tc = await toolbarControls(page);
  check(`${label}, top left: nothing under it, toolbar beside it (to its right), cells from its bottom`,
    g.hits.length === 0 && Math.abs(g.tb.x - 84) <= 1 && g.tb.y === 0 && g.firstRow >= 82 && g.firstRow <= 92 && !overlaps(g.cells, TL)
    && tc.every((c) => c.hits && !overlaps(c.rect, TL)), JSON.stringify({ hits: g.hits, tb: g.tb, first: g.firstRow }));
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-topleft.png` });
  const LENS = { x: 429, y: 200, width: 37, height: 37 };
  await setProfile(page, { ...CLOSED, blocked: [LENS] }); await sleep(800);
  g = await geo(page, [LENS]);
  await cmd(page, 'toggleSidebar'); await sleep(700);
  const sb2 = await page.evaluate(() => { const r = window.splitManager.sidebar.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; });
  const g2 = await geo(page, [LENS]);
  await cmd(page, 'toggleSidebar'); await sleep(400);
  check(`${label}, right-edge lens: nothing under it, the cells stop left of it, the toolbar keeps the top`,
    g.hits.length === 0 && g.cells.x + g.cells.width <= 429.5 && !overlaps(g.cells, LENS) && g.tb.y === 0 && g.firstRow <= 54,
    JSON.stringify({ hits: g.hits, cells: g.cells, tb: g.tb }));
  check(`${label}, right-edge lens: the floating sidebar keeps clear of it too`, sb2.width > 0 && !overlaps(sb2, LENS) && g2.hits.length === 0, JSON.stringify({ sb2, hits: g2.hits }));
  const pv2 = await previewOn(page, 'br');
  await sleep(1200);
  pb = await previewBoxes(page);
  const g3 = await geo(page, [LENS]);
  check(`${label}, right-edge lens: the preview bar and a bottom-right corner box keep clear of it`,
    !!pb.bar && pb.corners.length === 1 && !overlaps(pb.bar, LENS) && pb.corners.every((c) => !overlaps(c, LENS)) && g3.hits.length === 0,
    JSON.stringify({ pb, hits: g3.hits }));
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-lens.png` });
  await previewOff(page, pv2);
  check(`${label}: still exactly one hello`, (await msgs(page)).filter((x) => x.m.type === 'hello').length === 1);
  await ctx.close();
}

// At desktop size: `blocked: []` (and a rectangle wholly inside an inset) changes nothing.
// ---- sidebarMode ------------------------------------------------------------------

const BUTTONS = { toolbar: 'recents', hostControls: ALL, insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null };
const FLOATING = { ...BUTTONS, sidebar: 'floating' };

// The sidebar as drawn: open, floating (position fixed), pinned, the switches it
// shows and whether the ⌃⌥W hint is there; the terminal's size; the saved settings.
const sidebarLook = (page) => page.evaluate(async () => {
  const { stateStore } = await import(TTG_ASSETS + 'js/state-store.js');
  const m = window.splitManager, sb = m.sidebar, t = m.focusedUnit.terminal;
  const segs = [...sb.shadowRoot.querySelectorAll('.mode-row .mode-btn.seg')].map((b) => b.textContent.replace(/\s+/g, ''));
  const r = sb.getBoundingClientRect();
  const saved = stateStore.section('sidebar');
  return {
    open: !sb.collapsed, overlay: !!sb.overlay, pinned: !!sb.pinned,
    fixed: getComputedStyle(sb).position === 'fixed',
    width: Math.round(r.width),
    hint: !!sb.shadowRoot.querySelector('.shortcut-hint'),
    segs,
    cols: t.cols, rows: t.rows,
    termW: Math.round(document.querySelector('#app .region-term')?.getBoundingClientRect().width || 0),
    saved: { overlay: saved.overlay, pinned: saved.pinned },
  };
});
async function lookUntil(page, pred, ms = 3000) {
  const t0 = Date.now();
  let l = null;
  while (Date.now() - t0 < ms) {
    l = await sidebarLook(page);
    if (pred(l)) return l;
    await sleep(120);
  }
  return l;
}
const SWITCHES = (l) => l.segs.some((s) => s === 'floatmount');
const NO_SWITCHES = (l) => !l.segs.some((s) => /float|mount|pin|auto/.test(s)) && l.segs.length === 1;
// Write the shared float/pin settings, as the page's own switches would.
const saveSettings = (page, v) => page.evaluate(async (v) => {
  const { stateStore } = await import(TTG_ASSETS + 'js/state-store.js');
  stateStore.patchSection('sidebar', v);
}, v);
const savedNow = (page) => page.evaluate(async () => {
  const { stateStore } = await import(TTG_ASSETS + 'js/state-store.js');
  const s = stateStore.section('sidebar');
  return { overlay: s.overlay, pinned: s.pinned };
});

async function sidebarModeRun(browser, label, opts, touch, profile, errors) {
  const { ctx, page } = await newPage(browser, opts, { fn: fakeHost, arg: BUTTONS }, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const cdp = touch ? await ctx.newCDPSession(page) : null;
  const before = await savedNow(page);
  if ((await sidebarLook(page)).open) await cmd(page, 'toggleSidebar');
  await lookUntil(page, (l) => !l.open);
  await saveSettings(page, { overlay: false, pinned: true });
  let l = await lookUntil(page, (x) => !x.overlay && x.pinned);
  check(`${label}: saved mount + pin apply with the host's sidebar button and no field`, !l.overlay && l.pinned, JSON.stringify(l));
  const shut = l;
  // The terminal, away from where an open sidebar sits.
  const termTap = await page.evaluate(() => {
    const r = document.querySelector('#app .region-term').getBoundingClientRect();
    return { x: Math.round(r.left + 24), y: Math.round(r.top + r.height / 2) };
  });

  if (profile === 'floating') {
    await setProfile(page, FLOATING);
    const echo = (await msgs(page)).filter((x) => x.m.type === 'profile').at(-1)?.m;
    check(`${label}, floating: the profile echo and getProfile() carry sidebar: 'floating'`,
      echo?.profile?.sidebar === 'floating' && (await page.evaluate(() => window.tmuxToGoHost.getProfile().sidebar)) === 'floating', JSON.stringify(echo?.profile));
    l = await lookUntil(page, (x) => x.overlay && !x.pinned);
    check(`${label}, floating: float + auto-hide are forced`, l.overlay && !l.pinned, JSON.stringify(l));
    check(`${label}, floating: …and the saved settings are not written`, l.saved.overlay === false && l.saved.pinned === true, JSON.stringify(l.saved));
    await cmd(page, 'toggleSidebar');
    l = await lookUntil(page, (x) => x.open && x.width > 0);
    await sleep(400);
    l = await sidebarLook(page);
    check(`${label}, floating: toggleSidebar opens it floating over the terminal`, l.open && l.fixed && l.width > 0, JSON.stringify(l));
    check(`${label}, floating: …the terminal keeps its size`, l.cols === shut.cols && l.rows === shut.rows && l.termW === shut.termW,
      `${shut.cols}x${shut.rows}/${shut.termW}px → ${l.cols}x${l.rows}/${l.termW}px`);
    check(`${label}, floating: the float|mount and pin|auto switches are not drawn`, NO_SWITCHES(l), JSON.stringify(l.segs));
    check(`${label}, floating: the ⌃⌥W hint is not drawn`, !l.hint);
    await page.screenshot({ path: `/src/screenshots/verify/host-${label}-sidebar-floating.png` });
    await tap(page, cdp, termTap);
    l = await lookUntil(page, (x) => !x.open);
    check(`${label}, floating: a tap in the terminal closes it`, !l.open, JSON.stringify(l));
    await cmd(page, 'toggleSidebar');
    await lookUntil(page, (x) => x.open);
    await sleep(400);
    await page.keyboard.press('Enter');
    l = await lookUntil(page, (x) => !x.open);
    check(`${label}, floating: Enter on a window closes it`, !l.open, JSON.stringify(l));
    check(`${label}, floating: the saved settings are still mount + pin`, l.saved.overlay === false && l.saved.pinned === true, JSON.stringify(l.saved));

    // The field goes: the saved settings again, no reload.
    await page.evaluate(() => { window.__sbNoReload = 'kept'; });
    await setProfile(page, BUTTONS);
    l = await lookUntil(page, (x) => !x.overlay && x.pinned);
    check(`${label}, field removed: mounted and pinned again, as saved`, !l.overlay && l.pinned, JSON.stringify(l));
    await cmd(page, 'toggleSidebar');
    await lookUntil(page, (x) => x.open);
    await sleep(500);
    l = await sidebarLook(page);
    check(`${label}, field removed: it opens mounted (the terminal shrinks)`, l.open && !l.fixed && l.termW < shut.termW, `${shut.termW}px → ${l.termW}px ${JSON.stringify(l)}`);
    check(`${label}, field removed: the switches and the hint are back`, SWITCHES(l) && l.hint, JSON.stringify(l.segs));
    await tap(page, cdp, termTap);
    await sleep(300);
    l = await sidebarLook(page);
    check(`${label}, field removed: pinned, a tap in the terminal leaves it open`, l.open, JSON.stringify(l));
    check(`${label}, field removed: no reload`, (await page.evaluate(() => window.__sbNoReload)) === 'kept');
  } else {
    await cmd(page, 'toggleSidebar');
    await lookUntil(page, (x) => x.open);
    await sleep(500);
    l = await sidebarLook(page);
    check(`${label}, no field: toggleSidebar opens it mounted, as saved`, l.open && !l.fixed && l.termW < shut.termW, `${shut.termW}px → ${l.termW}px ${JSON.stringify(l)}`);
    check(`${label}, no field: the switches and the hint are drawn`, SWITCHES(l) && l.hint, JSON.stringify(l.segs));
    await page.screenshot({ path: `/src/screenshots/verify/host-${label}-sidebar-saved.png` });
    await tap(page, cdp, termTap);
    await sleep(300);
    l = await sidebarLook(page);
    check(`${label}, no field: pinned, a tap in the terminal leaves it open`, l.open, JSON.stringify(l));
    // The float switch still works (and writes the setting).
    const sw = await page.evaluate(() => {
      const b = [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.mode-row .mode-btn.seg')].find((x) => /float/.test(x.textContent));
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    await tap(page, cdp, sw);
    l = await lookUntil(page, (x) => x.overlay && x.fixed);
    check(`${label}, no field: the float switch floats it and saves that`, l.overlay && l.fixed && l.saved.overlay === true, JSON.stringify(l));
  }

  // Leave the shared settings as they were for the drivers after this one.
  await saveSettings(page, { overlay: before.overlay !== false, pinned: before.pinned === true });
  await ctx.close();
}

// The compose feature (README § Host bridge, "Compose"): a host's compose bar sends a draft
// as one paste (bracketed when the shell asked for it) without adding it to the clipboard
// list, reads the list and the focused view's text, and with pasteToHost gets the page's
// paste actions as `paste` messages instead of the page pasting.
async function copyFocusRun(browser, errors) {
  const label = 'copy-focus';
  const { ctx, page } = await newPage(browser, { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    { fn: fakeHost, arg: { ...CLOSED, hostInput: true } }, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  // The clipboard API refused (no gesture in a WKWebView): copyText takes the legacy path.
  const r = await page.evaluate(async () => {
    const { copyText } = await import(TTG_ASSETS + 'js/clipboard.js');
    const ta = document.querySelector('.xterm-helper-textarea');
    ta.focus();
    const log = [];
    ta.addEventListener('blur', () => log.push('blur'));
    const nav = { clipboard: { writeText: () => Promise.reject(new Error('no gesture')) } };
    const ok = await copyText('copied-text', { nav });
    return { ok, same: document.activeElement === ta, log };
  });
  check(`${label}: copy keeps focus on the terminal's textarea, no blur`, r.same && r.log.length === 0, JSON.stringify(r));
  await ctx.close();
}

async function composeRun(browser, errors) {
  const label = 'compose';
  const { ctx, page } = await newPage(browser, { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    { fn: fakeHost, arg: { ...CLOSED, hostInput: true } }, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello lists the compose feature and pasteDraft`, !!hello && hello.features.includes('compose') && hello.commands.includes('pasteDraft'),
    JSON.stringify({ features: hello?.features, commands: hello?.commands }));
  check(`${label}: hello.profile has pasteToHost false`, hello?.profile?.pasteToHost === false, JSON.stringify(hello?.profile));

  const clipsBefore = await page.evaluate(() => window.tmuxToGoHost.getClips());
  check(`${label}: getClips() is a list of { id, preview, lines, chars, focused }`, Array.isArray(clipsBefore)
    && clipsBefore.every((c) => typeof c.id === 'string' && typeof c.preview === 'string' && typeof c.lines === 'number'
      && typeof c.chars === 'number' && typeof c.focused === 'boolean'), JSON.stringify(clipsBefore).slice(0, 200));
  if (clipsBefore.length) {
    const t = await page.evaluate((id) => window.tmuxToGoHost.getClip(id), clipsBefore[0].id);
    check(`${label}: getClip(id) has the clip's whole text`, typeof t === 'string' && t.startsWith(clipsBefore[0].preview.slice(0, 20)));
  }
  check(`${label}: getClip of an unknown id is null`, await page.evaluate(() => window.tmuxToGoHost.getClip('no-such-clip')) === null);

  // The shell window (dev:editor; the others run programs).
  try { tmux('select-window', '-t', 'dev:editor'); } catch { /* ignore */ }
  await sleep(1200);
  const A = `cmpa${Date.now() % 100000}`, B = `cmpb${Date.now() % 100000}`;
  const pasted = await cmd(page, 'pasteDraft', `echo ${A}\necho ${B}`);
  await sleep(300);
  await cmd(page, 'key', { key: 'Enter' });
  await sleep(1500);
  const view = await page.evaluate(() => window.tmuxToGoHost.getViewText());
  let shown = '';
  try { shown = tmux('capture-pane', '-p', '-t', 'dev:editor'); } catch { /* ignore */ }
  const lines = shown.split('\n');
  check(`${label}: pasteDraft pastes the two lines as one paste, and Enter runs both`, pasted === true
    && lines.some((l) => l.trim() === A) && lines.some((l) => l.trim() === B), `pasted=${pasted} tail=${JSON.stringify(lines.filter((l) => l.trim()).slice(-6))}`);
  check(`${label}: getViewText() has what the terminal shows`, (view?.text || '').includes(A), JSON.stringify((view?.text || '').split('\n').slice(-4)));
  check(`${label}: getViewText() is the live terminal's text`, view?.kind === 'terminal' && typeof view.text === 'string', JSON.stringify(view).slice(0, 120));
  const clipsAfter = await page.evaluate(() => window.tmuxToGoHost.getClips());
  check(`${label}: the draft is not added to the clipboard list`, clipsAfter.length === clipsBefore.length
    && !clipsAfter.some((c) => c.preview.includes(A)), `${clipsBefore.length} → ${clipsAfter.length}`);

  // A Paste action of the page goes to the host while pasteToHost is on, and nothing is pasted.
  await setProfile(page, { ...CLOSED, hostInput: true, pasteToHost: true });
  const pm = await lastOf(page, 'profile');
  check(`${label}: setProfile echoes pasteToHost true`, pm?.profile?.pasteToHost === true, JSON.stringify(pm?.profile));
  const n0 = (await msgs(page)).filter((x) => x.m.type === 'paste').length;
  await page.evaluate(() => window.splitManager.pasteFromClipboard());
  await sleep(300);
  const pastes = (await msgs(page)).filter((x) => x.m.type === 'paste');
  check(`${label}: the page's Paste posts { type: 'paste', text: null } to the host`, pastes.length === n0 + 1 && pastes[pastes.length - 1].m.text === null,
    JSON.stringify(pastes.map((x) => x.m)));
  check(`${label}: …and opens no paste box of its own`, await page.evaluate(() => !document.querySelector('.paste-box, tmuxtogo-paste-box')));
  if (clipsBefore.length) {
    const want = await page.evaluate((id) => window.tmuxToGoHost.getClip(id), clipsBefore[0].id);
    const entryId = await page.evaluate(() => {
      // The ring's own id for the newest entry (the list's ids are its ids as strings).
      const c = window.tmuxToGoHost.getClips();
      return c.length ? c[0].id : null;
    });
    await page.evaluate((id) => window.splitManager.pasteBuffer(isNaN(Number(id)) ? id : Number(id)), entryId);
    await sleep(300);
    const last = (await msgs(page)).filter((x) => x.m.type === 'paste').pop();
    check(`${label}: a clip's Paste posts that clip's text`, last?.m.text === want, JSON.stringify(last?.m).slice(0, 120));
  }
  await setProfile(page, { ...CLOSED, hostInput: true });
  const prevented = await page.evaluate(() => {
    const ev = new CustomEvent('tmuxtogo-host-paste', { cancelable: true, detail: { text: 'x' } });
    window.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  const n1 = (await msgs(page)).filter((x) => x.m.type === 'paste').length;
  check(`${label}: without pasteToHost the page keeps its pastes (no message, not cancelled)`, !prevented && n1 === pastes.length + (clipsBefore.length ? 1 : 0));
  await ctx.close();
}

async function blockedNoneRun(browser, errors) {
  const label = 'desktop';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, { fn: fakeHost, arg: { toolbar: 'full' } }, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const plain = await geo(page);
  await setProfile(page, { toolbar: 'full', blocked: [] }); await sleep(700);
  const empty = await geo(page);
  await setProfile(page, { toolbar: 'full', insets: { top: 30, right: 0, bottom: 0, left: 0 } }); await sleep(700);
  const inset = await geo(page);
  await setProfile(page, { toolbar: 'full', insets: { top: 30, right: 0, bottom: 0, left: 0 }, blocked: [{ x: 1300, y: 0, width: 100, height: 30 }] }); await sleep(700);
  const insetBlk = await geo(page);
  const same = (a, b) => JSON.stringify({ ...a, hits: 0 }) === JSON.stringify({ ...b, hits: 0 });
  check(`${label}: blocked: [] changes nothing (toolbar, cells, variables, inline style, no attribute)`,
    same(plain, empty) && !empty.blockedAttr && !/--ttg-blk-|--ttg-toolbar-h/.test(empty.inline), JSON.stringify({ plain, empty }));
  check(`${label}: a rectangle wholly inside an inset changes nothing either`, same(inset, insetBlk) && !insetBlk.blockedAttr, JSON.stringify({ inset, insetBlk }));
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello.layout without blocked rectangles is the plain layout`,
    JSON.stringify(hello?.layout?.toolbar) === JSON.stringify({ x: 0, y: 0, width: 1400, height: 44 }) && JSON.stringify(hello?.layout?.blocked) === '[]', JSON.stringify(hello?.layout));
  await ctx.close();
}

// ---- the match trace (item 232) -----------------------------------------------------

async function traceRun(browser, errors) {
  const label = 'trace';
  try { tmux('kill-window', '-t', 'dev:trace'); } catch { /* not there */ }
  tmux('new-window', '-d', '-t', 'dev', '-n', 'trace', 'timeout', '600', 'sleep', '600');
  const { ctx, page } = await newPage(browser, { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    { fn: fakeHost, arg: CLOSED }, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  tmux('select-window', '-t', 'dev:trace');
  const st = await stateUntil(page, (x) => x.activeApp?.key === 'sleep', 10000);
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello lists appTrace and sequenceGroups, and the commands`, !!hello && hello.features.includes('appTrace')
    && hello.features.includes('sequenceGroups') && hello.commands.includes('appTrace') && hello.commands.includes('setSequenceGroups'));
  check(`${label}: the state says sleep runs, with a gen`, st?.activeApp?.key === 'sleep' && Number.isInteger(st?.activeApp?.gen), JSON.stringify(st?.activeApp));
  // Item 279: the state says which signal named it. Here tmuxtogo shares tmux's /proc, so the
  // command line ("proc"; "ps" where there is no /proc); only key, label, gen and source cross.
  check(`${label}: the state says the app came from the command line (source proc/ps), and nothing else`,
    ['proc', 'ps'].includes(st?.activeApp?.source)
      && Object.keys(st?.activeApp || {}).every((k) => ['key', 'label', 'gen', 'source'].includes(k)), JSON.stringify(st?.activeApp));

  // Asks for a trace and waits for its answer (or 6 s).
  const ask = async (id, mine) => {
    const sent = await cmd(page, 'appTrace', { id, mine });
    const t0 = Date.now();
    let got = [];
    while (Date.now() - t0 < 6000) {
      got = (await msgs(page)).filter((x) => x.m.type === 'appTrace' && x.m.id === id).map((x) => x.m);
      if (got.length) break;
      await sleep(100);
    }
    await sleep(300); // a second answer would have arrived by now
    got = (await msgs(page)).filter((x) => x.m.type === 'appTrace' && x.m.id === id).map((x) => x.m);
    return { sent, got, tr: got[0]?.trace };
  };
  const a = await ask('t1', []);
  const lv = a.tr?.levels || [];
  check(`${label}: appTrace is accepted and answered exactly once, for its id`, a.sent === true && a.got.length === 1, JSON.stringify(a.got).slice(0, 200));
  check(`${label}: two levels — the full line, then sleep 600 with timeout peeled — and the application sleep`,
    lv.length === 2 && lv[0].line === 'timeout 600 sleep 600' && lv[1].line === 'sleep 600' && lv[1].peeled === 'timeout'
    && a.tr?.result?.key === 'sleep' && a.tr?.result?.level === 1 && a.tr?.source === 'proc', JSON.stringify(a.tr));

  const d = await ask('t2', [{ key: 'sleepy', name: 'Sleepy', match: ['^sleep 6'] }]);
  const win = (d.tr?.levels?.[1]?.tried || []).find((x) => x.wins);
  check(`${label}: a draft ^sleep 6 matches at level 1, span [0, 7], and gives the result`,
    d.tr?.result?.key === 'sleepy' && d.tr?.result?.level === 1 && d.tr?.result?.via === 'rule' && win?.app === 'sleepy'
    && JSON.stringify(win?.span) === '[0,7]' && (d.tr?.levels?.[0]?.tried || []).every((x) => !x.span), JSON.stringify(d.tr));

  const e = await ask('t3', [{ key: 'bad', match: ['('] }]);
  check(`${label}: a draft that does not compile is an error in place, and the result is unchanged`,
    (e.tr?.errors || []).length === 1 && /missing closing \)/.test(e.tr.errors[0].message) && e.tr?.result?.key === a.tr?.result?.key
    && e.tr?.result?.via === a.tr?.result?.via, JSON.stringify(e.tr));

  const states = (await msgs(page)).filter((x) => x.m.type === 'state' || x.m.type === 'hello').map((x) => JSON.stringify(x.m.state));
  const getState = JSON.stringify(await page.evaluate(() => window.tmuxToGoHost.getState()));
  check(`${label}: no state message, hello or getState carries the command line`,
    states.length > 0 && ![...states, getState].some((j) => j.includes('sleep 600') || j.includes('timeout 600')), `${states.length} states`);
  await ctx.close();
  try { tmux('kill-window', '-t', 'dev:trace'); } catch { /* ignore */ }
}

// Item 292 step 2, for an app that knows only `service:<name>`: the page's service instances
// (svcinst:<id>) are translated at the bridge. A fake launcher carries one service (hbsvc).
async function serviceInstancesRun(browser, errors) {
  const label = 'instances';
  const { ctx, page } = await newPage(browser, { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    { fn: fakeHost, arg: CLOSED }, errors);
  await page.route(/\/_launcher\/services(\?|$)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ name: 'hbsvc', port: 18191, path: '', url: 'http://127.0.0.1:18191/', frameable: true, alive: true, remotePort: 3000, localPort: 18191 }]),
  }));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const ready = await page.waitForFunction(() => window.splitManager?.services?.launcher === true, null, { timeout: 20000 }).then(() => true, () => false);
  check(`${label}: the page sees the fake launcher`, ready);
  await sleep(500);
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello offers the serviceInstances feature`, !!hello && hello.features.includes('serviceInstances'), JSON.stringify(hello?.features?.slice(-4)));
  // The app's command names service:<name>: that service's first instance (made when there is none).
  const none = await page.evaluate(() => window.splitManager.services.instances.byService('hbsvc').length);
  const ok = await cmd(page, 'openService', { name: 'service:hbsvc' });
  const inst = await page.evaluate(() => window.splitManager.services.instances.byService('hbsvc').map((i) => i.id));
  check(`${label}: openService service:<name> makes the first instance (none before) and shows it`, none === 0 && ok === true && inst.length === 1, `${none} ${ok} ${inst}`);
  const opened = (await msgs(page)).filter((x) => x.m.type === 'openService').map((x) => x.m);
  check(`${label}: …and the app is told to open that service by name`, opened.length === 1 && opened[0].name === 'hbsvc', JSON.stringify(opened));
  const ok2 = await cmd(page, 'openService', { name: 'service:hbsvc' });
  check(`${label}: a second command picks the same instance, not a new one`, ok2 === true
    && await page.evaluate(() => window.splitManager.services.instances.byService('hbsvc').length) === 1);
  check(`${label}: a name that is not a service ref is refused`, await cmd(page, 'openService', { name: 'tmux:@1' }) === false);
  // The terminal now shows the instance (as a native view of it would): the app sees service:<name>.
  await page.evaluate((id) => { window.splitManager._itemOf = () => ({ id: `svcinst:${id}` }); }, inst[0]);
  const st = await page.evaluate(() => window.tmuxToGoHost.getState());
  check(`${label}: focusedItem is service:hbsvc, never svcinst:`, st.focusedItem === 'service:hbsvc', String(st.focusedItem));
  await cmd(page, 'toggleSidebar');
  const sent = await stateUntil(page, (x) => x.focusedItem === 'service:hbsvc', 4000);
  check(`${label}: …in the state message too`, sent?.focusedItem === 'service:hbsvc', String(sent?.focusedItem));
  check(`${label}: no message to the app names a svcinst ref`, !JSON.stringify((await msgs(page)).map((x) => x.m)).includes('svcinst:'));
  // An app that declares support gets the instance ref as it is.
  const echoed = await page.evaluate(() => { window.tmuxToGoHost.setProfile({ ...JSON.parse(JSON.stringify(window.tmuxToGoHost.getProfile())), serviceInstances: true }); return window.tmuxToGoHost.getProfile().serviceInstances; });
  const st2 = await page.evaluate(() => window.tmuxToGoHost.getState());
  check(`${label}: with profile serviceInstances the profile echoes it and focusedItem is svcinst:<id>`, echoed === true && st2.focusedItem === `svcinst:${inst[0]}`, String(st2.focusedItem));
  // Open and close by id (item 292): the state lists the live instances, the commands take their ids.
  const second = await page.evaluate(() => window.splitManager.services.instances.create('hbsvc')?.id);
  const listed = await page.evaluate(() => window.tmuxToGoHost.getState().serviceInstances);
  check(`${label}: state.serviceInstances lists both instances as { id: svcinst:<id>, service, name, order }`,
    Array.isArray(listed) && listed.length === 2 && listed[0].id === `svcinst:${inst[0]}` && listed[1].id === `svcinst:${second}`
    && listed.every((i, k) => i.service === 'hbsvc' && typeof i.name === 'string' && i.name && i.order === k), JSON.stringify(listed));
  const nOpen = (await msgs(page)).filter((x) => x.m.type === 'openService').length;
  const okOpen = await cmd(page, 'openServiceInstance', { id: `svcinst:${second}` });
  check(`${label}: openServiceInstance shows that instance (the app is told) and an unknown id is refused`,
    okOpen === true && (await msgs(page)).filter((x) => x.m.type === 'openService').length > nOpen
    && await cmd(page, 'openServiceInstance', { id: 'svcinst:nope' }) === false);
  const lastOpen = (await msgs(page)).filter((x) => x.m.type === 'openService').pop()?.m;
  check(`${label}: with the flag the openService post names the shown instance`, lastOpen?.instance === `svcinst:${second}`, JSON.stringify(lastOpen));
  const stShown = await page.evaluate(() => window.tmuxToGoHost.getState());
  check(`${label}: focusedItem is the shown instance while the app's region shows it`, stShown.focusedItem === `svcinst:${second}`, String(stShown.focusedItem));
  const svcRow = stShown.services.find((x) => x.name === 'hbsvc');
  check(`${label}: state.services carries remotePort and localPort`, svcRow?.remotePort === 3000 && svcRow?.localPort === 18191, JSON.stringify(svcRow));
  // Item 329: the app's native x steps the shown instance aside: the app is told to close its region, the
  // instance stays (listed, in Last used and in Exposé); an unknown id or an instance not shown does nothing.
  const nClose = (await msgs(page)).filter((x) => x.m.type === 'closeService').length;
  const noSide = [await cmd(page, 'stepAsideServiceInstance', { id: 'svcinst:nope' }), await cmd(page, 'stepAsideServiceInstance', { id: `svcinst:${inst[0]}` }),
    await cmd(page, 'stepAsideServiceInstance', { id: 'tmux:@3' }), await cmd(page, 'stepAsideServiceInstance', {})];
  check(`${label}: stepAsideServiceInstance refuses an unknown id and an instance that is not shown, and tells the app nothing`,
    noSide.every((x) => x === false) && (await msgs(page)).filter((x) => x.m.type === 'closeService').length === nClose, JSON.stringify(noSide));
  check(`${label}: stepAsideServiceInstance is among the hello commands`, (await msgs(page)).find((x) => x.m.type === 'hello')?.m.commands.includes('stepAsideServiceInstance') === true);
  const okSide = await cmd(page, 'stepAsideServiceInstance', { id: `svcinst:${second}` });
  const kept = await page.evaluate((id) => { const m = window.splitManager; return {
    shown: m.services.hostShownInstance(), has: m.services.instances.has(id),
    last: m.lastUsedWindows().some((e) => e.id === `svcinst:${id}`), expose: m.exposeItems().some((e) => e.item.id === `svcinst:${id}`) }; }, second);
  check(`${label}: stepAsideServiceInstance closes the app's region (the app is told) and keeps the instance in Last used and Exposé`,
    okSide === true && (await msgs(page)).filter((x) => x.m.type === 'closeService').length === nClose + 1
    && kept.shown === null && kept.has && kept.last && kept.expose, JSON.stringify(kept));
  check(`${label}: …and stepping the same instance aside again does nothing`, await cmd(page, 'stepAsideServiceInstance', { id: `svcinst:${second}` }) === false);
  const stillListed = await page.evaluate(() => window.tmuxToGoHost.getState().serviceInstances.length);
  check(`${label}: …the state still lists both instances`, stillListed === 2, String(stillListed));
  const okClose = await cmd(page, 'closeServiceInstance', { id: `svcinst:${inst[0]}` });
  const after = await stateUntil(page, (x) => Array.isArray(x.serviceInstances) && x.serviceInstances.length === 1, 4000);
  check(`${label}: closeServiceInstance closes only that one, and the state message follows`,
    okClose === true && after?.serviceInstances?.[0]?.id === `svcinst:${second}` && await cmd(page, 'closeServiceInstance', { id: `svcinst:${inst[0]}` }) === false,
    JSON.stringify(after?.serviceInstances));
  await ctx.close();
}

// Resume (user report 2026-12-19): the app resumes a dropped connection with a new launcher and keeps
// the page and the instance its region shows. The new launcher's list carries a new sign-in address
// (ticket; also a new local port); the old cookie is refused there, so the page hands the app the new
// address for the shown instance (openService, marked renewed), once per change and never on a poll with
// the same list. A native host that takes instances (profile serviceInstances). Waits are on state only.
// BREAK=renew cuts the renewal out: the checks marked (renew) must fail.
async function serviceResumeRun(browser, errors) {
  const label = 'resume';
  const { ctx, page } = await newPage(browser, { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    { fn: fakeHost, arg: { ...CLOSED, serviceInstances: true } }, errors);
  const launcher = { ticket: 'T1', port: 18191 };
  const listOf = () => [{ name: 'rsvc', port: 3000, path: '', url: `http://127.0.0.1:${launcher.port}/`, frameable: true, alive: true,
    remotePort: 3000, localPort: launcher.port, open: `http://127.0.0.1:${launcher.port}/__tmuxtogo/service-auth?ticket=${launcher.ticket}&to=%2F` }];
  await page.route(/\/_launcher\/services(\?|$)/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(listOf()) }));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const ready = await page.waitForFunction(() => window.splitManager?.services?.launcher === true
    && (window.__hostMsgs || []).some((x) => x.m.type === 'hello'), null, { timeout: 20000 }).then(() => true, () => false);
  check(`${label}: the page sees the fake launcher and says hello`, ready);
  const opens = async () => (await msgs(page)).filter((x) => x.m.type === 'openService').map((x) => x.m);
  // One ask of the launcher's list, as the poll makes (the model emits only when the list changed).
  const poll = () => page.evaluate(() => window.splitManager.services.model.refresh().then(() => true));
  const ok = await cmd(page, 'openService', { name: 'service:rsvc' });
  const first = (await opens())[0];
  check(`${label}: setup: the pick posts openService with the sign-in address and the instance`,
    ok === true && (await opens()).length === 1 && first?.url === listOf()[0].open && /^svcinst:/.test(first?.instance || '') && first?.renewed === undefined,
    JSON.stringify(first));
  const shown = await page.evaluate(() => window.splitManager.services.hostShownInstance());
  check(`${label}: setup: the instance is the one the app's region shows`, !!shown && first?.instance === `svcinst:${shown}`, String(shown));
  await poll();
  check(`${label}: a poll with the same list posts nothing`, (await opens()).length === 1, String((await opens()).length));
  // The launcher restarts (the app resumed): a new ticket.
  launcher.ticket = 'T2';
  await poll();
  const n2 = await page.waitForFunction(() => (window.__hostMsgs || []).filter((x) => x.m.type === 'openService').length >= 2, null, { timeout: 4000 })
    .then(() => true, () => false);
  const re = (await opens())[1];
  check(`${label}: (renew) a new ticket hands the app the new sign-in address for the shown instance, marked renewed`,
    n2 && re?.url === listOf()[0].open && re?.name === 'rsvc' && re?.instance === first?.instance && re?.renewed === true, JSON.stringify(re));
  await poll();
  check(`${label}: …once: the next poll with that list posts nothing`, (await opens()).length === 2, String((await opens()).length));
  // A new local port as well.
  launcher.ticket = 'T3'; launcher.port = 18192;
  await poll();
  const n3 = await page.waitForFunction(() => (window.__hostMsgs || []).filter((x) => x.m.type === 'openService').length >= 3, null, { timeout: 4000 })
    .then(() => true, () => false);
  check(`${label}: (renew) a new local port hands the app that address`, n3 && (await opens())[2]?.url === listOf()[0].open, JSON.stringify((await opens())[2]));
  const st = await page.evaluate(() => window.tmuxToGoHost.getState());
  check(`${label}: the state still names the shown instance, and state.services carries the plain address`,
    st.focusedItem === first?.instance && st.services?.[0]?.url === `http://127.0.0.1:${launcher.port}/`, JSON.stringify([st.focusedItem, st.services?.[0]?.url]));
  // The region closed (a window picked): a later change reopens nothing.
  const nClose = (await msgs(page)).filter((x) => x.m.type === 'closeService').length;
  await page.evaluate(() => window.splitManager.services.closeHosted());
  const closed = (await msgs(page)).filter((x) => x.m.type === 'closeService').length === nClose + 1;
  launcher.ticket = 'T4';
  await poll();
  const sig = await page.evaluate(() => window.splitManager.services.model._sig || '');
  check(`${label}: after closeService a new ticket posts nothing (the list was read: ${sig.includes('T4')})`,
    closed && sig.includes('T4') && (await opens()).length === 3, String((await opens()).length));
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}: ${process.env.BREAK === '1' ? 'host-bridge.js is served as a stub' : 'that addition is cut out'}`);
  await hostedRun(browser, 'phone', { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, true, errors);
  await hostedRun(browser, 'desktop', { viewport: { width: 1400, height: 860 } }, false, errors);
  await browserRun(browser, 'phone', { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, errors);
  await browserRun(browser, 'desktop', { viewport: { width: 1400, height: 860 } }, errors);
  await additionsRun(browser, errors);
  await blockedNoneRun(browser, errors);
  await composeRun(browser, errors);
  await copyFocusRun(browser, errors);
  await sidebarModeRun(browser, 'phone', { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, true, 'floating', errors);
  await sidebarModeRun(browser, 'wide', { viewport: { width: 1400, height: 860 } }, false, 'saved', errors);
  await traceRun(browser, errors);
  await serviceInstancesRun(browser, errors);
  await serviceResumeRun(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

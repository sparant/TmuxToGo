// Verification driver: the host bridge, version 1 (resources/js/host-bridge.js).
//
// A fake native host — window.webkit.messageHandlers.webtmuxHost, installed before
// the page loads, recording every message — and __webtmuxHostInit with the closed-
// Duo profile (recents only, all four controls hosted). At phone width with touch
// (402×874) and at desktop width (1400×860):
//
//   • hello arrives once, soon after load, with version 1, the five commands and the
//     state the toolbar drew; window.webtmuxHost is there;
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
// BREAK=1 serves a stub host-bridge.js (no bridge): the driver must then fail.
// Run exactly like run.sh does, with DRIVER=verify-host-bridge.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 420000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const CLOSED = { toolbar: 'recents', hostControls: ALL, insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null };

// The fake host, as an init script: records messages (structured-cloned, as WebKit
// does) with the time they arrived, and the time the DOM was ready.
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { webtmuxHost: {
    postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__webtmuxHostInit = { v: 1, profile };
  document.addEventListener('DOMContentLoaded', () => { window.__dcl = performance.now(); });
};

// Where each hosted control is drawn, and whether it is really on screen.
const SEL = { status: '.spin', tools: '.tbtn.fold', mode: '.mode', sidebar: '.sidebar-toggle' };
const controls = (page) => page.evaluate((SEL) => {
  const tb = document.querySelector('webtmux-toolbar');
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
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.webtmuxHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.webtmuxHost?.setProfile(p), p);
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
const box = (page, sel) => page.evaluate((sel) => {
  const tb = document.querySelector('webtmux-toolbar');
  const el = tb.shadowRoot.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const visible = r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none';
  const inView = r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  const hit = visible ? tb.shadowRoot.elementFromPoint(r.left + Math.min(20, r.width / 2), r.top + Math.min(14, r.height / 2)) : null;
  return {
    visible, inView, onTop: !!hit && el.contains(hit),
    top: Math.round(r.top), right: Math.round(r.right), left: Math.round(r.left), bottom: Math.round(r.bottom), vw: innerWidth,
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
  check(`${label}: …first, and within 3 s of the DOM being ready`, all[0]?.m.type === 'hello' && hellos[0].at - dcl < 3000,
    `after ${hellos[0] ? Math.round(hellos[0].at - dcl) : '?'} ms`);
  check(`${label}: hello says bridge 1 and lists the five commands`, h?.bridge === 1
    && JSON.stringify(h.commands) === JSON.stringify(['toggleSidebar', 'toggleCopyMode', 'toggleTools', 'openStatus', 'showPanel']), JSON.stringify(h?.commands));
  const st = h?.state || {};
  check(`${label}: hello's state has the version-1 fields`, typeof st.copyMode === 'boolean' && typeof st.bufferCount === 'number'
    && typeof st.sidebarOpen === 'boolean' && typeof st.toolsOpen === 'boolean' && typeof st.previewCount === 'number'
    && typeof st.previewHidden === 'boolean' && ['live', 'slow', 'lost'].includes(st.link) && st.panel === null, JSON.stringify(st));
  const t0 = await truth(page);
  check(`${label}: …and it is the page's state`, st.sidebarOpen === t0.sidebarOpen && st.copyMode === t0.copyMode && st.toolsOpen === t0.toolsOpen,
    `${JSON.stringify(st)} vs ${JSON.stringify(t0)}`);
  check(`${label}: window.webtmuxHost is version 1`, await page.evaluate(() => window.webtmuxHost?.version === 1));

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
    const b = document.querySelector('webtmux-toolbar').shadowRoot.querySelector('button[aria-label="Exposé — all windows"]');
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
  check(`${label}: …the status menu opens on screen, right-aligned under the toolbar`,
    !!menu && menu.visible && menu.inView && menu.onTop && menu.top >= c.tb.bottom && menu.right >= menu.vw - 16,
    JSON.stringify({ menu, tb: c.tb }));
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-status.png` });
  check(`${label}: openStatus again closes it`, (await cmd(page, 'openStatus')) === true && !(await truth(page)).linkMenuOpen
    && !(await page.evaluate(() => !!document.querySelector('webtmux-toolbar').shadowRoot.querySelector('.link-menu'))));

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
  const states = (await msgs(page)).map((x) => JSON.stringify(x.m.state));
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
    window.__webtmuxHostInit = { v: 1, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'] } };
    try { localStorage.setItem('webtmuxHost', JSON.stringify({ toolbar: 'recents', hostControls: ['mode'] })); } catch { /* ignore */ }
    // A handler without postMessage is no handler.
    window.webkit = { messageHandlers: { webtmuxHost: {} } };
  };
  const { ctx, page } = await newPage(browser, opts, { fn: tryInit }, errors);
  await page.goto(URL + '?toolbar=recents&hostControls=status,tools,mode,sidebar&webtmuxHost=1#host', { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const g = await page.evaluate(() => ({
    hasGlobal: 'webtmuxHost' in window,
    insetVars: ['top', 'right', 'bottom', 'left'].map((s) => getComputedStyle(document.documentElement).getPropertyValue(`--wt-host-inset-${s}`).trim()),
    profile: document.querySelector('webtmux-toolbar').hostProfile ?? null,
  }));
  check(`${label}, no handler: no window.webtmuxHost`, !g.hasGlobal);
  check(`${label}, no handler: no profile reaches the toolbar`, g.profile === null, JSON.stringify(g.profile));
  check(`${label}, no handler: the inset variables stay 0`, g.insetVars.every((v) => v === '0px'), JSON.stringify(g.insetVars));
  const c = await controls(page);
  check(`${label}, no handler: every control is shown and takes a ${opts.hasTouch ? 'tap' : 'click'}`, ALL.every((k) => c[k].shown && c[k].hits) && c.attrs.length === 0,
    JSON.stringify({ ...Object.fromEntries(ALL.map((k) => [k, c[k].shown])), attrs: c.attrs }));
  await page.screenshot({ path: `/src/screenshots/verify/host-${label}-browser.png` });
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK === '1') console.log('BREAK=1: host-bridge.js is served as a stub');
  await hostedRun(browser, 'phone', { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, true, errors);
  await hostedRun(browser, 'desktop', { viewport: { width: 1400, height: 860 } }, false, errors);
  await browserRun(browser, 'phone', { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, errors);
  await browserRun(browser, 'desktop', { viewport: { width: 1400, height: 860 } }, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

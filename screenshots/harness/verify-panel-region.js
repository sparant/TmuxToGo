// Verification driver: the panel region (resources/js/panel-region.js, panel-host.js),
// driven through the host bridge the way the iPhone app drives it.
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, recording every
// message) gives the page an open-foldable profile: a panel region and a hinge. Two
// poses, both with touch:
//
//   • book    720×1100, region in the bottom half, hinge across the middle;
//   • laptop 1100×720, region in the right half, hinge down the middle.
//
// Part 1 — the terminals stay out of the region:
//   • hello reports panel 'none' (a region, nothing chosen yet);
//   • no terminal (region box, xterm screen) reaches into the region or the hinge,
//     the terminals really shrank (fewer rows/columns) and tmux was told (its client
//     is that size); the panel host fills the region exactly;
//   • setProfile with panelRegion null gives the normal layout back with no reload
//     (a marker on window and the same xterm survive), and panel goes back to null;
//     the region coming back shrinks them again.
//
// Part 2 — one panel at a time in the region, on a page loaded with the region in its
// init profile:
//   • hello says panel 'none' and nothing is drawn in the region;
//   • showPanel('sidebar' | 'preview' | 'expose') answers true, the panel fills the
//     region and replaces the one before, state.panel follows; the terminals stay out;
//   • showing a panel does not take the keyboard from the terminal, and a tap in a
//     terminal does not close it; a tap on an Exposé tile switches the window and
//     Exposé stays; the page's own ⌃⌥W puts the sidebar in the region;
//   • a window added to the parked preview brings the preview up; corner-pinned
//     windows are drawn in the region's grid too;
//   • showPanel('none') empties the region and the terminals still keep out of it;
//     unknown names and showPanel without a region answer false;
//   • the region going puts back what was there before it came: the open floating
//     sidebar, the preview's bar tile at its edge and its corner box, with no reload;
//   • corner boxes keep inside the host's insets.
//
// Part 3 — blocked rectangles meet the region (book pose): a camera at the top right of
// the terminal half and a rectangle inside the region. Nothing is drawn under the
// camera (hit-tested; xterm's cells), the toolbar sits beside it, the terminals stay
// out of the region and the hinge, the panel host still fills the region exactly, the
// sidebar shown there is whole; the layout object says so. BREAK=blocked serves
// panel-host.js with the blocked rectangles ignored: part 3 must then fail.
//
// Part 4 — the toolbar row in the region (profile toolbarPlace 'panel'), both poses,
// with the hosted closed-style toolbar (recents strip, all four controls hosted):
// hello lists the feature; the toolbar is the region's top row and the panel host the
// rest under it (layout object and DOM agree); the terminals have their whole side,
// from its top, and nothing of them is in the region or the hinge; the sidebar shown
// fills the panel under the row, which stays visible and tappable; the tools tray and
// the status menu hang under the row inside the region; the field going puts the
// toolbar back above the terminals and the panel back to the whole region, no reload.
// BREAK=toolbarplace serves panel-host.js with the field ignored: part 4 must fail.
//
// Part 5 — the windows sidebar in a wide region lists each session's windows in two
// columns (sidebar.js, a two-track grid under :host(.ttg-panel-region)), with 13
// and more windows over the sessions in the "all" view: in the app's propped geometry (669×951,
// region 0,496 585×421, toolbar in the region) two columns, across then down (DOM order
// = left, right, next row), no row wider than the list and no
// sideways scroll, the active row on screen, the drop gap read in the column under the
// pointer, a filter that leaves one row shows it at the top left; in the laptop pose
// (a 540 px region) one column. BREAK=onecol serves sidebar.js without the columns:
// part 5 must fail.
//
// Part 6 — the region leaves no trace (book pose): with the preview holding a window
// but hidden, the sidebar closed and Exposé closed, a region comes, showPanel walks
// preview → sidebar → expose → preview (the preview drawn in the region though
// hidden), and the region goes: the preview is hidden and not drawn again, the
// sidebar and Exposé closed, the shared store's pip/sidebar/expose sections in tmux
// (@ttg_state, what every other browser reads) and in the page, and this tab's
// sessionStorage, are what they were before the region came. BREAK=leak serves
// panel-host.js un-hiding the preview for the region (the old behaviour): part 6
// must fail.
//
// Part 7 — the app's propped geometry with the region run down to the screen's edge
// (0,496 585×455 in 669×951, insets 82/0/34/0): the sidebar's box reaches the bottom
// edge and is what is drawn there, its content kept 34 px above it; the page's edges
// are the terminal's colour, not the toolbar's; in the region the sidebar draws only
// session|all (no float|mount, pin|auto), and out of it all three again. BREAK=bottompad
// (no --ttg-panel-pad-bottom) and BREAK=switches (the switches drawn in the region) must
// each fail part 7.
//
// Part 8 — the session|all switch rides the first heading's line in the region (wide 585 px
// region and the ~371 px side-by-side half, session and all views): same row as the heading
// (centres within 4 px), right-aligned inside the sidebar, at its natural width (the width
// of its two labels, as drawn on a desktop sidebar), under half the row, at least 28 px
// tall; the heading is not clipped; the first window row is higher than with the switch on
// a row of its own (before/after printed); a tap on "all" still switches the list; out of
// the region the desktop sidebar is as before. BREAK=fullrow serves sidebar.js without the
// inline rules (the full-row switch): part 8 must fail.
// Part 9 — the toolbar row across a side-by-side split (profile toolbarPlace 'span',
// feature toolbarSpan), hosted closed-style toolbar: in the laptop pose the row is the
// top of the page across BOTH halves and the hinge (layout object and DOM agree), the
// terminals start under it and keep left of the hinge, the panel host is the region
// less the row's height, the hinge under the row is empty (hit-tested: nothing of the
// page's but the background), the recents strip is wider than the terminal half, and
// the tools tray and the status menu hang under the row's right end; in the book pose
// (region below) 'span' is exactly 'terminals'; going to 'terminals' in the laptop pose
// puts the row back over the terminal half, no reload. BREAK=span serves
// panel-region.js with 'span' ignored: part 9 must fail.
//
// Part 10 — the toolbar hidden (profile toolbarHidden, feature toolbarHidden), hosted
// closed-style toolbar: on the closed phone (382×678, no region) the row is not drawn,
// the terminals start at the top and tmux gets more rows, the layout has no toolbar,
// the tools put out before are closed and toggleTools / openStatus answer false; shown
// again the row and the rows come back, the same terminal, no reload. With the row in
// the region (book, toolbarPlace 'panel') the panel host is the whole region; with
// 'span' (laptop) the terminals start at the top and the panel host is the whole region;
// both come back when the field goes. BREAK=hidden serves panel-host.js with the field
// ignored: part 10 must fail.
//
// BREAK=layout serves panel-host.js with the region's insets not applied (only the
// host's own): part 1 must then fail. BREAK=placement serves it with the panels' region
// placement switched off: part 2 must then fail. Run exactly like run.sh does, with
// DRIVER=verify-panel-region.js.
const { chromium, webkit } = require('playwright');
const { execFileSync } = require('child_process');
const { stateOption } = require('./state-option.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const POSES = {
  book: {
    vp: { width: 720, height: 1100 },
    panelRegion: { x: 0, y: 560, width: 720, height: 540 },
    hinge: { x: 0, y: 550, width: 720, height: 10 },
  },
  laptop: {
    vp: { width: 1100, height: 720 },
    panelRegion: { x: 560, y: 0, width: 540, height: 720 },
    hinge: { x: 550, y: 0, width: 10, height: 720 },
  },
};
const profileOf = (pose, extra = {}) => ({
  toolbar: 'full', hostControls: [], insets: Z, panelRegion: pose.panelRegion, hinge: pose.hinge, ...extra,
});

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state' || all[i].m.type === 'hello') return all[i].m.state;
  return null;
};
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

const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
const overlaps = (a, b) => !!a && !!b && a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5
  && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

// Every terminal surface on the page: the region boxes and the xterm screens, and
// the focused terminal's size.
const terms = (page) => page.evaluate(() => {
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const boxes = [];
  for (const el of document.querySelectorAll('#app .region, #app .region-term, #app .xterm-screen')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) boxes.push({ cls: el.className.split(' ')[0], ...R(r) });
  }
  const t = window.splitManager.focusedUnit.terminal;
  const host = document.getElementById('ttg-panel-host');
  const hr = host ? host.getBoundingClientRect() : null;
  return {
    boxes,
    rows: t.rows, cols: t.cols,
    host: hr && getComputedStyle(host).display !== 'none' ? R(hr) : null,
    marker: window.__marker || null,
    sameTerm: window.__term === t,
    attr: document.documentElement.getAttribute('data-ttg-panel-region'),
  };
});

// The tmux client tmuxtogo attached, by its size: is there one exactly rows×cols?
function tmuxHasClient(cols, rows) {
  try {
    const out = tmux('list-clients', '-F', '#{client_width}x#{client_height}');
    return out.split('\n').map((s) => s.trim()).filter(Boolean).includes(`${cols}x${rows}`) ? out.trim() : false;
  } catch (e) { return false; }
}
async function tmuxClientUntil(cols, rows, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = tmuxHasClient(cols, rows);
    if (ok) return ok;
    await sleep(200);
  }
  return false;
}

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (process.env.BREAK === 'layout') {
    await ctx.route('**/js/panel-host.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      // The region's chrome distances are not written: only the host's insets.
      body = body.replace('for (const [k, v] of Object.entries(layoutVars(layout))) root.style.setProperty(k, v);',
        "for (const [k, v] of Object.entries(layoutVars(layout))) if (!k.startsWith('--ttg-host-inset-')) root.style.setProperty(k, v);");
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'placement') {
    await ctx.route('**/js/panel-host.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      body = body.replace('const place = () => {', 'const place = () => { return;');
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'blocked') {
    await ctx.route('**/js/panel-host.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      body = body.replace('blocked = blockedLayout(viewport(), layout, profile?.blocked);', 'blocked = blockedLayout(viewport(), layout, []);');
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'bottompad') {
    await ctx.route('**/js/panel-region.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("vars['--ttg-panel-pad-bottom'] = px(layout.padBottom || 0);", "vars['--ttg-panel-pad-bottom'] = '0px';");
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'switches') {
    await ctx.route('**/js/components/sidebar.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('const forced = !showsPlacementSwitches(this.hostProfile, this.region);', 'const forced = sidebarForced(this.hostProfile, this.region);');
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'leak') {
    await ctx.route('**/js/panel-host.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("if (pip) pip.placement = shown === 'preview' ? 'region' : 'parked';",
        "if (pip) pip.placement = shown === 'preview' ? 'region' : 'parked'; if (shown === 'preview' && pip?.hidden) pip.setHidden(false);");
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'onecol') {
    await ctx.route('**/js/components/sidebar.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('display: grid;\n      grid-template-columns: repeat(auto-fill, minmax(max(260px, calc((100% - 16px) / 2)), 1fr));', 'display: block;');
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'fullrow') {
    await ctx.route('**/js/components/sidebar.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).split(':host(.ttg-panel-region) .mode-row').join(':host(.nowhere) .mode-row');
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'rowgap') {
    await ctx.route('**/js/components/sidebar.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text())
        .replace('    if (this.region) {\n      return html`<div class=${cls}', '    if (false) {\n      return html`<div class=${cls}')
        .replace('    if (this.full) {\n      return html`<div class=${cls}', '    if (false) {\n      return html`<div class=${cls}');
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'toolbarplace') {
    await ctx.route('**/js/panel-host.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      body = body.replace('layout = regionLayout(viewport(), profile);', "layout = regionLayout(viewport(), { ...profile, toolbarPlace: 'terminals' });");
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'hidden') {
    await ctx.route('**/js/panel-host.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('if (profile?.toolbarHidden) {', 'if (false) {');
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'span') {
    await ctx.route('**/js/panel-region.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("profile?.toolbarPlace === 'span' &&", 'false &&');
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

// ---- part 1: the terminals stay out of the region ---------------------------------

async function terminalsOut(page, label, pose) {
  const keepOut = [pose.panelRegion, pose.hinge];
  const t = await terms(page);
  const bad = t.boxes.filter((b) => keepOut.some((k) => overlaps(b, k)));
  check(`${label}: no terminal surface reaches into the region or the hinge`, t.boxes.length >= 3 && bad.length === 0,
    `${t.boxes.length} boxes; overlapping: ${JSON.stringify(bad.slice(0, 3))}`);
  check(`${label}: the panel host fills the region exactly`, JSON.stringify(t.host) === JSON.stringify(pose.panelRegion),
    `host=${JSON.stringify(t.host)}`);
  return t;
}

async function part1(browser, label, pose, opts, errors) {
  // The same pose with no region first: the normal size to compare against.
  const { ctx, page } = await newPage(browser, opts, profileOf(pose, { panelRegion: null, hinge: null }), errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const full = await terms(page);
  check(`${label}: without a region panel is null and the page is as before`, (await lastState(page))?.panel === null && full.host === null && full.attr === null,
    JSON.stringify({ host: full.host, attr: full.attr }));
  await page.evaluate(() => { window.__marker = 'no-reload'; window.__term = window.splitManager.focusedUnit.terminal; });

  // The region arrives live.
  check(`${label}: setProfile with a region returns true`, (await setProfile(page, profileOf(pose))) === true);
  await sleep(900);
  let st = await stateUntil(page, (s) => s.panel === 'none');
  check(`${label}: a region with nothing chosen reports panel 'none'`, st?.panel === 'none', JSON.stringify(st));
  let t = await terminalsOut(page, `${label}, region`, pose);
  const shrank = label === 'book' ? t.rows < full.rows && t.cols === full.cols : t.cols < full.cols && t.rows === full.rows;
  check(`${label}: the terminal shrank (refit, not covered)`, shrank, `full ${full.cols}x${full.rows} → ${t.cols}x${t.rows}`);
  const cl = await tmuxClientUntil(t.cols, t.rows);
  check(`${label}: tmux was resized to the smaller terminal`, !!cl, `want ${t.cols}x${t.rows}; clients: ${tmuxHasClient(0, 0) || tmux('list-clients', '-F', '#{client_width}x#{client_height}').trim()}`);
  check(`${label}: no reload, same xterm`, t.marker === 'no-reload' && t.sameTerm);
  await page.screenshot({ path: `/src/screenshots/verify/panel-${label}-region.png` });

  // The region goes: the normal layout returns, with no reload.
  await setProfile(page, profileOf(pose, { panelRegion: null, hinge: null }));
  await sleep(900);
  t = await terms(page);
  st = await stateUntil(page, (s) => s.panel === null);
  check(`${label}: panelRegion null gives the full size back`, t.rows === full.rows && t.cols === full.cols, `${t.cols}x${t.rows} vs ${full.cols}x${full.rows}`);
  check(`${label}: …with no panel host, panel null, no reload`, t.host === null && st?.panel === null && t.marker === 'no-reload' && t.sameTerm,
    JSON.stringify({ host: t.host, panel: st?.panel }));
  check(`${label}: tmux has the full size again`, !!(await tmuxClientUntil(full.cols, full.rows)));

  // And back, as the init profile would have it.
  await setProfile(page, profileOf(pose));
  await sleep(900);
  t = await terminalsOut(page, `${label}, region again`, pose);
  return { ctx, page, full };
}

// ---- part 2: the panels in the region ----------------------------------------------

// What is drawn where: each panel's rectangle (null when not on screen), the
// preview's tiles, and who has the keyboard.
const panels = (page) => page.evaluate(() => {
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const on = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
  const m = window.splitManager;
  const sb = m.sidebar;
  const bar = m.pip.shadowRoot.querySelector('.bar');
  const back = m.expose.shadowRoot.querySelector('.backdrop');
  const ae = document.activeElement;
  return {
    sidebar: on(sb) ? R(sb.getBoundingClientRect()) : null,
    sidebarRegion: sb.classList.contains('ttg-panel-region'),
    bar: on(bar) && bar.classList.contains('on') ? { ...R(bar.getBoundingClientRect()), edge: bar.getAttribute('edge') } : null,
    barTiles: [...m.pip.shadowRoot.querySelectorAll('.bar .ptile')].map((t) => R(t.getBoundingClientRect())),
    barEmpty: !!m.pip.shadowRoot.querySelector('.bar .empty'),
    corners: [...m.pip.shadowRoot.querySelectorAll('.pipbox.on')].map((b) => ({ corner: b.getAttribute('corner'), ...R(b.getBoundingClientRect()) })),
    placement: m.pip.placement,
    slots: m.pip._wins.map((w) => `${w.windowId}@${w.slot}`),
    expose: m.expose.open && on(back) ? R(back.getBoundingClientRect()) : null,
    exposeTiles: m.expose.open ? m.expose.shadowRoot.querySelectorAll('.tile').length : 0,
    termHasKeys: !!ae && ae.classList.contains('xterm-helper-textarea'),
    active: ae ? (ae.tagName + '.' + (ae.className || '')).slice(0, 60) : null,
    win: m.focusedUnit.layout?.activeWindowId || '',
    marker: window.__marker || null,
  };
});
const same = (a, b) => !!a && !!b && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1
  && Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
const inside = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;

async function touchTap(cdp, { x, y }) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await sleep(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(500);
}
// A tap in the middle of the focused terminal.
async function tapTerminal(page, cdp) {
  const at = await page.evaluate(() => {
    const r = window.splitManager.focusedUnit.terminalEl.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await touchTap(cdp, at);
}
const focusTerminal = (page) => page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());
async function until(page, pred, ms = 3000) {
  const t0 = Date.now();
  let p = null;
  while (Date.now() - t0 < ms) {
    p = await panels(page);
    if (pred(p)) return p;
    await sleep(120);
  }
  return p;
}
// Two windows of the server to put in the preview.
const twoWindows = (page) => page.evaluate(() => {
  const l = window.splitManager.focusedUnit.layout;
  const ws = (l?.windows || []).filter((w) => w.id !== l.activeWindowId).slice(0, 2);
  return ws.map((w) => ({ id: w.id, meta: { index: w.index, name: w.name, session: l.sessionName } }));
});

async function part2(browser, label, pose, opts, errors) {
  const { ctx, page } = await newPage(browser, opts, profileOf(pose), errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const cdp = await ctx.newCDPSession(page);
  await page.evaluate(() => { window.__marker = 'no-reload'; });
  const region = pose.panelRegion;

  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello from a page loaded with a region says panel 'none'`, hello?.state?.panel === 'none', JSON.stringify(hello?.state));
  check(`${label}: hello advertises the panel region`, hello?.features?.[0] === 'panelRegion', JSON.stringify(hello?.features));
  let p = await panels(page);
  check(`${label}: nothing is drawn in the region at first`, !p.sidebar && !p.bar && !p.expose && p.corners.length === 0, JSON.stringify(p));

  // ---- sidebar ----
  await focusTerminal(page);
  check(`${label}: showPanel('sidebar') answers true`, (await cmd(page, 'showPanel', 'sidebar')) === true);
  p = await until(page, (x) => x.sidebar);
  let st = await stateUntil(page, (s) => s.panel === 'sidebar');
  check(`${label}: the sidebar fills the region`, same(p.sidebar, region) && p.sidebarRegion, `sidebar=${JSON.stringify(p.sidebar)}`);
  check(`${label}: state says panel 'sidebar', sidebarOpen`, st?.panel === 'sidebar' && st.sidebarOpen === true, JSON.stringify(st));
  check(`${label}: showing the sidebar left the keyboard in the terminal`, p.termHasKeys, `active=${p.active}`);
  await terminalsOut(page, `${label}, sidebar shown`, pose);
  await tapTerminal(page, cdp);
  p = await panels(page);
  st = await lastState(page);
  check(`${label}: a tap in the terminal does not close the sidebar`, same(p.sidebar, region) && st?.panel === 'sidebar', JSON.stringify({ sb: p.sidebar, panel: st?.panel }));
  await page.screenshot({ path: `/src/screenshots/verify/panel-${label}-sidebar.png` });

  // ---- preview (empty), then windows added ----
  check(`${label}: showPanel('preview') answers true`, (await cmd(page, 'showPanel', 'preview')) === true);
  p = await until(page, (x) => x.bar && !x.sidebar);
  st = await stateUntil(page, (s) => s.panel === 'preview');
  check(`${label}: the preview replaces the sidebar and fills the region`, same(p.bar, region) && p.bar.edge === 'region' && !p.sidebar,
    JSON.stringify({ bar: p.bar, sb: p.sidebar }));
  check(`${label}: …an empty preview says so`, p.barEmpty && p.barTiles.length === 0);
  check(`${label}: state says panel 'preview', sidebar closed`, st?.panel === 'preview' && st.sidebarOpen === false, JSON.stringify(st));
  const wins = await twoWindows(page);
  await page.evaluate((w) => {
    window.splitManager.pip.addWindow(w[0].id, w[0].meta);
    if (w[1]) window.splitManager.pip.addWindow(w[1].id, w[1].meta, 'tr');
  }, wins);
  p = await until(page, (x) => x.barTiles.length === wins.length, 4000);
  check(`${label}: bar and corner windows are drawn in the region's grid, no corner box`, wins.length === 2 && p.barTiles.length === 2
    && p.barTiles.every((t) => inside(t, region)) && p.corners.length === 0, JSON.stringify({ tiles: p.barTiles, corners: p.corners, slots: p.slots }));
  // Every tile paints its window's screen (from the shared capture cache).
  const painted = async () => page.evaluate((ids) => ids.map((id) => {
    const rec = window.splitManager.pip._terms.get(id);
    if (!rec) return 0;
    const b = rec.term.buffer.active;
    let n = 0;
    for (let i = 0; i < b.length; i++) n += (b.getLine(i)?.translateToString(true) || '').trim().length;
    return n;
  }), wins.map((w) => w.id));
  let ink = await painted();
  for (let i = 0; i < 20 && !ink.every((n) => n > 0); i++) { await sleep(250); ink = await painted(); }
  check(`${label}: each tile in the region shows its window's screen`, ink.length === 2 && ink.every((n) => n > 0), `chars per tile: ${ink}`);
  await terminalsOut(page, `${label}, preview shown`, pose);
  await tapTerminal(page, cdp);
  st = await lastState(page);
  p = await panels(page);
  check(`${label}: a tap in the terminal does not close the preview`, st?.panel === 'preview' && !!p.bar, JSON.stringify({ panel: st?.panel }));
  await page.screenshot({ path: `/src/screenshots/verify/panel-${label}-preview.png` });

  // ---- Exposé ----
  await focusTerminal(page);
  check(`${label}: showPanel('expose') answers true`, (await cmd(page, 'showPanel', 'expose')) === true);
  p = await until(page, (x) => x.expose && x.exposeTiles > 0, 4000);
  st = await stateUntil(page, (s) => s.panel === 'expose');
  check(`${label}: Exposé replaces the preview and fills the region`, same(p.expose, region) && !p.bar && p.corners.length === 0 && p.placement === 'parked',
    JSON.stringify({ ex: p.expose, bar: p.bar, placement: p.placement }));
  check(`${label}: …with its tiles, state panel 'expose'`, p.exposeTiles > 0 && st?.panel === 'expose', `tiles=${p.exposeTiles} panel=${st?.panel}`);
  check(`${label}: showing Exposé left the keyboard in the terminal`, p.termHasKeys, `active=${p.active}`);
  await terminalsOut(page, `${label}, Exposé shown`, pose);
  await tapTerminal(page, cdp);
  p = await panels(page);
  check(`${label}: a tap in the terminal does not close Exposé`, !!p.expose && (await lastState(page))?.panel === 'expose');
  // Tap a tile of another window: the window switches, Exposé stays.
  const before = p.win;
  const tileAt = await page.evaluate((cur) => {
    const tiles = [...window.splitManager.expose.shadowRoot.querySelectorAll('.tile')];
    const t = tiles.find((x) => x.dataset.window && x.dataset.window !== cur && x.dataset.window.startsWith('@'));
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 40)), id: t.dataset.window };
  }, before);
  if (tileAt) await touchTap(cdp, tileAt);
  p = await until(page, (x) => x.win === tileAt?.id, 4000);
  check(`${label}: tapping an Exposé tile switches the window and Exposé stays`, !!tileAt && p.win === tileAt.id && !!p.expose,
    JSON.stringify({ want: tileAt?.id, got: p.win, ex: !!p.expose }));
  // …and the keys are the terminal's again: a typed letter does not go to Exposé's filter.
  await page.keyboard.press('q');
  await sleep(200);
  const q = await page.evaluate(() => window.splitManager.expose._query || '');
  check(`${label}: after the pick, typing goes to the terminal, not Exposé's filter`, q === '', `filter=${JSON.stringify(q)}`);
  await page.keyboard.press('Backspace');
  await page.screenshot({ path: `/src/screenshots/verify/panel-${label}-expose.png` });
  // The page's own chord: the sidebar into the region, in Exposé's place.
  await focusTerminal(page);
  await page.keyboard.press('Control+Alt+KeyW');
  p = await until(page, (x) => x.sidebar && !x.expose);
  st = await stateUntil(page, (s) => s.panel === 'sidebar');
  check(`${label}: the page's ⌃⌥W puts the sidebar in the region, in Exposé's place`, same(p.sidebar, region) && !p.expose && st?.panel === 'sidebar',
    JSON.stringify({ sb: p.sidebar, ex: !!p.expose, panel: st?.panel }));

  // ---- a window added while the preview is parked brings it up ----
  const extra = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    const w = (l?.windows || []).find((x) => !m.pip.hasWindow(x.id));
    if (!w) return null;
    m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    return w.id;
  });
  st = await stateUntil(page, (s) => s.panel === 'preview');
  p = await panels(page);
  check(`${label}: a window added to the parked preview shows the preview`, !!extra && st?.panel === 'preview' && !!p.bar && !p.sidebar,
    JSON.stringify({ extra, panel: st?.panel }));
  await page.evaluate((id) => window.splitManager.pip.removeWindow(id), extra);

  // ---- none ----
  check(`${label}: showPanel('none') answers true`, (await cmd(page, 'showPanel', 'none')) === true);
  p = await until(page, (x) => !x.sidebar && !x.bar && !x.expose);
  st = await stateUntil(page, (s) => s.panel === 'none');
  check(`${label}: 'none' empties the region`, !p.sidebar && !p.bar && !p.expose && p.corners.length === 0 && st?.panel === 'none', JSON.stringify(st));
  await terminalsOut(page, `${label}, none`, pose);
  check(`${label}: an unknown panel name answers false`, (await cmd(page, 'showPanel', 'keyboard')) === false);

  // ---- the region goes: everything as it was before it came ----
  await setProfile(page, profileOf(pose, { panelRegion: null, hinge: null }));
  await sleep(700);
  check(`${label}: showPanel without a region answers false`, (await cmd(page, 'showPanel', 'sidebar')) === false);
  // The state before a region: the sidebar open (floating), one window in the bar,
  // one in a corner.
  await page.evaluate((w) => {
    const m = window.splitManager;
    if (m.sidebar.collapsed) m.sidebar.toggleCollapsed();
    m.pip.setSlot(w[0].id, 'bar');
    m.pip.setSlot(w[1].id, 'bl');
  }, wins);
  await sleep(700);
  const pre = await panels(page);
  check(`${label}: before the region: sidebar open, a bar tile and a corner box`, !!pre.sidebar && !!pre.bar && pre.corners.length === 1 && pre.placement === 'normal',
    JSON.stringify({ sb: pre.sidebar, bar: pre.bar, corners: pre.corners }));
  await setProfile(page, profileOf(pose));
  await sleep(700);
  p = await panels(page);
  st = await stateUntil(page, (s) => s.panel === 'none');
  check(`${label}: the region comes: nothing in it, the open sidebar and the preview put away`, !p.sidebar && !p.bar && p.corners.length === 0 && st?.panel === 'none',
    JSON.stringify({ sb: p.sidebar, bar: p.bar, corners: p.corners, panel: st?.panel }));
  await cmd(page, 'showPanel', 'preview');
  await sleep(700);
  await setProfile(page, profileOf(pose, { panelRegion: null, hinge: null }));
  await sleep(900);
  p = await panels(page);
  st = await stateUntil(page, (s) => s.panel === null);
  check(`${label}: the region goes: the sidebar is open again where it was`, same(p.sidebar, pre.sidebar) && !p.sidebarRegion,
    JSON.stringify({ now: p.sidebar, before: pre.sidebar }));
  check(`${label}: …the preview's bar tile and corner box are back in their places`, same(p.bar, pre.bar) && p.bar.edge === pre.bar.edge
    && JSON.stringify(p.corners) === JSON.stringify(pre.corners) && JSON.stringify(p.slots) === JSON.stringify(pre.slots),
    JSON.stringify({ bar: p.bar, corners: p.corners, slots: p.slots }));
  check(`${label}: …panel null, no reload`, st?.panel === null && p.marker === 'no-reload');

  // ---- corner boxes keep inside the host's insets ----
  const insets = { top: 30, right: 24, bottom: 40, left: 20 };
  await setProfile(page, profileOf(pose, { panelRegion: null, hinge: null, insets }));
  await page.evaluate((w) => window.splitManager.pip.setSlot(w[0].id, 'tr'), wins);
  await sleep(900);
  p = await panels(page);
  const vp = pose.vp;
  const inBox = { x: insets.left, y: insets.top, width: vp.width - insets.left - insets.right, height: vp.height - insets.top - insets.bottom };
  check(`${label}: corner boxes keep inside the host's insets`, p.corners.length === 2 && p.corners.every((c) => inside(c, inBox)),
    JSON.stringify(p.corners));
  // Tidy the shared preview for the next pose.
  await page.evaluate((w) => { for (const x of w) window.splitManager.pip.removeWindow(x.id); }, wins);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (!sb.collapsed) sb.toggleCollapsed(); });
  await sleep(500);
  await ctx.close();
}

// ---- part 3: blocked rectangles with a region ----------------------------------------

async function part3(browser, errors) {
  const label = 'book+blocked';
  const pose = POSES.book;
  const CAM = { x: 636, y: 0, width: 84, height: 82 };
  const IN_REGION = { x: 300, y: 900, width: 60, height: 60 };
  const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  const { ctx, page } = await newPage(browser, opts, profileOf(pose, { blocked: [CAM, IN_REGION] }), errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const look = () => page.evaluate((CAM) => {
    const R = (r) => ({ x: r.left, y: r.top, width: r.width, height: r.height });
    const t = window.splitManager.focusedUnit.terminal;
    const scr = t.element.querySelector('.xterm-screen').getBoundingClientRect();
    const cell = t._core?._renderService?.dimensions?.css?.cell || { width: scr.width / t.cols, height: scr.height / t.rows };
    const hits = [];
    // Whole CSS px strictly inside (hit-testing rounds to whole px).
    const ys = [], xs = [];
    for (let y = Math.ceil(CAM.y); y <= CAM.y + CAM.height - 1; y += 3) ys.push(y);
    for (let x = Math.ceil(CAM.x); x <= CAM.x + CAM.width - 1; x += 3) xs.push(x);
    ys.push(Math.floor(CAM.y + CAM.height - 1)); xs.push(Math.floor(CAM.x + CAM.width - 1));
    for (const y of ys) {
      for (const x of xs) {
        let el = document.elementFromPoint(x, y);
        while (el?.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
        if (el && el !== document.body && el !== document.documentElement && !hits.includes(el.tagName)) hits.push(el.tagName);
      }
    }
    return {
      tb: R(document.querySelector('tmuxtogo-toolbar').getBoundingClientRect()),
      cells: { x: scr.left, y: scr.top, width: t.cols * cell.width, height: t.rows * cell.height },
      hits,
      sidebar: R(window.splitManager.sidebar.getBoundingClientRect()),
    };
  }, CAM);
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello.layout — toolbar beside the camera, terminal under it and above the hinge, the region rectangle untouched`,
    JSON.stringify(hello?.layout?.toolbar) === JSON.stringify({ x: 0, y: 0, width: 636, height: 82 })
    && JSON.stringify(hello?.layout?.terminal) === JSON.stringify({ x: 0, y: 82, width: 720, height: 468 })
    && JSON.stringify(hello?.layout?.panel) === JSON.stringify(pose.panelRegion)
    && JSON.stringify(hello?.layout?.blocked?.map((b) => [b.toolbar, b.terminal])) === JSON.stringify([['beside', 'top'], [null, null]]),
    JSON.stringify(hello?.layout));
  let L = await look();
  check(`${label}: nothing drawn under the camera; the toolbar is beside it; cells from its bottom`,
    // (the cells sit 8 px inside the terminal area: the region's padding)
    L.hits.length === 0 && L.tb.y === 0 && Math.abs(L.tb.width - 636) <= 1 && L.cells.y >= 82 && L.cells.y <= 92 && !overlaps(L.cells, CAM),
    JSON.stringify(L));
  await terminalsOut(page, label, pose);
  check(`${label}: showPanel sidebar answers true and the sidebar fills the region, rectangle or not`,
    (await cmd(page, 'showPanel', 'sidebar')) === true && await (async () => {
      for (let i = 0; i < 25; i++) {
        const l = await look();
        if (Math.abs(l.sidebar.x - pose.panelRegion.x) <= 1 && Math.abs(l.sidebar.y - pose.panelRegion.y) <= 1
          && Math.abs(l.sidebar.width - pose.panelRegion.width) <= 1 && Math.abs(l.sidebar.height - pose.panelRegion.height) <= 1) return true;
        await sleep(120);
      }
      return false;
    })(), JSON.stringify((await look()).sidebar));
  await page.screenshot({ path: '/src/screenshots/verify/panel-book-blocked.png' });
  // The camera going: the toolbar takes the full width again, the region stays.
  await setProfile(page, profileOf(pose));
  await sleep(700);
  L = await look();
  check(`${label}: setProfile without blocked puts the toolbar back across the top; the region stays`,
    Math.abs(L.tb.width - 720) <= 1 && L.cells.y <= 54 && (await terms(page)).host?.y === pose.panelRegion.y, JSON.stringify(L.tb));
  await ctx.close();
}


// ---- part 4: the toolbar row in the region -------------------------------------------

async function part4(browser, label, pose, errors) {
  const T = 44;
  const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  const hosted = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'] };
  const { ctx, page } = await newPage(browser, opts, profileOf(pose, { ...hosted, toolbarPlace: 'panel' }), errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.evaluate(() => { window.__marker = 'no-reload'; });
  const R0 = pose.panelRegion;
  const bar = { x: R0.x, y: R0.y, width: R0.width, height: T };
  const rest = { x: R0.x, y: R0.y + T, width: R0.width, height: R0.height - T };
  const look = () => page.evaluate(() => {
    const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
    const tbEl = document.querySelector('tmuxtogo-toolbar');
    const tb = R(tbEl.getBoundingClientRect());
    const cx = tb.x + tb.width / 2, cy = tb.y + tb.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    const tray = tbEl.shadowRoot.querySelector('.tools');
    // The status menu in the toolbar, or shown alone (a host's status button; tool-form.js).
    const menu0 = tbEl._q ? tbEl._q('.link-menu') : tbEl.shadowRoot.querySelector('.link-menu');
    const menu = menu0?.closest?.('.panel') || menu0;
    const vis = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? R(r) : null; };
    const sb = window.splitManager.sidebar;
    return { tb, hitToolbar: hit === tbEl || tbEl.contains(hit), tray: vis(tray), menu: vis(menu), sidebar: sb.collapsed ? null : R(sb.getBoundingClientRect()), marker: window.__marker };
  });
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}+bar: hello lists toolbarPlace and echoes it applied`, hello?.features?.includes('toolbarPlace') && hello?.profile?.toolbarPlace === 'panel',
    JSON.stringify({ f: hello?.features, p: hello?.profile?.toolbarPlace }));
  check(`${label}+bar: hello.layout — the toolbar is the region's top row, the panel the rest`,
    JSON.stringify(hello?.layout?.toolbar) === JSON.stringify(bar) && JSON.stringify(hello?.layout?.panel) === JSON.stringify(rest),
    JSON.stringify(hello?.layout));
  let L = await look();
  let t = await terms(page);
  check(`${label}+bar: the toolbar is drawn there, on top`, same(L.tb, bar) && L.hitToolbar, JSON.stringify(L.tb));
  check(`${label}+bar: the panel host fills the region under the row`, JSON.stringify(t.host) === JSON.stringify(rest), JSON.stringify(t.host));
  const keepOut = [pose.panelRegion, pose.hinge];
  const bad = t.boxes.filter((b) => keepOut.some((k) => overlaps(b, k)));
  check(`${label}+bar: no terminal surface in the region or the hinge`, t.boxes.length >= 3 && bad.length === 0, JSON.stringify(bad.slice(0, 2)));
  const top = Math.min(...t.boxes.map((b) => b.y));
  check(`${label}+bar: the terminals start at the top of their side (no toolbar row there)`, top <= 1, `top ${top}`);
  check(`${label}+bar: showPanel sidebar fills the panel under the row; the row stays on top`,
    (await cmd(page, 'showPanel', 'sidebar')) === true && await (async () => {
      for (let i = 0; i < 25; i++) { const l = await look(); if (l.sidebar && same(l.sidebar, rest) && l.hitToolbar) return true; await sleep(120); }
      return false;
    })(),
    JSON.stringify((await look()).sidebar));
  await page.screenshot({ path: `/src/screenshots/verify/panel-${label}-toolbar-in-region.png` });
  await cmd(page, 'toggleTools');
  await sleep(500);
  L = await look();
  check(`${label}+bar: the tools tray hangs under the row, inside the region`,
    !!L.tray && Math.abs(L.tray.y - (bar.y + T)) <= 1 && L.tray.x >= R0.x - 1 && L.tray.x + L.tray.width <= R0.x + R0.width + 1, JSON.stringify(L.tray));
  await cmd(page, 'toggleTools');
  await cmd(page, 'openStatus');
  await sleep(500);
  L = await look();
  check(`${label}+bar: the status menu opens under the row, inside the region`,
    !!L.menu && L.menu.y >= bar.y + T && L.menu.y <= bar.y + T + 12 && L.menu.x >= R0.x - 1 && L.menu.x + L.menu.width <= R0.x + R0.width + 1
    && L.menu.y + L.menu.height <= R0.y + R0.height + 1, JSON.stringify(L.menu));
  await cmd(page, 'openStatus');
  // The field going: the toolbar back above the terminals, the panel the whole region.
  await setProfile(page, profileOf(pose, hosted));
  await sleep(900);
  L = await look();
  t = await terms(page);
  const tSide = label === 'book' ? { x: 0, y: 0, width: pose.vp.width } : { x: 0, y: 0, width: pose.hinge.x };
  check(`${label}+bar: without the field the toolbar is back on top of the terminals, the panel the whole region, no reload`,
    L.tb.y === 0 && L.tb.x === 0 && Math.abs(L.tb.width - tSide.width) <= 1 && JSON.stringify(t.host) === JSON.stringify(R0) && L.marker === 'no-reload'
    && Math.min(...t.boxes.map((b) => b.y)) >= T - 1, JSON.stringify({ tb: L.tb, host: t.host }));
  await ctx.close();
}

// ---- part 5: the window list in two columns in a wide region -------------------------

const listLook = () => {
  const sb = window.splitManager.sidebar;
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const box = sb.getBoundingClientRect();
  const lists = [...sb.renderRoot.querySelectorAll('.window-tabs')].map((l) => {
    const rows = [...l.querySelectorAll('.window-tab[data-widx]')].map((b) => ({
      ...R(b.parentElement.getBoundingClientRect()), text: b.textContent.trim().split(/\s+/)[0], active: b.classList.contains('active'),
    }));
    return { sess: l.dataset.sess, rows, rect: R(l.getBoundingClientRect()), sw: l.scrollWidth, cw: l.clientWidth };
  });
  let scroller = null;
  for (let el = sb.renderRoot.querySelector('.window-tabs'); el && el !== sb.renderRoot; el = el.parentElement || el.parentNode?.host) {
    const cs = getComputedStyle(el);
    if (/(auto|scroll)/.test(cs.overflowY) || /(auto|scroll)/.test(cs.overflowX)) { scroller = el; break; }
  }
  const sc = scroller || sb;
  const active = sb.renderRoot.querySelector('.window-tab.active');
  return {
    box: R(box), lists, hScroll: sc.scrollWidth - sc.clientWidth,
    view: R(sc.getBoundingClientRect()),
    active: active ? R(active.getBoundingClientRect()) : null,
  };
};

async function part5(browser, errors) {
  // dev gets up to 8 windows and a new session "qa" 5 (beside the harness's ops and scratch).
  const have = tmux('list-windows', '-t', 'dev', '-F', '#{window_index}').trim().split('\n').length;
  const added = [];
  for (let i = have; i < 8; i++) { tmux('new-window', '-d', '-t', 'dev', '-n', `job${i}`); added.push(i); }
  tmux('new-session', '-d', '-s', 'qa', '-n', 'deploy');
  for (const n of ['logs', 'db', 'cache', 'queue']) tmux('new-window', '-d', '-t', 'qa', '-n', n);
  try {
    const cases = [
      { label: 'propped', vp: { width: 669, height: 951 }, panelRegion: { x: 0, y: 496, width: 585, height: 421 },
        hinge: { x: 0, y: 455, width: 669, height: 40 }, insets: { top: 82, right: 0, bottom: 34, left: 0 }, cols: 2 },
      { label: 'laptop', vp: POSES.laptop.vp, panelRegion: POSES.laptop.panelRegion, hinge: POSES.laptop.hinge, insets: Z, cols: 1 },
    ];
    for (const c of cases) {
      const opts = { viewport: c.vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
      const prof = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: c.insets,
        panelRegion: c.panelRegion, hinge: c.hinge, toolbarPlace: 'panel' };
      const { ctx, page } = await newPage(browser, opts, prof, errors);
      await page.goto(URL, { waitUntil: 'domcontentloaded' });
      await sleep(3500);
      await cmd(page, 'showPanel', 'sidebar');
      await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.treeView = true; });
      await sleep(1500);
      const L = await page.evaluate(listLook);
      const big = L.lists.reduce((a, l) => (l.rows.length > (a?.rows.length || 0) ? l : a), null);
      const lefts = (l) => [...new Set(l.rows.map((r) => r.x))].sort((a, b) => a - b);
      const all = L.lists.flatMap((l) => l.rows);
      check(`${c.label}: the sidebar lists 13 windows in ${L.lists.length} session lists`, all.length >= 13 && L.lists.length >= 2,
        JSON.stringify(L.lists.map((l) => [l.sess, l.rows.length])));
      const colsOk = L.lists.filter((l) => l.rows.length >= 2).every((l) => lefts(l).length === c.cols);
      check(`${c.label}: each session's list has ${c.cols} column(s) at a ${Math.round(L.box.width)} px wide sidebar`, colsOk,
        JSON.stringify(L.lists.map((l) => [l.sess, lefts(l)])));
      // Across then down: in DOM order a row never moves up, and within one row it moves right;
      // with two columns the even windows are on the left and the odd ones on the right.
      const order = L.lists.every((l) => l.rows.every((r, i) => i === 0 || r.y > l.rows[i - 1].y + 1 || (Math.abs(r.y - l.rows[i - 1].y) <= 1 && r.x > l.rows[i - 1].x)));
      const leftFirst = c.cols === 1 || L.lists.filter((l) => l.rows.length >= 2).every((l) =>
        l.rows.every((r, i) => r.x === lefts(l)[i % 2]));
      check(`${c.label}: windows read across then down (0 left, 1 right, 2 under 0)`, order && leftFirst,
        JSON.stringify(big?.rows.map((r) => [r.text, r.x, r.y])));
      const inside = all.every((r) => r.x >= L.box.x - 1 && r.x + r.width <= L.box.x + L.box.width + 1);
      check(`${c.label}: no row wider than the list, no sideways scroll`, inside && L.hScroll <= 1 && L.lists.every((l) => l.sw <= l.cw + 1),
        JSON.stringify({ h: L.hScroll, box: L.box }));
      check(`${c.label}: the active row is on screen`, !!L.active && L.active.y >= L.view.y - 1 && L.active.y + L.active.height <= L.view.y + L.view.height + 1
        && L.active.y >= c.panelRegion.y, JSON.stringify({ a: L.active, view: L.view }));
      if (c.cols === 2) {
        // The drop gap: a pointer over the right column's first row is the gap above it.
        const gap = await page.evaluate(() => {
          const sb = window.splitManager.sidebar;
          const lists = [...sb.renderRoot.querySelectorAll('.window-tabs')];
          const l = lists.reduce((a, x) => (x.querySelectorAll('[data-widx]').length > a.querySelectorAll('[data-widx]').length ? x : a));
          const rows = [...l.querySelectorAll('.window-tab[data-widx]')];
          const lx = (b) => Math.round(b.parentElement.getBoundingClientRect().left);
          const first = rows.findIndex((b) => lx(b) > lx(rows[0]));
          if (first <= 0) return { first, n: rows.length };
          const r = rows[first].getBoundingClientRect();
          return { first, at: sb._dropIndexAt(r.top + 2, l, r.left + 20), end: sb._dropIndexAt(r.bottom + 400, l, r.left + 20), n: rows.length,
            leftEnd: sb._dropIndexAt(rows[first - 1].getBoundingClientRect().bottom + 2, l, rows[0].getBoundingClientRect().left + 20) };
        });
        check(`${c.label}: the drop gap is read in the column under the pointer`, gap.first === 1 && gap.at === 1 && gap.end === gap.n && gap.leftEnd === Math.min(2, gap.n),
          JSON.stringify(gap));
        await page.screenshot({ path: '/src/screenshots/verify/panel-propped-two-columns.png' });
        // A filter that leaves one row: it shows at the top left of its list.
        await page.evaluate(() => { const sb = window.splitManager.sidebar; sb._searchWords = ['cache']; sb.requestUpdate(); });
        await sleep(600);
        const F = await page.evaluate(listLook);
        const shown = F.lists.flatMap((l) => l.rows);
        const host = F.lists.find((l) => l.rows.length)?.rect;
        check(`${c.label}: a filter leaving one row shows it at the list's top left (inside its spine)`, shown.length === 1 && !!host && shown[0].x >= host.x && shown[0].x - host.x <= 12 && Math.abs(shown[0].y - host.y) <= 2,
          JSON.stringify({ shown, host }));
        await page.screenshot({ path: '/src/screenshots/verify/panel-propped-two-columns-filtered.png' });
      }
      await ctx.close();
    }
  } finally {
    try { tmux('kill-session', '-t', 'qa'); } catch {}
    for (const i of added) { try { tmux('kill-window', '-t', `dev:${i}`); } catch {} }
  }
}

// ---- part 6: the region leaves no trace -----------------------------------------------

async function part6(browser, errors) {
  const label = 'no-trace';
  const pose = POSES.book;
  const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  const { ctx, page } = await newPage(browser, opts, profileOf(pose, { panelRegion: null, hinge: null }), errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const ttgState = () => {
    try { return JSON.parse(tmux('show-options', '-gqv', stateOption({ hosted: true })).trim() || '{}'); } catch { return {}; }
  };
  const pick = (o) => JSON.stringify({ pip: o?.pip ?? null, sidebar: o?.sidebar ?? null, expose: o?.expose ?? null });
  const pageState = () => page.evaluate(async () => {
    const { stateStore } = await import('/js/state-store.js');
    const pickS = (n) => stateStore.section(n);
    const session = {};
    for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); session[k] = sessionStorage.getItem(k); }
    const m = window.splitManager;
    return {
      store: JSON.stringify({ pip: pickS('pip'), sidebar: pickS('sidebar'), expose: pickS('expose') }),
      session: JSON.stringify(session),
      hidden: m.pip.hidden, mode: m.pip.mode, placement: m.pip.placement,
      sidebarOpen: !m.sidebar.collapsed, exposeOpen: !!m.expose?.open,
    };
  });
  // Ordinary state: a window in the preview, the preview hidden, the sidebar and Exposé closed.
  const wins = await twoWindows(page);
  await page.evaluate((w) => {
    const m = window.splitManager;
    if (!m.sidebar.collapsed) m.sidebar.toggleCollapsed();
    if (m.expose?.open) m.expose.closeOverlay();
    if (w[0]) m.pip.addWindow(w[0].id, w[0].meta);
  }, wins);
  await sleep(800);
  await page.evaluate(() => window.splitManager.pip.setHidden(true));
  await sleep(1500);   // the store's debounced write reaches tmux
  const before = await pageState();
  const tmuxBefore = pick(ttgState());
  check(`${label}: before: the preview holds a window and is hidden, sidebar and Exposé closed`,
    before.hidden === true && before.mode === 'off' && !before.sidebarOpen && !before.exposeOpen
    && (await page.evaluate(() => window.splitManager.pip._wins.length)) >= 1, JSON.stringify(before));
  await setProfile(page, profileOf(pose));
  await sleep(700);
  check(`${label}: showPanel preview draws the hidden preview in the region`,
    (await cmd(page, 'showPanel', 'preview')) === true && await (async () => {
      for (let i = 0; i < 20; i++) { const s = await pageState(); if (s.mode === 'on' && s.placement === 'region') return true; await sleep(150); }
      return false;
    })(), JSON.stringify(await pageState()));
  for (const p of ['sidebar', 'expose', 'preview']) { await cmd(page, 'showPanel', p); await sleep(500); }
  await sleep(1200);
  const during = pick(ttgState());
  check(`${label}: while the region shows panels the shared store in tmux is untouched`, during === tmuxBefore, `${during} vs ${tmuxBefore}`);
  await setProfile(page, profileOf(pose, { panelRegion: null, hinge: null }));
  await sleep(1500);
  const after = await pageState();
  const tmuxAfter = pick(ttgState());
  check(`${label}: the region gone: the preview hidden and not drawn, sidebar and Exposé closed`,
    after.hidden === true && after.mode === 'off' && after.placement === 'normal' && !after.sidebarOpen && !after.exposeOpen, JSON.stringify(after));
  check(`${label}: …the page's store sections and this tab's sessionStorage unchanged`, after.store === before.store && after.session === before.session,
    JSON.stringify({ before: before.store, after: after.store }));
  check(`${label}: …the shared store in tmux unchanged (other browsers see nothing)`, tmuxAfter === tmuxBefore, `${tmuxAfter} vs ${tmuxBefore}`);
  await page.evaluate(() => { const m = window.splitManager; m.pip.setHidden(false); for (const w of [...m.pip._wins]) m.pip.removeWindow(w.windowId); });
  await sleep(800);
  await ctx.close();
}

// ---- part 7: the region to the screen's edge; the switches; the page's edges --------------

async function part7(browser, errors) {
  const label = 'edge';
  const vp = { width: 669, height: 951 };
  const region = { x: 0, y: 496, width: 585, height: 455 };
  const prof = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: { top: 82, right: 0, bottom: 34, left: 0 },
    panelRegion: region, hinge: { x: 0, y: 455, width: 669, height: 40 }, toolbarPlace: 'panel' };
  const { ctx, page } = await newPage(browser, { viewport: vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, prof, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await cmd(page, 'showPanel', 'sidebar');
  await sleep(1000);
  const look = () => page.evaluate(() => {
    const sb = window.splitManager.sidebar;
    const r = sb.getBoundingClientRect();
    let hit = document.elementFromPoint(300, 945);
    const cs = getComputedStyle(sb);
    const rs = getComputedStyle(document.documentElement);
    return {
      sb: { y: Math.round(r.top), bottom: Math.round(r.bottom), collapsed: sb.collapsed },
      hitSidebar: hit === sb,
      pad: rs.getPropertyValue('--ttg-panel-pad-bottom').trim(),
      shadow: cs.boxShadow,
      switches: [...sb.renderRoot.querySelectorAll('.mode-toggles .mode-btn')].filter((b) => /float/.test(b.textContent)).length,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      termBg: (() => { const d = document.createElement('div'); d.style.background = 'var(--term-bg)'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; })(),
    };
  });
  let L = await look();
  check(`${label}: the sidebar's scrolling box ends 34 px above the screen's bottom edge, the bottom inset's strip painted by its shadow`, L.sb.bottom === 917 && L.shadow.includes('0px 34px 0px 0px'), JSON.stringify(L));
  check(`${label}: …the reserve is the shared --ttg-panel-pad-bottom, the bottom inset`, L.pad === '34px', L.pad);
  check(`${label}: the page's edges show the terminal's colour`, L.bodyBg === L.termBg, `${L.bodyBg} vs ${L.termBg}`);
  check(`${label}: in the region no float|mount, pin|auto (session|all stays)`, L.switches === 0, String(L.switches));
  await page.screenshot({ path: '/src/screenshots/verify/panel-propped-edge.png' });
  await setProfile(page, { ...prof, panelRegion: null, hinge: null, toolbarPlace: 'terminals' });
  await sleep(800);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (sb.collapsed) sb.toggleCollapsed(); });
  await sleep(800);
  L = await look();
  check(`${label}: out of the region float|mount is back (pin|auto is folded into it)`, L.switches === 1, String(L.switches));
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (!sb.collapsed) sb.toggleCollapsed(); });
  await ctx.close();
}


// ---- part 8: the session|all switch on the first heading's line ------------------------------

async function part8(browser, errors) {
  const look = () => {
    const sb = window.splitManager.sidebar;
    const root = sb.renderRoot;
    const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cy: r.top + r.height / 2, r: r.right }; };
    const btn = [...root.querySelectorAll('.mode-toggles .mode-btn.seg')][0];
    const h3 = root.querySelector('.sidebar-content h3');
    const row = root.querySelector('.window-tab[data-widx]');
    const spans = btn ? [...btn.children] : [];
    // natural width: each label's max-content, plus the divider and borders
    const textR = (() => { if (!h3) return null; const rg = document.createRange(); rg.selectNodeContents(h3); return rg.getBoundingClientRect().right; })();
    const natural = spans.reduce((a, sp) => { const o = sp.style.cssText; sp.style.flex = '0 0 auto'; const w = sp.getBoundingClientRect().width; sp.style.cssText = o; return a + w; }, 0) + 2 + 1;
    return {
      sw: box(btn), h3: box(h3), heading: h3 && h3.textContent.trim(), textR, clipped: h3 ? h3.scrollWidth > h3.clientWidth + 1 : null,
      row: box(row), content: box(root.querySelector('.sidebar-content')), host: box(sb), natural,
      text: spans.map((x) => x.textContent), on: spans.map((x) => x.classList.contains('on')), label: btn && btn.getAttribute('aria-pressed'),
    };
  };
  let desktopW = null;
  {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1100, height: 720 } }, null, errors);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3000);
    await page.evaluate(() => { const sb = window.splitManager.sidebar; if (sb.collapsed) sb.toggleCollapsed(); });
    await sleep(800);
    const D = await page.evaluate(look);
    desktopW = D;
    check('desktop (no region): the switch is drawn in the mode row, not beside a heading', !!D.sw && D.sw.h >= 28 && !!D.h3 && D.sw.y < D.h3.y,
      `switch ${D.sw && Math.round(D.sw.w)}x${D.sw && Math.round(D.sw.h)} stretched in a row of three; natural ${Math.round(D.natural)}`);
    await ctx.close();
  }
  const cases = [
    { label: 'wide 585', width: 585 },
    { label: 'narrow 371', width: 371 },
  ];
  for (const c of cases) {
    const vp = { width: 669, height: 951 };
    const prof = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode'], insets: { top: 82, right: 0, bottom: 34, left: 0 },
      panelRegion: { x: 0, y: 496, width: c.width, height: 421 }, hinge: { x: 0, y: 455, width: 669, height: 40 }, toolbarPlace: 'panel' };
    const { ctx, page } = await newPage(browser, { viewport: vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, prof, errors);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    await cmd(page, 'showPanel', 'sidebar');
    await sleep(1200);
    for (const mode of ['session', 'all']) {
      await page.evaluate((m) => { const sb = window.splitManager.sidebar; sb.treeView = m === 'all'; }, mode);
      await sleep(900);
      const A = await page.evaluate(look);
      // The same list with the switch on a row of its own (the old layout), for the before figure.
      await page.evaluate(() => {
        const st = document.createElement('style'); st.id = 'ttg-old';
        st.textContent = '.mode-row{position:static!important;margin:0 0 12px!important}.mode-row .mode-btn.seg{width:100%!important;flex:1 1 auto!important}.mode-row+h3{display:block!important;min-height:0!important;padding-right:0!important}';
        window.splitManager.sidebar.renderRoot.appendChild(st);
      });
      await sleep(300);
      const B = await page.evaluate(look);
      await page.evaluate(() => window.splitManager.sidebar.renderRoot.getElementById?.('ttg-old')?.remove() || window.splitManager.sidebar.renderRoot.querySelector('#ttg-old')?.remove());
      const tag = `${c.label}/${mode}`;
      const dy = Math.abs(A.sw.cy - A.h3.cy);
      check(`${tag}: the switch is on the first heading's row ("${A.heading}"), centres ${dy.toFixed(1)} px apart`, dy <= 4 && A.sw.x > A.h3.x, JSON.stringify({ sw: A.sw, h3: A.h3 }));
      check(`${tag}: right-aligned inside the sidebar`, Math.abs(A.content.r - A.sw.r) <= 2 && A.sw.r <= A.host.r, `switch right ${Math.round(A.sw.r)}, content right ${Math.round(A.content.r)}`);
      check(`${tag}: its natural size ${Math.round(A.sw.w)} px (desktop sidebar, now two switches wide: ${Math.round(desktopW.sw.w)}; its labels ${Math.round(A.natural)}), under half the row, ≥ 28 px tall`,
        A.sw.w <= desktopW.sw.w + 4 && A.sw.w >= A.natural - 1 && A.sw.w < A.content.w / 2 && A.sw.h >= 28, `${Math.round(A.sw.w)}x${Math.round(A.sw.h)} in ${Math.round(A.content.w)}`);
      check(`${tag}: the heading is not clipped and clears the switch`, A.clipped === false && A.textR <= A.sw.x - 4 && A.h3.h >= 28, `heading text ends at x ${Math.round(A.textR)}, switch starts at x ${Math.round(A.sw.x)}`);
      const gain = B.row.y - A.row.y;
      check(`${tag}: the first window row is higher by about the removed row (before ${Math.round(B.row.y)} → after ${Math.round(A.row.y)}, ${Math.round(gain)} px)`,
        gain >= 20 && gain <= 60, String(gain));
      if (mode === 'session' && c.label.startsWith('wide')) {
        await page.screenshot({ path: '/src/screenshots/verify/sidebar-inline-switch.png' });
        // A tap on "all" still switches the list (session → all view).
        const before = await page.evaluate(() => window.splitManager.sidebar.treeView);
        const pt = await page.evaluate(() => {
          const sp = [...window.splitManager.sidebar.renderRoot.querySelectorAll('.mode-toggles .seg > span')][1].getBoundingClientRect();
          return { x: sp.left + sp.width / 2, y: sp.top + sp.height / 2 };
        });
        await page.touchscreen.tap(pt.x, pt.y);
        await sleep(700);
        const after = await page.evaluate(() => window.splitManager.sidebar.treeView);
        check(`${tag}: a tap on "all" switches the list`, before === false && after === true, `${before} → ${after}`);
        await page.evaluate(() => { window.splitManager.sidebar.treeView = false; });
        await sleep(600);
      }
    }
    await ctx.close();
  }
}

// ---- part 9: the toolbar row across a side-by-side split ---------------------------

async function part9(browser, errors) {
  const T = 44;
  const hosted = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'] };
  const look = (page) => page.evaluate(() => {
    const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
    const tbEl = document.querySelector('tmuxtogo-toolbar');
    const vis = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? R(r) : null; };
    const tabs = tbEl.shadowRoot.querySelector('.tabs');
    return {
      tb: vis(tbEl), tabs: vis(tabs),
      tray: vis(tbEl.shadowRoot.querySelector('.tools')),
      // The status menu in the toolbar, or shown alone (a host's status button; tool-form.js).
      menu: vis(((m) => m?.closest?.('.panel') || m)(tbEl._q ? tbEl._q('.link-menu') : tbEl.shadowRoot.querySelector('.link-menu'))),
      marker: window.__marker,
      // What is drawn at a point: 'toolbar', 'host' (the panel host), 'term', or the tag.
      at: (window.__at = (x, y) => {
        const el = document.elementFromPoint(x, y);
        if (!el) return null;
        if (el === tbEl || tbEl.contains(el)) return 'toolbar';
        if (el.id === 'ttg-panel-host') return 'host';
        if (el.closest?.('#app')) return 'term';
        return el.tagName.toLowerCase();
      }, null),
    };
  });
  const at = (page, x, y) => page.evaluate(([x, y]) => window.__at(x, y), [x, y]);
  // Laptop: the region on the right.
  {
    const pose = POSES.laptop;
    const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
    const { ctx, page } = await newPage(browser, opts, profileOf(pose, { ...hosted, toolbarPlace: 'span' }), errors);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    await page.evaluate(() => { window.__marker = 'no-reload'; });
    const R0 = pose.panelRegion, H0 = pose.hinge;
    const row = { x: 0, y: 0, width: pose.vp.width, height: T };
    const rest = { x: R0.x, y: T, width: R0.width, height: R0.height - T };
    const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
    check('laptop+span: hello lists toolbarSpan and echoes span applied', hello?.features?.includes('toolbarSpan') && hello?.profile?.toolbarPlace === 'span',
      JSON.stringify({ f: hello?.features, p: hello?.profile?.toolbarPlace }));
    check('laptop+span: hello.layout — the row spans both halves; panel and hinge under it',
      JSON.stringify(hello?.layout?.toolbar) === JSON.stringify(row) && JSON.stringify(hello?.layout?.panel) === JSON.stringify(rest)
      && hello?.layout?.hinge?.y === T && hello?.layout?.terminal?.y === T && hello.layout.terminal.x + hello.layout.terminal.width <= H0.x,
      JSON.stringify(hello?.layout));
    let L = await look(page);
    let t = await terms(page);
    check('laptop+span: the toolbar row is drawn across the full width, over both halves and the hinge',
      same(L.tb, row) && await at(page, 100, 20) === 'toolbar' && await at(page, H0.x + 5, 20) === 'toolbar' && await at(page, R0.x + 300, 20) === 'toolbar',
      JSON.stringify(L.tb));
    check('laptop+span: the recents strip is wider than the terminal half', !!L.tabs && L.tabs.x + L.tabs.width > H0.x + 10, JSON.stringify(L.tabs));
    check('laptop+span: the panel host is the region under the row', JSON.stringify(t.host) === JSON.stringify(rest), JSON.stringify(t.host));
    const top = Math.min(...t.boxes.map((b) => b.y));
    const bad = t.boxes.filter((b) => overlaps(b, R0) || overlaps(b, H0) || overlaps(b, row));
    check('laptop+span: the terminals start under the row and keep left of the hinge', t.boxes.length >= 3 && bad.length === 0 && top >= T - 1 && top <= T + 1,
      `top ${top}; bad ${JSON.stringify(bad.slice(0, 2))}`);
    const hingeAt = await at(page, H0.x + 5, 400);
    check('laptop+span: the hinge under the row is empty', hingeAt === 'body' || hingeAt === 'html', String(hingeAt));
    await cmd(page, 'showPanel', 'sidebar');
    await sleep(700);
    check('laptop+span: the sidebar shown fills the region under the row; the row stays on top',
      await page.evaluate(() => { const r = window.splitManager.sidebar.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(','); })
        === [rest.x, rest.y, rest.width, rest.height].join(',') && await at(page, R0.x + 300, 20) === 'toolbar');
    await page.screenshot({ path: '/src/screenshots/verify/panel-laptop-toolbar-span.png' });
    await cmd(page, 'toggleTools');
    await sleep(500);
    L = await look(page);
    check('laptop+span: the tools tray hangs under the row\'s right end',
      !!L.tray && Math.abs(L.tray.y - T) <= 1 && Math.abs(L.tray.x + L.tray.width - pose.vp.width) <= 1, JSON.stringify(L.tray));
    await cmd(page, 'toggleTools');
    await cmd(page, 'openStatus');
    await sleep(500);
    L = await look(page);
    check('laptop+span: the status menu opens under the row\'s right end',
      !!L.menu && L.menu.y >= T && L.menu.y <= T + 12 && L.menu.x + L.menu.width <= pose.vp.width + 1 && L.menu.x + L.menu.width >= pose.vp.width - 20
      && L.menu.y + L.menu.height <= pose.vp.height + 1, JSON.stringify(L.menu));
    await cmd(page, 'openStatus');
    await setProfile(page, profileOf(pose, { ...hosted, toolbarPlace: 'terminals' }));
    await sleep(900);
    L = await look(page);
    t = await terms(page);
    check('laptop+span: back to terminals — the row over the terminal half, the panel the whole region, no reload',
      L.tb && L.tb.y === 0 && Math.abs(L.tb.width - H0.x) <= 1 && JSON.stringify(t.host) === JSON.stringify(R0) && L.marker === 'no-reload',
      JSON.stringify({ tb: L.tb, host: t.host }));
    await ctx.close();
  }
  // Book: the region below — 'span' is 'terminals'.
  {
    const pose = POSES.book;
    const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
    const { ctx, page } = await newPage(browser, opts, profileOf(pose, { ...hosted, toolbarPlace: 'span' }), errors);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
    const L = await look(page);
    const t = await terms(page);
    check('book+span: with the region below, span is terminals — the row on top of the terminals, the panel the whole region',
      hello?.profile?.toolbarPlace === 'span' && JSON.stringify(hello?.layout?.toolbar) === JSON.stringify({ x: 0, y: 0, width: pose.vp.width, height: T })
      && JSON.stringify(hello?.layout?.panel) === JSON.stringify(pose.panelRegion)
      && L.tb && L.tb.y === 0 && JSON.stringify(t.host) === JSON.stringify(pose.panelRegion)
      && Math.min(...t.boxes.map((b) => b.y)) >= T - 1,
      JSON.stringify({ layout: hello?.layout, tb: L.tb, host: t.host }));
    await ctx.close();
  }
}

// ---- part 10: the toolbar hidden -------------------------------------------------------

async function part10(browser, errors) {
  const T = 44;
  const hosted = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'] };
  const look = (page) => page.evaluate(() => {
    const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
    const tbEl = document.querySelector('tmuxtogo-toolbar');
    const r = tbEl.getBoundingClientRect();
    const hit = document.elementFromPoint(150, 20);
    return {
      tb: r.width > 0 && r.height > 0 ? R(r) : null,
      hitToolbar: !!hit && (hit === tbEl || tbEl.contains(hit)),
      toolsOpen: tbEl.toolsOpen, marker: window.__marker, sameTerm: window.__term === window.splitManager.focusedUnit.terminal,
    };
  });
  const termTop = async (page) => Math.min(...(await terms(page)).boxes.map((b) => b.y));
  // The closed phone: no region.
  {
    const vp = { width: 382, height: 678 };
    const opts = { viewport: vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
    const base = { ...hosted, insets: Z, panelRegion: null, hinge: null };
    const { ctx, page } = await newPage(browser, opts, base, errors);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    await page.evaluate(() => { window.__marker = 'no-reload'; window.__term = window.splitManager.focusedUnit.terminal; });
    const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
    check('phone+hidden: hello lists toolbarHidden; the profile echoes false', hello?.features?.includes('toolbarHidden') && hello?.profile?.toolbarHidden === false,
      JSON.stringify({ f: hello?.features, p: hello?.profile?.toolbarHidden }));
    const t0 = await terms(page);
    const top0 = await termTop(page);
    await cmd(page, 'toggleTools');
    await stateUntil(page, (s) => s.toolsOpen === true);
    await setProfile(page, { ...base, toolbarHidden: true });
    await sleep(900);
    let L = await look(page);
    let t = await terms(page);
    const echo = await page.evaluate(() => window.tmuxToGoHost.getLayout());
    const st = await stateUntil(page, (s) => s.toolsOpen === false);
    check('phone+hidden: the row is not drawn, nothing of the toolbar is hit at its place', !L.tb && !L.hitToolbar, JSON.stringify(L));
    check('phone+hidden: the terminals start at the top and got the row\'s height (more rows)',
      top0 >= T - 1 && await termTop(page) <= 1 && t.rows > t0.rows, `top ${top0} -> ${await termTop(page)}, rows ${t0.rows} -> ${t.rows}`);
    check('phone+hidden: tmux was told the new size', !!(await tmuxClientUntil(t.cols, t.rows)), `${t.cols}x${t.rows}`);
    check('phone+hidden: the layout has no toolbar, the terminal from y 0', echo?.toolbar === null && echo?.terminal?.y === 0, JSON.stringify(echo));
    check('phone+hidden: the tools put out before are closed; toggleTools and openStatus answer false',
      st?.toolsOpen === false && (await cmd(page, 'toggleTools')) === false && (await cmd(page, 'openStatus')) === false && (await look(page)).toolsOpen === false,
      JSON.stringify(st));
    await page.screenshot({ path: '/src/screenshots/verify/panel-phone-toolbar-hidden.png' });
    await setProfile(page, base);
    await sleep(900);
    L = await look(page);
    t = await terms(page);
    check('phone+hidden: shown again — the row, the terminals under it, the same terminal, no reload',
      !!L.tb && L.tb.y === 0 && L.tb.height === T && L.hitToolbar && await termTop(page) >= T - 1 && t.rows === t0.rows && L.sameTerm && L.marker === 'no-reload',
      JSON.stringify({ tb: L.tb, rows: t.rows, same: L.sameTerm, marker: L.marker }));
    await ctx.close();
  }
  // The row in the region (book) and across the split (laptop).
  for (const [label, place] of [['book', 'panel'], ['laptop', 'span']]) {
    const pose = POSES[label];
    const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
    const base = profileOf(pose, { ...hosted, toolbarPlace: place });
    const { ctx, page } = await newPage(browser, opts, { ...base, toolbarHidden: true }, errors);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    await page.evaluate(() => { window.__marker = 'no-reload'; });
    let L = await look(page);
    let t = await terms(page);
    const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
    check(`${label}+${place}+hidden: no row drawn; the panel host is the whole region; the terminals from the top of their side`,
      !L.tb && JSON.stringify(t.host) === JSON.stringify(pose.panelRegion) && await termTop(page) <= 1 && hello?.layout?.toolbar === null
      && JSON.stringify(hello?.layout?.panel) === JSON.stringify(pose.panelRegion),
      JSON.stringify({ tb: L.tb, host: t.host, top: await termTop(page), layout: hello?.layout }));
    await setProfile(page, base);
    await sleep(900);
    L = await look(page);
    t = await terms(page);
    const row = place === 'panel' ? { x: pose.panelRegion.x, y: pose.panelRegion.y, width: pose.panelRegion.width, height: T } : { x: 0, y: 0, width: pose.vp.width, height: T };
    check(`${label}+${place}+hidden: the field going brings the row back where ${place} puts it, no reload`,
      same(L.tb, row) && L.tb.height === T && t.host?.y === pose.panelRegion.y + T && L.marker === 'no-reload',
      JSON.stringify({ tb: L.tb, host: t.host }));
    await ctx.close();
  }
}

// ---- part 11: the floating sidebar after the region (user, 2026-12-18) --------------------
// Flat with the windows sidebar open, into the book split (the sidebar shown in the region) and
// flat again: the open floating sidebar's rows came back spread apart (each row's track a line
// taller than the row: the phone's WebKit kept the region's sizes; Chromium and desktop WebKit
// relay them, so the spacing check alone cannot fail here). The list is built afresh for each
// layout (sidebar.js renderWindowList: a template per layout), so nothing of the region's
// layout is left: the list element after is a new one, and the rows are packed as before the
// region came (same pitch, same top). BREAK=rowgap serves sidebar.js with one template for
// all layouts: part 11 must then fail.

async function part11(browser, errors, engine = 'chromium') {
  const label = `after-region (${engine})`;
  const pose = { vp: { width: 951, height: 669 }, panelRegion: { x: 496, y: 0, width: 455, height: 669 }, hinge: { x: 456, y: 0, width: 40, height: 669 } };
  const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  const flat = profileOf(pose, { panelRegion: null, hinge: null });
  const { ctx, page } = await newPage(browser, opts, flat, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const rows = () => page.evaluate(() => {
    const sb = window.splitManager.sidebar;
    const list = sb.shadowRoot.querySelector('.window-tabs');
    const rs = [...sb.shadowRoot.querySelectorAll('.window-tabs > .wrow:not(.plus-row)')].map((r) => {
      const b = r.getBoundingClientRect();
      return { y: Math.round(b.top), h: Math.round(b.height) };
    });
    const cs = list ? getComputedStyle(list) : null;
    return { open: !sb.collapsed, cls: sb.className, rows: rs,
      list: cs && { display: cs.display, height: cs.height, rows: cs.gridTemplateRows, gap: cs.rowGap, style: list.getAttribute('style') },
      row0: rs.length ? (() => { const r = sb.shadowRoot.querySelector('.window-tabs > .wrow'); const c = getComputedStyle(r);
        return { display: c.display, height: c.height, rows: c.gridTemplateRows, style: r.getAttribute('style'), kids: [...r.children].map((k) => k.className + ':' + Math.round(k.getBoundingClientRect().height)) }; })() : null };
  });
  const pitch = (r) => r.rows.slice(1).map((x, i) => x.y - r.rows[i].y);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (sb.collapsed) sb.toggleCollapsed(); });
  await sleep(800);
  await page.evaluate(() => { for (const l of window.splitManager.sidebar.shadowRoot.querySelectorAll('.window-tabs')) l.__beforeRegion = true; });
  const before = await rows();
  check(`${label}: flat: the floating sidebar is open with its rows`, before.open && before.rows.length >= 3, JSON.stringify(before));
  await setProfile(page, profileOf(pose));
  await sleep(700);
  await cmd(page, 'showPanel', 'sidebar');
  await sleep(1200);
  await setProfile(page, flat);
  await sleep(1500);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (sb.collapsed) sb.toggleCollapsed(); });
  await sleep(800);
  const after = await rows();
  const kept = await page.evaluate(() => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.window-tabs')].filter((l) => l.__beforeRegion).length);
  const layouts = await page.evaluate(() => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.window-tabs')].map((l) => l.dataset.layout).join(','));
  check(`${label}: …the window lists were built afresh for the floating layout (none kept from before the region)`,
    kept === 0 && /^list(,list)*$/.test(layouts), JSON.stringify({ kept, layouts }));
  await page.screenshot({ path: `/src/screenshots/verify/panel-after-region-sidebar-${engine}.png` });
  check(`${label}: flat again: the sidebar is open, not in the region`, after.open && !/ttg-panel-region/.test(after.cls), after.cls);
  check(`${label}: …its rows packed as before the region (same pitch, same top)`,
    after.rows.length === before.rows.length && JSON.stringify(pitch(after)) === JSON.stringify(pitch(before)) && after.rows[0]?.y === before.rows[0]?.y,
    JSON.stringify({ before, after }));
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  for (const [label, pose] of Object.entries(POSES)) {
    const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
    const { ctx } = await part1(browser, label, pose, opts, errors);
    await ctx.close();
    await part2(browser, label, pose, opts, errors);
  }
  await part3(browser, errors);
  for (const [label, pose] of Object.entries(POSES)) await part4(browser, label, pose, errors);
  await part5(browser, errors);
  await part6(browser, errors);
  await part7(browser, errors);
  await part8(browser, errors);
  await part9(browser, errors);
  await part10(browser, errors);
  await part11(browser, errors);
  // The phone's engine: the bug showed in WebKit only (Chromium kept the rows packed).
  const wk = await webkit.launch();
  await part11(wk, errors, 'webkit');
  await wk.close();
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

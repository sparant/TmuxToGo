// Verification driver: the full-screen panels on a phone-sized screen (host bridge
// profile field panelFull, feature panelFull; resources/js/full-panels.js and its parts
// in host-bridge.js, components/sidebar.js, components/pip-overlay.js).
//
// A fake native host and the iPhone app's closed profile (recents, the controls hosted,
// hostInput, sidebar floating), 382×678 with touch; a hook on WebSocket.send counts the
// resize frames ('3…') every terminal sends.
//
// Part 0 — BEFORE (the same profile without panelFull, as every page shows it today):
//   the windows sidebar opens 330 px wide over the right of the terminal, with the
//   keyboard moved to it (inputTarget 'field': the app yields its keyboard, which then
//   goes down and the terminal re-fits taller); the pinned bar docks along the bottom
//   and takes its rows from the terminal (cols×rows and tmux's size change). Recorded
//   as INFO and checked, so the evidence is in the log.
// Part A — panelFull at 382×678:
//   • hello lists panelFull and echoes the field; pinned windows are not drawn and
//     reserve nothing until opened (previewHidden true to the host);
//   • Windows: the sidebar covers the whole display (the toolbar row too), opaque, a
//     44 px close button at the top right; the terminal's cols, rows and box, tmux's
//     size and the resize frames are unchanged; the keyboard stays the terminal's
//     (inputTarget 'terminal'); a row's touch "⋯" opens its menu and Pin/Unpin from it
//     acts, the list staying open; two taps on another window (the first arms it) select it and close
//     the list; the close button closes it; the host's Escape key closes it; the host's
//     ArrowDown goes to the list, not the terminal (no keys reach the socket);
//   • Pinned: setPreviewShown(true) shows every pinned window as live tiles in a grid
//     filling the display, a close button at the top right, nothing reserved, the
//     terminal untouched; a tap on a tile selects that window and closes the grid; the
//     close button and Escape close it; with nothing pinned setPreviewShown(true)
//     answers false and nothing is drawn (the app's "Nothing pinned" hint).
//   • rotation (678×382 and back) keeps an open list or grid open, covering the new
//     size (the list's rows two to a line in landscape); a panel region coming closes
//     both, and going back to the narrow profile does not bring them back.
//   • terminal cols/rows and resize frames before/during/after are the same throughout
//     the portrait part.
// Part G — the full-screen list and grid are where they belong at once, without a tap
// (the closed-phone shift report); see partG. BREAK=shift and BREAK=fixed must fail it.
// BREAK=full serves full-panels.js with panelFull() always false: part A's cover checks
// must then fail.
//
// Run exactly like run.sh does, with DRIVER=verify-full-panels.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const info = (s) => console.log(`INFO  ${s}`);
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const PORTRAIT = { width: 382, height: 678 };
const LANDSCAPE = { width: 678, height: 382 };
const BASE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating' };
const FULL = { ...BASE, panelFull: true };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
  // Every resize frame any terminal sends, and every input frame.
  window.__resizes = 0;
  window.__inputs = 0;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    if (typeof d === 'string' && d[0] === '3') window.__resizes++;
    if (typeof d === 'string' && d[0] === '1') window.__inputs++;
    return send.call(this, d);
  };
};

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].type === 'state' || all[i].type === 'hello') return all[i].state;
  return null;
};
async function until(fn, pred, ms = 4000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (pred(v)) return v; await sleep(100); }
  return v;
}
const stateUntil = (page, pred, ms) => until(() => lastState(page), (s) => !!s && pred(s), ms);
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p);
const near = (a, b) => !!a && !!b && ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= 1);
const full = (vp) => ({ x: 0, y: 0, width: vp.width, height: vp.height });

// The terminal: its size and box; tmux's client sizes; the resize frames so far.
const term = (page) => page.evaluate(() => {
  const u = window.splitManager.focusedUnit;
  const r = document.querySelector('#app .region-term').getBoundingClientRect();
  return { rows: u.terminal.rows, cols: u.terminal.cols, x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), resizes: window.__resizes };
});
const clients = () => { try { return tmux('list-clients', '-F', '#{client_width}x#{client_height}').trim(); } catch (e) { return ''; } };
const activeWindow = (page) => page.evaluate(() => window.splitManager.focusedUnit.layout?.activeWindowId || '');

const helpers = () => {
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const deepTop = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  const inHost = (host, el) => { for (let n = el; n; n = n.parentNode || n.host) if (n === host) return true; return false; };
  window.__fp = {
    sidebar() {
      const sb = window.splitManager.sidebar;
      const r = sb.getBoundingClientRect();
      const sr = sb.shadowRoot;
      const close = sr.querySelector('.full-close');
      const cs = getComputedStyle(sb);
      const rows = [...sr.querySelectorAll('.window-tab[data-win]')].map((b) => ({ id: b.dataset.win, ...R(b.getBoundingClientRect()) }));
      return {
        open: !sb.collapsed, full: sb.classList.contains('ttg-full'), box: R(r), bg: cs.backgroundColor,
        close: close ? R(close.getBoundingClientRect()) : null,
        rows,
        topLeftIsIt: inHost(sb, deepTop(20, 20)),
        centreIsIt: inHost(sb, deepTop(Math.round(innerWidth / 2), Math.round(innerHeight / 2))),
      };
    },
    pinned() {
      const pip = window.splitManager.pip;
      const sr = pip.shadowRoot;
      const bar = sr.querySelector('.bar');
      const r = bar.getBoundingClientRect();
      const close = sr.querySelector('.full-close');
      const tiles = [...sr.querySelectorAll('.bar .ptile')].map((t) => ({ id: t.dataset.window, ...R(t.getBoundingClientRect()) })).filter((t) => t.width > 0);
      const root = getComputedStyle(document.documentElement);
      return {
        edge: bar.getAttribute('edge'), on: bar.classList.contains('on'), box: R(r), bg: getComputedStyle(bar).backgroundColor,
        close: close ? R(close.getBoundingClientRect()) : null, tiles, count: pip.count, fullOpen: pip.fullOpen,
        reserved: ['top', 'right', 'bottom', 'left'].map((s) => root.getPropertyValue(`--ttg-preview-${s}`).trim()).join(' '),
        centreIsIt: inHost(pip, deepTop(Math.round(innerWidth / 2), Math.round(innerHeight / 2))),
      };
    },
  };
};

async function newPage(browser, vp, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  if (process.env.BREAK === 'full') {
    await ctx.route('**/js/full-panels.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("return profile?.panelFull === true && !inRegion;", 'return false;');
      await route.fulfill({ response: res, body });
    });
  }
  // BREAK=shift draws the full-screen list and grid 24 px left of their box; BREAK=fixed
  // places them against the viewport again (position: fixed, the iPhone's lazily updated
  // layout viewport): part G must fail on each.
  const swap = async (glob, pairs) => ctx.route(glob, async (route) => {
    const res = await route.fetch();
    let body = await res.text();
    for (const [a, b] of pairs) { if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a}`); body = body.split(a).join(b); }
    await route.fulfill({ response: res, body });
  });
  if (process.env.BREAK === 'shift') {
    await swap('**/js/components/sidebar.js', [['left: var(--ttg-full-l, 0px);', 'left: calc(var(--ttg-full-l, 0px) - 24px);']]);
    await swap('**/js/components/pip-overlay.js', [['left: var(--ttg-full-l, 0px); top', 'left: calc(var(--ttg-full-l, 0px) - 24px); top']]);
  }
  if (process.env.BREAK === 'fixed') {
    await swap('**/js/components/sidebar.js', [['      position: absolute;\n      left: var(--ttg-full-l, 0px);', '      position: fixed;\n      left: var(--ttg-full-l, 0px);']]);
    await swap('**/js/components/pip-overlay.js', [["    .bar[edge='full'] {\n      position: absolute;", "    .bar[edge='full'] {\n      position: fixed;"]]);
  }
  await ctx.addInitScript(fakeHost, profile);
  await ctx.addInitScript(helpers);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, cdp: await ctx.newCDPSession(page) };
}

async function tap(cdp, x, y, ms = 60) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(x), y: Math.round(y) }] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const centre = (b) => [b.x + b.width / 2, b.y + b.height / 2];

// The windows of the session, and none pinned.
async function setup(page) {
  return page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    m.sidebar.collapsed = true;
    for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
    return { home: l.activeWindowId, session: l.sessionName, wins: l.windows.map((w) => w.id) };
  });
}
const pin = (page, ids) => page.evaluate((ids) => {
  const m = window.splitManager, l = m.focusedUnit.layout;
  for (const id of ids) {
    const w = l.windows.find((x) => x.id === id);
    m.pip.addWindow(id, { index: w?.index, name: w?.name, session: l.sessionName });
  }
}, ids);
const sbLook = (page) => page.evaluate(() => window.__fp.sidebar());
const pvLook = (page) => page.evaluate(() => window.__fp.pinned());
const opaque = (bg) => /^rgb\(/.test(bg) || /^rgba\(.*,\s*1\)$/.test(bg);

// ---- part 0: before ------------------------------------------------------------

async function part0(browser, errors) {
  const { ctx, page } = await newPage(browser, PORTRAIT, BASE, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const s = await setup(page);
  await pin(page, [s.wins[1]]);
  await sleep(300);
  await cmd(page, 'setPreviewShown', false);
  await sleep(900);
  const t0 = await term(page);
  const c0 = clients();
  await cmd(page, 'toggleSidebar');
  await stateUntil(page, (st) => st.sidebarOpen === true);
  await sleep(1200);
  const sb = await sbLook(page);
  const t1 = await term(page);
  const st1 = await lastState(page);
  info(`before, Windows: the sidebar box ${JSON.stringify(sb.box)} of ${PORTRAIT.width}×${PORTRAIT.height}; terminal ${t0.cols}×${t0.rows} -> ${t1.cols}×${t1.rows}; inputTarget ${st1?.inputTarget}`);
  check('before: Windows floats 330 px wide beside a strip of terminal, and takes the keyboard (inputTarget field)',
    sb.open && !sb.full && sb.box.width === 330 && st1?.inputTarget === 'field', JSON.stringify({ box: sb.box, it: st1?.inputTarget }));
  await cmd(page, 'toggleSidebar');
  await stateUntil(page, (st) => st.sidebarOpen === false);
  await sleep(600);
  const t1b = await term(page);
  await cmd(page, 'setPreviewShown', true);
  await stateUntil(page, (st) => st.previewHidden === false);
  await sleep(1500);
  const pv = await pvLook(page);
  const t2 = await term(page);
  const c2 = clients();
  info(`before, Pinned: the bar ${pv.edge} ${JSON.stringify(pv.box)}, reserved ${pv.reserved}; terminal ${t1b.cols}×${t1b.rows} (${t1b.height} px) -> ${t2.cols}×${t2.rows} (${t2.height} px); tmux ${c0} -> ${c2}; resize frames +${t2.resizes - t1b.resizes}`);
  check('before: Pinned docks a bar and takes its rows from the terminal (tmux resized)',
    pv.on && pv.edge !== 'full' && t2.rows < t1b.rows && t2.resizes > t1b.resizes, JSON.stringify({ t1b, t2, c0, c2 }));
  await cmd(page, 'setPreviewShown', false);
  await sleep(300);
  await page.evaluate(() => { for (const id of [...window.splitManager.pip.allWindowIds()]) window.splitManager.pip.removeWindow(id); });
  await sleep(500);
  await ctx.close();
}

// ---- part A: panelFull ------------------------------------------------------------

async function partA(browser, errors) {
  const { ctx, page, cdp } = await newPage(browser, PORTRAIT, FULL, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const hello = (await msgs(page)).find((x) => x.type === 'hello');
  check('A: hello lists panelFull and echoes the field', hello?.features?.includes('panelFull') && hello?.profile?.panelFull === true, JSON.stringify({ f: hello?.features, p: hello?.profile?.panelFull }));
  const s = await setup(page);
  check('A: the session has at least four windows', s.wins.length >= 4, JSON.stringify(s.wins));
  const pinnedIds = s.wins.filter((id) => id !== s.home).slice(0, 3);
  await pin(page, pinnedIds);
  await sleep(1200);
  let pv = await pvLook(page);
  let st = await lastState(page);
  check('A: pinned windows are not drawn and reserve nothing until opened (previewHidden true to the host)',
    !pv.on && pv.reserved === '0px 0px 0px 0px' && pv.count === 3 && st?.previewCount === 3 && st?.previewHidden === true, JSON.stringify({ pv: { on: pv.on, reserved: pv.reserved, count: pv.count }, st }));

  const T0 = await term(page);
  const C0 = clients();
  const inputs0 = await page.evaluate(() => window.__inputs);
  info(`A: terminal ${T0.cols}×${T0.rows} box ${T0.width}×${T0.height} at ${T0.x},${T0.y}; tmux ${C0}`);
  const same = async (label) => {
    const t = await term(page);
    const c = clients();
    check(`A: ${label}: the terminal's cols, rows and box, tmux's size and the resize frames unchanged`,
      JSON.stringify(t) === JSON.stringify(T0) && c === C0, JSON.stringify({ T0, t, C0, c }));
  };

  // -- Windows --
  await cmd(page, 'toggleSidebar');
  st = await stateUntil(page, (x) => x.sidebarOpen === true);
  await sleep(1200);
  let sb = await sbLook(page);
  check('A: Windows covers the whole display, the toolbar row too, opaque',
    sb.open && sb.full && near(sb.box, full(PORTRAIT)) && sb.topLeftIsIt && sb.centreIsIt && opaque(sb.bg), JSON.stringify({ box: sb.box, full: sb.full, tl: sb.topLeftIsIt, c: sb.centreIsIt, bg: sb.bg }));
  check('A: …with a 44 px close button at the top right',
    !!sb.close && sb.close.width >= 44 && sb.close.height >= 44 && sb.close.x + sb.close.width >= PORTRAIT.width - 16 && sb.close.y <= 8, JSON.stringify(sb.close));
  check('A: …and the keyboard stays the terminal\'s (inputTarget terminal)', st?.inputTarget === 'terminal' && (await lastState(page))?.inputTarget === 'terminal', JSON.stringify(await lastState(page)));
  check('A: …rows at least 44 px tall', sb.rows.length >= 4 && sb.rows.every((r) => r.height >= 44), JSON.stringify(sb.rows.map((r) => r.height)));
  await page.screenshot({ path: '/src/screenshots/verify/full-windows-portrait.png' });
  await same('Windows open');

  // A host arrow goes to the list (the browse previews a window), not the terminal.
  const before = await page.evaluate(() => window.__inputs);
  check('A: the host\'s ArrowDown is taken while the list is open', (await cmd(page, 'key', { key: 'ArrowDown' })) === true);
  await sleep(500);
  check('A: …and nothing reached the terminal\'s socket', (await page.evaluate(() => window.__inputs)) === before, `${before} -> ${await page.evaluate(() => window.__inputs)}`);
  await cmd(page, 'key', { key: 'Escape' });
  st = await stateUntil(page, (x) => x.sidebarOpen === false);
  check('A: the host\'s Escape closes the list', st?.sidebarOpen === false, JSON.stringify(st));
  await sleep(500);
  check('A: …back on the window it was on', (await activeWindow(page)) === s.home, await activeWindow(page));
  await same('after the list closed');

  // The row "⋯": its menu, and Pin from it, keep the list open.
  await cmd(page, 'toggleSidebar');
  await stateUntil(page, (x) => x.sidebarOpen === true);
  await sleep(900);
  const other = s.wins.find((id) => id !== s.home && !pinnedIds.includes(id)) || s.wins.find((id) => id !== s.home);
  const more = await page.evaluate((id) => {
    const b = window.splitManager.sidebar.shadowRoot.querySelector(`.window-tab[data-win="${id}"] .row-more`);
    const r = b?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width } : null;
  }, other);
  if (more) await tap(cdp, more.x, more.y);
  await sleep(500);
  const menu = await page.evaluate(() => [...((window.splitManager.sidebar._itemMenu.layer?.shadowRoot.querySelectorAll('.panel .item') || []) || [])].map((b) => b.textContent));
  sb = await sbLook(page);
  check('A: a row\'s "⋯" opens its menu; the list stays open', !!more && menu.length >= 2 && sb.open, JSON.stringify({ more, menu, open: sb.open }));
  const pinItem = await page.evaluate(() => {
    const b = [...(window.splitManager.sidebar._itemMenu.layer?.shadowRoot.querySelectorAll('.panel .item') || [])].find((x) => /^(Pin|Unpin)/.test(x.querySelector('.label')?.textContent || ''));
    const r = b?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, t: b.textContent } : null;
  });
  const wasPinned = await page.evaluate((id) => window.splitManager.pip.allWindowIds().includes(id), other);
  if (pinItem) await tap(cdp, pinItem.x, pinItem.y);
  await sleep(700);
  sb = await sbLook(page);
  const nowPinned = await page.evaluate((id) => window.splitManager.pip.allWindowIds().includes(id), other);
  check('A: Pin (or Unpin) from the menu acts, the list still open, the grid not popped up',
    !!pinItem && nowPinned !== wasPinned && sb.open && !(await pvLook(page)).on, JSON.stringify({ pinItem, wasPinned, nowPinned, open: sb.open }));
  // Put it back as it was, through the same menu (the list stays open again).
  const more2 = await page.evaluate((id) => {
    const r = window.splitManager.sidebar.shadowRoot.querySelector(`.window-tab[data-win="${id}"] .row-more`)?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  }, other);
  if (more2) await tap(cdp, more2.x, more2.y);
  await sleep(400);
  const back = await page.evaluate(() => {
    const b = [...(window.splitManager.sidebar._itemMenu.layer?.shadowRoot.querySelectorAll('.panel .item') || [])].find((x) => /^(Pin|Unpin)/.test(x.querySelector('.label')?.textContent || ''));
    const r = b?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  });
  if (back) await tap(cdp, back.x, back.y);
  await sleep(700);
  sb = await sbLook(page);
  check('A: …and back again, the list still open', sb.open && (await page.evaluate((id) => window.splitManager.pip.allWindowIds().includes(id), other)) === wasPinned);
  await same('after Pin from the menu');

  // A tap on a window selects it at once and closes the list (a hold would arm it: tap-arm.js).
  const row = sb.rows.find((r) => r.id === other);
  if (row) await tap(cdp, row.x + 30, row.y + row.height / 2);
  st = await stateUntil(page, (x) => x.sidebarOpen === false);
  await sleep(800);
  check('A: one tap on a window selects it and closes the list', !!row && st?.sidebarOpen === false && (await activeWindow(page)) === other,
    JSON.stringify({ row, open: st?.sidebarOpen, now: await activeWindow(page), want: other }));
  const T1 = await term(page);
  check('A: …the terminal kept its cols and rows and no resize was sent', T1.cols === T0.cols && T1.rows === T0.rows && T1.resizes === T0.resizes && clients() === C0, JSON.stringify({ T0, T1 }));

  // The close button.
  await cmd(page, 'toggleSidebar');
  await stateUntil(page, (x) => x.sidebarOpen === true);
  await sleep(800);
  sb = await sbLook(page);
  if (sb.close) await tap(cdp, ...centre(sb.close));
  st = await stateUntil(page, (x) => x.sidebarOpen === false);
  check('A: the close button closes the list, the window unchanged', st?.sidebarOpen === false && (await activeWindow(page)) === other, JSON.stringify({ st, now: await activeWindow(page) }));
  await sleep(400);

  // -- Pinned --
  const pinnedNow = await page.evaluate(() => window.splitManager.pip.allWindowIds());
  check('A: setPreviewShown(true) opens the pinned grid', (await cmd(page, 'setPreviewShown', true)) === true);
  st = await stateUntil(page, (x) => x.previewHidden === false);
  await sleep(1500);
  pv = await pvLook(page);
  const inside = (t, b) => t.x >= b.x - 1 && t.y >= b.y - 1 && t.x + t.width <= b.x + b.width + 1 && t.y + t.height <= b.y + b.height + 1;
  const area = pv.tiles.reduce((a, t) => a + t.width * t.height, 0);
  check('A: Pinned covers the whole display, opaque, every pinned window a tile inside it',
    pv.on && pv.edge === 'full' && near(pv.box, full(PORTRAIT)) && pv.centreIsIt && opaque(pv.bg) && pv.tiles.length === pinnedNow.length && pv.tiles.every((t) => inside(t, pv.box)),
    JSON.stringify({ edge: pv.edge, box: pv.box, bg: pv.bg, tiles: pv.tiles, want: pinnedNow }));
  check('A: …the grid fills the display (tiles cover at least half of it), nothing reserved',
    area >= 0.5 * PORTRAIT.width * PORTRAIT.height && pv.reserved === '0px 0px 0px 0px', JSON.stringify({ area, reserved: pv.reserved }));
  check('A: …with a 44 px close button at the top right',
    !!pv.close && pv.close.width >= 44 && pv.close.x + pv.close.width >= PORTRAIT.width - 16 && pv.close.y <= 8, JSON.stringify(pv.close));
  check('A: …the keyboard stays the terminal\'s', st?.inputTarget === 'terminal', JSON.stringify(st));
  await page.screenshot({ path: '/src/screenshots/verify/full-pinned-portrait.png' });
  {
    const t = await term(page);
    check('A: Pinned open: the terminal\'s cols and rows unchanged, no resize sent, tmux untouched',
      t.cols === T1.cols && t.rows === T1.rows && t.width === T1.width && t.height === T1.height && t.resizes === T1.resizes && clients() === C0, JSON.stringify({ T1, t }));
  }
  // A tap on a tile selects it and closes the grid.
  const from = await activeWindow(page);
  const tile = pv.tiles.find((t) => t.id !== from);
  if (tile) await tap(cdp, ...centre(tile));
  st = await stateUntil(page, (x) => x.previewHidden === true);
  await sleep(800);
  check('A: a tap on a tile selects that window and closes the grid', !!tile && st?.previewHidden === true && !(await pvLook(page)).on && (await activeWindow(page)) === tile.id,
    JSON.stringify({ tile: tile?.id, now: await activeWindow(page), st }));
  // The close button; Escape from a keyboard.
  await cmd(page, 'setPreviewShown', true);
  await stateUntil(page, (x) => x.previewHidden === false);
  await sleep(700);
  pv = await pvLook(page);
  if (pv.close) await tap(cdp, ...centre(pv.close));
  st = await stateUntil(page, (x) => x.previewHidden === true);
  check('A: the close button closes the grid', st?.previewHidden === true && !(await pvLook(page)).on, JSON.stringify(st));
  await cmd(page, 'setPreviewShown', true);
  await stateUntil(page, (x) => x.previewHidden === false);
  await sleep(500);
  await page.keyboard.press('Escape');
  st = await stateUntil(page, (x) => x.previewHidden === true);
  check('A: Escape closes the grid', st?.previewHidden === true && !(await pvLook(page)).on, JSON.stringify(st));
  await cmd(page, 'setPreviewShown', true);
  await stateUntil(page, (x) => x.previewHidden === false);
  check('A: the host\'s Escape closes it too', (await cmd(page, 'key', { key: 'Escape' })) === true && (await stateUntil(page, (x) => x.previewHidden === true))?.previewHidden === true);
  {
    const t = await term(page);
    check('A: after all that, the terminal\'s cols and rows and the resize frames are as before',
      t.cols === T1.cols && t.rows === T1.rows && t.resizes === T1.resizes && clients() === C0, JSON.stringify({ T1, t }));
  }
  check('A: no key reached the terminal\'s socket throughout', (await page.evaluate(() => window.__inputs)) === inputs0);

  // -- rotation --
  await cmd(page, 'toggleSidebar');
  await stateUntil(page, (x) => x.sidebarOpen === true);
  await page.setViewportSize(LANDSCAPE);
  await setProfile(page, FULL);
  await sleep(1500);
  sb = await sbLook(page);
  const cols = new Set(sb.rows.map((r) => r.x)).size;
  check('A: rotated with the list open: still open, covering 678×382, rows two to a line',
    sb.open && sb.full && near(sb.box, full(LANDSCAPE)) && cols >= 2, JSON.stringify({ box: sb.box, cols, rows: sb.rows.slice(0, 4) }));
  await page.screenshot({ path: '/src/screenshots/verify/full-windows-landscape.png' });
  await cmd(page, 'toggleSidebar');
  await stateUntil(page, (x) => x.sidebarOpen === false);
  await cmd(page, 'setPreviewShown', true);
  await stateUntil(page, (x) => x.previewHidden === false);
  await sleep(1200);
  pv = await pvLook(page);
  check('A: the grid in landscape covers 678×382, tiles inside', pv.on && near(pv.box, full(LANDSCAPE)) && pv.tiles.length > 0 && pv.tiles.every((t) => inside(t, pv.box)), JSON.stringify({ box: pv.box, tiles: pv.tiles }));
  await page.screenshot({ path: '/src/screenshots/verify/full-pinned-landscape.png' });
  await page.setViewportSize(PORTRAIT);
  await setProfile(page, FULL);
  await sleep(1500);
  pv = await pvLook(page);
  check('A: rotated back with the grid open: still open, covering 382×678, tiles inside', pv.on && near(pv.box, full(PORTRAIT)) && pv.tiles.every((t) => inside(t, pv.box)), JSON.stringify({ box: pv.box, tiles: pv.tiles }));

  // -- a panel region coming (the phone opened) closes both; back, they stay closed --
  await cmd(page, 'toggleSidebar');
  await stateUntil(page, (x) => x.sidebarOpen === true);
  await sleep(500);
  const BOOK = { width: 669, height: 1100 };
  await page.setViewportSize(BOOK);
  await setProfile(page, { ...FULL, panelRegion: { x: 0, y: 560, width: 669, height: 540 }, hinge: { x: 0, y: 550, width: 669, height: 10 } });
  await sleep(1200);
  st = await lastState(page);
  sb = await sbLook(page);
  pv = await pvLook(page);
  check('A: a panel region coming closes the list and the grid (the region shows nothing until asked)',
    st?.panel === 'none' && !sb.open && !sb.full && !pv.fullOpen && st?.sidebarOpen === false, JSON.stringify({ panel: st?.panel, sb: { open: sb.open, full: sb.full }, pv: pv.fullOpen }));
  await page.setViewportSize(PORTRAIT);
  await setProfile(page, FULL);
  await sleep(1200);
  st = await lastState(page);
  check('A: back to the narrow profile: neither comes back by itself', st?.sidebarOpen === false && st?.previewHidden === true && !(await pvLook(page)).on, JSON.stringify(st));

  // -- nothing pinned --
  await page.evaluate(() => { for (const id of [...window.splitManager.pip.allWindowIds()]) window.splitManager.pip.removeWindow(id); });
  await sleep(500);
  check('A: nothing pinned: setPreviewShown(true) answers false (the app says "Nothing pinned"), nothing drawn',
    (await cmd(page, 'setPreviewShown', true)) === false && !(await pvLook(page)).on);
  // Unpinning the last one while open closes the grid; pinning later does not reopen it.
  await pin(page, [s.wins[1]]);
  await sleep(300);
  await cmd(page, 'setPreviewShown', true);
  await stateUntil(page, (x) => x.previewHidden === false);
  await page.evaluate((id) => window.splitManager.pip.removeWindow(id), s.wins[1]);
  await sleep(400);
  await pin(page, [s.wins[1]]);
  await sleep(600);
  check('A: the last unpinned closes the grid; pinning again does not reopen it', !(await pvLook(page)).on && (await lastState(page))?.previewHidden === true);
  await page.evaluate(() => { for (const id of [...window.splitManager.pip.allWindowIds()]) window.splitManager.pip.removeWindow(id); });
  await page.evaluate((id) => window.splitManager.goToWindow(id), s.home);
  await sleep(600);
  await ctx.close();
}

// ---- part G: where the full-screen list and grid are drawn (the closed-phone shift) ----
//
// The user's report: the full-screen Windows list first showed displaced to the left and
// moved into place on the first tap. For each closed-phone shape — portrait with the side
// bar (382×678), the bar swiped away with the camera blocked (466×678), landscape
// (678×382), the keyboard up (bottom inset 300) — with long session and window names, the
// profile arriving as the app sends it (an init profile without panelFull, then the
// closed profile after hello, twice): opened by the host's command, WITHOUT any tap, at
// once, a frame later and 500 ms later the list's box is the full-screen box (the page's
// layout size inside the profile's insets, under the camera rectangle when there is
// one), placed in document coordinates (position absolute), no transform, no sideways
// scroll, nothing of it under the camera; and a tap on its title changes none of that.
// The same for the Pinned grid.
const SHAPES = [
  { label: 'portrait', vp: { width: 382, height: 678 }, extra: {}, box: { x: 0, y: 0, width: 382, height: 678 } },
  { label: 'bar hidden, camera', vp: { width: 466, height: 678 }, extra: { blocked: [{ x: 382, y: 44, width: 84, height: 38 }] }, box: { x: 0, y: 82, width: 466, height: 596 }, camera: { x: 382, y: 44, width: 84, height: 38 } },
  { label: 'landscape', vp: { width: 678, height: 382 }, extra: {}, box: { x: 0, y: 0, width: 678, height: 382 } },
  { label: 'keyboard up', vp: { width: 382, height: 678 }, extra: { insets: { top: 0, right: 0, bottom: 300, left: 0 } }, box: { x: 0, y: 0, width: 382, height: 378 } },
];
const placed = (page, which, camera) => page.evaluate(([which, camera]) => {
  const pip = window.splitManager.pip;
  const el = which === 'sidebar' ? window.splitManager.sidebar : pip.shadowRoot.querySelector('.bar');
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  // Pinned's grid is the shared tile grid since item 233 (its scroller), else the old strip.
  const scroller = which === 'sidebar' ? el : (el.querySelector('.tg-scroller') || el.querySelector('.tiles'));
  let under = [];
  if (camera) {
    for (let y = camera.y + 1; y < camera.y + camera.height; y += 3) {
      for (let x = camera.x + 1; x < camera.x + camera.width; x += 3) {
        let t = document.elementFromPoint(x, y);
        while (t?.shadowRoot) { const i = t.shadowRoot.elementFromPoint(x, y); if (!i || i === t) break; t = i; }
        for (let n = t; n; n = n.parentNode || n.host) if (n === el || n === window.splitManager.sidebar && which === 'sidebar') { under.push([x, y]); break; }
      }
    }
  }
  return {
    box: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
    position: cs.position, transform: cs.transform, scrollLeft: scroller.scrollLeft,
    overflowX: scroller.scrollWidth > scroller.clientWidth + 1, docX: window.scrollX, under: under.length,
  };
}, [which, camera || null]);
const placedOk = (g, box) => near(g.box, box) && g.position === 'absolute' && g.transform === 'none' && g.scrollLeft === 0 && !g.overflowX && g.docX === 0 && g.under === 0;

async function partG(browser, errors) {
  for (const sh of SHAPES) {
    const prof = { ...FULL, ...sh.extra };
    const { ctx, page, cdp } = await newPage(browser, sh.vp, { ...BASE, panelFull: undefined, sidebar: undefined }, errors);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    try {
      tmux('rename-session', '-t', 'scratch', 'a-really-long-session-name-for-the-closed-phone-scratch');
    } catch (e) { /* already renamed */ }
    await setProfile(page, prof);
    await sleep(100);
    await setProfile(page, prof);
    await page.evaluate(() => { const m = window.splitManager; m.sidebar.collapsed = true; m.pip.setFullOpen?.(false); });
    await sleep(500);
    const label = `G ${sh.label}`;
    // Windows: at once (same task), next frame, 500 ms — no tap.
    const at0 = await page.evaluate(() => { window.tmuxToGoHost.command('toggleSidebar'); return true; });
    const g0 = await placed(page, 'sidebar', sh.camera);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const g1 = await placed(page, 'sidebar', sh.camera);
    await sleep(500);
    const g2 = await placed(page, 'sidebar', sh.camera);
    check(`${label}: the Windows list is on its box at once, a frame later and 500 ms later, no tap (absolute, no transform, no sideways scroll, nothing under the camera)`,
      at0 && placedOk(g0, sh.box) && placedOk(g1, sh.box) && placedOk(g2, sh.box), JSON.stringify({ want: sh.box, g0, g1, g2 }));
    if (sh.label === 'portrait') await page.screenshot({ path: '/src/screenshots/verify/full-windows-placed.png' });
    const title = await page.evaluate(() => { const r = window.splitManager.sidebar.shadowRoot.querySelector('.full-title').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; });
    await tap(cdp, title.x, title.y);
    await sleep(400);
    const g3 = await placed(page, 'sidebar', sh.camera);
    check(`${label}: a tap on its title changes nothing (still open, same box)`, !(await page.evaluate(() => window.splitManager.sidebar.collapsed)) && JSON.stringify(g3) === JSON.stringify(g2), JSON.stringify({ g2, g3 }));
    // The app's windows-button path, replayed: toggleSidebar while the viewport changes
    // size for a moment (as if the app's own choices coming up moved the web view) and back,
    // then the resize event the app sends 250 ms later; closed and opened again so the open
    // itself meets the change. On its box without a tap, at once and after.
    await cmd(page, 'toggleSidebar');
    await sleep(300);
    await page.evaluate(() => window.tmuxToGoHost.command('toggleSidebar'));
    await page.setViewportSize({ width: sh.vp.width - 40, height: sh.vp.height });
    await sleep(60);
    await page.setViewportSize(sh.vp);
    const r0 = await placed(page, 'sidebar', sh.camera);
    await sleep(250);
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await sleep(300);
    const r1 = await placed(page, 'sidebar', sh.camera);
    check(`${label}: the windows-button path replayed (the viewport changing as it opens, the app's resize after): on its box, no tap`,
      placedOk(r0, sh.box) && placedOk(r1, sh.box), JSON.stringify({ want: sh.box, r0, r1 }));
    // A profile again while open (the app re-sends one): still on its box.
    await setProfile(page, prof);
    await sleep(300);
    check(`${label}: a profile sent again while open keeps it on its box`, placedOk(await placed(page, 'sidebar', sh.camera), sh.box));
    await cmd(page, 'toggleSidebar');
    await sleep(300);
    // Pinned: the same.
    const s = await setup(page);
    await pin(page, s.wins.filter((id) => id !== s.home).slice(0, 3));
    await sleep(500);
    await cmd(page, 'setPreviewShown', true);
    const p0 = await placed(page, 'pinned', sh.camera);
    await sleep(500);
    const p2 = await placed(page, 'pinned', sh.camera);
    check(`${label}: the Pinned grid is on the same box at once and 500 ms later, no tap`, placedOk(p0, sh.box) && placedOk(p2, sh.box), JSON.stringify({ want: sh.box, p0, p2 }));
    await cmd(page, 'setPreviewShown', false);
    await page.evaluate(() => { for (const id of [...window.splitManager.pip.allWindowIds()]) window.splitManager.pip.removeWindow(id); });
    await sleep(300);
    await ctx.close();
  }
  try { tmux('rename-session', '-t', 'a-really-long-session-name-for-the-closed-phone-scratch', 'scratch'); } catch (e) { /* ignore */ }
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  await part0(browser, errors);
  await partA(browser, errors);
  await partG(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });

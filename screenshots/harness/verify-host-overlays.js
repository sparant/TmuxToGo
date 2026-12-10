// Verification driver: the overlays a host drives outside a panel region, through the
// host bridge (resources/js/host-bridge.js), the way the iPhone app's one multipurpose
// toggle button drives them.
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, recording every
// message) and the closed phone's profile (recents only, all four controls hosted,
// no region), 382×678 with touch.
//
// Part A — Exposé and the preview as explicit on/off with state (feature overlayState):
//   • hello lists overlayState and the commands setExpose and setPreviewShown, and its
//     state has exposeOpen false;
//   • setExpose(true) opens Exposé on screen and a state message says exposeOpen true;
//     setExpose(true) again changes nothing; setExpose(false) closes it, state false;
//     a bad argument answers false;
//   • closing Exposé in the page pushes state: Escape, a tap on a tile (which switches
//     the window), a tap on the header's × (at 382 px the tiles leave no backdrop to tap);
//   • setPreviewShown(true) with nothing pinned answers false and changes nothing
//     (previewCount 0); with a window pinned, setPreviewShown(false) hides the preview
//     (previewHidden true, nothing drawn) and setPreviewShown(true) shows it again.
// BREAK=overlay serves host-bridge.js with exposeOpen not read from Exposé (always
// false): part A's state checks must then fail. (The push itself has two routes on the
// real page — the bridge's listener for tmuxtogo-expose-open and the toolbar re-render
// every settings-capable page schedules a check on — so cutting one fails nothing.)
//
// Part B — "Last used" as an overlay outside a panel region (feature lastUsedOverlay),
// at the closed phone's 382×678 and flat landscape's 867×669 (the latter with insets),
// after four windows are visited in a known order:
//   • hello lists lastUsedOverlay and setLastUsed, state lastUsedOpen false; nothing of
//     the element is on the page before;
//   • setLastUsed(true) answers true; state lastUsedOpen true; the overlay fills the box
//     inside the insets under the toolbar row; the tiles are the ⌃⌥L walk's order (the
//     visits newest first), six on the first page in a grid, every one inside the box and
//     at least 90 px tall, nothing scrolls vertically, one dot per page; a dot turns the
//     page and back; a drag along the dots strip pans to the next page and snaps; the
//     keyboard stays in the terminal;
//   • a tap on a tile selects that window AND closes the overlay (state false);
//   • Escape closes it; a tap on the scrim (over the toolbar row) closes it;
//     setLastUsed(false) closes it; a bad argument answers false;
//   • (flat) a panel region coming closes it and setLastUsed answers false in the region.
// BREAK=lastused serves host-bridge.js opening the element in its region placement
// (show() rather than showOverlay()); BREAK=lutap serves the element with the pick's
// close cut out. Each must fail part B.
//
// Part C — the tray's view buttons hosted (hostControls `expose` and `pinned`, feature
// viewControls), 382×678, a window pinned: hello lists viewControls and echoes the
// controls in table order; the tools tray, put out, has no Exposé button and no
// show/hide-Pinned toggle (pin/unpin is no tray tool since 2026-11-17); setProfile without them puts
// both back (no reload). BREAK=viewcontrols serves toolbar.js ignoring the two names:
// part C must fail.
//
// Run exactly like run.sh does, with DRIVER=verify-host-overlays.js.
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
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const HOSTED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, sidebar: 'floating' };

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

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (process.env.BREAK === 'overlay') {
    await ctx.route('**/js/host-bridge.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('exposeOpen: !!manager?.expose?.open,', 'exposeOpen: false,');
      await route.fulfill({ response: res, body });
    });
  }
  const swap = async (glob, from, to) => ctx.route(glob, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(from, to);
    await route.fulfill({ response: res, body });
  });
  if (process.env.BREAK === 'viewcontrols') await swap('**/js/components/toolbar.js', '_hostsControl(name) { return ', '_hostsControl(name) { return false && ');
  if (process.env.BREAK === 'lastused') await swap('**/js/host-bridge.js', 'el.showOverlay();', 'el.show();');
  if (process.env.BREAK === 'lutap') await swap('**/js/components/last-used-panel.js', 'if (this.overlayOpen) this.hide();\n  }', '}');
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

// Exposé on screen: its backdrop's box, or null; and its tiles.
const exposeLook = (page) => page.evaluate(() => {
  const ex = window.splitManager.expose;
  const bd = ex.renderRoot?.querySelector('.backdrop');
  const r = bd?.getBoundingClientRect();
  const tiles = [...(ex.renderRoot?.querySelectorAll('.tile') || [])].map((t) => {
    const b = t.getBoundingClientRect();
    return { id: t.dataset.window, x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width };
  }).filter((t) => t.w > 0);
  return { open: ex.open, box: r && r.width > 0 ? { w: Math.round(r.width), h: Math.round(r.height) } : null, tiles };
});
const activeWindow = (page) => page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId || null);

// ---- part A: Exposé and the preview, explicit on/off ------------------------------

async function partA(browser, errors) {
  const vp = { width: 382, height: 678 };
  const { ctx, page } = await newPage(browser, { viewport: vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, HOSTED, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check('A: hello lists overlayState, setExpose and setPreviewShown; exposeOpen false',
    hello?.features?.includes('overlayState') && hello?.commands?.includes('setExpose') && hello?.commands?.includes('setPreviewShown')
    && hello?.state?.exposeOpen === false,
    JSON.stringify({ f: hello?.features, c: hello?.commands, s: hello?.state }));

  // On and off.
  check('A: setExpose(true) answers true', (await cmd(page, 'setExpose', true)) === true);
  // Exposé reports its windows a moment after it opens (count 0, then the list); wait for the
  // list so that report does not land in the "changes nothing" window below.
  let s = await stateUntil(page, (st) => st.exposeOpen === true && st.exposeFilter?.count > 0);
  await sleep(400);
  let E = await exposeLook(page);
  check('A: Exposé is open on screen and the state says exposeOpen true', E.open && !!E.box && s?.exposeOpen === true, JSON.stringify({ box: E.box, s: s?.exposeOpen }));
  const before = (await msgs(page)).length;
  check('A: setExpose(true) again answers true and changes nothing', (await cmd(page, 'setExpose', true)) === true && (await exposeLook(page)).open);
  await sleep(300);
  check('A: …and sends no state message', (await msgs(page)).length === before, `${before} -> ${(await msgs(page)).length}`);
  check('A: setExpose with a bad argument answers false', (await cmd(page, 'setExpose', 'true')) === false && (await cmd(page, 'setExpose')) === false);
  check('A: setExpose(false) answers true', (await cmd(page, 'setExpose', false)) === true);
  s = await stateUntil(page, (st) => st.exposeOpen === false);
  E = await exposeLook(page);
  check('A: Exposé is closed and the state says exposeOpen false', !E.open && !E.box && s?.exposeOpen === false, JSON.stringify(s));

  // Closed in the page: Escape.
  await cmd(page, 'setExpose', true);
  await stateUntil(page, (st) => st.exposeOpen === true);
  await sleep(500);
  await page.keyboard.press('Escape');
  s = await stateUntil(page, (st) => st.exposeOpen === false);
  check('A: Escape in the page closes Exposé and pushes exposeOpen false', !(await exposeLook(page)).open && s?.exposeOpen === false, JSON.stringify(s));

  // Closed in the page: a tap on a tile (switches the window).
  await cmd(page, 'setExpose', true);
  await stateUntil(page, (st) => st.exposeOpen === true);
  await sleep(1200);
  E = await exposeLook(page);
  const from = await activeWindow(page);
  const tile = E.tiles.find((t) => t.id && t.id !== from && t.y < vp.height - 30);
  if (tile) await page.touchscreen.tap(tile.x, tile.y);
  s = await stateUntil(page, (st) => st.exposeOpen === false);
  await sleep(600);
  check('A: a tap on a tile switches the window, closes Exposé and pushes exposeOpen false',
    !!tile && !(await exposeLook(page)).open && s?.exposeOpen === false && (await activeWindow(page)) === tile.id,
    JSON.stringify({ tile: tile?.id, from, now: await activeWindow(page), s: s?.exposeOpen }));

  // Closed in the page without a pick: the header's × . At 382×678 the 2×2 tiles fill
  // the box (3×3 (adaptive) is 2×2 on a phone), leaving only the 10 px padding of
  // backdrop, so the backdrop is no way out here; the × is (expose-overlay.js).
  await cmd(page, 'setExpose', true);
  await stateUntil(page, (st) => st.exposeOpen === true);
  await sleep(600);
  const fromX = await activeWindow(page);
  const xr = await page.evaluate(() => { const b = window.splitManager.expose.renderRoot.querySelector('.head .ex-close'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  if (xr) await page.touchscreen.tap(xr.x, xr.y);
  s = await stateUntil(page, (st) => st.exposeOpen === false);
  await sleep(400);
  check("A: a tap on the header's × closes Exposé, picks nothing, and pushes exposeOpen false",
    !!xr && !(await exposeLook(page)).open && s?.exposeOpen === false && (await activeWindow(page)) === fromX, JSON.stringify({ xr, s: s?.exposeOpen, fromX, now: await activeWindow(page) }));

  // The preview: nothing pinned.
  const pv = () => page.evaluate(() => {
    const pip = window.splitManager.pip;
    const bar = pip.renderRoot?.querySelector('.bar');
    const r = bar?.getBoundingClientRect();
    return { count: pip.count, hidden: pip.hidden, drawn: !!r && r.width > 0 && r.height > 0 };
  });
  s = await lastState(page);
  check('A: nothing pinned: previewCount 0, setPreviewShown(true) answers false and changes nothing',
    s?.previewCount === 0 && (await cmd(page, 'setPreviewShown', true)) === false && JSON.stringify(await pv()) === JSON.stringify({ count: 0, hidden: false, drawn: false }),
    JSON.stringify({ s: s?.previewCount, pv: await pv() }));
  await page.evaluate(() => window.splitManager.toggleFocusedInPreview());
  s = await stateUntil(page, (st) => st.previewCount === 1 && st.previewHidden === false);
  await sleep(500);
  check('A: a window pinned: the preview is drawn, previewCount 1', s?.previewCount === 1 && (await pv()).drawn, JSON.stringify({ s, pv: await pv() }));
  check('A: setPreviewShown(false) answers true', (await cmd(page, 'setPreviewShown', false)) === true);
  s = await stateUntil(page, (st) => st.previewHidden === true);
  await sleep(400);
  check('A: …the preview is hidden, not drawn, and the state says so', s?.previewHidden === true && !(await pv()).drawn, JSON.stringify({ s, pv: await pv() }));
  check('A: setPreviewShown(true) answers true', (await cmd(page, 'setPreviewShown', true)) === true);
  s = await stateUntil(page, (st) => st.previewHidden === false);
  await sleep(400);
  check('A: …the preview is drawn again, previewHidden false', s?.previewHidden === false && (await pv()).drawn, JSON.stringify({ s, pv: await pv() }));
  check('A: setPreviewShown with a bad argument answers false', (await cmd(page, 'setPreviewShown', 1)) === false);
  // Leave the shared store as found: nothing in the preview.
  await page.evaluate(() => window.splitManager.toggleFocusedInPreview());
  await sleep(500);
  await ctx.close();
}

// ---- part B: "Last used" as an overlay ---------------------------------------------

const luLook = (page) => page.evaluate(() => {
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const m = window.splitManager;
  const el = m.lastUsedPanel;
  const ae = document.activeElement;
  const base = {
    win: m.focusedUnit.layout?.activeWindowId || '',
    termHasKeys: !!ae && ae.classList.contains('xterm-helper-textarea'),
    walk: m.mruWalkOrder().order.filter((e) => !String(e.id).includes(':')).map((e) => e.id),
  };
  if (!el || !el.isConnected) return { ...base, on: false, tiles: [], order: [] };
  const sr = el.shadowRoot;
  // The shared tile grid (tile-grid-view.js): its pages follow the box's long side.
  const sc = sr.querySelector('.tg-scroller');
  const scr = sc.getBoundingClientRect();
  const axis = el._grid?.axis || 'x';
  const tiles = [...sr.querySelectorAll('.ptile')].map((t) => {
    const r = t.getBoundingClientRect();
    return { id: t.dataset.window, at: Number(t.dataset.at), ...R(r), visible: r.left >= scr.left - 1 && r.right <= scr.right + 1 && r.top >= scr.top - 1 && r.bottom <= scr.bottom + 1 };
  }).sort((a, b) => a.at - b.at);
  const dots = [...sr.querySelectorAll('.tg-dot')].map((d) => { const r = d.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  return {
    ...base, on: true, overlay: el.hasAttribute('overlay'),
    bar: R(sr.querySelector('.bar').getBoundingClientRect()),
    order: el.order, page: el.page, pages: el.pages,
    grid: el._grid ? { cols: el._grid.cols, rows: el._grid.rows } : null,
    tiles, dots, axis, vScroll: axis === 'x' ? sc.scrollHeight > sc.clientHeight + 1 : sc.scrollWidth > sc.clientWidth + 1,
  };
});
async function luUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let l = null;
  while (Date.now() - t0 < ms) {
    l = await luLook(page);
    if (pred(l)) return l;
    await sleep(150);
  }
  return l;
}
const inside = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;

async function partB(browser, label, vp, insets, visit, errors) {
  const T = 44;
  const profile = { ...HOSTED, insets };
  const { ctx, page } = await newPage(browser, { viewport: vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, profile, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const placements = await page.evaluate(() => window.splitManager._placements.map((p) => ({ id: p.id, session: p.session, name: p.name })));
  const byName = (n) => placements.find((p) => p.name === n);
  for (const n of visit) {
    const p = byName(n);
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [p.id, p.session]);
    await sleep(1300);
  }
  await page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());
  const newest = [...visit].reverse().map((n) => byName(n).id);
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello lists lastUsedOverlay and setLastUsed; lastUsedOpen false`,
    hello?.features?.includes('lastUsedOverlay') && hello?.commands?.includes('setLastUsed') && hello?.state?.lastUsedOpen === false,
    JSON.stringify({ f: hello?.features, s: hello?.state }));
  let l = await luLook(page);
  check(`${label}: nothing of it is on the page before`, !l.on);

  const box = { x: insets.left, y: insets.top + T, width: vp.width - insets.left - insets.right, height: vp.height - insets.top - T - insets.bottom };
  const open = async () => {
    const ok = await cmd(page, 'setLastUsed', true);
    const st = await stateUntil(page, (s) => s.lastUsedOpen === true);
    const lk = await luUntil(page, (x) => x.on && x.tiles.length >= 6);
    await sleep(400);
    return { ok, st, l: lk };
  };
  let o = await open();
  l = await luLook(page);
  check(`${label}: setLastUsed(true) answers true and the state says lastUsedOpen true`, o.ok === true && o.st?.lastUsedOpen === true, JSON.stringify(o.st));
  check(`${label}: the overlay fills the box inside the insets under the toolbar row`, l.on && l.overlay && inside(l.bar, box) && inside(box, l.bar),
    JSON.stringify({ bar: l.bar, box }));
  check(`${label}: the tiles are the ⌃⌥L walk's order, the visits newest first`,
    JSON.stringify(l.order) === JSON.stringify(l.walk) && JSON.stringify(l.order.slice(0, newest.length)) === JSON.stringify(newest),
    JSON.stringify({ order: l.order, walk: l.walk, newest }));
  const first = l.tiles.filter((t) => t.visible);
  check(`${label}: six tiles on the first page in a grid, each inside the box and at least 90 px tall`,
    first.length === 6 && first.every((t, i) => t.at === i && t.id === l.order[i] && inside(t, box) && t.height >= 90) && l.grid.cols * l.grid.rows >= 6,
    JSON.stringify({ grid: l.grid, tiles: first.map((t) => [t.id, t.x, t.y, t.width, t.height]) }));
  check(`${label}: nothing scrolls across the pages; one dot per page`, !l.vScroll && l.dots.length === l.pages && l.pages === Math.ceil(l.order.length / 6),
    JSON.stringify({ v: l.vScroll, dots: l.dots.length, pages: l.pages, n: l.order.length }));
  // hostInput: the terminal takes keys without DOM focus; inputTarget says where they go.
  check(`${label}: the keyboard stays in the terminal (inputTarget terminal)`, (await lastState(page))?.inputTarget === 'terminal', JSON.stringify(await lastState(page)));
  await page.screenshot({ path: `/src/screenshots/verify/host-last-used-overlay-${label}.png` });
  if (l.dots.length > 1) {
    await page.touchscreen.tap(Math.round(l.dots[1].x), Math.round(l.dots[1].y));
    const l2 = await luUntil(page, (x) => x.page === 1 && x.tiles.some((t) => t.visible && t.at === 6));
    await page.touchscreen.tap(Math.round(l.dots[0].x), Math.round(l.dots[0].y));
    const l3 = await luUntil(page, (x) => x.page === 0 && x.tiles.some((t) => t.visible && t.at === 0));
    check(`${label}: a dot turns the page and back; the overlay stays`, l2.page === 1 && l3.page === 0 && l3.on, JSON.stringify({ p2: l2.page, p3: l3.page }));
  }
  // A drag along the dots strip pans to the next page and snaps; the overlay stays.
  {
    const cdp = await ctx.newCDPSession(page);
    const st0 = await page.evaluate(() => {
      const r = window.splitManager.lastUsedPanel.shadowRoot.querySelector('.tg-dots').getBoundingClientRect();
      // Near the far end along the strip (under x pages, beside y pages).
      const tall = r.height > r.width;
      // A short overlay draws the compact strip (item 260): 14 px, its dots' targets reaching
      // into the pages; otherwise today's 36.
      const compact = window.splitManager.lastUsedPanel.shadowRoot.querySelector('.tg-host')?.hasAttribute('data-dots-compact') || false;
      return { tall, compact, x: Math.round(tall ? r.left + r.width / 2 : r.left + r.width * 0.8), y: Math.round(tall ? r.top + r.height * 0.8 : r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
    });
    const steps = 12;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: st0.x, y: st0.y }] });
    for (let i = 1; i <= steps; i++) {
      await sleep(40);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [st0.tall ? { x: st0.x, y: Math.round(st0.y - st0.h * 0.7 * i / steps) } : { x: Math.round(st0.x - st0.w * 0.7 * i / steps), y: st0.y }] });
    }
    await sleep(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const l4 = await luUntil(page, (x) => x.page === 1 && x.tiles.some((t) => t.visible && t.at === 6));
    check(`${label}: a drag along the dots strip pans to the next page and snaps; the overlay stays`, l4.page === 1 && l4.on && (st0.tall ? st0.w : st0.h) >= (st0.compact ? 14 : 36),
      JSON.stringify({ page: l4.page, on: l4.on, strip: st0 }));
    await sleep(600);   // past the drag's click guard
    const d0 = l4.dots[0];
    await page.touchscreen.tap(Math.round(d0.x), Math.round(d0.y));
    await luUntil(page, (x) => x.page === 0 && x.tiles.some((t) => t.visible && t.at === 0));
  }
  // A tap on a tile: selects and closes.
  l = await luLook(page);
  const pick = l.tiles.find((t) => t.visible && t.at === 1);
  await page.touchscreen.tap(pick.x + Math.round(pick.width / 2), pick.y + Math.round(pick.height / 3));
  let st = await stateUntil(page, (s) => s.lastUsedOpen === false);
  await sleep(800);
  l = await luLook(page);
  check(`${label}: a tap on a tile selects that window and closes the overlay`, l.win === pick.id && !l.on && st?.lastUsedOpen === false,
    JSON.stringify({ win: l.win, pick: pick.id, on: l.on, s: st?.lastUsedOpen }));
  // Escape.
  await open();
  await page.keyboard.press('Escape');
  st = await stateUntil(page, (s) => s.lastUsedOpen === false);
  check(`${label}: Escape closes it (state false)`, !(await luLook(page)).on && st?.lastUsedOpen === false, JSON.stringify(st));
  // A tap on the scrim, over the toolbar row.
  await open();
  const w0 = (await luLook(page)).win;
  await page.touchscreen.tap(Math.round(vp.width / 2), insets.top + 20);
  st = await stateUntil(page, (s) => s.lastUsedOpen === false);
  check(`${label}: a tap on the scrim closes it and picks nothing`, !(await luLook(page)).on && st?.lastUsedOpen === false && (await luLook(page)).win === w0, JSON.stringify(st));
  // setLastUsed(false), and bad arguments.
  await open();
  check(`${label}: setLastUsed(false) closes it`, (await cmd(page, 'setLastUsed', false)) === true && (await stateUntil(page, (s) => s.lastUsedOpen === false))?.lastUsedOpen === false
    && !(await luLook(page)).on);
  check(`${label}: a bad argument answers false`, (await cmd(page, 'setLastUsed', 'yes')) === false && (await cmd(page, 'setLastUsed')) === false);
  if (label === 'flat') {
    await open();
    await page.evaluate((p) => window.tmuxToGoHost.setProfile(p), { ...profile, panelRegion: { x: 438, y: 0, width: 429, height: 669 }, hinge: { x: 428, y: 0, width: 10, height: 669 } });
    st = await stateUntil(page, (s) => s.lastUsedOpen === false && s.panel === 'none');
    check(`${label}: a panel region coming closes it; in the region setLastUsed answers false`,
      st?.lastUsedOpen === false && st?.panel === 'none' && !(await luLook(page)).on && (await cmd(page, 'setLastUsed', true)) === false,
      JSON.stringify(st));
  }
  await ctx.close();
}

// ---- part C: the tray's view buttons hosted -------------------------------------------

async function partC(browser, errors) {
  const vp = { width: 382, height: 678 };
  const prof = { ...HOSTED, hostControls: ['pinned', 'expose', ...HOSTED.hostControls] };
  const { ctx, page } = await newPage(browser, { viewport: vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, prof, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.evaluate(() => { window.__marker = 'no-reload'; });
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check('C: hello lists viewControls and echoes hostControls in table order',
    hello?.features?.includes('viewControls') && JSON.stringify(hello?.profile?.hostControls) === JSON.stringify(['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned']),
    JSON.stringify({ f: hello?.features, c: hello?.profile?.hostControls }));
  await page.evaluate(() => window.splitManager.toggleFocusedInPreview());
  await stateUntil(page, (st) => st.previewCount === 1);
  const tray = () => page.evaluate(() => {
    const sr = document.querySelector('tmuxtogo-toolbar').shadowRoot;
    const vis = (sel) => { const el = sr.querySelector(sel); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    return {
      expose: vis('button[aria-label="Exposé — all windows"]'),
      shown: vis('button[aria-label="Show or hide pinned windows"]'),
      marker: window.__marker,
    };
  });
  await cmd(page, 'toggleTools');
  await stateUntil(page, (st) => st.toolsOpen === true);
  await sleep(500);
  let t = await tray();
  check('C: hosted: the tray has no Exposé button and no show/hide-Pinned toggle', !t.expose && !t.shown, JSON.stringify(t));
  await cmd(page, 'toggleTools');
  await setProfile(page, HOSTED);
  await sleep(500);
  await cmd(page, 'toggleTools');
  await stateUntil(page, (st) => st.toolsOpen === true);
  await sleep(500);
  t = await tray();
  check('C: without them both are back, no reload', t.expose && t.shown && t.marker === 'no-reload', JSON.stringify(t));
  await cmd(page, 'toggleTools');
  await page.evaluate(() => window.splitManager.toggleFocusedInPreview());
  await sleep(500);
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  try { tmux('select-window', '-t', 'dev:0'); } catch (e) { /* the harness session */ }
  await partA(browser, errors);
  await partC(browser, errors);
  await partB(browser, 'phone', { width: 382, height: 678 }, Z, ['server', 'build', 'editor', 'tests'], errors);
  await partB(browser, 'flat', { width: 867, height: 669 }, { top: 10, right: 0, bottom: 21, left: 0 }, ['tests', 'editor', 'server', 'build'], errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

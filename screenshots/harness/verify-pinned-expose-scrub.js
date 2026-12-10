// Verification driver: a hold on a Pinned tile's BODY scrubs (never turns into the
// platform's drag-and-drop; only the grip drags), and Exposé's scrub turns its page
// at the edge (the tile grid's edge step). Real touches through Chrome's input pipeline
// (CDP Input.dispatchTouchEvent). Run exactly like run.sh does, with
// DRIVER=verify-pinned-expose-scrub.js.
//
//   pinned (panel region 669 wide, and the docked bottom bar):
//     1. finger down on A, held 1.6 s (past any long-press), slide across B then C: the
//        region previews B, then C; no dragstart fired, the tile was not draggable while
//        the finger was down (and is again after); lifting switches nothing;
//     2. a drag from the GRIP still reorders the bar (A ends up after C).
//   expose (panel region, ten more windows so it has more than one page):
//     3. hold on the last tile of the shown page, slide to the end of the flow and keep
//        the finger there: exactly one page turns (the tile grid's edge step) and a tile
//        of the next page is the one previewed; lifting picks nothing.
// BREAK=drag serves pip-overlay.js with the tile left draggable during a touch (step 1
// must fail); BREAK=edge serves tile-grid-view.js with no edge step (step 3 fails).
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
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const BREAKS = {
  drag: ['/js/components/pip-overlay.js', [['if (dragTile) dragTile.draggable = false;', '']]],
  edge: ['/js/tile-grid-view.js', [['if (!p || p.paging || !p.g.edgeAxis) return;', 'return;']]],
};
async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  const br = BREAKS[process.env.BREAK];
  if (br) {
    await ctx.route(`**${br[0]}`, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of br[1]) { if (!body.includes(a)) console.log(`BREAK: did not apply: ${a}`); body = body.replace(a, b); }
      await route.fulfill({ response: res, body });
    });
  }
  if (profile !== undefined) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => { window.__drags = 0; window.__commits = []; });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return { ctx, page };
}
async function down(cdp, p) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }); }
async function slide(cdp, from, to, steps = 10) {
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(from.x + (to.x - from.x) * i / steps), y: Math.round(from.y + (to.y - from.y) * i / steps) }] });
    await sleep(16);
  }
}
async function up(cdp) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
async function until(fn, ms = 4000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v && v.ok !== false) return v; await sleep(100); }
  return v;
}

// ---- pinned ----
const pinLook = (page) => page.evaluate(() => {
  const m = window.splitManager, u = m.focusedUnit, sr = m.pip.shadowRoot;
  return {
    previewing: m.hover._active?.windowId || '', held: !!m.hover.activeUnit && m.hover.activeUnit === u,
    win: u.layout?.activeWindowId || '', drags: window.__drags,
    draggable: [...sr.querySelectorAll('.ptile')].map((t) => t.draggable),
    order: m.pip.windowIds(),
  };
});
const tileAt = (page, id, sel = '') => page.evaluate(([id, sel]) => {
  const t = window.splitManager.pip.shadowRoot.querySelector(`.ptile[data-window="${id}"]`);
  const el = sel ? t?.querySelector(sel) : t;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, [id, sel]);
async function pinSetup(page, inRegion) {
  const r = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    const others = (l?.windows || []).filter((w) => w.id !== l.activeWindowId).slice(0, 3);
    for (const w of others) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    const s = m.pip.shadowRoot;
    s.addEventListener('dragstart', () => { window.__drags++; }, true);
    return { home: l.activeWindowId, ids: others.map((w) => w.id) };
  });
  if (!inRegion) await page.evaluate(() => { const p = window.splitManager.pip; p.setHidden(false); p.setEdge('bottom'); });
  await sleep(1500);
  return r;
}
async function holdScrub(page, ctx, label, inRegion) {
  const cdp = await ctx.newCDPSession(page);
  const { home, ids } = await pinSetup(page, inRegion);
  const [A, B, C] = ids;
  check(`${label}: three pinned windows`, ids.length === 3, JSON.stringify(ids));
  const pa = await tileAt(page, A), pb = await tileAt(page, B), pc = await tileAt(page, C);
  // Hold on A's body (the frame, not the grip at the label's start) for 1.6 s.
  const body = await tileAt(page, A, '.pframe');
  await down(cdp, body || pa);
  await sleep(1600);
  let s = await pinLook(page);
  check(`${label}: held 1.6 s on A's body — A previews, the tile is not draggable, no drag started`,
    s.previewing === A && s.held && s.draggable[0] === false && s.drags === 0, JSON.stringify(s));
  await slide(cdp, body || pa, pb);
  s = await until(async () => { const x = await pinLook(page); x.ok = x.previewing === B; return x; });
  check(`${label}: slide to B — B previews, still no drag`, s.previewing === B && s.drags === 0, JSON.stringify(s));
  await slide(cdp, pb, pc);
  s = await until(async () => { const x = await pinLook(page); x.ok = x.previewing === C; return x; });
  check(`${label}: slide to C — C previews, still no drag`, s.previewing === C && s.drags === 0, JSON.stringify(s));
  await up(cdp);
  await sleep(1200);
  s = await pinLook(page);
  check(`${label}: lift — preview ends, no window switch, tiles draggable again, order unchanged`,
    !s.held && !s.previewing && s.win === home && s.draggable.every(Boolean) && JSON.stringify(s.order) === JSON.stringify(ids), JSON.stringify(s));
  return { ids, home };
}
async function gripDrag(page, ctx, ids) {
  const cdp = await ctx.newCDPSession(page);
  const [A, , C] = ids;
  const g = await tileAt(page, A, '.ttg-grip');
  const pc = await tileAt(page, C);
  check('bar: the tile shows a grip', !!g && g.x > 0, JSON.stringify(g));
  if (!g) return;
  await down(cdp, g);
  await sleep(100);
  await slide(cdp, g, { x: pc.x + 40, y: g.y }, 20);
  await sleep(200);
  await up(cdp);
  await sleep(800);
  const s = await pinLook(page);
  check('bar: a drag from the grip still reorders (A moved off the front)', s.order[0] !== A && s.order.includes(A), JSON.stringify(s.order));
}

// ---- expose ----
// Exposé is pages of the shared tile grid (tile-grid-view.js): a finger held at the end of the
// flow turns ONE page (the item-222 rule, tile-grid.js EdgeStep), and the tile under it on the
// new page is the one previewed.
async function exposePart(browser, errors) {
  for (let i = 0; i < 10; i++) { try { tmux('new-window', '-d', '-t', 'dev:', '-n', `edge${i}`); } catch (e) { /* ignore */ } }
  const profile = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true,
    insets: { top: 82, right: 0, bottom: 34, left: 0 },
    panelRegion: { x: 0, y: 496, width: 585, height: 421 }, hinge: { x: 0, y: 455, width: 669, height: 40 } };
  const { ctx, page } = await newPage(browser, { viewport: { width: 669, height: 951 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, profile, errors);
  const cdp = await ctx.newCDPSession(page);
  await page.evaluate(() => window.tmuxToGoHost?.command('showPanel', 'expose'));
  await sleep(2500);
  const read = () => page.evaluate(() => {
    const m = window.splitManager, ex = m.expose, host = ex.shadowRoot.querySelector('.grid .tg-host');
    const sc = host?.querySelector('.tg-scroller');
    if (!sc) return { ok: false };
    const ax = host.dataset.flow === 'x' ? 'x' : 'y';
    const gr = sc.getBoundingClientRect();
    const extent = ax === 'x' ? sc.clientWidth : sc.clientHeight;
    const pos = ax === 'x' ? sc.scrollLeft : sc.scrollTop;
    const tiles = [...sc.querySelectorAll('.tg-cell .tile')].filter((t) => t.dataset.window.startsWith('@'));
    const wholly = (t) => { const r = t.getBoundingClientRect(); return r.top >= gr.top - 1 && r.bottom <= gr.bottom + 1 && r.left >= gr.left - 1 && r.right <= gr.right + 1; };
    return { ok: true, region: ex.region, compact: ex.hasAttribute('compact-tiles'), axis: ax, extent, pos,
      pages: Math.round((ax === 'x' ? sc.scrollWidth : sc.scrollHeight) / Math.max(1, extent)),
      box: { left: gr.left, top: gr.top, right: gr.right, bottom: gr.bottom }, n: tiles.length,
      home: m.focusedUnit.layout.activeWindowId,
      visible: tiles.filter(wholly).map((t) => t.dataset.window),
      previewing: m.hover._active?.windowId || m.hover.windowId || '',
      ringed: [...sc.querySelectorAll('.tg-over > .tile')].map((t) => t.dataset.window) };
  });
  const info = await read();
  check('expose: in the panel region, compact tiles, and more than one page', info.ok && info.region && info.compact && info.pages >= 2 && info.pos === 0, JSON.stringify(info));
  if (!info.ok) { await ctx.close(); return; }
  // The tile last on the shown page; the finger slides from it to the end of the flow.
  const startTile = await page.evaluate((vis) => {
    const sc = window.splitManager.expose.shadowRoot.querySelector('.grid .tg-scroller');
    const t = sc.querySelector(`.tile[data-window="${vis[vis.length - 1]}"]`);
    const r = t.getBoundingClientRect();
    return { id: t.dataset.window, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, info.visible);
  const end = info.axis === 'x' ? { x: Math.round(info.box.right - 6), y: startTile.y } : { x: startTile.x, y: Math.round(info.box.bottom - 6) };
  await down(cdp, startTile);
  await sleep(600);
  await slide(cdp, startTile, end, 8);
  // Keep the finger there, noting every window previewed (or ringed) on the way.
  const seen = new Set();
  let s = null;
  for (let i = 0; i < 25; i++) {
    s = await read();
    if (s.previewing) seen.add(s.previewing);
    for (const r of s.ringed) seen.add(r);
    await sleep(100);
  }
  s.seen = [...seen];
  check('expose: finger held at the end of the flow — exactly one page turned (no continuous scroll)', Math.abs(s.pos - info.extent) <= 2, JSON.stringify({ pos: s.pos, extent: info.extent, axis: info.axis }));
  check('expose: …and a tile from the next page is the one previewed', s.seen.some((id) => !info.visible.includes(id)), JSON.stringify({ seen: s.seen, visible: info.visible }));
  await up(cdp);
  await sleep(1200);
  const e = await page.evaluate(() => ({ win: window.splitManager.focusedUnit.layout.activeWindowId, held: !!window.splitManager.hover.activeUnit }));
  check('expose: lifting picks nothing', e.win === info.home && !e.held, JSON.stringify(e));
  await ctx.close();
  for (let i = 0; i < 10; i++) { try { tmux('kill-window', '-t', `dev:edge${i}`); } catch (e2) { /* ignore */ } }
}

async function main() {
  const browser = await chromium.launch();
  const errors = [];
  {
    const profile = { toolbar: 'full', hostControls: [], insets: Z, panelRegion: { x: 0, y: 560, width: 669, height: 540 }, hinge: { x: 0, y: 550, width: 669, height: 10 } };
    const { ctx, page } = await newPage(browser, { viewport: { width: 669, height: 1100 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, profile, errors);
    await page.evaluate(() => window.tmuxToGoHost?.command('showPanel', 'preview'));
    await sleep(800);
    await holdScrub(page, ctx, 'region', true);
    await ctx.close();
  }
  {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, undefined, errors);
    await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
    await sleep(500);
    const { ids } = await holdScrub(page, ctx, 'bar', false);
    await gripDrag(page, ctx, ids);
    await ctx.close();
  }
  await exposePart(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

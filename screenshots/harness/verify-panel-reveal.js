// Verification driver: the panel reveals the current terminal's entry (worklist item 218).
// A phone-width panel region (a portrait split, the panel on the lower half) with 18
// windows in the session; for each panel (Windows list, Exposé, Work Queue, Pinned, Last
// used) the host steps through the windows with the arrow command (windowSwipe) in the
// panel's own order, and after every step the current terminal's entry must lie inside
// the panel's visible rectangle (every scrolling ancestor, and the region).
//
//   DRIVER=verify-panel-reveal.js           the checks
//   DRIVER=verify-panel-reveal.js BREAK=1   the page's reveal hook is cut out: must FAIL.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const N = 18;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function waitFor(fn, ms = 5000, step = 100) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(step); }
  return v;
}

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const REGION = { x: 0, y: 420, width: 390, height: 380 };
const PROFILE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z, sidebar: 'floating', twoFingerSwipe: true,
  toolbarPlace: 'terminals', panelRegion: REGION, hinge: { x: 0, y: 410, width: 390, height: 10 } };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

let page, rev = 0;
const cmd = (name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const view = (swipeOrder) => page.evaluate((v) => window.tmuxToGoHost.view(v), { rev: ++rev, swipeOrder });
const activeId = () => page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId || '');

// Where the current entry is, against the panel's visible rectangle: [entry rect, visible
// rect (the region cut by every clipping ancestor, shadow roots crossed)] or null.
const entryRect = (panel) => page.evaluate(([p, region]) => {
  const m = window.splitManager;
  const id = m.focusedUnit.layout.activeWindowId;
  let el = null;
  if (p === 'windows') el = m.sidebar.renderRoot.querySelector('.window-tab.active');
  else if (p === 'expose' || p === 'workQueue') {
    const ex = m.expose; const key = ex._focusedPlacementKey();
    el = ex._tiles.find((r) => r.key === key)?.tileEl || null;
  } else if (p === 'preview') el = m.pip._tileEl(id);
  else if (p === 'lastUsed') el = m.lastUsedPanel._tileEl(id);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  let v = { l: region.x, t: region.y, r: region.x + region.width, b: region.y + region.height };
  for (let n = el.parentNode || el.getRootNode().host; n; n = n.parentNode || n.host) {
    if (n.nodeType !== 1) continue;
    const cs = getComputedStyle(n);
    if ([cs.overflowX, cs.overflowY].every((o) => o === 'visible')) continue;
    const b = n.getBoundingClientRect();
    if (cs.overflowX !== 'visible') { v.l = Math.max(v.l, b.left); v.r = Math.min(v.r, b.right); }
    if (cs.overflowY !== 'visible') { v.t = Math.max(v.t, b.top); v.b = Math.min(v.b, b.bottom); }
  }
  return { r: [r.left, r.top, r.right, r.bottom].map(Math.round), v: [v.l, v.t, v.r, v.b].map(Math.round) };
}, [panel, REGION]);
const inside = (e) => !!e && e.r[0] >= e.v[0] - 2 && e.r[2] <= e.v[2] + 2 && e.r[1] >= e.v[1] - 2 && e.r[3] <= e.v[3] + 2;

async function main() {
  for (let i = 0; i < N; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `rv${String(i).padStart(2, '0')}`); } catch (e) { /* exists */ } }
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, httpCredentials: { username: 'wt', password: 'wt' } });
  await ctx.addInitScript(fakeHost, PROFILE);
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await waitFor(() => page.evaluate(() => window.splitManager?.focusedUnit?.layout?.windows?.length >= 20), 20000);
  await sleep(1500);
  if (BREAK) await page.evaluate(() => { window.splitManager._revealCurrentIfMoved = () => {}; });
  const first = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows[0].id);
  const goFirst = async () => { await page.evaluate((i) => window.splitManager.goToWindow(i), first); await waitFor(async () => (await activeId()) === first, 4000); await sleep(400); };

  // Pin every window for Pinned.
  await goFirst();
  const ids = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => w.id));
  for (const id of ids) {
    await page.evaluate((i) => window.splitManager.goToWindow(i), id);
    await sleep(120);
    await page.evaluate(() => { const m = window.splitManager; if (!m.pip.pinnedOrder().some((p) => p.id === m.focusedUnit.layout.activeWindowId)) m.toggleFocusedInPreview(); });
  }

  const PANELS = [['windows', 'windows'], ['expose', 'expose'], ['workQueue', 'workQueue'], ['preview', 'pinned'], ['lastUsed', 'lastUsed']];
  for (const [panel, order] of PANELS) {
    await goFirst();
    await cmd('swipeRunEnd');
    if (panel === 'workQueue') await cmd('setWorkQueue', true); else await cmd('showPanel', panel);
    await sleep(1500);
    await view(order);
    if (panel === 'lastUsed') for (const id of ids) { await page.evaluate((i) => window.splitManager.goToWindow(i), id); await sleep(80); }
    if (panel === 'lastUsed') await goFirst();
    let bad = [], steps = 0;
    const start = await activeId();
    for (let i = 0; i < ids.length - 1; i++) {
      const before = await activeId();
      await cmd('windowSwipe', { dir: 'next' });
      if (!(await waitFor(async () => (await activeId()) !== before, 4000))) break;
      steps++;
      let e = null;
      const ok = await waitFor(async () => { e = await entryRect(panel); return inside(e); }, 2500, 150);
      if (!ok) bad.push(`#${i + 1} ${JSON.stringify(e)}`);
    }
    check(`${panel}: after each of ${steps} steps the current entry is inside the visible panel`, steps >= 10 && bad.length === 0, bad.slice(0, 2).join(' | '));
    await cmd('swipeRunEnd');
  }
  await browser.close();
  for (let i = 0; i < N; i++) { try { tmux('kill-window', '-t', `dev:rv${String(i).padStart(2, '0')}`); } catch (e) { /* gone */ } }
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.log('FAIL  driver crashed:', e.stack || e.message); process.exit(2); });

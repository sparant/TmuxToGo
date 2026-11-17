// Verification driver: the overlays a host drives outside a panel region, through the
// host bridge (resources/js/host-bridge.js), the way the iPhone app's one multipurpose
// toggle button drives them.
//
// A fake native host (window.webkit.messageHandlers.webtmuxHost, recording every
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
//     the window), a tap on the backdrop;
//   • setPreviewShown(true) with nothing pinned answers false and changes nothing
//     (previewCount 0); with a window pinned, setPreviewShown(false) hides the preview
//     (previewHidden true, nothing drawn) and setPreviewShown(true) shows it again.
// BREAK=overlay serves host-bridge.js with exposeOpen not read from Exposé (always
// false): part A's state checks must then fail. (The push itself has two routes on the
// real page — the bridge's listener for webtmux-expose-open and the toolbar re-render
// every settings-capable page schedules a check on — so cutting one fails nothing.)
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
  window.webkit = { messageHandlers: { webtmuxHost: {
    postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__webtmuxHostInit = { v: 1, profile };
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
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.webtmuxHost?.command(n, a), [name, args]);

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (process.env.BREAK === 'overlay') {
    await ctx.route('**/js/host-bridge.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('exposeOpen: !!manager?.expose?.open,', 'exposeOpen: false,');
      await route.fulfill({ response: res, body });
    });
  }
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
  let s = await stateUntil(page, (st) => st.exposeOpen === true);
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

  // Closed in the page: a tap on the backdrop (its padding, under the grid).
  await cmd(page, 'setExpose', true);
  await stateUntil(page, (st) => st.exposeOpen === true);
  await sleep(600);
  await page.touchscreen.tap(Math.round(vp.width / 2), vp.height - 6);
  s = await stateUntil(page, (st) => st.exposeOpen === false);
  check('A: a tap on the backdrop closes Exposé and pushes exposeOpen false', !(await exposeLook(page)).open && s?.exposeOpen === false, JSON.stringify(s));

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

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  try { tmux('select-window', '-t', 'dev:0'); } catch (e) { /* the harness session */ }
  await partA(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

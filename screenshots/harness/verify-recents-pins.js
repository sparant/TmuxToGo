// Verification driver: the recents strip leaves out only the pinned windows that are ON
// SCREEN (pins-visible.js).
//
// The report (iPhone app, 2026-11-17): "in the iphone app, there are many times where
// the pins are not visible, and the recents bar doesn't have the entries … only when
// pins are visible on screen … should the recents bar omit the pins."
//
// Pinned window P (and Q) visited, so each has a recents entry; then, checking the
// strip's tabs (toolbar.recent) within 700 ms of each change, no input in between:
//   • hosted closed (panelFull): the full-screen grid closed — P has its tab; the grid
//     opened — P's tab stands down; closed again — back;
//   • hosted split (a panel region): the region showing Pinned — P omitted; switched to
//     Windows — P back; to Last used — still there; back to Pinned — omitted;
//   • desktop (the bar beside the terminal): P omitted (unchanged); "Hide pinned
//     windows" — P back; shown again — omitted; P floated in a corner box — still
//     omitted (its box is on screen); an unpinned window keeps its tab throughout;
//   • the strip's other tabs keep their order through all of it.
// BREAK=1 serves split-manager.js asking the old question (is the preview drawn):
// the split checks must fail (a parked preview counted as drawn). The closed phone's
// full-screen grid was already counted only while open.
// Run exactly like run.sh does, with DRIVER=verify-recents-pins.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const base = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z };
const fakeHost = (profile) => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

async function newPage(browser, vp, profile, touch = true) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: vp[0], height: vp[1] }, isMobile: touch, hasTouch: touch });
  if (BREAK) {
    await ctx.route('**/js/split-manager.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = 'return new Set((pip?.visibleWindowIds ? pip.visibleWindowIds() : pip?.windowIds?.()) || []);';
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.replace(a, 'return new Set(pip?.windowIds?.() || []);');
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, errors };
}
const tabs = (page) => page.evaluate(() => window.splitManager.toolbar.recent.map((w) => w.id));
// Wait (≤ 700 ms) for P to be in or out of the strip; returns the strip.
async function expect(page, id, present, ms = 700) {
  const t0 = Date.now();
  let t;
  while (Date.now() - t0 < ms) {
    t = await tabs(page);
    if (t.includes(id) === present) return { ok: true, t, ms: Date.now() - t0 };
    await sleep(25);
  }
  return { ok: false, t, ms: -1 };
}
// The strip's tabs other than the pinned ones, in order.
const others = (t, pinned) => t.filter((x) => !pinned.includes(x)).join(',');

async function setup(page) {
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
  const [H, P, Q, U] = wins;
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id); m.setRecentsMax(5); });
  for (const id of [U, Q, P, H]) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(700); }
  await page.evaluate(([p, q]) => { const m = window.splitManager; m.pip.addWindow(p, {}); m.pip.addWindow(q, {}); }, [P, Q]);
  await sleep(900);
  return { H, P, Q, U };
}

async function closedPart(browser) {
  const L = 'hosted closed (full-screen grid)';
  const { ctx, page, errors } = await newPage(browser, [382, 678], { ...base, sidebar: 'floating', panelFull: true });
  const { P, Q, U } = await setup(page);
  let r = await expect(page, P, true);
  check(`${L}: the grid closed — the pinned window keeps its tab`, r.ok && r.t.includes(Q) && r.t.includes(U), JSON.stringify(r));
  const o0 = others(r.t, [P, Q]);
  await page.evaluate(() => window.tmuxToGoHost.command('setPreviewShown', true));
  r = await expect(page, P, false);
  check(`${L}: the grid opened — its windows' tabs stand down (within 700 ms)`, r.ok && !r.t.includes(Q), JSON.stringify(r));
  await page.evaluate(() => window.tmuxToGoHost.command('setPreviewShown', false));
  r = await expect(page, P, true);
  check(`${L}: the grid closed again — back, the other tabs in the same order`, r.ok && others(r.t, [P, Q]) === o0, JSON.stringify({ r, o0 }));
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function splitPart(browser) {
  const L = 'hosted split (panel region)';
  const { ctx, page, errors } = await newPage(browser, [734, 900], { ...base,
    panelRegion: { x: 0, y: 470, width: 734, height: 430 }, hinge: { x: 0, y: 450, width: 734, height: 20 } });
  const { P, U } = await setup(page);
  const panel = (p) => page.evaluate((p) => window.tmuxToGoHost.command('showPanel', p), p);
  await panel('preview');
  let r = await expect(page, P, false);
  check(`${L}: the region showing Pinned — the pinned window's tab stands down`, r.ok && r.t.includes(U), JSON.stringify(r));
  await panel('sidebar');
  r = await expect(page, P, true);
  check(`${L}: the region switched to Windows — the pinned window's tab is back (within 700 ms)`, r.ok, JSON.stringify(r));
  await panel('lastUsed');
  r = await expect(page, P, true);
  check(`${L}: switched to Last used — still there`, r.ok, JSON.stringify(r));
  await panel('none');
  r = await expect(page, P, true);
  check(`${L}: the region showing nothing — still there`, r.ok, JSON.stringify(r));
  await panel('preview');
  r = await expect(page, P, false);
  check(`${L}: back to Pinned — stands down again`, r.ok, JSON.stringify(r));
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function desktopPart(browser) {
  const L = 'desktop (the bar beside the terminal)';
  const { ctx, page, errors } = await newPage(browser, [1280, 800], null, false);
  const { P, Q, U } = await setup(page);
  await page.evaluate(() => window.splitManager.pip.setHidden?.(false));
  let r = await expect(page, P, false);
  check(`${L}: pinned windows omitted from the strip while the bar shows them (unchanged)`, r.ok && !r.t.includes(Q) && r.t.includes(U), JSON.stringify(r));
  await page.evaluate(() => window.splitManager.pip.setHidden(true));
  r = await expect(page, P, true);
  check(`${L}: "Hide pinned windows" — their tabs come back`, r.ok && r.t.includes(Q), JSON.stringify(r));
  await page.evaluate(() => window.splitManager.pip.setHidden(false));
  r = await expect(page, P, false);
  check(`${L}: shown again — they stand down`, r.ok, JSON.stringify(r));
  await page.evaluate((p) => window.splitManager.pip.setSlot(p, 'tr'), P);
  await sleep(700);
  const t = await tabs(page);
  const corner = await page.evaluate((p) => window.splitManager.pip.slotOf(p), P);
  check(`${L}: floated in a corner box — that window still stands down (its box is on screen), an unpinned one keeps its tab`, corner === 'tr' && !t.includes(P) && t.includes(U), JSON.stringify({ t, corner }));
  await page.evaluate((p) => window.splitManager.pip.setSlot(p, 'bar'), P);
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await closedPart(browser);
    await splitPart(browser);
    await desktopPart(browser);
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

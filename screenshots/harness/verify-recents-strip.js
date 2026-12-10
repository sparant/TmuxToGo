// Verification driver: the recents track under the system's side strip (worklist item 118).
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, installed before the page
// loads) with the iPhone app's closed-portrait profile, the strip being the host's reserved
// vertical bar: insets.right = 84 (everything stays inside the safe width) and
// barStrip { side: 'right', width: 84 }. Touch, 466 px wide (382 px safe + the 84 px strip):
//
//   • the recents track reaches the screen edge, and the terminal's edge is where it was
//     with no barStrip (the same insets);
//   • with six windows visited, the track scrolled to its end: the last tab is clear of the
//     strip (its right edge at or inside the safe edge) and a tap on it is handled
//     (it switches to that window);
//   • the left side mirrors: the track reaches x = 0, and the first tab starts clear of the
//     strip;
//   • a row that does not meet the strip (a half of a side-by-side split that ends at the
//     hinge) does not extend, while the half that touches the strip does;
//   • a blocked rectangle over the strip in the toolbar row cuts the extension short;
//   • no barStrip (and a plain desktop browser with no host): no strip attributes or
//     variables, the track is exactly what it was.
//
// BREAK=bridge serves host-bridge.js ignoring barStrip: every strip check must fail.
// BREAK=track serves toolbar.js with the track never extended: the reach and clear checks
// must fail. Run exactly like run.sh does, with DRIVER=verify-recents-strip.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const STRIP = 84;
const RIGHT = { toolbar: 'recents', hostControls: ALL, sidebar: 'floating', hostInput: true, insets: { ...Z, right: STRIP }, panelRegion: null, hinge: null, barStrip: { side: 'right', width: STRIP } };
const LEFT = { ...RIGHT, insets: { ...Z, left: STRIP }, barStrip: { side: 'left', width: STRIP } };
const NONE = { ...RIGHT, barStrip: undefined };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

const CUTS = {
  bridge: ['**/js/host-bridge.js', [['if (strip) out.barStrip = strip;', '']]],
  track: ['**/js/components/toolbar.js', [['    const side = t?.side || \'\';', '    t = null; const side = \'\';']]],
};

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  const cut = CUTS[process.env.BREAK];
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
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

const look = (page) => page.evaluate(() => {
  const m = window.splitManager, tb = m.toolbar, rr = tb.shadowRoot;
  const tabs = rr.querySelector('.tabs');
  const box = tabs.getBoundingClientRect();
  const host = tb.getBoundingClientRect();
  const els = [...rr.querySelectorAll('.rtab:not(.spare)')];
  const rects = els.map((e) => e.querySelector('.tab').getBoundingClientRect());
  const app = document.querySelector('#app')?.getBoundingClientRect();
  const root = document.documentElement;
  return {
    cur: m.focusedUnit?.layout?.activeWindowId || null,
    ids: tb.recent.map((e) => e.id),
    attrs: [tb.hasAttribute('strip-left'), tb.hasAttribute('strip-right')],
    stripX: tb.style.getPropertyValue('--ttg-strip-x'),
    rootVars: [root.style.getPropertyValue('--ttg-host-strip-left'), root.style.getPropertyValue('--ttg-host-strip-right')],
    vw: window.innerWidth,
    box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
    host: { left: host.left, right: host.right, top: host.top, bottom: host.bottom },
    tabs: rects.map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })),
    appRight: app ? app.right : null,
    appLeft: app ? app.left : null,
    scrollLeft: Math.round(tabs.scrollLeft), scrollW: tabs.scrollWidth, client: tabs.clientWidth,
  };
});

async function visit(page, ids) {
  for (const [id, session] of ids) {
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [id, session]);
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      if ((await page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId)) === id) break;
    }
    await sleep(500);
  }
}
async function touchTap(cdp, at, ms = 50) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function cleanReload(page) {
  await page.evaluate(() => {
    const m = window.splitManager;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    m.clearRecents();
    m.setRecentsMax(5);
    m.toolbar._setRecentsMax?.(5);
  });
  await sleep(1200);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3500);
}
const settle = async (page) => { await page.evaluate(() => window.splitManager.toolbar.updateComplete); await sleep(500); };
async function boot(browser, profile, vp, errors) {
  const r = await newPage(browser, { viewport: vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, profile, errors);
  await r.page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await cleanReload(r.page);
  await settle(r.page);
  return r;
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const VP = { width: STRIP + 382, height: 678 };

  // ---- baseline: the same insets and no barStrip -------------------------------------
  const base = await boot(browser, NONE, VP, errors);
  const B = await look(base.page);
  check('no barStrip: no strip attributes or variables, and the track stops at the row (8px padding)',
    !B.attrs[0] && !B.attrs[1] && B.stripX === '' && B.rootVars.every((v) => v === '') && Math.abs(B.box.right - (B.host.right - 8)) <= 1,
    JSON.stringify({ attrs: B.attrs, x: B.stripX, vars: B.rootVars, tabsRight: B.box.right, hostRight: B.host.right }));
  await base.ctx.close();

  // ---- right strip ------------------------------------------------------------------
  const { ctx, page } = await boot(browser, RIGHT, VP, errors);
  const wins = await page.evaluate(() => (window.splitManager._placements || []).map((p) => [p.id, p.session]));
  const first = (await look(page)).cur;
  await visit(page, wins.filter(([id]) => id !== first).slice(0, 6));
  await settle(page);
  let L = await look(page);
  check('right strip: the root carries the strip width, and the row meets it',
    L.rootVars[1] === `${STRIP}px` && L.rootVars[0] === '0px' && L.attrs[1] && !L.attrs[0] && L.stripX === `${STRIP}px`, JSON.stringify(L));
  check('right strip: the recents track reaches the screen edge', Math.abs(L.box.right - L.vw) <= 1, `track right ${L.box.right}, screen ${L.vw}`);
  check('right strip: the terminal area ends where it did with no strip (the safe edge)',
    B.appRight !== null && Math.abs(L.appRight - B.appRight) <= 1 && Math.abs(L.appRight - (L.vw - STRIP)) <= 1, `app right ${L.appRight}, baseline ${B.appRight}`);
  check('right strip: the row itself still ends at the safe edge (only the track runs on)', Math.abs(L.host.right - (L.vw - STRIP)) <= 1, `row right ${L.host.right}`);
  check('right strip: the track overflows (every tab drawn, scrolled)', L.scrollW > L.client, `${L.scrollW} > ${L.client}`);

  await page.evaluate(() => { const t = window.splitManager.toolbar.shadowRoot.querySelector('.tabs'); t.scrollLeft = t.scrollWidth; });
  await sleep(400);
  L = await look(page);
  const lastTab = L.tabs[L.tabs.length - 1];
  check('right strip: scrolled to the end, the last tab is clear of the strip', lastTab.right <= L.vw - STRIP + 1, `last tab right ${lastTab.right}, safe edge ${L.vw - STRIP}`);
  const cdp = await ctx.newCDPSession(page);
  const target = await page.evaluate(() => {
    const m = window.splitManager, rr = m.toolbar.shadowRoot;
    const els = [...rr.querySelectorAll('.rtab:not(.spare)')];
    const i = els.length - 1;
    const r = els[i].querySelector('.tab').getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), id: m.toolbar.recent[i].id, active: m.toolbar.recent[i].active };
  });
  await touchTap(cdp, { x: target.x, y: target.y });
  let cur = null;
  for (let i = 0; i < 30; i++) { await sleep(150); cur = (await look(page)).cur; if (cur === target.id) break; }
  check('right strip: a tap on the last tab is handled (it switches to its window)', !target.active && cur === target.id, JSON.stringify({ target, cur }));
  await ctx.close();

  // ---- left strip -------------------------------------------------------------------
  const left = await boot(browser, LEFT, VP, errors);
  await visit(left.page, wins.filter(([id]) => id !== first).slice(0, 3));
  await settle(left.page);
  await left.page.evaluate(() => { window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft = 0; });
  await sleep(300);
  const LL = await look(left.page);
  check('left strip: the track reaches x = 0 and the row starts at the safe edge',
    LL.attrs[0] && !LL.attrs[1] && Math.abs(LL.box.left) <= 1 && Math.abs(LL.host.left - STRIP) <= 1, JSON.stringify({ attrs: LL.attrs, box: LL.box.left, host: LL.host.left }));
  check('left strip: the first tab starts clear of the strip', LL.tabs[0].left >= STRIP - 1, `first tab left ${LL.tabs[0].left}`);
  await left.ctx.close();

  // ---- a blocked rectangle over the strip, in the toolbar row ------------------------
  const blockedProfile = { ...RIGHT, blocked: [{ x: VP.width - 40, y: 0, width: 40, height: 20 }] };
  const bl = await boot(browser, blockedProfile, VP, errors);
  const BL = await look(bl.page);
  check('blocked: a rectangle over the strip in the row cuts the extension short (nothing is drawn under it)',
    BL.attrs[1] && BL.stripX === '44px' && Math.abs(BL.box.right - (VP.width - 40)) <= 1, JSON.stringify({ box: BL.box.right, x: BL.stripX, attrs: BL.attrs }));
  await bl.ctx.close();

  // ---- a split: the half that ends at the hinge does not extend ----------------------
  const SPVP = { width: 734 + STRIP, height: 900 };
  const wide = { ...RIGHT, toolbarPlace: 'panel', panelRegion: { x: 0, y: 470, width: 734, height: 430 }, hinge: { x: 0, y: 450, width: 734, height: 20 } };
  const sp = await boot(browser, wide, SPVP, errors);
  const SP = await look(sp.page);
  check('split (top and bottom): the row spans the safe width and meets the strip, so the track extends',
    SP.attrs[1] && Math.abs(SP.box.right - SP.vw) <= 1, JSON.stringify({ attrs: SP.attrs, box: SP.box.right, vw: SP.vw }));
  const side = { ...RIGHT, toolbarPlace: 'panel', panelRegion: { x: 0, y: 0, width: 300, height: 900 }, hinge: { x: 300, y: 0, width: 20, height: 900 } };
  await sp.page.setViewportSize({ width: 734 + STRIP, height: 900 });
  await sp.page.evaluate((p) => window.tmuxToGoHost.setProfile(p), side);
  await settle(sp.page);
  const SD = await look(sp.page);
  check('split (side by side): a row that ends at the hinge does not extend',
    !SD.attrs[0] && !SD.attrs[1] && SD.stripX === '' && SD.box.right < SD.vw - STRIP + 1, JSON.stringify({ attrs: SD.attrs, box: SD.box.right, host: SD.host, vw: SD.vw }));
  await sp.page.evaluate((p) => window.tmuxToGoHost.setProfile(p), NONE);
  await settle(sp.page);
  const GONE = await look(sp.page);
  check('a profile without barStrip takes the extension away again', !GONE.attrs[0] && !GONE.attrs[1] && GONE.stripX === '' && GONE.rootVars.every((v) => v === ''), JSON.stringify(GONE.rootVars));
  await sp.ctx.close();

  // ---- a plain desktop browser: no host ----------------------------------------------
  const desk = await newPage(browser, { viewport: { width: 1200, height: 700 } }, null, errors);
  await desk.page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const D = await look(desk.page);
  check('desktop (no host): no strip attributes, variables or extension', !D.attrs[0] && !D.attrs[1] && D.stripX === '' && D.rootVars.every((v) => v === ''), JSON.stringify(D.rootVars));
  await desk.ctx.close();

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? `${failed} FAILED of ${results.length}` : `all ${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver crashed', e); process.exit(2); });

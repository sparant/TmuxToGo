// Verification driver: the recents row under the host's status corner (worklist item 307).
//
// A fake native host with the iPhone app's open-portrait profile, the terminal below the top:
// insets.top = 44 (the app's arrows row is above) and cornerCover { x: 525, y: 0, 144 x 82 }
// (the system's clock and icons over the row's right end). Touch, 669 x 951, eight windows:
//   • the row is at y 44, the terminal area starts under it, and the track runs to the screen edge;
//   • scrolled to its end, the last tab and the "⋯" end clear of the corner, and a tap on the
//     "⋯" opens its menu;
//   • Exposé's header stays below the corner;
//   • no cornerCover: no attributes or variables, the track as it was.
// BREAK=bridge serves host-bridge.js ignoring cornerCover: the cover checks must fail.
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
const COVER = { x: 525, y: 0, width: 144, height: 82 };
const BELOW = { toolbar: 'recents', hostControls: ALL, hostInput: true, insets: { top: 44, right: 0, bottom: 60, left: 0 }, panelRegion: null, hinge: null, cornerCover: COVER };
const NONE = { ...BELOW, cornerCover: undefined };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

const CUTS = {
  bridge: ['**/js/host-bridge.js', [['out.cornerCover = cover;', '']]],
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
  const box = tabs.getBoundingClientRect(), host = tb.getBoundingClientRect();
  const els = [...rr.querySelectorAll('.rtab:not(.spare)')];
  const more = rr.querySelector('.strip-more')?.getBoundingClientRect();
  const app = document.querySelector('#app').getBoundingClientRect();
  return {
    cur: m.focusedUnit?.layout?.activeWindowId || null,
    attrs: [tb.hasAttribute('cover-left'), tb.hasAttribute('cover-right')],
    coverX: tb.style.getPropertyValue('--ttg-cover-x'),
    vw: window.innerWidth,
    box: { left: box.left, right: box.right }, host: { top: host.top, bottom: host.bottom, right: host.right },
    appTop: app.top,
    tabs: els.map((e) => e.querySelector('.tab').getBoundingClientRect().right),
    more: more ? { left: more.left, right: more.right, top: more.top, bottom: more.bottom } : null,
    scrollW: tabs.scrollWidth, client: tabs.clientWidth,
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
  const VP = { width: 669, height: 951 };
  const base = await boot(browser, NONE, VP, errors);
  const B = await look(base.page);
  check('no cornerCover: no attributes or variable, the track stops at the row (8px padding)',
    !B.attrs[0] && !B.attrs[1] && B.coverX === '' && Math.abs(B.box.right - (B.host.right - 8)) <= 1, JSON.stringify(B));
  await base.ctx.close();

  const { ctx, page } = await boot(browser, BELOW, VP, errors);
  const wins = await page.evaluate(() => (window.splitManager._placements || []).map((p) => [p.id, p.session]));
  await page.evaluate(() => { window.splitManager.setRecentsMax(8); });
  await visit(page, wins.slice(0, 8));
  await settle(page);
  let L = await look(page);
  check('below the top: the row is at y 44 and the terminal area starts under it', Math.abs(L.host.top - 44) <= 1 && Math.abs(L.appTop - 88) <= 2, JSON.stringify(L));
  check('the row meets the cover on the right, keeping 144px', L.attrs[1] && !L.attrs[0] && L.coverX === '144px', JSON.stringify(L));
  check('the track runs on under the cover to the screen edge', Math.abs(L.box.right - L.vw) <= 1, `track right ${L.box.right}`);
  await page.evaluate(() => { const t = window.splitManager.toolbar.shadowRoot.querySelector('.tabs'); t.scrollLeft = t.scrollWidth; });
  await sleep(500);
  L = await look(page);
  check('scrolled to the end, every tab on the last page and the "⋯" are clear of the cover',
    !!L.more && L.more.right <= COVER.x + 1 && L.tabs[L.tabs.length - 1] <= COVER.x + 1, JSON.stringify({ more: L.more, last: L.tabs[L.tabs.length - 1] }));
  const cdp = await ctx.newCDPSession(page);
  await touchTap(cdp, { x: Math.round((L.more.left + L.more.right) / 2), y: Math.round((L.more.top + L.more.bottom) / 2) });
  await sleep(700);
  const menu = await page.evaluate(() => /Clear the recents strip/.test((function text(n) { let t = ''; if (n.shadowRoot) t += text(n.shadowRoot); for (const c of n.childNodes) t += c.nodeType === 3 ? c.textContent : c.nodeType === 1 ? text(c) : ''; return t; })(document.body)));
  check('a tap on the "⋯" opens its menu', menu);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.splitManager.expose.toggle());
  await sleep(900);
  const head = await page.evaluate(() => { const e = window.splitManager.expose; const h = e?.shadowRoot?.querySelector('.head'); return e?.open && h ? h.getBoundingClientRect().top : null; });
  check('Exposé: its header is below the corner', head !== null && head >= COVER.height, `head top ${head}`);
  await ctx.close();

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok).length;
  console.log(`${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})();

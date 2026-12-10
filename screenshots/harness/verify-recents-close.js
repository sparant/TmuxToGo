// Verification driver: the armed (tapped) recents tab shows its × (touch), and the
// sidebar's armed items show their hover controls.
//
// The report (iPhone app, 2026-11-17): "the hover on the preview is working better for
// the recents bar. but i don't see a way to close a tab from the recents menu." The ×
// was hidden on touch and closing lived in the strip's "⋯" list, at the far end of a
// panned strip.
//
// Real touches (CDP), hosted — the strip beside the camera (466×678), the strip in the
// fold's bottom half (toolbarPlace panel), the strip across both halves (span) — and an
// unhosted phone browser:
//   (2026-11-18: a tap now switches; the arm below is a ~450 ms hold, `tap(..., 650)`.)
//   1. a hold on a tab arms it: its × shows at the tab's trailing edge, outside the tab
//      button, on screen and clear of the camera, the element on top at its centre, a
//      44 px tall target; the drag grip leads, the × trails, and they do not overlap;
//   2. a tap on the × takes only that tab out of the strip: nothing switches, and the
//      preview and the armed state are gone;
//   3. a tab armed again, a second tap on its body still switches;
//   4. a pan on the strip neither arms nor switches;
//   5. the strip's "⋯" menu holds only "Clear the recents strip…";
// and in the phone browser's windows list:
//   6. an armed window row shows its pin and × (44 px targets, tappable); the pin
//      toggles and the row stays armed; the × asks before killing (No keeps it);
//   7. an armed session tab shows its ×; an armed clipboard buffer shows its ×.
// Screenshots of an armed tab: screenshots/verify/recents-armed-<config>.png.
// BREAK=1 serves toolbar.js without the armed tab's ×: the × checks must fail.
// Run exactly like run.sh does, with DRIVER=verify-recents-close.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const SHOTS = '/src/screenshots/verify';
const BREAK = process.env.BREAK === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const CAMERA = { x: 382, y: 0, width: 84, height: 82 };
const base = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z };
const CONFIGS = [
  { tag: 'camera', name: 'hosted 466×678, strip beside the camera', vp: [466, 678], profile: { ...base, sidebar: 'floating', blocked: [CAMERA] } },
  { tag: 'closed', name: 'hosted closed 382×678', vp: [382, 678], profile: { ...base, sidebar: 'floating' } },
  { tag: 'panel', name: 'hosted fold, strip in the bottom half', vp: [734, 900], profile: { ...base, toolbarPlace: 'panel',
    panelRegion: { x: 0, y: 470, width: 734, height: 430 }, hinge: { x: 0, y: 450, width: 734, height: 20 } } },
  { tag: 'span', name: 'hosted fold, strip across both halves', vp: [867, 669], profile: { ...base, toolbarPlace: 'span',
    panelRegion: { x: 437, y: 0, width: 430, height: 669 }, hinge: { x: 427, y: 0, width: 10, height: 669 } } },
  { tag: 'phone', name: 'phone browser 390×664', vp: [390, 664], profile: null },
];
const fakeHost = (profile) => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const helpers = () => {
  window.__deepTop = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
    return el;
  };
  window.__within = (el, top) => { for (let n = top; n; n = n.parentNode || n.host) if (n === el) return true; return false; };
};

async function newPage(browser, cfg) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: cfg.vp[0], height: cfg.vp[1] }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  if (BREAK) {
    await ctx.route('**/js/components/toolbar.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = 'class="tap-close"';
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.replace(a, 'class="tap-close" hidden style="display:none"');
      await route.fulfill({ response: res, body });
    });
  }
  if (cfg.profile) await ctx.addInitScript(fakeHost, cfg.profile);
  await ctx.addInitScript(helpers);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, errors, cdp: await ctx.newCDPSession(page) };
}
// A hold (650 ms) is the hover — what a first tap was before 2026-11-18; a tap selects.
const tap = async (cdp, p, ms = 70) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
async function drag(cdp, from, to, steps = 10) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }] });
    await sleep(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const order = () => tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
const state = (page) => page.evaluate(() => {
  const m = window.splitManager, tb = m.toolbar;
  return { cur: m.focusedUnit?.layout?.activeWindowId, ids: tb.recent.map((w) => w.id), tapped: tb._tapKey || '', hover: m.hover.windowId || '' };
});
// Bring tab `id` on screen; its button centre.
const tabAt = (page, id) => page.evaluate((id) => {
  const tb = window.splitManager.toolbar, rr = tb.shadowRoot, tabs = rr.querySelector('.tabs');
  const i = tb.recent.findIndex((w) => w.id === id);
  const el = rr.querySelectorAll('.rtab:not(.spare) .tab')[i];
  if (!el) return null;
  const box = tabs.getBoundingClientRect();
  let r = el.getBoundingClientRect();
  if (r.left < box.left + 4 || r.right > box.right - 60) { tabs.scrollLeft += (r.left - box.left) - 40; r = el.getBoundingClientRect(); }
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, id);
// The armed tab's parts.
const parts = (page) => page.evaluate((cam) => {
  const rr = window.splitManager.toolbar.shadowRoot;
  const rtab = rr.querySelector('.tab.tapped')?.closest('.rtab');
  if (!rtab) return null;
  const R = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height), x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; };
  const x = rtab.querySelector('.tap-close'), g = rtab.querySelector('.ttg-grip'), t = rtab.querySelector('.tab');
  const xr = R(x), gr = R(g), tr = R(t);
  const tabs = R(rr.querySelector('.tabs'));
  const onTop = xr ? window.__within(x, window.__deepTop(xr.x, xr.y)) : false;
  const visible = (b) => getComputedStyle(b).display !== 'none' && getComputedStyle(b).visibility !== 'hidden';
  const camHit = xr && cam ? (xr.left < cam.x + cam.width && cam.x < xr.right && xr.top < cam.y + cam.height && cam.y < xr.bottom) : false;
  return { x: xr, grip: gr, tab: tr, tabs, onTop, shown: !!x && visible(x),
    inView: !!xr && xr.left >= 0 && xr.right <= innerWidth && xr.top >= 0 && xr.bottom <= innerHeight,
    inStrip: !!xr && xr.left >= tabs.left - 1 && xr.right <= tabs.right + 1, camHit };
}, null);

async function stripPart(browser, cfg) {
  const L = cfg.name;
  const { ctx, page, errors, cdp } = await newPage(browser, cfg);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  for (const id of [...order()].reverse()) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(600); }
  await sleep(500);
  let s = await state(page);
  const home = s.cur;
  const [A, B] = s.ids.filter((id) => id !== home);
  // 1.
  await tap(cdp, await tabAt(page, A), 650);
  await sleep(400);
  const cam = cfg.profile?.blocked?.[0] || null;
  let p = await page.evaluate(() => null);
  p = await parts(page);
  if (p && cam) p.camHit = p.x && (p.x.left < cam.x + cam.width && cam.x < p.x.right && p.x.top < cam.y + cam.height && cam.y < p.x.bottom);
  check(`${L}: a tapped tab shows its × — on screen, in the strip, clear of the camera, on top at its centre, a 44 px tall target`,
    !!p && p.shown && p.inView && p.inStrip && !p.camHit && p.onTop && p.x.h >= 44, JSON.stringify(p));
  check(`${L}: the grip leads, the × trails outside the tab button, and they do not overlap`,
    !!p?.grip && !!p?.x && p.grip.right <= p.tab.left + 1 && p.x.left >= p.tab.right - 1 && p.grip.right <= p.x.left, JSON.stringify(p && { grip: p.grip, tab: p.tab, x: p.x }));
  await page.screenshot({ path: `${SHOTS}/recents-armed-${cfg.tag}.png` });
  const lbl = await page.evaluate(() => { const u = window.splitManager.hover.activeUnit; return u ? getComputedStyle(u.region, '::after').content : ''; });
  check(`${L}: the previewed view's label says tap to switch`, /preview — tap to switch, tap anywhere else to dismiss/.test(lbl), lbl);
  // 2.
  if (p?.x) await tap(cdp, { x: p.x.x, y: p.x.y });
  await sleep(700);
  s = await state(page);
  check(`${L}: a tap on the × takes only that tab out — nothing switched, preview and arm gone`,
    !s.ids.includes(A) && s.ids.includes(B) && s.cur === home && !s.tapped && !s.hover, JSON.stringify(s));
  // 3.
  await tap(cdp, await tabAt(page, B), 650);
  await sleep(400);
  const b2 = await tabAt(page, B);
  await tap(cdp, b2);
  await sleep(900);
  s = await state(page);
  check(`${L}: held again, a tap on the tab's body still switches`, s.cur === B && s.ids.includes(B), JSON.stringify(s));
  // 4.
  await page.evaluate(() => { window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft = 0; });
  await sleep(200);
  const t0 = await page.evaluate(() => { const r = window.splitManager.toolbar.shadowRoot.querySelectorAll('.rtab:not(.spare) .tab')[0].getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });
  const before = await state(page);
  await drag(cdp, t0, { x: Math.max(5, t0.x - 140), y: t0.y });
  await sleep(500);
  s = await state(page);
  check(`${L}: a pan on the strip neither arms nor switches`, !s.tapped && s.cur === before.cur && JSON.stringify(s.ids) === JSON.stringify(before.ids), JSON.stringify(s));
  // 5.
  const more = await page.evaluate(() => {
    const rr = window.splitManager.toolbar.shadowRoot, tabs = rr.querySelector('.tabs');
    if (tabs) tabs.scrollLeft = tabs.scrollWidth;
    const b = rr.querySelector('.strip-more'); const r = b?.getBoundingClientRect();
    return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  });
  if (more) { await sleep(300); await tap(cdp, more); await sleep(400); }
  const rows = await page.evaluate(() => [...(window.splitManager.toolbar._itemMenu.layer?.shadowRoot.querySelectorAll('.item .label') || [])].map((x) => x.textContent));
  check(`${L}: the strip's "⋯" menu holds only "Clear the recents strip…"`, rows.length === 1 && rows[0] === 'Clear the recents strip…', JSON.stringify(rows));
  await page.keyboard.press('Escape');
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  // Put the removed tab back for the next configuration (a visit admits it).
  await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), A);
  await sleep(600);
  await ctx.close();
}

async function sidebarPart(browser) {
  const L = 'phone browser, windows list';
  const { ctx, page, errors, cdp } = await newPage(browser, CONFIGS[4]);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = false; });
  await sleep(800);
  const home = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  const A = order().find((id) => id !== home);
  const ctl = (sel) => page.evaluate((sel) => {
    const el = window.splitManager.sidebar.shadowRoot.querySelector(sel);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    const x = Math.round(b.left + b.width / 2), y = Math.round(b.top + b.height / 2);
    return { x, y, w: Math.round(b.width), h: Math.round(b.height), shown: getComputedStyle(el).display !== 'none', onTop: window.__within(el, window.__deepTop(x, y)) };
  }, sel);
  const armAt = async (sel, ms = 650) => {
    await page.evaluate((sel) => window.splitManager.sidebar.shadowRoot.querySelector(sel)?.scrollIntoView({ block: 'center' }), sel);
    await sleep(150);
    const r = await page.evaluate((sel) => { const b = window.splitManager.sidebar.shadowRoot.querySelector(sel).getBoundingClientRect(); return { x: Math.round(b.left + 20), y: Math.round(b.top + b.height / 2) }; }, sel);
    await tap(cdp, r, ms);
    await sleep(400);
  };
  const row = `.window-tab[data-win="${A}"]`;
  await armAt(row);
  const pin = await ctl(`${row}.armed .pin`);
  const kill = await ctl(`${row}.armed .kill`);
  const ok44 = (c) => !!c && c.shown && c.onTop && c.w >= 44 && c.h >= 44;
  check(`${L}: an armed row shows its pin and its ×, 44 px targets, each on top at its centre`, ok44(pin) && ok44(kill), JSON.stringify({ pin, kill }));
  const was = await page.evaluate((id) => window.splitManager.pip.allWindowIds().includes(id), A);
  if (pin) await tap(cdp, pin);
  await sleep(700);
  const now = await page.evaluate((id) => window.splitManager.pip.allWindowIds().includes(id), A);
  const still = await page.evaluate((sel) => !!window.splitManager.sidebar.shadowRoot.querySelector(`${sel}.armed`), row);
  check(`${L}: the armed row's pin toggles the pin and the row stays armed`, now !== was && still, `${was}→${now} armed=${still}`);
  const kill2 = await ctl(`${row}.armed .kill`);
  if (kill2) await tap(cdp, kill2);
  await sleep(600);
  const ask = await page.evaluate(() => !!window.splitManager.sidebar.shadowRoot.querySelector('.ttg-confirm.show'));
  check(`${L}: the armed row's × asks before killing`, ask);
  if (ask) {
    const no = await page.evaluate(() => { const b = window.splitManager.sidebar.shadowRoot.querySelector('.ttg-confirm.show button.no').getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; });
    await tap(cdp, no);
    await sleep(800);
  }
  check(`${L}: No keeps the window`, order().includes(A));
  if (was !== now) await page.evaluate((id) => window.splitManager.sidebar.togglePreviewPin?.({ id, index: 0, name: '' }), A);
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = false; });
  await sleep(500);
  // 7.
  const sname = await page.evaluate(() => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.session-tab[data-sname]')].map((x) => x.dataset.sname).find((n) => n !== 'dev'));
  const sSel = `.session-tab[data-sname="${sname}"]`;
  await armAt(sSel);
  const sk = await ctl(`${sSel}.armed .kill`);
  check(`${L}: an armed session tab shows its ×`, ok44(sk), JSON.stringify(sk));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = false; });
  tmux('set-buffer', '-b', 'ttg-clip-01', '--', 'recents-close-buffer');
  await sleep(1200);
  const bid = await page.evaluate(() => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.buf[data-buf]')].find((b) => b.textContent.includes('recents-close-buffer'))?.dataset.buf);
  if (bid) {
    const bSel = `.buf[data-buf="${bid}"]`;
    await armAt(bSel); // a tap now copies at once (item 128); the hold arms
    const bk = await ctl(`${bSel}.armed .kill`);
    check(`${L}: an armed clipboard buffer shows its ×`, ok44(bk), JSON.stringify(bk));
  } else check(`${L}: the test buffer is listed`, false);
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// A mouse: hovering a tab previews it under the mouse's label; a click still switches.
async function desktopPart(browser) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(helpers);
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  for (const id of order().slice(0, 3)) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(600); }
  const s0 = await state(page);
  const A = s0.ids.find((id) => id !== s0.cur);
  const p = await tabAt(page, A);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await sleep(900);
  const lbl = await page.evaluate(() => { const u = window.splitManager.hover.activeUnit; return u ? getComputedStyle(u.region, '::after').content : ''; });
  check('desktop: a mouse-hover preview\'s label says click to switch, move away to dismiss', /preview — click to switch, move away to dismiss/.test(lbl), lbl);
  const x = await page.evaluate(() => !!window.splitManager.toolbar.shadowRoot.querySelector('.tap-close'));
  check('desktop: no touch × is drawn for a mouse hover', !x);
  await page.mouse.down(); await page.mouse.up();
  await sleep(700);
  check('desktop: a click still switches', (await state(page)).cur === A);
  await ctx.close();
}

// What pinning the strip's "⋯" outside the panned area would cost at 382 px: the tabs
// wholly on screen with the strip at its width, and 44 px narrower.
async function costProbe(browser) {
  const { ctx, page } = await newPage(browser, CONFIGS[1]);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  for (const id of [...order()].reverse()) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(600); }
  const c = await page.evaluate(() => {
    const rr = window.splitManager.toolbar.shadowRoot, tabs = rr.querySelector('.tabs');
    tabs.scrollLeft = 0;
    const box = tabs.getBoundingClientRect();
    const rs = [...rr.querySelectorAll('.rtab:not(.spare)')].map((e) => e.getBoundingClientRect());
    const fit = (w) => rs.filter((r) => r.right <= box.left + w + 0.5).length;
    return { strip: Math.round(box.width), tabs: rs.map((r) => Math.round(r.width)), inside: fit(box.width), outside: fit(box.width - 44) };
  });
  console.log(`INFO  strip "⋯" cost at 382 px: ${JSON.stringify(c)}`);
  await ctx.close();
  return c;
}

(async () => {
  execFileSync('mkdir', ['-p', SHOTS]);
  const browser = await chromium.launch();
  try {
    for (const cfg of CONFIGS) await stripPart(browser, cfg);
    await sidebarPart(browser);
    await desktopPart(browser);
    if (!BREAK) await costProbe(browser);
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

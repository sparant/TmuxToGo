// Verification driver: the pinned bar's float|mount placement (hosted-pins.js,
// settings/preview.js preview.placement, components/pip-overlay.js barFloating).
//
// The user (2026-11-18): "The windows sidebar has a float vs mount setting. The pinned
// sidebar would benefit from the same setting, especially on the phone, so you can
// quickly toggle the pins up and down without disturbing the tmux windows."
//
// PARTS
//   desk   1400×860 mouse, no host: MOUNTED (the default): showing the bar shrinks the
//     terminal (rows for bottom, cols for right), hiding it puts them back. FLOATING:
//     the bar is drawn (class float, over the terminal's box) and hiding/showing it, and
//     moving it bottom → right, leave the terminal's cols/rows unchanged; its bottom stays
//     above the host's bottom inset; the bar's float|mount button flips it (stored as
//     pip.barOverlay, pushed in a second browser's store).
//   forced 720×1100 touch, a fake host with profile { pins: 'floating' } and every settings
//     group: preview.placement reads 'float' with applies:false and its reason though
//     nothing is saved; toggling the bar leaves cols/rows unchanged; the bar draws no
//     float|mount button; the saved value is untouched; profile back to saved → mounted
//     again (toggling resizes), no reload.
//   host-inset 720×1100 touch, profile { pins:'floating', insets:{bottom:60} }: the
//     floating bottom bar ends at or above the inset.
//   frame 951×669 touch, a fake host with the saved placement (the open Duo on its side, the
//     iPhone app, 2026-12-18): state.pinnedBarFrame (feature pinnedBarFrame) equals the mounted
//     bar's bounding box (bottom, then the right edge, then after a viewport resize) and is null
//     while the bar floats or is hidden; the app keeps its service region beside that box.
//
// Run exactly like run.sh does, with DRIVER=verify-pinned-float.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const SHOTS = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const GROUP_IDS = ['expose', 'sidebar', 'preview', 'terminal', 'tmux', 'toolbar', 'tools'];
const TOUCH = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (profile !== undefined) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return { ctx, page };
}
const grid = (page) => page.evaluate(() => {
  const t = window.splitManager.focusedView?.terminal;
  return t ? `${t.cols}x${t.rows}` : null;
});
const settle = async (page) => { await sleep(1200); };
const view = (page) => page.evaluate(() => {
  const pip = document.querySelector('tmuxtogo-pip');
  const sr = pip?.shadowRoot;
  const bar = sr?.querySelector('.bar.on');
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
  const app = document.getElementById('app');
  return {
    bar: bar && bar.getBoundingClientRect().width > 0 ? R(bar) : null,
    float: !!bar?.classList.contains('float'),
    app: app ? R(app) : null,
    btn: !!sr?.querySelector('.barctl .bbtn[aria-label$="the pinned bar over the terminal"], .barctl .bbtn[aria-label^="Mount the pinned bar"]'),
    vh: innerHeight, vw: innerWidth,
    store: JSON.parse(JSON.stringify(window.__ttgStoreForDriver?.section?.('pip') || {})),
  };
});
const clearPins = (page) => page.evaluate(() => {
  const m = window.splitManager;
  m.sidebar.collapsed = true;
  for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
  for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
  m.pip.setHidden(false);
});
const pinOne = (page) => page.evaluate(() => { const m = window.splitManager; m.sidebar.collapsed = true; m.toggleFocusedInPreview(); });
const setHidden = (page, h) => page.evaluate((x) => window.splitManager.pip.setHidden(x), h);
const setEdge = (page, e) => page.evaluate((x) => window.splitManager.pip.setEdge(x), e);
const setPlace = (page, v) => page.evaluate((x) => window.splitManager.pip.setBarOverlay(x), v);
const pipSection = (page) => page.evaluate(async () => (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('pip'));

async function deskPart(browser, errors) {
  const label = 'desk-1400';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, undefined, errors);
  await clearPins(page);
  await setEdge(page, 'bottom');
  await setPlace(page, false);
  await settle(page);
  const g0 = await grid(page);
  await pinOne(page);
  await settle(page);
  const v1 = await view(page);
  const g1 = await grid(page);
  check(`${label}: mounted (default): the bar is not floating and the terminal shrank (${g0} → ${g1})`,
    v1.bar && !v1.float && g0 && g1 && g0 !== g1, JSON.stringify({ g0, g1, float: v1.float }));
  await setHidden(page, true); await settle(page);
  check(`${label}: mounted: hiding it gives the terminal its size back`, (await grid(page)) === g0, await grid(page));
  await setHidden(page, false); await settle(page);

  await setPlace(page, true);
  await settle(page);
  const v2 = await view(page);
  const g2 = await grid(page);
  check(`${label}: float: the bar is drawn floating and the terminal is back to ${g0} (got ${g2})`,
    v2.bar && v2.float && g2 === g0, JSON.stringify({ float: v2.float, g2 }));
  check(`${label}: float: the bar overlaps the terminal box`, v2.bar && v2.app && v2.bar.b <= v2.vh + 1 && v2.bar.t < v2.app.b && v2.bar.h > 50,
    JSON.stringify({ bar: v2.bar, app: v2.app }));
  const saved = await pipSection(page);
  check(`${label}: float is stored as pip.barOverlay`, saved.barOverlay === true, JSON.stringify(saved.barOverlay));
  await page.screenshot({ path: `${SHOTS}/pinned-float-desk.png` });
  let same = true; const seen = [];
  for (let i = 0; i < 3; i++) {
    await setHidden(page, true); await settle(page); seen.push(await grid(page));
    await setHidden(page, false); await settle(page); seen.push(await grid(page));
  }
  same = seen.every((g) => g === g0);
  check(`${label}: float: toggling the bar up and down leaves cols/rows at ${g0}`, same, seen.join(' '));
  await setEdge(page, 'right'); await settle(page);
  const vr = await view(page);
  check(`${label}: float: moved to the right edge the terminal still keeps ${g0}`, (await grid(page)) === g0 && vr.float && vr.bar.r >= vr.vw - 2, `${await grid(page)} ${JSON.stringify(vr.bar)}`);
  await setEdge(page, 'bottom'); await settle(page);

  // the bar's own float|mount button
  const hasBtn = (await view(page)).btn;
  await page.evaluate(() => document.querySelector('tmuxtogo-pip').shadowRoot.querySelector('.barctl .bbtn[aria-label^="Mount the pinned bar"]')?.click());
  await settle(page);
  const v3 = await view(page);
  check(`${label}: the bar's button mounts it (button drawn: ${hasBtn})`, hasBtn && !v3.float && (await grid(page)) !== g0 && (await pipSection(page)).barOverlay === false, await grid(page));
  await setPlace(page, false);
  await clearPins(page);
  await ctx.close();
}

async function forcedPart(browser, errors, insetBottom = 0) {
  const label = insetBottom ? 'host-inset' : 'forced';
  const profile = { toolbar: 'recents', hostControls: ALL, hostInput: true, hostSettings: GROUP_IDS, pins: 'floating',
    ...(insetBottom ? { insets: { top: 0, left: 0, right: 0, bottom: insetBottom } } : {}) };
  const { ctx, page } = await newPage(browser, TOUCH(720, 1100), profile, errors);
  await clearPins(page);
  await setEdge(page, 'bottom');
  await setPlace(page, false);
  await settle(page);
  const g0 = await grid(page);
  await pinOne(page);
  await settle(page);
  const v = await view(page);
  check(`${label}: nothing saved, yet the bar floats and the terminal keeps ${g0} (got ${await grid(page)})`,
    v.bar && v.float && (await grid(page)) === g0, JSON.stringify({ float: v.float }));
  if (insetBottom) {
    check(`${label}: the floating bottom bar ends at or above the host's ${insetBottom}px inset`, v.bar && v.bar.b <= v.vh - insetBottom + 1, JSON.stringify(v.bar));
    await clearPins(page);
    await ctx.close();
    return;
  }
  const seen = [];
  for (let i = 0; i < 2; i++) {
    await setHidden(page, true); await settle(page); seen.push(await grid(page));
    await setHidden(page, false); await settle(page); seen.push(await grid(page));
  }
  check(`${label}: toggling the pins leaves cols/rows at ${g0}`, seen.every((g) => g === g0), seen.join(' '));
  check(`${label}: no float|mount button on the bar`, !v.btn);
  const snap = await page.evaluate(() => (window.__hostMsgs || []).filter((m) => m.type === 'settings').at(-1)?.settings || null);
  const e = snap?.entries?.find((x) => x.id === 'preview.placement');
  check(`${label}: preview.placement reads float, applies:false with a reason`,
    e && e.value === 'float' && e.applies === false && /floats/.test(e.reason || ''), JSON.stringify(e));
  check(`${label}: the saved value is untouched`, (await pipSection(page)).barOverlay !== true);
  // the field going back to saved: mounted again, no reload
  const back = await page.evaluate(() => { const m = window.splitManager; m.pip.hostProfile = { ...m.pip.hostProfile, pins: 'saved' }; m.pip.requestUpdate(); return true; });
  await settle(page);
  const vb = await view(page);
  check(`${label}: pins back to saved: mounted again, the terminal shrinks (${await grid(page)})`, back && !vb.float && (await grid(page)) !== g0);
  await clearPins(page);
  await ctx.close();
}

// The last pinnedBarFrame the host was told (undefined: no state message carried it yet).
const lastFrame = (page) => page.evaluate(() => {
  const st = (window.__hostMsgs || []).filter((m) => m.type === 'state' || m.type === 'hello').at(-1)?.state;
  return st && 'pinnedBarFrame' in st ? st.pinnedBarFrame : undefined;
});
// The reported box contains the drawn bar and is at most a pixel larger on each side.
const sameBox = (f, b) => !!(f && b && f.x <= b.l && f.y <= b.t && f.x + f.width >= b.r && f.y + f.height >= b.b
  && b.l - f.x < 1 && b.t - f.y < 1 && f.x + f.width - b.r < 1 && f.y + f.height - b.b < 1);

async function framePart(browser, errors) {
  const label = 'frame';
  const profile = { toolbar: 'recents', hostControls: ALL, hostInput: true, hostSettings: GROUP_IDS, pins: 'saved' };
  const { ctx, page } = await newPage(browser, TOUCH(951, 669), profile, errors);
  check(`${label}: hello lists the pinnedBarFrame feature`,
    await page.evaluate(() => !!(window.__hostMsgs || []).find((m) => m.type === 'hello')?.features?.includes('pinnedBarFrame')));
  await clearPins(page);
  await setEdge(page, 'bottom');
  await setPlace(page, false);
  await settle(page);
  check(`${label}: nothing pinned: null`, (await lastFrame(page)) === null, JSON.stringify(await lastFrame(page)));
  await pinOne(page);
  await settle(page);
  let v = await view(page), f = await lastFrame(page);
  check(`${label}: mounted at the bottom: the reported frame is the bar's box`, !v.float && sameBox(f, v.bar), JSON.stringify({ f, bar: v.bar }));
  await setEdge(page, 'right'); await settle(page);
  v = await view(page); f = await lastFrame(page);
  check(`${label}: mounted on the right: the reported frame is the bar's box`, !v.float && v.bar && v.bar.r >= v.vw - 2 && sameBox(f, v.bar), JSON.stringify({ f, bar: v.bar }));
  await setEdge(page, 'bottom'); await settle(page);
  await setPlace(page, true); await settle(page);
  v = await view(page);
  check(`${label}: floating: null`, v.float && (await lastFrame(page)) === null, JSON.stringify(await lastFrame(page)));
  await setPlace(page, false); await settle(page);
  v = await view(page);
  check(`${label}: mounted again: the box again`, sameBox(await lastFrame(page), v.bar), JSON.stringify({ f: await lastFrame(page), bar: v.bar }));
  await page.setViewportSize({ width: 800, height: 600 }); await settle(page);
  v = await view(page); f = await lastFrame(page);
  check(`${label}: after a viewport resize: the new box (${f && f.width}x${f && f.height})`, sameBox(f, v.bar) && v.bar.r <= 801, JSON.stringify({ f, bar: v.bar }));
  await setHidden(page, true); await settle(page);
  check(`${label}: hidden: null`, (await lastFrame(page)) === null, JSON.stringify(await lastFrame(page)));
  await setHidden(page, false);
  await clearPins(page);
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  const parts = [['desk', deskPart], ['forced', (b, e) => forcedPart(b, e, 0)], ['host-inset', (b, e) => forcedPart(b, e, 60)], ['frame', framePart]];
  const only = process.env.PARTS ? process.env.PARTS.split(',') : null;
  for (const [name, fn] of parts) {
    if (only && !only.includes(name)) continue;
    try { await fn(browser, errors); } catch (e) { check(`${name}: ran without throwing`, false, String(e && e.stack || e)); }
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();

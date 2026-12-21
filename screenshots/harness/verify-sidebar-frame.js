// Verification driver: the open sidebar's box as a host reads it (feature sidebarFrame,
// state.sidebarFrame; hosted-sidebar.js sidebarFrame, components/sidebar.js hostFrame).
//
// The user (iPhone Duo open on its side, 2026-12-20): with a service shown, opening the Windows
// sidebar must keep the service showing: beside a mounted sidebar, around a floating one. The
// app places its service region from this report.
//
// PARTS
//   frame 951×669 touch, a fake host with the saved sidebar settings (the open Duo on its side):
//     hello lists the feature; closed: null; open and mounted: the sidebar's bounding box with
//     floating false; open and floating: its box with floating true; after a viewport resize: the
//     new box; closed again: null.
//
// Run exactly like run.sh does, with DRIVER=verify-sidebar-frame.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const TOUCH = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

// The last sidebarFrame the host was told (undefined: no message carried it yet).
const lastFrame = (page) => page.evaluate(() => {
  const st = (window.__hostMsgs || []).filter((m) => m.type === 'state' || m.type === 'hello').at(-1)?.state;
  return st && 'sidebarFrame' in st ? st.sidebarFrame : undefined;
});
const box = (page) => page.evaluate(() => {
  const r = window.splitManager.sidebar.getBoundingClientRect();
  return r.width > 0 ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null;
});
// The reported box contains the drawn sidebar and is at most a pixel larger on each side.
const sameBox = (f, b) => !!(f && b && f.x <= b.l && f.y <= b.t && f.x + f.width >= b.r && f.y + f.height >= b.b
  && b.l - f.x < 1 && b.t - f.y < 1 && f.x + f.width - b.r < 1 && f.y + f.height - b.b < 1);
const setOpen = (page, open) => page.evaluate((o) => { window.splitManager.sidebar.collapsed = !o; }, open);
const setFloat = (page, fl) => page.evaluate((x) => { window.splitManager.sidebar.overlay = x; }, fl);
const settle = async () => { await sleep(900); };

async function framePart(browser, errors) {
  const label = 'frame';
  const profile = { toolbar: 'recents', hostControls: ALL, hostInput: true, sidebar: 'saved' };
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...TOUCH(951, 669) });
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  check(`${label}: hello lists the sidebarFrame feature`,
    await page.evaluate(() => !!(window.__hostMsgs || []).find((m) => m.type === 'hello')?.features?.includes('sidebarFrame')));
  await setOpen(page, false); await settle();
  check(`${label}: closed: null`, (await lastFrame(page)) === null, JSON.stringify(await lastFrame(page)));
  await setFloat(page, false); await setOpen(page, true); await settle();
  let f = await lastFrame(page), b = await box(page);
  check(`${label}: open and mounted: its box, not floating`, sameBox(f, b) && f.floating === false, JSON.stringify({ f, b }));
  await setFloat(page, true); await settle();
  f = await lastFrame(page); b = await box(page);
  check(`${label}: open and floating: its box, floating`, sameBox(f, b) && f.floating === true, JSON.stringify({ f, b }));
  await page.setViewportSize({ width: 800, height: 600 }); await settle();
  f = await lastFrame(page); b = await box(page);
  check(`${label}: after a viewport resize: the new box`, sameBox(f, b) && b.r <= 801, JSON.stringify({ f, b }));
  await setOpen(page, false); await settle();
  check(`${label}: closed again: null`, (await lastFrame(page)) === null, JSON.stringify(await lastFrame(page)));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  try { await framePart(browser, errors); } catch (e) { check('frame: ran without throwing', false, String(e && e.stack || e)); }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();

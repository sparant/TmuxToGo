// Verification driver: where the pinned bar docks, reachable by touch and from a host.
// resources/js/settings/preview.js (preview.edge, "Pinned bar position"),
// resources/js/settings-registry.js currentOf (the bar on screen → 'preview'),
// resources/js/components/pip-overlay.js _barChrome / _barMenu (the bar's touch "⋯"),
// resources/js/item-actions.js barActions. Contract: README.md § Pinned windows and
// § Host bridge, *Settings*.
//
// The user (2026-11-17, the iPhone app, the phone flat): "when fully open, the preview
// bar mounts top left right or bottom. the web app has controls to change the
// location. the phone app does not. so there is no way to change where it mounts".
//
// …and (2026-11-17, after trying the bar's "⋯"): "it's using screen real estate i think
// we shouldn't. maybe this would be better off found in the tools menu - but only when
// the pinned are showing and only in portrait/landscape". So the bar's position is a
// tool (settings/tools.js tools.pinnedBar), listed only while the docked bar is on
// screen beside the terminal; on touch the bar draws no controls.
//
// PARTS
//   flat-portrait 720×1100 / flat-landscape 1100×720 touch, a fake host that draws
//     every settings group (hostSettings, tools included), no panel region:
//     • no pins: no tools.pinnedBar; one window pinned to the bar: getSettings lists
//       preview.edge "Pinned bar position" and tools.pinnedBar (Move to top / bottom /
//       left / right, the current one `on`); `current` is 'preview' (pushed);
//     • the bar draws no "⋯" and no dock or hide buttons: its tiles start at its edge;
//     • setSetting('preview.edge', 'left') moves the bar at once (stored, pushed), and the
//       tool's `on` follows; runAction('tools.pinnedBar', 'top') moves it to the top (one
//       write, the setting's path), pushed; a second browser follows;
//     • hiding the pinned windows takes tools.pinnedBar out of the push (runAction then
//       false); shown again it is back; a window floated to a corner, the bar empty: out.
//   region        951×669 touch, the panel region showing the pinned windows: no
//     tools.pinnedBar.
//   full          382×678 touch with panelFull, the full-screen grid open: no
//     tools.pinnedBar.
//   phone-382     382×678 touch, no host: the bar draws no "⋯" (the tray can be reached);
//     the tray's "Pinned bar position" ▾ lists the four moves, bottom ticked; Move to
//     right docks it right (bar width and what the terminals keep printed).
//   desk-1400     1400×860 mouse, a fake host without hostSettings: no "⋯"; the dock
//     buttons as before, and no "Pinned bar position" in the tray; the dock-right button
//     is pushed as preview.edge 'right', and setSetting('preview.edge', 'top') lights the
//     dock-top button: in sync both ways.
//
// Run exactly like run.sh does, with DRIVER=verify-pinned-place.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const SHOTS = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const GROUP_IDS = ['expose', 'sidebar', 'preview', 'terminal', 'tmux', 'toolbar', 'tools'];
const FLAT = { toolbar: 'recents', hostControls: ALL, hostInput: true, hostSettings: GROUP_IDS };
const DESK_HOST = { toolbar: 'recents', hostControls: [], hostInput: false };
const TOUCH = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const RECORDER = `
import { stateStore as __ttgStore } from './state-store.js';
window.__ttgStore = __ttgStore;
window.__ttgSettingsCalls = [];
{ const __set = settings.set.bind(settings);
  settings.set = (id, value, o) => { window.__ttgSettingsCalls.push({ id, value, strict: !!(o && o.strict) }); return __set(id, value, o); }; }
`;

async function newPage(browser, opts, profile, errors, { host = true } = {}) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  await ctx.route('**/js/settings-registry.js', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()) + RECORDER });
  });
  if (host) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return { ctx, page };
}

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastSettings = async (page) => (await msgs(page)).filter((m) => m.type === 'settings').at(-1)?.settings || null;
const valueIn = (snap, id) => snap?.entries?.find((e) => e.id === id)?.value;
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const calls = (page) => page.evaluate(() => window.__ttgSettingsCalls || []);
const pipStore = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__ttgStore?.section('pip') || {})));
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(80); }
  return v;
}
const pushed = (page, id, want) => until(async () => valueIn(await lastSettings(page), id) === want);
const pushedCurrent = (page, want) => until(async () => (await lastSettings(page))?.current === want);
const toolIn = (snap) => snap?.entries?.find((e) => e.id === 'tools.pinnedBar') || null;
const pushedTool = (page, pred) => until(async () => { const t = toolIn(await lastSettings(page)); return pred(t) ? (t || true) : null; }, 4000);

const view = (page) => page.evaluate(() => {
  const pip = document.querySelector('tmuxtogo-pip');
  const sr = pip?.shadowRoot;
  const vis = (el) => !!el && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none';
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
  const bar = sr?.querySelector('.bar.on');
  const more = sr?.querySelector('.barctl .barmore');
  const app = document.getElementById('app');
  return {
    edge: pip?.edge, hidden: !!pip?.hidden, barShown: !!pip?.barShown,
    bar: bar && vis(bar) ? R(bar) : null,
    more: vis(more) ? R(more) : null,
    dock: [...(sr?.querySelectorAll('.barctl .bbtn') || [])].filter(vis).length,
    active: [...(sr?.querySelectorAll('.barctl .bbtn.active') || [])].map((b) => b.getAttribute('aria-label')),
    app: app ? R(app) : null,
    vw: innerWidth, vh: innerHeight,
  };
});
const clearPins = (page) => page.evaluate(() => {
  const m = window.splitManager;
  m.sidebar.collapsed = true;
  for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
  for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
});
const pinOne = (page) => page.evaluate(() => { const m = window.splitManager; m.sidebar.collapsed = true; m.toggleFocusedInPreview(); });
// The bar is flush with the edge it is docked to.
const atEdge = (v, e) => {
  const b = v.bar;
  if (!b) return false;
  if (e === 'left') return b.l <= 2 && b.h > b.w;
  if (e === 'right') return b.l + b.w >= v.vw - 2 && b.h > b.w;
  if (e === 'top') return b.w > b.h && b.t < v.vh / 2;
  return b.w > b.h && b.t + b.h >= v.vh - 2;
};

async function flatPart(browser, errors, label, w, h) {
  const { ctx, page } = await newPage(browser, TOUCH(w, h), FLAT, errors);
  await clearPins(page);
  for (const [id, v] of [['preview.hidden', false], ['preview.edge', 'bottom'], ['preview.barSize', 200]]) await cmd(page, 'setSetting', { id, value: v });
  await sleep(400);
  check(`${label}: no pins: current 'terminal', no tools.pinnedBar`,
    !!(await pushedCurrent(page, 'terminal')) && !toolIn(await lastSettings(page)), JSON.stringify((await lastSettings(page))?.current));
  await pinOne(page);
  await sleep(1200);
  const got = await page.evaluate(() => window.tmuxToGoHost?.getSettings?.());
  const e = got?.entries?.find((x) => x.id === 'preview.edge');
  check(`${label}: the setting preview.edge "Pinned bar position" stays: Top / Bottom / Left / Right, value bottom`,
    e && e.label === 'Pinned bar position' && e.value === 'bottom'
    && JSON.stringify(e.options) === JSON.stringify([{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }, { value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]),
    JSON.stringify(e));
  const t = got?.entries?.find((x) => x.id === 'tools.pinnedBar');
  check(`${label}: with the docked bar on screen getSettings lists tools.pinnedBar "Pinned bar position": Move to top / bottom / left / right, bottom on`,
    t && t.group === 'tools' && t.kind === 'action' && t.label === 'Pinned bar position' && t.applies === true
    && JSON.stringify(t.options) === JSON.stringify([{ value: 'top', label: 'Move to top', on: false }, { value: 'bottom', label: 'Move to bottom', on: true }, { value: 'left', label: 'Move to left', on: false }, { value: 'right', label: 'Move to right', on: false }, { value: 'float', label: 'Float over the terminal' }]),
    JSON.stringify(t));
  check(`${label}: … pushed too, and current is 'preview'`, !!(await pushedTool(page, (x) => !!x)) && !!(await pushedCurrent(page, 'preview')), JSON.stringify((await lastSettings(page))?.current));

  const v0 = await view(page);
  const tile0 = await page.evaluate(() => { const t = document.querySelector('tmuxtogo-pip').shadowRoot.querySelector('.bar.on .ptile'); const r = t?.getBoundingClientRect(); return r ? Math.round(r.left) : null; });
  check(`${label}: the bar at the bottom draws no "⋯" and no dock or hide buttons; its first tile starts at its edge (x ${tile0})`,
    atEdge(v0, 'bottom') && v0.dock === 0 && !v0.more && tile0 !== null && tile0 <= 12, JSON.stringify({ v0, tile0 }));

  const ok = await cmd(page, 'setSetting', { id: 'preview.edge', value: 'left' });
  const pl = await pushed(page, 'preview.edge', 'left');
  await sleep(600);
  const vl = await view(page);
  check(`${label}: setSetting('preview.edge', 'left') moves the bar to the left at once (bar ${vl.bar?.w}×${vl.bar?.h}), stored and pushed`,
    ok === true && !!pl && atEdge(vl, 'left') && (await pipStore(page)).previewEdge === 'left', JSON.stringify({ ok, bar: vl.bar }));
  check(`${label}: … and the tool's ticked edge follows (left on)`, !!(await pushedTool(page, (x) => x?.options?.find((o) => o.on)?.value === 'left')),
    JSON.stringify(toolIn(await lastSettings(page))?.options));

  // A second device on the same view profile: hosted, as this one (a plain browser is another
  // profile and keeps its own bar).
  const other = await newPage(browser, { viewport: { width: 1200, height: 800 } }, {}, errors);
  const ol = await until(async () => { const v = await view(other.page); return v.edge === 'left' && atEdge(v, 'left') ? v : null; }, 5000);
  check(`${label}: a second browser follows: its bar is on the left`, !!ol, JSON.stringify(await view(other.page)));

  const n0 = (await calls(page)).length;
  const okRun = await cmd(page, 'runAction', { id: 'tools.pinnedBar', value: 'top' });
  const pt = await pushed(page, 'preview.edge', 'top');
  await sleep(600);
  const vt = await view(page);
  const writes = (await calls(page)).slice(n0);
  check(`${label}: runAction('tools.pinnedBar', 'top') moves the bar to the top, stored, pushed, the tool's top on`,
    okRun === true && atEdge(vt, 'top') && !!pt && (await pipStore(page)).previewEdge === 'top'
    && !!(await pushedTool(page, (x) => x?.options?.find((o) => o.on)?.value === 'top')), JSON.stringify({ okRun, bar: vt.bar, writes }));
  const ot = await until(async () => { const v = await view(other.page); return v.edge === 'top' ? v : null; }, 5000);
  check(`${label}: … and the second browser follows to the top`, !!ot);
  await other.ctx.close();
  await page.screenshot({ path: `${SHOTS}/pinned-place-${label}-top.png` });

  // Hidden: the tool goes; shown again: back.
  await cmd(page, 'setSetting', { id: 'preview.hidden', value: true });
  const gone = await pushedTool(page, (x) => !x);
  check(`${label}: pinned windows hidden: tools.pinnedBar leaves the push, runAction answers false, current 'terminal'`,
    !!gone && (await cmd(page, 'runAction', { id: 'tools.pinnedBar', value: 'bottom' })) === false && !!(await pushedCurrent(page, 'terminal')),
    JSON.stringify(toolIn(await lastSettings(page))));
  await cmd(page, 'setSetting', { id: 'preview.hidden', value: false });
  check(`${label}: shown again: tools.pinnedBar is back`, !!(await pushedTool(page, (x) => !!x)));
  // Only a corner box: the bar is empty, the tool goes.
  await page.evaluate(() => { const m = window.splitManager; const id = m.pip.windowIds()[0]; m.pip.setSlot(id, 'tr'); });
  check(`${label}: the one window floated to a corner (no docked bar): tools.pinnedBar leaves the push`, !!(await pushedTool(page, (x) => !x)),
    JSON.stringify(await page.evaluate(() => window.splitManager.pip._wins.map((x) => [x.windowId, x.slot]))));
  await cmd(page, 'setSetting', { id: 'preview.edge', value: 'bottom' });
  await clearPins(page);
  await ctx.close();
}

const REGION = { toolbar: 'recents', hostControls: ALL, hostInput: true, hostSettings: GROUP_IDS, toolbarPlace: 'panel',
  panelRegion: { x: 487, y: 0, width: 464, height: 669 }, hinge: { x: 467, y: 0, width: 20, height: 669 } };
async function regionPart(browser, errors) {
  const label = 'region';
  const { ctx, page } = await newPage(browser, TOUCH(951, 669), REGION, errors);
  await clearPins(page);
  await cmd(page, 'setSetting', { id: 'preview.hidden', value: false });
  await pinOne(page);
  check(`${label}: showPanel('preview') answers true`, (await cmd(page, 'showPanel', 'preview')) === true);
  await sleep(1200);
  const pl = await page.evaluate(() => window.splitManager.pip.placement);
  check(`${label}: the pinned windows in the panel region: no tools.pinnedBar`, pl === 'region' && !!(await pushedTool(page, (x) => !x)),
    JSON.stringify({ pl, tool: toolIn(await lastSettings(page)) }));
  await clearPins(page);
  await ctx.close();
}

async function fullPart(browser, errors) {
  const label = 'full';
  const { ctx, page } = await newPage(browser, TOUCH(382, 678), { ...FLAT, panelFull: true }, errors);
  await clearPins(page);
  await pinOne(page);
  await sleep(600);
  const opened = await page.evaluate(() => window.splitManager.pip.setFullOpen(true));
  await sleep(1000);
  const fo = await page.evaluate(() => window.splitManager.pip.fullOpen);
  check(`${label}: the full-screen grid open (panelFull): no tools.pinnedBar`, opened !== false && fo && !!(await pushedTool(page, (x) => !x)),
    JSON.stringify({ opened, fo, tool: toolIn(await lastSettings(page)) }));
  await page.evaluate(() => window.splitManager.pip.setFullOpen(false));
  await sleep(500);
  check(`${label}: closed (no docked bar under panelFull either): still none`, !toolIn(await lastSettings(page)));
  await clearPins(page);
  await ctx.close();
}

// The page's own tools tray (unhosted touch).
const trayOpen = (page) => page.evaluate(() => {
  const tb = window.splitManager.toolbar;
  if (!tb.toolsOpen) tb._toggleTools();
});
const trayTool = (page) => page.evaluate(() => {
  const b = window.splitManager.toolbar.shadowRoot.querySelector('.pinbar-wrap > .tbtn');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, name: b.getAttribute('aria-label') };
});
// The choices: on a touch screen a form of its own (tool-form.js), found through _qAll.
const trayMenu = (page) => page.evaluate(() => window.splitManager.toolbar._qAll('.pinbar-menu .mitem').filter((b) => b.getBoundingClientRect().width > 0).map((b) => {
  const r = b.getBoundingClientRect();
  return { label: b.textContent.replace(/\s+/g, ' ').replace('✓', '').trim(), on: b.getAttribute('aria-checked') === 'true', x: r.left + r.width / 2, y: r.top + r.height / 2 };
}));

async function phonePart(browser, errors) {
  const label = 'phone-382';
  const { ctx, page } = await newPage(browser, TOUCH(382, 678), null, errors, { host: false });
  await clearPins(page);
  await page.evaluate(() => { const m = window.splitManager; m.pip.setHidden(false); m.pip.setEdge('bottom'); });
  await pinOne(page);
  await sleep(1200);
  const v0 = await view(page);
  check(`${label}: no host, touch: the bar draws no "⋯" and no dock or hide buttons (the tools tray can be reached)`, v0.bar && !v0.more && v0.dock === 0, JSON.stringify(v0));
  await trayOpen(page);
  await sleep(500);
  const b = await trayTool(page);
  check(`${label}: the tray has "Pinned bar position" (${b?.w}px)`, !!b && b.name === 'Pinned bar position', JSON.stringify(b));
  if (b) await page.touchscreen.tap(b.x, b.y);
  await sleep(500);
  const m = await trayMenu(page);
  check(`${label}: its menu: Move to top / bottom / left / right, bottom ticked`,
    JSON.stringify(m.map((x) => [x.label, x.on])) === JSON.stringify([['Move to top', false], ['Move to bottom', true], ['Move to left', false], ['Move to right', false], ['Float over the terminal', false]]), JSON.stringify(m));
  await page.screenshot({ path: `${SHOTS}/pinned-place-phone-tray.png` });
  const right = m.find((x) => x.label === 'Move to right');
  if (right) await page.touchscreen.tap(right.x, right.y);
  await sleep(800);
  const v = await view(page);
  check(`${label}: Move to right docks it right (bar ${v.bar?.w}px wide of ${v.vw}; the terminals keep ${v.vw - (v.bar?.w || 0)}px), the menu closed`,
    atEdge(v, 'right') && v.edge === 'right' && v.bar.w <= Math.floor(v.vw * 0.75) && !(await trayMenu(page)).length, JSON.stringify({ bar: v.bar }));
  console.log(`size  ${label}: right-docked bar ${v.bar?.w}px of ${v.vw}; the terminals keep ${v.vw - (v.bar?.w || 0)}px`);
  await page.evaluate(() => window.splitManager.pip.setEdge('bottom'));
  await clearPins(page);
  await ctx.close();
}

async function deskPart(browser, errors) {
  const label = 'desk-1400';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, DESK_HOST, errors);
  await clearPins(page);
  for (const [id, v] of [['preview.hidden', false], ['preview.edge', 'bottom']]) await cmd(page, 'setSetting', { id, value: v });
  await pinOne(page);
  await sleep(1200);
  const v0 = await view(page);
  check(`${label}: a mouse: the dock and hide buttons as before, no "⋯"`, v0.bar && v0.dock === 6 && !v0.more, JSON.stringify(v0));
  await trayOpen(page);
  await sleep(400);
  check(`${label}: a mouse: no "Pinned bar position" in the tray (the bar's own buttons do it)`, !(await trayTool(page)));
  await page.evaluate(() => window.splitManager.toolbar._toggleTools());
  await page.evaluate(() => document.querySelector('tmuxtogo-pip').shadowRoot.querySelector('.barctl .bbtn[aria-label="Dock pinned bar to right"]').click());
  const pr = await pushed(page, 'preview.edge', 'right');
  const vr = await view(page);
  check(`${label}: the dock-right button → preview.edge 'right' pushed`, !!pr && atEdge(vr, 'right'), JSON.stringify(vr.bar));
  await cmd(page, 'setSetting', { id: 'preview.edge', value: 'top' });
  await sleep(600);
  const vt = await view(page);
  check(`${label}: setSetting('preview.edge', 'top') moves the bar and lights the dock-top button`,
    atEdge(vt, 'top') && JSON.stringify(vt.active) === JSON.stringify(['Dock pinned bar to top']), JSON.stringify({ bar: vt.bar, active: vt.active }));
  await cmd(page, 'setSetting', { id: 'preview.edge', value: 'bottom' });
  await clearPins(page);
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  const parts = [
    ['flat-portrait', (b, e) => flatPart(b, e, 'flat-portrait', 720, 1100)],
    ['flat-landscape', (b, e) => flatPart(b, e, 'flat-landscape', 1100, 720)],
    ['region', regionPart], ['full', fullPart], ['phone', phonePart], ['desk', deskPart],
  ];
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

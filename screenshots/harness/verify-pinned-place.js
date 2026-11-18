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
// PARTS
//   flat-portrait 720×1100 / flat-landscape 1100×720 touch, a fake host that draws
//     every settings group (hostSettings), no panel region, one window pinned to the
//     bar:
//     • getSettings lists preview.edge "Pinned bar position" with Top / Bottom / Left /
//       Right and the stored value; `current` is 'preview' while the bar is on screen
//       (pushed), 'terminal' with no pins;
//     • setSetting('preview.edge', 'left') moves the bar to the left at once, writes
//       pip.previewEdge and is pushed;
//     • the dock and hide buttons are not drawn (the host draws the settings), the bar's
//       "⋯" is, with a 44 px target; a tap opens "Pinned bar" with Move to top / bottom /
//       left / right (the current one ticked) and Hide pinned windows; Move to top moves
//       the bar (one settings.set, the page's), pushed; Hide hides it (current goes
//       back to 'terminal');
//     • a second browser (no host) follows the edge.
//   phone-382     382×678 touch, no host: the "⋯" replaces the dock and hide buttons;
//     Move to right docks it right; its width is the side's bar size (200 px), the
//     terminal keeps the rest (measured and printed).
//   desk-1400     1400×860 mouse, a fake host without hostSettings: no "⋯"; the dock
//     buttons as before; the dock-right button is pushed as preview.edge 'right', and
//     setSetting('preview.edge', 'top') lights the dock-top button: in sync both ways.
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
  window.webkit = { messageHandlers: { webtmuxHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__webtmuxHostInit = { v: 1, profile };
};
const RECORDER = `
import { stateStore as __wtStore } from './state-store.js';
window.__wtStore = __wtStore;
window.__wtSettingsCalls = [];
{ const __set = settings.set.bind(settings);
  settings.set = (id, value, o) => { window.__wtSettingsCalls.push({ id, value, strict: !!(o && o.strict) }); return __set(id, value, o); }; }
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
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.webtmuxHost?.command(n, a), [name, args]);
const calls = (page) => page.evaluate(() => window.__wtSettingsCalls || []);
const pipStore = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__wtStore?.section('pip') || {})));
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(80); }
  return v;
}
const pushed = (page, id, want) => until(async () => valueIn(await lastSettings(page), id) === want);
const pushedCurrent = (page, want) => until(async () => (await lastSettings(page))?.current === want);

const view = (page) => page.evaluate(() => {
  const pip = document.querySelector('webtmux-pip');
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
// The open item menu's title and rows.
const menu = (page) => page.evaluate(() => {
  const layer = [...document.querySelectorAll('[data-wt-imenu]')].find((l) => l.classList.contains('show'));
  const root = layer?.shadowRoot;
  if (!root) return null;
  return {
    title: root.querySelector('.title')?.textContent.trim() || '',
    rows: [...root.querySelectorAll('.item')].map((b) => {
      const r = b.getBoundingClientRect();
      return { label: b.querySelector('.label')?.textContent.trim(), checked: b.getAttribute('aria-checked') === 'true',
        x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }),
  };
});
async function tapMore(page) {
  const v = await view(page);
  if (!v.more) return false;
  await page.touchscreen.tap(v.more.l + v.more.w / 2, v.more.t + v.more.h / 2);
  await sleep(500);
  return true;
}
async function tapRow(page, label) {
  const m = await menu(page);
  const row = m?.rows.find((r) => r.label === label);
  if (!row) return false;
  await page.touchscreen.tap(row.x, row.y);
  await sleep(700);
  return true;
}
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
  check(`${label}: no pins, current 'terminal'`, !!(await pushedCurrent(page, 'terminal')), JSON.stringify((await lastSettings(page))?.current));
  await pinOne(page);
  await sleep(1200);
  const got = await page.evaluate(() => window.webtmuxHost?.getSettings?.());
  const e = got?.entries?.find((x) => x.id === 'preview.edge');
  check(`${label}: getSettings lists preview.edge "Pinned bar position": Top / Bottom / Left / Right, value bottom, applying`,
    e && e.group === 'preview' && e.label === 'Pinned bar position' && e.kind === 'choice' && e.value === 'bottom' && e.applies === true
    && JSON.stringify(e.options) === JSON.stringify([{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }, { value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]),
    JSON.stringify(e));
  check(`${label}: with the bar on screen, current is 'preview' (getSettings and pushed)`,
    got?.current === 'preview' && !!(await pushedCurrent(page, 'preview')), JSON.stringify({ got: got?.current, pushed: (await lastSettings(page))?.current }));

  const v0 = await view(page);
  check(`${label}: the bar is at the bottom; the dock and hide buttons are not drawn (the host draws the settings); the "⋯" is, 44 px`,
    atEdge(v0, 'bottom') && v0.dock === 0 && v0.more && v0.more.w >= 44 && v0.more.h >= 44, JSON.stringify(v0));

  const ok = await cmd(page, 'setSetting', { id: 'preview.edge', value: 'left' });
  const pl = await pushed(page, 'preview.edge', 'left');
  await sleep(600);
  const vl = await view(page);
  check(`${label}: setSetting('preview.edge', 'left') moves the bar to the left at once (bar ${vl.bar?.w}×${vl.bar?.h}), stored and pushed`,
    ok === true && !!pl && atEdge(vl, 'left') && (await pipStore(page)).previewEdge === 'left', JSON.stringify({ ok, bar: vl.bar, store: (await pipStore(page)).previewEdge }));

  // A second browser follows.
  const other = await newPage(browser, { viewport: { width: 1200, height: 800 } }, null, errors, { host: false });
  const ol = await until(async () => { const v = await view(other.page); return v.edge === 'left' && atEdge(v, 'left') ? v : null; }, 5000);
  check(`${label}: a second browser follows: its bar is on the left`, !!ol, JSON.stringify(await view(other.page)));

  // The bar's "⋯".
  const tapped = await tapMore(page);
  const m = await menu(page);
  check(`${label}: a tap on the bar's "⋯" opens "Pinned bar": Move to top / bottom / left / right (left ticked), Hide pinned windows`,
    tapped && m && m.title === 'Pinned bar'
    && JSON.stringify(m.rows.map((r) => r.label)) === JSON.stringify(['Move to top', 'Move to bottom', 'Move to left', 'Move to right', 'Hide pinned windows'])
    && JSON.stringify(m.rows.map((r) => r.checked)) === JSON.stringify([false, false, true, false, false]), JSON.stringify(m));
  await page.screenshot({ path: `${SHOTS}/pinned-place-${label}-menu.png` });
  const n0 = (await calls(page)).length;
  await tapRow(page, 'Move to top');
  const pt = await pushed(page, 'preview.edge', 'top');
  const vt = await view(page);
  const byPage = (await calls(page)).slice(n0);
  check(`${label}: Move to top moves the bar to the top: one settings.set('preview.edge', 'top') by the page, stored, pushed`,
    atEdge(vt, 'top') && !!pt && byPage.length === 1 && byPage[0].id === 'preview.edge' && byPage[0].value === 'top' && !byPage[0].strict
    && (await pipStore(page)).previewEdge === 'top' && !(await menu(page)), JSON.stringify({ bar: vt.bar, byPage }));
  const ot = await until(async () => { const v = await view(other.page); return v.edge === 'top' ? v : null; }, 5000);
  check(`${label}: … and the second browser follows to the top`, !!ot);
  await other.ctx.close();

  await tapMore(page);
  const m2 = await menu(page);
  check(`${label}: the menu now ticks top`, m2 && m2.rows[0].checked && !m2.rows[2].checked, JSON.stringify(m2?.rows.map((r) => [r.label, r.checked])));
  await tapRow(page, 'Hide pinned windows');
  const vh = await view(page);
  check(`${label}: Hide pinned windows hides the bar (pushed), and current goes back to 'terminal'`,
    vh.hidden && !vh.bar && !!(await pushed(page, 'preview.hidden', true)) && !!(await pushedCurrent(page, 'terminal')), JSON.stringify({ vh, current: (await lastSettings(page))?.current }));
  await cmd(page, 'setSetting', { id: 'preview.hidden', value: false });
  await cmd(page, 'setSetting', { id: 'preview.edge', value: 'bottom' });
  await clearPins(page);
  await ctx.close();
}

async function phonePart(browser, errors) {
  const label = 'phone-382';
  const { ctx, page } = await newPage(browser, TOUCH(382, 678), null, errors, { host: false });
  await clearPins(page);
  await page.evaluate(() => { const m = window.splitManager; m.pip.setHidden(false); m.pip.setEdge('bottom'); });
  await pinOne(page);
  await sleep(1200);
  const v0 = await view(page);
  check(`${label}: no host: the "⋯" replaces the dock and hide buttons on a touch screen`, v0.bar && v0.more && v0.dock === 0, JSON.stringify(v0));
  await tapMore(page);
  await tapRow(page, 'Move to right');
  await sleep(400);
  const v = await view(page);
  check(`${label}: Move to right docks it right (bar ${v.bar?.w}px wide of ${v.vw}; the terminals keep ${v.vw - (v.bar?.w || 0)}px)`,
    atEdge(v, 'right') && v.edge === 'right' && v.bar.w <= Math.floor(v.vw * 0.75), JSON.stringify({ bar: v.bar, app: v.app }));
  console.log(`size  ${label}: right-docked bar ${v.bar?.w}px of ${v.vw}; the terminals keep ${v.vw - (v.bar?.w || 0)}px`);
  await page.screenshot({ path: `${SHOTS}/pinned-place-phone-right.png` });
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
  check(`${label}: a mouse: the dock and hide buttons as before, no "⋯"`, v0.bar && v0.dock === 5 && !v0.more, JSON.stringify(v0));
  await page.evaluate(() => document.querySelector('webtmux-pip').shadowRoot.querySelector('.barctl .bbtn[aria-label="Dock pinned bar to right"]').click());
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
    ['phone', phonePart], ['desk', deskPart],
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

// Verification driver: the host bridge's settings (feature `settings`):
// resources/js/settings-registry.js, resources/js/settings/<group>.js, and the
// setSetting / runAction commands, getSettings() and the `settings` message of
// resources/js/host-bridge.js. Contract: README.md § Host bridge, *Settings*.
//
// A fake native host (window.webkit.messageHandlers.webtmuxHost, recording every
// message). settings-registry.js is served with a recorder around settings.set, so
// the driver sees every write and who made it (the page: strict false; setSetting:
// strict true), and the shared store on window to compare what was written.
//
// PARTS — one per settings group; the group subplans (03–07) append theirs to PARTS
// at the bottom. Each part is async (browser, errors) and calls check().
//
//   expose-closed  466×678 touch (the closed Duo), Exposé over the whole screen:
//     • hello lists `settings` and ends its commands with setSetting, runAction; a
//       settings message follows hello at once; getSettings() equals the last one;
//     • opening Exposé makes current 'expose', pushed;
//     • setSetting('expose.grid', 2) changes the tiles per row and is pushed; back to 3;
//     • a press on the page's own Sort button is pushed;
//     • one code path: each header button (Show, Search, Grid, Sort) writes through
//       settings.set, and setSetting with the same value gives the same store write
//       and the same pushed value;
//     • a change made in a second browser context on the same tmux server is pushed;
//     • bad ids, values and shapes answer false; runAction of an unknown id is false;
//     • hostSettings ['expose']: the header is one row at most HEADER_MAX px high,
//       Search, Grid and Sort are not drawn, no key hints on touch, Show is one
//       compact menu on the same row and changing it writes through the registry;
//       a tap on the filter field reports inputTarget 'field', and typing (the system
//       keyboard the host hands over) filters the tiles, as does command('key');
//       hostSettings [] again draws every control.
//   expose-book    720×1100 touch, Exposé in a bottom panel region (the open Duo):
//     • showPanel('expose'): current 'expose'; setSetting grid 2 changes the rows,
//       rebuilding the grid once; hostSettings ['expose']: one row at most HEADER_MAX
//       px, the filter field takes typing and filters the tiles.
//   no-host        every control drawn as before, no global, no select, no field.
//
// BREAK=onepath serves expose-overlay.js with its header writing the store directly
// (not through settings.set); BREAK=push serves host-bridge.js with the settings
// message cut out. Each must make the driver fail.
// Run exactly like run.sh does, with DRIVER=verify-host-settings.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

// The hosted header's height limit, CSS px: one row (the filter field and the Show
// menu, about 24 px, plus the title's line). The four-row header is ~150 px.
const HEADER_MAX = 36;

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const CLOSED = { toolbar: 'recents', hostControls: ALL, hostInput: true, sidebar: 'floating' };
const BOOK = {
  toolbar: 'recents', hostControls: ALL, hostInput: true,
  panelRegion: { x: 0, y: 560, width: 720, height: 540 }, hinge: { x: 0, y: 550, width: 720, height: 10 },
};
const TOUCH = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { webtmuxHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__webtmuxHostInit = { v: 1, profile };
};

// The recorder appended to settings-registry.js (ES imports are hoisted, so an
// import at the end is fine).
const RECORDER = `
import { stateStore as __wtStore } from './state-store.js';
window.__wtStore = __wtStore;
window.__wtSettingsCalls = [];
{ const __set = settings.set.bind(settings);
  settings.set = (id, value, o) => { window.__wtSettingsCalls.push({ id, value, strict: !!(o && o.strict) }); return __set(id, value, o); }; }
`;

const BREAKS = {
  onepath: ['/js/components/expose-overlay.js', [
    ["settings.set('expose.sort', mode);", "stateStore.patchSection('expose', { sort: mode });"],
    ["settings.set('expose.statusFilter', next);", "stateStore.patchSection('expose', { statusFilter: next });"],
    ["settings.set('expose.searchBuffers', on);", "stateStore.patchSection('expose', { searchBuffers: on });"],
    ["settings.set('expose.grid', density);", "stateStore.patchSection('expose', { grid: density });"],
  ]],
  push: ['/js/host-bridge.js', [["post({ type: 'settings', settings: snap });", '/* BREAK=push */']]],
};

async function newPage(browser, opts, profile, errors, { host = true } = {}) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  await ctx.route('**/js/settings-registry.js', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()) + RECORDER });
  });
  const br = BREAKS[process.env.BREAK];
  if (br) {
    await ctx.route(`**${br[0]}`, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of br[1]) {
        if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a}`);
        body = body.replace(a, b);
      }
      await route.fulfill({ response: res, body });
    });
  }
  if (host) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return { ctx, page };
}

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const settingsMsgs = async (page) => (await msgs(page)).filter((m) => m.type === 'settings');
const lastSettings = async (page) => (await settingsMsgs(page)).at(-1)?.settings || null;
const valueIn = (snap, id) => snap?.entries?.find((e) => e.id === id)?.value;
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.webtmuxHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.webtmuxHost?.setProfile(p), p);
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(80); }
  return v;
}
const pushedValue = (page, id, want, ms) => until(async () => valueIn(await lastSettings(page), id) === want, ms);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].type === 'state' || all[i].type === 'hello') return all[i].state;
  return null;
};

// Exposé's header and grid, as drawn.
const exposeView = (page) => page.evaluate(() => {
  const ex = document.querySelector('webtmux-expose');
  const sr = ex?.shadowRoot;
  const head = sr?.querySelector('.head');
  const hr = head?.getBoundingClientRect();
  const vis = (el) => !!el && el.getBoundingClientRect().width > 0;
  const tiles = [...(sr?.querySelectorAll('.tile') || [])].filter(vis);
  const top0 = tiles[0]?.offsetTop;
  const perRow = tiles.filter((t) => t.offsetTop === top0).length;
  const labels = [...(sr?.querySelectorAll('.head .sort .lbl') || [])].filter(vis).map((l) => l.textContent.trim());
  const chip = sr?.querySelector('.show-chip');
  const field = sr?.querySelector('.filter-field');
  const cr = chip?.getBoundingClientRect();
  return {
    open: !!ex?.open, region: !!ex?.region, density: ex?.density, hostSettings: ex?.hostSettings,
    headH: hr ? Math.round(hr.height) : null, headTop: hr ? Math.round(hr.top) : null, headBottom: hr ? Math.round(hr.bottom) : null,
    labels, tiles: tiles.length, perRow,
    keyHint: [...(sr?.querySelectorAll('.head kbd') || [])].some(vis),
    chip: vis(chip), chipInRow: !!(cr && hr && cr.top >= hr.top - 1 && cr.bottom <= hr.bottom + 1),
    select: !!sr?.querySelector('.show-chip select'), field: vis(field),
    query: ex?._query ?? null,
  };
});
// Press one of the header's segmented buttons by group label and button text.
const pressHeader = (page, group, text) => page.evaluate(([g, t]) => {
  const sr = document.querySelector('webtmux-expose')?.shadowRoot;
  for (const s of sr?.querySelectorAll('.head .sort') || []) {
    if (s.querySelector('.lbl')?.textContent.trim() !== g) continue;
    const b = [...s.querySelectorAll('button')].find((x) => x.textContent.trim() === t);
    if (b) { b.click(); return true; }
  }
  return false;
}, [group, text]);
const calls = (page) => page.evaluate(() => window.__wtSettingsCalls || []);
const storeExpose = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__wtStore?.section('expose') || {})));

async function openExposeFull(page) {
  await page.evaluate(() => window.splitManager.expose.openOverlay());
  await sleep(900);
}

// ---------------------------------------------------------------------------------

async function exposeClosedPart(browser, errors) {
  const label = 'closed-466';
  const { ctx, page } = await newPage(browser, TOUCH(466, 678), CLOSED, errors);
  const all = await msgs(page);
  const hi = all.findIndex((m) => m.type === 'hello');
  const hello = all[hi];
  check(`${label}: hello lists the feature settings`, !!hello?.features?.includes('settings'), JSON.stringify(hello?.features));
  check(`${label}: hello's commands end with setSetting, runAction`,
    JSON.stringify(hello?.commands?.slice(-2)) === JSON.stringify(['setSetting', 'runAction']), JSON.stringify(hello?.commands));
  check(`${label}: hello's profile echoes hostSettings: []`, JSON.stringify(hello?.profile?.hostSettings) === '[]', JSON.stringify(hello?.profile));
  const first = all[hi + 1];
  check(`${label}: a settings message follows hello at once`, first?.type === 'settings' && Array.isArray(first.settings?.entries),
    JSON.stringify(all.slice(hi + 1, hi + 2)).slice(0, 200));
  const got = await page.evaluate(() => window.webtmuxHost.getSettings());
  check(`${label}: getSettings() equals the last settings message`, JSON.stringify(got) === JSON.stringify(await lastSettings(page)),
    JSON.stringify(got).slice(0, 200));
  check(`${label}: the expose group and its four entries`,
    JSON.stringify(got?.groups?.map((g) => g.id)) === JSON.stringify(['expose'])
    && JSON.stringify(got?.entries?.map((e) => e.id)) === JSON.stringify(['expose.statusFilter', 'expose.searchBuffers', 'expose.grid', 'expose.sort'])
    && got.current === 'terminal', JSON.stringify(got?.entries?.map((e) => e.id)));

  // Start from known values (set by the host itself).
  for (const [id, v] of [['expose.statusFilter', 'all'], ['expose.searchBuffers', false], ['expose.grid', 3], ['expose.sort', 'session']]) await cmd(page, 'setSetting', { id, value: v });
  await openExposeFull(page);
  check(`${label}: opening Exposé makes current 'expose', pushed`, !!(await until(async () => (await lastSettings(page))?.current === 'expose')),
    JSON.stringify((await lastSettings(page))?.current));

  // ---- setSetting changes the tiles ----
  const v3 = await exposeView(page);
  const okSet = await cmd(page, 'setSetting', { id: 'expose.grid', value: 2 });
  const pushed2 = await pushedValue(page, 'expose.grid', 2);
  await sleep(500);
  const v2 = await exposeView(page);
  check(`${label}: setSetting('expose.grid', 2) answers true and is pushed`, okSet === true && !!pushed2);
  check(`${label}: … and the grid shows 2 tiles per row (was ${v3.perRow})`, v2.density === 2 && v2.perRow === 2 && v3.perRow === 3, JSON.stringify({ v3: v3.perRow, v2: v2.perRow, tiles: v2.tiles }));
  await cmd(page, 'setSetting', { id: 'expose.grid', value: 3 });
  await pushedValue(page, 'expose.grid', 3);

  // ---- the page's own Sort button is pushed ----
  const pressed = await pressHeader(page, 'Sort', 'Last accessed');
  check(`${label}: a press on the page's own Sort button is pushed`, pressed && !!(await pushedValue(page, 'expose.sort', 'recent')),
    JSON.stringify({ pressed, sort: valueIn(await lastSettings(page), 'expose.sort') }));

  // ---- one code path ----
  const BUTTONS = [
    ['Show', 'Working', 'expose.statusFilter', 'working', 'all'],
    ['Search', 'Names + output', 'expose.searchBuffers', true, false],
    ['Grid', '2×2', 'expose.grid', 2, 3],
    ['Sort', 'Last accessed', 'expose.sort', 'recent', 'session'],
  ];
  for (const [group, text, id, value, reset] of BUTTONS) {
    await cmd(page, 'setSetting', { id, value: reset });
    await pushedValue(page, id, reset);
    const n0 = (await calls(page)).length;
    await pressHeader(page, group, text);
    const pushedPage = await pushedValue(page, id, value);
    const byPage = (await calls(page)).slice(n0);
    const storePage = await storeExpose(page);
    await cmd(page, 'setSetting', { id, value: reset });
    await pushedValue(page, id, reset);
    const n1 = (await calls(page)).length;
    const okHost = await cmd(page, 'setSetting', { id, value });
    const pushedHost = await pushedValue(page, id, value);
    const byHost = (await calls(page)).slice(n1);
    const storeHost = await storeExpose(page);
    check(`${label}: one path: the ${group} button writes through settings.set('${id}', ${JSON.stringify(value)})`,
      byPage.length === 1 && byPage[0].id === id && byPage[0].value === value && byPage[0].strict === false, JSON.stringify(byPage));
    check(`${label}: one path: setSetting with the same value is the same write and the same push (${group})`,
      okHost === true && byHost.length === 1 && byHost[0].id === id && byHost[0].value === value
      && JSON.stringify(storePage) === JSON.stringify(storeHost) && !!pushedPage && !!pushedHost,
      JSON.stringify({ storePage, storeHost, byHost, pushedPage, pushedHost }));
  }
  await cmd(page, 'setSetting', { id: 'expose.grid', value: 3 });

  // ---- a second browser on the same tmux server ----
  const other = await newPage(browser, { viewport: { width: 1200, height: 800 } }, null, errors, { host: false });
  await openExposeFull(other.page);
  const before = valueIn(await lastSettings(page), 'expose.searchBuffers');
  const pressedOther = await pressHeader(other.page, 'Search', before ? 'Names' : 'Names + output');
  const remote = await pushedValue(page, 'expose.searchBuffers', !before, 6000);
  check(`${label}: a change made in a second browser context is pushed`, pressedOther && !!remote,
    JSON.stringify({ pressedOther, before, now: valueIn(await lastSettings(page), 'expose.searchBuffers') }));
  await other.ctx.close();
  await cmd(page, 'setSetting', { id: 'expose.searchBuffers', value: false });

  // ---- refusals ----
  const bad = [];
  for (const a of [{ id: 'expose.nope', value: 1 }, { id: 'expose.grid', value: 4 }, { id: 'expose.grid', value: '2' },
    { id: 'expose.sort', value: null }, { id: 'expose.statusFilter', value: 'busy' }, 'expose.grid', null, 7]) {
    if ((await cmd(page, 'setSetting', a)) !== false) bad.push(a);
  }
  if ((await cmd(page, 'runAction', 'expose.nope')) !== false) bad.push('runAction expose.nope');
  if ((await cmd(page, 'runAction', 'expose.grid')) !== false) bad.push('runAction expose.grid');
  check(`${label}: bad ids, values and shapes answer false`, bad.length === 0, JSON.stringify(bad));

  // ---- taken over: hostSettings ['expose'] ----
  await cmd(page, 'setSetting', { id: 'expose.statusFilter', value: 'all' });
  await pushedValue(page, 'expose.statusFilter', 'all');
  await sleep(400);
  const plainView = await exposeView(page);
  await setProfile(page, { ...CLOSED, hostSettings: ['expose'] });
  await sleep(500);
  const echo = (await msgs(page)).filter((m) => m.type === 'profile').at(-1);
  const hv = await exposeView(page);
  check(`${label}: taking the settings over keeps the tiles (${plainView.tiles})`, plainView.tiles > 0 && hv.tiles === plainView.tiles,
    JSON.stringify({ before: plainView.tiles, after: hv.tiles }));
  check(`${label}: the profile echo keeps hostSettings ['expose']`, JSON.stringify(echo?.profile?.hostSettings) === JSON.stringify(['expose']), JSON.stringify(echo?.profile?.hostSettings));
  check(`${label}: hosted, the header is one row ≤ ${HEADER_MAX}px (was ${plainView.headH}px)`,
    hv.headH !== null && hv.headH <= HEADER_MAX, JSON.stringify({ hosted: hv.headH, plain: plainView.headH }));
  check(`${label}: hosted, Search, Grid and Sort are not drawn, nor the key hints`,
    !hv.labels.some((l) => ['Search', 'Grid', 'Sort'].includes(l)) && !hv.keyHint, JSON.stringify(hv.labels));
  check(`${label}: hosted, Show is one compact menu on the same row, and a filter field`, hv.chip && hv.chipInRow && hv.select && hv.field, JSON.stringify(hv));
  const n0 = (await calls(page)).length;
  await page.locator('webtmux-expose .show-chip select').selectOption('working');
  const byChip = (await calls(page)).slice(n0);
  check(`${label}: the Show menu writes through settings.set and is pushed`,
    byChip.length === 1 && byChip[0].id === 'expose.statusFilter' && byChip[0].value === 'working' && !!(await pushedValue(page, 'expose.statusFilter', 'working')),
    JSON.stringify(byChip));
  await cmd(page, 'setSetting', { id: 'expose.statusFilter', value: 'all' });
  await sleep(400);

  // ---- the filter field takes the keyboard ----
  const total = (await exposeView(page)).tiles;
  await page.locator('webtmux-expose .filter-field').tap();
  const st = await until(async () => { const s = await lastState(page); return s?.inputTarget === 'field' ? s : null; });
  check(`${label}: a tap on the filter field reports inputTarget 'field' (the host hands over the keyboard)`, !!st,
    JSON.stringify((await lastState(page))?.inputTarget));
  await page.keyboard.type('zzqqnomatch');
  await sleep(500);
  const none = await exposeView(page);
  await page.keyboard.press('Escape');   // clears the filter, the field keeps focus
  await sleep(300);
  await page.keyboard.type('panes');
  await sleep(500);
  const some = await exposeView(page);
  check(`${label}: typing in the field filters the tiles`, none.tiles === 0 && some.tiles >= 1 && some.tiles < total && some.query === 'panes',
    JSON.stringify({ total, none: none.tiles, some: some.tiles, q: some.query }));
  await page.keyboard.press('Escape');
  await sleep(300);
  for (const k of 'zzqq') await cmd(page, 'key', { key: k });
  await sleep(500);
  const byKey = await exposeView(page);
  check(`${label}: command('key') per character filters the tiles too`, byKey.query === 'zzqq' && byKey.tiles === 0, JSON.stringify({ q: byKey.query, tiles: byKey.tiles }));
  await page.keyboard.press('Escape');

  // ---- given back ----
  await setProfile(page, CLOSED);
  await sleep(500);
  const back = await exposeView(page);
  check(`${label}: hostSettings [] again draws every control (Show, Search, Grid, Sort)`,
    JSON.stringify(back.labels) === JSON.stringify(['Show', 'Search', 'Grid', 'Sort']) && !back.select && !back.field, JSON.stringify(back.labels));
  await ctx.close();
}

async function exposeBookPart(browser, errors) {
  const label = 'book-720';
  const { ctx, page } = await newPage(browser, TOUCH(720, 1100), BOOK, errors);
  await cmd(page, 'setSetting', { id: 'expose.grid', value: 3 });
  check(`${label}: showPanel('expose') answers true`, (await cmd(page, 'showPanel', 'expose')) === true);
  await sleep(900);
  check(`${label}: current 'expose' (Exposé in the panel region), pushed`, !!(await until(async () => (await lastSettings(page))?.current === 'expose')));
  const v3 = await exposeView(page);
  await page.evaluate(() => {
    const ex = window.splitManager.expose;
    window.__rebuilds = 0;
    const orig = ex._rebuild.bind(ex);
    ex._rebuild = (...a) => { window.__rebuilds += 1; return orig(...a); };
  });
  await cmd(page, 'setSetting', { id: 'expose.grid', value: 2 });
  await pushedValue(page, 'expose.grid', 2);
  await sleep(1200);
  const v2 = await exposeView(page);
  const rebuilds = await page.evaluate(() => window.__rebuilds);
  check(`${label}: in the region, setSetting grid 2 gives 2 tiles per row (was ${v3.perRow})`, v2.region && v2.perRow === 2 && v3.perRow === 3, JSON.stringify({ v3: v3.perRow, v2: v2.perRow }));
  check(`${label}: one setSetting rebuilds the grid once`, rebuilds === 1, `rebuilds=${rebuilds}`);
  await cmd(page, 'setSetting', { id: 'expose.grid', value: 3 });

  const plainView = await exposeView(page);
  await setProfile(page, { ...BOOK, hostSettings: ['expose'] });
  await sleep(600);
  const hv = await exposeView(page);
  check(`${label}: hosted, the header in the half view is one row ≤ ${HEADER_MAX}px (was ${plainView.headH}px)`,
    hv.region && hv.headH !== null && hv.headH <= HEADER_MAX && hv.chipInRow && hv.field
    && !hv.labels.some((l) => ['Search', 'Grid', 'Sort'].includes(l)) && !hv.keyHint, JSON.stringify({ hosted: hv.headH, plain: plainView.headH, labels: hv.labels }));
  check(`${label}: taking the settings over keeps the tiles (${plainView.tiles})`, plainView.tiles > 0 && hv.tiles === plainView.tiles,
    JSON.stringify({ before: plainView.tiles, after: hv.tiles }));
  const total = hv.tiles;
  await page.locator('webtmux-expose .filter-field').tap();
  const st = await until(async () => { const s = await lastState(page); return s?.inputTarget === 'field' ? s : null; });
  await page.keyboard.type('panes');
  await sleep(500);
  const some = await exposeView(page);
  check(`${label}: a tap on the filter field gives 'field', and typing filters the tiles`, !!st && some.tiles >= 1 && some.tiles < total,
    JSON.stringify({ field: !!st, total, some: some.tiles, q: some.query }));
  await ctx.close();
}

async function noHostPart(browser, errors) {
  const label = 'no-host';
  const { ctx, page } = await newPage(browser, TOUCH(466, 678), null, errors, { host: false });
  const g = await page.evaluate(() => ({ host: 'webtmuxHost' in window, ok: !!window.splitManager }));
  await openExposeFull(page);
  const v = await exposeView(page);
  check(`${label}: no global, and every control drawn as before (Show, Search, Grid, Sort, no menu, no field)`,
    !g.host && g.ok && JSON.stringify(v.labels) === JSON.stringify(['Show', 'Search', 'Grid', 'Sort']) && !v.select && !v.field,
    JSON.stringify({ g, labels: v.labels, select: v.select, field: v.field }));
  const n0 = (await calls(page)).length;
  await pressHeader(page, 'Grid', '2×2');
  await sleep(400);
  const v2 = await exposeView(page);
  check(`${label}: the page's Grid button still works (through the registry)`, v2.density === 2 && (await calls(page)).length === n0 + 1, JSON.stringify({ d: v2.density }));
  await pressHeader(page, 'Grid', '3×3');
  await ctx.close();
}

// The group subplans append their part here.
const PARTS = [exposeClosedPart, exposeBookPart, noHostPart];

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  for (const part of PARTS) await part(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

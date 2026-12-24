// Verification driver: the host bridge's settings (feature `settings`):
// resources/js/settings-registry.js, resources/js/settings/<group>.js, and the
// setSetting / runAction commands, getSettings() and the `settings` message of
// resources/js/host-bridge.js. Contract: README.md § Host bridge, *Settings*.
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, recording every
// message). settings-registry.js is served with a recorder around settings.set, so
// the driver sees every write and who made it (the page: strict false; setSetting:
// strict true), and the shared store on window to compare what was written.
//
// PARTS — one or more per settings group, appended to PARTS at the bottom (subplans
// 03–07 added theirs). Each part is async (browser, errors) and calls check().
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
//     • on touch Exposé draws the compact header (expose-compact.js): the option
//       buttons above are pressed in the sheet its options button opens;
//     • hostSettings ['expose']: the header is one row at most HEADER_MAX px high,
//       no option rows, no key hints, no Show menu; the filter field and the options
//       button on the row, and the button posts openSettings (no sheet);
//       a tap on the filter field reports inputTarget 'field', and typing (the system
//       keyboard the host hands over) filters the tiles, as does command('key');
//       hostSettings [] again: the button opens the sheet with every control.
//   expose-book    720×1100 touch, Exposé in a bottom panel region (the open Duo):
//     • showPanel('expose'): current 'expose'; setSetting grid 2 changes the rows,
//       rebuilding the grid once; hostSettings ['expose']: one row at most HEADER_MAX
//       px, the filter field takes typing and filters the tiles.
//   no-host        no global; compact on touch, the sheet holds every control and its Grid works.
//   sidebar-desk   1400×860, a host with buttons (no region, no floating): the group's
//     entries; current 'sidebar' when open; setSetting('sidebar.tree', 'all') lists
//     every session; one code path for session|all, float|mount, pin|auto; a second
//     browser's change is pushed; hostSettings ['sidebar'] draws no switch.
//   sidebar-book   720×1100 touch, the sidebar in the panel region: float|mount and
//     pin|auto applies false with the reason, setSetting refused, not drawn; tree
//     pushed; hostSettings ['sidebar']: no switch, no hint, the typed filter works.
//   sidebar-closed 466×678 touch, sidebar 'floating': the two forced switches applies
//     false with their reasons; one code path for side|bottom (local storage);
//     hostSettings ['sidebar']: no switch, no hint.
//   sidebar-no-host every switch and the hint drawn; float|mount works.
//   preview-desk   1400×860 hosted: the group's entries and range limits; edge moves the
//     bar, barSize sizes it (each axis its own), corner picks the next pin's corner;
//     one code path for two dock buttons, hide and the grip; hostSettings ['preview']
//     drops the dock and hide buttons, the grip still works.
//   preview-book   720×1100 touch, the preview in the panel region: current 'preview';
//     edge and size applies false with the reason, setSetting refused.
//   preview-no-host the dock buttons and grip drawn; dock-left and hide work.
//   toolbar-desk   1400×860, a host with no buttons: the toolbar and tools groups (nine
//     actions in SURFACES.host order); recentMax changes the tabs, the label toggles their text,
//     showBuild draws the chip, saveDir is stored; runAction split / expose / find /
//     clearRecents do what the tray does; one code path for the recents menu's + and
//     Show session and the tray's Exposé, shortcuts and Left | right; hostSettings
//     ['toolbar']: no recents option rows (Clear stays), toggleTools works; ['toolbar',
//     'tools']: no ⋯, toggleTools answers false and the tray stays in.
//   toolbar-closed 466×678 touch, the host lists the tools: save, the scrollback (a Terminal setting) and find each
//     open their form alone (tool-form.js), on screen, the tray closed; clearRecents asks
//     in a form of its own, on screen. (verify-tool-forms.js covers the forms in depth.)
//   toolbar-no-host the ⋯ button, every recents row; the Exposé button works.
//   terminal-desk  1400×860: the nine entries and their scopes; the probed font list;
//     fontSize sizes xterm's cell, theme recolours it, mouseMode moves to the view;
//     another browser's size is not pushed (device); one code path for six menu rows;
//     fontCustom leads the font; hostSettings ['terminal'] drops the Mouse capture &
//     text tool; webgl is stored and, after a reload, the WebGL addon is fetched.
//   terminal-closed 466×678 touch: fontSize pushed; the tool goes from the tray.
//   terminal-no-host the menu drawn; Bigger text works.
//   tmux-desk      1400×860, each answer checked with tmux itself: the group's values
//     arrive from tmux; statusLine on and off, pushed after the reply; a tmux
//     set-option from outside is pushed (the page re-asks every 5 s); one code path for
//     the status line and clipboard rows; historyLimit sets history-limit; hostSettings
//     ['tmux'] drops the menu's tmux rows (the connection details stay), ['terminal'] the
//     scrollback form's New windows rows; read-only: applies false, setSetting false.
//   tmux-closed    466×678 touch: statusLine pushed; openStatus without the tmux rows.
//   tmux-no-host   the rows drawn; the status line row works.
//
// BREAK=onepath serves expose-overlay.js with its header writing the store directly
// (not through settings.set); BREAK=push serves host-bridge.js with the settings
// message cut out; BREAK=sidebar serves sidebar.js with its switches writing the
// store (and local storage) directly; BREAK=preview serves pip-overlay.js with its dock,
// hide and grip calling the preview's setters directly; BREAK=tools serves toolbar.js
// with tray buttons and the recents + bypassing the registry; BREAK=terminal serves it
// with the size, theme and mouse rows calling the manager; BREAK=tmux serves it with
// the status menu's rows calling the manager. Each must make the driver fail.
// Run exactly like run.sh does, with DRIVER=verify-host-settings.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 1500000).unref();

// The compact header's height limit, CSS px: one row (the filter field and the options
// button, 28 px). The four-row header is ~150 px.
const HEADER_MAX = 36;

// The registry's groups, in the order the page lists them (each group subplan adds its own).
const GROUP_IDS = ['expose', 'sidebar', 'preview', 'appearance', 'terminal', 'tmux', 'toolbar', 'tools', 'diagnostics', 'profile'];

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const CLOSED = { toolbar: 'recents', hostControls: ALL, hostInput: true, sidebar: 'floating' };
const BOOK = {
  toolbar: 'recents', hostControls: ALL, hostInput: true,
  panelRegion: { x: 0, y: 560, width: 720, height: 540 }, hinge: { x: 0, y: 550, width: 720, height: 10 },
};
const TOUCH = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

// The recorder appended to settings-registry.js (ES imports are hoisted, so an
// import at the end is fine).
const RECORDER = `
import { stateStore as __ttgStore, commonStore as __ttgCommon } from './state-store.js';
window.__ttgStore = __ttgStore;
window.__ttgCommon = __ttgCommon;
window.__ttgSettingsCalls = [];
{ const __set = settings.set.bind(settings);
  settings.set = (id, value, o) => { window.__ttgSettingsCalls.push({ id, value, strict: !!(o && o.strict) }); return __set(id, value, o); }; }
window.__ttgSettingsRuns = [];
{ const __run = settings.run.bind(settings);
  settings.run = (id, value, ctx) => { window.__ttgSettingsRuns.push({ id, value: value === undefined ? null : value, page: !!ctx || !window.__ttgHostCall }); return __run(id, value, ctx); }; }
`;

const BREAKS = {
  onepath: ['/js/components/expose-overlay.js', [
    ["settings.set('expose.sort', mode);", "stateStore.patchSection('expose', { sort: mode });"],
    ["settings.set('expose.statusFilter', next);", "stateStore.patchSection('expose', { statusFilter: next });"],
    ["settings.set('expose.searchBuffers', on);", "stateStore.patchSection('expose', { searchBuffers: on });"],
    ["settings.set('expose.grid', density);", "stateStore.patchSection('expose', { grid: density });"],
  ]],
  push: ['/js/host-bridge.js', [["post({ type: 'settings', settings: snap });", '/* BREAK=push */']]],
  sidebar: ['/js/components/sidebar.js', [
    ["settings.set('sidebar.overlay', toMount ? 'mount' : 'float');", "stateStore.patchSection('sidebar', { overlay: toMount });"],
    ["settings.set('sidebar.tree', this.treeView ? 'session' : 'all');", "stateStore.patchSection('sidebar', { tree: !this.treeView });"],
    ["settings.set('sidebar.bottomBar', this.bottomBar ? 'side' : 'bottom');",
      "stateStore.patchSection('look', { 'tmuxtogo-bottom-bar': this.bottomBar ? null : '1' }), window.dispatchEvent(new CustomEvent('tmuxtogo-bottom-bar', { detail: { on: !this.bottomBar } }));"],
  ]],
  preview: ['/js/components/pip-overlay.js', [
    ["settings.set('preview.edge', e);", 'this.setEdge(e);'],
    ["settings.set('preview.hidden', true);", 'this.setHidden(true);'],
    ["if (!settings.set('preview.barSize', this._thick))", 'if (this.setBarThick(this._thick))'],
  ]],
  tools: ['/js/components/toolbar.js', [
    ["settings.run('tools.expose');", 'this.manager?.expose?.toggle();'],
    ["settings.run('tools.split', `${dir}${span ? 'Span' : ''}`);", 'this.splitMenuOpen = false; this.manager?.splitAdd(dir, { span });'],
    ["settings.run('tools.shortcuts');", 'this.manager?.shortcuts?.toggle();'],
    ["settings.set('toolbar.recentMax', next);", "stateStore.patchSection('toolbar', { recentMax: next });"],
  ]],
  terminal: ['/js/components/toolbar.js', [
    ["settings.set('terminal.fontSize', clampFontSize(px + d));", 'this.manager?.setFontSize?.(clampFontSize(px + d));'],
    ["settings.set('terminal.appearance', a)", 'this.manager?.setAppearance?.(a)'],
    ["(m) => settings.set('terminal.mouseMode', m)", '(m) => this.setMouseMode(m)'],
  ]],
  tmux: ['/js/components/toolbar.js', [
    ["settings.set('tmux.statusLine', !on);", 'this.manager?.setTmuxStatusBar?.(!on);'],
    ["settings.set('tmux.clipboard', !on);", 'this.manager?.setTmuxClipboard?.(!on);'],
  ]],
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
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p);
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
  const ex = document.querySelector('tmuxtogo-expose');
  const sr = ex?.shadowRoot;
  const head = sr?.querySelector('.head');
  const hr = head?.getBoundingClientRect();
  const vis = (el) => !!el && el.getBoundingClientRect().width > 0;
  const tiles = [...(sr?.querySelectorAll('.tile') || [])].filter(vis);
  // Per row on the shown page of the tile grid: cells are placed absolutely, so rows are read
  // from the cells' rectangles (reading order, data-at), only the page in view.
  const sc = sr?.querySelector('.grid .tg-scroller')?.getBoundingClientRect();
  const box = (t) => (t.closest('.tg-cell') || t).getBoundingClientRect();
  const shown = tiles.filter((t) => { const b = box(t); return !sc || (b.left >= sc.left - 1 && b.right <= sc.right + 1 && b.top >= sc.top - 1 && b.bottom <= sc.bottom + 1); })
    .sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at));
  const top0 = shown[0] ? Math.round(box(shown[0]).top) : 0;
  const perRow = shown.filter((t) => Math.abs(Math.round(box(t).top) - top0) <= 1).length;
  const labels = [...(sr?.querySelectorAll('.head .sort .lbl') || [])].filter(vis).map((l) => l.textContent.trim());
  const chip = sr?.querySelector('.show-chip');
  const field = sr?.querySelector('.filter-field');
  const opts = sr?.querySelector('.head .opts');
  const or = opts?.getBoundingClientRect();
  const cr = chip?.getBoundingClientRect();
  return {
    open: !!ex?.open, region: !!ex?.region, density: ex?.density, hostSettings: ex?.hostSettings,
    headH: hr ? Math.round(hr.height) : null, headTop: hr ? Math.round(hr.top) : null, headBottom: hr ? Math.round(hr.bottom) : null,
    labels, tiles: tiles.length, perRow,
    keyHint: [...(sr?.querySelectorAll('.head kbd') || [])].some(vis),
    chip: vis(chip), chipInRow: !!(cr && hr && cr.top >= hr.top - 1 && cr.bottom <= hr.bottom + 1),
    select: !!sr?.querySelector('.show-chip select'), field: vis(field),
    opts: vis(opts), optsInRow: !!(or && hr && or.top >= hr.top - 1 && or.bottom <= hr.bottom + 1),
    sheet: vis(sr?.querySelector('.sheet')),
    sheetLabels: [...(sr?.querySelectorAll('.sheet .sort .lbl') || [])].map((l) => l.textContent.trim()),
    query: ex?._query ?? null,
  };
});
// Press one of the header's segmented buttons by group label and button text — in the
// compact header's options sheet (opened first) when the header is compact.
const pressHeader = (page, group, text) => page.evaluate(([g, t]) => {
  const ex = document.querySelector('tmuxtogo-expose');
  const sr = ex?.shadowRoot;
  if (sr?.querySelector('.head.compact') && !sr.querySelector('.sheet')) {
    sr.querySelector('.head .opts')?.click();
    ex.performUpdate?.();
  }
  for (const s of sr?.querySelectorAll('.head .sort, .sheet .sort') || []) {
    if (s.querySelector('.lbl')?.textContent.trim() !== g) continue;
    const b = [...s.querySelectorAll('button')].find((x) => x.textContent.trim() === t);
    if (b) { b.click(); return true; }
  }
  return false;
}, [group, text]);
const calls = (page) => page.evaluate(() => window.__ttgSettingsCalls || []);
const storeExpose = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__ttgStore?.section('expose') || {})));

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
  // Present and in order, setSetting right before runAction; later features (compose's
  // pasteDraft) append their own commands after them.
  const cmds = hello?.commands || [];
  const iSet = cmds.indexOf('setSetting');
  check(`${label}: hello's commands have setSetting, runAction, in that order`,
    iSet >= 0 && cmds[iSet + 1] === 'runAction', JSON.stringify(hello?.commands));
  check(`${label}: hello's profile echoes hostSettings: []`, JSON.stringify(hello?.profile?.hostSettings) === '[]', JSON.stringify(hello?.profile));
  const first = all[hi + 1];
  check(`${label}: a settings message follows hello at once`, first?.type === 'settings' && Array.isArray(first.settings?.entries),
    JSON.stringify(all.slice(hi + 1, hi + 2)).slice(0, 200));
  const got = await page.evaluate(() => window.tmuxToGoHost.getSettings());
  check(`${label}: getSettings() equals the last settings message`, JSON.stringify(got) === JSON.stringify(await lastSettings(page)),
    JSON.stringify(got).slice(0, 200));
  check(`${label}: the groups in order, and the expose group's nine entries (four, then the Work Queue's five chips)`,
    JSON.stringify(got?.groups?.map((g) => g.id)) === JSON.stringify(GROUP_IDS)
    && JSON.stringify(got?.entries?.filter((e) => e.group === 'expose').map((e) => e.id)) === JSON.stringify(['expose.statusFilter', 'expose.searchBuffers', 'expose.grid', 'expose.sort', 'expose.queueAttention', 'expose.queueIdle', 'expose.queueBackground', 'expose.queueWorking', 'expose.queueNone'])
    && got.groups.every((g) => typeof g.label === 'string' && g.label)
    && got.entries.every((e) => GROUP_IDS.includes(e.group) && (e.id.startsWith(`${e.group}.`) || (e.group === 'appearance' && e.id.startsWith('terminal.'))))
    && got.current === 'terminal', JSON.stringify({ groups: got?.groups, ids: got?.entries?.map((e) => e.id) }));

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
  // 466×678 is phone-sized: 3×3 (adaptive) already lays out 2×2 here (README § Windows
  // Mosaic), so the tiles per row stay 2 and the density is what changes.
  check(`${label}: … and the grid shows 2 tiles per row (3×3 (adaptive) was ${v3.perRow} per row, phone-sized)`, v3.density === 3 && v2.density === 2 && v2.perRow === 2 && v3.perRow === 2, JSON.stringify({ v3: v3.perRow, v2: v2.perRow, tiles: v2.tiles }));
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
    const byPage = (await calls(page)).slice(n0).filter((c) => c.id === id);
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

  // ---- a second device on the same view profile (a hosted page: iphone-default, as this one;
  // a plain browser is desktop-default and does not share these settings) ----
  const other = await newPage(browser, { viewport: { width: 1200, height: 800 } }, {}, errors);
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
  check(`${label}: hosted, no Show menu; the filter field and the options button on the row`, !hv.chip && !hv.select && hv.field && hv.opts && hv.optsInRow, JSON.stringify(hv));
  check(`${label}: the host taking the group over closes the page's options sheet`, !hv.sheet);
  const nOpen = (await msgs(page)).filter((m) => m.type === 'openSettings').length;
  await page.locator('tmuxtogo-expose .head .opts').tap();
  await sleep(400);
  const opened = (await msgs(page)).filter((m) => m.type === 'openSettings').slice(nOpen);
  check(`${label}: hosted, the options button posts openSettings for 'expose' and opens no sheet`,
    opened.length === 1 && opened[0].group === 'expose' && !(await exposeView(page)).sheet, JSON.stringify(opened));

  // ---- the filter field takes the keyboard ----
  const total = (await exposeView(page)).tiles;
  await page.locator('tmuxtogo-expose .filter-field').tap();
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
  await page.locator('tmuxtogo-expose .head .opts').tap();
  await sleep(400);
  const backSheet = await exposeView(page);
  check(`${label}: hostSettings [] again: the options button opens the sheet with every control (Show, Search, Grid, Sort)`,
    back.opts && backSheet.sheet && JSON.stringify(backSheet.sheetLabels) === JSON.stringify(['Show', 'Search', 'Grid', 'Sort']) && !back.select,
    JSON.stringify({ labels: backSheet.sheetLabels, sheet: backSheet.sheet }));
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
    hv.region && hv.headH !== null && hv.headH <= HEADER_MAX && hv.optsInRow && hv.field
    && !hv.labels.some((l) => ['Search', 'Grid', 'Sort'].includes(l)) && !hv.keyHint, JSON.stringify({ hosted: hv.headH, plain: plainView.headH, labels: hv.labels }));
  check(`${label}: taking the settings over keeps the tiles (${plainView.tiles})`, plainView.tiles > 0 && hv.tiles === plainView.tiles,
    JSON.stringify({ before: plainView.tiles, after: hv.tiles }));
  const total = hv.tiles;
  await page.locator('tmuxtogo-expose .filter-field').tap();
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
  const g = await page.evaluate(() => ({ host: 'tmuxToGoHost' in window, ok: !!window.splitManager }));
  await openExposeFull(page);
  const v = await exposeView(page);
  await page.locator('tmuxtogo-expose .head .opts').tap();
  await sleep(400);
  const vs = await exposeView(page);
  check(`${label}: no global; on touch the compact header, and its sheet holds every control (Show, Search, Grid, Sort; no menu)`,
    !g.host && g.ok && v.opts && v.field && vs.sheet && JSON.stringify(vs.sheetLabels) === JSON.stringify(['Show', 'Search', 'Grid', 'Sort']) && !v.select,
    JSON.stringify({ g, labels: vs.sheetLabels, sheet: vs.sheet, select: v.select }));
  const n0 = (await calls(page)).length;
  await pressHeader(page, 'Grid', '2×2');
  await sleep(400);
  const v2 = await exposeView(page);
  check(`${label}: the page's Grid button still works (through the registry)`, v2.density === 2 && (await calls(page)).length === n0 + 1, JSON.stringify({ d: v2.density }));
  await pressHeader(page, 'Grid', '3×3');
  await ctx.close();
}


// ---- sidebar (subplan 03) ----------------------------------------------------------

// The windows sidebar as drawn: its switches (segmented buttons, text squashed:
// 'sessionall', 'floatmount', 'sidebottom'), the hint, the rows.
const sbView = (page) => page.evaluate(async () => {
  const look = (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look');
  const sb = window.splitManager?.sidebar;
  const sr = sb?.shadowRoot;
  const vis = (el) => !!el && el.getBoundingClientRect().width > 0;
  const segs = [...(sr?.querySelectorAll('.mode-btn.seg') || [])].filter(vis).map((b) => b.textContent.replace(/\s+/g, ''));
  return {
    open: sb ? sb.collapsed === false : false, region: !!sb?.region, overlay: !!sb?.overlay, pinned: !!sb?.pinned, tree: !!sb?.treeView,
    bottomBar: !!sb?.bottomBar, hostSettings: sb?.hostSettings,
    segs, hint: vis(sr?.querySelector('.shortcut-hint')), modeRow: !!sr?.querySelector('.mode-row'), viewRow: !!sr?.querySelector('.view-row'),
    sessionRows: [...(sr?.querySelectorAll('.srow-tab') || [])].filter(vis).length,
    windowRows: [...(sr?.querySelectorAll('.window-tab.has-kill') || [])].filter(vis).length,
    chip: vis(sr?.querySelector('.filter-chip')),
    ls: look['tmuxtogo-bottom-bar'] ?? null,   // the view profile's look (subplan 03)
  };
});
const pressSeg = (page, text) => page.evaluate((t) => {
  const sr = window.splitManager?.sidebar?.shadowRoot;
  const b = [...(sr?.querySelectorAll('.mode-btn.seg') || [])].find((x) => x.textContent.replace(/\s+/g, '') === t);
  if (b) { b.click(); return true; }
  return false;
}, text);
const storeSection = (page, name) => page.evaluate((n) => JSON.parse(JSON.stringify(window.__ttgStore?.section(n) || {})), name);
const entryIn = (snap, id) => snap?.entries?.find((e) => e.id === id) || null;

// One code path for a page control: from `reset`, `press()` must make exactly one
// settings.set(id, value) (strict false) and push the value; then from `reset`
// again setSetting(id, value) must make the same write (`readWrite()` reads what
// was written: the store section, local storage …) and push the same value.
async function onePath(page, label, what, id, value, reset, press, readWrite) {
  await cmd(page, 'setSetting', { id, value: reset });
  await pushedValue(page, id, reset);
  await sleep(250);
  const n0 = (await calls(page)).length;
  const pressed = await press();
  const pushedPage = await pushedValue(page, id, value);
  const byPage = (await calls(page)).slice(n0).filter((c) => c.id === id);
  const wPage = await readWrite();
  await cmd(page, 'setSetting', { id, value: reset });
  await pushedValue(page, id, reset);
  await sleep(250);
  const n1 = (await calls(page)).length;
  const okHost = await cmd(page, 'setSetting', { id, value });
  const pushedHost = await pushedValue(page, id, value);
  const byHost = (await calls(page)).slice(n1);
  const wHost = await readWrite();
  check(`${label}: one path: ${what} writes through settings.set('${id}', ${JSON.stringify(value)})`,
    pressed !== false && byPage.length === 1 && byPage[0].id === id && byPage[0].value === value && byPage[0].strict === false, JSON.stringify({ pressed, byPage }));
  check(`${label}: one path: setSetting with the same value is the same write and the same push (${what})`,
    okHost === true && byHost.length === 1 && byHost[0].id === id && JSON.stringify(wPage) === JSON.stringify(wHost) && !!pushedPage && !!pushedHost,
    JSON.stringify({ wPage, wHost, byHost, pushedPage, pushedHost }));
}

const DESK_HOST = { toolbar: 'recents', hostControls: ALL };

// 1400×860, a host with its buttons but no region and no floating: every switch applies.
async function sidebarDeskPart(browser, errors) {
  const label = 'sidebar-desk';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, DESK_HOST, errors);
  for (const [id, v] of [['sidebar.tree', 'session'], ['sidebar.overlay', 'float'], ['sidebar.pinned', 'pin'], ['sidebar.bottomBar', 'side']]) await cmd(page, 'setSetting', { id, value: v });
  if (!(await sbView(page)).open) await cmd(page, 'toggleSidebar');
  check(`${label}: the open sidebar makes current 'sidebar', pushed`, !!(await until(async () => (await lastSettings(page))?.current === 'sidebar')),
    JSON.stringify((await lastSettings(page))?.current));
  const snap = await lastSettings(page);
  check(`${label}: the sidebar group: four settings, New session and Clipboard entries, all applying`,
    JSON.stringify(snap?.entries?.filter((e) => e.group === 'sidebar').map((e) => [e.id, e.kind, e.scope, e.applies]))
    === JSON.stringify([['sidebar.tree', 'choice', 'shared', true], ['sidebar.overlay', 'choice', 'shared', true], ['sidebar.pinned', 'choice', 'shared', true],
      ['sidebar.bottomBar', 'choice', 'device', true], ['sidebar.newSession', 'action', 'tmux', true], ['sidebar.clipboardEntries', 'range', 'shared', true], ['sidebar.captureEntries', 'range', 'shared', true]]), JSON.stringify(snap?.entries?.filter((e) => e.group === 'sidebar')));
  const v0 = await sbView(page);
  check(`${label}: every switch is drawn`, ['sessionall', 'floatmount', 'sidebottom'].every((x) => v0.segs.includes(x)) && v0.hint, JSON.stringify(v0));

  // setSetting('sidebar.tree', 'all') lists every session with its windows.
  const okTree = await cmd(page, 'setSetting', { id: 'sidebar.tree', value: 'all' });
  const pushedTree = await pushedValue(page, 'sidebar.tree', 'all');
  const vt = await until(async () => { const v = await sbView(page); return v.tree && v.sessionRows >= 3 ? v : null; });
  check(`${label}: setSetting('sidebar.tree', 'all') answers true, is pushed, and lists every session`, okTree === true && !!pushedTree && !!vt,
    JSON.stringify(vt || await sbView(page)));
  await cmd(page, 'setSetting', { id: 'sidebar.tree', value: 'session' });
  await pushedValue(page, 'sidebar.tree', 'session');

  const sec = () => storeSection(page, 'sidebar');
  await onePath(page, label, 'the session|all switch', 'sidebar.tree', 'all', 'session', () => pressSeg(page, 'sessionall'), sec);
  await onePath(page, label, 'the float|mount switch', 'sidebar.overlay', 'mount', 'float', () => pressSeg(page, 'floatmount'), sec);
  const mounted = await sbView(page);
  check(`${label}: … and the sidebar follows (mount)`, !mounted.overlay, JSON.stringify(mounted));
  // The float|mount switch also sets the closing default: mount pins, float auto hides.
  await cmd(page, 'setSetting', { id: 'sidebar.overlay', value: 'float' });
  await cmd(page, 'setSetting', { id: 'sidebar.pinned', value: 'auto' });
  await sleep(250);
  await pressSeg(page, 'floatmount');
  const mp = await until(async () => { const v = await sbView(page); return !v.overlay && v.pinned ? v : null; });
  check(`${label}: the float|mount switch to mount also pins the panel`, !!mp, JSON.stringify(await sbView(page)));
  await pressSeg(page, 'floatmount');
  const fa = await until(async () => { const v = await sbView(page); return v.overlay && !v.pinned ? v : null; });
  check(`${label}: … and back to float also sets auto hide`, !!fa, JSON.stringify(await sbView(page)));
  for (const [id, v] of [['sidebar.tree', 'session'], ['sidebar.overlay', 'float'], ['sidebar.pinned', 'pin']]) await cmd(page, 'setSetting', { id, value: v });

  // A change in a second device on the same view profile is pushed (a hosted page, as this
  // one: a plain browser is another profile and does not share it).
  const other = await newPage(browser, { viewport: { width: 1200, height: 800 } }, {}, errors);
  await other.page.evaluate(() => window.__ttgStore.patchSection('sidebar', { tree: true }));
  check(`${label}: a change made in a second browser context is pushed`, !!(await pushedValue(page, 'sidebar.tree', 'all', 6000)),
    JSON.stringify(valueIn(await lastSettings(page), 'sidebar.tree')));
  await other.ctx.close();
  await cmd(page, 'setSetting', { id: 'sidebar.tree', value: 'session' });

  // hostSettings ['sidebar']: the switches are not drawn; the rows still are.
  await setProfile(page, { ...DESK_HOST, hostSettings: ['sidebar'] });
  await sleep(500);
  if (!(await sbView(page)).open) await cmd(page, 'toggleSidebar');
  const hv = await until(async () => { const v = await sbView(page); return v.open && !v.segs.length ? v : null; }) || await sbView(page);
  check(`${label}: hosted, none of the four switches is drawn (the hint stays: no touch)`, hv.segs.length === 0 && !hv.viewRow && hv.hint && hv.windowRows > 0,
    JSON.stringify(hv));
  await setProfile(page, DESK_HOST);
  await sleep(500);
  const back = await sbView(page);
  check(`${label}: hostSettings [] draws every switch again`, ['sessionall', 'floatmount', 'sidebottom'].every((x) => back.segs.includes(x)), JSON.stringify(back.segs));
  await ctx.close();
}

// 720×1100 touch, the sidebar in the panel region (the open Duo, book pose).
async function sidebarBookPart(browser, errors) {
  const label = 'sidebar-book';
  const { ctx, page } = await newPage(browser, TOUCH(720, 1100), BOOK, errors);
  await cmd(page, 'setSetting', { id: 'sidebar.tree', value: 'session' });
  check(`${label}: showPanel('sidebar') answers true`, (await cmd(page, 'showPanel', 'sidebar')) === true);
  await sleep(900);
  check(`${label}: current 'sidebar', pushed`, !!(await until(async () => (await lastSettings(page))?.current === 'sidebar')),
    JSON.stringify((await lastSettings(page))?.current));
  const snap = await lastSettings(page);
  const ov = entryIn(snap, 'sidebar.overlay'), pn = entryIn(snap, 'sidebar.pinned');
  check(`${label}: float|mount and pin|auto do not apply in the region, with the reason`,
    ov?.applies === false && pn?.applies === false && /panel beside the terminals/.test(ov?.reason || '') && pn?.reason === ov?.reason
    && entryIn(snap, 'sidebar.tree')?.applies === true, JSON.stringify({ ov, pn }));
  const st0 = await storeSection(page, 'sidebar');
  check(`${label}: setSetting('sidebar.overlay', …) answers false in the region and writes nothing`,
    (await cmd(page, 'setSetting', { id: 'sidebar.overlay', value: ov?.value === 'float' ? 'mount' : 'float' })) === false
    && JSON.stringify(await storeSection(page, 'sidebar')) === JSON.stringify(st0));
  const v0 = await sbView(page);
  check(`${label}: in the region the page draws session|all and side|bottom, not float|mount or pin|auto`,
    v0.region && v0.segs.includes('sessionall') && v0.segs.includes('sidebottom') && !v0.segs.some((x) => /float|pin/.test(x)), JSON.stringify(v0));

  const okTree = await cmd(page, 'setSetting', { id: 'sidebar.tree', value: 'all' });
  const pushedTree = await pushedValue(page, 'sidebar.tree', 'all');
  const vt = await until(async () => { const v = await sbView(page); return v.tree && v.sessionRows >= 3 ? v : null; });
  check(`${label}: setSetting('sidebar.tree', 'all') is pushed and lists every session's windows`, okTree === true && !!pushedTree && !!vt,
    JSON.stringify(vt || await sbView(page)));
  await cmd(page, 'setSetting', { id: 'sidebar.tree', value: 'session' });
  await pushedValue(page, 'sidebar.tree', 'session');
  const n0 = (await calls(page)).length;
  const pressed = await pressSeg(page, 'sessionall');
  const byPage = (await calls(page)).slice(n0).filter((c) => c.id === 'sidebar.tree');
  check(`${label}: a press on the page's session|all switch is pushed, through settings.set`,
    pressed && !!(await pushedValue(page, 'sidebar.tree', 'all')) && byPage.length === 1 && byPage[0].strict === false, JSON.stringify(byPage));

  // Taken over: no switches; the rows and the type-ahead filter still work.
  await setProfile(page, { ...BOOK, hostSettings: ['sidebar'] });
  await sleep(600);
  const hv = await sbView(page);
  check(`${label}: hosted, no switch and no hint; the rows stay`, hv.segs.length === 0 && !hv.modeRow && !hv.viewRow && !hv.hint && hv.windowRows > 0,
    JSON.stringify(hv));
  await page.evaluate(() => window.splitManager.sidebar.focusPanel());
  await sleep(200);
  const field = await until(async () => { const s = await lastState(page); return s?.inputTarget === 'field' ? s : null; });
  // The host hands over the system keyboard on 'field': real key events.
  await page.keyboard.type('logs');
  await sleep(500);
  const fv = await sbView(page);
  check(`${label}: hosted, the focused panel takes the keyboard ('field'); typing filters the rows and shows the filter chip`,
    !!field && fv.chip && fv.windowRows >= 1 && fv.windowRows < hv.windowRows,
    JSON.stringify({ field: !!field, before: hv.windowRows, after: fv.windowRows, chip: fv.chip }));
  await page.keyboard.press('Escape');
  await cmd(page, 'setSetting', { id: 'sidebar.tree', value: 'session' });
  await ctx.close();
}

// 466×678 touch, the closed Duo: sidebar 'floating' forces float + auto hide.
async function sidebarClosedPart(browser, errors) {
  const label = 'sidebar-closed';
  const { ctx, page } = await newPage(browser, TOUCH(466, 678), CLOSED, errors);
  const snap = await lastSettings(page);
  const ov = entryIn(snap, 'sidebar.overlay'), pn = entryIn(snap, 'sidebar.pinned');
  check(`${label}: under floating, float|mount and pin|auto do not apply, each with its reason`,
    ov?.applies === false && pn?.applies === false && /Always floats/.test(ov?.reason || '') && /Always hides/.test(pn?.reason || ''), JSON.stringify({ ov, pn }));
  check(`${label}: setSetting('sidebar.pinned', 'pin') answers false`, (await cmd(page, 'setSetting', { id: 'sidebar.pinned', value: 'pin' })) === false);
  await cmd(page, 'setSetting', { id: 'sidebar.bottomBar', value: 'side' });
  if (!(await sbView(page)).open) await cmd(page, 'toggleSidebar');
  await sleep(500);
  const v0 = await sbView(page);
  check(`${label}: the open floating sidebar draws session|all and side|bottom only`,
    v0.open && JSON.stringify(v0.segs) === JSON.stringify(['sessionall', 'sidebottom']), JSON.stringify(v0));
  // side|bottom: the view profile's look section, the same way from the page and the host.
  await onePath(page, label, 'the side|bottom switch', 'sidebar.bottomBar', 'bottom', 'side',
    async () => { if (!(await sbView(page)).open) await cmd(page, 'toggleSidebar'); await sleep(300); return pressSeg(page, 'sidebottom'); },
    () => page.evaluate(async () => (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look')['tmuxtogo-bottom-bar'] ?? null));
  const vb = await sbView(page);
  check(`${label}: … bottom closes the panel and shows the bar (profile look '1')`, vb.bottomBar && !vb.open && vb.ls === '1', JSON.stringify(vb));
  await cmd(page, 'setSetting', { id: 'sidebar.bottomBar', value: 'side' });
  await pushedValue(page, 'sidebar.bottomBar', 'side');

  await setProfile(page, { ...CLOSED, hostSettings: ['sidebar'] });
  await sleep(400);
  if (!(await sbView(page)).open) await cmd(page, 'toggleSidebar');
  await sleep(500);
  const hv = await sbView(page);
  check(`${label}: hosted, the floating sidebar draws no switch, no hint; the rows stay`, hv.open && hv.segs.length === 0 && !hv.hint && hv.windowRows > 0, JSON.stringify(hv));
  await ctx.close();
}

// No host: every switch drawn, each still works (through the registry).
async function sidebarNoHostPart(browser, errors) {
  const label = 'sidebar-no-host';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, null, errors, { host: false });
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (sb.collapsed) sb.toggleCollapsed(); });
  await sleep(500);
  const v = await sbView(page);
  check(`${label}: every switch and the hint drawn as before`,
    JSON.stringify(v.segs) === JSON.stringify(['sessionall', 'floatmount', 'sidebottom']) && v.hint, JSON.stringify(v));
  const ov0 = v.overlay;
  const n0 = (await calls(page)).length;
  await pressSeg(page, 'floatmount');
  await sleep(300);
  const v2 = await sbView(page);
  check(`${label}: the float|mount switch still works (through the registry: overlay and pinned, two sets)`, v2.overlay === !ov0 && (await calls(page)).length === n0 + 2, JSON.stringify({ ov0, now: v2.overlay }));
  await pressSeg(page, 'floatmount');
  await ctx.close();
}

// ---- preview (subplan 04) ----------------------------------------------------------

const pvView = (page) => page.evaluate(() => {
  const pip = document.querySelector('tmuxtogo-pip');
  const sr = pip?.shadowRoot;
  const vis = (el) => !!el && el.getBoundingClientRect().width > 0;
  const bar = sr?.querySelector('.bar.on');
  const r = bar?.getBoundingClientRect();
  const g = sr?.querySelector('.grip');
  const gr = g?.getBoundingClientRect();
  return {
    edge: pip?.edge, placement: pip?.placement, hidden: !!pip?.hidden, thick: pip?._thick,
    wins: (pip?._wins || []).map((w) => [w.windowId, w.slot]),
    bar: r && r.width > 0 ? { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } : null,
    dock: [...(sr?.querySelectorAll('.barctl .bbtn') || [])].filter(vis).length,
    grip: vis(g) ? { x: Math.round(gr.left + gr.width / 2), y: Math.round(gr.top + gr.height / 2) } : null,
    vw: innerWidth, vh: innerHeight,
  };
});
const pressBar = (page, sel) => page.evaluate((q) => {
  const b = document.querySelector('tmuxtogo-pip')?.shadowRoot?.querySelector(q);
  if (b) { b.click(); return true; }
  return false;
}, sel);
// Drag the bar's grip by `d` px towards the terminal (a thicker bar).
async function dragGrip(page, d) {
  const v = await pvView(page);
  if (!v.grip) return false;
  const [dx, dy] = { bottom: [0, -d], top: [0, d], left: [d, 0], right: [-d, 0] }[v.edge];
  await page.mouse.move(v.grip.x, v.grip.y);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(v.grip.x + (dx * i) / 5, v.grip.y + (dy * i) / 5);
  await page.mouse.up();
  await sleep(300);
  return true;
}
const pipStore = (page) => storeSection(page, 'pip');
const pickPip = (o) => JSON.stringify({ previewEdge: o.previewEdge, hidden: o.hidden, barSize: o.barSize, corner: o.corner });

async function previewDeskPart(browser, errors) {
  const label = 'preview-desk';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, DESK_HOST, errors);
  await page.evaluate(() => {
    const m = window.splitManager;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    m.sidebar.collapsed = true;
  });
  for (const [id, v] of [['preview.hidden', false], ['preview.edge', 'bottom'], ['preview.corner', 'tr'], ['preview.barSize', 200]]) await cmd(page, 'setSetting', { id, value: v });
  await page.evaluate(() => window.splitManager.toggleFocusedInPreview());
  await sleep(1200);
  const snap = await lastSettings(page);
  check(`${label}: the preview group: edge, hidden, bar size (80…645 px at 860 high), corner; all applying`,
    JSON.stringify(snap?.entries?.filter((e) => e.group === 'preview').map((e) => [e.id, e.kind, e.applies])) === JSON.stringify([
      ['preview.edge', 'choice', true], ['preview.placement', 'choice', true], ['preview.hidden', 'toggle', true], ['preview.barSize', 'range', true], ['preview.corner', 'choice', true]])
    && entryIn(snap, 'preview.barSize')?.min === 80 && entryIn(snap, 'preview.barSize')?.max === 645,
    JSON.stringify(snap?.entries?.filter((e) => e.group === 'preview')));
  const v0 = await pvView(page);
  check(`${label}: a window in the bar, docked at the bottom, with its dock and hide buttons`, v0.bar && v0.edge === 'bottom' && v0.dock === 6 && !!v0.grip, JSON.stringify(v0));

  const okEdge = await cmd(page, 'setSetting', { id: 'preview.edge', value: 'right' });
  const pushedEdge = await pushedValue(page, 'preview.edge', 'right');
  await sleep(500);
  const vr = await pvView(page);
  check(`${label}: setSetting('preview.edge', 'right') moves the bar to the right and is pushed`,
    okEdge === true && !!pushedEdge && vr.edge === 'right' && vr.bar && vr.bar.l + vr.bar.w >= vr.vw - 2 && vr.bar.h > vr.bar.w, JSON.stringify(vr));
  const okSize = await cmd(page, 'setSetting', { id: 'preview.barSize', value: 300 });
  const pushedSize = await pushedValue(page, 'preview.barSize', 300);
  await sleep(400);
  const vs = await pvView(page);
  check(`${label}: setSetting('preview.barSize', 300) makes the side bar 300 px wide and is pushed`,
    okSize === true && !!pushedSize && Math.abs(vs.bar.w - 300) <= 2, JSON.stringify(vs.bar));
  check(`${label}: … 1100 px is too wide for 3/4 of the window: false`, (await cmd(page, 'setSetting', { id: 'preview.barSize', value: 1100 })) === false);
  await cmd(page, 'setSetting', { id: 'preview.edge', value: 'bottom' });
  const backTb = await until(async () => { const s = await lastSettings(page); return valueIn(s, 'preview.edge') === 'bottom' && valueIn(s, 'preview.barSize') === 200 ? s : null; });
  check(`${label}: back at the bottom, the pushed size is the bottom bar's own (200, not 300)`, !!backTb, JSON.stringify(valueIn(await lastSettings(page), 'preview.barSize')));

  // One code path: the dock buttons, the hide button and the grip.
  await onePath(page, label, 'the dock-right button', 'preview.edge', 'right', 'bottom',
    () => pressBar(page, '.barctl .bbtn[aria-label="Dock pinned bar to right"]'), async () => (await pipStore(page)).previewEdge);
  await onePath(page, label, 'the dock-top button', 'preview.edge', 'top', 'bottom',
    () => pressBar(page, '.barctl .bbtn[aria-label="Dock pinned bar to top"]'), async () => (await pipStore(page)).previewEdge);
  await onePath(page, label, 'the hide button', 'preview.hidden', true, false,
    () => pressBar(page, '.barctl .bbtn.hide'), async () => ({ store: (await pipStore(page)).hidden, hidden: (await pvView(page)).hidden }));
  const vh = await pvView(page);
  check(`${label}: … hidden, no bar is drawn`, vh.hidden && !vh.bar, JSON.stringify(vh));
  await cmd(page, 'setSetting', { id: 'preview.hidden', value: false });
  await pushedValue(page, 'preview.hidden', false);
  await sleep(800);
  await onePath(page, label, "the grip's release (dragged 60 px)", 'preview.barSize', 260, 200,
    () => dragGrip(page, 60), async () => JSON.stringify((await pipStore(page)).barSize));
  const vg = await pvView(page);
  check(`${label}: … and the bar is 260 px high`, vg.bar && Math.abs(vg.bar.h - 260) <= 2, JSON.stringify(vg.bar));
  await cmd(page, 'setSetting', { id: 'preview.barSize', value: 200 });

  // The default corner decides where the next pin goes.
  const okCorner = await cmd(page, 'setSetting', { id: 'preview.corner', value: 'bl' });
  const pushedCorner = await pushedValue(page, 'preview.corner', 'bl');
  await page.evaluate(() => window.splitManager.toggleFocusedPip());
  await sleep(600);
  const vc = await pvView(page);
  check(`${label}: setSetting('preview.corner', 'bl') is pushed, and the next pin goes to the bottom left`,
    okCorner === true && !!pushedCorner && vc.wins.length === 1 && vc.wins[0][1] === 'bl', JSON.stringify(vc.wins));
  await page.evaluate(() => window.splitManager.toggleFocusedPip());   // back to the bar
  await cmd(page, 'setSetting', { id: 'preview.corner', value: 'tr' });
  await sleep(600);

  // Taken over: no dock or hide buttons; the grip still works (and is pushed).
  await setProfile(page, { ...DESK_HOST, hostSettings: ['preview'] });
  await sleep(500);
  const hv = await pvView(page);
  check(`${label}: hosted, the dock and hide buttons are not drawn; the grip is`, hv.bar && hv.dock === 0 && !!hv.grip, JSON.stringify(hv));
  await dragGrip(page, 40);
  check(`${label}: hosted, the grip still resizes the bar, pushed`, !!(await pushedValue(page, 'preview.barSize', 240)), JSON.stringify(valueIn(await lastSettings(page), 'preview.barSize')));
  await setProfile(page, DESK_HOST);
  await sleep(500);
  check(`${label}: hostSettings [] draws the dock and hide buttons again`, (await pvView(page)).dock === 6);
  await cmd(page, 'setSetting', { id: 'preview.barSize', value: 200 });
  await cmd(page, 'setSetting', { id: 'preview.edge', value: 'bottom' });
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await ctx.close();
}

// 720×1100 touch, the preview in the panel region: edge and size do not apply.
async function previewBookPart(browser, errors) {
  const label = 'preview-book';
  const { ctx, page } = await newPage(browser, TOUCH(720, 1100), BOOK, errors);
  await sleep(500);
  await page.evaluate(() => { const m = window.splitManager; if (!m.pip.windowIds().length) m.toggleFocusedInPreview(); });
  check(`${label}: showPanel('preview') answers true`, (await cmd(page, 'showPanel', 'preview')) === true);
  await sleep(900);
  check(`${label}: current 'preview', pushed`, !!(await until(async () => (await lastSettings(page))?.current === 'preview')),
    JSON.stringify((await lastSettings(page))?.current));
  const snap = await lastSettings(page);
  const ed = entryIn(snap, 'preview.edge'), bs = entryIn(snap, 'preview.barSize');
  check(`${label}: edge and bar size do not apply in the region, with the reason; hidden and corner do`,
    ed?.applies === false && bs?.applies === false && ed.reason === 'Shown as a grid in the panel' && bs.reason === ed.reason
    && entryIn(snap, 'preview.hidden')?.applies === true && entryIn(snap, 'preview.corner')?.applies === true, JSON.stringify({ ed, bs }));
  const st0 = await pipStore(page);
  check(`${label}: setSetting('preview.edge', …) answers false in the region and writes nothing`,
    (await cmd(page, 'setSetting', { id: 'preview.edge', value: ed?.value === 'top' ? 'left' : 'top' })) === false
    && pickPip(await pipStore(page)) === pickPip(st0));
  const v = await pvView(page);
  check(`${label}: the region draws the grid (one window), no dock buttons, no grip`, v.placement === 'region' && v.wins.length === 1 && v.dock === 0 && !v.grip, JSON.stringify(v));
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await ctx.close();
}

async function previewNoHostPart(browser, errors) {
  const label = 'preview-no-host';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, null, errors, { host: false });
  await page.evaluate(() => {
    const m = window.splitManager;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    m.pip.setHidden(false);
    m.pip.setEdge('bottom');
    m.toggleFocusedInPreview();
  });
  await sleep(1200);
  const v = await pvView(page);
  check(`${label}: the dock and hide buttons and the grip drawn as before`, v.dock === 6 && !!v.grip && v.edge === 'bottom', JSON.stringify(v));
  const n0 = (await calls(page)).length;
  await pressBar(page, '.barctl .bbtn[aria-label="Dock pinned bar to left"]');
  await sleep(500);
  const v2 = await pvView(page);
  check(`${label}: the dock-left button still works (through the registry)`, v2.edge === 'left' && v2.bar && v2.bar.l <= 2 && (await calls(page)).length === n0 + 1,
    JSON.stringify({ edge: v2.edge, bar: v2.bar }));
  const n1 = (await calls(page)).length;
  await pressBar(page, '.barctl .bbtn.hide');
  await sleep(500);
  const v3 = await pvView(page);
  check(`${label}: the hide button still hides the preview (through the registry)`, v3.hidden && !v3.bar && (await calls(page)).length === n1 + 1,
    JSON.stringify({ hidden: v3.hidden, bar: v3.bar }));
  await page.evaluate(() => { const m = window.splitManager; m.pip.setHidden(false); m.pip.setEdge('bottom'); for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await sleep(300);
  await ctx.close();
}

// ---- toolbar and tools (subplan 07) -------------------------------------------------

const TOOL_IDS = ['tools.shortcuts', 'tools.find', 'tools.split', 'tools.expose', 'tools.workQueue', 'tools.reader',
  'tools.saveBuffer', 'tools.transfer', 'tools.togglePreview'];
const runs = (page) => page.evaluate(() => window.__ttgSettingsRuns || []);
const tbView = (page) => page.evaluate(() => {
  const m = window.splitManager, tb = m.toolbar, sr0 = tb.shadowRoot;
  // A form shown alone lives in its own layer on <body> (tool-form.js).
  const fr = document.querySelector('[data-ttg-toolform]')?.shadowRoot || null;
  const sr = { querySelector: (q) => sr0.querySelector(q) || fr?.querySelector(q) || null, querySelectorAll: (q) => [...sr0.querySelectorAll(q), ...(fr ? fr.querySelectorAll(q) : [])] };
  const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const box = (el) => { if (!vis(el)) return null; const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }; };
  const menu = sr.querySelector('.label-menu:not(.split-menu)');
  return {
    toolsOpen: !!tb.toolsOpen, recentMax: tb.recentMax, tabs: [...sr.querySelectorAll('.rtab .tab')].filter(vis).map((b) => b.textContent.trim()),
    recentTotal: tb.recentTotal, sessions: (tb.recent || []).map((w) => w.session),
    fold: vis(sr.querySelector('.tbtn.fold')), tray: vis(sr.querySelector('.tools')),
    menu: !!menu, msize: !!menu?.querySelector('.msize'), labelsTitle: !![...(menu?.querySelectorAll('.mtitle') || [])].find((t) => /Labels/.test(t.textContent)),
    clearItem: !!menu?.querySelector('.mitem.danger'),
    build: vis(sr.querySelector('button.build')), exposeBtn: vis(sr.querySelector('.tools .tbtn.icon[aria-label^="Exposé"]')),
    find: box(sr.querySelector('.find-q')), save: box(sr.querySelector('.save-menu:not(.hist):not(.clear-ask)')), hist: box(sr.querySelector('.save-menu.hist')),
    form: fr?.querySelector('.layer.show .panel')?.dataset.form || null, formBox: box(fr?.querySelector('.layer.show .panel')),
    splitMenu: vis(sr.querySelector('.split-menu')),
    confirm: box(sr.querySelector('.ttg-confirm.show')),
    expose: !!m.expose?.open, shortcuts: !!m.shortcuts?.open, units: m.units.length,
    vw: innerWidth, vh: innerHeight,
  };
});
const tbClick = (page, sel) => page.evaluate((q) => {
  const b = window.splitManager.toolbar.shadowRoot.querySelector(q);
  if (b) { b.click(); return true; }
  return false;
}, sel);
async function openTray(page) {
  if (!(await tbView(page)).toolsOpen) await page.evaluate(() => window.splitManager.toolbar._toggleTools());
  await sleep(300);
}
async function foldTray(page) {
  if ((await tbView(page)).toolsOpen) await page.evaluate(() => window.splitManager.toolbar._toggleTools());
  await sleep(300);
}
async function visitWindows(page, n) {
  for (let i = 0; i < n; i++) {
    await page.evaluate(async () => {
      const m = window.splitManager;
      const held = new Set(m.recentItems.map((e) => e.id));
      held.add(m.focusedUnit?.layout?.activeWindowId);
      const fresh = (m._placements || []).find((p) => !held.has(p.id));
      if (!fresh) return;
      m.goToWindow(fresh.id, fresh.session);
      for (let k = 0; k < 30 && m.focusedUnit?.layout?.activeWindowId !== fresh.id; k++) await new Promise((r) => setTimeout(r, 200));
    });
    await sleep(600);
  }
}
const inside = (b, v) => !!b && b.l >= 0 && b.t >= 0 && b.r <= v.vw && b.b <= v.vh;
const hostRun = (page, args) => page.evaluate((a) => { window.__ttgHostCall = true; try { return window.tmuxToGoHost.command('runAction', a); } finally { window.__ttgHostCall = false; } }, args);

// One code path for a tool: the tray button makes exactly one settings.run(id, value)
// and the effect `eff()` reads; runAction does the same run and the same effect.
async function oneRun(page, label, what, id, value, press, eff, undo) {
  const r0 = (await runs(page)).length;
  const pressed = await press();
  await sleep(500);
  const byPage = (await runs(page)).slice(r0);
  const ePage = await eff();
  await undo();
  const r1 = (await runs(page)).length;
  const ok = await hostRun(page, value === null ? id : { id, value });
  await sleep(500);
  const byHost = (await runs(page)).slice(r1);
  const eHost = await eff();
  await undo();
  check(`${label}: one path: ${what} runs settings.run('${id}'${value === null ? '' : `, '${value}'`})`,
    pressed !== false && byPage.length === 1 && byPage[0].id === id && byPage[0].value === value, JSON.stringify({ pressed, byPage }));
  check(`${label}: one path: runAction is the same run with the same effect (${what})`,
    ok === true && byHost.length === 1 && byHost[0].id === id && JSON.stringify(ePage) === JSON.stringify(eHost) && ePage !== null && ePage !== false,
    JSON.stringify({ ok, byHost, ePage, eHost }));
}

async function toolbarDeskPart(browser, errors) {
  const label = 'toolbar-desk';
  // A host with no buttons of its own: the page draws its ⋯ tray as in a browser.
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, {}, errors);
  // Start with nothing pinned (tools.pinnedBar is listed only while the bar shows). Earlier
  // hosted parts unpin just before closing, and a plain page no longer clears this profile's
  // pins, so a write lost to the close can leave one here.
  if (await page.evaluate(() => window.splitManager.pip.windowIds().length)) {
    await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
    await until(async () => !(await lastSettings(page))?.entries?.some((e) => e.id === 'tools.pinnedBar'), 3000);
  }
  const snap = await lastSettings(page);
  check(`${label}: the toolbar group: tabs per page and tabs kept (ranges), the order (a choice), two label toggles, the build chip, the save directory`,
    JSON.stringify(snap?.entries?.filter((e) => e.group === 'toolbar').map((e) => [e.id, e.kind, e.scope])) === JSON.stringify([
      ['toolbar.recentPerPage', 'range', 'shared'], ['toolbar.recentMax', 'range', 'shared'], ['toolbar.recentOrder', 'choice', 'shared'], ['toolbar.recentShowSession', 'toggle', 'shared'], ['toolbar.recentTrimName', 'toggle', 'shared'],
      ['toolbar.showBuild', 'toggle', 'shared'], ['toolbar.saveDir', 'text', 'shared']]), JSON.stringify(snap?.entries?.filter((e) => e.group === 'toolbar')));
  const tools = snap?.entries?.filter((e) => e.group === 'tools') || [];
  check(`${label}: the tools group: ten actions in the tray's order, each labelled; split has its options`,
    JSON.stringify(tools.map((e) => e.id)) === JSON.stringify(TOOL_IDS) && tools.every((e) => e.kind === 'action' && e.label)
    && JSON.stringify(entryIn(snap, 'tools.split')?.options?.map((o) => o.value)) === JSON.stringify(['row', 'col']),
    JSON.stringify(tools.map((e) => [e.id, e.label, e.applies])));

  await visitWindows(page, 4);
  await cmd(page, 'setSetting', { id: 'toolbar.recentMax', value: 6 });
  await pushedValue(page, 'toolbar.recentMax', 6);
  await sleep(500);
  const many = await tbView(page);
  // Item 294: a panning strip keeps no fewer tabs than a page holds, so two kept is two per page first.
  await cmd(page, 'setSetting', { id: 'toolbar.recentPerPage', value: 2 });
  const okMax = await cmd(page, 'setSetting', { id: 'toolbar.recentMax', value: 2 });
  const pushedMax = await pushedValue(page, 'toolbar.recentMax', 2);
  await sleep(600);
  const two = await tbView(page);
  check(`${label}: setSetting('toolbar.recentMax', 2) answers true, is pushed, and the strip keeps two tabs (had ${many.tabs.length})`,
    okMax === true && !!pushedMax && many.tabs.length >= 3 && two.tabs.length === 2 && two.recentMax === 2, JSON.stringify({ many: many.tabs, two: two.tabs }));
  await cmd(page, 'setSetting', { id: 'toolbar.recentMax', value: 6 });
  await cmd(page, 'setSetting', { id: 'toolbar.recentPerPage', value: 3 });
  await sleep(500);

  // The order (2026-12-23): in the app the strip pans, so unset is last used first; stable
  // keeps a visited tab in place and takes drops; back to last used re-sorts by recency.
  const recentIds = () => page.evaluate(() => window.splitManager.recentItems.map((e) => e.id));
  const reorders = () => page.evaluate(() => window.splitManager.toolbar.stripReorders);
  const goTo = (id) => page.evaluate(async (id) => {
    const m = window.splitManager;
    const p = (m._placements || []).find((x) => x.id === id);
    if (!p) return;
    m.goToWindow(p.id, p.session);
    for (let k = 0; k < 30 && m.focusedUnit?.layout?.activeWindowId !== id; k++) await new Promise((r) => setTimeout(r, 200));
  }, id);
  const order0 = entryIn(snap, 'toolbar.recentOrder')?.value;
  const r0 = await recentIds();
  await goTo(r0[2]);
  await sleep(400);
  const r1 = await recentIds();
  check(`${label}: recentOrder defaults to last used in the app; a visit puts its tab first and the strip takes no drop`,
    order0 === 'recent' && r0.length >= 3 && r1[0] === r0[2] && r1.length === r0.length && (await reorders()) === false,
    JSON.stringify({ order0, r0, r1 }));
  const okStable = await cmd(page, 'setSetting', { id: 'toolbar.recentOrder', value: 'stable' });
  const pushedStable = await pushedValue(page, 'toolbar.recentOrder', 'stable');
  await sleep(300);
  const r2 = await recentIds();
  await goTo(r2[2]);
  await sleep(400);
  const r3 = await recentIds();
  check(`${label}: setSetting('toolbar.recentOrder', 'stable') answers true, is pushed, keeps the order, and a visit moves nothing`,
    okStable === true && !!pushedStable && JSON.stringify(r2) === JSON.stringify(r1) && JSON.stringify(r3) === JSON.stringify(r2) && (await reorders()) === true,
    JSON.stringify({ r1, r2, r3 }));
  await cmd(page, 'setSetting', { id: 'toolbar.recentOrder', value: 'recent' });
  await pushedValue(page, 'toolbar.recentOrder', 'recent');
  await sleep(300);
  const r4 = await recentIds();
  check(`${label}: back to last used re-sorts by recency (the window just visited first), nothing lost`,
    r4[0] === r2[2] && r4.length === r3.length && [...r4].sort().join() === [...r3].sort().join(), JSON.stringify({ r3, r4 }));

  // The label toggles change the tabs' text.
  await cmd(page, 'setSetting', { id: 'toolbar.recentShowSession', value: false });
  await sleep(400);
  const noSess = await tbView(page);
  const okSess = await cmd(page, 'setSetting', { id: 'toolbar.recentShowSession', value: true });
  const pushedSess = await pushedValue(page, 'toolbar.recentShowSession', true);
  await sleep(400);
  const sess = await tbView(page);
  check(`${label}: recentShowSession changes the tabs' text (the session appears), pushed`,
    okSess === true && !!pushedSess && sess.tabs.length > 0 && sess.tabs[0] !== noSess.tabs[0] && sess.tabs[0].includes(sess.sessions[0]),
    JSON.stringify({ without: noSess.tabs, with: sess.tabs }));
  await cmd(page, 'setSetting', { id: 'toolbar.recentShowSession', value: false });

  // One code path: the recents menu's + and Show session.
  await openTray(page);
  const openMenu = async () => { await openTray(page); if (!(await tbView(page)).menu) await tbClick(page, '.label'); await sleep(250); };
  await onePath(page, label, "the recents menu's +", 'toolbar.recentMax', 5, 4,
    async () => { await openMenu(); return tbClick(page, '.mstep[aria-label="Keep more recent tabs"]'); },
    async () => (await storeSection(page, 'toolbar')).recentMax);
  await onePath(page, label, "the recents menu's Show session", 'toolbar.recentShowSession', true, false,
    async () => { await openMenu(); return page.evaluate(() => { const b = [...window.splitManager.toolbar.shadowRoot.querySelectorAll('.label-menu .mitem')].find((x) => /Show session/.test(x.textContent)); if (!b) return false; b.click(); return true; }); },
    async () => (await storeSection(page, 'toolbar')).recentShowSession);
  await cmd(page, 'setSetting', { id: 'toolbar.recentShowSession', value: false });
  await page.evaluate(() => { window.splitManager.toolbar.labelMenuOpen = false; });

  // The build chip (its first control) and the save directory.
  const okBuild = await cmd(page, 'setSetting', { id: 'toolbar.showBuild', value: true });
  await sleep(400);
  const vb = await tbView(page);
  check(`${label}: setSetting('toolbar.showBuild', true) draws the build chip, pushed`, okBuild === true && vb.build && !!(await pushedValue(page, 'toolbar.showBuild', true)), JSON.stringify(vb.build));
  await cmd(page, 'setSetting', { id: 'toolbar.showBuild', value: false });
  const okDir = await cmd(page, 'setSetting', { id: 'toolbar.saveDir', value: '/tmp' });
  check(`${label}: setSetting('toolbar.saveDir', '/tmp') is stored for every browser and pushed`,
    okDir === true && (await page.evaluate(() => window.__ttgCommon.section('save').dir)) === '/tmp' && !!(await pushedValue(page, 'toolbar.saveDir', '/tmp')));
  await cmd(page, 'setSetting', { id: 'toolbar.saveDir', value: '' });

  // The tools: runAction does what the tray does.
  const u0 = (await tbView(page)).units;
  check(`${label}: runAction('tools.split', 'row') splits the page as the chooser does`,
    (await hostRun(page, { id: 'tools.split', value: 'row' })) === true && !!(await until(async () => (await tbView(page)).units === u0 + 1)),
    JSON.stringify({ u0, now: (await tbView(page)).units }));
  check(`${label}: … then split offers the whole-screen options too`,
    !!(await until(async () => JSON.stringify(entryIn(await lastSettings(page), 'tools.split')?.options?.map((o) => o.value)) === JSON.stringify(['row', 'col', 'rowSpan', 'colSpan']))));
  await page.evaluate(() => { const m = window.splitManager; while (m.units.length > 1) m.closeView(m.units[m.units.length - 1], { quiet: true }); });
  await sleep(600);
  check(`${label}: runAction('tools.expose') opens Exposé`, (await hostRun(page, 'tools.expose')) === true && !!(await until(async () => (await tbView(page)).expose)));
  await hostRun(page, 'tools.expose');
  await sleep(500);
  await foldTray(page);
  check(`${label}: runAction('tools.find') shows the find field (the tray comes out with it)`,
    (await hostRun(page, 'tools.find')) === true && !!(await until(async () => (await tbView(page)).find)), JSON.stringify((await tbView(page)).find));
  await page.keyboard.press('Escape');
  await foldTray(page);
  check(`${label}: tools.clearRecents is not a tool (the recents bar's own menu clears)`, (await hostRun(page, 'tools.clearRecents')) !== true);

  // One code path for the tray's buttons.
  await openTray(page);
  await oneRun(page, label, "the tray's Exposé button", 'tools.expose', null,
    async () => { await openTray(page); return tbClick(page, '.tools .tbtn.icon[aria-label^="Exposé"]'); },
    async () => (await tbView(page)).expose,
    async () => { if ((await tbView(page)).expose) await page.evaluate(() => window.splitManager.expose.toggle()); await sleep(400); });
  await oneRun(page, label, "the tray's keyboard shortcuts button", 'tools.shortcuts', null,
    async () => { await openTray(page); return tbClick(page, '.tools .tbtn[aria-label="Keyboard shortcuts"]'); },
    async () => (await tbView(page)).shortcuts,
    async () => { if ((await tbView(page)).shortcuts) await page.evaluate(() => window.splitManager.shortcuts.toggle()); await sleep(300); });
  await oneRun(page, label, "the split chooser's Left | right", 'tools.split', 'row',
    async () => { await openTray(page); await page.evaluate(() => { window.splitManager.toolbar.splitMenuOpen = true; }); await sleep(250);
      return page.evaluate(() => { const b = [...window.splitManager.toolbar.shadowRoot.querySelectorAll('.split-menu .mitem')].find((x) => /Left \| right/.test(x.textContent)); if (!b) return false; b.click(); return true; }); },
    async () => (await tbView(page)).units,
    async () => { await page.evaluate(() => { const m = window.splitManager; while (m.units.length > 1) m.closeView(m.units[m.units.length - 1], { quiet: true }); }); await sleep(600); });

  // The recents options taken over: no option rows (Clear stays); toggleTools works.
  await foldTray(page);
  await setProfile(page, { hostSettings: ['toolbar'] });
  await sleep(500);
  check(`${label}: hosted ['toolbar'], command('toggleTools') puts the tools out`, (await cmd(page, 'toggleTools')) === true
    && !!(await until(async () => { const x = await tbView(page); return x.toolsOpen && x.exposeBtn; })), JSON.stringify(await tbView(page)));
  await tbClick(page, '.label');
  await sleep(300);
  const hm = await tbView(page);
  check(`${label}: … the recents menu has no option rows; Clear stays`, hm.menu && !hm.msize && !hm.labelsTitle && hm.clearItem, JSON.stringify(hm));
  await page.evaluate(() => { window.splitManager.toolbar.labelMenuOpen = false; });
  await cmd(page, 'toggleTools');
  // The tools taken over: no ⋯, and the tray never comes out (toggleTools answers false).
  await foldTray(page);
  await setProfile(page, { hostSettings: ['toolbar', 'tools'] });
  await sleep(500);
  const hv = await tbView(page);
  check(`${label}: hosted ['toolbar', 'tools'], the ⋯ button is not drawn`, !hv.fold && !hv.toolsOpen, JSON.stringify(hv));
  const tt = await cmd(page, 'toggleTools');
  await sleep(400);
  check(`${label}: … command('toggleTools') answers false and the tray stays in`, tt === false && !(await tbView(page)).toolsOpen, JSON.stringify({ tt }));
  await setProfile(page, {});
  await sleep(400);
  check(`${label}: hostSettings [] draws the ⋯ button again`, (await tbView(page)).fold);
  await ctx.close();
}

// 466×678 touch, the closed Duo with the host's buttons (no ⋯ in the page): the
// forms the menu opens come out on screen with the tray closed.
async function toolbarClosedPart(browser, errors) {
  const label = 'toolbar-closed';
  const { ctx, page } = await newPage(browser, TOUCH(466, 678), { ...CLOSED, hostSettings: ['toolbar', 'tools'] }, errors);
  await visitWindows(page, 2);
  for (const [id, sel] of [['tools.saveBuffer', 'save'], ['tools.transfer', 'save'], ['terminal.scrollbackWindow', 'hist'], ['tools.find', 'find']]) {
    await foldTray(page);
    const ok = await hostRun(page, id);
    const v = await until(async () => { const x = await tbView(page); return x[sel] ? x : null; }) || await tbView(page);
    // The form's panel is on screen; its contents scroll inside it.
    check(`${label}: runAction('${id}') opens its form alone, on screen, the tray closed`, ok === true && !!v[sel] && inside(v.formBox, v) && !v.toolsOpen,
      JSON.stringify({ ok, box: v[sel], form: v.form, panel: v.formBox, tray: v.toolsOpen, vw: v.vw, vh: v.vh }));
    await sleep(200);
    await page.keyboard.press('Escape');
    await until(async () => !(await tbView(page)).form);
  }
  await foldTray(page);
  const okMax = await cmd(page, 'setSetting', { id: 'toolbar.recentMax', value: 3 });
  check(`${label}: setSetting('toolbar.recentMax', 3) is pushed and the strip takes it`,
    okMax === true && !!(await pushedValue(page, 'toolbar.recentMax', 3)) && (await tbView(page)).recentMax === 3);
  await cmd(page, 'setSetting', { id: 'toolbar.recentMax', value: 6 });
  await ctx.close();
}

async function toolbarNoHostPart(browser, errors) {
  const label = 'toolbar-no-host';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, null, errors, { host: false });
  const v = await tbView(page);
  check(`${label}: the ⋯ button is drawn`, v.fold, JSON.stringify(v));
  await tbClick(page, '.tbtn.fold');
  await sleep(300);
  await tbClick(page, '.label');
  await sleep(300);
  const m = await tbView(page);
  check(`${label}: the tools and the recents menu with every row, as before`, m.toolsOpen && m.exposeBtn && m.msize && m.labelsTitle && m.clearItem, JSON.stringify(m));
  await page.evaluate(() => { window.splitManager.toolbar.labelMenuOpen = false; });
  await sleep(300);
  const r0 = (await runs(page)).length;
  const clicked = await tbClick(page, '.tools .tbtn.icon[aria-label^="Exposé"]');
  await sleep(600);
  const ve = await tbView(page);
  const rr = (await runs(page)).slice(r0);
  check(`${label}: the Exposé button still works (through the registry)`, clicked && ve.expose && rr.length === 1 && rr[0].id === 'tools.expose', JSON.stringify({ clicked, expose: ve.expose, rr }));
  await page.evaluate(() => window.splitManager.expose.toggle());
  await ctx.close();
}

// ---- terminal (subplan 05) ----------------------------------------------------------

const termView = (page) => page.evaluate(async () => {
  const look = (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look');
  const m = window.splitManager, u = m.focusedUnit, t = u?.terminal, tb = m.toolbar, sr = tb.shadowRoot;
  const cell = t?._core?._renderService?.dimensions?.css?.cell;
  return {
    fontSize: t?.options?.fontSize, bg: t?.options?.theme?.background, weight: t?.options?.fontWeight, spacing: t?.options?.letterSpacing,
    family: t?.options?.fontFamily, cellW: cell ? Math.round(cell.width * 100) / 100 : null, mouseMode: u?.mouseMode, scrollMode: u?.scrollMode,
    mouseTool: !!sr.querySelector('.mouse-wrap'), mouseMenu: !!sr.querySelector('.mouse-menu'), webgl: !!u?._webgl,
    // The view profile's look section (subplan 03; was this browser's localStorage).
    ls: { size: look['tmuxtogo-font-size'] ?? null, theme: look['tmuxtogo-appearance'] ?? null, weight: look['tmuxtogo-font-weight'] ?? null,
      spacing: look['tmuxtogo-letter-spacing'] ?? null, family: look['tmuxtogo-font-family'] ?? null },
  };
});
async function openMouseMenu(page) {
  await openTray(page);
  await page.evaluate(() => { const tb = window.splitManager.toolbar; tb.mouseMenuOpen = true; tb.fontListOpen = true; });
  await sleep(300);
}
const menuClick = (page, sel, text) => page.evaluate(([q, t]) => {
  const sr = window.splitManager.toolbar.shadowRoot;
  const b = [...sr.querySelectorAll(`.mouse-menu ${q}`)].find((x) => !t || x.textContent.includes(t));
  if (!b) return false;
  b.click();
  return true;
}, [sel, text]);
// The view profile's look section (subplan 03; was this browser's localStorage).
const lsRead = (page) => page.evaluate(async () => {
  const look = (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look');
  return { size: look['tmuxtogo-font-size'] ?? null, theme: look['tmuxtogo-appearance'] ?? null,
    weight: look['tmuxtogo-font-weight'] ?? null, spacing: look['tmuxtogo-letter-spacing'] ?? null, family: look['tmuxtogo-font-family'] ?? null };
});

async function terminalDeskPart(browser, errors) {
  const label = 'terminal-desk';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, {}, errors);
  await page.evaluate(() => { const m = window.splitManager; m.setFontSize(null); m.setAppearance('system'); m.setTermTheme('soft'); m.setTermTheme('cream'); m.setFontWeight('regular'); m.setLetterSpacing(0); m.setFontFamily(''); });
  for (const [id, v] of [['terminal.mouseMode', 'adaptive-probe'], ['terminal.scrollMode', 'adaptive-probe']]) await cmd(page, 'setSetting', { id, value: v });
  await sleep(500);
  const snap = await lastSettings(page);
  check(`${label}: the appearance group (item 345): the Theme section, then the Terminal section's look, all this browser's`,
    JSON.stringify(snap?.entries?.filter((e) => e.group === 'appearance').map((e) => [e.id, e.scope, e.section])) === JSON.stringify([
      ['terminal.appearance', 'device', 'Theme'], ['terminal.darkTheme', 'device', 'Theme'], ['terminal.lightTheme', 'device', 'Theme'],
      ['terminal.fontSize', 'device', 'Terminal'], ['terminal.fontWeight', 'device', 'Terminal'], ['terminal.letterSpacing', 'device', 'Terminal'], ['terminal.fontFamily', 'device', 'Terminal']]),
    JSON.stringify(snap?.entries?.filter((e) => e.group === 'appearance').map((e) => e.id)));
  check(`${label}: the terminal group: mouse and scroll shared, then the Scrollback section (the look is in Appearance, WebGL in Diagnostics)`,
    JSON.stringify(snap?.entries?.filter((e) => e.group === 'terminal').map((e) => [e.id, e.scope])) === JSON.stringify([
      ['terminal.mouseMode', 'shared'], ['terminal.scrollMode', 'shared'],
      ['terminal.scrollbackLines', 'tmux'], ['terminal.scrollbackWindow', 'tmux'], ['terminal.historyLimit', 'tmux'], ['terminal.persistHistory', 'tmux']])
    && snap.entries.filter((e) => e.group === 'terminal' && e.section).length === 4 && entryIn(snap, 'terminal.scrollbackWindow')?.opensForm === true
    && /^Scrollback — this terminal \(window \d+: /.test(entryIn(snap, 'terminal.scrollbackLines')?.section || ''),
    JSON.stringify(snap?.entries?.filter((e) => e.group === 'terminal').map((e) => e.id)));
  // The scrollback is THIS tmux window's: read live from tmux (its panes' history-limit), not a stored value;
  // choosing a size only asks (the window is rebuilt after a confirmation), and no shared state is written.
  const winId = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  const paneLimit = () => Math.min(...execFileSync('tmux', ['-S', SOCK, 'list-panes', '-t', winId, '-F', '#{history_limit}'], { encoding: 'utf8' }).trim().split('\n').map(Number));
  const live = await until(async () => { const e = entryIn(await lastSettings(page), 'terminal.scrollbackLines'); return e && e.value != null ? e : null; }, 8000);
  check(`${label}: terminal.scrollbackLines is the focused window's own history-limit, read live from tmux`, !!live && live.value === paneLimit(), JSON.stringify({ live: live?.value, tmux: paneLimit(), win: winId }));
  const rendererBefore = JSON.stringify(await storeSection(page, 'renderer'));
  const target = live && live.value === 50000 ? 10000 : 50000;
  const okAsk = await cmd(page, 'setSetting', { id: 'terminal.scrollbackLines', value: target });
  const pending = await until(() => page.evaluate(() => !!window.splitManager.toolbar.historyConfirm), 4000);
  check(`${label}: choosing a size puts the rebuild question up and changes nothing in tmux until it is confirmed`, okAsk === true && !!pending && paneLimit() === live?.value, JSON.stringify({ okAsk, pending, tmux: paneLimit() }));
  check(`${label}: …and writes no shared state`, JSON.stringify(await storeSection(page, 'renderer')) === rendererBefore);
  await page.evaluate(() => { window.splitManager.toolbar._dismissForm('history'); });
  const fam = await until(async () => { const e = entryIn(await lastSettings(page), 'terminal.fontFamily'); return e && e.options.length >= 2 ? e : null; }, 5000);
  check(`${label}: the font choice lists Default, System and this browser's installed faces`,
    !!fam && fam.options[0].value === '' && fam.options[1].value === 'system', JSON.stringify(fam?.options));

  const v0 = await termView(page);
  const okSize = await cmd(page, 'setSetting', { id: 'terminal.fontSize', value: 18 });
  const pushedSize = await pushedValue(page, 'terminal.fontSize', 18);
  await sleep(600);
  const v1 = await termView(page);
  check(`${label}: setSetting('terminal.fontSize', 18) changes xterm's cell size and is pushed`,
    okSize === true && !!pushedSize && v1.fontSize === 18 && v1.cellW > v0.cellW && v1.ls.size === '18', JSON.stringify({ v0: [v0.fontSize, v0.cellW], v1: [v1.fontSize, v1.cellW] }));
  const okTheme = await cmd(page, 'setSetting', { id: 'terminal.appearance', value: 'light' });
  await sleep(400);
  const v2 = await termView(page);
  check(`${label}: setSetting('terminal.appearance', 'light') changes the colours, pushed`,
    okTheme === true && v2.bg !== v0.bg && !!(await pushedValue(page, 'terminal.appearance', 'light')), JSON.stringify({ before: v0.bg, after: v2.bg }));
  await cmd(page, 'setSetting', { id: 'terminal.appearance', value: 'system' });
  const okMouse = await cmd(page, 'setSetting', { id: 'terminal.mouseMode', value: 'buffer' });
  await sleep(300);
  check(`${label}: setSetting('terminal.mouseMode', 'buffer') changes who gets a drag (the focused view's mode), pushed`,
    okMouse === true && (await termView(page)).mouseMode === 'buffer' && !!(await pushedValue(page, 'terminal.mouseMode', 'buffer')) && (await storeSection(page, 'renderer')).mouseMode === 'buffer');
  await cmd(page, 'setSetting', { id: 'terminal.mouseMode', value: 'adaptive-probe' });

  // Scope device: another browser's font change is not pushed here.
  const before = (await lastSettings(page)).rev;
  const other = await newPage(browser, { viewport: { width: 1200, height: 800 } }, null, errors, { host: false });
  await other.page.evaluate(() => window.splitManager.setFontSize(24));
  await sleep(1500);
  check(`${label}: a font size changed in another browser is not pushed here (scope device)`,
    valueIn(await lastSettings(page), 'terminal.fontSize') === 18 && (await termView(page)).fontSize === 18, JSON.stringify({ before, now: (await lastSettings(page)).rev }));
  await other.page.evaluate(() => window.splitManager.setFontSize(null));
  await other.ctx.close();

  // One code path: the menu's rows.
  await page.evaluate(() => { const m = window.splitManager; m.setFontSize(null); m.setAppearance('system'); m.setTermTheme('soft'); m.setTermTheme('cream'); });
  await onePath(page, label, "the menu's Bigger text", 'terminal.fontSize', 15, 14,
    async () => { await openMouseMenu(page); return menuClick(page, '.mstep[aria-label="Bigger text"]'); }, async () => (await lsRead(page)).size);
  await onePath(page, label, "the menu's Always light", 'terminal.appearance', 'light', 'system',
    async () => { await openMouseMenu(page); return menuClick(page, '.mitem[data-appearance="light"]'); }, async () => (await lsRead(page)).theme);
  await onePath(page, label, "the menu's click+drag buf", 'terminal.mouseMode', 'buffer', 'adaptive-probe',
    async () => { await openMouseMenu(page); return menuClick(page, '.mitem[data-kind="mouse"][data-mode="buffer"]'); }, async () => (await storeSection(page, 'renderer')).mouseMode);
  await onePath(page, label, "the menu's Light weight", 'terminal.fontWeight', 'light', 'regular',
    async () => { await openMouseMenu(page); return menuClick(page, '.mitem[data-weight="light"]'); }, async () => (await lsRead(page)).weight);
  await onePath(page, label, "the menu's More letter spacing", 'terminal.letterSpacing', 0.5, 0,
    async () => { await openMouseMenu(page); return menuClick(page, '.mstep[aria-label="More letter spacing"]'); }, async () => (await lsRead(page)).spacing);
  await onePath(page, label, "the menu's System terminal font", 'terminal.fontFamily', 'system', '',
    async () => { await openMouseMenu(page); return menuClick(page, '.font-list .mitem', 'System terminal font'); }, async () => (await lsRead(page)).family);
  const vf = await termView(page);
  check(`${label}: … and the terminal draws in the system face`, /ui-monospace|SF Mono/.test(vf.family || ''), JSON.stringify(vf.family));
  await page.evaluate(() => { const m = window.splitManager; m.setFontSize(null); m.setAppearance('system'); m.setTermTheme('soft'); m.setTermTheme('cream'); m.setFontWeight('regular'); m.setLetterSpacing(0); m.setFontFamily(''); m.toolbar.mouseMenuOpen = false; });
  await cmd(page, 'setSetting', { id: 'terminal.mouseMode', value: 'adaptive-probe' });

  // The custom font field: a sub-control of Font, listed only while Other… is chosen (item 343).
  const hidden0 = await lastSettings(page);
  check(`${label}: no Font name row until Other… is chosen`, !entryIn(hidden0, 'terminal.fontCustom')
    && entryIn(hidden0, 'terminal.fontFamily')?.options?.some((o) => o.value === 'custom' && o.label === 'Other\u2026'));
  await cmd(page, 'setSetting', { id: 'terminal.fontFamily', value: 'custom' });
  const shown0 = await until(async () => { const s = await lastSettings(page); return entryIn(s, 'terminal.fontCustom') ? s : null; });
  const ents0 = (shown0?.entries || []).filter((e) => e.group === 'appearance');
  const at0 = ents0.findIndex((e) => e.id === 'terminal.fontCustom');
  check(`${label}: choosing Other… lists Font name right under Font, with parent terminal.fontFamily`,
    at0 > 0 && ents0[at0 - 1].id === 'terminal.fontFamily' && ents0[at0].parent === 'terminal.fontFamily' && ents0[at0].label === 'Font name');
  const okCustom = await cmd(page, 'setSetting', { id: 'terminal.fontCustom', value: 'Courier New' });
  const pushedOther = await until(async () => { const s = await lastSettings(page); return valueIn(s, 'terminal.fontCustom') === 'Courier New' ? s : null; });
  check(`${label}: setSetting('terminal.fontCustom', 'Courier New') puts it first in the terminal's font, pushed`,
    okCustom === true && !!pushedOther && /^"?Courier New/.test((await termView(page)).family || ''), JSON.stringify({ fam: (await termView(page)).family, v: valueIn(pushedOther, 'terminal.fontFamily') }));
  await cmd(page, 'setSetting', { id: 'terminal.fontFamily', value: '' });
  const gone0 = await until(async () => { const s = await lastSettings(page); return !entryIn(s, 'terminal.fontCustom') ? s : null; });
  check(`${label}: Default after Other clears the name and hides Font name`, !!gone0 && valueIn(gone0, 'terminal.fontFamily') === '');

  // Taken over: the Mouse capture & text tool is not drawn.
  await openTray(page);
  check(`${label}: the tray has the Mouse capture & text tool`, (await termView(page)).mouseTool);
  await setProfile(page, { hostSettings: ['terminal'] });
  await sleep(500);
  check(`${label}: hosted ['terminal'], the Mouse capture & text tool is not drawn`, !(await termView(page)).mouseTool);
  await setProfile(page, {});
  await sleep(400);
  check(`${label}: hostSettings [] draws it again`, (await termView(page)).mouseTool);
  await foldTray(page);

  await ctx.close();
}

async function terminalClosedPart(browser, errors) {
  const label = 'terminal-closed';
  const { ctx, page } = await newPage(browser, TOUCH(466, 678), CLOSED, errors);
  await page.evaluate(() => window.splitManager.setFontSize(null));
  const ok = await cmd(page, 'setSetting', { id: 'terminal.fontSize', value: 12 });
  await sleep(500);
  check(`${label}: setSetting('terminal.fontSize', 12) is pushed and the terminal draws at 12 px`,
    ok === true && !!(await pushedValue(page, 'terminal.fontSize', 12)) && (await termView(page)).fontSize === 12);
  await page.evaluate(() => window.splitManager.setFontSize(null));
  await cmd(page, 'toggleTools');
  await sleep(300);
  const plain = (await termView(page)).mouseTool;
  await setProfile(page, { ...CLOSED, hostSettings: ['terminal'] });
  await sleep(400);
  check(`${label}: in the tray, the Mouse capture & text tool goes with hostSettings ['terminal']`, plain && !(await termView(page)).mouseTool);
  await ctx.close();
}

async function terminalHostAppearancePart(browser, errors) {
  const label = 'terminal-host-appearance';
  for (const [prof, want] of [[{ appearance: 'dark' }, false], [{}, true]]) {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, prof, errors);
    await sleep(500);
    const snap = await lastSettings(page);
    const has = !!entryIn(snap, 'terminal.appearance');
    check(`${label}: a hosted page ${want ? 'without' : 'with'} a profile appearance ${want ? 'offers' : 'does not offer'} the Appearance entry`, has === want, JSON.stringify({ has, n: snap?.entries?.length }));
    await ctx.close();
  }
}

async function terminalScrollDefaultPart(browser, errors) {
  const label = 'terminal-scroll-default';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, {}, errors);
  // Unset the stored choice (earlier parts wrote one), then let the units and rows re-resolve.
  await page.evaluate(async () => {
    const { stateStore } = await import(TTG_ASSETS + 'js/state-store.js');
    stateStore.dropSection('renderer');
  });
  await sleep(500);
  const snap = await lastSettings(page);
  const v = await termView(page);
  check(`${label}: a hosted page with no stored scroll mode routes the wheel to the program and the row reads The program`,
    v.scrollMode === 'app' && entryIn(snap, 'terminal.scrollMode')?.value === 'app', JSON.stringify({ unit: v.scrollMode, cur: entryIn(snap, 'terminal.scrollMode')?.value }));
  await ctx.close();
}

async function terminalNoHostPart(browser, errors) {
  const label = 'terminal-no-host';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, null, errors, { host: false });
  await page.evaluate(() => window.splitManager.setFontSize(null));
  await openMouseMenu(page);
  const n0 = (await calls(page)).length;
  await menuClick(page, '.mstep[aria-label="Bigger text"]');
  await sleep(400);
  const v = await termView(page);
  check(`${label}: the menu is drawn and Bigger text still works (through the registry)`, v.mouseMenu && v.fontSize === 15 && (await calls(page)).length === n0 + 1,
    JSON.stringify({ menu: v.mouseMenu, size: v.fontSize }));
  await page.evaluate(() => { window.splitManager.setFontSize(null); window.splitManager.toolbar.mouseMenuOpen = false; });
  await ctx.close();
}

// ---- tmux (subplan 06) --------------------------------------------------------------

// Ask tmux itself (the driver runs beside it): the UI agreeing with itself proves little.
const SOCK = '/tmp/wt.sock';
function tmuxOpt(name) {
  try { return execFileSync('tmux', ['-S', SOCK, 'show-options', '-g', '-q', '-v', name], { encoding: 'utf8' }).trim(); } catch (e) { return `ERR ${e.message}`; }
}
function tmuxSet(name, value) {
  try { execFileSync('tmux', ['-S', SOCK, 'set-option', '-g', name, value]); return true; } catch (e) { return false; }
}
const linkView = (page) => page.evaluate(() => {
  const tb = window.splitManager.toolbar, sr = tb.shadowRoot;
  // In the toolbar, or shown alone (tool-form.js: a host's status button) — _q finds both.
  const menu = tb._q ? tb._q('.link-menu') : sr.querySelector('.link-menu');
  const titles = [...(menu?.querySelectorAll('.mtitle') || [])].map((t) => t.textContent.trim());
  const rows = [...(menu?.querySelectorAll('.mitem') || [])].map((b) => b.querySelector('b')?.textContent.trim() || '');
  const hist = tb._q ? tb._q('.save-menu.hist') : sr.querySelector('.save-menu.hist');
  return {
    open: !!menu, titles, rows, conn: !!menu?.querySelector('.mstat'),
    histOpen: !!hist, newWindows: !![...(hist?.querySelectorAll('.save-label') || [])].find((l) => /New windows/.test(l.textContent)),
    persist: !!hist?.querySelector('.hist-persist'), busy: !!tb.tmuxSettingsBusy, set: tb.tmuxSettings,
  };
});
async function openLink(page) {
  if (!(await linkView(page)).open) await page.evaluate(() => window.splitManager.toolbar._toggleLinkMenu());
  await until(async () => (await linkView(page)).set, 4000);
  await sleep(300);
}
async function closeLink(page) {
  if ((await linkView(page)).open) await page.evaluate(() => window.splitManager.toolbar._toggleLinkMenu());
  await sleep(200);
}
const pressLinkRow = (page, title) => page.evaluate((t) => {
  const b = [...window.splitManager.toolbar.shadowRoot.querySelectorAll('.link-menu .mitem')].find((x) => x.querySelector('b')?.textContent.trim() === t);
  if (!b || b.disabled) return false;
  b.click();
  return true;
}, title);

async function tmuxDeskPart(browser, errors) {
  const label = 'tmux-desk';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, {}, errors);
  tmuxSet('status', 'off');
  const known = await until(async () => { const s = await lastSettings(page); return valueIn(s, 'tmux.statusLine') === false && valueIn(s, 'terminal.historyLimit') > 0 ? s : null; }, 8000);
  check(`${label}: the tmux group: three toggles; Terminal > Scrollback: the history default, the persist action — values asked of tmux`,
    !!known && JSON.stringify(known.entries.filter((e) => e.group === 'tmux' || ['terminal.historyLimit', 'terminal.persistHistory'].includes(e.id)).map((e) => [e.id, e.kind, e.scope, e.applies])) === JSON.stringify([
      ['terminal.historyLimit', 'range', 'tmux', true], ['terminal.persistHistory', 'action', 'tmux', true],
      ['tmux.statusLine', 'toggle', 'tmux', true], ['tmux.clipboard', 'toggle', 'tmux', true], ['tmux.renameForward', 'toggle', 'tmux', entryIn(known, 'tmux.renameForward')?.applies]]),
    JSON.stringify((known || await lastSettings(page))?.entries?.filter((e) => e.group === 'tmux' || /^terminal\.(history|persist)/.test(e.id))));

  const okOn = await cmd(page, 'setSetting', { id: 'tmux.statusLine', value: true });
  const pushedOn = await pushedValue(page, 'tmux.statusLine', true, 5000);
  check(`${label}: setSetting('tmux.statusLine', true) answers true, tmux's status is on, and it is pushed after the reply`,
    okOn === true && !!pushedOn && tmuxOpt('status') === 'on', JSON.stringify({ okOn, status: tmuxOpt('status') }));
  await cmd(page, 'setSetting', { id: 'tmux.statusLine', value: false });
  await pushedValue(page, 'tmux.statusLine', false, 5000);
  check(`${label}: … and off again`, tmuxOpt('status') === 'off', tmuxOpt('status'));

  // A change made outside the page (tmux set-option) is pushed (the page re-asks tmux).
  tmuxSet('status', 'on');
  check(`${label}: tmux set-option outside the page is pushed`, !!(await pushedValue(page, 'tmux.statusLine', true, 12000)),
    JSON.stringify(valueIn(await lastSettings(page), 'tmux.statusLine')));
  tmuxSet('status', 'off');
  await pushedValue(page, 'tmux.statusLine', false, 12000);

  // One code path: the status menu's rows.
  await onePath(page, label, "the status menu's tmux status line", 'tmux.statusLine', true, false,
    async () => { await openLink(page); return pressLinkRow(page, 'tmux status line'); }, async () => { await sleep(600); return tmuxOpt('status'); });
  await closeLink(page);
  const clip0 = valueIn(await lastSettings(page), 'tmux.clipboard');
  await onePath(page, label, "the status menu's copy from a program", 'tmux.clipboard', !clip0, clip0,
    async () => { await openLink(page); return pressLinkRow(page, 'copy from a program to this browser'); }, async () => { await sleep(600); return tmuxOpt('set-clipboard'); });
  // One change at a time: a second one is refused while the first awaits tmux's reply.
  await cmd(page, 'setSetting', { id: 'tmux.clipboard', value: clip0 });
  await pushedValue(page, 'tmux.clipboard', clip0, 5000);
  await until(async () => entryIn(await lastSettings(page), 'tmux.statusLine')?.applies === true, 5000);
  await cmd(page, 'setSetting', { id: 'tmux.statusLine', value: false });
  await pushedValue(page, 'tmux.statusLine', false, 5000);
  check(`${label}: after the clipboard's reply the next change goes through (status off again)`, tmuxOpt('status') === 'off', tmuxOpt('status'));
  await closeLink(page);

  // The history default.
  const h0 = valueIn(await lastSettings(page), 'terminal.historyLimit');
  const okH = await cmd(page, 'setSetting', { id: 'terminal.historyLimit', value: 12345 });
  const pushedH = await pushedValue(page, 'terminal.historyLimit', 12345, 12000);
  check(`${label}: setSetting('terminal.historyLimit', 12345) sets tmux's history-limit and is pushed after the reply`,
    okH === true && tmuxOpt('history-limit') === '12345' && !!pushedH, JSON.stringify({ okH, tmux: tmuxOpt('history-limit'), pushed: valueIn(await lastSettings(page), 'terminal.historyLimit') }));
  await cmd(page, 'setSetting', { id: 'terminal.historyLimit', value: h0 });
  await pushedValue(page, 'terminal.historyLimit', h0, 12000);

  // Taken over: the menu keeps the connection details, not the tmux rows; the
  // scrollback form loses its "New windows" rows.
  await openLink(page);
  const plain = await linkView(page);
  await setProfile(page, { hostSettings: ['tmux'] });
  await sleep(400);
  const hv = await linkView(page);
  check(`${label}: hosted ['tmux'], the status menu keeps the connection details but not the three tmux rows`,
    plain.rows.includes('tmux status line') && hv.open && hv.conn && !hv.titles.includes('tmux settings:')
    && !hv.rows.some((r) => ['tmux status line', 'copy from a program to this browser', 'run a command when a window is renamed'].includes(r)),
    JSON.stringify({ plain: plain.rows, hosted: hv }));
  await closeLink(page);
  await setProfile(page, { hostSettings: ['tmux', 'terminal'] });
  await sleep(400);
  await hostRun(page, 'terminal.scrollbackWindow');
  await sleep(800);
  const hh = await linkView(page);
  check(`${label}: hosted ['terminal'], the scrollback form has no "New windows" rows`, hh.histOpen && !hh.newWindows && !hh.persist, JSON.stringify(hh));
  await setProfile(page, {});
  await sleep(400);
  const back = await linkView(page);
  check(`${label}: hostSettings [] draws them again`, back.histOpen && back.newWindows && back.persist, JSON.stringify(back));
  await foldTray(page);

  // Read-only (what a server without -w tells the page): nothing applies; false.
  await page.evaluate(() => window.splitManager.applyWriteAuthority(false));
  await sleep(300);
  const ro = await until(async () => { const s = await lastSettings(page); return entryIn(s, 'tmux.statusLine')?.applies === false ? s : null; });
  check(`${label}: on a read-only server the entries do not apply ("Read-only server") and setSetting answers false`,
    !!ro && entryIn(ro, 'tmux.statusLine').reason === 'Read-only server' && (await cmd(page, 'setSetting', { id: 'tmux.statusLine', value: true })) === false
    && tmuxOpt('status') === 'off', JSON.stringify(entryIn(ro || await lastSettings(page), 'tmux.statusLine')));
  await page.evaluate(() => window.splitManager.applyWriteAuthority(true));
  await ctx.close();
}

async function tmuxClosedPart(browser, errors) {
  const label = 'tmux-closed';
  const { ctx, page } = await newPage(browser, TOUCH(466, 678), CLOSED, errors);
  tmuxSet('status', 'off');
  await until(async () => valueIn(await lastSettings(page), 'tmux.statusLine') === false, 8000);
  const ok = await cmd(page, 'setSetting', { id: 'tmux.statusLine', value: true });
  check(`${label}: setSetting('tmux.statusLine', true) turns tmux's status line on, pushed`,
    ok === true && !!(await pushedValue(page, 'tmux.statusLine', true, 5000)) && tmuxOpt('status') === 'on');
  await cmd(page, 'setSetting', { id: 'tmux.statusLine', value: false });
  await pushedValue(page, 'tmux.statusLine', false, 5000);
  await setProfile(page, { ...CLOSED, hostSettings: ['tmux'] });
  await cmd(page, 'openStatus');
  await until(async () => (await linkView(page)).set, 4000);
  const v = await linkView(page);
  check(`${label}: hosted ['tmux'], openStatus shows the connection details without the tmux rows`, v.open && v.conn && !v.titles.includes('tmux settings:'), JSON.stringify(v));
  await cmd(page, 'openStatus');
  tmuxSet('status', 'off');
  await ctx.close();
}

async function tmuxNoHostPart(browser, errors) {
  const label = 'tmux-no-host';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, null, errors, { host: false });
  tmuxSet('status', 'off');
  await openLink(page);
  const v = await linkView(page);
  const n0 = (await calls(page)).length;
  const pressed = await pressLinkRow(page, 'tmux status line');
  await sleep(1200);
  check(`${label}: the status menu's rows are drawn, and the status line row still works (through the registry)`,
    v.titles.includes('tmux settings:') && pressed && tmuxOpt('status') === 'on' && (await calls(page)).length === n0 + 1, JSON.stringify({ rows: v.rows, status: tmuxOpt('status') }));
  tmuxSet('status', 'off');
  await closeLink(page);
  await ctx.close();
}

// The group subplans append their part here.
const PARTS = [exposeClosedPart, exposeBookPart, noHostPart,
  sidebarDeskPart, sidebarBookPart, sidebarClosedPart, sidebarNoHostPart,
  previewDeskPart, previewBookPart, previewNoHostPart,
  toolbarDeskPart, toolbarClosedPart, toolbarNoHostPart,
  terminalDeskPart, terminalClosedPart, terminalHostAppearancePart, terminalScrollDefaultPart, terminalNoHostPart,
  tmuxDeskPart, tmuxClosedPart, tmuxNoHostPart];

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

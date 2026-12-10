// Verification driver: the panel region drawn OVER the terminals (profile panelOverlay,
// feature panelOverlay; resources/js/panel-region.js, panel-host.js), the way the iPhone
// app uses it in the top-and-bottom fold: its keyboard covers the bottom half, where the
// panel is, so while a panel's field has the keyboard the app sends the TOP half's
// rectangle with panelOverlay: true, and the bottom half again without it after.
//
// Book pose 720×1100 with touch, region in the bottom half, hinge between, hosted
// profile (recents, all controls hosted, hostInput). For toolbarPlace 'terminals' and
// 'panel':
//   • Exposé in the region, its filter field focused and "ed" typed; the profile with the
//     top rectangle and panelOverlay: the field is still the active element with its
//     text and caret, the same Exposé element and backdrop (not rebuilt), Exposé's box is
//     the top rectangle (under the toolbar row with 'panel'), the terminal's rows, cols
//     and box did not change and tmux got no new size, state.inputTarget stayed 'field',
//     typing still filters; Enter leaves the field (inputTarget 'terminal'); back to the
//     bottom region without the flag: Exposé at the bottom, the terminal untouched.
//   • The windows sidebar in the region with the keyboard and a type-ahead filter: the
//     same with the overlay — still focused (inputTarget 'field'), its filter and scroll
//     kept, its box the top rectangle, the terminal untouched; Escape clears the filter
//     and hands the keyboard back (inputTarget 'terminal'); back to the bottom.
// BREAK=overlay serves panel-region.js with the flag ignored (the region cuts the
// terminals as usual): the terminal-untouched checks must then fail.
//
// Run exactly like run.sh does, with DRIVER=verify-panel-overlay.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const VP = { width: 720, height: 1100 };
const BOTTOM = { x: 0, y: 560, width: 720, height: 540 };
const HINGE = { x: 0, y: 550, width: 720, height: 10 };
const TOP = { x: 0, y: 0, width: 720, height: 550 };
const HOSTED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, hinge: HINGE };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state' || all[i].m.type === 'hello') return all[i].m.state;
  return null;
};
async function stateUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await lastState(page);
    if (s && pred(s)) return s;
    await sleep(100);
  }
  return s;
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p);
const same = (a, b) => !!a && !!b && ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= 1);

// The terminal: its size and its box; and every tmux client's size.
const term = (page) => page.evaluate(() => {
  const u = window.splitManager.focusedUnit;
  const el = document.querySelector('#app .region-term');
  const r = el.getBoundingClientRect();
  return { rows: u.terminal.rows, cols: u.terminal.cols, x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
});
const clients = () => { try { return tmux('list-clients', '-F', '#{client_width}x#{client_height}').trim(); } catch (e) { return ''; } };

async function newPage(browser, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: VP, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  if (process.env.BREAK === 'overlay') {
    await ctx.route('**/js/panel-region.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('if (profile?.panelOverlay === true) {', 'if (false) {');
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

const exLook = (page) => page.evaluate(() => {
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const ex = window.splitManager.expose;
  const sr = ex.shadowRoot;
  const field = sr.querySelector('.filter-field');
  const bd = sr.querySelector('.backdrop');
  return {
    same: window.__ex === ex && window.__bd === bd && window.__field === field,
    focused: !!field && sr.activeElement === field,
    value: field?.value ?? null, caret: field?.selectionStart ?? null,
    box: bd ? R(bd.getBoundingClientRect()) : null,
    tiles: [...sr.querySelectorAll('.tile')].filter((t) => t.getBoundingClientRect().width > 0).length,
  };
});

async function exposeCase(browser, place, errors) {
  const label = `expose+${place}`;
  const T = place === 'panel' ? 44 : 0;
  const base = { ...HOSTED, toolbarPlace: place, panelRegion: BOTTOM };
  const { ctx, page } = await newPage(browser, base, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check(`${label}: hello lists panelOverlay; the profile echoes false`, hello?.features?.includes('panelOverlay') && hello?.profile?.panelOverlay === false,
    JSON.stringify({ f: hello?.features, p: hello?.profile?.panelOverlay }));
  await cmd(page, 'showPanel', 'expose');
  await sleep(1500);
  const fieldAt = await page.evaluate(() => {
    const ex = window.splitManager.expose;
    window.__ex = ex;
    window.__bd = ex.shadowRoot.querySelector('.backdrop');
    window.__field = ex.shadowRoot.querySelector('.filter-field');
    const r = window.__field.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await page.touchscreen.tap(fieldAt.x, fieldAt.y);
  await sleep(300);
  await page.keyboard.type('ed');
  await sleep(600);
  const t0 = await term(page);
  const c0 = clients();
  let e = await exLook(page);
  const s0 = await stateUntil(page, (s) => s.inputTarget === 'field');
  const n0 = e.tiles;
  check(`${label}: the filter field has the keyboard with "ed" in it`, e.focused && e.value === 'ed' && s0?.inputTarget === 'field', JSON.stringify({ e, s: s0?.inputTarget }));
  // The keyboard comes up over the bottom half: the panel goes over the top half.
  const m0 = (await msgs(page)).length;
  check(`${label}: setProfile with the top rectangle and panelOverlay answers true`, (await setProfile(page, { ...base, panelRegion: TOP, panelOverlay: true })) === true);
  await sleep(900);
  e = await exLook(page);
  let t = await term(page);
  const want = { x: 0, y: T, width: 720, height: 550 - T };
  check(`${label}: the same Exposé, field and backdrop (not rebuilt); the field still focused with "ed", the caret at its end`,
    e.same && e.focused && e.value === 'ed' && e.caret === 2, JSON.stringify(e));
  check(`${label}: Exposé is drawn over the top rectangle${T ? ' under the toolbar row' : ''}`, same(e.box, want), JSON.stringify({ box: e.box, want }));
  if (T) {
    const tb = await page.evaluate(() => { const r = document.querySelector('tmuxtogo-toolbar').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; });
    check(`${label}: the toolbar row went with the region, to the top`, same(tb, { x: 0, y: 0, width: 720, height: 44 }), JSON.stringify(tb));
  }
  check(`${label}: the terminal kept its rows, cols and box`, JSON.stringify(t) === JSON.stringify(t0), JSON.stringify({ before: t0, after: t }));
  await sleep(600);
  check(`${label}: tmux got no new size`, clients() === c0, `${c0} -> ${clients()}`);
  const s1 = await lastState(page);
  const strays = (await msgs(page)).slice(m0).filter((x) => x.m.type === 'state' && x.m.state.inputTarget !== 'field');
  check(`${label}: inputTarget stayed field throughout`, s1?.inputTarget === 'field' && strays.length === 0, JSON.stringify({ s: s1?.inputTarget, strays: strays.length }));
  await page.keyboard.type('i');
  await sleep(600);
  e = await exLook(page);
  check(`${label}: typing still filters ("edi")`, e.focused && e.value === 'edi' && e.tiles >= 1 && e.tiles <= n0, JSON.stringify({ e, n0 }));
  // Enter: picks as before and leaves the field — the host sees inputTarget terminal.
  await page.keyboard.press('Enter');
  const s2 = await stateUntil(page, (s) => s.inputTarget === 'terminal');
  e = await exLook(page);
  check(`${label}: Enter leaves the field (inputTarget terminal), Exposé stays`, s2?.inputTarget === 'terminal' && !e.focused && e.box, JSON.stringify({ s: s2?.inputTarget, e }));
  await setProfile(page, base);
  await sleep(900);
  e = await exLook(page);
  t = await term(page);
  check(`${label}: back without the flag: Exposé in the bottom region, the same element, the terminal untouched`,
    e.same && same(e.box, { x: 0, y: 560 + T, width: 720, height: 540 - T }) && JSON.stringify(t) === JSON.stringify(t0) && clients() === c0,
    JSON.stringify({ box: e.box, t, t0 }));
  await ctx.close();
}

const sbLook = (page) => page.evaluate(() => {
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const sb = window.splitManager.sidebar;
  let sc = null;
  for (const el of [sb, ...sb.shadowRoot.querySelectorAll('*')]) {
    if (el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) { sc = el; break; }
  }
  return {
    same: window.__sb === sb, open: !sb.collapsed, box: R(sb.getBoundingClientRect()),
    words: (sb._searchWords || []).join(' '), scroll: sc ? Math.round(sc.scrollTop) : null,
  };
});

async function sidebarCase(browser, errors) {
  const label = 'sidebar';
  const base = { ...HOSTED, toolbarPlace: 'terminals', panelRegion: BOTTOM };
  const { ctx, page } = await newPage(browser, base, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await cmd(page, 'showPanel', 'sidebar');
  await sleep(1200);
  // A tap in it gives it the keyboard; typing filters the list (type-ahead).
  await page.evaluate(() => { window.__sb = window.splitManager.sidebar; window.splitManager.sidebar.focusPanel(); });
  await sleep(300);
  await page.keyboard.type('te');
  await sleep(600);
  // Scroll its list a little, if it scrolls.
  await page.evaluate(() => {
    const sb = window.splitManager.sidebar;
    for (const el of [sb, ...sb.shadowRoot.querySelectorAll('*')]) {
      if (el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) { el.scrollTop = 20; break; }
    }
  });
  await sleep(300);
  const t0 = await term(page);
  const c0 = clients();
  let l = await sbLook(page);
  const s0 = await stateUntil(page, (s) => s.inputTarget === 'field');
  check(`${label}: the sidebar in the region has the keyboard and the filter "te"`, l.open && l.words === 'te' && s0?.inputTarget === 'field', JSON.stringify({ l, s: s0?.inputTarget }));
  await setProfile(page, { ...base, panelRegion: TOP, panelOverlay: true });
  await sleep(900);
  const l1 = await sbLook(page);
  const t = await term(page);
  const s1 = await lastState(page);
  check(`${label}: over the top rectangle: the same sidebar, its filter and scroll kept`, l1.same && l1.open && same(l1.box, TOP) && l1.words === 'te' && l1.scroll === l.scroll,
    JSON.stringify({ l, l1 }));
  check(`${label}: still the keyboard's (inputTarget field)`, s1?.inputTarget === 'field', JSON.stringify(s1));
  check(`${label}: the terminal kept its rows, cols and box; tmux got no new size`, JSON.stringify(t) === JSON.stringify(t0) && clients() === c0,
    JSON.stringify({ t0, t, c0, c: clients() }));
  await page.keyboard.press('Escape');
  const s2 = await stateUntil(page, (s) => s.inputTarget === 'terminal');
  const l2 = await sbLook(page);
  check(`${label}: Escape clears the filter and hands the keyboard back (inputTarget terminal), the sidebar stays`,
    s2?.inputTarget === 'terminal' && l2.words === '' && l2.open, JSON.stringify({ s: s2?.inputTarget, l2 }));
  await setProfile(page, base);
  await sleep(900);
  const l3 = await sbLook(page);
  // The type-ahead's preview of the matched window ended with the filter, so compare the
  // terminal's box and tmux's size (the shown view's own size went back with the preview).
  const t3 = await term(page);
  const box = (x) => ({ x: x.x, y: x.y, width: x.width, height: x.height });
  check(`${label}: back without the flag: the sidebar in the bottom region, the terminal's box and tmux's size untouched`,
    l3.same && same(l3.box, BOTTOM) && JSON.stringify(box(t3)) === JSON.stringify(box(t0)) && clients() === c0, JSON.stringify({ l3, t3, t0, c0, c: clients() }));
  // Enter in the filter: accepts as before and hands the keyboard back.
  await page.evaluate(() => window.splitManager.sidebar.focusPanel());
  await sleep(300);
  await page.keyboard.type('te');
  await stateUntil(page, (s) => s.inputTarget === 'field');
  await page.keyboard.press('Enter');
  const s4 = await stateUntil(page, (s) => s.inputTarget === 'terminal');
  check(`${label}: Enter accepts and hands the keyboard back (inputTarget terminal)`, s4?.inputTarget === 'terminal' && (await sbLook(page)).open, JSON.stringify(s4));
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  await exposeCase(browser, 'terminals', errors);
  await exposeCase(browser, 'panel', errors);
  await sidebarCase(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

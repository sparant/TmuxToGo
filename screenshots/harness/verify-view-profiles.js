// Verification driver: view profiles (subplan 01 of plan-tmuxtogo-view-profiles.md, retired; in git at eb9dc9c1).
//
// Four pages on one tmux server:
//   A, B  plain browsers, profile desktop-default          (they share one blob)
//   C     a hosted page (a stub native host, as verify-host-bridge.js makes one): iphone-default
//   D     a plain browser opened with ?viewProfile=work:   desktop-work
// C and D start from "a copy of A's profile": their localStorage names desktop-default as the
// seed, as picking a new name will (subplan 04). A's pins and recents bar exist before C and D
// ever load.
//
// Checks:
//   • B mirrors A (pins and recents), as two browsers always have;
//   • C's and D's first load show A's arrangement (seeded) and each writes it to its own option;
//   • a later pin in A reaches B and neither C nor D; a pin in C reaches none of the others;
//   • tmux holds @ttg_state_desktop-default, @ttg_state_iphone-default and @ttg_state_desktop-work,
//     and @ttg_state is byte-identical before and after;
//   • hello.viewProfile.key in C is iphone-default.
//
// Part "look" (subplan 03): A's browser held a theme and a text size in localStorage before
// its first load; A keeps them and they land in @ttg_state_desktop-default under `look`, and B
// (none of its own) takes them. A theme and a size picked in A apply in B within 3 s without a
// reload (the terminal's font size and theme background), settle (A and B report the same
// size and tmux the same window size for 3 s: no resize loop), and do not change C. A
// bottom-bar pick in A shows the bar in B.
//
// BREAK=profile serves terminal-unit.js sending no Profile: every page then uses @ttg_state and
// the driver must fail.
//
// Part "common" (subplan 02), same pages:
//   • the values in the old @ttg_state before the first load (sessionOrder, toolbar.saveDir) are
//     carried into @ttg_common_state, which also holds migrated: 1 and both profile keys;
//   • a session reordered in A (plain) is reordered in C (hosted) without a reload;
//   • a save directory set in C shows in A, and in the common option.
// BREAK=common serves split-manager.js sending the common writes as TmuxSetState (they land in
// the profile blob): the common option never fills and the part must fail.
//
// Part "picker" (subplan 04): E and F are two pages of ONE browser context on desktop-default, which
// holds arrangement Y (A's pins) while the old @ttg_state holds arrangement X (no pins):
//   • settings.set('profile.create', 'Work 2') in E reloads E onto desktop-work-2 showing Y, not X;
//     @ttg_state_desktop-work-2 exists; F (same browser) follows by itself;
//   • a pin added in E is not in desktop-default; the registry lists default and work-2;
//   • picking `default` in the gear menu's <select> (a real change event) returns E and F to Y
//     without the new pin;
//   • with ?viewProfile=x the entries do not apply; hosted C lists only iphone names.
// BREAK=picker serves view-profile.js writing no seed: the new profile copies X and the part must fail.
// BREAK=look serves look-storage.js with the default storage being localStorage again: the
// look part must fail.
// Run exactly like run.sh does, with DRIVER=verify-view-profiles.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const { stateOption } = require('./state-option.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
const option = (name) => { try { return tmux('show-options', '-gqv', name).trim(); } catch (e) { return ''; } };
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// The stub native host: records what the page posts, as verify-host-bridge.js does.
const fakeHost = () => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
};
// "A new profile starts as a copy of the one it was created from": the seed the picker leaves.
const seedFromDefault = () => {
  try { localStorage.setItem('tmuxtogo-view-profile-seed', 'desktop-default'); } catch (e) { /* none */ }
};

// A browser that picked a look before view profiles: values in its own localStorage.
const localLook = () => {
  try {
    localStorage.setItem('tmuxtogo-theme', 'light');       // the old single value: migrates to the light pick
    localStorage.setItem('tmuxtogo-appearance', 'light');  // so the page is light under the dark OS
    localStorage.setItem('tmuxtogo-font-size', '16');
  } catch (e) { /* none */ }
};

async function open(browser, { hosted = false, query = '', seeded = false, look = false } = {}) {
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: hosted ? { width: 402, height: 874 } : { width: 1400, height: 860 },
    ...(hosted ? { isMobile: true, hasTouch: true } : {}),
  });
  if (process.env.BREAK === 'profile') {
    const a = 'Profile: viewProfile.key, ProfileSeed: viewProfile.seed,';
    await ctx.route('**/js/terminal-unit.js', async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      await route.fulfill({ response: res, body: body.replace(a, '') });
    });
  }
  if (process.env.BREAK === 'common') {
    const a = 'MSG.TmuxSetCommonState, json';
    await ctx.route('**/js/split-manager.js', async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      await route.fulfill({ response: res, body: body.replace(a, 'MSG.TmuxSetState, json') });
    });
  }
  if (process.env.BREAK === 'picker') {
    const a = 'storage?.setItem(SEED_KEY, current);';
    await ctx.route('**/js/view-profile.js', async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      await route.fulfill({ response: res, body: body.replace(a, '') });
    });
  }
  if (process.env.BREAK === 'look') {
    const a = 'export const lookStorage = createLookStorage();';
    await ctx.route('**/js/look-storage.js', async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      await route.fulfill({ response: res, body: body.replace(a, 'export const lookStorage = globalThis.localStorage;') });
    });
  }
  if (hosted) await ctx.addInitScript(fakeHost);
  if (look) await ctx.addInitScript(localLook);
  if (seeded) await ctx.addInitScript(seedFromDefault);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + query, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors };
}

const mgr = (page, fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
// What a page holds: its profile key, the pinned window ids and its stored recents bar.
const held = (page) => page.evaluate(async () => {
  const { stateStore } = await import(TTG_ASSETS + 'js/state-store.js');
  const { viewProfile } = await import(TTG_ASSETS + 'js/view-profile.js');
  return {
    key: viewProfile.key,
    pins: [...window.splitManager.pip.allWindowIds()].sort().join(','),
    recents: JSON.stringify((stateStore.section('recentTabs').windows || []).map((w) => w.id || w.windowId || w)),
  };
});
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v.ok) return v; await sleep(250); }
  return v;
}
const same = (x, y) => x.pins === y.pins && x.recents === y.recents;
// What a page draws: the focused terminal's font size, theme background and cell grid, the
// theme marked on <html>, and whether the bottom bar shows.
const lookOf = (page) => page.evaluate(() => {
  const u = window.splitManager.focusedUnit;
  const t = u && u.terminal;
  const o = (t && t.options) || {};
  const bar = document.querySelector('tmuxtogo-mobile-controls');
  return {
    size: o.fontSize, bg: (o.theme && o.theme.background) || '', theme: document.documentElement.dataset.termTheme || '',
    grid: t ? `${t.cols}x${t.rows}` : '', bar: !!bar && !bar.hidden, reloaded: !window.__lookMark,
  };
});
const lookOption = (o) => { try { return JSON.parse(option(o)).look || {}; } catch (e) { return {}; } };
const stillFor = async (page, before, ms = 3500) => {
  await sleep(ms);
  const now = await held(page);
  return { ok: same(now, before), now };
};

(async () => {
  const browser = await chromium.launch();
  const pages = [];
  try {
    // The old shared option, holding something recognisable: A's first load seeds from it, and
    // nothing may rewrite it afterwards.
    try { tmux('set-option', '-gu', '@ttg_common_state'); } catch (e) { /* unset already */ }
    tmux('set-option', '-g', '@ttg_state', JSON.stringify({ v: 1, rev: 1, toolbar: { recentMax: 5, saveDir: '/seeded-dir' }, legacyMarker: 'old-shared-state', sessionOrder: ['scratch', 'dev', 'ops'] }));
    const oldBlob = option('@ttg_state');
    const wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
    const [W0, W1, W2, W3] = wins;

    // A and B: plain, the same profile.
    const A = await open(browser, { look: true }); pages.push(A);
    const B = await open(browser); pages.push(B);
    await sleep(4500);
    check('the old @ttg_state seeds the first use of desktop-default',
      await A.page.evaluate(async () => (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.get('legacyMarker') === 'old-shared-state'));
    check('A and B are desktop-default', (await held(A.page)).key === 'desktop-default' && (await held(B.page)).key === 'desktop-default');

    // Arrange A: recents from real visits, and two pins.
    await mgr(A.page, (m) => { for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id); m.setRecentsMax(5); });
    for (const id of [W3, W2, W1, W0]) { await mgr(A.page, (m, id) => m.goToWindow(id, 'dev'), id); await sleep(700); }
    await mgr(A.page, (m, a) => { m.pip.addWindow(a[0], {}); m.pip.addWindow(a[1], {}); }, [W1, W2]);
    await sleep(1500);
    const a0 = await held(A.page);
    check('A holds the arrangement (two pins, a recents bar)', a0.pins === [W1, W2].sort().join(',') && JSON.parse(a0.recents).length >= 3, JSON.stringify(a0));

    let r = await until(async () => { const b = await held(B.page); return { ok: same(a0, b), b }; });
    check('B mirrors A (pins and recents)', r.ok, JSON.stringify(r.b));

    // C and D start after the arrangement exists.
    const C = await open(browser, { hosted: true, seeded: true }); pages.push(C);
    const D = await open(browser, { query: '?viewProfile=work', seeded: true }); pages.push(D);
    await sleep(4500);
    const c0 = await held(C.page);
    const d0 = await held(D.page);
    check('C is iphone-default, D is desktop-work', c0.key === 'iphone-default' && d0.key === 'desktop-work', `${c0.key} ${d0.key}`);
    check("C's first load shows A's arrangement (seeded)", same(a0, c0), JSON.stringify({ a0, c0 }));
    check("D's first load shows A's arrangement (seeded)", same(a0, d0), JSON.stringify({ a0, d0 }));

    const hello = await C.page.evaluate(() => (window.__hostMsgs || []).find((m) => m.type === 'hello'));
    check('hello.viewProfile.key in C is iphone-default', hello && hello.viewProfile && hello.viewProfile.key === 'iphone-default', JSON.stringify(hello && hello.viewProfile));

    // tmux: one option per profile; the old shared one untouched.
    await sleep(1500);
    const optA = stateOption();
    const optC = stateOption({ hosted: true });
    const optD = stateOption({ name: 'work' });
    check('tmux holds @ttg_state_desktop-default, @ttg_state_iphone-default and @ttg_state_desktop-work',
      optA === '@ttg_state_desktop-default' && optC === '@ttg_state_iphone-default' && optD === '@ttg_state_desktop-work'
        && [optA, optC, optD].every((o) => { try { return !!JSON.parse(option(o)); } catch (e) { return false; } }),
      [optA, optC, optD].map((o) => `${o}=${option(o).length}B`).join(' '));

    // Part "common": the carried-over values and the profile list.
    const commonOpt = () => { try { return JSON.parse(option('@ttg_common_state')); } catch (e) { return null; } };
    let cm = (await until(async () => { const c = commonOpt(); return { ok: !!(c && c.profiles && c.profiles.keys && c.profiles.keys['iphone-default'] && c.migrated === 1), c }; }, 8000)).c;
    check('@ttg_common_state holds the values @ttg_state had before the first load, and migrated: 1',
      !!cm && JSON.stringify(cm.sessionOrder) === JSON.stringify(['scratch', 'dev', 'ops']) && cm.save && cm.save.dir === '/seeded-dir' && cm.migrated === 1,
      JSON.stringify(cm));
    cm = commonOpt() || {};
    check('…and both keys under profiles.keys (desktop-default, iphone-default; desktop-work too)',
      !!(cm.profiles && cm.profiles.keys && cm.profiles.keys['desktop-default'] && cm.profiles.keys['iphone-default'] && cm.profiles.keys['desktop-work']),
      JSON.stringify(cm.profiles));
    const order = (page) => page.evaluate(() => window.splitManager.sidebar._sessionList().map((s) => s.name).join(','));
    check('A and C show the carried-over session order', (await order(A.page)) === 'scratch,dev,ops' && (await order(C.page)) === 'scratch,dev,ops',
      `${await order(A.page)} | ${await order(C.page)}`);

    // A later pin in A: B follows; C and D do not.
    await mgr(A.page, (m, id) => m.pip.addWindow(id, {}), W3);
    const a1 = await until(async () => { const a = await held(A.page); return { ok: a.pins !== a0.pins, a }; }, 3000);
    r = await until(async () => { const b = await held(B.page); return { ok: b.pins === a1.a.pins, b }; });
    check('a later pin in A reaches B', r.ok && a1.a.pins.split(',').includes(W3), JSON.stringify({ a: a1.a, b: r.b }));
    r = await stillFor(C.page, c0);
    check('…and does not reach C', r.ok, JSON.stringify(r.now));
    r = await stillFor(D.page, d0, 500);
    check('…and does not reach D', r.ok, JSON.stringify(r.now));

    // A pin in C: none of the others change.
    const aBefore = await held(A.page);
    const bBefore = await held(B.page);
    await mgr(C.page, (m, id) => m.pip.addWindow(id, {}), W0);
    const c1 = await until(async () => { const c = await held(C.page); return { ok: c.pins !== c0.pins, c }; }, 3000);
    check('a pin in C shows in C', c1.ok && c1.c.pins.split(',').includes(W0), JSON.stringify(c1.c));
    await sleep(3500);
    check('…and reaches none of A, B or D', same(await held(A.page), aBefore) && same(await held(B.page), bBefore) && same(await held(D.page), d0),
      JSON.stringify({ a: await held(A.page), b: await held(B.page), d: await held(D.page) }));

    // Part "common", live: a reorder in A reaches C, a save directory set in C reaches A.
    await A.page.evaluate(() => window.splitManager.sidebar.reorderSession('ops', 'scratch', false));
    r = await until(async () => { const o = await order(C.page); return { ok: o === 'ops,scratch,dev', o }; }, 8000);
    check('a session reordered in A (plain) is reordered in C (hosted), no reload', r.ok, `${await order(A.page)} | ${r.o}`);
    check('…and the common option holds it', JSON.stringify((commonOpt() || {}).sessionOrder) === JSON.stringify(['ops', 'scratch', 'dev']), JSON.stringify((commonOpt() || {}).sessionOrder));
    await C.page.evaluate(() => window.splitManager.setSaveDir('/from-c'));
    r = await until(async () => { const d = await A.page.evaluate(() => window.splitManager.saveDir()); return { ok: d === '/from-c', d }; }, 8000);
    check('a save directory set in C shows in A', r.ok, r.d);
    check('…and in @ttg_common_state save.dir', ((commonOpt() || {}).save || {}).dir === '/from-c', JSON.stringify((commonOpt() || {}).save));
    check('the profile blobs do not hold the new values', ['@ttg_state_desktop-default', '@ttg_state_iphone-default'].every((o) => {
      try { const j = JSON.parse(option(o)); return !(j.toolbar && j.toolbar.saveDir === '/from-c') && JSON.stringify(j.sessionOrder || []) !== JSON.stringify(['ops', 'scratch', 'dev']); } catch (e) { return false; }
    }));

    // The persisted blobs agree with what the pages hold, and the old option never moved.
    const pinsOf = (o) => { try { return (JSON.parse(option(o)).pip.wins || []).map((w) => String(w.id || w.windowId || w).replace(/^tmux:/, '')).sort().join(','); } catch (e) { return 'unreadable'; } };
    check('tmux: desktop-default has A\'s three pins, iphone-default has C\'s, desktop-work has the first two',
      pinsOf(optA) === a1.a.pins && pinsOf(optC) === c1.c.pins && pinsOf(optD) === d0.pins,
      JSON.stringify({ a: pinsOf(optA), c: pinsOf(optC), d: pinsOf(optD) }));
    check('@ttg_state is byte-identical before and after', option('@ttg_state') === oldBlob, `${oldBlob.length} -> ${option('@ttg_state').length} bytes`);
    // ---- part "look" ----------------------------------------------------------------
    const la = await lookOf(A.page);
    check('look: A keeps the theme and text size its browser had before its first load',
      la.theme === 'light' && la.size === 16 && la.bg === '#f9f9f7',
      JSON.stringify({ ...la, local: await A.page.evaluate(() => [localStorage.getItem('tmuxtogo-theme'), localStorage.getItem('tmuxtogo-font-size')]) }));
    const lo = lookOption(optA);
    check('look: they are in @ttg_state_desktop-default under look (migrated)',
      lo['tmuxtogo-theme'] === 'light' && lo['tmuxtogo-font-size'] === '16' && lo.migrated === 1,
      JSON.stringify({ tmux: lo, a: await A.page.evaluate(async () => (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look')) }));
    r = await until(async () => { const b = await lookOf(B.page); return { ok: b.theme === 'light' && b.size === 16, b }; }, 3000);
    check('look: B, with no look of its own, takes the profile\'s', r.ok, JSON.stringify(r.b));
    const lc0 = await lookOf(C.page);
    for (const p of [A, B, C]) await p.page.evaluate(() => { window.__lookMark = 1; });

    await mgr(A.page, (m) => { m.setAppearance('dark'); m.setTermTheme('tmuxtogo'); m.setFontSize(18); });
    const t0 = Date.now();
    r = await until(async () => { const b = await lookOf(B.page); return { ok: b.theme === 'tmuxtogo' && b.bg === '#000000' && b.size === 18, b }; }, 3000);
    check('look: a theme and a size set in A apply in B within 3 s, without a reload',
      r.ok && !r.b.reloaded, `${Date.now() - t0} ms ${JSON.stringify(r.b)}`);
    // Settles: the same sizes for 3 s (no resize bouncing between the two pages).
    const winSize = () => { try { return tmux('display-message', '-p', '-t', 'dev', '#{window_width}x#{window_height}').trim(); } catch (e) { return '?'; } };
    await sleep(500);
    const samples = [];
    for (let i = 0; i < 12; i++) {
      const a = await lookOf(A.page); const b = await lookOf(B.page);
      samples.push(`${a.size}/${a.grid} ${b.size}/${b.grid} ${winSize()}`);
      await sleep(250);
    }
    check('look: the size change settles (A and B report the same size, tmux the same window size, for 3 s)',
      new Set(samples).size === 1 && samples[0].startsWith('18/') && samples[0].split(' ')[1].startsWith('18/'),
      [...new Set(samples)].join(' | '));
    const lc1 = await lookOf(C.page);
    check('look: …and C (another profile) does not change',
      lc1.theme === lc0.theme && lc1.size === lc0.size && lc1.bg === lc0.bg && !lc1.reloaded, JSON.stringify({ lc0, lc1 }));

    const barB0 = (await lookOf(B.page)).bar;
    await A.page.evaluate(async () => (await import(TTG_ASSETS + 'js/bottom-bar.js')).setBottomBar(true));
    r = await until(async () => { const b = await lookOf(B.page); return { ok: b.bar, b }; }, 3000);
    check('look: a bottom-bar pick in A shows the bar in B', !barB0 && r.ok, JSON.stringify({ barB0, b: r.b }));
    await A.page.evaluate(async () => (await import(TTG_ASSETS + 'js/bottom-bar.js')).setBottomBar(false));


    // Part "picker": E and F, one browser context, on desktop-default (arrangement Y).
    const Y = (await held(A.page)).pins;
    const E = await open(browser); pages.push(E);
    const F = { ctx: E.ctx, page: await E.ctx.newPage(), errors: [] };
    F.page.on('pageerror', (e) => F.errors.push(String(e)));
    await F.page.goto(URL, { waitUntil: 'domcontentloaded' });
    pages.push(F);
    await sleep(4500);
    const optionNames = (page) => page.evaluate(async () => (await import(TTG_ASSETS + 'js/settings-registry.js')).settings.entry('profile.name').options.map((o) => o.value));
    r = await until(async () => { const e = await held(E.page); return { ok: e.key === 'desktop-default' && e.pins === Y, e }; });
    check('picker setup: E shows desktop-default with arrangement Y (pins), not the old X', r.ok && Y.split(',').length >= 3, JSON.stringify({ Y, e: r.e }));
    check('picker setup: the old @ttg_state holds a different arrangement', !/"wins"/.test(oldBlob));
    await E.page.evaluate(async () => {
      const { settings } = await import(TTG_ASSETS + 'js/settings-registry.js');
      setTimeout(() => settings.set('profile.create', 'Work 2'), 0);
    });
    r = await until(async () => { try { const e = await held(E.page); return { ok: e.key === 'desktop-work-2' && e.pins === Y, e }; } catch (err) { return { ok: false, e: String(err) }; } }, 15000);
    check("settings.set('profile.create', 'Work 2') reloads E onto desktop-work-2 showing Y (not X)", r.ok, JSON.stringify(r.e));
    const optW2 = stateOption({ name: 'work-2' });
    r = await until(async () => { const o = option(optW2); return { ok: o !== '' && o !== '{}', o }; }, 8000);
    check('@ttg_state_desktop-work-2 exists', optW2 === '@ttg_state_desktop-work-2' && r.ok, `${optW2}=${(r.o || '').length}B`);
    r = await until(async () => { try { const f = await held(F.page); return { ok: f.key === 'desktop-work-2', f }; } catch (err) { return { ok: false, f: String(err) }; } }, 15000);
    check('F (a second page of the same browser) reloads onto desktop-work-2 by itself', r.ok, JSON.stringify(r.f));
    await mgr(E.page, (m, id) => m.pip.addWindow(id, {}), W0);
    await sleep(3500);
    const pinsIn = (o) => { try { return (JSON.parse(option(o)).pip.wins || []).map((w) => String(w.id || w.windowId || w).replace(/^tmux:/, '')).sort(); } catch (e) { return ['unreadable']; } };
    check('a pin added now is in desktop-work-2 and not in desktop-default', pinsIn(optW2).includes(W0) && !pinsIn(optA).includes(W0), JSON.stringify({ w2: pinsIn(optW2), def: pinsIn(optA) }));
    r = await until(async () => { const v = await optionNames(E.page); return { ok: v.includes('default') && v.includes('work-2'), v }; }, 8000);
    check('the registry snapshot lists default and work-2', r.ok && r.v[0] === 'default', JSON.stringify(r.v));
    await E.page.evaluate(() => { const t = window.splitManager.toolbar; t.toolsOpen = true; t.mouseMenuOpen = true; });
    await E.page.locator('.profile-select').selectOption('default', { timeout: 8000 });
    r = await until(async () => { try { const e = await held(E.page); return { ok: e.key === 'desktop-default' && e.pins === Y, e }; } catch (err) { return { ok: false, e: String(err) }; } }, 15000);
    check("picking default in the gear menu's select returns E to Y, without the new pin", r.ok && !r.e.pins.includes(W0), JSON.stringify(r.e));
    r = await until(async () => { try { const f = await held(F.page); return { ok: f.key === 'desktop-default', f }; } catch (err) { return { ok: false, f: String(err) }; } }, 15000);
    check('…and F follows back', r.ok, JSON.stringify(r.f));
    const G = await open(browser, { query: '?viewProfile=x' }); pages.push(G);
    await sleep(3500);
    const applies = (page) => page.evaluate(async () => { const { settings } = await import(TTG_ASSETS + 'js/settings-registry.js'); return ['profile.name', 'profile.create'].map((id) => settings.entry(id).applies); });
    check('with ?viewProfile=x neither profile entry applies', JSON.stringify(await applies(G.page)) === '[false,false]', JSON.stringify(await applies(G.page)));
    check('hosted C lists only iphone names', JSON.stringify(await optionNames(C.page)) === '["default"]', JSON.stringify(await optionNames(C.page)));
    check('no page errors', pages.every((p) => p.errors.length === 0), pages.map((p) => p.errors.join('|')).join(' / '));
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  for (const p of pages) await p.ctx.close().catch(() => {});
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

// Verification driver: every hover-only control has a touch way in (item-actions.js,
// item-menu.js) — a visible "⋯" on the item, at least 44 px square, opening the
// item's actions in words — and a mouse keeps its hover controls unchanged.
//
// Touch page (isMobile + hasTouch, real touches through CDP Input.dispatchTouchEvent,
// so Chrome sends its own compat mouse events and click):
//   • recents strip: one "⋯" after the tabs; its menu holds the strip's Clear only; a
//     tapped tab's × takes that tab out of Recent; a tap
//     outside closes the menu and selects nothing; a tap on a tab previews it and a
//     second tap selects it (tap-hover.js), and the hover × stays hidden on the tab
//     just tapped (WebKit's sticky :hover);
//   • windows list: a row's "⋯" (pin and × hidden), menu Pin / Rename / Kill; Pin pins,
//     the menu then offers Unpin; Kill asks first (No keeps the window); a tap on the
//     row's body arms the row and a second tap selects (tap-arm.js); a session tab's
//     "⋯" offers Rename and Kill;
//   • clipboard: a ring row's "⋯" offers Pin, Next copy here and Clear (Clear empties the slot in tmux too); a tap on a
//     row's body still focuses it;
//   • Pinned bar tile: the "⋯" in the label, its 44 px target reaching up into the
//     frame; the hover cluster never shows; Float in a corner, then (from the corner
//     box) Move back to the pinned bar, then Unpin; a tap on a tile still selects;
//   • split view header: grows to 44 px, its buttons give way to a "⋯" whose menu
//     moves and closes the view;
//   • hosted (a fold's panel region): the panned strip's "⋯" sits after the last tab
//     and a pan to the end shows it whole; the Pinned panel's tile menu is Unpin only.
// Desktop page (mouse): no "⋯" is drawn anywhere; hovering a recents tab shows its ×,
// a windows row its pin and ×, a tile its cluster, the top of a split view its
// buttons; a click on a tab still selects.
//
// BREAK=css serves item-menu.js with the "⋯" never shown: the touch checks must fail.
// Run exactly like run.sh does, with DRIVER=verify-touch-actions.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const BOOK = {
  vp: { width: 669, height: 1100 },
  profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z,
    panelRegion: { x: 0, y: 560, width: 669, height: 540 }, hinge: { x: 0, y: 550, width: 669, height: 10 } },
};
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

// Page-side: the shadow root of a component, and facts about an element in it.
const helpers = () => {
  const rootOf = (name) => {
    const m = window.splitManager;
    if (name === 'pip') return m.pip?.shadowRoot;
    if (name === 'toolbar') return document.querySelector('tmuxtogo-toolbar')?.shadowRoot;
    if (name === 'sidebar') return document.querySelector('tmuxtogo-sidebar')?.shadowRoot;
    if (name.startsWith('head')) return document.querySelectorAll('tmuxtogo-region-head')[Number(name.slice(4) || 0)]?.shadowRoot;
    return null;
  };
  const facts = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height),
      top: Math.round(r.top), left: Math.round(r.left), display: cs.display, opacity: cs.opacity, pe: cs.pointerEvents };
  };
  const deepTop = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  window.__ta = {
    rootOf, facts, deepTop,
    q(name, sel) { return facts(rootOf(name)?.querySelector(sel)); },
    all(name, sel) { return [...(rootOf(name)?.querySelectorAll(sel) || [])].map(facts); },
    // The open item menu of a component (item-menu.js draws it in a layer on <body>).
    panel(name) {
      const layer = rootOf(name)?.host?._itemMenu?.layer;
      return layer?.classList.contains('show') ? layer.shadowRoot.querySelector('.panel') : null;
    },
    menu(name) {
      const p = this.panel(name);
      if (!p) return null;
      const out = [`#${p.querySelector('.title')?.textContent || ''}`];
      for (const c of p.querySelector('.rows').children) {
        if (c.classList.contains('sep')) { out.push('---'); continue; }
        out.push(`${c.classList.contains('danger') ? '!' : ''}${c.disabled ? '~' : ''}${c.getAttribute('aria-checked') === 'true' ? '✓' : ''}${c.querySelector('.label')?.textContent || ''}`);
      }
      return out;
    },
    menuItem(name, text) {
      const items = [...(this.panel(name)?.querySelectorAll('.item') || [])];
      const el = items.find((b) => (b.querySelector('.label')?.textContent || '').includes(text));
      return facts(el);
    },
    // Is the element on top at (x, y) the given one (or inside it)?
    hits(name, sel, x, y) {
      const want = rootOf(name)?.querySelector(sel);
      const top = deepTop(x, y);
      return !!want && !!top && (top === want || want.contains(top));
    },
    // Every "⋯" drawn anywhere.
    moresShown() {
      const out = [];
      const roots = [document];
      for (let i = 0; i < roots.length; i++) for (const el of roots[i].querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
      for (const r of roots) for (const el of r.querySelectorAll('.ttg-more')) if (getComputedStyle(el).display !== 'none') out.push(el.className);
      return out;
    },
  };
};

async function newPage(browser, opts, profile) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, deviceScaleFactor: 1, ...opts });
  if (process.env.BREAK === 'css') {
    await ctx.route('**/js/item-menu.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('.ttg-more { display: inline-flex; }', '.ttg-more { display: none; }');
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  await ctx.addInitScript(helpers);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, errors };
}

async function tap(cdp, p, ms = 60) {
  if (!p) return;   // nothing to tap: the check that needed it fails on its own
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const T = (page) => ({
  q: (name, sel) => page.evaluate(([n, s]) => window.__ta.q(n, s), [name, sel]),
  all: (name, sel) => page.evaluate(([n, s]) => window.__ta.all(n, s), [name, sel]),
  menu: (name) => page.evaluate((n) => window.__ta.menu(n), name),
  item: (name, text) => page.evaluate(([n, t]) => window.__ta.menuItem(n, t), [name, text]),
  hits: (name, sel, x, y) => page.evaluate(([n, s, x, y]) => window.__ta.hits(n, s, x, y), [name, sel, x, y]),
  win: () => page.evaluate(() => window.splitManager.focusedUnit.layout?.activeWindowId || ''),
});
const big = (f) => !!f && f.w >= 44 && f.h >= 44;
async function until(fn, pred, ms = 4000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (pred(v)) return v; await sleep(100); }
  return v;
}

// ---- touch -------------------------------------------------------------------------
async function touchPart(browser) {
  const { ctx, page, errors } = await newPage(browser, { viewport: { width: 1000, height: 800 }, isMobile: true, hasTouch: true });
  const cdp = await ctx.newCDPSession(page);
  const t = T(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const home = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    m.sidebar.collapsed = true;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    return { id: l.activeWindowId, session: l.sessionName, wins: l.windows.map((w) => ({ id: w.id, index: w.index, name: w.name })) };
  });
  // A few visits, so the strip holds several tabs.
  for (const w of [...home.wins.slice(1, 4), home.wins[0]]) {
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [w.id, home.session]);
    await sleep(700);
  }
  await sleep(800);

  // -- recents strip --
  const more = await t.q('toolbar', '.strip-more');
  check('touch strip: a "⋯" after the tabs, at least 44×44', big(more) && more.display !== 'none', JSON.stringify(more));
  const recent0 = await page.evaluate(() => document.querySelector('tmuxtogo-toolbar').recent.map((w) => w.id));
  await tap(cdp, more);
  await sleep(400);
  let menu = await t.menu('toolbar');
  check('touch strip: its menu holds the strip\'s Clear only (a tab comes out by the × its tap shows)',
    !!menu && JSON.stringify(menu.filter((x) => !x.startsWith('#'))) === '["!Clear the recents strip…"]', JSON.stringify({ menu, recent0 }));
  const rows = await page.evaluate(() => [...(window.__ta.panel('toolbar')?.querySelectorAll('.item') || [])].map((b) => window.__ta.facts(b)));
  check('touch strip: menu rows are at least 44 px tall', rows.length > 0 && rows.every((r) => r.h >= 44), JSON.stringify(rows.map((r) => r.h)));
  await page.keyboard.press('Escape');
  await sleep(300);
  // A tab out of Recent: hold it (its × shows on it), tap the ×.
  const victim = recent0[1];
  const vt = await page.evaluate((id) => {
    const tb = document.querySelector('tmuxtogo-toolbar'), i = tb.recent.findIndex((w) => w.id === id);
    const el = tb.shadowRoot.querySelectorAll('.rtab:not(.spare) .tab')[i];
    el.scrollIntoView({ inline: 'center', block: 'nearest' });
    return window.__ta.facts(el);
  }, victim);
  await tap(cdp, vt, 650);
  await sleep(500);
  const vx = await t.q('toolbar', '.rtab .tap-close');
  if (vx) await tap(cdp, vx);
  await sleep(800);
  const recent1 = await page.evaluate(() => document.querySelector('tmuxtogo-toolbar').recent.map((w) => w.id));
  check('touch strip: a held tab\'s × takes it out of Recent',
    !!vx && !recent1.includes(victim), JSON.stringify({ victim, recent1, vx }));
  // A tap outside closes the menu and does nothing else.
  const before = await t.win();
  await tap(cdp, await t.q('toolbar', '.strip-more'));
  await sleep(400);
  const opened = !!(await t.menu('toolbar'));
  const tabsNow = await t.all('toolbar', '.rtab:not(.spare) .tab');
  await tap(cdp, tabsNow.find((x, i) => i > 0) || tabsNow[0]);
  await sleep(700);
  check('touch strip: a tap outside the open menu closes it and selects nothing',
    opened && !(await t.menu('toolbar')) && (await t.win()) === before, JSON.stringify({ opened, before, now: await t.win() }));
  // Select still works, and the tapped tab shows no ×.
  const tabs = await page.evaluate(() => {
    const tb = document.querySelector('tmuxtogo-toolbar');
    return [...tb.shadowRoot.querySelectorAll('.rtab:not(.spare) .tab')].map((el, i) => ({ ...window.__ta.facts(el), id: tb.recent[i]?.id }));
  });
  const pick = tabs.find((x) => x.id !== before);
  await tap(cdp, pick);
  const picked = await until(t.win, (w) => w === pick?.id, 1500);
  check('touch strip: a single tap on a tab selects its window at once', picked === pick?.id, JSON.stringify({ picked, want: pick?.id }));
  const closeShown = await page.evaluate((id) => {
    const tb = document.querySelector('tmuxtogo-toolbar');
    const i = tb.recent.findIndex((w) => w.id === id);
    const el = tb.shadowRoot.querySelectorAll('.rtab:not(.spare) .tab')[i]?.querySelector('.close');
    return el ? getComputedStyle(el).display : 'missing';
  }, pick?.id);
  check('touch strip: no hover × on the tab just tapped (a tap holds nothing)', closeShown === 'none', closeShown);

  // -- windows list --
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = false; });
  await sleep(900);
  const target = home.wins.find((w) => w.id !== (picked || before));
  const rowSel = `.window-tab[data-win="${target.id}"]`;
  const rowMore = await t.q('sidebar', `${rowSel} .row-more`);
  const hidden = await page.evaluate((sel) => {
    const r = document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector(sel);
    return { kill: getComputedStyle(r.querySelector('.kill')).display, pin: getComputedStyle(r.querySelector('.pin')).display };
  }, rowSel);
  check('touch windows list: a row\'s "⋯" is at least 44×44, its pin and × hidden',
    big(rowMore) && hidden.kill === 'none' && hidden.pin === 'none', JSON.stringify({ rowMore, hidden }));
  await tap(cdp, rowMore);
  await sleep(400);
  menu = await t.menu('sidebar');
  check('touch windows list: menu Pin, Rename, then Kill/Remove last',
    !!menu && menu[1] === 'Pin' && menu[2] === 'Rename' && menu[3] === '---' && /^!(Kill window|Remove from this session)/.test(menu[4]), JSON.stringify(menu));
  await tap(cdp, await t.item('sidebar', 'Pin'));
  const pinned = await until(() => page.evaluate((id) => window.splitManager.pip.windowIds().includes(id), target.id), (v) => v, 3000);
  check('touch windows list: Pin pins the window', pinned === true);
  await sleep(600);
  await tap(cdp, await t.q('sidebar', `${rowSel} .row-more`));
  await sleep(400);
  menu = await t.menu('sidebar');
  check('touch windows list: the menu then offers Unpin', !!menu && menu[1] === 'Unpin', JSON.stringify(menu));
  await tap(cdp, (await t.item('sidebar', 'Kill window')) || (await t.item('sidebar', 'Remove from this session')));
  await sleep(500);
  const ask = await t.q('sidebar', '.ttg-confirm.show');
  check('touch windows list: Kill asks first', !!ask, JSON.stringify(ask));
  if (ask) await tap(cdp, await t.q('sidebar', '.ttg-confirm.show button.no'));
  await sleep(1200);
  const still = tmux('list-windows', '-a', '-F', '#{window_id}').split('\n').includes(target.id);
  check('touch windows list: No keeps the window', still);
  const row = await t.q('sidebar', rowSel);
  // A tap arms the row (tap-arm.js), a second tap on it selects.
  await tap(cdp, { x: row.left + 30, y: row.y });
  await sleep(400);
  await tap(cdp, { x: row.left + 30, y: row.y });
  const sel = await until(t.win, (w) => w === target.id, 3000);
  check('touch windows list: two taps on the row\'s body select it (the first arms it)', sel === target.id, JSON.stringify({ sel, want: target.id }));
  const sessMore = await t.q('sidebar', '.session-tab.has-more .row-more');
  await tap(cdp, sessMore);
  await sleep(400);
  menu = await t.menu('sidebar');
  check('touch windows list: a session tab\'s "⋯" (44×44) offers Rename and Kill session',
    big(sessMore) && !!menu && menu.includes('Rename') && menu.some((x) => /^!Kill session/.test(x)), JSON.stringify({ sessMore, menu }));
  await tap(cdp, { x: row.left + 30, y: row.y });
  await sleep(500);
  check('touch windows list: a tap outside closes it, selecting nothing', !(await t.menu('sidebar')) && (await t.win()) === target.id);

  // -- clipboard --
  tmux('set-buffer', '-b', 'ttg-clip-01', '--', 'touch-actions-alpha');
  tmux('set-buffer', '-b', 'ttg-clip-02', '--', 'touch-actions-bravo');
  const bufRow = (text) => page.evaluate((txt) => {
    const r = document.querySelector('tmuxtogo-sidebar').shadowRoot;
    const b = [...r.querySelectorAll('.clipboard .buf')].find((x) => x.textContent.includes(txt));
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    return { ...window.__ta.facts(b), more: window.__ta.facts(b.querySelector('.row-more')), kill: getComputedStyle(b.querySelector('.kill')).display, focused: b.classList.contains('focused') };
  }, text);
  const alpha = await until(() => bufRow('touch-actions-alpha'), (v) => !!v, 6000);
  check('touch clipboard: a buffer row\'s "⋯" is at least 44×44, its × hidden',
    !!alpha && big(alpha.more) && alpha.kill === 'none', JSON.stringify(alpha));
  if (alpha) {
    await tap(cdp, alpha.more);
    await sleep(400);
    menu = await t.menu('sidebar');
    check('touch clipboard: the ring row\'s menu offers Pin, Next copy here and Clear', !!menu && menu.includes('Pin') && menu.includes('Next copy here') && menu.includes('!Clear'), JSON.stringify(menu));
    await tap(cdp, await t.item('sidebar', 'Clear'));
    const gone = await until(() => bufRow('touch-actions-alpha'), (v) => !v, 4000);
    const inTmux = tmux('list-buffers', '-F', '#{buffer_sample}').includes('touch-actions-alpha');
    check('touch clipboard: Clear empties the slot, in tmux too', !gone && !inTmux);
  }
  const bravo = await bufRow('touch-actions-bravo');
  if (bravo) { await tap(cdp, { x: bravo.left + 30, y: bravo.y }); await sleep(400); await tap(cdp, { x: bravo.left + 30, y: bravo.y }); }
  const focusedB = await until(() => bufRow('touch-actions-bravo'), (v) => v?.focused, 3000);
  check('touch clipboard: two taps on a row\'s body focus it (the first arms it)', !!focusedB?.focused, JSON.stringify(focusedB));
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  try { tmux('delete-buffer', '-b', 'ttgtb'); } catch (_) {}

  // -- Pinned bar tile --
  const pins = await page.evaluate((cur) => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    const two = l.windows.filter((w) => w.id !== cur).slice(0, 2);
    for (const w of two) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    m.pip.setHidden(false); m.pip.setEdge('bottom');
    return two.map((w) => w.id);
  }, await t.win());
  await sleep(1800);
  const tsel = (id) => `.ptile[data-window="${id}"]`;
  const tm = await t.q('pip', `${tsel(pins[0])} .plabel .ttg-more`);
  const reach = tm ? await t.hits('pip', `${tsel(pins[0])} .plabel .ttg-more`, tm.x, tm.top + tm.h - 40) : false;
  check('touch tile: a "⋯" in the label, 44 wide, its target reaching 44 px up', !!tm && tm.w >= 44 && reach, JSON.stringify({ tm, reach }));
  await tap(cdp, tm);
  await sleep(400);
  menu = await t.menu('pip');
  check('touch tile: menu Float in each corner, then Unpin last',
    !!menu && menu.filter((x) => /^Float in the /.test(x)).length === 4 && menu.at(-1) === '!Unpin', JSON.stringify(menu));
  const tb = await page.evaluate((s) => [...window.splitManager.pip.shadowRoot.querySelectorAll(`${s} .tbtn`)].map((b) => getComputedStyle(b).opacity), tsel(pins[0]));
  check('touch tile: the hover cluster stays hidden after the tap', tb.length > 0 && tb.every((o) => o === '0'), JSON.stringify(tb));
  await tap(cdp, await t.item('pip', 'top-right'));
  const slot = await until(() => page.evaluate((id) => window.splitManager.pip.slotOf(id), pins[0]), (v) => v === 'tr', 3000);
  check('touch tile: Float in the top-right corner moves it there', slot === 'tr', slot);
  await sleep(1200);
  await tap(cdp, await t.q('pip', `${tsel(pins[0])} .plabel .ttg-more`));
  await sleep(400);
  menu = await t.menu('pip');
  check('touch tile: from the corner box, its own corner checked and Move back to the pinned bar offered',
    !!menu && menu.some((x) => x === '~✓Floating in the top-right corner') && menu.includes('Move back to the pinned bar'), JSON.stringify(menu));
  await tap(cdp, await t.item('pip', 'Move back'));
  const back = await until(() => page.evaluate((id) => window.splitManager.pip.slotOf(id), pins[0]), (v) => v === 'bar', 3000);
  check('touch tile: Move back to the pinned bar', back === 'bar', back);
  await sleep(1200);
  const frame = await t.q('pip', `${tsel(pins[1])} .pframe`);
  await tap(cdp, frame);
  const chose = await until(t.win, (w) => w === pins[1], 4000);
  check('touch tile: a tap on a tile still selects its window', chose === pins[1], JSON.stringify({ chose, want: pins[1] }));
  await sleep(1200);
  await tap(cdp, await t.q('pip', `${tsel(pins[0])} .plabel .ttg-more`));
  await sleep(400);
  await tap(cdp, await t.item('pip', 'Unpin'));
  const unpinned = await until(() => page.evaluate((id) => !window.splitManager.pip.windowIds().includes(id), pins[0]), (v) => v, 3000);
  check('touch tile: Unpin unpins it', unpinned === true);
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await sleep(600);

  // -- split view header --
  await page.evaluate(() => window.splitManager.splitAdd('row'));
  await sleep(1500);
  const head = await page.evaluate(() => window.__ta.facts(document.querySelectorAll('tmuxtogo-region-head')[0]));
  const hm = await t.q('head0', '.more');
  const hb = await t.all('head0', '.tbtn');
  check('touch split header: 44 px tall, its buttons give way to a 44×44 "⋯"',
    head?.h === 44 && big(hm) && hb.every((b) => b.display === 'none'), JSON.stringify({ head, hm, hb: hb.map((b) => b.display) }));
  await tap(cdp, hm);
  await sleep(400);
  menu = await t.menu('head0');
  check('touch split header: menu moves the view, and closes it last',
    !!menu && menu.some((x) => /^Move this view (right|left)$/.test(x)) && menu.at(-1) === '!Close this view', JSON.stringify(menu));
  const views0 = await page.evaluate(() => document.querySelectorAll('tmuxtogo-region-head').length);
  await tap(cdp, await t.item('head0', 'Close this view'));
  await sleep(1200);
  const split = await page.evaluate(() => document.getElementById('app')?.classList.contains('split-active'));
  check('touch split header: Close this view closes it', views0 >= 2 && split === false, JSON.stringify({ views0, split }));

  check('touch: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ---- the hosted Pinned panel ---------------------------------------------------------
async function hostedPart(browser) {
  const { ctx, page, errors } = await newPage(browser, { viewport: BOOK.vp, isMobile: true, hasTouch: true }, BOOK.profile);
  const cdp = await ctx.newCDPSession(page);
  const t = T(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const id = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const x of [...m.pip.windowIds()]) m.pip.removeWindow(x);
    const w = l.windows.find((x) => x.id !== l.activeWindowId);
    m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    return w.id;
  });
  // The panned strip carries its "⋯" after the last tab, inside the scroller: a pan
  // to the end shows it whole.
  for (const w of (await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((x) => [x.id, x.session || window.splitManager.focusedUnit.layout.sessionName]))).slice(0, 6)) {
    await page.evaluate(([i, s]) => window.splitManager.goToWindow(i, s), w);
    await sleep(500);
  }
  await sleep(800);
  const sm = await page.evaluate(() => {
    const r = document.querySelector('tmuxtogo-toolbar').shadowRoot;
    const tabs = r.querySelector('.tabs');
    const more = r.querySelector('.strip-more');
    if (!tabs || !more) return null;
    tabs.scrollLeft = tabs.scrollWidth;
    const a = tabs.getBoundingClientRect(), b = more.getBoundingClientRect();
    return { inside: tabs.contains(more), pans: document.querySelector('tmuxtogo-toolbar').stripPans, w: Math.round(b.width), h: Math.round(b.height),
      whole: b.left >= a.left - 1 && b.right <= a.right + 1, x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
  });
  await sleep(300);
  if (sm) await tap(cdp, sm);
  await sleep(400);
  const sMenu = await t.menu('toolbar');
  check('hosted strip: the "⋯" scrolls with the tabs, whole at the end, 44×44, and opens the strip\'s menu',
    !!sm && sm.pans && sm.inside && sm.whole && sm.w >= 44 && sm.h >= 44 && !!sMenu && sMenu.at(-1) === '!Clear the recents strip…', JSON.stringify({ sm, sMenu }));
  await page.keyboard.press('Escape');
  await sleep(300);
  const ok = await page.evaluate(() => window.tmuxToGoHost?.command('showPanel', 'preview'));
  await sleep(1800);
  const tm = await t.q('pip', `.ptile[data-window="${id}"] .plabel .ttg-more`);
  if (tm) await tap(cdp, tm);
  await sleep(400);
  const menu = await t.menu('pip');
  check('hosted Pinned panel: the tile\'s "⋯" offers Unpin only', ok === true && JSON.stringify(menu?.filter((x) => !x.startsWith('#'))) === '["!Unpin"]', JSON.stringify({ ok, tm, menu }));
  await page.evaluate(() => { const m = window.splitManager; for (const x of [...m.pip.windowIds()]) m.pip.removeWindow(x); });
  check('hosted: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ---- desktop -----------------------------------------------------------------------
async function desktopPart(browser) {
  const { ctx, page, errors } = await newPage(browser, { viewport: { width: 1400, height: 900 } });
  const t = T(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const home = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    m.sidebar.collapsed = false;
    return { session: l.sessionName, wins: l.windows.map((w) => w.id) };
  });
  for (const id of [...home.wins.slice(1, 3), home.wins[0]]) {
    await page.evaluate(([i, s]) => window.splitManager.goToWindow(i, s), [id, home.session]);
    await sleep(700);
  }
  await sleep(800);
  const shown = await page.evaluate(() => window.__ta.moresShown());
  check('desktop: no "⋯" drawn anywhere', shown.length === 0, JSON.stringify(shown));
  const tabs = await page.evaluate(() => {
    const tb = document.querySelector('tmuxtogo-toolbar');
    return [...tb.shadowRoot.querySelectorAll('.rtab:not(.spare) .tab')].map((el, i) => ({ ...window.__ta.facts(el), id: tb.recent[i]?.id, active: el.classList.contains('active') }));
  });
  const other = tabs.find((x) => !x.active);
  await page.mouse.move(other.x, other.y);
  await sleep(300);
  const cl = await page.evaluate((i) => {
    const el = document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelectorAll('.rtab:not(.spare) .tab')[i]?.querySelector('.close');
    return el ? getComputedStyle(el).display : 'missing';
  }, tabs.indexOf(other));
  check('desktop: hovering a recents tab shows its ×', cl !== 'none' && cl !== 'missing', cl);
  await page.mouse.click(other.x - 10, other.y);
  const sel = await until(t.win, (w) => w === other.id, 3000);
  check('desktop: a click on a tab still selects it', sel === other.id, JSON.stringify({ sel, want: other.id }));
  const row = await t.q('sidebar', `.window-tab[data-win="${home.wins[2]}"]`);
  await page.mouse.move(row.x, row.y);
  await sleep(300);
  const rc = await page.evaluate((id) => {
    const r = document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector(`.window-tab[data-win="${id}"]`);
    return { kill: getComputedStyle(r.querySelector('.kill')).display, pin: getComputedStyle(r.querySelector('.pin')).display, h: Math.round(r.getBoundingClientRect().height) };
  }, home.wins[2]);
  check('desktop: hovering a windows row shows its pin and ×, row height unchanged', rc.kill === 'block' && rc.pin === 'flex' && rc.h < 44, JSON.stringify(rc));
  await page.mouse.move(700, 300);
  const pin = await page.evaluate((cur) => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    const w = l.windows.find((x) => x.id !== cur);
    m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    m.pip.setHidden(false); m.pip.setEdge('bottom');
    m.sidebar.collapsed = true;
    return w.id;
  }, await t.win());
  await sleep(1800);
  const tile = await t.q('pip', `.ptile[data-window="${pin}"] .pframe`);
  await page.mouse.move(tile.x, tile.y);
  await sleep(700);
  const ops = await page.evaluate((id) => [...window.splitManager.pip.shadowRoot.querySelectorAll(`.ptile[data-window="${id}"] .tbtn`)].map((b) => getComputedStyle(b).opacity), pin);
  check('desktop: hovering a tile shows its cluster', ops.length > 0 && ops.every((o) => o === '1'), JSON.stringify(ops));
  await page.mouse.move(700, 200);
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await sleep(600);
  await page.evaluate(() => window.splitManager.splitAdd('row'));
  await sleep(1500);
  const head = await page.evaluate(() => window.__ta.facts(document.querySelectorAll('tmuxtogo-region-head')[0]));
  await page.mouse.move(head.x, head.y + 20);
  await page.mouse.move(head.x + 2, head.y + 20);
  await sleep(400);
  const hb = await t.all('head0', '.tbtn');
  check('desktop: the top of a split view shows its buttons; header 26 px', head.h === 26 && hb.length > 0 && hb.every((b) => b.opacity === '1'), JSON.stringify({ h: head.h, hb: hb.map((b) => b.opacity) }));
  check('desktop: still no "⋯" anywhere', (await page.evaluate(() => window.__ta.moresShown())).length === 0);
  check('desktop: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

async function main() {
  const browser = await chromium.launch();
  await touchPart(browser);
  await hostedPart(browser);
  await desktopPart(browser);
  await browser.close();
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log('FAIL  driver crashed —', e.stack || e); process.exit(2); });

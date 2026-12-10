// Verification driver: touch drag and drop through the items' grips (touch-drag.js).
//
// The report (2026-11-17): "drag and drop on the iphone doesnt seem accessible … drag
// and drop support should be there on recents bar and on pinned items. confirm all of
// them work." Real touches (CDP Input.dispatchTouchEvent → pointer events of type
// touch), phone size, hosted (the app's closed profile, floating sidebar) unless noted:
//   windows list
//     1. an armed row shows a grip ≥ 44 px; dragging it above the first row reorders the
//        session's windows (tmux), as a mouse drag does;
//     2. dragging an armed row's grip onto another session's tab links the window into
//        that session (tmux), as a mouse drag does;
//     3. dragging an armed session tab's grip after the last session reorders the
//        sessions;
//     4. with the list short (the keyboard up), holding a dragged row at the list's
//        bottom edge scrolls the list during the drag;
//     5. a plain vertical drag on the rows scrolls (or does nothing) and never starts a
//        drag; Escape during a drag cancels it (no reorder), and so does a second finger;
//   recents strip
//     6. a held tab shows a grip; dragging it to the strip's end reorders the strip;
//     7. dragging a held tab's grip onto the terminal puts that window in the view;
//     8. a horizontal pan on the strip pans it and never starts a drag;
//   pinned (unhosted phone, the docked bar)
//     9. each tile shows a grip; dragging the first tile's grip past the second reorders
//        the bar; a tile floated in a corner dragged by its grip into the bar goes back to
//        the bar; a press on a tile's body is still its tap (no drag).
// BREAK=1 serves touch-drag.js with the pump's dragstart never sent: the drag checks
// must fail.
// Run exactly like run.sh does, with DRIVER=verify-touch-drag.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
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
const base = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z, sidebar: 'floating' };
const fakeHost = (profile) => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const counter = () => {
  window.__drags = 0;
  window.addEventListener('dragstart', () => { window.__drags++; }, true);
};

async function newPage(browser, opts, profile) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, isMobile: true, hasTouch: true, ...opts });
  if (BREAK) {
    await ctx.route('**/js/touch-drag.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = "source.dispatchEvent(start);\n  if (start.defaultPrevented) return null;";
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.replace(a, 'return null;');
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  await ctx.addInitScript(counter);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, errors, cdp: await ctx.newCDPSession(page) };
}

const down = (cdp, p) => cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
const move = (cdp, pts) => cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts.map((p) => ({ x: p.x, y: p.y })) });
const up = (cdp) => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
const tap = async (cdp, p) => { await down(cdp, p); await sleep(70); await up(cdp); };
// A touch-and-hold (HOLD_MS 450): the hover that shows a recents tab's or row's grip; a tap selects.
const hold = async (cdp, p) => { await down(cdp, p); await sleep(700); await up(cdp); };
// A drag along a path of points, `hold` ms at the end before lifting (or a callback
// run while still down).
async function drag(cdp, from, to, { steps = 14, hold = 150, during = null, lift = true } = {}) {
  await down(cdp, from);
  await sleep(60);
  for (let i = 1; i <= steps; i++) {
    await move(cdp, [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }]);
    await sleep(20);
  }
  if (during) await during();
  await sleep(hold);
  if (lift) await up(cdp);
}

const sb = (page, fn, arg) => page.evaluate(fn, arg);
const box = (page, root, sel) => page.evaluate(([root, sel]) => {
  const m = window.splitManager;
  const r = { sidebar: m.sidebar.shadowRoot, toolbar: m.toolbar.shadowRoot, pip: m.pip.shadowRoot }[root];
  const el = r?.querySelector(sel);
  if (!el) return null;
  const b = el.getBoundingClientRect();
  return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), w: Math.round(b.width), h: Math.round(b.height), top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right) };
}, [root, sel]);
const drags = (page) => page.evaluate(() => window.__drags);
const order = () => tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
async function openSidebar(page) {
  await page.evaluate(() => {
    const m = window.splitManager;
    if (m.sidebar.collapsed) { if (window.tmuxToGoHost) window.tmuxToGoHost.command('toggleSidebar'); else m.sidebar.collapsed = false; }
  });
  await sleep(800);
}
async function arm(page, cdp, sel) {
  await page.evaluate((sel) => window.splitManager.sidebar.shadowRoot.querySelector(sel)?.scrollIntoView({ block: 'center' }), sel);
  await sleep(150);
  const p = await box(page, 'sidebar', sel);
  if (!p) return null;
  // A tap selects a window row or session tab at once; a touch-and-hold (HOLD_MS 450) is
  // the hover that arms it and shows its grip (tap-hover.js, fd590c2).
  await hold(cdp, { x: p.left + 20, y: p.y });
  await sleep(350);
  return box(page, 'sidebar', `${sel} .ttg-grip`);
}

async function sidebarPart(browser) {
  const label = 'windows list';
  const { ctx, page, errors, cdp } = await newPage(browser, { viewport: { width: 382, height: 678 } }, { ...base });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await openSidebar(page);
  // 1. reorder.
  let before = order();
  const last = before[before.length - 1];
  let grip = await arm(page, cdp, `.window-tab[data-win="${last}"]`);
  check(`${label}: an armed row shows a grip at least 44 px wide`, !!grip && grip.w >= 44 && grip.h >= 30, JSON.stringify(grip));
  const first = await box(page, 'sidebar', `.window-tab[data-win="${before[0]}"]`);
  if (grip) await drag(cdp, grip, { x: grip.x, y: first.top + 4 });
  await sleep(1200);
  let after = order();
  check(`${label}: dragging the grip above the first row moves the window there (tmux order)`, after[0] === last, `${before.join(',')} → ${after.join(',')}`);
  // 2. link onto another session.
  await openSidebar(page);
  const win = order()[1];
  grip = await arm(page, cdp, `.window-tab[data-win="${win}"]`);
  const ops = await box(page, 'sidebar', '.session-tab[data-sname="ops"]');
  if (grip && ops) await drag(cdp, grip, ops, { hold: 300 });
  await sleep(1500);
  const inOps = tmux('list-windows', '-t', 'ops', '-F', '#{window_id}').includes(win);
  check(`${label}: dragging an armed row's grip onto another session's tab links the window there`, inOps, `${win} in ops: ${inOps}`);
  if (inOps) { try { tmux('unlink-window', '-t', `ops:${tmux('list-windows', '-t', 'ops', '-F', '#{window_id} #{window_index}').split('\n').find((l) => l.startsWith(win + ' ')).split(' ')[1]}`); } catch (_) {} }
  await sleep(800);
  // 3. session reorder.
  await openSidebar(page);
  const sessBefore = await sb(page, () => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.session-tab[data-sname]')].map((x) => x.dataset.sname));
  grip = await arm(page, cdp, `.session-tab[data-sname="${sessBefore[0]}"]`);
  const lastS = await box(page, 'sidebar', `.session-tab[data-sname="${sessBefore[sessBefore.length - 1]}"]`);
  if (grip && lastS) await drag(cdp, grip, { x: lastS.right - 6, y: lastS.y }, { hold: 300, during: async () => {
    if (process.env.DEBUG) console.log('DEBUG sess', JSON.stringify(await page.evaluate(([x, y]) => {
      const sb = window.splitManager.sidebar; let el = document.elementFromPoint(x, y); while (el?.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
      return { drag: sb.draggingSession, target: sb.sessionDropTarget, after: sb.sessionDropAfter, at: el && `${el.tagName}.${el.className}`, lastS: [x, y] };
    }, [lastS.right - 6, lastS.y])));
  } });
  await sleep(1200);
  const sessAfter = await sb(page, () => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.session-tab[data-sname]')].map((x) => x.dataset.sname));
  check(`${label}: dragging an armed session tab's grip after the last session reorders the sessions`, !!grip && sessAfter[sessAfter.length - 1] === sessBefore[0],
    `${sessBefore.join(',')} → ${sessAfter.join(',')}`);
  // 5. plain vertical drag: no drag; Escape and a second finger cancel.
  await openSidebar(page);
  await page.evaluate(() => { window.__drags = 0; });
  const r0 = await box(page, 'sidebar', `.window-tab[data-win="${order()[1]}"]`);
  await drag(cdp, { x: r0.left + 80, y: r0.y }, { x: r0.left + 80, y: r0.y - 150 });
  await sleep(500);
  check(`${label}: a plain vertical drag on the rows never starts a drag`, (await drags(page)) === 0, `${await drags(page)} dragstarts`);
  before = order();
  grip = await arm(page, cdp, `.window-tab[data-win="${before[before.length - 1]}"]`);
  const top0 = await box(page, 'sidebar', `.window-tab[data-win="${before[0]}"]`);
  if (grip) await drag(cdp, grip, { x: grip.x, y: top0.top + 4 }, { lift: false, during: () => page.keyboard.press('Escape') });
  await up(cdp);
  await sleep(1000);
  check(`${label}: Escape during a drag cancels it (no reorder)`, JSON.stringify(order()) === JSON.stringify(before), `${before.join(',')} → ${order().join(',')}`);
  await openSidebar(page);
  grip = await arm(page, cdp, `.window-tab[data-win="${before[before.length - 1]}"]`);
  if (grip) {
    await drag(cdp, grip, { x: grip.x, y: top0.top + 4 }, {
      lift: false,
      during: async () => { await move(cdp, [{ x: grip.x, y: top0.top + 4 }, { x: 40, y: 600 }]); await sleep(100); },
    });
    await up(cdp);
  }
  await sleep(1000);
  check(`${label}: a second finger during a drag cancels it (no reorder)`, JSON.stringify(order()) === JSON.stringify(before), `${before.join(',')} → ${order().join(',')}`);
  check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();

  // 4. the list scrolls under a drag held at its edge (the keyboard up: a short list).
  const short = await newPage(browser, { viewport: { width: 382, height: 678 } }, { ...base, insets: { ...Z, bottom: 470 } });
  await short.page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await openSidebar(short.page);
  const w0 = order()[0];
  const sc = await short.page.evaluate(() => {
    const sr = window.splitManager.sidebar.shadowRoot;
    for (const n of [window.splitManager.sidebar, ...sr.querySelectorAll('*')]) {
      const cs = getComputedStyle(n);
      if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) {
        n.scrollTop = 0;
        const b = n.getBoundingClientRect();
        return { top: Math.round(b.top), bottom: Math.round(b.bottom), max: n.scrollHeight - n.clientHeight };
      }
    }
    return null;
  });
  const g2 = sc && await arm(short.page, short.cdp, `.window-tab[data-win="${w0}"]`);
  if (process.env.DEBUG) console.log('DEBUG short', JSON.stringify({ sc, g2 }));
  let scrolled = 0;
  if (g2) {
    await drag(short.cdp, g2, { x: g2.x, y: sc.bottom - 6 }, {
      hold: 900,
      during: async () => {
        await sleep(700);
        scrolled = await short.page.evaluate(() => {
          const sr = window.splitManager.sidebar.shadowRoot;
          for (const n of [window.splitManager.sidebar, ...sr.querySelectorAll('*')]) {
            const cs = getComputedStyle(n);
            if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) return n.scrollTop;
          }
          return 0;
        });
      },
    });
  }
  await sleep(800);
  check('windows list (keyboard up): a drag held at the list\'s bottom edge scrolls the list', !!sc && scrolled > 20, JSON.stringify({ sc, scrolled }));
  await short.ctx.close();
}

async function stripPart(browser) {
  const label = 'recents strip';
  const { ctx, page, errors, cdp } = await newPage(browser, { viewport: { width: 382, height: 678 } }, { ...base });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  for (const id of [...order()].reverse()) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(700); }
  const ids = () => page.evaluate(() => window.splitManager.toolbar.recent.map((w) => w.id));
  const tabAt = (id) => page.evaluate((id) => {
    const tb = window.splitManager.toolbar, rr = tb.shadowRoot, tabs = rr.querySelector('.tabs');
    const i = tb.recent.findIndex((w) => w.id === id);
    const el = rr.querySelectorAll('.rtab:not(.spare) .tab')[i];
    tabs.scrollLeft = Math.max(0, el.offsetLeft - 40);
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, id);
  const gripBox = () => box(page, 'toolbar', '.rtab .ttg-grip');
  // 6. reorder.
  let before = await ids();
  const A = before[1];
  await hold(cdp, await tabAt(A));
  await sleep(400);
  let g = await gripBox();
  check(`${label}: a held tab shows a grip at least 28×44 px`, !!g && g.w >= 28 && g.h >= 44, JSON.stringify(g));
  const end = await page.evaluate(() => { const b = window.splitManager.toolbar.shadowRoot.querySelector('.tabs').getBoundingClientRect(); return { x: Math.round(b.right - 8), y: Math.round(b.top + b.height / 2) }; });
  if (g) await drag(cdp, g, end, { hold: 1200 });
  await sleep(800);
  let after = await ids();
  check(`${label}: dragging the grip to the strip's end moves the tab later in the strip`, after.indexOf(A) > before.indexOf(A), `${before.join(',')} → ${after.join(',')}`);
  // 7. onto the terminal.
  const B = (await ids()).find((id) => id !== page.__cur && id !== A) || A;
  const cur0 = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  const target = (await ids()).find((id) => id !== cur0);
  await hold(cdp, await tabAt(target));
  await sleep(400);
  g = await gripBox();
  const term = await page.evaluate(() => { const b = window.splitManager.focusedUnit.region.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; });
  if (g) await drag(cdp, g, term, { hold: 300 });
  await sleep(1500);
  const cur1 = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  check(`${label}: dragging a held tab's grip onto the terminal puts that window in the view`, cur1 === target, `${cur0} → ${cur1}, wanted ${target}`);
  // 8. pan: no drag.
  // The strip pages (item 233): a pan across most of it lands on the next page.
  const pan = await page.evaluate(() => {
    window.__drags = 0;
    const t = window.splitManager.toolbar.shadowRoot.querySelector('.tabs');
    t.scrollLeft = 0;
    const b = t.getBoundingClientRect();
    return { a: { x: Math.round(b.right - 20), y: Math.round(b.top + b.height / 2) }, b: { x: Math.round(b.left + 10), y: Math.round(b.top + b.height / 2) }, pages: t.scrollWidth > t.clientWidth + 1 };
  });
  await sleep(300);
  await drag(cdp, pan.a, pan.b);
  await sleep(800);
  const sl = await page.evaluate(() => window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft);
  check(`${label}: a horizontal pan pans the strip and never starts a drag`, (await drags(page)) === 0 && pan.pages && sl > 0, `${await drags(page)} dragstarts, scrollLeft ${sl}, more than one page ${pan.pages}`);
  check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function pinnedPart(browser) {
  const label = 'pinned bar';
  const { ctx, page, errors, cdp } = await newPage(browser, { viewport: { width: 390, height: 664 } }, null);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const wins = order();
  await page.evaluate((ids) => { const m = window.splitManager; for (const id of ids) if (!m.pip.allWindowIds().includes(id)) m.pip.addWindow(id, {}); m.pip.setHidden?.(false); }, wins.slice(1, 4));
  await sleep(1500);
  const bar = () => page.evaluate(() => [...window.splitManager.pip.shadowRoot.querySelectorAll('.bar .tg-cell .ptile')].sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at)).map((t) => t.dataset.window));
  const before = await bar();
  if (process.env.DEBUG) console.log('DEBUG tiles', JSON.stringify(await page.evaluate(() => [...window.splitManager.pip.shadowRoot.querySelectorAll('.bar .tg-cell .ptile')].sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at)).map((t) => { const r = t.getBoundingClientRect(); const g = t.querySelector('.ttg-grip')?.getBoundingClientRect(); return [t.dataset.window, Math.round(r.left), Math.round(r.right), Math.round(r.top), g && Math.round(g.left), g && Math.round(g.top)]; }).concat([window.splitManager.pip.edge]))));
  const g1 = await box(page, 'pip', `.ptile[data-window="${before[0]}"] .ttg-grip`);
  const t2 = await box(page, 'pip', `.ptile[data-window="${before[1]}"]`);
  check(`${label}: each tile shows a grip`, !!g1 && g1.w >= 36, JSON.stringify(g1));
  // The second tile may be past the screen's edge (the bar scrolls): hold the drag at
  // the edge so the bar scrolls under it, then lift.
  const vw = await page.evaluate(() => innerWidth);
  const onScreen = t2 && t2.right <= vw - 10;
  if (g1 && t2) await drag(cdp, { x: g1.x, y: g1.y }, { x: onScreen ? t2.right - 6 : vw - 4, y: t2.y }, { hold: onScreen ? 300 : 1500 });
  await sleep(1200);
  const after = await bar();
  check(`${label}: dragging the first tile's grip past the second (scrolling the bar at the screen's edge when it must) reorders the bar`, after.indexOf(before[0]) > 0, `${before.join(',')} → ${after.join(',')}`);
  // Out of a corner, back into the bar.
  const fid = before[1];
  await page.evaluate((id) => window.splitManager.pip.setSlot(id, 'tr'), fid);
  await sleep(1200);
  const gc = await box(page, 'pip', `.pipbox .ptile[data-window="${fid}"] .ttg-grip`);
  const barBox = await page.evaluate(() => { const b = window.splitManager.pip.shadowRoot.querySelector('.bar .tg-scroller').getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; });
  if (gc) await drag(cdp, { x: gc.x, y: gc.y }, barBox, { hold: 300 });
  await sleep(1200);
  const slot = await page.evaluate((id) => window.splitManager.pip.slotOf(id), fid);
  check(`${label}: a tile floated in a corner, dragged by its grip into the bar, goes back to the bar`, !!gc && slot === 'bar', `slot=${slot} grip=${JSON.stringify(gc)}`);
  // A press on a tile's body is still its tap.
  await page.evaluate(() => { window.__drags = 0; });
  const body = await box(page, 'pip', `.ptile[data-window="${(await bar())[0]}"] .pframe`);
  await tap(cdp, body);
  await sleep(800);
  check(`${label}: a tap on a tile's body starts no drag`, (await drags(page)) === 0, `${await drags(page)}`);
  check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    const only = process.env.PART;
    if (!only || only === 'sidebar') await sidebarPart(browser);
    if (!only || only === 'strip') await stripPart(browser);
    if (!only || only === 'pinned') await pinnedPart(browser);
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

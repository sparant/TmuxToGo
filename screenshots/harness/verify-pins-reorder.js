// Verification driver: every reorder on a touch screen goes through the grips (touch
// events → the page's own drop logic), never through the system's drag and drop.
//
// The report (iPhone app, 2026-11-18): "drag and drop to reorder the pins does not
// work. Very similar to how drag and drop doesn't work on the windows and the window
// sidebar." On an iPhone a web view has no system drag and drop at all (it is an iPad
// feature), so nothing a finger does may depend on a real dragstart/drop.
//
// Run twice: in Chromium with REAL touch drags (CDP Input.dispatchTouchEvent), and in
// WebKit (the iPhone web view's engine) with touch events built in the page on the grip
// (Playwright's Linux WebKit cannot inject a moving finger). Each:
//   pinned
//     1. the docked bar at each edge (bottom, top, left, right): the first tile's grip
//        dragged past the second reorders the bar;
//     2. a tile floated in a corner, dragged by its grip into the bar, docks there;
//     3. the full-screen paged grid (the closed phone, panelFull): a drag within the page
//        reorders; a drag held at the right edge turns the page after a short dwell
//        (the dots follow) and the tile lands on the next page;
//     4. the split's panel region showing Pinned: a drag within it reorders;
//   windows sidebar
//     5. the closed full-screen list: an armed row's grip dragged above the first row
//        moves the window (tmux order);
//     6. the split's panel region: the same;
//     7. the windows section shown alone (sidebarSections): the same, and a row dropped
//        on another session's tab links the window there;
//   8. no element a finger can reach is left without a grip while it is draggable.
// BREAK=grid serves pip-overlay.js refusing the grid's drag again: checks 3–4 fail.
// Run exactly like run.sh does, with DRIVER=verify-pins-reorder.js (ENGINE=chromium|webkit,
// default both).
const pw = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 1500000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const base = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z };
const FULL = { ...base, sidebar: 'floating', panelFull: true };
const PANEL = { ...base, panelRegion: { x: 0, y: 470, width: 734, height: 430 }, hinge: { x: 0, y: 450, width: 734, height: 20 } };
const fakeHost = (profile) => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const helpers = () => {
  // A drag from `g` (a grip) to `to`, with touch events built in the page.
  window.__pageDrag = async (g, to, { steps = 14, hold = 300, during = null } = {}) => {
    const b = g.getBoundingClientRect();
    const from = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    const mk = (type, x, y, ended = false) => {
      const t = { identifier: 42, clientX: x, clientY: y, pageX: x, pageY: y, target: g };
      const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
      Object.defineProperty(ev, 'touches', { value: ended ? [] : [t] });
      Object.defineProperty(ev, 'changedTouches', { value: [t] });
      return ev;
    };
    g.dispatchEvent(mk('touchstart', from.x, from.y));
    for (let i = 1; i <= steps; i++) {
      g.dispatchEvent(mk('touchmove', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps));
      await new Promise((r) => setTimeout(r, 25));
    }
    // Held still at the end: the drag keeps hearing the finger (a page turn's dwell).
    const t0 = Date.now();
    while (Date.now() - t0 < hold) { g.dispatchEvent(mk('touchmove', to.x, to.y)); await new Promise((r) => setTimeout(r, 60)); }
    g.dispatchEvent(mk('touchend', to.x, to.y, true));
  };
};

let ENGINE = 'chromium';
async function newPage(browser, vp, profile) {
  const touch = ENGINE === 'chromium' ? { isMobile: true, hasTouch: true } : { hasTouch: true, isMobile: false };
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: vp[0], height: vp[1] }, ...touch });
  if (BREAK === 'grid') {
    await ctx.route('**/js/components/pip-overlay.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = "if (this.placement === 'parked') { e.preventDefault(); return; }";
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.replace(a, "if (this.placement !== 'normal' || this._fullOn) { e.preventDefault(); return; }");
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  await ctx.addInitScript(helpers);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = ENGINE === 'chromium' ? await ctx.newCDPSession(page) : null;
  return { ctx, page, errors, cdp };
}

// A drag from the grip found by `gripSel` (in component `root`) to the point `to`
// (computed in the page by `toFn`). Real CDP touches in Chromium; page-built in WebKit.
async function gripDrag(env, root, gripSel, toFn, { hold = 300 } = {}) {
  const { page, cdp } = env;
  const pts = await page.evaluate(([root, gripSel, toSrc]) => {
    const m = window.splitManager;
    const r = { sidebar: m.sidebar.shadowRoot, toolbar: m.toolbar.shadowRoot, pip: m.pip.shadowRoot }[root];
    const g = r.querySelector(gripSel);
    if (!g) return null;
    const b = g.getBoundingClientRect();
    const to = eval(toSrc)(r);
    return { from: { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }, to };
  }, [root, gripSel, typeof toFn === 'string' ? toFn : toFn.toString()]);
  if (!pts || !pts.to) return false;
  if (cdp) {
    const { from, to } = pts;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    await sleep(50);
    for (let i = 1; i <= 14; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 14, y: from.y + ((to.y - from.y) * i) / 14 }] });
      await sleep(25);
    }
    const t0 = Date.now();
    while (Date.now() - t0 < hold) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] }); await sleep(60); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.evaluate(async ([root, gripSel, to, hold]) => {
      const m = window.splitManager;
      const r = { sidebar: m.sidebar.shadowRoot, toolbar: m.toolbar.shadowRoot, pip: m.pip.shadowRoot }[root];
      await window.__pageDrag(r.querySelector(gripSel), to, { hold });
    }, [root, gripSel, pts.to, hold]);
  }
  return true;
}
// A hold arms a row (a tap selects it now): hold-touch.js drives the page's own handlers.
const { holdAt } = require('./hold-touch');
const hold = (env, x, y) => holdAt(env.page, x, y);
const tap = async (env, x, y) => {
  if (env.cdp) {
    await env.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await sleep(60);
    await env.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else await env.page.touchscreen.tap(x, y);
};
const order = () => tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
const allWins = () => tmux('list-windows', '-a', '-F', '#{window_id}').trim().split('\n').filter((v, i, a) => a.indexOf(v) === i);
const pinOrder = (page) => page.evaluate(() => window.splitManager.pip._wins.map((w) => w.windowId));
// The bar's tiles in their order (the shared tile grid's cells, tile-grid-view.js).
const barOrder = (page) => page.evaluate(() => [...window.splitManager.pip.shadowRoot.querySelectorAll('.bar .tg-cell .ptile')].sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at)).map((t) => t.dataset.window));
async function pinSome(page, ids) {
  await page.evaluate((ids) => { const m = window.splitManager; for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id); for (const id of ids) m.pip.addWindow(id, {}); m.pip.setHidden?.(false); }, ids);
  await sleep(1500);
}

async function barPart(browser) {
  const env = await newPage(browser, [1000, 760], null);
  const { page, errors } = env;
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await pinSome(page, allWins().slice(1, 4));
  // The floating windows list would lie over a right-docked bar: shut it.
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  for (const edge of ['bottom', 'top', 'left', 'right']) {
    await page.evaluate((e) => window.splitManager.pip.setEdge(e), edge);
    await sleep(1200);
    const b0 = await barOrder(page);
    await gripDrag(env, 'pip', `.ptile[data-window="${b0[0]}"] .ttg-grip`, `(r) => { const t = r.querySelector('.ptile[data-window="${b0[1]}"]').getBoundingClientRect(); const v = ['left','right'].includes(window.splitManager.pip.edge); return v ? { x: Math.round(t.left + t.width / 2), y: Math.round(t.bottom - 6) } : { x: Math.round(t.right - 6), y: Math.round(t.top + t.height / 2) }; }`);
    await sleep(1000);
    const b1 = await barOrder(page);
    check(`${ENGINE}: the bar docked ${edge} — the first tile's grip dragged past the second reorders the bar`, b1.indexOf(b0[0]) > 0, `${b0} → ${b1}`);
  }
  await page.evaluate(() => window.splitManager.pip.setEdge('bottom'));
  await sleep(1000);
  const b0 = await barOrder(page);
  const fid = b0[1];
  await page.evaluate((id) => window.splitManager.pip.setSlot(id, 'tr'), fid);
  await sleep(1200);
  await gripDrag(env, 'pip', `.pipbox .ptile[data-window="${fid}"] .ttg-grip`, (r) => { const b = r.querySelector('.bar .tg-scroller').getBoundingClientRect(); return { x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2) }; });
  await sleep(1200);
  const slot = await page.evaluate((id) => window.splitManager.pip.slotOf(id), fid);
  check(`${ENGINE}: a tile floated in a corner, dragged by its grip into the bar, docks there`, slot === 'bar', `slot=${slot}`);
  check(`${ENGINE} (bar): no page errors`, errors.length === 0, errors.join(' | '));
  await env.ctx.close();
}

async function gridPart(browser, tag, vp, profile, open) {
  const env = await newPage(browser, vp, profile);
  const { page, errors } = env;
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const ids = allWins().slice(0, 8);
  await pinSome(page, ids);
  await open(page);
  await sleep(1500);
  const info = await page.evaluate(() => ({ page: window.splitManager.pip.page, pages: window.splitManager.pip.pages }));
  const p0 = await pinOrder(page);
  // Within the page: the first tile's grip dropped on the third tile's far half (inside
  // the tile: its last pixels can be the pages' end zone, where a drag turns the page).
  await gripDrag(env, 'pip', `.ptile[data-window="${p0[0]}"] .ttg-grip`, `(r) => { const t = r.querySelector('.ptile[data-window="${p0[2]}"]').getBoundingClientRect(); return { x: Math.round(t.right - t.width / 4), y: Math.round(t.top + t.height / 2) }; }`);
  await sleep(1200);
  const p1 = await pinOrder(page);
  check(`${ENGINE}: ${tag} — a grip drag within the page reorders the pins`, p1.indexOf(p0[0]) === 2, `${p0} → ${p1} (${JSON.stringify(info)})`);
  if (info.pages > 1) {
    // Across pages: held at the trailing end of the pages (the right edge sideways, the
    // bottom when they go down), the page turns once; dropped on the next page.
    await page.evaluate(() => window.splitManager.pip.goPage(0));
    await sleep(800);
    const q0 = await pinOrder(page);
    const before = await page.evaluate(() => window.splitManager.pip.page);
    await gripDrag(env, 'pip', `.ptile[data-window="${q0[0]}"] .ttg-grip`, (r) => { const b = r.querySelector('.bar.paged .tg-scroller').getBoundingClientRect(); return r.host._grid?.axis === 'y' ? { x: Math.round(b.left + b.width / 2), y: Math.round(b.bottom - 6) } : { x: Math.round(b.right - 6), y: Math.round(b.top + b.height / 2) }; }, { hold: 1500 });
    await sleep(1200);
    const after = await page.evaluate(() => ({ page: window.splitManager.pip.page, dot: [...window.splitManager.pip.shadowRoot.querySelectorAll('.tg-dot')].findIndex((d) => d.classList.contains('tg-on')) }));
    const q1 = await pinOrder(page);
    const size = await page.evaluate(() => window.splitManager.pip._grid?.size || 1);
    check(`${ENGINE}: ${tag} — a drag held at the end of the pages turns the page (the dots follow) and the pin lands on the next page`,
      after.page > before && after.dot === after.page && q1.indexOf(q0[0]) >= size, `page ${before}→${after.page} dot ${after.dot}; ${q0} → ${q1} (page size ${size})`);
  } else check(`${ENGINE}: ${tag} — more than one page to test across`, false, JSON.stringify(info));
  check(`${ENGINE}: ${tag} — no page errors`, errors.length === 0, errors.join(' | '));
  await env.ctx.close();
}

async function rowPart(browser, tag, vp, profile, open) {
  const env = await newPage(browser, vp, profile);
  const { page, errors } = env;
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await open(page);
  await sleep(1000);
  const before = order();
  const last = before[before.length - 1];
  const sel = `.window-tab[data-win="${last}"]`;
  const p = await page.evaluate((sel) => { const el = window.splitManager.sidebar.shadowRoot.querySelector(sel); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: Math.round(b.left + 24), y: Math.round(b.top + b.height / 2) }; }, sel);
  await hold(env, p.x, p.y);
  await sleep(600);
  await gripDrag(env, 'sidebar', `${sel} > .ttg-grip`, `(r) => { const f = r.querySelector('.window-tab[data-win="${before[0]}"]').getBoundingClientRect(); return { x: Math.round(f.left + 80), y: Math.round(f.top + 3) }; }`);
  await sleep(1300);
  const after = order();
  check(`${ENGINE}: ${tag} — an armed row's grip dragged above the first row moves the window (tmux order)`, after[0] === last, `${before} → ${after}`);
  check(`${ENGINE}: ${tag} — no page errors`, errors.length === 0, errors.join(' | '));
  return env;
}

async function sectionLink(env) {
  const { page } = env;
  const w = order()[1];
  const sel = `.window-tab[data-win="${w}"]`;
  const p = await page.evaluate((sel) => { const el = window.splitManager.sidebar.shadowRoot.querySelector(sel); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: Math.round(b.left + 24), y: Math.round(b.top + b.height / 2) }; }, sel);
  await hold(env, p.x, p.y);
  await sleep(600);
  await gripDrag(env, 'sidebar', `${sel} > .ttg-grip`, (r) => { const t = r.querySelector('.session-tab[data-sname="ops"]'); if (!t) return null; t.scrollIntoView({ block: 'nearest' }); const b = t.getBoundingClientRect(); return { x: Math.round(b.left + 20), y: Math.round(b.top + b.height / 2) }; });
  await sleep(1500);
  const linked = tmux('list-windows', '-t', 'ops', '-F', '#{window_id}').includes(w);
  check(`${ENGINE}: windows section alone — a row dropped on another session's tab links the window there`, linked, `${w} in ops: ${linked}`);
  if (linked) { try { const idx = tmux('list-windows', '-t', 'ops', '-F', '#{window_id} #{window_index}').split('\n').find((l) => l.startsWith(w + ' ')).split(' ')[1]; tmux('unlink-window', '-t', `ops:${idx}`); } catch (_) {} }
}

async function gripsEverywhere(browser) {
  const env = await newPage(browser, [390, 664], null);
  const { page } = env;
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  // Every draggable a finger can reach: recents tabs and rows/session tabs get a grip
  // when armed; tiles always. On touch none is left to the system's own drag.
  const r = await page.evaluate(() => {
    const m = window.splitManager;
    const lift = (el) => getComputedStyle(el).getPropertyValue('-webkit-user-drag');
    const rows = [...m.sidebar.shadowRoot.querySelectorAll('.window-tab[draggable="true"], .session-tab[draggable="true"]')].map(lift);
    const tabs = [...m.toolbar.shadowRoot.querySelectorAll('.rtab[draggable="true"]')].map(lift);
    return { rows: [...new Set(rows)], tabs: [...new Set(tabs)] };
  });
  check(`${ENGINE}: on touch, every draggable row, session tab and recents tab refuses the system's own lift (the grip is the way)`,
    r.rows.every((v) => v === 'none') && r.tabs.every((v) => v === 'none'), JSON.stringify(r));
  await env.ctx.close();
}

(async () => {
  const engines = process.env.ENGINE ? [process.env.ENGINE] : ['chromium', 'webkit'];
  for (const e of engines) {
    ENGINE = e;
    let browser;
    try { browser = await pw[e].launch(); } catch (err) { check(`${e} is available`, false, String(err.message).split('\n')[0]); continue; }
    try {
      await barPart(browser);
      await gridPart(browser, 'the full-screen paged grid (closed phone)', [382, 678], FULL, (page) => page.evaluate(() => window.tmuxToGoHost.command('setPreviewShown', true)));
      await gridPart(browser, 'the panel region showing Pinned', [734, 900], PANEL, (page) => page.evaluate(() => window.tmuxToGoHost.command('showPanel', 'preview')));
      let env = await rowPart(browser, 'the closed full-screen list', [382, 678], FULL, (page) => page.evaluate(() => window.tmuxToGoHost.command('toggleSidebar')));
      await env.ctx.close();
      env = await rowPart(browser, 'the panel region', [734, 900], PANEL, (page) => page.evaluate(() => window.tmuxToGoHost.command('showPanel', 'sidebar')));
      await env.ctx.close();
      env = await rowPart(browser, 'the windows section alone', [382, 678], { ...FULL }, (page) => page.evaluate(() => window.tmuxToGoHost.command('toggleSidebar', { section: 'windows' })));
      await sectionLink(env);
      await env.ctx.close();
      await gripsEverywhere(browser);
    } catch (err) {
      check(`${e}: driver ran to the end`, false, String(err && err.stack || err));
    }
    await browser.close();
  }
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

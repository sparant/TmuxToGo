// Verification driver: the Last used toggle goes strictly A ↔ B (worklist item 188).
//
// The user: "bring up the last view, just like a different window, and confirm the
// toggle toggles between what we were seeing when we started and the one we just
// switched to." So: viewing A, switch to B by any route; the toggle goes to A; again
// to B; again to A — never a third view. Only committed switches enter the Last used
// history; previews (a hover, a hold-scrub, the switcher bar's or the picker's stops)
// and pass-throughs (a swipe's animation, a flip the picker moves on from, a
// reconnect's parked window) never do.
//
// Two layouts, each with its own browser context and toggles:
//   DESKTOP  1280×800, mouse; the toggle is the ⌃⌥L chord (one tap, released).
//   HOSTED   382×678, touch, a fake native host (the closed phone's profile, swipes on);
//            the toggle is the host's Last used button (lastUsedStep { back: 1 } then
//            the commit, timed as the app times it) and, for some routes, the chord.
//
// The routes from A to B (each a case: set A up by a committed switch, take the route,
// then three toggles; the case passes when they show A, B, A):
//   sidebar pick (click / tap a window row), the same after hovering another row (a
//   preview), Exposé pick, recents tab, ⌃⌥⇧N (the session's next window), the ⌃⌥L
//   switcher bar's pick (its first tap passed through a window), a two-finger swipe
//   (the strip passes windows, hosted), the host's arrow buttons (windowSwipe, hosted),
//   a Last used overlay tile (hosted), the host's step picker (flip then pick, hosted),
//   capture views both ways (A a window and B a capture, and back), a capture opened
//   and closed before the pick, a split with two terminals (the pick in the focused
//   half; the focus tapped into the other half and back; a pick of the window the other
//   half shows, which only moves the focus there and records nothing),
//   a reconnect of every terminal between the switch and the toggles, and (desktop) the
//   terminal taking the keyboard back while the pointer rests on another window's row.
//
// BREAK=tapcommit serves split-manager.js committing a preview on any focus of its view
// (not only a click): the resting-pointer case must fail.
// BREAK=focus serves split-manager.js recording a focus move into a view as a visit
// again: the split's focus cases must fail.
// DEBUG188=1 prints the recorded visits (with where each came from) of a failing case.
//
// BREAK=feed serves the page without the record of a feed's settled window as it is left
// (SplitManager._commitFeedWindow never called): the swipe and arrow-button cases must
// fail (the second toggle goes to a third view). BREAK=return serves split-manager.js
// recording a reconnect's return to the window a view already showed: the split's
// reconnect case must fail (the other terminal's window comes first).
//
// Run exactly like run.sh does, with DRIVER=verify-last-used-toggle.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 1500000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const HOSTED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, sidebar: 'floating', twoFingerSwipe: true };
// The host's timing (verify-last-used-flip.js): the pause after a tap, then the commit.
const WINDOW = 600;
// After a switch lands: the walk's held-back hops are released (1.5 s) before the next.
const SETTLE = 1700;

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

async function swapRoute(ctx, glob, from, to) {
  await ctx.route(glob, async (route) => {
    const res = await route.fetch();
    const text = await res.text();
    if (!text.includes(from)) console.log(`BREAK pattern not found in ${glob}`);
    await route.fulfill({ response: res, body: text.split(from).join(to) });
  });
}

async function breaks(ctx) {
  if (process.env.BREAK === 'feed') {
    await swapRoute(ctx, '**/js/terminal-unit.js', 'this.manager?._commitFeedWindow?.(this); ', '');
    await swapRoute(ctx, '**/js/split-manager.js', 'this._commitFeedWindow(null, item);', '');
  }
  if (process.env.BREAK === 'tapcommit') {
    await swapRoute(ctx, '**/js/split-manager.js', 'focusCommitsPreview({ here: true, tap })', 'true');
  }
  if (process.env.BREAK === 'focus') {
    await swapRoute(ctx, '**/js/split-manager.js', 'focusIsVisit({ shown: win, seen: unit._seenItem })', 'true');
  }
  if (process.env.BREAK === 'return') {
    await swapRoute(ctx, '**/js/split-manager.js', 'if (returnIsVisit({ returnTo: unit._returnTo, id: newId }) === false) suppressed = true;', '');
  }
}

async function session(browser, { hosted }) {
  const L = hosted ? 'hosted' : 'desktop';
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    ...(hosted
      ? { viewport: { width: 382, height: 678 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }),
  });
  await breaks(ctx);
  if (hosted) await ctx.addInitScript(fakeHost, HOSTED);
  const page = await ctx.newPage();
  const cdp = hosted ? await ctx.newCDPSession(page) : null;
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => (window.splitManager?._placements || []).length >= 4 && window.splitManager.focusedUnit?.layout?.windows?.length >= 4, null, { timeout: 20000 });
  await sleep(1500);
  if (process.env.DEBUG188) {
    await page.evaluate(() => {
      const m = window.splitManager;
      const orig = m.noteItemAccess.bind(m);
      window.__visits = [];
      m.noteItemAccess = (item) => { window.__visits.push(`${item?.id} ${new Error().stack.split('\n').slice(2, 6).map((l) => l.trim().replace(/\(.*\/js\//, '(')).join(' < ')}`); return orig(item); };
    });
  }
  // Fresh captures for every window, so a preview or a swipe's strip has frames to show.
  await page.evaluate(() => window.splitManager.captureCache.request('all', true));
  await sleep(800);

  const placements = await page.evaluate(() => window.splitManager._placements.map((p) => ({ id: p.id, session: p.session, name: p.name })));
  const W = (n) => placements.find((p) => p.session === 'dev' && p.name === n);
  const nm = (id) => (String(id).startsWith('cap:') ? 'capture' : (placements.find((p) => p.id === id)?.name || id || '∅'));
  const shown = () => page.evaluate(() => window.splitManager.focusedItem()?.id || '');
  async function shownUntil(id, ms = 4000) {
    const t0 = Date.now();
    let s = '';
    while (Date.now() - t0 < ms) { s = await shown(); if (s === id) return s; await sleep(80); }
    return s;
  }
  // The history, newest first (window ids and capture keys), for the details.
  const history = () => page.evaluate(() => {
    const c = window.splitManager.captureCache;
    return [...c.accessed.entries(), ...c.localAccessed.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map((e) => e[0]);
  });
  const hist = async () => (await history()).map(nm).join(' > ');
  const quiet = () => page.evaluate(() => !window.splitManager._mruCycle && !window.splitManager.hover?.windowId);

  // A committed switch the driver makes to set a case up: the window lands in the
  // focused view and is recorded.
  async function go(id) {
    // Already there: a switch to the same window is no switch (and no visit), so go
    // elsewhere first.
    if ((await shown()) === id && (await history())[0] !== id) {
      const busy = await page.evaluate(() => [...window.splitManager.occupiedWindowIds(window.splitManager.focusedUnit)]);
      const other = placements.find((x) => x.session === 'dev' && x.id !== id && !busy.includes(x.id));
      await page.evaluate(([i, s]) => window.splitManager.goToWindow(i, s), [other.id, 'dev']);
      await shownUntil(other.id);
      await sleep(SETTLE);
    }
    const p = placements.find((x) => x.id === id);
    await page.evaluate(([i, s]) => window.splitManager.goToWindow(i, s), [id, p?.session || 'dev']);
    await shownUntil(id);
    await sleep(SETTLE);
  }
  async function openCapture() {
    const key = await page.evaluate(() => { const r = window.splitManager.openReader(); return r ? `cap:${r.id}` : ''; });
    await shownUntil(key);
    await page.waitForFunction((k) => window.splitManager.captureCache.recencyOf(k) > 0, key, { timeout: 4000 }).catch(() => {});
    await sleep(SETTLE);
    return key;
  }
  async function dropCaptures() {
    await page.evaluate(() => { for (const r of [...window.splitManager.captures]) window.splitManager.deleteCapture(`cap:${r.id}`); });
    await sleep(600);
  }

  // ---- the toggles ----
  let seq = 1000;
  async function toggleChord() {
    await page.keyboard.down('Control');
    await page.keyboard.down('Alt');
    await page.keyboard.press('KeyL');
    await page.keyboard.up('Alt');
    await page.keyboard.up('Control');
  }
  async function toggleHost() {
    const s = ++seq;
    const ok = await page.evaluate((a) => window.tmuxToGoHost.command('lastUsedStep', a), { back: 1, seq: s });
    await sleep(WINDOW);
    await page.evaluate((a) => window.tmuxToGoHost.command('lastUsedStep', a), { commit: true, seq: s });
    return ok;
  }
  const TOGGLES = { chord: toggleChord, host: toggleHost };

  // Three toggles from B: the views shown after each.
  async function toggles(kind, want) {
    const out = [];
    for (let i = 0; i < 3; i++) {
      await TOGGLES[kind]();
      out.push(await shownUntil(want[i], 4000));
      await sleep(SETTLE);
    }
    return out;
  }

  // ---- the routes (each switches from what the focused view shows to `b`) ----
  const center = (sel, root) => page.evaluate(([s, r]) => {
    const m = window.splitManager;
    const base = { sidebar: m.sidebar?.shadowRoot, toolbar: m.toolbar?.shadowRoot, expose: m.expose?.renderRoot, lastUsed: m.lastUsedPanel?.shadowRoot }[r];
    const el = base?.querySelector(s);
    if (!el) return null;
    el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    const b = el.getBoundingClientRect();
    return b.width ? { x: Math.round(b.left + Math.min(50, b.width / 2)), y: Math.round(b.top + b.height / 2) } : null;
  }, [sel, root]);
  async function hit(pt) {
    if (!pt) return false;
    if (hosted) await page.touchscreen.tap(pt.x, pt.y);
    else await page.mouse.click(pt.x, pt.y);
    return true;
  }
  async function sidebarOpen(on) {
    await page.evaluate(([h, v]) => {
      const sb = window.splitManager.sidebar;
      if (h) window.tmuxToGoHost.command('setSidebar', { open: v });
      else if (sb.collapsed === v) sb.toggleCollapsed();
    }, [hosted, on]);
    await sleep(500);
  }
  async function viaSidebar(b, { hover = null } = {}) {
    await sidebarOpen(true);
    if (hover) {
      // A preview on the way: the pointer rests on another row first.
      const h = await center(`.window-tab[data-win="${hover}"]`, 'sidebar');
      if (h) { await page.mouse.move(h.x, h.y); await sleep(900); }
    }
    const ok = await hit(await center(`.window-tab[data-win="${b}"]`, 'sidebar'));
    await sleep(300);
    if (!hosted) await sidebarOpen(false);
    return ok;
  }
  async function viaExpose(b, { hover = null } = {}) {
    await page.evaluate((h) => { if (h) window.tmuxToGoHost.command('setExpose', true); else window.splitManager.expose.openOverlay(); }, hosted);
    await page.waitForFunction((id) => !!window.splitManager.expose?.renderRoot?.querySelector(`.tile[data-window="${id}"]`), b, { timeout: 5000 }).catch(() => {});
    await sleep(600);
    if (hover) {
      const h = await center(`.tile[data-window="${hover}"]`, 'expose');
      if (h) { await page.mouse.move(h.x, h.y); await sleep(700); }
    }
    return hit(await center(`.tile[data-window="${b}"]`, 'expose'));
  }
  async function viaRecents(b) {
    const i = await page.evaluate((id) => window.splitManager.toolbar.recent.findIndex((e) => e.id === id), b);
    const aim = () => page.evaluate((k) => {
      // The tab's name, not its middle: the × sits at the tab's end, and a narrow tab's
      // middle can be on it.
      const el = window.splitManager.toolbar.shadowRoot.querySelectorAll('.rtab:not(.spare)')[k]?.querySelector('.tab .wname');
      if (!el) return null;
      // The panned strip pages (item 233): turn to the tab's page; a fitted one shows it.
      const cell = el.closest('.tg-cell');
      if (cell) window.splitManager.toolbar._grid?.reveal(cell.dataset.id, false);
      else el.scrollIntoView({ inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }, i);
    let pt = i >= 0 ? await aim() : null;
    // A mouse gets there first and then aims: the tab it rested on before gives up its
    // hover ×, and the tabs after it move left under a point measured earlier.
    if (pt && !hosted) {
      await page.mouse.move(pt.x, pt.y);
      await sleep(150);
      pt = await aim();
    }
    return hit(pt);
  }
  async function viaNextWindow() {
    await page.keyboard.down('Control');
    await page.keyboard.down('Alt');
    await page.keyboard.down('Shift');
    await page.keyboard.press('KeyN');
    await page.keyboard.up('Shift');
    await page.keyboard.up('Alt');
    await page.keyboard.up('Control');
    return true;
  }
  // The ⌃⌥L switcher bar: hold the chord, tap L until `b` is highlighted, Enter.
  async function viaSwitcher(b) {
    const order = await page.evaluate(() => window.splitManager.mruWalkOrder().order.map((e) => e.id));
    const k = order.indexOf(b);
    if (k < 2) return false;
    await page.keyboard.down('Control');
    await page.keyboard.down('Alt');
    for (let i = 0; i < k; i++) { await page.keyboard.press('KeyL'); await sleep(250); }
    await page.keyboard.up('Alt');
    await page.keyboard.up('Control');
    await sleep(300);
    await page.keyboard.press('Enter');
    return true;
  }
  // A real two-finger swipe up the terminal (as verify-two-finger-swipe.js swipes): 180 px
  // up is the next window; `n` swipes back to back take hold of the strip before it
  // settles, so the windows between are only passed.
  // A flick (fast, short): its speed carries the strip on through several windows; only
  // the one it stops on is selected.
  async function viaFlick() {
    await page.evaluate(() => { const sb = window.splitManager.sidebar; if (!sb.collapsed) { sb.collapsed = true; sb.requestUpdate?.(); } });
    await sleep(300);
    const box = await page.evaluate(() => { const r = window.splitManager.focusedUnit.terminalEl.querySelector('.xterm-screen').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const pts = (y) => [{ x: box.x - 30, y, id: 1 }, { x: box.x + 30, y, id: 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(box.y + 280) });
    for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(box.y + 280 - 70 * i) }); await sleep(3); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return true;
  }
  // Where a flick from `from` stopped, once the strip has gone.
  async function flickLanded(from) {
    const t0 = Date.now();
    while (Date.now() - t0 < 6000) {
      const r = await page.evaluate(() => ({ strip: !!document.querySelector('.ttg-feed'), id: window.splitManager.focusedItem()?.id || '' }));
      if (!r.strip && r.id && r.id !== from) return r.id;
      await sleep(100);
    }
    return '';
  }
  async function viaSwipe(n = 1) {
    await page.evaluate(() => { const sb = window.splitManager.sidebar; if (!sb.collapsed) { sb.collapsed = true; sb.requestUpdate?.(); } });
    const box = await page.evaluate(() => { const r = window.splitManager.focusedUnit.terminalEl.querySelector('.xterm-screen').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const pts = (y) => [{ x: box.x - 30, y, id: 1 }, { x: box.x + 30, y, id: 2 }];
    for (let k = 0; k < n; k++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(box.y + 90) });
      for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(box.y + 90 - 18 * i) }); await sleep(25); }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    return true;
  }
  const viaArrows = (dir = 'next') => page.evaluate((d) => window.tmuxToGoHost.command('windowSwipe', { dir: d }), dir);
  async function viaLastUsedTile(b) {
    await page.evaluate(() => window.tmuxToGoHost.command('setLastUsed', true));
    await page.waitForFunction((id) => !!window.splitManager.lastUsedPanel?.shadowRoot?.querySelector(`.ptile[data-window="${id}"]`), b, { timeout: 5000 }).catch(() => {});
    await sleep(700);
    return hit(await center(`.ptile[data-window="${b}"]`, 'lastUsed'));
  }
  // The host's step picker: flip, step to the third (index 2), commit.
  async function viaStepPicker() {
    const s = ++seq;
    await page.evaluate((a) => window.tmuxToGoHost.command('lastUsedStep', a), { back: 1, seq: s });
    await sleep(300);
    await page.evaluate((a) => window.tmuxToGoHost.command('lastUsedStep', a), { back: 2, seq: s });
    await sleep(WINDOW);
    await page.evaluate((a) => window.tmuxToGoHost.command('lastUsedStep', a), { commit: true, seq: s });
    return true;
  }
  async function reconnectAll() {
    await page.evaluate(() => { for (const u of window.splitManager.units) u.ws?.close(); });
    await sleep(400);
    await page.evaluate((h) => { if (h) window.tmuxToGoHost.command('reconnect'); else window.splitManager.reconnectAll?.(); }, hosted);
    await page.waitForFunction(() => window.splitManager.units.every((u) => u.ws && u.ws.readyState === 1), null, { timeout: 30000 }).catch(() => {});
    await sleep(2500);
  }

  // One case: set A up, take the route to B, toggle three times.
  async function flipCase(label, { a, b, route, toggle = hosted ? 'host' : 'chord', after = null, setup = null }) {
    if (setup) await setup();
    let A = a;
    if (typeof a === 'string') await go(a);
    else A = await a();
    await route();
    const B = typeof b === 'function' ? await b() : b;
    const at = await shownUntil(B, 5000);
    await sleep(SETTLE);
    if (after) await after();
    const before = await hist();
    const want = [A, B, A];
    const got = at === B ? await toggles(toggle, want) : [];
    const ok = at === B && got.join() === want.join();
    if (process.env.DEBUG188 && !ok) console.log((await page.evaluate(() => window.__visits.slice(-12))).join('\n'));
    if (process.env.DEBUG188) await page.evaluate(() => { window.__visits = []; });
    check(`${L} [${toggle}] ${label}: ${nm(A)} → ${nm(B)}, the toggle goes ${want.map(nm).join(', ')}`, ok,
      `${at === B ? '' : `the route landed on ${nm(at)}; `}got ${got.map(nm).join(', ')}; history before the toggles: ${before}`);
    return ok;
  }

  const ed = W('editor').id, bu = W('build').id, se = W('server').id, te = W('tests').id;
  // A known history: tests, server, build, editor (newest first) before every case,
  // so a case's third view is never A by accident.
  // (The page opens on editor, which is no visit: it is left first.)
  const base = async () => { for (const id of [bu, ed, bu, se, te]) await go(id); };

  await base();
  const toggleKinds = hosted ? ['host', 'chord'] : ['chord'];
  for (const t of toggleKinds) {
    await flipCase('sidebar pick', { a: se, b: bu, toggle: t, route: () => viaSidebar(bu) });
    await flipCase('recents tab', { a: bu, b: ed, toggle: t, route: () => viaRecents(ed) });
  }
  if (!hosted) {
    await flipCase('sidebar pick after hovering another row (a preview)', { a: te, b: bu, route: () => viaSidebar(bu, { hover: ed }) });
    await flipCase('Exposé pick after hovering another tile', { a: se, b: ed, route: () => viaExpose(ed, { hover: te }) });
    await flipCase('⌃⌥⇧N (the next window)', { a: bu, b: se, route: () => viaNextWindow() });
    // The pointer resting on another window's row (its preview up in the view) while the
    // terminal takes the keyboard back by itself (as when a capture view closes): no
    // click, so no switch to the previewed window.
    await flipCase('⌃⌥⇧N after the terminal took the keyboard back under a resting pointer\'s preview', {
      a: bu, b: se,
      route: async () => {
        await sidebarOpen(true);
        const h = await center(`.window-tab[data-win="${te}"]`, 'sidebar');
        if (h) { await page.mouse.move(h.x, h.y); await sleep(900); }
        await page.evaluate(() => window.splitManager.focusedUnit.focus());
        await sleep(SETTLE);
        await page.mouse.move(1, 1);
        await sidebarOpen(false);
        return viaNextWindow();
      },
    });
    await flipCase('⌃⌥L switcher bar pick (its first tap passed through a window)', {
      a: te, setup: base, b: async () => ed, route: () => viaSwitcher(ed),
    });
  } else {
    await flipCase('Exposé pick', { a: se, b: ed, route: () => viaExpose(ed) });
    await flipCase('two-finger flick (the strip passes windows)', { a: ed, b: () => flickLanded(ed), route: () => viaFlick() });
    await flipCase('two-finger swipe, one window', { a: bu, b: se, route: () => viaSwipe(1) });
    await flipCase('two-finger swipe, toggled by the chord', { a: ed, b: bu, toggle: 'chord', route: () => viaSwipe(1) });
    await flipCase('arrow buttons (windowSwipe)', { a: bu, b: se, route: () => viaArrows('next') });
    await flipCase('arrow buttons, two quick presses (one window passed)', {
      a: ed, b: se, route: async () => { await viaArrows('next'); await sleep(120); await viaArrows('next'); },
    });
    await flipCase('Last used overlay tile', { a: te, b: bu, route: () => viaLastUsedTile(bu) });
    // From tests with history tests, server, build, editor: the flip passes server, the
    // picker's third is build.
    await flipCase('the host\'s step picker (flip, then a pick: the flip passed through a window)', {
      a: te, setup: base, b: bu, route: () => viaStepPicker(),
    });
  }

  // Captures: A a window, B a capture view of it; and back; and a capture opened and
  // closed before the switch.
  let cap = '';
  for (const t of toggleKinds) {
    await flipCase('capture view opened', { a: se, toggle: t, b: async () => cap, route: async () => { cap = await openCapture(); } });
    await dropCaptures();
    await flipCase('from a capture view, a sidebar pick', { a: async () => { await go(bu); return openCapture(); }, b: te, toggle: t, route: () => viaSidebar(te) });
    await dropCaptures();
  }
  await flipCase('a capture opened and closed before a recents tab', {
    a: async () => {
      await go(se);
      const k = await openCapture();
      await page.evaluate((key) => { const m = window.splitManager; m.closeView(m.captures.find((r) => `cap:${r.id}` === key)); }, k);
      await shownUntil(se);
      await sleep(SETTLE);
      return se;
    },
    b: ed, route: () => viaRecents(ed),
  });
  await dropCaptures();

  // A reconnect between the switch and the toggles.
  await flipCase('a reconnect after the switch', { a: bu, b: te, route: () => viaRecents(te), after: reconnectAll });

  // A split with two terminals: the left one focused.
  {
    await go(ed);
    await page.evaluate(() => window.splitManager.splitAdd());
    await page.waitForFunction(() => window.splitManager.units.length === 2 && window.splitManager.units.every((u) => u.layout?.activeWindowId), null, { timeout: 10000 }).catch(() => {});
    await sleep(SETTLE);
    const other = () => page.evaluate(() => { const m = window.splitManager; return m.units.find((u) => u !== m.focusedUnit)?.layout?.activeWindowId || ''; });
    const focusLeft = () => page.evaluate(() => window.splitManager.focus(window.splitManager.units[0]));
    await focusLeft();
    await sleep(SETTLE);
    const right = await other();
    check(`${L} split: two terminals, the left one focused`, (await page.evaluate(() => window.splitManager.units.length)) === 2 && !!right, nm(right));
    const free = [ed, bu, se, te].filter((id) => id !== right);
    await flipCase('split: a sidebar pick in the focused terminal', { a: free[0], b: free[1], route: () => viaSidebar(free[1]) });
    // Moving the focus between the halves is no switch (user, 2026-11-26): a tap into the
    // other terminal and back records nothing, and the toggle still flips A <-> B.
    const tapUnit = async (i) => {
      // A point of the terminal that nothing else covers (a panel, a bar over a split half).
      const pt = await page.evaluate((k) => {
        const u = window.splitManager.units[k];
        const r = u.terminalEl.getBoundingClientRect();
        for (const fy of [0.5, 0.3, 0.7, 0.15, 0.85]) {
          const p = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height * fy) };
          if (u.terminalEl.contains(document.elementFromPoint(p.x, p.y))) return p;
        }
        return null;
      }, i);
      await hit(pt);
      await sleep(600);
      // A tap the phone layout spends on something else first (raising the keyboard, a
      // panel aside) leaves the focus: the region's own tap entry then, as a tap that lands.
      if (!(await page.evaluate((k) => window.splitManager.focusedUnit === window.splitManager.units[k], i))) {
        await page.evaluate((k) => window.splitManager.focusByTap(window.splitManager.units[k]), i);
        await sleep(600);
      }
    };
    await flipCase('split: the focus tapped into the other terminal and back after the pick', {
      a: free[2], b: free[0], route: () => viaSidebar(free[0]),
      after: async () => { await tapUnit(1); await tapUnit(0); },
    });
    {
      // A pick of the window the other terminal shows moves the focus there: no visit.
      await focusLeft();
      await sleep(SETTLE);
      const before = (await history()).join();
      await viaRecents(right);
      await page.waitForFunction(() => window.splitManager.focusedUnit === window.splitManager.units[1], null, { timeout: 4000 }).catch(() => {});
      await sleep(SETTLE);
      const moved = await page.evaluate(() => window.splitManager.focusedUnit === window.splitManager.units[1]);
      const after = (await history()).join();
      check(`${L} split: picking the window the other terminal shows moves the focus there and records nothing`, moved && before === after,
        `moved=${moved}; ${before.split(',').map(nm).join(' > ')} → ${after.split(',').map(nm).join(' > ')}`);
      await tapUnit(0);
      const back = await page.evaluate(() => window.splitManager.focusedUnit === window.splitManager.units[0]);
      check(`${L} split: …nor does the tap back into the first terminal (which takes the focus)`, back && (await history()).join() === before,
        `focused=${back}; ${await hist()}${process.env.DEBUG188 ? `\n${(await page.evaluate(() => window.__visits.slice(-6))).join('\n')}` : ''}`);
    }
    await focusLeft();
    await sleep(SETTLE);
    await flipCase('split: a reconnect after the switch (both terminals reconnect)', { a: free[0], b: free[1], route: () => viaRecents(free[1]), after: reconnectAll });
    await page.evaluate(() => { const m = window.splitManager; while (m.units.length > 1) m.closeView(m.units[m.units.length - 1]); });
    await sleep(SETTLE);
  }

  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  check(`${L}: nothing left open (no walk, no preview)`, await quiet());
  await ctx.close();
}

async function main() {
  const browser = await chromium.launch();
  await session(browser, { hosted: false });
  await session(browser, { hosted: true });
  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

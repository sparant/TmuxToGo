// Verification driver: a drag on the recents strip pans it; only a still hold previews
// (worklist item 274).
//
// The user (2026-12-03, on the phone): "The recents bar used to support tap drag on the phone to
// move the recents bar and pan it around. It now immediately starts the hover/preview mode. It's
// supposed to enter that after a continued pause, right?" Yes. Cause: since 233 phase 8
// (a72e82a) the strip is on the shared tile grid, whose Gesture reads a move past the slop as a
// scrub (a look) at once when it goes across the pan axis, or in any direction on a grid that
// fits on one page (pan axis '', touch-action none: "everything fits, the scrub owns every
// move"). A strip whose tabs fit (wide, or few tabs: item 250 lets the tabs share the strip)
// previewed the tab under the finger on the first move of a drag; a drag that started more
// down than across did so on any strip. Before a72e82a the strip's own TapItems ended the
// press at any move past the slop.
//
// The rule (274 for the bars; since item 277 the one move rule of every tile-grid surface, no
// per-surface `slideScrubs`): before the hold, a move past the slop is never a look — along the
// bar it is the browser's pan, across it (or on a bar that fits) nothing; a hold starts only
// while the finger has stayed within the slop for the hold time; once moved, no hold for that
// press; a tap still selects. After the hold (277, user 2026-12-03: "once showing previews they
// should be able to scroll and pan the page to continue to show previews without additional
// hold" — "Without additional pause time I mean."): the held finger slid onto the next tab
// previews it on the first move over it, and the lift ends the look.
//
// Real touches through Chrome's input pipeline (CDP Input.dispatchTouchEvent), hosted
// closed-portrait profile:
//   A/B. cap 3, three windows: a quick sideways drag starting on a tab (touchstart, six
//      moves of 20 px within ~100 ms, touchend) previews, marks and switches nothing, and
//      the grid never scrubbed; a drag held still past the hold time before the lift
//      previews nothing; a slightly diagonal drag (more down than across) previews nothing;
//      a still press of the hold time previews that tab; held, a slide onto the next tab
//      previews it on the first move over it, and the lift ends it (277); a tap on a tab switches.
//   A is 700 px wide (the tabs share the strip: one page); B is 390 px wide, cap 3 kept, 2 per page (two pages);
//   C. cap 8, eight windows (the strip pans: several pages): the same quick drag scrolls the
//      strip and previews nothing; a drag then a still wait previews nothing; a still press
//      of the hold time previews that tab.
//   D. the docked Pinned bar with two tiles (one page): a slide across them previews nothing,
//      a still press of the hold time previews the tile, and held, the slide onto the other
//      tile previews it on the first move over it (277).
// Bisected (git-archive copies, this driver): passes its drag checks on a72e82a^ (the strip on
// TapItems: any move ended the press) and fails them from a72e82a (233 phase 8, the strip on
// the tile grid) on, unchanged by 250 (73916e3) and 259 (b3d6f1c).
// BREAK=1 serves tile-grid.js with a move before the hold turned into a scrub (the pre-274 /
// pre-277 slide-to-look): the drag checks and D's slide check must FAIL.
// Run exactly like run.sh does, with DRIVER=verify-recents-drag.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', SOCK, ...a], { encoding: 'utf8' });
// Longer than the strip's hold time (tile-grid.js HOLD_MS 300): only for "moved first, then
// waited: still nothing previewed" (a negative needs a duration) and the still press itself.
const PAST_HOLD_MS = 700;
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const CLOSED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], sidebar: 'floating', hostInput: true, insets: Z, panelRegion: null, hinge: null };
const fakeHost = (profile) => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
// Page-side: did the strip's grid ever scrub (tg-scrubbing on its host) since the last reset?
const watch = () => {
  window.__scrubbed = false;
  const tick = () => {
    const h = window.splitManager?.toolbar?.shadowRoot?.querySelector('.tabs-grid.tg-host');
    if (h?.classList.contains('tg-scrubbing')) window.__scrubbed = true;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const look = (page) => page.evaluate(() => {
  const m = window.splitManager, tb = m.toolbar, rr = tb.shadowRoot;
  const sc = rr.querySelector('.tabs');
  const h = rr.querySelector('.tabs-grid.tg-host');
  if (h?.classList.contains('tg-scrubbing')) window.__scrubbed = true;
  return {
    cur: m.focusedUnit?.layout?.activeWindowId || null,
    hover: m.hover?.windowId || '',
    tapKey: tb._tapKey || '',
    tapped: rr.querySelectorAll('.tab.tapped').length,
    scrubbed: !!window.__scrubbed,
    pages: tb._grid?.pages.length || 0,
    scroll: sc ? Math.round(sc.scrollLeft) : -1,
    scrollMax: sc ? sc.scrollWidth - sc.clientWidth : -1,
    touchAction: sc ? sc.style.touchAction : '',
    n: tb.recent.length, pans: tb.hasAttribute('pans'),
  };
});
const idle = (s) => !s.hover && !s.tapKey && !s.tapped;

// The centre of the strip's tab number `i` (0-based, as drawn), brought on screen.
const tabPt = (page, i) => page.evaluate((i) => {
  const tb = window.splitManager.toolbar, rr = tb.shadowRoot;
  const sc = rr.querySelector('.tabs');
  const el = rr.querySelectorAll('.tabs .rtab:not(.spare) .tab')[i];
  if (!el || !sc) return null;
  const box = sc.getBoundingClientRect();
  let r = el.getBoundingClientRect();
  if (r.left < box.left || r.right > box.right) { sc.scrollLeft += r.left - box.left; r = el.getBoundingClientRect(); }
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), id: tb.recent[i]?.id || '' };
}, i);

// Tab `id`'s box (as drawn now; the strip is not scrolled to it).
const tabRect = (page, id) => page.evaluate((id) => {
  const tb = window.splitManager.toolbar, rr = tb.shadowRoot;
  const els = [...rr.querySelectorAll('.tabs .rtab:not(.spare) .tab')];
  const i = tb.recent.findIndex((w) => w.id === id);
  const el = els[i];
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { l: r.left, r: r.right, cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2) };
}, id);

async function until(page, ok, ms = 2000) {
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < ms) {
    s = await look(page);
    if (ok(s)) return { ms: Date.now() - t0, s };
    await sleep(15);
  }
  return { ms: -1, s };
}
const reset = (page) => page.evaluate(() => {
  window.__scrubbed = false;
  const tb = window.splitManager.toolbar;
  tb._tapCancel?.();
  const sc = tb.shadowRoot.querySelector('.tabs');
  if (sc) sc.scrollLeft = 0;
});

// A quick drag: touchstart, `steps` moves of (dx, dy) each `gap` ms apart (six moves of 20 px
// within ~100 ms), then `still` ms with the finger where it is; the strip's state is read with
// the finger still down (a look shows while the finger is down: the lift of a scrub ends it),
// then touchend. Returns the state read before the lift.
async function drag(page, cdp, from, { dx = -20, dy = 0, steps = 6, gap = 16, still = 120 } = {}) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
  for (let i = 1; i <= steps; i++) {
    await sleep(gap);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + dx * i, y: from.y + dy * i }] });
  }
  await sleep(still);
  const down = await look(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  return down;
}
async function press(cdp, p, ms) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function part(browser, label, n, viewport, onePage, perPage) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (BREAK) {
    await ctx.route('**/js/tile-grid.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = "this.state = 'panning'; // THE MOVE RULE (item 277)";
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.replace(a, "this.state = 'scrubbing'; // BREAK");
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, CLOSED);
  await ctx.addInitScript(watch);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.activeWindowId, null, { timeout: 30000 });
  await sleep(1500);
  let wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
  while (wins.length < n + 1) { tmux('new-window', '-d', '-t', 'dev', '-n', `w${wins.length}`); wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n'); }
  await page.evaluate((n) => { const m = window.splitManager; m.clearRecents?.(); m.setRecentsMax(n); }, n);
  // Item 294: tabs per page (default 3) and tabs kept are two numbers; a strip that is to have
  // more than one page must keep more tabs than it shows at once.
  if (perPage) await page.evaluate((v) => window.tmuxToGoHost?.command('setSetting', { id: 'toolbar.recentPerPage', value: v }), perPage);
  await page.evaluate((n) => window.tmuxToGoHost?.command('setSetting', { id: 'toolbar.recentMax', value: n }), n);
  await sleep(600);
  // Visit n + 1 windows so the strip holds n others (the current window is drawn too).
  for (const id of wins.slice(0, n + 1).reverse()) {
    await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id);
    await sleep(350);
  }
  await page.evaluate((n) => window.splitManager.setRecentsMax(n), n);
  await sleep(1200);
  await reset(page);
  let s = await look(page);
  const home = s.cur;
  check(`${label}: the strip pans (touch) with ${n} tabs`, s.pans && s.n >= n, JSON.stringify(s));
  const multi = !onePage;
  if (multi) check(`${label}: several pages (the strip scrolls)`, s.pages > 1 && s.scrollMax > 20, `pages ${s.pages}, scrollMax ${s.scrollMax}`);
  else check(`${label}: one page (the tabs share the bar, item 250)`, s.pages === 1, `pages ${s.pages}, scrollMax ${s.scrollMax}`);
  // Several pages: the browser pans along the strip. One page: nothing to pan (none, or pan-x).
  if (multi) check(`${label}: the strip pans natively (touch-action pan-x)`, s.touchAction === 'pan-x', `touch-action ${s.touchAction || '(unset)'}`);
  else check(`${label}: touch-action set (none or pan-x: nothing to pan)`, ['none', 'pan-x'].includes(s.touchAction), `touch-action ${s.touchAction || '(unset)'}`);

  // A tab that is not the current window, as far right as fits (the drag goes left).
  const others = [];
  for (let i = 0; i < s.n; i++) { const p = await tabPt(page, i); if (p && p.id !== home) others.push(p); }
  await reset(page);
  const t = others.find((p) => p.x > 150) || others[others.length - 1];

  // 1. A quick sideways drag.
  const d1 = await drag(page, cdp, t, { dx: -25, steps: 8, still: 30 });
  await sleep(500);
  s = await look(page);
  check(`${label}: a quick sideways drag on a tab previews, marks and switches nothing (finger down and after the lift)`, idle(d1) && idle(s) && s.cur === home, `down ${JSON.stringify(d1)} after ${JSON.stringify(s)}`);
  check(`${label}: …and the grid never scrubbed (no look started by the move)`, !s.scrubbed, `scrubbed=${s.scrubbed}`);
  if (multi) check(`${label}: …and the strip scrolled`, s.scroll > 20, `scrollLeft ${s.scroll}`);

  // 2. A drag, then the finger held still past the hold time, then the lift.
  await reset(page);
  const d2 = await drag(page, cdp, t, { still: PAST_HOLD_MS });
  s = await look(page);
  check(`${label}: a drag then a still finger past the hold time previews nothing (moved: no hold)`, idle(d2) && idle(s) && !s.scrubbed && s.cur === home, `down ${JSON.stringify(d2)}`);

  // 3. A slightly diagonal drag, more down than across.
  await reset(page);
  const d3 = await drag(page, cdp, t, { dx: -4, dy: 6, steps: 5 });
  await sleep(300);
  s = await look(page);
  check(`${label}: a drag more down than across previews nothing`, idle(d3) && idle(s) && !s.scrubbed && s.cur === home, `down ${JSON.stringify(d3)}`);

  // 4. A still press of the hold time: the tab's preview (held after the lift: holdLift keep).
  await reset(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: t.x, y: t.y }] });
  const held = await until(page, (x) => x.hover === t.id && !!x.tapKey, PAST_HOLD_MS + 800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check(`${label}: a still press of the hold time previews that tab`, held.ms >= 0 && held.s.cur === home, `${held.ms} ms ${JSON.stringify(held.s)}`);
  await reset(page);
  await sleep(300);

  // 4b. Held, then slid onto the neighbouring tab: its preview on the first move over it (277).
  {
    const ti = others.indexOf(t);
    const n2 = others[ti - 1] || others[ti + 1];
    await reset(page);
    const r2 = n2 ? await tabRect(page, n2.id) : null;
    const r1 = await tabRect(page, t.id);
    if (!n2 || !r1 || !r2) check(`${label}: held, a slide onto the next tab previews it on the first move over it`, false, 'no neighbouring tab');
    else {
      const from = { x: r1.cx, y: r1.cy }, to = { x: r2.cx, y: r2.cy };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
      const h0 = await until(page, (x) => x.hover === t.id && !!x.tapKey, PAST_HOLD_MS + 800);
      let got = '', moves = 0;
      for (let i = 1; i <= 12; i++) {
        const p = { x: Math.round(from.x + ((to.x - from.x) * i) / 12), y: from.y };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] });
        moves = i;
        if (p.x > r2.l + 1 && p.x < r2.r - 1) { got = (await look(page)).hover; break; }   // read at once: no wait
        await sleep(16);
      }
      check(`${label}: held, a slide onto the next tab previews it on the first move over it (277)`, h0.ms >= 0 && got === n2.id,
        `hold ${h0.ms} ms on ${t.id}; move ${moves} reached ${n2.id}: hover then ${got || '(none)'}`);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const end = await until(page, (x) => idle(x), 1500);
      check(`${label}: …and the lift ends the look, switching nothing`, end.ms >= 0 && end.s.cur === home, JSON.stringify(end.s));
    }
    await reset(page);
    await sleep(300);
  }

  // 5. A tap switches.
  const t2 = (await tabPt(page, s.n > 1 ? 1 : 0));
  await press(cdp, t2, 60);
  const sw = await until(page, (x) => x.cur === t2.id, 1500);
  check(`${label}: a tap on a tab switches to its window`, sw.ms >= 0 && idle(sw.s), `${sw.ms} ms ${JSON.stringify(sw.s)}`);

  check(`${label}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await ctx.close();
}

// D. The docked Pinned bar that fits (two tiles, one page; the same Gesture and move rule):
// a quick slide from one tile across the next looks at nothing while the finger is down; a still
// press of the hold time previews the tile.
async function pinnedPart(browser) {
  const label = 'D docked Pinned bar 1000×800 (fits)';
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  if (BREAK) {
    await ctx.route('**/js/tile-grid.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("this.state = 'panning'; // THE MOVE RULE (item 277)", "this.state = 'scrubbing'; // BREAK");
      await route.fulfill({ response: res, body });
    });
  }
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.activeWindowId, null, { timeout: 30000 });
  await sleep(1500);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  const ids = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    const others = (l?.windows || []).filter((w) => w.id !== l.activeWindowId).slice(0, 2);
    for (const w of others) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    m.pip.setHidden(false); m.pip.setEdge('bottom');
    return others.map((w) => w.id);
  });
  await sleep(1500);
  const pl = () => page.evaluate(() => {
    const m = window.splitManager, v = m.pip._view;
    return { previewing: m.hover._active?.windowId || '', target: m.hover.windowId || '', pages: v?.pages.length || 0, kind: m.pip._viewKind || '' };
  });
  const centre = (id) => page.evaluate((id) => {
    const t = window.splitManager.pip.shadowRoot.querySelector(`.ptile[data-window="${id}"]`);
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, id);
  let s = await pl();
  const a = await centre(ids[0]), b = await centre(ids[1]);
  check(`${label}: two tiles on one page of the docked bar`, ids.length === 2 && s.kind === 'bar' && s.pages === 1 && !!a && !!b, JSON.stringify({ ...s, a, b }));
  if (a && b) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
    for (let i = 1; i <= 6; i++) { await sleep(16); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(a.x + ((b.x - a.x) * i) / 6), y: a.y }] }); }
    await sleep(PAST_HOLD_MS);
    const down = await pl();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(`${label}: a quick slide across the tiles, then a still finger, previews nothing`, !down.previewing, JSON.stringify(down));
    await sleep(800);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
    const t0 = Date.now();
    while (Date.now() - t0 < PAST_HOLD_MS + 800 && (s = await pl()).previewing !== ids[0]) await sleep(15);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(`${label}: a still press of the hold time previews the tile`, s.previewing === ids[0], JSON.stringify(s));
    // Held, then slid onto the other tile: previewed on the first move over it (277).
    await sleep(800);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
    const t1 = Date.now();
    while (Date.now() - t1 < PAST_HOLD_MS + 800 && (s = await pl()).previewing !== ids[0]) await sleep(15);
    const rb = await page.evaluate((id) => { const r = window.splitManager.pip.shadowRoot.querySelector(`.ptile[data-window="${id}"]`).getBoundingClientRect(); return { l: r.left, r: r.right }; }, ids[1]);
    let got = '', moves = 0;
    for (let i = 1; i <= 12; i++) {
      const x = Math.round(a.x + ((b.x - a.x) * i) / 12);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: a.y }] });
      moves = i;
      if (x > rb.l + 1 && x < rb.r - 1) { got = (await pl()).previewing; break; }
      await sleep(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(`${label}: held, a slide onto the other tile previews it on the first move over it (277)`, s.previewing === ids[0] && got === ids[1],
      `held ${s.previewing}; move ${moves}: preview then ${got || '(none)'}`);
  }
  check(`${label}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await part(browser, 'A hosted 700×400 cap 3', 3, { width: 700, height: 400 }, true);
    await part(browser, 'B hosted 390×700 cap 3', 3, { width: 390, height: 700 }, false, 2);
    await part(browser, 'C hosted 390×700 cap 8', 8, { width: 390, height: 700 }, false);
    await pinnedPart(browser);
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | '));
  }
  await browser.close();
  const fail = results.filter((r) => !r.ok).length;
  if (BREAK) console.log('BREAK=1');
  console.log(`\nverify-recents-drag.js: ${results.length - fail} passed, ${fail} failed (of ${results.length})`);
  process.exit(fail ? 1 : 0);
})();

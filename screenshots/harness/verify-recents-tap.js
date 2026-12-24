// Verification driver: select on tap, hover on touch-and-hold, on the recents strip
// (tap-hover.js, toolbar.js). 2026-11-18: a single tap switches at once; a ~450 ms hold
// is the hover (preview, mark, hint, × and grip) — what the first tap used to be. The
// steps below that say "hold" are the old "tap" steps; a tap on a held tab switches.
// (The history that follows is the 2026-11-17 two-tap form this grew from.)
//
// The report (2026-11-17, iPhone app): "a single tap outlines the recent - it doesn't
// preview or give tooltips during this state. it just pauses and eventually commits.
// i dont mind the tap for hover - but then it should preview and show tooltip like
// hover does."
//
// Real touches through Chrome's input pipeline (CDP Input.dispatchTouchEvent), at phone
// size, hosted (the iPhone app's closed-portrait profile: recents toolbar, the strip
// pans) and unhosted (a touch-only phone browser), each:
//   1. a tap on a tab that is not the current window: within 300 ms its window is
//      drawn in the focused view (the region held, marked previewing), the tab is
//      marked (tapped), and its hint is shown; the touchend was cancelled (so WebKit
//      sends neither compat mouse events nor a click) and no mouse event or click
//      reached the page; 3 s later all of it is still up and nothing switched;
//   2. a tap on another tab moves the preview, mark and hint there (within 300 ms);
//   3. a second tap on that tab switches to it (within 1.5 s); preview, mark, hint gone;
//   4. tap a tab, then tap the terminal: the preview ends, nothing switched, and the
//      terminal saw no pointer/touch/mouse event and took no focus;
//   5. tap a tab, then Escape: the preview ends, nothing switched;
//   6. a sideways pan on the strip starting on a tab: no preview, no mark, no switch,
//      and the strip scrolled; tap a tab, pan: the preview is still held, nothing
//      switched;
//   7. the strip's "⋯": a tap opens its menu, a tap off it closes it, a tap on a tab
//      while it is open only closes it; with a preview held, a tap on the "⋯" ends the
//      preview and still opens the menu.
// Desktop (mouse, no touch): hovering a tab previews after the dwell and shows the
// hint; a click switches at once — unchanged.
//
// BREAK=1 serves toolbar.js with the strip's select (_stripSelect, what a tap on a tab
// does through the tile grid or TapItems) doing nothing: the tap checks must FAIL.
// Run exactly like run.sh does, with DRIVER=verify-recents-tap.js.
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
const CLOSED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], sidebar: 'floating', hostInput: true, insets: Z, panelRegion: null, hinge: null };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

// Page-side: an event log (mouse events and clicks anywhere; touchend's
// defaultPrevented seen after every handler has run).
const helpers = () => {
  window.__ev = { mouse: [], touchend: [] };
  for (const t of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click']) {
    window.addEventListener(t, (e) => window.__ev.mouse.push(`${t}@${Math.round(performance.now())}`), true);
  }
  window.addEventListener('touchend', (e) => {
    setTimeout(() => window.__ev.touchend.push(e.defaultPrevented), 0);
  }, true);
};

async function newPage(browser, opts, profile) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (BREAK) {
    await ctx.route('**/js/components/toolbar.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = '  _stripSelect(key) {\n';
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.split(a).join(a + '    return;\n');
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

// The strip's state, for the tab with window `id` (and the page's).
const look = (page, id = '') => page.evaluate((id) => {
  const m = window.splitManager, tb = m.toolbar, rr = tb.shadowRoot;
  const i = tb.recent.findIndex((w) => w.id === id);
  // By the tab's key, not its index: the panned strip's cells keep their DOM order while a
  // reorder (the last-used order, toolbar.recentOrder) moves them.
  const btn = i >= 0 ? tb._tabEl(tb._key(tb.recent[i]))?.querySelector('.tab') || null : null;
  const tip = rr.querySelector('.ttg-tip.show');
  const held = m.hover.activeUnit;
  return {
    cur: m.focusedUnit?.layout?.activeWindowId || null,
    hover: m.hover.windowId || '',
    drawn: !!held && held.region?.classList.contains('previewing'),
    tapped: [...rr.querySelectorAll('.tab.tapped')].length,
    mine: !!btn?.classList.contains('tapped'),
    tip: tip ? tip.textContent.split('\n')[0] : '',
    tipFull: tip ? tip.textContent : '',
    name: i >= 0 ? tb.recent[i].name : '',
    menu: !!rr.querySelector('.ttg-imenu.show'),
    mouse: window.__ev.mouse.length,
    prevented: [...window.__ev.touchend],
  };
}, id);

// Bring tab `id` on screen in the strip, and return its centre. The centre is kept out of
// the strip's end zones (tile-grid.js EDGE_ZONE_MAX_PX, 40 px): a hold there turns the page
// (item 222), so a tab drawn against the strip's end (as the last-used order, the touch
// default, can leave one) is held at its part outside the zone.
const tabAt = (page, id) => page.evaluate((id) => {
  const tb = window.splitManager.toolbar, rr = tb.shadowRoot;
  const tabs = rr.querySelector('.tabs');
  const ZONE = 44;
  const i = tb.recent.findIndex((w) => w.id === id);
  const el = i >= 0 ? tb._tabEl(tb._key(tb.recent[i]))?.querySelector('.tab') : null;
  if (!el) return null;
  const box = tabs.getBoundingClientRect();
  let r = el.getBoundingClientRect();
  if (r.left < box.left + 4 || r.right > box.right - 4) {
    tabs.scrollLeft += (r.left - box.left) - (box.width - r.width) / 2;
    r = el.getBoundingClientRect();
  }
  // The point: the tab's centre, moved out of the end zones of the grid's edge box when the
  // tab reaches into one. It still lands on the tab's cell (its dot or badge when the button
  // itself lies in the zone: the grid takes a press anywhere in the cell).
  const er = tb._grid?._edgeRect?.() || box;
  const cell = (tb._tabEl(tb._key(tb.recent[i])) || el).getBoundingClientRect();
  const x = Math.max(cell.left + 4, Math.min(cell.right - 4, Math.max(er.left + ZONE, Math.min(er.right - ZONE, r.left + r.width / 2))));
  return { x: Math.round(x), y: Math.round(r.top + r.height / 2) };
}, id);

const holdMs = 650;
const tap = async (cdp, p, hold = 80) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(hold);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
async function drag(cdp, from, to, steps = 10) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }] });
    await sleep(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// Poll until `ok(state)` or `ms` pass; returns { ms, s } (ms -1 on timeout).
async function until(page, id, ok, ms = 1500) {
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < ms) {
    s = await look(page, id);
    if (ok(s)) return { ms: Date.now() - t0, s };
    await sleep(15);
  }
  return { ms: -1, s };
}

async function visit(page, id) {
  await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id);
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    if ((await page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId)) === id) break;
  }
  await sleep(400);
}

const hold = (cdp, p) => tap(cdp, p, holdMs);
const previewing = (id) => (s) => s.hover === id && s.drawn && s.mine && s.tip.includes(s.name) && s.tapped === 1;
const idle = (s) => !s.hover && !s.drawn && !s.tapped && !s.tip;

async function touchPart(browser, label, opts, profile) {
  const { ctx, page, errors } = await newPage(browser, opts, profile);
  const cdp = await ctx.newCDPSession(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
  for (const id of [...wins].reverse()) await visit(page, id);
  const home = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  const ids = await page.evaluate(() => window.splitManager.toolbar.recent.map((w) => w.id));
  const pans = await page.evaluate(() => window.splitManager.toolbar.hasAttribute('pans'));
  const others = ids.filter((id) => id !== home);
  check(`${label}: the strip pans and holds the current window and at least two others`, pans && others.length >= 2,
    `pans=${pans} ids=${ids.join(',')} home=${home}`);
  if (others.length < 2) { await ctx.close(); return; }
  const [A, B] = others;
  const reset = () => page.evaluate(() => { window.__ev.mouse.length = 0; window.__ev.touchend.length = 0; });

  // 0. a single tap switches at once: no preview, no mark, no hint left.
  await reset();
  let p = await tabAt(page, A);
  await sleep(200);
  await tap(cdp, p);
  let r = await until(page, A, (x) => x.cur === A && idle(x), 1500);
  check(`${label}: a single tap on a tab switches to its window at once (within 600 ms), nothing left held`,
    r.ms >= 0 && r.ms <= 600, `${r.ms} ms ${JSON.stringify({ ...r.s, tipFull: undefined })}`);
  check(`${label}: …and the tap's touchend was cancelled with no compat mouse event`,
    r.s.prevented.length === 1 && r.s.prevented[0] === true && r.s.mouse === 0, `prevented=${JSON.stringify(r.s.prevented)} mouse=${r.s.mouse}`);
  await visit(page, home);
  await sleep(400);

  // 1. hold → preview + mark + hint, held, nothing switches (not on the lift either).
  await reset();
  p = await tabAt(page, A);
  await sleep(200);
  await hold(cdp, p);
  r = await until(page, A, previewing(A), 1500);
  check(`${label}: a hold on a tab previews its window, marks the tab and shows its hint within 300 ms`,
    r.ms >= 0 && r.ms <= 300, `${r.ms} ms ${JSON.stringify({ ...r.s, tipFull: undefined })}`);
  check(`${label}: the hint says tap to switch, tap anywhere else to dismiss`, /Preview — tap to switch, tap anywhere else to dismiss/.test(r.s.tipFull), JSON.stringify(r.s.tipFull));
  await sleep(3000);
  let s = await look(page, A);
  check(`${label}: 3 s later the preview, mark and hint are all still up and nothing switched`,
    previewing(A)(s) && s.cur === home, JSON.stringify({ ...s, tipFull: undefined }));
  check(`${label}: the hold's touchend was cancelled and no mouse event or click reached the page`,
    s.prevented.length === 1 && s.prevented[0] === true && s.mouse === 0, `prevented=${JSON.stringify(s.prevented)} mouse=${s.mouse}`);

  // 2. hold another tab → the preview moves.
  p = await tabAt(page, B);
  await sleep(200);
  await hold(cdp, p);
  r = await until(page, B, previewing(B), 1500);
  check(`${label}: a hold on another tab moves the preview, mark and hint there within 300 ms`,
    r.ms >= 0 && r.ms <= 300 && r.s.cur === home, `${r.ms} ms ${JSON.stringify({ ...r.s, tipFull: undefined })}`);

  // 3. tap it again → commit.
  p = await tabAt(page, B);
  await tap(cdp, p);
  r = await until(page, B, (x) => x.cur === B && idle(x), 1500);
  check(`${label}: a tap on the held tab switches to it; preview, mark and hint gone`,
    r.ms >= 0, `${r.ms} ms ${JSON.stringify({ ...r.s, tipFull: undefined })}`);
  await sleep(600);
  const home2 = B;

  // 4. tap a tab, then the terminal → cancel; the terminal sees nothing.
  p = await tabAt(page, A);
  await sleep(200);
  await hold(cdp, p);
  r = await until(page, A, previewing(A), 1500);
  check(`${label}: (tap off) the tab previews first (held)`, r.ms >= 0, JSON.stringify({ ...r.s, tipFull: undefined }));
  const term = await page.evaluate(() => {
    const u = window.splitManager.focusedUnit;
    const reg = u.region;
    window.__termSaw = [];
    for (const t of ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'click', 'focusin']) {
      reg.addEventListener(t, () => window.__termSaw.push(t), true);
    }
    window.__focusBefore = document.activeElement?.tagName + '.' + (document.activeElement?.className || '');
    const b = reg.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
  });
  await tap(cdp, term);
  r = await until(page, A, idle, 1500);
  await sleep(800);
  const saw = await page.evaluate(() => ({ saw: window.__termSaw, before: window.__focusBefore,
    after: document.activeElement?.tagName + '.' + (document.activeElement?.className || ''),
    cur: window.splitManager.focusedUnit.layout.activeWindowId }));
  check(`${label}: a tap on the terminal ends the preview and switches nothing`, r.ms >= 0 && saw.cur === home2,
    `${r.ms} ms cur=${saw.cur} ${JSON.stringify({ ...r.s, tipFull: undefined })}`);
  check(`${label}: …and that tap never reached the terminal (no event, no focus change)`,
    saw.saw.length === 0 && saw.before === saw.after, JSON.stringify(saw));

  // 5. tap a tab, then Escape → cancel.
  p = await tabAt(page, A);
  await sleep(200);
  await hold(cdp, p);
  r = await until(page, A, previewing(A), 1500);
  await page.keyboard.press('Escape');
  r = await until(page, A, idle, 1000);
  s = await look(page, A);
  check(`${label}: Escape ends a tapped preview and switches nothing`, r.ms >= 0 && s.cur === home2,
    `${r.ms} ms ${JSON.stringify({ ...s, tipFull: undefined })}`);

  // 6. pan: no hover, no switch; pan while held: still held.
  await page.evaluate(() => { window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft = 0; });
  await sleep(300);
  const first = await page.evaluate(() => {
    const tb = window.splitManager.toolbar, rr = tb.shadowRoot;
    const tabs = rr.querySelector('.tabs'); const box = tabs.getBoundingClientRect();
    const el = rr.querySelectorAll('.rtab:not(.spare) .tab')[1]; const r = el.getBoundingClientRect();
    return { id: tb.recent[1].id, x: Math.round(Math.min(r.left + r.width / 2, box.right - 20)), y: Math.round(r.top + r.height / 2), sw: tabs.scrollWidth, cw: tabs.clientWidth };
  });
  await reset();
  await drag(cdp, { x: first.x, y: first.y }, { x: Math.max(5, first.x - 150), y: first.y });
  await sleep(1000);
  s = await look(page, first.id);
  const scrolled = await page.evaluate(() => window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft);
  check(`${label}: a sideways pan on the strip scrolls it and previews, marks and switches nothing`,
    idle(s) && s.cur === home2 && scrolled > 0, `scrollLeft=${scrolled} (scrollW ${first.sw} > clientW ${first.cw}) ${JSON.stringify({ ...s, tipFull: undefined })}`);

  p = await tabAt(page, A);
  await sleep(200);
  await hold(cdp, p);
  r = await until(page, A, previewing(A), 1500);
  const pp = await tabAt(page, A);
  await drag(cdp, pp, { x: pp.x + (pp.x > 190 ? -120 : 120), y: pp.y });
  await sleep(900);
  s = await look(page, A);
  check(`${label}: with a tapped preview held, a pan leaves it held and switches nothing`,
    s.hover === A && s.drawn && s.mine && s.cur === home2, JSON.stringify({ ...s, tipFull: undefined }));

  // 7. the strip's "⋯".
  const more = async () => page.evaluate(() => {
    const rr = window.splitManager.toolbar.shadowRoot;
    const tabs = rr.querySelector('.tabs');
    tabs.scrollLeft = tabs.scrollWidth;
    const el = rr.querySelector('.strip-more');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  // Closes an open strip menu with a tap on the terminal (the menu swallows it).
  const closeMenu = async () => {
    const t = await page.evaluate(() => {
      const b = window.splitManager.focusedUnit.region.getBoundingClientRect();
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
    });
    await tap(cdp, t);
    await sleep(400);
  };
  let m = await more();
  await sleep(300);
  await tap(cdp, m);
  r = await until(page, A, (x) => x.menu, 1000);
  check(`${label}: a tap on the "⋯" with nothing held opens its menu`, r.ms >= 0, JSON.stringify({ ...r.s, tipFull: undefined }));
  await closeMenu();
  s = await look(page, A);
  check(`${label}: a tap off the menu closes it and switches nothing`, !s.menu && s.cur === home2, JSON.stringify({ ...s, tipFull: undefined }));

  // A tap on a tab while the menu is open only closes the menu (the menu spends it).
  m = await more();
  await sleep(300);
  await tap(cdp, m);
  await until(page, A, (x) => x.menu, 1000);
  p = await tabAt(page, A);
  await sleep(300);
  await tap(cdp, p);
  await sleep(600);
  s = await look(page, A);
  check(`${label}: with the menu open, a tap on a tab closes the menu and previews nothing`,
    !s.menu && idle(s) && s.cur === home2, JSON.stringify({ ...s, tipFull: undefined }));

  p = await tabAt(page, A);
  await sleep(200);
  await hold(cdp, p);
  r = await until(page, A, previewing(A), 1500);
  m = await more();
  await sleep(300);
  await tap(cdp, m);
  r = await until(page, A, (x) => x.menu && idle(x), 1000);
  check(`${label}: with a preview held, a tap on the strip's "⋯" ends it and still opens the menu`,
    r.ms >= 0 && r.s.cur === home2, JSON.stringify({ ...r.s, tipFull: undefined }));
  await closeMenu();

  check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function desktopPart(browser) {
  const { ctx, page, errors } = await newPage(browser, { viewport: { width: 1280, height: 800 } });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
  for (const id of wins.slice(0, 3)) await visit(page, id);
  const home = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  const A = await page.evaluate(() => window.splitManager.toolbar.recent.find((w) => !w.active)?.id);
  const p = await tabAt(page, A);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await sleep(120);
  let s = await look(page, A);
  check('desktop: no preview inside the hover dwell', !s.drawn, JSON.stringify({ ...s, tipFull: undefined }));
  const r = await until(page, A, (x) => x.hover === A && x.drawn && x.tip.includes(x.name) && !x.tapped, 2000);
  check('desktop: a resting mouse previews the tab and shows its hint (no tap mark)', r.ms >= 0,
    `${r.ms} ms ${JSON.stringify({ ...r.s, tipFull: undefined })}`);
  check('desktop: the hint is the mouse one', /Hover to preview/.test(r.s.tipFull), JSON.stringify(r.s.tipFull));
  await page.mouse.down(); await page.mouse.up();
  const c = await until(page, A, (x) => x.cur === A, 1000);
  check('desktop: a click switches at once', c.ms >= 0 && c.ms <= 600, `${c.ms} ms from ${home}`);
  await page.mouse.move(640, 500, { steps: 4 });
  await sleep(600);
  s = await look(page, A);
  check('desktop: leaving the strip leaves nothing previewed', !s.hover && !s.drawn, JSON.stringify({ ...s, tipFull: undefined }));
  check('desktop: no page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await touchPart(browser, 'hosted 382×678', { viewport: { width: 382, height: 678 }, isMobile: true, hasTouch: true }, CLOSED);
    await touchPart(browser, 'phone browser 390×664', { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true }, null);
    await desktopPart(browser);
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

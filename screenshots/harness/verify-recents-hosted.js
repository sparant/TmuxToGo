// Verification driver: the recents strip in the native app's closed screen (2026-11-16:
// "only ever showing one entry … the recents bar should be touch scrollable").
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, installed before the
// page loads) with the iPhone app's closed-portrait profile — the recents toolbar, all
// four controls drawn by the app in its side bar, the floating sidebar, hostInput — at
// 382×678 (the page's width beside the side bar) and 466×678, touch:
//
//   • connect: the strip's first tab is the window on screen, as soon as the first
//     layout is drawn (the hosted boot visit — restore-view.js bootIsVisit);
//   • after six more windows visited the strip draws the whole cap (5 tabs; the sixth
//     visit queues the least recently used), at least three of them fully on screen,
//     and the window switched away from keeps its tab;
//   • a synthetic one-finger horizontal pan on the strip scrolls it and brings the
//     last tab fully on screen; the edge fade follows; the pan switched nothing and
//     scrolled neither the page nor the terminal; a vertical pan on the strip does
//     nothing; a hold after the pan previews the held tab (tap-hover.js) and a
//     tap switches to it;
//   • the same in the panel region (toolbarPlace 'panel', a top-and-bottom split);
//   • profile changes with the viewport resized each time (closed portrait 382 →
//     flat landscape 867 → the top-and-bottom split → back), no input events: within
//     500 ms every tab is still drawn, the active tab is fully on screen, and the fade
//     matches the new width;
//   • a plain desktop browser (no host): the strip still FITS (no scrolling), and a
//     window resize re-fits it within 150 ms with no input (before a layout push's
//     re-render could): nothing overflows and the next queued tab would not fit.
//
// BREAK=fit serves recents-strip.js with stripPans always false (the old fitted strip
// on the phone): the tab-count and pan checks must fail. BREAK=visit serves
// restore-view.js with bootIsVisit always false: the connect check must fail.
// BREAK=refit serves toolbar.js with the ResizeObserver and the window resize listener
// cut out: the desktop re-fit check must fail.
// Run exactly like run.sh does, with DRIVER=verify-recents-hosted.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const SHOTS = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
// The app's closed-portrait profile (tmuxtogo-ios LayoutState: mode .closed, the side
// placement — the bar is outside the page, so no inset).
const CLOSED = { toolbar: 'recents', hostControls: ALL, sidebar: 'floating', hostInput: true, insets: Z, panelRegion: null, hinge: null };
// Flat, landscape: the bar is there too, so still the recents toolbar.
const FLAT = { toolbar: 'recents', hostControls: ALL, hostInput: true, insets: Z, panelRegion: null, hinge: null };
// A top-and-bottom split with the toolbar row at the top of the panel region.
const SPLIT_VP = { width: 734, height: 900 };
const SPLIT = {
  toolbar: 'recents', hostControls: ALL, hostInput: true, insets: Z, toolbarPlace: 'panel',
  panelRegion: { x: 0, y: 470, width: 734, height: 430 }, hinge: { x: 0, y: 450, width: 734, height: 20 },
};

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

const CUTS = {
  fit: ['**/js/recents-strip.js', [['return !!hosted || !!touchOnly;', 'return false;']]],
  visit: ['**/js/restore-view.js', [['export function bootIsVisit({ hosted = false } = {}) {\n  return !!hosted;', 'export function bootIsVisit({ hosted = false } = {}) {\n  return false;']]],
  refit: ['**/js/components/toolbar.js', [
    ['this._stripObserver.observe(tabs);', ''],
    ['this._stripObserver.observe(this);', ''],
    ["globalThis.addEventListener?.('resize', this._onWinResize);", ''],
  ]],
};

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  const cut = CUTS[process.env.BREAK];
  if (cut) {
    await ctx.route(cut[0], async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of cut[1]) {
        if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a}`);
        body = body.replace(a, b);
      }
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

// The strip as drawn: every tab's box against the strip's, the scroll, the fade, and
// what the page and the terminal have scrolled.
const look = (page) => page.evaluate(() => {
  const m = window.splitManager, tb = m.toolbar, rr = tb.shadowRoot;
  const tabs = rr.querySelector('.tabs');
  const box = tabs.getBoundingClientRect();
  const els = [...rr.querySelectorAll('.rtab:not(.spare)')];
  const rects = els.map((e) => e.getBoundingClientRect());
  const inside = rects.map((r) => r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1);
  const spare = rr.querySelector('.rtab.spare');
  const vp = m.focusedUnit?.region?.querySelector('.xterm-viewport');
  const gap = parseFloat(getComputedStyle(tabs).columnGap) || 0;
  return {
    cur: m.focusedUnit?.layout?.activeWindowId || null,
    ids: tb.recent.map((e) => e.id),
    activeIdx: tb.recent.findIndex((e) => e.active),
    entries: m.recentItems.map((e) => e.id),
    max: m.recentsMax,
    pans: tb.hasAttribute('pans'),
    drawn: els.length,
    visible: inside.filter(Boolean).length,
    inside,
    widths: rects.map((r) => Math.round(r.width)),
    gap,
    spareW: spare ? Math.round(spare.getBoundingClientRect().width) : 0,
    client: tabs.clientWidth,
    scrollW: tabs.scrollWidth,
    scrollLeft: Math.round(tabs.scrollLeft),
    fadeStart: tabs.classList.contains('fade-start'),
    fadeEnd: tabs.classList.contains('fade-end'),
    box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
    pageScroll: [window.scrollX, window.scrollY, document.scrollingElement.scrollTop, document.scrollingElement.scrollLeft, document.body.scrollTop],
    termScroll: vp ? vp.scrollTop : null,
    termY: m.focusedUnit?.terminal?.buffer?.active?.viewportY ?? null,
  };
});

async function visit(page, ids) {
  for (const [id, session] of ids) {
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [id, session]);
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      if ((await page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId)) === id) break;
    }
    await sleep(500);
  }
}

async function touchDrag(cdp, from, to, steps = 12) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await sleep(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function touchTap(cdp, at, ms = 50) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost.setProfile(p), p);

// A clean strip, the cap at its default, then a reload: the connect under test.
async function cleanReload(page) {
  await page.evaluate(() => {
    const m = window.splitManager;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    // clearRecents, not × on each tab: × on the active tab moves the view on (and that
    // move is a visit), clearing forgets the strip and leaves every view where it is.
    m.clearRecents();
    m.setRecentsMax(5);
    m.toolbar._setRecentsMax?.(5);
  });
  await sleep(1200);
  await page.reload({ waitUntil: 'domcontentloaded' });
}

// The first frame after connect: poll every frame until the first layout is in, any
// restore landing (the saved view) has arrived, and the toolbar has rendered after it.
async function firstFrame(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      const m = window.splitManager;
      const cur = m?.focusedUnit?.layout?.activeWindowId;
      const u = m?.focusedUnit;
      if (cur && m.toolbar?.hasUpdated && !u._restoreWindowId && !u._targetWindowId && !u._targetSession) {
        m.toolbar.updateComplete.then(() => requestAnimationFrame(() => {
          const ids = [...m.toolbar.shadowRoot.querySelectorAll('.rtab:not(.spare) .tab')].map((b) => b.getAttribute('aria-label'));
          resolve({ cur, first: m.toolbar.recent[0]?.id || null, n: m.toolbar.recent.length, labels: ids, ms: Math.round(performance.now() - t0) });
        }));
        return;
      }
      if (performance.now() - t0 > 15000) { resolve(null); return; }
      requestAnimationFrame(tick);
    };
    tick();
  }));
}

async function hostedRun(browser, label, vp, errors) {
  const { ctx, page } = await newPage(browser, { viewport: vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, CLOSED, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await cleanReload(page);
  const ff = await firstFrame(page);
  check(`${label}: connect — the strip's first tab is the window on screen, from the first frame`,
    !!ff && ff.first === ff.cur && ff.n === 1, JSON.stringify(ff));
  await sleep(2500);
  const L0 = await look(page);
  check(`${label}: the strip pans ([pans]) under the host`, L0.pans);

  // Six more windows, in order.
  const wins = await page.evaluate(() => (window.splitManager._placements || []).map((p) => [p.id, p.session]));
  const boot = L0.cur;
  const order = wins.filter(([id]) => id !== boot).slice(0, 6);
  await visit(page, order.slice(0, 1));
  let L = await look(page);
  check(`${label}: after one switch both windows have tabs (the one left keeps its tab)`,
    L.ids.includes(boot) && L.ids.includes(order[0][0]), JSON.stringify(L.ids));
  await visit(page, order.slice(1));
  await sleep(800);
  L = await look(page);
  const last = order[order.length - 1][0];
  check(`${label}: six visits — the whole cap is drawn (5 tabs), the newest among them`,
    L.drawn === 5 && L.ids.length === 5 && L.ids.includes(last) && L.entries.length === 7,
    `drawn=${L.drawn} ids=${L.ids.join(',')} entries=${L.entries.join(',')}`);
  check(`${label}: at least three tabs are fully on screen`, L.visible >= 3,
    `visible=${L.visible} of ${L.drawn}; strip ${L.client}px, tabs ${L.widths.join('+')}px, gap ${L.gap}`);
  check(`${label}: the active tab is fully on screen`, L.activeIdx >= 0 && L.inside[L.activeIdx], JSON.stringify({ a: L.activeIdx, inside: L.inside }));
  check(`${label}: the strip overflows, with the fade on the end that has more`,
    L.scrollW > L.client && L.fadeEnd === (L.scrollLeft < L.scrollW - L.client - 1) && L.fadeStart === (L.scrollLeft > 1),
    JSON.stringify({ sw: L.scrollW, cw: L.client, sl: L.scrollLeft, fs: L.fadeStart, fe: L.fadeEnd }));
  await page.screenshot({ path: `${SHOTS}/recents-hosted-${label}.png` });

  // Bring the strip back to its start without an input event, then pan.
  await page.evaluate(() => { window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft = 0; });
  await sleep(200);
  const before = await look(page);
  const cdp = await ctx.newCDPSession(page);
  const y = Math.round((before.box.top + before.box.bottom) / 2);
  await touchDrag(cdp, { x: Math.round(before.box.right - 20), y }, { x: Math.round(before.box.left + 10), y });
  await sleep(900);
  const after = await look(page);
  check(`${label}: a horizontal touch pan scrolls the strip`, after.scrollLeft > before.scrollLeft + 20,
    `scrollLeft ${before.scrollLeft} → ${after.scrollLeft}`);
  check(`${label}: …and brings the last (oldest-placed) tab fully on screen`,
    !before.inside[before.drawn - 1] && after.inside[after.drawn - 1], `${JSON.stringify(before.inside)} → ${JSON.stringify(after.inside)}`);
  check(`${label}: …the fade moves to the start`, after.fadeStart && (after.fadeEnd === (after.scrollLeft < after.scrollW - after.client - 1)),
    JSON.stringify({ fs: after.fadeStart, fe: after.fadeEnd }));
  check(`${label}: …the pan switched nothing`, after.cur === before.cur, `${before.cur} → ${after.cur}`);
  check(`${label}: …and scrolled neither the page nor the terminal`,
    JSON.stringify(after.pageScroll) === JSON.stringify(before.pageScroll) && after.termScroll === before.termScroll && after.termY === before.termY,
    JSON.stringify({ page: [before.pageScroll, after.pageScroll], term: [before.termScroll, after.termScroll, before.termY, after.termY] }));
  await page.screenshot({ path: `${SHOTS}/recents-hosted-${label}-panned.png` });

  // A vertical pan on the strip goes nowhere.
  const v0 = await look(page);
  const mid = Math.round((v0.box.left + v0.box.right) / 2);
  await touchDrag(cdp, { x: mid, y: Math.round(v0.box.top + 4) }, { x: mid, y: Math.round(v0.box.bottom + 120) });
  await sleep(600);
  const v1 = await look(page);
  check(`${label}: a vertical pan on the strip scrolls nothing (strip, page, terminal) and switches nothing`,
    v1.scrollLeft === v0.scrollLeft && JSON.stringify(v1.pageScroll) === JSON.stringify(v0.pageScroll) && v1.termScroll === v0.termScroll && v1.cur === v0.cur,
    JSON.stringify({ sl: [v0.scrollLeft, v1.scrollLeft], page: v1.pageScroll, cur: [v0.cur, v1.cur] }));

  // A hold after the pan previews the held tab (a tap switches at once: tap-hover.js);
  // then a tap on it switches.
  const at = await page.evaluate(() => {
    const rr = window.splitManager.toolbar.shadowRoot;
    const box = rr.querySelector('.tabs').getBoundingClientRect();
    const recent = window.splitManager.toolbar.recent;
    const els = [...rr.querySelectorAll('.rtab:not(.spare)')];
    for (let i = els.length - 1; i >= 0; i--) {
      const r = els[i].querySelector('.tab').getBoundingClientRect();
      if (!recent[i].active && r.left >= box.left && r.right <= box.right) {
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), id: recent[i].id };
      }
    }
    return null;
  });
  if (at) await touchTap(cdp, { x: at.x, y: at.y }, 650);
  await sleep(400);
  const held = await page.evaluate(() => ({ hover: window.splitManager.hover.windowId, cur: window.splitManager.focusedUnit?.layout?.activeWindowId }));
  check(`${label}: a hold after the pan previews that tab's window and switches nothing`, !!at && held.hover === at.id && held.cur !== at.id, JSON.stringify({ at, held }));
  if (at) await touchTap(cdp, { x: at.x, y: at.y });
  let t = null;
  for (let i = 0; i < 30; i++) { await sleep(150); t = await look(page); if (t.cur === at?.id) break; }
  check(`${label}: a tap on the held tab switches to its window`, !!at && t.cur === at.id, `${JSON.stringify(at)} → ${t?.cur}`);
  await ctx.close();
}

// Profile changes, each with the viewport resized, no input in between.
async function profileRun(browser, errors) {
  const label = 'profiles';
  const { ctx, page } = await newPage(browser, { viewport: { width: 382, height: 678 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, CLOSED, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await cleanReload(page);
  await sleep(3500);
  const wins = await page.evaluate(() => (window.splitManager._placements || []).map((p) => [p.id, p.session]));
  const boot = (await look(page)).cur;
  await visit(page, wins.filter(([id]) => id !== boot).slice(0, 6));
  await sleep(800);
  const steps = [
    ['flat landscape 867', { width: 867, height: 400 }, FLAT],
    ['top-and-bottom split, toolbar in the panel region', SPLIT_VP, SPLIT],
    ['closed portrait 382', { width: 382, height: 678 }, CLOSED],
  ];
  for (const [name, vp, prof] of steps) {
    await page.setViewportSize(vp);
    await setProfile(page, prof);
    await sleep(500);
    const L = await look(page);
    // What fits from where the strip is scrolled to: tabs laid end to end from the first
    // one whose start is on screen.
    let k = 0, used = 0;
    const first = L.inside.findIndex((x) => x);
    for (let i = Math.max(0, first); i < L.widths.length; i++) {
      used += (k ? L.gap : 0) + L.widths[i];
      if (used > L.client + 1) break;
      k++;
    }
    const fitsAll = L.widths.reduce((a, w) => a + w, 0) + L.gap * (L.widths.length - 1) <= L.client + 1;
    check(`${label} → ${name}: within 500 ms, every tab is drawn and as many as fit are on screen`,
      L.drawn === 5 && L.visible === k && (fitsAll ? L.visible === 5 : L.visible < 5),
      `drawn=${L.drawn} visible=${L.visible} fit-from-scroll=${k} strip=${L.client}px tabs=${L.widths.join('+')}`);
    check(`${label} → ${name}: the active tab is on screen, and the fade matches the width`,
      L.activeIdx >= 0 && L.inside[L.activeIdx] && L.fadeEnd === (L.scrollLeft < L.scrollW - L.client - 1) && L.fadeStart === (L.scrollLeft > 1),
      JSON.stringify({ a: L.activeIdx, inside: L.inside, sw: L.scrollW, cw: L.client, sl: L.scrollLeft, fs: L.fadeStart, fe: L.fadeEnd }));
    if (prof === SPLIT) {
      const inPanel = L.box.top >= SPLIT.panelRegion.y - 1 && L.box.bottom <= SPLIT.panelRegion.y + 60;
      check(`${label} → ${name}: the strip is drawn in the panel region's top row`, inPanel, JSON.stringify(L.box));
      await page.screenshot({ path: `${SHOTS}/recents-hosted-panel.png` });
      // The pan works there too.
      await page.evaluate(() => { window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft = 0; });
      await sleep(200);
      const b = await look(page);
      if (b.scrollW > b.client) {
        const cdp = await ctx.newCDPSession(page);
        const y = Math.round((b.box.top + b.box.bottom) / 2);
        await touchDrag(cdp, { x: Math.round(b.box.right - 20), y }, { x: Math.round(b.box.left + 10), y });
        await sleep(900);
        const a = await look(page);
        check(`${label} → ${name}: a touch pan scrolls the strip in the panel region, nothing else moves`,
          a.scrollLeft > b.scrollLeft + 20 && a.cur === b.cur && JSON.stringify(a.pageScroll) === JSON.stringify(b.pageScroll),
          `scrollLeft ${b.scrollLeft} → ${a.scrollLeft}`);
      } else {
        check(`${label} → ${name}: (all tabs fit the panel row — nothing to pan)`, true, `${b.scrollW} <= ${b.client}`);
      }
    }
  }
  await page.screenshot({ path: `${SHOTS}/recents-hosted-back.png` });
  await ctx.close();
}

// A desktop browser: no host, a mouse. The strip fits, and a resize re-fits it at once.
async function desktopRun(browser, errors) {
  const label = 'desktop';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1600, height: 900 } }, null, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const wins = await page.evaluate(() => (window.splitManager._placements || []).map((p) => [p.id, p.session]));
  await visit(page, wins.slice(0, 7));
  await sleep(1000);
  let L = await look(page);
  check(`${label}: the strip does not pan, and draws the cap`, !L.pans && L.drawn === 5 && L.scrollW <= L.client, `pans=${L.pans} drawn=${L.drawn}`);
  for (const w of [760, 1000, 600, 1600]) {
    await page.setViewportSize({ width: w, height: 900 });
    // 150 ms: well inside one 500 ms layout push, whose re-render would otherwise
    // re-fit the strip by accident (with tmux idle there is no push at all).
    await sleep(150);
    L = await look(page);
    const used = L.widths.reduce((a, x) => a + x, 0) + L.gap * Math.max(0, L.widths.length - 1);
    const nextFits = L.spareW > 0 && used + L.gap + L.spareW <= L.client + 1;
    check(`${label} ${w}px: within 150 ms of the resize, no input — fitted exactly (no overflow, the next tab would not fit)`,
      L.scrollW <= L.client + 1 && (L.drawn === L.max || !nextFits) && L.drawn >= 1,
      `drawn=${L.drawn} strip=${L.client}px used=${used} spare=${L.spareW} scrollW=${L.scrollW}`);
  }
  await ctx.close();
}

async function main() {
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  await hostedRun(browser, '382x678', { width: 382, height: 678 }, errors);
  await hostedRun(browser, '466x678', { width: 466, height: 678 }, errors);
  await profileRun(browser, errors);
  await desktopRun(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

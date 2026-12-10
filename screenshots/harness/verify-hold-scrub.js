// Verification driver: touch-and-hold then slide scrubs the windows sidebar (vertical) and
// the recents strip (horizontal) — the sidebar's own TapArm (tap-arm.js; off the tile grid
// again, item 251 second pass) and the strip's tile grid (tile-grid-view.js, item 233).
//
// Once a still hold (HOLD_MS) has shown an entry's hover, the finger that is still down
// no longer pans the list: the entry under it becomes the hovered one (outline, preview,
// hint), entry after entry; lifting ends the scrub WITHOUT switching and the preview goes
// (as Exposé's scrub does). At the list's end the edge zone scrolls the list on, once per
// entry into the zone (no timer). A quick drag still moves the list (real touches) and a
// tap still switches.
//
// Both engines (Chromium, WebKit) with touch on, hosted profile, a long windows list and a
// full recents strip. The finger is made in the page (touchstart/move/end events carrying
// touches, as verify-grip-webkit.js does) so both engines run the same steps; Chromium
// also gets real CDP touches for the pan-before-hold and tap checks.
// Run exactly like run.sh does, with DRIVER=verify-hold-scrub.js (REPEAT=N runs it N times).
//
// WAITS (item 258): every step waits for the state its check reads (the hold armed, the row
// or tab under the finger hovered, the list or strip scrolled and standing still for two
// frames, the switch landed), never for a time. A fixed sleep once let a move reach the page
// before the hold had fired, and the strip read the slide as a pan (0 -> 0, nothing hovered).
// The only times left are the gesture's own shape: the finger's step pace (30 ms between
// moves) and "a pan held past every hold time arms nothing" (a negative needs a duration).
// A wait that runs out is not a FAIL by itself: the check after it reads the state and fails
// with it.
const { chromium, webkit } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Longer than every hold time a list or strip uses (tile-grid.js HOLD_MS 300, tap-arm.js
// LIST_HOLD_MS 450): only for "moved first, then waited: still nothing armed".
const PAST_HOLD_MS = 700;
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const PROFILE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z, sidebar: 'floating' };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = window.webkit || {};
  window.webkit.messageHandlers = { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
// A finger made in the page.
const fingerInit = () => {
  window.__scr = () => { for (let n = window.splitManager.sidebar.shadowRoot.querySelector('.window-tab'); n; n = n.parentNode || n.host) { if (n.nodeType === 1 && n.scrollHeight - n.clientHeight > 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n; } return null; };
  window.__fing = null;
  // n animation frames.
  window.__frames = (n = 2) => new Promise((r) => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
  // A tap: down and up in one task, so no hold timer can fire between them.
  window.__tap = (x, y) => { window.__down(x, y); return window.__up(x, y); };
  const deep = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
    return el;
  };
  const mk = (type, x, y, ended, target) => {
    const t = { identifier: 91, clientX: x, clientY: y, pageX: x, pageY: y, target };
    const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(ev, 'touches', { value: ended ? [] : [t] });
    Object.defineProperty(ev, 'targetTouches', { value: ended ? [] : [t] });
    Object.defineProperty(ev, 'changedTouches', { value: [t] });
    return ev;
  };
  // The finger's pointer events carry its position (the tile grid's press reads them,
  // item 233), its touch events the touches (the strip's own handlers).
  const pe = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerType: 'touch', pointerId: 91, isPrimary: true, clientX: x, clientY: y });
  window.__down = (x, y) => {
    const el = deep(x, y);
    window.__fing = { el };
    el.dispatchEvent(pe('pointerdown', x, y));
    el.dispatchEvent(mk('touchstart', x, y, false, el));
  };
  window.__move = (x, y) => {
    const el = window.__fing.el;
    el.dispatchEvent(pe('pointermove', x, y));
    const ev = mk('touchmove', x, y, false, el);
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  window.__up = (x, y) => {
    const el = window.__fing.el;
    el.dispatchEvent(pe('pointerup', x, y));
    const ev = mk('touchend', x, y, true, el);
    el.dispatchEvent(ev);
    window.__fing = null;
    return ev.defaultPrevented;
  };
};

const state = (page) => page.evaluate(() => {
  const m = window.splitManager, sb = m.sidebar, tb = m.toolbar;
  const armed = sb.shadowRoot.querySelector('.window-tab.armed');
  const tapped = tb.shadowRoot.querySelector('.tab.tapped')?.closest('.rtab');
  return {
    cur: m.focusedUnit?.layout?.activeWindowId || null,
    hover: m.hover.windowId || '',
    armedWin: armed?.dataset.win || '',
    armedN: sb.shadowRoot.querySelectorAll('.armed').length,
    tapped: tapped ? tb.recent[[...tb.shadowRoot.querySelectorAll('.rtab:not(.spare)')].indexOf(tapped)]?.id || '' : '',
    tapKey: tb._tapKey || '',
    scrollTop: Math.round(sb.shadowRoot.querySelector('.window-tab')?.closest('*')?.scrollTop || 0),
    // What the waits read: the list's and the strip's scroll, a hold that has fired, the
    // sidebar shown, the window count, the recents.
    list: window.__scr ? Math.round(window.__scr()?.scrollTop ?? -1) : -1,
    strip: Math.round(tb.shadowRoot.querySelector('.tabs')?.scrollLeft || 0),
    stripPress: tb._grid?.pressing ? (tb._grid.pressing.scrubbing ? 'scrub' : 'press') : '',
    collapsed: !!sb.collapsed,
    nwin: m.focusedUnit?.layout?.windows?.length || 0,
    nrecent: tb.recent?.length || 0,
  };
});
// Wait until `pred(state)` holds (and, with still, the whole state is the same on two frames
// in a row: scrolls and re-grids have landed). Returns the last state; the check reads it.
async function until(page, pred, { still = false, timeout = 10000 } = {}) {
  const end = Date.now() + timeout;
  let s = await state(page), same = 0, prev = '';
  for (;;) {
    const k = JSON.stringify(s);
    same = k === prev ? same + 1 : 0;
    prev = k;
    if (pred(s) && (!still || same >= 2)) return s;
    if (Date.now() > end) { console.log(`  (wait ran out after ${timeout} ms: ${k})`); return s; }
    await page.evaluate(() => window.__frames(1));
    s = await state(page);
  }
}
const any = () => true;
// A press still a press long after the hold time: the grid's hold timer did not turn it into
// a scrub. Item 258 found it (Gesture.hold re-checked a second clock that WebKit's early timer
// had not reached); item 259 made the timer's firing the hold, guarded by the press's state
// (tile-grid-view.js bindHold). Named in the failure so it is never read as a flake.
const HOLD_STUCK = (s) => (s.stripPress === 'press' ? ' — PAGE BUG (items 258/259): the hold timer fired and the press never became a scrub (tile-grid-view.js bindHold / Gesture.hold)' : '');
const rowPt = (page, id) => page.evaluate((id) => {
  const el = window.splitManager.sidebar.shadowRoot.querySelector(`.window-tab[data-win="${id}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  // A row on another page of the list's grid is clipped away (item 233): not shown.
  const g = el.closest('.tg-scroller')?.getBoundingClientRect();
  if (g && (r.top < g.top - 1 || r.bottom > g.bottom + 1)) return null;
  return { x: Math.round(r.left + Math.min(60, r.width / 2)), y: Math.round(r.top + r.height / 2), h: Math.round(r.height) };
}, id);
const tabPt = (page, i) => page.evaluate((i) => {
  const el = window.splitManager.toolbar.shadowRoot.querySelectorAll('.rtab:not(.spare) .tab')[i];
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, i);
const sbScroller = (page) => page.evaluate(() => {
  const sr = window.splitManager.sidebar.shadowRoot;
  for (let n = sr.querySelector('.window-tab'); n; n = n.parentNode || n.host) {
    if (n.nodeType === 1 && n.scrollHeight - n.clientHeight > 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) { n.setAttribute('data-ttg-scrub-scroller', ''); return { top: n.scrollTop, over: n.scrollHeight - n.clientHeight }; }
  }
  return null;
});
const scrollTop = (page) => page.evaluate(() => {
  const n = window.__scr();
  return n ? n.scrollTop : -1;
});

async function run(name, type) {
  const L = name;
  const browser = await type.launch();
  try {
    const ctx = await browser.newContext({
      httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 382, height: 678 },
      hasTouch: true, isMobile: name === 'chromium',
    });
    await ctx.addInitScript(fakeHost, PROFILE);
    await ctx.addInitScript(fingerInit);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.windows?.length >= 1 && window.splitManager.sidebar && window.splitManager.toolbar, null, { timeout: 30000 });
    const n0 = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.length);
    // A long list: many windows.
    for (let i = 0; i < 24; i++) tmux('new-window', '-d', '-t', 'dev');
    await until(page, (x) => x.nwin >= n0 + 24, { timeout: 20000 });
    const ids = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => w.id));
    check(`${L}: a long windows list (${ids.length} windows)`, ids.length >= 20);
    // Fill the recents strip by visiting windows.
    for (const id of ids.slice(0, 14)) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await until(page, (x) => x.cur === id); }
    const home = (await until(page, any, { still: true })).cur;
    await page.evaluate(() => {
      const m = window.splitManager;
      if (m.sidebar.collapsed) { if (window.tmuxToGoHost) window.tmuxToGoHost.command('toggleSidebar'); else m.sidebar.collapsed = false; }
    });
    await until(page, (x) => !x.collapsed && x.list >= 0, { still: true });
    const sc = await sbScroller(page);
    check(`${L}: the sidebar list scrolls (overflow ${sc?.over})`, !!sc && sc.over > 50, JSON.stringify(sc));

    // ---- sidebar ----
    const others = ids.filter((id) => id !== home);
    // The panel reveals the current window's row when the selection moves (item 218), which
    // scrolls the list: rows are measured where they stand now, from the top, each time.
    const measure = async () => {
      await page.evaluate(() => { const n = window.__scr && window.__scr(); if (n) n.scrollTop = 0; });
      await until(page, (x) => x.list <= 0 && !x.armedWin, { still: true });
      const vis = [];
      for (const id of others) { const p = await rowPt(page, id); if (p && p.y > 80 && p.y < 560) vis.push({ id, p }); }
      return vis.sort((a, b) => a.p.y - b.p.y);
    };
    let [r1, r2, r3, r4] = await measure();
    // A still hold: down, then wait for the row under the finger to be armed (the hold
    // fired), so no move can reach the page before it.
    const hold = async (p, id) => { await page.evaluate(({ x, y }) => window.__down(x, y), p); return until(page, (x) => x.armedWin === id && x.hover === id); };

    // Tap still switches.
    await page.evaluate(({ x, y }) => window.__tap(x, y), r1.p);
    let s = await until(page, (x) => x.cur === r1.id);
    check(`${L}: a tap on a row still switches to it`, s.cur === r1.id, JSON.stringify(s));
    await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), home);
    await until(page, (x) => x.cur === home, { still: true });
    [r1, r2, r3, r4] = await measure();

    // A move before the hold is not a scrub: the list's own scroll (item 251, second pass:
    // the pre-233 list and its TapArm are back, so the touchmove is left to the browser).
    const [q1, q2] = [r2, r3];
    await page.evaluate(({ x, y }) => window.__down(x, y), q1.p);
    const prevEarly = await page.evaluate(({ x, y }) => window.__move(x, y), { x: q1.p.x, y: q1.p.y + 40 });
    await sleep(PAST_HOLD_MS);   // the negative: past every hold time, still nothing armed
    const prevEarly2 = await page.evaluate(({ x, y }) => window.__move(x, y), { x: q1.p.x, y: q1.p.y + 80 });
    await page.evaluate(({ x, y }) => window.__up(x, y), { x: q1.p.x, y: q1.p.y + 80 });
    s = await until(page, any, { still: true });
    check(`${L}: moving before the hold is left to the browser (touchmove not cancelled, nothing armed)`, !prevEarly && !prevEarly2 && !s.armedWin && s.cur === home, JSON.stringify({ prevEarly, prevEarly2, ...s }));

    // The rows on the list's first page now (its rows page, item 233: a switch shows the
    // page of the row you are on; measure() turns back to the top).
    // Hold r1 then slide down across r2, r3, r4 (measure() waits for the list to stand still:
    // a smooth reveal of the row you are on has landed).
    [r1, r2, r3, r4] = await measure();
    const seen = [];
    s = await hold(r1.p, r1.id);
    check(`${L}: a hold on a row arms it and previews its window`, s.armedWin === r1.id && s.hover === r1.id, JSON.stringify(s));
    const targets = [r2, r3, r4];
    let allPrevented = true;
    for (const t of targets) {
      const steps = 4;
      const from = seen.length ? targets[seen.length - 1].p : r1.p;
      for (let i = 1; i <= steps; i++) {
        const pr = await page.evaluate(({ x, y }) => window.__move(x, y), { x: t.p.x, y: from.y + ((t.p.y - from.y) * i) / steps });
        allPrevented = allPrevented && pr;
        await sleep(30);
      }
      s = await until(page, (x) => x.armedWin === t.id && x.hover === t.id && x.armedN === 1);
      seen.push(s);
      check(`${L}: sliding onto the next row hovers it (outline, preview follows)`, s.armedWin === t.id && s.hover === t.id && s.armedN === 1, JSON.stringify(s));
    }
    check(`${L}: the held finger's moves are cancelled (no panning)`, allPrevented);
    const lift = await page.evaluate(({ x, y }) => window.__up(x, y), r4.p);
    s = await until(page, (x) => !x.armedWin && !x.hover, { still: true });
    check(`${L}: lifting ends the scrub without switching, and the preview is dismissed`, s.cur === home && !s.armedWin && !s.hover, JSON.stringify({ lift, ...s }));

    // Edge auto-scroll: hold on the last visible row, slide to the list's bottom edge.
    const before = await scrollTop(page);
    const lastP = await rowPt(page, r4.id);
    const box = await page.evaluate(() => {
      const n = window.__scr();
      const r = n.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    });
    await hold(lastP, r4.id);
    const edgeY = Math.min(box.bottom - 6, 670);
    for (let i = 1; i <= 6; i++) { await page.evaluate(({ x, y }) => window.__move(x, y), { x: lastP.x, y: lastP.y + ((edgeY - lastP.y) * i) / 6 }); await sleep(30); }
    // The edge step has scrolled the list, the scroll has landed and the row now under the
    // finger is hovered.
    s = await until(page, (x) => x.list > before + 20 && !!x.armedWin && x.armedWin !== r4.id, { still: true });
    const mid = await scrollTop(page);
    // Entering the list's edge zone scrolls it on by its visible height less a row, once per
    // entry (tap-arm.js listEdgeStep, no timer), and the row now under the finger is hovered.
    check(`${L}: holding near the bottom edge scrolls the list on (${before} -> ${mid}) and hovers rows beyond`, mid > before + 20 && !!s.armedWin && s.armedWin !== r4.id, JSON.stringify(s));
    await page.evaluate(({ x, y }) => window.__up(x, y), { x: lastP.x, y: edgeY });
    s = await until(page, (x) => !x.armedWin, { still: true });
    check(`${L}: lifting after an edge scroll switches nothing`, s.cur === home && !s.armedWin, JSON.stringify(s));

    // Real touches on Chromium: a quick drag still scrolls, a tap still switches.
    if (name === 'chromium') {
      const cdp = await ctx.newCDPSession(page);
      await page.evaluate(() => { window.__scr().scrollTop = 0; });
      await until(page, (x) => x.list === 0, { still: true });
      const a = await rowPt(page, ids.filter((x) => x !== home)[3]);
      // A quick drag is speed by definition (a paged list reads it as a flick): the moves and
      // the lift go out as one burst, in order, so a loaded machine's round trips cannot slow
      // it into a look (paced 16 ms apart, it once arrived too slowly to be a flick: 0 -> 0).
      const burst = [cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y }] })];
      for (let i = 1; i <= 10; i++) burst.push(cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x, y: a.y - i * 25 }] }));
      burst.push(cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }));
      await Promise.all(burst);
      // The pan (or the page it turned) has landed: the list stands still.
      s = await until(page, (x) => x.list > 40, { still: true });
      const after = await scrollTop(page);
      check(`${L}: a quick drag (no hold) still scrolls the list (real touches: 0 -> ${after})`, after > 40 && !s.armedWin && s.cur === home, JSON.stringify(s));
      // Real hold + slide.
      await page.evaluate(() => { window.__scr().scrollTop = 0; });
      await until(page, (x) => x.list === 0, { still: true });
      const v2 = [];
      for (const id of others) { const p = await rowPt(page, id); if (p && p.y > 80 && p.y < 560) v2.push({ id, p }); }
      v2.sort((x, y) => x.p.y - y.p.y);
      const [h1, , , h4] = v2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: h1.p.x, y: h1.p.y }] });
      await until(page, (x) => x.armedWin === h1.id);   // the hold fired before any move
      for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: h1.p.x, y: h1.p.y + ((h4.p.y - h1.p.y) * i) / 8 }] }); await sleep(30); }
      s = await until(page, (x) => x.armedWin === h4.id && x.hover === h4.id, { still: true });
      const t2 = await scrollTop(page);
      check(`${L}: real touch hold + slide hovers the row under the finger and does not pan`, s.armedWin === h4.id && s.hover === h4.id && t2 === 0, JSON.stringify({ ...s, t2 }));
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      s = await until(page, (x) => !x.armedWin, { still: true });
      check(`${L}: real touch lift switches nothing`, s.cur === home && !s.armedWin, JSON.stringify(s));
    }

    // ---- recents strip (horizontal) ----
    await page.evaluate(() => { const m = window.splitManager; if (!m.sidebar.collapsed) { if (window.tmuxToGoHost) window.tmuxToGoHost.command('toggleSidebar'); else m.sidebar.collapsed = true; } });
    await until(page, (x) => x.collapsed, { still: true });
    const strip = await page.evaluate(() => {
      const t = window.splitManager.toolbar;
      const tabs = t.shadowRoot.querySelector('.tabs');
      tabs.scrollLeft = 0;
      return { n: t.recent.length, pans: tabs.scrollWidth - tabs.clientWidth > 1, w: tabs.clientWidth };
    });
    check(`${L}: a full recents strip that pans (${strip.n} tabs)`, strip.n >= 5 && strip.pans, JSON.stringify(strip));
    const cur0 = (await state(page)).cur;
    const t0 = await tabPt(page, 0), t1 = await tabPt(page, 1);
    const stepX = Math.max(t1.x - t0.x, 40);
    // A tap on a tab still switches.
    const tapPt = await tabPt(page, 2);
    const keyAt = (i) => page.evaluate((i) => window.splitManager.toolbar.recent[i].id, i);
    const tapId = await keyAt(2);
    await page.evaluate(({ x, y }) => window.__tap(x, y), tapPt);
    s = await until(page, (x) => x.cur === tapId);
    check(`${L}: a tap on a recents tab still switches`, s.cur === tapId, JSON.stringify(s));
    await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), cur0);
    await until(page, (x) => x.cur === cur0, { still: true });
    await page.evaluate(() => { window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft = 0; });
    await until(page, (x) => x.strip === 0, { still: true });
    // Hold tab 1, slide right across 3 tabs.
    const home2 = (await state(page)).cur;
    const ps = [];
    for (let i = 0; i < 5; i++) ps.push(await tabPt(page, i));
    const idsT = [];
    for (let i = 0; i < 5; i++) idsT.push(await keyAt(i));
    // Skip the current window's tab as a target (it may be hovered like any tab, still fine).
    await page.evaluate(({ x, y }) => window.__down(x, y), ps[0]);
    // The strip's press shows the tab's hover at once (the preview's clock); the HOLD is the
    // grid's gesture turning into a scrub: wait for that, not a time.
    s = await until(page, (x) => x.stripPress === 'scrub' && x.tapped === idsT[0]);
    check(`${L}: a hold on a recents tab becomes a scrub and shows its hover`, s.stripPress === 'scrub' && s.tapKey !== '' && s.tapped === idsT[0], JSON.stringify(s) + HOLD_STUCK(s));
    let prevAll = true;
    let from = ps[0];
    for (const k of [1, 2]) {
      // The hovered tab grows its grip and ×, so the next tab's place is read afresh.
      let to = await tabPt(page, k);
      for (let i = 1; i <= 4; i++) {
        to = await tabPt(page, k);
        const pr = await page.evaluate(({ x, y }) => window.__move(x, y), { x: from.x + ((to.x - from.x) * i) / 4, y: to.y });
        prevAll = prevAll && pr;
        await sleep(30);
      }
      from = to;
      const under = await keyAt(k);
      s = await until(page, (x) => x.tapped === under && x.hover === under);
      check(`${L}: sliding onto the next tab hovers it (preview follows)`, s.tapped === under && s.hover === under, JSON.stringify({ ...s, under }));
    }
    check(`${L}: the held finger's moves on the strip are cancelled (no panning)`, prevAll);
    await page.evaluate(({ x, y }) => window.__up(x, y), from);
    s = await until(page, (x) => !x.tapKey && !x.hover, { still: true });
    check(`${L}: lifting the strip scrub switches nothing and dismisses the preview`, s.cur === home2 && !s.tapKey && !s.hover, JSON.stringify(s));
    // Move before the hold on the strip is not cancelled.
    await page.evaluate(({ x, y }) => window.__down(x, y), ps[1]);
    const pe = await page.evaluate(({ x, y }) => window.__move(x, y), { x: ps[1].x - 40, y: ps[1].y });
    await page.evaluate(({ x, y }) => window.__up(x, y), { x: ps[1].x - 40, y: ps[1].y });
    s = await until(page, (x) => !x.stripPress, { still: true });
    check(`${L}: a move before the hold on the strip is left to the browser`, !pe && !s.tapKey && s.cur === home2, JSON.stringify({ pe, ...s }));
    // Edge scroll on the strip.
    const sl0 = await page.evaluate(() => window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft);
    const rEdge = await page.evaluate(() => window.splitManager.toolbar.shadowRoot.querySelector('.tabs').getBoundingClientRect().right);
    await page.evaluate(({ x, y }) => window.__down(x, y), ps[1]);
    // The hold has fired (a scrub) before the finger slides: a move that reaches the strip
    // while the press is still a press is read as a pan (tile-grid.js Gesture.move), which
    // is what the 0 -> 0 failure of item 258 was.
    const held = await until(page, (x) => x.stripPress === 'scrub');
    check(`${L}: a hold near the strip's start becomes a scrub before the slide`, held.stripPress === 'scrub', JSON.stringify(held) + HOLD_STUCK(held));
    for (let i = 1; i <= 6; i++) { await page.evaluate(({ x, y }) => window.__move(x, y), { x: ps[1].x + ((rEdge - 4 - ps[1].x) * i) / 6, y: ps[1].y }); await sleep(30); }
    // The edge step turned a page, the scroll landed, and the tab under the finger is hovered.
    s = await until(page, (x) => x.strip > sl0 + 20 && x.tapKey !== '' && x.tapped !== idsT[1], { still: true });
    const sl1 = await page.evaluate(() => window.splitManager.toolbar.shadowRoot.querySelector('.tabs').scrollLeft);
    check(`${L}: holding near the strip's end turns a page (${sl0} -> ${sl1}) and hovers tabs beyond`, sl1 > sl0 + 20 && s.tapKey !== '' && s.tapped !== idsT[1], JSON.stringify(s));
    await page.evaluate(({ x, y }) => window.__up(x, y), { x: rEdge - 4, y: ps[1].y });
    s = await until(page, (x) => !x.tapKey, { still: true });
    check(`${L}: lifting after the strip's edge scroll switches nothing`, s.cur === home2 && !s.tapKey, JSON.stringify(s));
    check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
    await ctx.close();
  } finally {
    await browser.close();
    for (const w of tmux('list-windows', '-t', 'dev', '-F', '#{window_index}').trim().split('\n').slice(1).reverse()) {
      try { tmux('kill-window', '-t', `dev:${w}`); } catch (_) { /* gone */ }
    }
  }
}

(async () => {
  await run('chromium', chromium);
  await run('webkit', webkit);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();

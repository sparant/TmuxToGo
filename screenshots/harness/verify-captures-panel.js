// Verification driver: the Captures panel keeps the Windows sidebar's rules (worklist item 183).
//
// A fake native host with the iPhone app's closed portrait profile (panelFull: the panel is a
// full-screen picker), 382×678 with touch, and no `view` writer (the hosted, view-driven
// close is the app's `closePanel` intent: test/captures-panel.test.mjs covers it with the
// real view gate).
//   1. Opened on its Captures section (toggleSidebar { section: 'marks' }), full screen.
//   2. One tap on a capture row picks it AND closes the panel, as one tap on a window row
//      does there; the capture is the focused view.
//   3. Opened again, that capture's row is the current one (filled), and the panel offers
//      no "Capture current window now" while a capture is focused; Clear all captures is there.
//   4. A wide screen (no panelFull): a click on a row shows the capture and the panel stays,
//      as a click on a window row does.
//   5. Desktop: a capture of window A shown over a pane now on window B and focused: the
//      capture's row is the current item and no window row is (it used to light B, the window
//      last shown in that pane); focusing the live view again makes B current again.
//
// Run exactly like run.sh does, with DRIVER=verify-captures-panel.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); }
async function until(fn, ms = 10000) {
  const end = Date.now() + ms; let v;
  while (Date.now() < end) { try { v = await fn(); } catch (e) { v = null; } if (v) return v; await sleep(200); }
  return v;
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const FULL = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating', panelFull: true };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const mgr = (page, fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const look = (page) => page.evaluate(() => {
  const n = window.splitManager.sidebar, rr = n.shadowRoot;
  const rows = [...rr.querySelectorAll('.cap-row')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.mark, x: r.left, y: r.top, w: r.width, h: r.height, current: e.classList.contains('current') }; });
  return { open: !n.collapsed, full: n.full, section: n.section, focusedCapture: n.focusedCapture, rows,
    capBtn: rr.querySelector('.capture-btn')?.textContent.trim() ?? null, clear: !!rr.querySelector('.clear-caps-btn') };
});
async function tap(cdp, x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(x), y: Math.round(y) }] });
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function twoCaptures(page) {
  await until(() => mgr(page, (m) => m.focusedUnit?.layout?.activeWindowId), 15000);
  await sleep(1500);
  await mgr(page, (m) => { m.captureHere(); });
  await sleep(600);
  await mgr(page, (m) => { m.captureHere(); });
  return until(() => mgr(page, (m) => (m.captures.length >= 2 && m.captures.every((c) => c.capturedAt) ? m.captures.map((c) => `cap:${c.id}`) : null)));
}

(async () => {
  const browser = await chromium.launch();
  // ---- 1-3: closed portrait, full-screen panel -------------------------------
  {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 382, height: 678 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript(fakeHost, FULL);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
    const cdp = await ctx.newCDPSession(page);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    const caps = await twoCaptures(page);
    check('setup: two captures, closed', !!caps && caps.length >= 2, JSON.stringify(caps));
    await cmd(page, 'toggleSidebar', { section: 'marks' });
    let s = await until(async () => { const v = await look(page); return v.open && v.rows.length >= 2 ? v : null; });
    check('1: the Captures panel opens full screen on its section', !!s && s.full && s.section === 'marks', JSON.stringify(s && { full: s.full, section: s.section }));
    check('1: a live window focused: it offers "Capture current window now" and "Clear all captures"', !!s && s.capBtn === 'Capture current window now' && s.clear, JSON.stringify(s));
    const row = s?.rows.at(-1);
    if (row) await tap(cdp, row.x + 30, row.y + row.h / 2);
    const after = await until(async () => {
      const v = await look(page);
      const f = await mgr(page, (m) => (m.readers.includes(m.focusedView) ? `cap:${m.focusedView.id}` : ''));
      return !v.open && f ? { ...v, focused: f } : null;
    });
    check('2: one tap on a capture picks it and closes the panel, as a window row does', !!after && after.focused === row.id,
      JSON.stringify({ row: row?.id, after }));
    await cmd(page, 'toggleSidebar', { section: 'marks' });
    s = await until(async () => { const v = await look(page); return v.open && v.rows.length ? v : null; });
    const cur = s?.rows.filter((r) => r.current).map((r) => r.id);
    check('3: opened again, the picked capture is the current row', !!s && JSON.stringify(cur) === JSON.stringify([row?.id]) && s.focusedCapture === row?.id, JSON.stringify({ cur, fc: s?.focusedCapture }));
    check('3: no "Capture current window now" while a capture is focused', !!s && s.capBtn === null && s.clear, JSON.stringify(s));
    await page.screenshot({ path: '/src/screenshots/out/captures-panel-full.png' });
    await ctx.close();
  }
  // ---- 4: wide screen, no host -------------------------------------------------
  {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await until(() => mgr(page, (m) => m.focusedUnit?.layout?.activeWindowId), 15000);
    await sleep(1500);
    await mgr(page, (m) => { m.clearCaptures(); m.captureHere(); });
    await until(() => mgr(page, (m) => m.captures.length === 1 && m.captures[0].capturedAt));
    await mgr(page, (m) => { m.sidebar.collapsed = false; });
    const s = await until(async () => { const v = await look(page); return v.open && v.rows.length === 1 ? v : null; });
    await page.mouse.click(s.rows[0].x + 30, s.rows[0].y + s.rows[0].h / 2);
    const after = await until(async () => { const v = await look(page); return v.focusedCapture || (await mgr(page, (m) => m.readers.length)) ? v : null; });
    await sleep(500);
    const v = await look(page);
    check('4: wide, a click shows the capture and the panel stays open, as for a window row', !!after && v.open && !v.full,
      JSON.stringify({ open: v.open, full: v.full }));

    // ---- 5 ----
    const wins = await mgr(page, (m) => m.focusedUnit.layout.windows.map((w) => w.id));
    if (wins.length < 2) await mgr(page, (m) => m.focusedUnit.newWindow?.());
    const ids = await until(() => mgr(page, (m) => { const w = m.focusedUnit.layout.windows.map((x) => x.id); return w.length >= 2 ? w : null; }));
    const sessN = await mgr(page, (m) => m.logicalSession(m.focusedUnit));
    await mgr(page, (m) => m.clearCaptures());
    await mgr(page, (m, a) => m.goToWindow(a.id, a.s), { id: ids[0], s: sessN });
    await until(() => mgr(page, (m, id) => m.focusedUnit.layout.activeWindowId === id, ids[0]));
    await mgr(page, (m) => { m.captureHere(); });
    const capKey = await until(() => mgr(page, (m) => (m.captures.length === 1 && m.captures[0].capturedAt ? `cap:${m.captures[0].id}` : '')));
    await mgr(page, (m, a) => m.goToWindow(a.id, a.s), { id: ids[1], s: sessN });
    await until(() => mgr(page, (m, id) => m.focusedUnit.layout.activeWindowId === id, ids[1]));
    await mgr(page, (m, k) => m.chooseMark(k, { focus: true }), capKey);
    const cur = await until(() => page.evaluate(() => {
      const m = window.splitManager, rr = m.sidebar.shadowRoot;
      if (!m.readers.includes(m.focusedView)) return null;
      return { capCurrent: [...rr.querySelectorAll('.cap-row.current')].map((e) => e.dataset.mark),
        winActive: [...rr.querySelectorAll('.window-tab.active')].map((e) => e.dataset.win) };
    }));
    check('5: desktop, a focused capture is the current row and no window row is lit',
      !!cur && JSON.stringify(cur.capCurrent) === JSON.stringify([capKey]) && cur.winActive.length === 0, JSON.stringify({ cur, capKey, ids }));
    // The live view under a capture: shown again, then focused (focus() on a covered view focuses its capture).
    await mgr(page, (m) => { m.showLiveView(m.units[0]); m.focus(m.units[0]); });
    const back = await until(() => page.evaluate(() => {
      const rr = window.splitManager.sidebar.shadowRoot;
      const a = [...rr.querySelectorAll('.window-tab.active')].map((e) => e.dataset.win);
      return a.length ? { a, cap: rr.querySelectorAll('.cap-row.current').length } : null;
    }));
    check('5: …the live view focused again, its window is current and the capture is not', !!back && back.a.includes(ids[1]) && back.cap === 0, JSON.stringify(back));
    await mgr(page, (m) => m.clearCaptures());
    await ctx.close();
  }
  await browser.close();
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

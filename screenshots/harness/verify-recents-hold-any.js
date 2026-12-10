// Verification driver: a hold on ANY recents tab arms it, whatever its kind (worklist item 299).
//
// The user (2026-12-04, on the phone): "how come services on the recent bar can't be hold
// selected on the phone - that's supposed to bring up the ui which allows to drag it around
// the bar - but more importantly remove it." Cause: the hold arms a tab and the toolbar
// lets the arm go after the next render unless its item is being previewed
// (previewingItem). A service has no preview (its kind ops answer false), so its hold ended at
// once: no grip, no ×. holdStands (view-item.js) now keeps a hold on a kind that does not preview.
//
// Real touches (CDP), hosted phone profile, 700 px wide (the tabs share the strip), a service
// instance tab among three windows' tabs:
//   1. a hold on the service tab arms it: the tab stays armed after the lift, its grip and its
//      × are drawn (a window's hold does the same);
//   2. the grip drags the tab along the strip: its place in the strip changes;
//   3. a tap on its ×: the tab leaves the strip and nothing is armed; the instance itself
//      stays in the instance list (Remove from recents does not close it);
//   4. a hold on a window tab still arms it (the base is the same for every kind).
// BREAK=1 serves view-item.js with holdStands always false for a service: 1-3 must FAIL.
// Run exactly like run.sh does, with DRIVER=verify-recents-hold-any.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', SOCK, ...a], { encoding: 'utf8' });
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
const touch = (cdp, type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: Math.round(p.x), y: Math.round(p.y) }] : [] });
const state = (page, id) => page.evaluate((id) => {
  const m = window.splitManager, tb = m.toolbar, rr = tb.shadowRoot;
  const i = tb.recent.findIndex((w) => w.id === id);
  const rtab = i >= 0 ? rr.querySelectorAll('.tabs .rtab:not(.spare)')[i] : null;
  const R = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }; };
  return {
    ids: tb.recent.map((w) => w.id), idx: i, armed: tb._tapKey || '',
    grip: R(rtab?.querySelector('.ttg-grip')), x: R(rtab?.querySelector('.tap-close')), tab: R(rtab?.querySelector('.tab')),
    stored: m.recentItems.some((e) => e.id === id),
    inst: id.startsWith('svcinst:') ? !!m.services?.instances?.has(id.slice(8)) : null,
  };
}, id);
async function until(fn, ms = 2500) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v.ok) return v; await sleep(40); }
  return v || { ok: false };
}

(async () => {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 700, height: 600 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    if (BREAK) {
      await ctx.route('**/js/view-item.js', async (route) => {
        const res = await route.fetch();
        let body = await res.text();
        const a = 'return !kindTraits(kindOf(item)).previews || !!previewing;';
        if (!body.includes(a)) console.log('BREAK: replacement did not apply');
        body = body.replace(a, 'return !!previewing;');
        await route.fulfill({ response: res, body });
      });
    }
    await ctx.addInitScript(fakeHost, CLOSED);
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
    // A fake launcher with one service: without a launcher the strip hides every service tab.
    await page.route(/\/_launcher\/services(\?|$)/, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify([{ name: 'hbsvc', port: 18191, path: '', url: 'http://127.0.0.1:18191/', frameable: true, alive: true }]),
    }));
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.splitManager?.services?.launcher === true, null, { timeout: 20000 });
    await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.activeWindowId, null, { timeout: 30000 });
    await sleep(1500);
    let wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
    while (wins.length < 3) { tmux('new-window', '-d', '-t', 'dev', '-n', `w${wins.length}`); wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n'); }
    await page.evaluate(() => { const m = window.splitManager; m.clearRecents?.(); m.setRecentsMax(8); });
    await page.evaluate(() => window.tmuxToGoHost?.command('setSetting', { id: 'toolbar.recentMax', value: 8 }));
    await page.evaluate(() => window.tmuxToGoHost?.command('setSetting', { id: 'toolbar.recentPerPage', value: 4 }));
    await sleep(600);
    for (const id of wins.slice(0, 3).reverse()) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(350); }
    // A service instance: a real record when the store takes one, a recents entry either way.
    const SVC = await page.evaluate(() => {
      const m = window.splitManager;
      let inst = null;
      try { inst = m.services?.instances?.create('hbsvc'); } catch (e) { inst = null; }
      const id = `svcinst:${inst ? inst.id : 't299'}`;
      m.recentItems = [...m.recentItems, { kind: 'svcinst', id, session: '', index: '◍', name: inst ? inst.name : 'Notes' }];
      m._refreshToolbar();
      return id;
    });
    await sleep(800);
    await page.evaluate(() => window.splitManager.setRecentsMax(8, 4));
    await sleep(800);
    let s = await state(page, SVC);
    check('setup: the service tab is in the strip', s.idx >= 0 && s.ids.length >= 4, JSON.stringify(s));
    const center = async (id) => {
      await page.evaluate((id) => {
        const tb = window.splitManager.toolbar, rr = tb.shadowRoot, sc = rr.querySelector('.tabs');
        const i = tb.recent.findIndex((w) => w.id === id);
        const el = i >= 0 ? rr.querySelectorAll('.tabs .rtab:not(.spare) .tab')[i] : null;
        if (!el || !sc) return;
        const box = sc.getBoundingClientRect(), r = el.getBoundingClientRect();
        if (r.left < box.left + 70 || r.right > box.right - 70) sc.scrollLeft += (r.left + r.width / 2) - (box.left + box.width / 2);
      }, id);
      await sleep(150);
       const t = (await state(page, id)).tab; return t ? { x: t.x, y: t.y } : null; };
    const hold = async (id, ms = 700) => { const p = await center(id); if (!p) return; await touch(cdp, 'touchStart', p); await sleep(ms); await touch(cdp, 'touchEnd'); };

    // 1. hold arms it and keeps it armed
    await hold(SVC);
    await sleep(500);
    s = await until(async () => { const v = await state(page, SVC); v.ok = v.armed.endsWith(SVC) && !!v.grip && !!v.x; return v; });
    check('1. a hold on a service tab arms it and keeps it armed after the lift', s.armed.endsWith(SVC), JSON.stringify(s));
    check('1. …its grip and × are drawn', !!s.grip && !!s.x, JSON.stringify({ grip: s.grip, x: s.x }));

    // 2. the grip drags it along the strip
    const before = s.idx;
    let gripInfo = '';
    await page.evaluate(() => { const tb = window.splitManager.toolbar; window.__dd = { starts: 0, drops: 0, last: -9 }; const a = tb._onTabDragStart.bind(tb), d = tb._onStripDrop.bind(tb); tb._onTabDragStart = (e, w) => { window.__dd.starts++; return a(e, w); }; tb._onStripDrop = (e) => { window.__dd.drops++; window.__dd.last = tb.dropIndex; return d(e); }; });
    if (s.grip) {
      await sleep(400);
      const g2 = (await state(page, SVC)).grip || s.grip;
      const from = { x: g2.x, y: g2.y };
      gripInfo = ['grip at', JSON.stringify(g2), 'top element:', await page.evaluate((p) => { const e = window.splitManager.toolbar.shadowRoot.elementFromPoint(p.x, p.y); return e ? `${e.tagName}.${e.className}` : 'none'; }, from)].join(' ');
      const first = (await state(page, s.ids[0])).tab;
      await touch(cdp, 'touchStart', from);
      await sleep(60);
      const to = { x: Math.max(30, Math.min(from.x - 150, first ? first.x : 30)), y: from.y };
      for (let i = 1; i <= 16; i++) { await touch(cdp, 'touchMove', { x: from.x + ((to.x - from.x) * i) / 16, y: from.y }); await sleep(20); }
      await sleep(1200);   // still over the drop place, as verify-touch-drag.js does
      await touch(cdp, 'touchEnd');
      await sleep(600);
    }
    s = await state(page, SVC);
    check('2. dragging the grip moves the service tab along the strip', s.idx >= 0 && s.idx < before, `index ${before} -> ${s.idx} ${JSON.stringify(await page.evaluate(() => window.__dd))} ids ${s.ids} ${gripInfo}`);

    // 3. hold again (if the drag let it go), then × removes the tab only
    if (!s.armed.endsWith(SVC)) { await hold(SVC); await sleep(500); s = await state(page, SVC); }
    if (s.x) await (async () => { await touch(cdp, 'touchStart', s.x); await sleep(60); await touch(cdp, 'touchEnd'); })();
    await sleep(600);
    const after = await state(page, SVC);
    check('3. a tap on × takes the service tab off the strip', after.idx === -1 && !after.stored && !after.armed, JSON.stringify(after));
    check('3. …and the instance itself is not closed', after.inst !== false, `instance present: ${after.inst}`);

    // 4. a window tab: same hold
    const win = (await page.evaluate(() => window.splitManager.toolbar.recent.filter((t) => t.id !== window.splitManager.focusedUnit?.layout?.activeWindowId).map((t) => t.id)))[0];
    if (win) {
      await hold(win); await sleep(500);
      const ws = await until(async () => { const v = await state(page, win); v.ok = v.armed.endsWith(win) && !!v.grip && !!v.x; return v; });
      check('4. a hold on a window tab arms it with grip and × (the same base)', ws.armed.endsWith(win) && !!ws.grip && !!ws.x, JSON.stringify(ws));
    } else check('4. a hold on a window tab arms it', false, 'no other window tab ');
    await ctx.close();
  } catch (e) {
    check('driver ran to the end', false, String((e && e.stack) || e));
  }
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

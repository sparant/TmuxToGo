// Verification driver: touch double tap = desktop double-click (resources/js/double-tap.js),
// user decision 2026-11-18. Touch emulation (hasTouch, isMobile), Chromium AND WebKit.
// Chromium takes real touches (CDP Input.dispatchTouchEvent); Playwright's WebKit cannot
// inject a finger, so its taps are the page's own touch handlers driven with touch events
// built in the page (hold-touch.js, ms below HOLD_MS is a tap).
//   1. windows sidebar: a single tap on a row still switches to its window at once and
//      opens no rename; a double tap on another row switches (first tap) and opens the
//      rename field holding the window's name;
//   2. a single tap on a session tab opens no rename and leaves its collapse state; a
//      double tap opens the session rename field, the collapse state as it was;
//   3. a double tap on the divider between two split views shares their space evenly;
//   4. a double tap on the pinned bar's resize grip resets the bar to its default size;
//   5. two taps too far apart in time, or on two different rows, rename nothing.
// Run exactly like run.sh does, with DRIVER=verify-double-tap.js.
const pw = require('playwright');
const { holdAt } = require('./hold-touch');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 800000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// A finger: one tap (down, 60 ms, up).
async function tapC(cdp, p) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function part(pwEngine, name) {
  const L = name;
  let browser;
  try { browser = await pw[pwEngine].launch(); } catch (e) {
    check(`${L}: engine available`, false, String(e.message).split('\n')[0]);
    return;
  }
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1000, height: 760 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = pwEngine === 'chromium' ? await ctx.newCDPSession(page) : null;
  const tap = (p) => (cdp ? tapC(cdp, p) : holdAt(page, p.x, p.y, 60));
  const dbl = async (p, gap = 90) => { await tap(p); await sleep(gap); await tap(p); };
  const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await mgr((m) => m.goToWindow(m.focusedUnit.layout.windows[0].id, 'dev'));
  await sleep(1000);

  // ---- 1 + 2. the windows sidebar --------------------------------------------------
  const openSidebar = async () => { await mgr((m) => { m.sidebar.collapsed = false; }); await sleep(800); };
  await openSidebar();
  const wins = await mgr((m) => m.focusedUnit.layout.windows.map((w) => w.id));
  const home = await mgr((m) => m.focusedUnit.layout.activeWindowId);
  const [A, B] = wins.filter((id) => id !== home);
  const centre = (sel) => mgr((m, sel2) => {
    const el = m.sidebar.shadowRoot.querySelector(sel2);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(40, r.width / 3)), y: Math.round(r.top + r.height / 2) };
  }, sel);
  const side = () => mgr((m) => {
    const sr = m.sidebar.shadowRoot;
    const inp = sr.querySelector('.window-edit');
    const sinp = sr.querySelector('.session-edit');
    return { cur: m.focusedUnit.layout.activeWindowId, editing: m.sidebar.editingWindow || '', field: inp ? inp.value : null,
      sess: m.sidebar.editingSession || '', sfield: sinp ? sinp.value : null, open: !m.sidebar.collapsed };
  });
  const row = (id) => `.window-tab[data-win="${id}"]`;
  const cancelEdit = async () => { await page.keyboard.press('Escape'); await sleep(300); await mgr((m) => { m.sidebar.editingWindow = ''; m.sidebar.editingSession = ''; }); await sleep(300); };

  let p = await centre(row(A));
  await tap(p);
  await sleep(500);
  let s = await side();
  check(`${L}: a single tap on a row switches at once and opens no rename`, s.cur === A && !s.editing && s.field === null, JSON.stringify(s));

  await openSidebar();
  p = await centre(row(B));
  const bname = await mgr((m, id) => m.focusedUnit.layout.windows.find((w) => w.id === id).name || '', B);
  await dbl(p);
  await sleep(600);
  s = await side();
  check(`${L}: a double tap on a row switches to it and opens the rename field with its name`, s.cur === B && s.editing === B && s.field === bname, JSON.stringify(s) + ' name=' + bname);
  await cancelEdit();

  await openSidebar();
  p = await centre(row(A));
  await tap(p);
  await sleep(500);
  p = await centre(row(B));
  await tap(p);
  await sleep(500);
  s = await side();
  check(`${L}: taps on two different rows rename nothing`, !s.editing && s.field === null && s.cur === B, JSON.stringify(s));
  await openSidebar();
  p = await centre(row(A));
  await tap(p);
  await sleep(450);
  await tap(p);
  await sleep(500);
  s = await side();
  check(`${L}: two taps 450 ms apart rename nothing`, !s.editing && s.field === null, JSON.stringify(s));

  // Session row.
  await openSidebar();
  const sname = await mgr((m) => m.sidebar.layout.sessionBase || m.sidebar.layout.sessionName);
  const srow = `.session-tab[data-sname="${sname}"]`;
  const coll0 = await mgr((m, n) => m.sidebar._isCollapsed(n), sname);
  p = await centre(srow);
  await tap(p);
  await sleep(500);
  s = await side();
  let coll1 = await mgr((m, n) => m.sidebar._isCollapsed(n), sname);
  check(`${L}: a single tap on a session row opens no rename and leaves its collapse state`, !s.sess && s.sfield === null && coll1 === coll0, `${coll0} -> ${coll1} ${JSON.stringify(s)}`);
  await openSidebar();
  p = await centre(srow);
  await dbl(p);
  await sleep(600);
  s = await side();
  coll1 = await mgr((m, n) => m.sidebar._isCollapsed(n), sname);
  check(`${L}: a double tap on a session row opens the session rename field, collapse state as before`, s.sess === sname && s.sfield === sname && coll1 === coll0, `${coll0} -> ${coll1} ${JSON.stringify(s)}`);
  await cancelEdit();
  await mgr((m) => { m.sidebar.collapsed = true; });
  await sleep(600);

  // ---- 3. the divider -------------------------------------------------------------
  await mgr((m) => { m.splitAdd(); });
  await sleep(3500);
  const dv = () => mgr(() => {
    const d = document.querySelector('#app .divider');
    if (!d) return null;
    const r = d.getBoundingClientRect();
    const kids = [...d.parentElement.children].filter((c) => !c.classList.contains('divider')).map((c) => Math.round(c.getBoundingClientRect().width));
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), kids, ts: getComputedStyle(d).touchAction };
  });
  let d = await dv();
  check(`${L}: a split shows a divider (touch-action none)`, !!d && d.ts === 'none', JSON.stringify(d));
  if (d) {
    await page.mouse.move(d.x, d.y);
    await page.mouse.down();
    await page.mouse.move(d.x + 200, d.y, { steps: 8 });
    await page.mouse.up();
    await sleep(600);
    d = await dv();
    const uneven = Math.abs(d.kids[0] - d.kids[1]);
    check(`${L}: setup: the views are uneven`, uneven > 100, JSON.stringify(d.kids));
    await tap({ x: d.x, y: d.y });
    await sleep(500);
    const d1 = await dv();
    check(`${L}: a single tap on the divider changes nothing`, JSON.stringify(d1.kids) === JSON.stringify(d.kids), JSON.stringify(d1.kids));
    await dbl({ x: d.x, y: d.y });
    await sleep(700);
    const d2 = await dv();
    check(`${L}: a double tap on the divider shares the space evenly`, Math.abs(d2.kids[0] - d2.kids[1]) <= 6, JSON.stringify(d.kids) + ' -> ' + JSON.stringify(d2.kids));
  }
  await mgr((m) => m.closeFocused());
  await sleep(1500);

  // ---- 4. the pinned bar's grip ---------------------------------------------------
  await mgr((m) => {
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    m.pip.setHidden(false);
    m.pip.setEdge('bottom');
  });
  await sleep(800);
  await page.keyboard.press('Control+Alt+i');
  await sleep(1500);
  const grip = () => page.evaluate(() => {
    const el = document.querySelector('tmuxtogo-pip');
    const g = el.shadowRoot.querySelector('.bar .grip');
    const bar = el.shadowRoot.querySelector('.bar').getBoundingClientRect();
    if (!g) return null;
    const r = g.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), h: Math.round(bar.height) };
  });
  let g = await grip();
  check(`${L}: the pinned bar shows its grip at the default size`, !!g && g.h === 200, JSON.stringify(g));
  if (g) {
    await page.mouse.move(g.x, g.y);
    await page.mouse.down();
    await page.mouse.move(g.x, g.y - 120, { steps: 8 });
    await page.mouse.up();
    await sleep(700);
    g = await grip();
    check(`${L}: setup: the bar is resized`, g.h === 320, JSON.stringify(g));
    await tap({ x: g.x, y: g.y });
    await sleep(500);
    check(`${L}: a single tap on the grip keeps the size`, (await grip()).h === 320);
    await dbl({ x: g.x, y: g.y });
    await sleep(800);
    const g2 = await grip();
    check(`${L}: a double tap on the grip resets the bar to its default size`, g2 && g2.h === 200, JSON.stringify(g2));
  }
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
  await browser.close();
}

(async () => {
  try {
    await part('chromium', 'Chromium');
    await part('webkit', 'WebKit');
  } catch (e) {
    check('driver ran to the end', false, String((e && e.stack) || e));
  }
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

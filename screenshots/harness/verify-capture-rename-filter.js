// Verification driver: the Captures panel's rename and type-to-filter (worklist item 187),
// the Windows sidebar's own (item 152's rename field; sidebar.js _typeahead).
//
// Part A — a fake native host, the side-by-side book pose (the panel region on the right),
// touch, the keyboard's height known (fieldKeyboard 300), the panel on its Captures (showPanel
// 'marks'), fourteen captures:
//   1. A double tap on the last capture row opens the name field, and at the moment it takes
//      focus the field is above where the keyboard will be (as the window rename's is). The
//      list is scrolled to its end: the first tap focuses the capture, which hides "Capture
//      current window now"; without its room kept (sidebar-copy.js captureSlot) the rows slid
//      down under the finger and the second tap landed on the row above.
//   2. Typing a name and Enter: the row shows the name (the time moves to its second line);
//      it is kept in the common state under the capture's tmux buffer.
//   3. The name labels the capture everywhere: its Exposé tile, its Last used tile and its
//      view's info bar.
//   4. Type-to-filter in the panel: printable keys narrow the rows to the matches and show
//      the filter chip; a key that would match nothing is dropped; ⌫ rubs out; Esc clears.
// Part B — desktop, a fresh page (a reload): the restored capture still has its name; a
//   double-click on its row, the name emptied and Enter: the default label is back and the
//   name is gone from the common state. Clearing the captures leaves no names behind.
//
// Run exactly like run.sh does, with DRIVER=verify-capture-rename-filter.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); }
async function until(fn, ms = 10000) {
  const end = Date.now() + ms; let v;
  while (Date.now() < end) { try { v = await fn(); } catch (e) { v = null; } if (v) return v; await sleep(100); }
  return v;
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 400000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const VP = { width: 1100, height: 720 };
const KB = 300;
const KB_TOP = VP.height - KB;
const BOOK = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, toolbarPlace: 'terminals',
  panelRegion: { x: 560, y: 0, width: 540, height: 720 }, hinge: { x: 550, y: 0, width: 10, height: 720 }, fieldKeyboard: KB };
const NAME = 'deploy check';

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const mgr = (page, fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const rows = (page) => page.evaluate(() => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.cap-row')].map((e) => {
  const r = e.getBoundingClientRect();
  return { id: e.dataset.mark, text: e.querySelector('.btext')?.textContent.replace(/\s+/g, ' ').trim(), meta: e.querySelector('.bmeta')?.textContent.trim(),
    x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2), bottom: r.bottom };
}));
const chip = (page) => page.evaluate(() => window.splitManager.sidebar.shadowRoot.querySelector('.cap-filter .fc-text')?.textContent ?? null);
const names = (page) => page.evaluate(() => window.__ttgCommonNames?.() ?? null);
async function doubleTap(cdp, p) {
  for (let k = 0; k < 2; k++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
    await sleep(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    if (!k) await sleep(90);
  }
}
// The common state's capture names, read through the module the page itself loaded.
const exposeNames = async (page) => page.evaluate(async () => {
  const { commonStore } = await import(TTG_ASSETS + 'js/state-store.js');
  window.__ttgCommonNames = () => JSON.parse(JSON.stringify(commonStore.section('captureNames')));
});

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  let named = null;   // { key, buffer }
  // ---- Part A: hosted, book pose ---------------------------------------------------------
  {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: VP, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await ctx.addInitScript(fakeHost, BOOK);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    const cdp = await ctx.newCDPSession(page);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await until(() => mgr(page, (m) => m.focusedUnit?.layout?.activeWindowId), 15000);
    await exposeNames(page);
    await mgr(page, (m) => m.clearCaptures());
    for (let i = 0; i < 14; i++) { await mgr(page, (m) => { m.captureHere(); }); await sleep(120); }
    const n = await until(() => mgr(page, (m) => (m.captures.length >= 14 && m.captures.every((c) => c.capturedAt) ? m.captures.length : 0)), 30000);
    check('A setup: fourteen captures', n >= 14, String(n));
    await cmd(page, 'showPanel', 'marks');
    let rs = await until(async () => { const r = await rows(page); return r.length >= 14 ? r : null; });
    // The last row low in the list: scrolled so it sits at the bottom of the panel's box.
    await page.evaluate(() => {
      const sb = window.splitManager.sidebar, sr = sb.shadowRoot;
      const all = [...sr.querySelectorAll('.cap-row')];
      sb.scrollTop = sb.scrollHeight;
      window.__atFocus = null;
      sr.addEventListener('focusin', (e) => {
        if (!e.target.classList?.contains('cap-edit')) return;
        const q = e.target.getBoundingClientRect();
        window.__atFocus = { top: q.top, bottom: q.bottom };
      });
      return all.length;
    });
    rs = await rows(page);
    const last = rs.at(-1);
    await doubleTap(cdp, last);
    const at = await until(() => page.evaluate(() => window.__atFocus));
    const field = await until(() => page.evaluate(() => {
      const sr = window.splitManager.sidebar.shadowRoot, i = sr.querySelector('.cap-edit');
      return i && sr.activeElement === i ? { focused: true, value: i.value } : null;
    }));
    check('1: a double tap on a capture row opens its name field, focused', !!field && field.focused, JSON.stringify({ field, last }));
    check('1: at focus the field is above where the keyboard will be', !!at && at.bottom <= KB_TOP, JSON.stringify({ at, rowBottom: last?.bottom, kbTop: KB_TOP }));
    await page.keyboard.type(NAME);
    await page.keyboard.press('Enter');
    const row = await until(async () => (await rows(page)).find((r) => r.id === last.id && r.text.includes(NAME)));
    check('2: the row shows the name, the time on its second line', !!row && /^captured /.test(row.meta || ''), JSON.stringify(row));
    const buffer = await mgr(page, (m, k) => m._captureByKey(k)?.bufferName, last.id);
    const store = await until(async () => { const s = await names(page); return s && s[buffer] === NAME ? s : null; });
    check('2: the name is kept with the capture (common state, by its tmux buffer)', !!store, JSON.stringify({ buffer, store }));
    named = { key: last.id, buffer };

    // 3: its labels.
    const lu = await mgr(page, (m, k) => m._lastUsedCapture(k)?.name, last.id);
    check('3: the Last used tile is named by it', typeof lu === 'string' && lu.startsWith(`${NAME} · `) && !lu.includes('Capture of'), lu);
    const ex = await mgr(page, (m, k) => m.exposeItems().find((e) => e.item.id === k)?.name, last.id);
    check('3: the Exposé tile is named by it', ex === NAME, String(ex));
    await mgr(page, (m, k) => m.chooseMark(k, { focus: true }), last.id);
    const head = await until(() => page.evaluate((k) => {
      const m = window.splitManager, r = m._captureByKey(k);
      const t = r?.head?.shadowRoot?.querySelector('.cap-name')?.textContent;
      return t ? { name: t, stamp: r.head.shadowRoot.querySelector('.stamp')?.textContent } : null;
    }, last.id));
    check('3: the capture view\'s info bar shows it, before the time', !!head && head.name === NAME && /^Captured/.test(head.stamp || ''), JSON.stringify(head));

    // 4: type-to-filter.
    await cmd(page, 'showPanel', 'marks');
    await until(async () => (await rows(page)).length >= 14);
    await page.evaluate(() => window.splitManager.sidebar.focusPanel());
    await sleep(200);
    await page.keyboard.type('deplo');
    let f = await until(async () => { const r = await rows(page); const c = await chip(page); return c === 'deplo' && r.length === 1 ? { r, c } : null; });
    check('4: typing narrows the list to the match and shows the filter chip', !!f && f.r[0].id === last.id, JSON.stringify(f || { rows: (await rows(page)).length, chip: await chip(page) }));
    await page.keyboard.press('q');
    await sleep(200);
    check('4: a key that would match nothing is dropped', (await chip(page)) === 'deplo' && (await rows(page)).length === 1, String(await chip(page)));
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    check('4: ⌫ rubs out the phrase, not a capture', (await chip(page)) === 'dep' && (await mgr(page, (m) => m.captures.length)) >= 14, String(await chip(page)));
    await page.keyboard.press('Escape');
    f = await until(async () => { const r = await rows(page); return (await chip(page)) === null && r.length >= 14 ? r.length : 0; });
    const open = await page.evaluate(() => !window.splitManager.sidebar.collapsed);
    check('4: Esc clears the filter (every row back) and the panel stays', !!f && open, JSON.stringify({ f, open }));
    await page.screenshot({ path: '/src/screenshots/verify/capture-rename-filter-A.png' });
    await ctx.close();
  }

  // ---- Part B: desktop, a fresh page -----------------------------------------------------
  {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await until(() => mgr(page, (m) => m.focusedUnit?.layout?.activeWindowId), 15000);
    await exposeNames(page);
    const key = await until(() => mgr(page, (m, b) => { const r = m.captures.find((c) => c.bufferName === b && (c.capturedAt || c.rowCount || c._restoreAt)); return r ? `cap:${r.id}` : ''; }, named?.buffer), 30000);
    await mgr(page, (m) => { m.sidebar.collapsed = false; });
    let row = await until(async () => (await rows(page)).find((r) => r.id === key));
    check('B: after a reload the restored capture keeps its name', !!row && row.text.includes(NAME), JSON.stringify(row));
    if (row) await page.mouse.dblclick(row.x, row.y);
    const ed = await until(() => page.evaluate(() => {
      const sr = window.splitManager.sidebar.shadowRoot, i = sr.querySelector('.cap-edit');
      return i && sr.activeElement === i ? i.value : null;
    }));
    check('B: a double-click opens the field with the name', ed === NAME, String(ed));
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    row = await until(async () => (await rows(page)).find((r) => r.id === key && /captured /.test(r.text)));
    const s = await until(async () => { const v = await names(page); return v && !v[named?.buffer] ? v : null; });
    check('B: an empty name restores the default label and forgets the name', !!row && !!s, JSON.stringify({ row, s }));
    await mgr(page, (m) => m.clearCaptures());
    const left = await until(async () => { const v = await names(page); return v && Object.values(v).every((x) => typeof x !== 'string') ? v : null; });
    check('B: clearing the captures leaves no names behind', !!left, JSON.stringify(await names(page)));
    await ctx.close();
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver ran to the end — ' + ((e && e.stack) || e)); process.exit(1); });

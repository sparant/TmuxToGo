// Verification driver (item 251, second pass): the Windows sidebar is its own continuous list
// again, as before item 233 phase 7 (402151c), on the desktop and on the phone.
//
// The user (2026-12-01): "did something change in the desktop version of the windows sidebar? i
// used to see the entire window name and now i see fixed width and ... after that ... it was
// really working fine. i thought we had restored the windows sidebar to be the version we liked."
// Earlier the same day: "windows sidebar worked better with a continuous view", and a swipe on it
// was taken as a hold.
//
// Desktop (1280×800, a mouse, no host):
//   1. the list is the sidebar's own (.window-tabs > .wrow rows, no tile grid: no .tg-host,
//      .tg-cell, .tg-dot or "(cont.)" header);
//   2. a long window name is shown in full at the normal sidebar width: the row's text holds the
//      whole name, and neither the row nor anything in it is clipped (no ellipsis);
//   3. the rows are as wide as the list (one column), not fixed-width cells.
// Touch (a native host's profile; the closed phone's floating sidebar, 382×678, and the book
// pose's panel region, 951×669):
//   4. a vertical swipe that starts on a row scrolls the list at once, quick and slow (the finger
//      resting 150 ms first, under the hold), and hovers, arms, previews or selects nothing,
//      during the swipe or after;
//   5. a still hold on a row still hovers it (armed), and its lift selects nothing;
//   6. a tap on a row still switches to it.
// BREAK=grid serves sidebar.js with every row clipped to a fixed 240 px cell and an ellipsis (what
// 402151c drew) and with touch-action none on the rows (the wave 12 list took every move): checks
// 2, 3 and 4 must fail.
//
// Run exactly like run.sh does, with DRIVER=verify-sidebar-list.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const LONG = 'claude-editors-refactor-the-websocket-reconnect-path';
const N = 24;

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const BASE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating' };
const BOOK = { ...BASE, sidebar: undefined, toolbarPlace: 'panel', panelRegion: { x: 487, y: 0, width: 464, height: 669 }, hinge: { x: 467, y: 0, width: 20, height: 669 } };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

// A session of many windows, one with a long name, made once.
function stage() {
  try { tmux('kill-session', '-t', 'claude-editors'); } catch { /* none yet */ }
  tmux('new-session', '-d', '-s', 'claude-editors', '-n', LONG, '-x', '200', '-y', '50');
  for (let i = 1; i < N; i++) tmux('new-window', '-d', '-t', 'claude-editors:', '-n', `ed-${String(i).padStart(2, '0')}`);
}

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, deviceScaleFactor: 1, ...opts });
  if (BREAK === 'grid') {
    // What 402151c drew: fixed-width cells, names cut with an ellipsis; and the wave 12 list's
    // touch-action none (every move the list's own). Added to the sidebar's own styles.
    await ctx.route('**/js/components/sidebar.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = '.window-tab, .session-tab { touch-action: manipulation; }';
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.split(a).join(a + ' .wrow:not(.plus-row) { width: 240px !important; max-width: 240px !important; overflow: hidden !important; }'
        + ' .window-tab { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; touch-action: none !important; }'
        + ' .window-tabs { touch-action: none !important; }');
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

async function toSession(page) {
  // Focus a window of claude-editors (its second), so the session view lists that session.
  const id = tmux('display-message', '-p', '-t', 'claude-editors:1', '#{window_id}').trim();
  await page.evaluate((id) => window.splitManager.goToWindow(id, 'claude-editors'), id);
  await sleep(1500);
  return id;
}

const desk = (page) => page.evaluate((LONG) => {
  const sb = window.splitManager.sidebar, sr = sb.shadowRoot;
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  const tab = [...sr.querySelectorAll('.window-tab[data-win]')].find((t) => t.textContent.includes('claude-editors-'));
  const clipped = [];
  if (tab) {
    for (const e of [tab, ...tab.querySelectorAll('*'), tab.parentElement]) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || e.classList.contains('kill') || e.classList.contains('row-more')) continue;
      if (e.scrollWidth > e.clientWidth + 1 && cs.overflowX !== 'visible') clipped.push(`${e.className || e.tagName} ${e.scrollWidth}>${e.clientWidth}`);
      if (cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1) clipped.push(`${e.className || e.tagName} ellipsis`);
    }
  }
  const list = sr.querySelector('.window-tabs');
  const rows = [...sr.querySelectorAll('.window-tabs > .wrow:not(.plus-row)')];
  return {
    open: !sb.collapsed,
    width: Math.round(sb.getBoundingClientRect().width),
    grid: sr.querySelectorAll('.tg-host, .tg-cell, .tg-dot').length,
    cont: [...sr.querySelectorAll('*')].filter((e) => e.classList.contains('tg-cont') || (/\(cont\.\)/.test(e.textContent) && !e.children.length)).length,
    rows: rows.length,
    text: tab ? tab.textContent.replace(/\s+/g, ' ').trim() : null,
    full: !!tab && tab.textContent.includes(LONG),
    clipped,
    list: list ? R(list.getBoundingClientRect()) : null,
    rowW: rows.slice(0, 4).map((r) => Math.round(r.getBoundingClientRect().width)),
    tabBox: tab ? R(tab.getBoundingClientRect()) : null,
  };
}, LONG);

async function desktop(browser, errors) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 } }, null, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (sb.collapsed) sb.collapsed = false; if (sb.treeView) sb.toggleTree(); });
  await sleep(600);
  await toSession(page);
  const d = await desk(page);
  check('desktop: the sidebar is open at its normal width', d.open && d.width >= 280 && d.width <= 420, `width ${d.width}`);
  check('desktop: the Windows list is the sidebar\'s own list (no tile grid, no "(cont.)")', d.rows >= N && d.grid === 0 && d.cont === 0, JSON.stringify({ rows: d.rows, grid: d.grid, cont: d.cont }));
  check('desktop: a long window name is shown in full (no ellipsis, nothing clipped)', d.full && d.clipped.length === 0, JSON.stringify({ text: d.text, clipped: d.clipped, tab: d.tabBox }));
  check('desktop: the rows span the list (one column, not fixed-width cells)', !!d.list && d.rowW.length >= 4 && d.rowW.every((w) => w >= d.list.w - 2), JSON.stringify({ list: d.list, rows: d.rowW }));
  await page.screenshot({ path: '/src/screenshots/verify/sidebar-list-desktop.png' });
  await ctx.close();
}

// ---- touch -----------------------------------------------------------------------------------
const look = (page) => page.evaluate(() => {
  const m = window.splitManager, sb = m.sidebar, sr = sb.shadowRoot;
  let col = null;
  for (let n = sr.querySelector('.window-tab[data-win]'); n; n = n.parentNode || n.host) {
    if (n.nodeType === 1 && n.scrollHeight - n.clientHeight > 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) { col = n; break; }
  }
  return {
    cur: m.focusedUnit?.layout?.activeWindowId || '',
    armed: sr.querySelectorAll('.armed').length,
    arming: sb.tapArming?.() || false,
    hover: m.hover?.windowId || '',
    scroll: col ? Math.round(col.scrollTop) : -1,
    max: col ? col.scrollHeight - col.clientHeight : 0,
  };
});
const setScroll = (page, v) => page.evaluate((v) => {
  const sr = window.splitManager.sidebar.shadowRoot;
  for (let n = sr.querySelector('.window-tab[data-win]'); n; n = n.parentNode || n.host) {
    if (n.nodeType === 1 && n.scrollHeight - n.clientHeight > 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) { n.scrollTop = v; return; }
  }
}, v);
// The centre of the k-th fully shown row other than `skip`, in the visible part of the column.
const rowAt = (page, k, skip) => page.evaluate(([k, skip]) => {
  const sr = window.splitManager.sidebar.shadowRoot;
  const vh = innerHeight;
  const rows = [...sr.querySelectorAll('.window-tab[data-win]')].filter((t) => {
    const r = t.getBoundingClientRect();
    return r.width > 0 && r.top >= 60 && r.bottom <= vh - 120 && t.dataset.win !== skip;
  });
  const t = rows[k];
  if (!t) return null;
  const r = t.getBoundingClientRect();
  return { id: t.dataset.win, x: Math.round(r.left + Math.min(60, r.width / 3)), y: Math.round(r.top + r.height / 2) };
}, [k, skip]);

async function touchPart(browser, errors, label, vp, profile, open) {
  const { ctx, page } = await newPage(browser, { viewport: vp, isMobile: true, hasTouch: true }, profile, errors);
  const cdp = await ctx.newCDPSession(page);
  const T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const home = await toSession(page);
  await open(page);
  await sleep(900);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (sb.treeView) sb.toggleTree(); });
  await sleep(500);
  let s = await look(page);
  check(`${label}: the list overflows its column (a swipe has somewhere to go)`, s.max > 200, JSON.stringify(s));

  for (const [pace, rest, steps, stepMs] of [['quick', 30, 8, 16], ['slow', 150, 14, 30]]) {
    await setScroll(page, 0);
    await sleep(400);
    const s0 = await look(page);
    const a = await rowAt(page, 2, home);
    if (!a) { check(`${label}: a row to swipe on (${pace})`, false); continue; }
    const seen = [];
    await T('touchStart', [{ x: a.x, y: a.y }]);
    await sleep(rest);
    for (let i = 1; i <= steps; i++) {
      await T('touchMove', [{ x: a.x + 2, y: a.y - (180 * i) / steps }]);
      await sleep(stepMs);
      if (i === Math.ceil(steps / 2) || i === steps) seen.push(await look(page));
    }
    await T('touchEnd', []);
    await sleep(700);
    const after = await look(page);
    const calm = [...seen, after].every((q) => !q.armed && !q.arming && !q.hover);
    check(`${label}: a ${pace} swipe on a row scrolls the list`, after.scroll > s0.scroll + 40, `scroll ${s0.scroll} → ${after.scroll}`);
    check(`${label}: a ${pace} swipe on a row hovers, arms and selects nothing`, calm && after.cur === home,
      `during ${JSON.stringify(seen)}, after ${JSON.stringify(after)}, home ${home}`);
  }

  // A still hold hovers the row; its lift selects nothing.
  await setScroll(page, 0);
  await sleep(400);
  const h = await rowAt(page, 1, home);
  await T('touchStart', [{ x: h.x, y: h.y }]);
  await sleep(650);
  await T('touchEnd', []);
  await sleep(400);
  s = await look(page);
  check(`${label}: a still hold on a row hovers it (armed) and selects nothing`, s.armed >= 1 && s.cur === home, JSON.stringify(s));
  // A tap elsewhere in the list puts the hover away; then a tap on a row switches to it.
  await T('touchStart', [{ x: h.x, y: h.y }]);
  await sleep(60);
  await T('touchEnd', []);
  await sleep(1200);
  s = await look(page);
  check(`${label}: a tap on the hovered row switches to it`, s.cur === h.id, JSON.stringify({ ...s, want: h.id }));
  await page.screenshot({ path: `/src/screenshots/verify/sidebar-list-${label.replace(/\W+/g, '-')}.png` });
  await ctx.close();
}

(async () => {
  stage();
  const browser = await chromium.launch();
  const errors = [];
  await desktop(browser, errors);
  await touchPart(browser, errors, 'closed phone (floating)', { width: 382, height: 678 }, BASE, async (page) => {
    await page.evaluate(() => { const m = window.splitManager; if (m.sidebar.collapsed) window.tmuxToGoHost.command('toggleSidebar'); });
  });
  await touchPart(browser, errors, 'book (panel region)', { width: 951, height: 669 }, BOOK, async (page) => {
    await page.evaluate(() => window.tmuxToGoHost.command('showPanel', 'sidebar'));
  });
  await browser.close();
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  if (BREAK) console.log(`BREAK=${BREAK}`);
  const fail = results.filter((r) => !r.ok).length;
  console.log(`\nverify-sidebar-list: ${results.length - fail} passed, ${fail} failed (of ${results.length})`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(`FAIL  driver crashed — ${e && e.stack || e}`); process.exit(2); });

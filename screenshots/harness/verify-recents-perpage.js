// Verification driver: the recents strip's two numbers on a phone (worklist item 294).
//
// User (2026-12-04): "I can set to 3 and I see 3 — but there is no way to scroll left and
// right to see the remainder. question is how many to see and how many to have scrollable
// till we hit the end." One setting did both jobs; a panning strip now has "Tabs per page"
// (on screen at once) and "Tabs kept" (how far the pan goes).
//
// A fake native host with the iPhone app's closed-portrait profile (touch, 382×678), twelve
// tmux windows, every one visited:
//   • the defaults on a profile that never set either: 3 per page, 9 kept;
//   • setSetting toolbar.recentPerPage 3 and toolbar.recentMax 9 are accepted;
//   • the strip draws NINE tabs and exactly THREE of them are fully on screen, each a third
//     of the strip wide (they share the width), not nine and not three-and-a-half;
//   • a real one-finger pan turns the pages: each next page shows the next three tabs, the
//     ninth tab is reached, and nothing is drawn past it (the "⋯" is the cell after it);
//   • tabs per page 2 and 5 resize the pages; tabs kept below a page is refused, and
//     raising per page above kept lifts kept;
//   • a plain desktop browser (mouse, no host): the strip fits, has no pages and no
//     "Tabs per page" setting, and "Tabs kept" is its single number.
//
// BREAK=old serves recents-strip.js with a panning strip's cap being recentMax alone and
// the per-page setting gone: the defaults, nine-tab and three-visible checks must fail.
// Run exactly like run.sh does, with DRIVER=verify-recents-perpage.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const CLOSED = { toolbar: 'recents', hostControls: ALL, sidebar: 'floating', hostInput: true, insets: Z, panelRegion: null, hinge: null };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

const CUTS = {
  old: ['**/js/recents-strip.js', [
    ['export function recentsPrefs(section, pans = false) {', 'export function recentsPrefs(section, pans = false) {\n  return { perPage: 0, kept: clampRecentsMax(section && section.recentMax) };'],
    ['  if (pans) return clampKept(max, clampPerPage(perPage));', '  if (pans) return clampRecentsMax(max);'],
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

// The panned strip as drawn: its tabs in order against the scroller's box.
const look = (page) => page.evaluate(() => {
  const m = window.splitManager, tb = m.toolbar, rr = tb.shadowRoot;
  const scroller = rr.querySelector('.tabs-grid .tabs') || rr.querySelector('.tabs');
  const box = scroller.getBoundingClientRect();
  const els = [...rr.querySelectorAll('.rtab:not(.spare)')];
  const rects = els.map((e) => e.getBoundingClientRect());
  const inside = rects.map((r) => r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1);
  return {
    pans: tb.hasAttribute('pans'),
    kept: m.recentsMax, perPage: m.recentsPerPage,
    drawn: els.length,
    ids: tb.recent.map((e) => e.id),
    inside,
    visibleIdx: inside.map((v, i) => (v ? i : -1)).filter((i) => i >= 0),
    widths: rects.map((r) => Math.round(r.width)),
    client: scroller.clientWidth,
    scrollLeft: Math.round(scroller.scrollLeft),
    scrollW: scroller.scrollWidth,
    box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
  };
});

async function touchDrag(cdp, from, to, steps = 12) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }] });
    await sleep(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost.command(n, a), [name, args]);

async function visitAll(page, n) {
  const wins = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => [w.id, window.splitManager.focusedUnit.layout.sessionName]));
  for (const [id, s] of wins.slice(0, n)) {
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [id, s]);
    await sleep(350);
  }
  return wins;
}

async function phoneRun(browser, errors) {
  const label = '382x678';
  const { ctx, page } = await newPage(browser, { viewport: { width: 382, height: 678 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, CLOSED, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.activeWindowId, null, { timeout: 30000 });
  await sleep(2500);
  const have = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.length);
  for (let i = have; i < 12; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `pp-${i}`); } catch (e) { /* ignore */ } }
  await sleep(3000);
  await page.evaluate(() => { window.splitManager.clearRecents(); });
  const d = await look(page);
  check(`${label}: defaults on a profile that set neither — 3 per page, 9 kept`, d.pans && d.perPage === 3 && d.kept === 9, JSON.stringify({ pans: d.pans, perPage: d.perPage, kept: d.kept }));

  const okPer = await cmd(page, 'setSetting', { id: 'toolbar.recentPerPage', value: 3 });
  const okKept = await cmd(page, 'setSetting', { id: 'toolbar.recentMax', value: 9 });
  check(`${label}: setSetting toolbar.recentPerPage 3 and toolbar.recentMax 9 are accepted`, okPer === true && okKept === true, JSON.stringify({ okPer, okKept }));

  await visitAll(page, 12);
  await sleep(1200);
  let L = await look(page);
  check(`${label}: nine tabs are drawn after twelve windows were visited (the rest wait in line)`, L.drawn === 9 && L.ids.length === 9, `drawn=${L.drawn}`);
  check(`${label}: exactly three tabs are fully on screen`, L.visibleIdx.length === 3, `visible=${JSON.stringify(L.visibleIdx)} widths=${L.widths.join('+')} strip=${L.client}`);
  const third = (L.client - 8 - 8) / 3;
  check(`${label}: each is a third of the strip wide`, L.widths.every((w) => Math.abs(w - third) < 8), `widths=${L.widths.join('+')} third=${Math.round(third)}`);
  await page.evaluate(() => { const s = window.splitManager.toolbar.shadowRoot.querySelector('.tabs-grid .tabs'); s.scrollLeft = 0; });
  await sleep(300);
  await page.screenshot({ path: '/src/screenshots/verify/recents-perpage-first.png' });

  // Pan page by page with a finger.
  const cdp = await ctx.newCDPSession(page);
  let seen = new Set((await look(page)).visibleIdx);
  const first = (await look(page));
  const pagesSeen = [first.visibleIdx.join(',')];
  const y = Math.round((first.box.top + first.box.bottom) / 2);
  for (let i = 0; i < 6; i++) {
    const b = await look(page);
    // A slow, short drag (under half a page, no fling): one page per pan.
    const half = Math.round((b.box.right - b.box.left) * 0.4);
    await touchDrag(cdp, { x: Math.round(b.box.right - 20), y }, { x: Math.round(b.box.right - 20 - half), y }, 24);
    await sleep(900);
    const a = await look(page);
    if (a.scrollLeft === b.scrollLeft) break;
    pagesSeen.push(a.visibleIdx.join(','));
    a.visibleIdx.forEach((v) => seen.add(v));
  }
  check(`${label}: panning reveals the next pages and reaches the ninth tab`, seen.has(8) && seen.size === 9 && pagesSeen.length >= 3, `pages=${JSON.stringify(pagesSeen)}`);
  check(`${label}: the first page was tabs 1-3 and the second 4-6`, pagesSeen[0] === '0,1,2' && pagesSeen[1] === '3,4,5', JSON.stringify(pagesSeen));
  const end = await look(page);
  check(`${label}: nothing is drawn past the ninth tab`, end.drawn === 9, `drawn=${end.drawn}`);
  await page.screenshot({ path: '/src/screenshots/verify/recents-perpage-end.png' });

  // The other values.
  const home = () => page.evaluate(() => { window.splitManager.toolbar.shadowRoot.querySelector('.tabs-grid .tabs').scrollLeft = 0; });
  await cmd(page, 'setSetting', { id: 'toolbar.recentPerPage', value: 2 });
  await sleep(800); await home(); await sleep(400);
  L = await look(page);
  check(`${label}: 2 per page — two tabs on screen, still nine kept`, L.drawn === 9 && L.visibleIdx.length === 2 && L.kept === 9, JSON.stringify({ v: L.visibleIdx, drawn: L.drawn }));
  await cmd(page, 'setSetting', { id: 'toolbar.recentPerPage', value: 5 });
  await sleep(800); await home(); await sleep(400);
  L = await look(page);
  check(`${label}: 5 per page — five tabs on screen`, L.visibleIdx.length === 5 && L.drawn === 9, JSON.stringify({ v: L.visibleIdx, drawn: L.drawn }));
  const refused = await cmd(page, 'setSetting', { id: 'toolbar.recentMax', value: 4 });
  check(`${label}: tabs kept below a page (4 < 5) is refused`, refused === false);
  await cmd(page, 'setSetting', { id: 'toolbar.recentMax', value: 5 });
  await cmd(page, 'setSetting', { id: 'toolbar.recentPerPage', value: 8 });
  await sleep(600);
  L = await look(page);
  check(`${label}: per page 8 lifts kept to 8`, L.kept === 8 && L.perPage === 8, JSON.stringify({ k: L.kept, p: L.perPage }));
  await ctx.close();
}

async function desktopRun(browser, errors) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1600, height: 900 } }, null, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.activeWindowId, null, { timeout: 30000 });
  await sleep(3000);
  await visitAll(page, 8);
  await sleep(1000);
  const L = await look(page);
  check('desktop: the strip fits (no pages), no per-page number, the single kept number is the default 5', !L.pans && L.perPage === 0 && L.kept === 5 && L.drawn <= 5 && L.scrollW <= L.client + 1, JSON.stringify({ pans: L.pans, p: L.perPage, k: L.kept, drawn: L.drawn }));
  const has = await page.evaluate(() => {
    const t = window.splitManager.toolbar;
    t.toolsOpen = true;
    return new Promise((r) => setTimeout(r, 400)).then(() => { t.shadowRoot.querySelector('.label')?.click(); return new Promise((r) => setTimeout(r, 400)); }).then(() => [...t.shadowRoot.querySelectorAll('.label-menu .mlabel')].map((e) => e.textContent.trim()));
  });
  check('desktop: the Recent menu shows "Tabs kept" and not "Tabs per page"', has.includes('Tabs kept') && !has.includes('Tabs per page'), JSON.stringify(has));
  await ctx.close();
}

async function main() {
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  await phoneRun(browser, errors);
  await desktopRun(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

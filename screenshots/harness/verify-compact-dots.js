// Verification driver (item 260): the COMPACT PAGE DOTS. The user (2026-12-01): "in expose and
// last used and pinned etc. propped up split view. can we have the area that shows the page we
// are on be smaller? it takes up too much vertical space in a constrained area."
//
// Where a surface's box is short (the shared short-box rule, short-box.js: under 600 px high and
// at least 320 wide, the rule of Exposé's head row, item 249) the dots strip is DOTS_COMPACT_BAND
// (14 px) instead of 36, with smaller dots, and the tiles get the height. Each dot's touch
// target reaches DOTS_REACH (16 px) further, into the pages' edge, so a dot is still a 30 px
// target and a drag started there still pans. Roomy boxes keep today's band.
//
// POSES
//   propped  669×951 touch, the panel region 585×421 under the hinge (verify-expose-headrow.js:
//            the propped split portrait's panel half): compact.
//   roomy    1280×900 touch, the panel region 1280×700: today's 36 px band.
// SURFACES (each in the region): Exposé (showPanel expose), the Work Queue (setWorkQueue),
//   Last used (showPanel lastUsed), Pinned (14 pins, setPreviewShown).
// CHECKS, per surface and pose:
//   • it opens with more than one page, the pages sideways (x);
//   • the strip is 14 px (propped) / 36 px (roomy) thick, data-dots-compact to match;
//   • the tiles' page is the host less that band; propped: forcing today's band on the same
//     instance (settings.dotsCompact = false) gives a page 22 px shorter and no taller tiles;
//   • a tap on the last dot goes to the last page; propped: a tap 10 px above dot 2 (in its
//     reach, over the pages' edge) goes to page 2;
//   • a drag along the dots pans the pages forward (propped: started in the reach above dot 1).
//
// BREAK=nocompact serves tile-grid.js with the compact rule off; BREAK=noreach serves
// tile-grid-view.js with the reach off. Each must make the driver fail.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', '/tmp/wt.sock', ...args], { encoding: 'utf8' });

const CONTROLS = ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'];
const POSES = {
  propped: {
    vp: { width: 669, height: 951 }, compact: true,
    profile: {
      toolbar: 'recents', hostControls: CONTROLS, hostInput: true, toolbarPlace: 'panel', toolbarHidden: true,
      insets: { top: 82, right: 0, bottom: 34, left: 0 },
      panelRegion: { x: 0, y: 496, width: 585, height: 421 }, hinge: { x: 0, y: 455, width: 669, height: 40 },
    },
  },
  roomy: {
    vp: { width: 1280, height: 900 }, compact: false,
    profile: {
      toolbar: 'recents', hostControls: CONTROLS, hostInput: true, insets: { top: 0, right: 0, bottom: 0, left: 0 },
      panelRegion: { x: 0, y: 200, width: 1280, height: 700 }, hinge: { x: 0, y: 190, width: 1280, height: 10 },
    },
  },
};

const SURFACES = [
  { id: 'expose', open: (c) => c('showPanel', 'expose'), close: (c) => c('showPanel', 'none') },
  { id: 'queue', open: (c) => c('setWorkQueue', true), close: (c) => c('setWorkQueue', false) },
  { id: 'lastUsed', open: (c) => c('showPanel', 'lastUsed'), close: (c) => c('showPanel', 'none') },
  { id: 'pinned', pins: 14, open: (c) => c('setPreviewShown', true), close: (c) => c('showPanel', 'none') },
];

const BREAKS = {
  nocompact: ['/js/tile-grid.js', [['  const dotsSmall = fullBand > 0 && dotsCompact(settings, box);', '  const dotsSmall = false;']]],
  noreach: ['/js/tile-grid-view.js', [["content: ''; position: absolute; left: 0; right: 0; bottom: 100%; height: ${DOTS_REACH}px;", "content: ''; position: absolute; left: 0; right: 0; bottom: 100%; height: 0;"]]],
};

async function newPage(browser, pose, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const br = BREAKS[process.env.BREAK];
  if (br) {
    await ctx.route(`**${br[0]}`, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of br[1]) {
        if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a}`);
        body = body.replace(a, b);
      }
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript((profile) => {
    window.__hostMsgs = [];
    window.webkit = { messageHandlers: { webtmuxHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
    window.__webtmuxHostInit = { v: 1, profile };
  }, pose.profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.expose && window.splitManager?.units?.[0]?.layout?.activeWindowId, null, { timeout: 30000 });
  // State, not time: every window of the session is in the layout.
  await page.waitForFunction((n) => (window.splitManager.focusedUnit?.layout?.windows?.length || 0) >= n, WANT_WINDOWS, { timeout: 15000 });
  return { ctx, page, cdp: await ctx.newCDPSession(page) };
}

async function until(fn, ms = 5000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(80); }
  return v;
}

// The surface's grid as drawn: its view, host, scroller and dots.
const read = (page, id) => page.evaluate((id) => {
  const m = window.splitManager;
  const owner = id === 'expose' || id === 'queue' ? m.expose : id === 'lastUsed' ? m.lastUsedPanel : m.pip;
  const view = owner?._view;
  const host = view?.host;
  if (!view || !host || !host.isConnected) return { ok: false };
  const R = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right }; };
  const sc = host.querySelector('.tg-scroller');
  const dots = host.querySelector('.tg-dots');
  const dotEls = [...host.querySelectorAll('.tg-dot')];
  const cells = [...host.querySelectorAll('.tg-cell')].filter((c) => c.dataset.page === String(view.page));
  const open = id === 'queue' ? m.expose.open && m.expose.mode === 'queue' : id === 'expose' ? m.expose.open && m.expose.mode !== 'queue' : true;
  return {
    ok: open && cells.length > 0, axis: view.axis, page: view.page, pages: view.pages.length, extent: view.pageExtent,
    scroll: view.axis === 'x' ? sc.scrollLeft : sc.scrollTop,
    compactAttr: host.hasAttribute('data-dots-compact'), band: view.grid?.dotsBand, tileH: view.grid?.tileH,
    host: R(host), sc: R(sc), strip: dots && dotEls.length ? R(dots) : null,
    dots: dotEls.map((d) => ({ ...R(d), on: d.classList.contains('tg-on') })),
  };
}, id);

// What a client point hits inside the surface's shadow root (through to the grid's elements).
const hitAt = (page, id, x, y) => page.evaluate(([id, x, y]) => {
  const m = window.splitManager;
  const owner = id === 'expose' || id === 'queue' ? m.expose : id === 'lastUsed' ? m.lastUsedPanel : m.pip;
  const root = owner.renderRoot || owner.shadowRoot;
  const el = root.elementFromPoint(x, y);
  const dot = el?.closest?.('.tg-dot');
  return { dot: dot ? Number(dot.dataset.index) : -1, inDots: !!el?.closest?.('.tg-dots'), tag: el ? `${el.tagName}.${el.className}` : null };
}, [id, Math.round(x), Math.round(y)]);

const tap = async (cdp, p) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(p.x), y: Math.round(p.y) }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};

// The grid has settled: its layouts counted (view.layout wrapped once), and no new one, no page
// change and no scroll across reads spanning QUIET_MS. Last used re-lays when its order arrives
// and after a press's reorder hold; the Work Queue on its poll: a re-layout soon after opening
// can put the page back (see HANDOFF-260.md), so the taps wait for a quiet grid.
const QUIET_MS = 1200;
async function quiet(page, id, ms = 8000) {
  const probe = () => page.evaluate((id) => {
    const m = window.splitManager;
    const owner = id === 'expose' || id === 'queue' ? m.expose : id === 'lastUsed' ? m.lastUsedPanel : m.pip;
    const v = owner._view;
    if (!v.__counted) { const f = v.layout.bind(v); v.__n = 0; v.layout = (...a) => { v.__n++; return f(...a); }; v.__counted = true; }
    return `${v.__n}|${v.page}|${Math.round(v.axis === 'x' ? v.scroller.scrollLeft : v.scroller.scrollTop)}`;
  }, id);
  const t0 = Date.now();
  let last = await probe(), since = Date.now();
  while (Date.now() - t0 < ms) {
    await sleep(100);
    const now = await probe();
    if (now !== last) { last = now; since = Date.now(); } else if (Date.now() - since >= QUIET_MS) return true;
  }
  return false;
}

async function surface(page, cdp, poseName, pose, S) {
  const c = (n, a) => page.evaluate(([n, a]) => window.webtmuxHost?.command(n, a), [n, a]);
  const L = `${poseName} ${S.id}`;
  await page.evaluate(([ids]) => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
    for (const id of ids) { const w = l.windows.find((x) => x.id === id); m.pip.addWindow(id, { index: w?.index, name: w?.name, session: l.sessionName }); }
  }, [S.pins ? WINS.slice(1, 1 + S.pins) : []]);
  await S.open(c);
  let r = await until(async () => { const x = await read(page, S.id); return x.ok && x.pages > 1 && x.strip ? x : null; }, 8000) || await read(page, S.id);
  check(`${L}: opens with more than one page, sideways`, r.ok && r.pages > 1 && r.axis === 'x', `ok=${r.ok} pages ${r.pages} axis ${r.axis}`);
  if (!r.ok || !r.strip || r.axis !== 'x') { await S.close(c); return; }
  // Rest on the first page (a surface may open on the page of the current window).
  await page.evaluate((id) => {
    const m = window.splitManager;
    const owner = id === 'expose' || id === 'queue' ? m.expose : id === 'lastUsed' ? m.lastUsedPanel : m.pip;
    owner._view.goPage(0, false);
  }, S.id);
  r = await until(async () => { const x = await read(page, S.id); return x.page === 0 && x.scroll <= 1 ? x : null; }) || await read(page, S.id);

  const want = pose.compact ? 14 : 36;
  check(`${L}: the dots strip is ${want} px (${pose.compact ? 'compact' : 'roomy'})`, Math.abs(r.strip.h - want) <= 1 && r.band === want && r.compactAttr === pose.compact,
    `strip ${Math.round(r.strip.h)} px, band ${r.band}, data-dots-compact=${r.compactAttr}`);
  check(`${L}: the tiles' page is the host less the band`, Math.abs(r.sc.h - (r.host.h - want)) <= 1, `scroller ${Math.round(r.sc.h)} of host ${Math.round(r.host.h)}`);
  if (pose.compact) {
    // The same instance with today's band: the page 22 px shorter, the tiles no taller.
    const before = await page.evaluate((id) => {
      const m = window.splitManager;
      const owner = id === 'expose' || id === 'queue' ? m.expose : id === 'lastUsed' ? m.lastUsedPanel : m.pip;
      const v = owner._view;
      v.settings.dotsCompact = false; v.layout();
      const out = { sc: v.host.querySelector('.tg-scroller').getBoundingClientRect().height, tileH: v.grid.tileH, band: v.grid.dotsBand };
      delete v.settings.dotsCompact; v.layout();
      return out;
    }, S.id);
    check(`${L}: the tiles gained the height (page +${36 - 14} px, tiles no shorter)`, before.band === 36 && Math.abs((r.sc.h - before.sc) - 22) <= 1 && r.tileH >= before.tileH,
      `page ${Math.round(r.sc.h)} vs ${Math.round(before.sc)} px, tile ${r.tileH} vs ${before.tileH} px`);
    r = await until(async () => { const x = await read(page, S.id); return x.band === 14 && x.page === 0 ? x : null; }) || await read(page, S.id);
  }

  // A tap on the last dot: the last page.
  await quiet(page, S.id);
  r = await read(page, S.id);
  const last = r.dots.length - 1;
  const ld = r.dots[last];
  await tap(cdp, { x: ld.x + ld.w / 2, y: ld.y + ld.h / 2 });
  let r2 = await until(async () => { const x = await read(page, S.id); return x.page === last && Math.abs(x.scroll - last * x.extent) <= 2 ? x : null; }) || await read(page, S.id);
  check(`${L}: a tap on the last dot goes to the last page`, r2.page === last && Math.abs(r2.scroll - last * r2.extent) <= 2, `page ${r2.page}/${last}, scroll ${Math.round(r2.scroll)} of ${Math.round(last * r2.extent)}`);

  if (pose.compact) {
    // In the reach: 10 px above dot 2's top (dot 1 when only two pages), over the pages' edge.
    const k = Math.min(2, last);
    const d = r2.dots[k];
    const p = { x: d.x + d.w / 2, y: d.y - 10 };
    const hit = await hitAt(page, S.id, p.x, p.y);
    check(`${L}: 10 px above dot ${k + 1} is that dot's target (over the pages' edge)`, hit.dot === k && p.y < r2.sc.b, JSON.stringify({ hit, y: Math.round(p.y), pagesBottom: Math.round(r2.sc.b) }));
    await tap(cdp, p);
    const r3 = await until(async () => { const x = await read(page, S.id); return x.page === k && Math.abs(x.scroll - k * x.extent) <= 2 ? x : null; }) || await read(page, S.id);
    check(`${L}: a tap there goes to page ${k + 1}`, r3.page === k && Math.abs(r3.scroll - k * r3.extent) <= 2, `page ${r3.page}, scroll ${Math.round(r3.scroll)}`);
  }

  // A drag along the dots pans forward, from the first page.
  await page.evaluate((id) => {
    const m = window.splitManager;
    const owner = id === 'expose' || id === 'queue' ? m.expose : id === 'lastUsed' ? m.lastUsedPanel : m.pip;
    owner._view.goPage(0, false);
  }, S.id);
  r = await until(async () => { const x = await read(page, S.id); return x.page === 0 && x.scroll <= 1 ? x : null; }) || await read(page, S.id);
  await quiet(page, S.id);
  r = await read(page, S.id);
  const s = r.strip;
  // Compact: start in the reach above the last dot; roomy: in the band near its far end.
  const ld2 = r.dots[r.dots.length - 1];
  const start = pose.compact ? { x: ld2.x + ld2.w / 2, y: ld2.y - 8 } : { x: s.x + s.w * 0.8, y: s.y + s.h / 2 };
  const span = Math.max(60, s.w * 0.5);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(start.x), y: Math.round(start.y) }] });
  const steps = 12;
  let moved = false;
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(start.x - (span * i) / steps), y: Math.round(start.y) }] });
    // Each move applied: the scroll changed, or (the first moves, inside the tap slop) not yet.
    const want = i;
    moved = !!(await until(async () => { const x = await read(page, S.id); return want <= 2 || x.scroll > 1 ? x : null; }, 1500)) || moved;
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const r4 = await until(async () => { const x = await read(page, S.id); return x.scroll > x.extent * 0.5 ? x : null; }, 3000) || await read(page, S.id);
  check(`${L}: a drag along the dots pans the pages${pose.compact ? ' (started in the reach)' : ''}`, r4.scroll > r4.extent * 0.5 && r4.page >= 1,
    `scroll ${Math.round(r4.scroll)} (page ${Math.round(r4.extent)} px), page ${r4.page}, start ${Math.round(start.x)},${Math.round(start.y)}`);
  await page.screenshot({ path: `/src/screenshots/verify/compact-dots-${poseName}-${S.id}.png` }).catch(() => {});
  await S.close(c);
  await until(async () => !(await read(page, S.id)).ok || S.id === 'pinned' || S.id === 'lastUsed', 3000);
}

const WANT_WINDOWS = 22;
let WINS = [];

(async () => {
  // Enough windows for several pages on every surface.
  const have = tmux('list-windows', '-t', 'dev').trim().split('\n').length;
  for (let i = have; i < WANT_WINDOWS; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `cd-${i}`); } catch (e) { /* ignore */ } }
  const browser = await chromium.launch();
  const errors = [];
  for (const [poseName, pose] of Object.entries(POSES)) {
    let ctx;
    try {
      const np = await newPage(browser, pose, errors);
      ctx = np.ctx;
      WINS = await np.page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => w.id));
      for (const S of SURFACES) {
        try { await surface(np.page, np.cdp, poseName, pose, S); } catch (e) { check(`${poseName} ${S.id}: driver`, false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
      }
    } catch (e) { check(`${poseName}: driver`, false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
    await ctx?.close();
  }
  await browser.close();
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();

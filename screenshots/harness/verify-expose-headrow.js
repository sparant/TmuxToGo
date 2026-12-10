// Verification driver (item 249): Exposé's HEAD ROW. The user (2026-12-01, the phone in
// propped split portrait, Exposé in the panel half): "The expose doesn't have enough room
// for the windows. Let's make the filter field about half width what it is right now and
// move the session name up on the same row. Also hide the recents bar in this view."
// (The recents bar is the app's: its scene sends `recents: 'hidden'` while Exposé shows
// in the region; here the profile carries what that view applies, toolbarHidden.)
//
// PARTS
//   propped   669×951 touch, Exposé in the 585×421 panel region under the hinge (the propped
//     split portrait's panel half, the controls strip beside it), toolbar row hidden:
//     • the header is ONE row (≤ 40 px) holding the filter field AND the page's session
//       name with its count (same row: centres within 4 px), then the count and options;
//     • the field is about half the room it had: within 25 % of the name's width, and at
//       most 60 % of the row less the count and the options button;
//     • the name is the session of the tiles on the shown page (their cells' section),
//       with that session's window count; no heading band for it is drawn on the page,
//       and the first row of tiles starts at the page's top;
//     • the tiles are taller than with the heading on the page (the same instance laid
//       out with liftHead off);
//     • turning the page brings that page's session (or the same one, "(cont.)");
//     • typing in the field filters (a phrase matching only the `ops` session: the name
//       reads ops).
//   upright   382×678 touch, Exposé over the whole closed phone (tall: the room is there):
//     no head row, the field keeps the row, the heading band is on the page.
//
// BREAK=nolift serves the component with liftHead off; BREAK=nohalf without the head row's
// half widths. Each must make the driver fail. Run like run.sh does,
// DRIVER=verify-expose-headrow.js.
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

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const PROPPED = {
  vp: { width: 669, height: 951 },
  profile: {
    toolbar: 'recents', hostControls: ALL, hostInput: true, toolbarPlace: 'panel', toolbarHidden: true,
    insets: { top: 82, right: 0, bottom: 34, left: 0 },
    panelRegion: { x: 0, y: 496, width: 585, height: 421 }, hinge: { x: 0, y: 455, width: 669, height: 40 },
  },
};
const UPRIGHT = {
  vp: { width: 382, height: 678 },
  profile: { toolbar: 'recents', hostControls: ALL, hostInput: true, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
};

const BREAKS = {
  nolift: ['/js/components/expose-overlay.js', [['      liftHead: this._headRow,', '      liftHead: false,']]],
  nohalf: ['/js/components/expose-overlay.js', [['    .head.compact.headrow .filter-ask { flex: 1 1 0; width: auto; }', '    .head.compact.headrow .filter-ask { flex: 1 1 auto; width: 100%; }'],
    ['      flex: 1 1 0; min-width: 0; overflow: hidden;\n      display: flex;', '      flex: 0 0 auto; min-width: 0; overflow: hidden;\n      display: flex;']]],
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
    window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
    window.__tmuxToGoHostInit = { v: 1, profile };
  }, pose.profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.expose && window.splitManager?.units?.[0]?.layout?.activeWindowId, null, { timeout: 30000 });
  await sleep(1500);
  return { ctx, page };
}

const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
async function until(fn, ms = 4000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(100); }
  return v;
}

// Exposé as drawn: the header row's parts, the shown page's tiles and heading bands.
const read = (page) => page.evaluate(() => {
  const ex = window.splitManager.expose;
  const sr = ex.renderRoot;
  const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) return null; return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right, cy: r.top + r.height / 2 }; };
  const head = sr.querySelector('.head');
  const field = sr.querySelector('.head .filter-field, .head .filter-ask');
  const ph = sr.querySelector('.head .page-head');
  const sc = sr.querySelector('.grid .tg-scroller');
  const box = R(sc);
  const view = ex._view;
  const shown = view ? view.page : 0;
  const cells = [...sr.querySelectorAll('.grid .tg-cell')].filter((c) => c.dataset.page === String(shown));
  const tiles = cells.map((c) => ({ sec: c.dataset.section, ...R(c) })).filter((t) => t.w);
  const bands = [...sr.querySelectorAll('.grid .tg-head')].filter((e) => e.dataset.page === String(shown)).map((e) => ({ sec: e.dataset.section, text: e.textContent.trim(), ...R(e) }));
  return {
    open: ex.open, headrow: !!head?.classList.contains('headrow'), head: R(head), field: R(field),
    count: R(sr.querySelector('.head .count')), opts: R(sr.querySelector('.head .opts')),
    ph: ph ? { ...R(ph), sec: ph.dataset.section, page: ph.dataset.page, name: ph.querySelector('.qname')?.textContent || '', n: ph.querySelector('.qn')?.textContent || '', cont: ph.classList.contains('tg-cont') } : null,
    box, shown, pages: view ? view.pages.length : 0, tiles, bands, tileH: tiles[0]?.h || 0,
    facts: Object.fromEntries([...ex._secByKey].map(([k, f]) => [k, { title: f.title, count: f.count }])),
  };
});

async function propped(browser, errors) {
  const { ctx, page } = await newPage(browser, PROPPED, errors);
  await cmd(page, 'showPanel', 'expose');
  let r = await until(async () => { const x = await read(page); return x.open && x.tiles.length >= 3 && x.ph ? x : null; }, 8000) || await read(page);
  check('propped: Exposé open in the region with tiles', r.open && r.tiles.length >= 3, `tiles ${r.tiles.length}, pages ${r.pages}`);
  check('propped: the head row is drawn', r.headrow && !!r.ph, `headrow=${r.headrow} pageHead=${!!r.ph}`);
  if (!r.ph || !r.field) { await ctx.close(); return; }
  check('propped: one header row (≤ 40 px)', r.head && r.head.h <= 40, `head ${Math.round(r.head?.h)} px`);
  check('propped: the field and the session name on the same row', Math.abs(r.field.cy - r.ph.cy) <= 4 && r.ph.x >= r.field.r - 1,
    `field cy ${Math.round(r.field.cy)} x ${Math.round(r.field.x)}–${Math.round(r.field.r)}, name cy ${Math.round(r.ph.cy)} x ${Math.round(r.ph.x)}`);
  const room = r.head.w - (r.count?.w || 0) - (r.opts?.w || 0);
  check('propped: the field is about half its room (≤ 60 %, within 25 % of the name)', r.field.w <= 0.6 * room && Math.abs(r.field.w - r.ph.w) <= 0.25 * Math.max(r.field.w, r.ph.w),
    `field ${Math.round(r.field.w)} px, name ${Math.round(r.ph.w)} px, room ${Math.round(room)} px`);
  const secs = [...new Set(r.tiles.map((t) => t.sec))];
  const f = r.facts[r.ph.sec] || {};
  check('propped: the name is the session of the first tiles on the page, with its count', r.tiles[0]?.sec === r.ph.sec && r.ph.name === f.title && r.ph.n === String(f.count),
    `name "${r.ph.name}" ${r.ph.n}, first tile ${r.tiles[0]?.sec}, facts ${JSON.stringify(f)}`);
  check('propped: no heading band on the page for the lifted session', !r.bands.some((b) => b.sec === r.ph.sec), `bands ${r.bands.map((b) => b.sec).join(',') || 'none'}, sections ${secs.join(',')}`);
  const top = Math.min(...r.tiles.map((t) => t.y));
  check('propped: the tiles start at the page top', r.box && top - r.box.y <= 12, `first row ${Math.round(top - (r.box?.y || 0))} px under the page top`);
  // The same instance with the heading on the page: shorter tiles.
  const withBand = await page.evaluate(async () => {
    const ex = window.splitManager.expose;
    ex._view.settings.liftHead = false; ex._view.layout();
    const h = ex.renderRoot.querySelector(`.grid .tg-cell[data-page="${ex._view.page}"]`)?.getBoundingClientRect().height || 0;
    ex._view.settings.liftHead = true; ex._view.layout();
    return h;
  });
  check('propped: the tiles are taller than with the heading on the page', r.tileH > withBand + 4, `${Math.round(r.tileH)} px vs ${Math.round(withBand)} px`);
  // The next page.
  if (r.pages > 1) {
    await page.evaluate(() => window.splitManager.expose._view.goPage(1, false));
    const r2 = await until(async () => { const x = await read(page); return x.ph && x.ph.page === '1' ? x : null; }, 3000) || await read(page);
    const f2 = r2.facts[r2.ph?.sec] || {};
    check('propped: page 2 shows its own session in the head row', r2.ph && r2.ph.page === '1' && r2.tiles[0]?.sec === r2.ph.sec && r2.ph.name === f2.title && r2.ph.cont === (r2.ph.sec === r.ph.sec),
      `page ${r2.ph?.page}: "${r2.ph?.name}" cont=${r2.ph?.cont}, first tile ${r2.tiles[0]?.sec}`);
    await page.evaluate(() => window.splitManager.expose._view.goPage(0, false));
  } else check('propped: enough windows for a second page', false, `pages ${r.pages}`);
  // Typing filters; the name follows.
  await page.evaluate(() => { const fld = window.splitManager.expose.renderRoot.querySelector('.head .filter-field'); fld.focus(); });
  await page.keyboard.type('ops', { delay: 30 });
  const r3 = await until(async () => { const x = await read(page); return x.ph && x.ph.name === 'ops' ? x : null; }, 3000) || await read(page);
  check('propped: typing filters, the name reads the matching session', r3.ph?.name === 'ops' && r3.tiles.every((t) => t.sec === r3.ph.sec), `name "${r3.ph?.name}", tiles ${r3.tiles.length}`);
  await page.screenshot({ path: '/src/screenshots/verify/expose-headrow-propped.png' }).catch(() => {});
  await ctx.close();
}

async function upright(browser, errors) {
  const { ctx, page } = await newPage(browser, UPRIGHT, errors);
  await cmd(page, 'setExpose', true);
  const r = await until(async () => { const x = await read(page); return x.open && x.tiles.length >= 3 ? x : null; }, 8000) || await read(page);
  check('upright: Exposé open full screen with tiles', r.open && r.tiles.length >= 3, `tiles ${r.tiles.length}`);
  check('upright: no head row (a tall box has the room)', !r.headrow && !r.ph, `headrow=${r.headrow}`);
  const room = (r.head?.w || 0) - (r.count?.w || 0) - (r.opts?.w || 0);
  check('upright: the field keeps the row', r.field && r.field.w >= 0.6 * room, `field ${Math.round(r.field?.w || 0)} of ${Math.round(room)} px`);
  check('upright: the heading band is on the page', r.bands.length >= 1, `bands ${r.bands.length}`);
  await cmd(page, 'setExpose', false);
  await ctx.close();
}

(async () => {
  // Enough windows in `dev` for two pages in the region.
  for (let i = 0; i < 10; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `hr-${i}`); } catch (e) { /* ignore */ } }
  await sleep(1500);
  const browser = await chromium.launch();
  const errors = [];
  try { await propped(browser, errors); } catch (e) { check('propped: driver', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
  try { await upright(browser, errors); } catch (e) { check('upright: driver', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
  await browser.close();
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();

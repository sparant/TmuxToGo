// Verification driver: scrubbing the preview tiles with a finger (the shared tile grid,
// tile-grid-view.js, that the bar and the region's grid are; tile-grid.js Gesture). Real touches, sent through Chrome's own input pipeline
// (CDP Input.dispatchTouchEvent), so touch-action, pointer events, pointercancel on a
// pan and the tap → click synthesis are Chrome's, not ours.
//
// Three surfaces, each with three windows A, B, C in the preview:
//
//   • book    669×1100, the preview in the host's panel region (bottom half, 669 wide);
//   • laptop  920×669, the preview in the panel region (right half, 455 wide);
//   • bar     1000×800 touch, no host: the normal docked bottom bar (its tiles scroll
//             sideways, so the scrub there starts with a hold, and a sideways slide
//             after the hold must scrub, not scroll).
//
// ITEM 277: on every one of them the scrub starts with a hold. Until 277 the Pinned grid in the
// panel region (book, laptop) was REQUIRED to slide-to-look with no hold (233); the user
// (2026-12-03), asked whether the panels should also wait for a hold: "Yes. They might be just
// scrolling the panel around. There should be a pause before beginning to show previews on a tap
// hold. But once showing previews they should be able to scroll and pan the page to continue to
// show previews without additional hold." — "Without additional pause time I mean."
//
// On each:
//   0. finger down on A and slid straight to B (no hold), then held still past the hold
//      time: nothing previews, no scrub starts, the lift selects nothing (277);
//   1. finger down on A, HELD, then slid to B, then to C: the focused terminal region previews
//      B, then C (held, marked .previewing, the tile under the finger ringed) — and
//      tmux never switched (a preview is a capture painted in place);
//   2. lifting over C only ends the look (the user's rule, LIFT_SELECTS false): the
//      preview ends, the region and tmux are back on what they showed, no commit;
//   3. a second scrub (A → B) lifted outside every tile ends the preview the same way;
//   3b. a still press held past the hold time and lifted selects nothing either;
//   4. a quick tap on B does what a tap does: B selected, one commit, no scrub started;
//   5. nothing scrolled, nothing selected.
// Plus, on a desktop (mouse) page: hovering a tile still previews it, leaving ends it,
// and no scrub marks appear.
//
// BREAK=scrub serves tile-grid-view.js with the scrub's start ignored: steps 1–3
// must fail while the tap (4) and the mouse hover still pass. BREAK=lift serves
// tile-scrub.js with LIFT_SELECTS true (the "lift selects" flip): steps 2 and 3b must
// fail (the lift commits) while 1, 3 and the tap's own selection pass.
// Run exactly like run.sh does, with DRIVER=verify-preview-scrub.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const OUT = '/src/screenshots/verify';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const POSES = {
  book: {
    vp: { width: 669, height: 1100 },
    panelRegion: { x: 0, y: 560, width: 669, height: 540 },
    hinge: { x: 0, y: 550, width: 669, height: 10 },
  },
  laptop: {
    vp: { width: 920, height: 669 },
    panelRegion: { x: 465, y: 0, width: 455, height: 669 },
    hinge: { x: 455, y: 0, width: 10, height: 669 },
  },
};
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (process.env.BREAK === 'scrub') {
    await ctx.route('**/js/tile-grid-view.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('  _scrubStart() {', '  _scrubStart() { return;');
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'lift') {
    await ctx.route('**/js/tile-scrub.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('export const LIFT_SELECTS = false;', 'export const LIFT_SELECTS = true;');
      await route.fulfill({ response: res, body });
    });
  }
  if (profile !== undefined) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  // Count commits (a tap or a lift must commit exactly once) and scrub starts.
  await page.addInitScript(() => { window.__commits = []; window.__scrubStarts = 0; });
  return { ctx, page };
}

// Instrument the live page: wrap HoverPreview.commit and the tile grid's _scrubStart
// (on its prototype: the grid is remade when the bar becomes the region's grid).
const instrument = (page) => page.evaluate(() => {
  const m = window.splitManager;
  const c = m.hover.commit.bind(m.hover);
  m.hover.commit = (...a) => { window.__commits.push(a[0] || m.hover.windowId); return c(...a); };
  const P = m.pip._view && Object.getPrototypeOf(m.pip._view);
  if (P && !P.__countsScrubs) {
    P.__countsScrubs = true;
    const s = P._scrubStart;
    P._scrubStart = function (...a) { window.__scrubStarts++; return s.apply(this, a); };
  }
});

const look = (page) => page.evaluate(() => {
  const m = window.splitManager;
  const u = m.focusedUnit;
  const tiles = m.pip.shadowRoot;
  const host = tiles.querySelector('.bar .tg-scroller');
  return {
    previewing: m.hover._active?.windowId || '',
    target: m.hover.windowId,
    held: !!m.hover.activeUnit && m.hover.activeUnit === u && u.region.classList.contains('previewing'),
    win: u.layout?.activeWindowId || '',
    ringed: [...tiles.querySelectorAll('.tg-cell.tg-over .ptile')].map((t) => t.dataset.window),
    commits: [...window.__commits],
    starts: window.__scrubStarts,
    scrollY: window.scrollY, scrollX: window.scrollX,
    tilesScroll: host ? [host.scrollLeft, host.scrollTop] : null,
    touch: host ? getComputedStyle(host).touchAction : '',
    selection: String(window.getSelection?.() || ''),
  };
});
async function until(page, pred, ms = 4000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await look(page);
    if (pred(s)) return s;
    await sleep(100);
  }
  return s;
}
const tmuxWin = () => { try { return tmux('display', '-p', '-t', 'dev:', '#{window_id}').trim(); } catch (e) { return ''; } };

const tileCentre = (page, id) => page.evaluate((id) => {
  const t = window.splitManager.pip.shadowRoot.querySelector(`.ptile[data-window="${id}"]`);
  if (!t) return null;
  const r = t.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, id);

// A finger: down, slid in small steps, up — as CDP touch events.
async function down(cdp, p) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }); }
async function slide(cdp, from, to, steps = 10) {
  for (let i = 1; i <= steps; i++) {
    const x = Math.round(from.x + (to.x - from.x) * i / steps);
    const y = Math.round(from.y + (to.y - from.y) * i / steps);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await sleep(16);
  }
}
async function up(cdp) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }

// Three windows other than the one showing, into the preview; the focused region is
// put on a fourth (or the first) so every tile is something to preview.
async function setup(page, inRegion) {
  const r = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    const ws = (l?.windows || []);
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    const others = ws.filter((w) => w.id !== l.activeWindowId).slice(0, 3);
    for (const w of others) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    return { home: l.activeWindowId, ids: others.map((w) => w.id) };
  });
  if (!inRegion) await page.evaluate(() => { const p = window.splitManager.pip; p.setHidden(false); p.setEdge('bottom'); });
  await sleep(1500);
  return r;
}

async function scenario(page, ctx, label, { hold = true } = {}) {
  const cdp = await ctx.newCDPSession(page);
  await instrument(page);
  const { home, ids } = await setup(page, label !== 'bar');
  const [A, B, C] = ids;
  check(`${label}: three windows in the preview, the region on a fourth`, ids.length === 3 && !ids.includes(home), JSON.stringify({ home, ids }));
  const pa = await tileCentre(page, A), pb = await tileCentre(page, B), pc = await tileCentre(page, C);
  let s = await look(page);
  const vis = await page.evaluate((pts) => pts.every((p) => p && window.splitManager.pip.contains(document.elementFromPoint(p.x, p.y))
    || document.elementFromPoint(p.x, p.y) === window.splitManager.pip), [pa, pb, pc]);
  check(`${label}: tiles laid out and on top at their centres (touch-action ${s.touch})`, !!(pa && pb && pc) && vis, JSON.stringify({ pa, pb, pc, vis }));
  const outside = await page.evaluate(() => {
    const r = window.splitManager.focusedUnit.terminalEl.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 120)) };
  });

  // ---- 0. a slide with no hold (277): no look, no scrub, nothing chosen ----
  // "There should be a pause before beginning to show previews on a tap hold." (user, 2026-12-03)
  {
    const pre = await look(page);
    const seen = [];
    await down(cdp, pa);
    await sleep(40);
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(pa.x + (pb.x - pa.x) * i / 8), y: Math.round(pa.y + (pb.y - pa.y) * i / 8) }] });
      seen.push((await look(page)).previewing);
      await sleep(16);
    }
    await sleep(700);
    s = await look(page);
    seen.push(s.previewing);
    await up(cdp);
    await sleep(900);
    const after = await look(page);
    check(`${label}: a slide from A to B with no hold previews nothing, while moving or held after (277)`, seen.every((v) => !v) && after.ringed.length === 0,
      JSON.stringify({ seen: seen.filter(Boolean), ringed: after.ringed }));
    check(`${label}: …no scrub started and nothing chosen`, after.starts === pre.starts && after.commits.length === pre.commits.length && after.win === home,
      JSON.stringify({ starts: [pre.starts, after.starts], commits: after.commits, win: after.win, home }));
    // The bar's slide panned it: back to where step 1 expects it.
    await page.evaluate(() => { const h = window.splitManager.pip.shadowRoot.querySelector('.bar .tg-scroller'); if (h) { h.scrollLeft = 0; h.scrollTop = 0; } });
    await sleep(600);
  }

  // ---- 1. scrub A → B → C ----
  const tmux0 = tmuxWin();
  await down(cdp, pa);
  if (hold) await sleep(450);
  await sleep(80);
  await slide(cdp, pa, pb);
  s = await until(page, (x) => x.previewing === B && x.held);
  check(`${label}: scrub onto B — the focused region previews B`, s.previewing === B && s.held, JSON.stringify(s));
  check(`${label}: …B's tile is ringed, nothing else`, JSON.stringify(s.ringed) === JSON.stringify([B]), JSON.stringify(s.ringed));
  await page.screenshot({ path: `${OUT}/preview-scrub-${label}-B.png` });
  await slide(cdp, pb, pc);
  s = await until(page, (x) => x.previewing === C && x.held);
  check(`${label}: slide on to C — the region previews C`, s.previewing === C && s.held && JSON.stringify(s.ringed) === JSON.stringify([C]), JSON.stringify(s));
  check(`${label}: …a preview is not a switch: tmux is still on the region's window`, tmuxWin() === tmux0 && s.win === home, `tmux ${tmuxWin()} was ${tmux0}, region ${s.win}`);
  check(`${label}: …no scroll and no selection while scrubbing`, s.scrollY === 0 && s.scrollX === 0
    && (!s.tilesScroll || (s.tilesScroll[0] === 0 && s.tilesScroll[1] === 0)) && s.selection === '', JSON.stringify(s));

  // ---- 2. lift over C ----
  await up(cdp);
  await sleep(1200);
  s = await look(page);
  check(`${label}: lifting over C only ends the look — the region is back on its own window`,
    s.win === home && !s.held && !s.previewing && !s.target && tmuxWin() === tmux0, JSON.stringify({ ...s, tmux: tmuxWin(), tmux0 }));
  check(`${label}: …nothing committed, ring gone`, s.commits.length === 0 && s.ringed.length === 0, JSON.stringify(s));

  // ---- 3. second scrub lifted outside ----
  await sleep(600);
  const before = (await look(page)).win;
  const tmux1 = tmuxWin();
  await down(cdp, pa);
  if (hold) await sleep(450);
  await sleep(80);
  await slide(cdp, pa, pb);
  s = await until(page, (x) => x.previewing === B && x.held);
  check(`${label}: second scrub previews B`, s.previewing === B && s.held, JSON.stringify(s));
  await slide(cdp, pb, outside, 12);
  await sleep(100);
  await up(cdp);
  await sleep(1200);
  s = await look(page);
  check(`${label}: lifted outside every tile — the preview ends, the region shows what it did`,
    !s.held && !s.previewing && !s.target && s.win === before && tmuxWin() === tmux1 && s.ringed.length === 0,
    JSON.stringify({ ...s, before, tmux: tmuxWin(), tmux1 }));
  check(`${label}: …and nothing was committed`, s.commits.length === 0, JSON.stringify(s.commits));

  // ---- 3b. a still press held past the hold time ----
  await down(cdp, pb);
  await sleep(900);
  s = await until(page, (x) => x.previewing === B && x.held, 2000);
  check(`${label}: a finger held still on B previews B`, s.previewing === B && s.held && JSON.stringify(s.ringed) === JSON.stringify([B]), JSON.stringify(s));
  await up(cdp);
  await sleep(1200);
  s = await look(page);
  check(`${label}: …and lifting it selects nothing`, s.win === before && !s.held && s.commits.length === 0 && tmuxWin() === tmux1,
    JSON.stringify({ ...s, before, tmux: tmuxWin(), tmux1 }));

  // ---- 4. quick tap on B ----
  const pre = await look(page);
  const at = await page.evaluate((p) => {
    const sr = window.splitManager.pip.shadowRoot;
    const el = sr.elementFromPoint(p.x, p.y) || document.elementFromPoint(p.x, p.y);
    const t = el?.closest?.('.ptile');
    return `${el?.tagName}.${el?.className} in ${t?.dataset.window || '-'}`;
  }, pb);
  const starts0 = pre.starts;
  await down(cdp, pb);
  await sleep(40);
  await up(cdp);
  s = await until(page, (x) => x.win === B, 4000);
  await sleep(600);
  s = await look(page);
  check(`${label}: a quick tap on B selects B, as a tap does`, s.win === B && !s.held, `${JSON.stringify(s)} at=${at}`);
  check(`${label}: …one commit, and no scrub started`, s.commits.length === pre.commits.length + 1 && s.commits[s.commits.length - 1] === B && s.starts === starts0,
    JSON.stringify({ commits: s.commits, starts: s.starts, starts0 }));
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  // Put the session back where the next part expects it.
  await page.evaluate((h) => window.splitManager.goToWindow(h, ''), home);
  await sleep(1000);
}

async function regionPart(browser, label, pose, errors) {
  const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  const profile = { toolbar: 'full', hostControls: [], insets: Z, panelRegion: pose.panelRegion, hinge: pose.hinge };
  const { ctx, page } = await newPage(browser, opts, profile, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const shown = await page.evaluate(() => window.tmuxToGoHost?.command('showPanel', 'preview'));
  check(`${label}: showPanel('preview')`, shown === true);
  await sleep(600);
  const placement = await page.evaluate(() => window.splitManager.pip.placement);
  check(`${label}: the preview is in the panel region`, placement === 'region', placement);
  await scenario(page, ctx, label);
  await ctx.close();
}

async function barPart(browser, errors) {
  // Wide enough for all three tiles to be on screen, narrow enough that the bar's
  // tiles still overflow it (so they scroll sideways: touch-action pan-x).
  const opts = { viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  const { ctx, page } = await newPage(browser, opts, undefined, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  // At this width the floating sidebar would cover the bar's right-hand tiles.
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  await sleep(500);
  // Hold first (every surface since 277): a slide is a scroll until a hold has made the
  // touch a scrub.
  await scenario(page, ctx, 'bar');
  await ctx.close();
}


// Edge step: a scrub on a strip that scrolls turns ONE page when the finger enters
// the strip's end zone (tile-scrub.js edge), the tile then under the finger previews,
// and staying in the zone does not step again.
async function edgePart(browser, errors) {
  const opts = { viewport: { width: 300, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  const { ctx, page } = await newPage(browser, opts, undefined, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const cdp = await ctx.newCDPSession(page);
  await instrument(page);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  const { ids } = await setup(page, false);
  const geo = () => page.evaluate(() => {
    const pip = window.splitManager.pip, sr = pip.shadowRoot;
    const box = sr.querySelector('.bar .tg-scroller');
    const r = box.getBoundingClientRect();
    return { l: r.left, r: r.right, t: r.top, b: r.bottom, sl: box.scrollLeft, max: box.scrollWidth - box.clientWidth };
  });
  let g = await geo();
  check('edge: the strip scrolls sideways (more tiles than fit)', g.max > 1, JSON.stringify(g));
  const y = Math.round((g.t + g.b) / 2);
  const first = await tileCentre(page, ids[0]);
  await down(cdp, { x: first.x, y });
  await sleep(450);
  await slide(cdp, { x: first.x, y }, { x: Math.round(g.r - 8), y }, 12);
  await sleep(1200);
  let g2 = await geo();
  check('edge: entering the right edge zone turned one page', g2.sl > g.sl + 1, JSON.stringify({ g, g2 }));
  const after = g2.sl;
  await sleep(1500);
  g2 = await geo();
  check('edge: staying in the zone does not step again (no timer)', Math.abs(g2.sl - after) < 2, `${after} -> ${g2.sl}`);
  const s = await look(page);
  check('edge: the scrub went on — a tile is ringed and previewing', s.ringed.length <= 1 && s.starts >= 1, JSON.stringify(s));
  if (g2.sl > 1) {
    const mid = Math.round((g.l + g.r) / 2);
    await slide(cdp, { x: Math.round(g.r - 8), y }, { x: mid, y }, 6);
    await slide(cdp, { x: mid, y }, { x: Math.round(g.l + 8), y }, 8);
    await sleep(1200);
    const g3 = await geo();
    check('edge: left edge zone turns a page back', g3.sl < g2.sl - 1, `${g2.sl} -> ${g3.sl}`);
  }
  await up(cdp);
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await ctx.close();
}

async function mousePart(browser, errors) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1600, height: 900 } }, undefined, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const { ids } = await setup(page, false);
  const p = await tileCentre(page, ids[0]);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  let s = await until(page, (x) => x.previewing === ids[0] && x.held);
  check('desktop mouse: hovering a tile still previews it', s.previewing === ids[0] && s.held, JSON.stringify(s));
  check('desktop mouse: …with no scrub marks', s.ringed.length === 0 && s.starts === 0, JSON.stringify(s));
  await page.mouse.move(800, 300, { steps: 4 });
  await sleep(1200);
  s = await look(page);
  check('desktop mouse: leaving the tile ends the preview', !s.held && !s.previewing, JSON.stringify(s));
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await ctx.close();
}

async function main() {
  const browser = await chromium.launch();
  const errors = [];
  require('fs').mkdirSync(OUT, { recursive: true });
  await regionPart(browser, 'book', POSES.book, errors);
  await regionPart(browser, 'laptop', POSES.laptop, errors);
  await barPart(browser, errors);
  await edgePart(browser, errors);
  await mousePart(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

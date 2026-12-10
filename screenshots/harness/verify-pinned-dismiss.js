// Verification driver: a window preview on a touch screen goes away when a finger lands
// off the thumbnails, and a tap on a thumbnail selects (preview-dismiss.js,
// tile-scrub.js liftAction, pip-overlay.js / expose-overlay.js _scrubUp).
//
// The report (iPhone app): "tapping on the pinned can preview. tapping not on a
// thumbnail should dismiss the preview". A tap on a Pinned tile's LABEL strip did not
// select (only the picture had a click) while the press and the tap's compat
// mouseenter started a preview; Chrome then sends a mouseleave that ends it, WebKit
// leaves :hover on the tile and sends none, so on the phone the preview stayed.
//
// Real touches through CDP (Input.dispatchTouchEvent). Four surfaces, each with two
// windows B and C on tiles and the focused terminal region on a third (home):
//
//   • bar     1000×800 touch, no host: the docked Pinned bar;
//   • pinned  669×1100 book pose, showPanel('preview'): Pinned in the panel region;
//   • lastUsed the same pose, showPanel('lastUsed');
//   • expose  the same pose, showPanel('expose') (compact tiles).
//
// On each:
//   1. a quick tap on B's label strip selects B (Exposé: on its label line), and
//      nothing is left previewing;
//   2. a tap on C's label followed by the compat mouseenter WebKit sends for it (and
//      no mouseleave) starts no preview;
//   3. a preview up (as the stuck one was — hover.enter from the tile's surface), a
//      tap on the terminal: the preview is gone, the region is on its own window,
//      tmux did not switch, and the terminal got nothing — no pointer/touch/mouse
//      event, no click, no focus;
//   4. a preview up, Escape ends it;
//   5. a preview up, a tap on C's tile selects C (the preview gives way to it).
//
// BREAK=nodismiss serves preview-dismiss.js with the dismissal turned off: step 3
// must fail. BREAK=tapclick serves tile-scrub.js with a tap's lift naming no tile
// (liftAction's tap without an id), so the lift selects nothing and the touch's click
// is cancelled: steps 1 and 5 must fail on every surface.
// Run exactly like run.sh does, with DRIVER=verify-pinned-dismiss.js.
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
const tmuxWin = () => { try { return tmux('display', '-p', '-t', 'dev:', '#{window_id}').trim(); } catch (e) { return ''; } };

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const BOOK = {
  vp: { width: 669, height: 1100 },
  profile: { toolbar: 'full', hostControls: [], insets: Z, panelRegion: { x: 0, y: 560, width: 669, height: 540 }, hinge: { x: 0, y: 550, width: 669, height: 10 } },
};
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

// Each surface: where its tiles live, the tile and label selectors, and the preview
// source its tiles use.
const SURF = {
  bar: { root: 'pip', tile: '.ptile', label: '.plabel', source: 'tile' },
  pinned: { root: 'pip', tile: '.ptile', label: '.plabel', source: 'tile' },
  lastUsed: { root: 'lastUsedPanel', tile: '.ptile', label: '.plabel', source: 'tile' },
  expose: { root: 'expose', tile: '.tile', label: '.plabel', source: 'expose' },
};

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, deviceScaleFactor: 1, ...opts });
  if (process.env.BREAK === 'nodismiss') {
    await ctx.route('**/js/preview-dismiss.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("if (act !== 'dismiss') return;", 'return;');
      await route.fulfill({ response: res, body });
    });
  }
  if (process.env.BREAK === 'tapclick') {
    await ctx.route('**/js/tile-scrub.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("return { kind: 'tap', id: overId || '' };", "return { kind: 'tap', id: '' };");
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

const look = (page) => page.evaluate(() => {
  const m = window.splitManager;
  const u = m.focusedUnit;
  const ae = document.activeElement;
  return {
    previewing: m.hover._active?.windowId || '',
    target: m.hover.windowId,
    held: !!m.hover.activeUnit,
    win: u.layout?.activeWindowId || '',
    termFocused: !!ae && ae.classList?.contains('xterm-helper-textarea') && u.region.contains(ae),
    termEvents: [...(window.__termEvents || [])],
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

// The centre of window `id`'s tile (or of `part` in it) on surface `sf`.
const at = (page, sf, id, part = '') => page.evaluate(([sf, id, part]) => {
  const root = window.splitManager[sf.root]?.shadowRoot;
  const tile = root?.querySelector(`${sf.tile}[data-window="${id}"]`);
  const el = part ? tile?.querySelector(part) : tile;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, [sf, id, part]);

async function tap(cdp, p, ms = 40) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// Put the focused region back on `home` with nothing previewing, the keyboard off the
// terminal, and the terminal's event log empty.
async function reset(page, home, session) {
  await page.evaluate(([h, s]) => {
    const m = window.splitManager;
    m.hover.cancel();
    if (m.focusedUnit.layout?.activeWindowId !== h) m.goToWindow(h, s);
  }, [home, session]);
  await until(page, (s) => s.win === home, 4000);
  await sleep(700);
  await page.evaluate(() => { document.activeElement?.blur?.(); window.__termEvents = []; });
}

// A preview up, as the stuck one was: pointed at from the surface's own source.
async function previewUp(page, id, session, source) {
  await page.evaluate(([id, s, src]) => window.splitManager.hover.enter(id, s, null, src), [id, session, source]);
  return until(page, (x) => x.previewing === id && x.held, 5000);
}

async function surface(page, ctx, label) {
  const sf = SURF[label];
  const cdp = await ctx.newCDPSession(page);
  // Log every event that reaches the focused terminal region (capture, so a handler
  // that stops propagation further in cannot hide one).
  await page.evaluate(() => {
    const u = window.splitManager.focusedUnit;
    window.__termEvents = [];
    if (u.region.__logged) return;
    u.region.__logged = true;
    for (const t of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'click']) {
      u.region.addEventListener(t, (e) => window.__termEvents.push(e.type), true);
    }
  });
  const { home, session, ids } = await page.evaluate((sf) => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    const root = m[sf.root]?.shadowRoot;
    const seen = [...new Set([...(root?.querySelectorAll(sf.tile) || [])].map((t) => t.dataset.window))];
    return { home: l.activeWindowId, session: l.sessionName, ids: seen.filter((id) => id && id !== l.activeWindowId) };
  }, sf);
  const [B, C] = ids;
  check(`${label}: two tiles for windows other than the region's`, !!(B && C), JSON.stringify({ home, ids }));
  if (!B || !C) return;
  const term = await page.evaluate(() => {
    const r = window.splitManager.focusedUnit.terminalEl.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 120)) };
  });

  // ---- 1. tap on B's label ----
  await reset(page, home, session);
  const pb = await at(page, sf, B, sf.label);
  check(`${label}: B's label strip is laid out`, !!pb, JSON.stringify(pb));
  await tap(cdp, pb);
  let s = await until(page, (x) => x.win === B, 3000);
  await sleep(1200);
  s = await look(page);
  check(`${label}: a quick tap on B's label selects B`, s.win === B, JSON.stringify(s));
  check(`${label}: …and leaves nothing previewing`, !s.held && !s.previewing && !s.target, JSON.stringify(s));

  // ---- 2. tap on C's label, then the compat mouseenter WebKit sends (no mouseleave) ----
  await reset(page, home, session);
  const pc = await at(page, sf, C, sf.label);
  await tap(cdp, pc);
  await sleep(60);
  await page.evaluate(([sf, id]) => {
    const t = window.splitManager[sf.root].shadowRoot.querySelector(`${sf.tile}[data-window="${id}"]`);
    for (const type of ['mouseover', 'mouseenter', 'mousemove']) {
      t?.dispatchEvent(new MouseEvent(type, { bubbles: type !== 'mouseenter', composed: true }));
    }
  }, [sf, C]);
  await sleep(1200);
  s = await look(page);
  check(`${label}: a tap's compat mouseenter with no mouseleave starts no preview`, !s.held && !s.previewing && !s.target, JSON.stringify(s));

  // ---- 3. a preview up, a tap on the terminal ----
  await reset(page, home, session);
  const tmux0 = tmuxWin();
  s = await previewUp(page, B, session, sf.source);
  check(`${label}: a preview of B is up`, s.previewing === B && s.held, JSON.stringify(s));
  await page.evaluate(() => { window.__termEvents = []; });
  await tap(cdp, term);
  await sleep(1000);
  s = await look(page);
  check(`${label}: a tap on the terminal dismisses it — the region is back on its own window`,
    !s.held && !s.previewing && !s.target && s.win === home && tmuxWin() === tmux0, JSON.stringify({ ...s, tmux: tmuxWin(), tmux0 }));
  check(`${label}: …and the terminal got nothing: no event, no focus`, s.termEvents.length === 0 && !s.termFocused, JSON.stringify(s));
  // The next tap on the terminal is the terminal's again.
  await tap(cdp, term);
  await sleep(500);
  s = await look(page);
  check(`${label}: …the next tap on the terminal reaches it`, s.termEvents.includes('pointerdown') && s.termEvents.includes('touchstart')
    && s.termEvents.includes('touchend'), JSON.stringify(s.termEvents));

  // ---- 4. a preview up, Escape ----
  await reset(page, home, session);
  s = await previewUp(page, B, session, sf.source);
  check(`${label}: a preview of B is up again`, s.previewing === B && s.held, JSON.stringify(s));
  await page.keyboard.press('Escape');
  await sleep(600);
  s = await look(page);
  check(`${label}: Escape dismisses it`, !s.held && !s.previewing && s.win === home, JSON.stringify(s));

  // ---- 5. a preview up, a tap on C's tile ----
  await reset(page, home, session);
  s = await previewUp(page, B, session, sf.source);
  check(`${label}: a preview of B is up once more`, s.previewing === B && s.held, JSON.stringify(s));
  const pc2 = await at(page, sf, C);
  await tap(cdp, pc2);
  s = await until(page, (x) => x.win === C, 3000);
  await sleep(1000);
  s = await look(page);
  check(`${label}: a tap on C's tile selects C`, s.win === C && !s.held && !s.previewing, JSON.stringify(s));

  await reset(page, home, session);
}

async function barPart(browser, errors) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1000, height: 800 }, isMobile: true, hasTouch: true }, undefined, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    m.sidebar.collapsed = true;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    for (const w of l.windows.filter((w) => w.id !== l.activeWindowId).slice(0, 3)) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    m.pip.setHidden(false); m.pip.setEdge('bottom');
  });
  await sleep(1500);
  await surface(page, ctx, 'bar');
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await ctx.close();
}

async function bookPart(browser, errors) {
  const { ctx, page } = await newPage(browser, { viewport: BOOK.vp, isMobile: true, hasTouch: true }, BOOK.profile, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  // Pinned windows, and a little recency so Last used has tiles.
  const home = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    for (const w of l.windows.filter((w) => w.id !== l.activeWindowId).slice(0, 3)) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    return { id: l.activeWindowId, session: l.sessionName, others: l.windows.filter((w) => w.id !== l.activeWindowId).slice(0, 3).map((w) => w.id) };
  });
  for (const id of [...home.others, home.id]) {
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [id, home.session]);
    await sleep(700);
  }
  for (const [label, panel] of [['pinned', 'preview'], ['lastUsed', 'lastUsed'], ['expose', 'expose']]) {
    const ok = await page.evaluate((p) => window.tmuxToGoHost?.command('showPanel', p), panel);
    check(`${label}: showPanel('${panel}')`, ok === true);
    await sleep(1500);
    await surface(page, ctx, label);
  }
  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await ctx.close();
}

async function main() {
  const browser = await chromium.launch();
  const errors = [];
  await barPart(browser, errors);
  await bookPart(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

// Verification driver: an item's "⋯" menu is always wholly on screen and tappable
// (item-menu.js, menu-place.js).
//
// The reports (iPhone app, 2026-11-17): the windows list's "⋯" menu opened half off the
// screen outside the split view; the recents strip's "⋯" did not look like something to
// tap and seemed to show nothing; "make sure it's visible in all orientations and
// configurations … it shouldn't flow off of the window and not be visible."
//
// A sweep of configurations (CONFIGS below: the iPhone app's closed portrait and
// landscape, with the keyboard up, beside the camera, the full-screen lists, the fold's
// split halves side by side and top and bottom, flat portrait and landscape, and an
// unhosted phone and narrow tablet browser). In each, every "⋯" reachable there —
// the windows list's first, a middle and the last row, a session tab, a clipboard
// buffer, the recents strip's, a pinned tile's — is opened with a REAL touch at its
// centre (hit-tested first: the "⋯" must be the element on top there, and at least 44 px
// square), and then:
//   • the whole menu panel lies inside the visible area (the viewport, minus the
//     host's insets, minus the keyboard), and off every blocked rectangle;
//   • its header shows the item's name, larger than the rows' text, and a close button
//     44 px square; every action row and the close button is the element on top at its
//     own centre (tappable); the rows are all the same height (≥ 44 px);
//   • the close button, tapped for real, closes it; the next "⋯" opens cleanly.
// Then screenshots of the menu in the closed phone (regular, and the split panel), in
// a dark (Soft) and a light theme: screenshots/verify/imenu-*.png.
//
// BREAK=place serves menu-place.js with the area taken as the whole layout viewport
// (keyboard, insets and camera ignored): the keyboard-up and camera configurations'
// inside-the-area checks must fail.
// Run exactly like run.sh does, with DRIVER=verify-item-menu.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const SHOTS = '/src/screenshots/verify';
const BREAK = process.env.BREAK || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 1500000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const ALL = ['status', 'tools', 'mode', 'sidebar'];
const CAMERA = { x: 382, y: 0, width: 84, height: 82 };
const base = { toolbar: 'recents', hostControls: ALL, hostInput: true, insets: Z, sidebar: 'floating' };
const CONFIGS = [
  { name: 'closed portrait 382×678', vp: [382, 678], profile: { ...base } },
  { name: 'closed portrait, full-screen lists (panelFull)', vp: [382, 678], profile: { ...base, panelFull: true } },
  { name: 'closed portrait, side bar hidden 466×678, camera blocked', vp: [466, 678], profile: { ...base, blocked: [CAMERA] } },
  { name: 'closed portrait, keyboard up (198 px left)', vp: [382, 678], profile: { ...base, insets: { ...Z, bottom: 480 } } },
  { name: 'closed landscape 678×382', vp: [678, 382], profile: { ...base } },
  { name: 'closed landscape, keyboard up (150 px left)', vp: [678, 382], profile: { ...base, insets: { ...Z, bottom: 232 } } },
  { name: 'closed landscape, full-screen lists, keyboard up', vp: [678, 382], profile: { ...base, panelFull: true, insets: { ...Z, bottom: 200 } } },
  { name: 'fold split side by side 867×669 (panel right)', vp: [867, 669], profile: { ...base, sidebar: undefined,
    panelRegion: { x: 437, y: 0, width: 430, height: 669 }, hinge: { x: 427, y: 0, width: 10, height: 669 } } },
  { name: 'fold split top and bottom 734×900 (panel below)', vp: [734, 900], profile: { ...base, sidebar: undefined,
    panelRegion: { x: 0, y: 470, width: 734, height: 430 }, hinge: { x: 0, y: 450, width: 734, height: 20 } } },
  { name: 'fold split top and bottom, keyboard up', vp: [734, 900], profile: { ...base, sidebar: undefined, insets: { ...Z, bottom: 340 },
    panelRegion: { x: 0, y: 470, width: 734, height: 430 }, hinge: { x: 0, y: 450, width: 734, height: 20 } } },
  { name: 'fold split side by side, toolbar across both halves (span)', vp: [867, 669], profile: { ...base, sidebar: undefined, toolbarPlace: 'span',
    panelRegion: { x: 437, y: 0, width: 430, height: 669 }, hinge: { x: 427, y: 0, width: 10, height: 669 } } },
  { name: 'flat portrait 669×1100', vp: [669, 1100], profile: { ...base } },
  { name: 'flat landscape 1100×669', vp: [1100, 669], profile: { ...base } },
  { name: 'phone browser 390×664 (no host)', vp: [390, 664], profile: null },
  { name: 'phone browser landscape 664×320 (no host)', vp: [664, 320], profile: null },
  { name: 'narrow touch browser 520×700 (no host)', vp: [520, 700], profile: null },
];

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

// Page side: find the "⋯" of each surface, and judge an open menu.
const helpers = () => {
  const deepTop = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  const within = (el, top) => { for (let n = top; n; n = n.parentNode || n.host) if (n === el) return true; return false; };
  const R = (r) => ({ left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) });
  window.__im = {
    deepTop,
    // The visible area: viewport ∩ visual viewport, minus the host's insets; and the
    // blocked rectangles.
    area() {
      const p = window.tmuxToGoHost?.getProfile?.() || {};
      const ins = p.insets || { top: 0, right: 0, bottom: 0, left: 0 };
      const vv = window.visualViewport;
      let l = 0, t = 0, r = innerWidth, b = innerHeight;
      if (vv) { l = Math.max(l, vv.offsetLeft); t = Math.max(t, vv.offsetTop); r = Math.min(r, vv.offsetLeft + vv.width); b = Math.min(b, vv.offsetTop + vv.height); }
      return { area: { left: l + ins.left, top: t + ins.top, right: r - ins.right, bottom: b - ins.bottom }, blocked: p.blocked || [] };
    },
    // The "⋯" for a surface, scrolled into view; its centre and whether it is on top.
    more(kind) {
      const m = window.splitManager;
      let el = null;
      // On a tile grid's shown page (item 233: the grid pages; a cell on another page is
      // clipped away, and the grid, not scrollIntoView, turns its pages).
      const shown = (e) => {
        const g = e.closest('.tg-scroller');
        if (!g) return true;
        const r = e.getBoundingClientRect(), b = g.getBoundingClientRect();
        return r.left >= b.left - 1 && r.right <= b.right + 1 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1;
      };
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none' && shown(e); };
      if (kind.startsWith('row')) {
        const all = [...m.sidebar.shadowRoot.querySelectorAll('.window-tab .row-more')].filter(vis);
        el = kind === 'row-first' ? all[0] : kind === 'row-last' ? all[all.length - 1] : all[Math.floor(all.length / 2)];
      } else if (kind === 'session') {
        el = [...m.sidebar.shadowRoot.querySelectorAll('.session-tab .row-more')].find(vis);
      } else if (kind === 'buffer') {
        el = [...m.sidebar.shadowRoot.querySelectorAll('.clipboard .buf .row-more')].find(vis);
      } else if (kind === 'strip') {
        const rr = m.toolbar.shadowRoot;
        const tabs = rr.querySelector('.tabs');
        if (tabs) tabs.scrollLeft = tabs.scrollWidth;
        el = [...rr.querySelectorAll('.strip-more')].find(vis);
      } else if (kind === 'tile') {
        el = [...(m.pip?.shadowRoot?.querySelectorAll('.ptile .ttg-more') || [])].find(vis);
      }
      if (!el) return null;
      // A grid cell (fully on its shown page) is brought in by its outer scroll only.
      if (kind !== 'strip') {
        const cell = el.closest('.tg-cell');
        if (cell) cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        else el.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
      const r = el.getBoundingClientRect();
      const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
      const top = deepTop(x, y);
      const name = (n) => n ? `${n.tagName.toLowerCase()}.${String(n.className).trim().replace(/\s+/g, '.')}` : '-';
      // A tile's "⋯" draws in the label strip but its TARGET reaches 44 px up into the
      // frame (a pseudo-element): measure the hit area — the height, at its centre line,
      // over which the "⋯" is the element on top — not the drawn box. A tile shorter than
      // 44 px (a thin docked bar) can give no more than its own height.
      let hitH = 0;
      for (let yy = Math.round(r.bottom - 1); yy >= r.bottom - 60; yy -= 1) if (within(el, deepTop(x, yy))) hitH++;
      const tileH = el.closest('.ptile') ? Math.round(el.closest('.ptile').getBoundingClientRect().height) : 0;
      return { x, y, w: Math.round(r.width), h: Math.round(r.height), hit: kind === 'tile' ? hitH : Math.round(r.height), tileH, onTop: within(el, top), ...(within(el, top) ? {} : { covered: name(top) }) };
    },
    // The open menu (any component's), judged.
    judge() {
      const layer = [...document.querySelectorAll('[data-ttg-imenu]')].find((l) => l.classList.contains('show'));
      if (!layer) return null;
      const panel = layer.shadowRoot.querySelector('.panel');
      const { area, blocked } = this.area();
      const pr = panel.getBoundingClientRect();
      const inside = (r) => r.left >= area.left - 0.5 && r.top >= area.top - 0.5 && r.right <= area.right + 0.5 && r.bottom <= area.bottom + 0.5;
      const hitsBlocked = (r) => blocked.some((b) => r.left < b.x + b.width && b.x < r.right && r.top < b.y + b.height && b.y < r.bottom);
      const title = panel.querySelector('.title');
      const close = panel.querySelector('.close');
      const rowsBox = panel.querySelector('.rows');
      const items = [...panel.querySelectorAll('.item')];
      const tappable = (b) => {
        // Scroll a row into view inside the menu first (the rows may scroll).
        b.scrollIntoView({ block: 'nearest' });
        const r = b.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return { ok: within(b, deepTop(x, y)) && inside(r) && !hitsBlocked(r), h: Math.round(r.height), w: Math.round(r.width) };
      };
      const it = items.map(tappable);
      const cr = close.getBoundingClientRect();
      const fs = (e) => parseFloat(getComputedStyle(e).fontSize);
      return {
        mode: panel.dataset.mode,
        panel: R(pr), area: R({ ...area, width: area.right - area.left, height: area.bottom - area.top }),
        inside: inside(pr), blocked: hitsBlocked(pr),
        title: title.textContent, titleFs: fs(title), rowFs: items.length ? fs(items[0].querySelector('.label')) : 0,
        close: { ...tappable(close), w: Math.round(cr.width), h: Math.round(cr.height) },
        rows: it, labels: items.map((b) => b.querySelector('.label').textContent),
        scrolls: rowsBox.scrollHeight > rowsBox.clientHeight + 1,
        closeAt: { x: Math.round(cr.left + cr.width / 2), y: Math.round(cr.top + cr.height / 2) },
      };
    },
  };
};

async function newPage(browser, cfg, theme = '') {
  const [w, h] = cfg.vp;
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  if (BREAK === 'place') {
    await ctx.route('**/js/menu-place.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      // The old idea of the room: the whole layout viewport, nothing taken by the
      // keyboard, the host's insets or the camera.
      const a = 'const vw = fin(viewport?.width), vh = fin(viewport?.height);';
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.replace(a, a + '\n  return rect(0, 0, vw, vh);');
      await route.fulfill({ response: res, body });
    });
  }
  if (theme) await ctx.addInitScript((t) => { try { localStorage.setItem('tmuxtogo-appearance', t === 'light' ? 'light' : 'dark'); localStorage.setItem(t === 'light' ? 'tmuxtogo-theme-light' : 'tmuxtogo-theme-dark', t); } catch (e) {} }, theme);
  if (cfg.profile) await ctx.addInitScript(fakeHost, cfg.profile);
  await ctx.addInitScript(helpers);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, errors };
}

const tap = async (cdp, p) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};

async function openSidebar(page, cfg) {
  await page.evaluate((region) => {
    const m = window.splitManager;
    if (region && window.tmuxToGoHost) window.tmuxToGoHost.command('showPanel', 'sidebar');
    else if (m.sidebar.collapsed) {
      if (window.tmuxToGoHost) window.tmuxToGoHost.command('toggleSidebar');
      else m.sidebar.collapsed = false;
    }
  }, !!cfg.profile?.panelRegion);
  await sleep(900);
}
async function showPinned(page, cfg) {
  await closeAll(page);
  await page.evaluate((region) => {
    const m = window.splitManager;
    if (window.tmuxToGoHost) {
      if (region) window.tmuxToGoHost.command('showPanel', 'preview');
      else window.tmuxToGoHost.command('setPreviewShown', true);
    } else m.pip?.setHidden?.(false);
  }, !!cfg.profile?.panelRegion);
  await sleep(900);
}
async function closeAll(page) {
  await page.evaluate(() => {
    const m = window.splitManager;
    if (window.tmuxToGoHost) window.tmuxToGoHost.command('showPanel', 'none');
    if (!m.sidebar.collapsed) {
      if (window.tmuxToGoHost) window.tmuxToGoHost.command('toggleSidebar');
      else m.sidebar.collapsed = true;
    }
  });
  await sleep(500);
}

async function sweep(browser, cfg) {
  const { ctx, page, errors } = await newPage(browser, cfg);
  const cdp = await ctx.newCDPSession(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  // Recents, two pinned windows, a clipboard buffer.
  const wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
  for (const id of wins) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(500); }
  await page.evaluate((ids) => { const m = window.splitManager; for (const id of ids) if (!m.pip.allWindowIds().includes(id)) m.pip.addWindow(id, {}); }, wins.slice(1, 3));
  tmux('set-buffer', '-b', 'ttg-clip-01', '--', 'item-menu-buffer-row');
  await sleep(800);

  const surfaces = [
    ['row-first', openSidebar], ['row-middle', openSidebar], ['row-last', openSidebar], ['session', openSidebar], ['buffer', openSidebar],
    ['strip', closeAll], ['tile', showPinned],
  ];
  const want = process.env.SURF ? process.env.SURF.split(',') : null;
  for (const [kind, prep] of surfaces.filter(([k]) => !want || want.includes(k))) {
    const label = `${cfg.name}: ${kind}`;
    await prep(page, cfg);
    const more = await page.evaluate((k) => window.__im.more(k), kind);
    if (!more) { console.log(`SKIP  ${label} — no "⋯" reachable in this configuration`); continue; }
    check(`${label}: the "⋯" is on top at its centre and its tap target at least 44 px square (a tile's: 44 px tall, or the whole tile when it is shorter)`, more.onTop && more.w >= 44 && more.hit >= (kind === 'tile' ? Math.min(44, more.tileH - 2) : 44), JSON.stringify(more));
    await tap(cdp, more);
    await sleep(450);
    const j = await page.evaluate(() => window.__im.judge());
    if (!j) { check(`${label}: a tap on the "⋯" opens its menu`, false, JSON.stringify(more)); continue; }
    check(`${label}: the whole menu is inside the visible area and off every blocked rectangle`, j.inside && !j.blocked,
      `${j.mode} panel=${JSON.stringify(j.panel)} area=${JSON.stringify(j.area)}`);
    const rowH = j.rows.map((r) => r.h);
    check(`${label}: header names the item (larger type than the rows), close ≥ 44 px; every row and the close button tappable; rows one height ≥ 44`,
      !!j.title.trim() && j.titleFs > j.rowFs && j.close.ok && j.close.w >= 44 && j.close.h >= 44 && j.rows.length > 0
        && j.rows.every((r) => r.ok) && rowH.every((h) => h >= 44 && Math.abs(h - rowH[0]) <= 1),
      `${j.mode}${j.scrolls ? ' (rows scroll)' : ''} "${j.title}" ${j.titleFs}/${j.rowFs}px close=${JSON.stringify(j.close)} rows=${JSON.stringify(j.rows)} ${j.labels.join(' | ')}`);
    await tap(cdp, j.closeAt);
    await sleep(350);
    const still = await page.evaluate(() => !!window.__im.judge());
    check(`${label}: its close button closes it`, !still);
  }
  check(`${cfg.name}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// Rename from the menu, by touch: the row's name field opens and has the focus (so a
// phone's keyboard comes up for it).
async function renameCheck(browser) {
  const cfg = CONFIGS[0];
  const { ctx, page } = await newPage(browser, cfg);
  const cdp = await ctx.newCDPSession(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await openSidebar(page, cfg);
  const more = await page.evaluate(() => window.__im.more('row-first'));
  if (more) await tap(cdp, more);
  await sleep(450);
  const at = await page.evaluate(() => {
    const layer = [...document.querySelectorAll('[data-ttg-imenu]')].find((l) => l.classList.contains('show'));
    const b = layer && [...layer.shadowRoot.querySelectorAll('.item')].find((x) => x.querySelector('.label').textContent === 'Rename');
    const r = b?.getBoundingClientRect();
    return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), icon: !!b.querySelector('.icon svg') } : null;
  });
  if (at) await tap(cdp, at);
  await sleep(500);
  const st = await page.evaluate(() => {
    const sr = window.splitManager.sidebar.shadowRoot;
    const input = sr.querySelector('.window-edit');
    return { input: !!input, focused: !!input && sr.activeElement === input };
  });
  check(`${cfg.name}: the menu's Rename (pencil icon) opens the row's name field with the focus`, !!at && at.icon && st.input && st.focused, JSON.stringify({ at, st }));
  await ctx.close();
}

async function shots(browser) {
  for (const theme of ['soft', 'light']) {
    for (const cfg of [CONFIGS[0], CONFIGS[8]]) {
      const { ctx, page } = await newPage(browser, cfg, theme);
      const cdp = await ctx.newCDPSession(page);
      await page.goto(URL, { waitUntil: 'domcontentloaded' });
      await sleep(3500);
      await openSidebar(page, cfg);
      const more = await page.evaluate(() => window.__im.more('row-middle'));
      if (more) {
        await tap(cdp, more);
        await sleep(500);
        const tag = cfg === CONFIGS[0] ? 'closed' : 'split';
        await page.screenshot({ path: `${SHOTS}/imenu-${tag}-${theme}.png` });
        console.log(`SHOT  ${SHOTS}/imenu-${tag}-${theme}.png`);
      }
      await ctx.close();
    }
  }
}

(async () => {
  execFileSync('mkdir', ['-p', SHOTS]);
  const browser = await chromium.launch();
  try {
    // ONLY=<text> keeps the configurations whose name contains it; SURF=<kind,…> the
    // surfaces (row-first,row-middle,row-last,session,buffer,strip,tile).
    if (process.env.ONLY !== 'none') for (const cfg of CONFIGS.filter((c) => !process.env.ONLY || c.name.includes(process.env.ONLY))) await sweep(browser, cfg);
    if (process.env.ONLY === 'none') await renameCheck(browser);
    if (!BREAK && !process.env.ONLY && !process.env.SURF) { await renameCheck(browser); await shots(browser); }
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

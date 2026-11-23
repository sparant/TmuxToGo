// Verification driver: the windows sidebar on touch (tap-arm.js). 2026-11-18: on window
// rows and session tabs a single tap SELECTS at once and a ~450 ms touch-and-hold is the
// hover ("armed": outline, preview, hint, grip, ×, pin) — the steps below that say
// "hold" were "tap" when it was "single tap is like hover, and a second tap confirms"
// (user, 2026-11-17). Clipboard buffers, marks and "+" entries keep tap to arm, tap to
// confirm.
//
// Real touches (CDP Input.dispatchTouchEvent) at phone size, in the iPhone app's closed
// profile with the floating sidebar, the same with the full-screen list (panelFull),
// and in an unhosted phone browser:
//   1. a tap on a window row that is not the current window: within 300 ms the row is
//      outlined (armed), its window is previewed (the hover preview targets it) and
//      its hint says "select again"; 3 s later all still up, nothing switched;
//   2. a tap on another row moves the arm;
//   3. a tap on the held row switches to it (in the full-screen list, it also
//      closes the list);
//   4. armed, a tap on the row's "⋯" opens its menu and leaves the row armed; the
//      menu's close button closes it, the row still armed; Pin from the menu pins;
//   5. armed, a tap on the list's background disarms and switches nothing;
//   6. armed, a tap on the terminal (where the list leaves it visible) disarms, and the
//      terminal sees nothing;
//   7. armed, Escape disarms;
//   8. a vertical drag over the rows arms nothing;
//   9. a session tab: a tap arms it (hint names the session), a second tap switches;
//  10. a clipboard buffer: a tap arms it and shows its preview; a second tap puts it on
//      the clipboard (the row is focused);
//  11. the recents strip's "⋯" menu closes on Escape.
// Desktop (mouse): hovering a row previews after the dwell; a click switches at once;
// no row is ever armed.
// BREAK=1 serves sidebar.js without the TapArm attach: the arm checks must fail.
// Run exactly like run.sh does, with DRIVER=verify-tap-arm.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.BREAK === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const base = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z, sidebar: 'floating' };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { webtmuxHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  window.__webtmuxHostInit = { v: 1, profile };
};

async function newPage(browser, opts, profile) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (BREAK) {
    await ctx.route('**/js/components/sidebar.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = 'this._tapArm.attach(this.renderRoot);';
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.split(a).join('');
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, errors };
}

const tap = async (cdp, p, ms = 70) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
const hold = (cdp, p) => tap(cdp, p, 650);
async function drag(cdp, from, to, steps = 10) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }] });
    await sleep(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// State, for row `id` (or a selector).
const look = (page, sel = '') => page.evaluate((sel) => {
  const m = window.splitManager, sb = m.sidebar, sr = sb.shadowRoot;
  const el = sel ? sr.querySelector(sel) : null;
  const tip = sr.querySelector('.wt-tip.show');
  const layer = sb._itemMenu?.layer;
  return {
    cur: m.focusedUnit?.layout?.activeWindowId || null,
    sess: m.focusedUnit?.layout?.sessionBase || m.focusedUnit?.layout?.sessionName || '',
    hover: m.hover.windowId || '',
    armedSel: !!el?.classList.contains('armed'),
    armed: sr.querySelectorAll('.armed').length,
    arming: sb.tapArming?.() || false,
    tip: tip ? tip.textContent : '',
    menu: !!layer?.classList.contains('show'),
    open: !sb.collapsed,
    buf: m._bufPreview ? `${m._bufPreview.id}` : '',
  };
}, sel);
const centre = (page, sel) => page.evaluate((sel) => {
  const el = window.splitManager.sidebar.shadowRoot.querySelector(sel);
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  // An armed item carries a grip at its start (touch-drag.js): aim past it, at the name.
  const g = el.querySelector(':scope > .wt-grip')?.getBoundingClientRect();
  return { x: Math.round(g ? g.right + 12 : r.left + Math.min(40, r.width / 3)), y: Math.round(r.top + r.height / 2) };
}, sel);
async function until(page, sel, ok, ms = 1500) {
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < ms) {
    s = await look(page, sel);
    if (ok(s)) return { ms: Date.now() - t0, s };
    await sleep(15);
  }
  return { ms: -1, s };
}
async function openSidebar(page) {
  await page.evaluate(() => {
    const m = window.splitManager;
    if (!m.sidebar.collapsed) return;
    if (window.webtmuxHost) window.webtmuxHost.command('toggleSidebar');
    else m.sidebar.collapsed = false;
  });
  await sleep(800);
}

async function touchPart(browser, label, opts, profile, full = false) {
  const { ctx, page, errors } = await newPage(browser, opts, profile);
  const cdp = await ctx.newCDPSession(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.evaluate(() => window.splitManager.goToWindow(window.splitManager.focusedUnit.layout.windows[0].id, 'dev'));
  await sleep(1000);
  await openSidebar(page);
  const wins = (await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => w.id)));
  const home = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  const [A, B] = wins.filter((id) => id !== home);
  const row = (id) => `.window-tab[data-win="${id}"]`;
  const S = (s) => JSON.stringify({ ...s, tip: s.tip.split('\n').pop().slice(0, 60) });

  // 0. a single tap selects at once; nothing is armed or previewed.
  let p = await centre(page, row(A));
  await tap(cdp, p);
  let r = await until(page, row(A), (x) => x.cur === A && !x.arming && !x.armed && !x.hover, 1500);
  check(`${label}: a single tap on a row switches to it at once (within 600 ms), nothing armed`, r.ms >= 0 && r.ms <= 600, `${r.ms} ms ${S(r.s)}`);
  await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), home);
  await sleep(1200);
  await openSidebar(page);
  // 1.
  p = await centre(page, row(A));
  await hold(cdp, p);
  r = await until(page, row(A), (s) => s.armedSel && s.hover === A && /Preview — tap to switch/.test(s.tip));
  check(`${label}: a hold on a row arms it — outlined, its window previewed, its hint — within 300 ms`, r.ms >= 0 && r.ms <= 300, `${r.ms} ms ${S(r.s)}`);
  await sleep(3000);
  let s = await look(page, row(A));
  check(`${label}: (the lift switched nothing) 3 s later still armed and previewing`, s.armedSel && s.hover === A && s.cur === home && s.open, S(s));
  // 2.
  p = await centre(page, row(B));
  await hold(cdp, p);
  r = await until(page, row(B), (x) => x.armedSel && x.hover === B && x.armed === 1);
  check(`${label}: a hold on another row moves the arm and the preview`, r.ms >= 0 && r.s.cur === home, S(r.s));
  // 3.
  p = await centre(page, row(B));
  await tap(cdp, p);
  r = await until(page, row(B), (x) => x.cur === B && !x.arming, 2000);
  check(`${label}: a tap on the held row switches to it${full ? ' and closes the list' : ''}`, r.ms >= 0 && (!full || !r.s.open), S(r.s));
  const home2 = B;
  await openSidebar(page);
  // 4.
  p = await centre(page, row(A));
  await hold(cdp, p);
  await until(page, row(A), (x) => x.armedSel);
  const more = await centre(page, `${row(A)} .row-more`);
  const moreC = await page.evaluate((sel) => {
    const r = window.splitManager.sidebar.shadowRoot.querySelector(sel).getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, `${row(A)} .row-more`);
  await tap(cdp, moreC);
  r = await until(page, row(A), (x) => x.menu);
  check(`${label}: armed, the row's "⋯" opens its menu and the row stays armed`, r.ms >= 0 && r.s.arming && r.s.armedSel, S(r.s));
  const closeAt = await page.evaluate(() => {
    const c = window.splitManager.sidebar._itemMenu.layer.shadowRoot.querySelector('.close').getBoundingClientRect();
    return { x: Math.round(c.left + c.width / 2), y: Math.round(c.top + c.height / 2) };
  });
  await tap(cdp, closeAt);
  await sleep(400);
  s = await look(page, row(A));
  check(`${label}: the menu's close button closes it; the row still armed`, !s.menu && s.arming && s.armedSel, S(s));
  await tap(cdp, moreC);
  await sleep(400);
  const wasPinned = await page.evaluate((id) => window.splitManager.pip.allWindowIds().includes(id), A);
  const pinAt = await page.evaluate(() => {
    const b = [...window.splitManager.sidebar._itemMenu.layer.shadowRoot.querySelectorAll('.item')].find((x) => /^(Pin|Unpin)$/.test(x.querySelector('.label').textContent));
    const r = b?.getBoundingClientRect();
    return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  });
  if (pinAt) await tap(cdp, pinAt);
  await sleep(700);
  const nowPinned = await page.evaluate((id) => window.splitManager.pip.allWindowIds().includes(id), A);
  s = await look(page, row(A));
  check(`${label}: Pin from the armed row's menu toggles the pin; the row stays armed`, !!pinAt && nowPinned !== wasPinned && s.arming, `${wasPinned}→${nowPinned} ${S(s)}`);
  // 5.
  const bg = await page.evaluate(() => {
    const sr = window.splitManager.sidebar.shadowRoot;
    const h = [...sr.querySelectorAll('h3')].find((x) => /Windows/i.test(x.textContent));
    h.scrollIntoView({ block: 'center' });
    const r = h.getBoundingClientRect();
    return { x: Math.round(r.left + 10), y: Math.round(r.top + r.height / 2) };
  });
  await tap(cdp, bg);
  r = await until(page, row(A), (x) => !x.arming && !x.armed);
  check(`${label}: armed, a tap on the list's background disarms and switches nothing`, r.ms >= 0 && r.s.cur === home2 && r.s.open, S(r.s));
  // 6.
  if (!full) {
    p = await centre(page, row(A));
    await hold(cdp, p);
    await until(page, row(A), (x) => x.armedSel);
    const term = await page.evaluate(() => {
      const sb = window.splitManager.sidebar.getBoundingClientRect();
      const reg = window.splitManager.focusedUnit.region;
      window.__saw = [];
      for (const t of ['pointerdown', 'touchstart', 'mousedown', 'click', 'focusin']) reg.addEventListener(t, () => window.__saw.push(t), true);
      const b = reg.getBoundingClientRect();
      // A point of the terminal the floating list does not cover.
      const x = sb.left > b.left + 30 ? Math.round(b.left + 15) : Math.round(b.right - 15);
      return { x, y: Math.round(b.top + b.height * 0.8) };
    });
    await tap(cdp, term);
    r = await until(page, row(A), (x) => !x.arming);
    const saw = await page.evaluate(() => window.__saw);
    check(`${label}: armed, a tap on the terminal disarms; the terminal sees nothing; nothing switched`,
      r.ms >= 0 && r.s.cur === home2 && saw.length === 0, `${S(r.s)} saw=${JSON.stringify(saw)}`);
    await openSidebar(page);
  }
  // 7.
  p = await centre(page, row(A));
  await hold(cdp, p);
  await until(page, row(A), (x) => x.armedSel);
  await page.keyboard.press('Escape');
  r = await until(page, row(A), (x) => !x.arming);
  check(`${label}: armed, Escape disarms`, r.ms >= 0 && r.s.cur === home2, S(r.s));
  await openSidebar(page);
  // 8.
  const r0 = await centre(page, row(A));
  await drag(cdp, r0, { x: r0.x, y: r0.y - 120 });
  await sleep(600);
  s = await look(page, row(A));
  check(`${label}: a vertical drag over the rows arms nothing`, !s.arming && !s.armed && s.cur === home2, S(s));
  // 9.
  const other = await page.evaluate(() => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.session-tab[data-sname]')].map((x) => x.dataset.sname).find((n) => n !== 'dev'));
  const sSel = `.session-tab[data-sname="${other}"]`;
  p = await centre(page, sSel);
  await hold(cdp, p);
  r = await until(page, sSel, (x) => x.armedSel && x.tip.startsWith(`session ${other}`));
  check(`${label}: a hold on a session tab arms it, its hint names it`, r.ms >= 0 && r.s.sess === 'dev', S(r.s));
  await sleep(350);   // the armed tab widens (grip, ×) over the tab's 0.2 s transition
  p = await centre(page, sSel);
  await tap(cdp, p);
  r = await until(page, sSel, (x) => !x.arming && x.sess === other, 3000);
  check(`${label}: a tap on the held tab switches to that session`, r.ms >= 0, S(r.s));
  await page.evaluate(() => window.splitManager.focusedUnit.switchSession?.('dev'));
  await sleep(1200);
  await openSidebar(page);
  // 10.
  tmux('set-buffer', '-b', 'wt-clip-01', '--', 'tap-arm-buffer-row');
  await sleep(1200);
  const bufId = await page.evaluate(() => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.buf[data-buf]')].find((b) => b.textContent.includes('tap-arm-buffer-row'))?.dataset.buf);
  if (bufId) {
    const bSel = `.buf[data-buf="${bufId}"]`;
    p = await centre(page, bSel);
    await tap(cdp, p);
    r = await until(page, bSel, (x) => x.armedSel && x.buf === bufId);
    check(`${label}: a tap on a clipboard buffer arms it and shows its preview`, r.ms >= 0 && r.ms <= 300, `${r.ms} ms ${S(r.s)}`);
    p = await centre(page, bSel);
    await tap(cdp, p);
    await sleep(600);
    const focused = await page.evaluate((sel) => window.splitManager.sidebar.shadowRoot.querySelector(sel)?.classList.contains('focused'), bSel);
    s = await look(page, bSel);
    check(`${label}: a second tap puts it on the clipboard (row focused); preview and arm gone`, focused && !s.arming && !s.buf, `${focused} ${S(s)}`);
  } else check(`${label}: the test buffer is listed`, false);
  // 11.
  await page.evaluate(() => {
    const m = window.splitManager;
    if (!m.sidebar.collapsed) { if (window.webtmuxHost) window.webtmuxHost.command('toggleSidebar'); else m.sidebar.collapsed = true; }
  });
  await sleep(600);
  const sm = await page.evaluate(() => {
    const rr = window.splitManager.toolbar.shadowRoot;
    const tabs = rr.querySelector('.tabs'); if (tabs) tabs.scrollLeft = tabs.scrollWidth;
    const b = rr.querySelector('.strip-more'); const r = b?.getBoundingClientRect();
    return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  });
  if (sm) {
    await sleep(300);
    await tap(cdp, sm);
    await sleep(400);
    const opened = await page.evaluate(() => !!window.splitManager.toolbar._itemMenu.layer?.classList.contains('show'));
    await page.keyboard.press('Escape');
    await sleep(300);
    const closed = await page.evaluate(() => !window.splitManager.toolbar._itemMenu.layer?.classList.contains('show'));
    check(`${label}: the recents strip's "⋯" menu opens, and Escape closes it`, opened && closed, JSON.stringify({ opened, closed }));
  }
  check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function desktopPart(browser) {
  const { ctx, page, errors } = await newPage(browser, { viewport: { width: 1280, height: 800 } });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = false; });
  await sleep(800);
  const home = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  const A = await page.evaluate((h) => window.splitManager.focusedUnit.layout.windows.map((w) => w.id).find((id) => id !== h), home);
  const p = await centre(page, `.window-tab[data-win="${A}"]`);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  const r = await until(page, `.window-tab[data-win="${A}"]`, (x) => x.hover === A, 2000);
  check('desktop: a resting mouse previews the row; nothing is armed', r.ms >= 0 && !r.s.arming && !r.s.armed, JSON.stringify(r.s));
  await page.mouse.down(); await page.mouse.up();
  const c = await until(page, `.window-tab[data-win="${A}"]`, (x) => x.cur === A, 1500);
  check('desktop: a click switches at once', c.ms >= 0 && c.ms <= 800, `${c.ms} ms`);
  check('desktop: no page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    const touch = { viewport: { width: 382, height: 678 }, isMobile: true, hasTouch: true };
    await touchPart(browser, 'hosted closed 382×678', touch, { ...base });
    await touchPart(browser, 'hosted full-screen list', touch, { ...base, panelFull: true }, true);
    await touchPart(browser, 'phone browser 390×664', { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true }, null);
    await desktopPart(browser);
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

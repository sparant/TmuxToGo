// Verification driver: the first look at phone width, on a touch-only tablet, and
// at desktop width (phone-width.js).
//
//   Phone (402×874, touch): the sidebar starts closed and the terminal has the
//   width; the help is not shown unasked; brought up (⌃⌥?), it names no keys to
//   dismiss it and no pointer, a tap anywhere dismisses it, and an Enter that
//   closes it still reaches the terminal. A sidebar opened on purpose stays open
//   across a reload of the tab; a new tab starts closed again.
//   Tablet (820×1180, touch only): sidebar open as on a desktop; the help shows
//   unasked, speaks touch, and a tap dismisses it.
//   Desktop (1400×860, mouse): unchanged — sidebar open, help shown unasked with
//   the ⌃⌥ wording, a click does not dismiss it, Enter is spent dismissing it.
//
// Run exactly like run.sh does, with DRIVER=verify-phone-width.js.
// Screenshots land in screenshots/phone-*.png for a human look.
const { chromium } = require('playwright');

// '#ttg-help': automation skips the first-run overlay unless asked (help-overlay.js)
// — so "not shown at phone width" is the page's choice, not the automation guard.
const URL = 'http://localhost:8090/#ttg-help';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const state = (page) => page.evaluate(() => {
  const m = window.splitManager;
  const help = document.querySelector('tmuxtogo-help');
  const sb = m.sidebar.getBoundingClientRect();
  const term = m.focusedUnit?.terminalEl?.getBoundingClientRect();
  // Is the middle of the terminal the terminal, or something drawn over it?
  const hit = term && document.elementFromPoint(term.left + term.width / 2, term.top + term.height / 2);
  const notes = [...help.shadowRoot.querySelectorAll('.note')].map((n) => n.textContent.replace(/\s+/g, ' ').trim());
  const intro = help.shadowRoot.querySelector('.note.intro');
  return {
    collapsed: m.sidebar.collapsed,
    sidebarW: Math.round(sb.width),
    termW: term ? Math.round(term.width) : 0,
    termOnTop: !!hit && m.focusedUnit.terminalEl.contains(hit),
    hitTag: hit ? hit.tagName.toLowerCase() : '',
    vw: innerWidth,
    mode: help.mode,
    touch: help._touch,
    intro: intro ? intro.textContent.replace(/\s+/g, ' ').trim() : '',
    introKbd: intro ? intro.querySelectorAll('kbd').length : 0,
    notes,
    anyFine: matchMedia('(any-pointer: fine)').matches,
  };
});
const showHelp = (page) => page.evaluate(() => document.querySelector('tmuxtogo-help').toggleSticky());
const termCenter = (page) => page.evaluate(() => {
  const r = window.splitManager.focusedUnit.terminalEl.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
});
async function touchTap(cdp, { x, y }) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await sleep(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(400);
}
// Arms a counter for the next `key` seen past the window's capture phase.
const watchKey = (page, key) => page.evaluate((k) => {
  window.__leaked = 0;
  document.addEventListener('keydown', (e) => { if (e.key === k) window.__leaked++; }, { capture: true, once: true });
}, key);
const leaked = (page) => page.evaluate(() => window.__leaked);
// The toolbar's own buttons, and whether each is really on screen and is what a tap
// at its middle lands on (not merely present in the DOM).
const TB = {
  sidebar: '.sidebar-toggle',
  fold: '.tbtn.fold',
  mode: '.mode',
  eye: 'button.pip-toggle[aria-label="Show or hide pinned windows"]',
};
// Pin or unpin the focused window: no toolbar button since 2026-11-17 (the sidebar's
// rows and the item menus pin); the chord ⌃⌥I runs this.
const pinFocused = async (page) => { await page.evaluate(() => window.splitManager.toggleFocusedInPreview()); await sleep(500); };
const tbtn = (page, key) => page.evaluate((sel) => {
  const tb = document.querySelector('tmuxtogo-toolbar');
  const b = tb.shadowRoot.querySelector(sel);
  if (!b) return null;
  const r = b.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
  const onScreen = r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
  const hit = onScreen ? tb.shadowRoot.elementFromPoint(x, y) : null;
  return { x, y, onScreen, hits: !!hit && b.contains(hit), right: Math.round(r.right) };
}, TB[key]);
const panel = (page) => page.evaluate(() => {
  const m = window.splitManager, sb = m.sidebar, r = sb.getBoundingClientRect();
  const hit = r.width ? document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(80, r.height / 2)) : null;
  const tb = document.querySelector('tmuxtogo-toolbar');
  const bar = document.querySelector('tmuxtogo-pip').shadowRoot.querySelector('.bar.on');
  const br = bar ? bar.getBoundingClientRect() : null;
  return {
    collapsed: sb.collapsed,
    // Open means drawn, inside the viewport, and on top where it is drawn.
    visible: r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth + 1 && !!hit && sb.contains(hit),
    tools: tb.toolsOpen,
    pageW: document.body.scrollWidth, vw: innerWidth,
    previewCount: tb.previewCount, previewHidden: tb.previewHidden,
    barVisible: !!br && br.width > 0 && br.height > 0 && br.left >= 0 && br.right <= innerWidth + 1 && getComputedStyle(bar).display !== 'none',
  };
});
// Taps a toolbar button where it is drawn, with a finger.
async function tapTb(cdp, page, key) {
  const b = await tbtn(page, key);
  if (!b) return null;
  await touchTap(cdp, b);
  await sleep(500);
  return b;
}
const keyWording = (s) => /tap\s*(⌃|ctrl)/i.test(s) || /(⌃⌥|Ctrl\s*Alt)\s*to dismiss/i.test(s);

async function context(browser, opts) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  return ctx;
}
async function open(ctx, errors) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return page;
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];

  // ---- Phone ----------------------------------------------------------------
  {
    const ctx = await context(browser, { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await open(ctx, errors);
    const cdp = await ctx.newCDPSession(page);
    let s = await state(page);
    await page.screenshot({ path: '/src/screenshots/phone-first-load.png' });
    check('phone: the sidebar starts closed', s.collapsed === true && s.sidebarW === 0, `collapsed=${s.collapsed} w=${s.sidebarW}`);
    check('phone: the terminal has the width', s.termW >= s.vw * 0.9, `term=${s.termW} vw=${s.vw}`);
    check('phone: nothing covers the terminal', s.termOnTop, `hit=${s.hitTag}`);
    check('phone: no help unasked on first connection', s.mode === null, `mode=${s.mode}`);

    await showHelp(page); await sleep(800);
    s = await state(page);
    await page.screenshot({ path: '/src/screenshots/phone-help.png' });
    check('phone: ⌃⌥? still shows the help', s.mode === 'sticky', `mode=${s.mode}`);
    check('phone: the help speaks touch', s.touch === true && /Tap anywhere to dismiss/.test(s.intro), s.intro);
    check('phone: it names no keys to dismiss it', !keyWording(s.intro) && !s.notes.some(keyWording), s.intro);
    check('phone: no note says to point', !s.notes.some((n) => /point here|Move the pointer/i.test(n)), JSON.stringify(s.notes));
    await touchTap(cdp, await termCenter(page));
    check('phone: a tap on the terminal dismisses it', (await state(page)).mode === null);

    await showHelp(page); await sleep(500);
    await watchKey(page, 'Enter');
    await page.keyboard.press('Enter'); await sleep(400);
    check('phone: Enter dismisses it', (await state(page)).mode === null);
    check('phone: …and that Enter still reached the page', (await leaked(page)) === 1);

    // An open panel chosen on purpose is kept across a reload of this tab.
    await page.evaluate(() => window.splitManager.sidebar.toggleCollapsed()); await sleep(400);
    await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(3500);
    s = await state(page);
    check('phone: a sidebar opened on purpose stays open after a reload', s.collapsed === false && s.sidebarW > 0, `collapsed=${s.collapsed} w=${s.sidebarW}`);
    await page.evaluate(() => window.splitManager.sidebar.toggleCollapsed()); await sleep(400);
    await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(3500);
    check('phone: closed again, it stays closed after a reload', (await state(page)).collapsed === true);
    const tab2 = await open(ctx, errors);
    check('phone: a new tab starts closed', (await state(tab2)).collapsed === true);

    // The toolbar's own toggles, tapped where they are drawn.
    const tcdp = await ctx.newCDPSession(tab2);
    let p;
    await tapTb(tcdp, tab2, 'sidebar'); p = await panel(tab2);
    check('phone: tapping ☰ opens the sidebar, on screen', p.collapsed === false && p.visible, JSON.stringify(p));
    await sleep(1000);
    check('phone: …and it stays open', (await panel(tab2)).visible);
    await tapTb(tcdp, tab2, 'sidebar');
    check('phone: tapping ✕ closes it', (await panel(tab2)).collapsed === true);

    await tapTb(tcdp, tab2, 'fold'); p = await panel(tab2);
    check('phone: ⋯ unfolds the tools', p.tools === true);
    check('phone: …and the page does not grow past the screen', p.pageW <= p.vw, `page=${p.pageW} vw=${p.vw}`);
    for (const k of ['fold', 'mode', 'sidebar']) {
      const b = await tbtn(tab2, k);
      check(`phone, tools out: ${k} is on screen and takes the tap`, !!b && b.onScreen && b.hits, JSON.stringify(b));
    }
    await tab2.screenshot({ path: '/src/screenshots/phone-tools-out.png' });
    await pinFocused(tab2); p = await panel(tab2);
    check('phone, tools out: pinning (⌃⌥I) puts the window in the preview, which is drawn on screen', p.previewCount === 1 && p.barVisible, JSON.stringify(p));
    await tab2.screenshot({ path: '/src/screenshots/phone-preview.png' });
    await tapTb(tcdp, tab2, 'sidebar'); p = await panel(tab2);
    check('phone, tools out: ☰ still opens the sidebar, uncovered (the tools fold away)', p.visible && p.tools === false, JSON.stringify(p));
    await tapTb(tcdp, tab2, 'sidebar');
    await tapTb(tcdp, tab2, 'fold');
    const eye = await tbtn(tab2, 'eye');
    check('phone, tools out: 👁 is on screen and takes the tap', !!eye && eye.onScreen && eye.hits, JSON.stringify(eye));
    await tapTb(tcdp, tab2, 'eye'); p = await panel(tab2);
    check('phone: 👁 hides the preview', p.previewHidden === true && !p.barVisible, JSON.stringify(p));
    await tapTb(tcdp, tab2, 'eye');
    check('phone: …and shows it again', (await panel(tab2)).barVisible);
    await tapTb(tcdp, tab2, 'fold');
    check('phone: › folds the tools away again', (await panel(tab2)).tools === false);
    await pinFocused(tab2);   // leave the preview as it was
    check('phone: the preview is empty again', (await panel(tab2)).previewCount === 0);
    await ctx.close();
  }

  // ---- Unfolded phone / landscape (720, touch): tools out with a preview -----
  // The width where the tools fit with nothing in the preview but not once the
  // preview's 👁 joins the toolbar.
  {
    const ctx = await context(browser, { viewport: { width: 720, height: 800 }, isMobile: true, hasTouch: true });
    const page = await open(ctx, errors);
    const cdp = await ctx.newCDPSession(page);
    // 720 is wider than phone width, so the first-run help is up ('#ttg-help'). A tap
    // dismisses it and ends at the help (tap-eater.js): it must not reach the ☰ under it.
    // Spend that tap first, so the taps below each do what they say.
    const before = await panel(page);
    check('720: the first-run help is up', (await state(page)).mode === 'sticky');
    await tapTb(cdp, page, 'sidebar');
    check('720: the tap that dismisses the help ends at the help (☰ under it untouched)',
      (await state(page)).mode === null && (await panel(page)).collapsed === before.collapsed);
    if ((await panel(page)).collapsed === false) await tapTb(cdp, page, 'sidebar');
    check('720: the next tap on ☰ reaches it (nothing left armed)', (await panel(page)).collapsed === true);
    await tapTb(cdp, page, 'fold');
    await pinFocused(page);
    let p = await panel(page);
    check('720: tools out with a preview: the page does not grow past the screen', p.previewCount === 1 && p.pageW <= p.vw, JSON.stringify(p));
    for (const k of ['fold', 'mode', 'eye', 'sidebar']) {
      const b = await tbtn(page, k);
      check(`720, tools out: ${k} is on screen and takes the tap`, !!b && b.onScreen && b.hits, JSON.stringify(b));
    }
    await tapTb(cdp, page, 'sidebar');
    check('720: ☰ opens the sidebar on screen', (await panel(page)).visible);
    await tapTb(cdp, page, 'sidebar');
    await pinFocused(page);
    await ctx.close();
  }

  // ---- Tablet, fingers only -------------------------------------------------
  {
    const ctx = await context(browser, { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await open(ctx, errors);
    const cdp = await ctx.newCDPSession(page);
    const s = await state(page);
    await page.screenshot({ path: '/src/screenshots/phone-tablet-help.png' });
    check('tablet: the sidebar starts open (wide enough)', s.collapsed === false, `collapsed=${s.collapsed}`);
    if (s.anyFine) {
      console.log('note: this Chromium reports a fine pointer under touch emulation; tablet touch-wording checks skipped');
    } else {
      check('tablet: the help shows unasked', s.mode === 'sticky', `mode=${s.mode}`);
      check('tablet: …speaking touch', s.touch === true && /Tap anywhere to dismiss/.test(s.intro) && !keyWording(s.intro), s.intro);
      await touchTap(cdp, await termCenter(page));
      check('tablet: a tap dismisses it', (await state(page)).mode === null);
    }
    await ctx.close();
  }

  // ---- Desktop: unchanged ---------------------------------------------------
  {
    const ctx = await context(browser, { viewport: { width: 1400, height: 860 } });
    const page = await open(ctx, errors);
    let s = await state(page);
    check('desktop: the sidebar starts open', s.collapsed === false && s.sidebarW > 0, `collapsed=${s.collapsed} w=${s.sidebarW}`);
    check('desktop: the help shows unasked', s.mode === 'sticky', `mode=${s.mode}`);
    check('desktop: with the ⌃⌥ wording', s.touch !== true && /Tap .*to dismiss/.test(s.intro) && s.introKbd > 0 && !/Tap anywhere/.test(s.intro), s.intro);
    await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(3500);
    s = await state(page);
    check('desktop: after a reload the sidebar is open as before', s.collapsed === false, `collapsed=${s.collapsed}`);
    const c = await termCenter(page);
    await page.mouse.click(c.x, c.y); await sleep(400);
    check('desktop: a click does not dismiss it', (await state(page)).mode === 'sticky');
    await watchKey(page, 'Enter');
    await page.keyboard.press('Enter'); await sleep(400);
    check('desktop: Enter dismisses it', (await state(page)).mode === null);
    check('desktop: …and that Enter is spent (never reached the page)', (await leaked(page)) === 0);
    // Unfolded on a wide screen, the tools stay in the toolbar itself (no tray).
    await page.evaluate(() => document.querySelector('tmuxtogo-toolbar')._toggleTools()); await sleep(500);
    const inline = await page.evaluate(() => {
      const tb = document.querySelector('tmuxtogo-toolbar');
      const t = tb.shadowRoot.querySelector('.tools');
      return { display: t && getComputedStyle(t).display, tray: !!tb.shadowRoot.querySelector('.tools.tray'), sw: tb.scrollWidth, w: tb.clientWidth };
    });
    check('desktop: unfolded tools stay in the toolbar', inline.display === 'contents' && !inline.tray && inline.sw <= inline.w, JSON.stringify(inline));
    await ctx.close();
  }

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

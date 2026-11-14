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

// '#wt-help': automation skips the first-run overlay unless asked (help-overlay.js)
// — so "not shown at phone width" is the page's choice, not the automation guard.
const URL = 'http://localhost:8090/#wt-help';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const state = (page) => page.evaluate(() => {
  const m = window.splitManager;
  const help = document.querySelector('webtmux-help');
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
const showHelp = (page) => page.evaluate(() => document.querySelector('webtmux-help').toggleSticky());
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
    await ctx.close();
  }

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

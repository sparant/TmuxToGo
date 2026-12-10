// Verification driver: the windows sidebar shown as one section (host bridge feature
// sidebarSections; resources/js/sidebar-sections.js, components/sidebar.js,
// host-bridge.js, panel-host.js).
//
// With a fake native host and touch:
//   • full screen (closed phone 382×678, panelFull): setSidebar on 'windows', 'marks',
//     'clipboard' — each alone: its heading in the full-screen head ("Windows", "Marks",
//     "Clipboard"), the other lists not drawn, the panel covering the display;
//     state.sidebarSection follows; the empty states ("No marks yet…", "Nothing copied
//     yet…" while every buffer is empty); a mark made with ⌃⌥M then shows in Marks;
//     toggleSidebar({ section }) switches while open and closes on the same one;
//   • the panel region (book half): showPanel('marks' / 'clipboard' / 'windows' /
//     'sidebar') — state.panel says it, the region shows that section alone (or
//     everything for 'sidebar');
//   • the floating sidebar (no panelFull, no region): setSidebar on 'clipboard' shows the
//     clipboard alone;
//   • an older host (toggleSidebar with no argument) gets everything, as before; and a
//     section is forgotten when the panel closes.
// BREAK=all serves sidebar-sections.js showing every part whatever the section: the
// alone checks must then fail.
//
// Run exactly like run.sh does, with DRIVER=verify-sidebar-sections.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const BASE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating' };
const FULL = { ...BASE, panelFull: true };
const BOOK = { ...BASE, sidebar: undefined, toolbarPlace: 'panel', panelRegion: { x: 487, y: 0, width: 464, height: 669 }, hinge: { x: 467, y: 0, width: 20, height: 669 } };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const state = (page) => page.evaluate(() => window.tmuxToGoHost.getState());

async function newPage(browser, vp, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  if (process.env.BREAK === 'all') {
    await ctx.route('**/js/sidebar-sections.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('  if (!s) return true;\n  return part === s;', '  return true;');
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

// What the sidebar draws now.
const look = (page) => page.evaluate(() => {
  const sb = window.splitManager.sidebar;
  const sr = sb.shadowRoot;
  const vis = (sel) => [...sr.querySelectorAll(sel)].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none'; });
  const r = sb.getBoundingClientRect();
  return {
    open: !sb.collapsed, section: sb.section || null,
    title: sr.querySelector('.full-title')?.textContent || '',
    windows: vis('.window-tab[data-win]'), sessions: vis('.session-tab'),
    marksH: vis('.marks-h'), marksTitle: sr.querySelector('.marks-h')?.textContent?.trim() || '', marks: vis('.mark-row'), marksEmpty: [...sr.querySelectorAll('.mempty')].map((e) => e.textContent.trim()).join(' '),
    clip: vis('.clipboard'), clipH: vis('.clip-h'), clipEmpty: sr.querySelector('.section-empty')?.textContent || '',
    view: vis('.view-row'), capture: vis('.capture-btn'), keyHints: vis('.mkeys') || [...sr.querySelectorAll('.note kbd, .mempty kbd')].some((e) => e.getBoundingClientRect().width > 0),
    hosted: document.documentElement.hasAttribute('data-ttg-hosted'),
    box: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
  };
});

async function fullCase(browser, errors) {
  const vp = { width: 382, height: 678 };
  const { ctx, page } = await newPage(browser, vp, FULL, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const hello = (await page.evaluate(() => window.__hostMsgs)).find((m) => m.type === 'hello');
  check('hello lists sidebarSections and setSidebar; state.sidebarSection null while closed',
    hello?.features?.includes('sidebarSections') && hello?.commands?.includes('setSidebar') && hello?.state?.sidebarSection === null, JSON.stringify(hello?.state));
  const allEmpty = await page.evaluate(() => window.splitManager.sidebar.marks?.length === 0);
  for (const [section, title] of [['windows', 'Windows'], ['marks', 'Captures'], ['clipboard', 'Clipboard']]) {
    check(`full screen: setSidebar on '${section}' answers true`, (await cmd(page, 'setSidebar', { open: true, section })) === true);
    await sleep(700);
    const l = await look(page);
    const st = await state(page);
    const alone = section === 'windows' ? l.windows && !l.marksH && !l.clip
      : section === 'marks' ? !l.windows && !l.sessions && !l.clip && (l.marks || /No captures yet/.test(l.marksEmpty))
        : !l.windows && !l.sessions && !l.marksH && !l.marks && l.clip;
    check(`full screen, ${section}: alone under the heading "${title}", covering the display; state says '${section}'`,
      l.open && l.title === title && alone && !l.view && l.box.width === 382 && l.box.height === 678 && st.sidebarSection === section,
      JSON.stringify({ l, st: st.sidebarSection }));
    if (section === 'marks') {
      check('full screen, marks: no section heading twice (the head says Captures)', !l.marksH, JSON.stringify(l));
      if (allEmpty) {
        check('full screen, marks: the empty state ("No captures yet", how to capture and to mark, on touch the reader\'s ⚑ and no chord)',
          /No captures yet/.test(l.marksEmpty) && /Capture copies/.test(l.marksEmpty) && /Mark/.test(l.marksEmpty) && /⚑/.test(l.marksEmpty) && !/Ctrl|Alt/.test(l.marksEmpty), l.marksEmpty);
      }
      await page.screenshot({ path: '/src/screenshots/verify/sidebar-section-marks.png' });
      check('full screen, marks: a Capture button, and no keystroke hints in the app on touch', l.capture && l.hosted && !l.keyHints, JSON.stringify(l));
      const before = await page.evaluate(() => window.splitManager.captures?.length || 0);
      const box = await page.evaluate(() => { const b = window.splitManager.sidebar.shadowRoot.querySelector('.capture-btn'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      if (box) await page.touchscreen.tap(box.x, box.y);
      await sleep(2500);
      const after = await page.evaluate(() => window.splitManager.captures?.length || 0);
      const l2 = await look(page);
      const rows = await page.evaluate(() => window.splitManager.sidebar.shadowRoot.querySelectorAll('.cap-row').length);
      check('full screen, marks: tapping Capture adds a capture; it is listed, the panel still open on Captures', after === before + 1 && rows >= 1 && l2.open && l2.section === 'marks' && !/No captures yet/.test(l2.marksEmpty), JSON.stringify({ before, after, rows, l2 }));
      await page.screenshot({ path: '/src/screenshots/verify/sidebar-section-marks-added.png' });
      await page.evaluate(() => { for (const m of [...(window.splitManager.marks?.marks || [])]) window.splitManager.removeMark?.(m.id); for (const c of [...(window.splitManager.captures || [])]) window.splitManager.deleteCapture?.(`cap:${c.id}`); });
      await sleep(300);
    }
    if (section === 'clipboard') {
      check('full screen, clipboard: no keystroke hints in the app on touch', !l.keyHints, JSON.stringify(l));
    }
    if (section === 'clipboard') {
      const empty = await page.evaluate(() => !(window.splitManager.sidebar.shadowRoot.querySelector('.btext:not(.bempty)')));
      if (empty) check('full screen, clipboard: the empty state ("Nothing copied yet")', /Nothing copied yet/.test(l.clipEmpty), l.clipEmpty);
      await page.screenshot({ path: '/src/screenshots/verify/sidebar-section-clipboard.png' });
    }
  }
  // Toggle with a section: switch while open, close on the same one.
  check('toggleSidebar({ section: windows }) while Clipboard is open switches to Windows', (await cmd(page, 'toggleSidebar', { section: 'windows' })) === true && (await look(page)).section === 'windows' && (await look(page)).open);
  await sleep(300);
  check('toggleSidebar({ section: windows }) again closes it; the section is forgotten', (await cmd(page, 'toggleSidebar', { section: 'windows' })) === true);
  await sleep(500);
  let l = await look(page);
  check('…closed, state.sidebarSection null', !l.open && (await state(page)).sidebarSection === null, JSON.stringify({ open: l.open, st: (await state(page)).sidebarSection }));
  // A mark, made as the page makes one (⌃⌥M), shows in Marks.
  await page.evaluate(() => window.splitManager.markHere());
  await sleep(2500);
  await cmd(page, 'setSidebar', { open: true, section: 'marks' });
  await sleep(700);
  l = await look(page);
  check('a mark made with ⌃⌥M shows in Marks alone', l.marks && !l.windows && !l.clip, JSON.stringify(l));
  // Closed (the mark's brief show — a peek — had it on screen before setSidebar opened it).
  await cmd(page, 'setSidebar', { open: false });
  await sleep(400);
  check('setSidebar({ open: false }) closes it (also after the mark\'s brief show)', !(await look(page)).open);
  // An older host: everything.
  await cmd(page, 'toggleSidebar');
  await sleep(700);
  l = await look(page);
  check('toggleSidebar with no argument (an older host): everything — windows, marks and clipboard, heading "Windows"', l.open && l.windows && l.marksH && l.clip && l.title === 'Windows' && (await state(page)).sidebarSection === 'all', JSON.stringify(l));
  check('…and with everything the sidebar\'s own list heading still says Marks', l.marksTitle.startsWith('Marks'), l.marksTitle);
  await cmd(page, 'toggleSidebar');
  await page.evaluate(() => { for (const m of [...(window.splitManager.marks?.marks || [])]) window.splitManager.removeMark?.(m.id); });
  await sleep(300);
  await ctx.close();
}

async function regionCase(browser, errors) {
  const { ctx, page } = await newPage(browser, { width: 951, height: 669 }, BOOK, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  for (const name of ['marks', 'clipboard', 'windows', 'sidebar']) {
    check(`region: showPanel('${name}') answers true`, (await cmd(page, 'showPanel', name)) === true);
    await sleep(600);
    const l = await look(page);
    const st = await state(page);
    const ok = name === 'marks' ? !l.windows && !l.clip && (l.marks || /No captures yet/.test(l.marksEmpty)) && l.marksTitle.startsWith('Captures')
      : name === 'clipboard' ? !l.windows && !l.marksH && l.clip
        : name === 'windows' ? l.windows && !l.marksH && !l.clip
          : l.windows && l.marksH && l.clip;
    check(`region, ${name}: state.panel '${name}', the region shows ${name === 'sidebar' ? 'everything' : 'that section alone'}`, l.open && ok && st.panel === name, JSON.stringify({ l, panel: st.panel }));
  }
  check('region: setSidebar({ open: true, section: clipboard }) shows it as the region\'s panel', (await cmd(page, 'setSidebar', { open: true, section: 'clipboard' })) === true && (await state(page)).panel === 'clipboard');
  await sleep(400);
  check('region: setSidebar({ open: false }) empties the region', (await cmd(page, 'setSidebar', { open: false })) === true && (await state(page)).panel === 'none');
  await ctx.close();
}

// The bottom reserve: a host whose bottom inset is 60 (the app's buttons) runs the
// region down to the screen's edge; every panel keeps its content above that, as
// Exposé does (--ttg-panel-pad-bottom, panel-region.js).
async function regionBottomCase(browser, errors) {
  const INSET = 60;
  const profile = { ...BOOK, insets: { ...Z, bottom: INSET } };
  const { ctx, page } = await newPage(browser, { width: 951, height: 669 }, profile, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const pad = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ttg-panel-pad-bottom'));
  check('bottom reserve: --ttg-panel-pad-bottom is the bottom inset', parseFloat(pad) === INSET, pad);
  // Exposé's reserve: the lowest content edge its grid leaves above the screen's bottom.
  check('bottom reserve: showPanel(expose) answers true', (await cmd(page, 'showPanel', 'expose')) === true);
  await sleep(800);
  const ex = await page.evaluate(() => {
    const e = document.querySelector('tmuxtogo-expose');
    const root = e?.shadowRoot;
    const items = [...(root?.querySelectorAll('.backdrop > *') || [])];
    const bottoms = items.map((i) => i.getBoundingClientRect().bottom);
    const bd = root?.querySelector('.backdrop');
    return { bottom: Math.max(0, ...bottoms), padding: bd ? parseFloat(getComputedStyle(bd).paddingBottom) : -1, h: innerHeight };
  });
  check('bottom reserve: Exposé keeps its content above the inset', ex.bottom <= ex.h - INSET + 0.5, JSON.stringify(ex));
  for (const name of ['windows', 'marks', 'clipboard', 'sidebar']) {
    await cmd(page, 'showPanel', name);
    await sleep(700);
    const m = await page.evaluate(() => {
      const sb = window.splitManager.sidebar;
      const sr = sb.shadowRoot;
      const hb = sb.getBoundingClientRect();
      const cs = getComputedStyle(sb);
      let low = 0;
      for (const el of sr.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) low = Math.max(low, r.bottom);
      }
      // the scroller's own visible bottom (its content scrolls inside it)
      // the host is the scroller (overflow-y: auto): its box is where rows stop
      return { hostBottom: hb.bottom, clip: hb.bottom, low, h: innerHeight };
    });
    check(`bottom reserve, ${name}: its scrolling box ends above the inset, like Exposé`,
      m.clip <= m.h - INSET + 0.5, JSON.stringify(m));
    await page.screenshot({ path: `/src/screenshots/verify/sidebar-bottom-${name}.png` });
  }
  await ctx.close();
}

async function floatingCase(browser, errors) {
  const { ctx, page } = await newPage(browser, { width: 1200, height: 800 }, { ...BASE, sidebar: 'floating' }, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await cmd(page, 'setSidebar', { open: false });
  await sleep(300);
  check('floating: setSidebar on clipboard answers true', (await cmd(page, 'setSidebar', { open: true, section: 'clipboard' })) === true);
  await sleep(600);
  const l = await look(page);
  check('floating: the clipboard alone', l.open && l.clip && !l.windows && !l.marksH, JSON.stringify(l));
  await page.screenshot({ path: '/src/screenshots/verify/sidebar-section-floating.png' });
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  await fullCase(browser, errors);
  await regionCase(browser, errors);
  await regionBottomCase(browser, errors);
  await floatingCase(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });

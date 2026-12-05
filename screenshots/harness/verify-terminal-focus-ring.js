// Verification driver for worklist item 293: the terminal wears the view-focus ring exactly
// while the keyboard focus is inside it (a lone view too); it goes away when focus moves to the
// sidebar or any other control and returns when focus comes back; in a split the focused view
// keeps a dimmed ring while the keys are elsewhere and only the view holding the keys is solid.
// Fails on a build without item 293 (no .has-keys: the lone view never shows the ring).
//
// Run exactly like run.sh does, with DRIVER=verify-terminal-focus-ring.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const tmux = (...a) => execFileSync('tmux', ['-S', '/tmp/wt.sock', ...a], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 120000).unref();

// What each region's ::before frame looks like right now: none | solid | dashed, with its opacity.
const rings = (page) => page.evaluate(() => window.splitManager._allViews().map((v) => {
  const cs = getComputedStyle(v.region, '::before');
  const on = cs.content !== 'none' && cs.content !== 'normal' && cs.borderTopStyle !== 'none' && parseFloat(cs.borderTopWidth) > 0;
  return on ? { style: cs.borderTopStyle, opacity: parseFloat(cs.opacity), cls: [...v.region.classList].filter((c) => /keys|focused|previewing/.test(c)).join(' ') } : null;
}));
const solid = (r) => !!r && r.style === 'solid' && r.opacity >= 0.9;

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, httpCredentials: { username: 'wt', password: 'wt' } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  // ---- single view
  await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = false; sb.overlay = false; sb.treeView = false; });
  await sleep(1500);
  await page.click('.region .xterm-screen', { position: { x: 60, y: 40 } });
  await sleep(300);
  let r = await rings(page);
  check('single view: clicking the terminal draws the solid ring', r.length === 1 && solid(r[0]), JSON.stringify(r));

  // Focus a control outside the terminal: the sidebar's first focusable element.
  // The first VISIBLE focusable control in the sidebar, reported only if the focus really landed on it.
  const focusSidebar = () => page.evaluate(async () => {
    const sb = window.splitManager.sidebar;
    // A terminal click closes an unpinned sidebar: open it again, as the person would.
    if (sb.collapsed) { sb.collapsed = false; sb.overlay = false; sb.treeView = false; await sb.updateComplete; await new Promise((r) => setTimeout(r, 600)); }
    const root = sb.shadowRoot;
    const els = [...root.querySelectorAll('input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
    for (const el of els) {
      el.focus();
      if (root.activeElement === el) return el.tagName + (el.className ? '.' + String(el.className).split(' ')[0] : '');
    }
    return 'NOFOCUS(' + els.length + ' candidates, collapsed=' + sb.collapsed + ')';
  });
  const tag = await focusSidebar();
  check('the sidebar took the focus', !tag.startsWith('NOFOCUS'), tag);
  await sleep(300);
  r = await rings(page);
  check(`single view: focus in the sidebar (${tag}) draws no ring`, r[0] === null, JSON.stringify(r));

  // Back to the terminal by Tab / Shift+Tab from the sidebar, as a keyboard user does.
  let back = false;
  for (let i = 0; i < 80 && !back; i++) {
    await page.keyboard.press('Tab');
    back = await page.evaluate(() => window.splitManager._allViews().some((v) => v.region.contains(document.activeElement)));
  }
  await sleep(300);
  r = await rings(page);
  check('single view: Tab back into the terminal brings the ring back', back && solid(r[0]), JSON.stringify(r));

  // ---- dashed: a focused sidebar row previewing the terminal's window
  const wid = tmux('new-window', '-d', '-P', '-F', '#{window_id}', '-t', 'scratch:', '-n', 'ringx').trim();
  await sleep(2500);
  await focusSidebar();
  // What a keyboard browse in the sidebar does: preview the window under the cursor, keep the focus in the panel.
  await page.evaluate(([id]) => { const sb = window.splitManager.sidebar; sb.previewWindowRow(id, 'scratch'); sb.focusPanel(); }, [wid]);
  let dashed = null;
  for (let i = 0; i < 20 && !dashed; i++) {
    await sleep(300);
    const rr = await rings(page);
    if (rr[0] && rr[0].style === 'dashed') dashed = rr;
  }
  check('single view: a focused sidebar control previewing the terminal draws the dashed ring', !!dashed, JSON.stringify(dashed || await rings(page)));
  await page.evaluate(() => window.splitManager.sidebar.endPreview());
  await sleep(600);
  await page.click('.region .xterm-screen', { position: { x: 60, y: 40 } });
  await sleep(300);

  // ---- item 296: a pointer pick puts the keys on what it shows; arrow browsing keeps them in the sidebar
  const keysIn = (page) => page.evaluate(() => {
    const sm = window.splitManager;
    const a = (function deep(d) { let e = d.activeElement; while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement; return e; })(document);
    return { inTerm: sm._allViews().some((v) => v.region.contains(a)), inSidebar: !!(a && (sm.sidebar === a || sm.sidebar.contains(a) || sm.sidebar.shadowRoot.contains(a))), tag: a ? a.tagName : '' };
  });
  const row = (id) => page.locator(`.window-tab[data-win="${id}"]`);
  const winOf = () => page.evaluate(() => window.splitManager.focusedUnit?.activeWindow || '');
  await focusSidebar();
  await sleep(300);
  const cur = await winOf();
  // Any row that is not the shown window (the new window may belong to a session the list does not show).
  const target = await page.evaluate(() => {
    const sb = window.splitManager.sidebar;
    const e = [...sb.shadowRoot.querySelectorAll('.window-tab[data-win]')].find((x) => !x.classList.contains('active') && x.getBoundingClientRect().width > 0);
    return e ? e.dataset.win : '';
  });
  console.log('FAIL? picked row', target);
  await row(target).first().click({ timeout: 8000 });
  await sleep(1200);
  let k = await keysIn(page);
  r = await rings(page);
  check('296: clicking a sidebar window row moves the keys to the terminal', k.inTerm && !k.inSidebar, JSON.stringify(k));
  check('296: ... and the terminal shows the solid ring', solid(r[0]), JSON.stringify(r));
  await page.keyboard.type('echo pk296typed', { delay: 20 });
  await sleep(600);
  const shown = await page.evaluate(() => {
    const b = window.splitManager.focusedUnit.terminal.buffer.active; let t = '';
    for (let i = 0; i < b.length; i++) t += (b.getLine(i)?.translateToString(true) || '') + '\n';
    return t.includes('pk296typed') ? true : JSON.stringify({ ae: (document.activeElement || {}).tagName, tail: t.trim().split('\\n').slice(-3), win: window.splitManager.focusedUnit.activeWindow });
  });
  check('296: ... and typing goes to the picked window' + (shown === true ? '' : ' ' + shown), shown === true || tmux('capture-pane', '-p', '-t', target).includes('pk296typed'));
  await page.keyboard.press('Control+u');

  // arrow browsing keeps the sidebar focus; Enter picks and moves it
  await focusSidebar();
  await page.evaluate(() => window.splitManager.sidebar.focusPanel());
  await sleep(400);
  await page.keyboard.press('ArrowUp');
  await sleep(600);
  k = await keysIn(page);
  check('296: arrow browsing keeps the focus in the sidebar', k.inSidebar && !k.inTerm, JSON.stringify(k));
  await page.keyboard.press('Enter');
  await sleep(1200);
  k = await keysIn(page);
  check('296: Enter moves the focus to the terminal like a click', k.inTerm && !k.inSidebar, JSON.stringify(k));

  // a recents tab click
  await focusSidebar();
  await sleep(300);
  const tab = page.locator('.rtab button.tab:not(.active)').first();
  if (await tab.count()) {
    await tab.click();
    await sleep(1200);
    k = await keysIn(page);
    check('296: clicking a recents tab moves the keys to the terminal', k.inTerm && !k.inSidebar, JSON.stringify(k));
  } else check('296: a recents tab exists to click', false);
  await page.click('.region .xterm-screen', { position: { x: 60, y: 40 } });
  await sleep(300);

  // ---- split
  await page.evaluate(() => window.splitManager.splitAdd());
  await sleep(2500);
  await page.click('.region .xterm-screen >> nth=0', { position: { x: 60, y: 40 } });
  await sleep(300);
  r = await rings(page);
  check('split: only the view holding the keys is solid', r.length === 2 && solid(r[0]) && r[1] === null, JSON.stringify(r));
  await page.click('.region >> nth=1 >> .xterm-screen', { position: { x: 60, y: 40 } });
  await sleep(300);
  r = await rings(page);
  check('split: clicking the other view moves the solid ring', r.length === 2 && r[0] === null && solid(r[1]), JSON.stringify(r));
  await focusSidebar();
  await sleep(300);
  r = await rings(page);
  check('split: keys elsewhere -> no view solid; the focused view stays, dimmed',
    r.length === 2 && !solid(r[0]) && !solid(r[1]) && r[1] && r[1].opacity < 0.9 && r[0] === null, JSON.stringify(r));

  await browser.close();
  const bad = results.filter((x) => !x.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

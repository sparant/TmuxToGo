// Verification driver for "the folded toolbar is just gear, recents, ⋯, NORMAL, ☰".
//
// Folded, the toolbar reads: gear, the recents tabs (and their overflow arrow), ⋯,
// NORMAL/COPY, the sidebar toggle — nothing else, even with a window in the preview
// (its 👁 show/hide is one of the tools now). Unfolded, ⌨ then Recent ▾ (with its clear ×) are the first things in the
// tools, ahead of split and the rest, and both still work. Folding closes an open
// Recent ▾ menu, as it does every other tool's menu.
//
// Run exactly like run.sh does, with DRIVER=verify-toolbar-left-tools.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const tb = (fn, arg) => page.evaluate(([f, a]) => {
  const el = document.querySelector('tmuxtogo-toolbar');
  return eval(f)(el, el.renderRoot, a);
}, [fn.toString(), arg]);

// What sits in the toolbar, in order, by a short name per item.
const layout = () => tb((el, rr) => {
  const name = (n) => {
    if (n.matches('.spin-wrap')) return 'gear';
    if (n.matches('.tbtn[aria-label="Keyboard shortcuts"]')) return 'kbd';
    if (n.matches('.label-wrap')) return 'recent';
    if (n.matches('.tabs')) return 'tabs';
    if (n.matches('.split-wrap')) return 'split';
    if (n.matches('.tbtn.fold')) return 'fold';
    if (n.matches('.mode')) return 'mode';
    if (n.matches('.sidebar-toggle')) return 'sidebar';
    if (n.matches('.pip-toggle[aria-label="Show or hide pinned windows"]')) return 'eye';
    if (n.matches('.pip-toggle')) return 'pip';
    if (n.matches('button:not(.oflow)')) return n.className || 'button';   // anything unexpected
    return null;
  };
  const out = [];
  const walk = (parent, inTools) => {
    for (const n of parent.children) {
      if (n.matches('.tools')) { walk(n, true); continue; }
      const k = name(n);
      if (k) out.push(inTools ? `tools:${k}` : k);
    }
  };
  walk(rr, false);
  return out;
});

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  // A window in the preview, so its 👁 show/hide exists somewhere.
  await page.evaluate(() => { const m = window.splitManager; const u = m.focusedUnit; m.pip.addWindow(u.layout.activeWindowId, {}); });
  await tb((el) => { el.toolsOpen = false; });
  await sleep(500);
  let l = await layout();
  check('folded: exactly gear, tabs, ⋯, NORMAL, ☰', JSON.stringify(l) === JSON.stringify(['gear', 'tabs', 'fold', 'mode', 'sidebar']), l.join(' '));
  check('folded: no ⌨ and no Recent ▾', !l.includes('kbd') && !l.includes('recent') && !l.some((x) => x.startsWith('tools:')), l.join(' '));
  check('folded: the tabs come right after the gear', l.indexOf('tabs') === l.indexOf('gear') + 1, l.join(' '));

  await tb((el, rr) => rr.querySelector('.tbtn.fold').click());
  await sleep(400);
  l = await layout();
  const tools = l.filter((x) => x.startsWith('tools:'));
  check('unfolded: ⌨ then Recent ▾ lead the tools', tools[0] === 'tools:kbd' && tools[1] === 'tools:recent', tools.join(' '));
  check('unfolded: they come before split', tools.indexOf('tools:recent') < tools.indexOf('tools:split'), tools.join(' '));
  check('unfolded: the tools sit right of the tabs', l.indexOf('tabs') < l.indexOf('tools:kbd'), l.join(' '));
  // The pin/unpin ◳ is gone (2026-11-17: the sidebar and item menus pin): 👁 is the last tool.
  check('unfolded: 👁 show/hide is the last of the tools; no ◳', tools.includes('tools:eye') && tools.at(-1) === 'tools:eye' && !tools.includes('tools:pip'), tools.join(' '));
  const clear = await tb((el, rr) => !!rr.querySelector('.tools .label-wrap .label-clear'));
  check('Recent ▾ keeps its clear ×', clear);

  // ⌨ still opens the shortcuts list.
  await tb((el, rr) => rr.querySelector('.tbtn[aria-label="Keyboard shortcuts"]').click());
  await sleep(400);
  const sc = await page.evaluate(() => {
    const s = window.splitManager?.shortcuts;
    return !!(s && (s.open || s.visible || s.hasAttribute?.('open')));
  });
  check('⌨ opens the shortcuts list', sc);
  await page.evaluate(() => window.splitManager?.shortcuts?.toggle());
  await sleep(300);

  // Recent ▾ still opens its menu, and folding the tools closes it.
  await tb((el, rr) => rr.querySelector('.tools .label').click());
  await sleep(300);
  const menu = await tb((el, rr) => !!rr.querySelector('.label-menu'));
  check('Recent ▾ opens its menu', menu);
  await tb((el, rr) => rr.querySelector('.tbtn.fold').click());
  await sleep(300);
  const after = await tb((el, rr) => ({ open: el.labelMenuOpen, menu: !!rr.querySelector('.label-menu') }));
  check('folding closes the Recent ▾ menu', !after.open && !after.menu, JSON.stringify(after));

  if (process.env.SHOTS) {
    require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
    const bar = await page.locator('tmuxtogo-toolbar').boundingBox();
    await page.screenshot({ path: '/src/screenshots/verify/toolbar-folded.png', clip: bar });
    await tb((el) => { el.toolsOpen = true; });
    await sleep(400);
    await page.screenshot({ path: '/src/screenshots/verify/toolbar-unfolded.png', clip: await page.locator('tmuxtogo-toolbar').boundingBox() });
  }

  await page.evaluate(() => { const m = window.splitManager; for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await sleep(300);
  await browser.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });

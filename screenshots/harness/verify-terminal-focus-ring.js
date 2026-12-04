// Verification driver for worklist item 293: the terminal wears the view-focus ring exactly
// while the keyboard focus is inside it (a lone view too); it goes away when focus moves to the
// sidebar or any other control and returns when focus comes back; in a split the focused view
// keeps a dimmed ring while the keys are elsewhere and only the view holding the keys is solid.
// Fails on a build without item 293 (no .has-keys: the lone view never shows the ring).
//
// Run exactly like run.sh does, with DRIVER=verify-terminal-focus-ring.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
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
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = false; });
  await sleep(300);
  await page.click('.region .xterm-screen', { position: { x: 60, y: 40 } });
  await sleep(300);
  let r = await rings(page);
  check('single view: clicking the terminal draws the solid ring', r.length === 1 && solid(r[0]), JSON.stringify(r));

  // Focus a control outside the terminal: the sidebar's first focusable element.
  const focusSidebar = () => page.evaluate(() => {
    const root = window.splitManager.sidebar.shadowRoot;
    const el = root.querySelector('input') || root.querySelector('button, [tabindex]');
    el.focus();
    return el.tagName;
  });
  const tag = await focusSidebar();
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

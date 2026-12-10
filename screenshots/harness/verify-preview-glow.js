// Verification driver for the unified preview glow.
//
// Whatever starts a preview — a recents tab, a sidebar row, a preview-bar tile, the
// ⌃⌥L switcher bar — the region showing it throbs the cyan frame, and every OTHER
// control on screen for the same window glows; the one the preview came from does not.
//
//   1. Pointing at a recents tab: the region frames cyan (no green dashed outline any
//      more); the tab is the dashed cursor, not glowing; the sidebar row and the tile
//      for that window glow.
//   2. Pointing at a sidebar row: the row is the cursor; the tab and the tile glow.
//   3. Pointing at a tile: the tile does not glow; the tab and the row do.
//   4. The ⌃⌥L switcher bar: the tab, the row and the tile all glow.
//   5. Ending the preview takes every glow and the frame away.
//   6. Every glow on screen is on the same beat: same cycle, same point in it — also
//      after a second has passed, and after the sidebar re-renders.
//
// Run exactly like run.sh does, with DRIVER=verify-preview-glow.js.
const { chromium } = require('playwright');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const OUT = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

// Where each surface's control for window `id` is, and how it is marked.
const state = (id) => mgr((m, wid) => {
  const tb = m.toolbar.shadowRoot;
  const name = (m._placements || []).find((p) => p.id === wid)?.name;
  const tab = [...tb.querySelectorAll('.tab')].find((t) => t.querySelector('.wname')?.textContent.trim() === name);
  const row = m.sidebar.shadowRoot.querySelector(`.window-tab[data-win="${wid}"]`);
  const tile = m.pip.shadowRoot.querySelector(`.ptile[data-window="${wid}"]`);
  const marks = (el, glow) => el ? { glow: el.classList.contains(glow), cursor: el.classList.contains('previewing') } : null;
  const u = m.focusedUnit;
  const frame = u ? getComputedStyle(u.region, '::before') : null;
  return {
    preview: m.hover.windowId,
    source: m.hover.source,
    held: !!u?.region.classList.contains('previewing'),
    frame: frame ? { color: frame.borderTopColor, anim: frame.animationName } : null,
    outline: u ? getComputedStyle(u.region).outlineStyle : '',
    tab: marks(tab, 'ttg-preview-glow'),
    row: marks(row, 'ttg-preview-glow'),
    tile: marks(tile, 'ttg-preview-glow-ring'),
  };
}, id);

// The centre of an element inside a component's shadow root.
const centre = (host, sel) => page.evaluate(([h, s]) => {
  const el = document.querySelector(h).shadowRoot.querySelector(s);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, [host, sel]);

async function pointAt(host, sel) {
  const c = await centre(host, sel);
  if (!c) throw new Error(`nothing at ${host} ${sel}`);
  await page.mouse.move(c.x, c.y, { steps: 4 });
  await sleep(1500);
}
async function pointAway() {
  await page.mouse.move(700, 600, { steps: 4 });
  await sleep(1200);
}

// Each running glow animation's position in its cycle, and where it is drawn.
const beats = () => page.evaluate(() => [document, ...['tmuxtogo-toolbar', 'tmuxtogo-sidebar', 'tmuxtogo-pip']
  .map((t) => document.querySelector(t).shadowRoot)].flatMap((r) => r.getAnimations())
  .filter((a) => ['holds-hovered-throb', 'ttg-preview-throb', 'ttg-preview-throb-ring'].includes(a.animationName))
  .map((a) => ({
    name: a.animationName,
    on: (a.effect?.target?.tagName || '').toLowerCase() + (a.effect?.pseudoElement || ''),
    t: Math.round(a.currentTime % 1800),
    start: a.startTime,
    dur: a.effect.getComputedTiming().duration,
  })));
// "Same beat" is the property that every glow is pinned to the document timeline's origin
// (startTime 0, see syncGlows) with the same 900 ms cycle: then they share one clock and
// one phase at any instant. Reading wall-clock phases and comparing them is a timing flake
// under load, so the driver waits for the pinning to settle (state, not a sleep) and
// checks the pin itself.
async function checkBeat(label, min) {
  const t0 = Date.now();
  let b = await beats();
  while (Date.now() - t0 < 8000 && !(b.length >= min && b.every((x) => x.start === 0))) {
    await page.waitForTimeout(50);
    b = await beats();
  }
  check(`${label}: ${b.length} glows on screen`, b.length >= min, JSON.stringify(b));
  check(`…all on the same beat`, b.every((x) => x.start === 0 && x.dur === 900), JSON.stringify(b));
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  fs.mkdirSync(OUT, { recursive: true });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  // Visit the dev session's windows so the strip holds tabs for them, put "build" in
  // the preview bar, and land on "tests" with the sidebar open and mounted.
  const wins = await mgr((m) => (m.focusedUnit.layout?.windows || []).map((w) => ({ id: w.id, name: w.name })));
  const byName = Object.fromEntries(wins.map((w) => [w.name, w.id]));
  await mgr((m) => {
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    m.pip.setHidden(false);
    m.pip.setEdge('bottom');
  });
  for (const w of wins) { await mgr((m, i) => m.goToWindow(i, ''), w.id); await sleep(1100); }
  await mgr((m, i) => m.goToWindow(i, ''), byName.build); await sleep(1200);
  await page.keyboard.press('Control+Alt+i'); await sleep(1200);
  await mgr((m, i) => m.goToWindow(i, ''), byName.tests); await sleep(1200);
  await mgr((m) => {
    if (m.sidebar.overlay) m.sidebar.toggleOverlay();
    m.sidebar.collapsed = false;
  });
  await sleep(1200);
  await pointAway();
  // A window in the preview bar gives up its recents tab, so no window has both: the
  // tab ↔ row pair is checked on "server", the tile ↔ row pair on "build".
  const B = byName.build;
  const S = byName.server;
  let s = await state(S);
  check('setup: tab and row for "server" are on screen', !!(s.tab && s.row), JSON.stringify(s));
  s = await state(B);
  check('setup: row and tile for "build" are on screen', !!(s.row && s.tile), JSON.stringify(s));

  // 1. recents tab
  const tabIdx = await page.evaluate((name) => [...document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelectorAll('.tab')]
    .findIndex((t) => t.querySelector('.wname')?.textContent.trim() === name), 'server');
  await pointAt('tmuxtogo-toolbar', `.tab:nth-child(${tabIdx + 1})`).catch(async () => {
    const c = await page.evaluate((i) => {
      const r = document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelectorAll('.tab')[i].getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, tabIdx);
    await page.mouse.move(c.x, c.y, { steps: 4 });
    await sleep(1500);
  });
  s = await state(S);
  check('recents tab: the preview is up, from the strip', s.preview === S && s.source === 'recents' && s.held, JSON.stringify(s));
  // The frame is the highlight cyan, or whatever the active theme maps it to
  // (term-theme.js CHROME: --ttg-c-4fd6ff).
  const frameColor = await page.evaluate(() => {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--ttg-c-4fd6ff').trim() || '#4fd6ff';
    const n = parseInt(v.slice(1), 16);
    return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
  });
  check('…the region throbs the highlight frame', s.frame.color === frameColor && s.frame.anim === 'holds-hovered-throb', JSON.stringify({ ...s.frame, want: frameColor }));
  check('…with no green dashed outline', s.outline !== 'dashed', s.outline);
  check('…the tab pointed at is the cursor, not glowing', s.tab.cursor && !s.tab.glow, JSON.stringify(s.tab));
  check('…the sidebar row glows', s.row.glow && !s.row.cursor, JSON.stringify(s.row));
  await checkBeat('recents tab', 2);
  await sleep(1300);
  await checkBeat('a second later', 2);
  await page.screenshot({ path: `${OUT}/preview-glow-from-tab.png` });
  await pointAway();

  // 2. sidebar rows
  await pointAt('tmuxtogo-sidebar', `.window-tab[data-win="${S}"]`);
  s = await state(S);
  check('sidebar row: the preview is up, from the sidebar', s.preview === S && s.source === 'sidebar' && s.held, JSON.stringify(s));
  check('…the row is the cursor, not glowing', s.row.cursor && !s.row.glow, JSON.stringify(s.row));
  check('…the recents tab glows', s.tab.glow && !s.tab.cursor, JSON.stringify(s.tab));
  await pointAway();
  await pointAt('tmuxtogo-sidebar', `.window-tab[data-win="${B}"]`);
  s = await state(B);
  check('sidebar row for a window in the bar: its tile glows', s.preview === B && s.tile.glow && !s.row.glow, JSON.stringify(s));
  await sleep(700);
  await checkBeat('sidebar row → tile ring', 2);
  check('…the tile ring is one of them', (await beats()).some((x) => x.name === 'ttg-preview-throb-ring'), JSON.stringify(await beats()));
  await pointAway();

  // 3. tile
  await pointAt('tmuxtogo-pip', `.ptile[data-window="${B}"]`);
  s = await state(B);
  check('tile: the preview is up, from the tile', s.preview === B && s.source === 'tile', JSON.stringify(s));
  check('…the tile does not glow', !s.tile.glow, JSON.stringify(s.tile));
  check('…the sidebar row does', s.row.glow, JSON.stringify(s.row));
  await page.screenshot({ path: `${OUT}/preview-glow-from-tile.png` });
  await pointAway();

  // 5. nothing left glowing
  s = await state(B);
  const s2 = await state(S);
  check('pointing away ends it: no frame, no glow', !s.preview && !s.held && !s.row.glow && !s.tile.glow && !s2.tab.glow && !s2.row.glow, JSON.stringify([s, s2]));

  // 4. the ⌃⌥L switcher: select "build" (walk order: tests, server, build, …)
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyL'); await sleep(400);
  await page.keyboard.press('KeyL'); await sleep(400);
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  await sleep(1500);
  const sel = await mgr((m) => m.hover.windowId);
  s = await state(sel);
  check('switcher: previewing from the switcher', s.source === 'switcher' && s.held, JSON.stringify(s));
  await sleep(2200);   // across a layout-poll re-render of the sidebar and the strip
  await checkBeat('switcher', 3);
  check('…every control for it on screen glows', s.row?.glow && (s.tab ? s.tab.glow : true) && (s.tile ? s.tile.glow : true) && (s.tab || s.tile), JSON.stringify(s));
  await page.screenshot({ path: `${OUT}/preview-glow-from-switcher.png` });
  await page.keyboard.press('Escape');
  await sleep(1200);
  s = await state(sel);
  check('Escape ends it: no frame, no glow', !s.held && !s.tab?.glow && !s.row?.glow, JSON.stringify(s));

  await mgr((m) => { for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

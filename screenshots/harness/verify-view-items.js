// Verification driver for view items (view-item.js): a scrollback reader's capture
// and a mark are remembered on the same surfaces a window is.
//
//   1. Opening a reader (the toolbar's ≣ button) gives its capture a recents tab, drawn with its glyph.
//   2. Choosing a mark from the copy panel gives the mark a tab of its own.
//   3. The ⌃⌥L switcher lists the reader and the mark among the windows.
//   4. The Exposé has a tile for each, and clicking one shows it.
//   5. Pointing at a reader's tab previews it; clicking it shows it in the focused view.
//   6. ⌃⌥P/N walk over the item tabs too.
//   7. × on an item tab forgets it from the strip only — the capture stays listed.
//   8. After a reload the mark's tab is still there (it persists); the capture's is
//      not (a capture lives in its page).
//
// Run exactly like run.sh does, with DRIVER=verify-view-items.js.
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

const recents = () => mgr((m) => m.recentItems.map((e) => e.id));
const tabs = () => mgr((m) => [...m.toolbar.shadowRoot.querySelectorAll('.rtab:not(.spare) .tab')].map((t) => ({
  cls: t.className, text: t.textContent.replace('×', '').trim(),
})));
const focused = () => mgr((m) => { const i = m.focusedItem(); return i ? { kind: i.kind || 'window', id: i.id } : null; });

async function chord(key, shift = false) {
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  if (shift) await page.keyboard.down('Shift');
  await page.keyboard.press(key);
  if (shift) await page.keyboard.up('Shift');
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 2400, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  fs.mkdirSync(OUT, { recursive: true });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  page.on('dialog', (d) => { console.log('DIALOG:', d.message()); d.dismiss(); });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await mgr((m) => { m.sidebar.collapsed = true; m.copySidebar && (m.copySidebar.collapsed = true); });
  // Visit two windows so the strip and the walk have windows in them.
  const wins = await mgr((m) => (m.focusedUnit.layout?.windows || []).map((w) => w.id));
  await mgr((m, id) => m.goToWindow(id), wins[1]); await sleep(1200);
  await mgr((m, id) => m.goToWindow(id), wins[0]); await sleep(1200);

  // 1. a reader
  await mgr((m) => m.openReader());   // the toolbar's reader button
  await sleep(2500);
  const f1 = await focused();
  check('opening a reader focuses it, whose item is a capture', f1?.kind === 'capture', JSON.stringify(f1));
  let r = await recents();
  check('the capture has a recents entry', r.some((id) => id.startsWith('cap:')), JSON.stringify(r));
  let t = await tabs();
  const capTab = t.find((x) => /\bcapture\b/.test(x.cls));
  check('…drawn as a tab with its glyph, active', !!capTab && capTab.text.startsWith('≣') && /\bactive\b/.test(capTab.cls), JSON.stringify(t));
  await page.screenshot({ path: `${OUT}/view-items-reader-tab.png` });

  // 2. a mark, set in the reader on the line in view, then chosen
  await mgr((m) => m.markHere()); await sleep(800);
  const markId = await mgr((m) => m.marks.marks[0]?.id || '');
  check('setup: a mark was set', !!markId, markId);
  await mgr((m, id) => m.chooseMark(id), markId); await sleep(1500);
  r = await recents();
  check('choosing the mark gives it a recents entry', r.includes(`mark:${markId}`), JSON.stringify(r));
  t = await tabs();
  await page.screenshot({ path: `${OUT}/view-items-mark-tab.png` });
  const fit = await mgr((m) => ({ fit: m.recentsFit, cap: m.recentsCap(), max: m.recentsMax, vis: m.visibleRecents().map((e) => e.id) }));
  check('…drawn as a mark tab', t.some((x) => /\bmark\b/.test(x.cls) && x.text.startsWith('⚑')), JSON.stringify(t) + ' ' + JSON.stringify(fit));
  check('the focused view now shows the mark', (await focused())?.id === `mark:${markId}`, JSON.stringify(await focused()));

  // Back to a live window, so the walk has somewhere to come from.
  await mgr((m, id) => m.goToWindow(id), wins[1]); await sleep(1500);
  check('setup: a live window is focused', (await focused())?.kind === 'window', JSON.stringify(await focused()));

  // 3. ⌃⌥L switcher lists the items
  await page.keyboard.down('Control'); await page.keyboard.down('Alt');
  await page.keyboard.press('KeyL'); await sleep(400);
  await page.keyboard.press('KeyL'); await sleep(600);
  await page.keyboard.up('Alt'); await page.keyboard.up('Control');
  await sleep(600);
  const boxes = await mgr((m) => ({ open: !!m.mruSwitcher.open, items: m.mruSwitcher.items.map((i) => i.id) }));
  check('the ⌃⌥L switcher lists the reader and the mark', boxes.open
    && boxes.items.some((id) => id.startsWith('cap:')) && boxes.items.includes(`mark:${markId}`), JSON.stringify(boxes));
  check('…the mark, last visited, is the first stop', boxes.items[1] === `mark:${markId}`, JSON.stringify(boxes.items));
  await page.screenshot({ path: `${OUT}/view-items-switcher.png` });
  await page.keyboard.press('Escape'); await sleep(800);
  // A single tap flips to the last thing viewed: the mark.
  await chord('KeyL'); await sleep(1500);
  check('one ⌃⌥L tap flips to the mark', (await focused())?.id === `mark:${markId}`, JSON.stringify(await focused()));
  await chord('KeyL'); await sleep(1500);
  check('…and the next tap back to the window', (await focused())?.kind === 'window', JSON.stringify(await focused()));

  // 4. Exposé tiles
  await mgr((m) => m.expose.openOverlay()); await sleep(2500);
  const tiles = await mgr((m) => [...m.expose.shadowRoot.querySelectorAll('.tile')].map((x) => x.dataset.window));
  check('the Exposé has a tile for the capture and the mark',
    tiles.some((id) => id.startsWith('cap:')) && tiles.includes(`mark:${markId}`), JSON.stringify(tiles));
  await page.screenshot({ path: `${OUT}/view-items-expose.png` });
  const capTile = tiles.find((id) => id.startsWith('cap:'));
  await mgr((m, id) => m.expose.shadowRoot.querySelector(`.tile[data-window="${id}"]`).click(), capTile);
  await sleep(1500);
  check('clicking the capture tile shows the reader', (await focused())?.id === capTile, JSON.stringify(await focused()));

  // 5. hover + click a tab
  await mgr((m, id) => m.goToWindow(id), wins[1]); await sleep(1500);
  const markTab = await page.evaluateHandle(() => [...window.splitManager.toolbar.shadowRoot.querySelectorAll('.rtab:not(.spare)')]
    .find((x) => x.querySelector('.tab.mark')));
  await markTab.asElement().hover(); await sleep(1500);
  const prev = await mgr((m, id) => ({ p: m.previewingItem({ kind: 'mark', id: `mark:${id}` }), cls: m.toolbar.previewItemId }), markId);
  check('pointing at the mark tab previews it', prev.p && prev.cls === `mark:${markId}`, JSON.stringify(prev));
  await page.screenshot({ path: `${OUT}/view-items-tab-preview.png` });
  await markTab.asElement().click(); await sleep(1500);
  check('clicking it shows the mark in the focused view', (await focused())?.id === `mark:${markId}`, JSON.stringify(await focused()));
  await page.mouse.move(800, 600); await sleep(800);

  // 6. ⌃⌥N walks onto item tabs too
  const order = await mgr((m) => m.visibleRecents().map((e) => e.id));
  const at = order.indexOf(`mark:${markId}`);
  await chord('KeyN'); await sleep(1500);
  const after = (await focused())?.id;
  check('⌃⌥N steps to the next tab along, from the mark', after === order[(at + 1) % order.length], `${JSON.stringify(order)} → ${after}`);

  // 7. × on the capture tab
  const capId = (await recents()).find((id) => id.startsWith('cap:'));
  await mgr((m, id) => m.removeRecent(m.recentItems.find((e) => e.id === id)), capId); await sleep(500);
  r = await recents();
  const still = await mgr((m, id) => !!m._captureByKey(id), capId);
  check('× forgets the capture from the strip', !r.includes(capId), JSON.stringify(r));
  check('…but the capture itself is kept', still);
  // Visit it again so it has a tab for the reload check.
  await mgr((m, id) => m.pickItem({ kind: 'capture', id }), capId); await sleep(1200);
  check('picking it again brings its tab back', (await recents()).includes(capId));

  // 8. reload
  await sleep(1500);   // let the debounced @wt_state flush land
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(5000);
  r = await recents();
  check('after a reload the mark keeps its tab', r.includes(`mark:${markId}`), JSON.stringify(r));
  check('…and the capture, which lived in the old page, has none', !r.some((id) => id.startsWith('cap:')), JSON.stringify(r));

  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

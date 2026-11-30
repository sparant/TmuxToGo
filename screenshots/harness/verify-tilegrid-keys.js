// Verification driver (item 233, phase 3): KEYBOARD — Enter selects the cursor's window, the
// arrows walk the items and the page follows the cursor across pages, PageDown / PageUp turn a
// page. Real key presses. BREAK=nokeys swallows every key before the page sees it. PENDING:
// tilegrid-pending.js. Run like run.sh does, DRIVER=verify-tilegrid-keys.js.
const { runSurfaces, report, sleep } = require('./tilegrid-surfaces.js');

runSurfaces('keys', async (h, S, ctx) => {
  let r = await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  const key = r.axis === 'y' ? 'ArrowDown' : 'ArrowRight';
  const kb = h.page.keyboard;
  const press = async (k, n = 1) => { for (let i = 0; i < n; i++) { await kb.press(k); await sleep(60); } };
  await h.page.evaluate(() => document.activeElement?.blur?.());
  await h.goPage(S, 0);

  await press(key, 2);
  await press('Enter');
  await sleep(900);
  let win = await h.home();
  report(S.id, 'arrows-then-enter-select', win !== ctx.home, `window ${win}, was ${ctx.home}`);
  await h.reopen();
  await h.goHome(ctx.home);
  await h.page.evaluate(() => document.activeElement?.blur?.());
  await h.goPage(S, 0);

  const perPage = Math.max(2, r.tiles.filter((t) => t.vis).length);
  await press(key, perPage + 2);
  let x = await h.settle(S, 2500);
  report(S.id, 'arrows-cross-pages', x.page >= 1 && x.aligned, `${perPage + 2} presses: page ${x.page}, aligned ${x.aligned}`);
  await h.reopen();
  await h.goPage(S, 0);
  await press('PageDown');
  x = await h.settle(S, 2500);
  report(S.id, 'pagedown-turns-a-page', x.page === 1 && x.aligned, `page ${x.page}, aligned ${x.aligned}`);
  await h.goPage(S, 1);
  await press('PageUp');
  x = await h.settle(S, 2500);
  report(S.id, 'pageup-turns-back', x.page === 0 && x.aligned, `page ${x.page}, aligned ${x.aligned}`);
  await h.page.keyboard.press('Escape');
});

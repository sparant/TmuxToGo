// Verification driver (item 233, phase 3): SELECT — a swipe along the flow selects nothing; a
// tap selects the tile's window and no compat click reaches what is under the surface (a click
// outside the surface's own element). Real CDP touches. BREAK=notap makes the tiles take no
// pointer. PENDING: tilegrid-pending.js. Run like run.sh does, DRIVER=verify-tilegrid-select.js.
const { runSurfaces, report, sleep, centre } = require('./tilegrid-surfaces.js');

runSurfaces('select', async (h, S, ctx) => {
  let r = await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  // From the first page (the strip opens on the page of the window you are on).
  await h.goPage(S, 0);
  r = await h.read(S);
  const vis = r.tiles.filter((t) => t.vis && t.id && t.id !== ctx.home);
  const target = vis[1] || vis[0];
  // a swipe along the flow axis is a pan, not a choice
  const c = centre(vis[0]);
  const to = r.axis === 'y' ? { x: c.x, y: c.y - 70 } : { x: c.x - 70, y: c.y };
  await h.swipe(c, to, 6);
  await sleep(700);
  const afterSwipe = await h.home();
  report(S.id, 'swipe-selects-nothing', afterSwipe === ctx.home, `window ${afterSwipe}, was ${ctx.home}`);
  r = await h.read(S);
  const now = r.tiles.filter((x) => x.vis && x.id && x.id !== ctx.home);
  const t = now.find((x) => x.id === target.id) || now[1] || now[0];
  await h.page.evaluate(() => { window.__clicks = []; });
  const p = centre(t);
  await h.down(p); await sleep(60); await h.up();
  await sleep(1100);
  const win = await h.home();
  report(S.id, 'tap-selects', win === t.id, `window ${win}, want ${t.id}`);
  const clicks = await h.page.evaluate(() => window.__clicks);
  const stray = clicks.filter((k) => !k.host.includes(r.hostTag));
  report(S.id, 'compat-click-cancelled', stray.length === 0, `${stray.length} click(s) outside ${r.hostTag}: ${JSON.stringify(stray.slice(0, 2).map((k) => k.t))}`);
  await h.reopen();
});

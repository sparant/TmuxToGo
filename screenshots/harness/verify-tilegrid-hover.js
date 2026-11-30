// Verification driver (item 233, phase 3): HOVER — a real mouse over a tile previews its window
// (Exposé full screen is the one that does not: Q4), moving to another tile retargets, the tile
// the pointer is on does not glow (the SOURCE rule), leaving restores the view. Mouse poses:
// the desktop window with the region (book surfaces) and without (closed surfaces). BREAK=notap
// makes the tiles take no pointer. PENDING: tilegrid-pending.js. Run like run.sh does,
// DRIVER=verify-tilegrid-hover.js.
const { runSurfaces, report, sleep, centre } = require('./tilegrid-surfaces.js');

async function until(h, S, pred, ms = 2200) {
  const t0 = Date.now(); let r;
  while (Date.now() - t0 < ms) { r = await h.read(S); if (r.ok && pred(r)) return r; await sleep(120); }
  return r || { preview: '', tiles: [] };
}

runSurfaces('hover', async (h, S, ctx) => {
  const r = await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  const vis = r.tiles.filter((t) => t.vis && t.id && t.id !== ctx.home);
  const [a, b] = [vis[0], vis[1]];
  const m = h.page.mouse;
  await m.move(2, 2);
  await sleep(200);
  const ca = centre(a);
  await m.move(ca.x, ca.y, { steps: 4 });
  if (S.hover === 'none') {
    const x = await until(h, S, (y) => !!y.preview, 1500);
    report(S.id, 'hover-previews', !x.preview, `preview ${x.preview || '(none)'}, expected none (Q4)`);
    return;
  }
  let x = await until(h, S, (y) => y.preview === a.id);
  report(S.id, 'hover-previews', x.preview === a.id, `preview ${x.preview || '(none)'}, want ${a.id}`);
  const on = x.tiles.find((t) => t.id === a.id);
  report(S.id, 'source-does-not-glow', !!on && !on.glow, `glow ${on && on.glow}`);
  const cb = centre(b);
  await m.move(cb.x, cb.y, { steps: 4 });
  x = await until(h, S, (y) => y.preview === b.id);
  report(S.id, 'retargets', x.preview === b.id, `preview ${x.preview || '(none)'}, want ${b.id}`);
  await m.move(2, 2, { steps: 6 });
  x = await until(h, S, (y) => !y.preview && y.win === ctx.home, 2500);
  report(S.id, 'leave-restores', !x.preview && x.win === ctx.home, `preview ${x.preview || '(none)'}, window ${x.win}, home ${ctx.home}`);
}, { mouse: true });

// Verification driver (item 233, phase 3): LAYOUT of every tile surface — the flow axis is the
// bar's edge (bars) or the container's long side (panels; sidebar rows always down, the strip
// always along), every tile on the shown page is inside the container, and the tile size is
// constant (Pinned: also over 1, 4 and 14 items). PENDING lists what the surfaces do differently
// today (tilegrid-pending.js). BREAK=size shrinks every second tile. Run like run.sh does, with
// DRIVER=verify-tilegrid-layout.js.
const { runSurfaces, report, sleep } = require('./tilegrid-surfaces.js');
const same = (a, b) => Math.abs(a - b) <= 1;

runSurfaces('layout', async (h, S) => {
  const r = await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  const want = S.axis === 'edge' ? (['top', 'bottom'].includes(r.edge) ? 'x' : 'y') : S.axis === 'long' ? (r.box.w > r.box.h ? 'x' : 'y') : S.axis;
  report(S.id, 'axis', r.axis === want, `measured ${r.axis}, want ${want} (box ${r.box.w}×${r.box.h}, edge ${r.edge}, pages ${r.pages})`);
  const vis = r.tiles.filter((t) => t.vis);
  // A continuous list (the sidebar, item 251) runs on past the column's ends: across the flow only.
  const inside = (t) => t.x >= r.box.x - 1 && t.x + t.w <= r.box.x + r.box.w + 1 && (S.flow === 'continuous' || (t.y >= r.box.y - 1 && t.y + t.h <= r.box.y + r.box.h + 1));
  report(S.id, 'on-page', vis.length >= (S.kind === 'bar' ? 1 : 2) && vis.every(inside),
    JSON.stringify(vis.slice(0, 3).map((t) => [t.x, t.y, t.w, t.h])) + ` box ${JSON.stringify(r.box)}`);
  const all = r.tiles.filter((t) => t.w > 0);
  const t0 = all[0];
  const ok = all.every((t) => same(t.h, t0.h) && (S.size === 'height' || same(t.w, t0.w)));
  report(S.id, 'tile-size', ok, JSON.stringify([...new Set(all.map((t) => `${t.w}×${t.h}`))].slice(0, 5)));
  if (S.pin) {
    // the same size for 1, 4 and 14 items (fixed; no stretching)
    const sizes = [];
    for (const n of [1, 4, 14]) {
      await h.page.evaluate(([n]) => {
        const m = window.splitManager, l = m.focusedUnit.layout;
        for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
        for (const w of l.windows.slice(1, 1 + n)) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
      }, [n]);
      await sleep(500);
      if (S.id === 'pinned-full') await h.cmd('setPreviewShown', true);
      const x = await h.readUntil(S, (y) => y.tiles.length === n, 3000);
      sizes.push(x.tiles[0] ? `${x.tiles[0].w}×${x.tiles[0].h}` : 'none');
    }
    report(S.id, 'size-over-counts', new Set(sizes).size === 1 && !sizes.includes('none'), JSON.stringify(sizes));
  }
});

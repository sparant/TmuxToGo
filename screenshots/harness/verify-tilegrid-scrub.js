// Verification driver (item 233, phase 3): HOLD-AND-SLIDE SCRUB — nothing before the hold, one hold
// time for every surface (past 300 ms, Q3), sliding onto another tile previews it, lifting
// restores the view; a still hold then lift ends the preview on tiles and keeps it on lists
// (Q3, S.holdLift). Real CDP touches. BREAK=notap makes the tiles take no pointer. PENDING:
// tilegrid-pending.js. Run like run.sh does, DRIVER=verify-tilegrid-scrub.js.
const { runSurfaces, report, sleep, centre, HOLD } = require('./tilegrid-surfaces.js');

async function until(h, S, pred, ms = 1800) {
  const t0 = Date.now(); let r;
  while (Date.now() - t0 < ms) { r = await h.read(S); if (r.ok && pred(r)) return r; await sleep(100); }
  return r || { preview: '', tiles: [] };
}

runSurfaces('scrub', async (h, S, ctx) => {
  await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  // From the first page (the strip opens on the page of the window you are on).
  await h.goPage(S, 0);
  const dismiss = h.dismiss;
  // fresh each time: the strip reorders by recency as windows are touched
  const pick = async () => {
    const r = await h.read(S);
    const vis = r.tiles.filter((t) => t.vis && t.id && t.id !== ctx.home);
    return { a: vis[0], b: vis[1], ca: centre(vis[0]), cb: vis[1] && centre(vis[1]) };
  };
  let { a, b, ca, cb } = await pick();

  await h.down(ca); await sleep(150);
  let x = await h.read(S);
  report(S.id, 'nothing-before-the-hold', !x.preview, `preview ${x.preview || '(none)'} at 150 ms`);
  await h.cancel(); await sleep(400);

  ({ a, b, ca, cb } = await pick());
  await h.down(ca); await sleep(HOLD);
  x = await h.read(S);
  report(S.id, 'hold-previews', x.preview === a.id, `preview ${x.preview || '(none)'} at ${HOLD} ms, want ${a.id}`);
  await sleep(200); // past the longest hold in use (450 ms): the steps below start from a held finger on every surface
  if (b) {
    await h.slide(ca, cb, 8, 30);
    x = await until(h, S, (y) => y.preview === b.id);
    report(S.id, 'slide-follows', x.preview === b.id, `preview ${x.preview || '(none)'}, want ${b.id}`);
  } // else: one tile per page (the docked bar): the next tile is a page away, the edge driver covers it
  await h.up();
  x = await until(h, S, (y) => !y.preview && y.win === ctx.home, 2000);
  report(S.id, 'lift-restores', !x.preview && x.win === ctx.home, `preview ${x.preview || '(none)'}, window ${x.win}, home ${ctx.home}`);
  await dismiss();

  ({ a, b, ca, cb } = await pick());
  await h.down(ca); await sleep(HOLD + 250); await h.up();
  await sleep(700);
  x = await h.read(S);
  const want = S.holdLift === 'keep' ? a.id : '';
  report(S.id, 'still-hold-lift', x.preview === want && x.win === ctx.home, `holdLift ${S.holdLift}: preview ${x.preview || '(none)'}, want ${want || '(none)'}; window ${x.win}, home ${ctx.home}`);
  await dismiss();
});

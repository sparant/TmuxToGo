// Verification driver (item 233, phase 3; item 277): HOLD, THEN SLIDE TO LOOK — nothing before the
// hold, one hold time for every surface (past 300 ms, Q3), sliding onto another tile previews it,
// lifting restores the view; a still hold then lift ends the preview on tiles and keeps it on lists
// (Q3, S.holdLift). Real CDP touches. BREAK=notap makes the tiles take no pointer. PENDING:
// tilegrid-pending.js. Run like run.sh does, DRIVER=verify-tilegrid-scrub.js.
//
// Item 277. The user (2026-12-03), asked whether the panels should also wait for a hold: "Yes.
// They might be just scrolling the panel around. There should be a pause before beginning to show
// previews on a tap hold. But once showing previews they should be able to scroll and pan the page
// to continue to show previews without additional hold." And: "Without additional pause time I
// mean." So, on EVERY surface (the panels and the bars alike):
//   nothing-before-the-hold  a still finger shows nothing until the hold (read at 240 ms: past the
//                            preview's 220 ms enter dwell, before the 300 ms hold);
//   drag-along-before-hold   a quick drag along the flow before the hold scrolls the surface (when
//                            it has pages to scroll) and never previews — not while it moves, not
//                            when the finger then stays still past the hold time, not at the lift;
//   drag-across-before-hold  a quick drag across the flow (onto the next tile across, or off a bar)
//                            before the hold never previews either (233's slide-to-look is gone);
//   first-move-switches      once the hold has started preview mode, the preview switches to the
//                            next tile on the FIRST move event over it: read right after that one
//                            move, with no wait (no per-tile dwell or debounce);
// and, as before, hold-previews, slide-follows, lift-restores, still-hold-lift. The edge page turn
// while previewing is verify-tilegrid-edge.js's; a tap selecting, verify-tilegrid-select.js's.
const { runSurfaces, report, sleep, centre, HOLD } = require('./tilegrid-surfaces.js');

async function until(h, S, pred, ms = 1800) {
  const t0 = Date.now(); let r;
  while (Date.now() - t0 < ms) { r = await h.read(S); if (r.ok && pred(r)) return r; await sleep(100); }
  return r || { preview: '', tiles: [] };
}
// The preview drawn now (HoverPreview's committed target), read with nothing else: cheap enough to
// read after every single move.
const shown = (h) => h.page.evaluate(() => window.splitManager.hover?._active?.windowId || '');
const inside = (t, p) => t && p.x >= t.x + 1 && p.x <= t.x + t.w - 1 && p.y >= t.y + 1 && p.y <= t.y + t.h - 1;

runSurfaces('scrub', async (h, S, ctx) => {
  await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  // From the first page (the strip opens on the page of the window you are on).
  await h.goPage(S, 0);
  const dismiss = h.dismiss;
  // fresh each time: the strip reorders by recency as windows are touched
  const pick = async () => {
    const r = await h.read(S);
    const vis = r.tiles.filter((t) => t.vis && t.id && t.id !== ctx.home);
    return { r, vis, a: vis[0], b: vis[1], ca: centre(vis[0]), cb: vis[1] && centre(vis[1]) };
  };
  let { a, b, ca, cb } = await pick();

  // Item 277: nothing shows until the hold itself (300 ms) — read just before it, past the
  // preview's enter dwell (220 ms), which once showed the press's tile before the hold.
  await h.down(ca); await sleep(240);
  let x = await h.read(S);
  report(S.id, 'nothing-before-the-hold', !x.preview, `preview ${x.preview || '(none)'} at 240 ms`);
  await h.cancel(); await sleep(400);

  // ---- item 277: a drag before the hold scrolls (along) or does nothing (across); never a look ----
  {
    const p = await pick();
    const r0 = p.r;
    const ax = r0.axis || (S.axis === 'x' ? 'x' : 'y');
    const len = r0.box ? (ax === 'x' ? r0.box.w : r0.box.h) : 200;
    const by = Math.max(60, Math.min(220, Math.round(len * 0.45)));
    // Along: from the visible tile farthest along the flow, the finger goes back along it (the
    // pages come forward) in six quick moves, staying on screen.
    const far = p.vis.reduce((m, t) => (ax === 'x' ? t.x > m.x : t.y > m.y) ? t : m, p.vis[0]);
    const st = centre(far);
    const lo = r0.box ? Math.max(ax === 'x' ? r0.box.x : r0.box.y, 0) + 8 : 8;
    const to = ax === 'x' ? { x: Math.max(lo, st.x - by), y: st.y } : { x: st.x, y: Math.max(lo, st.y - by) };
    const seen = [];
    await h.down(st); await sleep(30);
    for (let i = 1; i <= 6; i++) { await h.moveTo({ x: st.x + ((to.x - st.x) * i) / 6, y: st.y + ((to.y - st.y) * i) / 6 }); seen.push(await shown(h)); await sleep(16); }
    await sleep(HOLD + 400);            // then held still past every hold time: still no look
    seen.push(await shown(h));
    const held = await h.read(S);       // the finger still down: a snapping strip has not snapped back yet
    await h.up(); await sleep(500);
    seen.push(await shown(h));
    let r1 = await h.settle(S);
    const scrolled = Math.max(held.scroll, r1.scroll) > r0.scroll + 5;
    const canScroll = r0.pages > 1 && r0.scroll < (r0.total - r0.extent) - 5;
    report(S.id, 'drag-along-before-hold-scrolls-no-preview', seen.every((v) => !v) && (scrolled || !canScroll) && r1.win === ctx.home,
      `previews seen ${JSON.stringify(seen.filter(Boolean))}; scroll ${r0.scroll} → ${held.scroll} (finger down) → ${r1.scroll} (pages ${r0.pages}, can scroll ${canScroll}); window ${r1.win}, home ${ctx.home}`);
    await dismiss();
    await h.goPage(S, 0);

    // Across: onto the next tile across the flow when there is one, else off the bar.
    const q = await pick();
    const across = q.vis.find((t) => (ax === 'x' ? Math.abs(t.x - q.a.x) < 4 && t.y > q.a.y + 4 : Math.abs(t.y - q.a.y) < 4 && t.x > q.a.x + 4));
    const dest = across ? centre(across) : (ax === 'x' ? { x: q.ca.x, y: q.ca.y - 80 } : { x: q.ca.x + 80, y: q.ca.y });
    const seen2 = [];
    await h.down(q.ca); await sleep(30);
    for (let i = 1; i <= 6; i++) { await h.moveTo({ x: q.ca.x + ((dest.x - q.ca.x) * i) / 6, y: q.ca.y + ((dest.y - q.ca.y) * i) / 6 }); seen2.push(await shown(h)); await sleep(16); }
    await sleep(HOLD + 400);
    seen2.push(await shown(h));
    await h.up(); await sleep(500);
    seen2.push(await shown(h));
    r1 = await h.read(S);
    report(S.id, 'drag-across-before-hold-no-preview', seen2.every((v) => !v) && r1.win === ctx.home,
      `${across ? `onto ${across.id}` : 'off the surface'}: previews seen ${JSON.stringify(seen2.filter(Boolean))}; window ${r1.win}, home ${ctx.home}`);
    await dismiss();
    await h.goPage(S, 0);
  }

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

  // ---- item 277: in preview mode the next tile's preview comes on the first move over it ----
  // "Without additional pause time I mean." (user, 2026-12-03)
  ({ a, b, ca, cb } = await pick());
  if (b) {
    await h.down(ca);
    x = await until(h, S, (y) => y.preview === a.id, HOLD + 1500);
    const first = { moves: 0, at: null, got: '' };
    for (let i = 1; i <= 12 && !first.at; i++) {
      const p = { x: ca.x + ((cb.x - ca.x) * i) / 12, y: ca.y + ((cb.y - ca.y) * i) / 12 };
      await h.moveTo(p);
      first.moves = i;
      if (inside(b, p)) { first.at = p; first.got = await shown(h); }   // read at once: no wait
      else await sleep(16);
    }
    report(S.id, 'first-move-switches', x.preview === a.id && !!first.at && first.got === b.id,
      `held on ${a.id} (preview ${x.preview || '(none)'}); move ${first.moves} is the first over ${b.id}: preview then ${first.got || '(none)'}`);
    await h.up();
    await until(h, S, (y) => !y.preview, 2000);
    await dismiss();
  }

  ({ a, b, ca, cb } = await pick());
  await h.down(ca); await sleep(HOLD + 250); await h.up();
  await sleep(700);
  x = await h.read(S);
  const want = S.holdLift === 'keep' ? a.id : '';
  report(S.id, 'still-hold-lift', x.preview === want && x.win === ctx.home, `holdLift ${S.holdLift}: preview ${x.preview || '(none)'}, want ${want || '(none)'}; window ${x.win}, home ${ctx.home}`);
  await dismiss();
});

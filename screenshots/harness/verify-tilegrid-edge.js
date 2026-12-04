// Verification driver (item 233, phase 3): EDGE PAN — a hold-and-slide into the flow end's zone
// turns exactly one page, staying in the zone steps no more (no timer), leaving and re-entering
// steps again, the leading zone steps back, none past the last page. Both axes (the poses make
// panels tall and wide). Free pages (item 252) resting part way step to the boundary ahead (never
// past a part of a page); the sidebar (no pages, item 251) steps nothing. Real CDP touches. BREAK=noscroll stops the scroller. PENDING:
// tilegrid-pending.js. Run like run.sh does, DRIVER=verify-tilegrid-edge.js.
//
// Item 277: the page turn happens IN preview mode, and the look goes on after it with no new hold
// and no pause. The user (2026-12-03): "once showing previews they should be able to scroll and pan
// the page to continue to show previews without additional hold" — "Without additional pause time I
// mean." after-turn-looks-on-first-move: after the zone entry turned the page, the finger (still
// down, never held again) slides onto a tile of the new page, and that tile is the preview right
// after the move that reached it (read with no wait).
const { runSurfaces, report, sleep, centre, HOLD } = require('./tilegrid-surfaces.js');

runSurfaces('edge', async (h, S, ctx) => {
  const page = h.page;
  let r = await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  if (S.flow === 'continuous') {
    // No pages (item 251): a held slide into the end zone of the column's visible box scrolls the
    // column on by that box less a row, once per entry; the leading zone scrolls it back.
    await h.goPage(S, 0);
    const t = r.tiles.filter((y) => y.vis)[0];
    const p = centre(t), B0 = r.box;
    const bottom = Math.min(B0.y + B0.h, ctx.pose.vp.height) - 6;
    await h.down(p); await sleep(HOLD);
    await h.slide(p, { x: p.x, y: bottom }, 10, 30);
    await sleep(500);
    let x = await h.read(S);
    report(S.id, 'end-zone-scrolls-the-column-on', x.scroll > 0.4 * B0.h, `column scroll 0 → ${x.scroll} (box ${B0.h})`);
    const once = x.scroll;
    await sleep(800);
    x = await h.read(S);
    report(S.id, 'staying-steps-no-more', x.scroll === once, `scroll ${once} → ${x.scroll}`);
    await h.slide({ x: p.x, y: bottom }, { x: p.x, y: B0.y + B0.h / 2 }, 6, 30);
    await h.slide({ x: p.x, y: B0.y + B0.h / 2 }, { x: p.x, y: Math.max(B0.y, 0) + 6 }, 6, 30);
    await sleep(500);
    x = await h.read(S);
    report(S.id, 'leading-zone-scrolls-back', x.scroll < once, `scroll ${once} → ${x.scroll}`);
    await h.up();
    await h.dismiss();
    return;
  }
  const pages = r.pages;
  report(S.id, 'three-pages', pages >= 3 && !!r.axis, `pages ${pages}, axis ${r.axis}`);
  if (!r.axis || pages < 2) return;
  const ax = r.axis;
  const B = r.box;
  const along = (p, v) => (ax === 'x' ? { x: v, y: p.y } : { x: p.x, y: v });
  const lo = (ax === 'x' ? B.x : B.y), len = (ax === 'x' ? B.w : B.h);
  const Zend = lo + len - 6, Zstart = lo + 6, Zmid = lo + len / 2;
  const pick = async () => { const x = await h.readUntil(S, (y) => y.tiles.some((t) => t.vis), 2500); const t = x.tiles && x.tiles.filter((y) => y.vis)[0]; return t ? centre(t) : null; };
  const pg = async () => h.settle(S, 3000);

  await h.goPage(S, 0);
  const p0 = await pick();
  if (!p0) { report(S.id, 'zone-entry-one-page', false, 'no tile on page 1'); return; }
  await h.down(p0); await sleep(HOLD);
  await h.slide(p0, along(p0, Zend), 10, 30);
  let x = await pg();
  report(S.id, 'zone-entry-one-page', x.page === 1 && x.aligned, `page ${x.page}, aligned ${x.aligned}, scroll ${x.scroll}/${x.extent}`);
  const keep = x.scroll;
  await sleep(1000);
  x = await h.read(S);
  report(S.id, 'staying-steps-no-more', x.scroll === keep, `scroll ${keep} → ${x.scroll}`);
  const here = { x: ax === 'x' ? Zend : p0.x, y: ax === 'y' ? Zend : p0.y };
  await h.slide(here, along(here, Zmid), 6, 30);
  {
    // A tile of the new page near the middle: slide onto it, read the preview on arrival.
    const r1 = await h.read(S);
    const mid = along(here, Zmid);
    const vis = (r1.tiles || []).filter((t) => t.vis && t.id && t.id !== ctx.home);
    const tgt = vis.map((t) => ({ t, d: Math.hypot(centre(t).x - mid.x, centre(t).y - mid.y) })).sort((u, v) => u.d - v.d)[0]?.t;
    if (!tgt) report(S.id, 'after-turn-looks-on-first-move', false, 'no tile on the turned page');
    else {
      const c = centre(tgt);
      let got = '', n = 0;
      for (let i = 1; i <= 4; i++) {
        const q = { x: mid.x + ((c.x - mid.x) * i) / 4, y: mid.y + ((c.y - mid.y) * i) / 4 };
        await h.moveTo(q); n = i;
        if (q.x >= tgt.x + 1 && q.x <= tgt.x + tgt.w - 1 && q.y >= tgt.y + 1 && q.y <= tgt.y + tgt.h - 1) {
          got = await page.evaluate(() => window.splitManager.hover?._active?.windowId || '');   // at once
          break;
        }
        await sleep(16);
      }
      report(S.id, 'after-turn-looks-on-first-move', got === tgt.id, `page ${r1.page}: move ${n} reached ${tgt.id}, preview then ${got || '(none)'}`);
      await h.slide(c, along(here, Zmid), 4, 30);
    }
  }
  await h.slide(along(here, Zmid), along(here, Zend), 6, 30);
  x = await pg();
  report(S.id, 'reentry-steps-again', x.page === 2 && x.aligned, `page ${x.page}, aligned ${x.aligned}`);
  await h.slide(here, along(here, Zmid), 6, 30);
  await h.slide(along(here, Zmid), along(here, Zstart), 6, 30);
  x = await pg();
  report(S.id, 'leading-zone-steps-back', x.page === 1 && x.aligned, `page ${x.page}, aligned ${x.aligned}`);
  await h.up();
  await h.dismiss();

  if (S.flow === 'free') {
    // Resting part way (0.6 of page 1, nearest page 1): the end zone steps to page 1's boundary
    // ahead — page 1, not past it to page 2.
    await h.goPage(S, 0.6);
    const pp = await pick();
    await h.down(pp); await sleep(HOLD);
    await h.slide(pp, along(pp, Zend), 10, 30);
    x = await pg();
    report(S.id, 'part-way-steps-to-the-boundary-ahead', x.page === 1 && x.aligned, `from 0.6: page ${x.page}, aligned ${x.aligned}, scroll ${x.scroll}/${x.extent}`);
    await h.up();
    await h.dismiss();
  }

  await h.goPage(S, pages - 1);
  const p1 = await pick();
  if (!p1) { report(S.id, 'none-past-the-end', false, 'no tile on the last page'); return; }
  await h.down(p1); await sleep(HOLD);
  await h.slide(p1, along(p1, Zend), 10, 30);
  x = await pg();
  report(S.id, 'none-past-the-end', x.page === pages - 1 && x.aligned, `page ${x.page} of ${pages}, aligned ${x.aligned}`);
  await h.up();
  await h.dismiss();
});

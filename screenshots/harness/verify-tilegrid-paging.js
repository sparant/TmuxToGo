// Verification driver (item 233, phase 3): PAGING of every tile surface — fixed pages that snap
// on the flow axis, a dot per page (the strip: only while it pans), a tap on a dot jumps, a drag
// along the dots pans and lands on a page, a swipe along the flow lands on a page. Real CDP
// touches. BREAK=nosnap removes the snap, BREAK=nodots hides the dots, BREAK=noscroll stops the
// scroller. PENDING: tilegrid-pending.js. Run like run.sh does, DRIVER=verify-tilegrid-paging.js.
const { runSurfaces, report, sleep, centre } = require('./tilegrid-surfaces.js');

runSurfaces('paging', async (h, S) => {
  let r = await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  const pages = r.pages;
  report(S.id, 'pages', pages >= 2 && !!r.axis, `pages ${pages}, axis ${r.axis}, extent ${r.extent}, total ${r.total}`);
  report(S.id, 'snaps', !!r.axis && r.snap.includes(r.axis) && !r.snap.startsWith('none'), `scroll-snap-type ${r.snap}`);
  if (S.dots === 'always') {
    report(S.id, 'dots', pages >= 2 && r.dots.length === pages, `${r.dots.length} dots for ${pages} pages`);
  } else {
    report(S.id, 'no-dots-at-rest', r.dots.length === 0, `${r.dots.length} dots at rest`);
    const t = r.tiles.find((x) => x.vis);
    const c = centre(t);
    await h.down(c); await sleep(50);
    await h.slide(c, r.axis === 'y' ? { x: c.x, y: c.y - 60 } : { x: c.x - 60, y: c.y }, 5, 20);
    const during = await h.read(S);
    await h.up();
    report(S.id, 'dots-while-panning', during.dots.length === pages && pages >= 2, `${during.dots.length} dots for ${pages} pages while panning`);
    await h.settle(S);
  }
  if (S.dots === 'always' && r.dots.length >= 2) {
    const last = r.dots[r.dots.length - 1];
    await h.down(last); await sleep(50); await h.up();
    let x = await h.settle(S);
    report(S.id, 'dot-jump', x.page === r.dots.length - 1 && x.aligned && x.dots[x.page]?.on === true, `page ${x.page}/${r.dots.length}, aligned ${x.aligned}, lit ${x.dots.findIndex((d) => d.on)}`);
    await h.goPage(S, 0);
    const st = x.strip; // the finger moving toward the first dot brings later pages in (along the strip: under x pages, beside y pages)
    const tall = st.h > st.w;
    const a = tall ? { x: st.x + st.w / 2, y: st.y + st.h * 0.8 } : { x: st.x + st.w * 0.8, y: st.y + st.h / 2 };
    const b = tall ? { x: a.x, y: st.y + st.h * 0.1 } : { x: st.x + st.w * 0.1, y: a.y };
    await h.down(a); await sleep(50);
    await h.slide(a, b, 16, 25);
    await h.up();
    x = await h.settle(S);
    report(S.id, 'dot-drag', x.page >= 1 && x.aligned && x.dots[x.page]?.on === true, `page ${x.page}, aligned ${x.aligned}, lit ${x.dots.findIndex((d) => d.on)}`);
  } else if (S.dots === 'always') {
    report(S.id, 'dot-jump', false, 'no dots');
    report(S.id, 'dot-drag', false, 'no dots');
  }
  await h.goPage(S, 0);
  r = await h.read(S);
  const bc = centre(r.tiles.find((t) => t.vis));
  const d = Math.min(r.extent * 0.3, 140);
  const [from, to] = r.axis === 'y' ? [{ x: bc.x, y: bc.y + d }, { x: bc.x, y: bc.y - d }] : [{ x: bc.x + d, y: bc.y }, { x: bc.x - d, y: bc.y }];
  await h.swipe(from, to, 8);
  const x = await h.settle(S);
  report(S.id, 'swipe-lands-on-a-page', x.page >= 1 && x.aligned, `page ${x.page}, aligned ${x.aligned}, scroll ${x.scroll}/${x.extent}`);
});

// Verification driver (item 233, phase 3; items 251 and 252): PAGING of every tile surface — fixed
// pages on the flow axis with a dot per page (the strip: only while it pans), a tap on a dot jumps
// to its page. How the pages scroll is the surface's `flow` (tilegrid-surfaces.js):
//   free (item 252: Exposé, Pinned, Last used, the Work Queue): no snap; a drag along the dots
//        pans and stays where it is let go, the lit dot the nearest page; a swipe along the flow
//        moves the pages (a slow one stops where the finger stopped);
//   snap (the recents strip): the pages snap; a dots drag or a swipe lands on a page;
//   continuous (item 251: the Windows sidebar): no pages, no dots, no snap — covered by
//        verify-grid-flow.js.
// Real CDP touches. BREAK=nodots hides the dots, BREAK=noscroll stops the scroller (BREAK=nosnap
// removes the snap: only the strip's checks then fail). PENDING: tilegrid-pending.js. Run like
// run.sh does, DRIVER=verify-tilegrid-paging.js.
const { runSurfaces, report, sleep, centre } = require('./tilegrid-surfaces.js');

runSurfaces('paging', async (h, S) => {
  let r = await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  const pages = r.pages;
  const free = S.flow === 'free';
  report(S.id, 'pages', pages >= 2 && !!r.axis, `pages ${pages}, axis ${r.axis}, extent ${r.extent}, total ${r.total}`);
  if (free) report(S.id, 'no-snap', !!r.axis && /^none/.test(r.snap || 'none'), `scroll-snap-type ${r.snap}`);
  else report(S.id, 'snaps', !!r.axis && r.snap.includes(r.axis) && !r.snap.startsWith('none'), `scroll-snap-type ${r.snap}`);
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
  const lit = (x) => x.dots.findIndex((d) => d.on);
  if (S.dots === 'always' && r.dots.length >= 2) {
    const last = r.dots[r.dots.length - 1];
    await h.down(last); await sleep(50); await h.up();
    let x = await h.settle(S);
    report(S.id, 'dot-jump', x.page === r.dots.length - 1 && x.aligned && x.dots[x.page]?.on === true, `page ${x.page}/${r.dots.length}, aligned ${x.aligned}, lit ${lit(x)}`);
    await h.goPage(S, 0);
    const st = x.strip; // the finger moving toward the first dot brings later pages in (along the strip: under x pages, beside y pages)
    const tall = st.h > st.w;
    const a = tall ? { x: st.x + st.w / 2, y: st.y + st.h * 0.8 } : { x: st.x + st.w * 0.8, y: st.y + st.h / 2 };
    const b = tall ? { x: a.x, y: st.y + st.h * 0.1 } : { x: st.x + st.w * 0.1, y: a.y };
    await h.down(a); await sleep(50);
    await h.slide(a, b, 16, 25);
    const held = await h.read(S);
    await h.up();
    x = await h.settle(S);
    if (free) {
      report(S.id, 'dot-drag', x.scroll > 0 && Math.abs(x.scroll - held.scroll) <= 2 && lit(x) === x.page,
        `scroll ${held.scroll} when let go → ${x.scroll} (stays), page ${x.page}, lit ${lit(x)}`);
    } else {
      report(S.id, 'dot-drag', x.page >= 1 && x.aligned && x.dots[x.page]?.on === true, `page ${x.page}, aligned ${x.aligned}, lit ${lit(x)}`);
    }
  } else if (S.dots === 'always') {
    report(S.id, 'dot-jump', false, 'no dots');
    report(S.id, 'dot-drag', false, 'no dots');
  }
  await h.goPage(S, 0);
  r = await h.read(S);
  const bc = centre(r.tiles.find((t) => t.vis));
  const d = Math.min(r.extent * 0.3, 140);
  const [from, to] = r.axis === 'y' ? [{ x: bc.x, y: bc.y + d }, { x: bc.x, y: bc.y - d }] : [{ x: bc.x + d, y: bc.y }, { x: bc.x - d, y: bc.y }];
  if (free) {
    // a slow pan that stops before the lift: no fling, no snap — it rests where the finger left it
    await h.down(from); await sleep(40);
    await h.slide(from, to, 12, 30);
    await sleep(250);
    await h.up();
    const x = await h.settle(S);
    report(S.id, 'slow-pan-rests-part-way', x.scroll > 20 && !x.aligned && lit(x) === x.page,
      `scroll ${x.scroll}/${x.extent} (slid ${Math.round(2 * d)}), aligned ${x.aligned}, lit ${lit(x)}`);
  } else {
    await h.swipe(from, to, 8);
    const x = await h.settle(S);
    report(S.id, 'swipe-lands-on-a-page', x.page >= 1 && x.aligned, `page ${x.page}, aligned ${x.aligned}, scroll ${x.scroll}/${x.extent}`);
  }
}, { surfaces: (S) => S.flow !== 'continuous' });

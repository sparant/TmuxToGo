// Verification driver (item 252): how the tile grids flow.
//
// 251 (the Windows sidebar) is not here any more: its second pass took the sidebar off the tile
// grid (user, 2026-12-01: "i used to see the entire window name and now i see fixed width and ...
// after that"), so its swipe checks (a swipe on a row scrolls the list and hovers, arms or chooses
// nothing, quick and slow) are verify-sidebar-list.js's, on the sidebar's own list.
//
// 252 (user, 2026-12-01): "For the other expose/pins/last used etc. keep the pages - and small
// page indicator buttons - but allow them to continuously flow the view. So we can sit on partial
// pages." Exposé, Pinned, Last used and the Work Queue keep their pages and dots, with no snap: a
// scroll stops where it stops, the lit dot is the nearest page, a tap on a dot squares that page,
// and a tile on a part-shown page takes a tap.
//
// Surfaces and poses are tilegrid-surfaces.js's. Real CDP touches. BREAK=snap serves
// tile-grid.js with every surface snapping again: the rest checks must fail. Run exactly like run.sh does, with DRIVER=verify-grid-flow.js.
const { runSurfaces, report, sleep, centre } = require('./tilegrid-surfaces.js');

const IDS = ['expose-full', 'pinned-book', 'last-propped', 'queue-book'];

// BREAK=snap: tile-grid.js with the panels snapping again, as wave 12 had them (its flick is gone
// since item 277: a move before the hold pans on every surface).
if (process.env.BREAK === 'snap') {
  const { chromium } = require('playwright');
  const orig = chromium.launch.bind(chromium);
  chromium.launch = async (...a) => {
    const b = await orig(...a);
    const newContext = b.newContext.bind(b);
    b.newContext = async (...c) => {
      const ctx = await newContext(...c);
      await ctx.route('**/js/tile-grid.js', async (route) => {
        const res = await route.fetch();
        let body = await res.text();
        for (const [x, y] of [
          ["pages: true, snap: false, dots: true, wheel: true, keys: true };", 'pages: true, snap: true, dots: true, wheel: true, keys: true };'],
        ]) { if (!body.includes(x)) console.log(`BREAK: replacement did not apply: ${x}`); body = body.replace(x, y); }
        await route.fulfill({ response: res, body });
      });
      return ctx;
    };
    return b;
  };
}

const lit = (x) => x.dots.findIndex((d) => d.on);

async function free(h, S, ctx) {
  let r = await h.readUntil(S, (x) => x.tiles.length >= 6 && x.pages >= 3, 5000);
  report(S.id, 'pages-and-dots', r.pages >= 3 && r.dots.length === r.pages, `pages ${r.pages}, dots ${r.dots.length}`);
  // Rest at 1.4 pages: it stays, page 1's dot is lit; at 1.6, page 2's.
  let x = await h.goPage(S, 1.4);
  await sleep(1000);
  let y = await h.read(S);
  report(S.id, 'rests-part-way', Math.abs(y.scroll - 1.4 * y.extent) <= 2 && !y.aligned && y.scroll === x.scroll,
    `scroll ${x.scroll} → ${y.scroll} after 1 s (1.4 × ${y.extent})`);
  report(S.id, 'nearest-dot-lit', lit(y) === 1, `at 1.4 pages lit ${lit(y)}`);
  // A tap on a tile of the part-shown page (the later one: it starts past 0.6 of the box) selects
  // it, tapped in the middle of the part of it on screen.
  const ax = y.axis;
  const lo = ax === 'x' ? y.box.x : y.box.y, len = ax === 'x' ? y.box.w : y.box.h;
  const split = lo + 0.6 * len;          // page 2 starts here at 1.4 pages
  const shown = (t) => {
    const a0 = Math.max(t.x, y.box.x), a1 = Math.min(t.x + t.w, y.box.x + y.box.w);
    const b0 = Math.max(t.y, y.box.y), b1 = Math.min(t.y + t.h, y.box.y + y.box.h);
    return a1 - a0 >= 24 && b1 - b0 >= 24 ? { x: (a0 + a1) / 2, y: (b0 + b1) / 2 } : null;
  };
  const later = y.tiles.filter((t) => t.id && t.id !== ctx.home && shown(t) && (ax === 'x' ? t.x : t.y) >= split - 1);
  if (later.length) {
    const t = later[0];
    await h.down(shown(t)); await sleep(60); await h.up();
    await sleep(1100);
    const win = await h.home();
    report(S.id, 'tap-on-the-part-shown-page-selects', win === t.id, `window ${win}, want ${t.id}`);
    await h.goHome(ctx.home);
    await h.reopen();
    await h.readUntil(S, (z) => z.tiles.length >= 6, 4000);
  } else report(S.id, 'tap-on-the-part-shown-page-selects', false, `no whole tile past ${split} at 1.4 pages`);
  x = await h.goPage(S, 1.6);
  await sleep(600);
  y = await h.read(S);
  report(S.id, 'nearest-dot-lit-past-half', lit(y) === 2 && !y.aligned, `at 1.6 pages lit ${lit(y)}, aligned ${y.aligned}`);
  // A tap on the lit dot squares its page.
  const d = y.dots[2];
  if (d) {
    await h.down(d); await sleep(50); await h.up();
    x = await h.settle(S);
    report(S.id, 'dot-tap-squares-the-page', x.page === 2 && x.aligned && lit(x) === 2, `page ${x.page}, aligned ${x.aligned}, lit ${lit(x)}`);
  } else report(S.id, 'dot-tap-squares-the-page', false, 'no third dot');
  await h.goPage(S, 0);
}

runSurfaces('flow', async (h, S, ctx) => {
  await free(h, S, ctx);
}, { surfaces: (S) => IDS.includes(S.id) });

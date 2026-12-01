// Verification driver (items 251 and 252): how the tile grids flow.
//
// 251 (user, 2026-12-01): "The windows sidebar is paged now. I preferred the continuous flow for
// the windows side bar specifically." The sidebar's list has no pages, no snap and no dots: every
// row is laid out once and the panel's own column scrolls it, resting wherever it is left. And
// ("I can't swipe to scroll it because it tends to think I'm hovering on an item") a swipe that
// starts on a row scrolls the column at once and hovers, arms or chooses nothing.
//
// 252 (user, 2026-12-01): "For the other expose/pins/last used etc. keep the pages - and small
// page indicator buttons - but allow them to continuously flow the view. So we can sit on partial
// pages." Exposé, Pinned, Last used and the Work Queue keep their pages and dots, with no snap: a
// scroll stops where it stops, the lit dot is the nearest page, a tap on a dot squares that page,
// and a tile on a part-shown page takes a tap.
//
// Surfaces and poses are tilegrid-surfaces.js's. Real CDP touches. BREAK=snap serves
// tile-grid.js with every surface snapping and paged again (the sidebar too): the rest and
// no-pages checks must fail. Run exactly like run.sh does, with DRIVER=verify-grid-flow.js.
const { runSurfaces, report, sleep, centre } = require('./tilegrid-surfaces.js');

const IDS = ['expose-full', 'pinned-book', 'last-propped', 'queue-book', 'sidebar-book', 'sidebar-propped'];

// BREAK=snap: tile-grid.js as wave 12 had it (snap and flick on, the sidebar paged with dots).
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
          ["pages: true, snap: false, dots: true, flick: false, wheel: true, keys: true };", 'pages: true, snap: true, dots: true, flick: true, wheel: true, keys: true };'],
          ['...PANEL, pages: false, dots: false,', '...PANEL,'],
          ["holdLift: 'keep', flick: false, outerPan: 'y',", "holdLift: 'keep', flick: true, outerPan: 'y',"],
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

async function continuous(h, S, ctx) {
  const r = await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  const g = await h.page.evaluate(() => {
    const host = window.splitManager.sidebar.shadowRoot.querySelector('.window-tabs .tg-host');
    const sc = host?.querySelector('.tg-scroller');
    return host ? {
      paged: host.hasAttribute('data-paged'),
      dots: host.querySelectorAll('.tg-dot').length,
      pages: [...new Set([...host.querySelectorAll('.tg-cell')].map((c) => c.dataset.page))],
      snap: getComputedStyle(sc).scrollSnapType,
      inner: sc.scrollHeight - sc.clientHeight,
    } : null;
  });
  report(S.id, 'no-pages-no-dots', !!g && !g.paged && g.dots === 0 && g.pages.length === 1, JSON.stringify(g));
  report(S.id, 'no-snap', !!g && /^none/.test(g.snap) && /^none/.test(r.snap || 'none'), `grid ${g && g.snap}, column ${r.snap}`);
  report(S.id, 'the-column-scrolls-the-list', !!g && g.inner <= 1 && r.axis === 'y' && r.total > r.extent,
    `grid inner overflow ${g && g.inner}, column ${r.extent}/${r.total}, axis ${r.axis}`);
  // Rest at a row's middle: it stays.
  let x = await h.goPage(S, 0);
  const off = Math.round(0.37 * 44 + 44);
  await h.page.evaluate((off) => {
    const host = window.splitManager.sidebar.shadowRoot.querySelector('.window-tabs .tg-host');
    for (let e = host.parentNode; e; e = e.parentNode || e.host) {
      if (e.nodeType === 1 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 2) { e.scrollTop = off; return; }
    }
  }, off);
  await sleep(1000);
  x = await h.read(S);
  report(S.id, 'rests-where-left', Math.abs(x.scroll - off) <= 1, `scroll ${x.scroll}, set ${off}`);
  // A slow finger pan of the column stops where the finger stopped.
  await h.goPage(S, 0);
  const t = x.tiles.filter((y) => y.vis)[1] || x.tiles.filter((y) => y.vis)[0];
  const c = centre(t);
  await h.down(c); await sleep(40);
  await h.slide(c, { x: c.x, y: c.y - 70 }, 10, 30);
  await sleep(250);
  await h.up();
  const s1 = await h.settle(S);
  await sleep(800);
  const s2 = await h.read(S);
  report(S.id, 'slow-pan-rests', s1.scroll > 20 && s2.scroll === s1.scroll, `scroll ${s1.scroll} → ${s2.scroll}`);
  // The user (2026-12-01): "I can't swipe to scroll it because it tends to think I'm hovering on an
  // item." A swipe that starts on a row scrolls the list at once and is never a hover, arm, scrub
  // or choice — at a quick pace and at a slow one (the finger resting 150 ms first, under the hold).
  const quiet = () => h.page.evaluate(() => {
    const m = window.splitManager, sb = m.sidebar;
    return { armed: sb._armedKey || '', hover: m.hover?.windowId || '', preview: m.hover?._active?.windowId || '',
      outline: sb.shadowRoot.querySelectorAll('.window-tabs .tg-cell.tg-armed, .window-tabs .tg-cell.tg-over, .window-tabs .tapped, .window-tabs .armed').length,
      win: m.focusedUnit?.layout?.activeWindowId || '' };
  });
  for (const [label, rest, steps, stepMs] of [['quick', 30, 8, 16], ['slow', 150, 14, 30]]) {
    await h.goPage(S, 0);
    await h.dismiss();
    const y0 = await h.read(S);
    const row = y0.tiles.filter((t) => t.vis && t.id && t.id !== ctx.home)[2] || y0.tiles.filter((t) => t.vis)[0];
    const a = centre(row);
    const seen = [];
    await h.down(a); await sleep(rest);
    for (let i = 1; i <= steps; i++) {
      await h.moveTo({ x: a.x + 2, y: a.y - (160 * i) / steps });
      await sleep(stepMs);
      if (i === Math.ceil(steps / 2) || i === steps) seen.push(await quiet());
    }
    await h.up();
    await sleep(700);
    const after = await quiet();
    const y1 = await h.read(S);
    const calm = [...seen, after].every((q) => !q.armed && !q.hover && !q.preview && !q.outline);
    report(S.id, `swipe-on-a-row-scrolls-${label}`, y1.scroll > 40, `column scroll ${y0.scroll} → ${y1.scroll}`);
    report(S.id, `swipe-on-a-row-hovers-nothing-${label}`, calm && after.win === ctx.home,
      `during ${JSON.stringify(seen)}, after ${JSON.stringify(after)}, home ${ctx.home}`);
  }
  await h.goPage(S, 0);
}

runSurfaces('flow', async (h, S, ctx) => {
  if (S.flow === 'continuous') await continuous(h, S, ctx);
  else await free(h, S, ctx);
}, { surfaces: (S) => IDS.includes(S.id) });

// Verification driver (item 233, phase 3): HEADERS — no header band on bars, the Pinned and
// Last used grids and the strip; on Exposé (by session), the Work Queue (status groups) and the
// sidebar (the session) a header repeats at the start of every page its section reaches. Real
// scrolling to each page. BREAK=noheads hides the headers. PENDING: tilegrid-pending.js. Run like
// run.sh does, DRIVER=verify-tilegrid-headers.js.
const { runSurfaces, report } = require('./tilegrid-surfaces.js');

runSurfaces('headers', async (h, S) => {
  let r = await h.readUntil(S, (x) => x.tiles.length >= 6, 5000);
  if (!S.headers) {
    report(S.id, 'no-headers', r.heads.length === 0, `${r.heads.length} headers`);
    return;
  }
  const flow = r.axis === 'x' ? 'x' : 'y';
  const sections = (x) => [...new Set(x.tiles.filter((t) => t.vis && t.sec).map((t) => t.sec))];
  const bad = [];
  const pages = Math.max(r.pages, 1);
  report(S.id, 'headers-drawn', r.heads.length >= 1 && sections(r).length >= 1, `${r.heads.length} headers, sections on page 1: ${sections(r).join('|')}`);
  report(S.id, 'enough-pages', pages >= 2, `pages ${pages}`);
  for (let k = 0; k < pages; k++) {
    const x = k === 0 ? r : await h.goPage(S, k);
    const full = await h.read(S);
    for (const sec of sections(full)) {
      const first = full.tiles.filter((t) => t.vis && t.sec === sec).sort((a, b) => a[flow] - b[flow])[0];
      const head = full.heads.find((e) => e.text === sec && e.vis && (e.lifted || e[flow] <= first[flow] + 1));
      if (!head) bad.push(`p${k + 1}:${sec}`);
    }
  }
  report(S.id, 'header-repeated-per-page', bad.length === 0 && pages >= 2, bad.length ? `no header on ${bad.join(', ')}` : `${pages} pages`);
  await h.goPage(S, 0);
});

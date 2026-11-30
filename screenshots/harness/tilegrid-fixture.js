// The tile grid's FIXTURE SURFACE (item 233, phase 2): a TileGridView mounted on a plain
// box over the running page, with numbered tiles, optional sections and an adapter that
// records every call — so the behaviour drivers (verify-tilegrid-*.js) can check the
// binding itself, apart from any real surface, with Chrome's own touches.
//
//   const { mountTileGridFixture, FIXTURE_SURFACE } = require('./tilegrid-fixture.js');
//   await page.goto('http://localhost:8090/');
//   await mountTileGridFixture(page, { kind: 'expose', box: { x: 0, y: 0, width: 382, height: 678 },
//                                      sections: [{ key: 'main', title: 'main', count: 9 }] });
//   const s = await fixtureState(page);   // { flow, page, pages, cursor, armed, log, tiles: [...] }
//
// In the page: window.__tgFixture = { view, log, place } (place: 'region' | 'full', what
// the adapter's placement() reports, for Exposé's hover rule). The log holds
// [kind, id?, how?] entries: enter / leave / cancel (the preview), select, arm, confirm,
// disarm, keep, page, cursor, escape.
//
// The modules come from the page's own server (/js/tile-grid-view.js), so the fixture
// runs exactly the shipped binding.

const FIXTURE_SURFACE = Object.freeze({
  name: 'fixture',
  container: '#tg-fixture',
  tiles: '#tg-fixture .tg-cell',
  dots: '#tg-fixture .tg-dot',
  headers: '#tg-fixture .tg-head',
});

async function mountTileGridFixture(page, {
  kind = 'fixture', box = { x: 0, y: 0, width: 382, height: 678 }, over = {},
  sections = [{ key: 'main', title: 'main', count: 9 }, { key: 'work', title: 'work', count: 4 }],
  place = 'region',
} = {}) {
  await page.evaluate(async ({ kind, box, over, sections, place }) => {
    const base = location.href.replace(/[^/]*$/, '');
    const { TileGridView } = await import(`${base}js/tile-grid-view.js`);
    const tg = await import(`${base}js/tile-grid.js`);
    const old = window.__tgFixture;
    if (old) { old.view.destroy(); old.host.remove(); }
    const host = document.createElement('div');
    host.id = 'tg-fixture';
    Object.assign(host.style, {
      position: 'fixed', left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`,
      zIndex: 100000, background: '#10142a',
    });
    document.body.appendChild(host);
    const secs = sections.map((s) => ({
      key: s.key, title: s.title || '',
      items: Array.from({ length: s.count }, (_, i) => ({ id: `${s.key || 't'}-${i}` })),
    }));
    const log = [];
    const fx = { host, log, place, sections: secs };
    const adapter = {
      sections: () => fx.sections,
      render: (item, el, { fresh }) => {
        if (!fresh) return;
        el.textContent = item.id;
        Object.assign(el.style, { background: '#1d2747', color: '#d6ddf5', font: '12px Menlo, monospace', padding: '4px' });
      },
      preview: {
        enter: (id, how) => log.push(['enter', id, how || {}]),
        leave: () => log.push(['leave']),
        cancel: () => log.push(['cancel']),
      },
      select: (id, how) => log.push(['select', id, how || {}]),
      arm: (id) => log.push(['arm', id]),
      confirm: (id) => log.push(['confirm', id]),
      disarm: () => log.push(['disarm']),
      keep: (id) => log.push(['keep', id]),
      onPage: (p, live) => log.push(['page', p, live.length]),
      onCursor: (id) => log.push(['cursor', id]),
      escape: () => { log.push(['escape']); return true; },
      placement: () => fx.place,
    };
    fx.view = new TileGridView(host, tg.surfaceSettings(kind, { injectStyle: true, keyTarget: 'window', ...over }), adapter);
    window.__tgFixture = fx;
  }, { kind, box, over, sections, place });
  return FIXTURE_SURFACE;
}

// What the fixture shows now: the flow, the pages, the cursor, the log, and each tile's
// client rectangle (from the DOM, so a driver checks what is drawn, not the model).
function fixtureState(page) {
  return page.evaluate(() => {
    const fx = window.__tgFixture;
    if (!fx) return null;
    const v = fx.view;
    const tiles = [...fx.host.querySelectorAll('.tg-cell')].map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.dataset.id, page: Number(el.dataset.page), x: r.left, y: r.top, w: r.width, h: r.height };
    });
    const heads = [...fx.host.querySelectorAll('.tg-head')].map((el) => ({
      section: el.dataset.section, page: Number(el.dataset.page), cont: el.classList.contains('tg-cont'),
    }));
    return {
      flow: fx.host.dataset.flow, page: v.page, pages: v.pages.length, cursor: v.cursor, armed: v.armed,
      dots: fx.host.querySelectorAll('.tg-dot').length,
      scroll: { left: v.scroller.scrollLeft, top: v.scroller.scrollTop },
      grid: { cols: v.grid.cols, rows: v.grid.rows, tileW: v.grid.tileW, tileH: v.grid.tileH },
      tiles, heads, log: fx.log.slice(),
    };
  });
}

module.exports = { FIXTURE_SURFACE, mountTileGridFixture, fixtureState };

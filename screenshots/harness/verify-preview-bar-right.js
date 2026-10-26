// Verification driver for a right-docked preview BAR beside a MOUNTED sidebar.
//
// A mounted (not floating) sidebar keeps the screen's right edge and the bar docks
// just inside it — terminal | bar | sidebar — rather than the bar taking the edge:
//
//   1. Windows sidebar mounted: it is flush with the right edge, the bar's right edge
//      meets its left edge, and the terminal area ends where the bar begins.
//   2. Copy-buffer sidebar mounted as well: right to left, windows sidebar, copy
//      panel, bar.
//   3. Windows sidebar floating: the bar is back at the screen edge (the panel floats
//      over it, as before) and the terminal still ends where the bar begins.
//   4. Sidebar closed: the bar is at the screen edge.
//   5. A left-docked bar is untouched by any of this.
//
// Run exactly like run.sh does, with DRIVER=verify-preview-bar-right.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const VW = 1600;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

const near = (a, b) => Math.abs(a - b) <= 2;

const measure = () => page.evaluate(() => {
  const r = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { l: Math.round(b.left), r: Math.round(b.right), w: Math.round(b.width) };
  };
  const pip = document.querySelector('webtmux-pip');
  return {
    bar: r(pip.shadowRoot.querySelector('.bar.on')),
    side: r(document.querySelector('webtmux-sidebar')),
    copy: r(document.querySelector('webtmux-copy-sidebar')),
    split: r(document.querySelector('.split-root')),
    term: r(document.querySelector('.region-term')),
  };
});

async function pose(opts) {
  await mgr((m, o) => {
    // Through the panels' own float/mount toggles: a bare `overlay =` is reset by
    // the next @wt_state sync, which still holds the persisted mode.
    if (m.sidebar.overlay !== o.sideOverlay) m.sidebar.toggleOverlay();
    m.sidebar.collapsed = o.sideCollapsed;
    if (m.copySidebar.overlay !== o.copyOverlay) m.copySidebar.toggleOverlay();
    m.copySidebar.collapsed = o.copyCollapsed;
    m.pip.setEdge(o.edge);
  }, opts);
  await sleep(900);   // past the panels' 240ms width re-publish and xterm's re-fit
  return measure();
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: VW, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  await mgr((m) => {
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    m.pip.setHidden(false);
    m.pip.setEdge('right');
    m.sidebar.collapsed = true;
  });
  await sleep(800);
  await page.keyboard.press('Control+Alt+i');
  await sleep(1500);

  const base = { sideOverlay: false, sideCollapsed: false, copyOverlay: true, copyCollapsed: true, edge: 'right' };

  // 1. windows sidebar mounted
  let m = await pose(base);
  check('setup: the bar is on', !!m.bar, JSON.stringify(m));
  check('mounted sidebar keeps the right edge', near(m.side.r, VW), JSON.stringify(m.side));
  check('…the bar sits just left of it', m.bar && near(m.bar.r, m.side.l), JSON.stringify({ bar: m.bar, side: m.side }));
  check('…and the terminal ends where the bar begins', m.bar && near(m.split.r, m.bar.l), JSON.stringify({ split: m.split, bar: m.bar }));
  await page.screenshot({ path: '/src/screenshots/verify/preview-bar-right-mounted.png' });

  // 2. copy sidebar mounted too
  m = await pose({ ...base, copyOverlay: false, copyCollapsed: false });
  check('the windows sidebar is outermost', near(m.side.r, VW), JSON.stringify(m));
  check('…the copy panel just inside it', near(m.copy.r, m.side.l), JSON.stringify(m));
  check('…the bar just inside that', m.bar && near(m.bar.r, m.copy.l), JSON.stringify(m));
  check('…and the terminal ends where the bar begins', m.bar && near(m.split.r, m.bar.l), JSON.stringify(m));

  // 3. windows sidebar floating
  m = await pose({ ...base, sideOverlay: true });
  check('floating sidebar: the bar takes the screen edge', m.bar && near(m.bar.r, VW), JSON.stringify(m.bar));
  check('…and the terminal ends where the bar begins', m.bar && near(m.split.r, m.bar.l), JSON.stringify(m));

  // 4. sidebar closed
  m = await pose({ ...base, sideCollapsed: true });
  check('closed sidebar: the bar takes the screen edge', m.bar && near(m.bar.r, VW), JSON.stringify(m.bar));
  check('…and the terminal ends where the bar begins', m.bar && near(m.split.r, m.bar.l), JSON.stringify(m));

  // 5. left bar unaffected
  m = await pose({ ...base, edge: 'left' });
  check('left bar is at the left edge', m.bar && near(m.bar.l, 0), JSON.stringify(m.bar));
  check('…the terminal starts where it ends', m.bar && near(m.split.l, m.bar.r), JSON.stringify(m));
  check('…and the mounted sidebar is still flush right', near(m.side.r, VW), JSON.stringify(m.side));
  check('…right against the terminal', near(m.split.r, m.side.l), JSON.stringify(m));

  await mgr((m2) => {
    for (const id of [...m2.pip.windowIds()]) m2.pip.removeWindow(id);
    m2.pip.setEdge('bottom');
  });
  await sleep(500);
  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

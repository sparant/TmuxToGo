// Verification driver: a single tap on empty space closes the panel showing over the
// terminal on a phone (worklist 132; resources/js/empty-tap.js). Real touches through
// CDP at 382x678 with panelFull (the closed iPhone profile), a fake host.
//
// Panels: Windows, Clipboard, Captures (the sidebar's sections), Exposé, Pinned, Last
// used. On each:
//   1. a tap on empty space (found by scanning the panel for a point whose element is
//      one of its blank containers) closes it;
//   2. a drag that starts on that space leaves it open;
//   3. a tap on a row / tile does its normal thing (the window is selected).
// BREAK=nodismiss serves empty-tap.js with every tap answering 'none': step 1 must fail
// on the panels that had no dismissal before (all but Last used).
// Run exactly like run.sh does, with DRIVER=verify-tap-empty-dismiss.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const VP = { width: 382, height: 678 };
const PROFILE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating', panelFull: true };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const active = (page) => page.evaluate(() => window.splitManager.focusedUnit.layout?.activeWindowId || '');

// Each panel: how to open it, whether it is open, and the class names of its blank
// containers / of its rows (for the scan and the row tap).
const PANELS = [
  { name: 'Windows', open: ['setSidebar', { open: true, section: null }], close: ['setSidebar', { open: false }],
    isOpen: () => { const s = window.splitManager.sidebar; return !s.collapsed; }, host: () => window.splitManager.sidebar,
    blank: ['sidebar-content', 'full-head', 'tree', 'session-info', 'mode-row', 'mode-toggles', 'session-tabs'],
    row: '.window-tab[data-win]' },
  { name: 'Clipboard', open: ['setSidebar', { open: true, section: 'clipboard' }], close: ['setSidebar', { open: false }],
    isOpen: () => !window.splitManager.sidebar.collapsed, host: () => window.splitManager.sidebar,
    blank: ['sidebar-content', 'full-head', 'clipboard', 'clip-h', 'section-empty', 'buffers'], row: null },
  { name: 'Captures', open: ['setSidebar', { open: true, section: 'marks' }], close: ['setSidebar', { open: false }],
    isOpen: () => !window.splitManager.sidebar.collapsed, host: () => window.splitManager.sidebar,
    blank: ['sidebar-content', 'full-head', 'marks', 'marks-h', 'mtree', 'mempty'], row: null },
  { name: 'Expose', open: ['setExpose', true], close: ['setExpose', false],
    isOpen: () => window.splitManager.expose.open, host: () => window.splitManager.expose,
    // The grid of every window fills the panel (8px gaps only): the empty-space scenarios
    // run with the filter narrowed to one window, so the grid has real blank space below it.
    prep: () => { const x = window.splitManager.expose; const e = x._visibleEntries()[0]; if (e) x._setSearch([`${e.index}:`]); },
    unprep: () => { window.splitManager.expose._setSearch([]); },
    blank: ['head', 'grid', 'spacer'], row: '.tile[data-window]', second: true },
  { name: 'Pinned', open: ['setPreviewShown', true], close: ['setPreviewShown', false],
    isOpen: () => window.splitManager.pip.fullOpen, host: () => window.splitManager.pip,
    blank: ['bar', 'full-head', 'pages', 'tiles', 'dots'], row: '.ptile[data-window]', second: true },
  { name: 'Last used', open: ['setLastUsed', true], close: ['setLastUsed', false],
    isOpen: () => window.splitManager.lastUsedPanel?.overlayOpen, host: () => window.splitManager.lastUsedPanel,
    blank: ['scrim', 'bar', 'pages', 'tiles', 'snaps', 'snap'], row: '.ptile[data-window]' },
];

// A point on empty space: scan the viewport for one whose deepest element carries a blank
// class and is not inside a row/tile/control.
const findBlank = (spec) => {
  const deepTop = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
    return el;
  };
  const host = spec.host();
  const inside = (el) => { for (let n = el; n; n = n.parentNode || n.host) if (n === host) return true; return false; };
  const ctl = 'button, input, select, a, .ptile, .tile, .window-tab, .session-tab, [role=button], .ttg-more, .dot, .bpaste, .buffer, .mark';
  // A touch snaps to the nearest control within a finger's radius: the point and a ring of
  // points R px round it must all be off controls and inside the panel. The widest ring
  // that leaves a point wins (24, then 16, then 12 for a tight grid like Exposé's), on a
  // grid fine enough to find a narrow gap.
  let hits = [];
  for (const [R, step] of [[24, 6], [16, 4], [12, 3]]) {
    const r2 = Math.round(R * 0.7);
    const ring = [[R, 0], [-R, 0], [0, R], [0, -R], [r2, r2], [-r2, r2], [r2, -r2], [-r2, -r2]];
    hits = [];
    for (let y = 4; y < innerHeight; y += step) for (let x = 4; x < innerWidth; x += step) {
      const el = deepTop(x, y);
      if (!el || !inside(el) || el.closest?.(ctl)) continue;
      let clear = true;
      for (const [dx, dy] of ring) {
        const n = deepTop(x + dx, y + dy);
        if (!n || !inside(n) || n.closest?.(ctl)) { clear = false; break; }
      }
      if (!clear) continue;
      const cls = [...(el.classList || [])];
      if (el === host || spec.blank.some((c) => cls.includes(c))) hits.push({ x, y, cls: cls.join('.') || el.tagName, R });
    }
    if (hits.length) break;
  }
  // Prefer a point deep in the panel (away from edges) over one at a corner.
  hits.sort((a, b) => Math.abs(a.x - innerWidth / 2) + Math.abs(a.y - innerHeight / 2) - (Math.abs(b.x - innerWidth / 2) + Math.abs(b.y - innerHeight / 2)));
  return hits.length ? hits[Math.min(hits.length - 1, Math.floor(hits.length / 3))] : null;
};
const findRow = (sel) => {
  const walk = (root, out) => {
    for (const e of root.querySelectorAll('*')) { if (e.shadowRoot) walk(e.shadowRoot, out); }
    for (const e of root.querySelectorAll(sel)) {
      const r = e.getBoundingClientRect();
      if (r.width > 20 && r.height > 20 && r.top >= 0 && r.bottom <= innerHeight) out.push({ id: e.dataset.win || e.dataset.window, x: r.left + r.width / 2, y: r.top + r.height / 2 });
    }
  };
  const out = []; walk(document, out); return out;
};

async function tap(cdp, x, y, ms = 60) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(x), y: Math.round(y) }] });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function drag(cdp, x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + i * 8 }] }); await sleep(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(100); }
  return !!(await fn());
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: VP, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  if (process.env.BREAK === 'nodismiss') {
    await ctx.route('**/js/empty-tap.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("if (!active || pointerType !== 'touch') return 'none';", "return 'none';");
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, PROFILE);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const setup = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    m.sidebar.collapsed = true;
    for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
    const ids = l.windows.map((w) => w.id);
    for (const id of ids) { const w = l.windows.find((x) => x.id === id); m.pip.addWindow(id, { index: w?.index, name: w?.name, session: l.sessionName }); }
    return { home: l.activeWindowId, n: ids.length };
  });
  check('the session has at least three windows', setup.n >= 3, JSON.stringify(setup));
  await sleep(1500);

  for (const p of PANELS) {
    const isOpen = () => page.evaluate(`(${p.isOpen})()`);
    const open = async () => {
      await cmd(page, ...p.close); await sleep(300);
      await cmd(page, ...p.open);
      await until(isOpen); await sleep(1200);
    };
    // 1. tap on empty space closes.
    await open();
    if (p.prep) { await page.evaluate(`(${p.prep})()`); await sleep(600); }
    const pt = await page.evaluate(`(${findBlank})({ host: ${p.host}, blank: ${JSON.stringify(p.blank)} })`);
    check(`${p.name}: an empty point exists`, !!pt, JSON.stringify(pt));
    if (pt) {
      await tap(cdp, pt.x, pt.y);
      const closed = await until(async () => !(await isOpen()), 2500);
      check(`${p.name}: a tap on empty space (${pt.cls} at ${pt.x},${pt.y}) closes it`, closed);
    }
    // 2. a drag from empty space leaves it open.
    await open();
    if (p.prep) { await page.evaluate(`(${p.prep})()`); await sleep(600); }
    const pt2 = await page.evaluate(`(${findBlank})({ host: ${p.host}, blank: ${JSON.stringify(p.blank)} })`);
    if (pt2) {
      await drag(cdp, pt2.x, Math.min(pt2.y, VP.height - 90));
      await sleep(700);
      check(`${p.name}: a drag starting on empty space leaves it open`, !!(await isOpen()));
    }
    // 3. a row or tile does its normal action.
    if (p.row) {
      await open();
      const from = await active(page);
      const rows = (await page.evaluate(`(${findRow})(${JSON.stringify(p.row)})`)).filter((r) => r.id && r.id !== from);
      const row = rows[0];
      if (row) {
        await tap(cdp, row.x, row.y);
        if (p.second) { await sleep(500); if ((await active(page)) !== row.id) await tap(cdp, row.x, row.y); }
        const sel = await until(async () => (await active(page)) === row.id, 3000);
        check(`${p.name}: a tap on a row/tile selects its window`, sel, JSON.stringify({ row, now: await active(page) }));
      } else check(`${p.name}: a row/tile is visible`, false);
    }
    await cmd(page, ...p.close); await sleep(300);
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });

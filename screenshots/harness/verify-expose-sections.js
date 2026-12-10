// Verification driver: Exposé sorted by session/name draws each tmux session in its own
// titled section (headed like the Work Queue's groups), and puts every capture right
// after the window it came from (item 180; resources/js/expose-sections.js). At 1600×900:
//
//   • sorted by session: one section per session, in the sort's order, each headed by the
//     session's name and its tile count; no tile sits outside a section;
//   • the headings are the Work Queue's (same font and colour);
//   • two captures of dev:build follow dev:build in capture order, one of dev:editor
//     follows dev:editor;
//   • a capture of a window that is gone (still shown in a view) sits in a last "Captures" section;
//   • the type-ahead hides the sections it empties (no empty heading);
//   • sorted by last access: no sections, the tiles straight in the grid.
//
// BREAK=1 serves an expose-sections.js that never sections: the driver must then fail.
// Run exactly like run.sh does, with DRIVER=verify-expose-sections.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', '/tmp/wt.sock', ...a], { encoding: 'utf8' }).trim();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 240000).unref();

let page;
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
async function until(fn, pred, ms = 8000) {
  const t0 = Date.now();
  let v = null;
  while (Date.now() - t0 < ms) { v = await fn(); if (pred(v)) return v; await sleep(150); }
  return v;
}
// Exposé as drawn: its sections (heading, count, tiles) and any tile outside a section. The
// tiles are cells of the shared tile grid (tile-grid-view.js): a section is its first header
// band (not a repeat, .tg-cont) and the cells of its section key, in reading order.
const look = () => mgr((m) => {
  const root = m.expose.renderRoot;
  const g = root.querySelector('.grid .tg-host');
  const at = (c) => Number(c.querySelector('.tile')?.dataset.at);
  const cells = [...(g?.querySelectorAll('.tg-cell') || [])].sort((a, b) => at(a) - at(b));
  const heads = [...(g?.querySelectorAll('.tg-head:not(.tg-cont)') || [])];
  return {
    open: m.expose.open,
    sections: heads.map((h) => ({
      cls: h.className,
      head: h.querySelector('.qname')?.textContent,
      n: h.querySelector('.qn')?.textContent,
      tiles: cells.filter((c) => c.dataset.section === h.dataset.section).map((c) => c.querySelector('.tile')?.dataset.window),
    })),
    loose: cells.filter((c) => !heads.some((h) => h.dataset.section === c.dataset.section)).length,
    tiles: cells.length,
  };
});
const winId = (t) => tmux('display', '-p', '-t', t, '#{window_id}');
const capture = (id, title) => mgr((m, a) => m.openReader({ windowId: a.id, title: a.title }, { focus: false, shelf: true })?.id, { id, title });
const capsReady = (n) => until(() => mgr((m) => m.exposeItems().filter((e) => e.item.kind === 'capture').length), (v) => v >= n);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1600, height: 900 } });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/expose-sections.js', (route) => route.fulfill({ contentType: 'text/javascript', body:
      `export const CAPTURES_SECTION = { id: 'x', label: 'Captures' };
       export function sessionSections(w, i = []) { return [{ id: '', label: '', entries: [...w, ...i] }]; }
       export function sectionEntries(w, i = []) { return [...w, ...i]; }
       export function isItemEntry(e) { return !!(e && e.item); }` }));
  }
  page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  // Until the page has made its manager and the view has its window (m is undefined before).
  await until(() => mgr((m) => !!m?.focusedUnit?.layout?.activeWindowId), (v) => v, 15000);
  await mgr((m) => { m.sidebar.collapsed = true; });

  // Captures: two of dev:build, one of dev:editor, one of a window that then closes.
  const build = winId('dev:build'), editor = winId('dev:editor');
  tmux('new-window', '-d', '-t', 'scratch', '-n', 'doomed');
  const doomed = winId('scratch:doomed');
  const c1 = await capture(build, 'dev 1: build');
  const c2 = await capture(editor, 'dev 0: editor');
  const c3 = await capture(build, 'dev 1: build (again)');
  // A parked capture of a closed window is dropped (SplitManager._pruneMarks); one a view
  // still shows stays, so this one is shown in the focused view.
  const c4 = await mgr((m, id) => m.openReader({ windowId: id, title: 'scratch: doomed' })?.id, doomed);
  await capsReady(4);
  tmux('kill-window', '-t', doomed);
  await until(() => mgr((m, id) => m.captureCache.all('session').some((e) => e.windowId === id), doomed), (v) => !v);

  await mgr((m) => m.expose._setSort('session'));
  await mgr((m) => m.expose.openOverlay('windows'));
  let L = await until(look, (v) => v.open && v.sections.length >= 4 && v.tiles >= 12);
  const sessions = await mgr((m) => [...new Set(m.captureCache.all('session').map((e) => e.sessionName))]);
  const heads = L.sections.map((s) => s.head);
  check('sorted by session: a section per session in sort order, then "Captures"',
    JSON.stringify(heads) === JSON.stringify([...sessions, 'Captures']), JSON.stringify({ heads, sessions }));
  check('every tile is in a section; each heading counts its tiles', L.loose === 0
    && L.sections.every((s) => String(s.tiles.length) === s.n), JSON.stringify(L.sections.map((s) => [s.head, s.n, s.tiles.length])));
  const dev = L.sections.find((s) => s.head === 'dev')?.tiles || [];
  const ib = dev.indexOf(build), ie = dev.indexOf(editor);
  check('dev:build is followed by its two captures, in capture order',
    ib >= 0 && dev[ib + 1] === `cap:${c1}` && dev[ib + 2] === `cap:${c3}`, JSON.stringify({ dev, c1, c3 }));
  check('dev:editor is followed by its capture', ie >= 0 && dev[ie + 1] === `cap:${c2}`, JSON.stringify({ dev, c2 }));
  const last = L.sections[L.sections.length - 1];
  check('the closed window\'s capture is in the last section, "Captures"',
    last?.head === 'Captures' && /\bcaptures\b/.test(last.cls) && last.tiles.length === 1 && last.tiles[0] === `cap:${c4}`, JSON.stringify(last));
  const style = await mgr((m) => {
    const h = m.expose.renderRoot.querySelector('.qhead.session');
    const cs = h ? getComputedStyle(h) : null;
    if (!cs) return null;
    // The page's UI font as this browser computes it (item 280: chrome is not monospace).
    const probe = document.body.appendChild(document.createElement('span'));
    probe.style.fontFamily = 'var(--ttg-ui-font)';
    const ui = getComputedStyle(probe).fontFamily;
    probe.remove();
    return { w: cs.fontWeight, c: cs.color, f: cs.fontFamily, ui };
  });
  check('the headings are styled like the Work Queue\'s (600 weight, the UI font)', style?.w === '600' && style.f === style.ui && !/Menlo|Monaco|monospace/.test(style.f), JSON.stringify(style));
  await page.screenshot({ path: '/src/screenshots/verify/expose-sections.png' }).catch(() => {});

  // The type-ahead: "htop" keeps only ops; the other sections are not drawn.
  await page.keyboard.type('htop');
  L = await until(look, (v) => v.sections.length === 1);
  check('a filter hides the sections it empties', L.sections.length === 1 && L.sections[0].head === 'ops' && L.loose === 0, JSON.stringify(L.sections));
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await until(look, (v) => v.sections.length >= 4);

  // Sorted by last access: the tiles straight in the grid, no headings.
  await mgr((m) => m.expose._setSort('recent'));
  L = await until(look, (v) => v.sections.length === 0 && v.loose > 0);
  check('sorted by last access: no sections', L.sections.length === 0 && L.loose === L.tiles && L.tiles >= 12, JSON.stringify({ n: L.sections.length, loose: L.loose, tiles: L.tiles }));
  await mgr((m) => m.expose._setSort('session'));
  await mgr((m) => m.expose.closeOverlay());

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

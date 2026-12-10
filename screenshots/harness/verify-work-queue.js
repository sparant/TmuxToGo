// Verification driver: the Work Queue (resources/js/components/expose-overlay.js, mode
// 'queue'; work-queue.js): Exposé's tiles grouped by work status and sorted Needs you,
// Stopped, Busy but accepting input, Busy, No status, with a chip per group that hides or shows it.
//
// Four windows report a status (@ttg_working: build 1 busy, server 3 busy but accepting input,
// tests 0 stopped, editor 2 needs you); the other windows report nothing and are in No status.
//
// Part A — through the host bridge (feature workQueue), the closed phone's profile, 382×678:
//   • hello lists the feature, the command setWorkQueue and the control name; state has
//     workQueueOpen false;
//   • setWorkQueue(true) answers true; a state message says workQueueOpen true and
//     exposeOpen false; the groups on screen are attention, idle, background, working, none,
//     in that order, with editor, tests, server, build in the first four, and the
//     unreporting windows in none; five chips carry the counts;
//   • a tap on the Stopped chip hides that group (aria-pressed false), the others keep
//     their order; closing and reopening through the bridge keeps it hidden; a second tap
//     brings it back, in its place;
//   • setWorkQueue(false) closes it and pushes the state; a bad argument answers false;
//     Escape and the × close it and push workQueueOpen false; a tap on a tile switches
//     the window and closes it;
//   • setExpose(true) while it is open switches to Exposé (exposeOpen true, no groups),
//     and setExpose(false) with the Work Queue open leaves it open.
// BREAK=order serves work-queue.js with the groups reversed; BREAK=chip serves the overlay
// with the chip tap doing nothing. Each must fail part A.
//
// Part B — desktop, no host: the toolbar's Work Queue button opens it (Exposé's tiles in
// groups), the chip hides a group, and the button closes it again.
//
// Run exactly like run.sh does, with DRIVER=verify-work-queue.js.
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
const HOSTED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, sidebar: 'floating' };
const ORDER = ['attention', 'idle', 'background', 'working', 'none'];
const STATUS = { 'dev:build': '1', 'dev:server': '3', 'dev:tests': '0', 'dev:editor': '2' };
const NAMES = { attention: 'editor', idle: 'tests', background: 'server', working: 'build' };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state' || all[i].m.type === 'hello') return all[i].m.state;
  return null;
};
async function stateUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await lastState(page);
    if (s && pred(s)) return s;
    await sleep(100);
  }
  return s;
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  const swap = async (glob, from, to) => ctx.route(glob, async (route) => {
    const res = await route.fetch();
    const text = await res.text();
    if (!text.includes(from)) console.log(`NOTE  BREAK pattern missing in ${glob}`);
    await route.fulfill({ response: res, body: text.replace(from, to) });
  });
  if (process.env.BREAK === 'order') {
    await ctx.route('**/js/work-queue.js', async (route) => {
      const res = await route.fetch();
      const text = (await res.text()).replace('  for (const g of WORK_QUEUE_GROUPS) {\n    counts', '  for (const g of [...WORK_QUEUE_GROUPS].reverse()) {\n    counts');
      await route.fulfill({ response: res, body: text });
    });
  }
  if (process.env.BREAK === 'chip') await swap('**/js/components/expose-overlay.js', "@click=${(e) => { e.stopPropagation(); this._toggleQueueGroup(g.id); }}", '@click=${(e) => { e.stopPropagation(); }}');
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

// The Work Queue as drawn: its groups in order with their tiles' text, the chips, the mode.
const look = (page) => page.evaluate(() => {
  const ex = window.splitManager.expose;
  const root = ex.renderRoot;
  const vis = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  // The shared tile grid (tile-grid-view.js): a group is its first header band (not a
  // repeat), its tiles the cells of its section key in reading order.
  const g = root.querySelector('.grid .tg-host');
  const at = (c) => Number(c.querySelector('.tile')?.dataset.at);
  const cells = [...(g?.querySelectorAll('.tg-cell') || [])].sort((a, b) => at(a) - at(b));
  const heads = [...(g?.querySelectorAll('.tg-head:not(.tg-cont)') || [])];
  const tilesOf = (h) => cells.filter((c) => c.dataset.section === h.dataset.section).map((c) => c.querySelector('.tile')).filter(Boolean);
  return {
    open: ex.open, mode: ex.mode,
    groups: heads.filter((h) => h.dataset.group).map((h) => ({
      id: h.dataset.group,
      head: h.querySelector('.qname')?.textContent,
      tiles: tilesOf(h).map((t) => ({ text: t.textContent, id: t.dataset.window })),
    })),
    plainTiles: cells.filter((c) => !heads.some((h) => h.dataset.section === c.dataset.section)).length,
    // Exposé sorted by session: the tiles in a titled section per session (item 180).
    sessionTiles: heads.filter((h) => h.classList.contains('session')).reduce((n, h) => n + tilesOf(h).length, 0),
    chips: [...root.querySelectorAll('.qchip')].map((c) => {
      const b = c.getBoundingClientRect();
      return { id: c.dataset.group, pressed: c.getAttribute('aria-pressed'), n: c.querySelector('b')?.textContent, x: b.left + b.width / 2, y: b.top + b.height / 2, vis: vis(c) };
    }),
  };
});
const qOrder = (L) => L.groups.map((g) => g.id);
const hasName = (g, name) => g.tiles.some((t) => t.text.includes(name));
const queueShapeOk = (L, skip = []) => ORDER.filter((id) => !skip.includes(id)).every((id, i) => {
  const g = L.groups[i];
  return g && g.id === id && (id === 'none' ? g.tiles.length >= 1 : g.tiles.length === 1 && hasName(g, NAMES[id]));
}) && L.groups.length === ORDER.length - skip.length;
const tapChip = async (page, id) => {
  const L = await look(page);
  const c = L.chips.find((x) => x.id === id);
  if (c) await page.touchscreen.tap(c.x, c.y);
  return !!c;
};
const waitLook = async (page, pred, ms = 5000) => {
  const t0 = Date.now();
  let L = await look(page);
  while (Date.now() - t0 < ms && !pred(L)) { await sleep(150); L = await look(page); }
  return L;
};
const activeWindow = (page) => page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId || null);
const resetChips = (page) => page.evaluate((ids) => {
  const ex = window.splitManager.expose;
  for (const id of ids) if (ex._queueShown?.[id] === false) ex._toggleQueueGroup(id);
}, ORDER);

async function partA(browser, errors) {
  const vp = { width: 382, height: 678 };
  const { ctx, page } = await newPage(browser, { viewport: vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, HOSTED, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check('A: hello lists the feature workQueue and the command setWorkQueue; workQueueOpen false',
    hello?.features?.includes('workQueue') && hello?.commands?.includes('setWorkQueue') && hello?.state?.workQueueOpen === false,
    JSON.stringify({ f: hello?.features, s: hello?.state }));

  check('A: setWorkQueue(true) answers true', (await cmd(page, 'setWorkQueue', true)) === true);
  let s = await stateUntil(page, (st) => st.workQueueOpen === true);
  check('A: the state says workQueueOpen true and exposeOpen false', s?.workQueueOpen === true && s?.exposeOpen === false, JSON.stringify(s));
  let L = await waitLook(page, (l) => l.groups.length === ORDER.length && l.chips.length === ORDER.length && l.chips.every((c) => c.id === 'none' ? +c.n >= 1 : c.n === '1'));
  check('A: the groups are Needs you, Stopped, Busy but accepting input, Busy, No status, each with its windows',
    L.open && L.mode === 'queue' && queueShapeOk(L) && L.groups.map((g) => g.head).join('|') === 'Needs you|Stopped|Busy but accepting input|Busy|No status',
    JSON.stringify(L.groups.map((g) => [g.id, g.tiles.map((t) => t.text.slice(0, 20))])));
  const all = L.groups.flatMap((g) => g.tiles.map((t) => t.id));
  check('A: the windows that report nothing are in No status, last, and no tile sits outside a group', L.plainTiles === 0 && new Set(all).size === all.length && all.length >= 5 && L.groups[4].tiles.length >= 1, `${all.length} tiles, ${L.plainTiles} loose`);
  check('A: five chips, each with its count, all on and on screen', L.chips.length === ORDER.length && L.chips.every((c) => c.vis && c.pressed === 'true' && (c.id === 'none' ? +c.n >= 1 : c.n === '1')) && L.chips.map((c) => c.id).join() === ORDER.join(), JSON.stringify(L.chips));
  await page.screenshot({ path: '/src/screenshots/verify/work-queue-phone.png' });

  // A chip hides its group, and the choice is remembered across a reopen.
  check('A: the Stopped chip was tapped', await tapChip(page, 'idle'));
  L = await waitLook(page, (l) => l.groups.length === ORDER.length - 1);
  check('A: Stopped is hidden, the others keep their order, the chip shows it off but keeps its count',
    queueShapeOk(L, ['idle']) && L.chips.find((c) => c.id === 'idle')?.pressed === 'false' && L.chips.find((c) => c.id === 'idle')?.n === '1', JSON.stringify({ o: qOrder(L), c: L.chips }));
  await cmd(page, 'setWorkQueue', false);
  await stateUntil(page, (st) => st.workQueueOpen === false);
  await cmd(page, 'setWorkQueue', true);
  await stateUntil(page, (st) => st.workQueueOpen === true);
  L = await waitLook(page, (l) => l.groups.length >= 3 && l.chips.length === ORDER.length);
  check('A: reopened, Stopped is still hidden', queueShapeOk(L, ['idle']) && L.chips.find((c) => c.id === 'idle')?.pressed === 'false', JSON.stringify({ o: qOrder(L) }));
  await tapChip(page, 'idle');
  L = await waitLook(page, (l) => l.groups.length === ORDER.length);
  check('A: a second tap brings it back, in its place', queueShapeOk(L) && L.chips.every((c) => c.pressed === 'true'), JSON.stringify(qOrder(L)));

  // Closing.
  check('A: setWorkQueue with a bad argument answers false', (await cmd(page, 'setWorkQueue', 'true')) === false && (await cmd(page, 'setWorkQueue')) === false);
  check('A: setWorkQueue(false) answers true', (await cmd(page, 'setWorkQueue', false)) === true);
  s = await stateUntil(page, (st) => st.workQueueOpen === false);
  check('A: closed, and the state says so', !(await look(page)).open && s?.workQueueOpen === false && s?.exposeOpen === false, JSON.stringify(s));

  await cmd(page, 'setWorkQueue', true);
  await stateUntil(page, (st) => st.workQueueOpen === true);
  await waitLook(page, (l) => l.groups.length === ORDER.length);
  await page.keyboard.press('Escape');
  s = await stateUntil(page, (st) => st.workQueueOpen === false);
  check('A: Escape closes it and pushes workQueueOpen false', !(await look(page)).open && s?.workQueueOpen === false, JSON.stringify(s));

  await cmd(page, 'setWorkQueue', true);
  await stateUntil(page, (st) => st.workQueueOpen === true);
  await waitLook(page, (l) => l.groups.length === ORDER.length);
  const xr = await page.evaluate(() => { const b = window.splitManager.expose.renderRoot.querySelector('.head .ex-close'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  if (xr) await page.touchscreen.tap(xr.x, xr.y);
  s = await stateUntil(page, (st) => st.workQueueOpen === false);
  check("A: a tap on the header's × closes it and pushes workQueueOpen false", !!xr && !(await look(page)).open && s?.workQueueOpen === false, JSON.stringify({ xr, s: s?.workQueueOpen }));

  // A tile: the same pick as Exposé's.
  await cmd(page, 'setWorkQueue', true);
  await stateUntil(page, (st) => st.workQueueOpen === true);
  L = await waitLook(page, (l) => l.groups.length === ORDER.length);
  await sleep(800);
  const from = await activeWindow(page);
  const pos = await page.evaluate((from) => {
    const t = [...window.splitManager.expose.renderRoot.querySelectorAll('.tile')].find((x) => x.dataset.window && x.dataset.window !== from);
    t?.scrollIntoView({ block: 'center' });
    const b = t?.getBoundingClientRect();
    return b ? { id: t.dataset.window, x: b.left + b.width / 2, y: b.top + b.height / 2 } : null;
  }, from);
  if (pos) await page.touchscreen.tap(pos.x, pos.y);
  s = await stateUntil(page, (st) => st.workQueueOpen === false);
  await sleep(500);
  check('A: a tap on a tile switches the window and closes it', !!pos && !(await look(page)).open && s?.workQueueOpen === false && (await activeWindow(page)) === pos.id, JSON.stringify({ pos, from, now: await activeWindow(page) }));

  // The two modes of one overlay.
  await cmd(page, 'setWorkQueue', true);
  await stateUntil(page, (st) => st.workQueueOpen === true);
  check('A: setExpose(false) with the Work Queue open leaves it open', (await cmd(page, 'setExpose', false)) === true && (await look(page)).mode === 'queue' && (await look(page)).open);
  check('A: setExpose(true) switches to Exposé', (await cmd(page, 'setExpose', true)) === true);
  s = await stateUntil(page, (st) => st.exposeOpen === true);
  L = await waitLook(page, (l) => l.mode === 'windows' && l.sessionTiles > 0);
  check('A: Exposé shows its tiles in session sections (no work groups), and the state says exposeOpen true and workQueueOpen false', L.mode === 'windows' && L.groups.length === 0 && L.plainTiles === 0 && L.sessionTiles >= 4 && s?.exposeOpen === true && s?.workQueueOpen === false, JSON.stringify({ L: [L.plainTiles, L.sessionTiles], s }));
  await cmd(page, 'setExpose', false);
  await stateUntil(page, (st) => st.exposeOpen === false);
  await resetChips(page);
  await ctx.close();
}

async function partB(browser, errors) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 } }, null, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const btn = () => page.evaluate(() => {
    const b = window.splitManager.toolbar.renderRoot.querySelector('button[aria-label^="Work Queue"]');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  });
  let b = await btn();
  if (!b) {
    await page.evaluate(() => window.splitManager.toolbar._toggleTools?.());
    await sleep(500);
    b = await btn();
  }
  check('B: the toolbar has a Work Queue button on the desktop', !!b, JSON.stringify(b));
  if (b) await page.mouse.click(b.x, b.y);
  let L = await waitLook(page, (l) => l.groups.length === ORDER.length);
  check('B: the button opens the Work Queue: the groups in order', L.open && L.mode === 'queue' && queueShapeOk(L), JSON.stringify(qOrder(L)));
  await page.screenshot({ path: '/src/screenshots/verify/work-queue-desktop.png' });
  const c = L.chips.find((x) => x.id === 'working');
  if (c) await page.mouse.click(c.x, c.y);
  L = await waitLook(page, (l) => l.groups.length === 3);
  check('B: the Busy chip hides its group', queueShapeOk(L, ['working']) && L.chips.find((x) => x.id === 'working')?.pressed === 'false', JSON.stringify(qOrder(L)));
  const c2 = L.chips.find((x) => x.id === 'working');
  if (c2) await page.mouse.click(c2.x, c2.y);
  L = await waitLook(page, (l) => l.groups.length === ORDER.length);
  check('B: and brings it back', queueShapeOk(L), JSON.stringify(qOrder(L)));
  await page.keyboard.press('Escape');
  await sleep(400);
  check('B: Escape closes it', !(await look(page)).open);
  await resetChips(page);
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  try { tmux('select-window', '-t', 'dev:0'); } catch (e) { /* the harness session */ }
  for (const [w, v] of Object.entries(STATUS)) tmux('set-option', '-t', w, '-w', '@ttg_working', v);
  await sleep(2000);
  await partA(browser, errors);
  await partB(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

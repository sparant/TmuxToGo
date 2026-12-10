// Verification driver: a tap that closes a panel is only that close, and the close is the app's
// (worklist item 177; resources/js/tap-keyboard.js panelsAside / tapAfterAside, view-gate.js
// dismissPanel). A fake native host recording every message plays the app: it answers with views.
//
// (2) Open, sidebar floating (profile sidebar 'floating', tapKeyboard, cursorTap), a view with
//     Windows shown: a real touch tap on the terminal beside the sidebar posts ONE
//     { intent: 'closePanel', panel: 'windows' } and no raiseKeyboard, no cursorTap; the sidebar
//     stays drawn until the app's view closes it (the page writes nothing itself); the app's
//     view closes it; three more views (as the mirror updates bring them) leave it closed, and a
//     probe sampling every frame sees it close once and never come back; the next tap, with no
//     panel showing, posts raiseKeyboard.
// (1) Closed (panelFull, the full-screen list), a view with Windows shown: a pick of another
//     window posts closePanel and the list stays until the view closes it; the window switched;
//     the view that closes it and then one with the keyboard's bottom inset (Find in window)
//     leave it closed.
// BREAK=localclose serves view-gate.js without the dismissPanel wrap (the old page: it closes
// the sidebar itself): the "until the app's view" checks must fail. BREAK=raise serves
// terminal-unit.js that raises the keyboard after a closing tap: the "no raiseKeyboard" checks
// must fail.
// Run exactly like run.sh does, with DRIVER=verify-tap-confirms.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const BASE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, tapKeyboard: true, cursorTap: true };
const FLOAT = { ...BASE, sidebar: 'floating' };
const FULL = { ...BASE, sidebar: 'floating', panelFull: true };
const PANELS = ['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'];
const panels = (shown = {}) => Object.fromEntries(PANELS.map((id) => [id, { shown: !!shown[id] }]));

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 2, profile };
  // Every change of the sidebar's collapse, sampled each frame (what the person could see).
  window.__collapses = [];
  const tick = () => {
    const sb = window.splitManager?.sidebar;
    if (sb) {
      const c = !!sb.collapsed;
      if (window.__collapses.at(-1) !== c) window.__collapses.push(c);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const count = async (page, pred) => (await msgs(page)).filter(pred).length;
const isRaise = (m) => m.type === 'raiseKeyboard' || m.type === 'cursorTap';
const isClose = (m) => m.type === 'intent' && m.intent === 'closePanel';
const collapsed = (page) => page.evaluate(() => !!window.splitManager.sidebar.collapsed);
const collapses = (page) => page.evaluate(() => window.__collapses.slice());
const resetCollapses = (page) => page.evaluate(() => { window.__collapses = [!!window.splitManager.sidebar.collapsed]; });
async function until(page, fn, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(100); }
  return false;
}

async function newPage(browser, profile, viewport, errors) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: true, hasTouch: true, httpCredentials: { username: 'wt', password: 'wt' } });
  const swap = async (file, from, to) => ctx.route(`**/js/${file}`, async (route) => {
    const res = await route.fetch();
    const text = await res.text();
    if (!text.includes(from)) throw new Error('BREAK anchor missing: ' + from);
    await route.fulfill({ response: res, body: text.replace(from, to) });
  });
  if (process.env.BREAK === 'localclose') await swap('view-gate.js', "gate.wrap(sb, 'dismissPanel',", "(() => {})(sb, 'dismissPanel',");
  if (process.env.BREAK === 'raise') await swap('terminal-unit.js', "if (tapAfterAside(closed) === 'spent') {", "if (false) {");
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout && window.__hostMsgs?.some((m) => m.type === 'hello'), null, { timeout: 20000 });
  await sleep(1200);
  return { ctx, page };
}
const view = (page, v) => page.evaluate((v) => window.tmuxToGoHost.view(v), v);

// A point on the terminal outside the sidebar's box (on the side with more room).
const terminalBeside = (page) => page.evaluate(() => {
  const t = window.splitManager.focusedView.terminal.element.getBoundingClientRect();
  const s = window.splitManager.sidebar.getBoundingClientRect();
  const sbOpen = !window.splitManager.sidebar.collapsed && s.width > 0;
  const left = sbOpen ? Math.max(t.left, s.left) - t.left : 0;
  const right = sbOpen ? t.right - Math.min(t.right, s.right) : t.width;
  const x = !sbOpen ? t.left + t.width / 2 : right >= left ? (s.right + t.right) / 2 : (t.left + s.left) / 2;
  return { x, y: t.top + t.height * 0.6 };
});

async function floating(browser, errors) {
  const { ctx, page } = await newPage(browser, FLOAT, { width: 900, height: 420 }, errors);
  tmux('select-window', '-t', 'dev:tapok');
  let rev = 1;
  await view(page, { rev, panels: panels({ windows: true }) });
  check('open: the view shows the Windows sidebar', await until(page, async () => !(await collapsed(page))));
  await sleep(600);
  await resetCollapses(page);
  const r0 = await count(page, isRaise), c0 = await count(page, isClose);
  const p = await terminalBeside(page);
  const onTerm = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.xterm'), p);
  check('open: the tap point is on the terminal beside the sidebar', onTerm, JSON.stringify(p));
  await page.touchscreen.tap(p.x, p.y);
  await until(page, async () => (await count(page, isClose)) > c0, 2000);
  await sleep(500);
  const intents = (await msgs(page)).filter(isClose).slice(c0);
  check('open: the tap posts one closePanel for windows', intents.length === 1 && intents[0].panel === 'windows', JSON.stringify(intents));
  check('open: the tap posts no raiseKeyboard and no cursorTap', (await count(page, isRaise)) === r0, `${r0} -> ${await count(page, isRaise)}`);
  check('open: the sidebar stays until the app\'s view closes it', !(await collapsed(page)));
  rev++; await view(page, { rev, panels: panels({}) });
  check('open: the app\'s view closes it', await until(page, () => collapsed(page)));
  for (let i = 0; i < 3; i++) { rev++; await view(page, { rev, panels: panels({}), profile: { ...FLOAT, insets: { ...Z, bottom: i } } }); await sleep(250); }
  await sleep(400);
  const seen = await collapses(page);
  check('open: over three more views the sidebar closed once and never came back', JSON.stringify(seen) === '[false,true]', JSON.stringify(seen));
  const r1 = await count(page, isRaise);
  const q = await terminalBeside(page);
  await page.touchscreen.tap(q.x, q.y);
  check('open: the next tap, no panel showing, raises the keyboard', await until(page, async () => (await count(page, isRaise)) === r1 + 1, 2000));
  await ctx.close();
}

async function full(browser, errors) {
  const { ctx, page } = await newPage(browser, FULL, { width: 382, height: 678 }, errors);
  tmux('select-window', '-t', 'dev:tapok');
  const target = tmux('display-message', '-p', '-t', 'dev:tapok2', '#{window_id}');
  let rev = 1;
  await view(page, { rev, panels: panels({ windows: true }) });
  check('closed: the view shows the full Windows list', await until(page, async () => !(await collapsed(page))));
  await sleep(800);
  await resetCollapses(page);
  const c0 = await count(page, isClose);
  const sel = `.window-tab[data-win="${target}"]`;
  for (let i = 0; i < 2 && (await count(page, isClose)) === c0; i++) {
    const b = await page.evaluate((sel) => { const r = window.splitManager.sidebar.shadowRoot.querySelector(sel)?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; }, sel);
    if (!b) break;
    await page.touchscreen.tap(b.x, b.y);
    await sleep(700);
  }
  const intents = (await msgs(page)).filter(isClose).slice(c0);
  check('closed: the pick posts one closePanel for windows', intents.length === 1 && intents[0].panel === 'windows', JSON.stringify(intents));
  check('closed: the list stays until the app\'s view closes it', !(await collapsed(page)));
  check('closed: the pick switched the window', await until(page, async () => tmux('display-message', '-p', '-t', 'dev', '#{window_id}') === target, 3000));
  rev++; await view(page, { rev, panels: panels({}) });
  check('closed: the app\'s view closes the list', await until(page, () => collapsed(page)));
  // Find in window: the keyboard's bottom inset in the next view.
  rev++; await view(page, { rev, panels: panels({}), profile: { ...FULL, insets: { ...Z, bottom: 300 } } });
  await sleep(600);
  const seen = await collapses(page);
  check('closed: find\'s view leaves the Windows list closed', (await collapsed(page)) && JSON.stringify(seen) === '[false,true]', JSON.stringify(seen));
  await ctx.close();
}

(async () => {
  tmux('new-window', '-d', '-t', 'dev', '-n', 'tapok', 'bash');
  tmux('new-window', '-d', '-t', 'dev', '-n', 'tapok2', 'bash');
  await sleep(600);
  const browser = await chromium.launch();
  const errors = [];
  try {
    await floating(browser, errors);
    await full(browser, errors);
  } finally {
    for (const w of ['tapok', 'tapok2']) { try { tmux('kill-window', '-t', `dev:${w}`); } catch (e) { /* gone */ } }
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

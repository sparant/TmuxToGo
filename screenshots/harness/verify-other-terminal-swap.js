// Verification driver: a switch to a window the HIDDEN other terminal holds swaps the two
// (split-manager.js, other-terminal.js isSwapPick). The other terminal on with A | B, then
// off (only A visible); then, each deterministic and with no waiting on a timer in the page:
//   • Last used flip (lastUsedStep back:1) shows B in the visible terminal, and the hidden
//     other terminal takes A (state.otherTerminal.window); flipped again shows A, the hidden
//     one B; the flip never lands on a window shown twice;
//   • reopening the other terminal shows the window the main terminal does not;
//   • a tap on the recents tab of the window the hidden terminal holds does the same;
//   • while both are on screen a pick of the other's window still moves the focus only.
// Run exactly like run.sh does, with DRIVER=verify-other-terminal-swap.js. Chromium.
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
const PHONE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, sidebar: 'floating', views: 'two' };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const lastState = (page) => page.evaluate(() => {
  const all = window.__hostMsgs || [];
  for (let i = all.length - 1; i >= 0; i--) if (all[i].type === 'state' || all[i].type === 'hello') return all[i].state;
  return null;
});
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  let v = null;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(150); }
  return v;
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const wins = (page) => page.evaluate(() => {
  const m = window.splitManager;
  return { main: m.units[0]?.layout?.activeWindowId || null, other: m.units[1]?.layout?.activeWindowId || null,
    parked: m.units.map((u) => !!u.region.closest('.split-park')) };
});
const mainIs = (page, id) => until(async () => (await wins(page)).main === id, 4000);
const otherIs = (page, id) => until(async () => (await wins(page)).other === id, 4000);
function windowIds() {
  const ids = {};
  for (const line of tmux('list-windows', '-a', '-F', '#{window_id} #{session_name}:#{window_name}').trim().split('\n')) {
    const [id, name] = line.split(' ');
    ids[name] = id;
  }
  return ids;
}
const goTo = (page, id) => page.evaluate((id) => window.splitManager.goToWindow(id), id);
const flip = async (page) => { await cmd(page, 'lastUsedStep', { back: 1 }); await sleep(700); await cmd(page, 'lastUsedStep', { commit: true }); await sleep(700); };
const tabAt = (page, id) => page.evaluate((id) => {
  const tb = window.splitManager.toolbar, rr = tb.shadowRoot;
  const tabs = rr.querySelector('.tabs');
  const i = tb.recent.findIndex((w) => w.id === id);
  const el = rr.querySelectorAll('.rtab:not(.spare) .tab')[i];
  if (!el) return null;
  const box = tabs.getBoundingClientRect();
  let r = el.getBoundingClientRect();
  if (r.left < box.left + 4 || r.right > box.right - 4) { tabs.scrollLeft += (r.left - box.left) - (box.width - r.width) / 2; r = el.getBoundingClientRect(); }
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, id);

(async () => {
  try { tmux('select-window', '-t', 'dev:0'); } catch (e) { /* harness session */ }
  const errors = [];
  const browser = await chromium.launch();
  const W = windowIds();
  const A = W['dev:server'], B = W['dev:build'];
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 382, height: 678 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(fakeHost, PHONE);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await until(() => page.evaluate(() => !!(window.__hostMsgs || []).find((x) => x.type === 'hello') && !!window.splitManager?.units?.[0]?.layout), 45000);
  await sleep(1500);
  for (const id of [B, A]) { await goTo(page, id); await mainIs(page, id); await sleep(500); }
  await cmd(page, 'otherTerminal', { on: true, arrange: 'stacked' });
  await otherIs(page, B);
  await sleep(800);
  let w = await wins(page);
  check('setup: both on screen, main A, other B', w.main === A && w.other === B && !w.parked.some(Boolean), JSON.stringify(w));

  // While both are on screen a pick of the other's window changes nothing.
  await page.evaluate((id) => window.splitManager.goToWindow(id), B);
  await sleep(700);
  w = await wins(page);
  check('both on screen: picking the other\'s window moves only the focus', w.main === A && w.other === B, JSON.stringify(w));

  await cmd(page, 'otherTerminal', { on: false });
  await sleep(800);
  w = await wins(page);
  check('other terminal off: parked, still holding B', w.parked[1] === true && w.other === B && w.main === A, JSON.stringify(w));

  await flip(page);
  check('flip 1: the visible terminal shows B', await mainIs(page, B), JSON.stringify(await wins(page)));
  w = await wins(page);
  const st1 = await lastState(page);
  check('flip 1: the hidden other terminal took A, and the bridge says so', await otherIs(page, A) && st1?.otherTerminal?.window === A, JSON.stringify({ w, st: st1?.otherTerminal }));
  await flip(page);
  check('flip 2: A shows again', await mainIs(page, A), JSON.stringify(await wins(page)));
  check('flip 2: the hidden one holds B', await otherIs(page, B), JSON.stringify(await wins(page)));
  await flip(page);
  check('flip 3: B shows', await mainIs(page, B), JSON.stringify(await wins(page)));

  await cmd(page, 'otherTerminal', { on: true, arrange: 'stacked' });
  await sleep(900);
  w = await wins(page);
  check('reopening shows the window the main terminal does not (other A, main B)', w.main === B && w.other === A && !w.parked.some(Boolean), JSON.stringify(w));
  await cmd(page, 'otherTerminal', { on: false });
  await sleep(800);

  // A tap on the recents tab of the window the hidden terminal holds.
  const pos = await tabAt(page, A);
  if (pos) await page.touchscreen.tap(pos.x, pos.y);
  check('recents tap: the visible terminal shows A', !!pos && await mainIs(page, A), JSON.stringify({ pos, w: await wins(page) }));
  check('recents tap: the hidden one took B', await otherIs(page, B), JSON.stringify(await wins(page)));
  await page.screenshot({ path: '/src/screenshots/verify/other-terminal-swap.png' });

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

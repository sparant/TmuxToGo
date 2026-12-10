// Verification driver: find keeps the terminal's size (profile findKeepsSize, feature
// findKeepsSize; resources/js/find-keep.js, panel-host.js; tmuxtogo-ios worklist item 245).
// A fake host with the closed phone's profile (recents, every control hosted, hostInput,
// hostFind) at 402×874 with touch:
//
//   • hello lists findKeepsSize; state.findKeep says off, with the terminal's cols and rows;
//   • two marker lines, on the top row and low under the cover; findOpen, findSet; then the profile with the
//     keyboard's bottom inset, the toolbar row hidden (the closed phone typing) AND findKeepsSize
//     (the app's cover-first entry, one message): the terminal keeps its cols, rows and box and the
//     toolbar row, tmux gets no new size, no resize is counted;
//   • each current match (the first, then after findNext) is brought out from under the
//     covered bottom: state.findKeep.inView, the pan below 0, the match's row above the inset;
//   • a one-finger drag over the terminal pans it (the pan follows the finger, clamped), and
//     selects nothing;
//   • the exit (the app's vacate-first message): the profile without the flag and with the
//     keyboard gone re-fits once — the pan back to 0, the size as before Find (nothing to
//     re-fit at all), the focus attribute gone; with the keyboard staying up instead, the
//     terminal fits the part above it in that one step.
//
// BREAK=1 serves panel-host.js with the flag ignored: the size-kept checks must then fail.
// Run exactly like run.sh does, with DRIVER=verify-find-keep.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const REST = { top: 0, right: 0, bottom: 34, left: 0 };
const KB = { top: 0, right: 0, bottom: 380, left: 0 };
const PROFILE = { toolbar: 'recents', hostControls: ALL, hostInput: true, hostFind: true, insets: REST };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p);
const stateNow = (page) => page.evaluate(() => window.tmuxToGoHost?.getState() || null);
async function until(page, pred, ms = 6000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await stateNow(page);
    if (s && pred(s)) return s;
    await sleep(120);
  }
  return s;
}
const term = (page) => page.evaluate(() => {
  const u = window.splitManager.focusedUnit;
  const el = document.querySelector('#app .region-term');
  const r = el.getBoundingClientRect();
  return { rows: u.terminal.rows, cols: u.terminal.cols, height: Math.round(r.height), width: Math.round(r.width) };
});
const clients = () => { try { return tmux('list-clients', '-F', '#{client_width}x#{client_height}').trim(); } catch { return ''; } };
// The current match's row as drawn now (viewport y of its centre), and the open part's bottom.
const matchY = (page) => page.evaluate(() => {
  const m = window.splitManager;
  const cur = m.find?.current;
  const p = cur && m.find.buffer && m.focusedUnit?.findPoint?.(m.find.buffer.lines, cur);
  return p ? p.y : null;
});

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/panel-host.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("const findKeeps = profile?.findKeepsSize === true;", 'const findKeeps = false;');
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, PROFILE);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  try { tmux('select-window', '-t', 'dev:editor'); } catch { /* ignore */ }
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);

  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  check('hello lists findKeepsSize', !!hello && hello.features.includes('findKeepsSize'), JSON.stringify(hello?.features));
  let s = await stateNow(page);
  check('state.findKeep is off, with the terminal\'s size', s?.findKeep?.on === false && s.findKeep.cols > 0 && s.findKeep.rows > 0,
    JSON.stringify(s?.findKeep));

  // Two markers: on the top row and on the row above the prompt at the bottom, so each step
  // needs its own pan (the command line spells them apart).
  const n = Math.max(4, (s?.findKeep?.rows || 40) - 3);
  try {
    tmux('send-keys', '-t', 'dev:editor', `clear; echo FK""MARK one; seq 1 ${n}; echo FK""MARK two`, 'Enter');
  } catch { /* ignore */ }
  await sleep(1500);
  const t0 = await term(page);
  const c0 = clients();
  check('findOpen answers true', await cmd(page, 'findOpen') === true);
  await cmd(page, 'findSet', { query: 'fkmark' });
  s = await until(page, (x) => x.find?.open && !x.find.reading && x.find.count >= 2);
  check('two matches on screen', s?.find?.count === 2, JSON.stringify(s?.find));
  const resizes0 = s?.findKeep?.resizes;

  // The app's cover-first entry: the keyboard's inset and the flag in one profile.
  check('setProfile with the keyboard\'s inset and findKeepsSize answers true',
    await setProfile(page, { ...PROFILE, insets: KB, toolbarHidden: true, findKeepsSize: true }) === true);
  await sleep(900);
  let t = await term(page);
  check('the terminal kept its cols, rows and box', JSON.stringify(t) === JSON.stringify(t0), JSON.stringify({ before: t0, after: t }));
  check('tmux got no new size', clients() === c0, JSON.stringify({ before: c0, after: clients() }));
  const rowKept = await page.evaluate(() => !document.documentElement.hasAttribute('data-ttg-toolbar-hidden'));
  check('the toolbar row stays while the size is kept (toolbarHidden waits for the exit)', rowKept);
  s = await until(page, (x) => x.findKeep?.on === true);
  check('state.findKeep is on; no resize counted', s?.findKeep?.on === true && s.findKeep.resizes === resizes0,
    JSON.stringify({ resizes0, now: s?.findKeep }));

  // Stepping: each current match is brought out from under the cover.
  const openBottom = 874 - KB.bottom;
  // The terminals are drawn only inside #app (overflow hidden while kept): a row panned above
  // its top is under the toolbar row, not shown, whatever the insets leave uncovered.
  const appTop = await page.evaluate(() => document.getElementById('app').getBoundingClientRect().top);
  const shown = async (label) => {
    // A new current match is revealed by the find bubble's placement (once per match).
    const st = await until(page, (x) => x.findKeep?.inView === true);
    const y = await matchY(page);
    check(`${label}: the match is shown above the cover and below the toolbar row (state.findKeep.inView, its row inside #app above the inset)`,
      st?.findKeep?.inView === true && y !== null && y < openBottom && y > appTop, JSON.stringify({ findKeep: st?.findKeep, y, openBottom, appTop }));
    return st?.findKeep?.panY;
  };
  const pan1 = await shown('the first match');
  await cmd(page, 'findNext');
  await sleep(300);
  const pan2 = await shown('after findNext');
  check('the other match moved the pan', Number.isFinite(pan2) && pan2 !== pan1, JSON.stringify({ pan1, pan2 }));
  // The covered (bottom) match pans up; the top-row match brings the terminal all the way back
  // down (pan 0): the row above the uncovered part is the toolbar's, not open (the VM's
  // FindKeepsSizeUITests/testSteppingBringsEachMatchIntoView saw pans [-81, -40, -81]).
  check('the covered match panned the terminal up, the top match brought it back to 0',
    [pan1, pan2].some((p) => p < 0) && [pan1, pan2].includes(0), JSON.stringify({ pan1, pan2 }));
  await cmd(page, 'findNext');
  await sleep(300);
  const pan3 = await shown('stepping wraps');
  check('stepping wraps to the first match\'s pan', pan3 === pan1, JSON.stringify({ pan1, pan2, pan3 }));
  t = await term(page);
  check('stepping resized nothing', JSON.stringify(t) === JSON.stringify(t0), JSON.stringify({ before: t0, after: t }));

  // A one-finger drag pans the terminal (CDP touch events: a real touch sequence).
  const cdp = await ctx.newCDPSession(page);
  const touchAt = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const before = (await stateNow(page))?.findKeep?.panY;
  await touchAt('touchStart', 200, 200);
  for (let i = 1; i <= 8; i++) { await touchAt('touchMove', 200, 200 + i * 10); await sleep(20); }
  await touchAt('touchEnd', 200, 280);
  s = await until(page, (x) => x.findKeep?.panY !== before);
  const after = s?.findKeep?.panY;
  check('a drag down by 80 px pans the terminal back down (clamped at 0)',
    Number.isFinite(after) && Math.abs(after - Math.min(0, before + 80)) <= 1, JSON.stringify({ before, after }));
  const sel = await page.evaluate(() => window.splitManager.focusedUnit?.terminal?.getSelection?.() || '');
  check('the drag selected nothing', sel === '', JSON.stringify(sel));
  t = await term(page);
  check('the drag resized nothing', JSON.stringify(t) === JSON.stringify(t0));

  // The app's vacate-first exit: findClose, then the profile without the flag and with the
  // keyboard gone, one message.
  check('findClose answers true', await cmd(page, 'findClose') === true);
  check('setProfile back to rest answers true', await setProfile(page, { ...PROFILE, insets: REST }) === true);
  s = await until(page, (x) => x.findKeep?.on === false);
  await sleep(800);
  t = await term(page);
  check('off: the pan is back at 0', s?.findKeep?.on === false && s.findKeep.panX === 0 && s.findKeep.panY === 0, JSON.stringify(s?.findKeep));
  check('the size is the one from before Find', JSON.stringify(t) === JSON.stringify(t0), JSON.stringify({ before: t0, after: t }));
  const attr = await page.evaluate(() => document.documentElement.hasAttribute('data-ttg-find-keep'));
  check('nothing of the pan is left on the page', attr === false);

  // Leaving Find with the keyboard staying up: the terminal fits above it, in that one step.
  await cmd(page, 'findOpen');
  await setProfile(page, { ...PROFILE, insets: KB, toolbarHidden: true, findKeepsSize: true });
  await sleep(600);
  check('back in Find: kept again', JSON.stringify(await term(page)) === JSON.stringify(t0));
  await cmd(page, 'findClose');
  await setProfile(page, { ...PROFILE, insets: KB, toolbarHidden: true });
  await sleep(900);
  t = await term(page);
  check('left with the keyboard up: fewer rows, the same cols', t.rows < t0.rows && t.cols === t0.cols, JSON.stringify({ before: t0, after: t }));
  await setProfile(page, { ...PROFILE, insets: REST });
  await sleep(600);

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.screenshot({ path: '/src/screenshots/verify/find-keep.png' }).catch(() => {});
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

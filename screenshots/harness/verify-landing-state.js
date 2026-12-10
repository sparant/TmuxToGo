// Verification driver: state.landing / state.shownWindow (host bridge feature `landing`, item 319;
// landing-state.js, README § Host bridge). A fake host records every state the page posts. A page on
// another session's window has its socket dropped (a phone app coming back); the reconnect parks on
// the base session's window and hops back. On every state change we sample landing and shownWindow:
//   • landing is true while any window other than the final one shows (the parked one included),
//   • landing turns false only with the final window shown and the prose layer applied (state.prose
//     does not change afterwards),
//   • it ends in the session and window the view left, and it does not start true at a first connect.
// Every sample is printed, so the sequence the person would have seen is in the log. BREAK=1 serves a
// bridge whose landing is always false: the driver must then fail.
// Run exactly like run.sh does, with DRIVER=verify-landing-state.js (TTG_RECONNECT_TIME=1 is set there).
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const fakeHost = () => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ t: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, proseText: true } };
};
const states = (page) => page.evaluate(() => (window.__hostMsgs || []).filter((x) => x.m.type === 'state')
  .map((x) => ({ t: Math.round(x.t), landing: x.m.state.landing, shown: x.m.state.shownWindow, prose: x.m.state.prose, link: x.m.state.link, reconnecting: x.m.state.reconnecting })));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1400, height: 900 } });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/host-bridge.js', async (route) => {
      const r = await route.fetch();
      let body = await r.text();
      body = body.replace('st.landing = !!manager?.toolbar?.landing;', 'st.landing = false;');
      route.fulfill({ response: r, body });
    });
  }
  await ctx.addInitScript(fakeHost);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.splitManager?.units?.[0]?.layout, null, { timeout: 20000 });
  await sleep(2000);

  const hello = await page.evaluate(() => (window.__hostMsgs.find((x) => x.m.type === 'hello') || {}).m);
  check('hello lists the feature landing', !!hello?.features?.includes('landing'));
  let st = await states(page);
  check('a first connect is not a landing', st.length > 0 && st.every((s) => s.landing === false), JSON.stringify(st.map((s) => s.landing)));

  // Another session's window, as the sidebar does.
  const dir = await page.evaluate(() => (window.splitManager.units[0].layout.allWindows || []).map((w) => ({ id: w.id, session: w.session, name: w.name })));
  const target = dir.find((w) => w.session === 'scratch' && w.name === 'state') || dir.find((w) => w.session === 'scratch');
  if (!target) { console.log('FAIL  harness: no scratch window staged'); process.exit(1); }
  await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [target.id, target.session]);
  await page.waitForFunction(([id]) => window.splitManager.units[0].layout?.activeWindowId === id, [target.id], { timeout: 10000 });
  await sleep(1500);
  const before = (await states(page)).pop();
  check('settled on the target before the drop: landing false, shownWindow = target', before.landing === false && before.shown === target.id, JSON.stringify(before));

  // The phone app coming back: the socket is gone, the unit remembers the view.
  const mark = await page.evaluate(() => (window.__hostMsgs.length));
  await page.evaluate(() => { window.splitManager.units[0].ws.close(); });
  await page.waitForFunction((n) => (window.__hostMsgs.slice(n).some((x) => x.m.type === 'state' && x.m.state.landing === false
    && window.splitManager.units[0].ws?.readyState === 1)), mark, { timeout: 30000 }).catch(() => {});
  await sleep(2500);
  const all = await states(page);
  const seq = (await page.evaluate((n) => window.__hostMsgs.slice(n).filter((x) => x.m.type === 'state').length, mark));
  const run = all.slice(all.length - seq);
  for (const s of run) console.log(`  t=${s.t} landing=${s.landing} shown=${s.shown} prose=${s.prose} link=${s.link} reconnecting=${s.reconnecting}`);

  check('landing went true at the close', run.length > 0 && run[0].landing === true, JSON.stringify(run[0]));
  const last = run[run.length - 1];
  check('it ends false with the final window shown', last?.landing === false && last.shown === target.id, JSON.stringify(last));
  const firstFalse = run.findIndex((s) => s.landing === false);
  check('no state is false before the end of the landing', run.slice(firstFalse).every((s) => s.landing === false), JSON.stringify(run.map((s) => s.landing)));
  const bad = run.filter((s) => s.shown && s.shown !== target.id && s.landing === false);
  check('landing is true whenever an intermediate window shows', bad.length === 0, JSON.stringify(bad));
  const lateProse = run.slice(firstFalse).some((s) => s.prose !== last.prose);
  check('the prose layer is applied before landing ends (state.prose does not change after)', !lateProse, JSON.stringify(run.slice(firstFalse).map((s) => s.prose)));
  const where = await page.evaluate(() => { const l = window.splitManager.units[0].layout; return { w: l.activeWindowId, s: l.sessionBase || l.sessionName }; });
  check('the view is back in the session and window it left', where.w === target.id && where.s === 'scratch', JSON.stringify(where));

  // A second drop with the same checks keeps it deterministic.
  const mark2 = await page.evaluate(() => window.__hostMsgs.length);
  await page.evaluate(() => { window.splitManager.units[0].ws.close(); });
  await sleep(6000);
  const run2 = await page.evaluate((n) => window.__hostMsgs.slice(n).filter((x) => x.m.type === 'state')
    .map((x) => ({ landing: x.m.state.landing, shown: x.m.state.shownWindow })), mark2);
  check('a second drop: true first, false last on the target', run2[0]?.landing === true && run2[run2.length - 1]?.landing === false
    && run2[run2.length - 1].shown === target.id && run2.filter((s) => s.landing === false && s.shown !== target.id).length === 0, JSON.stringify(run2));

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const badc = results.filter((r) => !r.ok);
  console.log(`\n${results.length - badc.length}/${results.length} passed`);
  process.exit(badc.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

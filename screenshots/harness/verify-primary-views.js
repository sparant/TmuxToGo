// Verification driver: the PRIMARY view (every page without a view id — a desktop browser,
// the ssh console, an app's first window) is never refused a window because some app
// window elsewhere shows it, and an app's named view is never refused one a desktop
// browser shows. The "one window, one view" rule binds only the windows of ONE app
// instance (the pages sharing a host scope: view-identity.js pageScope).
//
//   D — a desktop browser: no host, at `/`;
//   P — a phone's only app window, a named view: fake host (focusView: true), `/?view=b2`;
//   Q — the same phone's first window: fake host, `/` (the primary view, in sync with D);
//   tmux — the console, select-window on the base session.
//
// Checked:
//   • D shows no window as "in another view" (no marks), and P's heartbeat claims nothing
//     for D;
//   • D selects the window P shows: D shows it, no notice; P undisturbed;
//   • P selects the window D shows: P shows it, no notice, no focusView posted; D undisturbed;
//   • D leaving that window changes nothing for P;
//   • the console moving the base session onto P's window: D follows, P undisturbed;
//   • Q (hosted, primary) and D stay in sync, and Q picking a window shows it.
// Run exactly like run.sh does, with DRIVER=verify-primary-views.js. On a page before the
// fix (local-main 3e541fd) the D/P checks fail with "Shown in another view.".
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const BASE = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 590000).unref();

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

async function open(browser, { path = '', host = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, httpCredentials: { username: 'wt', password: 'wt' } });
  if (host) await ctx.addInitScript(fakeHost, host);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(BASE + path);
  await page.waitForFunction(() => window.splitManager?.units?.[0]?.layout?.activeWindowId, null, { timeout: 15000 });
  return { ctx, page };
}
const view = (p) => p.evaluate(() => {
  const m = window.splitManager;
  return {
    win: m.units[0].layout?.activeWindowId || null,
    session: m.logicalSession(m.units[0]),
    base: m.units[0].layout?.sessionName || '',
  };
});
const msgs = (p) => p.evaluate(() => window.__hostMsgs || []);
const notice = (p) => p.evaluate(() => document.querySelector('tmuxtogo-toolbar')?.notice || '');
const clearNotice = (p) => p.evaluate(() => { const t = document.querySelector('tmuxtogo-toolbar'); if (t) t.notice = ''; });
const go = (p, w) => p.evaluate((w) => window.splitManager.goToWindow(w.win, w.session), w);
const marked = (p) => p.evaluate(() => {
  const m = window.splitManager;
  return (m.units[0].layout?.allWindows || []).map((w) => w.id).filter((id) => m.inOtherView(id));
});
async function until(fn, pred, ms = 8000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await fn();
    if (pred(v)) return { ok: true, v };
    await sleep(200);
  }
  return { ok: false, v };
}
// A window neither page shows.
const other = (p, avoid) => p.evaluate((avoid) => {
  const m = window.splitManager;
  const w = (m.units[0].layout?.allWindows || []).find((x) => !avoid.includes(x.id));
  return w ? { win: w.id, session: w.session } : null;
}, avoid);

async function main() {
  const browser = await chromium.launch();
  const D = await open(browser);
  await sleep(1000);
  const P = await open(browser, { path: '?view=b2', host: { focusView: true } });
  await sleep(4000);   // P has beaten (claimed its window in the store)

  let d = await view(D.page), p = await view(P.page);
  // A new named view does not avoid the desktop's window (nothing of the desktop's is
  // claimed): it may start on it. Move D off for the checks below.
  if (d.win === p.win) {
    const w = await other(D.page, [p.win]);
    await go(D.page, w);
    await until(() => view(D.page), (v) => v.win === w.win, 6000);
    await sleep(2000);
    d = await view(D.page);
  }
  check('D and P on different windows', d.win && p.win && d.win !== p.win, `D ${d.win} P ${p.win}`);
  const st = await P.page.evaluate(() => window.splitManager._split.store.state['split@b2']);
  check('P has written its section (the claim the desktop must not honour)', !!st && !!st.at, JSON.stringify(st && { at: st.at, w: st.primaryWindowId }));
  check('D marks no window as shown in another view', (await marked(D.page)).length === 0, JSON.stringify(await marked(D.page)));

  // --- the desktop selects the phone's window -----------------------------------
  await clearNotice(D.page);
  await go(D.page, p);
  let r = await until(() => view(D.page), (v) => v.win === p.win, 6000);
  const nD = await notice(D.page);
  check('D selects the window P shows: D shows it', r.ok, `D ${r.v.win} wanted ${p.win}`);
  check('…with no "Shown in another view" notice', !/another view/i.test(nD), `"${nD}"`);
  await sleep(1500);
  check('…and P is undisturbed', (await view(P.page)).win === p.win);

  // --- the phone selects the desktop's window -----------------------------------
  const away = await other(D.page, [p.win]);
  await go(D.page, away);
  await until(() => view(D.page), (v) => v.win === away.win, 6000);
  await sleep(2500);   // the desktop's window, as the store would say it
  d = await view(D.page);
  const n0 = (await msgs(P.page)).length;
  await clearNotice(P.page);
  await go(P.page, d);
  r = await until(() => view(P.page), (v) => v.win === d.win, 6000);
  const sent = (await msgs(P.page)).slice(n0).filter((m) => m.type === 'focusView');
  check('P selects the window D shows: P shows it', r.ok, `P ${r.v.win} wanted ${d.win}`);
  check('…with no notice and no focusView posted', !/another view/i.test(await notice(P.page)) && sent.length === 0,
    `"${await notice(P.page)}" ${JSON.stringify(sent)}`);
  await sleep(1500);
  check('…and D is undisturbed', (await view(D.page)).win === d.win);
  check('P marks no window as shown in another view (D is no app window of its)', (await marked(P.page)).length === 0, JSON.stringify(await marked(P.page)));

  // --- the desktop leaves the shared window -------------------------------------
  p = await view(P.page);
  const next = await other(D.page, [p.win]);
  await go(D.page, next);
  await until(() => view(D.page), (v) => v.win === next.win, 6000);
  await sleep(2000);
  check('D leaving the window changes nothing for P', (await view(P.page)).win === p.win);

  // --- the console --------------------------------------------------------------
  d = await view(D.page);
  try { execFileSync('tmux', ['-S', SOCK, 'select-window', '-t', `${d.base}:${p.win}`]); } catch (e) { console.log('select-window:', String(e).slice(0, 200)); }
  r = await until(() => view(D.page), (v) => v.win === p.win, 6000);
  check('the console moves the base session onto P\'s window: D follows', r.ok, `D ${r.v.win}`);
  await sleep(2000);
  check('…and P is undisturbed', (await view(P.page)).win === p.win, `P ${(await view(P.page)).win}`);

  // --- the phone's first window (hosted, primary) and the desktop ---------------
  const Q = await open(browser, { host: { focusView: true } });
  await sleep(2000);
  d = await view(D.page);
  let q = await view(Q.page);
  check('Q (the phone\'s first window) and D are in sync', q.win === d.win, `Q ${q.win} D ${d.win}`);
  const w3 = await other(D.page, [d.win, p.win]);
  await clearNotice(Q.page);
  await go(Q.page, w3);
  r = await until(async () => [await view(Q.page), await view(D.page)], ([a, b]) => a.win === w3.win && b.win === w3.win, 6000);
  check('Q picks a window: Q and D both show it, no notice', r.ok && !/another view/i.test(await notice(Q.page)), `Q ${r.v[0].win} D ${r.v[1].win}`);
  await clearNotice(D.page);
  await go(D.page, { win: q.win, session: q.session });
  r = await until(async () => [await view(Q.page), await view(D.page)], ([a, b]) => a.win === q.win && b.win === q.win, 6000);
  check('D picks a window: both show it, no notice', r.ok && !/another view/i.test(await notice(D.page)), `Q ${r.v[0].win} D ${r.v[1].win}`);

  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.log('FAIL  driver crashed:', e); process.exit(2); });

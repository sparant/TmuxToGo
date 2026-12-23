// Verification driver: the page's hosted DRIVEN mode (plan-connection-ladder.md phase 3;
// resources/js/ladder-bridge.js, link-driven.js, terminal-unit.js).
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost) records every message. With
// `driven: true` in the init object the page recovers nothing itself:
//   • hello(runId) answers helloResult with the run id, bridge 2 and a doc id; hello (the
//     announce) says driven: true and lists the 'ladder' feature;
//   • check(runId): every socket pings and answers ok, tagged by run id;
//   • a socket closed under it is reported (socketClosed) and STAYS closed past the server's
//     reconnect interval (the page's own retry timer is off); a check says closed;
//   • keys typed while it is down are kept; reconnect(runId) reopens it (reconnectResult ok), the
//     keys arrive once (tmux shows exactly one result line), and a check is ok again;
//   • the legacy `reconnect` command is refused while driven.
// A connect's first rebuild keeps the socket the page is opening (connectRun, socket-rebuild.js).
// And not driven (a hosted page without the flag) and with no host at all: a closed socket is
// reopened by the page's own recovery (page-recovery.js, attempt 1 at once), and neither says driven.
//
// Run exactly like run.sh does, with DRIVER=verify-ladder-bridge.js (server's reconnect is 10 s).
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' }).trim();

const fakeHost = (arg) => {
  window.__hostMsgs = [];
  if (arg.handler) {
    window.webkit = { messageHandlers: { tmuxToGoHost: {
      postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
    } } };
    window.__tmuxToGoHostInit = { v: 1, ...(arg.driven ? { driven: true } : {}), profile: { toolbar: 'full' } };
  }
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs);
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(100); }
  return v;
}
const answer = (page, type, runId, ms = 8000) => until(async () => (await msgs(page)).find((m) => m.type === type && m.runId === runId), ms);
const socketsOpen = (page) => page.evaluate(() => (window.splitManager?.units || []).map((u) => u.ws?.readyState));

async function open(browser, arg) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1000, height: 700 } });
  await ctx.addInitScript(fakeHost, arg);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await until(async () => { const s = await socketsOpen(page); return s.length > 0 && s.every((x) => x === 1); }, 15000);
  await sleep(500);
  return { ctx, page, errors };
}

async function driven(browser) {
  const { ctx, page, errors } = await open(browser, { handler: true, driven: true });
  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  check('driven: the announce says driven and lists the ladder feature', hello?.driven === true && hello.features.includes('ladder'), JSON.stringify(hello && [hello.driven, hello.features.slice(-2)]));
  check('driven: the API has hello, check and reconnect', await page.evaluate(() => ['hello', 'check', 'reconnect'].every((k) => typeof window.tmuxToGoHost[k] === 'function')));

  await page.evaluate(() => window.tmuxToGoHost.hello('h1'));
  const h = await answer(page, 'helloResult', 'h1', 2000);
  check('driven: hello(runId) answers helloResult tagged h1 with bridge 2 and a doc id', h?.bridge === 2 && h.tmuxtogo === true && !!h.docId && h.driven === true, JSON.stringify(h));

  await page.evaluate(() => window.tmuxToGoHost.check('c1', 3000));
  const c1 = await answer(page, 'checkResult', 'c1', 5000);
  check('driven: check(c1) is ok, each socket with a round trip', c1?.ok === true && c1.sockets.length > 0 && c1.sockets.every((s) => typeof s.rttMs === 'number'), JSON.stringify(c1));

  // Kill the socket under the page.
  await page.evaluate(() => { window.splitManager.units[0].ws.close(); });
  const closed = await until(async () => (await msgs(page)).find((m) => m.type === 'socketClosed'), 5000);
  check('driven: a closed socket is reported as socketClosed (unit 0, primary)', closed?.unit === 0 && closed.primary === true, JSON.stringify(closed));

  // Keys typed while it is down.
  const typed = await page.evaluate(() => window.tmuxToGoHost.command('text', 'echo $((6*7))\r'));
  check('driven: text typed while the socket is down is accepted (kept)', typed === true);
  check('driven: the legacy reconnect command is refused', (await page.evaluate(() => window.tmuxToGoHost.command('reconnect'))) === false);

  await page.evaluate(() => window.tmuxToGoHost.check('c2', 2000));
  const c2 = await answer(page, 'checkResult', 'c2', 4000);
  check('driven: a check with a dead socket fails and says closed', c2?.ok === false && c2.sockets[0].reason === 'closed', JSON.stringify(c2));

  // The page's retry would come within the server's reconnect interval (10 s): stay closed past it.
  await sleep(13000);
  const st = await socketsOpen(page);
  check('driven: no timer of the page reopened it in 13 s (past the 10 s reconnect interval)', st[0] !== 1 && st[0] !== 0, JSON.stringify(st));

  await page.evaluate(() => window.tmuxToGoHost.reconnect('r1', 10000));
  const r1 = await answer(page, 'reconnectResult', 'r1', 12000);
  check('driven: reconnect(r1) reopens every socket and answers ok', r1?.ok === true && r1.sockets.every((s) => s.ok), JSON.stringify(r1));

  await page.evaluate(() => window.tmuxToGoHost.check('c3', 3000));
  const c3 = await answer(page, 'checkResult', 'c3', 5000);
  check('driven: a check after the reconnect is ok', c3?.ok === true, JSON.stringify(c3));

  // The kept keys went once.
  await sleep(1500);
  const screen = tmux('capture-pane', '-p', '-t', 'dev', '-S', '-30');
  const hits = screen.split('\n').filter((l) => l.trim() === '42').length;
  check('driven: the kept keys arrived exactly once (one "42" line, not zero, not two)', hits === 1, `lines=${hits}`);
  // Another reconnect replays nothing.
  await page.evaluate(() => window.tmuxToGoHost.reconnect('r2', 10000));
  await answer(page, 'reconnectResult', 'r2', 12000);
  await sleep(1500);
  const again = tmux('capture-pane', '-p', '-t', 'dev', '-S', '-30').split('\n').filter((l) => l.trim() === '42').length;
  check('driven: a second reconnect does not replay sent keys', again === 1, `lines=${again}`);

  // A newer run supersedes the older.
  await page.evaluate(() => { window.tmuxToGoHost.check('old', 3000); window.tmuxToGoHost.check('new', 3000); });
  await answer(page, 'checkResult', 'new', 5000);
  await sleep(500);
  check('driven: a superseded check never answers', !(await msgs(page)).some((m) => m.runId === 'old'));
  check('driven: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// A connect as the app's ladder makes it (run 1: rung 4 loaded the page, so rungs 5 and 6 are
// rebuilt): the host answers the page's hello with hello(runId) and reconnect(runId) at once. The
// rebuild keeps the socket the page is already opening, verified by its open (or a ping), instead of
// closing it while it connects and opening another (socket-rebuild.js; 2026-12-22 logs: the server
// logged a failed websocket authentication on every connect). A later rebuild reopens as before.
const LOG = '/tmp/tmuxtogo.log';
const logLines = () => require('fs').readFileSync(LOG, 'utf8').split('\n');
async function connectRun(browser) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1000, height: 700 } });
  await ctx.addInitScript(() => {
    window.__hostMsgs = [];
    window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => {
      window.__hostMsgs.push(JSON.parse(JSON.stringify(m)));
      if (m && m.type === 'hello' && !window.__ran) {
        window.__ran = true;
        window.__socketAtHello = window.splitManager?.units?.[0]?.ws?.readyState;
        setTimeout(() => { window.tmuxToGoHost.hello('k1'); window.tmuxToGoHost.reconnect('k1', 10000); }, 0);
      }
    } } } };
    window.__tmuxToGoHostInit = { v: 1, driven: true, profile: { toolbar: 'full' } };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  let sockets = 0;
  page.on('websocket', (w) => { if (/\/ws(\?|$)/.test(w.url())) sockets++; });
  const at0 = logLines().length;
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const k1 = await answer(page, 'reconnectResult', 'k1', 15000);
  const atHello = await page.evaluate(() => window.__socketAtHello);
  check('connect: the first rebuild answers ok, keeping the socket the page opened', k1?.ok === true && k1.sockets[0]?.kept === true,
    `${JSON.stringify(k1)}; socket at the hello: ${atHello}`);
  check('connect: ...so the page opened one socket, not two', sockets === 1, `sockets=${sockets}`);
  await page.evaluate(() => window.tmuxToGoHost.check('k1c', 3000));
  const kc = await answer(page, 'checkResult', 'k1c', 5000);
  check('connect: a check after it is ok (the kept socket is live)', kc?.ok === true, JSON.stringify(kc));
  const unauth = logLines().slice(at0).filter((l) => /failed to authenticate websocket/.test(l));
  check('connect: the server saw no socket closed before it signed in', unauth.length === 0, unauth.slice(0, 2).join(' | '));
  await page.evaluate(() => window.tmuxToGoHost.reconnect('k2', 10000));
  const k2 = await answer(page, 'reconnectResult', 'k2', 12000);
  check('connect: a later rebuild reopens the socket, as before', k2?.ok === true && !k2.sockets[0]?.kept && sockets === 2, `${JSON.stringify(k2)} sockets=${sockets}`);
  check('connect: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

async function notDriven(browser, label, arg) {
  const { ctx, page, errors } = await open(browser, arg);
  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  if (arg.handler) check(`${label}: hello does not say driven`, hello && !('driven' in hello) && !hello.features.includes('ladder'));
  // [AMENDED ON PURPOSE, plan-desktop-page-recovery-225: the page's own recovery makes attempt 1
  // at once, so the socket is no longer seen closed for a timer's length; it must be a NEW
  // socket, open again.]
  await page.evaluate(() => { window.__oldWs = window.splitManager.units[0].ws; window.splitManager.units[0].ws.close(); });
  const back = await until(async () => (await socketsOpen(page))[0] === 1
    && await page.evaluate(() => window.splitManager.units[0].ws !== window.__oldWs), 20000);
  check(`${label}: a closed socket is reopened by the page's own recovery`, back);
  check(`${label}: no socketClosed message`, !(await msgs(page)).some((m) => m.type === 'socketClosed'));
  check(`${label}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  await driven(browser);
  await connectRun(browser);
  await notDriven(browser, 'hosted, not driven', { handler: true, driven: false });
  await notDriven(browser, 'no host (desktop)', { handler: false });
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

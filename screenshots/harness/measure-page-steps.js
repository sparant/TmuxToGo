// Measuring driver (not a check): the page's own step line on a slow link, before and after a change.
//
// A delay proxy sits in front of the harness server (DELAY_MS one way, default 60, so 120 ms round
// trips; RATE_KBPS shared by every connection in each direction, default 50 KB/s: the phone's SSH
// tunnel on a poor cellular link carries every request in one connection). WebKit, the phone's
// engine, loads the page through it three ways, as the app does:
//   first   a browser that never saw the page (empty cache, no cookie): the very first connect;
//   reload  the same browser again (about:blank, then the page): a reconnect while the app lives;
//   cold    the browser started again on the same profile (cache kept, session cookie gone): the
//           app's cold start.
// AUTH=challenge answers the Basic challenge (the app today: one 401 round trip per index);
// AUTH=header sends the credential with the first request (Authorization), as the app does after
// plan perf/page-fast. Each load prints the page's step line (index.html's steps: the index, the
// page code, socket opening, socket open, first layout, ..., drawn), the requests the server saw
// and the 401s, and the websockets the page opened. RUNS (default 3) loads of each kind; the
// median is printed last.
//
// DRIVEN=1 hosts the page as the app does, with a fake ladder (run 1: hello, then reconnect).
// Run like run.sh does: DRIVER=measure-page-steps.js (env AUTH, DELAY_MS, RATE_KBPS, RUNS, DRIVEN).
const { webkit } = require('playwright');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DELAY = Number(process.env.DELAY_MS || 60);
const RATE = Number(process.env.RATE_KBPS || 50) * 1024;   // bytes per second, each direction
const RUNS = Number(process.env.RUNS || 3);
const AUTH = process.env.AUTH || 'challenge';
const LOG = '/tmp/tmuxtogo.log';
const PORT = 8091;
const URL = `http://localhost:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

// One direction of the link: every chunk leaves DELAY after it arrived, and no sooner than the
// shared rate allows after the chunk before it (any connection).
function lane() {
  let free = 0;
  return (chunk, deliver) => {
    const now = Date.now();
    const start = Math.max(now, free);
    free = start + (chunk.length / RATE) * 1000;
    setTimeout(() => deliver(chunk), free - now + DELAY);
  };
}
const up = lane();
const down = lane();
const proxy = net.createServer((c) => {
  const s = net.connect(8090, '127.0.0.1');
  c.on('data', (d) => up(d, (x) => s.writable && s.write(x)));
  s.on('data', (d) => down(d, (x) => c.writable && c.write(x)));
  const end = () => { setTimeout(() => { c.destroy(); s.destroy(); }, DELAY); };
  c.on('close', end); s.on('close', end); c.on('error', end); s.on('error', end);
});

// Records the loader's steps as they happen (index.html keeps its own list private; the same
// names, from the same calls).
const INIT = (driven) => {
  window.__steps = [];
  // The app's own launcher token for an adopted tmuxtogo (LauncherToken.swift): defined before the
  // config, read-only, so the page asks no launcher for one (its handoff request is the desktop
  // launcher's, answered on loopback; through this proxy it would be a round trip the phone never makes).
  try { Object.defineProperty(window, 'tmuxtogo_launch_token', { get: () => 'm'.repeat(43), set: () => {}, enumerable: true, configurable: false }); } catch (e) { /* none */ }
  // DRIVEN=1: a fake app host whose ladder answers the page's hello as run 1 of a connect does
  // (rung 4 rebuilt it, so rungs 5 and 6 are rebuilt: hello(runId), then reconnect(runId)).
  if (driven) {
    window.__hostMsgs = [];
    window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => {
      window.__hostMsgs.push(m);
      if (m && m.type === 'hello' && !window.__ran) {
        window.__ran = true;
        setTimeout(() => { window.tmuxToGoHost.hello('r1'); window.tmuxToGoHost.reconnect('r1', 3000); }, 0);
      }
    } } } };
    window.__tmuxToGoHostInit = { v: 1, driven: true, profile: { toolbar: 'full' } };
  }
  const at = (n) => { if (!window.__steps.some((s) => s[0] === n)) window.__steps.push([n, Math.round(performance.now())]); };
  const PH = { connecting: 'socket opening', tmux: 'socket open' };
  let L;
  Object.defineProperty(window, '__ttgLoader', {
    configurable: true,
    get() { return L; },
    set(v) {
      L = v;
      const mark = v.mark, setPhase = v.setPhase, finish = v.finish, fail = v.fail;
      v.mark = (n) => { if (!v.done) at(n); return mark(n); };
      v.setPhase = (p) => { if (!v.done && PH[p] && v.phase !== p) at(PH[p]); return setPhase(p); };
      v.fail = (t, u) => { if (!v.done && u) at('socket closed'); return fail(t, u); };
      v.finish = (e) => { if (!v.done) at('drawn'); return finish(e); };
    },
  });
};

const steps = (page) => page.evaluate(() => {
  const s = window.__steps.slice();
  const nav = performance.getEntriesByType('navigation')[0];
  if (nav && nav.responseEnd > 0) s.push(['index', Math.round(nav.responseEnd)]);
  if (nav && nav.domContentLoadedEventEnd > 0) s.push(['page code', Math.round(nav.domContentLoadedEventEnd)]);
  return s.sort((a, b) => a[1] - b[1]);
});
const line = (s) => {
  let prev = null;
  return s.map(([n, t]) => { const d = prev === null ? '' : ` (+${t - prev})`; prev = t; return `${n} ${t}ms${d}`; }).join(' · ');
};

const logLines = () => fs.readFileSync(LOG, 'utf8').split('\n');

async function context(dir) {
  const auth = 'Basic ' + Buffer.from('wt:wt').toString('base64');
  const ctx = await webkit.launchPersistentContext(dir, AUTH === 'header'
    ? { extraHTTPHeaders: { Authorization: auth }, colorScheme: 'dark' }
    : { httpCredentials: { username: 'wt', password: 'wt' }, colorScheme: 'dark' });
  await ctx.addInitScript(INIT, process.env.DRIVEN === '1');
  return ctx;
}

async function load(ctx, kind, out) {
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto('about:blank');
  let sockets = 0;
  const onWs = () => { sockets++; };
  page.on('websocket', onWs);
  const at0 = logLines().length;
  await page.goto(URL, { waitUntil: 'commit' });
  try {
    await page.waitForFunction(() => window.__ttgLoader && window.__ttgLoader.done, null, { timeout: 60000 });
  } catch (e) {
    const s = await steps(page).catch(() => []);
    console.log(`${kind.padEnd(6)} NOT DRAWN in 60 s: ${line(s)} | websockets ${sockets}`);
    page.off('websocket', onWs);
    (out.notDrawn ||= []).push(kind);
    return;
  }
  await sleep(800);
  page.off('websocket', onWs);
  const s = await steps(page);
  const seen = logLines().slice(at0);
  const gets = seen.filter((l) => / (GET|POST) /.test(l)).length;
  const c401 = seen.filter((l) => / 401 /.test(l)).length;
  const wsFail = seen.filter((l) => /failed to authenticate websocket/.test(l)).length;
  console.log(`${kind.padEnd(6)} ${line(s)} | requests ${gets}, 401s ${c401}, websockets ${sockets}, closed unauthenticated ${wsFail}`);
  if (process.env.SHOW_REQUESTS === '1') console.log('       ' + seen.filter((l) => / (GET|POST) /.test(l)).map((l) => l.replace(/^.*?127\.0\.0\.1:\d+ /, '')).join(' | '));
  (out[kind] ||= []).push(Object.fromEntries(s));
}

const median = (xs) => { const a = xs.filter((x) => x != null).sort((p, q) => p - q); return a.length ? a[Math.floor(a.length / 2)] : null; };

(async () => {
  await new Promise((r) => proxy.listen(PORT, '127.0.0.1', r));
  console.log(`link: ${DELAY * 2} ms round trip, ${RATE / 1024} KB/s each way; auth ${AUTH}; ${RUNS} runs${process.env.DRIVEN === '1' ? '; driven by a fake app ladder' : ''}`);
  const out = {};
  for (let i = 0; i < RUNS; i++) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttg-measure-'));
    let ctx = await context(dir);
    await load(ctx, 'first', out);
    await load(ctx, 'reload', out);
    await ctx.close();
    ctx = await context(dir);
    await load(ctx, 'cold', out);
    await ctx.close();
  }
  if (out.notDrawn) console.log(`not drawn within 60 s: ${out.notDrawn.join(', ')}`);
  console.log('\nmedians (ms since the page load began):');
  for (const kind of ['first', 'reload', 'cold']) {
    const names = ['index', 'page code', 'socket opening', 'socket open', 'first layout', 'landed', 'drawn'];
    console.log(`${kind.padEnd(6)} ` + names.map((n) => `${n} ${median((out[kind] || []).map((r) => r[n]))}`).join(' · '));
  }
  proxy.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

// Verification driver for item 190: "When coming back to the app and reconnecting, eventually
// we settle on the tmux window we expected, but it visits other terminals first. The terminal
// we expect to come up should be the only one that comes up."
//
// THE DETOUR. A connect attaches a tmux client, and a fresh attach shows its session's
// CURRENT window. The view the terminal should show is put back only by the select-window /
// switch-client the page sends once the first layout says where the attach parked. Until
// that landed the parked window was painted, and on a page load the loading screen (and with
// it the app's cover, which ends on `ready`) went on that first output. The fix is
// landing-hold.js: a terminal on its way to its view keeps its screen hidden (and the loading
// screen up) until a layout shows the target.
//
// What this checks, against a real tmux server, recording from page load every frame:
//   1. Reload with another current window (another client switched the shared session while
//      the page was gone): after the loading screen, the main terminal shows only the
//      remembered window, never the one the attach parked on; the page did send the landing.
//   2. A split region's socket drops and reconnects (a fresh grouped session, parked on another
//      window of the group): the region shows only its own window.
// The link is made slower than a frame for each socket's landing (see recorder()).
// The recorder samples each terminal's screen in every animation frame while the terminal
// is visible (its element not hidden, the loading screen gone) and logs every change of the
// marker on it (each test window prints MARK-<name>; any other window is named by its first
// line; a blank screen counts as nothing shown).
//
// Run like run.sh does, with DRIVER=verify-reconnect-no-detour.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const cur = (s) => tmux('list-windows', '-t', `=${s}`, '-F', '#{window_active} #{window_id}').split('\n').find((l) => l.startsWith('1 '))?.slice(2) || '';
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' }).trim();

// A window that prints its marker and then sits still (reads no input).
function markWindow(name, mark) {
  tmux('new-window', '-d', '-t', 'dev:', '-n', name,
    `stty -echo 2>/dev/null; printf '\\033[2J\\033[H== MARK-${mark} ==\\n'; exec sleep 100000`);
  return tmux('display-message', '-p', '-t', `=dev:${name}`, '#{window_id}');
}

// Installed before the page's own code: every frame, the marker each visible terminal shows,
// and every window move the page sends.
function recorder() {
  window.__seen = [];
  window.__sent = [];
  // New sockets go to a dead port while __tunnelDown: the page now reopens a dropped
  // socket at once (page-recovery.js), so a step that wants the region's grouped session
  // reaped BEFORE the new attach (the attach then parks elsewhere) has to hold that
  // reopen back.
  window.__tunnelDown = false;
  const W = window.WebSocket;
  function Gate(url, protocols) {
    const u = window.__tunnelDown ? 'ws://127.0.0.1:9/' : url;
    return protocols === undefined ? new W(u) : new W(u, protocols);
  }
  Gate.prototype = W.prototype;
  Object.setPrototypeOf(Gate, W);
  window.WebSocket = Gate;
  // A link slower than a frame, as a phone's is: a socket's landing (its first window move,
  // sent on the first layout, before any output) reaches the server only after the attach's
  // own output has arrived here and had two frames to show. Everything sent after it on that
  // socket queues behind it, in order. Without this a local server answers so fast that the
  // parked window and the landed one arrive within one frame, and the detour never shows.
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    if (!this.__watched) {
      this.__watched = true;
      this.__outputs = 0;
      this.addEventListener('message', (ev) => {
        if (typeof ev.data !== 'string' || ev.data[0] !== '1') return;
        this.__outputs += 1;
        if (!this.__queue || this.__flushing) return;
        this.__flushing = true;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const q = this.__queue;
          this.__queue = null;
          for (const m of q) { try { send.call(this, m); } catch (e) { /* closed */ } }
        }));
      });
    }
    const move = typeof d === 'string' && (d[0] === '6' || d[0] === 'E');
    if (move) window.__sent.push({ t: performance.now(), m: d });
    if (this.__queue) { this.__queue.push(d); return undefined; }
    if (move && this.__outputs === 0) { this.__queue = [d]; return undefined; }
    return send.call(this, d);
  };
  const last = new Map();
  window.__resetSeen = () => { window.__seen.length = 0; window.__sent.length = 0; last.clear(); };
  const tick = () => {
    try {
      const sm = window.splitManager;
      const loaderUp = !!(window.__wtLoader && !window.__wtLoader.done);
      if (sm && !loaderUp) {
        sm.units.forEach((u, i) => {
          const el = u.terminalEl;
          const t = u.terminal;
          if (!t || !el || !el.isConnected || getComputedStyle(el).visibility === 'hidden') return;
          const b = t.buffer.active;
          let txt = '';
          for (let y = 0; y < t.rows; y++) { const l = b.getLine(b.viewportY + y); if (l) txt += l.translateToString(true) + '\n'; }
          const m = txt.match(/MARK-([A-Z]+)/);
          // A window without a marker (one of the staged ones) is named by its first line.
          const first = txt.split('\n').map((l) => l.trim()).find(Boolean) || '';
          const mark = m ? m[1] : (first ? 'other:' + first.slice(0, 30) : '');
          if (last.get(i) !== mark) { last.set(i, mark); window.__seen.push({ unit: i, mark, t: performance.now() }); }
        });
      }
    } catch (e) { /* sampling must never break the page */ }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function waitFor(pred, ms = 15000, every = 200) {
  for (let i = 0; i < ms / every; i++) {
    if (await pred()) return true;
    await sleep(every);
  }
  return false;
}

const savedPrimary = () => {
  const out = tmux('show-options', '-g');
  // Stored as an item ref ('tmux:@12', item 106) or, written before, bare ('@12').
  const ids = [...out.matchAll(/primaryWindowId\\*":\\*"(?:tmux:)?(@\d+)/g)].map((m) => m[1]);
  return ids;
};

(async () => {
  const mainId = markWindow('nd-main', 'MAIN');
  const parkId = markWindow('nd-park', 'PARK');
  const wantId = markWindow('nd-want', 'WANT');
  const splitWantId = markWindow('nd-split', 'SPLIT');
  console.log('windows:', JSON.stringify({ mainId, parkId, wantId, splitWantId }));

  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  await ctx.addInitScript(recorder);

  // ---- 1. reload with another current window -------------------------------------------
  let page = await ctx.newPage();
  page.on('dialog', (d) => d.dismiss());
  await page.goto(URL);
  await page.waitForFunction(() => window.splitManager?.units?.[0]?.layout && window.__wtLoader?.done, null, { timeout: 20000 });
  await page.evaluate((id) => { const sm = window.splitManager; sm.goToWindowIn(sm.units[0], id, 'dev'); }, wantId);
  const onWant = await waitFor(() => page.evaluate((id) => window.splitManager.units[0].layout?.activeWindowId === id, wantId));
  check('the main terminal went to the window to remember', onWant);
  const saved = await waitFor(() => savedPrimary().includes(wantId));
  check('its view is saved on the server', saved, JSON.stringify(savedPrimary()));
  await page.close();

  // Another client moves the shared session while the page is gone.
  tmux('select-window', '-t', `=dev:${parkId}`);
  check('the shared session now shows another window', cur('dev') === parkId, cur('dev'));

  page = await ctx.newPage();
  page.on('dialog', (d) => d.dismiss());
  await page.goto(URL);
  const settled = await waitFor(() => page.evaluate((id) => {
    const u = window.splitManager?.units?.[0];
    return !!u && u.layout?.activeWindowId === id && window.__wtLoader?.done
      && window.__seen.some((s) => s.unit === 0 && s.mark === 'WANT');
  }, wantId), 20000);
  check('the reload settles on the remembered window', settled);
  const r1 = await page.evaluate(() => ({ seen: window.__seen, sent: window.__sent }));
  const marks1 = r1.seen.filter((s) => s.unit === 0 && s.mark).map((s) => s.mark);
  check('the page sent the landing (the attach parked elsewhere)', r1.sent.some((s) => s.m === '6' + wantId), JSON.stringify(r1.sent.map((s) => s.m)));
  check('after the loading screen the main terminal shows only the remembered window',
    marks1.length > 0 && marks1.every((m) => m === 'WANT'), JSON.stringify(marks1));
  check('the parked window was never on screen', !marks1.includes('PARK'), JSON.stringify(marks1));
  check('nothing is left hidden', await page.evaluate(() => !window.splitManager.units.some((u) => u.terminalEl?.dataset.landing)));

  // ---- 2. a split region reconnects --------------------------------------------------
  // The main terminal on its own window; a split region on another.
  await page.evaluate((id) => { const sm = window.splitManager; sm.goToWindowIn(sm.units[0], id, 'dev'); }, mainId);
  await waitFor(() => page.evaluate((id) => window.splitManager.units[0].layout?.activeWindowId === id, mainId));
  await page.evaluate(() => window.splitManager.splitAdd());
  await waitFor(() => page.evaluate(() => window.splitManager.units[1]?.layout?.activeWindowId));
  await page.evaluate((id) => { const sm = window.splitManager; sm.goToWindowIn(sm.units[1], id, 'dev'); }, splitWantId);
  const splitOn = await waitFor(() => page.evaluate((id) => window.splitManager.units[1]?.layout?.activeWindowId === id
    && window.__seen.some((s) => s.unit === 1 && s.mark === 'SPLIT'), splitWantId));
  check('the split region shows its window', splitOn);

  const mark0 = await page.evaluate(() => { window.__resetSeen(); return true; });
  // Drop the region's socket the way a lost link does, and reconnect once tmux has reaped its
  // grouped session (destroy-unattached), so the new attach makes a fresh one, parked on a
  // window of the group other than the region's (its landing below proves it moved).
  const regionSession = await page.evaluate(() => window.splitManager.units[1].sessionName);
  await page.evaluate(() => { window.__tunnelDown = true; window.__oldLayout = window.splitManager.units[1].layout; window.splitManager.units[1].ws.close(); return true; });
  const reaped = await waitFor(() => !tmux('list-sessions', '-F', '#{session_name}').split('\n').includes(regionSession));
  check('the region\'s grouped session went with its socket', reaped, regionSession);
  await page.evaluate(() => { window.__tunnelDown = false; window.splitManager.units[1].reconnectNow(); });
  const back = await waitFor(() => page.evaluate((id) => {
    const u = window.splitManager.units[1];
    // A layout of the NEW attach: the old one, kept while the socket was down, also names this window.
    return u.isConnected() && u.layout !== window.__oldLayout && u.layout?.activeWindowId === id && !u.terminalEl?.dataset.landing;
  }, splitWantId), 20000);
  check('the region reconnects onto its window', back && mark0);
  // A frame or two for the reveal.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const r2 = await page.evaluate(() => ({ seen: window.__seen, sent: window.__sent }));
  const marks2 = r2.seen.filter((s) => s.unit === 1 && s.mark).map((s) => s.mark);
  check('the region sent its landing (the attach parked elsewhere)', r2.sent.some((s) => s.m === '6' + splitWantId), JSON.stringify(r2.sent.map((s) => s.m)));
  check('the reconnecting region shows only its own window', marks2.every((m) => m === 'SPLIT'), JSON.stringify(r2.seen.filter((s) => s.unit === 1)));
  check('the main terminal stayed on its window', r2.seen.filter((s) => s.unit === 0 && s.mark).every((s) => s.mark === 'MAIN'),
    JSON.stringify(r2.seen.filter((s) => s.unit === 0)));

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// Verification driver: tmux is told the size of the terminal the app's view puts up, never one
// measured from the layout before it (size-hold.js; tmuxtogo-ios, the phone at 2026-12-21 18:17:
// after a reconnect Claude Code drew at 16 columns in a 36-column terminal).
//
// On the phone the page's layout before the app's first view was a guess (the init profile,
// computed before the app knew the page's features): with the pinned bar saved on the right edge
// it mounted a 200 px bar beside a 173 px terminal, 17 columns, and the page told tmux 17x41; tmux
// resized the window and the program redrew at that width before the view moved the layout again.
//
// A fake native host (driven, the closed Duo 457x678, the app's insets) with pins saved on the
// right edge. Every ResizeTerminal the page sends is recorded (each one is the size tmux gives the
// page's client: the pty's size), and tmux's client size is read at the end. Cases, each driven by
// state (no fixed waits):
//   guess   the host writes the view (`view: true`); the first tmux layout comes before the app's
//           first view, and the guessed layout mounts the pinned bar (the fixture: 17 columns).
//           Until the view nothing may reach tmux; then exactly the view's size; tmux ends on it.
//           Fails before the size hold: 17x41 reached tmux.
//   app     the app's order with its fix: the first view goes right after the hello. After `ready`
//           the last size sent equals the terminal's (ready's `size`), and tmux's client has it;
//           no other size was ever sent.
//   older   a host without `view: true` (an older app): never held; after `ready` the same.
//
// Run exactly like run.sh does, with DRIVER=verify-narrow-landing.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const tmux = (...a) => execFileSync('tmux', ['-S', '/tmp/wt.sock', ...a], { encoding: 'utf8' }).trim();

const URL = 'http://localhost:8090/';
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 240000).unref();

// The closed Duo's profiles as the app sends them: before the page's features are known (the
// init), and the one inside its view after the hello.
const GUESS = { hinge: null, hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: { bottom: 44, left: 0, right: 84, top: 0 }, panelRegion: null, toolbar: 'recents', hostInput: true, proseText: true };
const SIDE = { barStrip: { side: 'right', width: 84 }, hinge: null, hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned', 'workQueue'], insets: { bottom: 44, left: 0, right: 84, top: 0 }, panelFull: true, panelRegion: null, sidebar: 'floating', toolbar: 'recents', hostInput: true, proseText: true };
const PANELS = ['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'];
const panels = () => Object.fromEntries(PANELS.map((id) => [id, { shown: false, presentation: null }]));
const FIRST_VIEW = { rev: 1, panels: panels(), recents: 'pageTop', pinnedBar: { shown: true, docked: true }, feeds: ['recentsPreviews'], profile: SIDE };

const fakeHost = ([init, firstView, viewAtHello]) => {
  window.__hostMsgs = [];
  window.__sent = [];
  window.__firstLayout = false;
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => {
      const c = JSON.parse(JSON.stringify(m));
      window.__hostMsgs.push(c);
      // The app's order (its fix): the first view right after the hello.
      if (viewAtHello && c.type === 'hello' && !window.__viewSent) {
        window.__viewSent = true;
        Promise.resolve().then(() => window.tmuxToGoHost.view(firstView));
      }
    },
  } } };
  window.__tmuxToGoHostInit = init;
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    set onmessage(f) {
      super.onmessage = f && ((e) => { if (typeof e.data === 'string' && e.data[0] === '7') window.__firstLayout = true; f.call(this, e); });
    }
    get onmessage() { return super.onmessage; }
    send(d) {
      if (typeof d === 'string' && d[0] === '3') window.__sent.push(d.slice(1));
      return super.send(d);
    }
  };
};

const context = (browser) => browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 457, height: 678 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const unitState = (page) => page.evaluate(() => {
  const u = window.splitManager?.units?.[0];
  const t = u?.terminal;
  const frames = window.__hostMsgs.filter((m) => m.type === 'state' && m.state && 'pinnedBarFrame' in m.state);
  return {
    dims: t ? `${t.cols}x${t.rows}` : null, waiting: !!u?._resizeSettle?.since, open: u?.ws?.readyState === 1,
    sent: window.__sent.map((s) => { const d = JSON.parse(s); return `${d.columns}x${d.rows}`; }),
    bar: frames.length ? frames[frames.length - 1].state.pinnedBarFrame : null,
    ready: (window.__hostMsgs.find((m) => m.type === 'ready') || null),
  };
});
const clientSize = () => tmux('list-clients', '-F', '#{client_control_mode} #{client_width}x#{client_height}')
  .split('\n').filter((l) => l.startsWith('0 ')).map((l) => l.slice(2));

// Pins saved on the right edge, as the phone had them (a page of the same view profile).
async function stagePins(browser) {
  const ctx = await context(browser);
  await ctx.addInitScript(fakeHost, [{ v: 1, driven: true, profile: GUESS }, null, false]);
  const page = await ctx.newPage();
  await page.goto(URL);
  await page.waitForFunction(() => (window.splitManager?.units?.[0]?.layout?.windows || []).length >= 2, null, { timeout: 20000 });
  await page.evaluate(() => {
    const m = window.splitManager;
    for (const id of m.units[0].layout.windows.slice(0, 2).map((w) => w.id)) m.pip.addWindow(id);
    m.pip.setEdge('right'); m.pip.setHidden(false); m.pip.setBarOverlay?.(false);
  });
  // Written to the shared state (the next page reads it from the first layout).
  await page.waitForFunction(() => { const p = window.splitManager.pip; return p.windowIds().length >= 2; }, null, { timeout: 10000 });
  await waitFor(() => /"previewEdge":"right"/.test(tmux('show-options', '-gqv', '@ttg_state_iphone-default')), 'the pins saved');
  await ctx.close();
}

async function waitFor(pred, what, ms = 15000) {
  const t0 = Date.now();
  for (;;) {
    let ok = false;
    try { ok = await pred(); } catch (e) { ok = false; }
    if (ok) return true;
    if (Date.now() - t0 > ms) { console.log(`  (gave up waiting: ${what})`); return false; }
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function run(browser, name, { view, viewAtHello }) {
  const ctx = await context(browser);
  const init = { v: 1, driven: true, profile: GUESS, ...(view ? { view: true } : {}) };
  await ctx.addInitScript(fakeHost, [init, FIRST_VIEW, viewAtHello]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL);
  if (!viewAtHello) {
    // The guess: the first layout, the pinned bar mounted from the saved pins, the size settled.
    await page.waitForFunction(() => window.__firstLayout, null, { timeout: 20000 });
    await waitFor(async () => { const s = await unitState(page); return s.bar && s.open && !s.waiting; }, 'the guessed layout settled');
    const g = await unitState(page);
    check(`${name}: fixture: the guessed layout mounts the pinned bar beside a narrow terminal`, !!g.bar && Number(g.dims.split('x')[0]) < 25, JSON.stringify({ dims: g.dims, bar: g.bar }));
    check(`${name}: before the app's first view no size reaches tmux`, g.sent.length === 0, `page sent ${g.sent.join(' ')}`);
    await page.evaluate((v) => window.tmuxToGoHost.view(v), FIRST_VIEW);
  }
  // Settled: ready posted, nothing waiting, the last size sent is the terminal's, tmux has it.
  await waitFor(async () => {
    const s = await unitState(page);
    return s.ready && s.open && !s.waiting && s.sent.length && s.sent[s.sent.length - 1] === s.dims && clientSize().includes(s.dims);
  }, 'settled on the view\'s size');
  const s = await unitState(page);
  const final = s.dims;
  console.log(`  [${name}] terminal ${final}; page sent ${s.sent.join(' ')}; ready.size ${JSON.stringify(s.ready?.size)}`);
  check(`${name}: tmux's client ends on the terminal's size ${final}`, clientSize().includes(final), clientSize().join(' | '));
  check(`${name}: every size sent was the final one`, s.sent.length > 0 && s.sent.every((x) => x === final), s.sent.join(' '));
  // The ready of a page whose first view came after its first output was posted while held: the
  // guess case checks the hold and tmux; the other two check what ready reports.
  if (viewAtHello) check(`${name}: ready says the last size sent equals the terminal's`, !!s.ready?.size && s.ready.size.sent === final && s.ready.size.terminal === final, JSON.stringify(s.ready?.size));
  check(`${name}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  await stagePins(browser);
  await run(browser, 'guess', { view: true, viewAtHello: false });
  await run(browser, 'app', { view: true, viewAtHello: true });
  await run(browser, 'older', { view: false, viewAtHello: true });
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

// Verification driver (item 102, plan-view-description.md task 2.3 and 2.5): the page applies the
// app's `view` and sends intents, through the host bridge (resources/js/host-bridge.js,
// view-apply.js, view-gate.js, view-feeds.js), in Chromium and WebKit.
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, recording every message) and
// the closed phone's profile (recents only, all controls hosted, no region). The app's part is
// played by this driver: `window.tmuxToGoHost.view(v)`.
//   • hello lists the `view` feature; no state.viewRev before the first view;
//   • a view puts up its panel (Exposé, then the Marks sidebar) and state.viewRev says its rev;
//   • APPLY TWICE: the same view again leaves the page's digest (panel state and rectangles)
//     the same and sends no state message;
//   • STALE: a view with a lower rev is dropped (answers false, nothing moves, viewRev stays);
//   • RELOAD, RESEND: a reloaded page plus the same view comes back to the same digest;
//   • TAPS ARE INTENTS: with a view applied, Escape and the header's × in Exposé post
//     { type: 'intent', intent: 'closePanel', panel: 'expose', rev } and Exposé stays open until
//     the next view closes it; the page's own sidebar toggle posts an openPanel intent;
//   • LIVE FEEDS (task 2.5, item 137): a pinned window's tile in the mounted docked bar follows
//     what is typed after the bar is hidden and shown by views, and after its terminal was
//     replaced behind its back (a remote `pip` push re-rendering the bar, a reconnect):
//     resending the view rebinds the tile; applying the same view twice builds no terminal.
//   • ONE LAYOUT MESSAGE (feature viewWithProfile, plan-view-description 6b.5): hello lists it; a
//     view carrying the profile (a panel region coming, Windows in it) and the panels is applied
//     in one step: a probe sampling every layout pass (ResizeObserver on #app) and every frame
//     (requestAnimationFrame) sees the page go straight from the old layout to the new one, never
//     the region with no panel (the edges new, the panels old); the same back; the profile echo
//     carries the rev and state.viewRev says it; the same view again posts nothing; a stale rev
//     moves nothing. CONTROL: the same change as two messages a frame apart (setProfile, then a
//     view) IS seen in between by the probe, so the probe can see what it guards against.
// BREAK=noview serves host-bridge.js whose view() applies nothing; BREAK=nogate one that never
// installs the tap gate; BREAK=nofeeds one whose reconcile does not touch the tiles; BREAK=twostep
// one that applies a view's profile two frames after its panels. Each must fail (noview:
// everything; nogate: the intents; nofeeds: the live-feed cases; twostep: the one-step cases).
//
// Run exactly like run.sh does, with DRIVER=verify-view.js.
const { chromium, webkit } = require('playwright');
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
const HOSTED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, sidebar: 'floating' };
const PANELS = ['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'];
const panels = (shown = {}) => Object.fromEntries(PANELS.map((id) => [id, { shown: !!shown[id] }]));

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].type === 'state' || all[i].type === 'hello') return all[i].state;
  return null;
};
async function stateUntil(page, pred, ms = 5000) {
  const t0 = Date.now(); let s = null;
  while (Date.now() - t0 < ms) { s = await lastState(page); if (s && pred(s)) return s; await sleep(100); }
  return s;
}
const view = (page, v) => page.evaluate((v) => window.tmuxToGoHost.view(v), v);
// The page's panel state and where each panel is: what "the same DOM" means for a panel host.
const digest = (page) => page.evaluate(() => {
  const m = window.splitManager;
  const box = (el) => { const r = el?.getBoundingClientRect?.(); return r && r.width > 0 ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null; };
  const st = window.tmuxToGoHost.getState();
  delete st.viewRev;
  return JSON.stringify({
    st: { exposeOpen: st.exposeOpen, workQueueOpen: st.workQueueOpen, lastUsedOpen: st.lastUsedOpen, sidebarOpen: st.sidebarOpen, sidebarSection: st.sidebarSection, panel: st.panel, previewHidden: st.previewHidden },
    expose: box(m.expose?.renderRoot?.querySelector('.backdrop')),
    sidebar: m.sidebar && !m.sidebar.collapsed ? box(m.sidebar) : null,
    pip: box(m.pip),
  });
});

async function newPage(browser, errors) {
  const ctx = await browser.newContext({ viewport: { width: 382, height: 678 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, httpCredentials: { username: 'wt', password: 'wt' } });
  const swap = async (from, to) => ctx.route('**/js/host-bridge.js', async (route) => {
    const res = await route.fetch();
    const text = await res.text();
    if (!text.includes(from)) throw new Error('BREAK anchor missing: ' + from);
    await route.fulfill({ response: res, body: text.replace(from, to) });
  });
  if (process.env.BREAK === 'noview') await swap('view(v) { return applyView(v); },', 'view(v) { return false; },');
  if (process.env.BREAK === 'nogate') await swap('installGate(gate, m, panels);', '');
  if (process.env.BREAK === 'nofeeds') await swap('pinnedTiles: (ids) => manager?.pip?.reconcileFeed?.(ids),', 'pinnedTiles: () => {},');
  if (process.env.BREAK === 'twostep') {
    await swap('if (JSON.stringify(next) !== JSON.stringify(profile)) setProfileNow(want, v.profile ? v.rev : null);',
      'if (JSON.stringify(next) !== JSON.stringify(profile)) requestAnimationFrame(() => requestAnimationFrame(() => setProfileNow(want, v.profile ? v.rev : null)));');
  }
  await ctx.addInitScript(fakeHost, HOSTED);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout && window.__hostMsgs?.some((m) => m.type === 'hello'), null, { timeout: 20000 });
  await sleep(1500);
  return { ctx, page };
}

async function run(name, type, errors) {
  const browser = await type.launch();
  const tag = (s) => `${name}: ${s}`;
  let { ctx, page } = await newPage(browser, errors);
  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  check(tag('hello lists the view feature, no viewRev yet'), !!hello?.features?.includes('view') && hello.state.viewRev === undefined, JSON.stringify(hello?.features));

  // A view puts up its panel, the rev is echoed.
  const none = await digest(page);
  check(tag('a view with Exposé shown opens Exposé'), (await view(page, { rev: 1, panels: panels({ expose: true }) })) === true);
  let s = await stateUntil(page, (st) => st.exposeOpen === true && st.viewRev === 1);
  check(tag('state says exposeOpen and viewRev 1'), s?.exposeOpen === true && s?.viewRev === 1, JSON.stringify(s));
  await sleep(1200);
  // The tiles arrive with the captures, after the view: the page says so by itself (item 271;
  // unannounced, the next view flushed it and "the same view twice" sent a message).
  s = await lastState(page);
  check(tag('state says the Exposé tile count once the captures arrive, with no further view'), s?.exposeFilter?.count > 0, JSON.stringify(s?.exposeFilter));

  // Apply twice.
  const d1 = await digest(page);
  const n1 = (await msgs(page)).length;
  const again = await view(page, { rev: 1, panels: panels({ expose: true }) });
  await sleep(400);
  const d2 = await digest(page);
  check(tag('the same view twice gives the same page and sends no state message'), again === true && d1 === d2 && (await msgs(page)).length === n1, `${d1} | ${d2} | ${n1}->${(await msgs(page)).length}`);
  check(tag('Exposé differs from the closed page'), d1 !== none);

  // Marks sidebar replaces it.
  await view(page, { rev: 2, panels: panels({ marks: true }) });
  s = await stateUntil(page, (st) => st.sidebarSection === 'marks' && st.exposeOpen === false && st.viewRev === 2);
  check(tag('a view with the Marks section shown closes Exposé and opens the sidebar on Marks'), s?.sidebarSection === 'marks' && s?.exposeOpen === false, JSON.stringify(s));
  await sleep(500);
  const dMarks = await digest(page);
  await view(page, { rev: 2, panels: panels({ marks: true }) });
  await sleep(300);
  check(tag('…and again changes nothing'), (await digest(page)) === dMarks);

  // Stale rev.
  await view(page, { rev: 6, panels: panels({ expose: true }) });
  await stateUntil(page, (st) => st.exposeOpen === true && st.viewRev === 6);
  const stale = await view(page, { rev: 5, panels: panels({}) });
  await sleep(500);
  s = await lastState(page);
  check(tag('a stale rev is dropped: answers false, Exposé stays, viewRev stays'), stale === false && s.exposeOpen === true && s.viewRev === 6, JSON.stringify(s));
  const dExpose = await digest(page);

  // Reload, resend.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout && window.__hostMsgs?.some((m) => m.type === 'hello'), null, { timeout: 20000 });
  await sleep(1500);
  const fresh = await digest(page);
  await view(page, { rev: 6, panels: panels({ expose: true }) });
  await stateUntil(page, (st) => st.exposeOpen === true && st.viewRev === 6);
  await sleep(1200);
  check(tag('a reload then the resent view restores the same page'), fresh !== dExpose && (await digest(page)) === dExpose, `${fresh} | ${dExpose} | ${await digest(page)}`);

  // Taps are intents.
  const intents = async () => (await msgs(page)).filter((m) => m.type === 'intent');
  await page.keyboard.press('Escape');
  await sleep(600);
  let it = await intents();
  s = await lastState(page);
  check(tag('Escape in Exposé posts a closePanel intent with the rev and does not close it'),
    it.some((i) => i.intent === 'closePanel' && i.panel === 'expose' && i.rev === 6) && s.exposeOpen === true, JSON.stringify(it));
  const before = it.length;
  const x = await page.evaluate(() => { const b = window.splitManager.expose.renderRoot.querySelector('.ex-close'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  if (x) await page.touchscreen.tap(x.x, x.y);
  await sleep(600);
  it = await intents();
  check(tag("the header's × posts a closePanel intent and Exposé stays"), !!x && it.length > before && (await lastState(page)).exposeOpen === true, JSON.stringify({ x, it: it.slice(before) }));
  await view(page, { rev: 7, panels: panels({}) });
  s = await stateUntil(page, (st) => st.exposeOpen === false && st.viewRev === 7);
  check(tag('the next view closes it'), s?.exposeOpen === false, JSON.stringify(s));
  const n2 = (await intents()).length;
  await page.evaluate(() => window.splitManager.sidebar.toggleCollapsed());
  await sleep(500);
  it = await intents();
  s = await lastState(page);
  check(tag("the page's sidebar toggle posts an openPanel intent and the sidebar stays shut"),
    it.length === n2 + 1 && it.at(-1).intent === 'openPanel' && it.at(-1).panel === 'windows' && s.sidebarOpen === false, JSON.stringify(it.slice(n2)));
  check(tag('no page error so far'), errors.length === 0, errors.join(' | '));

  // Live feeds (2.5, item 137).
  await ctx.close();
  // The window exists before the page loads, so the server's directory lists it (a pinned window
  // the directory does not know is pruned).
  const win = tmux('new-window', '-d', '-P', '-F', '#{window_id}', '-t', 'dev:', '-n', 'viewlive', 'bash --norc');
  ({ ctx, page } = await newPage(browser, errors));
  await page.evaluate((id) => {
    const pip = document.querySelector('tmuxtogo-pip');
    for (const w of [...pip._wins]) pip.removeWindow(w.windowId);
    pip.addWindow(id, { index: 99, name: 'viewlive', session: 'dev' });
  }, win);
  const FEEDS = { rev: 1, pinnedBar: { shown: true, docked: true }, feeds: ['pinnedTiles'], panels: panels({}) };
  await view(page, FEEDS);
  let n = 0;
  const seen = async (text) => {
    try {
      await page.waitForFunction(({ id, text }) => {
        const rec = document.querySelector('tmuxtogo-pip')._terms.get(id);
        return !!rec && (rec.screen.querySelector('.xterm-rows')?.textContent || '').includes(text);
      }, { id: win, text }, { timeout: 12000, polling: 100 });
      return true;
    } catch { return false; }
  };
  const typeSee = async (label) => {
    const mark = `VL${++n}x${Date.now() % 100000}`;
    tmux('send-keys', '-t', win, '-l', `echo ${mark}`);
    check(tag(label), await seen(mark));
  };
  await typeSee('the pinned tile follows typing under the view');
  await view(page, { ...FEEDS, rev: 2, pinnedBar: { shown: false, docked: true } });
  await stateUntil(page, (st) => st.previewHidden === true && st.viewRev === 2);
  await view(page, { ...FEEDS, rev: 3 });
  await stateUntil(page, (st) => st.previewHidden === false && st.viewRev === 3);
  await typeSee('…after the view hid the pinned bar and a view showed it again');
  // The terminal replaced behind the tile's back (a remote pip push re-rendering the bar).
  const swapped = await page.evaluate((id) => {
    const pip = document.querySelector('tmuxtogo-pip');
    const rec = pip._terms.get(id);
    if (!rec) return false;
    rec.screen.remove();          // the tile now holds no screen of this terminal
    return true;
  }, win);
  await view(page, { ...FEEDS, rev: 4 });
  await sleep(500);
  await typeSee('…after its terminal was replaced behind the tile and the view was resent');
  check(tag('(the terminal was there to replace)'), swapped === true);
  const builds = await page.evaluate((id) => {
    const pip = document.querySelector('tmuxtogo-pip');
    const before = pip._terms.get(id);
    return { before: !!before };
  }, win);
  const same = await page.evaluate(async ({ id, v }) => {
    const pip = document.querySelector('tmuxtogo-pip');
    const a = pip._terms.get(id);
    window.tmuxToGoHost.view(v);
    window.tmuxToGoHost.view(v);
    return pip._terms.get(id) === a;
  }, { id: win, v: { ...FEEDS, rev: 5 } });
  check(tag('applying the same view twice builds no terminal'), builds.before && same);
  check(tag('no page error'), errors.length === 0, errors.join(' | '));
  tmux('kill-window', '-t', win);
  await ctx.close();
  await oneMessage(browser, tag, errors);
  await browser.close();
}

// ---- one layout message (feature viewWithProfile, plan-view-description 6b.5) -------------------

// The propped phone's halves on this 382x678 viewport: a panel region below a hinge.
const REGION = { ...HOSTED, panelRegion: { x: 0, y: 360, width: 382, height: 318 }, hinge: { x: 0, y: 340, width: 382, height: 20 } };

// Records each distinct layout the page reaches: #app's height and the panel the root says, at
// every layout pass (ResizeObserver) and every frame (requestAnimationFrame). An in-between
// layout (the region there and no panel in it, or a panel with no region) shows up as a state.
const startProbe = (page) => page.evaluate(() => {
  const app = document.getElementById('app');
  const root = document.documentElement;
  const snap = () => `${Math.round(app.getBoundingClientRect().height)}|${root.getAttribute('data-ttg-panel') ?? 'null'}`;
  window.__probe = [snap()];
  const rec = () => { const st = snap(); if (st !== window.__probe.at(-1)) window.__probe.push(st); };
  window.__probeRO?.disconnect();
  window.__probeRO = new ResizeObserver(rec);
  window.__probeRO.observe(app);
  cancelAnimationFrame(window.__probeRaf);
  const loop = () => { rec(); window.__probeRaf = requestAnimationFrame(loop); };
  window.__probeRaf = requestAnimationFrame(loop);
  return window.__probe[0];
});
const probe = (page) => page.evaluate(() => window.__probe.slice());
const panelOf = (st) => st.split('|')[1];
const heightOf = (st) => Number(st.split('|')[0]);

async function oneMessage(browser, tag, errors) {
  const { ctx, page } = await newPage(browser, errors);
  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  check(tag('hello lists viewWithProfile'), !!hello?.features?.includes('viewWithProfile'), JSON.stringify(hello?.features));

  // Into the split: the region comes and Windows shows in it, in one message.
  const a = await startProbe(page);
  const m0 = (await msgs(page)).length;
  const ok = await view(page, { rev: 1, profile: REGION, panels: panels({ windows: true }) });
  let s = await stateUntil(page, (st) => st.viewRev === 1 && st.panel && st.panel !== 'none');
  await sleep(800);
  let seen = await probe(page);
  check(tag('one message into the split: applied, acknowledged as rev 1'), ok === true && s?.viewRev === 1, JSON.stringify(s));
  check(tag('…straight from the old layout to the new one: no frame or layout pass in between'),
    seen.length === 2 && seen[0] === a && panelOf(seen[1]) !== 'null' && panelOf(seen[1]) !== 'none' && heightOf(seen[1]) < heightOf(a),
    JSON.stringify(seen));
  const echo = (await msgs(page)).slice(m0).filter((m) => m.type === 'profile');
  check(tag('…the profile echo carries the rev'), echo.length === 1 && echo[0].rev === 1 && echo[0].profile.panelRegion?.y === 360, JSON.stringify(echo));
  const split = seen.at(-1);

  // Idempotent: the same message again posts nothing and moves nothing.
  const m1 = (await msgs(page)).length;
  const again = await view(page, { rev: 1, profile: REGION, panels: panels({ windows: true }) });
  await sleep(500);
  check(tag('…the same message again answers true and posts nothing'), again === true && (await msgs(page)).length === m1 && (await probe(page)).length === 2,
    JSON.stringify((await msgs(page)).slice(m1)));

  // Out of the split: the region and the panel go together.
  await startProbe(page);
  await view(page, { rev: 2, profile: HOSTED, panels: panels({}) });
  s = await stateUntil(page, (st) => st.viewRev === 2);
  await sleep(800);
  seen = await probe(page);
  check(tag('one message out of the split: straight back, nothing in between'),
    s?.viewRev === 2 && seen.length === 2 && seen[0] === split && seen[1] === a, JSON.stringify(seen));

  // A stale rev moves nothing (the region does not come back).
  const stale = await view(page, { rev: 1, profile: REGION, panels: panels({ windows: true }) });
  await sleep(500);
  check(tag('a stale message is dropped whole'), stale === false && (await probe(page)).length === 2 && (await lastState(page)).viewRev === 2,
    JSON.stringify(await probe(page)));

  // CONTROL: the same change as two messages a frame apart is seen in between.
  await startProbe(page);
  await page.evaluate((p) => window.tmuxToGoHost.setProfile(p), REGION);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await view(page, { rev: 3, panels: panels({ windows: true }) });
  await stateUntil(page, (st) => st.viewRev === 3 && st.panel && st.panel !== 'none');
  await sleep(800);
  seen = await probe(page);
  check(tag('CONTROL: two messages a frame apart show the region with no panel in between'),
    seen.length >= 3 && seen.slice(1, -1).some((st) => panelOf(st) === 'none'), JSON.stringify(seen));
  check(tag('no page error (one message)'), errors.length === 0, errors.join(' | '));
  await ctx.close();
}

(async () => {
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  try {
    await run('chromium', chromium, errors);
    await run('webkit', webkit, errors);
  } catch (e) { check('driver ran to the end', false, String(e && e.stack || e)); }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();

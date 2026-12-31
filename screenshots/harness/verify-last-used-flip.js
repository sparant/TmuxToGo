// Verification driver: "Last used as a quick flip" (feature lastUsedStep), the host's
// own Last used button driven through the host bridge the way the iPhone app drives it,
// the timing kept by this driver as the app keeps it (taps 300 ms apart inside its
// multi-tap window, a 600 ms pause, then the commit).
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, recording every
// message) and the closed phone's profile (recents only, all four controls hosted, no
// region), 382×678 with touch. Four windows are visited first in a known order:
// editor, build, server, tests (newest last).
//
//   1. hello lists the command and the feature lastUsedStep.
//   2. Flip: { back: 1 } switches to the previous window at once (tests → server), no
//      overlay; after the commit a second flip comes back (server → tests), and A → B → A
//      keeps working (four flips).
//   3. Step to the third: flip, then { back: 2 } within the window: the Last used overlay
//      opens (state lastUsedOpen true) with its tiles in the flip's order read from where
//      it landed, the third most recent highlighted, the view still where the flip landed.
//      { back: 'next' } moves the highlight to the fourth. The pause's commit selects it
//      and closes the overlay (lastUsedOpen false). The window the flip passed through
//      was not recorded: the next flip goes back to the window the sequence started on.
//   4. Step to the fourth from a fresh start, committed: lands on it.
//   5. Wrap: 'next' past the last tile comes round to index 0 (where the flip landed);
//      the commit there leaves the view where the flip landed, recorded.
//   6. Cancel: { cancel: true } closes the picker; the view stays where the first tap
//      landed, and that flip is recorded (the next flip comes back).
//   7. Escape during a step: the same cancel. A tap on a tile during a step selects that
//      tile at once and closes the picker; a later commit from the host does nothing.
//   8. A window another view shows is skipped by the flip.
//   9. The page's own idle commit: a flip with no commit is recorded after 5 s.
//  10. No picker step in a panel region (answers false), the flip still works there.
//  11. Captures are stops (item 181: the Last used list holds them, so its quick flip
//      walks them too): from a capture view the flip goes to the window before it, and
//      the next flip comes back to the capture view; a picker step lists the capture's
//      tile (marked as a capture). (Run before 10, without a panel region.)
//
// BREAK=flipnote serves split-manager.js with the flip's record cut out (_endHostLastUsed
// never records where the flip landed): the flip-back checks must fail.
// BREAK=hostshown serves it walking from the window under a service the app shows (item 292's bug):
// step 12a and 12c must fail.
// BREAK=transit serves it recording the window the flip passed through when another is
// picked: step 3's "not recorded" check must fail.
//
// Run exactly like run.sh does, with DRIVER=verify-last-used-flip.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const HOSTED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, sidebar: 'floating' };
// The host's timing: taps inside the multi-tap window, the window itself.
const TAP_GAP = 300;
const WINDOW = 600;

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state' || all[i].m.type === 'hello') return all[i].m.state;
  return null;
};
async function stateUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await lastState(page);
    if (s && pred(s)) return s;
    await sleep(100);
  }
  return s;
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const step = (page, args) => cmd(page, 'lastUsedStep', args);

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 382, height: 678 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  });
  const swap = async (glob, from, to) => ctx.route(glob, async (route) => {
    const res = await route.fetch();
    const text = await res.text();
    if (!text.includes(from)) console.log(`BREAK pattern not found in ${glob}`);
    await route.fulfill({ response: res, body: text.replace(from, to) });
  });
  if (process.env.BREAK === 'flipnote') {
    await swap('**/js/split-manager.js', '    // Where the flip landed is the visit (as the chord\'s release records it).\n    this._endMruCycle(c);', '    this._releaseMruSuppress(c, null);');
  }
  if (process.env.BREAK === 'transit') {
    await swap('**/js/split-manager.js', '        this._releaseMruSuppress(c, null);\n        this.selectLastUsed(t.id, t.session || \'\');',
      '        this._endMruCycle(c);\n        this.selectLastUsed(t.id, t.session || \'\');');
  }
  await ctx.addInitScript(fakeHost, HOSTED);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);

  const placements = await page.evaluate(() => window.splitManager._placements.map((p) => ({ id: p.id, session: p.session, name: p.name })));
  const byName = (n) => placements.find((p) => p.name === n);
  const nameOf = (id) => placements.find((p) => p.id === id)?.name || id;
  const active = () => page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId || '');
  async function activeUntil(name, ms = 4000) {
    const t0 = Date.now();
    let a = '';
    while (Date.now() - t0 < ms) {
      a = nameOf(await active());
      if (a === name) return a;
      await sleep(100);
    }
    return a;
  }
  // The overlay as a step leaves it: open, its order (names), the highlighted tile.
  const look = () => page.evaluate(() => {
    const el = window.splitManager.lastUsedPanel;
    const on = !!el?.overlayOpen;
    const tiles = on ? [...el.shadowRoot.querySelectorAll('.ptile.stepsel')].map((t) => t.dataset.window) : [];
    return { on, order: on ? el.order : [], stepped: on ? el.stepped : '', marked: tiles };
  });
  const names = (ids) => ids.map(nameOf);
  // The host's whole sequence: n taps TAP_GAP apart (the first a flip, the second
  // { back: 2 }, the rest 'next'), then the pause, then the commit.
  async function taps(n, { commit = true } = {}) {
    const answers = [await step(page, { back: 1 })];
    for (let i = 2; i <= n; i++) {
      await sleep(TAP_GAP);
      answers.push(await step(page, { back: i === 2 ? 2 : 'next' }));
    }
    await sleep(WINDOW);
    let shown = null;
    if (n >= 2) shown = await look();
    if (commit) answers.push(await step(page, { commit: true }));
    return { answers, shown };
  }

  for (const n of ['editor', 'build', 'server', 'tests']) {
    const p = byName(n);
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [p.id, p.session]);
    await sleep(1300);
  }
  check('setup: on tests', (await activeUntil('tests')) === 'tests', nameOf(await active()));

  // 1. hello
  const hello = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  check('1: hello lists the lastUsedStep command and feature', hello?.commands?.includes('lastUsedStep') && hello?.features?.includes('lastUsedStep'),
    JSON.stringify({ c: hello?.commands, f: hello?.features }));

  // 2. flip and flip back, repeatedly
  {
    const ok = await step(page, { back: 1 });
    const a = await activeUntil('server', 2500);
    const l = await look();
    check('2: a flip switches straight to the previous window (tests → server)', ok === true && a === 'server', `${ok} ${a}`);
    check('2: …with no overlay', !l.on && !(await lastState(page))?.lastUsedOpen, JSON.stringify(l));
    await sleep(WINDOW);
    check('2: the commit answers true', (await step(page, { commit: true })) === true);
    await sleep(700);
    const seq = [];
    for (let i = 0; i < 4; i++) {
      await taps(1);
      seq.push(await activeUntil(i % 2 ? 'server' : 'tests', 2500));
      await sleep(700);
    }
    check('2: A → B → A keeps working: four more flips go tests, server, tests, server', seq.join(',') === 'tests,server,tests,server', seq.join(','));
    // Back on tests for a known start.
    await taps(1);
    await activeUntil('tests', 2500);
    await sleep(700);
  }

  // 3. step to the third, then the fourth; commit on the pause
  {
    check('3: setup: on tests, order tests, server, build, editor', (await activeUntil('tests', 1000)) === 'tests');
    const ok1 = await step(page, { back: 1 });
    await sleep(TAP_GAP);
    const ok2 = await step(page, { back: 2 });
    const st = await stateUntil(page, (s) => s.lastUsedOpen === true, 2000);
    await sleep(500);
    let l = await look();
    check('3: a second tap opens the Last used overlay (lastUsedOpen true)', ok1 === true && ok2 === true && l.on && st?.lastUsedOpen === true, JSON.stringify({ ok1, ok2, l }));
    check('3: …its tiles in the flip\'s order read from where it landed: server, tests, build, editor',
      names(l.order).slice(0, 4).join(',') === 'server,tests,build,editor', names(l.order).join(','));
    check('3: …the third most recent (build) highlighted, and only it', nameOf(l.stepped) === 'build' && l.marked.length === 1 && nameOf(l.marked[0]) === 'build', JSON.stringify(l));
    check('3: …the view still where the first tap landed (server)', nameOf(await active()) === 'server', nameOf(await active()));
    await page.screenshot({ path: '/src/screenshots/verify/last-used-flip-step.png' });
    await sleep(TAP_GAP);
    await step(page, { back: 'next' });
    await sleep(200);
    l = await look();
    check('3: a further tap steps the highlight back to the fourth (editor)', nameOf(l.stepped) === 'editor' && l.marked.length === 1 && nameOf(l.marked[0]) === 'editor', JSON.stringify(l));
    check('3: …nothing switched while stepping', nameOf(await active()) === 'server', nameOf(await active()));
    await sleep(WINDOW);
    const okc = await step(page, { commit: true });
    const a = await activeUntil('editor', 3000);
    const st2 = await stateUntil(page, (s) => s.lastUsedOpen === false, 2000);
    check('3: the pause\'s commit selects it and closes the overlay', okc === true && a === 'editor' && !(await look()).on && st2?.lastUsedOpen === false, `${okc} ${a}`);
    await sleep(900);
    await taps(1);
    const back = await activeUntil('tests', 2500);
    check('3: the window the flip passed through (server) was not recorded: the next flip goes to tests', back === 'tests', back);
    await sleep(700);
  }

  // 4. step to the fourth from a fresh start: order tests, editor, server, build
  {
    const r = await taps(3);
    check('4: three taps highlight the fourth (from tests: editor, tests, server, build → build)', nameOf(r.shown?.stepped) === 'build',
      JSON.stringify({ order: names(r.shown?.order || []), stepped: nameOf(r.shown?.stepped) }));
    const a = await activeUntil('build', 3000);
    check('4: …committed: on build', a === 'build', a);
    await sleep(900);
  }

  // 5. wrap: 'next' past the last tile comes round to index 0
  {
    // Order now: build, tests, editor, server, … From build the flip lands on tests.
    await step(page, { back: 1 });
    await sleep(TAP_GAP);
    await step(page, { back: 2 });
    await sleep(300);
    const l0 = await look();
    const n = l0.order.length;
    for (let i = 2; i < n; i++) await step(page, { back: 'next' });
    await sleep(200);
    const l = await look();
    check('5: stepping past the last tile wraps to index 0 (where the flip landed)', n >= 4 && l.stepped === l0.order[0] && nameOf(l.stepped) === 'tests',
      JSON.stringify({ n, stepped: nameOf(l.stepped), order: names(l0.order) }));
    await step(page, { commit: true });
    const a = await activeUntil('tests', 2500);
    check('5: …the commit there leaves the view where the flip landed', a === 'tests' && !(await look()).on, a);
    await sleep(900);
    await taps(1);
    const b = await activeUntil('build', 2500);
    check('5: …and that flip was recorded: the next flip goes back to build', b === 'build', b);
    await sleep(700);
  }

  // 6. cancel
  {
    // From build: the flip lands on tests.
    await step(page, { back: 1 });
    await sleep(TAP_GAP);
    await step(page, { back: 2 });
    await sleep(TAP_GAP);
    await step(page, { back: 'next' });
    await sleep(300);
    const okx = await step(page, { cancel: true });
    await sleep(300);
    const l = await look();
    const a = await activeUntil('tests', 2500);
    check('6: cancel closes the picker; the view stays where the first tap landed (tests)', okx === true && !l.on && a === 'tests', `${okx} ${JSON.stringify(l)} ${a}`);
    check('6: …a commit after it does nothing (answers false)', (await step(page, { commit: true })) === false);
    await sleep(900);
    await taps(1);
    const b = await activeUntil('build', 2500);
    check('6: …and the flip was recorded: the next flip goes back to build', b === 'build', b);
    await sleep(700);
  }

  // 7. Escape is a cancel; a tile tap is the pick
  {
    await step(page, { back: 1 });   // build → tests
    await sleep(TAP_GAP);
    await step(page, { back: 2 });
    await sleep(500);
    await page.keyboard.press('Escape');
    await sleep(300);
    const a = await activeUntil('tests', 2500);
    check('7: Escape during a step closes the picker where the first tap landed', !(await look()).on && a === 'tests', a);
    check('7: …the host\'s commit after it does nothing', (await step(page, { commit: true })) === false);
    await sleep(900);
    // From tests (order tests, build, editor, server…): flip → build; step; tap the 4th tile.
    await step(page, { back: 1 });
    await sleep(TAP_GAP);
    await step(page, { back: 2 });
    await sleep(800);
    const l = await look();
    const want = l.order[3];
    const box = await page.evaluate((id) => {
      const t = window.splitManager.lastUsedPanel.shadowRoot.querySelector(`.ptile[data-window="${id}"]`);
      const r = t?.getBoundingClientRect();
      return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
    }, want);
    if (box) await page.touchscreen.tap(box.x, box.y);
    const b = await activeUntil(nameOf(want), 3000);
    check('7: a tap on a tile during a step selects that tile and closes the picker', !!box && b === nameOf(want) && !(await look()).on,
      `${nameOf(want)} / ${b}`);
    check('7: …the host\'s commit after it does nothing', (await step(page, { commit: true })) === false);
    await sleep(900);
  }

  // 8. a window another view shows is skipped
  {
    const cur = nameOf(await active());
    const walk = await page.evaluate(() => window.splitManager.mruWalkOrder().order.filter((e) => !String(e.id).includes(':')).map((e) => e.id));
    const prev = walk[1];
    const next = walk[2];
    await page.evaluate((id) => { window.splitManager._otherViews = new Map([[id, 'other-view']]); }, prev);
    await step(page, { back: 1 });
    const a = await activeUntil(nameOf(next), 2500);
    await step(page, { commit: true });
    await page.evaluate(() => { window.splitManager._otherViews = new Map(); });
    check('8: a window another view shows is skipped by the flip', a === nameOf(next), `from ${cur}: skipped ${nameOf(prev)}, landed ${a}, wanted ${nameOf(next)}`);
    await sleep(900);
  }

  // 9. the page's idle commit
  {
    const start = nameOf(await active());
    await step(page, { back: 1 });
    await sleep(800);
    const landed = nameOf(await active());
    await sleep(5200);
    const open = await page.evaluate(() => !!window.splitManager._mruCycle);
    check('9: a flip the host never commits is committed by the page after 5 s', !open, `open=${open}`);
    await taps(1);
    const b = await activeUntil(start, 2500);
    check('9: …recorded: the next flip goes back', b === start && landed !== start, `${start} → ${landed} → ${b}`);
    await sleep(700);
  }

  // 11. captures are stops on the quick flip
  {
    const before = await active();
    const capKey = await page.evaluate(() => { const r = window.splitManager.openReader(); return r ? `cap:${r.id}` : ''; });
    const item = () => page.evaluate(() => window.splitManager.focusedItem()?.id || '');
    async function itemUntil(want, ms = 4000) {
      const t0 = Date.now();
      let it = '';
      while (Date.now() - t0 < ms) { it = await item(); if (it === want) return it; await sleep(100); }
      return it;
    }
    const opened = await itemUntil(capKey);
    await page.waitForFunction((k) => window.splitManager.lastUsedWindows().some((e) => e.id === k), capKey, { timeout: 4000 }).catch(() => {});
    check('11: setup: a capture view is open and focused', !!capKey && opened === capKey, `${capKey} ${opened}`);
    await taps(1);
    const flipped = await itemUntil(before, 3000);
    check('11: from the capture view the flip goes to the window before it', flipped === before, `${nameOf(flipped)} want ${nameOf(before)}`);
    await sleep(900);
    await taps(1);
    const back = await itemUntil(capKey, 3000);
    check('11: …and the next flip comes back to the capture view', back === capKey, `${back} want ${capKey}`);
    await sleep(900);
    // From the capture: flip (→ the window), then a step: the picker lists the capture.
    await step(page, { back: 1 });
    await sleep(TAP_GAP);
    await step(page, { back: 2 });
    await sleep(600);
    const l = await look();
    const tile = await page.evaluate((k) => {
      const t = window.splitManager.lastUsedPanel?.shadowRoot?.querySelector(`.ptile[data-window="${k}"]`);
      return t ? { capture: t.classList.contains('capture'), name: t.querySelector('.plabel .name')?.textContent || '' } : null;
    }, capKey);
    check('11: a picker step lists the capture second (where the flip came from), marked as a capture',
      l.on && l.order[1] === capKey && !!tile?.capture && /^Capture of /.test(tile?.name || ''), JSON.stringify({ order: l.order.slice(0, 3), tile }));
    await step(page, { cancel: true });
    await sleep(900);
    await page.evaluate((k) => window.splitManager.deleteCapture(k), capKey);
    await sleep(900);
  }

  // 12. service instances are stops (item 292), shown in the APP's region
  await servicesRun(browser, errors);

  // 10. a panel region: no picker step; the flip works
  {
    await page.evaluate(() => window.tmuxToGoHost.setProfile({ ...window.__tmuxToGoHostInit.profile, panelRegion: { x: 0, y: 400, width: 382, height: 278 } }));
    await sleep(1200);
    const before = nameOf(await active());
    const ok1 = await step(page, { back: 1 });
    const ok2 = await step(page, { back: 2 });
    await sleep(300);
    const l = await look();
    await step(page, { commit: true });
    await sleep(1200);
    const after = nameOf(await active());
    check('10: in a panel region the picker step answers false, the flip goes', ok1 === true && ok2 === false && !l.on && after !== before, `${ok1} ${ok2} ${before}→${after}`);
  }

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

// 12. Service instances on the quick flip (item 292), under an app that shows a service in its own
// region (profile serviceInstances, a fake launcher with one service): the page draws no cover, so
// the window under the service is still the view's window. The flip must walk from what the app
// shows: service → the window before it (the app told closeService), window → the service again
// (openService naming it), and between two instances. Every wait is on state, none on time.
// Each of the flip's and a revert's service messages carries hop: seq (d, e: the double tap with a
// service, user 2026-12-31); the person's own open carries none. BREAK=nohop serves host-bridge.js
// without the hop: 12a, 12b, 12d and 12e fail.
async function servicesRun(browser, errors) {
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 382, height: 678 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  });
  if (process.env.BREAK === 'hostshown') {
    await ctx.route('**/js/split-manager.js', async (route) => {
      const res = await route.fetch();
      const text = await res.text();
      const from = 'const shown = this.services?.hostShownItem?.() || this.focusedItem();';
      if (!text.includes(from)) console.log('BREAK pattern not found in split-manager.js');
      await route.fulfill({ response: res, body: text.replace(from, 'const shown = this.focusedItem();') });
    });
  }
  if (process.env.BREAK === 'nohop') {
    await ctx.route('**/js/host-bridge.js', async (route) => {
      const res = await route.fetch();
      const text = await res.text();
      const from = 'hop = moves ? args.seq : null;';
      if (!text.includes(from)) console.log('BREAK pattern not found in host-bridge.js');
      await route.fulfill({ response: res, body: text.replace(from, 'hop = null;') });
    });
  }
  await ctx.addInitScript(fakeHost, { ...HOSTED, serviceInstances: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route(/\/_launcher\/services(\?|$)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ name: 'flipsvc', port: 18193, path: '', url: 'http://127.0.0.1:18193/', frameable: true, alive: true, remotePort: 3000, localPort: 18193 }]),
  }));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const until = (fn, arg, ms = 5000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 }).then(() => true, () => false);
  const ready = await until(() => window.splitManager?.services?.launcher === true && (window.__hostMsgs || []).some((x) => x.m.type === 'hello')
    && !!window.splitManager.focusedUnit?.layout?.activeWindowId, null, 20000);
  check('12: setup: the page sees the fake launcher and a window', ready);
  const shown = () => page.evaluate(() => window.splitManager.services.hostShownInstance());
  const active = () => page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId || '');
  const posts = (type) => page.evaluate((t) => (window.__hostMsgs || []).filter((x) => x.m.type === t).map((x) => x.m), type);
  // One tap of the app's button: a flip, then its commit, each a new sequence.
  let seq = 1000;
  const tap = async () => { const s = ++seq; const a = await step(page, { back: 1, seq: s }); const b = await step(page, { commit: true, seq: s }); return a === true && b === true; };
  const win = await active();
  // The person opens the service in the app (its own list): the app's command, a visit.
  const okOpen = await cmd(page, 'openService', { name: 'service:flipsvc' });
  const s1 = await page.evaluate(() => window.splitManager.services.instances.byService('flipsvc')[0]?.id || '');
  check('12: setup: the app shows the service (openService), the window under it unchanged',
    okOpen === true && !!s1 && await shown() === s1 && await active() === win, `${okOpen} ${s1} ${await shown()}`);

  // a. service → window (the user's report): the app is told to close the service.
  let nClose = (await posts('closeService')).length;
  const okA = await tap();
  const gone = await until((n) => window.splitManager.services.hostShownInstance() === null
    && (window.__hostMsgs || []).filter((x) => x.m.type === 'closeService').length > n, nClose);
  check('12a: from the service the flip goes back to the window (the app told closeService)', okA && gone && await active() === win,
    `${okA} shown=${await shown()} closes=${(await posts('closeService')).length - nClose} active=${await active() === win}`);
  const hopClose = (await posts('closeService')).pop();
  check('12a: that closeService is the flip\'s hop (hop: its seq), not a pick', hopClose?.hop === seq, JSON.stringify(hopClose));

  // b. window → service: the flip shows the service again, and the app is told which.
  let nOpen = (await posts('openService')).length;
  const okB = await tap();
  const back = await until(([id, n]) => window.splitManager.services.hostShownInstance() === id
    && (window.__hostMsgs || []).filter((x) => x.m.type === 'openService').length > n, [s1, nOpen]);
  const lastOpen = (await posts('openService')).pop();
  check('12b: from the window the next flip comes back to the service (openService names it)', okB && back && lastOpen?.instance === `svcinst:${s1}`,
    `${okB} shown=${await shown()} ${JSON.stringify(lastOpen)}`);
  check('12b: that openService is the flip\'s hop (hop: its seq)', lastOpen?.hop === seq, JSON.stringify(lastOpen));
  const pickOpen = (await posts('openService')).find((m) => m.instance === `svcinst:${s1}`);
  check('12: the person\'s own open of the service carries no hop', pickOpen && pickOpen.hop === undefined, JSON.stringify(pickOpen));

  // and again: A → S → A keeps working.
  nClose = (await posts('closeService')).length;
  const okA2 = await tap();
  const gone2 = await until((n) => window.splitManager.services.hostShownInstance() === null
    && (window.__hostMsgs || []).filter((x) => x.m.type === 'closeService').length > n, nClose);
  check('12a: …and once more back to the window', okA2 && gone2 && await active() === win, `shown=${await shown()}`);

  // c. service → service: from the first instance the person opens a second (both visits, the first
  // now more recent than the window); the flip goes to the first, the next back to the second.
  await cmd(page, 'openServiceInstance', { id: `svcinst:${s1}` });
  const s2 = await page.evaluate(() => window.splitManager.services.instances.create('flipsvc')?.id || '');
  const okOpen2 = await cmd(page, 'openServiceInstance', { id: `svcinst:${s2}` });
  check('12c: setup: a second instance shown', okOpen2 === true && !!s2 && await shown() === s2, `${okOpen2} ${await shown()}`);
  nOpen = (await posts('openService')).length;
  const okC = await tap();
  const toS1 = await until(([id, n]) => window.splitManager.services.hostShownInstance() === id
    && (window.__hostMsgs || []).filter((x) => x.m.type === 'openService').length > n, [s1, nOpen]);
  check('12c: from the second instance the flip goes to the first (the app told which)', okC && toS1
    && (await posts('openService')).pop()?.instance === `svcinst:${s1}`, `${okC} shown=${await shown()}`);
  nOpen = (await posts('openService')).length;
  const okC2 = await tap();
  const toS2 = await until(([id, n]) => window.splitManager.services.hostShownInstance() === id
    && (window.__hostMsgs || []).filter((x) => x.m.type === 'openService').length > n, [s2, nOpen]);
  check('12c: …and the next flip comes back to the second', okC2 && toS2, `${okC2} shown=${await shown()}`);

  // d. The double tap with a service (user 2026-12-31: "when one of the windows is a service, 2 quick
  // taps does not bring up the full last used ui"): flip, then revert in the same sequence. From the
  // second instance the flip goes to the first; the revert puts the second back (openService, hop:
  // the seq) and opens the picker over it. The app keeps the sequence open and the picker up only
  // because both messages carry the hop.
  const sd = ++seq;
  const okFlip = await step(page, { back: 1, seq: sd });
  await until(([id]) => window.splitManager.services.hostShownInstance() === id, [s1]);
  nOpen = (await posts('openService')).length;
  const okRev = await step(page, { revert: true, seq: sd });
  const reverted = await until(([id, n]) => window.splitManager.services.hostShownInstance() === id
    && (window.__hostMsgs || []).filter((x) => x.m.type === 'openService').length > n, [s2, nOpen]);
  const revOpen = (await posts('openService')).pop();
  const pickerUp = await page.evaluate(() => !!window.splitManager.lastUsedPanel?.overlayOpen);
  check('12d: double tap from a service: the revert goes back to it with the picker up', okFlip === true && okRev === true && reverted && pickerUp,
    `${okFlip} ${okRev} shown=${await shown()} picker=${pickerUp}`);
  check('12d: the revert\'s openService is its hop (hop: the seq)', revOpen?.hop === sd, JSON.stringify(revOpen));
  await step(page, { cancel: true, seq: sd });

  // e. The same from the window: the flip goes onto a service, the revert leaves it (closeService, hop).
  // The window under the instance comes back (the page's own close): the services are the most recent.
  await page.evaluate(() => window.splitManager.services.closeHosted());
  await until(() => window.splitManager.services.hostShownInstance() === null);
  const se = ++seq;
  const okFlipE = await step(page, { back: 1, seq: se });
  const onSvc = await until(() => window.splitManager.services.hostShownInstance() !== null);
  const flipOpen = (await posts('openService')).pop();
  nClose = (await posts('closeService')).length;
  const okRevE = await step(page, { revert: true, seq: se });
  const left = await until((n) => window.splitManager.services.hostShownInstance() === null
    && (window.__hostMsgs || []).filter((x) => x.m.type === 'closeService').length > n, nClose);
  const revClose = (await posts('closeService')).pop();
  const pickerUpE = await page.evaluate(() => !!window.splitManager.lastUsedPanel?.overlayOpen);
  check('12e: double tap from a window onto a service: the flip\'s open and the revert\'s close are hops, the picker up',
    okFlipE === true && onSvc && flipOpen?.hop === se && okRevE === true && left && revClose?.hop === se && pickerUpE,
    `${okFlipE} ${JSON.stringify(flipOpen)} ${okRevE} ${JSON.stringify(revClose)} picker=${pickerUpE}`);
  await step(page, { cancel: true, seq: se });
  await ctx.close();
}

main().catch((e) => { console.error(e); process.exit(1); });

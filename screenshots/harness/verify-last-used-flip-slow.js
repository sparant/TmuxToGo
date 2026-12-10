// Verification driver: the Last used quick flip (lastUsedStep) with SLOW switches — the
// iPhone app's taps keep their own time while the page's window switches land late
// (tmux's reply, the layout push and the terminal's repaint can lag the tap by a second
// on a phone over a tunnel). Every message the server sends a terminal is held back by
// window.__wsDelay ms (in order) by a WebSocket wrapper installed before the page loads,
// so a flip's switch lands long after the taps that follow it.
//
// Proves, with the switches 300–1500 ms late:
//   1. tap, tap within the window: the picker opens on the third window and STAYS up,
//      highlight unchanged, after the first tap's switch lands (1200 ms late);
//   2. the commit on the pause lands on the highlighted window even though the first
//      tap's switch completes after the commit was sent; then flip-back goes to the
//      window the sequence started on;
//   3. three and four taps with slow switches: the highlight is the fourth / fifth of the
//      order captured at the first tap, and the commit lands there;
//   4. a late, out-of-date step (an older generation) never closes or moves the picker of
//      a newer sequence: a stale { back: 1, seq } after a newer sequence opened its picker
//      is refused and the picker stays;
//   5. flip-back still works with slow switches (A → B → A, four times);
//   6. a flip made right after a committed flip, before that switch has landed (1500 ms
//      late; here across sessions: editor → htop, in another session, and back), walks from
//      where the view is GOING and selects against the session it is going to, so it
//      flips back (not onto the window still landing, and not refused by the server);
//   8. the app's way: every tap a flip with its commit at once; two quick taps with slow
//      switches flip and flip back, and again;
//   9. the Last used overlay opened with setLastUsed stays open 10 s with no input — the
//      closed phone's profile, with panelFull, and a flat landscape screen — and Escape
//      closes it;
//  10. a stepped picker (a host build that steps) is never committed by the page's idle
//      timer (6.5 s);
//   7. a window the flip passed through whose switch lands 3.5 s late (after the pick of
//      another window, all in one session) is still not recorded: the next flip goes to
//      where it started.
//
// BREAK=nogen serves split-manager.js with the generation check cut out: check 4 must fail.
// BREAK=hopstale serves it reading the pane's session off its (stale) layout mid-hop, as
// before: check 6 must fail. BREAK=transit serves the old 1.5 s hold on the window passed
// through: check 7 must fail.
//
// Run exactly like run.sh does, with DRIVER=verify-last-used-flip-slow.js.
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
const TAP_GAP = 300;
const WINDOW = 600;

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
  // Hold every incoming terminal message back by __wsDelay ms, keeping their order.
  window.__wsDelay = 0;
  const Real = window.WebSocket;
  class Slow extends Real {
    constructor(...a) {
      super(...a);
      this.__last = 0;
      this.__h = null;
      super.onmessage = (ev) => {
        const d = window.__wsDelay || 0;
        const h = this.__h;
        if (!h) return;
        if (!d && this.__last <= performance.now()) { h.call(this, ev); return; }
        const at = Math.max(performance.now() + d, this.__last);
        this.__last = at;
        setTimeout(() => { if (this.__h) this.__h.call(this, ev); }, at - performance.now());
      };
    }
    set onmessage(h) { this.__h = h; }
    get onmessage() { return this.__h; }
  }
  window.WebSocket = Slow;
};

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 382, height: 678 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  });
  const breaks = {
    nogen: ['if (stale) return false;', ''],
    transit: ['this._releaseMruSuppress(c, t.id, HOST_TRANSIT_MS);', 'this._releaseMruSuppress(c, null);'],
    hopstale: ['const curSession = u._targetSession || this.logicalSession(u);', 'const curSession = this.logicalSession(u);'],
  };
  const br = breaks[process.env.BREAK || ''];
  if (br) {
    await ctx.route('**/js/split-manager.js', async (route) => {
      const res = await route.fetch();
      const text = await res.text();
      if (!text.includes(br[0])) console.log('BREAK pattern not found');
      await route.fulfill({ response: res, body: text.replace(br[0], br[1]) });
    });
  }
  await ctx.addInitScript(fakeHost, HOSTED);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);

  const step = (args) => page.evaluate((a) => window.tmuxToGoHost?.command('lastUsedStep', a), args);
  const delay = (ms) => page.evaluate((d) => { window.__wsDelay = d; }, ms);
  const placements = await page.evaluate(() => window.splitManager._placements.map((p) => ({ id: p.id, session: p.session, name: p.name })));
  const byName = (n) => placements.find((p) => p.name === n);
  const nameOf = (id) => placements.find((p) => p.id === id)?.name || id;
  const active = async () => nameOf(await page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId || ''));
  async function activeUntil(name, ms = 5000) {
    const t0 = Date.now();
    let a = '';
    while (Date.now() - t0 < ms) { a = await active(); if (a === name) return a; await sleep(100); }
    return a;
  }
  const look = () => page.evaluate(() => {
    const el = window.splitManager.lastUsedPanel;
    const on = !!el?.overlayOpen;
    return { on, order: on ? el.order : [], stepped: on ? el.stepped : '' };
  });
  let seq = 100;
  // One host sequence: generation `g`, n taps TAP_GAP apart, the pause, the commit.
  async function taps(n, { commit = true } = {}) {
    const g = ++seq;
    const answers = [await step({ back: 1, seq: g })];
    for (let i = 2; i <= n; i++) { await sleep(TAP_GAP); answers.push(await step({ back: i === 2 ? 2 : 'next', seq: g })); }
    await sleep(WINDOW);
    const shown = n >= 2 ? await look() : null;
    if (commit) answers.push(await step({ commit: true, seq: g }));
    return { g, answers, shown };
  }

  for (const n of ['editor', 'build', 'server', 'tests']) {
    const p = byName(n);
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [p.id, p.session]);
    await sleep(1300);
  }
  check('setup: on tests (order tests, server, build, editor)', (await activeUntil('tests')) === 'tests', await active());
  const hello = (await page.evaluate(() => window.__hostMsgs)).find((x) => x.m.type === 'hello')?.m;
  check('setup: hello lists lastUsedStep', !!hello?.features?.includes('lastUsedStep'));

  // 1. tap, tap with a 1200 ms switch: the picker stays up on the third
  await delay(1200);
  {
    const g = ++seq;
    await step({ back: 1, seq: g });
    await sleep(TAP_GAP);
    await step({ back: 2, seq: g });
    await sleep(200);
    const l0 = await look();
    check('1: tap, tap: the picker opens on the third (build) before the first switch lands', l0.on && nameOf(l0.stepped) === 'build' && (await active()) === 'tests',
      JSON.stringify({ on: l0.on, stepped: nameOf(l0.stepped), order: l0.order.map(nameOf), active: await active() }));
    await sleep(1600);   // the first tap's switch lands meanwhile
    const l1 = await look();
    check('1: …the first tap\'s switch landed (server) and the picker is STILL up, still on build', l1.on && nameOf(l1.stepped) === 'build' && (await active()) === 'server',
      JSON.stringify({ on: l1.on, stepped: nameOf(l1.stepped), active: await active() }));
    check('1: …its order is the one captured at the first tap', JSON.stringify(l1.order) === JSON.stringify(l0.order), l1.order.map(nameOf).join(','));
    // 2. the commit (sent before anything below lands)
    await delay(1500);
    await step({ commit: true, seq: g });
    const closed = !(await look()).on;
    const a = await activeUntil('build', 6000);
    check('2: the commit closes the picker at once and lands on the highlighted window (build) after the slow switches', closed && a === 'build', `${closed} ${a}`);
    await sleep(1800);
    check('2: …and stays there once everything has landed', (await active()) === 'build', await active());
  }
  // flip back: from build the previous is tests (server was only passed through)
  {
    await delay(800);
    await taps(1);
    const b = await activeUntil('tests', 5000);
    check('2: flip-back with a slow switch goes to tests (the window passed through was not recorded)', b === 'tests', b);
    await sleep(1500);
  }

  // 3. three and four taps with slow switches. Order now: tests, build, server, editor, …
  {
    await delay(1000);
    const r = await taps(3, { commit: false });
    const want = r.shown.order[3];
    check('3: three taps with a slow switch: the fourth of the captured order highlighted', r.shown.on && r.shown.stepped === want,
      JSON.stringify({ order: r.shown.order.map(nameOf), stepped: nameOf(r.shown.stepped) }));
    await sleep(1200);
    check('3: …still up and unchanged after the first switch landed', (await look()).on && (await look()).stepped === want);
    await step({ commit: true, seq: r.g });
    const a = await activeUntil(nameOf(want), 6000);
    await sleep(1600);
    check('3: …committed: on it, after every switch landed', a === nameOf(want) && (await active()) === nameOf(want), `${a} ${await active()}`);
  }
  {
    await delay(500);
    const r = await taps(4, { commit: false });
    const want = r.shown.order[4];
    check('3: four taps: the fifth of the captured order highlighted', r.shown.on && r.shown.stepped === want, JSON.stringify({ order: r.shown.order.map(nameOf), stepped: nameOf(r.shown.stepped) }));
    await sleep(900);
    await step({ commit: true, seq: r.g });
    const a = await activeUntil(nameOf(want), 6000);
    await sleep(1200);
    check('3: …committed there', a === nameOf(want) && (await active()) === nameOf(want), `${a}`);
  }

  // 4. a stale step from an older generation never touches a newer picker
  {
    await delay(300);
    const old = ++seq;
    const g = ++seq;
    await step({ back: 1, seq: g });
    await sleep(TAP_GAP);
    await step({ back: 2, seq: g });
    await sleep(200);
    const l0 = await look();
    const r1 = await step({ back: 1, seq: old });
    const r2 = await step({ commit: true, seq: old });
    const r3 = await step({ back: 'next', seq: old });
    await sleep(800);
    const l1 = await look();
    check('4: steps of an older generation are refused (false) and the newer picker stays, highlight unchanged',
      r1 === false && r2 === false && r3 === false && l1.on && l1.stepped === l0.stepped,
      JSON.stringify({ r1, r2, r3, on: l1.on, before: nameOf(l0.stepped), after: nameOf(l1.stepped) }));
    await step({ cancel: true, seq: g });
    await sleep(1000);
  }

  // 5. flip-back, slow
  {
    await delay(700);
    const start = await active();
    const seen = [];
    for (let i = 0; i < 4; i++) { await taps(1); await sleep(1200); seen.push(await active()); }
    check('5: A → B → A with slow switches, four flips', seen[0] !== start && seen[1] === start && seen[2] === seen[0] && seen[3] === start, `${start}: ${seen.join(',')}`);
  }

  // 6. a flip right after a committed flip, before its switch landed
  {
    await delay(0);
    await sleep(800);
    const start = await active();
    await delay(1500);
    const g1 = ++seq;
    await step({ back: 1, seq: g1 });
    await sleep(WINDOW);
    await step({ commit: true, seq: g1 });
    await sleep(150);
    const mid = await active();
    const g2 = ++seq;
    await step({ back: 1, seq: g2 });
    await sleep(WINDOW);
    await step({ commit: true, seq: g2 });
    await sleep(4500);
    const end = await active();
    check('6: a flip right after a committed flip, before it landed, flips back to the start', mid === start && end === start, `${start} → (still ${mid}) → ${end}`);
    await delay(0);
    await sleep(800);
  }

  // 7. the transit window's switch landing 3.5 s late is not recorded (all in one
  // session, so no hop guard covers it: build then server visited, the flip from server
  // passes through build)
  {
    for (const n of ['build', 'server']) {
      const p = byName(n);
      await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [p.id, p.session]);
      await sleep(1500);
    }
    const start = await active();
    await delay(3500);
    const g = ++seq;
    await step({ back: 1, seq: g });
    await sleep(TAP_GAP);
    await step({ back: 2, seq: g });
    await sleep(200);
    const l = await look();
    const transit = l.order[0];
    const want = l.order[2];
    await sleep(WINDOW);
    await step({ commit: true, seq: g });
    const a = await activeUntil(nameOf(want), 9000);
    await sleep(3000);
    await delay(0);
    await sleep(500);
    await taps(1);
    const b = await activeUntil(start, 4000);
    check('7: the window passed through (its switch 3.5 s late) is not recorded: the next flip goes back to the start',
      a === nameOf(want) && b === start, `${start} → via ${nameOf(transit)} → ${a}; flip → ${b}`);
  }

  // 8. the app's way since 2026-11-17: every tap a flip and its commit at once; two quick
  // taps with slow switches flip and flip back
  {
    await delay(0);
    await sleep(800);
    const start = await active();
    await delay(1200);
    const flipNow = async () => { const g = ++seq; const ok = await step({ back: 1, seq: g }); await step({ commit: true, seq: g }); return ok; };
    const ok1 = await flipNow();
    await sleep(250);
    const ok2 = await flipNow();
    await sleep(4000);
    const end = await active();
    check('8: two quick taps (flip + commit each) with 1200 ms switches flip and flip back', ok1 === true && ok2 === true && end === start, `${start} → ${end}`);
    await sleep(200);
    const ok3 = await flipNow();
    await sleep(3500);
    const other = await active();
    await flipNow();
    await sleep(3500);
    check('8: …and again: away and back', ok3 === true && other !== start && (await active()) === start, `${start} → ${other} → ${await active()}`);
    await delay(0);
    await sleep(500);
  }

  // 9. the previews opened as the overlay (setLastUsed) stay open with no input for 10 s:
  // the closed phone's profile, the same with panelFull, a flat landscape screen
  {
    const prof = await page.evaluate(() => window.tmuxToGoHost.getProfile());
    const cases = [
      ['closed', { width: 382, height: 678 }, { ...prof, panelFull: false }],
      ['closed, panelFull', { width: 382, height: 678 }, { ...prof, panelFull: true }],
      ['flat', { width: 867, height: 669 }, { ...prof, panelFull: false }],
    ];
    for (const [label, vp, p] of cases) {
      await page.setViewportSize(vp);
      await page.evaluate((x) => window.tmuxToGoHost.setProfile(x), p);
      await sleep(800);
      const ok = await page.evaluate(() => window.tmuxToGoHost.command('setLastUsed', true));
      await sleep(10000);
      const l = await look();
      const st = await page.evaluate(() => { const all = window.__hostMsgs; for (let i = all.length - 1; i >= 0; i--) if (all[i].m.state) return all[i].m.state; return null; });
      check(`9: ${label}: the Last used overlay is still open after 10 s with no input`, ok === true && l.on && st?.lastUsedOpen === true, JSON.stringify({ ok, on: l.on, open: st?.lastUsedOpen }));
      await page.keyboard.press('Escape');
      await sleep(400);
      check(`9: ${label}: …Escape closes it`, !(await look()).on);
    }
    await page.setViewportSize({ width: 382, height: 678 });
    await page.evaluate((x) => window.tmuxToGoHost.setProfile(x), { ...prof, panelFull: false });
    await sleep(800);
  }

  // 10. a stepped picker (a host build that steps) is not committed by the page's idle
  // timer: still up after 6.5 s
  {
    const g = ++seq;
    await step({ back: 1, seq: g });
    await sleep(TAP_GAP);
    await step({ back: 2, seq: g });
    await sleep(6500);
    const l = await look();
    check('10: a stepped picker is still up after 6.5 s (no idle commit)', l.on && !!l.stepped, JSON.stringify({ on: l.on }));
    await step({ cancel: true, seq: g });
    await sleep(300);
    check('10: …the host\'s cancel closes it', !(await look()).on);
  }

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

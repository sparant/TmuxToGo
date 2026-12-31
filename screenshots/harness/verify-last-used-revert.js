// Verification driver: the second tap's picker, reverted (feature lastUsedRevert), the host's
// windows button driven through the bridge the way the iPhone app drives it since 2026-12-30:
// the first tap sends only the flip ({ back: 1, seq }) and keeps the sequence open for the
// app's quick-succession window; when the window runs out it sends { commit: true, seq } (only
// then is the landing a visit); a second tap inside it sends { revert: true, seq }.
//
// A fake native host and the closed phone's profile (recents only, all four controls hosted, no
// region), 382×678 with touch. Four windows are visited first in a known order: editor, build,
// server, tests (newest last), so the Last used order is tests, server, build, editor.
//
//   1. hello lists the feature lastUsedRevert.
//   2. A single tap (flip, then the window's commit): the flip shows at once; it is recorded
//      only at the commit (the order is unchanged while the sequence is open), and the next
//      single tap comes back.
//   3. Double tap: flip, then revert in the same sequence: the view is back on the origin, the
//      overlay is up with the order from before the flip (origin first), the flip's window
//      highlighted; lastUsedOpen true. Escape closes it: the view stays on the origin and the
//      order is unchanged, also after the pass-through switch had time to land.
//   4. The same, ended by the host's cancel; and by setLastUsed(false) (the app's view closing
//      it); each records nothing.
//   5. setLastUsed(true) while it is up (the app's view carrying the same picker) keeps its
//      order and highlight.
//   6. A tile tap picks: that window is shown and recorded, the window the flip passed through
//      is not; a host commit after it answers false.
//   7. No idle commit picks from it: after the page's idle time it is still up, nothing
//      recorded; then cancelled.
//   8. Stale or foreign seqs are refused (false) and change nothing: an older seq, a seq with
//      no open flip, no seq; a repeat of the open one is ignored.
//   9. A newer sequence ends it with nothing recorded; that sequence's flip starts from the
//      origin, and its commit records it.
//
// BREAK=revertorigin serves split-manager.js without the return to the origin: step 3 fails.
// BREAK=revertidle serves it with the flip's idle timer left running under the picker and the idle
// commit allowed over one: step 7 fails.
//
// Run exactly like run.sh does, with DRIVER=verify-last-used-revert.js.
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

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const step = (page, args) => cmd(page, 'lastUsedStep', args);

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 382, height: 678 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  });
  // Each [from, to] pair replaced in the served file.
  const swap = async (glob, ...pairs) => ctx.route(glob, async (route) => {
    const res = await route.fetch();
    let text = await res.text();
    for (const [from, to] of pairs) {
      if (!text.includes(from)) console.log(`BREAK pattern not found in ${glob}`);
      text = text.replace(from, to);
    }
    await route.fulfill({ response: res, body: text });
  });
  if (process.env.BREAK === 'revertorigin') {
    await swap('**/js/split-manager.js', ['    this._restoreMruOrigin(c);\n    if (c.origin?.id', '    if (c.origin?.id']);
  }
  if (process.env.BREAK === 'revertidle') {
    // The flip's idle timer kept running under the picker, and the idle commit allowed over one.
    await swap('**/js/split-manager.js', ['    c.landed = null;\n    clearTimeout(c.idle);', '    c.landed = null;'],
      ['if (this._mruCycle === c && hostIdleCommits(c))', 'if (this._mruCycle === c)']);
  }
  await ctx.addInitScript(fakeHost, HOSTED);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const until = (fn, arg, ms = 5000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 }).then(() => true, () => false);
  await until(() => (window.__hostMsgs || []).some((x) => x.m.type === 'hello') && (window.splitManager?._placements || []).length >= 4
    && !!window.splitManager.focusedUnit?.layout?.activeWindowId, null, 20000);

  const placements = await page.evaluate(() => window.splitManager._placements.map((p) => ({ id: p.id, session: p.session, name: p.name })));
  const byName = (n) => placements.find((p) => p.name === n);
  const nameOf = (id) => placements.find((p) => p.id === id)?.name || id;
  const active = async () => nameOf(await page.evaluate(() => window.splitManager.focusedUnit?.layout?.activeWindowId || ''));
  const activeUntil = (name, ms = 4000) => until((id) => window.splitManager.focusedUnit?.layout?.activeWindowId === id, byName(name)?.id, ms);
  // The Last used order (windows only), newest first: what the next flip and the picker read.
  const order = async () => (await page.evaluate(() => window.splitManager.mruWalkOrder().order
    .filter((e) => !String(e.id).includes(':')).map((e) => e.id))).map(nameOf).slice(0, 4).join(',');
  const look = () => page.evaluate(() => {
    const el = window.splitManager.lastUsedPanel;
    const on = !!el?.overlayOpen;
    return { on, order: on ? el.order : [], stepped: on ? el.stepped : '' };
  });
  const lastUsedOpen = () => page.evaluate(() => {
    const all = window.__hostMsgs || [];
    for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state' || all[i].m.type === 'hello') return all[i].m.state?.lastUsedOpen;
    return undefined;
  });
  const open = () => page.evaluate(() => !!window.splitManager._mruCycle);
  const overlayUntil = (on, ms = 3000) => until((o) => !!window.splitManager.lastUsedPanel?.overlayOpen === o, on, ms);
  // The pass-through switch lands, or would have: the flip's goToWindowIn has had its time.
  const settled = () => until(() => !window.splitManager.focusedUnit?._targetWindowId, null, 4000);
  let seq = 100;
  // A single tap: the flip, then (the app's window ran out) its commit.
  const tap = async () => { const s = ++seq; const a = await step(page, { back: 1, seq: s }); const b = await step(page, { commit: true, seq: s }); return a === true && b === true; };
  // A double tap: the flip, then the revert of the same sequence.
  const doubleTap = async () => { const s = ++seq; const a = await step(page, { back: 1, seq: s }); const b = await step(page, { revert: true, seq: s }); return { s, ok: a === true && b === true }; };

  for (const n of ['editor', 'build', 'server', 'tests']) {
    const p = byName(n);
    await page.evaluate(([id, s]) => window.splitManager.goToWindow(id, s), [p.id, p.session]);
    await activeUntil(n);
    await sleep(1300);   // a visit is noted after the layout lands (the page's own debounce)
  }
  const START = 'tests,server,build,editor';
  check('setup: on tests, Last used order tests, server, build, editor', (await active()) === 'tests' && (await order()) === START, `${await active()} ${await order()}`);

  // 1. hello
  const hello = await page.evaluate(() => (window.__hostMsgs || []).find((x) => x.m.type === 'hello')?.m);
  check('1: hello lists the feature lastUsedRevert', !!hello?.features?.includes('lastUsedRevert'), JSON.stringify(hello?.features));

  // 2. a single tap: recorded only at the commit
  {
    const s = ++seq;
    const ok = await step(page, { back: 1, seq: s });
    const landed = await activeUntil('server', 3000);
    check('2: the flip shows at once (tests → server)', ok === true && landed, await active());
    await settled();
    await sleep(1500);
    check('2: …and is no visit while the sequence is open', (await order()).startsWith('server,tests') && (await page.evaluate(() => window.splitManager.mruWalkOrder().order[1]?.id)) === byName('tests').id,
      `${await order()} (pinned first: the view's window; tests must stay second, nothing re-ranked)`);
    check('2: the window\'s commit answers true', (await step(page, { commit: true, seq: s })) === true);
    const back = await tap();
    check('2: …recorded: the next single tap comes back to tests', back && await activeUntil('tests', 3000), await active());
    await settled();
    check('2: the order is the start\'s again', (await order()) === START, await order());
  }

  // 3. double tap, closed by Escape
  {
    const { ok } = await doubleTap();
    const home = await activeUntil('tests', 3000);
    const shown = await overlayUntil(true);
    const l = await look();
    check('3: a double tap reverts: the view is back on the origin (tests)', ok && home, `${ok} ${await active()}`);
    check('3: …the picker is up (lastUsedOpen)', shown && await until(() => {
      const all = window.__hostMsgs || [];
      for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state') return all[i].m.state?.lastUsedOpen === true;
      return false;
    }, null, 3000), JSON.stringify(l));
    check('3: …its order as before the flip, the origin first', l.order.map(nameOf).slice(0, 4).join(',') === START, l.order.map(nameOf).join(','));
    check('3: …the window the flip went to (server) highlighted', nameOf(l.stepped) === 'server', nameOf(l.stepped));
    await page.screenshot({ path: '/src/screenshots/verify/last-used-revert.png' });
    await page.keyboard.press('Escape');
    const closed = await overlayUntil(false);
    await settled();
    await sleep(1500);
    check('3: Escape closes it; the view stays on the origin', closed && (await active()) === 'tests' && !(await open()), await active());
    check('3: …nothing recorded: the order is unchanged', (await order()) === START, await order());
    check('3: …the host\'s commit after it answers false', (await step(page, { commit: true, seq })) === false);
  }

  // 4. ended by the host's cancel, and by the view closing it
  {
    let { s, ok } = await doubleTap();
    await overlayUntil(true);
    const okc = await step(page, { cancel: true, seq: s });
    const closed = await overlayUntil(false);
    await settled();
    check('4: the host\'s cancel closes it, on the origin, nothing recorded', ok && okc === true && closed && (await active()) === 'tests' && (await order()) === START,
      `${ok} ${okc} ${await active()} ${await order()}`);
    ({ s, ok } = await doubleTap());
    await overlayUntil(true);
    const okv = await cmd(page, 'setLastUsed', false);
    const closed2 = await overlayUntil(false);
    await settled();
    check('4: setLastUsed(false) (the view closing it): the same, nothing recorded', ok && okv === true && closed2 && !(await open()) && (await active()) === 'tests' && (await order()) === START,
      `${ok} ${okv} ${await active()} ${await order()}`);
    check('4: …that sequence has ended (a late cancel answers false)', (await step(page, { cancel: true, seq: s })) === false);
  }

  // 5. setLastUsed(true) over it keeps it
  {
    const { s } = await doubleTap();
    await overlayUntil(true);
    const before = await look();
    await cmd(page, 'setLastUsed', true);
    const after = await look();
    check('5: setLastUsed(true) while it is up keeps its order and highlight',
      after.on && after.order.join(',') === before.order.join(',') && after.stepped === before.stepped && await open(), JSON.stringify({ before, after }));
    await step(page, { cancel: true, seq: s });
    await overlayUntil(false);
    await settled();
  }

  // 6. a tile tap picks
  {
    const { s } = await doubleTap();
    await overlayUntil(true);
    await sleep(400);   // the tiles' page is laid out
    const id = byName('build').id;
    const box = await page.evaluate((w) => {
      const t = window.splitManager.lastUsedPanel.shadowRoot.querySelector(`.ptile[data-window="${w}"]`);
      const r = t?.getBoundingClientRect();
      return r && r.width ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
    }, id);
    if (box) await page.touchscreen.tap(box.x, box.y);
    const on = await activeUntil('build', 3000);
    await overlayUntil(false);
    await settled();
    await sleep(1500);
    check('6: a tile tap selects that window and closes the picker', !!box && on && !(await look()).on, `${JSON.stringify(box)} ${await active()}`);
    check('6: …it is recorded, and the window the flip passed through (server) is not', (await order()) === 'build,tests,server,editor', await order());
    check('6: …a host commit after it answers false', (await step(page, { commit: true, seq: s })) === false);
    const back = await tap();
    check('6: the next single tap comes back to tests', back && await activeUntil('tests', 3000), await active());
    await settled();
    await sleep(1500);
  }
  const AFTER6 = 'tests,build,server,editor';
  check('6: setup for the rest: order tests, build, server, editor', (await order()) === AFTER6, await order());

  // 7. no idle commit picks from it
  {
    const { s } = await doubleTap();
    await overlayUntil(true);
    await sleep(5600);   // past the page's idle commit (HOST_STEP_IDLE_MS, 5 s): the time is the test
    const l = await look();
    check('7: after the page\'s idle time the picker is still up, the sequence open', l.on && await open(), JSON.stringify(l));
    check('7: …nothing recorded', (await active()) === 'tests' && (await order()) === AFTER6, `${await active()} ${await order()}`);
    await step(page, { cancel: true, seq: s });
    await overlayUntil(false);
    await settled();
  }

  // 8. stale and foreign seqs
  {
    const s = ++seq;
    await step(page, { back: 1, seq: s });
    await activeUntil('build', 3000);
    const older = await step(page, { revert: true, seq: s - 1 });
    const newer = await step(page, { revert: true, seq: s + 1 });
    const none = await step(page, { revert: true });
    const l = await look();
    check('8: a revert of an older seq, of a seq with no open flip, or with no seq is refused', older === false && newer === false && none === false && !l.on && (await active()) === 'build',
      `${older} ${newer} ${none} ${JSON.stringify(l)} ${await active()}`);
    const ok = await step(page, { revert: true, seq: s });
    await activeUntil('tests', 3000);
    const again = await step(page, { revert: true, seq: s });
    const l2 = await look();
    check('8: the open one reverts; a repeat of it is ignored (true), the picker unchanged', ok === true && again === true && l2.on && nameOf(l2.stepped) === 'build', JSON.stringify(l2));
    await step(page, { cancel: true, seq: s });
    await overlayUntil(false);
    await settled();
    check('8: …nothing recorded', (await order()) === AFTER6, await order());
  }

  // 9. a newer sequence ends it
  {
    const { s } = await doubleTap();
    await overlayUntil(true);
    const ok = await step(page, { back: 1, seq: s + 1 });
    seq = s + 1;
    const closed = await overlayUntil(false);
    const to = await activeUntil('build', 3000);
    await settled();
    check('9: a newer sequence\'s flip ends the picker and flips from the origin (tests → build)', ok === true && closed && to, `${ok} ${await active()}`);
    check('9: …the old sequence recorded nothing (order unchanged while the new one is open)', (await page.evaluate(() => window.splitManager.mruWalkOrder().order.slice(1, 3).map((e) => e.id))).map(nameOf).join(',') === 'tests,server',
      await order());
    await step(page, { commit: true, seq: s + 1 });
    await sleep(800);
    check('9: …its commit records the flip: build, tests, server, editor', (await order()) === 'build,tests,server,editor', await order());
  }

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

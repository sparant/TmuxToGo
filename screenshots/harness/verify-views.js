// Verification driver: independent VIEWS of one tmux server (resources/js/view-identity.js,
// DESIGN-multiwindow.md phase 1). Three browser contexts on one tmux server:
//
//   A — the first app window: a fake native host (window.webkit.messageHandlers.tmuxToGoHost,
//       recording every message), profile { focusView: true }, the page at `/`;
//   B — a second app window: a fake host too, the page at `/?view=b2`;
//   C — a plain browser (no host) at `/?view=c3`, which must be ignored.
//
// Checked:
//   • hello: A says view null, B view 'b2', both list the feature `views`; C has no bridge
//     and runs as the primary view (no id, primary on the shared base);
//   • B's primary is on its own grouped session web-v-b2 and starts on a window A does not show;
//   • a window switch in A moves C (in sync as today) and not B; one in B moves neither;
//   • a split added in B is not in A or C (nor in the shared layout); A's split is in C
//     and not in B; B's layout is in its own store section `split@b2`;
//   • shared between A and B: a recents visit made in B, and a setting changed in B;
//   • one window, one view: picking in B a window A shows leaves B as it was and posts
//     { type: 'focusView', view: null, window } to B's host; without the host's
//     focusView the pick shows "Shown in another view." and posts nothing; the same
//     from A for B's window (view 'b2'); C (no host, the desktop) is never refused;
//   • the marks: A's sidebar and Exposé mark B's windows; state.views counts windows;
//   • a reload of B comes back to the same windows (primary and split region);
//   • B kept open past the staleness time still holds its windows (the heartbeat);
//     B closed frees them within it, and tmux reaps web-v-b2;
//   • a new view with every window shown elsewhere shows an empty state whose
//     "New window" button makes a window there.
//
// BREAK=gate (the view id ignored even in a host), BREAK=ungate (honoured in a plain
// browser too), BREAK=section (the view's layout in the shared section), BREAK=occupy
// (other views' windows not treated as shown), BREAK=beat (no heartbeat): the driver
// must then fail. Run exactly like run.sh does, with DRIVER=verify-views.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const BASE = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const STALE_MS = 90000;   // view-identity.js STALE_MS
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

const BREAKS = {
  gate: ['**/js/view-identity.js', [['if (!hosted) return null;', 'return null;']]],
  ungate: ['**/js/view-identity.js', [['if (!hosted) return null;', '']]],
  section: ['**/js/split-manager.js', [['new SplitPersistence(stateStore, viewSection(this.viewId))', "new SplitPersistence(stateStore, 'split')"]]],
  occupy: ['**/js/split-manager.js', [
    ['for (const id of this._otherViews.keys()) if (id !== own) set.add(id);', ''],
    ['if (!id || !this._otherViews.has(id)) return false;', 'return false;'],
  ]],
  beat: ['**/js/split-manager.js', [['if (step.beat) {', 'if (false) {']]],
};

// This driver checks the rule for views that CANNOT trade windows (another device's page
// from before the trade, feature viewSwap): every page here is told no view can trade, so a
// pick of another view's window keeps the focusView / notice behaviour. Trading itself is
// verify-view-swap.js.
const NO_SWAP = ['return view === null || !!sec[SWAPS_FIELD];', 'return false;'];

async function open(browser, { path = '', host = null, viewport = { width: 1200, height: 800 } } = {}) {
  const ctx = await browser.newContext({ viewport, httpCredentials: { username: 'wt', password: 'wt' } });
  const brk = BREAKS[process.env.BREAK];
  const cut = brk && brk[0] === '**/js/view-identity.js' ? [brk[0], [...brk[1], NO_SWAP]] : brk;
  await ctx.route('**/js/view-identity.js', async (route) => {
    const res = await route.fetch();
    let body = await res.text();
    const reps = cut && cut[0] === '**/js/view-identity.js' ? cut[1] : [NO_SWAP];
    for (const [a, b] of reps) {
      if (!body.includes(a)) console.log(`REWRITE did not apply: ${a}`);
      body = body.replace(a, b);
    }
    await route.fulfill({ response: res, body });
  });
  if (cut && cut[0] !== '**/js/view-identity.js') {
    await ctx.route(cut[0], async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of cut[1]) {
        if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a}`);
        body = body.replace(a, b);
      }
      await route.fulfill({ response: res, body });
    });
  }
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
    id: m.viewId ?? null,
    n: m.units.length,
    wins: m.units.map((u) => u._targetWindowId || u.layout?.activeWindowId || null),
    sessions: m.units.map((u) => m.logicalSession(u)),
    session0: m.units[0].sessionName,
    focused: m.focusedUnit?.layout?.activeWindowId || null,
  };
});
const msgs = (p) => p.evaluate(() => window.__hostMsgs || []);
const blob = (p) => p.evaluate(() => window.splitManager._split.store.state);
async function until(fn, pred, ms = 8000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await fn();
    if (pred(v)) return { ok: true, v };
    await sleep(250);
  }
  return { ok: false, v };
}
const tmuxSessions = () => {
  try { return execFileSync('tmux', ['-S', SOCK, 'list-sessions', '-F', '#{session_name}']).toString().trim().split('\n'); }
  catch { return []; }
};
// A window on the server that no page shows (the directory every layout carries).
const freeWindow = (p, avoid, session = null) => p.evaluate(({ avoid, session }) => {
  const m = window.splitManager;
  const all = m.units[0].layout.allWindows || [];
  // …nor one this page still believes another view shows (its copy of the store may be
  // a push behind a switch just made elsewhere).
  const w = all.find((x) => !avoid.includes(x.id) && !m.inOtherView(x.id) && (!session || x.session === session));
  return w ? { id: w.id, session: w.session } : null;
}, { avoid, session });
const go = (p, w) => p.evaluate((w) => window.splitManager.goToWindow(w.id, w.session), w);
const notice = (p) => p.evaluate(() => document.querySelector('tmuxtogo-toolbar')?.notice || '');

async function main() {
  const browser = await chromium.launch();
  const A = await open(browser, { host: { focusView: true } });
  await sleep(1500);
  const B = await open(browser, { path: '?view=b2', host: { focusView: true } });
  const C = await open(browser, { path: '?view=c3', viewport: { width: 1000, height: 700 } });
  await sleep(3000);

  // --- identity -----------------------------------------------------------------
  const helloA = (await msgs(A.page)).find((m) => m.type === 'hello');
  const helloB = (await msgs(B.page)).find((m) => m.type === 'hello');
  check('A (first app window) says hello with view null and the feature views',
    !!helloA && helloA.view === null && helloA.features.includes('views'), JSON.stringify(helloA && { view: helloA.view, f: helloA.features }));
  check("B says hello with view 'b2'", !!helloB && helloB.view === 'b2' && helloB.features.includes('views'), JSON.stringify(helloB && helloB.view));
  let a = await view(A.page), b = await view(B.page), c = await view(C.page);
  check('C (plain browser) ignores ?view=: the primary view on the shared base',
    c.id === null && c.session0 === '' && !(await C.page.evaluate(() => !!window.tmuxToGoHost)), JSON.stringify(c));
  check('B\'s primary is on its own grouped session web-v-b2', b.session0 === 'web-v-b2' && tmuxSessions().includes('web-v-b2'),
    `${b.session0} / ${tmuxSessions().join(',')}`);
  check('B starts on a window A does not show', !!b.wins[0] && b.wins[0] !== a.wins[0], `A ${a.wins} B ${b.wins}`);
  check('A and C show the same window (in sync as today)', a.wins[0] === c.wins[0], `A ${a.wins} C ${c.wins}`);

  // --- independent window switching ----------------------------------------------
  const wA = await freeWindow(A.page, [a.wins[0], b.wins[0]], 'dev');
  await go(A.page, wA);
  let r = await until(() => view(C.page), (v) => v.wins[0] === wA.id);
  b = await view(B.page);
  check('a window switch in A moves C', r.ok, JSON.stringify(r.v.wins));
  check('…and does not move B', b.wins[0] !== wA.id && b.wins[0] === (await view(B.page)).wins[0], `B ${b.wins}`);
  const bBefore = b.wins[0];
  a = await view(A.page);
  await until(() => B.page.evaluate((id) => window.splitManager.inOtherView(id), a.wins[0]), (v) => v === true);
  const wB = await freeWindow(B.page, [a.wins[0], bBefore]);
  await go(B.page, wB);
  r = await until(() => view(B.page), (v) => v.wins[0] === wB.id);
  await sleep(1500);
  a = await view(A.page); c = await view(C.page);
  check('a window switch in B moves B', r.ok, JSON.stringify(r.v.wins));
  check('…and neither A nor C', a.wins[0] === wA.id && c.wins[0] === wA.id, `A ${a.wins} C ${c.wins}`);

  // --- independent splits ----------------------------------------------------------
  await B.page.evaluate(() => window.splitManager.splitAdd());
  r = await until(() => view(B.page), (v) => v.n === 2 && !!v.wins[1]);
  await sleep(2000);
  a = await view(A.page); c = await view(C.page);
  let st = await blob(A.page);
  check('a split added in B is in B', r.ok, JSON.stringify(r.v));
  check('…and not in A or C', a.n === 1 && c.n === 1, `A ${a.n} C ${c.n}`);
  check("…written to B's own section split@b2, not the shared one",
    (st['split@b2']?.regions || []).length === 1 && (st.split?.regions || []).length === 0,
    JSON.stringify({ b2: st['split@b2'], split: st.split }));
  const bSplit = (await view(B.page)).wins;
  check('B\'s split region did not take a window A shows', !bSplit.includes(a.wins[0]), `A ${a.wins} B ${bSplit}`);
  await A.page.evaluate(() => window.splitManager.splitAdd());
  // A is hosted (profile iphone-default), C a plain browser (desktop-default): since the view
  // profiles (18573b3) each platform keeps its own UI state, so A's split is NOT in C.
  await sleep(2500);
  const cAfter = await view(C.page);
  b = await view(B.page);
  a = await view(A.page);
  check("A's split is not in C: a plain browser is another view profile (desktop vs iphone)", a.n === 2 && cAfter.n === 1, `A ${a.n} C ${cAfter.n}`);
  check("…and not in B, whose own split is as it was", b.n === 2 && JSON.stringify(b.wins) === JSON.stringify(bSplit), `B ${b.wins} was ${bSplit}`);
  check("A's new split region avoided B's windows", !a.wins.slice(1).some((w) => bSplit.includes(w)), `A ${a.wins} B ${bSplit}`);

  // --- shared things -------------------------------------------------------------
  r = await until(() => A.page.evaluate(() => window.splitManager.recentItems.map((e) => e.id)), (ids) => ids.includes(wB.id));
  check('recents: a window visited in B is in A\'s recents (shared)', r.ok, JSON.stringify(r.v));
  const sort0 = await A.page.evaluate(() => window.splitManager._split.store.section('expose').sort || 'session');
  const sort1 = sort0 === 'recent' ? 'session' : 'recent';
  const setOk = await B.page.evaluate((v) => window.tmuxToGoHost.command('setSetting', { id: 'expose.sort', value: v }), sort1);
  r = await until(() => A.page.evaluate(() => window.splitManager._split.store.section('expose').sort), (v) => v === sort1);
  check('settings: a setting changed in B is in A (shared)', setOk && r.ok, `${sort0} -> ${r.v}`);

  // --- one window, one view ------------------------------------------------------
  a = await view(A.page); b = await view(B.page);
  const n0 = (await msgs(B.page)).length;
  await B.page.evaluate(() => window.splitManager.focus(window.splitManager.units[0]));
  await go(B.page, { id: a.wins[0], session: a.sessions[0] });
  await sleep(1500);
  let b2 = await view(B.page);
  let sent = (await msgs(B.page)).slice(n0).filter((m) => m.type === 'focusView');
  check('picking in B a window A shows does not show it in B', JSON.stringify(b2.wins) === JSON.stringify(b.wins), `B ${b.wins} -> ${b2.wins}`);
  check("…and posts focusView { view: null, window } to B's host",
    sent.length === 1 && sent[0].view === null && sent[0].window === a.wins[0], JSON.stringify(sent));
  await B.page.evaluate(() => window.tmuxToGoHost.setProfile({}));
  const n1 = (await msgs(B.page)).length;
  await go(B.page, { id: a.wins[0], session: a.sessions[0] });
  await sleep(800);
  b2 = await view(B.page);
  sent = (await msgs(B.page)).slice(n1).filter((m) => m.type === 'focusView');
  const nB = await notice(B.page);
  check('without the host\'s focusView: refused with the notice, nothing posted',
    JSON.stringify(b2.wins) === JSON.stringify(b.wins) && sent.length === 0 && /shown in another view/i.test(nB), `notice "${nB}" sent ${sent.length}`);
  await B.page.evaluate(() => window.tmuxToGoHost.setProfile({ focusView: true }));
  const nA0 = (await msgs(A.page)).length;
  await A.page.evaluate(() => window.splitManager.focus(window.splitManager.units[0]));
  await go(A.page, { id: b.wins[0], session: b.sessions[0] });
  await sleep(1500);
  const a2 = await view(A.page);
  sent = (await msgs(A.page)).slice(nA0).filter((m) => m.type === 'focusView');
  check("picking in A a window B shows: A unchanged, focusView { view: 'b2' } posted",
    JSON.stringify(a2.wins) === JSON.stringify(a.wins) && sent.length === 1 && sent[0].view === 'b2' && sent[0].window === b.wins[0],
    `A ${a.wins} -> ${a2.wins}; ${JSON.stringify(sent)}`);
  const cBefore = await view(C.page);
  const cWas = cBefore.focused;
  await go(C.page, { id: b.wins[0], session: b.sessions[0] });
  c = (await until(() => view(C.page), (v) => v.wins.includes(b.wins[0]), 5000)).v;
  const nC = await notice(C.page);
  // A plain browser is the desktop: never refused a window an app window shows (the rule
  // binds only one app instance's windows; verify-primary-views.js).
  check('C (no host) picking B\'s window: shown, no notice', c.wins.includes(b.wins[0]) && !/shown in another view/i.test(nC), `C ${c.wins} "${nC}"`);
  // …and back where it was (A follows: in sync), so the counts below are as before.
  await go(C.page, { id: cWas, session: cBefore.sessions[0] });
  await until(() => view(A.page), (v) => JSON.stringify(v.wins) === JSON.stringify(cBefore.wins), 5000);
  await sleep(2500);

  // --- marks and counts ----------------------------------------------------------
  const marks = await A.page.evaluate((ids) => {
    const m = window.splitManager;
    return { sidebar: ids.filter((id) => (m.sidebar.elsewhereWindows || []).includes(id)), other: ids.filter((id) => m.inOtherView(id)) };
  }, b.wins);
  check("A's sidebar marks B's windows as elsewhere", marks.sidebar.length === b.wins.length && marks.other.length === b.wins.length, JSON.stringify(marks));
  await A.page.evaluate(() => window.splitManager.expose?.openOverlay?.());
  r = await until(() => A.page.evaluate((id) => {
    const ex = window.splitManager.expose;
    const t = [...(ex.renderRoot || ex.shadowRoot).querySelectorAll('.tile')].find((x) => (x.dataset.key || '').split(' ').pop() === id);
    return t ? t.classList.contains('elsewhere') : null;
  }, b.wins[0]), (v) => v === true);
  check("A's Exposé marks B's window (the dotted elsewhere look)", r.ok, String(r.v));
  await A.page.evaluate(() => window.splitManager.expose?.closeOverlay?.());
  const stB = (await msgs(B.page)).filter((m) => m.type === 'state' || m.type === 'hello').at(-1)?.state?.views;
  check('state.views counts the windows (total, free, views)',
    !!stB && stB.view === 'b2' && stB.windows >= 9 && stB.free === stB.windows - 4 && stB.views === 2, JSON.stringify(stB));

  // --- reload of B ---------------------------------------------------------------
  b = await view(B.page);
  await B.page.reload();
  await B.page.waitForFunction(() => window.splitManager?.units?.[0]?.layout?.activeWindowId, null, { timeout: 15000 });
  r = await until(() => view(B.page), (v) => v.n === b.n && JSON.stringify(v.wins) === JSON.stringify(b.wins), 12000);
  check('a reload of B comes back to the same windows', r.ok, `was ${b.wins} now ${r.v.wins}`);
  a = await view(A.page);
  check('…and A did not move', JSON.stringify(a.wins) === JSON.stringify(a2.wins), `A ${a.wins}`);

  // --- heartbeat and pruning -----------------------------------------------------
  b = await view(B.page);
  console.log(`(waiting ${Math.round((STALE_MS + 10000) / 1000)} s with B open)`);
  const beatProbe = () => A.page.evaluate((ids) => {
    const m = window.splitManager;
    const s = m._viewBeats._seen.get('split@b2');
    const sec = m._split.store.state['split@b2'] || {};
    return { held: ids.filter((id) => m.inOtherView(id)).length, at: sec.at || 0, local: s?.local || 0, now: Date.now(), scope: sec.scope ?? null, away: sec.away ?? null, mine: m.viewScope, w: sec.primaryWindowId ?? null, ids, others: [...m._otherViews] };
  }, b.wins);
  // A reload of a hosted page lets go of its windows as the old page goes (pagehide,
  // feature viewAway) and claims them again after the new page's return check: wait for
  // that before timing the heartbeat.
  await until(beatProbe, (p) => p.held === b.wins.length, 15000);
  const gaps = [];
  for (const t0w = Date.now(); Date.now() - t0w < STALE_MS + 10000;) {
    const p = await beatProbe();
    if (p.held !== b.wins.length) {
      p.B = await B.page.evaluate(() => {
        const m = window.splitManager;
        const st = m._split.store;
        return { away: m._away, holding: m._viewReturn.holding, since: m._viewReturn.since, checked: m._viewReturn.checked, lastBeat: m._lastBeat || 0,
          connected: !!m.units.find((u) => u.primary)?.isConnected?.(), restoring: !!m._restoringSplit, restored: m._splitRestored, loaded: st.loadedOnce,
          own: st.state['split@b2'], dirty: st._dirty, pending: st._pending.length, sentRev: st._sentRev, rev: st.appliedRev, now: Date.now() };
      }).catch((e) => String(e));
      gaps.push(p);
    }
    await sleep(2000);
  }
  check('B open past the staleness time holds its windows the whole time (heartbeat)', gaps.length === 0, JSON.stringify(gaps.slice(0, 3)));
  const lastBeat = await beatProbe();
  await B.ctx.close();
  const closedAt = Date.now();
  if (process.env.VIEWS_TRACE) {
    for (let i = 0; i < 12; i++) { await sleep(5000); console.log('trace', Math.round((Date.now() - closedAt) / 1000), JSON.stringify(await beatProbe()), 'lastBeat', JSON.stringify(lastBeat)); }
  }
  const t0 = Date.now();
  r = await until(() => A.page.evaluate((ids) => ids.filter((id) => window.splitManager.inOtherView(id)), b.wins), (v) => v.length === 0, STALE_MS + 15000);
  check(`B closed frees its windows within the staleness time (${Math.round((Date.now() - t0) / 1000)} s)`, r.ok, JSON.stringify(r.v));
  r = await until(async () => tmuxSessions(), (s) => !s.includes('web-v-b2'), 5000);
  check('tmux reaped web-v-b2 when B closed', r.ok, r.v.join(','));
  st = await blob(A.page);
  check("B's section stays (retained for a returning view)", !!st['split@b2'], Object.keys(st).join(','));

  // --- every window shown elsewhere: the empty state -----------------------------
  // Leave only the windows A shows, then open a new view D: nothing is free.
  a = await view(A.page);
  const all = await A.page.evaluate(() => (window.splitManager.units[0].layout.allWindows || []).map((w) => w.id));
  for (const id of [...new Set(all)]) {
    if (!a.wins.includes(id)) { try { execFileSync('tmux', ['-S', SOCK, 'kill-window', '-t', id]); } catch { /* gone already */ } }
  }
  await sleep(1500);
  const D = await open(browser, { path: '?view=d4', host: { focusView: true } });
  r = await until(() => D.page.evaluate(() => !!window.splitManager.units[0].region.querySelector('.view-empty')), (v) => v, 8000);
  const d0 = await view(D.page);
  check('a new view with every window shown elsewhere shows the empty state', r.ok, `A ${a.wins} D ${d0.wins}`);
  await D.page.click('.view-empty-new');
  r = await until(() => view(D.page), (v) => !!v.wins[0] && !a.wins.includes(v.wins[0]), 8000);
  const gone = await D.page.evaluate(() => !window.splitManager.units[0].region.querySelector('.view-empty'));
  const a3 = await view(A.page);
  check('…whose New window button makes a window there, and the empty state goes',
    r.ok && gone && JSON.stringify(a3.wins) === JSON.stringify(a.wins), `D ${r.v.wins} A ${a3.wins} gone ${gone}`);

  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed${process.env.BREAK ? ` (BREAK=${process.env.BREAK})` : ''}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.log('FAIL  driver crashed:', e); process.exit(2); });

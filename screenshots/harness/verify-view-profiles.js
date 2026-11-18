// Verification driver: view profiles (subplan 01 of plan-webtmux-view-profiles.md).
//
// Four pages on one tmux server:
//   A, B  plain browsers, profile desktop-default          (they share one blob)
//   C     a hosted page (a stub native host, as verify-host-bridge.js makes one): iphone-default
//   D     a plain browser opened with ?viewProfile=work:   desktop-work
// C and D start from "a copy of A's profile": their localStorage names desktop-default as the
// seed, as picking a new name will (subplan 04). A's pins and recents bar exist before C and D
// ever load.
//
// Checks:
//   • B mirrors A (pins and recents), as two browsers always have;
//   • C's and D's first load show A's arrangement (seeded) and each writes it to its own option;
//   • a later pin in A reaches B and neither C nor D; a pin in C reaches none of the others;
//   • tmux holds @wt_state_desktop-default, @wt_state_iphone-default and @wt_state_desktop-work,
//     and @wt_state is byte-identical before and after;
//   • hello.viewProfile.key in C is iphone-default.
//
// BREAK=profile serves terminal-unit.js sending no Profile: every page then uses @wt_state and
// the driver must fail.
// Run exactly like run.sh does, with DRIVER=verify-view-profiles.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const { stateOption } = require('./state-option.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
const option = (name) => { try { return tmux('show-options', '-gqv', name).trim(); } catch (e) { return ''; } };
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// The stub native host: records what the page posts, as verify-host-bridge.js does.
const fakeHost = () => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { webtmuxHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
};
// "A new profile starts as a copy of the one it was created from": the seed the picker leaves.
const seedFromDefault = () => {
  try { localStorage.setItem('webtmux-view-profile-seed', 'desktop-default'); } catch (e) { /* none */ }
};

async function open(browser, { hosted = false, query = '', seeded = false } = {}) {
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: hosted ? { width: 402, height: 874 } : { width: 1400, height: 860 },
    ...(hosted ? { isMobile: true, hasTouch: true } : {}),
  });
  if (process.env.BREAK === 'profile') {
    const a = 'Profile: viewProfile.key, ProfileSeed: viewProfile.seed,';
    await ctx.route('**/js/terminal-unit.js', async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      await route.fulfill({ response: res, body: body.replace(a, '') });
    });
  }
  if (hosted) await ctx.addInitScript(fakeHost);
  if (seeded) await ctx.addInitScript(seedFromDefault);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + query, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors };
}

const mgr = (page, fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
// What a page holds: its profile key, the pinned window ids and its stored recents bar.
const held = (page) => page.evaluate(async () => {
  const { stateStore } = await import('/js/state-store.js');
  const { viewProfile } = await import('/js/view-profile.js');
  return {
    key: viewProfile.key,
    pins: [...window.splitManager.pip.allWindowIds()].sort().join(','),
    recents: JSON.stringify((stateStore.section('recentTabs').windows || []).map((w) => w.id || w.windowId || w)),
  };
});
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v.ok) return v; await sleep(250); }
  return v;
}
const same = (x, y) => x.pins === y.pins && x.recents === y.recents;
const stillFor = async (page, before, ms = 3500) => {
  await sleep(ms);
  const now = await held(page);
  return { ok: same(now, before), now };
};

(async () => {
  const browser = await chromium.launch();
  const pages = [];
  try {
    // The old shared option, holding something recognisable: A's first load seeds from it, and
    // nothing may rewrite it afterwards.
    tmux('set-option', '-g', '@wt_state', JSON.stringify({ v: 1, rev: 1, toolbar: { recentMax: 5 }, legacyMarker: 'old-shared-state' }));
    const oldBlob = option('@wt_state');
    const wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
    const [W0, W1, W2, W3] = wins;

    // A and B: plain, the same profile.
    const A = await open(browser); pages.push(A);
    const B = await open(browser); pages.push(B);
    await sleep(4500);
    check('the old @wt_state seeds the first use of desktop-default',
      await A.page.evaluate(async () => (await import('/js/state-store.js')).stateStore.get('legacyMarker') === 'old-shared-state'));
    check('A and B are desktop-default', (await held(A.page)).key === 'desktop-default' && (await held(B.page)).key === 'desktop-default');

    // Arrange A: recents from real visits, and two pins.
    await mgr(A.page, (m) => { for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id); m.setRecentsMax(5); });
    for (const id of [W3, W2, W1, W0]) { await mgr(A.page, (m, id) => m.goToWindow(id, 'dev'), id); await sleep(700); }
    await mgr(A.page, (m, a) => { m.pip.addWindow(a[0], {}); m.pip.addWindow(a[1], {}); }, [W1, W2]);
    await sleep(1500);
    const a0 = await held(A.page);
    check('A holds the arrangement (two pins, a recents bar)', a0.pins === [W1, W2].sort().join(',') && JSON.parse(a0.recents).length >= 3, JSON.stringify(a0));

    let r = await until(async () => { const b = await held(B.page); return { ok: same(a0, b), b }; });
    check('B mirrors A (pins and recents)', r.ok, JSON.stringify(r.b));

    // C and D start after the arrangement exists.
    const C = await open(browser, { hosted: true, seeded: true }); pages.push(C);
    const D = await open(browser, { query: '?viewProfile=work', seeded: true }); pages.push(D);
    await sleep(4500);
    const c0 = await held(C.page);
    const d0 = await held(D.page);
    check('C is iphone-default, D is desktop-work', c0.key === 'iphone-default' && d0.key === 'desktop-work', `${c0.key} ${d0.key}`);
    check("C's first load shows A's arrangement (seeded)", same(a0, c0), JSON.stringify({ a0, c0 }));
    check("D's first load shows A's arrangement (seeded)", same(a0, d0), JSON.stringify({ a0, d0 }));

    const hello = await C.page.evaluate(() => (window.__hostMsgs || []).find((m) => m.type === 'hello'));
    check('hello.viewProfile.key in C is iphone-default', hello && hello.viewProfile && hello.viewProfile.key === 'iphone-default', JSON.stringify(hello && hello.viewProfile));

    // tmux: one option per profile; the old shared one untouched.
    await sleep(1500);
    const optA = stateOption();
    const optC = stateOption({ hosted: true });
    const optD = stateOption({ name: 'work' });
    check('tmux holds @wt_state_desktop-default, @wt_state_iphone-default and @wt_state_desktop-work',
      optA === '@wt_state_desktop-default' && optC === '@wt_state_iphone-default' && optD === '@wt_state_desktop-work'
        && [optA, optC, optD].every((o) => { try { return !!JSON.parse(option(o)); } catch (e) { return false; } }),
      [optA, optC, optD].map((o) => `${o}=${option(o).length}B`).join(' '));

    // A later pin in A: B follows; C and D do not.
    await mgr(A.page, (m, id) => m.pip.addWindow(id, {}), W3);
    const a1 = await until(async () => { const a = await held(A.page); return { ok: a.pins !== a0.pins, a }; }, 3000);
    r = await until(async () => { const b = await held(B.page); return { ok: b.pins === a1.a.pins, b }; });
    check('a later pin in A reaches B', r.ok && a1.a.pins.split(',').includes(W3), JSON.stringify({ a: a1.a, b: r.b }));
    r = await stillFor(C.page, c0);
    check('…and does not reach C', r.ok, JSON.stringify(r.now));
    r = await stillFor(D.page, d0, 500);
    check('…and does not reach D', r.ok, JSON.stringify(r.now));

    // A pin in C: none of the others change.
    const aBefore = await held(A.page);
    const bBefore = await held(B.page);
    await mgr(C.page, (m, id) => m.pip.addWindow(id, {}), W0);
    const c1 = await until(async () => { const c = await held(C.page); return { ok: c.pins !== c0.pins, c }; }, 3000);
    check('a pin in C shows in C', c1.ok && c1.c.pins.split(',').includes(W0), JSON.stringify(c1.c));
    await sleep(3500);
    check('…and reaches none of A, B or D', same(await held(A.page), aBefore) && same(await held(B.page), bBefore) && same(await held(D.page), d0),
      JSON.stringify({ a: await held(A.page), b: await held(B.page), d: await held(D.page) }));

    // The persisted blobs agree with what the pages hold, and the old option never moved.
    const pinsOf = (o) => { try { return (JSON.parse(option(o)).pip.wins || []).map((w) => w.id || w.windowId || w).sort().join(','); } catch (e) { return 'unreadable'; } };
    check('tmux: desktop-default has A\'s three pins, iphone-default has C\'s, desktop-work has the first two',
      pinsOf(optA) === a1.a.pins && pinsOf(optC) === c1.c.pins && pinsOf(optD) === d0.pins,
      JSON.stringify({ a: pinsOf(optA), c: pinsOf(optC), d: pinsOf(optD) }));
    check('@wt_state is byte-identical before and after', option('@wt_state') === oldBlob, `${oldBlob.length} -> ${option('@wt_state').length} bytes`);
    check('no page errors', pages.every((p) => p.errors.length === 0), pages.map((p) => p.errors.join('|')).join(' / '));
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  for (const p of pages) await p.ctx.close().catch(() => {});
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();

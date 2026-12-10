// Verification driver for "the recents strip and the last-used order are the same
// in every browser, live".
//
// Two browsers on one tmux server, same width. Visiting windows in one, reordering
// or closing tabs in the other: the strip's entries + order (SplitManager.recentItems,
// the 'recentTabs' blob section), the tabs drawn, and the last-used order
// (captureCache.accessed, the 'recent' section — ⌃⌥L walk, Exposé "Last accessed")
// must agree without a reload.
//
// Run exactly like run.sh does, with DRIVER=verify-recents-sync.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const mgr = (page, fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const seen = (page) => mgr(page, (m) => {
  const acc = [...m.captureCache.accessed.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  const tb = document.querySelector('tmuxtogo-toolbar');
  return {
    strip: m.recentItems.map((e) => `${e.session || ''}:${e.id}`).join(' '),
    tabs: (tb.recent || []).map((e) => e.id).join(' '),
    mru: acc.slice(0, 6).join(' '),
  };
});
async function agree(a, b, keys, ms = 6000) {
  const t0 = Date.now();
  let sa, sb;
  while (Date.now() - t0 < ms) {
    sa = await seen(a); sb = await seen(b);
    if (keys.every((k) => sa[k] === sb[k])) return { ok: true, sa, sb };
    await sleep(250);
  }
  return { ok: false, sa, sb };
}
async function visit(page, id, session) {
  await mgr(page, async (m, a) => {
    m.goToWindow(a.id, a.session);
    for (let i = 0; i < 30 && m.focusedUnit?.layout?.activeWindowId !== a.id; i++) await new Promise((r) => setTimeout(r, 100));
  }, { id, session });
  await sleep(900);
}

async function main() {
  const browser = await chromium.launch();
  const open = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, httpCredentials: { username: 'wt', password: 'wt' } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
    await p.goto(URL, { waitUntil: 'domcontentloaded' });
    return p;
  };
  const A = await open();
  const B = await open();
  await sleep(4500);
  const wins = await mgr(A, (m) => {
    const seenIds = new Set();
    return (m._placements || []).filter((p) => !seenIds.has(p.id) && seenIds.add(p.id)).map((p) => ({ id: p.id, session: p.session }));
  });

  // A walks four windows.
  for (const w of wins.slice(1, 5)) await visit(A, w.id, w.session);
  let r = await agree(A, B, ['strip', 'mru']);
  check('windows visited in A: same strip (entries + order) in B', r.ok && r.sa.strip === r.sb.strip, JSON.stringify(r));
  check('…and the same last-used order', r.ok && r.sa.mru === r.sb.mru, JSON.stringify(r));
  r = await agree(A, B, ['tabs']);
  check('…and the same tabs drawn', r.ok, JSON.stringify(r));

  // B visits another window: A follows.
  await visit(B, wins[6].id, wins[6].session);
  r = await agree(A, B, ['strip', 'mru']);
  check('a window visited in B: strip + last-used order follow in A', r.ok, JSON.stringify(r));

  // B drags its last tab to the front.
  await mgr(B, (m) => { const e = m.recentItems[m.recentItems.length - 1]; m.reorderRecent(e, 0); });
  r = await agree(A, B, ['strip', 'tabs']);
  check('a tab reordered in B moves in A', r.ok, JSON.stringify(r));

  // A closes a tab (×).
  await mgr(A, (m) => m.removeRecent(m.recentItems[1]));
  r = await agree(A, B, ['strip', 'tabs', 'mru']);
  check('a tab closed in A leaves B (strip, tabs, last-used)', r.ok, JSON.stringify(r));

  // Both browsers sit on DIFFERENT windows for a while: neither may keep re-asserting
  // its own view over the other's (no churn, still agreeing).
  await visit(A, wins[2].id, wins[2].session);
  await visit(B, wins[3].id, wins[3].session);
  await sleep(4000);
  r = await agree(A, B, ['strip', 'tabs', 'mru'], 3000);
  check('two browsers resting on different windows still agree', r.ok, JSON.stringify(r));
  const s1 = await seen(A); await sleep(3000); const s2 = await seen(A);
  check('…and stay put (no back-and-forth)', JSON.stringify(s1) === JSON.stringify(s2), JSON.stringify({ s1, s2 }));

  // A collision: both browsers visit a NEW window at the same moment. Each writes
  // the whole strip (last writer wins), so one visit may be lost — this pins whether
  // both survive.
  // Two windows in DIFFERENT sessions: a tmux session has one current window, so two
  // browsers on one session cannot both be on different windows of it — the second
  // select-window wins for both, and the first visit never happens at all.
  const unvisited = wins.filter((w) => !s2.strip.split(' ').includes(`${w.session}:${w.id}`));
  const fresh = [];
  for (const w of unvisited) if (!fresh.some((f) => f.session === w.session) && fresh.length < 2) fresh.push(w);
  if (fresh.length >= 2) {
    await Promise.all([visit(A, fresh[0].id, fresh[0].session), visit(B, fresh[1].id, fresh[1].session)]);
    await sleep(2500);
    r = await agree(A, B, ['strip', 'mru']);
    const both = [fresh[0].id, fresh[1].id].every((id) => r.sa.strip.includes(':' + id));
    check('simultaneous visits in A and B: both browsers agree', r.ok, JSON.stringify(r));
    check('…and BOTH visited windows are in the strip', both, `want ${fresh[0].id} + ${fresh[1].id}; ${JSON.stringify(r.sa)}`);
    const bothMru = [fresh[0].id, fresh[1].id].every((id) => r.sa.mru.split(' ').slice(0, 2).includes(id));
    check('…and both lead the last-used order', bothMru, JSON.stringify(r.sa));
  } else check('unvisited windows in two sessions for the collision test', false, JSON.stringify(fresh));

  await browser.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });

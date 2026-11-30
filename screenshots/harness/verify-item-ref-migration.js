// Verification driver for item 106 phase 1: the page's stores are keyed by ITEM REFS
// (`kind:id`, resources/js/item-ref.js), migrated on read, behaviour-neutral.
//
// A window is stored as 'tmux:@3' everywhere the shared state names one; a blob written
// before (bare '@3') reads as the same window; entries of a kind this page does not know
// ('service:grafana': phase 3 knows the kind, but with no launcher answering it has no
// tab) are neither shown nor dropped. Covered stores: the recents strip
// ('recentTabs'), the last-used recency ('recent'), the preview / Pinned set ('pip') and
// the split view ('split').
//
//   A. A LEGACY blob (bare ids, plus service entries) is seeded into the page's state
//      option before the page opens. The page shows exactly that (strip, recency,
//      preview, both split regions), and after an edit the option holds item refs only,
//      with the service entries kept.
//   B. A blob written with REFS is seeded; a fresh page reads every store back as the
//      bare windows (strip order, recency, a preview corner, the primary region's window).
//
// Without the change, A's written ids stay bare and B's refs read as unknown windows:
// both fail.
//
// Run exactly like run.sh does, with DRIVER=verify-item-ref-migration.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const { stateOption } = require('./state-option.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const OPT = stateOption({ hosted: false });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const blob = () => { try { return JSON.parse(tmux('show-options', '-gqv', OPT).trim() || '{}'); } catch (e) { return {}; } };
const seed = (obj) => tmux('set-option', '-gq', OPT, JSON.stringify(obj));
const R = (id) => `tmux:${id}`;
const SVC = 'service:grafana';
const isRef = (v) => typeof v === 'string' && /^tmux:@\d+$/.test(v);

async function open(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, httpCredentials: { username: 'wt', password: 'wt' } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
  // Wait for the first layout push and the restores that follow it.
  for (let i = 0; i < 40; i++) {
    const ok = await mgr((m) => !!(m && m.units?.[0]?.layout && m._splitRestored)).catch(() => false);
    if (ok) break;
    await sleep(250);
  }
  await sleep(2500);
  return { ctx, page, mgr };
}

const seen = (mgr) => mgr((m) => ({
  recents: m.recentItems.map((e) => e.id),
  // The strip as drawn: a service entry stays in the durable list (phase 3 knows the kind)
  // but has no tab while no launcher answers (SplitManager._standingDown).
  tabs: m.visibleRecents().map((e) => e.id),
  pip: m.pip._wins.map((w) => `${w.windowId}@${w.slot}`),
  panes: m.units.map((u) => u._targetWindowId || u.layout?.activeWindowId || null),
  accessed: Object.fromEntries([...m.captureCache.accessed]),
}));

async function main() {
  const rows = tmux('list-windows', '-t', 'dev', '-F', '#{window_id} #{window_index}').trim().split('\n')
    .map((l) => { const [id, index] = l.split(' '); return { id, index: Number(index) }; });
  if (rows.length < 4) { console.log(`FAIL  need 4 windows in dev, have ${rows.length}`); process.exit(1); }
  const [w1, w2, w3, w4] = rows;
  const tab = (w, name) => ({ id: w.id, index: w.index, name, session: 'dev' });
  const svcTab = { id: SVC, kind: 'service', index: '◎', name: 'grafana', session: '' };
  const browser = await chromium.launch();

  // ---- A: a legacy blob ------------------------------------------------------------
  seed({
    v: 1, rev: 5000,
    recentTabs: { windows: [tab(w1, 'one'), tab(w2, 'two'), svcTab] },
    recent: { seq: 10, windows: [[w1.id, 9], [w2.id, 8], [SVC, 7]] },
    pip: { wins: [{ windowId: w3.id, session: 'dev', index: w3.index, name: 'three', slot: 'bar' }, { windowId: SVC, slot: 'bar' }] },
    split: { regions: [{ windowId: w2.id, session: 'dev' }], primaryWindowId: w1.id, primarySession: 'dev', tree: null },
  });
  let A = await open(browser);
  let s = await seen(A.mgr);
  check('A: the legacy strip reads as its windows, bare', s.recents.includes(w1.id) && s.recents.includes(w2.id), JSON.stringify(s.recents));
  check('A: no strip entry is a ref', s.recents.every((id) => !id.startsWith('tmux:')), JSON.stringify(s.recents));
  check('A: the service entry is kept but has no tab without a launcher', s.recents.includes(SVC) && !s.tabs.includes(SVC), JSON.stringify(s.tabs));
  check('A: the legacy preview set reads (the service entry is not shown)', JSON.stringify(s.pip) === JSON.stringify([`${w3.id}@bar`]), JSON.stringify(s.pip));
  check('A: both split regions restore their windows', s.panes.length === 2 && s.panes[0] === w1.id && s.panes[1] === w2.id, JSON.stringify(s.panes));
  check('A: the legacy recency reads', s.accessed[w1.id] >= 9 && s.accessed[w2.id] >= 8, JSON.stringify(s.accessed));

  // An edit to each store, so each is written: a window visited in the focused view
  // (strip, recency, split) and one added to the preview.
  await A.mgr((m, a) => m.goToWindow(a, 'dev'), w4.id);
  await sleep(800);
  await A.mgr((m, a) => m.pip.addWindow(a, {}), w2.id);
  await sleep(2500);
  const b = blob();
  const tabs = (b.recentTabs?.windows || []);
  const winTabs = tabs.filter((e) => !e.kind);
  check('A: the strip is written with item refs', winTabs.length >= 2 && winTabs.every((e) => isRef(e.id)), JSON.stringify(tabs.map((e) => e.id)));
  check('A: the strip keeps the service entry', tabs.some((e) => e.id === SVC && e.kind === 'service'), JSON.stringify(tabs.map((e) => e.id)));
  const rec = (b.recent?.windows || []).map((p) => p[0]);
  check('A: the recency is written keyed by item refs', rec.filter((k) => k !== SVC).length >= 2 && rec.filter((k) => k !== SVC).every(isRef), JSON.stringify(rec));
  check('A: the recency keeps the service entry', rec.includes(SVC), JSON.stringify(rec));
  const wins = (b.pip?.wins || []).map((w) => w.windowId);
  check('A: the preview set is written with item refs', wins.includes(R(w3.id)) && wins.includes(R(w2.id)) && wins.filter((k) => k !== SVC).every(isRef), JSON.stringify(wins));
  check('A: the preview set keeps the service entry', wins.includes(SVC), JSON.stringify(wins));
  const sp = b.split || {};
  const spIds = [sp.primaryWindowId, ...(sp.regions || []).map((r) => r.windowId)];
  check('A: the split view is written with item refs', spIds.length === 2 && spIds.every(isRef) && spIds.includes(R(w4.id)), JSON.stringify(spIds));
  s = await seen(A.mgr);
  check('A: the page still names its windows bare', [...s.recents, ...s.panes, ...Object.keys(s.accessed)].every((id) => !String(id).startsWith('tmux:')), JSON.stringify(s));
  const rev = Number(b.rev) || 0;
  await A.ctx.close();
  await sleep(1000);

  // ---- B: a blob written with refs ------------------------------------------------
  seed({
    v: 1, rev: Math.max(rev, 5000) + 1000,
    recentTabs: { windows: [{ ...tab(w2, 'two'), id: R(w2.id) }, svcTab, { ...tab(w1, 'one'), id: R(w1.id) }] },
    recent: { seq: 30, windows: [[R(w2.id), 29], [R(w1.id), 28], [SVC, 27]] },
    pip: { wins: [{ windowId: R(w4.id), session: 'dev', index: w4.index, name: 'four', slot: 'tr' }] },
    split: { regions: [], primaryWindowId: R(w3.id), primarySession: 'dev', tree: null },
  });
  const B = await open(browser);
  s = await seen(B.mgr);
  const strip = s.recents.filter((id) => id === w1.id || id === w2.id);
  check('B: the ref strip reads back as its windows, in order', JSON.stringify(strip) === JSON.stringify([w2.id, w1.id]), JSON.stringify(s.recents));
  check('B: no strip entry is a ref', s.recents.every((id) => !id.startsWith('tmux:')), JSON.stringify(s.recents));
  check('B: the service entry is kept but has no tab without a launcher', s.recents.includes(SVC) && !s.tabs.includes(SVC), JSON.stringify(s.tabs));
  check('B: the ref preview set reads (a corner)', JSON.stringify(s.pip) === JSON.stringify([`${w4.id}@tr`]), JSON.stringify(s.pip));
  check('B: the primary region restores its ref window', s.panes.length === 1 && s.panes[0] === w3.id, JSON.stringify(s.panes));
  check('B: the ref recency reads', s.accessed[w2.id] >= 29 && s.accessed[w1.id] >= 28 && !(R(w2.id) in s.accessed), JSON.stringify(s.accessed));

  // Leave nothing behind for the next driver.
  await B.mgr((m) => { for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await sleep(1000);
  await browser.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });

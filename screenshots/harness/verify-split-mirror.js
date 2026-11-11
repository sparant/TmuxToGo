// Verification driver for LIVE split mirroring between two browsers on the same
// tmux server — a desktop-sized one (A) and a phone-sized one (B). Each change is
// made in one browser and checked in the other WITHOUT a reload: a new view, a
// view moved to another window, a closed view, made from either side. Sizes are
// per-browser and must not travel. And the shared blob must settle — two browsers
// re-applying each other's writes forever would show up as a rev that keeps
// climbing.
//
// Run exactly like run.sh does, with DRIVER=verify-split-mirror.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const view = (p) => p.evaluate(() => {
  const m = window.splitManager;
  return {
    n: m.units.length,
    wins: m.units.map((u) => u.layout?.activeWindowId || null),
  };
});
const rev = (p) => p.evaluate(() => window.splitManager._split.store.appliedRev);

// Wait until `pred(view)` holds in page p, up to `ms`.
async function until(p, pred, ms = 6000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await view(p);
    if (pred(v)) return { ok: true, v };
    await sleep(200);
  }
  return { ok: false, v };
}

async function main() {
  const browser = await chromium.launch();
  const mk = async (w, h, extra = {}) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h },
      httpCredentials: { username: 'wt', password: 'wt' }, ...extra });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
    await p.goto(URL); await sleep(4000);
    return p;
  };
  const A = await mk(1600, 900);
  const B = await mk(390, 664, { isMobile: true, hasTouch: true });

  // 1. A splits; B follows without a reload.
  await A.evaluate(() => window.splitManager.splitAdd());
  await sleep(1500);
  const a1 = await view(A);
  let r = await until(B, (v) => v.n === a1.n && v.wins[1] === a1.wins[1]);
  check('a split made on the desktop appears on the phone', r.ok, `A ${JSON.stringify(a1)} B ${JSON.stringify(r.v)}`);

  // 2. A moves its second view to another window; B's second view follows.
  const target = await A.evaluate(() => {
    const m = window.splitManager;
    const used = new Set(m.units.map((u) => u.layout?.activeWindowId));
    const w = m.units[1].layout.windows.find((x) => !used.has(x.id));
    m.goToWindowIn(m.units[1], w.id, m.logicalSession(m.units[1]));
    return w.id;
  });
  r = await until(B, (v) => v.wins[1] === target);
  check('a window switch in a desktop view is mirrored in the phone view', r.ok, `want ${target}, B ${JSON.stringify(r.v)}`);

  // 3. Sizes are per-browser: A drags its split to 30/70; B's proportions stay.
  const bSizes0 = await B.evaluate(() => JSON.stringify(window.splitManager.tree.sizes || null));
  await A.evaluate(() => {
    const m = window.splitManager;
    if (m.tree && Array.isArray(m.tree.kids)) { m.tree = { ...m.tree, sizes: [0.3, 0.7] }; m._renderLayout(); m._persistSizes(); }
  });
  await sleep(2000);
  const bSizes1 = await B.evaluate(() => JSON.stringify(window.splitManager.tree.sizes || null));
  check("the desktop's split sizes do not move the phone's", bSizes0 === bSizes1, `${bSizes0} -> ${bSizes1}`);

  // 4. B (the phone) splits again; A follows — mirroring runs both ways.
  await B.evaluate(() => window.splitManager.splitAdd());
  await sleep(1500);
  const b4 = await view(B);
  r = await until(A, (v) => v.n === b4.n && v.n === 3);
  check('a split made on the phone appears on the desktop', r.ok, `B ${JSON.stringify(b4)} A ${JSON.stringify(r.v)}`);

  // 5. Settled: no write ping-pong once both show the same thing.
  await sleep(2500);
  const revA0 = await rev(A);
  await sleep(4000);
  const revA1 = await rev(A);
  check('the shared copy settles (no back-and-forth writes)', revA1 === revA0, `rev ${revA0} -> ${revA1}`);
  const [fa, fb] = [await view(A), await view(B)];
  check('both browsers end on the same views', JSON.stringify(fa) === JSON.stringify(fb), `A ${JSON.stringify(fa)} B ${JSON.stringify(fb)}`);

  // 6. A closes back to one view; B follows.
  await A.evaluate(() => { const m = window.splitManager; while (m.units.length > 1) m.closeView(m.units[m.units.length - 1]); });
  r = await until(B, (v) => v.n === 1);
  check('closing views on the desktop closes them on the phone', r.ok, JSON.stringify(r.v));

  await browser.close();
  const bad = results.filter((x) => !x.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

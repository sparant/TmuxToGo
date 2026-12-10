// Verification driver for "the preview is the same in every browser, live".
//
// The preview's window set, each window's placement (bar / corner), the bar order
// and the hidden flag ride the shared @ttg_state blob (section 'pip'). Two browsers
// open on the same tmux server must agree WITHOUT a reload: a change made in one
// shows up in the other within a few layout pushes.
//
// Run exactly like run.sh does, with DRIVER=verify-pip-sync.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const mgr = (page, fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
// What a browser's preview is drawing: [id@slot, ...] in order, plus hidden.
const seen = (page) => mgr(page, (m) => {
  const rr = m.pip.shadowRoot;
  const tiles = [...rr.querySelectorAll('.ptile')].map((t) => {
    const box = t.closest('.pipbox');
    return `${t.dataset.window}@${box ? box.getAttribute('corner') : 'bar'}`;
  });
  return { set: m.pip._wins.map((w) => `${w.windowId}@${w.slot}`).join(' '), tiles: tiles.join(' '), hidden: m.pip.hidden };
});
async function agree(a, b, ms = 5000) {
  const t0 = Date.now();
  let sa, sb;
  while (Date.now() - t0 < ms) {
    sa = await seen(a); sb = await seen(b);
    if (sa.set === sb.set && sa.hidden === sb.hidden) return { ok: true, sa, sb };
    await sleep(250);
  }
  return { ok: false, sa, sb };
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

  const ids = await mgr(A, (m) => (m._placements || []).map((p) => p.id).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3));
  const [w1, w2, w3] = ids;

  // Start empty in A and let B catch up (or not).
  await mgr(A, (m) => { for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); m.pip.setHidden(false); });
  await sleep(1500);

  await mgr(A, (m, a) => { m.pip.addWindow(a[0], {}); m.pip.addWindow(a[1], {}); }, [w1, w2]);
  let r = await agree(A, B);
  check('a window added in A appears in B', r.ok, JSON.stringify(r));

  await mgr(B, (m, id) => m.pip.setSlot(id, 'tl'), w2);
  r = await agree(A, B);
  check('a window pinned to a corner in B moves in A', r.ok, JSON.stringify(r));

  await mgr(A, (m, id) => m.pip.addWindow(id, {}), w3);
  await sleep(300);
  await mgr(A, (m, id) => { m.pip.setSlot(id, 'bar'); }, w2);
  r = await agree(A, B);
  check('bar order and placement agree after more edits', r.ok, JSON.stringify(r));

  await mgr(B, (m) => m.pip.setHidden(true));
  r = await agree(A, B);
  check('hiding the preview in B hides it in A', r.ok && r.sa.hidden, JSON.stringify(r));
  await mgr(A, (m) => m.pip.setHidden(false));
  r = await agree(A, B);
  check('showing it in A shows it in B', r.ok && !r.sb.hidden, JSON.stringify(r));

  await mgr(B, (m, id) => m.pip.removeWindow(id), w1);
  r = await agree(A, B);
  check('a window removed in B leaves A', r.ok && !r.sa.set.includes(`${w1}@`), JSON.stringify(r));
  const ta = await seen(A);
  check("A's drawn tiles match its set", ta.tiles.split(' ').sort().join(' ') === ta.set.split(' ').sort().join(' '), JSON.stringify(ta));

  // Leave it empty for the next driver.
  await mgr(A, (m) => { for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id); });
  await sleep(1000);
  await browser.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });

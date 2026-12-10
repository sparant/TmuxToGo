// Verification driver for worklist item 231: captures get a bounded ring like the clipboard.
//
//   1. The server sends the captures' ring on the layout (ring.capSize, default 10) and
//      the Captures kept setting changes the tmux option @ttg_cap_size.
//   2. With the limit at 2, three captures of three windows viewed in turn (A, B, C):
//      the capture of the least recently used window (A) is dropped by the server, the
//      page's list follows; the two others stay.
//   3. The order is the windows' last use, not capture time: view A again and capture it —
//      B's capture (B now least recent) goes; a preview of a window is no use of it.
//   4. A pin (the row's Pin control) is kept in @ttg_cap_pins, the row shows Pinned, and a
//      pinned capture neither drops nor counts.
//   5. Lowering the limit prunes at once (to 1 unpinned + the pinned one).
//
// Run exactly like run.sh does, with DRIVER=verify-capture-ring.js. Fails on a build
// without item 231 (no ring.capSize, no pruning: captures pile up).
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });
const opt = (name) => { try { return tmux('show-options', '-sqv', name).trim(); } catch (e) { return ''; } };

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    try { v = await fn(); } catch (e) { v = null; }
    if (v) return v;
    await sleep(250);
  }
  return v;
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 240000).unref();

const mgr = (page, fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const capBuffers = () => tmux('list-buffers', '-F', '#{buffer_name}').split('\n').filter((l) => l.startsWith('tmuxtogo-cap-'));
const capsOf = (winId) => capBuffers().filter((n) => n.startsWith(`tmuxtogo-cap-w${winId.slice(1)}-`));

async function main() {
  // Start clean: no captures, no ring options left by another driver.
  for (const n of capBuffers()) tmux('delete-buffer', '-b', n);
  for (const o of ['@ttg_cap_size', '@ttg_cap_pins']) { try { tmux('set-option', '-su', o); } catch (e) { /* unset */ } }
  // Three plain shell windows in the scratch session.
  const wins = [];
  for (const name of ['ringa', 'ringb', 'ringc']) {
    wins.push(tmux('new-window', '-d', '-P', '-F', '#{window_id}', '-t', 'scratch:', '-n', name).trim());
  }
  const [A, B, C] = wins;

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, httpCredentials: { username: 'wt', password: 'wt' } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await until(() => mgr(page, (m) => m.focusedUnit?.layout?.activeWindowId), 15000);
  await sleep(1500);

  // ---- 1. the ring rides the layout; the setting reaches tmux ------------------------
  const ring = await until(() => mgr(page, (m) => m.focusedUnit?.layout?.ring?.capSize ?? null));
  check('the layout carries the captures\' ring (capSize 10 by default)', ring === 10, String(ring));
  const ready = await until(() => mgr(page, (m) => !!m.capRing));
  check('the page holds the ring state', !!ready);
  await mgr(page, (m) => m.setCaptureLimit(2));
  const sized = await until(() => opt('@ttg_cap_size') === '2');
  check('Captures kept = 2 is the tmux option @ttg_cap_size', !!sized, opt('@ttg_cap_size'));
  await until(() => mgr(page, (m) => m.capRing?.size === 2));

  const view = async (id) => {
    await mgr(page, (m, w) => m.goToWindow(w, 'scratch'), id);
    await until(() => mgr(page, (m, w) => m.focusedUnit?.layout?.activeWindowId === w, id));
    await sleep(800);
  };
  const capture = async (id) => {
    const before = capsOf(id).length;
    await mgr(page, (m) => m.captureHere());
    await until(() => capsOf(id).length > before);
    await sleep(1200);   // the prune and the layout push that follows it
  };
  const listed = () => mgr(page, (m) => (m.sidebar?.captures || []).map((c) => ({ id: c.id, w: c.windowId, pinned: c.pinned })));

  // ---- 2. three windows, limit 2: the least recently used window's capture goes ------
  for (const w of [A, B, C]) { await view(w); await capture(w); }
  let left = await until(() => (capBuffers().length === 2 ? capBuffers() : null));
  check('with the limit at 2, a third capture drops one', !!left, JSON.stringify(capBuffers()));
  check('…the capture of the least recently used window (A)', capsOf(A).length === 0 && capsOf(B).length === 1 && capsOf(C).length === 1,
    JSON.stringify({ A: capsOf(A), B: capsOf(B), C: capsOf(C) }));
  const l2 = await until(async () => { const l = await listed(); return l.length === 2 ? l : null; });
  check('the page\'s Captures list follows (2 rows)', !!l2, JSON.stringify(await listed()));

  // ---- 3. order by the windows' last use, not capture time ---------------------------
  await view(A);
  await capture(A);   // A is now the most recent window: B (least recent) goes
  check('viewing A and capturing it drops B\'s capture (B least recently used)', capsOf(B).length === 0 && capsOf(A).length === 1 && capsOf(C).length === 1,
    JSON.stringify({ A: capsOf(A), B: capsOf(B), C: capsOf(C) }));
  // A preview (a hover of C) is no use of C. Now A > C > B; preview C, then view and
  // capture B: one of A, C must go, and it is C (a preview that counted would drop A).
  await mgr(page, (m, w) => m.previewItem({ kind: 'window', id: w, session: 'scratch', name: 'ringc' }, { immediate: true }), C);
  await sleep(700);
  await mgr(page, (m) => { m.leaveItem(); m.endItemPreview?.(); });
  await sleep(700);
  await view(B); await capture(B);
  check('a preview of C is not a use: capturing B drops C\'s, not A\'s', capsOf(C).length === 0 && capsOf(A).length === 1 && capsOf(B).length === 1,
    JSON.stringify({ A: capsOf(A), B: capsOf(B), C: capsOf(C) }));

  // ---- 4. a pin: kept in tmux, shown on the row, never dropped, not counted ----------
  await until(async () => (await listed()).length === 2);
  const oldest = capsOf(A)[0];
  const pinKey = await mgr(page, (m, n) => { const r = m.captures.find((x) => x.bufferName === n); return r ? `cap:${r.id}` : ''; }, oldest);
  const clicked = await page.evaluate((key) => {
    const el = window.splitManager.sidebar.shadowRoot.querySelector(`.cpin[data-cap-pin="${key}"]`);
    if (!el) return false;
    el.click();
    return true;
  }, pinKey);
  check('each capture row has a Pin control', clicked, pinKey);
  const pinned = await until(() => opt('@ttg_cap_pins') === oldest);
  check('…a pin is the tmux option @ttg_cap_pins', !!pinned, opt('@ttg_cap_pins'));
  const shown = await until(() => page.evaluate((key) => {
    const el = window.splitManager.sidebar.shadowRoot.querySelector(`.cpin[data-cap-pin="${key}"]`);
    return el && el.classList.contains('on') && el.textContent.trim() === 'Pinned';
  }, pinKey));
  check('…and the row shows Pinned', !!shown);
  await view(C); await capture(C);   // unpinned: B, C — within the limit
  check('pinned + 2 unpinned: nothing drops (a pin does not count)', capBuffers().length === 3, JSON.stringify(capBuffers()));
  await view(A); await capture(A);   // unpinned: B, C, A2 — B (least recent) goes, never the pin
  check('over the limit the least recent unpinned goes, never the pinned', capBuffers().includes(oldest) && capsOf(B).length === 0
    && capsOf(C).length === 1 && capsOf(A).length === 2, JSON.stringify(capBuffers()));

  // ---- 5. lowering the limit prunes at once ------------------------------------------
  await mgr(page, (m) => m.setCaptureLimit(1));
  const one = await until(() => (capBuffers().length === 2 ? capBuffers() : null));
  check('Captures kept = 1 prunes at once to the pinned one and the most recent window\'s', !!one && one.includes(oldest) && capsOf(A).length === 2 && capsOf(C).length === 0,
    JSON.stringify(capBuffers()));
  await page.screenshot({ path: '/src/screenshots/out/capture-ring.png' }).catch(() => {});

  // Leave the server as other drivers expect it.
  for (const n of capBuffers()) tmux('delete-buffer', '-b', n);
  for (const o of ['@ttg_cap_size', '@ttg_cap_pins']) { try { tmux('set-option', '-su', o); } catch (e) { /* unset */ } }
  for (const w of wins) { try { tmux('kill-window', '-t', w); } catch (e) { /* gone */ } }
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log('FAIL  driver error:', e.stack || e); process.exit(2); });

// Verification driver for "a window that closes leaves the preview".
//
// When a tmux window closes, its preview — a tile in the docked bar or a corner PiP
// box — is removed, not left behind dimmed and tagged "window closed". The shared
// @ttg_state blob drops it too, so a reload (or another browser) doesn't bring it back.
// Windows that are still open stay put.
//
// Run exactly like run.sh does, with DRIVER=verify-pip-drop-closed.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', '/tmp/wt.sock', ...a], { encoding: 'utf8' }).trim();

let page;
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const view = () => mgr((m) => {
  const rr = m.pip.shadowRoot;
  return {
    wins: m.pip._wins.map((w) => w.windowId),
    tiles: [...rr.querySelectorAll('.ptile')].map((t) => t.dataset.window),
    staleTags: rr.querySelectorAll('.stale-tag').length,
  };
});

async function waitFor(pred, ms = 6000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await view(); if (pred(v)) return v; await sleep(200); }
  return v;
}

async function main() {
  // Three throwaway windows in session dev: one for the bar, one for a corner, one that
  // stays open as the control.
  const mk = (n) => tmux('new-window', '-d', '-t', 'dev', '-n', n, '-P', '-F', '#{window_id}', 'sleep 3600');
  const barId = mk('gone-bar');
  const cornerId = mk('gone-corner');
  const keepId = mk('keep');

  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  await mgr((m, ids) => {
    for (const id of [...m.pip.windowIds()]) m.pip.removeWindow(id);
    m.pip.setHidden(false);
    m.pip.setEdge('bottom');
    m.pip.addWindow(ids.barId, { session: 'dev', name: 'gone-bar' });
    m.pip.addWindow(ids.keepId, { session: 'dev', name: 'keep' });
    m.pip.addWindow(ids.cornerId, { session: 'dev', name: 'gone-corner' }, 'tr');
  }, { barId, cornerId, keepId });
  let v = await waitFor((x) => x.tiles.length === 3);
  check('three tiles up (2 bar, 1 corner)', v.tiles.length === 3, JSON.stringify(v.tiles));

  tmux('kill-window', '-t', barId);
  v = await waitFor((x) => !x.wins.includes(barId) && !x.tiles.includes(barId), 3000);
  check('closed bar window leaves the preview', !v.wins.includes(barId) && !v.tiles.includes(barId), JSON.stringify(v));

  tmux('kill-window', '-t', cornerId);
  v = await waitFor((x) => !x.wins.includes(cornerId) && !x.tiles.includes(cornerId), 3000);
  check('closed PiP corner window leaves the preview', !v.wins.includes(cornerId) && !v.tiles.includes(cornerId), JSON.stringify(v));
  const boxes = await mgr((m) => m.pip.shadowRoot.querySelectorAll('.pipbox.on').length);
  check('no corner box left on', boxes === 0, `boxes=${boxes}`);

  check('the open window stays', v.wins.includes(keepId) && v.tiles.includes(keepId), JSON.stringify(v));
  check('no "window closed" tag drawn', v.staleTags === 0, `tags=${v.staleTags}`);

  // The shared blob followed: a reload restores only the window that is still open.
  await sleep(1500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(4000);
  v = await waitFor((x) => x.tiles.length >= 1);
  check('after reload only the open window is previewed',
    v.wins.length === 1 && v.wins[0] === keepId, JSON.stringify(v.wins));

  await mgr((m, id) => m.pip.removeWindow(id), keepId);
  await sleep(500);
  tmux('kill-window', '-t', keepId);
  await browser.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });

// Verification driver: a capture's info strip shows when it was taken (not the source
// window's work status), and its window name brings that window into view.
// Run with DRIVER=verify-capture-head.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
const results = [];
function check(name, ok, detail = '') { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); }
async function until(fn, ms = 10000) {
  const end = Date.now() + ms; let v;
  while (Date.now() < end) { try { v = await fn(); } catch (e) { v = null; } if (v) return v; await sleep(200); }
  return v;
}
const mgr = (p, fn, arg) => p.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1400, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await until(() => mgr(p, (m) => m.focusedUnit?.layout?.activeWindowId), 15000);
  await sleep(1500);
  const shellId = tmux('display-message', '-p', '-t', 'scratch:0', '#{window_id}').trim();
  await mgr(p, (m, w) => m.goToWindow(w.id, w.session), { id: shellId, session: 'scratch' });
  await sleep(1500);
  tmux('send-keys', '-t', 'scratch:0', 'echo CAPHEAD-LINE', 'Enter');
  await sleep(800);
  // Item 323: no pill in copy mode; the capture opens from Tools > Capture and View's own path (the reader chord's).
  await mgr(p, (m) => m.openReader());
  await until(() => mgr(p, (m) => m.readers.includes(m.focusedView)));
  const head = () => mgr(p, (m) => {
    const h = m.focusedView?.head;
    const root = h?.shadowRoot || h;
    return h ? {
      stamp: h.stamp, work: h.work,
      stoplight: !!root.querySelector('.stoplight'), age: !!root.querySelector('.work-age'),
      btn: root.querySelector('button.label.source')?.getAttribute('aria-label') || '',
    } : null;
  });
  const h = await until(async () => { const x = await head(); return x && x.stamp ? x : null; });
  check('capture strip shows "Captured <time>"', !!h && /^Captured \d{1,2}:\d{2}/.test(h.stamp), JSON.stringify(h));
  check('no work status or age on a capture', !!h && !h.work && !h.stoplight && !h.age);
  check('window name is a button "Show window <name>"', !!h && /^Show window .+/.test(h.btn), h && h.btn);
  await p.evaluate(() => {
    const h = window.splitManager.focusedView.head;
    (h.shadowRoot || h).querySelector('button.label.source').click();
  });
  const shown = await until(() => mgr(p, (m) => !m.focusedUnit.cover && m.focusedUnit.layout.activeWindowId), 8000);
  check('clicking the name shows the source window', shown === shellId, String(shown));
  await browser.close();
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

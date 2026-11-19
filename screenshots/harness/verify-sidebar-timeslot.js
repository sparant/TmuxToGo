// Verification driver: in the one-column windows list (full-screen panel on the closed
// phone, and a desktop width) every window tab's right edge is the same whatever the
// time-in-state badge says (2026-11-19 report: tabs' right sides staggered).
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();
const results = [];
function check(name, ok, detail = '') { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); }
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const phone = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z, sidebar: 'floating', panelFull: true };
const fakeHost = (p) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { webtmuxHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  if (p) window.__webtmuxHostInit = { v: 1, profile: p };
};
const TIMES = ['14d18h', '8h9m', '4d', ''];
async function measure(page) {
  return page.evaluate((times) => {
    const sb = window.splitManager.sidebar;
    let n = 0;
    sb._badge = () => times[n++ % times.length];
    sb.requestUpdate();
    return sb.updateComplete.then(() => new Promise((r) => setTimeout(r, 300))).then(() => {
      // re-assign by DOM order so each row gets a fixed reading
      const rows = [...sb.shadowRoot.querySelectorAll('.window-tabs .wrow')].filter((e) => e.getBoundingClientRect().width > 0 && e.querySelector('.window-tab[data-win]'));
      const idx = new Map(rows.map((e, i) => [e.querySelector('.window-tab')?.dataset.win, i]));
      sb._badge = (w) => times[(idx.get(w.id) ?? 0) % times.length];
      sb.requestUpdate();
      return sb.updateComplete;
    }).then(() => new Promise((r) => setTimeout(r, 300))).then(() => {
      const rows = [...sb.shadowRoot.querySelectorAll('.window-tabs .wrow')].filter((e) => e.getBoundingClientRect().width > 0 && e.querySelector('.window-tab[data-win]'));
      return rows.map((e) => ({ r: e.querySelector('.window-tab').getBoundingClientRect().right, t: e.querySelector('.work-age')?.textContent.trim() }));
    });
  }, TIMES);
}
(async () => {
  const names = ['claude-cli-2 - webtmux seperation of everything', 'x', 'claude-cli-1 - orchestrator', 'abc'];
  for (const n of names) tmux('new-window', '-d', '-t', 'dev:', '-n', n);
  const browser = await chromium.launch();
  for (const [label, vp, profile, mobile] of [['full-screen one column', { width: 390, height: 800 }, phone, true], ['desktop', { width: 1280, height: 800 }, null, false]]) {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: vp, isMobile: mobile, hasTouch: mobile });
    await ctx.addInitScript(fakeHost, profile);
    const page = await ctx.newPage();
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    if (profile) { await page.evaluate(() => window.webtmuxHost.command('setSidebar', { open: true, section: 'windows' })); }
    await sleep(1200);
    const rows = await measure(page);
    check(`${label}: at least 4 rows`, rows.length >= 4, String(rows.length));
    check(`${label}: rows carry different times`, new Set(rows.map((x) => x.t)).size >= 3, JSON.stringify(rows.map((x) => x.t)));
    const rs = rows.map((x) => x.r);
    check(`${label}: all tab right edges within 1px`, Math.max(...rs) - Math.min(...rs) <= 1, JSON.stringify(rs.map((x) => Math.round(x * 10) / 10)));
    await ctx.close();
  }
  await browser.close();
  const bad = results.filter((x) => !x).length;
  console.log(`${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})();

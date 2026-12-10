// Verification driver: in the panel region (split view, portrait) the windows list's
// boxes are even — equal widths per column, equal heights, each name on one line —
// whatever the window names (2026-11-18 report: long names wrapped, ragged grid).
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const SHOTS = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();
const results = [];
function check(name, ok, detail = '') { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); }
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const profile = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z,
  panelRegion: { x: 0, y: 470, width: 640, height: 430 }, hinge: { x: 0, y: 450, width: 640, height: 20 } };
const fakeHost = (p) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  window.__tmuxToGoHostInit = { v: 1, profile: p };
};
(async () => {
  execFileSync('mkdir', ['-p', SHOTS]);
  const names = ['claude-cli-2 - tmuxtogo seperation of everything', 'x', 'claude-cli-1 - 10-24-orchestrator-with-a-long-tail', 'claude-cli-3 - plan-10-31-campaign-3-master-very-long'];
  for (const n of names) tmux('new-window', '-d', '-t', 'dev:', '-n', n);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 640, height: 900 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.evaluate(() => window.tmuxToGoHost.command('showPanel', 'sidebar'));
  await sleep(1200);
  const r = await page.evaluate(() => {
    const sb = window.splitManager.sidebar.shadowRoot;
    const tabs = [...sb.querySelectorAll('.window-tabs .wrow:not(.plus-row) > .window-tab')].filter((e) => e.getBoundingClientRect().width > 0);
    const lh = parseFloat(getComputedStyle(tabs[0]).lineHeight) || 1.2 * parseFloat(getComputedStyle(tabs[0]).fontSize);
    const rows = tabs.map((e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), w: Math.round(b.width), h: Math.round(b.height), wrap: e.scrollWidth > e.clientWidth }; });
    return { rows, lh, fs: getComputedStyle(tabs[0]).fontSize };
  });
  const { rows } = r;
  check('at least 5 window rows drawn', rows.length >= 5, String(rows.length));
  check('every row box has the same height', new Set(rows.map((x) => x.h)).size === 1, JSON.stringify(rows.map((x) => x.h)));
  const cols = {};
  for (const x of rows) (cols[x.l] ||= new Set()).add(x.w);
  check('two columns, each with one box width', Object.keys(cols).length === 2 && Object.values(cols).every((s) => s.size === 1), JSON.stringify(rows.map((x) => [x.l, x.w])));
  check('a box is one line high (name not wrapped)', rows.every((x) => x.h < r.lh * 2 + 12), `h=${rows[0].h} lh=${r.lh} fs=${r.fs}`);
  check('long names are clipped, not grown', rows.some((x) => x.wrap));
  await page.screenshot({ path: `${SHOTS}/sidebar-grid-region.png` });
  await browser.close();
  const bad = results.filter((x) => !x).length;
  console.log(`${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})();

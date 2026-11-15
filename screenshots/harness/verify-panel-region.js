// Verification driver: the panel region (resources/js/panel-region.js, panel-host.js),
// driven through the host bridge the way the iPhone app drives it.
//
// A fake native host (window.webkit.messageHandlers.webtmuxHost, recording every
// message) gives the page an open-foldable profile: a panel region and a hinge. Two
// poses, both with touch:
//
//   • book    720×1100, region in the bottom half, hinge across the middle;
//   • laptop 1100×720, region in the right half, hinge down the middle.
//
// Part 1 — the terminals stay out of the region:
//   • hello reports panel 'none' (a region, nothing chosen yet);
//   • no terminal (region box, xterm screen) reaches into the region or the hinge,
//     the terminals really shrank (fewer rows/columns) and tmux was told (its client
//     is that size); the panel host fills the region exactly;
//   • setProfile with panelRegion null gives the normal layout back with no reload
//     (a marker on window and the same xterm survive), and panel goes back to null;
//     the region coming back shrinks them again.
//
// BREAK=layout serves panel-host.js with the region's insets not applied (only the
// host's own): part 1 must then fail. Run exactly like run.sh does, with
// DRIVER=verify-panel-region.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 540000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const POSES = {
  book: {
    vp: { width: 720, height: 1100 },
    panelRegion: { x: 0, y: 560, width: 720, height: 540 },
    hinge: { x: 0, y: 550, width: 720, height: 10 },
  },
  laptop: {
    vp: { width: 1100, height: 720 },
    panelRegion: { x: 560, y: 0, width: 540, height: 720 },
    hinge: { x: 550, y: 0, width: 10, height: 720 },
  },
};
const profileOf = (pose, extra = {}) => ({
  toolbar: 'full', hostControls: [], insets: Z, panelRegion: pose.panelRegion, hinge: pose.hinge, ...extra,
});

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { webtmuxHost: {
    postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
  } } };
  if (profile) window.__webtmuxHostInit = { v: 1, profile };
};

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state' || all[i].m.type === 'hello') return all[i].m.state;
  return null;
};
async function stateUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await lastState(page);
    if (s && pred(s)) return s;
    await sleep(100);
  }
  return s;
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.webtmuxHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.webtmuxHost?.setProfile(p), p);

const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
const overlaps = (a, b) => !!a && !!b && a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5
  && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

// Every terminal surface on the page: the region boxes and the xterm screens, and
// the focused terminal's size.
const terms = (page) => page.evaluate(() => {
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const boxes = [];
  for (const el of document.querySelectorAll('#app .region, #app .region-term, #app .xterm-screen')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) boxes.push({ cls: el.className.split(' ')[0], ...R(r) });
  }
  const t = window.splitManager.focusedUnit.terminal;
  const host = document.getElementById('wt-panel-host');
  const hr = host ? host.getBoundingClientRect() : null;
  return {
    boxes,
    rows: t.rows, cols: t.cols,
    host: hr && getComputedStyle(host).display !== 'none' ? R(hr) : null,
    marker: window.__marker || null,
    sameTerm: window.__term === t,
    attr: document.documentElement.getAttribute('data-wt-panel-region'),
  };
});

// The tmux client webtmux attached, by its size: is there one exactly rows×cols?
function tmuxHasClient(cols, rows) {
  try {
    const out = tmux('list-clients', '-F', '#{client_width}x#{client_height}');
    return out.split('\n').map((s) => s.trim()).filter(Boolean).includes(`${cols}x${rows}`) ? out.trim() : false;
  } catch (e) { return false; }
}
async function tmuxClientUntil(cols, rows, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = tmuxHasClient(cols, rows);
    if (ok) return ok;
    await sleep(200);
  }
  return false;
}

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (process.env.BREAK === 'layout') {
    await ctx.route('**/js/panel-host.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      // The region's chrome distances are not written: only the host's insets.
      body = body.replace('for (const [k, v] of Object.entries(layoutVars(layout))) root.style.setProperty(k, v);',
        "for (const [k, v] of Object.entries(layoutVars(layout))) if (!k.startsWith('--wt-host-inset-')) root.style.setProperty(k, v);");
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

// ---- part 1: the terminals stay out of the region ---------------------------------

async function terminalsOut(page, label, pose) {
  const keepOut = [pose.panelRegion, pose.hinge];
  const t = await terms(page);
  const bad = t.boxes.filter((b) => keepOut.some((k) => overlaps(b, k)));
  check(`${label}: no terminal surface reaches into the region or the hinge`, t.boxes.length >= 3 && bad.length === 0,
    `${t.boxes.length} boxes; overlapping: ${JSON.stringify(bad.slice(0, 3))}`);
  check(`${label}: the panel host fills the region exactly`, JSON.stringify(t.host) === JSON.stringify(pose.panelRegion),
    `host=${JSON.stringify(t.host)}`);
  return t;
}

async function part1(browser, label, pose, opts, errors) {
  // The same pose with no region first: the normal size to compare against.
  const { ctx, page } = await newPage(browser, opts, profileOf(pose, { panelRegion: null, hinge: null }), errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const full = await terms(page);
  check(`${label}: without a region panel is null and the page is as before`, (await lastState(page))?.panel === null && full.host === null && full.attr === null,
    JSON.stringify({ host: full.host, attr: full.attr }));
  await page.evaluate(() => { window.__marker = 'no-reload'; window.__term = window.splitManager.focusedUnit.terminal; });

  // The region arrives live.
  check(`${label}: setProfile with a region returns true`, (await setProfile(page, profileOf(pose))) === true);
  await sleep(900);
  let st = await stateUntil(page, (s) => s.panel === 'none');
  check(`${label}: a region with nothing chosen reports panel 'none'`, st?.panel === 'none', JSON.stringify(st));
  let t = await terminalsOut(page, `${label}, region`, pose);
  const shrank = label === 'book' ? t.rows < full.rows && t.cols === full.cols : t.cols < full.cols && t.rows === full.rows;
  check(`${label}: the terminal shrank (refit, not covered)`, shrank, `full ${full.cols}x${full.rows} → ${t.cols}x${t.rows}`);
  const cl = await tmuxClientUntil(t.cols, t.rows);
  check(`${label}: tmux was resized to the smaller terminal`, !!cl, `want ${t.cols}x${t.rows}; clients: ${tmuxHasClient(0, 0) || tmux('list-clients', '-F', '#{client_width}x#{client_height}').trim()}`);
  check(`${label}: no reload, same xterm`, t.marker === 'no-reload' && t.sameTerm);
  await page.screenshot({ path: `/src/screenshots/verify/panel-${label}-region.png` });

  // The region goes: the normal layout returns, with no reload.
  await setProfile(page, profileOf(pose, { panelRegion: null, hinge: null }));
  await sleep(900);
  t = await terms(page);
  st = await stateUntil(page, (s) => s.panel === null);
  check(`${label}: panelRegion null gives the full size back`, t.rows === full.rows && t.cols === full.cols, `${t.cols}x${t.rows} vs ${full.cols}x${full.rows}`);
  check(`${label}: …with no panel host, panel null, no reload`, t.host === null && st?.panel === null && t.marker === 'no-reload' && t.sameTerm,
    JSON.stringify({ host: t.host, panel: st?.panel }));
  check(`${label}: tmux has the full size again`, !!(await tmuxClientUntil(full.cols, full.rows)));

  // And back, as the init profile would have it.
  await setProfile(page, profileOf(pose));
  await sleep(900);
  t = await terminalsOut(page, `${label}, region again`, pose);
  return { ctx, page, full };
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  for (const [label, pose] of Object.entries(POSES)) {
    const opts = { viewport: pose.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
    const { ctx } = await part1(browser, label, pose, opts, errors);
    await ctx.close();
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });

// Verification driver: pinned prose runs land on xterm's own cells, in Chromium and in WebKit
// (Playwright's build — the engine of the iPhone app's web view), at a desktop size and at a
// phone size under a native host with the phone preview's proseText.
//
// The report (item 278, iPhone trial, 2026-12-03): "when we are aligning things after a bunch of
// spaces — on the desktop version it works ok — and on the iOS version (with the prose feature
// on) it does not." verify-prose-font.js checks the layer against column × cell width; this
// checks it against where xterm really drew each cell (ProseLayer.alignment(): a Range over
// xterm's hidden row text), so a cell width that is not xterm's real advance shows up.
//
// For each engine × size (and `drift`, below): cat screenshots/harness/fixtures/prose-align-narrow.txt (a 38-column
// table with right-aligned numbers and gap-pinned words), then every left- and right-pinned run
// and every monospace cell the layer draws is within 1.5 px of xterm's cell edge.
// Screenshots: screenshots/verify/prose-align-<engine>-<size>.png.
// Run exactly like run.sh does, with DRIVER=verify-prose-align.js.
const pw = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const SHOTS = '/src/screenshots/verify';
const FIXTURE = '/src/screenshots/harness/fixtures/prose-align-narrow.txt';
const TOL = 1.5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return ok;
}
async function waitFor(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(150);
  }
}
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const PHONE_PROFILE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z, sidebar: 'floating', proseText: true };

// `drift`: xterm's glyphs drawn 0.1 px per cell wider than dimensions.css.cell.width (a letter
// spacing on its rows), as WebKit on the iPhone draws them narrower (8.657 against 8.690 px at
// 14 px): the iPhone's condition, on any engine. Its grid readout must show the drift (> 3 px
// by column 38, else the check is blind) while the drawn runs still sit on xterm's cells.
const DRIFT_CSS = '.xterm .xterm-rows { letter-spacing: 0.1px !important; }';
const SIZES = [
  { name: 'desktop', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }, host: false },
  { name: 'phone', ctx: { viewport: { width: 390, height: 664 }, deviceScaleFactor: 3, hasTouch: true }, host: true },
  { name: 'drift', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }, host: false, drift: true },
];

async function run(engine, size) {
  const tag = `${engine} ${size.name}`;
  const browser = await pw[engine].launch();
  const ctx = await browser.newContext({ ...size.ctx, httpCredentials: { username: 'wt', password: 'wt' } });
  if (size.host) {
    await ctx.addInitScript((profile) => {
      window.webkit = { messageHandlers: { webtmuxHost: { postMessage: () => {} } } };
      window.__webtmuxHostInit = { v: 1, profile };
    }, PHONE_PROFILE);
  }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`PAGE ERROR (${tag}):`, e.message));
  try {
    await page.goto(URL + (size.host ? '' : '?prose=1'));
    const up = await waitFor(() => page.evaluate(() => !!window.splitManager?.focusedUnit?.terminal?.cols), 15000);
    if (!check(`${tag}: terminal is up`, !!up)) return;
    if (size.host) await page.evaluate(() => window.webtmuxHost?.setProfile?.({ ...window.webtmuxHost.getProfile(), proseText: true }));
    await page.evaluate(() => document.fonts?.ready);
    if (size.drift) await page.addStyleTag({ content: DRIFT_CSS });
    tmux('send-keys', '-t', 'dev:editor', `clear; cat ${FIXTURE}`, 'Enter');
    const a = await waitFor(async () => {
      const r = await page.evaluate(() => {
        const u = window.splitManager.focusedUnit;
        const t = u.terminal;
        const lines = [];
        for (let y = 0; y < t.rows; y++) lines.push(t.buffer.active.getLine(t.buffer.active.viewportY + y)?.translateToString(true) || '');
        if (!lines.some((l) => l.includes('Uploaded the report'))) return null;
        const al = u.prose?.alignment?.();
        return al && al.n > 0 ? al : null;
      });
      return r;
    }, 10000);
    await sleep(500);
    const al = await page.evaluate(() => window.splitManager.focusedUnit.prose.alignment());
    await page.screenshot({ path: `${SHOTS}/prose-align-${engine}-${size.name}.png` });
    if (!check(`${tag}: the layer draws the fixture`, !!a && !!al && al.n > 0, JSON.stringify(a && { n: a.n }))) return;
    console.log(`  ${tag}: ${await page.evaluate(() => window.splitManager.focusedUnit.prose.alignmentLine())}`);
    const pins = al.items.filter((i) => i.kind !== 'C');
    const off = al.items.filter((i) => Math.abs(i.drawn - i.xterm) > TOL);
    console.log(`  ${tag}: n=${al.n} pins=${pins.length} drawn=${al.drawn} grid=${al.grid} worst=${al.worst} cw=${al.cw} cols=${al.cols} screenW=${al.screenW} dpr=${al.dpr} font=${al.font}`);
    if (size.drift) check(`${tag}: the injected drift shows in the grid readout (> 3 px; else this check is blind)`, al.grid > 3, `grid ${al.grid}`);
    check(`${tag}: pinned runs present (left and right)`, pins.some((i) => i.kind === 'L') && pins.some((i) => i.kind === 'R'), `${pins.length}`);
    check(`${tag}: every pinned run and monospace cell within ${TOL} px of xterm's cell edge`, off.length === 0,
      off.slice(0, 6).map((i) => `r${i.y}c${i.col}${i.kind} drawn ${i.drawn.toFixed(2)} xterm ${i.xterm.toFixed(2)}`).join(' · '));
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const engine of ['chromium', 'webkit']) for (const size of SIZES) await run(engine, size);
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });

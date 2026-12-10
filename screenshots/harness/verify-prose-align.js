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
// The same, against a reference that does not share the layer's cell-edge code (_cellLefts): a
// Range over the cell's own character in xterm's row. WebKit puts those on whole pixels, hence
// the wider tolerance; a fault in _cellLefts moves the layer and the `xterm` edges together and
// shows only here.
const REF_TOL = 2;
function checkRef(tag, al) {
  const withRef = al.items.filter((i) => i.ref != null);
  const off = withRef.filter((i) => Math.abs(i.drawn - i.ref) > REF_TOL);
  check(`${tag}: every pinned run and monospace cell within ${REF_TOL} px of its character in xterm's row (Range)`,
    withRef.length > 0 && off.length === 0,
    `${withRef.length} measured, ref=${al.ref}; ` + off.slice(0, 6).map((i) => `r${i.y}c${i.col}${i.kind} drawn ${i.drawn.toFixed(2)} range ${i.ref.toFixed(2)}`).join(' · '));
}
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
      window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
      window.__tmuxToGoHostInit = { v: 1, profile };
    }, PHONE_PROFILE);
  }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`PAGE ERROR (${tag}):`, e.message));
  try {
    await page.goto(URL + (size.host ? '' : '?prose=1'));
    const up = await waitFor(() => page.evaluate(() => !!window.splitManager?.focusedUnit?.terminal?.cols), 15000);
    if (!check(`${tag}: terminal is up`, !!up)) return;
    if (size.host) await page.evaluate(() => window.tmuxToGoHost?.setProfile?.({ ...window.tmuxToGoHost.getProfile(), proseText: true }));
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
    checkRef(tag, al);
  } finally {
    await browser.close();
  }
}

// Text size changes (the user's phone report, 2026-12-03: "the font size may have changed, ya"):
// the pinch, the toolbar's − / + and ⌃⌥= / ⌃⌥− step the size through SplitManager.setFontSize
// (whole pixels, pinch steps of 2), Show all sets xterm's fontSize itself; xterm then measures its
// cell again, re-renders every row and the fit changes cols. After each change: wait for the
// screen to settle, then every pinned run and monospace cell must be on xterm's cells again, and
// the layer's rows drawn at the new size. Steps: shrink, then grow (live, the fixture stays on
// screen and tmux redraws it at the new width), a size picked before the page loads (reload),
// and fractional sizes set on xterm directly (robustness: nothing in the page rounds them away).
const STEPS = [
  { live: 12 }, { live: 10 }, { live: 13 }, { live: 17 }, { live: 20 }, { live: 15 },
  { load: 11 }, { load: 17 },
  { raw: 12.5 }, { raw: 15.3 }, { raw: 17.75 },
  // The user's report (2026-12-03): "when I pinch it back to the smaller size it aligns again".
  // From the start size to a bigger (fractional) one and back: aligned at both.
  { live: 14 }, { raw: 18.5 }, { live: 14 },
];
const SIZE_RUNS = [
  { name: 'desktop', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }, host: false },
  { name: 'phone', ctx: { viewport: { width: 390, height: 664 }, deviceScaleFactor: 3, hasTouch: true }, host: true },
];

async function runSizes(engine, size) {
  const tag = `${engine} ${size.name} sizes`;
  const browser = await pw[engine].launch();
  const ctx = await browser.newContext({ ...size.ctx, httpCredentials: { username: 'wt', password: 'wt' } });
  if (size.host) {
    await ctx.addInitScript((profile) => {
      window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
      window.__tmuxToGoHostInit = { v: 1, profile };
    }, PHONE_PROFILE);
  }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`PAGE ERROR (${tag}):`, e.message));
  const boot = async () => {
    await page.goto(URL + (size.host ? '' : '?prose=1'));
    const up = await waitFor(() => page.evaluate(() => !!window.splitManager?.focusedUnit?.terminal?.cols), 15000);
    if (size.host) await page.evaluate(() => window.tmuxToGoHost?.setProfile?.({ ...window.tmuxToGoHost.getProfile(), proseText: true }));
    await page.evaluate(() => document.fonts?.ready);
    return up;
  };
  // Settled: xterm's size and cols unchanged for three frames, then 400 ms (tmux's redraw).
  const settle = async () => {
    await page.evaluate(() => new Promise((res) => {
      const t = window.splitManager.focusedUnit.terminal;
      let last = ''; let same = 0;
      const tick = () => {
        const k = `${t.options.fontSize}/${t.cols}x${t.rows}/${t._core?._renderService?.dimensions?.css?.cell?.width}`;
        same = k === last ? same + 1 : 0; last = k;
        if (same >= 3) res(); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    await sleep(400);
  };
  const read = () => page.evaluate(() => {
    const u = window.splitManager.focusedUnit;
    const al = u.prose?.alignment?.();
    const rowSizes = [...u.terminal.element.querySelectorAll('.ttg-prose-row')].map((e) => parseFloat(e.style.fontSize));
    return al && { ...al, size: u.terminal.options.fontSize, rowSizes };
  });
  try {
    if (!check(`${tag}: terminal is up`, !!(await boot()))) return;
    await page.evaluate(() => window.splitManager.setFontSize(14));
    await settle();
    tmux('send-keys', '-t', 'dev:editor', `clear; cat ${FIXTURE}`, 'Enter');
    await waitFor(() => page.evaluate(() => { const al = window.splitManager.focusedUnit.prose?.alignment?.(); return al && al.n > 0; }), 10000);
    for (const st of STEPS) {
      const px = st.live ?? st.load ?? st.raw;
      const how = st.live != null ? 'live' : st.load != null ? 'at load' : 'raw (xterm option)';
      if (st.live != null) await page.evaluate((v) => window.splitManager.setFontSize(v), px);
      else if (st.load != null) {
        // The size is the view profile's (StateStore, saved to the server after a short delay):
        // let it reach the server before the reload reads it.
        await page.evaluate((v) => window.splitManager.setFontSize(v), px);
        await sleep(2500);
        await boot();
      }
      else {
        await page.evaluate((v) => {
          const u = window.splitManager.focusedUnit;
          u.terminal.options.fontSize = v; u.fitAddon?.fit(); u.sendResize?.();
        }, px);
      }
      await settle();
      // tmux redraws the window at its new width; a fresh cat after a reload (the screen comes
      // from tmux either way).
      if (st.load != null) {
        tmux('send-keys', '-t', 'dev:editor', `clear; cat ${FIXTURE}`, 'Enter');
        await waitFor(() => page.evaluate(() => { const al = window.splitManager.focusedUnit.prose?.alignment?.(); return al && al.n > 0; }), 10000);
        await settle();
      }
      const al = await read();
      const name = `${tag}: ${px}px ${how}`;
      if (!check(`${name}: the layer draws the fixture`, !!al && al.n > 0, JSON.stringify(al && { n: al.n, size: al.size }))) continue;
      const off = al.items.filter((i) => Math.abs(i.drawn - i.xterm) > TOL);
      console.log(`  ${name}: n=${al.n} drawn=${al.drawn} ref=${al.ref} grid=${al.grid} worst=${al.worst} cw=${al.cw} cols=${al.cols}`);
      check(`${name}: xterm is at the size`, al.size === px, `${al.size}`);
      check(`${name}: the layer's rows are drawn at the size`, al.rowSizes.length > 0 && al.rowSizes.every((v) => Math.abs(v - px) < 0.01), al.rowSizes.slice(0, 4).join(','));
      check(`${name}: every pinned run and monospace cell within ${TOL} px of xterm's cell edge`, off.length === 0,
        off.slice(0, 6).map((i) => `r${i.y}c${i.col}${i.kind} drawn ${i.drawn.toFixed(2)} xterm ${i.xterm.toFixed(2)}`).join(' · '));
      checkRef(name, al);
    }
    await page.screenshot({ path: `${SHOTS}/prose-align-${engine}-${size.name}-sizes.png` });
  } finally {
    // Back to the default size, and let it reach the server (the view profile outlives the page:
    // the next run would start at this run's last size).
    await page.evaluate(() => window.splitManager?.setFontSize?.(null)).catch(() => {});
    await sleep(2500);
    await browser.close();
  }
}

(async () => {
  const only = process.env.ALIGN_ONLY || '';
  for (const engine of ['chromium', 'webkit']) {
    if (only !== 'sizes') for (const size of SIZES) await run(engine, size);
    if (only !== 'base') for (const size of SIZE_RUNS) await runSizes(engine, size);
  }
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });

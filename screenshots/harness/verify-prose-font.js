// Verification driver for the prose font (item 278, phase 1 desktop prototype).
//
// Writes realistic output into a terminal — Claude's inline output with its input box,
// `git log`, `ls -l`, a compiler error, a man page excerpt, a markdown table — and an
// htop-like screen on the alternate screen, and saves Monospace vs Smart screenshots side
// by side in /src/.scratch-prose/ (outside screenshots/, which verify-page.sh resets).
//
// Checks:
//  - Monospace (the default) draws nothing of its own: no layer rows, no hidden xterm row;
//  - ⌃⌥T turns Smart on: prose rows hide xterm's glyphs and the layer draws them in the
//    system UI font, each run's left edge at its monospace column (±1 px);
//  - table / box / columns rows are untouched (no layer row, xterm's glyphs visible);
//  - rows in a selection go back to monospace (the phase-1 selection rule), and copying a
//    prose line gives exactly the terminal's text;
//  - the alternate screen (a full-screen program) is all monospace;
//  - the Tools tray button turns it Off at once: no layer rows and no hidden rows left;
//  - ?prose=1 / ?prose=0 switch it for the page; with WebGL on the setting is off and says why.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const OUT = '/src/.scratch-prose';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (args) => execSync(`tmux -S /tmp/wt.sock ${args}`).toString();
let page;
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// ---- the samples ---------------------------------------------------------------------
const E = '\x1b';
const SAMPLE = [
  `${E}[37m⏺${E}[0m I read the renderer setup and the font settings. The terminal uses xterm's DOM renderer by`,
  `  default, so each row is its own element and its glyphs can be hidden one row at a time.`,
  '',
  `${E}[32m⏺${E}[0m ${E}[1mBash${E}[0m(npm test)`,
  `  ⎿  ${E}[32mPASS${E}[0m  10 suites, 205 tests, 0 failures ${E}[90m(1.2 s)${E}[0m`,
  '',
  `${E}[90m────────────────────────────────────────────────────────────────────────────${E}[0m`,
  '> make the prose font a setting',
  `${E}[90m────────────────────────────────────────────────────────────────────────────${E}[0m`,
  `  ${E}[90m? for shortcuts${E}[0m`,
  '',
  `${E}[33mcommit 5a4de3d1c0ffee9e1b2c3d4e5f60718293a4b5c6${E}[0m`,
  'Author: Ann Example <ann@example.com>',
  'Date:   Thu Dec 3 10:42:17 2026 -0800',
  '',
  '    Draw prose rows in the system font, keep monospace where alignment matters',
  '',
  'total 48',
  '-rw-r--r--  1 ann staff   1234 Dec  3 10:00 README.md',
  'drwxr-xr-x  5 ann staff    160 Dec  3 09:12 resources',
  '-rwxr-xr-x  1 ann staff 120034 Nov 28 17:45 webtmux',
  '',
  `src/app.ts(12,5): ${E}[31merror${E}[0m TS2322: Type 'string' is not assignable to type 'number'.`,
  '',
  `${E}[1mDESCRIPTION${E}[0m`,
  '     List information about the FILEs (the current directory by default).  Sort entries',
  '     alphabetically if none of -cftuvSUX nor --sort is specified.',
  '',
  '| Setting | Default   | Where        |',
  '|---------|-----------|--------------|',
  '| Text    | Monospace | the 🖱 menu  |',
  '',
].join('\n');

const ALT = `#!/bin/bash
printf '\\033[?1049h\\033[H\\033[2J'
printf '  \\033[1mCPU\\033[0m[\\033[32m|||||||||||||||||\\033[0m                    43.1%%]   Tasks: 87, 312 thr; 2 running\\n'
printf '  \\033[1mMem\\033[0m[\\033[32m|||||||||||||||||||||||||\\033[0m          3.21G/7.70G]   Load average: 0.42 0.38 0.31\\n'
printf '  \\033[1mSwp\\033[0m[                                     0K/2.00G]   Uptime: 4 days, 02:11:09\\n\\n'
printf '\\033[30;42m    PID USER      PRI  NI  VIRT   RES   SHR S CPU%% MEM%%   TIME+  Command                 \\033[0m\\n'
printf '   1234 ann        20   0 1.2G  210M 48M S  12.0  2.6  1:02.33 node webtmux                \\n'
printf '   2345 ann        20   0  98M   12M  8M S   0.7  0.1  0:04.10 tmux -S /tmp/wt.sock      \\n'
printf '   3456 root       20   0  12M    4M  3M S   0.0  0.0  0:00.02 sleep infinity            \\n'
printf 'Just a sentence that reads like prose but sits on the alternate screen.\\n'
exec sleep infinity
`;

function paintSample() {
  fs.writeFileSync('/tmp/prose-sample.txt', SAMPLE + '\n');
  T("send-keys -t dev:editor 'clear; cat /tmp/prose-sample.txt' Enter");
}

const ev = (fn, arg) => page.evaluate(fn, arg);

// The focused terminal's rows, layer rows and geometry.
const snap = () => ev(() => {
  const u = window.splitManager?.focusedUnit;
  const t = u?.terminal;
  if (!t) return null;
  const b = t.buffer.active;
  const lines = [];
  for (let y = 0; y < t.rows; y++) lines.push(b.getLine(b.viewportY + y)?.translateToString(true) ?? '');
  const screen = t.element.querySelector('.xterm-screen').getBoundingClientRect();
  const rowEls = [...t.element.querySelector('.xterm-rows').children];
  const hidden = rowEls.map((el, y) => (el.classList.contains('wt-prose-hide') ? y : -1)).filter((y) => y >= 0);
  const cw = t._core._renderService.dimensions.css.cell.width;
  const layer = [...t.element.querySelectorAll('.wt-prose-row')].map((r) => ({
    y: Number(r.dataset.row),
    runs: [...r.querySelectorAll('.wt-prose-run')].map((s) => ({
      col: Number(s.dataset.col), left: s.getBoundingClientRect().left - screen.left,
      text: s.textContent, font: getComputedStyle(s).fontFamily,
    })),
    cells: [...r.querySelectorAll('.wt-prose-cell')].map((c) => ({ col: Number(c.dataset.col), left: c.getBoundingClientRect().left - screen.left, text: c.textContent })),
  }));
  return { lines, hidden, layer, cw, cols: t.cols, rows: t.rows, state: u.prose?.state, anyHide: document.querySelectorAll('.wt-prose-hide').length, anyLayer: document.querySelectorAll('.wt-prose-row').length };
});

const rowOf = (s, re) => s.lines.findIndex((l) => re.test(l));

async function waitFor(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(150);
  }
}

async function shot(name) {
  const file = `${OUT}/${name}.png`;
  const box = await page.evaluate(() => {
    const r = window.splitManager.focusedUnit.terminal.element.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
  await page.screenshot({ path: file, clip: box });
  return file;
}

// The two screenshots side by side, in one image, labelled.
async function sideBySide(ctx, a, b, name) {
  const p = await ctx.newPage();
  const img = (f) => `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`;
  await p.setViewportSize({ width: 2700, height: 900 });
  await p.setContent(`<body style="margin:0;background:#111;color:#ddd;font:16px system-ui;display:flex;gap:12px;padding:12px;align-items:flex-start">
    <figure style="margin:0"><figcaption>Monospace</figcaption><img src="${img(a)}" style="width:1300px"></figure>
    <figure style="margin:0"><figcaption>Smart</figcaption><img src="${img(b)}" style="width:1300px"></figure></body>`);
  await sleep(200);
  const file = `${OUT}/${name}.png`;
  await p.screenshot({ path: file, fullPage: true });
  await p.close();
  return file;
}

async function waitUnit() {
  return waitFor(async () => { const s = await snap(); return s && s.cols > 0 ? s : null; }, 15000);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL);
  let s = await waitUnit();
  check('terminal is up', !!s);
  await page.evaluate(() => window.splitManager.sidebar?.collapsed === false && window.splitManager.sidebar.toggleCollapsed?.());

  paintSample();
  s = await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^\| Text/) >= 0 ? v : null; });
  check('the samples are on screen', !!s);
  await sleep(400);

  // ---- Monospace (default) ----
  s = await snap();
  check('Monospace is the default', (await ev(() => window.splitManager.proseText())) === 'mono');
  check('Monospace: the layer draws nothing and hides nothing', s.anyLayer === 0 && s.anyHide === 0, `layer ${s.anyLayer} hidden ${s.anyHide}`);
  const monoShot = await shot('prose-mono');

  // ---- Smart via the chord ----
  await page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());
  await page.keyboard.press('Control+Alt+KeyT');
  s = await waitFor(async () => { const v = await snap(); return v && v.anyLayer > 0 ? v : null; });
  check('⌃⌥T turns Smart on and the layer draws rows', !!s && (await ev(() => window.splitManager.proseText())) === 'smart', JSON.stringify(s?.state));
  await sleep(300);
  s = await snap();
  const smartShot = await shot('prose-smart');

  const rows = {
    claude1: rowOf(s, /^⏺ I read the renderer/), claude2: rowOf(s, /^  default, so each row/),
    tool: rowOf(s, /^  ⎿  PASS/), gitmsg: rowOf(s, /^    Draw prose rows/), author: rowOf(s, /^Author:/),
    compiler: rowOf(s, /^src\/app\.ts/), man1: rowOf(s, /^     List information/), man2: rowOf(s, /^     alphabetically/),
    rule: rowOf(s, /^─{20,}/), prompt: rowOf(s, /^> make the prose/), ls: rowOf(s, /^-rw-r--r--/), ls2: rowOf(s, /^drwx/),
    tableHead: rowOf(s, /^\| Setting/), tableRule: rowOf(s, /^\|----/), tableRow: rowOf(s, /^\| Text/),
  };
  check('every sample row was found', Object.values(rows).every((y) => y >= 0), JSON.stringify(rows));
  const layerRow = (y) => s.layer.find((r) => r.y === y);
  const proseRows = ['claude1', 'claude2', 'tool', 'gitmsg', 'author', 'compiler', 'man1', 'man2', 'prompt'];
  for (const k of proseRows) {
    const y = rows[k];
    const lr = layerRow(y);
    check(`prose row "${k}" hides xterm's glyphs and is drawn by the layer`, s.hidden.includes(y) && !!lr && lr.runs.length > 0,
      `hidden ${s.hidden.includes(y)} runs ${lr?.runs.length}`);
    if (!lr) continue;
    const off = lr.runs.map((r) => Math.abs(r.left - r.col * s.cw));
    check(`…each run of "${k}" starts at its monospace column (±1 px)`, off.every((d) => d <= 1), lr.runs.map((r) => `${r.col}:${r.left.toFixed(1)}/${(r.col * s.cw).toFixed(1)}`).join(' '));
    check(`…in the friendly font`, lr.runs.every((r) => /system-ui/.test(r.font)), lr.runs[0]?.font);
    const line = s.lines[y];
    check(`…and the run texts are the terminal's text at those columns`, lr.runs.every((r) => line.slice(r.col).startsWith(r.text) || [...line].slice(r.col).join('').startsWith(r.text)),
      lr.runs.map((r) => JSON.stringify(r.text)).join(' '));
  }
  // Anchoring examples: the tool line's runs and the git message's indentation.
  const tool = layerRow(rows.tool);
  // ⎿ is a run of its own at column 2: in the system font it is wider than its cell, so
  // it is drawn monospace, one cell, at that column.
  const hook = tool?.cells.find((c) => c.text === '⎿');
  check('the ⎿ line anchors "PASS" and "10 suites…" at their own columns', JSON.stringify(tool?.runs.map((r) => r.col)) === JSON.stringify([5, 11]), JSON.stringify(tool?.runs.map((r) => [r.col, r.text])));
  check('…and ⎿ (too wide in the system font) is drawn monospace at column 2', !!hook && hook.col === 2 && Math.abs(hook.left - 2 * s.cw) <= 1, JSON.stringify(hook));
  const boldInfo = await ev(() => {
    const sp = [...document.querySelectorAll('.wt-prose-run span')].find((x) => x.textContent === 'Bash');
    return sp && { weight: getComputedStyle(sp).fontWeight, css: sp.style.cssText };
  });
  check('bold text (\\e[1m) is drawn bold in the system font', !!boldInfo && Number(boldInfo.weight) >= 600, JSON.stringify(boldInfo));
  check('the git message keeps its 4-column indent', layerRow(rows.gitmsg)?.runs[0]?.col === 4);
  for (const k of ['rule', 'ls', 'ls2', 'tableHead', 'tableRule', 'tableRow']) {
    check(`monospace row "${k}" is untouched (xterm draws it, no layer row)`, !s.hidden.includes(rows[k]) && !layerRow(rows[k]));
  }

  // ---- selection: monospace while selected; copy is the terminal's text ----
  const sel = await ev((y) => {
    const t = window.splitManager.focusedUnit.terminal;
    t.select(0, t.buffer.active.viewportY + y, t.cols);
    return { text: t.getSelection(), line: t.buffer.active.getLine(t.buffer.active.viewportY + y).translateToString(true) };
  }, rows.claude1);
  await sleep(300);
  const sSel = await snap();
  check('copying a prose line gives exactly the terminal text', sel.text.trimEnd() === sel.line.trimEnd(), JSON.stringify(sel.text.slice(0, 60)));
  check('a selected row goes back to monospace (phase-1 rule)', !sSel.hidden.includes(rows.claude1) && !sSel.layer.find((r) => r.y === rows.claude1));
  check('…rows far from the selection stay prose', sSel.hidden.includes(rows.compiler));
  await ev(() => window.splitManager.focusedUnit.terminal.clearSelection());
  s = await waitFor(async () => { const v = await snap(); return v.hidden.includes(rows.claude1) ? v : null; }, 3000);
  check('clearing the selection draws it in prose again', !!s);
  await sideBySide(ctx, monoShot, smartShot, 'prose-compare-inline');

  // ---- the alternate screen: all monospace ----
  fs.writeFileSync('/tmp/prose-alt.sh', ALT);
  T('new-window -t dev -n top "bash /tmp/prose-alt.sh"');
  T('select-window -t dev:top');
  s = await waitFor(async () => { const v = await snap(); return v && rowOf(v, /Just a sentence/) >= 0 && v.state?.mono ? v : null; }, 10000);
  check('a full-screen program (alternate screen) is all monospace', !!s && s.anyLayer === 0 && s.anyHide === 0, JSON.stringify(s?.state || (await snap())?.state));
  const altSmart = await shot('prose-alt-smart');
  await page.keyboard.press('Control+Alt+KeyT');
  await sleep(500);
  const altMono = await shot('prose-alt-mono');
  await page.keyboard.press('Control+Alt+KeyT');
  await sideBySide(ctx, altMono, altSmart, 'prose-compare-alt');
  T('select-window -t dev:editor');
  T('kill-window -t dev:top');
  s = await waitFor(async () => { const v = await snap(); return v && v.anyLayer > 0 ? v : null; }, 10000);
  check('back on the shell: prose again', !!s);

  // ---- Off from the Tools tray: nothing left ----
  await page.evaluate(() => { const tb = document.querySelector('webtmux-toolbar'); tb.toolsOpen = true; });
  await sleep(300);
  const clicked = await page.evaluate(() => {
    const b = document.querySelector('webtmux-toolbar').renderRoot.querySelector('[data-tool="tools.proseText"]');
    if (!b) return null;
    const on = b.classList.contains('on');
    b.click();
    return { on };
  });
  const sOff = await snap();   // at once, before any frame
  check('the Tools tray has the Aa switch, shown on while Smart', clicked?.on === true, JSON.stringify(clicked));
  check('Off restores xterm glyphs at once: no layer rows, no hidden rows', sOff.anyLayer === 0 && sOff.anyHide === 0, `layer ${sOff.anyLayer} hidden ${sOff.anyHide}`);
  await page.evaluate(() => { document.querySelector('webtmux-toolbar').toolsOpen = false; });

  // ---- the 🖱 menu rows ----
  await page.evaluate(() => { const tb = document.querySelector('webtmux-toolbar'); tb.toolsOpen = true; tb.mouseMenuOpen = true; });
  await sleep(300);
  const menuRows = await page.evaluate(() => [...document.querySelector('webtmux-toolbar').renderRoot.querySelectorAll('.mouse-menu [data-text]')].map((b) => b.dataset.text + (b.querySelector('.mark').textContent ? '*' : '')));
  check('the 🖱 menu offers Text: Monospace (ticked) / Smart', JSON.stringify(menuRows) === '["mono*","smart"]', JSON.stringify(menuRows));
  await page.evaluate(() => document.querySelector('webtmux-toolbar').renderRoot.querySelector('.mouse-menu [data-text="smart"]').click());
  await sleep(300);
  check('…and picking Smart there turns it on', (await ev(() => window.splitManager.proseText())) === 'smart');
  await page.evaluate(() => { const tb = document.querySelector('webtmux-toolbar'); tb.mouseMenuOpen = false; tb.toolsOpen = false; });

  // ---- the URL flag ----
  await page.goto(URL + '?prose=0');
  await waitUnit();
  check('?prose=0 overrides a stored Smart for the page', (await ev(() => window.splitManager.proseText())) === 'mono');
  await page.goto(URL + '?prose=1');
  await waitUnit();
  paintSample();
  s = await waitFor(async () => { const v = await snap(); return v && v.anyLayer > 0 ? v : null; });
  check('?prose=1 turns Smart on', !!s);

  // ---- WebGL: the setting is off and says why ----
  const gl = await page.evaluate(async () => {
    const { stateStore } = await import('/js/state-store.js');
    const { settings } = await import('/js/settings-registry.js');
    const was = stateStore.section('renderer').webgl;
    stateStore.patchSection('renderer', { webgl: true });
    const e = settings.snapshot().entries.find((x) => x.id === 'terminal.text');
    stateStore.patchSection('renderer', { webgl: was === undefined ? false : was });
    return e && { applies: e.applies, reason: e.reason };
  });
  check('with WebGL on, Terminal > Text is off and says why', gl?.applies === false && /WebGL/.test(gl?.reason || ''), JSON.stringify(gl));
  // Leave the stored choice as it was found: Monospace.
  await ev(() => window.splitManager.setProseText('mono'));

  await browser.close();
  console.log(`\nscreenshots: ${OUT}/prose-compare-inline.png ${OUT}/prose-compare-alt.png`);
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log('DRIVER CRASH', e); process.exit(2); });

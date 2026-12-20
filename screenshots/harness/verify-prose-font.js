// Verification driver for the prose font (item 278, phase 1 desktop prototype).
//
// Writes realistic output into a terminal — Claude's inline output with its input box,
// `git log`, `ls -l`, a compiler error, a man page excerpt, a markdown table — and an
// htop-like screen on the alternate screen, and saves Monospace vs Smart screenshots side
// by side in /src/.scratch-prose/ (outside screenshots/, which verify-page.sh resets).
//
// Checks:
//  - Smart text is on by default; off (monospace) draws nothing of its own: no layer rows, no hidden xterm row;
//  - ⌃⌥T turns Smart on: prose rows hide xterm's glyphs and the layer draws them in the
//    system UI font, each run's left edge at its monospace column (±1 px);
//  - table / box / columns rows are untouched (no layer row, xterm's glyphs visible);
//  - the mouse is translated back to cells: a real drag selects the drawn letters, a
//    double-click the drawn word, a program reading the mouse gets the drawn character's cell;
//  - copy mode stays prose: a click-drag into it leaves the letter under the pointer in place, the
//    copy-mode cursor and selection are drawn under the drawn letters; rectangle selection turns
//    the pane monospace with a glide to the cells and back (none with reduced motion);
//  - a selected row stays prose, the layer's highlight hugs the drawn letters, xterm's is
//    clipped off prose rows; copying a prose line gives exactly the terminal's text;
//  - cell backgrounds and a hovered link's underline are drawn under the drawn letters;
//  - the alternate screen (a full-screen program) is all monospace;
//  - the Tools tray button turns it Off at once: no layer rows and no hidden rows left;
//  - ?prose=1 / ?prose=0 switch it for the page; with WebGL on the setting is off and says why.
//  - Markdown marks: code spans monospace on a tint, **bold** bold, markers dimmed; Off (its own
//    setting, ?prose-md=0) removes them and leaves Smart on; copy text identical on and off;
//  - the phone preview: under a native host only the profile's proseText turns Smart (and marks)
//    on, the page's Text settings stay hidden, state.prose follows; selection and copy mode stay prose;
//  - the phone by finger (item 301): long press, handles, drag and copy-mode tap on the drawn letters;
//  - every fixture in test/fixtures/prose-fixtures.json (each user example) at the user's width:
//    runs on their anchors, cells on their cells, the manifest's expectations; gallery in
//    .scratch-prose/gallery/ (index.html).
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
  return ok;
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
  '-rwxr-xr-x  1 ann staff 120034 Nov 28 17:45 tmuxtogo',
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
printf '   1234 ann        20   0 1.2G  210M 48M S  12.0  2.6  1:02.33 node tmuxtogo                \\n'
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
  const hidden = rowEls.map((el, y) => (el.classList.contains('ttg-prose-hide') ? y : -1)).filter((y) => y >= 0);
  const cw = t._core._renderService.dimensions.css.cell.width;
  const layer = [...t.element.querySelectorAll('.ttg-prose-row')].map((r) => ({
    y: Number(r.dataset.row),
    runs: [...r.querySelectorAll('.ttg-prose-run')].map((s) => ({
      col: Number(s.dataset.col), end: Number(s.dataset.col) + Number(s.dataset.cells), anchor: s.dataset.anchor || 'left', x: Number(s.dataset.x),
      left: s.getBoundingClientRect().left - screen.left, right: s.getBoundingClientRect().right - screen.left,
      text: s.textContent, font: getComputedStyle(s).fontFamily,
    })),
    cells: [...r.querySelectorAll('.ttg-prose-cell')].map((c) => ({ col: Number(c.dataset.col), left: c.getBoundingClientRect().left - screen.left, text: c.textContent })),
  }));
  return { lines, hidden, layer, cw, cols: t.cols, rows: t.rows, state: u.prose?.state, anyHide: document.querySelectorAll('.ttg-prose-hide').length, anyLayer: document.querySelectorAll('.ttg-prose-row').length };
});

const rowOf = (s, re) => s.lines.findIndex((l) => re.test(l));
// How far a run (a chain, prose-classify.js rule 2) is from its anchor: its left edge from its
// first cell (pinned left), its right edge from its last cell's right edge (right), or its left
// edge from where it flows (after the monospace / right-anchored run before it, by its gap in
// friendly spaces: the layer's data-x, itself checked by the flow checks below).
const anchorOff = (r, cw) => (r.anchor === 'right' ? Math.abs(r.right - r.end * cw)
  : r.anchor === 'flow' ? Math.abs(r.left - r.x) : Math.abs(r.left - r.col * cw));
const anchorText = (r, cw) => (r.anchor === 'flow' ? `F${r.col}:${r.left.toFixed(1)}/${r.x.toFixed(1)}`
  : `${r.anchor === 'right' ? 'R' : ''}${r.col}:${(r.anchor === 'right' ? r.right : r.left).toFixed(1)}/${((r.anchor === 'right' ? r.end : r.col) * cw).toFixed(1)}`);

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

// Page coordinates of the character in column `col` of screen row `y` as the layer drew it:
// { x0, x1, y, cellX } — its drawn left and right edges, the row's middle, and where its cell
// starts (monospace).
const drawnChar = (y, col) => ev(([y, col]) => {
  const u = window.splitManager.focusedUnit;
  const t = u.terminal;
  const sr = t.element.querySelector('.xterm-screen').getBoundingClientRect();
  const b = u.prose.cellBox(y, col, sr);
  const cw = t._core._renderService.dimensions.css.cell.width;
  const ch = t._core._renderService.dimensions.css.cell.height;
  return b && { x0: sr.left + b.left, x1: sr.left + b.left + b.width, y: sr.top + (y + 0.5) * ch, cellX: sr.left + col * cw, cw, left: sr.left };
}, [y, col]);

// Out of copy mode with nothing selected (the unit's selection guard can put a selection back
// while copy mode is being entered, so this repeats until it holds).
const leaveCopy = () => waitFor(async () => {
  const done = await ev(() => {
    const u = window.splitManager.focusedUnit;
    if (u.inCopyMode) u.exitCopyMode();
    u.terminal.clearSelection();
    return !u.inCopyMode && !u.terminal.hasSelection();
  });
  if (!done) return null;
  await sleep(300);
  return ev(() => !window.splitManager.focusedUnit.terminal.hasSelection());
}, 5000);

async function mouseSection(y) {
  const line = (await snap()).lines[y];
  const a = line.indexOf('terminal');
  const dom = line.indexOf('DOM');
  const b = dom + 2;
  const ca = await drawnChar(y, a);
  const cb = await drawnChar(y, b);
  check('mouse: "terminal" and "DOM" are drawn more than a cell from their cells (else this check is blind)',
    !!ca && !!cb && Math.abs(ca.x0 - ca.cellX) > ca.cw && Math.abs(cb.x0 - cb.cellX) > cb.cw,
    JSON.stringify({ a: ca && (ca.x0 - ca.cellX).toFixed(1), b: cb && (cb.x0 - cb.cellX).toFixed(1), cw: ca?.cw }));
  if (!ca || !cb) return;
  await page.mouse.move(ca.x0 + 1, ca.y);
  await page.mouse.down();
  await sleep(30);
  // A drag enters tmux copy mode, which stays in the friendly font: the letter the drag
  // started on does not move at the transition (its drawn box before / after).
  await page.mouse.move((ca.x0 + cb.x1) / 2, ca.y, { steps: 8 });
  const inCopy = await waitFor(() => ev(() => { const u = window.splitManager.focusedUnit; return u.inCopyMode && !!u.layout?.activePaneInMode; }), 3000);
  await sleep(250);
  const ca2 = await drawnChar(y, a);
  const sNow = await snap();
  check('copy mode by click-drag: the pane stays in the friendly font (its row drawn by the layer)',
    !!inCopy && sNow.hidden.includes(y) && !sNow.state?.mono, JSON.stringify({ inCopy, state: sNow.state }));
  check('…and the letter under the pointer did not move at the transition (±0.5 px)', !!ca2 && Math.abs(ca2.x0 - ca.x0) <= 0.5 && Math.abs(ca2.x1 - ca.x1) <= 0.5,
    JSON.stringify({ before: [ca.x0, ca.x1], after: ca2 && [ca2.x0, ca2.x1] }));
  await page.mouse.move(cb.x1 - 1, cb.y, { steps: 8 });
  await sleep(60);
  await page.mouse.up();
  await sleep(250);
  const got = await ev(() => window.splitManager.focusedUnit.terminal.getSelection());
  const want = line.slice(a, b + 1);
  const naive = line.slice(Math.round((ca.x0 + 1 - ca.left) / ca.cw), Math.round((cb.x1 - 1 - cb.left) / cb.cw));
  check('mouse: a real drag over the drawn letters selects exactly them (xterm takes the translated events)',
    got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)} (by cells under the pointer: ${JSON.stringify(naive)})`);
  check('…and copy gives the terminal\'s text for them', got.length > 0 && line.includes(got));
  await leaveCopy();
  await waitFor(async () => { const v = await snap(); return v.hidden.includes(y) ? v : null; }, 3000);

  const r = line.indexOf('renderer', dom);
  const cr = await drawnChar(y, r + 3);
  if (cr) {
    await page.mouse.dblclick((cr.x0 + cr.x1) / 2, cr.y);
    await sleep(250);
    const w = await ev(() => window.splitManager.focusedUnit.terminal.getSelection());
    check('mouse: a double-click on the drawn "renderer" selects that word', w === 'renderer', JSON.stringify(w));
    await leaveCopy();
    await waitFor(async () => { const v = await snap(); return v.hidden.includes(y) ? v : null; }, 3000);
  } else check('mouse: "renderer" is drawn by the layer', false, JSON.stringify({ r, line: (await snap()).lines[y], dbg: await ev((y) => window.splitManager.focusedUnit.prose.debugInfo().rows[y], y) }));

  // A program reading the mouse (SGR reports echoed by the tty) gets the cell of the character
  // drawn under the click.
  fs.writeFileSync('/tmp/prose-mouse-echo.sh', [
    "printf '%s\\n\\n' 'The quick brown fox jumps over the lazy dog while the terminal keeps every column in place.'",
    "printf '\\033[?1000h\\033[?1006h'",
    'exec cat -v',
  ].join('\n') + '\n');
  T("send-keys -t dev:editor 'clear; bash /tmp/prose-mouse-echo.sh' Enter");
  let s2 = await waitFor(async () => {
    const v = await snap();
    const yy = rowOf(v, /^The quick brown fox/);
    return yy >= 0 && v.hidden.includes(yy) ? v : null;
  });
  const fy = s2 ? rowOf(s2, /^The quick brown fox/) : -1;
  const fl = s2 ? s2.lines[fy] : '';
  const col = fl.indexOf('column') + 3;
  const cc = fy >= 0 ? await drawnChar(fy, col) : null;
  check('mouse reports: the prose line is drawn by the layer, its "column" more than a cell from its cell',
    !!cc && Math.abs((cc.x0 + cc.x1) / 2 - (cc.cellX + cc.cw / 2)) > cc.cw, JSON.stringify(cc));
  if (cc) {
    await sleep(300);
    await page.mouse.move((cc.x0 + cc.x1) / 2, cc.y);
    await page.mouse.down();
    await sleep(60);
    await page.mouse.up();
    const rep = await waitFor(async () => {
      const v = await snap();
      const m = v.lines.join('\n').match(/\^\[\[<0;(\d+);(\d+)M/);
      return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
    }, 3000);
    check('mouse reports: a click on the drawn character reports its own cell to the program',
      !!rep && rep.x === col + 1 && rep.y === fy + 1, `${JSON.stringify(rep)} want x ${col + 1} y ${fy + 1}`);
  }
  T('send-keys -t dev:editor C-c');
  T("send-keys -t dev:editor \"printf '\\\\033[?1000l\\\\033[?1006l'; clear\" Enter");
  await sleep(500);
  paintSample();
  await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^\| Text/) >= 0 ? v : null; });
  await sleep(500);
}

// The page's own selection handles (selection-handles.js) on a prose row (user, 2026-12-03: "the
// selection we render ourselves — with the draggable end points — is still using the monospace
// calculation"). On the prose-chance fixture: select "The", drag the end handle (a real mouse)
// to the drawn end of "redraws": the handle at the drawn right edge of "s", the highlight from
// the drawn "T" to it, the selection (what Copy gives) exactly "The layer redraws". Proves
// itself: that edge is drawn more than a cell from its cell. Smart off: the handle on the cell
// edge (column / cols × screen width, as before) and the same text.
async function handlesSection() {
  const file = '/src/test/fixtures/prose-chance.txt';
  fs.writeFileSync('/tmp/prose-handles.sh', `clear\ncat ${file}\nprintf '\\033[40;1H'\nexec sleep infinity\n`);
  T("send-keys -t dev:editor 'bash /tmp/prose-handles.sh' Enter");
  const first = fs.readFileSync(file, 'utf8').split('\n')[0].trimEnd();
  let s = await waitFor(async () => { const v = await snap(); const y = rowOf(v, /^The layer redraws/); return y >= 0 && v.hidden.includes(y) && !v.lines.some((l) => l.includes('prose-handles.sh')) ? v : null; }, 8000);
  check('handles: the prose-chance fixture is on screen, its first row drawn by the layer', !!s);
  if (!s) return;
  await sleep(400);
  const y = rowOf(s, /^The layer redraws/);
  const line = s.lines[y];
  check('…the row is the fixture\'s text', line.trimEnd() === first, JSON.stringify(line.slice(0, 40)));
  const endCol = line.indexOf('redraws') + 'redraws'.length;          // boundary after "s"
  const want = line.slice(0, endCol);
  const handles = () => ev(() => {
    const out = {};
    for (const el of document.querySelectorAll('.ttg-sel-handle')) {
      if (el.style.display === 'none') continue;
      const r = el.getBoundingClientRect();
      out[el.dataset.which] = { x: r.left + r.width / 2, top: r.top, bar: parseFloat(el.style.getPropertyValue('--bar-top')), h: parseFloat(el.style.getPropertyValue('--bar-h')) };
    }
    return out;
  });
  const highlight = (yy) => ev((yy) => [...document.querySelectorAll(`.ttg-prose-row[data-row="${yy}"] .ttg-prose-sel`)].map((d) => { const r = d.getBoundingClientRect(); return { l: r.left, r: r.right }; }), yy);
  const selectThe = () => ev((y) => { const t = window.splitManager.focusedUnit.terminal; t.focus(); t.select(0, t.buffer.active.viewportY + y, 3); }, y);
  const drag = async (from, toX) => {
    const gy = from.top + from.bar + from.h / 2;                        // on the bar: the row's middle
    await page.mouse.move(from.x, gy);
    await page.mouse.down();
    await page.mouse.move(toX, gy, { steps: 12 });
    await sleep(60);
    await page.mouse.up();
    await sleep(400);                                                   // the unit's copy-mode repair (150 ms)
  };

  await selectThe();
  let h = await waitFor(async () => { const v = await handles(); return v.start && v.end ? v : null; }, 3000);
  const cT = await drawnChar(y, 0); const ce0 = await drawnChar(y, 2);
  check('handles: on a prose row they sit at the drawn edges of "The" (±1 px)', !!h && !!cT && !!ce0
    && Math.abs(h.start.x - cT.x0) <= 1 && Math.abs(h.end.x - ce0.x1) <= 1, JSON.stringify({ h, T: cT?.x0, e: ce0?.x1 }));
  const cs = await drawnChar(y, endCol - 1);
  check('handles: the drawn end of "redraws" is more than a cell from its cell edge (else this check is blind)',
    !!cs && Math.abs(cs.x1 - (cs.left + endCol * cs.cw)) > cs.cw, JSON.stringify(cs && { x1: cs.x1, cell: cs.left + endCol * cs.cw, cw: cs.cw }));
  if (h && cs) {
    await drag(h.end, cs.x1 - 1);
    const got = await ev(() => window.splitManager.focusedUnit.terminal.getSelection());
    check('handles: dragging the end to the drawn "s" of "redraws" selects exactly "The layer redraws" (what Copy gives)', got === want,
      `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
    h = await handles();
    const ca = await drawnChar(y, 0); const cb = await drawnChar(y, endCol - 1);
    check('…the end handle sits at the drawn right edge of "s" (±1 px)', !!h.end && !!cb && Math.abs(h.end.x - cb.x1) <= 1, JSON.stringify({ end: h.end?.x, s: cb?.x1 }));
    check('…the start handle stays at the drawn left edge of "T" (±1 px)', !!h.start && !!ca && Math.abs(h.start.x - ca.x0) <= 1, JSON.stringify({ start: h.start?.x, T: ca?.x0 }));
    const hl = await highlight(y);
    check('…the highlight hugs the drawn letters, "T" to "s" (±1 px)', hl.length === 1 && !!ca && !!cb && Math.abs(hl[0].l - ca.x0) <= 1 && Math.abs(hl[0].r - cb.x1) <= 1,
      JSON.stringify({ hl, T: ca?.x0, s: cb?.x1 }));
    // Back to "redr" (the pointer just short of the middle of the drawn "a": the boundary before it).
    const cA = await drawnChar(y, endCol - 3);
    await drag(h.end, cA.x0 + (cA.x1 - cA.x0) * 0.3);
    const got2 = await ev(() => window.splitManager.focusedUnit.terminal.getSelection());
    const h2 = await handles();
    const cr = await drawnChar(y, endCol - 4);
    check('handles: dragging back to the drawn "a" picks the boundary before it: "The layer redr", handle at the drawn "r" (±1 px)',
      got2 === line.slice(0, endCol - 3) && !!h2.end && Math.abs(h2.end.x - cr.x1) <= 1, JSON.stringify({ got2, end: h2.end?.x, r: cr?.x1 }));
  }
  await leaveCopy();

  // Smart off: the cell grid, exactly as before.
  await ev(() => window.splitManager.setProseText('mono'));
  s = await waitFor(async () => { const v = await snap(); return v.anyLayer === 0 ? v : null; }, 3000);
  await sleep(300);
  await selectThe();
  h = await waitFor(async () => { const v = await handles(); return v.start && v.end ? v : null; }, 3000);
  const g = await ev(() => { const t = window.splitManager.focusedUnit.terminal; const r = t.element.querySelector('.xterm-screen').getBoundingClientRect(); return { left: r.left, width: r.width, cols: t.cols }; });
  const gx = (c) => g.left + (c / g.cols) * g.width;
  check('Smart off: the handles sit on the cell edges of "The" (column / cols × screen width, ±0.5 px)', !!h && Math.abs(h.start.x - gx(0)) <= 0.5 && Math.abs(h.end.x - gx(3)) <= 0.5,
    JSON.stringify({ h, want: [gx(0), gx(3)] }));
  if (h) {
    await drag(h.end, gx(endCol) - 1);
    const got = await ev(() => window.splitManager.focusedUnit.terminal.getSelection());
    const h3 = await handles();
    check('Smart off: dragging the end to the cell edge after "redraws" selects "The layer redraws", the handle on that edge (±0.5 px)',
      got === want && !!h3.end && Math.abs(h3.end.x - gx(endCol)) <= 0.5, JSON.stringify({ got, end: h3.end?.x, want: gx(endCol) }));
  }
  await leaveCopy();
  await ev(() => window.splitManager.setProseText('smart'));
  T('send-keys -t dev:editor C-c');
  T("send-keys -t dev:editor 'clear' Enter");
  await sleep(300);
  paintSample();
  await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^\| Text/) >= 0 && v.anyLayer > 0 ? v : null; });
  await sleep(500);
}

// tmux copy mode on a prose line (item 278 step 5): the copy-mode cursor and selection are
// drawn under the drawn letters; rectangle selection turns the pane monospace with a glide
// from the drawn positions to the cells and back (none under prefers-reduced-motion).
async function copyModeSection(y) {
  const line = (await snap()).lines[y];
  const col = line.indexOf('renderer');
  const tmux = (args) => T(`send-keys -t dev:editor -X ${args}`);
  T('copy-mode -t dev:editor');
  await waitFor(() => ev(() => !!window.splitManager.focusedUnit.layout?.activePaneInMode), 3000);
  tmux("search-backward 'renderer setup'");
  // The cursor on the "r" of "renderer" on Claude's first line.
  const cur = await waitFor(async () => {
    const box = await ev((y) => { const d = document.querySelector(`.ttg-prose-row[data-row="${y}"] .ttg-prose-cursor`); if (!d) return null; const r = d.getBoundingClientRect(); return { l: r.left, r: r.right, from: Number(d.dataset.from), text: d.textContent, bg: getComputedStyle(d).backgroundColor }; }, y);
    return box && box.from === col ? box : null;
  }, 4000);
  const cr = await drawnChar(y, col);
  const s1 = await snap();
  check('copy mode: the cursor\'s row stays prose (no typing block while copy mode is on)', s1.hidden.includes(y) && !s1.state?.mono, JSON.stringify(s1.state));
  check('…the copy-mode cursor is drawn over the drawn letter (±1 px), xterm\'s hidden', !!cur && !!cr && Math.abs(cur.l - cr.x0) <= 1 && Math.abs(cur.r - cr.x1) <= 1
    && await ev(() => { const c = document.querySelector('.ttg-prose-hide .xterm-cursor'); return !c || getComputedStyle(c).opacity === '0'; }),
    JSON.stringify({ cur, cr, col, dbg: await ev(() => { const t = window.splitManager.focusedUnit.terminal; const b = t.buffer.active; const c = document.querySelector('.xterm-cursor'); return { cls: c?.className, row: c && [...c.parentNode.parentNode.children].indexOf(c.parentNode), x: b.cursorX, y: b.cursorY, cur: window.splitManager.focusedUnit.prose._cursor, n: document.querySelectorAll('.ttg-prose-cursor').length }; }) }));
  // A selection from "renderer" over two words: tmux draws it as cell backgrounds, the layer
  // under the drawn letters.
  tmux('begin-selection');
  tmux('next-word-end'); tmux('next-word-end');
  await sleep(500);
  const want = line.slice(col).match(/^\S+\s+\S+/)[0];
  const end = col + want.length;
  const bg = await waitFor(() => ev(([y, a, b]) => {
    const ds = [...document.querySelectorAll(`.ttg-prose-row[data-row="${y}"] .ttg-prose-bg`)].map((d) => ({ from: Number(d.dataset.from), to: Number(d.dataset.to), l: d.getBoundingClientRect().left, r: d.getBoundingClientRect().right }));
    const d = ds.find((x) => x.from === a && x.to >= b - 1);
    return d ? { d, ds } : null;
  }, [y, col, end]), 4000);
  const ce = bg ? await drawnChar(y, bg.d.to - 1) : null;
  check('…the copy-mode selection is drawn under the drawn letters (±1 px)', !!bg && !!cr && !!ce && Math.abs(bg.d.l - cr.x0) <= 1 && Math.abs(bg.d.r - ce.x1) <= 1,
    JSON.stringify({ bg, cr, ce, want }));
  await shot('prose-copymode-smart');

  // Rectangle selection: monospace, gliding to the cells.
  await ev(() => { window.splitManager.focusedUnit.prose.lastGlide = null; });
  tmux('rectangle-toggle');
  const g1 = await waitFor(() => ev(() => { const p = window.splitManager.focusedUnit.prose; return p.lastGlide ? { g: p.lastGlide, el: !!document.querySelector('.ttg-prose-glide'), state: p.state } : null; }), 4000);
  const s2 = await waitFor(async () => { const v = await snap(); return v.state?.mono && !v.state.gliding && v.anyLayer === 0 && v.anyHide === 0 ? v : null; }, 4000);
  const cy = g1?.g.sample?.y; const cc = g1?.g.sample?.col;
  check('rectangle selection: the letters glide from where they are drawn to their cells (sample letter more than a cell apart)',
    !!g1 && g1.g.dir === 'toCells' && g1.g.chars > 10 && g1.g.duration === 150 && !!g1.g.sample && Math.abs(g1.g.sample.to - cc * s1.cw) <= 0.5 && Math.abs(g1.g.sample.from - g1.g.sample.to) > s1.cw,
    JSON.stringify(g1));
  check('…then the pane is monospace (xterm draws it), the readout says why', !!s2 && s2.state.reason === 'rectangle selection', JSON.stringify((await snap()).state));
  await ev(() => { window.splitManager.focusedUnit.prose.lastGlide = null; });
  tmux('rectangle-toggle');
  const g2 = await waitFor(() => ev(() => window.splitManager.focusedUnit.prose.lastGlide), 4000);
  const s3 = await waitFor(async () => { const v = await snap(); return v.hidden.includes(y) && !v.state?.mono && !(await ev(() => !!document.querySelector('.ttg-prose-glide'))) ? v : null; }, 4000);
  check('rectangle off: prose again, the letters gliding back from their cells', !!g2 && g2.dir === 'fromCells' && !!s3 && Math.abs(g2.sample.from - g2.sample.col * s1.cw) <= 0.5,
    JSON.stringify({ g2, state: (await snap()).state }));
  // Reduced motion: instant both ways.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ev(() => { window.splitManager.focusedUnit.prose.lastGlide = null; });
  tmux('rectangle-toggle');
  const s4 = await waitFor(async () => { const v = await snap(); return v.state?.mono && v.anyLayer === 0 ? v : null; }, 4000);
  tmux('rectangle-toggle');
  const s5 = await waitFor(async () => { const v = await snap(); return v.hidden.includes(y) && !v.state?.mono ? v : null; }, 4000);
  check('with prefers-reduced-motion: rectangle selection on and off without a glide', !!s4 && !!s5 && (await ev(() => window.splitManager.focusedUnit.prose.lastGlide)) === null);
  await page.emulateMedia({ reducedMotion: null });
  tmux('cancel');
  await leaveCopy();
  await waitFor(async () => { const v = await snap(); return v.hidden.includes(y) ? v : null; }, 3000);
}

// Rule 2's column vote on the user's docker-usage table (test/fixtures/docker-usage.txt): NAME by
// its start; CPU %, MEM USAGE, NET I/O (rx/tx) and PIDS by their ends, every value and its header
// label ending on its column's last cell (±1 px); MEM % (values as wide as the header: a tie) by
// its start, on its first cell.
async function tableSection(ctx) {
  T("send-keys -t dev:editor 'clear; cat /src/test/fixtures/docker-usage.txt' Enter");
  let s = await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^tmuxtogo-ssh-test/) >= 0 && v.anyLayer > 0 ? v : null; });
  await sleep(500);
  s = await snap();
  const h = rowOf(s, /^NAME {10}/); const last = rowOf(s, /^tmuxtogo-ssh-test/);
  const bad = []; let n = 0;
  for (let y = h; y >= 0 && y <= last; y++) {
    const lr = s.layer.find((r) => r.y === y);
    if (!lr) { bad.push(`row ${y}: no layer row`); continue; }
    for (const r of lr.runs) {
      n++;
      // (A NET I/O "/" repeating in one column down 3+ rows is a column of its own, on its cell.)
      const want = r.col === 0 ? 'left' : (r.col >= 67 && r.end <= 72) || r.text === '/' ? 'left' : 'right';
      if (r.anchor !== want || anchorOff(r, s.cw) > 1) bad.push(`${y}:${anchorText(r, s.cw)} ${r.anchor}≠${want} ${JSON.stringify(r.text)}`);
    }
  }
  check('docker-usage table: NAME and MEM % by their starts, CPU % / MEM USAGE / NET I/O / PIDS by their ends, each on its cell (±1 px)',
    h >= 0 && n >= 13 * 6 && bad.length === 0, `${n} runs; ${bad.slice(0, 6).join(' · ')}`);
  const rule = rowOf(s, /^={20}/);
  check('…its ==== rules are art: monospace (xterm draws them)', rule >= 0 && !s.layer.find((r) => r.y === rule));
  await shot('prose-table-smart');
}

// Markdown marks (item 278 step 6; test/fixtures/readme-raw.txt): code spans in the terminal font on
// a tint, **bold** bold, markers dimmed; Terminal > Markdown marks off removes them and leaves Smart
// on; the false positives stay plain; copying a line gives the same text with the marks on and off.
async function markdownSection() {
  T("send-keys -t dev:editor 'clear; cat /src/test/fixtures/readme-raw.txt' Enter");
  let s = await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^tmuxtogo --port 8090 --enable/) >= 0 && v.anyLayer > 0 ? v : null; });
  await sleep(500);
  s = await snap();
  const yRun = rowOf(s, /^Run `go build/); const yNote = rowOf(s, /^\*\*Note:\*\*/); const yPow = rowOf(s, /^- Powers of two/);
  const marks = () => ev(([a, b, c]) => {
    const t = window.splitManager.focusedUnit.terminal;
    const of = (y) => [...document.querySelectorAll(`.ttg-prose-row[data-row="${y}"] [data-mark]`)].map((m) => {
      const cs = getComputedStyle(m);
      return { mark: m.dataset.mark, text: m.textContent, font: cs.fontFamily, weight: Number(cs.fontWeight), opacity: cs.opacity, bg: cs.backgroundColor };
    });
    return { run: of(a), note: of(b), pow: of(c), termFont: t.options.fontFamily };
  }, [yRun, yNote, yPow]);
  const copyLine = (y) => ev((y) => {
    const t = window.splitManager.focusedUnit.terminal;
    t.select(0, t.buffer.active.viewportY + y, t.cols);
    const got = t.getSelection();
    t.clearSelection();
    return got;
  }, y);
  const on = await marks();
  const code = on.run.filter((m) => m.mark === 'code');
  check('Markdown marks (on by default): `code` spans in the terminal font on a tint, their backticks dimmed',
    yRun >= 0 && code.map((m) => m.text).join('|') === 'go build ./...|./tmuxtogo --port 8090' && code.every((m) => m.font === on.termFont && m.bg !== 'rgba(0, 0, 0, 0)')
      && on.run.filter((m) => m.mark === 'tick').length === 4 && on.run.filter((m) => m.mark === 'tick').every((m) => m.opacity === '0.5'), JSON.stringify(on.run));
  const bold = on.note.find((m) => m.mark === 'bold');
  check('…**bold** drawn bold, its asterisks dimmed', !!bold && bold.text === 'Note:' && bold.weight >= 600 && on.note.filter((m) => m.mark === 'star').length === 2, JSON.stringify(on.note));
  check('…2**8, a *.md glob and a spaced backtick pair stay plain', yPow >= 0 && on.pow.length === 0, JSON.stringify(on.pow));
  s = await snap();
  const lr = s.layer.find((r) => r.y === yRun);
  check('…the marked line\'s runs stay on their anchors (±1 px)', !!lr && lr.runs.every((r) => anchorOff(r, s.cw) <= 1), lr && lr.runs.map((r) => anchorText(r, s.cw)).join(' '));
  const copyOn = [await copyLine(yRun), await copyLine(yNote)];
  await shot('prose-markdown-on');
  // Off: through the setting; Smart stays on.
  const setOff = await ev(async () => { const { settings } = await import(TTG_ASSETS + 'js/settings-registry.js'); return settings.set('terminal.proseMarks', false); });
  const off = await waitFor(async () => { const m = await marks(); return m.run.length === 0 && m.note.length === 0 ? m : null; }, 3000);
  s = await snap();
  check('Terminal > Markdown marks Off: no marks, Smart still on (the rows still drawn by the layer)',
    setOff === true && !!off && (await ev(() => window.splitManager.proseText())) === 'smart' && s.hidden.includes(yRun), JSON.stringify({ setOff, off, state: s.state }));
  const copyOff = [await copyLine(yRun), await copyLine(yNote)];
  check('…copying gives the same text with the marks on and off (the terminal\'s own)', JSON.stringify(copyOn) === JSON.stringify(copyOff) && copyOn[0].trimEnd() === s.lines[yRun].trimEnd(),
    JSON.stringify({ copyOn, copyOff }));
  await shot('prose-markdown-off');
  await ev(async () => { const { settings } = await import(TTG_ASSETS + 'js/settings-registry.js'); settings.set('terminal.proseMarks', true); });
  const back = await waitFor(async () => { const m = await marks(); return m.run.length ? m : null; }, 3000);
  check('…and On again draws them', !!back);
}

// Every fixture in test/fixtures/prose-fixtures.json (each user example, with its expectations as
// data; test/prose-fixtures.test.mjs checks the same entries against the classifier), rendered at
// the user's width in Monospace and Smart: every layer run on its anchor and every monospace cell
// on its cell (±1 px), the manifest's prose / mono rows, pinned runs, columns and typing block; a
// side-by-side per fixture in .scratch-prose/gallery/ (index.html lists them).
async function manifestSection(ctx) {
  const M = JSON.parse(fs.readFileSync('/src/test/fixtures/prose-fixtures.json', 'utf8'));
  fs.mkdirSync(`${OUT}/gallery`, { recursive: true });
  // The page's size before (each fixture resizes it to its width): put back at the end, so the
  // sections after this one see the screen they were written for, whatever the last fixture's width.
  const vp0 = page.viewportSize();
  const cols0 = (await snap()).cols;
  const shown = [];
  for (const f of M.fixtures) {
    const tag = `fixture ${f.name}`;
    // The page at the fixture's width (the pane follows the page).
    let s = await snap();
    for (let i = 0; i < 4 && s.cols !== f.width; i++) {
      const vw = page.viewportSize().width;
      await page.setViewportSize({ width: Math.round(vw + (f.width - s.cols) * s.cw + (f.width > s.cols ? 1 : -1)), height: 800 });
      s = await waitFor(async () => { const v = await snap(); return v && T('display -p -t dev:editor "#{pane_width}"').trim() === String(v.cols) ? v : null; }, 5000) || await snap();
    }
    if (!check(`${tag}: the page and the pane are ${f.width} columns wide`, s.cols === f.width && T('display -p -t dev:editor "#{pane_width}"').trim() === String(f.width), `${s.cols} cols`)) continue;
    const ph = Number(T('display -p -t dev:editor "#{pane_height}"').trim());
    const file = `/src/test/fixtures/${f.file}`;
    const lines = fs.readFileSync(file, 'utf8').replace(/\n$/, '').split('\n');
    const park = f.unit === false ? '' : f.cursor ? `printf '\\033[${f.cursor.row + 1};${f.cursor.col + 1}H'` : `printf '\\033[${ph};1H'`;
    fs.writeFileSync(`/tmp/pfx-${f.name}.sh`, `clear\ncat ${file}\n${park}\nexec sleep infinity\n`);
    T(`send-keys -t dev:editor 'bash /tmp/pfx-${f.name}.sh' Enter`);
    const lastText = f.unit === false ? null : lines[lines.length - 1].trim().slice(0, 20);
    s = await waitFor(async () => {
      const v = await snap();
      return v && v.anyLayer > 0 && (lastText === null || v.lines[lines.length - 1]?.includes(lastText)) && !v.lines.some((l) => l.includes(`pfx-${f.name}.sh`)) ? v : null;
    }, 8000);
    await sleep(600);
    s = await snap();
    const lr = (y) => s.layer.find((r) => r.y === y);
    const runsOf = (y) => lr(y)?.runs || [];
    const off = [];
    const rowsShown = f.unit === false ? s.rows : lines.length;
    for (let y = 0; y < rowsShown; y++) {
      for (const r of runsOf(y)) if (anchorOff(r, s.cw) > 1) off.push(`${y}:${anchorText(r, s.cw)} ${JSON.stringify(r.text.slice(0, 20))}`);
      for (const c of lr(y)?.cells || []) if (Math.abs(c.left - c.col * s.cw) > 1) off.push(`${y}:cell ${c.col} ${c.text} at ${c.left.toFixed(1)}`);
    }
    check(`${tag}: Smart draws rows, every run on its anchor and every monospace cell on its cell (±1 px)`, !!s && s.anyLayer > 0 && off.length === 0, off.slice(0, 6).join(' · '));
    const bad = [];
    for (const y of f.prose) if (!runsOf(y).length) bad.push(`row ${y} not prose`);
    for (const y of f.mono) if (runsOf(y).length) bad.push(`row ${y} not mono: ${runsOf(y).map((r) => r.text.slice(0, 12))}`);
    for (const [y, text, pin, kind = 'T'] of f.runs) {
      const c = s.lines[y].indexOf(text);
      if (c < 0) { bad.push(`row ${y}: no ${JSON.stringify(text)} on screen`); continue; }
      if (!lr(y)) continue;                                        // xterm's own row: on its cells
      if (kind !== 'T') {
        const cells = lr(y).cells.filter((x) => x.col >= c && x.col < c + text.length);
        if (pin === '~' ? cells.length > 0 : cells.length === 0) bad.push(`row ${y} ${JSON.stringify(text)}: ${pin === '~' ? 'drawn at its cells, not in the flow' : 'not drawn at its cells'}`);
        continue;
      }
      const r = pin === 'L' ? runsOf(y).find((x) => x.anchor === 'left' && x.col === c)
        : pin === 'R' ? runsOf(y).find((x) => x.anchor === 'right' && x.text.includes(text))
          : runsOf(y).find((x) => x.text.includes(text) && (x.anchor === 'flow' || x.col !== c));
      if (!r) bad.push(`row ${y} ${JSON.stringify(text)} ${pin}: ${runsOf(y).map((x) => anchorText(x, s.cw)).join(' ')}`);
    }
    for (const [edge, col, ys] of f.columns) {
      for (const y of ys) {
        if (!lr(y)) continue;
        const ok = runsOf(y).some((r) => (edge === 'start' ? r.col === col && r.anchor === 'left' : r.end === col && r.anchor === 'right'))
          || lr(y).cells.some((c) => c.col === (edge === 'start' ? col : col - 1));
        if (!ok) bad.push(`column ${edge} ${col} row ${y}: ${runsOf(y).map((x) => anchorText(x, s.cw)).join(' ')}`);
      }
    }
    if (f.typing) for (let y = f.typing[0]; y <= f.typing[1]; y++) if (lr(y)) bad.push(`typing row ${y} drawn by the layer`);
    check(`${tag}: the manifest's rows, runs, columns${f.typing ? ', typing block' : ''}`, bad.length === 0, bad.slice(0, 6).join(' · '));
    await shot(`gallery/${f.name}-smart`);
    await ev(() => window.splitManager.setProseText('mono'));
    await sleep(400);
    await shot(`gallery/${f.name}-mono`);
    await ev(() => window.splitManager.setProseText('smart'));
    await sideBySide(ctx, `${OUT}/gallery/${f.name}-mono.png`, `${OUT}/gallery/${f.name}-smart.png`, `gallery/${f.name}`);
    shown.push(f);
    T('send-keys -t dev:editor C-c');
    // A recording can leave the cursor hidden, the alternate screen or the mouse on: undo them.
    T(`send-keys -t dev:editor "printf '\\033[?25h\\033[?1049l\\033[?1000l\\033[?1002l\\033[?1003l\\033[?1006l\\033[0m'; clear" Enter`);
    await sleep(300);
  }
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  fs.writeFileSync(`${OUT}/gallery/index.html`, `<!doctype html><meta charset="utf-8"><title>Prose fixtures</title>
<body style="background:#111;color:#ddd;font:15px system-ui;margin:16px">${shown.map((f) => `<h2>${esc(f.name)}</h2><p>${esc(f.origin)}</p><img src="${esc(f.name)}.png" style="max-width:100%">`).join('\n')}</body>`);
  check('every manifest fixture is in the gallery', shown.length === M.fixtures.length, `${shown.length}/${M.fixtures.length}`);
  await page.setViewportSize(vp0);
  const back = await waitFor(async () => { const v = await snap(); return v && v.cols === cols0 && T('display -p -t dev:editor "#{pane_width}"').trim() === String(cols0) ? v : null; }, 5000);
  check('after the fixtures the page and the pane are back at their width', !!back, `${(await snap()).cols} cols, want ${cols0}`);
}

// ---- the phone preview (a native host's profile field proseText; prose-mode.js setHost) ----
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, as verify-host-bridge.js), fresh
// storage: without the flag Monospace and the page's own Text setting hidden; with it Smart and
// marks, state.prose 'on'; the touch fallbacks (selected rows and copy mode monospace); the field
// gone, Off again.
async function phonePreviewSection(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  await ctx.addInitScript(() => {
    window.__hostMsgs = [];
    window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
    window.__tmuxToGoHostInit = { v: 1, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'] } };
    try { localStorage.setItem('tmuxtogo-prose-text', 'smart'); } catch (e) { /* a stored desktop choice: ignored under a host */ }
  });
  const desk = page;
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR (hosted):', e.message));
  try {
    await page.goto(URL + '?prose=1');
    check('hosted: terminal is up', !!(await waitUnit()));
    paintSample();
    await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^\| Text/) >= 0 ? v : null; });
    await sleep(400);
    const lastState = () => ev(() => [...window.__hostMsgs].reverse().find((m) => m.type === 'state' || m.type === 'hello')?.state ?? null);
    const hello = await ev(() => window.__hostMsgs.find((m) => m.type === 'hello') || null);
    check('hosted: hello lists proseText and state.prose is off', !!hello?.features?.includes('proseText') && hello?.state?.prose === 'off', JSON.stringify(hello?.state?.prose));
    let s = await snap();
    check('hosted, no flag: Monospace whatever is stored or in the URL; nothing drawn', (await ev(() => window.splitManager.proseText())) === 'mono' && s.anyLayer === 0 && s.anyHide === 0, `layer ${s.anyLayer}`);
    const hidden = await ev(async () => {
      const { settings } = await import(TTG_ASSETS + 'js/settings-registry.js');
      const ids = settings.snapshot().entries.map((e) => e.id);
      return { text: ids.includes('terminal.text'), marks: ids.includes('terminal.proseMarks') };
    });
    check("hosted: the page's Text and Markdown marks settings stay hidden", !hidden.text && !hidden.marks, JSON.stringify(hidden));
    await page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());
    await page.keyboard.press('Control+Alt+KeyT');
    await sleep(300);
    check('hosted: the chord does not turn it on', (await ev(() => window.splitManager.proseText())) === 'mono');

    await ev(() => window.tmuxToGoHost.setProfile({ ...window.tmuxToGoHost.getProfile(), proseText: true }));
    s = await waitFor(async () => { const v = await snap(); return v && v.anyLayer > 0 ? v : null; });
    check('hosted, proseText: Smart on and the layer draws rows', !!s && (await ev(() => window.splitManager.proseText())) === 'smart', JSON.stringify(s?.state));
    check('hosted, proseText: Markdown marks on with it', (await ev(async () => (await import(TTG_ASSETS + 'js/prose-mode.js')).proseMode.md())) === true);
    const on = await waitFor(async () => ((await lastState())?.prose === 'on' ? true : null), 3000);
    check("hosted, proseText: state.prose 'on' reaches the host", !!on);
    check('hosted, proseText: the profile echo says so', (await ev(() => window.tmuxToGoHost.getProfile().proseText)) === true);

    // A native host's selection and copy mode stay prose, as on the desktop (item 301: the touch
    // paths map the finger through the layer; phoneTouchSection drives them with real touches).
    s = await snap();
    const y = s.layer.map((r) => r.y).find((r) => /I read the renderer/.test(s.lines[r]));
    await ev((y) => { const t = window.splitManager.focusedUnit.terminal; t.select(2, t.buffer.active.viewportY + y, 10); }, y);
    s = await waitFor(async () => { const v = await snap(); const n = await ev((y) => document.querySelectorAll(`.ttg-prose-row[data-row="${y}"] .ttg-prose-sel`).length, y); return v && n === 1 ? v : null; }, 3000);
    check('hosted: a selected row stays prose, the highlight drawn by the layer', !!s && s.hidden.includes(y), `row ${y}`);
    await ev(() => window.splitManager.focusedUnit.terminal.clearSelection());
    await ev(() => { const u = window.splitManager.focusedUnit; u.inCopyMode = true; });
    await sleep(500);
    s = await snap();
    check('hosted: copy mode stays prose', s.anyLayer > 0 && s.hidden.includes(y) && !s.state?.mono, JSON.stringify(s.state));
    await leaveCopy();

    await ev(() => { const p = window.tmuxToGoHost.getProfile(); delete p.proseText; window.tmuxToGoHost.setProfile(p); });
    s = await waitFor(async () => { const v = await snap(); return v && v.anyLayer === 0 && v.anyHide === 0 ? v : null; }, 3000);
    check('hosted, the field gone: Monospace again, nothing drawn', !!s && (await ev(() => window.splitManager.proseText())) === 'mono');
    const off = await waitFor(async () => ((await lastState())?.prose === 'off' ? true : null), 3000);
    check("hosted: state.prose 'off' reaches the host", !!off);
  } finally {
    await page.close();
    await ctx.close();
    page = desk;
  }
}

// ---- the phone, by finger (item 301) ----
// A phone-size touch context under a fake native host with proseText, real touches (CDP). On a
// long prose line a word near its end is drawn cells away from where the grid has it: a long
// press on the drawn word selects exactly that word and the row stays prose, the handles sit at
// its drawn edges, a drag extends to the word under the finger, and a tap in tmux copy mode
// selects the word that was tapped.
async function phoneTouchSection(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  await ctx.addInitScript(() => {
    window.__hostMsgs = [];
    window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
    window.__tmuxToGoHostInit = { v: 1, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], proseText: true } };
  });
  const desk = page;
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR (phone):', e.message));
  try {
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    await page.goto(URL);
    check('phone: terminal is up', !!(await waitUnit()));
    await sleep(1500);
    await ev(() => { const sb = window.splitManager.sidebar; if (sb) sb.collapsed = true; });
    let s = await waitFor(async () => { const v = await snap(); return v && T('display -p -t dev:editor "#{pane_width}"').trim() === String(v.cols) ? v : null; }, 8000);
    check('phone: the pane follows the screen', !!s, `${(await snap()).cols} cols`);
    s = await snap();
    // Narrow letters, so the friendly font draws the end of the line well left of its cells.
    const tail = ' target omega';
    const head = 'First, it is still little, if I list it, still, until it will fit'.slice(0, s.cols - tail.length - 2).replace(/[ ,]+$/, '');
    const text = head + tail;
    fs.writeFileSync('/tmp/prose-touch.txt', `\n\n\n${text}\n\n`);
    T("send-keys -t dev:editor C-c");
    T("send-keys -t dev:editor 'clear; cat /tmp/prose-touch.txt' Enter");
    s = await waitFor(async () => { const v = await snap(); const y = v ? v.lines.indexOf(text) : -1; return y >= 0 && v.hidden.includes(y) ? v : null; }, 10000);
    if (!check('phone: the long line is on screen and drawn in the friendly font', !!s, JSON.stringify((await snap()).lines.slice(0, 8)))) return;
    await sleep(600);
    s = await snap();
    const y = s.lines.indexOf(text);
    const a = text.indexOf('target'); const b = a + 'target'.length; const w2 = text.indexOf('omega');
    const first = await drawnChar(y, a); const last = await drawnChar(y, b - 1); const mid = await drawnChar(y, a + 2);
    const omegaEnd = await drawnChar(y, w2 + 4);
    const gridCol = mid ? Math.floor(((mid.x0 + mid.x1) / 2 - mid.left) / mid.cw) : -1;
    if (!check('phone: the finger on the drawn "target" is on another word by the cell grid (else this section is blind)',
      !!first && !!last && !!mid && !!omegaEnd && (gridCol < a || gridCol >= b), JSON.stringify({ a, gridCol, grid: text.slice(gridCol, gridCol + 6), x: mid?.x0, cellX: mid?.cellX }))) return;
    const sel = () => ev(() => window.splitManager.focusedUnit.terminal.getSelection());
    const handles = () => ev(() => {
      const out = {};
      for (const el of document.querySelectorAll('.ttg-sel-handle')) {
        if (el.style.display === 'none') continue;
        const r = el.getBoundingClientRect();
        out[el.dataset.which] = r.left + r.width / 2;
      }
      return out;
    });
    const mx = (mid.x0 + mid.x1) / 2;
    await touch('touchStart', [{ x: mx, y: mid.y }]);
    await sleep(650);
    await touch('touchEnd', []);
    await sleep(700);
    check('phone: a long press on the drawn "target" selects exactly that word', (await sel()) === 'target', JSON.stringify(await sel()));
    s = await snap();
    check('phone: the selected row stays prose and the word has not moved', s.hidden.includes(y) && Math.abs(((await drawnChar(y, a))?.x0 ?? -99) - first.x0) <= 0.5, JSON.stringify(s.state));
    const h = await waitFor(async () => { const v = await handles(); return v.start !== undefined && v.end !== undefined ? v : null; }, 3000);
    check('phone: the handles sit at the drawn edges of "target" (±1 px)', !!h && Math.abs(h.start - first.x0) <= 1 && Math.abs(h.end - last.x1) <= 1,
      JSON.stringify({ h, want: [first.x0, last.x1] }));
    await shot('prose-phone-touch-select');
    await leaveCopy();
    await ev(() => document.querySelector('.ttg-touch-bubble')?.remove());
    await sleep(900);

    // Hold on "target", then drag to just inside the right edge of the drawn "omega". Moving
    // starts after the page's hold (450 ms) and before Chromium's own (~500 ms).
    const to = omegaEnd.x1 - 1;
    await touch('touchStart', [{ x: mx, y: mid.y }]);
    await sleep(480);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x: mx + (to - mx) * i / 10, y: mid.y }]); await sleep(40); }
    await sleep(500);
    const inCopy = await ev(() => window.splitManager.focusedUnit.inCopyMode);
    s = await snap();
    check('phone: dragging (copy mode while dragging) keeps the row prose', inCopy === true && s.hidden.includes(y) && !s.state?.mono, JSON.stringify({ inCopy, state: s.state }));
    await touch('touchEnd', []);
    await sleep(700);
    check('phone: the drag extends to the word under the finger: "target omega"', (await sel()) === 'target omega', JSON.stringify(await sel()));
    await leaveCopy();
    await ev(() => document.querySelector('.ttg-touch-bubble')?.remove());
    await sleep(900);

    // A tap in tmux copy mode selects (tmux's own selection) the word at the tapped character.
    T('copy-mode -t dev:editor');
    await waitFor(() => ev(() => !!window.splitManager.focusedUnit.inCopyMode && !!window.splitManager.focusedUnit.layout?.activePaneInMode), 5000);
    await sleep(800);
    s = await snap();
    check('phone: copy mode stays prose', s.hidden.includes(y) && !s.state?.mono, JSON.stringify(s.state));
    const at = await drawnChar(y, a + 2);
    const tx = at ? (at.x0 + at.x1) / 2 : mx;
    await touch('touchStart', [{ x: tx, y: mid.y }]); await sleep(60); await touch('touchEnd', []);
    await sleep(1200);
    const inSel = T('display -p -t dev:editor "#{pane_in_mode}|#{selection_present}"').trim();
    let got = '';
    if (inSel === '1|1') { T('send-keys -t dev:editor -X copy-selection'); got = T('show-buffer').replace(/\n$/, ''); }
    check('phone: a copy-mode tap on the drawn "target" selects that word in tmux', got === 'target', JSON.stringify({ inSel, got }));
    T('send-keys -t dev:editor -X cancel');
    await leaveCopy();
  } finally {
    await page.close();
    await ctx.close();
    page = desk;
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  // PROSE_ONLY=phone-touch: that section alone (to show it failing on an older page).
  if (process.env.PROSE_ONLY === 'phone-touch') {
    await phoneTouchSection(browser);
    await browser.close();
    console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
    process.exit(failed ? 1 : 0);
  }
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

  // ---- on by default (item 302); then off ----
  check('Prose text is on by default', (await ev(() => window.splitManager.proseText())) === 'smart');
  await ev(() => window.splitManager.setProseText('mono'));
  await waitFor(async () => { const v = await snap(); return v && v.anyLayer === 0 && v.anyHide === 0 ? v : null; });
  s = await snap();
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
    check(`…each run of "${k}" is on its anchor cell (±1 px)`, lr.runs.every((r) => anchorOff(r, s.cw) <= 1), lr.runs.map((r) => anchorText(r, s.cw)).join(' '));
    check(`…in the friendly font`, lr.runs.every((r) => /system-ui/.test(r.font)), lr.runs[0]?.font);
    const line = s.lines[y];
    check(`…and the run texts are the terminal's text at those columns`, lr.runs.every((r) => line.slice(r.col).startsWith(r.text) || [...line].slice(r.col).join('').startsWith(r.text)),
      lr.runs.map((r) => JSON.stringify(r.text)).join(' '));
  }
  // Anchoring examples: the tool line's runs and the git message's indentation.
  const tool = layerRow(rows.tool);
  const hook = tool?.cells.find((c) => c.text === '⎿');
  // Its 2-space gaps line up with nothing above or below: the runs after them flow, so the
  // line is one chain from column 2 (rule 2).
  check('the ⎿ line: runs after 2-space gaps that line up with nothing flow — one chain from column 2', JSON.stringify(tool?.runs.map((r) => r.col)) === JSON.stringify([2]) && !hook, JSON.stringify(tool?.runs.map((r) => [r.col, r.text])));
  const boldInfo = await ev(() => {
    const sp = [...document.querySelectorAll('.ttg-prose-run span')].find((x) => x.textContent === 'Bash');
    return sp && { weight: getComputedStyle(sp).fontWeight, css: sp.style.cssText };
  });
  check('bold text (\\e[1m) is drawn bold in the system font', !!boldInfo && Number(boldInfo.weight) >= 600, JSON.stringify(boldInfo));
  check('the git message keeps its 4-column indent', layerRow(rows.gitmsg)?.runs[0]?.col === 4);
  // Per run (user, 2026-12-03): rows of only drawing characters or table rules are xterm's;
  // ls -l's columns and a table's cells are prose runs on their cells, with the art (the
  // permission bits) and the delimiters monospace at their cells.
  for (const k of ['rule', 'tableRule']) {
    check(`row "${k}" (drawing / table rule only) is untouched (xterm draws it, no layer row)`, !s.hidden.includes(rows[k]) && !layerRow(rows[k]));
  }
  for (const k of ['ls', 'ls2', 'tableHead', 'tableRow']) {
    const lr = layerRow(rows[k]);
    check(`row "${k}": its runs are prose, each on its anchor (±1 px)`, !!lr && lr.runs.length > 0 && lr.runs.every((r) => anchorOff(r, s.cw) <= 1),
      lr ? lr.runs.map((r) => anchorText(r, s.cw) + JSON.stringify(r.text)).join(' ') : 'no layer row');
    if (lr && k === 'ls') check(`…its monospace cells (the art) sit on their cells`, lr.cells.length > 0 && lr.cells.every((c) => Math.abs(c.left - c.col * s.cw) <= 1), JSON.stringify(lr.cells.slice(0, 4)));
  }
  // A markdown table's last | ends on the rule's last column: pinned by its end (right).
  // (Its column: the next row's closing | — the rule line above is a separator, rule 2.)
  check("a markdown table's closing | is pinned on its cell, in a column with the next row's", !!layerRow(rows.tableHead)?.runs.some((r) => r.col > 0 && r.text === '|' && r.anchor !== 'flow' && anchorOff(r, s.cw) <= 1),
    JSON.stringify(layerRow(rows.tableHead)?.runs.map((r) => [r.anchor, r.col, r.text])));
  check('ls -l: the permission bits are monospace (art), the size column right-anchored',
    !!layerRow(rows.ls)?.cells.some((c) => c.col === 0) && !!layerRow(rows.ls2)?.runs.some((r) => r.anchor === 'right' && /^160/.test(r.text)), JSON.stringify(layerRow(rows.ls2)?.runs.map((r) => [r.col, r.anchor, r.text])));

  // ---- the mouse: translated back to cells (phase 2, prose-mouse.js) ----
  // A real drag (page.mouse: trusted events) from the drawn "terminal" to the drawn "DOM" on
  // Claude's first line selects exactly those characters, though the friendly font has drawn
  // them cells away from where monospace would; a double-click on the drawn "renderer" selects
  // that word. Proves itself: the drawn letters are more than a cell from their cells, so the
  // cell under the pointer would have selected something else.
  await mouseSection(rows.claude1);
  await copyModeSection(rowOf(await snap(), /^⏺ I read the renderer/));

  // ---- selection: the row stays prose, the highlight hugs the drawn letters ----
  // (phase 2: the layer draws the selection on prose rows and clips xterm's to the monospace
  // rows.) Selecting "terminal uses xterm's DOM" on Claude's first line, then the whole line.
  {
    s = await snap();
    const y = rowOf(s, /^⏺ I read the renderer/);
    const line = s.lines[y];
    const a = line.indexOf('terminal'); const b = line.indexOf('DOM') + 3;
    await ev(([y, a, n]) => { const t = window.splitManager.focusedUnit.terminal; t.select(a, t.buffer.active.viewportY + y, n); }, [y, a, b - a]);
    await sleep(300);
    const ca = await drawnChar(y, a); const cb = await drawnChar(y, b - 1);
    const hl = await ev((y) => {
      const t = window.splitManager.focusedUnit.terminal;
      const sr = t.element.querySelector('.xterm-screen').getBoundingClientRect();
      const box = [...document.querySelectorAll(`.ttg-prose-row[data-row="${y}"] .ttg-prose-sel`)].map((d) => { const r = d.getBoundingClientRect(); return { l: r.left, r: r.right, bg: getComputedStyle(d).backgroundColor }; });
      const xs = [...t.element.querySelectorAll('.xterm-selection div')].map((d) => getComputedStyle(d).backgroundColor);
      return { box, clip: t.element.querySelector('.xterm-selection')?.style.clipPath || '', xs, text: t.getSelection(), left: sr.left, pos: t.getSelectionPosition() };
    }, y);
    const sSel = await snap();
    check('a selected row stays prose (the layer draws it)', sSel.hidden.includes(y) && !!sSel.layer.find((r) => r.y === y));
    check('…its highlight hugs the drawn letters, from "terminal" to "DOM" (±1 px)', hl.box.length === 1 && !!ca && !!cb
      && Math.abs(hl.box[0].l - ca.x0) <= 1 && Math.abs(hl.box[0].r - cb.x1) <= 1, JSON.stringify({ box: hl.box, ca, cb, y, a, b, sel: hl.pos, line: line.slice(0, 40), now: (await snap()).lines[y].slice(0, 40) }));
    check("…in xterm's selection colour, and xterm's own highlight is clipped off the prose rows", hl.box[0]?.bg === hl.xs[0] && /^path\(/.test(hl.clip),
      JSON.stringify({ layer: hl.box[0]?.bg, xterm: hl.xs[0], clip: hl.clip.slice(0, 60) }));
    check('…and the selection is the terminal\'s text', hl.text === line.slice(a, b), JSON.stringify(hl.text));
    const sel = await ev((y) => {
      const t = window.splitManager.focusedUnit.terminal;
      t.select(0, t.buffer.active.viewportY + y, t.cols);
      return { text: t.getSelection(), line: t.buffer.active.getLine(t.buffer.active.viewportY + y).translateToString(true) };
    }, y);
    await sleep(300);
    check('copying a prose line gives exactly the terminal text', sel.text.trimEnd() === sel.line.trimEnd(), JSON.stringify(sel.text.slice(0, 60)));
    await shot('prose-selection-smart');
    await ev(() => window.splitManager.focusedUnit.terminal.clearSelection());
    s = await waitFor(async () => { const v = await snap(); const d = await ev((y) => document.querySelectorAll(`.ttg-prose-row[data-row="${y}"] .ttg-prose-sel`).length, y); return v.hidden.includes(y) && d === 0 ? v : null; }, 3000);
    check('clearing the selection removes the highlight; the row stays prose', !!s);
  }
  await sideBySide(ctx, monoShot, smartShot, 'prose-compare-inline');

  // ---- the page's selection handles on a prose row ----
  await handlesSection();

  // ---- the alternate screen: all monospace ----
  fs.writeFileSync('/tmp/prose-alt.sh', ALT);
  T('new-window -t dev -n top "bash /tmp/prose-alt.sh"');
  T('select-window -t dev:top');
  // The screen-wide gate is OFF by default for the trial: the alternate screen does not
  // make the pane monospace, the per-run rules decide.
  s = await waitFor(async () => { const v = await snap(); return v && rowOf(v, /Just a sentence/) >= 0 && v.anyLayer > 0 ? v : null; }, 10000);
  check('gate off (the trial default): the alternate screen is not gated; its prose line is prose', !!s && s.hidden.includes(rowOf(s, /Just a sentence/)),
    JSON.stringify((await ev(() => window.splitManager.focusedUnit.prose.debugInfo()))?.info));
  await ev(() => import(TTG_ASSETS + 'js/prose-mode.js').then((m) => m.proseMode.setGate(true)));
  s = await waitFor(async () => { const v = await snap(); return v && rowOf(v, /Just a sentence/) >= 0 && v.state?.mono ? v : null; }, 10000);
  check('gate on: a full-screen program (alternate screen) is all monospace', !!s && s.anyLayer === 0 && s.anyHide === 0, JSON.stringify(s?.state || (await snap())?.state));
  const altSmart = await shot('prose-alt-smart');
  await page.keyboard.press('Control+Alt+KeyT');
  await sleep(500);
  const altMono = await shot('prose-alt-mono');
  await page.keyboard.press('Control+Alt+KeyT');
  await sideBySide(ctx, altMono, altSmart, 'prose-compare-alt');
  await ev(() => import(TTG_ASSETS + 'js/prose-mode.js').then((m) => m.proseMode.setGate(false)));
  T('select-window -t dev:editor');
  T('kill-window -t dev:top');
  s = await waitFor(async () => { const v = await snap(); return v && v.anyLayer > 0 ? v : null; }, 10000);
  check('back on the shell: prose again', !!s);

  // ---- fullscreen Claude (alternate screen + mouse), replayed from a real capture ----
  // fixtures/claude-fullscreen.raw is Claude Code 2.1.336's own output (tui: fullscreen,
  // against a local API stub, 110x36), recorded with `script`. A copy of sleep named
  // `claude` holds the pane afterwards, so tmux and the app key see a program called claude
  // with the alternate screen and mouse on — the prose-program exception must apply.
  const claudeShot = async (bin, win) => {
    fs.writeFileSync(`/tmp/prose-${win}.sh`, `mkdir -p /tmp/fakebin-${win} && cp /bin/sleep /tmp/fakebin-${win}/${bin}\ncat /src/screenshots/harness/fixtures/claude-fullscreen.raw\nexec /tmp/fakebin-${win}/${bin} infinity\n`);
    T(`new-window -t dev -n ${win} "bash /tmp/prose-${win}.sh"`);
    T(`select-window -t dev:${win}`);
    // And from the page, so a landing rule after a window closed elsewhere cannot keep the
    // view on another window.
    const wid = T(`display -p -t dev:${win} "#{window_id}"`).trim();
    await sleep(300);
    await ev((id) => window.splitManager.focusedUnit.selectWindowAs('pick', id), wid);
    return waitFor(async () => {
      const v = await snap();
      const d = await ev(() => window.splitManager.focusedUnit.prose.debugInfo());
      return v && rowOf(v, /I read the renderer setup/) >= 0 && d?.info?.alt && d?.info?.mouse && d.info.command === bin ? { v, d } : null;
    }, 15000);
  };
  let cl = await claudeShot('claude', 'claude');
  check('fullscreen Claude replayed: the pane is on the alternate screen with the mouse on, its program is claude',
    !!cl && cl.d.info.prose === true, JSON.stringify(cl?.d?.info || (await ev(() => window.splitManager.focusedUnit.prose.debugInfo()))?.info));
  if (cl) {
    await sleep(500);
    s = await snap();
    const d = await ev(() => window.splitManager.focusedUnit.prose.debugInfo());
    check('…the prose-program exception applies: the layer draws (not gated)', d.state.on && !d.state.mono && s.anyLayer > 0, JSON.stringify(d.state));
    const ans = rowOf(s, /I read the renderer setup/);
    const lr = layerRow(ans) || s.layer.find((r) => r.y === ans);
    check("…Claude's answer is drawn in the friendly font, each run on its anchor (±1 px)", !!lr && lr.runs.length > 0
      && lr.runs.every((r) => anchorOff(r, s.cw) <= 1 && /system-ui/.test(r.font)), JSON.stringify(lr?.runs?.slice(0, 3).map((r) => anchorText(r, s.cw) + r.text.slice(0, 20))));
    const tableRow = rowOf(s, /│\s*prose-layer\.js/);
    const tr = s.layer.find((r) => r.y === tableRow);
    check("…its box-drawn table: cell text prose on its cells, the bars monospace at theirs", !!tr && tr.runs.some((r) => r.text === 'prose-layer.js')
      && tr.runs.every((r) => anchorOff(r, s.cw) <= 1) && tr.cells.filter((c) => c.text === '│').length >= 3 && tr.cells.every((c) => Math.abs(c.left - c.col * s.cw) <= 1),
      JSON.stringify(tr && { runs: tr.runs.map((r) => r.text), bars: tr.cells.filter((c) => c.text === '│').length }));
    const frame = rowOf(s, /^\s*─{20,}/);
    check('…its rules stay monospace', frame >= 0 && !s.hidden.includes(frame), `row ${frame}`);
    const logo = rowOf(s, /Claude Code/);
    const logoRow = s.layer.find((r) => r.y === logo);
    check('…its logo row: the text is prose, the logo glyphs monospace at their cells', !!logoRow && logoRow.runs.some((r) => /Claude Code/.test(r.text))
      && logoRow.cells.length > 0 && logoRow.cells.every((c) => Math.abs(c.left - c.col * s.cw) <= 1), JSON.stringify(logoRow && { runs: logoRow.runs.map((r) => r.text), cells: logoRow.cells.length }));
    const smartC = await shot('prose-claude-smart');
    await page.keyboard.press('Control+Alt+Shift+KeyT');
    await sleep(400);
    const dbgText = await ev(() => document.querySelector('.ttg-prose-debug')?.textContent || '');
    check('⌃⌥⇧T shows the debug readout: the program, the flags and why per row', /program: claude/.test(dbgText) && /alternate screen yes/.test(dbgText) && /drawing/.test(dbgText), dbgText.slice(0, 200));
    await shot('prose-claude-debug');
    await page.keyboard.press('Control+Alt+Shift+KeyT');
    await page.keyboard.press('Control+Alt+KeyT');
    await sleep(500);
    const monoC = await shot('prose-claude-mono');
    await page.keyboard.press('Control+Alt+KeyT');
    await sideBySide(ctx, monoC, smartC, 'prose-compare-claude-fullscreen');
  }
  // The same screen from a program the server does not know as claude (Claude in a docker
  // container, before item 279): gated, and the readout says so. (Made before the claude
  // window goes, so the view moves to it rather than to wherever tmux falls back.)
  await ev(() => import(TTG_ASSETS + 'js/prose-mode.js').then((m) => m.proseMode.setGate(true)));
  cl = await claudeShot('docker', 'dock');
  T('kill-window -t dev:claude');
  if (!cl) console.log('panes:', T('list-panes -a -F "#{session_name}:#{window_name} #{pane_active} #{pane_current_command} alt=#{alternate_on} mouse=#{mouse_any_flag}"'));
  const dd = await ev(() => window.splitManager.focusedUnit.prose.debugInfo());
  check('gate on: the same fullscreen screen under an unrecognised program (docker): gated monospace, the readout names it',
    !!cl && dd.state.mono === true && /full-screen program/.test(dd.state.reason) && dd.info.prose === false, JSON.stringify({ state: dd.state, app: dd.info?.app, command: dd.info?.command }));
  await ev(() => import(TTG_ASSETS + 'js/prose-mode.js').then((m) => m.proseMode.setGate(false)));
  T('kill-window -t dev:dock');
  T('select-window -t dev:editor');
  await waitFor(async () => { const v = await snap(); return v && v.anyLayer > 0 ? v : null; }, 10000);

  // ---- the user's pastes at 168 columns: fullscreen Claude's bottom, a numbered list ----
  // (test/fixtures/*.txt, exactly as pasted). The page is made 168 columns wide so the right-
  // aligned text meets the right edge as it did on the user's screen.
  await page.setViewportSize({ width: 1280 + Math.ceil((168 - s.cols) * s.cw) + 2, height: 800 });
  await waitFor(async () => { const v = await snap(); return v && v.cols === 168 && T('display -p -t dev:editor "#{pane_width}"').trim() === '168' ? v : null; }, 10000);
  s = await snap();
  check('the page is 168 columns wide, and so is the pane', s.cols === 168, `${s.cols} cols, pane ${T('display -p -t dev:editor "#{pane_width}"').trim()}`);
  T("send-keys -t dev:editor 'clear; cat /src/test/fixtures/claude-bottom.txt; echo; cat /src/test/fixtures/numbered-list.txt; echo; cat /src/test/fixtures/diagrams.txt' Enter");
  s = await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^y = 10 \+ 3/) >= 0 && v.anyLayer > 0 ? v : null; });
  await sleep(500);
  s = await snap();
  if (s) {
    const L = (re) => rowOf(s, re);
    const lr = (y) => s.layer.find((r) => r.y === y);
    const allOnAnchor = (y) => !!lr(y) && lr(y).runs.length > 0 && lr(y).runs.every((r) => anchorOff(r, s.cw) <= 1);
    const rTh = L(/^\* Thundering/); const rUp = L(/✔ Update installed/); const rRule = L(/claude-cli-2 - iOS/); const rAsk = L(/^❯ do we need/);
    const rPerm = L(/bypass permissions/); const rMain = L(/^  ● main/); const rA1 = L(/Rewriting prose-layer/); const rA2 = L(/Checking log capture/);
    for (const [n, y] of [['1 spinner', rTh], ['2 update', rUp], ['4 prompt', rAsk], ['6 status', rPerm], ['8 main', rMain], ['9 agent', rA1], ['10 agent', rA2]]) {
      check(`Claude bottom line ${n}: prose, every run on its anchor (±1 px)`, allOnAnchor(y), lr(y) ? lr(y).runs.map((r) => anchorText(r, s.cw)).join(' ') : `row ${y}: no layer row`);
    }
    const up = lr(rUp)?.runs.find((r) => /Update installed/.test(r.text));
    check('…line 2 is right-anchored at the right edge (its last cell, column 166)', !!up && up.anchor === 'right' && up.end === 166, JSON.stringify(up && anchorText(up, s.cw)));
    const rule = lr(rRule);
    check("…the rule's ─ runs are monospace at their cells, its label prose", !!rule && rule.runs.some((r) => r.text === 'claude-cli-2 - iOS')
      && rule.cells.filter((c) => c.text === '─').length > 100 && rule.cells.every((c) => Math.abs(c.left - c.col * s.cw) <= 1), JSON.stringify(rule && { runs: rule.runs.map((r) => r.text), dashes: rule.cells.length }));
    const cols = (y) => (lr(y)?.runs || []).map((r) => [r.anchor, r.anchor === 'right' ? Math.round(r.right) : Math.round(r.left)]);
    const a1 = cols(rA1); const a2 = cols(rA2);
    // (Both time columns start on the same column, so they are pinned by their start.)
    check("…the agents table's columns line up in the friendly font",
      a1.length >= 3 && JSON.stringify(a1.map((x) => x[0])) === JSON.stringify(a2.map((x) => x[0])) && a1.every((x, i) => Math.abs(x[1] - a2[i][1]) <= 1),
      `${JSON.stringify(a1)} vs ${JSON.stringify(a2)}`);
    // The numbered list: every line prose; the quoted ─ and │ flow inline (not at their
    // cells: user, 2026-12-03, they opened holes); continuation lines left-anchored at column 5.
    const n1 = L(/^  1\. Drawing characters/); const n6 = L(/the right test case/);
    let listOk = n1 >= 0 && n6 > n1; const bad = [];
    for (let y = n1; listOk && y <= n6; y++) { if (!allOnAnchor(y)) bad.push(y); }
    check('numbered list: every line is prose, every run on its anchor (±1 px)', listOk && bad.length === 0, `rows ${n1}..${n6} bad ${bad}`);
    const monoCells = [];
    for (let y = n1; y <= n6; y++) for (const c of lr(y)?.cells || []) if (!/^\d$|^\.$/.test(c.text)) monoCells.push(c.text);
    check('…no cell of the list is monospace at its cell (besides markers that did not fit): the quoted ─ and │ flow inline', monoCells.length === 0, JSON.stringify(monoCells));
    const quoted = lr(n1 + 1);
    const qRun = quoted?.runs[0];
    const qSpans = await ev((y) => [...document.querySelectorAll(`.ttg-prose-row[data-row="${y}"] .ttg-prose-run span`)].filter((x) => /^[─│]$/.test(x.textContent)).map((x) => getComputedStyle(x).fontFamily), n1 + 1);
    check('…the line quoting ─ and │ is ONE run from column 5 (no hole), with ─ and │ in its text, drawn in the terminal font',
      quoted?.runs.length === 1 && qRun.col === 5 && qRun.text.includes('the ─ stretches') && qRun.text.includes('like │ text │,') && qSpans.length === 3 && qSpans.every((f) => !/system-ui/.test(f)),
      JSON.stringify({ runs: quoted?.runs.map((r) => [r.col, r.text.slice(0, 30)]), qSpans }));
    const cont = [n1 + 1, n1 + 2, n6].map((y) => lr(y)?.runs[0]);
    check('…continuation lines are left-anchored at column 5', cont.every((r) => r && r.col === 5 && r.anchor === 'left' && Math.abs(r.left - 5 * s.cw) <= 1), JSON.stringify(cont.map((r) => r && anchorText(r, s.cw))));
    const dbg = await ev(() => window.splitManager.focusedUnit.prose.debugInfo());
    check('…no line of either paste is gated or classed art/table', dbg.rows.slice(rTh, n6 + 1).every((r) => !r.why.some((w) => /gate|art|table/.test(w))), JSON.stringify(dbg.rows.slice(rTh, n6 + 1).map((r) => r.why)));
    // Diagrams (test/fixtures/diagrams.txt): borders line up with the frame above and below,
    // so they sit on their cells; labels and the arrow flow after the border before them.
    const rSrv = L(/│ server  │/);
    const lab = (y, t) => lr(y)?.runs.find((r) => r.text === t);
    for (const t of ['server', 'db']) {
      const r = lab(rSrv, t);
      check(`diagram: "${t}" flows after its border (its flow position ±1 px)`, !!r && r.anchor === 'flow' && anchorOff(r, s.cw) <= 1, JSON.stringify(r && anchorText(r, s.cw)));
    }
    const bars = lr(rSrv)?.cells.filter((c) => c.text === '│') || [];
    check('diagram: the four │ borders are monospace on their cells; the ───▶ arrow is drawn in the flow in the terminal font',
      bars.length === 4 && bars.every((c) => Math.abs(c.left - c.col * s.cw) <= 1) && !!lr(rSrv)?.runs.some((r) => r.text.includes('▶')), JSON.stringify({ bars: bars.map((c) => c.col), runs: lr(rSrv)?.runs.map((r) => r.text) }));
    // A flow position is the end of the run before it (on its cell) plus its gap in friendly spaces.
    const fsp = await ev(() => { const c = document.createElement('canvas').getContext('2d'); const t = window.splitManager.focusedUnit.terminal; c.font = `${t.options.fontWeight || 'normal'} ${t.options.fontSize}px ${getComputedStyle(t.element.querySelector('.ttg-prose')).fontFamily}`; return c.measureText(' ').width; });
    const srv = lab(rSrv, 'server');
    check('…"server" starts one friendly space after the │ at column 0', !!srv && Math.abs(srv.left - (1 * s.cw + fsp)) <= 1, JSON.stringify({ left: srv?.left, expect: s.cw + fsp }));
    for (const name of ['resources', 'js', 'prose-layer.js', 'index.html', 'README.md']) {
      const y = s.lines.findIndex((l) => /[├└]── /.test(l) && l.trimEnd().endsWith(name));
      const r = lr(y)?.runs.find((x) => x.text === name);
      check(`tree: "${name}" is prose on its anchor (pinned where it lines up, else flowing after its branch; ±1 px)`, !!r && anchorOff(r, s.cw) <= 1, JSON.stringify(r && anchorText(r, s.cw)));
    }
    for (const re of [/^x = 1 \+ 2/, /^y = 10 \+ 3/]) {
      const y = L(re);
      check(`the stack "${re.source.slice(1, 6)}…" in its box stays monospace (no prose run)`, y >= 0 && !(lr(y)?.runs.length), JSON.stringify(lr(y)?.runs));
    }
    await shot('prose-fixtures-smart');
    await ev(() => window.splitManager.setProseText('mono'));
    await sleep(400);
    await shot('prose-fixtures-mono');
    await ev(() => window.splitManager.setProseText('smart'));
    await sideBySide(ctx, `${OUT}/prose-fixtures-mono.png`, `${OUT}/prose-fixtures-smart.png`, 'prose-compare-fixtures');
  }
  await tableSection(ctx);
  await manifestSection(ctx);
  await markdownSection();
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(500);

  // ---- colours are xterm's own: light (cream) and dark (soft) themes ----
  // Default text on an ANSI-black cell, an inverse run, a bold run and a dim run: the layer
  // draws each in exactly the colour xterm chose for its span (theme, bold-as-bright, dim,
  // inverse, minimumContrastRatio). On cream (contrast floor 4.5) the dark-on-black text must
  // be readable.
  const SAMPLES = ['dark text on a black cell', 'an inverse run', 'a bold run', 'a dim run'];
  // (A blank line after it, so the prompt row below, being typed in, is apart from it.)
  fs.writeFileSync('/tmp/prose-colours.txt', `Plain prose with ${E}[40mdark text on a black cell${E}[0m in it, then ${E}[7man inverse run${E}[0m, ${E}[1ma bold run${E}[0m and ${E}[2ma dim run${E}[0m too.\n\n`);
  const parse = (c) => (c || '').match(/[\d.]+/g)?.slice(0, 3).map(Number) || null;
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  for (const [appearance, theme] of [['light', 'cream'], ['dark', 'soft']]) {
    await ev(async ([ap, th]) => {
      const { settings } = await import(TTG_ASSETS + 'js/settings-registry.js');
      settings.set('terminal.appearance', ap);
      settings.set(ap === 'light' ? 'terminal.lightTheme' : 'terminal.darkTheme', th);
    }, [appearance, theme]);
    T("send-keys -t dev:editor 'clear; cat /tmp/prose-colours.txt' Enter");
    await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^Plain prose with/) >= 0 && v.anyLayer > 0 ? v : null; });
    await sleep(600);
    const got = await ev((samples) => {
      const t = window.splitManager.focusedUnit.terminal;
      const find = (sel, text) => [...t.element.querySelectorAll(sel)].find((x) => x.children.length === 0 && x.textContent.includes(text));
      return samples.map((text) => {
        const xs = find('.xterm-rows span', text); const ls = find('.ttg-prose-run span', text);
        return { text, xterm: xs && getComputedStyle(xs).color, bg: xs && getComputedStyle(xs).backgroundColor, layer: ls && getComputedStyle(ls).color };
      });
    }, SAMPLES);
    for (const g of got) check(`${theme}: "${g.text}" — the layer's colour is exactly xterm's span colour`, !!g.layer && g.layer === g.xterm, `layer ${g.layer} xterm ${g.xterm}`);
    if (appearance === 'light') {
      const d = got[0];
      const r = parse(d.layer) && parse(d.bg) ? ratio(parse(d.layer), parse(d.bg)) : 0;
      check('cream: dark default text on a black cell is visible in Smart (contrast ≥ 4.5)', r >= 4.5, `${d.layer} on ${d.bg}: ${r.toFixed(2)}`);
      // Backgrounds are the layer's (phase 2): a box under the drawn letters of each, in xterm's
      // background colour; xterm's own (on cells) is hidden on the row; the text flows on.
      const sv = await snap();
      const by = rowOf(sv, /^Plain prose with/);
      const lineText = sv.lines[by] || '';
      const boxes = [];
      for (const text of ['dark text on a black cell', 'an inverse run']) {
        const c0 = lineText.indexOf(text); const c1 = c0 + text.length - 1;
        const d0 = await drawnChar(by, c0); const d1 = await drawnChar(by, c1);
        const bx = await ev(([y, c0, text]) => {
          const t = window.splitManager.focusedUnit.terminal;
          // The layer's box covering the text: its own stretch of background, or a wider one when
          // xterm draws one over the whole row (a mark's band, a decoration).
          const all = [...document.querySelectorAll(`.ttg-prose-row[data-row="${y}"] .ttg-prose-bg`)];
          const n = text.length;
          const d = all.find((x) => Number(x.dataset.from) <= c0 && Number(x.dataset.to) >= c0 + n);
          const xs = [...t.element.querySelectorAll('.xterm-rows span')].find((x) => x.children.length === 0 && x.textContent.includes(text));
          const r = d?.getBoundingClientRect();
          return { l: r?.left, r: r?.right, own: !!d && Number(d.dataset.from) === c0 && Number(d.dataset.to) === c0 + n, bg: d && getComputedStyle(d).backgroundColor, xbg: xs && getComputedStyle(xs).backgroundColor, xop: xs && getComputedStyle(xs).opacity, all: all.map((x) => x.dataset.from + '-' + x.dataset.to) };
        }, [by, c0, text]);
        boxes.push({ text, ...bx, from: d0?.x0, to: d1?.x1 });
      }
      check("text on its own background (ANSI-0 cell, inverse): the layer's box hugs the drawn letters (±1 px), in xterm's colour, xterm's hidden",
        boxes.every((b) => b.l !== undefined && (!b.own || (Math.abs(b.l - b.from) <= 1 && Math.abs(b.r - b.to) <= 1)) && b.l <= b.from + 1 && b.r >= b.to - 1 && b.bg === b.xbg && b.xop === '0'), JSON.stringify(boxes));
      const runsHere = sv.layer.find((r) => r.y === by)?.runs || [];
      check('…and the line is one chain (no cut where the background changes)', runsHere.length === 1, JSON.stringify(runsHere.map((r) => [r.col, r.text.slice(0, 20)])));
      await shot('prose-light-smart');
      await ev(() => window.splitManager.setProseText('mono'));
      await sleep(400);
      await shot('prose-light-mono');
      await ev(() => window.splitManager.setProseText('smart'));
    } else {
      await shot('prose-dark-colours-smart');
    }
  }
  await ev(async () => {
    const { settings } = await import(TTG_ASSETS + 'js/settings-registry.js');
    settings.set('terminal.appearance', 'system');
  });
  paintSample();

  // ---- a link under the pointer is underlined under the drawn letters ----
  // A link provider (as an add-on would register) for "every detail"; hovering its drawn
  // letters (the mouse translated back to cells) makes xterm underline the link's cells, and the
  // layer draws that underline under its own letters (xterm's is hidden on prose rows).
  {
    paintSample();
    await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^\| Text/) >= 0 ? v : null; });
    await sleep(400);
    await ev(() => {
      const t = window.splitManager.focusedUnit.terminal;
      window.__proseLinks?.dispose();
      window.__proseLinks = t.registerLinkProvider({ provideLinks(y, cb) {
        const line = t.buffer.active.getLine(y - 1)?.translateToString(true) || '';
        const i = line.indexOf('every detail');
        cb(i < 0 ? undefined : [{ range: { start: { x: i + 1, y }, end: { x: i + 12, y } }, text: 'every detail', activate() {} }]);
      } });
      t.write('\r\nRead the notes for every detail of the prose layer, then try it.\r\n\r\n');
    });
    const lv = await waitFor(async () => { const v = await snap(); const y = rowOf(v, /^Read the notes/); return y >= 0 && v.hidden.includes(y) ? v : null; }, 4000);
    const ly = lv ? rowOf(lv, /^Read the notes/) : -1;
    const lc = ly >= 0 ? lv.lines[ly].indexOf('every detail') + 3 : -1;
    const cl = ly >= 0 ? await drawnChar(ly, lc) : null;
    const under = () => ev((y) => [...document.querySelectorAll(`.ttg-prose-row[data-row="${y}"] .ttg-prose-run span`)]
      .filter((x) => /underline/.test(getComputedStyle(x).textDecorationLine)).map((x) => x.textContent).join(''), ly);
    const before = ly >= 0 ? await under() : null;
    if (cl) { await page.mouse.move(cl.x0 - 3, cl.y); await page.mouse.move((cl.x0 + cl.x1) / 2, cl.y, { steps: 3 }); }
    const after = cl ? await waitFor(async () => { const u = await under(); return u.includes('every detail') ? u : null; }, 3000) : null;
    check('a link: hovering its drawn letters underlines them in the layer (not before)', before === '' && after === 'every detail',
      JSON.stringify({ ly, before, after, cl: !!cl }));
    await page.mouse.move(2, 2);
    await ev(() => { window.__proseLinks?.dispose(); window.__proseLinks = null; });
    await sleep(300);
  }

  // ---- typing never makes a line jump: what is being typed is monospace (rule 3) ----
  // (user, 2026-12-03, after trying a drawn cursor: "go back to the line with the cursor always
  // monospace — except not just the line but the block"). "word␣␣" then "x" at a prompt under
  // the sample (a blank line between): the prompt row is xterm's own both times; the sample's
  // prose above stays prose.
  const promptState = async () => {
    const v = await snap();
    const y = v.lines.findIndex((l) => /# echo word {2}x?\s*$/.test(l));
    const d = await ev((y) => { const u = window.splitManager.focusedUnit; const b = u.terminal.buffer.active; return { why: u.prose.debugInfo().rows[y]?.why, cy: b.cursorY, cx: b.cursorX, rows: u.terminal.rows, pane: u.prose.state }; }, y);
    return { y, layer: !!v.layer.find((r) => r.y === y), hidden: v.hidden.includes(y), above: v.hidden.includes(rowOf(v, /^src\/app\.ts/)), d };
  };
  paintSample();
  await waitFor(async () => { const v = await snap(); return v && rowOf(v, /^\| Text/) >= 0 ? v : null; });
  await sleep(400);
  T("send-keys -t dev:editor -l 'echo word  '");
  await sleep(700);
  const t1 = await promptState();
  T("send-keys -t dev:editor -l 'x'");
  await sleep(700);
  const t2 = await promptState();
  T('send-keys -t dev:editor C-u');
  check('typing "word␣␣" then "x": the block being typed in is monospace both times (no layer row, xterm\'s glyphs)',
    t1.y >= 0 && t2.y === t1.y && !t1.layer && !t1.hidden && !t2.layer && !t2.hidden, JSON.stringify([t1, t2]));
  check('…the prose above the blank line stays prose', t1.above && t2.above, JSON.stringify([t1.above, t2.above]));
  const dbgT = await ev((y) => window.splitManager.focusedUnit.prose.debugInfo().rows[y]?.why, t1.y);
  check("…the readout says 'typing block'", JSON.stringify(dbgT) === '["typing block"]', JSON.stringify(dbgT));

  // ---- Off from the Tools tray: nothing left ----
  await page.evaluate(() => { const tb = document.querySelector('tmuxtogo-toolbar'); tb.toolsOpen = true; });
  await sleep(300);
  const clicked = await page.evaluate(() => {
    const b = document.querySelector('tmuxtogo-toolbar').renderRoot.querySelector('[data-tool="tools.proseText"]');
    if (!b) return null;
    const on = b.classList.contains('on');
    b.click();
    return { on };
  });
  const sOff = await snap();   // at once, before any frame
  check('the Tools tray has the Aa switch, shown on while Smart', clicked?.on === true, JSON.stringify(clicked));
  check('Off restores xterm glyphs at once: no layer rows, no hidden rows', sOff.anyLayer === 0 && sOff.anyHide === 0, `layer ${sOff.anyLayer} hidden ${sOff.anyHide}`);
  await page.evaluate(() => { document.querySelector('tmuxtogo-toolbar').toolsOpen = false; });

  // ---- the 🖱 menu rows ----
  await page.evaluate(() => { const tb = document.querySelector('tmuxtogo-toolbar'); tb.toolsOpen = true; tb.mouseMenuOpen = true; });
  await sleep(300);
  const menuRows = await page.evaluate(() => [...document.querySelector('tmuxtogo-toolbar').renderRoot.querySelectorAll('.mouse-menu [data-smart-text]')].map((b) => b.getAttribute('aria-pressed')));
  check('the 🖱 menu offers the one Prose text switch (off)', JSON.stringify(menuRows) === '["false"]', JSON.stringify(menuRows));
  await page.evaluate(() => document.querySelector('tmuxtogo-toolbar').renderRoot.querySelector('.mouse-menu [data-smart-text]').click());
  await sleep(300);
  check('…and picking Smart there turns it on', (await ev(() => window.splitManager.proseText())) === 'smart');
  await page.evaluate(() => { const tb = document.querySelector('tmuxtogo-toolbar'); tb.mouseMenuOpen = false; tb.toolsOpen = false; });

  // ---- the URL flag ----
  await page.goto(URL + '?prose=0');
  await waitUnit();
  check('?prose=0 overrides a stored Smart for the page', (await ev(() => window.splitManager.proseText())) === 'mono');
  await page.goto(URL + '?prose=1');
  await waitUnit();
  paintSample();
  s = await waitFor(async () => { const v = await snap(); return v && v.anyLayer > 0 ? v : null; });
  check('?prose=1 turns Smart on', !!s);
  await page.goto(URL + '?prose=1&prose-md=0');
  await waitUnit();
  check('?prose-md=0 turns Markdown marks off for the page, Smart untouched', (await ev(async () => {
    const { proseMode } = await import(TTG_ASSETS + 'js/prose-mode.js');
    return proseMode.md() === false && window.splitManager.proseText() === 'smart';
  })) === true);
  await page.goto(URL + '?prose=1');
  await waitUnit();
  paintSample();

  // ---- WebGL: the setting is off and says why ----
  const gl = await page.evaluate(async () => {
    const { stateStore } = await import(TTG_ASSETS + 'js/state-store.js');
    const { settings } = await import(TTG_ASSETS + 'js/settings-registry.js');
    const was = stateStore.section('renderer').webgl;
    stateStore.patchSection('renderer', { webgl: true });
    const e = settings.snapshot().entries.find((x) => x.id === 'terminal.text');
    stateStore.patchSection('renderer', { webgl: was === undefined ? false : was });
    return e && { applies: e.applies, reason: e.reason, group: e.group, section: e.section, help: e.help };
  });
  check('with WebGL on, Terminal > Text is off and says why', gl?.applies === false && /WebGL/.test(gl?.reason || ''), JSON.stringify(gl));
  check('item 353: the master switch is in Appearance > Terminal and its help says what it does', gl?.group === 'appearance' && gl?.section === 'Terminal' && /master switch/.test(gl?.help || '') && /Applications/.test(gl?.help || ''), JSON.stringify(gl));
  // Leave the switch off for what follows.
  await ev(() => window.splitManager.setProseText('mono'));

  await phonePreviewSection(browser);
  await ctx.close();
  await phoneTouchSection(browser);

  await browser.close();
  console.log(`\nscreenshots: ${OUT}/prose-compare-inline.png ${OUT}/prose-compare-alt.png ${OUT}/prose-compare-claude-fullscreen.png ${OUT}/prose-claude-debug.png ${OUT}/prose-compare-fixtures.png`);
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log('DRIVER CRASH', e); process.exit(2); });

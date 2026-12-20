// Verification driver for item 306: Smart text in captures (the reader view), through the same
// prose layer and switch as a live view. A desktop and a phone-sized touch page (under a native
// host, proseText on):
//  - a capture draws prose rows with the layer, only for the rows on screen;
//  - a mouse drag / double-click / long press on a word near a long line's end selects that
//    word (it is drawn more than a cell from its cells: else the check is blind); the highlight
//    and the handles sit at the drawn letters, a handle drag too; copy gives the capture's text;
//  - a wrapped logical line's second row likewise;
//  - find highlights sit on the drawn letters (the capture's, and the live view's);
//  - a marked line is banded across its row;
//  - "Always monospace" is decided by the application the capture was taken from, also after
//    the pane has gone on to another program and after a reload;
//  - Smart off: no layer, highlights back on the cells;
//  - scrolling a large capture: the cost of the layer's redraw per step, printed;
//  - full-size previews are Smart text too: the two-finger swipe's incoming page shows its
//    prose runs while it slides in (never a frame of it in monospace once its text is on
//    screen), where the settled terminal then draws them; Always monospace by the page's
//    application; a hover preview and the preview over a reader pane; costs printed.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (args) => execSync(`tmux -S /tmp/wt.sock ${args}`).toString();
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 400000).unref();
let page;
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return !!ok;
}
async function waitFor(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(100);
  }
}
const ev = (fn, arg) => page.evaluate(fn, arg);
// Run fn(reader, arg, splitManager) on the focused capture.
const rd = (fn, arg) => page.evaluate(([f, a]) => {
  const sm = window.splitManager;
  return (0, eval)(`(${f})`)(sm.findReader || sm.readers[sm.readers.length - 1], a, sm);
}, [fn.toString(), arg]);

// The capture's rows in view, which the layer draws, and its state.
const snap = () => rd((r) => {
  if (!r || !r._loaded || r._writing) return null;
  const t = r.terminal, b = t.buffer.active;
  const lines = [];
  for (let y = 0; y < t.rows; y++) lines.push(b.getLine(b.viewportY + y)?.translateToString(true) ?? '');
  const rows = [...t.element.querySelectorAll('.ttg-prose-row')].map((e) => Number(e.dataset.row));
  return { lines, rows, nrows: t.rows, cols: t.cols, length: b.length, vy: b.viewportY, state: r.prose?.state || null,
    hidden: t.element.querySelectorAll('.ttg-prose-hide').length, app: r.appKey ?? null };
});
// The drawn box of column `col` of row `y` of the capture, in page coordinates.
const drawnChar = (y, col) => rd((r, [y, col]) => {
  const t = r.terminal;
  const sr = t.element.querySelector('.xterm-screen').getBoundingClientRect();
  const b = r.prose?.cellBox(y, col, sr);
  const cw = t._core._renderService.dimensions.css.cell.width;
  const ch = t._core._renderService.dimensions.css.cell.height;
  return b ? { x0: sr.left + b.left, x1: sr.left + b.left + b.width, y: sr.top + (y + 0.5) * ch, cellX: sr.left + col * cw, cw, left: sr.left, ch, top: sr.top } : null;
}, [y, col]);
const selection = () => rd((r) => r.terminal.getSelection());
const clearSel = () => rd((r) => { r.terminal.clearSelection(); r._select?.handles?.hideAll(); });
const handles = () => ev(() => {
  const out = {};
  for (const el of document.querySelectorAll('.ttg-sel-handle')) {
    if (el.style.display === 'none') continue;
    const r = el.getBoundingClientRect();
    out[el.dataset.which] = { x: r.left + r.width / 2, top: r.top, bar: parseFloat(el.style.getPropertyValue('--bar-top')), h: parseFloat(el.style.getPropertyValue('--bar-h')) };
  }
  return out;
});
// The boxes drawn by class `cls` on row `y` of the capture (find highlights, the selection).
const boxes = (cls, y) => rd((r, [cls, y]) => {
  const sr = r.terminal.element.querySelector('.xterm-screen').getBoundingClientRect();
  const ch = r.terminal._core._renderService.dimensions.css.cell.height;
  const els = cls === 'find' ? [...r.terminal.element.querySelectorAll('.ttg-find-hl > div > div')]
    : [...r.terminal.element.querySelectorAll(`.ttg-prose-row[data-row="${y}"] .${cls}`)];
  return els.map((e) => e.getBoundingClientRect()).filter((b) => Math.floor((b.top + b.height / 2 - sr.top) / ch) === y).map((b) => ({ l: b.left, r: b.right }));
}, [cls, y]);
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

const TAIL = ' target omega';
const longLine = (cols) => 'First, it is still little, if I list it, still, until it will fit, little by little, till it is still, if little, I will list it, till it is filled, still little, until I will fill it, if it will fit, still, little'
  .repeat(2).slice(0, cols - TAIL.length - 2).replace(/[ ,]+$/, '') + TAIL;

// History, the long line, a wrapped logical line (its second row ends in "second finish"),
// and a few rows after, kept in view at the end.
function paint(cols, history) {
  const text = longLine(cols);
  const wrapped = `${longLine(cols).slice(0, -TAIL.length).padEnd(cols - 1, '.')} ${'Little by little, if I list it, it is still little, till it will fit'.slice(0, Math.max(10, cols - 20))} second finish`;
  const out = [];
  for (let i = 1; i <= history; i++) out.push(`History line ${i}: the reader keeps every line of the pane, as tmux wrapped it.`.slice(0, cols - 1));
  out.push('', text, '', wrapped, '', 'The last line of the sample.');
  fs.writeFileSync('/tmp/prose-cap.txt', out.join('\n') + '\n');
  T('send-keys -t dev:editor C-c');
  T("send-keys -t dev:editor 'clear; tmux -S /tmp/wt.sock clear-history; cat /tmp/prose-cap.txt' Enter");
  return text;
}

async function open(opts, host) {
  const browser = open.browser;
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, permissions: ['clipboard-read', 'clipboard-write'], ...opts });
  if (host) {
    await ctx.addInitScript(() => {
      window.__hostMsgs = [];
      window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
      window.__tmuxToGoHostInit = { v: 1, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], proseText: true, hostInput: true, insets: { top: 0, right: 0, bottom: 0, left: 0 }, sidebar: 'floating', twoFingerSwipe: true } };
    });
  }
  page = await ctx.newPage();
  page.on('pageerror', (e) => { failed++; console.log('FAIL  page error:', e.message); });
  await page.goto(URL);
  await waitFor(() => ev(() => window.splitManager?.focusedUnit?.terminal?.cols > 0), 15000);
  await sleep(1500);
  await ev(() => { const sb = window.splitManager.sidebar; if (sb) sb.collapsed = true; });
  await waitFor(() => ev((w) => String(window.splitManager.focusedUnit.terminal.cols) === w, T('display -p -t dev:editor "#{pane_width}"').trim()), 8000);
  await sleep(500);
  return ctx;
}

async function capture(text, history) {
  await waitFor(() => ev((text) => { const t = window.splitManager.focusedUnit.terminal, b = t.buffer.active; for (let i = 0; i < t.rows; i++) if (b.getLine(b.viewportY + i)?.translateToString(true) === text) return true; return false; }, text), 10000);
  await sleep(500);
  await ev(() => window.splitManager.openReader());
  return waitFor(async () => { const s = await snap(); return s && s.lines.includes(text) && s.length > history ? s : null; }, 12000);
}

// A window with a still screen of prose: window `build` of the session, its long line.
async function nextWindow(cols) {
  const text = longLine(cols);
  fs.writeFileSync('/tmp/prose-next.txt', `\n\nThe next window holds an answer in plain words.\n\n${text}\n\nIt waits here while the swipe brings it in.\n`);
  fs.writeFileSync('/tmp/prose-next.sh', "clear\ncat /tmp/prose-next.txt\nprintf '\\n\\n'\nexec sleep infinity\n");
  T('respawn-window -k -t dev:build "bash /tmp/prose-next.sh"');
  await sleep(800);
  return text;
}
const windowIdOf = (name) => T(`display -p -t dev:${name} "#{window_id}"`).trim();
const freshCaptures = async () => {
  await ev(() => window.splitManager.captureCache.request('all', true));
  await sleep(700);
};
// The prose runs of the row holding `needle` in terminal element `sel`'s layer, from the left
// of its own screen: [[col, left, right, text]], or null.
const runsOf = (sel, needle) => ev(([sel, needle]) => {
  const root = sel === 'live' ? window.splitManager.focusedUnit.terminal.element : document.querySelector(sel);
  if (!root) return null;
  const screen = root.querySelector('.xterm-screen')?.getBoundingClientRect();
  const row = [...root.querySelectorAll('.ttg-prose-row')].find((r) => r.textContent.includes(needle));
  if (!row || !screen) return null;
  return [...row.querySelectorAll('.ttg-prose-run')].map((s) => { const b = s.getBoundingClientRect(); return [Number(s.dataset.col), b.left - screen.left, b.right - screen.left, s.textContent]; });
}, [sel, needle]);

async function swipeSection(cdp) {
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const two = (x, y) => [{ x: x - 30, y, id: 1 }, { x: x + 30, y, id: 2 }];
  const cols = Number(T('display -p -t dev:editor "#{pane_width}"').trim());
  const text = await nextWindow(cols);
  T('select-window -t dev:editor');
  await waitFor(() => ev((id) => window.splitManager.focusedUnit.layout.activeWindowId === id, windowIdOf('editor')), 5000);
  await freshCaptures();
  const id = windowIdOf('build');
  const pageSel = `.ttg-feed-page[data-window="${id}"]`;
  const box = await ev(() => { const r = window.splitManager.focusedUnit.terminal.element.querySelector('.xterm-screen').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  // Frame by frame: is the incoming page's text on screen without its prose rows? And what
  // each layer redraw and each frame cost while the strip moves.
  await ev(async (sel) => {
    const { ProseLayer } = await import(TTG_ASSETS + 'js/prose-layer.js');
    const real = ProseLayer.prototype._paint;
    const w = window.__swipe = { costs: [], frames: [], mono: 0, shown: 0, on: true };
    ProseLayer.prototype._paint = function () {
      const page = !!this._term.element?.closest('.ttg-feed-page');
      const t0 = performance.now(); real.call(this);
      if (page) w.costs.push(performance.now() - t0);
    };
    let last = performance.now();
    const tick = () => {
      if (!w.on) return;
      const now = performance.now(); w.frames.push(now - last); last = now;
      const p = document.querySelector(sel);
      if (p) {
        const host = p.closest('.ttg-feed').getBoundingClientRect(); const r = p.getBoundingClientRect();
        const rows = [...p.querySelectorAll('.xterm-rows > div')];
        const seen = rows.some((d) => { const b = d.getBoundingClientRect(); return d.textContent.includes('next window holds') && b.top < host.bottom - 2 && b.bottom > host.top + 2; });
        if (seen) { w.shown++; if (!p.querySelector('.ttg-prose-row')) w.mono++; }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, pageSel);
  await touch('touchStart', two(box.x, box.y + 150));
  for (let i = 1; i <= 15; i++) { await touch('touchMove', two(box.x, box.y + 150 - i * 20)); await sleep(30); }
  const during = await waitFor(() => runsOf(pageSel, 'target omega'), 4000);
  const midway = await ev((sel) => { const p = document.querySelector(sel); if (!p) return null; const h = p.closest('.ttg-feed').getBoundingClientRect(); const r = p.getBoundingClientRect(); return { top: r.top - h.top, h: h.height }; }, pageSel);
  check('swipe: while the fingers move, the incoming page (partly in) shows its prose runs', !!during && !!midway && midway.top > 20 && midway.top < midway.h - 20, JSON.stringify({ during, midway }));
  await touch('touchEnd', []);
  const settled = await waitFor(() => ev((id) => window.splitManager.focusedUnit.layout.activeWindowId === id && !document.querySelector('.ttg-feed'), id), 6000);
  check('swipe: it settles on that window', !!settled);
  await sleep(900);
  const live = await waitFor(() => runsOf('live', 'target omega'), 4000);
  check('swipe: the settled terminal draws that line in the same runs as the incoming page did (±1 px)', !!live && !!during && live.length === during.length
    && live.every((r, i) => r[0] === during[i][0] && r[3] === during[i][3] && near(r[1], during[i][1]) && near(r[2], during[i][2])), JSON.stringify({ during, live }));
  const m = await ev(() => { const w = window.__swipe; w.on = false; const s = (a) => a.slice().sort((x, y) => x - y); const c = s(w.costs); const f = s(w.frames);
    return { shown: w.shown, mono: w.mono, paints: c.length, median: c[c.length >> 1] ?? null, max: c[c.length - 1] ?? null, frame: f[f.length >> 1], frame95: f[Math.floor(f.length * 0.95)], worst: f[f.length - 1], frames: f.length }; });
  console.log(`INFO  swipe: page prose redraws ${m.paints}, median ${m.median?.toFixed(1)} ms, max ${m.max?.toFixed(1)} ms; frames ${m.frames}, median ${m.frame?.toFixed(1)} ms, p95 ${m.frame95?.toFixed(1)} ms, worst ${m.worst?.toFixed(1)} ms; incoming page on screen ${m.shown} frames, ${m.mono} of them monospace`);
  check('swipe: no frame showed the incoming page\'s text in monospace', m.shown > 0 && m.mono === 0, JSON.stringify(m));
  check('swipe: preparing a page costs well under a frame budget (median < 25 ms)', m.paints > 0 && m.median < 25, JSON.stringify(m));

  // Always monospace by the page's application (the window runs sleep).
  T('select-window -t dev:editor');
  await waitFor(() => ev((id) => window.splitManager.focusedUnit.layout.activeWindowId === id, windowIdOf('editor')), 5000);
  const key = await ev((id) => window.splitManager.appOfWindow(id), id);
  await ev((k) => window.splitManager.setApplicationProse(k, 'mono'), key);
  await waitFor(() => ev((k) => (window.splitManager.applicationsLayer().applications || []).some((x) => x.key === k && x.prose === 'mono'), key), 6000);
  await freshCaptures();
  await touch('touchStart', two(box.x, box.y + 150));
  for (let i = 1; i <= 10; i++) { await touch('touchMove', two(box.x, box.y + 150 - i * 20)); await sleep(30); }
  const drawn = await waitFor(() => ev((sel) => (document.querySelector(sel)?.querySelector('.xterm-rows')?.textContent.includes('target') ? true : null), pageSel), 4000);
  await sleep(300);
  check(`swipe: with the incoming window's application ("${key}") set to Always monospace, its page stays monospace`,
    !!drawn && (await ev((sel) => document.querySelector(sel).querySelectorAll('.ttg-prose-row, .ttg-prose-hide').length, pageSel)) === 0, `${key} ${drawn}`);
  for (let i = 9; i >= 0; i--) { await touch('touchMove', two(box.x, box.y + 150 - i * 20)); await sleep(60); }
  await sleep(200);
  await touch('touchEnd', []);
  await waitFor(() => ev(() => !document.querySelector('.ttg-feed')), 6000);
  await ev((k) => window.splitManager.setApplicationProse(k, 'follow'), key);
  await sleep(500);
}

// The other full-size previews: a hover preview in the live pane's terminal.
async function hoverSection() {
  const cols = Number(T('display -p -t dev:editor "#{pane_width}"').trim());
  await nextWindow(cols);
  T('select-window -t dev:editor');
  await sleep(800);
  const id = windowIdOf('build');
  await ev((id) => window.splitManager.hover.enter(id, 'dev', null, '', { immediate: true }), id);
  // (The editor's own screen holds the long line too: wait for the previewed window's.)
  const runs = await waitFor(async () => ((await runsOf('live', 'next window holds')) ? runsOf('live', 'target omega') : null), 6000);
  await sleep(300);
  const typing = await ev(() => window.splitManager.focusedUnit.prose.debugInfo().rows.some((r) => r.why.includes('typing block')));
  check('hover preview: the previewed window is drawn in the friendly font, with no typing block', !!runs && !typing, JSON.stringify({ runs, typing }));
  await ev(() => window.splitManager.hover.cancel());
  await sleep(900);
  check('hover preview gone: the live screen is planned as itself again', await ev(() => !window.splitManager.focusedUnit._pictureOf));
}

async function desktop() {
  const ctx = await open({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const cols = Number(T('display -p -t dev:editor "#{pane_width}"').trim());
  const HISTORY = 1800;   // the first window keeps tmux's default 2000 lines
  const text = paint(cols, HISTORY);
  let s = await capture(text, HISTORY);
  if (!check('desktop: a capture of the window is open', !!s, JSON.stringify((await snap())?.lines.slice(-8)))) return ctx;
  s = await waitFor(async () => { const v = await snap(); return v.rows.includes(v.lines.indexOf(text)) ? v : null; }, 4000);
  if (!check('capture: its prose rows are drawn by the layer (the friendly font)', !!s, JSON.stringify((await snap()).state))) return ctx;
  check('…only the rows on screen are drawn, however long the copy', s.rows.length <= s.nrows && s.rows.every((y) => y >= 0 && y < s.nrows) && s.length > HISTORY,
    `${s.rows.length} layer rows, ${s.nrows} on screen, ${s.length} in the copy`);
  check('…and the copy knows the application it was taken from', !!s.app, `${s.app}`);
  await sleep(900);
  check('…writing nothing to the common state while that application follows the switch', await ev(async () => {
    const { commonStore } = await import(TTG_ASSETS + 'js/state-store.js');
    return Object.values(commonStore.section('captureApps')).filter(Boolean).length === 0;
  }));
  const y = s.lines.indexOf(text);
  const a = text.indexOf('target'); const b = a + 'target'.length;
  const first = await drawnChar(y, a); const last = await drawnChar(y, b - 1);
  if (!check('capture: "target" near the line\'s end is drawn more than two cells from its cells (else this is blind)',
    !!first && !!last && Math.abs(first.x0 - first.cellX) > 2 * first.cw, JSON.stringify(first))) return ctx;

  await page.mouse.move(first.x0 + 1, first.y);
  await page.mouse.down();
  await page.mouse.move(last.x1 - 1, last.y, { steps: 10 });
  await page.mouse.up();
  await sleep(300);
  check('mouse: a drag over the drawn "target" selects exactly it', (await selection()) === 'target', JSON.stringify(await selection()));
  const sel = await boxes('ttg-prose-sel', y);
  check('…the highlight hugs the drawn letters (±1 px)', sel.length === 1 && near(sel[0].l, first.x0) && near(sel[0].r, last.x1), JSON.stringify({ sel, first: first.x0, last: last.x1 }));
  let h = await waitFor(async () => { const v = await handles(); return v.start && v.end ? v : null; }, 3000);
  check('…the handles sit at its drawn edges (±1 px)', !!h && near(h.start.x, first.x0) && near(h.end.x, last.x1), JSON.stringify({ h, first: first.x0, last: last.x1 }));
  await rd((r) => r.terminal.focus());
  await ev(() => navigator.clipboard.writeText(''));
  await page.keyboard.press('Control+c');
  check('…and copy gives the capture\'s text', !!(await waitFor(async () => (await ev(() => navigator.clipboard.readText())) === 'target', 3000)), JSON.stringify(await ev(() => navigator.clipboard.readText())));
  await clearSel();
  await sleep(200);
  await page.mouse.dblclick((first.x0 + last.x1) / 2, first.y);
  await sleep(300);
  check('mouse: a double-click on the drawn "target" selects that word', (await selection()) === 'target', JSON.stringify(await selection()));
  await clearSel();

  // A wrapped logical line's second row.
  s = await snap();
  const wy = s.lines.findIndex((l) => l.endsWith('second finish'));
  const wc = wy >= 0 ? s.lines[wy].indexOf('finish') : -1;
  const w0 = wc >= 0 ? await drawnChar(wy, wc) : null; const w1 = wc >= 0 ? await drawnChar(wy, wc + 5) : null;
  if (check('wrapped line: its second row is drawn in the friendly font, "finish" away from its cells', !!w0 && !!w1 && Math.abs(w0.x0 - w0.cellX) > w0.cw, JSON.stringify({ wy, wc, w0 }))) {
    await page.mouse.dblclick((w0.x0 + w1.x1) / 2, w0.y);
    await sleep(300);
    check('…a double-click on the drawn word selects it', (await selection()) === 'finish', JSON.stringify(await selection()));
    await clearSel();
  }

  // Find highlights.
  await ev(() => window.splitManager.pins.add({ query: 'target' }));
  let f = await waitFor(async () => { const v = await boxes('find', y); return v.length === 1 && near(v[0].l, first.x0) && near(v[0].r, last.x1) ? v : null; }, 3000);
  check('find: the highlight sits on the drawn "target" (±1 px)', !!f, JSON.stringify({ got: await boxes('find', y), first: first.x0, last: last.x1 }));
  const live = () => ev(() => {
    const u = window.splitManager.units[0]; const t = u.terminal; const sr = t.element.querySelector('.xterm-screen').getBoundingClientRect();
    const ch = t._core._renderService.dimensions.css.cell.height; const buf = t.buffer.active;
    for (let y = 0; y < t.rows; y++) {
      const line = buf.getLine(buf.viewportY + y)?.translateToString(true) || ''; const c = line.indexOf('target omega');
      if (c < 0) continue;
      const p = u.prose.cellBox(y, c, sr); const q = u.prose.cellBox(y, c + 5, sr);
      const hl = [...t.element.querySelectorAll('.ttg-find-hl > div > div')].map((e) => e.getBoundingClientRect()).filter((r) => Math.floor((r.top + r.height / 2 - sr.top) / ch) === y);
      return p && q ? { want: [sr.left + p.left, sr.left + q.left + q.width], got: hl.map((r) => [r.left, r.right]) } : null;
    }
    return null;
  });

  // Marks.
  await rd((r, [y, a]) => r.terminal.select(a, r.terminal.buffer.active.viewportY + y, 6), [y, a]);
  await rd((r) => r.markHere());
  await clearSel();
  const mark = await waitFor(() => rd((r, y) => {
    const m = r.terminal.element.querySelector('.ttg-mark'); if (!m) return null;
    const sr = r.terminal.element.querySelector('.xterm-screen').getBoundingClientRect(); const b = m.getBoundingClientRect();
    const ch = r.terminal._core._renderService.dimensions.css.cell.height;
    return { row: Math.round((b.top - sr.top) / ch), w: b.width, sw: sr.width, y };
  }, y), 3000);
  check('mark: the marked prose line is banded across its row', !!mark && mark.row === y && Math.abs(mark.w - mark.sw) <= 2, JSON.stringify(mark));
  await rd((r) => r.markHere());

  // Scrolling a large copy: the layer's redraw per step.
  const perf = await rd(async (r) => {
    const t = r.terminal; const p = r.prose; const real = p._paint; const costs = []; let most = 0;
    p._paint = function () { const t0 = performance.now(); real.call(this); costs.push(performance.now() - t0); };
    const frame = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    t.scrollToBottom(); await frame(); costs.length = 0;
    for (let i = 0; i < 60; i++) { t.scrollLines(-3); await frame(); most = Math.max(most, t.element.querySelectorAll('.ttg-prose-row').length); }
    p._paint = real;
    const s = costs.slice().sort((x, y) => x - y);
    const out = { paints: s.length, median: s[s.length >> 1], p95: s[Math.floor(s.length * 0.95)], most, rows: t.rows, cols: t.cols, length: t.buffer.active.length };
    t.scrollToBottom(); await frame();
    return out;
  });
  console.log(`INFO  scrolling ${perf.length} rows at ${perf.cols}x${perf.rows}: ${perf.paints} redraws, median ${perf.median?.toFixed(1)} ms, p95 ${perf.p95?.toFixed(1)} ms`);
  check('scroll: the layer redraws the rows in view only, in well under a frame budget (median < 25 ms)', perf.paints > 0 && perf.most <= perf.rows && perf.median < 25, JSON.stringify(perf));
  await sleep(400);

  // Smart off: cells again; then on.
  await ev(() => window.splitManager.setProseText('mono'));
  f = await waitFor(async () => { const v = await snap(); const hl = await boxes('find', v.lines.indexOf(text)); return v.rows.length === 0 && v.hidden === 0 && hl.length === 1 && near(hl[0].l, first.cellX) ? hl : null; }, 4000);
  check('Smart off: no layer in the capture, the find highlight back on its cells', !!f, JSON.stringify({ s: (await snap()).state, hl: await boxes('find', y), cell: first.cellX }));
  await ev(() => window.splitManager.setProseText('smart'));
  check('Smart on again: drawn again', !!(await waitFor(async () => (await snap()).rows.length > 0, 4000)));

  // Always monospace is the application the capture was taken from.
  const app = (await snap()).app;
  T('send-keys -t dev:editor "clear; sleep 300" Enter');
  await waitFor(async () => T('display -p -t dev:editor "#{pane_current_command}"').trim() === 'sleep', 5000);
  await sleep(1500);
  await ev(() => window.splitManager.setApplicationProse('sleep', 'mono'));
  await waitFor(() => ev(() => (window.splitManager.applicationsLayer().applications || []).some((x) => x.key === 'sleep' && x.prose === 'mono')), 6000);
  await sleep(600);
  check(`override: the pane now runs "sleep", set to Always monospace; the capture of "${app}" stays in the friendly font`,
    app !== 'sleep' && (await snap()).rows.length > 0, JSON.stringify((await snap()).state));
  await ev((app) => window.splitManager.setApplicationProse(app, 'mono'), app);
  s = await waitFor(async () => { const v = await snap(); return v.rows.length === 0 && v.hidden === 0 ? v : null; }, 6000);
  check(`override: "${app}" set to Always monospace: its capture is monospace`, !!s && /Always monospace/.test(s.state?.reason || ''), JSON.stringify((await snap()).state));
  // Now that it matters, the capture's application is kept: wait for the write to land.
  const t0 = Date.now();
  const kept = await waitFor(() => ev(async (app) => { const { commonStore: c } = await import(TTG_ASSETS + 'js/state-store.js'); return Object.values(c.section('captureApps')).includes(app) && !c._pending.length && !c._dirty; }, app), 8000);
  check('override: the capture\'s application is now kept for a reload', !!kept, `${Date.now() - t0} ms`);
  console.log(`INFO  capture application kept after ${Date.now() - t0} ms more`);
  await sleep(500);
  await page.reload();
  await waitFor(() => ev(() => window.splitManager?.captures?.some((r) => r._loaded)), 20000);
  await ev(() => { const sm = window.splitManager; const sb = sm.sidebar; if (sb) sb.collapsed = true; const r = sm.captures.find((x) => x._loaded); if (!sm.readers.includes(r)) sm._showCapture(r); });
  s = await waitFor(async () => { const v = await snap(); return v && v.app === app ? v : null; }, 8000);
  await sleep(800);
  check('override: after a reload the capture read back keeps its application and stays monospace', !!s && (await snap()).rows.length === 0, JSON.stringify({ app: (await snap())?.app, state: (await snap())?.state }));
  // One save at a time: each is made from the layer the last layout brought back.
  for (const k of [app, 'sleep']) {
    await ev((k) => window.splitManager.setApplicationProse(k, 'follow'), k);
    await waitFor(() => ev((k) => !(window.splitManager.applicationsLayer().applications || []).some((x) => x.key === k && x.prose === 'mono'), k), 6000);
  }
  check('override: back to following the switch, it is drawn in the friendly font', !!(await waitFor(async () => (await snap()).rows.length > 0, 6000)), JSON.stringify((await snap()).state));

  // The live view's find highlight follows its drawn letters through the same mapping.
  await ev(() => { const sm = window.splitManager; for (const r of [...sm.captures]) sm.deleteCapture(`cap:${r.id}`); });
  T('send-keys -t dev:editor C-c');
  paint(cols, 5);
  await sleep(1200);
  await ev(() => { window.splitManager.pins.clear(); window.splitManager.pins.add({ query: 'target' }); });
  const lv = await waitFor(async () => { const v = await live(); return v && v.got.some((g) => near(g[0], v.want[0]) && near(g[1], v.want[1])) ? v : null; }, 5000);
  check('find on the live view: the highlight sits on the drawn "target" too (±1 px)', !!lv, JSON.stringify(await live()));
  await ev(() => window.splitManager.pins.clear());
  await hoverSection();
  return ctx;
}

async function phone() {
  const ctx = await open({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, true);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const cols = Number(T('display -p -t dev:editor "#{pane_width}"').trim());
  const text = paint(cols, 60);
  let s = await capture(text, 60);
  s = s && await waitFor(async () => { const v = await snap(); return v.rows.includes(v.lines.indexOf(text)) ? v : null; }, 5000);
  if (!check('phone (in the app, prose on): the capture is drawn in the friendly font', !!s, JSON.stringify(await snap()))) return ctx;
  await sleep(600);
  s = await snap();
  const y = s.lines.indexOf(text);
  const a = text.indexOf('target'); const b = a + 6; const o = text.indexOf('omega');
  const first = await drawnChar(y, a); const last = await drawnChar(y, b - 1); const mid = await drawnChar(y, a + 2); const end = await drawnChar(y, o + 4);
  const gridCol = mid ? Math.floor(((mid.x0 + mid.x1) / 2 - mid.left) / mid.cw) : -1;
  if (!check('phone: the finger on the drawn "target" is on another word by the cell grid (else this is blind)',
    !!first && !!end && (gridCol < a || gridCol >= b), JSON.stringify({ a, gridCol, grid: text.slice(gridCol, gridCol + 6) }))) return ctx;
  await touch('touchStart', [{ x: (mid.x0 + mid.x1) / 2, y: mid.y }]);
  await sleep(650);
  await touch('touchEnd', []);
  await sleep(500);
  check('phone: a long press on the drawn "target" selects exactly that word', (await selection()) === 'target', JSON.stringify(await selection()));
  const h = await waitFor(async () => { const v = await handles(); return v.start && v.end ? v : null; }, 3000);
  check('phone: the handles sit at the drawn edges of "target" (±1 px)', !!h && near(h.start.x, first.x0) && near(h.end.x, last.x1), JSON.stringify({ h, first: first.x0, last: last.x1 }));
  if (h) {
    // The finger on the end handle's knob, moved so its bar ends on the drawn end of "omega".
    const knob = { x: h.end.x, y: h.end.top + h.end.bar + h.end.h + 4 };
    await touch('touchStart', [knob]);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x: knob.x + (end.x1 - 1 - knob.x) * i / 10, y: knob.y }]); await sleep(30); }
    await touch('touchEnd', []);
    await sleep(500);
    check('phone: dragging the end handle to the drawn end of "omega" selects "target omega"', (await selection()) === 'target omega', JSON.stringify(await selection()));
  }
  const btn = await ev(() => { const el = document.querySelector('.ttg-touch-bubble button[data-action=copy]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  if (check('phone: the bubble offers Copy', !!btn)) {
    await ev(() => navigator.clipboard.writeText(''));
    await touch('touchStart', [btn]); await sleep(40); await touch('touchEnd', []);
    const got = await waitFor(async () => { const v = await ev(() => navigator.clipboard.readText()); return v || null; }, 3000);
    check('phone: Copy gives the capture\'s text', got === 'target omega', JSON.stringify(got));
  }
  await clearSel();
  // A drag on from a long press: from "target" to the drawn end of "omega".
  await touch('touchStart', [{ x: (mid.x0 + mid.x1) / 2, y: mid.y }]);
  await sleep(650);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [{ x: mid.x0 + (end.x1 - 1 - mid.x0) * i / 8, y: mid.y }]); await sleep(30); }
  await touch('touchEnd', []);
  await sleep(500);
  check('phone: long press and drag selects from "target" to the end of "omega"', (await selection()) === 'target omega', JSON.stringify(await selection()));
  await clearSel();
  await ev(() => window.splitManager.pins.add({ query: 'target' }));
  const f = await waitFor(async () => { const v = await boxes('find', y); return v.length === 1 && near(v[0].l, first.x0) && near(v[0].r, last.x1) ? v : null; }, 3000);
  check('phone: the find highlight sits on the drawn "target" (±1 px)', !!f, JSON.stringify({ got: await boxes('find', y), first: first.x0, last: last.x1 }));
  const point = await rd((r, [y, a]) => r.findPoint({ line: r.terminal.buffer.active.viewportY + y, col: a }), [y, a]);
  check('phone: the find bubble\'s point is on the drawn first letter', !!point && point.x >= first.x0 - 1 && point.x <= first.x1 + 1, JSON.stringify({ point, first }));
  check('phone: state.prose is on with the capture focused', (await ev(() => [...window.__hostMsgs].reverse().find((m) => m.type === 'state' || m.type === 'hello')?.state?.prose)) === 'on');
  await ev(() => { const sm = window.splitManager; sm.pins.clear(); for (const r of [...sm.captures]) sm.deleteCapture(`cap:${r.id}`); });
  await sleep(500);
  return ctx;
}

// The swipe, on a phone page of its own (in the app, prose on).
async function swipe() {
  const ctx = await open({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, true);
  await swipeSection(await ctx.newCDPSession(page));
  return ctx;
}

(async () => {
  open.browser = await chromium.launch();
  try {
    await (await desktop()).close();
    await (await phone()).close();
    await (await swipe()).close();
  } catch (e) {
    failed++;
    console.log('FAIL  driver error:', e.stack);
  }
  await open.browser.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();

// Verification driver for copy and paste on a phone: long-press to select, the
// floating [Copy] [Copy and Paste] [Mark] bubble ([Paste] with no selection), Paste on each clipboard-list entry, the bottom
// bar's Paste, the paste box when the clipboard cannot be read, and the
// "Tap to copy" prompt for a copy that arrived from inside the terminal.
//
// Real touch input via CDP, in a phone-sized touch context. The clipboard is
// checked by reading it back (permissions granted), and pastes by what lands at
// the shell prompt.
//
// Run exactly like run.sh does, with DRIVER=verify-touch-copy.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page, cdp;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const unit = (fn, arg) => page.evaluate(([f, a]) => {
  const u = window.splitManager?.focusedUnit || window.tmuxtogo;
  return eval(f)(u, a);
}, [fn.toString(), arg]);
const selection = () => unit((u) => u.terminal.getSelection());
const inCopy = () => unit((u) => u.inCopyMode);
const lines = () => unit((u) => {
  const b = u.terminal.buffer.active, out = [];
  for (let i = 0; i < u.terminal.rows; i++) out.push(b.getLine(b.viewportY + i)?.translateToString(true) || '');
  return out;
});
const clip = () => page.evaluate(() => navigator.clipboard.readText());
const setClip = (s) => page.evaluate((t) => navigator.clipboard.writeText(t), s);
const bubble = () => page.evaluate(() => {
  const el = document.querySelector('.ttg-touch-bubble');
  if (!el) return null;
  return { actions: Array.from(el.querySelectorAll('button')).map((b) => b.dataset.action), text: el.textContent };
});

async function geom() {
  const box = await page.locator('.xterm-screen').first().boundingBox();
  const { rows, cols } = await unit((u) => ({ rows: u.terminal.rows, cols: u.terminal.cols }));
  return { box, cellW: box.width / cols, cellH: box.height / rows };
}
// The point on the character of cell (row, col) as it is drawn: Smart text is on by default
// (item 302), so on a prose row the letter is not where the cell grid has it (prose-layer.js
// cellBox measures the drawn letter); elsewhere, the cell. `at`: how far across it.
async function cellPoint(row, col, at = 0.5) {
  const { box, cellW, cellH } = await geom();
  const d = await unit((u, [y, x]) => {
    const t = u.terminal, screen = t.element.querySelector('.xterm-screen');
    const rows = t.element.querySelector('.xterm-rows');
    if (!rows?.children[y]?.classList.contains('ttg-prose-hide')) return null;
    return u.prose.cellBox(y, x, screen.getBoundingClientRect()) || { missing: true };
  }, [row, col]);
  if (d?.missing) throw new Error(`prose row ${row}: no drawn character at col ${col}`);
  const x = d ? box.x + d.left + at * d.width : box.x + (col + at) * cellW;
  return { x, y: box.y + (row + 0.5) * cellH, prose: !!d, gridCol: Math.floor((x - box.x) / cellW) };
}
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
async function tapAt(x, y) {
  await touch('touchStart', [{ x, y }]); await sleep(40); await touch('touchEnd', []); await sleep(250);
}
async function tapSelector(sel) {
  await page.locator(sel).first().scrollIntoViewIfNeeded();
  await sleep(200);
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error('no ' + sel);
  await tapAt(b.x + b.width / 2, b.y + b.height / 2);
}
async function longPress(p, to = null) {
  await touch('touchStart', [{ x: p.x, y: p.y }]);
  await sleep(650);
  if (to) {
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', [{ x: p.x + (to.x - p.x) * i / 10, y: p.y + (to.y - p.y) * i / 10 }]);
      await sleep(40);
    }
  }
  await touch('touchEnd', []);
  await sleep(450);
}
function rowOf(ls, needle) { for (let i = ls.length - 1; i >= 0; i--) if (ls[i].includes(needle) && !ls[i].includes('echo')) return i; return -1; }
// What has been typed at the prompt: the text after the last "# " in the last two
// non-empty rows (joined, because on a ~45-column phone screen a pasted command
// wraps onto the next row). Never the output above the prompt.
const promptLine = async () => {
  const ls = (await lines()).filter((l) => l.trim());
  const tail = ls.slice(-2).join('');
  const i = tail.lastIndexOf('# ');
  return i >= 0 ? tail.slice(i + 2) : '';
};
async function clearPrompt() {
  await unit((u) => { if (u.inCopyMode) u.exitCopyMode(); u.sendInput('\x15'); });   // Ctrl-U
  await sleep(500);
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    permissions: ['clipboard-read', 'clipboard-write'],
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  page.on('dialog', (d) => { console.log('DIALOG', d.message()); d.dismiss(); });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = true; });
  await sleep(600);
  check('the page reports a coarse pointer', await page.evaluate(() => matchMedia('(pointer: coarse)').matches));

  await unit((u) => u.terminal.focus());
  await page.keyboard.type("clear; echo HELLO-WORLD-123 alpha beta gamma");
  await page.keyboard.press('Enter');
  await sleep(1200);
  let ls = await lines();
  const row = rowOf(ls, 'HELLO-WORLD-123');
  check('marker line is on screen', row >= 0, JSON.stringify(ls.slice(0, 3)));

  if (process.env.VERBOSE) {
    page.on('console', (m) => console.log('CONSOLE', m.text()));
    await unit((u) => {
      const o1 = u._touchSelectStart.bind(u), o3 = u._touchSelectEnd.bind(u);
      u._touchSelectStart = (x, y) => { console.log('HOLD', x|0, y|0); return o1(x, y); };
      u._touchSelectEnd = (x, y) => { console.log('END', JSON.stringify(u.terminal.getSelection())); return o3(x, y); };
      u.terminal.onSelectionChange(() => console.log('selchange', JSON.stringify(u.terminal.getSelection())));
    });
    await page.evaluate(() => { let mv = 0; for (const t of ['mousedown','mouseup','click','touchend','touchcancel','touchstart','touchmove']) document.addEventListener(t, (e) => { if (t === 'touchmove' && (++mv % 4)) return; console.log('EVT', t, e.target.className || e.target.tagName); }, true); });
  }
  // 1+2. Hold on a word: it is selected, and the bubble offers Copy and Paste.
  await longPress(await cellPoint(row, 4));
  check('a long-press selects the word under the finger', (await selection()) === 'HELLO-WORLD-123', JSON.stringify(await selection()));
  let b = await bubble();
  check('with a selection the bubble offers Copy, Copy and Paste, Mark (no Paste)', !!b && b.actions.join() === 'copy,copypaste,mark' && /Copy and Paste/.test(b.text), JSON.stringify(b));
  check('a hold that never moved did not enter copy mode', (await inCopy()) === false);
  await tapSelector('.ttg-touch-bubble button[data-action=copy]');
  check('Copy puts the selection on the clipboard', (await clip()) === 'HELLO-WORLD-123', JSON.stringify(await clip()));
  check('…and clears the selection', !(await selection()));
  await sleep(1000);
  check('…and the bubble goes', !(await bubble()));

  // Copy and Paste: copies the selection (clipboard + copy buffers) and types it at the prompt.
  await clearPrompt();
  ls = await lines();
  await longPress(await cellPoint(rowOf(ls, 'HELLO-WORLD-123'), 4));
  check('a selection is made again for Copy and Paste', (await selection()) === 'HELLO-WORLD-123', JSON.stringify(await selection()));
  await setClip('stale-clipboard');
  await tapSelector('.ttg-touch-bubble button[data-action=copypaste]');
  await sleep(1000);
  check('Copy and Paste puts the selection on the clipboard', (await clip()) === 'HELLO-WORLD-123', JSON.stringify(await clip()));
  check('…and in the copy buffers', await page.evaluate(async () => (await import(TTG_ASSETS + 'js/copy-buffer-store.js')).copyBuffers.entries.some((e) => e.text === 'HELLO-WORLD-123')));
  check('…and types the selection at the prompt, not the old clipboard', (await promptLine()).includes('HELLO-WORLD-123') && !(await promptLine()).includes('stale'), JSON.stringify(await promptLine()));
  check('…and clears the selection', !(await selection()));
  await clearPrompt();
  await sleep(500);

  // Hold then drag: a span, copy mode while dragging, out of it after Copy.
  const col = ls[row].indexOf('alpha');
  const end = ls[row].indexOf('gamma') - 2;     // the 'a' ending "beta"
  // Start moving at ~480ms: after our hold (450ms) fires, before Chromium's own
  // long-press (~500ms), which ends the touch sequence in Chromium (no further
  // touchmove/touchend — iOS has no such behaviour). A person drags about then.
  await touch('touchStart', [await cellPoint(row, col + 1)].map((p) => ({ x: p.x, y: p.y })));
  await sleep(480);
  const to = await cellPoint(row, end, 0.75);   // the right half takes the character
  const from = await cellPoint(row, col + 1);
  check('the dragged row is drawn as prose and its letters are off the grid (else the drag checks are blind)',
    from.prose && to.prose && (from.gridCol !== col + 1 || to.gridCol !== end), JSON.stringify({ col, end, from, to }));
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x: from.x + (to.x - from.x) * i / 10, y: from.y }]); await sleep(40); }
  await sleep(200);
  const midCopy = await inCopy();
  await touch('touchEnd', []);
  await sleep(450);
  check('dragging after the hold selects the span', (await selection()) === 'alpha beta', JSON.stringify(await selection()));
  check('…with the pane frozen in copy mode while dragging', midCopy === true);
  await tapSelector('.ttg-touch-bubble button[data-action=copy]');
  check('Copy copies the dragged span', (await clip()) === 'alpha beta', JSON.stringify(await clip()));
  await sleep(500);
  check('…and leaves copy mode', (await inCopy()) === false);
  await sleep(800);

  // A quick swipe is still a scroll, never a selection.
  const p0 = await cellPoint(row, 2);
  await touch('touchStart', [{ x: p0.x, y: p0.y }]);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: p0.x, y: p0.y + i * 15 }]); await sleep(20); }
  await touch('touchEnd', []); await sleep(800);
  check('a quick swipe selects nothing and shows no bubble', !(await selection()) && !(await bubble()));
  await clearPrompt();

  // Paste from the bubble (the system clipboard).
  await setClip('echo PASTED-ONE');
  ls = await lines();
  const blankRow = Math.min(ls.length - 2, rowOf(ls, 'HELLO-WORLD-123') + 4);
  await longPress(await cellPoint(blankRow, 20));
  b = await bubble();
  check('with nothing selected the bubble offers only Paste', !!b && b.actions.join() === 'paste', JSON.stringify(b));
  await tapSelector('.ttg-touch-bubble button[data-action=paste]');
  await sleep(800);
  check("the bubble's Paste types the clipboard at the prompt", (await promptLine()).includes('echo PASTED-ONE'), JSON.stringify(await promptLine()));
  await clearPrompt();

  // 3. Sidebar clipboard entry's Paste.
  await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = false; });
  await sleep(800);
  const n = await page.locator('button.bpaste').count();
  check('each filled clipboard entry has a Paste button', n >= 2, `count ${n}`);
  const first = await page.locator('button.bpaste').first().getAttribute('data-paste');
  const want = await page.evaluate(async (id) => (await import(TTG_ASSETS + 'js/copy-buffer-store.js')).copyBuffers.entries.find((e) => e.id === id)?.text, first);
  await tapSelector('button.bpaste');
  await sleep(800);
  check("an entry's Paste types that entry at the prompt", (await promptLine()).includes(want), `want ${JSON.stringify(want)} got ${JSON.stringify(await promptLine())}`);
  check('…and the sidebar gets out of the way', await page.evaluate(() => window.splitManager.sidebar.collapsed));
  await clearPrompt();

  // 4. Bottom bar Paste.
  await page.evaluate(() => { localStorage.setItem('tmuxtogo-bottom-bar', '1'); window.dispatchEvent(new CustomEvent('tmuxtogo-bottom-bar', { detail: { on: true } })); });
  await sleep(800);
  await setClip('echo FROM-BOTTOM-BAR');
  await tapSelector('tmuxtogo-mobile-controls button.paste-btn');
  await sleep(800);
  check("the bottom bar's Paste types the clipboard", (await promptLine()).includes('echo FROM-BOTTOM-BAR'), JSON.stringify(await promptLine()));
  await clearPrompt();

  // …and the paste box when the clipboard cannot be read.
  await page.evaluate(() => { navigator.clipboard.read = () => Promise.reject(new Error('denied')); navigator.clipboard.readText = () => Promise.reject(new Error('denied')); });  // read() first (image-paste.js), then readText()
  await tapSelector('tmuxtogo-mobile-controls button.paste-btn');
  await sleep(400);
  check('a refused read opens the paste box', await page.locator('.ttg-paste-box').count() === 1);
  await page.evaluate(() => {
    const ta = document.querySelector('.ttg-paste-box textarea');
    const dt = new DataTransfer(); dt.setData('text/plain', 'echo VIA-PASTE-BOX');
    ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await sleep(800);
  check('pasting into the box types it at the prompt and closes the box',
    (await promptLine()).includes('echo VIA-PASTE-BOX') && await page.locator('.ttg-paste-box').count() === 0,
    JSON.stringify(await promptLine()));
  await page.evaluate(() => { delete navigator.clipboard.readText; });
  await clearPrompt();

  // 5. A copy from inside the terminal that the browser refuses: a tap-to-copy prompt.
  await page.evaluate(() => {
    window.__realWrite = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = () => Promise.reject(new Error('no gesture'));
    window.__realExec = document.execCommand.bind(document);
    document.execCommand = () => false;
  });
  await page.evaluate(async () => (await import(TTG_ASSETS + 'js/copy-buffer-store.js')).copyBuffers.copy('FROM-TMUX-YANK'));
  await sleep(500);
  b = await bubble();
  check('a refused terminal copy shows a tap-to-copy prompt', !!b && b.actions.join() === 'retry', JSON.stringify(b));
  await page.evaluate(() => { navigator.clipboard.writeText = window.__realWrite; document.execCommand = window.__realExec; });
  await tapSelector('.ttg-touch-bubble button[data-action=retry]');
  await sleep(400);
  check('tapping it puts the copy on the clipboard', (await clip()) === 'FROM-TMUX-YANK', JSON.stringify(await clip()));

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

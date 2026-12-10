// Verification driver for drag-selecting the TOP lines of a pane. The bug: edge
// auto-scroll used to fire anywhere within 28px of the pane's top — i.e. on the
// first line or two of text — so a drag starting there scrolled tmux history the
// moment it passed the drag slop; the text slid down under the pointer (the
// highlight visibly marching down the pane) and line 1 could never be selected.
//
// Asserts against the real text: a drag along row 0 selects exactly that span and
// the pane does not scroll; a drag that leaves the pane past its top edge still
// scrolls history (the feature the band was for).
//
// Run exactly like run.sh does, with DRIVER=verify-top-edge-select.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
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
const clearSel = () => unit((u) => { u.terminal.clearSelection(); u._selAnchor = null; });
const lineAt = (row) => unit((u, r) => {
  const b = u.terminal.buffer.active;
  const ln = b.getLine(b.viewportY + r);
  return ln ? ln.translateToString(true) : '';
}, row);

async function geom() {
  const box = await page.locator('.xterm-screen').first().boundingBox();
  const { rows, cols } = await unit((u) => ({ rows: u.terminal.rows, cols: u.terminal.cols }));
  return { box, cellH: box.height / rows, cellW: box.width / cols };
}

async function normalMode() {
  await unit((u) => { u.terminal.clearSelection(); u._selAnchor = null; if (u.inCopyMode) u.exitCopyMode(); });
  await sleep(600);
}

async function typeLine(s) {
  await unit((u) => { u.terminal.focus(); });
  await page.keyboard.type(s);
  await page.keyboard.press('Enter');
  await sleep(800);
}

const MARKER = 'TOPLINE';
const TEXT = `${MARKER}-0123456789-abcdefghijklmnopqrstuvwxyz-END`;

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  // History to scroll into, then a clean screen with the marker on row 0.
  await typeLine('seq 1 200');
  await typeLine(`clear; printf '%s\\n' '${TEXT}'`);
  await sleep(1000);
  check('marker is on row 0', (await lineAt(0)).startsWith(MARKER), JSON.stringify(await lineAt(0)));

  for (const label of ['outside copy mode', 'inside copy mode']) {
    await clearSel();
    if (label === 'inside copy mode') {
      await unit((u) => u.enterCopyMode());
      await sleep(600);
    }
    const { box, cellH, cellW } = await geom();
    // Row 0, a human-speed drag (~1.2s) from col 2 to col 30, with a little
    // vertical wobble that stays on the line — the shape of a real hand.
    const y = box.y + cellH * 0.35;
    const x0 = box.x + (2 + 0.25) * cellW, x1 = box.x + (30 + 0.75) * cellW;
    await page.mouse.move(x0, y);
    await page.mouse.down();
    for (let i = 1; i <= 30; i++) {
      await page.mouse.move(x0 + (x1 - x0) * i / 30, y + (i % 3) - 1);
      await sleep(40);
    }
    await sleep(300);
    const sel = await selection();
    await page.mouse.up();
    await sleep(300);
    const row0 = await lineAt(0);
    const want = TEXT.slice(2, 31);
    check(`${label}: drag on row 0 selects that span`, sel === want,
      `got ${JSON.stringify(sel)} want ${JSON.stringify(want)}`);
    check(`${label}: pane did not scroll under the drag`, row0.startsWith(MARKER),
      `row 0 now ${JSON.stringify(row0)}`);
    await normalMode();
  }

  // Past the top edge must still scroll history.
  {
    await clearSel();
    const { box, cellH, cellW } = await geom();
    const x = box.x + 5 * cellW, y = box.y + cellH * 3.5;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - cellH, { steps: 5 });
    await page.mouse.move(x, box.y - 10, { steps: 8 });
    await sleep(900);
    await page.mouse.up();
    await sleep(400);
    const row0 = await lineAt(0);
    check('drag past the top edge still scrolls history', !row0.startsWith(MARKER),
      `row 0 now ${JSON.stringify(row0)}`);
    await normalMode();
  }

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
